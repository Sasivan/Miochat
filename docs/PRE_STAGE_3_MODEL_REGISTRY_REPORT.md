# Pre-Stage 3: Unified Model & Deployment Registry Report

## Summary
- Resolved `ORCA-S1-001` by unifying catalog sources across `backend/src/services/gateway/deploymentRegistry.ts`, `backend/src/services/gateway/fusionBridge.ts`, `backend/src/routes/fusion.ts` (`GET /api/fusion/catalog`), and `frontend/src/utils/pluginProviderCatalog.ts`.
- Resolved `ORCA-S1-002` by correcting `frontend/src/utils/api/pluginApi.ts` to call `GET /api/plugins/status/all`.

## Architecture
- **Canonical Model Family**: Derived via `deriveCanonicalFamily()` keeping distinct versions separate while grouping duplicate endpoints/credentials under one family.
- **Model Deployment Record**: Tracks `deploymentKey`, `providerId`, `providerName`, `providerModelId`, `endpoint`, sanitized opaque `credentialRefLabel` (never raw secrets), `region`, `apiCompatibility`, `availability` (`available` | `unavailable` | `degraded` | `quarantined` | `unknown`), `availabilityReason`, `selectedByRouter`, and `deprecated`.
- **Per-Deployment Capability Profile**: Built on the 5-plane `ModelCapabilityIntelligenceService`; preserves `null`/unknown for unverified context limits and pricing tiers and never leaks sibling deployment limits across deployments.
- **12 Reusable Model Roles** (`backend/src/services/gateway/modelRoles.ts`): `ordinary_chat`, `decision_supervisor`, `decision_supervisor_backups`, `decision_workers`, `fusion_supervisor`, `fusion_supervisor_backups`, `fusion_workers`, `judge_reviewer`, `synthesizer`, `image_generation`, `vision_understanding`, `audio_transcription`.

## UI Surfaces
- `ModelsPage.tsx` now includes **Deployments** (`UnifiedDeploymentsPanel.tsx`) and **Model Roles** (`ModelRolesPanel.tsx`) tabs.
- Displays family grouping, expandable deployments, capability variance badges, opaque credential reference labels, unknown context/pricing labels, and availability status.
- Supports automatic vs. pinned role overrides, backup display, fallback history, and reset to recommended.

## Verification Status
- `getPluginChatModels` unit test (`frontend/src/utils/pluginProviderCatalog.test.ts`): **PASS** (merges `capabilities.completion.model_map`, `model_map`, and `manual_models`, excludes non-chat models).
- `UnifiedDeploymentRegistry` & `ModelRoleRegistry` tests (`scripts/test-pre-stage3-supervisor-failover-chat.mjs`): **PASS** (deterministic mock catalog).
- Live external provider discovery: **NOT RUN** (₹0 zero-spend constraint).


## Defect Resolution Update (`ORCA-P3-001`, `ORCA-P3-002`, `ORCA-P3-007`)
- `HomePage.tsx` derives model counts from `/api/fusion/catalog` (`includeUnavailable: true`) matching `ModelsPage.tsx` and Fusion without duplicate counting.
- `ModelRolesPanel.tsx` excludes unavailable deployments from selectable primary/backup dropdowns, exposes eligibility/context/health tags, supports ordered backup editing (add/remove/reorder), and provides independent per-worker backup pools (`workerBackupPools`).
- Role assignments and ordered backup pools persist across restarts via `SQLiteSupervisorPersistenceStore` and PostgreSQL migration 32.
