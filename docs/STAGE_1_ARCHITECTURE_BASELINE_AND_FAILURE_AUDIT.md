# Stage 1: Architecture Baseline and Failure Audit

- **Mission:** ORCA | Miochat Architecture Replacement — Stage 1 (Research, Audit, and Design Only)
- **Target Product:** Libre WebUI / Miochat (`v0.47.0`, root license `Apache-2.0`)
- **Application Code Modified:** **None** (read-only audit)
- **Provider Calls Executed:** **0** (strict ₹0 budget)
- **Audit Mode:** Evidence-backed inspection of actual source code in workspace

---

## 1. Environment & Repository Baseline

| Field | Verified Sandbox Observation | Status / Caveat |
|---|---|---|
| **Workspace root** | `/app/applet` (mapped as `/` in file tools) | Verified |
| **Git metadata** | `fatal: not a git repository (or any of the parent directories): .git` | **Unavailable in sandbox.** Branch/commit hash cannot be live-verified here. Historical `docs/MASTER_ARCHITECTURE_AUDIT.md` mentions upstream `686b7ee98f1830c1c61d3c714f832732411e38b5` (`v0.47.0`), cited strictly as historical context. |
| **Operating System** | Linux `4.19.0-gvisor`, `x64`, 2 CPUs, `4.3 GB` RAM | **Linux sandbox, NOT Windows.** Target host `C:\sasivan\Miochat` Windows version and live Ollama/GPU telemetry are **unverified** in this environment. |
| **Node.js Runtime** | `v22.24.0` (`package.json` requires `>= 22.22.0`) | Verified |
| **Package Manager** | `npm` workspaces (`frontend`, `backend`), single `package-lock.json` | Verified |
| **Frontend Stack** | React `19.3.1`, Vite `8.4.4`, Zustand `5.1.0`, React Router `8.5.5`, Tailwind `4.3.3`, i18next `27.2.14`, Playwright `1.66.1`, TypeScript `7.1.2` | Verified (`frontend/package.json`) |
| **Backend Stack** | Express `5.2.1`, `better-sqlite3` `13.0.2`, `pg` `8.23.0`, `redis` `6.2.1`, `@strands-agents/sdk` `1.20.0`, `@strands-agents/harness` `0.8.0`, `@modelcontextprotocol/sdk` `1.30.1`, `undici` `8.10.0`, `ws` `8.23.4`, `tsx` `4.23.16`, TypeScript `7.1.2` | Verified (`backend/package.json`) |
| **Candidate OSS Packages Already Installed?** | `zod`, `p-limit`, `cockatiel`, `jsonrepair`, `promptfoo`, `@huggingface/transformers`, `@langchain/*`: **NONE installed** | Verified via `grep` across `package.json`, `backend/package.json`, `frontend/package.json` |
| **Bundled Plugin Manifests** | **40** JSON manifests in `plugins/` (`nvidia.json` absent; earlier audit doc noted 24 — corrected here from direct directory listing) | Verified via `ls plugins/` |
| **Root Template Leftovers** | `src/`, `index.html`, `vite.config.ts`, `.env.example`, `metadata.json` exist alongside `frontend/` and `backend/` | Verified |

---

## 2. Relevant File Inventory

