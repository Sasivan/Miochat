# Pre-Stage 3 Open-Source Research

- **Evaluation date:** 2026-12-31
- **Policy:** Reference and design analysis only. No heavy orchestration framework installed; no gateway replacement; ₹0 spend.

---

## 1. Summary Comparison

| Project | License | Runtime / Deps | Integration Complexity | Security Implications | Decision |
|---|---|---|---|---|---|
| **LangGraph** (`@langchain/langgraph`) | MIT | Node/TS; pulls `@langchain/core` + graph state packages | High (new state graph runtime, schema duplication, checkpoint adapter) | Extra transitive dependency surface; would duplicate existing SQL persistence & durable event streams | **Adopt pattern only (do NOT install)** |
| **LiteLLM** | MIT (core proxy; enterprise extras proprietary) | Python service (`litellm`) + external proxy server | Very High (violates constraint: no replacing gateway with a proxy) | Introduces separate Python process, network hop, secret duplication | **Adopt pattern only (do NOT install)** |
| **OpenRouter Routing Docs** | Docs / API specification | N/A (zero deps) | Low (conceptual model for fallbacks, context fallback, attribution) | Requires verifying actual returned deployment ID so client never trusts requested model as executed model | **Adopt routing & attribution semantics natively** |
| **Vercel AI SDK Streaming** | Apache-2.0 | TS packages (`ai`, `@ai-sdk/*`) | Medium-High (overlapping streaming protocol vs existing SSE + durable events) | Would create two competing stream parsers alongside `chatEventStream.ts` and `durableChatGenerationService.ts` | **Adopt UI lifecycle/event conventions only (do NOT install)** |

---

## 2. Detailed Evaluations

### 2.1 LangGraph
- **What we studied:** Supervisor-worker architecture, conditional review/correction edges, parallel fan-out (`Send`/map-reduce), persistent checkpointing, cancellation signals, and explicit completion/recursion limits.
- **Why existing code covers it:** Libre WebUI already has TypeScript persistence (`backend/src/persistence/`), durable job cancellation (`durableJobRuntime`), SSE event streaming, and `FusionOrchestrationService`. Adding LangGraph would duplicate state management and expand `node_modules` unnecessarily.
- **Design adopted natively in `supervisor.ts`:**
  - Bounded state machine with explicit `maxCorrectionCycles`, `maxWorkerCalls`, `maxTotalTimeoutMs`, and `stoppingCriteria`.
  - Per-worker structured result envelopes (concise findings + evidence + status instead of full transcript dumps into supervisor context).
  - Checkpoint snapshots saved after planning, each worker completion, and each supervisor review so supervisor failover resumes safely without losing completed worker outputs.

### 2.2 LiteLLM
- **What we studied:** Deployment groups (same canonical model family mapped to multiple endpoints/keys), error-classified retry policies, `Retry-After` handling, cooldown timers, credential quarantine, context-window fallbacks, and fallback chains.
- **Why we do NOT replace the gateway:** Explicit project constraint forbids replacing the existing gateway with LiteLLM or any Python proxy. Our Node/TS gateway already enforces SSRF guards, per-user encrypted credentials, and audit logging.
- **Design adopted natively in `deploymentRegistry.ts` & `failoverEngine.ts`:**
  - Separate **Canonical Model Family** from **Model Deployment** (provider + endpoint + model ID + opaque credential reference).
  - One unified retry/failover engine implementing the full error-class matrix (`rate_limit`, `context_overflow`, `auth`, `server`/`outage`, `timeout`, `unsupported_modality`, `unsupported_tool`, `invalid_request`, `safety_blocked`, `partial_stream`, `cancelled`), per-deployment cooldowns, credential quarantine, exponential backoff with deterministic jitter hook, and strict no-nested-retry guard.

### 2.3 OpenRouter Routing Documentation
- **What we studied:** Automatic provider/model fallback lists, context-length-aware filtering before failover, forbidding silent capability downgrades, and returning the **actual** executed model/provider attribution (`resolvedDeploymentKey`) distinct from the requested model.
- **Design adopted natively:**
  - Track both `requestedDeploymentKey` and `actualDeploymentKey` on every Decision Supervisor, worker, Fusion, and chat response.
  - Never report an unconfirmed backup as activated; mark `backupActivated: true` only after the backup deployment successfully executes or begins returning output.
  - Filter failover candidates by required modalities and estimated prompt context tokens before selecting a backup.

### 2.4 Vercel AI SDK Streaming
- **What we studied:** Clean separation of lifecycle status events (`submitted`, `streaming`, `ready`, `error`), transient progress/annotation events separated from answer text deltas, abort/stop semantics, and duplicate-chunk prevention.
- **Why we reuse existing SSE:** Libre WebUI already has encrypted durable SQL-backed SSE events (`GET /api/chat/sessions/:id/events` + `chatEventStream.ts`). Adding Vercel AI SDK would introduce an overlapping protocol.
- **Design adopted natively:**
  - Keep answer text deltas (`chunk`), reasoning deltas (`reasoning`), and structured lifecycle progress events (`chat.progress.v1`) strictly separate.
  - Define an explicit 13-state message lifecycle (`draft`, `submitted`, `queued`, `planning`, `selecting_model`, `executing`, `streaming`, `reviewing`, `correction_requested`, `retrying_failover`, `completed`, `failed`, `cancelled`).
  - Fix `consumeSse` and reconnect bounds so non-terminal closes never spin forever.

---

## 3. Dependency Decision

- **New runtime frameworks added:** **0**
- **Targeted security patch only:** Upgrade `ws` (transitive + direct) to resolve `ORCA-SEC-001` (`GHSA-8862-65x6-997w`, `GHSA-25qv-j4h4-x525`).
