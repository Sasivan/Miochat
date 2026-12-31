# Pre-Stage 3 Architecture Audit

- **Project:** Libre WebUI v0.47.0
- **Baseline commit (user-provided):** `4653ff8882684d4ca506a73105953724a3ccb11c`
- **Audit date:** 2026-12-31
- **Constraint:** ₹0 external API spend, zero paid services, no Stage 3 agent ecosystem/Hermes/OpenClaw.

---

## 1. Existing Architecture Overview

| Layer | Key Modules | Current Responsibility |
|---|---|---|
| **Provider catalog & plugins** | `backend/src/services/pluginService.ts`, `backend/src/routes/plugins.ts`, `frontend/src/utils/pluginProviderCatalog.ts`, `frontend/src/store/chatStore.ts`, `frontend/src/store/chatStoreHelpers.ts` | Loads active plugins and Ollama models. `plugins.ts` exposes `GET /api/plugins/status/all`, while `pluginApi.ts` requests `GET /api/plugins/status`. |
| **Five-plane model intelligence** | `backend/src/services/gateway/modelIntelligence.ts`, `backend/src/services/gateway/capabilityRegistry.ts`, `backend/src/services/gateway/fusionBridge.ts` | Tracks 5 evidence planes (`declared`, `providerReported`, `benchmarkMeasured`, `observedRuntime`, `userFeedback`) and 13 task categories keyed by `providerId:modelId`. Does **not** yet group canonical model families separately from individual deployments/credentials or expose a single unified deployment catalog API shared by Home, `/models`, Chat, Decision, and Fusion. |
| **Routing & planning** | `backend/src/services/gateway/router.ts`, `backend/src/services/gateway/decisionRouting.ts` | Supports 7 routing modes (`manual`, `recommended`, `automatic`, `task-based`, `capability-based`, `cost-aware`, `reliability-aware`), health snapshots, cooldowns, and `planTask()`. Lacks a stateful Decision Supervisor with primary/backup supervisor pools, worker task graphs, bounded correction loops, and checkpointed resume. |
| **Fusion orchestration** | `backend/src/services/gateway/fusion.ts`, `backend/src/routes/fusion.ts`, `frontend/src/components/chat/FusionPanel.tsx` | Runs parallel proposers against the *same* prompt, optional judge rubric, and synthesis with explicit quota confirmation and cancellation. Lacks supervisor-led task decomposition into distinct subtasks, per-worker independent backup pools, isolated single-worker failover without restarting peers, and bounded review/correction cycles. |
| **Error handling & retry** | `backend/src/services/gateway/contract.ts`, `backend/src/services/gateway/router.ts` | Classifies provider errors (`cancelled`, `timeout`, `network`, `auth`, `quota`, `rate_limit`, `unsupported_feature`, `invalid_request`, `server`, `safety_blocked`), sanitizes secrets, and tracks cooldowns. Lacks a **single shared failover engine** covering context overflow, unsupported modality/tool call, credential quarantine, backoff with jitter, global timeout, partial-stream duplication guards, and unconfirmed-backup attribution guards. |
| **Live chat execution & streaming** | `frontend/src/hooks/useChat.ts`, `frontend/src/utils/api/chatEventStream.ts`, `backend/src/routes/chat.ts`, `backend/src/services/durableChatGenerationService.ts`, `backend/src/services/gateway/chatBridge.ts`, `backend/src/services/gateway/chatRouteAdapter.ts` | Durable SSE generation (`/generations` + `/events`) and WebSocket incognito streaming. Suffers from infinite reconnect when `terminal: false`, silent image stripping in `chatBridge.ts`, missing `images` handling in `/generate/stream`, uncaught JSON parse errors, missing explicit lifecycle progress events, and placeholder messages stuck on error. |
| **Persistence & DB** | `backend/src/db.ts`, `backend/src/persistence/` | SQLite WAL (`PRAGMA journal_mode = WAL`). `closeDatabase()` closes directly without `wal_checkpoint(TRUNCATE)`. |

---

## 2. Investigation of Known ORCA Findings

