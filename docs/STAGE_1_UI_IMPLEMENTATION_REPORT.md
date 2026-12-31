# Stage 1 — UI Implementation Report

**Project:** Libre WebUI v0.47.0 fork  
**Baseline commit:** `a0977ef0487d9672a63d293015392aed68423e1e`  
**Budget:** ₹0-first (no paid APIs or mandatory paid services)  
**Scope:** Stage 1 only (Workspace UI, Navigation, Model Selection & Images Workspace). Stage 2 and Stage 3 were not started.

## Summary of Changes

### 1A — Homepage, Navigation, Tab Bar & Composer

- **`frontend/src/pages/HomePage.tsx`**
  - Upgraded from a narrow starter list into a clean two-column workspace overview matching `DESIGN.md` (hairline borders, `tabular-nums`, inline `·` metadata separators, zero fabricated health data).
  - Primary actions: **New Chat**, **Incognito Chat**, **New Work** (when `canUseWork()`), and **Browse Models** (`/models`).
  - **Continue** section displaying real recent Work tasks and Chat sessions.
  - **Recently Used Models** derived from actual session history paired against live model availability.
  - **Providers & Models** summary card reading real counts from `useChatStore` and `usePluginStore`, with a direct link to Settings → Providers (`libre:open-settings`).
  - **Agents** summary loaded from `agentsApi.list()`, with an honest empty state and direct creation entry point.
  - **Quick Access** links to Images (`/gallery`), Workflows (`/workflows`), Artifacts (`/artifacts`), and Knowledge & Documents Settings (`libre:open-settings` `{ tab: 'documents' }`).
- **`frontend/src/components/sidebar/SidebarNavigation.tsx`**
  - Replaced the cramped horizontal 9-icon row in expanded mode with a scannable, labeled **Workspace** group (`Home`, `Models`, `Images`, `Agents`, `Workflows`, `Artifacts`) plus a collapsible **More** group (`Channels`, `Notes`, `Calendar`, `Automations`, `Personas`, `Evaluations`, and `Strands` when permitted).
  - Preserved the compact 44px vertical icon rail in `sidebarCompact` mode, `aria-current='page'`, `automations-unseen-badge`, tooltips, and `onMobileNavigate`.
- **`frontend/src/components/AppTabBar.tsx`**
  - Added `/models` and `/evaluations` entries to `PAGE_META` and updated the New Tab menu ordering.
- **`frontend/src/components/ChatInput.tsx`**
  - Removed the unconditional `hidden sm:block` wrapper around the active-session `<ModelSelector>` so mobile users can switch models directly inside active conversations.
  - Applied responsive width constraints (`min-w-0 max-w-[148px] shrink sm:max-w-[230px]`) inside the existing wrapping toolbar (`flex-wrap min-w-0`).
  - Added a `libre:open-fusion` window event listener (placed after `isDecisionModel` declaration to avoid TDZ issues) so the Model Selector execution mode strip can open the existing opt-in Fusion modal.

### 1B — Unified Information Architecture & Empty States

- **`frontend/src/pages/ModelsPage.tsx`** (new route `/models`)
  - Registered lazily in both auth and no-auth route trees in `frontend/src/App.tsx`.
  - Three tabs: **Model Catalog**, **Connected Providers**, and **Provider Catalog**.
  - Search, provider dropdown, capability/tier filters (`All`, `Chat`, `Coding`, `Reasoning`, `Vision`, `Audio`, `Embeddings`, `Image`, `Local`, `Open-weight`, `Free inference`), deprecation warning banner for deprecated providers, honest `Unknown` values, inline **Model Detail Panel** (never exposing API keys or credentials), **Start Chat** action, and **Provider Settings** jump trigger.
- **`frontend/src/pages/AgentsPage.tsx`**
  - Converted tab strip to horizontally scrollable (`min-w-0 overflow-x-auto`) to prevent wrapping/clipping on narrow screens while preserving empty state creation actions.
- **`frontend/src/pages/WorkPage.tsx`**
  - Expanded the `unavailableForConfiguration` banner to clearly explain Work runtime prerequisites across Work Computer, Terminal, Browser, and Task History with a direct **Open Provider Settings** button. Docker isolation and runtime checks were left unchanged.

### 1C — Unified Model Selection & Capability Helpers

