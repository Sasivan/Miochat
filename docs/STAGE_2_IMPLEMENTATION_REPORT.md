# Stage 2 Implementation Report

**Project:** Libre WebUI v0.47.0 fork  
**Stage:** Stage 2 — Universal Model Intelligence, Decision Routing & Genuine Parallel Fusion  
**Budget / Policy:** ₹0-first, local-first, open-source-first; no paid APIs or mandatory cloud services; Stage 1 preserved intact.

## Summary of Implemented Changes

Stage 2 built directly on top of the existing gateway modules (`backend/src/services/gateway/*`) rather than duplicating them, closing every verified gap discovered during the audit:

### 1. Universal Model Intelligence Registry (Stage 2A)
- Extended `TaskCategory` from 8 to 13 categories (`general_chat`, `coding`, `debugging`, `reasoning`, `research`, `mathematics`, `creative_writing`, `vision_multimodal`, `audio`, `tool_calling`, `long_context`, `fast_low_cost`, `structured_output`) in `backend/src/services/gateway/modelIntelligence.ts`.
- Added strict 5-plane evidence separation (`declared`, `providerReported`, `benchmarkMeasured`, `observedRuntime`, `userFeedback`) so evidence sources are never merged into a single unsupported score.
- Added honest `ModelPricingClassification` (`free_hosted`, `free_trial`, `paid`, `local`, `open_weight`, `unknown`, `unlimitedFreeTierClaimed: false`).
- Added plane-isolated update methods (`recordProviderReportedMetadata`, `recordBenchmarkResult`, `recordObservedRuntime`, `recordUserFeedback`). Mock benchmarks (`evidenceKind: 'mock'`) are ignored by `benchmarkMeasured` so synthetic runs never pollute real metrics.
- Enriched `fusionBridge.ts` `syncCatalog()` to map `plugin.free_tier_status`, `pricing_source`, `modalities`, `availability_status`, and `data_verified_at` without exposing credentials.

### 2. Intelligent Task Router & Separate Planner (Stage 2B)
- Expanded `RoutingMode` / `DecisionRoutingMode` in `router.ts` and `decisionRouting.ts` to 7 modes: `manual`, `recommended`, `automatic`, `task-based`, `capability-based`, `cost-aware`, `reliability-aware`.
- Added `ExplainableRouter.getHealthSnapshot()` and fixed `DecisionRoutingService` to use live reliability and latency metrics instead of hardcoded `smoothedReliability(0, 0)`.
- Added configurable provider pools (`allowedProviders`, `includeAllRegisteredProviders`) while preserving legacy gateway defaults (`gemini`, `nvidia`, `openai`) for backward compatibility.
- Added separate `planTask()` task planner classifying prompts into `taskCategory`, `requiredCapabilities`, `recommendedMode`, `complexity`, and opt-in `suggestFusion` with `neverOverridesUserChoice: true`.
- Preserved strict `manual` override (never substitutes a user-selected model).

### 3. Genuine Parallel Multi-Model Fusion & Optional Judge (Stage 2C)
- Added separate optional **Judge role** (`includeJudge`, `judgeModelKey`) running after parallel proposer execution and before synthesis in `backend/src/services/gateway/fusion.ts`.
- Added structured JSON rubric (`correctness`, `completeness`, `evidence`, `logicalConsistency`, `taskRelevance`, `instructionCompliance`, `agreements`, `contradictions`, `unsupportedClaims`, `uniqueFindings`, `missingInformation`, `confidence`, `uncertainty`, `summary`) with prompt-injection-safe `<candidate_response untrusted_data="true">` delimiters.
- Added deterministic fallback (`buildDeterministicEvaluation`) when the judge is omitted, fails, times out, or returns invalid JSON, clearly flagging `fallbackUsed: true` and `fallbackSynthesis: true`.
- Preserved token usage (`promptTokens`, `completionTokens`, `totalTokens`) on proposer, judge, and synthesis records.
- Added heuristic token estimates (`estimatedInputTokens`, `estimatedOutputTokens`, clearly labeled) and `providerDiversity` on `FusionEstimateResult` and `FusionExecutionRecord` while keeping `estimatedCostUsd: null` offline.
- Recorded observed runtime latency/status back into `ModelCapabilityIntelligenceService` and `ExplainableRouter`.
- Ensured mid-flight cancellation aborts active calls and skips both judge and synthesis while preserving completed drafts.
- Added authenticated, rate-limited production endpoints in `backend/src/routes/fusion.ts`: `GET /api/fusion/intelligence`, `POST /api/fusion/plan`, and `POST /api/fusion/route`.
- Registered all 3 new routes in `scripts/global-capability-contracts.json` and regenerated `docs/46-GLOBAL_CAPABILITY_CONTRACTS.md`.

