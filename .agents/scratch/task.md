# Task Checkpoint: Instant RE Heading Switches & Sync Page Patch

- [x] Step 0: Updated `AGENTS.md` to allowlist `p3h:re:refreshed`.
- [x] Step 1: Updated `implementation_plan.md` with all 10 review fixes.
- [x] Step 2: Independent `RED` tests authored & confirmed failing in `chrome-extension/tests/verify_v2.mjs` (`18.A`–`18.D`, `MiniElement` mutators).
- [x] Step 3: Implemented `chrome-extension/page-bridge.js` and `chrome-extension/re-batch.js`.
- [x] Step 4: Verified `node chrome-extension/tests/verify_v2.mjs` passes (`ALL_P3H_V2_UNIT_TESTS_PASSED`).
- [x] Step 5: Code review fixes (`18.F` RED tests, `page-bridge.js` settle/disarm, `re-batch.js` switch lifecycle, dirty tracking, session restore, `headOrderNo`, optimistic-window guards).
- [x] Step 6: Verify `verify_v2.mjs` GREEN + live browser fixture verification.
  - `node -c` on `page-bridge.js` & `re-batch.js` and `node chrome-extension/tests/verify_v2.mjs` (`ALL_P3H_V2_UNIT_TESTS_PASSED`, including `18.F`) passed.
  - Read-only live browser verification completed on `price3.kerala.gov.in` (`getworkfiledetails.pro`) across 4 heading switches (`1 -> 2 -> E1 -> 4 -> 1`) + close with 0 JS exceptions and 0 row/total mismatches (noted portal `HTTP 500` on `embookAE_pending_head.pro` for Extra Item Heading `E1`).
- [x] Step 7: Added `18.G` (`RED` -> `GREEN`) graceful degradation for non-auth helper sub-fetch errors (`embookAE_pending_head.pro` HTTP 500), skipped DPR specs lookup on Extra Item Headings (`isExtraHeadingContext`), decoupled `mbookPendingBySpecId` from `hasMbookSource`, and verified `ALL_P3H_V2_UNIT_TESTS_PASSED`.

# Task Checkpoint: RE Helper Persistent LRU Cache (v2.5.0)

- [x] Batch 1: Added `re_helper_cache` IndexedDB object store (`DB_VERSION = 5`), `serializeReHelperBundle` / `deserializeReHelperBundle`, `putReHelperBundle` (5-project LRU eviction), `getReHelperBundles`, `getAllReHelperBundles`, `clearReHelperCache`, updated `clearWorks('all')` in `chrome-extension/db.js`, and added RPC handlers in `chrome-extension/background.js`.
- [x] Batch 2: Wired `re-batch.js` write-through (fetch, e-MBook sync, TBE update), startup hydration (`hydrateReHelperCacheFromDb` / `ensureReCacheHydrated`), LRU touch on cache hit, `"Cached <age>"` staleness indicator, and `overlay.js` Clear Data cleanup.
- [x] Batch 3: Added Section 19 tests in `chrome-extension/tests/verify_v2.mjs` and updated `README.md` (`DB_VERSION = 5`, `re_helper_cache`).

# Task Checkpoint: RE Helper Background Revalidation (Stale-While-Revalidate)

- [x] Step 1: Added `sessionFreshDprEstIds` / `sessionFreshActivityIds` tracking and `forceRefresh` + `reuseSessionSharedCaches` support in `chrome-extension/re-batch.js`.
- [x] Step 2: Added and exported `diffReHelperRowModels`, `isReRowPendingUiUpdate`, and `planReBackgroundPatch`.
- [x] Step 3: Switched `renderInlineReHelpers` signature to content-diffed chip HTML so unchanged inline chips are not rewritten on background refresh.
- [x] Step 4: Wired surgical DOM patching (`patchSingleModalRowFromModel`, `applyBackgroundRevalidatedBundleToModal`, `flushDeferredRevalForSpec`) and priority background revalidation in `scheduleBackgroundHeadingPreSync`.
- [x] Step 5: Verified `node -c chrome-extension/re-batch.js` and `node chrome-extension/tests/verify_v2.mjs` pass (`ALL_P3H_V2_UNIT_TESTS_PASSED`, Sections 1–20).


