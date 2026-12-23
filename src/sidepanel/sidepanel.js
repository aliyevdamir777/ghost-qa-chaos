import { exportTestFile } from './test_exporter.js';
import { runChaosSession } from '../content/chaos_engine.js';

let lastReport = null;
let activeTabId = null;

const durationSelect = document.getElementById('duration-select');
const safeModeCheckbox = document.getElementById('safe-mode');
const runBtn = document.getElementById('run-btn');
const runStatus = document.getElementById('run-status');
const reportCard = document.getElementById('report-card');
const recoveredBadge = document.getElementById('recovered-badge');
const statInputs = document.getElementById('stat-inputs');
const statClicks = document.getElementById('stat-clicks');
const statBugs = document.getElementById('stat-bugs');
const bugsContainer = document.getElementById('bugs-container');
const copyPromptBtn = document.getElementById('copy-prompt-btn');
const copyStatus = document.getElementById('copy-status');

function renderReport(result, isRestored = false) {
  if (!result) return;
  lastReport = result;
  reportCard.style.display = 'block';
  recoveredBadge.style.display = isRestored ? 'inline' : 'none';
  statInputs.textContent = result.inputsFuzzed ?? 0;
  statClicks.textContent = result.clicksPerformed ?? 0;
  statBugs.textContent = result.errors?.length ?? 0;
  statBugs.style.color = (result.errors?.length ?? 0) > 0 ? '#f87171' : '#34d399';

  if (!result.errors || result.errors.length === 0) {
    bugsContainer.innerHTML = '<div class="ok-banner">Zero runtime crashes, API 5xx errors, or layout overflows detected!</div>';
  } else {
    bugsContainer.innerHTML = result.errors
      .map(
        (b, i) => `
      <div class="bug-card">
        <div class="bug-type">#${i + 1} [${b.type}]</div>
        <div class="bug-msg">${b.message}</div>
        ${b.component ? `<div class="bug-meta">Component: &lt;${b.component}&gt;</div>` : ''}
        ${b.locator ? `<div class="bug-meta">Locator: ${b.locator}</div>` : ''}
        <div class="bug-repro">Trigger: ${b.lastAction}</div>
      </div>
    `
      )
      .join('');
  }

  const badge = document.getElementById('ghost-store-badge');
  if (badge) {
    badge.textContent = result.snapshot?.storeFramework
      ? `State Hooked: ${result.snapshot.storeFramework}${result.finalStateDiff ? ' (Mutations Captured!)' : ''}`
      : 'State Hooked: DOM / LocalStorage mode';
  }
}

async function fetchStoredReport(tabId) {
  try {
    const res = await chrome.runtime.sendMessage({ type: 'GHOST_QA_GET_REPORT', tabId });
    return res?.report || null;
  } catch (_) {
    return null;
  }
}

chrome.runtime.onMessage.addListener((message) => {
  if (message?.type === 'GHOST_QA_LIVE_SYNC' && message.tabId === activeTabId && message.payload) {
    renderReport(message.payload, false);
  }
});

async function tryRestoreFromActiveTab() {
  try {
    const tabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    const tab = tabs.find((t) => t.url && !t.url.startsWith('chrome://')) || tabs[0];
    if (!tab?.id) return;
    activeTabId = tab.id;
    const saved = await fetchStoredReport(tab.id);
    if (saved) renderReport(saved, true);
  } catch (_) {}
}

tryRestoreFromActiveTab();

runBtn.addEventListener('click', async () => {
  runBtn.disabled = true;
  runStatus.textContent = 'Running MAIN world fuzzing, XHR/fetch hooks & layout checks...';

  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id) throw new Error('No active tab found.');
    activeTabId = tab.id;

    const durationMs = Number(durationSelect.value || 10000);
    const safeMode = safeModeCheckbox.checked;

    const execRes = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      world: 'MAIN',
      func: runChaosSession,
      args: [{ durationMs, stepDelayMs: 130, safeMode }]
    });

    const result = execRes && execRes[0] ? execRes[0].result : null;
    if (!result) {
      const recovered = await fetchStoredReport(tab.id);
      if (recovered) {
        renderReport(recovered, true);
        runStatus.textContent = 'Page navigated — session report preserved via bridge!';
      } else {
        runStatus.textContent = 'Page navigated or reloaded before telemetry arrived.';
      }
      return;
    }

    renderReport(result, false);
    runStatus.textContent = `Completed on ${new URL(result.url || tab.url).hostname || 'page'}.`;
  } catch (err) {
    const recovered = activeTabId ? await fetchStoredReport(activeTabId) : null;
    if (recovered) {
      renderReport(recovered, true);
      runStatus.textContent = 'Navigation interrupted script — report recovered from session storage!';
    } else {
      runStatus.textContent = `Error: ${err.message}`;
    }
  } finally {
    runBtn.disabled = false;
  }
});

