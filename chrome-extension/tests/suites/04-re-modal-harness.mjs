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
  // 18.F RE Heading Switch & Bridge Timing Regression Tests
  // ---------------------------------------------------------------------------
  {
    const fs = require('node:fs');
    const path = require('node:path');
    const { fileURLToPath } = require('node:url');
    const vm = require('node:vm');
    const extDir = ctx.extDir;

    const s18fResults = [];
    const run18fCase = async (name, fn) => {
      try {
        await fn();
        s18fResults.push({ name, ok: true });
      } catch (err) {
        s18fResults.push({ name, ok: false, error: err && err.message ? err.message : String(err) });
      }
    };

    // Helper: create a fresh page-bridge.js VM context with controllable #pt-specifications and a.active
    const createBridgeVm = () => {
      const bridgeListeners = {};
      const dispatchedEvents = [];
      const docEventListeners = new Map();
      const asyncWaiters = new Map();
      let specRowIds = ['td-old'];
      let activeLinkOnclick = "re_change_heading('100')";
      const spec2El = { id: 'pt-specifications2', updatedFlag: false, textContent: '' };

      const jqFn = (target) => ({
        on: (ev, fn) => {
          if (!docEventListeners.has(target)) docEventListeners.set(target, new Map());
          const byEv = docEventListeners.get(target);
          if (!byEv.has(ev)) byEv.set(ev, new Set());
          byEv.get(ev).add(fn);
        },
        off: (ev, fn) => {
          const byEv = docEventListeners.get(target);
          if (byEv && byEv.has(ev)) byEv.get(ev).delete(fn);
        },
      });
      jqFn.active = 0;

      const sandboxDoc = {
        querySelector: (sel) => {
          if (sel === '#pt-specifications2') return spec2El;
          if (sel === '.pt-left-est .pt-number-scroll a.active') {
            return { getAttribute: (n) => (n === 'onclick' ? activeLinkOnclick : null) };
          }
          return null;
        },
        querySelectorAll: (sel) => {
          if (sel === '#pt-specifications tr') {
            return specRowIds.map((id) => ({ getAttribute: (n) => (n === 'id' ? id : null) }));
          }
          return [];
        },
        getElementById: (id) =>
          id === 'headorderNo100' || id === 'headorderNo200' ? { id } : null,
        addEventListener: (name, fn) => {
          bridgeListeners[name] = fn;
        },
        dispatchEvent: (ev) => {
          dispatchedEvents.push(ev);
          if (ev && ev.type === 'p3h:bridge:res' && typeof ev.detail === 'string') {
            try {
              const parsed = JSON.parse(ev.detail);
              const waiter = asyncWaiters.get(parsed.id);
              if (waiter) {
                asyncWaiters.delete(parsed.id);
                waiter(parsed);
              }
            } catch (_e) {}
          }
        },
      };

      const fireAjaxStop = () => {
        const byEv = docEventListeners.get(sandboxDoc);
        const handlers = byEv && byEv.get('ajaxStop') ? Array.from(byEv.get('ajaxStop')) : [];
        for (const fn of handlers) fn();
      };

      const sandbox = {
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
        setTimeout,
        clearTimeout,
        setInterval,
        clearInterval,
        CustomEvent: class {
          constructor(type, init) {
            this.type = type;
            this.detail = init && init.detail;
          }
        },
        document: sandboxDoc,
        window: {
          CURHEADID: '100',
          SELTAB: 'AH',
          SELITEM: '',
          jQuery: jqFn,
          checkMeasurementTabExists: () => '0',
          re_change_heading: () => {},
          call_left_spec_list: () => {},
        },
      };
      vm.createContext(sandbox);
      runExtScriptInContext('page-bridge.js', sandbox);

      let seq = 0;
      const callBridgeAsync = (action, payload) => {
        const reqId = `s18f_${++seq}`;
        return new Promise((resolve, reject) => {
          const timer = setTimeout(() => {
            asyncWaiters.delete(reqId);
            reject(new Error(`Timed out waiting for ${action}`));
          }, 2000);
          asyncWaiters.set(reqId, (parsed) => {
            clearTimeout(timer);
            resolve(parsed);
          });
          bridgeListeners['p3h:bridge:req']({
            detail: JSON.stringify({ id: reqId, action, payload }),
          });
        });
      };

      return {
        sandbox,
        jqFn,
        bridgeListeners,
        dispatchedEvents,
        fireAjaxStop,
        callBridgeAsync,
        setSpecRowIds: (ids) => {
          specRowIds = ids.slice();
        },
        getSpecRowIds: () => specRowIds.slice(),
        setActiveLinkOnclick: (oc) => {
          activeLinkOnclick = oc;
        },
      };
    };

    // Test 1a: re:switchHeading waits for async #pt-specifications table swap even when CURHEADID + a.active flip synchronously
    await run18fCase('1a re:switchHeading waits for async table swap after sync CURHEADID+a.active flip', async () => {
      const bvm = createBridgeVm();
      bvm.sandbox.window.CURHEADID = '100';
      bvm.jqFn.active = 0;
      bvm.setSpecRowIds(['td-old']);
      bvm.setActiveLinkOnclick("re_change_heading('100')");

      bvm.sandbox.window.re_change_heading = (hid) => {
        // PRICE 3.0 flips CURHEADID and a.active synchronously at 0ms before AJAX starts
        bvm.sandbox.window.CURHEADID = String(hid);
        bvm.setActiveLinkOnclick(`re_change_heading('${String(hid)}')`);
        setTimeout(() => {
          bvm.jqFn.active = 1;
          setTimeout(() => {
            bvm.setSpecRowIds(['td-new']);
            bvm.jqFn.active = 0;
            bvm.fireAjaxStop();
          }, 15);
        }, 25);
      };

      const res = await bvm.callBridgeAsync('re:switchHeading', { headId: '200' });
      assert.equal(res.ok, true);
      assert.deepEqual(
        bvm.getSpecRowIds(),
        ['td-new'],
        're:switchHeading resolved before #pt-specifications swapped from td-old to td-new'
      );
    });

    // Test 1b: armPostRefreshNotify disarms when window.re_change_heading throws synchronously
    await run18fCase('1b armPostRefreshNotify disarms on synchronous re_change_heading throw', async () => {
      const bvm = createBridgeVm();
      bvm.dispatchedEvents.length = 0;
      bvm.sandbox.window.re_change_heading = () => {
        throw new Error('sync re_change_heading boom');
      };

      bvm.bridgeListeners['p3h:bridge:req']({
        detail: JSON.stringify({
          id: 's18f_1b_throw',
          action: 're:refreshAfterDelete',
          payload: { headId: '100', lastHeadSpecId: '1' },
        }),
      });

      const errResEv = bvm.dispatchedEvents.find((e) => e.type === 'p3h:bridge:res');
      assert.ok(errResEv, 'Expected bridge error response');
      assert.equal(JSON.parse(errResEv.detail).ok, false);

      bvm.fireAjaxStop();
      await new Promise((r) => setTimeout(r, 25));

      const refreshedEvents = bvm.dispatchedEvents.filter((e) => e.type === 'p3h:re:refreshed');
      assert.equal(
        refreshedEvents.length,
        0,
        `Expected 0 p3h:re:refreshed events after sync throw, got ${refreshedEvents.length}`
      );
    });

    // Test 2: headOrderNo resolution with contextOverride & restoreReSession
    await run18fCase('2 headOrderNo resolution with contextOverride and restoreReSession', async () => {
      const makeTest2Doc = () =>
        parseMiniHtml(`
          <div>
            <ul id="pt-side-menu-full">
              <li><span>work</span><ul><li>
                <span>Composite Work[PWD/BLDG/EST/93382/2021_17_1_1]</span>
                <ul>
                  <li><a onclick="call_basicestimation('tok','237685685')">DPR</a></li>
                  <li><a onclick="callembook('234144')">eMbook</a></li>
                  <li><a onclick="callre('999')">Revised Estimate</a></li>
                </ul>
              </li></ul></li>
            </ul>
            <div id="pt-heading"><h6 class="heading">[ PWD/BLDG/EST/93382/2021_17_1_1/RE 3 ] Test Work</h6></div>
            <div id="pt-parent">
              <input type="hidden" id="estEditId" value="23021474307">
              <div class="pt-left-est">
                <div class="pt-number-scroll">
                  <a onclick="re_change_heading('100')" class="active">
                    <input type="hidden" id="headorderNo100" value="1">
                    <b class="num">1</b><span class="text">Heading A</span>
                  </a>
                  <a onclick="re_change_heading('200')">
                    <input type="hidden" id="headorderNo200" value="4">
                    <b class="num">4</b><span class="text">Heading B</span>
                  </a>
                </div>
              </div>
              <div id="pt-slide-right">
                <ul id="tabs">
                  <li class="pt-tab-right"><a id="updateMeasurementsMbook" onclick="updateREMbookMeasurements('999')">Sync</a></li>
                </ul>
              </div>
            </div>
            <table id="pt-specifications"></table>
            <table id="pt-specifications2"></table>
          </div>
        `);

      const doc2 = makeTest2Doc();
      const calls2a = [];
      const cache2 = {
        byHeadingKey: new Map(),
        specByHeadingKey: new Map(),
        pendingAeByActivityId: new Map(),
        pendingEntriesAeByActivityId: new Map(),
        dprTotalsByDprEstId: new Map(),
      };
      await reBatch.fetchReHeadingHelperData({
        doc: doc2,
        bridgeCtx: { curHeadId: '100', headOrderNo: '1', selTab: 'AH', selItem: '' },
        contextOverride: { headId: '200' },
        restoreCtx: { reEstId: '999', headId: '100', headOrderNo: '1', selTab: 'AH', selItem: '' },
        prefetchSpecHtml: true,
        forceRefresh: true,
        cache: cache2,
        postForm: async (ep, params) => {
          calls2a.push({ ep, params });
          if (ep === 'change_re_heading.pro') return '<table id="pt-specifications"></table>';
          if (ep === 're_deviation_statement.pro') return '<table id="pt-specifications"></table>';
          if (ep === 'showApprovedHeadSpecs.pro' || ep === 'approvedEstimationView.pro') {
            return '<table id="pt-specifications"></table>';
          }
          if (ep === 'showApprovedHeadingList.pro') return '<table id="pt-specifications2"></table>';
          if (ep === 'embookAE_pending_head.pro') return '<table id="pt-specifications"></table>';
          if (ep === 'mbook_pending_ae.pro') return '<table id="pt-specifications"></table>';
          if (ep === 'revised_estimation.pro') return '<input type="hidden" id="estEditId" value="23021474307">';
          throw new Error('Unexpected endpoint: ' + ep);
        },
      });
      const chg200 = calls2a.find((c) => c.ep === 'change_re_heading.pro' && c.params.estHeadid === '200');
      assert.ok(chg200, 'Expected change_re_heading.pro call for headId 200');
      assert.equal(
        chg200.params.headorderNo,
        '4',
        `fetchReHeadingHelperData contextOverride headId=200 sent headorderNo=${chg200.params.headorderNo}`
      );

      const calls2b = [];
      await reBatch.restoreReSession(
        { reEstId: '999', headId: '200' },
        async (ep, params) => {
          calls2b.push({ ep, params });
          if (ep === 'revised_estimation.pro') return '<input type="hidden" id="estEditId" value="23021474307">';
          return '<div>ok</div>';
        },
        doc2
      );
      const restore200 = calls2b.find((c) => c.ep === 'change_re_heading.pro' && c.params.estHeadid === '200');
      assert.ok(restore200, 'Expected restoreReSession change_re_heading.pro call for headId 200');
      assert.equal(
        restore200.params.headorderNo,
        '4',
        `restoreReSession headId=200 sent headorderNo=${restore200.params.headorderNo}`
      );
    });
    // Test 3a: Cached B -> Uncached C clears activeHeadingSwitchPromise so bg pre-sync runs for D
    await run18fCase('3a cached B -> uncached C clears activeHeadingSwitchPromise for bg pre-sync D', async () => {
      const headings = [
        { headId: '100', orderNo: '1', name: 'Head A' },
        { headId: '200', orderNo: '2', name: 'Head B' },
        { headId: '300', orderNo: '3', name: 'Head C' },
        { headId: '400', orderNo: '4', name: 'Head D' },
      ];
      const htmlA = buildRePageHtml({
        reEstId: '999',
        headings,
        activeHeadId: '100',
        items: [{ headspecid: '8001', slNo: '1', specCode: '1.1', desc: 'Item A', qtyText: '2 nos', rateText: '@ 100.00', amount: 200 }],
      });
      const htmlB = buildRePageHtml({
        reEstId: '999',
        headings,
        activeHeadId: '200',
        items: [{ headspecid: '9001', slNo: '1', specCode: '2.1', desc: 'Item B', qtyText: '5 nos', rateText: '@ 100.00', amount: 500 }],
      });
      const htmlC = buildRePageHtml({
        reEstId: '999',
        headings,
        activeHeadId: '300',
        items: [{ headspecid: '9002', slNo: '1', specCode: '3.1', desc: 'Item C', qtyText: '3 nos', rateText: '@ 100.00', amount: 300 }],
      });

      let resolveSwitchB;
      const switchBPending = new Promise((r) => {
        resolveSwitchB = r;
      });
      let harness;

      harness = createReModalHarness({
        initialHtml: htmlA,
        initialHeadId: '100',
        asyncBridgeImpl: async (action, payload) => {
          if (action === 're:switchHeading' && String(payload.headId) === '200') {
            await switchBPending;
            harness.setLivePageHtml(htmlB, '200');
            return { ok: true, result: { ok: true, curHeadId: '200' } };
          }
          if (action === 're:switchHeading' && String(payload.headId) === '300') {
            harness.setLivePageHtml(htmlC, '300');
            return { ok: true, result: { ok: true, curHeadId: '300' } };
          }
          return { ok: true, result: { ok: true } };
        },
        postFormImpl: async (ep) => {
          if (ep === 'change_re_heading.pro' || ep === 're_deviation_statement.pro' || ep === 'showApprovedHeadSpecs.pro' || ep === 'approvedEstimationView.pro' || ep === 'embookAE_pending_head.pro' || ep === 'mbook_pending_ae.pro') {
            return '<table id="pt-specifications"></table>';
          }
          if (ep === 'showApprovedHeadingList.pro') return '<table id="pt-specifications2"></table>';
          if (ep === 'revised_estimation.pro') return '<input type="hidden" id="estEditId" value="23021474307">';
          return '';
        },
      });

      try {
        await harness.seedHeadingCache('100', '1', 'Head A', htmlA);
        await harness.seedHeadingCache('200', '2', 'Head B', htmlB);
        harness.openModal();

        // Switch to cached B, then immediately switch to uncached C while B's bridge call is still pending
        harness.switchTo('200');
        await new Promise((r) => setTimeout(r, 15));
        harness.switchTo('300');
        await new Promise((r) => setTimeout(r, 15));

        resolveSwitchB();
        // Wait for C's switch + loadModalHelperData + bg pre-sync timer (25ms in test config) for D
        await new Promise((r) => setTimeout(r, 80));

        const fetchedD = harness.postCalls.some(
          (c) =>
            (c.ep === 'change_re_heading.pro' && c.params && c.params.estHeadid === '400') ||
            (c.ep === 're_deviation_statement.pro' && c.params && c.params.estHeadId === '400')
        );
        assert.equal(
          fetchedD,
          true,
          'Expected background pre-sync to invoke fetchReHeadingHelperData for heading D (400) after cached B -> uncached C'
        );
      } finally {
        harness.cleanup();
      }
    });

    // Test 3b: Dirty portal state across aborted/failed vs succeeded optimistic switch
    await run18fCase('3b dirty portal state preserved on aborted/failed switch and cleared on succeeded switch', async () => {
      const headings = [
        { headId: '100', orderNo: '1', name: 'Head A' },
        { headId: '200', orderNo: '2', name: 'Head B' },
      ];
      const htmlA = buildRePageHtml({
        reEstId: '999',
        headings,
        activeHeadId: '100',
        items: [{ headspecid: '8001', slNo: '1', specCode: '1.1', desc: 'Item A', qtyText: '2 nos', rateText: '@ 100.00', amount: 200 }],
      });
      const htmlB = buildRePageHtml({
        reEstId: '999',
        headings,
        activeHeadId: '200',
        items: [{ headspecid: '9001', slNo: '1', specCode: '2.1', desc: 'Item B', qtyText: '5 nos', rateText: '@ 100.00', amount: 500 }],
      });
      const tbeHtmlFor8001 = `
        <div>
          <a class="pt-popaddMeasureForm" onclick="save_re_to_be_executed('8001')"></a>
          <input type="checkbox" name="measurementcheckbox" class="measurementcheckboxes" value="m1">
        </div>
      `;
      const commonPostForm = async (ep) => {
        if (ep === 'call_to_be_executed.pro') return tbeHtmlFor8001;
        if (ep === 'delete_re_to_be_executed.pro') {
          return JSON.stringify({ status: 'T', busstatus: 'T', message: 'Deleted', headid: '100', estheadspecid: '8001' });
        }
        if (ep === 'change_re_heading.pro' || ep === 're_deviation_statement.pro' || ep === 'showApprovedHeadSpecs.pro' || ep === 'approvedEstimationView.pro' || ep === 'embookAE_pending_head.pro' || ep === 'mbook_pending_ae.pro') {
          return '<table id="pt-specifications"></table>';
        }
        if (ep === 'showApprovedHeadingList.pro') return '<table id="pt-specifications2"></table>';
        if (ep === 'revised_estimation.pro') return '<input type="hidden" id="estEditId" value="23021474307">';
        return '';
      };

      const makeDirtyOnA = async (harness) => {
        const delBtn = harness.doc.querySelector('.p3h-re-row-del-btn[data-specid="8001"]');
        assert.ok(delBtn, 'Expected row delete button for 8001');
        delBtn.click();
        await new Promise((r) => setTimeout(r, 30));
      };

      // Case 1a: Close modal BEFORE pending re:switchHeading('200') resolves
      {
        let resolvePendingSwitch;
        const switchGate = new Promise((r) => {
          resolvePendingSwitch = r;
        });
        const h1a = createReModalHarness({
          initialHtml: htmlA,
          initialHeadId: '100',
          postFormImpl: commonPostForm,
          asyncBridgeImpl: async (action, payload) => {
            if (action === 're:switchHeading' && String(payload.headId) === '200') {
              await switchGate;
              return { ok: true, result: { ok: false, error: 'aborted' } };
            }
            return { ok: true, result: { ok: true } };
          },
        });
        try {
          await h1a.seedHeadingCache('100', '1', 'Head A', htmlA);
          await h1a.seedHeadingCache('200', '2', 'Head B', htmlB);
          h1a.openModal();
          await makeDirtyOnA(h1a);

          h1a.switchTo('200');
          await new Promise((r) => setTimeout(r, 15));
          h1a.closeModal();
          resolvePendingSwitch();
          await new Promise((r) => setTimeout(r, 30));

          const refreshCall = h1a.bridgeCalls.find(
            (c) => c.kind === 'sync' && c.action === 're:refreshAfterDelete' && String(c.payload && c.payload.headId) === '100'
          );
          assert.ok(refreshCall, 'Case 1a: Expected re:refreshAfterDelete with headId=100 when closed before switch resolved');
        } finally {
          h1a.cleanup();
        }
      }

      // Case 1b: re:switchHeading('200') returns { ok: true, result: { ok: false, error: 'fail' } } before close
      {
        const h1b = createReModalHarness({
          initialHtml: htmlA,
          initialHeadId: '100',
          postFormImpl: commonPostForm,
          asyncBridgeImpl: async (action, payload) => {
            if (action === 're:switchHeading' && String(payload.headId) === '200') {
              return { ok: true, result: { ok: false, error: 'fail' } };
            }
            return { ok: true, result: { ok: true } };
          },
        });
        try {
          await h1b.seedHeadingCache('100', '1', 'Head A', htmlA);
          await h1b.seedHeadingCache('200', '2', 'Head B', htmlB);
          h1b.openModal();
          await makeDirtyOnA(h1b);

          h1b.switchTo('200');
          await new Promise((r) => setTimeout(r, 35));
          h1b.closeModal();
          await new Promise((r) => setTimeout(r, 20));

          const refreshCall = h1b.bridgeCalls.find(
            (c) => c.kind === 'sync' && c.action === 're:refreshAfterDelete' && String(c.payload && c.payload.headId) === '100'
          );
          assert.ok(refreshCall, 'Case 1b: Expected re:refreshAfterDelete with headId=100 when switch failed before close');
        } finally {
          h1b.cleanup();
        }
      }

      // Case 2: re:switchHeading('200') SUCCEEDS with zero edits on B, then close modal -> NO refreshAfterDelete(A)
      {
        let h2;
        h2 = createReModalHarness({
          initialHtml: htmlA,
          initialHeadId: '100',
          postFormImpl: commonPostForm,
          asyncBridgeImpl: async (action, payload) => {
            if (action === 're:switchHeading' && String(payload.headId) === '200') {
              h2.setLivePageHtml(htmlB, '200');
              return { ok: true, result: { ok: true, curHeadId: '200' } };
            }
            return { ok: true, result: { ok: true } };
          },
        });
        try {
          await h2.seedHeadingCache('100', '1', 'Head A', htmlA);
          await h2.seedHeadingCache('200', '2', 'Head B', htmlB);
          h2.openModal();
          await makeDirtyOnA(h2);

          h2.switchTo('200');
          await new Promise((r) => setTimeout(r, 40));
          h2.closeModal();
          await new Promise((r) => setTimeout(r, 20));

          const refreshCallA = h2.bridgeCalls.find(
            (c) => c.kind === 'sync' && c.action === 're:refreshAfterDelete' && String(c.payload && c.payload.headId) === '100'
          );
          assert.equal(refreshCallA, undefined, 'Case 2: Did not expect re:refreshAfterDelete(A) after successful switch to clean B');
        } finally {
          h2.cleanup();
        }
      }
    });

    // Test 3c: Server session restored after skipHeadingRestore + failed switch
    await run18fCase('3c server session restored to live heading A after skipHeadingRestore + failed switch', async () => {
      const headings = [
        { headId: '100', orderNo: '1', name: 'Head A' },
        { headId: '200', orderNo: '2', name: 'Head B' },
        { headId: '300', orderNo: '3', name: 'Head X' },
      ];
      const htmlA = buildRePageHtml({
        reEstId: '999',
        headings,
        activeHeadId: '100',
        items: [{ headspecid: '8001', slNo: '1', specCode: '1.1', desc: 'Item A', qtyText: '2 nos', rateText: '@ 100.00', amount: 200 }],
      });
      const htmlB = buildRePageHtml({
        reEstId: '999',
        headings,
        activeHeadId: '200',
        items: [{ headspecid: '9001', slNo: '1', specCode: '2.1', desc: 'Item B', qtyText: '5 nos', rateText: '@ 100.00', amount: 500 }],
      });
      const htmlX = buildRePageHtml({
        reEstId: '999',
        headings,
        activeHeadId: '300',
        items: [{ headspecid: '9003', slNo: '1', specCode: '3.1', desc: 'Item X', qtyText: '4 nos', rateText: '@ 100.00', amount: 400 }],
      });

      let notifyXStarted;
      const xStartedPromise = new Promise((r) => {
        notifyXStarted = r;
      });
      let releaseXDev;
      const xDevGate = new Promise((r) => {
        releaseXDev = r;
      });
      let switchFailedAtCallIndex = -1;

      const harness = createReModalHarness({
        initialHtml: htmlA,
        initialHeadId: '100',
        postFormImpl: async (ep, params) => {
          if (ep === 'change_re_heading.pro' && params && params.estHeadid === '300') {
            return htmlX;
          }
          if (ep === 're_deviation_statement.pro' && params && params.estHeadId === '300') {
            notifyXStarted();
            await xDevGate;
            return '<table id="pt-specifications"></table>';
          }
          if (ep === 'change_re_heading.pro' || ep === 're_deviation_statement.pro' || ep === 'showApprovedHeadSpecs.pro' || ep === 'approvedEstimationView.pro' || ep === 'embookAE_pending_head.pro' || ep === 'mbook_pending_ae.pro') {
            return '<table id="pt-specifications"></table>';
          }
          if (ep === 'showApprovedHeadingList.pro') return '<table id="pt-specifications2"></table>';
          if (ep === 'revised_estimation.pro') return '<input type="hidden" id="estEditId" value="23021474307">';
          return '';
        },
        asyncBridgeImpl: async (action, payload) => {
          if (action === 're:switchHeading' && String(payload.headId) === '200') {
            switchFailedAtCallIndex = harness.postCalls.length;
            return { ok: true, result: { ok: false, error: 'switch B failed' } };
          }
          return { ok: true, result: { ok: true } };
        },
      });

      try {
        await harness.seedHeadingCache('100', '1', 'Head A', htmlA);
        await harness.seedHeadingCache('200', '2', 'Head B', htmlB);
        harness.openModal();

        // Wait for background pre-sync to start on uncached heading X (300)
        await xStartedPromise;

        // Trigger switch to B (aborts X with skipHeadingRestore), then release X and let switch B fail
        harness.switchTo('200');
        await new Promise((r) => setTimeout(r, 15));
        releaseXDev();
        await new Promise((r) => setTimeout(r, 50));

        assert.ok(switchFailedAtCallIndex >= 0, 'Expected re:switchHeading(B) to execute');
        const postFailureRestoreCalls = harness.postCalls
          .slice(switchFailedAtCallIndex)
          .filter((c) => c.ep === 'change_re_heading.pro' && c.params && c.params.estHeadid === '100');
        assert.ok(
          postFailureRestoreCalls.length >= 1,
          'Expected change_re_heading.pro to be called for live heading A (100) after skipHeadingRestore + failed switch'
        );
      } finally {
        harness.cleanup();
      }
    });

    // Test 3d: diverged detects amount change & stale cache guard prevents overwriting B with A
    await run18fCase('3d diverged detects amount change and guards against stale live DOM cache overwrite', async () => {
      const headings = [
        { headId: '100', orderNo: '1', name: 'Head A' },
        { headId: '200', orderNo: '2', name: 'Head B' },
      ];
      const htmlA = buildRePageHtml({
        reEstId: '999',
        headings,
        activeHeadId: '100',
        items: [{ headspecid: '8001', slNo: '1', specCode: '1.1', desc: 'Item A', qtyText: '2 nos', rateText: '@ 100.00', amount: 200 }],
      });
      const htmlBCached = buildRePageHtml({
        reEstId: '999',
        headings,
        activeHeadId: '200',
        items: [{ headspecid: '9001', slNo: '1', specCode: '2.1', desc: 'Item B', qtyText: '5 nos', rateText: '@ 100.00', amount: 500 }],
      });
      const htmlBLiveUpdatedAmt = buildRePageHtml({
        reEstId: '999',
        headings,
        activeHeadId: '200',
        items: [{ headspecid: '9001', slNo: '1', specCode: '2.1', desc: 'Item B', qtyText: '5 nos', rateText: '@ 150.00', amount: 750 }],
      });

      // Sub-test 3d-1: amount changed (500 -> 750) with same qty (5) triggers diverged UI update
      {
        let h1;
        h1 = createReModalHarness({
          initialHtml: htmlA,
          initialHeadId: '100',
          asyncBridgeImpl: async (action, payload) => {
            if (action === 're:switchHeading' && String(payload.headId) === '200') {
              h1.setLivePageHtml(htmlBLiveUpdatedAmt, '200');
              return { ok: true, result: { ok: true, curHeadId: '200' } };
            }
            return { ok: true, result: { ok: true } };
          },
        });
        try {
          await h1.seedHeadingCache('100', '1', 'Head A', htmlA);
          await h1.seedHeadingCache('200', '2', 'Head B', htmlBCached);
          h1.openModal();

          h1.switchTo('200');
          await new Promise((r) => setTimeout(r, 40));

          const amtCell = h1.doc.querySelector('tr[data-specid="9001"] .p3h-re-col-amt');
          assert.ok(amtCell, 'Expected amount cell for 9001');
          assert.ok(
            amtCell.textContent.includes('750.00'),
            `Expected modal amount cell to update to 750.00 when qty unchanged; got: ${amtCell.textContent}`
          );
        } finally {
          h1.cleanup();
        }
      }

      // Sub-test 3d-2: re:switchHeading('200') resolves while live DOM still reports A ('100') -> B cache is NOT overwritten
      {
        const h2 = createReModalHarness({
          initialHtml: htmlA,
          initialHeadId: '100',
          asyncBridgeImpl: async (action, payload) => {
            if (action === 're:switchHeading' && String(payload.headId) === '200') {
              // Deliberately keep live DOM and curHeadId on '100' (A)
              return { ok: true, result: { ok: true, curHeadId: '100' } };
            }
            return { ok: true, result: { ok: true } };
          },
        });
        try {
          await h2.seedHeadingCache('100', '1', 'Head A', htmlA);
          await h2.seedHeadingCache('200', '2', 'Head B', htmlBCached);
          h2.openModal();

          h2.switchTo('200');
          await new Promise((r) => setTimeout(r, 40));

          const snapB = h2.api.getCachedHeadingSpecSnapshot('999', '200');
          assert.ok(snapB && Array.isArray(snapB.items) && snapB.items.length === 1, 'Expected snapshot for B');
          assert.equal(
            snapB.items[0].headspecid,
            '9001',
            `Expected B cache to retain B's item (9001), got ${snapB.items[0].headspecid}`
          );
        } finally {
          h2.cleanup();
        }
      }
    });

    const failed18f = s18fResults.filter((r) => !r.ok);
    if (failed18f.length > 0) {
      const summary = failed18f.map((f) => `  - ${f.name}: ${f.error}`).join('\n');
      assert.fail(`18.F failures (${failed18f.length}/${s18fResults.length}):\n${summary}`);
    }
  }

  // 18.G Extra Item Heading (E1) & embookAE_pending_head.pro HTTP 500 graceful degradation
  {
    const make18GDoc = () =>
      parseMiniHtml(`
        <div>
          <ul id="pt-side-menu-full">
            <li>
              <span>work</span>
              <ul>
                <li>
                  <span>Composite Electrical Work[PWD/BLDG/EST/93382/2021_17_1_1]</span>
                  <ul>
                    <li><a onclick="call_basicestimation('tok','237685685')">DPR</a></li>
                    <li><a onclick="callembook('234144')">eMbook</a></li>
                    <li><a onclick="callre('234307')">Revised Estimate</a></li>
                  </ul>
                </li>
              </ul>
            </li>
          </ul>
          <div id="pt-heading">
            <h6 class="heading">[ PWD/BLDG/EST/93382/2021_17_1_1/RE 3 ] Test Work</h6>
          </div>
          <div id="pt-parent">
            <input type="hidden" id="estEditId" value="23021474307">
            <div class="pt-left-est">
              <div class="pt-number-scroll">
                <a onclick="re_change_heading('231119132')" class="active">
                  <input type="hidden" id="headorderNo231119132" value="1">
                  <b class="num">1</b><span class="text">Electrification</span>
                </a>
                <a onclick="re_change_heading('2685552597')">
                  <input type="hidden" id="headorderNo2685552597" value="E1">
                  <b class="num">E1</b><span class="text">Extra items(Electrical)(Extra Item Heading)</span>
                </a>
              </div>
            </div>
            <div id="pt-slide-right">
              <ul id="tabs">
                <li class="pt-tab-right"><a id="updateMeasurementsMbook" onclick="updateREMbookMeasurements('2685432619')">Sync</a></li>
              </ul>
            </div>
          </div>
        </div>
      `);

    const mbPendingE1Html = `
      <table id="pt-specifications">
        <tr class="pt-sp-middle">
          <td colspan="5" onclick="callnewmeasurementright_pending('9901','234144','77001')">Extra item E1.1</td>
        </tr>
        <tr><td colspan="3"><b>Total</b></td><td><b>4.00000</b></td><td><b>nos</b></td></tr>
      </table>
    `;

    const dprListHtml18G =
      '<table id="pt-specifications2"><tr class="pt-sp-top"><td>1</td><td>Electrification</td><td>500.00</td><td>500.00</td></tr></table>';

    const make18GCache = () => ({
      byHeadingKey: new Map(),
      pendingAeByActivityId: new Map(),
      pendingEntriesAeByActivityId: new Map(),
      dprTotalsByDprEstId: new Map(),
    });

    // 18.G.1 embookAE_pending_head.pro HTTP 500 degrades to warning instead of aborting bundle
    {
      const cache = make18GCache();
      const calls = [];
      const res = await reBatch.fetchReHeadingHelperData({
        doc: make18GDoc(),
        bridgeCtx: { curHeadId: '231119132', headOrderNo: '1', selTab: 'AH', selItem: '' },
        contextOverride: {
          headId: '2685552597',
          headOrderNo: 'E1',
          headingName: 'Extra items(Electrical)(Extra Item Heading)',
        },
        restoreCtx: { reEstId: '2685432619', headId: '231119132', headOrderNo: '1', selTab: 'AH', selItem: '' },
        forceRefresh: true,
        cache,
        postForm: async (ep, params) => {
          calls.push({ ep, params });
          if (ep === 'revised_estimation.pro') return '<input type="hidden" id="estEditId" value="23021474307">';
          if (ep === 'change_re_heading.pro') return '<div>ok</div>';
          if (ep === 're_deviation_statement.pro') return '<table id="pt-specifications"></table>';
          if (ep === 'showApprovedHeadSpecs.pro' || ep === 'approvedEstimationView.pro') {
            return '<table id="pt-specifications"></table>';
          }
          if (ep === 'showApprovedHeadingList.pro') return dprListHtml18G;
          if (ep === 'mbook_pending_ae.pro') return mbPendingE1Html;
          if (ep === 'embookAE_pending_head.pro') {
            throw Object.assign(new Error('HTTP_500'), {
              statusCode: 500,
              endpoint: 'embookAE_pending_head.pro',
            });
          }
          throw new Error('Unexpected endpoint: ' + ep);
        },
      });

      assert.equal(res.ok, true, `18.G.1 expected res.ok === true, got error: ${res && res.error}`);
      assert.ok(res.bundle, '18.G.1 expected truthy res.bundle');
      const cacheKey = '2685432619|2685552597';
      assert.equal(cache.byHeadingKey.has(cacheKey), true, '18.G.1 expected bundle cached in cache.byHeadingKey');
      assert.ok(
        Array.isArray(res.bundle.warnings) && res.bundle.warnings.length >= 1,
        '18.G.1 expected warnings.length >= 1'
      );
      assert.ok(
        res.bundle.warnings.some((w) => /e-?mbook|HTTP_500/i.test(String(w))),
        `18.G.1 expected warning mentioning e-MBook / HTTP_500, got: ${JSON.stringify(res.bundle.warnings)}`
      );
      assert.ok(
        calls.some((c) => c.ep === 'revised_estimation.pro') &&
          calls.some((c) => c.ep === 'change_re_heading.pro'),
        '18.G.1 expected restoreReSession (revised_estimation.pro + change_re_heading.pro) in finally'
      );
    }

    // 18.G.2 Auth/session expiry errors STILL abort immediately without caching
    {
      const cache = make18GCache();
      const res = await reBatch.fetchReHeadingHelperData({
        doc: make18GDoc(),
        bridgeCtx: { curHeadId: '231119132', headOrderNo: '1', selTab: 'AH', selItem: '' },
        contextOverride: {
          headId: '2685552597',
          headOrderNo: 'E1',
          headingName: 'Extra items(Electrical)(Extra Item Heading)',
        },
        restoreCtx: { reEstId: '2685432619', headId: '231119132', headOrderNo: '1', selTab: 'AH', selItem: '' },
        forceRefresh: true,
        cache,
        postForm: async (ep) => {
          if (ep === 'revised_estimation.pro') return '<input type="hidden" id="estEditId" value="23021474307">';
          if (ep === 'change_re_heading.pro') return '<div>ok</div>';
          if (ep === 're_deviation_statement.pro') return '<table id="pt-specifications"></table>';
          if (ep === 'showApprovedHeadSpecs.pro' || ep === 'approvedEstimationView.pro') {
            return '<table id="pt-specifications"></table>';
          }
          if (ep === 'showApprovedHeadingList.pro') return dprListHtml18G;
          if (ep === 'mbook_pending_ae.pro') return mbPendingE1Html;
          if (ep === 'embookAE_pending_head.pro') {
            throw new Error('SESSION_EXPIRED');
          }
          throw new Error('Unexpected endpoint: ' + ep);
        },
      });

      assert.equal(res.ok, false, '18.G.2 expected res.ok === false');
      assert.equal(res.sessionExpired, true, '18.G.2 expected res.sessionExpired === true');
      const cacheKey = '2685432619|2685552597';
      assert.equal(cache.byHeadingKey.has(cacheKey), false, '18.G.2 expected cache.byHeadingKey NOT to contain key');
    }

    // 18.G.3 buildReHelperRowModel & formatModalMbookCellHtml preserve Extra Item DPR 0 + Pending AE badge when embookAE_pending_head.pro failed
    {
      const bundleE1 = {
        isExtraHead: true,
        headOrderNo: 'E1',
        context: { isExtraHead: true, headOrderNo: 'E1', headId: '2685552597' },
        hasDevSource: false,
        hasMbookSource: false,
        mbookTotalsBySpecId: null,
        mbookPendingBySpecId: new Map([['9901', { pendingQty: 4, entryCount: 1 }]]),
      };
      const item = {
        headspecid: '9901',
        slNo: 'E1.1',
        specCode: '90.12.1.40',
        qty: 18,
        rate: 429,
        amount: 7722,
      };
      const modelRes = reBatch.buildReHelperRowModel([item], bundleE1);
      const rowModel = modelRes.bySpecId.get('9901');
      assert.ok(rowModel, '18.G.3 expected row model for 9901');
      assert.equal(rowModel.dprQty, 0, '18.G.3 expected dprQty === 0');
      assert.equal(rowModel.origAmount, 0, '18.G.3 expected origAmount === 0');
      assert.equal(rowModel.isExtraItem, true, '18.G.3 expected isExtraItem === true');
      assert.equal(rowModel.hasPendingAe, true, '18.G.3 expected hasPendingAe === true');
      assert.equal(rowModel.mbookPendingQty, 4, '18.G.3 expected mbookPendingQty === 4');
      const mbookHtml = reBatch.formatModalMbookCellHtml(rowModel, '9901');
      assert.match(
        mbookHtml,
        /p3h-re-mb-pending-btn/,
        `18.G.3 expected formatModalMbookCellHtml to render p3h-re-mb-pending-btn, got: ${mbookHtml}`
      );
    }
  }

  // ---------------------------------------------------------------------------
  // 25.C Non-Blocking Modal Unlock + Server-Mutation Guardrails (restoreReSession in flight)
  // ---------------------------------------------------------------------------
  {
    const headings = [
      { headId: '100', orderNo: '1', name: 'Head A' },
      { headId: '200', orderNo: '2', name: 'Head B' },
    ];
    const htmlA = buildRePageHtml({
      reEstId: '999',
      headings,
      activeHeadId: '100',
      items: [{ headspecid: '8001', slNo: '1', specCode: '1.1', desc: 'Item A', qtyText: '2 nos', rateText: '@ 100.00', amount: 200 }],
    });
    const htmlB = buildRePageHtml({
      reEstId: '999',
      headings,
      activeHeadId: '200',
      items: [{ headspecid: '9001', slNo: '1', specCode: '2.1', desc: 'Item B', qtyText: '5 nos', rateText: '@ 100.00', amount: 500 }],
    });

    let releaseFirstRestore;
    let firstRestorePending = false;
    const firstRestoreGate = new Promise((r) => {
      releaseFirstRestore = r;
    });
    let switchedTo200 = false;
    const restoreHeadingCallsAfterSwitch = [];

    const h25c = createReModalHarness({
      initialHtml: htmlA,
      initialHeadId: '100',
      asyncBridgeImpl: async (action, payload) => {
        if (action === 're:switchHeading' && String(payload.headId) === '200') {
          h25c.setLivePageHtml(htmlB, '200');
          return { ok: true, result: { ok: true, curHeadId: '200' } };
        }
        return { ok: true, result: { ok: true } };
      },
      postFormImpl: async (ep, params) => {
        if (ep === 'revised_estimation.pro') {
          if (!firstRestorePending) {
            firstRestorePending = true;
            await firstRestoreGate;
          }
          return '<input type="hidden" id="estEditId" value="23021474307">';
        }
        if (ep === 'change_re_heading.pro') {
          if (switchedTo200) restoreHeadingCallsAfterSwitch.push(String(params?.estHeadid || ''));
          if (String(params?.estHeadid) === '200') return htmlB;
          return htmlA;
        }
        if (
          ep === 're_deviation_statement.pro' ||
          ep === 'embookAE_pending_head.pro' ||
          ep === 'mbook_pending_ae.pro'
        ) {
          return '<table id="pt-specifications"></table>';
        }
        if (ep === 'showApprovedHeadingList.pro') return '<table id="pt-specifications2"></table>';
        return '';
      },
    });

    try {
      h25c.openModal();

      // Wait for modal rows to populate and overlay to unlock BEFORE releasing revised_estimation.pro
      const viewFilter = h25c.doc.getElementById('p3h-re-view-filter');
      const syncOverlay = h25c.doc.getElementById('p3h-re-sync-overlay');
      for (
        let i = 0;
        i < 40 &&
        (h25c.doc.querySelectorAll('tr.p3h-re-row').length === 0 ||
          viewFilter?.disabled ||
          syncOverlay?.style?.display !== 'none');
        i++
      ) {
        await new Promise((r) => setTimeout(r, 10));
      }

      assert.ok(
        h25c.doc.querySelectorAll('tr.p3h-re-row').length >= 1,
        '25.C expected modal rows populated before restoreReSession finishes'
      );
      assert.equal(
        syncOverlay?.style?.display,
        'none',
        '25.C expected #p3h-re-sync-overlay hidden before restoreReSession finishes'
      );
      assert.equal(
        Boolean(viewFilter?.disabled),
        false,
        '25.C expected modal unlocked (!disabled) before restoreReSession finishes'
      );

      // Switch to heading 200 while first restoreReSession is still pending
      switchedTo200 = true;
      h25c.switchTo('200');
      await new Promise((r) => setTimeout(r, 15));
      releaseFirstRestore();
      await new Promise((r) => setTimeout(r, 60));

      assert.equal(
        restoreHeadingCallsAfterSwitch.includes('100'),
        false,
        `25.C stale restore must NOT call change_re_heading.pro for old headId 100 after switching to 200 (got ${JSON.stringify(restoreHeadingCallsAfterSwitch)})`
      );
    } finally {
      if (releaseFirstRestore) releaseFirstRestore();
      h25c.cleanup();
    }
  }

  // ---------------------------------------------------------------------------
  // 25.D Batch-Level Pre-Sync Restore & Outward Adjacency
  // ---------------------------------------------------------------------------
  {
    const headings = [
      { headId: '100', orderNo: '1', name: 'Head A' },
      { headId: '200', orderNo: '2', name: 'Head B' },
      { headId: '300', orderNo: '3', name: 'Head C' },
      { headId: '400', orderNo: '4', name: 'Head D' },
    ];
    const makeHtml = (headId, specId) =>
      buildRePageHtml({
        reEstId: '999',
        headings,
        activeHeadId: headId,
        items: [{ headspecid: specId, slNo: '1', specCode: '1.1', desc: 'Item ' + headId, qtyText: '2 nos', rateText: '@ 100.00', amount: 200 }],
      });

    const html200 = makeHtml('200', '8200');
    const h25d = createReModalHarness({
      initialHtml: html200,
      initialHeadId: '200',
      postFormImpl: async (ep, params) => {
        if (ep === 'change_re_heading.pro') return makeHtml(String(params?.estHeadid || '200'), '8' + String(params?.estHeadid || '200'));
        if (
          ep === 're_deviation_statement.pro' ||
          ep === 'embookAE_pending_head.pro' ||
          ep === 'mbook_pending_ae.pro'
        ) {
          return '<table id="pt-specifications"></table>';
        }
        if (ep === 'showApprovedHeadingList.pro') return '<table id="pt-specifications2"></table>';
        if (ep === 'revised_estimation.pro') return '<input type="hidden" id="estEditId" value="23021474307">';
        return '';
      },
    });

    try {
      h25d.openModal();
      // Wait for active heading (200) + all 3 pre-sync headings (300, 100, 400) + batch-end restore
      for (let i = 0; i < 60; i++) {
        const bgIds = new Set(
          h25d.postCalls
            .filter((c) => c.ep === 're_deviation_statement.pro' && c.params?.estHeadId && String(c.params.estHeadId) !== '200')
            .map((c) => String(c.params.estHeadId))
        );
        if (bgIds.size >= 3) {
          await new Promise((r) => setTimeout(r, 40));
          break;
        }
        await new Promise((r) => setTimeout(r, 15));
      }

      const bgCalls = [];
      for (let i = 0; i < h25d.postCalls.length; i++) {
        const c = h25d.postCalls[i];
        if (c.ep === 're_deviation_statement.pro' && c.params?.estHeadId && String(c.params.estHeadId) !== '200') {
          bgCalls.push({ idx: i, headId: String(c.params.estHeadId) });
        }
      }

      assert.deepEqual(
        bgCalls.map((b) => b.headId),
        ['300', '100', '400'],
        `25.D expected outward adjacency pre-sync order [300, 100, 400] from active 200, got ${JSON.stringify(bgCalls.map((b) => b.headId))}`
      );

      const firstBgIdx = bgCalls[0].idx;
      const lastBgIdx = bgCalls[bgCalls.length - 1].idx;
      const midBatchRestores = h25d.postCalls
        .slice(firstBgIdx, lastBgIdx + 1)
        .filter((c) => c.ep === 'revised_estimation.pro');
      assert.equal(
        midBatchRestores.length,
        0,
        `25.D must NOT call revised_estimation.pro between background pre-sync items (found ${midBatchRestores.length})`
      );

      const postDrainCalls = h25d.postCalls.slice(lastBgIdx + 1);
      const hasFinalRevisedEst = postDrainCalls.some((c) => c.ep === 'revised_estimation.pro');
      const hasFinalRestoreHeading = postDrainCalls.some(
        (c) => c.ep === 'change_re_heading.pro' && String(c.params?.estHeadid) === '200'
      );
      assert.equal(
        hasFinalRevisedEst && hasFinalRestoreHeading,
        true,
        '25.D expected batch-level restoreReSession (revised_estimation.pro + change_re_heading.pro for 200) once after queue drains'
      );
    } finally {
      h25d.cleanup();
    }
  }

  // ---------------------------------------------------------------------------
  // 25.E Guarded Pre-Modal Idle Auto-Prefetch
  // ---------------------------------------------------------------------------
  {
    const headings = [
      { headId: '100', orderNo: '1', name: 'Head A' },
      { headId: '200', orderNo: '2', name: 'Head B' },
    ];
    const htmlA = buildRePageHtml({
      reEstId: '999',
      headings,
      activeHeadId: '100',
      items: [{ headspecid: '8001', slNo: '1', specCode: '1.1', desc: 'Item A', qtyText: '2 nos', rateText: '@ 100.00', amount: 200 }],
    });

    const run25ECase = async ({ jqActive = 0, selTab = 'AH', hasMeasurementFormOpen = false, focusHostInput = false }) => {
      const h = createReModalHarness({
        initialHtml: htmlA,
        initialHeadId: '100',
        testConfig: { idlePrefetchDelayMs: 15, bgPreSyncDelayMs: 25 },
        syncBridgeImpl: (action) => {
          if (action === 're:getContext') {
            return {
              bridged: true,
              ok: true,
              result: {
                curHeadId: '100',
                headOrderNo: '1',
                selTab,
                selItem: '',
                hasMeasurementFormOpen,
                jqActive,
              },
            };
          }
          return { bridged: true, ok: true, result: { refreshed: true } };
        },
        postFormImpl: async (ep) => {
          if (ep === 'revised_estimation.pro') return '<input type="hidden" id="estEditId" value="23021474307">';
          if (ep === 'showApprovedHeadingList.pro') return '<table id="pt-specifications2"></table>';
          return '<table id="pt-specifications"></table>';
        },
      });
      try {
        if (focusHostInput) {
          const inp = h.doc.createElement('input');
          h.doc.body.appendChild(inp);
          inp.focus();
          h.doc.dispatchEvent({ type: 'p3h:re:refreshed' });
        }
        await new Promise((r) => setTimeout(r, 60));
        return h.postCalls.slice();
      } finally {
        h.cleanup();
      }
    };

    const callsBusyJq = await run25ECase({ jqActive: 2 });
    assert.equal(callsBusyJq.length, 0, '25.E must NOT idle auto-prefetch when jqActive > 0');

    const callsAmTab = await run25ECase({ selTab: 'AM' });
    assert.equal(callsAmTab.length, 0, '25.E must NOT idle auto-prefetch when selTab === AM');

    const callsFormOpen = await run25ECase({ hasMeasurementFormOpen: true });
    assert.equal(callsFormOpen.length, 0, '25.E must NOT idle auto-prefetch when hasMeasurementFormOpen === true');

    const callsInputFocused = await run25ECase({ focusHostInput: true });
    assert.equal(callsInputFocused.length, 0, '25.E must NOT idle auto-prefetch when a host input is focused');

    const callsSafeIdle = await run25ECase({ jqActive: 0, selTab: 'AH', hasMeasurementFormOpen: false });
    assert.ok(
      callsSafeIdle.length > 0,
      '25.E expected idle auto-prefetch to fire on cold RE workspace when jqActive === 0 and selTab === AH'
    );

    // AbortSignal aborts on host interaction (pointerdown/keydown on #pt-specifications)
    let capturedSignal = null;
    let releaseSlowWave;
    const slowWaveGate = new Promise((r) => {
      releaseSlowWave = r;
    });
    const doc25E = parseRichHtml(htmlA);
    const db25E = createMockIndexedDb();
    const { extractor: ext25E } = ctx;
    const sandbox25E = {
      Map,
      Set,
      Array,
      Object,
      String,
      Number,
      Boolean,
      Math,
      Date,
      JSON,
      Promise,
      Error,
      RegExp,
      AbortController,
      parseInt,
      parseFloat,
      isNaN,
      isFinite,
      console,
      setTimeout,
      clearTimeout,
      setInterval,
      clearInterval,
      CustomEvent: class {
        constructor(type, init) {
          this.type = type;
          this.detail = init && init.detail;
        }
      },
      MutationObserver: class {
        observe() {}
        disconnect() {}
      },
      DOMParser: class {
        parseFromString(h) {
          return parseMiniHtml(h);
        }
      },
      document: doc25E,
    };
    sandbox25E.window = sandbox25E;
    sandbox25E.globalThis = sandbox25E;
    sandbox25E.__P3H__ = {
      __testConfig: { idlePrefetchDelayMs: 10 },
      db: db25E,
      extractor: {
        ...ext25E,
        syncBridgeCall: (action) =>
          action === 're:getContext'
            ? {
                bridged: true,
                ok: true,
                result: { curHeadId: '100', headOrderNo: '1', selTab: 'AH', selItem: '', hasMeasurementFormOpen: false, jqActive: 0 },
              }
            : { bridged: true, ok: true, result: { refreshed: true } },
        postBatchWave: async (_specs, opts) => {
          if (opts && opts.signal) capturedSignal = opts.signal;
          await slowWaveGate;
          return { resultsByKey: new Map(), errorsByKey: new Map() };
        },
        postForm: async (_ep, _p, _m, sig) => {
          if (sig && !capturedSignal) capturedSignal = sig;
          await slowWaveGate;
          return '<table id="pt-specifications"></table>';
        },
      },
    };
    vm.createContext(sandbox25E);
    runExtScriptInContext('re-batch.js', sandbox25E);

    for (let i = 0; i < 40 && !capturedSignal; i++) {
      await new Promise((r) => setTimeout(r, 10));
    }
    assert.ok(capturedSignal, '25.E expected idle auto-prefetch to pass an AbortSignal');
    assert.equal(capturedSignal.aborted, false, '25.E expected signal not aborted before interaction');

    const specTable = doc25E.getElementById('pt-specifications');
    specTable.dispatchEvent({ type: 'pointerdown', target: specTable });
    assert.equal(capturedSignal.aborted, true, '25.E expected AbortSignal to abort on #pt-specifications pointerdown');
    releaseSlowWave();
  }

  // ---------------------------------------------------------------------------
  // 25.G Wave 2 In-Flight Coordination (Mutations, Heading Switch Abort, Progress)
  // ---------------------------------------------------------------------------
  {
    const headings = [
      { headId: '100', orderNo: '1', name: 'Head A' },
      { headId: '200', orderNo: '2', name: 'Head B' },
    ];
    const htmlA = buildRePageHtml({
      reEstId: '999',
      headings,
      activeHeadId: '100',
      items: [{ headspecid: '8001', slNo: '1', specCode: '1.1', desc: 'Item A', qtyText: '2 nos', rateText: '@ 100.00', amount: 200 }],
    });
    const htmlB = buildRePageHtml({
      reEstId: '999',
      headings,
      activeHeadId: '200',
      items: [{ headspecid: '9001', slNo: '1', specCode: '2.1', desc: 'Item B', qtyText: '5 nos', rateText: '@ 100.00', amount: 500 }],
    });

    const createWaveModalHarness = ({ postFormImpl, asyncBridgeImpl, testConfig, dbOverride }) => {
      const doc = parseRichHtml(htmlA);
      let liveHeadId = '100';
      const pendingTimers = new Set();
      const postCalls = [];
      const bridgeCalls = [];
      const trackedSetTimeout = (fn, ms, ...args) => {
        const t = setTimeout(() => {
          pendingTimers.delete(t);
          fn(...args);
        }, ms);
        pendingTimers.add(t);
        return t;
      };
      const trackedClearTimeout = (t) => {
        pendingTimers.delete(t);
        clearTimeout(t);
      };
      class VmCustomEvent {
        constructor(type, init) {
          this.type = type;
          this.detail = init && init.detail;
        }
      }
      const dbMock = createMockIndexedDb();
      const sandbox = {
        Map,
        Set,
        Array,
        Object,
        String,
        Number,
        Boolean,
        Math,
        Date,
        JSON,
        Promise,
        Error,
        RegExp,
        AbortController,
        parseInt,
        parseFloat,
        isNaN,
        isFinite,
        console,
        setTimeout: trackedSetTimeout,
        clearTimeout: trackedClearTimeout,
        setInterval,
        clearInterval,
        confirm: () => true,
        alert: () => {},
        CustomEvent: VmCustomEvent,
        MutationObserver: class {
          observe() {}
          disconnect() {}
        },
        DOMParser: class {
          parseFromString(h) {
            return parseMiniHtml(h);
          }
        },
        document: doc,
      };
      sandbox.window = sandbox;
      sandbox.globalThis = sandbox;
      sandbox.__P3H__ = {
        __testConfig: testConfig || { idlePrefetchDelayMs: 60000, bgPreSyncDelayMs: 60000 },
        db: dbOverride || dbMock,
        extractor: {
          ...extractor,
          syncBridgeCall: (action, payload) => {
            bridgeCalls.push({ kind: 'sync', action, payload });
            if (action === 're:getContext') {
              const orderEl = doc.getElementById('headorderNo' + liveHeadId);
              return {
                bridged: true,
                ok: true,
                result: {
                  curHeadId: liveHeadId,
                  headOrderNo: orderEl ? orderEl.value : '1',
                  selTab: 'AH',
                  selItem: '',
                  hasMeasurementFormOpen: false,
                  jqActive: 0,
                },
              };
            }
            return { bridged: true, ok: true, result: { refreshed: true } };
          },
          postForm: async (ep, params, allowMut, signal) => {
            postCalls.push({ ep, params, signal });
            return postFormImpl(ep, params, allowMut, signal);
          },
          postBatchWave: async (specs, opts) => {
            const resultsByKey = new Map();
            const errorsByKey = new Map();
            const sig = opts && opts.signal;
            await Promise.all(
              (specs || []).map(async (sp) => {
                try {
                  postCalls.push({ ep: sp.endpoint, params: sp.params, signal: sig });
                  const html = await postFormImpl(sp.endpoint, sp.params, sp.isAjax, sig);
                  resultsByKey.set(sp.key, html);
                } catch (err) {
                  errorsByKey.set(sp.key, err);
                }
              })
            );
            return { resultsByKey, errorsByKey };
          },
        },
      };

      doc.addEventListener('p3h:bridge:req', (ev) => {
        const req = JSON.parse(ev.detail);
        bridgeCalls.push({ kind: 'async', action: req.action, payload: req.payload });
        Promise.resolve()
          .then(() =>
            asyncBridgeImpl
              ? asyncBridgeImpl(req.action, req.payload, {
                  setLivePageHtml: (html, nextHeadId) => {
                    liveHeadId = String(nextHeadId);
                    const parsed = parseRichHtml(html);
                    for (const sel of ['.pt-left-est', '#pt-specifications', '#pt-specifications2']) {
                      const curEl = doc.querySelector(sel);
                      const nextEl = parsed.querySelector(sel);
                      if (curEl && nextEl) curEl.innerHTML = nextEl.innerHTML;
                    }
                  },
                })
              : { ok: true, result: { ok: true, curHeadId: liveHeadId } }
          )
          .then((res) => {
            doc.dispatchEvent(
              new VmCustomEvent('p3h:bridge:res', {
                detail: JSON.stringify({
                  id: req.id,
                  ok: res && res.ok !== undefined ? Boolean(res.ok) : true,
                  result: res && 'result' in res ? res.result : res,
                  error: res && res.error ? res.error : null,
                }),
              })
            );
          });
      });

      vm.createContext(sandbox);
      runExtScriptInContext('re-batch.js', sandbox);

      return {
        doc,
        postCalls,
        bridgeCalls,
        openModal: () => {
          const btn = doc.getElementById('p3h-re-batch-btn');
          assert.ok(btn, '25.G expected #p3h-re-batch-btn');
          btn.click();
        },
        switchTo: (headId) => {
          const sel = doc.getElementById('p3h-re-heading-select');
          sel.value = String(headId);
          sel.dispatchEvent({ type: 'change', target: sel });
        },
        cleanup: () => {
          for (const t of Array.from(pendingTimers)) trackedClearTimeout(t);
          const cancelBtn = doc.getElementById('p3h-re-cancel-btn');
          if (cancelBtn) cancelBtn.click();
        },
      };
    };

    const waitUntilUnlocked = async (doc) => {
      const viewFilter = doc.getElementById('p3h-re-view-filter');
      const syncOverlay = doc.getElementById('p3h-re-sync-overlay');
      for (
        let i = 0;
        i < 40 &&
        (doc.querySelectorAll('tr.p3h-re-row').length === 0 ||
          viewFilter?.disabled ||
          syncOverlay?.style?.display !== 'none');
        i++
      ) {
        await new Promise((r) => setTimeout(r, 10));
      }
      assert.equal(syncOverlay?.style?.display, 'none', '25.G expected #p3h-re-sync-overlay hidden after Wave 1');
      assert.equal(Boolean(viewFilter?.disabled), false, '25.G expected modal unlocked (!disabled) after Wave 1');
    };

    // 25.G.1 Mutation (Check TBE / save) waits until Wave 2 AND restoreReSession settle
    {
      let releaseDev;
      const devGate = new Promise((r) => {
        releaseDev = r;
      });
      let releaseRestore;
      const restoreGate = new Promise((r) => {
        releaseRestore = r;
      });
      let devRequested = false;
      let restoreStarted = false;
      const tbeMutationCalls = [];

      const h1 = createWaveModalHarness({
        postFormImpl: async (ep) => {
          if (ep === 're_deviation_statement.pro') {
            devRequested = true;
            await devGate;
            return '<table id="pt-specifications"></table>';
          }
          if (ep === 'revised_estimation.pro') {
            restoreStarted = true;
            await restoreGate;
            return '<input type="hidden" id="estEditId" value="23021474307">';
          }
          if (ep === 'change_re_heading.pro') return htmlA;
          if (ep === 'call_to_be_executed.pro' || ep === 'save_re_to_be_executed.pro') {
            tbeMutationCalls.push(ep);
            return '<table id="pt-specifications"></table>';
          }
          if (ep === 'showApprovedHeadingList.pro') return '<table id="pt-specifications2"></table>';
          return '<table id="pt-specifications"></table>';
        },
      });

      try {
        h1.openModal();
        await waitUntilUnlocked(h1.doc);
        assert.equal(devRequested, true, '25.G.1 expected Wave 2 re_deviation_statement.pro in flight');

        const scanBtn = h1.doc.getElementById('p3h-re-scan-btn');
        assert.ok(scanBtn, '25.G.1 expected #p3h-re-scan-btn');
        scanBtn.click();
        await new Promise((r) => setTimeout(r, 20));
        assert.equal(
          tbeMutationCalls.length,
          0,
          `25.G.1 server mutation (${tbeMutationCalls.join(',')}) must NOT start while re_deviation_statement.pro is pending`
        );

        releaseDev();
        for (let i = 0; i < 30 && !restoreStarted; i++) {
          await new Promise((r) => setTimeout(r, 10));
        }
        assert.equal(restoreStarted, true, '25.G.1 expected restoreReSession (revised_estimation.pro) to start');
        await new Promise((r) => setTimeout(r, 15));
        assert.equal(
          tbeMutationCalls.length,
          0,
          '25.G.1 server mutation must NOT start while restoreReSession (revised_estimation.pro) is pending'
        );

        releaseRestore();
        for (let i = 0; i < 30 && tbeMutationCalls.length === 0; i++) {
          await new Promise((r) => setTimeout(r, 10));
        }
        assert.ok(
          tbeMutationCalls.length >= 1,
          '25.G.1 expected queued server mutation to run after Wave 2 and restoreReSession settled'
        );
      } finally {
        if (releaseDev) releaseDev();
        if (releaseRestore) releaseRestore();
        h1.cleanup();
      }
    }

    // 25.G.2 Heading switch aborts Wave 2 AbortSignal, awaits settlement before re:switchHeading, and avoids stale restore
    {
      let releaseDev2;
      const devGate2 = new Promise((r) => {
        releaseDev2 = r;
      });
      let capturedWave2Signal = null;
      let switched = false;
      const staleRestoreHeads = [];

      const h2 = createWaveModalHarness({
        asyncBridgeImpl: async (action, payload, helpers) => {
          if (action === 're:switchHeading' && String(payload.headId) === '200') {
            helpers.setLivePageHtml(htmlB, '200');
            return { ok: true, result: { ok: true, curHeadId: '200' } };
          }
          return { ok: true, result: { ok: true } };
        },
        postFormImpl: async (ep, params, _allowMut, signal) => {
          if (ep === 're_deviation_statement.pro' && !switched) {
            capturedWave2Signal = signal || null;
            await devGate2;
            return '<table id="pt-specifications"></table>';
          }
          if (ep === 'change_re_heading.pro') {
            if (switched) staleRestoreHeads.push(String(params?.estHeadid || ''));
            return String(params?.estHeadid) === '200' ? htmlB : htmlA;
          }
          if (ep === 'revised_estimation.pro') return '<input type="hidden" id="estEditId" value="23021474307">';
          if (ep === 'showApprovedHeadingList.pro') return '<table id="pt-specifications2"></table>';
          return '<table id="pt-specifications"></table>';
        },
      });

      try {
        h2.openModal();
        await waitUntilUnlocked(h2.doc);

        switched = true;
        h2.switchTo('200');
        await new Promise((r) => setTimeout(r, 20));

        assert.ok(capturedWave2Signal, '25.G.2 expected Wave 2 re_deviation_statement.pro to receive an AbortSignal');
        assert.equal(
          capturedWave2Signal.aborted,
          true,
          '25.G.2 expected Wave 2 AbortSignal to become aborted on switchModalHeading'
        );
        const switchCallsBeforeSettle = h2.bridgeCalls.filter(
          (c) => c.kind === 'async' && c.action === 're:switchHeading'
        );
        assert.equal(
          switchCallsBeforeSettle.length,
          0,
          '25.G.2 expected re:switchHeading to wait until Wave 2 call settles'
        );

        releaseDev2();
        await new Promise((r) => setTimeout(r, 60));

        const switchCallsAfterSettle = h2.bridgeCalls.filter(
          (c) => c.kind === 'async' && c.action === 're:switchHeading'
        );
        assert.ok(
          switchCallsAfterSettle.length >= 1,
          '25.G.2 expected re:switchHeading to execute after Wave 2 settled'
        );
        assert.equal(
          staleRestoreHeads.includes('100'),
          false,
          `25.G.2 expected no stale change_re_heading.pro back to 100 (got ${JSON.stringify(staleRestoreHeads)})`
        );
      } finally {
        if (releaseDev2) releaseDev2();
        h2.cleanup();
      }
    }

    // 25.G.3 Non-auth Wave 2 failure after Wave 1 unlock finishes #p3h-re-pbar at 100%
    {
      let releaseDev3;
      const devGate3 = new Promise((r) => {
        releaseDev3 = r;
      });
      const h3 = createWaveModalHarness({
        postFormImpl: async (ep) => {
          if (ep === 're_deviation_statement.pro') {
            await devGate3;
            throw Object.assign(new Error('HTTP_500'), { statusCode: 500, endpoint: ep });
          }
          if (ep === 'revised_estimation.pro') return '<input type="hidden" id="estEditId" value="23021474307">';
          if (ep === 'showApprovedHeadingList.pro') return '<table id="pt-specifications2"></table>';
          return '<table id="pt-specifications"></table>';
        },
      });

      try {
        h3.openModal();
        await waitUntilUnlocked(h3.doc);
        releaseDev3();
        await new Promise((r) => setTimeout(r, 50));

        const pbar = h3.doc.getElementById('p3h-re-pbar');
        assert.ok(pbar, '25.G.3 expected #p3h-re-pbar element');
        const progressVal =
          typeof pbar.style.getPropertyValue === 'function'
            ? pbar.style.getPropertyValue('--p3h-progress')
            : pbar.style['--p3h-progress'];
        assert.equal(
          progressVal === '1' || progressVal === '100%' || pbar.style.width === '100%',
          true,
          `25.G.3 expected #p3h-re-pbar to finish at 100% (got --p3h-progress=${progressVal}, width=${pbar.style.width}, transform=${pbar.style.transform})`
        );
      } finally {
        if (releaseDev3) releaseDev3();
        h3.cleanup();
      }
    }

    // -------------------------------------------------------------------------
    // 25.H Review Bug Regression Tests (Idle Prefetch Coordination, BG Pre-Sync AbortSignal, Restore Heading Skip)
    // -------------------------------------------------------------------------

    // 25.H.5a Idle auto-prefetch passes active reEstId to hydration and unlocks modal before restoreReSession settles
    {
      const getByProjCalls = [];
      let getAllCalls = 0;
      const baseDb = createMockIndexedDb();
      const spyDb = {
        ...baseDb,
        getReHelperBundles: async (reEstId) => {
          getByProjCalls.push(String(reEstId));
          return baseDb.getReHelperBundles(reEstId);
        },
        getAllReHelperBundles: async () => {
          getAllCalls++;
          return baseDb.getAllReHelperBundles();
        },
      };

      let releaseRestore5a;
      const restoreGate5a = new Promise((r) => {
        releaseRestore5a = r;
      });
      let devRequested5a = false;
      let restoreStarted5a = false;

      const h5a = createWaveModalHarness({
        testConfig: { idlePrefetchDelayMs: 10, bgPreSyncDelayMs: 60000 },
        dbOverride: spyDb,
        postFormImpl: async (ep) => {
          if (ep === 'embookAE_pending_head.pro') {
            return '<table id="pt-specifications"><tbody><tr class="pt-sp-middle"><td colspan="4" onclick="callnewmeasurementright(\'8001\')">Item</td></tr><tr><td colspan="2"><b>Total</b></td><td><b>1.00000</b></td><td><b>nos</b></td></tr></tbody></table>';
          }
          if (ep === 're_deviation_statement.pro') {
            devRequested5a = true;
            return '<table id="pt-specifications"></table>';
          }
          if (ep === 'revised_estimation.pro') {
            restoreStarted5a = true;
            await restoreGate5a;
            return '<input type="hidden" id="estEditId" value="23021474307">';
          }
          if (ep === 'showApprovedHeadingList.pro') return '<table id="pt-specifications2"></table>';
          return '<table id="pt-specifications"></table>';
        },
      });

      try {
        for (let i = 0; i < 40 && !restoreStarted5a; i++) {
          await new Promise((r) => setTimeout(r, 15));
        }
        assert.equal(devRequested5a, true, '25.H.5a expected idle auto-prefetch to complete deviation fetch');
        assert.equal(restoreStarted5a, true, '25.H.5a expected idle auto-prefetch restoreReSession to be in flight');
        assert.deepEqual(getByProjCalls.includes('999'), true, '25.H.5a expected ensureReCacheHydrated to receive reEstId 999');
        assert.equal(getAllCalls, 0, '25.H.5a expected zero getAllReHelperBundles calls');

        // Opening modal while idle prefetch's restoreReSession is still blocked must NOT stall behind restoreGate5a
        h5a.openModal();
        await new Promise((r) => setTimeout(r, 20));
        const rows5a = h5a.doc.querySelectorAll('tr.p3h-re-row');
        const viewFilter5a = h5a.doc.getElementById('p3h-re-view-filter');
        const syncOverlay5a = h5a.doc.getElementById('p3h-re-sync-overlay');
        assert.ok(rows5a.length > 0, '25.H.5a expected modal rows rendered immediately');
        assert.equal(Boolean(viewFilter5a?.disabled), false, '25.H.5a expected modal unlocked while restoreReSession in flight');
        assert.notEqual(syncOverlay5a?.style?.display, 'flex', '25.H.5a expected sync overlay not blocking');
      } finally {
        if (releaseRestore5a) releaseRestore5a();
        h5a.cleanup();
      }
    }

    // 25.H.5b Heading switch while idle prefetch Wave 2 is in flight aborts idle signal & awaits settlement
    {
      let releaseDev5b;
      const devGate5b = new Promise((r) => {
        releaseDev5b = r;
      });
      let capturedIdleSignal = null;
      let devSettled5b = false;

      const h5b = createWaveModalHarness({
        testConfig: { idlePrefetchDelayMs: 10, bgPreSyncDelayMs: 60000 },
        postFormImpl: async (ep, _params, _allowMut, sig) => {
          if (ep === 're_deviation_statement.pro') {
            capturedIdleSignal = sig || null;
            await devGate5b;
            devSettled5b = true;
            return '<table id="pt-specifications"></table>';
          }
          if (ep === 'showApprovedHeadingList.pro') return '<table id="pt-specifications2"></table>';
          if (ep === 'revised_estimation.pro') return '<input type="hidden" id="estEditId" value="23021474307">';
          return '<table id="pt-specifications"></table>';
        },
        asyncBridgeImpl: (action, payload, helpers) => {
          if (action === 're:switchHeading' && String(payload?.headId) === '200') {
            helpers.setLivePageHtml(htmlB, '200');
            return { ok: true, result: { ok: true, curHeadId: '200' } };
          }
          return { ok: true, result: { ok: true } };
        },
      });

      try {
        for (let i = 0; i < 40 && !capturedIdleSignal; i++) {
          await new Promise((r) => setTimeout(r, 15));
        }
        assert.ok(capturedIdleSignal, '25.H.5b expected idle auto-prefetch to start re_deviation_statement.pro');

        h5b.openModal();
        await new Promise((r) => setTimeout(r, 15));
        h5b.switchTo('200');
        await new Promise((r) => setTimeout(r, 25));

        assert.equal(capturedIdleSignal.aborted, true, '25.H.5b expected switchModalHeading to abort in-flight idle prefetch');
        const swBefore = h5b.bridgeCalls.filter((c) => c.kind === 'async' && c.action === 're:switchHeading');
        assert.equal(swBefore.length, 0, '25.H.5b expected re:switchHeading to wait until aborted idle prefetch settles');

        releaseDev5b();
        await new Promise((r) => setTimeout(r, 60));

        assert.equal(devSettled5b, true, '25.H.5b expected idle prefetch deviation to settle');
        const swAfter = h5b.bridgeCalls.filter((c) => c.kind === 'async' && c.action === 're:switchHeading');
        assert.ok(swAfter.length >= 1, '25.H.5b expected re:switchHeading to run after idle prefetch settled');
      } finally {
        if (releaseDev5b) releaseDev5b();
        h5b.cleanup();
      }
    }

    // 25.H.6 Background pre-sync passes AbortSignal and aborts immediately on switchModalHeading
    {
      let releaseBgDev;
      const bgDevGate = new Promise((r) => {
        releaseBgDev = r;
      });
      let bgDevSignal = null;
      let bgDevStarted = false;

      const h6 = createWaveModalHarness({
        testConfig: { idlePrefetchDelayMs: 60000, bgPreSyncDelayMs: 15, bgPreSyncLoopDelayMs: 15 },
        postFormImpl: async (ep, params, _allowMut, sig) => {
          if (ep === 're_deviation_statement.pro' && String(params?.estHeadId || '') === '200') {
            bgDevStarted = true;
            bgDevSignal = sig || null;
            await bgDevGate;
            return '<table id="pt-specifications"></table>';
          }
          if (ep === 'showApprovedHeadingList.pro') return '<table id="pt-specifications2"></table>';
          if (ep === 'revised_estimation.pro') return '<input type="hidden" id="estEditId" value="23021474307">';
          return '<table id="pt-specifications"></table>';
        },
        asyncBridgeImpl: (action, payload, helpers) => {
          if (action === 're:switchHeading' && String(payload?.headId) === '200') {
            helpers.setLivePageHtml(htmlB, '200');
            return { ok: true, result: { ok: true, curHeadId: '200' } };
          }
          return { ok: true, result: { ok: true } };
        },
      });

      try {
        h6.openModal();
        for (let i = 0; i < 60 && !bgDevStarted; i++) {
          await new Promise((r) => setTimeout(r, 15));
        }
        assert.equal(bgDevStarted, true, '25.H.6 expected background pre-sync for heading 200 to start');
        assert.ok(bgDevSignal, '25.H.6 expected background pre-sync to pass an AbortSignal');
        assert.equal(bgDevSignal.aborted, false, '25.H.6 expected signal not aborted before heading switch');

        h6.switchTo('200');
        await new Promise((r) => setTimeout(r, 20));
        assert.equal(bgDevSignal.aborted, true, '25.H.6 expected switchModalHeading to abort background pre-sync signal');
      } finally {
        if (releaseBgDev) releaseBgDev();
        h6.cleanup();
      }
    }

    // 25.H.7 ensureServerHeadingRestoredToLive honors skipActiveRestoreHeading on heading switch
    {
      let releaseBgRestore;
      const bgRestoreGate = new Promise((r) => {
        releaseBgRestore = r;
      });
      let bgDone = false;
      let restoreRevEstStarted = false;
      const staleHeadRestores = [];
      let switchedTo200 = false;

      const h7 = createWaveModalHarness({
        testConfig: { idlePrefetchDelayMs: 60000, bgPreSyncDelayMs: 15, bgPreSyncLoopDelayMs: 15 },
        postFormImpl: async (ep, params) => {
          if (ep === 're_deviation_statement.pro' && String(params?.estHeadId || '') === '200') {
            bgDone = true;
            return '<table id="pt-specifications"></table>';
          }
          if (ep === 'revised_estimation.pro') {
            if (bgDone && !switchedTo200) {
              restoreRevEstStarted = true;
              await bgRestoreGate;
            }
            return '<input type="hidden" id="estEditId" value="23021474307">';
          }
          if (ep === 'change_re_heading.pro' && String(params?.estHeadid || '') === '100' && switchedTo200) {
            staleHeadRestores.push('100');
          }
          if (ep === 'showApprovedHeadingList.pro') return '<table id="pt-specifications2"></table>';
          return '<table id="pt-specifications"></table>';
        },
        asyncBridgeImpl: (action, payload, helpers) => {
          if (action === 're:switchHeading' && String(payload?.headId) === '200') {
            helpers.setLivePageHtml(htmlB, '200');
            return { ok: true, result: { ok: true, curHeadId: '200' } };
          }
          return { ok: true, result: { ok: true } };
        },
      });

      try {
        h7.openModal();
        for (let i = 0; i < 60 && !restoreRevEstStarted; i++) {
          await new Promise((r) => setTimeout(r, 15));
        }
        assert.equal(restoreRevEstStarted, true, '25.H.7 expected batch-level ensureServerHeadingRestoredToLive to start after queue drain');

        switchedTo200 = true;
        h7.switchTo('200');
        await new Promise((r) => setTimeout(r, 20));
        releaseBgRestore();
        await new Promise((r) => setTimeout(r, 60));

        assert.equal(
          staleHeadRestores.length,
          0,
          `25.H.7 expected ensureServerHeadingRestoredToLive to skip stale change_re_heading.pro to 100 on heading switch (got ${JSON.stringify(staleHeadRestores)})`
        );
      } finally {
        if (releaseBgRestore) releaseBgRestore();
        h7.cleanup();
      }
    }
  }
}
