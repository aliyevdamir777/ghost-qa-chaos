function esc(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'")
    .replace(/\n/g, '\\n')
    .replace(/\r/g, '\\r');
}

function pruneActions(actionLog, targetBug, maxSteps = 12) {
  if (!Array.isArray(actionLog) || actionLog.length === 0) return [];
  const cutoffTime = targetBug?.timestamp ? targetBug.timestamp + 200 : Infinity;
  const relevant = actionLog.filter((step) => (step.timestamp || 0) <= cutoffTime);

  const coalesced = [];
  const lastFillIndexByKey = new Map();

  for (const step of relevant) {
    const key =
      step.locatorMeta?.testId ||
      step.locatorMeta?.id ||
      step.locatorMeta?.name ||
      step.locatorMeta?.fallbackSelector;

    if (step.action === 'fill' && key) {
      if (lastFillIndexByKey.has(key)) {
        coalesced[lastFillIndexByKey.get(key)] = null;
      }
      lastFillIndexByKey.set(key, coalesced.length);
    }
    coalesced.push(step);
  }

  return coalesced.filter(Boolean).slice(-maxSteps);
}

function formatLocator(meta, framework) {
  const isPw = framework === 'playwright';
  if (!meta) return isPw ? "page.locator('body')" : "cy.get('body')";

  if (meta.testId) {
    return isPw
      ? `page.getByTestId('${esc(meta.testId)}')`
      : `cy.get('[data-testid="${esc(meta.testId)}"], [data-qa="${esc(meta.testId)}"]')`;
  }
  if (meta.placeholder) {
    return isPw
      ? `page.getByPlaceholder('${esc(meta.placeholder)}')`
      : `cy.get('[placeholder="${esc(meta.placeholder)}"]')`;
  }
  if (meta.ariaLabel) {
    return isPw
      ? `page.getByLabel('${esc(meta.ariaLabel)}')`
      : `cy.get('[aria-label="${esc(meta.ariaLabel)}"]')`;
  }
  if ((meta.tag === 'button' || meta.role === 'button') && meta.text && meta.text.length <= 40) {
    return isPw
      ? `page.getByRole('button', { name: '${esc(meta.text.trim())}' })`
      : `cy.contains('button, [role="button"]', '${esc(meta.text.trim())}')`;
  }
  if (meta.id && !meta.id.includes(':') && !/\d{4,}/.test(meta.id)) {
    return isPw ? `page.locator('#${esc(meta.id)}')` : `cy.get('#${esc(meta.id)}')`;
  }
  if (meta.name) {
    return isPw
      ? `page.locator('[name="${esc(meta.name)}"]')`
      : `cy.get('[name="${esc(meta.name)}"]')`;
  }

  const fallback = esc(meta.fallbackSelector || 'body');
  return isPw ? `page.locator('${fallback}')` : `cy.get('${fallback}')`;
}

