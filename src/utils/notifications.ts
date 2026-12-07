/**
 * User notifications. Confirmations ("Highlight removed") can be turned off with
 * the commentHighlighter.showNotifications setting; warnings and messages that
 * explain why nothing happened are always shown.
 */

import * as vscode from 'vscode';

function notificationsEnabled(): boolean {
  return vscode.workspace.getConfiguration('commentHighlighter').get<boolean>('showNotifications', true);
}

/** Shows a confirmation message unless notifications are disabled. */
export function notifyConfirmation(message: string): void {
  if (notificationsEnabled()) {
    vscode.window.showInformationMessage(message);
  }
}
