/**
 * PRICE 3.0 Helper — Pure Work Analyzer & Domain SSOT Engine
 *
 * Pure business logic (dates, SHO rules, financial status, period progress,
 * bill classification, work record analysis, and missing-field detection).
 * Zero DOMParser, document, fetch, or portal HTTP code so it runs identically
 * in content scripts, the MV3 background service worker, and Node tests.
 */
(function (globalScope) {
  'use strict';

  const shared =
    globalScope.__P3H__ && globalScope.__P3H__.shared
      ? globalScope.__P3H__.shared
      : typeof require === 'function'
      ? (() => {
          try {
            return require('./shared.js');
          } catch (e) {
            return null;
          }
        })()
      : null;

  function getDb() {
    if (globalScope.__P3H__ && globalScope.__P3H__.db) return globalScope.__P3H__.db;
    if (typeof require === 'function') {
      try {
        return require('./db.js');
      } catch (e) {
        return null;
      }
    }
    return null;
  }

  const EXTRACTOR_VERSION = 3;

  const RE_CANCELLED_STATUS = /cancel|reject|discard|deleted/i;
  const RE_DRAFT_STATUS = /\bdraft\b/i;
  const RE_PRE_FINAL = /pre[\s_\-]*final/i;
  const RE_FINAL = /(?:^|[\s_\-/])final(?:$|[\s_\-/])|first\s*&\s*final|1st\s*&\s*final/i;
  const RE_PART = /(?:^|[\s_\-/])part(?:$|[\s_\-/]|\d)/i;
  const RE_COMPOSITE_FINAL_COMP = /composite\s+final/i;
  const RE_COMPOSITE_WORK_BILL = /composite[\s_\-]*work/i;
  const RE_DEACTIVATED_TEXT = /deactivat|cancel|discard/i;

  const cleanSingleLine =
    shared && typeof shared.cleanSingleLine === 'function'
      ? shared.cleanSingleLine
      : (text) =>
          String(text || '')
            .replace(/\u00a0/g, ' ')
            .replace(/\s+/g, ' ')
            .trim();

  const formatInr =
    shared && typeof shared.formatInr === 'function'
      ? shared.formatInr
      : (num) =>
          (Number(num) || 0).toLocaleString('en-IN', {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2,
          });

  const isSafeKey =
    shared && typeof shared.isSafeKey === 'function'
      ? shared.isSafeKey
      : (k) => {
          const s = String(k === null || k === undefined ? '' : k).trim();
          return Boolean(s && s !== '__proto__' && s !== 'constructor' && s !== 'prototype');
        };

  function isTerminalBillStatus(status) {
    const db = getDb();
    if (db && typeof db.isTerminalBillStatus === 'function') {
      return db.isTerminalBillStatus(status);
    }
    const s = String(status || '').trim();
    if (!s) return false;
    return (
      /submitted\s+to\s+em[il]+i|submitted\s+for\s+payment\s*\(\s*non[\s\-]*em[il]+i\s*\)/i.test(
        s
      ) && !/\b(pending|draft|passed)\b/i.test(s)
    );
  }

  function parseSafeNumberFallback(val) {
    if (typeof val === 'number') return Number.isFinite(val) ? val : NaN;
    const cleaned = String(val === null || val === undefined ? '' : val).replace(/,/g, '');
    const m = cleaned.match(/[+-]?\d+(?:\.\d+)?/);
    if (!m) return NaN;
    const num = Number(m[0]);
    return Number.isFinite(num) ? num : NaN;
  }

  function parseInr(val) {
    const db = getDb();
    const num =
      db && typeof db.parseSafeNumber === 'function'
        ? db.parseSafeNumber(val)
        : parseSafeNumberFallback(val);
    return Number.isFinite(num) ? num : 0;
  }

  function uniqArr(arr) {
    const seen = new Set();
    const out = [];
    (arr || []).forEach((item) => {
      if (!item || seen.has(item)) return;
      seen.add(item);
      out.push(item);
    });
    return out;
  }

  function parseDatePartsFallback(str) {
    const raw = String(str || '').trim();
    if (!raw) return null;
    let m = raw.match(/^(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})(?:\s|T|$)/);
    let year, month, day;
    if (m) {
      year = parseInt(m[1], 10);
      month = parseInt(m[2], 10);
      day = parseInt(m[3], 10);
    } else {
      m = raw.match(/^(\d{1,2})[\/\-\.](\d{1,2})[\/\-\.](\d{4})(?:\s|$)/);
      if (!m) return null;
      day = parseInt(m[1], 10);
      month = parseInt(m[2], 10);
      year = parseInt(m[3], 10);
    }
    if (month < 1 || month > 12 || day < 1 || day > 31) return null;
    const utcMs = Date.UTC(year, month - 1, day);
    const dt = new Date(utcMs);
    if (
      dt.getUTCFullYear() !== year ||
      dt.getUTCMonth() !== month - 1 ||
      dt.getUTCDate() !== day
    ) {
      return null;
    }
    return { day, month, year, utcMs };
  }

  // -------------------------------------------------------------------------
  // Date Parsing, Exact Calendar Arithmetic & Site Handing Over (SHO) Rules
  // -------------------------------------------------------------------------

  function parseDmyDate(str) {
    const db = getDb();
    const p =
      db && typeof db.parseDateParts === 'function'
        ? db.parseDateParts(str)
        : parseDatePartsFallback(str);
    if (!p) return null;
    return { year: p.year, month: p.month, day: p.day };
  }

  function formatDmyDate(parts) {
    if (!parts) return '';
    return (
      String(parts.day).padStart(2, '0') +
      '-' +
      String(parts.month).padStart(2, '0') +
      '-' +
      String(parts.year).padStart(4, '0')
    );
  }

  function normalizeDmyDate(str) {
    const parsed = parseDmyDate(str);
    return parsed ? formatDmyDate(parsed) : '';
  }

  function toIsoDate(dmyStr) {
    const p = parseDmyDate(dmyStr);
    if (!p) return '';
    return (
      String(p.year).padStart(4, '0') +
      '-' +
      String(p.month).padStart(2, '0') +
      '-' +
      String(p.day).padStart(2, '0')
    );
  }

  function dmyToUtcMs(dmyStr) {
    const p = parseDmyDate(dmyStr);
    if (!p) return null;
    return Date.UTC(p.year, p.month - 1, p.day);
  }

  function compareDmyDates(aStr, bStr) {
    const aMs = dmyToUtcMs(aStr);
    const bMs = dmyToUtcMs(bStr);
    if (aMs === null || bMs === null) return null;
    return aMs < bMs ? -1 : aMs > bMs ? 1 : 0;
  }

  function getTodayDmy(nowDate) {
    const d = nowDate instanceof Date ? nowDate : new Date();
    return formatDmyDate({
      year: d.getFullYear(),
      month: d.getMonth() + 1,
      day: d.getDate(),
    });
  }

  /**
   * Exact calendar addition: adds years and months first (clamping to month end,
   * e.g., 31-01-2026 + 1 month -> 28-02-2026), then adds days in UTC.
   */
  function addCalendarPeriod(dmyStr, period) {
    const p = parseDmyDate(dmyStr);
    if (!p) return '';
    const years = Math.max(0, parseInt((period && period.years) || 0, 10) || 0);
    const months = Math.max(0, parseInt((period && period.months) || 0, 10) || 0);
    const days = Math.max(0, parseInt((period && period.days) || 0, 10) || 0);

    const totalMonths = p.year * 12 + (p.month - 1) + years * 12 + months;
    const targetYear = Math.floor(totalMonths / 12);
    const targetMonthZero = totalMonths % 12;
    const maxDayInMonth = new Date(Date.UTC(targetYear, targetMonthZero + 1, 0)).getUTCDate();
    const clampedDay = Math.min(p.day, maxDayInMonth);

    const finalDt = new Date(Date.UTC(targetYear, targetMonthZero, clampedDay + days));
    return formatDmyDate({
      year: finalDt.getUTCFullYear(),
      month: finalDt.getUTCMonth() + 1,
      day: finalDt.getUTCDate(),
    });
  }

  function shiftDmyDays(dmyStr, deltaDays) {
    const p = parseDmyDate(dmyStr);
    if (!p) return '';
    const delta = parseInt(deltaDays || 0, 10) || 0;
    const dt = new Date(Date.UTC(p.year, p.month - 1, p.day + delta));
    return formatDmyDate({
      year: dt.getUTCFullYear(),
      month: dt.getUTCMonth() + 1,
      day: dt.getUTCDate(),
    });
  }

  function formatPeriodText(period) {
    const y = Math.max(0, parseInt((period && period.years) || 0, 10) || 0);
    const m = Math.max(0, parseInt((period && period.months) || 0, 10) || 0);
    const d = Math.max(0, parseInt((period && period.days) || 0, 10) || 0);
    const parts = [];
    if (y > 0) parts.push(`${y} ${y === 1 ? 'Year' : 'Years'}`);
    if (m > 0) parts.push(`${m} ${m === 1 ? 'Month' : 'Months'}`);
    if (d > 0) parts.push(`${d} ${d === 1 ? 'Day' : 'Days'}`);
    return parts.join(' ');
  }

  /**
   * PWD Handing Over Date Rule:
   * Earlier of "Contractor Signing Date" (or WCA handover <= deemed day) or 10th day after Agreement Date.
   * Fallback strictly to Site Handover card Closed/Initiated On (never Tender Opening Date).
   */
  function computeEffectiveShoDate({
    agreementDate,
    contractorSignedDate,
    wcaShoDate,
    referenceTodayDmy,
  }) {
    const agDate = normalizeDmyDate(agreementDate);
    const signedDate = normalizeDmyDate(contractorSignedDate);
    const normWca = normalizeDmyDate(wcaShoDate);
    const deemedShoDate = agDate ? addCalendarPeriod(agDate, { days: 10 }) : '';
    const todayDmy = normalizeDmyDate(referenceTodayDmy) || getTodayDmy();

    if (signedDate && deemedShoDate) {
      const cmp = compareDmyDates(signedDate, deemedShoDate);
      if (cmp !== null && cmp <= 0) {
        return {
          shoDate: signedDate,
          deemedShoDate,
        };
      }
      return {
        shoDate: deemedShoDate,
        deemedShoDate,
      };
    }

    if (signedDate) {
      return {
        shoDate: signedDate,
        deemedShoDate: '',
      };
    }

    if (deemedShoDate) {
      if (normWca) {
        const cmpWca = compareDmyDates(normWca, deemedShoDate);
        if (cmpWca !== null && cmpWca <= 0) {
          return {
            shoDate: normWca,
            deemedShoDate,
          };
        }
      }
      const cmpToday = compareDmyDates(todayDmy, deemedShoDate);
      if (cmpToday !== null && cmpToday >= 0) {
        return {
          shoDate: deemedShoDate,
          deemedShoDate,
        };
      }
      if (normWca) {
        return {
          shoDate: normWca,
          deemedShoDate,
        };
      }
      return {
        shoDate: '',
        deemedShoDate,
      };
    }

    if (normWca) {
      return {
        shoDate: normWca,
        deemedShoDate: '',
      };
    }

    return {
      shoDate: '',
      deemedShoDate: '',
    };
  }

  /**
   * Due / Agreement completion date excludes the anniversary/last day:
   * calendar calculated date minus 1 day (e.g., 24-10-2026 + 6m -> 23-04-2027).
   */
  function computeCompletionDate(shoDate, period) {
    const normSho = normalizeDmyDate(shoDate);
    if (!normSho || !period) return '';
    const y = Math.max(0, parseInt(period.years || 0, 10) || 0);
    const m = Math.max(0, parseInt(period.months || 0, 10) || 0);
    const d = Math.max(0, parseInt(period.days || 0, 10) || 0);
    if (y === 0 && m === 0 && d === 0) return '';
    const calEnd = addCalendarPeriod(normSho, { years: y, months: m, days: d });
    return shiftDmyDays(calEnd, -1);
  }

  function hasPositivePeriodTuple(obj) {
    if (!obj || typeof obj !== 'object') return false;
    return (
      (parseInt(obj.periodYears || 0, 10) || 0) > 0 ||
      (parseInt(obj.periodMonths || 0, 10) || 0) > 0 ||
      (parseInt(obj.periodDays || 0, 10) || 0) > 0
    );
  }

  function resolveScheduleDates(pd, fallbackPd, referenceTodayDmy) {
    const primary = pd && typeof pd === 'object' ? pd : {};
    const fb = fallbackPd && typeof fallbackPd === 'object' ? fallbackPd : {};

    const usePrimaryPeriod = hasPositivePeriodTuple(primary);
    const useFallbackPeriod = !usePrimaryPeriod && hasPositivePeriodTuple(fb);
    const periodSource = usePrimaryPeriod ? primary : useFallbackPeriod ? fb : primary;

    const periodYears = Math.max(0, parseInt(periodSource.periodYears || 0, 10) || 0);
    const periodMonths = Math.max(0, parseInt(periodSource.periodMonths || 0, 10) || 0);
    const periodDays = Math.max(0, parseInt(periodSource.periodDays || 0, 10) || 0);
    const periodText =
      (usePrimaryPeriod ? primary.periodText : '') ||
      (useFallbackPeriod ? fb.periodText : '') ||
      primary.periodText ||
      fb.periodText ||
      formatPeriodText({ years: periodYears, months: periodMonths, days: periodDays });

    const agreementDate = primary.agreementDate || fb.agreementDate || '';
    const contractorSignedDate = primary.contractorSignedDate || fb.contractorSignedDate || '';
    const wcaShoDate = primary.wcaShoDate || fb.wcaShoDate || '';

    const storedShoDate = normalizeDmyDate(primary.shoDate || fb.shoDate || '');
    const effectiveWcaShoDate = wcaShoDate || (!contractorSignedDate ? storedShoDate : '');
    const calcSho =
      agreementDate || contractorSignedDate || effectiveWcaShoDate
        ? computeEffectiveShoDate({
            agreementDate,
            contractorSignedDate,
            wcaShoDate: effectiveWcaShoDate,
            referenceTodayDmy,
          })
        : { shoDate: '', deemedShoDate: '' };

    const shoDate = calcSho.shoDate || storedShoDate;
    const deemedShoDate = calcSho.deemedShoDate || primary.deemedShoDate || fb.deemedShoDate || '';

    const computedComp =
      shoDate && (periodYears > 0 || periodMonths > 0 || periodDays > 0)
        ? computeCompletionDate(shoDate, {
            years: periodYears,
            months: periodMonths,
            days: periodDays,
          })
        : '';
    const completionDate = computedComp || primary.completionDate || fb.completionDate || '';

    const periodDaysTotal = (() => {
      const sMs = dmyToUtcMs(shoDate);
      const cMs = dmyToUtcMs(completionDate);
      if (sMs === null || cMs === null || cMs < sMs) return null;
      return Math.round((cMs - sMs) / 86400000) + 1;
    })();

    return {
      periodYears,
      periodMonths,
      periodDays,
      periodText,
      agreementDate,
      contractorSignedDate,
      wcaShoDate,
      deemedShoDate,
      shoDate,
      completionDate,
      periodDaysTotal,
    };
  }

  function computeScheduleStatus(
    completionDate,
    hasFinal,
    referenceTodayDmy,
    extendedCompletionDate
  ) {
    const normExt = normalizeDmyDate(extendedCompletionDate);
    const normOrig = normalizeDmyDate(completionDate);
    const isExtended = Boolean(normExt);
    const effectiveDate = normExt || normOrig;

    if (hasFinal) {
      return {
        key: 'completed',
        label: 'Finalized',
        daysDelta: null,
        effectiveDate,
        isExtended,
      };
    }
    const compMs = dmyToUtcMs(effectiveDate);
    if (compMs === null) {
      return {
        key: 'no_date',
        label: 'No SHO / Period',
        daysDelta: null,
        effectiveDate: '',
        isExtended,
      };
    }
    const todayMs = dmyToUtcMs(normalizeDmyDate(referenceTodayDmy) || getTodayDmy());
    const diffDays = Math.round((compMs - todayMs) / 86400000);
    const extSuffix = isExtended ? ' (Ext)' : '';
    if (diffDays < 0) {
      return {
        key: 'overdue',
        label: `Overdue (${Math.abs(diffDays)}d)${extSuffix}`,
        daysDelta: diffDays,
        effectiveDate,
        isExtended,
      };
    }
    return {
      key: 'ongoing',
      label: (diffDays === 0 ? 'Due Today' : `Due in ${diffDays}d`) + extSuffix,
      daysDelta: diffDays,
      effectiveDate,
      isExtended,
    };
  }

  // -------------------------------------------------------------------------
  // Financial Status (Tender Variation / Adjusted TS) & Period Elapsed Engine
  // -------------------------------------------------------------------------

  function parseNegotiatedRatePct(raw) {
    const s = cleanSingleLine(raw);
    if (!s || /^[-—]+$/i.test(s) || /^n\/?a$/i.test(s)) return null;
    if (/\bat\s*(?:par|estimate\s*rate)\b/i.test(s)) return 0;

    const parenSign = s.match(/\(\s*([+-])\s*\)\s*(\d+(?:\.\d+)?)/);
    if (parenSign) {
      const val = parseFloat(parenSign[2]);
      if (!Number.isFinite(val)) return null;
      return val === 0 ? 0 : parenSign[1] === '-' ? -val : val;
    }

    const trailingSign = s.match(/(\d+(?:\.\d+)?)\s*%?\s*\(\s*([+-])\s*\)/);
    if (trailingSign) {
      const val = parseFloat(trailingSign[1]);
      if (!Number.isFinite(val)) return null;
      return val === 0 ? 0 : trailingSign[2] === '-' ? -val : val;
    }

    const numMatch = s.match(/([+-]?\s*\d+(?:\.\d+)?)/);
    if (!numMatch) return null;
    const val = parseFloat(numMatch[1].replace(/\s+/g, ''));
    if (!Number.isFinite(val)) return null;
    if (val === 0) return 0;
    if (/\b(?:below|less|deduct|rebate)\b/i.test(s)) return -Math.abs(val);
    if (/\b(?:above|excess|plus)\b/i.test(s)) return Math.abs(val);
    return val;
  }

  function computeAdjustedTsAmount({ tsAmount, negotiatedRate, agreedPac, estimatePac }) {
    const tsAmountNum = parseInr(tsAmount);
    const agreedPacNum = parseInr(agreedPac);
    const estimatePacNum = parseInr(estimatePac);
    const negotiatedRatePct = parseNegotiatedRatePct(negotiatedRate);

    let adjustedTsAmount = null;
    let basis = 'none';
    if (tsAmountNum > 0 && negotiatedRatePct !== null) {
      adjustedTsAmount = Math.round(tsAmountNum * (1 + negotiatedRatePct / 100) * 100) / 100;
      basis = 'ts_adjusted';
    } else if (tsAmountNum > 0 && estimatePacNum > 0 && agreedPacNum > 0) {
      adjustedTsAmount = Math.round(tsAmountNum * (agreedPacNum / estimatePacNum) * 100) / 100;
      basis = 'ts_pac_ratio';
    } else if (tsAmountNum > 0) {
      adjustedTsAmount = Math.round(tsAmountNum * 100) / 100;
      basis = 'ts_unadjusted';
    } else if (agreedPacNum > 0) {
      adjustedTsAmount = Math.round(agreedPacNum * 100) / 100;
      basis = 'agreed_pac_fallback';
    }

    return {
      tsAmountNum: tsAmountNum > 0 ? tsAmountNum : null,
      negotiatedRatePct,
      adjustedTsAmount,
      basis,
    };
  }

  function computeFinancialStatus(billedAmount, tsInputs) {
    const tsInfo = computeAdjustedTsAmount(tsInputs || {});
    const billed = Number(billedAmount) > 0 ? Math.round(Number(billedAmount) * 100) / 100 : 0;
    const pct =
      tsInfo.adjustedTsAmount > 0
        ? Math.round((billed / tsInfo.adjustedTsAmount) * 1000) / 10
        : null;
    return {
      billedAmount: billed,
      adjustedTsAmount: tsInfo.adjustedTsAmount,
      tsAmountNum: tsInfo.tsAmountNum,
      negotiatedRatePct: tsInfo.negotiatedRatePct,
      basis: tsInfo.basis,
      pct,
    };
  }

  function computeWorkFinancialStatus(workRecord, summary) {
    const sum = summary || analyzeWorkRecord(workRecord);
    const pd = (workRecord && workRecord.projectDetails) || {};
    const acts = sum.activities || [];
    const totalActiveAmount = Number(sum.totalActiveAmount) || 0;

    if (acts.length <= 1) {
      const actPd = (acts[0] && acts[0].details) || pd;
      return computeFinancialStatus(totalActiveAmount, {
        tsAmount: actPd.tsAmount || pd.tsAmount,
        negotiatedRate: actPd.negotiatedRate || pd.negotiatedRate,
        agreedPac: actPd.agreedPac || pd.agreedPac,
        estimatePac: actPd.estimatePac || pd.estimatePac,
      });
    }

    const activeActs = acts.filter((a) => !a.isManuallyArchived);
    const pool = activeActs.length > 0 ? activeActs : acts;
    const isCompositeWork = Boolean(sum.isCompositeWork);
    const seenGroups = new Set();
    let distinctAdjustedTsSum = 0;
    let everyNonCompHasOwn = true;

    for (let i = 0; i < pool.length; i++) {
      const a = pool[i];
      const actPd = a.details || null;
      const isComp = Boolean(
        a.isCompositeFinal || a.isCompositeGroupMember || a.isCompositeSibling
      );
      if (isComp) {
        const gk = String(a.workGroup || '__default__').toLowerCase();
        if (seenGroups.has(gk)) continue;
        const fin = computeFinancialStatus(0, {
          tsAmount: (actPd && actPd.tsAmount) || pd.tsAmount,
          negotiatedRate: (actPd && actPd.negotiatedRate) || pd.negotiatedRate,
          agreedPac: (actPd && actPd.agreedPac) || pd.agreedPac,
          estimatePac: (actPd && actPd.estimatePac) || pd.estimatePac,
        });
        if (fin.adjustedTsAmount !== null && fin.adjustedTsAmount > 0) {
          seenGroups.add(gk);
          distinctAdjustedTsSum += fin.adjustedTsAmount;
        }
      } else {
        const hasOwn = Boolean(
          actPd && (parseInr(actPd.tsAmount) > 0 || parseInr(actPd.agreedPac) > 0)
        );
        if (!hasOwn) {
          everyNonCompHasOwn = false;
        } else {
          const fin = computeFinancialStatus(0, {
            tsAmount: actPd.tsAmount,
            negotiatedRate: actPd.negotiatedRate || pd.negotiatedRate,
            agreedPac: actPd.agreedPac,
            estimatePac: actPd.estimatePac || pd.estimatePac,
          });
          if (fin.adjustedTsAmount !== null && fin.adjustedTsAmount > 0) {
            distinctAdjustedTsSum += fin.adjustedTsAmount;
          }
        }
      }
    }

    if (everyNonCompHasOwn && distinctAdjustedTsSum > 0 && (!isCompositeWork || seenGroups.size > 0)) {
      const adj = Math.round(distinctAdjustedTsSum * 100) / 100;
      const billed = totalActiveAmount > 0 ? Math.round(totalActiveAmount * 100) / 100 : 0;
      const pct = adj > 0 ? Math.round((billed / adj) * 1000) / 10 : null;
      return {
        billedAmount: billed,
        adjustedTsAmount: adj,
        tsAmountNum: null,
        negotiatedRatePct: parseNegotiatedRatePct(pd.negotiatedRate),
        basis: isCompositeWork ? 'composite_group_sum' : 'multi_activity_sum',
        pct,
      };
    }

    return computeFinancialStatus(totalActiveAmount, {
      tsAmount: pd.tsAmount,
      negotiatedRate: pd.negotiatedRate,
      agreedPac: pd.agreedPac,
      estimatePac: pd.estimatePac,
    });
  }

  function pickLatestBill(bills) {
    if (!Array.isArray(bills) || bills.length === 0) return null;
    let best = bills[0];
    let bestIso = toIsoDate(best.initiatedOn);
    let bestRowNo = Number(best.billRowNo) || 0;
    for (let i = 1; i < bills.length; i++) {
      const cur = bills[i];
      const curIso = toIsoDate(cur.initiatedOn);
      const curRowNo = Number(cur.billRowNo) || 0;
      if (curIso && bestIso) {
        if (curIso > bestIso || (curIso === bestIso && curRowNo >= bestRowNo)) {
          best = cur;
          bestIso = curIso;
          bestRowNo = curRowNo;
        }
      } else if (curIso && !bestIso) {
        best = cur;
        bestIso = curIso;
        bestRowNo = curRowNo;
      } else if (!curIso && !bestIso) {
        best = cur;
        bestRowNo = curRowNo;
      }
    }
    return best;
  }

  /**
   * Computes elapsed % against the Agreement Period (SHO Date -> Agreement Completion Date).
   * Shown ONLY for active unfinalized components whose M-Book is not closed.
   * Scale: 0%..150% with zones: <=50% green, <=75% yellow, <=100% orange, >100% red.
   */
  function computePeriodProgress({
    shoDate,
    completionDate,
    isFinalized,
    isManuallyArchived,
    isMbookClosed,
    referenceTodayDmy,
  }) {
    if (isFinalized || isManuallyArchived || isMbookClosed) return null;
    const shoMs = dmyToUtcMs(shoDate);
    const compMs = dmyToUtcMs(completionDate);
    if (shoMs === null || compMs === null || compMs < shoMs) return null;

    const todayMs = dmyToUtcMs(normalizeDmyDate(referenceTodayDmy) || getTodayDmy());
    const rawSpanDays = Math.round((compMs - shoMs) / 86400000);
    const totalDays = rawSpanDays > 0 ? rawSpanDays : 1;
    let elapsedDays = 0;
    if (todayMs > shoMs) {
      elapsedDays = Math.round((todayMs - shoMs) / 86400000);
    }

    const pct = Math.round((elapsedDays / totalDays) * 1000) / 10;
    const remainingPct = pct <= 100 ? Math.round((100 - pct) * 10) / 10 : 0;
    const excessPct = pct > 100 ? Math.round((pct - 100) * 10) / 10 : 0;
    const barFillPct =
      Math.round(Math.min(100, (Math.min(150, Math.max(0, pct)) / 150) * 100) * 10) / 10;
    const zone = pct <= 50 ? 'green' : pct <= 75 ? 'yellow' : pct <= 100 ? 'orange' : 'red';
    const reached75 = pct >= 75;
    const shortLabel = pct > 100 ? `${pct}% (+${excessPct}%)` : `${pct}%`;
    const detailLabel =
      pct > 100 ? `${pct}% elapsed (+${excessPct}% excess)` : `${pct}% elapsed (${remainingPct}% left)`;

    return {
      pct,
      remainingPct,
      excessPct,
      totalDays,
      elapsedDays,
      barFillPct,
      zone,
      reached75,
      shortLabel,
      detailLabel,
    };
  }

  // -------------------------------------------------------------------------
  // Activity Identification & Work Record Classification / Summary Engine
  // -------------------------------------------------------------------------

  function extractActivityName(label) {
    return cleanSingleLine(String(label || '').replace(/\s*\[[^\]]*\]\s*$/, ''));
  }

  function extractEstimateCode(label) {
    const db = getDb();
    if (db && typeof db.extractEstimateCode === 'function') {
      return db.extractEstimateCode(label);
    }
    const matches = Array.from(String(label || '').matchAll(/\[\s*([A-Za-z0-9_/\-]+)\s*\]/g));
    return matches.length > 0 ? matches[matches.length - 1][1].trim() : '';
  }

  function isHelperActivity(activityName, componentLabel) {
    const s = String(activityName || componentLabel || '').trim();
    return /^(?:composite\s+primary\s+component|investigation\b)/i.test(s);
  }

  function getActivityKey(comp) {
    const db = getDb();
    if (db && typeof db.getActivityKey === 'function') {
      return db.getActivityKey(comp);
    }
    if (!comp) return '';
    return String(
      comp.activityKey ||
        comp.estimateCode ||
        extractEstimateCode(comp.componentLabel) ||
        comp.estmainid ||
        comp.mbookActivityId ||
        comp.componentLabel ||
        ''
    ).trim();
  }

  function classifyBillKind(billTypeAndNo) {
    const bt = String(billTypeAndNo || '').trim();
    if (RE_PRE_FINAL.test(bt)) return 'Pre-Final';
    if (RE_FINAL.test(bt)) return 'Final';
    if (RE_PART.test(bt)) return 'Part';
    return 'Other';
  }

  function isCompositeFinalComponent(compLabel) {
    return RE_COMPOSITE_FINAL_COMP.test(String(compLabel || ''));
  }

  function isCompositeFinalBill(compLabel, billTypeAndNo) {
    return isCompositeFinalComponent(compLabel) || RE_COMPOSITE_WORK_BILL.test(String(billTypeAndNo || ''));
  }

  function analyzeWorkRecord(workRecord) {
    if (!workRecord) {
      return {
        scanned: false,
        categoryKey: 'unscanned',
        label: 'Not Scanned',
        badgeClass: 'p3h-badge-unscanned',
        hasAnyBills: false,
        hasFinal: false,
        isFullyFinalized: false,
        hasPartialFinal: false,
        hasAnyFinal: false,
        hasPart: false,
        hasPreFinal: false,
        hasCompositeFinal: false,
        isCompositeWork: false,
        hasIndependentActivities: false,
        hasMbookClosedNoFinal: false,
        mbookClosedNoFinalCount: 0,
        isFullyManuallyArchived: false,
        hasAnyManualArchive: false,
        partCount: 0,
        preFinalCount: 0,
        finalCount: 0,
        draftCount: 0,
        cancelledCount: 0,
        ebillCompCount: 0,
        finalizedEBillCompCount: 0,
        trackableCompCount: 0,
        finalizedTrackableCompCount: 0,
        totalActiveAmount: 0,
        latestBill: null,
        components: [],
        activities: [],
        activityNames: [],
        activeOpenMbookActivities: [],
      };
    }

    const ud =
      workRecord.userData && typeof workRecord.userData === 'object' ? workRecord.userData : null;
    const workManualArchive =
      ud && ud.manualArchive && ud.manualArchive.archived === true
        ? { ...ud.manualArchive }
        : null;
    const actOverrides =
      ud && ud.activityOverrides && typeof ud.activityOverrides === 'object'
        ? ud.activityOverrides
        : {};

    const hasDeactivatedWcaText = (str) => RE_DEACTIVATED_TEXT.test(String(str || ''));

    const rawComps = Array.isArray(workRecord.components) ? workRecord.components : [];
    const groupsWithCfComp = new Set();
    const groupsWithCf = new Set();
    const groupsWithCfTerminallySubmitted = new Set();
    const groupsWithUnbilledCf = new Set();
    const groupsWithPf = new Set();
    let workHasCompositeFinal = false;

    const preparedComps = rawComps.map((c) => {
      const compLabel = String(c.componentLabel || '').trim();
      const activityName =
        c.activityName || extractActivityName(compLabel) || compLabel || 'Work Component';
      const workGroup = String(c.workGroup || '').trim();
      const groupKey = workGroup.toLowerCase();
      const isHelper =
        typeof c.isHelper === 'boolean' ? c.isHelper : isHelperActivity(activityName, compLabel);
      const isComponentDeactivated = Boolean(c.isDeactivated || hasDeactivatedWcaText(c.wcaStage));
      const bills = (Array.isArray(c.bills) ? c.bills : []).map((b) => {
        const isCancelled = RE_CANCELLED_STATUS.test(b.status || '');
        const isDraft = !isCancelled && RE_DRAFT_STATUS.test(b.status || '');
        const kind = classifyBillKind(b.billTypeAndNo);
        return { ...b, isCancelled, isDraft, kind, componentLabel: compLabel, workGroup };
      });
      if (!isComponentDeactivated && !isHelper) {
        if (isCompositeFinalComponent(compLabel)) {
          groupsWithCfComp.add(groupKey);
        }
        const cfFinals = bills.filter(
          (b) =>
            !b.isCancelled &&
            !b.isDraft &&
            b.kind === 'Final' &&
            isCompositeFinalBill(compLabel, b.billTypeAndNo)
        );
        const hasCf = cfFinals.length > 0;
        const hasPf = bills.some((b) => !b.isCancelled && !b.isDraft && b.kind === 'Pre-Final');
        if (hasCf) {
          groupsWithCf.add(groupKey);
          workHasCompositeFinal = true;
          if (cfFinals.every((b) => isTerminalBillStatus(b.status))) {
            groupsWithCfTerminallySubmitted.add(groupKey);
          }
        } else if (isCompositeFinalComponent(compLabel)) {
          groupsWithUnbilledCf.add(groupKey);
        }
        if (hasPf) groupsWithPf.add(groupKey);
      }
      return {
        raw: c,
        compLabel,
        activityName,
        workGroup,
        groupKey,
        isHelper,
        isComponentDeactivated,
        bills,
      };
    });

    const groupNonMergedBillables = new Map();

    const prelimComps = preparedComps.map((pc) => {
      const c = pc.raw;
      const activityName = pc.activityName;
      const estimateCode = c.estimateCode || extractEstimateCode(pc.compLabel) || '';
      const activityKey = getActivityKey(c);
      const isHelper = pc.isHelper;
      const isComponentDeactivated = pc.isComponentDeactivated;

      const isCompositeFinalComp = isCompositeFinalComponent(pc.compLabel);
      const isCompositeGroupMember =
        groupsWithCfComp.has(pc.groupKey) &&
        (isCompositeFinalComp || /^composite\b/i.test(activityName));
      const isCompositeSibling = isCompositeGroupMember && !isCompositeFinalComp;

      // Strictly scoped per workGroup so Composite Final in one group never finalizes unrelated phases
      const groupHasCf = groupsWithCf.has(pc.groupKey);
      const groupHasPf =
        groupsWithPf.has(pc.groupKey) ||
        (groupsWithPf.size > 0 && isCompositeFinalComp && groupHasCf);

      const ov =
        activityKey && isSafeKey(activityKey) && Object.hasOwn(actOverrides, activityKey)
          ? actOverrides[activityKey]
          : null;
      const actManualArchive =
        ov && ov.manualArchive && ov.manualArchive.archived === true
          ? { ...ov.manualArchive }
          : null;
      const effectiveManualArchive = actManualArchive || workManualArchive;
      const isManuallyArchived = Boolean(
        effectiveManualArchive && effectiveManualArchive.archived
      );

      const bills = pc.bills.map((b) => {
        const isMergedIntoCompositeFinal =
          !b.isCancelled &&
          !b.isDraft &&
          groupHasCf &&
          ((isCompositeSibling && (b.kind === 'Pre-Final' || b.kind === 'Final')) ||
            (!isCompositeFinalComp && b.kind === 'Pre-Final'));
        const includedInWorkTotal = !b.isCancelled && !b.isDraft && !isMergedIntoCompositeFinal;
        const isCompositeFinal =
          !b.isCancelled &&
          !b.isDraft &&
          b.kind === 'Final' &&
          isCompositeFinalBill(pc.compLabel, b.billTypeAndNo) &&
          (groupHasPf || isCompositeGroupMember);
        return {
          ...b,
          isMergedIntoCompositeFinal,
          includedInWorkTotal,
          isCompositeFinal,
        };
      });

      const active = bills.filter((b) => !b.isCancelled && !b.isDraft);
      const drafts = bills.filter((b) => b.isDraft);
      const cancelled = bills.filter((b) => b.isCancelled);
      const hasFinalBill = active.some((b) => b.kind === 'Final');
      const hasPreFinalBill = active.some((b) => b.kind === 'Pre-Final');
      const partBillsInComp = active.filter((b) => b.kind === 'Part');

      const isMbookClosed = /^closed$/i.test(c.mbookStatus || '') || Boolean(c.mbookClosed);
      const isMbookOpen =
        !isMbookClosed &&
        (Boolean(c.hasEmbook) ||
          Boolean(c.mbookActivityId) ||
          (Boolean(c.mbookStatus) && !/^(closed|not\s*initiated|none)$/i.test(c.mbookStatus)));
      const mbookClosedNoFinal =
        isMbookClosed && !hasFinalBill && !hasPreFinalBill && !(isCompositeSibling && groupHasCf);

      const stageTxt = cleanSingleLine(c.stageName || '');
      const isPureDprLabel =
        !stageTxt ||
        /^dpr$/i.test(stageTxt) ||
        /^dpr\s*\/\s*pre[\s_-]*tender(?:\s*only)?$/i.test(stageTxt) ||
        /^dpr\s*only$/i.test(stageTxt);
      const hasExplicitStageFlags =
        typeof c.hasPreTender === 'boolean' || typeof c.hasPostTender === 'boolean';
      const hasStageBeyondDpr =
        !isPureDprLabel &&
        !(
          hasExplicitStageFlags &&
          !c.hasPreTender &&
          !c.hasPostTender &&
          !c.hasSiteHandover &&
          !c.hasEmbook &&
          !c.hasEBillStage
        ) &&
        /\b(?:pre[\s_-]*tender|post[\s_-]*tender|handover|embook|m[\s_-]*book|e-?bill)/i.test(
          stageTxt
        );
      const isExecutionActivity = Boolean(
        c.hasEBillStage ||
          c.hasEmbook ||
          c.hasSiteHandover ||
          c.hasPostTender ||
          c.hasPreTender ||
          hasStageBeyondDpr ||
          active.length > 0
      );
      const isFinalized =
        hasFinalBill ||
        (hasPreFinalBill && groupHasCf) ||
        (isCompositeSibling && groupHasCf);

      const compBillable = active.filter((b) => b.includedInWorkTotal);
      const compTotalActiveAmount = compBillable.reduce((acc, b) => acc + parseInr(b.grandTotal), 0);

      if (!isComponentDeactivated && !isHelper && !isManuallyArchived && isCompositeGroupMember) {
        if (!groupNonMergedBillables.has(pc.groupKey)) {
          groupNonMergedBillables.set(pc.groupKey, []);
        }
        const bucket = groupNonMergedBillables.get(pc.groupKey);
        compBillable.forEach((b) => bucket.push(b));
      }

      return {
        raw: c,
        groupKey: pc.groupKey,
        activityName,
        estimateCode,
        activityKey,
        isHelper,
        isCompositeFinalComp,
        isCompositeGroupMember,
        isCompositeSibling,
        groupHasCf,
        groupHasPf,
        isComponentDeactivated,
        isExecutionActivity,
        isFinalized,
        hasFinalBill,
        hasPreFinalBill,
        partBillsInComp,
        active,
        drafts,
        cancelled,
        isMbookClosed,
        isMbookOpen,
        mbookClosedNoFinal,
        isManuallyArchived,
        effectiveManualArchive,
        compBillable,
        compTotalActiveAmount,
        bills,
      };
    });

    const groupsWithAllBillsTerminal = new Set();
    groupNonMergedBillables.forEach((grpBills, gk) => {
      if (
        groupsWithCfTerminallySubmitted.has(gk) &&
        grpBills.length > 0 &&
        grpBills.every((b) => isTerminalBillStatus(b.status))
      ) {
        groupsWithAllBillsTerminal.add(gk);
      }
    });

    const analyzedComps = prelimComps.map((pc) => {
      const c = pc.raw;
      const isTerminallySubmitted =
        !pc.isComponentDeactivated &&
        (pc.isCompositeGroupMember && pc.groupHasCf
          ? groupsWithAllBillsTerminal.has(pc.groupKey)
          : Boolean(
              pc.isFinalized &&
                pc.compBillable.length > 0 &&
                pc.compBillable.every((b) => isTerminalBillStatus(b.status))
            ));

      const lifecycleState = pc.isManuallyArchived
        ? 'manually_archived'
        : isTerminallySubmitted
        ? 'finalized_archived'
        : 'active';

      let compBadgeText = '';
      let compBadgeClass = 'p3h-badge-dpr';
      let actCategoryKey = 'nobill';
      if (pc.isManuallyArchived) {
        actCategoryKey = 'manually_archived';
        compBadgeText = 'Manually Archived';
        compBadgeClass = 'p3h-badge-manual-arch';
      } else if (pc.isComponentDeactivated) {
        actCategoryKey = 'deactivated';
        compBadgeText = 'Deactivated';
        compBadgeClass = 'p3h-badge-cancelled';
      } else if (pc.hasFinalBill) {
        actCategoryKey = 'final';
        compBadgeText =
          pc.isCompositeFinalComp && pc.groupHasPf
            ? 'Composite Final (Merged)'
            : `Final (${pc.active.length})`;
        compBadgeClass = 'p3h-badge-final';
      } else if (pc.isCompositeSibling && pc.groupHasCf) {
        actCategoryKey = 'final';
        compBadgeText = 'Merged in Composite Final';
        compBadgeClass = 'p3h-badge-final';
      } else if (pc.hasPreFinalBill) {
        actCategoryKey = 'prefinal_only';
        compBadgeText = pc.groupHasCf ? 'Pre-Final (Merged)' : 'Pre-Final (Component Final)';
        compBadgeClass = pc.groupHasCf ? 'p3h-badge-final' : 'p3h-badge-part';
      } else if (pc.mbookClosedNoFinal && pc.partBillsInComp.length === 0) {
        actCategoryKey = 'mbook_closed_no_final';
        compBadgeText = 'M-Book Closed (No Final)';
        compBadgeClass = 'p3h-badge-mbook-closed';
      } else if (pc.mbookClosedNoFinal && pc.partBillsInComp.length > 0) {
        actCategoryKey = 'part_only';
        compBadgeText = `M-Book Closed + ${pc.partBillsInComp.length} Part (No Final)`;
        compBadgeClass = 'p3h-badge-mbook-closed';
      } else if (pc.partBillsInComp.length > 0) {
        actCategoryKey = 'part_only';
        compBadgeText = `Part Bills (${pc.partBillsInComp.length})`;
        compBadgeClass = 'p3h-badge-part';
      } else if (!c.hasEBillStage) {
        if (c.hasPostTender || c.hasSiteHandover || c.hasEmbook) {
          actCategoryKey = 'nobill';
          compBadgeText = c.stageName || 'Post-Tender (No e-Bills)';
          compBadgeClass = 'p3h-badge-nobill';
        } else {
          actCategoryKey = 'dpr';
          compBadgeText = 'DPR Only';
          compBadgeClass = 'p3h-badge-dpr';
        }
      } else if (pc.drafts.length > 0 && pc.active.length === 0) {
        actCategoryKey = 'nobill';
        compBadgeText = `Draft Only (${pc.drafts.length})`;
        compBadgeClass = 'p3h-badge-nobill';
      } else if (pc.cancelled.length > 0 && pc.active.length === 0) {
        actCategoryKey = 'cancelled';
        compBadgeText = `Cancelled (${pc.cancelled.length})`;
        compBadgeClass = 'p3h-badge-cancelled';
      } else {
        actCategoryKey = 'nobill';
        compBadgeText = 'No Bills';
        compBadgeClass = 'p3h-badge-nobill';
      }

      return {
        ...c,
        activityName: pc.activityName,
        estimateCode: pc.estimateCode,
        activityKey: pc.activityKey,
        isHelper: pc.isHelper,
        isCompositeFinal: pc.isCompositeFinalComp,
        isCompositeGroupMember: pc.isCompositeGroupMember,
        isCompositeSibling: pc.isCompositeSibling,
        groupHasCf: pc.groupHasCf,
        isDeactivated: pc.isComponentDeactivated,
        isExecutionActivity: pc.isExecutionActivity,
        isFinalized: pc.isFinalized,
        isTerminallySubmitted,
        isMbookClosed: pc.isMbookClosed,
        isMbookOpen: pc.isMbookOpen,
        mbookClosedNoFinal: pc.mbookClosedNoFinal,
        isManuallyArchived: pc.isManuallyArchived,
        manualArchive: pc.effectiveManualArchive,
        lifecycleState,
        categoryKey: actCategoryKey,
        draftCount: pc.drafts.length,
        compTotalActiveAmount: pc.compTotalActiveAmount,
        bills: pc.bills,
        compBadgeText,
        compBadgeClass,
      };
    });

    const nonHelper = analyzedComps.filter((c) => !c.isHelper);
    const hasAnyExecution = nonHelper.some((c) => c.isExecutionActivity && !c.isDeactivated);
    analyzedComps.forEach((c) => {
      c.isDeactivatedDpr = Boolean(
        c.isDeactivated || (!c.isHelper && hasAnyExecution && !c.isExecutionActivity)
      );
    });

    const allBills = [];
    const nonArchivedBills = [];
    let ebillCompCount = 0;
    let finalizedEBillCompCount = 0;
    let mbookClosedNoFinalCount = 0;
    let hasAnyBillsFetchFailed = false;

    analyzedComps.forEach((c) => {
      if (c.isHelper || c.isDeactivated || c.isDeactivatedDpr) return;
      if (c._billsFetchFailed && !c.isManuallyArchived) {
        hasAnyBillsFetchFailed = true;
      }
      if (c.hasEBillStage && !c.isManuallyArchived) {
        ebillCompCount++;
        if (c.isFinalized) finalizedEBillCompCount++;
      }
      if (c.mbookClosedNoFinal && !c.isManuallyArchived) {
        mbookClosedNoFinalCount++;
      }
      (c.bills || []).forEach((b) => {
        allBills.push(b);
        if (!c.isManuallyArchived) nonArchivedBills.push(b);
      });
    });

    const activeNonHelper = nonHelper.filter((c) => !c.isDeactivatedDpr);
    const nonDeactivatedAny = analyzedComps.filter((c) => !c.isDeactivated && !c.isDeactivatedDpr);
    const allNonHelperDeactivated =
      nonHelper.length > 0 && nonHelper.every((c) => c.isDeactivated);

    const activities = allNonHelperDeactivated
      ? []
      : activeNonHelper.length > 0
      ? activeNonHelper
      : nonDeactivatedAny;

    const isCompositeWork = Boolean(
      groupsWithCfComp.size > 0 ||
        workHasCompositeFinal ||
        activities.some((a) => a.isCompositeGroupMember || a.isCompositeFinal)
    );
    const singleCompositeGroup =
      activities.length > 1 &&
      activities.every((a) => a.isCompositeGroupMember || a.isCompositeFinal) &&
      new Set(activities.map((a) => (a.workGroup || '').toLowerCase())).size === 1;
    const hasIndependentActivities = activities.length > 1 && !singleCompositeGroup;
    const nonArchivedActivities = activities.filter((a) => !a.isManuallyArchived);
    const isFullyManuallyArchived = Boolean(
      workManualArchive || (activities.length > 0 && nonArchivedActivities.length === 0)
    );
    const hasAnyManualArchive = Boolean(
      workManualArchive || activities.some((a) => a.isManuallyArchived)
    );

    const execPool = nonArchivedActivities.filter((a) => a.isExecutionActivity);
    const rawTrackable = execPool.length > 0 ? execPool : nonArchivedActivities;
    const compositeGroupsWithSiblings = new Set();
    rawTrackable.forEach((a) => {
      if (a.isCompositeSibling) compositeGroupsWithSiblings.add((a.workGroup || '').toLowerCase());
    });
    const effectiveTrackable = rawTrackable.filter((a) => {
      const gk = (a.workGroup || '').toLowerCase();
      if (a.groupHasCf && a.isCompositeSibling) return false;
      if (!a.groupHasCf && a.isCompositeFinal && compositeGroupsWithSiblings.has(gk)) return false;
      return true;
    });

    const trackableCompCount = effectiveTrackable.length;
    const finalizedTrackableCompCount = effectiveTrackable.filter((a) => a.isFinalized).length;
    const isFullyFinalized =
      !isFullyManuallyArchived &&
      !allNonHelperDeactivated &&
      trackableCompCount > 0 &&
      finalizedTrackableCompCount >= trackableCompCount;
    const hasPartialFinal =
      !isFullyManuallyArchived &&
      !allNonHelperDeactivated &&
      finalizedTrackableCompCount > 0 &&
      finalizedTrackableCompCount < trackableCompCount;

    const activePoolComps = isFullyManuallyArchived ? allBills : nonArchivedBills;
    const hasEBillStage = ebillCompCount > 0;
    const hasPostTenderStage = analyzedComps.some(
      (c) =>
        !c.isManuallyArchived &&
        !c.isHelper &&
        !c.isDeactivated &&
        !c.isDeactivatedDpr &&
        (c.hasEBillStage || c.hasPostTender || c.hasSiteHandover || c.hasEmbook || c.isMbookClosed)
    );
    const active = activePoolComps.filter((b) => !b.isCancelled && !b.isDraft);
    const billableActive = active.filter((b) => b.includedInWorkTotal);
    const finals = active.filter((b) => b.kind === 'Final');
    const preFinals = active.filter((b) => b.kind === 'Pre-Final');
    const parts = active.filter((b) => b.kind === 'Part');
    const drafts = activePoolComps.filter((b) => b.isDraft);
    const cancelled = activePoolComps.filter((b) => b.isCancelled);
    const totalActiveAmount = billableActive.reduce((acc, b) => acc + parseInr(b.grandTotal), 0);
    const hasAnyFinal = finals.length > 0;
    const hasFinal = isFullyFinalized;

    let categoryKey = 'nobill';
    let label = 'No Bills';
    let badgeClass = 'p3h-badge-nobill';

    if (isFullyManuallyArchived) {
      categoryKey = 'manually_archived';
      label = 'Manually Archived';
      badgeClass = 'p3h-badge-manual-arch';
    } else if (allNonHelperDeactivated) {
      categoryKey = 'deactivated';
      label = 'Deactivated';
      badgeClass = 'p3h-badge-cancelled';
    } else if (isFullyFinalized) {
      categoryKey = 'final';
      if (workHasCompositeFinal && parts.length > 0) {
        label = `Composite Final + ${parts.length} Part`;
      } else if (workHasCompositeFinal) {
        label = 'Composite Final (Merged)';
      } else if (parts.length > 0) {
        label = `Final + ${parts.length} Part`;
      } else {
        label = 'Final Bill Generated';
      }
      badgeClass = 'p3h-badge-final';
    } else if (hasPartialFinal) {
      categoryKey = 'partial_final';
      label = `Partial Final (${finalizedTrackableCompCount}/${trackableCompCount})`;
      if (mbookClosedNoFinalCount > 0) {
        label += ` · ${mbookClosedNoFinalCount} M-Book Closed`;
      }
      badgeClass = 'p3h-badge-part';
    } else if (preFinals.length > 0) {
      categoryKey = 'prefinal_only';
      label = 'Pre-Final (Awaiting Composite Final)';
      badgeClass = 'p3h-badge-part';
    } else if (mbookClosedNoFinalCount > 0 && parts.length === 0) {
      categoryKey = 'mbook_closed_no_final';
      label = 'M-Book Closed (No Final Bill)';
      badgeClass = 'p3h-badge-mbook-closed';
    } else if (parts.length > 0) {
      categoryKey = 'part_only';
      label =
        `${parts.length} Part Bill(s) (No Final)` +
        (mbookClosedNoFinalCount > 0 ? ' · M-Book Closed' : '');
      badgeClass = 'p3h-badge-part';
    } else if (drafts.length > 0) {
      categoryKey = 'nobill';
      label = 'Draft Bill Only';
      badgeClass = 'p3h-badge-nobill';
    } else if (cancelled.length > 0) {
      categoryKey = 'cancelled';
      label = 'Cancelled Bill Only';
      badgeClass = 'p3h-badge-cancelled';
    } else if (!hasEBillStage && !hasPostTenderStage) {
      categoryKey = 'dpr';
      label = 'DPR / Pre-Tender';
      badgeClass = 'p3h-badge-dpr';
    }

    const latestPool = billableActive.length ? billableActive : active.length ? active : allBills;
    const latestBill = pickLatestBill(latestPool);
    const activityNames = uniqArr(activities.map((a) => a.activityName).filter(Boolean));
    const activeOpenMbookActivities = nonArchivedActivities.filter(
      (a) => !a.isFinalized && a.isMbookOpen
    );

    return {
      scanned: true,
      categoryKey,
      label,
      badgeClass,
      hasAnyBills: allBills.length > 0,
      hasAnyBillsFetchFailed,
      allNonHelperDeactivated,
      hasFinal,
      isFullyFinalized,
      hasPartialFinal,
      hasAnyFinal,
      hasPart: parts.length > 0,
      hasPreFinal: preFinals.length > 0,
      hasCompositeFinal: workHasCompositeFinal,
      isCompositeWork,
      hasIndependentActivities,
      hasMbookClosedNoFinal: mbookClosedNoFinalCount > 0,
      mbookClosedNoFinalCount,
      isFullyManuallyArchived,
      hasAnyManualArchive,
      partCount: parts.length,
      preFinalCount: preFinals.length,
      finalCount: finals.length,
      draftCount: drafts.length,
      cancelledCount: cancelled.length,
      ebillCompCount,
      finalizedEBillCompCount,
      trackableCompCount,
      finalizedTrackableCompCount,
      totalActiveAmount,
      latestBill,
      components: analyzedComps,
      activities,
      activityNames,
      activeOpenMbookActivities,
    };
  }

  function summarizeWork(workRecord) {
    return analyzeWorkRecord(workRecord);
  }

  function getMissingFields(workRecord, summary) {
    const sum = summary || analyzeWorkRecord(workRecord);
    if (!workRecord || !sum.scanned) {
      return { isIncomplete: true, missing: ['Not Scanned'], needsV3Upgrade: true };
    }
    const pd = workRecord.projectDetails;
    if (!pd || !pd.fetchedAt) {
      return { isIncomplete: true, missing: ['Project Details'], needsV3Upgrade: true };
    }

    const missing = [];
    const needsV3Upgrade = !pd.extractorVersion || pd.extractorVersion < EXTRACTOR_VERSION;
    if (needsV3Upgrade) missing.push('Needs Refresh (M-Book/Activities)');

    const comps = (sum.components || []).filter(
      (c) => !c.isHelper && !c.isDeactivated && !c.isDeactivatedDpr && !c.isManuallyArchived
    );
    if ((sum.allNonHelperDeactivated || comps.length === 0) && !needsV3Upgrade) {
      return { isIncomplete: false, missing: [], needsV3Upgrade: false };
    }

    if (!pd.constituency) missing.push('Constituency');
    if (!pd.periodText) missing.push('Period');

    const pastDpr =
      sum.categoryKey !== 'dpr' ||
      comps.some(
        (c) => c.hasPreTender || c.hasPostTender || c.hasSiteHandover || c.hasEmbook || c.hasEBillStage
      );
    if (pastDpr) {
      if (!pd.asNo) missing.push('AS No.');
      if (!pd.tsNo) missing.push('TS No.');
    }

    const hasExecutionStage =
      comps.some((c) => c.hasPostTender || c.hasSiteHandover || c.hasEmbook || c.hasEBillStage) ||
      sum.hasAnyBills;
    if (hasExecutionStage) {
      if (!(pd.contractor && pd.contractor.name)) missing.push('Contractor');
      if (!pd.shoDate) missing.push('SHO Date');
      if (pd.hasLoa && !pd.agreementNo && !pd.isUrgentPreAgreement) {
        missing.push('Agreement No.');
      }
    }

    const nonArchivedActivities = (sum.activities || []).filter((a) => !a.isManuallyArchived);
    if (nonArchivedActivities.length > 1) {
      const missingActDetails = nonArchivedActivities.some((a) => !a.details || !a.details.fetchedAt);
      if (missingActDetails) missing.push('Activity Details');
    }

    return {
      isIncomplete: missing.length > 0,
      missing,
      needsV3Upgrade,
    };
  }

  const workAnalyzerApi = Object.freeze({
    EXTRACTOR_VERSION,
    cleanSingleLine,
    parseInr,
    formatInr,
    uniqArr,
    isSafeKey,
    isTerminalBillStatus,
    parseDmyDate,
    formatDmyDate,
    normalizeDmyDate,
    toIsoDate,
    dmyToUtcMs,
    compareDmyDates,
    getTodayDmy,
    addCalendarPeriod,
    shiftDmyDays,
    formatPeriodText,
    computeEffectiveShoDate,
    computeCompletionDate,
    hasPositivePeriodTuple,
    resolveScheduleDates,
    computeScheduleStatus,
    parseNegotiatedRatePct,
    computeAdjustedTsAmount,
    computeFinancialStatus,
    computeWorkFinancialStatus,
    computePeriodProgress,
    pickLatestBill,
    extractActivityName,
    extractEstimateCode,
    isHelperActivity,
    getActivityKey,
    classifyBillKind,
    isCompositeFinalComponent,
    isCompositeFinalBill,
    analyzeWorkRecord,
    summarizeWork,
    getMissingFields,
  });

  const P3H = (globalScope.__P3H__ = globalScope.__P3H__ || {});
  P3H.workAnalyzer = workAnalyzerApi;

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = workAnalyzerApi;
  }
})(typeof window !== 'undefined' ? window : typeof self !== 'undefined' ? self : globalThis);
