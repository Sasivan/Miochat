# Pre-Stage 3: Decision Supervisor Report

## Implementation
- Implemented `SupervisorOrchestrationService.executeDecisionSupervisor()` in `backend/src/services/gateway/supervisor.ts`.
- Wired authenticated, rate-limited, owner-scoped routes in `backend/src/routes/fusion.ts`:
  - `POST /api/fusion/decision/execute`
  - `GET /api/fusion/decision/executions`
  - `GET /api/fusion/decision/executions/:executionId`
  - `POST /api/fusion/decision/executions/:executionId/cancel`
- Registered all routes in `scripts/global-capability-contracts.json` and regenerated `docs/46-GLOBAL_CAPABILITY_CONTRACTS.md`.

## Key Behaviors
- Primary + ordered backup supervisor pool sourced from `ModelRoleRegistry` or explicit request overrides.
- Evidence-based primary selection (`scoreDeploymentForRole()`) without brand bias.
- Structured worker assignment records (`taskId`, `parentExecutionId`, `title`, `description`, `inputRefs`, `requiredCapabilities`, `selectedDeploymentKey`, `actualDeploymentKey`, `backupPool`, `status`, `timeoutMs`, `summary`, `output`, `evidence`, `errors`, `completionCriteria`, `attempts`).
- Bounded review/correction loop enforcing `maxCorrectionCycles`, `maxWorkerCalls`, `maxTotalTimeoutMs`, and `maxRetriesPerStep`, recording explicit `stoppingReason`.
- Checkpoints (`SupervisorCheckpoint`) saved after planning, each worker result, and each review cycle so supervisor failover resumes cleanly without losing completed worker outputs.
- Cross-user ownership enforcement (`userId` check on get/list/cancel).

## Defect Fix (`ORCA-S2-001`)
- Updated `backend/src/services/gateway/decisionRouting.ts` so `substituted` is reported as `true` whenever `selectedModelKey` differs from the winning model in any non-manual routing mode (including `cost-aware`, `recommended`, `task-based`, `capability-based`, `reliability-aware`).

## Verification Status
- Decision Supervisor backup failover, checkpoint preservation, bounded correction loop, cross-user isolation, and `ORCA-S2-001` tests: **PASS** (deterministic mock adapters).
- Live external LLM supervisor planning: **NOT RUN** (₹0 zero-spend constraint).


## Defect Resolution Update (`ORCA-P3-001`, `ORCA-P3-003`, `ORCA-P3-004`, `ORCA-P3-006`)
- `POST /api/fusion/decision/execute` attaches `createAuthorizedSupervisorInvoker(userId)` by default (`mockExecution: true` stays opt-in for deterministic tests).
- `ChatPage.tsx` calls `fusionApi.executeDecisionSupervisor()` with duplicate-submission guard, passes the execution record to `ChatProgressStatus`, and wires Stop to `fusionApi.cancelSupervisorExecution()`.
- Executions, checkpoints, worker outputs, and fallback events persist across restarts via `SupervisorPersistenceStore`; in-flight runs recover safely as `failed` (`stoppingReason: 'interrupted_by_restart'`).
- Worker outputs are sanitized and framed in `<untrusted_worker_evidence>` boundaries for `REVIEW_STAGE`.
