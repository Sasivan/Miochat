# Stage 6 Implementation Plan — Workspace UI, Product Integration & Usability

**Project:** Self-Hosted AI Workspace based on Libre WebUI `v0.47.0` (`686b7ee98f1830c1c61d3c714f832732411e38b5`)
**Status:** Proposed — Awaiting Explicit Authorization (No Stage 6 application source files modified)
**Constraint Profile:** ₹0-first, open-source only, zero new npm dependencies required, strict preservation of Stages 1–5 completed behavior and Stage 4 sandbox/isolation boundaries.

---

## 1. Discovery Summary: Existing vs. Genuinely Missing Surface

Full inspection of the Stage 1–5 completion reports, all 45 backend route mounts in `workspace/libreai-workspace/backend/src/index.ts`, all frontend pages/components/navigation/stores, `frontend/src/utils/api.ts` + domain clients, and the 87 existing Playwright specs in `frontend/e2e/` confirms:

### 1.1 Existing User-Facing Infrastructure (Preserve & Reuse — Do Not Rebuild)
- **Navigation & Shell:** `App.tsx`, `AppTabBar.tsx` (`PAGE_META` routes & metadata), `Sidebar.tsx`, `SidebarNavigation.tsx` (7 workspace links: `/channels`, `/notes`, `/calendar`, `/automations`, `/personas`, `/gallery`, `/strands`), `CommandPalette.tsx` (`Cmd/Ctrl+K` global navigation, chat/note/doc search, settings deep links), and `ProtectedRoute`.
- **Multi-Provider Chat & Controls:** `ChatPage.tsx`, `ChatInput.tsx`, `ModelSelector.tsx` (Ollama, HuggingFace, Personas, Plugins, Agents), `ChatControlsPanel.tsx` (generation params, thinking mode, context meter, web search, native tool calls), `ComposerCompareMenu.tsx` (durable multi-model side-by-side compare), `ChatToolCalls.tsx` + `ComposerToolsMenu`, and `useChat.ts` (durable generation streams, cancellation, history, feedback).
- **Canvas, Artifacts & Sandboxed Previews:** `ArtifactSlideOutPanel.tsx`, lazy-loaded `ArtifactMonacoEditor.tsx` (`monaco-editor@0.58.0`, MIT), `ArtifactSandboxFrame.tsx` (`sandbox="allow-scripts"`, `referrerPolicy="no-referrer"`, hardened CSP), and `ArtifactRenderer.tsx` (Stage 4A/4B/4C verified).
- **Documents & Knowledge:** `DocumentUpload.tsx`, `SettingsDocumentsTab.tsx`, `ShareDialog.tsx`, and `documentsApi.ts` (async chunk/embedding progress polling, collections, semantic search, document sharing).
- **Settings, Plugins, Skills & MCP Tools:** `SettingsModal.tsx` (rail groups: `general`, `chat`, `media`, `connections`, `admin`), `SettingsPluginsTab.tsx` (encrypted API keys, plugin model discovery, health/config), `SettingsToolsTab.tsx` + `ToolServerCard.tsx` (MCP server CRUD, bearer/OAuth credentials, pinned tool overrides, pending tool approvals), `SettingsSkillsTab.tsx` + `SkillModal.tsx` (SKILL.md import/folder/URL, companion files, version rollback, approval policy), `SettingsModelsTab.tsx`, `SettingsApiKeysTab.tsx`, and `UserManagementPanel.tsx`.
- **Dedicated Workspaces:** `WorkPage.tsx` (split workspace files, browser preview, Stage 4B-isolated terminal availability handling), `AutomationsPage.tsx` + `RunHistoryStrip.tsx` (scheduled/event routines), `EvaluationsPage.tsx` (`arena`, `leaderboard`, `sets`, `feedback` tabs), `StrandsPage.tsx`, `PersonasPage.tsx`, `PluginUsagePage.tsx`, and `SystemPage.tsx` + `RecoveryDrillsPanel.tsx`.
- **Stage 5 Typed Frontend Clients Ready (Untapped by UI):**
  - `frontend/src/utils/api/agentsApi.ts` (CRUD, toggle, duplicate, SSE stream `runStream`, runs list/detail, approve, cancel)
  - `frontend/src/utils/api/workflowsApi.ts` (CRUD, run, runs list/detail, approve, cancel)
  - `frontend/src/utils/api/toolsApi.ts` (already includes `probeServerHealth`, `listServerResources`, `readServerResource`, `getRegistry`, `executeRegistryTool`, `getAudit`)
  - `frontend/src/utils/api/skillsApi.ts` (already includes `validate`, `getFramed`, `listForAgent`, `setForAgent`)

