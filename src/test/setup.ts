/**
 * Makes `require('vscode')` resolve to the in-memory mock. Must be imported
 * before any module that imports 'vscode'.
 */
import Module from 'module';
import * as mock from './mockVscode';

const originalLoad = (Module as any)._load;
(Module as any)._load = function (request: string, ...rest: unknown[]) {
  if (request === 'vscode') {
    return mock;
  }
  return originalLoad.call(this, request, ...rest);
};

export { mock };
