/**
 * Category management and per-highlight category/color commands.
 */

import * as vscode from 'vscode';
import {
  createCategory,
  deleteCategory,
  getCategories,
  updateCategory
} from './categoryStore';
import { pickColor, pickCustomColor } from './colorPicker';
import { HighlightNode, highlightManagerCommands } from './highlightManager';
import {
  getAllHighlights,
  updateHighlightMetadata
} from '../utils/decorations';

const CREATE_CATEGORY_COMMAND = 'comment-highlighter.createCategory';
const MANAGE_CATEGORIES_COMMAND = 'comment-highlighter.manageCategories';
const EDIT_CATEGORY_COMMAND = 'comment-highlighter.editCategory';
const DELETE_CATEGORY_COMMAND = 'comment-highlighter.deleteCategory';
const CHANGE_HIGHLIGHT_CUSTOM_COLOR_COMMAND = 'comment-highlighter.changeHighlightCustomColor';

async function askForName(prompt: string, value?: string, exceptId?: string): Promise<string | undefined> {
  return vscode.window.showInputBox({
    prompt,
    value,
    placeHolder: 'e.g. Performance',
    validateInput: input => {
      if (input.trim().length === 0 || input.trim().length > 40) {
        return 'Category names must contain 1 to 40 characters.';
      }
      const duplicate = getCategories().some(category =>
        category.name.toLocaleLowerCase() === input.trim().toLocaleLowerCase() &&
        category.id !== exceptId
      );
      return duplicate ? `A category named "${input.trim()}" already exists.` : undefined;
    }
  });
}

async function createCategoryFlow(): Promise<void> {
  const name = await askForName('Name your new highlight category');
  if (name === undefined) {
    return;
  }
  const color = await pickColor();
  if (!color) {
    return;
  }
  await createCategory(name, color);
}

async function selectCustomCategory(placeholder: string) {
  const categories = getCategories().filter(category => !category.builtIn);
  if (categories.length === 0) {
    vscode.window.showInformationMessage('Create a custom category first.');
    return undefined;
  }
  const selected = await vscode.window.showQuickPick(
    categories.map(category => ({
      label: category.name,
      description: category.color,
      category
    })),
    { placeHolder: placeholder }
  );
  return selected?.category;
}

async function editCategoryFlow(): Promise<void> {
  const category = await selectCustomCategory('Choose a category to edit');
  if (!category) {
    return;
  }
  const name = await askForName('Edit the category name', category.name, category.id);
  if (name === undefined) {
    return;
  }
  const color = await pickColor(category.color);
  if (!color) {
    return;
  }
  await updateCategory(category.id, name, color);
}

async function deleteCategoryFlow(): Promise<void> {
  const category = await selectCustomCategory('Choose a custom category to delete');
  if (!category) {
    return;
  }
  const assignedCount = getAllHighlights().filter(highlight =>
    highlight.categoryId === category.id
  ).length;
  const action = 'Delete Category';
  const answer = await vscode.window.showWarningMessage(
    `Delete "${category.name}"? ${assignedCount} highlight${assignedCount === 1 ? '' : 's'} will keep their colors and become uncategorized.`,
    { modal: true },
    action
  );
  if (answer !== action) {
    return;
  }
  await deleteCategory(category.id);
}

async function manageCategories(): Promise<void> {
  const actions = [
    { label: '$(add) Create category', action: 'create' },
    { label: '$(edit) Edit custom category', action: 'edit' },
    { label: '$(trash) Delete custom category', action: 'delete' }
  ];
  const selected = await vscode.window.showQuickPick(actions, {
    placeHolder: 'Manage highlight categories'
  });
  if (selected?.action === 'create') {
    await createCategoryFlow();
  } else if (selected?.action === 'edit') {
    await editCategoryFlow();
  } else if (selected?.action === 'delete') {
    await deleteCategoryFlow();
  }
}

async function setHighlightCategory(node: HighlightNode): Promise<void> {
  if (node?.kind !== 'highlight') {
    return;
  }
  const options = [
    { label: '$(circle-slash) Remove category', categoryId: null as string | null, color: undefined as string | undefined },
    ...getCategories().map(category => ({
      label: `$(bookmark) ${category.name}`,
      description: category.color,
      categoryId: category.id,
      color: category.color
    }))
  ];
  const selected = await vscode.window.showQuickPick(options, {
    placeHolder: 'Assign a category to this highlight'
  });
  if (!selected) {
    return;
  }
  await updateHighlightMetadata(node.record.uri, node.record.id, {
    categoryId: selected.categoryId,
    ...(selected.color ? { color: selected.color } : {})
  });
}

async function changeHighlightColor(node: HighlightNode): Promise<void> {
  if (node?.kind !== 'highlight') {
    return;
  }
  const color = await pickColor(node.record.color);
  if (color) {
    await updateHighlightMetadata(node.record.uri, node.record.id, { color });
  }
}

async function changeHighlightCustomColor(node: HighlightNode): Promise<void> {
  if (node?.kind !== 'highlight') {
    return;
  }
  const color = await pickCustomColor(node.record.color);
  if (color) {
    await updateHighlightMetadata(node.record.uri, node.record.id, { color });
  }
}

async function reportErrors(task: () => Promise<unknown>): Promise<void> {
  try {
    await task();
  } catch (error) {
    vscode.window.showErrorMessage(
      error instanceof Error ? error.message : `Category operation failed: ${String(error)}`
    );
  }
}

export function registerCategoryCommands(): vscode.Disposable[] {
  const registrations = [
    vscode.commands.registerCommand(CREATE_CATEGORY_COMMAND, () => reportErrors(createCategoryFlow)),
    vscode.commands.registerCommand(MANAGE_CATEGORIES_COMMAND, () => reportErrors(manageCategories)),
    vscode.commands.registerCommand(EDIT_CATEGORY_COMMAND, () => reportErrors(editCategoryFlow)),
    vscode.commands.registerCommand(DELETE_CATEGORY_COMMAND, () => reportErrors(deleteCategoryFlow)),
    vscode.commands.registerCommand(highlightManagerCommands.setCategory, (node: HighlightNode) =>
      reportErrors(() => setHighlightCategory(node))
    ),
    vscode.commands.registerCommand(highlightManagerCommands.changeColor, (node: HighlightNode) =>
      reportErrors(() => changeHighlightColor(node))
    ),
    vscode.commands.registerCommand(CHANGE_HIGHLIGHT_CUSTOM_COLOR_COMMAND, (node: HighlightNode) =>
      reportErrors(() => changeHighlightCustomColor(node))
    )
  ];
  return registrations;
}

export const categoryCommands = {
  create: CREATE_CATEGORY_COMMAND,
  manage: MANAGE_CATEGORIES_COMMAND,
  edit: EDIT_CATEGORY_COMMAND,
  delete: DELETE_CATEGORY_COMMAND,
  setForHighlight: highlightManagerCommands.setCategory,
  changeHighlightColor: highlightManagerCommands.changeColor,
  changeHighlightCustomColor: CHANGE_HIGHLIGHT_CUSTOM_COLOR_COMMAND
};