### 1.2 Genuinely Missing User-Facing Integration (Backend Implemented, UI Absent or Partial)
1. **Stage 3A/3B Gateway Capability Metadata & Opt-In Routing UI:** `decisionsApi.ts` only wraps `/api/decisions/{access,models,decisions}`. It lacks wrappers for `/api/decisions/capabilities`, `/api/decisions/route`, and `/api/decisions/route/fallback`, so `ModelSelector.tsx`, `ChatInput.tsx`, and `ChatPage.tsx` cannot display verified/declared/inferred capability provenance badges, routing mode (`manual`, `recommended`, `automatic`), or fallback/override notices.
2. **Stage 2C/2D Multimodal Processing Jobs UI:** `documentsApi.ts` lacks `/api/documents/processing/{document,media,jobs/:jobId,jobs/:jobId/cancel}`. `DocumentUpload.tsx` restricts extensions to text/doc/PDF formats (`isSupportedUploadFile`) and neither `DocumentUpload.tsx` nor `SettingsDocumentsTab.tsx` surfaces queued/running/cancelled background document/audio/video processing telemetry (extracted page/OCR status, ASR/frame timeline metadata, job cancellation).
3. **Stage 3C Evaluation Harness UI:** `evaluationsApi.ts` lacks wrappers for `/api/evaluations/harness/{cli,fixtures,run,runs,runs/:runId,baselines,baselines/:baselineKey,compare}`, and `EvaluationsPage.tsx` has no Harness/Baseline Regression tab showing Promptfoo CLI readiness, fixture execution, baseline storage, or comparison deltas.
4. **Stage 3D Opt-In Multi-Model Fusion UI:** No `fusionApi.ts` exists and nothing exposes `/api/fusion/{availability,estimate,execute,executions,executions/:id,executions/:id/cancel}`. Fusion must remain cleanly disabled/hidden when `FUSION_ENABLED !== 'true'`, require pre-execution `estimate` confirmation + unknown-quota notice, preserve model disagreements/failures, and support cancellation.
5. **Stage 5A/5D/5G Custom Agents & Chat-Session Agent Runner UI:** No page, route, modal, or navigation link imports `agentsApi.ts` (also not yet exported from `src/utils/api.ts`). Users cannot create/toggle/duplicate Custom Agents, bind skills (`skillsApi.listForAgent`/`setForAgent`), stream agent runs (`stream=true` SSE), inspect run steps, approve/deny paused tool steps, cancel active runs, or invoke an agent directly inside a chat session (`POST /api/chat/sessions/:sessionId/agent-run`).
6. **Stage 5B Skills Validation & Framed Preview UI:** `SettingsSkillsTab.tsx` and `SkillModal.tsx` do not call `skillsApi.validate()` (pre-save authoring lint feedback) or `skillsApi.getFramed()` (untrusted prompt framing + companion file inspection).
7. **Stage 5C/5E MCP Health, Resources Drawer & Unified Tool Registry/Audit UI:** `ToolServerCard.tsx` and `SettingsToolsTab.tsx` do not surface `probeServerHealth()`, MCP `resources/list` + framed `resources/read` preview, Unified Tool Registry inspection/test execution (`/api/tools/registry`, `/api/tools/registry/execute`), or redacted tool execution audit logs (`/api/tools/audit`).
8. **Stage 5F Multi-Step DAG Workflows UI:** No page, route, or component imports `workflowsApi.ts` (not yet exported from `src/utils/api.ts`). Users cannot author ordered DAG workflows (`agent`, `tool`, `condition` steps with safe `{{input.*}}` / `{{steps.<id>.output}}` template hints and timeouts/retries), run them, inspect branch & step trace outputs, approve nested/tool gates, or cancel executions.
9. **Cross-Surface Discoverability, Mobile/RTL Parity & Stage 6 Verification:** Adding the `/agents` workspace hub (Agents + Workflows + Runs) into `App.tsx`, `SidebarNavigation.tsx`, `AppTabBar.tsx`, and `CommandPalette.tsx` requires full keyboard, mobile (`<640px`), RTL, and i18n parity audit plus cross-stage Playwright E2E coverage and deployment/recovery check alignment.

