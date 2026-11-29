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
