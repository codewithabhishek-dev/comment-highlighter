import { mock } from './setup';
import { test, beforeEach } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as decorations from '../utils/decorations';
import * as colors from '../utils/colors';
import { detectComment, isRangeInComment, clearCommentCache } from '../utils/commentDetection';
import { highlightCommentCommand } from '../commands/highlight';
import { removeHighlightCommand, removeAllHighlightsCommand } from '../commands/removeHighlight';

const { MockDocument, MockEditor, MockMemento, Selection, Range, messages, state } = mock;

const KEY = 'commentHighlighter.highlights';
const YELLOW = '#ffff00';
const GREEN = '#90ee90';
let memento: InstanceType<typeof MockMemento>;
let uriCounter = 0;

function open(text: string, lang: string, uri = `file:///audit-${uriCounter++}.txt`) {
  const doc = new MockDocument(text, lang, uri);
  const editor = new MockEditor(doc);
  state.visibleTextEditors = [editor];
  state.activeTextEditor = editor;
  return { doc, editor };
}

async function detect(text: string, lang: string, sel: [number, number, number, number]) {
  const { editor } = open(text, lang);
  return detectComment(editor as any, new Selection(...sel) as any);
}

const fmt = (r: { start: { line: number; character: number }; end: { line: number; character: number } }) =>
  `${r.start.line}:${r.start.character}-${r.end.line}:${r.end.character}`;

const stored = () => memento.get<Record<string, any[]>>(KEY) ?? {};

beforeEach(() => {
  clearCommentCache();
  decorations.disposeAllDecorations();
  memento = new MockMemento();
  decorations.setExtensionContext({ globalState: memento } as any);
  messages.length = 0;
  state.confirmAnswer = undefined;
  state.userSettings = {};
  state.missingUris.clear();
  state.unreachableUris.clear();
  state.textDocuments = [];
});

// ---------- 1. comment symbols inside strings are not comments ----------

test('1: code after a # inside a Python string is not a comment', async () => {
  const text = 's = "#tag"; delete_all()';
  const r = await detect(text, 'python', [0, 12, 0, 24]);
  assert.equal(r.isInComment, false);
});

test('1: code after // inside a JavaScript URL string is not a comment', async () => {
  const text = 'const u = "http://x.com"; let y = 1;';
  assert.equal((await detect(text, 'javascript', [0, 26, 0, 36])).isInComment, false);
  assert.equal((await detect(text, 'javascript', [0, 11, 0, 23])).isInComment, false); // the URL itself
});

test('1: a real comment after a string is still detected', async () => {
  const r = await detect('const u = "http://x.com"; // real note', 'javascript', [0, 29, 0, 37]);
  assert.equal(r.isInComment, true);
  assert.equal(fmt(r.ranges![0]), '0:29-0:37');
});

test('1: a selection that mixes code and a comment is rejected', async () => {
  assert.equal((await detect('x = 1  # note', 'python', [0, 0, 0, 13])).isInComment, false);
});

test('1: isRangeInComment ignores strings too (used to revalidate stored highlights)', () => {
  const doc = new MockDocument('a = "# not"  # yes', 'python');
  assert.equal(isRangeInComment(doc as any, new Range(0, 6, 0, 9) as any), false);
  assert.equal(isRangeInComment(doc as any, new Range(0, 15, 0, 18) as any), true);
});

// ---------- 4. selections including markers / ending at column 0 ----------

test('4: a selection that includes the comment marker highlights the text without the marker', async () => {
  const r = await detect('// TODO fix this\n', 'javascript', [0, 0, 0, 16]);
  assert.equal(r.isInComment, true);
  assert.deepEqual(r.ranges!.map(fmt), ['0:3-0:16']);
});

test('4: a whole line selected with Shift+Down (ending at column 0 of the next line) is accepted', async () => {
  const r = await detect('    // TODO fix this\ncode();\n', 'javascript', [0, 0, 1, 0]);
  assert.equal(r.isInComment, true);
  assert.deepEqual(r.ranges!.map(fmt), ['0:7-0:20']);
});

test('4: selection including indentation before the marker, and a block comment with its delimiters', async () => {
  assert.equal((await detect('  # note here\n', 'python', [0, 0, 0, 12])).isInComment, true);
  const r = await detect('x(); /* keep this */ y();', 'javascript', [0, 5, 0, 20]);
  assert.deepEqual(r.ranges!.map(fmt), ['0:8-0:17']);
});

test('4: selection ending at column 0 still rejects when the previous line is code', async () => {
  assert.equal((await detect('code();\n// c\n', 'javascript', [0, 0, 1, 0])).isInComment, false);
});

test('4: the highlighted text is exactly the selection (no trimming of padding the user selected)', async () => {
  const r = await detect('x(); // aa bb cc', 'javascript', [0, 8, 0, 13]); // " aa b"
  assert.deepEqual(r.ranges!.map(fmt), ['0:8-0:13']);
});

