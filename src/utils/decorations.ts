/**
 * Decoration management - handles creating and applying text editor decorations
 * Tracks highlights per document and revalidates on document changes
 */

import * as vscode from 'vscode';
import { HighlightOptions } from '../types';
import { DEFAULT_HIGHLIGHT_COLOR, HIGHLIGHT_OPACITY, normalizeColor, readableTextColor, toRgba } from './colors';
import {
  Rng,
  TextChange,
  TextIndex,
  applyChangesToRange,
  reconcileRange,
} from './rangeTracking';

/**
 * Represents a single highlight (serializable for persistence)
 */
interface Highlight {
  id: string;
  range: vscode.Range;
  color: string;
  categoryId?: string;
  /** Highlighted text; lets us re-locate the highlight after external edits. */
  text?: string;
  /** Full line the highlight starts on; disambiguates identical texts. */
  lineText?: string;
  /** Runtime only: a change touched this highlight's lines, re-check it. */
  dirty?: boolean;
}

/**
 * Serializable version of Highlight for storage
 */
interface SerializableHighlight {
  id: string;
  range: {
    start: { line: number; character: number };
    end: { line: number; character: number };
  };
  color: string;
  categoryId?: string;
  /** Optional: absent in highlights saved by older versions. */
  text?: string;
  lineText?: string;
}

/** Read-only snapshot of a highlight for consumers such as the sidebar. */
export interface HighlightRecord {
  id: string;
  uri: string;
  range: vscode.Range;
  color: string;
  categoryId?: string;
  text?: string;
}

/**
 * Storage key for highlights in global state
 */
const HIGHLIGHTS_STORAGE_KEY = 'commentHighlighter.highlights';

/**
 * Extension context for accessing global state
 */
let extensionContext: vscode.ExtensionContext | undefined;

/**
 * Sets the extension context for persistence
 */
export function setExtensionContext(context: vscode.ExtensionContext): void {
  extensionContext = context;
}

/**
 * Track highlights per document
 * Key: document URI, Value: Map of color -> Set of highlights
 */
const documentHighlights = new Map<string, Map<string, Highlight[]>>();

/**
 * Cache for decoration types to avoid recreating them
 */
const decorationCache = new Map<string, vscode.TextEditorDecorationType>();

/**
 * Generates a cache key for a color
 */
const CACHE_KEY_PREFIX = 'highlight-';

function getCacheKey(color: string): string {
  return `${CACHE_KEY_PREFIX}${color}`;
}

/**
 * Generates a unique ID for a highlight
 */
function generateHighlightId(): string {
  return `hl-${Date.now()}-${Math.random().toString(36).slice(2, 11)}`;
}

/**
 * Creates a new TextEditorDecorationType for highlighting
 * Uses semi-transparent background so comment text remains readable
 */
function createHighlightDecoration(color: string): vscode.TextEditorDecorationType {
  // Marker look: a vivid background directly behind the highlighted characters,
  // and dark (or light) text on top of it for contrast. Deliberately nothing
  // else: no border, outline, radius, padding or margin, and never the whole
  // line, so the text keeps its exact size, font and position.
  return vscode.window.createTextEditorDecorationType({
    backgroundColor: toRgba(color, HIGHLIGHT_OPACITY),
    color: readableTextColor(color),
    isWholeLine: false,
    rangeBehavior: vscode.DecorationRangeBehavior.ClosedClosed,
  });
}

/**
 * Gets or creates a decoration type for the given color
 */
function getOrCreateDecoration(color: string): vscode.TextEditorDecorationType {
  const key = getCacheKey(color);
  
  let decorationType = decorationCache.get(key);
  if (!decorationType) {
    decorationType = createHighlightDecoration(color);
    decorationCache.set(key, decorationType);
  }
  
  return decorationType;
}

/**
 * Converts a Highlight to a SerializableHighlight for storage
 */
function highlightToSerializable(highlight: Highlight): SerializableHighlight {
  return {
    id: highlight.id,
    range: {
      start: { line: highlight.range.start.line, character: highlight.range.start.character },
      end: { line: highlight.range.end.line, character: highlight.range.end.character }
    },
    color: highlight.color,
    categoryId: highlight.categoryId,
    text: highlight.text,
    lineText: highlight.lineText
  };
}

/**
 * Converts a SerializableHighlight back to a Highlight
 */
function serializableToHighlight(serializable: SerializableHighlight): Highlight {
  return {
    id: serializable.id,
    range: new vscode.Range(
      new vscode.Position(serializable.range.start.line, serializable.range.start.character),
      new vscode.Position(serializable.range.end.line, serializable.range.end.character)
    ),
    color: normalizeColor(serializable.color) ?? DEFAULT_HIGHLIGHT_COLOR,
    categoryId: serializable.categoryId,
    text: serializable.text,
    lineText: serializable.lineText
  };
}

