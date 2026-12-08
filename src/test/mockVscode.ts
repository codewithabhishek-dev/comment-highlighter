/**
 * Minimal in-memory stand-in for the parts of the VS Code API used by the
 * extension, so the real modules can be unit tested with `node --test`.
 */

export class Position {
  constructor(public readonly line: number, public readonly character: number) {}
  isEqual(o: Position): boolean { return this.line === o.line && this.character === o.character; }
  isBefore(o: Position): boolean { return this.line < o.line || (this.line === o.line && this.character < o.character); }
  isBeforeOrEqual(o: Position): boolean { return !o.isBefore(this); }
  isAfter(o: Position): boolean { return o.isBefore(this); }
  isAfterOrEqual(o: Position): boolean { return !this.isBefore(o); }
}

export class Range {
  public readonly start: Position;
  public readonly end: Position;
  constructor(a: Position | number, b: Position | number, c?: number, d?: number) {
    if (a instanceof Position) {
      this.start = a;
      this.end = b as Position;
    } else {
      this.start = new Position(a, b as number);
      this.end = new Position(c as number, d as number);
    }
  }
  get isEmpty(): boolean { return this.start.isEqual(this.end); }
}

export class Selection extends Range {}

export const DecorationRangeBehavior = { OpenOpen: 0, ClosedClosed: 1, OpenClosed: 2, ClosedOpen: 3 };
export const TreeItemCollapsibleState = { None: 0, Collapsed: 1, Expanded: 2 };
export const TextEditorRevealType = { InCenterIfOutsideViewport: 0 };
export const ViewColumn = { One: 1 };

export class ThemeIcon {
  constructor(public readonly id: string, public readonly color?: unknown) {}
}

export class TreeItem {
  public iconPath?: unknown;
  public tooltip?: string;
  public contextValue?: string;
  public description?: string;
  public command?: { command: string; title: string; arguments?: unknown[] };
  constructor(public label: string, public collapsibleState = TreeItemCollapsibleState.None) {}
}

export class EventEmitter<T> {
  private readonly listeners = new Set<(value: T) => void>();
  readonly event = (listener: (value: T) => void) => {
    this.listeners.add(listener);
    return { dispose: () => this.listeners.delete(listener) };
  };
  fire(value: T): void {
    for (const listener of [...this.listeners]) {
      listener(value);
    }
  }
  dispose(): void { this.listeners.clear(); }
}

export interface DecorationType { id: number; options: any; dispose(): void }

export const messages: { kind: string; text: string }[] = [];
export const state = {
  visibleTextEditors: [] as MockEditor[],
  activeTextEditor: undefined as MockEditor | undefined,
  /** Answer returned by modal confirmation dialogs. */
  confirmAnswer: undefined as string | undefined,
  decorationTypes: [] as DecorationType[],
  /** Values of the commentHighlighter.* settings the user has set explicitly. */
  userSettings: {} as Record<string, string>,
  /** URIs that workspace.fs.stat reports as missing. */
  missingUris: new Set<string>(),
  /** URIs that fail with a non-"not found" error (e.g. unreachable drive). */
  unreachableUris: new Set<string>(),
  /** Workspace folders of this window; by default one project rooted at file:/// (undefined = no folder open). */
  workspaceFolders: [{ uri: { toString: () => 'file:///' } }] as { uri: { toString(): string } }[] | undefined,
  textDocuments: [] as { uri: { toString(): string } }[],
  diskDocuments: new Map<string, MockDocument>(),
  commandHandlers: new Map<string, (...args: any[]) => unknown>(),
  quickPickAnswer: undefined as unknown,
  quickPickItems: [] as { label: string }[],
  inputBoxAnswer: undefined as string | undefined,
  lastWebviewPanel: undefined as MockWebviewPanel | undefined,
  lastTreeView: undefined as { message?: string; dispose(): void } | undefined,
};

export const Uri = {
  parse: (value: string) => ({
    toString: () => value,
    fsPath: (() => {
      try {
        return decodeURIComponent(new URL(value).pathname);
      } catch {
        return value;
      }
    })()
  }),
};

