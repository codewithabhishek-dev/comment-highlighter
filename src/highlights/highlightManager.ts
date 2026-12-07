/**
 * Sidebar tree for browsing and managing highlights from the canonical store.
 */

import * as path from 'path';
import * as vscode from 'vscode';
import {
  getAllHighlights,
  getHighlightById,
  onDidChangeHighlights,
  removeHighlightById,
  syncFromStorage,
  HighlightRecord
} from '../utils/decorations';
import { notifyConfirmation } from '../utils/notifications';
import {
  getCategories,
  getCategory,
  onDidChangeCategories,
  syncCategoriesFromStorage
} from './categoryStore';

export const HIGHLIGHTS_VIEW_ID = 'commentHighlighter.highlights';

const SEARCH_COMMAND = 'comment-highlighter.searchHighlights';
const REFRESH_COMMAND = 'comment-highlighter.refreshHighlights';
const FILTER_COMMAND = 'comment-highlighter.filterHighlightsByCategory';
const NAVIGATE_COMMAND = 'comment-highlighter.openHighlight';
const DELETE_COMMAND = 'comment-highlighter.deleteHighlight';
const SET_CATEGORY_COMMAND = 'comment-highlighter.setHighlightCategory';
const CHANGE_COLOR_COMMAND = 'comment-highlighter.changeHighlightColor';
const PREVIEW_LENGTH = 72;
const UNCATEGORIZED_FILTER = 'commentHighlighter:uncategorized';

interface FileNode {
  kind: 'file';
  uri: string;
  count: number;
  item: vscode.TreeItem;
}

export interface HighlightNode {
  kind: 'highlight';
  record: HighlightRecord;
  item: vscode.TreeItem;
}

type HighlightTreeNode = FileNode | HighlightNode;

function displayFileName(uri: string): string {
  const parsed = vscode.Uri.parse(uri);
  return path.basename(parsed.fsPath || uri);
}

function previewText(text: string | undefined): string {
  if (text === undefined || text.length === 0) {
    return 'Highlighted text unavailable';
  }
  const compact = text.replace(/\s+/g, ' ').trim();
  return compact.length > PREVIEW_LENGTH
    ? `${compact.slice(0, PREVIEW_LENGTH - 1)}…`
    : compact;
}

export class HighlightTreeProvider implements vscode.TreeDataProvider<HighlightTreeNode> {
  private readonly changeEmitter = new vscode.EventEmitter<HighlightTreeNode | undefined>();
  readonly onDidChangeTreeData = this.changeEmitter.event;
  private readonly fileNodes = new Map<string, FileNode>();
  private readonly attemptedPreviewUris = new Set<string>();
  private treeView?: vscode.TreeView<HighlightTreeNode>;
  private query = '';
  private categoryFilter: string | undefined;
  private readonly highlightsChanged = onDidChangeHighlights(uri => this.refresh(uri));
  private readonly categoriesChanged = onDidChangeCategories(() => this.refresh());

  attach(treeView: vscode.TreeView<HighlightTreeNode>): void {
    this.treeView = treeView;
  }

  get searchQuery(): string {
    return this.query;
  }

  setSearchQuery(query: string): void {
    if (this.query === query) {
      return;
    }
    this.query = query;
    this.refresh();
  }

  setCategoryFilter(categoryId: string | undefined): void {
    if (this.categoryFilter === categoryId) {
      return;
    }
    this.categoryFilter = categoryId;
    this.refresh();
  }

  refresh(uri?: string): void {
    if (uri) {
      this.attemptedPreviewUris.delete(uri);
      const current = getAllHighlights().filter(record => record.uri === uri && this.matches(record));
      const existing = this.fileNodes.get(uri);
      if (existing && current.length === existing.count) {
        this.changeEmitter.fire(existing);
        return;
      }
    }
    this.changeEmitter.fire(undefined);
  }

  async refreshFromStorage(): Promise<void> {
    this.attemptedPreviewUris.clear();
    await Promise.all([syncFromStorage(), syncCategoriesFromStorage()]);
    this.refresh();
  }

  getTreeItem(element: HighlightTreeNode): vscode.TreeItem {
    return element.item;
  }