# Task Checkpoint: Codebase-Wide Optimization (v2.5.0)

- [x] Batch 0: Artifacts, `vm.Script` cache & `__testConfig` timer overrides (`verify_v2.mjs` 4592ms -> 2076ms, `ALL_P3H_V2_UNIT_TESTS_PASSED`)
- [x] Batch 1A/1B: Extracted `shared.js`, `work-analyzer.js`, `db-client.js`; split `background.js` (`importScripts('shared.js', 'work-analyzer.js', 'db.js')`), `extractor.js`, `db.js`; added Batch 1 RED tests in `verify_v2.mjs`
- [x] Batch 1C: Updated `manifest.json` (`web_accessible_resources` + split `content_scripts`), wired `overlay.js` lazy `import()` for `register.js` & `re-batch.js`, deduped `shared.js` (`CS eager`: 940KB -> 346KB, `SW`: 245KB -> 142KB; `ALL_P3H_V2_UNIT_TESTS_PASSED`)
- [x] Batch 2: IndexedDB & `re_helper_cache` LRU optimizations (`db.js`: indexed `getWorksByScope`, settings-backed `reHelperLruMeta` LRU, targeted deletes, skipped re-analysis, `readonly`/`readwrite` reconcile; Section 21 tests GREEN)
- [x] Batch 3: `extractor.js` `parsedCache` + cached regexes, `page-bridge.js` guarded binding, cached `dt:getAllRows` & observer-assisted heading settle (Section 22 tests GREEN)
- [x] Batch 4A: `overlay.js` cached `allTableRowsMeta`, single-pass toolbar counts, indexed batch badge patching, coalesced scroll, delegated drawer events (`23.1` GREEN)
- [x] Batch 4B: `register.js` precomputed row indexes, shared `REG_COLLATOR`, delegated table/pagination events, surgical select-all/expand toggles, `150ms` report title debounce, direct print DOM mount & reconciled `23.1`/`23.2` GREEN (`ALL_P3H_V2_UNIT_TESTS_PASSED`)
- [x] Batch 5: `re-batch.js` hoisted helpers, `rowDomBySpecId`, `120ms` search debounce, single-row TBE patch + `300ms` coalesced IDB persistence, allocation-free observer, `--p3h-progress` + `overlay.css` containment/`content-visibility: auto`/`@media print`/compositor animations (Sections `24.1`–`24.3` GREEN, `ALL_P3H_V2_UNIT_TESTS_PASSED`)
- [x] Batch 6: Modularized `verify_v2.mjs` (`tests/helpers/`, `tests/suites/01..05`), fixed 7s `ovPendingTimers` test leak (`9466ms` -> `3009ms`), updated `README.md` architecture notes, verified all 18 files (`SYNTAX_OK=18`, `ALL_P3H_V2_UNIT_TESTS_PASSED`), and wrote `walkthrough.md`

# Task Checkpoint: RE Helper Cold-Cache Load Optimization (/plan)