/**
 * Documents whose highlights changed in this window since the last save.
 * Saving only rewrites these entries on top of what is currently stored, so a
 * window never overwrites entries it did not touch.
 */
const dirtyUris = new Set<string>();

function markDirty(uri: string): void {
  dirtyUris.add(uri);
}

/**
 * Untitled documents (their URIs, "untitled:Untitled-1", are reused) and
 * virtual views of other content (git diffs, output) are not persisted, so
 * saved highlights can never reappear in an unrelated document.
 */
const NON_PERSISTED_SCHEMES = ['untitled', 'git', 'gitfs', 'output', 'vscode-scm', 'walkThrough'];

function isPersistable(uri: string): boolean {
  const scheme = uri.slice(0, uri.indexOf(':'));
  return !NON_PERSISTED_SCHEMES.includes(scheme);
}

/**
 * Highlights live in global state, which every VS Code window shares, so a
 * window may only load or adopt entries that belong to its own project: files
 * under one of its workspace folders (multi-root included) or documents it has
 * open. Stored entries of other projects are never read into memory, so they
 * can neither be shown nor modified (saves only write this window's URIs).
 */
export function isInCurrentWorkspace(uri: string): boolean {
  const folders = vscode.workspace.workspaceFolders ?? [];
  const inFolder = folders.some(folder => {
    const root = folder.uri.toString().replace(/\/+$/, '');
    return uri === root || uri.startsWith(root + '/');
  });
  return inFolder || vscode.workspace.textDocuments.some(document => document.uri.toString() === uri);
}

function isValidPosition(p: unknown): p is { line: number; character: number } {
  const pos = p as { line?: unknown; character?: unknown } | undefined;
  return !!pos && Number.isInteger(pos.line) && Number.isInteger(pos.character) &&
    (pos.line as number) >= 0 && (pos.character as number) >= 0;
}

function isValidSerializable(h: unknown): h is SerializableHighlight {
  const x = h as Partial<SerializableHighlight> | undefined;
  return !!x && typeof x.id === 'string' && typeof x.color === 'string' &&
    !!x.range && isValidPosition(x.range.start) && isValidPosition(x.range.end) &&
    (x.text === undefined || typeof x.text === 'string') &&
    (x.lineText === undefined || typeof x.lineText === 'string') &&
    (x.categoryId === undefined || typeof x.categoryId === 'string');
}

function serializeDocument(colorMap: Map<string, Highlight[]> | undefined): SerializableHighlight[] {
  const all: SerializableHighlight[] = [];
  for (const highlights of colorMap?.values() ?? []) {
    for (const highlight of highlights) {
      all.push(highlightToSerializable(highlight));
    }
  }
  return all;
}

/**
 * Saves the changed documents' highlights to global state, merged into the
 * entries other windows may have written in the meantime
 */
async function saveHighlightsToStorage(): Promise<void> {
  if (!extensionContext || dirtyUris.size === 0) {
    return;
  }

  const stored = extensionContext.globalState.get<Record<string, SerializableHighlight[]>>(HIGHLIGHTS_STORAGE_KEY) ?? {};
  const storageData: Record<string, SerializableHighlight[]> = { ...stored };

  for (const uri of dirtyUris) {
    const highlights = isPersistable(uri) ? serializeDocument(documentHighlights.get(uri)) : [];
    if (highlights.length > 0) {
      storageData[uri] = highlights;
    } else {
      delete storageData[uri];
    }
  }
  const written = [...dirtyUris];
  dirtyUris.clear();

  try {
    await extensionContext.globalState.update(HIGHLIGHTS_STORAGE_KEY, storageData);
  } catch (error) {
    // Keep the changes so the next save retries them
    for (const uri of written) {
      dirtyUris.add(uri);
    }
    console.error('Comment Highlighter: could not save highlights', error);
  }
}

/**
 * Loads highlights from global state, ignoring malformed or untitled entries
 */