  async getChildren(element?: HighlightTreeNode): Promise<HighlightTreeNode[]> {
    if (element?.kind === 'highlight') {
      return [];
    }

    if (element?.kind === 'file') {
      return this.getHighlightNodes(element.uri);
    }

    await this.loadMissingPreviewDocuments();
    const records = this.recordsWithDocumentText();
    const matching = records.filter(record => this.matches(record));
    if (records.length === 0) {
      if (this.treeView) {
        this.treeView.message =
          'No highlights yet.\nSelect some comment text and use Comment Highlighter to save your first highlight.';
      }
    } else if (matching.length === 0) {
      if (this.treeView) {
        this.treeView.message = this.query
          ? `No highlights match "${this.query}".`
          : 'No highlights match the selected category.';
      }
    } else {
      if (this.treeView) {
        this.treeView.message = undefined;
      }
    }

    const grouped = new Map<string, HighlightRecord[]>();
    for (const record of matching) {
      grouped.set(record.uri, [...(grouped.get(record.uri) ?? []), record]);
    }

    this.fileNodes.clear();
    const files = [...grouped.entries()].sort((a, b) =>
      displayFileName(a[0]).localeCompare(displayFileName(b[0]))
    );
    return files.map(([uri, highlights]) => {
      const name = displayFileName(uri);
      const node: FileNode = {
        kind: 'file',
        uri,
        count: highlights.length,
        item: new vscode.TreeItem(
          `${name} (${highlights.length})`,
          vscode.TreeItemCollapsibleState.Collapsed
        )
      };
      node.item.iconPath = new vscode.ThemeIcon('file');
      node.item.tooltip = uri;
      node.item.contextValue = 'commentHighlighter.file';
      this.fileNodes.set(uri, node);
      return node;
    });
  }

  dispose(): void {
    this.highlightsChanged.dispose();
    this.categoriesChanged.dispose();
    this.changeEmitter.dispose();
  }

  private getHighlightNodes(uri: string): HighlightNode[] {
    return this.recordsWithDocumentText()
      .filter(record => record.uri === uri && this.matches(record))
      .sort((a, b) => a.range.start.line - b.range.start.line ||
        a.range.start.character - b.range.start.character)
      .map(record => {
        const preview = previewText(record.text);
        const line = record.range.start.line + 1;
        const category = getCategory(record.categoryId);
        const item = new vscode.TreeItem(preview, vscode.TreeItemCollapsibleState.None);
        item.iconPath = categoryColorIcon(record.color);
        item.description = `${category ? `${category.name} · ` : ''}Line ${line} | ${record.color}`;
        item.tooltip = `${preview}\n${displayFileName(uri)}:${line}\nCategory: ${category?.name ?? 'Uncategorized'}\nColor: ${record.color}\n${uri}`;
        item.contextValue = 'commentHighlighter.highlight';
        const node: HighlightNode = { kind: 'highlight', record, item };
        item.command = {
          command: NAVIGATE_COMMAND,
          title: 'Open Highlight',
          arguments: [node]
        };
        return node;
      });
  }

  private async loadMissingPreviewDocuments(): Promise<void> {
    const missingUris = new Set(
      getAllHighlights()
        .filter(record => record.text === undefined && !this.attemptedPreviewUris.has(record.uri))
        .filter(record => !vscode.workspace.textDocuments.some(document => document.uri.toString() === record.uri))
        .map(record => record.uri)
    );
    await Promise.all([...missingUris].map(async uri => {
      this.attemptedPreviewUris.add(uri);
      try {
        await vscode.workspace.openTextDocument(vscode.Uri.parse(uri));
      } catch (error) {
        console.error(`Comment Highlighter: could not load a highlight preview from ${uri}`, error);
      }
    }));
  }

  private recordsWithDocumentText(): HighlightRecord[] {
    return getAllHighlights().map(record => {
      if (record.text !== undefined) {
        return record;
      }
      const document = vscode.workspace.textDocuments.find(candidate =>
        candidate.uri.toString() === record.uri
      );
      if (!document) {
        return record;
      }
      return { ...record, text: document.getText(document.validateRange(record.range)) };
    });
  }

