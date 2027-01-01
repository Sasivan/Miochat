# Stage 2 Final Report — Chat Experience, Insight Workspace, and Composer Refinement

**Project:** Libre WebUI / Miochat (`v0.47.0`, Apache-2.0)  
**Target Scope:** Chat UI, composer popups, live inline execution visibility, Insight workspace, Workspace `+` menu, and backend architecture transparency  
**Prerequisite Stage:** Stage 2 Prompt 2 (`docs/STAGE_2_PROMPT_2_FUSION_QUALITY_WORKSPACE_REPORT.md`) — preserved intact without rebuilding backend orchestration  
**Budget constraint:** Strict ₹0 (zero paid APIs, hosted services, Langfuse/Phoenix/Promptfoo servers, or extra sidecars)  
**Deployment status:** Code and offline verification complete in the Linux sandbox. All live deployment, live provider inference, Workspace execution, runtime installation, and browser E2E checks remain explicitly **DEFERRED**.

---

## 1. Executive Summary

This refinement brings Libre WebUI's chat experience, composer popups, and right-side Insight workspace in line with the supplied visual references while reusing the existing Stage 2 backend architecture (`UnifiedChatOrchestrator`, durable request lifecycle, provider registry, streaming gateway, quality intelligence store, and Libre Workspace runtime). No competing chat engine, router, gateway, or Workspace runtime was added.

- Removed redundant top-right header controls (`header-workspace-button`, `header-insight-button`, and standalone `SlidersHorizontal` Chat Controls triggers) and consolidated session instructions + advanced numeric generation parameters behind `CapabilitiesPopover`.
- Removed the standalone floating `ChatProgressStatus` bar between `ChatMessages` and `ChatInput`, replacing it with a single compact expandable inline execution toggle inside each assistant response (with live 500ms elapsed timer while active that freezes at `finishedAt` on completion).
- Kept ordinary chat turns compact with no coding, workspace, or setup stages.
- Updated the Insight workspace header to a compact `+` (`Plus`) tool menu backed strictly by backend `fusionApi.getWorkspaceToolchains()` (`platform` and `tools.bash.installed`) with zero `navigator.userAgent` usage.
- Added `Workspace | Project | All` history filtering inside the Insight `History` tab and a collapsible `Architecture & references` section separating deployed components (`integrated` / `native`) from reference-only or unavailable external projects (`reference_only` / `unavailable`).
- Made `CapabilitiesPopover` mode-aware across Direct, Auto, Decision, and Fusion, honestly disabling Web Search with an explicit reason in Decision and Fusion where the backend does not support `webSearch`.
- Synced all newly introduced i18n keys across all 25 locale files under `frontend/src/i18n/locales/`.

---

## 2. Reference Image Alignment

> **Attachment count note:** The prompt referenced "five supplied images". In this session, **3 combined reference image attachments** were present (covering the toolbar/`+` menu strip, the main chat + Insight + Auto/Decision/Fusion triptych, and the compact `"hy"` greeting + image-to-Python inline timeline + dense Insight layout).

| Reference Area | Implemented Behavior |
| --- | --- |
| Main chat cleanliness & composer | Removed redundant header buttons and standalone floating execution bar; slim session header appears only when `currentSession?.isPrivate` or `currentSession.settings?.forkedFrom` is set. |
| Compact ordinary chat (`"hy"`) | Single-line inline expandable toggle (mode badge, status/Thinking label, actual model, elapsed time, chevron); coding, setup, and workspace stages are suppressed. |
| Auto / Decision / Fusion inline execution | Distinct mode-specific expanded timelines inside `ChatProgressStatus`: Auto routing/execution steps, Decision supervisor classification/fallback plan, and Fusion proposer cards with independent status and partial synthesis disclosure. |
| Insight `+` tool menu | Compact `Plus` button (`insight-plus-menu-trigger`) opening `insight-plus-menu` with backend-verified terminal options, `New Browser Tab`, `New Markdown`, `Files`, `Agent Session History`, and truthfully disabled `New Mobile Emulator` / `Choose Emulator Device...` (`Unavailable`). |
| History scope filters | `Workspace | Project | All` tabs (`history-filter-workspace`, `history-filter-project`, `history-filter-all`) inside the `History` tab powered by `filterInsightHistory`. |
| Architecture transparency | Collapsible `Architecture & references` section (`insight-architecture-section`) clearly labeling deployed layers vs reference-only/unavailable external systems. |