---

## 2. Open-Source & Dependency Verification

Zero new npm runtime or dev packages are required for Stage 6. All UI primitives, state, icons, editors, and browser tests reuse already-installed, license-verified dependencies:

| Package / Asset | Version | License | Role in Stage 6 |
| --- | --- | --- | --- |
| `react` / `react-dom` / `react-router` | `19.3.1` / `8.5.5` | MIT | Core UI & `/agents` workspace routes |
| `zustand` | `5.1.0` | MIT | Persistent UI toggles (e.g., routing mode preference, workspace drawer state) |
| `@tanstack/react-query` | `5.108.8` | MIT | Cached polling/invalidation for jobs, MCP health, harness runs, audit logs |
| `lucide-react` | `1.94.0` | ISC | Status, capability, DAG, MCP resource, and agent run icons |
| `react-hot-toast` | `2.6.1` | MIT | Action feedback for approvals, cancellations, validations, estimates |
| `i18next` / `react-i18next` | `27.2.14` / `17.0.2` | MIT | New English locale keys + fallback safety across locales |
| `monaco-editor` | `0.58.0` | MIT | Reused read-only/live code canvas (Stage 4A/4C; keep lazy-loaded) |
| `@playwright/test` + Chromium `1247` | `1.66.1` | Apache-2.0 | Stage 6 E2E suites in `frontend/e2e/` |
| Existing UI kit (`ModalShell`, `Button`, `Switch`, `Select`, `WorkspaceToolbar`, `PageShell`, `EmptyState`, `LoadingState`) | In-tree | Apache-2.0 | Consistent design tokens, accessibility, RTL/mobile behavior |

---

## 3. Architecture & UI Decisions

1. **Unified `/agents` Workspace Hub (`Agents` + `Workflows` + `Runs`) Instead of Sidebar Bloat:**
   - Existing `SidebarNavigation.tsx` already holds 7 top-level destinations (`/channels`, `/notes`, `/calendar`, `/automations`, `/personas`, `/gallery`, `/strands`). Adding one cohesive workspace entry **`Agents & Workflows`** at `/agents` (with internal tab routes or query/tab state `agents | workflows | runs`, and `/workflows` alias redirecting or opening the Workflows tab) prevents navigation crowding while cleanly distinguishing **Automations** (cron/event triggers) and **Strands** (external Strands agent engine) from **Custom Agents** and **DAG Workflows**.
   - Register `/agents` and `/workflows` in `App.tsx`, `AppTabBar.tsx` (`PAGE_META`), `SidebarNavigation.tsx`, and `CommandPalette.tsx`.
2. **Extend Existing Settings & Chat Surfaces In-Place (Do Not Fork Existing Components):**
   - Enhance `ModelSelector.tsx` / `ChatInput.tsx` / `ChatPage.tsx` in place for Stage 3A/3B capability provenance & routing mode (`manual` default preserving current behavior; `recommended`/`automatic` strictly opt-in).
   - Enhance `ComposerCompareMenu.tsx` / `ChatPage.tsx` for Stage 3D Fusion (rendered only when `/api/fusion/availability` reports `enabled: true`).
   - Enhance `DocumentUpload.tsx` & `SettingsDocumentsTab.tsx` for Stage 2C/2D multimodal processing jobs alongside existing vector collection uploads.
   - Enhance `EvaluationsPage.tsx` with a 5th `harness` tab (`EvaluationHarnessPanel.tsx`).
   - Enhance `SettingsSkillsTab.tsx` + `SkillModal.tsx` for validate & framed inspection; enhance `SettingsToolsTab.tsx` + `ToolServerCard.tsx` for MCP health, resources drawer, unified tool registry, and redacted audit log.
