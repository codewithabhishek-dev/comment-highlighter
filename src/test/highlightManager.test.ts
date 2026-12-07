import { mock } from './setup';
import * as vscode from 'vscode';
import { test, beforeEach } from 'node:test';
import * as assert from 'node:assert/strict';
import * as decorations from '../utils/decorations';
import { isRangeInComment } from '../utils/commentDetection';
import {
  createCategory,
  DEFAULT_CATEGORIES,
  initializeCategoryStore,
  updateCategory
} from '../highlights/categoryStore';
import {
  HighlightTreeProvider,
  highlightManagerCommands,
  registerHighlightManager
} from '../highlights/highlightManager';
import { registerCategoryCommands } from '../highlights/categoryCommands';

const { MockDocument, MockEditor, MockMemento, Range, state } = mock;
const STORAGE_KEY = 'commentHighlighter.highlights';
let memento: InstanceType<typeof MockMemento>;
let disposables: { dispose(): void }[] = [];

beforeEach(() => {
  for (const disposable of disposables) {
    disposable.dispose();
  }
  disposables = [];
  decorations.disposeAllDecorations();
  memento = new MockMemento();
  initializeCategoryStore(memento as never);
  decorations.setExtensionContext({ globalState: memento } as never);
  state.visibleTextEditors = [];
  state.activeTextEditor = undefined;
  state.textDocuments = [];
  state.diskDocuments.clear();
  state.commandHandlers.clear();
  state.quickPickAnswer = undefined;
  state.inputBoxAnswer = undefined;
  state.lastTreeView = undefined;
});

function addDocument(uri: string, text = '// HELLO WORLD\n// Important function\n') {
  const document = new MockDocument(text, 'javascript', uri);
  const editor = new MockEditor(document);
  state.textDocuments.push(document);
  state.visibleTextEditors.push(editor);
  state.activeTextEditor = editor;
  return { document, editor };
}

async function addHighlight(
  editor: InstanceType<typeof MockEditor>,
  range: InstanceType<typeof Range>,
  color = '#ffea00'
) {
  await decorations.applyHighlight(editor as never, range as never, { color });
}

function createManager() {
  disposables.push(...registerCategoryCommands());
  const registered = registerHighlightManager({} as never);
  disposables.push(...registered);
  return {
    provider: registered[0] as unknown as HighlightTreeProvider,
    tree: state.lastTreeView!
  };
}

async function fileNodes(provider: HighlightTreeProvider) {
  return provider.getChildren();
}

function itemLabel(item: { label?: string | { label: string } }): string {
  if (typeof item.label === 'string') {
    return item.label;
  }
  return item.label?.label ?? '';
}

function itemDescription(item: { description?: string | boolean }): string {
  return typeof item.description === 'string' ? item.description : '';
}

function itemTooltip(item: { tooltip?: string | vscode.MarkdownString }): string {
  return typeof item.tooltip === 'string' ? item.tooltip : item.tooltip?.value ?? '';
}

test('loads highlights from the canonical store into the sidebar', async () => {
  const { editor } = addDocument('file:///project/python.py');
  await addHighlight(editor, new Range(0, 3, 0, 14) as never);
  const { provider } = createManager();
  const files = await fileNodes(provider);
  assert.equal(files.length, 1);
  const highlights = await provider.getChildren(files[0]);
  assert.equal(highlights.length, 1);
  assert.match(itemLabel(provider.getTreeItem(highlights[0])), /HELLO WORLD/);
});

test('legacy saved highlights get a preview from their closed file', async () => {
  const uri = 'file:///project/legacy.js';
  state.diskDocuments.set(uri, new MockDocument('// HELLO WORLD\n', 'javascript', uri));
  await memento.update(STORAGE_KEY, {
    [uri]: [{
      id: 'legacy',
      color: '#ffea00',
      range: { start: { line: 0, character: 3 }, end: { line: 0, character: 14 } }
    }]
  });
  await decorations.loadHighlightsFromStorage();
  const { provider } = createManager();
  const [file] = await fileNodes(provider);
  const [highlight] = await provider.getChildren(file);
  assert.equal(itemLabel(provider.getTreeItem(highlight)), 'HELLO WORLD');
});

