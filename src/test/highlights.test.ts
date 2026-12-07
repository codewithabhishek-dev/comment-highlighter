import { mock } from './setup';
import { test, beforeEach } from 'node:test';
import * as assert from 'node:assert/strict';
import * as decorations from '../utils/decorations';
import * as colors from '../utils/colors';
import { detectComment, isRangeInComment, clearCommentCache } from '../utils/commentDetection';
import { removeHighlightCommand, removeAllHighlightsCommand } from '../commands/removeHighlight';
import { highlightCommentCommand } from '../commands/highlight';

const { MockDocument, MockEditor, MockMemento, Selection, Range, Position, messages, state } = mock;

const YELLOW = '#ffff00';
const GREEN = '#90ee90';
let memento: InstanceType<typeof MockMemento>;

function setup(text: string, lang = 'javascript', uri = 'file:///a.js') {
  const doc = new MockDocument(text, lang, uri);
  const editor = new MockEditor(doc);
  state.visibleTextEditors = [editor];
  state.activeTextEditor = editor;
  return { doc, editor };
}

async function highlight(editor: InstanceType<typeof MockEditor>, line: number, c1: number, c2: number, color = YELLOW) {
  const sel = new Selection(line, c1, line, c2);
  editor.selection = sel;
  const result = await detectComment(editor as any, sel as any);
  assert.ok(result.isInComment && result.commentRange, 'test setup: selection must be inside a comment');
  await decorations.applyHighlight(editor as any, result.commentRange!.range as any, { color });
}

function change(doc: InstanceType<typeof MockDocument>, event: mock.ChangeEvent) {
  decorations.trackDocumentChanges(event as any, isRangeInComment as any);
}

const tick = (ms = 300) => new Promise(res => setTimeout(res, ms));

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

// ---------------- ISSUE 1: highlights follow edits ----------------

const SRC = 'const a = 1;\n// TODO fix this bug\nconst b = 2;\n// another note here\n';

test('ISSUE 1: lines inserted above keep the highlight on its text, even after a redraw', async () => {
  const { doc, editor } = setup(SRC);
  await highlight(editor, 1, 8, 20); // "fix this bug"
  change(doc, doc.insert(0, 0, 'line1\nline2\n'));
  assert.equal(doc.getText(editor.decorations.values().next().value![0] as any), 'fix this bug');
  assert.deepEqual(editor.shown(), ['3:8-3:20']);

  // switching tabs: decorations are re-applied from stored state
  editor.decorations.clear();
  decorations.restoreHighlightsForEditor(editor as any);
  assert.deepEqual(editor.shown(), ['3:8-3:20']);
});

test('ISSUE 1: lines deleted above keep the highlight on its text', async () => {
  const { doc, editor } = setup(SRC);
  await highlight(editor, 1, 8, 20);
  change(doc, doc.edit([{ start: new Position(0, 0), end: new Position(1, 0), text: '' }]));
  assert.deepEqual(editor.shown(), ['0:8-0:20']);
  assert.equal(doc.getText(new Range(0, 8, 0, 20) as any), 'fix this bug');
});

test('ISSUE 1: typing before, inside and after the highlight', async () => {
  const { doc, editor } = setup(SRC);
  await highlight(editor, 1, 8, 20);
  change(doc, doc.insert(1, 3, 'XX'));      // before:  shifts by 2
  assert.deepEqual(editor.shown(), ['1:10-1:22']);
  change(doc, doc.insert(1, 14, 'YY'));     // inside:  grows by 2
  assert.deepEqual(editor.shown(), ['1:10-1:24']);
  change(doc, doc.insert(1, 40, 'ZZ'));     // after (end of line): unchanged
  assert.deepEqual(editor.shown(), ['1:10-1:24']);
});

test('ISSUE 1: several changes in one event (multi-cursor edit)', async () => {
  const { doc, editor } = setup(SRC);
  await highlight(editor, 1, 8, 20);
  change(doc, doc.edit([
    { start: new Position(0, 0), end: new Position(0, 0), text: 'a\nb\n' },
    { start: new Position(1, 3), end: new Position(1, 3), text: '!!' },
    { start: new Position(2, 0), end: new Position(2, 0), text: '// x\n' },
  ]));
  assert.deepEqual(editor.shown(), ['3:10-3:22']);
  assert.equal(doc.getText(new Range(3, 10, 3, 22) as any), 'fix this bug');
});