copyPromptBtn.addEventListener('click', async () => {
  if (!lastReport) return;

  const bugLines =
    lastReport.errors.length === 0
      ? 'No runtime exceptions were thrown, please review edge case input validation.'
      : lastReport.errors
          .map(
            (b, i) =>
              [
                `${i + 1}. [${b.type}] ${b.message}`,
                b.component ? `   - React/Vue Component Tree: <${b.component}>` : null,
                b.locator ? `   - Stable Locator: ${b.locator}` : null,
                `   - Trigger Action: ${b.lastAction}`
              ]
                .filter(Boolean)
                .join('\n')
          )
          .join('\n');

  const promptText = [
    `Fix the following frontend bugs discovered by Ghost-QA Chaos Monkey v2.0 on "${lastReport.title}" (${lastReport.url}):`,
    '',
    '### Detected Failures:',
    bugLines,
    '',
    '### Recent Action Sequence:',
    lastReport.reproSteps.map((s, idx) => `${idx + 1}. ${s}`).join('\n'),
    '',
    'Please provide the minimal code patch to handle these edge case inputs and prevent unhandled exceptions, 5xx API errors, or CSS layout overflows.'
  ].join('\n');

  await navigator.clipboard.writeText(promptText);
  copyStatus.textContent = 'AI Fix Prompt (with component tree, store diff & locators) copied!';
});

if (copyStatus && copyStatus.parentElement && !document.getElementById('ghost-v2-bar')) {
  const bar = document.createElement('div');
  bar.id = 'ghost-v2-bar';
  bar.style.cssText = 'margin-top:10px;display:flex;flex-wrap:wrap;gap:6px;align-items:center;';

  const pwBtn = document.createElement('button');
  pwBtn.textContent = 'Playwright (.spec.ts)';
  pwBtn.style.cssText = 'flex:1;padding:6px 8px;font-size:11px;cursor:pointer;background:#1e293b;color:#38bdf8;border:1px solid #334155;border-radius:6px;';
  pwBtn.onclick = () => {
    if (!lastReport) return;
    exportTestFile({ framework: 'playwright', targetUrl: lastReport.url, actionLog: lastReport.structuredSteps || [], bugReport: lastReport.errors?.[0] || null, snapshot: lastReport.snapshot || null });
    copyStatus.textContent = 'Playwright .spec.ts downloaded!';
  };

  const cyBtn = document.createElement('button');
  cyBtn.textContent = 'Cypress (.cy.ts)';
  cyBtn.style.cssText = 'flex:1;padding:6px 8px;font-size:11px;cursor:pointer;background:#1e293b;color:#4ade80;border:1px solid #334155;border-radius:6px;';
  cyBtn.onclick = () => {
    if (!lastReport) return;
    exportTestFile({ framework: 'cypress', targetUrl: lastReport.url, actionLog: lastReport.structuredSteps || [], bugReport: lastReport.errors?.[0] || null, snapshot: lastReport.snapshot || null });
    copyStatus.textContent = 'Cypress .cy.ts downloaded!';
  };

  const storeBadge = document.createElement('div');
  storeBadge.id = 'ghost-store-badge';
  storeBadge.style.cssText = 'width:100%;font-size:11px;color:#94a3b8;margin-top:2px;';

  bar.appendChild(pwBtn);
  bar.appendChild(cyBtn);
  bar.appendChild(storeBadge);
  copyStatus.parentElement.appendChild(bar);
}
