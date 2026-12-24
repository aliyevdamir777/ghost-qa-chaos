/**
 * Ghost-QA v3.0 — Hybrid Delta Debugger (Static Pruner + ddmin Helpers)
 */

export function buildBugSignature(bug) {
  if (!bug) return '';
  return [
    bug.type || '',
    bug.locator || '',
    bug.component || '',
    String(bug.message || '').slice(0, 80)
  ].join('::');
}

export function matchesBugSignature(report, targetSignature) {
  if (!report || !Array.isArray(report.errors) || !targetSignature) return false;
  return report.errors.some((err) => buildBugSignature(err) === targetSignature);
}

/**
 * Stage 1: Static Pruning (0ms)
 * Removes actions after bug occurrence, coalesces repeated fills on the same input,
 * and drops unrelated form clicks if no store/network mutation happened between them.
 */
export function staticPruneSteps(rawSteps, targetBug, hasStoreMutations = false) {
  if (!Array.isArray(rawSteps) || rawSteps.length === 0) return [];
  const cutoff = targetBug?.timestamp ? targetBug.timestamp + 250 : Infinity;
  const beforeBug = rawSteps.filter((s) => (s.timestamp || 0) <= cutoff);

  const coalesced = [];
  const lastFillMap = new Map();

  for (const step of beforeBug) {
    const key =
      step.locatorMeta?.testId ||
      step.locatorMeta?.id ||
      step.locatorMeta?.name ||
      step.locatorMeta?.fallbackSelector;

    if (step.action === 'fill' && key) {
      if (lastFillMap.has(key)) {
        coalesced[lastFillMap.get(key)] = null;
      }
      lastFillMap.set(key, coalesced.length);
    }
    coalesced.push(step);
  }

  const cleaned = coalesced.filter(Boolean);
  if (hasStoreMutations || cleaned.length <= 6) {
    return cleaned;
  }

  // Keep steps targeting the same container/form or recent window
  const bugLocator = targetBug?.locator || '';
  return cleaned.filter((step, idx) => {
    if (idx >= cleaned.length - 8) return true;
    if (step.action === 'fill' || step.action === 'select') return true;
    const stepSel = step.locatorMeta?.fallbackSelector || '';
    return bugLocator && stepSel && bugLocator.includes(stepSel.slice(0, 12));
  });
}

/**
 * Splits steps into `n` chunks for Zeller's ddmin algorithm
 */
export function splitIntoChunks(steps, n) {
  const chunks = [];
  const size = Math.ceil(steps.length / n);
  for (let i = 0; i < steps.length; i += size) {
    chunks.push(steps.slice(i, i + size));
  }
  return chunks;
}
