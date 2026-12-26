import { buildBugSignature } from '../core/delta_debugger.js';
import { downloadPlaywrightSpec, generateAiFixPrompt } from '../core/self_heal_exporter.js';
import { runChaosSession } from '../content/chaos_engine.js';

let lastReport = null;
let activeTabId = null;
let selectedBugIndex = 0;
let minimalSteps = null;
let targetSignature = '';
let ddminMeta = null;
let restored = false;
let uiBusy = false;
let ddminPoll = null;
const pipeline = ['idle', 'idle', 'idle'];

const durationSelect = document.getElementById('duration-select');
const safeModeCheckbox = document.getElementById('safe-mode');
const runBtn = document.getElementById('run-btn');
const runStatus = document.getElementById('run-status');
const recoveredBadge = document.getElementById('recovered-badge');
const statInputs = document.getElementById('stat-inputs');
const statClicks = document.getElementById('stat-clicks');
const statBugs = document.getElementById('stat-bugs');
const statOverflow = document.getElementById('stat-overflow');
const statOverlap = document.getElementById('stat-overlap');
const statSteps = document.getElementById('stat-steps');
const storeLine = document.getElementById('store-line');
const pathLine = document.getElementById('path-line');
const sourceLine = document.getElementById('source-line');
const bugsContainer = document.getElementById('bugs-container');
const verifyStatus = document.getElementById('verify-status');
const minimizeBtn = document.getElementById('minimize-btn');
const copyPromptBtn = document.getElementById('copy-prompt-btn');
const exportSpecBtn = document.getElementById('export-spec-btn');
const verifyBtn = document.getElementById('verify-btn');
const actionStatus = document.getElementById('action-status');
const stepEls = Array.from(document.querySelectorAll('#pipeline .step'));
stepEls.forEach((el, idx) => {
  el.style.cursor = 'pointer';
  el.addEventListener('click', () => {
    if (uiBusy) return;
    if (idx === 0 && !runBtn.disabled) runBtn.click();
    if (idx === 1 && !minimizeBtn.disabled) {
      minimizeBtn.scrollIntoView({ behavior: 'smooth', block: 'center' });
      minimizeBtn.click();
    }
    if (idx === 2 && !verifyBtn.disabled) {
      verifyBtn.scrollIntoView({ behavior: 'smooth', block: 'center' });
      verifyBtn.click();
    }
  });
});

function escHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]
  ));
}

function pageHost(url) {
  try {
    return new URL(url).hostname || url;
  } catch (_) {
    return url || 'page';
  }
}

function selectedBug() {
  return lastReport?.errors?.[selectedBugIndex] || lastReport?.errors?.[0] || null;
}

function activeSteps() {
  if (Array.isArray(minimalSteps) && minimalSteps.length > 0) return minimalSteps;
  return lastReport?.structuredSteps || [];
}

function sendToBackground(message) {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage(message, (response) => {
      const err = chrome.runtime.lastError;
      if (err) {
        reject(new Error(err.message));
        return;
      }
      resolve(response);
    });
  });
}

async function resolveTabId() {
  if (activeTabId != null) {
    try {
      const tab = await chrome.tabs.get(activeTabId);
      if (tab?.id) return tab.id;
    } catch (_) {}
  }
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) throw new Error('No active tab found.');
  activeTabId = tab.id;
  return tab.id;
}

function renderPipeline() {
  stepEls.forEach((el, index) => {
    el.classList.remove('active', 'done', 'fail');
    const state = pipeline[index];
    if (state && state !== 'idle') el.classList.add(state);
  });
}