| ID | Severity | Finding | Root Cause (Verified in Source) | Proposed Correction |
|---|---|---|---|---|
| **ORCA-S1-001** | High | Home and `/models` show 0 models while Fusion intelligence reports 59 | `frontend/src/utils/pluginProviderCatalog.ts:161` (`getPluginChatModels`) ignores both `plugin.capabilities?.completion?.model_map` and `plugin.manual_models`, whereas `backend/src/services/gateway/fusionBridge.ts:42-58` merges all three (`capabilities.completion.model_map`, `model_map`, `manual_models`). Additionally, `chatStore.ts:792` only includes `plugin.active` plugins and does not fall back to or reconcile with the unified deployment registry (`/api/fusion/catalog` / `/api/fusion/intelligence`) distinguishing unavailable vs missing deployments. | Unify model listing via a shared canonical-family + deployment registry (`backend/src/services/gateway/deploymentRegistry.ts`), expose it through `GET /api/fusion/catalog`, fix `getPluginChatModels` to merge `capabilities.completion.model_map` + `model_map` + `manual_models`, and keep Home, `/models`, Chat selector, Decision, and Fusion synced to the same catalog semantics (without faking active/available status). |
| **ORCA-S1-002** | High | `pluginApi.ts` requests `/api/plugins/status`, backend exposes `/api/plugins/status/all` | `frontend/src/utils/api/pluginApi.ts:343` calls `api.get('/plugins/status')`. `backend/src/routes/plugins.ts:322` defines `GET /status/all`. | Update `pluginApi.ts:343` to request `/plugins/status/all` (and verify global capability contracts match). |
| **ORCA-SEC-001** | High | High-severity `ws` dependency advisory (`ws@8.23.3`) | `npm ls ws` shows `ws@8.23.3` via both `libre-webui-backend` and `@kubernetes/client-node@2.0.3` → `isomorphic-ws@5.0.0`. `npm audit --omit=dev --audit-level=high` reports `GHSA-8862-65x6-997w` and `GHSA-25qv-j4h4-x525`. | Upgrade `ws` to a patched `8.x` release via package override / `install_applet_package` after verifying `package-lock.json` tree compatibility and rerunning `npm audit --omit=dev --audit-level=high` and WebSocket tests. |
| **ORCA-S2-001** | Medium | Cost-aware routing reports `substituted: false` after switching models | `backend/src/services/gateway/decisionRouting.ts:649-654` only evaluates `substituted` when `request.mode === 'automatic'`, omitting `'cost-aware'`, `'task-based'`, `'capability-based'`, `'reliability-aware'`, and `'recommended'`. | Compute `substituted` for any non-manual routing mode whenever `request.selectedModelKey` is non-empty and differs from `winner.key`. |
| **ORCA-TEST-001** | Medium | Flaky `sessionTransport.test.ts` assertion | `frontend/src/utils/sessionTransport.test.ts:740-782` waits arbitrary `setTimeout(resolve, 20)` / `setTimeout(resolve, 5)` timers for `BroadcastChannel('libre-webui-session')` delivery. Slow CI or Windows event-loop scheduling causes race failures. | Replace fixed sleeps with deterministic event-driven message awaits with a bounded timeout and clean channel disposal. |
| **ORCA-WIN-001** | Medium | Windows SQLite WAL cleanup `EBUSY` | `backend/src/db.ts:1363-1369` (`closeDatabase()`) calls `db.close()` without checkpointing/truncating WAL (`PRAGMA wal_checkpoint(TRUNCATE)`). On Windows, open/dirty `-wal`/`-shm` files block immediate deletion with `EBUSY`. | Run best-effort `wal_checkpoint(TRUNCATE)` + `optimize` safely prior to `db.close()` inside `closeDatabase()` (preserving data integrity and ignoring read-only errors). |

---

## 3. Critical Chat Defect Trace (Indefinite Loading / Image Attachments)

**Observed symptom:** Selecting a model/mode, attaching an image/media (or sending a prompt), and clicking Send leaves chat spinning indefinitely without a meaningful response.

**Full end-to-end trace:**
`Composer (ChatInput.tsx)` → `useChat.ts:sendMessage` → `chatEventStream.ts:enqueueDurableChatGeneration` → `POST /api/chat/sessions/:id/generations` (`chat.ts:835`) → `chatService.queueDurableGeneration` → `durableChatGenerationService.ts:execute` → `chatRequestService.ts:prepareGenerationRequest` → `chatBridge.ts` / `pluginService.ts` / `ollamaService.ts` → `chat.stream.v1` / `chat.done.v1` / `chat.error.v1` → `GET /api/chat/sessions/:id/events` (`chat.ts:1240`) → `consumeSse` (`chatEventStream.ts:210`) → `useChat.ts` event handlers → `chatStore.ts` → `ChatMessage.tsx`.