### 4. Fusion Workspace UI (Stage 2D)
- Updated `frontend/src/types/index.ts`, `frontend/src/utils/api/fusionApi.ts`, and `frontend/src/components/chat/FusionPanel.tsx`.
- Added Router Policy Preview & `Plan & Explain Route` controls, provider diversity indicator, separate optional Judge selector, heuristic token estimate card, live per-proposer Execution Monitor cards with elapsed timer and working Cancel button, 6 Comparison Workspace tabs (`Final synthesis`, `Individual drafts`, `Comparison`, `Contradictions`, `Evaluation`, `Execution details`), and read-only History inspection without re-executing.
- Preserved all existing `data-testid` attributes and Stage 1 navigation, routes, and styling.

### 5. Benchmark Suite v2.0.0 (Stage 2E)
- Added `mathematics`, `research`, and `instruction_following` cases to `DEFAULT_BENCHMARK_CASES` (10 deterministic cases total) in `backend/src/services/gateway/benchmark.ts`.
- Added `BENCHMARK_SUITE_VERSION = '2.0.0'`, `evidenceKind: 'mock' | 'local' | 'live_authorized'`, `evaluatedAt`, and `categoryBreakdown` to `BenchmarkSummary`.

## Open-Source Reference Evaluation

| Project | License | Architecture | Decision for Libre WebUI |
| --- | --- | --- | --- |
| **RouteLLM** (`lm-sys/RouteLLM`) | Apache-2.0 | Python ML-based router trained on Chatbot Arena preferences (strong/weak model pair routing) | **Reference only — do not install.** Requires Python runtime and preference weights; Libre WebUI's TypeScript `DecisionRoutingService` stays primary, local-first, and zero-dependency. |
| **LiteLLM** (`BerriAI/litellm`) | MIT (core) | Heavy Python proxy/SDK unifying 100+ providers with spend tracking and callbacks | **Reference only — do not install.** Libre WebUI already ships its own native TypeScript gateway, plugin catalog, SSRF guards, and AES-256-GCM per-user credential isolation. Adding LiteLLM would add Python operational overhead and duplicate routing logic. |
| **Langfuse** (`langfuse/langfuse`) | MIT (core; enterprise features separate) | Self-hosted observability platform requiring Postgres/ClickHouse/Redis stack | **Reference only — do not install.** Violates Libre WebUI's zero-telemetry, lightweight local-first solo profile. Observability remains local-only inside owner-scoped SQLite/file stores (`LocalFusionStore`). |

## Files Modified / Created
- **Modified:** `backend/src/services/gateway/modelIntelligence.ts`, `backend/src/services/gateway/fusionBridge.ts`, `backend/src/services/gateway/router.ts`, `backend/src/services/gateway/decisionRouting.ts`, `backend/src/services/gateway/fusion.ts`, `backend/src/routes/fusion.ts`, `backend/src/services/gateway/benchmark.ts`, `frontend/src/types/index.ts`, `frontend/src/utils/api/fusionApi.ts`, `frontend/src/components/chat/FusionPanel.tsx`, `scripts/global-capability-contracts.json`, `docs/46-GLOBAL_CAPABILITY_CONTRACTS.md` (generated).
- **Created:** `scripts/test-stage2-intelligence-router-fusion.mjs`, plus the 7 Stage 2 documentation reports under `docs/STAGE_2_*.md`.
- **Dependencies:** `package.json` and `package-lock.json` **unchanged** (0 new packages added).

## Stage 2 Stop Gate
All Stage 2 deliverables are implemented and verified within sandbox constraints. Stage 3 has **not** been started.
