# Consolidated Recovery Report — R1 Validation + R2 & R3 Route-Wiring Recovery

**Project:** Self-Hosted AI Workspace based on Libre WebUI `v0.47.0`  
**Pinned Upstream Commit:** `686b7ee98f1830c1c61d3c714f832732411e38b5` (Apache-2.0)  
**Workspace:** `/app/applet/workspace/libreai-workspace` (detached `HEAD` at `686b7ee98f1830c1c61d3c714f832732411e38b5`, tag `v0.47.0`)  
**Stop Gate Status:** **Consolidated R2 + R3 Complete — Stopped Pending Operator Review & Authorization (Next: `nvidia.json` trust-anchor sign-off / optional R4 & R5)**

---

## 1. Part A — R1 Validation & Re-Zeroing Incident Note

Before editing, all eight previously zero-byte backend source files were inspected and compared against `686b7ee98f1830c1c61d3c714f832732411e38b5`:

- **Incident observed on resume:** At container resume (`Dec 29 10:10 UTC`), the exact same 8 files (`backend/src/index.ts`, `routes/{chat,decisions,documents,evaluations}.ts`, `services/{pluginService,pluginCapabilityRegistryService}.ts`, `utils/pluginDefinitionTrust.ts`) were again observed at `0` bytes while `backend/src/services/gateway/*` (17 files), `backend/src/routes/fusion.ts`, frontend, Compose hardening, manifests, and lockfiles remained intact.
- **Zero other zero-byte files** were found in `workspace/libreai-workspace/backend/src` or `frontend/src`.
- **Action taken:** Restored all 8 files verbatim from `686b7ee98f1830c1c61d3c714f832732411e38b5` via `git checkout 686b7ee98f1830c1c61d3c714f832732411e38b5 -- ...`, confirming exact line counts and clean `git diff --stat` (`27 files changed, 749 insertions(+), 175 deletions(-)` prior to R2+R3 edits).
- **Pre-R1 checkpoint commit preserved:** `0435c49214eb517a552ec5ac369ee90804cbd2df` (stash object confirmed present).
- **Preserved untouched:** `backend/src/services/gateway/*`, `backend/src/routes/fusion.ts`, `plugins/nvidia.json`, `backend/src/utils/pluginDefinitionTrust.ts`, all 6 socket-free Compose files + hardened `docker-compose.socket-proxy.yml`, all Stage 4 frontend/E2E files, `package.json`, and `package-lock.json`.

---

## 2. Substage Status Matrix (Current Post-R2+R3 State)