### Backend — Orchestration, Gateway, Routing, and Evaluation
- `backend/src/routes/chat.ts` — Manual & Auto durable chat endpoints (`POST /api/chat/...` around `:1072`)
- `backend/src/routes/fusion.ts` — Legacy `/fusion/execute` endpoints plus active `/fusion/decision/execute` (`:943`), `/fusion/supervisor/execute` (`:1122`), and `prepareSessionOrchestrationContext` / `finalizeSessionOrchestrationMessage` (`:350-467`)
- `backend/src/routes/evaluations.ts` — Existing feedback CRUD (`/feedback`, `/feedback/:messageId`, `/feedback/all`), arena votes/matches, and evaluation harness routes (`:90-180`)
- `backend/src/services/durableChatGenerationService.ts` — Durable generation job runner used by **Manual** and **Auto** modes (`streamGeneratedAssistant` `:289-470`, execution & completion `:1000-1157`)
- `backend/src/services/evaluationService.ts` — Existing encrypted message feedback (`upsertFeedback` `:149-180`), Arena Elo (`K=32`, base `1000`), and durable eval sets/runs
- `backend/src/services/gateway/adapters.ts` — `extractDiscoveredCapabilities` (`:66-347`), `ensureSafeProviderUrl` (`:349`), `fetchStreamingWithClassification` (`:415`), `GeminiNativeAdapter`, `OpenAICompatibleAdapter`
- `backend/src/services/gateway/chatRouteAdapter.ts` — Optional gateway adapter path for chat routes; excludes `codex-oauth`, `anthropic`, `chatgpt.com`, `api.anthropic.com` (`:132-139`); builds minimal capability registry (`:204-231`)
- `backend/src/services/gateway/deploymentRegistry.ts` — Unified deployment records and `matchesCapability` (`:679-732`)
- `backend/src/services/gateway/decisionRouting.ts` — Regex `planTask()`, `DecisionRoutingService.route()` (`:550-690`), strict `isConfirmedSupported` check (`:575`, `:656`)
- `backend/src/services/gateway/modelIntelligence.ts` — `ModelCapabilityIntelligenceService`, `isConfirmedSupported` (`:205-213`)
- `backend/src/services/gateway/modelRoles.ts` — 12 role definitions, `scoreDeploymentForRole` (`:220-316`), `ModelRoleRegistry.resolveRolePool` (`:455-612`)
- `backend/src/services/gateway/router.ts` — `ExplainableRouter` with process-local in-memory `health` map (`:81`)
- `backend/src/services/gateway/failoverEngine.ts` — Retry/failover engine with error classification and cooldowns
- `backend/src/services/gateway/fusion.ts` — Legacy `FusionOrchestrationService` gated by `process.env.FUSION_ENABLED === 'true'` (`:949`)
- `backend/src/services/gateway/fusionBridge.ts` — `declaredCapabilitiesForModel` (`:102-160`), `extractPluginResponseText` (`:162-193`), fake-streaming adapters (`:394-400`, `:476-482`), `listFastOllamaModels` 350ms race (`:505-532`), `createAuthorizedSupervisorInvoker` (`:918-1119`), `resolveAutoModelForChatTurn` (`:1137-1199`)
- `backend/src/services/gateway/supervisor.ts` — `SupervisorOrchestrationService` (`decomposeTaskDeterministically` `:380-482`, `buildIntegrationReport` `:524-620`, `resolveOrderedPool` `:975-1020`, `buildWorkerPool` `:1022-1067`, `executeDecisionSupervisor` `:1158-1815`, `executeFusionOrchestration` `:1823-2460`)
- `backend/src/services/gateway/evaluationHarness.ts` — S3C evaluation harness (`PROMPTFOO_PINNED_VERSION = '0.128.0'`, `MIT`, simulated/promptfoo_cli/live_provider modes `:39-69`)

### Frontend
- `frontend/src/pages/ChatPage.tsx` — Mode dispatch (`:1370-1560`), polling loop every `650ms` (`:1381`), `decisionRequiredCaps` (`:1383-1391`), `proposerCount` → `maxConcurrency` mapping (`:1429-1431`), fallback message patching (`:1466-1481`), cleanup (`:1525-1543`)
- `frontend/src/hooks/useChat.ts` — WebSocket `generation_progress` (`:508-526`), `tool_event` (`:531-599`), streaming state (`isStreaming`, `setIsGenerating`)
- `frontend/src/components/ChatMessage.tsx` — Message rendering, existing thumbs up/down + tags/comment feedback handlers (`:629-666`), rating buttons (`:1261-1286`)

---

## 3. Exact Request Paths (Current State)