Static layout review previews for Auto, Decision, and Fusion inline execution states are saved at:

- **`docs/previews/stage2-mode-execution-previews.html`** — explicitly labeled **DESIGN PREVIEW ONLY** (static illustrative fixture data, not live backend telemetry, scores, tokens, or inference output).

---

## 3. Files Changed

### Frontend Application Files
1. `frontend/src/components/ChatControlsPanel.tsx` — Renamed System Prompt heading to `chat.controls.sessionInstructions` and collapsed all 8 numeric generation parameters inside `<details data-testid='chat-controls-advanced-section'>` (`chat.controls.advancedGenerationSettings`), preserving per-chat persistence and empty-inherits-global behavior.
2. `frontend/src/components/chat/insightActivity.ts` — Added `'architecture'` to `InsightSectionId` and `INSIGHT_SECTION_ORDER`; exported `HistoryFilterScope`, `ArchitectureStatus`, `ArchitectureMappingEntry`, `ARCHITECTURE_MAPPING` (12 deployed components marked `integrated` or `native`), `OPEN_SOURCE_REFERENCES` (6 entries marked `reference_only` or `unavailable`), `filterInsightHistory()`, `scope: 'workspace' | 'project'` on `InsightHistoryEntry`, `requestId`, and `nowMs` / `startedAtMs` live ticking timer support that freezes at `execution.finishedAt`. Expanded history slice to recent 12 turns / 20 entries.
3. `frontend/src/components/chat/ChatProgressStatus.tsx` — Added `startedAtMs` and `inline` props, 500ms live `useEffect` interval active only while `activeNow` is true, compact ordinary-chat inline toggle, and mode-specific expanded timelines for Direct, Auto, Decision, and Fusion (independent proposer states, partial synthesis disclosure, Request ID / TTFT / 1K–5K usage header).
4. `frontend/src/components/ChatMessage.tsx` — Added optional `inlineActivity` prop rendering `<ChatProgressStatus {...inlineActivity} inline />` directly inside the assistant message above Thinking/Content.
5. `frontend/src/components/ChatMessages.tsx` — Added optional `liveExecutionActivity` prop passing activity to the streaming or last assistant message (or rendering at the end of the thread only when no assistant message exists yet).
6. `frontend/src/components/MessageBranch.tsx` — Added optional `inlineActivity` prop forwarding it to the active/streaming variant.
7. `frontend/src/pages/ChatPage.tsx` — Removed redundant header buttons (`header-workspace-button`, `header-insight-button`, top-right `SlidersHorizontal` Chat Controls triggers) and standalone floating `<ChatProgressStatus />` bar; added `requestStartedAtMs` tracking passed to `ChatMessages` and `InsightWorkspacePanel`; added `libre:open-chat-controls` window event listener toggling `controlsOpen`.
8. `frontend/src/components/chat/InsightWorkspacePanel.tsx` — Replaced `Wrench` dropdown with `+` menu (`insight-plus-menu-trigger` / `insight-plus-menu`), removed all `navigator.userAgent` usage, fetched `fusionApi.getWorkspaceToolchains()` once on open (fixed to read `res.data` directly), added 500ms live `nowMs` interval while `open && panelActiveNow`, added `requestId` display in Overview (`data-testid='insight-elapsed'` with `tabular-nums`), added collapsible `Architecture & references` section (`data-testid='insight-architecture-section'`), and added `Workspace | Project | All` history filter tabs (`data-testid={`history-filter-${scope}`}`).
9. `frontend/src/components/composer/CapabilitiesPopover.tsx` — Added `executionMode` (`'direct' | 'auto' | 'decision' | 'fusion'`, default `'direct'`) and `webSearchDisabledReason`; hid unsupported direct Thinking/Ask-Agent-Manual/Tools controls in Decision and Fusion modes with `capabilities-mode-note`; disabled Web Search with `capabilities-web-search-reason` when unsupported; added `"Session Instructions & Advanced Settings"` button (`capabilities-open-session-settings`) dispatching `libre:open-chat-controls`.
10. `frontend/src/components/ChatInput.tsx` — Passed `executionMode`, `webSearchAvailable={webSearchOffered && !isSupervisorMode}`, and `webSearchDisabledReason` (`chat.composer.webSearchUnsupportedDecision` / `chat.composer.webSearchUnsupportedFusion`) to `CapabilitiesPopover`.