// ---------- 11. consecutive line comments ----------

test('11: selecting consecutive // lines yields one range per line and never includes the second marker', async () => {
  const text = '    // first note\n    // second note\n    // third\n';
  const r = await detect(text, 'javascript', [0, 4, 2, 11]);
  assert.equal(r.isInComment, true);
  assert.deepEqual(r.ranges!.map(fmt), ['0:7-0:17', '1:7-1:18', '2:7-2:11']);
});

test('11: the Highlight command stores one highlight per line, text only', async () => {
  const { editor } = open('// first note\n// second note\n', 'javascript');
  editor.selection = new Selection(0, 0, 1, 14);
  await highlightCommentCommand(YELLOW);
  assert.deepEqual(editor.shown(), ['0:3-0:13', '1:3-1:14']);
  const doc = editor.document as any;
  assert.deepEqual(decorations.getHighlightsForDocument(doc).map((h: any) => h.text).sort(), ['first note', 'second note']);
});

test('11: a selection spanning a comment line, code and another comment is rejected', async () => {
  assert.equal((await detect('// a\ncode();\n// b\n', 'javascript', [0, 0, 2, 4])).isInComment, false);
});

test('11: blank lines between comment lines are fine', async () => {
  const r = await detect('// a\n\n// b\n', 'javascript', [0, 0, 2, 4]);
  assert.deepEqual(r.ranges!.map(fmt), ['0:3-0:4', '2:3-2:4']);
});

// ---------- 12. SQL block comments, PHP #, Vue and Svelte scripts ----------

test('12: SQL block comment, multi-line, as one range', async () => {
  const r = await detect('/* first\n second */ select 1;\n', 'sql', [0, 3, 1, 7]);
  assert.equal(r.isInComment, true);
  assert.deepEqual(r.ranges!.map(fmt), ['0:3-1:7']);
});

test('12: PHP # comment, but not a #[Attribute] or HTML text outside <?php', async () => {
  const text = '<?php\n$a = 1; # remember me\n#[Route("/x")]\n?>\n<p>don\'t # no</p>\n';
  assert.equal((await detect(text, 'php', [1, 17, 1, 27])).isInComment, true);
  assert.equal((await detect(text, 'php', [2, 2, 2, 12])).isInComment, false);
  assert.equal((await detect(text, 'php', [4, 11, 4, 14])).isInComment, false);
});

test('12: Vue and Svelte: // comments inside <script>, not in the template', async () => {
  const vue = '<template><p>// not a comment</p></template>\n<script>\nlet a = 1; // script note\n</script>\n';
  assert.equal((await detect(vue, 'vue', [2, 15, 2, 26])).isInComment, true);
  assert.equal((await detect(vue, 'vue', [0, 16, 0, 29])).isInComment, false);
  const svelte = '<script lang="ts">\n  // svelte note\n</script>\n<div>// no</div>\n';
  assert.equal((await detect(svelte, 'svelte', [1, 5, 1, 16])).isInComment, true);
  assert.equal((await detect(svelte, 'svelte', [3, 5, 3, 8])).isInComment, false);
});

// ---------- 2. language ids (also covered in highlights.test.ts) ----------

test('2: shellscript, javascriptreact, typescriptreact and jsonc are detected', async () => {
  assert.equal((await detect('echo hi # remember', 'shellscript', [0, 10, 0, 18])).isInComment, true);
  assert.equal((await detect('const a = <b/>; // fix', 'javascriptreact', [0, 19, 0, 22])).isInComment, true);
  assert.equal((await detect('const a = <b/>; // fix', 'typescriptreact', [0, 19, 0, 22])).isInComment, true);
  assert.equal((await detect('{ "a": 1 } /* note */', 'jsonc', [0, 14, 0, 18])).isInComment, true);
});

// ---------- 3 / 8. colors ----------

test('8: normalizeColor handles #rgb, #rrggbb, CSS names (any case) and rejects invalid values', () => {
  assert.equal(colors.normalizeColor('#F00'), '#ff0000');
  assert.equal(colors.normalizeColor('#90EE90'), '#90ee90');
  assert.equal(colors.normalizeColor('Orange'), '#ffa500');
  assert.equal(colors.normalizeColor('  rebeccapurple '), '#663399');
  assert.equal(colors.normalizeColor('lightgoldenrodyellow'), '#fafad2');
  for (const bad of ['', '   ', 'banana', '#12', '#12345', '#gggggg', 'rgb(1,2,3)', 'red;']) {
    assert.equal(colors.normalizeColor(bad), undefined, bad);
  }
  assert.equal(colors.normalizeColor(undefined), undefined);
});