export const window = {
  get visibleTextEditors() { return state.visibleTextEditors; },
  get activeTextEditor() { return state.activeTextEditor; },
  createTextEditorDecorationType(options: any): DecorationType {
    const t = { id: state.decorationTypes.length, options, dispose() {} };
    state.decorationTypes.push(t);
    return t;
  },
  showInformationMessage(text: string) { messages.push({ kind: 'info', text }); return Promise.resolve(undefined); },
  showWarningMessage(text: string, ..._rest: any[]) {
    messages.push({ kind: 'warn', text });
    return Promise.resolve(state.confirmAnswer);
  },
  showErrorMessage(text: string) { messages.push({ kind: 'error', text }); return Promise.resolve(undefined); },
  showQuickPick: async <T extends { label: string }>(items: readonly T[]) => {
    state.quickPickItems = [...items];
    return state.quickPickAnswer as T | undefined;
  },
  showInputBox: async () => state.inputBoxAnswer,
  createWebviewPanel: () => {
    const panel = new MockWebviewPanel();
    state.lastWebviewPanel = panel;
    return panel;
  },
  createTreeView: () => {
    const view = { message: undefined as string | undefined, dispose() {} };
    state.lastTreeView = view;
    return view;
  },
  createInputBox: () => new MockInputBox(),
  showTextDocument: async (document: MockDocument) => {
    let editor = state.visibleTextEditors.find(candidate => candidate.document === document);
    if (!editor) {
      editor = new MockEditor(document);
      state.visibleTextEditors.push(editor);
    }
    state.activeTextEditor = editor;
    return editor;
  },
};

export const workspace = {
  get textDocuments() { return state.textDocuments; },
  get workspaceFolders() { return state.workspaceFolders; },
  openTextDocument: async (uri: { toString(): string }) => {
    const document = state.textDocuments.find(candidate => candidate.uri.toString() === uri.toString()) ??
      state.diskDocuments.get(uri.toString());
    if (!document) {
      throw new Error(`File not found: ${uri.toString()}`);
    }
    if (!state.textDocuments.includes(document)) {
      state.textDocuments.push(document);
    }
    return document as MockDocument;
  },
  getConfiguration: () => ({
    get: (k: string, d: unknown) => state.userSettings[k] ?? d,
    inspect: (k: string) => ({ key: k, globalValue: state.userSettings[k] }),
  }),
  fs: {
    stat: async (uri: { toString(): string }) => {
      const key = uri.toString();
      if (state.missingUris.has(key)) {
        throw Object.assign(new Error('EntryNotFound (FileSystemError)'), { code: 'FileNotFound' });
      }
      if (state.unreachableUris.has(key)) {
        throw new Error('network drive unreachable');
      }
      return {};
    },
  },
};

export const commands = {
  registerCommand: (name: string, callback: (...args: any[]) => unknown) => {
    state.commandHandlers.set(name, callback);
    return { dispose: () => state.commandHandlers.delete(name) };
  },
  executeCommand: (name: string, ...args: unknown[]) => Promise.resolve(state.commandHandlers.get(name)?.(...args)),
};

class MockInputBox {
  value = '';
  placeholder?: string;
  prompt?: string;
  private changeListener?: (value: string) => void;
  private hideListener?: () => void;
  onDidChangeValue(listener: (value: string) => void) {
    this.changeListener = listener;
    return { dispose() {} };
  }
  onDidHide(listener: () => void) {
    this.hideListener = listener;
    return { dispose() {} };
  }
  show(): void {}
  dispose(): void {}
  type(value: string): void { this.changeListener?.(value); }
  hide(): void { this.hideListener?.(); }
}

class MockWebviewPanel {
  webview = {
    html: '',
    receiveListeners: new Set<(message: { color?: string }) => void>(),
    onDidReceiveMessage: (listener: (message: { color?: string }) => void) => {
      this.webview.receiveListeners.add(listener);
      return { dispose: () => this.webview.receiveListeners.delete(listener) };
    },
    receiveMessage: (message: { color?: string }) => {
      for (const listener of this.webview.receiveListeners) {
        listener(message);
      }
    }
  };
  private readonly disposeListeners = new Set<() => void>();
  onDidDispose(listener: () => void) {
    this.disposeListeners.add(listener);
    return { dispose: () => this.disposeListeners.delete(listener) };
  }
  dispose(): void {
    for (const listener of [...this.disposeListeners]) {
      listener();
    }
  }
}

export interface ContentChange { range: Range; rangeOffset: number; rangeLength: number; text: string }

export interface ChangeEvent { document: unknown; contentChanges: ContentChange[]; reason: undefined }

