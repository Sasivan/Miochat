# STAGE 1: UNIVERSAL MODEL INTELLIGENCE AND ROUTING — COMPLETION REPORT

## 1. Objective & Scope

Implemented a provider-independent Universal Model Intelligence and Routing upgrade for Libre WebUI / Miochat reusing the existing gateway, capability intelligence, unified deployment registry, role registry, routing, and supervisor orchestration layers.

**Scope boundaries respected:**
- Stage 1 only (no Stage 2/3 features, no remote code execution, no agent marketplace).
- No parallel model registry or duplicate routing engine created.
- Zero Google-specific routing rules or hardcoded universal default model IDs.
- ₹0 external spend; zero paid API calls; existing `.env`, `backend/data/data.sqlite`, credentials, chat history, and pulled documentation/config preserved untouched.
- No git commit or push performed.

## 2. Root Causes Identified in Audit

1. **Cross-provider false vision rejection in Decision/Fusion:**
   - `plugin.model_capabilities` (read in `fusionBridge.ts`) was never populated by provider discovery.
   - `pluginCatalogMetadata.ts` declared `modalities: ['text', 'vision']` on bundled providers and `deploymentRegistry.ts` added `'image'` to `inputModalities`, yet `fusionBridge.ts` only propagated `'audio'` into `modelIntelligence` and ignored `'vision'`, `'image'`, and `'video'`.
   - `createAuthorizedSupervisorInvoker` checked `capabilities.vision?.supported !== true` instead of `matchesCapability(deployment, 'vision')`, falsely throwing `422 unsupported_modality` on non-local vision-capable providers.
   - Ollama discovery dropped `details.families`, marking all local models text-only.
2. **Hardcoded provider allowlist in automatic routing:**
   - `decisionRouting.ts` defined `GATEWAY_ROUTING_PROVIDERS = new Set(['gemini', 'nvidia', 'openai'])`, excluding all other configured providers and custom OpenAI-compatible endpoints from default automatic routing unless callers explicitly passed `includeAllRegisteredProviders: true`.
3. **Mutually exclusive `planTask(prompt)` dropping `'vision'`:**
   - On `"Analyze this image and recreate it as a Python animation. Generate the complete code."`, the `coding` branch returned early before checking visual keywords, dropping `'vision'` entirely.
   - `planTask` also ignored attachment context (`hasImages`, `hasAudio`, `hasVideo`), small talk, simple factual queries, image generation, video understanding, and planning intents.
4. **Indiscriminate image dispatch & unsafe text-only fallback:**
   - `supervisor.ts` `buildWorkerPool` silently fell back to incompatible `allWorkers` when no worker matched strict modalities (`vision`, `audio_in`, `video_in`).
   - `decomposeTaskDeterministically` assigned identical required capabilities to downstream text-only verification/risk subtasks.
   - Decision and Fusion worker loops attached `images` unconditionally to every worker call instead of only `vision` subtasks.
5. **Supervisor ranking & single-model visibility gaps:**
   - `scoreDeploymentForRole` did not exclude embedding-only, audio-only, or image-gen-only models from supervision roles and did not enforce `minContextWindow` (`8192` for `decision_supervisor`).
   - Single-model environments did not emit explicit `backupStatus: 'single_model_no_backup'`, and pinned unavailable/incompatible deployments lacked explicit `compatibilityWarnings`.
6. **Stale model cleanup & discovery metadata:**
   - `fusionBridge.ts` did not prune stale/removed models after sync, and `OpenAICompatibleAdapter` / `GeminiNativeAdapter` dropped several discovery metadata fields (`displayName`, `outputTokenLimit`, `supportedGenerationMethods`, `supported_parameters`, `architecture.modality`, `capabilities`).

## 3. Changes Implemented