test('8: toRgba builds a valid translucent background; invalid colors fall back safely', () => {
  assert.equal(colors.toRgba('#f00', 0.3), 'rgba(255, 0, 0, 0.3)');
  assert.equal(colors.toRgba('navy', 0.3), 'rgba(0, 0, 128, 0.3)');
  assert.equal(colors.toRgba('not-a-color', 0.3), 'rgba(255, 234, 0, 0.3)');
  assert.ok(!/NaN/.test(colors.toRgba('#zzz', 0.3)));
});

test('8: applyHighlight accepts a CSS color name and stores the normalized hex; invalid falls back to yellow', async () => {
  const { editor } = open('// remember this\n', 'javascript');
  await decorations.applyHighlight(editor as any, new Range(0, 3, 0, 9) as any, { color: 'Orange' });
  await decorations.applyHighlight(editor as any, new Range(0, 10, 0, 14) as any, { color: 'garbage' });
  const colorsUsed = decorations.getHighlightsForDocument(editor.document as any).map((h: any) => h.color).sort();
  assert.deepEqual(colorsUsed, ['#ffa500', '#ffea00']);
  assert.ok(state.decorationTypes.every(t => !/NaN/.test(t.options.backgroundColor)));
});

test('3: the setting accepts CSS color names, hex, and is used by Highlight Comment without asking', async () => {
  const { editor } = open('// remember this\n', 'javascript');
  state.userSettings['highlightColor'] = 'Orange';
  editor.selection = new Selection(0, 3, 0, 16);
  await highlightCommentCommand();
  assert.equal((decorations.getHighlightsForDocument(editor.document as any)[0] as any).color, '#ffa500');
});

test('3: an explicit color argument (keybinding args or submenu) beats the setting; an invalid argument warns', async () => {
  const { editor } = open('// remember this\n', 'javascript');
  state.userSettings['highlightColor'] = 'orange';
  editor.selection = new Selection(0, 3, 0, 16);
  await highlightCommentCommand({ color: 'blue' });
  assert.equal((decorations.getHighlightsForDocument(editor.document as any)[0] as any).color, '#0000ff');
  messages.length = 0;
  await highlightCommentCommand({ color: 'nope' });
  assert.ok(messages.some(m => m.kind === 'warn' && /not a valid color/.test(m.text)));
});

// ---------- 5. one color per range ----------

test('5: duplicates of the same range in several colors found in saved data are collapsed on load', async () => {
  const range = { start: { line: 0, character: 3 }, end: { line: 0, character: 9 } };
  await memento.update(KEY, {
    'file:///dup.js': [
      { id: 'a', color: YELLOW, range },
      { id: 'b', color: GREEN, range },
    ],
  });
  await decorations.loadHighlightsFromStorage();
  const doc = new MockDocument('// remember\n', 'javascript', 'file:///dup.js');
  const all = decorations.getHighlightsForDocument(doc as any);
  assert.equal(all.length, 1);
  assert.equal((all[0] as any).color, GREEN); // the last one stored wins
  assert.equal(stored()['file:///dup.js'].length, 1); // and the stored copy was cleaned
});

// ---------- 6. multiple windows ----------

const entry = (id: string, color: string, l: number, c1: number, c2: number, text?: string) =>
  ({ id, color, range: { start: { line: l, character: c1 }, end: { line: l, character: c2 } }, text });

test('6: a highlight added by another window appears here after syncFromStorage, in the visible editor', async () => {
  const { doc, editor } = open('// remember this\n', 'javascript', 'file:///shared.js');
  await decorations.loadHighlightsFromStorage();
  // another window saves a highlight for the same file
  await memento.update(KEY, { 'file:///shared.js': [entry('x', YELLOW, 0, 3, 9, 'rememb')] });
  assert.equal(await decorations.syncFromStorage(), true);
  assert.deepEqual(editor.shown(), ['0:3-0:9']);
  assert.equal(decorations.getHighlightsForDocument(doc as any).length, 1);
});

test('6: a highlight removed by another window disappears here after syncFromStorage', async () => {
  const { editor } = open('// remember this\n', 'javascript', 'file:///shared.js');
  await memento.update(KEY, { 'file:///shared.js': [entry('x', YELLOW, 0, 3, 9, 'rememb')] });
  await decorations.loadHighlightsFromStorage();
  decorations.restoreHighlightsForEditor(editor as any);
  assert.deepEqual(editor.shown(), ['0:3-0:9']);
  await memento.update(KEY, {}); // the other window cleared everything
  await decorations.syncFromStorage();
  assert.deepEqual(editor.shown(), []);
});

