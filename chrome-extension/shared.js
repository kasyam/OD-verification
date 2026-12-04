/**
 * PRICE 3.0 Helper — Shared Pure Utilities & Constants
 *
 * Zero-DOM pure utility module loaded across content scripts and the MV3
 * background service worker via P3H.shared / CommonJS module.exports.
 */
(function (globalScope) {
  'use strict';

  const WORK_STATUS_PRESETS = Object.freeze([
    'Not Started',
    'Site Handed Over',
    'In Progress',
    'Material Procured',
    'Wiring / Piping Completed',
    'Testing & Commissioning',
    'Work Completed',
    'M-Book Closed',
    'Bill Submitted',
    'Held Up / Site Issue',
  ]);

  function escapeHtml(str) {
    return String(str === null || str === undefined ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function csvEscape(val) {
    const raw = String(val === null || val === undefined ? '' : val);
    const safe =
      typeof val !== 'number' && /^[\t\r ]*[=+\-@]/.test(raw) ? "'" + raw : raw;
    if (/[",\r\n]/.test(safe)) {
      return '"' + safe.replace(/"/g, '""') + '"';
    }
    return safe;
  }

  function cleanSingleLine(text) {
    return String(text || '')
      .replace(/\u00a0/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function formatInr(num) {
    return (Number(num) || 0).toLocaleString('en-IN', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
  }

  function isSafeKey(k) {
    const s = String(k === null || k === undefined ? '' : k).trim();
    return Boolean(s && s !== '__proto__' && s !== 'constructor' && s !== 'prototype');
  }

  function getCachedRegex(cacheMap, key, factory, maxSize = 128) {
    if (!cacheMap || typeof cacheMap.get !== 'function' || typeof cacheMap.set !== 'function') {
      return typeof factory === 'function' ? factory(key) : factory;
    }
    if (cacheMap.has(key)) {
      const cached = cacheMap.get(key);
      cacheMap.delete(key);
      cacheMap.set(key, cached);
      return cached;
    }
    const compiled = typeof factory === 'function' ? factory(key) : factory;
    const limit = Number.isFinite(Number(maxSize)) ? Math.floor(Number(maxSize)) : 128;
    if (limit > 0) {
      while (cacheMap.size >= limit) {
        const oldestKey = cacheMap.keys().next().value;
        cacheMap.delete(oldestKey);
      }
      cacheMap.set(key, compiled);
    }
    return compiled;
  }

  const P3H_UI_INTERNAL_SELECTOR =
    '#p3h-toolbar, #p3h-drawer, #p3h-drawer-backdrop, #p3h-register-modal, .p3h-cell-meta, #p3h-re-modal-overlay, #p3h-re-split-backdrop, #p3h-re-batch-btn, .p3h-re-trigger-btn, #p3h-re-helper-btn, .p3h-re-helper-btn, .p3h-re-item-helper, #p3h-emb-tbe-bar, .p3h-emb-tbe-bar, #p3h-emb-tbe-modal, .p3h-emb-item-helper, #p3h-emb-totals-bar, .p3h-emb-totals-bar, #p3h-emb-extra-modal, .p3h-emb-extra-modal, .p3h-re-remark-slot, .p3h-re-remark-bar, .p3h-re-remark-head-bar, .p3h-re-remark-cf-banner, #p3h-emb-prev-tab-item, #p3h-emb-prev-modal, .p3h-emb-prev-modal, .p3h-emb-prev-ui';

  const sharedApi = Object.freeze({
    escapeHtml,
    csvEscape,
    cleanSingleLine,
    formatInr,
    isSafeKey,
    WORK_STATUS_PRESETS,
    P3H_UI_INTERNAL_SELECTOR,
    getCachedRegex,
  });

  const P3H = (globalScope.__P3H__ = globalScope.__P3H__ || {});
  P3H.shared = sharedApi;

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = sharedApi;
  }
})(typeof window !== 'undefined' ? window : typeof self !== 'undefined' ? self : globalThis);