```mermaid
sequenceDiagram
    title Current Split Execution Paths (4 Divergent Flows)
    participant UI as ChatPage / useChat
    participant ChatAPI as routes/chat.ts
    participant Durable as durableChatGenerationService
    participant FusionAPI as routes/fusion.ts
    participant Bridge as fusionBridge.ts
    participant Sup as supervisor.ts
    participant Prov as Provider / Ollama

    rect rgb(235, 245, 255)
    Note over UI,Prov: 1. MANUAL (Direct) — Real Streaming
    UI->>ChatAPI: POST /api/chat/...
    ChatAPI->>Durable: queueDurableGeneration(mode='direct')
    Durable->>Prov: streamGeneratedAssistant() (real SSE/WS chunks)
    Prov-->>Durable: token deltas + usage
    Durable-->>UI: chat.stream.v1 -> chat.done.v1 (authoritative.model)
    end

    rect rgb(235, 255, 240)
    Note over UI,Prov: 2. AUTO — Real Streaming, Regex Routing Only
    UI->>ChatAPI: POST /api/chat/... (mode='auto')
    ChatAPI->>Durable: queueDurableGeneration(mode='auto')
    Durable->>Bridge: resolveAutoModelForChatTurn() (350ms Ollama race!)
    Bridge->>Bridge: planTask() regex + strict isConfirmedSupported()
    Durable->>Prov: streamGeneratedAssistant() (real SSE/WS chunks)
    Durable-->>UI: chat.done.v1 (model = actualModelName, session.model unchanged)
    end

    rect rgb(255, 245, 230)
    Note over UI,Prov: 3. DECISION — Sync HTTP + 650ms Polling + Fake JSON Loop
    UI->>FusionAPI: POST /api/fusion/decision/execute (blocking HTTP)
    loop Every 650ms
        UI->>FusionAPI: GET /fusion/supervisor/executions/:id
    end
    FusionAPI->>Sup: executeDecisionSupervisor()
    Sup->>Bridge: createAuthorizedSupervisorInvoker() -> adapter.chat() (NO stream)
    Note right of Bridge: Returns ONLY {content, evidence, usage}; drops subtasks & reviewDecision!
    Sup-->>FusionAPI: Raw worker concat (no synthesis)
    FusionAPI-->>UI: 201 JSON (supervisorActualKey || supervisorPrimaryKey)
    end

    rect rgb(250, 235, 255)
    Note over UI,Prov: 4. FUSION — Sync HTTP + 650ms Polling + Coupled Concurrency
    UI->>FusionAPI: POST /api/fusion/supervisor/execute (blocking HTTP)
    FusionAPI->>Sup: executeFusionOrchestration(maxConcurrency=proposerCount)
    Sup->>Bridge: createAuthorizedSupervisorInvoker() -> adapter.chat() (NO stream)
    Sup->>Sup: Optional judge + synthesizer (silent fallback on synth failure)
    FusionAPI-->>UI: 201 JSON (plus unused legacy fusion.ts still exists!)
    end
```

---

## 4. Shared vs Independent Component Matrix

| Concern | Manual (`direct`) | Auto (`auto`) | Decision (`decision`) | Fusion (`fusion`) | Assessment |
|---|---|---|---|---|---|
| **Entry Route** | `routes/chat.ts` | `routes/chat.ts` | `routes/fusion.ts:943` | `routes/fusion.ts:1122` | **Split** (2 HTTP architectures) |
| **Durable Job Queue / Lease** | Yes (`durableChatGenerationService`) | Yes (`durableChatGenerationService`) | **No** (blocking HTTP request) | **No** (blocking HTTP request) | **Split** |
| **Streaming Transport** | Real token SSE/WS (`chat.stream.v1`) | Real token SSE/WS (`chat.stream.v1`) | **None** (`adapter.chat()` + `650ms` polling) | **None** (`adapter.chat()` + `650ms` polling) | **Split** (fake streaming in `fusionBridge.ts:394,476`) |
| **Capability Evaluator** | `chatRouteAdapter.ts:204` / direct plugin | `decisionRouting.ts:575,656` (`isConfirmedSupported`) | `deploymentRegistry.ts:679` (`matchesCapability`) + `modelRoles.ts:220` | `deploymentRegistry.ts:679` + `modelRoles.ts:220` | **3 competing contracts** |
| **Ollama Discovery** | Direct `ollamaService` (normal timeout) | `listFastOllamaModels()` (**350ms race**) | `listFastOllamaModels()` (**350ms race**) | `listFastOllamaModels()` (**350ms race**) | **Divergent** (local models vanish on cold start) |
| **Health / Cooldown Feedback** | Upstream errors do not reliably update `router.health` | Reads `router.health` (in-memory only) | Reads `router.health` (in-memory only) | Reads `router.health` (in-memory only) | **Split + volatile across restarts** |
| **Structured Plan / Review Parsing** | N/A | Regex `planTask()` only | **Broken in prod** (`fusionBridge.ts:1096` strips structured fields) | **Broken in prod** (`fusionBridge.ts:1096` strips structured fields) | **Critical bug** |
| **Model Key Format** | `providerId` + `actualModelName` | `providerId:modelId` internally, `actualModelName` persisted on message | `providerId:modelId` persisted as `message.model` | `providerId:modelId` persisted as `message.model` | **Inconsistent attribution** |
| **Duplicate Legacy Engine** | None | None | None | `gateway/fusion.ts` (`FUSION_ENABLED`) | **Redundant engine present** |
| **Feedback UI / Storage** | `ChatMessage.tsx` → `evaluationService.ts` | Same (missing routing attribution fields) | Same (missing supervisor/worker attribution) | Same (missing proposer/judge/synth attribution) | **Partially wired; blind to routing** |

