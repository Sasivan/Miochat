# STAGE 3: REMOTE PROJECT DEVELOPMENT AND EXECUTION — COMPLETION REPORT

## 1. Executive Summary & Scope Boundaries

Completed Stage 3 of the Libre WebUI / Miochat three-stage roadmap by extending the existing **Work** runtime and integrating persistent project workspaces, safe workspace tools, command execution, error-feedback repair loops, and live HTTP previews across all four unified chat modes (**Direct**, **Auto**, **Decision**, and **Fusion**) inside `ChatPage`.

**Scope boundaries strictly respected:**

- **Final stage of the current roadmap:** Work stops after Stage 3. Hermes, OpenClaw, and the Stage 3+ agent marketplace were **not** started.
- **No second execution engine:** Reused and extended the existing `WorkRuntimeDriver`, `workRuntimeService`, `workTaskService`, `workIsolationGuard`, `/api/work/*` routes, `/api/work/previews/*` proxy, and `WorkspacePane` UI component.
- **₹0 external API spend:** Zero paid cloud inference calls were executed. Offline integration tests used loopback OpenAI-compatible HTTP fake model servers driving **real** isolated workspace files, **real** Python/Node child processes, and **real** live HTTP previews.
- **No data or secret mutation:** Existing `backend/data/data.sqlite` was preserved untouched (all tests ran inside isolated `os.tmpdir()` `DATA_DIR` / `PLUGINS_DIR` sandboxes). No `.env` files exist in `backend/` or `frontend/`. No `git commit` or `git push` was run.
- **Honest verification separation:** Clearly separates mocked model responses, real local sandbox runtime execution, and `NOT RUN` / `BLOCKED` live cloud, Docker, PostgreSQL, Redis, MinIO, and Chromium browser manual tests.

---

## 2. Architecture Reuse & Design

Rather than adding a parallel coding/sandbox engine, Stage 3 extends existing Work boundaries:

- **`LocalProcessWorkRuntimeDriver`** (`backend/src/services/workLocalDriver.ts`) implements the existing `WorkRuntimeDriver` contract for local sandbox execution when Docker is unavailable, reusing `workIsolationGuard` path-traversal/symlink checks and scrubbed child environment allowlists.
- **`workRuntimeCheck.ts`** probes actual host runtimes (`node`, `npm`, `python3`, `bash`, `docker`, `java`, `javac`, `mvn`, `git`, `ollama`, etc.) and returns honest availability metadata without fabricating missing toolchains.
- **`chatWorkIntegrationService.ts`** binds persistent `workTaskId` records onto `ChatSession` across reloads, enforces per-user session/task ownership, builds workspace system prompts from `WorkTaskDetail`, and serializes concurrent workspace mutations via `withWorkspaceExecutionLock` (critical for Fusion parallel workers).
- **`workWorkspaceTools.ts`** exposes 10 structured workspace tools (file listing, reading, creating/writing, patching/editing, deleting, moving/renaming, command execution, preview start/status/stop, and toolchain inspection) backed directly by the existing Work runtime services.
- **`ChatWorkspaceDrawer.tsx`** embeds the existing `WorkspacePane` component directly inside `ChatPage` alongside toolchain readiness chips, inline file create/rename-move/2-click confirm delete, inline command runner with exit code & `<pre dir="ltr">` stdout/stderr output, and live preview banner/controls.

---

## 3. Exact Environment & Toolchain Probe Table

Probed directly in `/app/applet` on Linux (`x86_64-pc-linux-gnu`):

| Toolchain / Binary | Status | Exact Probe Result |
| --- | --- | --- |
| `node` | **AVAILABLE** | `v22.24.0` |
| `npm` | **AVAILABLE** | `10.9.9` |
| `python3` | **AVAILABLE** | `Python 3.11.2` |
| `bash` | **AVAILABLE** | `GNU bash, version 5.2.15(1)-release (x86_64-pc-linux-gnu)` |
| `git` | **AVAILABLE** (binary only) | `git version 2.34.1` — note: `/app/applet` is **not** a git repository (`fatal: not a git repository`) |
| `docker` | **NOT INSTALLED** | Unavailable in sandbox; container runtime drills cannot run here |
| `java` | **NOT INSTALLED** | Unavailable in sandbox |
| `javac` | **NOT INSTALLED** | Unavailable in sandbox |
| `mvn` | **NOT INSTALLED** | Unavailable in sandbox |
| `ollama` | **NOT INSTALLED** | Unavailable in sandbox (`127.0.0.1:11434` offline) |
| `chromium` / `chromium-browser` / `google-chrome` | **NOT INSTALLED** | Playwright browser screenshots & E2E cannot run here |
| `psql` (PostgreSQL) | **NOT INSTALLED** | Unavailable in sandbox; SQLite adapter exercised locally |
| `redis-server` | **NOT INSTALLED** | Unavailable in sandbox |
| `minio` | **NOT INSTALLED** | Unavailable in sandbox |

