/**
 * Ghost-QA Chaos Engine v3.0 (MAIN world)
 * - 120-node React Fiber / Vue 3 Inspector + _debugSource + CSS Layout Snapshot
 * - Hit-tested UI_ELEMENT_OVERLAP via elementsFromPoint (ignores legitimate modals)
 * - Fast Deterministic Replayer for ddmin Delta Debugging & Verify Fix loop
 * - Context-aware KZ fuzzing (IIN/BIN zero-date trap, Cyrillic Әіңғүұқөһ)
 */
import { inspectComponentContext, captureLayoutCssSnapshot } from '../core/source_mapper.js';

function isVisible(el) {
  if (!el || el.nodeType !== 1) return false;
  const style = window.getComputedStyle(el);
  if (
    style.display === 'none' ||
    style.visibility === 'hidden' ||
    parseFloat(style.opacity || '1') === 0
  ) {
    return false;
  }
  const rect = el.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
}

function getSmartLocator(el) {
  if (!el) return 'unknown';
  const tag = el.tagName.toLowerCase();
  const testId = el.getAttribute('data-testid') || el.getAttribute('data-qa');
  if (testId) return `${tag}[data-testid="${testId}"]`;

  const id = el.id || '';
  const isDynamicId = !id || id.includes(':') || /\d{3,}/.test(id);
  if (!isDynamicId) return `${tag}#${id}`;

  const name = el.getAttribute('name');
  if (name) return `${tag}[name="${name}"]`;

  const aria = el.getAttribute('aria-label');
  if (aria) return `${tag}[aria-label="${String(aria).slice(0, 32)}"]`;

  const txt = (el.textContent || el.placeholder || '').trim().slice(0, 28);
  return `${tag}${txt ? ` ("${txt}")` : ''}`;
}

function extractLocatorMeta(el, fallbackSelector) {
  if (!el) return { fallbackSelector: fallbackSelector || 'body' };
  return {
    tag: el.tagName ? el.tagName.toLowerCase() : 'div',
    role: el.getAttribute?.('role') || null,
    testId: el.getAttribute?.('data-testid') || el.getAttribute?.('data-qa') || null,
    id: el.id || null,
    name: el.getAttribute?.('name') || null,
    placeholder: el.getAttribute?.('placeholder') || null,
    ariaLabel: el.getAttribute?.('aria-label') || null,
    text: (el.innerText || el.value || '').trim().slice(0, 40),
    fallbackSelector: fallbackSelector || 'body'
  };
}

function resolveElementFromMeta(meta) {
  if (!meta) return null;
  if (meta.testId) {
    const el = document.querySelector(`[data-testid="${CSS.escape(meta.testId)}"], [data-qa="${CSS.escape(meta.testId)}"]`);
    if (el) return el;
  }
  if (meta.id && !meta.id.includes(':') && !/\d{4,}/.test(meta.id)) {
    const el = document.getElementById(meta.id);
    if (el) return el;
  }
  if (meta.name) {
    const el = document.querySelector(`[name="${CSS.escape(meta.name)}"]`);
    if (el) return el;
  }
  if (meta.placeholder) {
    const el = document.querySelector(`[placeholder="${CSS.escape(meta.placeholder)}"]`);
    if (el) return el;
  }
  if (meta.ariaLabel) {
    const el = document.querySelector(`[aria-label="${CSS.escape(meta.ariaLabel)}"]`);
    if (el) return el;
  }
  if ((meta.tag === 'button' || meta.role === 'button') && meta.text) {
    const btns = Array.from(document.querySelectorAll('button, [role="button"]'));
    const match = btns.find((b) => (b.innerText || '').trim().slice(0, 40) === meta.text);
    if (match) return match;
  }
  if (meta.fallbackSelector && !meta.fallbackSelector.includes(' ("')) {
    try {
      return document.querySelector(meta.fallbackSelector);
    } catch (_) {}
  }
  return null;
}

