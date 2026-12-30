# Explainable Routing Policy & Evaluation Harness (Stage 1 — S1E)

**Implementations (Apache-2.0, zero new dependencies, clean-room):**
- Routing Engine: `backend/src/services/gateway/router.ts` (`ExplainableRouter`, `smoothedReliability`)
- Deterministic Benchmark Harness: `backend/src/services/gateway/benchmark.ts` (`DEFAULT_BENCHMARK_CASES`, `runBenchmarkSuite`)

**Licensing Note:** Concepts such as model-scoped cooldowns and smoothed reliability priors were designed cleanly from scratch; zero code was copied from unlicensed `Sasivan/Mioai` (FusionRelay).

---

## 1. Routing Modes

| Mode | Behavior | Override Policy |
| --- | --- | --- |
| `manual` | Resolves the exact `selectedModelKey` (`providerId:modelId`) requested by the user. | **Never overridden**, even if another model scores higher or is preferred. |
| `recommended` | Ranks eligible models and returns top candidate + up to 3 alternatives + excluded list with reasons for user choice. | Advisory only; caller retains final decision. |
| `automatic` | Selects the highest-scoring eligible model satisfying all required capabilities and health constraints. | Opt-in only; returns `selected: null` with exclusion reasons if nothing qualifies. |

---

## 2. Hard Eligibility Filters (Before Scoring)

A candidate model is excluded (and recorded in `decision.excluded[]` with an explicit human-readable reason) if any of the following hold:
1. `entry.availability === 'unavailable'`.
2. Any capability in `requiredCapabilities` is not supported with `evidence` of `'verified'` or `'provider_declared'`.
3. The specific `(providerId, modelId)` pair is currently in cooldown (`cooldownUntilMs > nowMs`).

---

## 3. Scoring Formula & Cold-Start Protection

For each eligible candidate:

- **Smoothed reliability prior** (prevents penalizing newly registered models with zero calls):
  $$\text{smoothedReliability}(s, c) = \frac{s + 0.92 \times 4}{c + 4}$$
  (Prior mean `0.92`, prior weight `4`.)
- **Latency / speed score** (EMA updated as `0.6 * old + 0.4 * new`, default `1500 ms` before first observation):
  $$\text{speedScore} = 1 - \text{clamp}\!\left(\frac{\text{emaLatencyMs}}{12000},\, 0,\, 1\right)$$
- **Preferred provider boost**: `+0.10` if `entry.providerId` is in `request.preferredProviders`.
- **Verified evidence boost**: `+(verifiedRequiredCount / totalRequiredCount) * 0.10` (0 when no capabilities required).
- **Composite score**:
  $$\text{score} = 0.65 \cdot \text{smoothedReliability} + 0.15 \cdot \text{speedScore} + \text{prefBoost} + \text{evidenceBoost}$$
- Tie-break: lexicographical `entry.key` for deterministic ordering.
- Every `RoutingDecision` includes `reasons[]`, top 3 `alternatives[]`, and `excluded[]`.

---

## 4. Model-Scoped Cooldowns & Safe Fallback Rules

- **Cooldown triggers (`recordFailure`)**:
  - `rate_limit` or model-scoped `quota`: cooldown for `clamp(retryAfterMs ?? 15_000, 5_000, 3_600_000)` ms on **that model only** — sibling models on the same provider remain available.
  - `timeout` or model-scoped `server` (`503`/`504`): cooldown for `10_000` ms on that model only.
  - `recordSuccess` immediately clears the cooldown and updates the EMA latency.
- **Fallback guard (`canFallback(err, partialOutputDelivered)`)**:
  - Returns `false` **unconditionally** when `partialOutputDelivered === true` (never splice or re-run a partially streamed answer onto a second model).
  - Otherwise returns `err.details.retryable` (`false` for `auth`, `invalid_request`, `unsupported_feature`, `cancelled`, non-model-scoped `quota`, and `safety_blocked`).

---

## 5. Offline-First Deterministic Benchmark Harness (`benchmark.ts`)

- Covers **7 categories**: `general`, `reasoning`, `coding`, `structured_output`, `tool_calling`, `long_context`, `multimodal`.
- Skips cases whose `requiredCapabilities` are not supported (`status: 'skipped_unsupported'`) instead of generating false failures.
- Reports per-model `BenchmarkSummary`: `executed`, `skipped`, `passed`, `failed`, `timeoutCount`, `errorCount`, `successRate`, `schemaValidityRate`, `avgLatencyMs`, `avgTtftMs`, `failureRate`, `timeoutRate`, `totalPromptTokens`, `totalCompletionTokens`, and `estimatedCostUsd`.
- **Honest cost reporting**: `estimatedCostUsd` is `null` unless explicit `BenchmarkPricing` is provided (never fabricates pricing).
- Runs strictly offline/mocked in Stage 1; live/paid provider calls require explicit user authorization.

### Researched External Evaluation Projects (Deferred — Not Installed)
| Project | License | Latest Verified Tag | Stage 1 Decision |
| --- | --- | --- | --- |
| `promptfoo/promptfoo` | MIT | `0.128.0` | Deferred optional CLI complement; not added as runtime dependency |
| `openai/evals` | MIT | `3.0.1` / `v0.1.1` | Reference only |
| `EleutherAI/lm-evaluation-harness` | MIT | `v0.4.13` | Reference only (heavy Python stack; unneeded for API workspace) |
