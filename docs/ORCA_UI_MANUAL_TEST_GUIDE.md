# ORCA UI Manual Acceptance Test Guide

**Audit Role:** ORCA  
**Purpose:** Exact route map, control locations, and step-by-step manual browser checks for verifying all UI surfaces on the target Windows host (`C:\sasivan\Miochat`) once Defects `ORCA-DEF-001`..`ORCA-DEF-015` are resolved and a local dev/prod server is running.  
**Automated Browser Status in Container:** **BLOCKED** (`npx playwright test` failed due to managed Vite lock on port `5173` and container cache restrictions; UI controls documented below were verified directly from React source files in `frontend/src/`).

---

## 1. Exact Route Inventory (`frontend/src/App.tsx:746–809`)

| Route Path | Component / Page | Auth / Feature Guard | How to Reach in UI |
| --- | --- | --- | --- |
| `/` | `HomePage` | Authenticated (`hasWorkspaceAccess`) | Default landing route / Home icon |
| `/chat` & `/c/:sessionId` | `ChatPage` | Authenticated | Sidebar chat list or **New Chat** (`Cmd/Ctrl + Shift + O`) |
| `/personas` | `PersonasPage` | Authenticated | Left sidebar navigation |
| `/gallery` | `GalleryPage` | Authenticated | Left sidebar navigation (generated images/media) |
| `/notes` | `NotesPage` | Authenticated | Left sidebar navigation |
| `/calendar` | `CalendarPage` | Authenticated | Left sidebar navigation |
| `/automations` | `AutomationsPage` | Authenticated | Left sidebar navigation (webhooks & scheduled runs) |
| `/agents` | `AgentsPage` (Agents & Runs tabs) | Authenticated | Left sidebar navigation |
| `/workflows` | `AgentsPage` (opens directly on `Workflows` tab) | Authenticated | Left sidebar / direct URL `/workflows` |
| `/channels` | `ChannelsPage` | Authenticated | Left sidebar navigation |
| `/work` & `/work/:taskId` | `WorkPage` | `ProtectedRoute requireWork` | Sidebar **Work** or `Cmd/Ctrl + Shift + U` (requires Docker) |
| `/strands` | `StrandsPage` | `ProtectedRoute requireStrands` | Sidebar (when Strands enabled) |
| `/artifacts` | `ArtifactDemoPage` | Authenticated | Direct URL `/artifacts` |
| `/evaluations` | `EvaluationsPage` | Authenticated | Left sidebar navigation |
| `/usage` | `PluginUsagePage` | `ProtectedRoute requireAdmin` | Admin-only sidebar link |
| `/system` | `SystemPage` | `ProtectedRoute requireAdmin` | Admin-only sidebar link (gateway health, dependencies) |
| `/users` | `UserManagementPage` | `ProtectedRoute requireAdmin` | Admin-only route |

---

## 2. Settings Modal Tabs (`Cmd/Ctrl + ,` — `frontend/src/components/SettingsModal.tsx:1713–1825`)

Grouped into 4–5 navigation sections with live search box (`#settings-search`):

1. **General:**
   - `appearance` (**Appearance**) — Light/Dark/System theme, accent colors, Wide Mode (`data-layout="wide"`), auto-open artifacts, haptics, username display, follow-up suggestions.
   - `data` (**Data**) — JSON backup Export, Archive Import with preflight & merge strategy, Clear All History.
   - `sessions` (**Sessions**) — Active login devices/sessions & revoke controls.
   - `notifications` (**Notifications**) — Notification & Web Push preferences.
   - `api-keys` (**API Keys**) — Personal scoped bearer API tokens.
   - `shortcuts` (**Shortcuts**) — Keyboard shortcut reference (`?` shortcut).
   - `about` (**About**) — Version (`0.47.0`) and license metadata.
2. **Chat:**
   - `models` (**Models**) — Default chat model selector, system prompt editor, auto-title task model, vision model override.
   - `model-manager` (**Ollama Models**) — Pull/update/delete Ollama models (disabled when `ollamaEnabled === false`).
   - `generation` (**Generation**) — `Global` vs `Model` scope toggle, temperature/top_p/seed/context parameters, embedding defaults.
   - `documents` (**Documents**) — RAG embedding config, chunk size/overlap, **Regenerate Embeddings** action.
   - `prompts` (**Prompts**) — Slash-command prompt library & version rollback.
   - `skills` (**Skills**) — `SKILL.md` library, bundle files & version rollback.
3. **Speech & Images:**
   - `tts` (**Text-to-Speech**) — Provider/model/voice, cloned Voice Profiles, **Test TTS** playback button.
   - `image-gen` (**Image Generation**) — Image plugin/model, resolution size, quality & style.