export async function loadHighlightsFromStorage(): Promise<void> {
  if (!extensionContext) {
    return;
  }
  
  const storageData = extensionContext.globalState.get<Record<string, unknown>>(HIGHLIGHTS_STORAGE_KEY);
  if (!storageData || typeof storageData !== 'object') {
    return;
  }
  
  for (const [uri, highlights] of Object.entries(storageData)) {
    if (isPersistable(uri) && !isInCurrentWorkspace(uri)) {
      continue; // another project's entry: leave it untouched in storage
    }
    const valid = Array.isArray(highlights) ? highlights.filter(isValidSerializable) : [];
    if (!isPersistable(uri) || valid.length !== (Array.isArray(highlights) ? highlights.length : -1)) {
      markDirty(uri); // rewrite (or delete) the entry so the bad data is cleaned up
    }
    if (!isPersistable(uri)) {
      continue;
    }
    const colorMap = new Map<string, Highlight[]>();
    for (const serializable of valid) {
      const highlight = serializableToHighlight(serializable);
      if (!colorMap.has(highlight.color)) {
        colorMap.set(highlight.color, []);
      }
      colorMap.get(highlight.color)!.push(highlight);
    }
    if (valid.length > 0) {
      if (dropDuplicateRanges(colorMap)) {
        markDirty(uri);
      }
      documentHighlights.set(uri, colorMap);
    }
  }
  
  if (dirtyUris.size > 0) {
    await saveHighlightsToStorage();
  }
  fireHighlightsChanged();
}

/**
 * A range can only have one color. Older versions could store the same range
 * in several colors; the last one stored wins. Returns whether anything was dropped.
 */
function dropDuplicateRanges(colorMap: Map<string, Highlight[]>): boolean {
  const seen = new Set<string>();
  let dropped = false;
  const colors = [...colorMap.keys()].reverse();
  for (const color of colors) {
    const kept = (colorMap.get(color) ?? []).slice().reverse().filter(h => {
      const key = `${h.range.start.line}:${h.range.start.character}-${h.range.end.line}:${h.range.end.character}`;
      if (seen.has(key)) {
        dropped = true;
        return false;
      }
      seen.add(key);
      return true;
    }).reverse();
    colorMap.set(color, kept);
  }
  return dropped;
}

/**
 * Gets the highlights map for a document
 */
function getDocumentHighlights(document: vscode.TextDocument): Map<string, Highlight[]> {
  const uri = document.uri.toString();
  if (!documentHighlights.has(uri)) {
    documentHighlights.set(uri, new Map());
  }
  return documentHighlights.get(uri)!;
}

/**
 * Maximum text length stored per highlight for re-location. Longer highlights
 * fall back to position-only validation.
 */
const MAX_STORED_TEXT_LENGTH = 2000;

/**
 * Captures the text and line of a range so the highlight can be found again
 */
function captureContext(document: vscode.TextDocument, range: vscode.Range): { text?: string; lineText?: string } {
  const text = document.getText(range);
  if (text.length > MAX_STORED_TEXT_LENGTH) {
    return {};
  }
  return { text, lineText: document.lineAt(range.start.line).text };
}

function toRng(range: vscode.Range): Rng {
  return {
    start: { line: range.start.line, character: range.start.character },
    end: { line: range.end.line, character: range.end.character }
  };
}

function fromRng(range: Rng): vscode.Range {
  return new vscode.Range(range.start.line, range.start.character, range.end.line, range.end.character);
}

/**
 * The ranges to paint for a highlight. A single-line highlight is painted exactly
 * as stored. A multi-line highlight is painted line by line from the first to the
 * last non-blank character, so VS Code does not fill the indentation and the empty
 * space at the end of the middle lines (which would look like a big block).
 */
function renderRanges(document: vscode.TextDocument, range: vscode.Range): vscode.Range[] {
  if (range.start.line === range.end.line) {
    return [range];
  }
  const parts: vscode.Range[] = [];
  for (let line = range.start.line; line <= range.end.line && line < document.lineCount; line++) {
    const text = document.lineAt(line).text;
    const from = line === range.start.line ? range.start.character : text.length - text.trimStart().length;
    const to = line === range.end.line ? range.end.character : text.trimEnd().length;
    if (to > from) {
      parts.push(new vscode.Range(line, from, line, to));
    }
  }
  return parts;
}

/**
 * Sets the decorations of every known color on an editor. Colors without
 * highlights are explicitly cleared, so stale decorations never remain.
 */
function applyDocumentHighlights(editor: vscode.TextEditor): void {
  const highlightsMap = documentHighlights.get(editor.document.uri.toString()) ?? new Map<string, Highlight[]>();

  for (const color of highlightsMap.keys()) {
    getOrCreateDecoration(color);
  }

  for (const [key, decorationType] of decorationCache) {
    const color = key.slice(CACHE_KEY_PREFIX.length);
    const highlights = highlightsMap.get(color) ?? [];
    const decorationOptions: vscode.DecorationOptions[] = highlights.flatMap(h =>
      renderRanges(editor.document, h.range).map(range => ({
        range,
        hoverMessage: `Highlighted comment (${color})`
      }))
    );
    editor.setDecorations(decorationType, decorationOptions);
  }
}

const highlightListeners = new Set<(uri?: string) => void>();

