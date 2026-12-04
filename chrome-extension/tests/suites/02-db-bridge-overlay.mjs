import { createContentScriptVm } from '../helpers/dom-shim.mjs';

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
  // 6. v2.2.0: Activity-Wise Composite Rules & Per-Report Exclusions
  // ---------------------------------------------------------------------------
  {
    const pdBase = {
      fetchedAt: '2026-11-22T00:00:00Z',
      extractorVersion: 3,
      constituency: 'KONNI',
      asNo: 'AS/COMP',
      tsNo: 'TS/COMP',
      tsAmount: '2000000',
      agreedPac: '2000000',
      negotiatedRate: '(+)0',
      shoDate: '01-06-2026',
      periodMonths: 12,
      periodText: '1 Year',
      contractor: { name: 'COMP BUILDERS' },
    };

    // A. Composite work WITHOUT Final Bill: shows Civil & Electrical components, omits empty Composite Final shell, deduplicates Agreed PAC
    const wCompOngoing = {
      fileId: '1846',
      fileNumber: 'PWD/BLDG/FL/1846/2023',
      subject: 'District Jail Phase 2',
      components: [
        {
          estmainid: '101',
          hasEBillStage: true,
          hasEmbook: true,
          workGroup: 'Phase 2',
          componentLabel: 'Composite Civil Work[EST/1846_9_1_1]',
          mbookStatus: 'Active',
          bills: [{ billTypeAndNo: 'Part-1', status: 'Submitted to EMILI', grandTotal: '500000' }],
          details: pdBase,
        },
        {
          estmainid: '102',
          hasEBillStage: true,
          hasEmbook: true,
          workGroup: 'Phase 2',
          componentLabel: 'Composite Electrical Work[EST/1846_17_1_1]',
          mbookStatus: 'Active',
          bills: [],
          details: pdBase,
        },
        {
          estmainid: '103',
          hasEBillStage: true,
          workGroup: 'Phase 2',
          componentLabel: 'Composite Final Component[EST/1846_23_2_1]',
          bills: [],
          details: pdBase,
        },
      ],
      projectDetails: pdBase,
    };
    const compOngoingActRows = register.buildActivityRegisterRows([wCompOngoing], 'active', '22-11-2026');
    assert.deepEqual(
      compOngoingActRows.map((r) => r.activityName),
      ['Composite Civil Work', 'Composite Electrical Work']
    );

    const compReportHtml = register.buildReportHtml({
      title: 'Activity Composite Ongoing',
      rows: compOngoingActRows,
      selectedKeys: ['slNo', 'fileNumber', 'subject', 'activityName', 'agreedPac', 'totalActiveAmount'],
      viewMode: 'activity',
    });
    // Agreed PAC 20,00,000 MUST NOT double-count to 40,00,000 across Civil + Electrical!
    assert.ok(compReportHtml.includes('₹20,00,000.00'));
    assert.ok(!compReportHtml.includes('₹40,00,000.00'));

    // B. Composite work WITH Composite Final Bill (13252/2022 pattern):
    // Sibling Final bills (Passed/Pending) MUST merge into Composite Final Component,
    // Activity-wise MUST show ONLY Composite Final Component with cumulative Part + Final total!
    const wCompFinalized = {
      fileId: '13252',
      fileNumber: 'PWD/BLDG/FL/13252/2022',
      subject: 'FHC Chittar',
      components: [
        {
          estmainid: '201',
          hasEBillStage: true,
          workGroup: 'FHC',
          componentLabel: 'Composite Civil Work[EST/13252_9_1_1]',
          bills: [
            { billTypeAndNo: '1-CIVIL-Part-1', status: 'Submitted for Payment (Non EMLI)', grandTotal: '400000' },
            { billTypeAndNo: 'Final', status: 'Passed', grandTotal: '600000' },
          ],
          details: pdBase,
        },
        {
          estmainid: '202',
          hasEBillStage: true,
          workGroup: 'FHC',
          componentLabel: 'Composite Electrical Work[EST/13252_17_1_1]',
          bills: [{ billTypeAndNo: 'Final', status: 'Pending', grandTotal: '200000' }],
          details: pdBase,
        },
        {
          estmainid: '203',
          hasEBillStage: true,
          workGroup: 'FHC',
          componentLabel: 'Composite Final Component[EST/13252_23_2_1]',
          bills: [{ billTypeAndNo: 'Final', status: 'Submitted for Payment (Non EMLI)', grandTotal: '800000' }],
          details: pdBase,
        },
      ],
      projectDetails: pdBase,
    };
    const sum13252 = extractor.analyzeWorkRecord(wCompFinalized);
    assert.equal(sum13252.isFullyFinalized, true);
    assert.equal(sum13252.totalActiveAmount, 1200000); // Part-1 (4L) + Composite Final (8L); sibling Passed/Pending Finals merged!
    assert.equal(db.isWorkArchivable(wCompFinalized, sum13252), true);

    const compFinalActRows = register.buildActivityRegisterRows([wCompFinalized], 'archived', '22-11-2026');
    assert.equal(compFinalActRows.length, 1);
    assert.equal(compFinalActRows[0].activityName, 'Composite Final Component');
    assert.equal(compFinalActRows[0].totalActiveAmount, 1200000);

    // C. Per-Report Exclusions: excluded activity is omitted, Sl No renumbered 1..N, totals adjusted
    const exclKey = compOngoingActRows[0].rowKey; // exclude Composite Civil Work (billed 5,00,000)
    const exclCsv = register.generateCsvFromColumns(
      compOngoingActRows,
      ['slNo', 'fileNumber', 'activityName', 'totalActiveAmount'],
      { viewMode: 'activity', excludedKeys: [exclKey] }
    );
    assert.ok(!exclCsv.includes('Composite Civil Work'));
    assert.ok(exclCsv.includes('1,PWD/BLDG/FL/1846/2023,Composite Electrical Work'));

    const exclPdf = register.buildReportHtml({
      title: 'Excluded Check',
      rows: compOngoingActRows,
      selectedKeys: ['slNo', 'fileNumber', 'activityName', 'totalActiveAmount'],
      viewMode: 'activity',
      excludedKeys: [exclKey],
    });
    assert.ok(!exclPdf.includes('Composite Civil Work'));
    assert.ok(exclPdf.includes('1 excluded'));
    assert.ok(!exclPdf.includes('₹5,00,000.00'));
  }

  // ---------------------------------------------------------------------------
  // 7. v2.2.0: Manual Archiving (Work & Activity), Draft Bills & Financial Status
  // ---------------------------------------------------------------------------
  {
    const pdDraft = {
      fetchedAt: '2026-11-22T00:00:00Z',
      extractorVersion: 3,
      constituency: 'ADOOR',
      asNo: 'AS/93',
      tsNo: 'TS/93',
      tsAmount: '1000000',
      negotiatedRate: '(-)10',
      agreedPac: '900000',
      shoDate: '01-08-2026',
      periodMonths: 6,
      periodText: '6 Months',
      contractor: { name: 'DELTA POWER' },
    };

    // Draft Bill exclusion (93188/2021 pattern + Draft Final test)
    const wDraft = {
      fileId: '93188',
      fileNumber: 'PWD/BLDG/FL/93188/2021',
      subject: 'Draft Bill Exclusion Test',
      components: [
        {
          estmainid: '901',
          hasEBillStage: true,
          hasEmbook: true,
          componentLabel: 'General Electrical Work[EST/93188_6_1_1]',
          mbookStatus: 'Active',
          bills: [
            { billTypeAndNo: 'Part-1', status: 'Submitted to EMILI', grandTotal: '450000' },
            { billTypeAndNo: 'Final', status: 'Draft', grandTotal: '450000' },
          ],
        },
      ],
      projectDetails: pdDraft,
    };
    const sumDraft = extractor.analyzeWorkRecord(wDraft);
    assert.equal(sumDraft.totalActiveAmount, 450000); // Draft excluded!
    assert.equal(sumDraft.isFullyFinalized, false); // Draft Final DOES NOT finalize work!
    assert.equal(sumDraft.hasFinal, false);
    assert.equal(sumDraft.draftCount, 1);

    // Negotiated Rate parsing & Adjusted TS Financial Status (%)
    assert.equal(extractor.parseNegotiatedRatePct('(+)0'), 0);
    assert.equal(extractor.parseNegotiatedRatePct('(+)5.25'), 5.25);
    assert.equal(extractor.parseNegotiatedRatePct('(-)10.5'), -10.5);
    assert.equal(extractor.parseNegotiatedRatePct('8.5% below'), -8.5);
    assert.equal(extractor.parseNegotiatedRatePct('3% above'), 3);
    assert.equal(extractor.parseNegotiatedRatePct('at par'), 0);

    const fin = extractor.computeFinancialStatus(450000, {
      tsAmount: '1000000',
      negotiatedRate: '(-)10',
    });
    assert.equal(fin.adjustedTsAmount, 900000);
    assert.equal(fin.pct, 50);

    const draftRow = register.buildRegisterRow(wDraft, 0, '22-11-2026');
    assert.equal(draftRow.adjustedTsAmount, 900000);
    assert.equal(draftRow.financialPct, 50);

    // Manual Archive (Activity-level & Work-level preservation across merge)
    const wManual = {
      fileId: '555',
      fileNumber: 'PWD/BLDG/FL/555/2026',
      subject: 'Cancelled Activity Work',
      components: [
        {
          estmainid: '5551',
          hasEBillStage: true,
          componentLabel: 'General Electrical Work[EST/555_6_1_1]',
          bills: [{ billTypeAndNo: 'Final', status: 'Submitted to EMILI', grandTotal: '100000' }],
        },
        {
          estmainid: null,
          hasEBillStage: false,
          hasEmbook: true,
          componentLabel: 'Electrical AC Work[EST/555_13_1_1]',
          mbookStatus: 'Active',
          bills: [],
        },
      ],
      projectDetails: pdDraft,
      userData: {
        activityOverrides: {
          'EST/555_13_1_1': {
            manualArchive: { archived: true, reason: 'Abandoned by client', archivedAt: '2026-11-20T10:00:00Z' },
          },
        },
      },
    };
    const sumManual = extractor.analyzeWorkRecord(wManual);
    assert.equal(sumManual.hasAnyManualArchive, true);
    assert.equal(sumManual.isFullyManuallyArchived, false);
    assert.equal(sumManual.isFullyFinalized, true); // Only non-archived activity is finalized
    assert.equal(db.isWorkArchivable(wManual, sumManual), true);

    const manArchActRows = register.buildActivityRegisterRows([wManual], 'manually_archived', '22-11-2026');
    assert.equal(manArchActRows.length, 1);
    assert.equal(manArchActRows[0].activityName, 'Electrical AC Work');
    assert.equal(manArchActRows[0].manualArchiveReason, 'Abandoned by client');

    const mergedManual = db.mergeImportedRecord(wManual, { ...wManual, userData: undefined });
    assert.equal(mergedManual.userData.activityOverrides['EST/555_13_1_1'].manualArchive.reason, 'Abandoned by client');
  }

  // ---------------------------------------------------------------------------
  // 8. v2.2.0: 0-150% Period Progress Bar, Open M-Book >= 75% & Milestone History
  // ---------------------------------------------------------------------------
  {
    // Period: 01-01-2026 + 100d - 1d => 10-04-2026 (span 99 days; let's use 01-01-2026 to 11-04-2026 = 100 days exact)
    const pGreen = extractor.computePeriodProgress({
      shoDate: '01-01-2026',
      completionDate: '11-04-2026',
      isFinalized: false,
      isManuallyArchived: false,
      isMbookClosed: false,
      referenceTodayDmy: '10-02-2026', // 40 days / 100 = 40%
    });
    assert.equal(pGreen.pct, 40);
    assert.equal(pGreen.remainingPct, 60);
    assert.equal(pGreen.zone, 'green');
    assert.equal(pGreen.reached75, false);

    const pYellow = extractor.computePeriodProgress({
      shoDate: '01-01-2026',
      completionDate: '11-04-2026',
      referenceTodayDmy: '02-03-2026', // 60 days = 60%
    });
    assert.equal(pYellow.pct, 60);
    assert.equal(pYellow.zone, 'yellow');
    assert.equal(pYellow.reached75, false);

    const pOrange = extractor.computePeriodProgress({
      shoDate: '01-01-2026',
      completionDate: '11-04-2026',
      referenceTodayDmy: '27-03-2026', // 85 days = 85%
    });
    assert.equal(pOrange.pct, 85);
    assert.equal(pOrange.zone, 'orange');
    assert.equal(pOrange.reached75, true);

    const pRed125 = extractor.computePeriodProgress({
      shoDate: '01-01-2026',
      completionDate: '11-04-2026',
      referenceTodayDmy: '06-05-2026', // 125 days = 125%
    });
    assert.equal(pRed125.pct, 125);
    assert.equal(pRed125.excessPct, 25);
    assert.equal(pRed125.zone, 'red');
    assert.equal(pRed125.barFillPct, 83.3);

    const pRed180 = extractor.computePeriodProgress({
      shoDate: '01-01-2026',
      completionDate: '11-04-2026',
      referenceTodayDmy: '30-06-2026', // 180 days = 180%, capped at 150% full bar
    });
    assert.equal(pRed180.pct, 180);
    assert.equal(pRed180.barFillPct, 100);

    // Suppressed on finalized, manually archived, or M-Book closed components
    assert.equal(
      extractor.computePeriodProgress({
        shoDate: '01-01-2026',
        completionDate: '11-04-2026',
        isFinalized: true,
        referenceTodayDmy: '27-03-2026',
      }),
      null
    );
    assert.equal(
      extractor.computePeriodProgress({
        shoDate: '01-01-2026',
        completionDate: '11-04-2026',
        isMbookClosed: true,
        referenceTodayDmy: '27-03-2026',
      }),
      null
    );

    // Filter: Open M-Book >= 75% Period
    const mkMbookWork = (fid, mbookStatus, shoDate, periodMonths) => ({
      fileId: fid,
      fileNumber: `PWD/BLDG/FL/${fid}/2026`,
      subject: `Work ${fid}`,
      components: [
        {
          estmainid: null,
          hasEBillStage: false,
          hasEmbook: true,
          mbookActivityId: `mb_${fid}`,
          componentLabel: `General Electrical Work[EST/${fid}]`,
          mbookStatus,
          bills: [],
        },
      ],
      projectDetails: {
        fetchedAt: '2026-11-22T00:00:00Z',
        extractorVersion: 3,
        constituency: 'KONNI',
        asNo: `AS/${fid}`,
        tsNo: `TS/${fid}`,
        tsAmount: '500000',
        shoDate,
        periodMonths,
        periodText: `${periodMonths} Months`,
        contractor: { name: 'TEST' },
      },
    });

    // On 22-11-2026: 01-08-2026 + 4m - 1d = 30-11-2026 -> 113 / 121 = 93.4% (>= 75%!)
    const wOpenOver75 = mkMbookWork('701', 'Active', '01-08-2026', 4);
    const wClosedOver75 = mkMbookWork('702', 'Closed', '01-08-2026', 4);
    // On 22-11-2026: 01-10-2026 + 6m - 1d = 31-03-2027 -> 52 / 181 = 28.7% (< 75%!)
    const wOpenUnder75 = mkMbookWork('703', 'Active', '01-10-2026', 6);

    const actList = register.buildActivityRegisterRows(
      [wOpenOver75, wClosedOver75, wOpenUnder75],
      'active',
      '22-11-2026'
    );
    const m75 = register.filterRegisterRows(actList, { openMbook75: true });
    assert.deepEqual(
      m75.map((r) => r.fileNumber),
      ['PWD/BLDG/FL/701/2026']
    );

    // Report HTML renders plain completion date WITHOUT progress bar badge in Report Generator
    const m75Html = register.buildReportHtml({
      title: 'Due Progress Report',
      rows: m75,
      selectedKeys: ['slNo', 'workDetails', 'agreementNoDate', 'completionDate', 'scheduleStatus', 'physicalProgress'],
      viewMode: 'activity',
    });
    assert.equal(m75Html.includes('p3h-due-bar-badge'), false);
    assert.ok(m75Html.includes('30-11-2026'));
    assert.ok(m75Html.includes('Due in 8d'));
    assert.ok(m75Html.includes('File No, Work Name &amp; Activity'));
    assert.ok(m75Html.includes('Agreement No. &amp; Date'));

    // Timestamped Milestone Chronology
    let hist = [];
    hist = db.appendProgressHistoryEntry(hist, {
      workStatus: 'Site Handed Over',
      physicalProgress: 10,
      remarks: 'Initial layout',
      timestamp: '2026-09-01T09:30:00.000Z',
    });
    hist = db.appendProgressHistoryEntry(hist, {
      workStatus: 'Wiring Completed',
      physicalProgress: 65,
      remarks: 'Main DB installed',
      timestamp: '2026-10-15T14:15:00.000Z',
    });
    assert.equal(hist.length, 2);
    assert.ok(hist[0].timestamp < hist[1].timestamp);
    const summaryStr = db.formatProgressTimelineSummary(hist);
    assert.ok(summaryStr.includes('Site Handed Over'));
    assert.ok(summaryStr.includes('65%'));
    const timelineHtml = register.renderMilestoneTimelineHtml(hist, { allowDelete: true });
    assert.ok(timelineHtml.includes('p3h-milestone-timeline'));
    assert.ok(timelineHtml.includes('+55%'));
    assert.ok(timelineHtml.includes('Main DB installed'));

    const mergedHist = db.mergeProgressHistories(hist, [
      {
        id: 'extra_1',
        timestamp: '2026-11-01T11:00:00.000Z',
        workStatus: 'Testing & Commissioning',
        physicalProgress: 90,
        remarks: 'Megger test OK',
      },
    ]);
    assert.equal(mergedHist.length, 3);
  }

  // ---------------------------------------------------------------------------
  // 9. v2.3.0: Deactivated DPR Hiding, Composite Due Dedup, Multi-Select Filters & Custom Order
  // ---------------------------------------------------------------------------
  {
    const pdBase = {
      fetchedAt: '2026-11-22T00:00:00Z',
      extractorVersion: 3,
      constituency: 'PATHANAMTHITTA',
      asNo: 'AS/97721',
      asDate: '10-08-2021',
      tsNo: 'TS/97721',
      tsDate: '20-08-2021',
      agreementNo: '45/2021-22',
      agreementDate: '01-09-2021',
      agreedPac: '1500000',
      shoDate: '10-09-2021',
      periodMonths: 6,
      periodText: '6 Months',
      contractor: { name: 'ABC ELECTRIFICATION', email: 'secret@example.com' },
    };

    // A. PWD/BLDG/FL/97721/2021: deactivated DPR (_14_1_1) must be excluded alongside active execution components
    const w97721 = {
      fileId: '210841397722',
      fileNumber: 'PWD/BLDG/FL/97721/2021',
      subject: 'RIDF XXIV - GHSS Kadamanitta',
      components: [
        {
          estmainid: '21384489',
          hasEBillStage: true,
          hasPostTender: true,
          componentLabel: 'General Electrical Work-2[PWD/BLDG/EST/97721/2021_6_2_2]',
          bills: [{ billTypeAndNo: 'Final', status: 'Submitted for Payment (Non EMLI)', grandTotal: '62390' }],
          details: pdBase,
        },
        {
          estmainid: '211597730',
          hasEBillStage: true,
          hasPostTender: true,
          componentLabel: 'General Electrical Work[PWD/BLDG/EST/97721/2021_6_1]',
          bills: [{ billTypeAndNo: 'Final', status: 'Submitted for Payment (Non EMLI)', grandTotal: '1063195' }],
          details: pdBase,
        },
        {
          estmainid: '21999999',
          hasEBillStage: true,
          hasPostTender: true,
          componentLabel: 'Electrical Fire Fighting Work-1[PWD/BLDG/EST/97721/2021_14_2_2]',
          bills: [],
          mbookStatus: 'Active',
          details: { ...pdBase, constituency: 'KONNI', contractor: { name: 'FIRE SYSTEMS' } },
        },
        {
          estmainid: null,
          hasEBillStage: false,
          hasEmbook: false,
          hasSiteHandover: false,
          hasPostTender: false,
          hasPreTender: false,
          stageName: 'DPR',
          componentLabel: 'Electrical Fire Fighting Work[PWD/BLDG/EST/97721/2021_14_1_1]',
          bills: [],
        },
      ],
      projectDetails: pdBase,
    };
    const sum97721 = extractor.analyzeWorkRecord(w97721);
    assert.equal(sum97721.isCompositeWork, false);
    assert.equal(sum97721.activities.length, 3);
    assert.equal(
      sum97721.activities.some((a) => a.estimateCode === 'PWD/BLDG/EST/97721/2021_14_1_1'),
      false
    );
    assert.equal(
      sum97721.components.find((c) => c.estimateCode === 'PWD/BLDG/EST/97721/2021_14_1_1').isDeactivatedDpr,
      true
    );
    assert.deepEqual(sum97721.activityNames, [
      'General Electrical Work-2',
      'General Electrical Work',
      'Electrical Fire Fighting Work-1',
    ]);
    const act97721All = register.buildActivityRegisterRows([w97721], 'all', '22-11-2026');
    assert.equal(act97721All.length, 3);
    assert.equal(
      act97721All.some((r) => r.estimateCode === 'PWD/BLDG/EST/97721/2021_14_1_1'),
      false
    );

    // Legitimate DPR-only work retains its DPR component when no execution components exist
    const wPureDpr = {
      fileId: '999001',
      fileNumber: 'PWD/BLDG/FL/999/2026',
      subject: 'New DPR Work Only',
      components: [
        {
          estmainid: null,
          hasEBillStage: false,
          hasEmbook: false,
          stageName: 'DPR',
          componentLabel: 'General Electrical Work[PWD/BLDG/EST/999/2026_6_1_1]',
          bills: [],
        },
      ],
      projectDetails: { fetchedAt: '2026-11-22T00:00:00Z', extractorVersion: 3, constituency: 'ADOOR' },
    };
    const sumPureDpr = extractor.analyzeWorkRecord(wPureDpr);
    assert.equal(sumPureDpr.categoryKey, 'dpr');
    assert.equal(sumPureDpr.activities.length, 1);

    // B. PWD/BLDG/FL/94274/2021: composite work flag + deduplicated activeDueItems + deactivated DPR omitted
    const w94274 = {
      fileId: '210640994275',
      fileNumber: 'PWD/BLDG/FL/94274/2021',
      subject: 'GOVERNMENT L P SCHOOL VALLICODE',
      components: [
        {
          estmainid: '22218984',
          hasEBillStage: true,
          hasEmbook: true,
          workGroup: 'LPS Vallicode',
          componentLabel: 'Composite Civil Work[PWD/BLDG/EST/94274/2021_9_1_1]',
          mbookStatus: 'Active',
          bills: [{ billTypeAndNo: 'Part-1', status: 'Submitted to EMILI', grandTotal: '1506592' }],
          details: { ...pdBase, shoDate: '01-08-2026', periodMonths: 12, periodText: '1 Year' },
        },
        {
          estmainid: '22218985',
          hasEBillStage: true,
          hasEmbook: true,
          workGroup: 'LPS Vallicode',
          componentLabel: 'Composite Electrical Work[PWD/BLDG/EST/94274/2021_17_1_1]',
          mbookStatus: 'Active',
          bills: [],
          details: { ...pdBase, shoDate: '01-08-2026', periodMonths: 12, periodText: '1 Year' },
        },
        {
          estmainid: '22218986',
          hasEBillStage: true,
          workGroup: 'LPS Vallicode',
          componentLabel: 'Composite Final Component[PWD/BLDG/EST/94274/2021_23_2_1]',
          mbookStatus: 'Active',
          bills: [],
          details: { ...pdBase, shoDate: '01-08-2026', periodMonths: 12, periodText: '1 Year' },
        },
        {
          estmainid: null,
          hasEBillStage: false,
          stageName: 'DPR',
          workGroup: 'LPS Vallicode',
          componentLabel: 'General Civil Work-1[PWD/BLDG/EST/94274/2021_5_1]',
          bills: [],
        },
        {
          estmainid: null,
          hasEBillStage: false,
          stageName: 'DPR',
          workGroup: 'LPS Vallicode',
          componentLabel: 'Composite Primary Component[PWD/BLDG/EST/94274/2021_23_1_1]',
          bills: [],
        },
      ],
      projectDetails: { ...pdBase, shoDate: '01-08-2026', periodMonths: 12, periodText: '1 Year' },
    };
    const sum94274 = extractor.analyzeWorkRecord(w94274);
    assert.equal(sum94274.isCompositeWork, true);
    assert.equal(sum94274.activities.length, 3);
    assert.equal(
      sum94274.activities.some((a) => a.activityName === 'General Civil Work-1'),
      false
    );
    const row94274 = register.buildRegisterRow(w94274, 0, '22-11-2026');
    assert.equal(row94274.activeDueItems.length, 1);

    // C. Multi-activity non-composite 14166/2026 has isCompositeWork === false
    const w14166NonComp = {
      fileId: '2661614167',
      fileNumber: 'PWD/BLDG/FL/14166/2026',
      subject: 'VVIP Visit - Rest House Aranmula',
      components: [
        {
          estmainid: '2615630',
          hasEBillStage: true,
          hasEmbook: true,
          componentLabel: 'General Electrical Work[PWD/BLDG/EST/14166/2026_6_1_1]',
          bills: [{ billTypeAndNo: 'Final', status: 'Pending', grandTotal: '314452' }],
          details: pdBase,
        },
        {
          estmainid: null,
          hasEBillStage: false,
          hasEmbook: true,
          componentLabel: 'Electrical AC Work[PWD/BLDG/EST/14166/2026_13_1_1]',
          mbookStatus: 'Closed',
          bills: [],
          details: pdBase,
        },
      ],
      projectDetails: pdBase,
    };
    assert.equal(extractor.analyzeWorkRecord(w14166NonComp).isCompositeWork, false);

    // D. Multi-select filters (Activity, Constituency, Bill Category, Schedule Status)
    const multiRows = register.buildActivityRegisterRows([w97721, wPureDpr], 'all', '22-11-2026');
    const filteredTwoActs = register.filterRegisterRows(multiRows, {
      activity: ['General Electrical Work-2', 'Electrical Fire Fighting Work-1'],
    });
    assert.deepEqual(
      filteredTwoActs.map((r) => r.activityName),
      ['General Electrical Work-2', 'Electrical Fire Fighting Work-1']
    );

    const filteredTwoLacs = register.filterRegisterRows(multiRows, {
      constituency: ['KONNI', 'ADOOR'],
    });
    assert.deepEqual(
      filteredTwoLacs.map((r) => r.constituency),
      ['KONNI', 'ADOOR']
    );

    const filteredTwoCats = register.filterRegisterRows(multiRows, {
      billCategory: ['final', 'dpr'],
    });
    assert.equal(filteredTwoCats.length, 3);

    const filteredTwoScheds = register.filterRegisterRows(multiRows, {
      scheduleStatus: ['overdue', 'no_date'],
    });
    assert.deepEqual(
      filteredTwoScheds.map((r) => r.activityName),
      ['Electrical Fire Fighting Work-1', 'General Electrical Work']
    );

    // E. Combined columns, hidden Contractor Email, and Custom Column Order in CSV & Report HTML
    const customCols = ['contractorName', 'agreementNoDate', 'workDetails', 'slNo'];
    assert.deepEqual(
      register.getEffectiveColumnsForView(customCols, 'activity', 'active'),
      customCols
    );
    const customCsv = register.generateCsvFromColumns(filteredTwoActs, customCols, {
      viewMode: 'activity',
    });
    const csvLines = customCsv.split('\r\n');
    assert.equal(
      csvLines[0],
      'Contractor Name,Agreement No. & Date,"File No, Work Name & Activity",Sl No'
    );
    assert.ok(csvLines[1].startsWith('ABC ELECTRIFICATION,45/2021-22 (01-09-2021)'));
    assert.ok(!customCsv.includes('secret@example.com'));

    const customReportHtml = register.buildReportHtml({
      title: 'Custom Order Test',
      rows: filteredTwoActs,
      selectedKeys: customCols,
      viewMode: 'activity',
    });
    const idxCtr = customReportHtml.indexOf('<th>Contractor Name</th>');
    const idxAgmt = customReportHtml.indexOf('<th>Agreement No. &amp; Date</th>');
    const idxWork = customReportHtml.indexOf('<th>File No, Work Name &amp; Activity</th>');
    const idxSl = customReportHtml.indexOf('Sl No</th>');
    assert.ok(idxCtr > 0 && idxCtr < idxAgmt && idxAgmt < idxWork && idxWork < idxSl);
    assert.ok(customReportHtml.includes('45/2021-22'));
    assert.ok(customReportHtml.includes('01-09-2021'));
    assert.ok(!customReportHtml.includes('secret@example.com'));
  }

  // ---------------------------------------------------------------------------
  // 10. v2.4.0 Audit Regressions, DPR Deactivation & MV3 Isolation Contracts
  // ---------------------------------------------------------------------------
  {
    const fs = require('node:fs');
    const path = require('node:path');
    const { fileURLToPath } = require('node:url');

    // A. Object.freeze API immutability
    assert.equal(Object.isFrozen(db), true);
    assert.equal(Object.isFrozen(extractor), true);
    assert.equal(Object.isFrozen(register), true);
    assert.equal(Object.isFrozen(overlay), true);

    // B. XSS HTML escaping (including single-quote) & CSV formula injection protection
    assert.equal(db.escapeHtml(`<script>"'&`), '&lt;script&gt;&quot;&#39;&amp;');
    assert.equal(db.csvEscape('=SUM(A1:A2)'), "'=SUM(A1:A2)");
    assert.equal(db.csvEscape('+1234'), "'+1234");
    assert.equal(db.csvEscape('-cmd'), "'-cmd");
    assert.equal(db.csvEscape('@cmd'), "'@cmd");
    assert.equal(db.csvEscape('\t=bad'), "'\t=bad");
    assert.equal(db.csvEscape(-500), '-500');
    assert.equal(db.csvEscape('a,b'), '"a,b"');

    // C. Prototype-pollution & schema-bounds defense in db.sanitizeWorkRecord
    const maliciousPayload = JSON.parse(
      '{"fileId":"777123","fileNumber":"PWD/BLDG/FL/777/2026","subject":"Test Work","__proto__":{"polluted":true},"components":[{"componentLabel":"Act 1[EST/1]","__proto__":{"polluted":true},"bills":[{"billTypeAndNo":"Part-1","__proto__":{"polluted":true}}],"details":{"asNo":"AS/1","contractor":{"name":"CTR","__proto__":{"polluted":true}}}}],"projectDetails":{"__proto__":{"polluted":true},"constituency":"KONNI"},"userData":{"workStatus":"OK","activityOverrides":{"__proto__":{"workStatus":"EVIL"}}}}'
    );
    const sanitized = db.sanitizeWorkRecord(maliciousPayload, '2026-11-22T00:00:00Z');
    assert.equal(({}).polluted, undefined);
    assert.equal(Object.hasOwn(sanitized, '__proto__'), false);
    assert.equal(Object.hasOwn(sanitized.components[0], '__proto__'), false);
    assert.equal(Object.hasOwn(sanitized.components[0].bills[0], '__proto__'), false);
    assert.equal(Object.hasOwn(sanitized.components[0].details.contractor, '__proto__'), false);
    assert.equal(Object.hasOwn(sanitized.userData.activityOverrides, '__proto__'), false);
    assert.equal(Number.isNaN(db.parseSafeNumber('not-a-number')), true);
    assert.equal(db.parseSafeNumber('12,345.50'), 12345.5);

    // D. C-01 Root Cause: PWD/BLDG/EST/11051/2024_6_1_1 deactivated DPR in mixed side menu & ancestral deactivation
    const deactivatedMenuHtml = `
      <ul id="pt-side-menu-full">
        <li>
          <span>Main Building</span>
          <ul>
            <li>
              <span>General Civil Work[PWD/BLDG/EST/11051/2024_5_1_1]</span>
              <ul>
                <li><a onclick="call_basicestimation('tok','11051001')">DPR</a></li>
                <li><a onclick="callposttender('tok','11051001')">post-Tender1</a>
                  <ul>
                    <li><a onclick="callebill('11051009')">e-Bills</a></li>
                  </ul>
                </li>
              </ul>
            </li>
            <li title="Deactivated">
              <del><span>General Electrical Work[PWD/BLDG/EST/11051/2024_6_1_1]</span></del>
              <ul>
                <li><a onclick="call_basicestimation('tok','11051002')">DPR</a></li>
              </ul>
            </li>
          </ul>
        </li>
      </ul>
    `;
    const deactStruct = extractor.parseSideMenuStructure(parseMiniHtml(deactivatedMenuHtml));
    assert.equal(deactStruct.components.length, 2);
    const actComp = deactStruct.components.find((c) => c.estimateCode.endsWith('_5_1_1'));
    const deactDpr = deactStruct.components.find((c) => c.estimateCode.endsWith('_6_1_1'));
    assert.equal(actComp.isDeactivated, false);
    assert.equal(deactDpr.isDeactivated, true);
    assert.equal(deactDpr.stageName, 'DPR');

    const mixedWork11051 = {
      fileId: '11051',
      fileNumber: 'PWD/BLDG/FL/11051/2024',
      subject: 'Mixed Deactivated DPR + Final Work',
      components: [
        {
          ...actComp,
          mbookStatus: 'Closed',
          bills: [{ billTypeAndNo: 'Final', status: 'Submitted to EMILI', grandTotal: '500000' }],
          details: {
            constituency: 'KONNI',
            asNo: 'AS/11051',
            tsNo: 'TS/11051',
            shoDate: '01-01-2025',
            periodMonths: 6,
            contractor: { name: 'ABC' },
          },
        },
        {
          ...deactDpr,
          bills: [],
        },
      ],
      projectDetails: {
        fetchedAt: '2026-11-22T00:00:00Z',
        extractorVersion: 3,
        constituency: 'KONNI',
        asNo: 'AS/11051',
        tsNo: 'TS/11051',
        periodText: '6 Months',
        shoDate: '01-01-2025',
        periodMonths: 6,
        contractor: { name: 'ABC' },
      },
    };
    const sum11051 = extractor.analyzeWorkRecord(mixedWork11051);
    assert.equal(sum11051.categoryKey, 'final');
    assert.equal(sum11051.isFullyFinalized, true);
    assert.equal(sum11051.activities.length, 1);
    assert.equal(
      sum11051.components.find((c) => c.estimateCode.endsWith('_6_1_1')).isDeactivatedDpr,
      true
    );
    assert.equal(db.isWorkArchivable(mixedWork11051, sum11051), true);

    // Work where ALL non-helper components are deactivated -> categoryKey: 'deactivated'
    const pureDeactWork = {
      fileId: '11052',
      fileNumber: 'PWD/BLDG/FL/11052/2024',
      components: [{ ...deactDpr, bills: [] }],
      projectDetails: { fetchedAt: '2026-11-22T00:00:00Z', extractorVersion: 3 },
    };
    const sumPureDeact = extractor.analyzeWorkRecord(pureDeactWork);
    assert.equal(sumPureDeact.categoryKey, 'deactivated');
    assert.equal(sumPureDeact.allNonHelperDeactivated, true);
    assert.equal(sumPureDeact.isFullyFinalized, false);
    assert.equal(sumPureDeact.activities.length, 0);

    // E. H-11 Nested-table & prototype-safe HTML table parsing + H-12 Portal error detection
    const nestedTsHtml = `
      <table id="outer">
        <tr>
          <td>TS Details</td>
          <td><table><tr><td>__proto__:</td><td>evil</td></tr></table></td>
        </tr>
        <tr><td>Technical Sanction Number :</td><td><b>TS/NESTED/1</b></td></tr>
        <tr><td>Technical Sanction Date :</td><td><b>05-05-2025</b></td></tr>
        <tr><td>Agreed PAC :</td><td><b>750000.00</b></td></tr>
      </table>
    `;
    const parsedNested = extractor.parseTsFromHandoverHtml(nestedTsHtml);
    assert.equal(parsedNested.tsNo, 'TS/NESTED/1');
    assert.equal(({}).polluted, undefined);
    assert.equal(
      extractor.isPortalErrorHtml('<html><body>Oops! Something went wrong HTTP Status 500</body></html>'),
      true
    );

    // F. H-07 Negotiated rate signed zero & above/below estimate + H-06 early contractor signing SHO
    assert.equal(extractor.parseNegotiatedRatePct('(+)12.5%'), 12.5);
    assert.equal(extractor.parseNegotiatedRatePct('(-)8.25%'), -8.25);
    assert.equal(extractor.parseNegotiatedRatePct('-0%'), 0);
    const signedBeforeDeemed = extractor.computeEffectiveShoDate({
      agreementDate: '14-10-2026',
      contractorSignedDate: '20-10-2026',
      referenceTodayDmy: '22-11-2026',
    });
    assert.equal(signedBeforeDeemed.shoDate, '20-10-2026');
    assert.equal(signedBeforeDeemed.deemedShoDate, '24-10-2026');

    // G. Register report fixes: Total in col 0 without slNo + CSP print btn without inline onclick
    const noSlHtml = register.buildReportHtml({
      title: 'Report <Check>',
      rows: register.buildActivityRegisterRows([mixedWork11051], 'all', '22-11-2026'),
      selectedKeys: ['contractorName', 'totalActiveAmount'],
      viewMode: 'activity',
    });
    assert.ok(noSlHtml.includes('id="p3h-report-print-btn"'));
    assert.equal(noSlHtml.includes('onclick='), false);
    assert.ok(noSlHtml.includes('<th>Total</th><th class="num">₹5,00,000.00</th>'));

    // G2. Report header cleanup, prominent project name, and >=75% font-size floor
    const actRows11051 = register.buildActivityRegisterRows([mixedWork11051], 'all', '22-11-2026');
    const workDetailsReportHtml = register.buildReportHtml({
      title: 'Project Prominence Check',
      rows: actRows11051,
      selectedKeys: ['slNo', 'workDetails', 'totalActiveAmount'],
      filterSummary: 'View: Activity-wise | Scope: active',
      sortSummary: 'Constituency (LAC) (Ascending)',
      viewMode: 'activity',
    });
    assert.equal(workDetailsReportHtml.includes('Generated:'), false);
    assert.equal(workDetailsReportHtml.includes('Sorted By:'), false);
    assert.equal(workDetailsReportHtml.includes('Applied Filters:'), false);
    assert.equal(workDetailsReportHtml.includes('class="meta"'), false);
    const subjTag = '<div class="p3h-work-cell-subj">Mixed Deactivated DPR + Final Work</div>';
    const fileTag = '<div class="p3h-work-cell-file">PWD/BLDG/FL/11051/2024</div>';
    assert.ok(workDetailsReportHtml.includes(subjTag));
    assert.ok(workDetailsReportHtml.includes(fileTag));
    assert.ok(workDetailsReportHtml.indexOf(subjTag) < workDetailsReportHtml.indexOf(fileTag));

    const standaloneSubjHtml = register.buildReportHtml({
      title: 'Standalone Subject Check',
      rows: actRows11051,
      selectedKeys: ['slNo', 'fileNumber', 'subject'],
      filterSummary: 'All Works',
      sortSummary: 'Default',
      viewMode: 'activity',
    });
    assert.ok(standaloneSubjHtml.includes(subjTag));

    const styleMatch = workDetailsReportHtml.match(/<style>([\s\S]*?)<\/style>/);
    assert.ok(styleMatch);
    const styleText = styleMatch[1];
    const subjRuleMatch = styleText.match(/\.p3h-work-cell-subj\s*\{([^}]+)\}/);
    assert.ok(subjRuleMatch);
    assert.ok(/font-size:\s*13px/.test(subjRuleMatch[1]));
    assert.ok(/font-weight:\s*700/.test(subjRuleMatch[1]));
    const fontSizes = Array.from(styleText.matchAll(/font-size:\s*([0-9.]+)px/g), (m) => Number(m[1]));
    assert.ok(fontSizes.length > 0);
    const minAllowedPx = 13 * 0.75;
    fontSizes.forEach((sz) => {
      assert.ok(sz >= minAllowedPx, `Expected report font-size ${sz}px >= ${minAllowedPx}px`);
    });

    // H. Overlay exported filter helpers
    assert.equal(overlay.isFullyManuallyArchived(mixedWork11051, sum11051), false);
    assert.equal(overlay.matchesFilter(sum11051, mixedWork11051, 'final', 'all'), true);
    assert.equal(overlay.matchesFilter(sum11051, mixedWork11051, 'not_final', 'all'), false);
    assert.equal(overlay.matchesFilter(sumPureDeact, pureDeactWork, 'dpr', 'all'), false);
    const queueRows = overlay.getTargetedQueueRows(
      [{ fileId: '11051' }, { fileId: '999999' }],
      ['unscanned'],
      {}
    );
    assert.deepEqual(
      queueRows.map((q) => q.fileId),
      ['11051', '999999']
    );

    // I. MV3 Origin Isolation manifest & lazy-loading contract validation
    const extDir = ctx.extDir;
    assert.equal(
      fs.existsSync(path.join(extDir, 'db-client.js')),
      true,
      'db-client.js must exist for content-script RPC isolation'
    );
    const dbClientSandbox = {
      console,
      URL,
      chrome: { runtime: { sendMessage: () => {} } },
    };
    dbClientSandbox.self = dbClientSandbox;
    dbClientSandbox.globalThis = dbClientSandbox;
    vm.createContext(dbClientSandbox);
    runExtScriptInContext('shared.js', dbClientSandbox);
    runExtScriptInContext('db-client.js', dbClientSandbox);
    assert.equal(typeof dbClientSandbox.__P3H__.db.getWorksByFileIds, 'function');

    const manifest = JSON.parse(fs.readFileSync(path.join(extDir, 'manifest.json'), 'utf8'));
    assert.equal(manifest.manifest_version, 3);
    assert.equal(manifest.version, '2.5.0');
    assert.equal(manifest.background.service_worker, 'background.js');
    assert.equal(manifest.content_scripts.length, 2);
    assert.equal(manifest.content_scripts[0].world, 'MAIN');
    assert.equal(manifest.content_scripts[0].run_at, 'document_start');
    assert.deepEqual(manifest.content_scripts[0].js, ['page-bridge.js']);
    assert.equal(manifest.content_scripts[1].world, undefined);
    assert.deepEqual(manifest.content_scripts[1].js, [
      'shared.js',
      'db-client.js',
      'work-analyzer.js',
      'extractor.js',
      'overlay.js',
    ]);
    assert.deepEqual(manifest.web_accessible_resources, [
      {
        resources: [
          'register.js',
          're-batch.js',
          're-remarks.js',
          'embook-re-tbe.js',
          'embook-extra-items.js',
          'embook-prev-measurements.js',
        ],
        matches: ['https://price3.kerala.gov.in/*'],
        use_dynamic_url: true,
      },
    ]);

    assert.equal(typeof overlay.ensureRegisterLoaded, 'function');
    assert.equal(typeof overlay.ensureReBatchLoaded, 'function');
    assert.equal(typeof overlay.ensureReRemarksLoaded, 'function');
    assert.equal(typeof overlay.ensureEmbookReTbeLoaded, 'function');
    assert.equal(typeof globalThis.__P3H__.overlay.ensureRegisterLoaded, 'function');
    assert.equal(typeof globalThis.__P3H__.overlay.ensureReBatchLoaded, 'function');
    assert.equal(typeof globalThis.__P3H__.overlay.ensureReRemarksLoaded, 'function');
    assert.equal(typeof globalThis.__P3H__.overlay.ensureEmbookReTbeLoaded, 'function');

    // J. Background Service Worker RPC origin & method allowlist enforcement in vm context
    let swListener = null;
    const swSandbox = {
      console,
      URL,
      setTimeout,
      clearTimeout,
      chrome: {
        runtime: {
          id: 'ext-p3h-test-id',
          onMessage: {
            addListener: (fn) => {
              swListener = fn;
            },
          },
        },
      },
    };
    swSandbox.self = swSandbox;
    swSandbox.globalThis = swSandbox;
    vm.createContext(swSandbox);
    const importedScripts = [];
    swSandbox.importScripts = (...files) => {
      for (const f of files) {
        importedScripts.push(f);
        runExtScriptInContext(f, swSandbox);
      }
    };
    runExtScriptInContext('background.js', swSandbox);
    assert.equal(typeof swSandbox.DOMParser, 'undefined');
    assert.equal(typeof swSandbox.document, 'undefined');
    assert.deepEqual(importedScripts, ['shared.js', 'work-analyzer.js', 'db.js']);
    assert.equal(importedScripts.includes('extractor.js'), false);
    assert.equal(typeof swListener, 'function');

    const invokeRpc = (msg, sender) =>
      new Promise((resolve) => {
        swListener(msg, sender, resolve);
      });

    const evilOriginResp = await invokeRpc(
      { type: 'P3H_DB_RPC', method: 'getWorksByFileIds', args: [[]] },
      { id: 'ext-p3h-test-id', url: 'https://evil.example/price3_pwd/index.pro' }
    );
    assert.equal(evilOriginResp.ok, false);
    assert.match(evilOriginResp.error, /Unauthorized/i);

    const wrongExtResp = await invokeRpc(
      { type: 'P3H_DB_RPC', method: 'getWorksByFileIds', args: [[]] },
      { id: 'other-ext', url: 'https://price3.kerala.gov.in/price3_pwd/index.pro' }
    );
    assert.equal(wrongExtResp.ok, false);

    const protoMethodResp = await invokeRpc(
      { type: 'P3H_DB_RPC', method: '__proto__', args: [] },
      { id: 'ext-p3h-test-id', url: 'https://price3.kerala.gov.in/price3_pwd/index.pro' }
    );
    assert.equal(protoMethodResp.ok, false);

    const evalMethodResp = await invokeRpc(
      { type: 'P3H_DB_RPC', method: 'eval', args: [] },
      { id: 'ext-p3h-test-id', url: 'https://price3.kerala.gov.in/price3_pwd/index.pro' }
    );
    assert.equal(evalMethodResp.ok, false);

    const okRpcResp = await invokeRpc(
      { type: 'P3H_DB_RPC', method: 'getWorksByFileIds', args: [[]] },
      { id: 'ext-p3h-test-id', url: 'https://price3.kerala.gov.in/price3_pwd/index.pro' }
    );
    assert.equal(okRpcResp.ok, true);
    assert.deepEqual(
      JSON.parse(JSON.stringify(okRpcResp.result)),
      { worksByFileId: {}, archivedIds: [] }
    );
  }

  // ---------------------------------------------------------------------------
  // 11. Wave-Barrier Batching, Endpoint Consolidation & Codebase Gap Regressions
  // ---------------------------------------------------------------------------
  {
    const fs = require('node:fs');
    const path = require('node:path');
    const vm = require('node:vm');
    const { fileURLToPath } = require('node:url');

    // A. db.extractEstimateCode whitespace/suffix & db.sanitizeWorkRecord rowNo preservation
    assert.equal(
      db.extractEstimateCode('General Electrical Work[ PWD/BLDG/EST/15325/2026_6_1_1 ]'),
      'PWD/BLDG/EST/15325/2026_6_1_1'
    );
    assert.equal(
      db.extractEstimateCode('General Electrical Work[EST/999/2026_6_1_1] (Deactivated)'),
      'EST/999/2026_6_1_1'
    );
    const recWithRowNo = db.sanitizeWorkRecord(
      { fileId: '5001', rowNo: '42', fileNumber: 'PWD/BLDG/FL/5001/2026', subject: 'Row Check' },
      '2026-11-22T00:00:00Z'
    );
    assert.equal(recWithRowNo.rowNo, '42');

    // B. getMissingFields terminates cleanly for 100%-deactivated & 0-component v3 works
    const emptyWork = {
      fileId: '8801',
      fileNumber: 'PWD/BLDG/FL/8801/2026',
      components: [],
      projectDetails: { fetchedAt: '2026-11-22T00:00:00Z', extractorVersion: 3 },
    };
    assert.equal(extractor.getMissingFields(emptyWork).isIncomplete, false);

    const allDeactWork = {
      fileId: '8802',
      fileNumber: 'PWD/BLDG/FL/8802/2026',
      components: [
        {
          componentLabel: 'General Electrical Work[EST/8802_6_1_1]',
          isDeactivated: true,
          bills: [],
        },
      ],
      projectDetails: { fetchedAt: '2026-11-22T00:00:00Z', extractorVersion: 3 },
    };
    const sumDeact = extractor.analyzeWorkRecord(allDeactWork);
    assert.equal(sumDeact.allNonHelperDeactivated, true);
    assert.equal(extractor.getMissingFields(allDeactWork, sumDeact).isIncomplete, false);

    // C. Parser enhancements: hidden #estpac and WCA AS/TS approvers & pending info
    const eagWithHiddenEstpac = `
      <table>
        <tr><td>Agreement Number :</td><td><input id="agreementNo" value="11/EL/AEE/2026-27" /></td></tr>
        <tr><td>Agreement Date :</td><td><input id="agreementDate" value="20-05-2026" /></td></tr>
        <tr><td>Agreed PAC :</td><td>81025</td></tr>
        <tr><td>Neogotiated Rate :</td><td>(-) 0.30%</td></tr>
        <tr><td>Bidder Name :</td><td>ALPHA ELECTRICALS</td></tr>
        <tr><td>Contractor PAN :</td><td>ABCDE1234F</td></tr>
      </table>
      <input type="hidden" id="estpac" name="estpac" value="81268.92" />
    `;
    const parsedEag = extractor.parseAgreementAndContractorHtml(eagWithHiddenEstpac);
    assert.equal(parsedEag.agreementNo, '11/EL/AEE/2026-27');
    assert.equal(parsedEag.agreedPac, '81025');
    assert.equal(parsedEag.estimatePac, '81268.92');

    const wcaFullHtml = `
      <div class="container-fluid">
        <h5>Estimate</h5>
        <div class="row"><div class="col-md-6"><label>AS Approved On :</label></div><div class="col-md-6"><b>16-02-2026</b></div></div>
        <div class="row"><div class="col-md-6"><label>AS Approved By :</label></div><div class="col-md-6"><b>Chief Engineer Buildings</b></div></div>
        <div class="row"><div class="col-md-6"><label>TS Approved On :</label></div><div class="col-md-6"><b>05-03-2026</b></div></div>
        <div class="row"><div class="col-md-6"><label>TS Approved By :</label></div><div class="col-md-6"><b>AEE Electrical PTA</b></div></div>
      </div>
      <div class="container-fluid">
        <h5>MBook</h5>
        <div class="row"><div class="col-md-6"><label>Pending With :</label></div><div class="col-md-6"><b>AE Electrical PTA</b></div></div>
        <div class="row"><div class="col-md-6"><label>Pending Since :</label></div><div class="col-md-6"><b>09-06-2026</b></div></div>
        <div class="row"><div class="col-md-6"><label>Current Stage :</label></div><div class="col-md-6"><b>eMBook Pending with AE</b></div></div>
        <div class="row"><div class="col-md-6"><label>Status :</label></div><div class="col-md-6"><b>Active</b></div></div>
      </div>
    `;
    const parsedWcaFull = extractor.parseWorkComponentAnalysisHtml(wcaFullHtml);
    assert.equal(parsedWcaFull.asApprovedOn, '16-02-2026');
    assert.equal(parsedWcaFull.asApprovedBy, 'Chief Engineer Buildings');
    assert.equal(parsedWcaFull.tsApprovedOn, '05-03-2026');
    assert.equal(parsedWcaFull.tsApprovedBy, 'AEE Electrical PTA');
    assert.equal(parsedWcaFull.mbookPendingWith, 'AE Electrical PTA');
    assert.equal(parsedWcaFull.mbookPendingSince, '09-06-2026');

    // D. Token extraction & Tomcat 2-header race resolution
    assert.equal(
      extractor.resolveWaveWinningToken([
        { ok: true, finishedSeq: 1, tokens: { headerToken: 'T1a', htmlToken: 'T1b', jsonToken: '' } },
        { ok: true, finishedSeq: 2, tokens: { headerToken: 'T1b', htmlToken: 'T1b', jsonToken: '' } },
        { ok: true, finishedSeq: 3, tokens: { headerToken: '', htmlToken: 'T1b', jsonToken: '' } },
      ]),
      'T1b'
    );
    assert.equal(
      extractor.resolveWaveWinningToken([
        { ok: true, finishedSeq: 1, tokens: { headerToken: 'T_HDR_ONLY', htmlToken: '', jsonToken: '' } },
      ]),
      'T_HDR_ONLY'
    );

    // E. Mocked fetch suite for postBatchWave, error/abort/session semantics & fetchBatchWorksFromPortal
    const origFetch = globalThis.fetch;
    const origGtoken = globalThis.GTOKEN;
    const mkRes = ({ status = 200, url = 'https://price3.kerala.gov.in/price3_pwd/mock.pro', headers = {}, body = '' }) => ({
      ok: status >= 200 && status < 300,
      status,
      url,
      headers: {
        get: (name) => {
          const lower = String(name || '').toLowerCase();
          for (const k of Object.keys(headers)) {
            if (k.toLowerCase() === lower) return headers[k];
          }
          return null;
        },
      },
      text: async () => body,
    });

    try {
      // E1. Normal 6-way wave + 2-header Tomcat race token update
      globalThis.GTOKEN = 'T0';
      let waveCallIdx = 0;
      const seenSentTokens = [];
      globalThis.fetch = async (url, init) => {
        seenSentTokens.push(init.headers.price_token);
        waveCallIdx++;
        if (waveCallIdx === 1) {
          return mkRes({
            headers: { price_token: 'T1a' },
            body: `<div id="pt-info">ok1</div><script>var GTOKEN='T1b';</script>`,
          });
        }
        if (waveCallIdx === 2) {
          return mkRes({
            headers: { price_token: 'T1b' },
            body: `<div id="pt-info">ok2</div><script>var GTOKEN='T1b';</script>`,
          });
        }
        return mkRes({
          body: `<div id="pt-info">ok${waveCallIdx}</div><script>var GTOKEN='T1b';</script>`,
        });
      };
      const wSpecs = [1, 2, 3, 4, 5, 6].map((n) => ({
        endpoint: 'addattribute_view.pro',
        params: { estid: String(n) },
        isAjax: true,
      }));
      const wRes = await extractor.postBatchWave(wSpecs, { concurrency: 6 });
      assert.equal(wRes.resultsByKey.size, 6);
      assert.equal(wRes.errorsByKey.size, 0);
      assert.deepEqual(seenSentTokens, ['T0', 'T0', 'T0', 'T0', 'T0', 'T0']);
      assert.equal(extractor.getToken(), 'T1b');

      // E2. Transient HTTP 503 inside a 6-item wave automatically retries sequentially and succeeds
      let retriedOnce = false;
      globalThis.GTOKEN = 'T_RETRY_0';
      globalThis.fetch = async (url, init) => {
        const bodyStr = String(init.body || '');
        if (bodyStr.includes('estid=3') && !retriedOnce) {
          retriedOnce = true;
          return mkRes({ status: 503, body: 'Service Unavailable' });
        }
        if (retriedOnce && bodyStr.includes('estid=3')) {
          assert.equal(init.headers.price_token, 'T_RETRY_1');
          return mkRes({
            headers: { price_token: 'T_RETRY_2' },
            body: `<div id="pt-info">recovered3</div><script>var GTOKEN='T_RETRY_2';</script>`,
          });
        }
        return mkRes({
          headers: bodyStr.includes('estid=1') ? { price_token: 'T_RETRY_1' } : {},
          body: `<div id="pt-info">ok</div><script>var GTOKEN='T_RETRY_1';</script>`,
        });
      };
      const retryRes = await extractor.postBatchWave(wSpecs, { concurrency: 6 });
      assert.equal(retriedOnce, true);
      assert.equal(retryRes.resultsByKey.size, 6);
      assert.equal(retryRes.errorsByKey.size, 0);
      assert.equal(extractor.getToken(), 'T_RETRY_2');

      // E3. AJAX JSON instant-login payload triggers SESSION_EXPIRED
      globalThis.GTOKEN = 'T_SESS';
      globalThis.fetch = async () =>
        mkRes({ body: JSON.stringify({ status: 'A', token: 'NEW_LOGIN_TOK' }) });
      await assert.rejects(
        () => extractor.postBatchWave([{ endpoint: 'showbilllist.pro', params: { estmainid: '1' } }]),
        (err) => err && err.message === 'SESSION_EXPIRED'
      );

      // E4. Mid-flight AbortController.abort() propagates ABORTED (never swallowed)
      globalThis.GTOKEN = 'T_ABORT';
      const abortCtrl = new AbortController();
      globalThis.fetch = async (_url, init) =>
        new Promise((_resolve, reject) => {
          if (init.signal) {
            init.signal.addEventListener('abort', () => reject(new Error('DomAbort')), { once: true });
          }
          setTimeout(() => abortCtrl.abort(), 5);
        });
      await assert.rejects(
        () =>
          extractor.fetchBatchWorksFromPortal([{ fileId: '900', fileNumber: 'PWD/900' }], {
            concurrency: 6,
            signal: abortCtrl.signal,
          }),
        (err) => err && err.message === 'ABORTED'
      );

      // E5. Full fetchBatchWorksFromPortal integration:
      //   - Work 1 (Standard w/ LOA & all IDs): skips loa.pro AND pricehandeover.do, parses #estpac
      //   - Work 2 (Direct calleagreement empty -> falls back to loa.pro -> calleagreement, missing TS/PAC -> falls back to pricehandeover.do)
      //   - Work 3 (Composite retendered + deactivated DPR stub): anchor->sibling inheritance, cross-work dedup
      //   - Work 4 (Urgent pre-agreement + no SBD): WCA AS/TS fallback + negotiatedetilsview + posttendermain + bidderview
      const fetchLog = [];
      let tokSeq = 1;
      globalThis.GTOKEN = 'T_BATCH_0';
      globalThis.fetch = async (url, init) => {
        const endpoint = url.split('/').pop();
        const params = Object.fromEntries(new URLSearchParams(init.body || ''));
        fetchLog.push({ endpoint, params });
        const nextTok = `T_BATCH_${++tokSeq}`;
        const wrapTok = (html) => `${html}<script>var GTOKEN='${nextTok}';</script>`;

        if (endpoint === 'getworkfiledetails.pro') {
          if (params.fileId === '1001') {
            return mkRes({
              headers: { price_token: nextTok },
              body: wrapTok(`
                <ul id="pt-side-menu-full">
                  <li>
                    <span>General Electrical Work[PWD/BLDG/EST/1001/2026_6_1_1]</span>
                    <ul>
                      <li><a onclick="call_basicestimation('t','100101')">DPR</a></li>
                      <li><a onclick="callsbd('t','100102')">pre-Tender1</a></li>
                      <li><a onclick="callloa('t','100103')">Letter of Acceptance</a></li>
                      <li><a onclick="callpricehandover('t','100104')">Site Handover</a></li>
                      <li><a onclick="callembook('100105')">eMbook</a></li>
                      <li><a onclick="callebill('100106')">e-Bills</a></li>
                    </ul>
                  </li>
                </ul>`),
            });
          }
          if (params.fileId === '1002') {
            return mkRes({
              body: wrapTok(`
                <ul id="pt-side-menu-full">
                  <li>
                    <span>General Electrical Work[PWD/BLDG/EST/1002/2026_6_1_1]</span>
                    <ul>
                      <li><a onclick="call_basicestimation('t','100201')">DPR</a></li>
                      <li><a onclick="callsbd('t','100202')">pre-Tender1</a></li>
                      <li><a onclick="callloa('t','100203')">Letter of Acceptance</a></li>
                      <li><a onclick="callpricehandover('t','100204')">Site Handover</a></li>
                      <li><a onclick="callembook('100205')">eMbook</a></li>
                      <li><a onclick="callebill('100206')">e-Bills</a></li>
                    </ul>
                  </li>
                </ul>`),
            });
          }
          if (params.fileId === '1003') {
            return mkRes({
              body: wrapTok(`
                <ul id="pt-side-menu-full">
                  <li>
                    <span>Phase 2 Building</span>
                    <ul>
                      <li>
                        <span>Composite Civil Work[PWD/BLDG/EST/1003/2026_9_1_1]</span>
                        <ul>
                          <li><a onclick="call_basicestimation('t','100301')">DPR</a></li>
                          <li><a onclick="callsbd('t','100302')">pre-Tender1</a></li>
                          <li><a onclick="callloa_cw('t','100303','100301')">Letter of Acceptance</a></li>
                          <li><a onclick="callpricehandover('t','100304')">Site Handover</a></li>
                          <li><a onclick="callembook('100305')">eMbook</a></li>
                          <li><a onclick="callebill('100306')">e-Bills</a></li>
                        </ul>
                      </li>
                      <li>
                        <span>Composite Final Component[PWD/BLDG/EST/1003/2026_23_2_1]</span>
                        <ul>
                          <li><a onclick="call_basicestimation('t','100311')">DPR</a></li>
                          <li><a onclick="callsbd('t','100302')">pre-Tender1</a></li>
                          <li><a onclick="callloa_cw('t','100303','100304')">Letter of Acceptance</a></li>
                          <li><a onclick="callpricehandover('t','100304')">Site Handover</a></li>
                          <li><a onclick="callembook('100315')">eMbook</a></li>
                          <li><a onclick="callebill('100316')">e-Bills</a></li>
                        </ul>
                      </li>
                      <li title="Deactivated">
                        <del><span>Old Civil[PWD/BLDG/EST/1003/2026_5_1_1]</span></del>
                        <ul><li><a onclick="call_basicestimation('t','100399')">DPR</a></li></ul>
                      </li>
                    </ul>
                  </li>
                </ul>`),
            });
          }
          if (params.fileId === '1004') {
            return mkRes({
              body: wrapTok(`
                <ul id="pt-side-menu-full">
                  <li>
                    <span>Electrical AC Work[PWD/BLDG/EST/1004/2026_13_1_1]</span>
                    <ul>
                      <li><a onclick="call_basicestimation('t','100401')">DPR</a></li>
                      <li><a onclick="callposttender('t','100402')">post-Tender1</a>
                        <ul>
                          <li><a onclick="callpricehandover('t','100404')">Site Handover</a></li>
                          <li><a onclick="callembook('100405')">eMbook</a></li>
                        </ul>
                      </li>
                    </ul>
                  </li>
                </ul>`),
            });
          }
        }

        if (endpoint === 'addattribute_view.pro') {
          const isUrgent = params.estid === '100401';
          return mkRes({
            body: wrapTok(`
              <select id="durationYear"><option value="-1">Year</option></select>
              <select id="durationMonth"><option value="3" selected>3</option></select>
              <select id="durationDay"><option value="-1">Day</option></select>
              <select id="workPriorityCode"><option value="1" selected>${isUrgent ? 'Urgent Works - VVIP' : 'Normal'}</option></select>
            `),
          });
        }

        if (endpoint === 'addattribute_constituency_view.pro') {
          return mkRes({
            body: wrapTok(`
              <select name="assemblyConstituencyCode" id="ac1"><option value="1" selected>KONNI</option></select>
              <select name="parlConstituencyCode" id="pc1"><option value="1" selected>PATHANAMTHITTA</option></select>
            `),
          });
        }

        if (endpoint === 'generatedraft.pro') {
          if (params.sbdId === '100202') {
            // Work 2: AS present, TS blank -> forces pricehandeover.do fallback
            return mkRes({
              body: wrapTok(`
                <table>
                  <tr><td>Administrative Sanction Number :</td><td><b>AS/1002</b></td></tr>
                  <tr><td>Administrative Sanction Date :</td><td><b>01-02-2026</b></td></tr>
                </table>
              `),
            });
          }
          return mkRes({
            body: wrapTok(`
              <table>
                <tr><td>Administrative Sanction Number :</td><td><b>AS/${params.sbdId}</b></td></tr>
                <tr><td>Administrative Sanction Date :</td><td><b>01-01-2026</b></td></tr>
                <tr><td>Administrative Sanction Amount :</td><td><b>500000</b></td></tr>
                <tr><td>Administrative Sanction Authority :</td><td><b>CE Buildings</b></td></tr>
                <tr><td>Technical Sanction Number :</td><td><label id="tsNumber">TS/${params.sbdId}</label></td></tr>
                <tr><td>Technical Sanction Date :</td><td><b>10-01-2026</b></td></tr>
                <tr><td>Technical Sanction Amount :</td><td><b>450000</b></td></tr>
                <tr><td>Technical Sanction Authority :</td><td><b>EE Electrical</b></td></tr>
              </table>
            `),
          });
        }

        if (endpoint === 'work_component_analysis.pro') {
          if (params.workactivityId === '100405') {
            return mkRes({ body: wrapTok(wcaFullHtml) });
          }
          return mkRes({
            body: wrapTok(`
              <h5>Site Handover</h5>
              <div class="row"><div class="col-md-6"><label>Closed On :</label></div><div class="col-md-6"><b>01-03-2026</b></div></div>
              <h5>MBook</h5>
              <div class="row"><div class="col-md-6"><label>Status :</label></div><div class="col-md-6"><b>Active</b></div></div>
            `),
          });
        }

        if (endpoint === 'calleagreement.pro') {
          // Work 2 direct call (estmainid === '100206') returns empty/no agreement; LOA fallback uses estmainid === '991002'
          if (params.posttenderid === '100203' && params.estmainid === '100206') {
            return mkRes({ body: wrapTok(`<div id="pt-info">no direct agreement</div>`) });
          }
          if (params.posttenderid === '100203' && params.estmainid === '991002') {
            return mkRes({
              body: wrapTok(`
                <table>
                  <tr><td>Agreement Number :</td><td><input id="agreementNo" value="AG/1002-FALLBACK" /></td></tr>
                  <tr><td>Agreement Date :</td><td><input id="agreementDate" value="15-02-2026" /></td></tr>
                  <tr><td>Bidder Name :</td><td>BETA POWER</td></tr>
                </table>
              `),
            });
          }
          return mkRes({
            body: wrapTok(`
              <table>
                <tr><td>Agreement Number :</td><td><input id="agreementNo" value="AG/${params.posttenderid}" /></td></tr>
                <tr><td>Agreement Date :</td><td><input id="agreementDate" value="10-02-2026" /></td></tr>
                <tr><td>Agreed PAC :</td><td>81025</td></tr>
                <tr><td>Neogotiated Rate :</td><td>(-) 0.30%</td></tr>
                <tr><td>Bidder Name :</td><td>CTR_${params.posttenderid}</td></tr>
              </table>
              <input type="hidden" id="estpac" name="estpac" value="81268.92" />
            `),
          });
        }

        if (endpoint === 'loa.pro') {
          return mkRes({
            body: wrapTok(
              `<a onclick="eagreement('t','100203','1002','100205','100204','991002')">EAgreement</a>`
            ),
          });
        }

        if (endpoint === 'pricehandeover.do') {
          return mkRes({
            body: wrapTok(`
              <table>
                <tr><td>Technical Sanction Number :</td><td><b>TS/1002-HO</b></td></tr>
                <tr><td>Technical Sanction Date :</td><td><b>05-02-2026</b></td></tr>
                <tr><td>Technical Sanction Amount :</td><td><b>200000</b></td></tr>
                <tr><td>Agreed PAC :</td><td>195000.50</td></tr>
              </table>
            `),
          });
        }

        if (endpoint === 'handoverhistory.pro') {
          return mkRes({
            body: wrapTok(`
              <table id="pt-history_table">
                <tbody><tr><td>12-02-2026</td><td>For Counter Signinig</td><td>AE</td><td>EE</td><td>Signed by contractor</td></tr></tbody>
              </table>
            `),
          });
        }

        if (endpoint === 'negotiatedetilsview.pro') {
          return mkRes({
            body: wrapTok(`
              <table id="pt-specifications1">
                <thead><tr><th>No</th><th>Bidder</th><th>Estimate PAC</th><th>LMR PAC</th><th>Current SoR PAC</th><th>Quoted Rate (%)</th><th>Quoted PAC</th><th>Remarks</th><th>Negotiated Rate (%)</th><th>Negotiated PAC</th><th>Status</th></tr></thead>
                <tbody>
                  <tr><td>1</td><td>XAVIER JOSEPH(BBAPJ6071J)</td><td>0</td><td>0</td><td>0</td><td>0</td><td>0</td><td><b>LQI</b></td><td>(+)0</td><td>0</td><td><i class="fa fa-check-circle pt-c-teal me-1"></i></td></tr>
                </tbody>
              </table>
            `),
          });
        }
        if (endpoint === 'posttendermain.pro') {
          return mkRes({
            body: wrapTok(
              `<input type="hidden" id="sbdid" name="sbdid1" value="100402"><input type="hidden" id="ptid" name="ptid1" value="2611002">`
            ),
          });
        }
        if (endpoint === 'bidderview.pro') {
          return mkRes({
            body: wrapTok(`
              <table id="pd-attachment-table">
                <thead><tr><th>No</th><th>PAN Number</th><th>Bidder Name</th><th>e-mail Id</th><th>Mobile No</th><th>Applicant Type</th><th>Is LCC</th></tr></thead>
                <tbody>
                  <tr><td>1</td><td>BBAPJ6071J</td><td>XAVIER JOSEPH</td><td>jobyjoseph55555@gmail.com</td><td>9048696154</td><td>INDIVIDUAL APPLICANT</td><td>No</td></tr>
                </tbody>
              </table>
            `),
          });
        }
        if (endpoint === 'showbilllist.pro') {
          if (params.estmainid === '100106') {
            return mkRes({
              body: wrapTok(`
                <table id="pt-file_table_list"><tbody>
                  <tr><td>1</td><td>First &amp; Final</td><td>81000</td><td>0</td><td>81000</td><td>AE</td><td>01-04-2026</td><td>02-04-2026</td><td>EE</td><td>Submitted to EMILI</td></tr>
                </tbody></table>
              `),
            });
          }
          return mkRes({
            body: wrapTok(`<table id="pt-file_table_list"><tbody><tr><td class="dataTables_empty">No data available</td></tr></tbody></table>`),
          });
        }
        return mkRes({ body: wrapTok(`<div id="pt-info">ok</div>`) });
      };

      const batchRes = await extractor.fetchBatchWorksFromPortal(
        [
          { fileId: '1001', rowNo: '1', fileNumber: 'PWD/BLDG/FL/1001/2026', subject: 'Work 1' },
          { fileId: '1002', rowNo: '2', fileNumber: 'PWD/BLDG/FL/1002/2026', subject: 'Work 2' },
          { fileId: '1003', rowNo: '3', fileNumber: 'PWD/BLDG/FL/1003/2026', subject: 'Work 3' },
          { fileId: '1004', rowNo: '4', fileNumber: 'PWD/BLDG/FL/1004/2026', subject: 'Work 4' },
        ],
        { concurrency: 6, delayMs: 0, includeDetails: true }
      );
      assert.equal(batchRes.errors.length, 0);
      assert.equal(batchRes.results.length, 4);

      // Work 1 assertions: skipped loa.pro and pricehandeover.do, parsed hidden #estpac
      const w1 = batchRes.results[0];
      assert.equal(w1.projectDetails.agreementNo, 'AG/100103');
      assert.equal(w1.projectDetails.estimatePac, '81268.92');
      assert.equal(w1.projectDetails.agreedPac, '81025');
      assert.equal(w1.projectDetails.shoDate, '12-02-2026');
      assert.equal(w1.components[0].bills.length, 1);
      assert.equal(
        fetchLog.some((x) => x.endpoint === 'loa.pro' && x.params.posttenderid === '100103'),
        false
      );
      assert.equal(
        fetchLog.some((x) => x.endpoint === 'pricehandeover.do' && x.params.estid === '100104'),
        false
      );

      // Work 2 assertions: direct failed -> fell back to loa.pro -> calleagreement(991002) & pricehandeover.do
      const w2 = batchRes.results[1];
      assert.equal(w2.projectDetails.agreementNo, 'AG/1002-FALLBACK');
      assert.equal(w2.projectDetails.contractor.name, 'BETA POWER');
      assert.equal(w2.projectDetails.tsNo, 'TS/1002-HO');
      assert.equal(w2.projectDetails.agreedPac, '195000.50');
      assert.equal(
        fetchLog.some((x) => x.endpoint === 'loa.pro' && x.params.posttenderid === '100203'),
        true
      );

      // Work 3 assertions: composite sibling inherited from anchor without duplicate fetches
      const w3 = batchRes.results[2];
      const w3Civil = w3.components.find((c) => c.activityName === 'Composite Civil Work');
      const w3Final = w3.components.find((c) => c.activityName === 'Composite Final Component');
      assert.equal(w3Final.details.contractor.name, 'CTR_100303');
      assert.equal(w3Civil.details.contractor.name, 'CTR_100303');
      assert.equal(w3Civil.details.constituency, 'KONNI');
      assert.equal(
        fetchLog.filter((x) => x.endpoint === 'calleagreement.pro' && x.params.posttenderid === '100303').length,
        1
      );

      // Work 4 assertions: WCA AS/TS date & authority fallback + urgent bidderview
      const w4 = batchRes.results[3];
      assert.equal(w4.projectDetails.asDate, '16-02-2026');
      assert.equal(w4.projectDetails.asAuthority, 'Chief Engineer Buildings');
      assert.equal(w4.projectDetails.tsDate, '05-03-2026');
      assert.equal(w4.projectDetails.tsAuthority, 'AEE Electrical PTA');
      assert.equal(w4.projectDetails.isUrgentPreAgreement, true);
      assert.equal(w4.projectDetails.contractor.name, 'XAVIER JOSEPH');
      assert.equal(w4.projectDetails.contractor.mobile, '9048696154');

      // E6. includeDetails: false detects Open ('Active') -> 'Closed' M-Book transition
      globalThis.fetch = async (url) => {
        const endpoint = url.split('/').pop();
        const nextTok = `T_QUICK_${++tokSeq}`;
        if (endpoint === 'getworkfiledetails.pro') {
          return mkRes({
            headers: { price_token: nextTok },
            body: `<ul id="pt-side-menu-full"><li><span>General Electrical Work[EST/2001_6_1_1]</span><ul><li><a onclick="callembook('200105')">eMbook</a></li><li><a onclick="callebill('200106')">e-Bills</a></li></ul></li></ul><script>var GTOKEN='${nextTok}';</script>`,
          });
        }
        if (endpoint === 'work_component_analysis.pro') {
          return mkRes({
            body: `<h5>MBook</h5><div class="row"><div class="col-md-6"><label>Status :</label></div><div class="col-md-6"><b>Closed</b></div></div><script>var GTOKEN='${nextTok}';</script>`,
          });
        }
        if (endpoint === 'showbilllist.pro') {
          return mkRes({
            body: `<table id="pt-file_table_list"><tbody><tr><td class="dataTables_empty">No data available</td></tr></tbody></table><script>var GTOKEN='${nextTok}';</script>`,
          });
        }
        return mkRes({ body: `<div id="pt-info">ok</div><script>var GTOKEN='${nextTok}';</script>` });
      };
      const quickUpdated = await extractor.fetchSingleWorkFromPortal(
        { fileId: '2001', fileNumber: 'PWD/BLDG/FL/2001/2026' },
        {
          includeDetails: false,
          existingRecord: {
            fileId: '2001',
            components: [
              {
                estimateCode: 'EST/2001_6_1_1',
                mbookStatus: 'Active',
                wcaStage: 'eMBook Pending with AE',
                details: { mbookStatus: 'Active', wcaStage: 'eMBook Pending with AE' },
              },
            ],
            projectDetails: { fetchedAt: '2026-11-20T00:00:00Z', extractorVersion: 3 },
          },
        }
      );
      assert.equal(quickUpdated.components[0].mbookStatus, 'Closed');
      assert.equal(quickUpdated.components[0].details.mbookStatus, 'Closed');
    } finally {
      globalThis.fetch = origFetch;
      globalThis.GTOKEN = origGtoken;
    }


    const extDir = ctx.extDir;
    let swListener2 = null;
    const swSandbox2 = {
      console,
      URL,
      setTimeout,
      clearTimeout,
      indexedDB: createMockIndexedDb(),
      chrome: {
        runtime: {
          id: 'ext-p3h-test-id',
          onMessage: { addListener: (fn) => { swListener2 = fn; } },
        },
      },
    };
    swSandbox2.self = swSandbox2;
    swSandbox2.globalThis = swSandbox2;
    vm.createContext(swSandbox2);
    swSandbox2.importScripts = (...files) => {
      for (const f of files) {
        runExtScriptInContext(f, swSandbox2);
      }
    };
    runExtScriptInContext('background.js', swSandbox2);

    const batchPutResp = await new Promise((resolve) => {
      swListener2(
        {
          type: 'P3H_DB_RPC',
          method: 'putWorksBatch',
          args: [
            [
              {
                fileId: '3001',
                rowNo: '7',
                fileNumber: 'PWD/BLDG/FL/3001/2026',
                subject: 'Batch Saved Active',
                components: [{ componentLabel: 'General Electrical Work[EST/3001]', bills: [] }],
                projectDetails: { fetchedAt: '2026-11-22T00:00:00Z', extractorVersion: 3 },
              },
            ],
            { returnRecords: true },
          ],
        },
        { id: 'ext-p3h-test-id', url: 'https://price3.kerala.gov.in/price3_pwd/index.pro' },
        resolve
      );
    });
    assert.equal(batchPutResp.ok, true);
    assert.equal(batchPutResp.result.inserted, 1);
    assert.equal(batchPutResp.result.activePlaced, 1);
    assert.equal(batchPutResp.result.recordsByFileId['3001'].rowNo, '7');
    assert.equal(batchPutResp.result.recordsByFileId['3001'].isArchived, false);

    // K. Selective lazy-loading in overlay.js (RE workspace vs active e-MBook tab)
    {
      const createLazyOverlayTest = (html) => {
        const doc = parseRichHtml(html);
        const importedUrls = [];
        let observerCb = null;
        let sandboxRef = null;
        sandboxRef = createContentScriptVm({
          document: doc,
          chrome: {
            runtime: {
              getURL: (filename) => filename,
              sendMessage: () => {},
            },
          },
          MutationObserver: class {
            constructor(cb) {
              observerCb = cb;
            }
            observe() {}
            disconnect() {}
          },
          p3h: {
            shared,
            db,
            workAnalyzer,
            extractor,
            __testConfig: {
              dynamicImport: async (url) => {
                importedUrls.push(url);
                if (url === 're-batch.js') sandboxRef.__P3H__.reBatch = { ok: true };
                if (url === 'embook-re-tbe.js') sandboxRef.__P3H__.embookReTbe = { ok: true };
              },
            },
          },
          scripts: ['overlay.js'],
        });
        return { doc, importedUrls, triggerMutation: () => observerCb([{ target: doc.body }]) };
      };

      const flushMicrotasks = async () => {
        for (let i = 0; i < 8; i++) await Promise.resolve();
      };

      // Case 1: RE workspace without callembook active tab loads re-batch.js only
      const reOnly = createLazyOverlayTest(
        '<html><body><div class="pt-left-est"></div><table id="pt-specifications"></table></body></html>'
      );
      await flushMicrotasks();
      assert.equal(reOnly.importedUrls.includes('re-batch.js'), true);
      assert.equal(reOnly.importedUrls.includes('embook-re-tbe.js'), false);

      // Subsequent DOM mutation without callembook tab still does not load embook-re-tbe.js
      reOnly.triggerMutation();
      await flushMicrotasks();
      assert.equal(reOnly.importedUrls.includes('embook-re-tbe.js'), false);

      // Case 2: #pt-specifications + active callembook tab marker loads both re-batch.js and embook-re-tbe.js
      const withEmbook = createLazyOverlayTest(
        `<html><body>
          <div id="pt-slide-left">
            <ul id="tabs"><li><a class="active" onclick="callembookAE('225011599')">e-MB ENTRY</a></li></ul>
            <table id="pt-specifications"></table>
          </div>
        </body></html>`
      );
      await flushMicrotasks();
      assert.equal(withEmbook.importedUrls.includes('re-batch.js'), true);
      assert.equal(withEmbook.importedUrls.includes('embook-re-tbe.js'), true);
    }

    // L. Unfiltered initial Works List attach passes draw: false to dt:setVisibleFileIds (no redundant redraw)
    {
      const docAttach = parseRichHtml(`
        <html><body>
          <table id="pt-file_table_list">
            <tbody>
              <tr>
                <td>1</td>
                <td><a onclick="callworkfiledetails('101')">PWD/BLDG/FL/101/2026</a></td>
                <td>Test Work</td>
                <td>AE</td>
                <td>01-01-2026</td>
              </tr>
            </tbody>
          </table>
        </body></html>
      `);
      const bridgeCalls = [];
      const mockDb = {
        init: async () => true,
        reconcileArchiveStoresIfNeeded: async () => ({ movedToActive: 0, movedToArchived: 0 }),
        getCounts: async () => ({ activeCount: 0, archivedCount: 0, manualArchivedCount: 0, totalCount: 0 }),
        getSetting: async () => null,
        setSetting: async () => {},
        getWorksByFileIds: async () => ({ worksByFileId: {} }),
        isSafeKey: (k) => k && k !== '__proto__',
      };
      const mockExtractor = {
        ...extractor,
        syncBridgeCall: (action, payload) => {
          bridgeCalls.push({ action, payload });
          if (action === 'dt:ensure') return { bridged: true, ok: true, result: { hasDt: true, newlyBound: true } };
          if (action === 'dt:getAllRows') {
            return {
              bridged: true,
              ok: true,
              result: {
                hasDt: true,
                rows: [{ fileId: '101', rowNo: '1', fileNumber: 'PWD/BLDG/FL/101/2026', subject: 'Test Work' }],
              },
            };
          }
          return { bridged: true, ok: true, result: {} };
        },
      };
      createContentScriptVm({
        document: docAttach,
        chrome: {
          runtime: {
            getURL: (f) => f,
            sendMessage: () => {},
          },
        },
        MutationObserver: class {
          observe() {}
          disconnect() {}
        },
        p3h: {
          shared,
          db: mockDb,
          workAnalyzer,
          extractor: mockExtractor,
        },
        scripts: ['overlay.js'],
      });
      await new Promise((r) => setTimeout(r, 15));
      const setVisCalls = bridgeCalls.filter((c) => c.action === 'dt:setVisibleFileIds');
      assert.equal(setVisCalls.length, 1, 'Expected one dt:setVisibleFileIds call on initial attach');
      assert.equal(setVisCalls[0].payload.active, false);
      assert.equal(
        setVisCalls[0].payload.draw,
        false,
        'Unfiltered initial attach must pass draw: false to avoid redundant DataTables redraw'
      );
    }
  }
}
