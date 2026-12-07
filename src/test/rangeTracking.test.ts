import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { applyChangesToRange, reconcileRange, TextIndex, Rng, TextChange } from '../utils/rangeTracking';

const r = (sl: number, sc: number, el: number, ec: number): Rng => ({
  start: { line: sl, character: sc },
  end: { line: el, character: ec },
});
const change = (range: Rng, text: string, rangeOffset = 0): TextChange => ({ range, text, rangeOffset });
const fmt = (x?: { range: Rng }) =>
  x ? `${x.range.start.line}:${x.range.start.character}-${x.range.end.line}:${x.range.end.character}` : 'gone';

// highlight on line 2, characters 10-20
const H = r(2, 10, 2, 20);

test('lines inserted above push the highlight down', () => {
  assert.equal(fmt(applyChangesToRange(H, [change(r(0, 0, 0, 0), 'a\nb\n')])), '4:10-4:20');
});

test('lines deleted above pull the highlight up', () => {
  assert.equal(fmt(applyChangesToRange(H, [change(r(0, 0, 2, 0), '')])), '0:10-0:20');
});

test('typing before the highlight on the same line shifts its columns', () => {
  assert.equal(fmt(applyChangesToRange(H, [change(r(2, 4, 2, 4), 'xyz')])), '2:13-2:23');
});

test('newline inserted before the highlight on its line moves it to the next line', () => {
  assert.equal(fmt(applyChangesToRange(H, [change(r(2, 4, 2, 4), '\n  ')])), '3:8-3:18');
});

test('text typed inside the highlight grows it', () => {
  assert.equal(fmt(applyChangesToRange(H, [change(r(2, 15, 2, 15), 'abc')])), '2:10-2:23');
});

test('text typed exactly at the start or end stays outside the highlight', () => {
  assert.equal(fmt(applyChangesToRange(H, [change(r(2, 10, 2, 10), 'abc')])), '2:13-2:23');
  assert.equal(fmt(applyChangesToRange(H, [change(r(2, 20, 2, 20), 'abc')])), '2:10-2:20');
});

test('edits after the highlight do not move it', () => {
  assert.equal(fmt(applyChangesToRange(H, [change(r(2, 25, 2, 25), 'abc')])), '2:10-2:20');
  assert.equal(fmt(applyChangesToRange(H, [change(r(5, 0, 5, 0), 'x\ny')])), '2:10-2:20');
});

test('deleting part of the highlight shrinks it', () => {
  assert.equal(fmt(applyChangesToRange(H, [change(r(2, 12, 2, 15), '')])), '2:10-2:17');
});

test('deleting the whole highlighted text removes it', () => {
  assert.equal(fmt(applyChangesToRange(H, [change(r(2, 8, 2, 22), '')])), 'gone');
});

test('a replacement overlapping the start only cuts that side', () => {
  assert.equal(fmt(applyChangesToRange(H, [change(r(2, 5, 2, 13), 'Q')])), '2:6-2:13');
});

test('a replacement overlapping the end only cuts that side', () => {
  assert.equal(fmt(applyChangesToRange(H, [change(r(2, 17, 2, 25), 'Q')])), '2:10-2:17');
});

test('multi-line highlight: insertion on a middle line expands it', () => {
  const m = r(1, 5, 3, 4);
  assert.equal(fmt(applyChangesToRange(m, [change(r(2, 0, 2, 0), 'a\nb\n')])), '1:5-5:4');
});

test('multiple changes in one event are applied against the original coordinates', () => {
  // original document coordinates: insert 2 lines at line 0, and 3 chars on the highlight's line before it
  const changes = [
    change(r(0, 0, 0, 0), 'a\nb\n', 0),
    change(r(2, 4, 2, 4), 'xyz', 30),
    change(r(2, 22, 2, 22), '!!', 48), // after the highlight: no effect
  ];
  assert.equal(fmt(applyChangesToRange(H, changes)), '4:13-4:23');
});

test('multiple changes: deletion above and insertion inside combine correctly', () => {
  const changes = [
    change(r(0, 0, 1, 0), '', 0),            // delete line 0
    change(r(2, 15, 2, 15), 'ZZ', 40),       // insert inside highlight
  ];
  assert.equal(fmt(applyChangesToRange(H, changes)), '1:10-1:22');
});

test('touched is only set for changes on the highlight lines', () => {
  assert.equal(applyChangesToRange(H, [change(r(0, 0, 0, 0), 'a\n')])!.touched, false);
  assert.equal(applyChangesToRange(H, [change(r(2, 0, 2, 0), 'a')])!.touched, true);
});

// ---- reconcile ----

const always = () => true;

test('reconcile keeps a highlight whose text is unchanged', () => {
  const idx = new TextIndex('x\n// TODO fix this bug\n');
  const res = reconcileRange(idx, { range: r(1, 8, 1, 20), text: 'fix this bug', lineText: '// TODO fix this bug' }, always);
  assert.equal(res.status, 'kept');
});

test('reconcile re-locates a highlight after lines were inserted externally', () => {
  const idx = new TextIndex('a\nb\nc\n// TODO fix this bug\n');
  const res = reconcileRange(idx, { range: r(1, 8, 1, 20), text: 'fix this bug', lineText: '// TODO fix this bug' }, always);
  assert.equal(res.status, 'moved');
  assert.equal(fmt(res as any), '3:8-3:20');
});

test('reconcile drops the highlight when the text is gone', () => {
  const idx = new TextIndex('// something else\n');
  const res = reconcileRange(idx, { range: r(0, 3, 0, 15), text: 'fix this bug', lineText: '// fix this bug' }, always);
  assert.equal(res.status, 'dropped');
});

test('reconcile does not attach to an unrelated comment when the text occurs twice on different lines', () => {
  const idx = new TextIndex('// note: remember\n// other: remember\n');
  const res = reconcileRange(idx, { range: r(5, 0, 5, 8), text: 'remember', lineText: '// todo: remember' }, always);
  assert.equal(res.status, 'dropped');
});

test('reconcile uses the stored line to pick between identical texts', () => {
  const idx = new TextIndex('// a: remember\n// b: remember\n');
  const res = reconcileRange(idx, { range: r(9, 0, 9, 8), text: 'remember', lineText: '// b: remember' }, always);
  assert.equal(res.status, 'moved');
  assert.equal(fmt(res as any), '1:6-1:14');
});

test('reconcile ignores occurrences that are not inside a comment', () => {
  const idx = new TextIndex('const s = "fix this bug";\n');
  const res = reconcileRange(idx, { range: r(3, 0, 3, 12), text: 'fix this bug' }, () => false);
  assert.equal(res.status, 'dropped');
});

test('reconcile of a legacy highlight (no stored text) validates only the position', () => {
  const idx = new TextIndex('// hello world\n');
  assert.equal(reconcileRange(idx, { range: r(0, 3, 0, 8) }, always).status, 'kept');
  assert.equal(reconcileRange(idx, { range: r(4, 0, 4, 3) }, always).status, 'dropped');
  assert.equal(reconcileRange(idx, { range: r(0, 3, 0, 8) }, () => false).status, 'dropped');
});

test('TextIndex handles CRLF line text and offsets', () => {
  const idx = new TextIndex('ab\r\ncd\r\n');
  assert.equal(idx.lineText(0), 'ab');
  assert.equal(idx.lineText(1), 'cd');
  assert.deepEqual(idx.positionAt(idx.offsetAt({ line: 1, character: 1 })), { line: 1, character: 1 });
});
