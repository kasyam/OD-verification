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
  // 12. UI Cleanup, Multi-Component Detail Isolation (14166/2026) & Stage Removal
  // ---------------------------------------------------------------------------
  {
    const fs = require('node:fs');
    const path = require('node:path');
    const { fileURLToPath } = require('node:url');

    // Req 1: Clean scan progress messages & absence of batch/rate/token jargon
    const msg1 = overlay.formatScanProgressMessage({
      startIndex: 0,
      sliceCount: 6,
      total: 50,
      firstFileNumber: 'PWD/BLDG/FL/14166/2026',
      processed: 0,
      batchSize: 6,
      elapsedSec: 0,
    });
    assert.equal(msg1, 'Scanning 1–6/50: PWD/BLDG/FL/14166/2026...');
    assert.equal(/batch|works\/s|works\/sec|×|token/i.test(msg1), false);

    const msg2 = overlay.formatScanProgressMessage({
      startIndex: 6,
      sliceCount: 6,
      total: 50,
      firstFileNumber: 'PWD/BLDG/FL/14166/2026',
      processed: 6,
      batchSize: 6,
      elapsedSec: 5,
    });
    assert.equal(msg2, 'Scanning 7–12/50 (~37s left): PWD/BLDG/FL/14166/2026...');
    assert.equal(/batch|works\/s|works\/sec|×|token/i.test(msg2), false);

    const extDir = ctx.extDir;
    const overlaySrc = fs.readFileSync(path.join(extDir, 'overlay.js'), 'utf8');
    assert.equal(overlaySrc.includes('works/s'), false);
    assert.equal(overlaySrc.includes('× batch'), false);
    assert.equal(overlaySrc.includes('(token protected)'), false);
    assert.equal(overlaySrc.includes('Fast Batch'), false);
    assert.equal(overlaySrc.includes('Turbo Batch'), false);
    assert.equal(overlaySrc.includes('Safe Sequential'), false);

    // Req 2 & Req 3: PWD/BLDG/FL/14166/2026 multi-component isolation & no "Stage:" clutter
    const comp1Pd = {
      fetchedAt: '2026-11-22T00:00:00Z',
      extractorVersion: 3,
      constituency: 'ARANMULA',
      parliamentConstituency: 'PATHANAMTHITTA',
      asNo: 'AS/14166/1',
      asDate: '10-08-2026',
      tsNo: 'TS/14166/1',
      tsDate: '12-08-2026',
      tsAmount: '350000',
      agreedPac: '314452',
      negotiatedRate: '(+)0',
      contractor: { name: 'XAVIER JOSEPH', mobile: '9048696154' },
      periodYears: 0,
      periodMonths: 1,
      periodDays: 0,
      periodText: '1 Month',
      shoDate: '24-08-2026',
      isUrgentPreAgreement: true,
      hasLoa: false,
    };
    const comp2Pd = {
      fetchedAt: '2026-11-22T00:00:00Z',
      extractorVersion: 3,
      constituency: 'ARANMULA',
      parliamentConstituency: 'PATHANAMTHITTA',
      asNo: 'AS/14166/2',
      asDate: '15-08-2026',
      tsNo: '',
      tsDate: '',
      tsAmount: '',
      agreedPac: '',
      negotiatedRate: '',
      contractor: { name: 'AC TECH CORP' },
      periodYears: 0,
      periodMonths: 0,
      periodDays: 0,
      periodText: '',
      shoDate: '',
      isUrgentPreAgreement: true,
      hasLoa: false,
    };
    const w14166Split = {
      fileId: '2661614167',
      fileNumber: 'PWD/BLDG/FL/14166/2026',
      subject: 'VVIP Visit - Rest House Aranmula',
      components: [
        {
          estmainid: '2615630',
          hasEBillStage: true,
          hasEmbook: true,
          hasPostTender: true,
          componentLabel: 'General Electrical Work[PWD/BLDG/EST/14166/2026_6_1_1]',
          mbookStatus: 'Closed',
          wcaStage: 'eMBook Pending with AE | Activate eMBook to AE | EST TS AE level | For TS Estimate',
          bills: [
            {
              billTypeAndNo: 'PWD/BLDG/EB/14166/2026_6_1_1_Final',
              status: 'Pending',
              grandTotal: '314452',
            },
          ],
          details: comp1Pd,
        },
        {
          estmainid: null,
          hasEBillStage: false,
          hasEmbook: true,
          hasPostTender: true,
          componentLabel: 'Electrical AC Work[PWD/BLDG/EST/14166/2026_13_1_1]',
          mbookStatus: 'Active',
          wcaStage: 'eMBook Pending with AE | Activate eMBook to AE | EST TS AE level | For TS Estimate',
          bills: [],
          details: comp2Pd,
        },
      ],
      projectDetails: { ...comp1Pd },
    };
    const sum14166Split = extractor.analyzeWorkRecord(w14166Split);
    assert.equal(sum14166Split.hasIndependentActivities, true);

    // hasIndependentActivities is false for single-component & single-group composite works
    const wSingle = {
      fileId: '107175',
      fileNumber: 'PWD/BLDG/FL/107175/2021',
      components: [
        {
          estmainid: '21939051',
          hasEBillStage: true,
          componentLabel: 'Electrical Lift Work[PWD/BLDG/EST/107175/2021_15_1_1]',
          wcaStage: 'eMBook Pending with AE | Activate eMBook to AE | EST TS AE level | For TS Estimate',
          bills: [],
          details: comp1Pd,
        },
      ],
      projectDetails: comp1Pd,
    };
    const sumSingle = extractor.analyzeWorkRecord(wSingle);
    assert.equal(sumSingle.hasIndependentActivities, false);

    const wCompSingleGroup = {
      fileId: '1846',
      fileNumber: 'PWD/BLDG/FL/1846/2023',
      components: [
        {
          estmainid: '101',
          hasEBillStage: true,
          workGroup: 'Phase 2',
          componentLabel: 'Composite Civil Work[EST/1846_9_1_1]',
          bills: [],
          details: comp1Pd,
        },
        {
          estmainid: '102',
          hasEBillStage: true,
          workGroup: 'Phase 2',
          componentLabel: 'Composite Electrical Work[EST/1846_17_1_1]',
          bills: [],
          details: comp1Pd,
        },
        {
          estmainid: '103',
          hasEBillStage: true,
          workGroup: 'Phase 2',
          componentLabel: 'Composite Final Component[EST/1846_23_2_1]',
          bills: [],
          details: comp1Pd,
        },
      ],
      projectDetails: comp1Pd,
    };
    const sumCompSingleGroup = extractor.analyzeWorkRecord(wCompSingleGroup);
    assert.equal(sumCompSingleGroup.isCompositeWork, true);
    assert.equal(sumCompSingleGroup.hasIndependentActivities, false);

    // Drawer top card shows Project Overview WITHOUT Component 1 details
    const overviewHtml = overlay.renderProjectDetailsCard(w14166Split, sum14166Split);
    assert.ok(overviewHtml.includes('Project Overview'));
    assert.ok(overviewHtml.includes('ARANMULA'));
    assert.ok(overviewHtml.includes('2 Activities'));
    assert.equal(overviewHtml.includes('TS/14166/1'), false);
    assert.equal(overviewHtml.includes('XAVIER JOSEPH'), false);
    assert.equal(overviewHtml.includes('24-08-2026'), false);
    assert.equal(overviewHtml.includes('23-09-2026'), false);

    // Drawer component cards render concerned activity's own details cleanly & omit Stage: clutter
    const cardsHtml = overlay.renderComponentCardsHtml(w14166Split, sum14166Split);
    const splitCards = cardsHtml.split('<div class="p3h-comp-card">').slice(1);
    assert.equal(splitCards.length, 2);
    assert.ok(splitCards[0].includes('AS/14166/1'));
    assert.ok(splitCards[0].includes('TS/14166/1'));
    assert.ok(splitCards[0].includes('XAVIER JOSEPH'));
    assert.ok(splitCards[0].includes('24-08-2026'));
    assert.ok(splitCards[0].includes('23-09-2026'));

    assert.ok(splitCards[1].includes('AS/14166/2'));
    assert.ok(splitCards[1].includes('AC TECH CORP'));
    assert.equal(splitCards[1].includes('AS/14166/1'), false);
    assert.equal(splitCards[1].includes('TS/14166/1'), false);
    assert.equal(splitCards[1].includes('XAVIER JOSEPH'), false);
    assert.equal(splitCards[1].includes('24-08-2026'), false);
    assert.equal(splitCards[1].includes('23-09-2026'), false);

    for (const html of [cardsHtml, overlay.renderComponentCardsHtml(wSingle, sumSingle)]) {
      assert.equal(html.includes('Stage:'), false);
      assert.equal(html.includes('eMBook Pending with AE'), false);
      assert.equal(html.includes('Activate eMBook to AE'), false);
      assert.equal(html.includes('EST TS AE level'), false);
      assert.equal(html.includes('For TS Estimate'), false);
    }

    // Register isolation for Activity-wise & File-wise views
    const actRows14166 = register.buildActivityRegisterRows([w14166Split], 'all', '22-11-2026');
    assert.equal(actRows14166.length, 2);
    assert.equal(actRows14166[1].activityName, 'Electrical AC Work');
    assert.equal(actRows14166[1].asNo, 'AS/14166/2');
    assert.equal(actRows14166[1].tsNo, '');
    assert.equal(actRows14166[1].periodText, '');
    assert.equal(actRows14166[1].shoDate, '');
    assert.equal(actRows14166[1].completionDate, '');
    assert.equal(actRows14166[1].contractorName, 'AC TECH CORP');

    const fileRow14166 = register.buildRegisterRow(w14166Split, 0, '22-11-2026');
    assert.equal(fileRow14166.hasSplitActivityDetails, true);
    assert.equal(fileRow14166.constituency, 'ARANMULA');
    assert.equal(fileRow14166.tsNo, '');
    assert.equal(fileRow14166.contractorName, '');
    assert.equal(fileRow14166.shoDate, '');
    assert.equal(fileRow14166.completionDate, '');
    assert.equal(fileRow14166.scheduleStatusLabel, 'Per Activity');
    assert.equal(fileRow14166.financialPct, null);

    // Deactivation detection via wcaStage still works internally
    const deactViaWca = extractor.analyzeWorkRecord({
      fileId: '991',
      fileNumber: 'PWD/BLDG/FL/991/2026',
      components: [
        {
          componentLabel: 'General Electrical Work[EST/991]',
          wcaStage: 'Deactivated',
          bills: [],
        },
      ],
      projectDetails: comp1Pd,
    });
    assert.equal(deactViaWca.components[0].isDeactivated, true);

    // Ongoing Works table row badges isolate per-component bills, financial %, and due dates
    const w14166BadgeTest = {
      ...w14166Split,
      components: [
        w14166Split.components[0],
        {
          ...w14166Split.components[1],
          details: {
            ...comp2Pd,
            periodYears: 0,
            periodMonths: 1,
            periodDays: 0,
            periodText: '1 Month',
            shoDate: '25-08-2026',
          },
        },
      ],
    };
    const sum14166Badge = extractor.analyzeWorkRecord(w14166BadgeTest);
    const badgeHtml = overlay.renderWorkRowBadgesHtml(w14166BadgeTest, sum14166Badge, '01-09-2026');
    const [topProjectHtml, actLinesSection = ''] = badgeHtml.split('<div class="p3h-comp-status-lines">');
    const actLineHtmls = actLinesSection.split('<div class="p3h-comp-status-line">').slice(1);
    assert.equal(actLineHtmls.length, 2);

    assert.ok(topProjectHtml.includes('Partial Final (1/2)'));
    assert.ok(topProjectHtml.includes('Bill Details'));
    assert.equal(topProjectHtml.includes('Pending'), false);
    assert.equal(topProjectHtml.includes('3,14,452.00'), false);
    assert.equal(topProjectHtml.includes('89.8%'), false);
    assert.equal(topProjectHtml.includes('23-09-2026'), false);
    assert.equal(topProjectHtml.includes('24-09-2026'), false);

    assert.ok(actLineHtmls[0].includes('General Electrical Work: Final (1)'));
    assert.ok(actLineHtmls[0].includes('Pending'));
    assert.ok(actLineHtmls[0].includes('₹3,14,452.00 (89.8%)'));
    assert.equal(actLineHtmls[0].includes('24-09-2026'), false);

    assert.ok(actLineHtmls[1].includes('Electrical AC Work:'));
    assert.ok(actLineHtmls[1].includes('24-09-2026'));
    assert.equal(actLineHtmls[1].includes('Pending'), false);
    assert.equal(actLineHtmls[1].includes('3,14,452.00'), false);
    assert.equal(actLineHtmls[1].includes('23-09-2026'), false);

    // Pagination scroll reset: scrollWorksTableToTop blurs paginate focus, resets scrollBody, and scrolls to toolbar
    const origWin = globalThis.window;
    const origDoc = globalThis.document;
    try {
      let blurred = false;
      let scrolledArgs = null;
      const paginateBtn = {
        closest: (sel) => (sel === '.dataTables_paginate' ? {} : null),
        blur: () => {
          blurred = true;
        },
      };
      const scrollBody = {
        scrollTop: 420,
        scrollHeight: 1200,
        clientHeight: 400,
      };
      const toolbarEl = {
        parentElement: null,
        getBoundingClientRect: () => ({ top: -480 }),
      };
      const mockTable = {
        closest: (sel) => (sel === '.dataTables_scrollBody' ? scrollBody : null),
      };
      globalThis.document = {
        activeElement: paginateBtn,
        body: {},
        documentElement: {},
        getElementById: (id) => (id === 'p3h-toolbar' ? toolbarEl : null),
      };
      globalThis.window = {
        scrollY: 1000,
        getComputedStyle: () => ({ overflowY: 'visible' }),
        scrollTo: (opts) => {
          scrolledArgs = opts;
        },
      };
      overlay.scrollWorksTableToTop(mockTable);
      assert.equal(blurred, true);
      assert.equal(scrollBody.scrollTop, 0);
      assert.deepEqual(scrolledArgs, { top: 508, behavior: 'auto' });
    } finally {
      if (origWin === undefined) delete globalThis.window;
      else globalThis.window = origWin;
      if (origDoc === undefined) delete globalThis.document;
      else globalThis.document = origDoc;
    }

    // page-bridge.js emits p3h:dt:draw with pageChanged: true after page.dt -> draw.dt, and false on plain draw.dt
    const vm = require('node:vm');
    const bridgeListeners = {};
    const dispatchedEvents = [];
    const jqHandlers = {};
    const mockTableNode = { id: 'pt-file_table_list' };
    const mockDt = {
      rows: () => ({ nodes: () => ({ each: () => {} }) }),
    };
    const bridgeSandbox = {
      Symbol,
      Set,
      WeakMap,
      Array,
      JSON,
      String,
      Boolean,
      Number,
      Error,
      CustomEvent: class {
        constructor(type, init) {
          this.type = type;
          this.detail = init && init.detail;
        }
      },
      document: {
        querySelector: (sel) => (sel === '#pt-file_table_list' ? mockTableNode : null),
        querySelectorAll: () => [],
        getElementById: () => null,
        addEventListener: (name, fn) => {
          bridgeListeners[name] = fn;
        },
        dispatchEvent: (ev) => {
          dispatchedEvents.push(ev);
        },
      },
      window: {},
    };
    const jqFn = (el) => ({
      DataTable: () => mockDt,
      off: () => jqFn(el),
      on: (evName, fn) => {
        jqHandlers[evName] = fn;
        return jqFn(el);
      },
    });
    jqFn.fn = {
      dataTable: {
        isDataTable: () => true,
        ext: { search: [] },
      },
    };
    bridgeSandbox.window.jQuery = jqFn;
    vm.createContext(bridgeSandbox);
    runExtScriptInContext('page-bridge.js', bridgeSandbox);
    bridgeListeners['p3h:bridge:req']({
      detail: JSON.stringify({ id: 'b1', action: 'dt:ensure', payload: { selector: '#pt-file_table_list' } }),
    });
    const res1 = dispatchedEvents.find((e) => e.type === 'p3h:bridge:res');
    assert.ok(res1);
    assert.equal(JSON.parse(res1.detail).result.newlyBound, true);

    dispatchedEvents.length = 0;
    bridgeListeners['p3h:bridge:req']({
      detail: JSON.stringify({ id: 'b2', action: 'dt:ensure', payload: { selector: '#pt-file_table_list' } }),
    });
    const res2 = dispatchedEvents.find((e) => e.type === 'p3h:bridge:res');
    assert.ok(res2);
    assert.equal(JSON.parse(res2.detail).result.newlyBound, false);

    dispatchedEvents.length = 0;

    jqHandlers['page.dt.p3h']();
    jqHandlers['draw.dt.p3h']();
    const drawEv1 = dispatchedEvents.find((e) => e.type === 'p3h:dt:draw');
    assert.ok(drawEv1);
    assert.equal(JSON.parse(drawEv1.detail).pageChanged, true);

    dispatchedEvents.length = 0;
    jqHandlers['draw.dt.p3h']();
    const drawEv2 = dispatchedEvents.find((e) => e.type === 'p3h:dt:draw');
    assert.ok(drawEv2);
    assert.equal(JSON.parse(drawEv2.detail).pageChanged, false);
  }

  // ---------------------------------------------------------------------------
  // 12. v2.5.0 RE Preparation Batch "To Be Executed" Manager & Page Bridge
  // ---------------------------------------------------------------------------
  {
    const fs = require('node:fs');
    const path = require('node:path');
    const { fileURLToPath } = require('node:url');
    const vm = require('node:vm');
    const extDir = ctx.extDir;

    // A. Row-anchored extractReSpecItems against live 3-row-per-item PRICE 3.0 RE HTML + .bg-fix row
    const liveReHtml = `
      <div id="pt-parent">
        <div class="pt-left-est pt-left">
          <div class="pt-number-scroll">
            <div class="num-item">
              <a href="javascript:void(0)" onclick="re_change_heading('2535244712')" class="active">
                <input type="hidden" id="headorderNo2535244712" value="1">
                <b class="num">1</b>
                <span class="text">Repaires</span>
              </a>
              <input type="hidden" name="curheadid" id="curheadid" value="2535244712">
            </div>
            <div class="num-item">
              <a href="javascript:void(0)" onclick="re_change_heading('2610451513')" class="">
                <span class="text">Extra items</span>
              </a>
            </div>
          </div>
        </div>
        <div id="specView">
          <input type="hidden" id="isextraHead" value="false">
          <table id="pt-specifications">
            <tbody>
              <tr class="current-specification">
                <td colspan="4"><div class="sp-heading">Repaires</div></td>
              </tr>
              <!-- Item 1: Normal DSR -->
              <tr id="td-26523254105" class="pt-sp-top specSelect specSelect26523254105">
                <td class="text-center" onclick="re_to_be_executed(26523254105);">1</td>
                <td colspan="2" onclick="re_to_be_executed(26523254105);"><span class="sp-version">1.15.3</span></td>
                <td></td>
              </tr>
              <tr class="pt-sp-middle specSelect specSelect26523254105">
                <td rowspan="2"></td>
                <td colspan="3"><p class="sp-content">Rewiring for light point<br>Group C</p></td>
              </tr>
              <tr class="pt-sp-bottom text-end specSelect specSelect26523254105">
                <td><span>25.0</span> <span>point</span></td>
                <td><span>@ 1029.33</span></td>
                <td><span class="amount-single"><span class="ricon">₹</span>25733.25</span></td>
              </tr>
              <!-- Item 2: OD item with .bg-fix secondary row that would misalign bookmarklet index zip -->
              <tr id="td-25502958458" class="pt-sp-top specSelect specSelect25502958458 bg-fix">
                <td class="text-center" onclick="re_to_be_executed(25502958458);">2</td>
                <td colspan="2" onclick="re_to_be_executed(25502958458);"><span class="sp-version">OD167631/2025-2026</span></td>
                <td></td>
              </tr>
              <tr class="pt-sp-middle bg-fix specSelect specSelect25502958458">
                <td rowspan="3"></td>
                <td colspan="3"><p class="sp-content">Supply and fixing of LED light fitting</p></td>
              </tr>
              <tr class="pt-sp-bottom bg-fix specSelect specSelect25502958458">
                <td><span>11.0</span> <span>no</span></td>
                <td><span>@ 1754.45</span></td>
                <td><span class="amount-single"><span class="ricon">₹</span>19298.95</span></td>
              </tr>
              <tr class="pt-sp-bottom bg-fix specSelect specSelect25502958458">
                <td><span>2.0</span> <span>no</span></td>
                <td><span>@ 1500.00</span></td>
                <td><span class="amount-single"><span class="ricon">₹</span>3000.00</span></td>
              </tr>
              <!-- Item 3: Zero qty/amount item -->
              <tr id="td-25777971462" class="pt-sp-top specSelect specSelect25777971462">
                <td class="text-center" onclick="re_to_be_executed(25777971462);">3</td>
                <td colspan="2" onclick="re_to_be_executed(25777971462);"><span class="sp-version">OD170997/2025-2026</span></td>
                <td></td>
              </tr>
              <tr class="pt-sp-middle specSelect specSelect25777971462">
                <td rowspan="2"></td>
                <td colspan="3"><p class="sp-content">Zero quantity executed item</p></td>
              </tr>
              <tr class="pt-sp-bottom text-end specSelect specSelect25777971462">
                <td><span>0.0</span> <span>each</span></td>
                <td><span>@ 500.00</span></td>
                <td><span class="amount-single"><span class="ricon">₹</span>0.00</span></td>
              </tr>
              <!-- Item 4: Normal item AFTER .bg-fix item must keep exact amount & desc -->
              <tr id="td-252001035085" class="pt-sp-top specSelect specSelect252001035085">
                <td class="text-center" onclick="re_to_be_executed(252001035085);">4</td>
                <td colspan="2" onclick="re_to_be_executed(252001035085);"><span class="sp-version">OD186826/2025-2026</span></td>
                <td></td>
              </tr>
              <tr class="pt-sp-middle specSelect specSelect252001035085">
                <td rowspan="2"></td>
                <td colspan="3"><p class="sp-content">Post bg-fix item stays aligned</p></td>
              </tr>
              <tr class="pt-sp-bottom text-end specSelect specSelect252001035085">
                <td><span>1.0</span> <span>no</span></td>
                <td><span>@ 1601.64</span></td>
                <td><span class="amount-single"><span class="ricon">₹</span>1601.64</span></td>
              </tr>
            </tbody>
          </table>
        </div>
        <div id="pt-slide-right">
          <ul id="tabs">
            <li><a id="tobeexecuted" onclick="call_to_be_executed()">To Be Executed</a></li>
            <li class="pt-tab-right">
              <a id="user_address_button_delete" onclick="revised_estimation_Delete()">Delete</a>
            </li>
          </ul>
        </div>
      </div>
    `;
    const reDoc = parseMiniHtml(liveReHtml);
    assert.equal(reBatch.isReEditorPresent(reDoc), true);
    assert.equal(reBatch.isReEditorPresent(parseMiniHtml('<div><table id="pt-file_table_list"></table></div>')), false);

    const extracted = reBatch.extractReSpecItems(reDoc);
    assert.equal(extracted.headingName, 'Repaires');
    assert.equal(extracted.headId, '2535244712');
    assert.equal(extracted.isExtraHead, false);
    assert.equal(extracted.items.length, 4);

    assert.deepEqual(
      extracted.items.map((x) => ({
        slNo: x.slNo,
        headspecid: x.headspecid,
        specCode: x.specCode,
        qty: x.qty,
        amount: x.amount,
        isBgFix: x.isBgFix,
      })),
      [
        { slNo: '1', headspecid: '26523254105', specCode: '1.15.3', qty: 25, amount: 25733.25, isBgFix: false },
        { slNo: '2', headspecid: '25502958458', specCode: 'OD167631/2025-2026', qty: 11, amount: 19298.95, isBgFix: true },
        { slNo: '3', headspecid: '25777971462', specCode: 'OD170997/2025-2026', qty: 0, amount: 0, isBgFix: false },
        { slNo: '4', headspecid: '252001035085', specCode: 'OD186826/2025-2026', qty: 1, amount: 1601.64, isBgFix: false },
      ]
    );
    assert.equal(extracted.items[0].desc, 'Rewiring for light point | Group C');
    assert.equal(extracted.items[3].desc, 'Post bg-fix item stays aligned');

    // B. parseToBeExecutedHtml across all branches
    const tbeListHtml = `
      <form id="estimation_measurement">
        <input type="checkbox" id="estmeasureheaddetails" name="measurementcheckbox" value="all">
        <input type="checkbox" class="measurementcheckboxes" name="measurementcheckbox" value="9001">
        <input type="checkbox" class="measurementcheckboxes" name="measurementcheckbox" value="9002">
        <input type="checkbox" class="measurementcheckboxes" name="measurementcheckbox" value="9002">
        <input type="checkbox" class="measurementcheckboxes" name="measurementcheckbox" value="9003" disabled>
        <button class="pt-btn" onclick="save_re_to_be_executed(26523254105)">Save</button>
      </form>
    `;
    const pHas = reBatch.parseToBeExecutedHtml(tbeListHtml, '26523254105');
    assert.equal(pHas.kind, 'has_measurements');
    assert.deepEqual(pHas.measurementIds, ['9001', '9002']);
    assert.equal(pHas.count, 2);

    const pMismatch = reBatch.parseToBeExecutedHtml(tbeListHtml, '9999999');
    assert.equal(pMismatch.kind, 'error');
    assert.match(pMismatch.error, /mismatch/i);

    const pEmptyForm = reBatch.parseToBeExecutedHtml(
      `<form id="estimation_measurement"><input type="text" name="itemHeadDesc" value=""><button class="pt-popaddMeasureForm" onclick="save_re_to_be_executed(25777971462)">Save</button></form>`,
      '25777971462'
    );
    assert.equal(pEmptyForm.kind, 'empty');

    const pJsonEmpty = reBatch.parseToBeExecutedHtml(
      JSON.stringify({ token: 't2', busstatus: 'F', message: 'No measurements found' })
    );
    assert.equal(pJsonEmpty.kind, 'empty');

    const pJsonSession = reBatch.parseToBeExecutedHtml(JSON.stringify({ status: 'A' }));
    assert.equal(pJsonSession.kind, 'session_expired');

    const pPortalErr = reBatch.parseToBeExecutedHtml('<html><body>Oops! Something went wrong</body></html>');
    assert.equal(pPortalErr.kind, 'error');

    // C. parseDeleteReResponse across JSON and HTML responses
    const dOk = reBatch.parseDeleteReResponse(
      JSON.stringify({
        token: 't3',
        busstatus: 'T',
        message: 'Deleted Successfully',
        estheadspecid: '26523254105',
        headid: '2535244712',
        url: 'call_to_be_executed.pro',
      })
    );
    assert.equal(dOk.ok, true);
    assert.equal(dOk.headid, '2535244712');
    assert.equal(dOk.estheadspecid, '26523254105');

    assert.equal(
      reBatch.parseDeleteReResponse(JSON.stringify({ busstatus: 'F', message: 'Cannot delete' })).ok,
      false
    );
    assert.equal(
      reBatch.parseDeleteReResponse(JSON.stringify({ status: 'A' })).sessionExpired,
      true
    );
    assert.equal(
      reBatch.parseDeleteReResponse('<form id="estimation_measurement"><input name="itemHeadDesc"></form>').ok,
      true
    );
    assert.equal(
      reBatch.parseDeleteReResponse('<input type="checkbox" class="measurementcheckboxes" name="measurementcheckbox" value="9001">').ok,
      false
    );

    // D. Sequential scanItemsTbe & deleteItemsTbe (unscanned, cached, retry-cleared, stop, sessionExpired)
    {
      const scanCalls = [];
      let cancelScan = false;
      const scanRes = await reBatch.scanItemsTbe(extracted.items.slice(0, 3), {
        isCancelled: () => cancelScan,
        postForm: async (ep, params) => {
          scanCalls.push({ ep, params });
          if (params.headspecid === '26523254105') return tbeListHtml;
          if (params.headspecid === '25502958458') {
            cancelScan = true; // cancel right after item 2 returns so item 3 is skipped safely
            return `<form id="estimation_measurement"><input name="itemHeadDesc"></form>`;
          }
          return tbeListHtml;
        },
      });
      assert.equal(scanCalls.length, 2);
      assert.equal(scanRes.scanned, 2);
      assert.equal(scanRes.withTbe, 1);
      assert.equal(scanRes.empty, 1);
      assert.equal(scanRes.stopped, true);
      assert.equal(scanRes.resultsBySpecId.get('26523254105').count, 2);
      assert.equal(scanRes.resultsBySpecId.get('25502958458').kind, 'empty');

      // Session expired during scan halts immediately
      const scanExp = await reBatch.scanItemsTbe(extracted.items.slice(0, 2), {
        postForm: async () => {
          throw new Error('SESSION_EXPIRED');
        },
      });
      assert.equal(scanExp.sessionExpired, true);
      assert.equal(scanExp.errors, 1);
    }

    {
      // Unscanned delete: 2 POSTs for item with TBE, 1 POST + skipped for empty item
      const calls = [];
      const res1 = await reBatch.deleteItemsTbe([extracted.items[0], extracted.items[2]], {
        retryDelayMs: 0,
        postForm: async (ep, params) => {
          calls.push({ ep, params });
          if (ep === 'call_to_be_executed.pro') {
            return params.headspecid === '26523254105'
              ? tbeListHtml
              : `<form id="estimation_measurement"><input name="itemHeadDesc"></form>`;
          }
          if (ep === 'delete_re_to_be_executed.pro') {
            return JSON.stringify({
              busstatus: 'T',
              message: 'Deleted',
              estheadspecid: params.headspecid,
              headid: '2535244712',
            });
          }
          throw new Error('Unexpected endpoint ' + ep);
        },
      });
      assert.equal(calls.length, 3);
      assert.equal(calls[0].ep, 'call_to_be_executed.pro');
      assert.equal(calls[1].ep, 'delete_re_to_be_executed.pro');
      assert.equal(calls[1].params.colList, '9001,9002');
      assert.equal(calls[1].params.headspecid, '26523254105');
      assert.equal(calls[2].ep, 'call_to_be_executed.pro');
      assert.equal(res1.deleted, 1);
      assert.equal(res1.skipped, 1);
      assert.equal(res1.errors, 0);
      assert.equal(res1.lastHeadId, '2535244712');

      // Pre-scanned cached delete: 1 POST for item with cached TBE IDs, 0 POSTs for empty cached item
      const cachedCalls = [];
      const cachedMap = new Map([
        ['26523254105', ['9001', '9002']],
        ['25777971462', []],
      ]);
      const resCached = await reBatch.deleteItemsTbe([extracted.items[0], extracted.items[2]], {
        cachedIdsBySpecId: cachedMap,
        retryDelayMs: 0,
        postForm: async (ep, params) => {
          cachedCalls.push({ ep, params });
          return JSON.stringify({
            busstatus: 'T',
            message: 'Deleted',
            estheadspecid: params.headspecid,
            headid: '2535244712',
          });
        },
      });
      assert.equal(cachedCalls.length, 1);
      assert.equal(cachedCalls[0].ep, 'delete_re_to_be_executed.pro');
      assert.equal(cachedCalls[0].params.colList, '9001,9002');
      assert.equal(resCached.deleted, 1);
      assert.equal(resCached.skipped, 1);

      // Retry pass: pass 0 delete fails after server already deleted -> retry sees empty -> resolves as deleted!
      let pass0DeleteCalled = false;
      const retryCalls = [];
      const resRetry = await reBatch.deleteItemsTbe([extracted.items[0]], {
        cachedIdsBySpecId: new Map([['26523254105', ['9001']]]),
        maxRetries: 1,
        retryDelayMs: 0,
        postForm: async (ep, params) => {
          retryCalls.push(ep);
          if (ep === 'delete_re_to_be_executed.pro' && !pass0DeleteCalled) {
            pass0DeleteCalled = true;
            throw new Error('TIMEOUT');
          }
          if (ep === 'call_to_be_executed.pro') {
            return `<form id="estimation_measurement"><input name="itemHeadDesc"></form>`;
          }
          throw new Error('Unexpected call');
        },
      });
      assert.deepEqual(retryCalls, ['delete_re_to_be_executed.pro', 'call_to_be_executed.pro']);
      assert.equal(resRetry.deleted, 1);
      assert.equal(resRetry.errors, 0);
      assert.equal(resRetry.resultsBySpecId.get('26523254105').note, 'Verified cleared on retry');

      // Safe stop between items and immediate halt on SESSION_EXPIRED
      let cancelDel = false;
      const resStop = await reBatch.deleteItemsTbe([extracted.items[0], extracted.items[3]], {
        isCancelled: () => cancelDel,
        retryDelayMs: 0,
        postForm: async (ep, params) => {
          if (ep === 'call_to_be_executed.pro') return tbeListHtml;
          cancelDel = true;
          return JSON.stringify({ busstatus: 'T', headid: '2535244712', estheadspecid: params.headspecid });
        },
      });
      assert.equal(resStop.stopped, true);
      assert.equal(resStop.deleted, 1);
      assert.equal(resStop.resultsBySpecId.has('252001035085'), false);

      const resExp = await reBatch.deleteItemsTbe([extracted.items[0], extracted.items[3]], {
        retryDelayMs: 0,
        postForm: async () => {
          throw new Error('SESSION_EXPIRED');
        },
      });
      assert.equal(resExp.sessionExpired, true);
      assert.equal(resExp.errors, 1);
    }

    // E. page-bridge.js VM tests for re:getContext & re:refreshAfterDelete + zero window globals
    {
      const bridgeListeners = {};
      const dispatchedEvents = [];
      const calledOps = [];
      let formOpenFlag = '0';
      let hasHeadOrderNode = true;

      const reSandbox = {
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
        document: {
          querySelector: () => null,
          querySelectorAll: () => [],
          getElementById: (id) =>
            (id === 'headorderNo2535244712' || id === 'headorderNo2535244999') && hasHeadOrderNode
              ? { id }
              : null,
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
              } catch (_e) {
                // ignore non-JSON events
              }
            }
          },
        },
        window: {
          CURHEADID: '2535244712',
          SELTAB: 'AH',
          SELITEM: '26523254105',
          checkMeasurementTabExists: () => formOpenFlag,
          re_change_heading: (hid) => calledOps.push(['re_change_heading', hid]),
          call_left_spec_list: (hid, sid) => calledOps.push(['call_left_spec_list', hid, sid]),
        },
      };
      const asyncWaiters = new Map();
      vm.createContext(reSandbox);
      runExtScriptInContext('page-bridge.js', reSandbox);

      // Zero new globals added to sandbox.window
      assert.deepEqual(
        Object.keys(reSandbox.window).sort(),
        ['CURHEADID', 'SELITEM', 'SELTAB', 'call_left_spec_list', 'checkMeasurementTabExists', 're_change_heading']
      );

      const callBridge = (action, payload) => {
        dispatchedEvents.length = 0;
        bridgeListeners['p3h:bridge:req']({
          detail: JSON.stringify({ id: 'req1', action, payload }),
        });
        const ev = dispatchedEvents.find((e) => e.type === 'p3h:bridge:res');
        assert.ok(ev);
        return JSON.parse(ev.detail).result;
      };

      const ctx = callBridge('re:getContext', {});
      assert.deepEqual(ctx, {
        curHeadId: '2535244712',
        selTab: 'AH',
        selItem: '26523254105',
        gestId: '',
        estEditId: '',
        headOrderNo: '',
        hasMeasurementFormOpen: false,
        jqActive: 0,
        canRefreshHeading: true,
        canRefreshLeftList: true,
      });

      const refHeading = callBridge('re:refreshAfterDelete', { headId: '2535244712', lastHeadSpecId: '26523254105' });
      assert.deepEqual(refHeading, { refreshed: true, method: 're_change_heading', headId: '2535244712' });
      assert.deepEqual(calledOps, [['re_change_heading', '2535244712']]);

      // When measurement form is open -> falls back to call_left_spec_list
      calledOps.length = 0;
      formOpenFlag = '1';
      const refFallback1 = callBridge('re:refreshAfterDelete', { headId: '2535244712', lastHeadSpecId: '26523254105' });
      assert.deepEqual(refFallback1, { refreshed: true, method: 'call_left_spec_list', headId: '2535244712' });
      assert.deepEqual(calledOps, [['call_left_spec_list', '2535244712', '26523254105']]);

      // When #headorderNo<headId> is missing -> falls back to call_left_spec_list
      calledOps.length = 0;
      formOpenFlag = '0';
      hasHeadOrderNode = false;
      const refFallback2 = callBridge('re:refreshAfterDelete', { headId: '2535244712', lastHeadSpecId: '26523254105' });
      assert.deepEqual(refFallback2, { refreshed: true, method: 'call_left_spec_list', headId: '2535244712' });
      assert.deepEqual(calledOps, [['call_left_spec_list', '2535244712', '26523254105']]);

      // When SELTAB === 'AM' and re_to_be_executed exists -> fallback also refreshes active right-pane TBE list
      calledOps.length = 0;
      reSandbox.window.SELTAB = 'AM';
      reSandbox.window.re_to_be_executed = (sid) => calledOps.push(['re_to_be_executed', sid]);
      const refFallback3 = callBridge('re:refreshAfterDelete', { headId: '2535244712', lastHeadSpecId: '26523254105' });
      assert.deepEqual(refFallback3, { refreshed: true, method: 'call_left_spec_list', headId: '2535244712' });
      assert.deepEqual(calledOps, [
        ['call_left_spec_list', '2535244712', '26523254105'],
        ['re_to_be_executed', '26523254105'],
      ]);

      // Async re:switchHeading contract (measurement form guard + async CURHEADID settle + zero window globals)
      let asyncSeq = 0;
      const callBridgeAsync = (action, payload) => {
        const reqId = `async_req_${++asyncSeq}`;
        return new Promise((resolve, reject) => {
          const timer = setTimeout(() => {
            asyncWaiters.delete(reqId);
            reject(new Error(`Timed out waiting for bridge response (${action})`));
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

      calledOps.length = 0;
      formOpenFlag = '1';
      hasHeadOrderNode = true;
      const swBlockedEnvelope = await callBridgeAsync('re:switchHeading', { headId: '2535244999' });
      assert.equal(swBlockedEnvelope.ok, true);
      assert.equal(swBlockedEnvelope.result && swBlockedEnvelope.result.ok, false);
      assert.equal(swBlockedEnvelope.result && swBlockedEnvelope.result.reason, 'measurement_form_open');
      assert.equal(calledOps.length, 0);

      calledOps.length = 0;
      formOpenFlag = '0';
      reSandbox.window.CURHEADID = '2535244712';
      reSandbox.window.re_change_heading = (hid) => {
        calledOps.push(['re_change_heading', hid]);
        setTimeout(() => {
          reSandbox.window.CURHEADID = String(hid);
        }, 10);
      };
      const swOkEnvelope = await callBridgeAsync('re:switchHeading', { headId: '2535244999' });
      assert.equal(swOkEnvelope.ok, true);
      assert.deepEqual(swOkEnvelope.result, {
        ok: true,
        headId: '2535244999',
        curHeadId: '2535244999',
      });
      assert.deepEqual(calledOps, [['re_change_heading', '2535244999']]);
      assert.deepEqual(
        Object.keys(reSandbox.window).sort(),
        ['CURHEADID', 'SELITEM', 'SELTAB', 'call_left_spec_list', 'checkMeasurementTabExists', 're_change_heading', 're_to_be_executed']
      );
    }

    // F. Static MutationObserver exclusion checks in overlay.js & re-batch.js
    const overlaySrcCheck = fs.readFileSync(path.join(extDir, 'overlay.js'), 'utf8');
    const reBatchSrcCheck = fs.readFileSync(path.join(extDir, 're-batch.js'), 'utf8');
    for (const src of [overlaySrcCheck, reBatchSrcCheck]) {
      assert.ok(src.includes('#p3h-re-modal-overlay'));
      assert.ok(src.includes('#p3h-re-batch-btn'));
      assert.ok(src.includes('#p3h-re-helper-btn'));
      assert.ok(src.includes('.p3h-re-item-helper'));
    }
  }

  // ---------------------------------------------------------------------------
  // 13. RE DPR & e-MBook Quantity Helper (PoC Live Fixtures: 93382/2021 RE 3)
  // ---------------------------------------------------------------------------
  {
    // A. Multi-activity RE Context Resolver (matches Electrical 17_1_1 vs Civil 9_1_1)
    const multiActivityReDoc = parseMiniHtml(`
      <div>
        <ul id="pt-side-menu-full">
          <li>
            <span>work</span>
            <ul>
              <li>
                <span>Composite Civil Work[PWD/BLDG/EST/93382/2021_9_1_1]</span>
                <ul>
                  <li><a onclick="call_basicestimation('tok','233655521')">DPR</a></li>
                  <li><a onclick="callembook('234143')">eMbook</a></li>
                  <li><a onclick="callre('234181')">Revised Estimate</a></li>
                </ul>
              </li>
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
          <h6 class="heading">[ PWD/BLDG/EST/93382/2021_17_1_1/RE 3 ] NABARD-Construction of New Block at FHC Koodal</h6>
        </div>
        <div id="pt-parent">
          <input type="hidden" id="estEditId" value="23021474307">
          <div class="pt-left-est">
            <div class="pt-number-scroll">
              <a onclick="re_change_heading('231119132')" class="active">
                <input type="hidden" id="headorderNo231119132" value="1">
                <b class="num">1</b><span class="text">Electrification</span>
              </a>
            </div>
          </div>
          <div id="specView">
            <input type="hidden" id="isextraHead" value="false">
            <table id="pt-specifications">
              <tbody>
                <tr class="current-specification"><td colspan="4"><div class="sp-heading">Electrification</div></td></tr>
                <tr id="td-23909194064" class="pt-sp-top specSelect specSelect23909194064">
                  <td class="text-center" onclick="re_to_be_executed(23909194064);">1</td>
                  <td colspan="2" onclick="re_to_be_executed(23909194064);"><span class="sp-version">1.10.3</span></td>
                  <td></td>
                </tr>
                <tr class="pt-sp-middle specSelect specSelect23909194064">
                  <td rowspan="2"></td>
                  <td colspan="3"><p class="sp-content">Wiring for light point Group C</p><div class="pt-wz"></div></td>
                </tr>
                <tr class="pt-sp-bottom specSelect specSelect23909194064">
                  <td><span>366.0</span> <span>point</span></td>
                  <td><span>@ 1192.56</span></td>
                  <td><span class="amount-single">₹436476.96</span></td>
                </tr>
              </tbody>
            </table>
          </div>
          <div id="pt-slide-right">
            <ul id="tabs">
              <li class="pt-tab-right">
                <a id="updateMeasurementsMbook" onclick="updateREMbookMeasurements('2685432619')">Sync</a>
              </li>
            </ul>
          </div>
        </div>
      </div>
    `);

    const reCtx = reBatch.resolveReWorkContext(multiActivityReDoc, {
      curHeadId: '231119132',
      selTab: 'AM',
      selItem: '23909194064',
      headOrderNo: '1',
      estEditId: '23021474307',
    });
    assert.equal(reCtx.reEstId, '2685432619');
    assert.equal(reCtx.estEditId, '23021474307');
    assert.equal(reCtx.headId, '231119132');
    assert.equal(reCtx.headOrderNo, '1');
    assert.equal(reCtx.baseEstimateCode, 'PWD/BLDG/EST/93382/2021_17_1_1');
    assert.equal(reCtx.activityId, '234144');
    assert.equal(reCtx.dprEstId, '237685685');
    assert.equal(reCtx.estMainId, '234307');
    assert.equal(reCtx.activityName, 'Composite Electrical Work');

    // B. 17-column Deviation Statement Parser (16-td bottom row due to rowspan=3)
    const devHtml = `
      <table id="pt-specifications">
        <thead>
          <tr><th rowspan="2">No</th><th colspan="3">Original Estimate</th></tr>
          <tr><th>Quantity</th><th>Rate</th><th>Amount</th></tr>
        </thead>
        <tbody>
          <tr><td colspan="17">Electrification</td></tr>
          <!-- Item 1: 1.10.3 doubled (183 + 183 = 366) -->
          <tr>
            <td rowspan="3">1</td><td>1.10.3</td><td>point</td>
            <td><a id="add23909194064" onclick="addRESpecRemark(23909194064)">Remark</a></td>
          </tr>
          <tr><td colspan="16">Wiring for light point Group C</td></tr>
          <tr>
            <td>183.000</td><td>1192.56</td><td>218238.48</td><td>N.A</td><td>N.A</td>
            <td>183.000</td><td>183.000</td><td>366.000</td><td>1192.56</td><td>436476.96</td>
            <td>0.00</td><td>-218238.48</td><td>N.A</td><td>N.A</td><td>N.A</td><td>100.00</td>
          </tr>
          <!-- Item 4: 1.11 no MBook yet (0 exec, 8 TBE) -->
          <tr>
            <td rowspan="3">4</td><td>1.11</td><td>point</td>
            <td><a id="add23307194047">Remark</a></td>
          </tr>
          <tr><td colspan="16">Wiring for twin control light point</td></tr>
          <tr>
            <td>8.000</td><td>1273.30</td><td>10186.40</td><td>N.A</td><td>N.A</td>
            <td>0.000</td><td>8.000</td><td>8.000</td><td>1273.30</td><td>10186.40</td>
            <td>0.00</td><td>0.00</td><td>N.A</td><td>N.A</td><td>N.A</td><td>0.00</td>
          </tr>
          <!-- Item 5: 90.3.10 negative deduction net MBook (5.6 exec) without #add icon (tests Sl/Code fallback) -->
          <tr>
            <td rowspan="3">5</td><td>90.3.10</td><td>each</td><td></td>
          </tr>
          <tr><td colspan="16">Extra H.G conduit down rod</td></tr>
          <tr>
            <td>61.000</td><td>236.33</td><td>14416.13</td><td>N.A</td><td>N.A</td>
            <td>5.600</td><td>61.000</td><td>66.600</td><td>236.33</td><td>15739.58</td>
            <td>0.00</td><td>-1323.45</td><td>N.A</td><td>N.A</td><td>N.A</td><td>9.18</td>
          </tr>
          <!-- Item 58: 90.16.1.6 with pending AE entries -->
          <tr>
            <td rowspan="3">58</td><td>90.16.1.6</td><td>metre</td>
            <td><a id="add23510194145">Remark</a></td>
          </tr>
          <tr><td colspan="16">Cable supply and drawing</td></tr>
          <tr>
            <td>250.000</td><td>100.00</td><td>25000.00</td><td>N.A</td><td>N.A</td>
            <td>62.000</td><td>250.000</td><td>312.000</td><td>100.00</td><td>31200.00</td>
            <td>0.00</td><td>-6200.00</td><td>N.A</td><td>N.A</td><td>N.A</td><td>24.80</td>
          </tr>
        </tbody>
      </table>
    `;
    const devParsed = reBatch.parseReDeviationStatementHtml(devHtml);
    assert.equal(devParsed.ok, true);
    assert.equal(devParsed.items.length, 4);
    assert.equal(devParsed.bySpecId.get('23909194064').dprQty, 183);
    assert.equal(devParsed.bySpecId.get('23909194064').reExecutedQty, 183);
    assert.equal(devParsed.bySpecId.get('23909194064').reTbeQty, 183);
    assert.equal(devParsed.bySpecId.get('23909194064').reTotalQty, 366);
    assert.equal(devParsed.bySlAndCode.get('5|90.3.10').reExecutedQty, 5.6);

    // C. e-MBook Spec Totals (#spectotal) & AE Pending Inbox (with deduplication & negative deduction)
    const mbHeadHtml = `
      <table id="pt-specifications">
        <tr><td><b id="spectotal23909194064">183.0</b></td></tr>
        <tr><td><b id="spectotal23534194048">5.6</b></td></tr>
        <tr><td><b id="spectotal23510194145">151.4</b></td></tr>
      </table>
    `;
    const mbTotalsParsed = reBatch.parseEmbookSpecTotalsHtml(mbHeadHtml);
    assert.equal(mbTotalsParsed.ok, true);
    assert.equal(mbTotalsParsed.totalsBySpecId.get('23909194064'), 183);
    assert.equal(mbTotalsParsed.totalsBySpecId.get('23534194048'), 5.6);
    assert.equal(mbTotalsParsed.totalsBySpecId.get('23510194145'), 151.4);

    const mbPendingHtml = `
      <table id="pt-specifications">
        <tr class="pt-sp-middle">
          <td colspan="5" onclick="selectSpec('head1'); callnewmeasurementright_pending('23510194145','234144','27001')">Item 58 entry 1</td>
        </tr>
        <tr><td colspan="3"><b>Total</b></td><td><b>90.00000</b></td><td><b>metre</b></td></tr>
        <!-- Duplicate entry ID should be deduplicated -->
        <tr class="pt-sp-middle">
          <td colspan="5" onclick="callnewmeasurementright_pending('23510194145','234144','27001')">Duplicate</td>
        </tr>
        <tr><td colspan="3"><b>Total</b></td><td><b>90.00000</b></td><td><b>metre</b></td></tr>
        <!-- Negative deduction pending entry on same item: 90 - 0.6 = 89.4 -->
        <tr class="pt-sp-middle">
          <td colspan="5" onclick="callnewmeasurementright_pending('23510194145','234144','27002')">Item 58 deduction</td>
        </tr>
        <tr><td colspan="3"><b>Total</b></td><td><b>-0.60000</b></td><td><b>metre</b></td></tr>
      </table>
    `;
    const mbPendParsed = reBatch.parseMbookPendingAeHtml(mbPendingHtml);
    assert.equal(mbPendParsed.ok, true);
    assert.deepEqual(mbPendParsed.pendingBySpecId.get('23510194145'), {
      pendingQty: 89.4,
      entryCount: 2,
    });

    // D. Fallback DPR parser (approvedEstimationView / showApprovedHeadSpecs)
    const dprHtml = `
      <table id="pt-specifications">
        <tr class="pt-sp-top specSelect specSelect23909194064" onclick="showApprovedMeasurementHeadingList('23909194064')">
          <td rowspan="3">1</td><td colspan="2">1.10.3</td><td></td>
        </tr>
        <tr class="pt-sp-middle specSelect specSelect23909194064"><td colspan="3">Desc</td></tr>
        <tr class="pt-sp-bottom specSelect specSelect23909194064">
          <td><span>183.000</span> <span>point</span></td><td><span>@ 1192.56</span></td><td>₹218238.48</td>
        </tr>
      </table>
    `;
    const dprParsed = reBatch.parseApprovedDprSpecsHtml(dprHtml);
    assert.equal(dprParsed.dprQtyBySpecId.get('23909194064'), 183);

    // E. buildReHelperRowModel & renderInlineHelperHtml
    const specItemsSample = [
      { slNo: '1', headspecid: '23909194064', specCode: '1.10.3', qty: 366 },
      { slNo: '4', headspecid: '23307194047', specCode: '1.11', qty: 8 },
      { slNo: '5', headspecid: '23534194048', specCode: '90.3.10', qty: 66.6 },
      { slNo: '58', headspecid: '23510194145', specCode: '90.16.1.6', qty: 312 },
    ];
    const helperModel = reBatch.buildReHelperRowModel(specItemsSample, {
      hasDevSource: true,
      hasMbookSource: true,
      devBySpecId: devParsed.bySpecId,
      devBySlAndCode: devParsed.bySlAndCode,
      mbookTotalsBySpecId: mbTotalsParsed.totalsBySpecId,
      mbookPendingBySpecId: mbPendParsed.pendingBySpecId,
    });

    const m1 = helperModel.bySpecId.get('23909194064');
    assert.equal(m1.dprQty, 183);
    assert.equal(m1.mbookAcceptedQty, 183);
    assert.equal(m1.mbookPendingQty, 0);
    assert.equal(m1.isDoubledTbe, true);
    assert.equal(m1.isFullyExecutedInMbook, true);
    assert.equal(m1.hasUnsyncedMbook, false);

    const m4 = helperModel.bySpecId.get('23307194047');
    assert.equal(m4.dprQty, 8);
    assert.equal(m4.mbookAcceptedQty, 0);
    assert.equal(m4.hasMbook, false);
    assert.equal(m4.isDoubledTbe, false);

    const m58 = helperModel.bySpecId.get('23510194145');
    assert.equal(m58.dprQty, 250);
    assert.equal(m58.mbookAcceptedQty, 62);
    assert.equal(m58.mbookPendingQty, 89.4);
    assert.equal(m58.mbookTotalQty, 151.4);
    assert.equal(m58.hasPendingAe, true);
    assert.equal(m58.hasUnsyncedMbook, false);
    assert.match(reBatch.renderInlineHelperHtml(m58), /MBook: 62 \(\+89\.4 Pend = 151\.4\)/);
    assert.match(reBatch.renderInlineHelperHtml(m1), /Doubled \(\+183\)/);

    // F. Sequential fetchReHeadingHelperData + session restoration + pending AE activity cache
    {
      const fetchCalls = [];
      const testCache = {
        byHeadingKey: new Map(),
        pendingAeByActivityId: new Map(),
      };
      const mockPostForm = async (ep, params) => {
        fetchCalls.push({ ep, params });
        if (ep === 're_deviation_statement.pro') return devHtml;
        if (ep === 'embookAE_pending_head.pro') return mbHeadHtml;
        if (ep === 'mbook_pending_ae.pro') return mbPendingHtml;
        if (ep === 'revised_estimation.pro') return '<input type="hidden" id="estEditId" value="23021474307">';
        if (ep === 'change_re_heading.pro') return '<div>ok</div>';
        if (ep === 'call_to_be_executed.pro') return '<div>tbe</div>';
        throw new Error('Unexpected endpoint: ' + ep);
      };

      const res1 = await reBatch.fetchReHeadingHelperData({
        doc: multiActivityReDoc,
        bridgeCtx: { curHeadId: '231119132', selTab: 'AM', selItem: '23909194064', headOrderNo: '1' },
        postForm: mockPostForm,
        cache: testCache,
      });
      assert.equal(res1.ok, true);
      assert.equal(res1.fromCache, false);
      assert.deepEqual(
        fetchCalls.map((c) => c.ep),
        [
          're_deviation_statement.pro',
          'embookAE_pending_head.pro',
          'mbook_pending_ae.pro',
          'revised_estimation.pro',
          'change_re_heading.pro',
          'call_to_be_executed.pro',
        ]
      );
      assert.equal(fetchCalls[0].params.estid, '2685432619');
      assert.equal(fetchCalls[1].params.activityid, '234144');
      assert.equal(fetchCalls[1].params.headOrder, '1');

      // Second call for same heading returns cache with 0 POSTs
      fetchCalls.length = 0;
      const resCached = await reBatch.fetchReHeadingHelperData({
        doc: multiActivityReDoc,
        bridgeCtx: { curHeadId: '231119132', selTab: 'AM', selItem: '23909194064', headOrderNo: '1' },
        postForm: mockPostForm,
        cache: testCache,
      });
      assert.equal(resCached.ok, true);
      assert.equal(resCached.fromCache, true);
      assert.equal(fetchCalls.length, 0);

      // Switching to Heading 2 on same activity reuses cached mbook_pending_ae.pro
      const resH2 = await reBatch.fetchReHeadingHelperData({
        doc: multiActivityReDoc,
        bridgeCtx: { curHeadId: '234569128', selTab: 'AH', selItem: '', headOrderNo: '2' },
        contextOverride: { headId: '234569128', headOrderNo: '2', selTab: 'AH', selItem: '' },
        postForm: mockPostForm,
        cache: testCache,
      });
      assert.equal(resH2.ok, true);
      assert.equal(
        fetchCalls.some((c) => c.ep === 'mbook_pending_ae.pro'),
        false
      );
      assert.deepEqual(
        fetchCalls.map((c) => c.ep),
        [
          're_deviation_statement.pro',
          'embookAE_pending_head.pro',
          'revised_estimation.pro',
          'change_re_heading.pro',
        ]
      );

      // Measurement form open guard refuses to mutate session
      const resBlocked = await reBatch.fetchReHeadingHelperData({
        doc: multiActivityReDoc,
        bridgeCtx: { curHeadId: '231119132', hasMeasurementFormOpen: true },
        postForm: mockPostForm,
        cache: testCache,
      });
      assert.equal(resBlocked.ok, false);
      assert.equal(resBlocked.formOpen, true);
    }

    // G. Estimate totals via showApprovedHeadingList.pro, shared #pt-specifications2 parser, and per-dprEstId caching
    {
      const estTotals = reBatch.sumDeviationTotals({
        items: [
          { origAmount: 1000, reAmount: 1250 },
          { origAmount: null, reAmount: 250 },
        ],
      });
      assert.equal(estTotals.ok, true);
      assert.equal(estTotals.dprTotalAmt, 1000);
      assert.equal(estTotals.reTotalAmt, 1500);
      assert.equal(estTotals.hasOrigAmt, true);
      assert.equal(estTotals.rowCount, 2);

      const overImp = reBatch.formatReImpactSummary(1000, 1500, true);
      assert.equal(overImp.tone, 'over');
      assert.match(overImp.text, /\+50\.0%/);

      const underImp = reBatch.formatReImpactSummary(1000, 800, true);
      assert.equal(underImp.tone, 'under');
      assert.match(underImp.text, /-20\.0%/);

      const extraImp = reBatch.formatReImpactSummary(0, 450, false);
      assert.equal(extraImp.tone, 'flat');
      assert.match(extraImp.text, /DPR: — → RE: ₹450/);

      const reWithTotalsTableDoc = parseMiniHtml(`
        <div>
          <ul id="pt-side-menu-full">
            <li>
              <span>work</span>
              <ul>
                <li>
                  <span>Composite Civil Work[PWD/BLDG/EST/93382/2021_9_1_1]</span>
                  <ul>
                    <li><a onclick="call_basicestimation('tok','233655521')">DPR</a></li>
                    <li><a onclick="callembook('234143')">eMbook</a></li>
                    <li><a onclick="callre('234181')">Revised Estimate</a></li>
                  </ul>
                </li>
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
            <h6 class="heading">[ PWD/BLDG/EST/93382/2021_17_1_1/RE 3 ] NABARD-Construction of New Block at FHC Koodal</h6>
          </div>
          <div id="pt-parent">
            <input type="hidden" id="estEditId" value="23021474307">
            <div class="pt-left-est">
              <div class="pt-number-scroll">
                <a onclick="re_change_heading('231119132')" class="active">
                  <input type="hidden" id="headorderNo231119132" value="1">
                  <b class="num">1</b><span class="text">Electrification</span>
                </a>
                <a onclick="re_change_heading('234569128')">
                  <input type="hidden" id="headorderNo234569128" value="2">
                  <b class="num">2</b><span class="text">Fire protection arrangements</span>
                </a>
                <a onclick="re_change_heading('234569129')">
                  <input type="hidden" id="headorderNo234569129" value="3">
                  <b class="num">3</b><span class="text">SITC of Lift</span>
                </a>
                <a onclick="re_change_heading('234569130')">
                  <input type="hidden" id="headorderNo234569130" value="4">
                  <b class="num">4</b><span class="text">Minor civil works</span>
                </a>
              </div>
            </div>
            <div id="specView">
              <input type="hidden" id="isextraHead" value="false">
              <table id="pt-specifications">
                <tbody>
                  <tr class="current-specification"><td colspan="4"><div class="sp-heading">Electrification</div></td></tr>
                  <tr id="td-23909194064" class="pt-sp-top specSelect specSelect23909194064">
                    <td class="text-center" onclick="re_to_be_executed(23909194064);">1</td>
                    <td colspan="2" onclick="re_to_be_executed(23909194064);"><span class="sp-version">1.10.3</span></td>
                    <td></td>
                  </tr>
                  <tr class="pt-sp-middle specSelect specSelect23909194064">
                    <td rowspan="2"></td>
                    <td colspan="3"><p class="sp-content">Wiring for light point Group C</p><div class="pt-wz"></div></td>
                  </tr>
                  <tr class="pt-sp-bottom specSelect specSelect23909194064">
                    <td><span>366.0</span> <span>point</span></td>
                    <td><span>@ 1192.56</span></td>
                    <td><span class="amount-single">₹436476.96</span></td>
                  </tr>
                </tbody>
              </table>
            </div>
            <table id="pt-specifications2">
              <tbody>
                <tr class="pt-sp-top" id="tr-231119132">
                  <td>1</td>
                  <td>Electrification</td>
                  <td>₹3739595.74<input type="hidden" id="headtotal1" name="headtotal" class="headtotal" value="3739595.74"></td>
                  <td>₹3739595.74</td>
                </tr>
                <tr class="pt-sp-top" id="tr-234569128">
                  <td>2</td>
                  <td>Fire protection arrangements</td>
                  <td>₹3500661.70<input type="hidden" id="headtotal2" name="headtotal" class="headtotal" value="3500661.70"></td>
                  <td>₹7240257.44</td>
                </tr>
                <tr class="pt-sp-top" id="tr-234569129">
                  <td>3</td>
                  <td>SITC of Lift</td>
                  <td>₹2796409.00<input type="hidden" id="headtotal3" name="headtotal" class="headtotal" value="2796409.00"></td>
                  <td>₹10036666.44</td>
                </tr>
                <tr class="pt-sp-top" id="tr-234569130">
                  <td>4</td>
                  <td>Minor civil works</td>
                  <td>₹41540.95<input type="hidden" id="headtotal4" name="headtotal" class="headtotal" value="41540.95"></td>
                  <td>₹10078207.39</td>
                </tr>
                <tr class="pt-sp-top" id="tr-0">
                  <td>L</td>
                  <td>Lumpsum</td>
                  <td>₹625000.00<input type="hidden" id="headtotal5" name="headtotal" class="headtotal" value="625000.00"></td>
                  <td>₹10703207.39</td>
                </tr>
                <tr class="pt-sp-top" id="tr-0">
                  <td>C</td>
                  <td>Additional Charges</td>
                  <td>₹1814077.33<input type="hidden" id="headtotal6" name="headtotal" class="headtotal" value="1814077.33"></td>
                  <td>₹12517284.72</td>
                </tr>
              </tbody>
            </table>
            <div id="pt-slide-right">
              <ul id="tabs">
                <li class="pt-tab-right">
                  <a id="updateMeasurementsMbook" onclick="updateREMbookMeasurements('2685432619')">Sync</a>
                </li>
              </ul>
            </div>
          </div>
        </div>
      `);

      const pageTotals = reBatch.extractRePageTotalsFromDoc(reWithTotalsTableDoc, '234569129');
      assert.equal(pageTotals.ok, true);
      assert.equal(pageTotals.matchedActiveHead, true);
      assert.deepEqual(pageTotals.specHeadIds, ['231119132', '234569128', '234569129', '234569130']);
      assert.ok(Math.abs(pageTotals.specsReTotal - 10078207.39) < 0.01);
      assert.ok(Math.abs(pageTotals.otherSpecsReAmt - 7281798.39) < 0.01);
      assert.ok(Math.abs(pageTotals.extraChargesReAmt - 2439077.33) < 0.01);
      assert.ok(Math.abs(pageTotals.grandReTotal - 12517284.72) < 0.01);

      const dprHeadingListHtml = `
        <table id="pt-specifications2" class="table table-bordered pt-table">
          <tr class="pt-sp-top "><td>1</td><td>Electrification</td><td><input type="hidden" id="headtotal1" name="headtotal" class="headtotal" value="3312967.76"> 3312967.76</td><td>3312967.76</td></tr>
          <tr class="pt-sp-top "><td>2</td><td>Fire protection arrangements</td><td><input type="hidden" id="headtotal2" name="headtotal" class="headtotal" value="2700265.0"> 2700265.00</td><td>6013232.76</td></tr>
          <tr class="pt-sp-top "><td>3</td><td>SITC of Lift</td><td><input type="hidden" id="headtotal3" name="headtotal" class="headtotal" value="2796409.0"> 2796409.00</td><td>8809641.76</td></tr>
          <tr class="pt-sp-top "><td>4</td><td>Minor civil works</td><td><input type="hidden" id="headtotal4" name="headtotal" class="headtotal" value="41540.95"> 41540.95</td><td>8851182.71</td></tr>
          <tr class="pt-sp-top "><td>L</td><td>Lumpsum</td><td><input type="hidden" id="headtotal5" name="headtotal" class="headtotal" value="625000.00"> 625000.00</td><td>9476182.71</td></tr>
          <tr class="pt-sp-top bg-grey"><td>C</td><td>Additional Charges</td><td><input type="hidden" id="headtotal6" name="headtotal" class="headtotal" value="1593212.89"> 1593212.89</td><td>11069395.60</td></tr>
        </table>
      `;

      const dprHeadParsed = reBatch.parseApprovedDprHeadingTotalsHtml(dprHeadingListHtml);
      assert.equal(dprHeadParsed.ok, true);
      assert.equal(dprHeadParsed.rowCount, 6);
      assert.ok(Math.abs(dprHeadParsed.specsDprTotal - 8851182.71) < 0.01);
      assert.ok(Math.abs(dprHeadParsed.extraChargesDprAmt - 2218212.89) < 0.01);
      assert.ok(Math.abs(dprHeadParsed.grandDprTotal - 11069395.60) < 0.01);

      const makeDevHtml = (origAmt, reAmt) => `
        <table id="pt-specifications">
          <thead>
            <tr><th rowspan="2">No</th><th colspan="3">Original Estimate</th></tr>
            <tr><th>Quantity</th><th>Rate</th><th>Amount</th></tr>
          </thead>
          <tbody>
            <tr>
              <td rowspan="3">1</td><td>1.1.1</td><td>each</td>
              <td><a id="add1001" onclick="addRESpecRemark(1001)">Remark</a></td>
            </tr>
            <tr><td colspan="16">Heading item</td></tr>
            <tr>
              <td>1.000</td><td>${origAmt.toFixed(2)}</td><td>${origAmt.toFixed(2)}</td><td>N.A</td><td>N.A</td>
              <td>1.000</td><td>0.000</td><td>1.000</td><td>${reAmt.toFixed(2)}</td><td>${reAmt.toFixed(2)}</td>
              <td>0.00</td><td>0.00</td><td>N.A</td><td>N.A</td><td>N.A</td><td>100.00</td>
            </tr>
          </tbody>
        </table>
      `;

      const estCalls = [];
      const estCache = {
        byHeadingKey: new Map(),
        pendingAeByActivityId: new Map(),
        pendingEntriesAeByActivityId: new Map(),
        dprTotalsByDprEstId: new Map(),
      };
      const estPostForm = async (ep, params) => {
        estCalls.push({ ep, params });
        if (ep === 're_deviation_statement.pro') {
          if (params.estHeadId === '231119132' || params.estHeadId === '') {
            return makeDevHtml(3312967.76, 3739595.74);
          }
          if (params.estHeadId === '234569128') return makeDevHtml(2700265.0, 3500661.7);
          if (params.estHeadId === '234569129') return makeDevHtml(2796409.0, 2796409.0);
          if (params.estHeadId === '234569130') return makeDevHtml(41540.95, 41540.95);
          throw new Error('Unexpected estHeadId: ' + params.estHeadId);
        }
        if (ep === 'showApprovedHeadingList.pro') {
          assert.equal(params.estId, '237685685');
          return dprHeadingListHtml;
        }
        if (ep === 'embookAE_pending_head.pro') return mbHeadHtml;
        if (ep === 'mbook_pending_ae.pro') return mbPendingHtml;
        if (ep === 'revised_estimation.pro') return '<input type="hidden" id="estEditId" value="23021474307">';
        if (ep === 'change_re_heading.pro') return '<div>ok</div>';
        if (ep === 'call_to_be_executed.pro') return '<div>tbe</div>';
        throw new Error('Unexpected endpoint: ' + ep);
      };

      const r1 = await reBatch.fetchReHeadingHelperData({
        doc: reWithTotalsTableDoc,
        bridgeCtx: { curHeadId: '231119132', selTab: 'AM', selItem: '23909194064', headOrderNo: '1' },
        postForm: estPostForm,
        cache: estCache,
      });
      assert.equal(r1.ok, true);
      assert.deepEqual(
        estCalls.filter((c) => c.ep === 'showApprovedHeadingList.pro').map((c) => c.params),
        [{ estId: '237685685' }]
      );
      assert.equal(estCalls.some((c) => c.ep === 'revised_estimation.pro'), true);
      assert.equal(estCalls.some((c) => c.ep === 'change_re_heading.pro'), true);
      assert.equal(estCalls.some((c) => c.ep === 'call_to_be_executed.pro'), true);
      assert.equal(r1.bundle.dprTotals.ok, true);
      assert.ok(Math.abs(r1.bundle.dprTotals.specsDprTotal - 8851182.71) < 0.01);
      assert.ok(Math.abs(r1.bundle.dprTotals.grandDprTotal - 11069395.60) < 0.01);

      estCalls.length = 0;
      const r2 = await reBatch.fetchReHeadingHelperData({
        doc: reWithTotalsTableDoc,
        bridgeCtx: { curHeadId: '234569128', selTab: 'AH', selItem: '', headOrderNo: '2' },
        contextOverride: { headId: '234569128', headOrderNo: '2', selTab: 'AH', selItem: '' },
        postForm: estPostForm,
        cache: estCache,
      });
      assert.equal(r2.ok, true);
      assert.equal(estCalls.filter((c) => c.ep === 'showApprovedHeadingList.pro').length, 0);
      assert.equal(r2.bundle.dprTotals, r1.bundle.dprTotals);

      const primeCalls = [];
      let showHeadingAttempt = 0;
      const primeCache = {
        byHeadingKey: new Map(),
        pendingAeByActivityId: new Map(),
        pendingEntriesAeByActivityId: new Map(),
        dprTotalsByDprEstId: new Map(),
      };
      const primePostForm = async (ep, params) => {
        primeCalls.push({ ep, params });
        if (ep === 're_deviation_statement.pro') return makeDevHtml(3312967.76, 3739595.74);
        if (ep === 'showApprovedHeadingList.pro') {
          assert.equal(params.estId, '237685685');
          showHeadingAttempt += 1;
          return showHeadingAttempt === 1 ? '<table></table>' : dprHeadingListHtml;
        }
        if (ep === 'approvedEstimationView.pro') {
          assert.equal(params.estId, '237685685');
          return '<div>primed</div>';
        }
        if (ep === 'embookAE_pending_head.pro') return mbHeadHtml;
        if (ep === 'mbook_pending_ae.pro') return mbPendingHtml;
        if (ep === 'revised_estimation.pro') return '<input type="hidden" id="estEditId" value="23021474307">';
        if (ep === 'change_re_heading.pro') return '<div>ok</div>';
        if (ep === 'call_to_be_executed.pro') return '<div>tbe</div>';
        throw new Error('Unexpected endpoint: ' + ep);
      };

      const rPrime = await reBatch.fetchReHeadingHelperData({
        doc: reWithTotalsTableDoc,
        bridgeCtx: { curHeadId: '231119132', selTab: 'AM', selItem: '23909194064', headOrderNo: '1' },
        postForm: primePostForm,
        cache: primeCache,
      });
      assert.equal(rPrime.ok, true);
      assert.deepEqual(
        primeCalls.filter((c) => c.ep === 'showApprovedHeadingList.pro').map((c) => c.params),
        [{ estId: '237685685' }, { estId: '237685685' }]
      );
      assert.deepEqual(
        primeCalls.filter((c) => c.ep === 'approvedEstimationView.pro').map((c) => c.params),
        [{ estId: '237685685' }]
      );
      assert.equal(rPrime.bundle.dprTotals.ok, true);
      assert.ok(Math.abs(rPrime.bundle.dprTotals.grandDprTotal - 11069395.60) < 0.01);
    }
  }

  // ---------------------------------------------------------------------------
  // 14. RE Helper TBE Upsert (Add / In-Place Edit / Consolidate / Delete) Tests
  // ---------------------------------------------------------------------------
  {
    // A. Quantity helpers & input validation
    assert.equal(reBatch.roundQty3(12.3456), 12.346);
    assert.equal(reBatch.roundQty3(-0), 0);
    assert.equal(reBatch.formatEditableQty(183.0), '183');
    assert.equal(reBatch.formatEditableQty(12.5), '12.5');
    assert.equal(reBatch.formatEditableQty(0), '0');
    assert.equal(reBatch.formatEditableQty(null), '');

    assert.deepEqual(reBatch.parseEditableQtyInput(''), { kind: 'blank', value: null });
    assert.deepEqual(reBatch.parseEditableQtyInput('  1,234.5678 '), { kind: 'valid', value: 1234.568 });
    assert.deepEqual(reBatch.parseEditableQtyInput('0'), { kind: 'valid', value: 0 });
    assert.equal(reBatch.parseEditableQtyInput('-5').kind, 'invalid');
    assert.equal(reBatch.parseEditableQtyInput('abc').kind, 'invalid');
    assert.equal(reBatch.parseEditableQtyInput('12.3.4').kind, 'invalid');

    // B. Enhanced parseToBeExecutedHtml extracts tbeQty & heads
    const existingTbeHtml = `
      <div class="pt-measurement-table">
        <table id="pt-measurement">
          <tbody id="head_measure_tbody">
            <tr class="pt-measure-item">
              <td><input type="checkbox" class="measurementcheckboxes" name="measurementcheckbox" id="23734202447" value="23734202447"></td>
              <td>1_47_1</td>
              <td><a class="pt-dropdown-toggle d-block"> Head Alpha </a></td>
              <td><span>65.000</span> <span>/metre</span></td>
            </tr>
          </tbody>
        </table>
        <span id="measrementTotal">65.000</span>
      </div>
    `;
    const parsedExisting = reBatch.parseToBeExecutedHtml(existingTbeHtml);
    assert.equal(parsedExisting.kind, 'has_measurements');
    assert.deepEqual(parsedExisting.measurementIds, ['23734202447']);
    assert.equal(parsedExisting.tbeQty, 65);
    assert.deepEqual(parsedExisting.heads, [{ id: '23734202447', headDesc: 'Head Alpha' }]);

    const parsedEmptyTbe = reBatch.parseToBeExecutedHtml(
      `<form id="estimation_measurement"><input name="itemHeadDesc" value=""><button onclick="save_re_to_be_executed('23269194046')">Save</button></form>`,
      '23269194046'
    );
    assert.equal(parsedEmptyTbe.kind, 'empty');
    assert.equal(parsedEmptyTbe.tbeQty, 0);
    assert.deepEqual(parsedEmptyTbe.heads, []);

    // C. parseSaveReTbeResponse & buildSingleRowTbeFormParams
    const saveOk = reBatch.parseSaveReTbeResponse(
      JSON.stringify({
        token: 'tok2',
        busstatus: 'T',
        message: 'Saved Successfully',
        specid: '23269194046',
        curheadid: '231119132',
        estheadspecid: '23269194046',
        url: 'call_to_be_executed.pro',
      })
    );
    assert.equal(saveOk.ok, true);
    assert.equal(saveOk.followUpUrl, 'call_to_be_executed.pro');
    assert.equal(saveOk.curheadid, '231119132');
    assert.equal(reBatch.parseSaveReTbeResponse(JSON.stringify({ status: 'A' })).sessionExpired, true);
    assert.equal(reBatch.parseSaveReTbeResponse(JSON.stringify({ busstatus: 'E', message: 'Invalid' })).ok, false);

    assert.deepEqual(reBatch.buildSingleRowTbeFormParams(5, 'Head A'), {
      itemHeadDesc: 'Head A',
      'measureList[1].itemDesc': '',
      'measureList[1].itemN': '5.000',
      'measureList[1].itemLength': '',
      'measureList[1].itemBreadth': '',
      'measureList[1].itemDepth': '',
      'measureList[1].itemCf': '',
      'measureList[1].itemQty': '5.000',
    });

    // D. upsertItemTbeQty: 0 -> 5 (Add)
    {
      const calls = [];
      const resAdd = await reBatch.upsertItemTbeQty(
        { headspecid: '23269194046' },
        5,
        {
          headId: '231119132',
          postForm: async (ep, params) => {
            calls.push({ ep, params });
            if (ep === 'call_to_be_executed.pro' && calls.length === 1) {
              return `<form id="estimation_measurement"><input name="itemHeadDesc"><button onclick="save_re_to_be_executed('23269194046')">Save</button></form>`;
            }
            if (ep === 'save_re_to_be_executed.pro') {
              return JSON.stringify({
                busstatus: 'T',
                message: 'Saved',
                specid: '23269194046',
                curheadid: '231119132',
                estheadspecid: '23269194046',
                url: 'call_to_be_executed.pro',
              });
            }
            if (ep === 'call_to_be_executed.pro') {
              return `
                <table id="pt-measurement"><tbody id="head_measure_tbody">
                  <tr class="pt-measure-item"><td><input type="checkbox" class="measurementcheckboxes" name="measurementcheckbox" value="88001"></td><td><a class="pt-dropdown-toggle">1</a></td></tr>
                </tbody></table>
                <span id="measrementTotal">5.000</span>
              `;
            }
            throw new Error('Unexpected endpoint ' + ep);
          },
        }
      );
      assert.equal(resAdd.ok, true);
      assert.equal(resAdd.status, 'added');
      assert.equal(resAdd.tbeQty, 5);
      assert.deepEqual(resAdd.measurementIds, ['88001']);
      assert.deepEqual(
        calls.map((c) => c.ep),
        ['call_to_be_executed.pro', 'save_re_to_be_executed.pro', 'call_to_be_executed.pro']
      );
      assert.equal(calls[1].params['measureList[1].itemN'], '5.000');
      assert.equal(calls[1].params['measureList[1].itemQty'], '5.000');
      assert.equal(calls[1].params.headspecid, '23269194046');
      assert.equal(calls[1].params.grandtotal, '5.000');
    }

    // E. upsertItemTbeQty: 5 -> 8 (In-Place Edit via revised_estimation_edit_measurement.pro + save_re_to_be_executed_edit.pro)
    {
      const calls = [];
      const resEdit = await reBatch.upsertItemTbeQty(
        { headspecid: '23269194046' },
        8,
        {
          headId: '231119132',
          postForm: async (ep, params) => {
            calls.push({ ep, params });
            if (ep === 'call_to_be_executed.pro' && calls.length === 1) {
              return `
                <table id="pt-measurement"><tbody id="head_measure_tbody">
                  <tr class="pt-measure-item"><td><input type="checkbox" class="measurementcheckboxes" name="measurementcheckbox" value="88001"></td><td><a class="pt-dropdown-toggle">Main Head</a></td></tr>
                </tbody></table>
                <span id="measrementTotal">5.000</span>
              `;
            }
            if (ep === 'revised_estimation_edit_measurement.pro') {
              return `<form id="estimation_measurement"><input name="itemHeadDesc" value="Main Head"><a onclick="save_re_to_be_executed_edit('88001')">Save</a></form>`;
            }
            if (ep === 'save_re_to_be_executed_edit.pro') {
              return JSON.stringify({
                busstatus: 'T',
                message: 'Updated',
                specid: '23269194046',
                curheadid: '231119132',
                estheadspecid: '23269194046',
                url: 'call_to_be_executed.pro',
              });
            }
            if (ep === 'call_to_be_executed.pro') {
              return `
                <table id="pt-measurement"><tbody id="head_measure_tbody">
                  <tr class="pt-measure-item"><td><input type="checkbox" class="measurementcheckboxes" name="measurementcheckbox" value="88001"></td><td><a class="pt-dropdown-toggle">Main Head</a></td></tr>
                </tbody></table>
                <span id="measrementTotal">8.000</span>
              `;
            }
            throw new Error('Unexpected endpoint ' + ep);
          },
        }
      );
      assert.equal(resEdit.ok, true);
      assert.equal(resEdit.status, 'edited');
      assert.equal(resEdit.tbeQty, 8);
      assert.deepEqual(
        calls.map((c) => c.ep),
        [
          'call_to_be_executed.pro',
          'revised_estimation_edit_measurement.pro',
          'save_re_to_be_executed_edit.pro',
          'call_to_be_executed.pro',
        ]
      );
      assert.equal(calls[1].params.measureheadid, '88001');
      assert.equal(calls[2].params.specmeasureheadid, '88001');
      assert.equal(calls[2].params.headspecid, undefined);
      assert.equal(calls[2].params.itemHeadDesc, 'Main Head');
      assert.equal(calls[2].params['measureList[1].itemN'], '8.000');
      assert.equal(calls[2].params.grandtotal, '8.000');
    }

    // F. upsertItemTbeQty: Multi-head consolidation (2 heads -> delete extra head, edit first)
    {
      const calls = [];
      const multiHeadHtml = `
        <table id="pt-measurement"><tbody id="head_measure_tbody">
          <tr class="pt-measure-item"><td><input type="checkbox" class="measurementcheckboxes" name="measurementcheckbox" value="101"></td><td><a class="pt-dropdown-toggle">H1</a></td></tr>
          <tr class="pt-measure-item"><td><input type="checkbox" class="measurementcheckboxes" name="measurementcheckbox" value="102"></td><td><a class="pt-dropdown-toggle">H2</a></td></tr>
        </tbody></table>
        <span id="measrementTotal">12.000</span>
      `;
      const resMulti = await reBatch.upsertItemTbeQty(
        { headspecid: '2303845233345' },
        3,
        {
          headId: '231119132',
          postForm: async (ep, params) => {
            calls.push({ ep, params });
            if (ep === 'call_to_be_executed.pro' && calls.length === 1) return multiHeadHtml;
            if (ep === 'delete_re_to_be_executed.pro') {
              return JSON.stringify({ busstatus: 'T', headid: '231119132', estheadspecid: '2303845233345' });
            }
            if (ep === 'call_to_be_executed.pro' && calls.length === 3) {
              return `<table id="pt-measurement"><tbody id="head_measure_tbody"><tr class="pt-measure-item"><td><input type="checkbox" class="measurementcheckboxes" name="measurementcheckbox" value="101"></td><td><a class="pt-dropdown-toggle">H1</a></td></tr></tbody></table><span id="measrementTotal">6.000</span>`;
            }
            if (ep === 'revised_estimation_edit_measurement.pro') {
              return `<form id="estimation_measurement"><a onclick="save_re_to_be_executed_edit('101')">Save</a></form>`;
            }
            if (ep === 'save_re_to_be_executed_edit.pro') {
              return JSON.stringify({ busstatus: 'T', specid: '2303845233345', curheadid: '231119132', estheadspecid: '2303845233345', url: 'call_to_be_executed.pro' });
            }
            if (ep === 'call_to_be_executed.pro') {
              return `<table id="pt-measurement"><tbody id="head_measure_tbody"><tr class="pt-measure-item"><td><input type="checkbox" class="measurementcheckboxes" name="measurementcheckbox" value="101"></td><td><a class="pt-dropdown-toggle">H1</a></td></tr></tbody></table><span id="measrementTotal">3.000</span>`;
            }
            throw new Error('Unexpected ' + ep);
          },
        }
      );
      assert.equal(resMulti.ok, true);
      assert.equal(resMulti.status, 'edited');
      assert.equal(resMulti.tbeQty, 3);
      assert.deepEqual(resMulti.measurementIds, ['101']);
      assert.equal(calls[1].ep, 'delete_re_to_be_executed.pro');
      assert.equal(calls[1].params.colList, '102');
    }

    // G. upsertItemTbeQty: X -> 0 (Delete), 0 -> 0 (Unchanged), X -> X (Unchanged), sessionExpired & server error
    {
      const delCalls = [];
      const resDel = await reBatch.upsertItemTbeQty({ headspecid: '23269194046' }, 0, {
        postForm: async (ep, params) => {
          delCalls.push({ ep, params });
          if (ep === 'call_to_be_executed.pro') return existingTbeHtml;
          if (ep === 'delete_re_to_be_executed.pro') {
            return JSON.stringify({ busstatus: 'T', message: 'Deleted', headid: '231119132', estheadspecid: '23269194046' });
          }
          throw new Error('Unexpected ' + ep);
        },
      });
      assert.equal(resDel.ok, true);
      assert.equal(resDel.status, 'deleted');
      assert.equal(resDel.tbeQty, 0);
      assert.equal(delCalls[1].params.colList, '23734202447');

      // 0 -> 0 no-op
      let emptyCalls = 0;
      const resZeroNoop = await reBatch.upsertItemTbeQty({ headspecid: '23269194046' }, 0, {
        postForm: async () => {
          emptyCalls++;
          return `<form id="estimation_measurement"><input name="itemHeadDesc"></form>`;
        },
      });
      assert.equal(resZeroNoop.ok, true);
      assert.equal(resZeroNoop.status, 'unchanged');
      assert.equal(emptyCalls, 1);

      // 65 -> 65 no-op
      let sameCalls = 0;
      const resSameNoop = await reBatch.upsertItemTbeQty({ headspecid: '23269194046' }, 65, {
        postForm: async () => {
          sameCalls++;
          return existingTbeHtml;
        },
      });
      assert.equal(resSameNoop.ok, true);
      assert.equal(resSameNoop.status, 'unchanged');
      assert.equal(sameCalls, 1);

      // Session expired
      const resSess = await reBatch.upsertItemTbeQty({ headspecid: '23269194046' }, 4, {
        postForm: async () => {
          throw new Error('SESSION_EXPIRED');
        },
      });
      assert.equal(resSess.ok, false);
      assert.equal(resSess.sessionExpired, true);

      // Server error on save
      const resErr = await reBatch.upsertItemTbeQty({ headspecid: '23269194046' }, 4, {
        postForm: async (ep) => {
          if (ep === 'call_to_be_executed.pro') {
            return `<form id="estimation_measurement"><input name="itemHeadDesc"></form>`;
          }
          return JSON.stringify({ busstatus: 'E', message: 'Validation failed' });
        },
      });
      assert.equal(resErr.ok, false);
      assert.match(resErr.error, /Validation failed/);
    }
  }

  // ---------------------------------------------------------------------------
  // 15. RE Helper Deviation %, Compact OD Spec & Official Page Hide/Show Tests
  // ---------------------------------------------------------------------------
  {
    // A. Compact OD Spec formatter
    assert.equal(reBatch.formatCompactSpecCode('OD254840/2022-2023'), 'OD254840');
    assert.equal(reBatch.formatCompactSpecCode('od 167631 / 2025-2026'), 'OD167631');
    assert.equal(reBatch.formatCompactSpecCode('OD170997/2025'), 'OD170997');
    assert.equal(reBatch.formatCompactSpecCode('1.10.3'), '1.10.3');
    assert.equal(reBatch.formatCompactSpecCode('90.16.1.6'), '90.16.1.6');
    assert.equal(reBatch.formatCompactSpecCode(''), '-');

    // B. Quantity deviation % calculator
    assert.deepEqual(reBatch.computeQtyDeviation(183, 183), {
      devPct: 0,
      deltaQty: 0,
      kind: 'zero',
      label: '0%',
    });
    assert.deepEqual(reBatch.computeQtyDeviation(50, 12), {
      devPct: -76,
      deltaQty: -38,
      kind: 'neg',
      label: '-76.0%',
    });
    assert.deepEqual(reBatch.computeQtyDeviation(61, 66.6), {
      devPct: 9.18,
      deltaQty: 5.6,
      kind: 'pos',
      label: '+9.2%',
    });
    assert.deepEqual(reBatch.computeQtyDeviation(43, 81), {
      devPct: 88.37,
      deltaQty: 38,
      kind: 'high',
      label: '+88.4%',
    });
    assert.deepEqual(reBatch.computeQtyDeviation(0, 10), {
      devPct: null,
      deltaQty: 10,
      kind: 'extra',
      label: 'Extra',
    });
    assert.deepEqual(reBatch.computeQtyDeviation(0, 0), {
      devPct: 0,
      deltaQty: 0,
      kind: 'zero',
      label: '0%',
    });
    assert.deepEqual(reBatch.computeQtyDeviation(null, 10), {
      devPct: null,
      deltaQty: null,
      kind: 'unknown',
      label: '—',
    });

    // C. buildReHelperRowModel populates deviation & dprBalanceQty
    const devRowsMap = new Map([
      ['s1', { dprQty: 50, reExecutedQty: 12, reTbeQty: 0, reTotalQty: 12, origAmount: 50000 }],
      ['s2', { dprQty: 43, reExecutedQty: 38, reTbeQty: 43, reTotalQty: 81, origAmount: 43000 }],
      ['s3', { dprQty: 10, reExecutedQty: 15, reTbeQty: 0, reTotalQty: 15, origAmount: 10000 }],
    ]);
    const built = reBatch.buildReHelperRowModel(
      [
        { slNo: '1', headspecid: 's1', specCode: '1.10.1', qty: 12 },
        { slNo: '2', headspecid: 's2', specCode: 'OD254840/2022-2023', qty: 81 },
        { slNo: '3', headspecid: 's3', specCode: '1.11', qty: 15 },
      ],
      { hasDevSource: true, devBySpecId: devRowsMap }
    );
    assert.equal(built.bySpecId.get('s1').dprBalanceQty, 38);
    assert.equal(built.bySpecId.get('s1').deviation.label, '-76.0%');
    assert.equal(built.bySpecId.get('s2').dprBalanceQty, 5);
    assert.equal(built.bySpecId.get('s2').deviation.kind, 'high');
    assert.equal(built.bySpecId.get('s2').deviation.label, '+88.4%');
    assert.equal(built.bySpecId.get('s3').dprBalanceQty, 0);
    assert.equal(built.bySpecId.get('s3').deviation.label, '+50.0%');

    // D. clearInlineReHelpers removes injected helper chips while preserving native .pt-wz containers
    const helperPageDoc = parseMiniHtml(`
      <table id="pt-specifications">
        <tbody>
          <tr class="pt-sp-middle">
            <td colspan="3">
              <p class="sp-content">Item 1</p>
              <div class="pt-wz">
                <div class="p3h-re-item-helper"><span class="p3h-re-qchip">DPR: 50</span></div>
              </div>
            </td>
          </tr>
          <tr class="pt-sp-middle">
            <td colspan="3">
              <p class="sp-content">Item 2</p>
              <div class="pt-wz">
                <div class="p3h-re-item-helper"><span class="p3h-re-qchip">DPR: 15</span></div>
              </div>
            </td>
          </tr>
        </tbody>
      </table>
    `);
    assert.equal(reBatch.clearInlineReHelpers(helperPageDoc), 2);
    assert.equal(helperPageDoc.querySelectorAll('.p3h-re-item-helper').length, 0);
    assert.equal(helperPageDoc.querySelectorAll('.pt-wz').length, 2);
  }

  // ---------------------------------------------------------------------------
  // 16. RE Helper Detailed TBE Split-Ups (Sub-Headings, L/B/H/Cf & CRUD) Tests
  // ---------------------------------------------------------------------------
  {
    // A. Verbatim portal HTML parsing for single-head split-up with formula & multiple rows
    const verbatimSingleHeadHtml = `
      <div class="container-fluid h-100 pt-0 ps-0 pe-0 pt-pb-40 pt-measurement-table position-relative">
        <div class="pt-measure-overlay align-middle " id="pt-measure-overlay1">
          <div class="pt-meature-pop h-100"><div class="pt-dropdown h-100"><div class="table-responsive h-100">
            <table class="table pt-table table-bordered" id="measureTable">
              <tbody id="measure23648202409">
                <tr id="measurement23648202409" class="est_from_list">
                  <td></td><td colspan="2">4_130_1</td><td colspan="7">      Excavation</td>
                </tr>
                <tr>
                  <td>1</td>
                  <td colspan="2">DG plinth <input type="hidden" id="itemDesc23648202409-1" name="itemDesc" class="mb_textbox" value="DG plinth"></td>
                  <td>2.600 <input type="hidden" id="itemN23648202409-1" name="itemN" class="mb_textbox" value="2.600"></td>
                  <td><input type="hidden" id="itemLength23648202409-1" name="itemLength" class="mb_textbox" value=""></td>
                  <td><input type="hidden" id="itemBreadth23648202409-1" name="itemBreadth" class="mb_textbox" value=""></td>
                  <td><input type="hidden" id="itemDepth23648202409-1" name="itemDepth" class="mb_textbox" value=""></td>
                  <td><input type="hidden" id="itemCf23648202409-1" name="itemCf" class="mb_textbox" value=""></td>
                  <td>2.600 <input type="hidden" id="itemQty23648202409-1" name="itemQty" class="mb_textbox" value="2.600"></td>
                  <td>cum</td>
                </tr>
                <tr><td colspan="10"></td></tr>
                <tr class="bg-grey">
                  <td>2</td>
                  <td colspan="2">lamp post <input type="hidden" id="itemDesc23648202409-2" name="itemDesc" class="mb_textbox" value="lamp post"></td>
                  <td>2*0.422 <input type="hidden" id="itemN23648202409-2" name="itemN" class="mb_textbox" value="2*0.422"></td>
                  <td><input type="hidden" id="itemLength23648202409-2" name="itemLength" class="mb_textbox" value=""></td>
                  <td><input type="hidden" id="itemBreadth23648202409-2" name="itemBreadth" class="mb_textbox" value=""></td>
                  <td><input type="hidden" id="itemDepth23648202409-2" name="itemDepth" class="mb_textbox" value=""></td>
                  <td><input type="hidden" id="itemCf23648202409-2" name="itemCf" class="mb_textbox" value=""></td>
                  <td>0.844 <input type="hidden" id="itemQty23648202409-2" name="itemQty" class="mb_textbox" value="0.844"></td>
                  <td>cum</td>
                </tr>
                <tr><td colspan="10"></td></tr>
              </tbody>
            </table>
          </div></div></div>
        </div>
        <table class="table table-bordered pt-table" id="pt-measurement">
          <tbody id="head_measure_tbody">
            <tr class="pt-measure-item pointer">
              <td><input type="checkbox" class="measurementcheckboxes" name="measurementcheckbox" id="23648202409" value="23648202409"></td>
              <td onclick="callInnerMeasurements('pt-measure-overlay1','3.444')">4_130_1</td>
              <td onclick="callInnerMeasurements('pt-measure-overlay1','3.444')"><a class="pt-dropdown-toggle d-block">      Excavation</a></td>
              <td onclick="callInnerMeasurements('pt-measure-overlay1','3.444')"><span>3.444</span> <span>/cum</span></td>
              <td><a class="pt-popaddMeasureForm" onclick="call_to_be_executed_between('23879194042','1')">+</a></td>
            </tr>
          </tbody>
        </table>
        <div class="final-amount"><span id="measrementTotal">3.444</span></div>
      </div>
    `;
    const parsedVerbatim = reBatch.parseToBeExecutedHtml(verbatimSingleHeadHtml, '23879194042');
    assert.equal(parsedVerbatim.kind, 'has_measurements');
    assert.equal(parsedVerbatim.tbeQty, 3.444);
    assert.deepEqual(parsedVerbatim.heads, [{ id: '23648202409', headDesc: 'Excavation' }]);
    assert.equal(parsedVerbatim.headDetails.length, 1);
    assert.equal(parsedVerbatim.headDetails[0].mgn, '4_130_1');
    assert.equal(parsedVerbatim.headDetails[0].headQty, 3.444);
    assert.equal(parsedVerbatim.headDetails[0].unit, 'cum');
    assert.equal(parsedVerbatim.headDetails[0].itemHeadOrder, '1');
    assert.equal(parsedVerbatim.headDetails[0].overlayId, 'pt-measure-overlay1');
    assert.deepEqual(parsedVerbatim.headDetails[0].rows, [
      {
        rowIndex: 1,
        itemDesc: 'DG plinth',
        itemN: '2.600',
        itemLength: '',
        itemBreadth: '',
        itemDepth: '',
        itemCf: '',
        itemQty: 2.6,
        unit: 'cum',
      },
      {
        rowIndex: 2,
        itemDesc: 'lamp post',
        itemN: '2*0.422',
        itemLength: '',
        itemBreadth: '',
        itemDepth: '',
        itemCf: '',
        itemQty: 0.844,
        unit: 'cum',
      },
    ]);
    assert.equal(reBatch.hasDetailedSplitUp(parsedVerbatim), true);

    // B. Multi-head HTML with L/B/H/Cf and negative deduction row
    const multiHeadSplitHtml = `
      <div class="pt-measurement-table">
        <div class="pt-measure-overlay" id="pt-measure-overlay1">
          <table id="measureTable"><tbody id="measure7001">
            <tr id="measurement7001" class="est_from_list"><td></td><td colspan="2">4_131_1</td><td colspan="7">Footing</td></tr>
            <tr>
              <td>1</td>
              <td colspan="2">F1 <input type="hidden" name="itemDesc" value="F1"></td>
              <td><input type="hidden" name="itemN" value="2"></td>
              <td><input type="hidden" name="itemLength" value="1.500"></td>
              <td><input type="hidden" name="itemBreadth" value="1.200"></td>
              <td><input type="hidden" name="itemDepth" value="0.600"></td>
              <td><input type="hidden" name="itemCf" value=""></td>
              <td><input type="hidden" name="itemQty" value="2.160"></td>
              <td>cum</td>
            </tr>
          </tbody></table>
        </div>
        <div class="pt-measure-overlay" id="pt-measure-overlay2">
          <table id="measureTable"><tbody id="measure7002">
            <tr id="measurement7002" class="est_from_list"><td></td><td colspan="2">4_131_2</td><td colspan="7">Deductions</td></tr>
            <tr>
              <td>1</td>
              <td colspan="2">Void <input type="hidden" name="itemDesc" value="Void"></td>
              <td><input type="hidden" name="itemN" value="-1"></td>
              <td><input type="hidden" name="itemLength" value="0.500"></td>
              <td><input type="hidden" name="itemBreadth" value="0.400"></td>
              <td><input type="hidden" name="itemDepth" value="0.500"></td>
              <td><input type="hidden" name="itemCf" value="0.800000"></td>
              <td><input type="hidden" name="itemQty" value="-0.080"></td>
              <td>cum</td>
            </tr>
          </tbody></table>
        </div>
        <table id="pt-measurement"><tbody id="head_measure_tbody">
          <tr class="pt-measure-item">
            <td><input type="checkbox" class="measurementcheckboxes" name="measurementcheckbox" value="7001"></td>
            <td onclick="callInnerMeasurements('pt-measure-overlay1','2.160')">4_131_1</td>
            <td><a class="pt-dropdown-toggle">Footing</a></td>
            <td><span>2.160</span> <span>/cum</span></td>
            <td><a class="pt-popaddMeasureForm" onclick="call_to_be_executed_between('99001','1')">+</a></td>
          </tr>
          <tr class="pt-measure-item">
            <td><input type="checkbox" class="measurementcheckboxes" name="measurementcheckbox" value="7002"></td>
            <td onclick="callInnerMeasurements('pt-measure-overlay2','-0.080')">4_131_2</td>
            <td><a class="pt-dropdown-toggle">Deductions</a></td>
            <td><span>-0.080</span> <span>/cum</span></td>
            <td><a class="pt-popaddMeasureForm" onclick="call_to_be_executed_between('99001','2')">+</a></td>
          </tr>
        </tbody></table>
        <span id="measrementTotal">2.080</span>
      </div>
    `;
    const parsedMultiSplit = reBatch.parseToBeExecutedHtml(multiHeadSplitHtml, '99001');
    assert.equal(parsedMultiSplit.tbeQty, 2.08);
    assert.equal(parsedMultiSplit.headDetails.length, 2);
    assert.equal(parsedMultiSplit.headDetails[0].rows[0].itemLength, '1.500');
    assert.equal(parsedMultiSplit.headDetails[1].itemHeadOrder, '2');
    assert.equal(parsedMultiSplit.headDetails[1].rows[0].itemCf, '0.800000');
    assert.equal(parsedMultiSplit.headDetails[1].rows[0].itemQty, -0.08);
    assert.equal(reBatch.hasDetailedSplitUp(parsedMultiSplit), true);

    // C. CSP-safe formula evaluator, row qty calculator & hasDetailedSplitUp edge cases
    assert.deepEqual(reBatch.evalMeasurementExpr('2*0.422'), { ok: true, value: 0.844, isFormula: true });
    assert.deepEqual(reBatch.evalMeasurementExpr('(3.2 + 1.8) / 2'), { ok: true, value: 2.5, isFormula: true });
    assert.deepEqual(reBatch.evalMeasurementExpr('-2*0.5'), { ok: true, value: -1, isFormula: true });
    assert.deepEqual(reBatch.evalMeasurementExpr('-(1.2+0.3)'), { ok: true, value: -1.5, isFormula: true });
    assert.deepEqual(reBatch.evalMeasurementExpr('4.5'), { ok: true, value: 4.5, isFormula: false });
    assert.equal(reBatch.evalMeasurementExpr('2*+').ok, false);
    assert.equal(reBatch.evalMeasurementExpr('1/0').ok, false);
    assert.equal(reBatch.evalMeasurementExpr('abc').ok, false);
    assert.equal(reBatch.evalMeasurementExpr('(1+2').ok, false);
    assert.equal(reBatch.evalMeasurementExpr('1.2.3').ok, false);

    assert.deepEqual(
      reBatch.computeMeasurementRowQty({
        itemDesc: '',
        itemN: '',
        itemLength: '',
        itemBreadth: '',
        itemDepth: '',
        itemCf: '',
      }),
      { kind: 'blank', qty: null }
    );
    const calcLbh = reBatch.computeMeasurementRowQty({
      itemDesc: 'Wall',
      itemN: '2',
      itemLength: '3.5',
      itemBreadth: '0.23',
      itemDepth: '1.8',
      itemCf: '',
    });
    assert.equal(calcLbh.kind, 'valid');
    assert.equal(calcLbh.qty, 2.898);
    assert.equal(calcLbh.isDeduction, false);

    const calcDed = reBatch.computeMeasurementRowQty({
      itemDesc: 'Door deduction',
      itemN: '-2',
      itemLength: '1.2',
      itemBreadth: '0.23',
      itemDepth: '2.1',
      itemCf: '1',
    });
    assert.equal(calcDed.kind, 'valid');
    assert.equal(calcDed.qty, -1.159);
    assert.equal(calcDed.isDeduction, true);

    assert.equal(
      reBatch.computeMeasurementRowQty({ itemN: '2', itemLength: '-1' }).kind,
      'invalid'
    );
    assert.equal(
      reBatch.computeMeasurementRowQty({ itemN: '2', itemCf: '1/2' }).kind,
      'invalid'
    );
    assert.equal(
      reBatch.computeMeasurementRowQty({ itemN: '2', itemCf: '0.1234567' }).kind,
      'invalid'
    );

    // Simple single plain-number row is NOT considered detailed split-up
    assert.equal(
      reBatch.hasDetailedSplitUp({
        kind: 'has_measurements',
        count: 1,
        headDetails: [
          {
            id: '1',
            rows: [{ itemDesc: '', itemN: '5.000', itemLength: '', itemBreadth: '', itemDepth: '', itemCf: '' }],
          },
        ],
      }),
      false
    );
    // Adding L/B/H or Desc or formula makes it detailed
    assert.equal(
      reBatch.hasDetailedSplitUp({
        kind: 'has_measurements',
        count: 1,
        headDetails: [
          {
            id: '1',
            rows: [{ itemDesc: 'Plinth', itemN: '5.000', itemLength: '', itemBreadth: '', itemDepth: '', itemCf: '' }],
          },
        ],
      }),
      true
    );

    // D. Multi-row 1-indexed payload builder
    const builtParams = reBatch.buildMeasurementHeadFormParams({
      headDesc: '  Excavation  ',
      rows: [
        { itemDesc: 'DG plinth', itemN: '2.6', itemLength: '1.5', itemBreadth: '2', itemDepth: '', itemCf: '0.5' },
        { itemDesc: 'lamp post', itemN: '2*0.422', itemLength: '', itemBreadth: '', itemDepth: '', itemCf: '' },
        { itemDesc: '', itemN: '', itemLength: '', itemBreadth: '', itemDepth: '', itemCf: '' },
      ],
    });
    assert.equal(builtParams.ok, true);
    assert.equal(builtParams.rowCount, 2);
    assert.equal(builtParams.headTotal, 4.744);
    assert.equal(builtParams.grandtotal, '4.744');
    assert.deepEqual(builtParams.params, {
      itemHeadDesc: 'Excavation',
      'measureList[1].itemDesc': 'DG plinth',
      'measureList[1].itemN': '2.600',
      'measureList[1].itemLength': '1.500',
      'measureList[1].itemBreadth': '2.000',
      'measureList[1].itemDepth': '',
      'measureList[1].itemCf': '0.500000',
      'measureList[1].itemQty': '3.900',
      'measureList[2].itemDesc': 'lamp post',
      'measureList[2].itemN': '2*0.422',
      'measureList[2].itemLength': '',
      'measureList[2].itemBreadth': '',
      'measureList[2].itemDepth': '',
      'measureList[2].itemCf': '',
      'measureList[2].itemQty': '0.844',
    });

    // E. saveItemTbeHead across add_first, add_between, and edit (following .do recalculation URLs)
    {
      const calls = [];
      const resAddFirst = await reBatch.saveItemTbeHead(
        {
          headspecid: '23879194042',
          mode: 'add_first',
          headDesc: 'Excavation',
          rows: [
            { itemDesc: 'DG plinth', itemN: '2.6', itemLength: '', itemBreadth: '', itemDepth: '', itemCf: '' },
            { itemDesc: 'lamp post', itemN: '2*0.422', itemLength: '', itemBreadth: '', itemDepth: '', itemCf: '' },
          ],
        },
        {
          headId: '234729131',
          postForm: async (ep, params) => {
            calls.push({ ep, params });
            if (ep === 'call_to_be_executed.pro') return `<form id="estimation_measurement"><input name="itemHeadDesc"></form>`;
            if (ep === 'save_re_to_be_executed.pro') {
              return JSON.stringify({
                busstatus: 'T',
                message: 'Successfully saved measurements',
                specid: '23648202409',
                curheadid: '234729131',
                estheadspecid: '23879194042',
                url: 'revised_estimation_to_be_executed_head.do',
              });
            }
            if (ep === 'revised_estimation_to_be_executed_head.do') {
              return verbatimSingleHeadHtml;
            }
            throw new Error('Unexpected ' + ep);
          },
        }
      );
      assert.equal(resAddFirst.ok, true);
      assert.equal(resAddFirst.status, 'added');
      assert.equal(resAddFirst.tbeQty, 3.444);
      assert.equal(resAddFirst.hasDetailed, true);
      assert.equal(resAddFirst.headDetails[0].rows.length, 2);
      assert.deepEqual(
        calls.map((c) => c.ep),
        ['call_to_be_executed.pro', 'save_re_to_be_executed.pro', 'revised_estimation_to_be_executed_head.do']
      );
      assert.equal(calls[2].params.specid, '23648202409');
      assert.equal(calls[2].params.curheadid, '234729131');
    }

    {
      const calls = [];
      const resBetween = await reBatch.saveItemTbeHead(
        {
          headspecid: '99001',
          mode: 'add_between',
          itemheadorder: '1',
          headDesc: 'Deductions',
          rows: [
            { itemDesc: 'Void', itemN: '-1', itemLength: '0.5', itemBreadth: '0.4', itemDepth: '0.5', itemCf: '0.8' },
          ],
        },
        {
          headId: '234729131',
          postForm: async (ep, params) => {
            calls.push({ ep, params });
            if (ep === 'call_to_be_executed_between.pro') return `<form id="estimation_measurement"><input name="itemHeadDesc"></form>`;
            if (ep === 'call_to_be_executed_between_save.pro') {
              return JSON.stringify({
                busstatus: 'T',
                specid: '7002',
                curheadid: '234729131',
                estheadspecid: '99001',
                url: 'revised_estimation_to_be_executed_head.do',
              });
            }
            if (ep === 'revised_estimation_to_be_executed_head.do') return multiHeadSplitHtml;
            throw new Error('Unexpected ' + ep);
          },
        }
      );
      assert.equal(resBetween.ok, true);
      assert.equal(resBetween.tbeQty, 2.08);
      assert.equal(resBetween.headDetails.length, 2);
      assert.deepEqual(
        calls.map((c) => c.ep),
        ['call_to_be_executed_between.pro', 'call_to_be_executed_between_save.pro', 'revised_estimation_to_be_executed_head.do']
      );
      assert.equal(calls[1].params.itemheadorder, '1');
      assert.equal(calls[1].params.grandtotal, '-0.080');
    }

    {
      const calls = [];
      const resEditHead = await reBatch.saveItemTbeHead(
        {
          headspecid: '23879194042',
          mode: 'edit',
          measureheadid: '23648202409',
          headDesc: 'Excavation',
          rows: [
            { itemDesc: 'DG plinth', itemN: '2.6', itemLength: '', itemBreadth: '', itemDepth: '', itemCf: '' },
            { itemDesc: 'lamp post', itemN: '2*0.422', itemLength: '', itemBreadth: '', itemDepth: '', itemCf: '' },
          ],
        },
        {
          headId: '234729131',
          postForm: async (ep, params) => {
            calls.push({ ep, params });
            if (ep === 'revised_estimation_edit_measurement.pro') {
              return `<form id="estimation_measurement"><a onclick="save_re_to_be_executed_edit('23648202409')">Save</a></form>`;
            }
            if (ep === 'save_re_to_be_executed_edit.pro') {
              return JSON.stringify({
                busstatus: 'T',
                specid: '23648202409',
                curheadid: '234729131',
                estheadspecid: '23879194042',
                url: 'revised_estimation_to_be_executed_head.do',
              });
            }
            if (ep === 'revised_estimation_to_be_executed_head.do') return verbatimSingleHeadHtml;
            throw new Error('Unexpected ' + ep);
          },
        }
      );
      assert.equal(resEditHead.ok, true);
      assert.equal(resEditHead.status, 'edited');
      assert.deepEqual(
        calls.map((c) => c.ep),
        ['revised_estimation_edit_measurement.pro', 'save_re_to_be_executed_edit.pro', 'revised_estimation_to_be_executed_head.do']
      );
      assert.equal(calls[1].params.specmeasureheadid, '23648202409');
      assert.equal(calls[1].params['measureList[2].itemN'], '2*0.422');
    }

    // F. deleteItemTbeHead follows est_total_recalc_after_to_be_executed_del.do
    {
      const calls = [];
      const resDelHead = await reBatch.deleteItemTbeHead('23879194042', '23648202409', {
        headId: '234729131',
        postForm: async (ep, params) => {
          calls.push({ ep, params });
          if (ep === 'delete_re_to_be_executed.pro') {
            return JSON.stringify({
              busstatus: 'T',
              message: 'Successfully deleted',
              estheadspecid: '23879194042',
              headid: '234729131',
              url: 'est_total_recalc_after_to_be_executed_del.do',
            });
          }
          if (ep === 'est_total_recalc_after_to_be_executed_del.do') {
            return `<form id="estimation_measurement"><input name="itemHeadDesc"><button onclick="save_re_to_be_executed('23879194042')">Save</button></form>`;
          }
          throw new Error('Unexpected ' + ep);
        },
      });
      assert.equal(resDelHead.ok, true);
      assert.equal(resDelHead.kind, 'empty');
      assert.equal(resDelHead.tbeQty, 0);
      assert.equal(resDelHead.hasDetailed, false);
      assert.deepEqual(
        calls.map((c) => c.ep),
        ['delete_re_to_be_executed.pro', 'est_total_recalc_after_to_be_executed_del.do']
      );
      assert.equal(calls[0].params.colList, '23648202409');
      assert.equal(calls[1].params.specid, '23879194042');
    }

    // G. upsertItemTbeQty with preserveDetailedSplitUps blocks overwrite (0 write POSTs) & follows .do URLs
    {
      const calls = [];
      const blocked = await reBatch.upsertItemTbeQty({ headspecid: '23879194042' }, 5, {
        preserveDetailedSplitUps: true,
        postForm: async (ep) => {
          calls.push(ep);
          if (ep === 'call_to_be_executed.pro') return verbatimSingleHeadHtml;
          throw new Error('Should not perform write POST: ' + ep);
        },
      });
      assert.equal(blocked.ok, false);
      assert.equal(blocked.blockedBySplitUp, true);
      assert.equal(blocked.tbeQty, 3.444);
      assert.deepEqual(calls, ['call_to_be_executed.pro']);

      // .do follow-up regression on normal upsertItemTbeQty
      const doCalls = [];
      const resDoFollow = await reBatch.upsertItemTbeQty({ headspecid: '23879194042' }, 10, {
        headId: '234729131',
        postForm: async (ep) => {
          doCalls.push(ep);
          if (ep === 'call_to_be_executed.pro') return `<form id="estimation_measurement"><input name="itemHeadDesc"></form>`;
          if (ep === 'save_re_to_be_executed.pro') {
            return JSON.stringify({
              busstatus: 'T',
              specid: '777',
              curheadid: '234729131',
              estheadspecid: '23879194042',
              url: 'revised_estimation_to_be_executed_head.do',
            });
          }
          if (ep === 'revised_estimation_to_be_executed_head.do') {
            return `
              <div class="pt-measure-overlay" id="pt-measure-overlay1"><table id="measureTable"><tbody id="measure777">
                <tr><td>1</td><td colspan="2"><input type="hidden" name="itemDesc" value=""></td><td><input type="hidden" name="itemN" value="10.000"></td><td><input type="hidden" name="itemQty" value="10.000"></td><td>cum</td></tr>
              </tbody></table></div>
              <table id="pt-measurement"><tbody id="head_measure_tbody">
                <tr class="pt-measure-item"><td><input type="checkbox" class="measurementcheckboxes" name="measurementcheckbox" value="777"></td><td>1_1_1</td><td><a class="pt-dropdown-toggle">1</a></td><td><span>10.000</span> <span>/cum</span></td></tr>
              </tbody></table>
              <span id="measrementTotal">10.000</span>
            `;
          }
          throw new Error('Unexpected ' + ep);
        },
      });
      assert.equal(resDoFollow.ok, true);
      assert.equal(resDoFollow.tbeQty, 10);
      assert.equal(resDoFollow.hasDetailed, false);
      assert.deepEqual(doCalls, [
        'call_to_be_executed.pro',
        'save_re_to_be_executed.pro',
        'revised_estimation_to_be_executed_head.do',
      ]);
    }

    // H. Static CSP guard: re-batch.js must never use eval() or new Function()
    const fs = require('node:fs');
    const path = require('node:path');
    const { fileURLToPath } = require('node:url');
    const extDir = ctx.extDir;
    const reBatchFinalSrc = fs.readFileSync(path.join(extDir, 're-batch.js'), 'utf8');
    assert.equal(/\beval\s*\(/.test(reBatchFinalSrc), false);
    assert.equal(/new\s+Function\s*\(/.test(reBatchFinalSrc), false);
  }

  // ---------------------------------------------------------------------------
  // 16. Live e-MBook Pending-AE Edit/Delete Helpers, Controllers & UI Badge Tests
  // ---------------------------------------------------------------------------
  {
    // A. Full 3-row parseMbookPendingAeHtml preserves pendingBySpecId contract + populates entriesBySpecId
    const fullPendingHtml = `
      <table id="pt-specifications">
        <tr class="pt-sp-top specSelect head235101941450">
          <td rowspan="3">58</td>
          <td>MGN:1_76_1</td>
          <td>90.16.1.6</td>
          <td>24-11-2026</td>
        </tr>
        <tr class="pt-sp-middle specSelect head235101941450">
          <td colspan="5" onclick="selectSpec('head235101941450'); callnewmeasurementright_pending('23510194145','234144','27001')">
            <p class="sp-content">Laying pipe line</p>
          </td>
        </tr>
        <tr>
          <td colspan="3"><b>Total</b></td>
          <td><b>90.00000</b></td>
          <td><b>metre</b></td>
        </tr>
        <!-- Duplicate entryHeadId should be skipped -->
        <tr class="pt-sp-top specSelect head235101941450">
          <td rowspan="3">58</td><td>MGN:1_76_1</td><td>90.16.1.6</td><td>24-11-2026</td>
        </tr>
        <tr class="pt-sp-middle specSelect head235101941450">
          <td colspan="5" onclick="callnewmeasurementright_pending('23510194145','234144','27001')"><p class="sp-content">Duplicate</p></td>
        </tr>
        <tr><td colspan="3"><b>Total</b></td><td><b>90.00000</b></td><td><b>metre</b></td></tr>
      </table>
    `;
    const parsedFullPend = reBatch.parseMbookPendingAeHtml(fullPendingHtml);
    assert.equal(parsedFullPend.ok, true);
    assert.deepEqual(parsedFullPend.pendingBySpecId.get('23510194145'), {
      pendingQty: 90,
      entryCount: 1,
    });
    const entries58 = parsedFullPend.entriesBySpecId.get('23510194145');
    assert.equal(entries58.length, 1);
    assert.deepEqual(entries58[0], {
      entryHeadId: '27001',
      activityId: '234144',
      specId: '23510194145',
      slNo: '58',
      mgn: '1_76_1',
      specCode: '90.16.1.6',
      entryDate: '24-11-2026',
      desc: 'Laying pipe line',
      qty: 90,
      unit: 'metre',
    });

    // B. parseMbookEntryDetailsHtml scopes strictly to #t6 Draft tab and ignores #t7 Accepted tab
    const detailsHtml = `
      <div id="t6">
        <div id="menuContent">
          <a onclick="edit_measurement('234144','23510194145','','')">Edit</a>
          <a onclick="delete_measurement_common('23510194145','234144')">Delete</a>
        </div>
        <table id="pt-specifications2">
          <tbody>
            <tr class="pt-sp-top">
              <td><input type="checkbox" id="coefficientvalDraft" name="coefficientval"></td>
              <td colspan="5">4</td><td colspan="2">Normal Measurement</td><td>Asset</td>
            </tr>
            <tr class="pt-sp-top">
              <td><input type="checkbox" id="mcheckbox" name="mcheckbox" value="9901" checked="checked"></td>
              <td>Main trench</td><td>2</td><td>15.000</td><td>1.500</td><td>2.000</td><td>-</td><td>90.000</td><td>cum</td>
            </tr>
            <tr class="pt-sp-top">
              <td><input type="checkbox" id="mcheckbox" name="mcheckbox" value="9902" checked="checked"></td>
              <td>Side trench</td><td>1</td><td>—</td><td>—</td><td>—</td><td>0.5</td><td>5.000</td><td>cum</td>
            </tr>
          </tbody>
        </table>
      </div>
      <div id="t7">
        <table id="pt-specifications2">
          <tbody>
            <tr><td><input type="checkbox" name="mcheckbox" value="8888"></td><td>Accepted row</td><td>1</td><td>1</td><td>1</td><td>1</td><td>-</td><td>1.000</td><td>cum</td></tr>
          </tbody>
        </table>
      </div>
    `;
    const parsedDetails = reBatch.parseMbookEntryDetailsHtml(detailsHtml);
    assert.equal(parsedDetails.ok, true);
    assert.equal(parsedDetails.canEdit, true);
    assert.equal(parsedDetails.canDelete, true);
    assert.equal(parsedDetails.rows.length, 2);
    assert.equal(parsedDetails.rows[0].measurementId, '9901');
    assert.equal(parsedDetails.rows[0].cf, '');
    assert.equal(parsedDetails.rows[1].measurementId, '9902');
    assert.equal(parsedDetails.rows[1].length, '');
    assert.equal(parsedDetails.rows[1].cf, '0.5');

    const noDraftDetails = reBatch.parseMbookEntryDetailsHtml('<div id="t7"><table></table></div>');
    assert.equal(noDraftDetails.ok, true);
    assert.equal(noDraftDetails.rows.length, 0);

    // C. parseMbookEditFormHtml & buildMbookUpdateParams (-1 -> na, 0-based items, no mcheckbox, plain numbers only)
    const editFormHtml = `
      <form id="addmeasurementtabsaveform" method="post">
        <select id="coefficient" name="coefficient">
          <option value="-1" selected="selected">Coefficient</option>
          <option value="na">NA</option>
        </select>
        <input type="hidden" id="span_Text_global" name="span_Text_global" value="SPAN_1">
        <input type="hidden" id="estheadspec_id" name="estheadspecid" value="23510194145">
        <table><tbody>
          <tr id="rec-0">
            <td><input type="checkbox" name="mcheckbox" value="0"></td>
            <td>
              <input type="hidden" name="eMbookMeasurementsPojoItems[0].dataId" value="5501">
              <input type="hidden" name="eMbookMeasurementsPojoItems[0].measurementId" value="9901">
              <input type="text" name="eMbookMeasurementsPojoItems[0].measureddescription" value="Main trench">
            </td>
            <td><input type="text" name="eMbookMeasurementsPojoItems[0].measuredno" value="2"></td>
            <td><input type="text" name="eMbookMeasurementsPojoItems[0].measuredlength" value="15.000"></td>
            <td><input type="text" name="eMbookMeasurementsPojoItems[0].measuredbreadth" value=""></td>
            <td><input type="text" name="eMbookMeasurementsPojoItems[0].measureddepth" value=""></td>
            <td>
              <input type="text" name="eMbookMeasurementsPojoItems[0].combobx_id" value="">
              <input type="text" name="eMbookMeasurementsPojoItems[0].combobx" value="">
            </td>
            <td><input type="text" name="eMbookMeasurementsPojoItems[0].measuredquantity" value="30.000"></td>
          </tr>
          <tr id="rec-1">
            <td><input type="checkbox" name="mcheckbox" value="1"></td>
            <td>
              <input type="hidden" name="eMbookMeasurementsPojoItems[1].dataId" value="5502">
              <input type="hidden" name="eMbookMeasurementsPojoItems[1].measurementId" value="9902">
              <input type="text" name="eMbookMeasurementsPojoItems[1].measureddescription" value="Side trench">
            </td>
            <td><input type="text" name="eMbookMeasurementsPojoItems[1].measuredno" value="1"></td>
            <td><input type="text" name="eMbookMeasurementsPojoItems[1].measuredlength" value="10"></td>
            <td><input type="text" name="eMbookMeasurementsPojoItems[1].measuredbreadth" value=""></td>
            <td><input type="text" name="eMbookMeasurementsPojoItems[1].measureddepth" value=""></td>
            <td>
              <input type="text" name="eMbookMeasurementsPojoItems[1].combobx_id" value="12">
              <input type="text" name="eMbookMeasurementsPojoItems[1].combobx" value="0.5">
            </td>
            <td><input type="text" name="eMbookMeasurementsPojoItems[1].measuredquantity" value="5.000"></td>
          </tr>
        </tbody></table>
        <button type="button" onclick="saveMeasurementsEmbook('27001')">Save</button>
      </form>
    `;
    const parsedEdit = reBatch.parseMbookEditFormHtml(editFormHtml, '');
    assert.equal(parsedEdit.ok, true);
    assert.equal(parsedEdit.entryHeadId, '27001');
    assert.equal(parsedEdit.spanTextGlobal, 'SPAN_1');
    assert.equal(parsedEdit.estheadspecid, '23510194145');
    assert.equal(parsedEdit.coefficient, 'na');
    assert.equal(parsedEdit.rows.length, 2);
    assert.equal(parsedEdit.rows[1].combobxId, '12');
    assert.equal(parsedEdit.rows[1].combobx, '0.5');

    const builtOk = reBatch.buildMbookUpdateParams(parsedEdit, [
      { desc: 'Updated main', no: '3', length: '10', breadth: '', depth: '' },
      { desc: 'Side trench', no: '2', length: '5', breadth: '', depth: '' },
    ]);
    assert.equal(builtOk.ok, true);
    assert.equal(Object.prototype.hasOwnProperty.call(builtOk.params, 'mcheckbox'), false);
    assert.equal(builtOk.params.coefficient, 'na');
    assert.equal(builtOk.params['eMbookMeasurementsPojoItems[0].measuredno'], '3.000');
    assert.equal(builtOk.params['eMbookMeasurementsPojoItems[0].measuredbreadth'], '');
    assert.equal(builtOk.params['eMbookMeasurementsPojoItems[0].measuredquantity'], '30.000');
    assert.equal(builtOk.params['eMbookMeasurementsPojoItems[1].measuredquantity'], '5.000');
    assert.equal(builtOk.totalQty, 35);

    const builtFormulaRejected = reBatch.buildMbookUpdateParams(parsedEdit, [
      { desc: 'Formula', no: '2*3', length: '10', breadth: '', depth: '' },
      { desc: 'Side', no: '1', length: '5', breadth: '', depth: '' },
    ]);
    assert.equal(builtFormulaRejected.ok, false);

    // D. parseMbookMutationResponse contracts
    assert.equal(reBatch.parseMbookMutationResponse(JSON.stringify({ status: 'A' }), 'save').sessionExpired, true);
    assert.equal(
      reBatch.parseMbookMutationResponse(JSON.stringify({ busstatus: 'F', message: 'Invalid data' }), 'save').ok,
      false
    );
    assert.equal(
      reBatch.parseMbookMutationResponse(JSON.stringify({ message: 'Please choose coefficient' }), 'save').ok,
      false
    );
    assert.equal(
      reBatch.parseMbookMutationResponse(JSON.stringify({ message: 'Updated Successfully' }), 'save').ok,
      true
    );
    assert.equal(
      reBatch.parseMbookMutationResponse(JSON.stringify({ busstatus: 'T', message: 'Deleted' }), 'delete').ok,
      true
    );
    assert.equal(
      reBatch.parseMbookMutationResponse(JSON.stringify({ busstatus: 'F', message: 'Cannot delete' }), 'delete').ok,
      false
    );

    // E. Controllers: saveMbookPendingEntry & deleteMbookPendingRows (ordering, cross-heading cache sync, mismatch abort + restore, session-expired skip, open-form guard)
    {
      const calls = [];
      const multiHeadingCache = {
        byHeadingKey: new Map([
          [
            '2685432619|231119132',
            {
              context: { reEstId: '2685432619', headId: '231119132', activityId: '234144' },
              mbookTotalsBySpecId: new Map([['23510194145', 152]]),
              mbookPendingBySpecId: new Map([['23510194145', { pendingQty: 90, entryCount: 1 }]]),
              mbookPendingEntriesBySpecId: new Map(),
            },
          ],
          [
            '2685432619|234569128',
            {
              context: { reEstId: '2685432619', headId: '234569128', activityId: '234144' },
              mbookTotalsBySpecId: new Map([['23510194145', 152]]),
              mbookPendingBySpecId: new Map([['23510194145', { pendingQty: 90, entryCount: 1 }]]),
              mbookPendingEntriesBySpecId: new Map(),
            },
          ],
        ]),
        pendingAeByActivityId: new Map(),
        pendingEntriesAeByActivityId: new Map(),
      };

      const updatedPendingHtml = `
        <table id="pt-specifications">
          <tr class="pt-sp-top"><td rowspan="3">58</td><td>MGN:1_76_1</td><td>90.16.1.6</td><td>24-11-2026</td></tr>
          <tr class="pt-sp-middle"><td colspan="5" onclick="callnewmeasurementright_pending('23510194145','234144','27001')"><p class="sp-content">Updated</p></td></tr>
          <tr><td colspan="3"><b>Total</b></td><td><b>35.00000</b></td><td><b>cum</b></td></tr>
        </table>
      `;

      const saveRes = await reBatch.saveMbookPendingEntry({
        specId: '23510194145',
        entry: { entryHeadId: '27001', activityId: '234144', qty: 90 },
        rows: [
          { desc: 'Updated main', no: '3', length: '10', breadth: '', depth: '' },
          { desc: 'Side trench', no: '2', length: '5', breadth: '', depth: '' },
        ],
        expectedMeasurementIds: ['9901', '9902'],
        ctx: { reEstId: '2685432619', headId: '231119132', headOrderNo: '1', selTab: 'AM', selItem: '23909194064', activityId: '234144' },
        cache: multiHeadingCache,
        postForm: async (ep, params) => {
          calls.push({ ep, params });
          if (ep === 'newrightmeasurement_pending.pro') {
            assert.equal(params.measuredqty, '');
            return detailsHtml;
          }
          if (ep === 'mbookmeasurementedit.pro') {
            if (!Object.prototype.hasOwnProperty.call(params, 'span_text')) {
              const err = new Error('HTTP_400');
              err.statusCode = 400;
              err.endpoint = ep;
              err.detail = "Required parameter 'span_text' is not present.";
              throw err;
            }
            assert.equal(params.span_text, '');
            return editFormHtml;
          }
          if (ep === 'updateMeasurementsEmbook.pro') return JSON.stringify({ message: 'Saved successfully' });
          if (ep === 'mbook_pending_ae.pro') return updatedPendingHtml;
          if (ep === 'revised_estimation.pro') return '<input id="estEditId" value="999">';
          if (ep === 'change_re_heading.pro') return '<div>ok</div>';
          if (ep === 'call_to_be_executed.pro') return '<div>tbe</div>';
          throw new Error('Unexpected endpoint ' + ep);
        },
      });
      assert.equal(saveRes.ok, true);
      assert.deepEqual(
        calls.map((c) => c.ep),
        [
          'newrightmeasurement_pending.pro',
          'mbookmeasurementedit.pro',
          'updateMeasurementsEmbook.pro',
          'mbook_pending_ae.pro',
          'revised_estimation.pro',
          'change_re_heading.pro',
          'call_to_be_executed.pro',
        ]
      );
      // Accepted was 152 - 90 = 62; after save pending = 35 -> total = 97 across BOTH headings
      assert.equal(multiHeadingCache.byHeadingKey.get('2685432619|231119132').mbookTotalsBySpecId.get('23510194145'), 97);
      assert.equal(multiHeadingCache.byHeadingKey.get('2685432619|234569128').mbookTotalsBySpecId.get('23510194145'), 97);

      // Pre-write mismatch aborts before delete_measurement_common.pro & still runs restoreReSession
      calls.length = 0;
      const staleDel = await reBatch.deleteMbookPendingRows({
        specId: '23510194145',
        entry: { entryHeadId: '27001', activityId: '234144', qty: 35 },
        measurementIds: ['9909'],
        ctx: { reEstId: '2685432619', headId: '231119132', headOrderNo: '1', activityId: '234144' },
        cache: multiHeadingCache,
        postForm: async (ep) => {
          calls.push(ep);
          if (ep === 'newrightmeasurement_pending.pro') return detailsHtml;
          if (ep === 'revised_estimation.pro') return '<div>re</div>';
          if (ep === 'change_re_heading.pro') return '<div>ok</div>';
          throw new Error('Must not call ' + ep);
        },
      });
      assert.equal(staleDel.ok, false);
      assert.equal(staleDel.stale, true);
      assert.deepEqual(calls, ['newrightmeasurement_pending.pro', 'revised_estimation.pro', 'change_re_heading.pro']);

      // SESSION_EXPIRED skips restoreReSession
      calls.length = 0;
      const sessExpRes = await reBatch.deleteMbookPendingRows({
        specId: '23510194145',
        entry: { entryHeadId: '27001', activityId: '234144', qty: 35 },
        measurementIds: ['9901'],
        ctx: { reEstId: '2685432619', headId: '231119132', activityId: '234144' },
        postForm: async (ep) => {
          calls.push(ep);
          if (ep === 'newrightmeasurement_pending.pro') return JSON.stringify({ status: 'A' });
          throw new Error('Should not restore after SESSION_EXPIRED: ' + ep);
        },
      });
      assert.equal(sessExpRes.ok, false);
      assert.equal(sessExpRes.sessionExpired, true);
      assert.deepEqual(calls, ['newrightmeasurement_pending.pro']);

      // Open measurement form guard makes 0 requests
      calls.length = 0;
      const blockedOpenForm = await reBatch.saveMbookPendingEntry({
        specId: '23510194145',
        entry: { entryHeadId: '27001', activityId: '234144' },
        rows: [],
        expectedMeasurementIds: ['9901'],
        ctx: { hasMeasurementFormOpen: true, activityId: '234144' },
        postForm: async (ep) => {
          calls.push(ep);
          return '';
        },
      });
      assert.equal(blockedOpenForm.ok, false);
      assert.equal(blockedOpenForm.formOpen, true);
      assert.equal(calls.length, 0);
    }

    // F. Clickable badge rendering in formatModalMbookCellHtml
    {
      const htmlWithPend = reBatch.formatModalMbookCellHtml(
        {
          hasMbookSource: true,
          mbookAcceptedQty: 62,
          mbookPendingQty: 89.4,
          mbookTotalQty: 151.4,
          mbookPendingCount: 2,
          hasPendingAe: true,
          hasUnsyncedMbook: false,
        },
        '23510194145'
      );
      assert.match(htmlWithPend, /<button[^>]+class="p3h-re-mb-pending p3h-re-mb-pending-btn"[^>]+data-specid="23510194145"/);

      const htmlNoPend = reBatch.formatModalMbookCellHtml(
        {
          hasMbookSource: true,
          mbookAcceptedQty: 62,
          mbookPendingQty: 0,
          mbookTotalQty: 62,
          mbookPendingCount: 0,
          hasPendingAe: false,
          hasUnsyncedMbook: false,
        },
        '23510194145'
      );
      assert.equal(/p3h-re-mb-pending-btn/.test(htmlNoPend), false);
    }

    // G. Regression tests for mbookmeasurementedit.pro span_text: '' + HTTP_400 ProblemDetail diagnostics + per-entry isolation
    {
      const loadCalls = [];
      const loadRes = await reBatch.loadMbookPendingEntries({
        specId: '23510194145',
        entries: [{ entryHeadId: '27001', activityId: '234144', qty: 90 }],
        ctx: { reEstId: '2685432619', headId: '231119132', headOrderNo: '1', activityId: '234144' },
        postForm: async (ep, params) => {
          loadCalls.push({ ep, params });
          if (ep === 'newrightmeasurement_pending.pro') {
            assert.equal(params.measuredqty, '');
            return detailsHtml;
          }
          if (ep === 'mbookmeasurementedit.pro') {
            assert.equal(params.span_text, '');
            return editFormHtml;
          }
          if (ep === 'revised_estimation.pro') return '<input id="estEditId" value="999">';
          if (ep === 'change_re_heading.pro') return '<div>ok</div>';
          throw new Error('Unexpected endpoint ' + ep);
        },
      });
      assert.equal(loadRes.ok, true);
      assert.equal(loadRes.entries.length, 1);
      assert.equal(loadRes.entries[0].loadError, '');
      assert.equal(loadRes.entries[0].editMeta.entryHeadId, '27001');
      assert.deepEqual(
        loadCalls.map((c) => c.ep),
        ['newrightmeasurement_pending.pro', 'mbookmeasurementedit.pro', 'revised_estimation.pro', 'change_re_heading.pro']
      );

      // Per-entry isolation when one entry throws HTTP_400 ProblemDetail
      let isoResSawFirst = false;
      const isoRes = await reBatch.loadMbookPendingEntries({
        specId: '23510194145',
        entries: [
          { entryHeadId: '27001', activityId: '234144', qty: 90 },
          { entryHeadId: '27002', activityId: '234144', qty: 35 },
        ],
        ctx: { reEstId: '2685432619', headId: '231119132', headOrderNo: '1', activityId: '234144' },
        postForm: async (ep, params) => {
          if (ep === 'newrightmeasurement_pending.pro') return detailsHtml;
          if (ep === 'mbookmeasurementedit.pro') {
            if (params.colList === '9901,9902' && !isoResSawFirst) {
              isoResSawFirst = true;
              const err = new Error('HTTP_400');
              err.statusCode = 400;
              err.endpoint = 'mbookmeasurementedit.pro';
              err.detail = 'Bad param';
              throw err;
            }
            return editFormHtml;
          }
          if (ep === 'revised_estimation.pro') return '<input id="estEditId" value="999">';
          if (ep === 'change_re_heading.pro') return '<div>ok</div>';
          throw new Error('Unexpected endpoint ' + ep);
        },
      });
      assert.equal(isoRes.ok, true);
      assert.equal(isoRes.entries.length, 2);
      assert.equal(isoRes.entries[0].loadError, 'HTTP_400 (mbookmeasurementedit.pro): Bad param');
      assert.equal(isoRes.entries[0].details.rows.length, 2);
      assert.equal(isoRes.entries[0].editMeta, null);
      assert.equal(isoRes.entries[1].loadError, '');
      assert.equal(isoRes.entries[1].editMeta.rows.length, 2);
    }

    // H. extractor.postForm attaches err.detail and err.endpoint on Spring Boot ProblemDetail HTTP 400
    {
      const origFetch2 = globalThis.fetch;
      const origGtoken2 = globalThis.GTOKEN;
      try {
        globalThis.GTOKEN = 'T_HTTP400';
        globalThis.fetch = async () => ({
          ok: false,
          status: 400,
          url: 'https://price3.kerala.gov.in/price3_pwd/mbookmeasurementedit.pro',
          headers: { get: () => null },
          text: async () =>
            JSON.stringify({
              type: 'about:blank',
              title: 'Bad Request',
              status: 400,
              detail: "Required parameter 'span_text' is not present.",
              instance: '/price3_pwd/mbookmeasurementedit.pro',
            }),
        });
        await assert.rejects(
          () => extractor.postForm('mbookmeasurementedit.pro', { colList: '9901' }, true),
          (err) =>
            err &&
            err.message === 'HTTP_400' &&
            err.statusCode === 400 &&
            err.endpoint === 'mbookmeasurementedit.pro' &&
            err.detail === "Required parameter 'span_text' is not present."
        );
      } finally {
        globalThis.fetch = origFetch2;
        globalThis.GTOKEN = origGtoken2;
      }
    }
  }

  // ---------------------------------------------------------------------------
  // 17. RE Helper Modal Upgrades (Split-Up Card, Demoted Delete, Heading Switcher, Sync Overlay)
  // ---------------------------------------------------------------------------
  {
    const fs = require('node:fs');
    const path = require('node:path');
    const { fileURLToPath } = require('node:url');
    const extDir = ctx.extDir;
    const reBatchSrc = fs.readFileSync(path.join(extDir, 're-batch.js'), 'utf8');
    const overlayCssSrc = fs.readFileSync(path.join(extDir, 'overlay.css'), 'utf8');

    // 17.A TBE Cell & Split-Up Card Contract
    {
      assert.equal(typeof reBatch.formatModalTbeCellHtml, 'function');
      const item = { headspecid: '23510194145' };
      const plainHtml = reBatch.formatModalTbeCellHtml(item, {
        reTbeQty: 12.5,
        isDoubledTbe: false,
        dprBalanceQty: 5,
      });
      const doubledHtml = reBatch.formatModalTbeCellHtml(item, {
        reTbeQty: 100,
        isDoubledTbe: true,
        dprBalanceQty: 0,
      });

      for (const html of [plainHtml, doubledHtml]) {
        const cellDoc = parseMiniHtml(html);
        assert.ok(cellDoc.querySelector('input.p3h-re-tbe-input'));
        assert.ok(cellDoc.querySelector('.p3h-re-row-bal-btn'));
        assert.ok(cellDoc.querySelector('.p3h-re-row-del-btn'));
        assert.equal(cellDoc.querySelector('.p3h-re-split-toggle'), null);
        assert.equal(cellDoc.querySelector('.p3h-re-split-caret'), null);
        assert.equal(cellDoc.querySelector('.p3h-re-split-count'), null);
        assert.equal(html.includes('p3h-re-split-toggle'), false);
        assert.equal(html.includes('p3h-re-split-caret'), false);
        assert.equal(html.includes('p3h-re-split-count'), false);
      }

      assert.equal(reBatchSrc.includes('p3h-re-split-row'), false);
      assert.equal(reBatchSrc.includes('p3h-re-split-toggle'), false);
      assert.ok(reBatchSrc.includes('p3h-re-split-backdrop'));
      assert.ok(reBatchSrc.includes('p3h-re-split-card'));
      assert.ok(reBatchSrc.includes('p3h-re-split-save-btn'));
      assert.ok(reBatchSrc.includes('p3h-re-split-cancel-btn'));
      assert.ok(reBatchSrc.includes('openSplitCard'));
      assert.ok(reBatchSrc.includes('closeSplitCard'));
    }

    // 17.B Demoted Delete Button Contract
    {
      const footerMatch = reBatchSrc.match(/<div class="p3h-re-footer-actions">[\s\S]*?<\/div>/);
      assert.ok(footerMatch, 'Expected .p3h-re-footer-actions markup in re-batch.js');
      const footerHtml = footerMatch[0];
      const footerDoc = parseMiniHtml(footerHtml);
      const delBtn = footerDoc.querySelector('#p3h-re-delete-btn');
      const cancelBtn = footerDoc.querySelector('#p3h-re-cancel-btn');
      assert.ok(delBtn, 'Expected #p3h-re-delete-btn in footer');
      assert.ok(cancelBtn, 'Expected #p3h-re-cancel-btn in footer');
      const delClasses = delBtn.className.split(/\s+/);
      assert.ok(delClasses.includes('p3h-btn-muted-danger'));
      assert.equal(delClasses.includes('p3h-btn-danger-solid'), false);
      assert.ok(
        footerHtml.indexOf('p3h-re-delete-btn') < footerHtml.indexOf('p3h-re-cancel-btn'),
        'Delete button must appear before Close/Cancel button in .p3h-re-footer-actions'
      );
      assert.ok(overlayCssSrc.includes('.p3h-btn-muted-danger'));
    }

    // 17.C In-Modal Heading Switcher & Background Pre-Sync Session Safety
    {
      assert.equal(typeof reBatch.extractReHeadingsList, 'function');
      const headingsDoc = parseMiniHtml(`
        <div class="pt-left-est">
          <div class="pt-number-scroll">
            <a onclick="re_change_heading(101)" class="active"><b class="num">1</b><span class="text">Earthwork</span></a>
            <a onclick="re_change_heading(102)"><b class="num">2</b><span class="text">Concrete</span></a>
          </div>
        </div>
      `);
      for (const a of headingsDoc.querySelectorAll('.pt-left-est .pt-number-scroll a')) {
        a.classList = {
          contains: (c) => (a.className || '').split(/\s+/).includes(c),
        };
      }
      const headings = reBatch.extractReHeadingsList(headingsDoc);
      assert.equal(headings.length, 2);
      assert.equal(headings[0].headId, '101');
      assert.equal(headings[0].orderNo, '1');
      assert.equal(headings[0].name, 'Earthwork');
      assert.equal(headings[0].isActive, true);
      assert.ok(typeof headings[0].label === 'string' && headings[0].label.includes('Earthwork'));
      assert.equal(headings[1].headId, '102');
      assert.equal(headings[1].orderNo, '2');
      assert.equal(headings[1].name, 'Concrete');
      assert.equal(headings[1].isActive, false);
      assert.ok(typeof headings[1].label === 'string' && headings[1].label.includes('Concrete'));

      const bgCalls = [];
      const bgDoc = parseMiniHtml(`
        <div>
          <input type="hidden" id="estEditId" value="23021474307">
          <div class="pt-left-est">
            <div class="pt-number-scroll">
              <a onclick="re_change_heading(101)" class="active"><b class="num">1</b><span class="text">Earthwork</span></a>
              <a onclick="re_change_heading(102)"><b class="num">2</b><span class="text">Concrete</span></a>
            </div>
          </div>
        </div>
      `);
      const activeCtx = {
        reEstId: '2685432619',
        headId: '101',
        headOrderNo: '1',
        selTab: 'AH',
        selItem: '',
        activityId: '234144',
      };
      const targetCtx = {
        reEstId: '2685432619',
        headId: '102',
        headOrderNo: '2',
        selTab: 'AH',
        selItem: '',
        activityId: '234144',
      };
      const bgRes = await reBatch.fetchReHeadingHelperData({
        doc: bgDoc,
        bridgeCtx: { curHeadId: '101', headOrderNo: '1', selTab: 'AH', selItem: '' },
        contextOverride: targetCtx,
        forceRefresh: true,
        restoreCtx: activeCtx,
        cache: {
          byHeadingKey: new Map(),
          pendingAeByActivityId: new Map(),
          pendingEntriesAeByActivityId: new Map(),
          dprTotalsByDprEstId: new Map(),
        },
        postForm: async (ep, params) => {
          bgCalls.push({ ep, params });
          if (ep === 're_deviation_statement.pro') return '<table id="pt-specifications"></table>';
          if (ep === 'embookAE_pending_head.pro') return '<table id="pt-specifications"></table>';
          if (ep === 'mbook_pending_ae.pro') return '<table id="pt-specifications"></table>';
          if (ep === 'revised_estimation.pro') return '<input type="hidden" id="estEditId" value="23021474307">';
          if (ep === 'change_re_heading.pro') return '<div>ok</div>';
          throw new Error('Unexpected endpoint: ' + ep);
        },
      });
      assert.equal(bgRes.ok, true);
      const restoreHeadingCalls = bgCalls.filter((c) => c.ep === 'change_re_heading.pro');
      assert.ok(restoreHeadingCalls.length >= 1);
      for (const c of restoreHeadingCalls) {
        assert.equal(c.params.estHeadid, '101');
      }

      assert.ok(reBatchSrc.includes('p3h-re-heading-select'));
      assert.ok(reBatchSrc.includes('p3h-re-head-prev'));
      assert.ok(reBatchSrc.includes('p3h-re-head-next'));
      assert.ok(reBatchSrc.includes('p3h-re-bg-sync-pill'));
    }

    // 17.D Prominent Sync Overlay Contract
    {
      assert.ok(reBatchSrc.includes('p3h-re-sync-overlay'));
      assert.ok(reBatchSrc.includes('p3h-re-sync-card'));
      assert.ok(reBatchSrc.includes('p3h-re-sync-title'));
      assert.ok(reBatchSrc.includes('p3h-re-sync-step'));
      assert.ok(reBatchSrc.includes('p3h-re-sync-bar-fill'));
      assert.ok(reBatchSrc.includes('p3h-re-pbar-indeterminate'));
      assert.ok(overlayCssSrc.includes('.p3h-re-sync-overlay'));
      assert.ok(overlayCssSrc.includes('.p3h-re-sync-spinner'));
      assert.ok(overlayCssSrc.includes('.p3h-re-pbar-indeterminate'));
    }
  }

  // ---------------------------------------------------------------------------
  // 18. RE Optimistic Patch, Prefetch Spec Snapshot, Abort Restore & Bridge AJAX
  // ---------------------------------------------------------------------------
  {
    const fs = require('node:fs');
    const path = require('node:path');
    const { fileURLToPath } = require('node:url');
    const vm = require('node:vm');
    const extDir = ctx.extDir;

    const makeFreshCache = () => ({
      byHeadingKey: new Map(),
      pendingAeByActivityId: new Map(),
      pendingEntriesAeByActivityId: new Map(),
      dprTotalsByDprEstId: new Map(),
    });

    // 18.A restoreReSession onlyEnterReMode & shouldSkipHeadingRestore abort
    {
      const make18ADoc = () =>
        parseMiniHtml(`
          <div>
            <input type="hidden" id="estEditId" value="11223344">
            <div class="pt-left-est">
              <div class="pt-number-scroll">
                <a onclick="re_change_heading('101')" class="active"><b class="num">1</b><span class="text">Heading 1</span></a>
              </div>
            </div>
            <div id="pt-slide-right">
              <ul id="tabs">
                <li class="pt-tab-right"><a id="updateMeasurementsMbook" onclick="updateREMbookMeasurements('2685432619')">Sync</a></li>
              </ul>
            </div>
          </div>
        `);

      // 1) Pre-fetch abort: 0 POSTs
      {
        const calls = [];
        const res = await reBatch.fetchReHeadingHelperData({
          doc: make18ADoc(),
          bridgeCtx: { curHeadId: '101', headOrderNo: '1', selTab: 'AM', selItem: '999' },
          shouldAbort: () => true,
          shouldSkipHeadingRestore: () => true,
          cache: makeFreshCache(),
          postForm: async (ep, params) => {
            calls.push({ ep, params });
            return '<div>ok</div>';
          },
        });
        assert.equal(res.ok, false);
        assert.equal(res.aborted, true);
        assert.equal(calls.length, 0);
      }

      // 2) Mid-fetch abort after revised_estimation_basic_details.pro with shouldSkipHeadingRestore: true & restoreCtx.reEstId
      {
        const doc2 = make18ADoc();
        const calls = [];
        let abortNow = false;
        const res = await reBatch.fetchReHeadingHelperData({
          doc: doc2,
          bridgeCtx: { curHeadId: '101', headOrderNo: '1', selTab: 'AM', selItem: '999' },
          restoreCtx: { reEstId: '2685432619', headId: '101', headOrderNo: '1', selTab: 'AM', selItem: '999' },
          shouldAbort: () => abortNow,
          shouldSkipHeadingRestore: () => true,
          cache: makeFreshCache(),
          postForm: async (ep, params) => {
            calls.push({ ep, params });
            if (ep === 'revised_estimation_basic_details.pro') {
              abortNow = true;
              return '<div>[ PWD/BLDG/EST/93382/2021_17_1_1 ]</div>';
            }
            if (ep === 'revised_estimation.pro') return '<input type="hidden" id="estEditId" value="99887766">';
            if (ep === 're_deviation_statement.pro') return '<table id="pt-specifications"></table>';
            if (ep === 'embookAE_pending_head.pro') return '<table id="pt-specifications"></table>';
            if (ep === 'mbook_pending_ae.pro') return '<table id="pt-specifications"></table>';
            return '<div>ok</div>';
          },
        });
        assert.equal(res.ok, false);
        assert.equal(res.aborted, true);
        assert.deepEqual(
          calls.map((c) => c.ep),
          ['revised_estimation_basic_details.pro', 'revised_estimation.pro']
        );
        assert.equal(doc2.getElementById('estEditId').value, '99887766');
      }

      // 3) Mid-fetch abort with restoreCtx.reEstId === '' and shouldSkipHeadingRestore: true -> 0 restore POSTs
      {
        const doc3 = make18ADoc();
        const calls = [];
        let abortNow = false;
        const res = await reBatch.fetchReHeadingHelperData({
          doc: doc3,
          bridgeCtx: { curHeadId: '101', headOrderNo: '1', selTab: 'AH', selItem: '' },
          restoreCtx: { reEstId: '', headId: '101', selTab: 'AH', selItem: '' },
          shouldAbort: () => abortNow,
          shouldSkipHeadingRestore: () => true,
          cache: makeFreshCache(),
          postForm: async (ep, params) => {
            calls.push({ ep, params });
            if (ep === 'revised_estimation_basic_details.pro') {
              abortNow = true;
              return '<div>[ PWD/BLDG/EST/93382/2021_17_1_1 ]</div>';
            }
            if (ep === 'revised_estimation.pro') return '<input type="hidden" id="estEditId" value="99887766">';
            if (ep === 're_deviation_statement.pro') return '<table id="pt-specifications"></table>';
            if (ep === 'embookAE_pending_head.pro') return '<table id="pt-specifications"></table>';
            if (ep === 'mbook_pending_ae.pro') return '<table id="pt-specifications"></table>';
            return '<div>ok</div>';
          },
        });
        assert.equal(res.ok, false);
        assert.equal(res.aborted, true);
        assert.deepEqual(
          calls.map((c) => c.ep),
          ['revised_estimation_basic_details.pro']
        );
      }

      // 4) Mid-fetch abort WITHOUT shouldSkipHeadingRestore -> full restore sequence runs
      {
        const doc4 = make18ADoc();
        const calls = [];
        let abortNow = false;
        const res = await reBatch.fetchReHeadingHelperData({
          doc: doc4,
          bridgeCtx: { curHeadId: '101', headOrderNo: '1', selTab: 'AM', selItem: '999' },
          restoreCtx: { reEstId: '2685432619', headId: '101', headOrderNo: '1', selTab: 'AM', selItem: '999' },
          shouldAbort: () => abortNow,
          cache: makeFreshCache(),
          postForm: async (ep, params) => {
            calls.push({ ep, params });
            if (ep === 'revised_estimation_basic_details.pro') {
              abortNow = true;
              return '<div>[ PWD/BLDG/EST/93382/2021_17_1_1 ]</div>';
            }
            if (ep === 'revised_estimation.pro') return '<input type="hidden" id="estEditId" value="99887766">';
            if (ep === 're_deviation_statement.pro') return '<table id="pt-specifications"></table>';
            if (ep === 'embookAE_pending_head.pro') return '<table id="pt-specifications"></table>';
            if (ep === 'mbook_pending_ae.pro') return '<table id="pt-specifications"></table>';
            return '<div>ok</div>';
          },
        });
        assert.equal(res.ok, false);
        assert.equal(res.aborted, true);
        assert.deepEqual(
          calls.map((c) => c.ep),
          [
            'revised_estimation_basic_details.pro',
            'revised_estimation.pro',
            'change_re_heading.pro',
            'call_to_be_executed.pro',
          ]
        );
      }

      // 5) Direct restoreReSession with { onlyEnterReMode: true }
      {
        const doc5a = make18ADoc();
        const calls5a = [];
        await reBatch.restoreReSession(
          { reEstId: '2685432619', headId: '101', headOrderNo: '1', selTab: 'AM', selItem: '999' },
          async (ep, params) => {
            calls5a.push({ ep, params });
            return '<input type="hidden" id="estEditId" value="55667788">';
          },
          doc5a,
          null,
          { onlyEnterReMode: true }
        );
        assert.deepEqual(
          calls5a.map((c) => c.ep),
          ['revised_estimation.pro']
        );
        assert.equal(doc5a.getElementById('estEditId').value, '55667788');

        const doc5b = make18ADoc();
        const calls5b = [];
        await reBatch.restoreReSession(
          { reEstId: '', headId: '101', headOrderNo: '1', selTab: 'AM', selItem: '999' },
          async (ep, params) => {
            calls5b.push({ ep, params });
            return '<div>ok</div>';
          },
          doc5b,
          null,
          { onlyEnterReMode: true }
        );
        assert.equal(calls5b.length, 0);
      }
    }

    // 18.B fetchReHeadingHelperData prefetchSpecHtml: true
    {
      const make18BDoc = () =>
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
                  <a onclick="re_change_heading('234569128')">
                    <input type="hidden" id="headorderNo234569128" value="2">
                    <b class="num">2</b><span class="text">Fire protection</span>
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

      const detachedSpecHtml = `
        <div>
          <table id="pt-specifications">
            <tbody>
              <tr id="td-23510194145" class="pt-sp-top specSelect specSelect23510194145">
                <td class="text-center" onclick="re_to_be_executed(23510194145);">1</td>
                <td colspan="2" onclick="re_to_be_executed(23510194145);"><span class="sp-version">90.16.1.6</span></td>
                <td></td>
              </tr>
              <tr class="pt-sp-middle specSelect specSelect23510194145">
                <td rowspan="2"></td>
                <td colspan="3"><p class="sp-content">Fire alarm cable</p><div class="pt-wz"></div></td>
              </tr>
              <tr class="pt-sp-bottom specSelect specSelect23510194145">
                <td><span>10.0</span> <span>metre</span></td>
                <td><span>@ 100.00</span></td>
                <td><span class="amount-single">₹1000.00</span></td>
              </tr>
            </tbody>
          </table>
          <table id="pt-specifications2">
            <tbody>
              <tr class="pt-sp-top" id="tr-231119132">
                <td>1</td><td>Electrification</td>
                <td>₹500.00<input type="hidden" id="headtotal1" name="headtotal" class="headtotal" value="500.00"></td>
                <td>₹500.00</td>
              </tr>
              <tr class="pt-sp-top" id="tr-234569128">
                <td>2</td><td>Fire protection</td>
                <td>₹1000.00<input type="hidden" id="headtotal2" name="headtotal" class="headtotal" value="1000.00"></td>
                <td>₹1500.00</td>
              </tr>
            </tbody>
          </table>
        </div>
      `;

      // 1) prefetchSpecHtml: true with valid detached HTML
      {
        const calls = [];
        const cache = makeFreshCache();
        const res = await reBatch.fetchReHeadingHelperData({
          doc: make18BDoc(),
          bridgeCtx: { curHeadId: '231119132', headOrderNo: '1', selTab: 'AH', selItem: '' },
          contextOverride: { headId: '234569128', headOrderNo: '2', headingName: 'Fire protection' },
          restoreCtx: { reEstId: '2685432619', headId: '231119132', headOrderNo: '1', selTab: 'AH', selItem: '' },
          prefetchSpecHtml: true,
          forceRefresh: true,
          cache,
          postForm: async (ep, params) => {
            calls.push({ ep, params });
            if (ep === 'change_re_heading.pro') {
              return params.estHeadid === '234569128' ? detachedSpecHtml : '<div>ok</div>';
            }
            if (ep === 're_deviation_statement.pro') return '<table id="pt-specifications"></table>';
            if (ep === 'showApprovedHeadSpecs.pro' || ep === 'approvedEstimationView.pro') {
              return '<table id="pt-specifications"></table>';
            }
            if (ep === 'showApprovedHeadingList.pro') {
              return '<table id="pt-specifications2"><tr class="pt-sp-top"><td>1</td><td>E</td><td>500.00</td><td>500.00</td></tr></table>';
            }
            if (ep === 'embookAE_pending_head.pro') return '<table id="pt-specifications"></table>';
            if (ep === 'mbook_pending_ae.pro') return '<table id="pt-specifications"></table>';
            if (ep === 'revised_estimation.pro') return '<input type="hidden" id="estEditId" value="23021474307">';
            throw new Error('Unexpected endpoint: ' + ep);
          },
        });
        assert.equal(calls[0].ep, 'change_re_heading.pro');
        assert.equal(res.ok, true);
        assert.ok(res.bundle && res.bundle.specSnapshot);
        assert.equal(res.bundle.specSnapshot.headId, '234569128');
        assert.equal(res.bundle.specSnapshot.headingName, 'Fire protection');
        assert.ok(res.bundle.specSnapshot.items.length >= 1);
        assert.equal(res.bundle.specSnapshot.pageTotals && res.bundle.specSnapshot.pageTotals.ok, true);
        assert.equal(typeof reBatch.getCachedHeadingSpecSnapshot, 'function');
        const cachedSnap = reBatch.getCachedHeadingSpecSnapshot('2685432619', '234569128', cache);
        assert.deepEqual(cachedSnap, res.bundle.specSnapshot);
      }

      // 2) prefetchSpecHtml: true with empty/non-table HTML -> specSnapshot === null, cache still populated
      {
        const cache2 = makeFreshCache();
        const res2 = await reBatch.fetchReHeadingHelperData({
          doc: make18BDoc(),
          bridgeCtx: { curHeadId: '231119132', headOrderNo: '1', selTab: 'AH', selItem: '' },
          contextOverride: { headId: '234569128', headOrderNo: '2', headingName: 'Fire protection' },
          restoreCtx: { reEstId: '2685432619', headId: '231119132', headOrderNo: '1', selTab: 'AH', selItem: '' },
          prefetchSpecHtml: true,
          forceRefresh: true,
          cache: cache2,
          postForm: async (ep) => {
            if (ep === 'change_re_heading.pro') return '<div>no table</div>';
            if (ep === 're_deviation_statement.pro') return '<table id="pt-specifications"></table>';
            if (ep === 'showApprovedHeadSpecs.pro' || ep === 'approvedEstimationView.pro') {
              return '<table id="pt-specifications"></table>';
            }
            if (ep === 'showApprovedHeadingList.pro') {
              return '<table id="pt-specifications2"><tr class="pt-sp-top"><td>1</td><td>E</td><td>500.00</td><td>500.00</td></tr></table>';
            }
            if (ep === 'embookAE_pending_head.pro') return '<table id="pt-specifications"></table>';
            if (ep === 'mbook_pending_ae.pro') return '<table id="pt-specifications"></table>';
            if (ep === 'revised_estimation.pro') return '<input type="hidden" id="estEditId" value="23021474307">';
            throw new Error('Unexpected endpoint: ' + ep);
          },
        });
        assert.equal(res2.ok, true);
        assert.equal(res2.bundle.specSnapshot, null);
        assert.equal(cache2.byHeadingKey.has('2685432619|234569128'), true);
      }

      // 3) Without prefetchSpecHtml -> change_re_heading.pro is NOT called at index 0 (only in restore at the end)
      {
        const calls3 = [];
        const res3 = await reBatch.fetchReHeadingHelperData({
          doc: make18BDoc(),
          bridgeCtx: { curHeadId: '231119132', headOrderNo: '1', selTab: 'AH', selItem: '' },
          contextOverride: { headId: '234569128', headOrderNo: '2', headingName: 'Fire protection' },
          restoreCtx: { reEstId: '2685432619', headId: '231119132', headOrderNo: '1', selTab: 'AH', selItem: '' },
          forceRefresh: true,
          cache: makeFreshCache(),
          postForm: async (ep, params) => {
            calls3.push({ ep, params });
            if (ep === 'change_re_heading.pro') return detachedSpecHtml;
            if (ep === 're_deviation_statement.pro') return '<table id="pt-specifications"></table>';
            if (ep === 'showApprovedHeadSpecs.pro' || ep === 'approvedEstimationView.pro') {
              return '<table id="pt-specifications"></table>';
            }
            if (ep === 'showApprovedHeadingList.pro') {
              return '<table id="pt-specifications2"><tr class="pt-sp-top"><td>1</td><td>E</td><td>500.00</td><td>500.00</td></tr></table>';
            }
            if (ep === 'embookAE_pending_head.pro') return '<table id="pt-specifications"></table>';
            if (ep === 'mbook_pending_ae.pro') return '<table id="pt-specifications"></table>';
            if (ep === 'revised_estimation.pro') return '<input type="hidden" id="estEditId" value="23021474307">';
            throw new Error('Unexpected endpoint: ' + ep);
          },
        });
        assert.equal(res3.ok, true);
        assert.notEqual(calls3[0].ep, 'change_re_heading.pro');
        assert.equal(calls3[calls3.length - 1].ep, 'change_re_heading.pro');
      }
    }

    // 18.C applyOptimisticRePagePatch round-trip & safety guards
    {
      assert.equal(typeof reBatch.applyOptimisticRePagePatch, 'function');
      const patchDoc = parseMiniHtml(`
        <div>
          <div class="pt-left-est">
            <div class="pt-number-scroll">
              <a onclick="re_change_heading('231119132')" class="active">
                <input type="hidden" id="headorderNo231119132" value="1">
                <b class="num">1</b><span class="text">Electrification</span>
              </a>
            </div>
          </div>
          <div id="specView">
            <table id="pt-specifications">
              <tbody>
                <tr id="td-1001" class="pt-sp-top specSelect specSelect1001">
                  <td class="text-center" onclick="re_to_be_executed(1001);">1</td>
                  <td colspan="2" onclick="re_to_be_executed(1001);"><span class="sp-version">1.1</span></td>
                  <td></td>
                </tr>
                <tr class="pt-sp-middle specSelect specSelect1001">
                  <td rowspan="2"></td>
                  <td colspan="3"><p class="sp-content">Item 1001</p><div class="pt-wz"></div></td>
                </tr>
                <tr class="pt-sp-bottom specSelect specSelect1001">
                  <td><span>5.0</span> <span>nos</span></td>
                  <td><span>@ 100.00</span></td>
                  <td><span class="amount-single">₹500.00</span></td>
                </tr>

                <tr id="td-1002" class="pt-sp-top specSelect specSelect1002">
                  <td class="text-center" onclick="re_to_be_executed(1002);">2</td>
                  <td colspan="2" onclick="re_to_be_executed(1002);"><span class="sp-version">1.2</span></td>
                  <td></td>
                </tr>
                <tr class="pt-sp-middle specSelect specSelect1002">
                  <td rowspan="2"></td>
                  <td colspan="3"><p class="sp-content">Item 1002</p><div class="pt-wz"></div></td>
                </tr>
                <tr class="pt-sp-bottom specSelect specSelect1002">
                  <td><span>3.0</span> <span>nos</span></td>
                  <td><span>@ 200.00</span></td>
                  <td><span class="amount-single">₹600.00</span></td>
                </tr>

                <tr id="td-1003" class="pt-sp-top specSelect specSelect1003">
                  <td class="text-center" onclick="re_to_be_executed(1003);">3</td>
                  <td colspan="2" onclick="re_to_be_executed(1003);"><span class="sp-version">1.3</span></td>
                  <td></td>
                </tr>
                <tr class="pt-sp-middle specSelect specSelect1003">
                  <td rowspan="2"></td>
                  <td colspan="3"><p class="sp-content">Item 1003</p><div class="pt-wz"></div></td>
                </tr>
                <tr class="pt-sp-bottom specSelect specSelect1003">
                  <td><span>0.0</span> <span>nos</span></td>
                  <td><span>@ 50.00</span></td>
                  <td><span class="amount-single">₹0.00</span></td>
                </tr>

                <tr id="td-1004" class="pt-sp-top specSelect specSelect1004 bg-fix">
                  <td class="text-center" onclick="re_to_be_executed(1004);">4</td>
                  <td colspan="2" onclick="re_to_be_executed(1004);"><span class="sp-version">1.4</span></td>
                  <td></td>
                </tr>
                <tr class="pt-sp-middle bg-fix specSelect specSelect1004">
                  <td rowspan="3"></td>
                  <td colspan="3"><p class="sp-content">Item 1004 bg-fix</p><div class="pt-wz"></div></td>
                </tr>
                <tr class="pt-sp-bottom bg-fix specSelect specSelect1004">
                  <td><span>4.0</span> <span>nos</span></td>
                  <td><span>@ 100.00</span></td>
                  <td><span class="amount-single">₹400.00</span></td>
                </tr>
                <tr class="pt-sp-bottom bg-fix specSelect specSelect1004">
                  <td><span>1.0</span> <span>nos</span></td>
                  <td><span>@ 50.00</span></td>
                  <td><span class="amount-single">₹50.00</span></td>
                </tr>
              </tbody>
            </table>
          </div>
          <table id="pt-specifications2">
            <tbody>
              <tr class="pt-sp-top" id="tr-231119132">
                <td>1</td>
                <td>Electrification</td>
                <td>₹1500.00<input type="hidden" id="headtotal1" name="headtotal" class="headtotal" value="1500.00"></td>
                <td>₹1500.00</td>
              </tr>
              <tr class="pt-sp-top" id="tr-234569128">
                <td>2</td>
                <td>Fire protection</td>
                <td>₹500.00<input type="hidden" id="headtotal2" name="headtotal" class="headtotal" value="500.00"></td>
                <td>₹2000.00</td>
              </tr>
              <tr class="pt-sp-top" id="tr-0">
                <td>L</td>
                <td>Lumpsum</td>
                <td>₹100.00<input type="hidden" id="headtotal3" name="headtotal" class="headtotal" value="100.00"></td>
                <td>₹2100.00</td>
              </tr>
              <tr class="pt-sp-top" id="tr-0">
                <td>C</td>
                <td>Additional Charges</td>
                <td>₹210.00<input type="hidden" id="headtotal4" name="headtotal" class="headtotal" value="210.00"></td>
                <td>₹2310.00</td>
              </tr>
            </tbody>
          </table>
        </div>
      `);

      const patchBundle = {
        fetchedAt: Date.now(),
        hasDevSource: true,
        hasMbookSource: true,
        devBySpecId: new Map([
          ['1001', { dprQty: 10, origAmount: 1000, reExecutedQty: 2, reTbeQty: 6.5, reTotalQty: 8.5 }],
          ['1002', { dprQty: 5, origAmount: 1000, reExecutedQty: 0, reTbeQty: 0, reTotalQty: 0 }],
          ['1003', { dprQty: 4, origAmount: 200, reExecutedQty: 0, reTbeQty: 2.0, reTotalQty: 2.0 }],
          ['1004', { dprQty: 4, origAmount: 400, reExecutedQty: 4, reTbeQty: 0, reTotalQty: 4.0 }],
        ]),
        devBySlAndCode: new Map(),
        dprQtyBySpecId: new Map(),
        mbookTotalsBySpecId: new Map([
          ['1001', 2],
          ['1002', 0],
          ['1003', 0],
          ['1004', 4],
        ]),
        mbookPendingBySpecId: new Map(),
      };

      const updatedItems = [
        { headspecid: '1001', qty: 8.5, amount: 850.0 },
        { headspecid: '1002', qty: 0, amount: 0 },
        { headspecid: '1003', qty: 2.0, amount: 100.0 },
        { headspecid: '1004', qty: 9.0, amount: 900.0 },
      ];

      const patchRes = reBatch.applyOptimisticRePagePatch(patchDoc, {
        headId: '231119132',
        items: updatedItems,
        bundle: patchBundle,
      });
      assert.equal(patchRes.patched, true);

      const afterSpec = reBatch.extractReSpecItems(patchDoc);
      const byId = new Map(afterSpec.items.map((it) => [it.headspecid, it]));
      assert.equal(byId.get('1001').qty, 8.5);
      assert.equal(byId.get('1001').amount, 850);
      assert.equal(byId.get('1002').qty, 0);
      assert.equal(byId.get('1002').amount, 0);
      assert.equal(byId.get('1003').qty, 2);
      assert.equal(byId.get('1003').amount, 100);
      assert.equal(byId.get('1004').qty, 4);
      assert.equal(byId.get('1004').amount, 400);

      const bgFixBottomRows = patchDoc.querySelectorAll('#pt-specifications tr.pt-sp-bottom.specSelect1004');
      assert.equal(bgFixBottomRows.length, 2);
      assert.ok(bgFixBottomRows[0].textContent.includes('4.0'));
      assert.ok(bgFixBottomRows[0].textContent.includes('400.00'));

      const afterTotals = reBatch.extractRePageTotalsFromDoc(patchDoc, '231119132');
      assert.equal(afterTotals.ok, true);
      assert.ok(Math.abs(afterTotals.specsReTotal - 1850) < 0.01);
      assert.ok(Math.abs(afterTotals.extraChargesReAmt - 310) < 0.01);
      assert.ok(Math.abs(afterTotals.grandReTotal - 2160) < 0.01);

      const trHead1 = patchDoc.getElementById('tr-231119132');
      const trHead2 = patchDoc.getElementById('tr-234569128');
      const trZeroRows = patchDoc.querySelectorAll('#pt-specifications2 tr#tr-0');
      const trL = trZeroRows[0];
      const trC = trZeroRows[1];
      assert.equal(patchDoc.getElementById('headtotal1').value, '1350.00');
      assert.ok(trHead1.querySelectorAll('td')[3].textContent.includes('1350.00'));
      assert.ok(trHead2.querySelectorAll('td')[3].textContent.includes('1850.00'));
      assert.ok(trL.querySelectorAll('td')[3].textContent.includes('1950.00'));
      assert.equal(patchDoc.getElementById('headtotal4').value, '210.00');
      assert.ok(trC.querySelectorAll('td')[3].textContent.includes('2310.00'));

      assert.ok(patchDoc.querySelectorAll('#pt-specifications .p3h-re-item-helper').length >= 3);

      // Cross-heading mismatch guard
      const mismatchRes = reBatch.applyOptimisticRePagePatch(patchDoc, {
        headId: '999999999',
        items: updatedItems,
        bundle: patchBundle,
      });
      assert.equal(mismatchRes.patched, false);
      assert.equal(mismatchRes.reason, 'head_mismatch');
      assert.equal(patchDoc.getElementById('headtotal1').value, '1350.00');
      assert.ok(trHead2.querySelectorAll('td')[3].textContent.includes('1850.00'));
    }

    // 18.D page-bridge.js VM tests for re:switchHeading chained AJAX & re:refreshAfterDelete p3h:re:refreshed
    {
      const bridgeListeners = {};
      const dispatchedEvents = [];
      const docEventListeners = new Map();
      const asyncWaiters = new Map();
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
        querySelector: (sel) => (sel === '#pt-specifications2' ? spec2El : null),
        querySelectorAll: () => [],
        getElementById: (id) =>
          id === 'headorderNo2535244712' || id === 'headorderNo2535244999' ? { id } : null,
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
          CURHEADID: '2535244712',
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
        const reqId = `s18_${++seq}`;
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

      const callBridgeSync = (action, payload) => {
        const reqId = `s18_sync_${++seq}`;
        bridgeListeners['p3h:bridge:req']({
          detail: JSON.stringify({ id: reqId, action, payload }),
        });
        const ev = dispatchedEvents.filter((e) => e.type === 'p3h:bridge:res').pop();
        assert.ok(ev);
        return JSON.parse(ev.detail).result;
      };

      // 1) Single-AJAX re:switchHeading resolves <100ms after ajaxStop
      {
        let ajaxStopAt = 0;
        sandbox.window.CURHEADID = '2535244712';
        sandbox.window.re_change_heading = (hid) => {
          jqFn.active = 1;
          setTimeout(() => {
            sandbox.window.CURHEADID = String(hid);
            jqFn.active = 0;
            ajaxStopAt = Date.now();
            fireAjaxStop();
          }, 10);
        };
        const res = await callBridgeAsync('re:switchHeading', { headId: '2535244999' });
        const elapsedAfterStop = Date.now() - ajaxStopAt;
        assert.equal(res.ok, true);
        assert.equal(res.result.curHeadId, '2535244999');
        assert.ok(elapsedAfterStop < 100, `Expected <100ms after ajaxStop, got ${elapsedAfterStop}ms`);
      }

      // 2) Chained 2-step AJAX re:switchHeading waits for ajax2 before resolving
      {
        spec2El.updatedFlag = false;
        sandbox.window.CURHEADID = '2535244712';
        sandbox.window.re_change_heading = (hid) => {
          jqFn.active = 1;
          setTimeout(() => {
            sandbox.window.CURHEADID = String(hid);
            jqFn.active = 0;
            fireAjaxStop();
            setTimeout(() => {
              jqFn.active = 1;
              setTimeout(() => {
                spec2El.updatedFlag = true;
                jqFn.active = 0;
                fireAjaxStop();
              }, 20);
            }, 10);
          }, 45);
        };
        const res = await callBridgeAsync('re:switchHeading', { headId: '2535244999' });
        assert.equal(res.ok, true);
        assert.equal(spec2El.updatedFlag, true, 're:switchHeading resolved before chained ajax2 finished');
      }

      // 3) re:refreshAfterDelete dispatches p3h:re:refreshed on ajaxStop, and handles rapid back-to-back calls
      {
        dispatchedEvents.length = 0;
        sandbox.window.re_change_heading = () => {
          jqFn.active = 1;
        };
        const r1 = callBridgeSync('re:refreshAfterDelete', { headId: '2535244712', lastHeadSpecId: '26523254105' });
        assert.equal(r1.refreshed, true);
        await new Promise((r) => setTimeout(r, 10));
        jqFn.active = 0;
        fireAjaxStop();
        await new Promise((r) => setTimeout(r, 25));

        const refreshedEv1 = dispatchedEvents.find((e) => e.type === 'p3h:re:refreshed');
        assert.ok(refreshedEv1, 'Expected p3h:re:refreshed event on ajaxStop');
        assert.equal(JSON.parse(refreshedEv1.detail).headId, '2535244712');

        // Rapid back-to-back calls within 5ms
        dispatchedEvents.length = 0;
        jqFn.active = 1;
        callBridgeSync('re:refreshAfterDelete', { headId: '2535244712', lastHeadSpecId: '1' });
        await new Promise((r) => setTimeout(r, 5));
        callBridgeSync('re:refreshAfterDelete', { headId: '2535244712', lastHeadSpecId: '2' });
        await new Promise((r) => setTimeout(r, 15));
        jqFn.active = 0;
        fireAjaxStop();
        await new Promise((r) => setTimeout(r, 25));

        const refreshedEv2 = dispatchedEvents.filter((e) => e.type === 'p3h:re:refreshed');
        assert.ok(refreshedEv2.length >= 1, 'Expected p3h:re:refreshed for second rapid call');
        assert.equal(JSON.parse(refreshedEv2[refreshedEv2.length - 1].detail).headId, '2535244712');
      }
    }
  }

  // ---------------------------------------------------------------------------
  // 19. RE Row Checkbox-Only Selection & CSS Cursor Regression Tests
  // ---------------------------------------------------------------------------
  {
    const fs = require('node:fs');
    const path = require('node:path');
    const { fileURLToPath } = require('node:url');
    const vm = require('node:vm');
    const extDir = ctx.extDir;

    const reBatchSrc = fs.readFileSync(path.join(extDir, 're-batch.js'), 'utf8');
    const openModalIdx = reBatchSrc.indexOf('function openReBatchModal(');
    assert.ok(openModalIdx !== -1, 'Expected openReBatchModal in re-batch.js');

    const listenerMarker = "tbody.addEventListener('click',";
    const listenerCallIdx = reBatchSrc.indexOf(listenerMarker, openModalIdx);
    assert.ok(listenerCallIdx !== -1, 'Expected tbody.addEventListener(\'click\', ...) in openReBatchModal');

    let pos = listenerCallIdx + listenerMarker.length;
    while (pos < reBatchSrc.length && /\s/.test(reBatchSrc[pos])) pos++;
    const fnStart = pos;
    const openBraceIdx = reBatchSrc.indexOf('{', fnStart);
    assert.ok(openBraceIdx !== -1, 'Expected opening brace for tbody click listener');

    let depth = 0;
    let inSingle = false;
    let inDouble = false;
    let inTemplate = false;
    let inLineComment = false;
    let inBlockComment = false;
    let escaped = false;
    let fnEnd = -1;

    for (let i = openBraceIdx; i < reBatchSrc.length; i++) {
      const ch = reBatchSrc[i];
      const next = reBatchSrc[i + 1];

      if (inLineComment) {
        if (ch === '\n') inLineComment = false;
        continue;
      }
      if (inBlockComment) {
        if (ch === '*' && next === '/') {
          inBlockComment = false;
          i++;
        }
        continue;
      }
      if (inSingle) {
        if (escaped) {
          escaped = false;
        } else if (ch === '\\') {
          escaped = true;
        } else if (ch === "'") {
          inSingle = false;
        }
        continue;
      }
      if (inDouble) {
        if (escaped) {
          escaped = false;
        } else if (ch === '\\') {
          escaped = true;
        } else if (ch === '"') {
          inDouble = false;
        }
        continue;
      }
      if (inTemplate) {
        if (escaped) {
          escaped = false;
        } else if (ch === '\\') {
          escaped = true;
        } else if (ch === '`') {
          inTemplate = false;
        } else if (ch === '$' && next === '{') {
          depth++;
          i++;
        } else if (ch === '}') {
          depth--;
        }
        continue;
      }

      if (ch === '/' && next === '/') {
        inLineComment = true;
        i++;
        continue;
      }
      if (ch === '/' && next === '*') {
        inBlockComment = true;
        i++;
        continue;
      }
      if (ch === "'") {
        inSingle = true;
        continue;
      }
      if (ch === '"') {
        inDouble = true;
        continue;
      }
      if (ch === '`') {
        inTemplate = true;
        continue;
      }
      if (ch === '{') {
        depth++;
      } else if (ch === '}') {
        depth--;
        if (depth === 0) {
          fnEnd = i + 1;
          break;
        }
      }
    }

    assert.ok(fnEnd > openBraceIdx, 'Expected balanced closing brace for tbody click listener');
    const listenerSrc = reBatchSrc.slice(fnStart, fnEnd);

    const items = [
      { headspecid: 's0', index: 0 },
      { headspecid: 's1', index: 1 },
      { headspecid: 's2', index: 2 },
      { headspecid: 's3', index: 3 },
    ];

    const makeMockRow = (sid, idx, hidden = false) => {
      const tr = {
        style: { display: hidden ? 'none' : '' },
        getAttribute: (name) => {
          if (name === 'data-specid') return sid;
          if (name === 'data-idx') return String(idx);
          return null;
        },
        querySelector: (sel) => (sel === '.p3h-re-cb' ? cb : null),
        closest: (sel) => (sel === 'tr.p3h-re-row' ? tr : null),
      };
      const cb = {
        checked: false,
        closest: (sel) => {
          if (sel === '.p3h-re-cb') return cb;
          if (sel === 'tr.p3h-re-row') return tr;
          return null;
        },
      };
      const td = {
        closest: (sel) => (sel === 'tr.p3h-re-row' ? tr : null),
      };
      return { tr, cb, td, sid, idx };
    };

    const rows = [
      makeMockRow('s0', 0, false),
      makeMockRow('s1', 1, true),
      makeMockRow('s2', 2, false),
      makeMockRow('s3', 3, false),
    ];

    const selectedSet = new Set();
    const savingRowIds = new Set();
    let syncCalls = 0;

    const sandbox = {
      Set,
      Math,
      Boolean,
      String,
      Number,
      parseInt,
      uiState: { isRunning: false, cancelRequested: false },
      selectedSet,
      savingRowIds,
      lastClickedIndex: null,
      rowNodes: rows.map((r) => r.tr),
      items,
      syncSelectionUi: () => {
        syncCalls += 1;
        rows.forEach((r) => {
          r.cb.checked = selectedSet.has(r.sid);
        });
      },
      openMbookPendingModal: () => {},
      tbeDetailsBySpecId: new Map(),
      itemBySpecId: new Map(),
      helperModelBySpecId: new Map(),
      committedTbeBySpecId: new Map(),
      QTY_EPS: 1e-6,
      setRowTbeInputValue: () => {},
      restoreRowCommittedPreview: () => {},
      runRowTbeMutation: () => {},
      confirm: () => false,
      openSplitCard: () => {},
    };

    const listener = vm.runInNewContext(`(${listenerSrc})`, sandbox, {
      filename: 're-batch-tbody-click.js',
    });
    const makeEvent = (target, opts = {}) => ({
      target,
      shiftKey: Boolean(opts.shiftKey),
      stopPropagation: () => {},
    });

    // 1) Clicking non-checkbox <td> must NOT mutate selection, lastClickedIndex, or call syncSelectionUi
    listener(makeEvent(rows[0].td));
    assert.strictEqual(selectedSet.has('s0'), false, 'Clicking <td> must not select row');
    assert.strictEqual(sandbox.lastClickedIndex, null, 'Clicking <td> must not update lastClickedIndex');
    assert.strictEqual(syncCalls, 0, 'Clicking <td> must not call syncSelectionUi');

    selectedSet.add('s2');
    listener(makeEvent(rows[2].td));
    assert.strictEqual(selectedSet.has('s2'), true, 'Clicking <td> must not deselect already-selected row');
    assert.strictEqual(sandbox.lastClickedIndex, null, 'Clicking <td> must leave lastClickedIndex null');
    assert.strictEqual(syncCalls, 0, 'Clicking <td> on selected row must not call syncSelectionUi');

    // 2) Clicking input.p3h-re-cb checks/unchecks, updates lastClickedIndex, and calls syncSelectionUi
    selectedSet.clear();
    sandbox.lastClickedIndex = null;
    syncCalls = 0;

    rows[0].cb.checked = true;
    listener(makeEvent(rows[0].cb));
    assert.strictEqual(selectedSet.has('s0'), true, 'Clicking checked checkbox must add sid to selectedSet');
    assert.strictEqual(sandbox.lastClickedIndex, 0, 'Clicking checkbox must update lastClickedIndex');
    assert.strictEqual(syncCalls, 1, 'Clicking checkbox must call syncSelectionUi');

    rows[0].cb.checked = false;
    listener(makeEvent(rows[0].cb));
    assert.strictEqual(selectedSet.has('s0'), false, 'Clicking unchecked checkbox must remove sid from selectedSet');
    assert.strictEqual(sandbox.lastClickedIndex, 0);
    assert.strictEqual(syncCalls, 2);

    // 3) Shift+Click on input.p3h-re-cb selects/deselects visible rows in [lo, hi] and skips hidden rows
    selectedSet.clear();
    sandbox.lastClickedIndex = null;
    syncCalls = 0;

    rows[0].cb.checked = true;
    listener(makeEvent(rows[0].cb));
    rows[3].cb.checked = true;
    listener(makeEvent(rows[3].cb, { shiftKey: true }));
    assert.strictEqual(selectedSet.has('s0'), true);
    assert.strictEqual(selectedSet.has('s1'), false, 'Shift+Click must skip hidden row (display: none)');
    assert.strictEqual(selectedSet.has('s2'), true);
    assert.strictEqual(selectedSet.has('s3'), true);
    assert.strictEqual(sandbox.lastClickedIndex, 3);
    assert.strictEqual(syncCalls, 2);

    rows[0].cb.checked = false;
    listener(makeEvent(rows[0].cb, { shiftKey: true }));
    assert.strictEqual(selectedSet.has('s0'), false, 'Shift+Click deselect must clear visible range');
    assert.strictEqual(selectedSet.has('s2'), false, 'Shift+Click deselect must clear visible range');
    assert.strictEqual(selectedSet.has('s3'), false, 'Shift+Click deselect must clear visible range');
    assert.strictEqual(sandbox.lastClickedIndex, 0);
    assert.strictEqual(syncCalls, 3);

    // 4) Clicking input.p3h-re-cb while savingRowIds.has(sid) must NOT mutate selectedSet and MUST call syncSelectionUi
    selectedSet.clear();
    savingRowIds.clear();
    sandbox.lastClickedIndex = null;
    syncCalls = 0;
    savingRowIds.add('s2');

    rows[2].cb.checked = true;
    listener(makeEvent(rows[2].cb));
    assert.strictEqual(selectedSet.has('s2'), false, 'Saving row checkbox click must not add sid to selectedSet');
    assert.strictEqual(syncCalls, 1, 'Saving row checkbox click must call syncSelectionUi to revert UI');
    assert.strictEqual(rows[2].cb.checked, false, 'syncSelectionUi must revert checkbox state for saving row');

    selectedSet.add('s2');
    rows[2].cb.checked = false;
    syncCalls = 0;
    listener(makeEvent(rows[2].cb));
    assert.strictEqual(selectedSet.has('s2'), true, 'Saving row checkbox click must not remove sid from selectedSet');
    assert.strictEqual(syncCalls, 1, 'Saving row checkbox click must call syncSelectionUi to restore checked UI');
    assert.strictEqual(rows[2].cb.checked, true);

    // 5) CSS rules in overlay.css: .p3h-re-row has no cursor: pointer; checkboxes have cursor: pointer
    const cssText = fs.readFileSync(path.join(extDir, 'overlay.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const cssRules = [];
    const ruleRe = /([^{}]+)\{([^{}]*)\}/g;
    let ruleMatch;
    while ((ruleMatch = ruleRe.exec(cssText)) !== null) {
      const selectors = ruleMatch[1]
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      cssRules.push({ selectors, body: ruleMatch[2] });
    }

    const rowRules = cssRules.filter((r) => r.selectors.includes('.p3h-re-row'));
    assert.ok(rowRules.length > 0, 'Expected .p3h-re-row rule in overlay.css');
    for (const r of rowRules) {
      assert.strictEqual(
        /cursor\s*:\s*pointer\b/i.test(r.body),
        false,
        '.p3h-re-row rule must NOT contain cursor: pointer'
      );
    }

    const hasCursorPointerFor = (selector) =>
      cssRules.some(
        (r) => r.selectors.includes(selector) && /cursor\s*:\s*pointer\b/i.test(r.body)
      );
    assert.ok(hasCursorPointerFor('.p3h-re-cb'), 'Expected .p3h-re-cb to have cursor: pointer in overlay.css');
    assert.ok(
      hasCursorPointerFor('#p3h-re-header-cb'),
      'Expected #p3h-re-header-cb to have cursor: pointer in overlay.css'
    );
  }

  // ---------------------------------------------------------------------------
  // 25.A Two-Wave Progressive fetchReHeadingHelperData + Non-Blocking restoreReSession
  // ---------------------------------------------------------------------------
  {
    const make25ADoc = () =>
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
            <h6 class="heading">[ PWD/BLDG/EST/93382/2021_17_1_1/RE 3 ] Cold Wave Work</h6>
          </div>
          <div id="pt-parent">
            <input type="hidden" id="estEditId" value="23021474307">
            <div class="pt-left-est">
              <div class="pt-number-scroll">
                <a onclick="re_change_heading('231119132')" class="active">
                  <input type="hidden" id="headorderNo231119132" value="1">
                  <b class="num">1</b><span class="text">Electrification</span>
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

    const devHtml25A = `
      <table id="pt-specifications">
        <tbody>
          <tr class="pt-sp-top">
            <td>1</td>
            <td><span class="sp-version">1.10.3</span></td>
            <td>Original</td>
            <td>Revised</td>
          </tr>
          <tr class="pt-sp-bottom">
            <td onclick="re_to_be_executed(23909194064)">10.0 point</td>
            <td>@ 100.00</td>
            <td>₹1000.00</td>
            <td>12.0 point</td>
            <td>₹1200.00</td>
          </tr>
        </tbody>
      </table>
    `;
    const mbHeadHtml25A = `
      <table id="pt-specifications">
        <tbody>
          <tr class="pt-sp-middle">
            <td colspan="4" onclick="callnewmeasurementright('23909194064')">Item</td>
          </tr>
          <tr><td colspan="2"><b>Total</b></td><td><b>3.00000</b></td><td><b>point</b></td></tr>
        </tbody>
      </table>
    `;
    const mbPendingHtml25A = `
      <table id="pt-specifications">
        <tbody>
          <tr class="pt-sp-middle">
            <td colspan="5" onclick="callnewmeasurementright_pending('23909194064','234144','77001')">Item</td>
          </tr>
          <tr><td colspan="3"><b>Total</b></td><td><b>2.00000</b></td><td><b>point</b></td></tr>
        </tbody>
      </table>
    `;
    const dprListHtml25A = `
      <table id="pt-specifications2">
        <tbody>
          <tr class="pt-sp-top">
            <td>1</td><td>Electrification</td><td>500.00</td><td>500.00</td>
          </tr>
        </tbody>
      </table>
    `;

    const makeFreshCache25A = () => ({
      byHeadingKey: new Map(),
      pendingAeByActivityId: new Map(),
      pendingEntriesAeByActivityId: new Map(),
      dprTotalsByDprEstId: new Map(),
      specByHeadingKey: new Map(),
      sessionFreshDprEstIds: new Set(),
      sessionFreshActivityIds: new Set(),
    });

    // 25.A.1 Two-wave progressive load + non-blocking restoreReSession
    {
      const waveCalls = [];
      const postCalls = [];
      let devPending = false;
      let devResolved = false;
      let restorePending = false;
      let restoreResolved = false;
      let releaseDev;
      const devGate = new Promise((r) => {
        releaseDev = r;
      });
      let releaseRestore;
      const restoreGate = new Promise((r) => {
        releaseRestore = r;
      });

      const partialBundles = [];
      const readyBundles = [];
      let partialWhileDevPending = false;
      let readyWhileRestorePending = false;

      const mockPostBatchWave = async (reqSpecs) => {
        waveCalls.push(reqSpecs.map((s) => s.endpoint));
        const resultsByKey = new Map();
        const errorsByKey = new Map();
        for (const s of reqSpecs) {
          const k = s.key || s.endpoint;
          if (s.endpoint === 'embookAE_pending_head.pro') resultsByKey.set(k, mbHeadHtml25A);
          else if (s.endpoint === 'mbook_pending_ae.pro') resultsByKey.set(k, mbPendingHtml25A);
          else if (s.endpoint === 'showApprovedHeadingList.pro') resultsByKey.set(k, dprListHtml25A);
        }
        return { resultsByKey, errorsByKey };
      };

      const mockPostForm = async (ep, params) => {
        postCalls.push({ ep, params });
        if (ep === 're_deviation_statement.pro') {
          assert.equal(waveCalls.length >= 1, true, '25.A Wave 1 postBatchWave must run before re_deviation_statement.pro');
          devPending = true;
          await devGate;
          devPending = false;
          devResolved = true;
          return devHtml25A;
        }
        if (ep === 'revised_estimation.pro') {
          restorePending = true;
          await restoreGate;
          restorePending = false;
          restoreResolved = true;
          return '<input type="hidden" id="estEditId" value="23021474307">';
        }
        if (ep === 'change_re_heading.pro') return '<div>ok</div>';
        throw new Error('Unexpected endpoint in 25.A.1: ' + ep);
      };

      const fetchPromise = reBatch.fetchReHeadingHelperData({
        doc: make25ADoc(),
        bridgeCtx: { curHeadId: '231119132', selTab: 'AH', selItem: '', headOrderNo: '1' },
        postBatchWave: mockPostBatchWave,
        postForm: mockPostForm,
        cache: makeFreshCache25A(),
        onPartialBundle: (b) => {
          partialBundles.push(b);
          if (devPending && !devResolved) partialWhileDevPending = true;
        },
        onBundleReady: (b) => {
          readyBundles.push(b);
          if (!restoreResolved) readyWhileRestorePending = true;
        },
      });

      // Wait until onPartialBundle fires while re_deviation_statement.pro is held pending
      for (let i = 0; i < 60 && partialBundles.length === 0; i++) {
        await new Promise((r) => setTimeout(r, 5));
      }
      assert.equal(waveCalls.length, 1, '25.A expected exactly 1 Wave 1 postBatchWave call');
      assert.deepEqual(
        waveCalls[0].slice().sort(),
        ['embookAE_pending_head.pro', 'mbook_pending_ae.pro', 'showApprovedHeadingList.pro'],
        '25.A expected Wave 1 to batch e-MBook + pending AE + DPR totals concurrently'
      );
      assert.equal(partialBundles.length, 1, '25.A expected onPartialBundle to fire after Wave 1');
      assert.equal(
        partialWhileDevPending,
        true,
        '25.A expected onPartialBundle to fire while re_deviation_statement.pro is still pending'
      );
      assert.ok(
        partialBundles[0].mbookTotalsBySpecId instanceof Map &&
          partialBundles[0].mbookTotalsBySpecId.get('23909194064') === 3,
        '25.A expected partial bundle to include Wave 1 e-MBook totals'
      );
      assert.ok(
        partialBundles[0].mbookPendingBySpecId instanceof Map &&
          partialBundles[0].mbookPendingBySpecId.get('23909194064')?.pendingQty === 2,
        '25.A expected partial bundle to include Wave 1 pending AE'
      );
      assert.ok(
        partialBundles[0].dprTotals && partialBundles[0].dprTotals.ok,
        '25.A expected partial bundle to include Wave 1 DPR totals'
      );

      // Release Wave 2 deviation fetch; hold restoreReSession (revised_estimation.pro) pending
      releaseDev();
      const res = await Promise.race([
        fetchPromise,
        new Promise((_, rej) =>
          setTimeout(() => rej(new Error('25.A fetchReHeadingHelperData blocked on restoreReSession')), 300)
        ),
      ]);
      assert.equal(res.ok, true, '25.A expected fetchReHeadingHelperData to resolve non-blockingly');
      assert.equal(readyBundles.length, 1, '25.A expected onBundleReady to fire');
      assert.equal(
        readyWhileRestorePending,
        true,
        '25.A expected onBundleReady to receive full merged bundle BEFORE revised_estimation.pro finishes'
      );
      assert.equal(readyBundles[0].hasDevSource, true, '25.A expected full bundle to include deviation data');
      assert.equal(readyBundles[0].hasMbookSource, true, '25.A expected full bundle to include e-MBook data');
      assert.equal(restoreResolved, false, '25.A expected restoreReSession to still be in-flight when ready fired');

      releaseRestore();
      await new Promise((r) => setTimeout(r, 20));
    }

    // 25.A.2 Wave 1 SESSION_EXPIRED aborts cleanly
    {
      const resExp = await reBatch.fetchReHeadingHelperData({
        doc: make25ADoc(),
        bridgeCtx: { curHeadId: '231119132', selTab: 'AH', selItem: '', headOrderNo: '1' },
        cache: makeFreshCache25A(),
        postBatchWave: async (reqSpecs) => {
          const resultsByKey = new Map();
          const errorsByKey = new Map();
          for (const s of reqSpecs) {
            const k = s.key || s.endpoint;
            if (s.endpoint === 'embookAE_pending_head.pro') {
              errorsByKey.set(k, new Error('SESSION_EXPIRED'));
            } else {
              resultsByKey.set(k, '<table id="pt-specifications"></table>');
            }
          }
          return { resultsByKey, errorsByKey };
        },
        postForm: async () => {
          throw new Error('Wave 2 must not run after Wave 1 SESSION_EXPIRED');
        },
      });
      assert.equal(resExp.ok, false, '25.A.2 expected SESSION_EXPIRED to abort');
      assert.equal(resExp.sessionExpired, true, '25.A.2 expected sessionExpired === true');
    }

    // 25.A.3 Wave 1 HTTP 500 on embookAE_pending_head.pro degrades gracefully with warning
    {
      const res500 = await reBatch.fetchReHeadingHelperData({
        doc: make25ADoc(),
        bridgeCtx: { curHeadId: '231119132', selTab: 'AH', selItem: '', headOrderNo: '1' },
        cache: makeFreshCache25A(),
        postBatchWave: async (reqSpecs) => {
          const resultsByKey = new Map();
          const errorsByKey = new Map();
          for (const s of reqSpecs) {
            const k = s.key || s.endpoint;
            if (s.endpoint === 'embookAE_pending_head.pro') {
              errorsByKey.set(k, Object.assign(new Error('HTTP_500'), { statusCode: 500 }));
            } else if (s.endpoint === 'mbook_pending_ae.pro') {
              resultsByKey.set(k, mbPendingHtml25A);
            } else if (s.endpoint === 'showApprovedHeadingList.pro') {
              resultsByKey.set(k, dprListHtml25A);
            }
          }
          return { resultsByKey, errorsByKey };
        },
        postForm: async (ep) => {
          if (ep === 're_deviation_statement.pro') return devHtml25A;
          if (ep === 'revised_estimation.pro') return '<input type="hidden" id="estEditId" value="23021474307">';
          if (ep === 'change_re_heading.pro') return '<div>ok</div>';
          throw new Error('Unexpected endpoint: ' + ep);
        },
      });
      assert.equal(res500.ok, true, '25.A.3 expected HTTP 500 on embookAE_pending_head.pro to degrade gracefully');
      assert.ok(
        Array.isArray(res500.bundle?.warnings) &&
          res500.bundle.warnings.some((w) => /e-?mbook|HTTP_500/i.test(String(w))),
        '25.A.3 expected warning for e-MBook HTTP 500'
      );
      assert.equal(res500.bundle.hasDevSource, true, '25.A.3 expected deviation source preserved');
      assert.equal(
        res500.bundle.mbookPendingBySpecId.get('23909194064')?.pendingQty,
        2,
        '25.A.3 expected mbook_pending_ae preserved'
      );
    }
  }

  // ---------------------------------------------------------------------------
  // 25.B page-bridge.js re:getContext exposes jqActive
  // ---------------------------------------------------------------------------
  {
    const bridgeListeners = {};
    const dispatchedEvents = [];
    const sandbox25B = {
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
      document: {
        querySelector: () => null,
        querySelectorAll: () => [],
        getElementById: () => null,
        addEventListener: (name, fn) => {
          bridgeListeners[name] = fn;
        },
        dispatchEvent: (ev) => {
          dispatchedEvents.push(ev);
        },
      },
      window: {
        CURHEADID: '2535244712',
        SELTAB: 'AH',
        SELITEM: '',
        jQuery: { active: 2 },
      },
    };
    vm.createContext(sandbox25B);
    runExtScriptInContext('page-bridge.js', sandbox25B);

    const callBridge25B = (action, payload) => {
      dispatchedEvents.length = 0;
      bridgeListeners['p3h:bridge:req']({
        detail: JSON.stringify({ id: 'req_25b', action, payload }),
      });
      const ev = dispatchedEvents.find((e) => e.type === 'p3h:bridge:res');
      assert.ok(ev, '25.B expected bridge response event');
      return JSON.parse(ev.detail).result;
    };

    const ctxActive2 = callBridge25B('re:getContext', {});
    assert.strictEqual(ctxActive2.jqActive, 2, '25.B expected jqActive === 2 when jQuery.active === 2');

    sandbox25B.window.jQuery.active = 0;
    const ctxActive0 = callBridge25B('re:getContext', {});
    assert.strictEqual(ctxActive0.jqActive, 0, '25.B expected jqActive === 0 when jQuery.active === 0');

    delete sandbox25B.window.jQuery;
    const ctxMissingJq = callBridge25B('re:getContext', {});
    assert.strictEqual(ctxMissingJq.jqActive, 0, '25.B expected jqActive === 0 when jQuery is missing');
  }

  // ---------------------------------------------------------------------------
  // 25.H Review Bug Regression Tests (Wave 1 validation, No-Retry Extra Head, Abort Settlement, Concurrent BG Wave)
  // ---------------------------------------------------------------------------
  {
    const make25HDoc = (extra = false) =>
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
            <h6 class="heading">[ PWD/BLDG/EST/93382/2021_17_1_1/RE 3 ] Cold Wave Work</h6>
          </div>
          <div id="pt-parent">
            <input type="hidden" id="estEditId" value="23021474307">
            <div class="pt-left-est">
              <div class="pt-number-scroll">
                <a onclick="re_change_heading('${extra ? '231119199' : '231119132'}')" class="active">
                  <input type="hidden" id="headorderNo${extra ? '231119199' : '231119132'}" value="${extra ? 'E1' : '1'}">
                  <b class="num">${extra ? 'E1' : '1'}</b><span class="text">${extra ? 'Extra Item Heading 1' : 'Electrification'}</span>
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

    const makeFreshCache25H = () => ({
      byHeadingKey: new Map(),
      pendingAeByActivityId: new Map(),
      pendingEntriesAeByActivityId: new Map(),
      dprTotalsByDprEstId: new Map(),
      specByHeadingKey: new Map(),
      sessionFreshDprEstIds: new Set(),
      sessionFreshActivityIds: new Set(),
    });

    const devHtml25H = `
      <table id="pt-specifications">
        <tbody>
          <tr class="pt-sp-top"><td>1</td><td><span class="sp-version">1.10.3</span></td><td>Original</td><td>Revised</td></tr>
          <tr class="pt-sp-bottom"><td onclick="re_to_be_executed(23909194064)">10.0 point</td><td>@ 100.00</td><td>₹1000.00</td><td>12.0 point</td><td>₹1200.00</td></tr>
        </tbody>
      </table>
    `;
    const dprListHtml25H = `
      <table id="pt-specifications2">
        <tbody><tr class="pt-sp-top"><td>1</td><td>Electrification</td><td>500.00</td><td>500.00</td></tr></tbody>
      </table>
    `;
    const mkFetchRes = (status, body) => ({
      ok: status >= 200 && status < 300,
      status,
      url: 'https://price3.kerala.gov.in/price3_pwd/mock.pro',
      headers: { get: () => null },
      text: async () => body,
    });

    // 25.H.1 Real extractor.postBatchWave: empty Wave 1 e-MBook/AE + unprimed showApprovedHeadingList.pro
    {
      const origFetch = globalThis.fetch;
      const origGtoken = globalThis.GTOKEN;
      const callEndpoints = [];
      let dprListCalls = 0;
      let primeCalls = 0;

      globalThis.GTOKEN = 'T_25H1_0';
      globalThis.fetch = async (url) => {
        const ep = String(url).split('/').pop();
        callEndpoints.push(ep);
        if (ep === 'showApprovedHeadingList.pro') {
          dprListCalls++;
          return mkFetchRes(200, dprListCalls === 1 ? '' : dprListHtml25H);
        }
        if (ep === 'approvedEstimationView.pro') {
          primeCalls++;
          return mkFetchRes(200, '<div id="pt-info">primed</div>');
        }
        if (ep === 'embookAE_pending_head.pro' || ep === 'mbook_pending_ae.pro') {
          return mkFetchRes(200, '');
        }
        if (ep === 're_deviation_statement.pro') {
          return mkFetchRes(200, devHtml25H);
        }
        return mkFetchRes(200, '<div id="pt-info">ok</div>');
      };

      try {
        const res = await reBatch.fetchReHeadingHelperData({
          doc: make25HDoc(false),
          bridgeCtx: { curHeadId: '231119132', headOrderNo: '1', estEditId: '23021474307' },
          cache: makeFreshCache25H(),
          postForm: extractor.postForm,
          postBatchWave: extractor.postBatchWave,
          skipSessionRestore: true,
        });
        assert.equal(res.ok, true, '25.H.1 expected fetchReHeadingHelperData to succeed');
        assert.equal(primeCalls, 1, '25.H.1 expected empty showApprovedHeadingList.pro to trigger DPR prime');
        assert.equal(Boolean(res.bundle.dprTotals && res.bundle.dprTotals.ok), true, '25.H.1 expected primed dprTotals.ok === true');
        assert.equal(res.bundle.hasMbookSource, true, '25.H.1 expected empty 200 embookAE_pending_head.pro to preserve hasMbookSource');
        assert.equal(res.bundle.warnings.length, 0, `25.H.1 expected 0 warnings, got ${JSON.stringify(res.bundle.warnings)}`);
      } finally {
        globalThis.fetch = origFetch;
        globalThis.GTOKEN = origGtoken;
      }
    }

    // 25.H.2 Extra Heading HTTP 500 on embookAE_pending_head.pro must NOT retry in postBatchWave
    {
      const origFetch = globalThis.fetch;
      const origGtoken = globalThis.GTOKEN;
      let mbHeadCalls = 0;

      globalThis.GTOKEN = 'T_25H2_0';
      globalThis.fetch = async (url) => {
        const ep = String(url).split('/').pop();
        if (ep === 'embookAE_pending_head.pro') {
          mbHeadCalls++;
          return mkFetchRes(500, 'HTTP Status 500');
        }
        if (ep === 'showApprovedHeadingList.pro') return mkFetchRes(200, dprListHtml25H);
        return mkFetchRes(200, '');
      };

      try {
        const res = await reBatch.fetchReHeadingHelperData({
          doc: make25HDoc(true),
          bridgeCtx: { curHeadId: '231119199', headOrderNo: 'E1', estEditId: '23021474307' },
          cache: makeFreshCache25H(),
          postForm: extractor.postForm,
          postBatchWave: extractor.postBatchWave,
          skipSessionRestore: true,
        });
        assert.equal(res.ok, true, '25.H.2 expected Extra Heading HTTP 500 to degrade gracefully');
        assert.equal(mbHeadCalls, 1, `25.H.2 expected exactly 1 embookAE_pending_head.pro request without retries (got ${mbHeadCalls})`);
        assert.equal(
          res.bundle.warnings.some((w) => /e-MBook totals/i.test(w)),
          true,
          '25.H.2 expected warning for unavailable e-MBook totals'
        );
      } finally {
        globalThis.fetch = origFetch;
        globalThis.GTOKEN = origGtoken;
      }
    }

    // 25.H.3 Aborting during onPartialBundle awaits in-flight Wave 2 devReqPromise settlement
    {
      const ctrl = new AbortController();
      let devReqSettled = false;

      const res = await reBatch.fetchReHeadingHelperData({
        doc: make25HDoc(false),
        bridgeCtx: { curHeadId: '231119132', headOrderNo: '1', estEditId: '23021474307' },
        cache: makeFreshCache25H(),
        signal: ctrl.signal,
        skipSessionRestore: true,
        postBatchWave: async (specs) => {
          const resultsByKey = new Map();
          const errorsByKey = new Map();
          for (const s of specs) {
            if (s.endpoint === 'showApprovedHeadingList.pro') resultsByKey.set(s.key, dprListHtml25H);
            else resultsByKey.set(s.key, '');
          }
          return { resultsByKey, errorsByKey };
        },
        postForm: async (ep, _params, _ajax, sig) => {
          if (ep === 're_deviation_statement.pro') {
            return new Promise((_resolve, reject) => {
              const onAbort = () => {
                setTimeout(() => {
                  devReqSettled = true;
                  reject(new Error('ABORTED'));
                }, 20);
              };
              if (sig && sig.aborted) onAbort();
              else if (sig) sig.addEventListener('abort', onAbort, { once: true });
            });
          }
          return '';
        },
        onPartialBundle: () => {
          ctrl.abort();
        },
      });
      assert.equal(res.ok, false, '25.H.3 expected aborted fetch to fail');
      assert.equal(res.aborted, true, '25.H.3 expected aborted === true');
      assert.equal(devReqSettled, true, '25.H.3 expected Wave 2 devReqPromise to settle before fetchReHeadingHelperData returns');
    }

    // 25.H.4 concurrentDeviation mode batches re_deviation_statement.pro in Wave 1 postBatchWave
    {
      const waveCalls = [];
      const res = await reBatch.fetchReHeadingHelperData({
        doc: make25HDoc(false),
        bridgeCtx: { curHeadId: '231119132', headOrderNo: '1', estEditId: '23021474307' },
        cache: makeFreshCache25H(),
        concurrentDeviation: true,
        skipSessionRestore: true,
        postBatchWave: async (specs) => {
          waveCalls.push(specs.map((s) => s.endpoint));
          const resultsByKey = new Map();
          const errorsByKey = new Map();
          for (const s of specs) {
            if (s.endpoint === 're_deviation_statement.pro') resultsByKey.set(s.key, devHtml25H);
            else if (s.endpoint === 'showApprovedHeadingList.pro') resultsByKey.set(s.key, dprListHtml25H);
            else resultsByKey.set(s.key, '');
          }
          return { resultsByKey, errorsByKey };
        },
        postForm: async (ep) => {
          throw new Error('25.H.4 unexpected sequential postForm: ' + ep);
        },
      });
      assert.equal(res.ok, true, '25.H.4 expected concurrentDeviation fetch to succeed');
      assert.equal(waveCalls.length, 1, '25.H.4 expected 1 postBatchWave call');
      assert.equal(
        waveCalls[0].includes('re_deviation_statement.pro') &&
          waveCalls[0].includes('embookAE_pending_head.pro'),
        true,
        `25.H.4 expected re_deviation_statement.pro + embookAE_pending_head.pro in same wave (got ${JSON.stringify(waveCalls[0])})`
      );
      assert.equal(res.bundle.hasDevSource, true, '25.H.4 expected deviation parsed from single wave');
    }
  }
}