test('6: syncing never discards this window\'s own unsaved changes', async () => {
  const { editor } = open('// remember this\n', 'javascript', 'file:///mine.js');
  await decorations.loadHighlightsFromStorage();
  editor.selection = new Selection(0, 3, 0, 9);
  // a highlight is added here and an unrelated one arrives from another window at the same time
  const pending = highlightCommentCommand(YELLOW);
  await memento.update(KEY, { ...stored(), 'file:///other.js': [entry('o', GREEN, 0, 3, 6, 'abc')] });
  await pending;
  await decorations.syncFromStorage();
  assert.deepEqual(editor.shown(), ['0:3-0:9']);
  assert.equal(stored()['file:///mine.js'].length, 1);
  assert.equal(stored()['file:///other.js'].length, 1);
});

test('6: two windows editing different files do not overwrite each other', async () => {
  const a = open('// remember this\n', 'javascript', 'file:///a.js');
  a.editor.selection = new Selection(0, 3, 0, 9);
  await highlightCommentCommand(YELLOW);
  // window B (same storage) saved something for another file in between
  await memento.update(KEY, { ...stored(), 'file:///b.js': [entry('b', GREEN, 0, 3, 6, 'abc')] });
  a.editor.selection = new Selection(0, 10, 0, 14);
  await highlightCommentCommand(YELLOW);
  assert.equal(stored()['file:///a.js'].length, 2);
  assert.equal(stored()['file:///b.js'].length, 1);
});

test('6: a failed save is retried with the next save instead of losing the highlight', async () => {
  const { editor } = open('// remember this\n', 'javascript', 'file:///retry.js');
  memento.failNextUpdates = 1;
  editor.selection = new Selection(0, 3, 0, 9);
  await highlightCommentCommand(YELLOW);
  assert.equal(stored()['file:///retry.js'], undefined); // first write failed
  editor.selection = new Selection(0, 10, 0, 14);
  await highlightCommentCommand(YELLOW);
  assert.equal(stored()['file:///retry.js'].length, 2); // the retry carried both
});

test('6: syncFromStorage is a no-op when nothing changed elsewhere', async () => {
  const { editor } = open('// remember this\n', 'javascript', 'file:///same.js');
  editor.selection = new Selection(0, 3, 0, 9);
  await highlightCommentCommand(YELLOW);
  assert.equal(await decorations.syncFromStorage(), false);
});

// ---------- 7. untitled identity, virtual documents ----------

test('7: closing an untitled document forgets its highlights, so the next Untitled-1 starts clean', async () => {
  const first = open('// remember this\n', 'javascript', 'untitled:Untitled-1');
  first.editor.selection = new Selection(0, 3, 0, 9);
  await highlightCommentCommand(YELLOW);
  assert.deepEqual(first.editor.shown(), ['0:3-0:9']);

  decorations.closeDocument(first.doc as any);

  const second = open('// something else\n', 'javascript', 'untitled:Untitled-1');
  decorations.restoreHighlightsForEditor(second.editor as any);
  assert.deepEqual(second.editor.shown(), []);
  assert.equal(decorations.getHighlightsForDocument(second.doc as any).length, 0);
});

test('7: closing a normal file keeps its highlights for when it is reopened', async () => {
  const first = open('// remember this\n', 'javascript', 'file:///keep.js');
  first.editor.selection = new Selection(0, 3, 0, 9);
  await highlightCommentCommand(YELLOW);
  decorations.closeDocument(first.doc as any);
  const again = open('// remember this\n', 'javascript', 'file:///keep.js');
  decorations.restoreHighlightsForEditor(again.editor as any);
  assert.deepEqual(again.editor.shown(), ['0:3-0:9']);
});

test('7: git diff sides and output documents are not persisted', async () => {
  for (const uri of ['git:/proj/a.js?%7B%7D', 'output:extension-output-1']) {
    const { editor } = open('// remember this\n', 'javascript', uri);
    editor.selection = new Selection(0, 3, 0, 9);
    await highlightCommentCommand(YELLOW);
  }
  assert.deepEqual(Object.keys(stored()), []);
});

test('7: documents merely viewed (no highlights) never create stored entries', async () => {
  const { editor } = open('// remember this\n', 'javascript', 'file:///viewed.js');
  decorations.restoreHighlightsForEditor(editor as any);
  await decorations.syncFromStorage();
  assert.deepEqual(Object.keys(stored()), []);
});

// ---------- 9 / 13. dead code, require(), debug command ----------

const srcRoot = path.join(__dirname, '..', '..', 'src');
function sourceFiles(dir = srcRoot): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(e =>
    e.isDirectory() ? (e.name === 'test' ? [] : sourceFiles(path.join(dir, e.name))) : e.name.endsWith('.ts') ? [path.join(dir, e.name)] : []);
}

