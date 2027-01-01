# ORCA | Miochat Stage 2 — Batch 1: Shared Execution Foundation Replacement

**Project:** Libre WebUI / Miochat (`v0.47.0`, Apache-2.0)  
**Scope:** Stage 2 — Batch 1 ONLY (Shared Execution Foundation Replacement)  
**Budget Constraint:** Strict ₹0 (zero paid APIs, zero hosted services, zero `models.dev` snapshots)  
**Runtime Observed:** `Linux localhost x86_64`, Node.js `v22.24.0`, `40` bundled plugin manifests in `plugins/`  
**Git Status:** Unavailable in this sandbox (`fatal: not a git repository`); no commit or push was executed.  
**Windows 11 Verification:** `BLOCKED` (executed inside Linux sandbox; no Windows host available).

---

## 1. Executive Summary

Batch 1 replaced Miochat's fragmented request execution foundation with a single shared, persisted lifecycle foundation (`UnifiedChatOrchestrator`) shared by **Direct (Manual)**, **Auto**, **Decision**, and **Fusion** modes, without altering routing strategies, Auto classifier design, Decision ranking algorithms, Fusion synthesis algorithms, or feedback/rating intelligence (reserved for later batches).

Only one new production dependency was added: **`zod`** (MIT license) in `backend/package.json`. No `models.dev` snapshot, LiteLLM, Semantic Router, Langfuse, Phoenix, Docker sidecar, or Python sidecar was introduced.

---

## 2. Batch 1 Scope Completed vs Deferred

### Completed in Batch 1
- Shared `UnifiedChatOrchestrator` + persisted 10-state lifecycle machine (`CREATED`, `CLASSIFYING`, `ROUTING`, `EXECUTING`, `STREAMING`, `COMPLETED`, `FAILED`, `CANCELLED`, `TIMED_OUT`, `NO_ELIGIBLE_MODEL`).
- `zod` boundary schemas + `parseStructuredSupervisorOutput()` fixing structured JSON loss for `PLAN`, `DECOMPOSE`, and `REVIEW` supervisor stages.
- Stale-while-revalidate (SWR) `CatalogDiscoveryService` removing the `350ms` Ollama discovery cutoff, with `forceRefresh` forwarding through `refreshModelCatalogForUser`.
- Canonical tri-state capability evaluation (`SUPPORTED | UNSUPPORTED | UNKNOWN`) separating strict modality checks from soft preferences and avoiding unsafe specialist non-vision inference.
- Canonical `DeploymentKey` (`providerId:modelId`) identity normalization, legacy slash/bare resolution, duplicate ambiguity detection, and UI attribution fix (`actualDeploymentKey` / `supervisorActualKey` / `model`).
- Real multi-chunk streaming adapters for Ollama and plugins in `fusionBridge.ts` with `ttftMs`, `latencyMs`, `usage`, cancellation, and typed `empty_output` failover.
- SQL-persisted model health and bounded cooldowns (`model_health_state`), surviving router restarts with model-scoped isolation and capped max cooldown (`<= 10 minutes`).
- Startup orphan recovery (`recoverOrphanedExecutions()`) in embedded mode, converting interrupted non-terminal SQL requests to `FAILED` (`interrupted_by_restart`) without auto-rerunning non-idempotent tools or workspace code execution.
- Decision and Fusion routes wired onto `UnifiedChatOrchestrator` plus SSE progress streaming (`GET /api/fusion/executions/:executionId/stream`) with graceful fallback to polling in `ChatPage.tsx`.
- Append-only PostgreSQL migration **v33** (`execution-foundation`) alongside SQLite extension tables (v32 left untouched).

### Explicitly Out of Scope (Deferred to Later Batches)
- Auto classifier redesign.
- Decision ranking algorithm redesign.
- Fusion synthesis redesign.
- Feedback / rating intelligence loop.
- Removal of legacy `gateway/fusion.ts`.