test('ISSUE 1: adding another highlight keeps the existing ones (any color)', async () => {
  const { doc, editor } = setup(SRC);
  await highlight(editor, 1, 8, 20, YELLOW);
  change(doc, doc.insert(0, 0, '\n\n'));
  await highlight(editor, 5, 3, 10, GREEN);
  assert.deepEqual(editor.shown(), ['3:8-3:20', '5:3-5:10']);
});

test('ISSUE 1: deleting the highlighted text removes the highlight', async () => {
  const { doc, editor } = setup(SRC);
  await highlight(editor, 1, 8, 20);
  change(doc, doc.edit([{ start: new Position(1, 0), end: new Position(2, 0), text: '' }]));
  assert.deepEqual(editor.shown(), []);
  assert.equal(decorations.getHighlightsForDocument(doc as any).length, 0);
});

test('ISSUE 1: breaking the comment (deleting //) drops the highlight after the debounce', async () => {
  const { doc, editor } = setup(SRC);
  await highlight(editor, 1, 8, 20);
  change(doc, doc.edit([{ start: new Position(1, 0), end: new Position(1, 3), text: '' }]));
  await tick();
  assert.deepEqual(editor.shown(), []);
});

test('ISSUE 1: edits in a document that is not visible are tracked', async () => {
  const { doc, editor } = setup(SRC);
  await highlight(editor, 1, 8, 20);
  state.visibleTextEditors = []; // tab closed / hidden
  change(doc, doc.insert(0, 0, 'x\ny\nz\n'));
  // tab becomes visible again
  const again = new MockEditor(doc);
  state.visibleTextEditors = [again];
  decorations.restoreHighlightsForEditor(again as any);
  assert.deepEqual(again.shown(), ['4:8-4:20']);
});

test('ISSUE 1: split editors of the same file are all updated', async () => {
  const { doc, editor } = setup(SRC);
  const second = new MockEditor(doc);
  state.visibleTextEditors = [editor, second];
  await highlight(editor, 1, 8, 20);
  change(doc, doc.insert(0, 0, 'a\n'));
  assert.deepEqual(editor.shown(), ['2:8-2:20']);
  assert.deepEqual(second.shown(), ['2:8-2:20']);
});

test('ISSUE 1: tracked positions are persisted (debounced) and survive a reload', async () => {
  const { doc, editor } = setup(SRC);
  await highlight(editor, 1, 8, 20);
  change(doc, doc.insert(0, 0, 'a\nb\n'));
  await decorations.flushPendingSave();

  decorations.disposeAllDecorations();
  await decorations.loadHighlightsFromStorage();
  decorations.reconcileDocument(doc as any, isRangeInComment as any);
  const fresh = new MockEditor(doc);
  state.visibleTextEditors = [fresh];
  decorations.restoreHighlightsForEditor(fresh as any);
  assert.deepEqual(fresh.shown(), ['3:8-3:20']);
});

test('ISSUE 1: a file modified externally is reconciled when reopened', async () => {
  const { doc, editor } = setup(SRC);
  await highlight(editor, 1, 8, 20);
  await decorations.flushPendingSave();
  decorations.disposeAllDecorations();

  // file changes on disk while closed: 3 lines added at the top
  doc.setTextSilently('h1\nh2\nh3\n' + SRC);
  await decorations.loadHighlightsFromStorage();
  decorations.reconcileDocument(doc as any, isRangeInComment as any);
  const fresh = new MockEditor(doc);
  state.visibleTextEditors = [fresh];
  decorations.restoreHighlightsForEditor(fresh as any);
  assert.deepEqual(fresh.shown(), ['4:8-4:20']);
});

test('ISSUE 1: an externally modified file never gets the highlight on an unrelated comment', async () => {
  const { doc, editor } = setup(SRC);
  await highlight(editor, 1, 8, 20);
  await decorations.flushPendingSave();
  decorations.disposeAllDecorations();

  doc.setTextSilently('const a = 1;\n// completely different\n// unrelated comment\n');
  await decorations.loadHighlightsFromStorage();
  decorations.reconcileDocument(doc as any, isRangeInComment as any);
  const fresh = new MockEditor(doc);
  state.visibleTextEditors = [fresh];
  decorations.restoreHighlightsForEditor(fresh as any);
  assert.deepEqual(fresh.shown(), []);
});

