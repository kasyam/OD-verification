#!/usr/bin/env node
/**
 * Zero-dependency Git pre-commit & repo-audit runner for PRICE 3.0 Helper.
 * Requires Node.js 24+ and Git.
 *
 * Modes:
 *   --staged       Validate exact staged index content (default)
 *   --all          Validate all tracked files on disk
 *   --skip-tests   Skip Stage 6 (verify_v2.mjs); also P3H_SKIP_TESTS=1
 *   --install      Set git config --local core.hooksPath .githooks
 *   --uninstall    Unset git config --local core.hooksPath
 */
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const MAX_GIT_BUFFER = 25 * 1024 * 1024;

const BLOCKED_PATH_PATTERNS = [
  { re: /^\.agents\/scratch\//, reason: 'scratch files under .agents/scratch/ must not be committed' },
  { re: /\.log$/i, reason: 'log files (*.log) must not be committed' },
  { re: /\.tmp$/i, reason: 'temporary files (*.tmp) must not be committed' },
  { re: /(^|\/)\.env(\.|$)/, reason: 'environment files (.env*) must not be committed' },
  { re: /(^|\/)node_modules\//, reason: 'node_modules/ must not be committed' },
  { re: /(^|\/)(\.DS_Store|Thumbs\.db)$/i, reason: 'OS metadata files (.DS_Store / Thumbs.db) must not be committed' },
];

const CONFLICT_MARKER_RE = /^(<<<<<<< |=======$|>>>>>>> )/m;

const SECRET_PATTERNS = [
  { re: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/, label: 'PEM private key' },
  { re: /\bJSESSIONID=[A-Za-z0-9._-]{16,}/, label: 'hardcoded JSESSIONID cookie' },
  { re: /\bghp_[A-Za-z0-9]{36}\b/, label: 'GitHub personal access token' },
  { re: /\bAKIA[0-9A-Z]{16}\b/, label: 'AWS access key ID' },
];

function toPosixPath(p) {
  return p.replace(/\\/g, '/');
}

function runGit(repoRoot, args, opts = {}) {
  return execFileSync('git', args, {
    cwd: repoRoot,
    maxBuffer: MAX_GIT_BUFFER,
    encoding: opts.encoding ?? 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function resolveRepoRoot(startDir = process.cwd()) {
  const out = runGit(startDir, ['rev-parse', '--show-toplevel']).trim();
  return path.resolve(out);
}

/**
 * Parses NUL-delimited `git diff --cached --name-status --diff-filter=ACMRD -z`
 * into active (A/C/M/R), deleted (D/old-rename), and all touched paths.
 */
export function parseStagedNameStatusZ(raw) {
  const tokens = raw.split('\0');
  if (tokens.length > 0 && tokens[tokens.length - 1] === '') {
    tokens.pop();
  }
  const active = [];
  const deleted = [];
  const allSet = new Set();

  let i = 0;
  while (i < tokens.length) {
    const status = tokens[i++];
    if (!status) continue;
    const code = status[0];
    if (code === 'R' || code === 'C') {
      const oldPath = toPosixPath(tokens[i++] || '');
      const newPath = toPosixPath(tokens[i++] || '');
      if (code === 'R' && oldPath) {
        deleted.push(oldPath);
        allSet.add(oldPath);
      }
      if (newPath) {
        active.push(newPath);
        allSet.add(newPath);
      }
    } else {
      const filePath = toPosixPath(tokens[i++] || '');
      if (!filePath) continue;
      if (code === 'D') {
        deleted.push(filePath);
      } else {
        active.push(filePath);
      }
      allSet.add(filePath);
    }
  }

  return {
    active: Array.from(new Set(active)),
    deleted: Array.from(new Set(deleted)),
    all: Array.from(allSet),
  };
}

function getIndexedFilesSet(repoRoot) {
  const raw = runGit(repoRoot, ['ls-files', '--cached', '-z']);
  const set = new Set();
  for (const entry of raw.split('\0')) {
    if (entry) set.add(toPosixPath(entry));
  }
  return set;
}

function isBinaryBuffer(buf) {
  const sampleLen = Math.min(buf.length, 8192);
  for (let i = 0; i < sampleLen; i++) {
    if (buf[i] === 0) return true;
  }
  return false;
}

/**
 * Strips JS comments (//, /*...*\/), single/double-quoted strings, regex literals,
 * and template literal text outside `${...}` expressions so static checks avoid
 * false positives inside comments or string literals.
 */
export function stripJsCommentsAndStrings(code) {
  const out = [];
  const len = code.length;
  let i = 0;
  let prevSigChar = '';
  let prevIdent = '';
  const templateBraceStack = [];

  const isRegexAllowedAfter = () => {
    if (!prevSigChar) return true;
    if ('(,=:[!&|?{};~^+-*%<>'.includes(prevSigChar)) return true;
    if (
      prevIdent === 'return' ||
      prevIdent === 'throw' ||
      prevIdent === 'case' ||
      prevIdent === 'typeof' ||
      prevIdent === 'void' ||
      prevIdent === 'delete' ||
      prevIdent === 'in' ||
      prevIdent === 'of' ||
      prevIdent === 'else' ||
      prevIdent === 'yield' ||
      prevIdent === 'await'
    ) {
      return true;
    }
    return false;
  };

  while (i < len) {
    const ch = code[i];
    const next = code[i + 1];

    // Line comment
    if (ch === '/' && next === '/') {
      i += 2;
      while (i < len && code[i] !== '\n') i++;
      continue;
    }

    // Block comment
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < len && !(code[i] === '*' && code[i + 1] === '/')) {
        if (code[i] === '\n') out.push('\n');
        i++;
      }
      i += 2;
      continue;
    }

    // Single or double quoted string
    if (ch === "'" || ch === '"') {
      const quote = ch;
      out.push(' ');
      i++;
      while (i < len) {
        if (code[i] === '\\') {
          i += 2;
          continue;
        }
        if (code[i] === '\n') out.push('\n');
        if (code[i] === quote) {
          i++;
          break;
        }
        i++;
      }
      prevSigChar = quote;
      prevIdent = '';
      continue;
    }

    // Template literal
    if (ch === '`') {
      out.push(' ');
      i++;
      while (i < len) {
        if (code[i] === '\\') {
          i += 2;
          continue;
        }
        if (code[i] === '$' && code[i + 1] === '{') {
          out.push(' ');
          i += 2;
          templateBraceStack.push(1);
          prevSigChar = '{';
          prevIdent = '';
          break;
        }
        if (code[i] === '\n') out.push('\n');
        if (code[i] === '`') {
          i++;
          prevSigChar = '`';
          prevIdent = '';
          break;
        }
        i++;
      }
      continue;
    }

    // Closing brace that resumes a template literal
    if (ch === '}' && templateBraceStack.length > 0) {
      const top = templateBraceStack[templateBraceStack.length - 1];
      if (top === 1) {
        templateBraceStack.pop();
        out.push(' ');
        i++;
        while (i < len) {
          if (code[i] === '\\') {
            i += 2;
            continue;
          }
          if (code[i] === '$' && code[i + 1] === '{') {
            out.push(' ');
            i += 2;
            templateBraceStack.push(1);
            prevSigChar = '{';
            prevIdent = '';
            break;
          }
          if (code[i] === '\n') out.push('\n');
          if (code[i] === '`') {
            i++;
            prevSigChar = '`';
            prevIdent = '';
            break;
          }
          i++;
        }
        continue;
      }
      templateBraceStack[templateBraceStack.length - 1] = top - 1;
    } else if (ch === '{' && templateBraceStack.length > 0) {
      templateBraceStack[templateBraceStack.length - 1] += 1;
    }

    // Regex literal heuristic
    if (ch === '/' && next !== '/' && next !== '*' && isRegexAllowedAfter()) {
      out.push(' ');
      i++;
      let inClass = false;
      while (i < len) {
        const rc = code[i];
        if (rc === '\\') {
          i += 2;
          continue;
        }
        if (rc === '[') inClass = true;
        else if (rc === ']' && inClass) inClass = false;
        else if (rc === '/' && !inClass) {
          i++;
          while (i < len && /[a-z]/i.test(code[i])) i++;
          break;
        } else if (rc === '\n') {
          break;
        }
        i++;
      }
      prevSigChar = '/';
      prevIdent = '';
      continue;
    }

    out.push(ch);
    if (!/\s/.test(ch)) {
      prevSigChar = ch;
      if (/[A-Za-z0-9_$]/.test(ch)) {
        let j = out.length - 1;
        while (j >= 0 && /[A-Za-z0-9_$]/.test(out[j])) j--;
        prevIdent = out.slice(j + 1).join('');
      } else {
        prevIdent = '';
      }
    }
    i++;
  }

  return out.join('');
}

/**
 * Validates CSS comment closure, {} / () balance, `:has()`, and `@keyframes` rules.
 * Returns an array of error strings (empty if valid).
 */
export function validateCssContent(relPath, text) {
  const errors = [];
  const stripped = [];
  const len = text.length;
  let line = 1;
  let braceDepth = 0;
  let parenDepth = 0;
  const openBraces = [];
  const openParens = [];

  for (let i = 0; i < len; i++) {
    const ch = text[i];
    const next = text[i + 1];

    if (ch === '\n') {
      line++;
      stripped.push('\n');
      continue;
    }

    // Block comment
    if (ch === '/' && next === '*') {
      const startLine = line;
      i += 2;
      let closed = false;
      while (i < len) {
        if (text[i] === '\n') {
          line++;
          stripped.push('\n');
        }
        if (text[i] === '*' && text[i + 1] === '/') {
          i++;
          closed = true;
          break;
        }
        i++;
      }
      if (!closed) {
        errors.push(`${relPath}:${startLine}: unclosed CSS block comment /*`);
        return errors;
      }
      stripped.push(' ');
      continue;
    }

    // String literal
    if (ch === "'" || ch === '"') {
      const quote = ch;
      stripped.push(' ');
      i++;
      while (i < len) {
        if (text[i] === '\\') {
          if (text[i + 1] === '\n') line++;
          i++;
          i++;
          continue;
        }
        if (text[i] === '\n') line++;
        if (text[i] === quote) break;
        i++;
      }
      continue;
    }

    stripped.push(ch);
    if (ch === '{') {
      braceDepth++;
      openBraces.push(line);
    } else if (ch === '}') {
      if (braceDepth === 0) {
        errors.push(`${relPath}:${line}: unexpected closing '}'`);
      } else {
        braceDepth--;
        openBraces.pop();
      }
    } else if (ch === '(') {
      parenDepth++;
      openParens.push(line);
    } else if (ch === ')') {
      if (parenDepth === 0) {
        errors.push(`${relPath}:${line}: unexpected closing ')'`);
      } else {
        parenDepth--;
        openParens.pop();
      }
    }
  }

  if (braceDepth > 0) {
    errors.push(`${relPath}:${openBraces[openBraces.length - 1]}: unclosed '{' (${braceDepth} remaining)`);
  }
  if (parenDepth > 0) {
    errors.push(`${relPath}:${openParens[openParens.length - 1]}: unclosed '(' (${parenDepth} remaining)`);
  }

  const clean = stripped.join('');
  if (/:has\s*\(/i.test(clean)) {
    errors.push(`${relPath}: ':has()' selector is disallowed per AGENTS.md/global CSS rules`);
  }

  // Inspect @keyframes block bodies for layout-thrashing width / background-position animations
  const kfRe = /@(?:-[a-z]+-)?keyframes\b/gi;
  let match;
  while ((match = kfRe.exec(clean)) !== null) {
    const openIdx = clean.indexOf('{', match.index);
    if (openIdx === -1) break;
    let depth = 0;
    let endIdx = openIdx;
    for (let j = openIdx; j < clean.length; j++) {
      if (clean[j] === '{') depth++;
      else if (clean[j] === '}') {
        depth--;
        if (depth === 0) {
          endIdx = j;
          break;
        }
      }
    }
    const body = clean.slice(openIdx, endIdx + 1);
    if (/\b(?:width|background-position)\s*:/i.test(body)) {
      errors.push(`${relPath}: @keyframes animates 'width' or 'background-position' (use transform/opacity instead)`);
    }
    kfRe.lastIndex = endIdx + 1;
  }

  return errors;
}

function collectManifestAssets(manifest) {
  const assets = [];
  if (manifest.background && typeof manifest.background.service_worker === 'string') {
    assets.push({ field: 'background.service_worker', file: manifest.background.service_worker });
  }
  if (Array.isArray(manifest.content_scripts)) {
    manifest.content_scripts.forEach((cs, idx) => {
      if (Array.isArray(cs?.js)) {
        cs.js.forEach((f) => assets.push({ field: `content_scripts[${idx}].js`, file: f }));
      }
      if (Array.isArray(cs?.css)) {
        cs.css.forEach((f) => assets.push({ field: `content_scripts[${idx}].css`, file: f }));
      }
    });
  }
  if (Array.isArray(manifest.web_accessible_resources)) {
    manifest.web_accessible_resources.forEach((war, idx) => {
      if (Array.isArray(war?.resources)) {
        war.resources.forEach((f) => assets.push({ field: `web_accessible_resources[${idx}].resources`, file: f }));
      }
    });
  }
  return assets;
}

function runChecks(repoRoot, options) {
  const { mode, skipTests } = options;
  const isAll = mode === 'all';
  const indexedFiles = getIndexedFilesSet(repoRoot);

  let scope;
  if (isAll) {
    const existing = Array.from(indexedFiles).filter((p) => fs.existsSync(path.join(repoRoot, p)));
    scope = { active: existing, deleted: [], all: existing };
  } else {
    const rawDiff = runGit(repoRoot, ['diff', '--cached', '--name-status', '--diff-filter=ACMRD', '-z']);
    scope = parseStagedNameStatusZ(rawDiff);
  }

  if (scope.all.length === 0) {
    console.log('[pre-commit] No staged files to check.');
    return 0;
  }

  const contentCache = new Map();
  const readFileBuffer = (relPath) => {
    if (contentCache.has(relPath)) return contentCache.get(relPath);
    let buf = null;
    if (isAll) {
      const abs = path.join(repoRoot, relPath);
      if (fs.existsSync(abs)) buf = fs.readFileSync(abs);
    } else if (indexedFiles.has(relPath)) {
      buf = runGit(repoRoot, ['show', `:${relPath}`], { encoding: null });
    }
    contentCache.set(relPath, buf);
    return buf;
  };

  const readFileText = (relPath) => {
    const buf = readFileBuffer(relPath);
    if (!buf || isBinaryBuffer(buf)) return null;
    return buf.toString('utf8');
  };

  const pathExistsInTarget = (relPath) => {
    const norm = toPosixPath(relPath);
    if (isAll) return fs.existsSync(path.join(repoRoot, norm));
    return indexedFiles.has(norm);
  };

  const failures = [];
  const reportFailure = (stage, msg) => failures.push(`[${stage}] ${msg}`);

  // Stage 1: Staged Path, Conflict Marker & Secret Guard (active files only)
  for (const relPath of scope.active) {
    for (const rule of BLOCKED_PATH_PATTERNS) {
      if (rule.re.test(relPath)) {
        reportFailure('Stage 1 Hygiene', `${relPath}: ${rule.reason}`);
      }
    }
    const rawText = readFileText(relPath);
    if (rawText === null) continue;
    const normText = rawText.replace(/\r\n/g, '\n');
    if (CONFLICT_MARKER_RE.test(normText)) {
      reportFailure('Stage 1 Conflict', `${relPath}: unresolved Git conflict marker detected`);
    }
    for (const secret of SECRET_PATTERNS) {
      if (secret.re.test(normText)) {
        reportFailure('Stage 1 Secret', `${relPath}: potential ${secret.label} detected`);
      }
    }
  }
  if (failures.length > 0) {
    printFailures(failures);
    return 1;
  }
  console.log(`[pre-commit] PASS Stage 1: Hygiene, conflicts & secrets (${scope.active.length} file(s))`);

  // Stage 2: JSON & MV3 Manifest Integrity
  const jsonParsed = new Map();
  for (const relPath of scope.active) {
    if (!relPath.endsWith('.json')) continue;
    const text = readFileText(relPath);
    if (text === null) continue;
    try {
      jsonParsed.set(relPath, JSON.parse(text));
    } catch (err) {
      reportFailure('Stage 2 JSON', `${relPath}: invalid JSON (${err.message})`);
    }
  }

  const touchesExtension = isAll || scope.all.some((p) => p.startsWith('chrome-extension/'));
  if (touchesExtension && pathExistsInTarget('chrome-extension/manifest.json')) {
    let manifest = jsonParsed.get('chrome-extension/manifest.json');
    if (!manifest) {
      const mText = readFileText('chrome-extension/manifest.json');
      if (mText !== null) {
        try {
          manifest = JSON.parse(mText);
        } catch (err) {
          reportFailure('Stage 2 Manifest', `chrome-extension/manifest.json: invalid JSON (${err.message})`);
        }
      }
    }
    if (manifest) {
      if (manifest.manifest_version !== 3) {
        reportFailure('Stage 2 Manifest', `chrome-extension/manifest.json: expected manifest_version 3, got ${manifest.manifest_version}`);
      }
      for (const { field, file } of collectManifestAssets(manifest)) {
        const cleanFile = toPosixPath(String(file || '')).replace(/^\.?\//, '');
        const expectedPath = `chrome-extension/${cleanFile}`;
        if (!cleanFile || !pathExistsInTarget(expectedPath)) {
          reportFailure('Stage 2 Manifest', `chrome-extension/manifest.json (${field}): referenced file '${expectedPath}' is missing from ${isAll ? 'workspace' : 'Git index'}`);
        }
      }
    }
  }
  if (failures.length > 0) {
    printFailures(failures);
    return 1;
  }
  console.log('[pre-commit] PASS Stage 2: JSON & MV3 manifest integrity');

  // Stage 3: JavaScript Syntax Verification (node --check)
  const jsFiles = scope.active.filter((p) => /\.(js|mjs)$/i.test(p));
  if (jsFiles.length > 0) {
    const tmpSyntaxDir = fs.mkdtempSync(path.join(os.tmpdir(), 'p3h-syntax-'));
    try {
      for (const relPath of jsFiles) {
        const buf = readFileBuffer(relPath);
        if (!buf) continue;
        const ext = path.extname(relPath).toLowerCase();
        const tmpFile = path.join(tmpSyntaxDir, `check${ext}`);
        fs.writeFileSync(tmpFile, buf);
        const res = spawnSync(process.execPath, ['--check', tmpFile], {
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'pipe'],
        });
        if (res.status !== 0) {
          const stderr = (res.stderr || res.stdout || '').replaceAll(tmpFile, relPath).trim();
          reportFailure('Stage 3 Syntax', `${relPath}: syntax check failed\n${stderr}`);
        }
      }
    } finally {
      fs.rmSync(tmpSyntaxDir, { recursive: true, force: true });
    }
  }
  if (failures.length > 0) {
    printFailures(failures);
    return 1;
  }
  console.log(`[pre-commit] PASS Stage 3: JS/MJS syntax (${jsFiles.length} file(s))`);

  // Stage 4: CSS Sanity & Performance
  const cssFiles = scope.active.filter((p) => /\.css$/i.test(p));
  for (const relPath of cssFiles) {
    const text = readFileText(relPath);
    if (text === null) continue;
    for (const err of validateCssContent(relPath, text)) {
      reportFailure('Stage 4 CSS', err);
    }
  }
  if (failures.length > 0) {
    printFailures(failures);
    return 1;
  }
  console.log(`[pre-commit] PASS Stage 4: CSS sanity & performance (${cssFiles.length} file(s))`);

  // Stage 5: Extension Architecture Invariants
  for (const relPath of scope.active) {
    if (!/^chrome-extension\/.*\.js$/i.test(relPath) || relPath.startsWith('chrome-extension/tests/')) {
      continue;
    }
    const text = readFileText(relPath);
    if (text === null) continue;
    const stripped = stripJsCommentsAndStrings(text);
    if (/\bdebugger\b/.test(stripped)) {
      reportFailure('Stage 5 Invariant', `${relPath}: 'debugger' statement is disallowed in production extension JS`);
    }
    if (relPath === 'chrome-extension/page-bridge.js') {
      if (!/['"]use strict['"]/.test(text)) {
        reportFailure('Stage 5 Invariant', `${relPath}: missing 'use strict' directive`);
      }
      if (!text.includes("Symbol.for('p3h.pageBridge.v1')") && !text.includes('Symbol.for("p3h.pageBridge.v1")')) {
        reportFailure('Stage 5 Invariant', `${relPath}: missing Symbol.for('p3h.pageBridge.v1') idempotency guard`);
      }
      if (/\bwindow\.__P3H__\s*=/.test(stripped)) {
        reportFailure('Stage 5 Invariant', `${relPath}: must remain zero-global (no window.__P3H__ assignment)`);
      }
    }
  }

  const checkBackground =
    isAll ||
    scope.active.includes('chrome-extension/background.js') ||
    scope.deleted.some((p) => p.startsWith('chrome-extension/'));
  if (checkBackground && pathExistsInTarget('chrome-extension/background.js')) {
    const bgText = readFileText('chrome-extension/background.js');
    if (bgText !== null) {
      const bgNoComments = bgText.replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, '');
      const importRe = /\bimportScripts\s*\(([^)]*)\)/g;
      let m;
      while ((m = importRe.exec(bgNoComments)) !== null) {
        const argStr = m[1];
        const litRe = /(['"])([^'"]+)\1/g;
        let lm;
        while ((lm = litRe.exec(argStr)) !== null) {
          const target = `chrome-extension/${toPosixPath(lm[2]).replace(/^\.?\//, '')}`;
          if (!pathExistsInTarget(target)) {
            reportFailure('Stage 5 Invariant', `chrome-extension/background.js: importScripts target '${target}' is missing from ${isAll ? 'workspace' : 'Git index'}`);
          }
        }
      }
    }
  }

  const touchesSuites =
    isAll ||
    scope.all.some(
      (p) => p.startsWith('chrome-extension/tests/suites/') || p === 'chrome-extension/tests/verify_v2.mjs'
    );
  if (touchesSuites && pathExistsInTarget('chrome-extension/tests/verify_v2.mjs')) {
    const verifyText = readFileText('chrome-extension/tests/verify_v2.mjs') || '';
    let suiteFiles = [];
    if (isAll) {
      const suitesDir = path.join(repoRoot, 'chrome-extension', 'tests', 'suites');
      if (fs.existsSync(suitesDir)) {
        suiteFiles = fs
          .readdirSync(suitesDir)
          .filter((f) => f.endsWith('.mjs'))
          .sort();
      }
    } else {
      suiteFiles = Array.from(indexedFiles)
        .filter((p) => /^chrome-extension\/tests\/suites\/[^/]+\.mjs$/.test(p))
        .map((p) => path.posix.basename(p))
        .sort();
    }
    for (const fileName of suiteFiles) {
      if (!verifyText.includes(fileName)) {
        reportFailure('Stage 5 Invariant', `chrome-extension/tests/suites/${fileName} is not registered in chrome-extension/tests/verify_v2.mjs`);
      }
    }
  }

  if (failures.length > 0) {
    printFailures(failures);
    return 1;
  }
  console.log('[pre-commit] PASS Stage 5: Extension architecture invariants');

  // Stage 6: Unit Test Suite (verify_v2.mjs)
  const shouldRunTests = touchesExtension && !skipTests && process.env.P3H_SKIP_TESTS !== '1';
  if (!shouldRunTests) {
    const reason = !touchesExtension
      ? 'no chrome-extension/ changes'
      : 'skipped via --skip-tests / P3H_SKIP_TESTS=1';
    console.log(`[pre-commit] SKIP Stage 6: verify_v2.mjs (${reason})`);
    return 0;
  }

  if (isAll) {
    const ok = runVerifySuite(repoRoot, reportFailure);
    if (!ok) {
      printFailures(failures);
      return 1;
    }
    console.log('[pre-commit] PASS Stage 6: verify_v2.mjs');
    return 0;
  }

  const extDirty = runGit(repoRoot, ['status', '--porcelain', '--', 'chrome-extension']).trim();
  if (!extDirty) {
    const ok = runVerifySuite(repoRoot, reportFailure);
    if (!ok) {
      printFailures(failures);
      return 1;
    }
    console.log('[pre-commit] PASS Stage 6: verify_v2.mjs (workspace matches index)');
    return 0;
  }

  // Isolate exact staged index into a temp snapshot so unstaged WIP cannot skew results
  const tmpSnapshot = fs.mkdtempSync(path.join(os.tmpdir(), 'p3h-idx-'));
  try {
    const prefix = `${toPosixPath(tmpSnapshot).replace(/\/?$/, '/')}`;
    runGit(repoRoot, ['checkout-index', `--prefix=${prefix}`, '-a']);
    const ok = runVerifySuite(tmpSnapshot, reportFailure);
    if (!ok) {
      printFailures(failures);
      return 1;
    }
    console.log('[pre-commit] PASS Stage 6: verify_v2.mjs (isolated index snapshot)');
    return 0;
  } finally {
    fs.rmSync(tmpSnapshot, { recursive: true, force: true });
  }
}

function runVerifySuite(cwd, reportFailure) {
  const testScript = path.join(cwd, 'chrome-extension', 'tests', 'verify_v2.mjs');
  if (!fs.existsSync(testScript)) {
    reportFailure('Stage 6 Tests', `missing test runner at ${testScript}`);
    return false;
  }
  const res = spawnSync(process.execPath, [testScript], {
    cwd,
    encoding: 'utf8',
    maxBuffer: MAX_GIT_BUFFER,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const combined = `${res.stdout || ''}\n${res.stderr || ''}`.trim();
  if (res.status !== 0 || !combined.includes('ALL_P3H_V2_UNIT_TESTS_PASSED')) {
    const tail = combined.split(/\r?\n/).slice(-30).join('\n');
    reportFailure('Stage 6 Tests', `verify_v2.mjs failed (exit ${res.status})\n${tail}`);
    return false;
  }
  return true;
}

function printFailures(failures) {
  console.error('\n[pre-commit] FAILED:');
  for (const f of failures) {
    console.error(`  - ${f}`);
  }
  console.error('');
}

function installHook(repoRoot) {
  runGit(repoRoot, ['config', '--local', 'core.hooksPath', '.githooks']);
  const current = runGit(repoRoot, ['config', '--local', '--get', 'core.hooksPath']).trim();
  console.log(`[pre-commit] Installed: core.hooksPath = ${current}`);
}

function uninstallHook(repoRoot) {
  const res = spawnSync('git', ['config', '--local', '--unset', 'core.hooksPath'], {
    cwd: repoRoot,
    encoding: 'utf8',
  });
  if (res.status !== 0 && res.status !== 5) {
    throw new Error(res.stderr || `git config --unset failed with exit ${res.status}`);
  }
  console.log('[pre-commit] Uninstalled: core.hooksPath unset');
}

function parseCliArgs(argv) {
  let mode = 'staged';
  let skipTests = false;
  let action = 'run';
  for (const arg of argv) {
    if (arg === '--staged') mode = 'staged';
    else if (arg === '--all') mode = 'all';
    else if (arg === '--skip-tests') skipTests = true;
    else if (arg === '--install') action = 'install';
    else if (arg === '--uninstall') action = 'uninstall';
    else if (arg === '--help' || arg === '-h') action = 'help';
    else throw new Error(`Unknown argument: ${arg}`);
  }
  return { mode, skipTests, action };
}

function main() {
  const { mode, skipTests, action } = parseCliArgs(process.argv.slice(2));
  if (action === 'help') {
    console.log('Usage: node scripts/pre-commit.mjs [--staged | --all] [--skip-tests] [--install | --uninstall]');
    process.exit(0);
  }
  const repoRoot = resolveRepoRoot();
  if (action === 'install') {
    installHook(repoRoot);
    process.exit(0);
  }
  if (action === 'uninstall') {
    uninstallHook(repoRoot);
    process.exit(0);
  }
  const code = runChecks(repoRoot, { mode, skipTests });
  process.exit(code);
}

const isEntrypoint =
  process.argv[1] && pathToFileURL(fs.realpathSync(process.argv[1])).href === import.meta.url;
if (isEntrypoint) {
  try {
    main();
  } catch (err) {
    console.error(`[pre-commit] ERROR: ${err.message}`);
    process.exit(1);
  }
}