---

## 3. Architecture Diagram

```mermaid
flowchart TD
    UI[ChatPage / ChatMessage] -->|Direct / Auto| DCG[DurableChatGenerationService]
    UI -->|Decision / Fusion POST| FR[routes/fusion.ts]
    UI -->|SSE stream w/ polling fallback| SSE[GET /api/fusion/executions/:id/stream]

    DCG --> UO[UnifiedChatOrchestrator<br/>10-state SQL Lifecycle]
    FR --> UO
    UO --> SSE

    DCG --> FB[fusionBridge.ts<br/>Real Streaming + Zod Supervisor Parser]
    FR --> SUP[defaultSupervisorService]
    SUP --> FB

    FB --> CD[CatalogDiscoveryService<br/>SWR Cache + 4s Ollama Timeout]
    FB --> CC[capabilityContract.ts<br/>SUPPORTED / UNSUPPORTED / UNKNOWN]
    FB --> DK[deploymentKey.ts<br/>providerId:modelId]
    DCG --> RT[ExplainableRouter<br/>SQLiteModelHealthStore]
    SUP --> RT

    UO --> SQL[(SQLite / PG v33<br/>unified_execution_requests)]
    RT --> SQLH[(SQLite / PG v33<br/>model_health_state)]
```

---

## 4. Lifecycle State Machine

```mermaid
stateDiagram-v2
    [*] --> CREATED
    CREATED --> CLASSIFYING
    CREATED --> ROUTING
    CREATED --> EXECUTING
    CLASSIFYING --> ROUTING
    CLASSIFYING --> EXECUTING
    ROUTING --> EXECUTING
    ROUTING --> STREAMING
    EXECUTING --> ROUTING
    EXECUTING --> STREAMING
    EXECUTING --> COMPLETED
    STREAMING --> COMPLETED

    CREATED --> FAILED
    CREATED --> CANCELLED
    CREATED --> TIMED_OUT
    CREATED --> NO_ELIGIBLE_MODEL
    CLASSIFYING --> FAILED
    CLASSIFYING --> CANCELLED
    CLASSIFYING --> TIMED_OUT
    CLASSIFYING --> NO_ELIGIBLE_MODEL
    ROUTING --> FAILED
    ROUTING --> CANCELLED
    ROUTING --> TIMED_OUT
    ROUTING --> NO_ELIGIBLE_MODEL
    EXECUTING --> FAILED
    EXECUTING --> CANCELLED
    EXECUTING --> TIMED_OUT
    EXECUTING --> NO_ELIGIBLE_MODEL
    STREAMING --> FAILED
    STREAMING --> CANCELLED
    STREAMING --> TIMED_OUT
```

Guaranteed invariants:
- Invalid transitions throw `InvalidLifecycleTransitionError`.
- `ensureTerminal()` guarantees at most one terminal state and one terminal event per request.
- Startup recovery marks interrupted SQL rows `FAILED` (`interrupted_by_restart` for non-idempotent/workspace runs, `interrupted_before_execution_safe_to_retry` for idempotent pre-execution runs).

---

## 5. New & Modified Files

### New Files
- `backend/src/services/gateway/deploymentKey.ts`
- `backend/src/services/gateway/capabilityContract.ts`
- `backend/src/services/gateway/schemas.ts`
- `backend/src/services/gateway/catalogDiscovery.ts`
- `backend/src/services/gateway/modelHealthStore.ts`
- `backend/src/services/gateway/unifiedLifecycle.ts`
- `backend/src/persistence/postgresExecutionFoundationMigration.ts` (v33 `execution-foundation`)
- `scripts/test-stage2-batch1-foundation.mjs`
- `docs/STAGE_2_BATCH_1_SHARED_EXECUTION_REPORT.md`