---

## 4. Stage 1 & Stage 2 Carry-Forward Reconciliation

| Prior Item | Stage 1 / Stage 2 Status | Stage 3 Verification & Current Status |
| --- | --- | --- |
| Provider-independent discovery, capability metadata & routing (`STAGE_1_UNIVERSAL_INTELLIGENCE_REPORT.md`) | `PASS` (offline/mocked) | **RE-VERIFIED `PASS`:** Included in 44/44 targeted regression run (`test-stage1-universal-intelligence.mjs`). |
| Unified Direct, Auto, Decision & Fusion orchestration (`STAGE_2_UNIFIED_CHAT_REPORT.md`) | `PASS` (offline/mocked + local Express) | **EXTENDED & `PASS`:** All four modes now preserve persistent `workTaskId`, attach workspace tools, and serialize mutations (`test-stage3-remote-execution.mjs` 8/8 + Stage 2 suites in 44/44). |
| `workTranslations.test.ts` (pre-existing note in Stage 1, resolved in Stage 2) | `PASS` (6/6 in Stage 2) | **RE-VERIFIED `PASS`:** All 25 locale JSON files updated with `chat.workspace.*` keys; full frontend suite passes **358/358** (`0` failures, `0` skipped). |
| `ORCA-WIN-001` Windows SQLite cleanup & `ORCA-TEST-001` `sessionTransport.test.ts` | Resolved prior to Stage 3 | **RE-VERIFIED `PASS`:** `test-stage2-intelligence-router-fusion.mjs` passes inside 44/44; `frontend` unit suite passes 358/358. (Linux sandbox only; Windows 11 re-check remains `NOT RUN`.) |
| Remote Work runtime integration in chat | Not started in Stages 1–2 | **IMPLEMENTED & VERIFIED `PASS` (offline model + real local runtime):** 8/8 Stage 3 end-to-end tests + 38/38 Work runtime tests. |
| Live cloud provider inference | `NOT RUN` (₹0 spend) | Remains **`NOT RUN`** (₹0 external API spend constraint). |
| Manual image-to-Python-animation acceptance test | `NOT RUN` | Remains **`NOT RUN`** (no live cloud inference, no Chromium binary). |
| Automated Chromium browser UI screenshots / E2E | `BLOCKED` | Remains **`BLOCKED`** (`chromium`, `chromium-browser`, `google-chrome` not installed). |
| Docker / PostgreSQL / Redis / MinIO / multi-replica drills | `NOT RUN` | Remains **`NOT RUN`** (services not installed in sandbox). |
| Git commit / push | `NOT RUN` | Remains **`NOT RUN`** (`/app/applet` is not a git repository; no commit/push authorized). |

---

## 5. Backend Changes Implemented

### Created

- **`backend/src/services/workRuntimeCheck.ts`**: Probes installed runtimes/toolchains honestly and feeds readiness checks.
- **`backend/src/services/workLocalDriver.ts`**: `LocalProcessWorkRuntimeDriver` behind `WorkRuntimeDriver` executing sandboxed local workspace commands and managing local preview processes.
- **`backend/src/services/chatWorkIntegrationService.ts`**: Persistent `ChatSession` ↔ `workTaskId` binding, workspace system prompt construction from `WorkTaskDetail`, and `withWorkspaceExecutionLock` execution serialization.
- **`backend/src/services/workWorkspaceTools.ts`**: 10 structured workspace tools wired into the tool gateway and supervisor workers (with `WorkCommandResult` output formatting and clean non-existent property cleanup).

### Modified

