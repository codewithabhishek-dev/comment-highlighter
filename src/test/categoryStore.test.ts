import { mock } from './setup';
import * as fs from 'fs';
import * as path from 'path';
import { test, beforeEach } from 'node:test';
import * as assert from 'node:assert/strict';
import * as decorations from '../utils/decorations';
import {
  createCategory,
  DEFAULT_CATEGORIES,
  deleteCategory,
  getCategories,
  getCategory,
  initializeCategoryStore,
  syncCategoriesFromStorage,
  updateCategory
} from '../highlights/categoryStore';
import { pickColor } from '../highlights/colorPicker';
import { highlightCommentCommand } from '../commands/highlight';

const { MockDocument, MockEditor, MockMemento, Range, state } = mock;
const CATEGORY_KEY = 'commentHighlighter.categories';
const HIGHLIGHT_KEY = 'commentHighlighter.highlights';
let memento: InstanceType<typeof MockMemento>;

beforeEach(() => {
  decorations.disposeAllDecorations();
  memento = new MockMemento();
  initializeCategoryStore(memento as never);
  decorations.setExtensionContext({ globalState: memento } as never);
  state.visibleTextEditors = [];
  state.textDocuments = [];
  state.quickPickAnswer = undefined;
  state.quickPickItems = [];
  state.inputBoxAnswer = undefined;
  state.lastWebviewPanel = undefined;
  state.userSettings = {};
});

function createHighlight(categoryId?: string) {
  const document = new MockDocument('// Important note\n');
  const editor = new MockEditor(document);
  state.visibleTextEditors = [editor];
  state.textDocuments = [document];
  return decorations.applyHighlight(editor as never, new Range(0, 3, 0, 12) as never, {
    color: getCategory(categoryId)?.color ?? '#ffea00',
    categoryId
  });
}

test('exposes the five default categories and their suggested colors', () => {
  assert.deepEqual(
    getCategories().slice(0, 5).map(({ name, color }) => [name, color]),
    DEFAULT_CATEGORIES.map(({ name, color }) => [name, color])
  );
});

test('Activity Bar SVG is well-formed and contributed from the icon asset', () => {
  const iconPath = path.join(process.cwd(), 'images', 'highlights.svg');
  const svg = fs.readFileSync(iconPath, 'utf8');
  const manifest = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'package.json'), 'utf8'));
  assert.match(svg, /^<svg\b[^>]*xmlns="http:\/\/www\.w3\.org\/2000\/svg"[^>]*viewBox="0 0 24 24">[\s\S]*<\/svg>\s*$/);
  assert.match(svg, /stroke="currentColor"/);
  assert.ok(manifest.contributes.viewsContainers.activitybar.some((container: { icon: string }) =>
    container.icon === 'images/highlights.svg'
  ));
});

test('creates custom categories and preserves them after reloading the category store', async () => {
  const created = await createCategory('Performance', '#f60');
  assert.equal(created.color, '#ff6600');
  assert.equal(memento.get(CATEGORY_KEY) instanceof Array, true);
  initializeCategoryStore(memento as never);
  assert.equal(getCategory(created.id)?.name, 'Performance');
  assert.equal(getCategory(created.id)?.color, '#ff6600');
});

test('rejects duplicate names case-insensitively, including default category names', async () => {
  await assert.rejects(createCategory('important', '#ffffff'), /already exists/);
  await createCategory('Performance', '#00e5ff');
  await assert.rejects(createCategory('PERFORMANCE', '#ff7043'), /already exists/);
});

test('preserves categories added by another window and can sync them locally', async () => {
  const external = { id: 'custom:external', name: 'External', color: '#ff5252' };
  await memento.update(CATEGORY_KEY, [external]);
  const local = await createCategory('Local', '#448aff');
  assert.deepEqual(
    memento.get<Array<{ name: string }>>(CATEGORY_KEY)?.map(category => category.name).sort(),
    ['External', 'Local']
  );
  assert.equal(getCategory(local.id)?.name, 'Local');
  const stored = memento.get<Array<{ id: string; name: string; color: string }>>(CATEGORY_KEY)!;
  await memento.update(CATEGORY_KEY, [...stored, {
    id: 'custom:other-window',
    name: 'Other Window',
    color: '#00e676'
  }]);
  assert.equal(await syncCategoriesFromStorage(), true);
  assert.ok(getCategories().some(category => category.name === 'Other Window'));
});