function safeCloneState(obj, maxDepth = 4, currentDepth = 0, seen = new WeakSet()) {
  if (obj === null || typeof obj !== 'object') {
    if (typeof obj === 'function' || typeof obj === 'symbol') return undefined;
    if (typeof obj === 'string' && obj.length > 180) return obj.slice(0, 180) + '...[truncated]';
    if (Number.isNaN(obj)) return 'NaN';
    return obj;
  }
  if (obj instanceof HTMLElement || obj instanceof Window || obj instanceof Document) return '[DOM Node]';
  if (obj instanceof Date) return obj.toISOString();
  if (seen.has(obj)) return '[Circular]';
  if (currentDepth >= maxDepth) return Array.isArray(obj) ? `[Array(${obj.length})]` : '[Object]';
  seen.add(obj);
  if (Array.isArray(obj)) {
    const sliced = obj.slice(0, 15).map((item) => safeCloneState(item, maxDepth, currentDepth + 1, seen));
    if (obj.length > 15) sliced.push(`... +${obj.length - 15} items`);
    return sliced;
  }
  const result = {};
  for (const key of Object.keys(obj).slice(0, 30)) {
    if (key.startsWith('_') || key.startsWith('$')) continue;
    try {
      const val = safeCloneState(obj[key], maxDepth, currentDepth + 1, seen);
      if (val !== undefined) result[key] = val;
    } catch (_) {
      result[key] = '[Unreadable]';
    }
  }
  return result;
}

function captureAppSnapshot() {
  let storeData = null;
  try {
    const appEl = document.querySelector('#app, [data-v-app]') || Array.from(document.body.children).find((el) => el.__vue_app__);
    const pinia = appEl?.__vue_app__?.config?.globalProperties?.$pinia || window.__PINIA__;
    if (pinia?.state?.value) {
      storeData = { framework: 'Pinia (Vue)', stores: safeCloneState(pinia.state.value) };
    }
  } catch (_) {}

  if (!storeData) {
    try {
      for (const root of [document.getElementById('root'), document.getElementById('app'), document.body]) {
        if (!root) continue;
        const fKey = Object.keys(root).find((k) => k.startsWith('__reactContainer$') || k.startsWith('__reactFiber$'));
        if (!fKey) continue;
        let fiber = root[fKey], steps = 0;
        while (fiber && steps < 60) {
          const store = fiber.memoizedProps?.store || fiber.stateNode?.store;
          if (store && typeof store.getState === 'function') {
            storeData = { framework: 'Redux (React)', stores: safeCloneState(store.getState()) };
            break;
          }
          fiber = fiber.child || fiber.sibling;
          steps++;
        }
        if (storeData) break;
      }
    } catch (_) {}
  }

  const localStorageData = {};
  try {
    for (let i = 0; i < Math.min(window.localStorage.length, 25); i++) {
      const k = window.localStorage.key(i);
      const v = window.localStorage.getItem(k);
      if (v && v.length < 500) localStorageData[k] = v;
    }
  } catch (_) {}

  return { storeFramework: storeData?.framework || null, stores: storeData?.stores || null, localStorage: localStorageData };
}

function computeStateDiff(beforeSnap, afterSnap) {
  if (!beforeSnap?.stores || !afterSnap?.stores) return null;
  const diff = {};
  for (const k of new Set([...Object.keys(beforeSnap.stores), ...Object.keys(afterSnap.stores)])) {
    if (JSON.stringify(beforeSnap.stores[k]) !== JSON.stringify(afterSnap.stores[k])) {
      diff[k] = { before: beforeSnap.stores[k], after: afterSnap.stores[k] };
    }
  }
  return Object.keys(diff).length > 0 ? diff : null;
}

function isLegitimateModalOverlay(el) {
  if (!el) return false;
  return Boolean(
    el.closest('[role="dialog"], [aria-modal="true"], .modal, .dialog, .drawer, .popover, [data-radix-popper-content-wrapper]')
  );
}