test('ISSUE 1: highlights saved by an older version (no text stored) still load', async () => {
  const { doc, editor } = setup(SRC);
  await memento.update('commentHighlighter.highlights', {
    'file:///a.js': [{ id: 'old', color: YELLOW, range: { start: { line: 1, character: 8 }, end: { line: 1, character: 20 } } }],
  });
  await decorations.loadHighlightsFromStorage();
  decorations.reconcileDocument(doc as any, isRangeInComment as any);
  decorations.restoreHighlightsForEditor(editor as any);
  assert.deepEqual(editor.shown(), ['1:8-1:20']);
  // upgraded: now it follows edits by text as well
  const stored = decorations.getHighlightsForDocument(doc as any)[0] as any;
  assert.equal(stored.text, 'fix this bug');
});

test('ISSUE 1: typing does not run a comment scan per keystroke (only touched highlights are re-checked, debounced)', async () => {
  const { doc, editor } = setup(SRC);
  await highlight(editor, 1, 8, 20);
  let calls = 0;
  const counting = (d: any, r: any) => { calls++; return isRangeInComment(d, r); };
  for (let i = 0; i < 20; i++) {
    decorations.trackDocumentChanges(doc.insert(3, 0, 'x') as any, counting as any); // far from the highlight
  }
  await tick();
  assert.equal(calls, 0);
  for (let i = 0; i < 20; i++) {
    decorations.trackDocumentChanges(doc.insert(1, 0, ' ') as any, counting as any); // on the highlight's line
  }
  await tick();
  assert.equal(calls, 1);
});

// ---------------- ISSUE 2: Remove Highlight must not delete everything ----------------

test('ISSUE 2: selection outside a comment removes nothing', async () => {
  const { editor } = setup(SRC);
  await highlight(editor, 1, 8, 20);
  await highlight(editor, 3, 3, 10);
  editor.selection = new Selection(0, 0, 0, 5); // "const"
  await removeHighlightCommand();
  assert.deepEqual(editor.shown(), ['1:8-1:20', '3:3-3:10']);
  assert.match(messages.at(-1)!.text, /not inside a comment/);
});

test('ISSUE 2: cursor with no highlight removes nothing and says so', async () => {
  const { editor } = setup(SRC);
  await highlight(editor, 1, 8, 20);
  editor.selection = new Selection(0, 3, 0, 3);
  await removeHighlightCommand();
  assert.deepEqual(editor.shown(), ['1:8-1:20']);
  assert.match(messages.at(-1)!.text, /nothing removed/);
});

test('ISSUE 2: multiple cursors never delete anything', async () => {
  const { editor } = setup(SRC);
  await highlight(editor, 1, 8, 20);
  editor.selections = [new Selection(1, 9, 1, 9), new Selection(3, 4, 3, 4)];
  await removeHighlightCommand();
  assert.deepEqual(editor.shown(), ['1:8-1:20']);
  assert.equal(messages.at(-1)!.kind, 'warn');
});

test('ISSUE 2: removes only the highlight at the cursor and keeps the others', async () => {
  const { doc, editor } = setup(SRC);
  await highlight(editor, 1, 8, 20, YELLOW);
  await highlight(editor, 3, 3, 10, GREEN);
  editor.selection = new Selection(1, 12, 1, 12);
  await removeHighlightCommand();
  assert.deepEqual(editor.shown(), ['3:3-3:10']);
  assert.equal(decorations.getHighlightsForDocument(doc as any).length, 1);
});

test('ISSUE 2: a partial selection inside a highlight removes just that highlight', async () => {
  const { editor } = setup(SRC);
  await highlight(editor, 1, 8, 20);
  await highlight(editor, 3, 3, 10);
  editor.selection = new Selection(1, 10, 1, 14); // part of "fix this bug"
  await removeHighlightCommand();
  assert.deepEqual(editor.shown(), ['3:3-3:10']);
});

