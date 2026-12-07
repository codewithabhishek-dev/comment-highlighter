/**
 * Finds the real comments of a source text: it walks the text once and skips
 * string and character literals, so a comment token inside a string (for
 * example "http://x" or "#tag") is never mistaken for a comment.
 *
 * Pure (no VS Code dependency). Offsets are indexes into the scanned text.
 */

import {
  BlockSpec,
  LineSpec,
  QuoteSpec,
  Syntax,
  SCRIPT_SYNTAX,
  STYLE_SYNTAX,
  STYLE_SYNTAX_PREPROCESSOR,
} from './commentSyntax';

export interface CommentRegion {
  /** Offset of the first character of the opening marker. */
  markerStart: number;
  /** Offset of the first commented character (just after the opening marker). */
  contentStart: number;
  /** Offset where the commented text ends (before the closing marker / at the line end). */
  contentEnd: number;
  /** Offset just after the closing marker (equals contentEnd for line comments). */
  end: number;
  isBlock: boolean;
  /** Human readable syntax: the line token, or `open...close` for block comments. */
  syntax: string;
}

const BOUNDARY_PREV = ';&|(';
const DASH_SYMBOLS = '!#$%&*+./<=>?@\\^|~:-';

function startsWith(text: string, token: string, at: number, to: number): boolean {
  return at + token.length <= to && text.startsWith(token, at);
}

/** Whether only whitespace lies between the line start and `at`. */
function atLineStart(text: string, at: number): boolean {
  for (let i = at - 1; i >= 0; i--) {
    const c = text[i];
    if (c === '\n') {
      return true;
    }
    if (c !== ' ' && c !== '\t' && c !== '\r') {
      return false;
    }
  }
  return true;
}

function lineEndOf(text: string, from: number, to: number): number {
  const idx = text.indexOf('\n', from);
  return idx === -1 || idx > to ? to : idx;
}

/** Offset of the end of a string literal that starts at `start`, or -1 when `start` is not a literal. */
function skipString(text: string, start: number, to: number, q: QuoteSpec): number {
  const close = q.close ?? q.open;
  let escape: string | false = q.escape === undefined ? '\\' : q.escape;
  let doubleClose = !!q.doubleClose;
  const bodyStart = start + q.open.length;

  if (q.charLiteral) {
    const next = text[bodyStart];
    if (next === '\\') {
      const limit = Math.min(to, bodyStart + 12);
      for (let j = bodyStart + 2; j < limit; j++) {
        if (text[j] === "'") {
          return j + 1;
        }
        if (text[j] === '\n') {
          break;
        }
      }
      return -1;
    }
    if (next === undefined || next === '\n' || next === "'") {
      return -1;
    }
    const width = next >= '\ud800' && next <= '\udbff' ? 2 : 1; // surrogate pair
    return text[bodyStart + width] === "'" && bodyStart + width < to ? bodyStart + width + 1 : -1;
  }

  if (q.afterOnly !== undefined) {
    let k = start - 1;
    while (k >= 0 && (text[k] === ' ' || text[k] === '\t')) {
      k--;
    }
    if (k >= 0 && text[k] !== '\n' && !q.afterOnly.includes(text[k])) {
      return -1;
    }
  }

  if (q.verbatimAt && start > 0 && text[start - 1] === '@') {
    escape = false;
    doubleClose = true;
  }

  let j = bodyStart;
  while (j < to) {
    const c = text[j];
    if (escape && c === escape) {
      j += 2;
      continue;
    }
    if (startsWith(text, close, j, to)) {
      if (doubleClose && startsWith(text, close, j + close.length, to)) {
        j += close.length * 2;
        continue;
      }
      return j + close.length;
    }
    if (c === '\n' && !q.multiline) {
      return j; // unterminated single-line string ends at the line end
    }
    j++;
  }
  return to;
}

/** Offset after the matching close of a block comment starting at `start`. */
function findBlockEnd(text: string, start: number, to: number, b: BlockSpec): { contentEnd: number; end: number } {
  let depth = 1;
  let i = start + b.open.length;
  while (i < to) {
    const nextClose = text.indexOf(b.close, i);
    if (nextClose === -1 || nextClose + b.close.length > to) {
      return { contentEnd: to, end: to };
    }
    if (b.nested) {
      const nextOpen = text.indexOf(b.open, i);
      if (nextOpen !== -1 && nextOpen < nextClose) {
        depth++;
        i = nextOpen + b.open.length;
        continue;
      }
    }
    depth--;
    if (depth === 0) {
      return { contentEnd: nextClose, end: nextClose + b.close.length };
    }
    i = nextClose + b.close.length;
  }
  return { contentEnd: to, end: to };
}

