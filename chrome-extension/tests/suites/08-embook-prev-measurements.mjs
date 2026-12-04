import { createContentScriptVm } from '../helpers/dom-shim.mjs';

export async function run(ctx) {
  const {
    assert,
    parseRichHtml,
    shared,
    extractor,
    embookReTbe,
    embookPrevMeasurements,
  } = ctx;

  assert.ok(
    embookPrevMeasurements,
    'Expected P3H.embookPrevMeasurements to be exported'
  );

  function buildOverviewTableHtml(headings) {
    const rowsHtml = headings
      .map((h) => {
        const expandedRows = (h.expandedRowsHtml || '').trim();
        return `
          <tr id="${h.rowId}" class="pt-sp-top" onclick="load_measurements('${h.id}')">
            <td>${h.slNo}</td>
            <td>${h.mgnLabel}</td>
            <td>${h.headingTitle}</td>
            <td>${h.measurementType}</td>
            <td>${h.entryDate}</td>
            <td>${h.assetLabel}</td>
            <td><b>${h.totalQty}</b></td>
            <td><b>${h.unit}</b></td>
          </tr>
          ${expandedRows}
        `;
      })
      .join('');
    return `<table id="pt-specifications2"><tbody>${rowsHtml}</tbody></table>`;
  }

  function buildEmbookPrevPageHtml({
    activityId = '225011599',
    specId = '2205507562919',
    headId = '2205297214040',
    m1Html = '<table id="pt-specifications2"><tbody><tr id="tr-99999999991" class="pt-sp-top"><td>99</td><td>MGN:9_9_9</td><td>Hidden M1 Heading</td><td>Normal Measurement</td><td>01-01-2026</td><td>Hidden Asset</td><td>10.000</td><td>cum</td></tr></tbody></table>',
    m2Html = '',
  } = {}) {
    return `
      <html><body>
        <div id="pt-parent">
          <div id="pt-slide-left">
            <ul id="tabs" class="nav nav-tabs">
              <li><a class="nav-link small active" onclick="callembookAE('${activityId}')">e-MB ENTRY</a></li>
            </ul>
            <div id="t1" class="tab-pane active show">
              <input type="hidden" id="current_head_Id" value="${headId}">
              <table id="pt-specifications"><tbody>
                <tr class="pt-sp-middle specSelect head1 spec-active">
                  <td colspan="2"><a onclick="selectSpec('head1'); callembookprevioustab('${activityId}','${specId}')"><p class="sp-content">Earthwork excavation</p></a></td>
                </tr>
              </tbody></table>
              <table id="pt-specifications2"><tbody>
                <tr id="tr-88888888881" class="pt-sp-top"><td>88</td><td>MGN:8_8_8</td><td>Left Pane Row</td><td>Normal Measurement</td><td>02-01-2026</td><td>Left Asset</td><td>5.000</td><td>cum</td></tr>
              </tbody></table>
            </div>
          </div>
          <div id="pt-slide-right">
            <div class="pt-bg-1">
              <ul id="tabs" class="nav nav-tabs">
                <li><a class="nav-link small active" onclick="callembookprevioustab('${activityId}','${specId}')">MEASUREMENTS</a></li>
                <li><a class="nav-link small" onclick="callcoefftab('${activityId}','${specId}')">COEFFICIENT</a></li>
                <li class="pt-tab-right"><a id="tobeexecuted">TBE</a></li>
              </ul>
            </div>
            <div id="tabsContent" class="tab-content">
              <input type="hidden" id="esthead_sepcid" value="${specId}">
              <div id="m1" class="tab-pane">${m1Html}</div>
              <div id="m2" class="tab-pane active">${m2Html}</div>
            </div>
          </div>
        </div>
      </body></html>
    `;
  }

  function buildAddMeasurementFormHtml({ activeHeadId = '26586558675', qty = '12.5' } = {}) {
    return `
      <form id="addmeasurementtabsaveform">
        <input type="hidden" id="estheadspec_id" name="estheadspecid" value="2205507562919">
        <input name="eMbookMeasurementsPojoItems[0].measuredno" value="1">
        <input name="eMbookMeasurementsPojoItems[0].measuredlength" value="${qty}">
        <input name="eMbookMeasurementsPojoItems[0].measuredquantity" value="${qty}">
        <button type="button" onclick="saveMeasurementsEmbook('${activeHeadId}')">Save</button>
      </form>
    `;
  }

  const sampleHeadings = [
    {
      id: '26586558671',
      rowId: 'tr-26586558671',
      slNo: '1',
      mgnLabel: 'MGN:1_76_1',
      headingTitle: 'Earthwork in trenches',
      measurementType: 'Normal Measurement',
      entryDate: '18-11-2026',
      assetLabel: 'Main Block',
      totalQty: '45.500',
      unit: 'cum',
      expandedRowsHtml: `
        <tr>
          <td><input type="checkbox" name="mcheckbox" value="501"></td>
          <td>Trench A</td><td>2</td><td>10.000</td><td>1.500</td><td>1.500</td><td>-</td><td>45.000</td><td>cum</td>
        </tr>
        <tr>
          <td><input type="checkbox" name="mcheckbox" value="502"></td>
          <td>Trench B</td><td>1</td><td>1.000</td><td>0.500</td><td>1.000</td><td>-</td><td>0.500</td><td>cum</td>
        </tr>
      `,
    },
    {
      id: '26586558672',
      rowId: 'tr-26586558672',
      slNo: '2',
      mgnLabel: 'MGN:1_76_2',
      headingTitle: 'PCC 1:4:8 deduction',
      measurementType: 'Deduction',
      entryDate: '20-11-2026',
      assetLabel: 'Wing B',
      totalQty: '-5.250',
      unit: 'cum',
    },
    {
      id: '26586558675',
      rowId: 'tr-26586558675',
      slNo: '3',
      mgnLabel: 'MGN:1_76_3',
      headingTitle: 'Brickwork active draft',
      measurementType: 'Normal Measurement',
      entryDate: '22-11-2026',
      assetLabel: 'Main Block',
      totalQty: '12.000',
      unit: 'cum',
    },
  ];

  // (a) parsePreviousHeadingsFromDoc(doc)
  {
    const doc = parseRichHtml(
      buildEmbookPrevPageHtml({ m2Html: buildOverviewTableHtml(sampleHeadings) })
    );
    const headings = embookPrevMeasurements.parsePreviousHeadingsFromDoc(doc);
    assert.equal(headings.length, 3, 'Should parse only the 3 headings inside #pt-slide-right #m2 #pt-specifications2');
    assert.equal(
      headings.some((h) => h.mbookentryheadId === '99999999991' || h.mbookentryheadId === '88888888881'),
      false,
      'Must ignore hidden #m1 and #pt-slide-left #pt-specifications2'
    );

    const h1 = headings[0];
    assert.equal(h1.mbookentryheadId, '26586558671');
    assert.equal(h1.rowId, 'tr-26586558671');
    assert.equal(h1.mgnLabel, 'MGN:1_76_1');
    assert.equal(h1.headingTitle, 'Earthwork in trenches');
    assert.equal(h1.measurementType, 'Normal Measurement');
    assert.equal(h1.entryDate, '18-11-2026');
    assert.equal(h1.assetLabel, 'Main Block');
    assert.equal(h1.totalQty, 45.5);
    assert.equal(h1.unit, 'cum');
    assert.equal(h1.rows.length, 2);
    assert.equal(h1.rows[0].description ?? h1.rows[0].desc, 'Trench A');
    assert.equal(h1.rows[0].qty, 45);
    assert.equal(headings[1].totalQty, -5.25);
    assert.deepEqual(headings[1].rows, []);
  }

  // (b) parseLoadedMeasurementRows(raw) + sessionExpired detection
  {
    const payload = JSON.stringify({
      token: 'tok-123',
      message: 'success',
      mbookEntryHeadId: '26586558672',
      data: `
        <table><tbody>
          <tr><td>1</td><td colspan="7">PCC 1:4:8 deduction</td></tr>
          <tr>
            <td><input type="checkbox" name="mcheckbox" value="601"></td>
            <td>Bed concrete</td><td>2</td><td>5.000</td><td>2.000</td><td>0.150</td><td>-</td><td>3.000</td>
          </tr>
          <tr>
            <td><input type="checkbox" name="mcheckbox" value="602"></td>
            <td>Wall footing</td><td>1</td><td>4.500</td><td>1.000</td><td>0.500</td><td>1.0</td><td>2.250</td>
          </tr>
          <tr><td colspan="7"><b>Total</b></td><td><b>5.250</b></td></tr>
        </tbody></table>
      `,
    });
    const parsed = embookPrevMeasurements.parseLoadedMeasurementRows(payload);
    assert.equal(parsed.ok, true);
    assert.equal(parsed.mbookEntryHeadId, '26586558672');
    assert.equal(parsed.rows.length, 2);
    assert.equal(parsed.rows[0].description ?? parsed.rows[0].desc, 'Bed concrete');
    assert.equal(parsed.rows[0].no, '2');
    assert.equal(parsed.rows[0].length, '5.000');
    assert.equal(parsed.rows[0].width ?? parsed.rows[0].breadth, '2.000');
    assert.equal(parsed.rows[0].height ?? parsed.rows[0].depth, '0.150');
    assert.equal(parsed.rows[0].qty, 3);

    const expiredHtml = embookPrevMeasurements.parseLoadedMeasurementRows(
      '<html><body><form id="loginForm">Session expired. Please login.</form></body></html>'
    );
    assert.equal(expiredHtml.ok, false);
    assert.equal(expiredHtml.sessionExpired, true);

    const expiredJson = embookPrevMeasurements.parseLoadedMeasurementRows(
      JSON.stringify({ sessionExpired: true, message: 'Session expired' })
    );
    assert.equal(expiredJson.ok, false);
    assert.equal(expiredJson.sessionExpired, true);
  }

  // (c) detectActiveEntryState(rightPane)
  {
    const docNone = parseRichHtml(
      buildEmbookPrevPageHtml({ m2Html: buildOverviewTableHtml(sampleHeadings) })
    );
    assert.equal(
      embookPrevMeasurements.detectActiveEntryState(docNone.querySelector('#pt-slide-right')).mode,
      'none'
    );

    const docNew = parseRichHtml(
      buildEmbookPrevPageHtml({ m2Html: buildAddMeasurementFormHtml({ activeHeadId: '26586558675' }) })
    );
    assert.deepEqual(
      embookPrevMeasurements.detectActiveEntryState(docNew.querySelector('#pt-slide-right')),
      { mode: 'new', activeHeadId: '26586558675' }
    );

    const docEdit = parseRichHtml(
      buildEmbookPrevPageHtml({
        m2Html: `
          <form id="mbookmeasurementeditform">
            <input type="hidden" name="mbookentryheadid" value="26586558675">
            <input name="eMbookMeasurementsPojoItems[0].measuredquantity" value="8.0">
          </form>
        `,
      })
    );
    assert.deepEqual(
      embookPrevMeasurements.detectActiveEntryState(docEdit.querySelector('#pt-slide-right')),
      { mode: 'edit', activeHeadId: '26586558675' }
    );
  }

  async function flushAll(api) {
    if (api && typeof api.flushPendingTasks === 'function') {
      await api.flushPendingTasks();
    }
    await new Promise((r) => setTimeout(r, 0));
  }

  function findHeadingTrigger(pane, headId, title) {
    return (
      pane.querySelector(`[data-head-id="${headId}"]`) ||
      pane
        .querySelectorAll('button, [role="button"], .p3h-emb-prev-head, tr, div')
        .find((el) => el.textContent.includes(title) && !el.querySelector(`[data-head-id="${headId}"]`))
    );
  }

  // (d) + (e) + (f) + (g) Full interactive lifecycle in VM
  {
    const doc = parseRichHtml(
      buildEmbookPrevPageHtml({ m2Html: buildOverviewTableHtml(sampleHeadings) })
    );
    const postCalls = [];
    const postForm = async (endpoint, params) => {
      postCalls.push({ endpoint, params });
      if (endpoint === 'load_measurements.pro') {
        const hid = String(
          (params && (params.mbookentryheadId || params.mbookEntryHeadId || params.mbookentryheadid || params.headId)) ||
            ''
        );
        if (hid === '26586558671') {
          return JSON.stringify({
            token: 't1',
            message: 'success',
            mbookEntryHeadId: '26586558671',
            data: `<tr><td>1</td><td colspan="8">Earthwork in trenches</td></tr><tr><td><input type="checkbox" name="mcheckbox" value="501"></td><td>Trench A</td><td>2</td><td>10.000</td><td>1.500</td><td>1.500</td><td>-</td><td>45.000</td><td>cum</td></tr><tr><td colspan="7"><b>Total</b></td><td><b>45.000</b></td><td><b>cum</b></td></tr>`,
          });
        }
        if (hid === '26586558672') {
          return JSON.stringify({
            token: 't2',
            message: 'success',
            mbookEntryHeadId: '26586558672',
            data: `<tr><td>2</td><td colspan="8">PCC 1:4:8 deduction</td></tr><tr><td><input type="checkbox" name="mcheckbox" value="601"></td><td>Footings</td><td>1</td><td>5.250</td><td>1.000</td><td>1.000</td><td>-1</td><td>-5.250</td><td>cum</td></tr><tr><td colspan="7"><b>Total</b></td><td><b>-5.250</b></td><td><b>cum</b></td></tr>`,
          });
        }
        if (hid === '26586558675') {
          return JSON.stringify({
            token: 't3',
            message: 'success',
            mbookEntryHeadId: '26586558675',
            data: `<tr><td>3</td><td colspan="8">Brickwork active draft</td></tr><tr><td><input type="checkbox" name="mcheckbox" value="701"></td><td>Wall</td><td>1</td><td>4.000</td><td>1.000</td><td>3.000</td><td>-</td><td>12.000</td><td>cum</td></tr><tr><td colspan="7"><b>Total</b></td><td><b>12.000</b></td><td><b>cum</b></td></tr>`,
          });
        }
      }
      if (endpoint === 'embookaeprevioustab.pro') {
        return buildOverviewTableHtml(sampleHeadings);
      }
      return '';
    };

    const sandbox = createContentScriptVm({
      document: doc,
      p3h: {
        shared,
        extractor: { ...extractor, postForm },
        embookReTbe,
      },
      scripts: ['embook-prev-measurements.js'],
    });
    const prevApi = sandbox.__P3H__.embookPrevMeasurements;
    assert.ok(prevApi, 'Expected VM P3H.embookPrevMeasurements');
    await flushAll(prevApi);

    const rightPane = doc.querySelector('#pt-slide-right');
    const m2 = rightPane.querySelector('#m2');
    assert.equal(doc.querySelector('#p3h-emb-prev-tab-item'), null, 'Should not mount while overview is active');

    // Transition #m2 into open #addmeasurementtabsaveform for 26586558675
    m2.innerHTML = buildAddMeasurementFormHtml({ activeHeadId: '26586558675', qty: '12.5' });
    if (typeof prevApi.syncNow === 'function') prevApi.syncNow(doc);
    await flushAll(prevApi);

    // (d) Mount & active heading badge + summary
    const tabsUl = rightPane.querySelector('ul#tabs');
    const prevTabItem = tabsUl.querySelector('#p3h-emb-prev-tab-item');
    const prevTabLink = tabsUl.querySelector('#p3h-emb-prev-tab-link');
    const rightAnchor = tabsUl.querySelector('.pt-tab-right');
    assert.ok(prevTabItem, 'Expected #p3h-emb-prev-tab-item mounted in ul#tabs');
    assert.ok(prevTabLink, 'Expected #p3h-emb-prev-tab-link');
    assert.equal(
      rightPane.querySelector('#p3h-emb-prev-pane'),
      null,
      'Must NOT mount inline #p3h-emb-prev-pane inside #tabsContent (uses floating modal instead)'
    );
    assert.ok(
      tabsUl.children.indexOf(prevTabItem) < tabsUl.children.indexOf(rightAnchor),
      'Previous tab must appear before .pt-tab-right'
    );
    assert.equal(prevTabLink.textContent.trim(), 'Previous (3)');

    // (e) Opening floating movable modeless modal without hiding #m2 + simultaneous parent form edit
    const measTabLink = tabsUl.querySelector('[onclick*="callembookprevioustab"]');
    let nativeMeasClicks = 0;
    measTabLink.addEventListener('click', () => {
      nativeMeasClicks++;
    });

    prevTabLink.click();
    const modal = doc.body.querySelector('#p3h-emb-prev-modal');
    assert.ok(modal, 'Expected floating #p3h-emb-prev-modal mounted on document.body');
    assert.equal(modal.classList.contains('p3h-emb-prev-open'), true, 'Modal must open on Previous click');
    assert.equal(prevTabLink.classList.contains('is-open'), true, 'Tab link must reflect open state');
    assert.equal(m2.classList.contains('p3h-emb-m2-parked'), false, '#m2 must NEVER be parked/hidden');
    assert.equal(m2.classList.contains('active'), true, '#m2 must remain .active');
    assert.equal(modal.textContent.includes('Earthwork in trenches'), true);
    assert.equal(modal.textContent.includes('PCC 1:4:8 deduction'), true);
    assert.equal(modal.textContent.includes('Brickwork active draft'), true, 'Must include active heading with Current badge');
    assert.ok(
      modal.querySelector('.p3h-emb-prev-current-badge'),
      'Expected .p3h-emb-prev-current-badge on active heading 26586558675'
    );
    const modalFirstChildBeforeSync = modal.firstElementChild;
    assert.ok(modalFirstChildBeforeSync, 'Expected modal header child');
    prevApi.syncNow(doc);
    await flushAll(prevApi);
    assert.equal(
      modal.firstElementChild,
      modalFirstChildBeforeSync,
      'Repeated syncNow with unchanged state must preserve modal DOM without rewriting innerHTML'
    );
    assert.equal(
      postCalls.filter((c) => c.endpoint === 'load_measurements.pro').length,
      0,
      'Headings must render collapsed without load_measurements.pro POST on mount'
    );

    // Simultaneous parent form editing while modal is open
    const qtyInput = m2.querySelector('input[name="eMbookMeasurementsPojoItems[0].measuredquantity"]');
    assert.ok(qtyInput, 'Parent form input must remain accessible in #m2 while modal is open');
    qtyInput.value = '18.75';
    qtyInput.dispatchEvent({ type: 'input', target: qtyInput, bubbles: true });
    const qtyRes = embookReTbe.extractEnteredMbookQty(rightPane);
    assert.equal(qtyRes.hasForm, true);
    assert.equal(qtyRes.qty, 18.75, 'Simultaneous parent form editing must update extractEnteredMbookQty while modal is open');

    // MEASUREMENTS native click must pass through unhindered
    measTabLink.click();
    assert.equal(nativeMeasClicks, 1, 'MEASUREMENTS click must NOT be blocked when modeless modal is open');

    // Dragging modal header updates left/top position
    const dragHeader = modal.querySelector('.p3h-emb-prev-modal-header');
    assert.ok(dragHeader, 'Expected draggable .p3h-emb-prev-modal-header');
    modal.style.left = '24px';
    modal.style.top = '110px';
    modal.getBoundingClientRect = () => ({ left: 24, top: 110, width: 540, height: 360 });
    dragHeader.dispatchEvent({ type: 'mousedown', target: dragHeader, button: 0, clientX: 50, clientY: 120, bubbles: true, cancelable: true });
    doc.dispatchEvent({ type: 'mousemove', target: doc.body, clientX: 190, clientY: 185, bubbles: true });
    doc.dispatchEvent({ type: 'mouseup', target: doc.body, clientX: 190, clientY: 185, bubbles: true });
    assert.equal(modal.style.left, '164px', 'Dragging header must move modal left coordinate');
    assert.equal(modal.style.top, '175px', 'Dragging header must move modal top coordinate');

    // (g) Passive seeding + lazy expand/collapse, caching, isolation, Expand All, Collapse All, Refresh
    const h1Trigger = findHeadingTrigger(modal, '26586558671', 'Earthwork in trenches');
    assert.ok(h1Trigger, 'Expected clickable header for heading 26586558671');
    h1Trigger.click();
    await flushAll(prevApi);

    assert.equal(
      postCalls.filter((c) => c.endpoint === 'load_measurements.pro').length,
      0,
      'Already-expanded heading seeded from overview DOM must not trigger redundant load_measurements.pro POST'
    );
    assert.equal(modal.textContent.includes('Trench A'), true);
    assert.equal(modal.querySelector('input[name="mcheckbox"]'), null, 'Must not inject mcheckbox inside #p3h-emb-prev-modal');
    assert.equal(modal.querySelector('.txtCal'), null, 'Must not inject .txtCal inside #p3h-emb-prev-modal');
    assert.equal(modal.querySelector('#measure_table'), null, 'Must not inject #measure_table inside #p3h-emb-prev-modal');
    assert.equal(
      modal.querySelector('[name^="eMbookMeasurementsPojoItems"]'),
      null,
      'Must not inject eMbookMeasurementsPojoItems inside #p3h-emb-prev-modal'
    );

    const h2Trigger = findHeadingTrigger(modal, '26586558672', 'PCC 1:4:8 deduction');
    assert.ok(h2Trigger, 'Expected clickable header for heading 26586558672');
    h2Trigger.click();
    await flushAll(prevApi);
    assert.equal(
      postCalls.filter((c) => c.endpoint === 'load_measurements.pro').length,
      1,
      'Expanding collapsed uncached heading must trigger single load_measurements.pro POST'
    );
    assert.equal(modal.textContent.includes('Footings'), true);

    // Collapse & re-expand without re-fetching
    h2Trigger.click();
    h2Trigger.click();
    await flushAll(prevApi);
    assert.equal(
      postCalls.filter((c) => c.endpoint === 'load_measurements.pro').length,
      1,
      'Collapse/re-expand of cached heading must not re-fetch'
    );

    const expandAllBtn = modal
      .querySelectorAll('button')
      .find((b) => /expand\s*all/i.test(b.textContent));
    const collapseAllBtn = modal
      .querySelectorAll('button')
      .find((b) => /collapse\s*all/i.test(b.textContent));
    const refreshBtn = modal
      .querySelectorAll('button')
      .find((b) => b.textContent.includes('↻') || /refresh/i.test(b.getAttribute('title') || b.textContent));
    const closeBtn = modal.querySelector('[data-p3h-action="close"]');
    assert.ok(expandAllBtn, 'Expected Expand All button');
    assert.ok(collapseAllBtn, 'Expected Collapse All button');
    assert.ok(refreshBtn, 'Expected Refresh (↻) button');
    assert.ok(closeBtn, 'Expected Close (✕) button');

    expandAllBtn.click();
    await flushAll(prevApi);
    assert.equal(
      postCalls.filter((c) => c.endpoint === 'load_measurements.pro').length,
      2,
      'Expand All should fetch only remaining uncached heading'
    );
    assert.equal(modal.textContent.includes('Wall'), true);

    collapseAllBtn.click();
    assert.equal(
      postCalls.filter((c) => c.endpoint === 'load_measurements.pro').length,
      2,
      'Collapse All must not trigger fetches'
    );

    const callsBeforeRefresh = postCalls.length;
    refreshBtn.click();
    await flushAll(prevApi);
    assert.ok(postCalls.length > callsBeforeRefresh, 'Refresh button should re-fetch data');

    // Close via close button & toggle via Previous link
    closeBtn.click();
    assert.equal(modal.classList.contains('p3h-emb-prev-open'), false, 'Close button must hide modal');
    assert.equal(prevTabLink.classList.contains('is-open'), false);
    prevTabLink.click();
    assert.equal(modal.classList.contains('p3h-emb-prev-open'), true, 'Previous link must re-open modal');

    // Unmount when returning to overview (mode === 'none')
    m2.innerHTML = buildOverviewTableHtml(sampleHeadings);
    if (typeof prevApi.syncNow === 'function') prevApi.syncNow(doc);
    await flushAll(prevApi);
    assert.equal(rightPane.querySelector('#p3h-emb-prev-tab-item'), null, 'Should unmount tab when mode === none');
    assert.equal(doc.body.querySelector('#p3h-emb-prev-modal'), null, 'Should unmount modal when mode === none');
  }

  // (g-fallback) Fallback POST embookaeprevioustab.pro when #addmeasurementtabsaveform opens without prior cache
  {
    const docCold = parseRichHtml(
      buildEmbookPrevPageHtml({
        m2Html: buildAddMeasurementFormHtml({ activeHeadId: '26586558675', qty: '7.5' }),
      })
    );
    const coldPosts = [];
    const postFormCold = async (endpoint, params) => {
      coldPosts.push({ endpoint, params });
      if (endpoint === 'embookaeprevioustab.pro') {
        return buildOverviewTableHtml(sampleHeadings);
      }
      return '';
    };
    const sandboxCold = createContentScriptVm({
      document: docCold,
      p3h: {
        shared,
        extractor: { ...extractor, postForm: postFormCold },
        embookReTbe,
      },
      scripts: ['embook-prev-measurements.js'],
    });
    const coldApi = sandboxCold.__P3H__.embookPrevMeasurements;
    await flushAll(coldApi);

    assert.equal(
      coldPosts.some((c) => c.endpoint === 'embookaeprevioustab.pro'),
      true,
      'Should fallback POST embookaeprevioustab.pro when form opens without prior cache'
    );
    const prevTabLink = docCold.querySelector('#p3h-emb-prev-tab-link');
    assert.ok(prevTabLink, 'Fallback should mount #p3h-emb-prev-tab-link');
    assert.equal(prevTabLink.textContent.trim(), 'Previous (3)');
  }

  // (h) Live PRICE 3.0 embookaeprevioustab.pro (with sibling #m1, 5-cell pt-sp-top, rowex1, 4-cell rowexpand) & load_measurements.pro JSON
  {
    const liveOverviewFragment = `
      <div class="pt-slide-wrapper">
        <ul id="tabs" class="nav nav-tabs col">
          <li class="nav-item"><a onclick="callembookprevioustab('225011599','22104161117708')" class="nav-link active show">Measurements</a></li>
          <li class="nav-item"><a onclick="callmbookcoefficienttab('225011599')" class="nav-link">Coefficient</a></li>
          <li class="pt-tab-right"></li>
        </ul>
        <div id="tabsContent" class="tab-content active show">
          <div id="m2" class="tab-pane h-100 active show">
            <div class="container-fluid h-100 ps-0 pe-0">
              <div id="data" class="table-responsive">
                <table class="table table-bordered pt-table" id="pt-specifications2">
                  <thead><tr><th></th><th>Item Description</th><th>No</th><th>Length</th><th>Width</th><th>Height</th><th>Cofficient</th><th>Quantity</th><th>Unit</th></tr></thead>
                  <tbody>
                    <tr class="pt-sp-top bg-grey">
                      <td class="align-middle text-center" rowspan="2">
                        <form action=""><input value="26337558717" type="checkbox" name="mcheadheckbox"></form>
                      </td>
                      <td class="align-middle">
                        MGN: 1.18.1
                        <a href="javascript:void(0)" id="rowex1" onclick="rowExpand(this.id,'26337558717','22104161117708','225011599')"><i></i></a>
                        <input type="hidden" id="text_rowex1">
                      </td>
                      <td class="align-middle" colspan="5">Normal Measurement</td>
                      <td class="align-middle text-center">03-12-2026</td>
                      <td class="align-middle text-center">
                        <div class="dropdown">
                          <a href="javascript:void(0)"> Asset : </a>
                          <div class="dropdown-menu"><span class="dropdown-item">No Asset Selected</span></div>
                        </div>
                      </td>
                    </tr>
                    <tr class="rowexpand rowex1 bg-grey">
                      <td class="align-middle" colspan="5"><b>sf</b></td>
                      <td class="align-middle text-end"><b>Total</b></td>
                      <td class="align-middle text-end"><b>8.0</b></td>
                      <td class="align-middle"><b>no</b></td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
          </div>
          <div id="m1" class="tab-pane h-100">
            <table class="table table-bordered pt-table" id="pt-specifications2">
              <tbody><tr><td><input type="checkbox"></td><td>1</td><td>Painting coefficient</td></tr></tbody>
            </table>
          </div>
        </div>
      </div>
    `;

    const parsedLive = embookPrevMeasurements.parsePreviousHeadingsFromDoc(
      parseRichHtml(liveOverviewFragment)
    );
    assert.equal(parsedLive.length, 1, 'Must parse #m2 #pt-specifications2 even when sibling #m1 exists in fragment');
    assert.equal(parsedLive[0].mbookentryheadId, '26337558717');
    assert.equal(parsedLive[0].rowId, 'rowex1');
    assert.equal(parsedLive[0].mgnLabel, 'MGN: 1.18.1');
    assert.equal(parsedLive[0].headingTitle, 'sf');
    assert.equal(parsedLive[0].measurementType, 'Normal Measurement');
    assert.equal(parsedLive[0].entryDate, '03-12-2026');
    assert.equal(parsedLive[0].assetLabel, '');
    assert.equal(parsedLive[0].totalQty, 8);
    assert.equal(parsedLive[0].unit, 'no');

    // Must ignore #measure_table (which also uses tr.table_row.pt-sp-top inside #addmeasurementtabsaveform)
    const addFormDoc = parseRichHtml(
      buildEmbookPrevPageHtml({
        m2Html: `
          <form id="addmeasurementtabsaveform">
            <table id="measure_table"><tbody>
              <tr id="rec-0" class="table_row pt-sp-top"><td><input type="checkbox" name="mcheckbox"></td><td><input id="measuredquantity0" name="eMbookMeasurementsPojoItems[0].measuredquantity" value="4.0"></td></tr>
            </tbody></table>
            <a onclick="saveMeasurementsEmbook('26337558717')">Save</a>
          </form>
        `,
      })
    );
    assert.deepEqual(
      embookPrevMeasurements.parsePreviousHeadingsFromDoc(addFormDoc),
      [],
      'Must never treat #addmeasurementtabsaveform #measure_table as overview headings'
    );

    // Live load_measurements.pro fetch uses id='rowex1' and parses 3 rows + colspan=8 heading title
    const livePosts = [];
    const livePostForm = async (ep, params) => {
      livePosts.push({ ep, params });
      if (ep === 'embookaeprevioustab.pro') return liveOverviewFragment;
      if (ep === 'load_measurements.pro') {
        return JSON.stringify({
          reqstatus: 'F',
          busstatus: 'F',
          message: 'rowex1',
          mbookEntryHeadId: 26337558717,
          data: '<tr class=" bg-grey rowexpand rowex1"><td colspan="8">sf</td></tr><tr class=" odd rowexpand rowex1"><td><form><input value="2697112556189" type="checkbox" name="mcheckbox"></form></td><td>sf -</td><td>3</td><td></td><td></td><td></td><td></td><td>3.00000</td><td><div class="dropdown"></div></td></tr><tr class=" bg-grey rowexpand rowex1 "><td colspan="6"></td><td><b>Total</b></td><td><b>3.00000</b></td><td><b>no</b></td></tr>',
        });
      }
      return '';
    };
    const sbLive = createContentScriptVm({
      document: addFormDoc,
      p3h: {
        shared,
        extractor: { ...extractor, postForm: livePostForm },
        embookReTbe,
      },
      scripts: ['embook-prev-measurements.js'],
    });
    const liveApi = sbLive.__P3H__.embookPrevMeasurements;
    await flushAll(liveApi);

    const liveTabLink = addFormDoc.querySelector('#p3h-emb-prev-tab-link');
    assert.ok(liveTabLink);
    assert.equal(liveTabLink.textContent.trim(), 'Previous (1)');
    liveTabLink.click();
    const liveModal = addFormDoc.body.querySelector('#p3h-emb-prev-modal');
    assert.ok(liveModal);
    assert.equal(liveModal.textContent.includes('sf'), true);
    assert.equal(liveModal.textContent.includes('8.000 no'), true);
    const liveHeadBtn = liveModal.querySelector('[data-head-id="26337558717"]');
    assert.ok(liveHeadBtn);
    liveHeadBtn.click();
    await flushAll(liveApi);

    const lmCall = livePosts.find((c) => c.ep === 'load_measurements.pro');
    assert.ok(lmCall, 'Expected load_measurements.pro POST');
    assert.equal(lmCall.params.mbookentryheadId, '26337558717');
    assert.equal(lmCall.params.id, 'rowex1', 'Must send rowExpand id "rowex1", not "tr-..."');
    assert.equal(liveModal.textContent.includes('sf -'), true);
  }
}