  private matches(record: HighlightRecord): boolean {
    const category = getCategory(record.categoryId);
    if (this.categoryFilter === UNCATEGORIZED_FILTER && category) {
      return false;
    }
    if (this.categoryFilter && this.categoryFilter !== UNCATEGORIZED_FILTER &&
      record.categoryId !== this.categoryFilter) {
      return false;
    }
    if (!this.query) {
      return true;
    }
    const query = this.query.toLocaleLowerCase();
    return displayFileName(record.uri).toLocaleLowerCase().includes(query) ||
      record.uri.toLocaleLowerCase().includes(query) ||
      (record.text ?? '').toLocaleLowerCase().includes(query) ||
      (category?.name ?? '').toLocaleLowerCase().includes(query);
  }

  async showCategoryFilter(): Promise<void> {
    const categories = getCategories();
    const options = [
      { label: '$(list-unordered) All highlights', id: undefined as string | undefined },
      { label: '$(circle-slash) Uncategorized', id: UNCATEGORIZED_FILTER },
      ...categories.map(category => ({
        label: `$(bookmark) ${category.name}`,
        description: category.color,
        id: category.id
      }))
    ];
    const selected = await vscode.window.showQuickPick(options, {
      placeHolder: 'Filter highlights by category'
    });
    if (selected) {
      this.setCategoryFilter(selected.id);
    }
  }

  get categoryFilterId(): string | undefined {
    return this.categoryFilter;
  }
}

function categoryColorIcon(color: string): vscode.Uri {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16"><circle cx="8" cy="8" r="5.5" fill="${color}" stroke="currentColor" stroke-width="1"/></svg>`;
  return vscode.Uri.parse(`data:image/svg+xml,${encodeURIComponent(svg)}`);
}

async function openHighlight(node?: HighlightTreeNode): Promise<void> {
  if (node?.kind !== 'highlight') {
    return;
  }
  try {
    const document = await vscode.workspace.openTextDocument(vscode.Uri.parse(node.record.uri));
    const editor = await vscode.window.showTextDocument(document, { preview: false });
    const current = getHighlightById(node.record.uri, node.record.id);
    if (!current) {
      vscode.window.showInformationMessage('This highlight is no longer available.');
      return;
    }
    const range = document.validateRange(current.range);
    editor.selection = new vscode.Selection(range.start, range.end);
    editor.revealRange(range, vscode.TextEditorRevealType.InCenterIfOutsideViewport);
  } catch (error) {
    vscode.window.showErrorMessage(`Could not open the highlighted file: ${String(error)}`);
  }
}

async function deleteHighlight(node?: HighlightTreeNode): Promise<void> {
  if (node?.kind !== 'highlight') {
    return;
  }
  const removed = await removeHighlightById(node.record.uri, node.record.id);
  if (removed) {
    notifyConfirmation('Highlight removed');
  }
}

export function registerHighlightManager(_context: vscode.ExtensionContext): vscode.Disposable[] {
  const provider = new HighlightTreeProvider();
  const view = vscode.window.createTreeView(HIGHLIGHTS_VIEW_ID, {
    treeDataProvider: provider,
    showCollapseAll: true
  });
  provider.attach(view);

  let searchInput: vscode.InputBox | undefined;
  const commands = [
    vscode.commands.registerCommand(REFRESH_COMMAND, () => provider.refreshFromStorage()),
    vscode.commands.registerCommand(FILTER_COMMAND, () => provider.showCategoryFilter()),
    vscode.commands.registerCommand(SEARCH_COMMAND, () => {
      if (searchInput) {
        searchInput.show();
        return;
      }
      const input = vscode.window.createInputBox();
      searchInput = input;
      input.value = provider.searchQuery;
      input.placeholder = 'Search highlights by text, file name, or category';
      input.prompt = 'Search My Highlights';
      input.onDidChangeValue(value => provider.setSearchQuery(value));
      input.onDidHide(() => {
        searchInput = undefined;
        input.dispose();
      });
      input.show();
    }),
    vscode.commands.registerCommand(NAVIGATE_COMMAND, openHighlight),
    vscode.commands.registerCommand(DELETE_COMMAND, deleteHighlight)
  ];

  return [provider, view, ...commands];
}

export const highlightManagerCommands = {
  search: SEARCH_COMMAND,
  refresh: REFRESH_COMMAND,
  filter: FILTER_COMMAND,
  navigate: NAVIGATE_COMMAND,
  delete: DELETE_COMMAND,
  setCategory: SET_CATEGORY_COMMAND,
  changeColor: CHANGE_COLOR_COMMAND
};