function matchLineComment(text: string, i: number, to: number, from: number, l: LineSpec): number {
  if (l.dashes) {
    if (text[i] !== '-') {
      return 0;
    }
    let j = i;
    while (j < to && text[j] === '-') {
      j++;
    }
    if (j - i < 2) {
      return 0;
    }
    if (i > from && DASH_SYMBOLS.includes(text[i - 1])) {
      return 0;
    }
    if (j < to && DASH_SYMBOLS.includes(text[j])) {
      return 0;
    }
    return j - i;
  }
  if (!startsWith(text, l.token, i, to)) {
    return 0;
  }
  if (l.notFollowedBy && text[i + l.token.length] === l.notFollowedBy) {
    return 0;
  }
  if (l.lineStartOnly && !atLineStart(text, i)) {
    return 0;
  }
  if (l.boundary && i > from) {
    const prev = text[i - 1];
    if (!(prev === ' ' || prev === '\t' || prev === '\n' || prev === '\r' || BOUNDARY_PREV.includes(prev))) {
      return 0;
    }
  }
  return l.token.length;
}

/** First characters of every token that matters, to skip ordinary characters quickly. */
function triggerChars(syn: Syntax): Set<string> {
  const set = new Set<string>();
  for (const l of syn.line) {
    set.add(l.dashes ? '-' : l.token[0]);
  }
  for (const b of syn.block) {
    set.add(b.open[0]);
  }
  for (const q of syn.quotes) {
    set.add(q.open[0]);
  }
  if (syn.luaBrackets) {
    set.add('-');
    set.add('[');
  }
  if (syn.cssUrl) {
    set.add('u');
    set.add('U');
  }
  return set;
}

const triggerCache = new WeakMap<Syntax, Set<string>>();
const sortedCache = new WeakMap<Syntax, { blocks: BlockSpec[]; quotes: QuoteSpec[] }>();

function prepare(syn: Syntax): { triggers: Set<string>; blocks: BlockSpec[]; quotes: QuoteSpec[] } {
  let triggers = triggerCache.get(syn);
  if (!triggers) {
    triggers = triggerChars(syn);
    triggerCache.set(syn, triggers);
  }
  let sorted = sortedCache.get(syn);
  if (!sorted) {
    sorted = {
      blocks: [...syn.block].sort((a, b) => b.open.length - a.open.length),
      quotes: [...syn.quotes].sort((a, b) => b.open.length - a.open.length),
    };
    sortedCache.set(syn, sorted);
  }
  return { triggers, ...sorted };
}

function blockSyntaxLabel(b: BlockSpec): string {
  return `${b.open}...${b.close.trim()}`;
}

