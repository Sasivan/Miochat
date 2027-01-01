# Stage 1: Shared Foundation, Auto, Decision, and Fusion Design

- **Mission:** ORCA | Miochat Architecture Replacement — Stage 1 (Design Blueprint Only)
- **Design Goal:** Replace the 4 fragmented request paths with **one unified, streaming, durable, provider-independent execution architecture** that works cleanly on Windows/Linux with strict ₹0 local-first defaults and preserves all existing Miochat security boundaries.
- **UI Concept Alignment:** Directly matches the supplied UI concept (`Mode & Model` popup with `Auto` / `Decision` / `Fusion` / `Models`, `Capabilities` popup, `Decision (Config)` popup, `Fusion (Config)` popup, and inline `Execution in Chat` result card).

---

## 1. Shared 13-Part Execution Foundation

All four modes (**Manual**, **Auto**, **Decision**, **Fusion**) execute through **one** unified pipeline (`UnifiedChatOrchestrator`) running inside Libre WebUI's existing durable job runner (`durableChatGenerationService.ts` + SQL repository + SSE/WS event stream).

| # | Foundation Component | Responsibility | Replaces / Consolidates |
|---|---|---|---|
| 1 | **Canonical `DeploymentKey` & Model Catalog** | Every model uses `${providerId}:${modelId}` internally and in execution/feedback records. Keeps separate `displayName`, `providerId`, `providerModelId`, `canonicalFamily`, and `availability`. | Eliminates mixed bare-Ollama / `provider/model` / `provider:model` mismatches. |
| 2 | **Background Cached Discovery Service** | Single per-user catalog sync with **stale-while-revalidate**. Ollama discovery runs with generous `3s–5s` timeout in the background (never blocking chat with a `350ms` silent drop!). Caches last-known-good models in SQL/memory with `lastRefreshedAt`. | Replaces `listFastOllamaModels()` `350ms` race (`fusionBridge.ts:509`). |
| 3 | **Unified Tri-State Capability Evaluator** | Single source of truth returning `'supported' | 'unsupported' | 'unknown'` + `evidence: 'verified' | 'provider_declared' | 'catalog_reference' | 'heuristic'`. Optional bundled `models.dev` (`MIT`) snapshot supplies `catalog_reference` fallback (never overrides API discovery or live probes). | Replaces 3 competing checks (`chatRouteAdapter.ts:204`, `deploymentRegistry.ts:679`, `decisionRouting.ts:575`). |
| 4 | **One Unified Adapter Contract (`streamChat` first)** | Real token streaming for **all** adapters (Ollama NDJSON, OpenAI-compatible SSE, Gemini native SSE). `chat()` is simply a thin collector over `streamChat()`. Emits `empty_output` typed error if final text is empty with no tool calls. | Eliminates fake single-chunk `streamChat()` in `fusionBridge.ts:394,476` and silent blank replies. |
| 5 | **Shared Error Taxonomy & Failover Engine** | One retry/failover engine classifying: `auth`, `rate_limit`, `timeout`, `context_overflow`, `server_error`, `unsupported_modality`, `unsupported_tool`, `invalid_request`, `safety_blocked`, `empty_output`, `partial_stream`, `cancelled`. Never silently retries `auth` or `invalid_request`. | Consolidates retry paths across Manual, Auto, Decision, and Fusion. |
| 6 | **Durable Health & Cooldown Store** | Every execution outcome (Manual, Auto, Decision, Fusion) records success/failure/latency/TTFT into a single health tracker persisted periodically to SQL (surviving restarts). Model-scoped cooldowns (`rate_limit`/`server_error`/`empty_output`) vs provider-scoped quarantine (`auth`). | Replaces disconnected process-local `router.health` (`router.ts:81`). |
| 7 | **Structured Output Validation Boundary** | Uses `zod` (`MIT`) + deterministic JSON extraction/repair (strip code fences, slice outermost `{...}`) for classifier, planner, reviewer, and judge calls. On invalid schema: 1 retry or deterministic fallback, **never silent `undefined` field dropping**. | Fixes `fusionBridge.ts:1096` critical bug where `subtasks` and `reviewDecision` were discarded. |
| 8 | **Shared Consent & Security Gate** | Centralized pre-flight enforces: user ownership, decrypted credentials in-memory only, SSRF guard, image validation, and **fail-closed `allowExternalMedia === true`** before sending attachments to any non-local provider. | Preserves existing `fusionBridge.ts:932` & `ssrfGuard.ts` security guarantees. |
| 9 | **Shared Execution Context Envelope** | Normalizes prompt, attachments, RAG document context, conversation history, Workspace tool handle, `thinkingLevel` (`auto|low|medium|high|max`), `executionMode` (`ask|agent|manual`), and `webSearch` toggle identically across all 4 modes. | Removes context drift between `routes/chat.ts` and `routes/fusion.ts`. |
| 10 | **Durable Job + Single Event Protocol** | All 4 modes create a durable job record and emit ordered SQL-backed events over existing SSE/WS: `execution.state.v1`, `execution.route.v1`, `execution.worker.v1`, `chat.tool.v1`, `chat.stream.v1`, `chat.done.v1`, `chat.error.v1`. | Eliminates Decision/Fusion blocking HTTP + `650ms` polling (`ChatPage.tsx:1381`). |
| 11 | **Shared 10-State Lifecycle Machine** | `queued` → `classifying` → `planning` → `executing` → `reviewing` → `synthesizing` → `streaming` → terminal (`completed` | `partial_completed` | `failed` | `cancelled`). Every `try/finally` guarantees terminal persistence + timer cleanup. Startup reconciler converts orphaned non-terminal runs to `failed` (`server_restarted`). | Fixes stale `running` spinners and missing terminal guarantees. |
| 12 | **Unified Attribution Record** | Every completed assistant message stores `executionMode`, `executionId`, `taskCategory`, `taskCategories[]`, `requestedDeploymentKey`, `selectedDeploymentKey`, `actualDeploymentKey`, `fallbackOccurred`, `fallbackChain[]`, `capabilityEvidence`, `reasonCodes[]`, `workers[]`, `usage`, `latencyMs`. | Fixes model identity mismatches across UI, DB, and feedback. |
| 13 | **Cancellation & Budget Guard** | Propagates one `AbortController` signal through classifier, planner, concurrent proposers, tools, judge, and synthesis stream. Enforces hard wall-clock deadlines, `maxCalls`, and ₹0-first pricing tier preference. | Guarantees immediate stop & bounded token spend. |