test('groups highlights by file and displays the right count', async () => {
  const first = addDocument('file:///project/python.py');
  const second = addDocument('file:///project/app.py');
  await addHighlight(first.editor, new Range(0, 3, 0, 8) as never);
  await addHighlight(first.editor, new Range(1, 3, 1, 12) as never);
  await addHighlight(second.editor, new Range(0, 3, 0, 8) as never);
  const { provider } = createManager();
  const files = await fileNodes(provider);
  assert.deepEqual(files.map(node => itemLabel(provider.getTreeItem(node))), ['app.py (1)', 'python.py (2)']);
});

test('search filters by highlighted text while typing', async () => {
  const { editor } = addDocument('file:///project/python.py');
  await addHighlight(editor, new Range(0, 3, 0, 14) as never);
  await addHighlight(editor, new Range(1, 3, 1, 21) as never);
  const { provider } = createManager();
  provider.setSearchQuery('hello');
  const files = await fileNodes(provider);
  assert.equal(files.length, 1);
  assert.equal((await provider.getChildren(files[0])).length, 1);
});

test('search filters by file name', async () => {
  const first = addDocument('file:///project/python.py');
  const second = addDocument('file:///project/app.py');
  await addHighlight(first.editor, new Range(0, 3, 0, 8) as never);
  await addHighlight(second.editor, new Range(0, 3, 0, 8) as never);
  const { provider } = createManager();
  provider.setSearchQuery('python');
  const files = await fileNodes(provider);
  assert.deepEqual(files.map(node => itemLabel(provider.getTreeItem(node))), ['python.py (1)']);
});

test('filtering by category keeps the existing file grouping', async () => {
  const { editor } = addDocument('file:///project/python.py');
  await addHighlight(editor, new Range(0, 3, 0, 14) as never);
  const bug = DEFAULT_CATEGORIES.find(category => category.id === 'default:bug')!;
  await decorations.updateHighlightMetadata(
    'file:///project/python.py',
    decorations.getAllHighlights()[0].id,
    { categoryId: bug.id, color: bug.color }
  );
  const { provider } = createManager();
  provider.setCategoryFilter(bug.id);
  const files = await fileNodes(provider);
  assert.equal(files.length, 1);
  assert.equal((await provider.getChildren(files[0])).length, 1);
  provider.setCategoryFilter('commentHighlighter:uncategorized');
  assert.deepEqual(await fileNodes(provider), []);
});