function runGeometryAudit(recordBug, highlight = true) {
  let overflowCount = 0;
  let overlapCount = 0;

  const textContainers = Array.from(document.querySelectorAll('div, section, table, td, p, span, button')).slice(0, 250).filter(isVisible);
  for (const el of textContainers) {
    if (el.clientWidth > 20 && el.scrollWidth > el.clientWidth + 12) {
      const style = window.getComputedStyle(el);
      const parentStyle = el.parentElement ? window.getComputedStyle(el.parentElement) : null;
      const hasScrollableParent = parentStyle && ['auto', 'scroll', 'hidden'].includes(parentStyle.overflowX);
      const isSrOnly =
        (style.clip && style.clip !== 'auto') ||
        (style.clipPath && style.clipPath !== 'none') ||
        /sr-only|visually-hidden/i.test(String(el.className || ''));

      if (style.overflowX === 'visible' && !hasScrollableParent && !isSrOnly) {
        overflowCount++;
        if (highlight) el.style.outline = '2px solid #ef4444';
        if (overflowCount <= 5) {
          recordBug(
            'LAYOUT_OVERFLOW',
            `Element overflows container (${el.scrollWidth}px > ${el.clientWidth}px)`,
            el,
            null
          );
        }
      }
    }
  }

  // Hit-Tested Overlap Detector using document.elementsFromPoint
  const interactiveEls = Array.from(
    document.querySelectorAll('button, a, input, select, textarea, [role="button"]')
  ).filter((el) => {
    if (!isVisible(el) || el.id === 'ghost-qa-cursor') return false;
    const st = window.getComputedStyle(el);
    return st.pointerEvents !== 'none';
  });

  for (const el of interactiveEls) {
    const rect = el.getBoundingClientRect();
    if (rect.width < 6 || rect.height < 6) continue;
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    if (cx < 0 || cy < 0 || cx > window.innerWidth || cy > window.innerHeight) continue;

    const stack = document.elementsFromPoint(cx, cy);
    if (!stack || stack.length === 0) continue;

    const topEl = stack[0];
    if (topEl === el || el.contains(topEl) || topEl.contains(el)) continue;
    if (isLegitimateModalOverlay(topEl)) continue;

    const collidingInteractive = topEl.closest('button, a, input, select, textarea, [role="button"], span, div');
    if (collidingInteractive && collidingInteractive !== el && !el.contains(collidingInteractive)) {
      const cRect = collidingInteractive.getBoundingClientRect();
      // Ignore full-screen transparent wrappers
      if (cRect.width >= window.innerWidth * 0.9 && cRect.height >= window.innerHeight * 0.9) continue;

      overlapCount++;
      if (highlight) el.style.outline = '2px solid #f59e0b';
      if (overlapCount <= 4) {
        recordBug(
          'UI_ELEMENT_OVERLAP',
          `Interactive element overlapped at center by ${getSmartLocator(collidingInteractive)}`,
          el,
          collidingInteractive
        );
      }
    }
  }

  return { overflowCount, overlapCount };
}

function setNativeElementValue(el, value) {
  const nativeInputSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
  const nativeTextareaSetter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set;
  el.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));
  if (el.tagName === 'TEXTAREA' && nativeTextareaSetter) {
    nativeTextareaSetter.call(el, value);
  } else if (nativeInputSetter) {
    nativeInputSetter.call(el, value);
  } else {
    el.value = value;
  }
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
  el.dispatchEvent(new Event('blur', { bubbles: true }));
}