function renderTelemetry() {
  const bugCount = lastReport?.errors?.length ?? 0;
  const steps = activeSteps();
  statInputs.textContent = lastReport?.inputsFuzzed ?? 0;
  statClicks.textContent = lastReport?.clicksPerformed ?? 0;
  statBugs.textContent = bugCount;
  statBugs.style.color = bugCount > 0 ? '#f87171' : '#34d399';
  statOverflow.textContent = lastReport?.overflowCount ?? 0;
  statOverlap.textContent = lastReport?.overlapCount ?? 0;
  statSteps.textContent = steps.length;
  recoveredBadge.style.display = restored ? 'inline' : 'none';

  if (!lastReport) {
    storeLine.textContent = '';
    pathLine.textContent = '';
    sourceLine.textContent = '';
    return;
  }

  const framework = lastReport.snapshot?.storeFramework;
  storeLine.textContent = framework
    ? `State: ${framework}${lastReport.finalStateDiff ? ' · mutations captured' : ''}`
    : 'State: DOM / localStorage';

  if (ddminMeta?.status === 'running') {
    pathLine.textContent = `ddmin: trial ${ddminMeta.trials ?? 0} · ${ddminMeta.currentCount ?? '…'} / ${ddminMeta.rawCount ?? '…'} steps`;
  } else if (ddminMeta?.status === 'done') {
    pathLine.textContent = `Path: ${ddminMeta.rawCount} → ${ddminMeta.currentCount} steps (${ddminMeta.reductionPct ?? 0}% smaller, ${ddminMeta.trials ?? 0} trials)`;
  } else {
    pathLine.textContent = `Path: ${(lastReport.structuredSteps || []).length} raw steps · not minimized`;
  }

  const bug = selectedBug();
  if (bug?.sourceLocation?.fileName) {
    const line = bug.sourceLocation.lineNumber ? `:${bug.sourceLocation.lineNumber}` : '';
    sourceLine.textContent = `Source: ${bug.sourceLocation.fileName}${line}`;
  } else if (bug?.primaryComponent || bug?.component) {
    sourceLine.textContent = `Component: ${bug.primaryComponent || bug.component}`;
  } else {
    sourceLine.textContent = '';
  }
}

function renderBugs() {
  if (!lastReport) {
    bugsContainer.innerHTML = '<div class="hint">Run Attack &amp; Detect on an http(s) page to capture a session.</div>';
    return;
  }
  if (!lastReport.errors || lastReport.errors.length === 0) {
    bugsContainer.innerHTML = '<div class="ok-banner">No runtime crashes, HTTP 5xx, or layout defects detected.</div>';
    return;
  }
  bugsContainer.innerHTML = lastReport.errors.map((bug, index) => {
    const selected = index === selectedBugIndex ? ' selected' : '';
    const source = bug.sourceLocation?.fileName
      ? `${bug.sourceLocation.fileName}${bug.sourceLocation.lineNumber ? ':' + bug.sourceLocation.lineNumber : ''}`
      : '';
    return `
      <div class="bug-card${selected}" data-bug-index="${index}">
        <div class="bug-type">#${index + 1} [${escHtml(bug.type)}]</div>
        <div class="bug-msg">${escHtml(bug.message)}</div>
        ${bug.component ? `<div class="bug-meta">Component: &lt;${escHtml(bug.component)}&gt;</div>` : ''}
        ${source ? `<div class="bug-meta">Source: ${escHtml(source)}</div>` : ''}
        ${bug.locator ? `<div class="bug-meta">Locator: ${escHtml(bug.locator)}</div>` : ''}
        <div class="bug-repro">Trigger: ${escHtml(bug.lastAction || 'Initial page state')}</div>
      </div>
    `;
  }).join('');
}

function syncButtons() {
  const hasReport = Boolean(lastReport);
  const hasBugs = (lastReport?.errors?.length || 0) > 0;
  const hasSteps = activeSteps().length > 0;
  runBtn.disabled = uiBusy;
  minimizeBtn.disabled = uiBusy || !hasBugs;
  copyPromptBtn.disabled = uiBusy || !hasReport;
  exportSpecBtn.disabled = uiBusy || !hasReport;
  verifyBtn.disabled = uiBusy || !hasReport || !hasSteps;
}

function render() {
  renderPipeline();
  renderTelemetry();
  renderBugs();
  syncButtons();
}

function markSelfHealStarted() {
  if (pipeline[2] === 'idle') {
    pipeline[2] = 'active';
    renderPipeline();
  }
}

function currentSignature() {
  if (targetSignature) return targetSignature;
  const bug = selectedBug();
  return bug ? buildBugSignature(bug) : '';
}

function startDdminPoll() {
  stopDdminPoll();
  ddminPoll = setInterval(async () => {
    try {
      const data = await chrome.storage.session.get('ddminState');
      if (!data?.ddminState) return;
      ddminMeta = data.ddminState;
      renderTelemetry();
    } catch (_) {}
  }, 450);
}

function stopDdminPoll() {
  if (ddminPoll) clearInterval(ddminPoll);
  ddminPoll = null;
}

