import { mock } from './setup';
import { test, beforeEach, after } from 'node:test';
import * as assert from 'node:assert/strict';
import * as decorations from '../utils/decorations';
import { HighlightTreeProvider } from '../highlights/highlightManager';

const { MockDocument, MockEditor, MockMemento, Range, state } = mock;
const KEY = 'commentHighlighter.highlights';
const A = 'file:///projects/a';
const B = 'file:///projects/b';
const TEXT = '// first note\n// second note\n';

/** One simulated VS Code window: its own in-memory store, the shared globalState. */
interface Window { folders: string[] | undefined; docs: string[] }

let shared: InstanceType<typeof MockMemento>;
const defaultFolders = state.workspaceFolders;

beforeEach(() => {
  decorations.disposeAllDecorations();
  shared = new MockMemento();
  state.visibleTextEditors = [];
  state.textDocuments = [];
  state.diskDocuments.clear();
});
after(() => { state.workspaceFolders = defaultFolders; });

/** Switches the module-level store to the given window, loading from shared storage. */
async function openWindow(win: Window) {
  await decorations.flushPendingSave();
  decorations.disposeAllDecorations();
  state.workspaceFolders = win.folders?.map(f => ({ uri: { toString: () => f } }));
  decorations.setExtensionContext({ globalState: shared } as never);
  state.visibleTextEditors = [];
  state.textDocuments = [];
  const editors = win.docs.map(uri => {
    const editor = new MockEditor(new MockDocument(TEXT, 'javascript', uri));
    state.textDocuments.push(editor.document);
    state.visibleTextEditors.push(editor);
    return editor;
  });
  await decorations.loadHighlightsFromStorage();
  return editors;
}

const add = (editor: InstanceType<typeof MockEditor>, line: number, color = '#ffea00') =>
  decorations.applyHighlight(editor as never, new Range(line, 3, line, 8) as never, { color });
const uris = () => decorations.getAllHighlights().map(h => h.uri).sort();

test('a highlight made in project A is not visible in project B, and vice versa', async () => {
  const [a] = await openWindow({ folders: [A], docs: [`${A}/x.js`] });
  await add(a, 0);
  await decorations.flushPendingSave();

  const [b] = await openWindow({ folders: [B], docs: [`${B}/y.js`] });
  assert.deepEqual(uris(), []);
  await add(b, 1);
  await decorations.flushPendingSave();

  await openWindow({ folders: [A], docs: [] });
  assert.deepEqual(uris(), [`${A}/x.js`]);
  await openWindow({ folders: [B], docs: [] });
  assert.deepEqual(uris(), [`${B}/y.js`]);
});

test('windows open at the same time stay isolated after focus sync', async () => {
  const [a] = await openWindow({ folders: [A], docs: [`${A}/x.js`] });
  await add(a, 0);
  await decorations.flushPendingSave();
  // window B writes to the shared storage while A is open
  const [b] = await openWindow({ folders: [B], docs: [`${B}/y.js`] });
  await add(b, 0);
  await decorations.flushPendingSave();
  // window A regains focus: it must not adopt B's entry
  await openWindow({ folders: [A], docs: [`${A}/x.js`] });
  assert.equal(await decorations.syncFromStorage(), false);
  assert.deepEqual(uris(), [`${A}/x.js`]);
  // and its sync still picks up its own project's changes
  const stored = shared.get<Record<string, unknown[]>>(KEY)!;
  await shared.update(KEY, { ...stored, [`${A}/z.js`]: [{ id: 'z', color: '#ffea00', range: { start: { line: 0, character: 3 }, end: { line: 0, character: 8 } } }] });
  assert.equal(await decorations.syncFromStorage(), true);
  assert.deepEqual(uris(), [`${A}/x.js`, `${A}/z.js`]);
});

test('updating and deleting in A leaves B\'s stored highlights untouched', async () => {
  const [b] = await openWindow({ folders: [B], docs: [`${B}/y.js`] });
  await add(b, 0);
  await decorations.flushPendingSave();
  const before = JSON.stringify(shared.get<Record<string, unknown>>(KEY)![`${B}/y.js`]);

  const [a] = await openWindow({ folders: [A], docs: [`${A}/x.js`] });
  await add(a, 0);
  const record = decorations.getAllHighlights()[0];
  await decorations.updateHighlightMetadata(record.uri, record.id, { color: '#ff5252' });
  await decorations.removeHighlightById(record.uri, record.id);
  await decorations.deleteDocumentHighlights(A); // folder delete
  await decorations.pruneMissingFiles();
  await decorations.flushPendingSave();

  const stored = shared.get<Record<string, unknown>>(KEY)!;
  assert.equal(JSON.stringify(stored[`${B}/y.js`]), before);
  assert.equal(stored[`${A}/x.js`], undefined);
});

test('the Comment Manager lists only the current project\'s highlights', async () => {
  const [a] = await openWindow({ folders: [A], docs: [`${A}/x.js`] });
  await add(a, 0);
  await decorations.flushPendingSave();
  const [b] = await openWindow({ folders: [B], docs: [`${B}/y.js`] });
  await add(b, 0);
  await decorations.flushPendingSave();

  await openWindow({ folders: [A], docs: [] });
  const provider = new HighlightTreeProvider();
  try {
    const nodes = await provider.getChildren();
    assert.equal(nodes.length, 1);
    assert.equal(nodes[0].kind === 'file' && nodes[0].uri, `${A}/x.js`);
  } finally {
    provider.dispose();
  }
});

test('multi-root workspaces see every folder; a sibling with a shared prefix is excluded', async () => {
  await openWindow({ folders: [A, B], docs: [`${A}/x.js`, `${B}/y.js`, `${A}-other/z.js`] });
  const editors = state.visibleTextEditors as InstanceType<typeof MockEditor>[];
  for (const [i, editor] of editors.entries()) { await add(editor, i % 2); }
  await decorations.flushPendingSave();

  await openWindow({ folders: [A, B], docs: [] });
  assert.deepEqual(uris(), [`${A}/x.js`, `${B}/y.js`]); // `${A}-other` is not under A
  await openWindow({ folders: [A], docs: [] });
  assert.deepEqual(uris(), [`${A}/x.js`]);
});

test('single-project behaviour is unchanged, and a folderless window only sees open files', async () => {
  const [x] = await openWindow({ folders: [A], docs: [`${A}/x.js`] });
  await add(x, 0);
  await decorations.flushPendingSave();
  await openWindow({ folders: [A], docs: [`${A}/x.js`] });
  assert.deepEqual(uris(), [`${A}/x.js`]); // survives a reload

  await openWindow({ folders: undefined, docs: [] });
  assert.deepEqual(uris(), []); // no folder: other projects are not exposed
  await openWindow({ folders: undefined, docs: [`${A}/x.js`] });
  assert.deepEqual(uris(), [`${A}/x.js`]); // a file the window opened itself is its own
});