test('search includes category names and category labels use their saved color', async () => {
  const { editor } = addDocument('file:///project/python.py');
  await addHighlight(editor, new Range(0, 3, 0, 14) as never);
  const category = await createCategory('Research', '#44ddaa');
  const record = decorations.getAllHighlights()[0];
  await decorations.updateHighlightMetadata(record.uri, record.id, {
    categoryId: category.id,
    color: category.color
  });
  const { provider } = createManager();
  provider.setSearchQuery('research');
  const [file] = await fileNodes(provider);
  const [highlight] = await provider.getChildren(file);
  const item = provider.getTreeItem(highlight);
  assert.match(itemLabel(item), /HELLO WORLD/);
  assert.match(itemDescription(item), /Research/);
  assert.match(itemTooltip(item), /Category: Research/);
  assert.match(itemTooltip(item), /#44ddaa/);
  assert.match(decodeURIComponent((item.iconPath as { toString(): string }).toString()), /#44ddaa/);
});

test('category edits refresh sidebar labels and filter results', async () => {
  const { editor } = addDocument('file:///project/python.py');
  await addHighlight(editor, new Range(0, 3, 0, 14) as never);
  const category = await createCategory('Initial', '#44ddaa');
  const record = decorations.getAllHighlights()[0];
  await decorations.updateHighlightMetadata(record.uri, record.id, {
    categoryId: category.id,
    color: category.color
  });
  const { provider } = createManager();
  await fileNodes(provider);
  let refreshed = false;
  provider.onDidChangeTreeData(() => { refreshed = true; });
  await updateCategory(category.id, 'Final', '#ffaa22');
  assert.equal(refreshed, true);
  provider.setSearchQuery('final');
  const [file] = await fileNodes(provider);
  const [highlight] = await provider.getChildren(file);
  assert.match(itemDescription(provider.getTreeItem(highlight)), /Final/);
  assert.match(itemTooltip(provider.getTreeItem(highlight)), /#ffaa22/);
});

test('sidebar context actions assign a category and change an individual highlight color', async () => {
  const { editor } = addDocument('file:///project/python.py');
  await addHighlight(editor, new Range(0, 3, 0, 14) as never);
  const { provider } = createManager();
  const [file] = await fileNodes(provider);
  const [highlight] = await provider.getChildren(file);
  const bug = DEFAULT_CATEGORIES.find(category => category.id === 'default:bug')!;
  state.quickPickAnswer = {
    label: `$(bookmark) ${bug.name}`,
    categoryId: bug.id,
    color: bug.color
  };
  await state.commandHandlers.get(highlightManagerCommands.setCategory)!(highlight);
  let [record] = decorations.getAllHighlights();
  assert.equal(record.categoryId, bug.id);
  assert.equal(record.color, bug.color);

  state.quickPickAnswer = { label: '🟦 Cyan', color: '#00e5ff' };
  await state.commandHandlers.get(highlightManagerCommands.changeColor)!(highlight);
  [record] = decorations.getAllHighlights();
  assert.equal(record.categoryId, bug.id);
  assert.equal(record.color, '#00e5ff');
});

test('a search with no matches shows a friendly message', async () => {
  const { editor } = addDocument('file:///project/python.py');
  await addHighlight(editor, new Range(0, 3, 0, 14) as never);
  const { provider, tree } = createManager();
  provider.setSearchQuery('not found');
  assert.deepEqual(await fileNodes(provider), []);
  assert.equal(tree.message, 'No highlights match "not found".');
});

test('sidebar previews truncate long text and include line and color', async () => {
  const text = `// ${'long highlighted content '.repeat(5)}\n`;
  const { editor } = addDocument('file:///project/long.js', text);
  await addHighlight(editor, new Range(0, 3, 0, text.length - 1) as never, '#00e5ff');
  const { provider } = createManager();
  const [file] = await fileNodes(provider);
  const [highlight] = await provider.getChildren(file);
  const item = provider.getTreeItem(highlight);
  const label = itemLabel(item);
  assert.ok(label.length <= 72);
  assert.match(label, /…$/);
  assert.match(typeof item.description === 'string' ? item.description : '', /Line 1 \| #00e5ff/);
});

test('clicking a highlight opens its file, selects the exact range, and reveals it', async () => {
  const { document, editor } = addDocument('file:///project/python.py');
  await addHighlight(editor, new Range(1, 3, 1, 21) as never);
  const { provider } = createManager();
  const [file] = await fileNodes(provider);
  const [highlight] = await provider.getChildren(file);
  state.visibleTextEditors = [];
  state.activeTextEditor = undefined;
  const handler = state.commandHandlers.get(highlightManagerCommands.navigate)!;
  await handler(highlight);
  const openedEditor = state.activeTextEditor!;
  assert.deepEqual(
    [openedEditor.selection.start.line, openedEditor.selection.start.character, openedEditor.selection.end.line, openedEditor.selection.end.character],
    [1, 3, 1, 21]
  );
  assert.deepEqual(
    [openedEditor.revealedRange?.start.line, openedEditor.revealedRange?.start.character],
    [1, 3]
  );
  assert.equal(document.uri.toString(), 'file:///project/python.py');
  assert.equal(decorations.getAllHighlights().length, 1);
});

test('opening a deleted or unavailable file reports the error safely', async () => {
  const { editor } = addDocument('file:///project/missing.py');
  await addHighlight(editor, new Range(0, 3, 0, 8) as never);
  const { provider } = createManager();
  const [file] = await fileNodes(provider);
  const [highlight] = await provider.getChildren(file);
  state.textDocuments = [];
  await state.commandHandlers.get(highlightManagerCommands.navigate)!(highlight);
  assert.ok(mock.messages.some(message => message.kind === 'error'));
});

test('deleting one highlight preserves other highlights in the file and storage', async () => {
  const { editor } = addDocument('file:///project/python.py');
  await addHighlight(editor, new Range(0, 3, 0, 8) as never);
  await addHighlight(editor, new Range(1, 3, 1, 12) as never, '#00e5ff');
  const { provider } = createManager();
  const [file] = await fileNodes(provider);
  const highlights = await provider.getChildren(file);
  await state.commandHandlers.get(highlightManagerCommands.delete)!(highlights[0]);
  assert.equal(decorations.getAllHighlights().length, 1);
  assert.deepEqual(editor.shown(), ['1:3-1:12']);
  const stored = memento.get<Record<string, unknown[]>>(STORAGE_KEY)!;
  assert.equal(stored['file:///project/python.py'].length, 1);
});

test('tree refreshes its file count when a highlight is added', async () => {
  const { editor } = addDocument('file:///project/python.py');
  await addHighlight(editor, new Range(0, 3, 0, 8) as never);
  const { provider } = createManager();
  const [file] = await fileNodes(provider);
  let refreshed = false;
  provider.onDidChangeTreeData(() => { refreshed = true; });
  await addHighlight(editor, new Range(1, 3, 1, 12) as never);
  assert.equal(refreshed, true);
  assert.equal(itemLabel(provider.getTreeItem((await fileNodes(provider))[0])), 'python.py (2)');
  void file;
});

test('tree refreshes after a highlight is removed', async () => {
  const { editor } = addDocument('file:///project/python.py');
  await addHighlight(editor, new Range(0, 3, 0, 8) as never);
  await addHighlight(editor, new Range(1, 3, 1, 12) as never);
  const { provider } = createManager();
  const [file] = await fileNodes(provider);
  const [selected] = await provider.getChildren(file);
  await state.commandHandlers.get(highlightManagerCommands.delete)!(selected);
  assert.equal(itemLabel(provider.getTreeItem((await fileNodes(provider))[0])), 'python.py (1)');
});

test('tree line numbers follow document edits', async () => {
  const { document, editor } = addDocument('file:///project/python.py');
  await addHighlight(editor, new Range(1, 3, 1, 21) as never);
  const { provider } = createManager();
  const [file] = await fileNodes(provider);
  decorations.trackDocumentChanges(
    document.insert(0, 0, '// inserted\n') as never,
    isRangeInComment as never
  );
  const [highlight] = await provider.getChildren(file);
  const description = provider.getTreeItem(highlight).description;
  assert.equal(description, 'Line 3 | #ffea00');
});

test('renamed and deleted file highlights update their groups safely', async () => {
  const { editor } = addDocument('file:///project/old.js');
  await addHighlight(editor, new Range(0, 3, 0, 8) as never);
  const { provider } = createManager();
  await fileNodes(provider);
  await decorations.renameDocumentHighlights('file:///project/old.js', 'file:///project/new.js');
  assert.equal(itemLabel(provider.getTreeItem((await fileNodes(provider))[0])), 'new.js (1)');
  await decorations.deleteDocumentHighlights('file:///project/new.js');
  assert.deepEqual(await fileNodes(provider), []);
});

test('empty workspaces show the friendly empty-state message', async () => {
  const { provider, tree } = createManager();
  assert.deepEqual(await fileNodes(provider), []);
  assert.equal(
    tree.message,
    'No highlights yet.\nSelect some comment text and use Comment Highlighter to save your first highlight.'
  );
});

test('persisted highlights are available to the sidebar after loading storage again', async () => {
  const { editor } = addDocument('file:///project/python.py');
  await addHighlight(editor, new Range(0, 3, 0, 14) as never);
  decorations.disposeAllDecorations();
  await decorations.loadHighlightsFromStorage();
  const { provider } = createManager();
  const [file] = await fileNodes(provider);
  assert.equal((await provider.getChildren(file)).length, 1);
});

test('an empty category filter shows a message without an empty search term', async () => {
  const { editor } = addDocument('file:///project/python.py');
  await addHighlight(editor, new Range(0, 3, 0, 14) as never);
  const { provider, tree } = createManager();
  provider.setCategoryFilter('default:bug');
  assert.deepEqual(await fileNodes(provider), []);
  assert.equal(tree.message, 'No highlights match the selected category.');
});

test('open and delete highlight commands ignore a missing node (Command Palette)', async () => {
  const { editor } = addDocument('file:///project/python.py');
  await addHighlight(editor, new Range(0, 3, 0, 14) as never);
  createManager();
  await state.commandHandlers.get(highlightManagerCommands.navigate)!(undefined);
  await state.commandHandlers.get(highlightManagerCommands.delete)!(undefined);
  assert.equal(decorations.getAllHighlights().length, 1);
});