- **Work runtime & persistence:** `backend/src/services/workIsolationGuard.ts`, `workRuntimeDriver.ts`, `workRuntimeService.ts`, `recoveryInventoryService.ts`, `workTaskService.ts`, `backend/src/platform/workPersistence/{types,sqliteWorkPersistence,postgresWorkPersistence}.ts`, `backend/src/types/{work,index}.ts`, `backend/src/routes/work.ts`.
- **Chat, tool gateway & durable jobs:** `backend/src/services/chatService.ts`, `toolGatewayService.ts`, `chatToolRuntimeService.ts`, `durableChatGenerationService.ts`, `websocketServer.ts`, `backend/src/platform/jobs/domainJobHandlers.ts`, `backend/src/routes/chat.ts`.
- **Decision & Fusion supervision:** `backend/src/services/gateway/supervisor.ts`, `backend/src/services/gateway/fusionBridge.ts`, `backend/src/routes/fusion.ts`.
  - Exact `supervisor.ts` stage markers used for deterministic orchestration (`PLAN_STAGE:`, `DECOMPOSE_STAGE:`, `WORKER_STAGE:`, `CORRECTION_STAGE:`, `FUSION_WORKER:`, `REVIEW_STAGE:`, `JUDGE_STAGE:`, `SYNTHESIS_STAGE:`).
  - Parallel Fusion workers receive all 10 workspace tools and execute mutations safely through `withWorkspaceExecutionLock`.

### Fixes Applied During Stage 3 Verification

- `backend/src/routes/fusion.ts`: Passed `WorkTaskDetail` (`detail`) instead of `WorkTaskRecord` to `buildWorkspaceSystemPrompt`.
- `backend/src/services/workWorkspaceTools.ts`: Removed invalid `res.timedOut` references on `WorkCommandResult` and included structured `output` string.
- `frontend/src/utils/api/workApi.ts`: Synced `deleteFile` and `moveFile` return types with actual backend response shapes (`{ path, type }` and `{ from, to }`).
- Prettier formatting applied across 10 flagged files (`ChatInput.tsx`, `ChatPage.tsx`, `chatApi.ts`, `workPersistence/types.ts`, `fusion.ts`, `chatWorkIntegrationService.ts`, `supervisor.ts`, `workLocalDriver.ts`, `workRuntimeService.ts`, `workWorkspaceTools.ts`) preserving Apache-2.0 headers.

---

## 6. Frontend & 25-Locale Internationalization Changes

### Created

- **`frontend/src/components/chat/ChatWorkspaceDrawer.tsx`**:
  - Embeds the existing `WorkspacePane`.
  - Shows toolchain readiness chips and runtime status badge.
  - Displays quick live preview banner and controls.
  - Provides inline file create, rename/move, and 2-click confirm delete (zero `window.confirm` / `window.alert`).
  - Includes inline command runner showing exit code and stdout/stderr inside `<pre dir="ltr">` (RTL-safe).

### Modified

- **`frontend/src/components/ChatMessage.tsx`**: Adds workspace/preview badge dispatching `libre:open-chat-workspace`.
- **`frontend/src/components/ChatInput.tsx`**: Adds workspace toggle (`workspaceEnabled`), drawer shortcut (`workspaceOpen`, `onToggleWorkspace`, `onOpenWorkspaceDrawer`), and `executionMeta.workspaceEnabled`.
- **`frontend/src/pages/ChatPage.tsx`**: Welcome screen workspace toggle, `applyDraftSessionSettings` + `pendingMessage` carry-over, session workspace loader, `libre:open-chat-workspace` event listener, auto-refresh on stream & supervisor completion, header workspace button, `workspaceEnabled`/`workTaskId` forwarding across Direct/Auto/Decision/Fusion, and `<ChatWorkspaceDrawer />`.
- **`frontend/src/hooks/useChat.ts`**, **`frontend/src/store/chatStore.ts`**, **`frontend/src/types/{index,work}.ts`**, **`frontend/src/utils/api.ts`**, **`frontend/src/utils/api/{chatApi,chatEventStream,fusionApi,workApi}.ts`**.
- **All 25 locale files under `frontend/src/i18n/locales/*.json`**: Updated identically with `chat.workspace.*` keys (verified `25` files on disk and passing `workTranslations.test.ts` within the 358/358 frontend unit test suite).

---

## 7. Tiered Verification Breakdown

### Tier A — Offline / Mocked Model Layer (Loopback HTTP, ₹0 Spend)