export async function runChaosSession(options = {}) {
  const {
    durationMs = 10000,
    stepDelayMs = 120,
    safeMode = true,
    networkChaos = false
  } = options;

  const STORAGE_KEY = '__ghost_qa_last_report';
  const capturedErrors = [];
  const actionLog = [];
  const structuredSteps = [];
  let inputsFuzzed = 0;
  let clicksPerformed = 0;
  let overflowCount = 0;
  let overlapCount = 0;

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const truncate = (str, max = 180) => {
    const s = String(str ?? '');
    return s.length > max ? `${s.slice(0, max)}... [truncated ${s.length} chars]` : s;
  };

  function recordBug(type, message, targetEl = null, partnerEl = null) {
    const cleanMsg = truncate(message, 280);
    const locator = targetEl ? getSmartLocator(targetEl) : '';
    const compCtx = targetEl ? inspectComponentContext(targetEl) : { componentChain: '', primaryComponent: '', sourceLocation: null };
    const cssSnapshot = targetEl && (type === 'LAYOUT_OVERFLOW' || type === 'UI_ELEMENT_OVERLAP')
      ? captureLayoutCssSnapshot(targetEl, partnerEl)
      : null;
    const dedupKey = `${type}:${cleanMsg}:${locator}`;

    if (!capturedErrors.some((e) => e.dedupKey === dedupKey)) {
      capturedErrors.push({
        dedupKey,
        type,
        message: cleanMsg,
        locator,
        component: compCtx.componentChain,
        primaryComponent: compCtx.primaryComponent,
        sourceLocation: compCtx.sourceLocation,
        cssSnapshot,
        timestamp: Date.now(),
        lastAction: actionLog[actionLog.length - 1] || 'Initial page state'
      });
    }
  }

  const initialSnapshot = captureAppSnapshot();

  function persistSnapshot() {
    try {
      const snapshot = {
        url: window.location.href,
        title: document.title,
        timestamp: Date.now(),
        inputsFuzzed,
        clicksPerformed,
        overflowCount,
        overlapCount,
        errors: capturedErrors.map(({ dedupKey, ...rest }) => rest),
        reproSteps: actionLog.slice(-15),
        structuredSteps,
        snapshot: initialSnapshot,
        finalStateDiff: computeStateDiff(initialSnapshot, captureAppSnapshot())
      };
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify(snapshot));
    } catch (_) {}
  }

  const origConsoleError = console.error;
  console.error = (...args) => {
    recordBug('CONSOLE_ERROR', args.map((a) => (a instanceof Error ? a.message : String(a))).join(' '));
    persistSnapshot();
    origConsoleError.apply(console, args);
  };

  const onWindowError = (event) => {
    recordBug('UNCAUGHT_EXCEPTION', event.message || 'Unknown runtime error');
    persistSnapshot();
  };
  const onUnhandledRejection = (event) => {
    const reason = event.reason instanceof Error ? event.reason.message : String(event.reason);
    recordBug('UNHANDLED_PROMISE', reason);
    persistSnapshot();
  };
  window.addEventListener('error', onWindowError);
  window.addEventListener('unhandledrejection', onUnhandledRejection);

  const origFetch = window.fetch;
  const origWinOpen = window.open;
  if (safeMode) {
    window.open = function (...openArgs) {
      actionLog.push(`[SafeMode] Blocked window.open(${openArgs[0] || ''})`);
      return null;
    };
  }
  window.fetch = async (...args) => {
    const reqUrl = typeof args[0] === 'string' ? args[0] : args[0]?.url || 'fetch';
    const t0 = performance.now();
    try {
      const res = await origFetch.apply(window, args);
      if (networkChaos && !reqUrl.startsWith('chrome-extension://')) {
        window.__ghostNetChaosIdx = (window.__ghostNetChaosIdx || 0) + 1;
        const mode = window.__ghostNetChaosIdx % 3;
        if (mode === 1) {
          return new Response('<html><body><h1>502 Bad Gateway</h1></body></html>', {
            status: 502,
            statusText: 'Bad Gateway',
            headers: { 'Content-Type': 'text/html' }
          });
        } else if (mode === 2) {
          try {
            const data = await res.clone().json();
            if (data && typeof data === 'object' && !Array.isArray(data)) {
              const keys = Object.keys(data);
              if (keys.length > 0) {
                data[keys[0]] = null;
                return new Response(JSON.stringify(data), {
                  status: res.status,
                  headers: { 'Content-Type': 'application/json' }
                });
              }
            }
          } catch (_) {}
        } else {
          await sleep(900);
          return res;
        }
      }
      const elapsed = Math.round(performance.now() - t0);
      if (res.status >= 500) {
        recordBug('HTTP_5XX_ERROR', `HTTP ${res.status} on ${reqUrl}`);
        persistSnapshot();
      } else if (elapsed > 5000) {
        recordBug('SLOW_API_RESPONSE', `Slow fetch (${elapsed}ms) on ${reqUrl}`);
        persistSnapshot();
      }
      return res;
    } catch (err) {
      recordBug('NETWORK_FAILURE', `${err.message} on ${reqUrl}`);
      persistSnapshot();
      throw err;
    }
  };

  const xhrMeta = new WeakMap();
  const origXhrOpen = XMLHttpRequest.prototype.open;
  const origXhrSend = XMLHttpRequest.prototype.send;

  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    xhrMeta.set(this, { method, url: String(url || '') });
    return origXhrOpen.call(this, method, url, ...rest);
  };

  XMLHttpRequest.prototype.send = function (...args) {
    const meta = xhrMeta.get(this) || { method: 'XHR', url: 'unknown' };
    const startTs = performance.now();
    this.addEventListener('loadend', () => {
      const elapsed = Math.round(performance.now() - startTs);
      if (this.status >= 500) {
        recordBug('XHR_5XX_ERROR', `XHR ${this.status} (${meta.method} ${meta.url})`);
        persistSnapshot();
      } else if (this.status === 0) {
        recordBug('XHR_NETWORK_ERROR', `XHR aborted/failed (${meta.method} ${meta.url})`);
        persistSnapshot();
      } else if (elapsed > 5000) {
        recordBug('SLOW_XHR_RESPONSE', `Slow XHR (${elapsed}ms) on ${meta.url}`);
        persistSnapshot();
      }
    });
    return origXhrSend.apply(this, args);
  };

  const DANGEROUS_ATTR = /(logout|sign[-_\s]?out|delete|remove|destroy|drop|жою|шығу|выйти|удалить)/i;
  function isElementDestructive(el) {
    if (!el) return false;
    const bag = [
      el.textContent,
      el.getAttribute('aria-label'),
      el.getAttribute('title'),
      el.getAttribute('data-action'),
      el.id,
      typeof el.className === 'string' ? el.className : ''
    ]
      .filter(Boolean)
      .join(' ');
    return DANGEROUS_ATTR.test(bag);
  }

  const captureClickGuard = (e) => {
    if (!safeMode) return;
    const anchor = e.target?.closest?.('a');
    if (anchor) {
      const href = anchor.getAttribute('href') || '';
      if (href && !href.startsWith('#') && !href.startsWith('javascript:')) {
        e.preventDefault();
        e.stopPropagation();
      }
    }
    const btn = e.target?.closest?.('button, [role="button"], input[type="submit"]');
    if (btn && isElementDestructive(btn)) {
      e.preventDefault();
      e.stopPropagation();
    }
  };
  const captureSubmitGuard = (e) => {
    if (safeMode) e.preventDefault();
  };

  document.addEventListener('click', captureClickGuard, true);
  document.addEventListener('submit', captureSubmitGuard, true);

  const ghostCursor = document.createElement('div');
  ghostCursor.id = 'ghost-qa-cursor';
  ghostCursor.textContent = '👻';
  ghostCursor.style.cssText = 'position:fixed;z-index:2147483647;font-size:22px;pointer-events:none;transition:all 0.11s ease-out;left:20px;top:20px;filter:drop-shadow(0 2px 6px rgba(0,0,0,0.5))';
  document.body.appendChild(ghostCursor);

  function moveCursorTo(el) {
    if (!el) return;
    const rect = el.getBoundingClientRect();
    ghostCursor.style.left = `${Math.max(8, Math.min(window.innerWidth - 32, rect.left + rect.width / 2))}px`;
    ghostCursor.style.top = `${Math.max(8, Math.min(window.innerHeight - 32, rect.top + rect.height / 2))}px`;
  }

  function getInputSemanticContext(inp) {
    const parts = [inp.name, inp.id, inp.placeholder, inp.getAttribute('aria-label'), inp.getAttribute('formcontrolname')];
    if (inp.id) {
      const explicitLabel = document.querySelector(`label[for="${CSS.escape(inp.id)}"]`);
      if (explicitLabel) parts.push(explicitLabel.textContent);
    }
    const wrapper = inp.closest('label, .form-group, .ant-form-item, .field, div');
    if (wrapper && wrapper.textContent.length < 120) parts.push(wrapper.textContent);
    return parts.filter(Boolean).join(' ').toLowerCase();
  }

  function pickContextualPayload(inp) {
    const ctx = getInputSemanticContext(inp);
    if (inp.type === 'number') {
      const nums = ['-1', '0', '9999999999999', '0.00001'];
      return nums[Math.floor(Math.random() * nums.length)];
    }
    if (/(iin|bin|иин|бин)/i.test(ctx)) {
      const kzIds = ['000000000000', '050140000605', '1234567890123'];
      return kzIds[Math.floor(Math.random() * kzIds.length)];
    }
    if (/(date|дата|birth|срок)/i.test(ctx) || inp.type === 'date') {
      const badDates = ['29.02.2025', '00.00.0000', '1899-01-01'];
      return badDates[Math.floor(Math.random() * badDates.length)];
    }
    if (/(phone|tel|телефон|мобил)/i.test(ctx) || inp.type === 'tel') {
      const badPhones = ['+7 (700) 000-00', '8700123', '+79999999999999'];
      return badPhones[Math.floor(Math.random() * badPhones.length)];
    }
    if (/(email|почт)/i.test(ctx) || inp.type === 'email') {
      return 'broken@@domain..kz';
    }

    const generalPayloads = [
      '🔥🚀💀👨‍👩‍👧‍👦_UNICODE_STRESS_TEST_999999999999999999999999999999999999999',
      `'; DROP TABLE users; -- <script>window.__xss=1</script>`,
      '   ',
      '0',
      '-999999999.99',
      'Қазақша_Әіңғүұқөһ_OVERFLOW_STRESS_TEST_WITHOUT_SPACES_1234567890'
    ];
    return generalPayloads[Math.floor(Math.random() * generalPayloads.length)];
  }

  const startTime = Date.now();

  try {
    const inputs = Array.from(document.querySelectorAll('input, textarea')).filter(
      (el) => isVisible(el) && !el.disabled && !el.readOnly && !['hidden', 'file', 'submit', 'button'].includes(el.type)
    );

    for (const inp of inputs) {
      if (Date.now() - startTime > durationMs) break;
      moveCursorTo(inp);
      const loc = getSmartLocator(inp);

      if (inp.type === 'checkbox' || inp.type === 'radio') {
        inp.click();
        actionLog.push(`Toggled ${loc}`);
        structuredSteps.push({ action: 'click', locatorMeta: extractLocatorMeta(inp, loc), timestamp: Date.now() });
        clicksPerformed++;
      } else {
        const val = pickContextualPayload(inp);
        setNativeElementValue(inp, val);
        actionLog.push(`Fuzzed ${loc} with "${truncate(val, 32)}"`);
        structuredSteps.push({ action: 'fill', value: String(val).slice(0, 120), locatorMeta: extractLocatorMeta(inp, loc), timestamp: Date.now() });
        inputsFuzzed++;
      }
      inp.style.outline = '1px dashed #a855f7';
      persistSnapshot();
      await sleep(stepDelayMs);
    }

    const preGeom = runGeometryAudit(recordBug, true);
    overflowCount = preGeom.overflowCount;
    overlapCount = preGeom.overlapCount;
    persistSnapshot();

    const clickables = Array.from(document.querySelectorAll('button, [role="button"], a')).filter((el) => {
      if (!isVisible(el) || el.disabled) return false;
      if (el.id === 'ghost-qa-cursor') return false;
      if (safeMode && isElementDestructive(el)) return false;
      if (el.tagName === 'A') {
        const href = el.getAttribute('href') || '';
        if (href && !href.startsWith('#') && !href.startsWith('javascript:')) return false;
      }
      return true;
    });

    const maxClicks = Math.min(clickables.length, 18);
    for (let i = 0; i < maxClicks; i++) {
      if (Date.now() - startTime > durationMs) break;
      const target = clickables[Math.floor(Math.random() * clickables.length)];
      moveCursorTo(target);
      const loc = getSmartLocator(target);

      if (target.tagName === 'SELECT' && target.options.length > 0) {
        const randIdx = Math.floor(Math.random() * target.options.length);
        target.selectedIndex = randIdx;
        target.dispatchEvent(new Event('change', { bubbles: true }));
        actionLog.push(`Selected option #${randIdx} in ${loc}`);
        structuredSteps.push({ action: 'select', value: target.options[randIdx]?.value || String(randIdx), locatorMeta: extractLocatorMeta(target, loc), timestamp: Date.now() });
      } else {
        target.click();
        actionLog.push(`Clicked ${loc}`);
        structuredSteps.push({ action: 'click', locatorMeta: extractLocatorMeta(target, loc), timestamp: Date.now() });
      }
      clicksPerformed++;
      persistSnapshot();
      await sleep(stepDelayMs);
    }

    const geom = runGeometryAudit(recordBug, true);
    overflowCount = geom.overflowCount;
    overlapCount = geom.overlapCount;
  } finally {
    console.error = origConsoleError;
    window.fetch = origFetch;
    if (safeMode) window.open = origWinOpen;
    XMLHttpRequest.prototype.open = origXhrOpen;
    XMLHttpRequest.prototype.send = origXhrSend;
    window.removeEventListener('error', onWindowError);
    window.removeEventListener('unhandledrejection', onUnhandledRejection);
    document.removeEventListener('click', captureClickGuard, true);
    document.removeEventListener('submit', captureSubmitGuard, true);
    ghostCursor.remove();
    persistSnapshot();
  }

  return {
    url: window.location.href,
    title: document.title,
    inputsFuzzed,
    clicksPerformed,
    overflowCount,
    overlapCount,
    errors: capturedErrors.map(({ dedupKey, ...rest }) => rest),
    reproSteps: actionLog.slice(-15),
    structuredSteps,
    snapshot: initialSnapshot,
    finalStateDiff: computeStateDiff(initialSnapshot, captureAppSnapshot())
  };
}