### Localization (All 25 Locales)
11. `frontend/src/i18n/locales/*.json` (25 files) — Synced all 30 new keys across `chat.controls.*`, `chat.composer.*`, `chat.insight.labels.requestId`, `chat.insight.sections.architecture`, `chat.insight.architecture*`, `chat.insight.historyFilter*`, and `chat.insight.toolMenu.*`.

### Tests & Design Previews
12. `frontend/src/components/chat/insightUiRefinement.test.ts` — Added 9 focused regression tests (timer ticking/freezing, ordinary chat compactness, history scope filtering, `formatTokenThreshold` honesty, architecture mapping distinction, `ChatPage` cleanup, `InsightWorkspacePanel` backend-only shell check & filters, `CapabilitiesPopover` mode awareness, and 25-locale parity) and registered in `frontend/package.json`.
13. `docs/previews/stage2-mode-execution-previews.html` — Static **DESIGN PREVIEW ONLY** HTML fixture for Auto, Decision, and Fusion inline states.

---

## 4. Key Behavioral Decisions & Honesty Guarantees

### 4.1 Header Consolidation & Chat Controls
- Top-right `header-workspace-button`, `header-insight-button`, and standalone `SlidersHorizontal` controls buttons are removed from both the welcome screen and active chat header.
- System prompt is now labeled as **Session Instructions** inside `ChatControlsPanel`, accessible from `CapabilitiesPopover` via the `libre:open-chat-controls` event.
- All 8 numeric generation parameters remain persisted per chat (empty inherits global) inside a collapsible Advanced Generation Settings disclosure.

### 4.2 Inline Execution Activity & Live Elapsed Timer
- One expandable `<ChatProgressStatus inline />` lives inside each assistant response instead of a floating bar above the composer.
- A 500ms interval ticks `nowMs` strictly while `activeNow` is true and clears immediately on completion so elapsed time freezes at `execution.finishedAt`.
- Ordinary chat requests suppress coding, workspace, and setup stages and render a compact single-line toggle.
- Missing token counts return `null` via `formatTokenThreshold()`; when available, real counts are bucketed at `<1K tok`, `1K+ tok`, and `5K+ tok`.

### 4.3 Mode-Aware Capabilities & Honest Web Search Wiring
Backend inspection confirmed:
- `backend/src/routes/chat.ts` supports `webSearch === true` (**Direct** and **Auto**).
- `backend/src/routes/fusion.ts` and `backend/src/services/gateway/supervisor.ts` have **no** `webSearch` support (**Decision** and **Fusion**).

Accordingly, `CapabilitiesPopover` explicitly disables Web Search with a visible reason in Decision and Fusion modes rather than leaving the toggle active while silently ignored.

### 4.4 Insight `+` Menu & Host Shell Detection
- Zero `navigator.userAgent` usage remains anywhere in `InsightWorkspacePanel.tsx`.
- Terminal options are derived strictly from backend `fusionApi.getWorkspaceToolchains()` (`res.data.platform` and `res.data.tools.bash.installed`):
  - `win32`: PowerShell, CMD Prompt, Git Bash (only when installed/reported).
  - `linux` / `darwin`: Bash (when reported installed).
  - Unknown / unreachable backend: `New Terminal (Unverified)`.
- Mobile emulator entries (`New Mobile Emulator`, `Choose Emulator Device...`) are rendered as truthfully disabled (`Unavailable`).

### 4.5 Architecture & Open-Source References Table