test('ISSUE 2: removal is persisted', async () => {
  const { editor } = setup(SRC);
  await highlight(editor, 1, 8, 20);
  await highlight(editor, 3, 3, 10);
  editor.selection = new Selection(3, 5, 3, 5);
  await removeHighlightCommand();
  const saved = memento.get<Record<string, unknown[]>>('commentHighlighter.highlights')!;
  assert.equal(saved['file:///a.js'].length, 1);
});

test('ISSUE 2: "remove all" is a separate command that asks first and can be cancelled', async () => {
  const { editor } = setup(SRC);
  await highlight(editor, 1, 8, 20);
  await highlight(editor, 3, 3, 10);

  state.confirmAnswer = undefined; // user dismisses the dialog
  await removeAllHighlightsCommand();
  assert.equal(editor.shown().length, 2);

  state.confirmAnswer = 'Remove All';
  await removeAllHighlightsCommand();
  assert.deepEqual(editor.shown(), []);
});

// ---------------- Highlight only the selected text ----------------

test('only the selected characters are highlighted in a single-line block comment', async () => {
  const { editor } = setup('x = 1; /* keep this important note */\n');
  await highlight(editor, 0, 15, 24); // "important"
  assert.deepEqual(editor.shown(), ['0:15-0:24']);
});

test('only the selected text is highlighted inside a multi-line block comment (not the whole block)', async () => {
  const { doc, editor } = setup('/*\n * first line\n * second line\n */\ncode();\n');
  await highlight(editor, 2, 3, 9); // "second"
  assert.deepEqual(editor.shown(), ['2:3-2:9']);
  assert.equal(doc.getText(new Range(2, 3, 2, 9) as any), 'second');
});

test('a selection spanning two lines of one block comment highlights exactly that selection', async () => {
  const { editor } = setup('/*\n * first line\n * second line\n */\n');
  const sel = new Selection(1, 9, 2, 6);
  const res = await detectComment(editor as any, sel as any);
  assert.ok(res.isInComment);
  assert.deepEqual(
    [res.commentRange!.range.start.line, res.commentRange!.range.start.character, res.commentRange!.range.end.line, res.commentRange!.range.end.character],
    [1, 9, 2, 6]
  );
});

test('the decoration style is limited to the text: not whole-line, no border, vivid background', async () => {
  const { editor } = setup(SRC);
  await highlight(editor, 1, 8, 20);
  const opts = state.decorationTypes.at(-1)!.options;
  assert.equal(opts.isWholeLine, false);
  assert.equal(opts.border, undefined);
  assert.match(opts.backgroundColor, /^rgba\(\d+, \d+, \d+, 0\.9\)$/);
});

test('highlighting works the same way in other languages (python, html, sql)', async () => {
  const py = setup('x = 1  # remember this value\n', 'python', 'file:///a.py');
  await highlight(py.editor, 0, 9, 28);
  assert.deepEqual(py.editor.shown(), ['0:9-0:28']);

  const html = setup('<p>hi</p><!-- check this part -->\n', 'html', 'file:///a.html');
  await highlight(html.editor, 0, 20, 30);
  assert.deepEqual(html.editor.shown(), ['0:20-0:30']);

  const sql = setup('select 1; -- slow query here\n', 'sql', 'file:///a.sql');
  await highlight(sql.editor, 0, 13, 17);
  assert.deepEqual(sql.editor.shown(), ['0:13-0:17']);
});


// ---------------- Context menu: Remove Highlight condition ----------------

const range = (l1: number, c1: number, l2: number, c2: number) => new Range(l1, c1, l2, c2) as any;

test('CONTEXT: hasHighlightInRange is true for a cursor inside or at the edge of a highlight', async () => {
  const { doc, editor } = setup(SRC);
  await highlight(editor, 1, 8, 20);
  assert.equal(decorations.hasHighlightInRange(doc as any, range(1, 12, 1, 12)), true);
  assert.equal(decorations.hasHighlightInRange(doc as any, range(1, 8, 1, 8)), true);
  assert.equal(decorations.hasHighlightInRange(doc as any, range(1, 20, 1, 20)), true);
  assert.equal(decorations.hasHighlightInRange(doc as any, range(1, 3, 1, 3)), false);
  assert.equal(decorations.hasHighlightInRange(doc as any, range(0, 2, 0, 2)), false);
});