---

## 2. Exact Auto Mode Design (Hybrid Deterministic + Lightweight Classifier)

Auto Mode replaces regex-only `planTask()` with a fast, explainable **two-tier hybrid classifier** + **strict/soft capability filter** + **evidence-based scoring**.

### 2.1 Execution Flow
1. **Normalize & Inspect Request (0ms, deterministic):**
   - Detect hard modalities from actual attachments/flags: `vision` (image present), `audio_in`, `video_in`, `tools` (agent/workspace/webSearch enabled), `long_context` (estimated tokens > threshold).
   - Detect explicit user intent hints (e.g., Workspace enabled → `coding` or `agent_task`).
2. **Tier 1 — Deterministic Fast-Path Classifier (~1ms, 0 LLM calls):**
   - High-precision rules for unambiguous cases:
     - Image attached + short caption/analyze request → `vision_analysis` (`confidence = 0.95`).
     - Image attached + code/UI/animation request → `multimodal_coding` (`confidence = 0.90`).
     - Workspace/code blocks/stack trace/git diff → `coding` / `debugging` (`confidence = 0.88`).
     - Simple short greeting / factual lookup (< 120 chars, no attachments/tools) → `general_chat` (`confidence = 0.92`).
3. **Tier 2 — Lightweight Structured Classifier (only if Tier 1 confidence < 0.80):**
   - Calls the fastest healthy **local/free-tier** model (with `timeout = 2.5s`, `maxTokens = 160`) using a strict `zod` JSON schema:
     ```json
     {
       "primaryCategory": "coding|debugging|vision_analysis|research|reasoning|creative|summarization|translation|data_analysis|agent_task|general_chat",
       "secondaryCategories": ["..."],
       "complexity": "simple|moderate|complex",
       "needsReasoning": true,
       "needsTools": false,
       "needsStructuredOutput": false,
       "confidence": 0.0
     }
     ```
   - On timeout, error, or invalid JSON → gracefully falls back to Tier 1 result (`classifierSource = 'deterministic_fallback'`).
4. **Hard Eligibility Filter (Never Silently Violate Modalities):**
   - Exclude deployments with `availability === 'unavailable'`, `deprecated === true`, missing credentials, or active cooldown.
   - Exclude non-chat specialists (embedding/TTS/STT/image-gen-only).
   - **Strict modalities (`vision`, `audio_in`, `video_in`):** Require `supported` (or if **zero** confirmed deployments exist, show a clear actionable error — **never** drop images silently!). For non-local vision deployments, require `allowExternalMedia === true`.
   - **Non-strict task skills (`coding`, `reasoning`, `tools`):** Do **NOT** hard-exclude `unknown` models! Instead, rank `supported > unknown > unsupported`, guaranteeing Auto works seamlessly even on minimal custom endpoints where Manual succeeds.
