# Master Architecture Audit — Libre WebUI v0.47.0 (`C:\sasivan\Miochat`)

**Date:** 2026-12-30  
**Target:** Locally cloned and running Libre WebUI `v0.47.0` (`C:\sasivan\Miochat`)  
**Runtime URLs:** Frontend `http://localhost:9990` · Backend `http://127.0.0.1:3001`  
**Mode:** Independent read-only technical audit, source-code inspection, and live non-destructive runtime verification.  
**Overall Architecture Completion Score:** **69.8% (`33.5 / 48` weighted requirements)**  
*(Calculation: 28 fully implemented × 1.0 + 11 partial × 0.5 + 9 missing/broken/disconnected × 0.0 = 33.5 / 48)*

> **Audit Integrity Notice:** Zero application code, plugin manifests, trust anchors, database schemas, or provider credentials were modified during this audit. No paid LLM calls were executed.

---

## 1. Recovered Intended Architecture (Stages 0–6 & R1–R5)

Originally anchored to `libre-webui/libre-webui` `v0.47.0` (`686b7ee98f1830c1c61d3c714f832732411e38b5`, Apache-2.0):

| Stage | Scope | Original Substages | Historical Claim | Current Audit Reality |
| --- | --- | --- | --- | --- |
| **Stage 0** | Foundation, Research & Repo Init | `S0A`, `S0B`, `S0C` | S0A/S0B PASS, S0C PARTIAL | Foundation & SQLite persistence live; stale AI Studio Stage 0 root scaffold remains (`src/`, `index.html`, `vite.config.ts`, `.env.example`, `metadata.json`). |
| **Stage 1** | Provider Integrations & Gateway | `S1A`–`S1E` | S1A/S1B PARTIAL, S1C–S1E PASS | `GeminiNativeAdapter`, `OpenAICompatibleAdapter`, `ssrfGuard`, `capabilityRegistry`, `benchmark`, `router` implemented. **`S1B` NVIDIA remains blocked** (`plugins/nvidia.json` & trust anchor absent). |
| **Stage 2** | Chat, Uploads & Multimodal | `S2A`–`S2D` | S2A–S2C PASS, S2D PARTIAL | `chatRouteAdapter`, `uploadGuard`, `documentIntelligence`, `mediaIntelligence` implemented. **`processingJobs.ts` is in-memory only** and uses POSIX `which` (breaks Windows binary detection). |
| **Stage 3** | Intelligence, Routing, Evals & Fusion | `S3A`–`S3D` | S3A PASS, S3B–S3D PASS w/ limits | `modelIntelligence`, `decisionRouting`, `evaluationHarness`, `fusion` implemented in backend. **Live `defaultFusionService` is unwired (`resolveAdapter: () => null`, empty registry); S3B routing is disconnected from frontend; S3C harness is simulated-only and `runPromptfooCli` is unwired.** |
| **Stage 4** | Canvas, Artifacts & Sandbox | `S4A`–`S4C` | Accepted / Closed | **Monaco `0.58.0` IS installed at root & type-checks cleanly (`0` errors)**; sandbox CSP, SVG sanitizer & Docker socket isolation across all 11 Compose files verified. No backend artifact persistence exists. |
| **Stage 5** | Agents, Skills, Tools, MCP & Workflows | `S5A`–`S5G` | Complete / Verified | SQLite tables, encryption, owner isolation, MCP Streamable HTTP, Skills v2 framing, tool audit & DAG workflows implemented. Gaps: missing `auto_safe` gate in `executeRegistryTool`, ephemeral `create_artifact`, silent `'session'`→`'once'` approval downgrade, no backend DAG cycle check. |
| **Stage 6** | Workspace UI & Integration | `S6A`–`S6C` | Accepted w/ Limitations | `/agents`, `/workflows`, `/evaluations` (Harness tab), `Settings → Documents` (`LocalProcessingPanel`), Fusion modal mounted. Critical UI bugs found in `LocalProcessingPanel.tsx` (`10000%` progress & wrong media fields) and `FusionPanel.tsx` (stale cancel ID). |

---

## 2. System Architecture Diagram

```mermaid
flowchart TB
  subgraph UI["Frontend (React 19 + Vite :9990)"]
    Chat["ChatPage / ChatInput"]
    FusionUI["FusionPanel (Modal)"]
    AgentsUI["AgentsPage / AgentRunDrawer"]
    WorkflowUI["WorkflowsPanel / WorkflowModal / WorkflowRunDrawer"]
    EvalUI["EvaluationsPage / EvaluationHarnessPanel"]
    DocUI["SettingsDocumentsTab / LocalProcessingPanel"]
    ArtUI["ArtifactSlideOutPanel / ArtifactMonacoEditor / ArtifactSandboxFrame"]
    ModelUI["ModelSelector (no S3B routing)"]
  end

  subgraph API["Backend Express 5 API (:3001)"]
    Auth["auth.ts + sessionCookieService + cors + rateLimit"]
    ChatR["routes/chat.ts + chatRouteAdapter"]
    FusionR["routes/fusion.ts"]
    DecR["routes/decisions.ts"]
    DocR["routes/documents.ts + uploadGuard"]
    EvalR["routes/evaluations.ts"]
    AgentR["routes/agents.ts + skills.ts + tools.ts"]
    WfR["routes/workflows.ts"]
    ArtR["routes/artifacts.ts (/sandbox)"]
    WorkR["routes/work.ts + systemDiagnostics.ts"]
  end

  subgraph Core["Services & Gateway"]
    GW["Gateway Adapters (Gemini / OpenAI-compat / NVIDIA factory)"]
    FusionSvc["defaultFusionService (UNWIRED: resolveAdapter=()=>null)"]
    ProcQ["ProcessingJobRegistry (IN-MEMORY Map + POSIX which)"]
    Stage5["customAgent / agentExecution / skillExtensions / toolRegistry / mcpClient / workflowService"]
    EvalSvc["evaluationService (DB + Arena) & evaluationHarness (Simulated + unwired Promptfoo)"]
  end

  subgraph Store["Persistence"]
    SQLite["SQLite (91 tables, AES-256-GCM)"]
    DiskJSON["DATA_DIR JSON (fusion-runs, evaluation-baselines)"]
  end

  Chat --> ChatR --> GW --> SQLite
  FusionUI --> FusionR --> FusionSvc
  FusionSvc -.-> DiskJSON
  ModelUI -. "MISSING WIRING" .-> DecR
  DocUI --> DocR --> ProcQ
  DocR --> SQLite
  AgentsUI --> AgentR --> Stage5 --> SQLite
  WorkflowUI --> WfR --> Stage5
  EvalUI --> EvalR --> EvalSvc
  EvalSvc --> SQLite
  EvalSvc -.-> DiskJSON
  ArtUI --> ArtR
  WorkR -->|"Fail-closed / socket-proxy only"| SQLite
```