### Discovery & Capability Metadata
- **`backend/src/utils/geminiProtocol.ts`**: Preserved `displayName` → `name`, `outputTokenLimit` → `max_output_tokens`, and `supportedGenerationMethods`/`supportedActions` → `supported_methods` in `readGeminiModelListing`.
- **`backend/src/services/gateway/adapters.ts`**: Added exported `extractDiscoveredCapabilities(raw, configFeatures)` handling heterogeneous provider discovery schemas (`input_modalities`, `output_modalities`, `architecture.modality`, `supported_parameters`, `capabilities` array/object, `context_length`/`context_window`/`inputTokenLimit`/`top_provider.context_length`, `max_output_tokens`/`max_completion_tokens`/`outputTokenLimit`). Always emits `'provider_declared'` or `'unsupported'` (never `'verified'`). Extended `OpenAICompatibleAdapter.discoverModels` to parse `{ data: [] }`, `{ models: [] }`, `{ result: [] }`, bare arrays, and string IDs.
- **`backend/src/services/gateway/modelIntelligence.ts`**: Added `removeModel` and `pruneProviderModels`.
- **`backend/src/services/gateway/deploymentRegistry.ts`**: Added `coding` capability evidence field, honored explicit `supported === false` overrides over provider-level modalities in `buildCapabilityProfile`/`registerExplicitDeployment`/`matchesCapability`, and added `pruneProviderDeployments`.
- **`backend/src/services/gateway/fusionBridge.ts`**:
  - Propagated `vision`, `audio_in`, `video_in`, and explicit `perModel` boolean overrides with honest provenance (`provider_manifest_modalities` vs `provider_per_model_metadata`, never `'verified'`), excluding non-vision specialist models (`embed`, `whisper`, `tts`, `imagen`, etc.).
  - Preserved Ollama multimodal vision families (`clip`, `mllama`, `qwen2vl`, `qwen25vl`, `llava`, `gemma3`, `pixtral`, `internvl`, `minicpm-v`, `vision`).
  - Consolidated catalog sync into `syncPluginsAndOllamaInto` with stale-model pruning (guarded so empty transient discovery results never wipe existing entries).
  - Added `refreshModelCatalogForUser(userId, supervisor, { forceRefresh })` calling bounded `pluginService.refreshStaleModels(userId)`.
  - Fixed `createAuthorizedSupervisorInvoker` to check `matchesCapability(deployment, 'vision')` and prefer `resolveGatewayAdapterForPlugin`.

### Routing, Supervisor Selection & Multimodal Dispatch
- **`backend/src/services/gateway/decisionRouting.ts`**:
  - Removed the hardcoded `GATEWAY_ROUTING_PROVIDERS` restriction from default automatic routing; `allowedProviders` still constrains pools when passed explicitly.
  - Upgraded `planTask(prompt, context?)` to collect all required capabilities simultaneously (multi-capability), detect attachment flags (`hasImages`, `hasAudio`, `hasVideo`), classify `small_talk`, `simple_factual`, `image_generation`, `image_analysis`, `video`, `audio`, `coding`, `debugging`, `research_synthesis`, `structured_output`, `tool_using`, `planning`, `creative_writing`, `complex_reasoning`, `long_context`, and avoid triggering heavy supervision on simple prompts.
  - Fixed `image_generation` classification so generic `"image"` keyword does not shadow `"Generate an image..."` when no image attachment is present.
  - Fixed `hasCodingSignal` negative lookahead so `"function calling"` classifies as `tool_using` instead of `coding`.
  - Preserved strict `manual` (Direct) mode with zero silent substitution.
- **`backend/src/services/gateway/modelRoles.ts`**:
  - Added `isDeploymentSuitableForSupervision` excluding unavailable, deprecated, embedding, image-gen-only, and audio-only deployments from supervision roles.
  - Enforced `minContextWindow` (`8192` for `decision_supervisor`) when context window is known (unknown remains eligible with `context=unknown` basis).
  - Added `backupStatus: 'available' | 'single_model_no_backup' | 'none_eligible'` and `compatibilityWarnings: string[]` across `resolveRolePool` and `describeAllRoles`.
