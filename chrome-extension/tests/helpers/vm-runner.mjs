import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { createRequire } from 'node:module';

export const require = createRequire(import.meta.url);
export const extDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

const __sourceCache = new Map();
const __vmScriptCache = new Map();

export function readExtSourceCached(relFile) {
  if (!__sourceCache.has(relFile)) {
    __sourceCache.set(relFile, fs.readFileSync(path.join(extDir, relFile), 'utf8'));
  }
  return __sourceCache.get(relFile);
}

export function runExtScriptInContext(relFile, sandbox) {
  let script = __vmScriptCache.get(relFile);
  if (!script) {
    script = new vm.Script(readExtSourceCached(relFile), { filename: relFile });
    __vmScriptCache.set(relFile, script);
  }
  return script.runInContext(sandbox);
}

export { fs, path, vm, fileURLToPath };
