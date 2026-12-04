/**
 * PRICE 3.0 Helper — e-MBook Inline RE "To Be Executed" (TBE) Editor
 *
 * Mounts inside the e-MBook e-MB ENTRY workspace (#pt-slide-right) when a
 * specification is selected, allowing the user to:
 *   1. 1-click deduct the currently entered measurement quantity from the
 *      latest editable RE's "To Be Executed" quantity (explicit click only).
 *   2. Edit the "To Be Executed" quantity to a custom value (or expression),
 *      or open the shared Split-up Editor modal (with "Delete All TBE") when
 *      detailed L/B/H split-ups exist.
 *
 * All RE requests are serialized and bracketed by RE priming + e-MBook session
 * restoration so saving the open e-MBook form remains intact.
 */
(function (globalScope) {
  'use strict';

  const hasDocument = typeof document !== 'undefined';
  if (hasDocument && globalScope.__P3H_EMB_RE_TBE_LOADED__) return;
  if (hasDocument) {
    globalScope.__P3H_EMB_RE_TBE_LOADED__ = true;
  }

  const P3H = (globalScope.__P3H__ = globalScope.__P3H__ || {});
  const shared =
    P3H.shared ||
    (typeof require === 'function'
      ? (() => {
          try {
            return require('./shared.js');
          } catch (_e) {
            return null;
          }
        })()
      : null);
  const extractor =
    P3H.extractor || (typeof require === 'function' ? require('./extractor.js') : null);
  const reBatch =
    P3H.reBatch || (typeof require === 'function' ? require('./re-batch.js') : null);
  function getReRemarks() {
    if (P3H.reRemarks) return P3H.reRemarks;
    if (typeof require === 'function') {
      try {
        return require('./re-remarks.js');
      } catch (_e) {
        return null;
      }
    }
    return null;
  }

  const QTY_EPS = 0.0005;
  const EMB_INTERNAL_SELECTOR = shared.P3H_UI_INTERNAL_SELECTOR;

  const EMPTY_RE_INFO = Object.freeze({
    ok: true,
    reEstId: '',
    reLabel: '',
    reNumber: null,
    editableList: [],
    candidates: [],
    approvedList: [],
    latestApprovedRe: null,
    needsBasicCheck: false,
  });

  const formatInr = (num) =>
    shared && typeof shared.formatInr === 'function'
      ? shared.formatInr(num)
      : (Number(num) || 0).toLocaleString('en-IN', {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        });

  const roundCurrency = (num) => {
    const n = Number(num);
    return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0;
  };

  let sessionQueue = Promise.resolve();

  const cleanSingleLine = (str) =>
    shared && typeof shared.cleanSingleLine === 'function'
      ? shared.cleanSingleLine(str)
      : String(str == null ? '' : str)
          .replace(/\s+/g, ' ')
          .trim();

  const escapeHtml = (str) =>
    shared && typeof shared.escapeHtml === 'function'
      ? shared.escapeHtml(str)
      : String(str == null ? '' : str)
          .replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;')
          .replace(/"/g, '&quot;')
          .replace(/'/g, '&#39;');

  const roundQty3 = (num) => {
    if (reBatch && typeof reBatch.roundQty3 === 'function') return reBatch.roundQty3(num);
    const n = Number(num);
    return Number.isFinite(n) ? Math.round(n * 1000) / 1000 : 0;
  };

  const formatEditableQty = (num) => {
    if (reBatch && typeof reBatch.formatEditableQty === 'function') {
      return reBatch.formatEditableQty(num);
    }
    return String(roundQty3(num));
  };

  function formatQty3(num) {
    const n = Number(num);
    return Number.isFinite(n) ? roundQty3(n).toFixed(3) : '—';
  }

  function formatCompactQty(num) {
    if (reBatch && typeof reBatch.formatQty === 'function') {
      return reBatch.formatQty(num);
    }
    const n = Number(num);
    return Number.isFinite(n) ? String(roundQty3(n)) : '—';
  }

  function readInputValue(el) {
    if (!el) return '';
    if (el.value !== undefined && el.value !== null && String(el.value) !== '') {
      return String(el.value);
    }
    if (typeof el.getAttribute === 'function') {
      const attr = el.getAttribute('value');
      if (attr !== null && attr !== undefined) return String(attr);
    }
    return el.value !== undefined && el.value !== null ? String(el.value) : '';
  }

  function parseNumericOrExpr(rawText) {
    const raw = cleanSingleLine(rawText);
    if (!raw) return null;
    if (reBatch && typeof reBatch.parseEditableQtyInput === 'function') {
      const parsed = reBatch.parseEditableQtyInput(raw);
      if (parsed && parsed.kind === 'valid' && Number.isFinite(parsed.value)) {
        return parsed.value;
      }
    }
    if (reBatch && typeof reBatch.evalMeasurementExpr === 'function') {
      const ev = reBatch.evalMeasurementExpr(raw);
      if (ev && ev.ok && Number.isFinite(ev.value)) {
        return ev.value;
      }
    }
    const cleaned = raw.replace(/,/g, '');
    if (/^[+-]?\d+(?:\.\d+)?$/.test(cleaned)) {
      const n = Number(cleaned);
      return Number.isFinite(n) ? n : null;
    }
    return null;
  }

  function isSessionExpiredPayload(raw) {
    if (extractor && typeof extractor.isJsonSessionExpiredPayload === 'function') {
      return extractor.isJsonSessionExpiredPayload(raw);
    }
    const trimmed = String(raw == null ? '' : raw).trim();
    if (!trimmed.startsWith('{') || !trimmed.endsWith('}')) return false;
    try {
      const obj = JSON.parse(trimmed);
      return Boolean(obj && typeof obj.status === 'string' && obj.status.trim().toUpperCase() === 'A');
    } catch (_e) {
      return false;
    }
  }

  function isJsonObjectText(raw) {
    const trimmed = String(raw == null ? '' : raw).trim();
    if (!trimmed.startsWith('{') || !trimmed.endsWith('}')) return false;
    try {
      JSON.parse(trimmed);
      return true;
    } catch (_e) {
      return false;
    }
  }

  const ONCLICK_REGEX_CACHE = new Map();
  let cachedDomParser = null;

  function parseHtmlDoc(raw) {
    if (typeof DOMParser === 'undefined') return null;
    if (!cachedDomParser) cachedDomParser = new DOMParser();
    return cachedDomParser.parseFromString(String(raw || ''), 'text/html');
  }

  function extractCallArgs(onclickStr, fnName) {
    if (extractor && typeof extractor.extractArgsFromOnclick === 'function') {
      return extractor.extractArgsFromOnclick(onclickStr, fnName) || [];
    }
    const re =
      shared && typeof shared.getCachedRegex === 'function'
        ? shared.getCachedRegex(
            ONCLICK_REGEX_CACHE,
            fnName,
            () => new RegExp(`\\b${fnName}\\s*\\(([^)]*)\\)`, 'i')
          )
        : new RegExp(`\\b${fnName}\\s*\\(([^)]*)\\)`, 'i');
    const m = String(onclickStr || '').match(re);
    if (!m) return [];
    const out = [];
    const parts = m[1].split(',');
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i].trim();
      if (!part && parts.length === 1) continue;
      const unquoted = part.replace(/^(['"])(.*)\1$/, '$2');
      out.push(unquoted);
    }
    return out;
  }

  /**
   * Returns true when the current workspace is any PRICE 3.0 e-MBook tab displaying `#pt-specifications`.
   */
  function isEmbookWorkspaceActive(doc) {
    if (!doc || typeof doc.querySelector !== 'function') return false;
    if (reBatch && typeof reBatch.isReEditorPresent === 'function' && reBatch.isReEditorPresent(doc)) {
      return false;
    }
    const specTbl = doc.querySelector('#pt-specifications');
    if (!specTbl) return false;
    if (
      doc.querySelector(
        '#pt-slide-left ul#tabs a.active[onclick*="callembook"], #pt-slide-left ul#tabs a.nav-link.active[onclick*="callembook"]'
      ) ||
      specTbl.querySelector('[onclick*="callembookprevioustab"]')
    ) {
      return true;
    }
    return Boolean(
      doc.querySelector('#pt-side-menu-full a.active[onclick*="callembook"]') &&
        (specTbl.querySelector('[id^="spectotal"]') || doc.querySelector('[onclick*="callembookByHead"]'))
    );
  }

  /**
   * Returns true when the current workspace is PRICE 3.0's e-MBook e-MB ENTRY tab.
   */
  function isEmbookEntryActive(doc) {
    if (!doc || typeof doc.querySelector !== 'function') return false;
    if (reBatch && typeof reBatch.isReEditorPresent === 'function' && reBatch.isReEditorPresent(doc)) {
      return false;
    }
    const specTbl = doc.querySelector('#pt-specifications');
    const headIdEl = doc.querySelector('#current_head_Id');
    if (!specTbl || !headIdEl) return false;
    const activeAeTab = doc.querySelector(
      '#pt-slide-left ul#tabs a.active[onclick*="callembookAE"], #pt-slide-left ul#tabs a.nav-link.active[onclick*="callembookAE"]'
    );
    if (activeAeTab) return true;
    const activeOtherTab = doc.querySelector('#pt-slide-left ul#tabs a.active, #pt-slide-left ul#tabs a.nav-link.active');
    if (activeOtherTab) return false;
    return Boolean(doc.querySelector('#pt-specifications [onclick*="callembookprevioustab"]'));
  }

  /**
   * Resolves active e-MBook component, heading, and selected specification identifiers from the DOM.
   */
  function resolveEmbookContext(doc) {
    const out = {
      activityId: '',
      estHeadId: '',
      headOrder: '1',
      reEstMainId: '',
      dprEstId: '',
      dprEstIds: [],
      headingTabs: [],
      isExtraHead: false,
      headspecid: '',
      unit: '',
      specTotal: null,
      specCode: '',
      specDesc: '',
    };
    if (!doc || typeof doc.querySelector !== 'function') return out;

    const headIdEl = doc.querySelector('#current_head_Id');
    const hiddenHeadId = headIdEl ? readInputValue(headIdEl).trim() : '';
    if (hiddenHeadId) out.estHeadId = hiddenHeadId;

    const actSources = [
      ['#pt-slide-left ul#tabs a.active[onclick*="callembookAE"]', 'callembookAE'],
      ['#pt-slide-left ul#tabs a.active[onclick*="callembook"]', 'callembook'],
      ['#pt-side-menu-full a.active[onclick*="callembook"]', 'callembook'],
      ['#pt-specifications [onclick*="callembookprevioustab"]', 'callembookprevioustab'],
    ];
    for (let i = 0; i < actSources.length && !out.activityId; i++) {
      const el = doc.querySelector(actSources[i][0]);
      if (!el) continue;
      const args = extractCallArgs(el.getAttribute('onclick') || '', actSources[i][1]);
      if (args[0] && /^\d+$/.test(args[0])) out.activityId = args[0];
    }

    const activeHeadBtn =
      doc.querySelector('.pt-num-sidebar a.active') ||
      doc.querySelector('#headOrder a.active') ||
      doc.querySelector('[onclick*="callembookByHead"].active');
    const activeHeadArgs = activeHeadBtn
      ? extractCallArgs(activeHeadBtn.getAttribute('onclick') || '', 'callembookByHead')
      : [];
    const activeBtnHeadId =
      activeHeadArgs.length >= 3 && activeHeadArgs[2] ? String(activeHeadArgs[2]).trim() : '';
    const hasHeadingTransitionMismatch = Boolean(
      hiddenHeadId && activeBtnHeadId && hiddenHeadId !== activeBtnHeadId
    );
    if (hasHeadingTransitionMismatch) {
      out.headingTransitionPending = true;
    }

    let alignedHeadBtn = activeHeadBtn;
    if (hasHeadingTransitionMismatch) {
      const headBtns = doc.querySelectorAll('[onclick*="callembookByHead"]');
      for (let i = 0; i < headBtns.length; i++) {
        const args = extractCallArgs(headBtns[i].getAttribute('onclick') || '', 'callembookByHead');
        if (args[2] === out.estHeadId) {
          alignedHeadBtn = headBtns[i];
          if (args[1]) out.headOrder = String(args[1]).trim();
          break;
        }
      }
    } else if (activeHeadBtn) {
      if (activeHeadArgs.length >= 2 && activeHeadArgs[1]) {
        out.headOrder = String(activeHeadArgs[1]).trim();
      } else {
        const txt = cleanSingleLine(activeHeadBtn.textContent);
        if (txt) out.headOrder = txt;
      }
      if (!out.estHeadId && activeBtnHeadId) {
        out.estHeadId = activeBtnHeadId;
      }
    } else if (out.estHeadId) {
      const headBtns = doc.querySelectorAll('[onclick*="callembookByHead"]');
      for (let i = 0; i < headBtns.length; i++) {
        const args = extractCallArgs(headBtns[i].getAttribute('onclick') || '', 'callembookByHead');
        if (args[2] === out.estHeadId && args[1]) {
          alignedHeadBtn = headBtns[i];
          out.headOrder = String(args[1]).trim();
          break;
        }
      }
    }

    const extraHeadInput = doc.querySelector('#isextraHead');
    const extraHeadVal = extraHeadInput ? readInputValue(extraHeadInput).trim().toLowerCase() : '';
    const refHeadBtn = hasHeadingTransitionMismatch ? alignedHeadBtn : activeHeadBtn;
    const activeHeadTitle = refHeadBtn
      ? cleanSingleLine(
          (typeof refHeadBtn.getAttribute === 'function' && refHeadBtn.getAttribute('title')) || ''
        )
      : '';
    const activeHeadText = refHeadBtn ? cleanSingleLine(refHeadBtn.textContent || '') : '';
    const extraMarkerRegex = /\(\s*Extra\s+Item\s+Heading\s*\)/i;
    out.isExtraHead =
      (!hasHeadingTransitionMismatch && extraHeadVal === 'true') ||
      /^E\d+/i.test(String(out.headOrder || '').trim()) ||
      extraMarkerRegex.test(activeHeadTitle) ||
      extraMarkerRegex.test(activeHeadText);

    if (typeof doc.querySelectorAll === 'function') {
      const tabEls = Array.from(
        doc.querySelectorAll(
          '.pt-num-sidebar a[onclick*="callembookByHead"], #headOrder a[onclick*="callembookByHead"], [onclick*="callembookByHead"]'
        )
      );
      const seenTabs = new Set();
      for (let i = 0; i < tabEls.length; i++) {
        const el = tabEls[i];
        const args = extractCallArgs(el.getAttribute('onclick') || '', 'callembookByHead');
        const tabActId = String(args[0] || out.activityId || '').trim();
        const tabOrder = String(args[1] || '').trim();
        const tabHeadId = String(args[2] || '').trim();
        const dedupeKey = tabHeadId || tabOrder;
        if (!dedupeKey || seenTabs.has(dedupeKey)) continue;
        seenTabs.add(dedupeKey);
        const titleAttr = typeof el.getAttribute === 'function' ? el.getAttribute('title') || '' : '';
        const label = cleanSingleLine(titleAttr || el.textContent || tabOrder);
        const isActive = Boolean(
          (out.estHeadId && tabHeadId === out.estHeadId) ||
            (!hasHeadingTransitionMismatch &&
              ((el.classList && typeof el.classList.contains === 'function' && el.classList.contains('active')) ||
                /\bactive\b/.test(String(el.className || ''))))
        );
        const isExtraTab = Boolean(
          /^E\d+/i.test(tabOrder) ||
            extraMarkerRegex.test(label) ||
            (out.estHeadId && tabHeadId === out.estHeadId && out.isExtraHead)
        );
        out.headingTabs.push({
          activityId: tabActId,
          headOrder: tabOrder,
          estHeadId: tabHeadId,
          label,
          isActive,
          isExtraHead: isExtraTab,
        });
      }
    }

    const addDprCandidate = (val) => {
      const s = String(val == null ? '' : val).trim();
      if (s && !out.dprEstIds.includes(s)) out.dprEstIds.push(s);
    };

    if (extractor && typeof extractor.parseSideMenuStructure === 'function') {
      const struct = extractor.parseSideMenuStructure(doc);
      const comps = (struct && Array.isArray(struct.components) ? struct.components : []).filter(Boolean);
      const matched =
        (out.activityId &&
          comps.find((c) => Array.isArray(c.mbookActivityIds) && c.mbookActivityIds.includes(out.activityId))) ||
        comps.find((c) => !c.isDeactivated && c.reEstMainId) ||
        comps.find((c) => c.reEstMainId) ||
        comps.find((c) => !c.isDeactivated && Array.isArray(c.basicEstIds) && c.basicEstIds.length > 0) ||
        comps.find((c) => Array.isArray(c.basicEstIds) && c.basicEstIds.length > 0);
      if (matched) {
        out.reEstMainId = String(matched.reEstMainId || matched.estmainid || '').trim();
        if (Array.isArray(matched.basicEstIds)) {
          matched.basicEstIds.forEach(addDprCandidate);
        }
      }
      if (out.dprEstIds.length === 0) {
        comps
          .filter((c) => !c.isDeactivated && Array.isArray(c.basicEstIds))
          .forEach((c) => c.basicEstIds.forEach(addDprCandidate));
      }
    }

    if (out.dprEstIds.length === 0 && typeof doc.querySelectorAll === 'function') {
      const dprTriggers = Array.from(
        doc.querySelectorAll(
          '#pt-side-menu-full [onclick*="call_basicestimation"], #pt-side-menu-full [onclick*="call_approved_estimation_view"], [onclick*="call_basicestimation"], [onclick*="call_approved_estimation_view"]'
        )
      );
      for (let i = 0; i < dprTriggers.length; i++) {
        const oc = dprTriggers[i].getAttribute('onclick') || '';
        if (/call_basicestimation/i.test(oc)) {
          const args = extractCallArgs(oc, 'call_basicestimation');
          if (args[1]) addDprCandidate(args[1]);
          else if (args[0]) addDprCandidate(args[0]);
        }
        if (/call_approved_estimation_view/i.test(oc)) {
          const args = extractCallArgs(oc, 'call_approved_estimation_view');
          if (args[1]) addDprCandidate(args[1]);
          else if (args[0]) addDprCandidate(args[0]);
        }
      }
    }
    out.dprEstId = out.dprEstIds[0] || '';

    if (!out.reEstMainId && typeof doc.querySelectorAll === 'function') {
      const reTriggers = Array.from(
        doc.querySelectorAll('#pt-side-menu-full [onclick*="callre"], [onclick*="callre("]')
      );
      for (let i = 0; i < reTriggers.length; i++) {
        const oc = reTriggers[i].getAttribute('onclick') || '';
        if (!/\bcallre\s*\(/i.test(oc)) continue;
        const args = extractCallArgs(oc, 'callre');
        const cand =
          (args[1] && /^\d+$/.test(args[1]) && args[1]) ||
          (args[0] && /^\d+$/.test(args[0]) && args[0]) ||
          '';
        if (cand) out.reEstMainId = cand;
      }
    }

    const rightPane = doc.querySelector('#pt-slide-right');
    const specIdSelectors = ['#esthead_sepcid', '#estheadspec_id', 'input[name="estheadspecid"]'];
    for (let i = 0; i < specIdSelectors.length; i++) {
      const el =
        (rightPane && rightPane.querySelector(specIdSelectors[i])) ||
        doc.querySelector(specIdSelectors[i]);
      const val = readInputValue(el).trim();
      if (val && /^\d+$/.test(val)) {
        out.headspecid = val;
        break;
      }
    }
    if (!out.headspecid && rightPane) {
      const rightTriggers = rightPane.querySelectorAll(
        '[onclick*="callmbookmeasurementtab"], [onclick*="callnewmeasurementright"], [onclick*="delete_measurement"], [onclick*="callembookprevioustab"], [onclick*="edit_measurement"], [onclick*="rowExpand"]'
      );
      const specExtractors = [
        ['callmbookmeasurementtab', 1],
        ['callembookprevioustab', 1],
        ['edit_measurement', 1],
        ['delete_measurement_common', 0],
        ['callmbookmeasurementtabsave', 0],
        ['rowExpand', 2],
        ['callnewmeasurementright', 0],
        ['delete_measurement', 0],
      ];
      for (let i = 0; i < rightTriggers.length && !out.headspecid; i++) {
        const oc = rightTriggers[i].getAttribute('onclick') || '';
        for (let j = 0; j < specExtractors.length && !out.headspecid; j++) {
          const [fnName, argIdx] = specExtractors[j];
          const args = extractCallArgs(oc, fnName);
          if (args[argIdx] && /^\d+$/.test(args[argIdx])) {
            out.headspecid = args[argIdx];
          }
        }
      }
    }
    if (!out.headspecid) {
      const activeSpecRow = doc.querySelector(
        '#pt-specifications tr.spec-active, #pt-specifications tr.specSelect.active'
      );
      if (activeSpecRow) {
        const prevLink = activeSpecRow.querySelector('[onclick*="callembookprevioustab"]');
        if (prevLink) {
          const args = extractCallArgs(prevLink.getAttribute('onclick') || '', 'callembookprevioustab');
          if (args[1] && /^\d+$/.test(args[1])) out.headspecid = args[1];
        }
        if (!out.headspecid) {
          const totNode = activeSpecRow.querySelector('[id^="spectotal"]');
          const mTot = totNode && String(totNode.id || '').match(/^spectotal(\d+)$/);
          if (mTot && mTot[1]) out.headspecid = mTot[1];
        }
      }
    }

    if (out.headspecid) {
      const totalEl = doc.querySelector(`#spectotal${out.headspecid}`);
      if (totalEl) {
        const parsedTot = parseNumericOrExpr(totalEl.textContent);
        if (parsedTot !== null) out.specTotal = roundQty3(parsedTot);
        const trTotal = typeof totalEl.closest === 'function' ? totalEl.closest('tr') : null;
        if (trTotal) {
          const tds = Array.from(trTotal.querySelectorAll('td'));
          if (tds.length > 0) {
            const unitTxt = cleanSingleLine(tds[tds.length - 1].textContent);
            if (unitTxt && !/^total$/i.test(unitTxt)) out.unit = unitTxt;
          }
          const trMid = trTotal.previousElementSibling;
          const trTop = trMid ? trMid.previousElementSibling : null;
          if (trMid) {
            const pEl = trMid.querySelector('.sp-content');
            out.specDesc = cleanSingleLine(pEl ? pEl.textContent : trMid.textContent);
          }
          if (trTop) {
            const topTds = Array.from(trTop.querySelectorAll('td'));
            if (topTds.length >= 2) out.specCode = cleanSingleLine(topTds[1].textContent);
          }
        }
      }
    }

    return out;
  }

  /**
   * Parses `POST showReList.pro` HTML and returns either direct editable REs
   * or `call_revised_estimation_basic` candidates ordered newest/non-approved first.
   */
  function parseReListEditableEstimate(html) {
    const raw = String(html == null ? '' : html).trim();
    const empty = {
      ok: true,
      reEstId: '',
      reLabel: '',
      reNumber: null,
      editableList: [],
      candidates: [],
      approvedList: [],
      latestApprovedRe: null,
      needsBasicCheck: false,
    };
    if (!raw) return empty;
    if (isSessionExpiredPayload(raw)) {
      return {
        ok: false,
        sessionExpired: true,
        error: 'Session expired',
        editableList: [],
        candidates: [],
        approvedList: [],
        latestApprovedRe: null,
        needsBasicCheck: false,
      };
    }
    if (isJsonObjectText(raw) || /^(?:\[\s*\]|null)$/i.test(raw)) return empty;
    if (
      !/call_revisedEstimation|call_revised_estimation|call_basic_revised_estimation|revised_estimation/i.test(raw) &&
      extractor &&
      typeof extractor.isPortalErrorHtml === 'function' &&
      extractor.isPortalErrorHtml(raw)
    ) {
      return {
        ok: false,
        error: 'Portal returned an error page',
        editableList: [],
        candidates: [],
        approvedList: [],
        latestApprovedRe: null,
        needsBasicCheck: false,
      };
    }
    if (typeof DOMParser === 'undefined') {
      return {
        ok: false,
        error: 'DOMParser unavailable',
        editableList: [],
        candidates: [],
        approvedList: [],
        latestApprovedRe: null,
        needsBasicCheck: false,
      };
    }

    const doc = parseHtmlDoc(raw);
    if (!doc) {
      return {
        ok: false,
        error: 'DOMParser unavailable',
        editableList: [],
        candidates: [],
        approvedList: [],
        latestApprovedRe: null,
        needsBasicCheck: false,
      };
    }
    const triggers = Array.from(
      doc.querySelectorAll(
        '[onclick*="call_revisedEstimation"], [onclick*="call_revised_estimation"], [onclick*="call_basic_revised_estimation"]'
      )
    );
    const editableList = [];
    const candidates = [];
    const approvedList = [];
    const seenDirect = new Set();
    const seenCand = new Set();
    const seenApproved = new Set();

    const extractEntryMeta = (el, args, orderIndex) => {
      let reEstId = '';
      for (let a = args.length - 1; a >= 0; a--) {
        if (/^\d+$/.test(args[a])) {
          reEstId = args[a];
          break;
        }
      }
      if (!reEstId) return null;
      const tr = typeof el.closest === 'function' ? el.closest('tr') : null;
      const rowText = cleanSingleLine(tr ? tr.textContent : el.textContent);
      const tds = tr && typeof tr.querySelectorAll === 'function' ? Array.from(tr.querySelectorAll('td')) : [];
      const statusText =
        tds.length >= 2
          ? cleanSingleLine(tds.slice(1).map((td) => td.textContent).join(' '))
          : rowText;
      const reNumMatch = rowText.match(/\bRE\s*[-#:]?\s*(\d+)\b/i);
      const reNumber = reNumMatch ? parseInt(reNumMatch[1], 10) : null;
      const reLabel = reNumMatch
        ? `RE ${reNumMatch[1]}`
        : cleanSingleLine((tds[0] && tds[0].textContent) || 'RE Draft');
      const isTentativeOrApproved =
        /\bTentatively\s+Approved\b|\bApproved\b/i.test(statusText) &&
        !/\b(?:Not\s+Approved|Unapproved|Disapproved)\b/i.test(statusText);
      const isFinalApproved =
        /\bApproved\b/i.test(statusText) &&
        !/\b(?:Tentatively|Not|Partially|Conditionally|Pending|Waiting|For)\s+Approved\b|\b(?:Unapproved|Disapproved)\b/i.test(
          statusText
        );
      return {
        reEstId,
        reNumber,
        reLabel,
        rowText,
        isApproved: isTentativeOrApproved,
        isFinalApproved,
        orderIndex,
      };
    };

    for (let i = 0; i < triggers.length; i++) {
      const el = triggers[i];
      const oc = el.getAttribute('onclick') || '';
      const viewMatch = oc.match(/\b(call_revised_?Estimation_view)\s*\(/i);
      if (viewMatch) {
        const meta = extractEntryMeta(el, extractCallArgs(oc, viewMatch[1]), approvedList.length);
        if (meta && meta.isFinalApproved && !seenApproved.has(meta.reEstId)) {
          seenApproved.add(meta.reEstId);
          approvedList.push(meta);
        }
        continue;
      }

      const basicMatch = oc.match(/\b(call_revised_estimation_basic|call_basic_revised_estimation)\s*\(/i);
      if (basicMatch) {
        const meta = extractEntryMeta(el, extractCallArgs(oc, basicMatch[1]), candidates.length);
        if (meta) {
          if (meta.isFinalApproved && !seenApproved.has(meta.reEstId)) {
            seenApproved.add(meta.reEstId);
            approvedList.push(meta);
          }
          if (!seenCand.has(meta.reEstId)) {
            seenCand.add(meta.reEstId);
            candidates.push(meta);
          }
        }
        continue;
      }

      const directMatch = oc.match(/\b(call_revised_?Estimation)\s*\(/i);
      if (directMatch) {
        const meta = extractEntryMeta(el, extractCallArgs(oc, directMatch[1]), editableList.length);
        if (meta && !seenDirect.has(meta.reEstId)) {
          seenDirect.add(meta.reEstId);
          editableList.push(meta);
        }
      }
    }

    approvedList.sort((a, b) => {
      const numA = a.reNumber !== null ? a.reNumber : -Infinity;
      const numB = b.reNumber !== null ? b.reNumber : -Infinity;
      if (numA !== numB) return numB - numA;
      return b.orderIndex - a.orderIndex;
    });
    const latestApprovedRe =
      approvedList.length > 0
        ? {
            reEstId: approvedList[0].reEstId,
            reLabel: approvedList[0].reLabel,
            reNumber: approvedList[0].reNumber,
          }
        : null;

    candidates.sort((a, b) => {
      if (a.isApproved !== b.isApproved) return a.isApproved ? 1 : -1;
      const numA = a.reNumber !== null ? a.reNumber : -Infinity;
      const numB = b.reNumber !== null ? b.reNumber : -Infinity;
      if (numA !== numB) return numB - numA;
      return b.orderIndex - a.orderIndex;
    });

    if (editableList.length > 0) {
      let best = editableList[editableList.length - 1];
      let bestNum = -Infinity;
      for (let i = 0; i < editableList.length; i++) {
        const item = editableList[i];
        if (item.reNumber !== null && item.reNumber >= bestNum) {
          bestNum = item.reNumber;
          best = item;
        }
      }
      return {
        ok: true,
        reEstId: best.reEstId,
        reLabel: best.reLabel,
        reNumber: best.reNumber,
        editableList,
        candidates,
        approvedList,
        latestApprovedRe,
        needsBasicCheck: false,
      };
    }

    return {
      ...empty,
      candidates,
      approvedList,
      latestApprovedRe,
      needsBasicCheck: candidates.length > 0,
    };
  }

  /**
   * Checks `POST revised_estimation_basic_details.pro` HTML to determine if the RE is editable.
   */
  function parseReBasicDetailsEditable(html) {
    const raw = String(html == null ? '' : html).trim();
    if (!raw) return { ok: true, editable: false };
    if (isSessionExpiredPayload(raw)) {
      return { ok: false, sessionExpired: true, editable: false, error: 'Session expired' };
    }
    if (isJsonObjectText(raw)) return { ok: true, editable: false };
    const hasEditTrigger =
      /call_revised_?estimation\s*\(/i.test(raw) ||
      /updateREMbookMeasurements\s*\(/i.test(raw) ||
      /revised_estimation_Delete/i.test(raw);
    return { ok: true, editable: hasEditTrigger };
  }

  function isElementHiddenOrSavedTab(el, rootEl) {
    let cur = el;
    while (cur && cur !== rootEl) {
      const id = String(cur.id || '');
      if (
        id === 'mbookmeasurementtabcheckmeasure' ||
        id === 'pt-specifications2' ||
        id === 'p3h-emb-prev-modal'
      ) {
        return true;
      }
      const cls = String(cur.className || '');
      if (/\bp3h-emb-prev-(?:ui|modal)\b/.test(cls)) {
        return true;
      }
      if (/\btab-pane\b/.test(cls) && !/\bactive\b/.test(cls)) {
        return true;
      }
      cur = cur.parentElement;
    }
    return false;
  }

  function detectMeasurementFormMode(el, rootEl) {
    let cur = el;
    while (cur && cur !== rootEl) {
      const id = String(cur.id || '');
      const cls = String(cur.className || '');
      const action = typeof cur.getAttribute === 'function' ? cur.getAttribute('action') || '' : '';
      const modeAttr = typeof cur.getAttribute === 'function' ? cur.getAttribute('data-p3h-mode') || '' : '';
      if (modeAttr === 'edit' || id === 'mbookmeasurementeditform' || /mbookmeasurementedit/i.test(id + ' ' + action + ' ' + cls) || id === 'm2') {
        return 'edit';
      }
      if (id === 'addmeasurementtabsaveform') {
        const hasEditMarker = Boolean(
          typeof cur.querySelector === 'function' &&
            (cur.querySelector('input[name*="mbookmeasurementid" i][value]:not([value=""])') ||
              cur.querySelector('[onclick*="updateREMbookMeasurements"], [onclick*="mbookmeasurementedit"], [data-p3h-mode="edit"]'))
        );
        return hasEditMarker ? 'edit' : 'new';
      }
      cur = cur.parentElement;
    }
    return 'new';
  }

  /**
   * Extracts the currently entered measurement quantity and form mode ('new' | 'edit' | 'none')
   * from an active e-MBook entry/edit form inside `#pt-slide-right`, ignoring inactive tabs
   * and saved/check-measure history tables.
   */
  function extractEnteredMbookQty(rootEl) {
    if (!rootEl || typeof rootEl.querySelectorAll !== 'function') {
      return { ok: true, hasForm: false, mode: 'none', qty: null, source: 'none' };
    }

    const filterActive = (nodes) => nodes.filter((n) => !isElementHiddenOrSavedTab(n, rootEl));
    const pojoInputs = filterActive(
      Array.from(rootEl.querySelectorAll('input[name^="eMbookMeasurementsPojoItems"]'))
    );
    const activePojoForm = filterActive(
      Array.from(rootEl.querySelectorAll('#addmeasurementtabsaveform, #mbookmeasurementeditform, form[id*="mbookmeasurementedit" i]'))
    )[0] || null;

    if (pojoInputs.length > 0 || activePojoForm) {
      const byIdx = new Map();
      for (let i = 0; i < pojoInputs.length; i++) {
        const inp = pojoInputs[i];
        const m = (inp.getAttribute('name') || '').match(/^eMbookMeasurementsPojoItems\[(\d+)\]\.(\w+)$/);
        if (!m) continue;
        if (!byIdx.has(m[1])) byIdx.set(m[1], {});
        byIdx.get(m[1])[m[2]] = readInputValue(inp);
      }

      let sum = 0;
      let anyValue = false;
      for (const row of byIdx.values()) {
        const qVal = parseNumericOrExpr(row.measuredquantity);
        if (qVal !== null) {
          sum += qVal;
          anyValue = true;
          continue;
        }
        const dims = [row.measuredno, row.measuredlength, row.measuredbreadth, row.measureddepth];
        let prod = 1;
        let hasDim = false;
        let dimInvalid = false;
        for (let d = 0; d < dims.length; d++) {
          const rawDim = cleanSingleLine(dims[d]);
          if (!rawDim) continue;
          hasDim = true;
          const v = parseNumericOrExpr(rawDim);
          if (v === null) {
            dimInvalid = true;
            break;
          }
          prod *= v;
        }
        if (hasDim && !dimInvalid) {
          sum += prod;
          anyValue = true;
        }
      }

      const modeHost = activePojoForm || pojoInputs[0];
      const mode = detectMeasurementFormMode(modeHost, rootEl);
      return {
        ok: true,
        hasForm: true,
        mode,
        qty: anyValue ? roundQty3(sum) : 0,
        source: 'pojo',
      };
    }

    const txtCalInputs = filterActive(Array.from(rootEl.querySelectorAll('.txtCal')));
    const estForm = filterActive(
      Array.from(rootEl.querySelectorAll('#estimation_measurement, #measureTable'))
    )[0] || null;
    const totalEl = filterActive(
      Array.from(rootEl.querySelectorAll('#itemQtyTotal, #itemQtyTotal1'))
    )[0] || null;

    if (txtCalInputs.length > 0 || estForm || totalEl) {
      let sum = 0;
      let anyCal = false;
      for (let i = 0; i < txtCalInputs.length; i++) {
        const v = parseNumericOrExpr(readInputValue(txtCalInputs[i]));
        if (v !== null) {
          sum += v;
          anyCal = true;
        }
      }
      if (!anyCal && totalEl) {
        const totVal = parseNumericOrExpr(totalEl.textContent);
        if (totVal !== null) {
          sum = totVal;
          anyCal = true;
        }
      }
      const modeHost = estForm || txtCalInputs[0] || totalEl;
      const mode = detectMeasurementFormMode(modeHost, rootEl);
      return {
        ok: true,
        hasForm: true,
        mode,
        qty: anyCal ? roundQty3(sum) : 0,
        source: txtCalInputs.length > 0 ? 'txtCal' : 'itemQtyTotal',
      };
    }

    return { ok: true, hasForm: false, mode: 'none', qty: null, source: 'none' };
  }

  /**
   * Computes auto-prefill TBE value after subtracting un-deducted newly entered e-MBook qty.
   */
  function computeAutoPrefillTbe(currentTbe, unDeductedQty) {
    const tbeRaw = currentTbe === null || currentTbe === undefined ? NaN : Number(currentTbe);
    if (!Number.isFinite(tbeRaw)) {
      return { currentTbe: null, unDeductedQty: 0, prefillQty: null, clampedToZero: false };
    }
    const tbe = roundQty3(tbeRaw);
    const unDed = unDeductedQty === null || unDeductedQty === undefined ? NaN : Number(unDeductedQty);
    if (Number.isFinite(unDed) && unDed > QTY_EPS) {
      const raw = roundQty3(tbe - unDed);
      const prefillQty = raw < 0 ? 0 : raw;
      return {
        currentTbe: tbe,
        unDeductedQty: roundQty3(unDed),
        prefillQty,
        clampedToZero: raw < 0,
      };
    }
    return {
      currentTbe: tbe,
      unDeductedQty: 0,
      prefillQty: roundQty3(Math.max(0, tbe)),
      clampedToZero: false,
    };
  }

  /**
   * Pure valuation helper for active heading total, work grand total, and live draft delta.
   */
  function computeMbookValuation(opts) {
    const o = opts && typeof opts === 'object' ? opts : {};
    const activeHeadId = String(o.activeHeadId || '').trim();
    const activeSpecId = String(o.activeSpecId || '').trim();
    const rateSource = o.rateBySpecId;

    const getRate = (sid) => {
      if (!rateSource || !sid) return null;
      const raw = rateSource instanceof Map ? rateSource.get(sid) : rateSource[sid];
      if (raw === null || raw === undefined || raw === '') return null;
      const n = Number(raw);
      return Number.isFinite(n) ? n : null;
    };

    const forEachQtyEntry = (qtyContainer, cb) => {
      if (!qtyContainer) return;
      if (qtyContainer instanceof Map) {
        qtyContainer.forEach((v, k) => cb(String(k), v));
      } else if (typeof qtyContainer === 'object') {
        const keys = Object.keys(qtyContainer);
        for (let i = 0; i < keys.length; i++) cb(String(keys[i]), qtyContainer[keys[i]]);
      }
    };

    const getQtyFromContainer = (qtyContainer, sid) => {
      if (!qtyContainer || !sid) return 0;
      const raw = qtyContainer instanceof Map ? qtyContainer.get(sid) : qtyContainer[sid];
      const n = Number(raw);
      return Number.isFinite(n) ? n : 0;
    };

    let missingRateCount = 0;
    const sumHeading = (qtyContainer) => {
      let total = 0;
      forEachQtyEntry(qtyContainer, (sid, rawQty) => {
        const q = Number(rawQty);
        if (!Number.isFinite(q) || Math.abs(q) <= QTY_EPS) return;
        const r = getRate(sid);
        if (r === null) {
          missingRateCount++;
          return;
        }
        total += q * r;
      });
      return total;
    };

    const allHeadings = o.allHeadingsQtys;
    const getHeadFromAll = (hid) => {
      if (!allHeadings || !hid) return null;
      return allHeadings instanceof Map ? allHeadings.get(hid) || null : allHeadings[hid] || null;
    };

    const activeQtys = o.activeHeadingQtys || getHeadFromAll(activeHeadId) || null;
    const activeHeadingSavedSum = sumHeading(activeQtys);

    let otherHeadingsSum = 0;
    let headingCount = activeQtys ? 1 : 0;
    if (allHeadings instanceof Map) {
      allHeadings.forEach((qtys, hid) => {
        const key = String(hid);
        if (activeHeadId && key === activeHeadId) return;
        headingCount++;
        otherHeadingsSum += sumHeading(qtys);
      });
    } else if (allHeadings && typeof allHeadings === 'object') {
      const keys = Object.keys(allHeadings);
      for (let i = 0; i < keys.length; i++) {
        const key = String(keys[i]);
        if (activeHeadId && key === activeHeadId) continue;
        headingCount++;
        otherHeadingsSum += sumHeading(allHeadings[key]);
      }
    }

    const deltaRaw = o.liveDraftDeltaQty === null || o.liveDraftDeltaQty === undefined ? 0 : Number(o.liveDraftDeltaQty);
    const deltaQty = Number.isFinite(deltaRaw) ? deltaRaw : 0;
    const activeRate = activeSpecId ? getRate(activeSpecId) : null;
    const liveDraftAmountDelta = activeRate !== null ? roundCurrency(deltaQty * activeRate) : 0;
    const savedActiveSpecQty = activeSpecId ? getQtyFromContainer(activeQtys, activeSpecId) : 0;
    const activeItemAmount =
      activeRate !== null ? roundCurrency((savedActiveSpecQty + deltaQty) * activeRate) : 0;

    return {
      activeHeadingTotal: roundCurrency(activeHeadingSavedSum + liveDraftAmountDelta),
      grandTotal: roundCurrency(activeHeadingSavedSum + otherHeadingsSum + liveDraftAmountDelta),
      activeItemAmount,
      liveDraftAmountDelta,
      missingRateCount,
      headingCount,
    };
  }

  /**
   * Computes remaining RE TBE quantity after deducting `enteredQty`.
   */
  function computeDeductPreview(currentTbe, enteredQty) {
    const tbeRaw = currentTbe === null || currentTbe === undefined ? NaN : Number(currentTbe);
    const entRaw = enteredQty === null || enteredQty === undefined ? NaN : Number(enteredQty);
    if (!Number.isFinite(tbeRaw) || !Number.isFinite(entRaw) || entRaw <= QTY_EPS) {
      return {
        canDeduct: false,
        currentTbe: Number.isFinite(tbeRaw) ? roundQty3(tbeRaw) : null,
        enteredQty: Number.isFinite(entRaw) ? roundQty3(entRaw) : null,
        nextTbe: null,
        willClear: false,
        exceedsTbe: false,
        excessQty: 0,
      };
    }
    const tbe = roundQty3(tbeRaw);
    const ent = roundQty3(entRaw);
    if (tbe <= QTY_EPS) {
      return {
        canDeduct: false,
        currentTbe: 0,
        enteredQty: ent,
        nextTbe: 0,
        willClear: false,
        exceedsTbe: false,
        excessQty: 0,
      };
    }
    const prefill = computeAutoPrefillTbe(tbe, ent);
    const exceedsTbe = Boolean(prefill.clampedToZero);
    const excessQty = exceedsTbe ? roundQty3(ent - tbe) : 0;
    const nextTbe = prefill.prefillQty <= QTY_EPS ? 0 : prefill.prefillQty;
    return {
      canDeduct: true,
      currentTbe: tbe,
      enteredQty: ent,
      nextTbe,
      willClear: nextTbe <= QTY_EPS,
      exceedsTbe,
      excessQty,
    };
  }

  /**
   * Serializes an operation on the shared session queue and restores the active
   * e-MBook heading context in `finally` unless the session expired.
   */
  function withEmbookSessionGuard(ctx, postForm, fn) {
    const runTask = async () => {
      if (typeof postForm !== 'function') {
        throw new Error('HTTP client unavailable');
      }
      const headId = String((ctx && (ctx.estHeadId || ctx.headId)) || '').trim();
      const headOrder = String((ctx && ctx.headOrder) || '1').trim() || '1';
      const activityId = String((ctx && ctx.activityId) || '').trim();

      let sessionExpired = false;
      try {
        const out = await fn();
        if (out && out.sessionExpired) {
          sessionExpired = true;
        }
        return out;
      } finally {
        if (!sessionExpired && activityId && headId) {
          try {
            await postForm(
              'embookAE_pending_head.pro',
              { activityid: activityId, headOrder, estHeadId: headId },
              true
            );
          } catch (_restoreErr) {
            // Best-effort server context restore
          }
        }
      }
    };

    const next = sessionQueue.then(runTask, runTask);
    sessionQueue = next.then(
      () => {},
      () => {}
    );
    return next;
  }

  /**
   * Serializes a read-only task on the shared session queue without restoring
   * active heading context.
   */
  function runSerializedTask(fn) {
    const runTask = () => Promise.resolve().then(() => fn());
    const next = sessionQueue.then(runTask, runTask);
    sessionQueue = next.then(
      () => {},
      () => {}
    );
    return next;
  }

  /**
   * Serializes an RE session operation from e-MBook: primes RE context,
   * executes `fn()`, and always restores e-MBook server context in `finally`.
   */
  function withReSessionFromEmbook(ctx, reEstId, deps, fn) {
    const options = deps || {};
    const postForm = options.postForm || getPostForm();
    const restoreHeadId = String((ctx && (ctx.estHeadId || ctx.headId)) || '').trim();
    const restoreHeadOrder = String((ctx && ctx.headOrder) || '1').trim() || '1';
    const reHeadId = String(options.headId || restoreHeadId || '').trim();
    const reHeadOrder = String(options.headOrder || restoreHeadOrder || '1').trim() || '1';
    const activityId = String(options.activityId || (ctx && ctx.activityId) || '').trim();

    return withEmbookSessionGuard(
      { estHeadId: restoreHeadId, headOrder: restoreHeadOrder, activityId },
      postForm,
      async () => {
        const rid = String(reEstId || '').trim();
        if (!rid) {
          throw new Error('Missing editable RE ID');
        }
        const reHtml = await postForm('revised_estimation.pro', { estid: rid }, true);
        if (isSessionExpiredPayload(reHtml)) {
          return { ok: false, sessionExpired: true, error: 'Session expired' };
        }
        if (options.mutate && reHeadId) {
          const chHtml = await postForm(
            'change_re_heading.pro',
            { estHeadid: reHeadId, headorderNo: reHeadOrder, issimilarspec: 'F' },
            true
          );
          if (isSessionExpiredPayload(chHtml)) {
            return { ok: false, sessionExpired: true, error: 'Session expired' };
          }
          if (typeof options.onHeadingHtml === 'function') {
            try {
              options.onHeadingHtml(chHtml, { headId: reHeadId, headOrder: reHeadOrder });
            } catch (_hookErr) {}
          }
        }
        return fn();
      }
    );
  }

  // ---------------------------------------------------------------------------
  // Live UI Controller (e-MB ENTRY Inline TBE Bar & Shared Split-Up Modal)
  // ---------------------------------------------------------------------------
  const uiState = {
    activeWorkKey: '',
    workGen: 0,
    reInfoByMainId: new Map(), // reEstMainId -> { reEstId, reLabel, reNumber, approvedList, latestApprovedRe, ... }
    reListInFlight: new Map(), // reEstMainId -> Promise
    tbeByKey: new Map(), // `${reEstId}|${headspecid}` -> normalized TBE details (ok only)
    tbeInFlight: new Map(), // `${reEstId}|${headspecid}` -> Promise
    sanctionedQtyByHeadingKey: new Map(), // `${sourceKind}|${sourceEstId}|${headKey}` -> sanctioned heading bundle
    sanctionedInFlight: new Map(), // `${sourceKind}|${sourceEstId}|${headKey}` -> Promise
    workRatesByKey: new Map(), // headKey -> { rateBySpecId: Map, sourceKind, sourceLabel }
    ratesInFlight: new Map(), // headKey -> Promise
    ratesLoadingHeadKeys: new Set(), // headKeys actively awaiting rate resolution
    emptyRateAttemptsByHeadKey: new Map(), // headKey -> bounded consecutive empty-rate attempt count
    mbookQtysByHeadId: new Map(), // headKey -> Map(headspecid -> qty)
    hydratedReEstIds: new Set(), // reEstIds already hydrated from DB in current workGen
    primedApprovedEstIds: new Set(),
    primedApprovedSpecMapByEstId: new Map(),
    retainedEnteredBySpec: new Map(),
    activeHeadKey: '',
    activeSpecId: '',
    activeReEstId: '',
    phase2InFlightKey: '',
    valuationCache: null,
    tbeInputManualOverride: false,
    busy: false,
    statusText: '',
    statusTone: '',
    lastInputSyncSig: '',
    renderCtx: null,
  };

  let activeObserver = null;
  let syncTimer = null;
  let boundRightPane = null;
  let activeSplitModalHandle = null;
  let syncSeq = 0;

  function getPostForm() {
    return extractor && typeof extractor.postForm === 'function' ? extractor.postForm : null;
  }

  function isSessionErr(err) {
    if (!err) return false;
    const msg = String(err.message || err || '');
    return err.code === 'SESSION_EXPIRED' || err.code === 'NO_TOKEN' || /SESSION_EXPIRED|NO_TOKEN/i.test(msg);
  }

  function clearAllWorkScopedCaches() {
    uiState.reInfoByMainId.clear();
    uiState.tbeByKey.clear();
    uiState.sanctionedQtyByHeadingKey.clear();
    uiState.workRatesByKey.clear();
    uiState.mbookQtysByHeadId.clear();
    uiState.retainedEnteredBySpec.clear();
    uiState.primedApprovedEstIds.clear();
    uiState.primedApprovedSpecMapByEstId.clear();
    uiState.reListInFlight.clear();
    uiState.sanctionedInFlight.clear();
    uiState.tbeInFlight.clear();
    uiState.ratesInFlight.clear();
    uiState.ratesLoadingHeadKeys.clear();
    uiState.emptyRateAttemptsByHeadKey.clear();
    uiState.hydratedReEstIds.clear();
    uiState.activeHeadKey = '';
    uiState.valuationCache = null;
    uiState.phase2InFlightKey = '';
    uiState.tbeInputManualOverride = false;
    uiState.lastInputSyncSig = '';
    uiState.workGen++;
  }

  function invalidateWorkCaches(opts) {
    const o = opts && typeof opts === 'object' ? opts : {};
    const targetHeadId = o.headId || o.estHeadId ? String(o.headId || o.estHeadId).trim() : '';

    if (o.clearRates !== false) {
      if (targetHeadId) {
        uiState.workRatesByKey.delete(targetHeadId);
        uiState.ratesInFlight.delete(targetHeadId);
        uiState.emptyRateAttemptsByHeadKey.delete(targetHeadId);
      } else {
        uiState.workRatesByKey.clear();
        uiState.ratesInFlight.clear();
        uiState.emptyRateAttemptsByHeadKey.clear();
      }
      uiState.hydratedReEstIds.clear();
    }

    if (o.clearSanctioned !== false) {
      if (targetHeadId) {
        const suffix = `|${targetHeadId}`;
        for (const k of Array.from(uiState.sanctionedQtyByHeadingKey.keys())) {
          if (k.endsWith(suffix)) uiState.sanctionedQtyByHeadingKey.delete(k);
        }
        for (const k of Array.from(uiState.sanctionedInFlight.keys())) {
          if (k.endsWith(suffix)) uiState.sanctionedInFlight.delete(k);
        }
      } else {
        uiState.sanctionedQtyByHeadingKey.clear();
        uiState.sanctionedInFlight.clear();
        uiState.primedApprovedEstIds.clear();
        uiState.primedApprovedSpecMapByEstId.clear();
      }
    }

    if (Array.isArray(o.clearMbookHeadIds)) {
      o.clearMbookHeadIds.forEach((hid) => {
        const key = String(hid || '').trim();
        if (key) uiState.mbookQtysByHeadId.delete(key);
      });
    } else if (o.clearMbookHeadIds === true || (o.clearMbook !== false && !targetHeadId)) {
      uiState.mbookQtysByHeadId.clear();
    } else if (targetHeadId && o.clearMbook !== false) {
      uiState.mbookQtysByHeadId.delete(targetHeadId);
    }

    if (o.clearReList) {
      uiState.reInfoByMainId.clear();
      uiState.reListInFlight.clear();
      uiState.tbeByKey.clear();
      uiState.tbeInFlight.clear();
    }

    uiState.valuationCache = null;
    uiState.phase2InFlightKey = '';
    uiState.workGen++;
  }

  function getOrInitSpecTracker(specId, currentSpecTotal) {
    const sid = String(specId || '');
    if (!uiState.retainedEnteredBySpec.has(sid)) {
      uiState.retainedEnteredBySpec.set(sid, {
        newEnteredQty: 0,
        deductedQty: 0,
        pendingPostSaveQty: 0,
        editInitialQty: null,
        editDeltaQty: 0,
        lastFormMode: 'none',
        lastSpecTotal: currentSpecTotal,
        qty: null,
      });
    }
    return uiState.retainedEnteredBySpec.get(sid);
  }

  function getActiveUnDeductedQty(tracker) {
    if (!tracker) return 0;
    if (tracker.lastFormMode === 'new') {
      return Math.max(0, roundQty3((tracker.newEnteredQty || 0) - (tracker.deductedQty || 0)));
    }
    return Math.max(0, roundQty3(tracker.pendingPostSaveQty || 0));
  }

  function getActiveLiveDraftDeltaQty(tracker) {
    if (!tracker) return 0;
    if (tracker.lastFormMode === 'new') return tracker.rawNewQty || 0;
    if (tracker.lastFormMode === 'edit') return tracker.editDeltaQty || 0;
    return 0;
  }

  function updateEnteredQtyTracker(doc, ctx) {
    if (!ctx || !ctx.headspecid) return null;
    const rightPane = doc.querySelector('#pt-slide-right');
    const tracker = getOrInitSpecTracker(ctx.headspecid, ctx.specTotal);
    const extracted = extractEnteredMbookQty(rightPane);
    const prevMode = tracker.lastFormMode || 'none';
    const prevUnDeducted = getActiveUnDeductedQty(tracker);
    const mode = extracted.hasForm ? extracted.mode || 'new' : 'none';

    if (mode === 'new') {
      const signedQty =
        extracted.qty !== null && Number.isFinite(Number(extracted.qty))
          ? roundQty3(extracted.qty)
          : 0;
      const posQty = signedQty > QTY_EPS ? signedQty : 0;
      if (prevMode !== 'new') {
        tracker.deductedQty = 0;
        tracker.pendingPostSaveQty = 0;
      }
      tracker.rawNewQty = signedQty;
      tracker.newEnteredQty = posQty;
      tracker.qty = posQty > QTY_EPS ? posQty : null;
      tracker.editInitialQty = null;
      tracker.editDeltaQty = 0;
    } else if (mode === 'edit') {
      const currEditQty =
        extracted.qty !== null && Number.isFinite(Number(extracted.qty))
          ? roundQty3(extracted.qty)
          : 0;
      if (prevMode !== 'edit' || tracker.editInitialQty === null) {
        tracker.editInitialQty = currEditQty;
      }
      tracker.editDeltaQty = roundQty3(currEditQty - tracker.editInitialQty);
      tracker.rawNewQty = 0;
      tracker.newEnteredQty = 0;
      tracker.qty = null;
    } else {
      if (prevMode === 'new') {
        const specIncreased =
          ctx.specTotal !== null &&
          tracker.lastSpecTotal !== null &&
          ctx.specTotal - tracker.lastSpecTotal > QTY_EPS;
        if (specIncreased) {
          tracker.pendingPostSaveQty = Math.max(
            0,
            roundQty3((tracker.newEnteredQty || 0) - (tracker.deductedQty || 0))
          );
        } else {
          tracker.pendingPostSaveQty = 0;
          tracker.deductedQty = 0;
        }
      }
      tracker.rawNewQty = 0;
      tracker.newEnteredQty = 0;
      tracker.editInitialQty = null;
      tracker.editDeltaQty = 0;
      tracker.qty = tracker.pendingPostSaveQty > QTY_EPS ? tracker.pendingPostSaveQty : null;
    }

    tracker.lastFormMode = mode;
    if (ctx.specTotal !== null) {
      tracker.lastSpecTotal = ctx.specTotal;
    }
    const nextUnDeducted = getActiveUnDeductedQty(tracker);
    if (Math.abs(nextUnDeducted - prevUnDeducted) > QTY_EPS) {
      uiState.tbeInputManualOverride = false;
    }
    return tracker;
  }

  async function ensureReListLoaded(ctx, force) {
    if (!ctx || !ctx.reEstMainId) {
      return {
        ok: true,
        reEstId: '',
        reLabel: '',
        reNumber: null,
        editableList: [],
        approvedList: [],
        latestApprovedRe: null,
      };
    }
    const key = String(ctx.reEstMainId);
    if (force) {
      uiState.reInfoByMainId.delete(key);
    } else if (uiState.reInfoByMainId.has(key)) {
      return uiState.reInfoByMainId.get(key);
    }
    if (uiState.reListInFlight.has(key)) {
      return uiState.reListInFlight.get(key);
    }
    const postForm = getPostForm();
    if (!postForm) return { ok: false, error: 'HTTP client unavailable' };

    const p = (async () => {
      try {
        const resolved = await withEmbookSessionGuard(ctx, postForm, async () => {
          const html = await postForm('showReList.pro', { estMainId: key }, true);
          const listRes = parseReListEditableEstimate(html);
          if (
            !listRes.ok ||
            listRes.reEstId ||
            !listRes.needsBasicCheck ||
            listRes.candidates.length === 0
          ) {
            return listRes;
          }
          const approvedList = Array.isArray(listRes.approvedList) ? listRes.approvedList : [];
          const latestApprovedRe = listRes.latestApprovedRe || null;
          for (let i = 0; i < listRes.candidates.length; i++) {
            const cand = listRes.candidates[i];
            const basicHtml = await postForm(
              'revised_estimation_basic_details.pro',
              { estid: cand.reEstId },
              true
            );
            const check = parseReBasicDetailsEditable(basicHtml);
            if (check.sessionExpired) {
              return {
                ok: false,
                sessionExpired: true,
                error: 'Session expired',
                editableList: [],
                approvedList,
                latestApprovedRe,
              };
            }
            if (check.editable) {
              return {
                ok: true,
                reEstId: cand.reEstId,
                reLabel: cand.reLabel,
                reNumber: cand.reNumber,
                editableList: [cand],
                approvedList,
                latestApprovedRe,
              };
            }
          }
          return {
            ok: true,
            reEstId: '',
            reLabel: '',
            reNumber: null,
            editableList: [],
            approvedList,
            latestApprovedRe,
          };
        });
        if (resolved && resolved.ok) {
          uiState.reInfoByMainId.set(key, resolved);
        }
        return resolved;
      } catch (err) {
        return {
          ok: false,
          sessionExpired: isSessionErr(err),
          error: isSessionErr(err) ? 'Session expired' : String((err && err.message) || err),
        };
      } finally {
        uiState.reListInFlight.delete(key);
      }
    })();

    uiState.reListInFlight.set(key, p);
    return p;
  }

  function getSanctionedSource(ctx, reInfo) {
    if (reInfo && reInfo.latestApprovedRe && reInfo.latestApprovedRe.reEstId) {
      return {
        sourceKind: 'approved_re',
        sourceLabel: reInfo.latestApprovedRe.reLabel || 'RE',
        sourceEstId: String(reInfo.latestApprovedRe.reEstId),
      };
    }
    if (ctx && ctx.dprEstId) {
      return {
        sourceKind: 'dpr',
        sourceLabel: 'DPR',
        sourceEstId: String(ctx.dprEstId),
      };
    }
    return null;
  }

  function getSanctionedCacheKey(ctx, reInfo) {
    const src = getSanctionedSource(ctx, reInfo);
    if (!src) return '';
    const headKey = String((ctx && (ctx.estHeadId || ctx.headOrder)) || 'default').trim() || 'default';
    return `${src.sourceKind}|${src.sourceEstId}|${headKey}`;
  }

  function getHeadKey(ctxOrTab) {
    return String(
      (ctxOrTab && (ctxOrTab.estHeadId || ctxOrTab.headId || ctxOrTab.headOrder)) || 'default'
    ).trim() || 'default';
  }

  function extractRatesFromReItems(items) {
    const rateBySpecId = new Map();
    if (!Array.isArray(items)) return rateBySpecId;
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      if (!it || !it.headspecid) continue;
      const sid = String(it.headspecid).trim();
      let rate = null;
      if (it.rate !== null && it.rate !== undefined && it.rate !== '' && Number.isFinite(Number(it.rate))) {
        rate = Number(it.rate);
      } else if (reBatch && typeof reBatch.parseUnitRateNumber === 'function') {
        rate = reBatch.parseUnitRateNumber(it.rateText);
      }
      if (rate !== null && Number.isFinite(rate)) {
        rateBySpecId.set(sid, rate);
      }
    }
    return rateBySpecId;
  }

  async function tryGetCachedEditableReRates(reEstId, headId) {
    const rid = String(reEstId || '').trim();
    const hid = String(headId || '').trim();
    if (!rid || !hid || !reBatch) return null;
    if (!uiState.hydratedReEstIds.has(rid) && typeof reBatch.hydrateReHelperCacheFromDb === 'function') {
      uiState.hydratedReEstIds.add(rid);
      try {
        await reBatch.hydrateReHelperCacheFromDb({ reEstId: rid });
      } catch (_e) {
        // Best-effort DB hydration
      }
    }
    if (typeof reBatch.getCachedHeadingSpecSnapshot !== 'function') return null;
    const snap = reBatch.getCachedHeadingSpecSnapshot(rid, hid);
    if (!snap || !Array.isArray(snap.items) || snap.items.length === 0) return null;
    const rateBySpecId = extractRatesFromReItems(snap.items);
    return rateBySpecId.size > 0 ? rateBySpecId : null;
  }

  function mergeRateMapsInPriority(layers) {
    const merged = new Map();
    let primarySourceKind = '';
    let primarySourceLabel = 'Rate N/A';
    for (let i = 0; i < layers.length; i++) {
      const layer = layers[i];
      if (!layer || !(layer.rateMap instanceof Map) || layer.rateMap.size === 0) continue;
      if (!primarySourceKind) {
        primarySourceKind = layer.sourceKind;
        primarySourceLabel = layer.sourceLabel;
      }
      layer.rateMap.forEach((rate, sid) => {
        if (!merged.has(sid) && Number.isFinite(Number(rate))) {
          merged.set(sid, Number(rate));
        }
      });
    }
    return {
      rateBySpecId: merged,
      sourceKind: primarySourceKind,
      sourceLabel: merged.size > 0 ? primarySourceLabel : 'Rate N/A',
    };
  }

  async function loadApprovedEstHeadingSpecs(estId, ctx, postForm, docSpecIds, sessionPrimeMap) {
    const targetEstId = String(estId || '').trim();
    const qtyMap = new Map();
    const rateMap = new Map();
    if (!targetEstId || !reBatch || typeof reBatch.parseApprovedDprSpecsHtml !== 'function') {
      return { ok: true, qtyMap, rateMap, headings: [] };
    }
    const specIdSet = Array.isArray(docSpecIds) && docSpecIds.length > 0 ? new Set(docSpecIds.map(String)) : null;

    let parsedPrime = sessionPrimeMap instanceof Map ? sessionPrimeMap.get(targetEstId) || null : null;
    if (!parsedPrime) {
      const primeHtml = await postForm('approvedEstimationView.pro', { estId: targetEstId }, true);
      if (isSessionExpiredPayload(primeHtml)) {
        return { ok: false, sessionExpired: true, error: 'Session expired', qtyMap, rateMap, headings: [] };
      }
      parsedPrime = reBatch.parseApprovedDprSpecsHtml(primeHtml);
      if (parsedPrime && parsedPrime.sessionExpired) {
        return { ok: false, sessionExpired: true, error: 'Session expired', qtyMap, rateMap, headings: [] };
      }
      if (sessionPrimeMap instanceof Map && parsedPrime && parsedPrime.ok) {
        sessionPrimeMap.set(targetEstId, parsedPrime);
      }
    }

    const primeQtyMap = parsedPrime && parsedPrime.dprQtyBySpecId instanceof Map ? parsedPrime.dprQtyBySpecId : new Map();
    const primeRateMap = parsedPrime && parsedPrime.rateBySpecId instanceof Map ? parsedPrime.rateBySpecId : new Map();
    const primeHeadings = parsedPrime && Array.isArray(parsedPrime.headings) ? parsedPrime.headings : [];
    const headOrderStr = String((ctx && ctx.headOrder) || '1').trim() || '1';
    const hasTargetHeadInPrime =
      !ctx ||
      !ctx.estHeadId ||
      primeHeadings.length === 0 ||
      primeHeadings.some(
        (h) =>
          h &&
          ((h.headId && String(h.headId) === String(ctx.estHeadId)) ||
            (headOrderStr && String(h.headOrder || '').trim().toLowerCase() === headOrderStr.toLowerCase()))
      );
    const primeMatchesDoc =
      !specIdSet ||
      Array.from(specIdSet).some((sid) => primeQtyMap.has(sid) || primeRateMap.has(sid));

    if (
      (primeQtyMap.size > 0 || primeRateMap.size > 0) &&
      (headOrderStr === '1' || !(ctx && ctx.estHeadId)) &&
      primeMatchesDoc
    ) {
      primeQtyMap.forEach((val, sid) => qtyMap.set(String(sid), roundQty3(val)));
      primeRateMap.forEach((val, sid) => {
        if (Number.isFinite(Number(val))) rateMap.set(String(sid), Number(val));
      });
    }

    const absorbParsed = (parsed) => {
      if (!parsed || !parsed.ok) return;
      if (parsed.dprQtyBySpecId instanceof Map) {
        parsed.dprQtyBySpecId.forEach((val, sid) => qtyMap.set(String(sid), roundQty3(val)));
      }
      if (parsed.rateBySpecId instanceof Map) {
        parsed.rateBySpecId.forEach((val, sid) => {
          if (Number.isFinite(Number(val))) rateMap.set(String(sid), Number(val));
        });
      }
    };

    if (qtyMap.size === 0 && rateMap.size === 0 && ctx && ctx.estHeadId && hasTargetHeadInPrime) {
      const fetchHead = async (headIdToFetch) => {
        const headHtml = await postForm(
          'showApprovedHeadSpecs.pro',
          { estId: targetEstId, estHeadId: headIdToFetch },
          true
        );
        if (isSessionExpiredPayload(headHtml)) {
          return { ok: false, sessionExpired: true, error: 'Session expired' };
        }
        const parsedHead = reBatch.parseApprovedDprSpecsHtml(headHtml);
        if (parsedHead && parsedHead.sessionExpired) {
          return { ok: false, sessionExpired: true, error: 'Session expired' };
        }
        return parsedHead || { ok: true };
      };

      const firstParsed = await fetchHead(ctx.estHeadId);
      if (firstParsed && firstParsed.sessionExpired) {
        return { ok: false, sessionExpired: true, error: 'Session expired', qtyMap, rateMap, headings: primeHeadings };
      }
      absorbParsed(firstParsed);

      if (qtyMap.size === 0 && rateMap.size === 0 && primeHeadings.length > 0) {
        const matchedHeading = primeHeadings.find(
          (h) =>
            h &&
            h.headId &&
            String(h.headId) !== String(ctx.estHeadId) &&
            String(h.headOrder || '').trim().toLowerCase() === headOrderStr.toLowerCase()
        );
        if (matchedHeading) {
          const retryParsed = await fetchHead(matchedHeading.headId);
          if (retryParsed && retryParsed.sessionExpired) {
            return { ok: false, sessionExpired: true, error: 'Session expired', qtyMap, rateMap, headings: primeHeadings };
          }
          absorbParsed(retryParsed);
        }
      }
    }

    return { ok: true, qtyMap, rateMap, headings: primeHeadings };
  }

  async function loadFirstNonEmptyApprovedSpecs(estIds, ctx, postForm, docSpecIds, sessionPrimeMap) {
    const list = Array.isArray(estIds) ? estIds.filter(Boolean) : [];
    for (let i = 0; i < list.length; i++) {
      const res = await loadApprovedEstHeadingSpecs(list[i], ctx, postForm, docSpecIds, sessionPrimeMap);
      if (!res.ok) return res;
      if (res.qtyMap.size > 0 || res.rateMap.size > 0) {
        return { ...res, usedEstId: list[i] };
      }
    }
    return { ok: true, qtyMap: new Map(), rateMap: new Map(), headings: [], usedEstId: list[0] || '' };
  }

  async function fetchEditableReHeadingRates(reEstId, ctx, postForm, rePrimedSet) {
    const rid = String(reEstId || '').trim();
    const headId = String((ctx && ctx.estHeadId) || '').trim();
    const headOrder = String((ctx && ctx.headOrder) || '1').trim() || '1';
    if (!rid || !reBatch || typeof reBatch.extractReSpecItems !== 'function' || typeof DOMParser === 'undefined') {
      return { ok: true, rateMap: new Map() };
    }
    if (!rePrimedSet || !rePrimedSet.has(rid)) {
      const reHtml = await postForm('revised_estimation.pro', { estid: rid }, true);
      if (isSessionExpiredPayload(reHtml)) {
        return { ok: false, sessionExpired: true, error: 'Session expired', rateMap: new Map() };
      }
      if (rePrimedSet) rePrimedSet.add(rid);
    }
    let specHtml = '';
    if (headId) {
      specHtml = await postForm(
        'change_re_heading.pro',
        { estHeadid: headId, headorderNo: headOrder, issimilarspec: 'F' },
        true
      );
      if (isSessionExpiredPayload(specHtml)) {
        return { ok: false, sessionExpired: true, error: 'Session expired', rateMap: new Map() };
      }
    }
    if (!specHtml) return { ok: true, rateMap: new Map() };
    const parsedDoc = parseHtmlDoc(specHtml);
    if (!parsedDoc) return { ok: true, rateMap: new Map() };
    const extracted = reBatch.extractReSpecItems(parsedDoc);
    const rateMap = extractRatesFromReItems(extracted && extracted.items);
    if (rateMap.size === 0 && typeof parsedDoc.querySelectorAll === 'function') {
      const nodes = Array.from(
        parsedDoc.querySelectorAll('td[onclick*="re_to_be_executed"], tr[onclick*="re_to_be_executed"]')
      );
      for (let i = 0; i < nodes.length; i++) {
        const node = nodes[i];
        const oc = node.getAttribute('onclick') || '';
        const sid =
          typeof reBatch.parseHeadSpecIdFromOnclick === 'function'
            ? reBatch.parseHeadSpecIdFromOnclick(oc)
            : (oc.match(/re_to_be_executed\(\s*['"]?(\d+)['"]?/) || [])[1] || '';
        if (!sid || rateMap.has(sid)) continue;
        const trTop =
          String(node.tagName || '').toUpperCase() === 'TR'
            ? node
            : typeof node.closest === 'function'
            ? node.closest('tr')
            : null;
        let cur = trTop ? trTop.nextElementSibling : null;
        let trBottom = null;
        while (cur) {
          const cls = String(cur.className || '');
          if (/\bpt-sp-top\b/.test(cls)) break;
          if (/\bpt-sp-bottom\b/.test(cls)) {
            trBottom = cur;
            break;
          }
          cur = cur.nextElementSibling;
        }
        if (!trBottom) continue;
        const tds = Array.from(trBottom.querySelectorAll('td'));
        let rate = null;
        if (tds[1] && typeof reBatch.parseUnitRateNumber === 'function') {
          rate = reBatch.parseUnitRateNumber(tds[1].textContent);
        } else if (typeof reBatch.parseUnitRateNumber === 'function') {
          const mRate = cleanSingleLine(trBottom.textContent).match(/@\s*([+-]?[\d,.]+)/);
          if (mRate && mRate[1]) rate = reBatch.parseUnitRateNumber(mRate[1]);
        }
        if (rate !== null && Number.isFinite(rate)) {
          rateMap.set(String(sid), rate);
        }
      }
    }
    return {
      ok: true,
      rateMap,
    };
  }

  async function ensureHeadingSanctionedAndRates(ctx, reInfo, force, docSpecIds) {
    const src = getSanctionedSource(ctx, reInfo);
    const headKey = getHeadKey(ctx);
    const cacheKey = getSanctionedCacheKey(ctx, reInfo);
    const editableReId = reInfo && reInfo.reEstId ? String(reInfo.reEstId).trim() : '';

    if (force) {
      if (cacheKey) uiState.sanctionedQtyByHeadingKey.delete(cacheKey);
      uiState.workRatesByKey.delete(headKey);
      uiState.emptyRateAttemptsByHeadKey.delete(headKey);
    }

    const cachedSanctioned = cacheKey ? uiState.sanctionedQtyByHeadingKey.get(cacheKey) || null : null;
    const cachedRates = uiState.workRatesByKey.get(headKey) || null;
    const hasUsableCachedRates = Boolean(
      cachedRates && cachedRates.rateBySpecId instanceof Map && cachedRates.rateBySpecId.size > 0
    );
    const needSanctioned = Boolean(src && !cachedSanctioned);
    const emptyRateAttempts = force ? 0 : uiState.emptyRateAttemptsByHeadKey.get(headKey) || 0;
    let needRates = !hasUsableCachedRates && emptyRateAttempts < 2;

    let cachedReRates = null;
    if (needRates && editableReId && ctx && ctx.estHeadId) {
      cachedReRates = await tryGetCachedEditableReRates(editableReId, ctx.estHeadId);
      if (cachedReRates && cachedReRates.size > 0 && !needSanctioned) {
        const rateBundle = {
          rateBySpecId: cachedReRates,
          sourceKind: 'editable_re',
          sourceLabel: 'RE Rate',
        };
        uiState.workRatesByKey.set(headKey, rateBundle);
        uiState.emptyRateAttemptsByHeadKey.delete(headKey);
        needRates = false;
      }
    }

    if (!needSanctioned && !needRates) {
      return {
        sanctioned: cachedSanctioned || {
          ok: true,
          sourceKind: '',
          sourceLabel: '',
          sourceEstId: '',
          estHeadId: (ctx && ctx.estHeadId) || '',
          isExtraHead: Boolean(ctx && ctx.isExtraHead),
          qtyBySpecId: new Map(),
          dprQtyBySpecId: new Map(),
        },
        rates: uiState.workRatesByKey.get(headKey) || {
          rateBySpecId: new Map(),
          sourceKind: '',
          sourceLabel: 'Rate N/A',
        },
      };
    }

    if (cacheKey && uiState.sanctionedInFlight.has(cacheKey)) {
      const sRes = await uiState.sanctionedInFlight.get(cacheKey);
      if (sRes && sRes.sanctioned) return sRes;
      return {
        sanctioned:
          (sRes && sRes.sanctionedBundle) ||
          sRes || { ok: false, error: 'Failed', qtyBySpecId: new Map(), dprQtyBySpecId: new Map() },
        rates:
          (sRes && sRes.mergedRates) ||
          uiState.workRatesByKey.get(headKey) || {
            rateBySpecId: new Map(),
            sourceKind: '',
            sourceLabel: 'Rate N/A',
          },
      };
    }

    const postForm = getPostForm();
    if (!postForm) {
      return {
        sanctioned: { ok: false, error: 'HTTP client unavailable' },
        rates: { rateBySpecId: new Map(), sourceKind: '', sourceLabel: 'Rate N/A' },
      };
    }

    const startGen = uiState.workGen;
    const addedRateLoading = needRates && !uiState.ratesLoadingHeadKeys.has(headKey);
    if (addedRateLoading) {
      uiState.ratesLoadingHeadKeys.add(headKey);
    }
    const p = (async () => {
      try {
        return await withEmbookSessionGuard(ctx, postForm, async () => {
          const sessionPrimeMap = uiState.primedApprovedSpecMapByEstId;
          const rePrimedSet = new Set();
          const qtyBySpecId = new Map();
          const dprQtyBySpecId = new Map();
          let approvedReRates = new Map();
          let dprRates = new Map();
          let editableReRates = cachedReRates || new Map();

          if (src && !(src.sourceKind === 'dpr' && ctx && ctx.isExtraHead)) {
            if (src.sourceKind === 'approved_re') {
              const primary = await loadApprovedEstHeadingSpecs(
                src.sourceEstId,
                ctx,
                postForm,
                docSpecIds,
                sessionPrimeMap
              );
              if (!primary.ok) {
                return { ok: false, sessionExpired: primary.sessionExpired, error: primary.error };
              }
              primary.qtyMap.forEach((val, sid) => qtyBySpecId.set(sid, val));
              approvedReRates = primary.rateMap;

              const approvedHasTargetHead =
                !Array.isArray(primary.headings) ||
                primary.headings.length === 0 ||
                primary.headings.some(
                  (h) =>
                    h &&
                    ((ctx && ctx.estHeadId && String(h.headId) === String(ctx.estHeadId)) ||
                      (ctx &&
                        ctx.headOrder &&
                        String(h.headOrder || '').trim().toLowerCase() ===
                          String(ctx.headOrder).trim().toLowerCase()))
                );

              if (
                qtyBySpecId.size === 0 &&
                !(ctx && ctx.isExtraHead) &&
                approvedHasTargetHead &&
                reBatch &&
                typeof reBatch.parseReDeviationStatementHtml === 'function'
              ) {
                const devHtml = await postForm(
                  're_deviation_statement.pro',
                  { estid: src.sourceEstId, estHeadId: (ctx && ctx.estHeadId) || '' },
                  true
                );
                const devParsed = reBatch.parseReDeviationStatementHtml(devHtml);
                if (devParsed && devParsed.sessionExpired) {
                  return { ok: false, sessionExpired: true, error: 'Session expired' };
                }
                if (devParsed && devParsed.ok && Array.isArray(devParsed.items)) {
                  for (let i = 0; i < devParsed.items.length; i++) {
                    const row = devParsed.items[i];
                    if (!row || !row.headspecid) continue;
                    const sid = String(row.headspecid);
                    const val =
                      row.reTotalQty !== null && row.reTotalQty !== undefined ? row.reTotalQty : row.dprQty;
                    if (val !== null && val !== undefined) qtyBySpecId.set(sid, roundQty3(val));
                    if (row.dprQty !== null && row.dprQty !== undefined) dprQtyBySpecId.set(sid, roundQty3(row.dprQty));
                  }
                }
              }
            }

            const dprCandidates =
              Array.isArray(ctx && ctx.dprEstIds) && ctx.dprEstIds.length > 0
                ? ctx.dprEstIds
                : ctx && ctx.dprEstId
                ? [ctx.dprEstId]
                : [];
            const needDprFetch =
              dprCandidates.length > 0 &&
              !ctx.isExtraHead &&
              (src.sourceKind === 'dpr' || dprQtyBySpecId.size === 0 || needRates);

            if (needDprFetch) {
              const dprRes = await loadFirstNonEmptyApprovedSpecs(
                dprCandidates,
                ctx,
                postForm,
                docSpecIds,
                sessionPrimeMap
              );
              if (!dprRes.ok && dprRes.sessionExpired) {
                return { ok: false, sessionExpired: true, error: dprRes.error };
              }
              if (dprRes.ok) {
                dprRes.qtyMap.forEach((val, sid) => {
                  dprQtyBySpecId.set(sid, val);
                  if (src.sourceKind === 'dpr') qtyBySpecId.set(sid, val);
                });
                dprRates = dprRes.rateMap;
              }
            }
          }

          if (editableReId && editableReRates.size === 0 && needRates) {
            if (!cachedReRates && ctx && ctx.estHeadId) {
              cachedReRates = await tryGetCachedEditableReRates(editableReId, ctx.estHeadId);
            }
            if (cachedReRates && cachedReRates.size > 0) {
              editableReRates = cachedReRates;
            } else {
              const reRateRes = await fetchEditableReHeadingRates(editableReId, ctx, postForm, rePrimedSet);
              if (!reRateRes.ok && reRateRes.sessionExpired) {
                return { ok: false, sessionExpired: true, error: reRateRes.error };
              }
              if (reRateRes.ok) editableReRates = reRateRes.rateMap;
            }
          }

          const sanctionedBundle = {
            ok: true,
            sourceKind: src ? src.sourceKind : '',
            sourceLabel: src ? src.sourceLabel : '',
            sourceEstId: src ? src.sourceEstId : '',
            estHeadId: (ctx && ctx.estHeadId) || '',
            isExtraHead: Boolean(ctx && ctx.isExtraHead),
            qtyBySpecId,
            dprQtyBySpecId,
          };

          const mergedRates = mergeRateMapsInPriority([
            {
              rateMap: editableReRates,
              sourceKind: 'editable_re',
              sourceLabel: 'RE Rate',
            },
            {
              rateMap: approvedReRates,
              sourceKind: 'approved_re',
              sourceLabel:
                reInfo && reInfo.latestApprovedRe && reInfo.latestApprovedRe.reLabel
                  ? `${reInfo.latestApprovedRe.reLabel} Rate`
                  : 'RE Rate',
            },
            {
              rateMap: dprRates,
              sourceKind: 'dpr',
              sourceLabel: 'DPR Rate',
            },
          ]);

          return { ok: true, sanctionedBundle, mergedRates };
        });
      } catch (err) {
        return {
          ok: false,
          sessionExpired: isSessionErr(err),
          error: isSessionErr(err) ? 'Session expired' : String((err && err.message) || err),
        };
      } finally {
        if (cacheKey) uiState.sanctionedInFlight.delete(cacheKey);
        if (addedRateLoading) uiState.ratesLoadingHeadKeys.delete(headKey);
      }
    })();

    if (cacheKey) uiState.sanctionedInFlight.set(cacheKey, p);
    const result = await p;
    if (uiState.workGen !== startGen) {
      return {
        sanctioned: { ok: false, aborted: true, qtyBySpecId: new Map(), dprQtyBySpecId: new Map() },
        rates: { rateBySpecId: new Map(), sourceKind: '', sourceLabel: 'Rate N/A' },
      };
    }
    if (!result || !result.ok) {
      return {
        sanctioned: result || { ok: false, error: 'Failed' },
        rates: { rateBySpecId: new Map(), sourceKind: '', sourceLabel: 'Rate N/A' },
      };
    }
    if (cacheKey && (result.sanctionedBundle.qtyBySpecId.size > 0 || result.sanctionedBundle.isExtraHead)) {
      uiState.sanctionedQtyByHeadingKey.set(cacheKey, result.sanctionedBundle);
    }
    if (
      result.mergedRates &&
      result.mergedRates.rateBySpecId instanceof Map &&
      result.mergedRates.rateBySpecId.size > 0
    ) {
      uiState.workRatesByKey.set(headKey, result.mergedRates);
      uiState.emptyRateAttemptsByHeadKey.delete(headKey);
    } else if (needRates) {
      uiState.emptyRateAttemptsByHeadKey.set(headKey, emptyRateAttempts + 1);
    }
    return {
      sanctioned: result.sanctionedBundle,
      rates: result.mergedRates || { rateBySpecId: new Map(), sourceKind: '', sourceLabel: 'Rate N/A' },
    };
  }

  async function ensureHeadingSanctionedQtysLoaded(ctx, reInfo, force, docSpecIds) {
    const combined = await ensureHeadingSanctionedAndRates(ctx, reInfo, force, docSpecIds);
    return combined.sanctioned;
  }

  function hasNonZeroMeasuredQtys(qtyMap) {
    if (!(qtyMap instanceof Map) || qtyMap.size === 0) return false;
    for (const q of qtyMap.values()) {
      if (Math.abs(Number(q) || 0) > QTY_EPS) return true;
    }
    return false;
  }

  function tabNeedsPhase2(headKey) {
    if (!uiState.mbookQtysByHeadId.has(headKey)) return true;
    return hasNonZeroMeasuredQtys(uiState.mbookQtysByHeadId.get(headKey)) && !uiState.workRatesByKey.has(headKey);
  }

  async function runPhase2BackgroundValuation(doc, ctx, reInfo) {
    const tabs = ctx && Array.isArray(ctx.headingTabs) ? ctx.headingTabs : [];
    if (tabs.length <= 1) return;
    const activeHeadKey = getHeadKey(ctx);
    const missingTabs = tabs.filter((tab) => {
      const k = getHeadKey(tab);
      return k !== activeHeadKey && tabNeedsPhase2(k);
    });
    if (missingTabs.length === 0) return;

    const startGen = uiState.workGen;
    const phase2StartHeadKey = uiState.activeHeadKey || activeHeadKey;
    const isPhase2Cancelled = () =>
      uiState.workGen !== startGen ||
      Boolean(uiState.activeHeadKey && uiState.activeHeadKey !== phase2StartHeadKey);
    const phase2Key = `${startGen}|${uiState.activeWorkKey}|${phase2StartHeadKey}`;
    if (uiState.phase2InFlightKey === phase2Key) return;

    const postForm = getPostForm();
    if (!postForm) return;

    uiState.phase2InFlightKey = phase2Key;
    const editableReId = reInfo && reInfo.reEstId ? String(reInfo.reEstId).trim() : '';
    const approvedReId =
      reInfo && reInfo.latestApprovedRe && reInfo.latestApprovedRe.reEstId
        ? String(reInfo.latestApprovedRe.reEstId).trim()
        : '';
    const dprCandidates =
      Array.isArray(ctx && ctx.dprEstIds) && ctx.dprEstIds.length > 0
        ? ctx.dprEstIds
        : ctx && ctx.dprEstId
        ? [ctx.dprEstId]
        : [];

    for (let i = 0; i < missingTabs.length; i++) {
      if (isPhase2Cancelled()) {
        if (uiState.phase2InFlightKey === phase2Key) uiState.phase2InFlightKey = '';
        return;
      }
      const tab = missingTabs[i];
      const k = getHeadKey(tab);
      if (!uiState.workRatesByKey.has(k) && editableReId && tab.estHeadId) {
        const cachedRates = await tryGetCachedEditableReRates(editableReId, tab.estHeadId);
        if (isPhase2Cancelled()) {
          if (uiState.phase2InFlightKey === phase2Key) uiState.phase2InFlightKey = '';
          return;
        }
        if (cachedRates && cachedRates.size > 0) {
          uiState.workRatesByKey.set(k, {
            rateBySpecId: cachedRates,
            sourceKind: 'editable_re',
            sourceLabel: 'RE Rate',
          });
        }
      }
    }

    const stillMissing = tabs.filter((tab) => {
      const k = getHeadKey(tab);
      return k !== activeHeadKey && k !== uiState.activeHeadKey && tabNeedsPhase2(k);
    });
    if (stillMissing.length === 0) {
      if (uiState.phase2InFlightKey === phase2Key) uiState.phase2InFlightKey = '';
      if (!isPhase2Cancelled() && isEmbookWorkspaceActive(doc)) {
        refreshTotalsBar(doc, resolveEmbookContext(doc), reInfo);
      }
      return;
    }

    try {
      await withEmbookSessionGuard(ctx, postForm, async () => {
        const sessionPrimeMap = uiState.primedApprovedSpecMapByEstId;
        const rePrimedSet = new Set();

        for (let i = 0; i < stillMissing.length; i++) {
          if (isPhase2Cancelled()) return { ok: false, aborted: true };
          const tab = stillMissing[i];
          const k = getHeadKey(tab);
          if (k === uiState.activeHeadKey) continue;
          const tabCtx = {
            activityId: tab.activityId || ctx.activityId,
            estHeadId: tab.estHeadId,
            headOrder: tab.headOrder || '1',
            isExtraHead: Boolean(tab.isExtraHead),
            dprEstId: ctx.dprEstId,
            dprEstIds: ctx.dprEstIds,
          };

          if (
            !uiState.mbookQtysByHeadId.has(k) &&
            reBatch &&
            typeof reBatch.parseEmbookSpecTotalsHtml === 'function' &&
            tabCtx.activityId &&
            tabCtx.estHeadId
          ) {
            try {
              const mbHtml = await postForm(
                'embookAE_pending_head.pro',
                { activityid: tabCtx.activityId, headOrder: tabCtx.headOrder, estHeadId: tabCtx.estHeadId },
                true
              );
              if (isPhase2Cancelled()) return { ok: false, aborted: true };
              const parsedMb = reBatch.parseEmbookSpecTotalsHtml(mbHtml);
              if (parsedMb && parsedMb.sessionExpired) {
                return { ok: false, sessionExpired: true, error: 'Session expired' };
              }
              if (parsedMb && parsedMb.ok && parsedMb.totalsBySpecId instanceof Map) {
                uiState.mbookQtysByHeadId.set(k, parsedMb.totalsBySpecId);
              }
            } catch (mbErr) {
              if (isSessionErr(mbErr)) {
                return { ok: false, sessionExpired: true, error: 'Session expired' };
              }
              if (!uiState.mbookQtysByHeadId.has(k)) {
                uiState.mbookQtysByHeadId.set(k, new Map());
              }
            }
          }

          if (isPhase2Cancelled()) return { ok: false, aborted: true };
          const tabQtys = uiState.mbookQtysByHeadId.get(k);
          const hasNonZeroMeasured = Boolean(
            tabQtys && Array.from(tabQtys.values()).some((q) => Math.abs(Number(q) || 0) > QTY_EPS)
          );
          if (!uiState.workRatesByKey.has(k) && hasNonZeroMeasured) {
            let reMap = new Map();
            let appReMap = new Map();
            let dprMap = new Map();

            const hasUncoveredMeasured = (maps) => {
              if (!(tabQtys instanceof Map)) return true;
              let uncovered = false;
              tabQtys.forEach((q, sid) => {
                if (uncovered || Math.abs(Number(q) || 0) <= QTY_EPS) return;
                const keySid = String(sid);
                if (!maps.some((m) => m instanceof Map && m.has(keySid))) {
                  uncovered = true;
                }
              });
              return uncovered;
            };

            if (editableReId) {
              if (isPhase2Cancelled()) return { ok: false, aborted: true };
              const reRes = await fetchEditableReHeadingRates(editableReId, tabCtx, postForm, rePrimedSet);
              if (isPhase2Cancelled()) return { ok: false, aborted: true };
              if (!reRes.ok && reRes.sessionExpired) {
                return { ok: false, sessionExpired: true, error: 'Session expired' };
              }
              if (reRes.ok) reMap = reRes.rateMap;
            }
            if (approvedReId && hasUncoveredMeasured([reMap])) {
              if (isPhase2Cancelled()) return { ok: false, aborted: true };
              const appRes = await loadApprovedEstHeadingSpecs(
                approvedReId,
                tabCtx,
                postForm,
                null,
                sessionPrimeMap
              );
              if (isPhase2Cancelled()) return { ok: false, aborted: true };
              if (!appRes.ok && appRes.sessionExpired) {
                return { ok: false, sessionExpired: true, error: 'Session expired' };
              }
              if (appRes.ok) appReMap = appRes.rateMap;
            }
            if (dprCandidates.length > 0 && !tabCtx.isExtraHead && hasUncoveredMeasured([reMap, appReMap])) {
              if (isPhase2Cancelled()) return { ok: false, aborted: true };
              const dprRes = await loadFirstNonEmptyApprovedSpecs(
                dprCandidates,
                tabCtx,
                postForm,
                null,
                sessionPrimeMap
              );
              if (isPhase2Cancelled()) return { ok: false, aborted: true };
              if (!dprRes.ok && dprRes.sessionExpired) {
                return { ok: false, sessionExpired: true, error: 'Session expired' };
              }
              if (dprRes.ok) dprMap = dprRes.rateMap;
            }

            const merged = mergeRateMapsInPriority([
              { rateMap: reMap, sourceKind: 'editable_re', sourceLabel: 'RE Rate' },
              {
                rateMap: appReMap,
                sourceKind: 'approved_re',
                sourceLabel:
                  reInfo && reInfo.latestApprovedRe && reInfo.latestApprovedRe.reLabel
                    ? `${reInfo.latestApprovedRe.reLabel} Rate`
                    : 'RE Rate',
              },
              { rateMap: dprMap, sourceKind: 'dpr', sourceLabel: 'DPR Rate' },
            ]);
            if (merged && merged.rateBySpecId instanceof Map && merged.rateBySpecId.size > 0) {
              uiState.workRatesByKey.set(k, merged);
            }
          }
        }
        return { ok: true };
      });
    } finally {
      if (uiState.phase2InFlightKey === phase2Key) {
        uiState.phase2InFlightKey = '';
      }
    }

    if (!isPhase2Cancelled() && isEmbookWorkspaceActive(doc)) {
      refreshTotalsBar(doc, resolveEmbookContext(doc), reInfo);
    }
  }

  async function ensureSpecRemarkFetched(ctx, remarkEstId, editable, postForm, force) {
    const remarksApi = getReRemarks();
    if (!remarksApi || typeof remarksApi.fetchRemark !== 'function' || !remarkEstId || !ctx || !ctx.headspecid) {
      return;
    }
    const cached =
      !force && typeof remarksApi.getCachedRemark === 'function'
        ? remarksApi.getCachedRemark(remarkEstId, ctx.headspecid)
        : null;
    if (cached && cached.known) return;
    try {
      await remarksApi.fetchRemark({
        estId: remarkEstId,
        sid: ctx.headspecid,
        editable,
        postForm,
        force: Boolean(force),
        sessionRunner: (opts, fn) =>
          withReSessionFromEmbook(
            ctx,
            (opts && (opts.estMainId || opts.estId)) || remarkEstId,
            { postForm, mutate: false },
            fn
          ),
      });
    } catch (_remarkErr) {}
  }

  async function loadTbeForSpec(ctx, reInfo, force) {
    if (!ctx || !ctx.headspecid || !reInfo) return null;
    const editableEstId = reInfo.reEstId || '';
    const readonlyEstId =
      !editableEstId && reInfo.latestApprovedRe && reInfo.latestApprovedRe.reEstId
        ? reInfo.latestApprovedRe.reEstId
        : '';
    if (!editableEstId && !readonlyEstId) return null;
    if (!editableEstId) {
      const postForm = getPostForm();
      if (postForm) {
        await ensureSpecRemarkFetched(ctx, readonlyEstId, false, postForm, Boolean(force));
      }
      return null;
    }
    const key = `${editableEstId}|${ctx.headspecid}`;
    if (force) {
      uiState.tbeByKey.delete(key);
    } else if (uiState.tbeByKey.has(key)) {
      const postForm = getPostForm();
      if (postForm) {
        await ensureSpecRemarkFetched(ctx, editableEstId, true, postForm, false);
      }
      return uiState.tbeByKey.get(key);
    }
    if (uiState.tbeInFlight.has(key)) {
      return uiState.tbeInFlight.get(key);
    }
    const postForm = getPostForm();
    if (!postForm || !reBatch || typeof reBatch.fetchItemTbeDetails !== 'function') {
      return { ok: false, error: 'TBE helper unavailable' };
    }

    const p = (async () => {
      try {
        const res = await withReSessionFromEmbook(
          ctx,
          editableEstId,
          { postForm, mutate: false },
          async () => {
            const tbeRes = await reBatch.fetchItemTbeDetails(ctx.headspecid, { postForm });
            const remarksApi = getReRemarks();
            if (remarksApi && typeof remarksApi.fetchRemark === 'function') {
              try {
                await remarksApi.fetchRemark({
                  estId: editableEstId,
                  sid: ctx.headspecid,
                  editable: true,
                  inActiveSession: true,
                  postForm,
                  force: Boolean(force),
                });
              } catch (_remarkErr) {}
            }
            return tbeRes;
          }
        );
        if (res && res.ok) {
          uiState.tbeByKey.set(key, res);
        }
        return res;
      } catch (err) {
        return {
          ok: false,
          sessionExpired: isSessionErr(err),
          error: isSessionErr(err) ? 'Session expired' : String((err && err.message) || err),
        };
      } finally {
        uiState.tbeInFlight.delete(key);
      }
    })();

    uiState.tbeInFlight.set(key, p);
    return p;
  }

  function normalizeTbeDetails(res) {
    const qty = res && res.tbeQty !== undefined && res.tbeQty !== null ? roundQty3(res.tbeQty) : 0;
    return {
      ok: true,
      kind: qty > QTY_EPS || (res && Array.isArray(res.headDetails) && res.headDetails.length > 0) ? 'has_measurements' : 'empty',
      tbeQty: qty,
      measurementIds: res && Array.isArray(res.measurementIds) ? res.measurementIds : [],
      heads: res && Array.isArray(res.heads) ? res.heads : [],
      headDetails: res && Array.isArray(res.headDetails) ? res.headDetails : [],
      hasDetailed: Boolean(res && res.hasDetailed),
    };
  }

  function recordSyncedTbe(ctx, reInfo, res) {
    const nextDetails = normalizeTbeDetails(res);
    if (reInfo && reInfo.reEstId && ctx && ctx.headspecid) {
      uiState.tbeByKey.set(`${reInfo.reEstId}|${ctx.headspecid}`, nextDetails);
      if (reBatch && typeof reBatch.syncExternalTbeMutation === 'function') {
        reBatch.syncExternalTbeMutation({
          reEstId: reInfo.reEstId,
          headId: ctx.estHeadId || '',
          headspecid: ctx.headspecid,
          freshTbe: nextDetails.tbeQty,
        });
      }
    }
    return nextDetails;
  }

  function setBarStatus(doc, text, tone, persist = true) {
    const nextText = text || '';
    const nextTone = tone || '';
    if (persist) {
      uiState.statusText = nextText;
      uiState.statusTone = nextTone;
    }
    const el = doc && doc.getElementById('p3h-emb-tbe-status');
    if (!el) return;
    el.textContent = nextText;
    el.className =
      'p3h-emb-tbe-status p3h-re-mb-status' +
      (nextTone ? ` p3h-emb-tbe-status-${nextTone} p3h-re-mb-status-${nextTone}` : '');
    el.style.display = nextText ? 'inline-block' : 'none';
  }

  async function runLockedReMutation(doc, ctx, reInfo, fn) {
    const postForm = getPostForm();
    if (!postForm || !reInfo || !reInfo.reEstId) {
      return { ok: false, error: 'Missing editable RE or HTTP client' };
    }
    uiState.busy = true;
    setBarStatus(doc, 'Saving...', 'info');
    try {
      return await withReSessionFromEmbook(ctx, reInfo.reEstId, { postForm, mutate: true }, fn);
    } catch (err) {
      const msg = isSessionErr(err) ? 'Session expired' : String((err && err.message) || err);
      setBarStatus(doc, msg, 'err');
      return { ok: false, sessionExpired: isSessionErr(err), error: msg };
    } finally {
      uiState.busy = false;
    }
  }

  async function executeTbeMutation(doc, ctx, reInfo, fn) {
    const res = await runLockedReMutation(doc, ctx, reInfo, fn);
    if (res && res.ok) {
      const nextDetails = recordSyncedTbe(ctx, reInfo, res);
      setBarStatus(doc, res.status === 'deleted' || nextDetails.tbeQty <= QTY_EPS ? '✔ Cleared' : '✔ Saved', 'ok');
      return { ok: true, res, freshTbe: nextDetails };
    }
    if (res && res.blockedBySplitUp) {
      const blockedTbe = {
        ok: true,
        kind: 'has_measurements',
        tbeQty: res.tbeQty,
        measurementIds: res.measurementIds || [],
        headDetails: res.headDetails || [],
        hasDetailed: true,
      };
      uiState.tbeByKey.set(`${reInfo.reEstId}|${ctx.headspecid}`, blockedTbe);
      setBarStatus(doc, 'Split-up exists', 'warn');
      return { ok: false, blockedBySplitUp: true, freshTbe: blockedTbe, error: res.error };
    }
    setBarStatus(doc, (res && res.error) || 'Failed', 'err');
    return res || { ok: false, error: 'Operation failed' };
  }

  function openSplitModal(doc, ctx, reInfo, tbeData, noteText) {
    if (!doc || !doc.body || !reBatch || typeof reBatch.openStandaloneTbeSplitModal !== 'function') {
      return;
    }
    if (activeSplitModalHandle && typeof activeSplitModalHandle.close === 'function') {
      activeSplitModalHandle.close();
    }
    const tracker = getOrInitSpecTracker(ctx.headspecid, ctx.specTotal);
    const enteredQty = tracker ? tracker.qty : null;
    const title = `${reInfo.reLabel || 'RE'}${ctx.specCode ? ` [${ctx.specCode}]` : ''} — Split-up TBE Editor`;

    activeSplitModalHandle = reBatch.openStandaloneTbeSplitModal({
      doc,
      specId: ctx.headspecid,
      title,
      unit: ctx.unit || '',
      headId: ctx.estHeadId || '',
      postForm: getPostForm(),
      initialDetails: tbeData,
      enteredQty,
      noteText: noteText || '',
      runMutation: (fn) => runLockedReMutation(doc, ctx, reInfo, fn),
      onDeleteAll: ({ headId, postForm }) =>
        reBatch.upsertItemTbeQty({ headspecid: ctx.headspecid }, 0, {
          headId: headId || ctx.estHeadId,
          postForm: postForm || getPostForm(),
          preserveDetailedSplitUps: false,
        }),
      onUpdated: async (nextDetails) => {
        const synced = recordSyncedTbe(ctx, reInfo, nextDetails);
        const trk = getOrInitSpecTracker(ctx.headspecid, ctx.specTotal);
        if (trk) trk.deductedQty = null;
        setBarStatus(doc, synced.tbeQty <= QTY_EPS ? '✔ Cleared' : '✔ Saved', 'ok');
        renderBar(doc, ctx, reInfo, synced);
      },
      onClose: () => {
        activeSplitModalHandle = null;
      },
    });
  }

  async function applyScalarTbeChange(doc, ctx, reInfo, targetQty, opts) {
    const options = opts || {};
    const nextQty = roundQty3(targetQty);
    const out = await executeTbeMutation(doc, ctx, reInfo, () =>
      reBatch.upsertItemTbeQty({ headspecid: ctx.headspecid }, nextQty, {
        headId: ctx.estHeadId,
        postForm: getPostForm(),
        preserveDetailedSplitUps: nextQty > QTY_EPS,
      })
    );
    if (out && out.blockedBySplitUp) {
      openSplitModal(
        doc,
        ctx,
        reInfo,
        out.freshTbe,
        options.blockedNote || 'Detailed split-ups exist. Edit manually or click Delete All TBE.'
      );
      renderBar(doc, ctx, reInfo, out.freshTbe);
      return out;
    }
    if (out && out.ok) {
      const tracker = getOrInitSpecTracker(ctx.headspecid, ctx.specTotal);
      if (tracker && Object.prototype.hasOwnProperty.call(options, 'deductedQty')) {
        tracker.deductedQty = options.deductedQty;
      }
      renderBar(doc, ctx, reInfo, out.freshTbe);
    } else {
      renderBar(doc, ctx, reInfo, options.tbeData || null);
    }
    return out;
  }

  async function handleRefreshAction(doc, ctx, reInfo) {
    if (uiState.busy) return;
    setBarStatus(doc, 'Refreshing...', 'info');
    const fresh = await loadTbeForSpec(ctx, reInfo, true);
    setBarStatus(doc, fresh && fresh.ok ? '' : (fresh && fresh.error) || 'Error', fresh && fresh.ok ? '' : 'err');
    uiState.tbeInputManualOverride = false;
    renderBar(doc, ctx, reInfo, fresh);
  }

  async function handleCustomSaveAction(doc, ctx, reInfo, tbeData) {
    const hasEditableRe = Boolean(reInfo && reInfo.ok && reInfo.reEstId);
    const tbeLoaded = Boolean(tbeData && tbeData.ok);
    const customInput = doc && doc.getElementById('p3h-emb-tbe-input');
    if (uiState.busy || !hasEditableRe || !tbeLoaded || !customInput) return;

    const parsedVal = parseNumericOrExpr(customInput.value);
    if (parsedVal === null || !Number.isFinite(parsedVal) || parsedVal < 0) {
      setBarStatus(doc, 'Invalid qty', 'err');
      return;
    }

    const currentTbe = tbeData.tbeQty !== null ? tbeData.tbeQty : 0;
    const nextQty = roundQty3(parsedVal);
    if (tbeData.hasDetailed && nextQty > QTY_EPS) {
      openSplitModal(
        doc,
        ctx,
        reInfo,
        tbeData,
        'Detailed L/B/H split-ups exist. Edit rows manually below or click Delete All TBE.'
      );
      return;
    }
    if (nextQty <= QTY_EPS && currentTbe > QTY_EPS && tbeData.hasDetailed) {
      const okDel =
        typeof confirm !== 'function' ||
        confirm(`Delete all TBE split-ups (${formatQty3(currentTbe)}) for this item?`);
      if (!okDel) return;
    }

    const trackerBefore = getOrInitSpecTracker(ctx.headspecid, ctx.specTotal);
    const nextDeducted = trackerBefore ? trackerBefore.newEnteredQty || 0 : 0;
    const out = await applyScalarTbeChange(doc, ctx, reInfo, nextQty, {
      tbeData,
      deductedQty: nextDeducted,
      blockedNote: 'Detailed split-ups exist. Edit manually or click Delete All TBE.',
    });
    if (out && out.ok) {
      const tracker = getOrInitSpecTracker(ctx.headspecid, ctx.specTotal);
      if (tracker) {
        tracker.deductedQty = tracker.newEnteredQty || 0;
        tracker.pendingPostSaveQty = 0;
        tracker.qty = null;
      }
      uiState.tbeInputManualOverride = false;
      renderBar(doc, ctx, reInfo, out.freshTbe);
    }
  }

  function bindBarListeners(bar) {
    if (!bar || bar._p3hBound) return;
    bar._p3hBound = true;

    bar.addEventListener('click', (ev) => {
      const rc = uiState.renderCtx;
      if (!rc) return;
      const target = ev && ev.target;
      const btn = target && target.closest ? target.closest('button') : target;
      if (!btn || btn.disabled) return;
      const id = btn.id;
      if (id === 'p3h-emb-tbe-refresh') {
        handleRefreshAction(rc.doc, rc.ctx, rc.reInfo);
      } else if (id === 'p3h-emb-tbe-save') {
        handleCustomSaveAction(rc.doc, rc.ctx, rc.reInfo, rc.tbeData);
      } else if (id === 'p3h-emb-tbe-split') {
        const hasEditableRe = Boolean(rc.reInfo && rc.reInfo.ok && rc.reInfo.reEstId);
        const tbeLoaded = Boolean(rc.tbeData && rc.tbeData.ok);
        if (!uiState.busy && hasEditableRe && tbeLoaded) {
          openSplitModal(rc.doc, rc.ctx, rc.reInfo, rc.tbeData, '');
        }
      }
    });

    bar.addEventListener('input', (ev) => {
      const target = ev && ev.target;
      if (target && target.id === 'p3h-emb-tbe-input') {
        uiState.tbeInputManualOverride = true;
      }
    });

    bar.addEventListener('keydown', (ev) => {
      const rc = uiState.renderCtx;
      if (!rc || !ev || ev.key !== 'Enter') return;
      const target = ev.target;
      if (target && target.id === 'p3h-emb-tbe-input') {
        ev.preventDefault();
        handleCustomSaveAction(rc.doc, rc.ctx, rc.reInfo, rc.tbeData);
      }
    });
  }

  const PANE_HOST_CLASS = 'p3h-emb-pane-host';

  function setPaneHostClass(el, active) {
    if (!el) return;
    if (el.classList && typeof el.classList.add === 'function' && typeof el.classList.remove === 'function') {
      if (active) {
        if (!el.classList.contains(PANE_HOST_CLASS)) el.classList.add(PANE_HOST_CLASS);
      } else if (el.classList.contains(PANE_HOST_CLASS)) {
        el.classList.remove(PANE_HOST_CLASS);
      }
      return;
    }
    const cls = String(el.className || '')
      .split(/\s+/)
      .filter((c) => c && c !== PANE_HOST_CLASS);
    if (active) cls.push(PANE_HOST_CLASS);
    el.className = cls.join(' ');
  }

  function ensureBarMount(doc) {
    const rightPane = doc && doc.querySelector('#pt-slide-right');
    if (!rightPane) return null;
    setPaneHostClass(rightPane, true);
    let bar = doc.getElementById('p3h-emb-tbe-bar');
    if (bar && bar.parentElement !== rightPane) {
      bar.remove();
      bar = null;
    }
    if (!bar) {
      bar = doc.createElement('div');
      bar.id = 'p3h-emb-tbe-bar';
      bar.className = 'p3h-emb-tbe-bar';
      bar.innerHTML = `
        <div class="p3h-emb-tbe-left">
          <span id="p3h-emb-re-badge" class="p3h-emb-re-badge"></span>
          <span class="p3h-emb-label">TBE:</span>
          <strong id="p3h-emb-tbe-val" class="p3h-emb-tbe-val"></strong>
          <span id="p3h-emb-unit" class="p3h-emb-unit" style="display:none;"></span>
          <span id="p3h-emb-split-badge" class="p3h-emb-split-badge" style="display:none;"></span>
          <button type="button" id="p3h-emb-tbe-refresh" class="p3h-btn p3h-btn-sm p3h-emb-btn-xs" title="Refresh RE TBE">↻</button>
        </div>
        <div class="p3h-emb-tbe-actions">
          <div class="p3h-emb-custom-group">
            <input type="text" id="p3h-emb-tbe-input" class="p3h-emb-tbe-input" value="" placeholder="Custom TBE (or 0)">
            <span id="p3h-emb-tbe-hint" class="p3h-emb-tbe-hint" style="display:none;"></span>
            <button type="button" id="p3h-emb-tbe-save" class="p3h-btn p3h-btn-sm p3h-btn-primary p3h-emb-btn p3h-emb-btn-primary">Save</button>
          </div>
          <button type="button" id="p3h-emb-tbe-split" class="p3h-btn p3h-btn-sm p3h-emb-btn">Split-up</button>
          <span id="p3h-emb-tbe-status" class="p3h-emb-tbe-status p3h-re-mb-status" style="display:none;"></span>
        </div>
      `;
      const tabsContent = rightPane.querySelector('#tabsContent');
      if (tabsContent && tabsContent.parentElement === rightPane) {
        rightPane.insertBefore(bar, tabsContent);
      } else {
        rightPane.insertBefore(bar, rightPane.firstElementChild || null);
      }
      uiState.lastInputSyncSig = '';
      bindBarListeners(bar);
    }
    return bar;
  }

  function removeBarMount(doc) {
    if (activeSplitModalHandle && typeof activeSplitModalHandle.close === 'function') {
      activeSplitModalHandle.close();
    }
    activeSplitModalHandle = null;
    uiState.renderCtx = null;
    uiState.lastInputSyncSig = '';
    uiState.tbeInputManualOverride = false;
    const remarksApi = getReRemarks();
    if (remarksApi && typeof remarksApi.removeEmbookStrip === 'function') {
      remarksApi.removeEmbookStrip(doc);
    }
    const bar = doc && doc.getElementById('p3h-emb-tbe-bar');
    const rightPane = (bar && bar.parentElement) || (doc && doc.querySelector('#pt-slide-right'));
    if (bar) bar.remove();
    setPaneHostClass(rightPane, false);
  }

  function updateTbePrefillDom(doc, ctx, reInfo, tbeData) {
    const customInput = doc.getElementById('p3h-emb-tbe-input');
    const hintEl = doc.getElementById('p3h-emb-tbe-hint');
    const tbeLoaded = Boolean(tbeData && tbeData.ok);
    const currentTbe = tbeLoaded ? (tbeData.tbeQty !== null ? tbeData.tbeQty : 0) : null;
    const tracker = ctx && ctx.headspecid ? getOrInitSpecTracker(ctx.headspecid, ctx.specTotal) : null;
    const unDeductedQty = getActiveUnDeductedQty(tracker);
    const prefill = computeAutoPrefillTbe(currentTbe, unDeductedQty);

    const inputSig = `${(ctx && ctx.headspecid) || ''}|${(reInfo && reInfo.reEstId) || ''}|${
      tbeLoaded ? currentTbe : 'pending'
    }|${unDeductedQty}`;
    if (uiState.lastInputSyncSig !== inputSig) {
      uiState.lastInputSyncSig = inputSig;
      uiState.tbeInputManualOverride = false;
    }

    if (customInput && !uiState.tbeInputManualOverride) {
      customInput.value =
        tbeLoaded && prefill.prefillQty !== null ? formatEditableQty(prefill.prefillQty) : '';
    }

    if (hintEl) {
      if (tbeLoaded && unDeductedQty > QTY_EPS && prefill.prefillQty !== null) {
        hintEl.textContent = prefill.clampedToZero
          ? `−${formatEditableQty(unDeductedQty)} → 0 (clamped)`
          : `−${formatEditableQty(unDeductedQty)} → ${formatEditableQty(prefill.prefillQty)}`;
        hintEl.style.display = 'inline-block';
      } else {
        hintEl.textContent = '';
        hintEl.style.display = 'none';
      }
    }
  }

  function renderBar(doc, ctx, reInfo, tbeData) {
    const bar = ensureBarMount(doc);
    if (!bar) return;

    uiState.renderCtx = { doc, ctx, reInfo, tbeData };

    const hasEditableRe = Boolean(reInfo && reInfo.ok && reInfo.reEstId);
    const tbeLoaded = Boolean(tbeData && tbeData.ok);
    const tbeFailed = Boolean(tbeData && tbeData.ok === false);
    const currentTbe = tbeLoaded ? (tbeData.tbeQty !== null ? tbeData.tbeQty : 0) : null;
    const isDetailed = Boolean(tbeData && tbeData.hasDetailed);
    const headCount = tbeData && Array.isArray(tbeData.headDetails) ? tbeData.headDetails.length : 0;

    const badgeEl = doc.getElementById('p3h-emb-re-badge');
    if (badgeEl) {
      badgeEl.textContent = hasEditableRe
        ? reInfo.reLabel || 'RE'
        : (reInfo && reInfo.error) || 'No editable RE';
      badgeEl.className = hasEditableRe
        ? 'p3h-emb-re-badge'
        : 'p3h-emb-re-badge p3h-emb-re-readonly';
    }

    const valEl = doc.getElementById('p3h-emb-tbe-val');
    if (valEl) {
      valEl.textContent = tbeLoaded ? formatQty3(currentTbe) : reInfo && !reInfo.reEstId ? '—' : '...';
    }

    const unitEl = doc.getElementById('p3h-emb-unit');
    if (unitEl) {
      unitEl.textContent = ctx.unit || '';
      unitEl.style.display = ctx.unit ? 'inline' : 'none';
    }

    const splitBadgeEl = doc.getElementById('p3h-emb-split-badge');
    if (splitBadgeEl) {
      splitBadgeEl.textContent = isDetailed ? `Split-up (${headCount})` : '';
      splitBadgeEl.style.display = isDetailed ? 'inline-block' : 'none';
    }

    const editDisabled = !hasEditableRe || !tbeLoaded || uiState.busy;
    const refreshBtn = doc.getElementById('p3h-emb-tbe-refresh');
    if (refreshBtn) refreshBtn.disabled = !hasEditableRe || uiState.busy;

    const customInput = doc.getElementById('p3h-emb-tbe-input');
    if (customInput) {
      customInput.disabled = editDisabled;
    }

    const saveBtn = doc.getElementById('p3h-emb-tbe-save');
    if (saveBtn) saveBtn.disabled = editDisabled;

    const splitBtn = doc.getElementById('p3h-emb-tbe-split');
    if (splitBtn) splitBtn.disabled = editDisabled;

    updateTbePrefillDom(doc, ctx, reInfo, tbeData);
    if (tbeFailed && !uiState.statusText) {
      setBarStatus(doc, tbeData.error || 'Failed to load TBE', 'err', false);
    } else {
      setBarStatus(doc, uiState.statusText, uiState.statusTone);
    }

    const remarksApi = getReRemarks();
    const remarkEstId = hasEditableRe
      ? reInfo.reEstId
      : (reInfo && reInfo.latestApprovedRe && reInfo.latestApprovedRe.reEstId) || '';
    if (
      remarksApi &&
      typeof remarksApi.renderEmbookStrip === 'function' &&
      remarkEstId &&
      ctx &&
      ctx.headspecid
    ) {
      let remarkBar = bar.querySelector('.p3h-re-remark-bar');
      if (!remarkBar) {
        remarkBar = doc.createElement('div');
        remarkBar.className = 'p3h-re-remark-bar';
        bar.appendChild(remarkBar);
      }
      remarksApi.renderEmbookStrip(remarkBar, ctx, reInfo, null, {
        doc,
        estId: remarkEstId,
        editable: hasEditableRe,
        autoFetch: !hasEditableRe || tbeLoaded,
        postForm: getPostForm(),
        postBatchWave: null,
        sessionRunner: (opts, fn) =>
          withReSessionFromEmbook(
            ctx,
            (opts && (opts.estMainId || opts.estId)) || remarkEstId,
            { postForm: getPostForm(), mutate: false },
            fn
          ),
        onSaved: () => {
          const rc = uiState.renderCtx;
          if (rc) renderBar(rc.doc, rc.ctx, rc.reInfo, rc.tbeData);
        },
      });
    } else if (remarksApi && typeof remarksApi.removeEmbookStrip === 'function') {
      remarksApi.removeEmbookStrip(doc);
    }
  }

  function refreshBarForRemarks() {
    const rc = uiState.renderCtx;
    if (!rc || !rc.doc || typeof rc.doc.getElementById !== 'function') return false;
    if (!rc.doc.getElementById('p3h-emb-tbe-bar')) return false;
    renderBar(rc.doc, rc.ctx, rc.reInfo, rc.tbeData);
    return true;
  }

  function buildValuationCache(ctx) {
    const activeHeadId = getHeadKey(ctx);
    const mergedRates = new Map();
    let rateSourceLabel = 'Rate N/A';
    const activeRateEntry = uiState.workRatesByKey.get(activeHeadId) || null;
    if (activeRateEntry && activeRateEntry.rateBySpecId instanceof Map) {
      activeRateEntry.rateBySpecId.forEach((r, sid) => mergedRates.set(sid, r));
      if (activeRateEntry.rateBySpecId.size > 0 && activeRateEntry.sourceLabel) {
        rateSourceLabel = activeRateEntry.sourceLabel;
      }
    }
    uiState.workRatesByKey.forEach((entry) => {
      if (!entry || !(entry.rateBySpecId instanceof Map)) return;
      if (rateSourceLabel === 'Rate N/A' && entry.rateBySpecId.size > 0 && entry.sourceLabel) {
        rateSourceLabel = entry.sourceLabel;
      }
      entry.rateBySpecId.forEach((r, sid) => {
        if (!mergedRates.has(sid)) mergedRates.set(sid, r);
      });
    });

    const activeQtys = uiState.mbookQtysByHeadId.get(activeHeadId) || new Map();
    const otherQtys = new Map();
    uiState.mbookQtysByHeadId.forEach((qtys, hid) => {
      if (hid !== activeHeadId) otherQtys.set(hid, qtys);
    });

    const activeVal = computeMbookValuation({
      activeHeadId,
      activeSpecId: '',
      activeHeadingQtys: activeQtys,
      allHeadingsQtys: null,
      liveDraftDeltaQty: 0,
      rateBySpecId: mergedRates,
    });
    const allVal = computeMbookValuation({
      activeHeadId,
      activeSpecId: '',
      activeHeadingQtys: activeQtys,
      allHeadingsQtys: uiState.mbookQtysByHeadId,
      liveDraftDeltaQty: 0,
      rateBySpecId: mergedRates,
    });

    const activeRatesPresent = Boolean(
      activeRateEntry && activeRateEntry.rateBySpecId instanceof Map && activeRateEntry.rateBySpecId.size > 0
    );
    const activeHeadingRatesPending = Boolean(
      !activeRatesPresent &&
        hasNonZeroMeasuredQtys(activeQtys) &&
        uiState.ratesLoadingHeadKeys.has(activeHeadId)
    );

    const expectedHeads =
      ctx && Array.isArray(ctx.headingTabs) && ctx.headingTabs.length > 0
        ? ctx.headingTabs.length
        : Math.max(1, allVal.headingCount);
    const phase2Complete =
      expectedHeads <= 1 ||
      ctx.headingTabs.every((t) => uiState.mbookQtysByHeadId.has(getHeadKey(t)));

    uiState.valuationCache = {
      activeHeadId,
      headOrder: (ctx && ctx.headOrder) || '1',
      activeHeadingSavedSum: activeVal.activeHeadingTotal,
      otherHeadingsAmountSum: roundCurrency(allVal.grandTotal - activeVal.activeHeadingTotal),
      rateBySpecId: mergedRates,
      rateSourceLabel,
      missingRateCount: allVal.missingRateCount,
      headingCount: expectedHeads,
      phase2Complete,
      activeHeadingRatesPending,
    };
    return uiState.valuationCache;
  }

  function ensureTotalsBarMount(doc) {
    const leftPane = doc && doc.querySelector('#pt-slide-left');
    if (!leftPane) return null;
    setPaneHostClass(leftPane, true);
    let bar = doc.getElementById('p3h-emb-totals-bar');
    if (bar && bar.parentElement !== leftPane) {
      bar.remove();
      bar = null;
    }
    if (!bar) {
      bar = doc.createElement('div');
      bar.id = 'p3h-emb-totals-bar';
      bar.className = 'p3h-emb-totals-bar';
      bar.innerHTML = `
        <div class="p3h-emb-totals-metrics">
          <span id="p3h-emb-rate-badge" class="p3h-emb-rate-badge">Rate N/A</span>
          <span id="p3h-emb-head-total" class="p3h-emb-total-pill">Heading 1: ₹0.00</span>
          <span id="p3h-emb-grand-total" class="p3h-emb-total-pill">Work Total: ...</span>
          <span id="p3h-emb-delta-pill" class="p3h-emb-delta-pill" style="display:none;"></span>
        </div>
        <div class="p3h-emb-totals-actions">
          <button type="button" id="p3h-emb-totals-refresh" class="p3h-btn p3h-btn-sm p3h-emb-btn-xs" title="Refresh Rates &amp; Totals">↻</button>
          <button type="button" id="p3h-emb-extra-btn" class="p3h-btn p3h-btn-sm p3h-emb-btn" disabled>+ Extra</button>
        </div>
      `;
      const specTbl = leftPane.querySelector('#pt-specifications');
      let insertTarget = specTbl;
      while (insertTarget && insertTarget.parentElement !== leftPane) {
        insertTarget = insertTarget.parentElement;
      }
      leftPane.insertBefore(bar, insertTarget || leftPane.firstElementChild || null);

      bar.addEventListener('click', (ev) => {
        const target = ev && ev.target;
        const btn = target && target.closest ? target.closest('button') : target;
        if (!btn || btn.disabled) return;
        const tCtx = bar._p3hTotalsCtx || {};
        if (btn.id === 'p3h-emb-totals-refresh') {
          invalidateWorkCaches({
            clearRates: true,
            clearSanctioned: true,
            clearMbookHeadIds: true,
          });
          syncNow(doc);
        } else if (btn.id === 'p3h-emb-extra-btn') {
          if (P3H.embookExtraItems && typeof P3H.embookExtraItems.openExtraItemsModal === 'function') {
            P3H.embookExtraItems.openExtraItemsModal({
              doc,
              ctx: tCtx.ctx || resolveEmbookContext(doc),
              reInfo: tCtx.reInfo || null,
              onChanged: () => {
                invalidateWorkCaches({
                  clearReList: true,
                  clearRates: true,
                  clearSanctioned: true,
                  clearMbookHeadIds: true,
                });
                syncNow(doc);
              },
            });
          }
        }
      });
    }
    return bar;
  }

  function removeTotalsBarMount(doc) {
    const bar = doc && doc.getElementById('p3h-emb-totals-bar');
    const leftPane = (bar && bar.parentElement) || (doc && doc.querySelector('#pt-slide-left'));
    if (bar) bar.remove();
    setPaneHostClass(leftPane, false);
  }

  function updateTotalsBarO1(doc, ctx, reInfo) {
    const bar = ensureTotalsBarMount(doc);
    if (!bar) return;
    bar._p3hTotalsCtx = { ctx, reInfo };

    const vc = uiState.valuationCache || buildValuationCache(ctx);
    const tracker = ctx && ctx.headspecid ? uiState.retainedEnteredBySpec.get(String(ctx.headspecid)) || null : null;
    const deltaQty = getActiveLiveDraftDeltaQty(tracker);
    const activeRate =
      ctx && ctx.headspecid && vc.rateBySpecId instanceof Map
        ? vc.rateBySpecId.get(String(ctx.headspecid))
        : null;
    const deltaAmount =
      activeRate !== null && activeRate !== undefined && Number.isFinite(Number(activeRate))
        ? roundCurrency(deltaQty * Number(activeRate))
        : 0;
    const activeHeadingTotal = roundCurrency(vc.activeHeadingSavedSum + deltaAmount);
    const grandTotal = roundCurrency(vc.activeHeadingSavedSum + vc.otherHeadingsAmountSum + deltaAmount);

    const rateBadge = doc.getElementById('p3h-emb-rate-badge');
    if (rateBadge) {
      rateBadge.textContent = vc.rateSourceLabel || 'Rate N/A';
      rateBadge.title =
        vc.missingRateCount > 0 ? `${vc.missingRateCount} measured item(s) missing rate` : '';
    }

    const headTotalEl = doc.getElementById('p3h-emb-head-total');
    if (headTotalEl) {
      headTotalEl.textContent = vc.activeHeadingRatesPending
        ? `Heading ${vc.headOrder || '1'}: ...`
        : `Heading ${vc.headOrder || '1'}: ₹${formatInr(activeHeadingTotal)}`;
    }

    const grandTotalEl = doc.getElementById('p3h-emb-grand-total');
    if (grandTotalEl) {
      const headLabel = `${vc.headingCount} head${vc.headingCount === 1 ? '' : 's'}`;
      grandTotalEl.textContent = vc.phase2Complete
        ? `Work Total (${headLabel}): ₹${formatInr(grandTotal)}`
        : `Work Total (${headLabel}): ...`;
    }

    const deltaPill = doc.getElementById('p3h-emb-delta-pill');
    if (deltaPill) {
      if (Math.abs(deltaAmount) > 0.005) {
        const sign = deltaAmount > 0 ? '+' : '-';
        deltaPill.textContent = `${sign}₹${formatInr(Math.abs(deltaAmount))}`;
        deltaPill.className = `p3h-emb-delta-pill ${deltaAmount > 0 ? 'p3h-emb-delta-pos' : 'p3h-emb-delta-neg'}`;
        deltaPill.style.display = 'inline-block';
      } else {
        deltaPill.textContent = '';
        deltaPill.style.display = 'none';
      }
    }

    const extraBtn = doc.getElementById('p3h-emb-extra-btn');
    if (extraBtn) {
      const hasEditableRe = Boolean(reInfo && reInfo.ok && reInfo.reEstId);
      extraBtn.disabled = !hasEditableRe;
      extraBtn.title = hasEditableRe
        ? 'Add Extra Heading or Extra Item in Draft RE'
        : 'Editable Draft RE required to add Extra Headings/Items';
    }
  }

  function refreshTotalsBar(doc, ctx, reInfo) {
    buildValuationCache(ctx);
    updateTotalsBarO1(doc, ctx, reInfo);
  }

  function bindRightPaneInputListeners(doc) {
    const rightPane = doc && doc.querySelector('#pt-slide-right');
    if (!rightPane || boundRightPane === rightPane) return;
    boundRightPane = rightPane;

    const onFormChange = (ev) => {
      const target = ev && ev.target;
      if (target && target.closest && target.closest(EMB_INTERNAL_SELECTOR)) return;
      if (!isEmbookWorkspaceActive(doc)) return;
      const ctx = resolveEmbookContext(doc);
      const reInfo = ctx.reEstMainId
        ? uiState.reInfoByMainId.get(String(ctx.reEstMainId)) || null
        : EMPTY_RE_INFO;
      if (isEmbookEntryActive(doc) && ctx.headspecid) {
        updateEnteredQtyTracker(doc, ctx);
        const tbeData =
          reInfo && reInfo.reEstId
            ? uiState.tbeByKey.get(`${reInfo.reEstId}|${ctx.headspecid}`) || null
            : null;
        updateTbePrefillDom(doc, ctx, reInfo, tbeData);
      }
      if (uiState.valuationCache) {
        updateTotalsBarO1(doc, ctx, reInfo);
      }
    };

    if (typeof rightPane.addEventListener === 'function') {
      rightPane.addEventListener('input', onFormChange);
      rightPane.addEventListener('change', onFormChange);
    }
  }

  function extractEmbookLeftSpecRows(doc) {
    if (!doc || typeof doc.querySelector !== 'function') return [];
    const specTbl = doc.querySelector('#pt-specifications');
    if (!specTbl || typeof specTbl.querySelectorAll !== 'function') return [];

    const byId = new Map();
    const rows = [];

    const registerRow = (headspecid, trTotal, trMid, totalEl) => {
      const sid = String(headspecid || '').trim();
      if (!sid || !/^\d+$/.test(sid) || byId.has(sid)) return;

      let midRow = trMid || null;
      if (!midRow && trTotal) {
        let cur = trTotal.previousElementSibling;
        while (cur) {
          const cls = String(cur.className || '');
          if (/\bpt-sp-middle\b/.test(cls) || (cur.querySelector && cur.querySelector('p.sp-content'))) {
            midRow = cur;
            break;
          }
          if (/\bpt-sp-top\b/.test(cls)) break;
          cur = cur.previousElementSibling;
        }
      }
      if (!midRow) return;

      const pContent = midRow.querySelector ? midRow.querySelector('p.sp-content') : null;
      const descTd =
        (pContent && typeof pContent.closest === 'function' ? pContent.closest('td') : null) ||
        (midRow.querySelector ? midRow.querySelector('td[colspan]') || midRow.querySelector('td') : null);
      if (!descTd) return;

      let measuredQty = null;
      const totNode =
        totalEl || (typeof specTbl.querySelector === 'function' ? specTbl.querySelector(`#spectotal${sid}`) : null);
      if (totNode) {
        const parsed = parseNumericOrExpr(totNode.textContent);
        if (parsed !== null) measuredQty = roundQty3(parsed);
      }

      let unit = '';
      if (trTotal && typeof trTotal.querySelectorAll === 'function') {
        const tds = Array.from(trTotal.querySelectorAll('td'));
        if (tds.length > 0) {
          const unitTxt = cleanSingleLine(tds[tds.length - 1].textContent);
          if (unitTxt && !/^total$/i.test(unitTxt)) unit = unitTxt;
        }
      }

      const item = {
        headspecid: sid,
        trMiddle: midRow,
        descTd,
        measuredQty,
        unit,
      };
      byId.set(sid, item);
      rows.push(item);
    };

    const totalNodes = Array.from(specTbl.querySelectorAll('[id^="spectotal"]'));
    for (let i = 0; i < totalNodes.length; i++) {
      const node = totalNodes[i];
      const m = String(node.id || '').match(/^spectotal(\d+)$/);
      if (!m || !m[1]) continue;
      const trTotal = typeof node.closest === 'function' ? node.closest('tr') : null;
      registerRow(m[1], trTotal, null, node);
    }

    const prevLinks = Array.from(specTbl.querySelectorAll('[onclick*="callembookprevioustab"]'));
    for (let i = 0; i < prevLinks.length; i++) {
      const link = prevLinks[i];
      const args = extractCallArgs(link.getAttribute('onclick') || '', 'callembookprevioustab');
      const sid = args[1] && /^\d+$/.test(args[1]) ? args[1] : '';
      if (!sid) continue;
      const trMid = typeof link.closest === 'function' ? link.closest('tr') : null;
      const trTotal = trMid ? trMid.nextElementSibling : null;
      registerRow(sid, trTotal, trMid, null);
    }

    return rows;
  }

  function renderEmbookSanctionedChipHtml(opts) {
    const o = opts && typeof opts === 'object' ? opts : {};
    const sourceKind = o.sourceKind === 'approved_re' ? 'approved_re' : 'dpr';
    const sourceLabel = cleanSingleLine(o.sourceLabel || (sourceKind === 'approved_re' ? 'RE' : 'DPR')) || 'DPR';
    const isExtraItem = Boolean(o.isExtraItem);

    if (isExtraItem) {
      const title =
        sourceKind === 'approved_re'
          ? `Extra / unlisted item (not in ${sourceLabel})`
          : 'Extra item (not in Original DPR)';
      return `<span class="p3h-re-qchip p3h-re-qchip-dpr" title="${escapeHtml(title)}">${escapeHtml(
        sourceLabel
      )}: 0 (Extra)</span>`;
    }

    if (
      o.sanctionedQty === null ||
      o.sanctionedQty === undefined ||
      !Number.isFinite(Number(o.sanctionedQty))
    ) {
      return '';
    }

    const qty = roundQty3(o.sanctionedQty);
    const plus25 = roundQty3(qty * 1.25);
    const hasMeasured =
      o.measuredQty !== null && o.measuredQty !== undefined && Number.isFinite(Number(o.measuredQty));
    const meas = hasMeasured ? roundQty3(o.measuredQty) : null;
    const excess = hasMeasured && meas - qty > QTY_EPS ? roundQty3(meas - qty) : 0;
    const exceeds25 = hasMeasured && qty > QTY_EPS && meas - plus25 > QTY_EPS;
    const unitSuffix = o.unit ? ` ${o.unit}` : '';

    const chips = [];
    if (
      sourceKind === 'approved_re' &&
      o.dprQty !== null &&
      o.dprQty !== undefined &&
      Number.isFinite(Number(o.dprQty))
    ) {
      const origDpr = roundQty3(o.dprQty);
      if (Math.abs(origDpr) <= QTY_EPS) {
        chips.push(
          `<span class="p3h-re-qchip p3h-re-qchip-dpr" title="Extra item (not in Original DPR)">DPR: 0 (Extra)</span>`
        );
      } else {
        chips.push(
          `<span class="p3h-re-qchip p3h-re-qchip-dpr" title="Original Sanctioned Estimate (DPR) Quantity: ${escapeHtml(
            formatCompactQty(origDpr) + unitSuffix
          )}">DPR: ${escapeHtml(formatCompactQty(origDpr))}</span>`
        );
      }
    }

    const baseCls =
      sourceKind === 'approved_re' ? 'p3h-re-qchip p3h-re-qchip-approved-re' : 'p3h-re-qchip p3h-re-qchip-dpr';
    const baseTitle =
      sourceKind === 'approved_re'
        ? `Last Approved RE (${sourceLabel}) Quantity: ${formatCompactQty(qty)}${unitSuffix}`
        : `Original Sanctioned Estimate (DPR) Quantity: ${formatCompactQty(qty)}${unitSuffix}`;

    chips.push(
      `<span class="${baseCls}" title="${escapeHtml(baseTitle)}">${escapeHtml(
        sourceLabel
      )}: ${escapeHtml(formatCompactQty(qty))}</span>`
    );

    if (excess > QTY_EPS) {
      const excessCls = exceeds25 ? 'p3h-re-qchip p3h-re-qchip-over25' : 'p3h-re-qchip p3h-re-qchip-warn';
      const excessTitle = `e-MBook total (${formatCompactQty(meas)}${unitSuffix}) exceeds ${sourceLabel} (${formatCompactQty(
        qty
      )}${unitSuffix}) by +${formatCompactQty(excess)}${unitSuffix}`;
      chips.push(
        `<span class="${excessCls}" title="${escapeHtml(excessTitle)}">⚠ +${escapeHtml(
          formatCompactQty(excess)
        )}</span>`
      );
    }

    if (qty > QTY_EPS) {
      const limitCls = exceeds25 ? 'p3h-re-qchip p3h-re-qchip-over25' : 'p3h-re-qchip p3h-re-qchip-plus25';
      const limitTitle = `${sourceLabel} + 25% deviation ceiling: ${formatCompactQty(plus25)}${unitSuffix}${
        exceeds25 ? ' (EXCEEDED in e-MBook)' : ''
      }`;
      chips.push(
        `<span class="${limitCls}" title="${escapeHtml(limitTitle)}">${escapeHtml(
          sourceLabel
        )}+25%: ${escapeHtml(formatCompactQty(plus25))}</span>`
      );
    }

    return chips.join('');
  }

  function clearEmbookLeftQtyChips(doc) {
    if (!doc || typeof doc.querySelectorAll !== 'function') return 0;
    const scope = (typeof doc.querySelector === 'function' && doc.querySelector('#pt-specifications')) || doc;
    if (!scope || typeof scope.querySelectorAll !== 'function') return 0;
    const nodes = Array.from(scope.querySelectorAll('.p3h-emb-item-helper'));
    for (let i = 0; i < nodes.length; i++) nodes[i].remove();
    return nodes.length;
  }

  function renderEmbookLeftQtyChips(doc, headingData) {
    if (!doc || !headingData || !headingData.ok) return 0;
    const rows = extractEmbookLeftSpecRows(doc);
    if (rows.length === 0) return 0;

    const qtyMap = headingData.qtyBySpecId instanceof Map ? headingData.qtyBySpecId : new Map();
    const dprMap = headingData.dprQtyBySpecId instanceof Map ? headingData.dprQtyBySpecId : new Map();
    const sourceHasRows = qtyMap.size > 0;
    let rendered = 0;

    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      const hasSanctioned = qtyMap.has(row.headspecid);
      const sanctionedQty = hasSanctioned ? qtyMap.get(row.headspecid) : null;
      const isExtraItem =
        Boolean(headingData.isExtraHead && !hasSanctioned) ||
        (hasSanctioned && Math.abs(Number(sanctionedQty)) <= QTY_EPS) ||
        (!hasSanctioned && sourceHasRows);

      const chipsHtml =
        hasSanctioned || isExtraItem
          ? renderEmbookSanctionedChipHtml({
              sourceKind: headingData.sourceKind || 'dpr',
              sourceLabel: headingData.sourceLabel || 'DPR',
              sanctionedQty,
              measuredQty: row.measuredQty,
              dprQty: dprMap.has(row.headspecid) ? dprMap.get(row.headspecid) : null,
              isExtraItem,
              unit: row.unit,
            })
          : '';

      const existing = row.descTd.querySelector
        ? row.descTd.querySelector('.p3h-emb-item-helper')
        : null;
      if (!chipsHtml) {
        if (existing) existing.remove();
        continue;
      }

      const sig = `${row.headspecid}|${chipsHtml}`;
      if (existing && existing.getAttribute('data-p3h-emb-qty-sig') === sig) {
        rendered++;
        continue;
      }
      const box = existing || doc.createElement('div');
      box.className = 'p3h-re-item-helper p3h-emb-item-helper';
      box.setAttribute('data-p3h-emb-qty-sig', sig);
      box.innerHTML = chipsHtml;
      if (!existing) {
        row.descTd.appendChild(box);
      }
      rendered++;
    }

    return rendered;
  }

  async function syncNow(docOverride) {
    const doc = docOverride || (hasDocument ? document : null);
    if (!doc) return;
    const seq = ++syncSeq;

    if (!isEmbookWorkspaceActive(doc)) {
      removeBarMount(doc);
      removeTotalsBarMount(doc);
      clearEmbookLeftQtyChips(doc);
      if (P3H.embookPrevMeasurements && typeof P3H.embookPrevMeasurements.unmount === 'function') {
        P3H.embookPrevMeasurements.unmount(doc);
      }
      return;
    }

    const ctx = resolveEmbookContext(doc);
    const hasWorkIds = Boolean(ctx.activityId || ctx.reEstMainId || ctx.dprEstId);
    const nextWorkKey = hasWorkIds ? `${ctx.activityId}|${ctx.reEstMainId}|${ctx.dprEstId}` : '';
    if (nextWorkKey && nextWorkKey !== uiState.activeWorkKey) {
      if (uiState.activeWorkKey) {
        clearAllWorkScopedCaches();
      }
      uiState.activeWorkKey = nextWorkKey;
    }
    const startGen = uiState.workGen;

    const leftRows = extractEmbookLeftSpecRows(doc);
    const activeHeadKey = getHeadKey(ctx);
    const prevHeadKey = uiState.activeHeadKey;
    if (!ctx.headingTransitionPending) {
      uiState.activeHeadKey = activeHeadKey;
      if (prevHeadKey && prevHeadKey !== activeHeadKey) {
        uiState.emptyRateAttemptsByHeadKey.delete(activeHeadKey);
      }
    }
    const activeHeadQtys = new Map();
    for (let i = 0; i < leftRows.length; i++) {
      if (leftRows[i].measuredQty !== null && leftRows[i].measuredQty !== undefined) {
        activeHeadQtys.set(leftRows[i].headspecid, leftRows[i].measuredQty);
      }
    }
    if (!ctx.headingTransitionPending) {
      uiState.mbookQtysByHeadId.set(activeHeadKey, activeHeadQtys);
    }

    const inEntry = isEmbookEntryActive(doc);
    const hasSelectedSpec = Boolean(inEntry && ctx.headspecid);
    bindRightPaneInputListeners(doc);

    if (hasSelectedSpec) {
      if (uiState.activeSpecId !== ctx.headspecid) {
        const prevTracker = uiState.activeSpecId
          ? uiState.retainedEnteredBySpec.get(uiState.activeSpecId)
          : null;
        if (prevTracker) prevTracker.pendingPostSaveQty = 0;
        uiState.activeSpecId = ctx.headspecid;
        uiState.statusText = '';
        uiState.statusTone = '';
        uiState.tbeInputManualOverride = false;
      }
      updateEnteredQtyTracker(doc, ctx);
    } else {
      removeBarMount(doc);
    }

    const cachedRe = ctx.reEstMainId
      ? uiState.reInfoByMainId.get(String(ctx.reEstMainId)) || null
      : EMPTY_RE_INFO;
    if (hasSelectedSpec) {
      const cachedTbe =
        cachedRe && cachedRe.reEstId
          ? uiState.tbeByKey.get(`${cachedRe.reEstId}|${ctx.headspecid}`) || null
          : null;
      renderBar(doc, ctx, cachedRe, cachedTbe);
    }

    const cachedSanctionedKey = cachedRe ? getSanctionedCacheKey(ctx, cachedRe) : '';
    const cachedSanctioned = cachedSanctionedKey
      ? uiState.sanctionedQtyByHeadingKey.get(cachedSanctionedKey) || null
      : null;
    if (cachedSanctioned && cachedSanctioned.ok) {
      renderEmbookLeftQtyChips(doc, cachedSanctioned);
    }

    if (P3H.embookPrevMeasurements && typeof P3H.embookPrevMeasurements.syncNow === 'function') {
      P3H.embookPrevMeasurements.syncNow(doc);
    }

    if (ctx.headingTransitionPending) {
      refreshTotalsBar(doc, ctx, cachedRe);
      return;
    }

    const cachedRateEntry = uiState.workRatesByKey.get(activeHeadKey) || null;
    const hasUsableActiveRates = Boolean(
      cachedRateEntry &&
        cachedRateEntry.rateBySpecId instanceof Map &&
        cachedRateEntry.rateBySpecId.size > 0
    );
    const shouldHoldPendingRates = Boolean(
      !hasUsableActiveRates &&
        (uiState.emptyRateAttemptsByHeadKey.get(activeHeadKey) || 0) < 2 &&
        hasNonZeroMeasuredQtys(activeHeadQtys)
    );
    const addedSyncRateLoading = shouldHoldPendingRates && !uiState.ratesLoadingHeadKeys.has(activeHeadKey);
    if (addedSyncRateLoading) {
      uiState.ratesLoadingHeadKeys.add(activeHeadKey);
    }

    try {
      refreshTotalsBar(doc, ctx, cachedRe);

      const reInfo =
        cachedRe ||
        (ctx.reEstMainId ? await ensureReListLoaded(ctx, false) : EMPTY_RE_INFO);
      if (uiState.workGen !== startGen || !isEmbookWorkspaceActive(doc)) return;
      if (seq !== syncSeq) {
        const latestCtx = resolveEmbookContext(doc);
        if (getHeadKey(latestCtx) === activeHeadKey && !latestCtx.headingTransitionPending) {
          refreshTotalsBar(doc, latestCtx, reInfo);
        }
        return;
      }

      if (hasSelectedSpec && isEmbookEntryActive(doc) && uiState.activeSpecId === ctx.headspecid) {
        if (!reInfo || !reInfo.ok || !reInfo.reEstId) {
          renderBar(doc, ctx, reInfo || EMPTY_RE_INFO, null);
        } else {
          uiState.activeReEstId = reInfo.reEstId;
          const tbeData =
            uiState.tbeByKey.get(`${reInfo.reEstId}|${ctx.headspecid}`) ||
            (await loadTbeForSpec(ctx, reInfo, false));
          if (uiState.workGen !== startGen || !isEmbookWorkspaceActive(doc)) return;
          if (seq !== syncSeq) return;
          if (isEmbookEntryActive(doc) && uiState.activeSpecId === ctx.headspecid) {
            renderBar(doc, ctx, reInfo, tbeData);
          }
        }
      }

      const docSpecIds = leftRows.map((r) => r.headspecid);
      const { sanctioned } = await ensureHeadingSanctionedAndRates(ctx, reInfo, false, docSpecIds);
      if (addedSyncRateLoading) {
        uiState.ratesLoadingHeadKeys.delete(activeHeadKey);
      }
      if (uiState.workGen !== startGen || !isEmbookWorkspaceActive(doc)) return;
      const latestCtx = resolveEmbookContext(doc);
      const sameHead = getHeadKey(latestCtx) === activeHeadKey && !latestCtx.headingTransitionPending;
      if (seq !== syncSeq) {
        if (sameHead) {
          refreshTotalsBar(doc, latestCtx, reInfo);
        }
        return;
      }
      if (sanctioned && sanctioned.ok) {
        renderEmbookLeftQtyChips(doc, sanctioned);
      }
      refreshTotalsBar(doc, latestCtx, reInfo);

      if (latestCtx.headingTabs && latestCtx.headingTabs.length > 1) {
        runPhase2BackgroundValuation(doc, latestCtx, reInfo);
      }
    } finally {
      if (addedSyncRateLoading) {
        uiState.ratesLoadingHeadKeys.delete(activeHeadKey);
      }
    }
  }

  function scheduleSync(docOverride) {
    const doc = docOverride || (hasDocument ? document : null);
    if (!doc) return;
    if (syncTimer) clearTimeout(syncTimer);
    syncTimer = setTimeout(() => {
      syncTimer = null;
      syncNow(doc);
    }, 90);
  }

  async function flushPendingTasks() {
    if (syncTimer) {
      clearTimeout(syncTimer);
      syncTimer = null;
    }
    let prev = null;
    while (prev !== sessionQueue) {
      prev = sessionQueue;
      await prev;
    }
  }

  function isInternalEmbookNode(node) {
    if (!node) return true;
    if (node.nodeType === 3) {
      return !String(node.nodeValue || '').trim();
    }
    if (node.nodeType !== undefined && node.nodeType !== 1) return true;
    return Boolean(
      (typeof node.matches === 'function' && node.matches(EMB_INTERNAL_SELECTOR)) ||
        (typeof node.closest === 'function' && node.closest(EMB_INTERNAL_SELECTOR))
    );
  }

  function startObserver() {
    if (!hasDocument || typeof MutationObserver === 'undefined' || !document.body) return;
    if (activeObserver) return;
    activeObserver = new MutationObserver((mutations) => {
      for (let i = 0; i < mutations.length; i++) {
        const m = mutations[i];
        const t = m.target;
        if (t && t.closest && t.closest(EMB_INTERNAL_SELECTOR)) continue;
        const added = m.addedNodes || [];
        const removed = m.removedNodes || [];
        if (added.length === 0 && removed.length === 0) continue;
        for (let a = 0; a < added.length; a++) {
          if (!isInternalEmbookNode(added[a])) {
            scheduleSync(document);
            return;
          }
        }
        for (let r = 0; r < removed.length; r++) {
          if (!isInternalEmbookNode(removed[r])) {
            scheduleSync(document);
            return;
          }
        }
      }
    });
    activeObserver.observe(document.body, { childList: true, subtree: true });
    syncNow(document);
  }

  if (hasDocument) {
    if (!P3H.overlay) {
      startObserver();
    } else {
      syncNow(document);
    }
  }

  const embookReTbeApi = Object.freeze({
    isEmbookWorkspaceActive,
    isEmbookEntryActive,
    resolveEmbookContext,
    parseReListEditableEstimate,
    parseReBasicDetailsEditable,
    extractEnteredMbookQty,
    extractEmbookLeftSpecRows,
    renderEmbookSanctionedChipHtml,
    renderEmbookLeftQtyChips,
    clearEmbookLeftQtyChips,
    computeAutoPrefillTbe,
    computeDeductPreview,
    computeMbookValuation,
    invalidateWorkCaches,
    runSerializedTask,
    withReSessionFromEmbook,
    isInternalEmbookNode,
    refreshBarForRemarks,
    syncNow,
    scheduleSync,
    flushPendingTasks,
  });

  P3H.embookReTbe = embookReTbeApi;

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = embookReTbeApi;
  }
})(typeof window !== 'undefined' ? window : globalThis);