test('CONTEXT: hasHighlightInRange is true for partial and enclosing selections, false for touching/outside ones', async () => {
  const { doc, editor } = setup(SRC);
  await highlight(editor, 1, 8, 20);
  assert.equal(decorations.hasHighlightInRange(doc as any, range(1, 10, 1, 14)), true);  // inside
  assert.equal(decorations.hasHighlightInRange(doc as any, range(1, 3, 1, 12)), true);   // overlaps start
  assert.equal(decorations.hasHighlightInRange(doc as any, range(1, 15, 1, 22)), true);  // overlaps end
  assert.equal(decorations.hasHighlightInRange(doc as any, range(1, 0, 1, 22)), true);   // encloses
  assert.equal(decorations.hasHighlightInRange(doc as any, range(1, 3, 1, 8)), false);   // only touches the start
  assert.equal(decorations.hasHighlightInRange(doc as any, range(3, 3, 3, 10)), false);
});

test('CONTEXT: the condition follows edits and removals, and listeners are notified', async () => {
  const { doc, editor } = setup(SRC);
  let notified = 0;
  const sub = decorations.onDidChangeHighlights(() => { notified++; });
  await highlight(editor, 1, 8, 20);
  assert.ok(notified > 0);
  change(doc, doc.insert(0, 0, 'a\nb\n'));
  assert.equal(decorations.hasHighlightInRange(doc as any, range(1, 12, 1, 12)), false);
  assert.equal(decorations.hasHighlightInRange(doc as any, range(3, 12, 3, 12)), true);
  editor.selection = new Selection(3, 12, 3, 12);
  await removeHighlightCommand();
  assert.equal(decorations.hasHighlightInRange(doc as any, range(3, 12, 3, 12)), false);
  sub.dispose();
  const before = notified;
  await highlight(editor, 5, 3, 10);
  assert.equal(notified, before);
});

// ---------------- Recolor instead of stacking ----------------

test('RECOLOR: highlighting the same text in another color replaces the old color', async () => {
  const { doc, editor } = setup(SRC);
  await highlight(editor, 1, 8, 20, YELLOW);
  await highlight(editor, 1, 8, 20, GREEN);
  assert.deepEqual(editor.shown(), ['1:8-1:20']);
  assert.equal(decorations.getHighlightsForDocument(doc as any).length, 1);
  assert.equal((decorations.getHighlightsForDocument(doc as any)[0] as any).color, GREEN);
  // a single removal now clears it completely
  editor.selection = new Selection(1, 10, 1, 10);
  await removeHighlightCommand();
  assert.deepEqual(editor.shown(), []);
});

// ---------------- Persistence ----------------

const KEY = 'commentHighlighter.highlights';

test('PERSIST: untitled documents are never saved or loaded', async () => {
  const { editor } = setup(SRC, 'javascript', 'untitled:Untitled-1');
  await highlight(editor, 1, 8, 20);
  assert.deepEqual(editor.shown(), ['1:8-1:20']); // still works while open
  assert.equal(memento.get<Record<string, unknown>>(KEY)?.['untitled:Untitled-1'], undefined);

  await memento.update(KEY, { 'untitled:Untitled-1': [{ id: 'x', color: YELLOW, range: { start: { line: 1, character: 8 }, end: { line: 1, character: 20 } } }] });
  decorations.disposeAllDecorations();
  await decorations.loadHighlightsFromStorage();
  const fresh = setup(SRC, 'javascript', 'untitled:Untitled-1');
  decorations.restoreHighlightsForEditor(fresh.editor as any);
  assert.deepEqual(fresh.editor.shown(), []); // a new untitled file does not inherit old highlights
  assert.equal(memento.get<Record<string, unknown>>(KEY)?.['untitled:Untitled-1'], undefined); // and the stale entry was cleaned
});