3. **Security, Isolation & Trust Boundaries Preserved:**
   - **No Secrets in Frontend:** Never read/store plaintext provider or MCP bearer tokens in client storage; rely on backend encrypted config endpoints (`hasApiKey`, masked metadata).
   - **Untrusted Output Rendering:** Render `skillsApi.getFramed()`, MCP `readServerResource()`, and Fusion multi-model outputs as escaped React text / `<pre>` or inside `ArtifactSandboxFrame.tsx`—never `dangerouslySetInnerHTML`.
   - **No Dynamic `eval` in Workflow Conditions:** Author DAG branch conditions using a structured operator builder (`eq`, `neq`, `contains`, `exists`, `truthy`, `gt`, `lt`) matching `workflowService.ts`.
   - **NVIDIA Isolation Untouched:** Do **not** alter `plugins/nvidia.json` or `backend/src/utils/pluginDefinitionTrust.ts`.
   - **Stage 4B Work Isolation Untouched:** Do **not** weaken Docker socket exclusion or terminal unavailability messaging in `WorkPage.tsx`.

---

## 4. Consolidated Implementation Batches (3 Batches, Zero Redundant Cycles)

Stage 6 groups all substages (`S6A`–`S6I`) into **3 sequential implementation batches** where each batch leaves the build, lint, unit tests, and Playwright tests green:

```text
  Stage 5 Closed (Current Gate)
         │
         ▼
  ┌─────────────────────────────────────────────────────────────────────┐
  │ Batch S6A: Chat Intelligence, Multimodal Jobs, Harness & Fusion     │
  │ (S6A Gateway Capabilities/Routing · S6B S2C/S2D Processing UI ·     │
  │  S6C Evaluation Harness Tab · S6D Opt-In Fusion Mode)               │
  └──────┬──────────────────────────────────────────────────────────────┘
         │  (Independent backend contracts; unlocks chat/eval/doc UX
         │   & verified capability selector reused in Batch S6B Agents)
         ▼
  ┌─────────────────────────────────────────────────────────────────────┐
  │ Batch S6B: Custom Agents, Skills v2, Unified Tools & MCP Console    │
  │ (S6E Agents Hub + Chat Agent Bridge + Live SSE/Approvals ·          │
  │  S6F Skills Validate/Framed Preview + Agent Skill Binding ·         │
  │  S6G MCP Health/Resources Drawer + Tool Registry & Audit Viewer)    │
  └──────┬──────────────────────────────────────────────────────────────┘
         │  (Workflow DAG builder selects configured Custom Agents &
         │   registered/MCP tools built and inspected in Batch S6B)
         ▼
  ┌─────────────────────────────────────────────────────────────────────┐
  │ Batch S6C: DAG Workflows UI, Responsive/i18n Polish & Stage 6 E2E   │
  │ (S6H Multi-Step Workflow Builder, Runner & Approval Resume ·        │
  │  S6I Mobile/RTL/a11y/i18n Parity, Hardening & Mock/Live Regression) │
  └─────────────────────────────────────────────────────────────────────┘
```

### Batch S6A — Chat Intelligence, Multimodal Processing, Evaluation Harness & Opt-In Fusion

#### Substages & Target Files
- **API & Shared Types:**
  - `workspace/libreai-workspace/frontend/src/utils/api/decisionsApi.ts` — add `getCapabilities()`, `routeTask()`, `routeFallback()` with typed `ModelCapabilityRecord`, `RoutingDecision`, and provenance ceilings.
  - `workspace/libreai-workspace/frontend/src/utils/api/documentsApi.ts` — add `enqueueDocumentProcessing()`, `enqueueMediaProcessing()`, `getProcessingJob()`, `cancelProcessingJob()` (plus FormData upload helper over `/api/documents/processing/{document,media}`).
  - `workspace/libreai-workspace/frontend/src/utils/api/evaluationsApi.ts` — add `getHarnessCliStatus()`, `getHarnessFixtures()`, `runHarness()`, `listHarnessRuns()`, `getHarnessRun()`, `listHarnessBaselines()`, `getHarnessBaseline()`, `compareHarnessRuns()`.
  - `workspace/libreai-workspace/frontend/src/utils/api/fusionApi.ts` *(new)* + export in `workspace/libreai-workspace/frontend/src/utils/api.ts` — wrap `getAvailability()`, `estimate()`, `execute()`, `listExecutions()`, `getExecution()`, `cancelExecution()`.
