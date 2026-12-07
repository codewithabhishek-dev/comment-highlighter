/**
 * Comment Highlighter - Main Extension Entry Point
 */

import * as vscode from 'vscode';
import {
  registerHighlightCommand,
  registerColorHighlightCommands,
  registerHighlightWithCategoryCommand,
  registerHighlightWithCustomColorCommand
} from './commands/highlight';
import { registerRemoveHighlightCommand, registerRemoveAllHighlightsCommand } from './commands/removeHighlight';
import { 
  disposeAllDecorations, 
  trackDocumentChanges,
  reconcileDocument,
  flushPendingSave,
  restoreHighlightsForEditor,
  setExtensionContext,
  loadHighlightsFromStorage,
  hasHighlightInRange,
  onDidChangeHighlights,
  renameDocumentHighlights,
  deleteDocumentHighlights,
  pruneMissingFiles,
  syncFromStorage,
  closeDocument
} from './utils/decorations';
import { isRangeInComment, detectCommentSync, clearCommentCache } from './utils/commentDetection';
import { registerHighlightManager } from './highlights/highlightManager';
import { registerCategoryCommands } from './highlights/categoryCommands';
import { initializeCategoryStore, syncCategoriesFromStorage } from './highlights/categoryStore';

/**
 * Context key for when selection is in a comment
 */
const IN_COMMENT_CONTEXT_KEY = 'commentHighlighter.inComment';

/**
 * Context key for when selection has a highlight
 */
const HAS_HIGHLIGHT_CONTEXT_KEY = 'commentHighlighter.hasHighlight';

/**
 * Activates the extension
 */
