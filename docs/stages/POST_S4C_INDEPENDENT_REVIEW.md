# Post-S4C Independent Review — Stage 4 Closure & Stage 1–3 Recovery Audit

**Date:** 2026-12-29  
**Reviewed Workspace:** `/app/applet/workspace/libreai-workspace` (Libre WebUI `v0.47.0`, commit `686b7ee98f1830c1c61d3c714f832732411e38b5`, Apache-2.0)  
**Review Mode:** Read-only independent audit (zero source edits, zero silent repairs; Stage 5 & 6 not started)

---

## 1. S4C Acceptance Assessment

**Verdict: Conditional / BLOCKED for full Stage 4 closure.**

- **Frontend / Browser S4C (PASS):** The frontend workspace (`artifactEditor.ts`, `artifactHtml.ts`, `artifactRuntimeDocument.ts`, `ArtifactMonacoEditor.tsx`, `ArtifactSandboxFrame.tsx`, `ArtifactRenderer.tsx`, `ArtifactSlideOutPanel.tsx`, `mockApi.ts`, and both S4C Playwright specs) is intact, type-checks and lints cleanly with zero errors/warnings, passes `22/22` artifact unit tests (re-executed in this review), and matches the reported `9/9` S4C + `38/38` regression Chromium passes.
- **CRITICAL BLOCKER — Backend Source Integrity Regression (`Dec 29 09:59 UTC`):** Eight tracked core backend source files are currently **0 bytes (completely empty)** on disk, with `mtime = Dec 29 09:59 UTC` (after the S4C report snapshot at `09:57 UTC` and before this review began at `09:59:55 UTC`). Because of this truncation:
  - `npm --prefix workspace/libreai-workspace/backend run type-check` **FAILS (exit `2`)** with missing exports across `pluginService.ts`, `pluginDefinitionTrust.ts`, etc.
  - `backend/dist/` (`Dec 29 09:34–09:35 UTC`) is **stale** — it was compiled before the `09:59 UTC` truncation, which is why `test-s4b-work-isolation.mjs` still passed `12/12` by importing `backend/dist/`.
  - **Root cause of the discrepancy between `S4C_RECOVERY_REPORT.md` (`27 files changed, 749 insertions(+), 175 deletions(-)`) and current `git diff --stat` (`35 files changed, 749 insertions(+), 8609 deletions(-)`):** exact delta of **`8` files / `8,434` deleted lines**.
- **CRITICAL — `plugins/nvidia.json` Trust Anchor Mismatch:** The surviving `plugins/nvidia.json` does not match the fingerprint documented in `STAGE_2_REPORT.md` even after canonical JSON hashing:
  - Raw file SHA-256: `2abfdd0cf35790325b4df41089369215b3af28b553c528501efb863decbdf883`
  - Canonical definition fingerprint (matching `getPluginDefinitionFingerprint()`): `fcafa680d983d4d23adb95dc8e897b5cb73ad308cbe11b1e1113a8f26cc789df`
  - `STAGE_2_REPORT.md` documented anchor: `7f12df082bab9da44a1805bf1369d7693cec6b2acd87c7d83b139daa626230eb`

Stage 4 cannot be closed cleanly until the 8 truncated backend files are restored from `HEAD` and re-verified with a fresh backend `type-check && build && lint:strict` (and Stage 1–3 route-mount batches are authorized separately).

---

## 2. Test Evidence & Reproducibility (Freshly Executed vs. Historical)