---

## 5. Audit of the Eight Reported Failure Modes

Each failure mode is labeled **`CONFIRMED ROOT CAUSE`** (directly proven in source code) or **`HYPOTHESIS (requires live runtime/Windows log verification)`**.

### 5.1 Auto Failing on Prompts Where Manual Succeeds
- **Classification:** **`CONFIRMED ROOT CAUSE`** (3 compounding defects)
- **File paths & lines:**
  1. `backend/src/services/gateway/fusionBridge.ts:505-510` — `listFastOllamaModels()` races `ollamaService.getModels()` against a hardcoded **350ms** timeout that silently resolves to `[]`. Manual chat calls `ollamaService` directly without this cap.
  2. `backend/src/services/gateway/decisionRouting.ts:655-664` + `modelIntelligence.ts:205-213` — Auto requires `isConfirmedSupported(ev)` (`supported === true` AND `status === 'verified' | 'provider_declared'`). Any plugin lacking explicit `modalities` or `model_capabilities[modelId]` is rejected even when Manual calls it successfully.
  3. `backend/src/services/gateway/fusionBridge.ts:1137-1199` — `resolveAutoModelForChatTurn()` runs regex-only `planTask()` and throws `DurableJobExecutionError` (`no-eligible-model` / `unsupported-modality`) when strict metadata is absent.
- **Correction:** Replace 350ms race with cached background discovery + stale-while-revalidate; unify all 3 capability evaluators into one canonical tri-state (`supported` / `unsupported` / `unknown`); allow unknown non-strict capabilities (e.g., `coding`, `reasoning`) with lower ranking weight instead of hard exclusion.

### 5.2 Decision Mode Failing or Producing Broken Behavior
- **Classification:** **`CONFIRMED ROOT CAUSE`** (3 compounding defects)
- **File paths & lines:**
  1. `backend/src/services/gateway/fusionBridge.ts:1096-1108` — `createAuthorizedSupervisorInvoker()` returns **only** `{ content, evidence, usage }`. It never parses JSON from the supervisor's planning or review response, so `subtasks`, `summary`, `reviewDecision`, `reviewIssues`, and `correctionTargetTaskIds` are **always `undefined` in production**. Consequently:
     - `supervisor.ts:1418-1425` wastes an entire LLM call and **always** falls back to `decomposeTaskDeterministically()`.
     - `supervisor.ts:1716` defaults `reviewDecision` to `'accept'`, so **bounded correction cycles never execute in production**.
  2. `backend/src/services/gateway/supervisor.ts:1796-1801` — Decision Mode has **no final synthesis stage**; it always concatenates raw worker drafts (`### ${w.title}\n${w.output}`).
  3. `frontend/src/pages/ChatPage.tsx:1383-1391` + `fusionBridge.ts:133-138` + `supervisor.ts:1039-1040` — Selecting `taskFocus: 'coding'` passes `requiredCapabilities: ['coding']`, which most manifests omit; `buildWorkerPool` then silently falls back to `allWorkers` for non-strict caps, hiding the capability gap.
- **Correction:** Implement schema-validated structured JSON parsing (with repair + deterministic fallback) inside the Decision stage; add explicit single-step fast path and final synthesis stage; surface capability provenance (`provider_declared` vs `unknown`) honestly.