### Modified Files
- `backend/package.json` / `package-lock.json` (added `zod` only)
- `backend/src/persistence/postgresMigrationRegistry.ts` (registered v33 after v32)
- `backend/src/persistence/sqliteExtensionRepositories.ts` (added `model_health_state` and `unified_execution_requests` tables + indexes)
- `backend/src/services/gateway/contract.ts` (`ttftMs`, `'empty_output'`)
- `backend/src/services/gateway/failoverEngine.ts` (`'empty_output'` bounded failover)
- `backend/src/services/gateway/router.ts` (optional `ModelHealthPersistenceStore` hydration & bounded cooldown persistence)
- `backend/src/services/gateway/index.ts` (re-exported new foundation modules)
- `backend/src/services/gateway/chatRouteAdapter.ts` (`evaluateAllCapabilities`)
- `backend/src/services/gateway/deploymentRegistry.ts` (`evaluateCapability` delegation with `CapabilityFlag` adapter)
- `backend/src/services/gateway/decisionRouting.ts` (`evaluateCapability` check; removed unused `isConfirmedSupported` import)
- `backend/src/services/gateway/supervisor.ts` (`new ExplainableRouter(createDefaultModelHealthStore())`)
- `backend/src/services/gateway/fusionBridge.ts` (real streaming adapters, `listCachedOllamaModels` SWR + `forceRefresh`, `parseStructuredSupervisorOutput`, removed unused `defaultUnifiedOrchestrator` import)
- `backend/src/services/durableChatGenerationService.ts` (lifecycle integration, canonical `DeploymentKey` metadata, `empty_output` detection, router health recording)
- `backend/src/routes/fusion.ts` (Decision & Fusion lifecycle wrapping, canonical attribution fields, `GET /catalog/discovery-status`, `GET /executions/:executionId/stream` SSE, unified cancel routes)
- `backend/src/index.ts` (startup `recoverOrphanedExecutions()` in embedded mode)
- `frontend/src/utils/api/fusionApi.ts` (`streamExecution` fetch-based SSE reader with session headers)
- `frontend/src/pages/ChatPage.tsx` (SSE progress streaming with polling fallback)
- `frontend/src/components/ChatMessage.tsx` (authoritative `actualDeploymentKey` / `supervisorActualKey` / `model` display priority)
- `scripts/test-stage2-unified-chat.mjs` (cleared `defaultCatalogDiscoveryService` cache for `userA.id` when test #2 swaps mocked Ollama daemon instances in-process)

---

## 6. Dependencies & Licensing

| Package | Workspace | Purpose | License | Cost |
|---|---|---|---|---|
| `zod` | `backend` | Runtime validation for lifecycle, capabilities, supervisor JSON | MIT | ₹0 |

No other production dependencies were added. No `models.dev` snapshot was added.

---

## 7. Persistence & Migrations

- **SQLite:** `ensureSQLiteStage5Database()` creates `model_health_state` and `unified_execution_requests` (idempotent `CREATE TABLE IF NOT EXISTS` + indexes).
- **PostgreSQL:** Append-only migration **v33** (`execution-foundation`) added in `postgresExecutionFoundationMigration.ts` and registered after v32 (`postgresSupervisorMigration.ts` left completely untouched).
- **Parameterized SQL:** All queries use `?` / bound parameters; no string-interpolated user input.

---

## 8. API & Compatibility Changes

All existing endpoints remain intact and backward compatible:
- Added `GET /api/fusion/catalog/discovery-status` (authenticated, user-scoped).
- Added `GET /api/fusion/executions/:executionId/stream` (authenticated SSE stream gated by `ORCHESTRATOR_UNIFIED_STREAM !== 'false'`; emits `lifecycle`, `snapshot`, and `done` events, enforces `userId` ownership on every event).
- Added `POST /api/fusion/executions/:executionId/cancel` (cancels both supervisor and unified lifecycle records).
- Updated `/decision/executions/:executionId/cancel` and `/supervisor/executions/:executionId/cancel` to also cancel the matching `UnifiedChatOrchestrator` record.
- Persisted assistant `providerMetadata` now includes `requestId`, `requestedDeploymentKey`, `selectedDeploymentKey`, `actualDeploymentKey`, and `fallbackOccurred`.

---

## 9. Security & Privacy Review

- **Authentication & Ownership:** New SSE and cancel routes sit behind the existing `/api/fusion` `authenticate` + `rateLimit` middleware and enforce `userId` ownership per record and per emitted SSE event.
- **No PII/Secret Leakage:** Startup orphan recovery logs counts only. Error normalization retains secret redaction. No credentials or tokens appear in health or lifecycle tables.
- **External Media & SSRF Controls:** Preserved unmodified (`allowExternalMedia === true` still required for non-local image attachments across Direct, Auto, Decision, and Fusion).
- **Non-Idempotent Tool Safety:** Requests flagged with `hasNonIdempotentTools` or `workspaceTaskId` are never marked eligible for automatic retry on restart.
- **Dependency Audit (`npm audit --workspace=backend`, read-only):** `1` high-severity vulnerability reported in **`js-yaml`** (`js-yaml: Uncontrolled Resource Consumption`, pre-existing, `fixAvailable: true`). **`zod` has 0 vulnerabilities.** `npm audit fix` was intentionally NOT run.

---

## 10. Verification Results

| Check | Result | Notes |
|---|---|---|
| `npm run build:backend` | **PASS** | Clean `tsc` build to `backend/dist` |
| `npm run type-check --workspace=backend` | **PASS** | `0` errors |
| `npm run type-check --workspace=frontend` | **PASS** | `0` errors (`tsconfig.json` + `tsconfig.node.json`) |
| `npm run lint:backend` | **PASS** | `0` errors, `0` warnings |
| `npm run lint:frontend` | **PASS** | `0` errors (`6` pre-existing React Compiler warnings) |
| `scripts/test-stage2-batch1-foundation.mjs` | **PASS** | `9/9` passed |
| Combined Stage 1 + Stage 2 + Pre-Stage 3 + Batch 1 backend suites | **PASS** | `45/45` passed (`0` fail, `0` skipped) |
| `npm run test:unit --workspace=frontend` | **PASS** | `358/358` passed (`0` fail, `0` skipped) |
| `npm audit --workspace=backend` (read-only) | **PARTIAL** | `1` pre-existing high vulnerability in `js-yaml`; `0` in `zod` |
| Live paid provider inference | **NOT RUN** | Strict ₹0 offline constraint |
| Browser screenshots / Playwright E2E | **BLOCKED** | Not run in sandbox |
| Windows 11 host verification | **BLOCKED** | Linux sandbox only; cannot prove Windows behavior |

---

## 11. Known Limitations & Test Fixture Note

- **SWR Cache in `scripts/test-stage2-unified-chat.mjs`:** Test #2 swaps `ollamaService.getModels` in place twice within milliseconds on the same `userId` to simulate separate Ollama daemons. Added `defaultCatalogDiscoveryService.clear(userA.id)` at those two daemon-swap points to preserve realistic test isolation while keeping the 30s SWR cache active in production.
- **PostgreSQL Runtime Drill:** Migration v33 is verified structurally via registry test; live PostgreSQL execution was not run in this SQLite sandbox (`NOT RUN`).
- **Pre-existing `js-yaml` high advisory:** Documented from read-only audit; untouched in Batch 1 to keep scope minimal.
- **In-Process SSE Subscription:** `GET /api/fusion/executions/:executionId/stream` broadcasts in-process lifecycle events plus 500ms SQL snapshot updates. Multi-replica Redis fan-out is outside Batch 1 scope.

---

## 12. Next Steps (Requires Review Approval Before Starting)

Await review and approval before starting **Stage 2 — Batch 2** (Auto classifier redesign, Decision ranking algorithm, Fusion synthesis redesign, or feedback/rating intelligence).