---

## 3. Component Inventory, Integration Map & Architecture Health

### A. Frontend Pages & Key Panels
- `frontend/src/pages/`: `HomePage`, `ChatPage`, `Chat`, `AgentsPage` (hosts `/agents` + `/workflows`), `EvaluationsPage` (hosts real evals + `Harness` tab), `WorkPage`, `SystemPage`, `UserManagementPage`, `PersonasPage`, `PluginUsagePage`, `NotesPage`, `CalendarPage`, `ChannelsPage`, `AutomationsPage`, `GalleryPage`, `StrandsPage`, `LoginPage`, `ArtifactDemoPage`, `NotFoundPage`.
- Navigation mounts verified for `/workflows`: `App.tsx:683,756`, `SidebarNavigation.tsx:66-69`, `AppTabBar.tsx:74`, `CommandPalette.tsx:351-356`.
- `ArtifactMonacoEditor.tsx` **is actively used** (lazily imported in `ArtifactSlideOutPanel.tsx:64-65, 633`; `monaco-editor@0.58.0` hoisted in root `node_modules/`).

### B. Provider & Model Routing Architecture
- **24 bundled plugins** in `plugins/*.json`: `anthropic`, `baseten`, `bedrock`, `codex-oauth`, `comfyui`, `deepseek`, `elevenlabs`, `gemini`, `github`, `groq`, `huggingface`, `kimi-code`, `kyutai-tts-1.6b`, `kyutai-tts`, `llama-cpp`, `longcat-audiodit`, `meta`, `mistral`, `mlx-lm`, `modal`, `openai-tts`, `openai`, `openrouter`, `qwen-tts`.
- **`plugins/nvidia.json`:** **Absent** (and absent from `BUNDLED_PLUGIN_DEFINITION_FINGERPRINTS` in `backend/src/utils/pluginDefinitionTrust.ts`).
- **Live active plugin (this machine):** `gemini` (encrypted credential stored in `plugin_credentials`).
- **Adapters (`backend/src/services/gateway/adapters.ts`):** `GeminiNativeAdapter` (`:169-435`), `OpenAICompatibleAdapter` (`:437-767`), `createNvidiaAdapter` (`:769-795`, unit-ready but blocked at runtime by missing manifest/trust anchor).
- **Routing exclusions (`chatRouteAdapter.ts:90-149`):** `codex-oauth`, `anthropic`, `chatgpt.com`, `api.anthropic.com` bypass the gateway and fall through to upstream handlers.
- **Credential security (`pluginCredentialsService.ts`):** AES-256-GCM encrypted per-user keys bound to `routing_auth_fingerprint`; env fallback disabled when user override is active.
- **S3B Routing (`decisionRouting.ts`, `routes/decisions.ts`):** Backend supports `manual` / `recommended` / `automatic`, cooldowns, non-retryable categories, and live `/api/decisions/capabilities` (`200`). **Disconnected on frontend:** `decisionsApi.ts` and `ModelSelector.tsx` do not call `/capabilities`, `/route`, or `/route/fallback`.

### C. Parallel Multi-Model Execution & Fusion Architecture
- **Engine (`backend/src/services/gateway/fusion.ts`):** Genuine concurrent execution via `runBoundedConcurrency()` using `await Promise.all(workers)` (`:520-540`, default concurrency 3, max 5). Independent isolated drafts (`:893-911`), per-model `AbortController` timeouts (`:764-772`), real synthesis model call gated on `>= 2` succeeded proposers (`:926-951`), untrusted XML escaping (`:374-414`), single-use 24-byte SHA-256 confirmation token with `timingSafeEqual` (`:825-877`), anti-recursion headers (`routes/fusion.ts:86-90,130-134`), atomic JSON history store (`LocalFusionStore`, `:424-514`).
- **Critical Live Blocker (`fusion.ts:1041-1044`):**
  ```ts
  export const defaultFusionService = new FusionOrchestrationService({
    intelligence: new ModelCapabilityIntelligenceService(),
    resolveAdapter: () => null,
  });
  ```
  Verified live: `GET /api/fusion/availability` returns `enabled: true, models: []` even with `gemini` active.
- **Comparison (`fusion.ts:187-368`):** Keyword overlap + hardcoded polarity regex pairs + leading number regex. Not LLM/semantic evaluation.
- **Cost/quota (`fusion.ts:55-56,725-736`):** Static `quotaStatus: 'unknown'`, `estimatedCostUsd: null`.
- **UI Bug (`FusionPanel.tsx:536-547`):** Cancel button sends stale `activeExecution.executionId` from previous run.