### 5.3 Fusion Mode Failing, Coupling Concurrency to Proposer Count, and Silently Masking Failures
- **Classification:** **`CONFIRMED ROOT CAUSE`** (3 compounding defects)
- **File paths & lines:**
  1. `frontend/src/pages/ChatPage.tsx:1429-1431` + `backend/src/services/gateway/supervisor.ts:1985-1989` — The UI's `proposerCount` is sent as `maxConcurrency`, conflating *how many independent model perspectives run* with *parallelism limit*.
  2. `backend/src/services/gateway/fusionBridge.ts:1096-1108` — Same missing structured JSON parsing causes Fusion's decomposition LLM call (`supervisor.ts:1996-2092`) to always fall back to `decomposeTaskDeterministically()`.
  3. `backend/src/services/gateway/supervisor.ts:2422-2448` — When synthesis fails (`!synthRes.ok && !synthRes.cancelled`), execution falls through to `record.status = 'completed'` and concatenates raw worker outputs without setting `synthesisFailed` or degrading status to `partial_completed`.
  4. Redundant legacy engine `backend/src/services/gateway/fusion.ts` (gated by `FUSION_ENABLED`) remains mounted alongside `defaultSupervisorService`.
- **Correction:** Separate `proposerCount` (default `2`, distinct models when available) from `maxConcurrency`; enforce partial-success + explicit `synthesisFailed` state; deprecate/retire `gateway/fusion.ts` in Stage 2 migration.

### 5.4 Empty Assistant Responses
- **Classification:** **`CONFIRMED ROOT CAUSE`** (2 concrete code paths) + **`HYPOTHESIS`** (live reasoning-only provider payloads)
- **File paths & lines:**
  1. `backend/src/services/gateway/fusionBridge.ts:162-193` — `extractPluginResponseText()` inspects only a narrow set of fields and returns `''` on unexpected shapes or reasoning-only responses.
  2. `backend/src/services/gateway/fusionBridge.ts:1096-1097` & `supervisor.ts:142` (`validateAndSanitizeWorkerOutput`) — Empty `res.content` can pass through `executeDecisionSupervisor`/`executeFusionOrchestration` without throwing a typed `empty_output` retryable provider error. In `routes/fusion.ts:406-409`, `finalizeSessionOrchestrationMessage()` returns `undefined` when `!content`, leaving the UI to display only `stoppingReason` or an empty placeholder.
  3. **`HYPOTHESIS`:** Live Gemini/OpenAI-compatible reasoning models consuming `max_output_tokens` on internal thinking tokens may emit `reasoning` deltas with empty `content`. Unverified without live provider calls.
- **Correction:** Promote empty final text (when no tool calls succeeded) to a typed `empty_output` error inside the unified adapter/failover engine so backups trigger cleanly and users never receive silent blank replies.

### 5.5 Model Identity Mismatch (Selected vs Displayed vs Executed)
- **Classification:** **`CONFIRMED ROOT CAUSE`**
- **File paths & lines:**
  1. `backend/src/services/durableChatGenerationService.ts:1094-1098` — Persists `authoritative.model` in `direct` mode vs `prepared.target.actualModelName` in `auto` mode (dropping the `providerId:` prefix).
  2. `backend/src/routes/fusion.ts:411-415,462` — Persists `providerId:modelId` (`effectiveDeploymentKey`) in `message.model`.
  3. `frontend/src/pages/ChatPage.tsx:1469-1472` — Fallback patch sets `model: record.supervisorActualKey || record.supervisorPrimaryKey || msg.model`, while `session.model` remains unchanged.
  4. `backend/src/services/gateway/fusionBridge.ts` uses `providerId:modelId`, while chat store / visibility helpers use `providerId/modelId` or bare Ollama names.
- **Correction:** Standardize one canonical `DeploymentKey` (`${providerId}:${modelId}`) plus explicit `requestedModel`, `selectedModel`, `actualModel`, and `fallbackOccurred` fields across every message, event, and feedback row.

### 5.6 Stale `running` State / Stuck Spinners
- **Classification:** **`CONFIRMED ROOT CAUSE`** (architecture risk) + **`HYPOTHESIS`** (specific WS disconnect reproduction)
- **File paths & lines:**
  1. `frontend/src/pages/ChatPage.tsx:1370-1381` — Decision & Fusion rely on a `650ms` `setInterval` polling loop rather than durable server-sent terminal events. If the browser tab reloads mid-flight, `activeSupervisorIdRef` is lost and in-memory `supervisorBusy` resets while backend HTTP execution may still be running or orphaned in `executions` map.
  2. `backend/src/services/gateway/supervisor.ts:1081-1085, 1138-1140` — Execution state lives in a process-local `Map` (`this.executions`). If the Node server restarts mid-run, persisted SQL checkpoints remain stuck in `'executing' | 'reviewing' | 'integrating'` because no startup reconciler marks orphaned non-terminal runs as `failed` (`server_restarted`).
  3. **`HYPOTHESIS`:** On Windows/reverse-proxy WS drops during Manual/Auto streaming, `useChat.ts:508-526` updates `generationProgress` without a watchdog verifying terminal completion if `chat.done.v1` is missed.
