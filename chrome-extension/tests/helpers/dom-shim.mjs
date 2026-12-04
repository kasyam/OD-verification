import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { extDir, require, runExtScriptInContext } from './vm-runner.mjs';

export class MiniElement {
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

  get firstChild() {
    return this.children[0] || null;
  }

  get parentNode() {
    return this.parentElement;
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
      const kids = node && node.children ? node.children : [];
      for (let i = 0; i < kids.length; i++) {
        const ch = kids[i];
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

export function decodeHtmlEntities(str) {
  return String(str == null ? '' : str)
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#(?:39|x27);/gi, "'")
    .replace(/&amp;/gi, '&');
}

export function matchesSimpleSelector(el, sel) {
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
  rem = rem.replace(/\[((?:[^\]"']|"[^"]*"|'[^']*')+)\]/g, (_, inner) => {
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
    const starEq = am.match(/^([a-zA-Z0-9_-]+)\*=["']?([^"']+)["']?(?:\s+([iI]))?$/);
    if (starEq) {
      const v = el.getAttribute(starEq[1]) || '';
      const hit = starEq[3]
        ? v.toLowerCase().includes(starEq[2].toLowerCase())
        : v.includes(starEq[2]);
      if (!hit) return false;
      continue;
    }
    const caretEq = am.match(/^([a-zA-Z0-9_-]+)\^=["']?([^"']+)["']?(?:\s+([iI]))?$/);
    if (caretEq) {
      const v = el.getAttribute(caretEq[1]) || '';
      const hit = caretEq[3]
        ? v.toLowerCase().startsWith(caretEq[2].toLowerCase())
        : v.startsWith(caretEq[2]);
      if (!hit) return false;
      continue;
    }
    const eq = am.match(/^([a-zA-Z0-9_-]+)=["']?([^"']+)["']?(?:\s+([iI]))?$/);
    if (eq) {
      const v = el.getAttribute(eq[1]) || '';
      const hit = eq[3] ? v.toLowerCase() === eq[2].toLowerCase() : v === eq[2];
      if (!hit) return false;
      continue;
    }
    if (!el.hasAttribute(am)) return false;
  }
  return true;
}

export function matchesCompoundSelector(el, sel) {
  const brackets = [];
  const masked = sel
    .trim()
    .replace(/\[(?:[^\]"']|"[^"]*"|'[^']*')+\]/g, (m) => {
      const idx = brackets.length;
      brackets.push(m);
      return `__P3H_BRACKET_${idx}__`;
    });
  const tokens = masked
    .replace(/\s*>\s*/g, ' > ')
    .split(/\s+/)
    .filter(Boolean)
    .map((t) => t.replace(/__P3H_BRACKET_(\d+)__/g, (_, i) => brackets[Number(i)]));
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

export function parseAttrs(attrStr) {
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

export function parseMiniHtml(html) {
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

let _loadedModules = null;

export function loadExtensionModules() {
  if (_loadedModules) return _loadedModules;
  globalThis.DOMParser = class {
    parseFromString(html) {
      return parseMiniHtml(html);
    }
  };
  const embookPrevPath = path.join(extDir, 'embook-prev-measurements.js');
  _loadedModules = {
    shared: require(path.join(extDir, 'shared.js')),
    db: require(path.join(extDir, 'db.js')),
    workAnalyzer: require(path.join(extDir, 'work-analyzer.js')),
    extractor: require(path.join(extDir, 'extractor.js')),
    register: require(path.join(extDir, 'register.js')),
    reBatch: require(path.join(extDir, 're-batch.js')),
    reRemarks: require(path.join(extDir, 're-remarks.js')),
    embookReTbe: require(path.join(extDir, 'embook-re-tbe.js')),
    embookPrevMeasurements: fs.existsSync(embookPrevPath) ? require(embookPrevPath) : null,
    overlay: require(path.join(extDir, 'overlay.js')),
  };
  return _loadedModules;
}

export function createMockIndexedDb() {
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
}

export function buildRePageHtml({ reEstId, headings, activeHeadId, items, pageTotalsRows }) {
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
}

export function parseRichHtml(html) {
  const root = parseMiniHtml(html);

  const enhance = (node) => {
    if (!node || typeof node !== 'object' || node._richEnhanced) return node;
    node._richEnhanced = true;
    node._listeners = new Map();
    node._captureListeners = new Map();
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
    node.addEventListener = (type, fn, opts) => {
      const isCap = Boolean(typeof opts === 'boolean' ? opts : opts && opts.capture);
      const map = isCap
        ? node._captureListeners || (node._captureListeners = new Map())
        : node._listeners || (node._listeners = new Map());
      if (!map.has(type)) map.set(type, new Set());
      map.get(type).add(fn);
    };
    node.removeEventListener = (type, fn, opts) => {
      const isCap = Boolean(typeof opts === 'boolean' ? opts : opts && opts.capture);
      const map = isCap ? node._captureListeners : node._listeners;
      const set = map && map.get(type);
      if (set) set.delete(fn);
    };
    node.dispatchEvent = (ev) => {
      const evt = ev && typeof ev === 'object' ? { ...ev } : { type: String(ev || '') };
      if (!evt.target) evt.target = node;
      evt.defaultPrevented = Boolean(evt.defaultPrevented);
      const origPrevent =
        typeof evt.preventDefault === 'function' ? evt.preventDefault.bind(evt) : () => {};
      evt.preventDefault = () => {
        evt.defaultPrevented = true;
        if (ev && typeof ev === 'object') ev.defaultPrevented = true;
        origPrevent();
      };
      let stopped = false;
      let stoppedImmediate = false;
      const origStop =
        typeof evt.stopPropagation === 'function' ? evt.stopPropagation.bind(evt) : () => {};
      evt.stopPropagation = () => {
        stopped = true;
        origStop();
      };
      const origStopImmediate =
        typeof evt.stopImmediatePropagation === 'function'
          ? evt.stopImmediatePropagation.bind(evt)
          : () => {};
      evt.stopImmediatePropagation = () => {
        stoppedImmediate = true;
        stopped = true;
        origStopImmediate();
      };
      const ancestors = [];
      let p = node.parentElement;
      while (p) {
        ancestors.unshift(p);
        p = p.parentElement;
      }
      for (let i = 0; i < ancestors.length; i++) {
        const anc = ancestors[i];
        const capLs = anc._captureListeners && anc._captureListeners.get(evt.type);
        if (capLs) {
          evt.currentTarget = anc;
          for (const fn of Array.from(capLs)) {
            fn(evt);
            if (stoppedImmediate) break;
          }
        }
        if (stopped || stoppedImmediate) break;
      }
      if (!stopped && !stoppedImmediate) {
        const selfCap = node._captureListeners && node._captureListeners.get(evt.type);
        if (selfCap) {
          evt.currentTarget = node;
          for (const fn of Array.from(selfCap)) {
            fn(evt);
            if (stoppedImmediate) break;
          }
        }
      }
      if (!stopped && !stoppedImmediate) {
        let cur = node;
        while (cur) {
          const ls = cur._listeners && cur._listeners.get(evt.type);
          if (ls) {
            evt.currentTarget = cur;
            for (const fn of Array.from(ls)) {
              fn(evt);
              if (stoppedImmediate) break;
            }
          }
          if (stopped || stoppedImmediate) break;
          cur = cur.parentElement;
        }
      }
      evt.currentTarget = null;
      return !evt.defaultPrevented;
    };
    node.click = () =>
      node.dispatchEvent({ type: 'click', target: node, bubbles: true, cancelable: true });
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
  return root;
}

export function createContentScriptVm(options = {}) {
  const opts = options || {};
  class VmCustomEvent {
    constructor(type, init) {
      this.type = type;
      this.detail = init && init.detail;
    }
  }
  const CustomEventImpl = opts.CustomEvent || VmCustomEvent;
  const MutationObserverImpl =
    opts.MutationObserver ||
    class {
      observe() {}
      disconnect() {}
    };
  const DOMParserImpl =
    opts.DOMParser ||
    class {
      parseFromString(html) {
        return parseMiniHtml(html);
      }
    };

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
    URL,
    setTimeout: opts.setTimeout || setTimeout,
    clearTimeout: opts.clearTimeout || clearTimeout,
    setInterval: opts.setInterval || setInterval,
    clearInterval: opts.clearInterval || clearInterval,
    confirm: opts.confirm || (() => true),
    alert: opts.alert || (() => {}),
    CustomEvent: CustomEventImpl,
    MutationObserver: MutationObserverImpl,
    DOMParser: DOMParserImpl,
    document: opts.document !== undefined ? opts.document : opts.doc !== undefined ? opts.doc : null,
    chrome: opts.chrome || { runtime: { sendMessage: () => {} } },
    __P3H__: {
      shared: loadExtensionModules().shared,
      ...(opts.p3h || opts.__P3H__ || {}),
    },
    ...(opts.globals || {}),
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.globalThis = sandbox;

  vm.createContext(sandbox);
  if (Array.isArray(opts.scripts)) {
    for (const script of opts.scripts) {
      runExtScriptInContext(script, sandbox);
    }
  }
  return sandbox;
}

export function createReModalHarness({
  initialHtml,
  initialHeadId,
  postFormImpl,
  asyncBridgeImpl,
  syncBridgeImpl,
  testConfig,
  dbOverride,
}) {
  const { db, extractor } = loadExtensionModules();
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

  const sandbox = createContentScriptVm({
    document: doc,
    setTimeout: trackedSetTimeout,
    clearTimeout: trackedClearTimeout,
    p3h: {
      __testConfig: { bgPreSyncDelayMs: 25, ...(testConfig || {}) },
      db: dbOverride || db,
      extractor: {
        ...extractor,
        postForm: postFormHandler,
        syncBridgeCall: syncBridgeHandler,
      },
    },
  });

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
          new sandbox.CustomEvent('p3h:bridge:res', {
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

  runExtScriptInContext('re-batch.js', sandbox);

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
}
