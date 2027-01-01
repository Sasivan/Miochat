# Stage 1: Final Replacement Blueprint & Stage 2 Plan

- **Mission:** ORCA | Miochat Architecture Replacement — Stage 1 Final Consolidated Blueprint
- **Verdict Basis:** Evidence-backed synthesis of all 8 investigation tracks (`Docs 1–4`).
- **Application Code Modified in Stage 1:** **NONE**
- **Dependencies Installed in Stage 1:** **NONE**
- **Paid/Live Provider Calls Executed:** **0** (strict ₹0 budget)

---

## 1. Consolidated Architecture (Software-Mapped)

```mermaid
flowchart TB
    UI["ChatPage / Mode & Model / Capabilities / Insight Panel<br/>(React 19, Zustand, SSE/WS client)"]

    subgraph API["Express 5 API Layer (Existing Auth, Rate Limit, Budget Guard)"]
        ChatR["routes/chat.ts<br/>Unified Submit + Stream"]
        FusionR["routes/fusion.ts<br/>Thin Compatibility Facade -> Unified Runner"]
        EvalR["routes/evaluations.ts<br/>Extended Feedback & Eval API"]
    end

    subgraph Core["Unified Execution Core (New Orchestrator Over Existing Durable Runtime)"]
        Orch["UnifiedChatOrchestrator<br/>(10-state SQL lifecycle + AbortSignal)"]
        Class["HybridTaskClassifier<br/>(Tier 1 Rules -> Tier 2 Fast Local/Free JSON + zod)"]
        Dec["DecisionSupervisor<br/>(PLAN / WORK / REVIEW / SYNTH, max 2 fallbacks)"]
        Fus["FusionCoordinator<br/>(2-proposer default, p-limit, contradiction + judge + synth)"]
        Struct["StructuredOutputBoundary<br/>(zod MIT + JSON fence/repair + fallback)"]
    end

    subgraph Shared["Shared Gateway Foundation (Single Source of Truth)"]
        Cat["Background Catalog Sync<br/>(SWR cache; 3–5s Ollama timeout; optional models.dev MIT snapshot)"]
        Cap["Unified Tri-State CapabilityRegistry<br/>(supported | unsupported | unknown)"]
        Health["Unified Health & Cooldown Store<br/>(EMA reliability, TTFT, SQL-persisted cooldowns)"]
        Fail["FailoverEngine<br/>(empty_output, 429, timeout, context_overflow)"]
        Consent["Security & Consent Gate<br/>(allowExternalMedia, SSRF guard, uploadGuard)"]
        Adapters["Unified Streaming Adapters<br/>(streamChat() first: Ollama, OpenAI-Compat, Gemini)"]
    end

    subgraph Data["Existing Persistence & Security (Preserved)"]
        DB["SQLite / PostgreSQL Repositories<br/>(Durable jobs, SSE events, AES-256-GCM feedback + aggregates)"]
        Work["Libre Workspace Sandbox<br/>(workWorkspaceTools.ts)"]
        Eval["Evaluation Harness<br/>(Tier A unit + Tier B optional promptfoo@0.128.0 MIT --no-share)"]
    end

    UI --> ChatR & FusionR & EvalR
    ChatR & FusionR --> Orch
    Orch --> Class & Dec & Fus
    Class & Dec & Fus --> Struct & Cap & Health & Consent & Work
    Orch --> Fail --> Adapters
    Cat --> Cap
    Orch --> DB
    EvalR --> DB & Eval
    DB -. "Bayesian smoothed scores" .-> Class & Dec
```

---

## 2. Consolidated End-to-End Streaming Sequence (All 4 Modes)

