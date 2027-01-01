# Chat Composer & Routing UX Redesign Report

**Project:** Libre WebUI / Miochat (v0.47.0)  
**Target Repository:** `C:\sasivan\Miochat`  
**Baseline Commit:** `34ab1d451ee826e55ded81f423cd6c3c665e0bdf`  
**Execution Environment:** Linux sandbox (`/app/applet`, Node v22.24.0, npm 10.9.9, Python 3.11.2; no Git metadata, no Docker, no Chromium, no Ollama daemon, no paid API keys)  
**External API Spend:** ₹0

---

## 1. Refresh & Network Error Root-Cause Analysis

### Root causes identified
1. **Unchecked startup Ollama health probe:** `frontend/src/hooks/useInitializeApp.ts` called `ollamaApi.checkHealth()` before `loadModels()` and fired `toast.error(t('appInitialization.ollamaUnavailable'))` on any failure without toast deduplication, misreporting backend network errors as Ollama being offline.
2. **Duplicate initial model discovery:** The `plugins` effect inside `useInitializeApp.ts` fired `loadModels()` immediately after startup's `Promise.all([loadModels(), loadSessions(), loadPlugins()])`.
3. **Overlapping post-login health check:** `frontend/src/store/authStore.ts` triggered a redundant `ollamaApi.checkHealth()` call after sign-in.
4. **Missing in-flight deduplication and toast IDs:** `useChatStore.loadModels()` and `useChatStore.loadSessions()` lacked in-flight promise deduplication; `loadSessions()` emitted repeated unkeyed `Network Error` toasts.

### Fixes implemented
- Added `ollamaApi.checkBackendLive()` (`GET /health/live`, 6s timeout) and added a 6s timeout to `ollamaApi.checkHealth()` in `frontend/src/utils/api/modelApi.ts`.
- Added in-flight promise deduplication (`inFlightLoadModels`, `inFlightLoadSessions`, `inFlightRetryOllama`) and dedicated toast IDs (`modelCatalogErrorToastId`, `sessionLoadErrorToastId`, `ollamaStatusToastId`, `backendConnectionToastId`) in `frontend/src/store/chatStore.ts`, preserving the `modelCatalogErrorToastId` contract asserted by `frontend/e2e/model-load-errors.spec.ts`.
- Separated health states: `backendStatus`, `ollamaStatus`, `ollamaError`, and `providerDiscoveryError`. Ollama offline never disables or hides independent provider models.
- Added independent `retryOllama()` action exposed via a quiet **Retry Ollama** button inside the `Models` and `Auto` tabs when Ollama is offline.
- Removed the redundant `ollamaApi.checkHealth()` call and unused imports (`ollamaApi`, `isDemoMode`) from `frontend/src/store/authStore.ts`.
- Added `lastPluginsSigRef` deduplication and calmer polling/focus backoff in `frontend/src/hooks/useInitializeApp.ts`.

---

## 2. Compact Composer & Top Attachment Row

- **Unified compact layout** implemented in both active sessions (`frontend/src/components/ChatInput.tsx`) and the Welcome screen (`frontend/src/pages/ChatPage.tsx`).
- **Toolbar order:** `[Attach] ... [Mode & Model] [Capabilities] [Send / Stop]`, removing scattered toolbar controls (`ThinkingSelector`, standalone Web Search pill, standalone `ComposerToolsMenu`, standalone `ChatAgentLauncher`, permanent `Workspace` toggle/drawer buttons, `<select>` execution mode, `open-fusion-button`, duplicate desktop/mobile `ModelSelector`).
- **Attachment placement:** `frontend/src/components/composer/ComposerAttachments.tsx` renders a compact horizontal wrapping row **above the message input inside `[data-composer-box]`**, completely hidden when empty. Each item displays a compact thumbnail or file icon, truncated name, type/size metadata, and remove `×` button.
- **Clipboard & drag-drop support:** `frontend/src/components/composer/composerAttachments.ts` provides `collectFilesFromClipboard`, `collectFilesFromDrop`, and `processAttachmentFiles`, wired via `onPaste`, `onDragOver`, `onDragLeave`, and `onDrop` on both composers. Enforces existing limits (`MAX_COMPOSER_IMAGES = 10`, `MAX_COMPOSER_IMAGE_BYTES = 10 MB`, supported MIME types `image/png`, `image/jpeg`, `image/gif`, `image/webp`, plus document files).
- **External media consent preserved:** Explicit opt-in consent banner renders whenever attached images route to non-local or multi-model targets.
- **Welcome screen starter cards:** Added four compact optional cards (`Code a Project`, `Analyze Image`, `Web Research`, `General Chat`) that configure composer mode/behavior cleanly without crowding the screen.

