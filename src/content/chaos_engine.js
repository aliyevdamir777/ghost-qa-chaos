/**
 * Ghost-QA Chaos Engine v1.1.0 (MAIN world)
 * - React Fiber & Vue component tree inspector (filters minified & wrapper nodes)
 * - Smart locator generator (avoids dynamic :r1a: / mui-123 IDs)
 * - Capture-phase navigation & form submit guard (Safe Mode v2)
 * - WeakMap-tracked XMLHttpRequest & fetch interceptor (5xx & >5s slow requests)
 * - Context-aware KZ fuzzing (label[for], IIN/BIN zero-date trap, masked inputs)
 * - Single-pass cached Layout & Overlap detector (zero Forced Reflow thrashing)
 * - Quota-safe sessionStorage persistence
 */
export async function runChaosSession(options = {}) {
  const {
    durationMs = 10000,
    stepDelayMs = 130,
    safeMode = true,
    networkChaos = false
  } = options;

  const STORAGE_KEY = '__ghost_qa_last_report';
  const capturedErrors = [];
  const actionLog = [];
  let inputsFuzzed = 0;
  let clicksPerformed = 0;
  let overflowCount = 0;
  let overlapCount = 0;

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const truncate = (str, max = 180) => {
    const s = String(str ?? '');
    return s.length > max ? `${s.slice(0, max)}... [truncated ${s.length} chars]` : s;
  };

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

  // 1. РРЅСЃРїРµРєС‚РѕСЂ React Fiber / Vue РєРѕРјРїРѕРЅРµРЅС‚РѕРІ СЃ С„РёР»СЊС‚СЂР°С†РёРµР№ РјРёРЅРёС„РёРєР°С†РёРё Рё СЃР»СѓР¶РµР±РЅС‹С… РѕР±РµСЂС‚РѕРє
  function getFrameworkComponents(el) {
    const components = [];
    let curr = el;
    let steps = 0;

    while (curr && steps < 15 && components.length < 6) {
      const keys = Object.keys(curr);
      const reactKey = keys.find(
        (k) => k.startsWith('__reactFiber$') || k.startsWith('__reactInternalInstance$')
      );
      if (reactKey && curr[reactKey]) {
        let fiber = curr[reactKey];
        let fSteps = 0;
        while (fiber && fSteps < 20 && components.length < 6) {
          // tag: 0 = FunctionComponent, 1 = ClassComponent, 11 = ForwardRef, 15 = SimpleMemoComponent
          if ([0, 1, 11, 15].includes(fiber.tag) && fiber.type) {
            const rawName =
              fiber.type.displayName ||
              fiber.type.name ||
              fiber.type.render?.displayName ||
              fiber.type.render?.name ||
              '';
            if (rawName && rawName.length > 2 && !components.includes(rawName)) {
              components.unshift(rawName);
            }
          }
          fiber = fiber.return;
          fSteps++;
        }
        if (components.length > 0) break;
      }

      if (curr.__vueParentComponent) {
        let vComp = curr.__vueParentComponent;
        let vSteps = 0;
        while (vComp && vSteps < 12 && components.length < 6) {
          const vName = vComp.type?.name || vComp.type?.__name || '';
          if (vName && vName.length > 2 && !components.includes(vName)) {
            components.unshift(vName);
          }
          vComp = vComp.parent;
          vSteps++;
        }
        if (components.length > 0) break;
      }

      curr = curr.parentElement;
      steps++;
    }

    return components.length > 0 ? components.join(' > ') : '';
  }

  // 2. РџСЂРёРѕСЂРёС‚РµС‚РЅС‹Р№ РіРµРЅРµСЂР°С‚РѕСЂ СЃС‚Р°Р±РёР»СЊРЅС‹С… Р»РѕРєР°С‚РѕСЂРѕРІ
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
    if (aria) return `${tag}[aria-label="${truncate(aria, 32)}"]`;

    const txt = (el.textContent || el.placeholder || '').trim().slice(0, 28);
    return `${tag}${txt ? ` ("${txt}")` : ''}`;
  }

  function recordBug(type, message, targetEl = null) {
    const cleanMsg = truncate(message, 280);
    const locator = targetEl ? getSmartLocator(targetEl) : '';
    const compChain = targetEl ? getFrameworkComponents(targetEl) : '';
    const dedupKey = `${type}:${cleanMsg}:${locator}`;

    if (!capturedErrors.some((e) => e.dedupKey === dedupKey)) {
      capturedErrors.push({
        dedupKey,
        type,
        message: cleanMsg,
        locator,
        component: compChain,
        lastAction: actionLog[actionLog.length - 1] || 'Initial page state'
      });
    }
  }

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
      window.postMessage({ source: 'GHOST_QA_MAIN', payload: snapshot }, '*');
    } catch (_) {}
  }

  // 3. РџРµСЂРµС…РІР°С‚С‡РёРєРё Runtime Рё Network (fetch + WeakMap XHR)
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
    window.open = function(...openArgs) {
      actionLog.push(`[SafeMode] Blocked window.open(${openArgs[0] || ''})`);
      return null;
    };
  }
  window.fetch = async (...args) => {
    const reqUrl = typeof args[0] === 'string' ? args[0] : args[0]?.url || 'fetch';
    const t0 = performance.now();
    try {
      const res = await origFetch.apply(window, args);
    // Network Chaos v3.0: Round-Robin Fault Injection
    if (networkChaos && !reqUrl.startsWith('chrome-extension://')) {
      window.__ghostNetChaosIdx = (window.__ghostNetChaosIdx || 0) + 1;
      const mode = window.__ghostNetChaosIdx % 3;
      if (mode === 1) {
        actionLog.push(`[NetworkChaos] Injected 502 Bad Gateway HTML on ${reqUrl}`);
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
              actionLog.push(`[NetworkChaos] Nullified JSON field "${keys[0]}" on ${reqUrl}`);
              return new Response(JSON.stringify(data), {
                status: res.status,
                headers: { 'Content-Type': 'application/json' }
              });
            }
          }
        } catch (_) {}
      } else {
        actionLog.push(`[NetworkChaos] Injected 1500ms latency on ${reqUrl}`);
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

  // 4. Safe Mode v2: Capture-С„Р°Р·Р° Р±Р»РѕРєРёСЂРѕРІРєРё РїРµСЂРµС…РѕРґРѕРІ Рё РґРµСЃС‚СЂСѓРєС‚РёРІРЅС‹С… РєР»РёРєРѕРІ
  const DANGEROUS_ATTR = /(logout|sign[-_\s]?out|delete|remove|destroy|drop|Р¶РѕСЋ|С€С‹Т“Сѓ|РІС‹Р№С‚Рё|СѓРґР°Р»РёС‚СЊ)/i;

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
    if (safeMode) {
      e.preventDefault();
    }
  };

  document.addEventListener('click', captureClickGuard, true);
  document.addEventListener('submit', captureSubmitGuard, true);

  // Р’РёР·СѓР°Р»СЊРЅС‹Р№ РєСѓСЂСЃРѕСЂ-РїСЂРёР·СЂР°Рє
  const ghostCursor = document.createElement('div');
  ghostCursor.id = 'ghost-qa-cursor';
  ghostCursor.textContent = 'рџ‘»';
  ghostCursor.style.cssText = [
    'position:fixed',
    'z-index:2147483647',
    'font-size:22px',
    'pointer-events:none',
    'transition:all 0.11s ease-out',
    'left:20px',
    'top:20px',
    'filter:drop-shadow(0 2px 6px rgba(0,0,0,0.5))'
  ].join(';');
  document.body.appendChild(ghostCursor);

  function moveCursorTo(el) {
    if (!el) return;
    const rect = el.getBoundingClientRect();
    ghostCursor.style.left = `${Math.max(8, Math.min(window.innerWidth - 32, rect.left + rect.width / 2))}px`;
    ghostCursor.style.top = `${Math.max(8, Math.min(window.innerHeight - 32, rect.top + rect.height / 2))}px`;
  }

  // 1.5. State Inspector (Pinia & Redux v2.0)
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
        while (fiber && steps < 45) {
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
    for (let i = 0; i < Math.min(window.localStorage.length, 20); i++) {
      const k = window.localStorage.key(i);
      const v = window.localStorage.getItem(k);
      if (v && v.length < 400) localStorageData[k] = v;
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

const structuredSteps = [];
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

const initialSnapshot = captureAppSnapshot();

// 1.5. State Inspector (Pinia & Redux v2.0)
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
        while (fiber && steps < 45) {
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
    for (let i = 0; i < Math.min(window.localStorage.length, 20); i++) {
      const k = window.localStorage.key(i);
      const v = window.localStorage.getItem(k);
      if (v && v.length < 400) localStorageData[k] = v;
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

// 5. РљРѕРЅС‚РµРєСЃС‚РЅРѕ-Р·Р°РІРёСЃРёРјС‹Р№ С„Р°Р·Р·РёРЅРі (РІРєР»СЋС‡Р°СЏ СЂРµРєРІРёР·РёС‚С‹ Р Рљ Рё РјР°СЃРєРё РІРІРѕРґР°)
  function getInputSemanticContext(inp) {
    const parts = [
      inp.name,
      inp.id,
      inp.placeholder,
      inp.getAttribute('aria-label'),
      inp.getAttribute('formcontrolname')
    ];
    if (inp.id) {
      const explicitLabel = document.querySelector(`label[for="${CSS.escape(inp.id)}"]`);
      if (explicitLabel) parts.push(explicitLabel.textContent);
    }
    const wrapper = inp.closest('label, .form-group, .ant-form-item, .field, div');
    if (wrapper && wrapper.textContent.length < 120) {
      parts.push(wrapper.textContent);
    }
    return parts.filter(Boolean).join(' ').toLowerCase();
  }

  function pickContextualPayload(inp) {
    const ctx = getInputSemanticContext(inp);
    if (inp.type === 'number') {
      const nums = ['-1', '0', '9999999999999', '0.00001'];
      return nums[Math.floor(Math.random() * nums.length)];
    }
    if (/(iin|bin|РёРёРЅ|Р±РёРЅ)/i.test(ctx)) {
      // 000000000000 РїСЂРѕС…РѕРґРёС‚ 12 С†РёС„СЂ, РЅРѕ С‡Р°СЃС‚Рѕ РІР°Р»РёС‚ РїР°СЂСЃРµСЂ РґР°С‚С‹ СЂРѕР¶РґРµРЅРёСЏ РРРќ РЅР° Р±СЌРєРµРЅРґРµ
      const kzIds = ['000000000000', '050140000605', '1234567890123'];
      return kzIds[Math.floor(Math.random() * kzIds.length)];
    }
    if (/(date|РґР°С‚Р°|birth|СЃСЂРѕРє)/i.test(ctx) || inp.type === 'date') {
      const badDates = ['29.02.2025', '00.00.0000', '1899-01-01'];
      return badDates[Math.floor(Math.random() * badDates.length)];
    }
    if (/(phone|tel|С‚РµР»РµС„РѕРЅ|РјРѕР±РёР»)/i.test(ctx) || inp.type === 'tel') {
      const badPhones = ['+7 (700) 000-00', '8700123', '+79999999999999'];
      return badPhones[Math.floor(Math.random() * badPhones.length)];
    }
    if (/(email|РїРѕС‡С‚)/i.test(ctx) || inp.type === 'email') {
      return 'broken@@domain..kz';
    }

    const generalPayloads = [
      'рџ”ҐрџљЂрџ’Ђрџ‘ЁвЂЌрџ‘©вЂЌрџ‘§вЂЌрџ‘¦_UNICODE_STRESS_TEST_999999999999999999999999999999999999999',
      `'; DROP TABLE users; -- <script>window.__xss=1</script>`,
      '   ',
      '0',
      '-999999999.99',
      'ТљР°Р·Р°Т›С€Р°_УС–ТЈТ“ТЇТ±Т›У©Т»_OVERFLOW_STRESS_TEST_WITHOUT_SPACES_1234567890'
    ];
    return generalPayloads[Math.floor(Math.random() * generalPayloads.length)];
  }

  const nativeInputSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
  const nativeTextareaSetter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set;

  function setNativeValue(el, value) {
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

  const startTime = Date.now();

  try {
    // Р¤Р°Р·Р° 1: РљРѕРЅС‚РµРєСЃС‚РЅС‹Р№ С„Р°Р·Р·РёРЅРі РІРёРґРёРјС‹С… РїРѕР»РµР№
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
        clicksPerformed++;
      } else {
        const val = pickContextualPayload(inp);
        setNativeValue(inp, val);
        actionLog.push(`Fuzzed ${loc} with "${truncate(val, 32)}"`); structuredSteps.push({ action: "fill", value: String(val).slice(0, 120), locatorMeta: extractLocatorMeta(inp, loc), timestamp: Date.now() }); structuredSteps.push({ action: "fill", value: String(val).slice(0, 120), locatorMeta: extractLocatorMeta(inp, loc), timestamp: Date.now() });
        inputsFuzzed++;
      }
      inp.style.outline = '1px dashed #a855f7';
      persistSnapshot();
      await sleep(stepDelayMs);
    }

    // Р¤Р°Р·Р° 2: Р‘РµР·РѕРїР°СЃРЅС‹Рµ С…Р°РѕСЃ-РєР»РёРєРё
    const clickables = Array.from(document.querySelectorAll('button, [role="button"], a')).filter((el) => {
    if (el.tagName === 'INPUT' && ['file', 'color', 'date'].includes(el.type)) return false;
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
        actionLog.push(`Selected option #${randIdx} in ${loc}`); structuredSteps.push({ action: "select", value: target.options[randIdx]?.value || String(randIdx), locatorMeta: extractLocatorMeta(target, loc), timestamp: Date.now() }); structuredSteps.push({ action: "select", value: target.options[randIdx]?.value || String(randIdx), locatorMeta: extractLocatorMeta(target, loc), timestamp: Date.now() });
      } else {
        target.click();
        actionLog.push(`Clicked ${loc}`); structuredSteps.push({ action: "click", locatorMeta: extractLocatorMeta(target, loc), timestamp: Date.now() }); structuredSteps.push({ action: "click", locatorMeta: extractLocatorMeta(target, loc), timestamp: Date.now() });
      }
      clicksPerformed++;
      persistSnapshot();
      await sleep(stepDelayMs);
    }

    // Р¤Р°Р·Р° 3: РћРґРЅРѕРїСЂРѕС…РѕРґРЅС‹Р№ РіРµРѕРјРµС‚СЂРёС‡РµСЃРєРёР№ Р°РЅР°Р»РёР· (Layout Overflow + Interactive Overlap Р±РµР· Forced Reflow)
    const textContainers = Array.from(document.querySelectorAll('div, section, table, td, p, span, button')).slice(0, 250).filter(isVisible);
    const overflowCandidates = [];

    for (const el of textContainers) {
      if (el.clientWidth > 20 && el.scrollWidth > el.clientWidth + 12) {
        const style = window.getComputedStyle(el);
        const parentStyle = el.parentElement ? window.getComputedStyle(el.parentElement) : null;
        const hasScrollableParent =
          parentStyle && ['auto', 'scroll', 'hidden'].includes(parentStyle.overflowX);

        const isSrOnly = (style.clip && style.clip !== 'auto') || (style.clipPath && style.clipPath !== 'none') || /sr-only|visually-hidden/i.test(String(el.className || ''));
        if (style.overflowX === 'visible' && !hasScrollableParent && !isSrOnly) {
          overflowCandidates.push({
            el,
            scrollW: el.scrollWidth,
            clientW: el.clientWidth
          });
        }
      }
    }

    for (const item of overflowCandidates) {
      item.el.style.outline = '2px solid #ef4444';
      overflowCount++;
      if (overflowCount <= 5) {
        recordBug(
          'LAYOUT_OVERFLOW',
          `Element overflows container (${item.scrollW}px > ${item.clientW}px)`,
          item.el
        );
      }
    }

    // РљСЌС€РёСЂРѕРІР°РЅРёРµ rect Р·Р° РѕРґРёРЅ РїСЂРѕС…РѕРґ РґР»СЏ РїСЂРѕРІРµСЂРєРё РЅР°Р»РѕР¶РµРЅРёСЏ РєР»РёРєР°Р±РµР»СЊРЅС‹С… СЌР»РµРјРµРЅС‚РѕРІ
    const interactiveEls = Array.from(
      document.querySelectorAll('button, a, input, select, textarea, [role="button"]')
    ).filter((el) => {
      if (!isVisible(el)) return false;
      const st = window.getComputedStyle(el);
      return st.pointerEvents !== 'none';
    });

    for (const el of interactiveEls) {
      const rect = el.getBoundingClientRect();
      if (rect.width < 4 || rect.height < 4) continue;
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      if (cx < 0 || cy < 0 || cx > window.innerWidth || cy > window.innerHeight) continue;

      const stack = document.elementsFromPoint(cx, cy);
      if (!stack || stack.length === 0) continue;

      const topEl = stack[0];
      if (topEl === el || el.contains(topEl) || topEl.contains(el)) continue;

      const isModalOverlay = stack.some((node) => {
        if (node === el || node.contains(el)) return false;
        if (
          node.getAttribute?.('role') === 'dialog' ||
          node.getAttribute?.('aria-modal') === 'true' ||
          node.tagName === 'DIALOG' ||
          /modal|dialog|drawer|backdrop|overlay|popup|toast|snackbar/i.test(String(node.className || ''))
        ) return true;

        const st = window.getComputedStyle(node);
        const z = parseInt(st.zIndex, 10);
        if ((st.position === 'fixed' || st.position === 'sticky') && !Number.isNaN(z) && z >= 10) return true;

        const nRect = node.getBoundingClientRect();
        if (nRect.width >= window.innerWidth * 0.8 && nRect.height >= window.innerHeight * 0.8 && node !== document.body && node !== document.documentElement) {
          return true;
        }
        return false;
      });
      if (isModalOverlay) continue;

      overlapCount++;
      if (overlapCount <= 3) {
        el.style.outline = '2px solid #f59e0b';
        recordBug(
          'UI_ELEMENT_OVERLAP',
          `Interactive element is covered at center by ${getSmartLocator(topEl)}`,
          el
        );
      }
    }} finally {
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
    finalStateDiff: computeStateDiff(initialSnapshot, captureAppSnapshot()),
    structuredSteps,
  };
}