test('9: no debug command and no require() calls remain in the extension source', () => {
  for (const file of sourceFiles()) {
    const text = fs.readFileSync(file, 'utf8');
    assert.ok(!/comment-highlighter\.debug/.test(text), `${file} registers the debug command`);
    assert.ok(!/\brequire\(/.test(text), `${file} uses require()`);
  }
  const pkg = JSON.parse(fs.readFileSync(path.join(srcRoot, '..', 'package.json'), 'utf8'));
  assert.ok(!pkg.contributes.commands.some((c: any) => /debug/.test(c.command)));
});

test('9: only the documented commands are registered', () => {
  const registered: string[] = [];
  const originalRegister = mock.commands.registerCommand;
  (mock.commands as any).registerCommand = (id: string) => { registered.push(id); return { dispose() {} }; };
  try {
    const h = require('../commands/highlight');
    const r = require('../commands/removeHighlight');
    const ctx = {} as any;
    h.registerHighlightCommand(ctx);
    h.registerHighlightWithCategoryCommand(ctx);
    h.registerHighlightWithCustomColorCommand(ctx);
    h.registerColorHighlightCommands(ctx);
    r.registerRemoveHighlightCommand(ctx);
    r.registerRemoveAllHighlightsCommand(ctx);
  } finally {
    (mock.commands as any).registerCommand = originalRegister;
  }
  assert.deepEqual(registered.sort(), [
    'comment-highlighter.highlight',
    'comment-highlighter.highlight.cyan',
    'comment-highlighter.highlight.green',
    'comment-highlighter.highlight.orange',
    'comment-highlighter.highlight.pink',
    'comment-highlighter.highlight.purple',
    'comment-highlighter.highlight.yellow',
    'comment-highlighter.highlightWithCategory',
    'comment-highlighter.highlightWithCustomColor',
    'comment-highlighter.removeAllHighlights',
    'comment-highlighter.removeHighlight',
  ]);
});

test('13: there is a single color table, and every manifest color command matches it', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(srcRoot, '..', 'package.json'), 'utf8'));
  const manifestColors = pkg.contributes.commands
    .map((c: any) => c.command as string)
    .filter((c: string) => /^comment-highlighter\.highlight\./.test(c))
    .map((c: string) => c.split('.').pop());
  assert.deepEqual(manifestColors.sort(), colors.HIGHLIGHT_COLORS.map(c => c.name.toLowerCase()).sort());
  const tables = sourceFiles().filter(f => /HIGHLIGHT_COLORS\s*=/.test(fs.readFileSync(f, 'utf8')));
  assert.equal(tables.length, 1);
});

// ---------- 10. context-menu manifest ----------

test('10: menus only offer actions where they apply, and color commands are hidden from the palette', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(srcRoot, '..', 'package.json'), 'utf8'));
  const context = pkg.contributes.menus['editor/context'];
  assert.match(context.find((m: any) => m.submenu).when, /editorHasSelection/);
  assert.match(context.find((m: any) => m.submenu).when, /commentHighlighter\.inComment/);
  assert.equal(context.find((m: any) => m.command === 'comment-highlighter.removeHighlight').when, 'commentHighlighter.hasHighlight');
  const hidden = pkg.contributes.menus.commandPalette.filter((m: any) => m.when === 'false').map((m: any) => m.command);
  assert.equal(hidden.length, colors.HIGHLIGHT_COLORS.length);
  assert.ok(hidden.every((c: string) => /^comment-highlighter\.highlight\.(yellow|cyan|green|orange|pink|purple)$/.test(c)));
});

// ---------- 14. notifications ----------

test('14: confirmations can be switched off with commentHighlighter.showNotifications', async () => {
  const { editor } = open('// remember this\n', 'javascript');
  editor.selection = new Selection(0, 3, 0, 9);
  await highlightCommentCommand(YELLOW);
  assert.ok(messages.some(m => m.kind === 'info' && /highlighted/.test(m.text)), 'shown by default');

  messages.length = 0;
  state.userSettings['showNotifications'] = false as any;
  editor.selection = new Selection(0, 10, 0, 14);
  await highlightCommentCommand(YELLOW);
  assert.equal(messages.length, 0);

  editor.selection = new Selection(0, 4, 0, 4);
  await removeHighlightCommand();
  assert.equal(messages.length, 0, 'removal confirmation is silenced too');
  assert.deepEqual(editor.shown(), ['0:10-0:14']);
});

test('14: warnings and "nothing happened" messages are still shown when notifications are off', async () => {
  const { editor } = open('code(); // remember this\n', 'javascript');
  state.userSettings['showNotifications'] = false as any;
  editor.selection = new Selection(0, 0, 0, 5);
  await highlightCommentCommand(YELLOW);
  assert.ok(messages.some(m => m.kind === 'warn' && /not inside a comment/.test(m.text)));
  messages.length = 0;
  editor.selection = new Selection(0, 12, 0, 12);
  await removeHighlightCommand();
  assert.ok(messages.some(m => /nothing removed/.test(m.text)));
});

