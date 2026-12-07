/**
 * Pure (VS Code independent) helpers for keeping highlight ranges attached to
 * their text while a document is edited, and for re-locating them after the
 * file changed outside of the editor.
 *
 * Positions are zero-based {line, character}, exactly like vscode.Position.
 */

export interface Pos {
  line: number;
  character: number;
}

export interface Rng {
  start: Pos;
  end: Pos;
}

/**
 * One entry of TextDocumentChangeEvent.contentChanges.
 * All ranges in a single event refer to the document *before* the event.
 */
export interface TextChange {
  range: Rng;
  rangeOffset: number;
  text: string;
}

function comparePos(a: Pos, b: Pos): number {
  return a.line !== b.line ? a.line - b.line : a.character - b.character;
}

/** Position just after `text` was inserted at `start`. */
function endOfInserted(start: Pos, text: string): Pos {
  const lastNewline = text.lastIndexOf('\n');
  if (lastNewline === -1) {
    return { line: start.line, character: start.character + text.length };
  }
  let newlines = 0;
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) === 10) {
      newlines++;
    }
  }
  return { line: start.line + newlines, character: text.length - lastNewline - 1 };
}

/** Moves a position that lies at/after the end of a replaced range. */
function shiftAfter(p: Pos, replaced: Rng, text: string): Pos {
  const inserted = endOfInserted(replaced.start, text);
  if (p.line === replaced.end.line) {
    return { line: inserted.line, character: inserted.character + (p.character - replaced.end.character) };
  }
  return { line: p.line + (inserted.line - replaced.end.line), character: p.character };
}

/**
 * Start of a highlight: text typed at or inside the replaced region ends up
 * *before* the highlight, so the start moves behind the inserted text.
 */
function mapStart(p: Pos, replaced: Rng, text: string): Pos {
  if (comparePos(p, replaced.start) < 0) {
    return p;
  }
  if (comparePos(p, replaced.end) < 0) {
    return endOfInserted(replaced.start, text);
  }
  return shiftAfter(p, replaced, text);
}

/**
 * End of a highlight: text typed exactly at the end stays outside, text typed
 * inside the highlight is included, and a replaced region that straddles the
 * end cuts the highlight at the start of that region.
 */
function mapEnd(p: Pos, replaced: Rng, text: string): Pos {
  if (comparePos(p, replaced.start) <= 0) {
    return p;
  }
  if (comparePos(p, replaced.end) >= 0) {
    return shiftAfter(p, replaced, text);
  }
  return replaced.start;
}

export interface TrackedRange {
  range: Rng;
  /** True when some change happened on one of the lines the range occupies. */
  touched: boolean;
}

/**
 * Applies the content changes of one document change event to a range.
 * Returns undefined when the highlighted text no longer exists (range is empty).
 */
export function applyChangesToRange(range: Rng, changes: readonly TextChange[]): TrackedRange | undefined {
  // Apply from the end of the document to the start so that the coordinates of
  // the remaining (earlier) changes stay valid - same order VS Code uses.
  const ordered = [...changes].sort((a, b) => b.rangeOffset - a.rangeOffset);
  let start = range.start;
  let end = range.end;
  let touched = false;

  for (const change of ordered) {
    if (change.range.end.line >= start.line && change.range.start.line <= end.line) {
      touched = true;
    }
    const newStart = mapStart(start, change.range, change.text);
    const newEnd = mapEnd(end, change.range, change.text);
    start = newStart;
    end = newEnd;
  }

  if (comparePos(start, end) >= 0) {
    return undefined;
  }
  return { range: { start, end }, touched };
}

/** Maps line/character to offsets and back for a fixed text. */
export class TextIndex {
  private readonly lineStarts: number[] = [0];

  constructor(public readonly text: string) {
    for (let i = 0; i < text.length; i++) {
      if (text.charCodeAt(i) === 10) {
        this.lineStarts.push(i + 1);
      }
    }
  }

  get lineCount(): number {
    return this.lineStarts.length;
  }

  isValid(p: Pos): boolean {
    return p.line >= 0 && p.line < this.lineStarts.length && p.character >= 0 && p.character <= this.lineLength(p.line);
  }

  lineText(line: number): string {
    const start = this.lineStarts[line];
    let end = line + 1 < this.lineStarts.length ? this.lineStarts[line + 1] - 1 : this.text.length;
    if (end > start && this.text.charCodeAt(end - 1) === 13) {
      end--;
    }
    return this.text.slice(start, end);
  }

  private lineLength(line: number): number {
    return this.lineText(line).length;
  }

  offsetAt(p: Pos): number {
    return this.lineStarts[p.line] + p.character;
  }

  positionAt(offset: number): Pos {
    let lo = 0;
    let hi = this.lineStarts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.lineStarts[mid] <= offset) {
        lo = mid;
      } else {
        hi = mid - 1;
      }
    }
    return { line: lo, character: offset - this.lineStarts[lo] };
  }

  slice(range: Rng): string {
    return this.text.slice(this.offsetAt(range.start), this.offsetAt(range.end));
  }
}

export interface StoredHighlightInfo {
  range: Rng;
  /** Text that was highlighted. Missing for highlights saved by older versions. */
  text?: string;
  /** The full line the highlight started on (used to tell identical texts apart). */
  lineText?: string;
}

export type ReconcileResult =
  | { status: 'kept'; range: Rng }
  | { status: 'moved'; range: Rng }
  | { status: 'dropped' };

/** Texts shorter than this are only re-attached when their line also matches. */
const MIN_UNIQUE_TEXT_LENGTH = 4;

/**
 * Validates a stored highlight against the current text of a document.
 *
 * - Same text at the stored range and still in a comment: kept.
 * - Otherwise the text is searched for inside comments. It is only re-attached
 *   when the match is unambiguous; anything doubtful is dropped so a highlight
 *   never lands on an unrelated comment.
 */
export function reconcileRange(
  index: TextIndex,
  info: StoredHighlightInfo,
  isCommentRange: (range: Rng) => boolean
): ReconcileResult {
  const { range, text, lineText } = info;
  const rangeValid = index.isValid(range.start) && index.isValid(range.end) && comparePos(range.start, range.end) < 0;

  if (text === undefined || text.length === 0) {
    // Legacy highlight without stored text: all we can do is validate the position.
    return rangeValid && isCommentRange(range) ? { status: 'kept', range } : { status: 'dropped' };
  }

  if (rangeValid && index.slice(range) === text && isCommentRange(range)) {
    return { status: 'kept', range };
  }

  const candidates: Rng[] = [];
  let from = 0;
  for (;;) {
    const found = index.text.indexOf(text, from);
    if (found === -1) {
      break;
    }
    const candidate = { start: index.positionAt(found), end: index.positionAt(found + text.length) };
    if (isCommentRange(candidate)) {
      candidates.push(candidate);
    }
    from = found + 1;
  }

  if (candidates.length === 0) {
    return { status: 'dropped' };
  }

  const sameLine = lineText === undefined ? [] : candidates.filter(c => index.lineText(c.start.line) === lineText);

  if (sameLine.length === 1) {
    return { status: 'moved', range: sameLine[0] };
  }
  if (sameLine.length > 1) {
    const sameAsBefore = sameLine.filter(c => c.start.line === range.start.line);
    return sameAsBefore.length === 1 ? { status: 'moved', range: sameAsBefore[0] } : { status: 'dropped' };
  }
  if (candidates.length === 1 && text.trim().length >= MIN_UNIQUE_TEXT_LENGTH) {
    return { status: 'moved', range: candidates[0] };
  }
  return { status: 'dropped' };
}