**Verified failure points:**
1. **Infinite SSE reconnect loop (`chatEventStream.ts:271-295`):** When `consumeSse` returns `terminal: false` (e.g., proxy timeout, server closes stream without terminal event, or heartbeat missed), line 291 resets `failures = 0` and loops `while (!input.signal.aborted)` **forever**. The UI stays in `isGenerating: true` / `isStreaming: true` indefinitely.
2. **Uncaught malformed frame crash in `consumeSse` (`chatEventStream.ts:229`):** `JSON.parse()` is unguarded; malformed SSE data throws, aborts the read, increments failure, retries up to 8 times with multi-second backoff, and leaves the empty placeholder assistant message stranded.
3. **Silent image stripping in gateway bridge (`chatBridge.ts:89-91` & `chat.ts:1379`):**
   - `chatBridge.ts` strips `msg.images` silently unless `allowExternalMedia === true`, never notifying the user or rejecting incompatible text-only models.
   - `POST /api/chat/sessions/:sessionId/generate/stream` (`chat.ts:1379`) ignores `req.body.images` completely.
4. **Incomplete `/events` terminal polling (`chat.ts:1334-1351`):** Heartbeat checks `cancelled` and `dead_letter` states, but does **not** detect `succeeded` jobs where the terminal frame was missed before subscription or closed mid-flight, nor does it close cleanly with a clear error when the job record disappears.
5. **Stuck empty assistant message on error (`useChat.ts:727-753`):** The `error` handler clears `isStreaming`/`isGenerating`, but fails to call `setStreamingMessageId(null)`, fails to reset `streamingContentRef.current = ''`, and leaves the empty placeholder assistant message (`content: ''`) rendered without any error message or retry action.
6. **Wildcard CORS header on authenticated SSE route (`chat.ts:1402`):** `res.setHeader('Access-Control-Allow-Origin', '*')` violates authenticated endpoint CORS hygiene.
7. **Missing explicit lifecycle progress events:** Backend emits only `chunk`, `reasoning`, `tool_*`, `search`, `done`, and `error`. There is no structured `chat.progress.v1` lifecycle stream (`draft`, `submitted`, `queued`, `planning`, `selecting_model`, `executing`, `streaming`, `reviewing`, `correction_requested`, `failover`, `completed`, `failed`, `cancelled`).

---

## 4. Security Implications & Affected Files

- **CORS tightening:** Remove `Access-Control-Allow-Origin: *` on `POST /api/chat/sessions/:sessionId/generate/stream`.
- **Credential redaction:** Unified deployment registry must expose only opaque account/credential references (`credentialRefLabel`), **never** raw API keys, headers, or secret values.
- **Role/execution ownership:** New supervisor, failover, model-role, and deployment catalog endpoints must require `authenticate`, enforce `actorId(req)` ownership checks, enforce rate limits, and register under `scripts/global-capability-contracts.json`.
- **Multimodal safety:** Never silently send images to a text-only deployment or silently drop attachments during failover; return explicit capability mismatch errors.
- **No paid endpoints / zero spend:** All verification tests run against deterministic local mock adapters.

### Affected Files (Planned)
- **New backend modules:**
  - `backend/src/services/gateway/failoverEngine.ts` (shared intelligent failover engine)
  - `backend/src/services/gateway/deploymentRegistry.ts` (canonical model family + deployment registry built on 5-plane intelligence)
  - `backend/src/services/gateway/supervisor.ts` (shared Decision Supervisor & Fusion parallel worker orchestrator with checkpoints, correction loop, independent worker failover pools)
  - `backend/src/services/gateway/modelRoles.ts` (12 reusable model roles + pool pinning/reset)