### D. Data, Persistence & In-Memory State Map
- **Authoritative SQLite DB:** `backend/data/data.sqlite` — **91 tables**, `32` schema migrations recorded in `_libre_schema_migrations`.
- **Local JSON file stores (outside DB transactions):**
  - `<DATA_DIR>/fusion-runs/<ownerHash>/<id>.json` (`LocalFusionStore`, mode `0o600`)
  - `<DATA_DIR>/evaluation-baselines/<ownerHash>/...` (`LocalBenchmarkStore`, mode `0o600`)
- **In-memory-only runtime Maps (lost on restart / not multi-replica safe):**
  - `ProcessingJobRegistry`: `jobs`, `controllers`, `idempotencyIndex`, `completions` (`processingJobs.ts:198-201`)
  - `FusionOrchestrationService`: `estimates`, `activeControllers` (`fusion.ts:554-555`)
  - `ExplainableRouter`: `health` cooldowns (`router.ts:77`)
  - `CapabilityRegistry`: `entries` (`capabilityRegistry.ts:133`)
  - `ModelCapabilityIntelligenceService`: `records` (`modelIntelligence.ts:348`)
  - `GatewayChatBridge`: `inFlight`, `sessionLocks` (`chatBridge.ts:116-117`)
  - `ArtifactSlideOutPanel`: `drafts` React `useState` (`ArtifactSlideOutPanel.tsx:167`)
  - `workflowService`: `activeWorkflowControllers` (`workflowService.ts:154-157`) — acceptable for process-local `AbortController`s.

### E. Security Boundaries
- **Auth & Sessions:** `__Host-libre_session` (HTTPS), `HttpOnly`, `SameSite=Strict`, CSRF origin check before DB lookup (`auth.ts:220-226`), fresh DB user/role fetch per request (`auth.ts:169-189`), fail-closed `503 AUTH_UNAVAILABLE`.
- **Rate Limiting:** Login enforces **5/15min per IP** (`security.login`) + **20/15min per account** (`security.login.account`) via coordinator; fails closed in team mode (`routes/auth.ts:135-164`).
- **CORS & CSP:** Credentialed CORS stripped for wildcard/LAN origins (`cors.ts:132-135`); production CSP uses SHA-256 inline script hashes + `frameguard: deny` (`index.ts:273-294, 365-373`).
- **Artifact Sandbox (`routes/artifacts.ts:189-205`):** Live-verified `default-src 'none'`, `object-src 'none'`, `manifest-src 'none'`, `form-action 'none'`, `base-uri 'none'`, no `allow-popups`, `no-referrer`, `nosniff`, SVG sandbox `""`.
- **Work & Docker Socket Isolation:** All 11 `docker-compose*.yml` files keep `/var/run/docker.sock` out of `libre-webui` and `durable-worker`; only `socket-proxy` (`tecnativa/docker-socket-proxy:v0.4.2`, `internal: true`, `no-new-privileges`) mounts `:ro` in `docker-compose.socket-proxy.yml` and `docker-compose.team.work.yml`. `workIsolationGuard.ts` is fail-closed.
- **SSRF Guard (`ssrfGuard.ts`):** Blocks metadata IPs, private/loopback/CGNAT/link-local ranges, IPv4-mapped IPv6, credentials in URLs, and privileged headers. Note: URL-string/literal-IP check only (no DNS-rebinding check at connect time).
- **Encryption:** `encryptBuffer`/`decryptBuffer` (`LWB1` envelope) and `decryptAuthenticated` fail closed. Legacy `encryptionService.decrypt()` (`:323-342`) still retains a plaintext fallback.

### F. Dependency & Hygiene Findings
- **Type-checks:** `backend tsc --noEmit` → `0`; `frontend tsc --noEmit && tsconfig.node.json` → `0`.
- **Stale Vite config (`frontend/vite.config.ts:274, 294`):** References `'axios'` which is absent from `frontend/package.json` and `frontend/src/`.
- **Stale AI Studio Stage 0 leftovers at root:** `.env.example`, `metadata.json`, `index.html`, `vite.config.ts`, `src/`, and duplicate nested `workspace/libreai-workspace/`.
- **Native Windows install quirk:** `better-sqlite3@13.2.0` bundles prebuilt N-API binaries; `npm ci` requires `--ignore-scripts` on Windows machines without Visual Studio C++ Build Tools (verified `SQLite 3.54.1` on Node `v26.15.0`).

---

## 4. Complete Implementation Coverage Matrix (48 Requirements)

**Status Breakdown:** **FULL (`1.0`):** `28` · **PARTIAL (`0.5`):** `11` · **GAP (`0.0`):** `9`  
**Weighted Score:** `(28 × 1.0 + 11 × 0.5 + 9 × 0.0) / 48 = 33.5 / 48 = 69.8%`

