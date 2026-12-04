import { createContentScriptVm } from '../helpers/dom-shim.mjs';

export async function run(ctx) {
  const {
    assert,
    parseMiniHtml,
    parseRichHtml,
    shared,
    reBatch,
    reRemarks,
  } = ctx;

  assert.ok(reRemarks, 'Expected P3H.reRemarks to be exported');

  // ---------------------------------------------------------------------------
  // 7.1 Parsers & save validation
  // ---------------------------------------------------------------------------
  {
    const neHtml = `
      <div class="modal-dialog">
        <div class="modal-body">
          <textarea id="estSPecRemark" name="remarks">Excess due to site rock</textarea>
        </div>
      </div>
    `;
    const p1 = reRemarks.parseRemarkHtml(neHtml, 'NE');
    assert.equal(p1.ok, true);
    assert.equal(p1.text, 'Excess due to site rock');
    assert.equal(p1.empty, false);

    const neEmptyHtml = `
      <div class="modal-body">
        <textarea id="estSPecRemark">   </textarea>
      </div>
    `;
    const p2 = reRemarks.parseRemarkHtml(neEmptyHtml, 'NE');
    assert.equal(p2.ok, true);
    assert.equal(p2.text, '');
    assert.equal(p2.empty, true);

    const viewHtml = `
      <div class="modal-dialog">
        <div class="modal-body">  Approved justification  </div>
      </div>
    `;
    const p3 = reRemarks.parseRemarkHtml(viewHtml, 'V');
    assert.equal(p3.ok, true);
    assert.equal(p3.text, 'Approved justification');
    assert.equal(p3.empty, false);

    const viewEmptyHtml = `
      <div class="modal-dialog">
        <div class="modal-body">***No remarks added against selected spec***</div>
      </div>
    `;
    const p4 = reRemarks.parseRemarkHtml(viewEmptyHtml, 'V');
    assert.equal(p4.ok, true);
    assert.equal(p4.text, '');
    assert.equal(p4.empty, true);

    const expired = reRemarks.parseRemarkHtml('{"status":"A"}', 'NE');
    assert.equal(expired.ok, false);
    assert.equal(expired.sessionExpired, true);

    const saveOk = reRemarks.parseSaveRemarkResponse(
      '{"busstatus":"T","estheadspecid":"123","message":"Saved","token":"t2"}'
    );
    assert.equal(saveOk.ok, true);
    assert.equal(saveOk.estheadspecid, '123');
    assert.equal(saveOk.message, 'Saved');

    const saveExpired = reRemarks.parseSaveRemarkResponse('{"status":"A"}');
    assert.equal(saveExpired.ok, false);
    assert.equal(saveExpired.sessionExpired, true);

    const postCalls = [];
    const rejectEmpty = await reRemarks.saveRemark({
      estId: '500',
      sid: '101',
      remarks: '   ',
      postForm: async (ep, params) => {
        postCalls.push({ ep, params });
        return '{}';
      },
    });
    assert.equal(rejectEmpty.ok, false);
    assert.equal(postCalls.length, 0, 'Empty remark must be rejected without calling postForm');
  }

  // ---------------------------------------------------------------------------
  // 7.2 Comparative Statement detection, headId/estId/E1 parsing, #edit.hide fetch & DOM sync
  // ---------------------------------------------------------------------------
  {
    reRemarks.clearCache();

    const extraHeadHtml = `
      <html><body>
        <div class="pt-left-est">
          <div class="pt-number-scroll">
            <a class="active" onclick="call_deviation_stmnt_head(2670012980, 2678935556)"><span class="num">E1</span></a>
          </div>
        </div>
        <div id="pt-parent">
          <table id="pt-specifications">
            <tbody>
              <tr class="pt-sp-top"><td rowspan="3">1</td><td>1.1.1</td><td>m3</td></tr>
              <tr class="pt-sp-middle"><td colspan="2">
                <p class="sp-content">Extra earthwork</p>
                <a id="add101" onclick="addRESpecRemark('101','NE','2678935556')">Add Remark</a>
                <a id="edit101" class="hide" onclick="addRESpecRemark('101','NE','2678935556')">Edit Remark</a>
              </td></tr>
              <tr class="pt-sp-bottom"><td>1</td><td>1</td><td>1</td></tr>
            </tbody>
          </table>
        </div>
      </body></html>
    `;
    const extraCtx = reRemarks.extractComparativeContext(parseRichHtml(extraHeadHtml));
    assert.equal(extraCtx.headId, '2670012980', 'call_deviation_stmnt_head arg0 must map to headId');
    assert.equal(extraCtx.estId, '2678935556', 'call_deviation_stmnt_head arg1 must map to estId (NOT 2670012980)');
    assert.equal(extraCtx.headOrderNo, 'E1', 'Extra heading E1 must set headOrderNo === "E1"');

    const compHtml = `
      <html><body>
        <div class="pt-left-est">
          <div class="pt-number-scroll">
            <a class="active" onclick="call_deviation_stmnt_head(2670012980, 2678935556)"><span class="num">1</span></a>
          </div>
        </div>
        <div id="pt-parent">
          <table id="pt-specifications">
            <tbody>
              <tr id="td-101" class="pt-sp-top specSelect head1">
                <td rowspan="3">1</td>
                <td>1.1.1</td>
                <td>m3</td>
              </tr>
              <tr class="pt-sp-middle specSelect head1">
                <td colspan="2">
                  <p class="sp-content">Earthwork excavation</p>
                  <a id="add101" onclick="addRESpecRemark('101','NE','2678935556')">Add Remark</a>
                  <a id="edit101" class="hide" onclick="addRESpecRemark('101','NE','2678935556')">Edit Remark</a>
                </td>
              </tr>
              <tr class="pt-sp-bottom specSelect head1">
                <td>10.0</td><td>100.0</td><td>1000.0</td>
              </tr>
              <tr id="td-102" class="pt-sp-top specSelect head1">
                <td rowspan="3">2</td>
                <td>1.1.2</td>
                <td>m3</td>
              </tr>
              <tr class="pt-sp-middle specSelect head1">
                <td colspan="2">
                  <p class="sp-content">PCC 1:4:8</p>
                  <a id="add102" class="hide" onclick="addRESpecRemark('102','NE','2678935556')">Add Remark</a>
                  <a id="edit102" onclick="addRESpecRemark('102','NE','2678935556')">Edit Remark</a>
                </td>
              </tr>
              <tr class="pt-sp-bottom specSelect head1">
                <td>5.0</td><td>200.0</td><td>1000.0</td>
              </tr>
              <tr id="td-103" class="pt-sp-top specSelect head1">
                <td rowspan="3">3</td>
                <td>1.1.3</td>
                <td>m3</td>
              </tr>
              <tr class="pt-sp-middle specSelect head1">
                <td colspan="2">
                  <p class="sp-content">Brickwork</p>
                  <a id="add103" onclick="addRESpecRemark('103','NE','2678935556')">Add Remark</a>
                  <a id="edit103" class="hide" onclick="addRESpecRemark('103','NE','2678935556')">Edit Remark</a>
                </td>
              </tr>
              <tr class="pt-sp-bottom specSelect head1">
                <td>2.0</td><td>300.0</td><td>600.0</td>
              </tr>
            </tbody>
          </table>
        </div>
      </body></html>
    `;
    const doc = parseRichHtml(compHtml);
    assert.equal(reRemarks.isComparativeStatementActive(doc), true);

    const parsedCompCtx = reRemarks.extractComparativeContext(doc);
    assert.equal(parsedCompCtx.headId, '2670012980');
    assert.equal(parsedCompCtx.estId, '2678935556');

    const reDoc = parseRichHtml(`
      <div id="pt-parent">
        <table id="pt-specifications"><tbody>
          <tr id="td-101"><td onclick="re_to_be_executed(101);">1</td></tr>
          <tr><td><p class="sp-content">Item</p><div class="pt-wz"></div></td></tr>
        </tbody></table>
      </div>
    `);
    assert.equal(reRemarks.isComparativeStatementActive(reDoc), false);

    const embDoc = parseRichHtml(`
      <div id="pt-parent">
        <ul id="tabs"><li><a class="nav-link active" onclick="callembookAE('225')">e-MB ENTRY</a></li></ul>
        <form id="addmeasurementtabsaveform"></form>
        <table id="pt-specifications"><tbody><tr><td>1</td></tr></tbody></table>
      </div>
    `);
    assert.equal(reRemarks.isComparativeStatementActive(embDoc), false);

    const calls = [];
    const postForm = async (ep, params) => {
      calls.push({ ep, params });
      if (ep === 'add_re_spec_remark.pro') {
        assert.equal(params.pType, 'NE');
        assert.equal(params.estId, '2678935556', 'Fetch must use estId 2678935556 (NOT headId 2670012980)');
        if (params.estHeadSpecId === '101') {
          return '<div class="modal-body"><textarea id="estSPecRemark">qwe</textarea></div>';
        }
        if (params.estHeadSpecId === '102') {
          return '<div class="modal-body"><textarea id="estSPecRemark">Quantity increased as per site</textarea></div>';
        }
        return '<div class="modal-body"><textarea id="estSPecRemark">   </textarea></div>';
      }
      if (ep === 'save_re_spec_remarks.pro') {
        return JSON.stringify({
          busstatus: 'T',
          estheadspecid: params.estHeadSpecId,
          message: 'Saved successfully',
          token: 't2',
        });
      }
      return '';
    };

    await reRemarks.syncComparative(doc, { postForm });
    const fetchCalls = calls.filter((c) => c.ep === 'add_re_spec_remark.pro');
    assert.equal(
      fetchCalls.some((c) => c.params.estHeadSpecId === '101' && c.params.estId === '2678935556'),
      true,
      'Item 101 with #add101 visible + #edit101.hide must be fetched with estId 2678935556'
    );
    assert.equal(fetchCalls.length, 3, 'Expected all 3 editable items to be fetched on initial sync');

    const slots = doc.querySelectorAll('.p3h-re-remark-slot');
    assert.equal(slots.length, 3);
    assert.ok(
      slots[0].textContent.includes('qwe'),
      'Expected fetched "qwe" remark for #edit101.hide item to render inline in .p3h-re-remark-slot'
    );
    assert.ok(
      slots[1].textContent.includes('Quantity increased as per site'),
      'Expected fetched remark text to render in item 102 slot'
    );

    // Second syncComparative must use cache with 0 extra fetches
    const callsBeforeSecond = calls.length;
    await reRemarks.syncComparative(doc, { postForm });
    const extraFetches = calls.slice(callsBeforeSecond).filter((c) => c.ep === 'add_re_spec_remark.pro');
    assert.equal(extraFetches.length, 0, 'Second syncComparative must use cache (0 extra fetches)');

    // Save a new remark on empty item 103 via inline UI and verify XSS-safe textContent + #add/#edit sync
    const addBtn103 = slots[2].querySelector('button');
    assert.ok(addBtn103, 'Expected add/edit button inside item 103 remark slot');
    addBtn103.click();

    const ta103 = slots[2].querySelector('.p3h-re-remark-textarea');
    assert.ok(ta103, 'Expected inline textarea to open for item 103');
    const xssPayload = '<script>alert(1)</script> Extra item';
    ta103.value = xssPayload;

    const saveBtn103 = slots[2].querySelector('.p3h-re-remark-save-btn');
    assert.ok(saveBtn103, 'Expected save button for item 103');
    saveBtn103.click();
    await new Promise((r) => setTimeout(r, 10));

    const saveCalls = calls.filter((c) => c.ep === 'save_re_spec_remarks.pro');
    assert.equal(saveCalls.length, 1);
    assert.deepEqual(saveCalls[0].params, {
      estHeadSpecId: '103',
      remarks: xssPayload,
    });

    const add103 = doc.getElementById('add103');
    const edit103 = doc.getElementById('edit103');
    assert.equal(add103.classList.contains('hide'), true, '#add103 must gain hide class after save');
    assert.equal(edit103.classList.contains('hide'), false, '#edit103 must lose hide class after save');
    assert.ok(slots[2].textContent.includes(xssPayload), 'Saved remark text must render via textContent');
    assert.equal(slots[2].querySelectorAll('script').length, 0, 'XSS payload must not create script elements');
  }

  // ---------------------------------------------------------------------------
  // 7.3 Approved (read-only) Comparative Statement auto-load + catalog_cache
  // ---------------------------------------------------------------------------
  {
    const approvedHtml = `
      <html><body>
        <div id="pt-parent">
          <table id="pt-specifications">
            <tbody>
              <tr class="pt-sp-top specSelect head1"><td rowspan="3">1</td><td>2.1</td><td>m2</td></tr>
              <tr class="pt-sp-middle specSelect head1">
                <td colspan="2">
                  <p class="sp-content">Plastering</p>
                  <a class="pt-view" onclick="addRESpecRemark('201','V','900')">View</a>
                </td>
              </tr>
              <tr class="pt-sp-bottom specSelect head1"><td>10</td><td>50</td><td>500</td></tr>
              <tr class="pt-sp-top specSelect head1"><td rowspan="3">2</td><td>2.2</td><td>m2</td></tr>
              <tr class="pt-sp-middle specSelect head1">
                <td colspan="2">
                  <p class="sp-content">Painting</p>
                  <a class="pt-view" onclick="addRESpecRemark('202','V','900')">View</a>
                </td>
              </tr>
              <tr class="pt-sp-bottom specSelect head1"><td>10</td><td>30</td><td>300</td></tr>
            </tbody>
          </table>
        </div>
      </body></html>
    `;

    const cacheStore = new Map();
    const getCalls = [];
    const putCalls = [];
    const mockDb = {
      getCatalogCache: async (key) => {
        getCalls.push(key);
        return cacheStore.get(String(key)) || null;
      },
      putCatalogCache: async (entry) => {
        putCalls.push(entry);
        cacheStore.set(String(entry.cacheKey), entry);
        return entry;
      },
    };

    const orderLog = [];
    let inFlight = 0;
    let maxConcurrent = 0;
    const postForm1 = async (ep, params) => {
      inFlight++;
      if (inFlight > maxConcurrent) maxConcurrent = inFlight;
      orderLog.push({ ep, params });
      await new Promise((r) => setTimeout(r, 5));
      inFlight--;
      assert.equal(ep, 'add_re_spec_remark.pro');
      assert.equal(params.pType, 'V');
      assert.equal(params.estId, '900');
      if (params.estHeadSpecId === '201') {
        return '<div class="modal-body">Approved remark 201</div>';
      }
      return '<div class="modal-body">***No remarks added against selected spec***</div>';
    };

    const doc1 = parseRichHtml(approvedHtml);
    await reRemarks.syncComparative(doc1, { postForm: postForm1, db: mockDb });
    assert.equal(maxConcurrent, 1, 'Approved comparative auto-fetches must run sequentially');
    assert.deepEqual(
      orderLog.map((c) => c.params.estHeadSpecId),
      ['201', '202']
    );
    assert.ok(
      putCalls.some((e) => e && e.cacheKey === 'reRemarks|900'),
      'Expected db.putCatalogCache to persist reRemarks|900'
    );

    // Second sync with fresh in-memory cache (new VM sandbox) must read catalog_cache with 0 network calls
    const freshVm = createContentScriptVm({
      scripts: ['shared.js', 're-remarks.js'],
    });
    const freshReRemarks = freshVm.__P3H__.reRemarks;
    const doc2 = parseRichHtml(approvedHtml);
    const postCalls2 = [];
    await freshReRemarks.syncComparative(doc2, {
      postForm: async (ep, params) => {
        postCalls2.push({ ep, params });
        return '';
      },
      db: mockDb,
    });
    assert.equal(postCalls2.length, 0, 'Cached approved remarks must incur 0 network calls');
    assert.ok(getCalls.includes('reRemarks|900'), 'Expected db.getCatalogCache("reRemarks|900")');
    const slots2 = doc2.querySelectorAll('.p3h-re-remark-slot');
    assert.ok(slots2[0].textContent.includes('Approved remark 201'));
  }

  // ---------------------------------------------------------------------------
  // 7.4 Single-active-editor guarantee & RE page sibling mount survival
  // ---------------------------------------------------------------------------
  {
    const twoItemsHtml = `
      <div id="pt-parent">
        <table id="pt-specifications"><tbody>
          <tr class="pt-sp-top"><td rowspan="3">1</td><td>1.1</td><td>m</td></tr>
          <tr class="pt-sp-middle"><td colspan="2">
            <p class="sp-content">Item A</p>
            <a id="add101" class="hide" onclick="addRESpecRemark('101','NE','500')">Add</a>
            <a id="edit101" onclick="addRESpecRemark('101','NE','500')">Edit</a>
          </td></tr>
          <tr class="pt-sp-bottom"><td>1</td><td>1</td><td>1</td></tr>
          <tr class="pt-sp-top"><td rowspan="3">2</td><td>1.2</td><td>m</td></tr>
          <tr class="pt-sp-middle"><td colspan="2">
            <p class="sp-content">Item B</p>
            <a id="add102" class="hide" onclick="addRESpecRemark('102','NE','500')">Add</a>
            <a id="edit102" onclick="addRESpecRemark('102','NE','500')">Edit</a>
          </td></tr>
          <tr class="pt-sp-bottom"><td>1</td><td>1</td><td>1</td></tr>
        </tbody></table>
      </div>
    `;
    const doc = parseRichHtml(twoItemsHtml);
    await reRemarks.syncComparative(doc, {
      postForm: async (_ep, p) =>
        `<div class="modal-body"><textarea id="estSPecRemark">Remark ${p.estHeadSpecId}</textarea></div>`,
    });

    const slots = doc.querySelectorAll('.p3h-re-remark-slot');
    assert.equal(slots.length, 2);
    slots[0].querySelector('button').click();
    assert.equal(doc.querySelectorAll('.p3h-re-remark-textarea').length, 1);

    slots[1].querySelector('button').click();
    assert.equal(
      doc.querySelectorAll('.p3h-re-remark-textarea').length,
      1,
      'Opening editor on item B must close item A textarea (single-active-editor)'
    );
    assert.ok(slots[1].querySelector('.p3h-re-remark-textarea'), 'Item B textarea must be active');

    // RE page sibling mount survival
    const reDoc = parseRichHtml(`
      <div>
        <input type="hidden" id="estEditId" value="500">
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
          </tbody>
        </table>
      </div>
    `);
    const makeBundle = (pendQty) => ({
      fetchedAt: Date.now(),
      hasDevSource: true,
      hasMbookSource: true,
      devBySpecId: new Map([
        ['101', { headspecid: '101', dprQty: 10, reExecutedQty: 4, reTbeQty: 6, reTotalQty: 10, hasRemark: true }],
      ]),
      devBySlAndCode: new Map(),
      dprQtyBySpecId: new Map(),
      mbookTotalsBySpecId: new Map([['101', 4 + pendQty]]),
      mbookPendingBySpecId: new Map([['101', { pendingQty: pendQty, entryCount: pendQty > 0 ? 1 : 0 }]]),
    });

    reBatch.renderInlineReHelpers(reDoc, makeBundle(0));
    await reRemarks.syncReEditor(reDoc, {
      estMainId: '500',
      devBySpecId: makeBundle(0).devBySpecId,
      postForm: async () => '<div class="modal-body"><textarea id="estSPecRemark">Existing RE remark</textarea></div>',
    });

    const helperEl = reDoc.querySelector('.p3h-re-item-helper');
    const slotEl = reDoc.querySelector('.p3h-re-remark-slot');
    assert.ok(helperEl, 'Expected .p3h-re-item-helper on RE item');
    assert.ok(slotEl, 'Expected .p3h-re-remark-slot on RE item');
    assert.equal(helperEl.contains(slotEl), false, '.p3h-re-remark-slot must NOT be a child of .p3h-re-item-helper');
    assert.equal(helperEl.parentElement, slotEl.parentElement, '.p3h-re-remark-slot must be a sibling of .p3h-re-item-helper');

    slotEl.querySelector('button').click();
    const openTa = slotEl.querySelector('.p3h-re-remark-textarea');
    assert.ok(openTa, 'Expected open remark textarea on RE item');
    openTa.value = 'Unsaved user draft';

    // Re-rendering or clearing .p3h-re-item-helper must not remove or clobber open remark textarea
    reBatch.renderInlineReHelpers(reDoc, makeBundle(2));
    helperEl.innerHTML = '';
    const stillOpenTa = reDoc.querySelector('.p3h-re-remark-textarea');
    assert.ok(stillOpenTa, 'Open remark textarea must survive .p3h-re-item-helper re-render/clear');
    assert.equal(stillOpenTa.value, 'Unsaved user draft');

    // parseReDeviationStatementHtml includes hasRemark
    const makeBottomTds = () => '<td>10</td>'.repeat(16);
    const devHtml = `
      <table id="pt-specifications"><tbody>
        <tr class="pt-sp-top"><td rowspan="3">1</td><td>1.1</td><td>m</td></tr>
        <tr class="pt-sp-middle"><td colspan="2">
          Desc 1
          <a id="add101" class="hide" onclick="addRESpecRemark('101','NE','500')">Add</a>
          <a id="edit101" onclick="addRESpecRemark('101','NE','500')">Edit</a>
        </td></tr>
        <tr class="pt-sp-bottom">${makeBottomTds()}</tr>

        <tr class="pt-sp-top"><td rowspan="3">2</td><td>1.2</td><td>m</td></tr>
        <tr class="pt-sp-middle"><td colspan="2">
          Desc 2
          <a id="add102" onclick="addRESpecRemark('102','NE','500')">Add</a>
          <a id="edit102" class="hide" onclick="addRESpecRemark('102','NE','500')">Edit</a>
        </td></tr>
        <tr class="pt-sp-bottom">${makeBottomTds()}</tr>

        <tr class="pt-sp-top"><td rowspan="3">3</td><td>1.3</td><td>m</td></tr>
        <tr class="pt-sp-middle"><td colspan="2">
          Desc 3
          <a class="pt-view" onclick="addRESpecRemark('103','V','500')">View</a>
        </td></tr>
        <tr class="pt-sp-bottom">${makeBottomTds()}</tr>
      </tbody></table>
    `;
    const devParsed = reBatch.parseReDeviationStatementHtml(devHtml);
    assert.equal(devParsed.ok, true);
    assert.equal(devParsed.bySpecId.get('101').hasRemark, true);
    assert.equal(devParsed.bySpecId.get('102').hasRemark, null);
    assert.equal(devParsed.bySpecId.get('103').hasRemark, null);
  }

  // ---------------------------------------------------------------------------
  // 7.5 Carry-forward RE(n-1) -> RE(n) & session restore
  // ---------------------------------------------------------------------------
  {
    const priorItems = [
      { slNo: '1', specCode: '1.10.3', desc: 'Wiring   point   with 1.5 sqmm', remark: 'Old remark for wiring' },
      { slNo: '2', specCode: '', desc: 'Fallback item', remark: 'Matched by slNo' },
    ];
    const currentItems = [
      { headspecid: '301', slNo: '5', specCode: '1.10.3', desc: 'wiring point with 1.5 sqmm', hasRemark: false },
      { headspecid: '302', slNo: '2', specCode: '9.9.9', desc: 'Different desc', hasRemark: false },
      { headspecid: '303', slNo: '1', specCode: '1.10.3', desc: 'Wiring point with 1.5 sqmm', hasRemark: true },
    ];
    const matched = reRemarks.matchPriorRemarks(currentItems, priorItems, 'RE1');
    assert.equal(matched.get('301').text, 'Old remark for wiring');
    assert.equal(matched.get('301').sourceLabel, 'RE1');
    assert.equal(matched.get('302').text, 'Matched by slNo');
    assert.ok(!matched.has('303'), 'Must not suggest carry-forward when current item already has a remark');

    const callSeq = [];
    let restoredCount = 0;
    const postFormPrior = async (ep, params) => {
      callSeq.push({ ep, params });
      if (ep === 'showReList.pro') {
        return `
          <table><tbody>
            <tr><td>RE1</td><td>Approved</td><td><a onclick="editRe('801')">View</a></td></tr>
            <tr><td>RE2</td><td>Pending</td><td><a onclick="editRe('802')">Edit</a></td></tr>
          </tbody></table>
        `;
      }
      if (ep === 'approved_re_deviation_statement.pro') {
        assert.equal(params.estId, '801');
        return `
          <div id="headOrder"><div class="pt-num-sidebar">
            <a class="active" onclick="viewApprovedHead('1','7001')">1</a>
          </div></div>
          <table id="pt-specifications"><tbody>
            <tr class="pt-sp-top"><td rowspan="3">1</td><td>1.10.3</td><td>pt</td></tr>
            <tr class="pt-sp-middle"><td colspan="2">
              <p class="sp-content">Wiring point</p>
              <a class="pt-view" onclick="addRESpecRemark('901','V','801')">View</a>
            </td></tr>
            <tr class="pt-sp-bottom">${'<td>1</td>'.repeat(16)}</tr>
          </tbody></table>
        `;
      }
      if (ep === 'add_re_spec_remark.pro') {
        assert.equal(params.estId, '801');
        assert.equal(params.pType, 'V');
        return '<div class="modal-body">Prior RE1 wiring justification</div>';
      }
      if (ep === 'save_re_spec_remarks.pro') {
        throw new Error('Carry-forward must NEVER auto-save');
      }
      return '';
    };

    const cfRes = await reRemarks.loadPriorReRemarksForContext({
      estMainId: '802',
      currentHeadOrder: '1',
      currentItems: [
        { headspecid: '401', slNo: '1', specCode: '1.10.3', desc: 'Wiring point', hasRemark: false },
        { headspecid: '402', slNo: '1', specCode: '1.10.3', desc: 'Wiring point', hasRemark: true },
      ],
      postForm: postFormPrior,
      restoreCurrentSession: async () => {
        restoredCount++;
      },
    });
    assert.equal(restoredCount, 1, 'restoreCurrentSession must be called once after prior RE fetch');
    assert.equal(cfRes.priorLabel, 'RE1');
    assert.equal(cfRes.suggestions.get('401').text, 'Prior RE1 wiring justification');
    assert.ok(!cfRes.suggestions.has('402'), 'Item with existing remark must not receive carry-forward suggestion');
    assert.equal(
      callSeq.some((c) => c.ep === 'save_re_spec_remarks.pro'),
      false,
      'Carry-forward must never auto-save'
    );

    // Even when a prior fetch fails, restoreCurrentSession MUST still run
    let restoredOnErr = 0;
    await reRemarks.loadPriorReRemarksForContext({
      estMainId: '802',
      currentHeadOrder: '1',
      currentItems: [{ headspecid: '401', slNo: '1', specCode: '1.10.3', desc: 'Wiring point', hasRemark: false }],
      postForm: async (ep) => {
        if (ep === 'showReList.pro') {
          return '<table><tr><td>RE1</td><td>Approved</td><td><a onclick="editRe(\'801\')">View</a></td></tr><tr><td>RE2</td><td>Pending</td><td><a onclick="editRe(\'802\')">Edit</a></td></tr></table>';
        }
        throw new Error('Network failure on prior RE');
      },
      restoreCurrentSession: async () => {
        restoredOnErr++;
      },
    });
    assert.equal(restoredOnErr, 1, 'restoreCurrentSession must ALWAYS run even if prior fetch fails');
  }

  // ---------------------------------------------------------------------------
  // 7.6 Selector guard, getCachedRemark API, and syncNow idempotency (RED)
  // ---------------------------------------------------------------------------
  {
    assert.ok(
      String(shared.P3H_UI_INTERNAL_SELECTOR).includes('.p3h-re-remark-slot'),
      'P3H_UI_INTERNAL_SELECTOR must include .p3h-re-remark-slot'
    );
    assert.ok(
      String(shared.P3H_UI_INTERNAL_SELECTOR).includes('.p3h-re-remark-bar'),
      'P3H_UI_INTERNAL_SELECTOR must include .p3h-re-remark-bar'
    );
    assert.ok(
      String(shared.P3H_UI_INTERNAL_SELECTOR).includes('.p3h-re-remark-cf-banner'),
      'P3H_UI_INTERNAL_SELECTOR must include .p3h-re-remark-cf-banner'
    );

    reRemarks.clearCache();
    assert.equal(
      typeof reRemarks.getCachedRemark,
      'function',
      'reRemarks.getCachedRemark must be exported'
    );
    assert.equal(
      reRemarks.getCachedRemark('9901', '701'),
      null,
      'getCachedRemark must return null pre-fetch'
    );

    const cachePostForm = async (ep, params) => {
      if (ep === 'add_re_spec_remark.pro') {
        return '<div class="modal-body"><textarea id="estSPecRemark">Cached remark</textarea></div>';
      }
      if (ep === 'save_re_spec_remarks.pro') {
        return JSON.stringify({
          busstatus: 'T',
          estheadspecid: params.estHeadSpecId,
          message: 'Saved',
          token: 't10',
        });
      }
      return '';
    };
    await reRemarks.fetchRemark({
      estId: '9901',
      sid: '701',
      editable: true,
      postForm: cachePostForm,
    });
    const afterFetch = reRemarks.getCachedRemark('9901', '701');
    assert.ok(afterFetch && afterFetch.known === true, 'getCachedRemark must return cached entry post-fetch');
    assert.equal(afterFetch.text, 'Cached remark');
    assert.equal(afterFetch.hasRemark, true);

    await reRemarks.saveRemark({
      estId: '9901',
      sid: '702',
      remarks: 'Saved directly',
      editable: true,
      postForm: cachePostForm,
    });
    const afterSave = reRemarks.getCachedRemark('9901', '702');
    assert.ok(afterSave && afterSave.known === true, 'getCachedRemark must return cached entry post-save');
    assert.equal(afterSave.text, 'Saved directly');

    reRemarks.clearCache();
    assert.equal(
      reRemarks.getCachedRemark('9901', '701'),
      null,
      'getCachedRemark must return null after clearCache()'
    );

    const idemDoc = parseRichHtml(`
      <html><body>
        <div id="pt-parent">
          <div class="box-body">
            <div>DEVIATION STATEMENT</div>
            <table id="pt-specifications">
              <tbody>
                <tr class="pt-sp-top specSelect head1"><td rowspan="3">1</td><td>1.1</td><td>cum</td></tr>
                <tr class="pt-sp-middle specSelect head1">
                  <td colspan="2">
                    <div class="sp-content-wrap"><p class="sp-content">Earthwork</p></div>
                    <a id="add710" onclick="addRESpecRemark('710','NE','9902')">Add</a>
                    <a id="edit710" class="hide" onclick="addRESpecRemark('710','NE','9902')">Edit</a>
                  </td>
                </tr>
                <tr class="pt-sp-bottom specSelect head1"><td>10</td><td>100</td><td>1000</td></tr>
              </tbody>
            </table>
          </div>
        </div>
      </body></html>
    `);
    const priorSuggestions = new Map([
      ['710', { sourceLabel: 'RE1', text: 'Prior soil stratum reason' }],
    ]);
    const idemPostForm = async (ep) => {
      if (ep === 'add_re_spec_remark.pro') {
        return '<div class="modal-body"><textarea id="estSPecRemark"></textarea></div>';
      }
      return '';
    };
    await reRemarks.syncNow(idemDoc, {
      postForm: idemPostForm,
      priorSuggestions,
      priorLabel: 'RE1',
    });
    const bannerEl = idemDoc.querySelector('.p3h-re-remark-cf-banner');
    const slotEl = idemDoc.querySelector('.p3h-re-remark-slot');
    assert.ok(bannerEl && bannerEl.firstChild, 'Expected carry-forward banner rendered');
    assert.ok(slotEl && slotEl.firstChild, 'Expected remark slot rendered');
    assert.equal(
      bannerEl.matches(shared.P3H_UI_INTERNAL_SELECTOR),
      true,
      'Banner element must match shared.P3H_UI_INTERNAL_SELECTOR'
    );
    const bannerFirstChild = bannerEl.firstChild;
    const slotFirstChild = slotEl.firstChild;

    await reRemarks.syncNow(idemDoc, {
      postForm: idemPostForm,
      priorSuggestions,
      priorLabel: 'RE1',
    });
    assert.equal(
      idemDoc.querySelector('.p3h-re-remark-cf-banner').firstChild,
      bannerFirstChild,
      'Repeated syncNow with unchanged suggestions must preserve banner DOM node (no innerHTML wipe)'
    );
    assert.equal(
      idemDoc.querySelector('.p3h-re-remark-slot').firstChild,
      slotFirstChild,
      'Repeated syncNow with unchanged slot must preserve slot DOM node (no innerHTML wipe)'
    );
  }

  // ---------------------------------------------------------------------------
  // 7.7 Live portal HTML structure + non-blocking multi-RE carry-forward & restore
  // ---------------------------------------------------------------------------
  {
    reRemarks.clearCache();
    const liveCompHtml = `
      <html><body>
        <ul id="pt-side-menu-full">
          <li><a onclick="callre('264676')">RE</a></li>
        </ul>
        <div id="pt-heading">Test Work / RE 2</div>
        <div class="pt-left-est">
          <div class="pt-number-scroll">
            <a class="active" onclick="call_deviation_stmnt_head(2670012980,2678935556)"><span class="num">2</span></a>
          </div>
        </div>
        <div id="pt-parent">
          <table id="pt-specifications">
            <tbody>
              <tr class="pt-sp-top">
                <td rowspan="3">1</td>
                <td>1.10.3</td>
                <td>pt</td>
                <td>
                  <a id="add7001"><i class="fa fa-plus" onclick="addRESpecRemark('7001','NE','2670012980')"></i></a>
                  <a id="edit7001" class="text-teal hide"><i class="fa fa-edit" onclick="addRESpecRemark('7001','NE','2670012980')"></i></a>
                </td>
              </tr>
              <tr class="pt-sp-middle">
                <td colspan="16">
                  <div class="sp-content-wrap"><p class="sp-content">Wiring point</p></div>
                </td>
              </tr>
              <tr class="pt-sp-bottom">${'<td>1</td>'.repeat(16)}</tr>
            </tbody>
          </table>
        </div>
      </body></html>
    `;
    const liveDoc = parseRichHtml(liveCompHtml);
    const liveCtx = reRemarks.extractComparativeContext(liveDoc);
    assert.equal(liveCtx.estId, '2670012980');
    assert.equal(liveCtx.estMainId, '264676');
    assert.equal(liveCtx.headOrderNo, '2');
    assert.equal(liveCtx.headId, '2678935556');
    assert.equal(liveCtx.items.length, 1);
    assert.equal(liveCtx.items[0].sid, '7001');
    assert.equal(liveCtx.items[0].slNo, '1');
    assert.equal(liveCtx.items[0].specCode, '1.10.3');

    const liveCalls = [];
    const livePostForm = async (ep, params) => {
      liveCalls.push({ ep, params });
      if (ep === 'showReList.pro') {
        assert.equal(params.estMainId, '264676');
        return `
          <table><tbody>
            <tr><td>RE 1</td><td>Approved</td><td><a onclick="call_revised_Estimation_view('2660000001')">View</a></td></tr>
            <tr><td>RE 2</td><td>Pending</td><td><a onclick="call_revised_estimation_basic('2670012980')">Edit</a></td></tr>
          </tbody></table>
        `;
      }
      if (ep === 'approved_re_deviation_statement.pro') {
        assert.equal(params.estId, '2660000001');
        if (!params.estHeadId) {
          return `
            <div class="pt-left-est"><div class="pt-number-scroll">
              <a class="active" onclick="call_approved_deviation_stmnt_head(2660000001,2660000011)"><span class="num">1</span></a>
              <a onclick="call_approved_deviation_stmnt_head(2660000001,2660000012)"><span class="num">2</span></a>
            </div></div>
          `;
        }
        assert.equal(params.estHeadId, '2660000012');
        return `
          <div class="pt-left-est"><div class="pt-number-scroll">
            <a onclick="call_approved_deviation_stmnt_head(2660000001,2660000011)"><span class="num">1</span></a>
            <a class="active" onclick="call_approved_deviation_stmnt_head(2660000001,2660000012)"><span class="num">2</span></a>
          </div></div>
          <table id="pt-specifications"><tbody>
            <tr class="pt-sp-top">
              <td rowspan="3">1</td><td>1.10.3</td><td>pt</td>
              <td><a class="me-1 pt-view"><i onclick="addRESpecRemark('6001','V','2660000001')"></i></a></td>
            </tr>
            <tr class="pt-sp-middle"><td colspan="16"><div class="sp-content-wrap"><p class="sp-content">Wiring point</p></div></td></tr>
            <tr class="pt-sp-bottom">${'<td>1</td>'.repeat(16)}</tr>
          </tbody></table>
        `;
      }
      if (ep === 'add_re_spec_remark.pro') {
        assert.deepEqual(params, { estHeadSpecId: '6001', pType: 'V', estId: '2660000001' });
        return '<div class="modal-body">Prior RE 1 remark</div>';
      }
      if (ep === 're_deviation_statement.pro') {
        assert.deepEqual(params, { estid: '2670012980', estHeadId: '2678935556' });
        return '<div>restored</div>';
      }
      return '';
    };

    const syncRes = await reRemarks.syncComparative(liveDoc, { postForm: livePostForm });
    const midTd = liveDoc.querySelector('tr.pt-sp-middle > td[colspan="16"]');
    const wrapEl = midTd.querySelector('.sp-content-wrap');
    const mountedSlot = wrapEl.nextElementSibling;
    assert.ok(mountedSlot && mountedSlot.classList.contains('p3h-re-remark-slot'), 'Slot must mount right after .sp-content-wrap');
    assert.ok(syncRes.carryForwardPromise, 'Multi-RE comparative sync should launch non-blocking carry-forward');

    await syncRes.carryForwardPromise;
    assert.ok(mountedSlot.textContent.includes('From RE 1: Prior RE 1 remark'));
    const bannerBtn = liveDoc.querySelector('.p3h-re-remark-apply-all-btn');
    assert.ok(bannerBtn && bannerBtn.textContent.includes('Apply all RE 1 remarks'));
    assert.equal(
      liveCalls.some(
        (c) =>
          c.ep === 're_deviation_statement.pro' &&
          c.params.estid === '2670012980' &&
          c.params.estHeadId === '2678935556'
      ),
      true,
      'Must restore current comparative session via re_deviation_statement.pro'
    );
  }

  // ---------------------------------------------------------------------------
  // 7.8 Live-verified remark regressions: progressive wave, pre-fetch, RE1/RE2 CF,
  //     syncRePage/syncReEditor & renderEmbookStrip/syncNow
  // ---------------------------------------------------------------------------
  {
    // 7.8.1 Progressive wave fetch + syncGen cancellation on clearCache() / work switch
    reRemarks.clearCache();
    const waveCompHtml = `
      <html><body>
        <div class="pt-left-est"><div class="pt-number-scroll">
          <a class="active" onclick="call_deviation_stmnt_head(2670012980, 2678935556)"><span class="num">1</span></a>
        </div></div>
        <div id="pt-parent">
          <table id="pt-specifications"><tbody>
            <tr class="pt-sp-top"><td rowspan="3">1</td><td>1.1</td><td>m</td></tr>
            <tr class="pt-sp-middle"><td colspan="2">
              <p class="sp-content">Wave Item 1</p>
              <a id="add801" onclick="addRESpecRemark('801','NE','2678935556')">Add</a>
              <a id="edit801" class="hide" onclick="addRESpecRemark('801','NE','2678935556')">Edit</a>
            </td></tr>
            <tr class="pt-sp-bottom"><td>1</td><td>1</td><td>1</td></tr>
            <tr class="pt-sp-top"><td rowspan="3">2</td><td>1.2</td><td>m</td></tr>
            <tr class="pt-sp-middle"><td colspan="2">
              <p class="sp-content">Wave Item 2</p>
              <a id="add802" onclick="addRESpecRemark('802','NE','2678935556')">Add</a>
              <a id="edit802" class="hide" onclick="addRESpecRemark('802','NE','2678935556')">Edit</a>
            </td></tr>
            <tr class="pt-sp-bottom"><td>1</td><td>1</td><td>1</td></tr>
          </tbody></table>
        </div>
      </body></html>
    `;
    const waveDoc = parseRichHtml(waveCompHtml);
    const waveCalls = [];
    let resolveWave1 = null;
    const postBatchWave1 = (specs, opts) => {
      waveCalls.push({ specs, opts });
      return new Promise((resolve) => {
        resolveWave1 = resolve;
      });
    };

    const syncWavePromise = reRemarks.syncComparative(waveDoc, {
      postForm: async () => '',
      postBatchWave: postBatchWave1,
    });
    await new Promise((r) => setTimeout(r, 10));

    assert.equal(waveCalls.length, 1, 'Expected syncComparative to invoke postBatchWave once');
    assert.equal(waveCalls[0].opts && waveCalls[0].opts.concurrency, 6, 'Wave must use concurrency: 6');
    assert.equal(
      waveCalls[0].specs.every((s) => s.endpoint === 'add_re_spec_remark.pro' && s.validatePortalHtml === false),
      true,
      'Every remark wave spec must target add_re_spec_remark.pro with validatePortalHtml: false'
    );
    assert.equal(
      waveDoc.querySelectorAll('.p3h-re-remark-slot').length,
      2,
      'All .p3h-re-remark-slot elements must mount immediately BEFORE wave resolves'
    );

    const resultsByKey1 = new Map();
    for (const s of waveCalls[0].specs) {
      const k = s.key || `${s.endpoint}|${s.params.estHeadSpecId}`;
      resultsByKey1.set(
        k,
        `<div class="modal-body"><textarea id="estSPecRemark">Wave remark ${s.params.estHeadSpecId}</textarea></div>`
      );
    }
    resolveWave1({ resultsByKey: resultsByKey1, errorsByKey: new Map() });
    const waveSyncRes = await syncWavePromise;
    if (waveSyncRes && waveSyncRes.remarkWavePromise) await waveSyncRes.remarkWavePromise;
    if (waveSyncRes && waveSyncRes.fetchPromise) await waveSyncRes.fetchPromise;
    await new Promise((r) => setTimeout(r, 15));

    const mountedWaveSlots = waveDoc.querySelectorAll('.p3h-re-remark-slot');
    assert.ok(mountedWaveSlots[0].textContent.includes('Wave remark 801'));
    assert.ok(mountedWaveSlots[1].textContent.includes('Wave remark 802'));

    // Stale wave results after syncGen change (clearCache / work switch) must be ignored
    reRemarks.clearCache();
    const staleDoc = parseRichHtml(waveCompHtml);
    let resolveStaleWave = null;
    const staleWaveSpecs = [];
    const staleSyncPromise = reRemarks.syncComparative(staleDoc, {
      postForm: async () => '',
      postBatchWave: (specs) => {
        staleWaveSpecs.push(...specs);
        return new Promise((resolve) => {
          resolveStaleWave = resolve;
        });
      },
    });
    await new Promise((r) => setTimeout(r, 10));
    reRemarks.clearCache(); // changes syncGen mid-flight

    const staleResults = new Map();
    for (const s of staleWaveSpecs) {
      const k = s.key || `${s.endpoint}|${s.params.estHeadSpecId}`;
      staleResults.set(k, '<div class="modal-body"><textarea id="estSPecRemark">Stale remark</textarea></div>');
    }
    resolveStaleWave({ resultsByKey: staleResults, errorsByKey: new Map() });
    const staleRes = await staleSyncPromise;
    if (staleRes && staleRes.remarkWavePromise) await staleRes.remarkWavePromise;
    if (staleRes && staleRes.fetchPromise) await staleRes.fetchPromise;
    await new Promise((r) => setTimeout(r, 15));

    assert.equal(
      staleDoc.querySelector('.p3h-re-remark-slot').textContent.includes('Stale remark'),
      false,
      'Stale wave results must be ignored after syncGen changes'
    );

    // 7.8.2 openSlotEditor pre-fetches on uncached slot and populates textarea with "qwe"
    reRemarks.clearCache();
    const prefetchReDoc = parseRichHtml(`
      <div>
        <table id="pt-specifications"><tbody>
          <tr id="td-901" class="pt-sp-top"><td onclick="re_to_be_executed(901);">1</td></tr>
          <tr class="pt-sp-middle"><td><p class="sp-content">Uncached item</p><div class="pt-wz"></div></td></tr>
        </tbody></table>
      </div>
    `);
    const prefetchCalls = [];
    let allowPrefetchClickFetch = false;
    await reRemarks.syncReEditor(prefetchReDoc, {
      reEstId: '2678935556',
      postBatchWave: null,
      postForm: async (ep, params) => {
        prefetchCalls.push({ ep, params });
        if (!allowPrefetchClickFetch) {
          throw new Error('Initial batch unavailable');
        }
        if (ep === 'add_re_spec_remark.pro') {
          return '<div class="modal-body"><textarea id="estSPecRemark">qwe</textarea></div>';
        }
        return '';
      },
    });
    assert.equal(
      reRemarks.getCachedRemark('2678935556', '901'),
      null,
      'Failed initial fetch must leave slot uncached before click'
    );
    const prefetchSlot = prefetchReDoc.querySelector('.p3h-re-remark-slot');
    assert.ok(prefetchSlot, 'Expected .p3h-re-remark-slot for uncached item');
    const callsBeforeClick = prefetchCalls.length;
    allowPrefetchClickFetch = true;
    prefetchSlot.querySelector('button').click();
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(
      prefetchCalls.slice(callsBeforeClick).some((c) => c.ep === 'add_re_spec_remark.pro' && c.params.estHeadSpecId === '901'),
      true,
      'Clicking Edit/Add on uncached slot must trigger fetchRemark first'
    );
    const prefetchTa = prefetchSlot.querySelector('.p3h-re-remark-textarea');
    assert.ok(prefetchTa, 'Expected textarea to open after pre-fetch');
    assert.equal(prefetchTa.value, 'qwe', 'Textarea must be populated with pre-fetched "qwe"');

    // 7.8.3 RE 1 vs RE 2 carry-forward + call_approved_deviation_stmnt_head + CF banner clear
    reRemarks.clearCache();
    const re1Doc = parseRichHtml(`
      <html><body>
        <ul id="pt-side-menu-full"><li><a onclick="callre('264676')">RE</a></li></ul>
        <div id="pt-heading">Test Work / RE 1</div>
        <div class="pt-left-est"><div class="pt-number-scroll">
          <a class="active" onclick="call_deviation_stmnt_head(2670012980, 2678935556)"><span class="num">1</span></a>
        </div></div>
        <div id="pt-parent"><table id="pt-specifications"><tbody>
          <tr class="pt-sp-top"><td rowspan="3">1</td><td>1.1</td><td>m</td></tr>
          <tr class="pt-sp-middle"><td colspan="2">
            <p class="sp-content">RE1 Item</p>
            <a id="add711" onclick="addRESpecRemark('711','NE','2678935556')">Add</a>
            <a id="edit711" class="hide" onclick="addRESpecRemark('711','NE','2678935556')">Edit</a>
          </td></tr>
          <tr class="pt-sp-bottom"><td>1</td><td>1</td><td>1</td></tr>
        </tbody></table></div>
      </body></html>
    `);
    const re1Calls = [];
    const re1Res = await reRemarks.syncComparative(re1Doc, {
      postForm: async (ep, params) => {
        re1Calls.push({ ep, params });
        if (ep === 'add_re_spec_remark.pro') {
          return '<div class="modal-body"><textarea id="estSPecRemark"></textarea></div>';
        }
        return '';
      },
    });
    if (re1Res.carryForwardPromise) await re1Res.carryForwardPromise;
    assert.equal(
      re1Calls.filter((c) => c.ep === 'showReList.pro').length,
      0,
      'On /RE 1 heading, syncComparative must make 0 showReList.pro calls even when callre(264676) is present'
    );

    reRemarks.clearCache();
    const re2Doc = parseRichHtml(`
      <html><body>
        <ul id="pt-side-menu-full"><li><a onclick="callre('264676')">RE</a></li></ul>
        <div id="pt-heading">Test Work / RE 2</div>
        <div class="pt-left-est"><div class="pt-number-scroll">
          <a class="active" onclick="call_deviation_stmnt_head(2670012999, 2678935556)"><span class="num">2</span></a>
        </div></div>
        <div id="pt-parent"><table id="pt-specifications"><tbody>
          <tr class="pt-sp-top"><td rowspan="3">1</td><td>1.10.3</td><td>pt</td></tr>
          <tr class="pt-sp-middle"><td colspan="2">
            <div class="sp-content-wrap"><p class="sp-content">Wiring point</p></div>
            <a id="add7001" onclick="addRESpecRemark('7001','NE','2678935556')">Add</a>
            <a id="edit7001" class="hide" onclick="addRESpecRemark('7001','NE','2678935556')">Edit</a>
          </td></tr>
          <tr class="pt-sp-bottom">${'<td>1</td>'.repeat(16)}</tr>
          <tr class="pt-sp-top"><td rowspan="3">2</td><td>1.10.4</td><td>pt</td></tr>
          <tr class="pt-sp-middle"><td colspan="2">
            <div class="sp-content-wrap"><p class="sp-content">Switch socket</p></div>
            <a id="add7002" onclick="addRESpecRemark('7002','NE','2678935556')">Add</a>
            <a id="edit7002" class="hide" onclick="addRESpecRemark('7002','NE','2678935556')">Edit</a>
          </td></tr>
          <tr class="pt-sp-bottom">${'<td>1</td>'.repeat(16)}</tr>
        </tbody></table></div>
      </body></html>
    `);
    const re2Calls = [];
    const re2Res = await reRemarks.syncComparative(re2Doc, {
      postForm: async (ep, params) => {
        re2Calls.push({ ep, params });
        if (ep === 'showReList.pro') {
          return `
            <table><tbody>
              <tr><td>RE 1</td><td>Approved</td><td><a onclick="call_revised_Estimation_view('2660000001')">View</a></td></tr>
              <tr><td>RE 2</td><td>Pending</td><td><a onclick="call_revised_estimation_basic('2678935556')">Edit</a></td></tr>
            </tbody></table>
          `;
        }
        if (ep === 'approved_re_deviation_statement.pro') {
          if (!params.estHeadId) {
            return `
              <div class="pt-left-est"><div class="pt-number-scroll">
                <a class="active" onclick="call_approved_deviation_stmnt_head(2670012901, 2660000001)"><span class="num">1</span></a>
                <a onclick="call_approved_deviation_stmnt_head(2670012980, 2678935556)"><span class="num">2</span></a>
              </div></div>
            `;
          }
          assert.equal(
            params.estHeadId,
            '2670012980',
            'call_approved_deviation_stmnt_head(2670012980, 2678935556) must map headId === 2670012980'
          );
          return `
            <div class="pt-left-est"><div class="pt-number-scroll">
              <a onclick="call_approved_deviation_stmnt_head(2670012901, 2660000001)"><span class="num">1</span></a>
              <a class="active" onclick="call_approved_deviation_stmnt_head(2670012980, 2678935556)"><span class="num">2</span></a>
            </div></div>
            <table id="pt-specifications"><tbody>
              <tr class="pt-sp-top"><td rowspan="3">1</td><td>1.10.3</td><td>pt</td><td><a class="pt-view" onclick="addRESpecRemark('6001','V','2660000001')">V</a></td></tr>
              <tr class="pt-sp-middle"><td colspan="2"><p class="sp-content">Wiring point</p></td></tr>
              <tr class="pt-sp-bottom">${'<td>1</td>'.repeat(16)}</tr>
              <tr class="pt-sp-top"><td rowspan="3">2</td><td>1.10.4</td><td>pt</td><td><a class="pt-view" onclick="addRESpecRemark('6002','V','2660000001')">V</a></td></tr>
              <tr class="pt-sp-middle"><td colspan="2"><p class="sp-content">Switch socket</p></td></tr>
              <tr class="pt-sp-bottom">${'<td>1</td>'.repeat(16)}</tr>
            </tbody></table>
          `;
        }
        if (ep === 'add_re_spec_remark.pro') {
          if (params.estId === '2660000001') {
            return `<div class="modal-body">Prior ${params.estHeadSpecId}</div>`;
          }
          return '<div class="modal-body"><textarea id="estSPecRemark"></textarea></div>';
        }
        if (ep === 'save_re_spec_remarks.pro') {
          return JSON.stringify({ busstatus: 'T', estheadspecid: params.estHeadSpecId, message: 'Saved', token: 't1' });
        }
        return '<div>ok</div>';
      },
    });
    assert.ok(re2Res.carryForwardPromise, 'On /RE 2 heading, carry-forward must trigger');
    await re2Res.carryForwardPromise;
    assert.equal(
      re2Calls.some((c) => c.ep === 'approved_re_deviation_statement.pro' && c.params.estHeadId === '2670012980'),
      true,
      'Expected approved_re_deviation_statement.pro to receive estHeadId === 2670012980'
    );
    const cfBanner1 = re2Doc.querySelector('.p3h-re-remark-cf-banner');
    assert.ok(cfBanner1 && cfBanner1.textContent.includes('2 carry-forward'), 'Expected 2 CF suggestions in banner');

    // Apply single item 7001 -> banner must update to 1
    re2Doc.querySelector('.p3h-re-remark-apply-btn').click();
    await new Promise((r) => setTimeout(r, 15));
    const cfBanner2 = re2Doc.querySelector('.p3h-re-remark-cf-banner');
    assert.ok(cfBanner2 && cfBanner2.textContent.includes('1 carry-forward'), 'CF banner must update to 1 after applying single item');

    // Save remaining item 7002 via inline editor -> banner must clear
    const slot7002 = re2Doc.querySelectorAll('.p3h-re-remark-slot')[1];
    slot7002.querySelector('.p3h-re-remark-add-btn').click();
    await new Promise((r) => setTimeout(r, 15));
    slot7002.querySelector('.p3h-re-remark-textarea').value = 'Manual RE2 remark';
    slot7002.querySelector('.p3h-re-remark-save-btn').click();
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(
      re2Doc.querySelector('.p3h-re-remark-cf-banner'),
      null,
      'CF banner must be removed once last suggested item is saved'
    );

    // 7.8.4 syncRePage / syncReEditor: prefers reEstId over estMainId, never falls back to #estEditId ("1"),
    //       handles non-Array HTMLCollection-like wz.children, loads remark into .pt-wz sibling slot
    reRemarks.clearCache();
    const estEditOneDoc = parseRichHtml(`
      <div>
        <input type="hidden" id="estEditId" value="1">
        <table id="pt-specifications"><tbody>
          <tr id="td-950" class="pt-sp-top"><td onclick="re_to_be_executed(950);">1</td></tr>
          <tr class="pt-sp-middle"><td><p class="sp-content">Item 950</p><div class="pt-wz"></div></td></tr>
        </tbody></table>
      </div>
    `);
    const estEditCalls = [];
    const noIdRes = await reRemarks.syncReEditor(estEditOneDoc, {
      devBySpecId: new Map([['950', { headspecid: '950', hasRemark: true }]]),
      postForm: async (ep, params) => {
        estEditCalls.push({ ep, params });
        return '';
      },
    });
    assert.equal(noIdRes.active, false, 'syncReEditor without reEstId must NOT fall back to #estEditId value="1"');
    assert.equal(estEditCalls.length, 0, 'Must make 0 requests when only #estEditId value="1" is present');

    reRemarks.clearCache();
    const reHtmlColDoc = parseRichHtml(`
      <div>
        <input type="hidden" id="estEditId" value="1">
        <table id="pt-specifications"><tbody>
          <tr id="td-951" class="pt-sp-top"><td onclick="re_to_be_executed(951);">1</td></tr>
          <tr class="pt-sp-middle"><td>
            <p class="sp-content">Item 951</p>
            <div class="pt-wz"><div class="p3h-re-item-helper">helper</div></div>
          </td></tr>
        </tbody></table>
      </div>
    `);
    const wzEl = reHtmlColDoc.querySelector('.pt-wz');
    const rawWzChildren = wzEl.children;
    Object.defineProperty(wzEl, 'children', {
      configurable: true,
      get() {
        const col = {
          length: rawWzChildren.length,
          item: (idx) => rawWzChildren[idx] || null,
          push: (...a) => rawWzChildren.push(...a),
          indexOf: (x) => rawWzChildren.indexOf(x),
          splice: (...a) => rawWzChildren.splice(...a),
        };
        for (let i = 0; i < rawWzChildren.length; i++) col[i] = rawWzChildren[i];
        return col;
      },
    });
    assert.equal(Array.isArray(wzEl.children), false, 'Test setup: wz.children must be non-Array HTMLCollection-like');

    const rePageCalls = [];
    await reRemarks.syncRePage(
      reHtmlColDoc,
      { devBySpecId: new Map([['951', { headspecid: '951', hasRemark: true }]]) },
      { reEstId: '2678935556', estMainId: '264676' },
      {
        estMainId: '264676',
        reEstId: '2678935556',
        postForm: async (ep, params) => {
          rePageCalls.push({ ep, params });
          return '<div class="modal-body"><textarea id="estSPecRemark">RE page sibling remark</textarea></div>';
        },
      }
    );
    assert.equal(rePageCalls.length, 1);
    assert.equal(rePageCalls[0].params.estId, '2678935556', 'syncRePage/syncReEditor must prefer reEstId over estMainId');
    const wzSlot = wzEl.querySelector('.p3h-re-remark-slot');
    const wzHelper = wzEl.querySelector('.p3h-re-item-helper');
    assert.ok(wzSlot && wzHelper, 'Expected .p3h-re-remark-slot and .p3h-re-item-helper inside .pt-wz');
    assert.equal(wzHelper.contains(wzSlot), false);
    assert.equal(wzSlot.parentElement, wzHelper.parentElement);
    assert.ok(wzSlot.textContent.includes('RE page sibling remark'));

    // 7.8.5 renderEmbookStrip (reEstId, onSaved, cache-miss fetch via sessionRunner) & syncNow -> refreshBarForRemarks
    reRemarks.clearCache();
    const stripDoc = parseRichHtml(`
      <div id="pt-parent">
        <div id="pt-slide-right">
          <div id="p3h-emb-tbe-bar">
            <div class="p3h-re-remark-bar"></div>
          </div>
          <div id="tabsContent"><input type="hidden" id="esthead_sepcid" value="651"></div>
        </div>
      </div>
    `);
    const stripBar = stripDoc.querySelector('.p3h-re-remark-bar');
    const stripRunnerCalls = [];
    const stripPostCalls = [];
    let onSavedCalls = 0;

    reRemarks.renderEmbookStrip(
      stripBar,
      { headspecid: '651' },
      { reEstId: '2678935556', estMainId: '264676' },
      null,
      {
        doc: stripDoc,
        estMainId: '264676',
        postForm: async (ep, params) => {
          stripPostCalls.push({ ep, params });
          if (ep === 'add_re_spec_remark.pro') {
            return '<div class="modal-body"><textarea id="estSPecRemark">Fetched on miss</textarea></div>';
          }
          if (ep === 'save_re_spec_remarks.pro') {
            return JSON.stringify({ busstatus: 'T', estheadspecid: params.estHeadSpecId, message: 'Saved', token: 't1' });
          }
          return '';
        },
        sessionRunner: async (runnerOpts, fn) => {
          stripRunnerCalls.push(runnerOpts);
          return await fn();
        },
        onSaved: () => {
          onSavedCalls++;
        },
      }
    );
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(stripRunnerCalls.length >= 1, true, 'renderEmbookStrip cache miss must fetch via sessionRunner');
    assert.equal(
      stripPostCalls.some((c) => c.ep === 'add_re_spec_remark.pro' && c.params.estId === '2678935556'),
      true,
      'renderEmbookStrip must use reInfo.reEstId (NOT estMainId)'
    );
    assert.ok(stripBar.textContent.includes('Fetched on miss'));

    stripBar.querySelector('button').click();
    await new Promise((r) => setTimeout(r, 10));
    stripBar.querySelector('.p3h-re-remark-textarea').value = 'Saved via strip';
    stripBar.querySelector('.p3h-re-remark-save-btn').click();
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(onSavedCalls, 1, 'renderEmbookStrip must invoke onSaved callback after save');

    // syncNow(doc) on an e-MBook doc invokes P3H.embookReTbe.refreshBarForRemarks()
    const embSyncDoc = parseRichHtml(`
      <div id="pt-parent">
        <ul id="tabs"><li><a class="nav-link active" onclick="callembookAE('225')">e-MB ENTRY</a></li></ul>
        <form id="addmeasurementtabsaveform"></form>
        <div id="pt-slide-right"><div id="tabsContent"><input type="hidden" id="esthead_sepcid" value="651"></div></div>
        <table id="pt-specifications"><tbody><tr><td>1</td></tr></tbody></table>
      </div>
    `);
    const p3hGlobal = globalThis.__P3H__ || {};
    const origEmbook = p3hGlobal.embookReTbe;
    let refreshBarCalled = 0;
    p3hGlobal.embookReTbe = Object.assign({}, origEmbook || {}, {
      refreshBarForRemarks: () => {
        refreshBarCalled++;
      },
    });
    try {
      await reRemarks.syncNow(embSyncDoc);
      assert.equal(
        refreshBarCalled,
        1,
        'syncNow(doc) on an e-MBook doc must invoke P3H.embookReTbe.refreshBarForRemarks()'
      );
    } finally {
      p3hGlobal.embookReTbe = origEmbook;
    }
  }

  // ---------------------------------------------------------------------------
  // 7.9 Inline UX: click-to-edit, Enter vs Shift+Enter, focusout auto-save,
  //     Cancel/Esc race guards, and SSOT Copy & Paste
  // ---------------------------------------------------------------------------
  {
    reRemarks.clearCache();
    if (typeof reRemarks.setCopiedRemark === 'function') {
      reRemarks.setCopiedRemark('');
    }

    const uxCompHtml = `
      <html><body>
        <div class="pt-left-est">
          <div class="pt-number-scroll">
            <a class="active" onclick="call_deviation_stmnt_head(2670012980, 2678935556)"><span class="num">1</span></a>
          </div>
        </div>
        <div id="pt-parent">
          <table id="pt-specifications">
            <tbody>
              <tr id="td-101" class="pt-sp-top specSelect head1"><td rowspan="3">1</td><td>1.1.1</td><td>m3</td></tr>
              <tr class="pt-sp-middle specSelect head1">
                <td colspan="2">
                  <p class="sp-content">Earthwork excavation</p>
                  <a id="add101" class="hide" onclick="addRESpecRemark('101','NE','2678935556')">Add Remark</a>
                  <a id="edit101" onclick="addRESpecRemark('101','NE','2678935556')">Edit Remark</a>
                </td>
              </tr>
              <tr class="pt-sp-bottom specSelect head1"><td>10</td><td>100</td><td>1000</td></tr>
            </tbody>
          </table>
        </div>
      </body></html>
    `;

    const uxDoc = parseRichHtml(uxCompHtml);
    const uxCalls = [];
    const uxPostForm = async (ep, params) => {
      uxCalls.push({ ep, params });
      if (ep === 'add_re_spec_remark.pro') {
        return '<div class="modal-body"><textarea id="estSPecRemark">Existing note</textarea></div>';
      }
      if (ep === 'save_re_spec_remarks.pro') {
        return JSON.stringify({
          busstatus: 'T',
          estheadspecid: params.estHeadSpecId,
          message: 'Saved',
          token: 't-ux',
        });
      }
      return '';
    };

    await reRemarks.syncComparative(uxDoc, { postForm: uxPostForm });
    const slot101 = uxDoc.querySelector('.p3h-re-remark-slot');
    assert.ok(slot101, 'Expected slot 101 to mount');

    // 1. Click-to-edit on .p3h-re-remark-text
    const textEl1 = slot101.querySelector('.p3h-re-remark-text');
    assert.ok(textEl1, 'Expected .p3h-re-remark-text element');
    assert.equal(textEl1.textContent.trim(), 'Existing note');
    textEl1.click();
    await new Promise((r) => setTimeout(r, 10));

    let ta = slot101.querySelector('.p3h-re-remark-textarea');
    assert.ok(ta, 'Clicking .p3h-re-remark-text must open .p3h-re-remark-textarea');
    assert.equal(ta.value, 'Existing note', 'Editor textarea must be prefilled with existing text');

    // 2. Enter vs Shift+Enter
    ta.value = 'Updated by Enter';
    ta.dispatchEvent({ type: 'keydown', key: 'Enter', shiftKey: true });
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(
      uxCalls.filter((c) => c.ep === 'save_re_spec_remarks.pro').length,
      0,
      'Shift+Enter must NOT trigger save'
    );
    assert.ok(slot101.querySelector('.p3h-re-remark-textarea'), 'Shift+Enter must keep editor open');

    ta.dispatchEvent({ type: 'keydown', key: 'Enter', shiftKey: false });
    await new Promise((r) => setTimeout(r, 15));
    let uxSaves = uxCalls.filter((c) => c.ep === 'save_re_spec_remarks.pro');
    assert.equal(uxSaves.length, 1, 'Enter (without Shift) must save via save_re_spec_remarks.pro');
    assert.equal(uxSaves[0].params.remarks, 'Updated by Enter');
    assert.equal(slot101.querySelector('.p3h-re-remark-textarea'), null, 'Enter save must close the editor');
    assert.ok(slot101.textContent.includes('Updated by Enter'));

    // 3. focusout auto-save & guards
    // 3a. Unchanged text -> 0 saves, closes editor
    slot101.querySelector('.p3h-re-remark-text').click();
    await new Promise((r) => setTimeout(r, 10));
    ta = slot101.querySelector('.p3h-re-remark-textarea');
    assert.ok(ta, 'Expected editor to re-open for unchanged focusout check');
    ta.dispatchEvent({ type: 'focusout', relatedTarget: uxDoc.body });
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(
      uxCalls.filter((c) => c.ep === 'save_re_spec_remarks.pro').length,
      1,
      'focusout when text is unchanged must incur 0 new save calls'
    );
    assert.equal(slot101.querySelector('.p3h-re-remark-textarea'), null, 'Unchanged focusout must close editor');

    // 3b. Empty/whitespace -> 0 saves, closes editor
    slot101.querySelector('.p3h-re-remark-text').click();
    await new Promise((r) => setTimeout(r, 10));
    ta = slot101.querySelector('.p3h-re-remark-textarea');
    ta.value = '   \n\t  ';
    ta.dispatchEvent({ type: 'focusout', relatedTarget: uxDoc.body });
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(
      uxCalls.filter((c) => c.ep === 'save_re_spec_remarks.pro').length,
      1,
      'focusout when text is empty/whitespace must incur 0 new save calls'
    );
    assert.equal(slot101.querySelector('.p3h-re-remark-textarea'), null, 'Empty focusout must close editor');
    assert.ok(slot101.textContent.includes('Updated by Enter'), 'Empty focusout must preserve prior remark');

    // 3c. Changed text -> auto-saves via save_re_spec_remarks.pro and updates slot text
    slot101.querySelector('.p3h-re-remark-text').click();
    await new Promise((r) => setTimeout(r, 10));
    ta = slot101.querySelector('.p3h-re-remark-textarea');
    ta.value = 'Blur saved note';
    ta.dispatchEvent({ type: 'focusout', relatedTarget: uxDoc.body });
    await new Promise((r) => setTimeout(r, 15));
    uxSaves = uxCalls.filter((c) => c.ep === 'save_re_spec_remarks.pro');
    assert.equal(uxSaves.length, 2, 'focusout with changed text must auto-save via save_re_spec_remarks.pro');
    assert.equal(uxSaves[1].params.remarks, 'Blur saved note');
    assert.equal(slot101.querySelector('.p3h-re-remark-textarea'), null, 'Blur auto-save must close editor');
    assert.ok(slot101.textContent.includes('Blur saved note'));

    // 4. Cancel / Esc race guard
    // 4a. mousedown on cancel -> focusout on textarea -> click on cancel => 0 saves
    slot101.querySelector('.p3h-re-remark-text').click();
    await new Promise((r) => setTimeout(r, 10));
    ta = slot101.querySelector('.p3h-re-remark-textarea');
    const cancelBtn = slot101.querySelector('.p3h-re-remark-cancel-btn');
    assert.ok(ta && cancelBtn, 'Expected textarea and cancel button');
    ta.value = 'Cancelled edit should not save';
    cancelBtn.dispatchEvent({ type: 'mousedown' });
    ta.dispatchEvent({ type: 'focusout', relatedTarget: cancelBtn });
    cancelBtn.click();
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(
      uxCalls.filter((c) => c.ep === 'save_re_spec_remarks.pro').length,
      2,
      'Cancel mousedown -> focusout -> click must incur 0 new save calls'
    );
    assert.equal(slot101.querySelector('.p3h-re-remark-textarea'), null, 'Cancel must close editor');
    assert.ok(slot101.textContent.includes('Blur saved note'));

    // 4b. Escape -> focusout => 0 saves
    slot101.querySelector('.p3h-re-remark-text').click();
    await new Promise((r) => setTimeout(r, 10));
    ta = slot101.querySelector('.p3h-re-remark-textarea');
    ta.value = 'Escaped edit should not save';
    ta.dispatchEvent({ type: 'keydown', key: 'Escape' });
    ta.dispatchEvent({ type: 'focusout', relatedTarget: uxDoc.body });
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(
      uxCalls.filter((c) => c.ep === 'save_re_spec_remarks.pro').length,
      2,
      'Escape followed by focusout must incur 0 new save calls'
    );
    assert.equal(slot101.querySelector('.p3h-re-remark-textarea'), null, 'Escape must close editor');
    assert.ok(slot101.textContent.includes('Blur saved note'));

    // 5. SSOT Copy & Paste (getCopiedRemark / setCopiedRemark, copy/paste buttons)
    assert.equal(typeof reRemarks.getCopiedRemark, 'function', 'Expected reRemarks.getCopiedRemark()');
    assert.equal(typeof reRemarks.setCopiedRemark, 'function', 'Expected reRemarks.setCopiedRemark()');
    reRemarks.setCopiedRemark('');
    assert.equal(reRemarks.getCopiedRemark(), '');

    reRemarks.clearCache();
    const roCopyHtml = `
      <html><body>
        <div id="pt-parent">
          <table id="pt-specifications">
            <tbody>
              <tr class="pt-sp-top specSelect head1"><td rowspan="3">1</td><td>2.1</td><td>m2</td></tr>
              <tr class="pt-sp-middle specSelect head1">
                <td colspan="2">
                  <p class="sp-content">Plastering</p>
                  <a class="pt-view" onclick="addRESpecRemark('201','V','901')">View</a>
                </td>
              </tr>
              <tr class="pt-sp-bottom specSelect head1"><td>10</td><td>50</td><td>500</td></tr>
            </tbody>
          </table>
        </div>
      </body></html>
    `;
    const roDoc = parseRichHtml(roCopyHtml);
    await reRemarks.syncComparative(roDoc, {
      postForm: async () => '<div class="modal-body">Approved copyable remark</div>',
    });
    const copyBtn = roDoc.querySelector('.p3h-re-remark-copy-btn');
    assert.ok(copyBtn, 'Read-only/approved slot with a remark must render .p3h-re-remark-copy-btn');
    copyBtn.click();
    assert.equal(
      reRemarks.getCopiedRemark(),
      'Approved copyable remark',
      'Clicking .p3h-re-remark-copy-btn must update getCopiedRemark()'
    );

    const editableCopyPasteHtml = `
      <html><body>
        <div class="pt-left-est">
          <div class="pt-number-scroll">
            <a class="active" onclick="call_deviation_stmnt_head(2670012980, 2678935557)"><span class="num">1</span></a>
          </div>
        </div>
        <div id="pt-parent">
          <table id="pt-specifications">
            <tbody>
              <tr id="td-301" class="pt-sp-top specSelect head1"><td rowspan="3">1</td><td>3.1</td><td>m3</td></tr>
              <tr class="pt-sp-middle specSelect head1">
                <td colspan="2">
                  <p class="sp-content">Item 301</p>
                  <a id="add301" onclick="addRESpecRemark('301','NE','2678935557')">Add</a>
                  <a id="edit301" class="hide" onclick="addRESpecRemark('301','NE','2678935557')">Edit</a>
                </td>
              </tr>
              <tr class="pt-sp-bottom specSelect head1"><td>1</td><td>1</td><td>1</td></tr>
              <tr id="td-302" class="pt-sp-top specSelect head1"><td rowspan="3">2</td><td>3.2</td><td>m3</td></tr>
              <tr class="pt-sp-middle specSelect head1">
                <td colspan="2">
                  <p class="sp-content">Item 302</p>
                  <a id="add302" class="hide" onclick="addRESpecRemark('302','NE','2678935557')">Add</a>
                  <a id="edit302" onclick="addRESpecRemark('302','NE','2678935557')">Edit</a>
                </td>
              </tr>
              <tr class="pt-sp-bottom specSelect head1"><td>1</td><td>1</td><td>1</td></tr>
            </tbody>
          </table>
        </div>
      </body></html>
    `;
    const cpDoc = parseRichHtml(editableCopyPasteHtml);
    const cpCalls = [];
    const cpPostForm = async (ep, params) => {
      cpCalls.push({ ep, params });
      if (ep === 'add_re_spec_remark.pro') {
        if (params.estHeadSpecId === '302') {
          return '<div class="modal-body"><textarea id="estSPecRemark">Initial 302</textarea></div>';
        }
        return '<div class="modal-body"><textarea id="estSPecRemark">   </textarea></div>';
      }
      if (ep === 'save_re_spec_remarks.pro') {
        return JSON.stringify({
          busstatus: 'T',
          estheadspecid: params.estHeadSpecId,
          message: 'Saved',
          token: 't-cp',
        });
      }
      return '';
    };
    await reRemarks.syncComparative(cpDoc, { postForm: cpPostForm });
    const cpSlots = cpDoc.querySelectorAll('.p3h-re-remark-slot');
    assert.equal(cpSlots.length, 2);

    // Editable slots show .p3h-re-remark-paste-btn when a copied remark exists
    const pasteBtn301 = cpSlots[0].querySelector('.p3h-re-remark-paste-btn');
    assert.ok(pasteBtn301, 'Editable slot must show .p3h-re-remark-paste-btn when getCopiedRemark() is non-empty');

    // View-state paste immediately saves and displays inline
    pasteBtn301.click();
    await new Promise((r) => setTimeout(r, 15));
    const cpSaves1 = cpCalls.filter((c) => c.ep === 'save_re_spec_remarks.pro');
    assert.equal(cpSaves1.length, 1, 'View-state paste must immediately save via save_re_spec_remarks.pro');
    assert.deepEqual(cpSaves1[0].params, {
      estHeadSpecId: '301',
      remarks: 'Approved copyable remark',
    });
    assert.ok(cpSlots[0].textContent.includes('Approved copyable remark'));
    assert.equal(cpSlots[0].querySelector('.p3h-re-remark-textarea'), null);

    // Open-editor paste fills textarea value without premature save
    cpSlots[1].querySelector('.p3h-re-remark-text').click();
    await new Promise((r) => setTimeout(r, 10));
    const ta302 = cpSlots[1].querySelector('.p3h-re-remark-textarea');
    const pasteBtn302 = cpSlots[1].querySelector('.p3h-re-remark-paste-btn');
    assert.ok(ta302 && pasteBtn302, 'Open editor must expose .p3h-re-remark-paste-btn');
    pasteBtn302.click();
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(
      ta302.value,
      'Approved copyable remark',
      'Open-editor paste must fill textarea value with getCopiedRemark()'
    );
    assert.ok(cpSlots[1].querySelector('.p3h-re-remark-textarea'), 'Open-editor paste must keep editor open');
    assert.equal(
      cpCalls.filter((c) => c.ep === 'save_re_spec_remarks.pro').length,
      1,
      'Open-editor paste must NOT trigger a premature save'
    );
  }

  // ---------------------------------------------------------------------------
  // 5b. View-state paste save failure must surface error and never leak rejection
  // ---------------------------------------------------------------------------
  {
    reRemarks.clearCache();
    reRemarks.setCopiedRemark('Copied remark to paste');

    const failPasteHtml = `
      <html><body>
        <div class="pt-left-est">
          <div class="pt-number-scroll">
            <a class="active" onclick="call_deviation_stmnt_head(2670012980, 2678935557)"><span class="num">1</span></a>
          </div>
        </div>
        <div id="pt-parent">
          <table id="pt-specifications">
            <tbody>
              <tr id="td-305" class="pt-sp-top specSelect head1"><td rowspan="3">1</td><td>3.5</td><td>m3</td></tr>
              <tr class="pt-sp-middle specSelect head1">
                <td colspan="2">
                  <p class="sp-content">Item 305</p>
                  <a id="add305" onclick="addRESpecRemark('305','NE','2678935557')">Add</a>
                  <a id="edit305" class="hide" onclick="addRESpecRemark('305','NE','2678935557')">Edit</a>
                </td>
              </tr>
              <tr class="pt-sp-bottom specSelect head1"><td>1</td><td>1</td><td>1</td></tr>
            </tbody>
          </table>
        </div>
      </body></html>
    `;
    const fpDoc = parseRichHtml(failPasteHtml);
    let saveAttempt = 0;
    const fpPostForm = async (ep, params) => {
      if (ep === 'add_re_spec_remark.pro') {
        return '<div class="modal-body"><textarea id="estSPecRemark"></textarea></div>';
      }
      if (ep === 'save_re_spec_remarks.pro') {
        saveAttempt += 1;
        if (saveAttempt === 1) {
          return JSON.stringify({ busstatus: 'F', message: 'Session expired' });
        }
        return JSON.stringify({
          busstatus: 'T',
          estheadspecid: params.estHeadSpecId,
          message: 'Saved',
          token: 't-fp',
        });
      }
      return '';
    };

    let unhandledErr = null;
    const onUnhandled = (err) => {
      unhandledErr = err;
    };
    process.on('unhandledRejection', onUnhandled);
    try {
      await reRemarks.syncComparative(fpDoc, {
        postForm: fpPostForm,
        onSaved: () => {
          throw new Error('Callback boom');
        },
      });
      const fpSlot = fpDoc.querySelector('.p3h-re-remark-slot');
      assert.ok(fpSlot, 'Editable slot must exist');
      const pasteBtn = fpSlot.querySelector('.p3h-re-remark-paste-btn');
      assert.ok(pasteBtn, 'Paste button must exist in view state');

      // Case 1: portal returns failure payload -> open editor with copied draft + error message
      pasteBtn.click();
      await new Promise((r) => setTimeout(r, 20));
      const taAfterFail = fpSlot.querySelector('.p3h-re-remark-textarea');
      const statusAfterFail = fpSlot.querySelector('.p3h-re-remark-status');
      assert.ok(taAfterFail, 'Failed view-state paste must open editor with copied remark');
      assert.equal(taAfterFail.value, 'Copied remark to paste');
      assert.ok(
        statusAfterFail && statusAfterFail.textContent.includes('Session expired'),
        `Failed view-state paste must display error status; got "${statusAfterFail ? statusAfterFail.textContent : ''}"`
      );

      // Case 2: synchronous throw in finishSlotSave (onSaved) -> caught without unhandledRejection
      reRemarks.clearCache();
      reRemarks.setCopiedRemark('Copied remark to paste');
      const fpDoc2 = parseRichHtml(failPasteHtml);
      await reRemarks.syncComparative(fpDoc2, {
        postForm: fpPostForm,
        onSaved: () => {
          throw new Error('Callback boom');
        },
      });
      const fpSlot2 = fpDoc2.querySelector('.p3h-re-remark-slot');
      fpSlot2.querySelector('.p3h-re-remark-paste-btn').click();
      await new Promise((r) => setTimeout(r, 20));
      assert.equal(unhandledErr, null, 'Paste save chain must catch promise rejections');
      const statusAfterThrow = fpSlot2.querySelector('.p3h-re-remark-status');
      assert.ok(
        statusAfterThrow && statusAfterThrow.textContent.includes('Callback boom'),
        `Caught rejection must surface in status; got "${statusAfterThrow ? statusAfterThrow.textContent : ''}"`
      );
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  }

  // ---------------------------------------------------------------------------
  // 7.x Concurrent sessionRunner + inActiveSession non-deadlock
  // ---------------------------------------------------------------------------
  {
    reRemarks.clearCache();
    let lockHeld = false;
    let queueTail = Promise.resolve();
    const runOnSharedLock = (fn) => {
      const next = queueTail.then(async () => {
        lockHeld = true;
        try {
          return await fn();
        } finally {
          lockHeld = false;
        }
      });
      queueTail = next.catch(() => {});
      return next;
    };

    const postFormDeadlock = async (ep, params) => {
      await new Promise((r) => setTimeout(r, 15));
      if (ep === 'add_re_spec_remark.pro') {
        return `<div class="modal-body"><textarea id="estSPecRemark">Remark ${params.estHeadSpecId}</textarea></div>`;
      }
      return '';
    };

    const raceRes = await Promise.race([
      Promise.all([
        // Call A: acquires shared lock first, then calls fetchRemark with inActiveSession: true
        runOnSharedLock(async () => {
          await new Promise((r) => setTimeout(r, 10));
          return reRemarks.fetchRemark({
            estId: '9001',
            sid: '777',
            editable: true,
            inActiveSession: true,
            postForm: postFormDeadlock,
          });
        }),
        // Call B: calls fetchRemark with sessionRunner while Call A hasn't entered fetchRemark yet
        reRemarks.fetchRemark({
          estId: '9001',
          sid: '777',
          editable: true,
          postForm: postFormDeadlock,
          sessionRunner: (_opts, fn) => runOnSharedLock(fn),
        }),
      ]),
      new Promise((resolve) => setTimeout(() => resolve('deadlock'), 1200)),
    ]);

    assert.notEqual(raceRes, 'deadlock', 'sessionRunner + inActiveSession must never deadlock');
    assert.equal(raceRes[0].ok, true);
    assert.equal(raceRes[0].text, 'Remark 777');
    assert.equal(raceRes[1].ok, true);
    assert.equal(lockHeld, false);
  }

  // ---------------------------------------------------------------------------
  // 7.11 RE Editor eager fetch, no cache poisoning, wave dedupe, loading state,
  //      late-load sync, and RE Helper Modal prefetch
  // ---------------------------------------------------------------------------
  {
    // 7.11.1 syncRePage / syncReEditor with bundle=null fetches all uncached items
    reRemarks.clearCache();
    const nullBundleDoc = parseRichHtml(`
      <div>
        <table id="pt-specifications"><tbody>
          <tr id="td-911" class="pt-sp-top"><td onclick="re_to_be_executed(911);">1</td></tr>
          <tr class="pt-sp-middle"><td><p class="sp-content">Null bundle item</p><div class="pt-wz"></div></td></tr>
        </tbody></table>
      </div>
    `);
    const nullBundleCalls = [];
    await reRemarks.syncRePage(nullBundleDoc, null, { reEstId: '2678935556', estMainId: '264676' }, {
      postBatchWave: null,
      postForm: async (ep, params) => {
        nullBundleCalls.push({ ep, params });
        if (ep === 'add_re_spec_remark.pro') {
          return '<div class="modal-body"><textarea id="estSPecRemark">Fetched with null bundle</textarea></div>';
        }
        return '';
      },
    });
    assert.equal(
      nullBundleCalls.some((c) => c.ep === 'add_re_spec_remark.pro' && c.params.estHeadSpecId === '911'),
      true,
      'syncRePage(bundle=null) must fetch uncached heading items'
    );
    const nullBundleSlot = nullBundleDoc.querySelector('.p3h-re-remark-slot');
    assert.ok(nullBundleSlot && nullBundleSlot.textContent.includes('Fetched with null bundle'));
    assert.equal(nullBundleSlot.querySelector('.p3h-re-remark-add-btn'), null);

    // 7.11.2 syncRePage with bundle from parseReDeviationStatementHtml (#add visible, #edit.hide)
    // still fetches the remark, does NOT poison cache with known:true/text:'', and renders fetched text
    reRemarks.clearCache();
    const devHideHtml = `
      <table id="pt-specifications"><tbody>
        <tr class="pt-sp-top"><td rowspan="3">1</td><td>1.1</td><td>m</td></tr>
        <tr class="pt-sp-middle"><td colspan="2">
          Desc hidden edit
          <a id="add912" onclick="addRESpecRemark('912','NE','2678935556')">Add</a>
          <a id="edit912" class="hide" onclick="addRESpecRemark('912','NE','2678935556')">Edit</a>
        </td></tr>
        <tr class="pt-sp-bottom">${'<td>1</td>'.repeat(15)}</tr>
      </tbody></table>
    `;
    const parsedDevHide = reBatch.parseReDeviationStatementHtml(devHideHtml);
    assert.equal(parsedDevHide.bySpecId.get('912').hasRemark, null);

    const devBundle = { devBySpecId: parsedDevHide.bySpecId };
    const reEditorHideDoc = parseRichHtml(`
      <div>
        <table id="pt-specifications"><tbody>
          <tr id="td-912" class="pt-sp-top"><td onclick="re_to_be_executed(912);">1</td></tr>
          <tr class="pt-sp-middle"><td><p class="sp-content">Hidden edit item</p><div class="pt-wz"></div></td></tr>
        </tbody></table>
      </div>
    `);
    await reRemarks.syncRePage(reEditorHideDoc, devBundle, { reEstId: '2678935556' }, { postForm: null, postBatchWave: null });
    assert.equal(
      reRemarks.getCachedRemark('2678935556', '912'),
      null,
      'Mounting uncached slot with #edit.hide must not poison cache with known:true'
    );
    await reRemarks.syncRePage(reEditorHideDoc, devBundle, { reEstId: '2678935556' }, {
      postBatchWave: null,
      postForm: async (ep, params) => {
        if (ep === 'add_re_spec_remark.pro' && params.estHeadSpecId === '912') {
          return '<div class="modal-body"><textarea id="estSPecRemark">Actual hidden-edit remark</textarea></div>';
        }
        return '';
      },
    });
    const hideSlot = reEditorHideDoc.querySelector('.p3h-re-remark-slot');
    assert.ok(hideSlot && hideSlot.textContent.includes('Actual hidden-edit remark'));

    // 7.11.3 hasRemark:false never caches known:true; clicking + Add remark when uncached still fetches first
    reRemarks.clearCache();
    const noPoisonDoc = parseRichHtml(`
      <div>
        <table id="pt-specifications"><tbody>
          <tr id="td-913" class="pt-sp-top"><td onclick="re_to_be_executed(913);">1</td></tr>
          <tr class="pt-sp-middle"><td><p class="sp-content">False hint item</p><div class="pt-wz"></div></td></tr>
        </tbody></table>
      </div>
    `);
    const falseHintBundle = { devBySpecId: new Map([['913', { headspecid: '913', hasRemark: false }]]) };
    const clickFetchCalls = [];
    let allowClickFetch = false;
    await reRemarks.syncRePage(noPoisonDoc, falseHintBundle, { reEstId: '2678935556' }, {
      postBatchWave: null,
      postForm: async (ep, params) => {
        clickFetchCalls.push({ ep, params });
        if (!allowClickFetch) return JSON.stringify({ busstatus: 'F', message: 'temporarily unavailable' });
        return '<div class="modal-body"><textarea id="estSPecRemark">Server text despite false hint</textarea></div>';
      },
    });
    assert.equal(
      reRemarks.getCachedRemark('2678935556', '913'),
      null,
      'hasRemark:false must never poison cache with known:true'
    );
    allowClickFetch = true;
    const slot913 = noPoisonDoc.querySelector('.p3h-re-remark-slot');
    const addBtn913 = slot913.querySelector('.p3h-re-remark-add-btn');
    assert.ok(addBtn913, 'Expected + Add remark button before click-time fetch');
    addBtn913.click();
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(
      clickFetchCalls.length >= 2,
      true,
      'Clicking + Add remark on uncached hasRemark:false slot must fetch from server'
    );
    const ta913 = slot913.querySelector('.p3h-re-remark-textarea');
    assert.ok(ta913 && ta913.value === 'Server text despite false hint');

    // 7.11.4 fetchHeadingRemarksBatch uses extractor.postBatchWave when opts.postForm === extractor.postForm
    // and deduplicates concurrent in-flight keys via inFlightByKey
    const extPostForm = async () => '';
    let extWaveCalls = 0;
    let releaseWave;
    const waveGate = new Promise((r) => { releaseWave = r; });
    const vmWave = createContentScriptVm({
      scripts: ['shared.js'],
      p3h: {
        extractor: {
          postForm: extPostForm,
          postBatchWave: async (specs) => {
            extWaveCalls++;
            await waveGate;
            const resultsByKey = new Map();
            for (const sp of specs) {
              resultsByKey.set(
                sp.key,
                `<div class="modal-body"><textarea id="estSPecRemark">Wave ${sp.params.estHeadSpecId}</textarea></div>`
              );
            }
            return { resultsByKey, errorsByKey: new Map() };
          },
        },
      },
    });
    const { runExtScriptInContext } = await import('../helpers/vm-runner.mjs');
    runExtScriptInContext('re-remarks.js', vmWave);
    const waveRemarks = vmWave.__P3H__.reRemarks;
    assert.equal(typeof waveRemarks.fetchHeadingRemarksBatch, 'function', 'fetchHeadingRemarksBatch must be exported');

    const pWave1 = waveRemarks.fetchHeadingRemarksBatch('5551', [{ sid: '811' }, { sid: '812' }], {
      postForm: extPostForm,
    });
    const pWave2 = waveRemarks.fetchHeadingRemarksBatch('5551', [{ sid: '811' }, { sid: '812' }], {
      postForm: extPostForm,
    });
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(extWaveCalls, 1, 'Concurrent fetchHeadingRemarksBatch calls must deduplicate in-flight wave keys');
    releaseWave();
    const [wRes1, wRes2] = await Promise.all([pWave1, pWave2]);
    assert.equal(wRes1.ok, true);
    assert.equal(wRes2.ok, true);
    assert.equal(waveRemarks.getCachedRemark('5551', '811').text, 'Wave 811');

    // Custom opts.postForm !== extractor.postForm or opts.postBatchWave === null must bypass extractor.postBatchWave
    let customSeqCalls = 0;
    await waveRemarks.fetchHeadingRemarksBatch('5551', [{ sid: '813' }], {
      postForm: async (_ep, params) => {
        customSeqCalls++;
        return `<div class="modal-body"><textarea id="estSPecRemark">Custom ${params.estHeadSpecId}</textarea></div>`;
      },
    });
    assert.equal(extWaveCalls, 1, 'Custom postForm !== extractor.postForm must not use extractor.postBatchWave');
    assert.equal(customSeqCalls, 1);
    await waveRemarks.fetchHeadingRemarksBatch('5551', [{ sid: '814' }], {
      postForm: async (_ep, params) => {
        customSeqCalls++;
        return `<div class="modal-body"><textarea id="estSPecRemark">NullWave ${params.estHeadSpecId}</textarea></div>`;
      },
      postBatchWave: null,
    });
    assert.equal(extWaveCalls, 1, 'postBatchWave: null must bypass extractor.postBatchWave');
    assert.equal(customSeqCalls, 2);

    // 7.11.5 renderRemarkSlot displays Loading… while in-flight, then transitions to remark or + Add remark
    reRemarks.clearCache();
    const loadingDoc = parseRichHtml(`
      <div>
        <table id="pt-specifications"><tbody>
          <tr id="td-921" class="pt-sp-top"><td onclick="re_to_be_executed(921);">1</td></tr>
          <tr class="pt-sp-middle"><td><p class="sp-content">Loading item 1</p><div class="pt-wz"></div></td></tr>
          <tr id="td-922" class="pt-sp-top"><td onclick="re_to_be_executed(922);">2</td></tr>
          <tr class="pt-sp-middle"><td><p class="sp-content">Loading item 2</p><div class="pt-wz"></div></td></tr>
        </tbody></table>
      </div>
    `);
    let releaseLoadingWave;
    const loadingWaveGate = new Promise((r) => { releaseLoadingWave = r; });
    const loadingSyncPromise = reRemarks.syncReEditor(loadingDoc, {
      reEstId: '2678935556',
      postBatchWave: async (specs) => {
        await loadingWaveGate;
        const resultsByKey = new Map();
        for (const sp of specs) {
          if (sp.params.estHeadSpecId === '921') {
            resultsByKey.set(sp.key, '<div class="modal-body"><textarea id="estSPecRemark">Loaded 921</textarea></div>');
          } else {
            resultsByKey.set(sp.key, '<div class="modal-body"><textarea id="estSPecRemark"></textarea></div>');
          }
        }
        return { resultsByKey, errorsByKey: new Map() };
      },
    });
    await new Promise((r) => setTimeout(r, 10));
    const loadingStatuses = loadingDoc.querySelectorAll('.p3h-re-remark-slot .p3h-re-remark-status');
    assert.equal(loadingStatuses.length, 2, 'Uncached slots must show .p3h-re-remark-status while fetch is in-flight');
    assert.equal(loadingStatuses[0].textContent, 'Loading…');
    assert.equal(loadingDoc.querySelectorAll('.p3h-re-remark-slot .p3h-re-remark-add-btn').length, 0);
    releaseLoadingWave();
    await loadingSyncPromise;
    const finalSlots = loadingDoc.querySelectorAll('.p3h-re-remark-slot');
    assert.ok(finalSlots[0].textContent.includes('Loaded 921'));
    assert.ok(finalSlots[1].querySelector('.p3h-re-remark-add-btn'));

    // 7.11.6 Late-loading re-remarks.js after syncReTriggerButton still triggers syncRePage
    const lateDoc = parseRichHtml(`
      <html><body>
        <div id="pt-breadcrumb"></div>
        <div id="pt-heading">Test Work / RE 1</div>
        <input type="hidden" id="est_id" value="2678935556">
        <input type="hidden" id="headorderNo100" value="1">
        <div class="pt-left-est"><div class="pt-number-scroll">
          <a class="active" onclick="call_re_head(100, 2678935556)"><span class="num">1</span></a>
        </div></div>
        <div id="pt-parent"><table id="pt-specifications"><tbody>
          <tr id="td-931" class="pt-sp-top"><td class="text-center" onclick="re_to_be_executed(931);">1</td></tr>
          <tr class="pt-sp-middle"><td><p class="sp-content">Late load item</p><div class="pt-wz"></div></td></tr>
        </tbody></table></div>
      </body></html>
    `);
    const lateCalls = [];
    const lateVm = createContentScriptVm({
      scripts: ['shared.js'],
      document: lateDoc,
      p3h: {
        __testConfig: { idlePrefetchDelayMs: 60000, bgPreSyncDelayMs: 60000 },
        extractor: {
          syncBridgeCall: (action) =>
            action === 're:getContext'
              ? {
                  bridged: true,
                  ok: true,
                  result: { curHeadId: '100', headOrderNo: '1', selTab: 'AH', selItem: '', hasMeasurementFormOpen: false, jqActive: 0 },
                }
              : { bridged: true, ok: true, result: { refreshed: true } },
          postForm: async (ep, params) => {
            lateCalls.push({ ep, params });
            if (ep === 'add_re_spec_remark.pro' && params.estHeadSpecId === '931') {
              return '<div class="modal-body"><textarea id="estSPecRemark">Late loaded remark</textarea></div>';
            }
            return '';
          },
          postBatchWave: null,
        },
      },
    });
    runExtScriptInContext('re-batch.js', lateVm);
    assert.equal(typeof lateVm.__P3H__.reBatch.syncReTriggerButton, 'function', 'syncReTriggerButton must be exported');
    runExtScriptInContext('re-remarks.js', lateVm);
    await lateVm.__P3H__.reRemarks.syncNow(lateDoc);
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(
      lateCalls.some((c) => c.ep === 'add_re_spec_remark.pro' && c.params.estHeadSpecId === '931'),
      true,
      'Late-loaded re-remarks.js syncNow() must trigger syncRePage via syncReTriggerButton'
    );
    const lateSlot = lateDoc.querySelector('.p3h-re-remark-slot');
    assert.ok(lateSlot && lateSlot.textContent.includes('Late loaded remark'));

    // 7.11.7 RE Helper Modal prefetches uncached remarks on render & heading switch
    // and updates td.p3h-re-col-remark without clobbering an open .p3h-re-remark-textarea
    const makeModalDoc = () =>
      parseRichHtml(`
        <html><body>
          <div id="pt-breadcrumb"></div>
          <div id="pt-heading">Test Work / RE 1</div>
          <input type="hidden" id="est_id" value="2678935556">
          <input type="hidden" id="headorderNo100" value="1">
          <input type="hidden" id="headorderNo200" value="2">
          <div class="pt-left-est"><div class="pt-number-scroll">
            <a class="active" onclick="call_re_head(100, 2678935556)"><span class="num">1</span></a>
            <a onclick="call_re_head(200, 2678935556)"><span class="num">2</span></a>
          </div></div>
          <div id="pt-parent"><table id="pt-specifications"><tbody>
            <tr id="td-941" class="pt-sp-top"><td class="text-center" onclick="re_to_be_executed(941);">1</td><td>1.1</td><td>m</td></tr>
            <tr class="pt-sp-middle"><td colspan="2"><p class="sp-content">Modal item 941</p><div class="pt-wz"></div></td></tr>
            <tr class="pt-sp-bottom"><td>5</td><td>100</td><td>500</td></tr>
            <tr id="td-942" class="pt-sp-top"><td class="text-center" onclick="re_to_be_executed(942);">2</td><td>1.2</td><td>m</td></tr>
            <tr class="pt-sp-middle"><td colspan="2"><p class="sp-content">Modal item 942</p><div class="pt-wz"></div></td></tr>
            <tr class="pt-sp-bottom"><td>2</td><td>100</td><td>200</td></tr>
          </tbody></table></div>
        </body></html>
      `);
    const modalDoc = makeModalDoc();
    let activeModalHeadId = '100';
    let releaseModalWave;
    const modalWaveGate = new Promise((r) => { releaseModalWave = r; });
    const modalCalls = [];

    modalDoc.addEventListener('p3h:bridge:req', (ev) => {
      const req = JSON.parse(ev.detail);
      Promise.resolve().then(() => {
        if (req.action === 're:switchHeading') {
          activeModalHeadId = String(req.payload && req.payload.headId ? req.payload.headId : '200');
          const tbody = modalDoc.querySelector('#pt-specifications tbody');
          if (tbody) {
            tbody.innerHTML =
              activeModalHeadId === '200'
                ? `
                  <tr id="td-951" class="pt-sp-top"><td class="text-center" onclick="re_to_be_executed(951);">1</td><td>2.1</td><td>m</td></tr>
                  <tr class="pt-sp-middle"><td colspan="2"><p class="sp-content">Modal item 951</p><div class="pt-wz"></div></td></tr>
                  <tr class="pt-sp-bottom"><td>3</td><td>100</td><td>300</td></tr>
                `
                : `
                  <tr id="td-941" class="pt-sp-top"><td class="text-center" onclick="re_to_be_executed(941);">1</td><td>1.1</td><td>m</td></tr>
                  <tr class="pt-sp-middle"><td colspan="2"><p class="sp-content">Modal item 941</p><div class="pt-wz"></div></td></tr>
                  <tr class="pt-sp-bottom"><td>5</td><td>100</td><td>500</td></tr>
                `;
          }
        }
        modalDoc.dispatchEvent(
          new modalVm.CustomEvent('p3h:bridge:res', {
            detail: JSON.stringify({ id: req.id, ok: true, result: { ok: true, curHeadId: activeModalHeadId } }),
          })
        );
      });
    });

    const modalVm = createContentScriptVm({
      scripts: ['shared.js'],
      document: modalDoc,
      p3h: {
        __testConfig: { idlePrefetchDelayMs: 60000, bgPreSyncDelayMs: 60000 },
        extractor: {
          syncBridgeCall: (action) =>
            action === 're:getContext'
              ? {
                  bridged: true,
                  ok: true,
                  result: {
                    curHeadId: activeModalHeadId,
                    headOrderNo: activeModalHeadId === '200' ? '2' : '1',
                    selTab: 'AH',
                    selItem: '',
                    hasMeasurementFormOpen: false,
                    jqActive: 0,
                  },
                }
              : { bridged: true, ok: true, result: { refreshed: true } },
          postForm: async (ep, params) => {
            modalCalls.push({ ep, params });
            if (ep === 'add_re_spec_remark.pro') {
              return `<div class="modal-body"><textarea id="estSPecRemark">Modal remark ${params.estHeadSpecId}</textarea></div>`;
            }
            return '<div></div>';
          },
          postBatchWave: async (specs) => {
            const firstSid = specs[0] && specs[0].params && specs[0].params.estHeadSpecId;
            if (firstSid === '941' || firstSid === '942') {
              await modalWaveGate;
            }
            const resultsByKey = new Map();
            for (const sp of specs) {
              modalCalls.push({ ep: sp.endpoint, params: sp.params });
              resultsByKey.set(
                sp.key,
                `<div class="modal-body"><textarea id="estSPecRemark">Modal remark ${sp.params.estHeadSpecId}</textarea></div>`
              );
            }
            return { resultsByKey, errorsByKey: new Map() };
          },
        },
      },
    });
    runExtScriptInContext('re-remarks.js', modalVm);
    runExtScriptInContext('re-batch.js', modalVm);
    // Pre-cache nothing, open modal
    const modalBtn = modalDoc.getElementById('p3h-re-batch-btn');
    assert.ok(modalBtn, 'Expected #p3h-re-batch-btn');
    modalBtn.click();
    await new Promise((r) => setTimeout(r, 10));

    // Open an inline remark editor on 941 while initial modal prefetch is in-flight
    const td941 = modalDoc.querySelector('td.p3h-re-col-remark[data-remark-cell="941"]');
    assert.ok(td941, 'Expected modal remark cell for 941');
    const ta941 = modalDoc.createElement('textarea');
    ta941.className = 'p3h-re-remark-textarea';
    ta941.value = 'User draft';
    td941.appendChild(ta941);

    releaseModalWave();
    await new Promise((r) => setTimeout(r, 30));

    const td942 = modalDoc.querySelector('td.p3h-re-col-remark[data-remark-cell="942"]');
    assert.ok(td942 && td942.textContent.includes('Modal remark 942'), 'Modal must prefetch and render remark 942');
    assert.ok(td941.querySelector('.p3h-re-remark-textarea'), 'Open .p3h-re-remark-textarea must not be clobbered');
    assert.equal(td941.querySelector('.p3h-re-remark-textarea').value, 'User draft');

    // Heading switch in modal must also prefetch uncached remarks for heading 200
    const sel = modalDoc.getElementById('p3h-re-heading-select');
    sel.value = '200';
    sel.dispatchEvent({ type: 'change', target: sel });
    await new Promise((r) => setTimeout(r, 40));
    const td951 = modalDoc.querySelector('td.p3h-re-col-remark[data-remark-cell="951"]');
    assert.ok(td951 && td951.textContent.includes('Modal remark 951'), 'Heading switch in modal must prefetch remark 951');
    const closeBtn = modalDoc.getElementById('p3h-re-close-x');
    if (closeBtn) closeBtn.click();
  }
}
