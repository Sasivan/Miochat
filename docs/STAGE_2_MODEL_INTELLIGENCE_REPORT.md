# Stage 2 Model Intelligence Report

**Module:** `backend/src/services/gateway/modelIntelligence.ts`  
**Catalog Sync:** `backend/src/services/gateway/fusionBridge.ts`  
**API Endpoint:** `GET /api/fusion/intelligence` (authenticated, rate-limited, zero credentials exposed)

## 1. Five Distinct Evidence Planes

Every `ModelCapabilityRecord` maintains five strictly isolated evidence planes inside `evidencePlanes`:

| Evidence Plane | What It Stores | Updated By | Merged With Other Planes? |
| --- | --- | --- | --- |
| `declared` | Capability count, provenance sources, update timestamp from bundled manifests or manual config | `upsertDeclaredModel()`, `recordVerifiedCapability()` | Never |
| `providerReported` | Live `/models` or manifest-reported context window, max output tokens, modalities, source | `upsertDeclaredModel()`, `recordProviderReportedMetadata()` | Never |
| `benchmarkMeasured` | `suiteVersion`, `sampleCount`, `passRate`, `avgLatencyMs`, `evidenceKind`, `lastEvaluatedAt`, `categoryPassRates` | `recordBenchmarkResult()` (ignores `evidenceKind: 'mock'`) | Never |
| `observedRuntime` | `sampleCount`, `successCount`, `failureCount`, `timeoutCount`, rolling `avgLatencyMs`, `lastObservedAt` | `recordObservedRuntime()` (ignores `cancelled`) | Never |
| `userFeedback` | `sampleCount`, `positiveCount`, `negativeCount`, `lastFeedbackAt` | `recordUserFeedback()` | Never |

## 2. Transparent Task Profiles (13 Categories)

`ALL_TASK_CATEGORIES`:
`general_chat`, `coding`, `debugging`, `reasoning`, `research`, `mathematics`, `creative_writing`, `vision_multimodal`, `audio`, `tool_calling`, `long_context`, `fast_low_cost`, `structured_output`.

Every `TaskFocusScore` exposes:
- `category`
- `score` (`0..100`) and `confidence` (`0..1`)
- `reasons` (exact capability/hint contributions)
- `evidenceSource` (`declared` | `provider_reported` | `benchmark_measured` | `observed_runtime` | `user_feedback` | `inferred` | `unmeasured`)
- `benchmarkVersion` (`null` unless measured by a non-mock benchmark suite)
- `sampleCount` (`0` when unmeasured)
- `lastEvaluatedAt` (`null` when unmeasured)
- `missingMeasurements` (explicit array, e.g., `['benchmark_measured', 'observed_runtime', 'user_feedback', 'context_window']`)

No scores are fabricated when measurements are missing.

## 3. Honest Pricing & Free-Tier Classification

Every record includes `pricing: ModelPricingClassification`:
- `tier`: `'free_hosted' | 'free_trial' | 'paid' | 'local' | 'open_weight' | 'unknown'`
- `isOpenWeight`: `boolean | null` (open-weight hosted models are NOT automatically labeled `free_hosted`)
- `unlimitedFreeTierClaimed`: literal `false` (never claims unlimited free hosted inference)
- `source`: manifest/provider attribution string or `'unverified_default'`
- `verifiedAt`: ISO date string or `null`

Mapping in `fusionBridge.ts`:
- `free_tier_status === 'local'` → `tier: 'local'`, `isOpenWeight: true`
- `free_tier_status === 'free'` → `tier: 'free_hosted'`, `isOpenWeight: null`
- `free_tier_status === 'trial'` → `tier: 'free_trial'`, `isOpenWeight: null`
- `free_tier_status === 'paid'` → `tier: 'paid'`, `isOpenWeight: null`
- absent / other → `tier: 'unknown'`, `isOpenWeight: null`

## 4. Verification
Verified in `scripts/test-stage2-intelligence-router-fusion.mjs`:
- All 13 task categories present.
- `open_weight` hosted model with `paid` tier stays `paid` (never confused with `free_hosted`).
- `unlimitedFreeTierClaimed === false`.
- Missing measurements accurately listed.
- Mock benchmark runs (`evidenceKind: 'mock'`) do not mutate `benchmarkMeasured`.
- Real local benchmark, observed runtime, and user feedback each update only their own plane.
- `GET /api/fusion/intelligence` returns `401` unauthenticated and `200` authenticated with synced catalog records.