| # | Stage / ID | Requirement | Frontend | Backend / API | Persistence | Security | Runtime / Code Evidence | Status | Weight |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | S6 | Main nav, sidebar, tab bar, command palette (`/workflows`) | `SidebarNavigation`, `AppTabBar`, `CommandPalette`, `App.tsx:683,756` | N/A (SPA) | N/A | Route auth | All SPA routes `200` live | **FULL** | 1.0 |
| 2 | S6 | Core pages (Chat, Agents, Workflows, Evals, Work, System) | `frontend/src/pages/*` | Mounted routers | SQLite | Auth gate | Live `200` on all 7 checked SPA routes | **FULL** | 1.0 |
| 3 | S0/S6 | Settings & admin (users, providers, documents, diagnostics) | `SettingsDocumentsTab`, `SystemPage`, `UserManagementPage` | `routes/users`, `plugins`, `systemDiagnostics` | SQLite | `requireAdmin` | Live `/api/system` `200` (admin) / `401` (unauth) | **FULL** | 1.0 |
| 4 | S6 | Loading, error, empty & auth states | `LoginPage`, panels | JSON error codes | N/A | Generic errors | Login UI masks HTTP `429` as `"Login failed. Please check your credentials."` | **PARTIAL** | 0.5 |
| 5 | S6C-5 | Keyboard nav, Escape dialogs & accessibility basics | Dialogs, ARIA roles, mobile wrap | N/A | N/A | N/A | Verified in code & S6C E2E (`375×812`) | **FULL** | 1.0 |
| 6 | S1 | Provider plugin registry (24 bundled manifests) | `ModelSelector`, plugin UI | `routes/plugins.ts`, `pluginService` | SQLite | Trust anchor check | Live `GET /api/plugins` `200`, `count: 24` | **FULL** | 1.0 |
| 7 | S1A/S1C | Gemini & OpenAI-compatible adapters | Model selector & chat | `adapters.ts:169-767` | SQLite creds | SSRF + redaction | Live `gemini` active (`hasGemini: true`); no paid call run | **FULL** | 1.0 |
| 8 | S1B | NVIDIA NIM provider plugin | N/A | `createNvidiaAdapter` (`adapters.ts:769-795`) | Missing manifest | Trust anchor absent | `plugins/nvidia.json` absent; `hasNvidia: false` live | **GAP** | 0.0 |
| 9 | S1 | Encrypted API keys & credential binding | Provider settings UI | `pluginCredentialsService.ts` | SQLite `plugin_credentials` | AES-256-GCM + fingerprint | 1 encrypted cred active in live SQLite | **FULL** | 1.0 |
| 10 | S2A | Chat gateway bridge, turn lock, streaming & cancel | `ChatPage`, `ChatInput` | `chatRouteAdapter.ts`, `chat.ts:705,1024,1450,1674` | SQLite | Turn lock + auth | Source-verified; live LLM call not authorized | **FULL** | 1.0 |
| 11 | S3A | Model capability intelligence & provenance | N/A (API ready) | `modelIntelligence.ts`, `routes/decisions.ts:217` | In-memory map | Auth gate | Live `GET /api/decisions/capabilities` `200` | **FULL** | 1.0 |
| 12 | S3B | Decision routing (`manual`/`recommended`/`automatic`) in UI | `decisionsApi.ts` missing routes; `ModelSelector` unwired | `decisionRouting.ts`, `routes/decisions.ts:244,311` | In-memory cooldowns | Non-retryable blocks | **Disconnected:** backend exists, UI never calls it | **GAP** | 0.0 |
| 13 | S3D | Fusion concurrent engine (`Promise.all`, isolated drafts, timeouts) | `FusionPanel.tsx` | `fusion.ts:520-540,764-772,893-911` | Disk JSON | Per-call abort | Genuine parallel execution in engine class | **FULL** | 1.0 |
| 14 | S3D | Live Fusion adapter & model registry wiring | `FusionPanel.tsx` | `fusion.ts:1041-1044` | Empty registry | Fail-closed | Live `GET /api/fusion/availability` → `models: []` | **GAP** | 0.0 |
| 15 | S3D | Fusion cancellation (end-to-end) | `FusionPanel.tsx:536-547` | `routes/fusion.ts:193-203`, `fusion.ts:884` | In-memory map | Owner check | **UI Bug:** sends stale `activeExecution.executionId` | **GAP** | 0.0 |
| 16 | S3D | Fusion draft comparison & contradiction detection | `FusionPanel.tsx:565-591` | `fusion.ts:187-368` | Disk JSON | Escaped `<pre>` | Keyword/regex polarity heuristics only (no LLM judge) | **PARTIAL** | 0.5 |
| 17 | S3D | Fusion synthesis call & cost/quota estimation | `FusionPanel.tsx:593-603` | `fusion.ts:55-56,725-736,931-951` | Disk JSON | Untrusted XML escape | Real synthesis call (if wired); quota always `'unknown'`/`null` | **PARTIAL** | 0.5 |
| 18 | S3D | Fusion opt-in, single-use token, anti-recursion & history | `FusionPanel` in `ChatInput` & `ChatPage` | `fusion.ts:424-514,568-583,825-877` | Disk JSON `0o600` | `timingSafeEqual` | Live `enabled: true`, `requiresExplicitOptIn: true` | **FULL** | 1.0 |
| 19 | S2A | Chat persistence, durable queue, streaming & cancel | `ChatPage`, `chatStore` | `routes/chat.ts:232-575,829-1046,1363+` | SQLite | Owner + team guard | Live SQLite has `sessions: 1, session_messages: 2` | **FULL** | 1.0 |
| 20 | S2B | Upload security guard (magic bytes, SVG/exe block) | Upload UI | `uploadGuard.ts:187-385`, `routes/documents.ts` | Durable blobs | `UNTRUSTED_CONTENT_CSP` | Source-verified | **FULL** | 1.0 |
| 21 | S2C | Document extraction (PDF/DOCX/PPTX/XLSX/text + chunks) | `SettingsDocumentsTab` | `documentIntelligence.ts` | SQLite + blobs | Size/zip limits | Source-verified | **FULL** | 1.0 |
| 22 | S2C/S2D | Optional OCR, ASR & media binaries | `LocalProcessingPanel` | `documentIntelligence`, `mediaIntelligence`, `processingJobs.ts:115-124` | N/A | `-dSAFER`, `-protocol_whitelist` | Live caps falsely report `ffmpeg:false, ffprobe:false` (Windows `which` bug) | **PARTIAL** | 0.5 |
| 23 | S2C/S2D | Local processing queue durability & retries | `LocalProcessingPanel` | `processingJobs.ts:183-397` | **In-memory Map only** | Owner check | Max 500 FIFO, no SQLite, no TTL, `execBinary` sets `retryable=false` | **GAP** | 0.0 |
| 24 | S6A | `LocalProcessingPanel` UI integration & contracts | `LocalProcessingPanel.tsx:525,661,665,674` | `/api/documents/processing/*` | N/A | Auth gate | **Bugs:** `10000%` progress & wrong `media.*` field paths | **GAP** | 0.0 |
| 25 | S5A | Custom Agent CRUD, encrypted storage & bounds | `AgentsPage`, `AgentModal` | `routes/agents.ts`, `customAgentService.ts` | SQLite `custom_agents` | AES-256-GCM + owner | Live `GET /api/agents` `200` (`count: 0`) | **FULL** | 1.0 |
| 26 | S5D | Agent loop, SSE streaming, permissions & approvals | `AgentRunDrawer`, `ChatAgentLauncher` | `agentExecutionService.ts:403-950` | SQLite `agent_runs` | `restricted`/`ask`/`auto_safe` | Source-verified (honest error when no model configured) | **FULL** | 1.0 |
| 27 | S5B | Skills v2 validation, binding & injection framing | `AgentsPage` / Skills tab | `skillExtensions.ts`, `routes/skills.ts` | SQLite `skills*` | `<<<UNTRUSTED_SKILL_DATA>>>` | Source-verified | **FULL** | 1.0 |
| 28 | S5C | Unified Tool Registry & permission enforcement | Tool browser/runner | `toolRegistryService.ts:318-1007` | SQLite (audit only) | Missing `auto_safe` gate | Live `14` tools; `create_artifact` ephemeral; `toolsApi` type drift | **PARTIAL** | 0.5 |
| 29 | S5C | Tool execution audit (durable & redacted) | Audit viewer | `toolRegistryService.ts:440-496,1082-1150` | SQLite `tool_execution_audits` | Redacted args | Source-verified | **FULL** | 1.0 |
| 30 | S5E | MCP Streamable HTTP, pinning, health, resources & creds | MCP console | `mcpClientService.ts`, `toolServerService.ts` | SQLite `tool_servers*` | AAD cred enc + SSRF | Source-verified (stdio intentionally unsupported) | **FULL** | 1.0 |
| 31 | S5F/S6C | DAG Workflow Builder UI & zero-`eval` templating | `WorkflowModal`, `WorkflowsPanel` | `workflowService.ts:575-653` | SQLite | Safe dot-path + switch | Source-verified; live `GET /api/workflows` `200` | **FULL** | 1.0 |
| 32 | S5F | Workflow SQLite persistence, encryption & owner 404 | `WorkflowsPanel` | `stage5Store.ts:114-152`, `routes/workflows.ts` | SQLite `workflows*` | AES-256-GCM + `404` | Source-verified | **FULL** | 1.0 |
| 33 | S5F/S6C | Workflow DAG validation & frontend/backend parity | `s6cWorkflowHelpers.ts:76-82,125-156` | `workflowService.ts:245-406` | N/A | Runtime cap `48` | No backend cycle check; timeout clamp & template ref drift | **PARTIAL** | 0.5 |
| 34 | S5F | Workflow agent/tool execution, retries, timeouts & traces | `WorkflowRunDrawer.tsx:480-550` | `workflowService.ts:855-985` | SQLite `step_results_json` | Escaped `<pre>` | `agent` step lacks per-step `timeoutMs` & hardcodes `attempts` | **PARTIAL** | 0.5 |
| 35 | S5F | Workflow approvals (`once`/`session`/`always`) & cancel | `WorkflowRunDrawer.tsx:396-404` | `workflowService.ts:997-1004`, `toolApprovalService.ts:130-134` | SQLite | AbortController | `'session'` silently degrades to `'once'` (`sessionId: null`); no manual pause | **PARTIAL** | 0.5 |
| 36 | S4A | Lazy Monaco `0.58.0` Editor w/ Draft/Apply/Revert | `ArtifactMonacoEditor`, `ArtifactSlideOutPanel:64,633` | N/A | N/A | JSON check | Root hoisted `monaco-editor@0.58.0`; frontend `tsc` exit `0` | **FULL** | 1.0 |
| 37 | S4 | Backend artifact persistence | `ArtifactSlideOutPanel.tsx:167` (`useState`) | Only `GET /api/artifacts/sandbox` | **None** | N/A | Drafts lost on refresh; `create_artifact` does not persist | **GAP** | 0.0 |
| 38 | S4B/S4C | Iframe sandbox, CSP, SVG sanitizer & `postMessage` | `ArtifactSandboxFrame`, `artifactHtml.ts` | `routes/artifacts.ts:189-205` | N/A | No `allow-popups`, `nosniff`, `default-src 'none'` | Live headers verified on `:9990/api/artifacts/sandbox` | **FULL** | 1.0 |
| 39 | S4B | Work runtime & Docker socket isolation (11 Compose files) | `WorkPage` | `workIsolationGuard.ts`, `dockerEndpoint.ts`, `workTerminalService.ts` | SQLite | Fail-closed, no direct `docker.sock` | Live `/api/system` & `/api/work/agents/access` fail-closed | **FULL** | 1.0 |
| 40 | S3/UP | Real eval platform (feedback, blind Elo arena, durable runs) | `EvaluationsPage` | `evaluationService.ts`, `routes/evaluations.ts:89-420` | SQLite + durable jobs | AAD enc + `requireAdmin` | Source-verified (live LLM needed for arena runs) | **FULL** | 1.0 |
| 41 | S3C | Offline Evaluation Harness (`/evaluations/harness/*`) | `EvaluationHarnessPanel.tsx:249-270` | `evaluationHarness.ts`, `benchmark.ts`, `routes/evaluations.ts:448-484` | Disk JSON `0o600` | Auth gate | Simulated-only (`live_provider` returns `400`); `schemaValid`/`avgTtftMs` shortcuts | **PARTIAL** | 0.5 |
| 42 | S3C | Promptfoo CLI execution (`runPromptfooCli`) | Status badge only | `evaluationHarness.ts:238,298` | Disk JSON | Path check | Exported but **never called by any route**; POSIX `which` bug | **GAP** | 0.0 |
| 43 | S3D/S3C | Fusion evaluation suite | None | None | None | N/A | Not implemented anywhere | **GAP** | 0.0 |
| 44 | S0/I | Auth, `__Host-` cookie, CSRF origin & coordinated rate limits | `LoginPage` | `auth.ts`, `sessionCookieService.ts`, `routes/auth.ts:130-164` | SQLite + coordinator | `5/15m` IP + `20/15m` acct, fail-closed | Live `429` confirmed during user login testing | **FULL** | 1.0 |
| 45 | S0/I | CORS separation, SHA-256 CSP & HSTS | SPA | `cors.ts:132-174`, `index.ts:242-422` | N/A | Strict prod/dev split | Source-verified | **FULL** | 1.0 |
| 46 | S1C/I | SSRF guard & encrypted secrets | N/A | `ssrfGuard.ts`, `encryptionService.ts:323-342` | SQLite | Private/metadata blocked | No DNS-rebinding check; legacy `decrypt()` plaintext fallback | **PARTIAL** | 0.5 |
| 47 | S0/I | Audit logs, diagnostics & recovery/backup drills | `SystemPage` | `routes/audit.ts`, `recovery.ts`, `recoveryDrillService.ts` | SQLite (`11` live events) | `requireAdmin` + redaction | Solo SQLite drills implemented; team PG uses external CLI | **FULL** | 1.0 |
| 48 | Phase 5 | Repo hygiene, Vite config & dead-code cleanliness | `frontend/vite.config.ts:274,294` | Root AI Studio leftovers & `workspace/` | N/A | N/A | Stale `'axios'` in `vite.config.ts`; stale root `.env.example`/`src/`/`index.html` | **PARTIAL** | 0.5 |

