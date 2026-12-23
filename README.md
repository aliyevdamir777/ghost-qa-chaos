# Ghost-QA Chaos (v2.0)

![Ghost-QA Chaos Demo](./demo.gif)

**Zero-Backend Browser Chaos Monkey, DOM Geometry Auditor & AI-Ready Regression Test Generator (Chrome Manifest V3).**

Ghost-QA Chaos is a 100% client-side exploratory fuzzing extension designed to break web applications locally, inspect framework state mutations, catch layout collisions, and export ready-to-use **Playwright / Cypress** tests or **AI Fix Prompts** for Cursor, Windsurf, and Copilot.

## Key Capabilities

- **100% Client-Side / Zero-Backend:** All telemetry, DOM auditing, state introspection, and code generation run locally inside the browser tab. Zero data leaves your machine.
- **Persistent Multi-Layer Transport:** Resilient MAIN world runner -> ISOLATED content bridge -> chrome.storage.session pipeline so fuzzing telemetry survives SPA route transitions and page reloads.
- **Smart Geometry & Overlap Detection (elementsFromPoint):** Audits interactive elements for container overflows (LAYOUT_OVERFLOW) and real visual obstructions (UI_ELEMENT_OVERLAP) using hit-testing (document.elementsFromPoint), ignoring legitimate modals and overlays.
- **Framework & Store Introspection:** Extracts component ownership trees from React Fiber and Vue 3, and captures state mutation diffs from Redux and Pinia.
- **Context-Aware Fuzzer & Regional Edge Cases:** Boundary numeric/date values, Unicode emojis, long unbroken strings, SQL/XSS-like payloads, plus Kazakhstan (KZ) IIN/BIN invalid checksums and extended Cyrillic characters.
- **One-Click AI Prompts & E2E Test Export:** Copies structured bug reports for AI IDEs and exports clean TypeScript tests for Playwright (.spec.ts) and Cypress (.cy.ts).

## Installation & Local Build

1. Clone: git clone https://github.com/aliyevdamir777/ghost-qa-chaos.git
2. Build: npm install && node scripts/build.mjs
3. Open chrome://extensions/, enable Developer mode, click Load unpacked and select dist/

## Responsible Use

Use Ghost-QA Chaos strictly on local development environments, QA staging servers, or applications you own and have explicit permission to test.

## License

MIT License - see LICENSE for details.