- OpenAI-compatible loopback HTTP fake model servers emit tool calls and stage responses across Direct, Auto, Decision (`/api/fusion/decision/execute`), and Fusion (`/api/fusion/supervisor/execute`).
- **Does NOT prove** live cloud provider inference quality, latency, billing, or external API behavior.

### Tier B — Real Local Workspace Runtime & HTTP Preview Layer

- All Stage 3 file operations, command runs, stderr error captures, iterative file edits/fixes, rename/move, delete, and live preview HTTP servers execute **for real** inside isolated `<DATA_DIR>/work-workspaces/<taskId>` directories on Linux (`node v22.24.0`, `python3 3.11.2`).
- Live previews are served through the real Express `/api/work/previews/...` proxy and verified via real HTTP requests.
- Work SQLite persistence initializes via `initializeSelectedWorkPersistence('sqlite')` and cleans up via `resetWorkPersistenceForTests()` inside isolated `os.tmpdir()` directories.

### Tier C — Remote / Cloud Providers & Browser UI Layer

| Item | Status | Reason |
| --- | --- | --- |
| Live cloud provider inference (Gemini, OpenAI, Anthropic, NVIDIA, OpenRouter, custom remote endpoints) | **`NOT RUN`** | Strictly prohibited by ₹0 external spend constraint. |
| Local Ollama daemon inference | **`NOT RUN`** | `ollama` binary not installed in sandbox. |
| Playwright / Chromium visual UI & screenshot verification | **`BLOCKED`** | No Chromium/Chrome binary installed in sandbox. |
| Docker sandbox driver, PostgreSQL/PGVector, Redis, MinIO, Helm, multi-replica team-platform drills | **`NOT RUN`** | Not installed in sandbox. |

---

## 8. Security Controls Verified

