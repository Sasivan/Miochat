# S4C Recovery Report — Persistent Workspace Restoration & Browser Verification

**Date:** 2026-12-29
**Status:** **S4C Complete / Verified (with documented post-reset Stage 1–3 route-mount gaps; Stage 5 & 6 not started)**
**Workspace:** `/app/applet/workspace/libreai-workspace` (persistent storage; `/tmp` not used as primary workspace)
**Upstream Base:** Libre WebUI `v0.47.0` (`686b7ee98f1830c1c61d3c714f832732411e38b5`, Apache-2.0)

---

## 1. Preserved Assets

Verified intact prior to and after recovery:
- `/app/applet/docs/` — all prior stage reports, architecture docs, and roadmap preserved.
- `/app/applet/src/` — root applet files untouched.
- `/ms-playwright/chromium_headless_shell-1247/chrome-headless-shell-linux64/chrome-headless-shell` (`205126992` bytes, executable) preserved without downloading a duplicate browser binary.

---

## 2. Container Reset Discovery

Following the unexpected container reset before resuming S4C:
- Exact upstream `v0.47.0` (`686b7ee98f1830c1c61d3c714f832732411e38b5`) was restored into `/app/applet/workspace/libreai-workspace` with surviving workspace files overlaid.
- Root `package-lock.json` and `frontend/package.json` had reverted `monaco-editor@0.58.0` to stock `v0.47.0`.
- `backend/src/services/gateway/*`, `backend/src/routes/fusion.ts`, `plugins/nvidia.json`, `evaluations/`, and Stage 1–4B test scripts survived.
- Several upstream Stage 1–3 route-mount edits (`backend/src/routes/chat.ts`, `backend/src/routes/documents.ts`, `backend/src/routes/decisions.ts`, `backend/src/routes/evaluations.ts`, and `backend/src/index.ts` `/api/fusion/*` mount) had reverted to stock `v0.47.0`.

---

## 3. Exact Upstream Pin & Dependencies

- **Commit verified:** `git -C workspace/libreai-workspace rev-parse HEAD` → `686b7ee98f1830c1c61d3c714f832732411e38b5`.
- **Dependencies:** `npm ci` completed cleanly (`962` packages). Restored **`monaco-editor@0.58.0`** (MIT, exact) via `npm --prefix workspace/libreai-workspace install --workspace=frontend --save-exact monaco-editor@0.58.0 --no-audit --no-fund` (`added 5 packages in 8s`, exit `0`).
- **New dependencies beyond S4A:** `0`. Existing Playwright installation in the workspace was reused without installing or upgrading Playwright.

---

## 4. Surviving File Checksum

- `workspace/libreai-workspace/plugins/nvidia.json` SHA-256:
  `2abfdd0cf35790325b4df41089369215b3af28b553c528501efb863decbdf883`
  *(Note: differs from the pre-reset summary value; exact current on-disk checksum is recorded here.)*

---

## 5. Re-Applied S4A, S4B & Compose Hardening

All Stage 4B and Docker socket corrective controls were re-applied and verified:
- **6 standard/dev/GPU/external-Ollama Compose files socket-free:** `docker-compose.yml`, `docker-compose.dev.yml`, `docker-compose.gpu.yml`, `docker-compose.external-ollama.yml`, `docker-compose.dev.gpu.yml`, `docker-compose.dev.external-ollama.yml` — removed `docker.sock` volume mounts and `group_add`, defaulted `WORK_EXECUTION_ENABLED=${WORK_EXECUTION_ENABLED:-false}`, preserved GPU `deploy` and external-Ollama wiring.
- **Optional `docker-compose.socket-proxy.yml` hardened:** `WORK_EXECUTION_ENABLED=${WORK_EXECUTION_ENABLED:-false}`, `WORK_ISOLATION_MODE=${WORK_ISOLATION_MODE:-socket-proxy}`, `WORK_HOST_WORKSPACES_ENABLED=false`; proxy adds `init: true`, `security_opt: ['no-new-privileges:true']`, `pids_limit: 128`, `mem_limit: '256m'`, `EVENTS=0`, internal-only `docker-proxy` network.
- **Docs synced:** `docs/23-DOCKER.md`, `docs/26-ENVIRONMENT_VARIABLES.md`, `docs/33-WORKSPACES.md`, `docs/37-SYSTEM_MONITORING.md`.
- **Backend fixes:**
  - `backend/src/services/gateway/decisionRouting.ts`: replaced undefined `GatewayErrorCategory` with imported `ProviderErrorCategory`.
  - `backend/src/utils/dockerEndpoint.ts`: widened `isDefaultHostDockerSocket(value: string | undefined): boolean`.