test('14: "remove all" confirmation message honors the setting but the dialog still appears', async () => {
  const { editor } = open('// remember this\n', 'javascript');
  editor.selection = new Selection(0, 3, 0, 9);
  await highlightCommentCommand(YELLOW);
  state.userSettings['showNotifications'] = false as any;
  state.confirmAnswer = 'Remove All';
  messages.length = 0;
  await removeAllHighlightsCommand();
  assert.deepEqual(editor.shown(), []);
  assert.deepEqual(messages.map(m => m.kind), ['warn']); // only the confirmation dialog
});

test('14: the setting is declared in the manifest, on by default', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(srcRoot, '..', 'package.json'), 'utf8'));
  const setting = pkg.contributes.configuration.properties['commentHighlighter.showNotifications'];
  assert.equal(setting.type, 'boolean');
  assert.equal(setting.default, true);
});

// ---------- 20. additional review findings ----------

test('20: highlights follow edits made through a multi-line selection edit and survive a rescan', async () => {
  const { doc, editor } = open('// remember this\nlet a = 1;\n', 'javascript', 'file:///follow.js');
  editor.selection = new Selection(0, 3, 0, 9);
  await highlightCommentCommand(YELLOW);
  decorations.trackDocumentChanges(doc.insert(0, 0, 'x();\n') as any, isRangeInComment as any);
  assert.deepEqual(editor.shown(), ['1:3-1:9']);
  // the cached scan must not be reused for the changed document
  assert.equal(isRangeInComment(doc as any, new Range(1, 3, 1, 9) as any), true);
  assert.equal(isRangeInComment(doc as any, new Range(0, 0, 0, 3) as any), false);
});

test('20: a highlight is dropped when an edit turns the comment into a string', async () => {
  const { doc, editor } = open('// remember this\n', 'javascript', 'file:///string.js');
  editor.selection = new Selection(0, 3, 0, 9);
  await highlightCommentCommand(YELLOW);
  // user types a quote before the marker:  "// remember this
  decorations.trackDocumentChanges(doc.insert(0, 0, '"') as any, isRangeInComment as any);
  await new Promise(res => setTimeout(res, 300));
  assert.deepEqual(editor.shown(), []);
});

test('20: a cursor exactly between two touching highlights removes neither (ambiguous), a selection removes the chosen one', async () => {
  const { editor } = open('// foobar baz\n', 'javascript', 'file:///touch.js');
  await decorations.applyHighlight(editor as any, new Range(0, 3, 0, 6) as any, { color: YELLOW });
  await decorations.applyHighlight(editor as any, new Range(0, 6, 0, 9) as any, { color: GREEN });
  editor.selection = new Selection(0, 6, 0, 6);
  await removeHighlightCommand();
  assert.deepEqual(editor.shown(), ['0:3-0:6', '0:6-0:9']);
  assert.ok(messages.some(m => /between two highlights/.test(m.text)));

  editor.selection = new Selection(0, 7, 0, 8); // inside "bar"
  await removeHighlightCommand();
  assert.deepEqual(editor.shown(), ['0:3-0:6']);
});

test('20: a cursor strictly inside one highlight that also touches another removes only the inner one', async () => {
  const { editor } = open('// foobar baz\n', 'javascript', 'file:///touch2.js');
  await decorations.applyHighlight(editor as any, new Range(0, 3, 0, 6) as any, { color: YELLOW });
  await decorations.applyHighlight(editor as any, new Range(0, 6, 0, 9) as any, { color: GREEN });
  editor.selection = new Selection(0, 4, 0, 4);
  await removeHighlightCommand();
  assert.deepEqual(editor.shown(), ['0:6-0:9']);
});

test('20: the end of a highlight next to plain text (one neighbour only) is not ambiguous', async () => {
  const { editor } = open('// foobar baz\n', 'javascript', 'file:///edge.js');
  await decorations.applyHighlight(editor as any, new Range(0, 3, 0, 6) as any, { color: YELLOW });
  editor.selection = new Selection(0, 6, 0, 6);
  await removeHighlightCommand();
  assert.deepEqual(editor.shown(), []);
});

// ---------- Right-click color submenu, bright colors, F5 ----------

const readJson = (rel: string) => JSON.parse(fs.readFileSync(path.join(srcRoot, '..', rel), 'utf8'));

test('MENU: the color submenu is wired the way VS Code requires (items under menus[<id>], no "children")', () => {
  const { contributes } = readJson('package.json');
  const commandIds = new Set(contributes.commands.map((c: any) => c.command));
  assert.ok(contributes.submenus.length > 0);
  for (const submenu of contributes.submenus) {
    assert.equal(submenu.children, undefined, 'submenus have no "children" property');
    const items = contributes.menus[submenu.id];
    assert.ok(Array.isArray(items) && items.length === colors.HIGHLIGHT_COLORS.length, `menus["${submenu.id}"] lists every color`);
    for (const item of items) {
      assert.ok(commandIds.has(item.command), `${item.command} is a declared command`);
    }
  }
  // the submenu is reachable from the editor context menu
  const used = contributes.menus['editor/context'].filter((m: any) => m.submenu).map((m: any) => m.submenu);
  assert.deepEqual(used, contributes.submenus.map((s: any) => s.id));
  // every menu entry refers to a declared command or a declared submenu
  const submenuIds = new Set(contributes.submenus.map((s: any) => s.id));
  for (const [menu, entries] of Object.entries<any[]>(contributes.menus)) {
    for (const e of entries) {
      assert.ok(e.command ? commandIds.has(e.command) : submenuIds.has(e.submenu), `${menu}: ${e.command ?? e.submenu}`);
    }
  }
});

