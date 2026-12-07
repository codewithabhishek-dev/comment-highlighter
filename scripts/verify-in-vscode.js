#!/usr/bin/env node
// Loads the compiled extension into a real VS Code (isolated profile, nothing of
// yours is touched) and checks that it activates and its commands work.
//
//   npm run verify:vscode
//
// Set CODE_PATH if the `code` command is not on your PATH.
'use strict';
const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const work = path.join(root, '.vscode-test-tmp');
const resultFile = path.join(work, 'result.json');
const code = process.env.CODE_PATH || 'code';
const TIMEOUT_MS = 120000;

function fail(message) {
  console.error('\nFAIL: ' + message);
  process.exit(1);
}

if (!fs.existsSync(path.join(root, 'out', 'extension.js'))) {
  fail('out/extension.js is missing. Run "npm run compile" first.');
}
if (spawnSync(code, ['--version'], { encoding: 'utf8' }).status !== 0) {
  fail(`could not run "${code}". Install the "code" command or set CODE_PATH.`);
}

fs.rmSync(work, { recursive: true, force: true });
fs.mkdirSync(work, { recursive: true });

console.log('Starting VS Code with the extension (a window may appear briefly)...');
const child = spawn(code, [
  '--user-data-dir', path.join(work, 'profile'),
  '--extensions-dir', path.join(work, 'extensions'),
  '--logsPath', path.join(work, 'logs'),
  '--disable-extensions', '--disable-gpu', '--no-sandbox', '--new-window',
  `--extensionDevelopmentPath=${root}`,
  `--extensionTestsPath=${path.join(root, 'scripts', 'vscode-smoke', 'runner.js')}`,
], { stdio: 'ignore', env: { ...process.env, CH_RESULT_FILE: resultFile }, detached: true });
child.unref();

const started = Date.now();
const timer = setInterval(() => {
  if (fs.existsSync(resultFile)) {
    clearInterval(timer);
    const result = JSON.parse(fs.readFileSync(resultFile, 'utf8'));
    for (const c of result.checks) {
      console.log(`${c.ok ? 'PASS' : 'FAIL'}  ${c.name}${c.ok || !c.detail ? '' : ' (' + c.detail + ')'}`);
    }
    result.errors.forEach(e => console.error('\n' + e));
    const ok = result.errors.length === 0 && result.checks.every(c => c.ok);
    console.log(ok ? '\nPASS: the extension works in a real VS Code.' : '\nFAIL: see above.');
    // VS Code is still shutting down and writing to its profile: wait, then clean up
    setTimeout(() => {
      fs.rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
      process.exit(ok ? 0 : 1);
    }, 4000);
  } else if (Date.now() - started > TIMEOUT_MS) {
    clearInterval(timer);
    fail(`no result after ${TIMEOUT_MS / 1000}s. Close other VS Code windows and try again.`);
  }
}, 500);
