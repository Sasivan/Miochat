# Stage 2 Router Verification Report

**Modules:** `backend/src/services/gateway/router.ts`, `backend/src/services/gateway/decisionRouting.ts`  
**Endpoints:** `POST /api/fusion/plan`, `POST /api/fusion/route`

## 1. Role Separation
- **Task Planner (`planTask()`):** Pure deterministic classifier returning `taskCategory`, `requiredCapabilities`, `recommendedMode`, `complexity`, `suggestFusion`, `rationale`, and `neverOverridesUserChoice: true`. Never executes models or triggers Fusion automatically.
- **Router (`ExplainableRouter` & `DecisionRoutingService`):** Evaluates eligibility, cooldowns, live health metrics, pricing tier, and policy weights to rank candidates and explain exclusions.
- **Judge (`buildUntrustedJudgePrompt()` / `parseJudgeRubricOutput()`):** Separate optional post-proposer phase in `FusionOrchestrationService` (never conflated with Router or Planner).

## 2. Supported Routing Modes (7 Modes)

| Mode | Behavior |
| --- | --- |
| `manual` | Strictly preserves requested `selectedModelKey` without substitution (`decisionEngine: 'manual-override'`). |
| `recommended` | Balances live reliability, task fit, and latency; advisory only. |
| `automatic` | Selects top healthy eligible candidate by combined task, capability, and live reliability score. |
| `task-based` | Weights task profile score highest (`0.55 * taskNorm + 0.25 * reliability + 0.10 * speed`). |
| `capability-based` | Weights verified capability coverage highest (`0.40 * capCoverage + 0.35 * taskNorm + 0.20 * reliability`). |
| `cost-aware` | Prioritizes `local` (1.0) > `free_hosted` (0.9) > `open_weight` (0.7) > `free_trial` (0.55) > `unknown` (0.35) > `paid` (0.15). Unknown is never assumed free. |
| `reliability-aware` | Weights live observed runtime reliability and latency snapshots highest (`0.60 * reliability + 0.20 * speed + 0.15 * taskNorm`). |

## 3. Audit Fix Applied: Live Health Metrics
Prior to Stage 2, `decisionRouting.ts:316` hardcoded `smoothedReliability(0, 0)`.  
Stage 2 added `ExplainableRouter.getHealthSnapshot(key, nowMs)` and wired `DecisionRoutingService.route()` and `evaluateFallback()` to read live successes, failures, EMA latency, and cooldown state.

## 4. Explainability & Credential Safety
Every `DecisionRoutingOutcome` includes:
- `mode`, `policy`, `taskCategory`, `selectedKey`, `substituted`, `compatible`, `decisionEngine`, `upstreamBehavior`
- `warnings`, `reasons`
- `evidence` (winner score, verification status, pricing tier, evidence source, live reliability, missing measurements)
- `alternatives` (ranked candidates with `reliability`, `emaLatencyMs`, `pricingTier`, `evidenceSource`)
- `excluded` (rejected candidates with explicit reasons)
- Zero credentials, API keys, or headers are included in routing responses (`selected` object is stripped on HTTP `/api/fusion/route`).

## 5. Verification Results
- `scripts/test-stage2-intelligence-router-fusion.mjs` — **PASS**:
  - `planTask()` classifies debugging, mathematics, and research tasks (`suggestFusion: true` only for complex comparative prompts, `neverOverridesUserChoice: true`).
  - `manual` mode preserves `openai:paid-fast` even after 6 failures.
  - `cost-aware` selects `ollama:local-coder` over `gemini:free-general` and `openai:paid-fast`.
  - `reliability-aware` selects `gemini:free-general` (`reliability > 0.85`) after live success/failure observations.
  - Decision evaluator failure cleanly falls back to `heuristic-fallback`.
  - `POST /api/fusion/plan` and `POST /api/fusion/route` verified over Express HTTP (`401` unauthenticated, `200` authenticated).
- `scripts/test-decision-models.mjs` — **PASS** (all existing decision tests preserved).