export class MockDocument {
  public readonly uri: { toString(): string };
  private text: string;
  /** Increases with every change, like TextDocument.version. */
  public version = 1;
  constructor(text: string, public languageId = 'javascript', uri = 'file:///test.js') {
    this.text = text;
    this.uri = { toString: () => uri };
  }
  private get lines(): string[] { return this.text.split('\n'); }
  get lineCount(): number { return this.lines.length; }
  lineAt(line: number) { return { text: this.lines[line] }; }
  offsetAt(p: Position): number {
    return this.lines.slice(0, p.line).reduce((a, l) => a + l.length + 1, 0) + p.character;
  }
  positionAt(offset: number): Position {
    const lines = this.lines;
    let line = 0;
    while (line < lines.length - 1 && offset > lines[line].length) {
      offset -= lines[line].length + 1;
      line++;
    }
    return new Position(line, offset);
  }
  getText(range?: Range): string {
    return range ? this.text.slice(this.offsetAt(range.start), this.offsetAt(range.end)) : this.text;
  }
  validateRange(range: Range): Range {
    const startLine = Math.max(0, Math.min(range.start.line, this.lineCount - 1));
    const endLine = Math.max(startLine, Math.min(range.end.line, this.lineCount - 1));
    const start = new Position(startLine, Math.max(0, Math.min(range.start.character, this.lineAt(startLine).text.length)));
    const end = new Position(endLine, Math.max(0, Math.min(range.end.character, this.lineAt(endLine).text.length)));
    return new Range(start, end);
  }
  /** Replaces the whole content without producing an event (simulates the file on disk changing while closed). */
  setTextSilently(text: string): void { this.text = text; this.version++; }
  /**
   * Applies edits like VS Code: all ranges refer to the document before the
   * edit. Returns the matching change event.
   */
  edit(edits: { start: Position; end: Position; text: string }[]): ChangeEvent {
    const contentChanges: ContentChange[] = edits.map(e => {
      const s = this.offsetAt(e.start);
      const en = this.offsetAt(e.end);
      return { range: new Range(e.start, e.end), rangeOffset: s, rangeLength: en - s, text: e.text };
    });
    for (const c of [...contentChanges].sort((a, b) => b.rangeOffset - a.rangeOffset)) {
      this.text = this.text.slice(0, c.rangeOffset) + c.text + this.text.slice(c.rangeOffset + c.rangeLength);
    }
    this.version++;
    return { document: this, contentChanges, reason: undefined };
  }
  /** Convenience: insert text at line/character. */
  insert(line: number, character: number, text: string): ChangeEvent {
    const p = new Position(line, character);
    return this.edit([{ start: p, end: p, text }]);
  }
}

export class MockEditor {
  public selections: Selection[];
  public revealedRange?: Range;
  /** decoration type id -> ranges currently applied */
  public decorations = new Map<number, Range[]>();
  constructor(public document: MockDocument, selection: Selection = new Selection(0, 0, 0, 0)) {
    this.selections = [selection];
  }
  get selection(): Selection { return this.selections[0]; }
  set selection(s: Selection) { this.selections = [s]; }
  setDecorations(type: DecorationType, options: { range: Range }[]) {
    this.decorations.set(type.id, options.map(o => o.range));
  }
  revealRange(range: Range): void { this.revealedRange = range; }
  /** All highlighted ranges currently shown, as "line:char-line:char" strings. */
  shown(): string[] {
    const out: string[] = [];
    for (const ranges of this.decorations.values()) {
      for (const r of ranges) {
        out.push(`${r.start.line}:${r.start.character}-${r.end.line}:${r.end.character}`);
      }
    }
    return out.sort();
  }
}

export class MockMemento {
  private data = new Map<string, unknown>();
  /** Number of upcoming update() calls that fail. */
  public failNextUpdates = 0;
  public updateCount = 0;
  get<T>(key: string): T | undefined {
    const value = this.data.get(key);
    return value === undefined ? undefined : (JSON.parse(JSON.stringify(value)) as T);
  }
  async update(key: string, value: unknown) {
    this.updateCount++;
    if (this.failNextUpdates > 0) {
      this.failNextUpdates--;
      throw new Error('storage unavailable');
    }
    this.data.set(key, JSON.parse(JSON.stringify(value)));
  }
}
