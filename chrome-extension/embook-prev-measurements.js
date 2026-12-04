/**
 * PRICE 3.0 Helper — e-MBook Movable Modeless "Previous (N)" Popup Modal
 *
 * Passively captures previous measurement headings from `#pt-slide-right #m2`
 * (`#pt-specifications2`) when browsing the e-MB ENTRY overview, and mounts a
 * read-only `Previous (N)` toggle button in `#pt-slide-right ul#tabs` whenever
 * an entry or edit form (`#addmeasurementtabsaveform` / `#mbookmeasurementeditform`)
 * is open.
 *
 * Opening `Previous (N)` displays a movable, modeless floating popup modal on
 * `document.body` (never hiding `#m2`), allowing simultaneous editing of
 * quantities in the parent measurement form.
 */
(function (globalScope) {
  'use strict';

  const hasDocument = typeof document !== 'undefined';
  if (hasDocument && globalScope.__P3H_EMB_PREV_LOADED__) return;
  if (hasDocument) {
    globalScope.__P3H_EMB_PREV_LOADED__ = true;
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
    P3H.extractor ||
    (typeof require === 'function'
      ? (() => {
          try {
            return require('./extractor.js');
          } catch (_e) {
            return null;
          }
        })()
      : null);
  const embookReTbe =
    P3H.embookReTbe ||
    (typeof require === 'function'
      ? (() => {
          try {
            return require('./embook-re-tbe.js');
          } catch (_e) {
            return null;
          }
        })()
      : null);

  const INTERNAL_SELECTOR = shared.P3H_UI_INTERNAL_SELECTOR;

  const cleanSingleLine =
    shared && typeof shared.cleanSingleLine === 'function'
      ? shared.cleanSingleLine
      : (str) => String(str == null ? '' : str).replace(/\s+/g, ' ').trim();

  const escapeHtml =
    shared && typeof shared.escapeHtml === 'function'
      ? shared.escapeHtml
      : (str) =>
          String(str == null ? '' : str)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');

  function parseNumericValue(rawText) {
    const cleaned = cleanSingleLine(rawText).replace(/,/g, '');
    if (!cleaned) return null;
    if (/^[+-]?\d+(?:\.\d+)?$/.test(cleaned)) {
      const n = Number(cleaned);
      return Number.isFinite(n) ? n : null;
    }
    return null;
  }

  function formatQty3(num) {
    const n = Number(num);
    if (!Number.isFinite(n)) return '—';
    return (Math.round(n * 1000) / 1000).toFixed(3);
  }

  function readElValue(el) {
    if (!el) return '';
    if (el.value !== undefined && el.value !== null && el.value !== '') {
      return String(el.value).trim();
    }
    if (typeof el.getAttribute === 'function') {
      const attr = el.getAttribute('value');
      if (attr !== null && attr !== undefined) return String(attr).trim();
    }
    return '';
  }

  const ONCLICK_REGEX_CACHE = new Map();
  let cachedDomParser = null;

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

  function isSessionExpiredPayload(raw) {
    if (extractor && typeof extractor.isJsonSessionExpiredPayload === 'function') {
      if (extractor.isJsonSessionExpiredPayload(raw)) return true;
    }
    const trimmed = String(raw == null ? '' : raw).trim();
    if (!trimmed) return false;
    if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
      try {
        const obj = JSON.parse(trimmed);
        if (obj && obj.sessionExpired === true) return true;
        if (obj && typeof obj.status === 'string' && obj.status.trim().toUpperCase() === 'A') {
          return true;
        }
        if (
          obj &&
          typeof obj.message === 'string' &&
          /session\s*expired|invalid\s*session|invalid\s*token|no[_\s]*token|please\s*login/i.test(
            obj.message
          )
        ) {
          return true;
        }
      } catch (_e) {
        return false;
      }
      return false;
    }
    const hasLoginMarker =
      /<form[^>]*id=["']?loginForm["']?/i.test(trimmed) ||
      /Session\s*Expired|Invalid\s*Session|Invalid\s*Token|NO_TOKEN|Please\s*Login/i.test(trimmed);
    const hasMeasurementMarkup = /mcheckbox|pt-sp-top|pt-specifications2/i.test(trimmed);
    return hasLoginMarker && !hasMeasurementMarkup;
  }

  function isSessionExpiredError(err) {
    if (!err) return false;
    const msg = String(err.message || err || '');
    return (
      err.code === 'SESSION_EXPIRED' ||
      err.code === 'NO_TOKEN' ||
      /SESSION_EXPIRED|NO_TOKEN|Session\s*Expired|Invalid\s*Token/i.test(msg)
    );
  }

  function parseHtmlFragment(html) {
    const raw = String(html == null ? '' : html).trim();
    if (!raw) return null;
    const normalized = /<table\b|<html\b|<body\b/i.test(raw)
      ? raw
      : `<table><tbody>${raw}</tbody></table>`;
    if (extractor && typeof extractor.parseHtmlString === 'function') {
      try {
        return extractor.parseHtmlString(normalized);
      } catch (_e) {
        // Fallback if DOMParser is unavailable inside extractor.parseHtmlString
      }
    }
    if (typeof DOMParser !== 'undefined') {
      if (!cachedDomParser) cachedDomParser = new DOMParser();
      return cachedDomParser.parseFromString(normalized, 'text/html');
    }
    if (
      hasDocument &&
      document.implementation &&
      typeof document.implementation.createHTMLDocument === 'function'
    ) {
      const doc = document.implementation.createHTMLDocument('');
      doc.documentElement.innerHTML = normalized;
      return doc;
    }
    return null;
  }

  function getDirectCells(tr) {
    if (!tr || !tr.children) return [];
    const cells = [];
    for (let i = 0; i < tr.children.length; i++) {
      const ch = tr.children[i];
      const tag = String(ch.tagName || '').toUpperCase();
      if (tag === 'TD' || tag === 'TH') cells.push(ch);
    }
    return cells;
  }

  function isActionCell(td) {
    if (!td || typeof td.querySelector !== 'function') return false;
    if (td.querySelector('.dropdown, .dropdown-menu, ul, button, a[onclick]')) return true;
    const txt = cleanSingleLine(td.textContent);
    return /^(?:action|edit|delete|edit\s+delete)$/i.test(txt);
  }

  function parseMeasurementRowTr(tr) {
    if (!tr || typeof tr.querySelector !== 'function') return null;
    const cb = tr.querySelector('input[name="mcheckbox"]');
    if (!cb) return null;
    const tds = getDirectCells(tr);
    if (tds.length < 2) return null;

    let cbIdx = tds.findIndex((td) => td.querySelector && td.querySelector('input[name="mcheckbox"]'));
    if (cbIdx < 0) cbIdx = 0;

    const description = cleanSingleLine(tds[cbIdx + 1] ? tds[cbIdx + 1].textContent : '');
    const no = cleanSingleLine(tds[cbIdx + 2] ? tds[cbIdx + 2].textContent : '');
    const length = cleanSingleLine(tds[cbIdx + 3] ? tds[cbIdx + 3].textContent : '');
    const width = cleanSingleLine(tds[cbIdx + 4] ? tds[cbIdx + 4].textContent : '');
    const height = cleanSingleLine(tds[cbIdx + 5] ? tds[cbIdx + 5].textContent : '');
    const coeff = cleanSingleLine(tds[cbIdx + 6] ? tds[cbIdx + 6].textContent : '');
    const qty = parseNumericValue(tds[cbIdx + 7] ? tds[cbIdx + 7].textContent : '');
    let unit = '';
    const unitCell = tds[cbIdx + 8];
    if (unitCell && !isActionCell(unitCell)) {
      unit = cleanSingleLine(unitCell.textContent);
    }

    return {
      id: readElValue(cb),
      description,
      no,
      length,
      width,
      height,
      coeff,
      qty,
      unit,
    };
  }

  function isOverviewSpecTable(tbl) {
    if (!tbl || typeof tbl.closest !== 'function') return Boolean(tbl);
    if (String(tbl.id || '') === 'measure_table') return false;
    if (
      tbl.closest(
        '#addmeasurementtabsaveform, #mbookmeasurementeditform, #measure_table, #m1, #pt-slide-left'
      )
    ) {
      return false;
    }
    return true;
  }

  /**
   * Finds the overview `#pt-specifications2` table scoped strictly to
   * `#pt-slide-right #m2` (checking `#m2` before `#m1` so `embookaeprevioustab.pro`
   * fragments containing both `#m2` and sibling `#m1` resolve cleanly).
   */
  function findScopedOverviewTable(root) {
    if (!root || typeof root.querySelector !== 'function') return null;
    const rootId = String(root.id || '');
    if (rootId === 'm1' || rootId === 'pt-slide-left') return null;
    if (typeof root.closest === 'function' && root.closest('#m1, #pt-slide-left')) {
      return null;
    }

    const rightPane = rootId === 'pt-slide-right' ? root : root.querySelector('#pt-slide-right');
    const m2 =
      rootId === 'm2'
        ? root
        : rightPane
          ? rightPane.querySelector('#m2')
          : root.querySelector('#m2');
    if (m2) {
      const candidate = m2.querySelector('#pt-specifications2') || m2.querySelector('table');
      return isOverviewSpecTable(candidate) ? candidate : null;
    }
    if (rightPane) return null;

    if (root.querySelector('#m1') || root.querySelector('#pt-slide-left')) {
      return null;
    }

    const candidate =
      rootId === 'pt-specifications2'
        ? root
        : root.querySelector('#pt-specifications2') || root.querySelector('table');
    return isOverviewSpecTable(candidate) ? candidate : null;
  }

  function extractRowExpandId(tr) {
    if (!tr || typeof tr.querySelector !== 'function') return '';
    const triggerEl = tr.querySelector('[onclick*="rowExpand"]');
    if (triggerEl) {
      const elId = String(triggerEl.id || '').trim();
      if (elId) return elId;
      const args = extractCallArgs(triggerEl.getAttribute('onclick') || '', 'rowExpand');
      if (args[0] && !/this\.id/i.test(args[0])) return String(args[0]).trim();
    }
    const rowOnclick = (typeof tr.getAttribute === 'function' && tr.getAttribute('onclick')) || '';
    const rowArgs = extractCallArgs(rowOnclick, 'rowExpand');
    if (rowArgs[0] && !/this\.id/i.test(rowArgs[0])) return String(rowArgs[0]).trim();
    return String(tr.id || '').trim();
  }

  function extractHeadIdFromTopRow(tr) {
    const cb = tr.querySelector('input[name="mcheadheckbox"]');
    if (cb) {
      const v = readElValue(cb);
      if (v) return v;
    }
    const rowOnclick = (typeof tr.getAttribute === 'function' && tr.getAttribute('onclick')) || '';
    const rowExpandArgs = extractCallArgs(rowOnclick, 'rowExpand');
    if (rowExpandArgs[1]) return String(rowExpandArgs[1]).trim();
    const rowLoadArgs = extractCallArgs(rowOnclick, 'load_measurements');
    if (rowLoadArgs[0]) return String(rowLoadArgs[0]).trim();

    const triggerEl = tr.querySelector('[onclick*="rowExpand"], [onclick*="load_measurements"]');
    if (triggerEl) {
      const oc = triggerEl.getAttribute('onclick') || '';
      const exArgs = extractCallArgs(oc, 'rowExpand');
      if (exArgs[1]) return String(exArgs[1]).trim();
      const lmArgs = extractCallArgs(oc, 'load_measurements');
      if (lmArgs[0]) return String(lmArgs[0]).trim();
    }
    const rowId = String(tr.id || '').trim();
    const idMatch = rowId.match(/^tr-(.+)$/i);
    return idMatch ? idMatch[1].trim() : '';
  }

  function extractAssetLabel(td) {
    if (!td) return '';
    const items =
      typeof td.querySelectorAll === 'function'
        ? Array.from(td.querySelectorAll('.dropdown-item'))
        : [];
    if (items.length > 0) {
      const labels = items
        .map((el) => cleanSingleLine(el.textContent))
        .filter((t) => t && !/^no\s+asset\s+selected$/i.test(t));
      return labels.join(', ');
    }
    const raw = cleanSingleLine(td.textContent);
    if (!raw || /^asset\s*:?$/i.test(raw) || /^no\s+asset\s+selected$/i.test(raw)) return '';
    return raw;
  }

  /**
   * Parses previous measurement headings from `#pt-slide-right #m2 #pt-specifications2`.
   */
  function parsePreviousHeadingsFromDoc(root) {
    const table = findScopedOverviewTable(root);
    if (!table) return [];

    const rows = Array.from(table.querySelectorAll('tr'));
    const headings = [];
    let current = null;

    for (let i = 0; i < rows.length; i++) {
      const tr = rows[i];
      if (tr.closest && tr.closest('#measure_table, #addmeasurementtabsaveform, #mbookmeasurementeditform')) {
        continue;
      }
      const cls = String((typeof tr.getAttribute === 'function' && tr.getAttribute('class')) || '');
      const isTopRow =
        (typeof tr.matches === 'function' && tr.matches('tr.pt-sp-top')) ||
        /\bpt-sp-top\b/.test(cls);

      if (isTopRow) {
        const mbookentryheadId = extractHeadIdFromTopRow(tr);
        const rowExpandId = extractRowExpandId(tr);
        const rowId =
          rowExpandId || (mbookentryheadId ? `tr-${mbookentryheadId}` : '');
        const tds = getDirectCells(tr);

        let mgnIdx = tds.findIndex((td) => /^MGN:/i.test(cleanSingleLine(td.textContent)));
        if (mgnIdx < 0) {
          const hasLeadingCb = Boolean(
            tds[0] && tds[0].querySelector && tds[0].querySelector('input[type="checkbox"]')
          );
          mgnIdx = hasLeadingCb ? 2 : 1;
        }

        const mgnLabel = cleanSingleLine(tds[mgnIdx] ? tds[mgnIdx].textContent : '');
        const typeOrTitleCell = tds[mgnIdx + 1];
        const colSpanAttr =
          typeOrTitleCell && typeof typeOrTitleCell.getAttribute === 'function'
            ? Number(typeOrTitleCell.getAttribute('colspan') || 1)
            : 1;
        const isCompactLiveRow =
          mgnIdx >= 0 && (colSpanAttr >= 2 || tds.length <= mgnIdx + 4);

        let headingTitle = '';
        let measurementType = '';
        let entryDate = '';
        let assetLabel = '';
        let totalQty = null;
        let unit = '';

        if (isCompactLiveRow) {
          measurementType = cleanSingleLine(typeOrTitleCell ? typeOrTitleCell.textContent : '');
          entryDate = cleanSingleLine(tds[mgnIdx + 2] ? tds[mgnIdx + 2].textContent : '');
          assetLabel = extractAssetLabel(tds[mgnIdx + 3]);
        } else {
          headingTitle = cleanSingleLine(typeOrTitleCell ? typeOrTitleCell.textContent : '');
          measurementType = cleanSingleLine(tds[mgnIdx + 2] ? tds[mgnIdx + 2].textContent : '');
          entryDate = cleanSingleLine(tds[mgnIdx + 3] ? tds[mgnIdx + 3].textContent : '');
          assetLabel = extractAssetLabel(tds[mgnIdx + 4]);
          totalQty = parseNumericValue(tds[mgnIdx + 5] ? tds[mgnIdx + 5].textContent : '');
          unit = cleanSingleLine(tds[mgnIdx + 6] ? tds[mgnIdx + 6].textContent : '');
        }

        current = {
          mbookentryheadId,
          rowId,
          mgnLabel,
          headingTitle,
          measurementType,
          entryDate,
          assetLabel,
          totalQty,
          unit,
          rows: [],
        };
        if (mbookentryheadId || headingTitle || mgnLabel) {
          headings.push(current);
        } else {
          current = null;
        }
        continue;
      }

      if (!current) continue;

      const parsedRow = parseMeasurementRowTr(tr);
      if (parsedRow) {
        current.rows.push(parsedRow);
        if (!current.unit && parsedRow.unit) current.unit = parsedRow.unit;
        continue;
      }

      if (/\browexpand\b/.test(cls)) {
        const summaryCells = getDirectCells(tr);
        const totalIdx = summaryCells.findIndex((td) =>
          /^total\s*:?$/i.test(cleanSingleLine(td.textContent))
        );
        if (totalIdx >= 0) {
          for (let b = 0; b < totalIdx; b++) {
            if (isActionCell(summaryCells[b])) continue;
            const titleCandidate = cleanSingleLine(summaryCells[b].textContent);
            if (titleCandidate && !current.headingTitle) {
              current.headingTitle = titleCandidate;
            }
          }
          for (let c = totalIdx + 1; c < summaryCells.length; c++) {
            if (isActionCell(summaryCells[c])) continue;
            const txt = cleanSingleLine(summaryCells[c].textContent);
            if (!txt) continue;
            const maybeNum = parseNumericValue(txt);
            if (maybeNum !== null && current.totalQty === null) {
              current.totalQty = maybeNum;
            } else if (maybeNum === null && !current.unit && !/^total$/i.test(txt)) {
              current.unit = txt;
            }
          }
        } else if (summaryCells.length === 1) {
          const txt = cleanSingleLine(summaryCells[0].textContent);
          if (txt && !current.headingTitle && !/^total$/i.test(txt)) {
            current.headingTitle = txt;
          }
        }
      }
    }

    return headings;
  }

  /**
   * Parses `load_measurements.pro` JSON or HTML `<tr>` payload into normalized rows.
   */
  function parseLoadedMeasurementRows(raw) {
    const emptyFailure = (sessionExpired = false) => ({
      ok: false,
      sessionExpired: Boolean(sessionExpired),
      mbookEntryHeadId: '',
      headingTitle: '',
      totalQty: null,
      unit: '',
      rows: [],
    });

    if (raw == null) return emptyFailure(false);
    if (isSessionExpiredPayload(raw)) return emptyFailure(true);

    let htmlStr = '';
    let mbookEntryHeadId = '';
    const trimmed = String(raw).trim();
    if (!trimmed) return emptyFailure(false);

    if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
      try {
        const obj = JSON.parse(trimmed);
        if (!obj || typeof obj !== 'object') return emptyFailure(false);
        mbookEntryHeadId = String(
          obj.mbookEntryHeadId || obj.mbookentryheadId || obj.mbookentryheadid || ''
        ).trim();
        htmlStr = String(obj.data || obj.html || '').trim();
        if (isSessionExpiredPayload(htmlStr)) return emptyFailure(true);
      } catch (_e) {
        return emptyFailure(false);
      }
    } else {
      htmlStr = trimmed;
    }

    if (!htmlStr) {
      return {
        ok: true,
        sessionExpired: false,
        mbookEntryHeadId,
        headingTitle: '',
        totalQty: null,
        unit: '',
        rows: [],
      };
    }

    const doc = parseHtmlFragment(htmlStr);
    if (!doc) return emptyFailure(false);

    const trs = Array.from(doc.querySelectorAll('tr'));
    const rows = [];
    let headingTitle = '';
    let totalQty = null;
    let unit = '';

    for (let i = 0; i < trs.length; i++) {
      const tr = trs[i];
      const parsedRow = parseMeasurementRowTr(tr);
      if (parsedRow) {
        rows.push(parsedRow);
        if (!unit && parsedRow.unit) unit = parsedRow.unit;
        continue;
      }

      const tds = getDirectCells(tr);
      if (tds.length === 0) continue;

      const totalIdx = tds.findIndex((td) => /^total\s*:?$/i.test(cleanSingleLine(td.textContent)));
      if (totalIdx >= 0) {
        for (let j = totalIdx + 1; j < tds.length; j++) {
          if (isActionCell(tds[j])) continue;
          const cellTxt = cleanSingleLine(tds[j].textContent);
          if (!cellTxt) continue;
          const num = parseNumericValue(cellTxt);
          if (num !== null && totalQty === null) {
            totalQty = num;
          } else if (totalQty !== null && !unit) {
            unit = cellTxt;
          }
        }
        continue;
      }

      if (!headingTitle) {
        if (tds.length === 1) {
          const singleTxt = cleanSingleLine(tds[0].textContent);
          if (singleTxt && !/^total$/i.test(singleTxt)) headingTitle = singleTxt;
        } else if (
          tds.length >= 2 &&
          /^\d+\.?$/.test(cleanSingleLine(tds[0].textContent))
        ) {
          const candidate = cleanSingleLine(tds[1].textContent);
          if (candidate) headingTitle = candidate;
        }
      }
    }

    return {
      ok: true,
      sessionExpired: false,
      mbookEntryHeadId,
      headingTitle,
      totalQty,
      unit,
      rows,
    };
  }

  function resolveM2Container(rightPaneOrDoc) {
    if (!rightPaneOrDoc || typeof rightPaneOrDoc.querySelector !== 'function') return null;
    if (String(rightPaneOrDoc.id || '') === 'm2') return rightPaneOrDoc;
    const rightPane =
      String(rightPaneOrDoc.id || '') === 'pt-slide-right'
        ? rightPaneOrDoc
        : rightPaneOrDoc.querySelector('#pt-slide-right');
    if (rightPane) return rightPane.querySelector('#m2');
    return null;
  }

  /**
   * Detects whether `#pt-slide-right #m2` currently has a measurement add or edit form open.
   */
  function detectActiveEntryState(rightPane) {
    const m2 = resolveM2Container(rightPane);
    if (!m2) return { mode: 'none', activeHeadId: '' };

    const addForm = m2.querySelector('#addmeasurementtabsaveform');
    if (addForm && (!addForm.closest || !addForm.closest('#editHeadingModal'))) {
      let activeHeadId = '';
      const saveBtn = m2.querySelector('[onclick*="saveMeasurementsEmbook"]');
      if (saveBtn && (!saveBtn.closest || !saveBtn.closest('#editHeadingModal'))) {
        const args = extractCallArgs(saveBtn.getAttribute('onclick') || '', 'saveMeasurementsEmbook');
        if (args[0]) activeHeadId = String(args[0]).trim();
      }
      if (!activeHeadId) {
        const hidEl =
          addForm.querySelector('#mbookentryheadid, input[name*="mbookentryheadid" i]') ||
          m2.querySelector('#mbookentryheadid, input[name*="mbookentryheadid" i]');
        if (hidEl && (!hidEl.closest || !hidEl.closest('#editHeadingModal'))) {
          activeHeadId = readElValue(hidEl);
        }
      }
      return { mode: 'new', activeHeadId };
    }

    const editForm = m2.querySelector('#mbookmeasurementeditform, form[id*="mbookmeasurementedit" i]');
    if (editForm && (!editForm.closest || !editForm.closest('#editHeadingModal'))) {
      let activeHeadId = '';
      const hidEl =
        editForm.querySelector('#mbookentryheadid, input[name*="mbookentryheadid" i]') ||
        m2.querySelector('#mbookentryheadid, input[name*="mbookentryheadid" i]');
      if (hidEl && (!hidEl.closest || !hidEl.closest('#editHeadingModal'))) {
        activeHeadId = readElValue(hidEl);
      }
      if (!activeHeadId) {
        const saveBtn = m2.querySelector(
          '[onclick*="saveMeasurementsEmbook"], [onclick*="updateMeasurementsEmbook"]'
        );
        if (saveBtn && (!saveBtn.closest || !saveBtn.closest('#editHeadingModal'))) {
          const oc = saveBtn.getAttribute('onclick') || '';
          const args =
            extractCallArgs(oc, 'saveMeasurementsEmbook')[0] ||
            extractCallArgs(oc, 'updateMeasurementsEmbook')[0];
          if (args) activeHeadId = String(args).trim();
        }
      }
      return { mode: 'edit', activeHeadId };
    }

    const fallbackSave = m2.querySelector(
      '#measure_table, [onclick*="saveMeasurementsEmbook"], [onclick*="updateMeasurementsEmbook"]'
    );
    if (
      fallbackSave &&
      (!fallbackSave.closest || !fallbackSave.closest('#editHeadingModal')) &&
      !m2.querySelector('#pt-specifications2')
    ) {
      const oc = fallbackSave.getAttribute ? fallbackSave.getAttribute('onclick') || '' : '';
      const args =
        extractCallArgs(oc, 'saveMeasurementsEmbook')[0] ||
        extractCallArgs(oc, 'updateMeasurementsEmbook')[0];
      const hidEl = m2.querySelector('#mbookentryheadid, input[name*="mbookentryheadid" i]');
      const activeHeadId = String(args || (hidEl ? readElValue(hidEl) : '')).trim();
      return { mode: /updateMeasurementsEmbook/i.test(oc) ? 'edit' : 'new', activeHeadId };
    }

    return { mode: 'none', activeHeadId: '' };
  }

  function resolveSpecContext(doc) {
    const out = {
      activityId: '',
      estHeadId: '',
      headspecid: '',
      workKey: '',
    };
    if (!doc || typeof doc.querySelector !== 'function') return out;

    if (embookReTbe && typeof embookReTbe.resolveEmbookContext === 'function') {
      try {
        const reCtx = embookReTbe.resolveEmbookContext(doc) || {};
        if (reCtx.activityId) out.activityId = String(reCtx.activityId).trim();
        if (reCtx.estHeadId) out.estHeadId = String(reCtx.estHeadId).trim();
        if (reCtx.headspecid) out.headspecid = String(reCtx.headspecid).trim();
      } catch (_e) {}
    }

    if (!out.estHeadId) {
      out.estHeadId = readElValue(doc.querySelector('#current_head_Id'));
    }

    if (!out.activityId) {
      const actCandidates = [
        ['#pt-slide-left ul#tabs a.active[onclick*="callembookAE"]', 'callembookAE'],
        ['#pt-slide-left ul#tabs a[onclick*="callembookAE"]', 'callembookAE'],
        ['#pt-slide-right ul#tabs a[onclick*="callembookprevioustab"]', 'callembookprevioustab'],
        ['#pt-slide-left [onclick*="callembookprevioustab"]', 'callembookprevioustab'],
      ];
      for (let i = 0; i < actCandidates.length && !out.activityId; i++) {
        const el = doc.querySelector(actCandidates[i][0]);
        if (!el) continue;
        const args = extractCallArgs(el.getAttribute('onclick') || '', actCandidates[i][1]);
        if (args[0]) out.activityId = String(args[0]).trim();
      }
    }

    if (!out.headspecid) {
      const specInput =
        doc.querySelector('#pt-slide-right #esthead_sepcid') ||
        doc.querySelector('#pt-slide-right #estheadspec_id') ||
        doc.querySelector('#pt-slide-right input[name="estheadspecid"]') ||
        doc.querySelector('#esthead_sepcid');
      if (specInput) out.headspecid = readElValue(specInput);
    }

    if (!out.headspecid) {
      const tabEl =
        doc.querySelector('#pt-slide-right ul#tabs a[onclick*="callembookprevioustab"]') ||
        doc.querySelector('#pt-slide-right ul#tabs a[onclick*="callcoefftab"]') ||
        doc.querySelector('#pt-slide-right ul#tabs a[onclick*="callmbookcoefficienttab"]');
      if (tabEl) {
        const oc = tabEl.getAttribute('onclick') || '';
        const args =
          extractCallArgs(oc, 'callembookprevioustab')[1] ||
          extractCallArgs(oc, 'callcoefftab')[1] ||
          extractCallArgs(oc, 'callmbookcoefficienttab')[1];
        if (args) out.headspecid = String(args).trim();
      }
    }

    out.workKey = `${out.activityId}|${out.estHeadId}`;
    return out;
  }

  // ---------------------------------------------------------------------------
  // Module State, Serialization & Caches
  // ---------------------------------------------------------------------------
  const MAX_HEADINGS_CACHE = 50;
  const MAX_ROWS_CACHE = 200;

  const state = {
    workKey: '',
    headingsBySpecKey: new Map(), // `${activityId}|${headspecid}` -> Array<heading>
    rowsByHeadKey: new Map(), // `${activityId}|${headspecid}|${headId}` -> { rows, totalQty, unit, headingTitle }
    headingsInFlight: new Map(),
    rowsInFlight: new Map(),
    expandedHeadIds: new Set(),
    loadingHeadIds: new Set(),
    loadingOverview: false,
    errorByHeadId: new Map(),
    overviewError: '',
    lastEntrySignature: '',
    lastOverviewSignature: '',
    lastOverviewTableRef: null,
    lastOverviewRowCount: -1,
    lastOverviewSpecKey: '',
    modalOpen: false,
    modalPos: null,
  };

  function setBoundedCache(map, key, val, maxSize) {
    if (map.has(key)) map.delete(key);
    map.set(key, val);
    while (map.size > maxSize) {
      const oldestKey = map.keys().next().value;
      map.delete(oldestKey);
    }
  }

  let localQueue = Promise.resolve();
  let activeObserver = null;
  let syncTimer = null;
  let activeDragCleanup = null;
  const boundTabsUls = new WeakSet();
  const boundModals = new WeakSet();
  const boundDragHeaders = new WeakSet();

  function getPostForm(deps) {
    if (deps && typeof deps.postForm === 'function') return deps.postForm;
    if (extractor && typeof extractor.postForm === 'function') return extractor.postForm;
    if (P3H.extractor && typeof P3H.extractor.postForm === 'function') return P3H.extractor.postForm;
    return null;
  }

  function runSerialized(fn) {
    if (embookReTbe && typeof embookReTbe.runSerializedTask === 'function') {
      return embookReTbe.runSerializedTask(fn);
    }
    const next = localQueue.then(fn, fn);
    localQueue = next.then(
      () => {},
      () => {}
    );
    return next;
  }

  function makeSpecKey(ctx) {
    return `${ctx.activityId || ''}|${ctx.headspecid || ''}`;
  }

  function makeHeadKey(specKey, headId) {
    return `${specKey}|${headId || ''}`;
  }

  function clearSpecRowCache(specKey) {
    const prefix = `${specKey}|`;
    for (const key of Array.from(state.rowsByHeadKey.keys())) {
      if (key.startsWith(prefix)) state.rowsByHeadKey.delete(key);
    }
    state.errorByHeadId.clear();
  }

  function clearAllCaches() {
    state.headingsBySpecKey.clear();
    state.rowsByHeadKey.clear();
    state.headingsInFlight.clear();
    state.rowsInFlight.clear();
    state.expandedHeadIds.clear();
    state.loadingHeadIds.clear();
    state.loadingOverview = false;
    state.errorByHeadId.clear();
    state.overviewError = '';
    state.lastOverviewSignature = '';
    state.lastOverviewTableRef = null;
    state.lastOverviewRowCount = -1;
    state.lastOverviewSpecKey = '';
  }

  function getModalEl(docOrRightPane, explicitDoc) {
    if (explicitDoc && typeof explicitDoc.querySelector === 'function') {
      return explicitDoc.querySelector('#p3h-emb-prev-modal');
    }
    const owner =
      docOrRightPane &&
      (docOrRightPane.ownerDocument || (docOrRightPane.body ? docOrRightPane : null));
    if (owner && typeof owner.querySelector === 'function') {
      return owner.querySelector('#p3h-emb-prev-modal');
    }
    return hasDocument && document && typeof document.querySelector === 'function'
      ? document.querySelector('#p3h-emb-prev-modal')
      : null;
  }

  function isPrevTabOpen(rightPane, doc) {
    if (state.modalOpen) return true;
    const modal = getModalEl(rightPane, doc);
    return Boolean(modal && modal.classList && modal.classList.contains('p3h-emb-prev-open'));
  }

  function openPrevTab(rightPane, doc) {
    state.modalOpen = true;
    const modal = getModalEl(rightPane, doc);
    if (modal && modal.classList) {
      modal.classList.add('p3h-emb-prev-open');
    }
    const prevTabLink =
      rightPane && typeof rightPane.querySelector === 'function'
        ? rightPane.querySelector('#p3h-emb-prev-tab-link')
        : null;
    if (prevTabLink && prevTabLink.classList) {
      prevTabLink.classList.add('is-open');
    }
  }

  function closePrevTab(rightPane, doc) {
    state.modalOpen = false;
    const modal = getModalEl(rightPane, doc);
    if (modal && modal.classList) {
      modal.classList.remove('p3h-emb-prev-open');
    }
    const prevTabLink =
      rightPane && typeof rightPane.querySelector === 'function'
        ? rightPane.querySelector('#p3h-emb-prev-tab-link')
        : null;
    if (prevTabLink && prevTabLink.classList) {
      prevTabLink.classList.remove('is-open');
    }
  }

  function unmount(doc) {
    const targetDoc = doc || (hasDocument ? document : null);
    if (activeDragCleanup) {
      try {
        activeDragCleanup();
      } catch (_e) {}
      activeDragCleanup = null;
    }
    state.modalOpen = false;
    if (!targetDoc || typeof targetDoc.querySelector !== 'function') return;
    const rightPane = targetDoc.querySelector('#pt-slide-right');
    if (rightPane) closePrevTab(rightPane, targetDoc);
    const tabItem = targetDoc.querySelector('#p3h-emb-prev-tab-item');
    if (tabItem && typeof tabItem.remove === 'function') tabItem.remove();
    const modal = targetDoc.querySelector('#p3h-emb-prev-modal');
    if (modal && typeof modal.remove === 'function') modal.remove();
    state.lastEntrySignature = '';
  }

  // ---------------------------------------------------------------------------
  // Network Loaders (Read-Only, Serialized)
  // ---------------------------------------------------------------------------
  async function fetchPreviousHeadings(ctx, doc, deps) {
    const specKey = makeSpecKey(ctx);
    if (state.headingsInFlight.has(specKey)) {
      return state.headingsInFlight.get(specKey);
    }
    const postForm = getPostForm(deps);
    if (!postForm) {
      state.overviewError = 'HTTP client unavailable';
      return [];
    }

    state.loadingOverview = true;
    state.overviewError = '';

    const p = runSerialized(async () => {
      try {
        const raw = await postForm(
          'embookaeprevioustab.pro',
          {
            activityid: ctx.activityId,
            estheadspecid: ctx.headspecid,
          },
          true
        );
        if (isSessionExpiredPayload(raw)) {
          state.overviewError = 'Session expired. Please reload or re-login to PRICE 3.0.';
          return [];
        }
        const parsedDoc = parseHtmlFragment(raw);
        const list = parsedDoc ? parsePreviousHeadingsFromDoc(parsedDoc) : [];
        setBoundedCache(state.headingsBySpecKey, specKey, list, MAX_HEADINGS_CACHE);
        return list;
      } catch (err) {
        state.overviewError = isSessionExpiredError(err)
          ? 'Session expired. Please reload or re-login to PRICE 3.0.'
          : 'Failed to load previous measurement headings.';
        return [];
      } finally {
        state.loadingOverview = false;
        state.headingsInFlight.delete(specKey);
        if (doc) renderPreviousPane(doc);
      }
    });

    state.headingsInFlight.set(specKey, p);
    return p;
  }

  async function fetchHeadingRows(ctx, heading, doc, deps) {
    const specKey = makeSpecKey(ctx);
    const headId = String(heading.mbookentryheadId || '').trim();
    if (!headId) return null;
    const headKey = makeHeadKey(specKey, headId);

    if (state.rowsByHeadKey.has(headKey)) {
      const val = state.rowsByHeadKey.get(headKey);
      state.rowsByHeadKey.delete(headKey);
      state.rowsByHeadKey.set(headKey, val);
      return val;
    }
    if (state.rowsInFlight.has(headKey)) {
      return state.rowsInFlight.get(headKey);
    }

    const postForm = getPostForm(deps);
    if (!postForm) {
      state.errorByHeadId.set(headId, 'HTTP client unavailable');
      return null;
    }

    state.loadingHeadIds.add(headId);
    state.errorByHeadId.delete(headId);

    const p = runSerialized(async () => {
      try {
        const raw = await postForm(
          'load_measurements.pro',
          {
            activityid: ctx.activityId,
            estheadspecid: ctx.headspecid,
            mbookentryheadId: headId,
            id: heading.rowId || 'rowex1',
          },
          true
        );
        const parsed = parseLoadedMeasurementRows(raw);
        if (parsed.sessionExpired) {
          state.errorByHeadId.set(headId, 'Session expired. Please re-login to PRICE 3.0.');
          return null;
        }
        if (!parsed.ok) {
          state.errorByHeadId.set(headId, 'Unable to parse measurement rows.');
          return null;
        }
        if (heading.totalQty === null && parsed.totalQty !== null) {
          heading.totalQty = parsed.totalQty;
        }
        if (!heading.unit && parsed.unit) {
          heading.unit = parsed.unit;
        }
        if (!heading.headingTitle && parsed.headingTitle) {
          heading.headingTitle = parsed.headingTitle;
        }
        setBoundedCache(state.rowsByHeadKey, headKey, parsed, MAX_ROWS_CACHE);
        return parsed;
      } catch (err) {
        state.errorByHeadId.set(
          headId,
          isSessionExpiredError(err)
            ? 'Session expired. Please re-login to PRICE 3.0.'
            : 'Failed to load measurements.'
        );
        return null;
      } finally {
        state.loadingHeadIds.delete(headId);
        state.rowsInFlight.delete(headKey);
        if (doc && !(deps && deps.suppressRender)) renderPreviousPane(doc);
      }
    });

    state.rowsInFlight.set(headKey, p);
    return p;
  }

  // ---------------------------------------------------------------------------
  // Rendering & Event Handling
  // ---------------------------------------------------------------------------
  function computeSummaryText(filteredHeadings) {
    const count = filteredHeadings.length;
    if (count === 0) return 'Previous Headings (0)';
    const units = new Set(
      filteredHeadings.map((h) => cleanSingleLine(h.unit)).filter(Boolean)
    );
    let allNumeric = true;
    let total = 0;
    for (let i = 0; i < filteredHeadings.length; i++) {
      const q = filteredHeadings[i].totalQty;
      if (typeof q === 'number' && Number.isFinite(q)) {
        total += q;
      } else {
        allNumeric = false;
      }
    }
    if (allNumeric && units.size === 1) {
      const unit = Array.from(units)[0];
      return `Previous Headings (${count}) · Total: ${formatQty3(total)} ${unit}`;
    }
    return `Previous Headings (${count})`;
  }

  function renderHeadingRowsHtml(heading, cached) {
    const rows = cached && Array.isArray(cached.rows) ? cached.rows : [];
    if (rows.length === 0) {
      return '<div class="p3h-emb-prev-empty">No measurement rows recorded under this heading.</div>';
    }
    const bodyHtml = rows
      .map((r) => {
        const desc = escapeHtml(r.description || '—');
        const no = escapeHtml(r.no || '—');
        const len = escapeHtml(r.length || '—');
        const wid = escapeHtml(r.width || '—');
        const hgt = escapeHtml(r.height || '—');
        const coeff = escapeHtml(r.coeff || '—');
        const qty = r.qty !== null && Number.isFinite(r.qty) ? escapeHtml(formatQty3(r.qty)) : '—';
        return `
          <tr>
            <td class="p3h-emb-prev-col-desc">${desc}</td>
            <td class="p3h-emb-prev-col-num">${no}</td>
            <td class="p3h-emb-prev-col-num">${len}</td>
            <td class="p3h-emb-prev-col-num">${wid}</td>
            <td class="p3h-emb-prev-col-num">${hgt}</td>
            <td class="p3h-emb-prev-col-num">${coeff}</td>
            <td class="p3h-emb-prev-col-qty"><b>${qty}</b></td>
          </tr>
        `;
      })
      .join('');
    return `
      <div class="p3h-emb-prev-table-wrap">
        <table class="p3h-emb-prev-table">
          <thead>
            <tr>
              <th>Description</th>
              <th>No</th>
              <th>L</th>
              <th>W</th>
              <th>H</th>
              <th>Coeff</th>
              <th>Qty</th>
            </tr>
          </thead>
          <tbody>${bodyHtml}</tbody>
        </table>
      </div>
    `;
  }

  function renderPreviousPane(doc) {
    if (!doc || typeof doc.querySelector !== 'function') return;
    const rightPane = doc.querySelector('#pt-slide-right');
    if (!rightPane) return;
    const entryState = detectActiveEntryState(rightPane);
    if (entryState.mode === 'none') return;

    const ctx = resolveSpecContext(doc);
    const specKey = makeSpecKey(ctx);
    const allHeadings = state.headingsBySpecKey.get(specKey) || [];
    const activeId = String(entryState.activeHeadId || '').trim();

    const countEl = rightPane.querySelector('#p3h-emb-prev-count');
    if (countEl) countEl.textContent = String(allHeadings.length);

    const modal = doc.querySelector('#p3h-emb-prev-modal');
    if (!modal) return;

    const summaryText = computeSummaryText(allHeadings);
    let bodyHtml = '';

    if (state.loadingOverview && !state.headingsBySpecKey.has(specKey)) {
      bodyHtml = '<div class="p3h-emb-prev-status">Loading previous headings...</div>';
    } else if (state.overviewError) {
      bodyHtml = `<div class="p3h-emb-prev-error">${escapeHtml(state.overviewError)}</div>`;
    } else if (allHeadings.length === 0) {
      bodyHtml =
        '<div class="p3h-emb-prev-empty">No measurement headings recorded for this specification yet.</div>';
    } else {
      bodyHtml = allHeadings
        .map((h) => {
          const hid = String(h.mbookentryheadId || '').trim();
          const isCurrent = Boolean(activeId && hid && hid === activeId);
          const isExpanded = state.expandedHeadIds.has(hid);
          const isLoading = state.loadingHeadIds.has(hid);
          const errMsg = state.errorByHeadId.get(hid);
          const headKey = makeHeadKey(specKey, hid);
          const cached = state.rowsByHeadKey.get(headKey);

          const metaParts = [
            h.mgnLabel,
            h.measurementType,
            h.entryDate,
            h.assetLabel,
          ].filter(Boolean);
          const qtyStr =
            h.totalQty !== null && Number.isFinite(h.totalQty)
              ? `${formatQty3(h.totalQty)}${h.unit ? ' ' + h.unit : ''}`
              : '—';

          let detailHtml = '';
          if (isExpanded) {
            if (isLoading) {
              detailHtml = '<div class="p3h-emb-prev-status">Loading measurements...</div>';
            } else if (errMsg) {
              detailHtml = `<div class="p3h-emb-prev-error">${escapeHtml(errMsg)}</div>`;
            } else if (cached) {
              detailHtml = renderHeadingRowsHtml(h, cached);
            } else {
              detailHtml = '<div class="p3h-emb-prev-status">Loading measurements...</div>';
            }
          }

          return `
            <div class="p3h-emb-prev-card${isExpanded ? ' is-expanded' : ''}${isCurrent ? ' is-current' : ''}">
              <button type="button" class="p3h-emb-prev-head" data-head-id="${escapeHtml(hid)}" aria-expanded="${isExpanded ? 'true' : 'false'}">
                <span class="p3h-emb-prev-chevron">${isExpanded ? '▾' : '▸'}</span>
                <span class="p3h-emb-prev-head-main">
                  <span class="p3h-emb-prev-title">${escapeHtml(h.headingTitle || h.mgnLabel || hid || 'Heading')}${isCurrent ? '<span class="p3h-emb-prev-current-badge">Current</span>' : ''}</span>
                  ${
                    metaParts.length
                      ? `<span class="p3h-emb-prev-meta">${escapeHtml(metaParts.join(' · '))}</span>`
                      : ''
                  }
                </span>
                <span class="p3h-emb-prev-qty">${escapeHtml(qtyStr)}</span>
              </button>
              ${isExpanded ? `<div class="p3h-emb-prev-body">${detailHtml}</div>` : ''}
            </div>
          `;
        })
        .join('');
    }

    const renderSig = `${specKey}|${entryState.mode}|${entryState.activeHeadId}|${summaryText}|${bodyHtml}`;
    if (modal.getAttribute('data-p3h-render-sig') === renderSig && modal.firstElementChild) {
      return;
    }
    modal.setAttribute('data-p3h-render-sig', renderSig);
    modal.innerHTML = `
      <div class="p3h-emb-prev-modal-header">
        <div class="p3h-emb-prev-title-wrap">
          <div class="p3h-emb-prev-modal-title">Previous Measurements</div>
          <div class="p3h-emb-prev-summary">${escapeHtml(summaryText)}</div>
        </div>
        <div class="p3h-emb-prev-actions">
          <button type="button" class="p3h-emb-prev-btn" data-p3h-action="expand-all">Expand All</button>
          <button type="button" class="p3h-emb-prev-btn" data-p3h-action="collapse-all">Collapse All</button>
          <button type="button" class="p3h-emb-prev-btn p3h-emb-prev-refresh" data-p3h-action="refresh" title="Refresh">↻</button>
          <button type="button" class="p3h-emb-prev-btn p3h-emb-prev-close" data-p3h-action="close" title="Close">✕</button>
        </div>
      </div>
      <div class="p3h-emb-prev-list">${bodyHtml}</div>
    `;
    bindModalDrag(modal, doc);
  }

  function bindTabsUlListener(tabsUl, rightPane, doc) {
    if (!tabsUl || boundTabsUls.has(tabsUl)) return;
    boundTabsUls.add(tabsUl);
    tabsUl.addEventListener(
      'click',
      (e) => {
        const target = e && e.target;
        if (!target || typeof target.closest !== 'function') return;

        const prevLink = target.closest('#p3h-emb-prev-tab-link');
        if (prevLink) {
          e.preventDefault();
          e.stopPropagation();
          if (isPrevTabOpen(rightPane, doc)) {
            closePrevTab(rightPane, doc);
          } else {
            openPrevTab(rightPane, doc);
          }
        }
      },
      true
    );
  }

  function bindModalDrag(modal, doc) {
    const header = modal && modal.querySelector('.p3h-emb-prev-modal-header');
    if (!header || boundDragHeaders.has(header)) return;
    boundDragHeaders.add(header);

    header.addEventListener('mousedown', (e) => {
      if (!e || (e.button !== undefined && e.button !== 0)) return;
      const target = e.target;
      if (target && typeof target.closest === 'function' && target.closest('button, [data-p3h-action]')) {
        return;
      }
      if (typeof e.preventDefault === 'function') e.preventDefault();

      if (activeDragCleanup) {
        try {
          activeDragCleanup();
        } catch (_err) {}
        activeDragCleanup = null;
      }

      const rect =
        typeof modal.getBoundingClientRect === 'function'
          ? modal.getBoundingClientRect()
          : {
              left: parseFloat(modal.style && modal.style.left) || 24,
              top: parseFloat(modal.style && modal.style.top) || 110,
              width: 540,
              height: 360,
            };
      const startLeft = Number.isFinite(rect.left) ? rect.left : 24;
      const startTop = Number.isFinite(rect.top) ? rect.top : 110;
      const width = Number.isFinite(rect.width) && rect.width > 0 ? rect.width : 540;
      const startX = Number(e.clientX) || 0;
      const startY = Number(e.clientY) || 0;

      const onMove = (ev) => {
        const dx = (Number(ev && ev.clientX) || 0) - startX;
        const dy = (Number(ev && ev.clientY) || 0) - startY;
        const vw =
          typeof globalScope.innerWidth === 'number' && globalScope.innerWidth > 0
            ? globalScope.innerWidth
            : 1280;
        const vh =
          typeof globalScope.innerHeight === 'number' && globalScope.innerHeight > 0
            ? globalScope.innerHeight
            : 800;
        const maxLeft = Math.max(8, vw - width - 8);
        const maxTop = Math.max(8, vh - 48);
        const nextLeft = Math.min(maxLeft, Math.max(8, Math.round(startLeft + dx)));
        const nextTop = Math.min(maxTop, Math.max(8, Math.round(startTop + dy)));
        modal.style = modal.style || {};
        modal.style.left = `${nextLeft}px`;
        modal.style.top = `${nextTop}px`;
        state.modalPos = { left: nextLeft, top: nextTop };
      };

      const cleanup = () => {
        if (doc && typeof doc.removeEventListener === 'function') {
          doc.removeEventListener('mousemove', onMove);
          doc.removeEventListener('mouseup', cleanup);
        }
        if (activeDragCleanup === cleanup) activeDragCleanup = null;
      };

      activeDragCleanup = cleanup;
      if (doc && typeof doc.addEventListener === 'function') {
        doc.addEventListener('mousemove', onMove);
        doc.addEventListener('mouseup', cleanup);
      }
    });
  }

  function bindPrevPaneListeners(modal, doc) {
    if (!modal || boundModals.has(modal)) return;
    boundModals.add(modal);
    modal.addEventListener('click', (e) => {
      const target = e && e.target;
      if (!target || typeof target.closest !== 'function') return;

      const actionBtn = target.closest('[data-p3h-action]');
      if (actionBtn) {
        const action = actionBtn.getAttribute('data-p3h-action') || '';
        const rightPane = doc.querySelector('#pt-slide-right');
        const ctx = resolveSpecContext(doc);
        const specKey = makeSpecKey(ctx);
        const list = state.headingsBySpecKey.get(specKey) || [];

        if (action === 'close') {
          closePrevTab(rightPane, doc);
          return;
        }
        if (action === 'collapse-all') {
          state.expandedHeadIds.clear();
          renderPreviousPane(doc);
          return;
        }
        if (action === 'expand-all') {
          const promises = [];
          for (let i = 0; i < list.length; i++) {
            const h = list[i];
            const hid = String(h.mbookentryheadId || '').trim();
            if (!hid) continue;
            state.expandedHeadIds.add(hid);
            const headKey = makeHeadKey(specKey, hid);
            if (!state.rowsByHeadKey.has(headKey)) {
              promises.push(fetchHeadingRows(ctx, h, doc, { suppressRender: true }));
            }
          }
          renderPreviousPane(doc);
          if (promises.length > 0) {
            Promise.allSettled(promises).then(() => renderPreviousPane(doc));
          }
          return;
        }
        if (action === 'refresh') {
          state.headingsBySpecKey.delete(specKey);
          clearSpecRowCache(specKey);
          state.expandedHeadIds.clear();
          fetchPreviousHeadings(ctx, doc);
          renderPreviousPane(doc);
          return;
        }
      }

      const headBtn = target.closest('[data-head-id]');
      if (headBtn) {
        const hid = String(headBtn.getAttribute('data-head-id') || '').trim();
        if (!hid) return;
        const ctx = resolveSpecContext(doc);
        const specKey = makeSpecKey(ctx);
        if (state.expandedHeadIds.has(hid)) {
          state.expandedHeadIds.delete(hid);
          renderPreviousPane(doc);
          return;
        }
        state.expandedHeadIds.add(hid);
        const headKey = makeHeadKey(specKey, hid);
        if (!state.rowsByHeadKey.has(headKey)) {
          const heading =
            (state.headingsBySpecKey.get(specKey) || []).find(
              (h) => String(h.mbookentryheadId || '').trim() === hid
            ) || { mbookentryheadId: hid, rowId: `tr-${hid}` };
          fetchHeadingRows(ctx, heading, doc);
        }
        renderPreviousPane(doc);
      }
    });
  }

  function ensureMounted(doc, rightPane) {
    const tabsUl = rightPane.querySelector('ul#tabs');
    const hostBody = doc.body || doc.documentElement || rightPane;
    if (!tabsUl || !hostBody) return false;

    let tabItem = tabsUl.querySelector('#p3h-emb-prev-tab-item');
    if (!tabItem) {
      tabItem = doc.createElement('li');
      tabItem.id = 'p3h-emb-prev-tab-item';
      tabItem.className = 'nav-item p3h-emb-prev-ui';
      tabItem.innerHTML =
        '<a id="p3h-emb-prev-tab-link" class="nav-link small text-uppercase" href="javascript:void(0)">Previous (<span id="p3h-emb-prev-count">0</span>)</a>';
      const rightAnchor = tabsUl.querySelector('li.pt-tab-right, .pt-tab-right');
      if (rightAnchor && typeof tabsUl.insertBefore === 'function') {
        tabsUl.insertBefore(tabItem, rightAnchor);
      } else {
        tabsUl.appendChild(tabItem);
      }
    }
    const prevTabLink = tabItem.querySelector('#p3h-emb-prev-tab-link');
    if (prevTabLink && prevTabLink.classList) {
      if (state.modalOpen) prevTabLink.classList.add('is-open');
      else prevTabLink.classList.remove('is-open');
    }

    let modal = doc.querySelector('#p3h-emb-prev-modal');
    if (!modal) {
      modal = doc.createElement('div');
      modal.id = 'p3h-emb-prev-modal';
      modal.className = `p3h-emb-prev-modal p3h-emb-prev-ui${state.modalOpen ? ' p3h-emb-prev-open' : ''}`;
      modal.style = modal.style || {};
      modal.style.left = `${(state.modalPos && state.modalPos.left) || 24}px`;
      modal.style.top = `${(state.modalPos && state.modalPos.top) || 110}px`;
      hostBody.appendChild(modal);
    } else if (modal.classList) {
      if (state.modalOpen) modal.classList.add('p3h-emb-prev-open');
      else modal.classList.remove('p3h-emb-prev-open');
    }

    bindTabsUlListener(tabsUl, rightPane, doc);
    bindPrevPaneListeners(modal, doc);
    return true;
  }

  /**
   * Synchronizes passive heading capture and tab mount state with the live DOM.
   */
  function syncNow(docInput, deps) {
    const doc = docInput || (hasDocument ? document : null);
    if (!doc || typeof doc.querySelector !== 'function') return;

    const rightPane = doc.querySelector('#pt-slide-right');
    if (!rightPane) {
      unmount(doc);
      return;
    }

    const ctx = resolveSpecContext(doc);
    if (state.workKey && ctx.workKey && state.workKey !== ctx.workKey) {
      clearAllCaches();
    }
    if (ctx.workKey) state.workKey = ctx.workKey;

    const specKey = makeSpecKey(ctx);
    const entryState = detectActiveEntryState(rightPane);

    if (entryState.mode === 'none') {
      unmount(doc);
      state.expandedHeadIds.clear();
      const overviewTable = findScopedOverviewTable(rightPane);
      if (overviewTable) {
        const rowCount = overviewTable.querySelectorAll('tr').length;
        if (
          overviewTable === state.lastOverviewTableRef &&
          rowCount === state.lastOverviewRowCount &&
          specKey === state.lastOverviewSpecKey
        ) {
          return;
        }
        state.lastOverviewTableRef = overviewTable;
        state.lastOverviewRowCount = rowCount;
        state.lastOverviewSpecKey = specKey;
        const parsed = parsePreviousHeadingsFromDoc(rightPane);
        const ovSig = `${specKey}|${parsed.map((h) => `${h.mbookentryheadId}:${h.totalQty}:${h.rows.length}`).join(',')}`;
        if (ovSig !== state.lastOverviewSignature) {
          state.lastOverviewSignature = ovSig;
          setBoundedCache(state.headingsBySpecKey, specKey, parsed, MAX_HEADINGS_CACHE);
          clearSpecRowCache(specKey);
          for (let i = 0; i < parsed.length; i++) {
            const h = parsed[i];
            if (h.mbookentryheadId && Array.isArray(h.rows) && h.rows.length > 0) {
              setBoundedCache(
                state.rowsByHeadKey,
                makeHeadKey(specKey, h.mbookentryheadId),
                {
                  ok: true,
                  sessionExpired: false,
                  mbookEntryHeadId: h.mbookentryheadId,
                  headingTitle: h.headingTitle,
                  totalQty: h.totalQty,
                  unit: h.unit,
                  rows: h.rows,
                },
                MAX_ROWS_CACHE
              );
            }
          }
        }
      }
      return;
    }

    state.lastOverviewSignature = '';
    state.lastOverviewTableRef = null;
    state.lastOverviewRowCount = -1;
    state.lastOverviewSpecKey = '';
    if (!ensureMounted(doc, rightPane)) return;

    const entrySig = `${specKey}|${entryState.mode}|${entryState.activeHeadId}`;
    if (entrySig !== state.lastEntrySignature) {
      state.lastEntrySignature = entrySig;
      state.expandedHeadIds.clear();
    }

    if (!state.headingsBySpecKey.has(specKey) && !state.headingsInFlight.has(specKey)) {
      fetchPreviousHeadings(ctx, doc, deps);
    }

    renderPreviousPane(doc);
  }

  function scheduleSync(doc) {
    if (syncTimer) return;
    syncTimer = setTimeout(() => {
      syncTimer = null;
      syncNow(doc);
    }, 30);
  }

  async function flushPendingTasks() {
    if (syncTimer) {
      clearTimeout(syncTimer);
      syncTimer = null;
    }
    if (embookReTbe && typeof embookReTbe.flushPendingTasks === 'function') {
      await embookReTbe.flushPendingTasks();
    }
    let prev = null;
    while (prev !== localQueue) {
      prev = localQueue;
      await prev;
    }
  }

  function isInternalNode(node) {
    if (!node) return true;
    if (node.nodeType === 3) {
      return !String(node.nodeValue || '').trim();
    }
    if (node.nodeType !== undefined && node.nodeType !== 1) return true;
    return Boolean(
      (typeof node.matches === 'function' && node.matches(INTERNAL_SELECTOR)) ||
        (typeof node.closest === 'function' && node.closest(INTERNAL_SELECTOR))
    );
  }

  function startObserver() {
    if (!hasDocument || typeof MutationObserver === 'undefined' || !document.body) return;
    if (activeObserver) return;
    activeObserver = new MutationObserver((mutations) => {
      for (let i = 0; i < mutations.length; i++) {
        const m = mutations[i];
        const t = m.target;
        if (t && t.closest && t.closest(INTERNAL_SELECTOR)) continue;
        const added = m.addedNodes || [];
        const removed = m.removedNodes || [];
        if (added.length === 0 && removed.length === 0) continue;
        for (let a = 0; a < added.length; a++) {
          if (!isInternalNode(added[a])) {
            scheduleSync(document);
            return;
          }
        }
        for (let r = 0; r < removed.length; r++) {
          if (!isInternalNode(removed[r])) {
            scheduleSync(document);
            return;
          }
        }
      }
    });
    activeObserver.observe(document.body, { childList: true, subtree: true });
    syncNow(document);
  }

  function stopObserver() {
    if (activeObserver) {
      activeObserver.disconnect();
      activeObserver = null;
    }
    if (syncTimer) {
      clearTimeout(syncTimer);
      syncTimer = null;
    }
  }

  if (hasDocument) {
    if (!P3H.overlay) {
      startObserver();
    } else {
      syncNow(document);
    }
  }

  const api = Object.freeze({
    parsePreviousHeadingsFromDoc,
    parseLoadedMeasurementRows,
    detectActiveEntryState,
    openPrevTab,
    closePrevTab,
    unmount,
    clearAllCaches,
    syncNow,
    scheduleSync,
    flushPendingTasks,
    stopObserver,
  });

  P3H.embookPrevMeasurements = api;

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(typeof window !== 'undefined' ? window : globalThis);
