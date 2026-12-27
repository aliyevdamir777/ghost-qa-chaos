// SPDX-License-Identifier: MIT

export function minimizeCrashSteps(steps, testCrashFn) {
  let current = [...steps];
  let n = 2;

  while (current.length >= 2) {
    const chunkSize = Math.ceil(current.length / n);
    let reduced = false;

    for (let i = 0; i < current.length; i += chunkSize) {
      const candidate = [
        ...current.slice(0, i),
        ...current.slice(i + chunkSize)
      ];
      if (candidate.length > 0 && testCrashFn(candidate)) {
        current = candidate;
        n = Math.max(n - 1, 2);
        reduced = true;
        break;
      }
    }

    if (!reduced) {
      if (n >= current.length) break;
      n = Math.min(n * 2, current.length);
    }
  }

  return current;
}

export function generatePlaywrightSpec(minimalSteps, pageUrl = 'https://example.com') {
  const lines = minimalSteps.map((s) => {
    if (s.action === 'fill') return `  await page.locator('${s.selector}').fill(${JSON.stringify(s.value)});`;
    return `  await page.locator('${s.selector}').click();`;
  });

  return [
    "import { test, expect } from '@playwright/test';",
    '',
    "test('Ghost-QA Auto-Minimized Regression Guard', async ({ page }) => {",
    `  await page.goto('${pageUrl}');`,
    ...lines,
    "  await expect(page.locator('body')).toBeVisible();",
    '});'
  ].join('\n');
}

export function generateAiFixPrompt(minimalSteps, pageUrl = 'https://example.com') {
  const repro = minimalSteps
    .map((s, idx) => `${idx + 1}. ${s.action.toUpperCase()} \`${s.selector}\`${s.value !== undefined ? ` with ${JSON.stringify(s.value)}` : ''}`)
    .join('\n');
  return [
    `Fix the UI / agent crash on ${pageUrl}.`,
    '',
    'Minimal deterministic reproduction path (reduced via Zeller ddmin):',
    repro || '1. Load page',
    '',
    'Requirements:',
    '- Prevent unhandled runtime exceptions and layout overflow on these inputs.',
    '- Keep existing form validation and accessibility labels intact.'
  ].join('\n');
}

export async function runChaosAudit({
  steps = [],
  testCrashFn = () => false,
  timeoutMs = 12000,
  pageUrl = 'https://example.com'
}) {
  const startedAt = Date.now();
  const guardedFn = (seq) => {
    if (Date.now() - startedAt > timeoutMs) return false;
    return Boolean(testCrashFn(seq));
  };

  const crashed = guardedFn(steps);
  if (!crashed) {
    return { crashed: false, minimalSteps: [] };
  }

  const minimalSteps = minimizeCrashSteps(steps, guardedFn);
  const playwrightCode = generatePlaywrightSpec(minimalSteps, pageUrl);
  const aiFixPrompt = generateAiFixPrompt(minimalSteps, pageUrl);

  return {
    crashed: true,
    originalLength: steps.length,
    minimalLength: minimalSteps.length,
    minimalSteps,
    playwrightCode,
    aiFixPrompt
  };
}