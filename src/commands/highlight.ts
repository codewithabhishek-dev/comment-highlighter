/**
 * Highlight Comment command implementation
 */

import * as vscode from 'vscode';
import { detectComment } from '../utils/commentDetection';
import { applyHighlight } from '../utils/decorations';
import { HIGHLIGHT_COLORS, normalizeColor } from '../utils/colors';
import { notifyConfirmation } from '../utils/notifications';
import { getCategories } from '../highlights/categoryStore';
import { pickCustomColor } from '../highlights/colorPicker';

interface HighlightStyleChoice extends vscode.QuickPickItem {
  color?: string;
  categoryId?: string;
  custom?: true;
}

interface HighlightCommandOptions {
  color?: string;
  chooseStyle?: boolean;
  chooseCustomColor?: boolean;
}

/**
 * Returns the color the user configured in `commentHighlighter.highlightColor`,
 * or undefined when it was never set (the default value does not count) or is
 * not a valid color.
 */
function getConfiguredColor(): string | undefined {
  const info = vscode.workspace.getConfiguration('commentHighlighter').inspect<string>('highlightColor');
  const value = info?.workspaceFolderValue ?? info?.workspaceValue ?? info?.globalValue;
  if (value === undefined || value.trim() === '') {
    return undefined;
  }
  const color = normalizeColor(value);
  if (!color) {
    vscode.window.showWarningMessage(
      `Setting commentHighlighter.highlightColor must be a hex color like #ffff00 or a CSS color name (got "${value}"). Choose a color instead.`
    );
  }
  return color;
}

/**
 * Shows a quick pick to select highlight color
 */
async function pickHighlightStyle(): Promise<{ color: string; categoryId?: string } | undefined> {
  const categories: HighlightStyleChoice[] = getCategories().map(category => ({
    label: `$(bookmark) ${category.name}`,
    description: `${category.color} · save with category`,
    color: category.color,
    categoryId: category.id
  }));
  const colors: HighlightStyleChoice[] = HIGHLIGHT_COLORS.map(color => ({
    label: `${color.label} (no category)`,
    description: color.description,
    color: color.value
  }));
  const items: HighlightStyleChoice[] = [
    ...categories,
    { label: '$(edit) Custom color (no category)', description: 'Enter a #rgb or #rrggbb value', custom: true },
    ...colors
  ];
  const selected = await vscode.window.showQuickPick(items, {
    placeHolder: 'Choose a category or highlight color',
    matchOnDescription: true
  });
  if (!selected) {
    return undefined;
  }
  const color = selected.custom ? await pickCustomColor() : selected.color;
  return color ? { color, categoryId: selected.categoryId } : undefined;
}

/**
 * Executes the "Highlight Comment" command with optional color parameter
 * If color is provided (from submenu or keyboard shortcut args), applies that color directly
 * If no color provided, uses the commentHighlighter.highlightColor setting when
 * the user has set it, otherwise shows the color picker
 * Does NOT auto-remove existing highlights - use "Remove Highlight" for that
 */
export async function highlightCommentCommand(args?: HighlightCommandOptions | string): Promise<void> {
  // Handle both string (legacy) and object (from keybinding args) formats
  const requested = typeof args === 'string' ? args : args?.color;
  const chooseStyle = typeof args === 'object' && args?.chooseStyle === true;
  const chooseCustomColor = typeof args === 'object' && args?.chooseCustomColor === true;
  const editor = vscode.window.activeTextEditor;
  
  if (!editor) {
    vscode.window.showWarningMessage('No active editor found');
    return;
  }
  
  const selection = editor.selection;
  
  // Validate selection
  if (selection.isEmpty) {
    vscode.window.showWarningMessage('Please select text to highlight');
    return;
  }
  
  // Check for multiple cursors - only support single selection for now
  if (editor.selections.length > 1) {
    vscode.window.showWarningMessage('Please use a single selection');
    return;
  }
  
  // Detect if selection is in a comment
  const detectionResult = await detectComment(editor, selection);
  
  if (!detectionResult.isInComment || !detectionResult.ranges || detectionResult.ranges.length === 0) {
    vscode.window.showWarningMessage('Selected text is not inside a comment');
    return;
  }
  
  // Determine highlight color: explicit argument, then the setting, then ask
  let highlightColor = requested !== undefined
    ? normalizeColor(requested)
    : chooseStyle || chooseCustomColor ? undefined : getConfiguredColor();
  let categoryId: string | undefined;
  if (requested !== undefined && !highlightColor) {
    vscode.window.showWarningMessage(`"${requested}" is not a valid color`);
    return;
  }
  if (!highlightColor && chooseCustomColor) {
    highlightColor = await pickCustomColor();
    if (!highlightColor) {
      return;
    }
  }
  if (!highlightColor) {
    const style = await pickHighlightStyle();
    if (!style) {
      // User cancelled the color picker
      return;
    }
    highlightColor = style.color;
    categoryId = style.categoryId;
  }
  
  // One range per commented line (a block comment is a single range), so
  // comment markers between lines are never highlighted
  for (const range of detectionResult.ranges) {
    await applyHighlight(editor, range, { color: highlightColor, categoryId });
  }
  
  const colorName = HIGHLIGHT_COLORS.find(c => c.value === highlightColor)?.label ?? highlightColor;
  notifyConfirmation(`Comment highlighted with ${colorName}!`);
}

/**
 * Registers the highlight command
 */
export function registerHighlightCommand(_context: vscode.ExtensionContext): vscode.Disposable {
  return vscode.commands.registerCommand('comment-highlighter.highlight', highlightCommentCommand);
}

export function registerHighlightWithCategoryCommand(_context: vscode.ExtensionContext): vscode.Disposable {
  return vscode.commands.registerCommand('comment-highlighter.highlightWithCategory', () =>
    highlightCommentCommand({ chooseStyle: true })
  );
}

export function registerHighlightWithCustomColorCommand(_context: vscode.ExtensionContext): vscode.Disposable {
  return vscode.commands.registerCommand('comment-highlighter.highlightWithCustomColor', () =>
    highlightCommentCommand({ chooseCustomColor: true })
  );
}

/**
 * Color-specific highlight commands for the context menu submenu
 */
export function registerColorHighlightCommands(_context: vscode.ExtensionContext): vscode.Disposable[] {
  return HIGHLIGHT_COLORS.map(({ name, value }) =>
    vscode.commands.registerCommand(`comment-highlighter.highlight.${name.toLowerCase()}`, () =>
      highlightCommentCommand(value)
    )
  );
}