```mermaid
sequenceDiagram
    participant UI as Browser UI (Insight + Chat)
    participant API as Express Route
    participant Job as Durable Job + SSE/WS
    participant Orch as UnifiedChatOrchestrator
    participant Cat as Catalog/Cap/Health
    participant LLM as Streaming Adapter(s)

    UI->>API: Submit (mode: direct|auto|decision|fusion, attachments, config)
    API->>Orch: Validate consent + create durable job (10-state: queued)
    API-->>UI: 202 { sessionId, messageId, executionId }
    UI->>Job: Subscribe existing SSE/WS stream (no 650ms polling!)
    Orch->>Cat: Read cached catalog + tri-state caps + health + feedback score
    Orch->>Job: execution.route.v1 (requested, selected, reasonCodes, alternatives)
    alt direct / auto
        Orch->>LLM: streamChat() (up to 2 pre-token backups on failure/empty_output)
        LLM-->>Orch: real token deltas
        Orch->>Job: chat.stream.v1 (real-time tokens)
    else decision
        Orch->>LLM: PLAN (zod JSON) -> Worker(s) -> optional REVIEW (zod JSON)
        Orch->>Job: execution.worker.v1 (live phase/status/drafts)
        Orch->>LLM: streamChat() final synthesis (or single accepted worker)
        Orch->>Job: chat.stream.v1
    else fusion
        par Independent Proposers (default 2, distinct models)
            Orch->>LLM: Proposer 1 streamChat() (+ independent backup pool)
        and
            Orch->>LLM: Proposer 2 streamChat() (+ independent backup pool)
        end
        Orch->>Orch: Deterministic contradiction/duplicate check + optional Judge (zod JSON)
        Orch->>LLM: Synthesizer streamChat() (or clean partial drafts on synth failure)
        Orch->>Job: chat.stream.v1
    end
    Orch->>Cat: Record actual outcome, latency, TTFT, empty_output/errors
    Orch->>Job: Atomic DB commit (full attribution) + chat.done.v1 (terminal)
```

---

## 3. Component Responsibility Matrix

| Layer | Component | Owns | Must NOT Do |
|---|---|---|---|
| **UI** | `ChatPage`, `Mode & Model`, `InsightPanel`, `ChatMessage` | Mode/config popups, live SSE progress, expandable worker drafts, attribution badges, thumbs up/down + optional reasons | Run routing logic, guess model capabilities, fake streaming, or poll every `650ms` |
| **API** | `routes/chat.ts`, `routes/fusion.ts`, `routes/evaluations.ts` | Auth, ownership, input validation (`zod`), backward-compatible REST shapes, enqueueing durable jobs | Execute multi-minute blocking HTTP supervisor runs |
| **Catalog** | `BackgroundCatalogSync` + `UnifiedCapabilityRegistry` | Stale-while-revalidate discovery, canonical `providerId:modelId` keys, tri-state capabilities (`supported/unsupported/unknown`) | Drop Ollama models after `350ms`; conflate `unknown` with `unsupported` for non-strict skills |
| **Routing** | `HybridTaskClassifier` + `ExplainableScorer` | Tier 1 rules + Tier 2 fast local/free JSON classification, hard modality gates, Bayesian feedback blending | Bypass `allowExternalMedia` consent or hard modality gates; silently substitute Manual mode |
| **Orchestration** | `DecisionSupervisor` + `FusionCoordinator` | Bounded planning/review/correction, 2-proposer diversity fan-out, contradiction checks, optional judge, synthesis recovery | Swallow invalid JSON; couple `proposerCount` to `maxConcurrency`; report failed synthesis as `completed` |
| **Gateway** | `UnifiedAdapters` + `FailoverEngine` + `HealthStore` | Real `streamChat()`, `empty_output` detection, error classification, SSRF guard, decrypted credentials, persisted cooldowns | Nest retries; emit fake single-chunk streams; leak secrets in logs/errors |
| **Feedback** | `EvaluationService` + `FeedbackAggregates` | Encrypted feedback upsert/delete, 11-category attribution, Fusion role credit split, replayable Bayesian scores | Persist private sessions; send external telemetry; double-count edited votes |

---

## 4. Open-Source Reuse & Dependency Matrix

| Item | License | Decision | Runtime Cost |
|---|---|---|---|
| Existing Miochat gateway, persistence, SSRF, AES-256-GCM, SSE/WS, Workspace | `Apache-2.0` | **KEEP & CONSOLIDATE** | Existing (0 new) |
| `zod` | `MIT` | **REUSE** (Stage 2 Batch 2) | Tiny pure TS, 0 transitive deps |
| `p-limit` | `MIT` | **REUSE** (optional; tiny ESM) | Tiny pure TS |
| `promptfoo@0.128.0` | `MIT` | **REUSE (dev/CLI only, `--no-share`)** | 0 app runtime RAM |
| `anomalyco/models.dev` JSON snapshot | `MIT` | **ADAPT** (static offline `catalog_reference`) | 0 runtime network calls |
| `BerriAI/litellm` model metadata format & error taxonomy | `MIT` (core only) | **ADAPT pattern/schema only** | 0 Python |
| `shrdgn/openfusion`, `langchain-ai/langgraphjs`, `Portkey-AI/gateway`, `lm-sys/RouteLLM`, `ulab-uiuc/LLMRouter`, `vllm-project/semantic-router`, OpenRouter spec | `MIT` / `Apache-2.0` / Docs | **USE AS REFERENCE / ADAPT pattern** | 0 new deps |
| `langfuse/langfuse` | `MIT` + EE | **REJECT deployment** (`16 GiB` RAM / 6 services) | Rejected |
| `Arize-ai/phoenix` | `ELv2` | **REJECT** (Python + ELv2 restriction) | Rejected |
| `@huggingface/transformers` | `Apache-2.0` | **DEFER / OPT-IN** (`500 MB+` RAM) | Not installed |

