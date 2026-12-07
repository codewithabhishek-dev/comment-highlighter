/**
 * Shared palette and custom hex-color prompt used by highlight and category
 * commands. VS Code has no extension-host color-dialog API, so the palette
 * provides quick selection and the custom option accepts any supported hex.
 */

import * as vscode from 'vscode';
import { randomBytes } from 'crypto';
import { getCategories } from './categoryStore';
import { HIGHLIGHT_COLORS, normalizeColor } from '../utils/colors';

interface ColorChoice extends vscode.QuickPickItem {
  color?: string;
  custom?: true;
}

function colorChoices(): ColorChoice[] {
  const choices = new Map<string, ColorChoice>();
  for (const color of HIGHLIGHT_COLORS) {
    choices.set(color.value, { label: color.label, description: color.description, color: color.value });
  }
  for (const category of getCategories()) {
    if (!choices.has(category.color)) {
      choices.set(category.color, {
        label: `${category.name} color`,
        description: category.color,
        color: category.color
      });
    }
  }
  return [
    { label: '$(paintcan) Choose a custom color…', custom: true },
    ...choices.values(),
  ];
}

function openNativeColorPicker(initialColor?: string): Promise<string | undefined> {
  return new Promise(resolve => {
    let settled = false;
    const panel = vscode.window.createWebviewPanel(
      'commentHighlighter.colorPicker',
      'Choose Highlight Color',
      vscode.ViewColumn.One,
      { enableScripts: true, retainContextWhenHidden: false }
    );
    const finish = (color?: string) => {
      if (settled) {
        return;
      }
      settled = true;
      panel.dispose();
      resolve(color);
    };
    const nonce = randomBytes(16).toString('base64');
    const startColor = normalizeColor(initialColor) ?? '#ff7043';
    panel.webview.html = `<!DOCTYPE html>
      <html lang="en">
      <head>
        <meta charset="UTF-8">
        <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>Choose Highlight Color</title>
        <style>
          body { font-family: var(--vscode-font-family); color: var(--vscode-foreground); padding: 24px; }
          main { max-width: 360px; display: grid; gap: 16px; }
          label { font-size: 13px; }
          input { width: 100%; height: 48px; border: 0; background: transparent; cursor: pointer; }
          button { width: fit-content; color: var(--vscode-button-foreground); background: var(--vscode-button-background); border: 0; padding: 8px 14px; cursor: pointer; }
          button:hover { background: var(--vscode-button-hoverBackground); }
          output { font-family: var(--vscode-editor-font-family); }
        </style>
      </head>
      <body>
        <main>
          <label for="color">Select a custom highlight color</label>
          <input id="color" type="color" value="${startColor}">
          <output id="value">${startColor}</output>
          <button id="apply" type="button">Use this color</button>
        </main>
        <script nonce="${nonce}">
          const color = document.getElementById('color');
          const value = document.getElementById('value');
          color.addEventListener('input', () => { value.textContent = color.value; });
          document.getElementById('apply').addEventListener('click', () => {
            acquireVsCodeApi().postMessage({ color: color.value });
          });
        </script>
      </body>
      </html>`;
    panel.webview.onDidReceiveMessage(message => {
      const color = normalizeColor(message?.color);
      if (color) {
        finish(color);
      }
    });
    panel.onDidDispose(() => finish());
  });
}

export async function pickColor(initialColor?: string): Promise<string | undefined> {
  const selected = await vscode.window.showQuickPick(colorChoices(), {
    placeHolder: 'Choose a highlight color'
  });
  if (!selected) {
    return undefined;
  }
  if (selected.custom) {
    return openNativeColorPicker(initialColor);
  }
  return selected.color;
}

export async function pickCustomColor(initialColor?: string): Promise<string | undefined> {
  return openNativeColorPicker(initialColor);
}