4. **Connections:**
   - `plugins` (**Plugins / Providers**) — Provider list, search input, API key save/delete (masked by default), Activate/Deactivate toggle, Refresh Discovered Models, Export JSON, Upload `.json`/`.zip`, Paste JSON *(Admin-only for install/upload/delete)*.
   - `tools` (**Tools**) — Built-in tool inventory, MCP server registration, tool approval rules.
   - `search` *(Admin-only)* — SearXNG / Web Search configuration.
5. **Administration *(Admin-only)*:**
   - `users` (**User Management**) — Create/edit/deactivate accounts & roles.

---

## 3. Manual Walkthrough Checklists (Run on Target Host)

### A. Multi-Provider Configuration & Isolation Test
1. Sign in as **Admin**, open Settings (`Cmd/Ctrl + ,`) → **Connections → Plugins**.
2. Search for `OpenAI` and `Anthropic`, expand API Key drawer on each, enter **test/invalid dummy keys** (do not spend quota) or valid scoped keys, click **Save**.
3. Verify secret input remains masked by default (`Eye`/`EyeOff` toggle works), status updates to Key Configured, and SQLite does not expose keys in Network responses (`has_api_key: true`).
4. Sign out and sign in as a second non-admin user (**User B**); open Settings → **Plugins** and verify User B does **not** see User A's keys configured, and cannot view admin Upload/Delete buttons.

### B. Chat Composer: Compare Mode vs. Multi-Model Fusion
Locate controls inside `ChatInput.tsx` (at `/chat`):
1. **Side-by-Side Model Compare (`[data-testid="composer-menu-compare"]`):**
   - Click the **`+` Attach / Tools menu** on the bottom-left of the composer → select **Compare models** → check 2+ models → enter prompt → submit.
   - *Expected:* Parallel candidate columns stream/render cleanly in chat; per-candidate cancel stops individual generation; invalid model selection returns inline error before persisting.
2. **Multi-Model Fusion (`[data-testid="open-fusion-button"]` — Layers icon):**
   - Click the **Layers (`Fusion`) icon** in the composer toolbar (hidden on private chats or decision models).
   - *Expected with current codebase (`ORCA-DEF-001`):* With `FUSION_ENABLED=true`, modal opens but **Model Registry shows 0 models** (or fails estimate with `UNKNOWN_MODEL`) because `defaultFusionService` is unwired.
   - *Expected once Gemini fixes `ORCA-DEF-001` & `ORCA-DEF-002`:* Select 2–5 proposer models + synthesizer model → click **Estimate Request Count** → verify N+1 quota warning & `Unknown cost` disclaimer → check **Explicit Opt-In + Confirm Quota** → click **Execute Fusion** → verify mid-flight **Cancel** works and individual proposer drafts + disagreement comparison render separately from synthesis.

### C. Agents, Workflows & Approvals (`/agents` and `/workflows`)
1. Open `/agents` → click **New Agent (`[data-testid="create-agent-button"]`)**, configure name, permission mode (`restricted` / `auto_safe` / `ask`), allowed tools, and bound skill.
2. Launch from `/agents` (`Run`) or inside `/chat` via **ChatAgentLauncher**; trigger a mutating tool in `ask` mode → verify **Approval Banner** appears (`Approve once`, `Allow session`, `Always allow`, `Deny`).
3. Switch to **Workflows** (`/workflows`) → create a 2-step workflow (`tool` or `agent` + `condition` step).
   - *Negative Test (`ORCA-DEF-006`):* Point Step A `nextStepId` → Step B and Step B `nextStepId` → Step A and inspect validation feedback (`WorkflowModal` claims `"Workflow definition is valid DAG"` without static cycle check; runtime stops at 48 steps).

### D. Evaluations & Harness (`/evaluations`)
1. Open `/evaluations` and inspect all 5 tabs (`evaluations-tab-arena`, `leaderboard`, `sets`, `feedback`, `harness`).
2. Under **Harness** (`EvaluationHarnessPanel`), inspect **Promptfoo CLI Status** (shows `Optional / Unavailable` cleanly without breaking the UI if binary absent) and click **Run Simulated Benchmark** → verify run persists in history table with redacted prompt digests (`sha256:...`).
3. Select 2 completed runs → click **Compare Runs** → verify quality/routing/fallback deltas render.

### E. System, Backup/Restore, Theme, RTL & Command Palette
1. Press `Cmd/Ctrl + K` to open `CommandPalette` — test navigation across pages and settings tabs.
2. Press `Cmd/Ctrl + D` to toggle Dark/Light mode; in Settings → **Appearance**, toggle **Wide Mode** and switch language to Arabic (`ar`) to verify RTL layout alignment (`dir="rtl"` toast position & tab arrow-key inversion).
3. In Settings → **Data**, click **Export Data**, verify downloaded JSON archive (no plaintext API keys), then run **Import** preflight check.
4. Visit `/artifacts` (`ArtifactDemoPage`) and verify sandboxed `<iframe src="/api/artifacts/sandbox">` isolates scripts with `sandbox="allow-scripts allow-forms allow-modals allow-pointer-lock allow-downloads"` and strict CSP (`default-src 'none'`).
