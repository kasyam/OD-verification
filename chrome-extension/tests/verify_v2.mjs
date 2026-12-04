/**
 * Unit tests for PRICE 3.0 Helper Chrome Extension (v2.5.0)
 * Zero external dependencies — runs under Node.js 24+.
 */
import assert from 'node:assert/strict';
import {
  extDir,
  fs,
  path,
  readExtSourceCached,
  require,
  runExtScriptInContext,
  vm,
} from './helpers/vm-runner.mjs';
import {
  MiniElement,
  buildRePageHtml,
  createMockIndexedDb,
  createReModalHarness,
  loadExtensionModules,
  parseMiniHtml,
  parseRichHtml,
} from './helpers/dom-shim.mjs';

import * as suite01 from './suites/01-analyzer-parsers.mjs';
import * as suite02 from './suites/02-db-bridge-overlay.mjs';
import * as suite03 from './suites/03-re-helper-core.mjs';
import * as suite04 from './suites/04-re-modal-harness.mjs';
import * as suite05 from './suites/05-cache-swr-perf.mjs';
import * as suite06 from './suites/06-embook-re-tbe.mjs';
import * as suite07 from './suites/07-re-remarks.mjs';
import * as suite08 from './suites/08-embook-prev-measurements.mjs';

const profileMode = process.env.P3H_PROFILE_TESTS === '1';
const totalStart = performance.now();

const loadStart = performance.now();
const modules = loadExtensionModules();
if (profileMode) {
  console.log(`[PROFILE] loadExtensionModules: ${(performance.now() - loadStart).toFixed(1)}ms`);
}

const ctx = {
  assert,
  fs,
  path,
  vm,
  extDir,
  readExtSourceCached,
  runExtScriptInContext,
  require,
  MiniElement,
  parseMiniHtml,
  parseRichHtml,
  createMockIndexedDb,
  buildRePageHtml,
  createReModalHarness,
  ...modules,
};

const suites = [
  ['01-analyzer-parsers', suite01],
  ['02-db-bridge-overlay', suite02],
  ['03-re-helper-core', suite03],
  ['04-re-modal-harness', suite04],
  ['05-cache-swr-perf', suite05],
  ['06-embook-re-tbe', suite06],
  ['07-re-remarks', suite07],
  ['08-embook-prev-measurements', suite08],
];

for (const [name, suite] of suites) {
  const t0 = performance.now();
  await suite.run(ctx);
  if (profileMode) {
    console.log(`[PROFILE] ${name}: ${(performance.now() - t0).toFixed(1)}ms`);
  }
}

if (profileMode) {
  console.log(`[PROFILE] TOTAL: ${(performance.now() - totalStart).toFixed(1)}ms`);
}

console.log('ALL_P3H_V2_UNIT_TESTS_PASSED');