---

## 5. Runtime Verification Evidence

**Environment:** Windows host, Node.js `v26.15.0`, npm `11.21.3`, `http://localhost:9990` (Vite) → `http://127.0.0.1:3001` (Express 5), SQLite (`91` tables, `32` migrations).

### A. Local Binary & Runtime Availability

| Component | Host Status | Backend API Reported | Notes |
| --- | --- | --- | --- |
| Node.js `>=22.22` | **Available** (`v26.15.0`) | Running | Installed with `npm ci --ignore-scripts` (`better-sqlite3@13.2.0` prebuilt N-API binary, SQLite `3.54.1`). |
| `ffmpeg` / `ffprobe` | **Installed on PATH** (`ffmpeg-9.1-full_build`) | **`false` / `false` (BUG)** | `processingJobs.ts:115-124` calls POSIX `which`, which fails on native Windows. |
| `ollama` | **Absent** | `status: "disabled"` | Disabled by admin settings (`ollamaEnabled: false`). |
| `docker` / Docker Desktop | **Installed, daemon stopped** | `available: false`, `socketMounted: false` | Fail-closed; direct host `docker.sock` disallowed. |
| `tesseract`, `magick`, `gswin64c`, `whisper`, `promptfoo`, `redis-server` | **Absent** | `false` / solo mode | Optional. |
| Active provider plugin | `gemini` (key stored in SQLite) | `active: ['gemini']` | **No live inference call executed** (paid API authorization required). |