/** Scans text[from, to) as code of the given syntax and appends the comments found. */
function scanCode(text: string, from: number, to: number, syn: Syntax, out: CommentRegion[]): void {
  const { triggers, blocks, quotes } = prepare(syn);
  let i = from;

  outer: while (i < to) {
    const ch = text[i];
    if (!triggers.has(ch)) {
      i++;
      continue;
    }

    // Lua long brackets: --[==[ comment ]==] and [==[ string ]==]
    if (syn.luaBrackets) {
      const m = /^(--)?\[(=*)\[/.exec(text.slice(i, i + 40));
      if (m) {
        const close = `]${m[2]}]`;
        const openLen = m[0].length;
        const idx = text.indexOf(close, i + openLen);
        const stop = idx === -1 || idx + close.length > to ? to : idx + close.length;
        if (m[1]) {
          out.push({
            markerStart: i,
            contentStart: i + openLen,
            contentEnd: idx === -1 || idx > to ? to : idx,
            end: stop,
            isBlock: true,
            syntax: '--[[...]]',
          });
        }
        i = stop;
        continue;
      }
    }

    for (const b of blocks) {
      if (startsWith(text, b.open, i, to) && (!b.lineStartOnly || atLineStart(text, i))) {
        const { contentEnd, end } = findBlockEnd(text, i, to, b);
        out.push({
          markerStart: i,
          contentStart: i + b.open.length,
          contentEnd,
          end,
          isBlock: true,
          syntax: blockSyntaxLabel(b),
        });
        i = end;
        continue outer;
      }
    }

    for (const l of syn.line) {
      const markerLen = matchLineComment(text, i, to, from, l);
      if (markerLen > 0) {
        const eol = lineEndOf(text, i + markerLen, to);
        const contentEnd = eol > i + markerLen && text[eol - 1] === '\r' ? eol - 1 : eol;
        out.push({
          markerStart: i,
          contentStart: i + markerLen,
          contentEnd,
          end: contentEnd,
          isBlock: false,
          syntax: l.token,
        });
        i = eol;
        continue outer;
      }
    }

    for (const q of quotes) {
      if (startsWith(text, q.open, i, to)) {
        const end = skipString(text, i, to, q);
        if (end !== -1) {
          i = Math.max(end, i + q.open.length);
          continue outer;
        }
        break; // not a literal (lifetime, digit separator, ...): treat as an ordinary character
      }
    }

    if (syn.cssUrl && (ch === 'u' || ch === 'U') && /^url\(/i.test(text.slice(i, i + 4)) &&
        (i === from || !/[\w-]/.test(text[i - 1]))) {
      let j = i + 4;
      while (j < to && (text[j] === ' ' || text[j] === '\t')) {
        j++;
      }
      if (text[j] !== '"' && text[j] !== "'") {
        const closeParen = text.indexOf(')', j);
        i = closeParen === -1 || closeParen > to ? to : closeParen + 1;
        continue;
      }
    }

    i++;
  }
}

/** Markup: <!-- --> comments, plus the comments inside <script> and <style> elements. */
function scanMarkup(text: string, syn: Syntax, out: CommentRegion[]): void {
  const withScripts = !!syn.markup?.scripts;
  const elementStart = /<(script|style)\b([^>]*)>/iy;
  let pos = 0;

  while (pos < text.length) {
    const lt = text.indexOf('<', pos);
    if (lt === -1) {
      break;
    }
    if (text.startsWith('<!--', lt)) {
      const close = text.indexOf('-->', lt + 4);
      const contentEnd = close === -1 ? text.length : close;
      const end = close === -1 ? text.length : close + 3;
      out.push({ markerStart: lt, contentStart: lt + 4, contentEnd, end, isBlock: true, syntax: '<!--...-->' });
      pos = end;
      continue;
    }
    if (withScripts) {
      elementStart.lastIndex = lt;
      const m = elementStart.exec(text);
      if (m) {
        const contentStart = lt + m[0].length;
        const tag = m[1].toLowerCase();
        const closeRe = new RegExp(`</${tag}\\b`, 'ig');
        closeRe.lastIndex = contentStart;
        const closeMatch = closeRe.exec(text);
        const contentEnd = closeMatch ? closeMatch.index : text.length;
        const inner = tag === 'script'
          ? SCRIPT_SYNTAX
          : /lang\s*=\s*["']?(scss|less|sass|stylus)/i.test(m[2]) ? STYLE_SYNTAX_PREPROCESSOR : STYLE_SYNTAX;
        scanCode(text, contentStart, contentEnd, inner, out);
        pos = contentEnd;
        continue;
      }
    }
    pos = lt + 1;
  }
}

/** PHP: only the code between <?php (or <?=) and ?> is scanned; a file without tags is all code. */
function scanPhp(text: string, syn: Syntax, out: CommentRegion[]): void {
  const open = /<\?(?:php|=)?/g;
  let m = open.exec(text);
  if (!m) {
    scanCode(text, 0, text.length, syn, out);
    return;
  }
  while (m) {
    const codeStart = m.index + m[0].length;
    const close = text.indexOf('?>', codeStart);
    const codeEnd = close === -1 ? text.length : close;
    scanCode(text, codeStart, codeEnd, syn, out);
    if (close === -1) {
      return;
    }
    open.lastIndex = close + 2;
    m = open.exec(text);
  }
}

/**
 * Returns every comment of the text in document order (regions never overlap).
 */
export function scanComments(text: string, syn: Syntax): CommentRegion[] {
  const out: CommentRegion[] = [];
  if (syn.markup) {
    scanMarkup(text, syn, out);
  } else if (syn.php) {
    scanPhp(text, syn, out);
  } else {
    scanCode(text, 0, text.length, syn, out);
  }
  return out.sort((a, b) => a.markerStart - b.markerStart);
}

/** Finds the comment containing the offset range [start, end], if any. */
export function findRegionContaining(regions: readonly CommentRegion[], start: number, end: number): CommentRegion | undefined {
  let lo = 0;
  let hi = regions.length - 1;
  let candidate = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (regions[mid].markerStart <= start) {
      candidate = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  if (candidate === -1) {
    return undefined;
  }
  const region = regions[candidate];
  return end <= region.end ? region : undefined;
}