- **Fail-closed Work isolation (`workIsolationGuard`):** Path traversal attempts, symlink escapes, and unauthorized access fail closed (covered by `test-stage3-remote-execution.mjs` #2 and `test-s4b-work-isolation.mjs`).
- **Child environment allowlist scrubbing:** Secret env vars are stripped before spawning local workspace commands (covered by `test-stage3-remote-execution.mjs` #2).
- **Per-user ownership & access control:** Sessions and bound `workTaskId` workspaces enforce per-user ownership isolation across chat and Work APIs; non-admin access obeys explicit `workAccessMode`.
- **Serialized workspace execution (`withWorkspaceExecutionLock`):** Prevents race conditions when Fusion executes parallel workers targeting the same workspace.
- **No unsafe browser/DOM APIs:** Read-only `grep` across all 8 Stage 3 created/modified backend & frontend core files confirmed **zero** occurrences of `window.alert`, `window.confirm`, `window.prompt`, `dangerouslySetInnerHTML`, `.innerHTML =`, `eval(`, or `new Function`.
- **License header compliance:** All 6 created Stage 3 source/test files carry the Libre WebUI Apache-2.0 header (`/* * Libre WebUI * Copyright (C) 2025 Kroonen AI, Inc.`).
- **No leftover debug artifacts:** Verified `/tmp/debug_t8.mjs` does not exist.

---

## 9. Files Created & Modified Inventory

### Created (6 code/test files + this report)

- `backend/src/services/workRuntimeCheck.ts`
- `backend/src/services/workLocalDriver.ts`
- `backend/src/services/chatWorkIntegrationService.ts`
- `backend/src/services/workWorkspaceTools.ts`
- `frontend/src/components/chat/ChatWorkspaceDrawer.tsx`
- `scripts/test-stage3-remote-execution.mjs`
- `docs/STAGE_3_REMOTE_PROJECT_EXECUTION_REPORT.md`

### Modified

- **Backend (18 files):** `backend/src/platform/jobs/domainJobHandlers.ts`, `backend/src/platform/workPersistence/{types,sqliteWorkPersistence,postgresWorkPersistence}.ts`, `backend/src/routes/{work,chat,fusion}.ts`, `backend/src/services/{workIsolationGuard,workRuntimeDriver,workRuntimeService,recoveryInventoryService,workTaskService,chatService,toolGatewayService,chatToolRuntimeService,durableChatGenerationService,websocketServer}.ts`, `backend/src/services/gateway/{supervisor,fusionBridge}.ts`, `backend/src/types/{work,index}.ts`.
- **Frontend (10 code files + 25 locales):** `frontend/src/components/{ChatMessage,ChatInput}.tsx`, `frontend/src/pages/ChatPage.tsx`, `frontend/src/hooks/useChat.ts`, `frontend/src/store/chatStore.ts`, `frontend/src/types/{index,work}.ts`, `frontend/src/utils/api.ts`, `frontend/src/utils/api/{chatApi,chatEventStream,fusionApi,workApi}.ts`, and all 25 JSON files in `frontend/src/i18n/locales/`.

---

## 10. Exact Automated Verification Commands & Results Table

| Command | Result | Exact Count / Details |
| --- | --- | --- |
| `node --test scripts/test-stage3-remote-execution.mjs` | **PASS** | `8 / 8 PASS`, `0 FAIL`, `duration_ms 15742ms` (toolchain probes, sandbox isolation, Python/Node exec/fix/move/delete/preview proxy, session binding reload, Direct tool loop, Auto routing, Decision Supervisor, Fusion parallel workers + serialized lock) |
| `node --test scripts/test-stage1-universal-intelligence.mjs scripts/test-stage2-unified-chat.mjs scripts/test-stage2-intelligence-router-fusion.mjs scripts/test-s4b-work-isolation.mjs scripts/test-work-preview-proxy.mjs` | **PASS** | `44 / 44 PASS`, `0 FAIL`, `duration_ms 11972ms` |
| `node --test scripts/test-work-runtime.mjs` | **PASS** | `38 / 38 PASS`, `0 FAIL`, `duration_ms 10951ms` |
| `npm run test:unit --workspace=frontend` | **PASS** | `358 / 358 PASS`, `0 FAIL`, `0 SKIPPED`, `duration_ms 32245ms` (includes `workTranslations.test.ts` across all 25 locales & `sessionTransport.test.ts`) |
| `npm run test:package` | **NOT RUN** | Requires PostgreSQL/PGVector, Redis, MinIO not available in sandbox |
| `npm run test:e2e` | **BLOCKED** | Chromium not installed in sandbox |
| `npm run test:work` / `npm run test:team-platform` | **NOT RUN** | Docker not installed in sandbox |

---

## 11. Build, Type-Check, Lint & Formatting Results

| Check | Result | Details |
| --- | --- | --- |
| `npm run build:backend` | **PASS (exit 0)** | Clean TypeScript compilation after `fusion.ts` and `workWorkspaceTools.ts` fixes |
| `npm run type-check --workspace=backend` | **PASS (exit 0)** | Zero errors |
| `npm run type-check --workspace=frontend` | **PASS (exit 0)** | Re-verified exit 0 after Prettier formatting and `workApi.ts` return-type sync |
| `npm run lint` (frontend + backend) | **PASS (exit 0)** | `0 errors, 8 warnings` (frontend React Compiler/hooks warnings in `ChatWorkspaceDrawer.tsx` and `ChatPage.tsx`); backend `0 errors` |
| `npm run format:check` | **PASS (exit 0)** | After formatting 10 flagged files: `All matched files use Prettier code style!` |
| `compile_applet` | **PASS** | `Build succeeded - the applet is compiled` |
| `lint_applet` | **PASS** | `Linting completed successfully` (`0 errors, 8 warnings` frontend, `0 errors` backend) |

---

## 12. Combined Manual Acceptance Test Status

- **End-to-end human browser acceptance test** (creating a project in `ChatPage`, toggling Project Workspace ON across Direct/Auto/Decision/Fusion, watching files generate, inspecting terminal stderr & repair loop, opening the live preview inside `ChatWorkspaceDrawer`, reloading the page and verifying `workTaskId` continuity):
  - **Status: `NOT RUN`**
  - Backend orchestration, real workspace file creation, real Python/Node command execution, stderr error-fix iteration, live HTTP preview proxy serving, and persistent `workTaskId` session reload are **verified programmatically** in `test-stage3-remote-execution.mjs` (`8/8 PASS`).
  - Manual visual browser walkthrough, live cloud model output quality, and image-to-Python-animation multimodal acceptance remain **`NOT RUN`** pending a Chromium-equipped host with explicitly authorized provider credentials.

---

## 13. Known Non-Blocking Notices & Environment Blockers

1. **8 non-blocking ESLint warnings (0 errors):** React Compiler / `react-hooks/set-state-in-effect` and `react-hooks/preserve-manual-memoization` warnings in `ChatWorkspaceDrawer.tsx` and `ChatPage.tsx`. No errors; deferred to avoid risky behavioral refactors at close-out.
2. **Missing sandbox binaries:** `docker`, `java`, `javac`, `mvn`, `ollama`, `chromium`/`chrome`, `psql`, `redis-server`, and `minio` are unavailable in this Linux container.
3. **Not a git repository:** `git 2.34.1` is installed, but `/app/applet` contains no `.git` directory; diff inspection was done directly on disk.
4. **No live Windows 11 execution:** Sandbox is Linux `x86_64`; Windows-specific acceptance (`C:\sasivan\Miochat`) remains `NOT RUN`.

---

## 14. Cumulative Stage 1 + Stage 2 + Stage 3 Status Matrix

| Capability / Area | Stage | Status | Basis |
| --- | --- | --- | --- |
| Universal multi-provider discovery & honest capability metadata | Stage 1 | **PASS** | Offline/mocked (`test-stage1-universal-intelligence.mjs`) |
| Provider-independent multi-capability routing & selective vision dispatch | Stage 1 | **PASS** | Offline/mocked (included in 44/44) |
| Unified Direct / Auto / Decision / Fusion chat pipeline & consent/upload guards | Stage 2 | **PASS** | Offline/mocked + local Express (`test-stage2-unified-chat.mjs` inside 44/44) |
| Local sandbox Work driver (`LocalProcessWorkRuntimeDriver`) & toolchain probes | Stage 3 | **PASS** | Real local `node`/`python3`/`bash` (`test-stage3-remote-execution.mjs` 8/8 + `test-work-runtime.mjs` 38/38) |
| Persistent `workTaskId` binding & reload survival across all 4 chat modes | Stage 3 | **PASS** | Real SQLite + Express + loopback model server (`test-stage3-remote-execution.mjs` 8/8) |
| Real file CRUD, error/stderr repair, and `/api/work/previews/*` live HTTP proxy | Stage 3 | **PASS** | Real local processes & HTTP proxy (`test-stage3-remote-execution.mjs` 8/8) |
| Fusion parallel workspace execution locking (`withWorkspaceExecutionLock`) | Stage 3 | **PASS** | Real concurrent tool writes (`test-stage3-remote-execution.mjs` #8) |
| Integrated `ChatWorkspaceDrawer` UI + 25-locale i18n parity | Stage 3 | **PASS** | `compile_applet`, `type-check`, `lint`, `format:check`, `358/358` frontend unit tests |
| Work isolation, path traversal & env scrubbing guards | Stage 3 | **PASS** | `test-s4b-work-isolation.mjs` + `test-stage3-remote-execution.mjs` #2 |
| Full `test:package`, `test:work`, `test:team-platform`, Helm/K8s drills | All | **PARTIAL / NOT RUN** | Docker / PostgreSQL / Redis / MinIO unavailable in sandbox |
| Chromium browser screenshots & Playwright `test:e2e` | All | **BLOCKED** | Chromium binary unavailable in sandbox |
| Live cloud provider inference (all providers) | All | **NOT RUN** | ₹0 external API spend constraint |
| Manual image-to-Python-animation acceptance test | Stage 1–2 | **NOT RUN** | No live cloud inference & no Chromium |
| Combined Manual Acceptance Test (human browser walkthrough) | Stage 3 | **NOT RUN** | No Chromium & no live cloud inference |
| Windows 11 local verification (`C:\sasivan\Miochat`) | All | **NOT RUN** | Executed inside Linux sandbox |
| Git commit / push | All | **NOT RUN** | `/app/applet` is not a git repo; not authorized |

---

## 15. Final Readiness Statement & Stop Boundary

Stage 3 implementation and automated offline/local runtime verification are **complete**: **90/90** backend/integration/runtime tests (`8` Stage 3 + `44` Stage 1/2/Work isolation/preview + `38` Work runtime) and **358/358** frontend unit tests pass, alongside clean `build:backend`, backend/frontend `type-check`, `lint` (`0` errors, `8` warnings), `format:check`, `compile_applet`, and `lint_applet`.

Per roadmap scope, **implementation stops here after Stage 3**. Live cloud provider testing, Chromium/browser manual screenshots, the Combined Manual Acceptance Test, Docker/PostgreSQL/Redis/MinIO drills, Windows verification, and git synchronization remain explicitly **`NOT RUN` / `BLOCKED`** until executed in an equipped environment with authorized credentials.