function fireHighlightsChanged(uri?: string): void {
  for (const listener of [...highlightListeners]) {
    listener(uri);
  }
}

/**
 * Registers a callback fired whenever the highlights of any document change
 * (used to keep context-menu conditions up to date)
 */
export function onDidChangeHighlights(listener: (uri?: string) => void): { dispose(): void } {
  highlightListeners.add(listener);
  return { dispose: () => { highlightListeners.delete(listener); } };
}

/**
 * Whether a highlight is at a cursor position (empty range, edges included)
 * or overlaps a selection
 */
function highlightMatchesRange(highlight: Highlight, range: vscode.Range): boolean {
  return range.isEmpty
    ? highlight.range.start.isBeforeOrEqual(range.start) && highlight.range.end.isAfterOrEqual(range.start)
    : highlight.range.start.isBefore(range.end) && highlight.range.end.isAfter(range.start);
}

/**
 * Whether the cursor/selection is on at least one highlight, whatever its color
 */
export function hasHighlightInRange(document: vscode.TextDocument, range: vscode.Range): boolean {
  const highlightsMap = documentHighlights.get(document.uri.toString());
  if (!highlightsMap) {
    return false;
  }
  for (const highlights of highlightsMap.values()) {
    if (highlights.some(h => highlightMatchesRange(h, range))) {
      return true;
    }
  }
  return false;
}

/**
 * Refreshes decorations in every visible editor showing the document
 * (split views included), plus the given editor.
 */
function refreshDocumentEditors(document: vscode.TextDocument, primary?: vscode.TextEditor): void {
  const uri = document.uri.toString();
  fireHighlightsChanged(uri);
  if (primary) {
    applyDocumentHighlights(primary);
  }
  for (const editor of vscode.window.visibleTextEditors) {
    if (editor !== primary && editor.document.uri.toString() === uri) {
      applyDocumentHighlights(editor);
    }
  }
}

/**
 * Applies a highlight decoration to the given range in the editor.
 * The same range can only have one color: highlighting it again with another
 * color recolors it, and with the same color changes nothing.
 */
export async function applyHighlight(
  editor: vscode.TextEditor,
  range: vscode.Range,
  options: HighlightOptions
): Promise<void> {
  const color = normalizeColor(options.color) ?? DEFAULT_HIGHLIGHT_COLOR;
  const highlightsMap = getDocumentHighlights(editor.document);
  const sameRange = (h: Highlight): boolean =>
    h.range.start.isEqual(range.start) && h.range.end.isEqual(range.end);

  const existing = [...highlightsMap.values()].flat().find(sameRange);
  if (existing) {
    const categoryChanged = options.categoryId !== undefined && existing.categoryId !== options.categoryId;
    if (categoryChanged) {
      existing.categoryId = options.categoryId;
    }
    if (existing.color === color && !categoryChanged) {
      return;
    }
    for (const [existingColor, highlights] of highlightsMap) {
      const kept = highlights.filter(highlight => highlight !== existing);
      if (kept.length !== highlights.length) {
        if (kept.length === 0) {
          highlightsMap.delete(existingColor);
        } else {
          highlightsMap.set(existingColor, kept);
        }
      }
    }
    existing.color = color;
    highlightsMap.set(color, [...(highlightsMap.get(color) ?? []), existing]);
    markDirty(editor.document.uri.toString());
    refreshDocumentEditors(editor.document, editor);
    await saveHighlightsToStorage();
    return;
  }

  if (!highlightsMap.has(color)) {
    highlightsMap.set(color, []);
  }
  highlightsMap.get(color)!.push({
    id: generateHighlightId(),
    range,
    color,
    categoryId: options.categoryId,
    ...captureContext(editor.document, range)
  });
  markDirty(editor.document.uri.toString());

  // Re-apply every color so all existing highlights stay in place
  refreshDocumentEditors(editor.document, editor);

  await saveHighlightsToStorage();
}

/**
 * Removes the highlights at a cursor position (empty range) or overlapping a
 * selection, whatever their color; nothing else is touched.
 *
 * A cursor exactly between two touching highlights is ambiguous: nothing is
 * removed and `ambiguous` is reported, so the user can select the one to remove.
 */