| Verification Check | Freshly Executed in This Review? | Exact Result | Notes |
| :--- | :--- | :--- | :--- |
| Upstream commit (`git rev-parse HEAD`) | **Yes** | `686b7ee98f1830c1c61d3c714f832732411e38b5` | Detached `HEAD` (`* (no branch)`). |
| Root applet `compile_applet` | **Yes** | **PASS** | `Build succeeded - the applet is compiled`. |
| Root applet `lint_applet` | **Yes** | **PASS** | `tsc --noEmit` exit `0`. |
| Frontend `type-check && lint:strict` | **Yes** | **PASS** (exit `0`, `0` errors, `0` warnings) | Covers `src/ dev/ e2e/ playwright.config.ts`. |
| Frontend artifact unit tests (4 suites) | **Yes** | **22/22 PASS** (`5809.84 ms`, exit `0`) | `artifactEditor`, `artifactHtml`, `artifactParser`, `artifactSecurity`. |
| Backend `type-check` (`tsc --noEmit`) | **Yes** | **FAIL (exit `2`)** | Fails on 8 zero-byte backend source files (`09:59 UTC`). |
| `scripts/test-s4b-work-isolation.mjs` | **Yes** | **12/12 PASS** (`2088.15 ms`, exit `0`) | Imports 5 modules from stale `backend/dist/` (`09:34–09:35 UTC`); reads `backend/src/routes/artifacts.ts` from source. |
| Stage 1–2 unit scripts (7 files) | **Yes** | **34/34 PASS** (all exit `0`) | `s1a-gemini-adapter` `6/6`, `s1a-gemini` `6/6`, `s1bc-providers` `5/5`, `s1de-intelligence` `3/3`, `s2a-chat-bridge` `4/4`, `s2b-uploads` `4/4`, `s2c-corrective` `6/6`. |
| Stage 2–3 HTTP integration scripts (7 files) | **Yes** | **57/72 PASS (15 FAIL)** | Exact failures listed in Section 5; executed against stale `backend/dist/`. |
| Frontend `build` (`vite build`) | Prior turn (`09:55–09:57 UTC`) | Reported PASS (`10.38s`, exit `0`) | No `frontend/src` changes since `09:50 UTC` verified via `find -newermt`. Not re-run to avoid dist churn. |
| Playwright S4C (`9/9`) & regression (`38/38`) | Prior turn (`09:50–09:55 UTC`) | Reported **47/47 PASS** | Scratch logs (`s4c-*.log`) were removed during S4C cleanup; no edits to `frontend/src` or `frontend/e2e` occurred after `09:50 UTC`. Should be re-run after backend restoration against the live backend where feasible. |

---

## 3. Security Review Findings

### 3.1 Safeguards Verified

| Area | File(s) | Verified Protection |
| :--- | :--- | :--- |
| Opaque-origin artifact iframe | `ArtifactSandboxFrame.tsx`, `artifactHtml.ts`, `backend/src/routes/artifacts.ts` | Never combines `allow-scripts` with `allow-same-origin`; `allow-popups` and `allow-top-navigation` omitted; `referrerPolicy='no-referrer'` enforced on HTML and SVG preview iframes (`ArtifactRenderer.tsx`, `ArtifactSandboxFrame.tsx`, `ArtifactSlideOutPanel.tsx`). |
| Strict sandbox CSP & headers | `backend/src/routes/artifacts.ts`, `frontend/e2e/lib/mockApi.ts` | Both set `default-src 'none'`, `object-src 'none'`, `manifest-src 'none'`, `form-action 'none'`, `base-uri 'none'`, `frame-src blob: data:`, `child-src blob: data:`, `worker-src blob:`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `MAX_ARTIFACT_HTML_CHARS = 10 * 1024 * 1024`, and nested `sandbox` + `referrerpolicy='no-referrer'`. `mockApi.ts` line 1620 (`/work/preview`) also omits `allow-popups`. |
| SVG isolation & sanitization | `artifactHtml.ts`, `ArtifactRenderer.tsx`, `ArtifactSlideOutPanel.tsx` | Separate SVG document with `sandbox=""`, `script-src 'none'`, `object-src 'none'`, strips `<!DOCTYPE>`, `<!ENTITY>`, non-XML PIs, dangerous tags (4-pass bounded loop), inline `on*` handlers, and non-fragment/non-raster-data URLs after numeric entity decoding and control-char stripping. |
| Default Compose socket isolation | `docker-compose.{yml,dev.yml,gpu.yml,external-ollama.yml,dev.gpu.yml,dev.external-ollama.yml}` | All 6 default/dev/GPU/external-Ollama Compose files are free of `/var/run/docker.sock` and `group_add`, and default `WORK_EXECUTION_ENABLED=${WORK_EXECUTION_ENABLED:-false}`. |
| Optional socket-proxy isolation | `docker-compose.socket-proxy.yml` | App container has no socket mount; proxy runs on internal-only `docker-proxy` network with `EVENTS=0`, `init: true`, `no-new-privileges:true`, `pids_limit: 128`, `mem_limit: 256m`, `WORK_EXECUTION_ENABLED=false` default, `WORK_HOST_WORKSPACES_ENABLED=false`. |
| Monaco offline hygiene | `ArtifactMonacoEditor.tsx` | Sets `enableSchemaRequest: false` on JSON diagnostics (prevents external schema fetches). |
| Fusion route security (unmounted) | `backend/src/routes/fusion.ts` | Router applies `rateLimit` (60/min) + `authenticate`, enforces `actorId(req)`, handles `x-fusion-depth` / `x-fusion-origin` anti-recursion headers, and validates single-use opt-in fields — ready to mount once `backend/src/index.ts` is restored. |