async function runChaosSessionInTab(tabId, options) {
  if (typeof runChaosSession !== 'function') {
    throw new Error('runChaosSession export is missing.');
  }
  await chrome.scripting.executeScript({
    target: { tabId },
    world: 'MAIN',
    files: ['inject.js']
  });

  const maxWaitMs = Number(options?.durationMs || 10000) + 2000;
  let onNavComplete = null;
  let timerId = null;

  try {
    const scriptPromise = chrome.scripting.executeScript({
      target: { tabId },
      world: 'MAIN',
      func: (sessionOptions) => globalThis.__GHOST_QA__.runChaosSession(sessionOptions),
      args: [options]
    });

    const navOrTimeoutPromise = new Promise((resolve) => {
      timerId = setTimeout(() => resolve(null), maxWaitMs);
      onNavComplete = (updatedTabId, changeInfo) => {
        if (updatedTabId === tabId && changeInfo.status === 'complete') {
          setTimeout(() => resolve(null), 300);
        }
      };
      chrome.tabs.onUpdated.addListener(onNavComplete);
    });

    const execRes = await Promise.race([scriptPromise, navOrTimeoutPromise]);
    return execRes && execRes[0] ? execRes[0].result : null;
  } finally {
    if (timerId) clearTimeout(timerId);
    if (onNavComplete) chrome.tabs.onUpdated.removeListener(onNavComplete);
  }
}

bugsContainer.addEventListener('click', (event) => {
  const card = event.target.closest('[data-bug-index]');
  if (!card || !lastReport || uiBusy) return;
  const index = Number(card.dataset.bugIndex);
  if (!Number.isInteger(index) || index === selectedBugIndex) return;
  selectedBugIndex = index;
  minimalSteps = null;
  targetSignature = '';
  ddminMeta = null;
  pipeline[1] = 'idle';
  pipeline[2] = 'idle';
  verifyStatus.textContent = '';
  actionStatus.textContent = `Selected defect #${index + 1}. Minimize this path before verify.`;
  render();
});

runBtn.addEventListener('click', async () => {
  uiBusy = true;
  pipeline[0] = 'active';
  pipeline[1] = 'idle';
  pipeline[2] = 'idle';
  minimalSteps = null;
  targetSignature = '';
  ddminMeta = null;
  restored = false;
  verifyStatus.textContent = '';
  verifyStatus.className = 'status';
  actionStatus.textContent = '';
  actionStatus.className = 'status';
  syncButtons();
  renderPipeline();
  runStatus.textContent = 'Running MAIN-world fuzzing, network hooks, and layout checks...';

  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id) throw new Error('No active tab found.');
    if (!tab.url || /^(chrome|edge|about|devtools|chrome-extension):/i.test(tab.url)) {
      throw new Error('Open a regular http(s) page, then run Attack & Detect.');
    }
    activeTabId = tab.id;
    const result = await runChaosSessionInTab(tab.id, {
      durationMs: Number(durationSelect.value || 10000),
      stepDelayMs: 130,
      safeMode: safeModeCheckbox.checked
    });
    if (!result) {
      await tryRestoreFromActiveTab();
      if (lastReport) {
        selectedBugIndex = 0;
        pipeline[0] = 'done';
        runStatus.textContent = `Recovered after navigation on ${pageHost(lastReport.url)}.`;
        return;
      }
      pipeline[0] = 'fail';
      runStatus.textContent = 'The page navigated before the session finished.';
      return;
    }
    if (false) {
      pipeline[0] = 'fail';
      runStatus.textContent = 'The page navigated before the session finished.';
      return;
    }
    lastReport = result;
    selectedBugIndex = 0;
    pipeline[0] = 'done';
    runStatus.textContent = `Completed on ${pageHost(result.url)}.`;
  } catch (err) {
    pipeline[0] = 'fail';
    runStatus.textContent = `Error: ${err.message}`;
  } finally {
    uiBusy = false;
    render();
  }
});

minimizeBtn.addEventListener('click', async () => {
  if (!lastReport?.errors?.length) {
    actionStatus.textContent = 'No defect to minimize.';
    return;
  }
  uiBusy = true;
  pipeline[1] = 'active';
  syncButtons();
  renderPipeline();
  actionStatus.className = 'status';
  actionStatus.textContent = 'Delta debugging the reproduction path...';
  startDdminPoll();

  try {
    const tabId = await resolveTabId();
    const response = await sendToBackground({
      type: 'RUN_DDMIN',
      tabId,
      report: lastReport,
      bugIndex: selectedBugIndex
    });
    if (!response?.ok) throw new Error(response?.error || 'ddmin failed');
    minimalSteps = response.minimalSteps || [];
    targetSignature = response.targetSignature || buildBugSignature(selectedBug());
    ddminMeta = {
      status: 'done',
      rawCount: response.rawCount,
      currentCount: response.minimalCount,
      reductionPct: response.reductionPct,
      trials: response.trials
    };
    pipeline[1] = 'done';
    actionStatus.textContent = `Minimal path: ${response.minimalCount} steps (${response.reductionPct}% reduction, ${response.trials} trials).`;
  } catch (err) {
    pipeline[1] = 'fail';
    actionStatus.textContent = `Minimize failed: ${err.message}`;
  } finally {
    stopDdminPoll();
    uiBusy = false;
    render();
  }
});

