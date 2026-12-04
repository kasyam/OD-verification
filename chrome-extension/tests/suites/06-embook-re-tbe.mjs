import { createContentScriptVm } from '../helpers/dom-shim.mjs';

export async function run(ctx) {
  const {
    assert,
    parseRichHtml,
    extractor,
    reBatch,
    embookReTbe,
  } = ctx;

  assert.ok(embookReTbe, 'Expected P3H.embookReTbe to be exported');

  function buildEmbookPageHtml({
    specId = '2205507562919',
    headId = '2205297214040',
    headOrder = '1',
    activityId = '225011599',
    reEstMainId = '229211789',
    specTotal = '172.0',
    unit = 'point',
    rightHtml = '<h3>** No Spec selected **</h3>',
    isReMode = false,
  } = {}) {
    return `
      <html><body>
        <ul id="pt-side-menu-full">
          <li><span>work</span><ul><li>
            <span>Composite Electrical Work[PWD/BLDG/EST/6936/2022_17_1_1]</span>
            <ul>
              <li><a onclick="call_basicestimation('tok','2224614734')">DPR</a></li>
              <li><a class="active" onclick="callembook('${activityId}')">eMbook</a></li>
              <li><a onclick="callre('${reEstMainId}')">Revised Estimates</a></li>
            </ul>
          </li></ul></li>
        </ul>
        <div id="pt-parent">
          <div id="pt-slide-left">
            <ul id="tabs" class="nav nav-tabs">
              <li><a class="nav-link small" onclick="callembook('${activityId}')">INWARD</a></li>
              <li><a class="nav-link small active" onclick="callembookAE('${activityId}')">e-MB ENTRY</a></li>
            </ul>
            <div id="t1" class="tab-pane active show">
              <div class="pt-left-est">
                <div id="headOrder" class="pt-num">
                  <input type="hidden" id="current_head_Id" value="${headId}">
                  <div class="pt-num-sidebar">
                    <a class="active" onclick="callembookByHead('${activityId}','${headOrder}','${headId}')">${headOrder}</a>
                    <a onclick="callembookByHead('${activityId}','2','2205297214041')">2</a>
                  </div>
                </div>
              </div>
              <table id="pt-specifications"><tbody>
                <tr class="pt-sp-top specSelect head1">
                  <td rowspan="3">1</td>
                  <td>1.10.3</td>
                  <td><a class="pt-cont-ex">...</a></td>
                </tr>
                <tr class="pt-sp-middle specSelect head1">
                  <td colspan="2"><a onclick="selectSpec('head1'); callembookprevioustab('${activityId}','${specId}')"><p class="sp-content">Wiring point</p></a></td>
                </tr>
                <tr class="specSelect head1">
                  <td><b>Total</b></td>
                  <td><b id="spectotal${specId}">${specTotal}</b></td>
                  <td><b>${unit}</b></td>
                </tr>
              </tbody></table>
            </div>
          </div>
          <div id="pt-slide-right">
            ${
              isReMode
                ? '<ul id="tabs"><li class="pt-tab-right"><a id="tobeexecuted">TBE</a></li></ul>'
                : rightHtml
            }
          </div>
        </div>
      </body></html>
    `;
  }

  // 1. isEmbookEntryActive & resolveEmbookContext
  {
    const docEmb = parseRichHtml(
      buildEmbookPageHtml({
        rightHtml: `
          <div class="pt-bg-1"><ul id="tabs" class="nav nav-tabs"></ul></div>
          <div id="tabsContent">
            <input type="hidden" id="esthead_sepcid" value="2205507562919">
            <form id="addmeasurementtabsaveform">
              <input name="eMbookMeasurementsPojoItems[0].measuredquantity" value="12.5">
            </form>
          </div>
        `,
      })
    );
    assert.equal(embookReTbe.isEmbookEntryActive(docEmb), true);
    const ctxEmb = embookReTbe.resolveEmbookContext(docEmb);
    assert.equal(ctxEmb.activityId, '225011599');
    assert.equal(ctxEmb.estHeadId, '2205297214040');
    assert.equal(ctxEmb.headOrder, '1');
    assert.equal(ctxEmb.reEstMainId, '229211789');
    assert.equal(ctxEmb.headspecid, '2205507562919');
    assert.equal(ctxEmb.unit, 'point');
    assert.equal(ctxEmb.specTotal, 172);

    const docRe = parseRichHtml(buildEmbookPageHtml({ isReMode: true }));
    assert.equal(embookReTbe.isEmbookEntryActive(docRe), false);

    // spec-active fallback when #pt-slide-right lacks #esthead_sepcid / action buttons
    const docSpecActive = parseRichHtml(
      buildEmbookPageHtml({ rightHtml: '<div>Previous measurement entries</div>' }).replace(
        'tr class="pt-sp-middle specSelect head1"',
        'tr class="pt-sp-middle specSelect head1 spec-active"'
      )
    );
    assert.equal(embookReTbe.resolveEmbookContext(docSpecActive).headspecid, '2205507562919');
  }

  // Live PRICE 3.0 showReList.pro markup using call_revised_estimation_basic
  const htmlBasicList = `
    <table>
      <tr>
        <td>PWD/BLDG/EST/6936/2022_17_1_1/RE 1</td>
        <td>--</td>
        <td>Tentatively Approved</td>
        <td><a onclick="call_revised_estimation_basic('','264758419')">Open</a></td>
      </tr>
      <tr>
        <td>PWD/BLDG/EST/6936/2022_17_1_1/RE 2</td>
        <td>Syamkumar.K.A(217147)Assistant Engineer</td>
        <td></td>
        <td><a onclick="call_revised_estimation_basic('','2645816456')">Open</a></td>
      </tr>
    </table>
  `;

  // 2. parseReListEditableEstimate
  {
    const htmlMulti = `
      <table>
        <tr>
          <td>PWD/BLDG/EST/6936/2022_17_1_1/RE 1</td>
          <td>Approved</td>
          <td><a onclick="call_revisedEstimation_view('tok','pdiv','111001')">View</a></td>
        </tr>
        <tr>
          <td>PWD/BLDG/EST/6936/2022_17_1_1/RE 2</td>
          <td>Draft</td>
          <td><a onclick="call_revisedEstimation('tok','pdiv','222002')">Edit</a></td>
        </tr>
        <tr>
          <td>PWD/BLDG/EST/6936/2022_17_1_1/RE 3</td>
          <td>Draft</td>
          <td><a onclick="call_revisedEstimation('tok','pdiv','333003')">Edit</a></td>
        </tr>
      </table>
    `;
    const parsedMulti = embookReTbe.parseReListEditableEstimate(htmlMulti);
    assert.equal(parsedMulti.ok, true);
    assert.equal(parsedMulti.reEstId, '333003');
    assert.equal(parsedMulti.reNumber, 3);
    assert.match(parsedMulti.reLabel, /RE\s*3/i);
    assert.equal(parsedMulti.editableList.length, 2);

    const htmlViewOnly = `
      <table>
        <tr>
          <td>PWD/BLDG/EST/6936/2022_17_1_1/RE 2</td>
          <td>Approved</td>
          <td><a onclick="call_revisedEstimation_view('tok','pdiv','222002')">View</a></td>
        </tr>
      </table>
    `;
    const parsedNone = embookReTbe.parseReListEditableEstimate(htmlViewOnly);
    assert.equal(parsedNone.ok, true);
    assert.equal(parsedNone.reEstId, '');
    assert.equal(parsedNone.editableList.length, 0);

    const parsedExpired = embookReTbe.parseReListEditableEstimate('{"status":"A","message":"Session Expired"}');
    assert.equal(parsedExpired.ok, false);
    assert.equal(parsedExpired.sessionExpired, true);

    const parsedBasic = embookReTbe.parseReListEditableEstimate(htmlBasicList);
    assert.equal(parsedBasic.ok, true);
    assert.equal(parsedBasic.reEstId, '');
    assert.equal(parsedBasic.needsBasicCheck, true);
    assert.equal(parsedBasic.candidates.length, 2);
    assert.equal(parsedBasic.candidates[0].reEstId, '2645816456');
    assert.equal(parsedBasic.candidates[1].reEstId, '264758419');

    // parseReBasicDetailsEditable
    assert.equal(
      embookReTbe.parseReBasicDetailsEditable(
        '<a onclick="call_revised_estimation(\'tok\',\'rightBody\',\'2645816456\')">Edit</a><a onclick="updateREMbookMeasurements(\'2645816456\')">Sync</a>'
      ).editable,
      true
    );
    assert.equal(
      embookReTbe.parseReBasicDetailsEditable(
        '<a onclick="call_revised_estimation_view(\'tok\',\'rightBody\',\'264758419\')">View</a>'
      ).editable,
      false
    );
    assert.equal(
      embookReTbe.parseReBasicDetailsEditable('{"status":"A"}').sessionExpired,
      true
    );
  }

  // 3. extractEnteredMbookQty
  {
    const docPojo = parseRichHtml(`
      <div id="pt-slide-right">
        <form id="addmeasurementtabsaveform">
          <input name="eMbookMeasurementsPojoItems[0].measuredno" value="2">
          <input name="eMbookMeasurementsPojoItems[0].measuredlength" value="3">
          <input name="eMbookMeasurementsPojoItems[0].measuredquantity" value="6.000">
          <input name="eMbookMeasurementsPojoItems[1].measuredno" value="3">
          <input name="eMbookMeasurementsPojoItems[1].measuredlength" value="1.5">
          <input name="eMbookMeasurementsPojoItems[1].measuredquantity" value="">
        </form>
      </div>
    `);
    const q1 = embookReTbe.extractEnteredMbookQty(docPojo.getElementById('pt-slide-right'));
    assert.equal(q1.hasForm, true);
    assert.equal(q1.qty, 10.5);

    const docCalc = parseRichHtml(`
      <div id="pt-slide-right">
        <form id="estimation_measurement">
          <table id="measureTable"><tbody>
            <tr><td><input class="txtCal" value="4.25"></td></tr>
            <tr><td><input class="txtCal" value="2.75"></td></tr>
          </tbody></table>
          <span id="itemQtyTotal">7.000</span>
        </form>
      </div>
    `);
    const q2 = embookReTbe.extractEnteredMbookQty(docCalc.getElementById('pt-slide-right'));
    assert.equal(q2.hasForm, true);
    assert.equal(q2.qty, 7);

    const docEmpty = parseRichHtml('<div id="pt-slide-right"><h3>** No Spec selected **</h3></div>');
    const q3 = embookReTbe.extractEnteredMbookQty(docEmpty.getElementById('pt-slide-right'));
    assert.equal(q3.hasForm, false);
    assert.equal(q3.qty, null);
  }

  // 4. computeDeductPreview
  {
    const pNormal = embookReTbe.computeDeductPreview(45, 12.5);
    assert.deepEqual(pNormal, {
      canDeduct: true,
      currentTbe: 45,
      enteredQty: 12.5,
      nextTbe: 32.5,
      willClear: false,
      exceedsTbe: false,
      excessQty: 0,
    });

    const pClear = embookReTbe.computeDeductPreview(10, 10);
    assert.equal(pClear.canDeduct, true);
    assert.equal(pClear.nextTbe, 0);
    assert.equal(pClear.willClear, true);
    assert.equal(pClear.exceedsTbe, false);

    const pExcess = embookReTbe.computeDeductPreview(10, 14.25);
    assert.equal(pExcess.canDeduct, true);
    assert.equal(pExcess.nextTbe, 0);
    assert.equal(pExcess.willClear, true);
    assert.equal(pExcess.exceedsTbe, true);
    assert.equal(pExcess.excessQty, 4.25);

    assert.equal(embookReTbe.computeDeductPreview(0, 5).canDeduct, false);
    assert.equal(embookReTbe.computeDeductPreview(10, 0).canDeduct, false);
    assert.equal(embookReTbe.computeDeductPreview(null, 5).canDeduct, false);
  }

  // 5. withReSessionFromEmbook: serialized execution + finally e-MBook session restore
  {
    const calls = [];
    const embCtx = { activityId: '225011599', estHeadId: '2205297214040', headOrder: '3' };
    const postForm = async (ep, params) => {
      calls.push({ ep, params });
      if (ep === 'revised_estimation.pro') return '<input id="estEditId" value="99">';
      if (ep === 'change_re_heading.pro') return '<table id="pt-specifications"></table>';
      if (ep === 'embookAE_pending_head.pro') return '<table id="pt-specifications"></table>';
      return 'OK';
    };

    const res = await embookReTbe.withReSessionFromEmbook(
      embCtx,
      '333003',
      { postForm, mutate: true },
      async () => {
        calls.push({ ep: 'USER_FN' });
        return { ok: true, value: 42 };
      }
    );
    assert.equal(res.value, 42);
    assert.deepEqual(
      calls.map((c) => c.ep),
      ['revised_estimation.pro', 'change_re_heading.pro', 'USER_FN', 'embookAE_pending_head.pro']
    );
    assert.deepEqual(calls[3].params, {
      activityid: '225011599',
      headOrder: '3',
      estHeadId: '2205297214040',
    });

    // Restore must still run when callback throws
    calls.length = 0;
    await assert.rejects(
      () =>
        embookReTbe.withReSessionFromEmbook(
          embCtx,
          '333003',
          { postForm, mutate: false },
          async () => {
            calls.push({ ep: 'THROW_FN' });
            throw new Error('boom');
          }
        ),
      /boom/
    );
    assert.deepEqual(
      calls.map((c) => c.ep),
      ['revised_estimation.pro', 'THROW_FN', 'embookAE_pending_head.pro']
    );
  }

  // 6. Live VM DOM Controller: bar mount, 1-click deduct (no auto-deduct), double-deduct guard,
  //    retained post-save qty, custom expr edit, detailed split-up modal + Delete All TBE
  {
    const createEmbookVm = ({
      reListHtml,
      initialTbeHtml,
      onConfirm = () => true,
      postFormOverride,
      isolatedReBatch = false,
    }) => {
      const doc = parseRichHtml(
        buildEmbookPageHtml({
          rightHtml: `
            <div class="pt-bg-1"><ul id="tabs" class="nav nav-tabs"></ul></div>
            <div id="tabsContent">
              <input type="hidden" id="esthead_sepcid" value="2205507562919">
              <form id="addmeasurementtabsaveform">
                <input id="mq0" name="eMbookMeasurementsPojoItems[0].measuredquantity" value="12.5">
              </form>
            </div>
          `,
        })
      );

      let tbeHtmlState = initialTbeHtml;
      const postCalls = [];
      const confirmPrompts = [];

      const postForm = async (ep, params) => {
        postCalls.push({ ep, params });
        if (postFormOverride) {
          const custom = await postFormOverride(ep, params, { tbeHtmlState });
          if (custom !== undefined) return custom;
        }
        if (ep === 'showReList.pro') return reListHtml;
        if (ep === 'revised_estimation_basic_details.pro') {
          if (String(params && params.estid) === '2645816456') {
            return '<a onclick="call_revised_estimation(\'tok\',\'rightBody\',\'2645816456\')">Edit</a><a onclick="updateREMbookMeasurements(\'2645816456\')">Sync</a>';
          }
          return '<a onclick="call_revised_estimation_view(\'tok\',\'rightBody\',\'264758419\')">View</a>';
        }
        if (ep === 'revised_estimation.pro') return '<input id="estEditId" value="88">';
        if (ep === 'change_re_heading.pro') return '<table id="pt-specifications"></table>';
        if (ep === 'embookAE_pending_head.pro') return '<table id="pt-specifications"></table>';
        if (ep === 'call_to_be_executed.pro') return tbeHtmlState;
        if (ep === 'revised_estimation_edit_measurement.pro') {
          return '<form id="estimation_measurement"><a onclick="save_re_to_be_executed_edit(9001)"></a></form>';
        }
        if (ep === 'save_re_to_be_executed_edit.pro' || ep === 'save_re_to_be_executed.pro') {
          const g = Number(params.grandtotal || 0).toFixed(3);
          const desc = params.itemHeadDesc || '1';
          const nVal = params['measureList[1].itemN'] || g;
          tbeHtmlState = `
            <table id="estmeasureheaddetails">
              <tbody>
                <tr>
                  <td><input type="checkbox" name="measurementcheckbox" class="measurementcheckboxes" value="9001"></td>
                  <td>M1</td>
                  <td><a class="pt-dropdown-toggle">${desc}</a></td>
                  <td>${g} point</td>
                </tr>
              </tbody>
            </table>
            <table id="measure9001"><tbody>
              <tr>
                <td><input name="itemDesc" value="${params['measureList[1].itemDesc'] || ''}"></td>
                <td><input name="itemN" value="${nVal}"></td>
                <td><input name="itemLength" value="${params['measureList[1].itemLength'] || ''}"></td>
                <td><input name="itemBreadth" value="${params['measureList[1].itemBreadth'] || ''}"></td>
                <td><input name="itemDepth" value="${params['measureList[1].itemDepth'] || ''}"></td>
                <td><input name="itemCf" value="${params['measureList[1].itemCf'] || ''}"></td>
                <td><input name="itemQty" value="${g}"></td>
              </tr>
            </tbody></table>
            <span id="measrementTotal">${g}</span>
            <a onclick="save_re_to_be_executed(2205507562919)">Add</a>
          `;
          return JSON.stringify({
            busstatus: 'T',
            message: 'Saved',
            estheadspecid: '2205507562919',
            curheadid: '2205297214040',
          });
        }
        if (ep === 'delete_re_to_be_executed.pro') {
          tbeHtmlState = JSON.stringify({ busstatus: 'F', message: 'No measurements' });
          return JSON.stringify({
            busstatus: 'T',
            message: 'Deleted',
            estheadspecid: '2205507562919',
            headid: '2205297214040',
          });
        }
        return '';
      };

      const sandbox = createContentScriptVm({
        document: doc,
        confirm: (msg) => {
          confirmPrompts.push(msg);
          return onConfirm(msg);
        },
        p3h: {
          db: ctx.db,
          extractor: { ...extractor, postForm },
          ...(isolatedReBatch ? {} : { reBatch }),
        },
        scripts: isolatedReBatch ? ['re-batch.js', 'embook-re-tbe.js'] : ['embook-re-tbe.js'],
      });
      const emb = sandbox.__P3H__.embookReTbe;
      return {
        doc,
        api: emb,
        emb,
        reBatch: sandbox.__P3H__.reBatch,
        postCalls,
        confirmPrompts,
      };
    };

    const flush = async (env) => {
      await env.emb.flushPendingTasks();
      await Promise.resolve();
      await Promise.resolve();
    };

    const simpleTbeHtml = `
      <table id="estmeasureheaddetails">
        <tbody>
          <tr>
            <td><input type="checkbox" name="measurementcheckbox" class="measurementcheckboxes" value="9001"></td>
            <td>M1</td>
            <td><a class="pt-dropdown-toggle">1</a></td>
            <td>45.000 point</td>
          </tr>
        </tbody>
      </table>
      <table id="measure9001"><tbody>
        <tr>
          <td><input name="itemDesc" value=""></td>
          <td><input name="itemN" value="45.000"></td>
          <td><input name="itemQty" value="45.000"></td>
        </tr>
      </tbody></table>
      <span id="measrementTotal">45.000</span>
      <a onclick="save_re_to_be_executed(2205507562919)">Add</a>
    `;
    const reListDraftHtml = `
      <table><tr>
        <td>RE 3</td>
        <td><a onclick="call_revisedEstimation('t','d','333003')">Edit</a></td>
      </tr></table>
    `;

    const env1 = createEmbookVm({ reListHtml: reListDraftHtml, initialTbeHtml: simpleTbeHtml });
    await env1.api.syncNow();

    const bar = env1.doc.getElementById('p3h-emb-tbe-bar');
    assert.ok(bar, 'Expected #p3h-emb-tbe-bar to mount');
    assert.match(bar.textContent, /RE\s*3/i);
    assert.match(bar.textContent, /45\.000/);

    // Verify no auto-deduct happened on load and no Deduct button exists
    assert.equal(
      env1.postCalls.some((c) => c.ep === 'save_re_to_be_executed_edit.pro'),
      false,
      'Must not auto-deduct'
    );
    assert.equal(Boolean(env1.doc.getElementById('p3h-emb-tbe-deduct')), false, 'Deduct button must not exist');

    const prefillInput = env1.doc.getElementById('p3h-emb-tbe-input');
    const prefillHint = env1.doc.getElementById('p3h-emb-tbe-hint');
    assert.equal(prefillInput.value, '32.5');
    assert.match(prefillHint.textContent, /12\.5.*32\.5/);

    env1.doc.getElementById('p3h-emb-tbe-save').click();
    await flush(env1);
    assert.match(env1.doc.getElementById('p3h-emb-tbe-val').textContent, /32\.500/);
    assert.equal(env1.doc.getElementById('p3h-emb-tbe-input').value, '32.5');
    assert.equal(env1.doc.getElementById('p3h-emb-tbe-hint').style.display, 'none');

    // Simulate user saving the e-MBook form (form disappears, #spectotal updates to 184.5):
    // already-saved TBE must NOT re-deduct 12.5
    const tabsContent = env1.doc.getElementById('tabsContent');
    tabsContent.innerHTML =
      '<a onclick="callmbookmeasurementtab(\'225011599\',\'2205507562919\')">Add</a><div>Saved measurement history</div>';
    env1.doc.getElementById('spectotal2205507562919').textContent = '184.5';
    await env1.api.syncNow();
    assert.equal(env1.doc.getElementById('p3h-emb-tbe-input').value, '32.5');
    assert.equal(env1.doc.getElementById('p3h-emb-tbe-hint').style.display, 'none');

    // Custom expression edit (10 + 5.25 -> 15.250)
    const customInput = env1.doc.getElementById('p3h-emb-tbe-input');
    const saveBtn = env1.doc.getElementById('p3h-emb-tbe-save');
    customInput.value = '10 + 5.25';
    saveBtn.click();
    await flush(env1);
    assert.match(env1.doc.getElementById('p3h-emb-tbe-val').textContent, /15\.250/);

    // Setting custom value to 0 deletes TBE (re-query elements replaced by renderBar)
    const customInput2 = env1.doc.getElementById('p3h-emb-tbe-input');
    const saveBtn2 = env1.doc.getElementById('p3h-emb-tbe-save');
    customInput2.value = '0';
    saveBtn2.click();
    await flush(env1);
    assert.ok(
      env1.postCalls.some((c) => c.ep === 'delete_re_to_be_executed.pro'),
      'Setting 0 should delete TBE'
    );
    assert.match(env1.doc.getElementById('p3h-emb-tbe-val').textContent, /0\.000/);

    // Post-save retention without prior TBE save: user enters 12.5, saves e-MBook form first, prefill stays 32.5
    const envPostSave = createEmbookVm({ reListHtml: reListDraftHtml, initialTbeHtml: simpleTbeHtml });
    await envPostSave.api.syncNow();
    envPostSave.doc.getElementById('tabsContent').innerHTML =
      '<a onclick="callmbookmeasurementtab(\'225011599\',\'2205507562919\')">Add</a><div>Saved measurement history</div>';
    envPostSave.doc.getElementById('spectotal2205507562919').textContent = '184.5';
    await envPostSave.api.syncNow();
    assert.equal(envPostSave.doc.getElementById('p3h-emb-tbe-save').disabled, false);
    assert.equal(envPostSave.doc.getElementById('p3h-emb-tbe-input').value, '32.5');
    assert.match(envPostSave.doc.getElementById('p3h-emb-tbe-hint').textContent, /12\.5.*32\.5/);

    // isInternalEmbookNode self-mutation exclusion check
    assert.equal(
      env1.api.isInternalEmbookNode(env1.doc.getElementById('p3h-emb-tbe-bar')),
      true
    );
    assert.equal(
      env1.api.isInternalEmbookNode(env1.doc.getElementById('pt-specifications')),
      false
    );

    // Detailed split-up guard: opens split-up modal, edits & saves sub-heading, + Delete All TBE
    const detailedTbeHtml = `
      <table id="estmeasureheaddetails">
        <tbody>
          <tr>
            <td><input type="checkbox" name="measurementcheckbox" class="measurementcheckboxes" value="9001"></td>
            <td>M1</td>
            <td><a class="pt-dropdown-toggle">Wall A</a></td>
            <td>14.000 point</td>
          </tr>
        </tbody>
      </table>
      <table id="measure9001"><tbody>
        <tr>
          <td><input name="itemDesc" value="Wall A"></td>
          <td><input name="itemN" value="2"></td>
          <td><input name="itemLength" value="5"></td>
          <td><input name="itemQty" value="10.000"></td>
        </tr>
        <tr>
          <td><input name="itemDesc" value="Wall B"></td>
          <td><input name="itemN" value="1"></td>
          <td><input name="itemLength" value="4"></td>
          <td><input name="itemQty" value="4.000"></td>
        </tr>
      </tbody></table>
      <span id="measrementTotal">14.000</span>
      <a onclick="save_re_to_be_executed(2205507562919)">Add</a>
    `;
    const env2 = createEmbookVm({ reListHtml: reListDraftHtml, initialTbeHtml: detailedTbeHtml });
    await env2.api.syncNow();
    assert.equal(env2.doc.getElementById('p3h-emb-tbe-input').value, '1.5');
    env2.doc.getElementById('p3h-emb-tbe-save').click();
    await flush(env2);
    const modal = env2.doc.getElementById('p3h-emb-tbe-modal');
    assert.ok(modal, 'Detailed split-up should open split-up editor modal on Save');
    assert.match(modal.innerHTML, /Wall A/);
    const dimInp = modal.querySelector('.p3h-re-dim-input[data-field="itemLength"]');
    assert.ok(dimInp, 'Expected dimension input inside shared split-up modal');
    dimInp.value = '6';
    dimInp.dispatchEvent({ type: 'input', target: dimInp, bubbles: true });
    const saveSplitBtn = modal.querySelector('.p3h-re-split-save-btn');
    assert.ok(saveSplitBtn, 'Expected Save button in shared split-up modal');
    saveSplitBtn.click();
    await flush(env2);
    assert.ok(
      env2.postCalls.some((c) => c.ep === 'save_re_to_be_executed_edit.pro'),
      'Saving sub-heading in split-up modal should call save_re_to_be_executed_edit.pro'
    );
    // Save closes the modal; re-open via Split-up button to test Delete All TBE
    env2.doc.getElementById('p3h-emb-tbe-split').click();
    await flush(env2);
    const modal2 = env2.doc.getElementById('p3h-emb-tbe-modal');
    assert.ok(modal2, 'Expected split-up modal to re-open');
    const delAllBtn = modal2.querySelector('.p3h-re-split-del-all-btn');
    assert.ok(delAllBtn, 'Expected Delete All TBE button in split-up modal');
    delAllBtn.click();
    await flush(env2);
    assert.ok(
      env2.postCalls.some((c) => c.ep === 'delete_re_to_be_executed.pro'),
      'Delete All TBE should call delete_re_to_be_executed.pro'
    );
    assert.match(env2.doc.getElementById('p3h-emb-tbe-val').textContent, /0\.000/);

    // No editable RE -> read-only / disabled
    const env3 = createEmbookVm({
      reListHtml: '<table><tr><td>RE 2</td><td><a onclick="call_revisedEstimation_view(\'t\',\'d\',\'222\')">View</a></td></tr></table>',
      initialTbeHtml: simpleTbeHtml,
    });
    await env3.api.syncNow();
    assert.match(env3.doc.getElementById('p3h-emb-tbe-bar').textContent, /No editable RE/i);
    assert.equal(env3.doc.getElementById('p3h-emb-tbe-input').disabled, true);
    assert.equal(env3.doc.getElementById('p3h-emb-tbe-save').disabled, true);
    assert.equal(env3.doc.getElementById('p3h-emb-tbe-split').disabled, true);

    // Two-step live showReList.pro -> revised_estimation_basic_details.pro discovery + 83.000 TBE -> prefill save
    const envTwoStep = createEmbookVm({
      reListHtml: htmlBasicList,
      initialTbeHtml: simpleTbeHtml.replace(/45\.000/g, '83.000'),
    });
    await envTwoStep.api.syncNow();
    const basicCalls = envTwoStep.postCalls.filter((c) => c.ep === 'revised_estimation_basic_details.pro');
    assert.equal(basicCalls.length, 1, 'Should probe RE 2 first and stop on first editable match');
    assert.equal(basicCalls[0].params.estid, '2645816456');
    assert.ok(
      envTwoStep.postCalls.some((c) => c.ep === 'embookAE_pending_head.pro'),
      'Should restore e-MBook session after probing revised_estimation_basic_details.pro'
    );
    assert.match(envTwoStep.doc.getElementById('p3h-emb-tbe-bar').textContent, /RE\s*2/i);
    assert.match(envTwoStep.doc.getElementById('p3h-emb-tbe-val').textContent, /83\.000/);
    assert.equal(envTwoStep.doc.getElementById('p3h-emb-tbe-input').value, '70.5');
    envTwoStep.doc.getElementById('p3h-emb-tbe-save').click();
    await flush(envTwoStep);
    assert.match(envTwoStep.doc.getElementById('p3h-emb-tbe-val').textContent, /70\.500/);

    // Regression 1: Cross-module TBE cache SSOT (reBatch.getCachedItemTbe stays synced across save/delete)
    const envSsot = createEmbookVm({
      reListHtml: reListDraftHtml,
      initialTbeHtml: simpleTbeHtml,
      isolatedReBatch: true,
    });
    const hydrated = await envSsot.reBatch.hydrateReHelperCacheFromDb({
      reEstId: '333003',
      dbApi: {
        getReHelperBundles: async () => [
          {
            cacheKey: '333003|2205297214040',
            reEstId: '333003',
            fetchedAt: Date.now(),
            context: { reEstId: '333003', headId: '2205297214040' },
            devBySpecId: [
              [
                '2205507562919',
                {
                  headspecid: '2205507562919',
                  reTbeQty: 45,
                  reExecutedQty: 10,
                  reTotalQty: 55,
                  reRate: 100,
                },
              ],
            ],
            specSnapshot: {
              headId: '2205297214040',
              cachedAt: Date.now(),
              items: [{ headspecid: '2205507562919', qty: 55, qtyText: '55.0 point', rateText: '100' }],
            },
          },
        ],
      },
    });
    assert.equal(hydrated.ok, true);
    assert.equal(envSsot.reBatch.getCachedItemTbe('333003', '2205297214040', '2205507562919'), 45);

    await envSsot.emb.syncNow();
    assert.equal(envSsot.doc.getElementById('p3h-emb-tbe-input').value, '32.5');
    envSsot.doc.getElementById('p3h-emb-tbe-save').click();
    await flush(envSsot);
    assert.equal(envSsot.reBatch.getCachedItemTbe('333003', '2205297214040', '2205507562919'), 32.5);

    envSsot.doc.getElementById('p3h-emb-tbe-input').value = '18.75';
    envSsot.doc.getElementById('p3h-emb-tbe-save').click();
    await flush(envSsot);
    assert.equal(envSsot.reBatch.getCachedItemTbe('333003', '2205297214040', '2205507562919'), 18.75);

    envSsot.doc.getElementById('p3h-emb-tbe-input').value = '0';
    envSsot.doc.getElementById('p3h-emb-tbe-save').click();
    await flush(envSsot);
    assert.equal(envSsot.reBatch.getCachedItemTbe('333003', '2205297214040', '2205507562919'), 0);

    // Regression 2: Transient error recovery (non-auth rejection does not poison tbeByKey; next syncNow recovers)
    let failTbeOnce = true;
    const envErr = createEmbookVm({
      reListHtml: reListDraftHtml,
      initialTbeHtml: simpleTbeHtml.replace(/45\.000/g, '83.000'),
      postFormOverride: (ep) => {
        if (ep === 'call_to_be_executed.pro' && failTbeOnce) {
          failTbeOnce = false;
          throw new Error('Network timeout 503');
        }
      },
    });
    await envErr.emb.syncNow();
    assert.equal(envErr.doc.getElementById('p3h-emb-tbe-val').textContent, '...');
    assert.equal(envErr.doc.getElementById('p3h-emb-tbe-input').disabled, true);
    assert.equal(envErr.doc.getElementById('p3h-emb-tbe-save').disabled, true);
    assert.equal(
      envErr.postCalls.filter((c) => c.ep === 'call_to_be_executed.pro').length,
      1
    );
    await envErr.emb.syncNow();
    assert.equal(
      envErr.postCalls.filter((c) => c.ep === 'call_to_be_executed.pro').length,
      2,
      'Failed fetch must not poison tbeByKey cache'
    );
    assert.match(envErr.doc.getElementById('p3h-emb-tbe-val').textContent, /83\.000/);
    assert.equal(envErr.doc.getElementById('p3h-emb-tbe-save').disabled, false);
    assert.equal(envErr.doc.getElementById('p3h-emb-tbe-input').value, '70.5');

    // Refresh action failure surfaces error status and subsequent syncNow clears/recovers 45.000
    let failRefresh = false;
    const envErrRefresh = createEmbookVm({
      reListHtml: reListDraftHtml,
      initialTbeHtml: simpleTbeHtml,
      postFormOverride: (ep) => {
        if (ep === 'call_to_be_executed.pro' && failRefresh) {
          failRefresh = false;
          throw new Error('Transient 502');
        }
      },
    });
    await envErrRefresh.emb.syncNow();
    failRefresh = true;
    envErrRefresh.doc.getElementById('p3h-emb-tbe-refresh').click();
    await flush(envErrRefresh);
    assert.match(envErrRefresh.doc.getElementById('p3h-emb-tbe-status').textContent, /Transient 502/);
    await envErrRefresh.emb.syncNow();
    assert.match(envErrRefresh.doc.getElementById('p3h-emb-tbe-val').textContent, /45\.000/);

    // Regression 3: Tab-switch closes open split modal when e-MBook active tab marker is removed
    const envTab = createEmbookVm({ reListHtml: reListDraftHtml, initialTbeHtml: detailedTbeHtml });
    await envTab.emb.syncNow();
    envTab.doc.getElementById('p3h-emb-tbe-split').click();
    await flush(envTab);
    assert.ok(envTab.doc.getElementById('p3h-emb-tbe-modal'), 'Split modal should be open');
    const activeAeTab = envTab.doc.querySelector('#pt-slide-left ul#tabs a.active');
    assert.ok(activeAeTab);
    activeAeTab.className = 'nav-link small';
    envTab.doc.getElementById('pt-specifications').innerHTML = '<tbody><tr><td>RE view</td></tr></tbody>';
    await envTab.emb.syncNow();
    assert.equal(Boolean(envTab.doc.getElementById('p3h-emb-tbe-modal')), false, 'Tab-switch must close open split modal');
    assert.equal(Boolean(envTab.doc.getElementById('p3h-emb-tbe-bar')), false, 'Tab-switch must remove TBE bar');

    // Regression 4: Confirm cancel guard aborts clamped-to-0 detailed Delete All TBE without mutation POSTs
    const envConfirmDeduct = createEmbookVm({
      reListHtml: reListDraftHtml,
      initialTbeHtml: detailedTbeHtml,
      onConfirm: () => false,
    });
    await envConfirmDeduct.emb.syncNow();
    const mqInpExcess = envConfirmDeduct.doc.getElementById('mq0');
    mqInpExcess.value = '20';
    mqInpExcess.dispatchEvent({ type: 'input', target: mqInpExcess, bubbles: true });
    assert.equal(envConfirmDeduct.doc.getElementById('p3h-emb-tbe-input').value, '0');
    assert.match(envConfirmDeduct.doc.getElementById('p3h-emb-tbe-hint').textContent, /clamped/i);
    envConfirmDeduct.doc.getElementById('p3h-emb-tbe-save').click();
    await flush(envConfirmDeduct);
    assert.equal(envConfirmDeduct.confirmPrompts.length, 1);
    assert.equal(
      envConfirmDeduct.postCalls.some(
        (c) =>
          c.ep === 'save_re_to_be_executed_edit.pro' ||
          c.ep === 'save_re_to_be_executed.pro' ||
          c.ep === 'delete_re_to_be_executed.pro'
      ),
      false,
      'Cancelled clamped-to-0 Delete All TBE must not issue mutation POSTs'
    );
    assert.match(envConfirmDeduct.doc.getElementById('p3h-emb-tbe-val').textContent, /14\.000/);

    const envConfirmDelete = createEmbookVm({
      reListHtml: reListDraftHtml,
      initialTbeHtml: detailedTbeHtml,
      onConfirm: () => false,
    });
    await envConfirmDelete.emb.syncNow();
    envConfirmDelete.doc.getElementById('p3h-emb-tbe-input').value = '0';
    envConfirmDelete.doc.getElementById('p3h-emb-tbe-save').click();
    await flush(envConfirmDelete);
    assert.equal(envConfirmDelete.confirmPrompts.length, 1);
    assert.equal(
      envConfirmDelete.postCalls.some((c) => c.ep === 'delete_re_to_be_executed.pro'),
      false,
      'Cancelled Delete All TBE must not issue delete POST'
    );
    assert.match(envConfirmDelete.doc.getElementById('p3h-emb-tbe-val').textContent, /14\.000/);
  }

  // 7. Left-side Original DPR / Last Approved RE info chips (+ excess & +25% across e-MBook tabs)
  {
    assert.equal(typeof embookReTbe.isEmbookWorkspaceActive, 'function');
    assert.equal(typeof embookReTbe.renderEmbookSanctionedChipHtml, 'function');
    assert.equal(typeof embookReTbe.extractEmbookLeftSpecRows, 'function');

    // A. resolveEmbookContext extracts dprEstId, isExtraHead, and activityId on non-entry tab (INWARD)
    const docInward = parseRichHtml(
      buildEmbookPageHtml({
        headOrder: 'E1',
        rightHtml: '<div>Inward Tab Details</div>',
      })
        .replace(
          '<li><a class="nav-link small" onclick="callembook(\'225011599\')">INWARD</a></li>',
          '<li><a class="nav-link small active" onclick="callembook(\'225011599\')">INWARD</a></li>'
        )
        .replace(
          '<li><a class="nav-link small active" onclick="callembookAE(\'225011599\')">e-MB ENTRY</a></li>',
          '<li><a class="nav-link small" onclick="callembookAE(\'225011599\')">e-MB ENTRY</a></li>'
        )
    );
    assert.equal(embookReTbe.isEmbookEntryActive(docInward), false);
    assert.equal(embookReTbe.isEmbookWorkspaceActive(docInward), true);
    const ctxInward = embookReTbe.resolveEmbookContext(docInward);
    assert.equal(ctxInward.activityId, '225011599');
    assert.equal(ctxInward.dprEstId, '2224614734');
    assert.equal(ctxInward.isExtraHead, true);

    // B. parseReListEditableEstimate selects ONLY finally Approved RE for latestApprovedRe,
    //    excludes Tentatively Approved / Not Approved / Draft, while sorting Tentatively Approved after Draft in candidates
    const reListWithApprovedHtml = `
      <table>
        <tr>
          <td>PWD/BLDG/EST/6936/2022_17_1_1/RE 1</td>
          <td>Approved</td>
          <td><a onclick="call_revisedEstimation_view('tok','pdiv','111001')">View</a></td>
        </tr>
        <tr>
          <td>PWD/BLDG/EST/6936/2022_17_1_1/RE 2</td>
          <td>Tentatively Approved</td>
          <td><a onclick="call_revised_estimation_basic('','222002')">Open</a></td>
        </tr>
        <tr>
          <td>PWD/BLDG/EST/6936/2022_17_1_1/RE 3</td>
          <td>Not Approved</td>
          <td><a onclick="call_revised_estimation_basic('','333003')">Open</a></td>
        </tr>
        <tr>
          <td>PWD/BLDG/EST/6936/2022_17_1_1/RE 4</td>
          <td>Draft</td>
          <td><a onclick="call_revisedEstimation('tok','pdiv','444004')">Edit</a></td>
        </tr>
      </table>
    `;
    const parsedApp = embookReTbe.parseReListEditableEstimate(reListWithApprovedHtml);
    assert.equal(parsedApp.reEstId, '444004');
    assert.ok(parsedApp.latestApprovedRe, 'Expected latestApprovedRe to be populated for finally Approved RE 1');
    assert.equal(parsedApp.latestApprovedRe.reEstId, '111001');
    assert.equal(parsedApp.latestApprovedRe.reNumber, 1);
    assert.match(parsedApp.latestApprovedRe.reLabel, /RE\s*1/i);
    assert.equal(parsedApp.approvedList.length, 1);

    // Tentatively Approved RE 1 alone must NOT populate latestApprovedRe, while still sorting after Draft RE 2
    const parsedTentativeOnly = embookReTbe.parseReListEditableEstimate(htmlBasicList);
    assert.equal(parsedTentativeOnly.latestApprovedRe, null, 'Tentatively Approved RE 1 must not be treated as approved');
    assert.equal(parsedTentativeOnly.approvedList.length, 0);
    assert.equal(parsedTentativeOnly.candidates[0].reEstId, '2645816456');
    assert.equal(parsedTentativeOnly.candidates[1].reEstId, '264758419');

    // C. renderEmbookSanctionedChipHtml formats DPR, excess (⚠ +22), +25% limit, over-25% alert, Approved RE + DPR, and Extra
    const chipExcess = embookReTbe.renderEmbookSanctionedChipHtml({
      sourceKind: 'dpr',
      sourceLabel: 'DPR',
      sanctionedQty: 150,
      measuredQty: 172,
    });
    assert.match(chipExcess, /DPR:\s*150/);
    assert.match(chipExcess, /⚠\s*\+22/);
    assert.match(chipExcess, /DPR\+25%:\s*187\.5/);
    assert.match(chipExcess, /p3h-re-qchip-warn/);
    assert.doesNotMatch(chipExcess, /p3h-re-qchip-over25/);

    const chipOver25 = embookReTbe.renderEmbookSanctionedChipHtml({
      sourceKind: 'dpr',
      sourceLabel: 'DPR',
      sanctionedQty: 150,
      measuredQty: 195,
    });
    assert.match(chipOver25, /⚠\s*\+45/);
    assert.match(chipOver25, /p3h-re-qchip-over25/);

    const chipApprovedRe = embookReTbe.renderEmbookSanctionedChipHtml({
      sourceKind: 'approved_re',
      sourceLabel: 'RE 1',
      sanctionedQty: 200,
      dprQty: 150,
      measuredQty: 120,
    });
    assert.match(chipApprovedRe, /DPR:\s*150/);
    assert.match(chipApprovedRe, /RE 1:\s*200/);
    assert.match(chipApprovedRe, /RE 1\+25%:\s*250/);
    assert.match(chipApprovedRe, /p3h-re-qchip-dpr/);
    assert.match(chipApprovedRe, /p3h-re-qchip-approved-re/);
    assert.doesNotMatch(chipApprovedRe, /⚠/);

    const chipExtra = embookReTbe.renderEmbookSanctionedChipHtml({
      sourceKind: 'dpr',
      sourceLabel: 'DPR',
      sanctionedQty: 0,
      measuredQty: 10,
      isExtraItem: true,
    });
    assert.match(chipExtra, /DPR:\s*0\s*\(Extra\)/);

    // D. VM Integration:
    //    1) Approved RE fast path + no right-pane spec selected yet (renders on left without TBE bar)
    const createLeftChipVm = ({
      isEntryTab = true,
      selectSpec = false,
      headId = '2205297214040',
      headOrder = '1',
      specId = '2205507562919',
      specTotal = '172.0',
      reListHtml = '',
      postFormImpl,
    }) => {
      const pageHtml = buildEmbookPageHtml({
        specId,
        headId,
        headOrder,
        specTotal,
        rightHtml: selectSpec
          ? `<div id="tabsContent"><input type="hidden" id="esthead_sepcid" value="${specId}"></div>`
          : '<h3>** No Spec selected **</h3>',
      });
      const finalHtml = isEntryTab
        ? pageHtml
        : pageHtml
            .replace(
              '<li><a class="nav-link small" onclick="callembook(\'225011599\')">INWARD</a></li>',
              '<li><a class="nav-link small active" onclick="callembook(\'225011599\')">INWARD</a></li>'
            )
            .replace(
              '<li><a class="nav-link small active" onclick="callembookAE(\'225011599\')">e-MB ENTRY</a></li>',
              '<li><a class="nav-link small" onclick="callembookAE(\'225011599\')">e-MB ENTRY</a></li>'
            );
      const doc = parseRichHtml(finalHtml);
      const postCalls = [];
      const postForm = async (ep, params) => {
        postCalls.push({ ep, params });
        if (postFormImpl) {
          const r = await postFormImpl(ep, params);
          if (r !== undefined) return r;
        }
        if (ep === 'showReList.pro') return reListHtml;
        if (ep === 'embookAE_pending_head.pro') return '<table id="pt-specifications"></table>';
        return '';
      };
      const sandbox = createContentScriptVm({
        document: doc,
        confirm: () => true,
        p3h: {
          db: ctx.db,
          extractor: { ...extractor, postForm },
          reBatch,
        },
        scripts: ['embook-re-tbe.js'],
      });
      return { doc, postCalls, emb: sandbox.__P3H__.embookReTbe };
    };

    const approvedReSpecsHtml = `
      <table id="pt-specifications">
        <tr class="pt-sp-top specSelect specSelect2205507562919" onclick="showApprovedMeasurementHeadingList('2205507562919')">
          <td rowspan="3">1</td><td colspan="2">1.10.3</td><td></td>
        </tr>
        <tr class="pt-sp-middle specSelect specSelect2205507562919"><td colspan="3">Wiring point</td></tr>
        <tr class="pt-sp-bottom specSelect specSelect2205507562919">
          <td><span>150.000</span> <span>point</span></td><td><span>@ 100</span></td><td>₹15000</td>
        </tr>
      </table>
    `;
    const dprSpecsHtml120 = approvedReSpecsHtml.replace('150.000', '120.000');

    // Finally Approved RE exists (RE 1 Approved), plus Tentatively Approved RE 2 -> uses RE 1 AND also displays DPR chip
    const envAppRe = createLeftChipVm({
      isEntryTab: true,
      selectSpec: false,
      specTotal: '172.0',
      reListHtml: `
        <table>
          <tr>
            <td>PWD/BLDG/EST/6936/2022_17_1_1/RE 1</td>
            <td>Approved</td>
            <td><a onclick="call_revisedEstimation_view('tok','pdiv','111001')">View</a></td>
          </tr>
          <tr>
            <td>PWD/BLDG/EST/6936/2022_17_1_1/RE 2</td>
            <td>Tentatively Approved</td>
            <td><a onclick="call_revisedEstimation_view('tok','pdiv','222002')">View</a></td>
          </tr>
        </table>
      `,
      postFormImpl: (ep, params) => {
        if ((ep === 'approvedEstimationView.pro' || ep === 'showApprovedHeadSpecs.pro') && String(params.estId) === '111001') {
          return approvedReSpecsHtml;
        }
        if ((ep === 'approvedEstimationView.pro' || ep === 'showApprovedHeadSpecs.pro') && String(params.estId) === '2224614734') {
          return dprSpecsHtml120;
        }
      },
    });
    await envAppRe.emb.syncNow();
    const chipBoxApp = envAppRe.doc.querySelector('#pt-specifications .p3h-emb-item-helper');
    assert.ok(chipBoxApp, 'Expected left-side chip box even when no spec is selected on right pane');
    assert.equal(Boolean(envAppRe.doc.getElementById('p3h-emb-tbe-bar')), false, 'TBE bar should not mount without selected spec');
    assert.match(chipBoxApp.textContent, /DPR:\s*120/);
    assert.match(chipBoxApp.textContent, /RE 1:\s*150/);
    assert.match(chipBoxApp.textContent, /⚠\s*\+22/);
    assert.match(chipBoxApp.textContent, /RE 1\+25%:\s*187\.5/);
    assert.equal(envAppRe.emb.isInternalEmbookNode(chipBoxApp), true, 'isInternalEmbookNode must exclude .p3h-emb-item-helper');
    await envAppRe.emb.flushPendingTasks();
    assert.equal(
      envAppRe.postCalls[envAppRe.postCalls.length - 1].ep,
      'embookAE_pending_head.pro',
      'Sanctioned qty fetch must restore e-MBook server context'
    );

    // Repeat syncNow hits cache (0 additional sanctioned fetches)
    const callsBeforeRepeat = envAppRe.postCalls.length;
    await envAppRe.emb.syncNow();
    await envAppRe.emb.flushPendingTasks();
    assert.equal(envAppRe.postCalls.length, callsBeforeRepeat, 'Cached heading must not re-fetch');

    //    2) Approved RE fallback to re_deviation_statement.pro when showApprovedHeadSpecs returns empty (shows BOTH DPR & RE 1)
    const devFallbackHtml = `
      <table id="pt-specifications">
        <tr class="pt-sp-top">
          <td rowspan="3">1</td><td>1.10.3</td><td>point</td>
          <td onclick="re_to_be_executed(2205507562919)"></td>
        </tr>
        <tr class="pt-sp-middle"><td colspan="3">Wiring point</td></tr>
        <tr class="pt-sp-bottom">
          <td>120</td><td>100</td><td>12000</td><td>0</td><td>0</td><td>80</td><td>130</td><td>210</td>
          <td>100</td><td>21000</td><td>0</td><td>0</td><td>0</td><td>0</td><td>0</td><td>75%</td>
        </tr>
      </table>
    `;
    const envDevFallback = createLeftChipVm({
      isEntryTab: false, // non-entry INWARD tab
      selectSpec: false,
      headId: '2205297214041',
      headOrder: '2',
      specTotal: '230.0',
      reListHtml: `
        <table>
          <tr>
            <td>PWD/BLDG/EST/6936/2022_17_1_1/RE 1</td>
            <td>Approved</td>
            <td><a onclick="call_revisedEstimation_view('tok','pdiv','111001')">View</a></td>
          </tr>
        </table>
      `,
      postFormImpl: (ep) => {
        if (ep === 'approvedEstimationView.pro') return '<div>no specs</div>';
        if (ep === 'showApprovedHeadSpecs.pro') return '<table id="pt-specifications"></table>';
        if (ep === 're_deviation_statement.pro') return devFallbackHtml;
      },
    });
    await envDevFallback.emb.syncNow();
    const chipBoxDev = envDevFallback.doc.querySelector('#pt-specifications .p3h-emb-item-helper');
    assert.ok(chipBoxDev, 'Expected left-side chip box on non-entry INWARD tab');
    assert.equal(Boolean(envDevFallback.doc.getElementById('p3h-emb-tbe-bar')), false);
    assert.match(chipBoxDev.textContent, /DPR:\s*120/);
    assert.match(chipBoxDev.textContent, /RE 1:\s*210/);
    assert.match(chipBoxDev.textContent, /⚠\s*\+20/);
    assert.match(chipBoxDev.textContent, /RE 1\+25%:\s*262\.5/);

    //    3) Only Tentatively Approved RE 1 exists (NOT finally Approved) -> must fall back to Original DPR (dprEstId = 2224614734)
    const envTentativeFallback = createLeftChipVm({
      isEntryTab: false,
      selectSpec: false,
      specTotal: '172.0',
      reListHtml: `
        <table>
          <tr>
            <td>PWD/BLDG/EST/6936/2022_17_1_1/RE 1</td>
            <td>--</td>
            <td>Tentatively Approved</td>
            <td><a onclick="call_revised_estimation_basic('','264758419')">Open</a></td>
          </tr>
        </table>
      `,
      postFormImpl: (ep, params) => {
        if (ep === 'approvedEstimationView.pro' && String(params.estId) === '2224614734') {
          return approvedReSpecsHtml;
        }
        if (ep === 'showApprovedHeadSpecs.pro' && String(params.estId) === '2224614734') {
          return approvedReSpecsHtml;
        }
      },
    });
    await envTentativeFallback.emb.syncNow();
    const chipBoxTent = envTentativeFallback.doc.querySelector('#pt-specifications .p3h-emb-item-helper');
    assert.ok(chipBoxTent, 'Expected DPR left-side chip box when RE 1 is only Tentatively Approved');
    assert.match(chipBoxTent.textContent, /DPR:\s*150/);
    assert.match(chipBoxTent.textContent, /⚠\s*\+22/);
    assert.match(chipBoxTent.textContent, /DPR\+25%:\s*187\.5/);
    assert.doesNotMatch(chipBoxTent.textContent, /RE\s*1/);

    //    4) Draft RE only -> falls back to Original DPR (dprEstId = 2224614734)
    const envDpr = createLeftChipVm({
      isEntryTab: false,
      selectSpec: false,
      specTotal: '172.0',
      reListHtml: '<table><tr><td>RE 1</td><td>Draft</td><td><a onclick="call_revisedEstimation(\'t\',\'p\',\'333003\')">Edit</a></td></tr></table>',
      postFormImpl: (ep, params) => {
        if (ep === 'approvedEstimationView.pro' && String(params.estId) === '2224614734') {
          return approvedReSpecsHtml;
        }
        if (ep === 'showApprovedHeadSpecs.pro' && String(params.estId) === '2224614734') {
          return approvedReSpecsHtml;
        }
      },
    });
    await envDpr.emb.syncNow();
    const chipBoxDpr = envDpr.doc.querySelector('#pt-specifications .p3h-emb-item-helper');
    assert.ok(chipBoxDpr, 'Expected DPR left-side chip box when no Approved RE exists');
    assert.match(chipBoxDpr.textContent, /DPR:\s*150/);
    assert.match(chipBoxDpr.textContent, /⚠\s*\+22/);
    assert.match(chipBoxDpr.textContent, /DPR\+25%:\s*187\.5/);
  }

  // 8. Issue #1 Regression: DPR without RE, fallback/sibling call_basicestimation, Heading 1 -> Heading 2+ re-priming,
  //    transient empty response retry, and extended parseApprovedDprSpecsHtml
  {
    const dprPrimeAndHead1Html = `
      <div id="headOrder">
        <a onclick="viewApprovedHeadSpecs('2205297214040')"><span class="num">1</span><span class="text">Civil Works</span></a>
        <a onclick="viewApprovedHeadSpecs('2205297214041')"><span class="num">2</span><span class="text">Electrical Works</span></a>
        <input type="hidden" id="headorderNo2205297214041" value="2">
      </div>
      <table id="pt-specifications">
        <tr class="pt-sp-top specSelect specSelect2205507562919" onclick="showApprovedMeasurementHeadingList('2205507562919')">
          <td rowspan="3">1</td><td colspan="2">1.10.3</td><td></td>
        </tr>
        <tr class="pt-sp-middle specSelect specSelect2205507562919"><td colspan="3">Wiring point</td></tr>
        <tr class="pt-sp-bottom specSelect specSelect2205507562919">
          <td><span>150.000</span> <span>point</span></td><td><span>@ 120.50</span></td><td>₹18075</td>
        </tr>
      </table>
    `;
    const dprHead2Html = `
      <table id="pt-specifications">
        <tr class="pt-sp-top specSelect specSelect2205507562999" onclick="showApprovedMeasurementHeadingList('2205507562999')">
          <td rowspan="3">2</td><td colspan="2">2.4.1</td><td></td>
        </tr>
        <tr class="pt-sp-middle specSelect specSelect2205507562999"><td colspan="3">Conduit pipe</td></tr>
        <tr class="pt-sp-bottom specSelect specSelect2205507562999">
          <td><span>80.000</span> <span>m</span></td><td><span>@ 200</span></td><td>₹16000</td>
        </tr>
      </table>
    `;

    const parsedDpr = reBatch.parseApprovedDprSpecsHtml(dprPrimeAndHead1Html);
    assert.equal(parsedDpr.ok, true);
    assert.equal(parsedDpr.dprQtyBySpecId.get('2205507562919'), 150);
    assert.equal(parsedDpr.rateBySpecId.get('2205507562919'), 120.5);
    assert.equal(parsedDpr.itemsBySpecId.get('2205507562919').specCode, '1.10.3');
    assert.equal(parsedDpr.headings.length, 2);
    assert.equal(parsedDpr.headings[1].headId, '2205297214041');
    assert.equal(parsedDpr.headings[1].headOrder, '2');

    // Work with NO callre link and call_basicestimation placed in a sibling fallback container outside #pt-side-menu-full
    const buildNoReDocHtml = (headOrder, headId, specId, specTotal) => `
      <html><body>
        <div id="sibling-nav-fallback">
          <a onclick="call_basicestimation('tok','555666777')">Approved Estimate</a>
        </div>
        <div id="pt-parent">
          <div id="pt-slide-left">
            <ul id="tabs" class="nav nav-tabs">
              <li><a class="nav-link small active" onclick="callembookAE('225011599')">e-MB ENTRY</a></li>
            </ul>
            <div id="headOrder" class="pt-num">
              <input type="hidden" id="current_head_Id" value="${headId}">
              <div class="pt-num-sidebar">
                <a class="${headOrder === '1' ? 'active' : ''}" onclick="callembookByHead('225011599','1','2205297214040')">1</a>
                <a class="${headOrder === '2' ? 'active' : ''}" onclick="callembookByHead('225011599','2','2205297214041')">2</a>
              </div>
            </div>
            <table id="pt-specifications"><tbody>
              <tr class="pt-sp-top specSelect">
                <td rowspan="3">${headOrder}</td><td>${headOrder}.1</td><td></td>
              </tr>
              <tr class="pt-sp-middle specSelect">
                <td colspan="2"><a onclick="callembookprevioustab('225011599','${specId}')"><p class="sp-content">Item</p></a></td>
              </tr>
              <tr class="specSelect">
                <td><b>Total</b></td><td><b id="spectotal${specId}">${specTotal}</b></td><td><b>unit</b></td>
              </tr>
            </tbody></table>
          </div>
          <div id="pt-slide-right"><h3>** No Spec selected **</h3></div>
        </div>
      </body></html>
    `;

    const docNoRe = parseRichHtml(buildNoReDocHtml('1', '2205297214040', '2205507562919', '172.0'));
    const noReCalls = [];
    let transientEmptyHead2 = true;
    const postFormNoRe = async (ep, params) => {
      noReCalls.push({ ep, params });
      if (ep === 'approvedEstimationView.pro' && String(params.estId) === '555666777') {
        return dprPrimeAndHead1Html;
      }
      if (ep === 'showApprovedHeadSpecs.pro' && String(params.estHeadId) === '2205297214041') {
        if (transientEmptyHead2) {
          transientEmptyHead2 = false;
          return '<table id="pt-specifications"></table>';
        }
        return dprHead2Html;
      }
      if (ep === 'embookAE_pending_head.pro') return '<table id="pt-specifications"></table>';
      return '';
    };
    const sandboxNoRe = createContentScriptVm({
      document: docNoRe,
      confirm: () => true,
      p3h: { db: ctx.db, extractor: { ...extractor, postForm: postFormNoRe }, reBatch },
      scripts: ['embook-re-tbe.js'],
    });
    const embNoRe = sandboxNoRe.__P3H__.embookReTbe;
    assert.equal(embNoRe.resolveEmbookContext(docNoRe).reEstMainId, '');
    assert.equal(embNoRe.resolveEmbookContext(docNoRe).dprEstId, '555666777');

    await embNoRe.syncNow();
    const chipH1 = docNoRe.querySelector('#pt-specifications .p3h-emb-item-helper');
    assert.ok(chipH1, 'Heading 1 must render DPR chip without RE');
    assert.match(chipH1.textContent, /DPR:\s*150/);
    assert.match(chipH1.textContent, /DPR\+25%:\s*187\.5/);

    // Switch to Heading 2: first call returns transient empty HTML (must NOT permanently cache empty!)
    docNoRe.getElementById('pt-parent').innerHTML = parseRichHtml(
      buildNoReDocHtml('2', '2205297214041', '2205507562999', '95.0')
    ).getElementById('pt-parent').innerHTML;
    await embNoRe.syncNow();
    assert.equal(Boolean(docNoRe.querySelector('#pt-specifications .p3h-emb-item-helper')), false);

    // Retry syncNow() on Heading 2: must re-fetch showApprovedHeadSpecs.pro and render DPR chips
    await embNoRe.syncNow();
    const head2ShowCalls = noReCalls.filter(
      (c) => c.ep === 'showApprovedHeadSpecs.pro' && String(c.params.estHeadId) === '2205297214041'
    );
    assert.equal(head2ShowCalls.length, 2, 'Transient empty DPR response must not be cached');
    const chipH2 = docNoRe.querySelector('#pt-specifications .p3h-emb-item-helper');
    assert.ok(chipH2, 'Retry must render Heading 2 DPR chips');
    assert.match(chipH2.textContent, /DPR:\s*80/);
    assert.match(chipH2.textContent, /DPR\+25%:\s*100/);
  }

  // 9. Issue #2 Regression: Live Heading Total & Work Grand Total (rate priority, O(1) delta, negative, edit mode)
  {
    const valRes = embookReTbe.computeMbookValuation({
      activeHeadId: 'H1',
      activeSpecId: 'S1',
      allHeadingsQtys: new Map([
        ['H1', new Map([['S1', 10], ['S2', 5]])],
        ['H2', new Map([['S3', 4]])],
      ]),
      rateBySpecId: new Map([['S1', 100], ['S2', 200], ['S3', 50]]),
      liveDraftDeltaQty: -2.5,
    });
    assert.equal(valRes.activeHeadingTotal, 1750);
    assert.equal(valRes.grandTotal, 1950);
    assert.equal(valRes.liveDraftAmountDelta, -250);

    // Rate priority: Editable RE (250) -> Approved RE (150) -> DPR base rate (100)
    const buildValuationHtml = (formHtml) => `
      <html><body>
        <ul id="pt-side-menu-full"><li><span>w</span><ul><li><ul>
          <li><a onclick="call_basicestimation('tok','555666777')">DPR</a></li>
          <li><a class="active" onclick="callembook('225011599')">eMbook</a></li>
          <li><a onclick="callre('229211789')">RE</a></li>
        </ul></li></ul></li></ul>
        <div id="pt-parent">
          <div id="pt-slide-left">
            <ul id="tabs" class="nav nav-tabs">
              <li><a class="nav-link small active" onclick="callembookAE('225011599')">e-MB ENTRY</a></li>
            </ul>
            <div id="headOrder" class="pt-num">
              <input type="hidden" id="current_head_Id" value="2205297214040">
              <div class="pt-num-sidebar">
                <a class="active" onclick="callembookByHead('225011599','1','2205297214040')">1</a>
                <a onclick="callembookByHead('225011599','2','2205297214041')">2</a>
              </div>
            </div>
            <table id="pt-specifications"><tbody>
              <tr class="pt-sp-top specSelect head1"><td rowspan="3">1</td><td>1.1</td><td></td></tr>
              <tr class="pt-sp-middle specSelect head1"><td colspan="2"><a onclick="callembookprevioustab('225011599','2205507562919')"><p class="sp-content">Item 1</p></a></td></tr>
              <tr class="specSelect head1"><td><b>Total</b></td><td><b id="spectotal2205507562919">10.0</b></td><td><b>m</b></td></tr>
              <tr class="pt-sp-top specSelect head2"><td rowspan="3">2</td><td>1.2</td><td></td></tr>
              <tr class="pt-sp-middle specSelect head2"><td colspan="2"><a onclick="callembookprevioustab('225011599','2205507562920')"><p class="sp-content">Item 2</p></a></td></tr>
              <tr class="specSelect head2"><td><b>Total</b></td><td><b id="spectotal2205507562920">5.0</b></td><td><b>m</b></td></tr>
            </tbody></table>
          </div>
          <div id="pt-slide-right">${formHtml}</div>
        </div>
      </body></html>
    `;

    const setupValuationVm = async ({ hasEditableRe = true, hasApprovedRe = true, formHtml }) => {
      const doc = parseRichHtml(buildValuationHtml(formHtml));
      const reRows = [];
      if (hasApprovedRe) {
        reRows.push('<tr><td>RE 1</td><td>Approved</td><td><a onclick="call_revisedEstimation_view(\'t\',\'d\',\'111001\')">View</a></td></tr>');
      }
      if (hasEditableRe) {
        reRows.push('<tr><td>RE 2</td><td>Draft</td><td><a onclick="call_revisedEstimation(\'t\',\'d\',\'333003\')">Edit</a></td></tr>');
      }
      const postForm = async (ep, params) => {
        if (ep === 'showReList.pro') return `<table>${reRows.join('')}</table>`;
        if (ep === 'revised_estimation.pro') return '<input id="estEditId" value="88">';
        if (ep === 'change_re_heading.pro') {
          const hid = String(params.estHeadid || '');
          if (hid === '2205297214041') {
            return `
              <table id="pt-specifications">
                <tr class="pt-sp-top" onclick="re_to_be_executed(2205507562999)"><td>1</td><td>2.1</td><td></td></tr>
                <tr class="pt-sp-middle"><td colspan="3">H2 Item</td></tr>
                <tr class="pt-sp-bottom"><td>10 m @ 50.00 ₹500</td></tr>
              </table>
            `;
          }
          // Editable RE only provides S1 @ 250; S2 falls through to Approved RE / DPR
          return `
            <table id="pt-specifications">
              <tr class="pt-sp-top" onclick="re_to_be_executed(2205507562919)"><td>1</td><td>1.1</td><td></td></tr>
              <tr class="pt-sp-middle"><td colspan="3">Item 1</td></tr>
              <tr class="pt-sp-bottom"><td>10 m @ 250.00 ₹2500</td></tr>
            </table>
          `;
        }
        if (ep === 'approvedEstimationView.pro' || ep === 'showApprovedHeadSpecs.pro') {
          const eid = String(params.estId || '');
          const hid = String(params.estHeadId || '');
          if (eid === '111001' && hid !== '2205297214041') {
            return `
              <table id="pt-specifications">
                <tr class="pt-sp-top" onclick="showApprovedMeasurementHeadingList('2205507562919')"><td rowspan="3">1</td><td colspan="2">1.1</td><td></td></tr>
                <tr class="pt-sp-middle"><td colspan="3">Item 1</td></tr>
                <tr class="pt-sp-bottom"><td><span>10</span> <span>m</span></td><td><span>@ 150</span></td><td>₹1500</td></tr>
                <tr class="pt-sp-top" onclick="showApprovedMeasurementHeadingList('2205507562920')"><td rowspan="3">2</td><td colspan="2">1.2</td><td></td></tr>
                <tr class="pt-sp-middle"><td colspan="3">Item 2</td></tr>
                <tr class="pt-sp-bottom"><td><span>5</span> <span>m</span></td><td><span>@ 200</span></td><td>₹1000</td></tr>
              </table>
            `;
          }
          if (eid === '555666777' && hid !== '2205297214041') {
            return `
              <table id="pt-specifications">
                <tr class="pt-sp-top" onclick="showApprovedMeasurementHeadingList('2205507562919')"><td rowspan="3">1</td><td colspan="2">1.1</td><td></td></tr>
                <tr class="pt-sp-middle"><td colspan="3">Item 1</td></tr>
                <tr class="pt-sp-bottom"><td><span>10</span> <span>m</span></td><td><span>@ 100</span></td><td>₹1000</td></tr>
                <tr class="pt-sp-top" onclick="showApprovedMeasurementHeadingList('2205507562920')"><td rowspan="3">2</td><td colspan="2">1.2</td><td></td></tr>
                <tr class="pt-sp-middle"><td colspan="3">Item 2</td></tr>
                <tr class="pt-sp-bottom"><td><span>5</span> <span>m</span></td><td><span>@ 180</span></td><td>₹900</td></tr>
              </table>
            `;
          }
          return `
            <table id="pt-specifications">
              <tr class="pt-sp-top" onclick="showApprovedMeasurementHeadingList('2205507562999')"><td rowspan="3">1</td><td colspan="2">2.1</td><td></td></tr>
              <tr class="pt-sp-middle"><td colspan="3">H2 Item</td></tr>
              <tr class="pt-sp-bottom"><td><span>10</span> <span>m</span></td><td><span>@ 50</span></td><td>₹500</td></tr>
            </table>
          `;
        }
        if (ep === 'embookAE_pending_head.pro') {
          if (String(params.estHeadId) === '2205297214041') {
            return `
              <table id="pt-specifications">
                <tr class="specSelect"><td><b>Total</b></td><td><b id="spectotal2205507562999">4.0</b></td><td><b>m</b></td></tr>
              </table>
            `;
          }
          return '<table id="pt-specifications"></table>';
        }
        if (ep === 'call_to_be_executed.pro') return '<span id="measrementTotal">20.000</span>';
        return '';
      };
      const sandbox = createContentScriptVm({
        document: doc,
        confirm: () => true,
        p3h: { db: ctx.db, extractor: { ...extractor, postForm }, reBatch },
        scripts: ['embook-re-tbe.js'],
      });
      await sandbox.__P3H__.embookReTbe.syncNow();
      await sandbox.__P3H__.embookReTbe.flushPendingTasks();
      return { doc, emb: sandbox.__P3H__.embookReTbe };
    };

    // Case A: Editable RE (250 for S1) + Approved RE fallback (200 for S2) + Heading 2 (4 * 50 = 200)
    const valNew = await setupValuationVm({
      hasEditableRe: true,
      hasApprovedRe: true,
      formHtml: `
        <div id="tabsContent">
          <input type="hidden" id="esthead_sepcid" value="2205507562919">
          <form id="addmeasurementtabsaveform">
            <input id="live-mq" name="eMbookMeasurementsPojoItems[0].measuredquantity" value="0">
          </form>
        </div>
      `,
    });
    assert.equal(valNew.doc.getElementById('p3h-emb-rate-badge').textContent, 'RE Rate');
    // Saved Heading 1 = 10*250 + 5*200 = 3500; Heading 2 = 4*50 = 200 => Grand = 3700
    assert.match(valNew.doc.getElementById('p3h-emb-head-total').textContent, /Heading 1:\s*₹3,500\.00/);
    assert.match(valNew.doc.getElementById('p3h-emb-grand-total').textContent, /Work Total \(2 heads\):\s*₹3,700\.00/);

    // Typing +2 in #addmeasurementtabsaveform updates totals in O(1) (+500)
    const mqLive = valNew.doc.getElementById('live-mq');
    mqLive.value = '2';
    mqLive.dispatchEvent({ type: 'input', target: mqLive, bubbles: true });
    assert.match(valNew.doc.getElementById('p3h-emb-head-total').textContent, /₹4,000\.00/);
    assert.match(valNew.doc.getElementById('p3h-emb-grand-total').textContent, /₹4,200\.00/);
    assert.match(valNew.doc.getElementById('p3h-emb-delta-pill').textContent, /\+₹500\.00/);

    // Negative deduction entry (-3) decreases totals (-750)
    mqLive.value = '-3';
    mqLive.dispatchEvent({ type: 'input', target: mqLive, bubbles: true });
    assert.match(valNew.doc.getElementById('p3h-emb-head-total').textContent, /₹2,750\.00/);
    assert.match(valNew.doc.getElementById('p3h-emb-grand-total').textContent, /₹2,950\.00/);
    assert.match(valNew.doc.getElementById('p3h-emb-delta-pill').textContent, /-₹750\.00/);

    // Case B: DPR-only rate fallback (no Editable RE, no Approved RE) -> S1=100, S2=180
    const valDprOnly = await setupValuationVm({
      hasEditableRe: false,
      hasApprovedRe: false,
      formHtml: '<h3>** No Spec selected **</h3>',
    });
    assert.equal(valDprOnly.doc.getElementById('p3h-emb-rate-badge').textContent, 'DPR Rate');
    // Heading 1 = 10*100 + 5*180 = 1900; Work Total = 1900 + 200 = 2100
    assert.match(valDprOnly.doc.getElementById('p3h-emb-head-total').textContent, /₹1,900\.00/);
    assert.match(valDprOnly.doc.getElementById('p3h-emb-grand-total').textContent, /₹2,100\.00/);

    // Case C: Edit-existing form (mode: 'edit') changes totals only by (currentEditQty - editInitialQty)
    const valEdit = await setupValuationVm({
      hasEditableRe: true,
      hasApprovedRe: true,
      formHtml: `
        <div id="tabsContent">
          <input type="hidden" id="esthead_sepcid" value="2205507562919">
          <form id="mbookmeasurementeditform" data-p3h-mode="edit">
            <input name="mbookmeasurementid" value="9911">
            <input id="edit-mq" name="eMbookMeasurementsPojoItems[0].measuredquantity" value="4">
          </form>
        </div>
      `,
    });
    assert.match(valEdit.doc.getElementById('p3h-emb-head-total').textContent, /₹3,500\.00/);
    assert.equal(valEdit.doc.getElementById('p3h-emb-delta-pill').style.display, 'none');
    const editMq = valEdit.doc.getElementById('edit-mq');
    editMq.value = '6';
    editMq.dispatchEvent({ type: 'input', target: editMq, bubbles: true });
    assert.match(valEdit.doc.getElementById('p3h-emb-head-total').textContent, /₹4,000\.00/);
    assert.match(valEdit.doc.getElementById('p3h-emb-delta-pill').textContent, /\+₹500\.00/);
  }

  // 10. Issue #3 Regression: page-bridge emb:refreshEntry (zero window globals) + Extra Heading & Multi-Add Extra Items
  {
    // A. page-bridge.js emb:refreshEntry invokes callembookByHead / callembookAE without leaking window globals
    const bridgeListeners = {};
    const bridgeResponses = [];
    const bridgeCalls = [];
    let hasByHead = true;
    const bridgeDoc = {
      documentElement: {},
      addEventListener(type, fn) {
        bridgeListeners[type] = fn;
      },
      dispatchEvent(ev) {
        if (ev && ev.type === 'p3h:bridge:res') {
          bridgeResponses.push(JSON.parse(ev.detail));
        }
      },
      querySelectorAll: () => [],
      querySelector: () => null,
    };
    const bridgeWin = {
      document: bridgeDoc,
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
      callembookByHead(a, o, h) {
        bridgeCalls.push(['callembookByHead', a, o, h]);
      },
      callembookAE(a) {
        bridgeCalls.push(['callembookAE', a]);
      },
      setTimeout,
      clearTimeout,
      console,
      Date,
      JSON,
      Promise,
    };
    bridgeWin.window = bridgeWin;
    ctx.vm.createContext(bridgeWin);
    const beforeKeys = new Set(Object.keys(bridgeWin));
    ctx.runExtScriptInContext('page-bridge.js', bridgeWin);
    const leaked = Object.keys(bridgeWin).filter((k) => !beforeKeys.has(k));
    assert.equal(leaked.length, 0, `page-bridge.js must leak zero window globals (found: ${leaked.join(',')})`);

    bridgeListeners['p3h:bridge:req']({
      detail: JSON.stringify({
        id: 'emb-ref-1',
        action: 'emb:refreshEntry',
        payload: { activityId: '225011599', headOrder: 'E1', estHeadId: '77001' },
      }),
    });
    await new Promise((r) => setTimeout(r, 320));
    assert.deepEqual(bridgeCalls[0], ['callembookByHead', '225011599', 'E1', '77001']);
    assert.equal(bridgeResponses[0].ok, true);
    assert.equal(bridgeResponses[0].result.method, 'callembookByHead');

    delete bridgeWin.callembookByHead;
    bridgeListeners['p3h:bridge:req']({
      detail: JSON.stringify({
        id: 'emb-ref-2',
        action: 'emb:refreshEntry',
        payload: { activityId: '225011599', headOrder: '', estHeadId: '' },
      }),
    });
    await new Promise((r) => setTimeout(r, 320));
    assert.deepEqual(bridgeCalls[1], ['callembookAE', '225011599']);
    assert.equal(bridgeResponses[1].result.method, 'callembookAE');

    // B. Extra Item Heading + Proposal Gate + Multi-Chapter DSR + Multi-OD batch save + e-MBook session restore
    const docExtra = parseRichHtml(buildEmbookPageHtml({ headId: '2205297214041', headOrder: '2' }));
    const extraPostCalls = [];
    const bridgeRefreshes = [];
    let reHeadingsState = [
      { headId: '2205297214040', headOrder: '1', label: '1. Main Works', isExtra: false },
      { headId: '77001', headOrder: 'E1', label: 'E1. Existing Extra (Extra Item Heading)', isExtra: true },
    ];
    let gateUnlocked = false;
    const extraPostForm = async (ep, params) => {
      extraPostCalls.push({ ep, params });
      if (ep === 'revised_estimation.pro') {
        const headsHtml = reHeadingsState
          .map(
            (h) =>
              `<a onclick="re_change_heading('${h.headId}')"><span class="num">${h.headOrder}</span><span class="text">${h.label}</span></a>`
          )
          .join('');
        return `<input id="estEditId" value="8801"><div class="pt-left-est"><div class="pt-number-scroll">${headsHtml}</div></div>`;
      }
      if (ep === 'revised_estimation_addheading.pro') {
        return `
          <select id="estimationContextCode">
            <option value="DSR|2018">DSR 2018</option>
            <option value="LMR|2021">LMR 2021</option>
          </select>
        `;
      }
      if (ep === 'save_revised_estimation_heading.pro') {
        reHeadingsState.push({
          headId: '77002',
          headOrder: 'E2',
          label: `E2. ${params.headDesc}`,
          isExtra: true,
        });
        return JSON.stringify({ busstatus: 'T', headid: '77002', message: 'Created' });
      }
      if (ep === 'change_re_heading.pro') {
        return '<table id="pt-specifications"></table>';
      }
      if (ep === 'call_extra_item.pro') {
        if (!gateUnlocked) {
          return `
            <form id="ratesofextraitem">
              <input type="hidden" name="estheadid" value="${params.headid}">
              <select name="orderedBy"><option value="AE">AE</option><option value="EE">EE</option></select>
              <input name="dateOfInitiatingProposal" value="">
              <input type="checkbox" name="isItemExists" value="T">
            </form>
          `;
        }
        return `
          <a onclick="call_re_estspecchapter('DSR2018','C01')">Ch 1 Earthwork</a>
          <a onclick="call_re_estspecchapter('DSR2018','C02')">Ch 2 Concrete</a>
        `;
      }
      if (ep === 'save_rates_of_extra_item_param.pro') {
        gateUnlocked = true;
        return JSON.stringify({ busstatus: 'T', message: 'Unlocked' });
      }
      if (ep === 'extra_item_spec_details.pro') {
        const ch = String(params.chaptercode || '');
        if (ch === 'C01') {
          return `
            <form id="specform">
              <input type="hidden" name="extraFlag" value="1">
              <table><tbody>
                <tr><td><input type="checkbox" name="specid[]" value="SP101"></td><td>1.1</td><td>Excavation</td><td>cum</td><td>250.00</td></tr>
              </tbody></table>
              <a onclick="save_revised_estimation_spec('${params.currentheadid}','DSR2018','C01')">Save</a>
            </form>
          `;
        }
        return `
          <form id="specform">
            <input type="hidden" name="extraFlag" value="2">
            <table><tbody>
              <tr><td><input type="checkbox" name="specid[]" value="SP201"></td><td>2.1</td><td>PCC 1:4:8</td><td>cum</td><td>4500.00</td></tr>
            </tbody></table>
            <a onclick="save_revised_estimation_spec('${params.currentheadid}','DSR2018','C02')">Save</a>
          </form>
        `;
      }
      if (ep === 'revised_estimation_extra_item_ODdetails.pro') {
        return `
          <table><tbody>
            <tr><td><input type="checkbox" value="OD11"></td><td>OD11</td><td>v1</td><td>Special Valve</td><td>nos</td><td>1200.00</td></tr>
            <tr><td><input type="checkbox" value="OD12"></td><td>OD12</td><td>v1</td><td>Special Clamp</td><td>nos</td><td>300.00</td></tr>
          </tbody></table>
        `;
      }
      if (ep === 'save_revised_estimation_spec.pro' || ep === 'revised_estimation_extra_item_od_save.pro') {
        return JSON.stringify({ busstatus: 'T', message: 'Saved' });
      }
      if (ep === 'embookAE_pending_head.pro') return '<table id="pt-specifications"></table>';
      return '';
    };

    const extraSandbox = createContentScriptVm({
      document: docExtra,
      confirm: () => true,
      p3h: {
        db: ctx.db,
        extractor: {
          ...extractor,
          postForm: extraPostForm,
          syncBridgeCall: (action, payload) => {
            bridgeRefreshes.push({ action, payload });
            return { ok: true };
          },
        },
        reBatch,
      },
      scripts: ['embook-re-tbe.js', 'embook-extra-items.js'],
    });

    const embExtraMod = extraSandbox.__P3H__.embookExtraItems;
    assert.equal(embExtraMod.normalizeExtraHeadingDesc('Cable Works'), 'Cable Works(Extra Item Heading)');
    assert.equal(
      embExtraMod.normalizeExtraHeadingDesc('Cable Works (Extra Item Heading)'),
      'Cable Works (Extra Item Heading)',
      'Must not double-append (Extra Item Heading) suffix'
    );

    const flushExtra = async () => {
      for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 15));
    };

    const modalHandle = embExtraMod.openExtraItemsModal({
      doc: docExtra,
      ctx: { activityId: '225011599', estHeadId: '2205297214041', headOrder: '2', reEstMainId: '229211789' },
      reInfo: { ok: true, reEstId: '333003', reLabel: 'RE 3' },
    });
    await modalHandle;
    await flushExtra();

    // Proposal gate should be rendered on Add Extra Items tab for 77001
    assert.ok(docExtra.getElementById('p3h-emb-gate-ordered'), 'Expected Proposal Gate form');
    const changeHeadGate = extraPostCalls.find((c) => c.ep === 'change_re_heading.pro');
    assert.equal(changeHeadGate.params.estHeadid, '77001');
    assert.equal(changeHeadGate.params.headorderNo, 'E1', 'Must send RE headorderNo E1, NOT e-MBook 2');

    // Switch to Add Extra Heading tab and create a new heading
    docExtra.querySelector('[data-p3h-tab="heading"]').click();
    await flushExtra();
    const descInp = docExtra.getElementById('p3h-emb-head-desc');
    descInp.value = 'Substation Works(Extra Item Heading)';
    descInp.dispatchEvent({ type: 'input', target: descInp, bubbles: true });
    docExtra.getElementById('p3h-emb-head-save').click();
    await flushExtra();

    const saveHeadCall = extraPostCalls.find((c) => c.ep === 'save_revised_estimation_heading.pro');
    assert.ok(saveHeadCall);
    assert.equal(saveHeadCall.params.headDesc, 'Substation Works(Extra Item Heading)');
    assert.ok(bridgeRefreshes.some((b) => b.action === 'emb:refreshEntry'));

    // Unlock Proposal Gate on newly created/selected Extra Heading
    docExtra.querySelector('[data-p3h-tab="items"]').click();
    await flushExtra();
    const gateOrd = docExtra.getElementById('p3h-emb-gate-ordered');
    gateOrd.value = 'EE';
    gateOrd.dispatchEvent({ type: 'change', target: gateOrd, bubbles: true });
    const gateDate = docExtra.getElementById('p3h-emb-gate-date');
    gateDate.value = '10-12-2026';
    gateDate.dispatchEvent({ type: 'input', target: gateDate, bubbles: true });
    docExtra.getElementById('p3h-emb-gate-save').click();
    await flushExtra();
    assert.ok(extraPostCalls.some((c) => c.ep === 'save_rates_of_extra_item_param.pro'));

    // Queue DSR items across 2 chapters (C01 & C02) + 2 OD items
    docExtra.querySelector('[data-p3h-chapter="DSR2018|C01"]').click();
    await flushExtra();
    const cbSp1 = docExtra.querySelector('[data-p3h-dsr-id="SP101"]');
    cbSp1.checked = true;
    cbSp1.dispatchEvent({ type: 'change', target: cbSp1, bubbles: true });

    docExtra.querySelector('[data-p3h-chapter="DSR2018|C02"]').click();
    await flushExtra();
    const cbSp2 = docExtra.querySelector('[data-p3h-dsr-id="SP201"]');
    cbSp2.checked = true;
    cbSp2.dispatchEvent({ type: 'change', target: cbSp2, bubbles: true });

    docExtra.querySelector('[data-p3h-subtab="od"]').click();
    await flushExtra();
    for (const odCode of ['OD11', 'OD12']) {
      const cbOd = docExtra.querySelector(`[data-p3h-od-code="${odCode}"]`);
      cbOd.checked = true;
      cbOd.dispatchEvent({ type: 'change', target: cbOd, bubbles: true });
    }

    docExtra.getElementById('p3h-emb-cart-save').click();
    await flushExtra();

    const dsrSaveCalls = extraPostCalls.filter((c) => c.ep === 'save_revised_estimation_spec.pro');
    assert.equal(dsrSaveCalls.length, 2, 'Expected 2 grouped DSR batch save calls across 2 chapters');
    assert.equal(dsrSaveCalls[0].params.subheadno, 'C01');
    assert.equal(dsrSaveCalls[1].params.subheadno, 'C02');
    const odSaveCalls = extraPostCalls.filter((c) => c.ep === 'revised_estimation_extra_item_od_save.pro');
    assert.equal(odSaveCalls.length, 1);
    assert.equal(odSaveCalls[0].params.colList, 'OD11,OD12');
    assert.equal(
      extraPostCalls[extraPostCalls.length - 1].ep,
      'embookAE_pending_head.pro',
      'Must restore e-MBook session in finally'
    );
    modalHandle.close();
  }

  // 11. Issue #4 Regression: Strict exclusion of saved #m2 / hidden #m3 tables, auto-prefill clamp,
  //     no double-deduct while form open, cancel revert, and manual override preservation
  {
    const docIso = parseRichHtml(
      buildEmbookPageHtml({
        specTotal: '5.0',
        rightHtml: `
          <div class="pt-bg-1"><ul id="tabs" class="nav nav-tabs"></ul></div>
          <div id="tabsContent">
            <input type="hidden" id="esthead_sepcid" value="2205507562919">
            <div id="m1" class="tab-pane active">
              <form id="addmeasurementtabsaveform">
                <input id="active-mq" name="eMbookMeasurementsPojoItems[0].measuredquantity" value="">
              </form>
            </div>
            <div id="m2" class="tab-pane">
              <table id="pt-specifications2"><tbody><tr><td><input class="txtCal" value="5.000"></td></tr></tbody></table>
            </div>
            <div id="m3" class="tab-pane">
              <table id="measureTable"><tbody><tr><td><input class="txtCal" value="794916453.00"></td></tr></tbody></table>
            </div>
          </div>
        `,
      })
    );
    let isoTbeHtml = `
      <table id="estmeasureheaddetails"><tbody>
        <tr>
          <td><input type="checkbox" name="measurementcheckbox" class="measurementcheckboxes" value="9001"></td>
          <td>M1</td><td><a class="pt-dropdown-toggle">1</a></td><td>10.000 point</td>
        </tr>
      </tbody></table>
      <table id="measure9001"><tbody>
        <tr><td><input name="itemN" value="10.000"></td><td><input name="itemQty" value="10.000"></td></tr>
      </tbody></table>
      <span id="measrementTotal">10.000</span>
      <a onclick="save_re_to_be_executed(2205507562919)">Add</a>
    `;
    const isoPostForm = async (ep, params) => {
      if (ep === 'showReList.pro') {
        return '<table><tr><td>RE 3</td><td><a onclick="call_revisedEstimation(\'t\',\'d\',\'333003\')">Edit</a></td></tr></table>';
      }
      if (ep === 'revised_estimation.pro') return '<input id="estEditId" value="88">';
      if (ep === 'change_re_heading.pro') return '<table id="pt-specifications"></table>';
      if (ep === 'embookAE_pending_head.pro') return '<table id="pt-specifications"></table>';
      if (ep === 'call_to_be_executed.pro') return isoTbeHtml;
      if (ep === 'revised_estimation_edit_measurement.pro') {
        return '<form id="estimation_measurement"><a onclick="save_re_to_be_executed_edit(9001)"></a></form>';
      }
      if (ep === 'save_re_to_be_executed_edit.pro') {
        const g = Number(params.grandtotal || 0).toFixed(3);
        isoTbeHtml = isoTbeHtml.replace(/10\.000/g, g);
        return JSON.stringify({ busstatus: 'T', estheadspecid: '2205507562919', curheadid: '2205297214040' });
      }
      return '';
    };
    const isoSandbox = createContentScriptVm({
      document: docIso,
      confirm: () => true,
      p3h: { db: ctx.db, extractor: { ...extractor, postForm: isoPostForm }, reBatch },
      scripts: ['embook-re-tbe.js'],
    });
    const embIso = isoSandbox.__P3H__.embookReTbe;
    await embIso.syncNow();

    assert.equal(Boolean(docIso.getElementById('p3h-emb-tbe-deduct')), false);
    // Saved #m2 (5.000), #spectotal (5.0), and hidden #m3 (794916453.00) must all be ignored!
    assert.equal(docIso.getElementById('p3h-emb-tbe-input').value, '10');

    // Entering 3.5 -> auto-prefills 6.5; entering 14 -> clamps to 0
    const activeMq = docIso.getElementById('active-mq');
    activeMq.value = '3.5';
    activeMq.dispatchEvent({ type: 'input', target: activeMq, bubbles: true });
    assert.equal(docIso.getElementById('p3h-emb-tbe-input').value, '6.5');
    assert.match(docIso.getElementById('p3h-emb-tbe-hint').textContent, /−3\.5 → 6\.5/);

    activeMq.value = '14';
    activeMq.dispatchEvent({ type: 'input', target: activeMq, bubbles: true });
    assert.equal(docIso.getElementById('p3h-emb-tbe-input').value, '0');
    assert.match(docIso.getElementById('p3h-emb-tbe-hint').textContent, /clamped/i);

    // Back to 3.5 -> Save TBE (6.500) while form stays open -> must NOT double-deduct on subsequent syncNow
    activeMq.value = '3.5';
    activeMq.dispatchEvent({ type: 'input', target: activeMq, bubbles: true });
    docIso.getElementById('p3h-emb-tbe-save').click();
    await embIso.flushPendingTasks();
    assert.match(docIso.getElementById('p3h-emb-tbe-val').textContent, /6\.500/);
    await embIso.syncNow();
    assert.equal(docIso.getElementById('p3h-emb-tbe-input').value, '6.5');
    assert.equal(docIso.getElementById('p3h-emb-tbe-hint').style.display, 'none');

    // Manual edit to #p3h-emb-tbe-input must be preserved across unrelated syncNow DOM updates
    const manualInp = docIso.getElementById('p3h-emb-tbe-input');
    manualInp.value = '4.25';
    manualInp.dispatchEvent({ type: 'input', target: manualInp, bubbles: true });
    await embIso.syncNow();
    assert.equal(docIso.getElementById('p3h-emb-tbe-input').value, '4.25');

    // Incremental entry (3.5 -> 5.0 while 3.5 already deducted -> unDeducted=1.5 -> prefill 5),
    // then cancel form without #spectotal increase -> reverts prefill to 6.5
    activeMq.value = '5';
    activeMq.dispatchEvent({ type: 'input', target: activeMq, bubbles: true });
    assert.equal(docIso.getElementById('p3h-emb-tbe-input').value, '5');
    docIso.getElementById('m1').innerHTML = '<div>Form cancelled</div>';
    await embIso.syncNow();
    assert.equal(docIso.getElementById('p3h-emb-tbe-input').value, '6.5');
    assert.equal(docIso.getElementById('p3h-emb-tbe-hint').style.display, 'none');
  }

  // 12. Portal-faithful Proposal Gate: isItemExists hidden checkbox + boolean false/true binding,
  //     date normalization (dd-mm-yyyy), invalid date rejection, and call_extra_item.pro priming
  {
    const docGate = parseRichHtml(buildEmbookPageHtml({ headId: '2205297214041', headOrder: '2' }));
    const gateCalls = [];
    let portalGateUnlocked = false;

    const portalGateHtml = `
      <div class="container-fluid">
        <form method="post" action="javascript:void(0)" id="ratesofextraitem" modelAttribute="ratespojo">
          <div class="container">
            <input type="text" class="datepicker" id="dateOfInitiatingProposal" name="dateOfInitiatingProposal" placeholder="dd-mm-yyyy">
            <select class="custom-select" id="orderedBy" name="orderedBy">
              <option value="-1">Select</option>
              <option value="4374,5118">Ajayakrishnan S R(806561),AEE</option>
              <option value="4614,5045">Shainas AR(630602),EE</option>
            </select>
            <div class="row mb-4 hide">
              <div class="col-md-12">
                <input type="checkbox" name="isItemExists" id="isItemExists" onclick="setsimilaritemexists('tok')">
                <span class="labelsize">Certified that similar item exists in the contract(based on 39.5.1 of SBD)</span>
                <input type="hidden" name="isItemExists" id="isItemExists" value="false">
              </div>
            </div>
          </div>
        </form>
      </div>
      <div class="final-amount">
        <div class="pt-sum text-end">
          <a href="javascript:void(0)" class="pt-btn" onclick="save_excess_rates('2688153222');">Save</a>
          <input type="hidden" id="mbookCreatedOn" value="04-08-2026">
        </div>
      </div>
      <script>
        function setsimilaritemexists(ptoken) {
          if ($('#isItemExists').prop('checked')) { $('#isItemExists').val(true); }
          else { $('#isItemExists').val(false); }
        }
      </script>
    `;

    const gatePostForm = async (ep, params) => {
      gateCalls.push({ ep, params });
      if (ep === 'revised_estimation.pro') {
        return `
          <input id="estEditId" value="8801">
          <div class="pt-left-est"><div class="pt-number-scroll">
            <a onclick="re_change_heading('2688153222')"><span class="num">E1</span><span class="text">E1. Extra Works (Extra Item Heading)</span></a>
          </div></div>
        `;
      }
      if (ep === 'change_re_heading.pro') return '<table id="pt-specifications"></table>';
      if (ep === 'embookAE_pending_head.pro') return '<table id="pt-specifications"></table>';
      if (ep === 'call_extra_item.pro') {
        if (!portalGateUnlocked) return portalGateHtml;
        return '<a onclick="call_re_estspecchapter(\'DSR2018\',\'C01\',\'\',\'2688153222\')">Ch 1 Earthwork</a>';
      }
      if (ep === 'save_rates_of_extra_item_param.pro') {
        const validExists = params.isItemExists === 'false' || params.isItemExists === 'true';
        const validDate = /^\d{2}-\d{2}-\d{4}$/.test(String(params.dateOfInitiatingProposal || ''));
        if (!validExists || !validDate) {
          return '';
        }
        portalGateUnlocked = true;
        return JSON.stringify({
          busstatus: 'T',
          url: 'call_extra_item.pro',
          headid: '2688153222',
          esteditid: '8801',
          message: 'Proposal details saved successfully',
        });
      }
      return '';
    };

    const gateSandbox = createContentScriptVm({
      document: docGate,
      confirm: () => true,
      p3h: {
        db: ctx.db,
        extractor: {
          ...extractor,
          postForm: gatePostForm,
          syncBridgeCall: () => ({ ok: true }),
        },
        reBatch,
      },
      scripts: ['embook-re-tbe.js', 'embook-extra-items.js'],
    });

    const embGateMod = gateSandbox.__P3H__.embookExtraItems;
    const parsedGateRes = embGateMod.parseCallExtraItemCatalog(portalGateHtml);
    assert.equal(parsedGateRes.ok, true);
    assert.equal(parsedGateRes.hasGate, true);
    assert.equal(parsedGateRes.gate.existsCheckedVal, 'true');
    assert.equal(parsedGateRes.gate.existsUncheckedVal, 'false');
    assert.equal(parsedGateRes.gate.isItemExistsHidden, true);
    assert.equal(parsedGateRes.gate.gateHeadId, '2688153222');

    const flushGate = async () => {
      for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 15));
    };

    const gateModal = embGateMod.openExtraItemsModal({
      doc: docGate,
      ctx: { activityId: '225011599', estHeadId: '2205297214041', headOrder: '2', reEstMainId: '229211789' },
      reInfo: { ok: true, reEstId: '333003', reLabel: 'RE 3' },
    });
    await gateModal;
    await flushGate();

    // Hidden portal checkbox row must be hidden in the modal UI too
    assert.equal(docGate.getElementById('p3h-emb-gate-exists'), null, 'Hidden isItemExists row must not render');

    // Invalid date formats (ISO / invalid calendar day) must warn without posting save_rates_of_extra_item_param.pro
    const gateDateInp = docGate.getElementById('p3h-emb-gate-date');
    gateDateInp.value = '2026-11-01';
    gateDateInp.dispatchEvent({ type: 'input', target: gateDateInp, bubbles: true });
    docGate.getElementById('p3h-emb-gate-save').click();
    await flushGate();
    assert.equal(
      gateCalls.some((c) => c.ep === 'save_rates_of_extra_item_param.pro'),
      false,
      'Invalid ISO date must not POST'
    );
    assert.match(docGate.getElementById('p3h-emb-extra-banner').textContent, /valid Date/i);

    gateDateInp.value = '32-11-2026';
    gateDateInp.dispatchEvent({ type: 'input', target: gateDateInp, bubbles: true });
    docGate.getElementById('p3h-emb-gate-save').click();
    await flushGate();
    assert.equal(
      gateCalls.some((c) => c.ep === 'save_rates_of_extra_item_param.pro'),
      false,
      'Invalid day 32-11-2026 must not POST'
    );

    // Single-digit date 1-11-2026 normalizes to 01-11-2026, primes call_extra_item.pro, sends isItemExists='false', and unlocks catalog
    gateDateInp.value = '1-11-2026';
    gateDateInp.dispatchEvent({ type: 'input', target: gateDateInp, bubbles: true });
    const countBeforeSave = gateCalls.length;
    docGate.getElementById('p3h-emb-gate-save').click();
    await flushGate();

    const saveSequence = gateCalls.slice(countBeforeSave);
    const saveIdx = saveSequence.findIndex((c) => c.ep === 'save_rates_of_extra_item_param.pro');
    assert.ok(saveIdx > 0, 'Expected save_rates_of_extra_item_param.pro call');
    assert.ok(
      saveSequence.slice(0, saveIdx).some((c) => c.ep === 'call_extra_item.pro'),
      'Must prime call_extra_item.pro inside RE session before saving proposal gate'
    );
    assert.equal(saveSequence[saveIdx].params.isItemExists, 'false');
    assert.equal(saveSequence[saveIdx].params.dateOfInitiatingProposal, '01-11-2026');
    assert.equal(saveSequence[saveIdx].params.headid, '2688153222');
    assert.match(docGate.getElementById('p3h-emb-extra-banner').textContent, /Catalog unlocked/i);
    assert.ok(docGate.querySelector('[data-p3h-chapter="DSR2018|C01"]'), 'Unlocked chapter should render');
    gateModal.close();
  }

  // 13. withReSessionFromEmbook: RE heading mutation must NOT overwrite e-MBook session restore headId/headOrder
  {
    const restoreCalls = [];
    const embCtx = { activityId: '225011599', estHeadId: '2205297214041', headOrder: '2' };
    const postForm = async (ep, params) => {
      restoreCalls.push({ ep, params });
      if (ep === 'revised_estimation.pro') return '<input id="estEditId" value="99">';
      if (ep === 'change_re_heading.pro') return '<table id="pt-specifications"></table>';
      if (ep === 'embookAE_pending_head.pro') return '<table id="pt-specifications"></table>';
      return 'OK';
    };

    const res = await embookReTbe.withReSessionFromEmbook(
      embCtx,
      '333003',
      { postForm, mutate: true, headId: '77001', headOrder: 'E1' },
      async () => {
        restoreCalls.push({ ep: 'EXTRA_OP' });
        return { ok: true };
      }
    );
    assert.equal(res.ok, true);
    const chCall = restoreCalls.find((c) => c.ep === 'change_re_heading.pro');
    assert.deepEqual(chCall.params, {
      estHeadid: '77001',
      headorderNo: 'E1',
      issimilarspec: 'F',
    });
    const embRestoreCall = restoreCalls[restoreCalls.length - 1];
    assert.equal(embRestoreCall.ep, 'embookAE_pending_head.pro');
    assert.deepEqual(embRestoreCall.params, {
      activityid: '225011599',
      headOrder: '2',
      estHeadId: '2205297214041',
    });
  }

  // 14. PRICE 3.0 3-Row Triplet Catalog Parsing (DSR + OD) & Edge Cases
  {
    const docCat = parseRichHtml(buildEmbookPageHtml({ headId: '2205297214041', headOrder: '2' }));
    const dsrTripletHtml = `
      <form name="specform" action="javascript:void(0)" id="specform" method="post" class="h-100">
        <input type="hidden" value="2688153222" id="currentheadid">
        <div class="table-responsive position-relative">
          <table class="table table-bordered pt-table" id="pt-specifications1">
            <thead>
              <tr>
                <th><input type="checkbox" id="estAddSpecCheckbox" class="pt-checkbox estCheckAll"></th>
                <th>Specification</th>
                <th><input type="text" id="specSearchCode" placeholder="Search Spec..."></th>
                <th>Rate</th>
              </tr>
            </thead>
            <tbody>
              <tr class="pt-sp-top ">
                <td rowspan="3" class="align-middle ">
                  <div class="pt-wv text-center">
                    <input type="checkbox" class="a pt-checkbox estCheck" name="specid[]" id="1" value="1.1.1">
                  </div>
                </td>
                <td colspan="2"><div class="pt-wx"><span class="sp-version">1.1.1</span></div></td>
                <td><div class="pt-wx text-center"><a href="javascript:void(0)" class="pt-cont-ex2"><i class="fa fa-angle-double-down"></i></a></div></td>
              </tr>
              <tr class="pt-sp-middle ">
                <td colspan="3"><div class="pt-wy sp-content-wrap"><a href="javascript:void(0)"><p class="sp-content">Wiring for light point with 1.5 sq.mm FRLS PVC cable.<br>
                  Group A</p></a></div></td>
              </tr>
              <tr class="pt-sp-bottom   text-end ">
                <td colspan="2"></td>
                <td><span class="">@ 934.4</span><span>/point</span></td>
              </tr>

              <tr class="pt-sp-top bg-grey">
                <td rowspan="3" class="align-middle ">
                  <div class="pt-wv text-center"></div>
                </td>
                <td colspan="2"><div class="pt-wx"><span class="sp-version">1.7.8</span></div></td>
                <td><div class="pt-wx text-center"><a href="javascript:void(0)" class="pt-cont-ex2"></a></div></td>
              </tr>
              <tr class="pt-sp-middle bg-grey">
                <td colspan="3"><div class="pt-wy sp-content-wrap"><p class="sp-content">Already added item must be skipped</p></div></td>
              </tr>
              <tr class="pt-sp-bottom   text-end bg-grey">
                <td colspan="2"></td>
                <td><span>@ 500.00</span><span>/each</span></td>
              </tr>

              <tr class="pt-sp-top ">
                <td rowspan="3" class="align-middle ">
                  <div class="pt-wv text-center">
                    <input type="checkbox" class="a pt-checkbox estCheck" name="specid[]" id="2" value="1.1.2">
                  </div>
                </td>
                <td colspan="2"><div class="pt-wx"><span class="sp-version">1.1.2</span></div></td>
                <td><div class="pt-wx text-center"><a href="javascript:void(0)" class="pt-cont-ex2"></a></div></td>
              </tr>
              <tr class="pt-sp-middle ">
                <td colspan="3"><div class="pt-wy sp-content-wrap"><p class="sp-content">Conduit laying.<br>Sub-item B</p></div></td>
              </tr>
              <tr class="pt-sp-bottom   text-end ">
                <td colspan="2"></td>
                <td><span>@ 1110.71</span><span>/Cum cm</span></td>
              </tr>
            </tbody>
          </table>
        </div>
      </form>
      <div class="final-amount">
        <div class="pt-sum text-end">
          <a href="javascript:void(0)" class=" pt-btn" onclick="save_revised_estimation_spec('2688153222','2','1')">Add Spec</a>
        </div>
      </div>
    `;

    const odTripletHtml = `
      <form id="extra_item_od" name="extra_item_od" method="post" class="h-100">
        <input type="hidden" value="2688153222" id="currentheadid">
        <table class="table table-bordered pt-table" id="pt-specifications1">
          <thead>
            <tr>
              <th><input type="checkbox" id="estAddSpecCheckbox" class="pt-checkbox estCheckAll" value="on"></th>
              <th>Specification</th>
              <th><form action=""><input type="text" id="specSearchCode"></form></th>
              <th>Rate</th>
            </tr>
          </thead>
          <tbody>
            <tr class="pt-sp-top bg-grey">
              <td rowspan="3" class="align-middle ">
                <div class="pt-wv text-center">
                  <form action="">
                    <input type="checkbox" class="a pt-checkbox estCheck" name="checkbox" id="1" value="OD_62_217147/2024-2025">
                  </form>
                </div>
              </td>
              <td colspan="2"><div class="pt-wx"><span class="sp-version">OD_62_217147/2024-2025</span></div></td>
              <td><div class="pt-wx text-center"><a href="javascript:void(0)" class="pt-cont-ex2 me-1"></a></div></td>
            </tr>
            <tr class="pt-sp-middle bg-grey">
              <td colspan="3"><div class="pt-wy sp-content-wrap"><a href="javascript:void(0)"><p class="sp-content">
                Supply and fixing 3000 lumen square
                LED recessed fitting
              </p></a></div></td>
            </tr>
            <tr class="pt-sp-bottom   text-end bg-grey">
              <td colspan="2"></td>
              <td><span class="">@ 3188.15</span><span>/each</span></td>
            </tr>

            <tr class="pt-sp-top ">
              <td rowspan="3" class="align-middle ">
                <div class="pt-wv text-center"><form action=""></form></div>
              </td>
              <td colspan="2"><div class="pt-wx"><span class="sp-version">OD_29_217147/2026-2027</span></div></td>
              <td><div class="pt-wx text-center"><a href="javascript:void(0)" class="pt-cont-ex2 me-1"></a></div></td>
            </tr>
            <tr class="pt-sp-middle ">
              <td colspan="3"><div class="pt-wy sp-content-wrap"><p class="sp-content">Already added OD item</p></div></td>
            </tr>
            <tr class="pt-sp-bottom   text-end ">
              <td colspan="2"></td>
              <td><span>@ 3056.45</span><span>/each</span></td>
            </tr>

            <tr class="pt-sp-top ">
              <td rowspan="3" class="align-middle ">
                <div class="pt-wv text-center">
                  <form action="">
                    <input type="checkbox" class="a pt-checkbox estCheck" name="checkbox" id="1" value="OD_20_217147/2026-2027">
                  </form>
                </div>
              </td>
              <td colspan="2"><div class="pt-wx"><span class="sp-version">OD_20_217147/2026-2027</span></div></td>
              <td><div class="pt-wx text-center">
                <a href="javascript:void(0)" class="pt-cont-ex2 me-1"></a>
                <a href="javascript:void(0)" class="text-teal" onclick="call_od_view_document(2609181524252)"><i class="fa fa-eye"></i></a>
              </div></td>
            </tr>
            <tr class="pt-sp-middle ">
              <td colspan="3"><div class="pt-wy sp-content-wrap"><p class="sp-content">5-Star Inverter AC unit</p></div></td>
            </tr>
            <tr class="pt-sp-bottom   text-end ">
              <td colspan="2"></td>
              <td><span class="">@ 838860.00</span><span>/each set</span></td>
            </tr>
          </tbody>
        </table>
      </form>
    `;

    const earlyClosedOdHtml = `
      <form id="extra_item_od" name="extra_item_od" method="post"></form>
      <table id="pt-specifications1">
        <thead>
          <tr>
            <th><input type="checkbox" id="estAddSpecCheckbox" class="pt-checkbox estCheckAll" value="on"></th>
            <th>Specification</th><th></th><th>Rate</th>
          </tr>
        </thead>
        <tbody>
          <tr class="pt-sp-top">
            <td rowspan="3"><input type="checkbox" name="checkbox" id="1" value="OD_99_217147/2026-2027"></td>
            <td colspan="2"><span class="sp-version">OD_99_217147/2026-2027</span></td>
            <td></td>
          </tr>
          <tr class="pt-sp-middle"><td colspan="3"><p class="sp-content">Combined cell rate item</p></td></tr>
          <tr class="pt-sp-bottom text-end"><td colspan="2"></td><td>@ 1,250.50 /Nos hole</td></tr>
        </tbody>
      </table>
    `;

    const edgeMissingBottomHtml = `
      <form id="specform">
        <table><tbody>
          <tr class="pt-sp-top">
            <td><input type="checkbox" name="specid[]" value="1.1.1"></td>
            <td><span class="sp-version">1.1.1</span></td>
          </tr>
          <tr class="pt-sp-middle">
            <td colspan="2"><p class="sp-content">Triplet missing bottom row</p></td>
          </tr>
        </tbody></table>
      </form>
    `;

    const edgeFlatNoRateHtml = `
      <form id="specform">
        <table><tbody>
          <tr>
            <td><input type="checkbox" name="specid[]" value="1.1.1"></td>
            <td><span class="sp-version">1.1.1</span></td>
            <td><p class="sp-content">Flat row without rate cell</p></td>
          </tr>
        </tbody></table>
      </form>
    `;

    const catPostForm = async (ep) => {
      if (ep === 'revised_estimation.pro') {
        return `
          <input id="estEditId" value="8801">
          <div class="pt-left-est"><div class="pt-number-scroll">
            <a onclick="re_change_heading('2688153222')"><span class="num">E1</span><span class="text">E1. Extra Works (Extra Item Heading)</span></a>
          </div></div>
        `;
      }
      if (ep === 'change_re_heading.pro') return '<table id="pt-specifications"></table>';
      if (ep === 'embookAE_pending_head.pro') return '<table id="pt-specifications"></table>';
      if (ep === 'call_extra_item.pro') {
        return `<a onclick="call_re_estspecchapter('2','1','','2688153222')">Ch 1 Wiring</a>`;
      }
      if (ep === 'extra_item_spec_details.pro') return dsrTripletHtml;
      if (ep === 'revised_estimation_extra_item_ODdetails.pro') return odTripletHtml;
      return '';
    };

    const catSandbox = createContentScriptVm({
      document: docCat,
      confirm: () => true,
      p3h: {
        db: ctx.db,
        extractor: {
          ...extractor,
          postForm: catPostForm,
          syncBridgeCall: () => ({ ok: true }),
        },
        reBatch,
      },
      scripts: ['embook-re-tbe.js', 'embook-extra-items.js'],
    });

    const catMod = catSandbox.__P3H__.embookExtraItems;

    // 14.A DSR 3-row triplet parsing
    const dsrParsed = catMod.parseDsrSpecDetailsHtml(dsrTripletHtml);
    assert.equal(dsrParsed.ok, true);
    assert.equal(dsrParsed.items.length, 2, 'Already-added item 1.7.8 without checkbox must be skipped');
    assert.equal(dsrParsed.addedItems.length, 1);
    assert.deepEqual(Array.from(dsrParsed.addedCodes), ['1.7.8']);
    assert.equal(dsrParsed.allItems.length, 3);
    assert.deepEqual({ ...dsrParsed.saveMeta }, { curheadid: '2688153222', bookcode: '2', subheadno: '1' });
    assert.equal(dsrParsed.items[0].specid, '1.1.1');
    assert.equal(dsrParsed.items[0].specCode, '1.1.1');
    assert.equal(
      dsrParsed.items[0].desc,
      'Wiring for light point with 1.5 sq.mm FRLS PVC cable. Group A'
    );
    assert.equal(dsrParsed.items[0].unit, 'point');
    assert.equal(dsrParsed.items[0].rate, 934.4);

    assert.equal(dsrParsed.items[1].specid, '1.1.2');
    assert.equal(dsrParsed.items[1].desc, 'Conduit laying. Sub-item B');
    assert.equal(dsrParsed.items[1].unit, 'Cum cm');
    assert.equal(dsrParsed.items[1].rate, 1110.71);

    // 14.B OD 3-row triplet parsing + header checkbox exclusion + nested/early-closed form resilience
    const odParsed = catMod.parseObservedDataHtml(odTripletHtml);
    assert.equal(odParsed.ok, true);
    assert.equal(odParsed.items.length, 2, 'Header #estAddSpecCheckbox and already-added OD item must be excluded');
    assert.equal(odParsed.addedItems.length, 1);
    assert.deepEqual(Array.from(odParsed.addedCodes), ['OD_29_217147/2026-2027']);
    assert.equal(odParsed.allItems.length, 3);
    assert.equal(odParsed.items[0].code, 'OD_62_217147/2024-2025');
    assert.equal(odParsed.items[0].ver, 'OD_62_217147/2024-2025');
    assert.equal(odParsed.items[0].desc, 'Supply and fixing 3000 lumen square LED recessed fitting');
    assert.equal(odParsed.items[0].unit, 'each');
    assert.equal(odParsed.items[0].rate, 3188.15);

    assert.equal(odParsed.items[1].code, 'OD_20_217147/2026-2027');
    assert.equal(odParsed.items[1].desc, '5-Star Inverter AC unit');
    assert.equal(odParsed.items[1].unit, 'each set');
    assert.equal(odParsed.items[1].rate, 838860);

    const earlyClosedParsed = catMod.parseObservedDataHtml(earlyClosedOdHtml);
    assert.equal(earlyClosedParsed.ok, true);
    assert.equal(earlyClosedParsed.items.length, 1);
    assert.equal(earlyClosedParsed.items[0].code, 'OD_99_217147/2026-2027');
    assert.equal(earlyClosedParsed.items[0].desc, 'Combined cell rate item');
    assert.equal(earlyClosedParsed.items[0].unit, 'Nos hole');
    assert.equal(earlyClosedParsed.items[0].rate, 1250.5);

    // 14.C Edge cases: missing pt-sp-bottom & flat row without rate must never leak specCode into rate/unit
    const missingBottomParsed = catMod.parseDsrSpecDetailsHtml(edgeMissingBottomHtml);
    assert.equal(missingBottomParsed.items.length, 1);
    assert.equal(missingBottomParsed.items[0].desc, 'Triplet missing bottom row');
    assert.equal(missingBottomParsed.items[0].unit, '');
    assert.equal(missingBottomParsed.items[0].rate, null);

    const flatNoRateParsed = catMod.parseDsrSpecDetailsHtml(edgeFlatNoRateHtml);
    assert.equal(flatNoRateParsed.items.length, 1);
    assert.equal(flatNoRateParsed.items[0].desc, 'Flat row without rate cell');
    assert.equal(flatNoRateParsed.items[0].unit, '');
    assert.equal(flatNoRateParsed.items[0].rate, null);

    // 14.D Modal DOM rendering check for DSR & OD catalog tables
    const flushCat = async () => {
      for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 15));
    };
    const catModal = catMod.openExtraItemsModal({
      doc: docCat,
      ctx: { activityId: '225011599', estHeadId: '2205297214041', headOrder: '2', reEstMainId: '229211789' },
      reInfo: { ok: true, reEstId: '333003', reLabel: 'RE 3' },
    });
    await catModal;
    await flushCat();

    docCat.querySelector('[data-p3h-chapter="2|1"]').click();
    await flushCat();
    const dsrRows = Array.from(docCat.querySelectorAll('#p3h-emb-dsr-table-wrap tbody tr'));
    assert.equal(dsrRows.length, 2);
    assert.equal(dsrRows[0].querySelector('.p3h-emb-col-code').textContent.trim(), '1.1.1');
    assert.equal(
      dsrRows[0].querySelector('.p3h-emb-col-desc').textContent.trim(),
      'Wiring for light point with 1.5 sq.mm FRLS PVC cable. Group A'
    );
    assert.equal(dsrRows[0].querySelector('.p3h-emb-col-unit').textContent.trim(), 'point');
    assert.match(dsrRows[0].querySelector('.p3h-emb-col-rate').textContent, /934\.40/);
    assert.equal(dsrRows[1].querySelector('.p3h-emb-col-unit').textContent.trim(), 'Cum cm');
    assert.match(dsrRows[1].querySelector('.p3h-emb-col-rate').textContent, /1,110\.71/);

    docCat.querySelector('[data-p3h-subtab="od"]').click();
    await flushCat();
    const odRows = Array.from(docCat.querySelectorAll('#p3h-emb-od-table-wrap tbody tr'));
    assert.equal(odRows.length, 2);
    assert.equal(odRows[0].querySelector('.p3h-emb-col-code').textContent.trim(), 'OD_62_217147/2024-2025');
    assert.equal(
      odRows[0].querySelector('.p3h-emb-col-desc').textContent.trim(),
      'Supply and fixing 3000 lumen square LED recessed fitting'
    );
    assert.equal(odRows[0].querySelector('.p3h-emb-col-unit').textContent.trim(), 'each');
    assert.match(odRows[0].querySelector('.p3h-emb-col-rate').textContent, /3,188\.15/);
    assert.equal(odRows[1].querySelector('.p3h-emb-col-unit').textContent.trim(), 'each set');
    assert.match(odRows[1].querySelector('.p3h-emb-col-rate').textContent, /8,38,860\.00/);
    catModal.close();
  }

  // 15. Extra Item Heading ₹0.00 Valuation, Phase 2 Cancellation/500 Resilience & Request Reduction Regressions
  {
    const buildMultiHeadDoc = ({
      activeHeadId = '2205297214040',
      activeTabHeadId = activeHeadId,
      activeTabOrder = activeTabHeadId === '2205297214041' ? '2' : activeTabHeadId === '2205297214042' ? '3' : '1',
      isExtraHead = activeTabHeadId === '2205297214041',
      specId = activeTabHeadId === '2205297214041' ? '2205507562999' : '2205507562919',
      specTotal = activeTabHeadId === '2205297214041' ? '4.0' : '10.0',
      includeThirdHead = false,
      extraTabOrderLabel = '2',
      extraTabTitle = 'Extra Works (Extra Item Heading)',
    } = {}) =>
      parseRichHtml(`
        <html><body>
          <ul id="pt-side-menu-full">
            <li><span>work</span><ul><li>
              <span>Composite Electrical Work[PWD/BLDG/EST/6936/2022_17_1_1]</span>
              <ul>
                <li><a onclick="call_basicestimation('tok','555666777')">DPR</a></li>
                <li><a class="active" onclick="callembook('225011599')">eMbook</a></li>
                <li><a onclick="callre('229211789')">Revised Estimates</a></li>
              </ul>
            </li></ul></li>
          </ul>
          <div id="pt-parent">
            <div id="pt-slide-left">
              <ul id="tabs" class="nav nav-tabs">
                <li><a class="nav-link small active" onclick="callembookAE('225011599')">e-MB ENTRY</a></li>
              </ul>
              <div id="t1" class="tab-pane active show">
                <div class="pt-left-est">
                  <div id="headOrder" class="pt-num">
                    <input type="hidden" id="current_head_Id" value="${activeHeadId}">
                    <input type="hidden" id="isextraHead" value="${isExtraHead ? 'true' : 'false'}">
                    <div class="pt-num-sidebar">
                      <a class="${activeTabHeadId === '2205297214040' ? 'active' : ''}" onclick="callembookByHead('225011599','1','2205297214040')">1</a>
                      <a class="${activeTabHeadId === '2205297214041' ? 'active' : ''}" title="${extraTabTitle}" onclick="callembookByHead('225011599','${extraTabOrderLabel}','2205297214041')">${extraTabOrderLabel}</a>
                      ${includeThirdHead ? `<a class="${activeTabHeadId === '2205297214042' ? 'active' : ''}" onclick="callembookByHead('225011599','3','2205297214042')">3</a>` : ''}
                    </div>
                  </div>
                </div>
                <table id="pt-specifications"><tbody>
                  <tr class="pt-sp-top specSelect head1"><td rowspan="3">1</td><td>1.1</td><td></td></tr>
                  <tr class="pt-sp-middle specSelect head1"><td colspan="2"><a onclick="callembookprevioustab('225011599','${specId}')"><p class="sp-content">Item</p></a></td></tr>
                  <tr class="specSelect head1"><td><b>Total</b></td><td><b id="spectotal${specId}">${specTotal}</b></td><td><b>m</b></td></tr>
                </tbody></table>
              </div>
            </div>
            <div id="pt-slide-right"><h3>** No Spec selected **</h3></div>
          </div>
        </body></html>
      `);

    // 15.A Empty rateBySpecId result for Heading 2 must NOT lock Heading 2 at ₹0.00 on subsequent normal syncNow
    {
      const docA = buildMultiHeadDoc({
        activeHeadId: '2205297214041',
        activeTabHeadId: '2205297214041',
        activeTabOrder: '2',
        isExtraHead: true,
        specId: '2205507562999',
        specTotal: '4.0',
      });
      let reChangeCallsH2 = 0;
      const postFormA = async (ep, params) => {
        if (ep === 'showReList.pro') {
          return `<table><tr><td>RE 1</td><td>Draft</td><td><a onclick="call_revisedEstimation('t','p','333003')">Edit</a></td></tr></table>`;
        }
        if (ep === 'revised_estimation.pro') return '<input id="estEditId" value="8801">';
        if (ep === 'change_re_heading.pro') {
          if (String(params.estHeadid) === '2205297214041') {
            reChangeCallsH2 += 1;
            if (reChangeCallsH2 === 1) {
              // Transient empty table on 1st attempt
              return '<table id="pt-specifications"></table>';
            }
            return `
              <table id="pt-specifications"><tbody>
                <tr class="pt-sp-top"><td class="text-center" onclick="re_to_be_executed('2205507562999')">1</td><td><span class="sp-version">EX.1</span></td></tr>
                <tr class="pt-sp-middle"><td colspan="3"><p class="sp-content">Extra Item</p></td></tr>
                <tr class="pt-sp-bottom"><td><span class="amount-single">10</span></td><td>@ 50.00</td><td></td></tr>
              </tbody></table>
            `;
          }
          return `
            <table id="pt-specifications"><tbody>
              <tr class="pt-sp-top"><td class="text-center" onclick="re_to_be_executed('2205507562919')">1</td><td><span class="sp-version">1.1</span></td></tr>
              <tr class="pt-sp-middle"><td colspan="3"><p class="sp-content">H1 Item</p></td></tr>
              <tr class="pt-sp-bottom"><td><span class="amount-single">10</span></td><td>@ 100.00</td><td></td></tr>
            </tbody></table>
          `;
        }
        if (ep === 'approvedEstimationView.pro') return '<table id="pt-specifications"></table>';
        if (ep === 'embookAE_pending_head.pro') {
          if (String(params.estHeadId) === '2205297214040') {
            return '<table id="pt-specifications"><tr class="specSelect"><td><b>Total</b></td><td><b id="spectotal2205507562919">10.0</b></td><td><b>m</b></td></tr></table>';
          }
          return '<table id="pt-specifications"></table>';
        }
        return '';
      };

      const sbA = createContentScriptVm({
        document: docA,
        confirm: () => true,
        p3h: { db: ctx.db, extractor: { ...extractor, postForm: postFormA }, reBatch },
        scripts: ['embook-re-tbe.js'],
      });
      await sbA.__P3H__.embookReTbe.syncNow();
      await sbA.__P3H__.embookReTbe.flushPendingTasks();
      // Subsequent normal switch/sync (force=false, NOT clicking ↻) must retry and recover ₹200.00
      await sbA.__P3H__.embookReTbe.syncNow();
      await sbA.__P3H__.embookReTbe.flushPendingTasks();
      assert.ok(reChangeCallsH2 >= 2, 'Expected second syncNow to retry empty Heading 2 rates without ↻');
      assert.match(docA.getElementById('p3h-emb-head-total').textContent, /Heading 2:\s*₹200\.00/);
      assert.equal(docA.getElementById('p3h-emb-rate-badge').textContent, 'RE Rate');
    }

    // 15.B Phase 2 cancels on heading switch & survives HTTP_500 on Extra Heading embookAE_pending_head.pro
    {
      // B1: HTTP_500 on Extra Heading tab 2 must NOT abort tab 3 in Phase 2
      const docB1 = buildMultiHeadDoc({
        activeHeadId: '2205297214040',
        activeTabHeadId: '2205297214040',
        activeTabOrder: '1',
        isExtraHead: false,
        specId: '2205507562919',
        specTotal: '10.0',
        includeThirdHead: true,
      });
      const postFormB1 = async (ep, params) => {
        if (ep === 'showReList.pro') {
          return `<table><tr><td>RE 1</td><td>Draft</td><td><a onclick="call_revisedEstimation('t','p','333003')">Edit</a></td></tr></table>`;
        }
        if (ep === 'revised_estimation.pro') return '<input id="estEditId" value="8801">';
        if (ep === 'change_re_heading.pro') {
          const hid = String(params.estHeadid);
          const sid = hid === '2205297214042' ? '2205507562988' : hid === '2205297214041' ? '2205507562999' : '2205507562919';
          return `
            <table id="pt-specifications"><tbody>
              <tr class="pt-sp-top"><td class="text-center" onclick="re_to_be_executed('${sid}')">1</td><td><span class="sp-version">1.1</span></td></tr>
              <tr class="pt-sp-middle"><td colspan="3"><p class="sp-content">Item</p></td></tr>
              <tr class="pt-sp-bottom"><td><span class="amount-single">10</span></td><td>@ 100.00</td><td></td></tr>
            </tbody></table>
          `;
        }
        if (ep === 'embookAE_pending_head.pro') {
          if (String(params.estHeadId) === '2205297214041') {
            const err = new Error('HTTP_500');
            err.statusCode = 500;
            throw err;
          }
          if (String(params.estHeadId) === '2205297214042') {
            return '<table id="pt-specifications"><tr class="specSelect"><td><b>Total</b></td><td><b id="spectotal2205507562988">5.0</b></td><td><b>m</b></td></tr></table>';
          }
          return '<table id="pt-specifications"></table>';
        }
        if (ep === 'approvedEstimationView.pro') return '<table id="pt-specifications"></table>';
        return '';
      };
      const sbB1 = createContentScriptVm({
        document: docB1,
        confirm: () => true,
        p3h: { db: ctx.db, extractor: { ...extractor, postForm: postFormB1 }, reBatch },
        scripts: ['embook-re-tbe.js'],
      });
      await sbB1.__P3H__.embookReTbe.syncNow();
      await sbB1.__P3H__.embookReTbe.flushPendingTasks();
      assert.match(
        docB1.getElementById('p3h-emb-grand-total').textContent,
        /Work Total \(3 heads\):\s*₹1,500\.00/,
        'Phase 2 must survive HTTP_500 on Extra Heading 2 and still value Heading 3'
      );

      // B2: Phase 2 cancels remaining tabs when user switches active heading mid-loop
      const docB2 = buildMultiHeadDoc({
        activeHeadId: '2205297214040',
        activeTabHeadId: '2205297214040',
        activeTabOrder: '1',
        isExtraHead: false,
        specId: '2205507562919',
        specTotal: '10.0',
        includeThirdHead: true,
      });
      let releaseTab2 = null;
      const tab2Entered = new Promise((res) => {
        releaseTab2 = { notify: res };
      });
      let unblockTab2 = null;
      let h2SyncStarted = false;
      const tab3CallsBeforeH2Sync = [];
      const tab2RateCallsAfterSwitch = [];
      let switchedToH2 = false;
      const postFormB2 = async (ep, params) => {
        if (ep === 'showReList.pro') {
          return `<table><tr><td>RE 1</td><td>Draft</td><td><a onclick="call_revisedEstimation('t','p','333003')">Edit</a></td></tr></table>`;
        }
        if (ep === 'revised_estimation.pro') return '<input id="estEditId" value="8801">';
        if (ep === 'change_re_heading.pro') {
          const hid = String(params.estHeadid);
          if (hid === '2205297214041') {
            h2SyncStarted = true;
            if (!h2SyncStarted && switchedToH2) tab2RateCallsAfterSwitch.push(params);
          }
          const sid = hid === '2205297214041' ? '2205507562999' : '2205507562919';
          return `
            <table id="pt-specifications"><tbody>
              <tr class="pt-sp-top"><td class="text-center" onclick="re_to_be_executed('${sid}')">1</td><td><span class="sp-version">1.1</span></td></tr>
              <tr class="pt-sp-middle"><td colspan="3"><p class="sp-content">Item</p></td></tr>
              <tr class="pt-sp-bottom"><td><span class="amount-single">10</span></td><td>@ 50.00</td><td></td></tr>
            </tbody></table>
          `;
        }
        if (ep === 'embookAE_pending_head.pro') {
          if (String(params.estHeadId) === '2205297214041') {
            if (releaseTab2 && releaseTab2.notify) {
              releaseTab2.notify();
              releaseTab2.notify = null;
              await new Promise((r) => {
                unblockTab2 = r;
              });
            }
            return '<table id="pt-specifications"><tr class="specSelect"><td><b>Total</b></td><td><b id="spectotal2205507562999">4.0</b></td><td><b>m</b></td></tr></table>';
          }
          if (String(params.estHeadId) === '2205297214042') {
            if (!h2SyncStarted) tab3CallsBeforeH2Sync.push(params);
            return '<table id="pt-specifications"><tr class="specSelect"><td><b>Total</b></td><td><b id="spectotal2205507562988">5.0</b></td><td><b>m</b></td></tr></table>';
          }
          return '<table id="pt-specifications"></table>';
        }
        if (ep === 'approvedEstimationView.pro') return '<table id="pt-specifications"></table>';
        return '';
      };
      const sbB2 = createContentScriptVm({
        document: docB2,
        confirm: () => true,
        p3h: { db: ctx.db, extractor: { ...extractor, postForm: postFormB2 }, reBatch },
        scripts: ['embook-re-tbe.js'],
      });
      const initialSync = sbB2.__P3H__.embookReTbe.syncNow();
      await tab2Entered;
      // Switch active DOM to Heading 2 while Phase 2 was processing tab 2
      switchedToH2 = true;
      docB2.getElementById('current_head_Id').value = '2205297214041';
      docB2.getElementById('isextraHead').value = 'true';
      const sidebarLinks = docB2.querySelectorAll('.pt-num-sidebar a');
      sidebarLinks[0].className = '';
      sidebarLinks[1].className = 'active';
      docB2.querySelector('#pt-specifications tbody').innerHTML = `
        <tr class="pt-sp-top specSelect head1"><td rowspan="3">1</td><td>EX.1</td><td></td></tr>
        <tr class="pt-sp-middle specSelect head1"><td colspan="2"><a onclick="callembookprevioustab('225011599','2205507562999')"><p class="sp-content">Extra</p></a></td></tr>
        <tr class="specSelect head1"><td><b>Total</b></td><td><b id="spectotal2205507562999">4.0</b></td><td><b>m</b></td></tr>
      `;
      const switchSync = sbB2.__P3H__.embookReTbe.syncNow();
      unblockTab2();
      await Promise.all([initialSync, switchSync]);
      await sbB2.__P3H__.embookReTbe.flushPendingTasks();
      assert.equal(
        tab3CallsBeforeH2Sync.length,
        0,
        'Old Phase 2 loop from Heading 1 must cancel when user switches to Heading 2'
      );
    }

    // 15.C Transitional #current_head_Id mismatch, pending "Heading 2: ...", and syncSeq bump resilience
    {
      // Case C1: Transitional DOM (#current_head_Id still H1 while a.active flipped to H2)
      const docC = buildMultiHeadDoc({
        activeHeadId: '2205297214040', // still H1
        activeTabHeadId: '2205297214041', // flipped to H2
        activeTabOrder: '2',
        isExtraHead: true,
        specId: '2205507562919', // H1 spec row still in DOM!
        specTotal: '10.0',
      });
      let notifyRateFetch = null;
      const rateFetchStarted = new Promise((r) => {
        notifyRateFetch = r;
      });
      let unblockRateFetch = null;
      const postFormC = async (ep, params) => {
        if (ep === 'showReList.pro') {
          return `<table><tr><td>RE 1</td><td>Draft</td><td><a onclick="call_revisedEstimation('t','p','333003')">Edit</a></td></tr></table>`;
        }
        if (ep === 'revised_estimation.pro') return '<input id="estEditId" value="8801">';
        if (ep === 'change_re_heading.pro') {
          if (String(params.estHeadid) === '2205297214041') {
            if (notifyRateFetch) {
              notifyRateFetch();
              notifyRateFetch = null;
              await new Promise((r) => {
                unblockRateFetch = r;
              });
            }
            return `
              <table id="pt-specifications"><tbody>
                <tr class="pt-sp-top"><td class="text-center" onclick="re_to_be_executed('2205507562999')">1</td><td><span class="sp-version">EX.1</span></td></tr>
                <tr class="pt-sp-middle"><td colspan="3"><p class="sp-content">Extra</p></td></tr>
                <tr class="pt-sp-bottom"><td><span class="amount-single">10</span></td><td>@ 50.00</td><td></td></tr>
              </tbody></table>
            `;
          }
          return `
            <table id="pt-specifications"><tbody>
              <tr class="pt-sp-top"><td class="text-center" onclick="re_to_be_executed('2205507562919')">1</td><td><span class="sp-version">1.1</span></td></tr>
              <tr class="pt-sp-middle"><td colspan="3"><p class="sp-content">H1</p></td></tr>
              <tr class="pt-sp-bottom"><td><span class="amount-single">10</span></td><td>@ 100.00</td><td></td></tr>
            </tbody></table>
          `;
        }
        if (ep === 'approvedEstimationView.pro') return '<table id="pt-specifications"></table>';
        if (ep === 'embookAE_pending_head.pro') return '<table id="pt-specifications"></table>';
        return '';
      };
      const sbC = createContentScriptVm({
        document: docC,
        confirm: () => true,
        p3h: { db: ctx.db, extractor: { ...extractor, postForm: postFormC }, reBatch },
        scripts: ['embook-re-tbe.js'],
      });
      await sbC.__P3H__.embookReTbe.syncNow();
      await sbC.__P3H__.embookReTbe.flushPendingTasks();

      // Now DOM finishes swapping to Heading 2
      docC.getElementById('current_head_Id').value = '2205297214041';
      docC.querySelector('#pt-specifications tbody').innerHTML = `
        <tr class="pt-sp-top specSelect head1"><td rowspan="3">1</td><td>EX.1</td><td></td></tr>
        <tr class="pt-sp-middle specSelect head1"><td colspan="2"><a onclick="callembookprevioustab('225011599','2205507562999')"><p class="sp-content">Extra</p></a></td></tr>
        <tr class="specSelect head1"><td><b>Total</b></td><td><b id="spectotal2205507562999">4.0</b></td><td><b>m</b></td></tr>
      `;
      const h2Sync = sbC.__P3H__.embookReTbe.syncNow();
      await rateFetchStarted;
      // While rates for Heading 2 are still loading, must display "Heading 2: ...", NOT "Heading 2: ₹0.00"
      assert.match(
        docC.getElementById('p3h-emb-head-total').textContent,
        /Heading 2:\s*\.\.\./,
        'Should display pending ellipsis instead of ₹0.00 while Heading 2 rates load'
      );
      // Bump syncSeq via an overlapping syncNow while rate fetch is in-flight
      const overlappingSync = sbC.__P3H__.embookReTbe.syncNow();
      unblockRateFetch();
      await Promise.all([h2Sync, overlappingSync]);
      await sbC.__P3H__.embookReTbe.flushPendingTasks();
      // Must NOT include H1's 10*100 in H2 (only 4*50 = 200) and must refresh despite syncSeq bump
      assert.match(docC.getElementById('p3h-emb-head-total').textContent, /Heading 2:\s*₹200\.00/);
    }

    // 15.D Request reduction: single approvedEstimationView.pro prime per work, skip deviation & DPR on Extra Heading
    {
      const docD = buildMultiHeadDoc({
        activeHeadId: '2205297214040',
        activeTabHeadId: '2205297214040',
        activeTabOrder: '1',
        isExtraHead: false,
        specId: '2205507562919',
        specTotal: '10.0',
      });
      const callsD = [];
      const postFormD = async (ep, params) => {
        callsD.push({ ep, params: { ...(params || {}) } });
        if (ep === 'showReList.pro') {
          return `
            <table>
              <tr><td>RE 1</td><td>Approved</td><td><a onclick="call_revisedEstimation_view('t','p','444004')">View</a></td></tr>
              <tr><td>RE 2</td><td>Draft</td><td><a onclick="call_revisedEstimation('t','p','333003')">Edit</a></td></tr>
            </table>
          `;
        }
        if (ep === 'revised_estimation.pro') return '<input id="estEditId" value="8801">';
        if (ep === 'change_re_heading.pro') {
          const hid = String(params.estHeadid);
          if (hid === '2205297214041') {
            return `
              <table id="pt-specifications"><tbody>
                <tr class="pt-sp-top"><td class="text-center" onclick="re_to_be_executed('2205507562999')">1</td><td><span class="sp-version">EX.1</span></td></tr>
                <tr class="pt-sp-middle"><td colspan="3"><p class="sp-content">Extra</p></td></tr>
                <tr class="pt-sp-bottom"><td><span class="amount-single">10</span></td><td>@ 50.00</td><td></td></tr>
              </tbody></table>
            `;
          }
          return `
            <table id="pt-specifications"><tbody>
              <tr class="pt-sp-top"><td class="text-center" onclick="re_to_be_executed('2205507562919')">1</td><td><span class="sp-version">1.1</span></td></tr>
              <tr class="pt-sp-middle"><td colspan="3"><p class="sp-content">H1</p></td></tr>
              <tr class="pt-sp-bottom"><td><span class="amount-single">10</span></td><td>@ 100.00</td><td></td></tr>
            </tbody></table>
          `;
        }
        if (ep === 'approvedEstimationView.pro') {
          return `
            <div class="pt-number-scroll"><a onclick="showApprovedHead('1','2205297214040')"><b class="num">1</b><span class="text">Head 1</span></a></div>
            <table id="pt-specifications">
              <tr class="pt-sp-top" onclick="showApprovedMeasurementHeadingList('2205507562919')"><td rowspan="3">1</td><td colspan="2">1.1</td><td></td></tr>
              <tr class="pt-sp-middle"><td colspan="3">H1</td></tr>
              <tr class="pt-sp-bottom"><td><span>10</span> <span>m</span></td><td><span>@ 100</span></td><td>₹1000</td></tr>
            </table>
          `;
        }
        if (ep === 'embookAE_pending_head.pro') {
          if (String(params.estHeadId) === '2205297214041') {
            return '<table id="pt-specifications"><tr class="specSelect"><td><b>Total</b></td><td><b id="spectotal2205507562999">4.0</b></td><td><b>m</b></td></tr></table>';
          }
          return '<table id="pt-specifications"></table>';
        }
        return '';
      };
      const sbD = createContentScriptVm({
        document: docD,
        confirm: () => true,
        p3h: { db: ctx.db, extractor: { ...extractor, postForm: postFormD }, reBatch },
        scripts: ['embook-re-tbe.js'],
      });
      await sbD.__P3H__.embookReTbe.syncNow();
      await sbD.__P3H__.embookReTbe.flushPendingTasks();
      const callsAfterH1Count = callsD.length;

      // Switch to Extra Heading 2
      docD.getElementById('current_head_Id').value = '2205297214041';
      docD.getElementById('isextraHead').value = 'true';
      const linksD = docD.querySelectorAll('.pt-num-sidebar a');
      linksD[0].className = '';
      linksD[1].className = 'active';
      docD.querySelector('#pt-specifications tbody').innerHTML = `
        <tr class="pt-sp-top specSelect head1"><td rowspan="3">1</td><td>EX.1</td><td></td></tr>
        <tr class="pt-sp-middle specSelect head1"><td colspan="2"><a onclick="callembookprevioustab('225011599','2205507562999')"><p class="sp-content">Extra</p></a></td></tr>
        <tr class="specSelect head1"><td><b>Total</b></td><td><b id="spectotal2205507562999">4.0</b></td><td><b>m</b></td></tr>
      `;
      await sbD.__P3H__.embookReTbe.syncNow();
      await sbD.__P3H__.embookReTbe.flushPendingTasks();

      const appRePrimeCalls = callsD.filter(
        (c) => c.ep === 'approvedEstimationView.pro' && String(c.params.estId) === '444004'
      );
      assert.equal(
        appRePrimeCalls.length,
        1,
        'approvedEstimationView.pro for Approved RE must only be fetched once per work'
      );
      const devCalls = callsD.filter((c) => c.ep === 're_deviation_statement.pro');
      assert.equal(devCalls.length, 0, 'Extra Heading must skip re_deviation_statement.pro');
      const dprCallsDuringH2AndPhase2 = callsD
        .slice(callsAfterH1Count)
        .filter(
          (c) =>
            (c.ep === 'approvedEstimationView.pro' || c.ep === 'showApprovedHeadSpecs.pro') &&
            String(c.params.estId) === '555666777'
        );
      assert.equal(
        dprCallsDuringH2AndPhase2.length,
        0,
        'Extra Heading 2 must skip DPR lookups completely'
      );
      const allDprCalls = callsD.filter(
        (c) =>
          (c.ep === 'approvedEstimationView.pro' || c.ep === 'showApprovedHeadSpecs.pro') &&
          String(c.params.estId) === '555666777'
      );
      assert.ok(
        allDprCalls.length <= 1,
        'Phase 2 must skip DPR lookups when Editable RE covers measured items and H2 is Extra'
      );
    }
  }

  // 16. Catalog Performance, Timeout/No-Retry, Shared DSR Cache, OD SWR, Pagination & Abort Regressions
  {
    const makeDsrTripletHtml = (rows, { curheadid = '77001', bookcode = '2', subheadno = '90' } = {}) => {
      const trs = rows
        .map((r) => {
          const cb = r.added
            ? ''
            : `<input type="checkbox" class="a pt-checkbox estCheck" name="specid[]" value="${r.specid || r.code}">`;
          return `
            <tr class="pt-sp-top">
              <td rowspan="3"><div class="pt-wv text-center">${cb}</div></td>
              <td colspan="2"><span class="sp-version">${r.code}</span></td>
              <td></td>
            </tr>
            <tr class="pt-sp-middle"><td colspan="3"><p class="sp-content">${r.desc}</p></td></tr>
            <tr class="pt-sp-bottom text-end"><td colspan="2"></td><td><span>@ ${r.rate}</span><span>/${r.unit}</span></td></tr>
          `;
        })
        .join('');
      return `
        <form id="specform"><input type="hidden" id="currentheadid" value="${curheadid}">
          <table id="pt-specifications1"><tbody>${trs}</tbody></table>
        </form>
        <a onclick="save_revised_estimation_spec('${curheadid}','${bookcode}','${subheadno}')">Add Spec</a>
      `;
    };

    const makeOdTripletHtml = (rows) => {
      const trs = rows
        .map((r) => {
          const cb = r.added
            ? ''
            : `<input type="checkbox" class="a pt-checkbox estCheck" name="checkbox" value="${r.code}">`;
          return `
            <tr class="pt-sp-top">
              <td rowspan="3"><div class="pt-wv text-center">${cb}</div></td>
              <td colspan="2"><span class="sp-version">${r.code}</span></td>
              <td></td>
            </tr>
            <tr class="pt-sp-middle"><td colspan="3"><p class="sp-content">${r.desc}</p></td></tr>
            <tr class="pt-sp-bottom text-end"><td colspan="2"></td><td><span>@ ${r.rate}</span><span>/${r.unit}</span></td></tr>
          `;
        })
        .join('');
      return `
        <form id="extra_item_od"><table id="pt-specifications1"><tbody>${trs}</tbody></table></form>
      `;
    };

    // 16.A extractor.postForm timeoutMs + retries: 0 vs default retry on 503
    {
      let fetchCalls = 0;
      const sbTimeout = createContentScriptVm({
        document: parseRichHtml('<html><body></body></html>'),
        scripts: ['shared.js', 'extractor.js'],
        globals: {
          AbortController,
          URLSearchParams,
          GTOKEN: 'T_TIMEOUT',
          location: { href: 'https://price3.kerala.gov.in/price3_pwd/index.pro', origin: 'https://price3.kerala.gov.in' },
          fetch: (_url, init) => {
            fetchCalls++;
            return new Promise((_resolve, reject) => {
              init.signal.addEventListener('abort', () => {
                const e = new Error('The operation was aborted');
                e.name = 'AbortError';
                reject(e);
              });
            });
          },
        },
      });
      const extTimeout = sbTimeout.__P3H__.extractor;
      let caughtErr = null;
      try {
        await extTimeout.postForm(
          'extra_item_spec_details.pro',
          { bookcode: '2', chaptercode: '90' },
          true,
          undefined,
          { timeoutMs: 25, retries: 0 }
        );
      } catch (err) {
        caughtErr = err;
      }
      assert.ok(caughtErr, 'Expected postForm with timeoutMs=25 to reject');
      assert.equal(caughtErr.message, 'TIMEOUT');
      assert.equal(caughtErr.timeoutMs, 25);
      assert.equal(fetchCalls, 1, 'retries: 0 must fire only 1 fetch call on timeout');

      let retryCalls = 0;
      const sbRetry = createContentScriptVm({
        document: parseRichHtml('<html><body></body></html>'),
        scripts: ['shared.js', 'extractor.js'],
        globals: {
          AbortController,
          URLSearchParams,
          GTOKEN: 'T_RETRY',
          location: { href: 'https://price3.kerala.gov.in/price3_pwd/index.pro', origin: 'https://price3.kerala.gov.in' },
          fetch: async () => {
            retryCalls++;
            if (retryCalls === 1) {
              return { ok: false, status: 503, text: async () => 'Service Unavailable' };
            }
            return { ok: true, status: 200, text: async () => '<div>OK</div>' };
          },
        },
      });
      const retryRes = await sbRetry.__P3H__.extractor.postForm(
        'extra_item_spec_details.pro',
        { bookcode: '2', chaptercode: '1' },
        true
      );
      assert.equal(retryRes, '<div>OK</div>');
      assert.equal(retryCalls, 2, 'Default postForm without opts must still retry once on 503');
    }

    // 16.B parseHeadingExistingSpecCodes extracts spec codes from change_re_heading.pro HTML
    {
      const sbParse = createContentScriptVm({
        document: parseRichHtml(buildEmbookPageHtml({ headId: '77001', headOrder: '2' })),
        scripts: ['embook-re-tbe.js', 'embook-extra-items.js'],
      });
      const codes = sbParse.__P3H__.embookExtraItems.parseHeadingExistingSpecCodes(`
        <table id="pt-specifications"><tbody>
          <tr class="pt-sp-top"><td>1</td><td><span class="sp-version">90.10.1</span></td></tr>
          <tr class="pt-sp-top"><td>2</td><td><span class="sp-version">OD_29_217147/2026-2027</span></td></tr>
        </tbody></table>
      `);
      assert.deepEqual(Array.from(codes), ['90.10.1', 'OD_29_217147/2026-2027']);
    }

    const createCatalogMockDb = () => {
      const store = new Map();
      return {
        store,
        getCatalogCache: async (k) => store.get(String(k)) || null,
        putCatalogCache: async (entry) => {
          store.set(String(entry.cacheKey), JSON.parse(JSON.stringify(entry)));
          return { ok: true, cacheKey: entry.cacheKey, evictedKeys: [] };
        },
        deleteCatalogCache: async (k) => {
          store.delete(String(k));
          return { ok: true };
        },
        clearCatalogCache: async (prefix) => {
          if (!prefix) store.clear();
          else {
            for (const k of Array.from(store.keys())) {
              if (k.startsWith(prefix)) store.delete(k);
            }
          }
          return { ok: true };
        },
      };
    };

    const flush = async (n = 8) => {
      for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 15));
    };

    // 16.C Cross-work shared DSR cache + per-heading Added isolation + chapter independence
    {
      const sharedDb = createCatalogMockDb();
      const workACalls = [];
      const docA = parseRichHtml(buildEmbookPageHtml({ activityId: '1001', headId: '77001', headOrder: 'E1', reEstMainId: '2001' }));
      const sbA = createContentScriptVm({
        document: docA,
        p3h: {
          db: sharedDb,
          extractor: {
            ...extractor,
            syncBridgeCall: () => ({ ok: true }),
            postForm: async (ep, params, _isAjax, _sig, opts) => {
              workACalls.push({ ep, params, opts });
              if (ep === 'revised_estimation.pro') {
                return `
                  <input id="estEditId" value="8801">
                  <div class="pt-left-est"><div class="pt-number-scroll">
                    <a onclick="re_change_heading('77001')"><span class="num">E1</span><span class="text">E1. Extra Works (Extra Item Heading)</span></a>
                  </div></div>
                `;
              }
              if (ep === 'change_re_heading.pro') {
                return `
                  <table id="pt-specifications"><tbody>
                    <tr class="pt-sp-top"><td>1</td><td><span class="sp-version">90.10.1</span></td></tr>
                  </tbody></table>
                `;
              }
              if (ep === 'embookAE_pending_head.pro') return '<table id="pt-specifications"></table>';
              if (ep === 'call_extra_item.pro') {
                return `
                  <a onclick="call_re_estspecchapter('2','90','','77001')">Ch 90</a>
                  <a onclick="call_re_estspecchapter('2','1','','77001')">Ch 1</a>
                `;
              }
              if (ep === 'extra_item_spec_details.pro') {
                if (String(params.chaptercode) === '90') {
                  return makeDsrTripletHtml(
                    [
                      { specid: '90.10.1', code: '90.10.1', desc: 'Item 90.10.1', unit: 'each', rate: '100.00', added: true },
                      { specid: '90.10.2', code: '90.10.2', desc: 'Item 90.10.2', unit: 'each', rate: '200.00', added: false },
                    ],
                    { curheadid: '77001', bookcode: '2', subheadno: '90' }
                  );
                }
                return makeDsrTripletHtml(
                  [{ specid: '1.1.1', code: '1.1.1', desc: 'Ch1 Item', unit: 'cum', rate: '300.00', added: false }],
                  { curheadid: '77001', bookcode: '2', subheadno: '1' }
                );
              }
              if (ep === 'save_revised_estimation_spec.pro') {
                return JSON.stringify({ busstatus: 'T', message: 'Saved' });
              }
              return '';
            },
          },
          reBatch,
        },
        scripts: ['embook-re-tbe.js', 'embook-extra-items.js'],
      });
      const modA = sbA.__P3H__.embookExtraItems;
      const modalA = modA.openExtraItemsModal({
        doc: docA,
        ctx: { activityId: '1001', estHeadId: '77001', headOrder: 'E1', reEstMainId: '2001' },
        reInfo: { ok: true, reEstId: '3001', reLabel: 'RE 1' },
      });
      await modalA;
      await flush();

      docA.querySelector('[data-p3h-chapter="2|90"]').click();
      await flush();
      const dsrCallA = workACalls.filter((c) => c.ep === 'extra_item_spec_details.pro' && String(c.params.chaptercode) === '90');
      assert.equal(dsrCallA.length, 1);
      assert.equal(dsrCallA[0].opts.retries, 0);
      assert.ok(dsrCallA[0].opts.timeoutMs >= 60000);
      const rowsA = Array.from(docA.querySelectorAll('#p3h-emb-dsr-table-wrap tbody tr'));
      assert.equal(rowsA.length, 1, 'Work A H1 must hide already-added 90.10.1');
      assert.equal(rowsA[0].querySelector('.p3h-emb-col-code').textContent.trim(), '90.10.2');
      assert.equal(sharedDb.store.get('dsr:2|90').items.length, 2, 'Shared cache must store allItems (2 items)');

      // Chapter 2|1 caches independently under dsr:2|1
      docA.querySelector('[data-p3h-chapter="2|1"]').click();
      await flush();
      assert.equal(sharedDb.store.get('dsr:2|1').items.length, 1);
      assert.equal(sharedDb.store.get('dsr:2|90').items.length, 2);

      // Re-select 2|90 (cache hit), save 90.10.2 via cart -> hides 90.10.2 in H1 while keeping shared cache intact
      docA.querySelector('[data-p3h-chapter="2|90"]').click();
      await flush();
      const cb902 = docA.querySelector('[data-p3h-dsr-id="90.10.2"]');
      cb902.checked = true;
      cb902.dispatchEvent({ type: 'change', target: cb902, bubbles: true });
      docA.getElementById('p3h-emb-cart-save').click();
      await flush();
      assert.equal(docA.querySelectorAll('#p3h-emb-dsr-table-wrap tbody tr').length, 0);
      assert.equal(sharedDb.store.get('dsr:2|90').items.length, 2);

      // Force refresh via #p3h-emb-dsr-refresh triggers a live fetch
      docA.getElementById('p3h-emb-dsr-refresh').click();
      await flush();
      assert.equal(
        workACalls.filter((c) => c.ep === 'extra_item_spec_details.pro' && String(c.params.chaptercode) === '90').length,
        2
      );
      modalA.close();

      // Work B / Heading H2 (fresh VM, empty memory cache, reads sharedDb, H2 does NOT have 90.10.1)
      const workBCalls = [];
      const docB = parseRichHtml(buildEmbookPageHtml({ activityId: '1002', headId: '88002', headOrder: 'E1', reEstMainId: '2002' }));
      const sbB = createContentScriptVm({
        document: docB,
        p3h: {
          db: sharedDb,
          extractor: {
            ...extractor,
            syncBridgeCall: () => ({ ok: true }),
            postForm: async (ep, params) => {
              workBCalls.push({ ep, params });
              if (ep === 'revised_estimation.pro') {
                return `
                  <input id="estEditId" value="8802">
                  <div class="pt-left-est"><div class="pt-number-scroll">
                    <a onclick="re_change_heading('88002')"><span class="num">E1</span><span class="text">E1. Extra Works B (Extra Item Heading)</span></a>
                  </div></div>
                `;
              }
              if (ep === 'change_re_heading.pro') return '<table id="pt-specifications"></table>';
              if (ep === 'embookAE_pending_head.pro') return '<table id="pt-specifications"></table>';
              if (ep === 'call_extra_item.pro') return `<a onclick="call_re_estspecchapter('2','90','','88002')">Ch 90</a>`;
              return '';
            },
          },
          reBatch,
        },
        scripts: ['embook-re-tbe.js', 'embook-extra-items.js'],
      });
      const modalB = sbB.__P3H__.embookExtraItems.openExtraItemsModal({
        doc: docB,
        ctx: { activityId: '1002', estHeadId: '88002', headOrder: 'E1', reEstMainId: '2002' },
        reInfo: { ok: true, reEstId: '3002', reLabel: 'RE 1' },
      });
      await modalB;
      await flush();

      docB.querySelector('[data-p3h-chapter="2|90"]').click();
      await flush();
      assert.equal(
        workBCalls.filter((c) => c.ep === 'extra_item_spec_details.pro').length,
        0,
        'Work B must reuse shared dsr:2|90 cache with 0 network fetches'
      );
      const rowsB = Array.from(docB.querySelectorAll('#p3h-emb-dsr-table-wrap tbody tr'));
      assert.equal(rowsB.length, 2, 'Work B H2 must see both 90.10.1 and 90.10.2');
      assert.equal(rowsB[0].querySelector('.p3h-emb-col-code').textContent.trim(), '90.10.1');
      modalB.close();
    }

    // 16.D Observed Data SWR (od:all) + state preservation + error fallback
    {
      const swrDb = createCatalogMockDb();
      swrDb.store.set('od:all', {
        cacheKey: 'od:all',
        kind: 'od',
        fetchedAt: Date.now() - 20 * 60 * 1000, // 20m ago (>10m, <3d)
        items: [
          { code: 'OD_OLD_1', ver: 'OD_OLD_1', desc: 'Old LED 1', unit: 'each', rate: 100, rateText: '@ 100/each' },
          { code: 'OD_OLD_2', ver: 'OD_OLD_2', desc: 'Old LED 2', unit: 'each', rate: 200, rateText: '@ 200/each' },
        ],
      });
      let resolveOdLive = null;
      let odFetchCount = 0;
      const docSwr = parseRichHtml(buildEmbookPageHtml({ headId: '77001', headOrder: 'E1' }));
      const sbSwr = createContentScriptVm({
        document: docSwr,
        p3h: {
          db: swrDb,
          extractor: {
            ...extractor,
            syncBridgeCall: () => ({ ok: true }),
            postForm: async (ep) => {
              if (ep === 'revised_estimation.pro') {
                return `
                  <input id="estEditId" value="8801">
                  <div class="pt-left-est"><div class="pt-number-scroll">
                    <a onclick="re_change_heading('77001')"><span class="num">E1</span><span class="text">E1. Extra Works (Extra Item Heading)</span></a>
                  </div></div>
                `;
              }
              if (ep === 'change_re_heading.pro') return '<table id="pt-specifications"></table>';
              if (ep === 'embookAE_pending_head.pro') return '<table id="pt-specifications"></table>';
              if (ep === 'call_extra_item.pro') return `<a onclick="call_re_estspecchapter('2','90','','77001')">Ch 90</a>`;
              if (ep === 'revised_estimation_extra_item_ODdetails.pro') {
                odFetchCount++;
                return new Promise((resolve) => {
                  resolveOdLive = resolve;
                });
              }
              return '';
            },
          },
          reBatch,
        },
        scripts: ['embook-re-tbe.js', 'embook-extra-items.js'],
      });
      const modalSwr = sbSwr.__P3H__.embookExtraItems.openExtraItemsModal({
        doc: docSwr,
        ctx: { activityId: '1001', estHeadId: '77001', headOrder: 'E1', reEstMainId: '2001' },
        reInfo: { ok: true, reEstId: '3001', reLabel: 'RE 1' },
      });
      await modalSwr;
      await flush();

      docSwr.querySelector('[data-p3h-subtab="od"]').click();
      await flush(4);
      assert.equal(odFetchCount, 1);
      assert.equal(docSwr.querySelectorAll('#p3h-emb-od-table-wrap tbody tr').length, 2, 'Cached 2 OD items must render immediately');
      assert.ok(docSwr.querySelector('.p3h-emb-badge-updating'), 'Expected Updating... badge during SWR');

      // Select OD_OLD_1 and type search query while background live fetch is in flight
      const odCb1 = docSwr.querySelector('[data-p3h-od-code="OD_OLD_1"]');
      odCb1.checked = true;
      odCb1.dispatchEvent({ type: 'change', target: odCb1, bubbles: true });
      const odSearchInp = docSwr.getElementById('p3h-emb-od-search');
      odSearchInp.value = 'OD_';
      odSearchInp.dispatchEvent({ type: 'input', target: odSearchInp, bubbles: true });
      await new Promise((r) => setTimeout(r, 150));

      resolveOdLive(
        makeOdTripletHtml([
          { code: 'OD_OLD_1', desc: 'Old LED 1', unit: 'each', rate: '100.00' },
          { code: 'OD_OLD_2', desc: 'Old LED 2', unit: 'each', rate: '200.00' },
          { code: 'OD_NEW_1', desc: 'New LED 3', unit: 'each', rate: '300.00' },
        ])
      );
      await flush();

      const odRowsAfter = Array.from(docSwr.querySelectorAll('#p3h-emb-od-table-wrap tbody tr'));
      assert.equal(odRowsAfter.length, 3, 'All 3 OD items must render after SWR completes');
      assert.ok(docSwr.querySelector('.p3h-emb-badge-new'), 'OD_NEW_1 must have .p3h-emb-badge-new');
      assert.equal(docSwr.getElementById('p3h-emb-od-search').value, 'OD_', 'odSearch must be preserved');
      assert.equal(docSwr.querySelector('[data-p3h-od-code="OD_OLD_1"]').hasAttribute('checked'), true, 'Cart selection must be preserved');
      modalSwr.close();

      // Fallback when background live OD fetch rejects
      swrDb.store.set('od:all', {
        cacheKey: 'od:all',
        kind: 'od',
        fetchedAt: Date.now() - 20 * 60 * 1000,
        items: [
          { code: 'OD_OLD_1', ver: 'OD_OLD_1', desc: 'Old LED 1', unit: 'each', rate: 100, rateText: '@ 100/each' },
          { code: 'OD_OLD_2', ver: 'OD_OLD_2', desc: 'Old LED 2', unit: 'each', rate: 200, rateText: '@ 200/each' },
        ],
      });
      const docSwrErr = parseRichHtml(buildEmbookPageHtml({ headId: '77001', headOrder: 'E1' }));
      const sbSwrErr = createContentScriptVm({
        document: docSwrErr,
        p3h: {
          db: swrDb,
          extractor: {
            ...extractor,
            syncBridgeCall: () => ({ ok: true }),
            postForm: async (ep) => {
              if (ep === 'revised_estimation.pro') {
                return `
                  <input id="estEditId" value="8801">
                  <div class="pt-left-est"><div class="pt-number-scroll">
                    <a onclick="re_change_heading('77001')"><span class="num">E1</span><span class="text">E1. Extra Works (Extra Item Heading)</span></a>
                  </div></div>
                `;
              }
              if (ep === 'change_re_heading.pro') return '<table id="pt-specifications"></table>';
              if (ep === 'embookAE_pending_head.pro') return '<table id="pt-specifications"></table>';
              if (ep === 'call_extra_item.pro') return `<a onclick="call_re_estspecchapter('2','90','','77001')">Ch 90</a>`;
              if (ep === 'revised_estimation_extra_item_ODdetails.pro') {
                const e = new Error('TIMEOUT');
                e.timeoutMs = 90000;
                throw e;
              }
              return '';
            },
          },
          reBatch,
        },
        scripts: ['embook-re-tbe.js', 'embook-extra-items.js'],
      });
      const modalSwrErr = sbSwrErr.__P3H__.embookExtraItems.openExtraItemsModal({
        doc: docSwrErr,
        ctx: { activityId: '1001', estHeadId: '77001', headOrder: 'E1', reEstMainId: '2001' },
        reInfo: { ok: true, reEstId: '3001', reLabel: 'RE 1' },
      });
      await modalSwrErr;
      await flush();
      docSwrErr.querySelector('[data-p3h-subtab="od"]').click();
      await flush();
      assert.equal(docSwrErr.querySelectorAll('#p3h-emb-od-table-wrap tbody tr').length, 2, 'Cached OD items remain on SWR error');
      const warnBanner = docSwrErr.querySelector('.p3h-emb-extra-banner-warn');
      assert.ok(warnBanner, 'Non-destructive warn banner must appear on SWR error');
      assert.match(warnBanner.textContent, /showing cached list/i);
      modalSwrErr.close();
    }

    // 16.E Windowed DSR pagination (50 rows) & debounced search across all 120 items
    {
      const rows120 = Array.from({ length: 120 }, (_, i) => ({
        specid: `90.${i + 1}`,
        code: `90.${i + 1}`,
        desc: `Spec description ${i + 1}`,
        unit: 'each',
        rate: String(100 + i),
      }));
      const html120 = makeDsrTripletHtml(rows120, { curheadid: '77001', bookcode: '2', subheadno: '90' });
      const docPag = parseRichHtml(buildEmbookPageHtml({ headId: '77001', headOrder: 'E1' }));
      const sbPag = createContentScriptVm({
        document: docPag,
        p3h: {
          db: createCatalogMockDb(),
          extractor: {
            ...extractor,
            syncBridgeCall: () => ({ ok: true }),
            postForm: async (ep) => {
              if (ep === 'revised_estimation.pro') {
                return `
                  <input id="estEditId" value="8801">
                  <div class="pt-left-est"><div class="pt-number-scroll">
                    <a onclick="re_change_heading('77001')"><span class="num">E1</span><span class="text">E1. Extra Works (Extra Item Heading)</span></a>
                  </div></div>
                `;
              }
              if (ep === 'change_re_heading.pro') return '<table id="pt-specifications"></table>';
              if (ep === 'embookAE_pending_head.pro') return '<table id="pt-specifications"></table>';
              if (ep === 'call_extra_item.pro') return `<a onclick="call_re_estspecchapter('2','90','','77001')">Ch 90</a>`;
              if (ep === 'extra_item_spec_details.pro') return html120;
              return '';
            },
          },
          reBatch,
        },
        scripts: ['embook-re-tbe.js', 'embook-extra-items.js'],
      });
      const modalPag = sbPag.__P3H__.embookExtraItems.openExtraItemsModal({
        doc: docPag,
        ctx: { activityId: '1001', estHeadId: '77001', headOrder: 'E1', reEstMainId: '2001' },
        reInfo: { ok: true, reEstId: '3001', reLabel: 'RE 1' },
      });
      await modalPag;
      await flush();

      docPag.querySelector('[data-p3h-chapter="2|90"]').click();
      await flush();
      assert.equal(docPag.querySelectorAll('#p3h-emb-dsr-table-wrap tbody tr').length, 50, 'Initial DSR render capped at 50 rows');
      assert.ok(docPag.getElementById('p3h-emb-dsr-show-more'));

      docPag.getElementById('p3h-emb-dsr-show-more').click();
      assert.equal(docPag.querySelectorAll('#p3h-emb-dsr-table-wrap tbody tr').length, 100, 'Show more increases rendered rows to 100');

      const dsrSearch = docPag.getElementById('p3h-emb-dsr-search');
      dsrSearch.value = '90.115';
      dsrSearch.dispatchEvent({ type: 'input', target: dsrSearch, bubbles: true });
      await new Promise((r) => setTimeout(r, 150));
      const matchedRows = Array.from(docPag.querySelectorAll('#p3h-emb-dsr-table-wrap tbody tr'));
      assert.equal(matchedRows.length, 1, 'Search must match across all 120 items');
      assert.equal(matchedRows[0].querySelector('.p3h-emb-col-code').textContent.trim(), '90.115');

      // Clearing search resets visible window back to 50
      dsrSearch.value = '';
      dsrSearch.dispatchEvent({ type: 'input', target: dsrSearch, bubbles: true });
      await new Promise((r) => setTimeout(r, 150));
      assert.equal(docPag.querySelectorAll('#p3h-emb-dsr-table-wrap tbody tr').length, 50, 'Clearing search resets visible window to 50');
      modalPag.close();
    }

    // 16.F Non-blocking Cancel & Modal Close Abort
    {
      const capturedSignals = [];
      const docAb = parseRichHtml(buildEmbookPageHtml({ headId: '77001', headOrder: 'E1' }));
      const sbAb = createContentScriptVm({
        document: docAb,
        globals: { AbortController },
        p3h: {
          db: createCatalogMockDb(),
          extractor: {
            ...extractor,
            syncBridgeCall: () => ({ ok: true }),
            postForm: async (ep, _params, _isAjax, signal) => {
              if (ep === 'revised_estimation.pro') {
                return `
                  <input id="estEditId" value="8801">
                  <div class="pt-left-est"><div class="pt-number-scroll">
                    <a onclick="re_change_heading('77001')"><span class="num">E1</span><span class="text">E1. Extra Works (Extra Item Heading)</span></a>
                  </div></div>
                `;
              }
              if (ep === 'change_re_heading.pro') return '<table id="pt-specifications"></table>';
              if (ep === 'embookAE_pending_head.pro') return '<table id="pt-specifications"></table>';
              if (ep === 'call_extra_item.pro') {
                return `
                  <a onclick="call_re_estspecchapter('2','90','','77001')">Ch 90</a>
                  <a onclick="call_re_estspecchapter('2','1','','77001')">Ch 1</a>
                `;
              }
              if (ep === 'extra_item_spec_details.pro') {
                capturedSignals.push(signal);
                return new Promise((_resolve, reject) => {
                  if (signal && typeof signal.addEventListener === 'function') {
                    signal.addEventListener('abort', () => reject(new Error('ABORTED')), { once: true });
                  }
                });
              }
              return '';
            },
          },
          reBatch,
        },
        scripts: ['embook-re-tbe.js', 'embook-extra-items.js'],
      });
      const modalAb = sbAb.__P3H__.embookExtraItems.openExtraItemsModal({
        doc: docAb,
        ctx: { activityId: '1001', estHeadId: '77001', headOrder: 'E1', reEstMainId: '2001' },
        reInfo: { ok: true, reEstId: '3001', reLabel: 'RE 1' },
      });
      await modalAb;
      await flush();

      docAb.querySelector('[data-p3h-chapter="2|90"]').click();
      await flush(3);
      assert.equal(capturedSignals.length, 1);
      assert.ok(capturedSignals[0], 'Expected AbortSignal passed to postForm');
      assert.equal(capturedSignals[0].aborted, false);
      const cancelBtn = docAb.getElementById('p3h-emb-catalog-cancel');
      assert.ok(cancelBtn, 'Expected #p3h-emb-catalog-cancel while loading');
      cancelBtn.click();
      assert.equal(capturedSignals[0].aborted, true, 'Cancel button must abort active fetch signal');
      assert.equal(docAb.getElementById('p3h-emb-catalog-cancel'), null, 'Catalog loading must clear cleanly on cancel');

      // Start second slow fetch and close modal mid-fetch
      docAb.querySelector('[data-p3h-chapter="2|1"]').click();
      await flush(3);
      assert.equal(capturedSignals.length, 2);
      assert.equal(capturedSignals[1].aborted, false);
      modalAb.close();
      assert.equal(capturedSignals[1].aborted, true, 'Closing modal mid-fetch must abort active fetch signal');
    }
  }

  // ---------------------------------------------------------------------------
  // 17. e-MBook Pane Host Flex Class & Versatile CSS Tokens / Rules
  // ---------------------------------------------------------------------------
  {
    const docHost = parseRichHtml(
      buildEmbookPageHtml({
        rightHtml: `
          <div id="tabsContent">
            <input type="hidden" id="esthead_sepcid" value="2205507562919">
            <form id="addmeasurementtabsaveform">
              <input name="eMbookMeasurementsPojoItems[0].measuredquantity" value="0">
            </form>
          </div>
        `,
      })
    );
    const sbHost = createContentScriptVm({
      document: docHost,
      confirm: () => true,
      p3h: {
        db: ctx.db,
        extractor: {
          ...extractor,
          postForm: async (ep) => {
            if (ep === 'showReList.pro') return '<table></table>';
            if (ep === 'embookAE_pending_head.pro') return '<table id="pt-specifications"></table>';
            return '';
          },
        },
        reBatch,
      },
      scripts: ['embook-re-tbe.js'],
    });
    await sbHost.__P3H__.embookReTbe.syncNow();
    await sbHost.__P3H__.embookReTbe.flushPendingTasks();

    const leftPane = docHost.getElementById('pt-slide-left');
    const rightPane = docHost.getElementById('pt-slide-right');
    assert.ok(docHost.getElementById('p3h-emb-totals-bar'), 'Expected #p3h-emb-totals-bar mounted in #pt-slide-left');
    assert.ok(docHost.getElementById('p3h-emb-tbe-bar'), 'Expected #p3h-emb-tbe-bar mounted in #pt-slide-right');
    assert.equal(
      leftPane.classList.contains('p3h-emb-pane-host'),
      true,
      '#pt-slide-left must get p3h-emb-pane-host when #p3h-emb-totals-bar mounts'
    );
    assert.equal(
      rightPane.classList.contains('p3h-emb-pane-host'),
      true,
      '#pt-slide-right must get p3h-emb-pane-host when #p3h-emb-tbe-bar mounts'
    );

    // Deselecting spec removes #p3h-emb-tbe-bar and p3h-emb-pane-host from #pt-slide-right only
    rightPane.innerHTML = '<h3>** No Spec selected **</h3>';
    await sbHost.__P3H__.embookReTbe.syncNow();
    await sbHost.__P3H__.embookReTbe.flushPendingTasks();
    assert.equal(docHost.getElementById('p3h-emb-tbe-bar'), null, '#p3h-emb-tbe-bar must unmount when no spec selected');
    assert.equal(
      rightPane.classList.contains('p3h-emb-pane-host'),
      false,
      '#pt-slide-right must lose p3h-emb-pane-host when #p3h-emb-tbe-bar unmounts'
    );
    assert.equal(
      leftPane.classList.contains('p3h-emb-pane-host'),
      true,
      '#pt-slide-left must keep p3h-emb-pane-host while totals bar remains mounted'
    );

    // Leaving e-MBook workspace removes #p3h-emb-totals-bar and p3h-emb-pane-host from #pt-slide-left
    const specTbl = docHost.getElementById('pt-specifications');
    if (specTbl) specTbl.remove();
    await sbHost.__P3H__.embookReTbe.syncNow();
    await sbHost.__P3H__.embookReTbe.flushPendingTasks();
    assert.equal(docHost.getElementById('p3h-emb-totals-bar'), null, '#p3h-emb-totals-bar must unmount outside e-MBook');
    assert.equal(
      leftPane.classList.contains('p3h-emb-pane-host'),
      false,
      '#pt-slide-left must lose p3h-emb-pane-host when #p3h-emb-totals-bar unmounts'
    );

    // Verify overlay.css contains flex-column pane constraints, design tokens, totals-bar chip rules, and zero :has()
    const cssText = ctx.readExtSourceCached('overlay.css');
    assert.match(cssText, /--p3h-accent:/, 'overlay.css must define --p3h-accent token');
    assert.match(cssText, /#pt-slide-left\.p3h-emb-pane-host/, 'overlay.css must constrain #pt-slide-left.p3h-emb-pane-host');
    assert.match(cssText, />\s*\.pt-slide-wrapper/, 'overlay.css must constrain > .pt-slide-wrapper under flex pane host');
    assert.match(cssText, /\.p3h-emb-rate-badge/, 'overlay.css must style .p3h-emb-rate-badge');
    assert.match(cssText, /\.p3h-emb-total-pill/, 'overlay.css must style .p3h-emb-total-pill');
    assert.equal(/:has\s*\(/i.test(cssText), false, 'overlay.css must not use :has() selector overhead');
  }

  // ---------------------------------------------------------------------------
  // 18. Concurrent e-MBook TBE + RE Remarks AB-BA Deadlock Regression & Error Surfacing
  // ---------------------------------------------------------------------------
  {
    const docDl = parseRichHtml(
      buildEmbookPageHtml({
        specId: '22104161117708',
        headId: '2205297214040',
        activityId: '225011599',
        reEstMainId: '229211789',
        specTotal: '8.0',
        unit: 'no',
        rightHtml: `
          <div id="tabsContent">
            <div id="m2" class="tab-pane active show">
              <table id="pt-specifications2"><tbody>
                <tr class="pt-sp-top bg-grey">
                  <td><input type="checkbox" name="mcheadheckbox" value="26337558717"></td>
                  <td>MGN: 1.18.1 <a id="rowex1" onclick="rowExpand(this.id,'26337558717','22104161117708','225011599')"></a></td>
                  <td colspan="5">Normal Measurement</td>
                  <td>03-12-2026</td>
                  <td>Asset :</td>
                </tr>
              </tbody></table>
            </div>
          </div>
        `,
      })
    );
    const dlCalls = [];
    let currentTbeVal = '10.000';
    const postFormDl = async (ep, params) => {
      dlCalls.push({ ep, params });
      if (ep === 'showReList.pro') {
        return `<table><tbody>
          <tr>
            <td>RE 2</td><td>Work RE 2</td><td>New</td>
            <td><a onclick="call_revised_estimation_basic('tok','2645816456')">Edit</a></td>
          </tr>
        </tbody></table>`;
      }
      if (ep === 'revised_estimation_basic_details.pro') {
        return '<a onclick="updateREMbookMeasurements(\'22104161117708\')">Edit</a>';
      }
      if (ep === 'revised_estimation.pro' || ep === 'change_re_heading.pro' || ep === 'embookAE_pending_head.pro') {
        return '<table id="pt-specifications"></table>';
      }
      if (ep === 'call_to_be_executed.pro') {
        return `
          <table id="measureTable">
            <tbody id="measure9001">
              <tr id="measurement9001"><td colspan="10">1_1_1</td></tr>
              <tr>
                <td>1</td>
                <td><input id="itemDesc9001-1" value=""></td>
                <td><input id="itemN9001-1" value="${currentTbeVal}"></td>
                <td><input id="itemLength9001-1" value=""></td>
                <td><input id="itemBreadth9001-1" value=""></td>
                <td><input id="itemDepth9001-1" value=""></td>
                <td><input id="itemCoeff9001-1" value=""></td>
                <td>${currentTbeVal}</td>
                <td>no</td>
              </tr>
            </tbody>
          </table>
          <span id="measrementTotal">${currentTbeVal}</span>
          <a onclick="re_to_be_executed('22104161117708')"></a>
          <input type="checkbox" name="measurementcheckbox" value="9001">
        `;
      }
      if (ep === 'add_re_spec_remark.pro') {
        return '<div class="modal-body"><textarea id="estSPecRemark">Site condition remark</textarea></div>';
      }
      if (ep === 'revised_estimation_edit_measurement.pro') {
        return '<form id="estimation_measurement"></form><a onclick="save_re_to_be_executed_edit(\'9001\')"></a>';
      }
      if (ep === 'save_re_to_be_executed_edit.pro') {
        currentTbeVal = String(params.grandtotal || '5.000');
        return JSON.stringify({ busstatus: 'T', message: 'Saved', url: 'call_to_be_executed.pro' });
      }
      if (ep === 'approvedEstimationView.pro' || ep === 'showApprovedHeadSpecs.pro') {
        return '<table id="pt-specifications"></table>';
      }
      return '';
    };

    const sbDl = createContentScriptVm({
      document: docDl,
      confirm: () => true,
      p3h: {
        db: ctx.db,
        extractor: { ...extractor, postForm: postFormDl },
        reBatch,
      },
      scripts: ['re-remarks.js', 'embook-re-tbe.js'],
    });

    const syncRace = Promise.race([
      (async () => {
        await sbDl.__P3H__.embookReTbe.syncNow();
        await sbDl.__P3H__.embookReTbe.flushPendingTasks();
        return 'ok';
      })(),
      new Promise((resolve) => setTimeout(() => resolve('timeout'), 1500)),
    ]);
    assert.equal(
      await syncRace,
      'ok',
      'embookReTbe.syncNow() must NOT deadlock with reRemarks.renderEmbookStrip/fetchRemark'
    );

    const valEl = docDl.getElementById('p3h-emb-tbe-val');
    const inpEl = docDl.getElementById('p3h-emb-tbe-input');
    const saveBtn = docDl.getElementById('p3h-emb-tbe-save');
    const splitBtn = docDl.getElementById('p3h-emb-tbe-split');
    assert.equal(valEl.textContent, '10.000', 'TBE value must load instead of staying "..."');
    assert.equal(inpEl.disabled, false, 'TBE input must be enabled after sync');
    assert.equal(saveBtn.disabled, false, 'TBE Save button must be enabled after sync');
    assert.equal(splitBtn.disabled, false, 'TBE Split button must be enabled after sync');
    assert.ok(
      dlCalls.some((c) => c.ep === 'call_to_be_executed.pro' && c.params.headspecid === '22104161117708'),
      'Expected call_to_be_executed.pro for active spec 22104161117708'
    );

    // Editing and saving TBE quantity in the bar must succeed cleanly
    inpEl.value = '5';
    inpEl.dispatchEvent({ type: 'input', target: inpEl, bubbles: true });
    saveBtn.click();
    await new Promise((r) => setTimeout(r, 30));
    await sbDl.__P3H__.embookReTbe.flushPendingTasks();
    assert.equal(valEl.textContent, '5.000', 'Saving TBE input from bar must update TBE value to 5.000');

    // Error surfacing: failed TBE fetch must show error status instead of staying "..."
    const docErr = parseRichHtml(
      buildEmbookPageHtml({
        specId: '22104161117709',
        headId: '2205297214040',
        activityId: '225011599',
        reEstMainId: '229211789',
        rightHtml: `
          <div id="tabsContent">
            <div id="m2" class="tab-pane active show">
              <input type="hidden" id="esthead_sepcid" value="22104161117709">
              <form id="addmeasurementtabsaveform"></form>
            </div>
          </div>
        `,
      })
    );
    const sbErr = createContentScriptVm({
      document: docErr,
      confirm: () => true,
      p3h: {
        db: ctx.db,
        extractor: {
          ...extractor,
          postForm: async (ep) => {
            if (ep === 'showReList.pro') {
              return `<table><tbody><tr><td>RE 2</td><td>Work RE 2</td><td>New</td><td><a onclick="call_revised_estimation_basic('tok','2645816456')">Edit</a></td></tr></tbody></table>`;
            }
            if (ep === 'revised_estimation_basic_details.pro') {
              return '<a onclick="updateREMbookMeasurements(\'22104161117709\')">Edit</a>';
            }
            if (ep === 'call_to_be_executed.pro') {
              throw new Error('HTTP 500');
            }
            return '<table id="pt-specifications"></table>';
          },
        },
        reBatch,
      },
      scripts: ['re-remarks.js', 'embook-re-tbe.js'],
    });
    await sbErr.__P3H__.embookReTbe.syncNow();
    await sbErr.__P3H__.embookReTbe.flushPendingTasks();
    assert.equal(docErr.getElementById('p3h-emb-tbe-val').textContent, '...');
    assert.ok(
      docErr.getElementById('p3h-emb-tbe-status').textContent.includes('HTTP 500'),
      'Expected TBE fetch failure message surfaced in #p3h-emb-tbe-status'
    );
    assert.equal(docErr.getElementById('p3h-emb-tbe-refresh').disabled, false, 'Refresh must remain enabled on error');
  }
}