### B. Live HTTP Verification (All REAL, Non-Destructive)

| Test Case | Request | HTTP Status | Observed Result |
| --- | --- | --- | --- |
| Liveness & readiness | `GET :3001/health`, `/health/live`, `/health/ready`, `:9990/api/health` | `200` | `status: "alive"` / `"ready"` (all 7 readiness checks pass) |
| Auth system info | `GET /api/auth/system-info` | `200` | `requiresAuth: true, hasUsers: true, userCount: 1, signupEnabled: false, strandsAccess: "disabled", ollamaEnabled: false` |
| OAuth statuses | `GET /api/auth/oauth/{github,oidc,huggingface}/status` | `200` | All `{"configured":false}` |
| Auth lockdown | `GET /api/{agents,workflows,fusion/availability,tools/registry,evaluations/harness/fixtures,documents/processing/capabilities,system}` | `401` | All `AUTH_REQUIRED` |
| Unknown API route | `GET /api/does-not-exist` | `404` | `{"success":false,"error":"Route not found"}` |
| SPA routes | `GET /{,chat,agents,workflows,evaluations,work,system}` | `200` | `4517 bytes` `text/html` |
| Artifact sandbox CSP | `GET /api/artifacts/sandbox` | `200` | `default-src 'none'`, `object-src 'none'`, `manifest-src 'none'`, `form-action 'none'`, `base-uri 'none'`, `frame-ancestors ... http://localhost:9990 http://127.0.0.1:9990 file:`, `sandbox allow-scripts allow-forms allow-modals allow-pointer-lock allow-downloads`, `nosniff`, `no-referrer` |
| Login (bearer flow) | `POST /api/auth/login` (`sasivan`) | `200` | `success: true`, `hasToken: true`, `cookieCount: 0` |
| **Fusion availability** | `GET /api/fusion/availability` | `200` | `enabled: true, requiresExplicitOptIn: true, automaticRoutingEnabled: false, quotaStatus: "unknown",` **`models: []`** |
| **Processing capabilities** | `GET /api/documents/processing/capabilities` | `200` | **`ffmpeg: false, ffprobe: false`** (false negative due to Windows `which` bug) |
| Plugins list | `GET /api/plugins` | `200` | `count: 24`, `active: ['gemini']`, `hasGemini: true`, `hasNvidia: false` |
| Tool registry | `GET /api/tools/registry` | `200` | `count: 14` |
| Eval harness CLI | `GET /api/evaluations/harness/cli` | `200` | `available: false, pinnedVersion: "0.128.0", license: "MIT"` |
| Decisions capabilities | `GET /api/decisions/capabilities` | `200` | Populated records (e.g. `anthropic:claude-fable-5`, `status: "provider_declared"`, `confidence: 0.8`) |
| Agents / Workflows | `GET /api/agents`, `GET /api/workflows` | `200` | Both `count: 0` |
| Work agent access | `GET /api/work/agents/access` | `200` | `mode: "disabled", lockedByEnv: false` |
| System Docker diagnostics | `GET /api/system` | `200` | `available: false, socketMounted: false` |
| Ollama health | `GET /api/ollama/health` | `200` | `status: "disabled"` |
| Logout | `POST /api/auth/logout` | `200` | Session terminated |
| Type-checks | `npm run type-check --workspace={backend,frontend}` | `exit 0` | Both passed (`monaco-editor@0.58.0` resolves from root `node_modules/`) |