- **S6A — Gateway Capabilities & Routing UI:**
  - `workspace/libreai-workspace/frontend/src/components/ModelSelector.tsx` — display concise capability tags (vision, tools, structured JSON, reasoning) with provenance indicator (`verified` / `declared` / `inferred`) fetched via React Query from `/api/decisions/capabilities` (non-blocking if unavailable).
  - `workspace/libreai-workspace/frontend/src/components/ChatControlsPanel.tsx` & `workspace/libreai-workspace/frontend/src/pages/ChatPage.tsx` — add per-session routing mode toggle (`Manual` default, `Recommended`, `Automatic`) + route preview badge / fallback notification banner when `/api/decisions/route` chooses or falls back while strictly preserving manual user selection (`preserve_upstream` contract).
- **S6B — Multimodal Processing Queue UI (`S2C`/`S2D`):**
  - `workspace/libreai-workspace/frontend/src/components/DocumentUpload.tsx` — widen supported attachment checks to include safe backend-supported media (`mp3`, `wav`, `m4a`, `ogg`, `webm`, `mp4`) alongside existing document/image types, routing audio/video & optional rich document jobs to `/api/documents/processing/*`.
  - `workspace/libreai-workspace/frontend/src/components/settings/SettingsDocumentsTab.tsx` — add active Processing Jobs section polling `/api/documents/processing/jobs/:jobId` with live status (`queued`, `running`, `completed`, `failed`, `cancelled`), cancel button, extracted metadata summary (page count/OCR flag for docs; duration/ASR/frame sample count for media), and honest warning when optional native `tesseract` or `whisper.cpp` binaries are absent.
- **S6C — Evaluation Harness & Baseline Regression UI (`S3C`):**
  - `workspace/libreai-workspace/frontend/src/pages/EvaluationsPage.tsx` & `workspace/libreai-workspace/frontend/src/components/evaluations/EvaluationHarnessPanel.tsx` *(new)* — add a `harness` tab displaying Promptfoo CLI status (`/harness/cli`), loaded fixtures/suites (`/harness/fixtures`), simulated/live harness trigger (`/harness/run`), saved baselines (`/harness/baselines`), and side-by-side run diff comparison (`/harness/compare`).
- **S6D — Opt-In Multi-Model Fusion UI (`S3D`):**
  - `workspace/libreai-workspace/frontend/src/components/ComposerCompareMenu.tsx` & `workspace/libreai-workspace/frontend/src/components/chat/FusionPanel.tsx` *(new)* & `workspace/libreai-workspace/frontend/src/pages/ChatPage.tsx` — check `GET /api/fusion/availability`; when disabled, keep normal compare menu intact (optionally displaying a muted "Fusion disabled by administrator (`FUSION_ENABLED`)" note inside compare menu); when enabled, add "Run Fusion Synthesis" flow that requires `POST /api/fusion/estimate`, displays the quota/unknown-cost warning + model count before showing the confirmation button, passes single-use `confirmationToken` to `POST /api/fusion/execute`, allows cancelling active runs, and renders independent model responses, disagreement notes, partial failures, and gated synthesis cleanly without innerHTML.

#### Batch S6A Acceptance Criteria
1. Default `Manual` chat routing behavior, existing streaming/cancellation, and `ComposerCompareMenu` continue working identically when routing/fusion features are unused or disabled.
2. When `FUSION_ENABLED=false` (default), `execute` is unreachable from UI and disabled state stays honest. When enabled, execution is impossible without first receiving a `confirmationToken` from `/estimate`.
3. Processing jobs show deterministic cancellation & honest unavailability notices when `whisper.cpp`/`tesseract` are not installed on host.
4. `frontend` `type-check`, `build`, `lint:strict`, existing unit tests, and new Batch S6A unit + mocked Playwright tests pass with zero warnings.

---

### Batch S6B — Custom Agents Workspace, Chat Bridge, Skills v2 & Unified MCP/Tool Registry Console

#### Inter-Batch Dependency
Builds on Batch S6A's model selector & capability queries so Custom Agent configuration immediately leverages verified model capability metadata and provider health status.

#### Substages & Target Files
- **Barrel Exports & Navigation Registration:**
  - `workspace/libreai-workspace/frontend/src/utils/api.ts` — export `agentsApi`, `workflowsApi`, and Stage 5 types (`CustomAgent`, `AgentRun`, `AgentStepLog`, `WorkflowDefinition`, `WorkflowRun`, `ToolRegistryEntry`, `ToolAuditEntry`, `McpServerHealth`, `McpResourceItem`, `SkillValidationResult`, `FramedSkillResult`).
  - `workspace/libreai-workspace/frontend/src/App.tsx`, `src/components/AppTabBar.tsx`, `src/components/sidebar/SidebarNavigation.tsx`, `src/components/CommandPalette.tsx` — register `/agents` (and `/workflows` route alias) cleanly.
