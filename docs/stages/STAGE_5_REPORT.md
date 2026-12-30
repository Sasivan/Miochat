# Stage 5 Report — Custom Agents, MCP Workflows & Skills (`S5A`–`S5G`)

**Date:** 2026-12-29
**Status:** **Complete / Verified (`S5A`–`S5G`) — Stopped Pending Stage 6 Authorization**
**Repository:** Libre WebUI `v0.47.0` (`686b7ee98f1830c1c61d3c714f832732411e38b5`, Apache-2.0) in `/app/applet/workspace/libreai-workspace`

---

## 1. Executive Summary

Stage 5 delivered a complete, self-hosted, ₹0-first custom agent, skills, unified tool registry, MCP resource/health hardening, and multi-step workflow ecosystem across two consolidated implementation batches (`S5A`–`S5D` and `S5E`–`S5G`), while preserving all Stage 1–4 security guarantees:

- **Zero new npm dependencies and zero lockfile changes** in Stage 5 (all backend orchestration, MCP resource/health probing, structured DAG condition evaluation, schema validation, and AES-256-GCM encryption reuse Libre WebUI's existing stack).
- **Stages 1–4 preserved intact:** All 6 standard/dev/GPU/external-Ollama Compose files remain Docker-socket-free, `plugins/nvidia.json` and `backend/src/utils/pluginDefinitionTrust.ts` remain isolated/untouched, upstream `sqliteMigrations.ts` schema checksums remain unmodified, and Stage 4 Monaco Canvas + iframe sandbox + CSP security continue passing `22/22` artifact unit tests and `9/9` Playwright Chromium E2E tests.
- **Human-in-the-loop safety and tenant isolation enforced throughout:** All side-effecting/external/workspace-write tools pause under `ask` mode (and mandatory skill `approvalPolicy: 'always'` gates), all MCP/web/skill text is untrusted-framed with control/delimiter sanitization, all private-network URLs fail closed via SSRF egress guards, and all cross-user resource/run accesses fail closed with `404`.

---

## 2. Batch 1 Architecture & Deliverables (`S5A`–`S5D`)

### 2.1 Lazy Stage 5 Store (`backend/src/services/stage5Store.ts`, `177` lines)
- Creates additive SQLite tables idempotently via `getDatabase()` + `WeakSet<Database>` (`custom_agents`, `custom_agent_skills`, `agent_runs`, `agent_run_steps`, `workflows`, `workflow_runs`, `tool_execution_audits`) with zero mutation to upstream `sqliteMigrations.ts` migration checksums.

### 2.2 S5A — Custom Agents Service & Routes (`customAgentService.ts`, `routes/agents.ts`)
- **CRUD & lifecycle:** Owner-scoped list, get, create, update, delete, toggle, and duplicate, encrypting sensitive prompts/agent configuration fields at rest with `encryptionService` (AES-256-GCM).
- **Strict bounds & ownership validation:** Enforces bounded execution limits (`maxSteps` `1..16`, `maxIterations` `1..12`, `stepTimeoutMs` `1000..60000`), `ALL_TASK_CATEGORIES` (`general_chat`, `coding`, `reasoning`, etc.), `permissionMode` (`ask` | `auto_safe` | `restricted`), and validates every bound `skillIds` entry via `getSkill(skillId, { userId })` (permitting owned or shared skills, rejecting unshared/unknown IDs). Cross-user reads/mutations return `404`.
- **Mounted at `/api/agents`:** `GET /`, `POST /`, `GET /runs`, `GET /runs/:runId`, `POST /runs/:runId/approve`, `POST /runs/:runId/cancel`, `GET /runs/:runId/events` (SSE), `GET /:id`, `PUT /:id`, `DELETE /:id`, `POST /:id/toggle`, `POST /:id/duplicate`, `POST /:id/runs`. Literal `/runs*` routes precede parameterized `/:id`.

### 2.3 S5B — Skills Extensions & Untrusted Instruction Framing (`skillExtensions.ts`, `routes/skills.ts`)
- **Delimiter & tag neutralization:** `sanitizeUntrustedSkillText` strips ASCII control bytes via explicit character-code filtering (avoiding control-regex hazards) and neutralizes `<system>` / `<<<` / `>>>` injection markers inside explicit `<<<UNTRUSTED_SKILL ...>>>` envelopes (`frameSkillForContext`, including bundled companion files).
- **Additive endpoints on `/api/skills`:** `POST /validate`, `GET /:id/framed`, `GET /agent/:agentId`, and `PUT /agent/:agentId` (all literal routes placed before `/:id`).

### 2.4 S5C — Unified Tool Registry, Permissions & Audits (`toolRegistryService.ts`, `routes/tools.ts`)
- **Normalized catalog & schema enforcement:** `buildUnifiedToolRegistry` normalizes built-in, OpenAPI, MCP, Stage 5 workspace tools, and optional virtual Strands descriptors (`?includeStrands=true`). `validateToolArguments` enforces JSON Schema required fields, primitive types, lengths, and `additionalProperties: false`.
- **Permission tiers & Stage 5 tools:** Classifies tools into `read_only`, `network_egress`, `workspace_write`, `external_side_effect`, and `restricted`.
  - `web_fetch_safe`: Routes strictly through `validateToolServerUrl` + `secureToolRequest` SSRF egress checks, strips scripts/styles/tags to bounded plain text, and returns framed `<<<UNTRUSTED_WEB_CONTENT>>>`.
  - `create_artifact`: Validates allowed artifact types (`code`, `html`, `svg`, `json`, `markdown`, `mermaid`, `text`) and builds sandbox-compatible artifact payloads (`sandbox="allow-scripts"` metadata).
  - `get_work_status`: Stage 4B socket-free read-only Work task/availability status reporter (`dockerSocketExposed: false`, `socketFreeIsolation: true`), degrading gracefully if Work access is restricted or Work persistence is uninitialized.
- **Redacted audit trail:** Records every allowed, denied, or failed registry invocation into `tool_execution_audits` with secret/credential redaction (`GET /api/tools/audit`), alongside `GET /api/tools/registry` and `POST /api/tools/registry/execute`.

### 2.5 S5D — Bounded Agent Execution Engine (`agentExecutionService.ts`)
- Implements a bounded `plan -> execute -> observe -> continue` runtime supporting Ollama, active plugin providers, and injectable planners for deterministic testing.
- Enforces `maxIterations` / `maxSteps` / `stepTimeoutMs` hard caps, skill-mandated `approvalPolicy: 'always'` gates, persistent approval pause & resume (`approveAgentRun` supporting `once` | `session` | `always` scopes and denials), real-time SSE streaming (`subscribeAgentRunEvents` + `onEvent`), and `AbortController` propagation via `cancelAgentRun` (including external parent signal forwarding).

---

## 3. Batch 2 Architecture & Deliverables (`S5E`–`S5G`)

### 3.1 S5E — MCP Hardening, Health Probes & Resource Discovery (`mcpClientService.ts`, `toolServerService.ts`, `routes/tools.ts`)
- **Strict schema pinning:** `pinInventory` validates MCP `inputSchema` objects, `properties` maps, and string `required` arrays at registration time, rejecting malformed MCP tool definitions with `400`.
- **Protocol extensions (`mcpClientService.ts`):** Added typed `McpResourceDescriptor`, `McpResourceContent`, `McpHealthStatus`, capability tracking for `capabilities.resources`, paginated `mcpListResources`, bounded `mcpReadResource`, and non-throwing `mcpHealthProbe`.
- **Security & isolation (`toolServerService.ts`):**
  - `probeToolServerHealth`, `listServerResources`, and `readServerResource` enforce `actorCanUseServer` ownership/visibility and `secureToolRequest` SSRF blocking.
  - `frameUntrustedMcpContent` neutralizes prompt-injection tags inside `<<<UNTRUSTED_MCP_RESOURCE>>>` and reports `suspiciousPatternsDetected`.
  - Per-user credentials remain AES-256-GCM encrypted and are never exposed in server views, health probes, or resource listings.
- **Additive endpoints on `/api/tools`:** `GET /servers/:id/health`, `GET /servers/:id/resources`, `POST /servers/:id/resources/read`.

### 3.2 S5F — Multi-Step DAG Workflow Engine (`workflowService.ts`, `routes/workflows.ts`)
- **Encrypted CRUD & validated DAG steps:** Supports `agent`, `tool`, and `condition` steps with bounded retries (`0..3`), per-step timeouts (`500..60000 ms`), workflow timeout ceilings, and step reference integrity validation.
- **Safe templating & condition evaluation:**
  - Safe dot-path resolver for `{{input.*}}`, `{{vars.*}}`, and `{{steps.<id>.output}}` blocking prototype-pollution segments (`__proto__`, `constructor`, `prototype`).
  - Zero-`eval` / zero-`Function` structured condition evaluator (`eq`, `neq`, `contains`, `exists`, `truthy`, `gt`, `lt`) with explicit `thenStepId` / `elseStepId` routing and branch-arm fall-through prevention (`nextDefaultStepId` never falls linearly across adjacent branch arms).
- **Bounded execution, approvals & cancellation:** Enforces `MAX_WORKFLOW_EXECUTIONS = 48` cycle protection, pauses cleanly at `awaiting_approval` for both direct tool approvals and nested agent approvals (`approveWorkflowRun`), and forwards parent `AbortController` cancellation signals directly into active agent HTTP streams (`cancelWorkflowRun`).
- **Mounted at `/api/workflows`:** `GET /`, `POST /`, `GET /runs`, `GET /runs/:runId`, `POST /runs/:runId/approve`, `POST /runs/:runId/cancel`, `GET /:id`, `PUT /:id`, `DELETE /:id`, `POST /:id/runs`. Cross-user access returns `404`.

### 3.3 S5G — Chat/Document Integration Bridge & Frontend API Clients (`agentChatBridge.ts`, `routes/chat.ts`, `frontend/src/utils/api/*`)
- **`POST /api/chat/sessions/:sessionId/agent-run` (`agentChatBridge.ts`):** Verifies session and agent ownership (`404` on mismatch), includes bounded recent chat transcript plus session-scoped document inventory from `documentService.getDocumentsInScope`, records both user and structured assistant messages (`providerMetadata.agentRunId`, `agentId`, `toolsUsed`) on completion.
- **Frontend typed API clients (no unrequested UI redesign):** Added `frontend/src/utils/api/agentsApi.ts` and `frontend/src/utils/api/workflowsApi.ts`, and extended `frontend/src/utils/api/toolsApi.ts` and `skillsApi.ts` with Stage 5 endpoints and `isDemoMode()` safe fallbacks.

---

## 4. Modified & Added File Inventory (Stage 5)

| Scope | File | Summary |
| :--- | :--- | :--- |
| **Backend Store** | `backend/src/services/stage5Store.ts` *(new)* | Lazy SQLite DDL for Stage 5 tables |
| **S5A Agents** | `backend/src/services/customAgentService.ts` *(new)* | Encrypted CRUD, bounds, skill ownership check |
| **S5A Routes** | `backend/src/routes/agents.ts` *(new)* | `/api/agents` REST + SSE routes |
| **S5B Skills** | `backend/src/services/skillExtensions.ts` *(new)* | Untrusted framing, validation, agent-skill bindings |
| **S5B Routes** | `backend/src/routes/skills.ts` *(modified)* | Added `/validate`, `/:id/framed`, `/agent/:agentId` |
| **S5C Registry** | `backend/src/services/toolRegistryService.ts` *(new)* | Unified catalog, schema checks, tiers, audits, Stage 5 tools |
| **S5D Engine** | `backend/src/services/agentExecutionService.ts` *(new)* | Bounded agent loop, approvals, cancel, SSE stream |
| **S5E MCP** | `backend/src/services/mcpClientService.ts` *(modified)* | Health probe & `resources/list` + `resources/read` |
| **S5E Tools** | `backend/src/services/toolServerService.ts` *(modified)* | Schema checks, untrusted MCP framing, health/resources |
| **S5C/E Routes** | `backend/src/routes/tools.ts` *(modified)* | Registry, execute, audit, MCP health/resource endpoints |
| **S5F Workflows** | `backend/src/services/workflowService.ts` *(new)* | Encrypted workflow CRUD + bounded DAG runtime |
| **S5F Routes** | `backend/src/routes/workflows.ts` *(new)* | `/api/workflows` REST routes |
| **S5G Bridge** | `backend/src/services/agentChatBridge.ts` *(new)* | Chat session + document inventory agent bridge |
| **S5G Routes** | `backend/src/routes/chat.ts` *(modified)* | Added `POST /sessions/:sessionId/agent-run` |
| **Entrypoint** | `backend/src/index.ts` *(modified)* | Mounted `/api/agents` and `/api/workflows` |
| **Frontend API** | `frontend/src/utils/api/agentsApi.ts` *(new)* | Typed Custom Agents & Runs client + demo guard |
| **Frontend API** | `frontend/src/utils/api/workflowsApi.ts` *(new)* | Typed Workflows & Runs client + demo guard |
| **Frontend API** | `frontend/src/utils/api/toolsApi.ts` *(modified)* | Added registry, execute, audit, MCP health/resource helpers |
| **Frontend API** | `frontend/src/utils/api/skillsApi.ts` *(modified)* | Added `validate`, `getFramed`, `listForAgent`, `setForAgent` |
| **Tests** | `scripts/test-s5-batch1-agents-skills-tools.mjs` *(new)* | `4/4` suites covering S5A–S5D |
| **Tests** | `scripts/test-s5-batch2-mcp-workflows-integration.mjs` *(new)* | `3/3` suites covering S5E–S5G |

Verified untouched / clean in Git: `plugins/nvidia.json` (untracked/isolated Stage 1 artifact), `backend/src/utils/pluginDefinitionTrust.ts`, and zero empty `.ts`/`.tsx` files across `backend/src` and `frontend/src`.

---

## 5. Observed Verification Results (Post-Final-Edit)

All checks below ran cleanly after the final code edits:

| Check / Command | Scope | Result |
| :--- | :--- | :--- |
| `npm --prefix workspace/libreai-workspace/backend run type-check && build && lint:strict` | Backend TS + Build + ESLint `--max-warnings 0` | **PASS** (exit `0`, `0` warnings) |
| `npm --prefix workspace/libreai-workspace/frontend run type-check && build && lint:strict` | Frontend TS + Vite/Rolldown + ESLint `--max-warnings 0` | **PASS** (exit `0`, `0` warnings) |
| Root `compile_applet` & `lint_applet` | Applet wrapper `tsc --noEmit` + Vite build | **PASS** (exit `0`) |
| `npm --prefix workspace/libreai-workspace audit --omit=dev` | Production dependency vulnerabilities | **`found 0 vulnerabilities`** |
| `node --test workspace/libreai-workspace/scripts/test-s5-batch1-agents-skills-tools.mjs` | Stage 5 Batch 1 (`S5A`–`S5D`: CRUD/404, skills framing, registry/SSRF/audits, SSE loop/approvals/cancel) | **4/4 PASS** |
| `node --test workspace/libreai-workspace/scripts/test-s5-batch2-mcp-workflows-integration.mjs` | Stage 5 Batch 2 (`S5E`–`S5G`: MCP health/resources/framing/SSRF, DAG retries/approvals/cancel/cycle-cap, Chat/Doc bridge + `get_work_status`) | **3/3 PASS** |
| `node --test` upstream Stage 5 baseline suites | `test-skills.mjs` (`14/14`), `test-tool-gateway.mjs` (`22/22`), `test-tool-approvals.mjs` (`9/9`), `test-strands-engine.mjs` (`3/3`), `test-work-mcp.mjs` (`3/3`) | **51/51 PASS** |
| `node --test workspace/libreai-workspace/scripts/test-s4b-work-isolation.mjs` | Stage 4B Work/Compose isolation + Docker socket removal across all 6 standard/dev/GPU Compose files | **12/12 PASS** |
| `npm --prefix workspace/libreai-workspace/frontend run test:unit` | Frontend baseline unit suite | **352/352 PASS** |
| `./workspace/libreai-workspace/node_modules/.bin/tsx --tsconfig workspace/libreai-workspace/frontend/tsconfig.json --test ...` | `artifactEditor.test.ts`, `artifactHtml.test.ts`, `artifactParser.test.ts`, `artifactSecurity.test.ts` + `test-artifact-sandbox.mjs` | **22/22 + S4C script PASS** |
| `PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 PLAYWRIGHT_PORT=4173 npm --prefix workspace/libreai-workspace/frontend run e2e -- e2e/s4c-app-canvas-monaco.spec.ts e2e/s4c-sandbox-security.spec.ts --project=chromium --workers=1 --reporter=list` | S4C Chromium Canvas/Monaco & iframe sandbox/CSP E2E | **9/9 PASS** (`1.1m`) |

---

## 6. Honest Limitations

1. **Mocked external providers & MCP servers:** All live HTTP agent, workflow, and MCP resource/health tests ran against local ephemeral `http.createServer` mocks (mock Ollama streaming NDJSON server, mock Streamable HTTP MCP server, and local HTML server under temporary `TOOLS_PRIVATE_NETWORK_ALLOWLIST=127.0.0.1`). Live cloud APIs (Gemini/OpenAI/NVIDIA/external remote MCP servers) were not called in this container to maintain ₹0 cost and offline determinism.
2. **Container runtime:** Docker daemon execution (`docker compose up` with real container engines) remains deferred outside the AI Studio build container; Stage 4B YAML/driver isolation checks remain `12/12 PASS`.
3. **Frontend scope:** New typed Stage 5 frontend API clients (`agentsApi.ts`, `workflowsApi.ts`, extended `toolsApi.ts` and `skillsApi.ts`) were type-checked, Vite-bundled, ESLint-strict-checked, and contract-tested without altering existing UI layouts or adding new pages (UI surfaces belong to Stage 6 only if explicitly requested).

---

## 7. Stage 5 Exit Gate

All Stage 5 objectives (`S5A`–`S5G`) are complete and verified. **Execution stops here pending explicit user authorization before Stage 6.**