copyPromptBtn.addEventListener('click', async () => {
  if (!lastReport) return;
  const prompt = generateAiFixPrompt({
    report: lastReport,
    bug: selectedBug(),
    steps: activeSteps()
  });
  try {
    await navigator.clipboard.writeText(prompt);
    actionStatus.textContent = 'AI fix prompt copied.';
    actionStatus.className = 'status status-ok';
    markSelfHealStarted();
  } catch (err) {
    actionStatus.textContent = `Copy failed: ${err.message}`;
    actionStatus.className = 'status status-bad';
  }
});

exportSpecBtn.addEventListener('click', () => {
  if (!lastReport) return;
  downloadPlaywrightSpec({
    targetUrl: lastReport.url,
    steps: activeSteps(),
    bug: selectedBug(),
    snapshot: lastReport.snapshot,
    stateDiff: lastReport.finalStateDiff
  });
  actionStatus.textContent = 'Playwright .spec.ts downloaded.';
  actionStatus.className = 'status status-ok';
  markSelfHealStarted();
});

verifyBtn.addEventListener('click', async () => {
  const steps = activeSteps();
  if (!lastReport || steps.length === 0) {
    actionStatus.textContent = 'No steps to replay.';
    return;
  }
  uiBusy = true;
  pipeline[2] = 'active';
  syncButtons();
  renderPipeline();
  verifyStatus.className = 'status';
  verifyStatus.textContent = 'Replaying the path in the tab...';

  try {
    const tabId = await resolveTabId();
    const response = await sendToBackground({
      type: 'VERIFY_FIX',
      tabId,
      steps,
      initialLocalStorage: lastReport.snapshot?.localStorage || {},
      targetSignature: currentSignature()
    });
    if (!response?.ok) throw new Error(response?.error || 'Verify failed');
    if (response.fixed) {
      pipeline[2] = 'done';
      verifyStatus.className = 'status status-ok';
      verifyStatus.textContent = 'Fix verified. The target defect did not reproduce.';
    } else {
      pipeline[2] = 'fail';
      const kinds = [...new Set((response.remainingErrors || []).map((err) => err.type).filter(Boolean))].slice(0, 4);
      verifyStatus.className = 'status status-bad';
      verifyStatus.textContent = kinds.length
        ? `Defect still reproduces (${kinds.join(', ')}).`
        : 'Defect still reproduces.';
    }
  } catch (err) {
    pipeline[2] = 'fail';
    verifyStatus.className = 'status status-bad';
    verifyStatus.textContent = `Verify failed: ${err.message}`;
  } finally {
    uiBusy = false;
    render();
  }
});

async function tryRestoreFromActiveTab() {
  try {
    const tabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    const tab = tabs.find((item) => item.url && !item.url.startsWith('chrome://')) || tabs[0];
    if (!tab?.id) return;
    activeTabId = tab.id;
    const restoreRes = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      world: 'MAIN',
      func: () => {
        try {
          const raw = window.sessionStorage.getItem('__ghost_qa_last_report');
          return raw ? JSON.parse(raw) : null;
        } catch (_) {
          return null;
        }
      }
    });
    const saved = restoreRes && restoreRes[0] ? restoreRes[0].result : null;
    if (!saved) return;
    lastReport = saved;
    restored = true;
    pipeline[0] = 'done';
  } catch (_) {}
}

async function restoreDdmin() {
  try {
    const data = await chrome.storage.session.get('ddminState');
    const saved = data?.ddminState;
    if (!saved || saved.status !== 'done' || !lastReport) return;
    const errors = lastReport.errors || [];
    const matchIndex = saved.targetSignature
      ? errors.findIndex((bug) => buildBugSignature(bug) === saved.targetSignature)
      : 0;
    if (matchIndex < 0) return;
    selectedBugIndex = matchIndex;
    minimalSteps = saved.minimalSteps || [];
    targetSignature = saved.targetSignature || '';
    ddminMeta = saved;
    pipeline[1] = 'done';
  } catch (_) {}
}

syncButtons();
tryRestoreFromActiveTab()
  .then(restoreDdmin)
  .finally(render);