- **S6E — Custom Agents Hub, Live SSE Execution & Chat-to-Agent Bridge:**
  - `workspace/libreai-workspace/frontend/src/pages/AgentsPage.tsx` *(new)* — workspace hub using `PageShell` + `WorkspaceToolbar` with clean sub-tabs (`agents`, `workflows` placeholder/tab populated in Batch S6C, `runs`). Lists agents with enable/disable toggle (`toggle`), duplicate (`duplicate`), edit, delete, and quick Run launcher.
  - `workspace/libreai-workspace/frontend/src/components/agents/AgentModal.tsx` *(new)* — create/edit form using `ModalShell`: name, description, preferred model/provider, system prompt, temperature/maxIterations/timeoutMs bounds, permission mode (`ask` / `auto_safe` / `restricted`), allowed tools checklist (sourced from `toolsApi.getRegistry()`), allowed MCP server IDs, and **Bound Skills multi-select** wired to `skillsApi.listForAgent()` / `skillsApi.setForAgent()`.
  - `workspace/libreai-workspace/frontend/src/components/agents/AgentRunDrawer.tsx` *(new)* — launches runs via `agentsApi.runStream()`, renders real-time SSE lifecycle events (`run_started`, `iteration_started`, `tool_call_started`, `tool_call_finished`, `approval_required`, `run_completed`, `run_failed`, `run_cancelled`), renders interactive **Approve / Deny** actions for `awaiting_approval` state (`agentsApi.approveRun`), Cancel button (`agentsApi.cancelRun`), and expandable step arguments/outputs/token telemetry from `/api/agents/runs`.
  - `workspace/libreai-workspace/frontend/src/components/ChatInput.tsx` & `workspace/libreai-workspace/frontend/src/pages/ChatPage.tsx` & `src/components/ChatMessages.tsx` — add an optional "Run Agent in Chat" launcher for enabled Custom Agents calling `POST /api/chat/sessions/:sessionId/agent-run`, appending resulting assistant summary & tool telemetry cleanly into the conversation stream without disrupting normal chat SSE or `ChatToolCalls`.
- **S6F — Skills Authoring Validation & Framed Prompt Preview (`S5B`):**
  - `workspace/libreai-workspace/frontend/src/components/settings/SkillModal.tsx` & `SettingsSkillsTab.tsx` — add a **Validate SKILL.md** action calling `skillsApi.validate()` (displaying errors/warnings inline before save) and a **Preview Framed Output** toggle calling `skillsApi.getFramed()` (showing exact untrusted boundary framing and companion script/reference files safely in escaped monospace blocks).
- **S6G — MCP Health, Resources Drawer & Unified Tool Registry / Audit Console (`S5C`, `S5E`):**
  - `workspace/libreai-workspace/frontend/src/components/settings/ToolServerCard.tsx` — add **Check Health** button (`probeServerHealth`) showing latency/tool count/last-error state, and a **Resources** button opening an inline drawer listing MCP resources (`listServerResources`) with on-demand framed content preview (`readServerResource`) flagged explicitly as untrusted external content.
  - `workspace/libreai-workspace/frontend/src/components/settings/SettingsToolsTab.tsx` — add compact sub-views alongside MCP Server configuration:
    - **Tool Registry** (`toolsApi.getRegistry()`): searchable list of built-in Stage 5 tools + active MCP tools with source badge, permission tier (`read` / `write` / `external` / `sandbox`), JSON parameter schema preview, and an admin/authorized **Test Execute** panel (`toolsApi.executeRegistryTool()`) requiring explicit confirmation for non-read tools.
    - **Execution Audit** (`toolsApi.getAudit()`): filterable table by agent/run/tool showing redacted argument keys, duration, approval requirement, and truncated status/errors (zero raw secrets).

