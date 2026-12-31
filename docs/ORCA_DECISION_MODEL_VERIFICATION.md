# ORCA Pre-Stage 3 Decision Model Verification

**Environment:** Linux container (`/app/applet`, Node `v22.24.0`, `GIT=NO`, `http://localhost:9990` DOWN)
**External spend:** ₹0 (no live provider inference invoked)
**Stage 3 status:** NOT APPROVED

## Summary

The backend `SupervisorOrchestrationService.executeDecisionSupervisor()` and `ModelRoleRegistry` logic pass all deterministic unit/integration checks (`scripts/test-pre-stage3-supervisor-failover-chat.mjs` — 7/7 PASS, including supervisor primary-to-backup failover preserving checkpoint and bounded correction loops). However, **four concrete integration/persistence gaps** and the absence of verified free-tier live credentials prevent end-to-end manual acceptance.

## Automated & Source Evidence

| Check | Status | Evidence |
| --- | --- | --- |
| Dedicated `decision_supervisor` and `decision_supervisor_backups` roles exist in backend | ✓ PASS | `backend/src/services/gateway/modelRoles.ts:25-26,39-40,71-80`; `test('ModelRoleRegistry covers all 12 roles with automatic vs pinned and reset')` |
| Automatic vs. pinned override and reset APIs work | ✓ PASS | `PUT /api/fusion/roles/:role`, `POST /api/fusion/roles/:role/reset`, `POST /api/fusion/roles/reset-all` |
| Supervisor primary → backup failover preserves checkpoint & bounds correction loop (deterministic mock) | ✓ PASS | `scripts/test-pre-stage3-supervisor-failover-chat.mjs:260` |
| ORCA-S2-001 cost-aware routing `substituted` flag | ✓ PASS | `scripts/test-pre-stage3-supervisor-failover-chat.mjs:405` |
| Role assignments & Decision execution history persist across app restart | ✗ FAIL | `ORCA-P3-001`: stored in `new Map()` (`modelRoles.ts:260,264`, `supervisor.ts:621,625`), not SQLite/PostgreSQL |
| Ordered backup supervisor UI controls & unavailable deployment exclusion | ✗ FAIL | `ORCA-P3-002`: `ModelRolesPanel.tsx:96,194-213` displays backups read-only and lists all deployments including unavailable ones |
| Chat UI Decision Mode invokes `POST /api/fusion/decision/execute` | ✗ FAIL | `ORCA-P3-003`: `fusionApi.executeDecisionSupervisor` (`fusionApi.ts:232`) has 0 call sites in `frontend/src/` |
| Production HTTP route executes live provider models instead of deterministic mode | ✗ FAIL | `ORCA-P3-004`: `backend/src/routes/fusion.ts:547` calls `executeDecisionSupervisor()` with no live `invoker` |
| Real Gemini / provider supervisor inference & structured output test | ⊘ BLOCKED | Free-tier / zero-cost authorization for `GEMINI_API_KEY` not confirmed; live app on `http://localhost:9990` unavailable |

## Supervisor Result Table (Live Tests Blocked)

| Role | Provider | Model ID | Real test | Output valid | Result |
| --- | --- | --- | --- | --- | --- |
| Primary supervisor | N/A (unconfigured live) | N/A | ⊘ BLOCKED | ⊘ BLOCKED | ⊘ BLOCKED (no confirmed free-tier live key / localhost:9990 down) |
| Backup 1 | N/A | N/A | ⊘ BLOCKED | ⊘ BLOCKED | ⊘ BLOCKED |
| Backup 2 | N/A | N/A | ⊘ BLOCKED | ⊘ BLOCKED | ⊘ BLOCKED |
| Additional backups | N/A | N/A | ⊘ BLOCKED | ⊘ BLOCKED | ⊘ BLOCKED |
