# ghost-ddmin

**Stop wasting LLM tokens debugging flaky browser agents. Reproduce UI & agent failures in 1-3 deterministic Playwright steps using Zeller's ddmin algorithm.**

Zero external dependencies. Zero LLM API calls. Pure client-side JavaScript.

---

## Why ghost-ddmin?

When a Playwright script or browser agent fails after 40 noisy clicks, reading raw logs wastes time and tokens. ghost-ddmin automates the boring part:

1. **Zeller's Delta Debugging (ddmin) for Browser Paths** - Automatically shrinks a 40-step failure trace down to the exact 1-2 steps that trigger the crash, then outputs a copy-pasteable **Playwright .spec.ts** regression test and an **AI Fix Prompt** for Cursor / Claude Code.
2. **Passive Agent-Ready DOM X-Ray (0 LLM Tokens)** - Scores page readiness (0-100), catches horizontal layout overflows (LAYOUT_OVERFLOW), and flags blind interactive controls missing aria-label attributes without calling any external API.
3. **Lightweight DOM Micro-Sanitizer (< 5 KB)** - Strips aria-hidden blocks, Zero-Width Unicode characters (\u200B), and transparent click-jacking overlays in ~50 lines of dependency-free JS.

---

## Quick Start

Run the built-in test suite (Node.js 20+, zero npm install required):

    node --test chaos.test.js

### Example Usage

    import { runChaosAudit } from './chaos-runner.js';
    import { scanDomXRay } from './dom-xray.js';

    const xray = scanDomXRay({
      buttons: [{ text: '', ariaLabel: '' }],
      viewportWidth: 1280,
      contentWidth: 1440
    });
    console.log('Agent Score:', xray.agentScore);

    const report = await runChaosAudit({
      pageUrl: 'http://localhost:3000/checkout',
      steps: recordedSteps,
      testCrashFn: (candidateSteps) => reproducesBug(candidateSteps)
    });

    if (report.crashed) {
      console.log(report.playwrightCode);
      console.log(report.aiFixPrompt);
    }

---

## GitHub Actions (CI/CD)

    - uses: ./
      with:
        target-url: 'http://localhost:3000'

## License

MIT