### 3.2 Defense-in-Depth Gaps & Security Notes

| Severity | Area | File / Line | Finding | Impact |
| :--- | :--- | :--- | :--- | :--- |
| **Critical** | Source integrity / buildability | `backend/src/{index.ts,routes/{chat,decisions,documents,evaluations}.ts,services/{pluginService,pluginCapabilityRegistryService}.ts,utils/pluginDefinitionTrust.ts}` | All 8 tracked files are 0 bytes (`Dec 29 09:59 UTC`). | Backend cannot compile from source; S2B upload/preview hardening and S4B/Stage 3 trust anchors are missing from source. |
| **High** | Dependency advisory (upstream) | `package-lock.json` (`es-toolkit`) | `npm audit --omit=dev` flags `es-toolkit >=1.26.0 <1.53.1` (`compat` `template` compiles attacker-controlled options into executable source). | Pre-existing upstream `v0.47.0` transitive dependency; not introduced by S4A–S4C. Evaluate upgrade separately. |
| **Medium** | Plugin trust anchor | `plugins/nvidia.json` | Canonical definition fingerprint `fcafa680...` ≠ `STAGE_2_REPORT.md` anchor `7f12df08...`. | Activating `nvidia` will fail trust verification unless the final reviewed `plugins/nvidia.json` is hashed into `pluginDefinitionTrust.ts`. |
| **Low** | URL / control-char obfuscation in HTML rewriter | `frontend/src/utils/artifactRuntimeDocument.ts:169,344–364` | `isExternalUrl()` uses `/^\s*(?:(?:https?|ftp|wss?|file):\/\/|\/\/|file:)/i` and `form[action]` / `a[href]` scheme regexes do not strip embedded ASCII control/tab/newline characters (`[\s\p{Cc}]+`), unlike `sanitizeSvgMarkup()`. | CSP (`default-src 'none'`, `form-action 'none'`, `frame-src blob: data:`) and `sandbox` still block network/form/popup escape in Chromium, so this is defense-in-depth hardening. |
| **Low** | Unchecked HTML sinks in rewriter | `frontend/src/utils/artifactRuntimeDocument.ts:344–364` | `rewriteGeneratedHtml()` does not strip `button[formaction]` / `input[formaction]`, inline SVG `xlink:href` inside HTML documents, `<iframe src="blob:...">`, or legacy `<frame>`/`<frameset>`, and `ARTIFACT_STORAGE_SHIM` `blocked` regex (line 134) remains narrower than `isExternalUrl()`. | Mitigated at runtime by `form-action 'none'`, `sandbox=""` on nested iframes, and `default-src 'none'`. Should be tightened with matching `artifactSecurity.test.ts` updates. |
| **Low** | Minor CSP / header drift | `backend/src/routes/artifacts.ts` vs `frontend/e2e/lib/mockApi.ts` | Production includes `file:` + `CORS_ORIGIN` in `frame-ancestors` and removes `X-Frame-Options` / `Origin-Agent-Cluster`; mock uses `APP_ORIGINS` only. Both emit `bluetooth=()` in `Permissions-Policy`, causing a harmless Chromium unrecognized-feature warning. | No relaxation of `allow-popups`, `object-src`, `manifest-src`, `form-action`, or `base-uri`. |
| **Low** | Non-default opt-in Docker overlays | `docker-compose.team.work.yml`, `deploy/private/docker-compose.{work-proxy,work,watchtower}.yml` | Separate opt-in overlays still mount `/var/run/docker.sock` (proxy `:ro` or direct on legacy `work.yml` / `watchtower.yml`). | Outside the 6 default Compose files; keep clearly labeled as opt-in and non-VM-equivalent. |
| **Low** | Dependency advisory (upstream) | `package-lock.json` (`hono`) | `npm audit --omit=dev` flags `hono <4.13.26` (AWS Lambda `Host` header path confusion). | Pre-existing upstream transitive dependency; low relevance to self-hosted Express server. |