/**
 * Fast Deterministic Replayer for Delta Debugging (ddmin) and Verify Fix loop
 */
export async function replayStepsSession(options = {}) {
  const {
    steps = [],
    initialLocalStorage = null,
    stepDelayMs = 55
  } = options;

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const capturedErrors = [];

  if (initialLocalStorage && typeof initialLocalStorage === 'object') {
    try {
      window.localStorage.clear();
      Object.entries(initialLocalStorage).forEach(([k, v]) => {
        window.localStorage.setItem(k, String(v));
      });
    } catch (_) {}
  }

  function recordBug(type, message, targetEl = null, partnerEl = null) {
    const cleanMsg = String(message ?? '').slice(0, 280);
    const locator = targetEl ? getSmartLocator(targetEl) : '';
    const compCtx = targetEl ? inspectComponentContext(targetEl) : { componentChain: '', primaryComponent: '', sourceLocation: null };
    const cssSnapshot = targetEl && (type === 'LAYOUT_OVERFLOW' || type === 'UI_ELEMENT_OVERLAP')
      ? captureLayoutCssSnapshot(targetEl, partnerEl)
      : null;
    const dedupKey = `${type}:${cleanMsg}:${locator}`;

    if (!capturedErrors.some((e) => e.dedupKey === dedupKey)) {
      capturedErrors.push({
        dedupKey,
        type,
        message: cleanMsg,
        locator,
        component: compCtx.componentChain,
        primaryComponent: compCtx.primaryComponent,
        sourceLocation: compCtx.sourceLocation,
        cssSnapshot
      });
    }
  }

  const origConsoleError = console.error;
  console.error = (...args) => {
    recordBug('CONSOLE_ERROR', args.map((a) => (a instanceof Error ? a.message : String(a))).join(' '));
    origConsoleError.apply(console, args);
  };
  const onWindowError = (e) => recordBug('UNCAUGHT_EXCEPTION', e.message || 'Unknown runtime error');
  const onUnhandledRejection = (e) => recordBug('UNHANDLED_PROMISE', e.reason instanceof Error ? e.reason.message : String(e.reason));

  window.addEventListener('error', onWindowError);
  window.addEventListener('unhandledrejection', onUnhandledRejection);

  try {
    for (const step of steps) {
      const el = resolveElementFromMeta(step.locatorMeta);
      if (el) {
        if (step.action === 'fill') {
          setNativeElementValue(el, step.value ?? '');
        } else if (step.action === 'select') {
          el.value = step.value ?? '';
          el.dispatchEvent(new Event('change', { bubbles: true }));
        } else if (step.action === 'click') {
          el.click();
        }
      }
      await sleep(stepDelayMs);
    }

    await sleep(100);
    runGeometryAudit(recordBug, false);
  } finally {
    console.error = origConsoleError;
    window.removeEventListener('error', onWindowError);
    window.removeEventListener('unhandledrejection', onUnhandledRejection);
  }

  return {
    errors: capturedErrors.map(({ dedupKey, ...rest }) => rest)
  };
}