| Substage | Scope | Status | Verification Evidence (Fresh `backend/dist/`) |
| --- | --- | --- | --- |
| **S1A** | Gemini adapter & protocol | **PASS (mocked)** | `test-s1a-gemini-adapter.mjs` `6/6`, `test-s1a-gemini.mjs` `6/6`, live HTTP Gemini paths in `test-s2a-route-integration.mjs` Tests #2–#9 (`PASS`). Live paid Gemini API **NOT TESTED** (₹0-first). |
| **S1B** | NVIDIA NIM provider & trust anchor | **BLOCKED (trust anchor)** | `test-s1bc-providers.mjs` NVIDIA unit tests `2/2 PASS`, **but** `plugins/nvidia.json` activation over HTTP is intentionally blocked (`test-s2a-route-integration.mjs` Test #10 `500 !== 200`). See Section 4. |
| **S1C** | Generic OpenAI-compatible contract & SSRF guard | **PASS (mocked)** | `test-s1bc-providers.mjs` `5/5`, live HTTP `mock-openai` in `test-s2a-route-integration.mjs` Test #11 (`PASS`). |
| **S1D** | Evidence-based capability registry | **PASS** | `test-s1de-intelligence.mjs` (`3/3` combined with S1E). |
| **S1E** | Deterministic benchmark & explainable router | **PASS** | `test-s1de-intelligence.mjs` (`3/3`). |
| **S2A** | Chat engine bridge & `routes/chat.ts` wiring | **PARTIAL** | `test-s2a-chat-bridge.mjs` `4/4`; `test-s2a-route-integration.mjs` **`11/12`** — Tests #1–#9, #11, #12 ALL PASS (auth `401`/`404`, Gemini SSE + tool calls + warning + secret redaction `429` + `/cancel` `202` + edit/truncate/regenerate + concurrent turn lock + `mock-openai` + Anthropic/Codex exclusion); Test #10 **BLOCKED** solely by isolated `nvidia` trust anchor. |
| **S2B** | Upload validation, session ownership & safe preview headers | **PASS** | `test-s2b-uploads.mjs` `4/4`, `test-s2b-http-smoke.mjs` **`9/9`** (incl. `415` fake PDF/MZ/SVG, `404` foreign session, `202` dedup, CSP + `nosniff` + `Content-Disposition`, SIGTERM persistence, delete cleanup). |
| **S2C** | Local document & image intelligence + `/processing/document` | **PASS** | `test-s2c-documents.mjs` **`13/13`**, `test-s2c-corrective.mjs` **`6/6`**, zero leaked `libreai-doc-*` temp dirs. Native `tesseract` CLI optional/absent (`OCR_BINARY_UNAVAILABLE` graceful fallback). |
| **S2D** | Local audio & video intelligence + `/processing/media` | **PASS with limitations** | `test-s2d-media.mjs` **`10/10`**, zero leaked `libreai-media-*` temp dirs. Native `whisper.cpp`+model & `tesseract` remain optional external binaries unavailable in this container. |
| **S3A** | Model capability intelligence & `pluginCapabilityRegistryService.ts` bridge | **PASS** | `test-s3ab-routing.mjs` Areas 1–3 (`8/8` suite pass). |
| **S3B** | Decision routing & `/api/decisions/{capabilities,route,route/fallback}` | **PASS with limitations** | `test-s3ab-routing.mjs` Areas 4–8 (`8/8` suite pass). Live `gemini-decision-1` API remains deferred/injectable-only (offline `heuristic-fallback`). |
| **S3C** | Evaluation harness & `/api/evaluations/harness/*` | **PASS with limitations** | `test-s3c-evaluations.mjs` **`8/8`** (`live_provider` rejected `400`, simulated `201`, baseline promotion `200`, legacy `/feedback` `200`). Promptfoo `0.128.0` CLI optional/absent (`requiredForApp: false`). |
| **S3D** | Opt-in Fusion & `/api/fusion/*` mount | **PASS with limitations** | `test-s3d-fusion.mjs` **`12/12`** (disabled by default `403 FUSION_DISABLED`, unauth `401`, missing execution `404`, anti-recursion, zero auto-routing activation). No live multi-model adapter bound. |

---

## 3. Files Modified in Consolidated R2 + R3 (Surgical Edits Only)

Zero new npm dependencies, zero edits to `package.json` / `package-lock.json` / `frontend/` / `backend/src/services/gateway/*` / `backend/src/routes/fusion.ts` / `backend/src/utils/pluginDefinitionTrust.ts` / `plugins/nvidia.json` / Compose files.

1. **`backend/src/services/pluginService.ts`** (`+17` lines)
   - Added `getGatewayPluginContext(plugin, userId?)` calling `getApiKey` and `getPluginVariables` in parallel.
2. **`backend/src/routes/chat.ts`** (`+273 / -?` net hunks including turn-lock wrapping)
   - Wired `gatewayRouteDeps` (`getSession`/`addMessage` coercing `undefined` → `null`, `getGatewayPluginContext`).
   - Wired `tryExecuteGatewayChat` into `POST /sessions/:sessionId/generate` (non-streaming, returning mapped `400/401/429/499/502` on error, falling through when `handled === false`).
   - Wired `stopGatewaySession(sessionId)` into `POST /sessions/:sessionId/generations/:assistantMessageId/cancel` before durable cancellation intent.
   - Wrapped `POST /sessions/:sessionId/generate/stream` body inside `withGatewayRouteTurnLock(sessionId, ...)` (awaiting Ollama stream completion via Promise so the lock holds until commit/end) and hooked `tryExecuteGatewayChat(..., streamEmit: emitDurable)`.
3. **`backend/src/routes/documents.ts`** (`+497 / -?` net hunks)
   - Replaced multer `fileFilter` generic error with `UploadValidationError('UNSUPPORTED_FILE_TYPE', 415, ...)` and added `handleMulterError` (`413` on `LIMIT_FILE_SIZE`, `err.httpStatus` on `UploadValidationError`, `400` otherwise).
   - Validated uploads via `validateUploadedFile(...)` and verified `storageService.getSession(sessionId, userId)` (`404` on missing/foreign sessionId).
   - Applied `getSafePreviewHeaders(...)` on `GET /:documentId/source` (preserving `Accept-Ranges: bytes` and `Content-Range`).
   - Added 5 additive owner-scoped routes **before** `GET /:documentId`:
     - `GET /processing/capabilities`
     - `POST /processing/document` (supports `?wait=true`, field `file` or `document`)
     - `POST /processing/media` (supports `?wait=true`, field `media` or `file`, `S2D_LIMITS.maxBytes`)
     - `GET /processing/jobs/:jobId` (`404` on missing/foreign)
     - `POST /processing/jobs/:jobId/cancel` (`404` on missing/foreign)
4. **`backend/src/services/pluginCapabilityRegistryService.ts`** (`+94` lines)
   - Added optional `intelligence?: ModelCapabilityIntelligenceService` dependency.
   - Added non-destructive `getModelCapabilityRecords(userId?, providerIdFilter?)` and `getModelCapabilityRecord(providerId, modelId, userId?)` preserving existing `verified`/`unsupported` records while registering plugin models as `provider_declared`.
   - Preserved `getPluginsByCapability(...)` intact.
5. **`backend/src/routes/decisions.ts`** (`+184` lines)
   - Preserved `GET /access`, `PUT /access`, `GET /models`, `POST /`.
   - Added `GET /capabilities`, `POST /route` (checks `sessionId` ownership returning `404`), and `POST /route/fallback` (validates `failedModelKey` returning `400`, enforces partial-output/manual/non-retryable guards).
6. **`backend/src/routes/evaluations.ts`** (`+182` lines)
   - Preserved all existing `/feedback`, `/arena/*`, `/sets`, `/runs` routes.
   - Added `GET /harness/cli`, `GET /harness/fixtures`, `POST /harness/run` (rejects `live_provider` with `400`, persists simulated run with `201`), `GET /harness/runs`, `GET /harness/runs/:runId` (`404`), `GET /harness/baselines`, `PUT /harness/baselines/:baselineKey`, and `POST /harness/compare`.
7. **`backend/src/index.ts`** (`+3` lines)
   - Mounted `app.use('/api/fusion', fusionRoutes)` (2 lines: import + mount; zero duplicate mounts).
   - Mounted `app.use('/api/health', healthRoutes)` compatibility alias matching `apiTokenService.ts:166` and `test-s2b-http-smoke.mjs:92` (same read-only router where `/deep` remains `authenticate, requireAdmin`).

**Final `git diff --stat` (cumulative vs `686b7ee98f1830c1c61d3c714f832732411e38b5`):** `34 files changed, 1872 insertions(+), 302 deletions(-)`.

---

## 4. `plugins/nvidia.json` Trust Anchor Blocker (Policy-Enforced Isolation)

- **Observed raw SHA-256:** `2abfdd0cf35790325b4df41089369215b3af28b553c528501efb863decbdf883`
- **Observed canonical `getPluginDefinitionFingerprint()`:** `fcafa680d983d4d23adb95dc8e897b5cb73ad308cbe11b1e1113a8f26cc789df`
- **Historical `STAGE_2_REPORT.md` anchor:** `7f12df082bab9da44a1805bf1369d7693cec6b2acd87c7d83b139daa626230eb`
- **`matchesBundledPluginTrustAnchor(nvidia)`:** **`false`**
- **Action taken:** Neither `backend/src/utils/pluginDefinitionTrust.ts` nor `plugins/nvidia.json` was modified. No fingerprint was invented, regenerated, weakened, or bypassed. `nvidia` remains safely isolated (untrusted for bundled activation), causing `test-s2a-route-integration.mjs` Test #10 to fail with `500 !== 200` until an operator reviews and explicitly approves `plugins/nvidia.json` and its canonical hash `fcafa680d983d4d23adb95dc8e897b5cb73ad308cbe11b1e1113a8f26cc789df`.

---

## 5. Verification Matrix (Freshly Rebuilt `backend/dist/`)

### Static Builds & Lints
- `npm --prefix workspace/libreai-workspace/backend run type-check && run build && run lint:strict` → **PASS (exit `0`, `0` errors, `0` warnings)**
- `npm --prefix workspace/libreai-workspace/frontend run type-check && run build` → **PASS (built in `19.91s`)**
- Root `compile_applet` → **PASS (`Build succeeded - the applet is compiled`)**
- Root `lint_applet` → **PASS (`tsc --noEmit`)**

### Automated Tests (Mocked / Offline — Zero Live Paid Provider Calls)
| Suite | Command | Result | Type |
| --- | --- | --- | --- |
| `test-s1a-gemini-adapter.mjs` | `node --test ...` | **6/6 PASS** (`534 ms`) | Mocked unit |
| `test-s1a-gemini.mjs` | `node --test ...` | **6/6 PASS** (`553 ms`) | Mocked unit |
| `test-s1bc-providers.mjs` | `node --test ...` | **5/5 PASS** (`790 ms`) | Mocked unit |
| `test-s1de-intelligence.mjs` | `node --test ...` | **3/3 PASS** (`817 ms`) | Deterministic unit |
| `test-s2a-chat-bridge.mjs` | `node --test ...` | **4/4 PASS** (`1023 ms`) | Mocked unit |
| `test-s2b-uploads.mjs` | `node --test ...` | **4/4 PASS** (`851 ms`) | Deterministic unit |
| `test-s2c-corrective.mjs` | `node --test ...` | **6/6 PASS** (`766 ms`) | Deterministic unit |
| `test-s2a-route-integration.mjs` | `node --test ...` | **11/12 PASS** (Test #10 BLOCKED by isolated `nvidia` trust anchor) | Local HTTP + mock fetch preload |
| `test-s2b-http-smoke.mjs` | `node --test ...` | **9/9 PASS** (`8550 ms`) | Local HTTP + SIGTERM restart |
| `test-s2c-documents.mjs` | `node --test ...` | **13/13 PASS** (`5882 ms`) | Local libs + HTTP |
| `test-s2d-media.mjs` | `node --test ...` | **10/10 PASS** (`8350 ms`) | Local FFmpeg/FFprobe + HTTP |
| `test-s3ab-routing.mjs` | `node --test ...` | **8/8 PASS** (`4641 ms`) | Unit + local HTTP |
| `test-s3c-evaluations.mjs` | `node --test ...` | **8/8 PASS** (`4812 ms`) | Simulated + local HTTP |
| `test-s3d-fusion.mjs` | `node --test ...` | **12/12 PASS** (`4377 ms`) | Mocked + local HTTP (`403` default-off) |
| `test-s4b-work-isolation.mjs` | `node --test ...` | **12/12 PASS** (`657 ms`) | Fresh `backend/dist/` + 7 Compose YAML parses |
| Artifact unit suites (`4` files) | `TSX_TSCONFIG_PATH=... node --import tsx --test ...` | **22/22 PASS** (`3222 ms`) | Frontend security/editor/HTML/parser unit |

### Security & Preservation Spot Checks
- **Zero `docker.sock` mounts** across all 6 default/dev/GPU/external-Ollama Compose files (only hit is comment `# Stage 0 hardening: default /var/run/docker.sock mount REMOVED.`).
- **Fusion disabled by default** (`enabled: false`, `requiresExplicitOptIn: true`, `automaticRoutingEnabled: false`; `/api/fusion/estimate` returns `403 FUSION_DISABLED`).
- **Auth & ownership enforced** on all restored routes (`401` unauthenticated, `404` missing/foreign session, job, run, or execution).
- **Offline safety enforced** (`/api/evaluations/harness/run` rejects `live_provider` with `400`).
- **Zero hardcoded secrets**, zero `shell: true` calls added, zero new dependencies.

---

## 6. Next Recovery Batch / Pending Approvals

1. **`plugins/nvidia.json` Trust Anchor Sign-Off (S1B / S2A Test #10):** Review `plugins/nvidia.json` and authorize adding canonical hash `fcafa680d983d4d23adb95dc8e897b5cb73ad308cbe11b1e1113a8f26cc789df` to `backend/src/utils/pluginDefinitionTrust.ts` (or replace with the original reviewed manifest).
2. **Optional Batch R4 — Low-Severity Defense-in-Depth HTML Rewriter Polish:** Tracked from `POST_S4C_INDEPENDENT_REVIEW.md` (not started).
3. **Optional Batch R5 — Pre-Existing Upstream Dependency Advisories:** Triage upstream `es-toolkit` (high) and `hono` (low) advisories reported by `npm audit --omit=dev` (not started).
4. **Stage 5 / Stage 6:** Not started.

**STOPPED after consolidated R2 + R3.** Explicit authorization is required before proceeding to any next batch.
