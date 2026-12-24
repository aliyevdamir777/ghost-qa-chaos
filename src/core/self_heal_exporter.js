function esc(s) {
  return String(s ?? '').replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n');
}

export function formatPlaywrightLocator(meta) {
  if (!meta) return "page.locator('body')";
  if (meta.testId) return `page.getByTestId('${esc(meta.testId)}')`;
  if (meta.placeholder) return `page.getByPlaceholder('${esc(meta.placeholder)}')`;
  if (meta.ariaLabel) return `page.getByLabel('${esc(meta.ariaLabel)}')`;
  if ((meta.tag === 'button' || meta.role === 'button') && meta.text) {
    return `page.getByRole('button', { name: '${esc(meta.text.trim())}' })`;
  }
  if (meta.id && !meta.id.includes(':') && !/\d{4,}/.test(meta.id)) {
    return `page.locator('#${esc(meta.id)}')`;
  }
  if (meta.name) return `page.locator('[name="${esc(meta.name)}"]')`;
  return `page.locator('${esc(meta.fallbackSelector || 'body')}')`;
}

export function generatePlaywrightSpec({ targetUrl, steps, bug, snapshot, stateDiff }) {
  const safeUrl = esc(targetUrl || 'http://localhost:3000');
  const compName = bug?.primaryComponent || bug?.component || 'AppComponent';
  const locInfo = bug?.sourceLocation?.fileName
    ? `${bug.sourceLocation.fileName}${bug.sourceLocation.lineNumber ? ':' + bug.sourceLocation.lineNumber : ''}`
    : 'N/A (prod/vanilla build)';

  const lines = [
    `import { test, expect } from '@playwright/test';`,
    ``,
    `/**`,
    ` * Ghost-QA v3.0 Autonomous Regression Spec`,
    ` * Defect: [${bug?.type || 'DEFECT'}] ${bug?.message || ''}`,
    ` * Component: <${compName} /> (${locInfo})`,
    stateDiff ? ` * State Diff: ${JSON.stringify(stateDiff).slice(0, 220)}` : null,
    ` */`,
    `test.describe('${esc(compName)} Regression', () => {`,
    `  test('reproduces and verifies fix for ${esc(bug?.type || 'UI defect')}', async ({ page }) => {`,
    `    const errors: string[] = [];`,
    `    page.on('pageerror', (e) => errors.push(e.message));`,
    `    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });`,
    `    page.on('response', (r) => { if (r.status() >= 500) errors.push(\`HTTP \${r.status()} \${r.url()}\`); });`,
    ``
  ].filter((x) => x !== null);

  if (snapshot?.localStorage && Object.keys(snapshot.localStorage).length > 0) {
    lines.push(`    await page.addInitScript((ls) => {`);
    lines.push(`      Object.entries(ls).forEach(([k, v]) => window.localStorage.setItem(k, String(v)));`);
    lines.push(`    }, ${JSON.stringify(snapshot.localStorage)});`);
    lines.push(``);
  }

  lines.push(`    await page.goto('${safeUrl}', { waitUntil: 'networkidle' });`);

  (steps || []).forEach((s) => {
    const loc = formatPlaywrightLocator(s.locatorMeta);
    if (s.action === 'fill') lines.push(`    await ${loc}.fill('${esc(s.value)}');`);
    if (s.action === 'click') lines.push(`    await ${loc}.click();`);
    if (s.action === 'select') lines.push(`    await ${loc}.selectOption('${esc(s.value)}');`);
  });

  lines.push(``);
  if (bug?.type === 'LAYOUT_OVERFLOW') {
    lines.push(`    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);`);
    lines.push(`    expect(overflow, 'Horizontal layout overflow detected').toBeFalsy();`);
  }
  lines.push(`    expect(errors, 'No runtime or HTTP 5xx errors expected').toHaveLength(0);`);
  lines.push(`  });`);
  lines.push(`});`);
  return lines.join('\n');
}

export function generateAiFixPrompt({ report, bug, steps }) {
  const compName = bug?.primaryComponent || bug?.component || 'UnknownComponent';
  const locInfo = bug?.sourceLocation?.fileName
    ? `${bug.sourceLocation.fileName}${bug.sourceLocation.lineNumber ? ':' + bug.sourceLocation.lineNumber : ''}`
    : 'Not mapped (check component tree below)';

  const stepLines = (steps || []).map((s, i) => {
    const loc = formatPlaywrightLocator(s.locatorMeta);
    return `${i + 1}. \`${s.action}\` on \`${loc}\`${s.value !== undefined ? ` with value \`${s.value}\`` : ''}`;
  });

  const specCode = generatePlaywrightSpec({
    targetUrl: report?.url,
    steps,
    bug,
    snapshot: report?.snapshot,
    stateDiff: report?.finalStateDiff
  });

  return [
    `# Ghost-QA v3.0 Self-Heal Ticket`,
    ``,
    `Fix the following verified UI/State defect on **${report?.title || 'Web App'}** (\`${report?.url || ''}\`):`,
    ``,
    `## 1. Defect & Source Location`,
    `- **Type:** \`${bug?.type || 'DEFECT'}\``,
    `- **Message:** ${bug?.message || ''}`,
    `- **Component:** \`<${compName} />\` (\`${bug?.component || 'DOM'}\`)`,
    `- **Source File:** \`${locInfo}\``,
    `- **Locator:** \`${bug?.locator || 'N/A'}\``,
    bug?.cssSnapshot ? `\n## 2. Computed CSS Snapshot\n\`\`\`json\n${JSON.stringify(bug.cssSnapshot, null, 2)}\n\`\`\`` : '',
    report?.finalStateDiff ? `\n## 3. Store State Mutations (Pinia/Redux)\n\`\`\`json\n${JSON.stringify(report.finalStateDiff, null, 2)}\n\`\`\`` : '',
    ``,
    `## 4. Minimal Reproduction Path (${stepLines.length} steps via ddmin)`,
    stepLines.length > 0 ? stepLines.join('\n') : '1. Open page and trigger edge-case state.',
    ``,
    `## 5. Verification Test (Playwright)`,
    `Apply the minimal fix and verify it passes this generated regression test:`,
    `\`\`\`typescript`,
    specCode,
    `\`\`\``
  ].filter(Boolean).join('\n');
}

export function downloadPlaywrightSpec(params) {
  const code = generatePlaywrightSpec(params);
  const comp = (params.bug?.primaryComponent || 'component').toLowerCase().replace(/[^a-z0-9]/g, '_');
  const blob = new Blob([code], { type: 'text/typescript;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${comp}.regression.spec.ts`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