test('MENU: every submenu color item maps to the color the picker uses', () => {
  const { contributes } = readJson('package.json');
  const items = contributes.menus['comment-highlighter.highlightMenu'].map((i: any) => i.command.split('.').pop());
  assert.deepEqual(items, colors.HIGHLIGHT_COLORS.map(c => c.name.toLowerCase()));
});

test('COLOR: the preset colors are bright (saturated), not pastel, and the background is clearly visible', () => {
  for (const c of colors.HIGHLIGHT_COLORS) {
    const hex = c.value.slice(1);
    const [r, g, b] = [0, 2, 4].map(i => parseInt(hex.slice(i, i + 2), 16));
    assert.ok(Math.max(r, g, b) >= 200, `${c.name} is bright`);
    assert.ok(Math.min(r, g, b) <= 120, `${c.name} is saturated, not pastel`);
  }
  assert.ok(colors.HIGHLIGHT_OPACITY >= 0.85 && colors.HIGHLIGHT_OPACITY <= 1, 'a vivid, nearly solid marker');
});

test('COLOR: the decoration uses the bright color with the strong opacity, only behind the selected text', async () => {
  const { editor } = open('// remember this\n', 'javascript');
  editor.selection = new Selection(0, 3, 0, 9);
  await highlightCommentCommand('#00e676');
  const options = state.decorationTypes.at(-1)!.options;
  assert.equal(options.backgroundColor, `rgba(0, 230, 118, ${colors.HIGHLIGHT_OPACITY})`);
  assert.equal(options.isWholeLine, false);
  assert.equal(options.border, undefined);
  assert.deepEqual(editor.shown(), ['0:3-0:9']); // just the selected characters, not the line
});

test('F5: launch.json starts the extension host on this folder after the compile task, which exists', () => {
  const root = path.join(srcRoot, '..', '.vscode');
  const strip = (t: string) => JSON.parse(t);
  const launch = strip(fs.readFileSync(path.join(root, 'launch.json'), 'utf8'));
  const tasks = strip(fs.readFileSync(path.join(root, 'tasks.json'), 'utf8'));
  const cfg = launch.configurations[0];
  assert.equal(cfg.type, 'extensionHost');
  assert.equal(cfg.request, 'launch');
  assert.ok(cfg.args.some((a: string) => a === '--extensionDevelopmentPath=${workspaceFolder}'));
  assert.ok(tasks.tasks.some((t: any) => t.label === cfg.preLaunchTask), 'preLaunchTask is defined in tasks.json');
  const pkg = readJson('package.json');
  assert.equal(pkg.main, './out/extension.js');
  assert.ok(fs.existsSync(path.join(srcRoot, '..', 'out', 'extension.js')), 'compiled entry point exists');
});

// ---------- Marker look: only the selected characters, nothing around them ----------

/** Selects [c1, c2) on a line, highlights it and returns what is painted. */
async function mark(text: string, lang: string, sel: [number, number, number, number], color = YELLOW) {
  const { editor } = open(text, lang);
  editor.selection = new Selection(...sel);
  await highlightCommentCommand(color);
  return { editor, shown: editor.shown(), doc: editor.document as any };
}

test('MARKER: one word of a comment - only that word is painted', async () => {
  // # HELLO WORLD   (select HELLO)
  const { shown, doc } = await mark('# HELLO WORLD\n', 'python', [0, 2, 0, 7]);
  assert.deepEqual(shown, ['0:2-0:7']);
  assert.equal(doc.getText(new Range(0, 2, 0, 7)), 'HELLO');
});

test('MARKER: several words - exactly those characters, including the spaces between them', async () => {
  const { shown, doc } = await mark('// one two three four\n', 'javascript', [0, 7, 0, 16]);
  assert.deepEqual(shown, ['0:7-0:16']);
  assert.equal(doc.getText(new Range(0, 7, 0, 16)), 'two three');
});

test('MARKER: a complete sentence', async () => {
  const text = 'x = 1  # Remember to close the file handle.\n';
  const { shown, doc } = await mark(text, 'python', [0, 9, 0, 43]);
  assert.deepEqual(shown, ['0:9-0:43']);
  assert.equal(doc.getText(new Range(0, 9, 0, 43)), 'Remember to close the file handle.');
});