test('edits custom category names and colors and recolors assigned highlights', async () => {
  const category = await createCategory('Work', '#ff7043');
  await createHighlight(category.id);
  await updateCategory(category.id, 'Urgent', '#ff5252');
  const saved = memento.get<Record<string, Array<{ categoryId?: string; color: string }>>>(HIGHLIGHT_KEY)!;
  assert.equal(getCategory(category.id)?.name, 'Urgent');
  assert.equal(Object.values(saved).flat()[0].color, '#ff5252');
  assert.equal(Object.values(saved).flat()[0].categoryId, category.id);
});

test('deleting a custom category preserves highlight records and colors while unassigning them', async () => {
  const category = await createCategory('Temporary', '#448aff');
  await createHighlight(category.id);
  assert.equal(await deleteCategory(category.id), true);
  const saved = memento.get<Record<string, Array<{ categoryId?: string; color: string }>>>(HIGHLIGHT_KEY)!;
  assert.equal(Object.values(saved).flat().length, 1);
  assert.equal(Object.values(saved).flat()[0].categoryId, undefined);
  assert.equal(Object.values(saved).flat()[0].color, '#448aff');
  assert.equal(getCategory(category.id), undefined);
});

test('built-in categories cannot be edited or deleted', async () => {
  const important = DEFAULT_CATEGORIES[0];
  await assert.rejects(updateCategory(important.id, 'Critical', '#ff5252'), /Only custom categories/);
  assert.equal(await deleteCategory(important.id), false);
});

test('assigns, changes, and removes category metadata without changing the saved range', async () => {
  await createHighlight();
  const [before] = decorations.getAllHighlights();
  const bug = DEFAULT_CATEGORIES.find(category => category.id === 'default:bug')!;
  await decorations.updateHighlightMetadata(before.uri, before.id, {
    categoryId: bug.id,
    color: bug.color
  });
  await decorations.updateHighlightMetadata(before.uri, before.id, {
    categoryId: DEFAULT_CATEGORIES[1].id,
    color: '#ff0000'
  });
  await decorations.updateHighlightMetadata(before.uri, before.id, { categoryId: null });
  const [after] = decorations.getAllHighlights();
  assert.equal(after.categoryId, undefined);
  assert.equal(after.color, '#ff0000');
  assert.deepEqual(after.range, before.range);
});

test('category assignment and custom highlight color persist with the original record', async () => {
  const review = DEFAULT_CATEGORIES.find(category => category.id === 'default:review')!;
  await createHighlight(review.id);
  const [original] = decorations.getAllHighlights();
  await decorations.updateHighlightMetadata(original.uri, original.id, { color: '#12abef' });
  decorations.disposeAllDecorations();
  await decorations.loadHighlightsFromStorage();
  const [restored] = decorations.getAllHighlights();
  assert.equal(restored.categoryId, review.id);
  assert.equal(restored.color, '#12abef');
  assert.equal(restored.range.start.line, original.range.start.line);
  assert.equal(restored.range.start.character, original.range.start.character);
});

test('chooses a default category while creating a highlight from a comment selection', async () => {
  const document = new MockDocument('// Important note\n');
  const editor = new MockEditor(document);
  editor.selection = new mock.Selection(0, 3, 0, 12);
  state.visibleTextEditors = [editor];
  state.activeTextEditor = editor;
  state.textDocuments = [document];
  state.userSettings['highlightColor'] = '#ff0000';
  const important = DEFAULT_CATEGORIES[0];
  state.quickPickAnswer = {
    label: `$(bookmark) ${important.name}`,
    color: important.color,
    categoryId: important.id
  };
  await highlightCommentCommand({ chooseStyle: true });
  const [highlight] = decorations.getAllHighlights();
  assert.equal(highlight.categoryId, important.id);
  assert.equal(highlight.color, important.color);
});

test('custom color picker exposes a color input and returns the selected color', async () => {
  state.quickPickAnswer = { label: '$(edit) Enter a custom hex color…', custom: true };
  const selectedColor = pickColor();
  assert.match(state.quickPickItems[0].label, /custom color/i);
  await Promise.resolve();
  assert.ok(state.lastWebviewPanel);
  assert.match(state.lastWebviewPanel.webview.html, /type="color"/);
  state.lastWebviewPanel.webview.receiveMessage({ color: '#ffaa22' });
  assert.equal(await selectedColor, '#ffaa22');
});

test('old saved highlight records load with no category and retain their original color', async () => {
  await memento.update(HIGHLIGHT_KEY, {
    'file:///legacy.js': [{
      id: 'legacy',
      color: '#00e5ff',
      range: { start: { line: 0, character: 3 }, end: { line: 0, character: 10 } }
    }]
  });
  await decorations.loadHighlightsFromStorage();
  const [highlight] = decorations.getAllHighlights();
  assert.equal(highlight.categoryId, undefined);
  assert.equal(highlight.color, '#00e5ff');
});