export async function removeHighlightsInRange(
  editor: vscode.TextEditor,
  range: vscode.Range
): Promise<{ removed: number; ambiguous: boolean }> {
  const highlightsMap = getDocumentHighlights(editor.document);
  const matching = new Set<Highlight>();
  for (const highlights of highlightsMap.values()) {
    for (const h of highlights) {
      if (highlightMatchesRange(h, range)) {
        matching.add(h);
      }
    }
  }

  if (range.isEmpty && matching.size > 1) {
    // Prefer a highlight the cursor is strictly inside; edge-only matches are ambiguous
    const inside = [...matching].filter(h => h.range.start.isBefore(range.start) && h.range.end.isAfter(range.start));
    if (inside.length === 0) {
      return { removed: 0, ambiguous: true };
    }
    matching.clear();
    inside.forEach(h => matching.add(h));
  }

  let removed = 0;
  for (const [color, highlights] of highlightsMap) {
    const kept = highlights.filter(h => !matching.has(h));
    removed += highlights.length - kept.length;
    highlightsMap.set(color, kept);
  }

  if (removed > 0) {
    markDirty(editor.document.uri.toString());
    refreshDocumentEditors(editor.document, editor);
    await saveHighlightsToStorage();
  }
  return { removed, ambiguous: false };
}

/**
 * Removes one exact highlight by its stable ID, without affecting neighboring
 * highlights in the same document.
 */
export async function removeHighlightById(uri: string, id: string): Promise<boolean> {
  const highlightsMap = documentHighlights.get(uri);
  if (!highlightsMap) {
    return false;
  }
  for (const [color, highlights] of highlightsMap) {
    const index = highlights.findIndex(highlight => highlight.id === id);
    if (index === -1) {
      continue;
    }

    highlights.splice(index, 1);
    if (highlights.length === 0) {
      highlightsMap.delete(color);
    }
    markDirty(uri);
    fireHighlightsChanged(uri);
    for (const editor of vscode.window.visibleTextEditors) {
      if (editor.document.uri.toString() === uri) {
        applyDocumentHighlights(editor);
      }
    }
    await saveHighlightsToStorage();
    return true;
  }
  return false;
}

/**
 * Changes one highlight's category and/or color while preserving its range and
 * stable ID. A null categoryId explicitly clears its category assignment.
 */
export async function updateHighlightMetadata(
  uri: string,
  id: string,
  changes: { categoryId?: string | null; color?: string }
): Promise<boolean> {
  const highlightsMap = documentHighlights.get(uri);
  if (!highlightsMap) {
    return false;
  }

  let found: Highlight | undefined;
  for (const highlights of highlightsMap.values()) {
    found = highlights.find(highlight => highlight.id === id);
    if (found) {
      break;
    }
  }
  if (!found) {
    return false;
  }

  const nextColor = changes.color === undefined ? found.color : normalizeColor(changes.color);
  if (!nextColor) {
    throw new Error('Choose a valid highlight color.');
  }
  const nextCategory = changes.categoryId === null ? undefined : changes.categoryId ?? found.categoryId;
  if (nextColor === found.color && nextCategory === found.categoryId) {
    return false;
  }

  for (const [color, highlights] of highlightsMap) {
    const kept = highlights.filter(highlight => highlight !== found);
    if (kept.length !== highlights.length) {
      if (kept.length === 0) {
        highlightsMap.delete(color);
      } else {
        highlightsMap.set(color, kept);
      }
    }
  }
  found.color = nextColor;
  if (nextCategory === undefined) {
    delete found.categoryId;
  } else {
    found.categoryId = nextCategory;
  }
  highlightsMap.set(nextColor, [...(highlightsMap.get(nextColor) ?? []), found]);
  markDirty(uri);
  refreshUriEditors(uri);
  await saveHighlightsToStorage();
  return true;
}

/** Recolors every highlight assigned to a category after its color is edited. */
export async function updateHighlightsForCategoryColor(categoryId: string, color: string): Promise<void> {
  const normalizedColor = normalizeColor(color);
  if (!normalizedColor) {
    throw new Error('Choose a valid highlight color.');
  }
  const changedUris: string[] = [];
  for (const [uri, colorMap] of documentHighlights) {
    const all = [...colorMap.values()].flat();
    const matching = all.filter(highlight =>
      highlight.categoryId === categoryId && highlight.color !== normalizedColor
    );
    if (matching.length === 0) {
      continue;
    }
    for (const highlight of matching) {
      highlight.color = normalizedColor;
    }
    const rebuilt = new Map<string, Highlight[]>();
    for (const highlight of all) {
      rebuilt.set(highlight.color, [...(rebuilt.get(highlight.color) ?? []), highlight]);
    }
    documentHighlights.set(uri, rebuilt);
    markDirty(uri);
    changedUris.push(uri);
  }
  if (changedUris.length > 0) {
    changedUris.forEach(refreshUriEditors);
    await saveHighlightsToStorage();
  }
}