---

## 3. Unified Mode & Model Popup

Created `frontend/src/components/composer/UnifiedModeModelSelector.tsx` with **4 tabs only: `Auto | Decision | Fusion | Models`** (no separate `Direct` mode tab; picking a specific model switches cleanly to manual execution for that model).

- **Auto tab:** Automatic task-aware routing summary, live model/provider pool count, and independent **Retry Ollama** notice when offline.
- **Decision tab:** Connects to existing `fusionApi.getRoles()`, `fusionApi.updateRole('decision_supervisor', ...)`, and `fusionApi.getCatalog()`. Supports Supervisor model (`Auto (best available)` or pinned live deployment), ranked fallback count (`0–3`), task focus (`General`, `Coding`, `Vision`, `Research`), and `Use tools & workspace` toggle.
- **Fusion tab:** Completely replaces the deleted standalone `FusionPanel.tsx`. Connects to existing `fusionApi.getAvailability()`, `fusionApi.getCatalog()`, `fusionApi.estimate()`, and `fusionApi.startExecution()`. Includes proposer count stepper and live model checklist, synthesis model, optional judge model, router policy, `Show individual results` toggle, explicit **Estimate**, explicit opt-in checkbox, and **Run Fusion** button. Opening or configuring Fusion never launches parallel requests automatically. Still responds to `libre:open-fusion` events by opening directly on the `fusion` tab.
- **Models tab:** Live provider sidebar + search input + radio list using discovered deployments only (no hardcoded models), quiet capability labels derived from real catalog/model metadata (`Vision`, `Reasoning`, `Tools`, `Coding`, `Long`), unavailable labels, and independent **Retry Ollama** button.

---

## 4. Unified Capabilities Popup

Created `frontend/src/components/composer/CapabilitiesPopover.tsx` beside `Mode & Model`:
- **Thinking level:** `Auto`, `Low`, `Medium`, `High`, and `Max` (only when supported by active model; hidden if unsupported).
- **Execution behavior:** `Ask` (reply only; tools/workspace off), `Agent` (tools & workspace on), `Manual` (confirm steps; tools on).
- **Web search:** Server-permissioned toggle showing a quiet note when disabled by server configuration.
- **Optional nested controls:** Compact tool filter (`ComposerToolsMenu`) and custom agent shortcut (`ChatAgentLauncher`) stay neatly inside the popup instead of crowding the main composer bar.

---

## 5. Inline Workspace Execution & Removed Clutter

- **Workspace drawer hidden by default:** Removed automatic `setWorkspaceDrawerOpen(true)` calls from `applyDraftSessionSettings` and `handleSetWorkspaceEnabled` in `frontend/src/pages/ChatPage.tsx`. The only remaining `setWorkspaceDrawerOpen(true)` call is inside the explicit `libre:open-chat-workspace` event listener.
- **Optional quiet header button:** `header-workspace-button` now displays **Open project** and only appears when a session has an attached workspace/project or the drawer is already open.
- **Inline progress card (`ChatProgressStatus.tsx`):** Localized all phase labels (`chat.workspaceInline.*`), added `Creating files` / `Installing dependencies` / `Running code` phases, backup supervisor indicator, optional **Preview** link when `previewUrl` exists, and **Open project** action.
- **Inline result card (`ChatMessage.tsx`):** Upgraded `chat-message-workspace-badge` into a compact bordered card showing execution/preview status, optional **Preview** link, and **Open project** button.
- **Removed `FusionPanel.tsx`:** Deleted `frontend/src/components/chat/FusionPanel.tsx` and verified zero remaining imports or references across `frontend/src`.

---

## 6. Session Persistence Types

Extended `ChatSessionSettings` in both `frontend/src/types/index.ts` and `backend/src/types/index.ts` with optional backwards-compatible fields:
- `executionBehavior?: 'ask' | 'agent' | 'manual'`
- `decisionConfig?: { supervisorPrimaryKey?, maxFallbacks?, taskFocus?, useWorkspace? }`
- `fusionConfig?: { modelKeys?, proposerCount?, synthesisModelKey?, includeSynthesis?, includeJudge?, judgeModelKey?, routingMode?, showIndividualResults? }`