### C. Not Exercised / Blocked Live Tests
- Live LLM chat streaming & cancellation (no Ollama; paid Gemini calls not authorized).
- Live parallel multi-model Fusion execution (blocked by unwired `defaultFusionService` + single active provider).
- Live MCP external server calls (none configured).
- Live Docker Work sandbox terminal (Docker daemon stopped; direct `docker.sock` disallowed).
- Playwright screenshots (not re-run during this read-only audit; earlier S6C E2E tests were API-mocked).

---

## 6. Architecture Gap Report & Prioritized Remediation Plan

**Summary:** `P0: 0` · `P1: 5` · `P2: 8` · `P3: 7`

### P1 — Core Architectural & Security Gaps

| ID | Issue & Root Cause | Exact File Paths & Lines | User Impact | Required Correction | Focused Verification |
| --- | --- | --- | --- | --- | --- |
| **GAP-01** (`S3D`) | **`defaultFusionService` is completely unwired.** Empty `ModelCapabilityIntelligenceService` and `resolveAdapter: () => null`. | `backend/src/services/gateway/fusion.ts:1041-1044` | Live `/api/fusion/availability` returns `models: []` even with `FUSION_ENABLED=true` and `gemini` active. | Wire `defaultFusionService` to live plugin capability records and `resolveGatewayAdapterForPlugin()` / user credentials. | Live `GET /api/fusion/availability` returns real models; mocked dual-adapter concurrency test. |
| **GAP-02** (`S3D`) | **Fusion UI cancel sends stale `executionId`.** Uses `activeExecution.executionId` (previous run). | `frontend/src/components/chat/FusionPanel.tsx:536-547` | Clicking Cancel during an in-flight Fusion run does not abort the active run. | Abort client `fetch` via `AbortController` and/or pass a pre-issued `executionId` for `/executions/:id/cancel`. | Unit + E2E in-flight cancel test. |
| **GAP-03** (`S5C`) | **Missing `auto_safe` + `external_side_effect` approval gate in `executeRegistryTool`.** | `backend/src/services/toolRegistryService.ts:853-916` | Direct `POST /api/tools/registry/execute` with `permissionMode: 'auto_safe'` runs side-effecting tools without approval. | Mirror `agentExecutionService.ts:445` tier gate inside `executeRegistryTool` when `bypassTierGate` is false. | Regression test asserting approval required. |
| **GAP-04** (`S6A`) | **`LocalProcessingPanel` progress & media contract bugs.** Multiplies `0–100` by `100` (`10000%`); wrong `media.*` field paths. | `frontend/src/components/documents/LocalProcessingPanel.tsx:525, 661, 665, 674` | Shows `10000%` on completion and broken/blank media metadata & transcripts. | Render `Math.round(job.progress ?? 0)%` (clamped `0..100`) and read `media.metadata.*` / `media.transcript.*`. | Unit test with real backend payload shape. |
| **GAP-05** (`S5F`) | **Workflow `'session'` approval scope silently degrades to `'once'`.** Passes `sessionId: null`. | `backend/src/services/workflowService.ts:997-1004`, `backend/src/services/toolApprovalService.ts:130-134` | Choosing "Approve for session" re-prompts unexpectedly. | Bind workflow runs to a real session/run scope ID or hide `'session'` option in `WorkflowRunDrawer.tsx:396-404`. | HTTP approval scope test. |

### P2 — Incomplete Integrations, Portability & Durability