#### Batch S6B Acceptance Criteria
1. Full Custom Agent lifecycle (create, validate skills binding, toggle, duplicate, live SSE run, approval pause/approve/deny, cancel, delete, chat-session `agent-run`) functions end-to-end against Stage 5 `/api/agents*` and `/api/chat/sessions/:id/agent-run`.
2. `SkillModal` highlights validation errors/warnings without saving broken manifests and displays escaped framed prompt text.
3. `SettingsToolsTab` shows live MCP health/resources safely (including SSRF/host errors) and displays redacted audit records without exposing MCP server credentials or tokens.
4. Existing `SettingsToolsTab`, `SettingsSkillsTab`, `AutomationsPage`, `PersonasPage`, and `StrandsPage` continue working with zero regressions.

---

### Batch S6C — Multi-Step DAG Workflows UI, Responsive/i18n Polish & Cross-Stage E2E Verification

#### Inter-Batch Dependency
Requires Batch S6B's `/agents` workspace shell, Custom Agent selector, and Unified Tool Registry inventory so workflow nodes (`agent` and `tool`) pick real configured agents and tools.

#### Substages & Target Files
- **S6H — Multi-Step DAG Workflows Builder & Execution Trace (`S5F`):**
  - `workspace/libreai-workspace/frontend/src/components/workflows/WorkflowModal.tsx` *(new)* — DAG editor inside `/agents` Workflows tab: workflow metadata (`name`, `description`, `maxRunTimeoutMs`), node list & adjacency editor (`dependsOn`), node type switcher:
    - `agent` node (agent selector + prompt template with clickable `{{input.query}}` / `{{steps.<id>.output}}` helper chips + `timeoutMs` / `retryCount`)
    - `tool` node (registered tool selector + JSON args template)
    - `condition` node (structured `leftOperand` + operator `eq | neq | contains | exists | truthy | gt | lt` + `rightValue` + `trueBranchStepIds` / `falseBranchStepIds`; **zero `eval`**)
    - Visual inline topological cycle / dangling-edge pre-check matching `workflowService.ts` validation rules.
  - `workspace/libreai-workspace/frontend/src/components/workflows/WorkflowRunViewer.tsx` *(new)* & `AgentsPage.tsx` — trigger runs with JSON input parameters (`workflowsApi.run()`), poll/refresh live step execution status (`workflowsApi.getRun()`), display per-step `stepResults` & `matchedBranch` path, approve/deny paused tool or nested-agent gates (`workflowsApi.approveRun()`), and cancel active runs (`workflowsApi.cancelRun()`).
- **S6I — Cross-Surface UX, Mobile/RTL/a11y/i18n Parity, Hardening & Full Verification:**
  - `workspace/libreai-workspace/frontend/src/locales/en/translation.json` (plus parity verification with `useTranslation` fallback) — clean English strings for all Stage 6 workspace labels, statuses, warnings, and empty states.
  - Responsive (`375px` mobile & `1280px` desktop), keyboard focus-order, RTL layout check, and `WorkPage.tsx` / `ArtifactSlideOutPanel.tsx` regression inspection (verify zero horizontal overflow, >= 44px touch targets on primary mobile controls, ESC closing drawers cleanly).
  - Add Playwright E2E specs under `workspace/libreai-workspace/frontend/e2e/`:
    - `s6-intelligence-fusion-harness.spec.ts` (mocked capabilities/routing/fallback, multimodal processing jobs + cancellation, evaluation harness tab, fusion gated opt-in + confirmationToken)
    - `s6-agents-skills-mcp.spec.ts` (mocked `/agents` CRUD, SSE run streaming, approval gate, chat-session agent bridge, skill validate/framed preview, MCP health/resources/registry/audit)
    - `s6-workflows-and-regression.spec.ts` (mocked DAG workflow create/run/branch/nested-approval/cancel + Stage 4 `s4c-app-canvas-monaco.spec.ts` & `s4c-sandbox-security.spec.ts` + responsive `375px` mobile smoke)
  - Update deployment/verification docs if environment variables (e.g., optional `FUSION_ENABLED`, `MCP_ALLOW_PRIVATE_HOSTS` notes) require operator clarity without altering Docker socket isolation (`docker-compose*.yml` untouched).

#### Batch S6C Acceptance Criteria
1. DAG workflows support creating, validating, running, branching, nested approval resume/deny, and cancellation across `agent`, `tool`, and `condition` nodes.
2. Zero console/page runtime errors across desktop (`1280x800`) and mobile (`375x812`) viewports, with clean RTL rendering and zero broken routes in `CommandPalette` / `SidebarNavigation` / `AppTabBar`.
3. All Stage 1–5 regression suites + new Stage 6 unit and Playwright suites pass cleanly; live vs mocked checks are explicitly distinguished in the final Stage 6 verification report.

