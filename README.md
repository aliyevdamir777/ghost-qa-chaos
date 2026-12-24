# Ghost-QA Chaos v3.0 — Closed-Loop UI Self-Healing Agent

**Ghost-QA Chaos** is a zero-token, client-side Chrome Extension (Manifest V3) that autonomously fuzzes web interfaces, detects layout collisions and runtime crashes, minimizes reproduction paths via **Zeller's Delta Debugging (`ddmin`)**, and generates one-click **AI Fix Prompts** + deterministic **Playwright `.spec.ts`** regression tests for **Cursor, Windsurf, Claude Code, and JetBrains WebStorm/Junie**.

## Closed-Loop Architecture (3 Stages)

1. **Attack & Detect (`MAIN` World Chaos Engine)**
   - Context-aware edge-case fuzzing (Unicode/emoji overflow, SQL/XSS strings, negative numbers, invalid dates/IDs).
   - **Hit-Tested Layout Audit** via `document.elementsFromPoint()` (catches real element overlaps and horizontal overflows while ignoring legitimate modals).
   - **120-Node React Fiber & Vue 3 Inspector** (`source_mapper.js`) extracting component chains, `_debugSource` (`fileName:lineNumber`), and computed CSS snapshots.
   - **Safe Mode Guard** preventing accidental navigation or destructive actions (`delete`, `logout`).

2. **Delta Minimize (`ddmin` Orchestrator)**
   - Static pruning followed by Zeller's binary Delta Debugging across tab reloads with `localStorage` state restoration—compressing noisy 15-step fuzz logs down to the minimal 1–3 steps that reproduce the exact defect.

3. **Self-Heal & Verify**
   - **Copy AI Fix Prompt:** Generates a structured ticket with exact component/line location, computed CSS diff, Pinia/Redux state diff, minimal repro steps, and a Playwright test.
   - **Verify Fix in Tab:** Replays the minimal reproduction path after you apply the patch in your IDE and verifies `0 defects`.

## Quick Installation (Chrome Developer Mode)

1. Clone the repository and build:
   ```bash
   npm install
   npm run build
   ```
2. Open `chrome://extensions` in Google Chrome and enable **Developer mode**.
3. Click **Load unpacked** and select the generated `dist/` folder.
4. *(Optional)* Enable **Allow access to file URLs** in extension details to test on local HTML files like `public/buggy_demo.html`.

## License

MIT