| Status | Components |
| --- | --- |
| **Integrated** | Libre WebUI React frontend, SQLite (solo) / PostgreSQL (team) repositories, Durable SSE / WebSocket event gateway, Libre Workspace runtime |
| **Native Miochat** | TypeScript classification pipeline, hybrid automatic router, bounded Decision Supervisor, two-proposer Fusion pipeline, Node.js/TypeScript provider gateway, `UnifiedChatOrchestrator` with Zod contracts, encrypted feedback & quality store, offline eval dataset suite |
| **Reference only** | RouteLLM, vLLM Semantic Router, OpenFusion, LangGraph, Promptfoo |
| **Unavailable / Not deployed** | Langfuse / LiteLLM / Portkey / Phoenix (zero external telemetry by design) |

---

## 5. Verification Results

| Check | Status | Details |
| --- | --- | --- |
| `node --import tsx --test src/components/chat/insightUiRefinement.test.ts` (via `npm exec --workspace=frontend`) | **PASS** | `9/9` passed (`0` fail, `0` skipped) |
| `npm run test:unit --workspace=frontend` | **PASS** | `367/367` passed (`0` fail, `0` skipped) |
| `npm run type-check --workspace=frontend` | **PASS** | Zero errors (run prior to Prettier formatting; final build verified via `compile_applet` + `lint_applet`) |
| `npm run type-check --workspace=backend` | **PASS** | Zero errors |
| `npm run lint:backend` | **PASS** | `0` errors, `0` warnings |
| `node --test scripts/test-stage2-prompt2-fusion-quality.mjs` | **PASS** | `12/12` passed |
| Prettier check on 11 touched frontend source/test files | **PASS** | All matched files use Prettier code style |
| `compile_applet` | **PASS** | Build succeeded |
| `lint_applet` | **PASS** | `0` errors, `6` pre-existing warnings (`ChatWorkspaceDrawer.tsx`, `ChatPage.tsx`) |
| `npm run format:check` (whole repo) | **NOT RUN** | Checked only the 11 touched frontend TS/TSX files to avoid unrelated churn |
| `npm run test:package` | **NOT RUN** | Requires PostgreSQL/PGVector, Redis, MinIO not available in sandbox |
| Live provider inference | **DEFERRED** | Explicitly deferred (`₹0` / Section 18) |
| Live Workspace project execution & runtime installs | **DEFERRED** | Explicitly deferred (Section 18) |
| Windows 11 host verification (PowerShell / CMD / Git Bash) | **DEFERRED** | Sandbox runs Linux only; live host verification deferred |
| Browser E2E screenshots against deployed service | **DEFERRED** | Explicitly deferred (Section 18) |
| Git commit / push | **NOT RUN** | Not authorized; no git repository in sandbox |

---

## 6. Deferred Live Deployment Checks (Section 18)

The following items were intentionally **not executed** per deployment deferral instructions and must be marked **DEFERRED** (never PASS):

- Starting a live Libre Workspace project or modifying `WORK_EXECUTION_ENABLED` / `WORK_ISOLATION_MODE`
- Running actual user projects in Python, Node.js, Java, C, C++, Go, or Rust
- Installing language runtimes, Python/Node packages, Docker, PostgreSQL, or Redis
- Running live provider inference (local Ollama or remote plugins)
- Executing browser E2E tests against a deployed service
- Modifying the Windows Work host

---

## 7. Acceptance Checklist (27 Items)

> Items verifiable through static code review, unit tests, Prettier, lint, and build checks in the Linux sandbox are marked `[x]`. Items requiring live deployment, live providers, Windows host execution, or browser E2E screenshots are left `[ ]` with their exact reason.