| ID | Issue & Root Cause | Exact File Paths & Lines | Required Correction |
| --- | --- | --- | --- |
| **GAP-06** (`S2C/S2D/S3C`) | POSIX-only `which` breaks binary detection on Windows (`ffmpeg`/`ffprobe` falsely `false`). | `backend/src/services/gateway/processingJobs.ts:115-124`, `backend/src/services/gateway/evaluationHarness.ts:238` | Use `where` on `win32` or pure-JS `PATH` + `PATHEXT` scan. |
| **GAP-07** (`S3B`) | Frontend `decisionsApi.ts` / `ModelSelector.tsx` never call `/api/decisions/{capabilities,route,route/fallback}`. | `frontend/src/utils/api/decisionsApi.ts`, `frontend/src/components/ModelSelector.tsx` | Add typed wrappers and expose routing mode/provenance in UI. |
| **GAP-08** (`S2C/S2D`) | `ProcessingJobRegistry` uses in-memory `Map`s (max 500 FIFO, no SQLite, no TTL, `retryable: false`). | `backend/src/services/gateway/processingJobs.ts:94-100, 183-397` | Persist to SQLite/durable job runtime or explicitly mark ephemeral solo-only. |
| **GAP-09** (`S4/S5C`) | No backend artifact persistence (`create_artifact` ephemeral; `ArtifactSlideOutPanel` drafts React `useState` only). | `backend/src/services/toolRegistryService.ts:651-686`, `frontend/src/components/ArtifactSlideOutPanel.tsx:167`, `backend/src/routes/artifacts.ts` | Add owner-scoped `artifacts` table + CRUD routes and wire UI/tool. |
| **GAP-10** (`S3C`) | `runPromptfooCli` unwired; `POST /harness/run` rejects `live_provider` (`400`); `LocalBenchmarkStore` uses JSON files. | `backend/src/services/gateway/evaluationHarness.ts:298, 861-1065`, `backend/src/routes/evaluations.ts:426, 448-484` | Expose opt-in Promptfoo route when CLI detected; optionally store baselines in DB. |
| **GAP-11** (`S5F`) | No backend DAG cycle check; `agent` steps lack per-step `timeoutMs` & hardcode `attempts`; UI timeout/template drift. | `backend/src/services/workflowService.ts:245-406, 855-967`, `frontend/src/utils/s6cWorkflowHelpers.ts:76-82`, `frontend/src/components/workflows/WorkflowModal.tsx:368, 592` | Add backend `detectWorkflowCycle()`, wire agent `timeoutMs` + real `attempts`, align UI bounds/templates. |
| **GAP-12** (`S1B`) | `plugins/nvidia.json` & trust anchor absent; `createNvidiaAdapter()` blocked at runtime. | `plugins/`, `backend/src/utils/pluginDefinitionTrust.ts` | Decide explicitly whether to restore reviewed `nvidia.json` + trust anchor. |
| **GAP-13** (`S5C/S6B`) | `toolsApi.ts` `ToolRegistryExecuteResult` drifts from backend `RegistryExecuteResult`. | `frontend/src/utils/api/toolsApi.ts:139-148`, `backend/src/services/toolRegistryService.ts:116-127` | Align TypeScript contract fields. |

### P3 — Hygiene, Heuristics & Hardening Polish

| ID | Issue & Root Cause | Exact File Paths & Lines | Required Correction |
| --- | --- | --- | --- |
| **GAP-14** | Stale `'axios'` in Vite config (zero imports, not in `package.json`). | `frontend/vite.config.ts:274, 294` | Remove `'axios'` from `codeSplitting` and `optimizeDeps.include`. |
| **GAP-15** | Stale AI Studio Stage 0 leftovers & duplicate `workspace/libreai-workspace/`. | Root `.env.example`, `metadata.json`, `index.html`, `vite.config.ts`, `src/`, `workspace/` | Archive or remove once confirmed unreferenced. |
| **GAP-16** | Login UI masks HTTP `429` as `"Login failed. Please check your credentials."`. | `frontend/src/pages/LoginPage.tsx` | Surface backend `429` rate-limit message distinctly. |
| **GAP-17** | Fusion comparison is keyword/regex heuristics only; cost/quota always `'unknown'`/`null`; no Fusion eval suite. | `backend/src/services/gateway/fusion.ts:55-56, 187-368, 725-736` | Add optional LLM judge step (opt-in) and tariff-based cost estimates. |
| **GAP-18** | Legacy `encryptionService.decrypt()` retains plaintext fallback. | `backend/src/services/encryptionService.ts:323-342` | Migrate callers to `decryptAuthenticated()` and remove fallback. |
| **GAP-19** | `ssrfGuard.ts` validates literal IPs/URL strings without DNS-rebinding check at connect time. | `backend/src/services/gateway/ssrfGuard.ts` | Add pinned-lookup DNS validation matching `mcpClientService`. |
| **GAP-20** | `benchmark.ts` `schemaValid` only checks `JSON.parse`; `avgTtftMs` mirrors latency; `chat.ts:1397` sets `Access-Control-Allow-Origin: '*'` on `/generate/stream`. | `backend/src/services/gateway/benchmark.ts:249-256, 313`, `backend/src/routes/chat.ts:1397` | Add property check, real streaming TTFT timer, and align `/generate/stream` CORS. |

### Recommended Implementation Batches
1. **Batch A — Live Bug Fixes & Security Gate (highest ROI, low risk):** `GAP-03`, `GAP-04`, `GAP-06`, `GAP-13`, `GAP-14`, `GAP-16`
2. **Batch B — Live Parallel Multi-Model Fusion:** `GAP-01`, `GAP-02`
3. **Batch C — Workflow Parity & Approval Honesty:** `GAP-05`, `GAP-11`
4. **Batch D — Persistence & Integrations:** `GAP-07`, `GAP-08`, `GAP-09`, `GAP-10`, `GAP-12` (optional)
5. **Batch E — Hardening, Heuristics & Hygiene:** `GAP-15`, `GAP-17`, `GAP-18`, `GAP-19`, `GAP-20`

**No remediation edits have been made. Awaiting user approval to begin Batch A (or a specific batch).**