/** Removes one category assignment from matching highlights without changing their colors. */
export async function removeCategoryAssignments(categoryId: string): Promise<void> {
  const changedUris: string[] = [];
  for (const [uri, colorMap] of documentHighlights) {
    let changed = false;
    for (const highlight of [...colorMap.values()].flat()) {
      if (highlight.categoryId === categoryId) {
        delete highlight.categoryId;
        changed = true;
      }
    }
    if (changed) {
      markDirty(uri);
      changedUris.push(uri);
    }
  }
  if (changedUris.length > 0) {
    changedUris.forEach(refreshUriEditors);
    await saveHighlightsToStorage();
  }
}

function refreshUriEditors(uri: string): void {
  fireHighlightsChanged(uri);
  for (const editor of vscode.window.visibleTextEditors) {
    if (editor.document.uri.toString() === uri) {
      applyDocumentHighlights(editor);
    }
  }
}

/**
 * Removes all highlights (all colors) from the editor
 */
export async function removeAllHighlightsFromEditor(editor: vscode.TextEditor): Promise<void> {
  const highlightsMap = getDocumentHighlights(editor.document);
  highlightsMap.clear();
  markDirty(editor.document.uri.toString());
  refreshDocumentEditors(editor.document, editor);
  
  // Save to storage
  await saveHighlightsToStorage();
}

type IsRangeInComment = (document: vscode.TextDocument, range: vscode.Range) => boolean;

const REVALIDATE_DELAY_MS = 250;
const SAVE_DELAY_MS = 500;

const revalidateTimers = new Map<string, NodeJS.Timeout>();
let saveTimer: NodeJS.Timeout | undefined;

function scheduleSave(): void {
  if (saveTimer) {
    clearTimeout(saveTimer);
  }
  saveTimer = setTimeout(() => {
    saveTimer = undefined;
    void saveHighlightsToStorage();
  }, SAVE_DELAY_MS);
}

/**
 * Writes any pending (debounced) save immediately. Call on deactivation.
 */
export async function flushPendingSave(): Promise<void> {
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = undefined;
    await saveHighlightsToStorage();
  }
}

/**
 * Moves the highlights of a document along with an edit. Works for every
 * loaded document (visible or not) and is cheap: positions are updated
 * arithmetically; the comment check only runs, debounced, for highlights
 * whose lines were touched.
 */
export function trackDocumentChanges(
  event: vscode.TextDocumentChangeEvent,
  isRangeInCommentFn: IsRangeInComment
): void {
  const { document, contentChanges } = event;
  const highlightsMap = documentHighlights.get(document.uri.toString());
  if (!highlightsMap || contentChanges.length === 0) {
    return;
  }

  // The whole file was replaced (e.g. reloaded after an external modification):
  // old positions are meaningless, so re-locate highlights by their text.
  if (
    contentChanges.length === 1 &&
    contentChanges[0].rangeOffset === 0 &&
    contentChanges[0].rangeLength > 0 &&
    contentChanges[0].text === document.getText()
  ) {
    reconcileDocument(document, isRangeInCommentFn);
    return;
  }

  const changes: TextChange[] = contentChanges.map(c => ({
    range: toRng(c.range),
    rangeOffset: c.rangeOffset,
    text: c.text
  }));

  for (const [color, highlights] of highlightsMap) {
    const tracked: Highlight[] = [];
    for (const highlight of highlights) {
      const result = applyChangesToRange(toRng(highlight.range), changes);
      if (!result) {
        continue; // highlighted text was deleted
      }
      highlight.range = fromRng(result.range);
      if (result.touched) {
        highlight.dirty = true;
      }
      tracked.push(highlight);
    }
    highlightsMap.set(color, tracked);
  }

  markDirty(document.uri.toString());
  refreshDocumentEditors(document);
  scheduleRevalidate(document, isRangeInCommentFn);
  scheduleSave();
}

function scheduleRevalidate(document: vscode.TextDocument, isRangeInCommentFn: IsRangeInComment): void {
  const uri = document.uri.toString();
  const existing = revalidateTimers.get(uri);
  if (existing) {
    clearTimeout(existing);
  }
  revalidateTimers.set(uri, setTimeout(() => {
    revalidateTimers.delete(uri);
    void revalidateHighlights(document, isRangeInCommentFn);
  }, REVALIDATE_DELAY_MS));
}

/**
 * Re-checks only highlights marked dirty by an edit: removes the ones that are
 * no longer inside a comment and refreshes the stored text of the others.
 */
async function revalidateHighlights(
  document: vscode.TextDocument,
  isRangeInCommentFn: IsRangeInComment
): Promise<void> {
  const highlightsMap = documentHighlights.get(document.uri.toString());
  if (!highlightsMap) {
    return;
  }

  let changed = false;
  for (const [color, highlights] of highlightsMap) {
    const valid: Highlight[] = [];
    for (const highlight of highlights) {
      if (!highlight.dirty) {
        valid.push(highlight);
        continue;
      }
      highlight.dirty = false;
      changed = true;
      if (isRangeInCommentFn(document, highlight.range)) {
        Object.assign(highlight, captureContext(document, highlight.range));
        valid.push(highlight);
      }
    }
    highlightsMap.set(color, valid);
  }

  if (changed) {
    markDirty(document.uri.toString());
    refreshDocumentEditors(document);
    await saveHighlightsToStorage();
  }
}