5. **Composite Ranking Formula (0..1 normalized):**
   ```
   score(d, task) =
       0.28 * capabilityFit(d, reqs)           // verified=1.0, declared=0.9, catalog=0.75, unknown=0.55, unsupported=0.0
     + 0.22 * observedReliability(d)           // EMA success rate from unified health store (prior 0.85)
     + 0.20 * userFeedbackScore(d, task)       // Bayesian-smoothed rating score (prior 0.50; see Doc 4)
     + 0.12 * contextHeadroom(d, estTokens)    // 1.0 if >= 2x estTokens, linear penalty below
     + 0.10 * costPreference(d)                // local=1.0, free_hosted=0.95, unknown=0.55, paid=0.10 (₹0-first)
     + 0.08 * latencyScore(d)                  // 1 - min(p50_ttft_ms / 8000, 1)
   ```
   - Tie-breaker: higher evidence confidence, then deterministic `deploymentKey`.
   - Records `routingDecisionId`, top 3 `alternatives`, and `excluded` reasons for the Insight panel!
6. **Stream + Bounded Failover (Up to 2 Backups):**
   - Streams the selected deployment immediately via `streamChat()`.
   - Before any content delta is emitted: on `rate_limit`, `timeout`, `server_error`, or `empty_output`, transparently switches to backup #1 then backup #2 (matching hard modalities!).
   - After first content delta is emitted: **never** silently splice two models mid-sentence; surface clean partial output + retry button.

---

## 3. Exact Decision Mode Design (Bounded Supervisor + Hard Rules + Real Parsing)

Decision Mode keeps the UI's `Decision (Config)` semantics (`Supervisor Model`, `Fallback: 2 alternatives`, `Task Focus`, `Use tools & workspace`) while eliminating wasted planning calls and fake review loops.

### 3.1 Hard Invariants
1. **Max 2 automatic fallbacks** per stage (default `fallbackLimit = 2`, configurable `0..2`) — matching the UI config directly.
2. **Real `zod`-validated JSON contracts** for `PLAN`, `REVIEW`, and `SYNTHESIS` — fixing `fusionBridge.ts:1096`.
3. **Single-step fast path:** Simple prompts (`complexity === 'simple'`, no workspace multi-file edits) plan **1 direct worker step** instead of forcing 3 boilerplate subtasks!
4. **Separate raw worker drafts from final answer:** Decision Mode ends with a streaming **synthesis/final answer stage** (or directly promotes the single accepted worker output when there is only 1 subtask, saving tokens and latency!).
5. **Bounded correction loop:** Hard cap `maxCorrectionCycles = 1` (default) or `2` (complex agent tasks), `maxWorkerCalls = 6`, `maxTotalTimeoutMs = 120_000`.
6. **Untrusted-worker boundary preserved:** Worker outputs remain wrapped inside `<untrusted_worker_evidence>` during review and synthesis.

### 3.2 Supervisor Selection & Ranking Formula
- Eligible supervisors must pass `isDeploymentSuitableForSupervision()` (text in/out, not embedding/TTS/image-gen-only, available, healthy).
- If user pinned `supervisorPrimaryKey` in `Decision (Config)`, use it first and fill up to 2 backups automatically (showing warning if pinned model lacks capability or is offline).
- If `Auto (Best Available)`, rank using:
  ```
  supervisorScore(d) =
      0.28 * observedReliability(d)
    + 0.22 * structuredOutputAndToolFit(d)     // structured_output + reasoning + tools
    + 0.18 * userFeedbackScore(d, 'decision_supervisor')
    + 0.14 * contextWindowScore(d)
    + 0.10 * costPreference(d)                 // ₹0-first
    + 0.08 * latencyScore(d)
  ```

### 3.3 Exact Decision Execution Sequence
1. **Classify** task using shared Auto classifier (inherits hard modalities + `taskFocus` hint).
2. **Plan (`PLAN_STAGE`):** Supervisor returns validated JSON:
   `{ strategy: 'single_step' | 'multi_step', summary: string, subtasks: [{ taskId, title, description, requiredCapabilities, completionCriteria }] }` (max 4 subtasks).
   - If supervisor JSON fails validation twice → fall back to deterministic 1-step (simple) or 2-step (complex) plan, setting `planSource = 'deterministic_fallback'`.
3. **Execute Workers (Sequential or dependency-ordered):** Each worker owns its own backup pool (up to 2 fallbacks), passes hard modality checks, and runs workspace tools only when enabled.
4. **Review (`REVIEW_STAGE` — skipped for clean 1-step ask-only answers unless workspace tools ran):**
   Supervisor returns validated JSON:
   `{ decision: 'accept' | 'revise' | 'abort', summary: string, issues: string[], targetTaskIds: string[] }`.
   - If `'revise'` and within budget → re-run **only** `targetTaskIds` with concrete correction notes.