---

## 5. Dependency-Aware Migration Plan (Preserving APIs, DB, Credentials, Security, Workspace)

Every batch is **reversible**, leaves existing APIs backward-compatible, preserves all released migrations (append-only!), keeps AES-256-GCM credentials + SSRF + `allowExternalMedia` + Workspace intact, and passes automated tests before starting the next batch.

### Batch 1 — Foundation: Catalog, Tri-State Capabilities, Real Streaming & Health Store
- **Scope:**
  - Replace `listFastOllamaModels()` `350ms` race with SWR background discovery cache (`3–5s` timeout).
  - Unify `chatRouteAdapter.ts`, `deploymentRegistry.ts`, and `decisionRouting.ts` onto one tri-state `CapabilityRegistry` (`supported | unsupported | unknown`) + optional bundled `models.dev` (`MIT`) snapshot (`catalog_reference`).
  - Canonicalize `DeploymentKey` (`${providerId}:${modelId}`) and surface `requested`/`selected`/`actual`/`fallbackOccurred`.
  - Upgrade `fusionBridge.ts` adapters to real `streamChat()` + `empty_output` typed error classification.
  - Connect **Manual & Auto** execution outcomes into the unified health/cooldown store (with SQL snapshot persistence).
  - Add startup orphan-run reconciler (stale non-terminal executions → `failed` with `server_restarted`).
- **Acceptance Criteria:**
  - Slow Ollama (`800ms` simulated delay) stays visible in Auto/Decision/Fusion catalogs.
  - Auto succeeds on minimal custom OpenAI-compatible endpoints without false `coding`/`reasoning` exclusions while still strictly enforcing `vision` and `allowExternalMedia`.
  - Empty provider response triggers failover (`empty_output`), never blank assistant message.
  - All existing Manual chat, credential, SSRF, and Workspace tests pass.

### Batch 2 — Structured Output Boundary (`zod`) & Hybrid Auto Classifier
- **Scope:**
  - Install `zod` (`MIT`) in `backend/package.json`.
  - Build `StructuredOutputBoundary` (extract JSON, fence-strip, repair, validate, 1 retry / deterministic fallback).
  - Build `HybridTaskClassifier` (Tier 1 deterministic rules → Tier 2 fast local/free JSON classifier with `2.5s` timeout & fallback).
  - Wire Auto Mode through `ExplainableScorer` (including `costPreference` ₹0-first + placeholder `userFeedbackScore = 0.50`).
- **Acceptance Criteria:**
  - Invalid/truncated classifier JSON never crashes Auto Mode.
  - Routing trace records `classifierSource`, `taskCategory`, `taskCategories[]`, `alternatives`, and `excluded` reasons.
  - Unit tests cover all 11 task categories, multimodal images, and fallback triggers.

### Batch 3 — Unify Decision & Fusion Onto Durable Streaming Pipeline
- **Scope:**
  - Move Decision & Fusion execution behind `UnifiedChatOrchestrator` durable jobs + existing SSE/WS events (keeping `/api/fusion/decision/execute` and `/api/fusion/supervisor/execute` as thin compatible endpoints during transition!).
  - Fix `createAuthorizedSupervisorInvoker` so Decision `PLAN`/`REVIEW` and Fusion `DECOMPOSE`/`JUDGE` return **validated `zod` objects** (eliminating dead planning calls & dead correction loop!).
  - Add Decision single-step fast path + streaming final synthesis stage (max 2 fallbacks).
  - Decouple Fusion `proposerCount` (default `2`, distinct models preferred) from `maxConcurrency` (optional `p-limit`).
  - Add explicit `partialSuccess` and `synthesisFailed` recovery (never falsely mark `completed`).
  - Upgrade contradiction detection to require topic overlap before polarity comparison.
  - Retire/remove legacy `gateway/fusion.ts` dead path behind a clean deprecation check.
- **Acceptance Criteria:**
  - Production Decision Mode actually parses `subtasks` and executes bounded `revise` cycle when mocked reviewer returns `decision: 'revise'`.
  - Fusion with `proposerCount = 2` runs 2 independent models concurrently and preserves both drafts if synthesis fails.
  - Live tokens stream in Decision & Fusion; browser refresh resumes run state from durable SQL stream with zero stuck `running` spinner.
  - Removing `650ms` polling in `ChatPage.tsx` verified with mocked SSE reconnect test.