---

## 4. Monaco Root-Cause & Fix Assessment

- **Root Cause (Confirmed):** In `frontend/src/components/ArtifactMonacoEditor.tsx`, `monaco.editor.setTheme(...)` runs on mount and triggers `StandaloneServices.initialize({})`, snapshotting singleton descriptors once. Vite/Rolldown placed 4 `registerSingleton(..., Delayed)` calls pulled in by lazily imported language modes (`cssMode`, `htmlMode`, `jsonMode`, `tsMode`) into the shared lazy chunk `workers-*.js` (`ITreeViewsDnDService`, `ICodeLensCache`, `IOutlineModelService`, `ISuggestMemoryService`). When `workers-*.js` loaded later, its contributions registered while its delayed singletons arrived too late, throwing `UNKNOWN service` errors in Chromium.
- **Fix Verified:** Lines 26–29 of `ArtifactMonacoEditor.tsx` statically import all 4 modules before `StandaloneServices.initialize()` executes:
  - `monaco-editor/editor/common/services/treeViewsDndService.js`
  - `monaco-editor/editor/contrib/codelens/browser/codeLensCache.js`
  - `monaco-editor/editor/contrib/documentSymbols/browser/outlineModel.js`
  - `monaco-editor/editor/contrib/suggest/browser/suggestMemory.js`
- **Assessment:** Clean, genuine root-cause fix — **no error suppression**, **no disabled Monaco features**, lazy chunk boundary preserved (`22/22` unit tests verify zero Monaco in `index.html`).
- **Residual watch item (Low):** Importing internal `monaco-editor/editor/...` subpath files couples to Monaco `0.58.0` layout; re-run `s4c-app-canvas-monaco.spec.ts` whenever upgrading Monaco or enabling additional language features.

---

## 5. Stage 1–3 Route-Mount & Recovery Integrity Audit Matrix

*(Distinguishing **Source Truncated (0 B)**, **Stale `dist/` (missing Stage 1–3 glue)**, and **Intact Service Modules**.)*