---

## 5. Verification Strategy: Mocked vs. Live Boundary

To remain honest and reproducible under ₹0-first and offline container constraints, Stage 6 verification explicitly separates deterministic mocked/local checks from external live-environment checks:

### 5.1 Deterministic Local & Mocked Verification (Required in Container Gate)
- **Type-check, Build & Strict Lint:** `npm run type-check && npm run build && npm run lint:strict` in both `backend/` and `frontend/`, plus root `compile_applet` + `lint_applet`.
- **Frontend Unit Tests (`node --import tsx --test`):** Existing `352+` tests + `22` artifact tests + new unit tests for `decisionsApi`, `documentsApi` processing helpers, `evaluationsApi` harness helpers, `fusionApi`, DAG cycle/condition helper validation, and capability/routing badge state reducers.
- **Stage 1–5 Backend Regression Suites:** Re-run Stage 2 (`uploadGuard`, `processingJobs`, `documentIntelligence`, `mediaIntelligence`), Stage 3 (`evaluationHarness`, `fusion`), Stage 4 (`artifact` + S4B `Work/Compose` isolation), and Stage 5 (`test-s5-batch1-agents-skills-tools.mjs`, `test-s5-batch2-mcp-workflows-integration.mjs`, `51/51` backend integration tests).
- **Playwright Chromium E2E (`@playwright/test@1.66.1`, `mockApi.ts` / route interception):**
  - Full Stage 4 regression: `s4c-app-canvas-monaco.spec.ts` + `s4c-sandbox-security.spec.ts`.
  - Stage 6 new E2E specs verifying interactive user flows end-to-end in real Chromium (chat routing/capability pills, fusion token confirmation guard, multimodal job cancel, harness diff UI, agent CRUD + live SSE stream + approval gate, skill validate/framed modal, MCP health/resources/registry/audit, workflow DAG run/branch/approve/cancel, mobile `375px` layout, zero `pageerror` / console errors).

### 5.2 Live / External Integration Checks (Operator Workstation Verification)
- **Live Provider Calls:** Real streaming, capability discovery, fallback, and Fusion synthesis against configured Gemini / Ollama / OpenRouter keys (not executed offline in container without keys; gated by operator `.env`).
- **Live Local Binaries & Docker Runtime:** Real `whisper.cpp` ASR, `tesseract` OCR, `promptfoo` live provider evals, live external MCP Streamable HTTP servers, and containerized `WorkPage` terminal via optional socket-proxy (`docker-compose.socket-proxy.yml`). Missing binaries in the container are verified gracefully via clear UI availability messages rather than fake pass states.
- **Production Recovery Drill:** Execute `npm run recovery:check` against live SQLite database snapshot as final smoke check.

---

## 6. Risks, Dependencies & Preserved Guardrails

1. **`nvidia.json` Isolation (`S1B` / `S2A #10`):** Remains intentionally disabled pending separate trust-anchor approval of `backend/src/utils/pluginDefinitionTrust.ts`. Stage 6 UI will respect existing disabled/untrusted status and will **not** expose `nvidia` until separately resolved.
2. **In-Memory Processing Jobs Store (`S2C`/`S2D`):** Document/media async jobs (`processingJobs.ts`) live in process memory (`MAX_JOBS=500`, `1h` TTL). Stage 6 UI must clearly show `Job expired or unavailable after server restart` on `404` rather than spinning indefinitely.
3. **Optional External Tooling (`FUSION_ENABLED`, `whisper.cpp`, `tesseract`, `promptfoo`, Socket-Proxy Docker):** Feature panels must probe availability endpoints (`/api/fusion/availability`, `/api/evaluations/harness/cli`, `/api/work/...` terminal reason) and fail closed with actionable guidance when unconfigured.
4. **Workspace Filesystem & Monaco CSP Boundaries:** Monaco (`0.58.0`) must remain dynamically imported inside `ArtifactSlideOutPanel.tsx` (`ArtifactMonacoEditor.tsx`) with zero increase to eager initial JS bundle (`index.html`), and sandboxed iframe attributes/CSP headers from S4B/S4C must stay intact.