test('PERSIST: saving only rewrites this window\'s changes and keeps entries written by another window', async () => {
  const { editor } = setup(SRC, 'javascript', 'file:///a.js');
  await highlight(editor, 1, 8, 20);
  // another window stores a highlight for a different file
  const stored = memento.get<Record<string, unknown[]>>(KEY)!;
  await memento.update(KEY, { ...stored, 'file:///other.js': [{ id: 'o', color: GREEN, range: { start: { line: 0, character: 3 }, end: { line: 0, character: 6 } } }] });
  await highlight(editor, 3, 3, 10);
  const saved = memento.get<Record<string, unknown[]>>(KEY)!;
  assert.equal(saved['file:///a.js'].length, 2);
  assert.equal(saved['file:///other.js'].length, 1);
});

test('PERSIST: removing the last highlight of a file deletes its stored entry', async () => {
  const { editor } = setup(SRC);
  await highlight(editor, 1, 8, 20);
  editor.selection = new Selection(1, 10, 1, 10);
  await removeHighlightCommand();
  assert.equal(memento.get<Record<string, unknown>>(KEY)?.['file:///a.js'], undefined);
});

test('PERSIST: malformed stored entries are ignored and cleaned up', async () => {
  await memento.update(KEY, {
    'file:///bad1.js': 'nope',
    'file:///bad2.js': [{ id: 1, color: YELLOW }],
    'file:///good.js': [{ id: 'g', color: YELLOW, range: { start: { line: 1, character: 8 }, end: { line: 1, character: 20 } } }],
  });
  await decorations.loadHighlightsFromStorage();
  const saved = memento.get<Record<string, unknown>>(KEY)!;
  assert.deepEqual(Object.keys(saved), ['file:///good.js']);
});

test('PERSIST: highlights of files deleted outside VS Code are pruned; unreachable files are kept', async () => {
  await memento.update(KEY, {
    'file:///gone.js': [{ id: 'a', color: YELLOW, range: { start: { line: 1, character: 8 }, end: { line: 1, character: 20 } } }],
    'file:///slow.js': [{ id: 'b', color: YELLOW, range: { start: { line: 1, character: 8 }, end: { line: 1, character: 20 } } }],
    'file:///open.js': [{ id: 'c', color: YELLOW, range: { start: { line: 1, character: 8 }, end: { line: 1, character: 20 } } }],
  });
  await decorations.loadHighlightsFromStorage();
  state.missingUris.add('file:///gone.js');
  state.missingUris.add('file:///open.js');          // open documents are never pruned
  state.textDocuments = [{ uri: { toString: () => 'file:///open.js' } }];
  state.unreachableUris.add('file:///slow.js');      // not a definite "not found"
  await decorations.pruneMissingFiles();
  assert.deepEqual(Object.keys(memento.get<Record<string, unknown>>(KEY)!).sort(), ['file:///open.js', 'file:///slow.js']);
});

test('PERSIST: highlights follow a renamed file, and a renamed folder', async () => {
  const { doc, editor } = setup(SRC, 'javascript', 'file:///proj/src/a.js');
  await highlight(editor, 1, 8, 20);
  await decorations.renameDocumentHighlights('file:///proj/src/a.js', 'file:///proj/src/b.js');
  let saved = memento.get<Record<string, unknown>>(KEY)!;
  assert.deepEqual(Object.keys(saved), ['file:///proj/src/b.js']);

  await decorations.renameDocumentHighlights('file:///proj/src', 'file:///proj/lib');
  saved = memento.get<Record<string, unknown>>(KEY)!;
  assert.deepEqual(Object.keys(saved), ['file:///proj/lib/b.js']);

  // the reopened document shows them again
  const renamed = new MockDocument(SRC, 'javascript', 'file:///proj/lib/b.js');
  const ed = new MockEditor(renamed);
  state.visibleTextEditors = [ed];
  decorations.restoreHighlightsForEditor(ed as any);
  assert.deepEqual(ed.shown(), ['1:8-1:20']);
  void doc;
});

test('PERSIST: highlights of a deleted file (or folder) are forgotten', async () => {
  const { editor } = setup(SRC, 'javascript', 'file:///proj/src/a.js');
  await highlight(editor, 1, 8, 20);
  await decorations.deleteDocumentHighlights('file:///proj/src');
  assert.deepEqual(Object.keys(memento.get<Record<string, unknown>>(KEY) ?? {}), []);
});

