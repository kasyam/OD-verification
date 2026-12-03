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

  // Batch 1A: Shared helpers, WorkAnalyzer isolation & bounded regex cache
  {
    assert.equal(globalThis.__P3H__.shared, shared);
    assert.equal(globalThis.__P3H__.workAnalyzer, workAnalyzer);
    assert.equal(shared.escapeHtml('<a & "b">'), '&lt;a &amp; &quot;b&quot;&gt;');
    assert.equal(shared.csvEscape('=SUM(A1)'), "'=SUM(A1)");
    assert.equal(shared.cleanSingleLine('  a\u00a0\n  b  '), 'a b');
    assert.equal(shared.formatInr(12345.5), '12,345.50');
    assert.equal(shared.isSafeKey('__proto__'), false);
    assert.equal(shared.isSafeKey('work_1'), true);
    assert.equal(Array.isArray(shared.WORK_STATUS_PRESETS), true);
    assert.equal(shared.WORK_STATUS_PRESETS.length, 10);

    const rxCache = new Map();
    let builds = 0;
    const rA = shared.getCachedRegex(rxCache, 'a', () => (++builds, /a/i), 2);
    const rB = shared.getCachedRegex(rxCache, 'b', () => (++builds, /b/i), 2);
    assert.equal(shared.getCachedRegex(rxCache, 'a', () => (++builds, /a2/i), 2), rA);
    assert.equal(builds, 2);
    shared.getCachedRegex(rxCache, 'c', () => (++builds, /c/i), 2);
    assert.equal(rxCache.size, 2);
    assert.equal(rxCache.has('b'), false);
    assert.equal(rxCache.has('a'), true);
    assert.equal(rxCache.has('c'), true);
    assert.ok(rB instanceof RegExp);

    const waSandbox = { console, URL, Date, Math, Intl };
    waSandbox.self = waSandbox;
    waSandbox.globalThis = waSandbox;
    vm.createContext(waSandbox);
    runExtScriptInContext('shared.js', waSandbox);
    runExtScriptInContext('work-analyzer.js', waSandbox);
    assert.equal(typeof waSandbox.DOMParser, 'undefined');
    assert.equal(typeof waSandbox.document, 'undefined');
    assert.equal(typeof waSandbox.fetch, 'undefined');
    assert.equal(typeof waSandbox.__P3H__.workAnalyzer.analyzeWorkRecord, 'function');
    assert.equal(extractor.analyzeWorkRecord, workAnalyzer.analyzeWorkRecord);
    assert.equal(extractor.summarizeWork, workAnalyzer.summarizeWork);
    assert.equal(extractor.getMissingFields, workAnalyzer.getMissingFields);
    assert.equal(extractor.classifyBillKind, workAnalyzer.classifyBillKind);
  }
  // ---------------------------------------------------------------------------
  // 1. SHO Rule, Calendar -1 Day Completion Date & Extension Schedule Tests
  // ---------------------------------------------------------------------------
  {
    // Case A: Agreement 14/10/2026, Signed 30-10-2026 -> Deemed 24-10-2026 (10th day unchanged)
    const sho1 = extractor.computeEffectiveShoDate({
      agreementDate: '14/10/2026',
      contractorSignedDate: '30-10-2026',
    });
    assert.equal(sho1.deemedShoDate, '24-10-2026');
    assert.equal(sho1.shoDate, '24-10-2026');
    assert.equal(sho1.shoSource, undefined); // Req 5: SHO mode removed

    // Completion excludes last/anniversary day: 24-10-2026 + 6m - 1d => 23-04-2027
    assert.equal(
      extractor.computeCompletionDate(sho1.shoDate, { years: 0, months: 6, days: 0 }),
      '23-04-2027'
    );
    assert.equal(extractor.computeCompletionDate('01-01-2026', { months: 1 }), '31-01-2026');
    assert.equal(extractor.computeCompletionDate('01-01-2026', { years: 1 }), '31-12-2026');
    assert.equal(extractor.computeCompletionDate('24-08-2026', { months: 1 }), '23-09-2026');
    assert.equal(extractor.computeCompletionDate('07-08-2024', { years: 1, months: 6 }), '06-02-2026');
    assert.equal(extractor.computeCompletionDate('10-08-2026', { days: 1 }), '10-08-2026');

    // Case B: Agreement 03/08/2026, Signed 10-08-2026 -> Contractor Signed 10-08-2026
    const sho2 = extractor.computeEffectiveShoDate({
      agreementDate: '03-08-2026',
      contractorSignedDate: '10-08-2026',
    });
    assert.equal(sho2.deemedShoDate, '13-08-2026');
    assert.equal(sho2.shoDate, '10-08-2026');
    assert.equal(sho2.shoSource, undefined);

    // Exact calendar addition edge cases
    assert.equal(extractor.addCalendarPeriod('31-01-2026', { months: 1 }), '28-02-2026');
    assert.equal(extractor.addCalendarPeriod('31-01-2024', { months: 1 }), '29-02-2024');
    assert.equal(extractor.addCalendarPeriod('29-02-2024', { years: 1 }), '28-02-2025');

    // Urgent work without Agreement/History falls back strictly to Site Handover WCA card date
    const shoUrgent = extractor.computeEffectiveShoDate({
      agreementDate: '',
      contractorSignedDate: '',
      wcaShoDate: '24.08.2026',
    });
    assert.equal(shoUrgent.shoDate, '24-08-2026');
    assert.equal(shoUrgent.shoSource, undefined);

    // Sign pending within 10 days -> empty SHO
    const shoPendingWithin = extractor.computeEffectiveShoDate({
      agreementDate: '15-11-2026',
      contractorSignedDate: '',
      referenceTodayDmy: '20-11-2026',
    });
    assert.equal(shoPendingWithin.shoDate, '');
    assert.equal(shoPendingWithin.shoSource, undefined);

    // Schedule status respects extendedCompletionDate
    const schedExt = extractor.computeScheduleStatus('31-08-2026', false, '22-11-2026', '31-12-2026');
    assert.equal(schedExt.key, 'ongoing');
    assert.equal(schedExt.isExtended, true);
    assert.equal(schedExt.effectiveDate, '31-12-2026');
    assert.equal(schedExt.label, 'Due in 39d (Ext)');
  }

  // ---------------------------------------------------------------------------
  // 2. HTML Parsers against Live PRICE 3.0 Fixtures (107175/2021, 14166/2026, 1846/2023)
  // ---------------------------------------------------------------------------
  {
    // A. Composite Retendered Work (1846/2023) — Last Tender + cwEstId precedence
    const compositeMenuHtml = `
      <ul id="pt-side-menu-full">
        <li>
          <span>Construction of New Building Phase2</span>
          <ul>
            <li>
              <span>Composite Civil Work[PWD/BLDG/EST/1846/2023_9_1_1]</span>
              <ul>
                <li><a onclick="call_basicestimation('tok', '2335025666')">DPR</a></li>
                <li><a onclick="callsbd('tok', '242371')">pre-Tender1</a></li>
                <li><a onclick="callloa_cw('tok', '243304', '2335025666')">Letter of Acceptance</a></li>
                <li><a onclick="callsbd('tok', '243762')">pre-Tender2</a></li>
                <li><a onclick="callloa_cw('tok', '243832', '2335025666')">Letter of Acceptance</a></li>
                <li><a onclick="callpricehandover('tok', '2624712777')">Site Handover</a></li>
                <li><a onclick="callembook('2319515')">eMbook</a></li>
                <li><a onclick="callebill('2319497')">e-Bills</a></li>
              </ul>
            </li>
            <li>
              <span>Composite Primary Component[PWD/BLDG/EST/1846/2023_5_1_1]</span>
              <ul>
                <li><a onclick="call_basicestimation('tok', '231173001')">DPR</a></li>
              </ul>
            </li>
            <li>
              <span>Composite Final Component[PWD/BLDG/EST/1846/2023_23_2_1]</span>
              <ul>
                <li><a onclick="call_basicestimation('tok', '247464430')">DPR</a></li>
                <li><a onclick="callsbd('tok', '242371')">pre-Tender1</a></li>
                <li><a onclick="callloa_cw('tok', '243304', '247464430')">Letter of Acceptance</a></li>
                <li><a onclick="callsbd('tok', '243762')">pre-Tender2</a></li>
                <li><a onclick="callloa_cw('tok', '243832', '247464430')">Letter of Acceptance</a></li>
                <li><a onclick="callpricehandover('tok', '2624712777')">Site Handover</a></li>
                <li><a onclick="callembook('243299')">eMbook</a></li>
                <li><a onclick="callebill('243217')">e-Bills</a></li>
              </ul>
            </li>
          </ul>
        </li>
      </ul>
    `;
    const compStruct = extractor.parseSideMenuStructure(parseMiniHtml(compositeMenuHtml));
    assert.equal(compStruct.hasCompositeFinal, true);
    assert.equal(compStruct.anchorComponent.activityName, 'Composite Final Component');
    assert.equal(compStruct.components.find((c) => c.activityName === 'Composite Primary Component').isHelper, true);

    const compIds = extractor.parseSideMenuIds(parseMiniHtml(compositeMenuHtml));
    assert.equal(compIds.handoverEstId, '2624712777');
    assert.equal(compIds.primarySbdId, '243762'); // last pre-Tender first!
    assert.deepEqual(compIds.sbdIds, ['243762', '242371']);
    assert.equal(compIds.primaryLoa.posttenderid, '243832'); // last LOA first!

    // loa.pro cwEstId precedence over sub-component estId
    const loaHtmlComposite = `
      <a id="agreement_tab" onclick="eagreement('tok','243832','23029701847','243299','2624712777','243217')">EAgreement</a>
      <script>function eagreement(){ var params={ cwEstId:'2624712777' }; }</script>
    `;
    const eagParams = extractor.parseLoaEagreementParams(loaHtmlComposite, {
      posttenderid: '243832',
      cwEstId: '2335025666',
    });
    assert.equal(eagParams.cwEstId, '2624712777');
    assert.equal(eagParams.estmainid, '243217');

    assert.equal(extractor.isPortalErrorHtml('Oops! Something went wrong...'), true);
    assert.equal(extractor.isPortalErrorHtml('Page Exception'), true);
    assert.equal(extractor.isPortalErrorHtml('Ajax Exception'), true);
    assert.equal(extractor.isPortalErrorHtml(loaHtmlComposite), false);

    // B. Multi-activity Urgent Work (14166/2026)
    const urgentMenuHtml = `
      <ul id="pt-side-menu-full">
        <li>
          <span>works at Rest House Aranmula</span>
          <ul>
            <li>
              <span>General Electrical Work[PWD/BLDG/EST/14166/2026_6_1_1]</span>
              <ul>
                <li><a onclick="call_basicestimation('tok','2640822562')">DPR</a></li>
                <li><a onclick="callsbd('tok','2611821')">pre-Tender1</a></li>
                <li><a onclick="callposttender('tok','2611821')">post-Tender1</a>
                  <ul>
                    <li><a onclick="callpricehandover('tok','2640822562')">Site Handover</a></li>
                    <li><a onclick="callembook('2615591')">eMbook</a></li>
                    <li><a onclick="callebill('2615630')">e-Bills</a></li>
                  </ul>
                </li>
              </ul>
            </li>
            <li>
              <span>Electrical AC Work[PWD/BLDG/EST/14166/2026_13_1_1]</span>
              <ul>
                <li><a onclick="call_basicestimation('tok','2689022557')">DPR</a></li>
                <li><a onclick="callsbd('tok','2611820')">pre-Tender1</a></li>
                <li><a onclick="callposttender('tok','2611820')">post-Tender1</a>
                  <ul>
                    <li><a onclick="callpricehandover('tok','2689022557')">Site Handover</a></li>
                    <li><a onclick="callembook('2615592')">eMbook</a></li>
                  </ul>
                </li>
              </ul>
            </li>
          </ul>
        </li>
      </ul>
    `;
    const urgentStruct = extractor.parseSideMenuStructure(parseMiniHtml(urgentMenuHtml));
    assert.equal(urgentStruct.components.length, 2);
    assert.equal(urgentStruct.components[0].activityName, 'General Electrical Work');
    assert.equal(urgentStruct.components[0].hasEBillStage, true);
    assert.equal(urgentStruct.components[1].activityName, 'Electrical AC Work');
    assert.equal(urgentStruct.components[1].hasEBillStage, false);
    assert.equal(urgentStruct.components[1].hasEmbook, true);
    assert.deepEqual(urgentStruct.components[1].postTenderSbdIds, ['2611820']);

    // Negotiated Rate + PostTender IDs + Bidder View (without LOA)
    const negRateHtml = `
      <table id="pt-specifications1">
        <thead><tr><th>No</th><th>Bidder</th><th>Estimate PAC</th><th>LMR PAC</th><th>Current SoR PAC</th><th>Quoted Rate (%)</th><th>Quoted PAC</th><th>Remarks</th><th>Negotiated Rate (%)</th><th>Negotiated PAC</th><th>Status</th></tr></thead>
        <tbody>
          <tr><td>1</td><td>XAVIER JOSEPH(BBAPJ6071J)</td><td>0</td><td>0</td><td>0</td><td>0</td><td>0</td><td><b>LQI</b></td><td>(+)0</td><td>0</td><td><i class="fa fa-check-circle pt-c-teal me-1"></i></td></tr>
        </tbody>
      </table>
    `;
    const negRes = extractor.parseNegotiatedRateHtml(negRateHtml);
    assert.equal(negRes.contractorName, 'XAVIER JOSEPH');
    assert.equal(negRes.contractorPan, 'BBAPJ6071J');
    assert.equal(negRes.negotiatedRate, '(+)0');

    const ptMainHtml = `<input type="hidden" id="sbdid" name="sbdid1" value="2611821"><input type="hidden" id="ptid" name="ptid1" value="2611002">`;
    const ptIds = extractor.parsePostTenderIdsHtml(ptMainHtml);
    assert.deepEqual(ptIds, { ptid: '2611002', sbdid: '2611821' });

    const bidderHtml = `
      <table id="pd-attachment-table">
        <thead><tr><th>No</th><th>PAN Number</th><th>Bidder Name</th><th>e-mail Id</th><th>Mobile No</th><th>Applicant Type</th><th>Is LCC</th></tr></thead>
        <tbody>
          <tr><td>1</td><td>BBAPJ6071J</td><td>XAVIER JOSEPH</td><td>jobyjoseph55555@gmail.com</td><td>9048696154</td><td>INDIVIDUAL APPLICANT</td><td>No</td></tr>
        </tbody>
      </table>
    `;
    const bidderRes = extractor.parseBidderViewHtml(bidderHtml, 'BBAPJ6071J', 'XAVIER JOSEPH');
    assert.equal(bidderRes.mobile, '9048696154');
    assert.equal(bidderRes.email, 'jobyjoseph55555@gmail.com');

    // C. work_component_analysis.pro & mbook_view.pro (M-Book Closed & SHO Date isolation)
    const wcaClosedHtml = `
      <div class="container-fluid">
        <h5 class="bg-grey p-2 mt-2">Site Handover</h5>
        <div class="row mb-2"><div class="col-md-6"><label>Closed On :</label></div><div class="col-md-6"><b>24-08-2026</b></div></div>
        <div class="row mb-2"><div class="col-md-6"><label>Status :</label></div><div class="col-md-6"><b>Closed</b></div></div>
      </div>
      <div class="container-fluid">
        <h5 class="bg-grey p-2 mt-2">MBook</h5>
        <div class="row mb-2"><div class="col-md-6"><label>Initiated On :</label></div><div class="col-md-6"><b>20-09-2022</b></div></div>
        <div class="row mb-2"><div class="col-md-6"><label>Current Stage :</label></div><div class="col-md-6"><b>eMBook Pending with AE</b></div></div>
        <div class="row mb-2"><div class="col-md-6"><label>Status :</label></div><div class="col-md-6"><b>Closed</b></div></div>
      </div>
    `;
    const wcaParsed = extractor.parseWorkComponentAnalysisHtml(wcaClosedHtml);
    assert.equal(wcaParsed.mbookStatus, 'Closed');
    assert.equal(wcaParsed.wcaShoDate, '24-08-2026');
    assert.equal(wcaParsed.mbookCurrentStage, 'eMBook Pending with AE');

    assert.equal(
      extractor.parseMbookViewClosedHtml('<a onclick="activate_mbook(\'22097319279\')">ACTIVATE MBOOK</a>'),
      true
    );
    assert.equal(extractor.parseMbookViewClosedHtml('<table id="pt-specifications"></table>'), false);

    // Verify Tender Opening Date never enters parseTsFromHandoverHtml / SHO
    const handoverPageWithTenderDate = `
      <table>
        <tr><td>Technical Sanction Number :</td><td><b>14236/2021-2022</b></td></tr>
        <tr><td>Technical Sanction Date :</td><td><b>19-01-2022</b></td></tr>
        <tr><td>Tender Opening Date :</td><td><b>20-01-2022</b></td></tr>
        <tr><td>Agreed PAC :</td><td><b>28375.00</b></td></tr>
      </table>
    `;
    const phParsed = extractor.parseTsFromHandoverHtml(handoverPageWithTenderDate);
    assert.equal(phParsed.tsNo, '14236/2021-2022');
    assert.equal(phParsed.shoDate, undefined);

    // D. Period & Work Priority
    const periodUrgentHtml = `
      <select id="durationYear"><option value="-1">Year</option></select>
      <select id="durationMonth"><option value="1" selected>1</option></select>
      <select id="durationDay"><option value="-1">Day</option></select>
      <select id="workPriorityCode"><option value="3" selected>Urgent Works - VVIP</option></select>
      <select id="workExecutionCode"><option value="2" selected>Quotation</option></select>
    `;
    const pUrgent = extractor.parsePeriodHtml(periodUrgentHtml);
    assert.equal(pUrgent.periodMonths, 1);
    assert.equal(pUrgent.workPriority, 'Urgent Works - VVIP');
    assert.equal(pUrgent.workExecutionMode, 'Quotation');
  }

  // ---------------------------------------------------------------------------
  // 3. M-Book Closed Classification, Missing Fields & Archival Rules
  // ---------------------------------------------------------------------------
  {
    const completePd = {
      fetchedAt: '2026-11-22T00:00:00Z',
      extractorVersion: 3,
      constituency: 'KONNI',
      asNo: 'AS/10/2025',
      tsNo: 'TS/20/2025',
      periodText: '6 Months',
      shoDate: '10-08-2026',
      contractor: { name: 'ALPHA BUILDERS' },
    };

    // M-Book Closed (without final bill) — PWD/BLDG/FL/107175/2021 pattern
    const w107175 = {
      fileId: '2112638107176',
      fileNumber: 'PWD/BLDG/FL/107175/2021',
      components: [
        {
          estmainid: '21939051',
          hasEBillStage: true,
          hasEmbook: true,
          componentLabel: 'Electrical Lift Work[PWD/BLDG/EST/107175/2021_15_1_1]',
          mbookStatus: 'Closed',
          bills: [],
        },
      ],
      projectDetails: { ...completePd, hasLoa: true, agreementNo: '10/2022' },
    };
    const sum107175 = extractor.analyzeWorkRecord(w107175);
    assert.equal(sum107175.categoryKey, 'mbook_closed_no_final');
    assert.equal(sum107175.label, 'M-Book Closed (No Final Bill)');
    assert.equal(sum107175.hasMbookClosedNoFinal, true);
    assert.equal(sum107175.hasAnyBills, false);
    assert.equal(db.isWorkArchivable(w107175, sum107175), false);

    // Multi-activity 14166/2026: Act 1 Final (Pending) + Act 2 M-Book Closed (No e-Bill stage)
    const w14166 = {
      fileId: '2661614167',
      fileNumber: 'PWD/BLDG/FL/14166/2026',
      components: [
        {
          estmainid: '2615630',
          hasEBillStage: true,
          hasEmbook: true,
          hasPostTender: true,
          componentLabel: 'General Electrical Work[PWD/BLDG/EST/14166/2026_6_1_1]',
          mbookStatus: 'Closed',
          bills: [{ billTypeAndNo: 'PWD/BLDG/EB/14166/2026_6_1_1_Final', status: 'Pending', grandTotal: '314452' }],
          details: { ...completePd, isUrgentPreAgreement: true, hasLoa: false },
        },
        {
          estmainid: null,
          hasEBillStage: false,
          hasEmbook: true,
          hasPostTender: true,
          componentLabel: 'Electrical AC Work[PWD/BLDG/EST/14166/2026_13_1_1]',
          mbookStatus: 'Closed',
          bills: [],
          details: { ...completePd, tsNo: '', isUrgentPreAgreement: true, hasLoa: false },
        },
      ],
      projectDetails: { ...completePd, isUrgentPreAgreement: true, hasLoa: false },
    };
    const sum14166 = extractor.analyzeWorkRecord(w14166);
    assert.equal(sum14166.hasAnyFinal, true);
    assert.equal(sum14166.isFullyFinalized, false);
    assert.equal(sum14166.hasFinal, false); // Work is NOT finalized until all trackable activities are finalized
    assert.equal(sum14166.categoryKey, 'partial_final');
    assert.equal(sum14166.hasMbookClosedNoFinal, true);
    assert.deepEqual(sum14166.activityNames, ['General Electrical Work', 'Electrical AC Work']);
    assert.match(sum14166.label, /Partial Final \(1\/2\).*1 M-Book Closed/);
    assert.equal(db.isWorkArchivable(w14166, sum14166), false);
    assert.equal(extractor.getMissingFields(w14166, sum14166).isIncomplete, false); // Urgent pre-agreement doesn't fail on missing Agreement No

    // Archival requires v3 extractor AND complete core fields
    const mkFinal = (pdOverride) => ({
      fileId: '101',
      fileNumber: 'PWD/BLDG/FL/101/2025',
      components: [
        {
          estmainid: '55',
          hasEBillStage: true,
          componentLabel: 'General Electrical Work[EST/101]',
          bills: [{ billTypeAndNo: 'First & Final', status: 'Submitted to EMILI', grandTotal: '100000' }],
        },
      ],
      projectDetails: { ...completePd, ...pdOverride },
    });

    const wArchOk = mkFinal({});
    assert.equal(db.isWorkArchivable(wArchOk, extractor.analyzeWorkRecord(wArchOk)), true);

    const wPreV3 = mkFinal({ extractorVersion: undefined });
    assert.equal(db.isWorkArchivable(wPreV3, extractor.analyzeWorkRecord(wPreV3)), false);
    assert.equal(extractor.getMissingFields(wPreV3).isIncomplete, true);

    const wMissingCore = mkFinal({ asNo: '', shoDate: '' });
    assert.equal(db.isWorkArchivable(wMissingCore, extractor.analyzeWorkRecord(wMissingCore)), false);
    const mf = extractor.getMissingFields(wMissingCore);
    assert.equal(mf.isIncomplete, true);
    assert.ok(mf.missing.includes('AS No.'));
    assert.ok(mf.missing.includes('SHO Date'));

    // Non-destructive merge preserves userData and existing metadata
    const existingRec = {
      ...wArchOk,
      userData: {
        workStatus: 'Work Completed',
        physicalProgress: 100,
        extensions: [{ order: 1, extendedDate: '31-12-2026', fineAmount: 2500 }],
        updatedAt: '2026-11-22T01:00:00Z',
      },
    };
    const blankIncoming = {
      ...wArchOk,
      projectDetails: {
        fetchedAt: '2026-11-22T02:00:00Z',
        extractorVersion: 3,
        constituency: '',
        asNo: '',
        tsNo: '',
        shoDate: '',
        contractor: { name: '' },
      },
    };
    const merged = db.mergeImportedRecord(existingRec, blankIncoming);
    assert.equal(merged.projectDetails.constituency, 'KONNI');
    assert.equal(merged.projectDetails.asNo, 'AS/10/2025');
    assert.equal(merged.userData.workStatus, 'Work Completed');
    assert.equal(merged.userData.physicalProgress, 100);
    assert.equal(merged.userData.extensions.length, 1);
  }

  // ---------------------------------------------------------------------------
  // 4. Extensions, Progress, Privacy Defaults, Activity Filtering & Reports
  // ---------------------------------------------------------------------------
  {
    // Privacy & v2.3 Defaults: Contractor Phone, PAN, Email, Bill Status hidden by default;
    // Combined workDetails & agreementNoDate in PWD standard order; Schedule Status & Physical Progress kept
    assert.equal(register.COLUMN_PRESETS.standard.includes('contractorMobile'), false);
    assert.equal(register.COLUMN_PRESETS.standard.includes('contractorPan'), false);
    assert.equal(register.COLUMN_PRESETS.standard.includes('contractorEmail'), false);
    assert.equal(register.COLUMN_PRESETS.standard.includes('billCategory'), false);
    assert.equal(register.COLUMN_PRESETS.standard.includes('shoSource'), false);
    assert.equal(register.COLUMN_PRESETS.agreement_schedule.includes('contractorMobile'), false);
    assert.equal(register.COLUMN_PRESETS.agreement_schedule.includes('contractorEmail'), false);
    assert.equal(register.COLUMN_PRESETS.agreement_schedule.includes('shoSource'), false);
    assert.equal(register.COLUMN_PRESETS.sanctions.includes('contractorPan'), false);
    assert.equal(register.COLUMN_PRESETS.sanctions.includes('contractorEmail'), false);
    assert.equal(register.COLUMN_PRESETS.sanctions.includes('billCategory'), false);
    assert.equal(register.COLUMNS.some((c) => c.key === 'shoSource'), false);
    assert.equal(register.COLUMNS.find((c) => c.key === 'totalActiveAmount').label, 'Financial Status');
    assert.deepEqual(register.COLUMN_PRESETS.standard, [
      'slNo',
      'workDetails',
      'constituency',
      'asNoDate',
      'tsNoDate',
      'agreementNoDate',
      'agreedPac',
      'contractorName',
      'shoDate',
      'periodText',
      'completionDate',
      'extendedCompletionDate',
      'scheduleStatus',
      'workStatus',
      'physicalProgress',
      'totalActiveAmount',
    ]);
    assert.ok(register.COLUMN_PRESETS.standard.includes('workDetails'));
    assert.ok(register.COLUMN_PRESETS.standard.includes('agreementNoDate'));
    assert.ok(register.COLUMN_PRESETS.standard.includes('scheduleStatus'));
    assert.ok(register.COLUMN_PRESETS.standard.includes('physicalProgress'));
    assert.ok(register.COLUMN_PRESETS.standard.includes('totalActiveAmount'));
    assert.ok(register.COLUMN_PRESETS.standard.includes('asNoDate'));
    assert.ok(register.COLUMN_PRESETS.standard.includes('tsNoDate'));
    assert.ok(register.COLUMN_PRESETS.standard.includes('extendedCompletionDate'));
    assert.ok(register.COLUMN_PRESETS.standard.includes('workStatus'));

    const rawWorks = [
      {
        fileId: '1',
        fileNumber: 'PWD/BLDG/FL/1/2026',
        subject: 'Work A (2 Extensions)',
        components: [
          {
            estmainid: '1',
            hasEBillStage: true,
            componentLabel: 'General Electrical Work[EST/1]',
            mbookStatus: 'Active',
            bills: [],
          },
        ],
        projectDetails: {
          fetchedAt: '2026-11-22T00:00:00Z',
          extractorVersion: 3,
          constituency: 'ARANMULA',
          asNo: 'AS/1',
          asDate: '15-01-2026',
          tsNo: 'TS/1',
          tsDate: '20-01-2026',
          agreementNo: '10/2026',
          agreementDate: '20-02-2026',
          agreedPac: '500000',
          contractor: { name: 'ALPHA BUILDERS', mobile: '9991112223', pan: 'ABCDE1234F' },
          periodYears: 0,
          periodMonths: 6,
          periodDays: 0,
          periodText: '6 Months',
          shoDate: '25-02-2026',
        },
        userData: {
          workStatus: 'In Progress',
          physicalProgress: 65,
          extensions: [
            { order: 1, extendedDate: '30-09-2026', fineAmount: 1000, orderNo: 'EXT/1' },
            { order: 2, extendedDate: '31-12-2026', fineAmount: 2500, orderNo: 'EXT/2' },
          ],
        },
      },
      {
        fileId: '2',
        fileNumber: 'PWD/BLDG/FL/2/2026',
        subject: 'Work B (Multi-Activity + M-Book Closed)',
        components: [
          {
            estmainid: '2',
            hasEBillStage: true,
            componentLabel: 'General Electrical Work[EST/2A]',
            mbookStatus: 'Closed',
            bills: [{ billTypeAndNo: 'Final', status: 'Pending', grandTotal: '200000' }],
            details: { asNo: 'AS/2A', asDate: '10-12-2025', tsNo: 'TS/2A', tsDate: '12-12-2025' },
          },
          {
            estmainid: null,
            hasEBillStage: false,
            hasEmbook: true,
            componentLabel: 'Electrical AC Work[EST/2B]',
            mbookStatus: 'Closed',
            bills: [],
            details: { asNo: 'AS/2B', asDate: '15-12-2025' },
          },
        ],
        projectDetails: {
          fetchedAt: '2026-11-22T00:00:00Z',
          extractorVersion: 3,
          constituency: 'KONNI',
          asNo: 'AS/2',
          asDate: '10-12-2025',
          tsNo: 'TS/2',
          tsDate: '12-12-2025',
          agreedPac: '1200000',
          contractor: { name: 'BETA ELECTRICALS', mobile: '8881112223', pan: 'ZZZZZ9999Z' },
          periodYears: 0,
          periodMonths: 3,
          periodDays: 0,
          periodText: '3 Months',
          shoDate: '10-01-2026',
        },
        userData: {
          workStatus: 'Testing & Commissioning',
          physicalProgress: 0,
          extensions: [{ order: 1, extendedDate: '30-11-2026', fineAmount: 500 }],
        },
      },
    ];

    const rows = rawWorks.map((w, i) => register.buildRegisterRow(w, i, '22-11-2026'));

    // Completion date uses -1 day rule
    assert.equal(rows[0].completionDate, '24-08-2026'); // 25-02-2026 + 6m - 1d
    assert.equal(rows[1].completionDate, '09-04-2026'); // 10-01-2026 + 3m - 1d

    // Extensions, fines, and progress
    assert.equal(rows[0].extendedCompletionDate, '31-12-2026');
    assert.equal(rows[0].extensionOrder, 2);
    assert.equal(rows[0].extensionFine, 3500);
    assert.equal(rows[0].workStatus, 'In Progress');
    assert.equal(rows[0].physicalProgress, 65);
    assert.equal(rows[0].scheduleStatusKey, 'ongoing'); // extended date is 31-12-2026 > 22-11-2026
    assert.equal(rows[0].asNoDateText, 'AS/1 (15-01-2026)');

    // Sorting by extendedCompletionDate ascending -> 30-11-2026 before 31-12-2026
    const sortExt = register.sortRegisterRows(rows, 'extendedCompletionDate', 'asc');
    assert.deepEqual(
      sortExt.map((r) => r.fileNumber),
      ['PWD/BLDG/FL/2/2026', 'PWD/BLDG/FL/1/2026']
    );

    // Sorting by physicalProgress ascending -> 0% sorts BEFORE 65%
    const sortProg = register.sortRegisterRows(rows, 'physicalProgress', 'asc');
    assert.deepEqual(
      sortProg.map((r) => r.physicalProgress),
      [0, 65]
    );

    // Filtering by activity & mbook_closed_no_final
    const acRows = register.filterRegisterRows(rows, { activity: 'Electrical AC Work' });
    assert.deepEqual(
      acRows.map((r) => r.fileNumber),
      ['PWD/BLDG/FL/2/2026']
    );
    const mbookClosedRows = register.filterRegisterRows(rows, {
      billCategory: 'mbook_closed_no_final',
    });
    assert.deepEqual(
      mbookClosedRows.map((r) => r.fileNumber),
      ['PWD/BLDG/FL/2/2026']
    );

    // Report HTML: grouped AS/TS, Contractor PAN/Mobile omitted when not selected,
    // expandable activity rows included WITHOUT double-counting totals!
    const reportHtml = register.buildReportHtml({
      title: 'V2.1 Activity Report',
      rows,
      selectedKeys: [
        'slNo',
        'fileNumber',
        'subject',
        'asNoDate',
        'tsNoDate',
        'agreedPac',
        'contractorName',
        'extendedCompletionDate',
        'workStatus',
        'physicalProgress',
      ],
      filterSummary: 'All Works',
      sortSummary: 'Default',
      includeActivities: true,
      activityFilter: 'all',
    });
    assert.ok(reportHtml.includes('V2.1 Activity Report'));
    assert.ok(reportHtml.includes('AS/1'));
    assert.ok(reportHtml.includes('15-01-2026'));
    assert.ok(reportHtml.includes('↳ Electrical AC Work'));
    assert.ok(!reportHtml.includes('9991112223')); // Phone hidden unless selected
    assert.ok(!reportHtml.includes('ABCDE1234F')); // PAN hidden unless selected
    // Total Agreed PAC = 5,00,000 + 12,00,000 = 17,00,000.00 (child activity rows MUST NOT double count!)
    assert.ok(reportHtml.includes('₹17,00,000.00'));
  }

  // ---------------------------------------------------------------------------
  // 5. v2.2.0: 14166/2026 Partial-Final Non-Composite Fix & DPR Stub Handling
  // ---------------------------------------------------------------------------
  {
    const completePd = {
      fetchedAt: '2026-11-22T00:00:00Z',
      extractorVersion: 3,
      constituency: 'ARANMULA',
      asNo: 'AS/14166',
      tsNo: 'TS/14166',
      tsAmount: '400000',
      periodYears: 0,
      periodMonths: 1,
      periodDays: 0,
      periodText: '1 Month',
      shoDate: '20-08-2026',
      contractor: { name: 'XAVIER JOSEPH' },
      isUrgentPreAgreement: true,
      hasLoa: false,
    };

    // Real 14166/2026 after Act 1 Final Bill is terminally submitted to EMILI while Act 2 has active M-Book
    const w14166EmiliAct1 = {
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
          bills: [
            {
              billTypeAndNo: 'PWD/BLDG/EB/14166/2026_6_1_1_Final',
              status: 'Submitted to EMILI',
              grandTotal: '314452',
            },
          ],
          details: { ...completePd, tsAmount: '350000', negotiatedRate: '(-)0' },
        },
        {
          estmainid: null,
          hasEBillStage: false,
          hasEmbook: true,
          hasPostTender: true,
          mbookActivityId: '2615592',
          componentLabel: 'Electrical AC Work[PWD/BLDG/EST/14166/2026_13_1_1]',
          mbookStatus: 'Active',
          bills: [],
          details: { ...completePd, tsAmount: '250000', shoDate: '01-11-2026', periodMonths: 1, periodText: '1 Month' },
        },
      ],
      projectDetails: completePd,
    };

    const sum14166 = extractor.analyzeWorkRecord(w14166EmiliAct1);
    assert.equal(sum14166.trackableCompCount, 2);
    assert.equal(sum14166.finalizedTrackableCompCount, 1);
    assert.equal(sum14166.isFullyFinalized, false);
    assert.equal(sum14166.hasPartialFinal, true);
    assert.equal(sum14166.hasFinal, false);
    assert.equal(sum14166.categoryKey, 'partial_final');
    assert.equal(sum14166.label, 'Partial Final (1/2)');
    // MUST NOT auto-archive while Electrical AC Work is unfinalized!
    assert.equal(db.isWorkArchivable(w14166EmiliAct1, sum14166), false);

    // Activity-wise scope routing: Active shows ONLY Electrical AC Work; Finalized/EMILI shows General Electrical Work
    const activeActRows = register.buildActivityRegisterRows([w14166EmiliAct1], 'active', '22-11-2026');
    assert.equal(activeActRows.length, 1);
    assert.equal(activeActRows[0].activityName, 'Electrical AC Work');
    assert.equal(activeActRows[0].isMbookOpen, true);

    const archActRows = register.buildActivityRegisterRows([w14166EmiliAct1], 'archived', '22-11-2026');
    assert.equal(archActRows.length, 1);
    assert.equal(archActRows[0].activityName, 'General Electrical Work');

    // DPR-only superseded stub (e.g., 11051/2024 _6_1_1) does NOT block auto-archival of finalized execution activity
    const w11051 = {
      fileId: '11051',
      fileNumber: 'PWD/BLDG/FL/11051/2024',
      components: [
        {
          estmainid: '9001',
          hasEBillStage: true,
          hasEmbook: true,
          componentLabel: 'General Electrical Work[PWD/BLDG/EST/11051/2024_6_2_1]',
          mbookStatus: 'Closed',
          bills: [{ billTypeAndNo: '1-Final', status: 'Submitted to EMILI', grandTotal: '120000' }],
        },
        {
          estmainid: null,
          hasEBillStage: false,
          hasEmbook: false,
          hasPostTender: false,
          hasPreTender: false,
          componentLabel: 'General Electrical Work[PWD/BLDG/EST/11051/2024_6_1_1]',
          stageName: 'DPR',
          bills: [],
        },
      ],
      projectDetails: { ...completePd, hasLoa: true, agreementNo: '50/2024' },
    };
    const sum11051 = extractor.analyzeWorkRecord(w11051);
    assert.equal(sum11051.trackableCompCount, 1);
    assert.equal(sum11051.isFullyFinalized, true);
    assert.equal(db.isWorkArchivable(w11051, sum11051), true);
  }
}