- **`backend/src/services/gateway/supervisor.ts`**:
  - Added `'vision'` to `effectiveRequiredCaps` when `input.images` is present.
  - Fixed `buildWorkerPool` to return `[]` rather than falling back to incompatible text-only workers when strict modalities (`vision`, `audio_in`, `video_in`) are required.
  - Updated `decomposeTaskDeterministically` so downstream verification/risk subtasks (`task-verify`, `subtask-risks`, `subtask-verification`, `subtask-alternatives`) drop strict media capabilities and run as text-only subtasks.
  - Restricted raw `images`/`allowExternalMedia` dispatch strictly to worker subtasks declaring `'vision'`. Added a text-only note to `PLAN_STAGE`/`DECOMPOSE_STAGE` supervisor prompts instead of sending raw image bytes.
  - Recorded `supervisorBackupStatus` and `supervisorSelectionReasons` on `SupervisorExecutionRecord`.
- **`backend/src/services/gateway/fusion.ts` & `backend/src/routes/fusion.ts`**:
  - Passed optional attachment flags (`hasImages`, `hasAudio`, `hasVideo`, `attachmentCount`) into `POST /api/fusion/plan`.
  - Added `POST /api/fusion/catalog/refresh` invoking `refreshModelCatalogForUser` and returning `{ summary, snapshot }`.

### Minimal UI Visibility
- **`frontend/src/types/index.ts` & `frontend/src/utils/api/fusionApi.ts`**: Extended types for `intent`, `secondaryCategories`, `suggestSupervisor`, `backupStatus`, `compatibilityWarnings`, capability flags, `supervisorBackupStatus`, `supervisorSelectionReasons`, and added `fusionApi.refreshCatalog()`.
- **`frontend/src/components/chat/UnifiedDeploymentsPanel.tsx`**: Wired Refresh button to `fusionApi.refreshCatalog()` (with fallback to `getCatalog`), removed unused `load` callback, and displayed compact capability and `verificationStatus` metadata per deployment.
- **`frontend/src/components/chat/ModelRolesPanel.tsx`**: Aligned vision eligibility check with explicit `capabilities.vision.supported` status; displayed `"No backup available (single eligible model)"`, `compatibilityWarnings`, and concise `recommendationReasons`.
- **`frontend/src/components/chat/ChatProgressStatus.tsx`**: Displayed concise `(no backup available)` note beside supervisor when `supervisorBackupStatus === 'single_model_no_backup'`.

### Tests Updated / Added
- **`scripts/test-stage1-universal-intelligence.mjs`** *(new — 14 offline/mocked tests)*: Discovery shapes & Gemini listing fields, honest capability extraction & explicit false, cross-provider automatic routing without allowlist, multi-credential grouping without duplicating families, stale-model pruning, supervisor ranking exclusions & `minContextWindow`, single-model `single_model_no_backup`, pinned compatibility warnings, full task-aware routing (including `"Analyze this image and recreate it as a Python animation. Generate the complete code."`), `vision=false` override over provider manifest, multimodal vs downstream text-only decomposition, strict multimodal worker filtering & selective image dispatch, strict manual/direct mode, and compatible backup failover.
- **`scripts/test-orca-p3-defects.mjs`**: Updated `ORCA-P3-004 & ORCA-P3-005` worker image assertion to verify per-task delivery (`task-analyze` and `task-execute` receive the fixture image; downstream text-only `task-verify` receives `undefined`).

## 4. Verification Results (Exact Evidence)

### Automated Offline / Mocked Tests Executed
- Command: `node --test --test-reporter=spec scripts/test-stage1-universal-intelligence.mjs scripts/test-stage2-intelligence-router-fusion.mjs scripts/test-orca-p3-defects.mjs scripts/test-pre-stage3-supervisor-failover-chat.mjs scripts/test-universal-providers-and-fusion.mjs scripts/test-decision-models.mjs`
- Result: **42 / 42 PASS, 0 FAIL, 0 SKIPPED** (`duration_ms: 15390ms`).
- Note: These tests use deterministic mocks / local Express fixtures with zero paid API calls and **do not prove live provider multimodal inference**.

