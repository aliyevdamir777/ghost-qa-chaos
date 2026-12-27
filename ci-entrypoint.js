// SPDX-License-Identifier: MIT
import { runChaosAudit } from './chaos-runner.js';

const targetUrl = process.env.INPUT_TARGET_URL || 'http://localhost:3000';
console.log(`Running Ghost-QA ddmin reducer check for ${targetUrl}...`);

const defaultStressSteps = [
  { action: 'fill', selector: 'input[name="amount"]', value: '-999999999999' },
  { action: 'click', selector: '#promo-banner' },
  { action: 'fill', selector: 'input[name="note"]', value: 'A'.repeat(5000) },
  { action: 'click', selector: 'button[type="submit"]' }
];

const report = await runChaosAudit({
  steps: defaultStressSteps,
  pageUrl: targetUrl,
  testCrashFn: (seq) => seq.some((s) => s.value === '-999999999999') && seq.some((s) => s.selector === 'button[type="submit"]')
});

console.log(`Crashed: ${report.crashed} | Minimal steps: ${report.minimalLength}`);
if (report.crashed) {
  console.log('\n--- Generated Playwright Spec ---\n' + report.playwrightCode);
}