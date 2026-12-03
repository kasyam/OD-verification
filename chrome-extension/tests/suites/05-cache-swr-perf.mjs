export async function run(ctx) {
  const {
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
    shared,
    db,
    workAnalyzer,
    extractor,
    register,
    reBatch,
    overlay,
  } = ctx;

  // ---------------------------------------------------------------------------
  // 19. RE Helper Persistent LRU Cache (db.js, background.js, re-batch.js)
  // ---------------------------------------------------------------------------
  {
    const fs = require('node:fs');
    const path = require('node:path');
    const vm = require('node:vm');
    const { fileURLToPath } = require('node:url');

    // 19.1 serializeBundle / deserializeBundle round-trip & null mbookTotalsBySpecId preservation
    {
      const origBundle = {
        cacheKey: '5001|901',
        fetchedAt: 1732800000000,
        hydratedFromDb: true,
        context: { reEstId: '5001', headId: '901', activityId: 'ACT1', dprEstId: 'DPR1' },
        hasDevSource: true,
        hasMbookSource: true,
        devBySpecId: new Map([['101', { headspecid: '101', dprQty: 10, reTbeQty: 2 }]]),
        devBySlAndCode: new Map([['1|90.1', { headspecid: '101', dprQty: 10 }]]),
        pageTotals: { ok: true, specHeadIds: ['901'], grandReTotal: 5000 },
        dprTotals: { ok: true, grandDprTotal: 4500 },
        dprQtyBySpecId: new Map([['101', 10]]),
        mbookTotalsBySpecId: new Map([['101', 8]]),
        mbookPendingBySpecId: new Map([['101', { pendingQty: 1.5, entryCount: 1 }]]),
        mbookPendingEntriesBySpecId: new Map([['101', [{ entryHeadId: 'E1', qty: 1.5 }]]]),
        specSnapshot: {
          headId: '901',
          headingName: 'Main Heading',
          isExtraHead: false,
          items: [{ headspecid: '101', slNo: '1', qty: 10 }],
          pageTotals: { ok: true, specHeadIds: ['901'] },
          cachedAt: 1732800000100,
        },
        warnings: ['sample warning'],
      };

      const jsonRoundTrip = JSON.parse(JSON.stringify(reBatch.serializeBundle(origBundle)));
      assert.equal('hydratedFromDb' in jsonRoundTrip, false);
      assert.equal(Array.isArray(jsonRoundTrip.devBySpecId), true);
      assert.equal(Array.isArray(jsonRoundTrip.mbookPendingEntriesBySpecId), true);

      const restored = reBatch.deserializeBundle(jsonRoundTrip);
      assert.equal(restored.devBySpecId instanceof Map, true);
      assert.equal(restored.devBySlAndCode instanceof Map, true);
      assert.equal(restored.dprQtyBySpecId instanceof Map, true);
      assert.equal(restored.mbookTotalsBySpecId instanceof Map, true);
      assert.equal(restored.mbookPendingBySpecId instanceof Map, true);
      assert.equal(restored.mbookPendingEntriesBySpecId instanceof Map, true);
      assert.deepEqual(restored.devBySpecId.get('101'), { headspecid: '101', dprQty: 10, reTbeQty: 2 });
      assert.equal(restored.mbookTotalsBySpecId.get('101'), 8);
      assert.deepEqual(restored.mbookPendingEntriesBySpecId.get('101'), [{ entryHeadId: 'E1', qty: 1.5 }]);

      // Null mbookTotalsBySpecId (e.g., Extra Item Heading where e-MBook totals failed) must stay null
      const extraSerialized = JSON.parse(
        JSON.stringify(
          reBatch.serializeBundle({
            ...origBundle,
            cacheKey: '5001|902',
            hasMbookSource: false,
            mbookTotalsBySpecId: null,
          })
        )
      );
      const extraRestored = reBatch.deserializeBundle(extraSerialized);
      assert.equal(extraRestored.mbookTotalsBySpecId, null);
    }

    // 19.2 formatCachedAgeLabel formatting
    {
      const now = 1732800000000;
      assert.equal(reBatch.formatCachedAgeLabel(now - 20 * 1000, now), 'just now');
      assert.equal(reBatch.formatCachedAgeLabel(now - 15 * 60 * 1000, now), '15m ago');
      assert.equal(reBatch.formatCachedAgeLabel(now - 3 * 3600 * 1000, now), '3h ago');
      assert.equal(reBatch.formatCachedAgeLabel(now - 2 * 86400 * 1000, now), '2d ago');
    }

    // 19.3 IndexedDB v5 upgrade + LRU eviction + RPC handlers + clearReHelperCache + clearWorks('all')
    {
      const storesMeta = new Map();
      const storesData = new Map();
      const createMockIdbV5 = () => {
        const mkReq = (fn) => {
          const req = { result: undefined, error: null, onsuccess: null, onerror: null };
          queueMicrotask(() => {
            try {
              req.result = fn();
              if (typeof req.onsuccess === 'function') req.onsuccess({ target: req });
            } catch (err) {
              req.error = err;
              if (typeof req.onerror === 'function') req.onerror({ target: req });
            }
          });
          return req;
        };
        return {
          open: (_name, version) => {
            const req = {
              result: null,
              error: null,
              onupgradeneeded: null,
              onblocked: null,
              onsuccess: null,
              onerror: null,
            };
            const dbConn = {
              objectStoreNames: { contains: (s) => storesData.has(s) },
              createObjectStore: (s, opts) => {
                storesMeta.set(s, { keyPath: opts.keyPath, indexes: new Set() });
                storesData.set(s, new Map());
                return {
                  indexNames: { contains: (idx) => storesMeta.get(s).indexes.has(idx) },
                  createIndex: (idx) => storesMeta.get(s).indexes.add(idx),
                  deleteIndex: (idx) => storesMeta.get(s).indexes.delete(idx),
                };
              },
              onversionchange: null,
              onclose: null,
              close: () => {},
              transaction: (storeNames) => {
                const names = Array.isArray(storeNames) ? storeNames : [storeNames];
                const tx = { oncomplete: null, onerror: null, onabort: null };
                let pending = 0;
                let committed = false;
                let commitTimer = null;
                const checkCommit = () => {
                  if (committed || pending > 0) return;
                  if (commitTimer) clearTimeout(commitTimer);
                  commitTimer = setTimeout(() => {
                    commitTimer = null;
                    if (!committed && pending === 0) {
                      committed = true;
                      if (typeof tx.oncomplete === 'function') tx.oncomplete();
                    }
                  }, 0);
                };
                const runTxReq = (fn) => {
                  pending++;
                  const r = { result: undefined, error: null, onsuccess: null, onerror: null };
                  queueMicrotask(() => {
                    try {
                      r.result = fn();
                      pending--;
                      if (typeof r.onsuccess === 'function') r.onsuccess({ target: r });
                    } catch (err) {
                      r.error = err;
                      pending--;
                      if (typeof r.onerror === 'function') r.onerror({ target: r });
                    }
                    checkCommit();
                  });
                  return r;
                };
                tx.objectStore = (name) => {
                  if (!storesData.has(name) || !names.includes(name)) {
                    throw new Error('Unknown store: ' + name);
                  }
                  const map = storesData.get(name);
                  const keyPath = storesMeta.get(name).keyPath;
                  const makeCursorReq = (entries, isKeyOnly) => {
                    let idx = 0;
                    pending++;
                    const r = { result: null, error: null, onsuccess: null, onerror: null };
                    const step = () => {
                      queueMicrotask(() => {
                        try {
                          if (idx < entries.length) {
                            const [pk, val] = entries[idx++];
                            r.result = isKeyOnly
                              ? {
                                  key: val.key,
                                  primaryKey: pk,
                                  continue: () => {
                                    pending++;
                                    step();
                                  },
                                }
                              : {
                                  key: pk,
                                  primaryKey: pk,
                                  value: val,
                                  continue: () => {
                                    pending++;
                                    step();
                                  },
                                };
                          } else {
                            r.result = null;
                          }
                          pending--;
                          if (typeof r.onsuccess === 'function') r.onsuccess({ target: r });
                        } catch (err) {
                          r.error = err;
                          pending--;
                          if (typeof r.onerror === 'function') r.onerror({ target: r });
                        }
                        checkCommit();
                      });
                    };
                    step();
                    return r;
                  };
                  return {
                    indexNames: { contains: (idx) => storesMeta.get(name).indexes.has(idx) },
                    createIndex: (idx) => storesMeta.get(name).indexes.add(idx),
                    deleteIndex: (idx) => storesMeta.get(name).indexes.delete(idx),
                    get: (k) => runTxReq(() => map.get(String(k))),
                    put: (val) =>
                      runTxReq(() => {
                        map.set(String(val[keyPath]), val);
                        return val[keyPath];
                      }),
                    delete: (k) => runTxReq(() => map.delete(String(k))),
                    clear: () => runTxReq(() => map.clear()),
                    getAll: () => runTxReq(() => Array.from(map.values())),
                    openCursor: () => makeCursorReq(Array.from(map.entries()), false),
                    count: () => runTxReq(() => map.size),
                    index: (idxName) => ({
                      count: (val) => runTxReq(() => Array.from(map.values()).filter((r) => r[idxName] === val).length),
                      getAll: (val) => runTxReq(() => Array.from(map.values()).filter((r) => r[idxName] === val)),
                      getAllKeys: (val) =>
                        runTxReq(() =>
                          Array.from(map.entries())
                            .filter(([, r]) => (val === undefined ? true : r[idxName] === val))
                            .map(([pk]) => pk)
                        ),
                      openKeyCursor: (val) =>
                        makeCursorReq(
                          Array.from(map.entries())
                            .filter(([, r]) => (val === undefined ? true : r[idxName] === val))
                            .map(([pk, r]) => [pk, { key: r[idxName] }]),
                          true
                        ),
                    }),
                  };
                };
                return tx;
              },
            };
            queueMicrotask(() => {
              req.result = dbConn;
              if (typeof req.onupgradeneeded === 'function' && version === 6 && !storesData.has('catalog_cache')) {
                const upgradeTx = { objectStore: (n) => dbConn.transaction([n]).objectStore(n) };
                req.transaction = upgradeTx;
                req.onupgradeneeded({ target: req, oldVersion: 0 });
              }
              if (typeof req.onsuccess === 'function') req.onsuccess({ target: req });
            });
            return req;
          },
        };
      };

      const extDir = ctx.extDir;
      let swListenerRe = null;
      const swSandboxRe = {
        console,
        URL,
        setTimeout,
        clearTimeout,
        indexedDB: createMockIdbV5(),
        chrome: {
          runtime: {
            id: 'ext-p3h-test-id',
            onMessage: { addListener: (fn) => { swListenerRe = fn; } },
          },
        },
      };
      swSandboxRe.self = swSandboxRe;
      swSandboxRe.globalThis = swSandboxRe;
      vm.createContext(swSandboxRe);
      swSandboxRe.importScripts = (...files) => {
        for (const f of files) {
          runExtScriptInContext(f, swSandboxRe);
        }
      };
      runExtScriptInContext('background.js', swSandboxRe);

      const callRpc = (method, args = []) =>
        new Promise((resolve) => {
          swListenerRe(
            { type: 'P3H_DB_RPC', method, args },
            { id: 'ext-p3h-test-id', url: 'https://price3.kerala.gov.in/price3_pwd/index.pro' },
            resolve
          );
        });

      const initResp = await callRpc('init');
      assert.equal(initResp.ok, true);
      assert.equal(storesData.has('re_helper_cache'), true);
      assert.equal(storesData.has('catalog_cache'), true);
      assert.equal(db.DB_VERSION, 6);
      assert.equal(db.STORE_RE_CACHE, 're_helper_cache');
      assert.equal(db.MAX_RE_CACHE_PROJECTS, 5);
      assert.equal(db.STORE_CATALOG_CACHE, 'catalog_cache');
      assert.equal(db.MAX_CATALOG_CACHE_ENTRIES, 50);

      const makeTestSerialized = (reEstId, headId, actId, fetchedAt) =>
        JSON.parse(
          JSON.stringify(
            reBatch.serializeBundle({
              cacheKey: `${reEstId}|${headId}`,
              fetchedAt,
              context: { reEstId, headId, activityId: actId, dprEstId: `DPR_${reEstId}` },
              hasDevSource: true,
              hasMbookSource: true,
              devBySpecId: new Map([[`S_${headId}`, { headspecid: `S_${headId}`, dprQty: 5, reTbeQty: 1 }]]),
              devBySlAndCode: new Map(),
              pageTotals: { ok: true, specHeadIds: [headId], grandReTotal: 100 },
              dprTotals: { ok: true, grandDprTotal: 90 },
              dprQtyBySpecId: new Map([[`S_${headId}`, 5]]),
              mbookTotalsBySpecId: new Map([[`S_${headId}`, 4]]),
              mbookPendingBySpecId: new Map([[`S_${headId}`, { pendingQty: 1, entryCount: 1 }]]),
              mbookPendingEntriesBySpecId: new Map([[`S_${headId}`, [{ entryHeadId: `E_${headId}`, qty: 1 }]]]),
              specSnapshot: {
                headId,
                headingName: `Heading ${headId}`,
                isExtraHead: false,
                items: [{ headspecid: `S_${headId}`, slNo: '1', qty: 5 }],
                pageTotals: { ok: true, specHeadIds: [headId] },
                cachedAt: fetchedAt,
              },
              warnings: [],
            })
          )
        );

      // Insert 5 projects (P1..P5, with P1 having 2 headings); sleep 2ms between puts so timestamps strictly increase
      const tick = () => new Promise((r) => setTimeout(r, 3));
      await callRpc('putReHelperBundle', [makeTestSerialized('P1', 'H1', 'A1', 1000)]);
      await tick();
      await callRpc('putReHelperBundle', [makeTestSerialized('P1', 'H2', 'A1', 1010)]);
      await tick();
      await callRpc('putReHelperBundle', [makeTestSerialized('P2', 'H1', 'A2', 2000)]);
      await tick();
      await callRpc('putReHelperBundle', [makeTestSerialized('P3', 'H1', 'A3', 3000)]);
      await tick();
      await callRpc('putReHelperBundle', [makeTestSerialized('P4', 'H1', 'A4', 4000)]);
      await tick();
      await callRpc('putReHelperBundle', [makeTestSerialized('P5', 'H1', 'A5', 5000)]);
      await tick();

      // Touch P1 via getReHelperBundles so P1 becomes most-recently-used and P2 becomes LRU
      const p1Fetch = await callRpc('getReHelperBundles', ['P1']);
      assert.equal(p1Fetch.ok, true);
      assert.equal(p1Fetch.result.length, 2);
      await tick();

      // Insert P6 -> should evict P2 (oldest untouched), keeping P1, P3, P4, P5, P6
      const p6Put = await callRpc('putReHelperBundle', [makeTestSerialized('P6', 'H1', 'A6', 6000)]);
      assert.equal(p6Put.ok, true);
      assert.deepEqual(Array.from(p6Put.result.evictedProjects), ['P2']);

      const allStoredResp = await callRpc('getAllReHelperBundles');
      assert.equal(allStoredResp.ok, true);
      const storedProjectIds = new Set(allStoredResp.result.map((r) => r.reEstId));
      assert.equal(storedProjectIds.has('P1'), true, '19.3 touched P1 should survive LRU eviction');
      assert.equal(storedProjectIds.has('P2'), false, '19.3 untouched P2 should be evicted');
      assert.equal(storedProjectIds.has('P6'), true, '19.3 newest P6 should be stored');
      assert.equal(allStoredResp.result.filter((r) => r.reEstId === 'P1').length, 2);

      // 19.4 Hydrate into fresh in-memory cache and verify Maps, snapshots, DPR totals, and activity pending Maps
      const freshCache = {
        byHeadingKey: new Map([
          ['P4|H1', { cacheKey: 'P4|H1', fetchedAt: 9999999999999, hydratedFromDb: false, devBySpecId: new Map() }],
        ]),
        specByHeadingKey: new Map(),
        pendingAeByActivityId: new Map(),
        pendingEntriesAeByActivityId: new Map(),
        dprTotalsByDprEstId: new Map(),
      };
      const hydRes = await reBatch.hydrateReHelperCacheFromDb({
        cache: freshCache,
        dbApi: {
          getAllReHelperBundles: async () => (await callRpc('getAllReHelperBundles')).result,
          getReHelperBundles: async (id) => (await callRpc('getReHelperBundles', [id])).result,
        },
      });
      assert.equal(hydRes.ok, true);
      assert.equal(hydRes.hydratedCount, 5);
      assert.equal(freshCache.byHeadingKey.get('P4|H1').hydratedFromDb, false, '19.4 fresher in-memory bundle preserved');
      assert.equal(freshCache.byHeadingKey.get('P1|H1').hydratedFromDb, true);
      assert.equal(freshCache.byHeadingKey.get('P1|H1').devBySpecId instanceof Map, true);
      assert.equal(freshCache.specByHeadingKey.get('P1|H2').headingName, 'Heading H2');
      assert.equal(freshCache.dprTotalsByDprEstId.get('DPR_P1').grandDprTotal, 90);
      // Activity A1 had H1 (1000) and H2 (1010) -> pendingAeByActivityId should pick newest (H2)
      assert.equal(freshCache.pendingAeByActivityId.get('A1').has('S_H2'), true);
      assert.deepEqual(freshCache.pendingEntriesAeByActivityId.get('A1').get('S_H2'), [
        { entryHeadId: 'E_H2', qty: 1 },
      ]);

      // 19.5 clearReHelperCache(reEstId) clears only target project, clearWorks('all') clears everything
      await callRpc('clearReHelperCache', ['P3']);
      const afterSingleClear = (await callRpc('getAllReHelperBundles')).result;
      assert.equal(afterSingleClear.some((r) => r.reEstId === 'P3'), false);
      assert.equal(afterSingleClear.some((r) => r.reEstId === 'P1'), true);

      await callRpc('clearWorks', ['all']);
      const afterClearAll = (await callRpc('getAllReHelperBundles')).result;
      assert.equal(afterClearAll.length, 0);

      // 19.6 IndexedDB v6 catalog_cache store: CRUD, LRU eviction, export exclusion, prefix clear & clearWorks('all')
      {
        const putRes = await callRpc('putCatalogCache', [
          {
            cacheKey: 'dsr:2|90',
            kind: 'dsr',
            bookcode: '2',
            chaptercode: '90',
            items: [{ specid: '90.10.1', specCode: '90.10.1', desc: 'Wiring', unit: 'pt', rate: 100 }],
            fetchedAt: 1700000000000,
          },
        ]);
        assert.equal(putRes.ok, true);
        assert.equal(putRes.result.ok, true);

        const getRes = await callRpc('getCatalogCache', ['dsr:2|90']);
        assert.equal(getRes.ok, true);
        assert.equal(getRes.result.cacheKey, 'dsr:2|90');
        assert.equal(getRes.result.items.length, 1);
        assert.equal(getRes.result.fetchedAt, 1700000000000);

        // LRU eviction when inserting beyond maxEntries=3
        await callRpc('clearCatalogCache');
        for (let i = 1; i <= 3; i++) {
          await callRpc('putCatalogCache', [
            { cacheKey: `dsr:1|${i}`, kind: 'dsr', items: [{ specid: `1.${i}` }], fetchedAt: 1000 * i },
            3,
          ]);
        }
        const evictPut = await callRpc('putCatalogCache', [
          { cacheKey: 'dsr:1|4', kind: 'dsr', items: [{ specid: '1.4' }], fetchedAt: 4000 },
          3,
        ]);
        assert.equal(evictPut.ok, true);
        assert.deepEqual(Array.from(evictPut.result.evictedKeys), ['dsr:1|1']);
        assert.equal((await callRpc('getCatalogCache', ['dsr:1|1'])).result, null);
        assert.equal((await callRpc('getCatalogCache', ['dsr:1|4'])).result.cacheKey, 'dsr:1|4');

        // exportDatabasePayload('all') must NOT include catalog_cache records
        const exportRes = await callRpc('exportDatabasePayload', ['all']);
        assert.equal(exportRes.ok, true);
        assert.equal('catalog_cache' in exportRes.result, false);
        assert.equal(
          exportRes.result.works.some((w) => String(w.cacheKey || '').startsWith('dsr:')),
          false
        );

        // clearCatalogCache('dsr:2|') clears matching prefix while leaving od:all intact
        await callRpc('putCatalogCache', [
          { cacheKey: 'dsr:2|90', kind: 'dsr', items: [{ specid: '90.1' }], fetchedAt: 5000 },
        ]);
        await callRpc('putCatalogCache', [
          { cacheKey: 'dsr:2|91', kind: 'dsr', items: [{ specid: '91.1' }], fetchedAt: 5001 },
        ]);
        await callRpc('putCatalogCache', [
          { cacheKey: 'od:all', kind: 'od', items: [{ code: 'OD1', ver: 'OD1' }], fetchedAt: 5002 },
        ]);
        await callRpc('clearCatalogCache', ['dsr:2|']);
        assert.equal((await callRpc('getCatalogCache', ['dsr:2|90'])).result, null);
        assert.equal((await callRpc('getCatalogCache', ['dsr:2|91'])).result, null);
        assert.equal((await callRpc('getCatalogCache', ['od:all'])).result.cacheKey, 'od:all');

        // deleteCatalogCache deletes single key
        await callRpc('putCatalogCache', [
          { cacheKey: 'dsr:3|1', kind: 'dsr', items: [{ specid: '3.1' }], fetchedAt: 5003 },
        ]);
        await callRpc('deleteCatalogCache', ['dsr:3|1']);
        assert.equal((await callRpc('getCatalogCache', ['dsr:3|1'])).result, null);
        assert.equal((await callRpc('getCatalogCache', ['od:all'])).result.cacheKey, 'od:all');

        // clearWorks('all') clears catalog_cache as well
        await callRpc('clearWorks', ['all']);
        assert.equal((await callRpc('getCatalogCache', ['od:all'])).result, null);
        assert.equal(storesData.get('catalog_cache').size, 0);
      }
    }
  }

  // 20. RE Helper Background Revalidation & Surgical Patching Tests
  {
    const makeModel = (overrides = {}) => ({
      headspecid: 's1',
      dprQty: 10,
      origAmount: 1000,
      reExecutedQty: 4,
      reTbeQty: 6,
      reTotalQty: 10,
      mbookAcceptedQty: 4,
      mbookPendingQty: 1,
      mbookPendingCount: 1,
      mbookTotalQty: 5,
      hasDevSource: true,
      hasMbookSource: true,
      isExtraItem: false,
      isDoubledTbe: false,
      hasPendingAe: true,
      hasUnsyncedMbook: false,
      isFullyExecutedInMbook: false,
      hasTbe: true,
      hasMbook: true,
      deviation: { kind: 'same', deltaQty: 0, pct: 0 },
      dprBalanceQty: 6,
      ...overrides,
    });

    // 20.1 diffReHelperRowModels
    {
      const base = makeModel();
      const sameDiff = reBatch.diffReHelperRowModels(base, makeModel());
      assert.equal(sameDiff.anyChanged, false);
      assert.equal(sameDiff.dprChanged, false);
      assert.equal(sameDiff.mbookChanged, false);
      assert.equal(sameDiff.execChanged, false);
      assert.equal(sameDiff.tbeChanged, false);
      assert.equal(sameDiff.tbeMetaChanged, false);
      assert.equal(sameDiff.balChanged, false);
      assert.equal(sameDiff.devChanged, false);

      // Float jitter < 0.0005 (QTY_EPS) should not trigger changes
      const epsDiff = reBatch.diffReHelperRowModels(
        base,
        makeModel({
          dprQty: 10.0002,
          mbookAcceptedQty: 4.0002,
          mbookPendingQty: 1.0002,
          reExecutedQty: 4.0002,
          reTbeQty: 6.0002,
          dprBalanceQty: 6.0002,
        })
      );
      assert.equal(epsDiff.anyChanged, false);

      // Individual field changes
      const dprDiff = reBatch.diffReHelperRowModels(base, makeModel({ dprQty: 12 }));
      assert.equal(dprDiff.anyChanged, true);
      assert.equal(dprDiff.dprChanged, true);
      assert.equal(dprDiff.execChanged, false);

      const mbAccDiff = reBatch.diffReHelperRowModels(base, makeModel({ mbookAcceptedQty: 6 }));
      assert.equal(mbAccDiff.anyChanged, true);
      assert.equal(mbAccDiff.mbookChanged, true);

      const mbPendDiff = reBatch.diffReHelperRowModels(base, makeModel({ mbookPendingQty: 2.5 }));
      assert.equal(mbPendDiff.anyChanged, true);
      assert.equal(mbPendDiff.mbookChanged, true);

      const pendAeDiff = reBatch.diffReHelperRowModels(base, makeModel({ hasPendingAe: false }));
      assert.equal(pendAeDiff.anyChanged, true);
      assert.equal(pendAeDiff.mbookChanged, true);

      const unsyncDiff = reBatch.diffReHelperRowModels(base, makeModel({ hasUnsyncedMbook: true }));
      assert.equal(unsyncDiff.anyChanged, true);
      assert.equal(unsyncDiff.mbookChanged, true);

      const execDiff = reBatch.diffReHelperRowModels(base, makeModel({ reExecutedQty: 5 }));
      assert.equal(execDiff.anyChanged, true);
      assert.equal(execDiff.execChanged, true);

      const tbeDiff = reBatch.diffReHelperRowModels(base, makeModel({ reTbeQty: 8 }));
      assert.equal(tbeDiff.anyChanged, true);
      assert.equal(tbeDiff.tbeChanged, true);

      const doubledDiff = reBatch.diffReHelperRowModels(base, makeModel({ isDoubledTbe: true }));
      assert.equal(doubledDiff.anyChanged, true);
      assert.equal(doubledDiff.tbeMetaChanged, true);

      const balDiff = reBatch.diffReHelperRowModels(base, makeModel({ dprBalanceQty: 3 }));
      assert.equal(balDiff.anyChanged, true);
      assert.equal(balDiff.balChanged, true);

      const devDiff = reBatch.diffReHelperRowModels(
        base,
        makeModel({ deviation: { kind: 'high', label: '+20.0%', deltaQty: 2 } })
      );
      assert.equal(devDiff.anyChanged, true);
      assert.equal(devDiff.devChanged, true);

      // Missing sides
      assert.equal(reBatch.diffReHelperRowModels(null, null).anyChanged, false);
      assert.equal(reBatch.diffReHelperRowModels(null, base).anyChanged, true);
      assert.equal(reBatch.diffReHelperRowModels(base, null).anyChanged, true);
    }

    // 20.2 isReRowPendingUiUpdate
    {
      const cleanRow = {
        isSaving: false,
        isFocused: false,
        isInvalid: false,
        inputValue: '10',
        committedTbeQty: 10,
        isSplitActive: false,
        hasUnsavedSplitDrafts: false,
        rowStatus: 'checked',
      };
      assert.equal(reBatch.isReRowPendingUiUpdate(cleanRow), false);

      assert.equal(reBatch.isReRowPendingUiUpdate({ ...cleanRow, isSaving: true }), true);
      assert.equal(reBatch.isReRowPendingUiUpdate({ ...cleanRow, isFocused: true }), true);
      assert.equal(reBatch.isReRowPendingUiUpdate({ ...cleanRow, isInvalid: true }), true);
      assert.equal(reBatch.isReRowPendingUiUpdate({ ...cleanRow, isSplitActive: true }), true);
      assert.equal(reBatch.isReRowPendingUiUpdate({ ...cleanRow, hasUnsavedSplitDrafts: true }), true);
      assert.equal(reBatch.isReRowPendingUiUpdate({ ...cleanRow, rowStatus: 'active' }), true);
      assert.equal(reBatch.isReRowPendingUiUpdate({ ...cleanRow, rowStatus: 'error' }), true);
      assert.equal(reBatch.isReRowPendingUiUpdate({ ...cleanRow, inputValue: '12.5' }), true);
      assert.equal(reBatch.isReRowPendingUiUpdate({ ...cleanRow, inputValue: '' }), true);
    }

    // 20.3 planReBackgroundPatch
    {
      const prevModelBySpecId = new Map([
        ['s1', makeModel({ headspecid: 's1', dprQty: 10, mbookAcceptedQty: 4 })],
        ['s2', makeModel({ headspecid: 's2', dprQty: 20, mbookAcceptedQty: 5 })],
        ['s3', makeModel({ headspecid: 's3', dprQty: 30, mbookAcceptedQty: 6 })],
      ]);
      const nextModelBySpecId = new Map([
        ['s1', makeModel({ headspecid: 's1', dprQty: 10, mbookAcceptedQty: 4 })],
        ['s2', makeModel({ headspecid: 's2', dprQty: 22, mbookAcceptedQty: 8 })],
        ['s3', makeModel({ headspecid: 's3', dprQty: 35, mbookAcceptedQty: 9 })],
      ]);
      const uiBySpecId = {
        s1: {
          isSaving: false,
          isFocused: false,
          isInvalid: false,
          inputValue: '6',
          committedTbeQty: 6,
          isSplitActive: false,
          hasUnsavedSplitDrafts: false,
          rowStatus: 'checked',
        },
        s2: {
          isSaving: false,
          isFocused: false,
          isInvalid: false,
          inputValue: '6',
          committedTbeQty: 6,
          isSplitActive: false,
          hasUnsavedSplitDrafts: false,
          rowStatus: 'checked',
        },
        s3: {
          isSaving: false,
          isFocused: true,
          isInvalid: false,
          inputValue: '7.5',
          committedTbeQty: 6,
          isSplitActive: false,
          hasUnsavedSplitDrafts: false,
          rowStatus: 'checked',
        },
      };
      const plan = reBatch.planReBackgroundPatch(
        [{ headspecid: 's1' }, { headspecid: 's2' }, { headspecid: 's3' }],
        prevModelBySpecId,
        nextModelBySpecId,
        (sid) => uiBySpecId[sid]
      );
      assert.deepEqual(plan.unchangedSpecIds, ['s1']);
      assert.deepEqual(plan.skippedPendingSpecIds, ['s3']);
      assert.equal(plan.patchedRows.length, 1);
      assert.equal(plan.patchedRows[0].headspecid, 's2');
      assert.equal(plan.patchedRows[0].diff.anyChanged, true);
      assert.equal(plan.patchedRows[0].diff.dprChanged, true);
      assert.equal(plan.patchedRows[0].diff.mbookChanged, true);
    }

    // 20.4 fetchReHeadingHelperData background revalidation
    {
      const make20Doc = () =>
        parseMiniHtml(`
          <div>
            <ul id="pt-side-menu-full">
              <li>
                <span>work</span>
                <ul>
                  <li>
                    <span>Electrical Work[PWD/BLDG/EST/93382/2021_17_1_1]</span>
                    <ul>
                      <li><a onclick="call_basicestimation('tok','8001')">DPR</a></li>
                      <li><a onclick="callembook('7001')">eMbook</a></li>
                      <li><a onclick="callre('6001')">Revised Estimate</a></li>
                    </ul>
                  </li>
                </ul>
              </li>
            </ul>
            <div id="pt-heading">
              <h6 class="heading">[ PWD/BLDG/EST/93382/2021_17_1_1/RE 1 ] Reval Work</h6>
            </div>
            <div id="pt-parent">
              <input type="hidden" id="estEditId" value="5001">
              <div class="pt-left-est">
                <div class="pt-number-scroll">
                  <a onclick="re_change_heading('1001')" class="active">
                    <input type="hidden" id="headorderNo1001" value="1">
                    <b class="num">1</b><span class="text">Heading One</span>
                  </a>
                  <a onclick="re_change_heading('1002')">
                    <input type="hidden" id="headorderNo1002" value="2">
                    <b class="num">2</b><span class="text">Heading Two</span>
                  </a>
                </div>
              </div>
              <div id="pt-slide-right">
                <ul id="tabs">
                  <li class="pt-tab-right"><a id="updateMeasurementsMbook" onclick="updateREMbookMeasurements('9001')">Sync</a></li>
                </ul>
              </div>
            </div>
          </div>
        `);

      const makeSpecHtml = (sid, sl, desc) => `
        <div>
          <table id="pt-specifications">
            <tbody>
              <tr id="td-${sid}" class="pt-sp-top specSelect specSelect${sid}">
                <td class="text-center" onclick="re_to_be_executed(${sid});">${sl}</td>
                <td colspan="2" onclick="re_to_be_executed(${sid});"><span class="sp-version">90.1</span></td>
                <td></td>
              </tr>
              <tr class="pt-sp-middle specSelect specSelect${sid}">
                <td rowspan="2"></td>
                <td colspan="3"><p class="sp-content">${desc}</p><div class="pt-wz"></div></td>
              </tr>
              <tr class="pt-sp-bottom specSelect specSelect${sid}">
                <td><span>10.0</span> <span>metre</span></td>
                <td><span>@ 100.00</span></td>
                <td><span class="amount-single">₹1000.00</span></td>
              </tr>
            </tbody>
          </table>
        </div>
      `;

      const dprListHtml = `
        <table id="pt-specifications2">
          <tbody>
            <tr class="pt-sp-top" id="tr-1001">
              <td>1</td><td>Heading One</td>
              <td>₹1000.00<input type="hidden" id="headtotal1" name="headtotal" class="headtotal" value="1000.00"></td>
              <td>₹1000.00</td>
            </tr>
          </tbody>
        </table>
      `;

      const cache = {
        byHeadingKey: new Map([
          [
            '9001|1001',
            {
              cacheKey: '9001|1001',
              fetchedAt: 1000,
              hydratedFromDb: true,
              context: { reEstId: '9001', headId: '1001', activityId: '7001', dprEstId: '8001' },
              devBySpecId: new Map(),
              devBySlAndCode: new Map(),
              mbookTotalsBySpecId: new Map(),
              mbookPendingBySpecId: new Map(),
            },
          ],
        ]),
        specByHeadingKey: new Map([
          [
            '9001|1001',
            {
              headId: '1001',
              headingName: 'Heading One',
              items: [{ headspecid: '501', slNo: '1', qty: 10 }],
              cachedAt: 1000,
            },
          ],
          [
            '9001|1002',
            {
              headId: '1002',
              headingName: 'Heading Two',
              items: [{ headspecid: '502', slNo: '1', qty: 20 }],
              cachedAt: 1000,
            },
          ],
        ]),
        pendingAeByActivityId: new Map([['7001', new Map([['501', { pendingQty: 1, entryCount: 1 }]])]]),
        pendingEntriesAeByActivityId: new Map([['7001', new Map()]]),
        dprTotalsByDprEstId: new Map([['8001', { ok: true, grandDprTotal: 500 }]]),
        sessionFreshDprEstIds: new Set(),
        sessionFreshActivityIds: new Set(),
      };

      const calls = [];
      const postForm = async (ep, params) => {
        calls.push({ ep, params });
        if (ep === 'change_re_heading.pro') {
          return params.estHeadid === '1002' ? makeSpecHtml('502', '1', 'Item H2') : makeSpecHtml('501', '1', 'Item H1');
        }
        if (ep === 're_deviation_statement.pro') return '<table id="pt-specifications"></table>';
        if (ep === 'showApprovedHeadingList.pro') return dprListHtml;
        if (ep === 'embookAE_pending_head.pro') return '<table id="pt-specifications"></table>';
        if (ep === 'mbook_pending_ae.pro') return '<table id="pt-specifications"></table>';
        if (ep === 'revised_estimation.pro') return '<input type="hidden" id="estEditId" value="5001">';
        return '<div>ok</div>';
      };

      const res1 = await reBatch.fetchReHeadingHelperData({
        doc: make20Doc(),
        bridgeCtx: { gestId: '9001', curHeadId: '1001', headOrderNo: '1', selTab: 'AH', selItem: '' },
        contextOverride: { headId: '1001', headOrderNo: '1', headingName: 'Heading One' },
        forceRefresh: true,
        prefetchSpecHtml: true,
        reuseSessionSharedCaches: true,
        cache,
        postForm,
      });
      assert.equal(res1.ok, true);
      assert.equal(res1.fromCache, false);
      assert.equal(res1.bundle.hydratedFromDb, false);
      const eps1 = calls.map((c) => c.ep);
      assert.equal(eps1.includes('change_re_heading.pro'), true);
      assert.equal(eps1.includes('re_deviation_statement.pro'), true);
      assert.equal(eps1.includes('showApprovedHeadingList.pro'), true);
      assert.equal(eps1.includes('embookAE_pending_head.pro'), true);
      assert.equal(eps1.includes('mbook_pending_ae.pro'), true);
      assert.equal(cache.sessionFreshDprEstIds.has('8001'), true);
      assert.equal(cache.sessionFreshActivityIds.has('7001'), true);

      // H2 with same dprEstId & activityId reuses sessionFresh* shared caches
      calls.length = 0;
      const res2 = await reBatch.fetchReHeadingHelperData({
        doc: make20Doc(),
        bridgeCtx: { gestId: '9001', curHeadId: '1001', headOrderNo: '1', selTab: 'AH', selItem: '' },
        contextOverride: { headId: '1002', headOrderNo: '2', headingName: 'Heading Two' },
        restoreCtx: { reEstId: '9001', headId: '1001', headOrderNo: '1', selTab: 'AH', selItem: '' },
        forceRefresh: true,
        prefetchSpecHtml: true,
        reuseSessionSharedCaches: true,
        cache,
        postForm,
      });
      assert.equal(res2.ok, true);
      assert.equal(res2.fromCache, false);
      const eps2 = calls.map((c) => c.ep);
      assert.equal(eps2.includes('change_re_heading.pro'), true);
      assert.equal(eps2.includes('re_deviation_statement.pro'), true);
      assert.equal(eps2.includes('embookAE_pending_head.pro'), true);
      assert.equal(eps2.includes('showApprovedHeadingList.pro'), false);
      assert.equal(eps2.includes('mbook_pending_ae.pro'), false);
    }

    // 20.5 renderInlineReHelpers content-diffed DOM stability
    {
      const doc = parseMiniHtml(`
        <div>
          <table id="pt-specifications">
            <tbody>
              <tr id="td-101" class="pt-sp-top specSelect specSelect101">
                <td class="text-center" onclick="re_to_be_executed(101);">1</td>
                <td colspan="2" onclick="re_to_be_executed(101);"><span class="sp-version">1.1</span></td>
                <td></td>
              </tr>
              <tr class="pt-sp-middle specSelect specSelect101">
                <td rowspan="2"></td>
                <td colspan="3"><p class="sp-content">Item 101</p><div class="pt-wz"></div></td>
              </tr>
              <tr class="pt-sp-bottom specSelect specSelect101">
                <td><span>10.0</span> <span>each</span></td>
                <td><span>@ 50.00</span></td>
                <td><span class="amount-single">₹500.00</span></td>
              </tr>
              <tr id="td-102" class="pt-sp-top specSelect specSelect102">
                <td class="text-center" onclick="re_to_be_executed(102);">2</td>
                <td colspan="2" onclick="re_to_be_executed(102);"><span class="sp-version">1.2</span></td>
                <td></td>
              </tr>
              <tr class="pt-sp-middle specSelect specSelect102">
                <td rowspan="2"></td>
                <td colspan="3"><p class="sp-content">Item 102</p><div class="pt-wz"></div></td>
              </tr>
              <tr class="pt-sp-bottom specSelect specSelect102">
                <td><span>20.0</span> <span>each</span></td>
                <td><span>@ 50.00</span></td>
                <td><span class="amount-single">₹1000.00</span></td>
              </tr>
            </tbody>
          </table>
        </div>
      `);

      const makeBundle = (fetchedAt, pend102) => ({
        fetchedAt,
        hasDevSource: true,
        hasMbookSource: true,
        devBySpecId: new Map([
          ['101', { headspecid: '101', dprQty: 10, reExecutedQty: 4, reTbeQty: 6, reTotalQty: 10 }],
          ['102', { headspecid: '102', dprQty: 20, reExecutedQty: 5, reTbeQty: 15, reTotalQty: 20 }],
        ]),
        devBySlAndCode: new Map(),
        dprQtyBySpecId: new Map(),
        mbookTotalsBySpecId: new Map([
          ['101', 4],
          ['102', 5 + pend102],
        ]),
        mbookPendingBySpecId: new Map([
          ['101', { pendingQty: 0, entryCount: 0 }],
          ['102', { pendingQty: pend102, entryCount: pend102 > 0 ? 1 : 0 }],
        ]),
      });

      const firstCount = reBatch.renderInlineReHelpers(doc, makeBundle(1000, 0));
      assert.equal(firstCount, 2);

      const boxes = doc.querySelectorAll('.p3h-re-item-helper');
      assert.equal(boxes.length, 2);
      const origInnerHtmlDesc = Object.getOwnPropertyDescriptor(MiniElement.prototype, 'innerHTML');
      const writeCounts = [0, 0];
      boxes.forEach((box, idx) => {
        Object.defineProperty(box, 'innerHTML', {
          configurable: true,
          get() {
            return origInnerHtmlDesc.get.call(box);
          },
          set(val) {
            writeCounts[idx]++;
            origInnerHtmlDesc.set.call(box, val);
          },
        });
      });

      const secondCount = reBatch.renderInlineReHelpers(doc, makeBundle(2000, 3));
      assert.equal(secondCount, 2);
      assert.equal(writeCounts[0], 0, '20.5 unchanged item 101 innerHTML setter must not be called');
      assert.equal(writeCounts[1], 1, '20.5 changed item 102 innerHTML setter must be called once');
    }
  }

  // ---------------------------------------------------------------------------
  // 21. Phase 2 IndexedDB Throughput & O(1) RE LRU Meta Tests
  // ---------------------------------------------------------------------------
  {
    const storesMeta = new Map();
    const storesData = new Map();
    const counts = {
      rwTx: 0,
      rwWorkTx: 0,
      storeGetAll: { active_works: 0, archived_works: 0, re_helper_cache: 0, settings: 0 },
      storePut: { active_works: 0, archived_works: 0, re_helper_cache: 0, settings: 0 },
      storeDelete: { active_works: 0, archived_works: 0, re_helper_cache: 0, settings: 0 },
      indexGetAll: { active_works: 0, archived_works: 0, re_helper_cache: 0, settings: 0 },
    };
    const resetCounts = () => {
      counts.rwTx = 0;
      counts.rwWorkTx = 0;
      for (const k of Object.keys(counts.storeGetAll)) {
        counts.storeGetAll[k] = 0;
        counts.storePut[k] = 0;
        counts.storeDelete[k] = 0;
        counts.indexGetAll[k] = 0;
      }
    };
    const createInstrumentedIdb = () => ({
      open: (_name, version) => {
        const req = {
          result: null,
          error: null,
          onupgradeneeded: null,
          onblocked: null,
          onsuccess: null,
          onerror: null,
        };
        const dbConn = {
          objectStoreNames: { contains: (s) => storesData.has(s) },
          createObjectStore: (s, opts) => {
            storesMeta.set(s, { keyPath: opts.keyPath, indexes: new Set() });
            storesData.set(s, new Map());
            return {
              indexNames: { contains: (idx) => storesMeta.get(s).indexes.has(idx) },
              createIndex: (idx) => storesMeta.get(s).indexes.add(idx),
              deleteIndex: (idx) => storesMeta.get(s).indexes.delete(idx),
            };
          },
          onversionchange: null,
          onclose: null,
          close: () => {},
          transaction: (storeNames, mode = 'readonly') => {
            const names = Array.isArray(storeNames) ? storeNames : [storeNames];
            if (mode === 'readwrite') {
              counts.rwTx++;
              if (names.includes('active_works') || names.includes('archived_works')) {
                counts.rwWorkTx++;
              }
            }
            const tx = { oncomplete: null, onerror: null, onabort: null };
            let pending = 0;
            let committed = false;
            let commitTimer = null;
            const checkCommit = () => {
              if (committed || pending > 0) return;
              if (commitTimer) clearTimeout(commitTimer);
              commitTimer = setTimeout(() => {
                commitTimer = null;
                if (!committed && pending === 0) {
                  committed = true;
                  if (typeof tx.oncomplete === 'function') tx.oncomplete();
                }
              }, 0);
            };
            const runTxReq = (fn) => {
              pending++;
              const r = { result: undefined, error: null, onsuccess: null, onerror: null };
              queueMicrotask(() => {
                try {
                  r.result = fn();
                  pending--;
                  if (typeof r.onsuccess === 'function') r.onsuccess({ target: r });
                } catch (err) {
                  r.error = err;
                  pending--;
                  if (typeof r.onerror === 'function') r.onerror({ target: r });
                }
                checkCommit();
              });
              return r;
            };
            tx.objectStore = (name) => {
              if (!storesData.has(name) || !names.includes(name)) {
                throw new Error('Unknown store: ' + name);
              }
              const map = storesData.get(name);
              const keyPath = storesMeta.get(name).keyPath;
              const makeCursorReq = (entries, isKeyOnly) => {
                let idx = 0;
                pending++;
                const r = { result: null, error: null, onsuccess: null, onerror: null };
                const step = () => {
                  queueMicrotask(() => {
                    try {
                      if (idx < entries.length) {
                        const [pk, val] = entries[idx++];
                        r.result = isKeyOnly
                          ? {
                              key: val.key,
                              primaryKey: pk,
                              continue: () => {
                                pending++;
                                step();
                              },
                            }
                          : {
                              key: pk,
                              primaryKey: pk,
                              value: val,
                              continue: () => {
                                pending++;
                                step();
                              },
                            };
                      } else {
                        r.result = null;
                      }
                      pending--;
                      if (typeof r.onsuccess === 'function') r.onsuccess({ target: r });
                    } catch (err) {
                      r.error = err;
                      pending--;
                      if (typeof r.onerror === 'function') r.onerror({ target: r });
                    }
                    checkCommit();
                  });
                };
                step();
                return r;
              };
              return {
                indexNames: { contains: (idx) => storesMeta.get(name).indexes.has(idx) },
                createIndex: (idx) => storesMeta.get(name).indexes.add(idx),
                deleteIndex: (idx) => storesMeta.get(name).indexes.delete(idx),
                get: (k) => runTxReq(() => map.get(String(k))),
                put: (val) => {
                  if (name in counts.storePut) counts.storePut[name]++;
                  return runTxReq(() => {
                    map.set(String(val[keyPath]), val);
                    return val[keyPath];
                  });
                },
                delete: (k) => {
                  if (name in counts.storeDelete) counts.storeDelete[name]++;
                  return runTxReq(() => map.delete(String(k)));
                },
                clear: () => runTxReq(() => map.clear()),
                getAll: () => {
                  if (name in counts.storeGetAll) counts.storeGetAll[name]++;
                  return runTxReq(() => Array.from(map.values()));
                },
                openCursor: () => makeCursorReq(Array.from(map.entries()), false),
                count: () => runTxReq(() => map.size),
                index: (idxName) => ({
                  count: (val) => runTxReq(() => Array.from(map.values()).filter((r) => r[idxName] === val).length),
                  getAll: (val) => {
                    if (name in counts.indexGetAll) counts.indexGetAll[name]++;
                    return runTxReq(() => Array.from(map.values()).filter((r) => r[idxName] === val));
                  },
                  getAllKeys: (val) =>
                    runTxReq(() =>
                      Array.from(map.entries())
                        .filter(([, r]) => (val === undefined ? true : r[idxName] === val))
                        .map(([pk]) => pk)
                    ),
                  openKeyCursor: (val) =>
                    makeCursorReq(
                      Array.from(map.entries())
                        .filter(([, r]) => (val === undefined ? true : r[idxName] === val))
                        .map(([pk, r]) => [pk, { key: r[idxName] }]),
                      true
                    ),
                }),
              };
            };
            return tx;
          },
        };
        queueMicrotask(() => {
          req.result = dbConn;
          if (typeof req.onupgradeneeded === 'function' && version === 6 && !storesData.has('catalog_cache')) {
            req.transaction = { objectStore: (n) => dbConn.transaction([n]).objectStore(n) };
            req.onupgradeneeded({ target: req, oldVersion: 0 });
          }
          if (typeof req.onsuccess === 'function') req.onsuccess({ target: req });
        });
        return req;
      },
    });

    const sb21 = {
      console,
      URL,
      setTimeout,
      clearTimeout,
      indexedDB: createInstrumentedIdb(),
    };
    sb21.self = sb21;
    sb21.globalThis = sb21;
    vm.createContext(sb21);
    runExtScriptInContext('shared.js', sb21);
    runExtScriptInContext('work-analyzer.js', sb21);
    runExtScriptInContext('db.js', sb21);

    const db21 = sb21.__P3H__.db;
    const analyzer21 = sb21.__P3H__.workAnalyzer;
    await db21.init();

    // 21.1 getWorksByScope('active'/'archived') uses isManuallyArchivedIdx.getAll(0) without store.getAll()
    storesData.get('active_works').set('A1', {
      fileId: 'A1',
      isArchived: false,
      isManuallyArchived: false,
      isManuallyArchivedIdx: 0,
      hasManualArchive: false,
      hasManualArchiveIdx: 0,
      categoryKey: 'part_only',
    });
    storesData.get('active_works').set('A2', {
      fileId: 'A2',
      isArchived: false,
      isManuallyArchived: true,
      isManuallyArchivedIdx: 1,
      hasManualArchive: true,
      hasManualArchiveIdx: 1,
      categoryKey: 'manually_archived',
    });
    storesData.get('archived_works').set('R1', {
      fileId: 'R1',
      isArchived: true,
      isManuallyArchived: false,
      isManuallyArchivedIdx: 0,
      hasManualArchive: false,
      hasManualArchiveIdx: 0,
      categoryKey: 'final',
    });
    storesData.get('archived_works').set('R2', {
      fileId: 'R2',
      isArchived: true,
      isManuallyArchived: true,
      isManuallyArchivedIdx: 1,
      hasManualArchive: true,
      hasManualArchiveIdx: 1,
      categoryKey: 'manually_archived',
    });
    resetCounts();
    const activeScoped = await db21.getWorksByScope('active');
    assert.deepEqual(activeScoped.map((r) => r.fileId), ['A1']);
    assert.equal(counts.storeGetAll.active_works, 0, '21.1 active scope must not call store.getAll()');
    assert.equal(counts.indexGetAll.active_works, 1, '21.1 active scope must query isManuallyArchivedIdx');

    const archivedScoped = await db21.getWorksByScope('archived');
    assert.deepEqual(archivedScoped.map((r) => r.fileId), ['R1']);
    assert.equal(counts.storeGetAll.archived_works, 0, '21.1 archived scope must not call store.getAll()');
    assert.equal(counts.indexGetAll.archived_works, 1, '21.1 archived scope must query isManuallyArchivedIdx');

    // 21.2 putReHelperBundle & getReHelperBundles O(1) LRU via settings['reHelperLruMeta']
    const makeBundle21 = (pid, hid, ts) => ({
      cacheKey: `${pid}|${hid}`,
      reEstId: pid,
      fetchedAt: ts,
      lastAccessedAt: ts,
      context: { reEstId: pid, headId: hid },
      hasDevSource: true,
      hasMbookSource: true,
      devBySpecId: new Map(),
      devBySlAndCode: new Map(),
      dprQtyBySpecId: new Map(),
      mbookTotalsBySpecId: new Map(),
      mbookPendingBySpecId: new Map(),
      mbookPendingEntriesBySpecId: new Map(),
      warnings: [],
    });
    const waitTick = () => new Promise((r) => setTimeout(r, 3));
    resetCounts();
    for (let i = 1; i <= 5; i++) {
      await db21.putReHelperBundle(makeBundle21(`P${i}`, 'H1', 1000 * i));
      await waitTick();
    }
    assert.equal(counts.storeGetAll.re_helper_cache, 0, '21.2 putReHelperBundle must not call store.getAll()');
    const metaAfter5 = storesData.get('settings').get('reHelperLruMeta');
    assert.equal(Boolean(metaAfter5 && metaAfter5.value && Object.keys(metaAfter5.value).length === 5), true, '21.2 reHelperLruMeta must track 5 projects');

    resetCounts();
    const gotP1 = await db21.getReHelperBundles('P1');
    assert.equal(gotP1.length, 1);
    assert.equal(counts.storePut.re_helper_cache, 0, '21.2 getReHelperBundles must not write to re_helper_cache');
    await waitTick();

    resetCounts();
    const putP6 = await db21.putReHelperBundle(makeBundle21('P6', 'H1', 6000));
    assert.equal(counts.storeGetAll.re_helper_cache, 0, '21.2 eviction must not call store.getAll()');
    assert.deepEqual(Array.from(putP6.evictedProjects), ['P2'], '21.2 touching P1 in reHelperLruMeta must evict P2');
    assert.equal(storesData.get('re_helper_cache').has('P1|H1'), true);
    assert.equal(storesData.get('re_helper_cache').has('P2|H1'), false);

    await db21.clearReHelperCache('P3');
    const metaAfterClearP3 = storesData.get('settings').get('reHelperLruMeta');
    assert.equal('P3' in ((metaAfterClearP3 && metaAfterClearP3.value) || {}), false, '21.2 clearReHelperCache(P3) must prune reHelperLruMeta');

    // Pre-upgrade unseeded DB (records exist in re_helper_cache without reHelperLruMeta in settings)
    storesData.get('re_helper_cache').clear();
    storesData.get('settings').delete('reHelperLruMeta');
    for (let i = 1; i <= 5; i++) {
      storesData.get('re_helper_cache').set(`OLD${i}|H1`, {
        cacheKey: `OLD${i}|H1`,
        reEstId: `OLD${i}`,
        fetchedAt: 1000 * i,
        lastAccessedAt: 1000 * i,
        warnings: [],
      });
    }
    resetCounts();
    const putOld6 = await db21.putReHelperBundle(makeBundle21('OLD6', 'H1', 6000));
    assert.equal(counts.storeGetAll.re_helper_cache, 0, '21.2 unseeded fallback must not call store.getAll()');
    assert.deepEqual(Array.from(putOld6.evictedProjects), ['OLD1'], '21.2 unseeded fallback must evict oldest OLD1');
    assert.equal(storesData.get('re_helper_cache').has('OLD1|H1'), false);
    assert.equal(storesData.get('re_helper_cache').has('OLD6|H1'), true);

    await db21.clearWorks('all');
    const metaAfterClearAll = storesData.get('settings').get('reHelperLruMeta');
    assert.equal(Object.keys((metaAfterClearAll && metaAfterClearAll.value) || {}).length, 0, '21.2 clearWorks("all") must clean reHelperLruMeta');

    // 21.3 updateWorkUserData with reevaluateStore: false skips analyzeFn when summary already exists
    await db21.putWork(
      {
        fileId: 'W_SKIP',
        categoryKey: 'part_only',
        components: [{ componentLabel: 'C[EST/SKIP]', bills: [{ billType: 'Part Bill', status: 'Pending' }] }],
        projectDetails: { fetchedAt: '2026-01-01T00:00:00Z', extractorVersion: 3 },
      },
      null,
      () => ({
        scanned: true,
        categoryKey: 'part_only',
        isFullyManuallyArchived: false,
        hasAnyManualArchive: false,
      })
    );
    let analyzeCalls = 0;
    const spyAnalyze = (rec) => {
      analyzeCalls++;
      return analyzer21.analyzeWorkRecord(rec);
    };
    const updatedSkip = await db21.updateWorkUserData(
      'W_SKIP',
      { workStatus: 'In Progress' },
      { reevaluateStore: false, analyzeFn: spyAnalyze }
    );
    assert.equal(analyzeCalls, 0, '21.3 updateWorkUserData(reevaluateStore: false) must skip analyzeFn');
    assert.equal(updatedSkip.categoryKey, 'part_only');

    storesData.get('active_works').set('W_MAN_SKIP', {
      fileId: 'W_MAN_SKIP',
      categoryKey: 'manually_archived',
      isArchived: false,
      isManuallyArchived: true,
      hasManualArchive: true,
      isManuallyArchivedIdx: 1,
      hasManualArchiveIdx: 1,
      userData: { activityOverrides: { act1: { manualArchive: { archived: true } } } },
    });
    const updatedManSkip = await db21.updateWorkUserData(
      'W_MAN_SKIP',
      { workStatus: 'Checked' },
      { reevaluateStore: false, analyzeFn: spyAnalyze }
    );
    assert.equal(analyzeCalls, 0, '21.3 activity-archived updateWorkUserData must skip analyzeFn');
    assert.equal(updatedManSkip.isManuallyArchived, true);
    assert.equal(updatedManSkip.hasManualArchive, true);

    // 21.4 putWork & putWorksBatch skip opposite-store delete when record did not exist in opposite store
    resetCounts();
    await db21.putWork(
      { fileId: 'W_NEW1', subject: 'Test Work' },
      { scanned: true, categoryKey: 'part_only', isFullyManuallyArchived: false, hasAnyManualArchive: false }
    );
    assert.equal(counts.storeDelete.archived_works, 0, '21.4 putWork new active record must not delete from archived_works');
    assert.equal(counts.storeDelete.active_works, 0, '21.4 putWork new active record must not delete from active_works');

    resetCounts();
    await db21.putWorksBatch([{ fileId: 'W_BATCH1', subject: 'Batch Work' }], () => ({
      scanned: true,
      categoryKey: 'part_only',
      isFullyManuallyArchived: false,
      hasAnyManualArchive: false,
    }));
    assert.equal(counts.storeDelete.archived_works, 0, '21.4 putWorksBatch new active record must not delete from archived_works');

    // 21.5 reconcileArchiveStoresIfNeeded skips readwrite on work stores when 0 records changed & skips all readwrite once versioned
    storesData.get('active_works').clear();
    storesData.get('archived_works').clear();
    storesData.get('settings').delete('archive_reconcile_version');
    const validActiveRec = db21.prepareRecordForStore(
      { fileId: 'REC_OK', subject: 'Valid', projectDetails: { fetchedAt: '2026-01-01T00:00:00Z', extractorVersion: 3 } },
      { scanned: true, categoryKey: 'dpr', isFullyManuallyArchived: false, hasAnyManualArchive: false },
      false
    );
    storesData.get('active_works').set('REC_OK', validActiveRec);
    resetCounts();
    const recRes1 = await db21.reconcileArchiveStoresIfNeeded(analyzer21.analyzeWorkRecord);
    assert.equal(recRes1.reconciled, 0);
    assert.equal(counts.rwWorkTx, 0, '21.5 reconcileArchiveStoresIfNeeded with 0 diffs must not open readwrite tx on work stores');

    resetCounts();
    const recRes2 = await db21.reconcileArchiveStoresIfNeeded(analyzer21.analyzeWorkRecord);
    assert.equal(recRes2.reconciled, 0);
    assert.equal(counts.rwTx, 0, '21.5 reconcileArchiveStoresIfNeeded after version stamp must open 0 readwrite txs');
  }

  // ---------------------------------------------------------------------------
  // 22. Batch 3: Extractor Parse/Regex Memoization & Page-Bridge Hotspots
  // ---------------------------------------------------------------------------
  {
    // 22.1a Extractor DOMParser memoization across multi-phase fetchBatchWorksFromPortal
    const parseCounts = new Map();
    class CountingDOMParser {
      parseFromString(html, type) {
        const s = String(html || '');
        const m = s.match(/<!--KEY:([^>]+)-->/);
        if (m && m[1]) {
          parseCounts.set(m[1], (parseCounts.get(m[1]) || 0) + 1);
        }
        return parseMiniHtml(s, type);
      }
    }

    const extSandbox = {
      Symbol,
      Set,
      Map,
      WeakMap,
      Array,
      Object,
      String,
      Boolean,
      Number,
      Math,
      Date,
      RegExp,
      Error,
      Promise,
      URLSearchParams,
      JSON,
      setTimeout,
      clearTimeout,
      DOMParser: CountingDOMParser,
      window: {
        __P3H__: {},
        GTOKEN: 'T22_0',
      },
      document: {
        getElementById: () => null,
        querySelector: () => null,
        querySelectorAll: () => [],
        addEventListener: () => {},
        dispatchEvent: () => {},
      },
      fetch: null,
    };
    extSandbox.window.window = extSandbox.window;
    extSandbox.globalThis = extSandbox;
    vm.createContext(extSandbox);
    runExtScriptInContext('shared.js', extSandbox);
    runExtScriptInContext('work-analyzer.js', extSandbox);

    let tok22 = 1;
    const tagHtml = (key, body) =>
      `<!--KEY:${key}-->${body}<script>var GTOKEN='T22_${++tok22}';</script>`;
    const mkRes22 = (html) => ({
      ok: true,
      status: 200,
      headers: { get: () => null },
      text: async () => html,
    });

    extSandbox.fetch = async (url, init) => {
      const endpoint = String(url).split('/').pop();
      const params = Object.fromEntries(new URLSearchParams((init && init.body) || ''));
      if (endpoint === 'getworkfiledetails.pro') {
        if (params.fileId === '2201') {
          return mkRes22(
            tagHtml(
              'gwf:2201',
              `<ul id="pt-side-menu-full">
                <li><span>CompGrp</span><ul>
                  <li><span>Composite Civil[PWD/EST/2201/2026_9_1_1]</span><ul>
                    <li><a onclick="call_basicestimation('t','220101')">DPR</a></li>
                    <li><a onclick="callsbd('t','220102')">pre-Tender1</a></li>
                    <li><a onclick="callloa('t','220103')">Letter of Acceptance</a></li>
                    <li><a onclick="callpricehandover('t','220104')">Site Handover</a></li>
                    <li><a onclick="callembook('220105')">eMbook</a></li>
                    <li><a onclick="callebill('220106')">e-Bills</a></li>
                  </ul></li>
                  <li><span>Composite Final[PWD/EST/2201/2026_23_2_1]</span><ul>
                    <li><a onclick="call_basicestimation('t','220111')">DPR</a></li>
                    <li><a onclick="callsbd('t','220102')">pre-Tender1</a></li>
                    <li><a onclick="callloa('t','220103')">Letter of Acceptance</a></li>
                    <li><a onclick="callpricehandover('t','220104')">Site Handover</a></li>
                    <li><a onclick="callembook('220115')">eMbook</a></li>
                    <li><a onclick="callebill('220106')">e-Bills</a></li>
                  </ul></li>
                </ul></li>
              </ul>`
            )
          );
        }
        if (params.fileId === '2202') {
          return mkRes22(
            tagHtml(
              'gwf:2202',
              `<ul id="pt-side-menu-full">
                <li><span>AC Work[PWD/EST/2202/2026_13_1_1]</span><ul>
                  <li><a onclick="call_basicestimation('t','220201')">DPR</a></li>
                  <li><a onclick="callposttender('t','220202')">post-Tender1</a></li>
                  <li><a onclick="callpricehandover('t','220204')">Site Handover</a></li>
                  <li><a onclick="callembook('220205')">eMbook</a></li>
                </ul></li>
              </ul>`
            )
          );
        }
      }
      if (endpoint === 'work_component_analysis.pro') {
        if (params.workactivityId === '220115') {
          return mkRes22(tagHtml(`wca:${params.workactivityId}`, `<h5>MBook</h5><div class="row"><div class="col-md-6"><label>Current Stage :</label></div><div class="col-md-6"><b>Prepared</b></div></div>`));
        }
        return mkRes22(
          tagHtml(
            `wca:${params.workactivityId}`,
            `<h5>Estimate</h5>
             <div class="row"><div class="col-md-6"><label>AS Approved On :</label></div><div class="col-md-6"><b>01-01-2026</b></div></div>
             <div class="row"><div class="col-md-6"><label>TS Approved On :</label></div><div class="col-md-6"><b>05-01-2026</b></div></div>
             <h5>MBook</h5>
             <div class="row"><div class="col-md-6"><label>Status :</label></div><div class="col-md-6"><b>Active</b></div></div>`
          )
        );
      }
      if (endpoint === 'mbook_view.pro') {
        return mkRes22(tagHtml(`mbook:${params.activityid}`, `<button onclick="activate_mbook('1')">ACTIVATE MBOOK</button>`));
      }
      if (endpoint === 'addattribute_view.pro') {
        return mkRes22(tagHtml(`attr:${params.estid}`, `<select id="durationMonth"><option value="2" selected>2</option></select><select id="workPriorityCode"><option value="1" selected>Normal</option></select>`));
      }
      if (endpoint === 'addattribute_constituency_view.pro') {
        return mkRes22(tagHtml(`const:${params.estid}`, `<select name="assemblyConstituencyCode" id="ac1"><option value="1" selected>KONNI</option></select>`));
      }
      if (endpoint === 'generatedraft.pro') {
        return mkRes22(tagHtml(`draft:${params.sbdId}`, `<table><tr><td>Administrative Sanction Number :</td><td><b>AS/22</b></td></tr><tr><td>Technical Sanction Number :</td><td><b>TS/22</b></td></tr></table>`));
      }
      if (endpoint === 'calleagreement.pro') {
        if (params.estmainid === '220106') {
          return mkRes22(
            tagHtml(`eag:direct:${params.workactivityid}:${params.estmainid}`, `<div id="pt-info">empty</div>`)
          );
        }
        return mkRes22(tagHtml(`eag:loa:${params.estmainid}`, `<table><tr><td>Agreement Number :</td><td><input id="agreementNo" value="AG/2201"></td></tr><tr><td>Bidder Name :</td><td>ALPHA ENG</td></tr><tr><td>Agreed PAC :</td><td>50000</td></tr></table>`));
      }
      if (endpoint === 'loa.pro') {
        return mkRes22(tagHtml(`loa:${params.posttenderid}`, `<a onclick="eagreement('t','220103','2201','220115','220104','992201')">EAgreement</a>`));
      }
      if (endpoint === 'handoverhistory.pro') {
        return mkRes22(tagHtml(`ho:${params.estid}`, `<table id="pt-history_table"><tbody><tr><td>10-02-2026</td><td>For Counter Signinig</td><td>AE</td><td>EE</td><td>Signed by contractor</td></tr></tbody></table>`));
      }
      if (endpoint === 'pricehandeover.do') {
        return mkRes22(tagHtml(`ph:${params.estid}`, `<table><tr><td>Technical Sanction Number :</td><td><b>TS/HO22</b></td></tr><tr><td>Agreed PAC :</td><td>60000</td></tr></table>`));
      }
      if (endpoint === 'negotiatedetilsview.pro') {
        return mkRes22(tagHtml(`neg:${params.sbdid}`, `<table id="pt-specifications1"><thead><tr><th>No</th><th>Bidder</th><th>Estimate PAC</th><th>LMR PAC</th><th>Current SoR PAC</th><th>Quoted Rate (%)</th><th>Quoted PAC</th><th>Remarks</th><th>Negotiated Rate (%)</th><th>Negotiated PAC</th></tr></thead><tbody><tr><td>1</td><td>BETA CON(ABCDE1234F)</td><td>100</td><td>100</td><td>100</td><td>0</td><td>100</td><td>LQI</td><td>0</td><td>100</td></tr></tbody></table>`));
      }
      if (endpoint === 'posttendermain.pro') {
        return mkRes22(tagHtml(`post:${params.sbdid}`, `<input type="hidden" id="sbdid" value="220202"><input type="hidden" id="ptid" value="882202">`));
      }
      if (endpoint === 'bidderview.pro') {
        return mkRes22(tagHtml(`bidder:${params.ptid}`, `<table id="pd-attachment-table"><thead><tr><th>No</th><th>PAN Number</th><th>Bidder Name</th><th>e-mail Id</th><th>Mobile No</th><th>Applicant Type</th></tr></thead><tbody><tr><td>1</td><td>ABCDE1234F</td><td>BETA CON</td><td>b@example.com</td><td>9876543210</td><td>FIRM</td></tr></tbody></table>`));
      }
      if (endpoint === 'showbilllist.pro') {
        return mkRes22(tagHtml(`bills:${params.estmainid}`, `<table id="pt-file_table_list"><tbody><tr><td>1</td><td>First &amp; Final</td><td>50000</td><td>0</td><td>50000</td><td>AE</td><td>01-03-2026</td><td>02-03-2026</td><td>EE</td><td>Paid</td></tr></tbody></table>`));
      }
      return mkRes22(tagHtml(`other:${endpoint}`, `<div id="pt-info">ok</div>`));
    };

    runExtScriptInContext('extractor.js', extSandbox);
    const ext22 = extSandbox.window.__P3H__.extractor;
    const res22 = await ext22.fetchBatchWorksFromPortal(
      [
        { fileId: '2201', rowNo: '1', fileNumber: 'PWD/2201', subject: 'Composite' },
        { fileId: '2202', rowNo: '2', fileNumber: 'PWD/2202', subject: 'PostTender' },
      ],
      { concurrency: 4, delayMs: 0, includeDetails: true }
    );
    assert.equal(res22.errors.length, 0);
    assert.equal(res22.results[0].projectDetails.agreementNo, 'AG/2201');
    assert.equal(res22.results[1].projectDetails.contractor.name, 'BETA CON');
    for (const [k, cnt] of parseCounts.entries()) {
      assert.ok(cnt <= 1, `22.1a expected DOMParser <= 1x for ${k}, got ${cnt}`);
    }

    // 22.1b Regex memoization fallback when P3H.shared is absent
    let regexBuildCount = 0;
    function SpyRegExp(pattern, flags) {
      regexBuildCount++;
      return new RegExp(pattern, flags);
    }
    const noSharedSandbox = {
      Symbol,
      Set,
      Map,
      WeakMap,
      Array,
      Object,
      String,
      Boolean,
      Number,
      Math,
      Date,
      RegExp: SpyRegExp,
      Error,
      Promise,
      URLSearchParams,
      JSON,
      DOMParser: class {
        parseFromString(html) {
          return parseMiniHtml(html);
        }
      },
      window: { __P3H__: { workAnalyzer: extSandbox.window.__P3H__.workAnalyzer } },
      document: { getElementById: () => null, querySelector: () => null, querySelectorAll: () => [] },
    };
    noSharedSandbox.window.window = noSharedSandbox.window;
    noSharedSandbox.globalThis = noSharedSandbox;
    vm.createContext(noSharedSandbox);
    runExtScriptInContext('extractor.js', noSharedSandbox);
    const extNoShared = noSharedSandbox.window.__P3H__.extractor;
    const selHtml = `<select id="durationMonth"><option value="4">4</option></select><script>$('#durationMonth').val('4');</script>`;
    const loaHtml22 = `<a onclick="eagreement('t','1','2','3','4','5')">Go</a>`;
    regexBuildCount = 0;
    for (let i = 0; i < 4; i++) {
      assert.equal(extNoShared.parsePeriodHtml(selHtml).periodMonths, 4);
      assert.equal(extNoShared.parseLoaEagreementParams(loaHtml22).estmainid, '5');
    }
    // 5 selectors (durationYear/Month/Day, workPriorityCode, workExecutionCode) * 3 patterns + 1 eagreement fn = 16 max on cold pass, 0 on subsequent 3 passes
    assert.ok(regexBuildCount <= 16, `22.1b expected fallback regex cache without P3H.shared, got ${regexBuildCount} RegExp builds`);

    // 22.2a page-bridge.js dt:ensure listener guard + dt:getAllRows cache + draw/rowCount invalidation
    {
      const bridgeListeners = {};
      const dispatched = [];
      const jqHandlers = {};
      let offCalls = 0;
      let onCalls = 0;
      let onclickAttrReads = 0;
      const settingsObj = { nTable: null };

      const makeTr = (rowNo, fileId, onclickOnChild) => {
        const mkCell = (text) => ({ textContent: text, children: [] });
        const tds = [mkCell(rowNo), mkCell(`F/${fileId}`), mkCell(`Subj ${fileId}`), mkCell('AE'), mkCell('01-01-2026')];
        const childAnchor = {
          getAttribute: (attr) => {
            if (attr === 'onclick') {
              onclickAttrReads++;
              return onclickOnChild ? `callworkfiledetails('t','x','${fileId}')` : null;
            }
            return null;
          },
        };
        return {
          getAttribute: (attr) => {
            if (attr === 'onclick') {
              onclickAttrReads++;
              return onclickOnChild ? null : `callworkfiledetails('t','x','${fileId}')`;
            }
            return null;
          },
          querySelectorAll: (sel) => (sel === 'td' ? tds : sel === '[onclick]' ? (onclickOnChild ? [childAnchor] : []) : []),
        };
      };

      let activeTrs = [makeTr('1', '501', false), makeTr('2', '502', true)];
      const mockTable = { id: 'pt-file_table_list' };
      settingsObj.nTable = mockTable;

      const mockDt = {
        settings: () => [settingsObj],
        rows: () => ({
          count: () => activeTrs.length,
          nodes: () => ({
            each: (fn) => {
              activeTrs.forEach((tr) => fn(tr));
            },
          }),
        }),
      };
      const jqFn = () => {
        const api = {
          DataTable: () => mockDt,
          off: () => {
            offCalls++;
            return api;
          },
          on: (ev, fn) => {
            onCalls++;
            jqHandlers[ev] = fn;
            return api;
          },
        };
        return api;
      };
      jqFn.fn = { dataTable: { isDataTable: () => true, ext: { search: [] } } };

      const bSandbox = {
        Symbol,
        Set,
        WeakMap,
        Array,
        JSON,
        String,
        Boolean,
        Number,
        Error,
        setTimeout,
        clearTimeout,
        CustomEvent: class {
          constructor(type, init) {
            this.type = type;
            this.detail = init && init.detail;
          }
        },
        document: {
          querySelector: (sel) => (sel === '#pt-file_table_list' ? mockTable : null),
          querySelectorAll: () => [],
          getElementById: () => null,
          addEventListener: (name, fn) => {
            bridgeListeners[name] = fn;
          },
          dispatchEvent: (ev) => {
            dispatched.push(ev);
          },
        },
        window: { jQuery: jqFn },
      };
      vm.createContext(bSandbox);
      runExtScriptInContext('page-bridge.js', bSandbox);

      const callSync = (id, action, payload) => {
        dispatched.length = 0;
        bridgeListeners['p3h:bridge:req']({
          detail: JSON.stringify({ id, action, payload }),
        });
        const res = dispatched.find((e) => e.type === 'p3h:bridge:res');
        assert.ok(res);
        return JSON.parse(res.detail).result;
      };

      assert.equal(callSync('c1', 'dt:ensure', {}).newlyBound, true);
      assert.equal(callSync('c2', 'dt:ensure', {}).newlyBound, false);
      assert.equal(callSync('c3', 'dt:ensure', {}).newlyBound, false);
      assert.equal(offCalls, 1, '22.2a dt:ensure must only call .off once when newlyBound is true');
      assert.equal(onCalls, 3, '22.2a dt:ensure must only bind 3 listeners once when newlyBound is true');

      // Re-binding when settings[0] object identity changes must re-bind
      const altSettingsObj = { nTable: mockTable };
      mockDt.settings = () => [altSettingsObj];
      assert.equal(callSync('c4', 'dt:ensure', {}).newlyBound, true);
      assert.equal(callSync('c5', 'dt:ensure', {}).newlyBound, false);
      assert.equal(offCalls, 2, '22.2a dt:ensure must re-off when settings[0] identity changes');
      assert.equal(onCalls, 6, '22.2a dt:ensure must re-on when settings[0] identity changes');

      const rows1 = callSync('r1', 'dt:getAllRows', {});
      assert.deepEqual(rows1.rows.map((r) => r.fileId), ['501', '502']);
      const readsAfterFirst = onclickAttrReads;
      assert.ok(readsAfterFirst > 0);

      const rows2 = callSync('r2', 'dt:getAllRows', {});
      const rows3 = callSync('r3', 'dt:getAllRows', {});
      assert.equal(rows2.rows.length, 2);
      assert.equal(rows3.rows.length, 2);
      assert.equal(onclickAttrReads, readsAfterFirst, '22.2a dt:getAllRows must reuse cache before draw.dt.p3h');

      // Invalidate via draw.dt.p3h
      activeTrs = [makeTr('1', '501', false), makeTr('2', '503', true)];
      jqHandlers['draw.dt.p3h']();
      const rowsAfterDraw = callSync('r4', 'dt:getAllRows', {});
      assert.deepEqual(rowsAfterDraw.rows.map((r) => r.fileId), ['501', '503']);
      assert.ok(onclickAttrReads > readsAfterFirst);

      // Invalidate via row count change even without draw event
      const readsBeforeCountChange = onclickAttrReads;
      activeTrs = [makeTr('1', '501', false), makeTr('2', '503', true), makeTr('3', '504', false)];
      const rowsAfterCount = callSync('r5', 'dt:getAllRows', {});
      assert.deepEqual(rowsAfterCount.rows.map((r) => r.fileId), ['501', '503', '504']);
      assert.ok(onclickAttrReads > readsBeforeCountChange);
    }

    // 22.2b page-bridge.js re:switchHeading uses MutationObserver when available instead of 20ms polling
    {
      const bridgeListeners = {};
      const asyncWaiters = new Map();
      const docListeners = new Map();
      let observeCalls = 0;
      let disconnectCalls = 0;
      let setIntervalCalls = 0;
      let moCallback = null;
      let specIds = ['td-old'];
      const specContainer = { id: 'pt-specifications' };

      class SpyMutationObserver {
        constructor(cb) {
          moCallback = cb;
        }
        observe() {
          observeCalls++;
        }
        disconnect() {
          disconnectCalls++;
        }
      }

      const jqFn = (target) => ({
        on: (ev, fn) => {
          if (!docListeners.has(target)) docListeners.set(target, new Map());
          const m = docListeners.get(target);
          if (!m.has(ev)) m.set(ev, new Set());
          m.get(ev).add(fn);
        },
        off: (ev, fn) => {
          const m = docListeners.get(target);
          if (m && m.has(ev)) m.get(ev).delete(fn);
        },
      });
      jqFn.active = 0;

      const sDoc = {
        querySelector: (sel) => {
          if (sel === '#pt-specifications') return specContainer;
          if (sel === '.pt-left-est .pt-number-scroll a.active') {
            return { getAttribute: () => "re_change_heading('777')" };
          }
          return null;
        },
        querySelectorAll: (sel) =>
          sel === '#pt-specifications tr'
            ? specIds.map((id) => ({ getAttribute: (k) => (k === 'id' ? id : null) }))
            : [],
        getElementById: () => null,
        addEventListener: (name, fn) => {
          bridgeListeners[name] = fn;
        },
        dispatchEvent: (ev) => {
          if (ev && ev.type === 'p3h:bridge:res' && typeof ev.detail === 'string') {
            const parsed = JSON.parse(ev.detail);
            const w = asyncWaiters.get(parsed.id);
            if (w) {
              asyncWaiters.delete(parsed.id);
              w(parsed);
            }
          }
        },
      };

      const moSandbox = {
        Symbol,
        Set,
        WeakMap,
        Array,
        JSON,
        String,
        Boolean,
        Number,
        Error,
        Promise,
        Date,
        MutationObserver: SpyMutationObserver,
        setTimeout,
        clearTimeout,
        setInterval: (...args) => {
          setIntervalCalls++;
          return setInterval(...args);
        },
        clearInterval,
        CustomEvent: class {
          constructor(type, init) {
            this.type = type;
            this.detail = init && init.detail;
          }
        },
        document: sDoc,
        window: {
          CURHEADID: '100',
          jQuery: jqFn,
          checkMeasurementTabExists: () => '0',
          re_change_heading: (hid) => {
            jqFn.active = 1;
            setTimeout(() => {
              moSandbox.window.CURHEADID = String(hid);
              specIds = ['td-new'];
              jqFn.active = 0;
              if (moCallback) moCallback([]);
            }, 10);
          },
        },
      };
      vm.createContext(moSandbox);
      runExtScriptInContext('page-bridge.js', moSandbox);

      const res = await new Promise((resolve, reject) => {
        const t = setTimeout(() => reject(new Error('22.2b timeout')), 1500);
        asyncWaiters.set('mo1', (parsed) => {
          clearTimeout(t);
          resolve(parsed);
        });
        bridgeListeners['p3h:bridge:req']({
          detail: JSON.stringify({ id: 'mo1', action: 're:switchHeading', payload: { headId: '777' } }),
        });
      });
      assert.equal(res.ok, true);
      assert.equal(setIntervalCalls, 0, '22.2b re:switchHeading should not use setInterval when MutationObserver is available');
      assert.ok(observeCalls >= 1, '22.2b expected MutationObserver.observe to be called');
      assert.ok(disconnectCalls >= 1, '22.2b expected MutationObserver.disconnect on settle');
    }
  }

  // ---------------------------------------------------------------------------
  // 23. Batch 4: Overlay & Project Register UI Complexity (RED -> GREEN)
  // ---------------------------------------------------------------------------
  {
    const vm = require('node:vm');

    function makeMiniElement(tag, ownerDoc) {
      const attrs = new Map();
      const classes = new Set();
      const listeners = new Map();
      const styleObj = {};
      let htmlVal = '';
      let textVal = '';
      let checkedVal = false;
      let valueVal = '';
      const el = {
        tagName: String(tag || 'div').toUpperCase(),
        ownerDocument: ownerDoc,
        parentNode: null,
        get parentElement() {
          return this.parentNode;
        },
        children: [],
        style: styleObj,
        dataset: {},
        disabled: false,
        isConnected: true,
        _innerHtmlWrites: 0,
        _htmlWritesLocked: false,
        get id() {
          return attrs.get('id') || '';
        },
        set id(v) {
          attrs.set('id', String(v));
        },
        get className() {
          return Array.from(classes).join(' ');
        },
        set className(v) {
          classes.clear();
          String(v || '')
            .split(/\s+/)
            .filter(Boolean)
            .forEach((c) => classes.add(c));
        },
        classList: {
          add: (...cs) => cs.forEach((c) => c && classes.add(c)),
          remove: (...cs) => cs.forEach((c) => classes.delete(c)),
          toggle: (c, force) => {
            const has = classes.has(c);
            const next = force === undefined ? !has : Boolean(force);
            if (next) classes.add(c);
            else classes.delete(c);
            return next;
          },
          contains: (c) => classes.has(c),
        },
        get checked() {
          return checkedVal;
        },
        set checked(v) {
          checkedVal = Boolean(v);
        },
        get value() {
          return valueVal;
        },
        set value(v) {
          valueVal = String(v == null ? '' : v);
        },
        get textContent() {
          if (this.children.length === 0) return textVal;
          return this.children.map((c) => c.textContent).join('');
        },
        set textContent(v) {
          this.children.length = 0;
          textVal = String(v == null ? '' : v);
        },
        get innerHTML() {
          return htmlVal;
        },
        set innerHTML(v) {
          this._innerHtmlWrites++;
          htmlVal = String(v == null ? '' : v);
          this.children = [];
          parseMiniHtmlInto(htmlVal, this, ownerDoc);
          if (this.tagName === 'SELECT') {
            const opts = this.querySelectorAll('option');
            const selOpt = opts.find((o) => o.hasAttribute('selected')) || opts[0];
            if (selOpt) valueVal = selOpt.getAttribute('value') || selOpt.textContent || '';
          }
        },
        get nextElementSibling() {
          if (!this.parentNode) return null;
          const sibs = this.parentNode.children;
          const idx = sibs.indexOf(this);
          return idx >= 0 && idx + 1 < sibs.length ? sibs[idx + 1] : null;
        },
        get nextSibling() {
          return this.nextElementSibling;
        },
        getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null),
        setAttribute: (k, v) => {
          const key = String(k);
          const val = String(v);
          attrs.set(key, val);
          if (key === 'class') el.className = val;
          if (key === 'value') valueVal = val;
          if (key === 'checked') checkedVal = true;
        },
        hasAttribute: (k) => attrs.has(k),
        removeAttribute: (k) => attrs.delete(k),
        appendChild: (child) => {
          if (child.parentNode) {
            const oldIdx = child.parentNode.children.indexOf(child);
            if (oldIdx >= 0) child.parentNode.children.splice(oldIdx, 1);
          }
          child.parentNode = el;
          el.children.push(child);
          return child;
        },
        insertBefore: (newNode, refNode) => {
          if (!refNode) return el.appendChild(newNode);
          if (newNode.parentNode) {
            const oldIdx = newNode.parentNode.children.indexOf(newNode);
            if (oldIdx >= 0) newNode.parentNode.children.splice(oldIdx, 1);
          }
          const idx = el.children.indexOf(refNode);
          newNode.parentNode = el;
          if (idx >= 0) el.children.splice(idx, 0, newNode);
          else el.children.push(newNode);
          return newNode;
        },
        insertAdjacentHTML: (pos, htmlStr) => {
          if (pos !== 'afterend' || !el.parentNode) return;
          const tmp = makeMiniElement('tbody', ownerDoc);
          parseMiniHtmlInto(htmlStr, tmp, ownerDoc);
          const nodes = [...tmp.children];
          const ref = el.nextElementSibling;
          nodes.forEach((n) => el.parentNode.insertBefore(n, ref));
        },
        remove: () => {
          if (el.parentNode) {
            const idx = el.parentNode.children.indexOf(el);
            if (idx >= 0) el.parentNode.children.splice(idx, 1);
            el.parentNode = null;
          }
        },
        cloneNode: (deep) => {
          const c = makeMiniElement(el.tagName.toLowerCase(), ownerDoc);
          attrs.forEach((v, k) => c.setAttribute(k, v));
          c.className = el.className;
          c.textContent = textVal;
          if (deep) {
            el.children.forEach((ch) => c.appendChild(ch.cloneNode(true)));
          }
          return c;
        },
        addEventListener: (ev, fn) => {
          if (!listeners.has(ev)) listeners.set(ev, []);
          listeners.get(ev).push(fn);
        },
        dispatchEvent: (ev) => {
          const evt = ev || { type: 'click' };
          evt.target = evt.target || el;
          evt.stopPropagation = evt.stopPropagation || (() => {});
          evt.preventDefault = evt.preventDefault || (() => {});
          let cur = el;
          while (cur) {
            const direct = evt.type === 'click' ? cur.onclick : evt.type === 'change' ? cur.onchange : null;
            if (typeof direct === 'function') direct.call(cur, evt);
            const ls = cur._listeners && cur._listeners.get(evt.type);
            if (ls) ls.forEach((fn) => fn.call(cur, evt));
            cur = cur.parentNode;
          }
        },
        _listeners: listeners,
        matches: (sel) => matchesMiniSelector(el, sel),
        closest: (sel) => {
          const parts = String(sel).split(',').map((s) => s.trim()).filter(Boolean);
          let cur = el;
          while (cur) {
            if (parts.some((p) => matchesMiniSelector(cur, p))) return cur;
            cur = cur.parentNode;
          }
          return null;
        },
        contains: (node) => {
          let cur = node;
          while (cur) {
            if (cur === el) return true;
            cur = cur.parentNode;
          }
          return false;
        },
        querySelectorAll: (sel) => {
          const out = [];
          const parts = String(sel).split(',').map((s) => s.trim()).filter(Boolean);
          const walk = (node) => {
            for (const ch of node.children) {
              if (parts.some((p) => matchesMiniSelector(ch, p))) out.push(ch);
              walk(ch);
            }
          };
          walk(el);
          return out;
        },
        querySelector: (sel) => el.querySelectorAll(sel)[0] || null,
        getBoundingClientRect: () => ({ top: 10, left: 10, right: 100, bottom: 40, width: 90, height: 30 }),
        scrollTo: () => {},
        scrollIntoView: () => {},
        focus: () => {},
        blur: () => {},
      };
      return el;
    }

    function matchesMiniSelector(el, sel) {
      if (!el || !sel) return false;
      const s = sel.trim();
      if (!s) return false;
      // Handle space-separated descendant selector (last two parts sufficient)
      if (/\s/.test(s)) {
        const tokens = s.split(/\s+/);
        const leaf = tokens[tokens.length - 1];
        if (!matchesMiniSelector(el, leaf)) return false;
        let anc = el.parentNode;
        for (let i = tokens.length - 2; i >= 0; i--) {
          while (anc && !matchesMiniSelector(anc, tokens[i])) anc = anc.parentNode;
          if (!anc) return false;
          anc = anc.parentNode;
        }
        return true;
      }
      // Parse tag#id.cls[attr=val]
      let rest = s;
      const attrMatches = [];
      rest = rest.replace(
        /\[([^\]=*^$]+)(?:\s*([*^$]?=)\s*(?:"([^"]*)"|'([^']*)'|([^\]]*)))?\]/g,
        (_, k, op, v1, v2, v3) => {
          const val = v1 !== undefined ? v1 : v2 !== undefined ? v2 : v3;
          attrMatches.push([k.trim(), op || '', val]);
          return '';
        }
      );
      const pseudoChecked = rest.includes(':checked');
      rest = rest.replace(/:checked/g, '');
      const idMatches = [];
      rest = rest.replace(/#([A-Za-z0-9_-]+)/g, (_, id) => {
        idMatches.push(id);
        return '';
      });
      const clsMatches = [];
      rest = rest.replace(/\.([A-Za-z0-9_-]+)/g, (_, c) => {
        clsMatches.push(c);
        return '';
      });
      const tagMatch = rest.trim().toUpperCase();
      if (tagMatch && el.tagName !== tagMatch) return false;
      for (const id of idMatches) if (el.id !== id) return false;
      for (const c of clsMatches) if (!el.classList.contains(c)) return false;
      if (pseudoChecked && !el.checked) return false;
      for (const [k, op, v] of attrMatches) {
        if (!op) {
          if (!el.hasAttribute(k)) return false;
        } else {
          const cur = el.getAttribute(k);
          if (cur === null) return false;
          if (op === '*=') {
            if (!cur.includes(v)) return false;
          } else if (op === '^=') {
            if (!cur.startsWith(v)) return false;
          } else if (op === '$=') {
            if (!cur.endsWith(v)) return false;
          } else if (cur !== v) {
            return false;
          }
        }
      }
      return true;
    }

    function parseMiniHtmlInto(html, parent, ownerDoc) {
      const stack = [parent];
      const tokenRe = /<(\/?)([A-Za-z0-9-]+)([^>]*)>|([^<]+)/g;
      const voidTags = new Set(['input', 'meta', 'br', 'hr', 'img']);
      let m;
      while ((m = tokenRe.exec(html))) {
        if (m[4] !== undefined) {
          const txt = m[4].replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"');
          if (txt && stack[stack.length - 1].children.length === 0) {
            stack[stack.length - 1].textContent += txt;
          }
          continue;
        }
        const isClose = m[1] === '/';
        const tag = m[2].toLowerCase();
        const attrStr = m[3] || '';
        if (isClose) {
          for (let i = stack.length - 1; i >= 1; i--) {
            if (stack[i].tagName.toLowerCase() === tag) {
              stack.length = i;
              break;
            }
          }
          continue;
        }
        const node = makeMiniElement(tag, ownerDoc);
        const attrRe = /([A-Za-z0-9_:-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;
        let am;
        while ((am = attrRe.exec(attrStr))) {
          const ak = am[1];
          if (ak === '/') continue;
          const av = am[2] !== undefined ? am[2] : am[3] !== undefined ? am[3] : am[4] !== undefined ? am[4] : '';
          node.setAttribute(ak, av);
        }
        stack[stack.length - 1].appendChild(node);
        if (!voidTags.has(tag) && !/\/\s*$/.test(attrStr)) {
          stack.push(node);
        }
      }
    }

    // 23.1 overlay.js: single-pass updateToolbarUI, cached allTableRowsMeta, batched renderVisibleRowBadges
    {
      const docListeners = new Map();
      const doc = {
        body: null,
        documentElement: null,
        activeElement: null,
        createElement: (tag) => makeMiniElement(tag, doc),
        getElementById: (id) => doc.documentElement.querySelector('#' + id),
        querySelector: (sel) => doc.documentElement.querySelector(sel),
        querySelectorAll: (sel) => doc.documentElement.querySelectorAll(sel),
        addEventListener: (ev, fn) => {
          if (!docListeners.has(ev)) docListeners.set(ev, []);
          docListeners.get(ev).push(fn);
        },
        dispatchEvent: (ev) => {
          const list = docListeners.get(ev.type) || [];
          list.forEach((fn) => fn(ev));
        },
      };
      doc.body = makeMiniElement('body', doc);
      doc.documentElement = makeMiniElement('html', doc);
      doc.documentElement.appendChild(doc.body);

      const dtWrap = makeMiniElement('div', doc);
      dtWrap.className = 'dataTables_wrapper';
      const tbl = makeMiniElement('table', doc);
      tbl.id = 'pt-file_table_list';
      const tbody = makeMiniElement('tbody', doc);
      tbl.appendChild(tbody);
      const metaRows = [
        { rowNo: '1', fileId: '201', fileNumber: 'F-201', subject: 'Work 201', createdBy: 'AE', createdOn: '01-01-2026' },
        { rowNo: '2', fileId: '202', fileNumber: 'F-202', subject: 'Work 202', createdBy: 'AE', createdOn: '02-01-2026' },
        { rowNo: '3', fileId: '203', fileNumber: 'F-203', subject: 'Work 203', createdBy: 'AE', createdOn: '03-01-2026' },
      ];
      metaRows.forEach((mr) => {
        const tr = makeMiniElement('tr', doc);
        tr.setAttribute('onclick', `callworkfiledetails(1,2,${mr.fileId})`);
        [mr.rowNo, mr.fileNumber, mr.subject, mr.createdBy, mr.createdOn].forEach((txt) => {
          const td = makeMiniElement('td', doc);
          td.textContent = txt;
          tr.appendChild(td);
        });
        tbody.appendChild(tr);
      });
      dtWrap.appendChild(tbl);
      doc.body.appendChild(dtWrap);

      let tbodyTrQueries = 0;
      const origTblQsa = tbl.querySelectorAll.bind(tbl);
      tbl.querySelectorAll = (sel) => {
        if (sel === 'tbody tr') tbodyTrQueries++;
        return origTblQsa(sel);
      };

      let getAllRowsBridgeCalls = 0;
      const storeWorks = {
        '201': {
          fileId: '201',
          fileNumber: 'F-201',
          subject: 'Work 201',
          scanned: true,
          updatedAt: 1000,
          projectDetails: { fetchedAt: 1000, asNo: 'AS-1', tsNo: 'TS-1', agreementNo: 'AG-1', agreementDate: '01-01-2026', shoDate: '01-01-2026', completionDate: '31-12-2026', contractor: { name: 'A' }, constituency: 'LAC1' },
          components: [{ componentLabel: 'Civil', activityName: 'Civil Work', bills: [{ kind: 'Part', status: 'Passed', grandTotal: '10000' }] }],
        },
        '202': {
          fileId: '202',
          fileNumber: 'F-202',
          subject: 'Work 202',
          scanned: false,
        },
        '203': {
          fileId: '203',
          fileNumber: 'F-203',
          subject: 'Work 203',
          scanned: false,
        },
      };
      let userDataReadCount = 0;
      const wrapUserDataSpy = (rec) => {
        if (!rec || rec._udSpied) return rec;
        let udVal = rec.userData || null;
        Object.defineProperty(rec, 'userData', {
          configurable: true,
          enumerable: true,
          get: () => {
            userDataReadCount++;
            return udVal;
          },
          set: (v) => {
            udVal = v;
          },
        });
        rec._udSpied = true;
        return rec;
      };
      wrapUserDataSpy(storeWorks['201']);

      let deferRaf = false;
      let rafSeq = 0;
      const pendingRafs = new Map();
      let canceledRafs = 0;
      let scrollToCalls = 0;
      let toolbarAligned = true;
      const ovPendingTimers = new Set();
      const ovSetTimeout = (fn, ms, ...args) => {
        const t = setTimeout(() => {
          ovPendingTimers.delete(t);
          fn(...args);
        }, ms);
        ovPendingTimers.add(t);
        return t;
      };
      const ovClearTimeout = (t) => {
        ovPendingTimers.delete(t);
        clearTimeout(t);
      };

      const ovSandbox = {
        console,
        URL,
        Date,
        Math,
        Intl,
        Set,
        Map,
        WeakMap,
        Array,
        Object,
        JSON,
        String,
        Number,
        Boolean,
        Error,
        Promise,
        RegExp,
        AbortController,
        setTimeout: ovSetTimeout,
        clearTimeout: ovClearTimeout,
        requestAnimationFrame: (fn) => {
          if (!deferRaf) {
            fn();
            return ++rafSeq;
          }
          const id = ++rafSeq;
          pendingRafs.set(id, fn);
          return id;
        },
        cancelAnimationFrame: (id) => {
          if (pendingRafs.delete(id)) canceledRafs++;
        },
        scrollY: 0,
        getComputedStyle: () => ({ overflowY: 'visible' }),
        scrollTo: () => {
          scrollToCalls++;
        },
        document: doc,
        window: null,
        MutationObserver: class {
          observe() {}
          disconnect() {}
        },
        CustomEvent: class {
          constructor(t, init) {
            this.type = t;
            this.detail = init && init.detail;
          }
        },
      };
      ovSandbox.window = ovSandbox;
      ovSandbox.self = ovSandbox;
      ovSandbox.globalThis = ovSandbox;
      vm.createContext(ovSandbox);
      runExtScriptInContext('shared.js', ovSandbox);
      runExtScriptInContext('work-analyzer.js', ovSandbox);
      runExtScriptInContext('extractor.js', ovSandbox);

      ovSandbox.__P3H__.extractor = {
        ...ovSandbox.__P3H__.extractor,
        syncBridgeCall: (action) => {
          if (action === 'dt:ensure') return { bridged: true, ok: true, result: { hasDt: true, newlyBound: true } };
          if (action === 'dt:getAllRows') {
            getAllRowsBridgeCalls++;
            return { bridged: true, ok: true, result: { hasDt: true, rows: metaRows.slice() } };
          }
          if (action === 'dt:setVisibleFileIds') return { bridged: true, ok: true };
          return { bridged: false };
        },
        fetchBatchWorksFromPortal: async (batch) => ({
          results: batch.map((r) => ({
            fileId: r.fileId,
            fileNumber: r.fileNumber,
            subject: r.subject,
            scanned: true,
            updatedAt: 2000,
            projectDetails: { fetchedAt: 2000, asNo: 'AS', tsNo: 'TS', agreementNo: 'AG', agreementDate: '01-01-2026', shoDate: '01-01-2026', completionDate: '31-12-2026', contractor: { name: 'B' }, constituency: 'LAC2' },
            components: [{ componentLabel: 'Electrical', activityName: 'Electrical Work', bills: [{ kind: 'Final', status: 'Paid', grandTotal: '25000' }] }],
          })),
          errors: [],
        }),
      };

      ovSandbox.__P3H__.db = {
        init: async () => {},
        reconcileArchiveStoresIfNeeded: async () => ({ movedToActive: 0, movedToArchived: 0 }),
        getCounts: async () => ({ activeCount: 2, archivedCount: 1, manualArchivedCount: 0, totalCount: 3 }),
        getSetting: async (_k, d) => d,
        getWorksByFileIds: async (ids) => {
          const worksByFileId = {};
          ids.forEach((id) => {
            if (storeWorks[id]) worksByFileId[id] = storeWorks[id];
          });
          return { worksByFileId };
        },
        putWorksBatch: async (recs) => {
          const recordsByFileId = {};
          recs.forEach((r) => {
            const rec = { ...r };
            storeWorks[r.fileId] = rec;
            recordsByFileId[r.fileId] = rec;
          });
          return { recordsByFileId };
        },
        getEffectiveUserFields: (rec) => ({
          extendedCompletionDate: '',
          workStatus: '',
          physicalProgress: null,
          progressHistory: [],
          totalFine: 0,
          isWorkManuallyArchived: false,
          isActivityManuallyArchived: false,
          manualArchive: null,
        }),
        normalizeUserData: (ud) => ud || {},
        normalizeExtensionEntry: (e) => e,
        resolveUserDataScope: (_w, k) => k || '',
        getWork: async (id) => storeWorks[id] || null,
        patchWorkUserTracking: async (fid) => storeWorks[fid],
        isSafeKey: (k) => k !== '__proto__',
        formatProgressTimestamp: () => '',
        formatOrdinal: (n) => `${n}th`,
        dmyToIso: (d) => d || '',
      };

      runExtScriptInContext('overlay.js', ovSandbox);
      await new Promise((r) => setTimeout(r, 25));

      const ovApi = ovSandbox.__P3H__.overlay;
      assert.equal(typeof ovApi.updateToolbarUI, 'function', '23.1 expected overlay.updateToolbarUI export');
      assert.equal(typeof ovApi.renderVisibleRowBadges, 'function', '23.1 expected overlay.renderVisibleRowBadges export');
      assert.equal(typeof ovApi.getAllTableRowsMeta, 'function', '23.1 expected overlay.getAllTableRowsMeta export');

      // A) Batch renderVisibleRowBadges (Set & Array) & unchanged innerHTML skip
      tbodyTrQueries = 0;
      ovApi.renderVisibleRowBadges(tbl, true, new Set(['201', '202']));
      assert.equal(tbodyTrQueries, 1, '23.1 renderVisibleRowBadges with Set must query tbody tr once');

      const badgeContainers = tbl.querySelectorAll('.p3h-cell-meta');
      assert.equal(badgeContainers.length, 3);
      const prevHtmlWrites = badgeContainers.map((c) => c._innerHtmlWrites);
      ovApi.renderVisibleRowBadges(tbl, true, new Set(['201', '202', '203']));
      assert.deepEqual(
        badgeContainers.map((c) => c._innerHtmlWrites),
        prevHtmlWrites,
        '23.1 renderVisibleRowBadges(force=true) must skip .innerHTML rewrite when badge markup is unchanged'
      );
      tbodyTrQueries = 0;
      ovApi.renderVisibleRowBadges(tbl, true, ['201', '202', '203']);
      assert.equal(tbodyTrQueries, 1, '23.1 batch renderVisibleRowBadges with Array must query tbody tr once');
      assert.deepEqual(
        badgeContainers.map((c) => c._innerHtmlWrites),
        prevHtmlWrites,
        '23.1 renderVisibleRowBadges(Array) must skip .innerHTML rewrite when badge markup is unchanged'
      );

      // B) runQueueScan queries tbody tr at most 1x per batch
      tbodyTrQueries = 0;
      const scanBtn = doc.getElementById('p3h-scan-btn');
      assert.ok(scanBtn, '23.1 scan button mounted');
      scanBtn.click ? scanBtn.click() : scanBtn.dispatchEvent({ type: 'click' });
      await new Promise((r) => setTimeout(r, 40));
      assert.ok(
        tbodyTrQueries <= 2,
        `23.1 runQueueScan queried tbody tr ${tbodyTrQueries} times for 1 batch of 2 works (expected <=2)`
      );

      // C) updateToolbarUI caches allTableRowsMeta, skips activity filter innerHTML when unchanged, avoids 11x matchesFilter
      const actSel = doc.getElementById('p3h-activity-filter');
      const actWritesBefore = actSel._innerHtmlWrites;
      const bridgeBefore = getAllRowsBridgeCalls;
      userDataReadCount = 0;
      ovApi.updateToolbarUI(tbl);
      ovApi.updateToolbarUI(tbl);
      assert.equal(
        getAllRowsBridgeCalls,
        bridgeBefore,
        '23.1 updateToolbarUI must cache allTableRowsMeta between p3h:dt:draw changes'
      );
      assert.equal(
        actSel._innerHtmlWrites,
        actWritesBefore,
        '23.1 updateToolbarUI must skip #p3h-activity-filter innerHTML rewrite when activity keys are unchanged'
      );
      assert.ok(
        userDataReadCount <= 8,
        `23.1 updateToolbarUI accessed rec.userData ${userDataReadCount} times for 2 calls (expected single-pass <=8)`
      );

      // Invalidate on p3h:dt:draw when rowCount changes
      metaRows.push({ rowNo: '4', fileId: '204', fileNumber: 'F-204', subject: 'Work 204', createdBy: 'AE', createdOn: '04-01-2026' });
      doc.dispatchEvent({ type: 'p3h:dt:draw', detail: JSON.stringify({ pageChanged: false, totalRows: 4 }) });
      ovApi.updateToolbarUI(tbl);
      assert.equal(
        getAllRowsBridgeCalls,
        bridgeBefore + 1,
        '23.1 p3h:dt:draw with changed totalRows should invalidate cachedAllRowsMeta'
      );

      // D) Coalesced scrollWorksTableToTop cancels superseded rAF and skips 50ms fallback when top-aligned
      deferRaf = true;
      scrollToCalls = 0;
      const toolbarEl = doc.getElementById('p3h-toolbar');
      toolbarEl.getBoundingClientRect = () => ({ top: toolbarAligned ? 12 : 300, left: 0, right: 100, bottom: 52, width: 100, height: 40 });
      doc.dispatchEvent({ type: 'p3h:dt:draw', detail: JSON.stringify({ pageChanged: true }) });
      doc.dispatchEvent({ type: 'p3h:dt:draw', detail: JSON.stringify({ pageChanged: true }) });
      assert.equal(canceledRafs, 1, '23.1 superseded pageChanged draw should cancel prior pending rAF');
      assert.equal(pendingRafs.size, 1, '23.1 only one pending rAF should remain');
      for (const [, fn] of pendingRafs) {
        pendingRafs.clear();
        fn();
      }
      assert.equal(scrollToCalls, 1, '23.1 initial rAF should scroll once');
      await new Promise((r) => setTimeout(r, 70));
      assert.equal(scrollToCalls, 1, '23.1 50ms fallback must skip redundant scrollWorksTableToTop when already top-aligned');

      // When shifted / unaligned within 50ms, fallback should fire once
      toolbarAligned = false;
      doc.dispatchEvent({ type: 'p3h:dt:draw', detail: JSON.stringify({ pageChanged: true }) });
      for (const [, fn] of pendingRafs) {
        pendingRafs.clear();
        fn();
      }
      const callsAfterInitial = scrollToCalls;
      await new Promise((r) => setTimeout(r, 70));
      assert.equal(scrollToCalls, callsAfterInitial + 1, '23.1 50ms fallback must re-run scrollWorksTableToTop when anchor shifted');

      // E) Delegated #p3h-drawer-body events: ensureDrawerElements tags bodyEl and click on #p3h-ud-add-ext works without per-render onclick
      const firstMetaBtn = tbl.querySelector('[data-open-drawer]');
      firstMetaBtn.dispatchEvent({ type: 'click', target: firstMetaBtn });
      await new Promise((r) => setTimeout(r, 15));
      const drawerBody = doc.getElementById('p3h-drawer-body');
      assert.ok(drawerBody, '23.1 expected #p3h-drawer-body');
      assert.equal(drawerBody.getAttribute('data-p3h-delegated'), '1', '23.1 expected data-p3h-delegated="1" on #p3h-drawer-body');
      const addExtBtn = drawerBody.querySelector('#p3h-ud-add-ext');
      assert.ok(addExtBtn, '23.1 expected #p3h-ud-add-ext inside drawer body');
      assert.equal(typeof addExtBtn.onclick, 'undefined', '23.1 delegated drawer body must not bind per-render .onclick on #p3h-ud-add-ext');
      addExtBtn.dispatchEvent({ type: 'click', target: addExtBtn });
      assert.equal(drawerBody.querySelectorAll('.p3h-ext-row').length, 1, '23.1 delegated click on #p3h-ud-add-ext should append extension row');
      for (const t of Array.from(ovPendingTimers)) ovClearTimeout(t);
    }

    // 23.2 register.js: precomputed row indexes (_searchHaystack, _isoDates, _constituencySet) & surgical row/expand toggles
    {
      const wMulti = {
        fileId: '901',
        fileNumber: 'F-901/2026',
        subject: 'Campus Renovation',
        scanned: true,
        projectDetails: {
          fetchedAt: 1000,
          asNo: 'AS-901',
          asDate: '05-01-2026',
          tsNo: 'TS-901',
          tsDate: '10-01-2026',
          agreementNo: 'AG-901',
          agreementDate: '15-02-2026',
          contractorSignedDate: '16-02-2026',
          shoDate: '20-02-2026',
          completionDate: '20-08-2026',
          agreedPac: '500000',
          constituency: 'Nemom, Kovalam',
          contractor: { name: 'Alpha Builders' },
        },
        components: [
          {
            activityName: 'Civil Work',
            activityKey: 'civil',
            estimateCode: 'EST-C1',
            hasPostTender: true,
            hasEBillStage: true,
            details: {
              fetchedAt: 1000,
              agreementDate: '15-02-2026',
              shoDate: '20-02-2026',
              completionDate: '20-08-2026',
              asDate: '05-01-2026',
              tsDate: '10-01-2026',
              constituency: 'Nemom',
              contractor: { name: 'Alpha Builders' },
            },
            bills: [{ billTypeAndNo: 'Part 1', kind: 'Part', status: 'Passed', grandTotal: '120000' }],
          },
          {
            activityName: 'Electrical Work',
            activityKey: 'elec',
            estimateCode: 'EST-E1',
            hasPostTender: true,
            hasEBillStage: true,
            details: {
              fetchedAt: 1000,
              agreementDate: '01-03-2026',
              shoDate: '05-03-2026',
              completionDate: '05-09-2026',
              asDate: '05-01-2026',
              tsDate: '10-01-2026',
              constituency: 'Kovalam',
              contractor: { name: 'Beta Electricals' },
            },
            bills: [],
          },
        ],
      };
      const wSimple = {
        fileId: '902',
        fileNumber: 'F-902/2026',
        subject: 'Solar Roof',
        scanned: true,
        projectDetails: {
          fetchedAt: 1000,
          asDate: '02-01-2026',
          tsDate: '06-01-2026',
          agreementDate: '10-04-2026',
          shoDate: '12-04-2026',
          completionDate: '12-10-2026',
          agreedPac: '90000',
          constituency: 'Kazhakootam',
          contractor: { name: 'SunTech' },
        },
        components: [{ activityName: 'Solar PV', activityKey: 'solar', bills: [] }],
      };

      const fileRow = register.buildRegisterRow(wMulti, 0, '01-06-2026');
      assert.equal(typeof fileRow._searchHaystack, 'string');
      assert.ok(fileRow._constituencySet instanceof Set, '23.2 buildRegisterRow must set _constituencySet');
      assert.equal(fileRow._constituencySet.has('Nemom'), true);
      assert.equal(fileRow._constituencySet.has('Kovalam'), true);
      assert.ok(fileRow._isoDates && typeof fileRow._isoDates === 'object', '23.2 buildRegisterRow must set _isoDates');
      assert.equal(fileRow._isoDates.asDate, '2026-01-05');
      assert.equal(fileRow._isoDates.tsDate, '2026-01-10');
      assert.ok(fileRow.activityRows[0]._constituencySet instanceof Set, '23.2 buildActivitySubRow must set _constituencySet');
      assert.equal(fileRow.activityRows[0]._isoDates.agreementDate, '2026-02-15');
      assert.equal(fileRow.activityRows[1]._isoDates.agreementDate, '2026-03-01');

      const actRows = register.buildActivityRegisterRows([wMulti, wSimple], 'all', '01-06-2026');
      assert.equal(actRows.length, 3);
      assert.ok(actRows[0]._isoDates && actRows[0]._constituencySet instanceof Set);

      assert.equal(register.filterRegisterRows(actRows, { constituency: ['Kovalam'] }).length, 1);
      assert.equal(register.filterRegisterRows(actRows, { activity: ['Electrical Work'] }).length, 1);
      assert.equal(register.filterRegisterRows(actRows, { contractor: ['SunTech'] }).length, 1);
      assert.equal(
        register.filterRegisterRows(actRows, { dateField: 'agreementDate', dateFrom: '2026-03-01', dateTo: '2026-04-30' }).length,
        2
      );
      const sortedPac = register.sortRegisterRows(actRows, 'fileNumber', 'desc');
      assert.equal(sortedPac[0].fileNumber, 'F-902/2026');

      // DOM surgical exclusion + expand toggle test
      const regDoc = {
        body: null,
        documentElement: null,
        activeElement: null,
        createElement: (tag) => makeMiniElement(tag, regDoc),
        getElementById: (id) => regDoc.body.querySelector('#' + id),
        querySelector: (sel) => regDoc.body.querySelector(sel),
        querySelectorAll: (sel) => regDoc.body.querySelectorAll(sel),
        addEventListener: () => {},
      };
      regDoc.body = makeMiniElement('body', regDoc);
      regDoc.documentElement = makeMiniElement('html', regDoc);
      regDoc.documentElement.appendChild(regDoc.body);

      const regSandbox = {
        console,
        URL,
        Date,
        Math,
        Intl,
        Set,
        Map,
        WeakMap,
        Array,
        Object,
        JSON,
        String,
        Number,
        Boolean,
        Error,
        Promise,
        RegExp,
        setTimeout,
        clearTimeout,
        innerWidth: 1280,
        innerHeight: 800,
        addEventListener: () => {},
        removeEventListener: () => {},
        document: regDoc,
        window: null,
      };
      regSandbox.window = regSandbox;
      regSandbox.self = regSandbox;
      regSandbox.globalThis = regSandbox;
      vm.createContext(regSandbox);
      runExtScriptInContext('shared.js', regSandbox);
      runExtScriptInContext('work-analyzer.js', regSandbox);
      runExtScriptInContext('extractor.js', regSandbox);
      regSandbox.__P3H__.db = {
        getSetting: async (k, d) => (k === 'register_view_mode' ? 'file' : k === 'register_scope' ? 'all' : d),
        setSetting: async () => {},
        getCounts: async () => ({ activeCount: 2, archivedCount: 0, manualArchivedCount: 0, totalCount: 2 }),
        getWorksByScope: async () => [wMulti, wSimple],
        getEffectiveUserFields: () => ({
          extendedCompletionDate: '',
          extensionOrder: 0,
          totalFine: 0,
          extensionsSummary: '',
          workStatus: '',
          physicalProgress: null,
          progressHistory: [],
          lastProgressUpdatedAt: '',
          progressHistorySummary: '',
          isWorkManuallyArchived: false,
          isActivityManuallyArchived: false,
          manualArchive: null,
        }),
        normalizeUserData: (ud) => ud || {},
        formatOrdinal: (n) => `${n}th`,
        formatProgressTimestamp: () => '',
        resolveUserDataScope: (_w, k) => k || '',
      };
      runExtScriptInContext('register.js', regSandbox);

      const regApi = regSandbox.__P3H__.register;
      await regApi.open();
      const tbodyEl = regDoc.getElementById('p3h-reg-tbody');
      const theadEl = regDoc.getElementById('p3h-reg-thead');
      const tbodyWritesAfterOpen = tbodyEl._innerHtmlWrites;
      const theadWritesAfterOpen = theadEl._innerHtmlWrites;

      // 1) Row exclusion checkbox toggle must not rewrite tbody/thead innerHTML
      const rowChk = tbodyEl.querySelector('.p3h-row-inc-chk');
      assert.ok(rowChk, '23.2 expected row inclusion checkbox');
      rowChk.checked = false;
      rowChk.dispatchEvent({ type: 'change', target: rowChk });
      assert.equal(tbodyEl._innerHtmlWrites, tbodyWritesAfterOpen, '23.2 row exclusion must not rewrite tbody.innerHTML');
      assert.equal(theadEl._innerHtmlWrites, theadWritesAfterOpen, '23.2 row exclusion must not rewrite thead.innerHTML');
      assert.equal(rowChk.closest('tr').classList.contains('p3h-row-excluded'), true);

      // 2) Select-all checkbox toggle must not rewrite tbody/thead innerHTML
      const selAll = theadEl.querySelector('#p3h-reg-select-all');
      assert.ok(selAll, '23.2 expected select-all checkbox');
      selAll.checked = false;
      selAll.dispatchEvent({ type: 'change', target: selAll });
      assert.equal(tbodyEl._innerHtmlWrites, tbodyWritesAfterOpen, '23.2 select-all uncheck must not rewrite tbody.innerHTML');
      assert.equal(theadEl._innerHtmlWrites, theadWritesAfterOpen, '23.2 select-all uncheck must not rewrite thead.innerHTML');
      assert.equal(tbodyEl.querySelectorAll('tr.p3h-row-excluded').length, 2);

      selAll.checked = true;
      selAll.dispatchEvent({ type: 'change', target: selAll });
      assert.equal(tbodyEl._innerHtmlWrites, tbodyWritesAfterOpen, '23.2 select-all check must not rewrite tbody.innerHTML');
      assert.equal(tbodyEl.querySelectorAll('tr.p3h-row-excluded').length, 0);

      // 3) File-wise expand/collapse button must not rewrite tbody/thead innerHTML
      const expBtn = tbodyEl.querySelector('[data-toggle-act="901"]');
      assert.ok(expBtn, '23.2 expected File-wise expand button');
      expBtn.dispatchEvent({ type: 'click', target: expBtn });
      assert.equal(tbodyEl._innerHtmlWrites, tbodyWritesAfterOpen, '23.2 File-wise expand must not rewrite tbody.innerHTML');
      assert.equal(theadEl._innerHtmlWrites, theadWritesAfterOpen, '23.2 File-wise expand must not rewrite thead.innerHTML');
      assert.equal(tbodyEl.querySelectorAll('tr.p3h-activity-row').length, 2, '23.2 expected 2 child activity rows inserted');

      expBtn.dispatchEvent({ type: 'click', target: expBtn });
      assert.equal(tbodyEl._innerHtmlWrites, tbodyWritesAfterOpen, '23.2 File-wise collapse must not rewrite tbody.innerHTML');
      assert.equal(tbodyEl.querySelectorAll('tr.p3h-activity-row').length, 0, '23.2 expected child activity rows removed');

      regApi.close();
    }
  }

  // ---------------------------------------------------------------------------
  // 24. Batch 5: RE Modal O(1) Row DOM, Search/Persist Debounce & CSS Compositing
  // ---------------------------------------------------------------------------
  {
    const makeDevTableHtml = (rows) => {
      const body = rows
        .map(
          (r) => `
            <tr><td rowspan="3">${r.slNo}</td><td>${r.specCode}</td><td>nos</td><td><a id="add${r.headspecid}">Remark</a></td></tr>
            <tr><td colspan="16">${r.desc}</td></tr>
            <tr>
              <td>${Number(r.dprQty).toFixed(3)}</td><td>100.00</td><td>${(r.dprQty * 100).toFixed(2)}</td><td>N.A</td><td>N.A</td>
              <td>${Number(r.reExecQty).toFixed(3)}</td><td>${Number(r.reTbeQty).toFixed(3)}</td><td>${Number(r.reTotalQty).toFixed(3)}</td><td>100.00</td><td>${(r.reTotalQty * 100).toFixed(2)}</td>
              <td>0.00</td><td>0.00</td><td>N.A</td><td>N.A</td><td>N.A</td><td>0.00</td>
            </tr>`
        )
        .join('');
      return `<table id="pt-specifications"><tbody>${body}</tbody></table>`;
    };

    // 24.1 re-batch.js O(1) rowDomBySpecId filtering/selection & search debounce
    {
      const headings = [{ headId: '100', orderNo: '1', name: 'Head A' }];
      const items = Array.from({ length: 10 }, (_, idx) => {
        const i = idx + 1;
        const tbe = i <= 5 ? 10 : 0;
        const exec = i <= 5 ? 0 : 10;
        return {
          headspecid: String(9000 + i),
          slNo: String(i),
          specCode: `1.${i}`,
          desc: i === 1 ? 'Brickwork item 1' : `Plastering item ${i}`,
          qtyText: '10 nos',
          rateText: '@ 100.00',
          amount: 1000,
          dprQty: 10,
          reExecQty: exec,
          reTbeQty: tbe,
          reTotalQty: 10,
        };
      });
      const html = buildRePageHtml({ reEstId: '999', headings, activeHeadId: '100', items });
      const devHtml = makeDevTableHtml(items);
      const h = createReModalHarness({
        initialHtml: html,
        initialHeadId: '100',
        testConfig: { bgPreSyncDelayMs: 25, reSearchDebounceMs: 15 },
        postFormImpl: async (ep) => {
          if (ep === 're_deviation_statement.pro') return devHtml;
          if (ep === 'showApprovedHeadingList.pro') return '<table id="pt-specifications2"></table>';
          if (ep === 'revised_estimation.pro') return '<input type="hidden" id="estEditId" value="23021474307">';
          return '<table id="pt-specifications"></table>';
        },
      });
      try {
        h.openModal();
        const viewFilter = h.doc.getElementById('p3h-re-view-filter');
        const searchInput = h.doc.getElementById('p3h-re-search');
        for (let w = 0; w < 50 && viewFilter.disabled; w++) {
          await new Promise((r) => setTimeout(r, 10));
        }
        assert.equal(viewFilter.disabled, false, '24.1 expected initial helpers to load');

        const rows = h.doc.querySelectorAll('#p3h-re-tbody tr[data-specid]');
        assert.equal(rows.length, 10, '24.1 expected 10 rendered rows');
        const cbs = rows.map((r) => r.querySelector('.p3h-re-cb'));

        let trQuerySelectorCount = 0;
        for (const tr of rows) {
          const origQs = tr.querySelector.bind(tr);
          const origQsa = tr.querySelectorAll.bind(tr);
          tr.querySelector = (sel) => {
            trQuerySelectorCount++;
            return origQs(sel);
          };
          tr.querySelectorAll = (sel) => {
            trQuerySelectorCount++;
            return origQsa(sel);
          };
        }

        viewFilter.value = 'tbe_gt_0';
        viewFilter.dispatchEvent({ type: 'change', target: viewFilter });
        assert.equal(rows.filter((r) => r.style.display !== 'none').length, 5, '24.1 tbe_gt_0 filter should show 5 rows');

        viewFilter.value = 'all';
        viewFilter.dispatchEvent({ type: 'change', target: viewFilter });
        assert.equal(rows.filter((r) => r.style.display !== 'none').length, 10, '24.1 all filter should show 10 rows');

        cbs[0].checked = true;
        cbs[0].dispatchEvent({ type: 'click', target: cbs[0], shiftKey: false });
        cbs[3].checked = true;
        cbs[3].dispatchEvent({ type: 'click', target: cbs[3], shiftKey: true });
        assert.equal(
          cbs.slice(0, 4).every((c) => c.checked) && !cbs[4].checked,
          true,
          '24.1 Shift+Click should select rows 0..3'
        );

        searchInput.value = 'Brickwork';
        searchInput.dispatchEvent({ type: 'input', target: searchInput });
        assert.equal(
          rows.filter((r) => r.style.display !== 'none').length,
          10,
          '24.1 search must debounce and NOT filter synchronously on keystroke'
        );
        await new Promise((r) => setTimeout(r, 35));
        assert.equal(
          rows.filter((r) => r.style.display !== 'none').length,
          1,
          '24.1 debounced search should filter to matching Brickwork row'
        );

        assert.equal(trQuerySelectorCount, 0, '24.1 filtering and selection updates must not call tr.querySelector/All');
      } finally {
        h.cleanup();
      }
    }

    // 24.2 re-batch.js single-row TBE patch + coalesced persistHelperBundle
    {
      const headings = [{ headId: '100', orderNo: '1', name: 'Head A' }];
      const items = [1, 2, 3].map((i) => ({
        headspecid: String(9100 + i),
        slNo: String(i),
        specCode: `1.${i}`,
        desc: `Item ${i}`,
        qtyText: '10 nos',
        rateText: '@ 100.00',
        amount: 1000,
        dprQty: 10,
        reExecQty: 0,
        reTbeQty: 10,
        reTotalQty: 10,
      }));
      const html = buildRePageHtml({ reEstId: '999', headings, activeHeadId: '100', items });
      const devHtml = makeDevTableHtml(items);
      const putCalls = [];
      const savedQtyBySpec = new Map();
      const dbSpy = {
        ...db,
        getReHelperBundle: async () => null,
        putReHelperBundle: async (serialized) => {
          putCalls.push(serialized);
          return { ok: true };
        },
      };
      const h = createReModalHarness({
        initialHtml: html,
        initialHeadId: '100',
        testConfig: { bgPreSyncDelayMs: 25, reSearchDebounceMs: 15, persistDebounceMs: 25 },
        dbOverride: dbSpy,
        postFormImpl: async (ep, params) => {
          if (ep === 're_deviation_statement.pro') return devHtml;
          if (ep === 'showApprovedHeadingList.pro') return '<table id="pt-specifications2"></table>';
          if (ep === 'revised_estimation.pro') return '<input type="hidden" id="estEditId" value="23021474307">';
          if (ep === 'call_to_be_executed.pro') {
            const sid = String((params && params.headspecid) || '');
            if (savedQtyBySpec.has(sid)) {
              return `
                <table id="pt-measurement"><tbody id="head_measure_tbody">
                  <tr class="pt-measure-item"><td><input type="checkbox" class="measurementcheckboxes" name="measurementcheckbox" value="m_${sid}"></td><td><a class="pt-dropdown-toggle">1</a></td></tr>
                </tbody></table>
                <span id="measrementTotal">${savedQtyBySpec.get(sid).toFixed(3)}</span>
              `;
            }
            return `<form id="estimation_measurement"><input name="itemHeadDesc"><button onclick="save_re_to_be_executed('${sid}')">Save</button></form>`;
          }
          if (ep === 'save_re_to_be_executed.pro') {
            const sid = String((params && params.headspecid) || '');
            const qty = Number((params && (params.grandtotal || params['measureList[1].itemQty'])) || 0);
            savedQtyBySpec.set(sid, qty);
            return JSON.stringify({
              busstatus: 'T',
              message: 'Saved',
              specid: sid,
              curheadid: '100',
              estheadspecid: sid,
              url: 'call_to_be_executed.pro',
            });
          }
          return '<table id="pt-specifications"></table>';
        },
      });
      try {
        h.openModal();
        const viewFilter = h.doc.getElementById('p3h-re-view-filter');
        for (let w = 0; w < 50 && (viewFilter.disabled || h.doc.querySelectorAll('.p3h-re-item-helper').length < 3); w++) {
          await new Promise((r) => setTimeout(r, 10));
        }
        await new Promise((r) => setTimeout(r, 30));
        putCalls.length = 0;

        const helpers = h.doc.querySelectorAll('.p3h-re-item-helper');
        assert.equal(helpers.length, 3, '24.2 expected 3 inline .p3h-re-item-helper elements');
        const item3Helper = helpers[2];
        const origDesc =
          Object.getOwnPropertyDescriptor(item3Helper, 'innerHTML') ||
          Object.getOwnPropertyDescriptor(MiniElement.prototype, 'innerHTML');
        let item3HelperWrites = 0;
        Object.defineProperty(item3Helper, 'innerHTML', {
          configurable: true,
          get() {
            return origDesc.get.call(item3Helper);
          },
          set(val) {
            item3HelperWrites++;
            origDesc.set.call(item3Helper, val);
          },
        });

        const inp1 = h.doc.querySelector('tr.p3h-re-row[data-specid="9101"] .p3h-re-tbe-input');
        const inp2 = h.doc.querySelector('tr.p3h-re-row[data-specid="9102"] .p3h-re-tbe-input');
        const row2 = h.doc.querySelector('tr.p3h-re-row[data-specid="9102"]');
        inp1.value = '4';
        inp1.dispatchEvent({ type: 'keydown', key: 'Enter', target: inp1 });
        inp2.value = '6';
        inp2.dispatchEvent({ type: 'keydown', key: 'Enter', target: inp2 });

        for (let t = 0; t < 120 && !row2.classList.contains('p3h-re-row-deleted'); t++) {
          await Promise.resolve();
        }
        assert.equal(row2.classList.contains('p3h-re-row-deleted'), true, '24.2 expected both TBE edits to complete');
        assert.equal(item3HelperWrites, 0, '24.2 untouched item #3 inline helper innerHTML must not be rewritten');
        assert.equal(
          putCalls.length,
          0,
          '24.2 putReHelperBundle must be debounced/coalesced rather than called immediately per edit'
        );

        await new Promise((r) => setTimeout(r, 40));
        h.closeModal();
        assert.equal(putCalls.length, 1, '24.2 rapid edits must flush in 1 coalesced putReHelperBundle write');
        const devMap = new Map(putCalls[0].devBySpecId);
        assert.equal(devMap.get('9101').reTbeQty, 4, '24.2 coalesced bundle must contain item 9101 TBE=4');
        assert.equal(devMap.get('9102').reTbeQty, 6, '24.2 coalesced bundle must contain item 9102 TBE=6');
      } finally {
        h.cleanup();
      }
    }

    // 24.3 overlay.css containment, @media print override, deduped .p3h-re-pill-err, compositor progress animations
    {
      const css = readExtSourceCached('overlay.css');
      assert.match(
        css,
        /(\.p3h-re-table\s+tbody\s+tr|\.p3h-re-row)[^{]*\{[^}]*contain\s*:\s*layout\s+style/s,
        '24.3 .p3h-re-table tbody tr / .p3h-re-row must specify contain: layout style'
      );
      assert.match(
        css,
        /(\.p3h-re-table\s+tbody\s+tr|\.p3h-re-row)[^{]*\{[^}]*content-visibility\s*:\s*auto/s,
        '24.3 .p3h-re-table tbody tr / .p3h-re-row must specify content-visibility: auto'
      );
      assert.match(
        css,
        /@media\s+print\s*\{[\s\S]*content-visibility\s*:\s*visible\s*!important/,
        '24.3 @media print must override content-visibility: visible !important'
      );
      assert.match(
        css,
        /\.p3h-reg-table\s+tbody\s+tr[^{]*\{[^}]*contain\s*:\s*layout\s+style/s,
        '24.3 .p3h-reg-table tbody tr must specify contain: layout style'
      );
      assert.equal(
        (css.match(/\.p3h-re-pill-err\b/g) || []).length,
        1,
        '24.3 .p3h-re-pill-err selector block must appear only once'
      );
      const progFillMatch = css.match(/\.p3h-re-progress-fill\s*\{([^}]*)\}/);
      assert.ok(progFillMatch, '24.3 expected .p3h-re-progress-fill rule');
      assert.match(progFillMatch[1], /transform[^;]*scaleX|transition\s*:[^;]*transform/, '24.3 .p3h-re-progress-fill must animate via transform (scaleX)');
      assert.equal(/transition\s*:[^;]*\bwidth\b/.test(progFillMatch[1]), false, '24.3 .p3h-re-progress-fill must NOT transition width');

      const syncFillMatch = css.match(/\.p3h-re-sync-bar-fill\s*\{([^}]*)\}/);
      assert.ok(syncFillMatch, '24.3 expected .p3h-re-sync-bar-fill rule');
      assert.match(syncFillMatch[1], /transform[^;]*scaleX|transition\s*:[^;]*transform/, '24.3 .p3h-re-sync-bar-fill must animate via transform (scaleX)');
      assert.equal(/transition\s*:[^;]*\bwidth\b/.test(syncFillMatch[1]), false, '24.3 .p3h-re-sync-bar-fill must NOT transition width');

      const indetKfMatch = css.match(/@keyframes\s+p3h-re-indeterminate\s*\{([\s\S]*?\}\s*\})/);
      assert.ok(indetKfMatch, '24.3 expected @keyframes p3h-re-indeterminate');
      assert.match(indetKfMatch[1], /\btransform\s*:/, '24.3 .p3h-re-pbar-indeterminate must animate transform');
      assert.equal(/background-position/.test(indetKfMatch[1]), false, '24.3 .p3h-re-pbar-indeterminate must NOT animate background-position');
    }
  }

  // ---------------------------------------------------------------------------
  // 25.F Active-Project-First IDB Hydration & resolveReWorkContext preExtracted
  // ---------------------------------------------------------------------------
  {
    const makeEmptyCache25F = () => ({
      byHeadingKey: new Map(),
      pendingAeByActivityId: new Map(),
      pendingEntriesAeByActivityId: new Map(),
      dprTotalsByDprEstId: new Map(),
      specByHeadingKey: new Map(),
    });

    // 25.F.1 Cold miss with active reEstId calls getReHelperBundles('999') and skips getAllReHelperBundles()
    {
      const getByProjectCalls = [];
      let getAllCalls = 0;
      const resMiss = await reBatch.hydrateReHelperCacheFromDb({
        cache: makeEmptyCache25F(),
        reEstId: '999',
        dbApi: {
          getReHelperBundles: async (id) => {
            getByProjectCalls.push(id);
            return [];
          },
          getAllReHelperBundles: async () => {
            getAllCalls++;
            return [];
          },
        },
      });
      assert.equal(resMiss.ok, true);
      assert.equal(resMiss.hydratedCount, 0);
      assert.deepEqual(getByProjectCalls, ['999'], '25.F expected getReHelperBundles("999") on cold miss');
      assert.equal(getAllCalls, 0, '25.F must NOT call getAllReHelperBundles() when active reEstId is known (miss)');
    }

    // 25.F.2 Cache hit with active reEstId calls getReHelperBundles('999') and skips getAllReHelperBundles()
    {
      const getByProjectCalls = [];
      let getAllCalls = 0;
      const cacheHit = makeEmptyCache25F();
      const serializedRec = reBatch.serializeBundle({
        cacheKey: '999|100',
        fetchedAt: Date.now(),
        context: { reEstId: '999', headId: '100', activityId: '701', dprEstId: '801' },
        hasDevSource: true,
        hasMbookSource: true,
        devBySpecId: new Map([['501', { headspecid: '501', dprQty: 5, reTbeQty: 2 }]]),
        devBySlAndCode: new Map(),
        mbookTotalsBySpecId: new Map([['501', 3]]),
        mbookPendingBySpecId: new Map(),
        mbookPendingEntriesBySpecId: new Map(),
        dprTotals: { ok: true, grandDprTotal: 100 },
      });
      const resHit = await reBatch.hydrateReHelperCacheFromDb({
        cache: cacheHit,
        reEstId: '999',
        dbApi: {
          getReHelperBundles: async (id) => {
            getByProjectCalls.push(id);
            return [serializedRec];
          },
          getAllReHelperBundles: async () => {
            getAllCalls++;
            return [serializedRec];
          },
        },
      });
      assert.equal(resHit.ok, true);
      assert.equal(resHit.hydratedCount, 1);
      assert.equal(cacheHit.byHeadingKey.has('999|100'), true);
      assert.deepEqual(getByProjectCalls, ['999'], '25.F expected getReHelperBundles("999") on hit');
      assert.equal(getAllCalls, 0, '25.F must NOT call getAllReHelperBundles() when active reEstId is known (hit)');
    }

    // 25.F.3 resolveReWorkContext(doc, bridgeCtx, preExtracted) uses preExtracted without scanning #pt-specifications rows
    {
      const doc25F = parseMiniHtml(`
        <div>
          <ul id="pt-side-menu-full">
            <li>
              <span>work</span>
              <ul>
                <li>
                  <span>Electrical Work[PWD/BLDG/EST/93382/2021_17_1_1]</span>
                  <ul>
                    <li><a onclick="call_basicestimation('tok','8001')">DPR</a></li>
                    <li><a onclick="callembook('7001')">eMbook</a></li>
                  </ul>
                </li>
              </ul>
            </li>
          </ul>
          <div id="pt-heading">
            <h6 class="heading">[ PWD/BLDG/EST/93382/2021_17_1_1/RE 1 ] Work</h6>
          </div>
          <div id="pt-parent">
            <input type="hidden" id="estEditId" value="5001">
            <div class="pt-left-est">
              <div class="pt-number-scroll">
                <a onclick="re_change_heading('777')" class="active">
                  <input type="hidden" id="headorderNo777" value="3">
                  <b class="num">3</b><span class="text">DOM Heading</span>
                </a>
              </div>
            </div>
            <table id="pt-specifications">
              <tbody>
                <tr class="current-specification"><td colspan="4"><div class="sp-heading">DOM Heading</div></td></tr>
              </tbody>
            </table>
          </div>
        </div>
      `);

      const origQsa = doc25F.querySelectorAll.bind(doc25F);
      let specRowScans = 0;
      doc25F.querySelectorAll = (sel) => {
        if (String(sel).includes('#pt-specifications')) {
          specRowScans++;
          throw new Error('resolveReWorkContext scanned #pt-specifications despite preExtracted');
        }
        return origQsa(sel);
      };

      const ctxPre = reBatch.resolveReWorkContext(
        doc25F,
        { gestId: '999', curHeadId: '777', selTab: 'AH', selItem: '' },
        { headId: '777', headingName: 'Pre Heading Name', isExtraHead: false, items: [{ headspecid: '111' }] }
      );
      assert.equal(specRowScans, 0, '25.F.3 must NOT scan #pt-specifications when preExtracted is provided');
      assert.equal(ctxPre.headingName, 'Pre Heading Name', '25.F.3 expected headingName from preExtracted');
      assert.equal(ctxPre.headId, '777');
    }
  }
}