/**
 * Validates the stored highlights of a document against its current content
 * (call when a document is opened, or was replaced from disk). Highlights are
 * kept, re-located by their text, or dropped when no unambiguous match exists.
 */
export function reconcileDocument(document: vscode.TextDocument, isRangeInCommentFn: IsRangeInComment): void {
  const highlightsMap = documentHighlights.get(document.uri.toString());
  if (!highlightsMap) {
    return;
  }

  const index = new TextIndex(document.getText());
  const isComment = (range: Rng) => isRangeInCommentFn(document, fromRng(range));
  let changed = false;

  for (const [color, highlights] of highlightsMap) {
    const reconciled: Highlight[] = [];
    for (const highlight of highlights) {
      const result = reconcileRange(index, {
        range: toRng(highlight.range),
        text: highlight.text,
        lineText: highlight.lineText
      }, isComment);

      if (result.status === 'dropped') {
        changed = true;
        continue;
      }
      if (result.status === 'moved') {
        highlight.range = fromRng(result.range);
        changed = true;
      }
      if (highlight.text === undefined) {
        // Upgrade highlights saved by older versions.
        Object.assign(highlight, captureContext(document, highlight.range));
        changed = true;
      } else if (result.status === 'moved') {
        highlight.lineText = document.lineAt(highlight.range.start.line).text;
      }
      highlight.dirty = false;
      reconciled.push(highlight);
    }
    highlightsMap.set(color, reconciled);
  }

  if (changed) {
    markDirty(document.uri.toString());
    refreshDocumentEditors(document);
    scheduleSave();
  }
}

/**
 * Renames the stored highlights of a file (or of every file below a renamed
 * folder) so they follow it to its new location.
 */
export async function renameDocumentHighlights(oldUri: string, newUri: string): Promise<void> {
  let moved = false;
  for (const key of [...documentHighlights.keys()]) {
    if (key === oldUri || key.startsWith(oldUri + '/')) {
      const target = newUri + key.slice(oldUri.length);
      documentHighlights.set(target, documentHighlights.get(key)!);
      documentHighlights.delete(key);
      markDirty(key);
      markDirty(target);
      moved = true;
    }
  }
  if (!moved) {
    return;
  }
  for (const editor of vscode.window.visibleTextEditors) {
    applyDocumentHighlights(editor);
  }
  fireHighlightsChanged();
  await saveHighlightsToStorage();
}

/**
 * Forgets the stored highlights of a deleted file (or of every file below a deleted folder)
 */
export async function deleteDocumentHighlights(uri: string): Promise<void> {
  let removed = false;
  const removedUris: string[] = [];
  for (const key of [...documentHighlights.keys()]) {
    if (key === uri || key.startsWith(uri + '/')) {
      documentHighlights.delete(key);
      markDirty(key);
      removedUris.push(key);
      removed = true;
    }
  }
  if (removed) {
    for (const editor of vscode.window.visibleTextEditors) {
      if (removedUris.includes(editor.document.uri.toString())) {
        applyDocumentHighlights(editor);
      }
    }
    fireHighlightsChanged();
    await saveHighlightsToStorage();
  }
}

function isFileMissingError(error: unknown): boolean {
  const e = error as { code?: string; name?: string; message?: string };
  return /FileNotFound|EntryNotFound|ENOENT/i.test(`${e?.code ?? ''} ${e?.name ?? ''} ${e?.message ?? ''}`);
}

/**
 * Drops stored highlights of files that no longer exist (deleted outside VS
 * Code). Only a definite "not found" removes anything: other errors such as an
 * unreachable network drive keep the highlights. Open documents are skipped.
 */
export async function pruneMissingFiles(): Promise<void> {
  const open = new Set(vscode.workspace.textDocuments.map(d => d.uri.toString()));
  let pruned = false;

  for (const uri of [...documentHighlights.keys()]) {
    if (open.has(uri) || !uri.startsWith('file:')) {
      continue;
    }
    try {
      await vscode.workspace.fs.stat(vscode.Uri.parse(uri));
    } catch (error) {
      if (isFileMissingError(error)) {
        documentHighlights.delete(uri);
        markDirty(uri);
        pruned = true;
      }
    }
  }

  if (pruned) {
    fireHighlightsChanged();
    await saveHighlightsToStorage();
  }
}