test('PERSIST: a folder named like a prefix is not touched (src vs src2)', async () => {
  const { editor } = setup(SRC, 'javascript', 'file:///proj/src2/a.js');
  await highlight(editor, 1, 8, 20);
  await decorations.deleteDocumentHighlights('file:///proj/src');
  assert.deepEqual(Object.keys(memento.get<Record<string, unknown>>(KEY)!), ['file:///proj/src2/a.js']);
});

// ---------------- Colors / setting ----------------

test('COLOR: normalizeHexColor accepts #rgb/#rrggbb and rejects everything else', () => {
  assert.equal(colors.normalizeHexColor('#FF0'), '#ffff00');
  assert.equal(colors.normalizeHexColor('#90EE90'), '#90ee90');
  assert.equal(colors.normalizeHexColor(' 90ee90 '), '#90ee90');
  assert.equal(colors.normalizeHexColor('red'), undefined);
  assert.equal(colors.normalizeHexColor('#12345'), undefined);
  assert.equal(colors.normalizeHexColor(undefined), undefined);
});

test('COLOR: short hex colors produce a valid background (no NaN)', async () => {
  const { editor } = setup(SRC);
  await decorations.applyHighlight(editor as any, range(1, 8, 1, 20), { color: '#f00' });
  const bg = state.decorationTypes.at(-1)!.options.backgroundColor as string;
  assert.equal(bg, 'rgba(255, 0, 0, 0.9)');
});

test('SETTING: the Highlight Comment command uses commentHighlighter.highlightColor when it is set', async () => {
  const { editor } = setup(SRC);
  state.userSettings['highlightColor'] = '#ADD8E6';
  editor.selection = new Selection(1, 8, 1, 20);
  await highlightCommentCommand();
  assert.deepEqual(editor.shown(), ['1:8-1:20']);
  assert.equal((decorations.getHighlightsForDocument(editor.document as any)[0] as any).color, '#add8e6');
});

test('SETTING: an invalid color warns instead of highlighting, and no setting means the picker is shown', async () => {
  const { editor } = setup(SRC);
  state.userSettings['highlightColor'] = 'banana';
  editor.selection = new Selection(1, 8, 1, 20);
  await highlightCommentCommand(); // picker (mock returns no choice) -> nothing applied
  assert.deepEqual(editor.shown(), []);
  assert.ok(messages.some(m => m.kind === 'warn' && /hex color/.test(m.text)));

  state.userSettings = {};
  messages.length = 0;
  await highlightCommentCommand();
  assert.deepEqual(editor.shown(), []);
  assert.equal(messages.length, 0);
});

// ---------------- Language ids ----------------

test('LANGUAGES: shell scripts, JSX/TSX and JSONC are detected as comments', async () => {
  const sh = setup('echo hi # remember this\n', 'shellscript', 'file:///a.sh');
  await highlight(sh.editor, 0, 10, 23);
  const tsx = setup('const a = <b/>; // fix layout\n', 'typescriptreact', 'file:///a.tsx');
  await highlight(tsx.editor, 0, 18, 28);
  const jsonc = setup('{ "a": 1 } // note here\n', 'jsonc', 'file:///a.jsonc');
  await highlight(jsonc.editor, 0, 14, 23);
  assert.deepEqual([sh.editor.shown(), tsx.editor.shown(), jsonc.editor.shown()], [['0:10-0:23'], ['0:18-0:28'], ['0:14-0:23']]);
});

// ---------------- Package manifest ----------------

test('MANIFEST: activation events and menus reference the new language ids and commands', () => {
  const pkg = require('../../package.json');
  for (const id of ['shellscript', 'javascriptreact', 'typescriptreact', 'jsonc']) {
    assert.ok(pkg.activationEvents.includes(`onLanguage:${id}`), id);
  }
  const commands = pkg.contributes.commands.map((c: any) => c.command);
  assert.ok(commands.includes('comment-highlighter.removeAllHighlights'));
  const menu = pkg.contributes.menus['editor/context'];
  assert.equal(menu.find((m: any) => m.command === 'comment-highlighter.removeHighlight').when, 'commentHighlighter.hasHighlight');
  assert.match(menu.find((m: any) => m.submenu).when, /commentHighlighter\.inComment/);
});
