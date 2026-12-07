/**
 * Remove Highlight command implementation
 */

import * as vscode from 'vscode';
import { detectComment } from '../utils/commentDetection';
import { removeAllHighlightsFromEditor, removeHighlightsInRange, getHighlightsForDocument } from '../utils/decorations';
import { notifyConfirmation } from '../utils/notifications';

/**
 * Executes the "Remove Highlight" command.
 *
 * Removes only the highlight at the cursor, or the highlight(s) overlapped by
 * the selection. It never falls back to removing everything: if nothing
 * matches, nothing is deleted and the user is told why. Removing all
 * highlights is the separate "Remove All Highlights in File" command.
 */
export async function removeHighlightCommand(): Promise<void> {
  const editor = vscode.window.activeTextEditor;
  
  if (!editor) {
    vscode.window.showWarningMessage('No active editor found');
    return;
  }
  
  if (editor.selections.length > 1) {
    vscode.window.showWarningMessage('Please use a single cursor or selection to remove a highlight');
    return;
  }
  
  const selection = editor.selection;
  
  if (!selection.isEmpty) {
    const detectionResult = await detectComment(editor, selection);
    if (!detectionResult.isInComment) {
      vscode.window.showInformationMessage('Selection is not inside a comment - no highlight removed');
      return;
    }
  }
  
  const { removed, ambiguous } = await removeHighlightsInRange(editor, selection);
  
  if (ambiguous) {
    vscode.window.showInformationMessage(
      'The cursor is between two highlights - select the text of the one to remove. Nothing removed'
    );
    return;
  }
  
  if (removed === 0) {
    vscode.window.showInformationMessage(
      selection.isEmpty
        ? 'No highlight at the cursor - nothing removed'
        : 'No highlight found in the selection - nothing removed'
    );
    return;
  }
  
  notifyConfirmation(removed === 1 ? 'Highlight removed' : `${removed} highlights removed`);
}

/**
 * Executes the "Remove All Highlights in File" command (asks for confirmation)
 */
export async function removeAllHighlightsCommand(): Promise<void> {
  const editor = vscode.window.activeTextEditor;
  
  if (!editor) {
    vscode.window.showWarningMessage('No active editor found');
    return;
  }
  
  const count = getHighlightsForDocument(editor.document).length;
  if (count === 0) {
    vscode.window.showInformationMessage('This file has no highlights');
    return;
  }
  
  const confirm = 'Remove All';
  const answer = await vscode.window.showWarningMessage(
    `Remove all ${count} highlight${count === 1 ? '' : 's'} in this file?`,
    { modal: true },
    confirm
  );
  if (answer !== confirm) {
    return;
  }
  
  await removeAllHighlightsFromEditor(editor);
  notifyConfirmation('All highlights removed');
}

/**
 * Registers the remove highlight command
 */
export function registerRemoveHighlightCommand(_context: vscode.ExtensionContext): vscode.Disposable {
  return vscode.commands.registerCommand('comment-highlighter.removeHighlight', removeHighlightCommand);
}

/**
 * Registers the remove all highlights command
 */
export function registerRemoveAllHighlightsCommand(_context: vscode.ExtensionContext): vscode.Disposable {
  return vscode.commands.registerCommand('comment-highlighter.removeAllHighlights', removeAllHighlightsCommand);
}
