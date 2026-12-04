/**
 * PRICE 3.0 Helper — RE Deviation Remarks SSOT
 *
 * Single source of truth for fetching, caching, editing, saving, and
 * carrying forward RE specification deviation remarks across:
 *   - Comparative / Deviation Statement (editable NE & approved V)
 *   - Revised Estimate (RE) Editor page (sibling of .p3h-re-item-helper)
 *   - RE Helper Modal cell summaries
 *   - e-MBook Entry right-pane remark bar (serialized via shared sessionRunner)
 */
(function (globalScope) {
  'use strict';

  const hasDocument = typeof document !== 'undefined';
  if (hasDocument && globalScope.__P3H_RE_REMARKS_LOADED__) return;
  if (hasDocument) {
    globalScope.__P3H_RE_REMARKS_LOADED__ = true;
  }

  const P3H = (globalScope.__P3H__ = globalScope.__P3H__ || {});
  function reqOptional(relPath) {
    if (typeof require !== 'function') return null;
    try {
      return require(relPath);
    } catch (_e) {
      return null;
    }
  }
  const shared = P3H.shared || reqOptional('./shared.js');
  const db = P3H.db || reqOptional('./db.js');
  const extractor = P3H.extractor || reqOptional('./extractor.js');
  function getReBatch() {
    return P3H.reBatch || reqOptional('./re-batch.js');
  }

  const MAX_CACHE_ENTRIES = 300;
  const MAX_PRIOR_CACHE_ENTRIES = 50;
  const PARSE_CALL_REGEX_CACHE = new Map();
  let cachedDomParser = null;

  const state = {
    workKey: '',
    syncGen: 0,
    cache: new Map(), // `${estId}|${sid}` -> { text, hasRemark, known, editable, fetchedAt }
    inFlightByKey: new Map(),
    priorByKey: new Map(), // `${estId}|${headOrder}` -> { priorEstId, priorLabel, suggestions }
    priorInFlightKeys: new Set(),
    hydratedEstIds: new Set(),
    activeEditKey: '',
    activeEditDraft: '',
    activeEditError: '',
    savingKey: '',
    suppressBlurSave: false,
    copiedRemark: '',
    seqChain: Promise.resolve(),
  };

  const boundContainers = new WeakSet();
  const containerMeta = new WeakMap();

  const cleanSingleLine =
    shared && typeof shared.cleanSingleLine === 'function'
      ? shared.cleanSingleLine
      : (str) => String(str == null ? '' : str).replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();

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

  function normalizeDesc(str) {
    return cleanSingleLine(str).toLowerCase();
  }

  function hasClass(el, clsName) {
    if (!el) return false;
    if (el.classList && typeof el.classList.contains === 'function') {
      return el.classList.contains(clsName);
    }
    return String(el.className || '')
      .split(/\s+/)
      .includes(clsName);
  }

  const isPortalErrorHtml =
    extractor && typeof extractor.isPortalErrorHtml === 'function'
      ? extractor.isPortalErrorHtml
      : (raw) =>
          /Oops!\s*Something\s*went\s*wrong|Page\s*Exception|Ajax\s*Exception|HTTP\s*Status\s*(?:404|500)/i.test(
            String(raw || '')
          );

  function parseHtmlDoc(raw) {
    if (extractor && typeof extractor.parseHtmlString === 'function') {
      try {
        return extractor.parseHtmlString(raw);
      } catch (_e) {
        return null;
      }
    }
    if (typeof DOMParser === 'undefined') return null;
    if (!cachedDomParser) cachedDomParser = new DOMParser();
    return cachedDomParser.parseFromString(String(raw || ''), 'text/html');
  }

  function makeCacheKey(estId, sid) {
    return `${String(estId || '').trim()}|${String(sid || '').trim()}`;
  }

  function resetIfWorkChanged(nextWorkKey) {
    const wk = String(nextWorkKey || '').trim();
    if (!wk) return;
    if (state.workKey && state.workKey !== wk) {
      state.syncGen++;
      state.cache.clear();
      state.inFlightByKey.clear();
      state.priorByKey.clear();
      state.priorInFlightKeys.clear();
      state.hydratedEstIds.clear();
      state.activeEditKey = '';
      state.activeEditDraft = '';
      state.activeEditError = '';
      state.savingKey = '';
    }
    state.workKey = wk;
  }

  function clearCache() {
    state.syncGen++;
    state.cache.clear();
    state.inFlightByKey.clear();
    state.priorByKey.clear();
    state.priorInFlightKeys.clear();
    state.hydratedEstIds.clear();
    state.activeEditKey = '';
    state.activeEditDraft = '';
    state.activeEditError = '';
    state.savingKey = '';
  }

  function cacheGet(estId, sid) {
    const key = makeCacheKey(estId, sid);
    if (!state.cache.has(key)) return null;
    const val = state.cache.get(key);
    state.cache.delete(key);
    state.cache.set(key, val);
    return val;
  }

  function cacheSet(estId, sid, entry) {
    const key = makeCacheKey(estId, sid);
    if (!estId || !sid) return entry;
    if (state.cache.has(key)) {
      state.cache.delete(key);
    } else {
      while (state.cache.size >= MAX_CACHE_ENTRIES) {
        const oldest = state.cache.keys().next().value;
        state.cache.delete(oldest);
      }
    }
    state.cache.set(key, entry);
    return entry;
  }

  function priorCacheSet(key, val) {
    if (!key) return val;
    if (state.priorByKey.has(key)) {
      state.priorByKey.delete(key);
    } else {
      while (state.priorByKey.size >= MAX_PRIOR_CACHE_ENTRIES) {
        const oldest = state.priorByKey.keys().next().value;
        state.priorByKey.delete(oldest);
      }
    }
    state.priorByKey.set(key, val);
    return val;
  }

  function enqueueSequential(fn) {
    const next = state.seqChain.then(fn, fn);
    state.seqChain = next.catch(() => {});
    return next;
  }

  function resolvePostForm(opts) {
    if (opts && typeof opts.postForm === 'function') return opts.postForm;
    if (extractor && typeof extractor.postForm === 'function') return extractor.postForm;
    return null;
  }

  function resolveDb(opts) {
    return (opts && opts.db) || db || null;
  }

  function parseJsonResponse(raw) {
    const s = String(raw == null ? '' : raw).trim();
    if (!s.startsWith('{') || !s.endsWith('}')) return null;
    try {
      const obj = JSON.parse(s);
      const status = String((obj && obj.status) || '')
        .trim()
        .toUpperCase();
      if (status === 'A') {
        return { kind: 'session_expired', obj };
      }
      const busstatus = String((obj && obj.busstatus) || '')
        .trim()
        .toUpperCase();
      if (busstatus === 'F') {
        return { kind: 'fail', obj };
      }
      if (busstatus === 'T') {
        return { kind: 'ok', obj };
      }
      return { kind: 'json', obj };
    } catch (_e) {
      return null;
    }
  }

  function parseRemarkHtml(html, _pType) {
    const raw = String(html == null ? '' : html).trim();
    if (!raw) {
      return { ok: false, text: '', empty: true, error: 'Empty remark response' };
    }
    const jsonState = parseJsonResponse(raw);
    if (jsonState) {
      if (jsonState.kind === 'session_expired') {
        return {
          ok: false,
          sessionExpired: true,
          text: '',
          empty: true,
          error: 'Session expired',
        };
      }
      if (jsonState.kind === 'fail') {
        return {
          ok: false,
          text: '',
          empty: true,
          error: (jsonState.obj && jsonState.obj.message) || 'Failed to load remark',
        };
      }
    }
    if (!/estSPecRemark|modal-body/i.test(raw) && isPortalErrorHtml(raw)) {
      return { ok: false, text: '', empty: true, error: 'Portal returned an error page' };
    }
    const doc = parseHtmlDoc(raw);
    if (!doc) {
      return { ok: false, text: '', empty: true, error: 'DOMParser unavailable' };
    }
    const ta = doc.querySelector(
      '#estSPecRemark, textarea[name="estSPecRemark"], textarea[name="remarks"], .modal-body textarea'
    );
    if (ta) {
      const val = ta.value !== undefined && ta.value !== '' ? ta.value : ta.textContent;
      const text = String(val == null ? '' : val).trim();
      return { ok: true, text, empty: text.length === 0 };
    }

    const bodyEl = doc.querySelector('.modal-body') || doc.body || doc;
    const rawText = String((bodyEl && bodyEl.textContent) || '').trim();
    if (
      /\*{2,}\s*no remarks added against selected spec\s*\*{2,}/i.test(rawText) ||
      /^no remarks added against selected spec$/i.test(rawText)
    ) {
      return { ok: true, text: '', empty: true };
    }
    return { ok: true, text: rawText, empty: rawText.length === 0 };
  }

  function parseSaveRemarkResponse(raw) {
    const s = String(raw == null ? '' : raw).trim();
    if (!s) {
      return { ok: false, error: 'Empty save remark response' };
    }
    const jsonState = parseJsonResponse(s);
    if (jsonState) {
      if (jsonState.kind === 'session_expired') {
        return { ok: false, sessionExpired: true, error: 'Session expired' };
      }
      if (jsonState.kind === 'ok') {
        const obj = jsonState.obj || {};
        return {
          ok: true,
          estheadspecid: String(obj.estheadspecid || ''),
          message: String(obj.message || ''),
          token: String(obj.token || ''),
        };
      }
      if (jsonState.kind === 'fail') {
        return {
          ok: false,
          error: String((jsonState.obj && jsonState.obj.message) || 'Failed to save remark'),
        };
      }
      return {
        ok: false,
        error: String((jsonState.obj && jsonState.obj.message) || 'Unexpected JSON response'),
      };
    }
    if (isPortalErrorHtml(s)) {
      return { ok: false, error: 'Portal returned an error page' };
    }
    return { ok: false, error: 'Unexpected save remark response' };
  }

  function parseAddRemarkOnclick(onclickStr) {
    const m = String(onclickStr || '').match(
      /addRESpecRemark\(\s*['"]?(\d+)['"]?\s*,\s*['"]?([^'",)]+)['"]?\s*,\s*['"]?(\d+)['"]?\s*\)/i
    );
    if (!m) return null;
    return {
      sid: String(m[1] || '').trim(),
      pType: String(m[2] || '').trim().toUpperCase(),
      estId: String(m[3] || '').trim(),
    };
  }

  function parseCallArgs(onclickStr, fnName) {
    if (extractor && typeof extractor.extractArgsFromOnclick === 'function') {
      return extractor.extractArgsFromOnclick(onclickStr, fnName) || [];
    }
    const buildRe = () => new RegExp(`\\b${fnName}\\s*\\(([^)]*)\\)`, 'i');
    let re;
    if (shared && typeof shared.getCachedRegex === 'function') {
      re = shared.getCachedRegex(PARSE_CALL_REGEX_CACHE, fnName, buildRe);
    } else {
      re = PARSE_CALL_REGEX_CACHE.get(fnName);
      if (!re) {
        re = buildRe();
        if (PARSE_CALL_REGEX_CACHE.size < 128) PARSE_CALL_REGEX_CACHE.set(fnName, re);
      }
    }
    const m = String(onclickStr || '').match(re);
    if (!m || !m[1]) return [];
    return m[1]
      .split(',')
      .map((part) => part.trim().replace(/^['"]|['"]$/g, ''));
  }

  async function hydrateApprovedFromDb(estId, opts) {
    const id = String(estId || '').trim();
    if (!id || state.hydratedEstIds.has(id)) return false;
    const dbRef = resolveDb(opts);
    if (!dbRef || typeof dbRef.getCatalogCache !== 'function') return false;
    try {
      const rec = await dbRef.getCatalogCache(`reRemarks|${id}`);
      state.hydratedEstIds.add(id);
      if (!rec || !Array.isArray(rec.items)) return false;
      const fetchedAt = Number(rec.fetchedAt) || Date.now();
      for (let i = 0; i < rec.items.length; i++) {
        const it = rec.items[i];
        if (!it || !it.specid) continue;
        const sid = String(it.specid).trim();
        const text = String(it.desc || '').trim();
        cacheSet(id, sid, {
          text,
          hasRemark: text.length > 0,
          known: true,
          editable: false,
          fetchedAt,
        });
      }
      return true;
    } catch (_err) {
      return false;
    }
  }

  async function persistApprovedToDb(estId, sids, opts) {
    const id = String(estId || '').trim();
    const dbRef = resolveDb(opts);
    if (!id || !dbRef || typeof dbRef.putCatalogCache !== 'function') return false;
    const list = Array.isArray(sids) ? sids : [];
    const items = [];
    for (let i = 0; i < list.length; i++) {
      const sid = String(list[i] || '').trim();
      if (!sid) continue;
      const cached = cacheGet(id, sid);
      if (!cached || !cached.known) continue;
      items.push({
        specid: sid,
        desc: String(cached.text || ''),
      });
    }
    if (items.length === 0) return false;
    try {
      await dbRef.putCatalogCache({
        cacheKey: `reRemarks|${id}`,
        kind: 're_remarks',
        items,
        fetchedAt: Date.now(),
      });
      return true;
    } catch (_err) {
      return false;
    }
  }

  function runRemarkWithSession(opts, mutate, fn) {
    const o = opts || {};
    if (o.inActiveSession) {
      return Promise.resolve().then(() => fn());
    }
    if (typeof o.sessionRunner === 'function') {
      return Promise.resolve().then(() =>
        o.sessionRunner(
          { estMainId: o.estId, headSpecId: o.sid, mutate: Boolean(mutate) },
          fn
        )
      );
    }
    return enqueueSequential(fn);
  }

  async function fetchRemark(opts) {
    const o = opts || {};
    const estId = String(o.estId || o.estMainId || o.reEstId || '').trim();
    const sid = String(o.sid || o.headSpecId || o.headspecid || '').trim();
    const editable = o.editable !== false;
    const pType = editable ? 'NE' : 'V';

    if (!estId || !sid) {
      return { ok: false, text: '', empty: true, error: 'Missing estId or sid' };
    }

    if (!o.force) {
      const cached = cacheGet(estId, sid);
      if (cached && cached.known) {
        return {
          ok: true,
          text: cached.text,
          empty: !cached.text,
          hasRemark: cached.hasRemark,
          editable: cached.editable,
          fromCache: true,
        };
      }
    }

    const key = makeCacheKey(estId, sid);
    const inActiveSession = Boolean(o.inActiveSession);
    const existingInFlight = state.inFlightByKey.get(key);
    if (existingInFlight) {
      if (
        existingInFlight &&
        typeof existingInFlight.then === 'function'
      ) {
        return existingInFlight;
      }
      if (
        existingInFlight.promise &&
        !(inActiveSession && existingInFlight.viaSessionRunner)
      ) {
        return existingInFlight.promise;
      }
    }

    const postForm = resolvePostForm(o);
    if (!postForm) {
      return { ok: false, text: '', empty: true, error: 'HTTP client unavailable' };
    }

    const viaSessionRunner = !inActiveSession && typeof o.sessionRunner === 'function';
    const genAtStart = state.syncGen;
    const entry = { promise: null, viaSessionRunner };
    const p = runRemarkWithSession({ ...o, estId, sid }, false, async () => {
      try {
        const raw = await postForm(
          'add_re_spec_remark.pro',
          { estHeadSpecId: sid, pType, estId },
          true
        );

        if (raw && typeof raw === 'object' && raw.ok === false) {
          return { ok: false, text: '', empty: true, ...raw };
        }
        const parsed = parseRemarkHtml(raw, pType);
        if (!parsed.ok) return parsed;
        if (state.syncGen === genAtStart) {
          cacheSet(estId, sid, {
            text: parsed.text,
            hasRemark: !parsed.empty,
            known: true,
            editable,
            fetchedAt: Date.now(),
          });
        }
        return {
          ok: true,
          text: parsed.text,
          empty: parsed.empty,
          hasRemark: !parsed.empty,
          editable,
          fromCache: false,
        };
      } catch (err) {
        return {
          ok: false,
          text: '',
          empty: true,
          error: String((err && err.message) || err || 'Fetch failed'),
        };
      } finally {
        if (state.inFlightByKey.get(key) === entry) {
          state.inFlightByKey.delete(key);
        }
      }
    });

    entry.promise = p;
    if (!existingInFlight || !inActiveSession) {
      state.inFlightByKey.set(key, entry);
    }
    return p;
  }

  function resolvePostBatchWave(opts) {
    if (opts && opts.postBatchWave === null) return null;
    if (opts && typeof opts.postBatchWave === 'function') return opts.postBatchWave;
    if (
      opts &&
      typeof opts.postForm === 'function' &&
      (!extractor || opts.postForm !== extractor.postForm)
    ) {
      return null;
    }
    return extractor && typeof extractor.postBatchWave === 'function' ? extractor.postBatchWave : null;
  }

  async function fetchHeadingRemarksBatch(estId, items, opts) {
    const o = opts || {};
    const id = String(estId || '').trim();
    const list = Array.isArray(items) ? items : [];
    if (!id || list.length === 0) return { ok: true, fetchedCount: 0 };

    const editable = o.editable !== false;
    const pType = editable ? 'NE' : 'V';
    const postForm = resolvePostForm(o);
    const waveFn = resolvePostBatchWave(o);
    const dbRef = resolveDb(o);
    const gen = typeof o.gen === 'number' ? o.gen : state.syncGen;
    const onBatch = typeof o.onBatch === 'function' ? o.onBatch : null;

    const toFetch = [];
    const inFlightPromises = [];
    const dedupedSids = [];
    const seen = new Set();
    for (let i = 0; i < list.length; i++) {
      const it = list[i];
      const sid = String((it && (it.sid || it.headspecid || it.headSpecId)) || '').trim();
      if (!sid || seen.has(sid)) continue;
      seen.add(sid);
      const cached = cacheGet(id, sid);
      if (cached && cached.known) continue;
      const key = makeCacheKey(id, sid);
      const existing = state.inFlightByKey.get(key);
      if (existing) {
        const p = typeof existing.then === 'function' ? existing : existing.promise;
        if (p && typeof p.then === 'function') {
          inFlightPromises.push(p);
          dedupedSids.push(sid);
        }
        continue;
      }
      toFetch.push({ sid, item: it, key });
    }
    if (toFetch.length === 0 && inFlightPromises.length === 0) {
      return { ok: true, fetchedCount: 0 };
    }

    const notifyDeduped = () => {
      if (!onBatch || dedupedSids.length === 0 || state.syncGen !== gen) return;
      const ready = dedupedSids.filter((sid) => {
        const c = cacheGet(id, sid);
        return Boolean(c && c.known);
      });
      if (ready.length > 0) onBatch(ready);
    };

    if (waveFn) {
      let fetchedCount = 0;
      let waveError = null;
      if (toFetch.length > 0) {
        let resolveWave = null;
        const wavePromise = new Promise((resolve) => {
          resolveWave = resolve;
        });
        const deferred = { promise: wavePromise, viaWave: true };
        for (let i = 0; i < toFetch.length; i++) {
          state.inFlightByKey.set(toFetch[i].key, deferred);
        }
        const specs = toFetch.map(({ sid, key }) => ({
          key,
          endpoint: 'add_re_spec_remark.pro',
          params: { estHeadSpecId: sid, pType, estId: id },
          validatePortalHtml: false,
        }));
        try {
          const waveRes = await waveFn(specs, { concurrency: 6, validatePortalHtml: false });
          if (state.syncGen === gen) {
            const resultsByKey = (waveRes && waveRes.resultsByKey) || new Map();
            const updatedSids = [];
            for (let i = 0; i < specs.length; i++) {
              const sp = specs[i];
              const raw = resultsByKey.get(sp.key);
              if (raw == null) continue;
              const parsed = parseRemarkHtml(raw, pType);
              if (!parsed.ok) continue;
              if (state.syncGen !== gen) break;
              cacheSet(id, sp.params.estHeadSpecId, {
                text: parsed.text,
                hasRemark: !parsed.empty,
                known: true,
                editable,
                fetchedAt: Date.now(),
              });
              fetchedCount++;
              updatedSids.push(sp.params.estHeadSpecId);
            }
            if (onBatch && updatedSids.length > 0 && state.syncGen === gen) {
              onBatch(updatedSids);
            }
          }
        } catch (err) {
          waveError = String((err && err.message) || err || 'Wave fetch failed');
        } finally {
          for (let i = 0; i < toFetch.length; i++) {
            const k = toFetch[i].key;
            if (state.inFlightByKey.get(k) === deferred) {
              state.inFlightByKey.delete(k);
            }
          }
          if (resolveWave) resolveWave({ ok: !waveError, fetchedCount });
        }
      }
      if (inFlightPromises.length > 0) {
        await Promise.allSettled(inFlightPromises);
        notifyDeduped();
      }
      if (state.syncGen !== gen) {
        return { ok: false, stale: true, fetchedCount };
      }
      if (waveError) {
        return { ok: false, fetchedCount: 0, error: waveError };
      }
      return { ok: true, fetchedCount };
    }

    if (!postForm) {
      if (inFlightPromises.length > 0) {
        await Promise.allSettled(inFlightPromises);
        notifyDeduped();
        return { ok: true, fetchedCount: 0 };
      }
      return { ok: false, fetchedCount: 0 };
    }
    let fetchedCount = 0;
    for (let i = 0; i < toFetch.length; i++) {
      if (state.syncGen !== gen) {
        return { ok: false, stale: true, fetchedCount };
      }
      const { sid } = toFetch[i];
      const res = await fetchRemark({
        estId: id,
        sid,
        editable,
        postForm,
        db: dbRef,
        sessionRunner: o.sessionRunner,
      });
      if (state.syncGen !== gen) {
        return { ok: false, stale: true, fetchedCount };
      }
      if (res && res.ok) {
        if (!res.fromCache) fetchedCount++;
        if (onBatch) {
          onBatch([sid]);
        }
      }
    }
    if (inFlightPromises.length > 0) {
      await Promise.allSettled(inFlightPromises);
      notifyDeduped();
    }
    if (state.syncGen !== gen) {
      return { ok: false, stale: true, fetchedCount };
    }
    return { ok: true, fetchedCount };
  }

  function syncPortalAddEditButtons(doc, sid, hasRemark) {
    if (!doc || !sid) return;
    const addEl =
      (typeof doc.getElementById === 'function' && doc.getElementById(`add${sid}`)) ||
      (typeof doc.querySelector === 'function' && doc.querySelector(`#add${sid}`));
    const editEl =
      (typeof doc.getElementById === 'function' && doc.getElementById(`edit${sid}`)) ||
      (typeof doc.querySelector === 'function' && doc.querySelector(`#edit${sid}`));
    if (addEl && addEl.classList) {
      if (hasRemark) addEl.classList.add('hide');
      else addEl.classList.remove('hide');
    }
    if (editEl && editEl.classList) {
      if (hasRemark) editEl.classList.remove('hide');
      else editEl.classList.add('hide');
    }
  }

  async function saveRemark(opts) {
    const o = opts || {};
    const estId = String(o.estId || o.estMainId || o.reEstId || '').trim();
    const sid = String(o.sid || o.headSpecId || o.headspecid || '').trim();
    const remarks = String(o.remarks == null ? '' : o.remarks).trim();

    if (!sid) {
      return { ok: false, error: 'Missing specification ID' };
    }
    if (!remarks) {
      return { ok: false, error: 'Remark cannot be empty' };
    }

    const postForm = resolvePostForm(o);
    if (!postForm) {
      return { ok: false, error: 'HTTP client unavailable' };
    }

    const genAtStart = state.syncGen;
    const key = makeCacheKey(estId, sid);
    state.savingKey = key;
    try {
      return await runRemarkWithSession({ ...o, estId, sid }, true, async () => {
        const raw = await postForm(
          'save_re_spec_remarks.pro',
          { estHeadSpecId: sid, remarks },
          true
        );

        if (raw && typeof raw === 'object' && raw.ok === false) {
          return raw;
        }
        const parsed = parseSaveRemarkResponse(raw);
        if (!parsed.ok) return parsed;

        if (state.syncGen === genAtStart && estId) {
          cacheSet(estId, sid, {
            text: remarks,
            hasRemark: true,
            known: true,
            editable: o.editable !== false,
            fetchedAt: Date.now(),
          });
        }
        if (state.activeEditKey === key) {
          state.activeEditKey = '';
          state.activeEditDraft = '';
          state.activeEditError = '';
        }
        if (o.doc) {
          syncPortalAddEditButtons(o.doc, sid, true);
        }
        return { ...parsed, text: remarks };
      });
    } catch (err) {
      return {
        ok: false,
        error: String((err && err.message) || err || 'Save failed'),
      };
    } finally {
      if (state.savingKey === key) state.savingKey = '';
    }
  }

  function isEmbookDoc(doc) {
    if (!doc || typeof doc.querySelector !== 'function') return false;
    if (doc.querySelector('#addmeasurementtabsaveform, #esthead_sepcid')) return true;
    const activeTab = doc.querySelector('#tabs a.nav-link.active, ul#tabs a.active');
    const oc = activeTab ? activeTab.getAttribute('onclick') || '' : '';
    return /callembook/i.test(oc);
  }

  function isReEditorDoc(doc) {
    if (!doc || typeof doc.querySelector !== 'function') return false;
    const table = doc.querySelector('#pt-specifications');
    if (!table) return false;
    return Boolean(table.querySelector('td[onclick^="re_to_be_executed"], .pt-wz'));
  }

  function isComparativeStatementActive(doc) {
    if (!doc || typeof doc.querySelector !== 'function') return false;
    if (isEmbookDoc(doc) || isReEditorDoc(doc)) return false;
    const table = doc.querySelector('#pt-specifications');
    if (!table) return false;
    return Boolean(table.querySelector('[onclick*="addRESpecRemark"]'));
  }

  function resolveHeadInfoFromDoc(doc) {
    const out = { headOrderNo: '1', headId: '', estId: '' };
    if (!doc || typeof doc.querySelector !== 'function') return out;
    const active = doc.querySelector(
      '.pt-left-est .pt-number-scroll a.active, #headOrder .pt-number-scroll a.active, #headOrder .pt-num-sidebar a.active'
    );
    if (!active) return out;
    const numEl = typeof active.querySelector === 'function' ? active.querySelector('.num') : null;
    const txt = cleanSingleLine((numEl && numEl.textContent) || active.textContent);
    if (/^(?:[A-Za-z]?\d+|[A-Za-z]{1,4})$/.test(txt)) {
      out.headOrderNo = txt;
    }
    const oc = active.getAttribute('onclick') || '';
    if (/call_(?:approved_)?deviation_stmnt_head\s*\(/i.test(oc)) {
      const args = parseCallArgs(oc, 'call_(?:approved_)?deviation_stmnt_head');
      if (args.length >= 2) {
        if (/^\d+$/.test(args[0])) out.headId = args[0];
        if (/^\d+$/.test(args[1])) out.estId = args[1];
      } else if (args.length === 1 && /^\d+$/.test(args[0])) {
        out.headId = args[0];
      }
    } else if (/viewApprovedHead(?:Specs)?\s*\(/i.test(oc)) {
      const args = parseCallArgs(oc, 'viewApprovedHead(?:Specs)?');
      if (args.length >= 2) {
        if (out.headOrderNo === '1' && /^(?:[A-Za-z]?\d+|[A-Za-z]{1,4})$/.test(args[0])) {
          out.headOrderNo = args[0];
        }
        if (/^\d+$/.test(args[1])) out.headId = args[1];
      } else if (args.length === 1 && /^\d+$/.test(args[0])) {
        out.headId = args[0];
      }
    } else {
      const args = parseCallArgs(oc, '(?:re_change_heading|change_re_heading)');
      for (let i = 0; i < args.length; i++) {
        if (!out.headId && /^\d+$/.test(args[i]) && args[i].length > 3) out.headId = args[i];
        if (out.headOrderNo === '1' && /^(?:[A-Za-z]?\d+|[A-Za-z]{1,4})$/.test(args[i]) && args[i].length <= 3) {
          out.headOrderNo = args[i];
        }
      }
      if (!out.headId && args.length > 0 && /^\d+$/.test(args[0])) {
        out.headId = args[0];
      }
    }
    return out;
  }

  function resolveEstMainIdFromDoc(doc) {
    if (!doc || typeof doc.querySelectorAll !== 'function') return '';
    const links = Array.from(
      doc.querySelectorAll('#pt-side-menu-full a[onclick*="callre"], #pt-side-menu-full [onclick*="callre("], [onclick*="callre("]')
    );
    for (let i = 0; i < links.length; i++) {
      const oc = links[i].getAttribute('onclick') || '';
      if (!/\bcallre\s*\(/i.test(oc)) continue;
      const args = parseCallArgs(oc, 'callre');
      for (let j = 0; j < args.length; j++) {
        if (/^\d+$/.test(args[j])) return args[j];
      }
    }
    return '';
  }

  function extractComparativeContext(doc) {
    const empty = { estId: '', estMainId: '', editable: false, headOrderNo: '1', headId: '', items: [] };
    if (!doc || typeof doc.querySelector !== 'function') return empty;
    const table = doc.querySelector('#pt-specifications');
    if (!table) return empty;

    const triggers = Array.from(table.querySelectorAll('[onclick*="addRESpecRemark"]'));
    if (triggers.length === 0) return empty;

    const headInfo = resolveHeadInfoFromDoc(doc);
    const estMainId = resolveEstMainIdFromDoc(doc);
    const rows = Array.from(table.querySelectorAll('tr'));
    const rowIndexByTr = new Map();
    for (let r = 0; r < rows.length; r++) rowIndexByTr.set(rows[r], r);
    const bySid = new Map();
    const items = [];
    let triggerEstId = '';
    let anyEditable = false;

    for (let i = 0; i < triggers.length; i++) {
      const trig = triggers[i];
      const parsed = parseAddRemarkOnclick(trig.getAttribute('onclick'));
      if (!parsed || !parsed.sid) continue;
      const { sid, pType, estId } = parsed;
      if (estId && !triggerEstId) triggerEstId = estId;

      const trigTr = typeof trig.closest === 'function' ? trig.closest('tr') : null;
      const trigIdx = trigTr && rowIndexByTr.has(trigTr) ? rowIndexByTr.get(trigTr) : -1;
      const nextRow = trigIdx >= 0 && trigIdx + 1 < rows.length ? rows[trigIdx + 1] : null;
      const isTrigInTop =
        Boolean(trigTr) &&
        (hasClass(trigTr, 'pt-sp-top') ||
          (!trigTr.querySelector('p.sp-content, .sp-content-wrap') &&
            Boolean(nextRow) &&
            (hasClass(nextRow, 'pt-sp-middle') || Boolean(nextRow.querySelector('p.sp-content, .sp-content-wrap')))));

      const trTop = isTrigInTop ? trigTr : trigIdx > 0 ? rows[trigIdx - 1] : null;
      const trMiddle = isTrigInTop ? nextRow : trigTr;

      const addEl =
        (typeof doc.getElementById === 'function' && doc.getElementById(`add${sid}`)) ||
        (trTop && trTop.querySelector(`#add${sid}`)) ||
        (trMiddle && trMiddle.querySelector(`#add${sid}`)) ||
        null;
      const editEl =
        (typeof doc.getElementById === 'function' && doc.getElementById(`edit${sid}`)) ||
        (trTop && trTop.querySelector(`#edit${sid}`)) ||
        (trMiddle && trMiddle.querySelector(`#edit${sid}`)) ||
        null;

      const editable = pType === 'NE' || Boolean(addEl || editEl);
      if (editable) anyEditable = true;

      let hasRemark = null;
      if (editable) {
        if (editEl && !hasClass(editEl, 'hide')) {
          hasRemark = true;
        }
      }

      if (bySid.has(sid)) {
        const prev = bySid.get(sid);
        if (hasRemark !== null) prev.hasRemark = hasRemark;
        if (editable) prev.editable = true;
        continue;
      }

      let slNo = '';
      let specCode = '';
      if (trTop) {
        const topTds = Array.from(trTop.querySelectorAll('td'));
        if (topTds.length >= 2) {
          slNo = cleanSingleLine(topTds[0].textContent);
          specCode = cleanSingleLine(topTds[1].textContent);
        }
      }

      const contentWrap = trMiddle ? trMiddle.querySelector('.sp-content-wrap') : null;
      const pContent = trMiddle ? trMiddle.querySelector('p.sp-content') : null;
      const descTd =
        (contentWrap && typeof contentWrap.closest === 'function' ? contentWrap.closest('td') : null) ||
        (pContent && typeof pContent.closest === 'function' ? pContent.closest('td') : null) ||
        (trMiddle ? trMiddle.querySelector('td') : null) ||
        (typeof trig.closest === 'function' ? trig.closest('td') : null) ||
        trMiddle;
      const desc = cleanSingleLine(
        (pContent && pContent.textContent) ||
          (contentWrap && contentWrap.textContent) ||
          (descTd && descTd.textContent) ||
          ''
      );

      const item = {
        sid,
        headspecid: sid,
        estId: estId || triggerEstId || headInfo.estId || '',
        pType,
        editable,
        hasRemark,
        slNo,
        specCode,
        desc,
        descTd,
        contentWrap,
      };
      bySid.set(sid, item);
      items.push(item);
    }

    const resolvedEstId = triggerEstId || headInfo.estId || '';
    const resolvedHeadId =
      triggerEstId &&
      headInfo.headId &&
      headInfo.estId &&
      headInfo.headId === triggerEstId &&
      headInfo.estId !== triggerEstId
        ? headInfo.estId
        : headInfo.headId;

    return {
      estId: resolvedEstId,
      estMainId,
      editable: anyEditable,
      headOrderNo: headInfo.headOrderNo,
      headId: resolvedHeadId,
      items,
    };
  }

  function createEl(doc, tag, className, text) {
    const el = doc.createElement(tag);
    if (className) el.className = className;
    if (text !== undefined) el.textContent = text;
    return el;
  }

  function findSlotInDoc(doc, estId, sid) {
    if (!doc || typeof doc.querySelector !== 'function') return null;
    const e = String(estId || '').replace(/["\\]/g, '\\$&');
    const s = String(sid || '').replace(/["\\]/g, '\\$&');
    if (!e || !s) return null;
    return doc.querySelector(
      `.p3h-re-remark-slot[data-p3h-remark-est="${e}"][data-p3h-remark-sid="${s}"], .p3h-re-remark-bar[data-p3h-remark-est="${e}"][data-p3h-remark-sid="${s}"]`
    );
  }

  function createPasteBtn(doc) {
    const pasteBtn = createEl(doc, 'button', 'p3h-btn p3h-btn-xs p3h-re-remark-paste-btn', 'Paste');
    pasteBtn.setAttribute('type', 'button');
    pasteBtn.setAttribute('title', 'Paste copied remark');
    pasteBtn.setAttribute('aria-label', 'Paste copied remark');
    return pasteBtn;
  }

  function getCachedOrFallbackEntry(estId, sid, editable, hasRemarkHint) {
    const cached = cacheGet(estId, sid);
    if (cached) return cached;
    return {
      text: '',
      hasRemark: hasRemarkHint === true,
      known: false,
      editable,
      fetchedAt: 0,
    };
  }

  function renderRemarkSlot(doc, slotEl, slotCtx) {
    if (!doc || !slotEl || !slotCtx) return;
    const estId = String(slotCtx.estId || '').trim();
    const sid = String(slotCtx.sid || '').trim();
    const editable = slotCtx.editable !== false;
    const key = makeCacheKey(estId, sid);
    const entry = slotCtx.entry || getCachedOrFallbackEntry(estId, sid, editable, slotCtx.hasRemark);
    const suggestion = slotCtx.suggestion || null;
    const isEditing = state.activeEditKey === key;

    slotEl.setAttribute('data-p3h-remark-est', estId);
    slotEl.setAttribute('data-p3h-remark-sid', sid);
    slotEl.setAttribute('data-p3h-remark-editable', editable ? '1' : '0');

    if (isEditing) {
      if (typeof slotEl.removeAttribute === 'function') {
        slotEl.removeAttribute('data-p3h-slot-sig');
      } else {
        slotEl.setAttribute('data-p3h-slot-sig', '');
      }
      const existingTa = slotEl.querySelector('.p3h-re-remark-textarea');
      if (existingTa) {
        const statusEl = slotEl.querySelector('.p3h-re-remark-status');
        if (statusEl) {
          statusEl.textContent =
            state.savingKey === key ? 'Saving...' : state.activeEditError || '';
        }
        return;
      }
      slotEl.innerHTML = '';
      const label = createEl(doc, 'span', 'p3h-re-remark-label', 'RE Remark:');
      const ta = createEl(doc, 'textarea', 'p3h-re-remark-textarea');
      ta.setAttribute('rows', '2');
      ta.setAttribute('placeholder', 'Enter RE deviation remark...');
      ta.value = state.activeEditDraft;

      const actions = createEl(doc, 'div', 'p3h-re-remark-actions');
      const saveBtn = createEl(doc, 'button', 'p3h-btn p3h-btn-xs p3h-btn-primary p3h-re-remark-save-btn', 'Save');
      saveBtn.setAttribute('type', 'button');
      const cancelBtn = createEl(doc, 'button', 'p3h-btn p3h-btn-xs p3h-re-remark-cancel-btn', 'Cancel');
      cancelBtn.setAttribute('type', 'button');
      const statusSpan = createEl(
        doc,
        'span',
        'p3h-re-remark-status',
        state.savingKey === key ? 'Saving...' : state.activeEditError || ''
      );

      actions.appendChild(saveBtn);
      actions.appendChild(cancelBtn);
      if (state.copiedRemark) {
        actions.appendChild(createPasteBtn(doc));
      }
      actions.appendChild(statusSpan);
      slotEl.appendChild(label);
      slotEl.appendChild(ta);
      slotEl.appendChild(actions);
      return;
    }

    const isLoading = Boolean(
      !(entry && entry.known) && (slotCtx.loading || state.inFlightByKey.has(key))
    );
    const slotSig = [
      estId,
      sid,
      editable ? 1 : 0,
      entry && entry.known ? 1 : 0,
      (entry && entry.text) || '',
      slotCtx.hasRemark ?? '',
      (suggestion && suggestion.sourceLabel) || '',
      (suggestion && suggestion.text) || '',
      state.copiedRemark ? 1 : 0,
      isLoading ? 1 : 0,
    ].join('|');
    if (
      slotEl.getAttribute('data-p3h-slot-sig') === slotSig &&
      (slotEl.firstChild || slotEl.firstElementChild)
    ) {
      return;
    }
    slotEl.setAttribute('data-p3h-slot-sig', slotSig);

    slotEl.innerHTML = '';
    const label = createEl(doc, 'span', 'p3h-re-remark-label', 'RE Remark:');
    slotEl.appendChild(label);

    if (entry && entry.known && entry.text) {
      const textEl = createEl(
        doc,
        'span',
        editable ? 'p3h-re-remark-text p3h-re-remark-text-editable' : 'p3h-re-remark-text',
        entry.text
      );
      if (editable) {
        textEl.setAttribute('title', 'Click to edit remark');
        textEl.setAttribute('tabindex', '0');
        textEl.setAttribute('role', 'button');
      }
      slotEl.appendChild(textEl);
      if (editable) {
        const editBtn = createEl(doc, 'button', 'p3h-btn p3h-btn-xs p3h-re-remark-edit-btn', 'Edit');
        editBtn.setAttribute('type', 'button');
        slotEl.appendChild(editBtn);
      }
      const copyBtn = createEl(doc, 'button', 'p3h-btn p3h-btn-xs p3h-re-remark-copy-btn', 'Copy');
      copyBtn.setAttribute('type', 'button');
      copyBtn.setAttribute('title', 'Copy remark');
      copyBtn.setAttribute('aria-label', 'Copy remark');
      slotEl.appendChild(copyBtn);
      if (editable && state.copiedRemark) {
        slotEl.appendChild(createPasteBtn(doc));
      }
      return;
    }

    if (isLoading) {
      slotEl.appendChild(createEl(doc, 'span', 'p3h-re-remark-status', 'Loading…'));
      return;
    }

    if (editable) {
      if (suggestion && suggestion.text) {
        const sugEl = createEl(
          doc,
          'span',
          'p3h-re-remark-suggestion',
          `From ${suggestion.sourceLabel || 'Prior RE'}: ${suggestion.text}`
        );
        const applyBtn = createEl(doc, 'button', 'p3h-btn p3h-btn-xs p3h-re-remark-apply-btn', 'Apply');
        applyBtn.setAttribute('type', 'button');
        applyBtn.setAttribute('data-p3h-remark-sug', suggestion.text);
        slotEl.appendChild(sugEl);
        slotEl.appendChild(applyBtn);
      }
      const addBtn = createEl(doc, 'button', 'p3h-btn p3h-btn-xs p3h-re-remark-add-btn', '+ Add remark');
      addBtn.setAttribute('type', 'button');
      slotEl.appendChild(addBtn);
      if (state.copiedRemark) {
        slotEl.appendChild(createPasteBtn(doc));
      }
      return;
    }

    if (entry && entry.known) {
      slotEl.appendChild(createEl(doc, 'span', 'p3h-re-remark-empty', 'No remark'));
    } else {
      const viewBtn = createEl(doc, 'button', 'p3h-btn p3h-btn-xs p3h-re-remark-view-btn', 'View');
      viewBtn.setAttribute('type', 'button');
      slotEl.appendChild(viewBtn);
    }
  }

  function copyToClipboardBestEffort(text) {
    try {
      if (
        typeof navigator !== 'undefined' &&
        navigator &&
        navigator.clipboard &&
        typeof navigator.clipboard.writeText === 'function'
      ) {
        const p = navigator.clipboard.writeText(String(text || ''));
        if (p && typeof p.catch === 'function') {
          p.catch(() => {});
        }
      }
    } catch (_e) {}
  }

  function refreshVisibleSlotsInDoc(doc, meta) {
    if (!doc || typeof doc.querySelectorAll !== 'function') return;
    const sugMap = meta && meta.suggestions;
    const slots = Array.from(doc.querySelectorAll('.p3h-re-remark-slot, .p3h-re-remark-bar'));
    for (let i = 0; i < slots.length; i++) {
      const slot = slots[i];
      if (slot.querySelector('.p3h-re-remark-textarea') || slot.querySelector('.p3h-re-remark-loading')) {
        continue;
      }
      const estId = slot.getAttribute('data-p3h-remark-est') || '';
      const sid = slot.getAttribute('data-p3h-remark-sid') || '';
      if (!estId || !sid) continue;
      const key = makeCacheKey(estId, sid);
      if (state.activeEditKey === key) continue;
      const editable = slot.getAttribute('data-p3h-remark-editable') !== '0';
      if (!editable) continue;
      let entry = cacheGet(estId, sid);
      if (!entry) {
        const existingTextEl = slot.querySelector('.p3h-re-remark-text');
        if (existingTextEl) {
          entry = {
            text: String(existingTextEl.textContent || '').trim(),
            hasRemark: true,
            known: true,
            editable: true,
            fetchedAt: 0,
          };
        }
      }
      let suggestion = sugMap ? sugMap.get(sid) || null : null;
      if (!suggestion) {
        const applyBtn = slot.querySelector('.p3h-re-remark-apply-btn');
        if (applyBtn) {
          const sugText = applyBtn.getAttribute('data-p3h-remark-sug') || '';
          if (sugText) suggestion = { text: sugText };
        }
      }
      renderRemarkSlot(doc, slot, {
        estId,
        sid,
        editable,
        entry,
        suggestion,
      });
    }
  }

  function getCopiedRemark() {
    return state.copiedRemark;
  }

  function setCopiedRemark(text) {
    state.copiedRemark = String(text == null ? '' : text).trim();
    if (typeof document !== 'undefined' && document) {
      refreshVisibleSlotsInDoc(document, null);
    }
    return state.copiedRemark;
  }

  function armSuppressBlurSave() {
    state.suppressBlurSave = true;
    const t = setTimeout(() => {
      state.suppressBlurSave = false;
    }, 0);
    if (t && typeof t.unref === 'function') t.unref();
  }

  function closeActiveEditorInDoc(doc, meta) {
    const prevKey = state.activeEditKey;
    if (!prevKey) return;
    state.activeEditKey = '';
    state.activeEditDraft = '';
    state.activeEditError = '';
    const sep = prevKey.indexOf('|');
    if (sep <= 0) return;
    const prevEst = prevKey.slice(0, sep);
    const prevSid = prevKey.slice(sep + 1);
    const prevSlot = findSlotInDoc(doc, prevEst, prevSid);
    if (prevSlot) {
      const editable = prevSlot.getAttribute('data-p3h-remark-editable') !== '0';
      const sugMap = meta && meta.suggestions;
      renderRemarkSlot(doc, prevSlot, {
        estId: prevEst,
        sid: prevSid,
        editable,
        entry: cacheGet(prevEst, prevSid),
        suggestion: sugMap ? sugMap.get(prevSid) || null : null,
      });
    }
  }

  async function openSlotEditor(doc, slotEl, meta) {
    const estId = slotEl.getAttribute('data-p3h-remark-est') || '';
    const sid = slotEl.getAttribute('data-p3h-remark-sid') || '';
    const editable = slotEl.getAttribute('data-p3h-remark-editable') !== '0';
    if (!editable || !estId || !sid) return;

    state.suppressBlurSave = false;
    const key = makeCacheKey(estId, sid);
    if (
      state.activeEditKey === key &&
      slotEl.querySelector('.p3h-re-remark-textarea, .p3h-re-remark-loading')
    ) {
      return;
    }
    if (state.activeEditKey && state.activeEditKey !== key) {
      closeActiveEditorInDoc(doc, meta);
    }
    let cached = cacheGet(estId, sid);
    const postForm = resolvePostForm(meta);
    if ((!cached || !cached.known) && postForm) {
      const genAtStart = state.syncGen;
      state.activeEditKey = key;
      state.activeEditDraft = '';
      state.activeEditError = '';
      slotEl.setAttribute('data-p3h-remark-est', estId);
      slotEl.setAttribute('data-p3h-remark-sid', sid);
      slotEl.setAttribute('data-p3h-remark-editable', '1');
      slotEl.innerHTML = '';
      slotEl.appendChild(createEl(doc, 'span', 'p3h-re-remark-label', 'RE Remark:'));
      const loadingTa = createEl(doc, 'textarea', 'p3h-re-remark-loading');
      loadingTa.setAttribute('rows', '2');
      loadingTa.setAttribute('disabled', 'disabled');
      loadingTa.value = 'Loading…';
      slotEl.appendChild(loadingTa);
      slotEl.appendChild(createEl(doc, 'span', 'p3h-re-remark-status', 'Loading…'));

      await fetchRemark({
        estId,
        sid,
        editable: true,
        postForm,
        db: resolveDb(meta),
        sessionRunner: meta && meta.sessionRunner,
      });
      if (state.syncGen !== genAtStart || state.activeEditKey !== key) return;
      cached = cacheGet(estId, sid);
      slotEl.innerHTML = '';
    }

    state.activeEditKey = key;
    state.activeEditDraft = cached && cached.text ? cached.text : '';
    state.activeEditError = '';

    renderRemarkSlot(doc, slotEl, {
      estId,
      sid,
      editable,
      entry: cached,
    });
    const ta = slotEl.querySelector('.p3h-re-remark-textarea');
    if (ta && typeof ta.focus === 'function') {
      try {
        ta.focus();
      } catch (_e) {}
    }
  }

  function finishSlotSave(doc, slotEl, meta, estId, sid, editable, res) {
    const sugMap = meta && meta.suggestions;
    if (sugMap) {
      sugMap.delete(sid);
      const table = doc && typeof doc.querySelector === 'function' ? doc.querySelector('#pt-specifications') : null;
      if (table) ensureApplyAllBanner(doc, table, (meta && meta.priorLabel) || '', sugMap);
    }
    renderRemarkSlot(doc, slotEl, {
      estId,
      sid,
      editable,
      entry: cacheGet(estId, sid),
    });
    if (meta && typeof meta.onSaved === 'function') {
      meta.onSaved({ estId, sid, text: res.text });
    }
  }

  async function handleSaveFromSlot(doc, slotEl, meta) {
    const estId = slotEl.getAttribute('data-p3h-remark-est') || '';
    const sid = slotEl.getAttribute('data-p3h-remark-sid') || '';
    const editable = slotEl.getAttribute('data-p3h-remark-editable') !== '0';
    const key = makeCacheKey(estId, sid);
    if (!estId || !sid || state.savingKey === key) return { ok: false, skipped: true };

    const ta = slotEl.querySelector('.p3h-re-remark-textarea');
    const draft = ta ? String(ta.value || '') : state.activeEditDraft;
    state.activeEditDraft = draft;

    const res = await saveRemark({
      estId,
      sid,
      remarks: draft,
      editable,
      doc,
      postForm: meta && meta.postForm,
      sessionRunner: meta && meta.sessionRunner,
    });

    if (!res || !res.ok) {
      state.activeEditError = (res && res.error) || 'Failed to save remark';
      renderRemarkSlot(doc, slotEl, { estId, sid, editable });
      return res;
    }

    finishSlotSave(doc, slotEl, meta, estId, sid, editable, res);
    return res;
  }

  function bindContainerEvents(container, meta) {
    if (!container) return;
    containerMeta.set(container, meta || {});
    if (boundContainers.has(container) || typeof container.addEventListener !== 'function') return;
    boundContainers.add(container);

    container.addEventListener('mousedown', (ev) => {
      const target = ev && ev.target;
      if (!target || typeof target.closest !== 'function') return;
      if (target.closest('.p3h-re-remark-cancel-btn, .p3h-re-remark-save-btn, .p3h-re-remark-paste-btn')) {
        armSuppressBlurSave();
      }
    });

    container.addEventListener('click', (ev) => {
      const target = ev && ev.target;
      if (!target || typeof target.closest !== 'function') return;
      const m = containerMeta.get(container) || {};
      const doc = m.doc || (container.ownerDocument) || (typeof document !== 'undefined' ? document : null);

      const applyAllBtn = target.closest('.p3h-re-remark-apply-all-btn');
      if (applyAllBtn) {
        if (m.suggestions && m.suggestions.size > 0) {
          applyAllPriorRemarks(doc, m.suggestions, {
            estId: m.estId,
            postForm: m.postForm,
            db: m.db,
            onSaved: m.onSaved,
            priorLabel: m.priorLabel,
            sessionRunner: m.sessionRunner,
          });
        }
        return;
      }

      const slotEl = target.closest('.p3h-re-remark-slot, .p3h-re-remark-bar');
      if (!slotEl) return;

      const estId = slotEl.getAttribute('data-p3h-remark-est') || '';
      const sid = slotEl.getAttribute('data-p3h-remark-sid') || '';
      const editable = slotEl.getAttribute('data-p3h-remark-editable') !== '0';

      if (target.closest('.p3h-re-remark-add-btn, .p3h-re-remark-edit-btn, .p3h-re-remark-text-editable')) {
        openSlotEditor(doc, slotEl, m);
        return;
      }

      const copyBtn = target.closest('.p3h-re-remark-copy-btn');
      if (copyBtn) {
        const cached = cacheGet(estId, sid);
        const textEl = slotEl.querySelector('.p3h-re-remark-text');
        const text = String((cached && cached.text) || (textEl && textEl.textContent) || '').trim();
        if (!text) return;
        setCopiedRemark(text);
        copyToClipboardBestEffort(text);
        refreshVisibleSlotsInDoc(doc, m);
        const activeCopyBtn = slotEl.querySelector('.p3h-re-remark-copy-btn') || copyBtn;
        if (activeCopyBtn) {
          activeCopyBtn.textContent = '✓';
          const t = setTimeout(() => {
            try {
              if (activeCopyBtn.textContent === '✓') activeCopyBtn.textContent = 'Copy';
            } catch (_e) {}
          }, 1200);
          if (t && typeof t.unref === 'function') t.unref();
        }
        return;
      }

      if (target.closest('.p3h-re-remark-paste-btn')) {
        const copied = state.copiedRemark;
        if (!copied || !editable) return;
        const openTa = slotEl.querySelector('.p3h-re-remark-textarea');
        if (openTa) {
          openTa.value = copied;
          state.activeEditDraft = copied;
          state.suppressBlurSave = false;
          if (typeof openTa.focus === 'function') {
            try {
              openTa.focus();
            } catch (_e) {}
          }
          return;
        }
        const key = makeCacheKey(estId, sid);
        if (state.savingKey === key) return;
        const showPasteError = (errMsg) => {
          closeActiveEditorInDoc(doc, m);
          state.activeEditKey = key;
          state.activeEditDraft = copied;
          state.activeEditError = errMsg || 'Failed to save remark';
          renderRemarkSlot(doc, slotEl, { estId, sid, editable: true });
        };
        saveRemark({
          estId,
          sid,
          remarks: copied,
          editable: true,
          doc,
          postForm: m.postForm,
          sessionRunner: m.sessionRunner,
        })
          .then((res) => {
            if (res && res.ok) {
              finishSlotSave(doc, slotEl, m, estId, sid, true, res);
            } else {
              showPasteError(res && res.error);
            }
          })
          .catch((err) => {
            showPasteError(String((err && err.message) || err || 'Failed to save remark'));
          });
        return;
      }

      if (target.closest('.p3h-re-remark-view-btn')) {
        fetchRemark({
          estId,
          sid,
          editable: false,
          postForm: m.postForm,
          db: m.db,
          sessionRunner: m.sessionRunner,
        }).then(() => {
          renderRemarkSlot(doc, slotEl, {
            estId,
            sid,
            editable: false,
            entry: cacheGet(estId, sid),
          });
        });
        return;
      }

      if (target.closest('.p3h-re-remark-cancel-btn')) {
        armSuppressBlurSave();
        closeActiveEditorInDoc(doc, m);
        return;
      }

      if (target.closest('.p3h-re-remark-save-btn')) {
        armSuppressBlurSave();
        handleSaveFromSlot(doc, slotEl, m);
        return;
      }

      const applyBtn = target.closest('.p3h-re-remark-apply-btn');
      if (applyBtn) {
        const sugText = applyBtn.getAttribute('data-p3h-remark-sug') || '';
        if (!sugText.trim()) return;
        saveRemark({
          estId,
          sid,
          remarks: sugText,
          editable: true,
          doc,
          postForm: m.postForm,
          sessionRunner: m.sessionRunner,
        }).then((res) => {
          if (res && res.ok) {
            finishSlotSave(doc, slotEl, m, estId, sid, true, res);
          }
        });
      }
    });

    container.addEventListener('keydown', (ev) => {
      const target = ev && ev.target;
      if (!target) return;
      const m = containerMeta.get(container) || {};
      const doc = m.doc || (container.ownerDocument) || (typeof document !== 'undefined' ? document : null);
      const slotEl = typeof target.closest === 'function' ? target.closest('.p3h-re-remark-slot, .p3h-re-remark-bar') : null;
      if (!slotEl) return;

      if (!hasClass(target, 'p3h-re-remark-textarea')) {
        if (
          typeof target.closest === 'function' &&
          target.closest('.p3h-re-remark-text-editable') &&
          (ev.key === 'Enter' || ev.key === ' ')
        ) {
          if (typeof ev.preventDefault === 'function') ev.preventDefault();
          openSlotEditor(doc, slotEl, m);
        }
        return;
      }

      if (ev.key === 'Enter' && !ev.shiftKey) {
        if (typeof ev.preventDefault === 'function') ev.preventDefault();
        armSuppressBlurSave();
        handleSaveFromSlot(doc, slotEl, m);
      } else if (ev.key === 'Escape') {
        if (typeof ev.preventDefault === 'function') ev.preventDefault();
        armSuppressBlurSave();
        closeActiveEditorInDoc(doc, m);
      }
    });

    container.addEventListener('focusout', (ev) => {
      const target = ev && ev.target;
      if (!target || !hasClass(target, 'p3h-re-remark-textarea')) return;
      const related = ev && ev.relatedTarget;
      if (
        state.suppressBlurSave ||
        (related &&
          typeof related.closest === 'function' &&
          related.closest('.p3h-re-remark-cancel-btn, .p3h-re-remark-save-btn, .p3h-re-remark-paste-btn'))
      ) {
        return;
      }
      const m = containerMeta.get(container) || {};
      const doc = m.doc || (container.ownerDocument) || (typeof document !== 'undefined' ? document : null);
      const slotEl = typeof target.closest === 'function' ? target.closest('.p3h-re-remark-slot, .p3h-re-remark-bar') : null;
      if (!slotEl) return;

      const estId = slotEl.getAttribute('data-p3h-remark-est') || '';
      const sid = slotEl.getAttribute('data-p3h-remark-sid') || '';
      const key = makeCacheKey(estId, sid);
      if (!estId || !sid || state.activeEditKey !== key || state.savingKey === key) return;

      const trimmed = String(target.value || '').trim();
      const cached = cacheGet(estId, sid);
      const originalText = String((cached && cached.text) || '').trim();
      if (!trimmed || trimmed === originalText) {
        closeActiveEditorInDoc(doc, m);
        return;
      }
      handleSaveFromSlot(doc, slotEl, m);
    });
  }

  function ensureApplyAllBanner(doc, table, priorLabel, suggestions) {
    if (!doc || !table) return;
    const parent = table.parentElement || doc.body;
    if (!parent) return;
    let banner = parent.querySelector('.p3h-re-remark-cf-banner');
    if (!suggestions || suggestions.size === 0) {
      if (banner) banner.remove();
      return;
    }
    if (!banner) {
      banner = createEl(doc, 'div', 'p3h-re-remark-cf-banner');
      parent.insertBefore(banner, table);
    }
    const sig = `${suggestions.size}|${priorLabel || 'Prior RE'}`;
    if (
      banner.getAttribute('data-p3h-sig') === sig &&
      (banner.firstChild || banner.firstElementChild)
    ) {
      return;
    }
    banner.setAttribute('data-p3h-sig', sig);
    banner.innerHTML = '';
    const info = createEl(
      doc,
      'span',
      'p3h-re-remark-cf-info',
      `${suggestions.size} carry-forward remark(s) available from ${priorLabel || 'Prior RE'}`
    );
    const btn = createEl(
      doc,
      'button',
      'p3h-btn p3h-btn-xs p3h-re-remark-apply-all-btn',
      `Apply all ${priorLabel || 'Prior RE'} remarks`
    );
    btn.setAttribute('type', 'button');
    banner.appendChild(info);
    banner.appendChild(btn);
  }

  async function syncComparative(doc, opts) {
    const o = opts || {};
    if (!isComparativeStatementActive(doc)) return { active: false, items: [] };
    const ctx = extractComparativeContext(doc);
    if (!ctx.estId || ctx.items.length === 0) return { active: true, estId: ctx.estId, items: [] };

    resetIfWorkChanged(ctx.estId);
    const table = doc.querySelector('#pt-specifications');
    const postForm = resolvePostForm(o);
    const dbRef = resolveDb(o);
    const priorKey = `${ctx.estId}|${ctx.headOrderNo || '1'}`;
    const cachedPrior = state.priorByKey.get(priorKey) || null;
    const suggestions =
      o.priorSuggestions instanceof Map
        ? o.priorSuggestions
        : cachedPrior && cachedPrior.suggestions instanceof Map
        ? cachedPrior.suggestions
        : null;
    const priorLabel = o.priorLabel || (cachedPrior && cachedPrior.priorLabel) || '';

    const meta = {
      doc,
      estId: ctx.estId,
      postForm,
      db: dbRef,
      suggestions,
      priorLabel,
      onSaved: o.onSaved,
      sessionRunner: o.sessionRunner,
    };
    bindContainerEvents(table.parentElement || table, meta);

    const genAtStart = state.syncGen;
    const hasTransport = Boolean(postForm || resolvePostBatchWave(o));
    const renderComparativeSlots = (isInitialMount) => {
      for (let i = 0; i < ctx.items.length; i++) {
        const it = ctx.items[i];
        const host = it.descTd;
        if (!host) continue;
        let slot = host.querySelector('.p3h-re-remark-slot');
        if (!slot) {
          slot = createEl(doc, 'div', 'p3h-re-remark-slot');
          const wrap = it.contentWrap || host.querySelector('.sp-content-wrap');
          const refNode =
            wrap && wrap.parentElement === host
              ? wrap.nextSibling !== undefined
                ? wrap.nextSibling
                : wrap.nextElementSibling
              : null;
          if (wrap && wrap.parentElement === host && refNode) {
            host.insertBefore(slot, refNode);
          } else {
            host.appendChild(slot);
          }
        }
        if (
          slot.querySelector('.p3h-re-remark-textarea') ||
          state.activeEditKey === makeCacheKey(ctx.estId, it.sid)
        ) {
          continue;
        }
        const entry = cacheGet(ctx.estId, it.sid);
        if (suggestions && entry && entry.known && entry.text) {
          suggestions.delete(it.sid);
        }
        renderRemarkSlot(doc, slot, {
          estId: ctx.estId,
          sid: it.sid,
          editable: it.editable,
          hasRemark: it.hasRemark,
          entry,
          loading: Boolean(isInitialMount && hasTransport && !(entry && entry.known)),
          suggestion: suggestions ? suggestions.get(it.sid) || null : null,
        });
      }
    };

    // Progressive mount: mount all slots immediately BEFORE network fetches
    renderComparativeSlots(true);

    if (!ctx.editable) {
      await hydrateApprovedFromDb(ctx.estId, { db: dbRef });
      if (state.syncGen === genAtStart) renderComparativeSlots(true);
    }

    const fetchPromise = fetchHeadingRemarksBatch(ctx.estId, ctx.items, {
      editable: ctx.editable,
      postForm: o.postForm,
      postBatchWave: o.postBatchWave,
      db: dbRef,
      gen: genAtStart,
      sessionRunner: o.sessionRunner,
      onBatch: () => {
        if (state.syncGen === genAtStart) {
          renderComparativeSlots(false);
        }
      },
    })
      .then(async (batchRes) => {
        if (state.syncGen !== genAtStart) return batchRes;
        if (!ctx.editable && batchRes && batchRes.fetchedCount > 0) {
          await persistApprovedToDb(
            ctx.estId,
            ctx.items.map((it) => it.sid),
            { db: dbRef }
          );
        }
        return batchRes;
      })
      .finally(() => {
        if (state.syncGen === genAtStart) {
          renderComparativeSlots(false);
        }
      });

    await fetchPromise;

    if (suggestions) {
      ensureApplyAllBanner(doc, table, priorLabel, suggestions);
    }

    let carryForwardPromise = null;
    const headingEl = doc.querySelector('#pt-heading');
    const headingText = cleanSingleLine(headingEl ? headingEl.textContent : '');
    const reNumMatch = headingText.match(/\/\s*RE\s*[-#:]?\s*(\d+)\b/i) || headingText.match(/\bRE\s*[-#:]?\s*(\d+)\b/i);
    const parsedReNumber =
      o.reNumber != null
        ? Number(o.reNumber)
        : o.reInfo && o.reInfo.reNumber != null
        ? Number(o.reInfo.reNumber)
        : reNumMatch && reNumMatch[1]
        ? parseInt(reNumMatch[1], 10)
        : 0;
    const isRe1 = parsedReNumber === 1 && !o.forcePriorCheck;
    const isMultiReHeading = parsedReNumber >= 2;
    const hasPriorInReInfo = Boolean(
      o.reInfo &&
        ((o.reInfo.latestApprovedRe && o.reInfo.latestApprovedRe.reEstId) ||
          (Array.isArray(o.reInfo.approvedList) && o.reInfo.approvedList.length > 0))
    );
    const lookupEstMainId = String(
      o.estMainId || ctx.estMainId || (isMultiReHeading ? ctx.estId : '') || ''
    ).trim();
    const hasEmptyEditableItem = ctx.items.some((it) => {
      if (!it || !it.editable) return false;
      const entry = cacheGet(ctx.estId, it.sid);
      if (entry && entry.known && entry.text) return false;
      return it.hasRemark !== true;
    });

    if (
      ctx.editable &&
      !isRe1 &&
      !(o.priorSuggestions instanceof Map) &&
      o.autoCarryForward !== false &&
      postForm &&
      lookupEstMainId &&
      hasEmptyEditableItem &&
      (isMultiReHeading || Boolean(o.forcePriorCheck) || hasPriorInReInfo || (parsedReNumber === 0 && Boolean(ctx.estMainId || o.estMainId))) &&
      !state.priorByKey.has(priorKey) &&
      !state.priorInFlightKeys.has(priorKey)
    ) {
      state.priorInFlightKeys.add(priorKey);
      const genAtStart = state.syncGen;
      const restoreSession =
        typeof o.restoreCurrentSession === 'function'
          ? o.restoreCurrentSession
          : async () => {
              if (!ctx.estId) return;
              await enqueueSequential(() =>
                postForm(
                  're_deviation_statement.pro',
                  { estid: ctx.estId, estHeadId: ctx.headId || '' },
                  true
                )
              );
            };

      carryForwardPromise = Promise.resolve()
        .then(() =>
          loadPriorReRemarksForContext({
            estMainId: lookupEstMainId,
            currentEstId: ctx.estId,
            currentHeadOrder: ctx.headOrderNo || '1',
            currentHeadId: ctx.headId || '',
            currentItems: ctx.items,
            postForm,
            db: dbRef,
            reInfo: o.reInfo,
            restoreCurrentSession: restoreSession,
          })
        )
        .then((cfRes) => {
          if (state.syncGen !== genAtStart) return cfRes;
          if (!cfRes || !cfRes.ok || !(cfRes.suggestions instanceof Map) || cfRes.suggestions.size === 0) {
            return cfRes;
          }
          meta.suggestions = cfRes.suggestions;
          meta.priorLabel = cfRes.priorLabel;
          for (let i = 0; i < ctx.items.length; i++) {
            const it = ctx.items[i];
            const sug = cfRes.suggestions.get(it.sid);
            if (!sug) continue;
            const entry = cacheGet(ctx.estId, it.sid);
            if (entry && entry.known && entry.text) {
              cfRes.suggestions.delete(it.sid);
              continue;
            }
            const slot = findSlotInDoc(doc, ctx.estId, it.sid);
            if (slot && state.activeEditKey !== makeCacheKey(ctx.estId, it.sid)) {
              renderRemarkSlot(doc, slot, {
                estId: ctx.estId,
                sid: it.sid,
                editable: it.editable,
                hasRemark: it.hasRemark,
                entry,
                suggestion: sug,
              });
            }
          }
          ensureApplyAllBanner(doc, table, cfRes.priorLabel, cfRes.suggestions);
          return cfRes;
        })
        .catch(() => null)
        .finally(() => {
          state.priorInFlightKeys.delete(priorKey);
        });
    }

    return {
      active: true,
      estId: ctx.estId,
      editable: ctx.editable,
      items: ctx.items,
      remarkWavePromise: fetchPromise,
      fetchPromise,
      carryForwardPromise,
    };
  }

  function extractReEditorItems(doc) {
    if (!doc || typeof doc.querySelector !== 'function') return [];
    const table = doc.querySelector('#pt-specifications');
    if (!table) return [];
    const cells = Array.from(table.querySelectorAll('td[onclick^="re_to_be_executed"]'));
    const allTrs = Array.from(table.querySelectorAll('tr'));
    const trIndexByEl = new Map();
    for (let r = 0; r < allTrs.length; r++) trIndexByEl.set(allTrs[r], r);
    const items = [];
    const seen = new Set();

    for (let i = 0; i < cells.length; i++) {
      const cell = cells[i];
      const m = String(cell.getAttribute('onclick') || '').match(/re_to_be_executed\(\s*['"]?(\d+)['"]?/);
      const sid = m && m[1] ? m[1] : '';
      if (!sid || seen.has(sid)) continue;
      seen.add(sid);

      const trTop = typeof cell.closest === 'function' ? cell.closest('tr') : null;
      const topIdx = trTop && trIndexByEl.has(trTop) ? trIndexByEl.get(trTop) : -1;
      let trMiddle = null;
      if (topIdx >= 0) {
        for (let r = topIdx; r < Math.min(allTrs.length, topIdx + 4); r++) {
          const cand = allTrs[r];
          if (r > topIdx && String(cand.id || '').startsWith('td-')) break;
          if (hasClass(cand, 'pt-sp-middle') || cand.querySelector('p.sp-content, .pt-wz')) {
            trMiddle = cand;
            break;
          }
        }
      }
      if (!trMiddle) continue;
      items.push({ sid, trTop, trMiddle });
    }
    return items;
  }

  async function syncReEditor(doc, opts) {
    const o = opts || {};
    if (!doc || typeof doc.querySelector !== 'function') return { active: false, items: [] };
    const table = doc.querySelector('#pt-specifications');
    if (!table) return { active: false, items: [] };

    const estId = String(
      o.reEstId ||
        (o.ctx && o.ctx.reEstId) ||
        o.estId ||
        (o.ctx && o.ctx.estId) ||
        o.estMainId ||
        ''
    ).trim();
    if (!estId) return { active: false, items: [] };

    resetIfWorkChanged(estId);
    const items = extractReEditorItems(doc);
    if (items.length === 0) return { active: false, estId, items: [] };

    const devBySpecId =
      (o.devBySpecId instanceof Map && o.devBySpecId) ||
      (o.bundle && o.bundle.devBySpecId instanceof Map && o.bundle.devBySpecId) ||
      null;
    const postForm = resolvePostForm(o);
    const dbRef = resolveDb(o);
    const suggestions = o.priorSuggestions instanceof Map ? o.priorSuggestions : null;
    const editable = o.editable !== false;

    bindContainerEvents(table, {
      doc,
      estId,
      postForm,
      db: dbRef,
      suggestions,
      onSaved: o.onSaved,
      sessionRunner: o.sessionRunner,
    });

    const genAtStart = state.syncGen;
    const toFetch = [];
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      const cached = cacheGet(estId, it.sid);
      if (!cached || !cached.known) toFetch.push(it);
    }
    const toFetchSet = new Set(toFetch.map((x) => x.sid));
    const hasTransport = Boolean(postForm || resolvePostBatchWave(o));

    const renderEditorSlots = (isInitialMount) => {
      for (let i = 0; i < items.length; i++) {
        const it = items[i];
        const devInfo = devBySpecId ? devBySpecId.get(it.sid) : null;
        const hasRemark = devInfo && devInfo.hasRemark !== undefined ? devInfo.hasRemark : null;

        let wz = it.trMiddle.querySelector('.pt-wz');
        if (!wz) {
          const descTd = Array.from(it.trMiddle.querySelectorAll('td')).find((td) =>
            Boolean(td.querySelector('p.sp-content, .sp-content-wrap'))
          );
          if (!descTd) continue;
          wz = createEl(doc, 'div', 'pt-wz');
          descTd.appendChild(wz);
        }

        // Mount .p3h-re-remark-slot directly inside .pt-wz as a sibling of .p3h-re-item-helper
        let slot = null;
        const directKids = wz.children ? Array.from(wz.children) : [];
        for (let k = 0; k < directKids.length; k++) {
          if (hasClass(directKids[k], 'p3h-re-remark-slot')) {
            slot = directKids[k];
            break;
          }
        }
        if (!slot) {
          slot = createEl(doc, 'div', 'p3h-re-remark-slot');
          wz.appendChild(slot);
        }
        if (
          slot.querySelector('.p3h-re-remark-textarea') ||
          state.activeEditKey === makeCacheKey(estId, it.sid)
        ) {
          continue;
        }

        renderRemarkSlot(doc, slot, {
          estId,
          sid: it.sid,
          editable,
          hasRemark,
          entry: cacheGet(estId, it.sid),
          loading: Boolean(isInitialMount && hasTransport && toFetchSet.has(it.sid)),
          suggestion: suggestions ? suggestions.get(it.sid) || null : null,
        });
      }
    };

    // Progressive mount before network fetches
    renderEditorSlots(true);

    if (toFetch.length > 0 && hasTransport) {
      try {
        await fetchHeadingRemarksBatch(estId, toFetch, {
          editable,
          postForm: o.postForm,
          postBatchWave: o.postBatchWave,
          db: dbRef,
          gen: genAtStart,
          sessionRunner: o.sessionRunner,
          onBatch: () => {
            if (state.syncGen === genAtStart) {
              renderEditorSlots(false);
            }
          },
        });
      } finally {
        if (state.syncGen === genAtStart) {
          renderEditorSlots(false);
        }
      }
    }

    return { active: true, estId, items };
  }

  function syncRePage(doc, bundle, ctx, opts) {
    const merged = Object.assign({}, opts || {}, {
      bundle,
      ctx,
      devBySpecId: (bundle && bundle.devBySpecId) || (opts && opts.devBySpecId),
      reEstId:
        (opts && opts.reEstId) ||
        (ctx && ctx.reEstId) ||
        (opts && opts.estId) ||
        (ctx && ctx.estId) ||
        (opts && opts.estMainId) ||
        (ctx && ctx.estMainId) ||
        '',
      estMainId: (opts && opts.estMainId) || (ctx && ctx.estMainId) || '',
    });
    return syncReEditor(doc, merged);
  }

  function remarkCellHtml(estId, sid, opts) {
    const o = opts || {};
    const editable = o.editable !== false;
    const cached = estId && sid ? cacheGet(estId, sid) : null;
    const hasRemark = cached && cached.known ? Boolean(cached.text) : o.hasRemark === true;
    const text = cached && cached.known && cached.text ? cached.text : String(o.text || '').trim();
    const attrs = `data-p3h-remark-est="${escapeHtml(estId)}" data-p3h-remark-sid="${escapeHtml(sid)}"`;
    const pasteBtnHtml =
      editable && state.copiedRemark
        ? ' <button type="button" class="p3h-btn p3h-btn-xs p3h-re-remark-paste-btn" title="Paste copied remark" aria-label="Paste copied remark">Paste</button>'
        : '';

    if (text) {
      const preview = text.length > 60 ? `${text.slice(0, 57)}...` : text;
      const btnLabel = editable ? 'Edit' : 'View';
      const copyBtnHtml =
        ' <button type="button" class="p3h-btn p3h-btn-xs p3h-re-remark-copy-btn" title="Copy remark" aria-label="Copy remark">Copy</button>';
      return `<div class="p3h-re-remark-cell" ${attrs}><span class="p3h-re-remark-cell-text">${escapeHtml(
        preview
      )}</span> <button type="button" class="p3h-btn p3h-btn-xs p3h-re-remark-cell-btn">${btnLabel}</button>${copyBtnHtml}${pasteBtnHtml}</div>`;
    }
    if (editable) {
      return `<div class="p3h-re-remark-cell" ${attrs}><button type="button" class="p3h-btn p3h-btn-xs p3h-re-remark-cell-btn">${
        hasRemark ? 'Edit' : '+ Remark'
      }</button>${pasteBtnHtml}</div>`;
    }
    return `<div class="p3h-re-remark-cell" ${attrs}><span class="p3h-re-remark-empty">—</span></div>`;
  }

  function removeEmbookStrip(doc) {
    if (!doc || typeof doc.querySelector !== 'function') return;
    const bar = doc.querySelector('.p3h-re-remark-bar');
    if (bar) bar.remove();
  }

  function renderEmbookStrip(bar, ctx, reInfo, remarkData, opts) {
    if (!bar) return null;
    const o = opts || {};
    const doc = o.doc || bar.ownerDocument || (typeof document !== 'undefined' ? document : null);
    if (!doc) return null;
    const estId = String(
      o.estId ||
        (reInfo && (reInfo.reEstId || (reInfo.latestApprovedRe && reInfo.latestApprovedRe.reEstId) || reInfo.estId)) ||
        o.reEstId ||
        o.estMainId ||
        (reInfo && reInfo.estMainId) ||
        ''
    ).trim();
    const sid = String(
      (ctx && (ctx.headspecid || ctx.headSpecId)) || o.headSpecId || o.sid || ''
    ).trim();
    if (!estId || !sid) return null;

    const editable = o.editable !== false;
    const postForm = resolvePostForm(o);
    const dbRef = resolveDb(o);

    if (remarkData && remarkData.ok) {
      cacheSet(estId, sid, {
        text: String(remarkData.text || '').trim(),
        hasRemark: Boolean(String(remarkData.text || '').trim()),
        known: true,
        editable,
        fetchedAt: Date.now(),
      });
    }

    bindContainerEvents(bar, {
      doc,
      estId,
      postForm,
      db: dbRef,
      onSaved: o.onSaved,
      sessionRunner: o.sessionRunner,
    });

    const cached = cacheGet(estId, sid);
    renderRemarkSlot(doc, bar, {
      estId,
      sid,
      editable,
      entry: cached,
    });

    if (o.autoFetch !== false && (!cached || !cached.known) && postForm) {
      const genAtStart = state.syncGen;
      fetchRemark({
        estId,
        sid,
        editable,
        postForm,
        db: dbRef,
        sessionRunner: o.sessionRunner,
      }).then((res) => {
        if (state.syncGen !== genAtStart) return;
        if (!res || !res.ok) return;
        if (state.activeEditKey === makeCacheKey(estId, sid)) return;
        if (bar.getAttribute('data-p3h-remark-est') !== estId || bar.getAttribute('data-p3h-remark-sid') !== sid) {
          return;
        }
        renderRemarkSlot(doc, bar, {
          estId,
          sid,
          editable,
          entry: cacheGet(estId, sid),
        });
      });
    }

    return bar;
  }

  function matchPriorRemarks(currentItems, priorItems, priorLabel) {
    const out = new Map();
    const curList = Array.isArray(currentItems) ? currentItems : [];
    const priorList = Array.isArray(priorItems) ? priorItems : [];
    if (curList.length === 0 || priorList.length === 0) return out;

    const byCodeAndDesc = new Map();
    const bySlNo = new Map();
    for (let i = 0; i < priorList.length; i++) {
      const p = priorList[i];
      if (!p) continue;
      const remark = String(p.remark != null ? p.remark : p.text || '').trim();
      if (!remark) continue;

      const code = cleanSingleLine(p.specCode);
      const normDesc = normalizeDesc(p.desc);
      if (code && normDesc) {
        const key = `${code}|${normDesc}`;
        if (!byCodeAndDesc.has(key)) byCodeAndDesc.set(key, { remark, item: p });
      }
      const sl = cleanSingleLine(p.slNo);
      if (sl && !bySlNo.has(sl)) {
        bySlNo.set(sl, { remark, item: p });
      }
    }

    const label = String(priorLabel || 'Prior RE').trim() || 'Prior RE';
    for (let i = 0; i < curList.length; i++) {
      const cur = curList[i];
      if (!cur) continue;
      const sid = String(cur.headspecid || cur.sid || '').trim();
      if (!sid) continue;
      if (cur.hasRemark === true || String(cur.remark || '').trim()) continue;

      const code = cleanSingleLine(cur.specCode);
      const normDesc = normalizeDesc(cur.desc);
      const sl = cleanSingleLine(cur.slNo);

      let matched = null;
      if (code && normDesc) {
        matched = byCodeAndDesc.get(`${code}|${normDesc}`) || null;
      }
      if (!matched && sl) {
        matched = bySlNo.get(sl) || null;
      }
      if (matched) {
        out.set(sid, {
          text: matched.remark,
          sourceLabel: label,
          priorItem: matched.item,
        });
      }
    }

    return out;
  }

  function parseShowReListApproved(html, currentEstId) {
    const raw = String(html == null ? '' : html).trim();
    const doc = raw ? parseHtmlDoc(raw) : null;
    if (!doc) return [];
    const trs = Array.from(doc.querySelectorAll('tr'));
    const approved = [];
    const seen = new Set();

    for (let i = 0; i < trs.length; i++) {
      const tr = trs[i];
      const rowText = cleanSingleLine(tr.textContent);
      const tds = Array.from(tr.querySelectorAll('td'));
      const statusText =
        tds.length >= 2
          ? cleanSingleLine(tds.slice(1).map((td) => td.textContent).join(' '))
          : rowText;

      const trig = tr.querySelector('[onclick]');
      if (!trig) continue;
      const oc = trig.getAttribute('onclick') || '';
      const idMatches = oc.match(/\d+/g);
      const reEstId = idMatches && idMatches.length ? idMatches[idMatches.length - 1] : '';
      if (!reEstId || reEstId === String(currentEstId || '').trim() || seen.has(reEstId)) continue;

      const isViewCall = /call_revised_?Estimation_view/i.test(oc);
      const isApprovedStatus =
        /\bApproved\b/i.test(statusText) &&
        !/\b(?:Tentatively|Not|Partially|Conditionally|Pending|Waiting|For)\s+Approved\b|\b(?:Unapproved|Disapproved)\b/i.test(
          statusText
        );
      if (!isViewCall && !isApprovedStatus) continue;

      seen.add(reEstId);
      const numMatch = rowText.match(/\bRE\s*[-#:]?\s*(\d+)\b/i);
      const reNumber = numMatch ? parseInt(numMatch[1], 10) : null;
      const reLabel = cleanSingleLine((tds[0] && tds[0].textContent) || (numMatch ? `RE${numMatch[1]}` : 'RE'));
      approved.push({ reEstId, reNumber, reLabel, orderIndex: i });
    }

    approved.sort((a, b) => {
      const na = a.reNumber !== null ? a.reNumber : -Infinity;
      const nb = b.reNumber !== null ? b.reNumber : -Infinity;
      if (na !== nb) return nb - na;
      return b.orderIndex - a.orderIndex;
    });
    return approved;
  }

  function parseDeviationItemsFallback(html) {
    const rb = getReBatch();
    if (rb && typeof rb.parseReDeviationStatementHtml === 'function') {
      return rb.parseReDeviationStatementHtml(html);
    }
    const raw = String(html == null ? '' : html).trim();
    const doc = raw ? parseHtmlDoc(raw) : null;
    if (!doc) {
      return { ok: false, items: [] };
    }
    const table = doc.querySelector('table#pt-specifications') || doc.querySelector('table');
    if (!table) return { ok: false, items: [] };

    const trs = Array.from(table.querySelectorAll('tr')).filter(
      (tr) => !(typeof tr.closest === 'function' && tr.closest('thead')) && tr.querySelectorAll('th').length === 0
    );
    const items = [];
    for (let i = 0; i < trs.length; i++) {
      const trTop = trs[i];
      const topTds = Array.from(trTop.querySelectorAll('td'));
      if (topTds.length < 3) continue;
      const slNo = cleanSingleLine(topTds[0].textContent);
      const specCode = cleanSingleLine(topTds[1].textContent);
      const trMiddle = trs[i + 1] || null;
      const pContent = trMiddle ? trMiddle.querySelector('p.sp-content') : null;
      const trig =
        trTop.querySelector('[onclick*="addRESpecRemark"]') ||
        (trMiddle ? trMiddle.querySelector('[onclick*="addRESpecRemark"]') : null);
      const parsedOc = trig ? parseAddRemarkOnclick(trig.getAttribute('onclick')) : null;
      const headspecid = parsedOc ? parsedOc.sid : '';
      if (!headspecid && !pContent) continue;
      const desc = cleanSingleLine((pContent && pContent.textContent) || (trMiddle && trMiddle.textContent) || '');
      items.push({ slNo, specCode, desc, headspecid });
      if (trMiddle) i += 1;
    }
    return { ok: true, items };
  }

  function resolveApprovedHeadIdByOrder(html, targetOrder, knownEstId) {
    const raw = String(html == null ? '' : html).trim();
    const doc = raw ? parseHtmlDoc(raw) : null;
    if (!doc) return { activeMatches: true, headId: '' };
    const links = Array.from(
      doc.querySelectorAll(
        '.pt-left-est .pt-number-scroll a, #headOrder a, .pt-num-sidebar a, [onclick*="viewApprovedHead"], [onclick*="call_approved_deviation_stmnt_head"], [onclick*="call_deviation_stmnt_head"]'
      )
    );
    const want = String(targetOrder || '1').trim();
    const estStr = String(knownEstId || '').trim();
    let activeOrder = '';
    let matchedHeadId = '';

    for (let i = 0; i < links.length; i++) {
      const a = links[i];
      const numEl = typeof a.querySelector === 'function' ? a.querySelector('.num') : null;
      const txt = cleanSingleLine((numEl && numEl.textContent) || a.textContent);
      const oc = a.getAttribute('onclick') || '';
      let order = txt;
      let headId = '';
      if (/call_(?:approved_)?deviation_stmnt_head\s*\(/i.test(oc)) {
        const args = parseCallArgs(oc, 'call_(?:approved_)?deviation_stmnt_head');
        if (args.length >= 2) {
          headId = estStr && args[0] === estStr && args[1] !== estStr ? args[1] : args[0] || '';
        } else {
          headId = args[0] || '';
        }
      } else {
        const args = parseCallArgs(oc, 'viewApprovedHead(?:Specs)?');
        order = args.length >= 2 ? args[0] : txt;
        headId = args.length >= 2 ? args[1] : args[0] || '';
      }
      if (hasClass(a, 'active')) activeOrder = order || txt;
      if ((order === want || txt === want) && headId) matchedHeadId = headId;
    }

    return {
      activeMatches: !activeOrder || activeOrder === want,
      headId: matchedHeadId,
    };
  }

  async function loadPriorReRemarksForContext(opts) {
    const o = opts || {};
    const estMainId = String(o.estMainId || o.estId || '').trim();
    const currentEstId = String(o.currentEstId || o.estId || estMainId).trim();
    const headOrder = String(o.currentHeadOrder || '1').trim() || '1';
    const currentItems = Array.isArray(o.currentItems) ? o.currentItems : [];
    const postForm = resolvePostForm(o);
    const dbRef = resolveDb(o);
    const emptyRes = { ok: false, priorEstId: '', priorLabel: '', suggestions: new Map() };

    if (!estMainId || !postForm) return emptyRes;

    let priorRe = null;
    if (
      o.reInfo &&
      o.reInfo.latestApprovedRe &&
      o.reInfo.latestApprovedRe.reEstId &&
      o.reInfo.latestApprovedRe.reEstId !== currentEstId
    ) {
      priorRe = o.reInfo.latestApprovedRe;
    } else if (o.reInfo && Array.isArray(o.reInfo.approvedList) && o.reInfo.approvedList.length > 0) {
      priorRe = o.reInfo.approvedList.find((x) => x && x.reEstId !== currentEstId) || null;
    }

    if (!priorRe) {
      try {
        const listHtml = await enqueueSequential(() =>
          postForm('showReList.pro', { estMainId }, true)
        );
        const approved = parseShowReListApproved(listHtml, currentEstId);
        priorRe = approved[0] || null;
      } catch (err) {
        return { ...emptyRes, error: String((err && err.message) || err) };
      }
    }

    const priorCacheKey = `${currentEstId}|${headOrder}`;
    if (!priorRe || !priorRe.reEstId) {
      const noneRes = { ok: true, priorEstId: '', priorLabel: '', suggestions: new Map() };
      priorCacheSet(priorCacheKey, noneRes);
      return noneRes;
    }

    const priorEstId = String(priorRe.reEstId).trim();
    const priorLabel = String(priorRe.reLabel || 'Prior RE').trim();

    try {
      let devHtml = await enqueueSequential(() =>
        postForm('approved_re_deviation_statement.pro', { estId: priorEstId, estHeadId: '' }, true)
      );
      const headCheck = resolveApprovedHeadIdByOrder(devHtml, headOrder, priorEstId);
      if (!headCheck.activeMatches && headCheck.headId) {
        devHtml = await enqueueSequential(() =>
          postForm(
            'approved_re_deviation_statement.pro',
            { estId: priorEstId, estHeadId: headCheck.headId },
            true
          )
        );
      }

      const parsedDev = parseDeviationItemsFallback(devHtml);
      const priorItems = parsedDev && Array.isArray(parsedDev.items) ? parsedDev.items : [];
      if (priorItems.length > 0) {
        await hydrateApprovedFromDb(priorEstId, { db: dbRef });
      }

      const emptyCur = currentItems.filter(
        (it) => it && it.hasRemark !== true && !String(it.remark || '').trim()
      );
      const curSlSet = new Set();
      const curCodeDescSet = new Set();
      for (let i = 0; i < emptyCur.length; i++) {
        const cur = emptyCur[i];
        const sid = String(cur.headspecid || cur.sid || '').trim();
        if (!sid) continue;
        const cSl = cleanSingleLine(cur.slNo);
        if (cSl) curSlSet.add(cSl);
        const cCode = cleanSingleLine(cur.specCode);
        const cDesc = normalizeDesc(cur.desc);
        if (cCode && cDesc) curCodeDescSet.add(`${cCode}|${cDesc}`);
      }
      const enrichedPrior = [];
      let fetchedAny = false;

      for (let i = 0; i < priorItems.length; i++) {
        const p = priorItems[i];
        if (!p || !p.headspecid) continue;
        // Only fetch prior remarks for items that could match an empty current item
        let couldMatch = emptyCur.length === 0;
        if (!couldMatch) {
          const pCode = cleanSingleLine(p.specCode);
          const pDesc = normalizeDesc(p.desc);
          const pSl = cleanSingleLine(p.slNo);
          couldMatch =
            Boolean(pCode && pDesc && curCodeDescSet.has(`${pCode}|${pDesc}`)) ||
            Boolean(pSl && curSlSet.has(pSl));
        }
        if (!couldMatch) continue;

        let remarkText = '';
        const cached = cacheGet(priorEstId, p.headspecid);
        if (cached && cached.known) {
          remarkText = cached.text;
        } else {
          const r = await fetchRemark({
            estId: priorEstId,
            sid: p.headspecid,
            editable: false,
            postForm,
            db: dbRef,
          });
          if (r && r.ok) {
            remarkText = r.text;
            fetchedAny = true;
          }
        }
        if (remarkText) {
          enrichedPrior.push({
            slNo: p.slNo,
            specCode: p.specCode,
            desc: p.desc,
            remark: remarkText,
          });
        }
      }

      if (fetchedAny) {
        await persistApprovedToDb(
          priorEstId,
          priorItems.map((it) => it.headspecid).filter(Boolean),
          { db: dbRef }
        );
      }

      const suggestions = matchPriorRemarks(currentItems, enrichedPrior, priorLabel);
      priorCacheSet(priorCacheKey, {
        priorEstId,
        priorLabel,
        suggestions,
      });
      return { ok: true, priorEstId, priorLabel, suggestions };
    } catch (err) {
      return {
        ok: false,
        priorEstId,
        priorLabel,
        suggestions: new Map(),
        error: String((err && err.message) || err || 'Prior RE load failed'),
      };
    } finally {
      if (typeof o.restoreCurrentSession === 'function') {
        try {
          await o.restoreCurrentSession();
        } catch (_restoreErr) {}
      } else {
        const rb = getReBatch();
        if (rb && typeof rb.restoreReSession === 'function' && (o.reCtx || (o.doc && isReEditorDoc(o.doc)))) {
          try {
            const reCtx =
              o.reCtx ||
              (typeof rb.extractReContext === 'function'
                ? rb.extractReContext(o.doc)
                : { reEstId: currentEstId, headId: o.currentHeadId || '' });
            await rb.restoreReSession(reCtx, postForm, o.doc || null);
          } catch (_restoreErr) {}
        }
      }
    }
  }

  async function applyAllPriorRemarks(doc, suggestions, opts) {
    const o = opts || {};
    const estId = String(o.estId || o.estMainId || '').trim();
    const postForm = resolvePostForm(o);
    const sugMap = suggestions instanceof Map ? suggestions : new Map();
    if (!estId || !postForm || sugMap.size === 0) {
      return { ok: true, savedCount: 0 };
    }

    let savedCount = 0;
    const entries = Array.from(sugMap.entries());
    for (let i = 0; i < entries.length; i++) {
      const [sid, sug] = entries[i];
      if (!sug || !String(sug.text || '').trim()) continue;
      const existing = cacheGet(estId, sid);
      if (existing && existing.known && existing.text) continue;

      const res = await saveRemark({
        estId,
        sid,
        remarks: sug.text,
        editable: true,
        doc,
        postForm,
        sessionRunner: o.sessionRunner,
      });
      if (res && res.ok) {
        savedCount++;
        sugMap.delete(sid);
        const slot = findSlotInDoc(doc, estId, sid);
        if (slot) {
          renderRemarkSlot(doc, slot, {
            estId,
            sid,
            editable: true,
            entry: cacheGet(estId, sid),
          });
        }
        if (typeof o.onSaved === 'function') {
          o.onSaved({ estId, sid, text: res.text });
        }
      }
    }

    if (doc) {
      const table = doc.querySelector('#pt-specifications');
      if (table) ensureApplyAllBanner(doc, table, o.priorLabel || '', sugMap);
    }
    return { ok: true, savedCount };
  }

  async function syncNow(doc, opts) {
    const targetDoc = doc || (typeof document !== 'undefined' ? document : null);
    if (!targetDoc) return { active: false };
    if (isComparativeStatementActive(targetDoc)) {
      return syncComparative(targetDoc, opts);
    }
    if (isReEditorDoc(targetDoc)) {
      if (!(opts && (opts.reEstId || opts.estId || opts.estMainId))) {
        const rb = getReBatch();
        if (rb && typeof rb.syncReTriggerButton === 'function') {
          rb.syncReTriggerButton();
          return { active: true, mode: 're-editor-via-batch' };
        }
      }
      return syncReEditor(targetDoc, opts);
    }
    if (isEmbookDoc(targetDoc)) {
      if (P3H.embookReTbe && typeof P3H.embookReTbe.refreshBarForRemarks === 'function') {
        P3H.embookReTbe.refreshBarForRemarks();
      }
      return { active: true, mode: 'embook' };
    }
    return { active: false };
  }

  function getCachedRemark(estId, sid) {
    return cacheGet(estId, sid);
  }

  const api = {
    parseRemarkHtml,
    parseSaveRemarkResponse,
    fetchRemark,
    fetchHeadingRemarksBatch,
    saveRemark,
    getCachedRemark,
    isComparativeStatementActive,
    extractComparativeContext,
    syncComparative,
    syncReEditor,
    syncRePage,
    remarkCellHtml,
    renderEmbookStrip,
    removeEmbookStrip,
    matchPriorRemarks,
    loadPriorReRemarksForContext,
    applyAllPriorRemarks,
    syncNow,
    clearCache,
    getCopiedRemark,
    setCopiedRemark,
  };

  P3H.reRemarks = api;

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(typeof window !== 'undefined' ? window : typeof self !== 'undefined' ? self : globalThis);