### UI & Layout Refinement
- [x] **1.** System-prompt box above the conversation removed; instructions consolidated into `ChatControlsPanel` as Session Instructions.
- [x] **2.** Redundant top-right header buttons (`header-workspace-button`, `header-insight-button`, `SlidersHorizontal`) removed from welcome and active chat views.
- [x] **3.** Slim session header retained only for private or forked chats.
- [x] **4.** Standalone floating `ChatProgressStatus` bar removed from between `ChatMessages` and `ChatInput`.
- [x] **5.** One compact expandable inline activity toggle rendered inside each assistant response (`ChatMessage` / `MessageBranch` / `ChatMessages`).
- [x] **6.** Ordinary chat turns suppress coding, workspace, and setup stages (`isOrdinaryChat`).
- [x] **7.** All 8 numeric generation parameters remain accessible inside a collapsible disclosure in `ChatControlsPanel` with empty-inherits-global persistence.
- [x] **8.** Distinct mode-specific expanded activity layouts implemented for Direct, Auto, Decision, and Fusion (independent proposer status and partial synthesis disclosure).
- [x] **9.** Live 500ms elapsed timer ticks while active and freezes cleanly at `execution.finishedAt` on completion.
- [x] **10.** Real `requestId`, TTFT, and 1K/5K token buckets surfaced without fabricating missing values (`formatTokenThreshold` returns `null` when unavailable).

### Insight Workspace & `+` Tool Menu
- [x] **11.** Persistent right-side Insight workspace header updated to compact `+` (`Plus`) tool menu (`insight-plus-menu-trigger` / `insight-plus-menu`).
- [x] **12.** Zero `navigator.userAgent` usage remains in `InsightWorkspacePanel.tsx`; shell entries derive strictly from `fusionApi.getWorkspaceToolchains()`.
- [x] **13.** `fusionApi.getWorkspaceToolchains()` response shape fixed to read `res.data` directly.
- [x] **14.** Mobile emulator entries (`New Mobile Emulator`, `Choose Emulator Device...`) are truthfully disabled as `Unavailable`.
- [x] **15.** `History` tab includes `Workspace | Project | All` scope filter tabs backed by `filterInsightHistory`.
- [x] **16.** Collapsible `Architecture & references` section distinguishes `integrated` / `native` components from `reference_only` and `unavailable` external tools (Langfuse/LiteLLM/Portkey/Phoenix marked `unavailable`).

### Mode-Aware Composer & Localization
- [x] **17.** `CapabilitiesPopover` adapts to Direct, Auto, Decision, and Fusion modes (`executionMode` prop).
- [x] **18.** Web Search is enabled only for modes with backend support (Direct/Auto) and explicitly disabled with visible reason for Decision and Fusion.
- [x] **19.** `CapabilitiesPopover` provides a button (`capabilities-open-session-settings`) opening `ChatControlsPanel` via `libre:open-chat-controls`.
- [x] **20.** All 25 locale files under `frontend/src/i18n/locales/` contain all newly added keys in parity (verified by unit test).

### Previews, Regression Tests & Build
- [x] **21.** Static HTML design previews saved at `docs/previews/stage2-mode-execution-previews.html` and clearly labeled **DESIGN PREVIEW ONLY**.
- [x] **22.** Focused regression test suite (`insightUiRefinement.test.ts`, 9/9) registered in `frontend/package.json` and passing; full frontend unit suite passes (`367/367`).
- [x] **23.** `compile_applet` and `lint_applet` pass with 0 errors (6 pre-existing warnings noted); Stage 2 Prompt 2 backend test suite passes (`12/12`).

### Deferred Live Deployment & Host Checks
- [ ] **24.** Live provider inference verified end-to-end across Direct, Auto, Decision, and Fusion — **DEFERRED** (Section 18 / strict ₹0 constraint; no live providers configured in sandbox).
- [ ] **25.** Automatic Workspace project creation, dependency installation, and execution (Python/Node/Java/C/C++/Go/Rust) verified live — **DEFERRED** (Section 18; `WORK_EXECUTION_ENABLED` not enabled and runtimes not installed).
- [ ] **26.** Windows 11 host shell detection (PowerShell / CMD Prompt / Git Bash) verified on real host — **DEFERRED** (sandbox is Linux only; Windows host checks deferred).
- [ ] **27.** Live browser E2E checks and screenshots against a deployed service (plus reference-image parity check against all five referenced images; only 3 combined attachments were available in this session) — **DEFERRED** (Section 18; browser E2E against deployed service not executed).