function buildPlaywrightCode({ targetUrl, steps, bug, snapshot }) {
  const safeUrl = esc(targetUrl || 'http://localhost:3000');
  const title = bug ? `should not fail on: ${esc(bug.message || bug.type)}` : 'should pass Ghost-QA fuzzing';

  const lines = [
    `import { test, expect } from '@playwright/test';`,
    ``,
    `test.describe('Ghost-QA Auto-Generated Regression', () => {`,
    `  test('${title}', async ({ page }) => {`,
    `    const runtimeErrors: string[] = [];`,
    `    page.on('pageerror', (err) => runtimeErrors.push(err.message));`,
    `    page.on('console', (msg) => { if (msg.type() === 'error') runtimeErrors.push(msg.text()); });`,
    ``
  ];

  if (snapshot?.localStorage && Object.keys(snapshot.localStorage).length > 0) {
    lines.push(`    await page.addInitScript((storage) => {`);
    lines.push(`      Object.entries(storage).forEach(([k, v]) => window.localStorage.setItem(k, String(v)));`);
    lines.push(`    }, ${JSON.stringify(snapshot.localStorage)});`);
    lines.push(``);
  }

  if (snapshot?.stores) {
    lines.push(`    // Initial ${snapshot.storeFramework || 'Store'} Snapshot:`);
    lines.push(`    // ${JSON.stringify(snapshot.stores).slice(0, 260)}`);
    lines.push(``);
  }

  lines.push(`    await page.goto('${safeUrl}', { waitUntil: 'networkidle' });`);
  lines.push(``);

  steps.forEach((step) => {
    const loc = formatLocator(step.locatorMeta, 'playwright');
    if (step.action === 'fill') lines.push(`    await ${loc}.fill('${esc(step.value)}');`);
    if (step.action === 'click') lines.push(`    await ${loc}.click();`);
    if (step.action === 'select') lines.push(`    await ${loc}.selectOption('${esc(step.value)}');`);
  });

  lines.push(``);
  lines.push(`    const hasOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);`);
  lines.push(`    expect(hasOverflow, 'Horizontal layout overflow detected').toBeFalsy();`);
  lines.push(`    expect(runtimeErrors, 'Unhandled JS exceptions occurred').toHaveLength(0);`);
  lines.push(`  });`);
  lines.push(`});`);

  return lines.join('\n');
}

function buildCypressCode({ targetUrl, steps, bug, snapshot }) {
  const safeUrl = esc(targetUrl || 'http://localhost:3000');
  const title = bug ? `should not fail on: ${esc(bug.message || bug.type)}` : 'should pass Ghost-QA fuzzing';

  const lines = [
    `describe('Ghost-QA Auto-Generated Regression', () => {`,
    `  it('${title}', () => {`,
    `    const runtimeErrors: string[] = [];`,
    `    cy.on('uncaught:exception', (err) => {`,
    `      runtimeErrors.push(err.message);`,
    `      return false;`,
    `    });`,
    ``
  ];

  lines.push(`    cy.visit('${safeUrl}', {`);
  lines.push(`      onBeforeLoad(win) {`);
  if (snapshot?.localStorage && Object.keys(snapshot.localStorage).length > 0) {
    lines.push(`        const storage = ${JSON.stringify(snapshot.localStorage)};`);
    lines.push(`        Object.entries(storage).forEach(([k, v]) => win.localStorage.setItem(k, String(v)));`);
  }
  lines.push(`      }`);
  lines.push(`    });`);
  lines.push(``);

  steps.forEach((step) => {
    const loc = formatLocator(step.locatorMeta, 'cypress');
    if (step.action === 'fill') {
      lines.push(`    ${loc}.clear().type('${esc(step.value)}', { parseSpecialCharSequences: false });`);
    }
    if (step.action === 'click') lines.push(`    ${loc}.click();`);
    if (step.action === 'select') lines.push(`    ${loc}.select('${esc(step.value)}');`);
  });

  lines.push(``);
  lines.push(`    cy.window().then((win) => {`);
  lines.push(`      expect(win.document.documentElement.scrollWidth).to.be.lte(win.innerWidth);`);
  lines.push(`      expect(runtimeErrors, 'Unhandled JS exceptions').to.have.length(0);`);
  lines.push(`    });`);
  lines.push(`  });`);
  lines.push(`});`);

  return lines.join('\n');
}

export function exportTestFile({ framework = 'playwright', targetUrl, actionLog, bug, snapshot }) {
  const steps = pruneActions(actionLog, bug);
  const code = framework === 'cypress'
    ? buildCypressCode({ targetUrl, steps, bug, snapshot })
    : buildPlaywrightCode({ targetUrl, steps, bug, snapshot });

  const ext = framework === 'cypress' ? 'cy.ts' : 'spec.ts';
  const filename = `ghost-qa-${bug?.type || 'smoke'}-${Date.now()}.${ext}`;

  const blob = new Blob([code], { type: 'text/typescript;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}