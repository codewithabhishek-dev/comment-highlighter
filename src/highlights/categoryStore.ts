/**
 * Category definitions stored alongside the extension's existing global state.
 * The built-in categories are code-defined; only user-created categories persist.
 */

import * as vscode from 'vscode';
import { normalizeColor } from '../utils/colors';
import { removeCategoryAssignments, updateHighlightsForCategoryColor } from '../utils/decorations';

export interface HighlightCategory {
  id: string;
  name: string;
  color: string;
  builtIn: boolean;
}

interface StoredCategory {
  id: string;
  name: string;
  color: string;
}

const CATEGORY_STORAGE_KEY = 'commentHighlighter.categories';

export const DEFAULT_CATEGORIES: readonly HighlightCategory[] = [
  { id: 'default:important', name: 'Important', color: '#ffea00', builtIn: true },
  { id: 'default:bug', name: 'Bug', color: '#ff5252', builtIn: true },
  { id: 'default:review', name: 'Review', color: '#448aff', builtIn: true },
  { id: 'default:learning', name: 'Learning', color: '#00e676', builtIn: true },
  { id: 'default:todo', name: 'TODO', color: '#e040fb', builtIn: true }
];

let globalState: vscode.Memento | undefined;
let customCategories: StoredCategory[] = [];
const listeners = new Set<() => void>();

function isStoredCategory(value: unknown): value is StoredCategory {
  const candidate = value as Partial<StoredCategory> | undefined;
  return !!candidate &&
    typeof candidate.id === 'string' &&
    candidate.id.startsWith('custom:') &&
    typeof candidate.name === 'string' &&
    candidate.name.trim().length > 0 &&
    typeof candidate.color === 'string' &&
    normalizeColor(candidate.color) !== undefined;
}

function cleanStoredCategories(value: unknown): StoredCategory[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const accepted: StoredCategory[] = [];
  const ids = new Set<string>();
  const names = new Set(DEFAULT_CATEGORIES.map(category => category.name.toLocaleLowerCase()));
  for (const candidate of value) {
    if (!isStoredCategory(candidate)) {
      continue;
    }
    const name = candidate.name.trim();
    const normalizedName = name.toLocaleLowerCase();
    if (ids.has(candidate.id) || names.has(normalizedName)) {
      continue;
    }
    ids.add(candidate.id);
    names.add(normalizedName);
    accepted.push({ id: candidate.id, name, color: normalizeColor(candidate.color)! });
  }
  return accepted;
}

function notifyChanged(): void {
  for (const listener of [...listeners]) {
    listener();
  }
}

export function initializeCategoryStore(state: vscode.Memento): void {
  globalState = state;
  customCategories = cleanStoredCategories(state.get<unknown>(CATEGORY_STORAGE_KEY));
  notifyChanged();
}

export function getCategories(): HighlightCategory[] {
  return [
    ...DEFAULT_CATEGORIES,
    ...customCategories.map(category => ({ ...category, builtIn: false }))
  ];
}

export function getCategory(id: string | undefined): HighlightCategory | undefined {
  return id === undefined ? undefined : getCategories().find(category => category.id === id);
}

export function onDidChangeCategories(listener: () => void): { dispose(): void } {
  listeners.add(listener);
  return { dispose: () => listeners.delete(listener) };
}

function validateName(name: string, exceptId?: string): string {
  const trimmed = name.trim();
  if (trimmed.length === 0 || trimmed.length > 40) {
    throw new Error('Category names must contain 1 to 40 characters.');
  }
  const duplicate = getCategories().some(category =>
    category.id !== exceptId && category.name.toLocaleLowerCase() === trimmed.toLocaleLowerCase()
  );
  if (duplicate) {
    throw new Error(`A category named "${trimmed}" already exists.`);
  }
  return trimmed;
}

function requireStorage(): vscode.Memento {
  if (!globalState) {
    throw new Error('Highlight categories are not initialized.');
  }
  return globalState;
}

async function save(next: StoredCategory[]): Promise<void> {
  const state = requireStorage();
  const previousById = new Map(customCategories.map(category => [category.id, category]));
  const nextById = new Map(next.map(category => [category.id, category]));
  const stored = cleanStoredCategories(state.get<unknown>(CATEGORY_STORAGE_KEY));
  const merged: StoredCategory[] = [];

  for (const category of stored) {
    if (previousById.has(category.id)) {
      const local = nextById.get(category.id);
      if (local) {
        merged.push(local);
      }
    } else {
      merged.push(category);
    }
  }
  for (const category of next) {
    if (!previousById.has(category.id)) {
      merged.push(category);
    }
  }

  const names = new Set(DEFAULT_CATEGORIES.map(category => category.name.toLocaleLowerCase()));
  for (const category of merged) {
    const name = category.name.toLocaleLowerCase();
    if (names.has(name)) {
      throw new Error(`A category named "${category.name}" already exists.`);
    }
    names.add(name);
  }

  const safe = cleanStoredCategories(merged);
  await state.update(CATEGORY_STORAGE_KEY, safe);
  customCategories = safe;
  notifyChanged();
}

export async function createCategory(name: string, color: string): Promise<HighlightCategory> {
  const categoryName = validateName(name);
  const normalizedColor = normalizeColor(color);
  if (!normalizedColor) {
    throw new Error('Choose a valid color such as #ff5252.');
  }
  const category: StoredCategory = {
    id: `custom:${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
    name: categoryName,
    color: normalizedColor
  };
  await save([...customCategories, category]);
  return { ...category, builtIn: false };
}

export async function updateCategory(
  id: string,
  name: string,
  color: string
): Promise<HighlightCategory> {
  const category = customCategories.find(candidate => candidate.id === id);
  if (!category) {
    throw new Error('Only custom categories can be edited.');
  }
  const categoryName = validateName(name, id);
  const normalizedColor = normalizeColor(color);
  if (!normalizedColor) {
    throw new Error('Choose a valid color such as #ff5252.');
  }
  const updated = { ...category, name: categoryName, color: normalizedColor };
  await save(customCategories.map(candidate => candidate.id === id ? updated : candidate));
  if (updated.color !== category.color) {
    await updateHighlightsForCategoryColor(id, updated.color);
  }
  return { ...updated, builtIn: false };
}

export async function deleteCategory(id: string): Promise<boolean> {
  if (!customCategories.some(category => category.id === id)) {
    return false;
  }
  await save(customCategories.filter(category => category.id !== id));
  await removeCategoryAssignments(id);
  return true;
}

/** Reloads category definitions written by another VS Code window. */
export async function syncCategoriesFromStorage(): Promise<boolean> {
  if (!globalState) {
    return false;
  }
  const next = cleanStoredCategories(globalState.get<unknown>(CATEGORY_STORAGE_KEY));
  if (JSON.stringify(next) === JSON.stringify(customCategories)) {
    return false;
  }
  customCategories = next;
  notifyChanged();
  return true;
}