- **Modified backend files:**
  - `backend/src/db.ts` (`ORCA-WIN-001` WAL checkpoint on close)
  - `backend/src/services/gateway/contract.ts` (add `context_overflow` error category & retry metadata)
  - `backend/src/services/gateway/decisionRouting.ts` (`ORCA-S2-001` `substituted` fix)
  - `backend/src/services/gateway/chatBridge.ts` (explicit multimodal capability guard instead of silent stripping)
  - `backend/src/services/gateway/fusionBridge.ts` (sync deployment registry + capability metadata)
  - `backend/src/services/gateway/index.ts` (export new modules)
  - `backend/src/routes/chat.ts` (images in `/generate/stream`, remove wildcard CORS, `/events` terminal-state guard)
  - `backend/src/routes/fusion.ts` (deployment catalog, model roles, Decision Supervisor, Fusion worker-graph endpoints)
  - `backend/src/services/durableChatGenerationService.ts` (emit real `chat.progress.v1` lifecycle events & explicit multimodal check)
  - `scripts/global-capability-contracts.json` + regenerated `docs/46-GLOBAL_CAPABILITY_CONTRACTS.md`
- **Modified frontend files:**
  - `frontend/src/utils/api/pluginApi.ts` (`ORCA-S1-002` `/plugins/status/all`)
  - `frontend/src/utils/pluginProviderCatalog.ts` (`ORCA-S1-001` merge `capabilities.completion.model_map` + `manual_models`)
  - `frontend/src/store/chatStoreHelpers.ts` (consistent deployment metadata & manual model inclusion)
  - `frontend/src/utils/api/chatEventStream.ts` (bounded non-terminal reconnects, safe SSE JSON parsing, lifecycle progress events)
  - `frontend/src/hooks/useChat.ts` (lifecycle state tracking, clean error/placeholder settlement, duplicate-submission prevention)
  - `frontend/src/utils/api/fusionApi.ts` (typed clients for unified catalog, model roles, Decision Supervisor, Fusion orchestration)
  - `frontend/src/pages/ModelsPage.tsx` (grouped canonical families with expandable deployments & selected-deployment display)
  - `frontend/src/components/chat/ChatProgressStatus.tsx` (new compact expandable progress & execution inspector UI)
  - `frontend/src/components/chat/ModelRolesPanel.tsx` (new 12-role shared model-pool management UI)
  - `frontend/src/components/chat/FusionPanel.tsx` (wire decomposed worker graph, per-worker failover pools, and execution inspector)
  - `frontend/src/components/ChatMessage.tsx` (render compact expandable lifecycle progress + error retry cleanly)
  - `frontend/src/utils/sessionTransport.test.ts` (`ORCA-TEST-001` deterministic event waits)
- **Dependency fix:** `package.json` / `package-lock.json` (`ORCA-SEC-001` patched `ws` version, zero new runtime frameworks).


## Defect Resolution Update (Post-ORCA Manual Acceptance)
- **ORCA-P3-001 (PASS - deterministic)**: Repository-backed persistence added via `supervisorPersistence.ts`, `ensureSQLiteStage5Database()` tables (`supervisor_role_assignments`, `supervisor_role_fallbacks`, `supervisor_executions`), and append-only PostgreSQL migration 32 (`postgresSupervisorMigration.ts`).
- **ORCA-P3-002 (PASS - source/UI)**: `ModelRolesPanel.tsx` upgraded with ordered backup add/remove/reorder controls, independent per-worker backup pools (`worker-1`..`worker-5`), eligibility/context/health badges, and exclusion of unavailable deployments.
- **ORCA-P3-003 (PASS - source/wiring)**: `ChatPage.tsx` and `ChatInput.tsx` wired to `executeDecisionSupervisor`, `executeFusionOrchestration`, `cancelSupervisorExecution`, and `ChatProgressStatus`.
- **ORCA-P3-004 (PASS - fail-closed invoker)**: `createAuthorizedSupervisorInvoker()` in `fusionBridge.ts` wired into `POST /api/fusion/decision/execute` and `POST /api/fusion/supervisor/execute` (live inference remains **BLOCKED** pending free-tier confirmation on Windows).
- **ORCA-P3-005 (PASS - deterministic)**: Explicit `external-media-consent` UI checkbox defaults unchecked and transmits `allowExternalMedia` across Chat, Decision, Fusion, durable HTTP, and WebSocket paths.
- **ORCA-P3-006 (PASS - deterministic)**: Untrusted worker output validation, control-byte stripping, prompt-injection detection flags, and XML-escaped `<untrusted_worker_evidence>` boundaries added in `supervisor.ts`.
- **ORCA-P3-007 (PASS - source/wiring)**: `HomePage.tsx` updated to derive model counts from `/api/fusion/catalog` matching `ModelsPage.tsx`.
