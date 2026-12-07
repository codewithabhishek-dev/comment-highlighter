/**
 * Comment detection - determines if a selection is inside a comment.
 *
 * Uses a lexical scan of the document (see commentScanner.ts) instead of
 * searching lines for comment tokens, so comment markers inside strings are
 * ignored. Scan results are cached per document version.
 */

import * as vscode from 'vscode';
import { CommentDetectionResult } from '../types';
import { getSyntax } from './commentSyntax';
import { CommentRegion, findRegionContaining, scanComments } from './commentScanner';

interface CacheEntry {
  version: number;
  languageId: string;
  regions: CommentRegion[];
}

const MAX_CACHED_DOCUMENTS = 16;
const scanCache = new Map<string, CacheEntry>();

/**
 * Returns the comments of a document, or undefined when its language is not supported
 */
function getRegions(document: vscode.TextDocument): CommentRegion[] | undefined {
  const syntax = getSyntax(document.languageId);
  if (!syntax) {
    return undefined;
  }

  const key = document.uri.toString();
  const cached = scanCache.get(key);
  if (cached && cached.version === document.version && cached.languageId === document.languageId) {
    return cached.regions;
  }

  const regions = scanComments(document.getText(), syntax);
  scanCache.delete(key);
  scanCache.set(key, { version: document.version, languageId: document.languageId, regions });
  if (scanCache.size > MAX_CACHED_DOCUMENTS) {
    scanCache.delete(scanCache.keys().next().value as string);
  }
  return regions;
}

/** Forgets the cached scan of a document (call when it is closed). */
export function clearCommentCache(uri?: string): void {
  if (uri === undefined) {
    scanCache.clear();
  } else {
    scanCache.delete(uri);
  }
}

const isBlank = (s: string): boolean => s.trim().length === 0;
const leadingWhitespace = (s: string): number => s.length - s.trimStart().length;
const trailingWhitespace = (s: string): number => s.length - s.trimEnd().length;

/**
 * Detects whether a selection lies inside comments and returns the exact
 * text to highlight, one range per comment.
 *
 * - Whitespace around the selection is ignored when deciding whether it is in a comment.
 * - The highlighted ranges are exactly the selected text; only comment markers (and
 *   the padding next to them) are left out.
 * - A selection ending at column 0 of a later line is treated as ending on the previous line.
 * - Selecting comment markers is allowed; the markers themselves are not part
 *   of the highlighted ranges.
 * - Several consecutive line comments yield one range per line, so the second
 *   line's marker is never highlighted. A block comment yields a single range.
 * - If any non-blank part of the selection is outside a comment, it is not in a comment.
 */
function detectCommentInternal(
  document: vscode.TextDocument,
  selection: vscode.Selection
): CommentDetectionResult {
  const selectedText = document.getText(selection);

  if (selection.isEmpty || isBlank(selectedText)) {
    return { isInComment: false, selectedText: '' };
  }

  const notInComment: CommentDetectionResult = { isInComment: false, selectedText };
  const regions = getRegions(document);
  if (!regions || regions.length === 0) {
    return notInComment;
  }

  // A selection ending at column 0 of a later line adds an empty piece for that line,
  // which is skipped below, so it behaves as if it ended on the previous line.
  const endPosition = selection.end;

  const segments: vscode.Range[] = [];
  let segmentRegion: CommentRegion | undefined;
  let syntaxLabel = '';
  let isBlockComment = false;

  for (let line = selection.start.line; line <= endPosition.line; line++) {
    const lineText = document.lineAt(line).text;
    const from = line === selection.start.line ? selection.start.character : 0;
    const to = line === endPosition.line ? Math.min(endPosition.character, lineText.length) : lineText.length;
    const piece = lineText.slice(from, to);
    if (isBlank(piece)) {
      continue;
    }

    const pieceStart = from + leadingWhitespace(piece);
    const pieceEnd = to - trailingWhitespace(piece);
    const lineOffset = document.offsetAt(new vscode.Position(line, 0));

    const region = findRegionContaining(regions, lineOffset + pieceStart, lineOffset + pieceEnd);
    if (!region) {
      return notInComment;
    }

    // The highlighted text is exactly what was selected on this line. Only when a
    // comment marker clips the selection are the marker and the padding after it
    // (or before the closing marker) left out.
    let start = from;
    let end = to;
    if (lineOffset + start < region.contentStart) {
      start = region.contentStart - lineOffset;
      start += leadingWhitespace(lineText.slice(start, Math.max(start, end)));
    }
    if (lineOffset + end > region.contentEnd) {
      end = region.contentEnd - lineOffset;
      end -= trailingWhitespace(lineText.slice(Math.min(start, end), end));
    }
    if (end <= start) {
      continue; // only a marker on this line
    }

    if (region === segmentRegion && region.isBlock) {
      const previous = segments[segments.length - 1];
      segments[segments.length - 1] = new vscode.Range(previous.start, new vscode.Position(line, end));
    } else {
      segments.push(new vscode.Range(line, start, line, end));
    }
    segmentRegion = region;
    syntaxLabel = region.syntax;
    isBlockComment = region.isBlock;
  }

  if (segments.length === 0) {
    return notInComment;
  }

  return {
    isInComment: true,
    commentRange: { range: segments[0], commentSyntax: syntaxLabel, isBlockComment },
    ranges: segments,
    selectedText,
  };
}

/**
 * Main function to detect if a selection is inside a comment
 */
export async function detectComment(
  editor: vscode.TextEditor,
  selection: vscode.Selection
): Promise<CommentDetectionResult> {
  return detectCommentInternal(editor.document, selection);
}

/**
 * Synchronous version for context menu visibility checks
 */
export function detectCommentSync(
  editor: vscode.TextEditor,
  selection: vscode.Selection
): CommentDetectionResult {
  return detectCommentInternal(editor.document, selection);
}

/**
 * Checks if a specific range is within a comment (for decoration updates)
 */
export function isRangeInComment(
  document: vscode.TextDocument,
  range: vscode.Range
): boolean {
  return detectCommentInternal(document, new vscode.Selection(range.start, range.end)).isInComment;
}
