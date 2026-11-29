/**
 * Unit tests for PRICE 3.0 Helper Chrome Extension (v2.1.0)
 * Zero external dependencies — runs under Node.js 24+.
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

// ---------------------------------------------------------------------------
// Minimal HTML -> DOM Shim for Testing Pure Portal Parsers in Node.js
// ---------------------------------------------------------------------------
class MiniElement {
  constructor(tagName, attrs = {}, parent = null) {
    this.tagName = tagName.toUpperCase();
    this.attrs = { ...attrs };
    this.parentElement = parent;
    this.children = [];
    this._textNodes = [];
  }

  get id() {
    return this.attrs.id || '';
  }

  get value() {
    return this.attrs.value !== undefined ? this.attrs.value : '';
  }

  set value(v) {
    this.attrs.value = String(v == null ? '' : v);
  }

  get className() {
    return this.attrs.class || '';
  }

  set className(v) {
    this.attrs.class = String(v == null ? '' : v);
  }

  get childElementCount() {
    return this.children.length;
  }

  get firstElementChild() {
    return this.children[0] || null;
  }

  get nextElementSibling() {
    if (!this.parentElement || !Array.isArray(this.parentElement.children)) return null;
    const siblings = this.parentElement.children;
    const idx = siblings.indexOf(this);
    return idx >= 0 && idx + 1 < siblings.length ? siblings[idx + 1] : null;
  }

  get disabled() {
    return this.hasAttribute('disabled');
  }

  getAttribute(name) {
    return Object.prototype.hasOwnProperty.call(this.attrs, name) ? this.attrs[name] : null;
  }

  setAttribute(name, val) {
    this.attrs[String(name).toLowerCase()] = String(val == null ? '' : val);
  }

  hasAttribute(name) {
    return Object.prototype.hasOwnProperty.call(this.attrs, name);
  }

  get textContent() {
    let out = '';
    const allParts = this._orderedParts || [];
    for (const p of allParts) {
      out += typeof p === 'string' ? p : p.textContent;
    }
    return out;
  }

  set textContent(v) {
    const s = String(v == null ? '' : v);
    this.children = [];
    this._orderedParts = s ? [s] : [];
  }

  get innerText() {
    return this.textContent;
  }

  get innerHTML() {
    const voidTags = new Set(['input', 'br', 'hr', 'img', 'meta', 'link']);
    const serializeNode = (el) => {
      const tag = String(el.tagName || '').toLowerCase();
      const attrPairs = Object.entries(el.attrs || {}).map(
        ([k, v]) => `${k}="${String(v).replace(/"/g, '&quot;')}"`
      );
      const open = attrPairs.length ? `<${tag} ${attrPairs.join(' ')}>` : `<${tag}>`;
      if (voidTags.has(tag)) return open;
      return `${open}${el.innerHTML}</${tag}>`;
    };
    let out = '';
    for (const p of this._orderedParts || []) {
      out += typeof p === 'string' ? p : serializeNode(p);
    }
    return out;
  }

  set innerHTML(html) {
    const parsed = parseMiniHtml(String(html || ''));
    this.children = [];
    this._orderedParts = [];
    for (const part of parsed._orderedParts || []) {
      if (typeof part === 'string') {
        this._orderedParts.push(part);
      } else if (part && typeof part === 'object') {
        part.parentElement = this;
        this.children.push(part);
        this._orderedParts.push(part);
      }
    }
  }

  appendChild(child) {
    if (child && typeof child === 'object') {
      if (child.parentElement) child.remove();
      child.parentElement = this;
      this.children.push(child);
      if (!this._orderedParts) this._orderedParts = [];
      this._orderedParts.push(child);
    }
    return child;
  }

  createElement(tag) {
    const el = new MiniElement(tag, {}, null);
    el._orderedParts = [];
    return el;
  }

  getElementById(id) {
    return this.querySelector('#' + String(id || ''));
  }

  contains(node) {
    if (node === this) return true;
    return this.children.some((c) => c.contains(node));
  }

  matches(selectorGroup) {
    return String(selectorGroup || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .some((sel) => matchesCompoundSelector(this, sel));
  }

  closest(selectorGroup) {
    const selectors = String(selectorGroup || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    let cur = this;
    while (cur) {
      if (selectors.some((sel) => matchesCompoundSelector(cur, sel))) return cur;
      cur = cur.parentElement;
    }
    return null;
  }

  cloneNode(deep) {
    const c = new MiniElement(this.tagName, this.attrs, null);
    c._orderedParts = [];
    for (const p of this._orderedParts || []) {
      if (typeof p === 'string') {
        c._orderedParts.push(p);
      } else if (deep) {
        const cc = p.cloneNode(true);
        cc.parentElement = c;
        c.children.push(cc);
        c._orderedParts.push(cc);
      }
    }
    return c;
  }

  remove() {
    if (!this.parentElement) return;
    this.parentElement.children = this.parentElement.children.filter((x) => x !== this);
    if (this.parentElement._orderedParts) {
      this.parentElement._orderedParts = this.parentElement._orderedParts.filter((x) => x !== this);
    }
  }

  querySelectorAll(selectorGroup) {
    const selectors = selectorGroup
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const out = [];
    const seen = new Set();
    const walk = (node) => {
      for (const ch of node.children) {
        if (selectors.some((sel) => matchesCompoundSelector(ch, sel))) {
          if (!seen.has(ch)) {
            seen.add(ch);
            out.push(ch);
          }
        }
        walk(ch);
      }
    };
    walk(this);
    return out;
  }

  querySelector(selectorGroup) {
    return this.querySelectorAll(selectorGroup)[0] || null;
  }
}

function decodeHtmlEntities(str) {
  return String(str == null ? '' : str)
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#(?:39|x27);/gi, "'")
    .replace(/&amp;/gi, '&');
}

function matchesSimpleSelector(el, sel) {
  let rem = sel.trim();
  if (!rem) return false;
  if (rem.includes(':not([type="hidden"])')) {
    if ((el.getAttribute('type') || '').toLowerCase() === 'hidden') return false;
    rem = rem.replace(':not([type="hidden"])', '');
  }
  const notClassMatches = [];
  rem = rem.replace(/:not\(\.([^)]+)\)/g, (_, clsName) => {
    notClassMatches.push(clsName);
    return '';
  });
  const attrMatches = [];
  rem = rem.replace(/\[([^\]]+)\]/g, (_, inner) => {
    attrMatches.push(inner);
    return '';
  });

  const parts = rem.split(/(?=[#.])/);
  for (const p of parts) {
    if (!p) continue;
    if (p.startsWith('#')) {
      if (el.id !== p.slice(1)) return false;
    } else if (p.startsWith('.')) {
      const cls = (el.className || '').split(/\s+/);
      if (!cls.includes(p.slice(1))) return false;
    } else {
      if (el.tagName !== p.toUpperCase()) return false;
    }
  }

  for (const nc of notClassMatches) {
    const cls = (el.className || '').split(/\s+/);
    if (cls.includes(nc)) return false;
  }

  for (const am of attrMatches) {
    const starEq = am.match(/^([a-zA-Z0-9_-]+)\*=["']?([^"']+)["']?$/);
    if (starEq) {
      const v = el.getAttribute(starEq[1]) || '';
      if (!v.includes(starEq[2])) return false;
      continue;
    }
    const caretEq = am.match(/^([a-zA-Z0-9_-]+)\^=["']?([^"']+)["']?$/);
    if (caretEq) {
      const v = el.getAttribute(caretEq[1]) || '';
      if (!v.startsWith(caretEq[2])) return false;
      continue;
    }
    const eq = am.match(/^([a-zA-Z0-9_-]+)=["']?([^"']+)["']?$/);
    if (eq) {
      if ((el.getAttribute(eq[1]) || '') !== eq[2]) return false;
      continue;
    }
    if (!el.hasAttribute(am)) return false;
  }
  return true;
}

function matchesCompoundSelector(el, sel) {
  const tokens = sel
    .trim()
    .replace(/\s*>\s*/g, ' > ')
    .split(/\s+/)
    .filter(Boolean);
  if (tokens.length === 0) return false;
  if (!matchesSimpleSelector(el, tokens[tokens.length - 1])) return false;
  let cur = el.parentElement;
  for (let i = tokens.length - 2; i >= 0; i--) {
    if (tokens[i] === '>') {
      i--;
      if (i < 0 || !cur || !matchesSimpleSelector(cur, tokens[i])) return false;
      cur = cur.parentElement;
      continue;
    }
    while (cur && !matchesSimpleSelector(cur, tokens[i])) {
      cur = cur.parentElement;
    }
    if (!cur) return false;
    cur = cur.parentElement;
  }
  return true;
}

function parseAttrs(attrStr) {
  const attrs = {};
  const re = /([a-zA-Z0-9_:-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;
  let m;
  while ((m = re.exec(attrStr)) !== null) {
    const name = m[1].toLowerCase();
    const val = m[2] !== undefined ? m[2] : m[3] !== undefined ? m[3] : m[4] !== undefined ? m[4] : '';
    attrs[name] = decodeHtmlEntities(val);
  }
  return attrs;
}

function parseMiniHtml(html) {
  const root = new MiniElement('DOCUMENT', {}, null);
  root._orderedParts = [];
  const stack = [root];
  const voidTags = new Set(['input', 'br', 'hr', 'img', 'meta', 'link']);
  const tokenRe = /<script[\s\S]*?<\/script>|<!--[\s\S]*?-->|<\/([a-zA-Z0-9]+)\s*>|<([a-zA-Z0-9]+)((?:\s+[^>]*)?)\s*(\/?)>|([^<]+)/gi;

  let m;
  while ((m = tokenRe.exec(html)) !== null) {
    const raw = m[0];
    if (raw.startsWith('<!--') || raw.toLowerCase().startsWith('<script')) continue;

    if (m[1]) {
      const closeTag = m[1].toUpperCase();
      for (let i = stack.length - 1; i >= 1; i--) {
        if (stack[i].tagName === closeTag) {
          stack.length = i;
          break;
        }
      }
    } else if (m[2]) {
      const tag = m[2].toLowerCase();
      const attrs = parseAttrs(m[3] || '');
      const selfClose = Boolean(m[4]) || voidTags.has(tag);
      const parent = stack[stack.length - 1];
      const el = new MiniElement(tag, attrs, parent);
      el._orderedParts = [];
      parent.children.push(el);
      parent._orderedParts.push(el);
      if (!selfClose) {
        stack.push(el);
      }
    } else if (m[5]) {
      const parent = stack[stack.length - 1];
      parent._orderedParts.push(decodeHtmlEntities(m[5]));
    }
  }
  root.body = root.querySelector('body') || root;
  return root;
}

globalThis.DOMParser = class {
  parseFromString(html) {
    return parseMiniHtml(html);
  }
};

// Load extension modules in exact manifest order
const db = require('../db.js');
const extractor = require('../extractor.js');
const register = require('../register.js');
const reBatch = require('../re-batch.js');
const overlay = require('../overlay.js');

// ---------------------------------------------------------------------------
// 1. SHO Rule, Calendar -1 Day Completion Date & Extension Schedule Tests
// ---------------------------------------------------------------------------
{
  // Case A: Agreement 14/10/2026, Signed 30-10-2026 -> Deemed 24-10-2026 (10th day unchanged)
  const sho1 = extractor.computeEffectiveShoDate({
    agreementDate: '14/10/2026',
    contractorSignedDate: '30-10-2026',
  });
  assert.equal(sho1.deemedShoDate, '24-10-2026');
  assert.equal(sho1.shoDate, '24-10-2026');
  assert.equal(sho1.shoSource, undefined); // Req 5: SHO mode removed

  // Completion excludes last/anniversary day: 24-10-2026 + 6m - 1d => 23-04-2027
  assert.equal(
    extractor.computeCompletionDate(sho1.shoDate, { years: 0, months: 6, days: 0 }),
    '23-04-2027'
  );
  assert.equal(extractor.computeCompletionDate('01-01-2026', { months: 1 }), '31-01-2026');
  assert.equal(extractor.computeCompletionDate('01-01-2026', { years: 1 }), '31-12-2026');
  assert.equal(extractor.computeCompletionDate('24-08-2026', { months: 1 }), '23-09-2026');
  assert.equal(extractor.computeCompletionDate('07-08-2024', { years: 1, months: 6 }), '06-02-2026');
  assert.equal(extractor.computeCompletionDate('10-08-2026', { days: 1 }), '10-08-2026');

  // Case B: Agreement 03/08/2026, Signed 10-08-2026 -> Contractor Signed 10-08-2026
  const sho2 = extractor.computeEffectiveShoDate({
    agreementDate: '03-08-2026',
    contractorSignedDate: '10-08-2026',
  });
  assert.equal(sho2.deemedShoDate, '13-08-2026');
  assert.equal(sho2.shoDate, '10-08-2026');
  assert.equal(sho2.shoSource, undefined);

  // Exact calendar addition edge cases
  assert.equal(extractor.addCalendarPeriod('31-01-2026', { months: 1 }), '28-02-2026');
  assert.equal(extractor.addCalendarPeriod('31-01-2024', { months: 1 }), '29-02-2024');
  assert.equal(extractor.addCalendarPeriod('29-02-2024', { years: 1 }), '28-02-2025');

  // Urgent work without Agreement/History falls back strictly to Site Handover WCA card date
  const shoUrgent = extractor.computeEffectiveShoDate({
    agreementDate: '',
    contractorSignedDate: '',
    wcaShoDate: '24.08.2026',
  });
  assert.equal(shoUrgent.shoDate, '24-08-2026');
  assert.equal(shoUrgent.shoSource, undefined);

  // Sign pending within 10 days -> empty SHO
  const shoPendingWithin = extractor.computeEffectiveShoDate({
    agreementDate: '15-11-2026',
    contractorSignedDate: '',
    referenceTodayDmy: '20-11-2026',
  });
  assert.equal(shoPendingWithin.shoDate, '');
  assert.equal(shoPendingWithin.shoSource, undefined);

  // Schedule status respects extendedCompletionDate
  const schedExt = extractor.computeScheduleStatus('31-08-2026', false, '22-11-2026', '31-12-2026');
  assert.equal(schedExt.key, 'ongoing');
  assert.equal(schedExt.isExtended, true);
  assert.equal(schedExt.effectiveDate, '31-12-2026');
  assert.equal(schedExt.label, 'Due in 39d (Ext)');
}

// ---------------------------------------------------------------------------
// 2. HTML Parsers against Live PRICE 3.0 Fixtures (107175/2021, 14166/2026, 1846/2023)
// ---------------------------------------------------------------------------
{
  // A. Composite Retendered Work (1846/2023) — Last Tender + cwEstId precedence
  const compositeMenuHtml = `
    <ul id="pt-side-menu-full">
      <li>
        <span>Construction of New Building Phase2</span>
        <ul>
          <li>
            <span>Composite Civil Work[PWD/BLDG/EST/1846/2023_9_1_1]</span>
            <ul>
              <li><a onclick="call_basicestimation('tok', '2335025666')">DPR</a></li>
              <li><a onclick="callsbd('tok', '242371')">pre-Tender1</a></li>
              <li><a onclick="callloa_cw('tok', '243304', '2335025666')">Letter of Acceptance</a></li>
              <li><a onclick="callsbd('tok', '243762')">pre-Tender2</a></li>
              <li><a onclick="callloa_cw('tok', '243832', '2335025666')">Letter of Acceptance</a></li>
              <li><a onclick="callpricehandover('tok', '2624712777')">Site Handover</a></li>
              <li><a onclick="callembook('2319515')">eMbook</a></li>
              <li><a onclick="callebill('2319497')">e-Bills</a></li>
            </ul>
          </li>
          <li>
            <span>Composite Primary Component[PWD/BLDG/EST/1846/2023_5_1_1]</span>
            <ul>
              <li><a onclick="call_basicestimation('tok', '231173001')">DPR</a></li>
            </ul>
          </li>
          <li>
            <span>Composite Final Component[PWD/BLDG/EST/1846/2023_23_2_1]</span>
            <ul>
              <li><a onclick="call_basicestimation('tok', '247464430')">DPR</a></li>
              <li><a onclick="callsbd('tok', '242371')">pre-Tender1</a></li>
              <li><a onclick="callloa_cw('tok', '243304', '247464430')">Letter of Acceptance</a></li>
              <li><a onclick="callsbd('tok', '243762')">pre-Tender2</a></li>
              <li><a onclick="callloa_cw('tok', '243832', '247464430')">Letter of Acceptance</a></li>
              <li><a onclick="callpricehandover('tok', '2624712777')">Site Handover</a></li>
              <li><a onclick="callembook('243299')">eMbook</a></li>
              <li><a onclick="callebill('243217')">e-Bills</a></li>
            </ul>
          </li>
        </ul>
      </li>
    </ul>
  `;
  const compStruct = extractor.parseSideMenuStructure(parseMiniHtml(compositeMenuHtml));
  assert.equal(compStruct.hasCompositeFinal, true);
  assert.equal(compStruct.anchorComponent.activityName, 'Composite Final Component');
  assert.equal(compStruct.components.find((c) => c.activityName === 'Composite Primary Component').isHelper, true);

  const compIds = extractor.parseSideMenuIds(parseMiniHtml(compositeMenuHtml));
  assert.equal(compIds.handoverEstId, '2624712777');
  assert.equal(compIds.primarySbdId, '243762'); // last pre-Tender first!
  assert.deepEqual(compIds.sbdIds, ['243762', '242371']);
  assert.equal(compIds.primaryLoa.posttenderid, '243832'); // last LOA first!

  // loa.pro cwEstId precedence over sub-component estId
  const loaHtmlComposite = `
    <a id="agreement_tab" onclick="eagreement('tok','243832','23029701847','243299','2624712777','243217')">EAgreement</a>
    <script>function eagreement(){ var params={ cwEstId:'2624712777' }; }</script>
  `;
  const eagParams = extractor.parseLoaEagreementParams(loaHtmlComposite, {
    posttenderid: '243832',
    cwEstId: '2335025666',
  });
  assert.equal(eagParams.cwEstId, '2624712777');
  assert.equal(eagParams.estmainid, '243217');

  assert.equal(extractor.isPortalErrorHtml('Oops! Something went wrong...'), true);
  assert.equal(extractor.isPortalErrorHtml('Page Exception'), true);
  assert.equal(extractor.isPortalErrorHtml('Ajax Exception'), true);
  assert.equal(extractor.isPortalErrorHtml(loaHtmlComposite), false);

  // B. Multi-activity Urgent Work (14166/2026)
  const urgentMenuHtml = `
    <ul id="pt-side-menu-full">
      <li>
        <span>works at Rest House Aranmula</span>
        <ul>
          <li>
            <span>General Electrical Work[PWD/BLDG/EST/14166/2026_6_1_1]</span>
            <ul>
              <li><a onclick="call_basicestimation('tok','2640822562')">DPR</a></li>
              <li><a onclick="callsbd('tok','2611821')">pre-Tender1</a></li>
              <li><a onclick="callposttender('tok','2611821')">post-Tender1</a>
                <ul>
                  <li><a onclick="callpricehandover('tok','2640822562')">Site Handover</a></li>
                  <li><a onclick="callembook('2615591')">eMbook</a></li>
                  <li><a onclick="callebill('2615630')">e-Bills</a></li>
                </ul>
              </li>
            </ul>
          </li>
          <li>
            <span>Electrical AC Work[PWD/BLDG/EST/14166/2026_13_1_1]</span>
            <ul>
              <li><a onclick="call_basicestimation('tok','2689022557')">DPR</a></li>
              <li><a onclick="callsbd('tok','2611820')">pre-Tender1</a></li>
              <li><a onclick="callposttender('tok','2611820')">post-Tender1</a>
                <ul>
                  <li><a onclick="callpricehandover('tok','2689022557')">Site Handover</a></li>
                  <li><a onclick="callembook('2615592')">eMbook</a></li>
                </ul>
              </li>
            </ul>
          </li>
        </ul>
      </li>
    </ul>
  `;
  const urgentStruct = extractor.parseSideMenuStructure(parseMiniHtml(urgentMenuHtml));
  assert.equal(urgentStruct.components.length, 2);
  assert.equal(urgentStruct.components[0].activityName, 'General Electrical Work');
  assert.equal(urgentStruct.components[0].hasEBillStage, true);
  assert.equal(urgentStruct.components[1].activityName, 'Electrical AC Work');
  assert.equal(urgentStruct.components[1].hasEBillStage, false);
  assert.equal(urgentStruct.components[1].hasEmbook, true);
  assert.deepEqual(urgentStruct.components[1].postTenderSbdIds, ['2611820']);

  // Negotiated Rate + PostTender IDs + Bidder View (without LOA)
  const negRateHtml = `
    <table id="pt-specifications1">
      <thead><tr><th>No</th><th>Bidder</th><th>Estimate PAC</th><th>LMR PAC</th><th>Current SoR PAC</th><th>Quoted Rate (%)</th><th>Quoted PAC</th><th>Remarks</th><th>Negotiated Rate (%)</th><th>Negotiated PAC</th><th>Status</th></tr></thead>
      <tbody>
        <tr><td>1</td><td>XAVIER JOSEPH(BBAPJ6071J)</td><td>0</td><td>0</td><td>0</td><td>0</td><td>0</td><td><b>LQI</b></td><td>(+)0</td><td>0</td><td><i class="fa fa-check-circle pt-c-teal me-1"></i></td></tr>
      </tbody>
    </table>
  `;
  const negRes = extractor.parseNegotiatedRateHtml(negRateHtml);
  assert.equal(negRes.contractorName, 'XAVIER JOSEPH');
  assert.equal(negRes.contractorPan, 'BBAPJ6071J');
  assert.equal(negRes.negotiatedRate, '(+)0');

  const ptMainHtml = `<input type="hidden" id="sbdid" name="sbdid1" value="2611821"><input type="hidden" id="ptid" name="ptid1" value="2611002">`;
  const ptIds = extractor.parsePostTenderIdsHtml(ptMainHtml);
  assert.deepEqual(ptIds, { ptid: '2611002', sbdid: '2611821' });

  const bidderHtml = `
    <table id="pd-attachment-table">
      <thead><tr><th>No</th><th>PAN Number</th><th>Bidder Name</th><th>e-mail Id</th><th>Mobile No</th><th>Applicant Type</th><th>Is LCC</th></tr></thead>
      <tbody>
        <tr><td>1</td><td>BBAPJ6071J</td><td>XAVIER JOSEPH</td><td>jobyjoseph55555@gmail.com</td><td>9048696154</td><td>INDIVIDUAL APPLICANT</td><td>No</td></tr>
      </tbody>
    </table>
  `;
  const bidderRes = extractor.parseBidderViewHtml(bidderHtml, 'BBAPJ6071J', 'XAVIER JOSEPH');
  assert.equal(bidderRes.mobile, '9048696154');
  assert.equal(bidderRes.email, 'jobyjoseph55555@gmail.com');

  // C. work_component_analysis.pro & mbook_view.pro (M-Book Closed & SHO Date isolation)
  const wcaClosedHtml = `
    <div class="container-fluid">
      <h5 class="bg-grey p-2 mt-2">Site Handover</h5>
      <div class="row mb-2"><div class="col-md-6"><label>Closed On :</label></div><div class="col-md-6"><b>24-08-2026</b></div></div>
      <div class="row mb-2"><div class="col-md-6"><label>Status :</label></div><div class="col-md-6"><b>Closed</b></div></div>
    </div>
    <div class="container-fluid">
      <h5 class="bg-grey p-2 mt-2">MBook</h5>
      <div class="row mb-2"><div class="col-md-6"><label>Initiated On :</label></div><div class="col-md-6"><b>20-09-2022</b></div></div>
      <div class="row mb-2"><div class="col-md-6"><label>Current Stage :</label></div><div class="col-md-6"><b>eMBook Pending with AE</b></div></div>
      <div class="row mb-2"><div class="col-md-6"><label>Status :</label></div><div class="col-md-6"><b>Closed</b></div></div>
    </div>
  `;
  const wcaParsed = extractor.parseWorkComponentAnalysisHtml(wcaClosedHtml);
  assert.equal(wcaParsed.mbookStatus, 'Closed');
  assert.equal(wcaParsed.wcaShoDate, '24-08-2026');
  assert.equal(wcaParsed.mbookCurrentStage, 'eMBook Pending with AE');

  assert.equal(
    extractor.parseMbookViewClosedHtml('<a onclick="activate_mbook(\'22097319279\')">ACTIVATE MBOOK</a>'),
    true
  );
  assert.equal(extractor.parseMbookViewClosedHtml('<table id="pt-specifications"></table>'), false);

  // Verify Tender Opening Date never enters parseTsFromHandoverHtml / SHO
  const handoverPageWithTenderDate = `
    <table>
      <tr><td>Technical Sanction Number :</td><td><b>14236/2021-2022</b></td></tr>
      <tr><td>Technical Sanction Date :</td><td><b>19-01-2022</b></td></tr>
      <tr><td>Tender Opening Date :</td><td><b>20-01-2022</b></td></tr>
      <tr><td>Agreed PAC :</td><td><b>28375.00</b></td></tr>
    </table>
  `;
  const phParsed = extractor.parseTsFromHandoverHtml(handoverPageWithTenderDate);
  assert.equal(phParsed.tsNo, '14236/2021-2022');
  assert.equal(phParsed.shoDate, undefined);

  // D. Period & Work Priority
  const periodUrgentHtml = `
    <select id="durationYear"><option value="-1">Year</option></select>
    <select id="durationMonth"><option value="1" selected>1</option></select>
    <select id="durationDay"><option value="-1">Day</option></select>
    <select id="workPriorityCode"><option value="3" selected>Urgent Works - VVIP</option></select>
    <select id="workExecutionCode"><option value="2" selected>Quotation</option></select>
  `;
  const pUrgent = extractor.parsePeriodHtml(periodUrgentHtml);
  assert.equal(pUrgent.periodMonths, 1);
  assert.equal(pUrgent.workPriority, 'Urgent Works - VVIP');
  assert.equal(pUrgent.workExecutionMode, 'Quotation');
}

// ---------------------------------------------------------------------------
// 3. M-Book Closed Classification, Missing Fields & Archival Rules
// ---------------------------------------------------------------------------
{
  const completePd = {
    fetchedAt: '2026-11-22T00:00:00Z',
    extractorVersion: 3,
    constituency: 'KONNI',
    asNo: 'AS/10/2025',
    tsNo: 'TS/20/2025',
    periodText: '6 Months',
    shoDate: '10-08-2026',
    contractor: { name: 'ALPHA BUILDERS' },
  };

  // M-Book Closed (without final bill) — PWD/BLDG/FL/107175/2021 pattern
  const w107175 = {
    fileId: '2112638107176',
    fileNumber: 'PWD/BLDG/FL/107175/2021',
    components: [
      {
        estmainid: '21939051',
        hasEBillStage: true,
        hasEmbook: true,
        componentLabel: 'Electrical Lift Work[PWD/BLDG/EST/107175/2021_15_1_1]',
        mbookStatus: 'Closed',
        bills: [],
      },
    ],
    projectDetails: { ...completePd, hasLoa: true, agreementNo: '10/2022' },
  };
  const sum107175 = extractor.analyzeWorkRecord(w107175);
  assert.equal(sum107175.categoryKey, 'mbook_closed_no_final');
  assert.equal(sum107175.label, 'M-Book Closed (No Final Bill)');
  assert.equal(sum107175.hasMbookClosedNoFinal, true);
  assert.equal(sum107175.hasAnyBills, false);
  assert.equal(db.isWorkArchivable(w107175, sum107175), false);

  // Multi-activity 14166/2026: Act 1 Final (Pending) + Act 2 M-Book Closed (No e-Bill stage)
  const w14166 = {
    fileId: '2661614167',
    fileNumber: 'PWD/BLDG/FL/14166/2026',
    components: [
      {
        estmainid: '2615630',
        hasEBillStage: true,
        hasEmbook: true,
        hasPostTender: true,
        componentLabel: 'General Electrical Work[PWD/BLDG/EST/14166/2026_6_1_1]',
        mbookStatus: 'Closed',
        bills: [{ billTypeAndNo: 'PWD/BLDG/EB/14166/2026_6_1_1_Final', status: 'Pending', grandTotal: '314452' }],
        details: { ...completePd, isUrgentPreAgreement: true, hasLoa: false },
      },
      {
        estmainid: null,
        hasEBillStage: false,
        hasEmbook: true,
        hasPostTender: true,
        componentLabel: 'Electrical AC Work[PWD/BLDG/EST/14166/2026_13_1_1]',
        mbookStatus: 'Closed',
        bills: [],
        details: { ...completePd, tsNo: '', isUrgentPreAgreement: true, hasLoa: false },
      },
    ],
    projectDetails: { ...completePd, isUrgentPreAgreement: true, hasLoa: false },
  };
  const sum14166 = extractor.analyzeWorkRecord(w14166);
  assert.equal(sum14166.hasAnyFinal, true);
  assert.equal(sum14166.isFullyFinalized, false);
  assert.equal(sum14166.hasFinal, false); // Work is NOT finalized until all trackable activities are finalized
  assert.equal(sum14166.categoryKey, 'partial_final');
  assert.equal(sum14166.hasMbookClosedNoFinal, true);
  assert.deepEqual(sum14166.activityNames, ['General Electrical Work', 'Electrical AC Work']);
  assert.match(sum14166.label, /Partial Final \(1\/2\).*1 M-Book Closed/);
  assert.equal(db.isWorkArchivable(w14166, sum14166), false);
  assert.equal(extractor.getMissingFields(w14166, sum14166).isIncomplete, false); // Urgent pre-agreement doesn't fail on missing Agreement No

  // Archival requires v3 extractor AND complete core fields
  const mkFinal = (pdOverride) => ({
    fileId: '101',
    fileNumber: 'PWD/BLDG/FL/101/2025',
    components: [
      {
        estmainid: '55',
        hasEBillStage: true,
        componentLabel: 'General Electrical Work[EST/101]',
        bills: [{ billTypeAndNo: 'First & Final', status: 'Submitted to EMILI', grandTotal: '100000' }],
      },
    ],
    projectDetails: { ...completePd, ...pdOverride },
  });

  const wArchOk = mkFinal({});
  assert.equal(db.isWorkArchivable(wArchOk, extractor.analyzeWorkRecord(wArchOk)), true);

  const wPreV3 = mkFinal({ extractorVersion: undefined });
  assert.equal(db.isWorkArchivable(wPreV3, extractor.analyzeWorkRecord(wPreV3)), false);
  assert.equal(extractor.getMissingFields(wPreV3).isIncomplete, true);

  const wMissingCore = mkFinal({ asNo: '', shoDate: '' });
  assert.equal(db.isWorkArchivable(wMissingCore, extractor.analyzeWorkRecord(wMissingCore)), false);
  const mf = extractor.getMissingFields(wMissingCore);
  assert.equal(mf.isIncomplete, true);
  assert.ok(mf.missing.includes('AS No.'));
  assert.ok(mf.missing.includes('SHO Date'));

  // Non-destructive merge preserves userData and existing metadata
  const existingRec = {
    ...wArchOk,
    userData: {
      workStatus: 'Work Completed',
      physicalProgress: 100,
      extensions: [{ order: 1, extendedDate: '31-12-2026', fineAmount: 2500 }],
      updatedAt: '2026-11-22T01:00:00Z',
    },
  };
  const blankIncoming = {
    ...wArchOk,
    projectDetails: {
      fetchedAt: '2026-11-22T02:00:00Z',
      extractorVersion: 3,
      constituency: '',
      asNo: '',
      tsNo: '',
      shoDate: '',
      contractor: { name: '' },
    },
  };
  const merged = db.mergeImportedRecord(existingRec, blankIncoming);
  assert.equal(merged.projectDetails.constituency, 'KONNI');
  assert.equal(merged.projectDetails.asNo, 'AS/10/2025');
  assert.equal(merged.userData.workStatus, 'Work Completed');
  assert.equal(merged.userData.physicalProgress, 100);
  assert.equal(merged.userData.extensions.length, 1);
}

// ---------------------------------------------------------------------------
// 4. Extensions, Progress, Privacy Defaults, Activity Filtering & Reports
// ---------------------------------------------------------------------------
{
  // Privacy & v2.3 Defaults: Contractor Phone, PAN, Email, Bill Status hidden by default;
  // Combined workDetails & agreementNoDate in PWD standard order; Schedule Status & Physical Progress kept
  assert.equal(register.COLUMN_PRESETS.standard.includes('contractorMobile'), false);
  assert.equal(register.COLUMN_PRESETS.standard.includes('contractorPan'), false);
  assert.equal(register.COLUMN_PRESETS.standard.includes('contractorEmail'), false);
  assert.equal(register.COLUMN_PRESETS.standard.includes('billCategory'), false);
  assert.equal(register.COLUMN_PRESETS.standard.includes('shoSource'), false);
  assert.equal(register.COLUMN_PRESETS.agreement_schedule.includes('contractorMobile'), false);
  assert.equal(register.COLUMN_PRESETS.agreement_schedule.includes('contractorEmail'), false);
  assert.equal(register.COLUMN_PRESETS.agreement_schedule.includes('shoSource'), false);
  assert.equal(register.COLUMN_PRESETS.sanctions.includes('contractorPan'), false);
  assert.equal(register.COLUMN_PRESETS.sanctions.includes('contractorEmail'), false);
  assert.equal(register.COLUMN_PRESETS.sanctions.includes('billCategory'), false);
  assert.equal(register.COLUMNS.some((c) => c.key === 'shoSource'), false);
  assert.equal(register.COLUMNS.find((c) => c.key === 'totalActiveAmount').label, 'Financial Status');
  assert.deepEqual(register.COLUMN_PRESETS.standard, [
    'slNo',
    'workDetails',
    'constituency',
    'asNoDate',
    'tsNoDate',
    'agreementNoDate',
    'agreedPac',
    'contractorName',
    'shoDate',
    'periodText',
    'completionDate',
    'extendedCompletionDate',
    'scheduleStatus',
    'workStatus',
    'physicalProgress',
    'totalActiveAmount',
  ]);
  assert.ok(register.COLUMN_PRESETS.standard.includes('workDetails'));
  assert.ok(register.COLUMN_PRESETS.standard.includes('agreementNoDate'));
  assert.ok(register.COLUMN_PRESETS.standard.includes('scheduleStatus'));
  assert.ok(register.COLUMN_PRESETS.standard.includes('physicalProgress'));
  assert.ok(register.COLUMN_PRESETS.standard.includes('totalActiveAmount'));
  assert.ok(register.COLUMN_PRESETS.standard.includes('asNoDate'));
  assert.ok(register.COLUMN_PRESETS.standard.includes('tsNoDate'));
  assert.ok(register.COLUMN_PRESETS.standard.includes('extendedCompletionDate'));
  assert.ok(register.COLUMN_PRESETS.standard.includes('workStatus'));

  const rawWorks = [
    {
      fileId: '1',
      fileNumber: 'PWD/BLDG/FL/1/2026',
      subject: 'Work A (2 Extensions)',
      components: [
        {
          estmainid: '1',
          hasEBillStage: true,
          componentLabel: 'General Electrical Work[EST/1]',
          mbookStatus: 'Active',
          bills: [],
        },
      ],
      projectDetails: {
        fetchedAt: '2026-11-22T00:00:00Z',
        extractorVersion: 3,
        constituency: 'ARANMULA',
        asNo: 'AS/1',
        asDate: '15-01-2026',
        tsNo: 'TS/1',
        tsDate: '20-01-2026',
        agreementNo: '10/2026',
        agreementDate: '20-02-2026',
        agreedPac: '500000',
        contractor: { name: 'ALPHA BUILDERS', mobile: '9991112223', pan: 'ABCDE1234F' },
        periodYears: 0,
        periodMonths: 6,
        periodDays: 0,
        periodText: '6 Months',
        shoDate: '25-02-2026',
      },
      userData: {
        workStatus: 'In Progress',
        physicalProgress: 65,
        extensions: [
          { order: 1, extendedDate: '30-09-2026', fineAmount: 1000, orderNo: 'EXT/1' },
          { order: 2, extendedDate: '31-12-2026', fineAmount: 2500, orderNo: 'EXT/2' },
        ],
      },
    },
    {
      fileId: '2',
      fileNumber: 'PWD/BLDG/FL/2/2026',
      subject: 'Work B (Multi-Activity + M-Book Closed)',
      components: [
        {
          estmainid: '2',
          hasEBillStage: true,
          componentLabel: 'General Electrical Work[EST/2A]',
          mbookStatus: 'Closed',
          bills: [{ billTypeAndNo: 'Final', status: 'Pending', grandTotal: '200000' }],
          details: { asNo: 'AS/2A', asDate: '10-12-2025', tsNo: 'TS/2A', tsDate: '12-12-2025' },
        },
        {
          estmainid: null,
          hasEBillStage: false,
          hasEmbook: true,
          componentLabel: 'Electrical AC Work[EST/2B]',
          mbookStatus: 'Closed',
          bills: [],
          details: { asNo: 'AS/2B', asDate: '15-12-2025' },
        },
      ],
      projectDetails: {
        fetchedAt: '2026-11-22T00:00:00Z',
        extractorVersion: 3,
        constituency: 'KONNI',
        asNo: 'AS/2',
        asDate: '10-12-2025',
        tsNo: 'TS/2',
        tsDate: '12-12-2025',
        agreedPac: '1200000',
        contractor: { name: 'BETA ELECTRICALS', mobile: '8881112223', pan: 'ZZZZZ9999Z' },
        periodYears: 0,
        periodMonths: 3,
        periodDays: 0,
        periodText: '3 Months',
        shoDate: '10-01-2026',
      },
      userData: {
        workStatus: 'Testing & Commissioning',
        physicalProgress: 0,
        extensions: [{ order: 1, extendedDate: '30-11-2026', fineAmount: 500 }],
      },
    },
  ];

  const rows = rawWorks.map((w, i) => register.buildRegisterRow(w, i, '22-11-2026'));

  // Completion date uses -1 day rule
  assert.equal(rows[0].completionDate, '24-08-2026'); // 25-02-2026 + 6m - 1d
  assert.equal(rows[1].completionDate, '09-04-2026'); // 10-01-2026 + 3m - 1d

  // Extensions, fines, and progress
  assert.equal(rows[0].extendedCompletionDate, '31-12-2026');
  assert.equal(rows[0].extensionOrder, 2);
  assert.equal(rows[0].extensionFine, 3500);
  assert.equal(rows[0].workStatus, 'In Progress');
  assert.equal(rows[0].physicalProgress, 65);
  assert.equal(rows[0].scheduleStatusKey, 'ongoing'); // extended date is 31-12-2026 > 22-11-2026
  assert.equal(rows[0].asNoDateText, 'AS/1 (15-01-2026)');

  // Sorting by extendedCompletionDate ascending -> 30-11-2026 before 31-12-2026
  const sortExt = register.sortRegisterRows(rows, 'extendedCompletionDate', 'asc');
  assert.deepEqual(
    sortExt.map((r) => r.fileNumber),
    ['PWD/BLDG/FL/2/2026', 'PWD/BLDG/FL/1/2026']
  );

  // Sorting by physicalProgress ascending -> 0% sorts BEFORE 65%
  const sortProg = register.sortRegisterRows(rows, 'physicalProgress', 'asc');
  assert.deepEqual(
    sortProg.map((r) => r.physicalProgress),
    [0, 65]
  );

  // Filtering by activity & mbook_closed_no_final
  const acRows = register.filterRegisterRows(rows, { activity: 'Electrical AC Work' });
  assert.deepEqual(
    acRows.map((r) => r.fileNumber),
    ['PWD/BLDG/FL/2/2026']
  );
  const mbookClosedRows = register.filterRegisterRows(rows, {
    billCategory: 'mbook_closed_no_final',
  });
  assert.deepEqual(
    mbookClosedRows.map((r) => r.fileNumber),
    ['PWD/BLDG/FL/2/2026']
  );

  // Report HTML: grouped AS/TS, Contractor PAN/Mobile omitted when not selected,
  // expandable activity rows included WITHOUT double-counting totals!
  const reportHtml = register.buildReportHtml({
    title: 'V2.1 Activity Report',
    rows,
    selectedKeys: [
      'slNo',
      'fileNumber',
      'subject',
      'asNoDate',
      'tsNoDate',
      'agreedPac',
      'contractorName',
      'extendedCompletionDate',
      'workStatus',
      'physicalProgress',
    ],
    filterSummary: 'All Works',
    sortSummary: 'Default',
    includeActivities: true,
    activityFilter: 'all',
  });
  assert.ok(reportHtml.includes('V2.1 Activity Report'));
  assert.ok(reportHtml.includes('AS/1'));
  assert.ok(reportHtml.includes('15-01-2026'));
  assert.ok(reportHtml.includes('↳ Electrical AC Work'));
  assert.ok(!reportHtml.includes('9991112223')); // Phone hidden unless selected
  assert.ok(!reportHtml.includes('ABCDE1234F')); // PAN hidden unless selected
  // Total Agreed PAC = 5,00,000 + 12,00,000 = 17,00,000.00 (child activity rows MUST NOT double count!)
  assert.ok(reportHtml.includes('₹17,00,000.00'));
}

// ---------------------------------------------------------------------------
// 5. v2.2.0: 14166/2026 Partial-Final Non-Composite Fix & DPR Stub Handling
// ---------------------------------------------------------------------------
{
  const completePd = {
    fetchedAt: '2026-11-22T00:00:00Z',
    extractorVersion: 3,
    constituency: 'ARANMULA',
    asNo: 'AS/14166',
    tsNo: 'TS/14166',
    tsAmount: '400000',
    periodYears: 0,
    periodMonths: 1,
    periodDays: 0,
    periodText: '1 Month',
    shoDate: '20-08-2026',
    contractor: { name: 'XAVIER JOSEPH' },
    isUrgentPreAgreement: true,
    hasLoa: false,
  };

  // Real 14166/2026 after Act 1 Final Bill is terminally submitted to EMILI while Act 2 has active M-Book
  const w14166EmiliAct1 = {
    fileId: '2661614167',
    fileNumber: 'PWD/BLDG/FL/14166/2026',
    subject: 'VVIP Visit - Rest House Aranmula',
    components: [
      {
        estmainid: '2615630',
        hasEBillStage: true,
        hasEmbook: true,
        hasPostTender: true,
        componentLabel: 'General Electrical Work[PWD/BLDG/EST/14166/2026_6_1_1]',
        mbookStatus: 'Closed',
        bills: [
          {
            billTypeAndNo: 'PWD/BLDG/EB/14166/2026_6_1_1_Final',
            status: 'Submitted to EMILI',
            grandTotal: '314452',
          },
        ],
        details: { ...completePd, tsAmount: '350000', negotiatedRate: '(-)0' },
      },
      {
        estmainid: null,
        hasEBillStage: false,
        hasEmbook: true,
        hasPostTender: true,
        mbookActivityId: '2615592',
        componentLabel: 'Electrical AC Work[PWD/BLDG/EST/14166/2026_13_1_1]',
        mbookStatus: 'Active',
        bills: [],
        details: { ...completePd, tsAmount: '250000', shoDate: '01-11-2026', periodMonths: 1, periodText: '1 Month' },
      },
    ],
    projectDetails: completePd,
  };

  const sum14166 = extractor.analyzeWorkRecord(w14166EmiliAct1);
  assert.equal(sum14166.trackableCompCount, 2);
  assert.equal(sum14166.finalizedTrackableCompCount, 1);
  assert.equal(sum14166.isFullyFinalized, false);
  assert.equal(sum14166.hasPartialFinal, true);
  assert.equal(sum14166.hasFinal, false);
  assert.equal(sum14166.categoryKey, 'partial_final');
  assert.equal(sum14166.label, 'Partial Final (1/2)');
  // MUST NOT auto-archive while Electrical AC Work is unfinalized!
  assert.equal(db.isWorkArchivable(w14166EmiliAct1, sum14166), false);

  // Activity-wise scope routing: Active shows ONLY Electrical AC Work; Finalized/EMILI shows General Electrical Work
  const activeActRows = register.buildActivityRegisterRows([w14166EmiliAct1], 'active', '22-11-2026');
  assert.equal(activeActRows.length, 1);
  assert.equal(activeActRows[0].activityName, 'Electrical AC Work');
  assert.equal(activeActRows[0].isMbookOpen, true);

  const archActRows = register.buildActivityRegisterRows([w14166EmiliAct1], 'archived', '22-11-2026');
  assert.equal(archActRows.length, 1);
  assert.equal(archActRows[0].activityName, 'General Electrical Work');

  // DPR-only superseded stub (e.g., 11051/2024 _6_1_1) does NOT block auto-archival of finalized execution activity
  const w11051 = {
    fileId: '11051',
    fileNumber: 'PWD/BLDG/FL/11051/2024',
    components: [
      {
        estmainid: '9001',
        hasEBillStage: true,
        hasEmbook: true,
        componentLabel: 'General Electrical Work[PWD/BLDG/EST/11051/2024_6_2_1]',
        mbookStatus: 'Closed',
        bills: [{ billTypeAndNo: '1-Final', status: 'Submitted to EMILI', grandTotal: '120000' }],
      },
      {
        estmainid: null,
        hasEBillStage: false,
        hasEmbook: false,
        hasPostTender: false,
        hasPreTender: false,
        componentLabel: 'General Electrical Work[PWD/BLDG/EST/11051/2024_6_1_1]',
        stageName: 'DPR',
        bills: [],
      },
    ],
    projectDetails: { ...completePd, hasLoa: true, agreementNo: '50/2024' },
  };
  const sum11051 = extractor.analyzeWorkRecord(w11051);
  assert.equal(sum11051.trackableCompCount, 1);
  assert.equal(sum11051.isFullyFinalized, true);
  assert.equal(db.isWorkArchivable(w11051, sum11051), true);
}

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

  // I. MV3 Origin Isolation manifest validation
  const extDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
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
    'db.js',
    'extractor.js',
    'register.js',
    're-batch.js',
    'overlay.js',
  ]);

  // J. Background Service Worker RPC origin & method allowlist enforcement in vm context
  const vm = require('node:vm');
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
  swSandbox.importScripts = (...files) => {
    for (const f of files) {
      vm.runInContext(fs.readFileSync(path.join(extDir, f), 'utf8'), swSandbox, {
        filename: f,
      });
    }
  };
  vm.runInContext(
    fs.readFileSync(path.join(extDir, 'background.js'), 'utf8'),
    swSandbox,
    { filename: 'background.js' }
  );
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

  // F. In-memory IndexedDB verification of db.putWorksBatch({ returnRecords: true }) + background.js RPC
  const createMockIndexedDb = () => {
    const storesData = { active_works: new Map(), archived_works: new Map(), settings: new Map() };
    const mkReq = (fn) => {
      const req = { result: undefined, error: null, onsuccess: null, onerror: null };
      queueMicrotask(() => {
        try {
          req.result = fn();
          if (typeof req.onsuccess === 'function') req.onsuccess({ target: req });
        } catch (err) {
          req.error = err;
          if (typeof req.onerror === 'function') req.onerror({ target: req });
        }
      });
      return req;
    };
    return {
      open: () => {
        const req = {
          result: null,
          error: null,
          onupgradeneeded: null,
          onblocked: null,
          onsuccess: null,
          onerror: null,
        };
        const dbConn = {
          objectStoreNames: { contains: () => true },
          onversionchange: null,
          onclose: null,
          close: () => {},
          transaction: (storeNames) => {
            const names = Array.isArray(storeNames) ? storeNames : [storeNames];
            const tx = { oncomplete: null, onerror: null, onabort: null };
            let pending = 0;
            const scheduleComplete = () => {
              pending++;
              queueMicrotask(() => {
                pending--;
                if (pending === 0 && typeof tx.oncomplete === 'function') tx.oncomplete();
              });
            };
            tx.objectStore = (name) => {
              if (!names.includes(name)) throw new Error('Unknown store: ' + name);
              const map = storesData[name];
              const keyPath = name === 'settings' ? 'key' : 'fileId';
              return {
                get: (k) => {
                  scheduleComplete();
                  return mkReq(() => map.get(String(k)));
                },
                put: (val) => {
                  scheduleComplete();
                  return mkReq(() => {
                    map.set(String(val[keyPath]), val);
                    return val[keyPath];
                  });
                },
                delete: (k) => {
                  scheduleComplete();
                  return mkReq(() => map.delete(String(k)));
                },
                getAll: () => {
                  scheduleComplete();
                  return mkReq(() => Array.from(map.values()));
                },
                count: () => {
                  scheduleComplete();
                  return mkReq(() => map.size);
                },
                index: (idxName) => ({
                  count: (val) => {
                    scheduleComplete();
                    return mkReq(() => Array.from(map.values()).filter((r) => r[idxName] === val).length);
                  },
                  getAll: (val) => {
                    scheduleComplete();
                    return mkReq(() => Array.from(map.values()).filter((r) => r[idxName] === val));
                  },
                }),
              };
            };
            return tx;
          },
        };
        queueMicrotask(() => {
          req.result = dbConn;
          if (typeof req.onsuccess === 'function') req.onsuccess({ target: req });
        });
        return req;
      },
    };
  };

  const extDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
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
      vm.runInContext(fs.readFileSync(path.join(extDir, f), 'utf8'), swSandbox2, { filename: f });
    }
  };
  vm.runInContext(fs.readFileSync(path.join(extDir, 'background.js'), 'utf8'), swSandbox2, {
    filename: 'background.js',
  });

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
}

// ---------------------------------------------------------------------------
// 12. UI Cleanup, Multi-Component Detail Isolation (14166/2026) & Stage Removal
// ---------------------------------------------------------------------------
{
  const fs = require('node:fs');
  const path = require('node:path');
  const { fileURLToPath } = require('node:url');

  // Req 1: Clean scan progress messages & absence of batch/rate/token jargon
  const msg1 = overlay.formatScanProgressMessage({
    startIndex: 0,
    sliceCount: 6,
    total: 50,
    firstFileNumber: 'PWD/BLDG/FL/14166/2026',
    processed: 0,
    batchSize: 6,
    elapsedSec: 0,
  });
  assert.equal(msg1, 'Scanning 1–6/50: PWD/BLDG/FL/14166/2026...');
  assert.equal(/batch|works\/s|works\/sec|×|token/i.test(msg1), false);

  const msg2 = overlay.formatScanProgressMessage({
    startIndex: 6,
    sliceCount: 6,
    total: 50,
    firstFileNumber: 'PWD/BLDG/FL/14166/2026',
    processed: 6,
    batchSize: 6,
    elapsedSec: 5,
  });
  assert.equal(msg2, 'Scanning 7–12/50 (~37s left): PWD/BLDG/FL/14166/2026...');
  assert.equal(/batch|works\/s|works\/sec|×|token/i.test(msg2), false);

  const extDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const overlaySrc = fs.readFileSync(path.join(extDir, 'overlay.js'), 'utf8');
  assert.equal(overlaySrc.includes('works/s'), false);
  assert.equal(overlaySrc.includes('× batch'), false);
  assert.equal(overlaySrc.includes('(token protected)'), false);
  assert.equal(overlaySrc.includes('Fast Batch'), false);
  assert.equal(overlaySrc.includes('Turbo Batch'), false);
  assert.equal(overlaySrc.includes('Safe Sequential'), false);

  // Req 2 & Req 3: PWD/BLDG/FL/14166/2026 multi-component isolation & no "Stage:" clutter
  const comp1Pd = {
    fetchedAt: '2026-11-22T00:00:00Z',
    extractorVersion: 3,
    constituency: 'ARANMULA',
    parliamentConstituency: 'PATHANAMTHITTA',
    asNo: 'AS/14166/1',
    asDate: '10-08-2026',
    tsNo: 'TS/14166/1',
    tsDate: '12-08-2026',
    tsAmount: '350000',
    agreedPac: '314452',
    negotiatedRate: '(+)0',
    contractor: { name: 'XAVIER JOSEPH', mobile: '9048696154' },
    periodYears: 0,
    periodMonths: 1,
    periodDays: 0,
    periodText: '1 Month',
    shoDate: '24-08-2026',
    isUrgentPreAgreement: true,
    hasLoa: false,
  };
  const comp2Pd = {
    fetchedAt: '2026-11-22T00:00:00Z',
    extractorVersion: 3,
    constituency: 'ARANMULA',
    parliamentConstituency: 'PATHANAMTHITTA',
    asNo: 'AS/14166/2',
    asDate: '15-08-2026',
    tsNo: '',
    tsDate: '',
    tsAmount: '',
    agreedPac: '',
    negotiatedRate: '',
    contractor: { name: 'AC TECH CORP' },
    periodYears: 0,
    periodMonths: 0,
    periodDays: 0,
    periodText: '',
    shoDate: '',
    isUrgentPreAgreement: true,
    hasLoa: false,
  };
  const w14166Split = {
    fileId: '2661614167',
    fileNumber: 'PWD/BLDG/FL/14166/2026',
    subject: 'VVIP Visit - Rest House Aranmula',
    components: [
      {
        estmainid: '2615630',
        hasEBillStage: true,
        hasEmbook: true,
        hasPostTender: true,
        componentLabel: 'General Electrical Work[PWD/BLDG/EST/14166/2026_6_1_1]',
        mbookStatus: 'Closed',
        wcaStage: 'eMBook Pending with AE | Activate eMBook to AE | EST TS AE level | For TS Estimate',
        bills: [
          {
            billTypeAndNo: 'PWD/BLDG/EB/14166/2026_6_1_1_Final',
            status: 'Pending',
            grandTotal: '314452',
          },
        ],
        details: comp1Pd,
      },
      {
        estmainid: null,
        hasEBillStage: false,
        hasEmbook: true,
        hasPostTender: true,
        componentLabel: 'Electrical AC Work[PWD/BLDG/EST/14166/2026_13_1_1]',
        mbookStatus: 'Active',
        wcaStage: 'eMBook Pending with AE | Activate eMBook to AE | EST TS AE level | For TS Estimate',
        bills: [],
        details: comp2Pd,
      },
    ],
    projectDetails: { ...comp1Pd },
  };
  const sum14166Split = extractor.analyzeWorkRecord(w14166Split);
  assert.equal(sum14166Split.hasIndependentActivities, true);

  // hasIndependentActivities is false for single-component & single-group composite works
  const wSingle = {
    fileId: '107175',
    fileNumber: 'PWD/BLDG/FL/107175/2021',
    components: [
      {
        estmainid: '21939051',
        hasEBillStage: true,
        componentLabel: 'Electrical Lift Work[PWD/BLDG/EST/107175/2021_15_1_1]',
        wcaStage: 'eMBook Pending with AE | Activate eMBook to AE | EST TS AE level | For TS Estimate',
        bills: [],
        details: comp1Pd,
      },
    ],
    projectDetails: comp1Pd,
  };
  const sumSingle = extractor.analyzeWorkRecord(wSingle);
  assert.equal(sumSingle.hasIndependentActivities, false);

  const wCompSingleGroup = {
    fileId: '1846',
    fileNumber: 'PWD/BLDG/FL/1846/2023',
    components: [
      {
        estmainid: '101',
        hasEBillStage: true,
        workGroup: 'Phase 2',
        componentLabel: 'Composite Civil Work[EST/1846_9_1_1]',
        bills: [],
        details: comp1Pd,
      },
      {
        estmainid: '102',
        hasEBillStage: true,
        workGroup: 'Phase 2',
        componentLabel: 'Composite Electrical Work[EST/1846_17_1_1]',
        bills: [],
        details: comp1Pd,
      },
      {
        estmainid: '103',
        hasEBillStage: true,
        workGroup: 'Phase 2',
        componentLabel: 'Composite Final Component[EST/1846_23_2_1]',
        bills: [],
        details: comp1Pd,
      },
    ],
    projectDetails: comp1Pd,
  };
  const sumCompSingleGroup = extractor.analyzeWorkRecord(wCompSingleGroup);
  assert.equal(sumCompSingleGroup.isCompositeWork, true);
  assert.equal(sumCompSingleGroup.hasIndependentActivities, false);

  // Drawer top card shows Project Overview WITHOUT Component 1 details
  const overviewHtml = overlay.renderProjectDetailsCard(w14166Split, sum14166Split);
  assert.ok(overviewHtml.includes('Project Overview'));
  assert.ok(overviewHtml.includes('ARANMULA'));
  assert.ok(overviewHtml.includes('2 Activities'));
  assert.equal(overviewHtml.includes('TS/14166/1'), false);
  assert.equal(overviewHtml.includes('XAVIER JOSEPH'), false);
  assert.equal(overviewHtml.includes('24-08-2026'), false);
  assert.equal(overviewHtml.includes('23-09-2026'), false);

  // Drawer component cards render concerned activity's own details cleanly & omit Stage: clutter
  const cardsHtml = overlay.renderComponentCardsHtml(w14166Split, sum14166Split);
  const splitCards = cardsHtml.split('<div class="p3h-comp-card">').slice(1);
  assert.equal(splitCards.length, 2);
  assert.ok(splitCards[0].includes('AS/14166/1'));
  assert.ok(splitCards[0].includes('TS/14166/1'));
  assert.ok(splitCards[0].includes('XAVIER JOSEPH'));
  assert.ok(splitCards[0].includes('24-08-2026'));
  assert.ok(splitCards[0].includes('23-09-2026'));

  assert.ok(splitCards[1].includes('AS/14166/2'));
  assert.ok(splitCards[1].includes('AC TECH CORP'));
  assert.equal(splitCards[1].includes('AS/14166/1'), false);
  assert.equal(splitCards[1].includes('TS/14166/1'), false);
  assert.equal(splitCards[1].includes('XAVIER JOSEPH'), false);
  assert.equal(splitCards[1].includes('24-08-2026'), false);
  assert.equal(splitCards[1].includes('23-09-2026'), false);

  for (const html of [cardsHtml, overlay.renderComponentCardsHtml(wSingle, sumSingle)]) {
    assert.equal(html.includes('Stage:'), false);
    assert.equal(html.includes('eMBook Pending with AE'), false);
    assert.equal(html.includes('Activate eMBook to AE'), false);
    assert.equal(html.includes('EST TS AE level'), false);
    assert.equal(html.includes('For TS Estimate'), false);
  }

  // Register isolation for Activity-wise & File-wise views
  const actRows14166 = register.buildActivityRegisterRows([w14166Split], 'all', '22-11-2026');
  assert.equal(actRows14166.length, 2);
  assert.equal(actRows14166[1].activityName, 'Electrical AC Work');
  assert.equal(actRows14166[1].asNo, 'AS/14166/2');
  assert.equal(actRows14166[1].tsNo, '');
  assert.equal(actRows14166[1].periodText, '');
  assert.equal(actRows14166[1].shoDate, '');
  assert.equal(actRows14166[1].completionDate, '');
  assert.equal(actRows14166[1].contractorName, 'AC TECH CORP');

  const fileRow14166 = register.buildRegisterRow(w14166Split, 0, '22-11-2026');
  assert.equal(fileRow14166.hasSplitActivityDetails, true);
  assert.equal(fileRow14166.constituency, 'ARANMULA');
  assert.equal(fileRow14166.tsNo, '');
  assert.equal(fileRow14166.contractorName, '');
  assert.equal(fileRow14166.shoDate, '');
  assert.equal(fileRow14166.completionDate, '');
  assert.equal(fileRow14166.scheduleStatusLabel, 'Per Activity');
  assert.equal(fileRow14166.financialPct, null);

  // Deactivation detection via wcaStage still works internally
  const deactViaWca = extractor.analyzeWorkRecord({
    fileId: '991',
    fileNumber: 'PWD/BLDG/FL/991/2026',
    components: [
      {
        componentLabel: 'General Electrical Work[EST/991]',
        wcaStage: 'Deactivated',
        bills: [],
      },
    ],
    projectDetails: comp1Pd,
  });
  assert.equal(deactViaWca.components[0].isDeactivated, true);

  // Ongoing Works table row badges isolate per-component bills, financial %, and due dates
  const w14166BadgeTest = {
    ...w14166Split,
    components: [
      w14166Split.components[0],
      {
        ...w14166Split.components[1],
        details: {
          ...comp2Pd,
          periodYears: 0,
          periodMonths: 1,
          periodDays: 0,
          periodText: '1 Month',
          shoDate: '25-08-2026',
        },
      },
    ],
  };
  const sum14166Badge = extractor.analyzeWorkRecord(w14166BadgeTest);
  const badgeHtml = overlay.renderWorkRowBadgesHtml(w14166BadgeTest, sum14166Badge, '01-09-2026');
  const [topProjectHtml, actLinesSection = ''] = badgeHtml.split('<div class="p3h-comp-status-lines">');
  const actLineHtmls = actLinesSection.split('<div class="p3h-comp-status-line">').slice(1);
  assert.equal(actLineHtmls.length, 2);

  assert.ok(topProjectHtml.includes('Partial Final (1/2)'));
  assert.ok(topProjectHtml.includes('Bill Details'));
  assert.equal(topProjectHtml.includes('Pending'), false);
  assert.equal(topProjectHtml.includes('3,14,452.00'), false);
  assert.equal(topProjectHtml.includes('89.8%'), false);
  assert.equal(topProjectHtml.includes('23-09-2026'), false);
  assert.equal(topProjectHtml.includes('24-09-2026'), false);

  assert.ok(actLineHtmls[0].includes('General Electrical Work: Final (1)'));
  assert.ok(actLineHtmls[0].includes('Pending'));
  assert.ok(actLineHtmls[0].includes('₹3,14,452.00 (89.8%)'));
  assert.equal(actLineHtmls[0].includes('24-09-2026'), false);

  assert.ok(actLineHtmls[1].includes('Electrical AC Work:'));
  assert.ok(actLineHtmls[1].includes('24-09-2026'));
  assert.equal(actLineHtmls[1].includes('Pending'), false);
  assert.equal(actLineHtmls[1].includes('3,14,452.00'), false);
  assert.equal(actLineHtmls[1].includes('23-09-2026'), false);

  // Pagination scroll reset: scrollWorksTableToTop blurs paginate focus, resets scrollBody, and scrolls to toolbar
  const origWin = globalThis.window;
  const origDoc = globalThis.document;
  try {
    let blurred = false;
    let scrolledArgs = null;
    const paginateBtn = {
      closest: (sel) => (sel === '.dataTables_paginate' ? {} : null),
      blur: () => {
        blurred = true;
      },
    };
    const scrollBody = {
      scrollTop: 420,
      scrollHeight: 1200,
      clientHeight: 400,
    };
    const toolbarEl = {
      parentElement: null,
      getBoundingClientRect: () => ({ top: -480 }),
    };
    const mockTable = {
      closest: (sel) => (sel === '.dataTables_scrollBody' ? scrollBody : null),
    };
    globalThis.document = {
      activeElement: paginateBtn,
      body: {},
      documentElement: {},
      getElementById: (id) => (id === 'p3h-toolbar' ? toolbarEl : null),
    };
    globalThis.window = {
      scrollY: 1000,
      getComputedStyle: () => ({ overflowY: 'visible' }),
      scrollTo: (opts) => {
        scrolledArgs = opts;
      },
    };
    overlay.scrollWorksTableToTop(mockTable);
    assert.equal(blurred, true);
    assert.equal(scrollBody.scrollTop, 0);
    assert.deepEqual(scrolledArgs, { top: 508, behavior: 'auto' });
  } finally {
    if (origWin === undefined) delete globalThis.window;
    else globalThis.window = origWin;
    if (origDoc === undefined) delete globalThis.document;
    else globalThis.document = origDoc;
  }

  // page-bridge.js emits p3h:dt:draw with pageChanged: true after page.dt -> draw.dt, and false on plain draw.dt
  const vm = require('node:vm');
  const bridgeListeners = {};
  const dispatchedEvents = [];
  const jqHandlers = {};
  const mockTableNode = { id: 'pt-file_table_list' };
  const mockDt = {
    rows: () => ({ nodes: () => ({ each: () => {} }) }),
  };
  const bridgeSandbox = {
    Symbol,
    Set,
    WeakMap,
    Array,
    JSON,
    String,
    Boolean,
    Number,
    Error,
    CustomEvent: class {
      constructor(type, init) {
        this.type = type;
        this.detail = init && init.detail;
      }
    },
    document: {
      querySelector: (sel) => (sel === '#pt-file_table_list' ? mockTableNode : null),
      querySelectorAll: () => [],
      getElementById: () => null,
      addEventListener: (name, fn) => {
        bridgeListeners[name] = fn;
      },
      dispatchEvent: (ev) => {
        dispatchedEvents.push(ev);
      },
    },
    window: {},
  };
  const jqFn = (el) => ({
    DataTable: () => mockDt,
    off: () => jqFn(el),
    on: (evName, fn) => {
      jqHandlers[evName] = fn;
      return jqFn(el);
    },
  });
  jqFn.fn = {
    dataTable: {
      isDataTable: () => true,
      ext: { search: [] },
    },
  };
  bridgeSandbox.window.jQuery = jqFn;
  vm.createContext(bridgeSandbox);
  vm.runInContext(fs.readFileSync(path.join(extDir, 'page-bridge.js'), 'utf8'), bridgeSandbox, {
    filename: 'page-bridge.js',
  });
  bridgeListeners['p3h:bridge:req']({
    detail: JSON.stringify({ id: 'b1', action: 'dt:ensure', payload: { selector: '#pt-file_table_list' } }),
  });
  const res1 = dispatchedEvents.find((e) => e.type === 'p3h:bridge:res');
  assert.ok(res1);
  assert.equal(JSON.parse(res1.detail).result.newlyBound, true);

  dispatchedEvents.length = 0;
  bridgeListeners['p3h:bridge:req']({
    detail: JSON.stringify({ id: 'b2', action: 'dt:ensure', payload: { selector: '#pt-file_table_list' } }),
  });
  const res2 = dispatchedEvents.find((e) => e.type === 'p3h:bridge:res');
  assert.ok(res2);
  assert.equal(JSON.parse(res2.detail).result.newlyBound, false);

  dispatchedEvents.length = 0;

  jqHandlers['page.dt.p3h']();
  jqHandlers['draw.dt.p3h']();
  const drawEv1 = dispatchedEvents.find((e) => e.type === 'p3h:dt:draw');
  assert.ok(drawEv1);
  assert.equal(JSON.parse(drawEv1.detail).pageChanged, true);

  dispatchedEvents.length = 0;
  jqHandlers['draw.dt.p3h']();
  const drawEv2 = dispatchedEvents.find((e) => e.type === 'p3h:dt:draw');
  assert.ok(drawEv2);
  assert.equal(JSON.parse(drawEv2.detail).pageChanged, false);
}

// ---------------------------------------------------------------------------
// 12. v2.5.0 RE Preparation Batch "To Be Executed" Manager & Page Bridge
// ---------------------------------------------------------------------------
{
  const fs = require('node:fs');
  const path = require('node:path');
  const { fileURLToPath } = require('node:url');
  const vm = require('node:vm');
  const extDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

  // A. Row-anchored extractReSpecItems against live 3-row-per-item PRICE 3.0 RE HTML + .bg-fix row
  const liveReHtml = `
    <div id="pt-parent">
      <div class="pt-left-est pt-left">
        <div class="pt-number-scroll">
          <div class="num-item">
            <a href="javascript:void(0)" onclick="re_change_heading('2535244712')" class="active">
              <input type="hidden" id="headorderNo2535244712" value="1">
              <b class="num">1</b>
              <span class="text">Repaires</span>
            </a>
            <input type="hidden" name="curheadid" id="curheadid" value="2535244712">
          </div>
          <div class="num-item">
            <a href="javascript:void(0)" onclick="re_change_heading('2610451513')" class="">
              <span class="text">Extra items</span>
            </a>
          </div>
        </div>
      </div>
      <div id="specView">
        <input type="hidden" id="isextraHead" value="false">
        <table id="pt-specifications">
          <tbody>
            <tr class="current-specification">
              <td colspan="4"><div class="sp-heading">Repaires</div></td>
            </tr>
            <!-- Item 1: Normal DSR -->
            <tr id="td-26523254105" class="pt-sp-top specSelect specSelect26523254105">
              <td class="text-center" onclick="re_to_be_executed(26523254105);">1</td>
              <td colspan="2" onclick="re_to_be_executed(26523254105);"><span class="sp-version">1.15.3</span></td>
              <td></td>
            </tr>
            <tr class="pt-sp-middle specSelect specSelect26523254105">
              <td rowspan="2"></td>
              <td colspan="3"><p class="sp-content">Rewiring for light point<br>Group C</p></td>
            </tr>
            <tr class="pt-sp-bottom text-end specSelect specSelect26523254105">
              <td><span>25.0</span> <span>point</span></td>
              <td><span>@ 1029.33</span></td>
              <td><span class="amount-single"><span class="ricon">₹</span>25733.25</span></td>
            </tr>
            <!-- Item 2: OD item with .bg-fix secondary row that would misalign bookmarklet index zip -->
            <tr id="td-25502958458" class="pt-sp-top specSelect specSelect25502958458 bg-fix">
              <td class="text-center" onclick="re_to_be_executed(25502958458);">2</td>
              <td colspan="2" onclick="re_to_be_executed(25502958458);"><span class="sp-version">OD167631/2025-2026</span></td>
              <td></td>
            </tr>
            <tr class="pt-sp-middle bg-fix specSelect specSelect25502958458">
              <td rowspan="3"></td>
              <td colspan="3"><p class="sp-content">Supply and fixing of LED light fitting</p></td>
            </tr>
            <tr class="pt-sp-bottom bg-fix specSelect specSelect25502958458">
              <td><span>11.0</span> <span>no</span></td>
              <td><span>@ 1754.45</span></td>
              <td><span class="amount-single"><span class="ricon">₹</span>19298.95</span></td>
            </tr>
            <tr class="pt-sp-bottom bg-fix specSelect specSelect25502958458">
              <td><span>2.0</span> <span>no</span></td>
              <td><span>@ 1500.00</span></td>
              <td><span class="amount-single"><span class="ricon">₹</span>3000.00</span></td>
            </tr>
            <!-- Item 3: Zero qty/amount item -->
            <tr id="td-25777971462" class="pt-sp-top specSelect specSelect25777971462">
              <td class="text-center" onclick="re_to_be_executed(25777971462);">3</td>
              <td colspan="2" onclick="re_to_be_executed(25777971462);"><span class="sp-version">OD170997/2025-2026</span></td>
              <td></td>
            </tr>
            <tr class="pt-sp-middle specSelect specSelect25777971462">
              <td rowspan="2"></td>
              <td colspan="3"><p class="sp-content">Zero quantity executed item</p></td>
            </tr>
            <tr class="pt-sp-bottom text-end specSelect specSelect25777971462">
              <td><span>0.0</span> <span>each</span></td>
              <td><span>@ 500.00</span></td>
              <td><span class="amount-single"><span class="ricon">₹</span>0.00</span></td>
            </tr>
            <!-- Item 4: Normal item AFTER .bg-fix item must keep exact amount & desc -->
            <tr id="td-252001035085" class="pt-sp-top specSelect specSelect252001035085">
              <td class="text-center" onclick="re_to_be_executed(252001035085);">4</td>
              <td colspan="2" onclick="re_to_be_executed(252001035085);"><span class="sp-version">OD186826/2025-2026</span></td>
              <td></td>
            </tr>
            <tr class="pt-sp-middle specSelect specSelect252001035085">
              <td rowspan="2"></td>
              <td colspan="3"><p class="sp-content">Post bg-fix item stays aligned</p></td>
            </tr>
            <tr class="pt-sp-bottom text-end specSelect specSelect252001035085">
              <td><span>1.0</span> <span>no</span></td>
              <td><span>@ 1601.64</span></td>
              <td><span class="amount-single"><span class="ricon">₹</span>1601.64</span></td>
            </tr>
          </tbody>
        </table>
      </div>
      <div id="pt-slide-right">
        <ul id="tabs">
          <li><a id="tobeexecuted" onclick="call_to_be_executed()">To Be Executed</a></li>
          <li class="pt-tab-right">
            <a id="user_address_button_delete" onclick="revised_estimation_Delete()">Delete</a>
          </li>
        </ul>
      </div>
    </div>
  `;
  const reDoc = parseMiniHtml(liveReHtml);
  assert.equal(reBatch.isReEditorPresent(reDoc), true);
  assert.equal(reBatch.isReEditorPresent(parseMiniHtml('<div><table id="pt-file_table_list"></table></div>')), false);

  const extracted = reBatch.extractReSpecItems(reDoc);
  assert.equal(extracted.headingName, 'Repaires');
  assert.equal(extracted.headId, '2535244712');
  assert.equal(extracted.isExtraHead, false);
  assert.equal(extracted.items.length, 4);

  assert.deepEqual(
    extracted.items.map((x) => ({
      slNo: x.slNo,
      headspecid: x.headspecid,
      specCode: x.specCode,
      qty: x.qty,
      amount: x.amount,
      isBgFix: x.isBgFix,
    })),
    [
      { slNo: '1', headspecid: '26523254105', specCode: '1.15.3', qty: 25, amount: 25733.25, isBgFix: false },
      { slNo: '2', headspecid: '25502958458', specCode: 'OD167631/2025-2026', qty: 11, amount: 19298.95, isBgFix: true },
      { slNo: '3', headspecid: '25777971462', specCode: 'OD170997/2025-2026', qty: 0, amount: 0, isBgFix: false },
      { slNo: '4', headspecid: '252001035085', specCode: 'OD186826/2025-2026', qty: 1, amount: 1601.64, isBgFix: false },
    ]
  );
  assert.equal(extracted.items[0].desc, 'Rewiring for light point | Group C');
  assert.equal(extracted.items[3].desc, 'Post bg-fix item stays aligned');

  // B. parseToBeExecutedHtml across all branches
  const tbeListHtml = `
    <form id="estimation_measurement">
      <input type="checkbox" id="estmeasureheaddetails" name="measurementcheckbox" value="all">
      <input type="checkbox" class="measurementcheckboxes" name="measurementcheckbox" value="9001">
      <input type="checkbox" class="measurementcheckboxes" name="measurementcheckbox" value="9002">
      <input type="checkbox" class="measurementcheckboxes" name="measurementcheckbox" value="9002">
      <input type="checkbox" class="measurementcheckboxes" name="measurementcheckbox" value="9003" disabled>
      <button class="pt-btn" onclick="save_re_to_be_executed(26523254105)">Save</button>
    </form>
  `;
  const pHas = reBatch.parseToBeExecutedHtml(tbeListHtml, '26523254105');
  assert.equal(pHas.kind, 'has_measurements');
  assert.deepEqual(pHas.measurementIds, ['9001', '9002']);
  assert.equal(pHas.count, 2);

  const pMismatch = reBatch.parseToBeExecutedHtml(tbeListHtml, '9999999');
  assert.equal(pMismatch.kind, 'error');
  assert.match(pMismatch.error, /mismatch/i);

  const pEmptyForm = reBatch.parseToBeExecutedHtml(
    `<form id="estimation_measurement"><input type="text" name="itemHeadDesc" value=""><button class="pt-popaddMeasureForm" onclick="save_re_to_be_executed(25777971462)">Save</button></form>`,
    '25777971462'
  );
  assert.equal(pEmptyForm.kind, 'empty');

  const pJsonEmpty = reBatch.parseToBeExecutedHtml(
    JSON.stringify({ token: 't2', busstatus: 'F', message: 'No measurements found' })
  );
  assert.equal(pJsonEmpty.kind, 'empty');

  const pJsonSession = reBatch.parseToBeExecutedHtml(JSON.stringify({ status: 'A' }));
  assert.equal(pJsonSession.kind, 'session_expired');

  const pPortalErr = reBatch.parseToBeExecutedHtml('<html><body>Oops! Something went wrong</body></html>');
  assert.equal(pPortalErr.kind, 'error');

  // C. parseDeleteReResponse across JSON and HTML responses
  const dOk = reBatch.parseDeleteReResponse(
    JSON.stringify({
      token: 't3',
      busstatus: 'T',
      message: 'Deleted Successfully',
      estheadspecid: '26523254105',
      headid: '2535244712',
      url: 'call_to_be_executed.pro',
    })
  );
  assert.equal(dOk.ok, true);
  assert.equal(dOk.headid, '2535244712');
  assert.equal(dOk.estheadspecid, '26523254105');

  assert.equal(
    reBatch.parseDeleteReResponse(JSON.stringify({ busstatus: 'F', message: 'Cannot delete' })).ok,
    false
  );
  assert.equal(
    reBatch.parseDeleteReResponse(JSON.stringify({ status: 'A' })).sessionExpired,
    true
  );
  assert.equal(
    reBatch.parseDeleteReResponse('<form id="estimation_measurement"><input name="itemHeadDesc"></form>').ok,
    true
  );
  assert.equal(
    reBatch.parseDeleteReResponse('<input type="checkbox" class="measurementcheckboxes" name="measurementcheckbox" value="9001">').ok,
    false
  );

  // D. Sequential scanItemsTbe & deleteItemsTbe (unscanned, cached, retry-cleared, stop, sessionExpired)
  {
    const scanCalls = [];
    let cancelScan = false;
    const scanRes = await reBatch.scanItemsTbe(extracted.items.slice(0, 3), {
      isCancelled: () => cancelScan,
      postForm: async (ep, params) => {
        scanCalls.push({ ep, params });
        if (params.headspecid === '26523254105') return tbeListHtml;
        if (params.headspecid === '25502958458') {
          cancelScan = true; // cancel right after item 2 returns so item 3 is skipped safely
          return `<form id="estimation_measurement"><input name="itemHeadDesc"></form>`;
        }
        return tbeListHtml;
      },
    });
    assert.equal(scanCalls.length, 2);
    assert.equal(scanRes.scanned, 2);
    assert.equal(scanRes.withTbe, 1);
    assert.equal(scanRes.empty, 1);
    assert.equal(scanRes.stopped, true);
    assert.equal(scanRes.resultsBySpecId.get('26523254105').count, 2);
    assert.equal(scanRes.resultsBySpecId.get('25502958458').kind, 'empty');

    // Session expired during scan halts immediately
    const scanExp = await reBatch.scanItemsTbe(extracted.items.slice(0, 2), {
      postForm: async () => {
        throw new Error('SESSION_EXPIRED');
      },
    });
    assert.equal(scanExp.sessionExpired, true);
    assert.equal(scanExp.errors, 1);
  }

  {
    // Unscanned delete: 2 POSTs for item with TBE, 1 POST + skipped for empty item
    const calls = [];
    const res1 = await reBatch.deleteItemsTbe([extracted.items[0], extracted.items[2]], {
      retryDelayMs: 0,
      postForm: async (ep, params) => {
        calls.push({ ep, params });
        if (ep === 'call_to_be_executed.pro') {
          return params.headspecid === '26523254105'
            ? tbeListHtml
            : `<form id="estimation_measurement"><input name="itemHeadDesc"></form>`;
        }
        if (ep === 'delete_re_to_be_executed.pro') {
          return JSON.stringify({
            busstatus: 'T',
            message: 'Deleted',
            estheadspecid: params.headspecid,
            headid: '2535244712',
          });
        }
        throw new Error('Unexpected endpoint ' + ep);
      },
    });
    assert.equal(calls.length, 3);
    assert.equal(calls[0].ep, 'call_to_be_executed.pro');
    assert.equal(calls[1].ep, 'delete_re_to_be_executed.pro');
    assert.equal(calls[1].params.colList, '9001,9002');
    assert.equal(calls[1].params.headspecid, '26523254105');
    assert.equal(calls[2].ep, 'call_to_be_executed.pro');
    assert.equal(res1.deleted, 1);
    assert.equal(res1.skipped, 1);
    assert.equal(res1.errors, 0);
    assert.equal(res1.lastHeadId, '2535244712');

    // Pre-scanned cached delete: 1 POST for item with cached TBE IDs, 0 POSTs for empty cached item
    const cachedCalls = [];
    const cachedMap = new Map([
      ['26523254105', ['9001', '9002']],
      ['25777971462', []],
    ]);
    const resCached = await reBatch.deleteItemsTbe([extracted.items[0], extracted.items[2]], {
      cachedIdsBySpecId: cachedMap,
      retryDelayMs: 0,
      postForm: async (ep, params) => {
        cachedCalls.push({ ep, params });
        return JSON.stringify({
          busstatus: 'T',
          message: 'Deleted',
          estheadspecid: params.headspecid,
          headid: '2535244712',
        });
      },
    });
    assert.equal(cachedCalls.length, 1);
    assert.equal(cachedCalls[0].ep, 'delete_re_to_be_executed.pro');
    assert.equal(cachedCalls[0].params.colList, '9001,9002');
    assert.equal(resCached.deleted, 1);
    assert.equal(resCached.skipped, 1);

    // Retry pass: pass 0 delete fails after server already deleted -> retry sees empty -> resolves as deleted!
    let pass0DeleteCalled = false;
    const retryCalls = [];
    const resRetry = await reBatch.deleteItemsTbe([extracted.items[0]], {
      cachedIdsBySpecId: new Map([['26523254105', ['9001']]]),
      maxRetries: 1,
      retryDelayMs: 0,
      postForm: async (ep, params) => {
        retryCalls.push(ep);
        if (ep === 'delete_re_to_be_executed.pro' && !pass0DeleteCalled) {
          pass0DeleteCalled = true;
          throw new Error('TIMEOUT');
        }
        if (ep === 'call_to_be_executed.pro') {
          return `<form id="estimation_measurement"><input name="itemHeadDesc"></form>`;
        }
        throw new Error('Unexpected call');
      },
    });
    assert.deepEqual(retryCalls, ['delete_re_to_be_executed.pro', 'call_to_be_executed.pro']);
    assert.equal(resRetry.deleted, 1);
    assert.equal(resRetry.errors, 0);
    assert.equal(resRetry.resultsBySpecId.get('26523254105').note, 'Verified cleared on retry');

    // Safe stop between items and immediate halt on SESSION_EXPIRED
    let cancelDel = false;
    const resStop = await reBatch.deleteItemsTbe([extracted.items[0], extracted.items[3]], {
      isCancelled: () => cancelDel,
      retryDelayMs: 0,
      postForm: async (ep, params) => {
        if (ep === 'call_to_be_executed.pro') return tbeListHtml;
        cancelDel = true;
        return JSON.stringify({ busstatus: 'T', headid: '2535244712', estheadspecid: params.headspecid });
      },
    });
    assert.equal(resStop.stopped, true);
    assert.equal(resStop.deleted, 1);
    assert.equal(resStop.resultsBySpecId.has('252001035085'), false);

    const resExp = await reBatch.deleteItemsTbe([extracted.items[0], extracted.items[3]], {
      retryDelayMs: 0,
      postForm: async () => {
        throw new Error('SESSION_EXPIRED');
      },
    });
    assert.equal(resExp.sessionExpired, true);
    assert.equal(resExp.errors, 1);
  }

  // E. page-bridge.js VM tests for re:getContext & re:refreshAfterDelete + zero window globals
  {
    const bridgeListeners = {};
    const dispatchedEvents = [];
    const calledOps = [];
    let formOpenFlag = '0';
    let hasHeadOrderNode = true;

    const reSandbox = {
      Symbol,
      Set,
      WeakMap,
      Array,
      JSON,
      String,
      Boolean,
      Number,
      Error,
      Promise,
      setTimeout,
      clearTimeout,
      setInterval,
      clearInterval,
      CustomEvent: class {
        constructor(type, init) {
          this.type = type;
          this.detail = init && init.detail;
        }
      },
      document: {
        querySelector: () => null,
        querySelectorAll: () => [],
        getElementById: (id) =>
          (id === 'headorderNo2535244712' || id === 'headorderNo2535244999') && hasHeadOrderNode
            ? { id }
            : null,
        addEventListener: (name, fn) => {
          bridgeListeners[name] = fn;
        },
        dispatchEvent: (ev) => {
          dispatchedEvents.push(ev);
          if (ev && ev.type === 'p3h:bridge:res' && typeof ev.detail === 'string') {
            try {
              const parsed = JSON.parse(ev.detail);
              const waiter = asyncWaiters.get(parsed.id);
              if (waiter) {
                asyncWaiters.delete(parsed.id);
                waiter(parsed);
              }
            } catch (_e) {
              // ignore non-JSON events
            }
          }
        },
      },
      window: {
        CURHEADID: '2535244712',
        SELTAB: 'AH',
        SELITEM: '26523254105',
        checkMeasurementTabExists: () => formOpenFlag,
        re_change_heading: (hid) => calledOps.push(['re_change_heading', hid]),
        call_left_spec_list: (hid, sid) => calledOps.push(['call_left_spec_list', hid, sid]),
      },
    };
    const asyncWaiters = new Map();
    vm.createContext(reSandbox);
    vm.runInContext(fs.readFileSync(path.join(extDir, 'page-bridge.js'), 'utf8'), reSandbox, {
      filename: 'page-bridge.js',
    });

    // Zero new globals added to sandbox.window
    assert.deepEqual(
      Object.keys(reSandbox.window).sort(),
      ['CURHEADID', 'SELITEM', 'SELTAB', 'call_left_spec_list', 'checkMeasurementTabExists', 're_change_heading']
    );

    const callBridge = (action, payload) => {
      dispatchedEvents.length = 0;
      bridgeListeners['p3h:bridge:req']({
        detail: JSON.stringify({ id: 'req1', action, payload }),
      });
      const ev = dispatchedEvents.find((e) => e.type === 'p3h:bridge:res');
      assert.ok(ev);
      return JSON.parse(ev.detail).result;
    };

    const ctx = callBridge('re:getContext', {});
    assert.deepEqual(ctx, {
      curHeadId: '2535244712',
      selTab: 'AH',
      selItem: '26523254105',
      gestId: '',
      estEditId: '',
      headOrderNo: '',
      hasMeasurementFormOpen: false,
      canRefreshHeading: true,
      canRefreshLeftList: true,
    });

    const refHeading = callBridge('re:refreshAfterDelete', { headId: '2535244712', lastHeadSpecId: '26523254105' });
    assert.deepEqual(refHeading, { refreshed: true, method: 're_change_heading', headId: '2535244712' });
    assert.deepEqual(calledOps, [['re_change_heading', '2535244712']]);

    // When measurement form is open -> falls back to call_left_spec_list
    calledOps.length = 0;
    formOpenFlag = '1';
    const refFallback1 = callBridge('re:refreshAfterDelete', { headId: '2535244712', lastHeadSpecId: '26523254105' });
    assert.deepEqual(refFallback1, { refreshed: true, method: 'call_left_spec_list', headId: '2535244712' });
    assert.deepEqual(calledOps, [['call_left_spec_list', '2535244712', '26523254105']]);

    // When #headorderNo<headId> is missing -> falls back to call_left_spec_list
    calledOps.length = 0;
    formOpenFlag = '0';
    hasHeadOrderNode = false;
    const refFallback2 = callBridge('re:refreshAfterDelete', { headId: '2535244712', lastHeadSpecId: '26523254105' });
    assert.deepEqual(refFallback2, { refreshed: true, method: 'call_left_spec_list', headId: '2535244712' });
    assert.deepEqual(calledOps, [['call_left_spec_list', '2535244712', '26523254105']]);

    // When SELTAB === 'AM' and re_to_be_executed exists -> fallback also refreshes active right-pane TBE list
    calledOps.length = 0;
    reSandbox.window.SELTAB = 'AM';
    reSandbox.window.re_to_be_executed = (sid) => calledOps.push(['re_to_be_executed', sid]);
    const refFallback3 = callBridge('re:refreshAfterDelete', { headId: '2535244712', lastHeadSpecId: '26523254105' });
    assert.deepEqual(refFallback3, { refreshed: true, method: 'call_left_spec_list', headId: '2535244712' });
    assert.deepEqual(calledOps, [
      ['call_left_spec_list', '2535244712', '26523254105'],
      ['re_to_be_executed', '26523254105'],
    ]);

    // Async re:switchHeading contract (measurement form guard + async CURHEADID settle + zero window globals)
    let asyncSeq = 0;
    const callBridgeAsync = (action, payload) => {
      const reqId = `async_req_${++asyncSeq}`;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          asyncWaiters.delete(reqId);
          reject(new Error(`Timed out waiting for bridge response (${action})`));
        }, 2000);
        asyncWaiters.set(reqId, (parsed) => {
          clearTimeout(timer);
          resolve(parsed);
        });
        bridgeListeners['p3h:bridge:req']({
          detail: JSON.stringify({ id: reqId, action, payload }),
        });
      });
    };

    calledOps.length = 0;
    formOpenFlag = '1';
    hasHeadOrderNode = true;
    const swBlockedEnvelope = await callBridgeAsync('re:switchHeading', { headId: '2535244999' });
    assert.equal(swBlockedEnvelope.ok, true);
    assert.equal(swBlockedEnvelope.result && swBlockedEnvelope.result.ok, false);
    assert.equal(swBlockedEnvelope.result && swBlockedEnvelope.result.reason, 'measurement_form_open');
    assert.equal(calledOps.length, 0);

    calledOps.length = 0;
    formOpenFlag = '0';
    reSandbox.window.CURHEADID = '2535244712';
    reSandbox.window.re_change_heading = (hid) => {
      calledOps.push(['re_change_heading', hid]);
      setTimeout(() => {
        reSandbox.window.CURHEADID = String(hid);
      }, 10);
    };
    const swOkEnvelope = await callBridgeAsync('re:switchHeading', { headId: '2535244999' });
    assert.equal(swOkEnvelope.ok, true);
    assert.deepEqual(swOkEnvelope.result, {
      ok: true,
      headId: '2535244999',
      curHeadId: '2535244999',
    });
    assert.deepEqual(calledOps, [['re_change_heading', '2535244999']]);
    assert.deepEqual(
      Object.keys(reSandbox.window).sort(),
      ['CURHEADID', 'SELITEM', 'SELTAB', 'call_left_spec_list', 'checkMeasurementTabExists', 're_change_heading', 're_to_be_executed']
    );
  }

  // F. Static MutationObserver exclusion checks in overlay.js & re-batch.js
  const overlaySrcCheck = fs.readFileSync(path.join(extDir, 'overlay.js'), 'utf8');
  const reBatchSrcCheck = fs.readFileSync(path.join(extDir, 're-batch.js'), 'utf8');
  for (const src of [overlaySrcCheck, reBatchSrcCheck]) {
    assert.ok(src.includes('#p3h-re-modal-overlay'));
    assert.ok(src.includes('#p3h-re-batch-btn'));
    assert.ok(src.includes('#p3h-re-helper-btn'));
    assert.ok(src.includes('.p3h-re-item-helper'));
  }
}

// ---------------------------------------------------------------------------
// 13. RE DPR & e-MBook Quantity Helper (PoC Live Fixtures: 93382/2021 RE 3)
// ---------------------------------------------------------------------------
{
  // A. Multi-activity RE Context Resolver (matches Electrical 17_1_1 vs Civil 9_1_1)
  const multiActivityReDoc = parseMiniHtml(`
    <div>
      <ul id="pt-side-menu-full">
        <li>
          <span>work</span>
          <ul>
            <li>
              <span>Composite Civil Work[PWD/BLDG/EST/93382/2021_9_1_1]</span>
              <ul>
                <li><a onclick="call_basicestimation('tok','233655521')">DPR</a></li>
                <li><a onclick="callembook('234143')">eMbook</a></li>
                <li><a onclick="callre('234181')">Revised Estimate</a></li>
              </ul>
            </li>
            <li>
              <span>Composite Electrical Work[PWD/BLDG/EST/93382/2021_17_1_1]</span>
              <ul>
                <li><a onclick="call_basicestimation('tok','237685685')">DPR</a></li>
                <li><a onclick="callembook('234144')">eMbook</a></li>
                <li><a onclick="callre('234307')">Revised Estimate</a></li>
              </ul>
            </li>
          </ul>
        </li>
      </ul>
      <div id="pt-heading">
        <h6 class="heading">[ PWD/BLDG/EST/93382/2021_17_1_1/RE 3 ] NABARD-Construction of New Block at FHC Koodal</h6>
      </div>
      <div id="pt-parent">
        <input type="hidden" id="estEditId" value="23021474307">
        <div class="pt-left-est">
          <div class="pt-number-scroll">
            <a onclick="re_change_heading('231119132')" class="active">
              <input type="hidden" id="headorderNo231119132" value="1">
              <b class="num">1</b><span class="text">Electrification</span>
            </a>
          </div>
        </div>
        <div id="specView">
          <input type="hidden" id="isextraHead" value="false">
          <table id="pt-specifications">
            <tbody>
              <tr class="current-specification"><td colspan="4"><div class="sp-heading">Electrification</div></td></tr>
              <tr id="td-23909194064" class="pt-sp-top specSelect specSelect23909194064">
                <td class="text-center" onclick="re_to_be_executed(23909194064);">1</td>
                <td colspan="2" onclick="re_to_be_executed(23909194064);"><span class="sp-version">1.10.3</span></td>
                <td></td>
              </tr>
              <tr class="pt-sp-middle specSelect specSelect23909194064">
                <td rowspan="2"></td>
                <td colspan="3"><p class="sp-content">Wiring for light point Group C</p><div class="pt-wz"></div></td>
              </tr>
              <tr class="pt-sp-bottom specSelect specSelect23909194064">
                <td><span>366.0</span> <span>point</span></td>
                <td><span>@ 1192.56</span></td>
                <td><span class="amount-single">₹436476.96</span></td>
              </tr>
            </tbody>
          </table>
        </div>
        <div id="pt-slide-right">
          <ul id="tabs">
            <li class="pt-tab-right">
              <a id="updateMeasurementsMbook" onclick="updateREMbookMeasurements('2685432619')">Sync</a>
            </li>
          </ul>
        </div>
      </div>
    </div>
  `);

  const reCtx = reBatch.resolveReWorkContext(multiActivityReDoc, {
    curHeadId: '231119132',
    selTab: 'AM',
    selItem: '23909194064',
    headOrderNo: '1',
    estEditId: '23021474307',
  });
  assert.equal(reCtx.reEstId, '2685432619');
  assert.equal(reCtx.estEditId, '23021474307');
  assert.equal(reCtx.headId, '231119132');
  assert.equal(reCtx.headOrderNo, '1');
  assert.equal(reCtx.baseEstimateCode, 'PWD/BLDG/EST/93382/2021_17_1_1');
  assert.equal(reCtx.activityId, '234144');
  assert.equal(reCtx.dprEstId, '237685685');
  assert.equal(reCtx.estMainId, '234307');
  assert.equal(reCtx.activityName, 'Composite Electrical Work');

  // B. 17-column Deviation Statement Parser (16-td bottom row due to rowspan=3)
  const devHtml = `
    <table id="pt-specifications">
      <thead>
        <tr><th rowspan="2">No</th><th colspan="3">Original Estimate</th></tr>
        <tr><th>Quantity</th><th>Rate</th><th>Amount</th></tr>
      </thead>
      <tbody>
        <tr><td colspan="17">Electrification</td></tr>
        <!-- Item 1: 1.10.3 doubled (183 + 183 = 366) -->
        <tr>
          <td rowspan="3">1</td><td>1.10.3</td><td>point</td>
          <td><a id="add23909194064" onclick="addRESpecRemark(23909194064)">Remark</a></td>
        </tr>
        <tr><td colspan="16">Wiring for light point Group C</td></tr>
        <tr>
          <td>183.000</td><td>1192.56</td><td>218238.48</td><td>N.A</td><td>N.A</td>
          <td>183.000</td><td>183.000</td><td>366.000</td><td>1192.56</td><td>436476.96</td>
          <td>0.00</td><td>-218238.48</td><td>N.A</td><td>N.A</td><td>N.A</td><td>100.00</td>
        </tr>
        <!-- Item 4: 1.11 no MBook yet (0 exec, 8 TBE) -->
        <tr>
          <td rowspan="3">4</td><td>1.11</td><td>point</td>
          <td><a id="add23307194047">Remark</a></td>
        </tr>
        <tr><td colspan="16">Wiring for twin control light point</td></tr>
        <tr>
          <td>8.000</td><td>1273.30</td><td>10186.40</td><td>N.A</td><td>N.A</td>
          <td>0.000</td><td>8.000</td><td>8.000</td><td>1273.30</td><td>10186.40</td>
          <td>0.00</td><td>0.00</td><td>N.A</td><td>N.A</td><td>N.A</td><td>0.00</td>
        </tr>
        <!-- Item 5: 90.3.10 negative deduction net MBook (5.6 exec) without #add icon (tests Sl/Code fallback) -->
        <tr>
          <td rowspan="3">5</td><td>90.3.10</td><td>each</td><td></td>
        </tr>
        <tr><td colspan="16">Extra H.G conduit down rod</td></tr>
        <tr>
          <td>61.000</td><td>236.33</td><td>14416.13</td><td>N.A</td><td>N.A</td>
          <td>5.600</td><td>61.000</td><td>66.600</td><td>236.33</td><td>15739.58</td>
          <td>0.00</td><td>-1323.45</td><td>N.A</td><td>N.A</td><td>N.A</td><td>9.18</td>
        </tr>
        <!-- Item 58: 90.16.1.6 with pending AE entries -->
        <tr>
          <td rowspan="3">58</td><td>90.16.1.6</td><td>metre</td>
          <td><a id="add23510194145">Remark</a></td>
        </tr>
        <tr><td colspan="16">Cable supply and drawing</td></tr>
        <tr>
          <td>250.000</td><td>100.00</td><td>25000.00</td><td>N.A</td><td>N.A</td>
          <td>62.000</td><td>250.000</td><td>312.000</td><td>100.00</td><td>31200.00</td>
          <td>0.00</td><td>-6200.00</td><td>N.A</td><td>N.A</td><td>N.A</td><td>24.80</td>
        </tr>
      </tbody>
    </table>
  `;
  const devParsed = reBatch.parseReDeviationStatementHtml(devHtml);
  assert.equal(devParsed.ok, true);
  assert.equal(devParsed.items.length, 4);
  assert.equal(devParsed.bySpecId.get('23909194064').dprQty, 183);
  assert.equal(devParsed.bySpecId.get('23909194064').reExecutedQty, 183);
  assert.equal(devParsed.bySpecId.get('23909194064').reTbeQty, 183);
  assert.equal(devParsed.bySpecId.get('23909194064').reTotalQty, 366);
  assert.equal(devParsed.bySlAndCode.get('5|90.3.10').reExecutedQty, 5.6);

  // C. e-MBook Spec Totals (#spectotal) & AE Pending Inbox (with deduplication & negative deduction)
  const mbHeadHtml = `
    <table id="pt-specifications">
      <tr><td><b id="spectotal23909194064">183.0</b></td></tr>
      <tr><td><b id="spectotal23534194048">5.6</b></td></tr>
      <tr><td><b id="spectotal23510194145">151.4</b></td></tr>
    </table>
  `;
  const mbTotalsParsed = reBatch.parseEmbookSpecTotalsHtml(mbHeadHtml);
  assert.equal(mbTotalsParsed.ok, true);
  assert.equal(mbTotalsParsed.totalsBySpecId.get('23909194064'), 183);
  assert.equal(mbTotalsParsed.totalsBySpecId.get('23534194048'), 5.6);
  assert.equal(mbTotalsParsed.totalsBySpecId.get('23510194145'), 151.4);

  const mbPendingHtml = `
    <table id="pt-specifications">
      <tr class="pt-sp-middle">
        <td colspan="5" onclick="selectSpec('head1'); callnewmeasurementright_pending('23510194145','234144','27001')">Item 58 entry 1</td>
      </tr>
      <tr><td colspan="3"><b>Total</b></td><td><b>90.00000</b></td><td><b>metre</b></td></tr>
      <!-- Duplicate entry ID should be deduplicated -->
      <tr class="pt-sp-middle">
        <td colspan="5" onclick="callnewmeasurementright_pending('23510194145','234144','27001')">Duplicate</td>
      </tr>
      <tr><td colspan="3"><b>Total</b></td><td><b>90.00000</b></td><td><b>metre</b></td></tr>
      <!-- Negative deduction pending entry on same item: 90 - 0.6 = 89.4 -->
      <tr class="pt-sp-middle">
        <td colspan="5" onclick="callnewmeasurementright_pending('23510194145','234144','27002')">Item 58 deduction</td>
      </tr>
      <tr><td colspan="3"><b>Total</b></td><td><b>-0.60000</b></td><td><b>metre</b></td></tr>
    </table>
  `;
  const mbPendParsed = reBatch.parseMbookPendingAeHtml(mbPendingHtml);
  assert.equal(mbPendParsed.ok, true);
  assert.deepEqual(mbPendParsed.pendingBySpecId.get('23510194145'), {
    pendingQty: 89.4,
    entryCount: 2,
  });

  // D. Fallback DPR parser (approvedEstimationView / showApprovedHeadSpecs)
  const dprHtml = `
    <table id="pt-specifications">
      <tr class="pt-sp-top specSelect specSelect23909194064" onclick="showApprovedMeasurementHeadingList('23909194064')">
        <td rowspan="3">1</td><td colspan="2">1.10.3</td><td></td>
      </tr>
      <tr class="pt-sp-middle specSelect specSelect23909194064"><td colspan="3">Desc</td></tr>
      <tr class="pt-sp-bottom specSelect specSelect23909194064">
        <td><span>183.000</span> <span>point</span></td><td><span>@ 1192.56</span></td><td>₹218238.48</td>
      </tr>
    </table>
  `;
  const dprParsed = reBatch.parseApprovedDprSpecsHtml(dprHtml);
  assert.equal(dprParsed.dprQtyBySpecId.get('23909194064'), 183);

  // E. buildReHelperRowModel & renderInlineHelperHtml
  const specItemsSample = [
    { slNo: '1', headspecid: '23909194064', specCode: '1.10.3', qty: 366 },
    { slNo: '4', headspecid: '23307194047', specCode: '1.11', qty: 8 },
    { slNo: '5', headspecid: '23534194048', specCode: '90.3.10', qty: 66.6 },
    { slNo: '58', headspecid: '23510194145', specCode: '90.16.1.6', qty: 312 },
  ];
  const helperModel = reBatch.buildReHelperRowModel(specItemsSample, {
    hasDevSource: true,
    hasMbookSource: true,
    devBySpecId: devParsed.bySpecId,
    devBySlAndCode: devParsed.bySlAndCode,
    mbookTotalsBySpecId: mbTotalsParsed.totalsBySpecId,
    mbookPendingBySpecId: mbPendParsed.pendingBySpecId,
  });

  const m1 = helperModel.bySpecId.get('23909194064');
  assert.equal(m1.dprQty, 183);
  assert.equal(m1.mbookAcceptedQty, 183);
  assert.equal(m1.mbookPendingQty, 0);
  assert.equal(m1.isDoubledTbe, true);
  assert.equal(m1.isFullyExecutedInMbook, true);
  assert.equal(m1.hasUnsyncedMbook, false);

  const m4 = helperModel.bySpecId.get('23307194047');
  assert.equal(m4.dprQty, 8);
  assert.equal(m4.mbookAcceptedQty, 0);
  assert.equal(m4.hasMbook, false);
  assert.equal(m4.isDoubledTbe, false);

  const m58 = helperModel.bySpecId.get('23510194145');
  assert.equal(m58.dprQty, 250);
  assert.equal(m58.mbookAcceptedQty, 62);
  assert.equal(m58.mbookPendingQty, 89.4);
  assert.equal(m58.mbookTotalQty, 151.4);
  assert.equal(m58.hasPendingAe, true);
  assert.equal(m58.hasUnsyncedMbook, false);
  assert.match(reBatch.renderInlineHelperHtml(m58), /MBook: 62 \(\+89\.4 Pend = 151\.4\)/);
  assert.match(reBatch.renderInlineHelperHtml(m1), /Doubled \(\+183\)/);

  // F. Sequential fetchReHeadingHelperData + session restoration + pending AE activity cache
  {
    const fetchCalls = [];
    const testCache = {
      byHeadingKey: new Map(),
      pendingAeByActivityId: new Map(),
    };
    const mockPostForm = async (ep, params) => {
      fetchCalls.push({ ep, params });
      if (ep === 're_deviation_statement.pro') return devHtml;
      if (ep === 'embookAE_pending_head.pro') return mbHeadHtml;
      if (ep === 'mbook_pending_ae.pro') return mbPendingHtml;
      if (ep === 'revised_estimation.pro') return '<input type="hidden" id="estEditId" value="23021474307">';
      if (ep === 'change_re_heading.pro') return '<div>ok</div>';
      if (ep === 'call_to_be_executed.pro') return '<div>tbe</div>';
      throw new Error('Unexpected endpoint: ' + ep);
    };

    const res1 = await reBatch.fetchReHeadingHelperData({
      doc: multiActivityReDoc,
      bridgeCtx: { curHeadId: '231119132', selTab: 'AM', selItem: '23909194064', headOrderNo: '1' },
      postForm: mockPostForm,
      cache: testCache,
    });
    assert.equal(res1.ok, true);
    assert.equal(res1.fromCache, false);
    assert.deepEqual(
      fetchCalls.map((c) => c.ep),
      [
        're_deviation_statement.pro',
        'embookAE_pending_head.pro',
        'mbook_pending_ae.pro',
        'revised_estimation.pro',
        'change_re_heading.pro',
        'call_to_be_executed.pro',
      ]
    );
    assert.equal(fetchCalls[0].params.estid, '2685432619');
    assert.equal(fetchCalls[1].params.activityid, '234144');
    assert.equal(fetchCalls[1].params.headOrder, '1');

    // Second call for same heading returns cache with 0 POSTs
    fetchCalls.length = 0;
    const resCached = await reBatch.fetchReHeadingHelperData({
      doc: multiActivityReDoc,
      bridgeCtx: { curHeadId: '231119132', selTab: 'AM', selItem: '23909194064', headOrderNo: '1' },
      postForm: mockPostForm,
      cache: testCache,
    });
    assert.equal(resCached.ok, true);
    assert.equal(resCached.fromCache, true);
    assert.equal(fetchCalls.length, 0);

    // Switching to Heading 2 on same activity reuses cached mbook_pending_ae.pro
    const resH2 = await reBatch.fetchReHeadingHelperData({
      doc: multiActivityReDoc,
      bridgeCtx: { curHeadId: '234569128', selTab: 'AH', selItem: '', headOrderNo: '2' },
      contextOverride: { headId: '234569128', headOrderNo: '2', selTab: 'AH', selItem: '' },
      postForm: mockPostForm,
      cache: testCache,
    });
    assert.equal(resH2.ok, true);
    assert.equal(
      fetchCalls.some((c) => c.ep === 'mbook_pending_ae.pro'),
      false
    );
    assert.deepEqual(
      fetchCalls.map((c) => c.ep),
      [
        're_deviation_statement.pro',
        'embookAE_pending_head.pro',
        'revised_estimation.pro',
        'change_re_heading.pro',
      ]
    );

    // Measurement form open guard refuses to mutate session
    const resBlocked = await reBatch.fetchReHeadingHelperData({
      doc: multiActivityReDoc,
      bridgeCtx: { curHeadId: '231119132', hasMeasurementFormOpen: true },
      postForm: mockPostForm,
      cache: testCache,
    });
    assert.equal(resBlocked.ok, false);
    assert.equal(resBlocked.formOpen, true);
  }

  // G. Estimate totals via showApprovedHeadingList.pro, shared #pt-specifications2 parser, and per-dprEstId caching
  {
    const estTotals = reBatch.sumDeviationTotals({
      items: [
        { origAmount: 1000, reAmount: 1250 },
        { origAmount: null, reAmount: 250 },
      ],
    });
    assert.equal(estTotals.ok, true);
    assert.equal(estTotals.dprTotalAmt, 1000);
    assert.equal(estTotals.reTotalAmt, 1500);
    assert.equal(estTotals.hasOrigAmt, true);
    assert.equal(estTotals.rowCount, 2);

    const overImp = reBatch.formatReImpactSummary(1000, 1500, true);
    assert.equal(overImp.tone, 'over');
    assert.match(overImp.text, /\+50\.0%/);

    const underImp = reBatch.formatReImpactSummary(1000, 800, true);
    assert.equal(underImp.tone, 'under');
    assert.match(underImp.text, /-20\.0%/);

    const extraImp = reBatch.formatReImpactSummary(0, 450, false);
    assert.equal(extraImp.tone, 'flat');
    assert.match(extraImp.text, /DPR: — → RE: ₹450/);

    const reWithTotalsTableDoc = parseMiniHtml(`
      <div>
        <ul id="pt-side-menu-full">
          <li>
            <span>work</span>
            <ul>
              <li>
                <span>Composite Civil Work[PWD/BLDG/EST/93382/2021_9_1_1]</span>
                <ul>
                  <li><a onclick="call_basicestimation('tok','233655521')">DPR</a></li>
                  <li><a onclick="callembook('234143')">eMbook</a></li>
                  <li><a onclick="callre('234181')">Revised Estimate</a></li>
                </ul>
              </li>
              <li>
                <span>Composite Electrical Work[PWD/BLDG/EST/93382/2021_17_1_1]</span>
                <ul>
                  <li><a onclick="call_basicestimation('tok','237685685')">DPR</a></li>
                  <li><a onclick="callembook('234144')">eMbook</a></li>
                  <li><a onclick="callre('234307')">Revised Estimate</a></li>
                </ul>
              </li>
            </ul>
          </li>
        </ul>
        <div id="pt-heading">
          <h6 class="heading">[ PWD/BLDG/EST/93382/2021_17_1_1/RE 3 ] NABARD-Construction of New Block at FHC Koodal</h6>
        </div>
        <div id="pt-parent">
          <input type="hidden" id="estEditId" value="23021474307">
          <div class="pt-left-est">
            <div class="pt-number-scroll">
              <a onclick="re_change_heading('231119132')" class="active">
                <input type="hidden" id="headorderNo231119132" value="1">
                <b class="num">1</b><span class="text">Electrification</span>
              </a>
              <a onclick="re_change_heading('234569128')">
                <input type="hidden" id="headorderNo234569128" value="2">
                <b class="num">2</b><span class="text">Fire protection arrangements</span>
              </a>
              <a onclick="re_change_heading('234569129')">
                <input type="hidden" id="headorderNo234569129" value="3">
                <b class="num">3</b><span class="text">SITC of Lift</span>
              </a>
              <a onclick="re_change_heading('234569130')">
                <input type="hidden" id="headorderNo234569130" value="4">
                <b class="num">4</b><span class="text">Minor civil works</span>
              </a>
            </div>
          </div>
          <div id="specView">
            <input type="hidden" id="isextraHead" value="false">
            <table id="pt-specifications">
              <tbody>
                <tr class="current-specification"><td colspan="4"><div class="sp-heading">Electrification</div></td></tr>
                <tr id="td-23909194064" class="pt-sp-top specSelect specSelect23909194064">
                  <td class="text-center" onclick="re_to_be_executed(23909194064);">1</td>
                  <td colspan="2" onclick="re_to_be_executed(23909194064);"><span class="sp-version">1.10.3</span></td>
                  <td></td>
                </tr>
                <tr class="pt-sp-middle specSelect specSelect23909194064">
                  <td rowspan="2"></td>
                  <td colspan="3"><p class="sp-content">Wiring for light point Group C</p><div class="pt-wz"></div></td>
                </tr>
                <tr class="pt-sp-bottom specSelect specSelect23909194064">
                  <td><span>366.0</span> <span>point</span></td>
                  <td><span>@ 1192.56</span></td>
                  <td><span class="amount-single">₹436476.96</span></td>
                </tr>
              </tbody>
            </table>
          </div>
          <table id="pt-specifications2">
            <tbody>
              <tr class="pt-sp-top" id="tr-231119132">
                <td>1</td>
                <td>Electrification</td>
                <td>₹3739595.74<input type="hidden" id="headtotal1" name="headtotal" class="headtotal" value="3739595.74"></td>
                <td>₹3739595.74</td>
              </tr>
              <tr class="pt-sp-top" id="tr-234569128">
                <td>2</td>
                <td>Fire protection arrangements</td>
                <td>₹3500661.70<input type="hidden" id="headtotal2" name="headtotal" class="headtotal" value="3500661.70"></td>
                <td>₹7240257.44</td>
              </tr>
              <tr class="pt-sp-top" id="tr-234569129">
                <td>3</td>
                <td>SITC of Lift</td>
                <td>₹2796409.00<input type="hidden" id="headtotal3" name="headtotal" class="headtotal" value="2796409.00"></td>
                <td>₹10036666.44</td>
              </tr>
              <tr class="pt-sp-top" id="tr-234569130">
                <td>4</td>
                <td>Minor civil works</td>
                <td>₹41540.95<input type="hidden" id="headtotal4" name="headtotal" class="headtotal" value="41540.95"></td>
                <td>₹10078207.39</td>
              </tr>
              <tr class="pt-sp-top" id="tr-0">
                <td>L</td>
                <td>Lumpsum</td>
                <td>₹625000.00<input type="hidden" id="headtotal5" name="headtotal" class="headtotal" value="625000.00"></td>
                <td>₹10703207.39</td>
              </tr>
              <tr class="pt-sp-top" id="tr-0">
                <td>C</td>
                <td>Additional Charges</td>
                <td>₹1814077.33<input type="hidden" id="headtotal6" name="headtotal" class="headtotal" value="1814077.33"></td>
                <td>₹12517284.72</td>
              </tr>
            </tbody>
          </table>
          <div id="pt-slide-right">
            <ul id="tabs">
              <li class="pt-tab-right">
                <a id="updateMeasurementsMbook" onclick="updateREMbookMeasurements('2685432619')">Sync</a>
              </li>
            </ul>
          </div>
        </div>
      </div>
    `);

    const pageTotals = reBatch.extractRePageTotalsFromDoc(reWithTotalsTableDoc, '234569129');
    assert.equal(pageTotals.ok, true);
    assert.equal(pageTotals.matchedActiveHead, true);
    assert.deepEqual(pageTotals.specHeadIds, ['231119132', '234569128', '234569129', '234569130']);
    assert.ok(Math.abs(pageTotals.specsReTotal - 10078207.39) < 0.01);
    assert.ok(Math.abs(pageTotals.otherSpecsReAmt - 7281798.39) < 0.01);
    assert.ok(Math.abs(pageTotals.extraChargesReAmt - 2439077.33) < 0.01);
    assert.ok(Math.abs(pageTotals.grandReTotal - 12517284.72) < 0.01);

    const dprHeadingListHtml = `
      <table id="pt-specifications2" class="table table-bordered pt-table">
        <tr class="pt-sp-top "><td>1</td><td>Electrification</td><td><input type="hidden" id="headtotal1" name="headtotal" class="headtotal" value="3312967.76"> 3312967.76</td><td>3312967.76</td></tr>
        <tr class="pt-sp-top "><td>2</td><td>Fire protection arrangements</td><td><input type="hidden" id="headtotal2" name="headtotal" class="headtotal" value="2700265.0"> 2700265.00</td><td>6013232.76</td></tr>
        <tr class="pt-sp-top "><td>3</td><td>SITC of Lift</td><td><input type="hidden" id="headtotal3" name="headtotal" class="headtotal" value="2796409.0"> 2796409.00</td><td>8809641.76</td></tr>
        <tr class="pt-sp-top "><td>4</td><td>Minor civil works</td><td><input type="hidden" id="headtotal4" name="headtotal" class="headtotal" value="41540.95"> 41540.95</td><td>8851182.71</td></tr>
        <tr class="pt-sp-top "><td>L</td><td>Lumpsum</td><td><input type="hidden" id="headtotal5" name="headtotal" class="headtotal" value="625000.00"> 625000.00</td><td>9476182.71</td></tr>
        <tr class="pt-sp-top bg-grey"><td>C</td><td>Additional Charges</td><td><input type="hidden" id="headtotal6" name="headtotal" class="headtotal" value="1593212.89"> 1593212.89</td><td>11069395.60</td></tr>
      </table>
    `;

    const dprHeadParsed = reBatch.parseApprovedDprHeadingTotalsHtml(dprHeadingListHtml);
    assert.equal(dprHeadParsed.ok, true);
    assert.equal(dprHeadParsed.rowCount, 6);
    assert.ok(Math.abs(dprHeadParsed.specsDprTotal - 8851182.71) < 0.01);
    assert.ok(Math.abs(dprHeadParsed.extraChargesDprAmt - 2218212.89) < 0.01);
    assert.ok(Math.abs(dprHeadParsed.grandDprTotal - 11069395.60) < 0.01);

    const makeDevHtml = (origAmt, reAmt) => `
      <table id="pt-specifications">
        <thead>
          <tr><th rowspan="2">No</th><th colspan="3">Original Estimate</th></tr>
          <tr><th>Quantity</th><th>Rate</th><th>Amount</th></tr>
        </thead>
        <tbody>
          <tr>
            <td rowspan="3">1</td><td>1.1.1</td><td>each</td>
            <td><a id="add1001" onclick="addRESpecRemark(1001)">Remark</a></td>
          </tr>
          <tr><td colspan="16">Heading item</td></tr>
          <tr>
            <td>1.000</td><td>${origAmt.toFixed(2)}</td><td>${origAmt.toFixed(2)}</td><td>N.A</td><td>N.A</td>
            <td>1.000</td><td>0.000</td><td>1.000</td><td>${reAmt.toFixed(2)}</td><td>${reAmt.toFixed(2)}</td>
            <td>0.00</td><td>0.00</td><td>N.A</td><td>N.A</td><td>N.A</td><td>100.00</td>
          </tr>
        </tbody>
      </table>
    `;

    const estCalls = [];
    const estCache = {
      byHeadingKey: new Map(),
      pendingAeByActivityId: new Map(),
      pendingEntriesAeByActivityId: new Map(),
      dprTotalsByDprEstId: new Map(),
    };
    const estPostForm = async (ep, params) => {
      estCalls.push({ ep, params });
      if (ep === 're_deviation_statement.pro') {
        if (params.estHeadId === '231119132' || params.estHeadId === '') {
          return makeDevHtml(3312967.76, 3739595.74);
        }
        if (params.estHeadId === '234569128') return makeDevHtml(2700265.0, 3500661.7);
        if (params.estHeadId === '234569129') return makeDevHtml(2796409.0, 2796409.0);
        if (params.estHeadId === '234569130') return makeDevHtml(41540.95, 41540.95);
        throw new Error('Unexpected estHeadId: ' + params.estHeadId);
      }
      if (ep === 'showApprovedHeadingList.pro') {
        assert.equal(params.estId, '237685685');
        return dprHeadingListHtml;
      }
      if (ep === 'embookAE_pending_head.pro') return mbHeadHtml;
      if (ep === 'mbook_pending_ae.pro') return mbPendingHtml;
      if (ep === 'revised_estimation.pro') return '<input type="hidden" id="estEditId" value="23021474307">';
      if (ep === 'change_re_heading.pro') return '<div>ok</div>';
      if (ep === 'call_to_be_executed.pro') return '<div>tbe</div>';
      throw new Error('Unexpected endpoint: ' + ep);
    };

    const r1 = await reBatch.fetchReHeadingHelperData({
      doc: reWithTotalsTableDoc,
      bridgeCtx: { curHeadId: '231119132', selTab: 'AM', selItem: '23909194064', headOrderNo: '1' },
      postForm: estPostForm,
      cache: estCache,
    });
    assert.equal(r1.ok, true);
    assert.deepEqual(
      estCalls.filter((c) => c.ep === 'showApprovedHeadingList.pro').map((c) => c.params),
      [{ estId: '237685685' }]
    );
    assert.equal(estCalls.some((c) => c.ep === 'revised_estimation.pro'), true);
    assert.equal(estCalls.some((c) => c.ep === 'change_re_heading.pro'), true);
    assert.equal(estCalls.some((c) => c.ep === 'call_to_be_executed.pro'), true);
    assert.equal(r1.bundle.dprTotals.ok, true);
    assert.ok(Math.abs(r1.bundle.dprTotals.specsDprTotal - 8851182.71) < 0.01);
    assert.ok(Math.abs(r1.bundle.dprTotals.grandDprTotal - 11069395.60) < 0.01);

    estCalls.length = 0;
    const r2 = await reBatch.fetchReHeadingHelperData({
      doc: reWithTotalsTableDoc,
      bridgeCtx: { curHeadId: '234569128', selTab: 'AH', selItem: '', headOrderNo: '2' },
      contextOverride: { headId: '234569128', headOrderNo: '2', selTab: 'AH', selItem: '' },
      postForm: estPostForm,
      cache: estCache,
    });
    assert.equal(r2.ok, true);
    assert.equal(estCalls.filter((c) => c.ep === 'showApprovedHeadingList.pro').length, 0);
    assert.equal(r2.bundle.dprTotals, r1.bundle.dprTotals);

    const primeCalls = [];
    let showHeadingAttempt = 0;
    const primeCache = {
      byHeadingKey: new Map(),
      pendingAeByActivityId: new Map(),
      pendingEntriesAeByActivityId: new Map(),
      dprTotalsByDprEstId: new Map(),
    };
    const primePostForm = async (ep, params) => {
      primeCalls.push({ ep, params });
      if (ep === 're_deviation_statement.pro') return makeDevHtml(3312967.76, 3739595.74);
      if (ep === 'showApprovedHeadingList.pro') {
        assert.equal(params.estId, '237685685');
        showHeadingAttempt += 1;
        return showHeadingAttempt === 1 ? '<table></table>' : dprHeadingListHtml;
      }
      if (ep === 'approvedEstimationView.pro') {
        assert.equal(params.estId, '237685685');
        return '<div>primed</div>';
      }
      if (ep === 'embookAE_pending_head.pro') return mbHeadHtml;
      if (ep === 'mbook_pending_ae.pro') return mbPendingHtml;
      if (ep === 'revised_estimation.pro') return '<input type="hidden" id="estEditId" value="23021474307">';
      if (ep === 'change_re_heading.pro') return '<div>ok</div>';
      if (ep === 'call_to_be_executed.pro') return '<div>tbe</div>';
      throw new Error('Unexpected endpoint: ' + ep);
    };

    const rPrime = await reBatch.fetchReHeadingHelperData({
      doc: reWithTotalsTableDoc,
      bridgeCtx: { curHeadId: '231119132', selTab: 'AM', selItem: '23909194064', headOrderNo: '1' },
      postForm: primePostForm,
      cache: primeCache,
    });
    assert.equal(rPrime.ok, true);
    assert.deepEqual(
      primeCalls.filter((c) => c.ep === 'showApprovedHeadingList.pro').map((c) => c.params),
      [{ estId: '237685685' }, { estId: '237685685' }]
    );
    assert.deepEqual(
      primeCalls.filter((c) => c.ep === 'approvedEstimationView.pro').map((c) => c.params),
      [{ estId: '237685685' }]
    );
    assert.equal(rPrime.bundle.dprTotals.ok, true);
    assert.ok(Math.abs(rPrime.bundle.dprTotals.grandDprTotal - 11069395.60) < 0.01);
  }
}

// ---------------------------------------------------------------------------
// 14. RE Helper TBE Upsert (Add / In-Place Edit / Consolidate / Delete) Tests
// ---------------------------------------------------------------------------
{
  // A. Quantity helpers & input validation
  assert.equal(reBatch.roundQty3(12.3456), 12.346);
  assert.equal(reBatch.roundQty3(-0), 0);
  assert.equal(reBatch.formatEditableQty(183.0), '183');
  assert.equal(reBatch.formatEditableQty(12.5), '12.5');
  assert.equal(reBatch.formatEditableQty(0), '0');
  assert.equal(reBatch.formatEditableQty(null), '');

  assert.deepEqual(reBatch.parseEditableQtyInput(''), { kind: 'blank', value: null });
  assert.deepEqual(reBatch.parseEditableQtyInput('  1,234.5678 '), { kind: 'valid', value: 1234.568 });
  assert.deepEqual(reBatch.parseEditableQtyInput('0'), { kind: 'valid', value: 0 });
  assert.equal(reBatch.parseEditableQtyInput('-5').kind, 'invalid');
  assert.equal(reBatch.parseEditableQtyInput('abc').kind, 'invalid');
  assert.equal(reBatch.parseEditableQtyInput('12.3.4').kind, 'invalid');

  // B. Enhanced parseToBeExecutedHtml extracts tbeQty & heads
  const existingTbeHtml = `
    <div class="pt-measurement-table">
      <table id="pt-measurement">
        <tbody id="head_measure_tbody">
          <tr class="pt-measure-item">
            <td><input type="checkbox" class="measurementcheckboxes" name="measurementcheckbox" id="23734202447" value="23734202447"></td>
            <td>1_47_1</td>
            <td><a class="pt-dropdown-toggle d-block"> Head Alpha </a></td>
            <td><span>65.000</span> <span>/metre</span></td>
          </tr>
        </tbody>
      </table>
      <span id="measrementTotal">65.000</span>
    </div>
  `;
  const parsedExisting = reBatch.parseToBeExecutedHtml(existingTbeHtml);
  assert.equal(parsedExisting.kind, 'has_measurements');
  assert.deepEqual(parsedExisting.measurementIds, ['23734202447']);
  assert.equal(parsedExisting.tbeQty, 65);
  assert.deepEqual(parsedExisting.heads, [{ id: '23734202447', headDesc: 'Head Alpha' }]);

  const parsedEmptyTbe = reBatch.parseToBeExecutedHtml(
    `<form id="estimation_measurement"><input name="itemHeadDesc" value=""><button onclick="save_re_to_be_executed('23269194046')">Save</button></form>`,
    '23269194046'
  );
  assert.equal(parsedEmptyTbe.kind, 'empty');
  assert.equal(parsedEmptyTbe.tbeQty, 0);
  assert.deepEqual(parsedEmptyTbe.heads, []);

  // C. parseSaveReTbeResponse & buildSingleRowTbeFormParams
  const saveOk = reBatch.parseSaveReTbeResponse(
    JSON.stringify({
      token: 'tok2',
      busstatus: 'T',
      message: 'Saved Successfully',
      specid: '23269194046',
      curheadid: '231119132',
      estheadspecid: '23269194046',
      url: 'call_to_be_executed.pro',
    })
  );
  assert.equal(saveOk.ok, true);
  assert.equal(saveOk.followUpUrl, 'call_to_be_executed.pro');
  assert.equal(saveOk.curheadid, '231119132');
  assert.equal(reBatch.parseSaveReTbeResponse(JSON.stringify({ status: 'A' })).sessionExpired, true);
  assert.equal(reBatch.parseSaveReTbeResponse(JSON.stringify({ busstatus: 'E', message: 'Invalid' })).ok, false);

  assert.deepEqual(reBatch.buildSingleRowTbeFormParams(5, 'Head A'), {
    itemHeadDesc: 'Head A',
    'measureList[1].itemDesc': '',
    'measureList[1].itemN': '5.000',
    'measureList[1].itemLength': '',
    'measureList[1].itemBreadth': '',
    'measureList[1].itemDepth': '',
    'measureList[1].itemCf': '',
    'measureList[1].itemQty': '5.000',
  });

  // D. upsertItemTbeQty: 0 -> 5 (Add)
  {
    const calls = [];
    const resAdd = await reBatch.upsertItemTbeQty(
      { headspecid: '23269194046' },
      5,
      {
        headId: '231119132',
        postForm: async (ep, params) => {
          calls.push({ ep, params });
          if (ep === 'call_to_be_executed.pro' && calls.length === 1) {
            return `<form id="estimation_measurement"><input name="itemHeadDesc"><button onclick="save_re_to_be_executed('23269194046')">Save</button></form>`;
          }
          if (ep === 'save_re_to_be_executed.pro') {
            return JSON.stringify({
              busstatus: 'T',
              message: 'Saved',
              specid: '23269194046',
              curheadid: '231119132',
              estheadspecid: '23269194046',
              url: 'call_to_be_executed.pro',
            });
          }
          if (ep === 'call_to_be_executed.pro') {
            return `
              <table id="pt-measurement"><tbody id="head_measure_tbody">
                <tr class="pt-measure-item"><td><input type="checkbox" class="measurementcheckboxes" name="measurementcheckbox" value="88001"></td><td><a class="pt-dropdown-toggle">1</a></td></tr>
              </tbody></table>
              <span id="measrementTotal">5.000</span>
            `;
          }
          throw new Error('Unexpected endpoint ' + ep);
        },
      }
    );
    assert.equal(resAdd.ok, true);
    assert.equal(resAdd.status, 'added');
    assert.equal(resAdd.tbeQty, 5);
    assert.deepEqual(resAdd.measurementIds, ['88001']);
    assert.deepEqual(
      calls.map((c) => c.ep),
      ['call_to_be_executed.pro', 'save_re_to_be_executed.pro', 'call_to_be_executed.pro']
    );
    assert.equal(calls[1].params['measureList[1].itemN'], '5.000');
    assert.equal(calls[1].params['measureList[1].itemQty'], '5.000');
    assert.equal(calls[1].params.headspecid, '23269194046');
    assert.equal(calls[1].params.grandtotal, '5.000');
  }

  // E. upsertItemTbeQty: 5 -> 8 (In-Place Edit via revised_estimation_edit_measurement.pro + save_re_to_be_executed_edit.pro)
  {
    const calls = [];
    const resEdit = await reBatch.upsertItemTbeQty(
      { headspecid: '23269194046' },
      8,
      {
        headId: '231119132',
        postForm: async (ep, params) => {
          calls.push({ ep, params });
          if (ep === 'call_to_be_executed.pro' && calls.length === 1) {
            return `
              <table id="pt-measurement"><tbody id="head_measure_tbody">
                <tr class="pt-measure-item"><td><input type="checkbox" class="measurementcheckboxes" name="measurementcheckbox" value="88001"></td><td><a class="pt-dropdown-toggle">Main Head</a></td></tr>
              </tbody></table>
              <span id="measrementTotal">5.000</span>
            `;
          }
          if (ep === 'revised_estimation_edit_measurement.pro') {
            return `<form id="estimation_measurement"><input name="itemHeadDesc" value="Main Head"><a onclick="save_re_to_be_executed_edit('88001')">Save</a></form>`;
          }
          if (ep === 'save_re_to_be_executed_edit.pro') {
            return JSON.stringify({
              busstatus: 'T',
              message: 'Updated',
              specid: '23269194046',
              curheadid: '231119132',
              estheadspecid: '23269194046',
              url: 'call_to_be_executed.pro',
            });
          }
          if (ep === 'call_to_be_executed.pro') {
            return `
              <table id="pt-measurement"><tbody id="head_measure_tbody">
                <tr class="pt-measure-item"><td><input type="checkbox" class="measurementcheckboxes" name="measurementcheckbox" value="88001"></td><td><a class="pt-dropdown-toggle">Main Head</a></td></tr>
              </tbody></table>
              <span id="measrementTotal">8.000</span>
            `;
          }
          throw new Error('Unexpected endpoint ' + ep);
        },
      }
    );
    assert.equal(resEdit.ok, true);
    assert.equal(resEdit.status, 'edited');
    assert.equal(resEdit.tbeQty, 8);
    assert.deepEqual(
      calls.map((c) => c.ep),
      [
        'call_to_be_executed.pro',
        'revised_estimation_edit_measurement.pro',
        'save_re_to_be_executed_edit.pro',
        'call_to_be_executed.pro',
      ]
    );
    assert.equal(calls[1].params.measureheadid, '88001');
    assert.equal(calls[2].params.specmeasureheadid, '88001');
    assert.equal(calls[2].params.headspecid, undefined);
    assert.equal(calls[2].params.itemHeadDesc, 'Main Head');
    assert.equal(calls[2].params['measureList[1].itemN'], '8.000');
    assert.equal(calls[2].params.grandtotal, '8.000');
  }

  // F. upsertItemTbeQty: Multi-head consolidation (2 heads -> delete extra head, edit first)
  {
    const calls = [];
    const multiHeadHtml = `
      <table id="pt-measurement"><tbody id="head_measure_tbody">
        <tr class="pt-measure-item"><td><input type="checkbox" class="measurementcheckboxes" name="measurementcheckbox" value="101"></td><td><a class="pt-dropdown-toggle">H1</a></td></tr>
        <tr class="pt-measure-item"><td><input type="checkbox" class="measurementcheckboxes" name="measurementcheckbox" value="102"></td><td><a class="pt-dropdown-toggle">H2</a></td></tr>
      </tbody></table>
      <span id="measrementTotal">12.000</span>
    `;
    const resMulti = await reBatch.upsertItemTbeQty(
      { headspecid: '2303845233345' },
      3,
      {
        headId: '231119132',
        postForm: async (ep, params) => {
          calls.push({ ep, params });
          if (ep === 'call_to_be_executed.pro' && calls.length === 1) return multiHeadHtml;
          if (ep === 'delete_re_to_be_executed.pro') {
            return JSON.stringify({ busstatus: 'T', headid: '231119132', estheadspecid: '2303845233345' });
          }
          if (ep === 'call_to_be_executed.pro' && calls.length === 3) {
            return `<table id="pt-measurement"><tbody id="head_measure_tbody"><tr class="pt-measure-item"><td><input type="checkbox" class="measurementcheckboxes" name="measurementcheckbox" value="101"></td><td><a class="pt-dropdown-toggle">H1</a></td></tr></tbody></table><span id="measrementTotal">6.000</span>`;
          }
          if (ep === 'revised_estimation_edit_measurement.pro') {
            return `<form id="estimation_measurement"><a onclick="save_re_to_be_executed_edit('101')">Save</a></form>`;
          }
          if (ep === 'save_re_to_be_executed_edit.pro') {
            return JSON.stringify({ busstatus: 'T', specid: '2303845233345', curheadid: '231119132', estheadspecid: '2303845233345', url: 'call_to_be_executed.pro' });
          }
          if (ep === 'call_to_be_executed.pro') {
            return `<table id="pt-measurement"><tbody id="head_measure_tbody"><tr class="pt-measure-item"><td><input type="checkbox" class="measurementcheckboxes" name="measurementcheckbox" value="101"></td><td><a class="pt-dropdown-toggle">H1</a></td></tr></tbody></table><span id="measrementTotal">3.000</span>`;
          }
          throw new Error('Unexpected ' + ep);
        },
      }
    );
    assert.equal(resMulti.ok, true);
    assert.equal(resMulti.status, 'edited');
    assert.equal(resMulti.tbeQty, 3);
    assert.deepEqual(resMulti.measurementIds, ['101']);
    assert.equal(calls[1].ep, 'delete_re_to_be_executed.pro');
    assert.equal(calls[1].params.colList, '102');
  }

  // G. upsertItemTbeQty: X -> 0 (Delete), 0 -> 0 (Unchanged), X -> X (Unchanged), sessionExpired & server error
  {
    const delCalls = [];
    const resDel = await reBatch.upsertItemTbeQty({ headspecid: '23269194046' }, 0, {
      postForm: async (ep, params) => {
        delCalls.push({ ep, params });
        if (ep === 'call_to_be_executed.pro') return existingTbeHtml;
        if (ep === 'delete_re_to_be_executed.pro') {
          return JSON.stringify({ busstatus: 'T', message: 'Deleted', headid: '231119132', estheadspecid: '23269194046' });
        }
        throw new Error('Unexpected ' + ep);
      },
    });
    assert.equal(resDel.ok, true);
    assert.equal(resDel.status, 'deleted');
    assert.equal(resDel.tbeQty, 0);
    assert.equal(delCalls[1].params.colList, '23734202447');

    // 0 -> 0 no-op
    let emptyCalls = 0;
    const resZeroNoop = await reBatch.upsertItemTbeQty({ headspecid: '23269194046' }, 0, {
      postForm: async () => {
        emptyCalls++;
        return `<form id="estimation_measurement"><input name="itemHeadDesc"></form>`;
      },
    });
    assert.equal(resZeroNoop.ok, true);
    assert.equal(resZeroNoop.status, 'unchanged');
    assert.equal(emptyCalls, 1);

    // 65 -> 65 no-op
    let sameCalls = 0;
    const resSameNoop = await reBatch.upsertItemTbeQty({ headspecid: '23269194046' }, 65, {
      postForm: async () => {
        sameCalls++;
        return existingTbeHtml;
      },
    });
    assert.equal(resSameNoop.ok, true);
    assert.equal(resSameNoop.status, 'unchanged');
    assert.equal(sameCalls, 1);

    // Session expired
    const resSess = await reBatch.upsertItemTbeQty({ headspecid: '23269194046' }, 4, {
      postForm: async () => {
        throw new Error('SESSION_EXPIRED');
      },
    });
    assert.equal(resSess.ok, false);
    assert.equal(resSess.sessionExpired, true);

    // Server error on save
    const resErr = await reBatch.upsertItemTbeQty({ headspecid: '23269194046' }, 4, {
      postForm: async (ep) => {
        if (ep === 'call_to_be_executed.pro') {
          return `<form id="estimation_measurement"><input name="itemHeadDesc"></form>`;
        }
        return JSON.stringify({ busstatus: 'E', message: 'Validation failed' });
      },
    });
    assert.equal(resErr.ok, false);
    assert.match(resErr.error, /Validation failed/);
  }
}

// ---------------------------------------------------------------------------
// 15. RE Helper Deviation %, Compact OD Spec & Official Page Hide/Show Tests
// ---------------------------------------------------------------------------
{
  // A. Compact OD Spec formatter
  assert.equal(reBatch.formatCompactSpecCode('OD254840/2022-2023'), 'OD254840');
  assert.equal(reBatch.formatCompactSpecCode('od 167631 / 2025-2026'), 'OD167631');
  assert.equal(reBatch.formatCompactSpecCode('OD170997/2025'), 'OD170997');
  assert.equal(reBatch.formatCompactSpecCode('1.10.3'), '1.10.3');
  assert.equal(reBatch.formatCompactSpecCode('90.16.1.6'), '90.16.1.6');
  assert.equal(reBatch.formatCompactSpecCode(''), '-');

  // B. Quantity deviation % calculator
  assert.deepEqual(reBatch.computeQtyDeviation(183, 183), {
    devPct: 0,
    deltaQty: 0,
    kind: 'zero',
    label: '0%',
  });
  assert.deepEqual(reBatch.computeQtyDeviation(50, 12), {
    devPct: -76,
    deltaQty: -38,
    kind: 'neg',
    label: '-76.0%',
  });
  assert.deepEqual(reBatch.computeQtyDeviation(61, 66.6), {
    devPct: 9.18,
    deltaQty: 5.6,
    kind: 'pos',
    label: '+9.2%',
  });
  assert.deepEqual(reBatch.computeQtyDeviation(43, 81), {
    devPct: 88.37,
    deltaQty: 38,
    kind: 'high',
    label: '+88.4%',
  });
  assert.deepEqual(reBatch.computeQtyDeviation(0, 10), {
    devPct: null,
    deltaQty: 10,
    kind: 'extra',
    label: 'Extra',
  });
  assert.deepEqual(reBatch.computeQtyDeviation(0, 0), {
    devPct: 0,
    deltaQty: 0,
    kind: 'zero',
    label: '0%',
  });
  assert.deepEqual(reBatch.computeQtyDeviation(null, 10), {
    devPct: null,
    deltaQty: null,
    kind: 'unknown',
    label: '—',
  });

  // C. buildReHelperRowModel populates deviation & dprBalanceQty
  const devRowsMap = new Map([
    ['s1', { dprQty: 50, reExecutedQty: 12, reTbeQty: 0, reTotalQty: 12, origAmount: 50000 }],
    ['s2', { dprQty: 43, reExecutedQty: 38, reTbeQty: 43, reTotalQty: 81, origAmount: 43000 }],
    ['s3', { dprQty: 10, reExecutedQty: 15, reTbeQty: 0, reTotalQty: 15, origAmount: 10000 }],
  ]);
  const built = reBatch.buildReHelperRowModel(
    [
      { slNo: '1', headspecid: 's1', specCode: '1.10.1', qty: 12 },
      { slNo: '2', headspecid: 's2', specCode: 'OD254840/2022-2023', qty: 81 },
      { slNo: '3', headspecid: 's3', specCode: '1.11', qty: 15 },
    ],
    { hasDevSource: true, devBySpecId: devRowsMap }
  );
  assert.equal(built.bySpecId.get('s1').dprBalanceQty, 38);
  assert.equal(built.bySpecId.get('s1').deviation.label, '-76.0%');
  assert.equal(built.bySpecId.get('s2').dprBalanceQty, 5);
  assert.equal(built.bySpecId.get('s2').deviation.kind, 'high');
  assert.equal(built.bySpecId.get('s2').deviation.label, '+88.4%');
  assert.equal(built.bySpecId.get('s3').dprBalanceQty, 0);
  assert.equal(built.bySpecId.get('s3').deviation.label, '+50.0%');

  // D. clearInlineReHelpers removes injected helper chips while preserving native .pt-wz containers
  const helperPageDoc = parseMiniHtml(`
    <table id="pt-specifications">
      <tbody>
        <tr class="pt-sp-middle">
          <td colspan="3">
            <p class="sp-content">Item 1</p>
            <div class="pt-wz">
              <div class="p3h-re-item-helper"><span class="p3h-re-qchip">DPR: 50</span></div>
            </div>
          </td>
        </tr>
        <tr class="pt-sp-middle">
          <td colspan="3">
            <p class="sp-content">Item 2</p>
            <div class="pt-wz">
              <div class="p3h-re-item-helper"><span class="p3h-re-qchip">DPR: 15</span></div>
            </div>
          </td>
        </tr>
      </tbody>
    </table>
  `);
  assert.equal(reBatch.clearInlineReHelpers(helperPageDoc), 2);
  assert.equal(helperPageDoc.querySelectorAll('.p3h-re-item-helper').length, 0);
  assert.equal(helperPageDoc.querySelectorAll('.pt-wz').length, 2);
}

// ---------------------------------------------------------------------------
// 16. RE Helper Detailed TBE Split-Ups (Sub-Headings, L/B/H/Cf & CRUD) Tests
// ---------------------------------------------------------------------------
{
  // A. Verbatim portal HTML parsing for single-head split-up with formula & multiple rows
  const verbatimSingleHeadHtml = `
    <div class="container-fluid h-100 pt-0 ps-0 pe-0 pt-pb-40 pt-measurement-table position-relative">
      <div class="pt-measure-overlay align-middle " id="pt-measure-overlay1">
        <div class="pt-meature-pop h-100"><div class="pt-dropdown h-100"><div class="table-responsive h-100">
          <table class="table pt-table table-bordered" id="measureTable">
            <tbody id="measure23648202409">
              <tr id="measurement23648202409" class="est_from_list">
                <td></td><td colspan="2">4_130_1</td><td colspan="7">      Excavation</td>
              </tr>
              <tr>
                <td>1</td>
                <td colspan="2">DG plinth <input type="hidden" id="itemDesc23648202409-1" name="itemDesc" class="mb_textbox" value="DG plinth"></td>
                <td>2.600 <input type="hidden" id="itemN23648202409-1" name="itemN" class="mb_textbox" value="2.600"></td>
                <td><input type="hidden" id="itemLength23648202409-1" name="itemLength" class="mb_textbox" value=""></td>
                <td><input type="hidden" id="itemBreadth23648202409-1" name="itemBreadth" class="mb_textbox" value=""></td>
                <td><input type="hidden" id="itemDepth23648202409-1" name="itemDepth" class="mb_textbox" value=""></td>
                <td><input type="hidden" id="itemCf23648202409-1" name="itemCf" class="mb_textbox" value=""></td>
                <td>2.600 <input type="hidden" id="itemQty23648202409-1" name="itemQty" class="mb_textbox" value="2.600"></td>
                <td>cum</td>
              </tr>
              <tr><td colspan="10"></td></tr>
              <tr class="bg-grey">
                <td>2</td>
                <td colspan="2">lamp post <input type="hidden" id="itemDesc23648202409-2" name="itemDesc" class="mb_textbox" value="lamp post"></td>
                <td>2*0.422 <input type="hidden" id="itemN23648202409-2" name="itemN" class="mb_textbox" value="2*0.422"></td>
                <td><input type="hidden" id="itemLength23648202409-2" name="itemLength" class="mb_textbox" value=""></td>
                <td><input type="hidden" id="itemBreadth23648202409-2" name="itemBreadth" class="mb_textbox" value=""></td>
                <td><input type="hidden" id="itemDepth23648202409-2" name="itemDepth" class="mb_textbox" value=""></td>
                <td><input type="hidden" id="itemCf23648202409-2" name="itemCf" class="mb_textbox" value=""></td>
                <td>0.844 <input type="hidden" id="itemQty23648202409-2" name="itemQty" class="mb_textbox" value="0.844"></td>
                <td>cum</td>
              </tr>
              <tr><td colspan="10"></td></tr>
            </tbody>
          </table>
        </div></div></div>
      </div>
      <table class="table table-bordered pt-table" id="pt-measurement">
        <tbody id="head_measure_tbody">
          <tr class="pt-measure-item pointer">
            <td><input type="checkbox" class="measurementcheckboxes" name="measurementcheckbox" id="23648202409" value="23648202409"></td>
            <td onclick="callInnerMeasurements('pt-measure-overlay1','3.444')">4_130_1</td>
            <td onclick="callInnerMeasurements('pt-measure-overlay1','3.444')"><a class="pt-dropdown-toggle d-block">      Excavation</a></td>
            <td onclick="callInnerMeasurements('pt-measure-overlay1','3.444')"><span>3.444</span> <span>/cum</span></td>
            <td><a class="pt-popaddMeasureForm" onclick="call_to_be_executed_between('23879194042','1')">+</a></td>
          </tr>
        </tbody>
      </table>
      <div class="final-amount"><span id="measrementTotal">3.444</span></div>
    </div>
  `;
  const parsedVerbatim = reBatch.parseToBeExecutedHtml(verbatimSingleHeadHtml, '23879194042');
  assert.equal(parsedVerbatim.kind, 'has_measurements');
  assert.equal(parsedVerbatim.tbeQty, 3.444);
  assert.deepEqual(parsedVerbatim.heads, [{ id: '23648202409', headDesc: 'Excavation' }]);
  assert.equal(parsedVerbatim.headDetails.length, 1);
  assert.equal(parsedVerbatim.headDetails[0].mgn, '4_130_1');
  assert.equal(parsedVerbatim.headDetails[0].headQty, 3.444);
  assert.equal(parsedVerbatim.headDetails[0].unit, 'cum');
  assert.equal(parsedVerbatim.headDetails[0].itemHeadOrder, '1');
  assert.equal(parsedVerbatim.headDetails[0].overlayId, 'pt-measure-overlay1');
  assert.deepEqual(parsedVerbatim.headDetails[0].rows, [
    {
      rowIndex: 1,
      itemDesc: 'DG plinth',
      itemN: '2.600',
      itemLength: '',
      itemBreadth: '',
      itemDepth: '',
      itemCf: '',
      itemQty: 2.6,
      unit: 'cum',
    },
    {
      rowIndex: 2,
      itemDesc: 'lamp post',
      itemN: '2*0.422',
      itemLength: '',
      itemBreadth: '',
      itemDepth: '',
      itemCf: '',
      itemQty: 0.844,
      unit: 'cum',
    },
  ]);
  assert.equal(reBatch.hasDetailedSplitUp(parsedVerbatim), true);

  // B. Multi-head HTML with L/B/H/Cf and negative deduction row
  const multiHeadSplitHtml = `
    <div class="pt-measurement-table">
      <div class="pt-measure-overlay" id="pt-measure-overlay1">
        <table id="measureTable"><tbody id="measure7001">
          <tr id="measurement7001" class="est_from_list"><td></td><td colspan="2">4_131_1</td><td colspan="7">Footing</td></tr>
          <tr>
            <td>1</td>
            <td colspan="2">F1 <input type="hidden" name="itemDesc" value="F1"></td>
            <td><input type="hidden" name="itemN" value="2"></td>
            <td><input type="hidden" name="itemLength" value="1.500"></td>
            <td><input type="hidden" name="itemBreadth" value="1.200"></td>
            <td><input type="hidden" name="itemDepth" value="0.600"></td>
            <td><input type="hidden" name="itemCf" value=""></td>
            <td><input type="hidden" name="itemQty" value="2.160"></td>
            <td>cum</td>
          </tr>
        </tbody></table>
      </div>
      <div class="pt-measure-overlay" id="pt-measure-overlay2">
        <table id="measureTable"><tbody id="measure7002">
          <tr id="measurement7002" class="est_from_list"><td></td><td colspan="2">4_131_2</td><td colspan="7">Deductions</td></tr>
          <tr>
            <td>1</td>
            <td colspan="2">Void <input type="hidden" name="itemDesc" value="Void"></td>
            <td><input type="hidden" name="itemN" value="-1"></td>
            <td><input type="hidden" name="itemLength" value="0.500"></td>
            <td><input type="hidden" name="itemBreadth" value="0.400"></td>
            <td><input type="hidden" name="itemDepth" value="0.500"></td>
            <td><input type="hidden" name="itemCf" value="0.800000"></td>
            <td><input type="hidden" name="itemQty" value="-0.080"></td>
            <td>cum</td>
          </tr>
        </tbody></table>
      </div>
      <table id="pt-measurement"><tbody id="head_measure_tbody">
        <tr class="pt-measure-item">
          <td><input type="checkbox" class="measurementcheckboxes" name="measurementcheckbox" value="7001"></td>
          <td onclick="callInnerMeasurements('pt-measure-overlay1','2.160')">4_131_1</td>
          <td><a class="pt-dropdown-toggle">Footing</a></td>
          <td><span>2.160</span> <span>/cum</span></td>
          <td><a class="pt-popaddMeasureForm" onclick="call_to_be_executed_between('99001','1')">+</a></td>
        </tr>
        <tr class="pt-measure-item">
          <td><input type="checkbox" class="measurementcheckboxes" name="measurementcheckbox" value="7002"></td>
          <td onclick="callInnerMeasurements('pt-measure-overlay2','-0.080')">4_131_2</td>
          <td><a class="pt-dropdown-toggle">Deductions</a></td>
          <td><span>-0.080</span> <span>/cum</span></td>
          <td><a class="pt-popaddMeasureForm" onclick="call_to_be_executed_between('99001','2')">+</a></td>
        </tr>
      </tbody></table>
      <span id="measrementTotal">2.080</span>
    </div>
  `;
  const parsedMultiSplit = reBatch.parseToBeExecutedHtml(multiHeadSplitHtml, '99001');
  assert.equal(parsedMultiSplit.tbeQty, 2.08);
  assert.equal(parsedMultiSplit.headDetails.length, 2);
  assert.equal(parsedMultiSplit.headDetails[0].rows[0].itemLength, '1.500');
  assert.equal(parsedMultiSplit.headDetails[1].itemHeadOrder, '2');
  assert.equal(parsedMultiSplit.headDetails[1].rows[0].itemCf, '0.800000');
  assert.equal(parsedMultiSplit.headDetails[1].rows[0].itemQty, -0.08);
  assert.equal(reBatch.hasDetailedSplitUp(parsedMultiSplit), true);

  // C. CSP-safe formula evaluator, row qty calculator & hasDetailedSplitUp edge cases
  assert.deepEqual(reBatch.evalMeasurementExpr('2*0.422'), { ok: true, value: 0.844, isFormula: true });
  assert.deepEqual(reBatch.evalMeasurementExpr('(3.2 + 1.8) / 2'), { ok: true, value: 2.5, isFormula: true });
  assert.deepEqual(reBatch.evalMeasurementExpr('-2*0.5'), { ok: true, value: -1, isFormula: true });
  assert.deepEqual(reBatch.evalMeasurementExpr('-(1.2+0.3)'), { ok: true, value: -1.5, isFormula: true });
  assert.deepEqual(reBatch.evalMeasurementExpr('4.5'), { ok: true, value: 4.5, isFormula: false });
  assert.equal(reBatch.evalMeasurementExpr('2*+').ok, false);
  assert.equal(reBatch.evalMeasurementExpr('1/0').ok, false);
  assert.equal(reBatch.evalMeasurementExpr('abc').ok, false);
  assert.equal(reBatch.evalMeasurementExpr('(1+2').ok, false);
  assert.equal(reBatch.evalMeasurementExpr('1.2.3').ok, false);

  assert.deepEqual(
    reBatch.computeMeasurementRowQty({
      itemDesc: '',
      itemN: '',
      itemLength: '',
      itemBreadth: '',
      itemDepth: '',
      itemCf: '',
    }),
    { kind: 'blank', qty: null }
  );
  const calcLbh = reBatch.computeMeasurementRowQty({
    itemDesc: 'Wall',
    itemN: '2',
    itemLength: '3.5',
    itemBreadth: '0.23',
    itemDepth: '1.8',
    itemCf: '',
  });
  assert.equal(calcLbh.kind, 'valid');
  assert.equal(calcLbh.qty, 2.898);
  assert.equal(calcLbh.isDeduction, false);

  const calcDed = reBatch.computeMeasurementRowQty({
    itemDesc: 'Door deduction',
    itemN: '-2',
    itemLength: '1.2',
    itemBreadth: '0.23',
    itemDepth: '2.1',
    itemCf: '1',
  });
  assert.equal(calcDed.kind, 'valid');
  assert.equal(calcDed.qty, -1.159);
  assert.equal(calcDed.isDeduction, true);

  assert.equal(
    reBatch.computeMeasurementRowQty({ itemN: '2', itemLength: '-1' }).kind,
    'invalid'
  );
  assert.equal(
    reBatch.computeMeasurementRowQty({ itemN: '2', itemCf: '1/2' }).kind,
    'invalid'
  );
  assert.equal(
    reBatch.computeMeasurementRowQty({ itemN: '2', itemCf: '0.1234567' }).kind,
    'invalid'
  );

  // Simple single plain-number row is NOT considered detailed split-up
  assert.equal(
    reBatch.hasDetailedSplitUp({
      kind: 'has_measurements',
      count: 1,
      headDetails: [
        {
          id: '1',
          rows: [{ itemDesc: '', itemN: '5.000', itemLength: '', itemBreadth: '', itemDepth: '', itemCf: '' }],
        },
      ],
    }),
    false
  );
  // Adding L/B/H or Desc or formula makes it detailed
  assert.equal(
    reBatch.hasDetailedSplitUp({
      kind: 'has_measurements',
      count: 1,
      headDetails: [
        {
          id: '1',
          rows: [{ itemDesc: 'Plinth', itemN: '5.000', itemLength: '', itemBreadth: '', itemDepth: '', itemCf: '' }],
        },
      ],
    }),
    true
  );

  // D. Multi-row 1-indexed payload builder
  const builtParams = reBatch.buildMeasurementHeadFormParams({
    headDesc: '  Excavation  ',
    rows: [
      { itemDesc: 'DG plinth', itemN: '2.6', itemLength: '1.5', itemBreadth: '2', itemDepth: '', itemCf: '0.5' },
      { itemDesc: 'lamp post', itemN: '2*0.422', itemLength: '', itemBreadth: '', itemDepth: '', itemCf: '' },
      { itemDesc: '', itemN: '', itemLength: '', itemBreadth: '', itemDepth: '', itemCf: '' },
    ],
  });
  assert.equal(builtParams.ok, true);
  assert.equal(builtParams.rowCount, 2);
  assert.equal(builtParams.headTotal, 4.744);
  assert.equal(builtParams.grandtotal, '4.744');
  assert.deepEqual(builtParams.params, {
    itemHeadDesc: 'Excavation',
    'measureList[1].itemDesc': 'DG plinth',
    'measureList[1].itemN': '2.600',
    'measureList[1].itemLength': '1.500',
    'measureList[1].itemBreadth': '2.000',
    'measureList[1].itemDepth': '',
    'measureList[1].itemCf': '0.500000',
    'measureList[1].itemQty': '3.900',
    'measureList[2].itemDesc': 'lamp post',
    'measureList[2].itemN': '2*0.422',
    'measureList[2].itemLength': '',
    'measureList[2].itemBreadth': '',
    'measureList[2].itemDepth': '',
    'measureList[2].itemCf': '',
    'measureList[2].itemQty': '0.844',
  });

  // E. saveItemTbeHead across add_first, add_between, and edit (following .do recalculation URLs)
  {
    const calls = [];
    const resAddFirst = await reBatch.saveItemTbeHead(
      {
        headspecid: '23879194042',
        mode: 'add_first',
        headDesc: 'Excavation',
        rows: [
          { itemDesc: 'DG plinth', itemN: '2.6', itemLength: '', itemBreadth: '', itemDepth: '', itemCf: '' },
          { itemDesc: 'lamp post', itemN: '2*0.422', itemLength: '', itemBreadth: '', itemDepth: '', itemCf: '' },
        ],
      },
      {
        headId: '234729131',
        postForm: async (ep, params) => {
          calls.push({ ep, params });
          if (ep === 'call_to_be_executed.pro') return `<form id="estimation_measurement"><input name="itemHeadDesc"></form>`;
          if (ep === 'save_re_to_be_executed.pro') {
            return JSON.stringify({
              busstatus: 'T',
              message: 'Successfully saved measurements',
              specid: '23648202409',
              curheadid: '234729131',
              estheadspecid: '23879194042',
              url: 'revised_estimation_to_be_executed_head.do',
            });
          }
          if (ep === 'revised_estimation_to_be_executed_head.do') {
            return verbatimSingleHeadHtml;
          }
          throw new Error('Unexpected ' + ep);
        },
      }
    );
    assert.equal(resAddFirst.ok, true);
    assert.equal(resAddFirst.status, 'added');
    assert.equal(resAddFirst.tbeQty, 3.444);
    assert.equal(resAddFirst.hasDetailed, true);
    assert.equal(resAddFirst.headDetails[0].rows.length, 2);
    assert.deepEqual(
      calls.map((c) => c.ep),
      ['call_to_be_executed.pro', 'save_re_to_be_executed.pro', 'revised_estimation_to_be_executed_head.do']
    );
    assert.equal(calls[2].params.specid, '23648202409');
    assert.equal(calls[2].params.curheadid, '234729131');
  }

  {
    const calls = [];
    const resBetween = await reBatch.saveItemTbeHead(
      {
        headspecid: '99001',
        mode: 'add_between',
        itemheadorder: '1',
        headDesc: 'Deductions',
        rows: [
          { itemDesc: 'Void', itemN: '-1', itemLength: '0.5', itemBreadth: '0.4', itemDepth: '0.5', itemCf: '0.8' },
        ],
      },
      {
        headId: '234729131',
        postForm: async (ep, params) => {
          calls.push({ ep, params });
          if (ep === 'call_to_be_executed_between.pro') return `<form id="estimation_measurement"><input name="itemHeadDesc"></form>`;
          if (ep === 'call_to_be_executed_between_save.pro') {
            return JSON.stringify({
              busstatus: 'T',
              specid: '7002',
              curheadid: '234729131',
              estheadspecid: '99001',
              url: 'revised_estimation_to_be_executed_head.do',
            });
          }
          if (ep === 'revised_estimation_to_be_executed_head.do') return multiHeadSplitHtml;
          throw new Error('Unexpected ' + ep);
        },
      }
    );
    assert.equal(resBetween.ok, true);
    assert.equal(resBetween.tbeQty, 2.08);
    assert.equal(resBetween.headDetails.length, 2);
    assert.deepEqual(
      calls.map((c) => c.ep),
      ['call_to_be_executed_between.pro', 'call_to_be_executed_between_save.pro', 'revised_estimation_to_be_executed_head.do']
    );
    assert.equal(calls[1].params.itemheadorder, '1');
    assert.equal(calls[1].params.grandtotal, '-0.080');
  }

  {
    const calls = [];
    const resEditHead = await reBatch.saveItemTbeHead(
      {
        headspecid: '23879194042',
        mode: 'edit',
        measureheadid: '23648202409',
        headDesc: 'Excavation',
        rows: [
          { itemDesc: 'DG plinth', itemN: '2.6', itemLength: '', itemBreadth: '', itemDepth: '', itemCf: '' },
          { itemDesc: 'lamp post', itemN: '2*0.422', itemLength: '', itemBreadth: '', itemDepth: '', itemCf: '' },
        ],
      },
      {
        headId: '234729131',
        postForm: async (ep, params) => {
          calls.push({ ep, params });
          if (ep === 'revised_estimation_edit_measurement.pro') {
            return `<form id="estimation_measurement"><a onclick="save_re_to_be_executed_edit('23648202409')">Save</a></form>`;
          }
          if (ep === 'save_re_to_be_executed_edit.pro') {
            return JSON.stringify({
              busstatus: 'T',
              specid: '23648202409',
              curheadid: '234729131',
              estheadspecid: '23879194042',
              url: 'revised_estimation_to_be_executed_head.do',
            });
          }
          if (ep === 'revised_estimation_to_be_executed_head.do') return verbatimSingleHeadHtml;
          throw new Error('Unexpected ' + ep);
        },
      }
    );
    assert.equal(resEditHead.ok, true);
    assert.equal(resEditHead.status, 'edited');
    assert.deepEqual(
      calls.map((c) => c.ep),
      ['revised_estimation_edit_measurement.pro', 'save_re_to_be_executed_edit.pro', 'revised_estimation_to_be_executed_head.do']
    );
    assert.equal(calls[1].params.specmeasureheadid, '23648202409');
    assert.equal(calls[1].params['measureList[2].itemN'], '2*0.422');
  }

  // F. deleteItemTbeHead follows est_total_recalc_after_to_be_executed_del.do
  {
    const calls = [];
    const resDelHead = await reBatch.deleteItemTbeHead('23879194042', '23648202409', {
      headId: '234729131',
      postForm: async (ep, params) => {
        calls.push({ ep, params });
        if (ep === 'delete_re_to_be_executed.pro') {
          return JSON.stringify({
            busstatus: 'T',
            message: 'Successfully deleted',
            estheadspecid: '23879194042',
            headid: '234729131',
            url: 'est_total_recalc_after_to_be_executed_del.do',
          });
        }
        if (ep === 'est_total_recalc_after_to_be_executed_del.do') {
          return `<form id="estimation_measurement"><input name="itemHeadDesc"><button onclick="save_re_to_be_executed('23879194042')">Save</button></form>`;
        }
        throw new Error('Unexpected ' + ep);
      },
    });
    assert.equal(resDelHead.ok, true);
    assert.equal(resDelHead.kind, 'empty');
    assert.equal(resDelHead.tbeQty, 0);
    assert.equal(resDelHead.hasDetailed, false);
    assert.deepEqual(
      calls.map((c) => c.ep),
      ['delete_re_to_be_executed.pro', 'est_total_recalc_after_to_be_executed_del.do']
    );
    assert.equal(calls[0].params.colList, '23648202409');
    assert.equal(calls[1].params.specid, '23879194042');
  }

  // G. upsertItemTbeQty with preserveDetailedSplitUps blocks overwrite (0 write POSTs) & follows .do URLs
  {
    const calls = [];
    const blocked = await reBatch.upsertItemTbeQty({ headspecid: '23879194042' }, 5, {
      preserveDetailedSplitUps: true,
      postForm: async (ep) => {
        calls.push(ep);
        if (ep === 'call_to_be_executed.pro') return verbatimSingleHeadHtml;
        throw new Error('Should not perform write POST: ' + ep);
      },
    });
    assert.equal(blocked.ok, false);
    assert.equal(blocked.blockedBySplitUp, true);
    assert.equal(blocked.tbeQty, 3.444);
    assert.deepEqual(calls, ['call_to_be_executed.pro']);

    // .do follow-up regression on normal upsertItemTbeQty
    const doCalls = [];
    const resDoFollow = await reBatch.upsertItemTbeQty({ headspecid: '23879194042' }, 10, {
      headId: '234729131',
      postForm: async (ep) => {
        doCalls.push(ep);
        if (ep === 'call_to_be_executed.pro') return `<form id="estimation_measurement"><input name="itemHeadDesc"></form>`;
        if (ep === 'save_re_to_be_executed.pro') {
          return JSON.stringify({
            busstatus: 'T',
            specid: '777',
            curheadid: '234729131',
            estheadspecid: '23879194042',
            url: 'revised_estimation_to_be_executed_head.do',
          });
        }
        if (ep === 'revised_estimation_to_be_executed_head.do') {
          return `
            <div class="pt-measure-overlay" id="pt-measure-overlay1"><table id="measureTable"><tbody id="measure777">
              <tr><td>1</td><td colspan="2"><input type="hidden" name="itemDesc" value=""></td><td><input type="hidden" name="itemN" value="10.000"></td><td><input type="hidden" name="itemQty" value="10.000"></td><td>cum</td></tr>
            </tbody></table></div>
            <table id="pt-measurement"><tbody id="head_measure_tbody">
              <tr class="pt-measure-item"><td><input type="checkbox" class="measurementcheckboxes" name="measurementcheckbox" value="777"></td><td>1_1_1</td><td><a class="pt-dropdown-toggle">1</a></td><td><span>10.000</span> <span>/cum</span></td></tr>
            </tbody></table>
            <span id="measrementTotal">10.000</span>
          `;
        }
        throw new Error('Unexpected ' + ep);
      },
    });
    assert.equal(resDoFollow.ok, true);
    assert.equal(resDoFollow.tbeQty, 10);
    assert.equal(resDoFollow.hasDetailed, false);
    assert.deepEqual(doCalls, [
      'call_to_be_executed.pro',
      'save_re_to_be_executed.pro',
      'revised_estimation_to_be_executed_head.do',
    ]);
  }

  // H. Static CSP guard: re-batch.js must never use eval() or new Function()
  const fs = require('node:fs');
  const path = require('node:path');
  const { fileURLToPath } = require('node:url');
  const extDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const reBatchFinalSrc = fs.readFileSync(path.join(extDir, 're-batch.js'), 'utf8');
  assert.equal(/\beval\s*\(/.test(reBatchFinalSrc), false);
  assert.equal(/new\s+Function\s*\(/.test(reBatchFinalSrc), false);
}

// ---------------------------------------------------------------------------
// 16. Live e-MBook Pending-AE Edit/Delete Helpers, Controllers & UI Badge Tests
// ---------------------------------------------------------------------------
{
  // A. Full 3-row parseMbookPendingAeHtml preserves pendingBySpecId contract + populates entriesBySpecId
  const fullPendingHtml = `
    <table id="pt-specifications">
      <tr class="pt-sp-top specSelect head235101941450">
        <td rowspan="3">58</td>
        <td>MGN:1_76_1</td>
        <td>90.16.1.6</td>
        <td>24-11-2026</td>
      </tr>
      <tr class="pt-sp-middle specSelect head235101941450">
        <td colspan="5" onclick="selectSpec('head235101941450'); callnewmeasurementright_pending('23510194145','234144','27001')">
          <p class="sp-content">Laying pipe line</p>
        </td>
      </tr>
      <tr>
        <td colspan="3"><b>Total</b></td>
        <td><b>90.00000</b></td>
        <td><b>metre</b></td>
      </tr>
      <!-- Duplicate entryHeadId should be skipped -->
      <tr class="pt-sp-top specSelect head235101941450">
        <td rowspan="3">58</td><td>MGN:1_76_1</td><td>90.16.1.6</td><td>24-11-2026</td>
      </tr>
      <tr class="pt-sp-middle specSelect head235101941450">
        <td colspan="5" onclick="callnewmeasurementright_pending('23510194145','234144','27001')"><p class="sp-content">Duplicate</p></td>
      </tr>
      <tr><td colspan="3"><b>Total</b></td><td><b>90.00000</b></td><td><b>metre</b></td></tr>
    </table>
  `;
  const parsedFullPend = reBatch.parseMbookPendingAeHtml(fullPendingHtml);
  assert.equal(parsedFullPend.ok, true);
  assert.deepEqual(parsedFullPend.pendingBySpecId.get('23510194145'), {
    pendingQty: 90,
    entryCount: 1,
  });
  const entries58 = parsedFullPend.entriesBySpecId.get('23510194145');
  assert.equal(entries58.length, 1);
  assert.deepEqual(entries58[0], {
    entryHeadId: '27001',
    activityId: '234144',
    specId: '23510194145',
    slNo: '58',
    mgn: '1_76_1',
    specCode: '90.16.1.6',
    entryDate: '24-11-2026',
    desc: 'Laying pipe line',
    qty: 90,
    unit: 'metre',
  });

  // B. parseMbookEntryDetailsHtml scopes strictly to #t6 Draft tab and ignores #t7 Accepted tab
  const detailsHtml = `
    <div id="t6">
      <div id="menuContent">
        <a onclick="edit_measurement('234144','23510194145','','')">Edit</a>
        <a onclick="delete_measurement_common('23510194145','234144')">Delete</a>
      </div>
      <table id="pt-specifications2">
        <tbody>
          <tr class="pt-sp-top">
            <td><input type="checkbox" id="coefficientvalDraft" name="coefficientval"></td>
            <td colspan="5">4</td><td colspan="2">Normal Measurement</td><td>Asset</td>
          </tr>
          <tr class="pt-sp-top">
            <td><input type="checkbox" id="mcheckbox" name="mcheckbox" value="9901" checked="checked"></td>
            <td>Main trench</td><td>2</td><td>15.000</td><td>1.500</td><td>2.000</td><td>-</td><td>90.000</td><td>cum</td>
          </tr>
          <tr class="pt-sp-top">
            <td><input type="checkbox" id="mcheckbox" name="mcheckbox" value="9902" checked="checked"></td>
            <td>Side trench</td><td>1</td><td>—</td><td>—</td><td>—</td><td>0.5</td><td>5.000</td><td>cum</td>
          </tr>
        </tbody>
      </table>
    </div>
    <div id="t7">
      <table id="pt-specifications2">
        <tbody>
          <tr><td><input type="checkbox" name="mcheckbox" value="8888"></td><td>Accepted row</td><td>1</td><td>1</td><td>1</td><td>1</td><td>-</td><td>1.000</td><td>cum</td></tr>
        </tbody>
      </table>
    </div>
  `;
  const parsedDetails = reBatch.parseMbookEntryDetailsHtml(detailsHtml);
  assert.equal(parsedDetails.ok, true);
  assert.equal(parsedDetails.canEdit, true);
  assert.equal(parsedDetails.canDelete, true);
  assert.equal(parsedDetails.rows.length, 2);
  assert.equal(parsedDetails.rows[0].measurementId, '9901');
  assert.equal(parsedDetails.rows[0].cf, '');
  assert.equal(parsedDetails.rows[1].measurementId, '9902');
  assert.equal(parsedDetails.rows[1].length, '');
  assert.equal(parsedDetails.rows[1].cf, '0.5');

  const noDraftDetails = reBatch.parseMbookEntryDetailsHtml('<div id="t7"><table></table></div>');
  assert.equal(noDraftDetails.ok, true);
  assert.equal(noDraftDetails.rows.length, 0);

  // C. parseMbookEditFormHtml & buildMbookUpdateParams (-1 -> na, 0-based items, no mcheckbox, plain numbers only)
  const editFormHtml = `
    <form id="addmeasurementtabsaveform" method="post">
      <select id="coefficient" name="coefficient">
        <option value="-1" selected="selected">Coefficient</option>
        <option value="na">NA</option>
      </select>
      <input type="hidden" id="span_Text_global" name="span_Text_global" value="SPAN_1">
      <input type="hidden" id="estheadspec_id" name="estheadspecid" value="23510194145">
      <table><tbody>
        <tr id="rec-0">
          <td><input type="checkbox" name="mcheckbox" value="0"></td>
          <td>
            <input type="hidden" name="eMbookMeasurementsPojoItems[0].dataId" value="5501">
            <input type="hidden" name="eMbookMeasurementsPojoItems[0].measurementId" value="9901">
            <input type="text" name="eMbookMeasurementsPojoItems[0].measureddescription" value="Main trench">
          </td>
          <td><input type="text" name="eMbookMeasurementsPojoItems[0].measuredno" value="2"></td>
          <td><input type="text" name="eMbookMeasurementsPojoItems[0].measuredlength" value="15.000"></td>
          <td><input type="text" name="eMbookMeasurementsPojoItems[0].measuredbreadth" value=""></td>
          <td><input type="text" name="eMbookMeasurementsPojoItems[0].measureddepth" value=""></td>
          <td>
            <input type="text" name="eMbookMeasurementsPojoItems[0].combobx_id" value="">
            <input type="text" name="eMbookMeasurementsPojoItems[0].combobx" value="">
          </td>
          <td><input type="text" name="eMbookMeasurementsPojoItems[0].measuredquantity" value="30.000"></td>
        </tr>
        <tr id="rec-1">
          <td><input type="checkbox" name="mcheckbox" value="1"></td>
          <td>
            <input type="hidden" name="eMbookMeasurementsPojoItems[1].dataId" value="5502">
            <input type="hidden" name="eMbookMeasurementsPojoItems[1].measurementId" value="9902">
            <input type="text" name="eMbookMeasurementsPojoItems[1].measureddescription" value="Side trench">
          </td>
          <td><input type="text" name="eMbookMeasurementsPojoItems[1].measuredno" value="1"></td>
          <td><input type="text" name="eMbookMeasurementsPojoItems[1].measuredlength" value="10"></td>
          <td><input type="text" name="eMbookMeasurementsPojoItems[1].measuredbreadth" value=""></td>
          <td><input type="text" name="eMbookMeasurementsPojoItems[1].measureddepth" value=""></td>
          <td>
            <input type="text" name="eMbookMeasurementsPojoItems[1].combobx_id" value="12">
            <input type="text" name="eMbookMeasurementsPojoItems[1].combobx" value="0.5">
          </td>
          <td><input type="text" name="eMbookMeasurementsPojoItems[1].measuredquantity" value="5.000"></td>
        </tr>
      </tbody></table>
      <button type="button" onclick="saveMeasurementsEmbook('27001')">Save</button>
    </form>
  `;
  const parsedEdit = reBatch.parseMbookEditFormHtml(editFormHtml, '');
  assert.equal(parsedEdit.ok, true);
  assert.equal(parsedEdit.entryHeadId, '27001');
  assert.equal(parsedEdit.spanTextGlobal, 'SPAN_1');
  assert.equal(parsedEdit.estheadspecid, '23510194145');
  assert.equal(parsedEdit.coefficient, 'na');
  assert.equal(parsedEdit.rows.length, 2);
  assert.equal(parsedEdit.rows[1].combobxId, '12');
  assert.equal(parsedEdit.rows[1].combobx, '0.5');

  const builtOk = reBatch.buildMbookUpdateParams(parsedEdit, [
    { desc: 'Updated main', no: '3', length: '10', breadth: '', depth: '' },
    { desc: 'Side trench', no: '2', length: '5', breadth: '', depth: '' },
  ]);
  assert.equal(builtOk.ok, true);
  assert.equal(Object.prototype.hasOwnProperty.call(builtOk.params, 'mcheckbox'), false);
  assert.equal(builtOk.params.coefficient, 'na');
  assert.equal(builtOk.params['eMbookMeasurementsPojoItems[0].measuredno'], '3.000');
  assert.equal(builtOk.params['eMbookMeasurementsPojoItems[0].measuredbreadth'], '');
  assert.equal(builtOk.params['eMbookMeasurementsPojoItems[0].measuredquantity'], '30.000');
  assert.equal(builtOk.params['eMbookMeasurementsPojoItems[1].measuredquantity'], '5.000');
  assert.equal(builtOk.totalQty, 35);

  const builtFormulaRejected = reBatch.buildMbookUpdateParams(parsedEdit, [
    { desc: 'Formula', no: '2*3', length: '10', breadth: '', depth: '' },
    { desc: 'Side', no: '1', length: '5', breadth: '', depth: '' },
  ]);
  assert.equal(builtFormulaRejected.ok, false);

  // D. parseMbookMutationResponse contracts
  assert.equal(reBatch.parseMbookMutationResponse(JSON.stringify({ status: 'A' }), 'save').sessionExpired, true);
  assert.equal(
    reBatch.parseMbookMutationResponse(JSON.stringify({ busstatus: 'F', message: 'Invalid data' }), 'save').ok,
    false
  );
  assert.equal(
    reBatch.parseMbookMutationResponse(JSON.stringify({ message: 'Please choose coefficient' }), 'save').ok,
    false
  );
  assert.equal(
    reBatch.parseMbookMutationResponse(JSON.stringify({ message: 'Updated Successfully' }), 'save').ok,
    true
  );
  assert.equal(
    reBatch.parseMbookMutationResponse(JSON.stringify({ busstatus: 'T', message: 'Deleted' }), 'delete').ok,
    true
  );
  assert.equal(
    reBatch.parseMbookMutationResponse(JSON.stringify({ busstatus: 'F', message: 'Cannot delete' }), 'delete').ok,
    false
  );

  // E. Controllers: saveMbookPendingEntry & deleteMbookPendingRows (ordering, cross-heading cache sync, mismatch abort + restore, session-expired skip, open-form guard)
  {
    const calls = [];
    const multiHeadingCache = {
      byHeadingKey: new Map([
        [
          '2685432619|231119132',
          {
            context: { reEstId: '2685432619', headId: '231119132', activityId: '234144' },
            mbookTotalsBySpecId: new Map([['23510194145', 152]]),
            mbookPendingBySpecId: new Map([['23510194145', { pendingQty: 90, entryCount: 1 }]]),
            mbookPendingEntriesBySpecId: new Map(),
          },
        ],
        [
          '2685432619|234569128',
          {
            context: { reEstId: '2685432619', headId: '234569128', activityId: '234144' },
            mbookTotalsBySpecId: new Map([['23510194145', 152]]),
            mbookPendingBySpecId: new Map([['23510194145', { pendingQty: 90, entryCount: 1 }]]),
            mbookPendingEntriesBySpecId: new Map(),
          },
        ],
      ]),
      pendingAeByActivityId: new Map(),
      pendingEntriesAeByActivityId: new Map(),
    };

    const updatedPendingHtml = `
      <table id="pt-specifications">
        <tr class="pt-sp-top"><td rowspan="3">58</td><td>MGN:1_76_1</td><td>90.16.1.6</td><td>24-11-2026</td></tr>
        <tr class="pt-sp-middle"><td colspan="5" onclick="callnewmeasurementright_pending('23510194145','234144','27001')"><p class="sp-content">Updated</p></td></tr>
        <tr><td colspan="3"><b>Total</b></td><td><b>35.00000</b></td><td><b>cum</b></td></tr>
      </table>
    `;

    const saveRes = await reBatch.saveMbookPendingEntry({
      specId: '23510194145',
      entry: { entryHeadId: '27001', activityId: '234144', qty: 90 },
      rows: [
        { desc: 'Updated main', no: '3', length: '10', breadth: '', depth: '' },
        { desc: 'Side trench', no: '2', length: '5', breadth: '', depth: '' },
      ],
      expectedMeasurementIds: ['9901', '9902'],
      ctx: { reEstId: '2685432619', headId: '231119132', headOrderNo: '1', selTab: 'AM', selItem: '23909194064', activityId: '234144' },
      cache: multiHeadingCache,
      postForm: async (ep, params) => {
        calls.push({ ep, params });
        if (ep === 'newrightmeasurement_pending.pro') {
          assert.equal(params.measuredqty, '');
          return detailsHtml;
        }
        if (ep === 'mbookmeasurementedit.pro') {
          if (!Object.prototype.hasOwnProperty.call(params, 'span_text')) {
            const err = new Error('HTTP_400');
            err.statusCode = 400;
            err.endpoint = ep;
            err.detail = "Required parameter 'span_text' is not present.";
            throw err;
          }
          assert.equal(params.span_text, '');
          return editFormHtml;
        }
        if (ep === 'updateMeasurementsEmbook.pro') return JSON.stringify({ message: 'Saved successfully' });
        if (ep === 'mbook_pending_ae.pro') return updatedPendingHtml;
        if (ep === 'revised_estimation.pro') return '<input id="estEditId" value="999">';
        if (ep === 'change_re_heading.pro') return '<div>ok</div>';
        if (ep === 'call_to_be_executed.pro') return '<div>tbe</div>';
        throw new Error('Unexpected endpoint ' + ep);
      },
    });
    assert.equal(saveRes.ok, true);
    assert.deepEqual(
      calls.map((c) => c.ep),
      [
        'newrightmeasurement_pending.pro',
        'mbookmeasurementedit.pro',
        'updateMeasurementsEmbook.pro',
        'mbook_pending_ae.pro',
        'revised_estimation.pro',
        'change_re_heading.pro',
        'call_to_be_executed.pro',
      ]
    );
    // Accepted was 152 - 90 = 62; after save pending = 35 -> total = 97 across BOTH headings
    assert.equal(multiHeadingCache.byHeadingKey.get('2685432619|231119132').mbookTotalsBySpecId.get('23510194145'), 97);
    assert.equal(multiHeadingCache.byHeadingKey.get('2685432619|234569128').mbookTotalsBySpecId.get('23510194145'), 97);

    // Pre-write mismatch aborts before delete_measurement_common.pro & still runs restoreReSession
    calls.length = 0;
    const staleDel = await reBatch.deleteMbookPendingRows({
      specId: '23510194145',
      entry: { entryHeadId: '27001', activityId: '234144', qty: 35 },
      measurementIds: ['9909'],
      ctx: { reEstId: '2685432619', headId: '231119132', headOrderNo: '1', activityId: '234144' },
      cache: multiHeadingCache,
      postForm: async (ep) => {
        calls.push(ep);
        if (ep === 'newrightmeasurement_pending.pro') return detailsHtml;
        if (ep === 'revised_estimation.pro') return '<div>re</div>';
        if (ep === 'change_re_heading.pro') return '<div>ok</div>';
        throw new Error('Must not call ' + ep);
      },
    });
    assert.equal(staleDel.ok, false);
    assert.equal(staleDel.stale, true);
    assert.deepEqual(calls, ['newrightmeasurement_pending.pro', 'revised_estimation.pro', 'change_re_heading.pro']);

    // SESSION_EXPIRED skips restoreReSession
    calls.length = 0;
    const sessExpRes = await reBatch.deleteMbookPendingRows({
      specId: '23510194145',
      entry: { entryHeadId: '27001', activityId: '234144', qty: 35 },
      measurementIds: ['9901'],
      ctx: { reEstId: '2685432619', headId: '231119132', activityId: '234144' },
      postForm: async (ep) => {
        calls.push(ep);
        if (ep === 'newrightmeasurement_pending.pro') return JSON.stringify({ status: 'A' });
        throw new Error('Should not restore after SESSION_EXPIRED: ' + ep);
      },
    });
    assert.equal(sessExpRes.ok, false);
    assert.equal(sessExpRes.sessionExpired, true);
    assert.deepEqual(calls, ['newrightmeasurement_pending.pro']);

    // Open measurement form guard makes 0 requests
    calls.length = 0;
    const blockedOpenForm = await reBatch.saveMbookPendingEntry({
      specId: '23510194145',
      entry: { entryHeadId: '27001', activityId: '234144' },
      rows: [],
      expectedMeasurementIds: ['9901'],
      ctx: { hasMeasurementFormOpen: true, activityId: '234144' },
      postForm: async (ep) => {
        calls.push(ep);
        return '';
      },
    });
    assert.equal(blockedOpenForm.ok, false);
    assert.equal(blockedOpenForm.formOpen, true);
    assert.equal(calls.length, 0);
  }

  // F. Clickable badge rendering in formatModalMbookCellHtml
  {
    const htmlWithPend = reBatch.formatModalMbookCellHtml(
      {
        hasMbookSource: true,
        mbookAcceptedQty: 62,
        mbookPendingQty: 89.4,
        mbookTotalQty: 151.4,
        mbookPendingCount: 2,
        hasPendingAe: true,
        hasUnsyncedMbook: false,
      },
      '23510194145'
    );
    assert.match(htmlWithPend, /<button[^>]+class="p3h-re-mb-pending p3h-re-mb-pending-btn"[^>]+data-specid="23510194145"/);

    const htmlNoPend = reBatch.formatModalMbookCellHtml(
      {
        hasMbookSource: true,
        mbookAcceptedQty: 62,
        mbookPendingQty: 0,
        mbookTotalQty: 62,
        mbookPendingCount: 0,
        hasPendingAe: false,
        hasUnsyncedMbook: false,
      },
      '23510194145'
    );
    assert.equal(/p3h-re-mb-pending-btn/.test(htmlNoPend), false);
  }

  // G. Regression tests for mbookmeasurementedit.pro span_text: '' + HTTP_400 ProblemDetail diagnostics + per-entry isolation
  {
    const loadCalls = [];
    const loadRes = await reBatch.loadMbookPendingEntries({
      specId: '23510194145',
      entries: [{ entryHeadId: '27001', activityId: '234144', qty: 90 }],
      ctx: { reEstId: '2685432619', headId: '231119132', headOrderNo: '1', activityId: '234144' },
      postForm: async (ep, params) => {
        loadCalls.push({ ep, params });
        if (ep === 'newrightmeasurement_pending.pro') {
          assert.equal(params.measuredqty, '');
          return detailsHtml;
        }
        if (ep === 'mbookmeasurementedit.pro') {
          assert.equal(params.span_text, '');
          return editFormHtml;
        }
        if (ep === 'revised_estimation.pro') return '<input id="estEditId" value="999">';
        if (ep === 'change_re_heading.pro') return '<div>ok</div>';
        throw new Error('Unexpected endpoint ' + ep);
      },
    });
    assert.equal(loadRes.ok, true);
    assert.equal(loadRes.entries.length, 1);
    assert.equal(loadRes.entries[0].loadError, '');
    assert.equal(loadRes.entries[0].editMeta.entryHeadId, '27001');
    assert.deepEqual(
      loadCalls.map((c) => c.ep),
      ['newrightmeasurement_pending.pro', 'mbookmeasurementedit.pro', 'revised_estimation.pro', 'change_re_heading.pro']
    );

    // Per-entry isolation when one entry throws HTTP_400 ProblemDetail
    let isoResSawFirst = false;
    const isoRes = await reBatch.loadMbookPendingEntries({
      specId: '23510194145',
      entries: [
        { entryHeadId: '27001', activityId: '234144', qty: 90 },
        { entryHeadId: '27002', activityId: '234144', qty: 35 },
      ],
      ctx: { reEstId: '2685432619', headId: '231119132', headOrderNo: '1', activityId: '234144' },
      postForm: async (ep, params) => {
        if (ep === 'newrightmeasurement_pending.pro') return detailsHtml;
        if (ep === 'mbookmeasurementedit.pro') {
          if (params.colList === '9901,9902' && !isoResSawFirst) {
            isoResSawFirst = true;
            const err = new Error('HTTP_400');
            err.statusCode = 400;
            err.endpoint = 'mbookmeasurementedit.pro';
            err.detail = 'Bad param';
            throw err;
          }
          return editFormHtml;
        }
        if (ep === 'revised_estimation.pro') return '<input id="estEditId" value="999">';
        if (ep === 'change_re_heading.pro') return '<div>ok</div>';
        throw new Error('Unexpected endpoint ' + ep);
      },
    });
    assert.equal(isoRes.ok, true);
    assert.equal(isoRes.entries.length, 2);
    assert.equal(isoRes.entries[0].loadError, 'HTTP_400 (mbookmeasurementedit.pro): Bad param');
    assert.equal(isoRes.entries[0].details.rows.length, 2);
    assert.equal(isoRes.entries[0].editMeta, null);
    assert.equal(isoRes.entries[1].loadError, '');
    assert.equal(isoRes.entries[1].editMeta.rows.length, 2);
  }

  // H. extractor.postForm attaches err.detail and err.endpoint on Spring Boot ProblemDetail HTTP 400
  {
    const origFetch2 = globalThis.fetch;
    const origGtoken2 = globalThis.GTOKEN;
    try {
      globalThis.GTOKEN = 'T_HTTP400';
      globalThis.fetch = async () => ({
        ok: false,
        status: 400,
        url: 'https://price3.kerala.gov.in/price3_pwd/mbookmeasurementedit.pro',
        headers: { get: () => null },
        text: async () =>
          JSON.stringify({
            type: 'about:blank',
            title: 'Bad Request',
            status: 400,
            detail: "Required parameter 'span_text' is not present.",
            instance: '/price3_pwd/mbookmeasurementedit.pro',
          }),
      });
      await assert.rejects(
        () => extractor.postForm('mbookmeasurementedit.pro', { colList: '9901' }, true),
        (err) =>
          err &&
          err.message === 'HTTP_400' &&
          err.statusCode === 400 &&
          err.endpoint === 'mbookmeasurementedit.pro' &&
          err.detail === "Required parameter 'span_text' is not present."
      );
    } finally {
      globalThis.fetch = origFetch2;
      globalThis.GTOKEN = origGtoken2;
    }
  }
}

// ---------------------------------------------------------------------------
// 17. RE Helper Modal Upgrades (Split-Up Card, Demoted Delete, Heading Switcher, Sync Overlay)
// ---------------------------------------------------------------------------
{
  const fs = require('node:fs');
  const path = require('node:path');
  const { fileURLToPath } = require('node:url');
  const extDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const reBatchSrc = fs.readFileSync(path.join(extDir, 're-batch.js'), 'utf8');
  const overlayCssSrc = fs.readFileSync(path.join(extDir, 'overlay.css'), 'utf8');

  // 17.A TBE Cell & Split-Up Card Contract
  {
    assert.equal(typeof reBatch.formatModalTbeCellHtml, 'function');
    const item = { headspecid: '23510194145' };
    const plainHtml = reBatch.formatModalTbeCellHtml(item, {
      reTbeQty: 12.5,
      isDoubledTbe: false,
      dprBalanceQty: 5,
    });
    const doubledHtml = reBatch.formatModalTbeCellHtml(item, {
      reTbeQty: 100,
      isDoubledTbe: true,
      dprBalanceQty: 0,
    });

    for (const html of [plainHtml, doubledHtml]) {
      const cellDoc = parseMiniHtml(html);
      assert.ok(cellDoc.querySelector('input.p3h-re-tbe-input'));
      assert.ok(cellDoc.querySelector('.p3h-re-row-bal-btn'));
      assert.ok(cellDoc.querySelector('.p3h-re-row-del-btn'));
      assert.equal(cellDoc.querySelector('.p3h-re-split-toggle'), null);
      assert.equal(cellDoc.querySelector('.p3h-re-split-caret'), null);
      assert.equal(cellDoc.querySelector('.p3h-re-split-count'), null);
      assert.equal(html.includes('p3h-re-split-toggle'), false);
      assert.equal(html.includes('p3h-re-split-caret'), false);
      assert.equal(html.includes('p3h-re-split-count'), false);
    }

    assert.equal(reBatchSrc.includes('p3h-re-split-row'), false);
    assert.equal(reBatchSrc.includes('p3h-re-split-toggle'), false);
    assert.ok(reBatchSrc.includes('p3h-re-split-backdrop'));
    assert.ok(reBatchSrc.includes('p3h-re-split-card'));
    assert.ok(reBatchSrc.includes('p3h-re-split-save-btn'));
    assert.ok(reBatchSrc.includes('p3h-re-split-cancel-btn'));
    assert.ok(reBatchSrc.includes('openSplitCard'));
    assert.ok(reBatchSrc.includes('closeSplitCard'));
  }

  // 17.B Demoted Delete Button Contract
  {
    const footerMatch = reBatchSrc.match(/<div class="p3h-re-footer-actions">[\s\S]*?<\/div>/);
    assert.ok(footerMatch, 'Expected .p3h-re-footer-actions markup in re-batch.js');
    const footerHtml = footerMatch[0];
    const footerDoc = parseMiniHtml(footerHtml);
    const delBtn = footerDoc.querySelector('#p3h-re-delete-btn');
    const cancelBtn = footerDoc.querySelector('#p3h-re-cancel-btn');
    assert.ok(delBtn, 'Expected #p3h-re-delete-btn in footer');
    assert.ok(cancelBtn, 'Expected #p3h-re-cancel-btn in footer');
    const delClasses = delBtn.className.split(/\s+/);
    assert.ok(delClasses.includes('p3h-btn-muted-danger'));
    assert.equal(delClasses.includes('p3h-btn-danger-solid'), false);
    assert.ok(
      footerHtml.indexOf('p3h-re-delete-btn') < footerHtml.indexOf('p3h-re-cancel-btn'),
      'Delete button must appear before Close/Cancel button in .p3h-re-footer-actions'
    );
    assert.ok(overlayCssSrc.includes('.p3h-btn-muted-danger'));
  }

  // 17.C In-Modal Heading Switcher & Background Pre-Sync Session Safety
  {
    assert.equal(typeof reBatch.extractReHeadingsList, 'function');
    const headingsDoc = parseMiniHtml(`
      <div class="pt-left-est">
        <div class="pt-number-scroll">
          <a onclick="re_change_heading(101)" class="active"><b class="num">1</b><span class="text">Earthwork</span></a>
          <a onclick="re_change_heading(102)"><b class="num">2</b><span class="text">Concrete</span></a>
        </div>
      </div>
    `);
    for (const a of headingsDoc.querySelectorAll('.pt-left-est .pt-number-scroll a')) {
      a.classList = {
        contains: (c) => (a.className || '').split(/\s+/).includes(c),
      };
    }
    const headings = reBatch.extractReHeadingsList(headingsDoc);
    assert.equal(headings.length, 2);
    assert.equal(headings[0].headId, '101');
    assert.equal(headings[0].orderNo, '1');
    assert.equal(headings[0].name, 'Earthwork');
    assert.equal(headings[0].isActive, true);
    assert.ok(typeof headings[0].label === 'string' && headings[0].label.includes('Earthwork'));
    assert.equal(headings[1].headId, '102');
    assert.equal(headings[1].orderNo, '2');
    assert.equal(headings[1].name, 'Concrete');
    assert.equal(headings[1].isActive, false);
    assert.ok(typeof headings[1].label === 'string' && headings[1].label.includes('Concrete'));

    const bgCalls = [];
    const bgDoc = parseMiniHtml(`
      <div>
        <input type="hidden" id="estEditId" value="23021474307">
        <div class="pt-left-est">
          <div class="pt-number-scroll">
            <a onclick="re_change_heading(101)" class="active"><b class="num">1</b><span class="text">Earthwork</span></a>
            <a onclick="re_change_heading(102)"><b class="num">2</b><span class="text">Concrete</span></a>
          </div>
        </div>
      </div>
    `);
    const activeCtx = {
      reEstId: '2685432619',
      headId: '101',
      headOrderNo: '1',
      selTab: 'AH',
      selItem: '',
      activityId: '234144',
    };
    const targetCtx = {
      reEstId: '2685432619',
      headId: '102',
      headOrderNo: '2',
      selTab: 'AH',
      selItem: '',
      activityId: '234144',
    };
    const bgRes = await reBatch.fetchReHeadingHelperData({
      doc: bgDoc,
      bridgeCtx: { curHeadId: '101', headOrderNo: '1', selTab: 'AH', selItem: '' },
      contextOverride: targetCtx,
      forceRefresh: true,
      restoreCtx: activeCtx,
      cache: {
        byHeadingKey: new Map(),
        pendingAeByActivityId: new Map(),
        pendingEntriesAeByActivityId: new Map(),
        dprTotalsByDprEstId: new Map(),
      },
      postForm: async (ep, params) => {
        bgCalls.push({ ep, params });
        if (ep === 're_deviation_statement.pro') return '<table id="pt-specifications"></table>';
        if (ep === 'embookAE_pending_head.pro') return '<table id="pt-specifications"></table>';
        if (ep === 'mbook_pending_ae.pro') return '<table id="pt-specifications"></table>';
        if (ep === 'revised_estimation.pro') return '<input type="hidden" id="estEditId" value="23021474307">';
        if (ep === 'change_re_heading.pro') return '<div>ok</div>';
        throw new Error('Unexpected endpoint: ' + ep);
      },
    });
    assert.equal(bgRes.ok, true);
    const restoreHeadingCalls = bgCalls.filter((c) => c.ep === 'change_re_heading.pro');
    assert.ok(restoreHeadingCalls.length >= 1);
    for (const c of restoreHeadingCalls) {
      assert.equal(c.params.estHeadid, '101');
    }

    assert.ok(reBatchSrc.includes('p3h-re-heading-select'));
    assert.ok(reBatchSrc.includes('p3h-re-head-prev'));
    assert.ok(reBatchSrc.includes('p3h-re-head-next'));
    assert.ok(reBatchSrc.includes('p3h-re-bg-sync-pill'));
  }

  // 17.D Prominent Sync Overlay Contract
  {
    assert.ok(reBatchSrc.includes('p3h-re-sync-overlay'));
    assert.ok(reBatchSrc.includes('p3h-re-sync-card'));
    assert.ok(reBatchSrc.includes('p3h-re-sync-title'));
    assert.ok(reBatchSrc.includes('p3h-re-sync-step'));
    assert.ok(reBatchSrc.includes('p3h-re-sync-bar-fill'));
    assert.ok(reBatchSrc.includes('p3h-re-pbar-indeterminate'));
    assert.ok(overlayCssSrc.includes('.p3h-re-sync-overlay'));
    assert.ok(overlayCssSrc.includes('.p3h-re-sync-spinner'));
    assert.ok(overlayCssSrc.includes('.p3h-re-pbar-indeterminate'));
  }
}

// ---------------------------------------------------------------------------
// 18. RE Optimistic Patch, Prefetch Spec Snapshot, Abort Restore & Bridge AJAX
// ---------------------------------------------------------------------------
{
  const fs = require('node:fs');
  const path = require('node:path');
  const { fileURLToPath } = require('node:url');
  const vm = require('node:vm');
  const extDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

  const makeFreshCache = () => ({
    byHeadingKey: new Map(),
    pendingAeByActivityId: new Map(),
    pendingEntriesAeByActivityId: new Map(),
    dprTotalsByDprEstId: new Map(),
  });

  // 18.A restoreReSession onlyEnterReMode & shouldSkipHeadingRestore abort
  {
    const make18ADoc = () =>
      parseMiniHtml(`
        <div>
          <input type="hidden" id="estEditId" value="11223344">
          <div class="pt-left-est">
            <div class="pt-number-scroll">
              <a onclick="re_change_heading('101')" class="active"><b class="num">1</b><span class="text">Heading 1</span></a>
            </div>
          </div>
          <div id="pt-slide-right">
            <ul id="tabs">
              <li class="pt-tab-right"><a id="updateMeasurementsMbook" onclick="updateREMbookMeasurements('2685432619')">Sync</a></li>
            </ul>
          </div>
        </div>
      `);

    // 1) Pre-fetch abort: 0 POSTs
    {
      const calls = [];
      const res = await reBatch.fetchReHeadingHelperData({
        doc: make18ADoc(),
        bridgeCtx: { curHeadId: '101', headOrderNo: '1', selTab: 'AM', selItem: '999' },
        shouldAbort: () => true,
        shouldSkipHeadingRestore: () => true,
        cache: makeFreshCache(),
        postForm: async (ep, params) => {
          calls.push({ ep, params });
          return '<div>ok</div>';
        },
      });
      assert.equal(res.ok, false);
      assert.equal(res.aborted, true);
      assert.equal(calls.length, 0);
    }

    // 2) Mid-fetch abort after revised_estimation_basic_details.pro with shouldSkipHeadingRestore: true & restoreCtx.reEstId
    {
      const doc2 = make18ADoc();
      const calls = [];
      let abortNow = false;
      const res = await reBatch.fetchReHeadingHelperData({
        doc: doc2,
        bridgeCtx: { curHeadId: '101', headOrderNo: '1', selTab: 'AM', selItem: '999' },
        restoreCtx: { reEstId: '2685432619', headId: '101', headOrderNo: '1', selTab: 'AM', selItem: '999' },
        shouldAbort: () => abortNow,
        shouldSkipHeadingRestore: () => true,
        cache: makeFreshCache(),
        postForm: async (ep, params) => {
          calls.push({ ep, params });
          if (ep === 'revised_estimation_basic_details.pro') {
            abortNow = true;
            return '<div>[ PWD/BLDG/EST/93382/2021_17_1_1 ]</div>';
          }
          if (ep === 'revised_estimation.pro') return '<input type="hidden" id="estEditId" value="99887766">';
          if (ep === 're_deviation_statement.pro') return '<table id="pt-specifications"></table>';
          if (ep === 'embookAE_pending_head.pro') return '<table id="pt-specifications"></table>';
          if (ep === 'mbook_pending_ae.pro') return '<table id="pt-specifications"></table>';
          return '<div>ok</div>';
        },
      });
      assert.equal(res.ok, false);
      assert.equal(res.aborted, true);
      assert.deepEqual(
        calls.map((c) => c.ep),
        ['revised_estimation_basic_details.pro', 'revised_estimation.pro']
      );
      assert.equal(doc2.getElementById('estEditId').value, '99887766');
    }

    // 3) Mid-fetch abort with restoreCtx.reEstId === '' and shouldSkipHeadingRestore: true -> 0 restore POSTs
    {
      const doc3 = make18ADoc();
      const calls = [];
      let abortNow = false;
      const res = await reBatch.fetchReHeadingHelperData({
        doc: doc3,
        bridgeCtx: { curHeadId: '101', headOrderNo: '1', selTab: 'AH', selItem: '' },
        restoreCtx: { reEstId: '', headId: '101', selTab: 'AH', selItem: '' },
        shouldAbort: () => abortNow,
        shouldSkipHeadingRestore: () => true,
        cache: makeFreshCache(),
        postForm: async (ep, params) => {
          calls.push({ ep, params });
          if (ep === 'revised_estimation_basic_details.pro') {
            abortNow = true;
            return '<div>[ PWD/BLDG/EST/93382/2021_17_1_1 ]</div>';
          }
          if (ep === 'revised_estimation.pro') return '<input type="hidden" id="estEditId" value="99887766">';
          if (ep === 're_deviation_statement.pro') return '<table id="pt-specifications"></table>';
          if (ep === 'embookAE_pending_head.pro') return '<table id="pt-specifications"></table>';
          if (ep === 'mbook_pending_ae.pro') return '<table id="pt-specifications"></table>';
          return '<div>ok</div>';
        },
      });
      assert.equal(res.ok, false);
      assert.equal(res.aborted, true);
      assert.deepEqual(
        calls.map((c) => c.ep),
        ['revised_estimation_basic_details.pro']
      );
    }

    // 4) Mid-fetch abort WITHOUT shouldSkipHeadingRestore -> full restore sequence runs
    {
      const doc4 = make18ADoc();
      const calls = [];
      let abortNow = false;
      const res = await reBatch.fetchReHeadingHelperData({
        doc: doc4,
        bridgeCtx: { curHeadId: '101', headOrderNo: '1', selTab: 'AM', selItem: '999' },
        restoreCtx: { reEstId: '2685432619', headId: '101', headOrderNo: '1', selTab: 'AM', selItem: '999' },
        shouldAbort: () => abortNow,
        cache: makeFreshCache(),
        postForm: async (ep, params) => {
          calls.push({ ep, params });
          if (ep === 'revised_estimation_basic_details.pro') {
            abortNow = true;
            return '<div>[ PWD/BLDG/EST/93382/2021_17_1_1 ]</div>';
          }
          if (ep === 'revised_estimation.pro') return '<input type="hidden" id="estEditId" value="99887766">';
          if (ep === 're_deviation_statement.pro') return '<table id="pt-specifications"></table>';
          if (ep === 'embookAE_pending_head.pro') return '<table id="pt-specifications"></table>';
          if (ep === 'mbook_pending_ae.pro') return '<table id="pt-specifications"></table>';
          return '<div>ok</div>';
        },
      });
      assert.equal(res.ok, false);
      assert.equal(res.aborted, true);
      assert.deepEqual(
        calls.map((c) => c.ep),
        [
          'revised_estimation_basic_details.pro',
          'revised_estimation.pro',
          'change_re_heading.pro',
          'call_to_be_executed.pro',
        ]
      );
    }

    // 5) Direct restoreReSession with { onlyEnterReMode: true }
    {
      const doc5a = make18ADoc();
      const calls5a = [];
      await reBatch.restoreReSession(
        { reEstId: '2685432619', headId: '101', headOrderNo: '1', selTab: 'AM', selItem: '999' },
        async (ep, params) => {
          calls5a.push({ ep, params });
          return '<input type="hidden" id="estEditId" value="55667788">';
        },
        doc5a,
        null,
        { onlyEnterReMode: true }
      );
      assert.deepEqual(
        calls5a.map((c) => c.ep),
        ['revised_estimation.pro']
      );
      assert.equal(doc5a.getElementById('estEditId').value, '55667788');

      const doc5b = make18ADoc();
      const calls5b = [];
      await reBatch.restoreReSession(
        { reEstId: '', headId: '101', headOrderNo: '1', selTab: 'AM', selItem: '999' },
        async (ep, params) => {
          calls5b.push({ ep, params });
          return '<div>ok</div>';
        },
        doc5b,
        null,
        { onlyEnterReMode: true }
      );
      assert.equal(calls5b.length, 0);
    }
  }

  // 18.B fetchReHeadingHelperData prefetchSpecHtml: true
  {
    const make18BDoc = () =>
      parseMiniHtml(`
        <div>
          <ul id="pt-side-menu-full">
            <li>
              <span>work</span>
              <ul>
                <li>
                  <span>Composite Electrical Work[PWD/BLDG/EST/93382/2021_17_1_1]</span>
                  <ul>
                    <li><a onclick="call_basicestimation('tok','237685685')">DPR</a></li>
                    <li><a onclick="callembook('234144')">eMbook</a></li>
                    <li><a onclick="callre('234307')">Revised Estimate</a></li>
                  </ul>
                </li>
              </ul>
            </li>
          </ul>
          <div id="pt-heading">
            <h6 class="heading">[ PWD/BLDG/EST/93382/2021_17_1_1/RE 3 ] Test Work</h6>
          </div>
          <div id="pt-parent">
            <input type="hidden" id="estEditId" value="23021474307">
            <div class="pt-left-est">
              <div class="pt-number-scroll">
                <a onclick="re_change_heading('231119132')" class="active">
                  <input type="hidden" id="headorderNo231119132" value="1">
                  <b class="num">1</b><span class="text">Electrification</span>
                </a>
                <a onclick="re_change_heading('234569128')">
                  <input type="hidden" id="headorderNo234569128" value="2">
                  <b class="num">2</b><span class="text">Fire protection</span>
                </a>
              </div>
            </div>
            <div id="pt-slide-right">
              <ul id="tabs">
                <li class="pt-tab-right"><a id="updateMeasurementsMbook" onclick="updateREMbookMeasurements('2685432619')">Sync</a></li>
              </ul>
            </div>
          </div>
        </div>
      `);

    const detachedSpecHtml = `
      <div>
        <table id="pt-specifications">
          <tbody>
            <tr id="td-23510194145" class="pt-sp-top specSelect specSelect23510194145">
              <td class="text-center" onclick="re_to_be_executed(23510194145);">1</td>
              <td colspan="2" onclick="re_to_be_executed(23510194145);"><span class="sp-version">90.16.1.6</span></td>
              <td></td>
            </tr>
            <tr class="pt-sp-middle specSelect specSelect23510194145">
              <td rowspan="2"></td>
              <td colspan="3"><p class="sp-content">Fire alarm cable</p><div class="pt-wz"></div></td>
            </tr>
            <tr class="pt-sp-bottom specSelect specSelect23510194145">
              <td><span>10.0</span> <span>metre</span></td>
              <td><span>@ 100.00</span></td>
              <td><span class="amount-single">₹1000.00</span></td>
            </tr>
          </tbody>
        </table>
        <table id="pt-specifications2">
          <tbody>
            <tr class="pt-sp-top" id="tr-231119132">
              <td>1</td><td>Electrification</td>
              <td>₹500.00<input type="hidden" id="headtotal1" name="headtotal" class="headtotal" value="500.00"></td>
              <td>₹500.00</td>
            </tr>
            <tr class="pt-sp-top" id="tr-234569128">
              <td>2</td><td>Fire protection</td>
              <td>₹1000.00<input type="hidden" id="headtotal2" name="headtotal" class="headtotal" value="1000.00"></td>
              <td>₹1500.00</td>
            </tr>
          </tbody>
        </table>
      </div>
    `;

    // 1) prefetchSpecHtml: true with valid detached HTML
    {
      const calls = [];
      const cache = makeFreshCache();
      const res = await reBatch.fetchReHeadingHelperData({
        doc: make18BDoc(),
        bridgeCtx: { curHeadId: '231119132', headOrderNo: '1', selTab: 'AH', selItem: '' },
        contextOverride: { headId: '234569128', headOrderNo: '2', headingName: 'Fire protection' },
        restoreCtx: { reEstId: '2685432619', headId: '231119132', headOrderNo: '1', selTab: 'AH', selItem: '' },
        prefetchSpecHtml: true,
        forceRefresh: true,
        cache,
        postForm: async (ep, params) => {
          calls.push({ ep, params });
          if (ep === 'change_re_heading.pro') {
            return params.estHeadid === '234569128' ? detachedSpecHtml : '<div>ok</div>';
          }
          if (ep === 're_deviation_statement.pro') return '<table id="pt-specifications"></table>';
          if (ep === 'showApprovedHeadSpecs.pro' || ep === 'approvedEstimationView.pro') {
            return '<table id="pt-specifications"></table>';
          }
          if (ep === 'showApprovedHeadingList.pro') {
            return '<table id="pt-specifications2"><tr class="pt-sp-top"><td>1</td><td>E</td><td>500.00</td><td>500.00</td></tr></table>';
          }
          if (ep === 'embookAE_pending_head.pro') return '<table id="pt-specifications"></table>';
          if (ep === 'mbook_pending_ae.pro') return '<table id="pt-specifications"></table>';
          if (ep === 'revised_estimation.pro') return '<input type="hidden" id="estEditId" value="23021474307">';
          throw new Error('Unexpected endpoint: ' + ep);
        },
      });
      assert.equal(calls[0].ep, 'change_re_heading.pro');
      assert.equal(res.ok, true);
      assert.ok(res.bundle && res.bundle.specSnapshot);
      assert.equal(res.bundle.specSnapshot.headId, '234569128');
      assert.equal(res.bundle.specSnapshot.headingName, 'Fire protection');
      assert.ok(res.bundle.specSnapshot.items.length >= 1);
      assert.equal(res.bundle.specSnapshot.pageTotals && res.bundle.specSnapshot.pageTotals.ok, true);
      assert.equal(typeof reBatch.getCachedHeadingSpecSnapshot, 'function');
      const cachedSnap = reBatch.getCachedHeadingSpecSnapshot('2685432619', '234569128', cache);
      assert.deepEqual(cachedSnap, res.bundle.specSnapshot);
    }

    // 2) prefetchSpecHtml: true with empty/non-table HTML -> specSnapshot === null, cache still populated
    {
      const cache2 = makeFreshCache();
      const res2 = await reBatch.fetchReHeadingHelperData({
        doc: make18BDoc(),
        bridgeCtx: { curHeadId: '231119132', headOrderNo: '1', selTab: 'AH', selItem: '' },
        contextOverride: { headId: '234569128', headOrderNo: '2', headingName: 'Fire protection' },
        restoreCtx: { reEstId: '2685432619', headId: '231119132', headOrderNo: '1', selTab: 'AH', selItem: '' },
        prefetchSpecHtml: true,
        forceRefresh: true,
        cache: cache2,
        postForm: async (ep) => {
          if (ep === 'change_re_heading.pro') return '<div>no table</div>';
          if (ep === 're_deviation_statement.pro') return '<table id="pt-specifications"></table>';
          if (ep === 'showApprovedHeadSpecs.pro' || ep === 'approvedEstimationView.pro') {
            return '<table id="pt-specifications"></table>';
          }
          if (ep === 'showApprovedHeadingList.pro') {
            return '<table id="pt-specifications2"><tr class="pt-sp-top"><td>1</td><td>E</td><td>500.00</td><td>500.00</td></tr></table>';
          }
          if (ep === 'embookAE_pending_head.pro') return '<table id="pt-specifications"></table>';
          if (ep === 'mbook_pending_ae.pro') return '<table id="pt-specifications"></table>';
          if (ep === 'revised_estimation.pro') return '<input type="hidden" id="estEditId" value="23021474307">';
          throw new Error('Unexpected endpoint: ' + ep);
        },
      });
      assert.equal(res2.ok, true);
      assert.equal(res2.bundle.specSnapshot, null);
      assert.equal(cache2.byHeadingKey.has('2685432619|234569128'), true);
    }

    // 3) Without prefetchSpecHtml -> change_re_heading.pro is NOT called at index 0 (only in restore at the end)
    {
      const calls3 = [];
      const res3 = await reBatch.fetchReHeadingHelperData({
        doc: make18BDoc(),
        bridgeCtx: { curHeadId: '231119132', headOrderNo: '1', selTab: 'AH', selItem: '' },
        contextOverride: { headId: '234569128', headOrderNo: '2', headingName: 'Fire protection' },
        restoreCtx: { reEstId: '2685432619', headId: '231119132', headOrderNo: '1', selTab: 'AH', selItem: '' },
        forceRefresh: true,
        cache: makeFreshCache(),
        postForm: async (ep, params) => {
          calls3.push({ ep, params });
          if (ep === 'change_re_heading.pro') return detachedSpecHtml;
          if (ep === 're_deviation_statement.pro') return '<table id="pt-specifications"></table>';
          if (ep === 'showApprovedHeadSpecs.pro' || ep === 'approvedEstimationView.pro') {
            return '<table id="pt-specifications"></table>';
          }
          if (ep === 'showApprovedHeadingList.pro') {
            return '<table id="pt-specifications2"><tr class="pt-sp-top"><td>1</td><td>E</td><td>500.00</td><td>500.00</td></tr></table>';
          }
          if (ep === 'embookAE_pending_head.pro') return '<table id="pt-specifications"></table>';
          if (ep === 'mbook_pending_ae.pro') return '<table id="pt-specifications"></table>';
          if (ep === 'revised_estimation.pro') return '<input type="hidden" id="estEditId" value="23021474307">';
          throw new Error('Unexpected endpoint: ' + ep);
        },
      });
      assert.equal(res3.ok, true);
      assert.notEqual(calls3[0].ep, 'change_re_heading.pro');
      assert.equal(calls3[calls3.length - 1].ep, 'change_re_heading.pro');
    }
  }

  // 18.C applyOptimisticRePagePatch round-trip & safety guards
  {
    assert.equal(typeof reBatch.applyOptimisticRePagePatch, 'function');
    const patchDoc = parseMiniHtml(`
      <div>
        <div class="pt-left-est">
          <div class="pt-number-scroll">
            <a onclick="re_change_heading('231119132')" class="active">
              <input type="hidden" id="headorderNo231119132" value="1">
              <b class="num">1</b><span class="text">Electrification</span>
            </a>
          </div>
        </div>
        <div id="specView">
          <table id="pt-specifications">
            <tbody>
              <tr id="td-1001" class="pt-sp-top specSelect specSelect1001">
                <td class="text-center" onclick="re_to_be_executed(1001);">1</td>
                <td colspan="2" onclick="re_to_be_executed(1001);"><span class="sp-version">1.1</span></td>
                <td></td>
              </tr>
              <tr class="pt-sp-middle specSelect specSelect1001">
                <td rowspan="2"></td>
                <td colspan="3"><p class="sp-content">Item 1001</p><div class="pt-wz"></div></td>
              </tr>
              <tr class="pt-sp-bottom specSelect specSelect1001">
                <td><span>5.0</span> <span>nos</span></td>
                <td><span>@ 100.00</span></td>
                <td><span class="amount-single">₹500.00</span></td>
              </tr>

              <tr id="td-1002" class="pt-sp-top specSelect specSelect1002">
                <td class="text-center" onclick="re_to_be_executed(1002);">2</td>
                <td colspan="2" onclick="re_to_be_executed(1002);"><span class="sp-version">1.2</span></td>
                <td></td>
              </tr>
              <tr class="pt-sp-middle specSelect specSelect1002">
                <td rowspan="2"></td>
                <td colspan="3"><p class="sp-content">Item 1002</p><div class="pt-wz"></div></td>
              </tr>
              <tr class="pt-sp-bottom specSelect specSelect1002">
                <td><span>3.0</span> <span>nos</span></td>
                <td><span>@ 200.00</span></td>
                <td><span class="amount-single">₹600.00</span></td>
              </tr>

              <tr id="td-1003" class="pt-sp-top specSelect specSelect1003">
                <td class="text-center" onclick="re_to_be_executed(1003);">3</td>
                <td colspan="2" onclick="re_to_be_executed(1003);"><span class="sp-version">1.3</span></td>
                <td></td>
              </tr>
              <tr class="pt-sp-middle specSelect specSelect1003">
                <td rowspan="2"></td>
                <td colspan="3"><p class="sp-content">Item 1003</p><div class="pt-wz"></div></td>
              </tr>
              <tr class="pt-sp-bottom specSelect specSelect1003">
                <td><span>0.0</span> <span>nos</span></td>
                <td><span>@ 50.00</span></td>
                <td><span class="amount-single">₹0.00</span></td>
              </tr>

              <tr id="td-1004" class="pt-sp-top specSelect specSelect1004 bg-fix">
                <td class="text-center" onclick="re_to_be_executed(1004);">4</td>
                <td colspan="2" onclick="re_to_be_executed(1004);"><span class="sp-version">1.4</span></td>
                <td></td>
              </tr>
              <tr class="pt-sp-middle bg-fix specSelect specSelect1004">
                <td rowspan="3"></td>
                <td colspan="3"><p class="sp-content">Item 1004 bg-fix</p><div class="pt-wz"></div></td>
              </tr>
              <tr class="pt-sp-bottom bg-fix specSelect specSelect1004">
                <td><span>4.0</span> <span>nos</span></td>
                <td><span>@ 100.00</span></td>
                <td><span class="amount-single">₹400.00</span></td>
              </tr>
              <tr class="pt-sp-bottom bg-fix specSelect specSelect1004">
                <td><span>1.0</span> <span>nos</span></td>
                <td><span>@ 50.00</span></td>
                <td><span class="amount-single">₹50.00</span></td>
              </tr>
            </tbody>
          </table>
        </div>
        <table id="pt-specifications2">
          <tbody>
            <tr class="pt-sp-top" id="tr-231119132">
              <td>1</td>
              <td>Electrification</td>
              <td>₹1500.00<input type="hidden" id="headtotal1" name="headtotal" class="headtotal" value="1500.00"></td>
              <td>₹1500.00</td>
            </tr>
            <tr class="pt-sp-top" id="tr-234569128">
              <td>2</td>
              <td>Fire protection</td>
              <td>₹500.00<input type="hidden" id="headtotal2" name="headtotal" class="headtotal" value="500.00"></td>
              <td>₹2000.00</td>
            </tr>
            <tr class="pt-sp-top" id="tr-0">
              <td>L</td>
              <td>Lumpsum</td>
              <td>₹100.00<input type="hidden" id="headtotal3" name="headtotal" class="headtotal" value="100.00"></td>
              <td>₹2100.00</td>
            </tr>
            <tr class="pt-sp-top" id="tr-0">
              <td>C</td>
              <td>Additional Charges</td>
              <td>₹210.00<input type="hidden" id="headtotal4" name="headtotal" class="headtotal" value="210.00"></td>
              <td>₹2310.00</td>
            </tr>
          </tbody>
        </table>
      </div>
    `);

    const patchBundle = {
      fetchedAt: Date.now(),
      hasDevSource: true,
      hasMbookSource: true,
      devBySpecId: new Map([
        ['1001', { dprQty: 10, origAmount: 1000, reExecutedQty: 2, reTbeQty: 6.5, reTotalQty: 8.5 }],
        ['1002', { dprQty: 5, origAmount: 1000, reExecutedQty: 0, reTbeQty: 0, reTotalQty: 0 }],
        ['1003', { dprQty: 4, origAmount: 200, reExecutedQty: 0, reTbeQty: 2.0, reTotalQty: 2.0 }],
        ['1004', { dprQty: 4, origAmount: 400, reExecutedQty: 4, reTbeQty: 0, reTotalQty: 4.0 }],
      ]),
      devBySlAndCode: new Map(),
      dprQtyBySpecId: new Map(),
      mbookTotalsBySpecId: new Map([
        ['1001', 2],
        ['1002', 0],
        ['1003', 0],
        ['1004', 4],
      ]),
      mbookPendingBySpecId: new Map(),
    };

    const updatedItems = [
      { headspecid: '1001', qty: 8.5, amount: 850.0 },
      { headspecid: '1002', qty: 0, amount: 0 },
      { headspecid: '1003', qty: 2.0, amount: 100.0 },
      { headspecid: '1004', qty: 9.0, amount: 900.0 },
    ];

    const patchRes = reBatch.applyOptimisticRePagePatch(patchDoc, {
      headId: '231119132',
      items: updatedItems,
      bundle: patchBundle,
    });
    assert.equal(patchRes.patched, true);

    const afterSpec = reBatch.extractReSpecItems(patchDoc);
    const byId = new Map(afterSpec.items.map((it) => [it.headspecid, it]));
    assert.equal(byId.get('1001').qty, 8.5);
    assert.equal(byId.get('1001').amount, 850);
    assert.equal(byId.get('1002').qty, 0);
    assert.equal(byId.get('1002').amount, 0);
    assert.equal(byId.get('1003').qty, 2);
    assert.equal(byId.get('1003').amount, 100);
    assert.equal(byId.get('1004').qty, 4);
    assert.equal(byId.get('1004').amount, 400);

    const bgFixBottomRows = patchDoc.querySelectorAll('#pt-specifications tr.pt-sp-bottom.specSelect1004');
    assert.equal(bgFixBottomRows.length, 2);
    assert.ok(bgFixBottomRows[0].textContent.includes('4.0'));
    assert.ok(bgFixBottomRows[0].textContent.includes('400.00'));

    const afterTotals = reBatch.extractRePageTotalsFromDoc(patchDoc, '231119132');
    assert.equal(afterTotals.ok, true);
    assert.ok(Math.abs(afterTotals.specsReTotal - 1850) < 0.01);
    assert.ok(Math.abs(afterTotals.extraChargesReAmt - 310) < 0.01);
    assert.ok(Math.abs(afterTotals.grandReTotal - 2160) < 0.01);

    const trHead1 = patchDoc.getElementById('tr-231119132');
    const trHead2 = patchDoc.getElementById('tr-234569128');
    const trZeroRows = patchDoc.querySelectorAll('#pt-specifications2 tr#tr-0');
    const trL = trZeroRows[0];
    const trC = trZeroRows[1];
    assert.equal(patchDoc.getElementById('headtotal1').value, '1350.00');
    assert.ok(trHead1.querySelectorAll('td')[3].textContent.includes('1350.00'));
    assert.ok(trHead2.querySelectorAll('td')[3].textContent.includes('1850.00'));
    assert.ok(trL.querySelectorAll('td')[3].textContent.includes('1950.00'));
    assert.equal(patchDoc.getElementById('headtotal4').value, '210.00');
    assert.ok(trC.querySelectorAll('td')[3].textContent.includes('2310.00'));

    assert.ok(patchDoc.querySelectorAll('#pt-specifications .p3h-re-item-helper').length >= 3);

    // Cross-heading mismatch guard
    const mismatchRes = reBatch.applyOptimisticRePagePatch(patchDoc, {
      headId: '999999999',
      items: updatedItems,
      bundle: patchBundle,
    });
    assert.equal(mismatchRes.patched, false);
    assert.equal(mismatchRes.reason, 'head_mismatch');
    assert.equal(patchDoc.getElementById('headtotal1').value, '1350.00');
    assert.ok(trHead2.querySelectorAll('td')[3].textContent.includes('1850.00'));
  }

  // 18.D page-bridge.js VM tests for re:switchHeading chained AJAX & re:refreshAfterDelete p3h:re:refreshed
  {
    const bridgeListeners = {};
    const dispatchedEvents = [];
    const docEventListeners = new Map();
    const asyncWaiters = new Map();
    const spec2El = { id: 'pt-specifications2', updatedFlag: false, textContent: '' };

    const jqFn = (target) => ({
      on: (ev, fn) => {
        if (!docEventListeners.has(target)) docEventListeners.set(target, new Map());
        const byEv = docEventListeners.get(target);
        if (!byEv.has(ev)) byEv.set(ev, new Set());
        byEv.get(ev).add(fn);
      },
      off: (ev, fn) => {
        const byEv = docEventListeners.get(target);
        if (byEv && byEv.has(ev)) byEv.get(ev).delete(fn);
      },
    });
    jqFn.active = 0;

    const sandboxDoc = {
      querySelector: (sel) => (sel === '#pt-specifications2' ? spec2El : null),
      querySelectorAll: () => [],
      getElementById: (id) =>
        id === 'headorderNo2535244712' || id === 'headorderNo2535244999' ? { id } : null,
      addEventListener: (name, fn) => {
        bridgeListeners[name] = fn;
      },
      dispatchEvent: (ev) => {
        dispatchedEvents.push(ev);
        if (ev && ev.type === 'p3h:bridge:res' && typeof ev.detail === 'string') {
          try {
            const parsed = JSON.parse(ev.detail);
            const waiter = asyncWaiters.get(parsed.id);
            if (waiter) {
              asyncWaiters.delete(parsed.id);
              waiter(parsed);
            }
          } catch (_e) {}
        }
      },
    };

    const fireAjaxStop = () => {
      const byEv = docEventListeners.get(sandboxDoc);
      const handlers = byEv && byEv.get('ajaxStop') ? Array.from(byEv.get('ajaxStop')) : [];
      for (const fn of handlers) fn();
    };

    const sandbox = {
      Symbol,
      Set,
      WeakMap,
      Array,
      JSON,
      String,
      Boolean,
      Number,
      Error,
      Promise,
      Date,
      setTimeout,
      clearTimeout,
      setInterval,
      clearInterval,
      CustomEvent: class {
        constructor(type, init) {
          this.type = type;
          this.detail = init && init.detail;
        }
      },
      document: sandboxDoc,
      window: {
        CURHEADID: '2535244712',
        SELTAB: 'AH',
        SELITEM: '',
        jQuery: jqFn,
        checkMeasurementTabExists: () => '0',
        re_change_heading: () => {},
        call_left_spec_list: () => {},
      },
    };
    vm.createContext(sandbox);
    vm.runInContext(fs.readFileSync(path.join(extDir, 'page-bridge.js'), 'utf8'), sandbox, {
      filename: 'page-bridge.js',
    });

    let seq = 0;
    const callBridgeAsync = (action, payload) => {
      const reqId = `s18_${++seq}`;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          asyncWaiters.delete(reqId);
          reject(new Error(`Timed out waiting for ${action}`));
        }, 2000);
        asyncWaiters.set(reqId, (parsed) => {
          clearTimeout(timer);
          resolve(parsed);
        });
        bridgeListeners['p3h:bridge:req']({
          detail: JSON.stringify({ id: reqId, action, payload }),
        });
      });
    };

    const callBridgeSync = (action, payload) => {
      const reqId = `s18_sync_${++seq}`;
      bridgeListeners['p3h:bridge:req']({
        detail: JSON.stringify({ id: reqId, action, payload }),
      });
      const ev = dispatchedEvents.filter((e) => e.type === 'p3h:bridge:res').pop();
      assert.ok(ev);
      return JSON.parse(ev.detail).result;
    };

    // 1) Single-AJAX re:switchHeading resolves <100ms after ajaxStop
    {
      let ajaxStopAt = 0;
      sandbox.window.CURHEADID = '2535244712';
      sandbox.window.re_change_heading = (hid) => {
        jqFn.active = 1;
        setTimeout(() => {
          sandbox.window.CURHEADID = String(hid);
          jqFn.active = 0;
          ajaxStopAt = Date.now();
          fireAjaxStop();
        }, 10);
      };
      const res = await callBridgeAsync('re:switchHeading', { headId: '2535244999' });
      const elapsedAfterStop = Date.now() - ajaxStopAt;
      assert.equal(res.ok, true);
      assert.equal(res.result.curHeadId, '2535244999');
      assert.ok(elapsedAfterStop < 100, `Expected <100ms after ajaxStop, got ${elapsedAfterStop}ms`);
    }

    // 2) Chained 2-step AJAX re:switchHeading waits for ajax2 before resolving
    {
      spec2El.updatedFlag = false;
      sandbox.window.CURHEADID = '2535244712';
      sandbox.window.re_change_heading = (hid) => {
        jqFn.active = 1;
        setTimeout(() => {
          sandbox.window.CURHEADID = String(hid);
          jqFn.active = 0;
          fireAjaxStop();
          setTimeout(() => {
            jqFn.active = 1;
            setTimeout(() => {
              spec2El.updatedFlag = true;
              jqFn.active = 0;
              fireAjaxStop();
            }, 20);
          }, 10);
        }, 45);
      };
      const res = await callBridgeAsync('re:switchHeading', { headId: '2535244999' });
      assert.equal(res.ok, true);
      assert.equal(spec2El.updatedFlag, true, 're:switchHeading resolved before chained ajax2 finished');
    }

    // 3) re:refreshAfterDelete dispatches p3h:re:refreshed on ajaxStop, and handles rapid back-to-back calls
    {
      dispatchedEvents.length = 0;
      sandbox.window.re_change_heading = () => {
        jqFn.active = 1;
      };
      const r1 = callBridgeSync('re:refreshAfterDelete', { headId: '2535244712', lastHeadSpecId: '26523254105' });
      assert.equal(r1.refreshed, true);
      await new Promise((r) => setTimeout(r, 10));
      jqFn.active = 0;
      fireAjaxStop();
      await new Promise((r) => setTimeout(r, 25));

      const refreshedEv1 = dispatchedEvents.find((e) => e.type === 'p3h:re:refreshed');
      assert.ok(refreshedEv1, 'Expected p3h:re:refreshed event on ajaxStop');
      assert.equal(JSON.parse(refreshedEv1.detail).headId, '2535244712');

      // Rapid back-to-back calls within 5ms
      dispatchedEvents.length = 0;
      jqFn.active = 1;
      callBridgeSync('re:refreshAfterDelete', { headId: '2535244712', lastHeadSpecId: '1' });
      await new Promise((r) => setTimeout(r, 5));
      callBridgeSync('re:refreshAfterDelete', { headId: '2535244712', lastHeadSpecId: '2' });
      await new Promise((r) => setTimeout(r, 15));
      jqFn.active = 0;
      fireAjaxStop();
      await new Promise((r) => setTimeout(r, 25));

      const refreshedEv2 = dispatchedEvents.filter((e) => e.type === 'p3h:re:refreshed');
      assert.ok(refreshedEv2.length >= 1, 'Expected p3h:re:refreshed for second rapid call');
      assert.equal(JSON.parse(refreshedEv2[refreshedEv2.length - 1].detail).headId, '2535244712');
    }
  }
}

// ---------------------------------------------------------------------------
// 19. RE Row Checkbox-Only Selection & CSS Cursor Regression Tests
// ---------------------------------------------------------------------------
{
  const fs = require('node:fs');
  const path = require('node:path');
  const { fileURLToPath } = require('node:url');
  const vm = require('node:vm');
  const extDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

  const reBatchSrc = fs.readFileSync(path.join(extDir, 're-batch.js'), 'utf8');
  const openModalIdx = reBatchSrc.indexOf('function openReBatchModal(');
  assert.ok(openModalIdx !== -1, 'Expected openReBatchModal in re-batch.js');

  const listenerMarker = "tbody.addEventListener('click',";
  const listenerCallIdx = reBatchSrc.indexOf(listenerMarker, openModalIdx);
  assert.ok(listenerCallIdx !== -1, 'Expected tbody.addEventListener(\'click\', ...) in openReBatchModal');

  let pos = listenerCallIdx + listenerMarker.length;
  while (pos < reBatchSrc.length && /\s/.test(reBatchSrc[pos])) pos++;
  const fnStart = pos;
  const openBraceIdx = reBatchSrc.indexOf('{', fnStart);
  assert.ok(openBraceIdx !== -1, 'Expected opening brace for tbody click listener');

  let depth = 0;
  let inSingle = false;
  let inDouble = false;
  let inTemplate = false;
  let inLineComment = false;
  let inBlockComment = false;
  let escaped = false;
  let fnEnd = -1;

  for (let i = openBraceIdx; i < reBatchSrc.length; i++) {
    const ch = reBatchSrc[i];
    const next = reBatchSrc[i + 1];

    if (inLineComment) {
      if (ch === '\n') inLineComment = false;
      continue;
    }
    if (inBlockComment) {
      if (ch === '*' && next === '/') {
        inBlockComment = false;
        i++;
      }
      continue;
    }
    if (inSingle) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === "'") {
        inSingle = false;
      }
      continue;
    }
    if (inDouble) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inDouble = false;
      }
      continue;
    }
    if (inTemplate) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '`') {
        inTemplate = false;
      } else if (ch === '$' && next === '{') {
        depth++;
        i++;
      } else if (ch === '}') {
        depth--;
      }
      continue;
    }

    if (ch === '/' && next === '/') {
      inLineComment = true;
      i++;
      continue;
    }
    if (ch === '/' && next === '*') {
      inBlockComment = true;
      i++;
      continue;
    }
    if (ch === "'") {
      inSingle = true;
      continue;
    }
    if (ch === '"') {
      inDouble = true;
      continue;
    }
    if (ch === '`') {
      inTemplate = true;
      continue;
    }
    if (ch === '{') {
      depth++;
    } else if (ch === '}') {
      depth--;
      if (depth === 0) {
        fnEnd = i + 1;
        break;
      }
    }
  }

  assert.ok(fnEnd > openBraceIdx, 'Expected balanced closing brace for tbody click listener');
  const listenerSrc = reBatchSrc.slice(fnStart, fnEnd);

  const items = [
    { headspecid: 's0', index: 0 },
    { headspecid: 's1', index: 1 },
    { headspecid: 's2', index: 2 },
    { headspecid: 's3', index: 3 },
  ];

  const makeMockRow = (sid, idx, hidden = false) => {
    const tr = {
      style: { display: hidden ? 'none' : '' },
      getAttribute: (name) => {
        if (name === 'data-specid') return sid;
        if (name === 'data-idx') return String(idx);
        return null;
      },
      querySelector: (sel) => (sel === '.p3h-re-cb' ? cb : null),
      closest: (sel) => (sel === 'tr.p3h-re-row' ? tr : null),
    };
    const cb = {
      checked: false,
      closest: (sel) => {
        if (sel === '.p3h-re-cb') return cb;
        if (sel === 'tr.p3h-re-row') return tr;
        return null;
      },
    };
    const td = {
      closest: (sel) => (sel === 'tr.p3h-re-row' ? tr : null),
    };
    return { tr, cb, td, sid, idx };
  };

  const rows = [
    makeMockRow('s0', 0, false),
    makeMockRow('s1', 1, true),
    makeMockRow('s2', 2, false),
    makeMockRow('s3', 3, false),
  ];

  const selectedSet = new Set();
  const savingRowIds = new Set();
  let syncCalls = 0;

  const sandbox = {
    Set,
    Math,
    Boolean,
    String,
    Number,
    parseInt,
    uiState: { isRunning: false, cancelRequested: false },
    selectedSet,
    savingRowIds,
    lastClickedIndex: null,
    rowNodes: rows.map((r) => r.tr),
    items,
    syncSelectionUi: () => {
      syncCalls += 1;
      rows.forEach((r) => {
        r.cb.checked = selectedSet.has(r.sid);
      });
    },
    openMbookPendingModal: () => {},
    tbeDetailsBySpecId: new Map(),
    itemBySpecId: new Map(),
    helperModelBySpecId: new Map(),
    committedTbeBySpecId: new Map(),
    QTY_EPS: 1e-6,
    setRowTbeInputValue: () => {},
    restoreRowCommittedPreview: () => {},
    runRowTbeMutation: () => {},
    confirm: () => false,
    openSplitCard: () => {},
  };

  const listener = vm.runInNewContext(`(${listenerSrc})`, sandbox, {
    filename: 're-batch-tbody-click.js',
  });
  const makeEvent = (target, opts = {}) => ({
    target,
    shiftKey: Boolean(opts.shiftKey),
    stopPropagation: () => {},
  });

  // 1) Clicking non-checkbox <td> must NOT mutate selection, lastClickedIndex, or call syncSelectionUi
  listener(makeEvent(rows[0].td));
  assert.strictEqual(selectedSet.has('s0'), false, 'Clicking <td> must not select row');
  assert.strictEqual(sandbox.lastClickedIndex, null, 'Clicking <td> must not update lastClickedIndex');
  assert.strictEqual(syncCalls, 0, 'Clicking <td> must not call syncSelectionUi');

  selectedSet.add('s2');
  listener(makeEvent(rows[2].td));
  assert.strictEqual(selectedSet.has('s2'), true, 'Clicking <td> must not deselect already-selected row');
  assert.strictEqual(sandbox.lastClickedIndex, null, 'Clicking <td> must leave lastClickedIndex null');
  assert.strictEqual(syncCalls, 0, 'Clicking <td> on selected row must not call syncSelectionUi');

  // 2) Clicking input.p3h-re-cb checks/unchecks, updates lastClickedIndex, and calls syncSelectionUi
  selectedSet.clear();
  sandbox.lastClickedIndex = null;
  syncCalls = 0;

  rows[0].cb.checked = true;
  listener(makeEvent(rows[0].cb));
  assert.strictEqual(selectedSet.has('s0'), true, 'Clicking checked checkbox must add sid to selectedSet');
  assert.strictEqual(sandbox.lastClickedIndex, 0, 'Clicking checkbox must update lastClickedIndex');
  assert.strictEqual(syncCalls, 1, 'Clicking checkbox must call syncSelectionUi');

  rows[0].cb.checked = false;
  listener(makeEvent(rows[0].cb));
  assert.strictEqual(selectedSet.has('s0'), false, 'Clicking unchecked checkbox must remove sid from selectedSet');
  assert.strictEqual(sandbox.lastClickedIndex, 0);
  assert.strictEqual(syncCalls, 2);

  // 3) Shift+Click on input.p3h-re-cb selects/deselects visible rows in [lo, hi] and skips hidden rows
  selectedSet.clear();
  sandbox.lastClickedIndex = null;
  syncCalls = 0;

  rows[0].cb.checked = true;
  listener(makeEvent(rows[0].cb));
  rows[3].cb.checked = true;
  listener(makeEvent(rows[3].cb, { shiftKey: true }));
  assert.strictEqual(selectedSet.has('s0'), true);
  assert.strictEqual(selectedSet.has('s1'), false, 'Shift+Click must skip hidden row (display: none)');
  assert.strictEqual(selectedSet.has('s2'), true);
  assert.strictEqual(selectedSet.has('s3'), true);
  assert.strictEqual(sandbox.lastClickedIndex, 3);
  assert.strictEqual(syncCalls, 2);

  rows[0].cb.checked = false;
  listener(makeEvent(rows[0].cb, { shiftKey: true }));
  assert.strictEqual(selectedSet.has('s0'), false, 'Shift+Click deselect must clear visible range');
  assert.strictEqual(selectedSet.has('s2'), false, 'Shift+Click deselect must clear visible range');
  assert.strictEqual(selectedSet.has('s3'), false, 'Shift+Click deselect must clear visible range');
  assert.strictEqual(sandbox.lastClickedIndex, 0);
  assert.strictEqual(syncCalls, 3);

  // 4) Clicking input.p3h-re-cb while savingRowIds.has(sid) must NOT mutate selectedSet and MUST call syncSelectionUi
  selectedSet.clear();
  savingRowIds.clear();
  sandbox.lastClickedIndex = null;
  syncCalls = 0;
  savingRowIds.add('s2');

  rows[2].cb.checked = true;
  listener(makeEvent(rows[2].cb));
  assert.strictEqual(selectedSet.has('s2'), false, 'Saving row checkbox click must not add sid to selectedSet');
  assert.strictEqual(syncCalls, 1, 'Saving row checkbox click must call syncSelectionUi to revert UI');
  assert.strictEqual(rows[2].cb.checked, false, 'syncSelectionUi must revert checkbox state for saving row');

  selectedSet.add('s2');
  rows[2].cb.checked = false;
  syncCalls = 0;
  listener(makeEvent(rows[2].cb));
  assert.strictEqual(selectedSet.has('s2'), true, 'Saving row checkbox click must not remove sid from selectedSet');
  assert.strictEqual(syncCalls, 1, 'Saving row checkbox click must call syncSelectionUi to restore checked UI');
  assert.strictEqual(rows[2].cb.checked, true);

  // 5) CSS rules in overlay.css: .p3h-re-row has no cursor: pointer; checkboxes have cursor: pointer
  const cssText = fs.readFileSync(path.join(extDir, 'overlay.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const cssRules = [];
  const ruleRe = /([^{}]+)\{([^{}]*)\}/g;
  let ruleMatch;
  while ((ruleMatch = ruleRe.exec(cssText)) !== null) {
    const selectors = ruleMatch[1]
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    cssRules.push({ selectors, body: ruleMatch[2] });
  }

  const rowRules = cssRules.filter((r) => r.selectors.includes('.p3h-re-row'));
  assert.ok(rowRules.length > 0, 'Expected .p3h-re-row rule in overlay.css');
  for (const r of rowRules) {
    assert.strictEqual(
      /cursor\s*:\s*pointer\b/i.test(r.body),
      false,
      '.p3h-re-row rule must NOT contain cursor: pointer'
    );
  }

  const hasCursorPointerFor = (selector) =>
    cssRules.some(
      (r) => r.selectors.includes(selector) && /cursor\s*:\s*pointer\b/i.test(r.body)
    );
  assert.ok(hasCursorPointerFor('.p3h-re-cb'), 'Expected .p3h-re-cb to have cursor: pointer in overlay.css');
  assert.ok(
    hasCursorPointerFor('#p3h-re-header-cb'),
    'Expected #p3h-re-header-cb to have cursor: pointer in overlay.css'
  );
}

// ---------------------------------------------------------------------------
// 18.F RE Heading Switch & Bridge Timing Regression Tests
// ---------------------------------------------------------------------------
{
  const fs = require('node:fs');
  const path = require('node:path');
  const { fileURLToPath } = require('node:url');
  const vm = require('node:vm');
  const extDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

  const s18fResults = [];
  const run18fCase = async (name, fn) => {
    try {
      await fn();
      s18fResults.push({ name, ok: true });
    } catch (err) {
      s18fResults.push({ name, ok: false, error: err && err.message ? err.message : String(err) });
    }
  };

  // Helper: create a fresh page-bridge.js VM context with controllable #pt-specifications and a.active
  const createBridgeVm = () => {
    const bridgeListeners = {};
    const dispatchedEvents = [];
    const docEventListeners = new Map();
    const asyncWaiters = new Map();
    let specRowIds = ['td-old'];
    let activeLinkOnclick = "re_change_heading('100')";
    const spec2El = { id: 'pt-specifications2', updatedFlag: false, textContent: '' };

    const jqFn = (target) => ({
      on: (ev, fn) => {
        if (!docEventListeners.has(target)) docEventListeners.set(target, new Map());
        const byEv = docEventListeners.get(target);
        if (!byEv.has(ev)) byEv.set(ev, new Set());
        byEv.get(ev).add(fn);
      },
      off: (ev, fn) => {
        const byEv = docEventListeners.get(target);
        if (byEv && byEv.has(ev)) byEv.get(ev).delete(fn);
      },
    });
    jqFn.active = 0;

    const sandboxDoc = {
      querySelector: (sel) => {
        if (sel === '#pt-specifications2') return spec2El;
        if (sel === '.pt-left-est .pt-number-scroll a.active') {
          return { getAttribute: (n) => (n === 'onclick' ? activeLinkOnclick : null) };
        }
        return null;
      },
      querySelectorAll: (sel) => {
        if (sel === '#pt-specifications tr') {
          return specRowIds.map((id) => ({ getAttribute: (n) => (n === 'id' ? id : null) }));
        }
        return [];
      },
      getElementById: (id) =>
        id === 'headorderNo100' || id === 'headorderNo200' ? { id } : null,
      addEventListener: (name, fn) => {
        bridgeListeners[name] = fn;
      },
      dispatchEvent: (ev) => {
        dispatchedEvents.push(ev);
        if (ev && ev.type === 'p3h:bridge:res' && typeof ev.detail === 'string') {
          try {
            const parsed = JSON.parse(ev.detail);
            const waiter = asyncWaiters.get(parsed.id);
            if (waiter) {
              asyncWaiters.delete(parsed.id);
              waiter(parsed);
            }
          } catch (_e) {}
        }
      },
    };

    const fireAjaxStop = () => {
      const byEv = docEventListeners.get(sandboxDoc);
      const handlers = byEv && byEv.get('ajaxStop') ? Array.from(byEv.get('ajaxStop')) : [];
      for (const fn of handlers) fn();
    };

    const sandbox = {
      Symbol,
      Set,
      WeakMap,
      Array,
      JSON,
      String,
      Boolean,
      Number,
      Error,
      Promise,
      Date,
      setTimeout,
      clearTimeout,
      setInterval,
      clearInterval,
      CustomEvent: class {
        constructor(type, init) {
          this.type = type;
          this.detail = init && init.detail;
        }
      },
      document: sandboxDoc,
      window: {
        CURHEADID: '100',
        SELTAB: 'AH',
        SELITEM: '',
        jQuery: jqFn,
        checkMeasurementTabExists: () => '0',
        re_change_heading: () => {},
        call_left_spec_list: () => {},
      },
    };
    vm.createContext(sandbox);
    vm.runInContext(fs.readFileSync(path.join(extDir, 'page-bridge.js'), 'utf8'), sandbox, {
      filename: 'page-bridge.js',
    });

    let seq = 0;
    const callBridgeAsync = (action, payload) => {
      const reqId = `s18f_${++seq}`;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          asyncWaiters.delete(reqId);
          reject(new Error(`Timed out waiting for ${action}`));
        }, 2000);
        asyncWaiters.set(reqId, (parsed) => {
          clearTimeout(timer);
          resolve(parsed);
        });
        bridgeListeners['p3h:bridge:req']({
          detail: JSON.stringify({ id: reqId, action, payload }),
        });
      });
    };

    return {
      sandbox,
      jqFn,
      bridgeListeners,
      dispatchedEvents,
      fireAjaxStop,
      callBridgeAsync,
      setSpecRowIds: (ids) => {
        specRowIds = ids.slice();
      },
      getSpecRowIds: () => specRowIds.slice(),
      setActiveLinkOnclick: (oc) => {
        activeLinkOnclick = oc;
      },
    };
  };

  // Test 1a: re:switchHeading waits for async #pt-specifications table swap even when CURHEADID + a.active flip synchronously
  await run18fCase('1a re:switchHeading waits for async table swap after sync CURHEADID+a.active flip', async () => {
    const bvm = createBridgeVm();
    bvm.sandbox.window.CURHEADID = '100';
    bvm.jqFn.active = 0;
    bvm.setSpecRowIds(['td-old']);
    bvm.setActiveLinkOnclick("re_change_heading('100')");

    bvm.sandbox.window.re_change_heading = (hid) => {
      // PRICE 3.0 flips CURHEADID and a.active synchronously at 0ms before AJAX starts
      bvm.sandbox.window.CURHEADID = String(hid);
      bvm.setActiveLinkOnclick(`re_change_heading('${String(hid)}')`);
      setTimeout(() => {
        bvm.jqFn.active = 1;
        setTimeout(() => {
          bvm.setSpecRowIds(['td-new']);
          bvm.jqFn.active = 0;
          bvm.fireAjaxStop();
        }, 15);
      }, 25);
    };

    const res = await bvm.callBridgeAsync('re:switchHeading', { headId: '200' });
    assert.equal(res.ok, true);
    assert.deepEqual(
      bvm.getSpecRowIds(),
      ['td-new'],
      're:switchHeading resolved before #pt-specifications swapped from td-old to td-new'
    );
  });

  // Test 1b: armPostRefreshNotify disarms when window.re_change_heading throws synchronously
  await run18fCase('1b armPostRefreshNotify disarms on synchronous re_change_heading throw', async () => {
    const bvm = createBridgeVm();
    bvm.dispatchedEvents.length = 0;
    bvm.sandbox.window.re_change_heading = () => {
      throw new Error('sync re_change_heading boom');
    };

    bvm.bridgeListeners['p3h:bridge:req']({
      detail: JSON.stringify({
        id: 's18f_1b_throw',
        action: 're:refreshAfterDelete',
        payload: { headId: '100', lastHeadSpecId: '1' },
      }),
    });

    const errResEv = bvm.dispatchedEvents.find((e) => e.type === 'p3h:bridge:res');
    assert.ok(errResEv, 'Expected bridge error response');
    assert.equal(JSON.parse(errResEv.detail).ok, false);

    bvm.fireAjaxStop();
    await new Promise((r) => setTimeout(r, 25));

    const refreshedEvents = bvm.dispatchedEvents.filter((e) => e.type === 'p3h:re:refreshed');
    assert.equal(
      refreshedEvents.length,
      0,
      `Expected 0 p3h:re:refreshed events after sync throw, got ${refreshedEvents.length}`
    );
  });

  // Test 2: headOrderNo resolution with contextOverride & restoreReSession
  await run18fCase('2 headOrderNo resolution with contextOverride and restoreReSession', async () => {
    const makeTest2Doc = () =>
      parseMiniHtml(`
        <div>
          <ul id="pt-side-menu-full">
            <li><span>work</span><ul><li>
              <span>Composite Work[PWD/BLDG/EST/93382/2021_17_1_1]</span>
              <ul>
                <li><a onclick="call_basicestimation('tok','237685685')">DPR</a></li>
                <li><a onclick="callembook('234144')">eMbook</a></li>
                <li><a onclick="callre('999')">Revised Estimate</a></li>
              </ul>
            </li></ul></li>
          </ul>
          <div id="pt-heading"><h6 class="heading">[ PWD/BLDG/EST/93382/2021_17_1_1/RE 3 ] Test Work</h6></div>
          <div id="pt-parent">
            <input type="hidden" id="estEditId" value="23021474307">
            <div class="pt-left-est">
              <div class="pt-number-scroll">
                <a onclick="re_change_heading('100')" class="active">
                  <input type="hidden" id="headorderNo100" value="1">
                  <b class="num">1</b><span class="text">Heading A</span>
                </a>
                <a onclick="re_change_heading('200')">
                  <input type="hidden" id="headorderNo200" value="4">
                  <b class="num">4</b><span class="text">Heading B</span>
                </a>
              </div>
            </div>
            <div id="pt-slide-right">
              <ul id="tabs">
                <li class="pt-tab-right"><a id="updateMeasurementsMbook" onclick="updateREMbookMeasurements('999')">Sync</a></li>
              </ul>
            </div>
          </div>
          <table id="pt-specifications"></table>
          <table id="pt-specifications2"></table>
        </div>
      `);

    const doc2 = makeTest2Doc();
    const calls2a = [];
    const cache2 = {
      byHeadingKey: new Map(),
      specByHeadingKey: new Map(),
      pendingAeByActivityId: new Map(),
      pendingEntriesAeByActivityId: new Map(),
      dprTotalsByDprEstId: new Map(),
    };
    await reBatch.fetchReHeadingHelperData({
      doc: doc2,
      bridgeCtx: { curHeadId: '100', headOrderNo: '1', selTab: 'AH', selItem: '' },
      contextOverride: { headId: '200' },
      restoreCtx: { reEstId: '999', headId: '100', headOrderNo: '1', selTab: 'AH', selItem: '' },
      prefetchSpecHtml: true,
      forceRefresh: true,
      cache: cache2,
      postForm: async (ep, params) => {
        calls2a.push({ ep, params });
        if (ep === 'change_re_heading.pro') return '<table id="pt-specifications"></table>';
        if (ep === 're_deviation_statement.pro') return '<table id="pt-specifications"></table>';
        if (ep === 'showApprovedHeadSpecs.pro' || ep === 'approvedEstimationView.pro') {
          return '<table id="pt-specifications"></table>';
        }
        if (ep === 'showApprovedHeadingList.pro') return '<table id="pt-specifications2"></table>';
        if (ep === 'embookAE_pending_head.pro') return '<table id="pt-specifications"></table>';
        if (ep === 'mbook_pending_ae.pro') return '<table id="pt-specifications"></table>';
        if (ep === 'revised_estimation.pro') return '<input type="hidden" id="estEditId" value="23021474307">';
        throw new Error('Unexpected endpoint: ' + ep);
      },
    });
    const chg200 = calls2a.find((c) => c.ep === 'change_re_heading.pro' && c.params.estHeadid === '200');
    assert.ok(chg200, 'Expected change_re_heading.pro call for headId 200');
    assert.equal(
      chg200.params.headorderNo,
      '4',
      `fetchReHeadingHelperData contextOverride headId=200 sent headorderNo=${chg200.params.headorderNo}`
    );

    const calls2b = [];
    await reBatch.restoreReSession(
      { reEstId: '999', headId: '200' },
      async (ep, params) => {
        calls2b.push({ ep, params });
        if (ep === 'revised_estimation.pro') return '<input type="hidden" id="estEditId" value="23021474307">';
        return '<div>ok</div>';
      },
      doc2
    );
    const restore200 = calls2b.find((c) => c.ep === 'change_re_heading.pro' && c.params.estHeadid === '200');
    assert.ok(restore200, 'Expected restoreReSession change_re_heading.pro call for headId 200');
    assert.equal(
      restore200.params.headorderNo,
      '4',
      `restoreReSession headId=200 sent headorderNo=${restore200.params.headorderNo}`
    );
  });

  // Helper: rich interactive DOM + VM harness for openReBatchModal state machine tests (3a-3d)
  const buildRePageHtml = ({ reEstId, headings, activeHeadId, items, pageTotalsRows }) => {
    const navHtml = headings
      .map(
        (h) => `
          <a onclick="re_change_heading('${h.headId}')"${String(h.headId) === String(activeHeadId) ? ' class="active"' : ''}>
            <input type="hidden" id="headorderNo${h.headId}" value="${h.orderNo}">
            <b class="num">${h.orderNo}</b><span class="text">${h.name}</span>
          </a>`
      )
      .join('');
    const specRowsHtml = items
      .map(
        (it) => `
          <tr id="td-${it.headspecid}" class="pt-sp-top specSelect specSelect${it.headspecid}">
            <td class="text-center" onclick="re_to_be_executed(${it.headspecid});">${it.slNo}</td>
            <td colspan="2" onclick="re_to_be_executed(${it.headspecid});"><span class="sp-version">${it.specCode}</span></td>
            <td></td>
          </tr>
          <tr class="pt-sp-middle specSelect specSelect${it.headspecid}">
            <td rowspan="2"></td>
            <td colspan="3"><p class="sp-content">${it.desc}</p><div class="pt-wz"></div></td>
          </tr>
          <tr class="pt-sp-bottom specSelect specSelect${it.headspecid}">
            <td><span>${it.qtyText}</span></td>
            <td><span>${it.rateText}</span></td>
            <td><span class="amount-single">₹${Number(it.amount).toFixed(2)}</span></td>
          </tr>`
      )
      .join('');
    const totRowsHtml = (pageTotalsRows || headings)
      .map(
        (h, idx) => `
          <tr class="pt-sp-top" id="tr-${h.headId}">
            <td>${h.orderNo || idx + 1}</td>
            <td>${h.name}</td>
            <td>₹${Number(h.headTotal || 500).toFixed(2)}<input type="hidden" id="headtotal${idx + 1}" name="headtotal" class="headtotal" value="${Number(h.headTotal || 500).toFixed(2)}"></td>
            <td>₹${Number(h.cumTotal || 500).toFixed(2)}</td>
          </tr>`
      )
      .join('');
    return `
      <html><body>
        <ul id="pt-side-menu-full">
          <li><span>work</span><ul><li>
            <span>Composite Work[PWD/BLDG/EST/93382/2021_17_1_1]</span>
            <ul>
              <li><a onclick="call_basicestimation('tok','237685685')">DPR</a></li>
              <li><a onclick="callembook('234144')">eMbook</a></li>
              <li><a onclick="callre('${reEstId}')">Revised Estimate</a></li>
            </ul>
          </li></ul></li>
        </ul>
        <div id="pt-heading"><h6 class="heading">[ PWD/BLDG/EST/93382/2021_17_1_1/RE 3 ] Test Work</h6></div>
        <div id="pt-parent">
          <input type="hidden" id="estEditId" value="23021474307">
          <div class="pt-left-est"><div class="pt-number-scroll">${navHtml}</div></div>
          <div id="pt-slide-right">
            <ul id="tabs">
              <li class="pt-tab-right">
                <a id="tobeexecuted">TBE</a>
                <a id="updateMeasurementsMbook" onclick="updateREMbookMeasurements('${reEstId}')">Sync</a>
              </li>
            </ul>
          </div>
        </div>
        <table id="pt-specifications"><tbody>${specRowsHtml}</tbody></table>
        <table id="pt-specifications2"><tbody>${totRowsHtml}</tbody></table>
      </body></html>
    `;
  };

  const createReModalHarness = ({ initialHtml, initialHeadId, postFormImpl, asyncBridgeImpl, syncBridgeImpl }) => {
    const parseRichHtml = (html) => {
      const root = parseMiniHtml(html);
      const docListeners = new Map();

      const enhance = (node) => {
        if (!node || typeof node !== 'object' || node._richEnhanced) return node;
        node._richEnhanced = true;
        node._listeners = new Map();
        node.style = node.style || {};
        node.scrollTop = 0;

        Object.defineProperty(node, 'id', {
          configurable: true,
          get() {
            return node.attrs.id || '';
          },
          set(v) {
            node.attrs.id = String(v == null ? '' : v);
          },
        });
        Object.defineProperty(node, 'title', {
          configurable: true,
          get() {
            return node.attrs.title || '';
          },
          set(v) {
            node.attrs.title = String(v == null ? '' : v);
          },
        });
        Object.defineProperty(node, 'type', {
          configurable: true,
          get() {
            return node.attrs.type || '';
          },
          set(v) {
            node.attrs.type = String(v == null ? '' : v);
          },
        });

        Object.defineProperty(node, 'classList', {
          configurable: true,
          get() {
            const getTokens = () =>
              String(node.attrs.class || '')
                .split(/\s+/)
                .filter(Boolean);
            return {
              contains: (c) => getTokens().includes(c),
              add: (...cs) => {
                const set = new Set(getTokens());
                cs.forEach((c) => c && set.add(c));
                node.attrs.class = Array.from(set).join(' ');
              },
              remove: (...cs) => {
                const rm = new Set(cs);
                node.attrs.class = getTokens()
                  .filter((c) => !rm.has(c))
                  .join(' ');
              },
              toggle: (c, force) => {
                const has = getTokens().includes(c);
                const next = force !== undefined ? Boolean(force) : !has;
                if (next) {
                  const set = new Set(getTokens());
                  set.add(c);
                  node.attrs.class = Array.from(set).join(' ');
                } else {
                  node.attrs.class = getTokens()
                    .filter((x) => x !== c)
                    .join(' ');
                }
                return next;
              },
            };
          },
        });

        Object.defineProperty(node, 'disabled', {
          configurable: true,
          get() {
            return node.hasAttribute('disabled');
          },
          set(v) {
            if (v) node.attrs.disabled = '';
            else delete node.attrs.disabled;
          },
        });

        Object.defineProperty(node, 'readOnly', {
          configurable: true,
          get() {
            return node.hasAttribute('readonly');
          },
          set(v) {
            if (v) node.attrs.readonly = '';
            else delete node.attrs.readonly;
          },
        });

        Object.defineProperty(node, 'checked', {
          configurable: true,
          get() {
            return node._propChecked !== undefined
              ? Boolean(node._propChecked)
              : node.hasAttribute('checked');
          },
          set(v) {
            node._propChecked = Boolean(v);
            if (v) node.attrs.checked = '';
            else delete node.attrs.checked;
          },
        });

        Object.defineProperty(node, 'value', {
          configurable: true,
          get() {
            if (node._propValue !== undefined) return node._propValue;
            if (node.tagName === 'SELECT') {
              const opts = node.querySelectorAll('option');
              const sel = opts.find((o) => o.hasAttribute('selected')) || opts[0];
              return sel ? sel.value : '';
            }
            return node.attrs.value !== undefined ? node.attrs.value : '';
          },
          set(v) {
            const s = String(v == null ? '' : v);
            node._propValue = s;
            node.attrs.value = s;
          },
        });

        const origInnerHtmlDesc = Object.getOwnPropertyDescriptor(MiniElement.prototype, 'innerHTML');
        Object.defineProperty(node, 'innerHTML', {
          configurable: true,
          get() {
            return origInnerHtmlDesc.get.call(node);
          },
          set(val) {
            node._propValue = undefined;
            origInnerHtmlDesc.set.call(node, val);
            enhanceTree(node);
          },
        });

        node.removeAttribute = (name) => {
          delete node.attrs[String(name).toLowerCase()];
        };
        node.insertBefore = (newChild, refChild) => {
          if (!newChild) return newChild;
          enhanceTree(newChild);
          if (newChild.parentElement) newChild.remove();
          newChild.parentElement = node;
          const idx = refChild ? node.children.indexOf(refChild) : -1;
          if (idx >= 0) node.children.splice(idx, 0, newChild);
          else node.children.push(newChild);
          if (!node._orderedParts) node._orderedParts = [];
          const pIdx = refChild ? node._orderedParts.indexOf(refChild) : -1;
          if (pIdx >= 0) node._orderedParts.splice(pIdx, 0, newChild);
          else node._orderedParts.push(newChild);
          return newChild;
        };
        const origAppend = node.appendChild.bind(node);
        node.appendChild = (ch) => {
          if (ch && ch.nodeType === 3) {
            if (!node._orderedParts) node._orderedParts = [];
            node._orderedParts.push(ch.nodeValue || '');
            return ch;
          }
          enhanceTree(ch);
          return origAppend(ch);
        };
        node.scrollIntoView = () => {};
        node.focus = () => {
          root.activeElement = node;
        };
        node.blur = () => {
          if (root.activeElement === node) root.activeElement = root.body;
        };
        node.addEventListener = (type, fn) => {
          if (!node._listeners.has(type)) node._listeners.set(type, new Set());
          node._listeners.get(type).add(fn);
        };
        node.removeEventListener = (type, fn) => {
          const set = node._listeners.get(type);
          if (set) set.delete(fn);
        };
        node.dispatchEvent = (ev) => {
          const evt = ev && typeof ev === 'object' ? { ...ev } : { type: String(ev || '') };
          if (!evt.target) evt.target = node;
          if (typeof evt.preventDefault !== 'function') evt.preventDefault = () => {};
          if (typeof evt.stopPropagation !== 'function') evt.stopPropagation = () => {};
          let cur = node;
          let stopped = false;
          const origStop = evt.stopPropagation;
          evt.stopPropagation = () => {
            stopped = true;
            origStop();
          };
          while (cur) {
            const ls = cur._listeners && cur._listeners.get(evt.type);
            if (ls) {
              for (const fn of Array.from(ls)) fn(evt);
            }
            if (stopped) break;
            cur = cur.parentElement;
          }
          return true;
        };
        node.click = () => node.dispatchEvent({ type: 'click', target: node });
        return node;
      };

      const enhanceTree = (n) => {
        if (!n || typeof n !== 'object') return;
        enhance(n);
        if (Array.isArray(n.children)) n.children.forEach(enhanceTree);
      };

      enhanceTree(root);
      root.body = root.querySelector('body') || root;
      root.documentElement = root;
      root.activeElement = root.body;
      root.createElement = (tag) => {
        const el = new MiniElement(tag, {}, null);
        el._orderedParts = [];
        return enhance(el);
      };
      root.createTextNode = (txt) => ({ nodeType: 3, nodeValue: String(txt == null ? '' : txt) });
      root.addEventListener = (type, fn) => {
        if (!docListeners.has(type)) docListeners.set(type, new Set());
        docListeners.get(type).add(fn);
      };
      root.removeEventListener = (type, fn) => {
        const set = docListeners.get(type);
        if (set) set.delete(fn);
      };
      root.dispatchEvent = (ev) => {
        const set = docListeners.get(ev && ev.type);
        if (set) {
          for (const fn of Array.from(set)) fn(ev);
        }
        return true;
      };
      return root;
    };

    const doc = parseRichHtml(initialHtml);
    let liveHeadId = String(initialHeadId || '');
    const bridgeCalls = [];
    const postCalls = [];
    const pendingTimers = new Set();

    const trackedSetTimeout = (fn, ms, ...args) => {
      const t = setTimeout(() => {
        pendingTimers.delete(t);
        fn(...args);
      }, ms);
      pendingTimers.add(t);
      return t;
    };
    const trackedClearTimeout = (t) => {
      pendingTimers.delete(t);
      clearTimeout(t);
    };

    const syncBridgeHandler = (action, payload) => {
      bridgeCalls.push({ kind: 'sync', action, payload });
      if (syncBridgeImpl) return syncBridgeImpl(action, payload, { doc, getLiveHeadId: () => liveHeadId });
      if (action === 're:getContext') {
        const orderEl = doc.getElementById('headorderNo' + liveHeadId);
        return {
          bridged: true,
          ok: true,
          result: {
            curHeadId: liveHeadId,
            headOrderNo: orderEl ? orderEl.value : '1',
            selTab: 'AH',
            selItem: '',
            hasMeasurementFormOpen: false,
          },
        };
      }
      return { bridged: true, ok: true, result: { refreshed: true } };
    };

    const postFormHandler = async (ep, params, allowMut) => {
      postCalls.push({ ep, params });
      if (postFormImpl) return postFormImpl(ep, params, allowMut, { doc, getLiveHeadId: () => liveHeadId });
      return '<table id="pt-specifications"></table>';
    };

    class VmCustomEvent {
      constructor(type, init) {
        this.type = type;
        this.detail = init && init.detail;
      }
    }

    const sandbox = {
      Map,
      Set,
      Array,
      Object,
      String,
      Number,
      Boolean,
      Math,
      Date,
      JSON,
      Promise,
      Error,
      RegExp,
      parseInt,
      parseFloat,
      isNaN,
      isFinite,
      console,
      setTimeout: trackedSetTimeout,
      clearTimeout: trackedClearTimeout,
      setInterval,
      clearInterval,
      confirm: () => true,
      alert: () => {},
      CustomEvent: VmCustomEvent,
      MutationObserver: class {
        observe() {}
        disconnect() {}
      },
      DOMParser: class {
        parseFromString(html) {
          return parseMiniHtml(html);
        }
      },
      document: doc,
    };
    sandbox.window = sandbox;
    sandbox.globalThis = sandbox;
    sandbox.__P3H__ = {
      db,
      extractor: {
        ...extractor,
        postForm: postFormHandler,
        syncBridgeCall: syncBridgeHandler,
      },
    };

    // Route async p3h:bridge:req events to asyncBridgeImpl
    doc.addEventListener('p3h:bridge:req', (ev) => {
      const req = JSON.parse(ev.detail);
      bridgeCalls.push({ kind: 'async', action: req.action, payload: req.payload });
      Promise.resolve()
        .then(() =>
          asyncBridgeImpl
            ? asyncBridgeImpl(req.action, req.payload, {
                doc,
                setLiveHeadId: (id) => {
                  liveHeadId = String(id);
                },
                getLiveHeadId: () => liveHeadId,
              })
            : { ok: true, result: { ok: true, curHeadId: liveHeadId } }
        )
        .then((res) => {
          doc.dispatchEvent(
            new VmCustomEvent('p3h:bridge:res', {
              detail: JSON.stringify({
                id: req.id,
                ok: res && res.ok !== undefined ? Boolean(res.ok) : true,
                result: res && 'result' in res ? res.result : res,
                error: res && res.error ? res.error : null,
              }),
            })
          );
        });
    });

    vm.createContext(sandbox);
    vm.runInContext(fs.readFileSync(path.join(extDir, 're-batch.js'), 'utf8'), sandbox, {
      filename: 're-batch.js',
    });

    const api = sandbox.__P3H__.reBatch;
    const setLivePageHtml = (html, nextHeadId) => {
      liveHeadId = String(nextHeadId);
      const parsed = parseRichHtml(html);
      for (const sel of ['.pt-left-est', '#pt-specifications', '#pt-specifications2']) {
        const curEl = doc.querySelector(sel);
        const nextEl = parsed.querySelector(sel);
        if (curEl && nextEl) curEl.innerHTML = nextEl.innerHTML;
      }
    };

    const seedHeadingCache = async (headId, orderNo, headingName, specHtml) => {
      const r = await api.fetchReHeadingHelperData({
        doc,
        bridgeCtx: { curHeadId: liveHeadId, headOrderNo: '1', selTab: 'AH', selItem: '' },
        contextOverride: { headId: String(headId), headOrderNo: String(orderNo), headingName },
        restoreCtx: { reEstId: '999', headId: liveHeadId, headOrderNo: '1', selTab: 'AH', selItem: '' },
        prefetchSpecHtml: true,
        forceRefresh: true,
        postForm: async (ep, params) => {
          if (ep === 'change_re_heading.pro' && params.estHeadid === String(headId)) return specHtml;
          if (ep === 'change_re_heading.pro') return '<table id="pt-specifications"></table>';
          if (ep === 're_deviation_statement.pro') return '<table id="pt-specifications"></table>';
          if (ep === 'showApprovedHeadSpecs.pro' || ep === 'approvedEstimationView.pro') {
            return '<table id="pt-specifications"></table>';
          }
          if (ep === 'showApprovedHeadingList.pro') return '<table id="pt-specifications2"></table>';
          if (ep === 'embookAE_pending_head.pro') return '<table id="pt-specifications"></table>';
          if (ep === 'mbook_pending_ae.pro') return '<table id="pt-specifications"></table>';
          if (ep === 'revised_estimation.pro') return '<input type="hidden" id="estEditId" value="23021474307">';
          return '';
        },
      });
      assert.equal(r.ok, true);
    };

    const openModal = () => {
      const btn = doc.getElementById('p3h-re-batch-btn');
      assert.ok(btn, 'Expected #p3h-re-batch-btn to be mounted');
      btn.click();
      assert.ok(doc.getElementById('p3h-re-modal-overlay'), 'Expected modal overlay to open');
    };

    const switchTo = (headId) => {
      const sel = doc.getElementById('p3h-re-heading-select');
      sel.value = String(headId);
      sel.dispatchEvent({ type: 'change', target: sel });
    };

    const closeModal = () => {
      const cancelBtn = doc.getElementById('p3h-re-cancel-btn');
      if (cancelBtn) cancelBtn.click();
    };

    const cleanup = () => {
      for (const t of Array.from(pendingTimers)) trackedClearTimeout(t);
      closeModal();
    };

    return {
      doc,
      api,
      bridgeCalls,
      postCalls,
      setLivePageHtml,
      seedHeadingCache,
      openModal,
      switchTo,
      closeModal,
      cleanup,
    };
  };

  // Test 3a: Cached B -> Uncached C clears activeHeadingSwitchPromise so bg pre-sync runs for D
  await run18fCase('3a cached B -> uncached C clears activeHeadingSwitchPromise for bg pre-sync D', async () => {
    const headings = [
      { headId: '100', orderNo: '1', name: 'Head A' },
      { headId: '200', orderNo: '2', name: 'Head B' },
      { headId: '300', orderNo: '3', name: 'Head C' },
      { headId: '400', orderNo: '4', name: 'Head D' },
    ];
    const htmlA = buildRePageHtml({
      reEstId: '999',
      headings,
      activeHeadId: '100',
      items: [{ headspecid: '8001', slNo: '1', specCode: '1.1', desc: 'Item A', qtyText: '2 nos', rateText: '@ 100.00', amount: 200 }],
    });
    const htmlB = buildRePageHtml({
      reEstId: '999',
      headings,
      activeHeadId: '200',
      items: [{ headspecid: '9001', slNo: '1', specCode: '2.1', desc: 'Item B', qtyText: '5 nos', rateText: '@ 100.00', amount: 500 }],
    });
    const htmlC = buildRePageHtml({
      reEstId: '999',
      headings,
      activeHeadId: '300',
      items: [{ headspecid: '9002', slNo: '1', specCode: '3.1', desc: 'Item C', qtyText: '3 nos', rateText: '@ 100.00', amount: 300 }],
    });

    let resolveSwitchB;
    const switchBPending = new Promise((r) => {
      resolveSwitchB = r;
    });
    let harness;

    harness = createReModalHarness({
      initialHtml: htmlA,
      initialHeadId: '100',
      asyncBridgeImpl: async (action, payload) => {
        if (action === 're:switchHeading' && String(payload.headId) === '200') {
          await switchBPending;
          harness.setLivePageHtml(htmlB, '200');
          return { ok: true, result: { ok: true, curHeadId: '200' } };
        }
        if (action === 're:switchHeading' && String(payload.headId) === '300') {
          harness.setLivePageHtml(htmlC, '300');
          return { ok: true, result: { ok: true, curHeadId: '300' } };
        }
        return { ok: true, result: { ok: true } };
      },
      postFormImpl: async (ep) => {
        if (ep === 'change_re_heading.pro' || ep === 're_deviation_statement.pro' || ep === 'showApprovedHeadSpecs.pro' || ep === 'approvedEstimationView.pro' || ep === 'embookAE_pending_head.pro' || ep === 'mbook_pending_ae.pro') {
          return '<table id="pt-specifications"></table>';
        }
        if (ep === 'showApprovedHeadingList.pro') return '<table id="pt-specifications2"></table>';
        if (ep === 'revised_estimation.pro') return '<input type="hidden" id="estEditId" value="23021474307">';
        return '';
      },
    });

    try {
      await harness.seedHeadingCache('100', '1', 'Head A', htmlA);
      await harness.seedHeadingCache('200', '2', 'Head B', htmlB);
      harness.openModal();

      // Switch to cached B, then immediately switch to uncached C while B's bridge call is still pending
      harness.switchTo('200');
      await new Promise((r) => setTimeout(r, 15));
      harness.switchTo('300');
      await new Promise((r) => setTimeout(r, 15));

      resolveSwitchB();
      // Wait for C's switch + loadModalHelperData + 1100ms bg pre-sync timer for D
      await new Promise((r) => setTimeout(r, 1350));

      const fetchedD = harness.postCalls.some(
        (c) =>
          (c.ep === 'change_re_heading.pro' && c.params && c.params.estHeadid === '400') ||
          (c.ep === 're_deviation_statement.pro' && c.params && c.params.estHeadId === '400')
      );
      assert.equal(
        fetchedD,
        true,
        'Expected background pre-sync to invoke fetchReHeadingHelperData for heading D (400) after cached B -> uncached C'
      );
    } finally {
      harness.cleanup();
    }
  });

  // Test 3b: Dirty portal state across aborted/failed vs succeeded optimistic switch
  await run18fCase('3b dirty portal state preserved on aborted/failed switch and cleared on succeeded switch', async () => {
    const headings = [
      { headId: '100', orderNo: '1', name: 'Head A' },
      { headId: '200', orderNo: '2', name: 'Head B' },
    ];
    const htmlA = buildRePageHtml({
      reEstId: '999',
      headings,
      activeHeadId: '100',
      items: [{ headspecid: '8001', slNo: '1', specCode: '1.1', desc: 'Item A', qtyText: '2 nos', rateText: '@ 100.00', amount: 200 }],
    });
    const htmlB = buildRePageHtml({
      reEstId: '999',
      headings,
      activeHeadId: '200',
      items: [{ headspecid: '9001', slNo: '1', specCode: '2.1', desc: 'Item B', qtyText: '5 nos', rateText: '@ 100.00', amount: 500 }],
    });
    const tbeHtmlFor8001 = `
      <div>
        <a class="pt-popaddMeasureForm" onclick="save_re_to_be_executed('8001')"></a>
        <input type="checkbox" name="measurementcheckbox" class="measurementcheckboxes" value="m1">
      </div>
    `;
    const commonPostForm = async (ep) => {
      if (ep === 'call_to_be_executed.pro') return tbeHtmlFor8001;
      if (ep === 'delete_re_to_be_executed.pro') {
        return JSON.stringify({ status: 'T', busstatus: 'T', message: 'Deleted', headid: '100', estheadspecid: '8001' });
      }
      if (ep === 'change_re_heading.pro' || ep === 're_deviation_statement.pro' || ep === 'showApprovedHeadSpecs.pro' || ep === 'approvedEstimationView.pro' || ep === 'embookAE_pending_head.pro' || ep === 'mbook_pending_ae.pro') {
        return '<table id="pt-specifications"></table>';
      }
      if (ep === 'showApprovedHeadingList.pro') return '<table id="pt-specifications2"></table>';
      if (ep === 'revised_estimation.pro') return '<input type="hidden" id="estEditId" value="23021474307">';
      return '';
    };

    const makeDirtyOnA = async (harness) => {
      const delBtn = harness.doc.querySelector('.p3h-re-row-del-btn[data-specid="8001"]');
      assert.ok(delBtn, 'Expected row delete button for 8001');
      delBtn.click();
      await new Promise((r) => setTimeout(r, 30));
    };

    // Case 1a: Close modal BEFORE pending re:switchHeading('200') resolves
    {
      let resolvePendingSwitch;
      const switchGate = new Promise((r) => {
        resolvePendingSwitch = r;
      });
      const h1a = createReModalHarness({
        initialHtml: htmlA,
        initialHeadId: '100',
        postFormImpl: commonPostForm,
        asyncBridgeImpl: async (action, payload) => {
          if (action === 're:switchHeading' && String(payload.headId) === '200') {
            await switchGate;
            return { ok: true, result: { ok: false, error: 'aborted' } };
          }
          return { ok: true, result: { ok: true } };
        },
      });
      try {
        await h1a.seedHeadingCache('100', '1', 'Head A', htmlA);
        await h1a.seedHeadingCache('200', '2', 'Head B', htmlB);
        h1a.openModal();
        await makeDirtyOnA(h1a);

        h1a.switchTo('200');
        await new Promise((r) => setTimeout(r, 15));
        h1a.closeModal();
        resolvePendingSwitch();
        await new Promise((r) => setTimeout(r, 30));

        const refreshCall = h1a.bridgeCalls.find(
          (c) => c.kind === 'sync' && c.action === 're:refreshAfterDelete' && String(c.payload && c.payload.headId) === '100'
        );
        assert.ok(refreshCall, 'Case 1a: Expected re:refreshAfterDelete with headId=100 when closed before switch resolved');
      } finally {
        h1a.cleanup();
      }
    }

    // Case 1b: re:switchHeading('200') returns { ok: true, result: { ok: false, error: 'fail' } } before close
    {
      const h1b = createReModalHarness({
        initialHtml: htmlA,
        initialHeadId: '100',
        postFormImpl: commonPostForm,
        asyncBridgeImpl: async (action, payload) => {
          if (action === 're:switchHeading' && String(payload.headId) === '200') {
            return { ok: true, result: { ok: false, error: 'fail' } };
          }
          return { ok: true, result: { ok: true } };
        },
      });
      try {
        await h1b.seedHeadingCache('100', '1', 'Head A', htmlA);
        await h1b.seedHeadingCache('200', '2', 'Head B', htmlB);
        h1b.openModal();
        await makeDirtyOnA(h1b);

        h1b.switchTo('200');
        await new Promise((r) => setTimeout(r, 35));
        h1b.closeModal();
        await new Promise((r) => setTimeout(r, 20));

        const refreshCall = h1b.bridgeCalls.find(
          (c) => c.kind === 'sync' && c.action === 're:refreshAfterDelete' && String(c.payload && c.payload.headId) === '100'
        );
        assert.ok(refreshCall, 'Case 1b: Expected re:refreshAfterDelete with headId=100 when switch failed before close');
      } finally {
        h1b.cleanup();
      }
    }

    // Case 2: re:switchHeading('200') SUCCEEDS with zero edits on B, then close modal -> NO refreshAfterDelete(A)
    {
      let h2;
      h2 = createReModalHarness({
        initialHtml: htmlA,
        initialHeadId: '100',
        postFormImpl: commonPostForm,
        asyncBridgeImpl: async (action, payload) => {
          if (action === 're:switchHeading' && String(payload.headId) === '200') {
            h2.setLivePageHtml(htmlB, '200');
            return { ok: true, result: { ok: true, curHeadId: '200' } };
          }
          return { ok: true, result: { ok: true } };
        },
      });
      try {
        await h2.seedHeadingCache('100', '1', 'Head A', htmlA);
        await h2.seedHeadingCache('200', '2', 'Head B', htmlB);
        h2.openModal();
        await makeDirtyOnA(h2);

        h2.switchTo('200');
        await new Promise((r) => setTimeout(r, 40));
        h2.closeModal();
        await new Promise((r) => setTimeout(r, 20));

        const refreshCallA = h2.bridgeCalls.find(
          (c) => c.kind === 'sync' && c.action === 're:refreshAfterDelete' && String(c.payload && c.payload.headId) === '100'
        );
        assert.equal(refreshCallA, undefined, 'Case 2: Did not expect re:refreshAfterDelete(A) after successful switch to clean B');
      } finally {
        h2.cleanup();
      }
    }
  });

  // Test 3c: Server session restored after skipHeadingRestore + failed switch
  await run18fCase('3c server session restored to live heading A after skipHeadingRestore + failed switch', async () => {
    const headings = [
      { headId: '100', orderNo: '1', name: 'Head A' },
      { headId: '200', orderNo: '2', name: 'Head B' },
      { headId: '300', orderNo: '3', name: 'Head X' },
    ];
    const htmlA = buildRePageHtml({
      reEstId: '999',
      headings,
      activeHeadId: '100',
      items: [{ headspecid: '8001', slNo: '1', specCode: '1.1', desc: 'Item A', qtyText: '2 nos', rateText: '@ 100.00', amount: 200 }],
    });
    const htmlB = buildRePageHtml({
      reEstId: '999',
      headings,
      activeHeadId: '200',
      items: [{ headspecid: '9001', slNo: '1', specCode: '2.1', desc: 'Item B', qtyText: '5 nos', rateText: '@ 100.00', amount: 500 }],
    });
    const htmlX = buildRePageHtml({
      reEstId: '999',
      headings,
      activeHeadId: '300',
      items: [{ headspecid: '9003', slNo: '1', specCode: '3.1', desc: 'Item X', qtyText: '4 nos', rateText: '@ 100.00', amount: 400 }],
    });

    let notifyXStarted;
    const xStartedPromise = new Promise((r) => {
      notifyXStarted = r;
    });
    let releaseXDev;
    const xDevGate = new Promise((r) => {
      releaseXDev = r;
    });
    let switchFailedAtCallIndex = -1;

    const harness = createReModalHarness({
      initialHtml: htmlA,
      initialHeadId: '100',
      postFormImpl: async (ep, params) => {
        if (ep === 'change_re_heading.pro' && params && params.estHeadid === '300') {
          return htmlX;
        }
        if (ep === 're_deviation_statement.pro' && params && params.estHeadId === '300') {
          notifyXStarted();
          await xDevGate;
          return '<table id="pt-specifications"></table>';
        }
        if (ep === 'change_re_heading.pro' || ep === 're_deviation_statement.pro' || ep === 'showApprovedHeadSpecs.pro' || ep === 'approvedEstimationView.pro' || ep === 'embookAE_pending_head.pro' || ep === 'mbook_pending_ae.pro') {
          return '<table id="pt-specifications"></table>';
        }
        if (ep === 'showApprovedHeadingList.pro') return '<table id="pt-specifications2"></table>';
        if (ep === 'revised_estimation.pro') return '<input type="hidden" id="estEditId" value="23021474307">';
        return '';
      },
      asyncBridgeImpl: async (action, payload) => {
        if (action === 're:switchHeading' && String(payload.headId) === '200') {
          switchFailedAtCallIndex = harness.postCalls.length;
          return { ok: true, result: { ok: false, error: 'switch B failed' } };
        }
        return { ok: true, result: { ok: true } };
      },
    });

    try {
      await harness.seedHeadingCache('100', '1', 'Head A', htmlA);
      await harness.seedHeadingCache('200', '2', 'Head B', htmlB);
      harness.openModal();

      // Wait for background pre-sync to start on uncached heading X (300)
      await xStartedPromise;

      // Trigger switch to B (aborts X with skipHeadingRestore), then release X and let switch B fail
      harness.switchTo('200');
      await new Promise((r) => setTimeout(r, 15));
      releaseXDev();
      await new Promise((r) => setTimeout(r, 50));

      assert.ok(switchFailedAtCallIndex >= 0, 'Expected re:switchHeading(B) to execute');
      const postFailureRestoreCalls = harness.postCalls
        .slice(switchFailedAtCallIndex)
        .filter((c) => c.ep === 'change_re_heading.pro' && c.params && c.params.estHeadid === '100');
      assert.ok(
        postFailureRestoreCalls.length >= 1,
        'Expected change_re_heading.pro to be called for live heading A (100) after skipHeadingRestore + failed switch'
      );
    } finally {
      harness.cleanup();
    }
  });

  // Test 3d: diverged detects amount change & stale cache guard prevents overwriting B with A
  await run18fCase('3d diverged detects amount change and guards against stale live DOM cache overwrite', async () => {
    const headings = [
      { headId: '100', orderNo: '1', name: 'Head A' },
      { headId: '200', orderNo: '2', name: 'Head B' },
    ];
    const htmlA = buildRePageHtml({
      reEstId: '999',
      headings,
      activeHeadId: '100',
      items: [{ headspecid: '8001', slNo: '1', specCode: '1.1', desc: 'Item A', qtyText: '2 nos', rateText: '@ 100.00', amount: 200 }],
    });
    const htmlBCached = buildRePageHtml({
      reEstId: '999',
      headings,
      activeHeadId: '200',
      items: [{ headspecid: '9001', slNo: '1', specCode: '2.1', desc: 'Item B', qtyText: '5 nos', rateText: '@ 100.00', amount: 500 }],
    });
    const htmlBLiveUpdatedAmt = buildRePageHtml({
      reEstId: '999',
      headings,
      activeHeadId: '200',
      items: [{ headspecid: '9001', slNo: '1', specCode: '2.1', desc: 'Item B', qtyText: '5 nos', rateText: '@ 150.00', amount: 750 }],
    });

    // Sub-test 3d-1: amount changed (500 -> 750) with same qty (5) triggers diverged UI update
    {
      let h1;
      h1 = createReModalHarness({
        initialHtml: htmlA,
        initialHeadId: '100',
        asyncBridgeImpl: async (action, payload) => {
          if (action === 're:switchHeading' && String(payload.headId) === '200') {
            h1.setLivePageHtml(htmlBLiveUpdatedAmt, '200');
            return { ok: true, result: { ok: true, curHeadId: '200' } };
          }
          return { ok: true, result: { ok: true } };
        },
      });
      try {
        await h1.seedHeadingCache('100', '1', 'Head A', htmlA);
        await h1.seedHeadingCache('200', '2', 'Head B', htmlBCached);
        h1.openModal();

        h1.switchTo('200');
        await new Promise((r) => setTimeout(r, 40));

        const amtCell = h1.doc.querySelector('tr[data-specid="9001"] .p3h-re-col-amt');
        assert.ok(amtCell, 'Expected amount cell for 9001');
        assert.ok(
          amtCell.textContent.includes('750.00'),
          `Expected modal amount cell to update to 750.00 when qty unchanged; got: ${amtCell.textContent}`
        );
      } finally {
        h1.cleanup();
      }
    }

    // Sub-test 3d-2: re:switchHeading('200') resolves while live DOM still reports A ('100') -> B cache is NOT overwritten
    {
      const h2 = createReModalHarness({
        initialHtml: htmlA,
        initialHeadId: '100',
        asyncBridgeImpl: async (action, payload) => {
          if (action === 're:switchHeading' && String(payload.headId) === '200') {
            // Deliberately keep live DOM and curHeadId on '100' (A)
            return { ok: true, result: { ok: true, curHeadId: '100' } };
          }
          return { ok: true, result: { ok: true } };
        },
      });
      try {
        await h2.seedHeadingCache('100', '1', 'Head A', htmlA);
        await h2.seedHeadingCache('200', '2', 'Head B', htmlBCached);
        h2.openModal();

        h2.switchTo('200');
        await new Promise((r) => setTimeout(r, 40));

        const snapB = h2.api.getCachedHeadingSpecSnapshot('999', '200');
        assert.ok(snapB && Array.isArray(snapB.items) && snapB.items.length === 1, 'Expected snapshot for B');
        assert.equal(
          snapB.items[0].headspecid,
          '9001',
          `Expected B cache to retain B's item (9001), got ${snapB.items[0].headspecid}`
        );
      } finally {
        h2.cleanup();
      }
    }
  });

  const failed18f = s18fResults.filter((r) => !r.ok);
  if (failed18f.length > 0) {
    const summary = failed18f.map((f) => `  - ${f.name}: ${f.error}`).join('\n');
    assert.fail(`18.F failures (${failed18f.length}/${s18fResults.length}):\n${summary}`);
  }
}

// 18.G Extra Item Heading (E1) & embookAE_pending_head.pro HTTP 500 graceful degradation
{
  const make18GDoc = () =>
    parseMiniHtml(`
      <div>
        <ul id="pt-side-menu-full">
          <li>
            <span>work</span>
            <ul>
              <li>
                <span>Composite Electrical Work[PWD/BLDG/EST/93382/2021_17_1_1]</span>
                <ul>
                  <li><a onclick="call_basicestimation('tok','237685685')">DPR</a></li>
                  <li><a onclick="callembook('234144')">eMbook</a></li>
                  <li><a onclick="callre('234307')">Revised Estimate</a></li>
                </ul>
              </li>
            </ul>
          </li>
        </ul>
        <div id="pt-heading">
          <h6 class="heading">[ PWD/BLDG/EST/93382/2021_17_1_1/RE 3 ] Test Work</h6>
        </div>
        <div id="pt-parent">
          <input type="hidden" id="estEditId" value="23021474307">
          <div class="pt-left-est">
            <div class="pt-number-scroll">
              <a onclick="re_change_heading('231119132')" class="active">
                <input type="hidden" id="headorderNo231119132" value="1">
                <b class="num">1</b><span class="text">Electrification</span>
              </a>
              <a onclick="re_change_heading('2685552597')">
                <input type="hidden" id="headorderNo2685552597" value="E1">
                <b class="num">E1</b><span class="text">Extra items(Electrical)(Extra Item Heading)</span>
              </a>
            </div>
          </div>
          <div id="pt-slide-right">
            <ul id="tabs">
              <li class="pt-tab-right"><a id="updateMeasurementsMbook" onclick="updateREMbookMeasurements('2685432619')">Sync</a></li>
            </ul>
          </div>
        </div>
      </div>
    `);

  const mbPendingE1Html = `
    <table id="pt-specifications">
      <tr class="pt-sp-middle">
        <td colspan="5" onclick="callnewmeasurementright_pending('9901','234144','77001')">Extra item E1.1</td>
      </tr>
      <tr><td colspan="3"><b>Total</b></td><td><b>4.00000</b></td><td><b>nos</b></td></tr>
    </table>
  `;

  const dprListHtml18G =
    '<table id="pt-specifications2"><tr class="pt-sp-top"><td>1</td><td>Electrification</td><td>500.00</td><td>500.00</td></tr></table>';

  const make18GCache = () => ({
    byHeadingKey: new Map(),
    pendingAeByActivityId: new Map(),
    pendingEntriesAeByActivityId: new Map(),
    dprTotalsByDprEstId: new Map(),
  });

  // 18.G.1 embookAE_pending_head.pro HTTP 500 degrades to warning instead of aborting bundle
  {
    const cache = make18GCache();
    const calls = [];
    const res = await reBatch.fetchReHeadingHelperData({
      doc: make18GDoc(),
      bridgeCtx: { curHeadId: '231119132', headOrderNo: '1', selTab: 'AH', selItem: '' },
      contextOverride: {
        headId: '2685552597',
        headOrderNo: 'E1',
        headingName: 'Extra items(Electrical)(Extra Item Heading)',
      },
      restoreCtx: { reEstId: '2685432619', headId: '231119132', headOrderNo: '1', selTab: 'AH', selItem: '' },
      forceRefresh: true,
      cache,
      postForm: async (ep, params) => {
        calls.push({ ep, params });
        if (ep === 'revised_estimation.pro') return '<input type="hidden" id="estEditId" value="23021474307">';
        if (ep === 'change_re_heading.pro') return '<div>ok</div>';
        if (ep === 're_deviation_statement.pro') return '<table id="pt-specifications"></table>';
        if (ep === 'showApprovedHeadSpecs.pro' || ep === 'approvedEstimationView.pro') {
          return '<table id="pt-specifications"></table>';
        }
        if (ep === 'showApprovedHeadingList.pro') return dprListHtml18G;
        if (ep === 'mbook_pending_ae.pro') return mbPendingE1Html;
        if (ep === 'embookAE_pending_head.pro') {
          throw Object.assign(new Error('HTTP_500'), {
            statusCode: 500,
            endpoint: 'embookAE_pending_head.pro',
          });
        }
        throw new Error('Unexpected endpoint: ' + ep);
      },
    });

    assert.equal(res.ok, true, `18.G.1 expected res.ok === true, got error: ${res && res.error}`);
    assert.ok(res.bundle, '18.G.1 expected truthy res.bundle');
    const cacheKey = '2685432619|2685552597';
    assert.equal(cache.byHeadingKey.has(cacheKey), true, '18.G.1 expected bundle cached in cache.byHeadingKey');
    assert.ok(
      Array.isArray(res.bundle.warnings) && res.bundle.warnings.length >= 1,
      '18.G.1 expected warnings.length >= 1'
    );
    assert.ok(
      res.bundle.warnings.some((w) => /e-?mbook|HTTP_500/i.test(String(w))),
      `18.G.1 expected warning mentioning e-MBook / HTTP_500, got: ${JSON.stringify(res.bundle.warnings)}`
    );
    assert.ok(
      calls.some((c) => c.ep === 'revised_estimation.pro') &&
        calls.some((c) => c.ep === 'change_re_heading.pro'),
      '18.G.1 expected restoreReSession (revised_estimation.pro + change_re_heading.pro) in finally'
    );
  }

  // 18.G.2 Auth/session expiry errors STILL abort immediately without caching
  {
    const cache = make18GCache();
    const res = await reBatch.fetchReHeadingHelperData({
      doc: make18GDoc(),
      bridgeCtx: { curHeadId: '231119132', headOrderNo: '1', selTab: 'AH', selItem: '' },
      contextOverride: {
        headId: '2685552597',
        headOrderNo: 'E1',
        headingName: 'Extra items(Electrical)(Extra Item Heading)',
      },
      restoreCtx: { reEstId: '2685432619', headId: '231119132', headOrderNo: '1', selTab: 'AH', selItem: '' },
      forceRefresh: true,
      cache,
      postForm: async (ep) => {
        if (ep === 'revised_estimation.pro') return '<input type="hidden" id="estEditId" value="23021474307">';
        if (ep === 'change_re_heading.pro') return '<div>ok</div>';
        if (ep === 're_deviation_statement.pro') return '<table id="pt-specifications"></table>';
        if (ep === 'showApprovedHeadSpecs.pro' || ep === 'approvedEstimationView.pro') {
          return '<table id="pt-specifications"></table>';
        }
        if (ep === 'showApprovedHeadingList.pro') return dprListHtml18G;
        if (ep === 'mbook_pending_ae.pro') return mbPendingE1Html;
        if (ep === 'embookAE_pending_head.pro') {
          throw new Error('SESSION_EXPIRED');
        }
        throw new Error('Unexpected endpoint: ' + ep);
      },
    });

    assert.equal(res.ok, false, '18.G.2 expected res.ok === false');
    assert.equal(res.sessionExpired, true, '18.G.2 expected res.sessionExpired === true');
    const cacheKey = '2685432619|2685552597';
    assert.equal(cache.byHeadingKey.has(cacheKey), false, '18.G.2 expected cache.byHeadingKey NOT to contain key');
  }

  // 18.G.3 buildReHelperRowModel & formatModalMbookCellHtml preserve Extra Item DPR 0 + Pending AE badge when embookAE_pending_head.pro failed
  {
    const bundleE1 = {
      isExtraHead: true,
      headOrderNo: 'E1',
      context: { isExtraHead: true, headOrderNo: 'E1', headId: '2685552597' },
      hasDevSource: false,
      hasMbookSource: false,
      mbookTotalsBySpecId: null,
      mbookPendingBySpecId: new Map([['9901', { pendingQty: 4, entryCount: 1 }]]),
    };
    const item = {
      headspecid: '9901',
      slNo: 'E1.1',
      specCode: '90.12.1.40',
      qty: 18,
      rate: 429,
      amount: 7722,
    };
    const modelRes = reBatch.buildReHelperRowModel([item], bundleE1);
    const rowModel = modelRes.bySpecId.get('9901');
    assert.ok(rowModel, '18.G.3 expected row model for 9901');
    assert.equal(rowModel.dprQty, 0, '18.G.3 expected dprQty === 0');
    assert.equal(rowModel.origAmount, 0, '18.G.3 expected origAmount === 0');
    assert.equal(rowModel.isExtraItem, true, '18.G.3 expected isExtraItem === true');
    assert.equal(rowModel.hasPendingAe, true, '18.G.3 expected hasPendingAe === true');
    assert.equal(rowModel.mbookPendingQty, 4, '18.G.3 expected mbookPendingQty === 4');
    const mbookHtml = reBatch.formatModalMbookCellHtml(rowModel, '9901');
    assert.match(
      mbookHtml,
      /p3h-re-mb-pending-btn/,
      `18.G.3 expected formatModalMbookCellHtml to render p3h-re-mb-pending-btn, got: ${mbookHtml}`
    );
  }
}

// ---------------------------------------------------------------------------
// 19. RE Helper Persistent LRU Cache (db.js, background.js, re-batch.js)
// ---------------------------------------------------------------------------
{
  const fs = require('node:fs');
  const path = require('node:path');
  const vm = require('node:vm');
  const { fileURLToPath } = require('node:url');

  // 19.1 serializeBundle / deserializeBundle round-trip & null mbookTotalsBySpecId preservation
  {
    const origBundle = {
      cacheKey: '5001|901',
      fetchedAt: 1732800000000,
      hydratedFromDb: true,
      context: { reEstId: '5001', headId: '901', activityId: 'ACT1', dprEstId: 'DPR1' },
      hasDevSource: true,
      hasMbookSource: true,
      devBySpecId: new Map([['101', { headspecid: '101', dprQty: 10, reTbeQty: 2 }]]),
      devBySlAndCode: new Map([['1|90.1', { headspecid: '101', dprQty: 10 }]]),
      pageTotals: { ok: true, specHeadIds: ['901'], grandReTotal: 5000 },
      dprTotals: { ok: true, grandDprTotal: 4500 },
      dprQtyBySpecId: new Map([['101', 10]]),
      mbookTotalsBySpecId: new Map([['101', 8]]),
      mbookPendingBySpecId: new Map([['101', { pendingQty: 1.5, entryCount: 1 }]]),
      mbookPendingEntriesBySpecId: new Map([['101', [{ entryHeadId: 'E1', qty: 1.5 }]]]),
      specSnapshot: {
        headId: '901',
        headingName: 'Main Heading',
        isExtraHead: false,
        items: [{ headspecid: '101', slNo: '1', qty: 10 }],
        pageTotals: { ok: true, specHeadIds: ['901'] },
        cachedAt: 1732800000100,
      },
      warnings: ['sample warning'],
    };

    const jsonRoundTrip = JSON.parse(JSON.stringify(reBatch.serializeBundle(origBundle)));
    assert.equal('hydratedFromDb' in jsonRoundTrip, false);
    assert.equal(Array.isArray(jsonRoundTrip.devBySpecId), true);
    assert.equal(Array.isArray(jsonRoundTrip.mbookPendingEntriesBySpecId), true);

    const restored = reBatch.deserializeBundle(jsonRoundTrip);
    assert.equal(restored.devBySpecId instanceof Map, true);
    assert.equal(restored.devBySlAndCode instanceof Map, true);
    assert.equal(restored.dprQtyBySpecId instanceof Map, true);
    assert.equal(restored.mbookTotalsBySpecId instanceof Map, true);
    assert.equal(restored.mbookPendingBySpecId instanceof Map, true);
    assert.equal(restored.mbookPendingEntriesBySpecId instanceof Map, true);
    assert.deepEqual(restored.devBySpecId.get('101'), { headspecid: '101', dprQty: 10, reTbeQty: 2 });
    assert.equal(restored.mbookTotalsBySpecId.get('101'), 8);
    assert.deepEqual(restored.mbookPendingEntriesBySpecId.get('101'), [{ entryHeadId: 'E1', qty: 1.5 }]);

    // Null mbookTotalsBySpecId (e.g., Extra Item Heading where e-MBook totals failed) must stay null
    const extraSerialized = JSON.parse(
      JSON.stringify(
        reBatch.serializeBundle({
          ...origBundle,
          cacheKey: '5001|902',
          hasMbookSource: false,
          mbookTotalsBySpecId: null,
        })
      )
    );
    const extraRestored = reBatch.deserializeBundle(extraSerialized);
    assert.equal(extraRestored.mbookTotalsBySpecId, null);
  }

  // 19.2 formatCachedAgeLabel formatting
  {
    const now = 1732800000000;
    assert.equal(reBatch.formatCachedAgeLabel(now - 20 * 1000, now), 'just now');
    assert.equal(reBatch.formatCachedAgeLabel(now - 15 * 60 * 1000, now), '15m ago');
    assert.equal(reBatch.formatCachedAgeLabel(now - 3 * 3600 * 1000, now), '3h ago');
    assert.equal(reBatch.formatCachedAgeLabel(now - 2 * 86400 * 1000, now), '2d ago');
  }

  // 19.3 IndexedDB v5 upgrade + LRU eviction + RPC handlers + clearReHelperCache + clearWorks('all')
  {
    const storesMeta = new Map();
    const storesData = new Map();
    const createMockIdbV5 = () => {
      const mkReq = (fn) => {
        const req = { result: undefined, error: null, onsuccess: null, onerror: null };
        queueMicrotask(() => {
          try {
            req.result = fn();
            if (typeof req.onsuccess === 'function') req.onsuccess({ target: req });
          } catch (err) {
            req.error = err;
            if (typeof req.onerror === 'function') req.onerror({ target: req });
          }
        });
        return req;
      };
      return {
        open: (_name, version) => {
          const req = {
            result: null,
            error: null,
            onupgradeneeded: null,
            onblocked: null,
            onsuccess: null,
            onerror: null,
          };
          const dbConn = {
            objectStoreNames: { contains: (s) => storesData.has(s) },
            createObjectStore: (s, opts) => {
              storesMeta.set(s, { keyPath: opts.keyPath, indexes: new Set() });
              storesData.set(s, new Map());
              return {
                indexNames: { contains: (idx) => storesMeta.get(s).indexes.has(idx) },
                createIndex: (idx) => storesMeta.get(s).indexes.add(idx),
                deleteIndex: (idx) => storesMeta.get(s).indexes.delete(idx),
              };
            },
            onversionchange: null,
            onclose: null,
            close: () => {},
            transaction: (storeNames) => {
              const names = Array.isArray(storeNames) ? storeNames : [storeNames];
              const tx = { oncomplete: null, onerror: null, onabort: null };
              let pending = 0;
              let committed = false;
              let commitTimer = null;
              const checkCommit = () => {
                if (committed || pending > 0) return;
                if (commitTimer) clearTimeout(commitTimer);
                commitTimer = setTimeout(() => {
                  commitTimer = null;
                  if (!committed && pending === 0) {
                    committed = true;
                    if (typeof tx.oncomplete === 'function') tx.oncomplete();
                  }
                }, 0);
              };
              const runTxReq = (fn) => {
                pending++;
                const r = { result: undefined, error: null, onsuccess: null, onerror: null };
                queueMicrotask(() => {
                  try {
                    r.result = fn();
                    pending--;
                    if (typeof r.onsuccess === 'function') r.onsuccess({ target: r });
                  } catch (err) {
                    r.error = err;
                    pending--;
                    if (typeof r.onerror === 'function') r.onerror({ target: r });
                  }
                  checkCommit();
                });
                return r;
              };
              tx.objectStore = (name) => {
                if (!storesData.has(name) || !names.includes(name)) {
                  throw new Error('Unknown store: ' + name);
                }
                const map = storesData.get(name);
                const keyPath = storesMeta.get(name).keyPath;
                return {
                  indexNames: { contains: (idx) => storesMeta.get(name).indexes.has(idx) },
                  createIndex: (idx) => storesMeta.get(name).indexes.add(idx),
                  deleteIndex: (idx) => storesMeta.get(name).indexes.delete(idx),
                  get: (k) => runTxReq(() => map.get(String(k))),
                  put: (val) =>
                    runTxReq(() => {
                      map.set(String(val[keyPath]), val);
                      return val[keyPath];
                    }),
                  delete: (k) => runTxReq(() => map.delete(String(k))),
                  clear: () => runTxReq(() => map.clear()),
                  getAll: () => runTxReq(() => Array.from(map.values())),
                  count: () => runTxReq(() => map.size),
                  index: (idxName) => ({
                    count: (val) => runTxReq(() => Array.from(map.values()).filter((r) => r[idxName] === val).length),
                    getAll: (val) => runTxReq(() => Array.from(map.values()).filter((r) => r[idxName] === val)),
                  }),
                };
              };
              return tx;
            },
          };
          queueMicrotask(() => {
            req.result = dbConn;
            if (typeof req.onupgradeneeded === 'function' && version === 5 && !storesData.has('re_helper_cache')) {
              const upgradeTx = { objectStore: (n) => dbConn.transaction([n]).objectStore(n) };
              req.transaction = upgradeTx;
              req.onupgradeneeded({ target: req, oldVersion: 0 });
            }
            if (typeof req.onsuccess === 'function') req.onsuccess({ target: req });
          });
          return req;
        },
      };
    };

    const extDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
    let swListenerRe = null;
    const swSandboxRe = {
      console,
      URL,
      setTimeout,
      clearTimeout,
      indexedDB: createMockIdbV5(),
      chrome: {
        runtime: {
          id: 'ext-p3h-test-id',
          onMessage: { addListener: (fn) => { swListenerRe = fn; } },
        },
      },
    };
    swSandboxRe.self = swSandboxRe;
    swSandboxRe.globalThis = swSandboxRe;
    vm.createContext(swSandboxRe);
    swSandboxRe.importScripts = (...files) => {
      for (const f of files) {
        vm.runInContext(fs.readFileSync(path.join(extDir, f), 'utf8'), swSandboxRe, { filename: f });
      }
    };
    vm.runInContext(fs.readFileSync(path.join(extDir, 'background.js'), 'utf8'), swSandboxRe, {
      filename: 'background.js',
    });

    const callRpc = (method, args = []) =>
      new Promise((resolve) => {
        swListenerRe(
          { type: 'P3H_DB_RPC', method, args },
          { id: 'ext-p3h-test-id', url: 'https://price3.kerala.gov.in/price3_pwd/index.pro' },
          resolve
        );
      });

    const initResp = await callRpc('init');
    assert.equal(initResp.ok, true);
    assert.equal(storesData.has('re_helper_cache'), true);
    assert.equal(db.DB_VERSION, 5);
    assert.equal(db.STORE_RE_CACHE, 're_helper_cache');
    assert.equal(db.MAX_RE_CACHE_PROJECTS, 5);

    const makeTestSerialized = (reEstId, headId, actId, fetchedAt) =>
      JSON.parse(
        JSON.stringify(
          reBatch.serializeBundle({
            cacheKey: `${reEstId}|${headId}`,
            fetchedAt,
            context: { reEstId, headId, activityId: actId, dprEstId: `DPR_${reEstId}` },
            hasDevSource: true,
            hasMbookSource: true,
            devBySpecId: new Map([[`S_${headId}`, { headspecid: `S_${headId}`, dprQty: 5, reTbeQty: 1 }]]),
            devBySlAndCode: new Map(),
            pageTotals: { ok: true, specHeadIds: [headId], grandReTotal: 100 },
            dprTotals: { ok: true, grandDprTotal: 90 },
            dprQtyBySpecId: new Map([[`S_${headId}`, 5]]),
            mbookTotalsBySpecId: new Map([[`S_${headId}`, 4]]),
            mbookPendingBySpecId: new Map([[`S_${headId}`, { pendingQty: 1, entryCount: 1 }]]),
            mbookPendingEntriesBySpecId: new Map([[`S_${headId}`, [{ entryHeadId: `E_${headId}`, qty: 1 }]]]),
            specSnapshot: {
              headId,
              headingName: `Heading ${headId}`,
              isExtraHead: false,
              items: [{ headspecid: `S_${headId}`, slNo: '1', qty: 5 }],
              pageTotals: { ok: true, specHeadIds: [headId] },
              cachedAt: fetchedAt,
            },
            warnings: [],
          })
        )
      );

    // Insert 5 projects (P1..P5, with P1 having 2 headings); sleep 2ms between puts so timestamps strictly increase
    const tick = () => new Promise((r) => setTimeout(r, 3));
    await callRpc('putReHelperBundle', [makeTestSerialized('P1', 'H1', 'A1', 1000)]);
    await tick();
    await callRpc('putReHelperBundle', [makeTestSerialized('P1', 'H2', 'A1', 1010)]);
    await tick();
    await callRpc('putReHelperBundle', [makeTestSerialized('P2', 'H1', 'A2', 2000)]);
    await tick();
    await callRpc('putReHelperBundle', [makeTestSerialized('P3', 'H1', 'A3', 3000)]);
    await tick();
    await callRpc('putReHelperBundle', [makeTestSerialized('P4', 'H1', 'A4', 4000)]);
    await tick();
    await callRpc('putReHelperBundle', [makeTestSerialized('P5', 'H1', 'A5', 5000)]);
    await tick();

    // Touch P1 via getReHelperBundles so P1 becomes most-recently-used and P2 becomes LRU
    const p1Fetch = await callRpc('getReHelperBundles', ['P1']);
    assert.equal(p1Fetch.ok, true);
    assert.equal(p1Fetch.result.length, 2);
    await tick();

    // Insert P6 -> should evict P2 (oldest untouched), keeping P1, P3, P4, P5, P6
    const p6Put = await callRpc('putReHelperBundle', [makeTestSerialized('P6', 'H1', 'A6', 6000)]);
    assert.equal(p6Put.ok, true);
    assert.deepEqual(Array.from(p6Put.result.evictedProjects), ['P2']);

    const allStoredResp = await callRpc('getAllReHelperBundles');
    assert.equal(allStoredResp.ok, true);
    const storedProjectIds = new Set(allStoredResp.result.map((r) => r.reEstId));
    assert.equal(storedProjectIds.has('P1'), true, '19.3 touched P1 should survive LRU eviction');
    assert.equal(storedProjectIds.has('P2'), false, '19.3 untouched P2 should be evicted');
    assert.equal(storedProjectIds.has('P6'), true, '19.3 newest P6 should be stored');
    assert.equal(allStoredResp.result.filter((r) => r.reEstId === 'P1').length, 2);

    // 19.4 Hydrate into fresh in-memory cache and verify Maps, snapshots, DPR totals, and activity pending Maps
    const freshCache = {
      byHeadingKey: new Map([
        ['P4|H1', { cacheKey: 'P4|H1', fetchedAt: 9999999999999, hydratedFromDb: false, devBySpecId: new Map() }],
      ]),
      specByHeadingKey: new Map(),
      pendingAeByActivityId: new Map(),
      pendingEntriesAeByActivityId: new Map(),
      dprTotalsByDprEstId: new Map(),
    };
    const hydRes = await reBatch.hydrateReHelperCacheFromDb({
      cache: freshCache,
      dbApi: {
        getAllReHelperBundles: async () => (await callRpc('getAllReHelperBundles')).result,
        getReHelperBundles: async (id) => (await callRpc('getReHelperBundles', [id])).result,
      },
      reEstId: 'P1',
    });
    assert.equal(hydRes.ok, true);
    assert.equal(hydRes.hydratedCount, 5);
    assert.equal(freshCache.byHeadingKey.get('P4|H1').hydratedFromDb, false, '19.4 fresher in-memory bundle preserved');
    assert.equal(freshCache.byHeadingKey.get('P1|H1').hydratedFromDb, true);
    assert.equal(freshCache.byHeadingKey.get('P1|H1').devBySpecId instanceof Map, true);
    assert.equal(freshCache.specByHeadingKey.get('P1|H2').headingName, 'Heading H2');
    assert.equal(freshCache.dprTotalsByDprEstId.get('DPR_P1').grandDprTotal, 90);
    // Activity A1 had H1 (1000) and H2 (1010) -> pendingAeByActivityId should pick newest (H2)
    assert.equal(freshCache.pendingAeByActivityId.get('A1').has('S_H2'), true);
    assert.deepEqual(freshCache.pendingEntriesAeByActivityId.get('A1').get('S_H2'), [
      { entryHeadId: 'E_H2', qty: 1 },
    ]);

    // 19.5 clearReHelperCache(reEstId) clears only target project, clearWorks('all') clears everything
    await callRpc('clearReHelperCache', ['P3']);
    const afterSingleClear = (await callRpc('getAllReHelperBundles')).result;
    assert.equal(afterSingleClear.some((r) => r.reEstId === 'P3'), false);
    assert.equal(afterSingleClear.some((r) => r.reEstId === 'P1'), true);

    await callRpc('clearWorks', ['all']);
    const afterClearAll = (await callRpc('getAllReHelperBundles')).result;
    assert.equal(afterClearAll.length, 0);
  }
}

// 20. RE Helper Background Revalidation & Surgical Patching Tests
{
  const makeModel = (overrides = {}) => ({
    headspecid: 's1',
    dprQty: 10,
    origAmount: 1000,
    reExecutedQty: 4,
    reTbeQty: 6,
    reTotalQty: 10,
    mbookAcceptedQty: 4,
    mbookPendingQty: 1,
    mbookPendingCount: 1,
    mbookTotalQty: 5,
    hasDevSource: true,
    hasMbookSource: true,
    isExtraItem: false,
    isDoubledTbe: false,
    hasPendingAe: true,
    hasUnsyncedMbook: false,
    isFullyExecutedInMbook: false,
    hasTbe: true,
    hasMbook: true,
    deviation: { kind: 'same', deltaQty: 0, pct: 0 },
    dprBalanceQty: 6,
    ...overrides,
  });

  // 20.1 diffReHelperRowModels
  {
    const base = makeModel();
    const sameDiff = reBatch.diffReHelperRowModels(base, makeModel());
    assert.equal(sameDiff.anyChanged, false);
    assert.equal(sameDiff.dprChanged, false);
    assert.equal(sameDiff.mbookChanged, false);
    assert.equal(sameDiff.execChanged, false);
    assert.equal(sameDiff.tbeChanged, false);
    assert.equal(sameDiff.tbeMetaChanged, false);
    assert.equal(sameDiff.balChanged, false);
    assert.equal(sameDiff.devChanged, false);

    // Float jitter < 0.0005 (QTY_EPS) should not trigger changes
    const epsDiff = reBatch.diffReHelperRowModels(
      base,
      makeModel({
        dprQty: 10.0002,
        mbookAcceptedQty: 4.0002,
        mbookPendingQty: 1.0002,
        reExecutedQty: 4.0002,
        reTbeQty: 6.0002,
        dprBalanceQty: 6.0002,
      })
    );
    assert.equal(epsDiff.anyChanged, false);

    // Individual field changes
    const dprDiff = reBatch.diffReHelperRowModels(base, makeModel({ dprQty: 12 }));
    assert.equal(dprDiff.anyChanged, true);
    assert.equal(dprDiff.dprChanged, true);
    assert.equal(dprDiff.execChanged, false);

    const mbAccDiff = reBatch.diffReHelperRowModels(base, makeModel({ mbookAcceptedQty: 6 }));
    assert.equal(mbAccDiff.anyChanged, true);
    assert.equal(mbAccDiff.mbookChanged, true);

    const mbPendDiff = reBatch.diffReHelperRowModels(base, makeModel({ mbookPendingQty: 2.5 }));
    assert.equal(mbPendDiff.anyChanged, true);
    assert.equal(mbPendDiff.mbookChanged, true);

    const pendAeDiff = reBatch.diffReHelperRowModels(base, makeModel({ hasPendingAe: false }));
    assert.equal(pendAeDiff.anyChanged, true);
    assert.equal(pendAeDiff.mbookChanged, true);

    const unsyncDiff = reBatch.diffReHelperRowModels(base, makeModel({ hasUnsyncedMbook: true }));
    assert.equal(unsyncDiff.anyChanged, true);
    assert.equal(unsyncDiff.mbookChanged, true);

    const execDiff = reBatch.diffReHelperRowModels(base, makeModel({ reExecutedQty: 5 }));
    assert.equal(execDiff.anyChanged, true);
    assert.equal(execDiff.execChanged, true);

    const tbeDiff = reBatch.diffReHelperRowModels(base, makeModel({ reTbeQty: 8 }));
    assert.equal(tbeDiff.anyChanged, true);
    assert.equal(tbeDiff.tbeChanged, true);

    const doubledDiff = reBatch.diffReHelperRowModels(base, makeModel({ isDoubledTbe: true }));
    assert.equal(doubledDiff.anyChanged, true);
    assert.equal(doubledDiff.tbeMetaChanged, true);

    const balDiff = reBatch.diffReHelperRowModels(base, makeModel({ dprBalanceQty: 3 }));
    assert.equal(balDiff.anyChanged, true);
    assert.equal(balDiff.balChanged, true);

    const devDiff = reBatch.diffReHelperRowModels(
      base,
      makeModel({ deviation: { kind: 'high', label: '+20.0%', deltaQty: 2 } })
    );
    assert.equal(devDiff.anyChanged, true);
    assert.equal(devDiff.devChanged, true);

    // Missing sides
    assert.equal(reBatch.diffReHelperRowModels(null, null).anyChanged, false);
    assert.equal(reBatch.diffReHelperRowModels(null, base).anyChanged, true);
    assert.equal(reBatch.diffReHelperRowModels(base, null).anyChanged, true);
  }

  // 20.2 isReRowPendingUiUpdate
  {
    const cleanRow = {
      isSaving: false,
      isFocused: false,
      isInvalid: false,
      inputValue: '10',
      committedTbeQty: 10,
      isSplitActive: false,
      hasUnsavedSplitDrafts: false,
      rowStatus: 'checked',
    };
    assert.equal(reBatch.isReRowPendingUiUpdate(cleanRow), false);

    assert.equal(reBatch.isReRowPendingUiUpdate({ ...cleanRow, isSaving: true }), true);
    assert.equal(reBatch.isReRowPendingUiUpdate({ ...cleanRow, isFocused: true }), true);
    assert.equal(reBatch.isReRowPendingUiUpdate({ ...cleanRow, isInvalid: true }), true);
    assert.equal(reBatch.isReRowPendingUiUpdate({ ...cleanRow, isSplitActive: true }), true);
    assert.equal(reBatch.isReRowPendingUiUpdate({ ...cleanRow, hasUnsavedSplitDrafts: true }), true);
    assert.equal(reBatch.isReRowPendingUiUpdate({ ...cleanRow, rowStatus: 'active' }), true);
    assert.equal(reBatch.isReRowPendingUiUpdate({ ...cleanRow, rowStatus: 'error' }), true);
    assert.equal(reBatch.isReRowPendingUiUpdate({ ...cleanRow, inputValue: '12.5' }), true);
    assert.equal(reBatch.isReRowPendingUiUpdate({ ...cleanRow, inputValue: '' }), true);
  }

  // 20.3 planReBackgroundPatch
  {
    const prevModelBySpecId = new Map([
      ['s1', makeModel({ headspecid: 's1', dprQty: 10, mbookAcceptedQty: 4 })],
      ['s2', makeModel({ headspecid: 's2', dprQty: 20, mbookAcceptedQty: 5 })],
      ['s3', makeModel({ headspecid: 's3', dprQty: 30, mbookAcceptedQty: 6 })],
    ]);
    const nextModelBySpecId = new Map([
      ['s1', makeModel({ headspecid: 's1', dprQty: 10, mbookAcceptedQty: 4 })],
      ['s2', makeModel({ headspecid: 's2', dprQty: 22, mbookAcceptedQty: 8 })],
      ['s3', makeModel({ headspecid: 's3', dprQty: 35, mbookAcceptedQty: 9 })],
    ]);
    const uiBySpecId = {
      s1: {
        isSaving: false,
        isFocused: false,
        isInvalid: false,
        inputValue: '6',
        committedTbeQty: 6,
        isSplitActive: false,
        hasUnsavedSplitDrafts: false,
        rowStatus: 'checked',
      },
      s2: {
        isSaving: false,
        isFocused: false,
        isInvalid: false,
        inputValue: '6',
        committedTbeQty: 6,
        isSplitActive: false,
        hasUnsavedSplitDrafts: false,
        rowStatus: 'checked',
      },
      s3: {
        isSaving: false,
        isFocused: true,
        isInvalid: false,
        inputValue: '7.5',
        committedTbeQty: 6,
        isSplitActive: false,
        hasUnsavedSplitDrafts: false,
        rowStatus: 'checked',
      },
    };
    const plan = reBatch.planReBackgroundPatch(
      [{ headspecid: 's1' }, { headspecid: 's2' }, { headspecid: 's3' }],
      prevModelBySpecId,
      nextModelBySpecId,
      (sid) => uiBySpecId[sid]
    );
    assert.deepEqual(plan.unchangedSpecIds, ['s1']);
    assert.deepEqual(plan.skippedPendingSpecIds, ['s3']);
    assert.equal(plan.patchedRows.length, 1);
    assert.equal(plan.patchedRows[0].headspecid, 's2');
    assert.equal(plan.patchedRows[0].diff.anyChanged, true);
    assert.equal(plan.patchedRows[0].diff.dprChanged, true);
    assert.equal(plan.patchedRows[0].diff.mbookChanged, true);
  }

  // 20.4 fetchReHeadingHelperData background revalidation
  {
    const make20Doc = () =>
      parseMiniHtml(`
        <div>
          <ul id="pt-side-menu-full">
            <li>
              <span>work</span>
              <ul>
                <li>
                  <span>Electrical Work[PWD/BLDG/EST/93382/2021_17_1_1]</span>
                  <ul>
                    <li><a onclick="call_basicestimation('tok','8001')">DPR</a></li>
                    <li><a onclick="callembook('7001')">eMbook</a></li>
                    <li><a onclick="callre('6001')">Revised Estimate</a></li>
                  </ul>
                </li>
              </ul>
            </li>
          </ul>
          <div id="pt-heading">
            <h6 class="heading">[ PWD/BLDG/EST/93382/2021_17_1_1/RE 1 ] Reval Work</h6>
          </div>
          <div id="pt-parent">
            <input type="hidden" id="estEditId" value="5001">
            <div class="pt-left-est">
              <div class="pt-number-scroll">
                <a onclick="re_change_heading('1001')" class="active">
                  <input type="hidden" id="headorderNo1001" value="1">
                  <b class="num">1</b><span class="text">Heading One</span>
                </a>
                <a onclick="re_change_heading('1002')">
                  <input type="hidden" id="headorderNo1002" value="2">
                  <b class="num">2</b><span class="text">Heading Two</span>
                </a>
              </div>
            </div>
            <div id="pt-slide-right">
              <ul id="tabs">
                <li class="pt-tab-right"><a id="updateMeasurementsMbook" onclick="updateREMbookMeasurements('9001')">Sync</a></li>
              </ul>
            </div>
          </div>
        </div>
      `);

    const makeSpecHtml = (sid, sl, desc) => `
      <div>
        <table id="pt-specifications">
          <tbody>
            <tr id="td-${sid}" class="pt-sp-top specSelect specSelect${sid}">
              <td class="text-center" onclick="re_to_be_executed(${sid});">${sl}</td>
              <td colspan="2" onclick="re_to_be_executed(${sid});"><span class="sp-version">90.1</span></td>
              <td></td>
            </tr>
            <tr class="pt-sp-middle specSelect specSelect${sid}">
              <td rowspan="2"></td>
              <td colspan="3"><p class="sp-content">${desc}</p><div class="pt-wz"></div></td>
            </tr>
            <tr class="pt-sp-bottom specSelect specSelect${sid}">
              <td><span>10.0</span> <span>metre</span></td>
              <td><span>@ 100.00</span></td>
              <td><span class="amount-single">₹1000.00</span></td>
            </tr>
          </tbody>
        </table>
      </div>
    `;

    const dprListHtml = `
      <table id="pt-specifications2">
        <tbody>
          <tr class="pt-sp-top" id="tr-1001">
            <td>1</td><td>Heading One</td>
            <td>₹1000.00<input type="hidden" id="headtotal1" name="headtotal" class="headtotal" value="1000.00"></td>
            <td>₹1000.00</td>
          </tr>
        </tbody>
      </table>
    `;

    const cache = {
      byHeadingKey: new Map([
        [
          '9001|1001',
          {
            cacheKey: '9001|1001',
            fetchedAt: 1000,
            hydratedFromDb: true,
            context: { reEstId: '9001', headId: '1001', activityId: '7001', dprEstId: '8001' },
            devBySpecId: new Map(),
            devBySlAndCode: new Map(),
            mbookTotalsBySpecId: new Map(),
            mbookPendingBySpecId: new Map(),
          },
        ],
      ]),
      specByHeadingKey: new Map([
        [
          '9001|1001',
          {
            headId: '1001',
            headingName: 'Heading One',
            items: [{ headspecid: '501', slNo: '1', qty: 10 }],
            cachedAt: 1000,
          },
        ],
        [
          '9001|1002',
          {
            headId: '1002',
            headingName: 'Heading Two',
            items: [{ headspecid: '502', slNo: '1', qty: 20 }],
            cachedAt: 1000,
          },
        ],
      ]),
      pendingAeByActivityId: new Map([['7001', new Map([['501', { pendingQty: 1, entryCount: 1 }]])]]),
      pendingEntriesAeByActivityId: new Map([['7001', new Map()]]),
      dprTotalsByDprEstId: new Map([['8001', { ok: true, grandDprTotal: 500 }]]),
      sessionFreshDprEstIds: new Set(),
      sessionFreshActivityIds: new Set(),
    };

    const calls = [];
    const postForm = async (ep, params) => {
      calls.push({ ep, params });
      if (ep === 'change_re_heading.pro') {
        return params.estHeadid === '1002' ? makeSpecHtml('502', '1', 'Item H2') : makeSpecHtml('501', '1', 'Item H1');
      }
      if (ep === 're_deviation_statement.pro') return '<table id="pt-specifications"></table>';
      if (ep === 'showApprovedHeadingList.pro') return dprListHtml;
      if (ep === 'embookAE_pending_head.pro') return '<table id="pt-specifications"></table>';
      if (ep === 'mbook_pending_ae.pro') return '<table id="pt-specifications"></table>';
      if (ep === 'revised_estimation.pro') return '<input type="hidden" id="estEditId" value="5001">';
      return '<div>ok</div>';
    };

    const res1 = await reBatch.fetchReHeadingHelperData({
      doc: make20Doc(),
      bridgeCtx: { gestId: '9001', curHeadId: '1001', headOrderNo: '1', selTab: 'AH', selItem: '' },
      contextOverride: { headId: '1001', headOrderNo: '1', headingName: 'Heading One' },
      forceRefresh: true,
      prefetchSpecHtml: true,
      reuseSessionSharedCaches: true,
      cache,
      postForm,
    });
    assert.equal(res1.ok, true);
    assert.equal(res1.fromCache, false);
    assert.equal(res1.bundle.hydratedFromDb, false);
    const eps1 = calls.map((c) => c.ep);
    assert.equal(eps1.includes('change_re_heading.pro'), true);
    assert.equal(eps1.includes('re_deviation_statement.pro'), true);
    assert.equal(eps1.includes('showApprovedHeadingList.pro'), true);
    assert.equal(eps1.includes('embookAE_pending_head.pro'), true);
    assert.equal(eps1.includes('mbook_pending_ae.pro'), true);
    assert.equal(cache.sessionFreshDprEstIds.has('8001'), true);
    assert.equal(cache.sessionFreshActivityIds.has('7001'), true);

    // H2 with same dprEstId & activityId reuses sessionFresh* shared caches
    calls.length = 0;
    const res2 = await reBatch.fetchReHeadingHelperData({
      doc: make20Doc(),
      bridgeCtx: { gestId: '9001', curHeadId: '1001', headOrderNo: '1', selTab: 'AH', selItem: '' },
      contextOverride: { headId: '1002', headOrderNo: '2', headingName: 'Heading Two' },
      restoreCtx: { reEstId: '9001', headId: '1001', headOrderNo: '1', selTab: 'AH', selItem: '' },
      forceRefresh: true,
      prefetchSpecHtml: true,
      reuseSessionSharedCaches: true,
      cache,
      postForm,
    });
    assert.equal(res2.ok, true);
    assert.equal(res2.fromCache, false);
    const eps2 = calls.map((c) => c.ep);
    assert.equal(eps2.includes('change_re_heading.pro'), true);
    assert.equal(eps2.includes('re_deviation_statement.pro'), true);
    assert.equal(eps2.includes('embookAE_pending_head.pro'), true);
    assert.equal(eps2.includes('showApprovedHeadingList.pro'), false);
    assert.equal(eps2.includes('mbook_pending_ae.pro'), false);
  }

  // 20.5 renderInlineReHelpers content-diffed DOM stability
  {
    const doc = parseMiniHtml(`
      <div>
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
            <tr id="td-102" class="pt-sp-top specSelect specSelect102">
              <td class="text-center" onclick="re_to_be_executed(102);">2</td>
              <td colspan="2" onclick="re_to_be_executed(102);"><span class="sp-version">1.2</span></td>
              <td></td>
            </tr>
            <tr class="pt-sp-middle specSelect specSelect102">
              <td rowspan="2"></td>
              <td colspan="3"><p class="sp-content">Item 102</p><div class="pt-wz"></div></td>
            </tr>
            <tr class="pt-sp-bottom specSelect specSelect102">
              <td><span>20.0</span> <span>each</span></td>
              <td><span>@ 50.00</span></td>
              <td><span class="amount-single">₹1000.00</span></td>
            </tr>
          </tbody>
        </table>
      </div>
    `);

    const makeBundle = (fetchedAt, pend102) => ({
      fetchedAt,
      hasDevSource: true,
      hasMbookSource: true,
      devBySpecId: new Map([
        ['101', { headspecid: '101', dprQty: 10, reExecutedQty: 4, reTbeQty: 6, reTotalQty: 10 }],
        ['102', { headspecid: '102', dprQty: 20, reExecutedQty: 5, reTbeQty: 15, reTotalQty: 20 }],
      ]),
      devBySlAndCode: new Map(),
      dprQtyBySpecId: new Map(),
      mbookTotalsBySpecId: new Map([
        ['101', 4],
        ['102', 5 + pend102],
      ]),
      mbookPendingBySpecId: new Map([
        ['101', { pendingQty: 0, entryCount: 0 }],
        ['102', { pendingQty: pend102, entryCount: pend102 > 0 ? 1 : 0 }],
      ]),
    });

    const firstCount = reBatch.renderInlineReHelpers(doc, makeBundle(1000, 0));
    assert.equal(firstCount, 2);

    const boxes = doc.querySelectorAll('.p3h-re-item-helper');
    assert.equal(boxes.length, 2);
    const origInnerHtmlDesc = Object.getOwnPropertyDescriptor(MiniElement.prototype, 'innerHTML');
    const writeCounts = [0, 0];
    boxes.forEach((box, idx) => {
      Object.defineProperty(box, 'innerHTML', {
        configurable: true,
        get() {
          return origInnerHtmlDesc.get.call(box);
        },
        set(val) {
          writeCounts[idx]++;
          origInnerHtmlDesc.set.call(box, val);
        },
      });
    });

    const secondCount = reBatch.renderInlineReHelpers(doc, makeBundle(2000, 3));
    assert.equal(secondCount, 2);
    assert.equal(writeCounts[0], 0, '20.5 unchanged item 101 innerHTML setter must not be called');
    assert.equal(writeCounts[1], 1, '20.5 changed item 102 innerHTML setter must be called once');
  }
}

console.log('ALL_P3H_V2_UNIT_TESTS_PASSED');
