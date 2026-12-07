// Runs INSIDE a real VS Code instance (as its extension test runner). Started by
// scripts/verify-in-vscode.js; writes its findings to result.json next to itself.
const vscode = require('vscode');
const fs = require('fs');
const path = require('path');

const resultFile = process.env.CH_RESULT_FILE || path.join(__dirname, 'result.json');

exports.run = async function () {
  const result = { checks: [], errors: [] };
  const check = (name, ok, detail) => result.checks.push({ name, ok: !!ok, detail });
  const pause = ms => new Promise(r => setTimeout(r, ms));

  try {
    const ext = vscode.extensions.getExtension('abhishekbhatta.comment-text-highlighter');
    check('extension is found', ext);
    await ext.activate();
    check('extension activates', ext.isActive);

    const expected = [
      'comment-highlighter.highlight', 'comment-highlighter.removeHighlight', 'comment-highlighter.removeAllHighlights',
      'comment-highlighter.searchHighlights', 'comment-highlighter.refreshHighlights',
      'comment-highlighter.openHighlight', 'comment-highlighter.deleteHighlight',
      'comment-highlighter.highlightWithCategory', 'comment-highlighter.filterHighlightsByCategory',
      'comment-highlighter.highlightWithCustomColor', 'comment-highlighter.changeHighlightCustomColor',
      'comment-highlighter.manageCategories', 'comment-highlighter.createCategory',
      'comment-highlighter.editCategory', 'comment-highlighter.deleteCategory',
      'comment-highlighter.setHighlightCategory', 'comment-highlighter.changeHighlightColor',
      ...['yellow', 'cyan', 'green', 'orange', 'pink', 'purple'].map(c => `comment-highlighter.highlight.${c}`),
    ];
    const registered = await vscode.commands.getCommands(true);
    const missing = expected.filter(c => !registered.includes(c));
    check('all commands are registered', missing.length === 0, missing.join(', '));

    const manifest = ext.packageJSON.contributes;
    check('My Highlights Activity Bar view is contributed',
      manifest.viewsContainers.activitybar.some(c => c.id === 'commentHighlighter') &&
      manifest.views.commentHighlighter.some(v => v.id === 'commentHighlighter.highlights'));
    const activityBar = manifest.viewsContainers.activitybar.find(c => c.id === 'commentHighlighter');
    const icon = activityBar && path.join(ext.extensionPath, activityBar.icon);
    check('My Highlights Activity Bar icon asset is available',
      !!icon && fs.existsSync(icon) && fs.readFileSync(icon, 'utf8').includes('currentColor'));
    const submenuId = manifest.submenus[0].id;
    check('color submenu has its six color items', (manifest.menus[submenuId] || []).length === 6);

    const doc = await vscode.workspace.openTextDocument({
      language: 'python',
      content: '# HELLO WORLD\nx = "#not a comment"  # keep this\n',
    });
    const editor = await vscode.window.showTextDocument(doc);
    await pause(300);

    editor.selection = new vscode.Selection(0, 2, 0, 7); // HELLO
    await vscode.commands.executeCommand('comment-highlighter.highlight.yellow');
    editor.selection = new vscode.Selection(1, 22, 1, 31); // "keep this"
    await vscode.commands.executeCommand('comment-highlighter.highlight.cyan');
    check('highlight commands run without errors', true);

    editor.selection = new vscode.Selection(0, 4, 0, 4);
    await vscode.commands.executeCommand('comment-highlighter.removeHighlight');
    check('remove highlight runs without errors', true);

    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  } catch (e) {
    result.errors.push(String((e && e.stack) || e));
  }

  fs.writeFileSync(resultFile, JSON.stringify(result, null, 2));
  if (result.errors.length || result.checks.some(c => !c.ok)) {
    throw new Error('smoke test failed - see ' + resultFile);
  }
};
