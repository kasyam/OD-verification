#!/usr/bin/env node
/**
 * Isolated self-test suite for .githooks/pre-commit and scripts/pre-commit.mjs.
 * Operates exclusively inside a temporary Git repository in os.tmpdir().
 */
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REAL_ROOT = path.resolve(HERE, '..');
const REAL_SCRIPT = path.join(REAL_ROOT, 'scripts', 'pre-commit.mjs');
const REAL_HOOK = path.join(REAL_ROOT, '.githooks', 'pre-commit');

function run(cmd, args, cwd, env = {}) {
  const res = spawnSync(cmd, args, {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return {
    status: res.status,
    stdout: res.stdout || '',
    stderr: res.stderr || '',
    combined: `${res.stdout || ''}\n${res.stderr || ''}`,
  };
}

function git(cwd, args, env = {}) {
  return run('git', args, cwd, env);
}

function mustGit(cwd, args, env = {}) {
  const res = git(cwd, args, env);
  assert.equal(res.status, 0, `git ${args.join(' ')} failed:\n${res.combined}`);
  return res;
}

function writeRel(repoDir, relPath, content) {
  const full = path.join(repoDir, relPath);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content, 'utf8');
}

function createTempExtensionRepo() {
  const tmpRepo = fs.mkdtempSync(path.join(os.tmpdir(), 'p3h-precommit-test-'));

  mustGit(tmpRepo, ['init']);
  mustGit(tmpRepo, ['config', 'user.email', 'test@example.com']);
  mustGit(tmpRepo, ['config', 'user.name', 'Test User']);

  // Copy hook and pre-commit runner into temp repo
  writeRel(tmpRepo, '.githooks/pre-commit', fs.readFileSync(REAL_HOOK, 'utf8'));
  writeRel(tmpRepo, 'scripts/pre-commit.mjs', fs.readFileSync(REAL_SCRIPT, 'utf8'));

  // Minimal valid MV3 extension + test runner fixture
  writeRel(
    tmpRepo,
    'README.md',
    '# Temp Fixture\n'
  );
  writeRel(
    tmpRepo,
    'chrome-extension/manifest.json',
    JSON.stringify(
      {
        manifest_version: 3,
        name: 'Fixture',
        version: '1.0.0',
        background: { service_worker: 'background.js' },
        content_scripts: [
          {
            matches: ['https://price3.kerala.gov.in/price3_pwd/*'],
            js: ['page-bridge.js'],
            world: 'MAIN',
            run_at: 'document_start',
          },
          {
            matches: ['https://price3.kerala.gov.in/price3_pwd/*'],
            css: ['overlay.css'],
            js: ['shared.js'],
            run_at: 'document_idle',
          },
        ],
        web_accessible_resources: [
          {
            resources: ['register.js'],
            matches: ['https://price3.kerala.gov.in/*'],
          },
        ],
      },
      null,
      2
    )
  );
  writeRel(
    tmpRepo,
    'chrome-extension/background.js',
    "'use strict';\nimportScripts('shared.js');\n"
  );
  writeRel(
    tmpRepo,
    'chrome-extension/page-bridge.js',
    "(function () {\n  'use strict';\n  const S = Symbol.for('p3h.pageBridge.v1');\n  if (document[S]) return;\n})();\n"
  );
  writeRel(
    tmpRepo,
    'chrome-extension/shared.js',
    "/* comment debugger */\nconst label = 'debugger';\nconsole.log('[P3H] ready', label);\n"
  );
  writeRel(
    tmpRepo,
    'chrome-extension/register.js',
    'export const registerLoaded = true;\n'
  );
  writeRel(
    tmpRepo,
    'chrome-extension/overlay.css',
    "@keyframes p3h-spin { to { transform: rotate(360deg); } }\n.p3h-box { color: #111; }\n"
  );
  writeRel(
    tmpRepo,
    'chrome-extension/tests/suites/01-sample.mjs',
    'export async function run() { return true; }\n'
  );
  writeRel(
    tmpRepo,
    'chrome-extension/tests/verify_v2.mjs',
    [
      "import assert from 'node:assert/strict';",
      "import fs from 'node:fs';",
      "import path from 'node:path';",
      "import { fileURLToPath } from 'node:url';",
      "import * as s1 from './suites/01-sample.mjs';",
      "const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');",
      "// Read shared.js so syntax/working-tree vs index snapshot differences surface if wrong copy runs",
      "const shared = fs.readFileSync(path.join(dir, 'shared.js'), 'utf8');",
      "assert.ok(!shared.includes('BROKEN_IN_WORKTREE'));",
      "await s1.run();",
      "console.log('ALL_P3H_V2_UNIT_TESTS_PASSED');",
      '',
    ].join('\n')
  );

  // Install hook inside temp repo
  const inst = run(process.execPath, ['scripts/pre-commit.mjs', '--install'], tmpRepo);
  assert.equal(inst.status, 0, `install failed:\n${inst.combined}`);

  return tmpRepo;
}

const tmpRepo = createTempExtensionRepo();
try {
  // 1. Verify .githooks/pre-commit has LF-only line endings (no CRLF)
  const hookBytes = fs.readFileSync(REAL_HOOK, 'utf8');
  assert.ok(!hookBytes.includes('\r'), '.githooks/pre-commit must use LF line endings only');
  console.log('PASS 1: .githooks/pre-commit uses LF-only endings');

  // 2. Clean initial commit passes all stages (including verify_v2.mjs via hook)
  mustGit(tmpRepo, ['add', '.']);
  const c1 = git(tmpRepo, ['commit', '-m', 'Initial fixture']);
  assert.equal(c1.status, 0, `clean commit should pass:\n${c1.combined}`);
  assert.match(c1.combined, /PASS Stage 6: verify_v2\.mjs/);
  console.log('PASS 2: clean commit passes all stages');

  // 3. Staged .agents/scratch/x.log is blocked
  writeRel(tmpRepo, '.agents/scratch/x.log', 'debug log\n');
  mustGit(tmpRepo, ['add', '-f', '.agents/scratch/x.log']);
  const cScratch = git(tmpRepo, ['commit', '-m', 'Blocked scratch']);
  assert.notEqual(cScratch.status, 0, 'scratch file must be rejected');
  assert.match(cScratch.combined, /Stage 1 Hygiene/);
  mustGit(tmpRepo, ['reset', 'HEAD', '--', '.agents/scratch/x.log']);
  fs.rmSync(path.join(tmpRepo, '.agents'), { recursive: true, force: true });
  console.log('PASS 3: .agents/scratch/x.log blocked');

  // 4. git rm --cached of previously tracked .log file is allowed
  writeRel(tmpRepo, 'legacy.log', 'old log\n');
  mustGit(tmpRepo, ['add', 'legacy.log']);
  mustGit(tmpRepo, ['commit', '--no-verify', '-m', 'Add legacy log']);
  mustGit(tmpRepo, ['rm', '--cached', 'legacy.log']);
  const cRmLog = git(tmpRepo, ['commit', '-m', 'Untrack legacy log']);
  assert.equal(cRmLog.status, 0, `untracking legacy.log via git rm --cached should pass:\n${cRmLog.combined}`);
  fs.rmSync(path.join(tmpRepo, 'legacy.log'), { force: true });
  console.log('PASS 4: git rm --cached of tracked .log allowed');

  // 5. Conflict marker blocked (CRLF)
  writeRel(tmpRepo, 'README.md', '# Hi\r\n<<<<<<< HEAD\r\nfoo\r\n=======\r\nbar\r\n>>>>>>> main\r\n');
  mustGit(tmpRepo, ['add', 'README.md']);
  const cConflict = git(tmpRepo, ['commit', '-m', 'Conflict marker']);
  assert.notEqual(cConflict.status, 0, 'conflict marker must be rejected');
  assert.match(cConflict.combined, /Stage 1 Conflict/);
  mustGit(tmpRepo, ['checkout', 'HEAD', '--', 'README.md']);
  console.log('PASS 5: conflict marker blocked');

  // 6. Staged JS syntax error blocked EVEN WHEN working tree is fixed
  writeRel(tmpRepo, 'chrome-extension/shared.js', 'const broken = (\n');
  mustGit(tmpRepo, ['add', 'chrome-extension/shared.js']);
  writeRel(tmpRepo, 'chrome-extension/shared.js', 'const fixedInWorktree = 1;\n');
  const cSyntax = git(tmpRepo, ['commit', '-m', 'Broken staged JS']);
  assert.notEqual(cSyntax.status, 0, 'broken staged JS must be rejected even if working tree is valid');
  assert.match(cSyntax.combined, /Stage 3 Syntax/);
  mustGit(tmpRepo, ['checkout', 'HEAD', '--', 'chrome-extension/shared.js']);
  console.log('PASS 6: staged JS syntax error blocked despite valid working tree');

  // 7. Missing manifest.json resource blocked
  const badManifest = JSON.parse(fs.readFileSync(path.join(tmpRepo, 'chrome-extension/manifest.json'), 'utf8'));
  badManifest.web_accessible_resources[0].resources.push('missing-file.js');
  writeRel(tmpRepo, 'chrome-extension/manifest.json', JSON.stringify(badManifest, null, 2));
  mustGit(tmpRepo, ['add', 'chrome-extension/manifest.json']);
  const cManifest = git(tmpRepo, ['commit', '-m', 'Missing manifest resource']);
  assert.notEqual(cManifest.status, 0, 'missing manifest asset must be rejected');
  assert.match(cManifest.combined, /Stage 2 Manifest/);
  mustGit(tmpRepo, ['checkout', 'HEAD', '--', 'chrome-extension/manifest.json']);
  console.log('PASS 7: missing manifest.json resource blocked');

  // 8. Unregistered test suite .mjs blocked
  writeRel(tmpRepo, 'chrome-extension/tests/suites/99-orphan.mjs', 'export async function run() {}\n');
  mustGit(tmpRepo, ['add', 'chrome-extension/tests/suites/99-orphan.mjs']);
  const cOrphan = git(tmpRepo, ['commit', '-m', 'Unregistered suite']);
  assert.notEqual(cOrphan.status, 0, 'unregistered test suite must be rejected');
  assert.match(cOrphan.combined, /99-orphan\.mjs is not registered/);
  mustGit(tmpRepo, ['reset', 'HEAD', '--', 'chrome-extension/tests/suites/99-orphan.mjs']);
  fs.rmSync(path.join(tmpRepo, 'chrome-extension/tests/suites/99-orphan.mjs'), { force: true });
  console.log('PASS 8: unregistered test suite blocked');

  // 9. CSS :has() and unbalanced { blocked
  writeRel(tmpRepo, 'chrome-extension/overlay.css', '.a:has(.b) { color: red; }\n');
  mustGit(tmpRepo, ['add', 'chrome-extension/overlay.css']);
  const cCssHas = git(tmpRepo, ['commit', '-m', 'CSS :has()']);
  assert.notEqual(cCssHas.status, 0, ':has() in CSS must be rejected');
  assert.match(cCssHas.combined, /Stage 4 CSS/);

  writeRel(tmpRepo, 'chrome-extension/overlay.css', '.a { color: red;\n');
  mustGit(tmpRepo, ['add', 'chrome-extension/overlay.css']);
  const cCssBrace = git(tmpRepo, ['commit', '-m', 'Unbalanced CSS brace']);
  assert.notEqual(cCssBrace.status, 0, 'unbalanced CSS brace must be rejected');
  assert.match(cCssBrace.combined, /unclosed '\{'/);
  mustGit(tmpRepo, ['checkout', 'HEAD', '--', 'chrome-extension/overlay.css']);
  console.log('PASS 9: CSS :has() and unbalanced brace blocked');

  // 10. Production debugger; blocked while console.log allowed
  writeRel(tmpRepo, 'chrome-extension/shared.js', 'console.log("[P3H] ok");\ndebugger;\n');
  mustGit(tmpRepo, ['add', 'chrome-extension/shared.js']);
  const cDbg = git(tmpRepo, ['commit', '-m', 'Debugger statement']);
  assert.notEqual(cDbg.status, 0, 'debugger statement must be rejected');
  assert.match(cDbg.combined, /Stage 5 Invariant.*debugger/);
  mustGit(tmpRepo, ['checkout', 'HEAD', '--', 'chrome-extension/shared.js']);
  console.log('PASS 10: production debugger; blocked while console.log allowed');

  // 11. page-bridge.js window.__P3H__ = blocked
  writeRel(
    tmpRepo,
    'chrome-extension/page-bridge.js',
    "(function () {\n  'use strict';\n  const S = Symbol.for('p3h.pageBridge.v1');\n  window.__P3H__ = {};\n})();\n"
  );
  mustGit(tmpRepo, ['add', 'chrome-extension/page-bridge.js']);
  const cBridge = git(tmpRepo, ['commit', '-m', 'Leak window.__P3H__']);
  assert.notEqual(cBridge.status, 0, 'page-bridge.js window.__P3H__ assignment must be rejected');
  assert.match(cBridge.combined, /zero-global/);
  mustGit(tmpRepo, ['checkout', 'HEAD', '--', 'chrome-extension/page-bridge.js']);
  console.log('PASS 11: page-bridge.js window.__P3H__ assignment blocked');

  // 12. Docs-only commit skips verify_v2.mjs and passes fast
  writeRel(tmpRepo, 'README.md', '# Temp Fixture Updated\n');
  mustGit(tmpRepo, ['add', 'README.md']);
  const cDocs = git(tmpRepo, ['commit', '-m', 'Docs only']);
  assert.equal(cDocs.status, 0, `docs-only commit should pass:\n${cDocs.combined}`);
  assert.match(cDocs.combined, /SKIP Stage 6: verify_v2\.mjs \(no chrome-extension\/ changes\)/);
  console.log('PASS 12: docs-only commit skips verify_v2.mjs');

  // 13. Isolated checkout-index snapshot test: valid staged file passes even with broken unstaged working tree
  writeRel(tmpRepo, 'chrome-extension/shared.js', "console.log('[P3H] staged clean');\n");
  mustGit(tmpRepo, ['add', 'chrome-extension/shared.js']);
  writeRel(tmpRepo, 'chrome-extension/shared.js', "const x = 'BROKEN_IN_WORKTREE';\n");
  const cIso = git(tmpRepo, ['commit', '-m', 'Staged clean despite dirty worktree']);
  assert.equal(cIso.status, 0, `isolated index snapshot should pass:\n${cIso.combined}`);
  assert.match(cIso.combined, /PASS Stage 6: verify_v2\.mjs \(isolated index snapshot\)/);
  mustGit(tmpRepo, ['checkout', 'HEAD', '--', 'chrome-extension/shared.js']);
  console.log('PASS 13: isolated index snapshot runs verify_v2.mjs against staged content');

  console.log('ALL_PRE_COMMIT_TESTS_PASSED');
} finally {
  fs.rmSync(tmpRepo, { recursive: true, force: true });
}