- [x] Inspected `re-batch.js`, `extractor.js`, `page-bridge.js`, `db.js`, and `overlay.js`.
- [x] `research` subagent verified token rotation (`GTOKEN` + `resolveWaveWinningToken`), server session mutations across RE/DPR/MBook endpoints, priming dependency (`approvedEstimationView.pro` -> `showApprovedHeadingList.pro`), and background prefetch guard gaps.
- [x] Live portal concurrent wave test data analyzed (`a1a64577` step 46 / steps 49–52): concurrent 4-endpoint wave returned HTTP 200 with identical `encodedBodySize` (`497131`, `319347`, `15898`, `3827`), `re_deviation_statement.pro` takes ~10–20s vs ~50–170ms for `embookAE_pending_head` / `mbook_pending_ae` / `showApprovedHeadingList`, and `restoreReSession` takes ~11.1s (`revised_estimation.pro` 5.6s + `change_re_heading.pro` 5.5s).
- [x] Created updated [implementation_plan.md](file:///C:/Users/Syamkumar/.gemini/antigravity/brain/4a41c581-3970-4222-bdd4-63861a17b90a/implementation_plan.md) with two-wave progressive fetch, non-blocking session restore, guarded pre-modal auto-prefetch, batch-level pre-sync restore, and targeted IDB hydration.
- [x] Authored and verified deterministic `RED` tests `25.A`–`25.F` across `03-re-helper-core.mjs`, `04-re-modal-harness.mjs`, and `05-cache-swr-perf.mjs`.
- [x] Implemented Batch 1 (`page-bridge.js` `jqActive`, two-wave progressive `fetchReHeadingHelperData`, non-blocking `restoreReSession` modal guardrails); `25.A`–`25.C` GREEN.
- [x] Implemented Batch 2 (fast batch-level pre-sync restore, outward adjacency, `300ms`/`80ms` timers, coalesced persist, guarded pre-modal idle auto-prefetch with `AbortController`); suites 01–04 (`25.A`–`25.E`) GREEN.
- [x] Implemented Batch 3 (active-project-first IDB hydration, `resolveReWorkContext` `preExtracted` + sidebar memoization, deferred host inline chips); `25.F` & `ALL_P3H_V2_UNIT_TESTS_PASSED` GREEN.
- [x] Ran code diff audit (`ee252488`), authored deterministic `RED` test `25.G`, fixed Wave 2 `activeLoadPromise` / `activeLoadAbortCtrl` / `pbar` 100% completion in `re-batch.js`, and verified `node -c` + `node chrome-extension/tests/verify_v2.mjs` (`ALL_P3H_V2_UNIT_TESTS_PASSED`).
- [x] Ran read-only live browser check (`d999d10a` on `price3.kerala.gov.in`): cached RE modal opened 123 rows in `73.4 ms` with 0 console JS errors; server session expired (`302 -> resetSession.htm`), so live uncached Wave 1/Wave 2 reload remains to be observed once logged back in.
- [x] Code review & regression fixes (`25.H` RED -> GREEN):
  - `extractor.js`: added `retryable` flag in `postBatchWave` so Extra Heading `embookAE_pending_head.pro` HTTP 500 does not retry.
  - `re-batch.js`: set `validatePortalHtml: false` on Wave 1 specs (preserving DPR priming and empty 200 responses), added `concurrentDeviation` single-wave mode for background pre-sync, awaited `devReqPromise` on `onPartialBundle` abort, wired `bgSyncAbortCtrl` into `pauseAndAwaitBackgroundSync` & `closeModalHook`, split `idlePrefetchRestorePromise` + `idlePrefetchOnPartial` so modal attach/switch/mutation/close coordinate cleanly without blocking on `restoreReSession`, passed `workCtx.reEstId` to `ensureReCacheHydrated` + refreshed `re:getContext`, honored `skipActiveRestoreHeading` in `ensureServerHeadingRestoredToLive` (resetting before `re:switchHeading` so failed-switch restores still run), and finished Batch 3 `preExtracted` / `syncInlineReHelpersForBundle` cleanups.
  - Verified `node -c chrome-extension/extractor.js && node -c chrome-extension/re-batch.js` and `node chrome-extension/tests/verify_v2.mjs` (`ALL_P3H_V2_UNIT_TESTS_PASSED`).


# Task Checkpoint: Optimization Plan Execution (KISS / YAGNI / SSOT / DRY)
- [x] Batch 1: Shared SSOT selectors (`shared.js`), selective lazy loading & single observer (`overlay.js`), shared selector/utils (`re-batch.js`)
- [x] Batch 2: Cross-module TBE cache SSOT + `openStandaloneTbeSplitModal` (`re-batch.js`), CSS deduplication (`overlay.css`)
- [x] Batch 3: Slim & harden `embook-re-tbe.js` (delegated helpers, shared modal, cache poison fix, skeleton bar)
- [x] Batch 4: Shared VM sandbox (`dom-shim.mjs`), deterministic `RED->GREEN` regression tests (`06-embook-re-tbe.mjs`, `02-db-bridge-overlay.mjs`)


# Task Checkpoint: e-MBook Entry Enhancements & Fixes (/plan approved)
- [x] Step 0: Live read-only check (`getheadform()`, `mbook_view.pro`, `#specform`)
- [x] Step 1A: Update `shared.js`, `manifest.json`, `overlay.js`
- [x] Step 1B: Update `page-bridge.js` (`emb:refreshEntry`) & `re-batch.js` (`parseApprovedDprSpecsHtml` rate+heading support)
- [x] Step 2: Update `embook-re-tbe.js` (Issues #1, #2, #4 + work-scoped cache pruning + exports for extra items)
- [x] Step 3: Create `embook-extra-items.js` & update `overlay.css` (Issue #3)
- [x] Step 4: Add regression tests in `06-embook-re-tbe.mjs`, fix `02-db-bridge-overlay.mjs` & `dom-shim.mjs`, and verify `node -c` + `verify_v2.mjs` (`ALL_P3H_V2_UNIT_TESTS_PASSED`)


# Task Checkpoint: Batch 4 & Batch 5 (Overlay Optimization & Verification)
- [x] Batch 4 (`chrome-extension/overlay.js`): Synced `P3H_UI_INTERNAL_SELECTOR` fallback with `shared.js`, added `state.dtFilterActive` tracking/reset and conditional `draw` in `applyActiveFilterToTable`, and skipped redundant `attachToWorksTableIfPresent` timer scheduling in `MutationObserver` for workspace-scoped mutations (`#pt-specifications, #pt-slide-left, #pt-slide-right`) when `!state.currentTable`.
- [x] Batch 4 (`chrome-extension/re-batch.js`): Verified `canRunIdleAutoPrefetch` already gates on `Number(bridgeCtx.jqActive) > 0` (`re-batch.js:5953-5969`), covered by `25.B`/`25.E` tests.
- [x] Batch 5: Verified `node -c` on `embook-re-tbe.js`, `overlay.js`, `re-batch.js` and `node chrome-extension/tests/verify_v2.mjs` (`ALL_P3H_V2_UNIT_TESTS_PASSED`, exit `0`).

# Task Checkpoint: Catalog Timeout Fix & Cross-Work Caching (Chapter 90 & All Chapters + OD SWR)

- [x] Batch 1 (`chrome-extension/extractor.js`): Added optional `opts.timeoutMs` and `opts.retries` to `executeSinglePost` and `postForm(endpoint, params, isAjax, callerSignal, opts)` (default 30s + 1 retry preserved; `wrapped.timeoutMs` attached on `TIMEOUT`). `node -c` passed.
- [x] Batch 2 (`chrome-extension/db.js`, `chrome-extension/background.js`, `chrome-extension/db-client.js`): Bumped `DB_VERSION = 6`, added `STORE_CATALOG_CACHE = 'catalog_cache'` (`MAX_CATALOG_CACHE_ENTRIES = 50`, `catalogCacheLruMeta` LRU in `STORE_SETTINGS`), `getCatalogCache`/`putCatalogCache`/`deleteCatalogCache`/`clearCatalogCache` excluded from `exportDatabasePayload`, cleared on `clearWorks('all')`, and allowlisted in `background.js` + `db-client.js` (with graceful catch fallback in `db-client.js`). `node -c` passed.
- [x] Batch 3 (`chrome-extension/embook-re-tbe.js`): Added `options.onHeadingHtml(chHtml, { headId, headOrder })` callback after `change_re_heading.pro` in `withReSessionFromEmbook`. `node -c` passed.
- [x] Batch 4 (`chrome-extension/embook-extra-items.js`, `chrome-extension/overlay.css`): Option A1 parser shape, `parseHeadingExistingSpecCodes`, lazy `_s` search index, cross-work DSR cache (`dsr:${bookcode}|${chaptercode}`, 30d TTL), OD SWR (`od:all`, 3d TTL / 10m session-fresh), 50-row DSR windowing, `O(1)` Maps & in-place cart sync, `catalogLoading` + `AbortController` + 180s timeout / 0 retries + 1s timer + Cancel/Retry/Refresh UI + CSS. `node -c` passed.
- [x] Batch 5 (`chrome-extension/tests/suites/05-cache-swr-perf.mjs`, `chrome-extension/tests/suites/06-embook-re-tbe.mjs`): Updated `DB_VERSION` 5->6, added `catalog_cache` LRU/export tests (`19.6`), and added Extra Items catalog timeout/no-retry/cross-work cache/OD SWR/50-row windowing/cancel regression tests (`16.A`–`16.F`); verified `node -c` on all 6 JS files and `node chrome-extension/tests/verify_v2.mjs` (`ALL_P3H_V2_UNIT_TESTS_PASSED`).
