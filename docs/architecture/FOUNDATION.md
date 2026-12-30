# Foundation Architecture — New AI Workspace (Stage 0)

**Date:** 2026-12-28
**Status:** Stage 0 Blueprint (No Stage 1+ implementation started)
**Primary Foundation:** `libre-webui/libre-webui`
**Pinned Release:** `v0.47.0` (published `2026-12-22T18:35:36Z`)
**Pinned Commit:** `686b7ee98f1830c1c61d3c714f832732411e38b5`
**License:** Apache License 2.0 (preserved upstream)
**Reference Gateway:** `Sasivan/Mioai` (`main` @ `c4de099419b8562d3c1bd04e6b1dce9c81f522bd`, concepts only — no license file present)

---

## 1. Executive Summary

This workspace is built on **Libre WebUI v0.47.0** rather than rebuilding a chat UI, user management layer, artifact renderer, or RAG pipeline from scratch. Live repository inspection on `2026-12-28` confirmed that Libre WebUI already ships as a TypeScript monorepo (`backend/` + `frontend/` npm workspaces) with:

- Complete chat UI, sidebar navigation, responsive layout, themes, i18n, and settings.
- Built-in Google Gemini plugin (`plugins/gemini.json`) using native `generateContent` plus `capabilities.decision` (`gemini-decision-1`).
- Multi-provider JSON plugin architecture (`plugins/*.json`, 24 bundled plugins).
- Local-first persistence (`better-sqlite3`) with an optional PostgreSQL (`pg`), Redis (`redis`), and S3-compatible (`@aws-sdk/client-s3`) scaling path.
- Integrated Model Context Protocol support (`@modelcontextprotocol/sdk` and `@modelcontextprotocol/client`).
- Embedded agent engine (`@strands-agents/sdk` and `@strands-agents/harness`).
- Isolated task-scoped **Work** container runtime (`workTerminalServer.ts`, `workScreenServer.ts`, `workEgressProxy.ts`) plus `docker-compose.socket-proxy.yml`.
- Existing backend routes for `decisions.ts`, `evaluations.ts`, `costs.ts`, `artifacts.ts`, `openaiCompat.ts`, `plugins.ts`, `tools.ts`, `recovery.ts`, and `audit.ts`.

**Primary Gaps Requiring Future Extension (Stages 1+):**
1. **NVIDIA NIM plugin (`plugins/nvidia.json`)** — not bundled in `v0.47.0`.
2. **Multi-key rotation, cooldown tracking & failover** — inspired by FusionRelay concepts (`src/router.mjs`), implemented cleanly inside a new gateway/adapter extension without modifying upstream UI or adopting Mioai's storage/frontend.
3. **Model capability registry & task-focus routing** — extending Libre WebUI's existing `decisions.ts` / `evaluations.ts` / `pluginCapabilityRegistryService.ts`.
4. **Enhanced Canvas code editing** — adding MIT-licensed `monaco-editor` in a later Canvas stage (`v0.47.0` currently uses `react-syntax-highlighter` + `refractor`).
5. **Automated regression & eval suites** — adding `playwright` (Apache-2.0) and `promptfoo` (MIT) in dedicated testing/evaluation stages.

---

## 2. Verified Upstream Repository Structure

Inspected at commit `686b7ee98f1830c1c61d3c714f832732411e38b5`:

```text
libre-webui/
├── backend/
│   ├── package.json              # Express, better-sqlite3, pg, redis, @modelcontextprotocol/*, @strands-agents/*
│   ├── .env.example              # PORT=3001, DATA_DIR=./data, SINGLE_USER_MODE, JWT_SECRET, JWT_EXPIRES_IN
│   └── src/
│       ├── routes/               # 42 route modules (chat, auth, plugins, tools, artifacts, decisions, evaluations, costs, work, strands, openaiCompat, ...)
│       ├── services/             # pluginService, pluginCapabilityRegistryService, pluginCredentialsService, workEgressProxy, toolGatewayService, mcpClientService, ...
│       ├── persistence/          # SQLite default + PostgreSQL migration path
│       ├── platform/             # Multi-replica coordination abstractions
│       ├── strands/              # Embedded Strands agent harness
│       ├── websocketServer.ts    # Realtime chat/event transport
│       ├── workTerminalServer.ts # Sandboxed PTY bridge (xterm)
│       └── workScreenServer.ts   # Sandboxed display bridge (noVNC)
├── frontend/
│   ├── package.json              # React, Vite, Zustand, TanStack Query, xterm, noVNC, Mermaid, KaTeX, Recharts, D3, Plotly, Three
│   └── src/
│       ├── pages/                # ChatPage, HomePage, WorkPage, StrandsPage, EvaluationsPage, PluginUsagePage, GalleryPage, NotesPage, CalendarPage, ChannelsPage, AutomationsPage, PersonasPage, UserManagementPage, SystemPage, ArtifactDemoPage, LoginPage
│       ├── artifact-runtime/     # Interactive artifact sandbox/rendering
│       ├── components/           # Reusable UI foundation (PRESERVED)
│       ├── store/                # Zustand client state
│       └── services/             # REST & WebSocket clients
├── plugins/                      # 24 JSON provider plugins (includes gemini.json, openai.json; NO nvidia.json)
├── deploy/                       # Work container specs
├── helm/                         # Kubernetes Helm chart
├── docker-compose.yml            # Standard production compose
├── docker-compose.dev.yml        # Local dev compose
├── docker-compose.socket-proxy.yml # Restricted Docker socket proxy profile
├── docker-compose.gpu.yml        # NVIDIA GPU acceleration profile
├── docker-compose.team.yml       # Multi-replica Postgres/Redis/S3 profile
├── LICENSE                       # Apache License 2.0
├── CHARTER.md                    # Project governance & no-relicensing commitment
└── SECURITY.md                   # Security disclosure policy
```

---

## 3. Five-Boundary Target Architecture

```text
┌───────────────────────────────────────────────────────────────────────────┐
│ A. APPLICATION FOUNDATION (PRESERVED — Libre WebUI v0.47.0 Frontend)     │
│    Sidebar · History · Chat Composer · Attachments · Model Picker ·       │
│    Artifact Panels · Work Terminal/Screen · Themes · Settings · Auth UI   │
└──────────────────────────────────┬────────────────────────────────────────┘
                                   │ REST / SSE / WebSocket / /v1 OpenAI-compat
┌──────────────────────────────────▼────────────────────────────────────────┐
│ B. PROVIDER INTEGRATION LAYER (Minimal Extension Points)                  │
│    Native Gemini Plugin (EXISTING: plugins/gemini.json)                   │
│    NVIDIA NIM Plugin (STAGE 1: plugins/nvidia.json, OpenAI-compat)        │
│    Generic OpenAI-Compatible Adapter (EXISTING: api_mode chat_completions)│
│    Key Pool & Cooldown Router (STAGE 2: FusionRelay concepts, isolated)   │
└──────────────────────────────────┬────────────────────────────────────────┘
                                   │ Internal Provider Contract
┌──────────────────────────────────▼────────────────────────────────────────┐
│ C. MODEL INTELLIGENCE LAYER (Extends Existing Routes)                     │
│    Capability Registry (extends pluginCapabilityRegistryService.ts)       │
│    Model Discovery & Task-Focus Ratings (FusionRelay concepts)            │
│    Decision Routing (extends routes/decisions.ts & gemini-decision-1)     │
│    Benchmark Evaluation (extends routes/evaluations.ts + future Promptfoo)│
└──────────────────────────────────┬────────────────────────────────────────┘
                                   │ Sandboxed Dispatch
┌──────────────────────────────────▼────────────────────────────────────────┐
│ D. WORKSPACE LAYER (Reused + Deferred Enhancements)                       │
│    Conversations · Uploads · Hybrid RAG (BM25 + vector, in-memory rank)   │
│    Artifacts & Live Preview (EXISTING; Monaco deferred to Stage 4)        │
│    Work Containers: Terminal (xterm) · Browser/Screen (noVNC) · Git       │
│    MCP Tools (EXISTING: @modelcontextprotocol/sdk & client)               │
└──────────────────────────────────┬────────────────────────────────────────┘
                                   │ Persistence & Isolation Boundaries
┌──────────────────────────────────▼────────────────────────────────────────┐
│ E. INFRASTRUCTURE LAYER (₹0-First Local Default)                          │
│    SQLite (better-sqlite3, default) -> optional PostgreSQL + S3 later     │
│    AES-256-GCM encrypted secrets at rest · HttpOnly session cookies       │
│    No Docker socket by default; socket-proxy documented if Work enabled   │
│    Separate dev (.env) and production (.env.production) configs           │
└───────────────────────────────────────────────────────────────────────────┘
```