### Batch 4 — Extended Feedback Attribution, Bayesian Scores & Eval Harness
- **Scope:**
  - Append-only SQL migration (both **SQLite** and **PostgreSQL**) adding attribution columns to `message_feedback` + replayable `model_feedback_aggregates` table.
  - Extend `evaluationService.ts` + `ChatMessage.tsx` optional reason chips (up/down, update/clear, private session exclusion).
  - Implement Fusion/Decision role-split attribution + Bayesian-smoothed score with `PRIOR_WEIGHT = 5`, `HALF_LIFE_DAYS = 90`, `MIN_EFFECTIVE_SAMPLES = 3`.
  - Plug `userFeedbackScore` into `ExplainableScorer` (with user opt-out toggle).
  - Wire Tier A unit tests + optional Tier B `promptfoo@0.128.0` `--no-share` offline eval config.
- **Acceptance Criteria:**
  - Updating/clearing a vote adjusts aggregates accurately with zero double-counting.
  - Private session feedback returns rejected/skipped server-side.
  - Replay recomputation from `message_feedback` produces bit-identical aggregate scores.
  - `compile_applet`, `lint_applet`, `type-check`, backend regression suite, and frontend unit tests all pass.

### Batch 5 — Opt-In Bounded Exploration & Final Hardening (Optional)
- **Scope:**
  - Add opt-in, default-OFF contextual-bandit exploration (`epsilon <= 0.05`, top-3 candidates, ₹0-only, never Workspace/pinned/missing-modality).
  - Run Windows verification checklist (`C:\sasivan\Miochat`) and optional user-approved live acceptance.

---

## 6. Rollback Strategy

1. **Feature-flagged cutover:** Keep `ORCHESTRATOR_UNIFIED_STREAM=true|false` toggle during Batches 3–4 so Decision/Fusion can fall back cleanly if an edge case surfaces.
2. **Append-only DB migrations:** New feedback attribution columns are nullable/defaulted — older code continues reading/writing `message_feedback` safely without rollback schema destruction.
3. **Zero credential/format breaking changes:** Existing AES-256-GCM keys, session messages, and plugin JSON manifests stay 100% compatible.
4. **Git-level rollback:** Each batch ships in one isolated, testable commit (only when user authorizes commits/pushes).

---

## 7. Independent Review Checklist (Track 8 Cross-Audit)

| Check | Result | Notes / Resolution |
|---|---|---|
| Contradiction check: `plugins/` count | **Resolved** | Older `MASTER_ARCHITECTURE_AUDIT.md` said 24; direct sandbox listing confirms **40** manifests (`nvidia.json` absent). |
| Contradiction check: Feedback system | **Resolved** | Initial plan might have built a new feedback table; source inspection proved `evaluationService.ts` + `ChatMessage.tsx` already exist → **extended**, not duplicated. |
| Contradiction check: `supervisor.ts` vs `fusionBridge.ts` | **Resolved** | `supervisor.ts` *looked* like it supported JSON planning and review loops, but `fusionBridge.ts:1096` stripped all structured fields in prod. Highlighted as critical confirmed root cause. |
| Contradiction check: `fusion.ts` vs `supervisor.ts` | **Resolved** | Both engines exist; `supervisor.ts` is the active engine wired in `ChatPage.tsx`, while `gateway/fusion.ts` is legacy (`FUSION_ENABLED`). Scheduled for clean retirement in Batch 3. |
| Contradiction check: Windows vs Sandbox | **Resolved** | Sandbox is Linux `4.19.0-gvisor` with no `.git`. Git commit hash, Windows build details, and live provider calls are explicitly marked **unverified** — nothing fabricated. |
| Security boundary check | **Pass** | Preserves SSRF guard, AES-256-GCM encryption, `allowExternalMedia === true`, `<untrusted_worker_evidence>` wrapping, Workspace sandbox, and private-session exclusion. |
| Budget & dependency discipline | **Pass** | ₹0 spend, zero Python/Docker sidecars, zero duplicate gateways, only `zod` (+ optional `p-limit`) proposed for runtime, `promptfoo` strictly optional dev CLI. |
| UI concept alignment | **Pass** | Matches `Mode & Model`, `Capabilities`, `Decision (Config)`, `Fusion (Config)` (`Proposers: 2`, `Synthesis Model`, `Judge optional`, `Show individual results`), and inline `Execution in Chat` card. |