- **Frontend sandbox & runtime hardening:**
  - `frontend/e2e/lib/mockApi.ts`: `/artifacts/sandbox` already synced with `backend/src/routes/artifacts.ts` (no `allow-popups`, `object-src 'none'`, `manifest-src 'none'`, `form-action 'none'`, `base-uri 'none'`, `MAX_ARTIFACT_HTML_CHARS`, nested `sandbox` + `referrerpolicy='no-referrer'`).
  - `frontend/src/utils/artifactRuntimeDocument.ts`: widened `isExternalUrl()` to `/^\s*(?:(?:https?|ftp|wss?|file):\/\/|\/\/|file:)/i`; stripped external and `javascript:`/`vbscript:`/`data:` `<form action>` attributes; replaced external/unsafe nested `<iframe>` elements with comment nodes while enforcing `sandbox=""` and `referrerpolicy="no-referrer"` on remaining nested iframes; kept `ARTIFACT_STORAGE_SHIM` `blocked` regex matching `artifactSecurity.test.ts`.
  - `frontend/src/components/ArtifactMonacoEditor.tsx`: fixed Monaco `0.58.0` delayed singleton DI race (see Section 8).

---

## 6. Stage 1–3 Baseline Test Audit (Post-Reset Snapshot)

No Stage 1–3 upstream route files were reconstructed during S4C recovery (out of scope for S4C). Exact measured results:

| Script | Result | Notes |
| :--- | :--- | :--- |
| `test-s1a-gemini-adapter.mjs` | `6/6` PASS | Exit `0` |
| `test-s1a-gemini.mjs` | `6/6` PASS | Exit `0` |
| `test-s1bc-providers.mjs` | `5/5` PASS | Exit `0` |
| `test-s1de-intelligence.mjs` | `3/3` PASS | Exit `0` |
| `test-s2a-chat-bridge.mjs` | `4/4` PASS | Exit `0` |
| `test-s2b-uploads.mjs` | `4/4` PASS | Exit `0` |
| `test-s2c-corrective.mjs` | `6/6` PASS | Exit `0` |
| `test-s2a-route-integration.mjs` | `7/12` (5 fail) | Upstream `routes/chat.ts` glue reverted by reset |
| `test-s2b-http-smoke.mjs` | `5/9` (4 fail) | Upstream `routes/documents.ts` upload/preview glue reverted by reset |
| `test-s2c-documents.mjs` | `12/13` (1 fail) | `/api/documents/processing/document` route missing |
| `test-s2d-media.mjs` | `9/10` (1 fail) | `/api/documents/processing/media` route missing |
| `test-s3ab-routing.mjs` | `6/8` (2 fail) | `routes/decisions.ts` / capability registry glue reverted by reset |
| `test-s3c-evaluations.mjs` | `7/8` (1 fail) | `/api/evaluations/harness/*` route missing |
| `test-s3d-fusion.mjs` | `11/12` (1 fail) | `backend/src/index.ts` `/api/fusion/*` mount missing |

All Stage 1–3 gateway service files and `backend/src/routes/fusion.ts` remain intact on disk for future restoration if requested.

---

## 7. Build, Lint & Unit Verification

| Check | Result | Timing |
| :--- | :--- | :--- |
| Backend `type-check && build && lint:strict` | **PASS** (exit `0`, `0` errors, `0` warnings) | — |
| `node --test scripts/test-s4b-work-isolation.mjs` | **12/12 PASS** (exit `0`) | `1018.63 ms` |
| Frontend `type-check && build && lint:strict` | **PASS** (exit `0`, `0` errors, `0` warnings) | build `10.38s` |
| Frontend artifact unit tests (`artifactEditor`, `artifactHtml`, `artifactParser`, `artifactSecurity`) | **22/22 PASS** (exit `0`) | `4648.52 ms` |

---

## 8. Real Bug Found & Fixed by Live Browser E2E: Monaco `0.58.0` Delayed Singleton DI

Running `s4c-app-canvas-monaco.spec.ts` in live Chromium surfaced a real runtime defect invisible to static builds and Node unit tests:
- **Root cause:** Vite/Rolldown bundled 4 `registerSingleton(..., Delayed)` calls from lazily imported language modes (`cssMode`, `htmlMode`, `jsonMode`, `tsMode`) into the shared lazy chunk `workers-*.js`: `ITreeViewsDnDService`, `ICodeLensCache`, `IOutlineModelService`, and `ISuggestMemoryService`. `ArtifactMonacoEditor.tsx` called `monaco.editor.setTheme(...)` on mount, triggering `StandaloneServices.initialize({})` before `workers-*.js` loaded. When `workers-*.js` arrived later, its `registerEditorContribution` calls registered, while its delayed singletons arrived after `StandaloneServices` had already snapshotted descriptors — throwing `UNKNOWN service ICodeLensCache`, `UNKNOWN service treeViewsDndService`, and `UNKNOWN service ISuggestMemories`.
- **Fix:** Statically pre-imported all 4 singleton modules in `frontend/src/components/ArtifactMonacoEditor.tsx` before `StandaloneServices.initialize()` runs:
  - `monaco-editor/editor/common/services/treeViewsDndService.js`
  - `monaco-editor/editor/contrib/codelens/browser/codeLensCache.js`
  - `monaco-editor/editor/contrib/documentSymbols/browser/outlineModel.js`
  - `monaco-editor/editor/contrib/suggest/browser/suggestMemory.js`
