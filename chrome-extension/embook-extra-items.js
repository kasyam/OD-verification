/**
 * PRICE 3.0 Helper — e-MBook Extra Item Heading & Batch Multi-Add Module
 *
 * Provides a self-contained modal workflow on the e-MBook workspace to:
 *  1) Create a new Extra Item Heading in the active editable RE (`Tab 2`),
 *  2) Satisfy the Proposal / Excess Rates Prerequisite Gate when required,
 *  3) Browse DSR/SOR chapters and Observed Data (OD) catalogs with 120ms debounced
 *     filtering and 50-row windowed pagination for OD memory safety,
 *  4) Queue selections across chapters and OD into a persistent cart and batch-save
 *     all queued extra items inside one locked RE session (`Tab 1`).
 */
(function (globalScope) {
  'use strict';

  const P3H = (globalScope.__P3H__ = globalScope.__P3H__ || {});
  const hasDocument = typeof document !== 'undefined';

  const MODAL_ID = 'p3h-emb-extra-modal';
  const DSR_PAGE_SIZE = 50;
  const OD_PAGE_SIZE = 50;
  const SEARCH_DEBOUNCE_MS = 120;
  const CATALOG_FETCH_TIMEOUT_MS = 180000;
  const CATALOG_FETCH_RETRIES = 0;
  const DSR_CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000;
  const OD_CACHE_TTL_MS = 3 * 24 * 60 * 60 * 1000;
  const OD_SESSION_FRESH_MS = 10 * 60 * 1000;
  const MAX_MEM_CATALOG_ENTRIES = 25;
  const SAFE_ENDPOINT_RE = /^[a-z0-9_.-]+\.(?:pro|do)$/i;
  const SESSION_ERR_RE = /SESSION_EXPIRED|NO_TOKEN/i;

  let activeModalHandle = null;
  let cachedDomParser = null;
  const memoryCatalogCache = new Map();

  function clearMemoryCatalogCache() {
    memoryCatalogCache.clear();
  }

  function getDb() {
    return P3H.db || null;
  }

  function touchMemoryCatalogCache(cacheKey, entry) {
    if (!cacheKey || !entry) return;
    memoryCatalogCache.delete(cacheKey);
    memoryCatalogCache.set(cacheKey, entry);
    while (memoryCatalogCache.size > MAX_MEM_CATALOG_ENTRIES) {
      const oldestKey = memoryCatalogCache.keys().next().value;
      if (oldestKey === undefined) break;
      memoryCatalogCache.delete(oldestKey);
    }
  }

  function sanitizeCatalogItemsForCache(items) {
    if (!Array.isArray(items)) return [];
    const out = new Array(items.length);
    for (let i = 0; i < items.length; i++) {
      const it = items[i] || {};
      const clean = {
        desc: it.desc || '',
        unit: it.unit || '',
        rateText: it.rateText || '',
        rate: it.rate === undefined ? null : it.rate,
      };
      if (it.specid !== undefined) clean.specid = it.specid;
      if (it.specCode !== undefined) clean.specCode = it.specCode;
      if (it.code !== undefined) clean.code = it.code;
      if (it.ver !== undefined) clean.ver = it.ver;
      out[i] = clean;
    }
    return out;
  }

  async function readCatalogCache(cacheKey, maxAgeMs) {
    if (!cacheKey) return null;
    if (memoryCatalogCache.has(cacheKey)) {
      const memEntry = memoryCatalogCache.get(cacheKey);
      touchMemoryCatalogCache(cacheKey, memEntry);
      const ageMs = Math.max(0, Date.now() - (Number(memEntry && memEntry.fetchedAt) || 0));
      return {
        entry: memEntry,
        fresh: typeof maxAgeMs === 'number' ? ageMs <= maxAgeMs : true,
        ageMs,
      };
    }
    const db = getDb();
    if (db && typeof db.getCatalogCache === 'function') {
      try {
        const dbEntry = await db.getCatalogCache(cacheKey);
        if (dbEntry && typeof dbEntry === 'object') {
          touchMemoryCatalogCache(cacheKey, dbEntry);
          const ageMs = Math.max(0, Date.now() - (Number(dbEntry.fetchedAt) || 0));
          return {
            entry: dbEntry,
            fresh: typeof maxAgeMs === 'number' ? ageMs <= maxAgeMs : true,
            ageMs,
          };
        }
      } catch (_e) {}
    }
    return null;
  }

  function writeCatalogCache(entry) {
    if (!entry || !entry.cacheKey) return;
    const stored = {
      ...entry,
      items: sanitizeCatalogItemsForCache(entry.items),
      fetchedAt: Number(entry.fetchedAt) || Date.now(),
    };
    touchMemoryCatalogCache(stored.cacheKey, stored);
    const db = getDb();
    if (db && typeof db.putCatalogCache === 'function') {
      try {
        Promise.resolve(db.putCatalogCache(stored)).catch(() => {});
      } catch (_e) {}
    }
  }

  function getShared() {
    return P3H.shared || {};
  }

  function getExtractor() {
    return P3H.extractor || {};
  }

  function getReBatch() {
    return P3H.reBatch || {};
  }

  function getEmbookReTbe() {
    return P3H.embookReTbe || {};
  }

  function cleanSingleLine(text) {
    const shared = getShared();
    if (typeof shared.cleanSingleLine === 'function') return shared.cleanSingleLine(text);
    return String(text == null ? '' : text)
      .replace(/\u00a0/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function escapeHtml(str) {
    const shared = getShared();
    if (typeof shared.escapeHtml === 'function') return shared.escapeHtml(str);
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatInr(num) {
    const shared = getShared();
    if (typeof shared.formatInr === 'function') return shared.formatInr(num);
    return (Number(num) || 0).toLocaleString('en-IN', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
  }

  function parseUnitRateNumber(rateText) {
    const reBatch = getReBatch();
    if (typeof reBatch.parseUnitRateNumber === 'function') {
      return reBatch.parseUnitRateNumber(rateText);
    }
    const cleaned = String(rateText == null ? '' : rateText).replace(/,/g, '');
    const m = cleaned.match(/-?\d+(?:\.\d+)?/);
    if (!m) return null;
    const n = Number(m[0]);
    return Number.isFinite(n) ? n : null;
  }

  function isSafePortalEndpoint(url) {
    const reBatch = getReBatch();
    if (typeof reBatch.isSafePortalEndpoint === 'function') {
      return reBatch.isSafePortalEndpoint(url);
    }
    return Boolean(url && SAFE_ENDPOINT_RE.test(String(url).trim()));
  }

  function isSessionErr(err) {
    if (!err) return false;
    const msg = String(err.message || err || '');
    return err.code === 'SESSION_EXPIRED' || err.code === 'NO_TOKEN' || SESSION_ERR_RE.test(msg);
  }

  function isSessionExpiredPayload(text) {
    const raw = String(text || '').trim();
    if (!raw) return false;
    if (raw.startsWith('{') && raw.endsWith('}')) {
      try {
        const obj = JSON.parse(raw);
        if (obj && typeof obj.status === 'string' && obj.status.trim().toUpperCase() === 'A') {
          return true;
        }
      } catch (_e) {}
    }
    return /Session\s*Expired|Invalid\s*Session|Invalid\s*Token|Please\s*Login/i.test(raw) &&
      !/call_extra_item|estimationContextCode|ratesofextraitem|specform|extra_item_od/i.test(raw);
  }

  function parseHtmlDoc(html) {
    const raw = String(html || '');
    if (typeof DOMParser !== 'undefined') {
      if (!cachedDomParser) cachedDomParser = new DOMParser();
      return cachedDomParser.parseFromString(raw, 'text/html');
    }
    if (hasDocument && document.implementation && typeof document.implementation.createHTMLDocument === 'function') {
      const doc = document.implementation.createHTMLDocument('');
      doc.documentElement.innerHTML = raw;
      return doc;
    }
    return null;
  }

  function readElValue(el) {
    if (!el) return '';
    if (el.value !== undefined && el.value !== null && el.value !== '') {
      return String(el.value);
    }
    if (typeof el.getAttribute === 'function') {
      const attr = el.getAttribute('value');
      if (attr !== null && attr !== undefined) return String(attr);
    }
    return '';
  }

  function extractCallArgs(onclickStr, fnName) {
    const raw = String(onclickStr || '');
    if (!raw || !fnName) return [];
    const escaped = String(fnName).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`\\b${escaped}\\s*\\(([^)]*)\\)`, 'i');
    const m = raw.match(re);
    if (!m || m[1] === undefined) return [];
    const args = [];
    const parts = m[1].split(',');
    for (let i = 0; i < parts.length; i++) {
      const cleaned = parts[i].trim().replace(/^['"]|['"]$/g, '').trim();
      args.push(cleaned);
    }
    return args;
  }

  function extractFormHiddenFields(rootEl, excludeNames) {
    const out = {};
    if (!rootEl || typeof rootEl.querySelectorAll !== 'function') return out;
    const excluded = new Set(['price_token', 'gtoken'].concat(Array.isArray(excludeNames) ? excludeNames : []));
    const inputs = Array.from(rootEl.querySelectorAll('input[type="hidden"], input[type="HIDDEN"]'));
    for (let i = 0; i < inputs.length; i++) {
      const inp = inputs[i];
      const name = String((inp.getAttribute && inp.getAttribute('name')) || inp.name || '').trim();
      if (!name || excluded.has(name) || excluded.has(name.toLowerCase())) continue;
      out[name] = readElValue(inp);
    }
    return out;
  }

  function normalizeExtraHeadingDesc(raw) {
    const cleaned = cleanSingleLine(raw);
    if (!cleaned) return '';
    return /\(Extra Item Heading\)\s*$/i.test(cleaned)
      ? cleaned
      : `${cleaned}(Extra Item Heading)`;
  }

  function isExtraHeadingEntry(h) {
    if (!h || typeof h !== 'object') return false;
    const order = String(h.headOrder || h.orderNo || '').trim();
    const label = String(h.label || h.name || '').trim();
    return Boolean(h.isExtraHead || /^E\d+$/i.test(order) || /\(Extra Item Heading\)/i.test(label));
  }

  function normalizeReHeading(h) {
    if (!h) return null;
    const headId = String(h.headId || '').trim();
    if (!headId) return null;
    const headOrder = String(h.headOrder || h.orderNo || '').trim();
    const name = cleanSingleLine(h.name || '');
    const label = cleanSingleLine(h.label || (headOrder && name ? `${headOrder}. ${name}` : name || `Heading ${headId}`));
    return {
      headId,
      headOrder,
      orderNo: headOrder,
      name,
      label,
      isActive: Boolean(h.isActive),
      isExtraHead: isExtraHeadingEntry({ isExtraHead: h.isExtraHead, headOrder, label }),
    };
  }

  function filterExtraHeadings(headings) {
    if (!Array.isArray(headings)) return [];
    const out = [];
    for (let i = 0; i < headings.length; i++) {
      const norm = normalizeReHeading(headings[i]);
      if (norm && norm.isExtraHead) out.push(norm);
    }
    return out;
  }

  function parseRePrimeInfo(html) {
    if (isSessionExpiredPayload(html)) {
      return { ok: false, sessionExpired: true, estEditId: '', headings: [], error: 'Session expired' };
    }
    const doc = parseHtmlDoc(html);
    if (!doc) {
      return { ok: false, sessionExpired: false, estEditId: '', headings: [], error: 'Unable to parse RE page' };
    }
    const editEl =
      doc.querySelector('#estEditId') ||
      doc.querySelector('input[name="esteditid"]') ||
      doc.querySelector('#esteditid');
    const estEditId = cleanSingleLine(readElValue(editEl));

    const reBatch = getReBatch();
    const rawHeadings =
      typeof reBatch.extractReHeadingsList === 'function' ? reBatch.extractReHeadingsList(doc) : [];
    const headings = [];
    for (let i = 0; i < rawHeadings.length; i++) {
      const norm = normalizeReHeading(rawHeadings[i]);
      if (norm) headings.push(norm);
    }

    return { ok: true, sessionExpired: false, estEditId, headings };
  }

  function parseDataTypesHtml(html) {
    if (isSessionExpiredPayload(html)) {
      return { ok: false, sessionExpired: true, options: [], error: 'Session expired' };
    }
    const doc = parseHtmlDoc(html);
    if (!doc) {
      return { ok: false, sessionExpired: false, options: [], error: 'Unable to parse heading types' };
    }

    const formBookType = cleanSingleLine(
      readElValue(doc.querySelector('#bookType, input[name="bookType"]'))
    );
    const formBookCode = cleanSingleLine(
      readElValue(doc.querySelector('#bookCode, input[name="bookCode"]'))
    );
    const sel =
      doc.querySelector('#estimationContextCode') ||
      doc.querySelector('select[name="estimationContextCode"]');
    const options = [];
    if (sel && typeof sel.querySelectorAll === 'function') {
      const optEls = Array.from(sel.querySelectorAll('option'));
      for (let i = 0; i < optEls.length; i++) {
        const opt = optEls[i];
        const value = cleanSingleLine(readElValue(opt));
        if (!value || value === '-1') continue;
        const label = cleanSingleLine(opt.textContent || value);
        const attrBookType = cleanSingleLine(
          (opt.getAttribute && (opt.getAttribute('data-booktype') || opt.getAttribute('data-book-type'))) || ''
        );
        const attrBookCode = cleanSingleLine(
          (opt.getAttribute && (opt.getAttribute('data-bookcode') || opt.getAttribute('data-book-code'))) || ''
        );

        let bookType = attrBookType;
        let bookCode = attrBookCode;
        if (!bookType && !bookCode) {
          const splitMatch = value.match(/^([^~|^:,]+)[~|^:,]([^~|^:,]+)$/);
          if (splitMatch) {
            bookType = splitMatch[1].trim();
            bookCode = splitMatch[2].trim();
          } else {
            bookType = formBookType || value;
            bookCode = value || formBookCode;
          }
        } else {
          if (!bookType) bookType = formBookType || value;
          if (!bookCode) bookCode = value || formBookCode;
        }
        options.push({ value, label, bookType, bookCode });
      }
    }

    return { ok: true, sessionExpired: false, options };
  }

  function parseJsonActionResponse(text) {
    const raw = String(text || '').trim();
    if (!raw) {
      return { ok: false, isJson: false, sessionExpired: false, busstatus: '', url: '', message: 'Empty response' };
    }
    if (isSessionExpiredPayload(raw)) {
      return { ok: false, isJson: raw.startsWith('{'), sessionExpired: true, busstatus: '', url: '', message: 'Session expired' };
    }
    if (raw.startsWith('{') && raw.endsWith('}')) {
      try {
        const obj = JSON.parse(raw);
        const busstatus = String((obj && obj.busstatus) || '').trim().toUpperCase();
        const url = String((obj && obj.url) || '').trim();
        const message = cleanSingleLine(
          (obj && (obj.message || obj.msg || obj.errormsg || obj.error || obj.detail || obj.title)) || ''
        );
        return {
          ok: busstatus !== 'F',
          isJson: true,
          sessionExpired: false,
          busstatus,
          url,
          message,
          headid: obj && obj.headid !== undefined && obj.headid !== null ? String(obj.headid).trim() : '',
          esteditid: obj && obj.esteditid !== undefined && obj.esteditid !== null ? String(obj.esteditid).trim() : '',
          estid: obj && obj.estid !== undefined && obj.estid !== null ? String(obj.estid).trim() : '',
          estheadspecid:
            obj && obj.estheadspecid !== undefined && obj.estheadspecid !== null
              ? String(obj.estheadspecid).trim()
              : '',
          rawObj: obj,
        };
      } catch (_e) {}
    }
    const isErrHtml =
      /<div[^>]+class=["'][^"']*alert-danger/i.test(raw) ||
      /HTTP\s*Status\s*(?:4\d\d|5\d\d)|Exception\s*Report/i.test(raw);
    return {
      ok: !isErrHtml,
      isJson: false,
      sessionExpired: false,
      busstatus: '',
      url: '',
      message: isErrHtml ? 'Portal returned an error response' : '',
      headid: '',
      esteditid: '',
      estid: '',
      estheadspecid: '',
    };
  }

  function normalizeProposalDate(raw) {
    const cleaned = cleanSingleLine(raw);
    const m = cleaned.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
    if (!m) return '';
    const d = parseInt(m[1], 10);
    const mo = parseInt(m[2], 10);
    const y = parseInt(m[3], 10);
    if (y < 1900 || y > 2100 || mo < 1 || mo > 12 || d < 1 || d > 31) return '';
    const dt = new Date(y, mo - 1, d);
    if (dt.getFullYear() !== y || dt.getMonth() !== mo - 1 || dt.getDate() !== d) return '';
    return `${String(d).padStart(2, '0')}-${String(mo).padStart(2, '0')}-${String(y)}`;
  }

  function parseProposalGateHtml(doc, rawHtml) {
    if (!doc) return { hasGate: false };
    const gateForm = doc.querySelector('#ratesofextraitem');
    const orderedByEl = doc.querySelector('#orderedBy, select[name="orderedBy"]');
    const hasMarker = Boolean(
      gateForm || orderedByEl || /save_excess_rates|save_rates_of_extra_item_param/i.test(String(rawHtml || ''))
    );
    if (!hasMarker) return { hasGate: false };

    const orderedByOptions = [];
    let defaultOrderedBy = '';
    if (orderedByEl && typeof orderedByEl.querySelectorAll === 'function') {
      const opts = Array.from(orderedByEl.querySelectorAll('option'));
      for (let i = 0; i < opts.length; i++) {
        const opt = opts[i];
        const value = cleanSingleLine(readElValue(opt));
        const label = cleanSingleLine(opt.textContent || value);
        if (!value && !label) continue;
        orderedByOptions.push({ value, label });
        if (opt.selected || (opt.hasAttribute && opt.hasAttribute('selected'))) {
          if (value && value !== '-1') defaultOrderedBy = value;
        }
      }
      if (!defaultOrderedBy) {
        const firstValid = orderedByOptions.find((o) => o.value && o.value !== '-1');
        if (firstValid) defaultOrderedBy = firstValid.value;
      }
    }

    const dateInput = doc.querySelector(
      '#dateOfInitiatingProposal, input[name="dateOfInitiatingProposal"], input[name*="InitiatingProposal" i]'
    );
    const dateValue = cleanSingleLine(readElValue(dateInput));

    const minDateEl = doc.querySelector('#mbookCreatedOn, input[name="mbookCreatedOn"]');
    const minDateHint = cleanSingleLine(
      readElValue(minDateEl) || (minDateEl ? minDateEl.textContent : '')
    );

    const scope = gateForm || doc;
    const existsInputs = Array.from(
      scope.querySelectorAll('input[name="isItemExists"], #isItemExists')
    );
    let checkboxEl = null;
    let hiddenExistsEl = null;
    for (let i = 0; i < existsInputs.length; i++) {
      const inp = existsInputs[i];
      const t = String((inp.getAttribute && inp.getAttribute('type')) || inp.type || '').toLowerCase();
      if (t === 'hidden') {
        if (!hiddenExistsEl) hiddenExistsEl = inp;
      } else {
        if (!checkboxEl) checkboxEl = inp;
      }
    }
    const existsEl = checkboxEl || hiddenExistsEl || null;
    const cbVal = checkboxEl ? cleanSingleLine(readElValue(checkboxEl)) : '';
    const hidVal = hiddenExistsEl ? cleanSingleLine(readElValue(hiddenExistsEl)) : '';
    const existsValAttr = cbVal || hidVal;
    const isItemExistsChecked = Boolean(
      checkboxEl && (checkboxEl.checked || (checkboxEl.hasAttribute && checkboxEl.hasAttribute('checked')))
    );

    const hasBoolSignal =
      /^(?:true|false)$/i.test(cbVal) ||
      /^(?:true|false)$/i.test(hidVal) ||
      /setsimilaritemexists|\.val\(\s*(?:true|false)\s*\)/i.test(String(rawHtml || ''));
    let existsCheckedVal = 'true';
    let existsUncheckedVal = 'false';
    if (!hasBoolSignal) {
      if (/^[YN]$/i.test(existsValAttr)) {
        existsCheckedVal = 'Y';
        existsUncheckedVal = 'N';
      } else if (/^[TF]$/i.test(existsValAttr)) {
        existsCheckedVal = 'T';
        existsUncheckedVal = 'F';
      }
    }

    let isItemExistsHidden = false;
    let cur = existsEl;
    while (cur && cur !== gateForm && cur !== doc) {
      const cls = String(
        (cur.getAttribute && cur.getAttribute('class')) || cur.className || ''
      );
      const st = String((cur.getAttribute && cur.getAttribute('style')) || '');
      if (/\b(?:hide|d-none)\b/i.test(cls) || /display\s*:\s*none/i.test(st)) {
        isItemExistsHidden = true;
        break;
      }
      cur = cur.parentElement || cur.parentNode || null;
    }

    const saveTriggerEl = doc.querySelector('[onclick*="save_excess_rates"]');
    const saveArgs = saveTriggerEl
      ? extractCallArgs(saveTriggerEl.getAttribute && saveTriggerEl.getAttribute('onclick'), 'save_excess_rates')
      : [];
    const gateHeadId = cleanSingleLine(saveArgs[0] || '');

    const hiddenFields = extractFormHiddenFields(scope, [
      'orderedBy',
      'dateOfInitiatingProposal',
      'isItemExists',
      'headid',
    ]);

    return {
      hasGate: true,
      orderedByOptions,
      defaultOrderedBy,
      dateValue,
      minDateHint,
      isItemExistsChecked,
      existsValAttr,
      existsCheckedVal,
      existsUncheckedVal,
      isItemExistsHidden,
      gateHeadId,
      hiddenFields,
    };
  }

  function parseCallExtraItemCatalog(html) {
    if (isSessionExpiredPayload(html)) {
      return { ok: false, sessionExpired: true, hasGate: false, books: [], chapters: [], error: 'Session expired' };
    }
    const rawHtml = String(html || '');
    const doc = parseHtmlDoc(rawHtml);
    if (!doc) {
      return { ok: false, sessionExpired: false, hasGate: false, books: [], chapters: [], error: 'Unable to parse catalog' };
    }

    const gate = parseProposalGateHtml(doc, rawHtml);
    if (gate.hasGate) {
      return { ok: true, sessionExpired: false, hasGate: true, gate, books: [], chapters: [] };
    }

    const bookLabelByCode = new Map();
    const bookSelects = Array.from(
      doc.querySelectorAll('select[id*="book" i], select[name*="book" i], select[id*="sor" i]')
    );
    for (let s = 0; s < bookSelects.length; s++) {
      const opts = Array.from(bookSelects[s].querySelectorAll('option'));
      for (let o = 0; o < opts.length; o++) {
        const val = cleanSingleLine(readElValue(opts[o]));
        const lbl = cleanSingleLine(opts[o].textContent);
        if (val && val !== '-1' && lbl && !bookLabelByCode.has(val)) {
          bookLabelByCode.set(val, lbl);
        }
      }
    }

    const chapterTriggers = Array.from(doc.querySelectorAll('[onclick*="call_re_estspecchapter"]'));
    const chapters = [];
    const seenChapterKeys = new Set();
    let currentHeadId = '';

    for (let i = 0; i < chapterTriggers.length; i++) {
      const el = chapterTriggers[i];
      const args = extractCallArgs(el.getAttribute && el.getAttribute('onclick'), 'call_re_estspecchapter');
      const bookcode = cleanSingleLine(args[0]);
      const chaptercode = cleanSingleLine(args[1]);
      const pdivid = cleanSingleLine(args[2]);
      const headid = cleanSingleLine(args[3]);
      if (headid && !currentHeadId) currentHeadId = headid;
      if (!bookcode || !chaptercode) continue;

      const key = `${bookcode}|${chaptercode}`;
      if (seenChapterKeys.has(key)) continue;
      seenChapterKeys.add(key);

      let bookTitle = bookLabelByCode.get(bookcode) || '';
      if (!bookTitle && typeof el.closest === 'function') {
        const panel = el.closest('.panel, .card, .accordion-group, li[class*="book" i], div[id*="collapse" i]');
        if (panel) {
          const prevHeader =
            panel.querySelector('.panel-heading, .panel-title, .card-header, h4, h5') ||
            (panel.previousElementSibling && /heading|header|title/i.test(panel.previousElementSibling.className || '')
              ? panel.previousElementSibling
              : null);
          if (prevHeader) bookTitle = cleanSingleLine(prevHeader.textContent);
        }
      }
      if (!bookTitle) bookTitle = `Book ${bookcode}`;

      const label = cleanSingleLine(el.textContent) || `Chapter ${chaptercode}`;
      chapters.push({
        key,
        bookcode,
        chaptercode,
        pdivid,
        currentheadid: headid,
        bookTitle,
        label,
      });
    }

    const booksMap = new Map();
    for (let i = 0; i < chapters.length; i++) {
      const ch = chapters[i];
      if (!booksMap.has(ch.bookcode)) {
        booksMap.set(ch.bookcode, { bookcode: ch.bookcode, title: ch.bookTitle, chapters: [] });
      }
      booksMap.get(ch.bookcode).chapters.push(ch);
    }

    return {
      ok: true,
      sessionExpired: false,
      hasGate: false,
      gate: null,
      currentHeadId,
      books: Array.from(booksMap.values()),
      chapters,
    };
  }

  function hasClass(el, cls) {
    if (!el || !cls) return false;
    if (el.classList && typeof el.classList.contains === 'function') {
      return el.classList.contains(cls);
    }
    const raw = String(el.className || (el.getAttribute && el.getAttribute('class')) || '');
    return raw.split(/\s+/).includes(cls);
  }

  function extractCleanElementText(el) {
    if (!el) return '';
    if (typeof el.querySelector !== 'function' || !el.querySelector('br')) {
      return cleanSingleLine(el.textContent);
    }
    const parts = [];
    const walk = (node) => {
      if (!node) return;
      if (typeof node === 'string') {
        parts.push(node);
        return;
      }
      if (node.nodeType === 3) {
        parts.push(node.nodeValue || '');
        return;
      }
      const tag = String(node.tagName || '').toUpperCase();
      if (tag === 'BR') {
        parts.push(' ');
        return;
      }
      const children =
        node.childNodes && node.childNodes.length
          ? node.childNodes
          : Array.isArray(node._orderedParts)
            ? node._orderedParts
            : null;
      if (children) {
        for (let i = 0; i < children.length; i++) walk(children[i]);
      } else if (node.textContent) {
        parts.push(node.textContent);
      }
    };
    walk(el);
    return cleanSingleLine(parts.join(''));
  }

  function isHeaderOrSelectAllCheckbox(cb) {
    if (!cb) return true;
    const id = cleanSingleLine(cb.id || (cb.getAttribute && cb.getAttribute('id')) || '');
    if (id === 'estAddSpecCheckbox') return true;
    if (hasClass(cb, 'estCheckAll')) return true;
    if (typeof cb.closest === 'function' && cb.closest('thead')) return true;
    const val = cleanSingleLine(readElValue(cb));
    if (!val || val.toLowerCase() === 'on') return true;
    return false;
  }

  function collectCatalogRowGroup(trTop) {
    if (!trTop) {
      return { trTop: null, trMiddle: null, trBottom: null, isTriplet: false };
    }
    const topHasTripletClass = hasClass(trTop, 'pt-sp-top');
    let trMiddle = null;
    let trBottom = null;
    let cur = trTop.nextElementSibling || null;
    while (cur) {
      if (hasClass(cur, 'pt-sp-top')) break;
      if (
        cur.querySelector &&
        cur.querySelector('input[name="specid[]"], input[name="checkbox"], input.estCheck')
      ) {
        break;
      }
      if (!trMiddle && (hasClass(cur, 'pt-sp-middle') || (cur.querySelector && cur.querySelector('.sp-content')))) {
        trMiddle = cur;
      } else if (!trBottom && hasClass(cur, 'pt-sp-bottom')) {
        trBottom = cur;
      }
      cur = cur.nextElementSibling || null;
    }
    return {
      trTop,
      trMiddle,
      trBottom,
      isTriplet: topHasTripletClass || Boolean(trMiddle) || Boolean(trBottom),
    };
  }

  function extractCatalogDescription(group, cb, codeEl) {
    const { trTop, trMiddle, isTriplet } = group;
    const midContentEl = trMiddle && trMiddle.querySelector ? trMiddle.querySelector('.sp-content') : null;
    if (midContentEl) {
      return { desc: extractCleanElementText(midContentEl), descEl: midContentEl };
    }
    if (trMiddle) {
      return { desc: extractCleanElementText(trMiddle), descEl: trMiddle };
    }
    const topContentEl = trTop && trTop.querySelector ? trTop.querySelector('.sp-content') : null;
    if (topContentEl) {
      return { desc: extractCleanElementText(topContentEl), descEl: topContentEl };
    }
    if (!isTriplet && trTop && trTop.querySelectorAll) {
      const tds = Array.from(trTop.querySelectorAll('td'));
      let longest = '';
      let longestEl = null;
      for (let t = 0; t < tds.length; t++) {
        const td = tds[t];
        if (cb && td.contains && td.contains(cb)) continue;
        if (codeEl && (td === codeEl || (td.contains && td.contains(codeEl)))) continue;
        const txt = extractCleanElementText(td);
        if (txt.length > longest.length) {
          longest = txt;
          longestEl = td;
        }
      }
      return { desc: longest, descEl: longestEl };
    }
    return { desc: '', descEl: null };
  }

  function parseRateAndUnitText(text) {
    const raw = cleanSingleLine(text);
    if (!raw) return { unit: '', rateText: '', rate: null };
    if (raw.startsWith('/')) {
      return { unit: cleanSingleLine(raw.slice(1)), rateText: '', rate: null };
    }
    const mAt = raw.match(/^@?\s*(?:₹|Rs\.?)?\s*([+-]?\d[\d,]*(?:\.\d+)?)(?:\s*\/\s*(.+))?$/i);
    if (mAt) {
      const rate = parseUnitRateNumber(mAt[1]);
      if (rate !== null) {
        return {
          unit: mAt[2] ? cleanSingleLine(mAt[2]) : '',
          rateText: raw,
          rate,
        };
      }
    }
    return { unit: '', rateText: '', rate: null };
  }

  function extractCatalogUnitAndRate(group, excludeEls) {
    const isExcludedTd = (td) => {
      if (!td) return true;
      if (td.querySelector && td.querySelector('input[type="checkbox"]')) return true;
      for (let i = 0; i < excludeEls.length; i++) {
        const ex = excludeEls[i];
        if (ex && (td === ex || (typeof td.contains === 'function' && td.contains(ex)))) {
          return true;
        }
      }
      return false;
    };

    let rateText = '';
    let rate = null;
    let unit = '';

    if (group.isTriplet) {
      if (!group.trBottom || typeof group.trBottom.querySelectorAll !== 'function') {
        return { unit: '', rateText: '', rate: null };
      }
      const tds = Array.from(group.trBottom.querySelectorAll('td'));
      for (let i = tds.length - 1; i >= 0; i--) {
        const td = tds[i];
        const spans = td.querySelectorAll ? Array.from(td.querySelectorAll('span')) : [];
        for (let s = 0; s < spans.length; s++) {
          const txt = cleanSingleLine(spans[s].textContent);
          if (!txt) continue;
          if (txt.startsWith('/')) {
            if (!unit) unit = cleanSingleLine(txt.slice(1));
            continue;
          }
          const parsed = parseRateAndUnitText(txt);
          if (parsed.rate !== null && rate === null) {
            rate = parsed.rate;
            rateText = parsed.rateText;
            if (!unit && parsed.unit) unit = parsed.unit;
          } else if (!unit && txt.length <= 24 && !/^\d[\d,.\s/-]*$/.test(txt) && !/^@/.test(txt)) {
            unit = txt;
          }
        }
        if (rate === null || !unit) {
          const tdTxt = cleanSingleLine(td.textContent);
          if (tdTxt) {
            const parsed = parseRateAndUnitText(tdTxt);
            if (parsed.rate !== null && rate === null) {
              rate = parsed.rate;
              rateText = parsed.rateText;
            }
            if (!unit && parsed.unit) {
              unit = parsed.unit;
            } else if (!unit && tdTxt.startsWith('/')) {
              unit = cleanSingleLine(tdTxt.slice(1));
            } else if (!unit && tdTxt.length <= 24 && !/^\d[\d,.\s/-]*$/.test(tdTxt) && !/^@/.test(tdTxt)) {
              unit = tdTxt;
            }
          }
        }
      }
      return { unit, rateText, rate };
    }

    const row = group.trTop;
    if (!row || typeof row.querySelectorAll !== 'function') {
      return { unit: '', rateText: '', rate: null };
    }
    const tds = Array.from(row.querySelectorAll('td'));
    const explicitRateEl = row.querySelector('.sp-rate, [class*="rate" i]');
    if (explicitRateEl) {
      const txt = cleanSingleLine(explicitRateEl.textContent);
      const parsed = parseUnitRateNumber(txt);
      if (parsed !== null) {
        rateText = txt;
        rate = parsed;
      }
    }

    for (let i = tds.length - 1; i >= 0; i--) {
      const td = tds[i];
      if (isExcludedTd(td)) continue;
      const txt = cleanSingleLine(td.textContent);
      if (!txt) continue;

      if (rate === null && /\d/.test(txt) && !/^\d+$/.test(txt)) {
        const parsedAt = parseRateAndUnitText(txt);
        if (parsedAt.rate !== null) {
          rateText = parsedAt.rateText;
          rate = parsedAt.rate;
          if (!unit && parsedAt.unit) unit = parsedAt.unit;
          continue;
        }
        const parsed = parseUnitRateNumber(txt);
        if (parsed !== null) {
          rateText = txt;
          rate = parsed;
          continue;
        }
      }
      if (!unit && txt.length <= 24 && !/^\d[\d,.\s/-]*$/.test(txt)) {
        unit = txt.startsWith('/') ? cleanSingleLine(txt.slice(1)) : txt;
      }
    }

    if (rate === null) {
      for (let i = tds.length - 1; i >= 0; i--) {
        const td = tds[i];
        if (isExcludedTd(td)) continue;
        const txt = cleanSingleLine(td.textContent);
        const parsed = parseUnitRateNumber(txt);
        if (parsed !== null) {
          rateText = txt;
          rate = parsed;
          break;
        }
      }
    }

    return { unit, rateText, rate };
  }

  function normalizeSpecCodeKey(code) {
    return cleanSingleLine(code);
  }

  function parseHeadingExistingSpecCodes(html) {
    if (!html) return [];
    let doc = parseHtmlDoc(html);
    if (!doc) return [];
    const container = doc.querySelector('#pt-specifications') || doc;
    const codes = new Set();
    let verEls = Array.from(
      container.querySelectorAll('tr.pt-sp-top .sp-version, tr.specSelect .sp-version, #pt-specifications .sp-version')
    );
    if (verEls.length === 0 && container !== doc) {
      verEls = Array.from(doc.querySelectorAll('.sp-version'));
    } else if (verEls.length === 0) {
      verEls = Array.from(container.querySelectorAll('.sp-version'));
    }
    for (let i = 0; i < verEls.length; i++) {
      const tr = typeof verEls[i].closest === 'function' ? verEls[i].closest('tr') : null;
      if (tr && typeof tr.closest === 'function' && tr.closest('thead')) continue;
      const code = normalizeSpecCodeKey(verEls[i].textContent);
      if (code) codes.add(code);
    }
    const specSelectRows = Array.from(container.querySelectorAll('tr.specSelect, tr.pt-sp-top'));
    for (let i = 0; i < specSelectRows.length; i++) {
      const tr = specSelectRows[i];
      if (tr.querySelector && tr.querySelector('.sp-version')) continue;
      if (typeof tr.closest === 'function' && tr.closest('thead')) continue;
      const tds = tr.querySelectorAll ? Array.from(tr.querySelectorAll('td')) : [];
      for (let t = 0; t < tds.length; t++) {
        const txt = normalizeSpecCodeKey(tds[t].textContent);
        if (txt && txt.length <= 40 && !/^(?:\d+\.?)$/.test(txt)) {
          codes.add(txt);
          break;
        }
      }
    }
    doc = null;
    return Array.from(codes);
  }

  function parseDsrSpecDetailsHtml(html) {
    if (isSessionExpiredPayload(html)) {
      return {
        ok: false,
        sessionExpired: true,
        hiddenFields: {},
        saveMeta: {},
        items: [],
        addedItems: [],
        addedCodes: [],
        allItems: [],
        error: 'Session expired',
      };
    }
    let doc = parseHtmlDoc(html);
    if (!doc) {
      return {
        ok: false,
        sessionExpired: false,
        hiddenFields: {},
        saveMeta: {},
        items: [],
        addedItems: [],
        addedCodes: [],
        allItems: [],
        error: 'Unable to parse DSR details',
      };
    }

    const specForm = doc.querySelector('#specform') || doc;
    const hiddenFields = extractFormHiddenFields(specForm, [
      'specid[]',
      'colList',
      'currentheadid',
      'spec_btw_insert',
      'headspecid',
      'bookcode',
      'subheadno',
    ]);

    const saveTrigger =
      specForm.querySelector('[onclick*="save_revised_estimation_spec"]') ||
      (specForm !== doc ? doc.querySelector('[onclick*="save_revised_estimation_spec"]') : null);
    const saveArgs = saveTrigger
      ? extractCallArgs(saveTrigger.getAttribute('onclick'), 'save_revised_estimation_spec')
      : [];
    const saveMeta = {
      curheadid: cleanSingleLine(saveArgs[0] || hiddenFields.curheadid || ''),
      bookcode: cleanSingleLine(saveArgs[1] || ''),
      subheadno: cleanSingleLine(saveArgs[2] || ''),
    };

    const seenIds = new Set();
    const seenAddedCodes = new Set();
    const items = [];
    const addedItems = [];
    const addedCodes = [];
    const allItems = [];

    let topRows = Array.from(specForm.querySelectorAll('tr.pt-sp-top'));
    if (topRows.length === 0 && specForm !== doc) {
      topRows = Array.from(doc.querySelectorAll('tr.pt-sp-top'));
    }

    if (topRows.length > 0) {
      for (let i = 0; i < topRows.length; i++) {
        const trTop = topRows[i];
        if (typeof trTop.closest === 'function' && trTop.closest('thead')) continue;
        const cb = trTop.querySelector ? trTop.querySelector('input[name="specid[]"]') : null;
        const verEl = trTop.querySelector ? trTop.querySelector('.sp-version') : null;
        let codeEl = verEl;
        let specCode = cleanSingleLine(verEl ? verEl.textContent : '');

        if (cb) {
          if (isHeaderOrSelectAllCheckbox(cb)) continue;
          const specid = cleanSingleLine(readElValue(cb));
          if (!specid || seenIds.has(specid)) continue;
          seenIds.add(specid);

          if (!specCode && trTop.querySelectorAll) {
            const tds = Array.from(trTop.querySelectorAll('td'));
            for (let t = 0; t < tds.length; t++) {
              if (tds[t].contains && tds[t].contains(cb)) continue;
              const txt = cleanSingleLine(tds[t].textContent);
              if (txt && txt.length <= 40) {
                specCode = txt;
                codeEl = tds[t];
                break;
              }
            }
          }

          const group = collectCatalogRowGroup(trTop);
          const { desc, descEl } = extractCatalogDescription(group, cb, codeEl);
          const { unit, rateText, rate } = extractCatalogUnitAndRate(group, [descEl, codeEl]);
          const rowItem = {
            specid,
            specCode: specCode || specid,
            desc: desc || 'No description',
            unit,
            rateText,
            rate,
          };
          items.push(rowItem);
          allItems.push(rowItem);
        } else {
          if (!specCode && trTop.querySelectorAll) {
            const tds = Array.from(trTop.querySelectorAll('td'));
            for (let t = 0; t < tds.length; t++) {
              const txt = cleanSingleLine(tds[t].textContent);
              if (txt && txt.length <= 40) {
                specCode = txt;
                codeEl = tds[t];
                break;
              }
            }
          }
          const normCode = normalizeSpecCodeKey(specCode);
          if (!normCode || seenIds.has(normCode) || seenAddedCodes.has(normCode)) continue;
          seenAddedCodes.add(normCode);

          const group = collectCatalogRowGroup(trTop);
          const { desc, descEl } = extractCatalogDescription(group, null, codeEl);
          const { unit, rateText, rate } = extractCatalogUnitAndRate(group, [descEl, codeEl]);
          const addedItem = {
            specid: normCode,
            specCode: normCode,
            desc: desc || 'No description',
            unit,
            rateText,
            rate,
          };
          addedItems.push(addedItem);
          addedCodes.push(normCode);
          allItems.push(addedItem);
        }
      }
    } else {
      let cbs = Array.from(specForm.querySelectorAll('input[name="specid[]"]'));
      if (cbs.length === 0 && specForm !== doc) {
        cbs = Array.from(doc.querySelectorAll('input[name="specid[]"]'));
      }
      for (let i = 0; i < cbs.length; i++) {
        const cb = cbs[i];
        if (isHeaderOrSelectAllCheckbox(cb)) continue;
        const specid = cleanSingleLine(readElValue(cb));
        if (!specid || seenIds.has(specid)) continue;
        seenIds.add(specid);

        const trTop = typeof cb.closest === 'function' ? cb.closest('tr') : null;
        const group = collectCatalogRowGroup(trTop);
        const verEl = trTop && trTop.querySelector ? trTop.querySelector('.sp-version') : null;
        let codeEl = verEl;
        let specCode = cleanSingleLine(verEl ? verEl.textContent : '');
        if (!specCode && trTop && trTop.querySelectorAll) {
          const tds = Array.from(trTop.querySelectorAll('td'));
          if (tds.length > 1) {
            for (let t = 0; t < tds.length; t++) {
              if (tds[t].contains && tds[t].contains(cb)) continue;
              const txt = cleanSingleLine(tds[t].textContent);
              if (txt && txt.length <= 40) {
                specCode = txt;
                codeEl = tds[t];
                break;
              }
            }
          }
        }

        const { desc, descEl } = extractCatalogDescription(group, cb, codeEl);
        const { unit, rateText, rate } = extractCatalogUnitAndRate(group, [descEl, codeEl]);
        const rowItem = {
          specid,
          specCode: specCode || specid,
          desc: desc || 'No description',
          unit,
          rateText,
          rate,
        };
        items.push(rowItem);
        allItems.push(rowItem);
      }
    }

    doc = null;
    return {
      ok: true,
      sessionExpired: false,
      hiddenFields,
      saveMeta,
      items,
      addedItems,
      addedCodes,
      allItems,
    };
  }

  /**
   * Parses Observed Data (OD) catalog HTML into lean plain objects and drops
   * temporary DOM references immediately to keep memory footprint minimal.
   */
  function parseObservedDataHtml(html) {
    if (isSessionExpiredPayload(html)) {
      return {
        ok: false,
        sessionExpired: true,
        items: [],
        addedItems: [],
        addedCodes: [],
        allItems: [],
        error: 'Session expired',
      };
    }
    let doc = parseHtmlDoc(html);
    if (!doc) {
      return {
        ok: false,
        sessionExpired: false,
        items: [],
        addedItems: [],
        addedCodes: [],
        allItems: [],
        error: 'Unable to parse OD catalog',
      };
    }

    const container =
      doc.querySelector('#pt-specifications1') || doc.querySelector('#extra_item_od') || doc;
    const seenCodes = new Set();
    const seenAddedCodes = new Set();
    const items = [];
    const addedItems = [];
    const addedCodes = [];
    const allItems = [];

    let topRows = Array.from(container.querySelectorAll('tr.pt-sp-top'));
    if (topRows.length === 0 && container !== doc) {
      topRows = Array.from(doc.querySelectorAll('tr.pt-sp-top'));
    }

    if (topRows.length > 0) {
      for (let i = 0; i < topRows.length; i++) {
        const trTop = topRows[i];
        if (typeof trTop.closest === 'function' && trTop.closest('thead')) continue;
        const cb = trTop.querySelector
          ? trTop.querySelector('input[name="checkbox"]') || trTop.querySelector('input[type="checkbox"]')
          : null;
        const verEl = trTop.querySelector ? trTop.querySelector('.sp-version') : null;
        let codeEl = verEl;
        let ver = cleanSingleLine(verEl ? verEl.textContent : '');

        if (cb) {
          if (isHeaderOrSelectAllCheckbox(cb)) continue;
          const code = cleanSingleLine(readElValue(cb));
          if (!code || seenCodes.has(code)) continue;
          seenCodes.add(code);

          const group = collectCatalogRowGroup(trTop);
          if (!ver && !group.isTriplet && trTop.querySelectorAll) {
            const tds = Array.from(trTop.querySelectorAll('td'));
            for (let t = 0; t < tds.length; t++) {
              const td = tds[t];
              if (td.contains && td.contains(cb)) continue;
              const txt = cleanSingleLine(td.textContent);
              if (txt && txt.length <= 40) {
                ver = txt;
                codeEl = td;
                break;
              }
            }
          }

          const { desc, descEl } = extractCatalogDescription(group, cb, codeEl);
          const { unit, rateText, rate } = extractCatalogUnitAndRate(group, [descEl, codeEl]);
          const rowItem = {
            code,
            ver: ver || code,
            desc: desc || 'No description',
            unit,
            rateText,
            rate,
          };
          items.push(rowItem);
          allItems.push(rowItem);
        } else {
          if (!ver && trTop.querySelectorAll) {
            const tds = Array.from(trTop.querySelectorAll('td'));
            for (let t = 0; t < tds.length; t++) {
              const txt = cleanSingleLine(tds[t].textContent);
              if (txt && txt.length <= 40) {
                ver = txt;
                codeEl = tds[t];
                break;
              }
            }
          }
          const normVer = normalizeSpecCodeKey(ver);
          if (!normVer || seenCodes.has(normVer) || seenAddedCodes.has(normVer)) continue;
          seenAddedCodes.add(normVer);

          const group = collectCatalogRowGroup(trTop);
          const { desc, descEl } = extractCatalogDescription(group, null, codeEl);
          const { unit, rateText, rate } = extractCatalogUnitAndRate(group, [descEl, codeEl]);
          const addedItem = {
            code: normVer,
            ver: normVer,
            desc: desc || 'No description',
            unit,
            rateText,
            rate,
          };
          addedItems.push(addedItem);
          addedCodes.push(normVer);
          allItems.push(addedItem);
        }
      }
    } else {
      let cbs = Array.from(container.querySelectorAll('input[name="checkbox"]'));
      if (cbs.length === 0 && container !== doc) {
        cbs = Array.from(doc.querySelectorAll('input[name="checkbox"]'));
      }
      if (cbs.length === 0) {
        cbs = Array.from(container.querySelectorAll('input[type="checkbox"]'));
        if (cbs.length === 0 && container !== doc) {
          cbs = Array.from(doc.querySelectorAll('input[type="checkbox"]'));
        }
      }

      for (let i = 0; i < cbs.length; i++) {
        const cb = cbs[i];
        if (isHeaderOrSelectAllCheckbox(cb)) continue;
        const code = cleanSingleLine(readElValue(cb));
        if (!code || seenCodes.has(code)) continue;
        seenCodes.add(code);

        const trTop = typeof cb.closest === 'function' ? cb.closest('tr') : null;
        const group = collectCatalogRowGroup(trTop);
        const verEl = trTop && trTop.querySelector ? trTop.querySelector('.sp-version') : null;

        let codeEl = verEl;
        let ver = cleanSingleLine(verEl ? verEl.textContent : '');
        if (!ver && !group.isTriplet && trTop && trTop.querySelectorAll) {
          const tds = Array.from(trTop.querySelectorAll('td'));
          for (let t = 0; t < tds.length; t++) {
            const td = tds[t];
            if (td.contains && td.contains(cb)) continue;
            const txt = cleanSingleLine(td.textContent);
            if (txt && txt.length <= 40) {
              ver = txt;
              codeEl = td;
              break;
            }
          }
        }

        const { desc, descEl } = extractCatalogDescription(group, cb, codeEl);
        const { unit, rateText, rate } = extractCatalogUnitAndRate(group, [descEl, codeEl]);
        const rowItem = {
          code,
          ver: ver || code,
          desc: desc || 'No description',
          unit,
          rateText,
          rate,
        };
        items.push(rowItem);
        allItems.push(rowItem);
      }
    }

    // Release temporary DOM eagerly
    doc = null;
    return { ok: true, sessionExpired: false, items, addedItems, addedCodes, allItems };
  }

  function getCatalogItemSearchText(item) {
    return `${item.specCode || item.ver || ''} ${item.code || ''} ${item.desc || ''} ${item.unit || ''}`.toLowerCase();
  }

  function ensureSearchIndex(items) {
    if (!Array.isArray(items)) return;
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      if (!it || typeof it !== 'object') continue;
      if (it._s === undefined) {
        Object.defineProperty(it, '_s', {
          value: getCatalogItemSearchText(it),
          writable: true,
          configurable: true,
        });
      }
    }
  }

  function matchesSearch(item, queryLower) {
    if (!queryLower) return true;
    const hay = item && item._s !== undefined ? item._s : getCatalogItemSearchText(item);
    return hay.indexOf(queryLower) !== -1;
  }

  function closeExtraItemsModal(docOverride) {
    if (activeModalHandle && typeof activeModalHandle.close === 'function') {
      activeModalHandle.close();
      return true;
    }
    const doc = docOverride || (hasDocument ? document : null);
    const el = doc && typeof doc.getElementById === 'function' ? doc.getElementById(MODAL_ID) : null;
    if (el) el.remove();
    return false;
  }

  /**
   * Opens the Extra Items modal on the live e-MBook page.
   */
  function openExtraItemsModal(opts) {
    const o = opts && typeof opts === 'object' ? opts : {};
    const doc = o.doc || (hasDocument ? document : null);
    if (!doc || !doc.body) {
      return Promise.resolve({ ok: false, error: 'Document unavailable' });
    }

    const embookReTbe = getEmbookReTbe();
    const extractor = getExtractor();
    const postForm =
      typeof o.postForm === 'function'
        ? o.postForm
        : extractor && typeof extractor.postForm === 'function'
        ? extractor.postForm
        : null;

    if (!postForm || typeof embookReTbe.withReSessionFromEmbook !== 'function') {
      return Promise.resolve({ ok: false, error: 'RE session client unavailable' });
    }

    const ctx =
      o.ctx ||
      (typeof embookReTbe.resolveEmbookContext === 'function' ? embookReTbe.resolveEmbookContext(doc) : {});
    const reInfo = o.reInfo || {};
    const reEstId = String(o.reEstId || reInfo.reEstId || '').trim();
    if (!reEstId) {
      return Promise.resolve({ ok: false, error: 'No editable Revised Estimate available' });
    }

    closeExtraItemsModal(doc);

    const state = {
      closed: false,
      busy: false,
      activeTab: o.initialTab === 'heading' ? 'heading' : 'items',
      subTab: 'dsr', // 'dsr' | 'od'
      reEstId,
      reLabel: reInfo.reLabel || 'RE',
      estEditId: '',
      reHeadings: [],
      extraHeadings: [],
      selectedHeadId: String(o.initialHeadId || '').trim(),
      dataTypes: [],
      dataTypesLoaded: false,
      newHeadDesc: '',
      selectedDataTypeVal: '',
      statusText: '',
      statusTone: '', // '' | 'info' | 'ok' | 'warn' | 'err'
      proposalGate: null,
      gateOrderedBy: '',
      gateDate: '',
      gateIsItemExists: false,
      catalogLoadedForHeadId: '',
      books: [],
      chapters: [],
      selectedBookCode: '',
      selectedChapterKey: '',
      dsrHiddenFields: {},
      dsrSaveMeta: {},
      dsrItems: [],
      dsrItemsById: new Map(),
      dsrSearch: '',
      dsrVisibleCount: DSR_PAGE_SIZE,
      dsrCacheMeta: null,
      odLoadedForHeadId: '',
      odItems: [],
      odItemsByCode: new Map(),
      odSearch: '',
      odVisibleCount: OD_PAGE_SIZE,
      odCacheMeta: null,
      newOdCodes: new Set(),
      existingSpecCodesByHead: new Map(),
      catalogLoading: false,
      catalogLoadingKind: '',
      catalogLoadStartedAt: 0,
      catalogElapsedTimer: null,
      catalogAbortController: null,
      catalogBannerAction: '',
      cart: new Map(),
      cartExpanded: false,
      lastSummary: null,
      dsrDebounceTimer: null,
      odDebounceTimer: null,
    };

    const backdrop = doc.createElement('div');
    backdrop.id = MODAL_ID;
    backdrop.className = 'p3h-re-modal-overlay p3h-emb-extra-modal';
    backdrop.setAttribute('role', 'dialog');
    backdrop.setAttribute('aria-modal', 'true');
    backdrop.innerHTML = `
      <div class="p3h-re-modal p3h-emb-extra-card">
        <div class="p3h-re-header p3h-emb-extra-header">
          <div class="p3h-re-title-wrap">
            <span class="p3h-emb-re-badge" id="p3h-emb-extra-re-badge"></span>
            <strong class="p3h-emb-extra-title">Extra Items Manager</strong>
          </div>
          <div class="p3h-emb-extra-tabs" role="tablist">
            <button type="button" class="p3h-emb-tab-btn" data-p3h-tab="items">Add Extra Items</button>
            <button type="button" class="p3h-emb-tab-btn" data-p3h-tab="heading">Add Extra Heading</button>
          </div>
          <button type="button" class="p3h-btn p3h-btn-sm" id="p3h-emb-extra-close" aria-label="Close">✕</button>
        </div>
        <div id="p3h-emb-extra-banner" class="p3h-emb-extra-banner" style="display:none;"></div>
        <div id="p3h-emb-extra-body" class="p3h-emb-extra-body"></div>
        <div id="p3h-emb-extra-cart" class="p3h-emb-extra-cart"></div>
      </div>
    `;

    doc.body.appendChild(backdrop);

    function getSelectedExtraHead() {
      if (!state.extraHeadings.length) return null;
      const found = state.extraHeadings.find((h) => h.headId === state.selectedHeadId);
      return found || state.extraHeadings[0] || null;
    }

    function setBanner(text, tone, action) {
      state.statusText = text || '';
      state.statusTone = tone || '';
      state.catalogBannerAction = action || '';
      const el = doc.getElementById('p3h-emb-extra-banner');
      if (!el) return;
      if (!state.statusText) {
        el.style.display = 'none';
        el.innerHTML = '';
        el.className = 'p3h-emb-extra-banner';
        return;
      }
      el.style.display = 'flex';
      el.className = `p3h-emb-extra-banner${tone ? ` p3h-emb-extra-banner-${tone}` : ''}`;
      let actionsHtml = '';
      if (state.catalogBannerAction === 'cancel') {
        actionsHtml =
          '<span class="p3h-emb-banner-actions"><button type="button" class="p3h-btn p3h-btn-sm" id="p3h-emb-catalog-cancel">Cancel</button></span>';
      } else if (state.catalogBannerAction === 'retry-dsr' || state.catalogBannerAction === 'retry-od') {
        actionsHtml = `<span class="p3h-emb-banner-actions"><button type="button" class="p3h-btn p3h-btn-sm" id="p3h-emb-catalog-retry" data-p3h-retry="${escapeHtml(
          state.catalogBannerAction
        )}">Retry</button></span>`;
      }
      el.innerHTML = `<span id="p3h-emb-extra-banner-text">${escapeHtml(state.statusText)}</span>${actionsHtml}`;
    }

    function createAbortController() {
      if (typeof AbortController !== 'undefined') return new AbortController();
      return {
        signal: { aborted: false },
        abort() {
          this.signal.aborted = true;
        },
      };
    }

    function stopCatalogTimer() {
      if (state.catalogElapsedTimer) {
        clearInterval(state.catalogElapsedTimer);
        state.catalogElapsedTimer = null;
      }
    }

    function startCatalogTimer(baseText) {
      stopCatalogTimer();
      state.catalogLoadStartedAt = Date.now();
      state.catalogElapsedTimer = setInterval(() => {
        if (state.closed || !state.catalogLoading) {
          stopCatalogTimer();
          return;
        }
        const secs = Math.floor((Date.now() - state.catalogLoadStartedAt) / 1000);
        const textEl = doc.getElementById('p3h-emb-extra-banner-text');
        if (textEl) {
          textEl.textContent = secs >= 2 ? `${baseText} (${secs}s elapsed)` : baseText;
        }
      }, 1000);
    }

    function abortActiveCatalogLoad(reasonText) {
      stopCatalogTimer();
      if (state.catalogAbortController) {
        try {
          state.catalogAbortController.abort();
        } catch (_e) {}
        state.catalogAbortController = null;
      }
      state.catalogLoading = false;
      state.catalogLoadingKind = '';
      state.catalogLoadStartedAt = 0;
      if (reasonText) {
        setBanner(reasonText, 'warn');
        if (!state.closed) render();
      }
    }

    function recordExistingSpecCodes(headId, codes) {
      const hid = String(headId || '').trim();
      if (!hid || !Array.isArray(codes) || codes.length === 0) return;
      let set = state.existingSpecCodesByHead.get(hid);
      if (!set) {
        set = new Set();
        state.existingSpecCodesByHead.set(hid, set);
      }
      for (let i = 0; i < codes.length; i++) {
        const norm = normalizeSpecCodeKey(codes[i]);
        if (norm) set.add(norm);
      }
    }

    function isItemHiddenForHead(item, headId) {
      if (!item || !headId) return false;
      const set = state.existingSpecCodesByHead.get(String(headId).trim());
      if (!set || set.size === 0) return false;
      const candidates = [item.specCode, item.specid, item.ver, item.code];
      for (let i = 0; i < candidates.length; i++) {
        const norm = normalizeSpecCodeKey(candidates[i]);
        if (norm && set.has(norm)) return true;
      }
      return false;
    }

    function formatCacheAge(fetchedAt) {
      const diffMs = Math.max(0, Date.now() - (Number(fetchedAt) || 0));
      if (diffMs < 60000) return 'just now';
      if (diffMs < 3600000) return `${Math.floor(diffMs / 60000)}m ago`;
      if (diffMs < 86400000) return `${Math.floor(diffMs / 3600000)}h ago`;
      return `${Math.floor(diffMs / 86400000)}d ago`;
    }

    function buildDsrItemsIndex(items) {
      const map = new Map();
      if (Array.isArray(items)) {
        for (let i = 0; i < items.length; i++) {
          if (items[i] && items[i].specid) map.set(items[i].specid, items[i]);
        }
      }
      state.dsrItemsById = map;
    }

    function buildOdItemsIndex(items) {
      const map = new Map();
      if (Array.isArray(items)) {
        for (let i = 0; i < items.length; i++) {
          if (items[i] && items[i].code) map.set(items[i].code, items[i]);
        }
      }
      state.odItemsByCode = map;
    }

    function invalidateCaches(flags) {
      if (typeof embookReTbe.invalidateWorkCaches === 'function') {
        embookReTbe.invalidateWorkCaches(flags);
      }
      if (typeof embookReTbe.scheduleSync === 'function') {
        embookReTbe.scheduleSync(doc);
      }
    }

    function refreshLiveEmbookPage() {
      if (extractor && typeof extractor.syncBridgeCall === 'function') {
        return extractor.syncBridgeCall('emb:refreshEntry', {
          activityId: ctx.activityId || '',
          headOrder: ctx.headOrder || '',
          estHeadId: ctx.estHeadId || '',
        });
      }
      return null;
    }

    function runInReSession(sessionOpts, fn) {
      return embookReTbe.withReSessionFromEmbook(
        ctx,
        state.reEstId,
        {
          postForm,
          mutate: Boolean(sessionOpts && sessionOpts.mutate),
          headId: sessionOpts && sessionOpts.headId ? sessionOpts.headId : undefined,
          headOrder: sessionOpts && sessionOpts.headOrder ? sessionOpts.headOrder : undefined,
          onHeadingHtml: (chHtml, info) => {
            const hid = (info && info.headId) || (sessionOpts && sessionOpts.headId) || '';
            if (hid && chHtml) {
              recordExistingSpecCodes(hid, parseHeadingExistingSpecCodes(chHtml));
            }
          },
        },
        fn
      );
    }

    function resetCatalogForHeadSwitch() {
      abortActiveCatalogLoad('');
      state.proposalGate = null;
      state.catalogLoadedForHeadId = '';
      state.books = [];
      state.chapters = [];
      state.selectedBookCode = '';
      state.selectedChapterKey = '';
      state.dsrHiddenFields = {};
      state.dsrSaveMeta = {};
      state.dsrItems = [];
      state.dsrItemsById = new Map();
      state.dsrSearch = '';
      state.dsrVisibleCount = DSR_PAGE_SIZE;
      state.dsrCacheMeta = null;
      state.odLoadedForHeadId = '';
      state.odItems = [];
      state.odItemsByCode = new Map();
      state.odSearch = '';
      state.odVisibleCount = OD_PAGE_SIZE;
      state.odCacheMeta = null;
      state.newOdCodes = new Set();
    }

    function syncSelectedHeadFromReList(preferHeadId) {
      state.extraHeadings = filterExtraHeadings(state.reHeadings);
      if (preferHeadId && state.extraHeadings.some((h) => h.headId === preferHeadId)) {
        state.selectedHeadId = preferHeadId;
      } else if (state.selectedHeadId && state.extraHeadings.some((h) => h.headId === state.selectedHeadId)) {
        // Keep current selection
      } else if (ctx.estHeadId && state.extraHeadings.some((h) => h.headId === ctx.estHeadId)) {
        state.selectedHeadId = ctx.estHeadId;
      } else if (state.extraHeadings.length > 0) {
        state.selectedHeadId = state.extraHeadings[0].headId;
      } else {
        state.selectedHeadId = '';
      }
    }

    async function primeReAndHeadings(preferHeadId) {
      const res = await runInReSession({ mutate: false }, async () => {
        const reHtml = await postForm('revised_estimation.pro', { estid: state.reEstId }, true);
        return parseRePrimeInfo(reHtml);
      });
      if (!res || res.sessionExpired) {
        setBanner('Session expired. Please log in to PRICE 3.0 again.', 'err');
        return res || { ok: false, sessionExpired: true };
      }
      if (!res.ok) {
        setBanner(res.error || 'Failed to load RE headings.', 'err');
        return res;
      }
      state.estEditId = res.estEditId || state.estEditId;
      state.reHeadings = res.headings || [];
      syncSelectedHeadFromReList(preferHeadId);
      return res;
    }

    async function ensureDataTypesLoaded() {
      if (state.dataTypesLoaded && state.dataTypes.length > 0) return;
      state.busy = true;
      setBanner('Loading Extra Heading data types...', 'info');
      render();
      try {
        const res = await runInReSession({ mutate: false }, async () => {
          let esteditid = state.estEditId;
          if (!esteditid) {
            const reHtml = await postForm('revised_estimation.pro', { estid: state.reEstId }, true);
            const prime = parseRePrimeInfo(reHtml);
            if (!prime.ok) return prime;
            esteditid = prime.estEditId;
            state.estEditId = esteditid;
            state.reHeadings = prime.headings || [];
            syncSelectedHeadFromReList();
          }
          if (!esteditid) {
            return { ok: false, options: [], error: 'Missing esteditid from RE page' };
          }
          const addHtml = await postForm('revised_estimation_addheading.pro', { esteditid }, true);
          let parsed = parseDataTypesHtml(addHtml);
          if (parsed.ok && parsed.options.length === 0) {
            const fallbackHtml = await postForm('call_re_heading.pro', { esteditid }, true);
            const fallbackParsed = parseDataTypesHtml(fallbackHtml);
            if (fallbackParsed.sessionExpired || fallbackParsed.options.length > 0) {
              parsed = fallbackParsed;
            }
          }
          return parsed;
        });

        if (state.closed) return;
        if (!res || res.sessionExpired) {
          setBanner('Session expired. Please log in again.', 'err');
        } else if (!res.ok) {
          setBanner(res.error || 'Failed to load heading data types.', 'err');
        } else {
          state.dataTypes = res.options || [];
          state.dataTypesLoaded = true;
          if (!state.selectedDataTypeVal && state.dataTypes.length > 0) {
            state.selectedDataTypeVal = state.dataTypes[0].value;
          }
          setBanner('', '');
        }
      } catch (err) {
        if (!state.closed) {
          setBanner(isSessionErr(err) ? 'Session expired' : String((err && err.message) || err), 'err');
        }
      } finally {
        state.busy = false;
        if (!state.closed) render();
      }
    }

    async function handleSaveNewHeading() {
      const headDesc = normalizeExtraHeadingDesc(state.newHeadDesc);
      if (!headDesc) {
        setBanner('Please enter an Extra Item Heading description.', 'warn');
        render();
        return;
      }
      const chosenType = state.dataTypes.find((d) => d.value === state.selectedDataTypeVal) || state.dataTypes[0];
      if (!chosenType) {
        setBanner('Please select a Data Type.', 'warn');
        render();
        return;
      }

      const prevHeadIds = new Set(state.extraHeadings.map((h) => h.headId));
      state.busy = true;
      setBanner('Creating Extra Item Heading...', 'info');
      render();

      try {
        const res = await runInReSession({ mutate: false }, async () => {
          const esteditid = state.estEditId;
          if (!esteditid) {
            return { ok: false, error: 'Missing esteditid; please reopen modal' };
          }
          const saveResp = await postForm(
            'save_revised_estimation_heading.pro',
            {
              esteditid,
              bookType: chosenType.bookType,
              bookCode: chosenType.bookCode,
              headDesc,
            },
            true
          );
          const parsed = parseJsonActionResponse(saveResp);
          if (parsed.sessionExpired) return { ok: false, sessionExpired: true, error: 'Session expired' };
          if (!parsed.ok || parsed.busstatus === 'F') {
            return { ok: false, error: parsed.message || 'Server rejected Extra Item Heading' };
          }
          if (parsed.busstatus === 'T' && parsed.url && isSafePortalEndpoint(parsed.url)) {
            await postForm(
              parsed.url,
              {
                headid: parsed.headid || '',
                esteditid: parsed.esteditid || esteditid,
                estid: parsed.estid || state.reEstId,
              },
              true
            );
          }

          const reHtml = await postForm('revised_estimation.pro', { estid: state.reEstId }, true);
          const refreshed = parseRePrimeInfo(reHtml);
          return {
            ok: true,
            createdHeadId: parsed.headid || '',
            refreshed,
          };
        });

        if (state.closed) return;
        if (!res || res.sessionExpired) {
          setBanner('Session expired. Please log in again.', 'err');
          return;
        }
        if (!res.ok) {
          setBanner(res.error || 'Failed to save Extra Item Heading.', 'err');
          return;
        }

        if (res.refreshed && res.refreshed.ok) {
          state.estEditId = res.refreshed.estEditId || state.estEditId;
          state.reHeadings = res.refreshed.headings || [];
        }
        const nextExtras = filterExtraHeadings(state.reHeadings);
        const createdHead =
          (res.createdHeadId && nextExtras.find((h) => h.headId === res.createdHeadId)) ||
          nextExtras.find((h) => !prevHeadIds.has(h.headId)) ||
          nextExtras[nextExtras.length - 1] ||
          null;

        state.extraHeadings = nextExtras;
        state.newHeadDesc = '';
        invalidateCaches({
          clearReList: true,
          clearRates: true,
          clearSanctioned: true,
          clearMbookHeadIds: true,
        });
        refreshLiveEmbookPage();

        if (createdHead) {
          state.selectedHeadId = createdHead.headId;
          resetCatalogForHeadSwitch();
          state.activeTab = 'items';
          setBanner(`✔ Created "${createdHead.label}". Loading catalog...`, 'ok');
          state.busy = false;
          render();
          await loadCatalogForSelectedHead(true);
          return;
        }
        setBanner('✔ Heading saved.', 'ok');
      } catch (err) {
        if (!state.closed) {
          setBanner(isSessionErr(err) ? 'Session expired' : String((err && err.message) || err), 'err');
        }
      } finally {
        state.busy = false;
        if (!state.closed) render();
      }
    }

    function applyParsedCatalog(parsed, headId) {
      state.catalogLoadedForHeadId = headId;
      if (parsed.hasGate) {
        state.proposalGate = parsed.gate;
        state.gateOrderedBy = parsed.gate.defaultOrderedBy || '';
        state.gateDate = parsed.gate.dateValue || '';
        state.gateIsItemExists = Boolean(parsed.gate.isItemExistsChecked);
        state.books = [];
        state.chapters = [];
        return;
      }
      state.proposalGate = null;
      state.books = parsed.books || [];
      state.chapters = parsed.chapters || [];
      if (state.books.length > 0 && !state.books.some((b) => b.bookcode === state.selectedBookCode)) {
        state.selectedBookCode = state.books[0].bookcode;
      }
    }

    async function loadCatalogForSelectedHead(force) {
      const targetHead = getSelectedExtraHead();
      if (!targetHead) {
        resetCatalogForHeadSwitch();
        render();
        return;
      }
      if (!force && state.catalogLoadedForHeadId === targetHead.headId) {
        return;
      }

      state.busy = true;
      setBanner(`Loading Extra Item catalog for ${targetHead.label}...`, 'info');
      render();

      try {
        const res = await runInReSession(
          { mutate: true, headId: targetHead.headId, headOrder: targetHead.headOrder },
          async () => {
            const html = await postForm('call_extra_item.pro', { headid: targetHead.headId }, true);
            return parseCallExtraItemCatalog(html);
          }
        );

        if (state.closed) return;
        if (!res || res.sessionExpired) {
          setBanner('Session expired. Please log in again.', 'err');
          return;
        }
        if (!res.ok) {
          setBanner(res.error || 'Failed to load extra item catalog.', 'err');
          return;
        }

        applyParsedCatalog(res, targetHead.headId);
        if (res.hasGate) {
          setBanner('Proposal / Excess Rates prerequisite required before adding extra items.', 'warn');
        } else {
          setBanner('', '');
        }
      } catch (err) {
        if (!state.closed) {
          setBanner(isSessionErr(err) ? 'Session expired' : String((err && err.message) || err), 'err');
        }
      } finally {
        state.busy = false;
        if (!state.closed) render();
      }
    }

    async function handleSaveProposalGate() {
      const targetHead = getSelectedExtraHead();
      const gate = state.proposalGate;
      if (!targetHead || !gate) return;

      const orderedBy = cleanSingleLine(state.gateOrderedBy);
      const rawDate = cleanSingleLine(state.gateDate);
      if (!orderedBy || orderedBy === '-1') {
        setBanner('Please select Ordered By.', 'warn');
        render();
        return;
      }
      if (!rawDate) {
        setBanner('Please enter Date of Initiating Proposal (dd-mm-yyyy).', 'warn');
        render();
        return;
      }
      const normalizedDate = normalizeProposalDate(rawDate);
      if (!normalizedDate) {
        setBanner('Please enter a valid Date of Initiating Proposal (dd-mm-yyyy).', 'warn');
        render();
        return;
      }
      state.gateDate = normalizedDate;

      state.busy = true;
      setBanner('Saving Proposal / Excess Rates parameters...', 'info');
      render();

      try {
        const res = await runInReSession(
          { mutate: true, headId: targetHead.headId, headOrder: targetHead.headOrder },
          async () => {
            const primeHtml = await postForm('call_extra_item.pro', { headid: targetHead.headId }, true);
            const primeParsed = parseCallExtraItemCatalog(primeHtml);
            if (primeParsed.sessionExpired) {
              return { ok: false, sessionExpired: true, error: 'Session expired' };
            }
            if (primeParsed.ok && !primeParsed.hasGate) {
              return primeParsed;
            }
            const activeGate = primeParsed.hasGate ? primeParsed.gate : gate;
            const checkedVal = activeGate.existsCheckedVal || 'true';
            const uncheckedVal = activeGate.existsUncheckedVal || 'false';
            const isItemExistsVal = state.gateIsItemExists ? checkedVal : uncheckedVal;

            const payload = {
              ...(activeGate.hiddenFields || {}),
              dateOfInitiatingProposal: normalizedDate,
              orderedBy,
              isItemExists: isItemExistsVal,
              headid: activeGate.gateHeadId || targetHead.headId,
            };
            const saveText = await postForm('save_rates_of_extra_item_param.pro', payload, true);
            if (!String(saveText || '').trim()) {
              return {
                ok: false,
                error:
                  'Portal returned an empty response while saving proposal details. Verify Ordered By and Date (dd-mm-yyyy).',
              };
            }
            const parsed = parseJsonActionResponse(saveText);
            if (parsed.sessionExpired) return { ok: false, sessionExpired: true, error: 'Session expired' };
            if (!parsed.ok || parsed.busstatus === 'F') {
              return { ok: false, error: parsed.message || 'Failed to save proposal parameters' };
            }

            let catalogHtml = '';
            if (parsed.busstatus === 'T' && parsed.url && isSafePortalEndpoint(parsed.url)) {
              const followRes = await postForm(
                parsed.url,
                {
                  headid: parsed.headid || activeGate.gateHeadId || targetHead.headId,
                  esteditid: parsed.esteditid || state.estEditId || '',
                },
                true
              );
              if (/call_re_estspecchapter|extra_item_od|ratesofextraitem/i.test(String(followRes || ''))) {
                catalogHtml = followRes;
              }
            }
            if (!catalogHtml) {
              catalogHtml = await postForm('call_extra_item.pro', { headid: targetHead.headId }, true);
            }
            return parseCallExtraItemCatalog(catalogHtml);
          }
        );

        if (state.closed) return;
        if (!res || res.sessionExpired) {
          setBanner('Session expired. Please log in again.', 'err');
          return;
        }
        if (!res.ok) {
          setBanner(res.error || 'Failed to unlock catalog.', 'err');
          return;
        }

        applyParsedCatalog(res, targetHead.headId);
        if (res.hasGate) {
          setBanner('Proposal gate is still active; check required fields.', 'warn');
        } else {
          setBanner('✔ Proposal details saved. Catalog unlocked.', 'ok');
        }
      } catch (err) {
        if (!state.closed) {
          setBanner(isSessionErr(err) ? 'Session expired' : String((err && err.message) || err), 'err');
        }
      } finally {
        state.busy = false;
        if (!state.closed) render();
      }
    }

    async function handleSelectChapter(chapterKey, opts) {
      const force = Boolean(opts && opts.force);
      const targetHead = getSelectedExtraHead();
      const ch = state.chapters.find((c) => c.key === chapterKey);
      if (!targetHead || !ch) return;

      abortActiveCatalogLoad('');
      state.selectedChapterKey = ch.key;
      state.dsrVisibleCount = DSR_PAGE_SIZE;
      const cacheKey = `dsr:${ch.bookcode}|${ch.chaptercode}`;

      if (!force) {
        const cached = await readCatalogCache(cacheKey, DSR_CACHE_TTL_MS);
        if (state.closed || state.selectedChapterKey !== ch.key) return;
        if (cached && cached.fresh && cached.entry) {
          state.dsrHiddenFields = { ...(cached.entry.hiddenFields || {}) };
          state.dsrSaveMeta = {
            curheadid: targetHead.headId,
            bookcode: (cached.entry.saveMeta && cached.entry.saveMeta.bookcode) || ch.bookcode,
            subheadno: (cached.entry.saveMeta && cached.entry.saveMeta.subheadno) || ch.chaptercode,
          };
          state.dsrItems = cached.entry.items || [];
          buildDsrItemsIndex(state.dsrItems);
          ensureSearchIndex(state.dsrItems);
          state.dsrCacheMeta = { source: 'cache', fetchedAt: cached.entry.fetchedAt };
          setBanner('', '');
          render();
          return;
        }
      }

      const ctrl = createAbortController();
      state.catalogAbortController = ctrl;
      state.catalogLoading = true;
      state.catalogLoadingKind = 'dsr';
      const baseMsg = `Loading chapter "${ch.label}"...`;
      setBanner(baseMsg, 'info', 'cancel');
      startCatalogTimer(baseMsg);
      render();

      try {
        const res = await runInReSession(
          { mutate: true, headId: targetHead.headId, headOrder: targetHead.headOrder },
          async () => {
            let html = await postForm(
              'extra_item_spec_details.pro',
              {
                bookcode: ch.bookcode,
                chaptercode: ch.chaptercode,
                currentheadid: targetHead.headId,
              },
              true,
              ctrl.signal,
              { timeoutMs: CATALOG_FETCH_TIMEOUT_MS, retries: CATALOG_FETCH_RETRIES }
            );
            const parsed = parseDsrSpecDetailsHtml(html);
            html = null;
            return parsed;
          }
        );

        if (state.closed || ctrl.signal.aborted || state.selectedChapterKey !== ch.key) return;
        if (!res || res.sessionExpired) {
          setBanner('Session expired. Please log in again.', 'err');
          return;
        }
        if (!res.ok) {
          setBanner(res.error || 'Failed to load chapter specifications.', 'err');
          return;
        }

        const allItems = res.allItems || res.items || [];
        const now = Date.now();
        const saveMeta = {
          curheadid: (res.saveMeta && res.saveMeta.curheadid) || targetHead.headId,
          bookcode: (res.saveMeta && res.saveMeta.bookcode) || ch.bookcode,
          subheadno: (res.saveMeta && res.saveMeta.subheadno) || ch.chaptercode,
        };
        writeCatalogCache({
          cacheKey,
          kind: 'dsr',
          bookcode: ch.bookcode,
          chaptercode: ch.chaptercode,
          hiddenFields: res.hiddenFields || {},
          saveMeta,
          items: allItems,
          fetchedAt: now,
        });
        recordExistingSpecCodes(targetHead.headId, res.addedCodes || []);

        state.dsrHiddenFields = res.hiddenFields || {};
        state.dsrSaveMeta = saveMeta;
        state.dsrItems = allItems;
        buildDsrItemsIndex(state.dsrItems);
        ensureSearchIndex(state.dsrItems);
        state.dsrCacheMeta = { source: 'live', fetchedAt: now };
        state.dsrVisibleCount = DSR_PAGE_SIZE;
        setBanner('', '');
      } catch (err) {
        if (state.closed || ctrl.signal.aborted || (err && err.message === 'ABORTED')) return;
        if (err && err.message === 'TIMEOUT') {
          const secs = Math.round((err.timeoutMs || CATALOG_FETCH_TIMEOUT_MS) / 1000);
          setBanner(
            `Catalog load timed out after ${secs}s. PRICE 3.0 took too long to respond.`,
            'err',
            'retry-dsr'
          );
        } else {
          setBanner(isSessionErr(err) ? 'Session expired' : String((err && err.message) || err), 'err');
        }
      } finally {
        if (state.catalogAbortController === ctrl) {
          stopCatalogTimer();
          state.catalogAbortController = null;
          state.catalogLoading = false;
          state.catalogLoadingKind = '';
          state.catalogLoadStartedAt = 0;
          if (!state.closed && state.selectedChapterKey === ch.key) render();
        }
      }
    }

    function updateOdDomInPlace() {
      if (state.closed || state.activeTab !== 'items' || state.subTab !== 'od') return;
      const wrap = doc.getElementById('p3h-emb-od-table-wrap');
      if (wrap) {
        const prevScroll = wrap.scrollTop;
        wrap.innerHTML = renderOdTableRowsHtml();
        wrap.scrollTop = prevScroll;
      }
      const metaEl = doc.getElementById('p3h-emb-od-toolbar-meta');
      if (metaEl) metaEl.innerHTML = renderOdToolbarMetaHtml();
      const subBtn = backdrop.querySelector('[data-p3h-subtab="od"]');
      if (subBtn) {
        subBtn.textContent = `Observed Data (OD)${state.odItems.length ? ` (${state.odItems.length})` : ''}`;
      }
    }

    async function loadObservedDataCatalog(force) {
      const targetHead = getSelectedExtraHead();
      if (!targetHead) return;
      const isForce = Boolean(force);
      if (!isForce && state.odLoadedForHeadId === targetHead.headId && state.odItems.length > 0) return;

      abortActiveCatalogLoad('');
      const cacheKey = 'od:all';
      let cachedFallback = null;
      let isBackgroundSwr = false;

      if (!isForce) {
        const cached = await readCatalogCache(cacheKey, OD_CACHE_TTL_MS);
        if (state.closed) return;
        if (cached && cached.entry && Array.isArray(cached.entry.items) && cached.entry.items.length > 0) {
          cachedFallback = cached.entry;
          if (cached.fresh) {
            state.odLoadedForHeadId = targetHead.headId;
            state.odItems = cached.entry.items;
            buildOdItemsIndex(state.odItems);
            ensureSearchIndex(state.odItems);
            state.odVisibleCount = OD_PAGE_SIZE;
            state.newOdCodes = new Set();
            if (cached.ageMs <= OD_SESSION_FRESH_MS) {
              state.odCacheMeta = {
                source: 'cache',
                fetchedAt: cached.entry.fetchedAt,
                updating: false,
                newCount: 0,
              };
              setBanner('', '');
              render();
              return;
            }
            isBackgroundSwr = true;
            state.odCacheMeta = {
              source: 'swr',
              fetchedAt: cached.entry.fetchedAt,
              updating: true,
              newCount: 0,
            };
            setBanner('', '');
            render();
          }
        }
      }

      const ctrl = createAbortController();
      state.catalogAbortController = ctrl;
      state.catalogLoading = true;
      state.catalogLoadingKind = 'od';
      if (!isBackgroundSwr) {
        const baseMsg = 'Loading Observed Data (OD) catalog...';
        setBanner(baseMsg, 'info', 'cancel');
        startCatalogTimer(baseMsg);
        render();
      }

      try {
        const res = await runInReSession(
          { mutate: true, headId: targetHead.headId, headOrder: targetHead.headOrder },
          async () => {
            let odHtml = await postForm(
              'revised_estimation_extra_item_ODdetails.pro',
              { currentheadid: targetHead.headId },
              true,
              ctrl.signal,
              { timeoutMs: CATALOG_FETCH_TIMEOUT_MS, retries: CATALOG_FETCH_RETRIES }
            );
            const parsed = parseObservedDataHtml(odHtml);
            odHtml = null; // Drop raw ~787KB HTML immediately
            return parsed;
          }
        );

        if (state.closed || ctrl.signal.aborted) return;
        if (!res || res.sessionExpired) {
          if (isBackgroundSwr) {
            state.odCacheMeta = { ...(state.odCacheMeta || {}), updating: false };
            setBanner('Could not refresh Observed Data (Session expired); showing cached list.', 'warn');
            updateOdDomInPlace();
          } else {
            setBanner('Session expired. Please log in again.', 'err');
          }
          return;
        }
        if (!res.ok) {
          if (isBackgroundSwr) {
            state.odCacheMeta = { ...(state.odCacheMeta || {}), updating: false };
            setBanner(
              `Could not refresh Observed Data (${res.error || 'Error'}); showing cached list.`,
              'warn'
            );
            updateOdDomInPlace();
          } else {
            setBanner(res.error || 'Failed to load Observed Data catalog.', 'err');
          }
          return;
        }

        const allItems = res.allItems || res.items || [];
        const prevItems = cachedFallback ? cachedFallback.items : state.odItems;
        const prevCodes = new Set(
          (Array.isArray(prevItems) ? prevItems : []).map((x) => normalizeSpecCodeKey(x.code || x.ver))
        );
        const newCodes = new Set();
        if (isBackgroundSwr && prevCodes.size > 0) {
          for (let i = 0; i < allItems.length; i++) {
            const c = normalizeSpecCodeKey(allItems[i].code || allItems[i].ver);
            if (c && !prevCodes.has(c)) newCodes.add(c);
          }
        }

        const now = Date.now();
        writeCatalogCache({
          cacheKey,
          kind: 'od',
          items: allItems,
          fetchedAt: now,
        });
        recordExistingSpecCodes(targetHead.headId, res.addedCodes || []);

        state.odLoadedForHeadId = targetHead.headId;
        state.odItems = allItems;
        buildOdItemsIndex(state.odItems);
        ensureSearchIndex(state.odItems);
        state.newOdCodes = newCodes;
        state.odCacheMeta = {
          source: 'live',
          fetchedAt: now,
          updating: false,
          newCount: newCodes.size,
        };
        if (isBackgroundSwr) {
          updateOdDomInPlace();
        } else {
          state.odVisibleCount = OD_PAGE_SIZE;
          setBanner('', '');
        }
      } catch (err) {
        if (state.closed || ctrl.signal.aborted || (err && err.message === 'ABORTED')) return;
        const msg = isSessionErr(err)
          ? 'Session expired'
          : err && err.message === 'TIMEOUT'
          ? `Timed out after ${Math.round((err.timeoutMs || CATALOG_FETCH_TIMEOUT_MS) / 1000)}s`
          : String((err && err.message) || err);
        if (isBackgroundSwr || cachedFallback) {
          if (!isBackgroundSwr && cachedFallback) {
            state.odLoadedForHeadId = targetHead.headId;
            state.odItems = cachedFallback.items;
            buildOdItemsIndex(state.odItems);
            ensureSearchIndex(state.odItems);
            state.odVisibleCount = OD_PAGE_SIZE;
          }
          state.odCacheMeta = {
            source: 'cache',
            fetchedAt: cachedFallback.fetchedAt,
            updating: false,
            newCount: 0,
          };
          setBanner(`Could not refresh Observed Data (${msg}); showing cached list.`, 'warn');
          if (isBackgroundSwr) updateOdDomInPlace();
        } else if (err && err.message === 'TIMEOUT') {
          const secs = Math.round((err.timeoutMs || CATALOG_FETCH_TIMEOUT_MS) / 1000);
          setBanner(
            `Catalog load timed out after ${secs}s. PRICE 3.0 took too long to respond.`,
            'err',
            'retry-od'
          );
        } else {
          setBanner(msg, 'err');
        }
      } finally {
        if (state.catalogAbortController === ctrl) {
          stopCatalogTimer();
          state.catalogAbortController = null;
          state.catalogLoading = false;
          state.catalogLoadingKind = '';
          state.catalogLoadStartedAt = 0;
          if (!state.closed && !isBackgroundSwr) render();
        }
      }
    }

    function toggleDsrCartItem(item, checked) {
      const bookcode = state.dsrSaveMeta.bookcode || '';
      const subheadno = state.dsrSaveMeta.subheadno || '';
      const cartKey = `dsr:${bookcode}|${subheadno}|${item.specid}`;
      if (checked) {
        state.cart.set(cartKey, {
          cartKey,
          kind: 'dsr',
          specid: item.specid,
          code: item.specCode,
          ver: item.specCode,
          desc: item.desc,
          unit: item.unit,
          rate: item.rate,
          rateText: item.rateText,
          bookcode,
          subheadno,
          hiddenFields: { ...state.dsrHiddenFields },
        });
      } else {
        state.cart.delete(cartKey);
      }
    }

    function toggleOdCartItem(item, checked) {
      const cartKey = `od:${item.code}`;
      if (checked) {
        state.cart.set(cartKey, {
          cartKey,
          kind: 'od',
          specid: '',
          code: item.code,
          ver: item.ver,
          desc: item.desc,
          unit: item.unit,
          rate: item.rate,
          rateText: item.rateText,
          bookcode: '',
          subheadno: '',
          hiddenFields: null,
        });
      } else {
        state.cart.delete(cartKey);
      }
    }

    async function handleBatchSaveCart() {
      const targetHead = getSelectedExtraHead();
      if (!targetHead || state.cart.size === 0) return;

      const entries = Array.from(state.cart.values());
      const dsrGroups = new Map();
      const odEntries = [];

      for (let i = 0; i < entries.length; i++) {
        const entry = entries[i];
        if (entry.kind === 'od') {
          odEntries.push(entry);
        } else {
          const gKey = `${entry.bookcode}|${entry.subheadno}`;
          if (!dsrGroups.has(gKey)) {
            dsrGroups.set(gKey, {
              bookcode: entry.bookcode,
              subheadno: entry.subheadno,
              hiddenFields: entry.hiddenFields || {},
              items: [],
            });
          }
          dsrGroups.get(gKey).items.push(entry);
        }
      }

      state.busy = true;
      state.lastSummary = null;
      setBanner(`Adding ${entries.length} extra item(s) to ${targetHead.label}...`, 'info');
      render();

      try {
        const res = await runInReSession(
          { mutate: true, headId: targetHead.headId, headOrder: targetHead.headOrder },
          async () => {
            const savedKeys = [];
            const savedCodes = [];
            const errors = [];

            for (const grp of dsrGroups.values()) {
              const ids = grp.items.map((x) => x.specid);
              const idsJoined = ids.join(',');
              const payload = {
                ...(grp.hiddenFields || {}),
                'specid[]': idsJoined,
                colList: idsJoined,
                currentheadid: targetHead.headId,
                spec_btw_insert: 'F',
                headspecid: '',
                bookcode: grp.bookcode,
                subheadno: grp.subheadno,
              };
              const respText = await postForm('save_revised_estimation_spec.pro', payload, true);
              const parsed = parseJsonActionResponse(respText);
              if (parsed.sessionExpired) return { ok: false, sessionExpired: true, error: 'Session expired' };
              if (!parsed.ok || parsed.busstatus === 'F') {
                errors.push(
                  parsed.message || `DSR ${grp.bookcode}/${grp.subheadno} rejected (${ids.length} items)`
                );
                continue;
              }
              if (parsed.url && isSafePortalEndpoint(parsed.url)) {
                await postForm(
                  parsed.url,
                  {
                    headid: parsed.headid || targetHead.headId,
                    estheadspecid: parsed.estheadspecid || '',
                  },
                  true
                );
              }
              for (let k = 0; k < grp.items.length; k++) {
                savedKeys.push(grp.items[k].cartKey);
                savedCodes.push(grp.items[k].code || grp.items[k].ver || grp.items[k].specid);
              }
            }

            if (odEntries.length > 0) {
              const odCodes = odEntries.map((x) => x.code);
              const odPayload = {
                colList: odCodes.join(','),
                currentheadid: targetHead.headId,
                spec_btw_insert: 'F',
                headspecid: '',
              };
              const odResp = await postForm('revised_estimation_extra_item_od_save.pro', odPayload, true);
              const parsedOd = parseJsonActionResponse(odResp);
              if (parsedOd.sessionExpired) return { ok: false, sessionExpired: true, error: 'Session expired' };
              if (!parsedOd.ok || parsedOd.busstatus === 'F') {
                errors.push(parsedOd.message || `OD save rejected (${odEntries.length} items)`);
              } else {
                if (parsedOd.url && isSafePortalEndpoint(parsedOd.url)) {
                  await postForm(
                    parsedOd.url,
                    {
                      headid: parsedOd.headid || targetHead.headId,
                      estheadspecid: parsedOd.estheadspecid || '',
                    },
                    true
                  );
                }
                for (let k = 0; k < odEntries.length; k++) {
                  savedKeys.push(odEntries[k].cartKey);
                  savedCodes.push(odEntries[k].ver || odEntries[k].code);
                }
              }
            }

            return { ok: errors.length === 0, savedKeys, savedCodes, errors };
          }
        );

        if (state.closed) return;
        if (!res || res.sessionExpired) {
          setBanner('Session expired. Please log in again.', 'err');
          return;
        }

        const savedCount = Array.isArray(res.savedKeys) ? res.savedKeys.length : 0;
        for (let i = 0; i < savedCount; i++) {
          state.cart.delete(res.savedKeys[i]);
        }

        if (savedCount > 0) {
          recordExistingSpecCodes(targetHead.headId, res.savedCodes || []);
          invalidateCaches({
            clearRates: true,
            clearSanctioned: true,
            clearMbookHeadIds: true,
          });
          refreshLiveEmbookPage();
          if (typeof o.onComplete === 'function') {
            try {
              o.onComplete({ savedCount, targetHead });
            } catch (_cbErr) {}
          }
        }

        if (res.ok) {
          state.lastSummary = `Added ${savedCount} extra item(s) to ${targetHead.label}.`;
          setBanner(`✔ ${state.lastSummary}`, 'ok');
        } else {
          const errText = (res.errors || []).join('; ') || 'Batch save failed';
          if (savedCount > 0) {
            setBanner(`Saved ${savedCount} item(s), with errors: ${errText}`, 'warn');
          } else {
            setBanner(errText, 'err');
          }
        }
      } catch (err) {
        if (!state.closed) {
          setBanner(isSessionErr(err) ? 'Session expired' : String((err && err.message) || err), 'err');
        }
      } finally {
        state.busy = false;
        if (!state.closed) render();
      }
    }

    function getDsrVisibleStats() {
      const targetHead = getSelectedExtraHead();
      const headId = targetHead ? targetHead.headId : '';
      const visibleAll = [];
      let hiddenCount = 0;
      for (let i = 0; i < state.dsrItems.length; i++) {
        const it = state.dsrItems[i];
        if (isItemHiddenForHead(it, headId)) hiddenCount++;
        else visibleAll.push(it);
      }
      return { visibleAll, hiddenCount };
    }

    function getOdVisibleStats() {
      const targetHead = getSelectedExtraHead();
      const headId = targetHead ? targetHead.headId : '';
      const visibleAll = [];
      let hiddenCount = 0;
      for (let i = 0; i < state.odItems.length; i++) {
        const it = state.odItems[i];
        if (isItemHiddenForHead(it, headId)) hiddenCount++;
        else visibleAll.push(it);
      }
      return { visibleAll, hiddenCount };
    }

    function renderDsrToolbarMetaHtml() {
      const { visibleAll, hiddenCount } = getDsrVisibleStats();
      const parts = [];
      if (state.selectedChapterKey) {
        parts.push(`<span>${visibleAll.length} spec(s)</span>`);
      }
      if (hiddenCount > 0) {
        parts.push(`<span class="p3h-emb-cache-badge">${hiddenCount} already added</span>`);
      }
      if (state.dsrCacheMeta && state.dsrCacheMeta.fetchedAt) {
        const srcLabel = state.dsrCacheMeta.source === 'live' ? 'Live' : 'Cached';
        parts.push(
          `<span class="p3h-emb-cache-badge">${srcLabel} · ${escapeHtml(
            formatCacheAge(state.dsrCacheMeta.fetchedAt)
          )}</span>`
        );
      }
      return parts.join('');
    }

    function renderOdToolbarMetaHtml() {
      const { visibleAll, hiddenCount } = getOdVisibleStats();
      const parts = [];
      if (state.odItems.length > 0) {
        parts.push(`<span>${visibleAll.length} item(s)</span>`);
      }
      if (hiddenCount > 0) {
        parts.push(`<span class="p3h-emb-cache-badge">${hiddenCount} already added</span>`);
      }
      const meta = state.odCacheMeta;
      if (meta) {
        if (meta.updating) {
          parts.push('<span class="p3h-emb-badge-updating">Updating…</span>');
        }
        if (meta.newCount > 0) {
          parts.push(`<span class="p3h-emb-badge-new">+${meta.newCount} new</span>`);
        }
        if (meta.fetchedAt) {
          const srcLabel = meta.source === 'live' ? 'Live' : 'Cached';
          parts.push(
            `<span class="p3h-emb-cache-badge">${srcLabel} · ${escapeHtml(formatCacheAge(meta.fetchedAt))}</span>`
          );
        }
      }
      return parts.join('');
    }

    function renderDsrTableRowsHtml() {
      if (!state.selectedChapterKey) {
        return `<div class="p3h-emb-extra-empty">Select a chapter on the left to browse DSR/SOR specifications.</div>`;
      }
      if (state.dsrItems.length === 0) {
        return `<div class="p3h-emb-extra-empty">${
          state.catalogLoading && state.catalogLoadingKind === 'dsr'
            ? 'Loading chapter specifications...'
            : 'No specifications found in this chapter.'
        }</div>`;
      }

      const { visibleAll, hiddenCount } = getDsrVisibleStats();
      if (visibleAll.length === 0 && hiddenCount > 0) {
        return `<div class="p3h-emb-extra-empty">All ${hiddenCount} specification(s) in this chapter are already added to this heading.</div>`;
      }

      const q = cleanSingleLine(state.dsrSearch).toLowerCase();
      const filtered = q ? visibleAll.filter((it) => matchesSearch(it, q)) : visibleAll;
      if (filtered.length === 0) {
        return `<div class="p3h-emb-extra-empty">No specifications match "${escapeHtml(state.dsrSearch)}".</div>`;
      }

      const slice = filtered.slice(0, state.dsrVisibleCount);
      const bookcode = state.dsrSaveMeta.bookcode || '';
      const subheadno = state.dsrSaveMeta.subheadno || '';
      const rowsHtml = slice
        .map((it) => {
          const cartKey = `dsr:${bookcode}|${subheadno}|${it.specid}`;
          const checked = state.cart.has(cartKey);
          const rateLabel = it.rate !== null ? `₹${formatInr(it.rate)}` : it.rateText || '—';
          return `
            <tr class="${checked ? 'p3h-emb-extra-row-selected' : ''}">
              <td class="p3h-emb-col-cb">
                <input type="checkbox" data-p3h-dsr-id="${escapeHtml(it.specid)}" ${checked ? 'checked' : ''} ${state.busy ? 'disabled' : ''}>
              </td>
              <td class="p3h-emb-col-code">${escapeHtml(it.specCode)}</td>
              <td class="p3h-emb-col-desc">${escapeHtml(it.desc)}</td>
              <td class="p3h-emb-col-unit">${escapeHtml(it.unit || '—')}</td>
              <td class="p3h-emb-col-rate">${escapeHtml(rateLabel)}</td>
            </tr>
          `;
        })
        .join('');

      const remaining = filtered.length - slice.length;
      const more50 = Math.min(DSR_PAGE_SIZE, remaining);
      return `
        <table class="p3h-emb-extra-table">
          <thead>
            <tr>
              <th class="p3h-emb-col-cb"></th>
              <th>Spec Code</th>
              <th>Description</th>
              <th>Unit</th>
              <th class="p3h-emb-col-rate">Rate</th>
            </tr>
          </thead>
          <tbody>${rowsHtml}</tbody>
        </table>
        <div class="p3h-emb-extra-pager">
          <span>Showing ${slice.length} of ${filtered.length} spec(s)${
            hiddenCount > 0 ? ` (${hiddenCount} already added)` : ''
          }</span>
          ${
            remaining > 0
              ? `<span class="p3h-emb-pager-actions">
                  <button type="button" class="p3h-btn p3h-btn-sm" id="p3h-emb-dsr-show-more">Show more (+${more50})</button>
                  ${
                    remaining > DSR_PAGE_SIZE
                      ? `<button type="button" class="p3h-btn p3h-btn-sm" id="p3h-emb-dsr-show-more-200">Show +${Math.min(
                          200,
                          remaining
                        )}</button>`
                      : ''
                  }
                </span>`
              : ''
          }
        </div>
      `;
    }

    function renderOdTableRowsHtml() {
      if (state.odItems.length === 0) {
        return `<div class="p3h-emb-extra-empty">${
          state.busy || (state.catalogLoading && state.catalogLoadingKind === 'od')
            ? 'Loading Observed Data catalog...'
            : 'No Observed Data items found.'
        }</div>`;
      }

      const { visibleAll, hiddenCount } = getOdVisibleStats();
      if (visibleAll.length === 0 && hiddenCount > 0) {
        return `<div class="p3h-emb-extra-empty">All ${hiddenCount} Observed Data item(s) are already added to this heading.</div>`;
      }

      const q = cleanSingleLine(state.odSearch).toLowerCase();
      const filtered = q ? visibleAll.filter((it) => matchesSearch(it, q)) : visibleAll;
      if (filtered.length === 0) {
        return `<div class="p3h-emb-extra-empty">No OD items match "${escapeHtml(state.odSearch)}".</div>`;
      }

      const slice = filtered.slice(0, state.odVisibleCount);
      const rowsHtml = slice
        .map((it) => {
          const cartKey = `od:${it.code}`;
          const checked = state.cart.has(cartKey);
          const rateLabel = it.rate !== null ? `₹${formatInr(it.rate)}` : it.rateText || '—';
          const isNew = state.newOdCodes.has(normalizeSpecCodeKey(it.code || it.ver));
          return `
            <tr class="${checked ? 'p3h-emb-extra-row-selected' : ''}">
              <td class="p3h-emb-col-cb">
                <input type="checkbox" data-p3h-od-code="${escapeHtml(it.code)}" ${checked ? 'checked' : ''} ${state.busy ? 'disabled' : ''}>
              </td>
              <td class="p3h-emb-col-code">${escapeHtml(it.ver)}${
            isNew ? ' <span class="p3h-emb-badge-new">New</span>' : ''
          }</td>
              <td class="p3h-emb-col-desc">${escapeHtml(it.desc)}</td>
              <td class="p3h-emb-col-unit">${escapeHtml(it.unit || '—')}</td>
              <td class="p3h-emb-col-rate">${escapeHtml(rateLabel)}</td>
            </tr>
          `;
        })
        .join('');

      const remaining = filtered.length - slice.length;
      return `
        <table class="p3h-emb-extra-table">
          <thead>
            <tr>
              <th class="p3h-emb-col-cb"></th>
              <th>OD Code</th>
              <th>Description</th>
              <th>Unit</th>
              <th class="p3h-emb-col-rate">Rate</th>
            </tr>
          </thead>
          <tbody>${rowsHtml}</tbody>
        </table>
        <div class="p3h-emb-extra-pager">
          <span>Showing ${slice.length} of ${filtered.length} OD item(s)${
            hiddenCount > 0 ? ` (${hiddenCount} already added)` : ''
          }</span>
          ${
            remaining > 0
              ? `<span class="p3h-emb-pager-actions">
                  <button type="button" class="p3h-btn p3h-btn-sm" id="p3h-emb-od-show-more">Show more (${Math.min(
                    OD_PAGE_SIZE,
                    remaining
                  )} of ${remaining} remaining)</button>
                </span>`
              : ''
          }
        </div>
      `;
    }

    function renderItemsTabHtml() {
      if (state.extraHeadings.length === 0) {
        return `
          <div class="p3h-emb-extra-empty-card">
            <p>No Extra Item Heading exists in <strong>${escapeHtml(state.reLabel)}</strong> yet.</p>
            <button type="button" class="p3h-btn p3h-btn-primary" id="p3h-emb-goto-add-head" ${state.busy ? 'disabled' : ''}>
              + Create Extra Item Heading
            </button>
          </div>
        `;
      }

      const targetHead = getSelectedExtraHead();
      const headOptionsHtml = state.extraHeadings
        .map(
          (h) =>
            `<option value="${escapeHtml(h.headId)}" ${targetHead && h.headId === targetHead.headId ? 'selected' : ''}>${escapeHtml(
              h.label
            )}</option>`
        )
        .join('');

      const headBarHtml = `
        <div class="p3h-emb-extra-head-bar">
          <label for="p3h-emb-extra-head-select">Target Extra Heading:</label>
          <select id="p3h-emb-extra-head-select" class="p3h-emb-extra-select" ${state.busy ? 'disabled' : ''}>
            ${headOptionsHtml}
          </select>
          <button type="button" class="p3h-btn p3h-btn-sm" id="p3h-emb-extra-reload-cat" ${state.busy ? 'disabled' : ''}>
            ↻ Reload Catalog
          </button>
        </div>
      `;

      if (state.proposalGate) {
        const g = state.proposalGate;
        const ordOpts = (g.orderedByOptions || [])
          .map(
            (o) =>
              `<option value="${escapeHtml(o.value)}" ${o.value === state.gateOrderedBy ? 'selected' : ''}>${escapeHtml(
                o.label
              )}</option>`
          )
          .join('');
        return `
          ${headBarHtml}
          <div class="p3h-emb-extra-gate">
            <div class="p3h-emb-extra-gate-title">Proposal / Excess Rates Prerequisite</div>
            <div class="p3h-emb-extra-form-grid">
              <label for="p3h-emb-gate-ordered">Ordered By</label>
              <select id="p3h-emb-gate-ordered" class="p3h-emb-extra-select" ${state.busy ? 'disabled' : ''}>
                ${ordOpts}
              </select>
              <label for="p3h-emb-gate-date">Date of Initiating Proposal</label>
              <div>
                <input type="text" id="p3h-emb-gate-date" class="p3h-emb-extra-input" placeholder="dd-mm-yyyy" value="${escapeHtml(
                  state.gateDate
                )}" ${state.busy ? 'disabled' : ''}>
                ${
                  g.minDateHint
                    ? `<div class="p3h-emb-extra-field-hint">M-Book created on / min date: ${escapeHtml(g.minDateHint)}</div>`
                    : ''
                }
              </div>
              ${
                g.isItemExistsHidden
                  ? ''
                  : `
              <label for="p3h-emb-gate-exists">Similar Item Exists</label>
              <div>
                <label class="p3h-emb-extra-check-inline">
                  <input type="checkbox" id="p3h-emb-gate-exists" ${state.gateIsItemExists ? 'checked' : ''} ${
          state.busy ? 'disabled' : ''
        }>
                  <span>Yes, similar item exists in estimate</span>
                </label>
              </div>`
              }
            </div>
            <div class="p3h-emb-extra-gate-actions">
              <button type="button" class="p3h-btn p3h-btn-primary" id="p3h-emb-gate-save" ${state.busy ? 'disabled' : ''}>
                Save Proposal Details &amp; Unlock Catalog
              </button>
            </div>
          </div>
        `;
      }

      const subTabsHtml = `
        <div class="p3h-emb-extra-subtabs">
          <button type="button" class="p3h-emb-subtab-btn ${state.subTab === 'dsr' ? 'active' : ''}" data-p3h-subtab="dsr">
            DSR / SOR Catalog
          </button>
          <button type="button" class="p3h-emb-subtab-btn ${state.subTab === 'od' ? 'active' : ''}" data-p3h-subtab="od">
            Observed Data (OD)${state.odItems.length ? ` (${state.odItems.length})` : ''}
          </button>
        </div>
      `;

      if (state.subTab === 'od') {
        return `
          ${headBarHtml}
          ${subTabsHtml}
          <div class="p3h-emb-extra-toolbar">
            <input type="text" id="p3h-emb-od-search" class="p3h-emb-extra-input" placeholder="Search Observed Data code or description..." value="${escapeHtml(
              state.odSearch
            )}">
            <div class="p3h-emb-extra-toolbar-meta" id="p3h-emb-od-toolbar-meta">${renderOdToolbarMetaHtml()}</div>
            <button type="button" class="p3h-btn p3h-btn-sm" id="p3h-emb-od-refresh" ${
              state.busy ? 'disabled' : ''
            } title="Refresh Observed Data from server">↻ Refresh</button>
          </div>
          <div id="p3h-emb-od-table-wrap" class="p3h-emb-extra-table-wrap">
            ${renderOdTableRowsHtml()}
          </div>
        `;
      }

      const visibleChapters = state.selectedBookCode
        ? state.chapters.filter((c) => c.bookcode === state.selectedBookCode)
        : state.chapters;
      const bookOpts = state.books
        .map(
          (b) =>
            `<option value="${escapeHtml(b.bookcode)}" ${b.bookcode === state.selectedBookCode ? 'selected' : ''}>${escapeHtml(
              b.title
            )}</option>`
        )
        .join('');
      const chapterListHtml = visibleChapters
        .map(
          (ch) =>
            `<button type="button" class="p3h-emb-chapter-btn ${
              ch.key === state.selectedChapterKey ? 'active' : ''
            }" data-p3h-chapter="${escapeHtml(ch.key)}" ${state.busy ? 'disabled' : ''}>${escapeHtml(ch.label)}</button>`
        )
        .join('');

      return `
        ${headBarHtml}
        ${subTabsHtml}
        <div class="p3h-emb-extra-dsr-split">
          <div class="p3h-emb-extra-chapters-pane">
            ${
              state.books.length > 1
                ? `<select id="p3h-emb-book-select" class="p3h-emb-extra-select" ${state.busy ? 'disabled' : ''}>${bookOpts}</select>`
                : ''
            }
            <div class="p3h-emb-extra-chapter-list">
              ${chapterListHtml || '<div class="p3h-emb-extra-empty">No DSR/SOR chapters available.</div>'}
            </div>
          </div>
          <div class="p3h-emb-extra-specs-pane">
            <div class="p3h-emb-extra-toolbar">
              <input type="text" id="p3h-emb-dsr-search" class="p3h-emb-extra-input" placeholder="Filter chapter specs by code or description..." value="${escapeHtml(
                state.dsrSearch
              )}">
              <div class="p3h-emb-extra-toolbar-meta" id="p3h-emb-dsr-toolbar-meta">${renderDsrToolbarMetaHtml()}</div>
              <button type="button" class="p3h-btn p3h-btn-sm" id="p3h-emb-dsr-refresh" ${
                !state.selectedChapterKey || state.busy ? 'disabled' : ''
              } title="Refresh chapter from server">↻ Refresh</button>
            </div>
            <div id="p3h-emb-dsr-table-wrap" class="p3h-emb-extra-table-wrap">
              ${renderDsrTableRowsHtml()}
            </div>
          </div>
        </div>
      `;
    }

    function renderHeadingTabHtml() {
      const typeOpts = state.dataTypes
        .map(
          (d) =>
            `<option value="${escapeHtml(d.value)}" ${d.value === state.selectedDataTypeVal ? 'selected' : ''}>${escapeHtml(
              d.label
            )}</option>`
        )
        .join('');
      const preview = normalizeExtraHeadingDesc(state.newHeadDesc);

      return `
        <div class="p3h-emb-extra-heading-form">
          <div class="p3h-emb-extra-gate-title">Create Extra Item Heading in ${escapeHtml(state.reLabel)}</div>
          <div class="p3h-emb-extra-form-grid">
            <label for="p3h-emb-head-datatype">Data Type / Schedule</label>
            <select id="p3h-emb-head-datatype" class="p3h-emb-extra-select" ${state.busy ? 'disabled' : ''}>
              ${typeOpts || '<option value="">Loading...</option>'}
            </select>
            <label for="p3h-emb-head-desc">Heading Description</label>
            <div>
              <input type="text" id="p3h-emb-head-desc" class="p3h-emb-extra-input" placeholder="e.g. Electrical Additional Works" value="${escapeHtml(
                state.newHeadDesc
              )}" ${state.busy ? 'disabled' : ''}>
              <div class="p3h-emb-extra-field-hint">Saved as: <strong>${escapeHtml(
                preview || '<Description>(Extra Item Heading)'
              )}</strong></div>
            </div>
          </div>
          <div class="p3h-emb-extra-gate-actions">
            <button type="button" class="p3h-btn p3h-btn-primary" id="p3h-emb-head-save" ${
              state.busy || state.dataTypes.length === 0 ? 'disabled' : ''
            }>
              Create Extra Heading
            </button>
          </div>
        </div>
      `;
    }

    function renderCartHtml() {
      const cartEl = doc.getElementById('p3h-emb-extra-cart');
      if (!cartEl) return;
      if (state.activeTab !== 'items' || state.extraHeadings.length === 0) {
        cartEl.style.display = 'none';
        cartEl.innerHTML = '';
        return;
      }

      cartEl.style.display = 'block';
      const items = Array.from(state.cart.values());
      const dsrCount = items.filter((x) => x.kind === 'dsr').length;
      const odCount = items.filter((x) => x.kind === 'od').length;

      const chipsHtml =
        state.cartExpanded && items.length > 0
          ? `<div class="p3h-emb-cart-list">${items
              .map(
                (it) => `
                  <div class="p3h-emb-cart-chip">
                    <span class="p3h-emb-cart-kind">${it.kind === 'od' ? 'OD' : 'DSR'}</span>
                    <span class="p3h-emb-cart-code">${escapeHtml(it.ver || it.code)}</span>
                    <span class="p3h-emb-cart-desc">${escapeHtml(it.desc)}</span>
                    <button type="button" class="p3h-emb-cart-rm" data-p3h-cart-rm="${escapeHtml(it.cartKey)}" ${
                  state.busy ? 'disabled' : ''
                } title="Remove">×</button>
                  </div>
                `
              )
              .join('')}</div>`
          : '';

      cartEl.innerHTML = `
        ${chipsHtml}
        <div class="p3h-emb-cart-bar">
          <div class="p3h-emb-cart-summary">
            <strong>Selection Cart:</strong>
            <span>${items.length} item(s)</span>
            ${items.length > 0 ? `<span class="p3h-emb-cart-breakdown">(${dsrCount} DSR, ${odCount} OD)</span>` : ''}
            ${
              items.length > 0
                ? `<button type="button" class="p3h-btn p3h-btn-sm" id="p3h-emb-cart-toggle">${
                    state.cartExpanded ? 'Hide items' : 'Review items'
                  }</button>
                  <button type="button" class="p3h-btn p3h-btn-sm" id="p3h-emb-cart-clear" ${
                    state.busy ? 'disabled' : ''
                  }>Clear</button>`
                : ''
            }
          </div>
          <div class="p3h-emb-cart-actions">
            <button type="button" class="p3h-btn p3h-btn-primary" id="p3h-emb-cart-save" ${
              state.busy || items.length === 0 ? 'disabled' : ''
            }>
              Add All ${items.length} Extra Item${items.length === 1 ? '' : 's'}
            </button>
          </div>
        </div>
      `;
    }

    function render() {
      if (state.closed) return;
      const badgeEl = doc.getElementById('p3h-emb-extra-re-badge');
      if (badgeEl) badgeEl.textContent = state.reLabel || 'RE';

      const tabBtns = Array.from(backdrop.querySelectorAll('[data-p3h-tab]'));
      for (let i = 0; i < tabBtns.length; i++) {
        const btn = tabBtns[i];
        const isAct = btn.getAttribute('data-p3h-tab') === state.activeTab;
        btn.classList.toggle('active', isAct);
        btn.disabled = state.busy;
      }

      const bodyEl = doc.getElementById('p3h-emb-extra-body');
      if (bodyEl) {
        bodyEl.innerHTML = state.activeTab === 'heading' ? renderHeadingTabHtml() : renderItemsTabHtml();
      }
      renderCartHtml();
    }

    function syncTableRowSelectionInPlace(cartKey) {
      if (!cartKey) return;
      if (cartKey.startsWith('dsr:')) {
        const parts = cartKey.split('|');
        const specid = parts[parts.length - 1];
        const wrap = doc.getElementById('p3h-emb-dsr-table-wrap');
        if (!wrap || !wrap.querySelectorAll) return;
        const cbs = wrap.querySelectorAll('input[data-p3h-dsr-id]');
        for (let i = 0; i < cbs.length; i++) {
          if (cbs[i].getAttribute('data-p3h-dsr-id') === specid) {
            cbs[i].checked = false;
            const row = cbs[i].closest && cbs[i].closest('tr');
            if (row) row.classList.remove('p3h-emb-extra-row-selected');
          }
        }
      } else if (cartKey.startsWith('od:')) {
        const code = cartKey.slice(3);
        const wrap = doc.getElementById('p3h-emb-od-table-wrap');
        if (!wrap || !wrap.querySelectorAll) return;
        const cbs = wrap.querySelectorAll('input[data-p3h-od-code]');
        for (let i = 0; i < cbs.length; i++) {
          if (cbs[i].getAttribute('data-p3h-od-code') === code) {
            cbs[i].checked = false;
            const row = cbs[i].closest && cbs[i].closest('tr');
            if (row) row.classList.remove('p3h-emb-extra-row-selected');
          }
        }
      }
    }

    function clearAllTableRowSelectionsInPlace() {
      const wrapIds = ['p3h-emb-dsr-table-wrap', 'p3h-emb-od-table-wrap'];
      for (let w = 0; w < wrapIds.length; w++) {
        const wrap = doc.getElementById(wrapIds[w]);
        if (!wrap || !wrap.querySelectorAll) continue;
        const cbs = wrap.querySelectorAll('input[type="checkbox"]:checked');
        for (let i = 0; i < cbs.length; i++) {
          cbs[i].checked = false;
          const row = cbs[i].closest && cbs[i].closest('tr');
          if (row) row.classList.remove('p3h-emb-extra-row-selected');
        }
      }
    }

    function cleanup() {
      if (state.closed) return;
      state.closed = true;
      abortActiveCatalogLoad('');
      if (state.dsrDebounceTimer) clearTimeout(state.dsrDebounceTimer);
      if (state.odDebounceTimer) clearTimeout(state.odDebounceTimer);
      state.odItems = [];
      state.dsrItems = [];
      state.dsrItemsById.clear();
      state.odItemsByCode.clear();
      state.existingSpecCodesByHead.clear();
      state.newOdCodes.clear();
      state.cart.clear();
      if (hasDocument && doc.removeEventListener) {
        doc.removeEventListener('keydown', onKeyDown);
      }
      backdrop.remove();
      if (activeModalHandle && activeModalHandle.backdrop === backdrop) {
        activeModalHandle = null;
      }
    }

    function onKeyDown(ev) {
      if (ev && ev.key === 'Escape' && !state.busy) {
        cleanup();
      }
    }

    if (typeof doc.addEventListener === 'function') {
      doc.addEventListener('keydown', onKeyDown);
    }

    backdrop.addEventListener('click', (ev) => {
      const target = ev && ev.target;
      if (!target) return;
      if (target === backdrop && !state.busy) {
        cleanup();
        return;
      }
      const closeBtn = target.closest && target.closest('#p3h-emb-extra-close');
      if (closeBtn && !state.busy) {
        cleanup();
        return;
      }
      const tabBtn = target.closest && target.closest('[data-p3h-tab]');
      if (tabBtn && !state.busy) {
        const nextTab = tabBtn.getAttribute('data-p3h-tab');
        if (nextTab && nextTab !== state.activeTab) {
          state.activeTab = nextTab;
          setBanner('', '');
          render();
          if (nextTab === 'heading') {
            ensureDataTypesLoaded();
          } else if (state.extraHeadings.length > 0 && !state.catalogLoadedForHeadId) {
            loadCatalogForSelectedHead(false);
          }
        }
        return;
      }
      if (target.closest && target.closest('#p3h-emb-goto-add-head') && !state.busy) {
        state.activeTab = 'heading';
        setBanner('', '');
        render();
        ensureDataTypesLoaded();
        return;
      }
      if (target.closest && target.closest('#p3h-emb-head-save') && !state.busy) {
        handleSaveNewHeading();
        return;
      }
      if (target.closest && target.closest('#p3h-emb-extra-reload-cat') && !state.busy) {
        loadCatalogForSelectedHead(true);
        return;
      }
      if (target.closest && target.closest('#p3h-emb-gate-save') && !state.busy) {
        handleSaveProposalGate();
        return;
      }
      const subTabBtn = target.closest && target.closest('[data-p3h-subtab]');
      if (subTabBtn && !state.busy) {
        const nextSub = subTabBtn.getAttribute('data-p3h-subtab');
        if (nextSub && nextSub !== state.subTab) {
          state.subTab = nextSub;
          render();
          if (nextSub === 'od') {
            loadObservedDataCatalog(false);
          }
        }
        return;
      }
      const chapBtn = target.closest && target.closest('[data-p3h-chapter]');
      if (chapBtn && !state.busy) {
        handleSelectChapter(chapBtn.getAttribute('data-p3h-chapter'));
        return;
      }
      if (target.closest && target.closest('#p3h-emb-dsr-refresh') && !state.busy) {
        if (state.selectedChapterKey) {
          handleSelectChapter(state.selectedChapterKey, { force: true });
        }
        return;
      }
      if (target.closest && target.closest('#p3h-emb-od-refresh') && !state.busy) {
        loadObservedDataCatalog(true);
        return;
      }
      if (target.closest && target.closest('#p3h-emb-catalog-cancel')) {
        abortActiveCatalogLoad('Catalog load cancelled.');
        return;
      }
      const retryBtn = target.closest && target.closest('#p3h-emb-catalog-retry');
      if (retryBtn && !state.busy) {
        const retryKind = retryBtn.getAttribute('data-p3h-retry');
        if (retryKind === 'retry-dsr' && state.selectedChapterKey) {
          handleSelectChapter(state.selectedChapterKey, { force: true });
        } else if (retryKind === 'retry-od') {
          loadObservedDataCatalog(true);
        }
        return;
      }
      if (target.closest && target.closest('#p3h-emb-dsr-show-more')) {
        state.dsrVisibleCount += DSR_PAGE_SIZE;
        const wrap = doc.getElementById('p3h-emb-dsr-table-wrap');
        if (wrap) wrap.innerHTML = renderDsrTableRowsHtml();
        return;
      }
      if (target.closest && target.closest('#p3h-emb-dsr-show-more-200')) {
        state.dsrVisibleCount += 200;
        const wrap = doc.getElementById('p3h-emb-dsr-table-wrap');
        if (wrap) wrap.innerHTML = renderDsrTableRowsHtml();
        return;
      }
      if (target.closest && target.closest('#p3h-emb-od-show-more')) {
        state.odVisibleCount += OD_PAGE_SIZE;
        const wrap = doc.getElementById('p3h-emb-od-table-wrap');
        if (wrap) wrap.innerHTML = renderOdTableRowsHtml();
        return;
      }
      if (target.closest && target.closest('#p3h-emb-cart-toggle')) {
        state.cartExpanded = !state.cartExpanded;
        renderCartHtml();
        return;
      }
      if (target.closest && target.closest('#p3h-emb-cart-clear') && !state.busy) {
        state.cart.clear();
        clearAllTableRowSelectionsInPlace();
        renderCartHtml();
        return;
      }
      const rmBtn = target.closest && target.closest('[data-p3h-cart-rm]');
      if (rmBtn && !state.busy) {
        const rmKey = rmBtn.getAttribute('data-p3h-cart-rm');
        state.cart.delete(rmKey);
        syncTableRowSelectionInPlace(rmKey);
        renderCartHtml();
        return;
      }
      if (target.closest && target.closest('#p3h-emb-cart-save') && !state.busy) {
        handleBatchSaveCart();
      }
    });

    backdrop.addEventListener('change', (ev) => {
      const target = ev && ev.target;
      if (!target) return;

      if (target.id === 'p3h-emb-extra-head-select') {
        state.selectedHeadId = target.value;
        resetCatalogForHeadSwitch();
        loadCatalogForSelectedHead(true);
        return;
      }
      if (target.id === 'p3h-emb-book-select') {
        state.selectedBookCode = target.value;
        render();
        return;
      }
      if (target.id === 'p3h-emb-head-datatype') {
        state.selectedDataTypeVal = target.value;
        return;
      }
      if (target.id === 'p3h-emb-gate-ordered') {
        state.gateOrderedBy = target.value;
        return;
      }
      if (target.id === 'p3h-emb-gate-exists') {
        state.gateIsItemExists = Boolean(target.checked);
        return;
      }
      const dsrId = target.getAttribute && target.getAttribute('data-p3h-dsr-id');
      if (dsrId) {
        const item = state.dsrItemsById.get(dsrId) || state.dsrItems.find((x) => x.specid === dsrId);
        if (item) {
          toggleDsrCartItem(item, Boolean(target.checked));
          const row = target.closest && target.closest('tr');
          if (row) row.classList.toggle('p3h-emb-extra-row-selected', Boolean(target.checked));
          renderCartHtml();
        }
        return;
      }
      const odCode = target.getAttribute && target.getAttribute('data-p3h-od-code');
      if (odCode) {
        const item = state.odItemsByCode.get(odCode) || state.odItems.find((x) => x.code === odCode);
        if (item) {
          toggleOdCartItem(item, Boolean(target.checked));
          const row = target.closest && target.closest('tr');
          if (row) row.classList.toggle('p3h-emb-extra-row-selected', Boolean(target.checked));
          renderCartHtml();
        }
      }
    });

    backdrop.addEventListener('input', (ev) => {
      const target = ev && ev.target;
      if (!target) return;

      if (target.id === 'p3h-emb-head-desc') {
        state.newHeadDesc = target.value;
        const hintEl = backdrop.querySelector('.p3h-emb-extra-heading-form .p3h-emb-extra-field-hint strong');
        if (hintEl) {
          hintEl.textContent = normalizeExtraHeadingDesc(state.newHeadDesc) || '<Description>(Extra Item Heading)';
        }
        return;
      }
      if (target.id === 'p3h-emb-gate-date') {
        state.gateDate = target.value;
        return;
      }
      if (target.id === 'p3h-emb-dsr-search') {
        state.dsrSearch = target.value;
        if (state.dsrDebounceTimer) clearTimeout(state.dsrDebounceTimer);
        state.dsrDebounceTimer = setTimeout(() => {
          state.dsrDebounceTimer = null;
          state.dsrVisibleCount = DSR_PAGE_SIZE;
          const wrap = doc.getElementById('p3h-emb-dsr-table-wrap');
          if (wrap) wrap.innerHTML = renderDsrTableRowsHtml();
        }, SEARCH_DEBOUNCE_MS);
        return;
      }
      if (target.id === 'p3h-emb-od-search') {
        state.odSearch = target.value;
        if (state.odDebounceTimer) clearTimeout(state.odDebounceTimer);
        state.odDebounceTimer = setTimeout(() => {
          state.odDebounceTimer = null;
          state.odVisibleCount = OD_PAGE_SIZE;
          const wrap = doc.getElementById('p3h-emb-od-table-wrap');
          if (wrap) wrap.innerHTML = renderOdTableRowsHtml();
        }, SEARCH_DEBOUNCE_MS);
      }
    });

    activeModalHandle = {
      backdrop,
      close: cleanup,
      getState: () => state,
    };

    render();

    const initPromise = (async () => {
      state.busy = true;
      setBanner('Connecting to Revised Estimate...', 'info');
      render();
      try {
        const primeRes = await primeReAndHeadings(o.initialHeadId);
        if (state.closed) return { ok: false, closed: true };
        state.busy = false;
        if (!primeRes || !primeRes.ok) {
          render();
          return primeRes || { ok: false };
        }
        setBanner('', '');
        render();
        if (state.activeTab === 'heading') {
          await ensureDataTypesLoaded();
        } else if (state.extraHeadings.length > 0) {
          await loadCatalogForSelectedHead(true);
        }
        return { ok: true };
      } catch (err) {
        state.busy = false;
        if (!state.closed) {
          setBanner(isSessionErr(err) ? 'Session expired' : String((err && err.message) || err), 'err');
          render();
        }
        return { ok: false, error: String((err && err.message) || err) };
      }
    })();

    return Object.assign(initPromise, { close: cleanup, backdrop });
  }

  const embookExtraItemsApi = Object.freeze({
    openExtraItemsModal,
    openModal: openExtraItemsModal,
    closeExtraItemsModal,
    closeModal: closeExtraItemsModal,
    parseHtmlDoc,
    parseRePrimeInfo,
    parseDataTypesHtml,
    normalizeExtraHeadingDesc,
    filterExtraHeadings,
    parseJsonActionResponse,
    normalizeProposalDate,
    parseProposalGateHtml,
    parseCallExtraItemCatalog,
    parseDsrSpecDetailsHtml,
    parseObservedDataHtml,
    parseHeadingExistingSpecCodes,
    clearMemoryCatalogCache,
    extractFormHiddenFields,
    extractCallArgs,
  });

  P3H.embookExtraItems = embookExtraItemsApi;

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = embookExtraItemsApi;
  }
})(typeof window !== 'undefined' ? window : globalThis);