export async function activate(context: vscode.ExtensionContext): Promise<void> {
  console.log('Comment Highlighter extension is now active');
  
  // Initialize persistence
  setExtensionContext(context);
  initializeCategoryStore(context.globalState);
  
  // Load highlights from storage
  await loadHighlightsFromStorage();
  
  // Register commands
  const highlightCommand = registerHighlightCommand(context);
  const highlightWithCategoryCommand = registerHighlightWithCategoryCommand(context);
  const highlightWithCustomColorCommand = registerHighlightWithCustomColorCommand(context);
  const removeHighlightCommand = registerRemoveHighlightCommand(context);
  const removeAllHighlightsCommand = registerRemoveAllHighlightsCommand(context);
  const colorCommands = registerColorHighlightCommands(context);
  const highlightManager = registerHighlightManager(context);
  const categoryCommands = registerCategoryCommands();
  
  // Add to subscriptions for proper cleanup
  context.subscriptions.push(
    highlightCommand,
    highlightWithCategoryCommand,
    highlightWithCustomColorCommand,
    removeHighlightCommand,
    removeAllHighlightsCommand,
    ...colorCommands,
    ...highlightManager,
    ...categoryCommands
  );
  
  // Forget highlights of files deleted outside VS Code (runs in the background)
  void pruneMissingFiles();
  
  // Documents that are already open (VS Code restored them before activation)
  // may have been modified outside the editor since highlights were saved
  for (const document of vscode.workspace.textDocuments) {
    reconcileDocument(document, isRangeInComment);
  }
  
  // Restore highlights for all currently visible editors
  for (const editor of vscode.window.visibleTextEditors) {
    restoreHighlightsForEditor(editor);
  }
  
  // Track document changes to revalidate highlights
  // Highlights follow edits in every loaded document, visible or not
  const onDidChangeTextDocument = vscode.workspace.onDidChangeTextDocument((event) => {
    trackDocumentChanges(event, isRangeInComment);
  });
  
  // Restore highlights when editor becomes visible
  const onDidChangeVisibleTextEditors = vscode.window.onDidChangeVisibleTextEditors((editors) => {
    for (const editor of editors) {
      restoreHighlightsForEditor(editor);
    }
  });
  
  // Restore highlights when a document is opened (handles VS Code reload)
  const onDidOpenTextDocument = vscode.workspace.onDidOpenTextDocument((document) => {
    // The file may have changed on disk since the highlights were saved
    reconcileDocument(document, isRangeInComment);
    const editor = vscode.window.visibleTextEditors.find(e => e.document === document);
    if (editor) {
      restoreHighlightsForEditor(editor);
    }
  });
  
  // Update context keys for context menu visibility:
  // - inComment: the (single, non-empty) selection is inside a comment
  // - hasHighlight: the cursor/selection is on an existing highlight (partial
  //   overlap counts); a selection must also be inside a comment, matching
  //   what the Remove Highlight command accepts
  const updateContextKey = (editor: vscode.TextEditor | undefined) => {
    let inComment = false;
    let hasHighlight = false;
    
    if (editor && editor.selections.length === 1) {
      const selection = editor.selection;
      if (!selection.isEmpty) {
        inComment = detectCommentSync(editor, selection).isInComment;
      }
      hasHighlight = (selection.isEmpty || inComment) && hasHighlightInRange(editor.document, selection);
    }
    
    vscode.commands.executeCommand('setContext', IN_COMMENT_CONTEXT_KEY, inComment);
    vscode.commands.executeCommand('setContext', HAS_HIGHLIGHT_CONTEXT_KEY, hasHighlight);
  };
  
  // Update on selection change
  const onDidChangeTextEditorSelection = vscode.window.onDidChangeTextEditorSelection((event) => {
    // Selection changes in editors that are not the active one must not change the menu state
    if (event.textEditor === vscode.window.activeTextEditor) {
      updateContextKey(event.textEditor);
    }
  });
  
  // Update on active editor change
  const onDidChangeActiveTextEditor = vscode.window.onDidChangeActiveTextEditor((editor) => {
    updateContextKey(editor);
  });
  
  // Highlights can change without the selection changing (edits, add/remove);
  // refresh the keys shortly after, coalescing bursts of changes
  let contextTimer: NodeJS.Timeout | undefined;
  const onHighlightsChanged = onDidChangeHighlights(() => {
    if (contextTimer) {
      clearTimeout(contextTimer);
    }
    contextTimer = setTimeout(() => {
      contextTimer = undefined;
      updateContextKey(vscode.window.activeTextEditor);
    }, 100);
  });
  
  // Initial check
  updateContextKey(vscode.window.activeTextEditor);
  
  // Release per-document state; untitled documents forget their highlights so a
  // new untitled file never inherits them
  const onDidCloseTextDocument = vscode.workspace.onDidCloseTextDocument((document) => {
    closeDocument(document);
    clearCommentCache(document.uri.toString());
  });
  
  // Pick up highlight changes made by other VS Code windows when this one is focused
  const onDidChangeWindowState = vscode.window.onDidChangeWindowState((state) => {
    if (state.focused) {
      void Promise.all([syncFromStorage(), syncCategoriesFromStorage()]);
    }
  });
  
  // Keep stored highlights attached to files that are renamed or deleted
  const onDidRenameFiles = vscode.workspace.onDidRenameFiles((event) => {
    for (const file of event.files) {
      void renameDocumentHighlights(file.oldUri.toString(), file.newUri.toString());
    }
  });
  const onDidDeleteFiles = vscode.workspace.onDidDeleteFiles((event) => {
    for (const uri of event.files) {
      void deleteDocumentHighlights(uri.toString());
    }
  });
  
  context.subscriptions.push(
    onHighlightsChanged,
    { dispose: () => { if (contextTimer) { clearTimeout(contextTimer); } } },
    onDidRenameFiles,
    onDidDeleteFiles,
    onDidCloseTextDocument,
    onDidChangeWindowState,
    onDidChangeTextDocument,
    onDidChangeVisibleTextEditors,
    onDidOpenTextDocument,
    onDidChangeTextEditorSelection,
    onDidChangeActiveTextEditor
  );
}

/**
 * Deactivates the extension
 */
export async function deactivate(): Promise<void> {
  console.log('Comment Highlighter extension is deactivating');
  await flushPendingSave();
  disposeAllDecorations();
}