5. **Finalize & Stream Final Answer:**
   - Single-step accepted → stream/finalize clean answer directly.
   - Multi-step → Synthesizer (default: active supervisor) streams a coherent final answer while worker drafts remain inspectable in the Insight panel / expandable execution card.

---

## 4. Exact Fusion Mode Design (2-Proposer Default, True Concurrency, Contradiction Detection)

Fusion Mode aligns directly with the UI's `Fusion (Config)` popup (`Proposers` default **2**, `Synthesis Model`, `Judge (optional)`, `Show individual results`).

### 4.1 Critical Fixes vs Current Code
- **Decouple `proposerCount` from `maxConcurrency`:** `proposerCount` (default `2`, range `2..5`) controls *how many independent proposer runs execute*; `maxConcurrency` (default `min(proposerCount, 3)`) throttles parallel outbound requests.
- **Model Diversity First:** Prefer **distinct provider+model deployments** for proposers so Fusion produces genuinely diverse reasoning rather than 2 copies of the same model. (If only 1 healthy model exists, warn honestly and degrade to single-model multi-lens or suggest Auto.)
- **Explicit Partial-Success & Synthesis Recovery:** Never silently report `completed` when synthesis failed or a proposer failed!

### 4.2 Exact 10-Step Concurrent Flow
1. **Preflight & Diversity Pool Selection:** Validate attachments & external-media consent; pick `proposerCount` (default `2`) distinct eligible deployments (strictly matching hard modalities like `vision` where required), plus up to `2` independent backups per proposer slot.
2. **Optional Mode Selection:** Determine proposer prompt mode:
   - *Independent Consensus (default for `proposerCount = 2`):* Both proposers answer the **full user prompt** independently with identical context (zero cross-contamination) so contradictions can be detected meaningfully!
   - *Complementary Decomposition (opt-in / Workspace complex tasks):* Supervisor produces validated JSON subtasks assigned across proposers.
3. **Emit `execution.state.v1` (`executing`) + Worker Roster:** Publish selected primary model & role for each slot immediately to the Insight panel.
4. **Concurrent Fan-Out (`p-limit` / bounded pool):** Run all proposers simultaneously using `AbortSignal` linked to the parent execution. Each proposer streams live status updates (and optional expandable draft preview) independently without blocking siblings.
5. **Independent Per-Proposer Failover:** If proposer #1 fails (`rate_limit`, `timeout`, `empty_output`, `server_error`), **only** proposer #1 switches to its backup deployment; proposer #2 continues uninterrupted.
6. **Collect & Validate Drafts:** Validate each output (non-empty, sanitized, wrapped in `<untrusted_worker_evidence>`). Compute `completedProposers` and `failedProposers`.
   - If `0` proposers succeeded → terminal `failed` with clear aggregated error.
   - If `< proposerCount` succeeded → continue with partial drafts and mark `partialSuccess = true`.
7. **Deterministic Contradiction & Duplicate Check:** Inspect completed proposer drafts for:
   - Exact/near-duplicate responses (Jaccard token overlap > 0.85 → flag `low_diversity`).
   - Polarity disagreement (one recommends/approves, another rejects/warns) — **only** when topic overlap confirms they address the same conclusion (reduces false positives from current `supervisor.ts:571-588`).
   - Numeric/unit mismatch (e.g., `answer = 42` vs `answer = 48`).
8. **Optional Judge Stage (only if `judgeModel` selected OR `contradictions.length > 0` with user-enabled judge):**
   - Calls Judge with strict `zod` JSON rubric output: `{ verdict, agreements[], conflicts[], winningClaims[], missingEvidence[], confidence }`.
   - Judge failure does **NOT** fail Fusion — logs warning and proceeds to synthesis noting `judgeSkipped: true`.
9. **Streaming Synthesis Stage:**
   - Resolves `synthesisModel` (user-selected or top-ranked eligible deployment).
   - Streams synthesized final answer token-by-token (`chat.stream.v1`) grounded strictly in `<untrusted_worker_evidence>` and Judge verdict, explicitly calling out unresolved disagreements instead of fabricating consensus.
   - **Synthesis-Failure Recovery:** If synthesis fails across its backups:
     - Mark `synthesisFailed: true`, `status: 'partial_completed'`.
     - Return cleanly formatted individual proposer outputs labeled *"Synthesis unavailable — showing individual model responses"* so the user never loses completed drafts!
10. **Persist Attribution & Emit Terminal `chat.done.v1`:** Store full proposer roster (requested/actual model per slot, latency, usage, error, backup flag), contradiction report, judge verdict, synthesizer model, and `partialSuccess` / `synthesisFailed` flags in one atomic SQL completion.