- **No error suppression, no disabled Monaco features.** Live Chromium confirmed zero DI errors and zero worker errors across JS, TS, JSON, HTML, and SVG.

---

## 9. S4C & Regression Playwright Verification (`PLAYWRIGHT_PORT=4173`, `--project=chromium --workers=1`)

| Suite | Result | Duration |
| :--- | :--- | :--- |
| `s4c-app-canvas-monaco.spec.ts` + `s4c-sandbox-security.spec.ts` | **9/9 PASS** | `1.3m` |
| `artifacts.spec.ts` + `auth.spec.ts` + `first-run-auth.spec.ts` + `tool-oauth.spec.ts` | **38/38 PASS** | `3.5m` |
| **Combined total** | **47/47 PASS** | — |

### S4C Specs Verified (9/9)
1. Zero Monaco chunks or workers load on `/login`.
2. Zero Monaco chunks or workers load on initial chat before opening Canvas.
3. Chat composer and file attachment input work cleanly.
4. Monaco mounts cleanly for JS, TS, JSON, HTML, and SVG with zero DI or worker errors.
5. Monaco editing lifecycle: unsaved badge/dot, invalid JSON warning, Preview↔Code draft persistence, Revert, valid JSON edit (`ControlOrMeta+a` + `Backspace` + `insertText` + `ControlOrMeta+s`), Apply reflected in Preview, Reset, and resize handle drag with `automaticLayout`.
6. `/api/artifacts/sandbox` route headers forbid `allow-popups` and enforce `object-src 'none'`, `manifest-src 'none'`, `form-action 'none'`, `base-uri 'none'`, `nosniff`, `no-referrer`, nested `sandbox`/`referrerpolicy`, and `MAX_ARTIFACT_HTML_CHARS`.
7. Hostile HTML artifact enforces opaque-origin isolation (`window.origin === 'null'`), blocks `parent.document`/`parent.localStorage`, blocks `window.open` popups (verified via both return value and Chromium `Blocked opening 'https://example.com/'` console log), strips `<base href>`, `<meta refresh>`, `<object>`, `<embed>`, external `<form action>`, `javascript:`/`_top` links, and external nested `<iframe>` (`#evil-nested`).
8. Hostile SVG strips scripts, `<foreignObject>`, `<!DOCTYPE svg>`/`<!ENTITY>`, `xml-stylesheet`, inline event handlers, and `javascript:` links under `sandbox=""` + `script-src 'none'`.
9. Editing hostile SVG markup inside Monaco and clicking Apply still enforces `sandbox=""` and sanitization.

*(Note: Test 7 initially failed on nested `outer.frameLocator(...)` chaining because Playwright requires `panel.frameLocator('iframe[title="Hostile Test"]').first().frameLocator('iframe[title="Artifact"]')` to descend into a frame's contentDocument.)*

---

## 10. Git Diff Summary & Remaining Limitations

`git -C workspace/libreai-workspace diff --stat` (tracked files): **`27 files changed, 749 insertions(+), 175 deletions(-)`**.

Remaining honest limitations:
1. **Stage 1–3 upstream route-mount gaps (post-reset):** 7 backend HTTP integration scripts still fail on missing upstream route-mount glue left behind by the container reset (listed in Section 6). Services and `routes/fusion.ts` are intact.
2. **Pre-existing Vite dev notice:** `[WebServer] Failed to resolve dependency: axios, present in client 'optimizeDeps.include'` (harmless upstream `v0.47.0` notice).
3. **Browser `Permissions-Policy` warning:** Chromium logs `Error with Permissions-Policy header: Unrecognized feature: 'bluetooth'.` from the upstream sandbox header in `backend/src/routes/artifacts.ts` and `mockApi.ts`.
4. **Live Docker daemon validation not run:** No Docker daemon/CLI is available in this container; Compose files were validated via `yaml.parse`.
5. **No live paid/Gemini API calls:** All verification used local mocked backends and ₹0-first open-source tooling.
6. **Stage 5 & Stage 6:** Not started.
