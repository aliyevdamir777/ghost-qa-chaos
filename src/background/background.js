/**
 * Ghost-QA v3.0 — Background Service Worker & ddmin Delta Debugger Orchestrator
 */
import {
  buildBugSignature,
  matchesBugSignature,
  staticPruneSteps,
  splitIntoChunks
} from '../core/delta_debugger.js';

chrome.sidePanel
  .setPanelBehavior({ openPanelOnActionClick: true })
  .catch((err) => console.error('SidePanel init error:', err));

function waitForTabLoad(tabId, timeoutMs = 8000) {
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      chrome.tabs.onUpdated.removeListener(listener);
      setTimeout(resolve, 250);
    };
    const listener = (updatedId, info) => {
      if (updatedId === tabId && info.status === 'complete') {
        finish();
      }
    };
    chrome.tabs.onUpdated.addListener(listener);
    setTimeout(finish, timeoutMs);
  });
}

async function runReplayTrial(tabId, steps, initialLocalStorage) {
  await chrome.tabs.reload(tabId);
  await waitForTabLoad(tabId);
  await chrome.scripting.executeScript({
    target: { tabId },
    world: 'MAIN',
    files: ['inject.js']
  });

  const execRes = await chrome.scripting.executeScript({
    target: { tabId },
    world: 'MAIN',
    func: (options) => globalThis.__GHOST_QA__.replayStepsSession(options),
    args: [{ steps, initialLocalStorage, stepDelayMs: 50 }]
  });
  return execRes && execRes[0] ? execRes[0].result : { errors: [] };
}

async function executeDeltaMinimization(tabId, report, bugIndex = 0) {
  const targetBug = report?.errors?.[bugIndex] || report?.errors?.[0];
  if (!targetBug) {
    return { ok: false, error: 'No target defect selected for minimization.' };
  }

  const targetSignature = buildBugSignature(targetBug);
  const initialLocalStorage = report?.snapshot?.localStorage || {};
  const hasMutations = Boolean(report?.finalStateDiff);
  const rawSteps = report?.structuredSteps || [];

  // Stage 1: Static Pruning (0ms)
  let candidateSteps = staticPruneSteps(rawSteps, targetBug, hasMutations);
  const rawCount = rawSteps.length;

  await chrome.storage.session.set({
    ddminState: {
      status: 'running',
      rawCount,
      currentCount: candidateSteps.length,
      trials: 0
    }
  });

  // Verify baseline reproduction first
  let trials = 0;
  if (candidateSteps.length > 1) {
    trials++;
    const baseCheck = await runReplayTrial(tabId, candidateSteps, initialLocalStorage);
    if (!matchesBugSignature(baseCheck, targetSignature)) {
      // Fallback to unpruned raw steps if static pruning dropped a critical step
      candidateSteps = rawSteps;
    }
  }

  // Stage 2: Zeller's ddmin loop
  let n = 2;
  while (candidateSteps.length >= 2 && n <= candidateSteps.length && trials < 14) {
    const chunks = splitIntoChunks(candidateSteps, n);
    let reduced = false;

    // Try subsets (single chunks) first
    for (let i = 0; i < chunks.length && trials < 14; i++) {
      trials++;
      await chrome.storage.session.set({
        ddminState: { status: 'running', rawCount, currentCount: candidateSteps.length, trials }
      });
      const res = await runReplayTrial(tabId, chunks[i], initialLocalStorage);
      if (matchesBugSignature(res, targetSignature)) {
        candidateSteps = chunks[i];
        n = 2;
        reduced = true;
        break;
      }
    }

    // Try complements (all chunks except chunk i)
    if (!reduced && n > 2) {
      for (let i = 0; i < chunks.length && trials < 14; i++) {
        const complement = chunks.filter((_, idx) => idx !== i).flat();
        if (complement.length === 0) continue;
        trials++;
        await chrome.storage.session.set({
          ddminState: { status: 'running', rawCount, currentCount: candidateSteps.length, trials }
        });
        const res = await runReplayTrial(tabId, complement, initialLocalStorage);
        if (matchesBugSignature(res, targetSignature)) {
          candidateSteps = complement;
          n = Math.max(2, n - 1);
          reduced = true;
          break;
        }
      }
    }

    if (!reduced) {
      if (n >= candidateSteps.length) break;
      n = Math.min(candidateSteps.length, n * 2);
    }
  }

  // Final reload so page stays in the clean reproduced bug state
  await runReplayTrial(tabId, candidateSteps, initialLocalStorage);

  const reductionPct = rawCount > 0 ? Math.max(0, Math.round(((rawCount - candidateSteps.length) / rawCount) * 100)) : 0;

  await chrome.storage.session.set({
    ddminState: {
      status: 'done',
      rawCount,
      currentCount: candidateSteps.length,
      reductionPct,
      trials,
      minimalSteps: candidateSteps,
      targetSignature
    }
  });

  return {
    ok: true,
    rawCount,
    minimalCount: candidateSteps.length,
    reductionPct,
    trials,
    minimalSteps: candidateSteps,
    targetSignature
  };
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type === 'RUN_DDMIN') {
    executeDeltaMinimization(msg.tabId, msg.report, msg.bugIndex || 0)
      .then(sendResponse)
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (msg?.type === 'VERIFY_FIX') {
    runReplayTrial(msg.tabId, msg.steps || [], msg.initialLocalStorage || {})
      .then((res) => {
        const stillFailing = msg.targetSignature
          ? matchesBugSignature(res, msg.targetSignature)
          : (res.errors?.length || 0) > 0;
        sendResponse({
          ok: true,
          fixed: !stillFailing,
          remainingErrors: res.errors || []
        });
      })
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }
});