test('MARKER: part of a comment leaves the rest of the comment and the code untouched', async () => {
  const { shown } = await mark('call(); // TODO: refactor this later\n', 'javascript', [0, 17, 0, 25]);
  assert.deepEqual(shown, ['0:17-0:25']); // "refactor"
});

test('MARKER: a multi-line block comment is painted line by line, without the indentation or trailing space', async () => {
  const text = ['function f() {', '    /*', '     * first line of text   ', '     * second line', '     * third line here', '     */', '}', ''].join('\n');
  // select from "first" (line 2) to "third" (line 4)
  const { shown } = await mark(text, 'javascript', [2, 7, 4, 12]);
  assert.deepEqual(shown, ['2:7-2:25', '3:5-3:18', '4:5-4:12']);
});

test('MARKER: a multi-line selection of // comments paints each line separately, never a block', async () => {
  const text = '    // first line\n    // second line\n';
  const { shown } = await mark(text, 'javascript', [0, 4, 1, 18]);
  assert.deepEqual(shown, ['0:7-0:17', '1:7-1:18']);
});

test('MARKER: painted ranges never extend beyond the stored highlight', async () => {
  const text = '/*\n   a b\n\n   c d\n*/\n';
  const { editor, doc } = await mark(text, 'javascript', [1, 3, 3, 6]);
  for (const r of editor.shown()) {
    const [from, to] = r.split('-');
    const [fl, fc] = from.split(':').map(Number);
    const [tl, tc] = to.split(':').map(Number);
    assert.equal(fl, tl, 'one line per painted range');
    const painted = doc.getText(new Range(fl, fc, tl, tc));
    assert.equal(painted, painted.trim(), 'no leading/trailing whitespace is painted');
  }
  assert.deepEqual(editor.shown(), ['1:3-1:6', '3:3-3:6']); // the blank line is skipped
});

test('MARKER: the decoration has no border, outline, radius, padding, margin or extra styling', async () => {
  await mark('# HELLO WORLD\n', 'python', [0, 2, 0, 7]);
  const options = state.decorationTypes.at(-1)!.options;
  assert.deepEqual(Object.keys(options).sort(), ['backgroundColor', 'color', 'isWholeLine', 'rangeBehavior']);
  assert.equal(options.isWholeLine, false);
  for (const forbidden of ['border', 'borderRadius', 'borderColor', 'outline', 'padding', 'margin', 'textDecoration', 'fontWeight', 'fontStyle', 'letterSpacing']) {
    assert.equal(options[forbidden], undefined, forbidden);
  }
});

test('MARKER: the text keeps a readable color on the marker (dark ink on bright colors)', () => {
  for (const c of colors.HIGHLIGHT_COLORS) {
    const ink = colors.readableTextColor(c.value);
    assert.ok(colors.contrastRatio(ink, c.value) >= 6, `${c.name}: ${ink} on ${c.value}`);
  }
  assert.equal(colors.readableTextColor('#ffea00'), '#000000');
  assert.equal(colors.readableTextColor('#101060'), '#ffffff'); // a dark custom color gets light text
});

test('MARKER: every preset color is vivid and the six requested hues are offered', () => {
  assert.deepEqual(colors.HIGHLIGHT_COLORS.map(c => c.name), ['Yellow', 'Cyan', 'Green', 'Orange', 'Pink', 'Purple']);
  for (const c of colors.HIGHLIGHT_COLORS) {
    const [r, g, b] = [1, 3, 5].map(i => parseInt(c.value.slice(i, i + 2), 16));
    assert.ok(Math.max(r, g, b) - Math.min(r, g, b) >= 150, `${c.name} is saturated`);
  }
});

test('MARKER: each color gets its own decoration; its background and ink come from that color', async () => {
  for (const c of colors.HIGHLIGHT_COLORS) {
    await mark('# HELLO WORLD\n', 'python', [0, 2, 0, 7], c.value);
    const options = state.decorationTypes.at(-1)!.options;
    assert.equal(options.backgroundColor, colors.toRgba(c.value, colors.HIGHLIGHT_OPACITY));
    assert.equal(options.color, colors.readableTextColor(c.value));
  }
});

test('MARKER: editing keeps the marker on exactly the same characters', async () => {
  const { editor, doc } = open('# HELLO WORLD\n', 'python', 'file:///marker-edit.py');
  editor.selection = new Selection(0, 2, 0, 7);
  await highlightCommentCommand(YELLOW);
  decorations.trackDocumentChanges(doc.insert(0, 0, 'x = 1\n') as any, isRangeInComment as any);
  assert.deepEqual(editor.shown(), ['1:2-1:7']);
  assert.equal(doc.getText(new Range(1, 2, 1, 7) as any), 'HELLO');
});