- **`frontend/src/utils/modelCapabilities.ts`** & **`frontend/src/utils/modelCapabilities.test.ts`** (new)
  - Metadata-grounded classifier exposing `capabilities`, `hosting`, `openWeight`, `freeInference`, `contextWindowTokens`, `contextWindowLabel`, `availability`, `providerLabel`, `tierLabel`, `deprecated`, and `supportsTools`.
  - Strictly enforces that **open-weight models are never labeled free hosted inference** unless the backing plugin explicitly declares `free_tier_status === 'free'`.
  - Registered `src/utils/modelCapabilities.test.ts` in `frontend/package.json` `scripts["test:unit"]`.
- **`frontend/src/components/ModelSelector.tsx`** & **`frontend/src/components/model-selector/InstalledModelsTab.tsx`**
  - Added an **Execution Mode Strip** inside the Installed tab (`Chat`, `Decision` when decision models exist, `Fusion` triggering `libre:open-fusion`, `Images` / `Images (setup)` routing to `/gallery`).
  - Added capability filter chips (`All`, `Coding`, `Reasoning`, `Vision`, `Embeddings`, `Local`, `Free inference`).
  - Added an inline info button per non-persona model row opening a **Model Detail View** inside the dialog (ID, Provider, Availability, Hosting, Context window, Inference tier, Capabilities — zero credentials).
  - Extracted `inspectedProfile` via `useMemo` outside JSX to satisfy `react-hooks/refs`.
  - Preserved all existing props, `data-testid='model-selector-option'`, `aria-pressed`, and keyboard navigation.

### 1D — Images Workspace Restoration

- **`frontend/src/pages/GalleryPage.tsx`** & **`frontend/src/components/settings/SettingsImageGenerationTab.tsx`**
  - See `docs/STAGE_1_IMAGE_WORKSPACE_REPORT.md` for full details.

### 1E — Settings Deep-Link Event

- **`frontend/src/App.tsx`**
  - Added a `libre:open-settings` (`CustomEvent<{ tab?: string }>`) listener so Home, Models, Images, and Work can jump directly into `plugins`, `image-gen`, `models`, `documents`, etc., without duplicating Settings UIs.

### 1F — i18n & Contracts

- Synced all newly introduced `sidebar.navigation.*`, `home.*`, `modelsPage.*`, `modelSelector.*`, `gallery.*`, `work.runtime.*`, and `common.*` keys across all **25** locale JSON files in `frontend/src/i18n/locales/`.
- Added `"/models"` to `scope.excludedUiRoutes` in `scripts/global-capability-contracts.json` and regenerated `docs/46-GLOBAL_CAPABILITY_CONTRACTS.md`.

## Files Created

- `frontend/src/utils/modelCapabilities.ts`
- `frontend/src/utils/modelCapabilities.test.ts`
- `frontend/src/pages/ModelsPage.tsx`
- `docs/STAGE_1_UI_IMPLEMENTATION_REPORT.md`
- `docs/STAGE_1_UI_ACCEPTANCE_REPORT.md`
- `docs/STAGE_1_FEATURE_ACCESS_MAP.md`
- `docs/STAGE_1_IMAGE_WORKSPACE_REPORT.md`
- `docs/STAGE_1_SCREENSHOT_INDEX.md`
- `docs/STAGE_1_GITHUB_HANDOFF.md`

## Files Modified

- `frontend/package.json`
- `frontend/src/App.tsx`
- `frontend/src/pages/HomePage.tsx`
- `frontend/src/pages/GalleryPage.tsx`
- `frontend/src/pages/AgentsPage.tsx`
- `frontend/src/pages/WorkPage.tsx`
- `frontend/src/components/sidebar/SidebarNavigation.tsx`
- `frontend/src/components/AppTabBar.tsx`
- `frontend/src/components/ChatInput.tsx`
- `frontend/src/components/ModelSelector.tsx`
- `frontend/src/components/model-selector/InstalledModelsTab.tsx`
- `frontend/src/components/settings/SettingsImageGenerationTab.tsx`
- `frontend/src/i18n/locales/*.json` (all 25 locales)
- `scripts/global-capability-contracts.json`
- `docs/46-GLOBAL_CAPABILITY_CONTRACTS.md` (generated)

## Unchanged Boundaries

- No backend provider gateway, Fusion execution engine, agent runner, workflow DAG engine, auth/credential storage, SSRF guard, or Docker sandbox code was modified.
- No duplicate `/images` route was added (`/gallery` remains the canonical Images route).
