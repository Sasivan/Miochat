# Stage 1 — UI Acceptance Report

**Verification environment:** Linux build container (Node.js v22.24.0)  
**Independent verifier:** ORCA (Windows 11 — pending handoff after user push)

## Gate Results

| Check                       | Command                                                                                          | Result  | Notes                                                                                                      |
| --------------------------- | ------------------------------------------------------------------------------------------------ | ------- | ---------------------------------------------------------------------------------------------------------- |
| Frontend type-check         | `npm run type-check --workspace=frontend`                                                        | PASS    | 0 errors (`tsc --noEmit` + `tsconfig.node.json`)                                                           |
| Backend type-check          | `npm run type-check --workspace=backend`                                                         | PASS    | 0 errors                                                                                                   |
| Frontend lint               | `npm run lint:frontend`                                                                          | PASS    | 0 errors (resolved `react-hooks/refs` in `ModelSelector.tsx`)                                              |
| Frontend unit tests         | `npm run test:unit --workspace=frontend`                                                         | PASS    | `365/365` passed (includes `modelCapabilities.test.ts` and `workTranslations.test.ts`)                     |
| Capability contracts        | `node --test scripts/test-capability-contracts.mjs scripts/test-global-capability-contracts.mjs` | PASS    | `9/9` passed                                                                                               |
| Full production build       | `npm run build`                                                                                  | PASS    | Frontend (`vite build`) + Backend (`tsc`) succeeded                                                        |
| Prettier formatting         | `npm run format:check`                                                                           | PASS    | All matched files formatted                                                                                |
| Live Playwright screenshots | `chromium.launch()`                                                                              | NOT RUN | Chromium binary `chromium_headless_shell-1260` is not installed in `/ms-playwright/` inside this container |
| Git commit / push           | `git status` / `git push`                                                                        | NOT RUN | `.git` directory is absent inside `/app/applet`; cannot create or push commits here                        |

## Stage 1 Subtask Status

| Subtask                                                   | Status       | Notes                                                                                        |
| --------------------------------------------------------- | ------------ | -------------------------------------------------------------------------------------------- |
| 1A — Homepage, Sidebar, Tab Bar, ChatInput                | IMPLEMENTED  | Verified via type-check, lint, unit tests, and build; visual verification pending ORCA       |
| 1B — Unified `/models` Workspace & IA                     | IMPLEMENTED  | Lazy `/models` route added in auth & no-auth trees; no duplicate `/images` route             |
| 1C — ModelSelector Execution Modes, Filters & Detail View | IMPLEMENTED  | Strictly metadata-backed; open-weight never labeled free hosted inference                    |
| 1D — Images Workspace Restoration (`/gallery`)            | IMPLEMENTED  | Generate / Understand / Edit / History tabs, honest diagnostics, ComfyUI setup guide         |
| 1E — Settings Deep-Link Event (`libre:open-settings`)     | IMPLEMENTED  | Jumps cleanly to `plugins`, `image-gen`, `models`, `documents`                               |
| 1F — i18n (25 locales) & Responsive/RTL CSS               | IMPLEMENTED  | All 25 locale JSON files synced; logical CSS (`ms-`, `me-`, `ps-`, `pe-`, `text-start`) used |
| Live Browser Screenshots                                  | PENDING ORCA | See `docs/STAGE_1_SCREENSHOT_INDEX.md`                                                       |
| Git Push & Exact SHA                                      | PENDING USER | See `docs/STAGE_1_GITHUB_HANDOFF.md`                                                         |

## Known Defects / Follow-ups

1. **No live Chromium binary in build container** — Run Playwright visual checks on Windows 11 after syncing (`1440×900`, `1280×800`, `768×1024`, `390×844`, `375×812`).
2. **Non-English locales received English fallback strings for new Stage 1 keys** — All 25 JSON files maintain complete key and interpolation parity; native translations can be refined in a follow-up localization pass.
3. **Full `test:package` and `test:e2e`** — Not run in this turn; execute on Windows during ORCA acceptance.