Forwarded `decisionConfig` (`supervisorPrimaryKey`, mapped `requiredCapabilities`) and `fusionConfig` (`workerPoolKeys`, `maxConcurrency`, `includeJudge`, `includeSynthesis`) from `ChatPage.tsx` to `fusionApi.executeDecisionSupervisor` and `fusionApi.executeFusionOrchestration`.

---

## 7. Internationalization (All 25 Locales)

Updated all 25 locale files under `frontend/src/i18n/locales/*.json` with matching keys and interpolation variables for:
- `appInitialization.ollamaOfflineShort`, `appInitialization.providerDiscoveryFailed`, `appInitialization.retryOllama`
- `chat.composer.*`
- `chat.decisionConfig.*`
- `chat.fusionConfig.*`
- `chat.workspaceInline.*`

Zero hardcoded toast strings were introduced (`workTranslations.test.ts` passed inside the 358/358 frontend unit test run).

---

## 8. Files Created, Modified, and Deleted

**Created**
- `frontend/src/components/composer/composerAttachments.ts`
- `frontend/src/components/composer/ComposerAttachments.tsx`
- `frontend/src/components/composer/CapabilitiesPopover.tsx`
- `frontend/src/components/composer/UnifiedModeModelSelector.tsx`
- `scripts/test-chat-ui-redesign.mjs`
- `docs/CHAT_COMPOSER_AND_ROUTING_UX_REPORT.md`

**Modified**
- `frontend/src/types/index.ts`
- `backend/src/types/index.ts`
- `frontend/src/utils/api/modelApi.ts`
- `frontend/src/store/chatStore.ts`
- `frontend/src/store/authStore.ts`
- `frontend/src/hooks/useInitializeApp.ts`
- `frontend/src/components/composer/composerStyles.ts`
- `frontend/src/components/ChatInput.tsx`
- `frontend/src/pages/ChatPage.tsx`
- `frontend/src/components/chat/ChatProgressStatus.tsx`
- `frontend/src/components/ChatMessage.tsx`
- `frontend/src/i18n/locales/*.json` (25 files)

**Deleted**
- `frontend/src/components/chat/FusionPanel.tsx`

---

## 9. Verification Results (Executed in Linux Sandbox)

| Check | Command | Status | Exact Result |
| --- | --- | --- | --- |
| Frontend & backend type-check | `npm run type-check --workspace=frontend && npm run type-check --workspace=backend` | PASS | Exit 0, 0 errors |
| Frontend unit tests (incl. 25-locale parity & toast checks) | `npm run test:unit --workspace=frontend` | PASS | 358 / 358 passed, 0 failed |
| Chat UI redesign regression tests | `node --import tsx --test scripts/test-chat-ui-redesign.mjs` | PASS | 4 / 4 passed, 0 failed |
| Backend build + Stage 1/2/3 & Work isolation/runtime tests | `npm run build:backend && node --test scripts/test-stage3-remote-execution.mjs scripts/test-stage1-universal-intelligence.mjs scripts/test-stage2-unified-chat.mjs scripts/test-stage2-intelligence-router-fusion.mjs scripts/test-s4b-work-isolation.mjs scripts/test-work-preview-proxy.mjs scripts/test-work-runtime.mjs` | PASS | 90 / 90 passed, 0 failed |
| ESLint (frontend + backend) | `npm run lint:frontend && npm run lint:backend` | PASS | Exit 0 (0 errors, 6 pre-existing React Compiler warnings in untouched drawer/page hooks) |
| Applet build & lint | `compile_applet` + `lint_applet` | PASS | Build succeeded and linting completed successfully (0 errors) |
| Formatting | `npx prettier --write` on touched TS/TSX/MJS files | PASS | Formatted cleanly |

---

## 10. Not Run / Blocked in This Environment

- **Chromium Playwright screenshots & live browser E2E (`frontend/e2e/*.spec.ts`):** `BLOCKED` — Chromium/Playwright browser binaries are not installed in this Linux sandbox.
- **Live Ollama / cloud provider inference & image-to-Python-animation E2E:** `NOT RUN` — Ollama is not running and ₹0 external API spend limit applies (no API keys used).
- **Windows-specific verification on `C:\sasivan\Miochat`:** `NOT RUN` — sandbox runs on Linux (`/app/applet`).
- **Git commit / push:** `NOT RUN` — explicitly prohibited and `/app/applet` has no `.git` metadata.