---

## 4. Reused vs. Deferred Decisions

| Layer | Reused Directly from Libre WebUI v0.47.0 | Planned Extension (Stage 1+) | Explicitly Avoided / Rejected |
| --- | --- | --- | --- |
| UI & Navigation | Full `frontend/src/` chat, sidebar, themes, i18n, settings, artifact panels | Branding config only until explicit UI design stage | Rebuilding chat UI; installing LibreChat or Open WebUI |
| Provider Plugins | `plugins/gemini.json`, `plugins/openai.json`, `pluginService.ts` | `plugins/nvidia.json` (Stage 1), key rotation/cooldown adapter (Stage 2) | LiteLLM proxy runtime (Python/Rust duplication) |
| Routing & Evals | `routes/decisions.ts`, `routes/evaluations.ts`, `routes/costs.ts` | Heuristic task-focus ratings, multi-key failover, Promptfoo CLI evals | Verbatim code copy from unlicensed `Sasivan/Mioai` |
| Tools & Agents | `@modelcontextprotocol/*`, `@strands-agents/*`, `toolGatewayService.ts` | Scoped custom workspace tools & human-in-the-loop approvals | Unrestricted host shell execution |
| Artifacts & Code | `artifact-runtime/`, `react-syntax-highlighter`, Mermaid, KaTeX, Three, D3 | Optional `monaco-editor` (MIT) in Canvas stage | Heavy bundled desktop IDEs |
| Data & Storage | `better-sqlite3` local-first DB in `DATA_DIR=./data` | Optional Postgres/Redis/S3 only when multi-replica needed | Paid managed databases or cloud vector SaaS |

---

## 5. Upstream Integration & Merge Strategy

1. **Fork/Upstream Remote Pattern:**
   - `origin` → new private/public workspace repository (never `Sasivan/Mioai`).
   - `upstream` → `https://github.com/libre-webui/libre-webui.git` (read-only fetch remote).
2. **Branch Strategy:**
   - `main` → tracks clean upstream release baseline (`v0.47.0` tag / `686b7ee98f1830c1c61d3c714f832732411e38b5`).
   - `dev` → active Stage 0+ development branch created from `main`.
   - `feat/stage-N-*` → short-lived stage branches merged via PR/review after each stage gate.
3. **Patch Isolation Rules:**
   - Place new docs under `docs/`.
   - Place new provider manifests in `plugins/` (e.g., `plugins/nvidia.json` in Stage 1).
   - Isolate future routing/key-pool logic in dedicated modules under `backend/src/services/gateway/` so upstream diffs remain minimal and reviewable.
   - Avoid modifying upstream React components unless required by a future approved UI design stage.
4. **Upgrade Cadence:**
   - Track Libre WebUI releases via `git fetch upstream --tags`.
   - Review `CHANGELOG.md` and `SECURITY.md` before merging new release tags onto a staging branch (`git merge --no-ff vX.Y.Z`).
   - Re-run `npm run test:package` and Stage 0 smoke verification after every upstream merge.

---

## 6. Verification Scope & Distinction

- **Verified via live GitHub API & raw file inspection (`2026-12-28`):** Exact release tag (`v0.47.0`), commit SHA (`686b7ee98f1830c1c61d3c714f832732411e38b5`), Apache-2.0 license, directory layout, `backend/package.json` & `frontend/package.json` dependency lists, `plugins/gemini.json`, `plugins/openai.json`, `backend/.env.example`, and `docker-compose.socket-proxy.yml`.
- **Verified in `Sasivan/Mioai` (`c4de099419b8562d3c1bd04e6b1dce9c81f522bd`):** Repository tree, `README.md`, `package.json`, exported symbols of `src/router.mjs` and `src/ratings.mjs`, and absence of a `LICENSE` file (`HTTP 404`).
- **Pending Local / Docker Execution (not run inside this single-SPA container):** Full `libre-webui` clone, `npm install`, Docker Compose boot, first-run administrator creation, SQLite write/reload persistence check, and live end-to-end chat smoke test.