| Substage | Accepted Report Baseline | `gateway/` / New Service Files | Upstream Route / Glue File Status (`backend/src/` right now) | Stale `backend/dist/` (`09:34 UTC`) | Current Re-Run Result | Gap Classification |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **S1A** (Gemini) | `PARTIAL` (`6/6` + `6/6` mocked) | `adapters.ts`, `contract.ts`, `ssrfGuard.ts` **INTACT** | `pluginDefinitionTrust.ts` **0 B** (not required for Gemini unit test; `gemini` anchor is in `HEAD`) | Stock `v0.47.0` | `6/6` + `6/6` **PASS** | Source truncated (restore `HEAD`) |
| **S1B** (NVIDIA NIM) | `PARTIAL` (`2/2` mocked) | `plugins/nvidia.json` **INTACT** (fingerprint mismatch vs Stage 2 report!) | `pluginDefinitionTrust.ts` **0 B**; no `nvidia` trust anchor in `dist/` | Stock `v0.47.0` (no `nvidia` anchor) | `test-s1bc-providers.mjs` `5/5` **PASS** | Missing trust anchor + fingerprint mismatch |
| **S1C** (Contract / SSRF) | `PASS` (`3/3` mocked) | `contract.ts`, `ssrfGuard.ts`, `adapters.ts` **INTACT** | N/A (library module) | N/A | Covered in `test-s1bc-providers.mjs` `5/5` **PASS** | Intact |
| **S1D** (Capability Registry) | `PASS` (`1/1`) | `capabilityRegistry.ts` **INTACT** | N/A | N/A | Covered in `test-s1de-intelligence.mjs` `3/3` **PASS** | Intact |
| **S1E** (Benchmark / Router) | `PASS` (`2/2`) | `benchmark.ts`, `router.ts` **INTACT** | N/A | N/A | Covered in `test-s1de-intelligence.mjs` `3/3` **PASS** | Intact |
| **S2A** (Chat Route Integration) | `PASS` (`4/4` unit, `12/12` HTTP) | `chatBridge.ts`, `chatRouteAdapter.ts` **INTACT** | `routes/chat.ts` **0 B**; `services/pluginService.ts` **0 B** | Stock `v0.47.0` (0 hits for `tryExecuteGatewayChat`, `withGatewayRouteTurnLock`, `getGatewayPluginContext`) | Unit `4/4` **PASS**; HTTP **`7/12` (5 fail: #3, #5, #6, #10, #11)** | **Source truncated + missing registration/glue** |
| **S2B** (Uploads & Safe Previews) | `PASS` (`4/4` unit, `9/9` HTTP) | `uploadGuard.ts` **INTACT** | `routes/documents.ts` **0 B** | Stock `v0.47.0` (0 hits for `uploadGuard`, `getSafePreviewHeaders`) | Unit `4/4` **PASS**; HTTP **`5/9` (4 fail: #1, #4, #5, #7)** | **Source truncated + missing registration/glue** |
| **S2C** (Document Intelligence) | `PASS` (`13/13` + `6/6` corrective) | `documentIntelligence.ts`, `processingJobs.ts` **INTACT** | `routes/documents.ts` **0 B** | Stock `v0.47.0` (missing `/api/documents/processing/*`) | Corrective `6/6` **PASS**; `s2c-documents` **`12/13` (fail #13: `POST /api/documents/processing/document`)** | **Source truncated + missing route registration** |
| **S2D** (Media Intelligence) | `PARTIAL` (`10/10`) | `mediaIntelligence.ts`, `processingJobs.ts` **INTACT** | `routes/documents.ts` **0 B** | Stock `v0.47.0` (missing `/api/documents/processing/media`) | `s2d-media` **`9/10` (fail #10: `POST /api/documents/processing/media`)** | **Source truncated + missing route registration** |
| **S3A** (Model Intelligence) | `PASS` | `modelIntelligence.ts` **INTACT** | `services/pluginCapabilityRegistryService.ts` **0 B** | Stock `v0.47.0` (missing `getModelCapabilityRecords`) | Fails inside `test-s3ab-routing.mjs` Area 3 | **Source truncated + missing bridge** |
| **S3B** (Decision Routing) | `PASS with limitations` (`8/8`) | `decisionRouting.ts` **INTACT** (uses `ProviderErrorCategory`) | `routes/decisions.ts` **0 B** | Stock `v0.47.0` (missing `/capabilities`, `/route`, `/route/fallback`) | **`6/8` (fail #3 Area 3, #8 Area 7 HTTP)** | **Source truncated + missing route registration** |
| **S3C** (Eval Harness) | `PASS with limitations` (`8/8`) | `evaluationHarness.ts`, `evaluations/promptfoo/*` **INTACT** | `routes/evaluations.ts` **0 B** | Stock `v0.47.0` (missing `/api/evaluations/harness/*`) | **`7/8` (fail #8 Area 8 HTTP)** | **Source truncated + missing route registration** |
| **S3D** (Opt-In Fusion) | `PASS with limitations` (`12/12`) | `fusion.ts` **INTACT** + `routes/fusion.ts` **INTACT** | `backend/src/index.ts` **0 B** | Stock `v0.47.0` (missing `app.use('/api/fusion', fusionRoutes)`) | **`11/12` (fail #12 Area 11 HTTP: expected `401`)** | **Source truncated + missing mount in `index.ts`** |

*(Auth/middleware note: `routes/fusion.ts` itself properly enforces `rateLimit` + `authenticate` + `actorId(req)`. The other 4 Stage 2–3 route files cannot be audited for active middleware/auth until restored from `HEAD` and re-wired.)*

---

## 6. Missing or Unreachable Functionality

1. **Uncompilable backend source (urgent):** All 8 zero-byte files in `backend/src/` break `tsc` and prevent rebuilding `backend/dist/`.
2. **Implemented in `gateway/` & `routes/fusion.ts` but unreachable via HTTP:**
   - **S2A:** `tryExecuteGatewayChat`, `withGatewayRouteTurnLock`, `stopGatewaySession`, `getGatewayPluginContext` (`POST /api/chat/sessions/:id/generate`, `/generate/stream`, `/cancel`).
   - **S2B:** `validateUploadedFile`, `UploadValidationError` (`413`/`415`), session-ownership check (`404`), `getSafePreviewHeaders` (`GET /api/documents/:id/source`).
   - **S2C / S2D:** `GET /api/documents/processing/capabilities`, `POST /api/documents/processing/document`, `POST /api/documents/processing/media`, `GET /api/documents/processing/jobs/:jobId`, `POST /api/documents/processing/jobs/:jobId/cancel`.
   - **S3A:** `getModelCapabilityRecords` / `getModelCapabilityRecord` bridge on `PluginCapabilityRegistryService`.
   - **S3B:** `GET /api/decisions/capabilities`, `POST /api/decisions/route`, `POST /api/decisions/route/fallback`.
   - **S3C:** `GET/POST/PUT /api/evaluations/harness/{cli,fixtures,run,runs,runs/:runId,baselines,baselines/:baselineKey,compare}`.
   - **S3D:** `app.use('/api/fusion', fusionRoutes)` mount for all 6 `/api/fusion/*` endpoints.
   - **S1B:** `nvidia` entry in `BUNDLED_PLUGIN_DEFINITION_FINGERPRINTS` (must match canonical hash of final reviewed `plugins/nvidia.json`).
3. **Intact and reachable in frontend/docs/Compose:** All Stage 4A/4B/4C frontend files, `artifactRuntimeDocument.ts`, `ArtifactMonacoEditor.tsx`, `backend/src/routes/artifacts.ts`, `workIsolationGuard.ts`, `workRuntimeDriver.ts`, `systemDiagnosticsService.ts`, `dockerEndpoint.ts`, and all 7 audited Compose files.
4. **Upstream `HEAD` check (no duplicate route mounts):** `git show HEAD:backend/src/index.ts` lists 36 unique `/api/*` mounts (only `/api/auth` mounts 3 complementary middleware/routers as designed).

---

## 7. Severity & Recommended Corrective Batches

No repairs were applied during this audit. Recommended authorization order:

| Batch | Priority | Scope | Exit Verification |
| :--- | :--- | :--- | :--- |
| **Batch R1 (Critical — Unblock Build)** | **P0** | Restore all 8 zero-byte tracked backend files from exact `HEAD` (`686b7ee98f1830c1c61d3c714f832732411e38b5`) — zero feature edits yet. | `backend` `type-check && build && lint:strict` PASS (`0/0`); `test-s4b-work-isolation.mjs` `12/12` PASS against freshly built `dist/`. |
| **Batch R2 (Stage 1B + Stage 2 Glue)** | **P1** | Re-apply `S1B` (`nvidia` trust anchor using reviewed canonical hash), `S2A` (`chat.ts`, `pluginService.ts`), `S2B` (`documents.ts` upload/preview guards), `S2C`/`S2D` (`/api/documents/processing/*` routes). | `s1bc` `5/5`, `s2a-route-integration` `12/12`, `s2b-http-smoke` `9/9`, `s2c-documents` `13/13`, `s2d-media` `10/10` PASS. |
| **Batch R3 (Stage 3 Glue)** | **P1** | Re-apply `S3A` (`pluginCapabilityRegistryService.ts`), `S3B` (`routes/decisions.ts`), `S3C` (`routes/evaluations.ts`), `S3D` (2-line `/api/fusion` mount in `backend/src/index.ts`). | `s3ab-routing` `8/8`, `s3c-evaluations` `8/8`, `s3d-fusion` `12/12` PASS + `backend` `type-check/build/lint:strict` PASS. |
| **Batch R4 (Optional Security Polish)** | **P2** | Normalize `[\s\p{Cc}]+` in `artifactRuntimeDocument.ts` URL/scheme checks, strip `formaction` & inline-SVG `xlink:href` in HTML, widen `ARTIFACT_STORAGE_SHIM` `blocked` regex (update `artifactSecurity.test.ts`), optionally remove unrecognized `bluetooth=()` from `Permissions-Policy`. | `artifactSecurity.test.ts` + full `22/22`, S4C Playwright `9/9` PASS. |
| **Batch R5 (Optional Upstream Audit Triage)** | **P3** | Investigate upgrading `es-toolkit` (`high` advisory) and `hono` (`low` advisory) without breaking `v0.47.0` compatibility. | `npm audit --omit=dev` clean or documented risk acceptance. |

---

## 8. Exact Files & Original Substage IDs Affected

- **Zero-byte backend files (`Dec 29 09:59 UTC`):**
  - `backend/src/index.ts` (`S3D`)
  - `backend/src/routes/chat.ts` (`S2A`)
  - `backend/src/routes/documents.ts` (`S2B`, `S2C`, `S2D`)
  - `backend/src/routes/decisions.ts` (`S3B`)
  - `backend/src/routes/evaluations.ts` (`S3C`)
  - `backend/src/services/pluginCapabilityRegistryService.ts` (`S3A`)
  - `backend/src/services/pluginService.ts` (`S2A`)
  - `backend/src/utils/pluginDefinitionTrust.ts` (`S1B`)
- **Trust anchor mismatch:** `plugins/nvidia.json` (`S1B`)
- **Defense-in-depth hardening candidates (Batch R4):** `frontend/src/utils/artifactRuntimeDocument.ts`, `frontend/src/utils/artifactSecurity.test.ts`, `backend/src/routes/artifacts.ts`, `frontend/e2e/lib/mockApi.ts` (`S4B`/`S4C`)

---

## 9. Dependency & License Impact

- **`frontend/package.json`:** exactly `+1` line added (`"monaco-editor": "0.58.0"`, **MIT**).
- **`package.json` / `backend/package.json`:** `0` diff.
- **`package-lock.json`:** `+46` lines (for `monaco-editor@0.58.0`).
- **Playwright:** no runtime dependency added; existing Chromium binary at `/ms-playwright/chromium_headless_shell-1247/chrome-headless-shell-linux64/chrome-headless-shell` reused.
- **Read-only `npm audit --omit=dev`:** `2` pre-existing upstream advisories (`es-toolkit` high, `hono` low; `0` critical, `0` moderate).

---

## 10. Updated Roadmap Recommendation

1. **Do NOT start Stage 5 or Stage 6 yet.**
2. **Hold Stage 4 final sign-off open** until **Batch R1** restores the 8 truncated backend source files and `backend` compiles cleanly against the exact same source tree verified in S4B/S4C.
3. **Track Stage 1–3 as `Services Intact / Route-Mount Restoration Pending`** until **Batches R2 and R3** pass their live HTTP suites cleanly against the freshly rebuilt `backend/dist/`.
4. Keep **Batch R4** (artifact HTML rewriter polish) and **Batch R5** (upstream `es-toolkit`/`hono` triage) explicitly scoped and optional.

**STOP — awaiting explicit review and authorization before implementing any corrective batch.**