### Build, Type-Check, Format & Lint
- `npm run build:backend`: **PASS** (exit 0).
- `npm run type-check --workspace=frontend`: **PASS** (exit 0).
- `npm run type-check --workspace=backend`: **PASS** (exit 0).
- Prettier formatted all 9 flagged touched files; `compile_applet` and `lint_applet` results recorded in the final turn summary.

### Known Non-Blocking Log Notice During Offline Tests
- `test-pre-stage3-supervisor-failover-chat.mjs` logged a transient `SQLITE_LOCKED` warning during `closeDatabase` WAL checkpoint before passing cleanly (`ORCA-WIN-001` passed).
- `test-universal-providers-and-fusion.mjs` logged expected offline Ollama unreachable notices while running without a local Ollama daemon; both tests passed.

### Known Pre-Existing Unrelated Failure (Not Modified)
- Prior session baseline noted `frontend/src/i18n/workTranslations.test.ts` (`scoped toasts use translation keys` → `components/ChatInput.tsx:743`). Not re-run or modified in Stage 1.

## 5. Manual Acceptance Test Status

- **Prompt:** `"Analyze this image and recreate it as a Python animation. Generate the complete code."` (new chat with original image attachment)
- **Status:** **NOT RUN** (no live provider call authorized/performed under ₹0 spend constraint, and no Chromium binary is installed in this sandbox).

## 6. Environment & External Blockers

- **No Chromium binary** (`~/.cache/ms-playwright` empty) — automated browser screenshots cannot be captured in this environment.
- **Linux sandbox** (not Windows 11 local machine `C:\sasivan\Miochat`).
- **Git unavailable** (`GIT=NO` in sandbox) — no commit or push executed.

## 7. Status Summary

### PASS (Verified Offline / Automated)
- Heterogeneous provider discovery parsing & Gemini listing field preservation (mocked).
- Honest capability evidence separation (`provider_declared`/`unsupported`, never `'verified'` from model name/discovery).
- Removal of hardcoded routing allowlist (custom endpoints & all registered providers eligible).
- Multi-credential grouping under canonical families without family duplication.
- Stale/removed model pruning guarded against empty transient discovery responses.
- Fix for cross-provider false vision rejection (`fusionBridge.ts` + `matchesCapability`).
- Multi-capability task routing (retaining `text` + `vision` + `coding`, distinguishing `image_generation` vs `image_analysis`, `tool_using` vs `coding`, lightweight `small_talk`/`simple_factual`).
- Strict multimodal worker filtering & selective image dispatch (images sent only to `vision` subtasks, not downstream text-only subtasks or text-only planning supervisor).
- Supervisor ranking exclusions (embedding, audio-only, image-gen-only, below-min-context) and `single_model_no_backup` reporting.
- Strict Direct/manual mode preserving exact selected model without silent substitution.
- Compatible backup failover preserving required modalities.
- Minimal UI visibility in `UnifiedDeploymentsPanel`, `ModelRolesPanel`, and `ChatProgressStatus`.
- `npm run build:backend`, frontend/backend `type-check`, and 42/42 targeted tests.

### PARTIAL
- Full repository gates (`npm run test:package`, `npm run test:e2e`, `frontend` full `test:unit`) were not run; only the 6 targeted suites + builds/checks were executed.

### FAIL
- None in Stage 1 modified files. (Pre-existing unrelated `workTranslations.test.ts` noted above from prior session.)

### BLOCKED
- Automated browser UI screenshots (no Chromium binary in sandbox).
- Git commit/push (no git in sandbox; awaiting explicit user authorization if syncing externally).

### NOT RUN
- Live end-to-end provider inference (all providers, ₹0 spend constraint).
- Manual acceptance test with original image attachment (`"Analyze this image and recreate it as a Python animation. Generate the complete code."`).
- Windows 11 local verification via ORCA.
