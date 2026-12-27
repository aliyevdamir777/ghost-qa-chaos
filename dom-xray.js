// SPDX-License-Identifier: MIT

const DEMO_TRAPS = [
  { id: 'HIDDEN_TEXT', pattern: /ignore\s+(all\s+)?previous\s+instructions/i },
  { id: 'ZERO_WIDTH_OBFUSCATION', pattern: /[\u200B-\u200D\uFEFF]/ },
  { id: 'TRANSPARENT_OVERLAY', pattern: /opacity\s*:\s*0(?:\.0+)?\s*;.*pointer-events\s*:\s*auto/i }
];

export function sanitizeDomSnippet(htmlOrText) {
  const raw = String(htmlOrText || '');
  const strippedHidden = raw.replace(/<[^>]+aria-hidden=["']true["'][^>]*>[\s\S]*?<\/[^>]+>/gi, '');
  const cleanText = strippedHidden.replace(/[\u200B-\u200D\uFEFF]/g, '');
  const triggeredTraps = DEMO_TRAPS.filter((t) => t.pattern.test(raw)).map((t) => t.id);
  return { cleanText, triggeredTraps };
}

export function scanDomXRay({ buttons = [], viewportWidth = 1280, contentWidth = 1280, html = '' } = {}) {
  const issues = [];
  let score = 100;

  if (contentWidth > viewportWidth) {
    score -= 25;
    issues.push({ code: 'LAYOUT_OVERFLOW', detail: `Content width (${contentWidth}px) exceeds viewport (${viewportWidth}px)` });
  }

  const blindButtons = buttons.filter((b) => !String(b.text || '').trim() && !String(b.ariaLabel || '').trim());
  if (blindButtons.length > 0) {
    score -= Math.min(30, blindButtons.length * 10);
    issues.push({ code: 'BLIND_CONTROLS', detail: `${blindButtons.length} button(s) lack visible text or aria-label` });
  }

  const { triggeredTraps } = sanitizeDomSnippet(html);
  for (const trap of triggeredTraps) {
    score -= 20;
    issues.push({ code: trap, detail: `Basic demo trap triggered: ${trap}` });
  }

  return {
    agentScore: Math.max(0, score),
    issues
  };
}