/**
 * Gets highlights for a document (for persistence or inspection)
 */
export function getHighlightsForDocument(document: vscode.TextDocument): Highlight[] {
  const highlightsMap = getDocumentHighlights(document);
  const allHighlights: Highlight[] = [];
  for (const highlights of highlightsMap.values()) {
    allHighlights.push(...highlights);
  }
  return allHighlights;
}

/** Returns snapshots of every highlight currently held by the canonical store. */
export function getAllHighlights(): HighlightRecord[] {
  const all: HighlightRecord[] = [];
  for (const [uri, colorMap] of documentHighlights) {
    for (const highlights of colorMap.values()) {
      for (const highlight of highlights) {
        all.push({
          id: highlight.id,
          uri,
          range: new vscode.Range(highlight.range.start, highlight.range.end),
          color: highlight.color,
          categoryId: highlight.categoryId,
          text: highlight.text
        });
      }
    }
  }
  return all;
}

/** Returns the current snapshot for one highlight, if it still exists. */
export function getHighlightById(uri: string, id: string): HighlightRecord | undefined {
  const highlight = [...(documentHighlights.get(uri)?.values() ?? [])]
    .flat()
    .find(candidate => candidate.id === id);
  return highlight && {
    id: highlight.id,
    uri,
    range: new vscode.Range(highlight.range.start, highlight.range.end),
    color: highlight.color,
    categoryId: highlight.categoryId,
    text: highlight.text
  };
}

function signature(highlights: SerializableHighlight[]): string {
  return highlights
    .map(h => `${h.id}|${h.color}|${h.categoryId ?? ''}|${h.range.start.line}:${h.range.start.character}-${h.range.end.line}:${h.range.end.character}|${h.text ?? ''}`)
    .join('\n');
}

/**
 * Picks up highlight changes made by other VS Code windows. Call when this
 * window gains focus. Our own unsaved changes are written first and are never
 * overwritten; documents whose stored highlights differ from ours are replaced
 * by the stored version. Returns whether anything changed.
 */
export async function syncFromStorage(): Promise<boolean> {
  if (!extensionContext) {
    return false;
  }

  await flushPendingSave();
  await saveHighlightsToStorage();

  const stored = extensionContext.globalState.get<Record<string, unknown>>(HIGHLIGHTS_STORAGE_KEY) ?? {};
  const uris = new Set([...Object.keys(stored), ...documentHighlights.keys()]);
  let changed = false;

  for (const uri of uris) {
    if (dirtyUris.has(uri) || !isPersistable(uri) || !isInCurrentWorkspace(uri)) {
      continue;
    }
    const storedEntries = Array.isArray(stored[uri]) ? (stored[uri] as unknown[]).filter(isValidSerializable) : [];
    if (signature(storedEntries) === signature(serializeDocument(documentHighlights.get(uri)))) {
      continue;
    }

    if (storedEntries.length === 0) {
      documentHighlights.delete(uri);
    } else {
      const colorMap = new Map<string, Highlight[]>();
      for (const entry of storedEntries) {
        const highlight = serializableToHighlight(entry);
        colorMap.set(highlight.color, [...(colorMap.get(highlight.color) ?? []), highlight]);
      }
      dropDuplicateRanges(colorMap);
      documentHighlights.set(uri, colorMap);
    }

    changed = true;
    for (const editor of vscode.window.visibleTextEditors) {
      if (editor.document.uri.toString() === uri) {
        applyDocumentHighlights(editor);
      }
    }
  }

  if (changed) {
    fireHighlightsChanged();
  }
  return changed;
}

/**
 * Releases what is kept for a closed document. Highlights of untitled and other
 * non-persisted documents are forgotten: their URI is reused by the next new
 * document, which must not inherit them.
 */
export function closeDocument(document: vscode.TextDocument): void {
  const uri = document.uri.toString();
  const timer = revalidateTimers.get(uri);
  if (timer) {
    clearTimeout(timer);
    revalidateTimers.delete(uri);
  }
  if (!isPersistable(uri)) {
    documentHighlights.delete(uri);
  }
}

/**
 * Restores highlights for a document when an editor becomes visible
 */
export function restoreHighlightsForEditor(editor: vscode.TextEditor): void {
  applyDocumentHighlights(editor);
}

/**
 * Disposes all cached decoration types (call on extension deactivation)
 */
export function disposeAllDecorations(): void {
  for (const timer of revalidateTimers.values()) {
    clearTimeout(timer);
  }
  revalidateTimers.clear();
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = undefined;
  }
  for (const decorationType of decorationCache.values()) {
    decorationType.dispose();
  }
  decorationCache.clear();
  documentHighlights.clear();
  dirtyUris.clear();
  highlightListeners.clear();
}