- **Correction:** Unify all 4 modes onto durable SQL-backed execution jobs + SSE/WS event stream with monotonic sequence numbers, a startup orphan-run reconciler (`running` → `failed/interrupted`), and explicit terminal transition guarantees in `finally`.

### 5.7 Multimodal / Vision Mismatch
- **Classification:** **`CONFIRMED ROOT CAUSE`**
- **File paths & lines:**
  1. Three incompatible vision checks:
     - `chatRouteAdapter.ts:204-231` reads only boolean `plugin.capabilities.vision` (ignoring `plugin.modalities` and `plugin.model_capabilities[modelId]`).
     - `deploymentRegistry.ts:679-732` (`matchesCapability`) checks `c.vision?.supported === true || inputModalities.includes('image')`.
     - `decisionRouting.ts:575,656` requires `isConfirmedSupported` (`status === 'verified' || 'provider_declared'`).
  2. `fusionBridge.ts:525` infers Ollama vision from a hardcoded `OLLAMA_VISION_FAMILIES` set (`:492-503`), and if `listFastOllamaModels()` hits its `350ms` timeout, vision-capable local models disappear completely.
  3. `supervisor.ts:1365-1367` strips images from the supervisor's planning call and delegates them only to worker subtasks tagged with `vision` — sensible for cost/compatibility, *except* `fusionBridge.ts:942` rejects the worker if the deployment lacks `vision` metadata, and `allowExternalMedia === true` consent (`:932`) must remain strictly enforced.
- **Correction:** Single canonical `CapabilityRegistry` reading normalized `ModelCatalogEntry` records (provider API discovery + plugin manifest + optional local cached catalog metadata + observed runtime probes) with explicit `vision: 'supported' | 'unsupported' | 'unknown'`.

### 5.8 Missing / Weak Streaming & Fake Streaming in Multi-Model Modes
- **Classification:** **`CONFIRMED ROOT CAUSE`**
- **File paths & lines:**
  1. `backend/src/services/gateway/fusionBridge.ts:394-400` (`createOllamaFusionAdapter.streamChat`) and `:476-482` (`createPluginBridgeAdapter.streamChat`) call `await this.chat(request)` and yield the entire response in a single synthetic chunk.
  2. `backend/src/services/gateway/supervisor.ts` calls `adapter.chat()` exclusively — neither Decision nor Fusion ever streams synthesis tokens or structured phase deltas in real time.
- **Correction:** Wire `streamChat()` directly to `streamOpenAICompatibleResponse` / `streamGeminiResponse` / Ollama NDJSON stream, emit typed lifecycle events (`execution.phase.v1`, `execution.worker.v1`, `chat.stream.v1`, `chat.done.v1`), and stream the final answer token-by-token in all four modes.

---

## 6. Strengths to Preserve (Do Not Break)

1. **Dual SQLite + PostgreSQL Repository Boundaries** (`backend/src/persistence/`), encrypted message content/feedback snapshots with AES-256-GCM AAD (`evaluationService.ts:131-132`).
2. **SSRF Guard & Safe Fetch Dispatcher** (`gateway/ssrfGuard.ts`, `adapters.ts:349-357`).
3. **External-Media Consent Gate** (`allowExternalMedia === true` enforced fail-closed in `fusionBridge.ts:932-940` for non-local providers).
4. **Per-User Credential Isolation & Secret Redaction** (`evaluationHarness.ts:178-192`, `createAuthorizedSupervisorInvoker`).
5. **Existing Feedback & Arena Foundation** (`evaluationService.ts`, `routes/evaluations.ts`, `ChatMessage.tsx:629-666`) — private sessions excluded from feedback persistence.
6. **Prompt-Injection Boundary** (`<untrusted_worker_evidence>` wrapping in `supervisor.ts:1674, 2333, 2394`).
7. **Libre Workspace Sandbox & Tool Containment** (`workWorkspaceTools.ts`).
8. **Zero Application Telemetry & Apache-2.0 Licensing.**
