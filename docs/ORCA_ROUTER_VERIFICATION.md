# ORCA Router & Task Planner Verification (Stage 2)

**Commit:** `4653ff8882684d4ca506a73105953724a3ccb11c`  
**Modules:** `backend/src/services/gateway/router.ts`, `backend/src/services/gateway/decisionRouting.ts`, `backend/src/routes/fusion.ts`

## 1. Role Separation
- **Task Planner (`POST /api/fusion/plan`):** Verified live (`200`). For prompt `"Compare SQLite vs PostgreSQL for a multi-replica web app and debug a locking issue"`, returned:
  - `taskCategory: "debugging"`
  - `requiredCapabilities: ["text", "coding"]`
  - `recommendedMode: "capability-based"`
  - `suggestFusion: true`, `complexity: "complex"`
  - `neverOverridesUserChoice: true`
- **Router (`POST /api/fusion/route`):** Separate ranking component using live health snapshots and policy weights.
- **Judge:** Separate post-proposer phase in `fusion.ts` (not conflated with planner or router).

## 2. Live 7-Mode Routing Matrix (`selectedModelKey: "gemini:gemini-2.5-flash"`)

| Mode | HTTP | `selectedKey` | `decisionEngine` | `substituted` | Status |
| --- | --- | --- | --- | --- | --- |
| `manual` | `200` | `gemini:gemini-2.5-flash` | `manual-override` | `false` | **PASS** |
| `recommended` | `200` | `gemini:gemini-2.5-flash` | `heuristic` | `false` | **PASS** |
| `automatic` | `200` | `gemini:gemini-2.5-flash` | `heuristic` | `false` | **PASS** |
| `task-based` | `200` | `gemini:gemini-2.5-flash` | `heuristic` | `false` | **PASS** |
| `capability-based` | `200` | `gemini:gemini-2.5-flash` | `heuristic` | `false` | **PASS** |
| `cost-aware` | `200` | **`nvidia:moonshotai/kimi-k3.1-pro`** | `heuristic` | **`false` (BUG)** | **PARTIAL (`ORCA-S2-001`)** |
| `reliability-aware` | `200` | `gemini:gemini-2.5-flash` | `heuristic` | `false` | **PASS** |

## 3. Defect Found (`ORCA-S2-001` [LOW])
- **File:** `backend/src/services/gateway/decisionRouting.ts:649-654`
- **Root Cause:** `substituted` is computed only when `request.mode === 'automatic'`. In `cost-aware` mode, routing switched from `gemini:gemini-2.5-flash` to `nvidia:moonshotai/kimi-k3.1-pro` while reporting `substituted: false`.
- **Recommended Fix:** Include `task-based`, `capability-based`, `cost-aware`, and `reliability-aware` in the `substituted` check (any non-`manual` mode where `winner.key !== request.selectedModelKey.trim()`).

## 4. Automated Test Evidence
- `test-stage2-intelligence-router-fusion.mjs` — `✔ TaskPlanner and DecisionRoutingService cover all 7 modes, live health, and manual override` (**PASS**).
- `test-decision-models.mjs` — **PASS** (all existing decision tests preserved inside `23/23`).
