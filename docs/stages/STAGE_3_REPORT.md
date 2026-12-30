# Stage 3 Report — Model Intelligence, Decision Routing, Evaluation Harness & Opt-In Fusion (S3A–S3D)

**Foundation:** Libre WebUI `v0.47.0` (`686b7ee98f1830c1c61d3c714f832732411e38b5`, Apache-2.0) + accepted Stage 0–2.
**Scope:** Stage 3 complete backend/CLI scope (`S3A`, `S3B`, `S3C`, `S3D`).
**Gate Status:** **CLOSED / ACCEPTED** (`S3A: PASS`, `S3B–S3D: PASS with limitations`). Fusion must not be presented as live-ready without explicit operator configuration and adapter binding. Stage 4 (Canvas/Artifacts), Stage 5, and Stage 6 / frontend/UI work have **not** been started and are **not yet authorized**.

---

## 1. Substage Verdicts

| Substage | Scope | Verdict | Verification Evidence |
| --- | --- | --- | --- |
| **S3A** | Model capability intelligence (`ModelCapabilityRecord`, evidence tiers, confidence ceilings, deterministic task-focus scores, non-destructive `pluginCapabilityRegistryService.ts` bridge) | **PASS** | Areas 1–3 in `scripts/test-s3ab-routing.mjs` (`8/8` suite pass) + clean backend build & type-check |
| **S3B** | Decision routing (`DecisionRoutingService`, `manual`/`recommended`/`automatic`, model-scoped cooldowns, injectable `gemini-decision-1` evaluator, partial-output fallback guards, additive `/api/decisions/*` routes) | **PASS with limitations** | Areas 4–8 in `scripts/test-s3ab-routing.mjs` (`8/8` suite pass, incl. live HTTP smoke on compiled `backend/dist/main.js`). Live `gemini-decision-1` API calls remain deferred/injectable-only (zero live paid calls). |
| **S3C** | Optional CLI-driven Promptfoo `0.128.0` (MIT) evaluation harness, deterministic routing/fallback/quality suites, immutable local baselines, comparison & redaction (`routes/evaluations.ts` + `evaluationHarness.ts`) | **PASS with limitations** | `scripts/test-s3c-evaluations.mjs` (`8/8` pass) + missing-CLI wrapper test (`cli_unavailable`) + clean backend build & type-check. Promptfoo CLI binary is not installed in this container (optional); HTTP cross-user `404` skipped because public signup returns `403` after first admin (store-layer isolation verified). |
| **S3D** | Opt-in multi-model Fusion orchestration (`FusionOrchestrationService`, disabled by default, single-use confirmation token, untrusted output isolation, honest disagreement comparison, additive `/api/fusion/*` routes) | **PASS with limitations** | `scripts/test-s3d-fusion.mjs` (`12/12` pass, mocked adapters + live HTTP smoke with default-off `403` & unauth `401`) + clean backend build & type-check. Live provider adapter registry wiring and live multi-model quota calls remain deferred; HTTP cross-user `404` verified via store-layer + unknown-ID route checks (default-off container). |

---

## 2. Open-Source Research & Reuse Matrix

Reviewed before implementation to keep dependencies at **zero**:

| Reference Project | License | Relevant Pattern | Decision |
| --- | --- | --- | --- |
| `lm-sys/RouteLLM` | Apache-2.0 | Cost/quality routing abstraction separating preference evaluators from execution | Pattern only — no Python/new npm dependency added. Modeled via optional injectable `DecisionModelEvaluator` with deterministic offline fallback. |
| `BerriAI/litellm` | MIT | Per-deployment cooldown isolation, retryable vs non-retryable fallback categorization | Pattern only — reused existing Stage 1 `ExplainableRouter` model-scoped cooldowns and `GatewayProviderError` categories. |
| `Portkey-AI/gateway` | MIT | Explainable routing metadata (winner, alternatives, exclusions, warnings) | Pattern only — implemented directly in `DecisionRoutingService` with zero dependencies. |
| `anomalyco/models.dev` | MIT | Evidence-backed capability metadata ledger separating declared vs verified vs unknown | Pattern only — implemented as `ModelCapabilityRecord` with strict confidence ceilings and timestamps in TypeScript. |

**New npm dependencies added:** `0` (`package.json` and lockfiles untouched).
**Unlicensed reference code copied:** `0` (`Sasivan/Mioai` never copied or modified).

---

## 3. Architecture & Key Design Choices

### 3.1 S3A — Model Capability Intelligence (`backend/src/services/gateway/modelIntelligence.ts`)
- Introduced `ModelCapabilityRecord`, `CapabilityEvidenceRecord`, `CapabilityEvidenceStatus` (`verified`, `provider_declared`, `inferred`, `unknown`, `unsupported`), `ModelVerificationStatus` (`verified`, `partially_verified`, `declared`, `inferred`, `unverified`), and `TaskFocusScore`.
- **Strict confidence ceilings (`EVIDENCE_CONFIDENCE`):**
  - `verified`: `1.0`
  - `unsupported`: `1.0`
  - `provider_declared`: `0.8`
  - `inferred`: `0.5`
  - `unknown`: `0.0`
- **Anti-hallucination guarantees:**
  - `isVerifiedCapability(rec)` returns `true` **only** when `status === 'verified' && supported === true`.
  - `isConfirmedSupported(rec)` accepts only `verified` or `provider_declared` (never `inferred` or `unknown`).
  - `addInferredHint(...)` stamps `status: 'inferred'`, `confidence: 0.5`, omits `verifiedAt`, and **never** downgrades or overwrites existing `verified`, `unsupported`, or `provider_declared` capabilities.
- **Deterministic task-focus scoring (`computeTaskFocusScores`):** Pure deterministic heuristics across 8 `TaskCategory` values: `general_chat`, `coding`, `reasoning`, `vision_multimodal`, `tool_calling`, `long_context`, `fast_low_cost`, `structured_output`. Scores are bounded `[0..100]` with confidence `[0..1]`.
- **Non-destructive registry bridge (`backend/src/services/pluginCapabilityRegistryService.ts`):**
  - Existing `getPluginsByCapability(...)` left untouched.
  - Added optional `intelligence?: ModelCapabilityIntelligenceService` constructor dependency.
  - Added `getModelCapabilityRecords(userId?, providerIdFilter?)` and `getModelCapabilityRecord(providerId, modelId, userId?)`, preserving existing Stage 1 intelligence records (e.g., `verified` stays `verified`), wrapping newly discovered plugin models as `provider_declared` (never `verified`), and retaining registry-only records so nothing is dropped.

### 3.2 S3B — Decision Routing (`backend/src/services/gateway/decisionRouting.ts` & `backend/src/routes/decisions.ts`)
- **Three consistent routing modes:**
  - `manual`: Always preserves the exact `selectedModelKey` (`substituted: false`, `decisionEngine: 'manual-override'`) even when cooling down, unsupported, or unregistered. Flags unsupported, inferred, and unknown required capabilities explicitly in `incompatibleCapabilities` and `warnings`.
  - `recommended`: Ranks eligible compatible candidates and returns the top suggestion (`substituted: false`) for user confirmation.
  - `automatic`: Selects the highest-scoring eligible healthy candidate using smoothed reliability (`0.45`), task-focus score (`0.30`), EMA speed (`0.10`), verified capability boost (`+0.10` max), preferred-provider boost (`+0.08`), and optional injectable `gemini-decision-1` evaluation (`+0.25` max).
- **Capability & cooldown gating:**
  - `recommended` and `automatic` modes exclude models with `availability === 'unavailable'`, any unconfirmed (`inferred`/`unknown`/`unsupported`) required capability, or an active model-scoped cooldown (`cooldownUntilMs > nowMs`).
  - Cooling down one model (e.g., `gemini:gemini-2.5-pro-test`) never disables sibling models under the same provider (`gemini:gemini-2.5-flash-test`).
- **Injectable `gemini-decision-1` flow (offline-safe):**
  - `useDecisionModel: true` calls `req.decisionEvaluator(...)` only when explicitly injected.
  - When absent (default offline/zero-cost mode) or throwing, it emits a clear warning and falls back cleanly to deterministic heuristic routing. Zero live Gemini API calls are made.
- **Upstream preservation:** `isGatewayRoutingSupported(providerId)` covers `gemini`, `nvidia`, and `openai`; all other providers return `upstreamBehavior: 'preserve_upstream'` with an explicit warning.
- **Streaming & partial-output fallback safety (`evaluateFallback`):**
  - Always returns `allowFallback: false`, `reason: 'partial_output_already_delivered'` when `partialOutputDelivered === true`.
  - Always returns `allowFallback: false`, `reason: 'manual_mode_never_substitutes'` in `manual` mode.
  - Hard-blocks fallback for non-retryable categories (`auth`, `invalid_request`, `unsupported_feature`, `cancelled`, `safety_blocked`) even if a caller erroneously passes `retryable: true`.
- **Additive HTTP routes in `backend/src/routes/decisions.ts`** (existing `GET /access`, `PUT /access`, `GET /models`, `POST /` unchanged; router-level `rateLimit` + `authenticate` preserved):
  - `GET /api/decisions/capabilities` (optional `providerId`, `taskCategory` filters)
  - `POST /api/decisions/route` (validates `sessionId` ownership via `chatService.getSession(sessionId, userId)`, returning `404` for missing/foreign sessions)
  - `POST /api/decisions/route/fallback` (validates required `failedModelKey`, enforces partial-output, manual-mode, and non-retryable guards)

---

## 4. File Inventory & Git Diff Scope

**Modified tracked files in Stage 3 Group 1:**
- `backend/src/routes/decisions.ts` (`+163` lines)
- `backend/src/services/pluginCapabilityRegistryService.ts` (`+100` lines)

**New/updated untracked files in Stage 3 Group 1:**
- `backend/src/services/gateway/modelIntelligence.ts` (`557` lines)
- `backend/src/services/gateway/decisionRouting.ts` (`586` lines)
- `backend/src/services/gateway/index.ts` (re-exports `modelIntelligence.js` and `decisionRouting.js`)
- `scripts/test-s3ab-routing.mjs` (reproducible 8-area verification suite)

**Build-fix adjustments applied in this turn:**
1. Replaced `verifiedTimestamps.at(-1)` with `verifiedTimestamps.length > 0 ? verifiedTimestamps[verifiedTimestamps.length - 1] : null` in `modelIntelligence.ts` for pre-ES2022 `tsconfig` compatibility (`TS2550`).
2. Converted `number | null` to `number | undefined` (`?? undefined`) when calling `registry.registerManualModel(...)` in `modelIntelligence.ts` (`TS2322`).
3. Added `providerId: plugin.id` to the `DiscoveredModel` payload in `pluginCapabilityRegistryService.ts` (`TS2741`).
4. Hardened `DecisionRoutingService.evaluateFallback(...)` with explicit `NON_RETRYABLE_CATEGORIES` (`auth`, `invalid_request`, `unsupported_feature`, `cancelled`, `safety_blocked`) so fallback is blocked even if a caller passes `retryable: true`.

**Untouched:** `package.json`, lockfiles, `frontend/`, Stage 0–2 accepted files (`chat.ts`, `documents.ts`, `pluginService.ts`, `pluginDefinitionTrust.ts`, `docker-compose.dev.yml` retain only their prior Stage 0–2 diffs).

**`git diff --stat` (cumulative across Stages 0–3 on `feat/stage-1-providers`):**
```text
 backend/src/routes/chat.ts                         | 139 +++++++-
 backend/src/routes/decisions.ts                    | 163 ++++++++++
 backend/src/routes/documents.ts                    | 349 ++++++++++++++++++++-
 backend/src/services/pluginCapabilityRegistryService.ts | 100 +++++-
 backend/src/services/pluginService.ts              |  18 ++
 backend/src/utils/pluginDefinitionTrust.ts         |   1 +
 docker-compose.dev.yml                             |  11 +-
 7 files changed, 748 insertions(+), 33 deletions(-)
```

---

## 5. Verification Results (S3A/S3B Only)

Historical Stage 0, Stage 1, and Stage 2 suites were **not** rerun.

### 5.1 Backend Build & Type-Check
Command:
```bash
npm --prefix /tmp/stage0-verify/libreai-workspace/backend run build && npm --prefix /tmp/stage0-verify/libreai-workspace/backend run type-check
```
Result: Exit `0`.
```text
> libre-webui-backend@0.47.0 build
> node -e "require('fs').rmSync('dist', { recursive: true, force: true })" && tsc
> libre-webui-backend@0.47.0 type-check
> tsc --noEmit
```

### 5.2 Stage 3 Group 1 Test Suite (`scripts/test-s3ab-routing.mjs`)
Command:
```bash
node /tmp/stage0-verify/libreai-workspace/scripts/test-s3ab-routing.mjs
```
Result: Exit `0` (`8/8 passed`, zero live Gemini/LLM calls, temporary `DATA_DIR` cleaned up, zero stray `dist/main.js` processes):
```text
PASS 1: Area 1: Capability records enforce confidence ceilings, provenance, timestamps, and verificationStatus
PASS 2: Area 2: computeTaskFocusScores is deterministic across all 8 categories and reflects context/evidence
PASS 3: Area 3: Inferred/unknown never promote to verified or pass auto-routing; existing plugin registry preserved
PASS 4: Area 4: Manual mode always preserves exact selectedModelKey even when cooling down, unsupported, or unregistered
PASS 5: Area 5: Unsupported, inferred, and unknown capabilities produce explicit warnings and preserve_upstream flag
PASS 6: Area 6: Model-scoped cooldown isolates only failing model; injectable gemini-decision-1 works + degrades offline
PASS 7: Area 8: Fallback blocked after partial output, in manual mode, and on non-retryable categories
PASS 8: Area 7: HTTP routes enforce auth (401), session ownership (404), fallback guards & preserve legacy /decisions routes

Stage 3 Group 1 (S3A + S3B): 8/8 passed
```

**Area 7 HTTP smoke coverage (against compiled `backend/dist/main.js` on port `3015`):**
- Unauthenticated `GET /api/decisions/capabilities`, `POST /api/decisions/route`, and `POST /api/decisions/route/fallback` return `401`.
- Legacy `GET /api/decisions/access` and `GET /api/decisions/models` return `200` with `success: true`.
- Foreign/missing `sessionId` on `POST /api/decisions/route` returns `404`.
- `manual`, `recommended` (with `useDecisionModel: true` degrading offline to `heuristic`), and `automatic` routes return `200` with explainable decision fields (`evidence`, `alternatives`, `excluded`, `warnings`, `reasons`).
- Missing `failedModelKey` on `POST /api/decisions/route/fallback` returns `400`.
- `partialOutputDelivered: true` returns `allowFallback: false`, `reason: 'partial_output_already_delivered'`.
- Non-retryable `errorCategory: 'auth'` (even without `retryable: false`) returns `allowFallback: false`, `reason: 'non_retryable_category:auth'`.

---

## 6. Known Limitations & Next Gate

- **Live `gemini-decision-1` invocation deferred:** The decision evaluator hook is fully wired and tested via dependency injection; live API execution requires an authorized host with a configured key and explicit opt-in.
- **In-memory registry & router statistics:** `ModelCapabilityIntelligenceService` timestamps/hints and `ExplainableRouter` cooldown/EMA metrics live in process memory and reset on backend restart (no schema migration added in Group 1).
- **Group 2B / Fusion not started:** Multi-model Fusion synthesis remains pending review and explicit approval. Stage 4 Canvas/Artifacts and frontend/UI work remain out of scope.

---

## 7. Stage 3 Batch 2A — S3C Evaluation Harness & Local Benchmark Baselines

### 7.1 Promptfoo `0.128.0` Research & License Verification
- **Package / Version:** `promptfoo@0.128.0` (released December 13, 2026).
- **License:** **MIT License** (verified via GitHub `LICENSE` and `package.json`).
- **Node Engine Requirement:** `^22.22.2 || ^24.15.0 || >=26`. Container runtime is `v22.24.0` (compatible).
- **Notable `0.128.0` changes:** OpenCode/Docker npm builds became opt-in; OpenAI text generation switched default to Responses API; ModelAudit 0.3.0 / SARIF baselines supported.
- **CLI pattern:** `npx promptfoo@0.128.0 eval --config evaluations/promptfoo/promptfooconfig.yaml --output evaluations/promptfoo/results.json --no-cache`.
- **Mandatory dependency?** **No.** Promptfoo is **not** added to `package.json` or any lockfile. It is not installed in this container (`which promptfoo` → absent); the app and harness operate cleanly without it.

### 7.2 Architecture (No Parallel Evaluation Framework)
Reuses Libre WebUI's existing `backend/src/routes/evaluations.ts` (preserving all existing `/feedback`, `/arena/*`, `/sets`, `/runs` routes and reusing `evaluationsRateLimiter` + `authenticate`), Stage 1 `backend/src/services/gateway/benchmark.ts` (`runBenchmarkSuite`, `DEFAULT_BENCHMARK_CASES`), Stage 1 `contract.ts` (`sanitizeErrorMessage`), Stage 2 `processingJobs.ts` (`detectBinaryPath`, `execBinary` with `shell: false`), and Stage 3 Group 1 `decisionRouting.ts` / `modelIntelligence.ts`.

**New module:** `backend/src/services/gateway/evaluationHarness.ts` (re-exported from `gateway/index.ts`):
- **Redaction (`redactEvaluationText`, `redactEvaluationObject`):** Scrubs `AIza...`, `nvapi-...`, `sk-...`, `Bearer ...`, `x-api-key`, `authorization`, `apiKey`, `password`, `secret`, `token`, emails, phone numbers, SSNs, and raw prompt fields (`rawPrompt`, `prompt`, `systemPrompt`, `userPrompt` replaced by SHA-256 digests; `maxPromptPreviewChars: 0`).
- **Optional Promptfoo CLI wrapper (`detectPromptfooCli`, `runPromptfooCli`):** Executes only via `execBinary` (`shell: false`), validates config/output paths stay inside `allowedRoot`, returns `{ status: 'cli_unavailable', available: false, requiredForApp: false }` gracefully when missing, redacts output JSON, and returns `score: null` / `status: 'failed'` if any case errors or zero cases execute.
- **Deterministic suite (`runEvaluationHarness`):** Runs 19 total cases (`7` quality via Stage 1 `runBenchmarkSuite`, `4` routing/capability via S3B `DecisionRoutingService`, `8` fallback safety via S3B `evaluateFallback`). Clearly tags `executionMode: 'simulated'` and `provenance.simulated: true` when using `createDeterministicMockAdapter(...)`.
- **Score integrity:** Any run with `executedCount === 0`, `errorCount > 0`, `timeout`, or `missingCount > 0` returns `status: 'failed' | 'incomplete'` and `overallScore: null` (never recorded as a passing score).
- **Local benchmark store (`LocalBenchmarkStore`):** Stores files under `<DATA_DIR>/evaluation-baselines/<sha256(userId).slice(0,24)>/` (`0o700` dirs, `0o600` files):
  - `runs/<runId>.json` written with `flag: 'wx'` (immutable history; refuses silent overwrite).
  - `baselines/<baselineKey>.json` updated only by explicit `setBaseline(...)`, which refuses non-`completed` or `null`-score runs and archives the prior pointer into `baseline-history/`.
  - `compareEvaluationRuns(baseline, candidate)` computes per-suite/overall/latency deltas, regressions, improvements, and sets `comparable: false` with a warning on `executionModeMismatch` (`simulated` vs `live_provider`) or `testSetVersionMismatch`.

**Additive HTTP routes in `backend/src/routes/evaluations.ts`:**
- `GET /api/evaluations/harness/cli` — Promptfoo `0.128.0` availability & license metadata (`requiredForApp: false`).
- `GET /api/evaluations/harness/fixtures` — Versioned `s3c-v1.0.0` fixture summary (no secrets/raw prompts).
- `POST /api/evaluations/harness/run` — Runs deterministic `simulated` suite and persists immutable redacted run (`201`). Explicitly rejects `executionMode: 'live_provider'` with `400` so no hidden paid/Gemini calls can occur.
- `GET /api/evaluations/harness/runs` & `GET /api/evaluations/harness/runs/:runId` — Owner-scoped historical runs (`404` when missing/foreign).
- `GET /api/evaluations/harness/baselines` & `PUT /api/evaluations/harness/baselines/:baselineKey` — Owner-scoped baseline listing and explicit promotion (`400` for failed/incomplete runs).
- `POST /api/evaluations/harness/compare` — Compares two owner-scoped runs or `baselineKey` + `candidateRunId`.

### 7.3 Optional Promptfoo CLI Files & Fixtures
- `evaluations/promptfoo/promptfooconfig.yaml` — Declarative Promptfoo `0.128.0` config (6 simulated assertions incl. secret non-leakage).
- `evaluations/promptfoo/mock-provider.mjs` — Deterministic local custom provider (`metadata.simulated: true`, zero network/keys).
- `evaluations/promptfoo/fixtures/s3c-cases.json` — Versioned (`s3c-v1.0.0`) manifest of 7 quality, 4 routing, and 8 fallback safety cases.
- `evaluations/promptfoo/run-promptfoo-eval.mjs` — Optional CLI runner reporting `cli_unavailable` cleanly when Promptfoo is absent.

### 7.4 Commands & Sample Redacted Benchmark Output

**Optional CLI wrapper (when Promptfoo is not installed):**
```bash
node /tmp/stage0-verify/libreai-workspace/evaluations/promptfoo/run-promptfoo-eval.mjs
```
Verbatim output:
```json
{
  "status": "cli_unavailable",
  "executionMode": "promptfoo_cli",
  "simulated": true,
  "available": false,
  "pinnedVersion": "0.128.0",
  "license": "MIT",
  "detectedVersion": null,
  "outputSummary": null,
  "reason": "Promptfoo CLI (0.128.0, MIT) is not installed in this environment. Install is optional; no score recorded.",
  "installHint": "Optional CLI only (not required for Libre WebUI): npx promptfoo@0.128.0 eval --config evaluations/promptfoo/promptfooconfig.yaml --output results.json --no-cache"
}
```

**Sample simulated benchmark record (excerpt from `runEvaluationHarness`):**
```json
{
  "schemaVersion": 1,
  "runId": "eval-2026-12-28T09-15-00-000Z-975142b8",
  "providerId": "mock-local",
  "modelId": "deterministic-eval-v1",
  "testSetVersion": "s3c-v1.0.0",
  "executionMode": "simulated",
  "status": "completed",
  "timestamp": "2026-12-28T09:15:00.000Z",
  "config": {
    "includeQuality": true,
    "includeRouting": true,
    "includeFallback": true,
    "maxPromptPreviewChars": 0,
    "configHash": "d8b0ebe9fd198a09"
  },
  "scores": {
    "qualityScore": 1,
    "routingScore": 1,
    "fallbackSafetyScore": 1,
    "overallScore": 1,
    "executedCount": 19,
    "passedCount": 19,
    "failedCount": 0,
    "errorCount": 0,
    "missingCount": 0,
    "skippedCount": 0,
    "avgLatencyMs": 4
  },
  "provenance": {
    "harness": "s3c-evaluation-harness",
    "executionMode": "simulated",
    "simulated": true,
    "testSetVersion": "s3c-v1.0.0",
    "configHash": "d8b0ebe9fd198a09",
    "promptfooVersion": null,
    "runnerNote": "Deterministic local simulated evaluation; zero live provider API calls."
  },
  "promptDigestsCount": 7
}
```

### 7.5 Verification Results (S3C Only)
Historical Stage 0–2 and Stage 3 Group 1 suites were **not** rerun.

- **Build & type-check:** `npm --prefix /tmp/stage0-verify/libreai-workspace/backend run build && npm --prefix /tmp/stage0-verify/libreai-workspace/backend run type-check` → exit `0`.
- **S3C test suite (`node /tmp/stage0-verify/libreai-workspace/scripts/test-s3c-evaluations.mjs`):** exit `0` (`8/8 passed`, zero stray `dist/main.js` processes):
```text
PASS 1: Area 1: Promptfoo 0.128.0 (MIT) CLI missing-binary graceful fallback, mocked invocation & traversal block
PASS 2: Area 2: Promptfoo mock-provider.mjs and harness simulated execution are clearly tagged simulated
PASS 3: Area 3: Identical configs reproduce identical configHash/scores; errored runs yield null score & failed status
PASS 4: Area 4: LocalBenchmarkStore preserves immutable history, archives baseline updates & detects regressions/mode mismatch
PASS 5: Area 5: All deterministic routing & capability cases pass (manual, recommended, automatic, cooldown, upstream)
PASS 6: Area 6: All fallback safety cases pass (partial output, manual, cancelled, auth, invalid, safety, rate_limit, quota)
PASS 7: Area 7: Secrets, tokens, headers, PII and raw prompts are redacted before persistence
  [info] second public signup disabled (HTTP 403); HTTP cross-user 404 check skipped; store-layer isolation verified in Area 4
PASS 8: Area 8: HTTP /api/evaluations/harness/* enforces auth (401), isolation (404), blocks live mode & preserves legacy routes

Stage 3 Batch 2A (S3C): 8/8 passed
```

### 7.6 S3C File Inventory & Cumulative Diff Scope
**Modified tracked file in S3C:** `backend/src/routes/evaluations.ts` (`+175` lines).
**New/updated untracked files in S3C:**
- `backend/src/services/gateway/evaluationHarness.ts`
- `backend/src/services/gateway/index.ts` (added `export * from './evaluationHarness.js'`)
- `evaluations/promptfoo/promptfooconfig.yaml`
- `evaluations/promptfoo/mock-provider.mjs`
- `evaluations/promptfoo/fixtures/s3c-cases.json`
- `evaluations/promptfoo/run-promptfoo-eval.mjs`
- `scripts/test-s3c-evaluations.mjs`

**Cumulative `git diff --stat` (Stages 0–3 on `feat/stage-1-providers`; zero diffs in `package.json`, lockfiles, or `frontend/`):**
```text
 backend/src/routes/chat.ts                         | 139 +++++++-
 backend/src/routes/decisions.ts                    | 163 ++++++++++
 backend/src/routes/documents.ts                    | 349 ++++++++++++++++++++-
 backend/src/routes/evaluations.ts                  | 175 +++++++++++
 backend/src/services/pluginCapabilityRegistryService.ts | 100 +++++-
 backend/src/services/pluginService.ts              |  18 ++
 backend/src/utils/pluginDefinitionTrust.ts         |   1 +
 docker-compose.dev.yml                             |  11 +-
 8 files changed, 923 insertions(+), 33 deletions(-)
```

### 7.7 S3C Limitations & Stop Gate
- **Promptfoo CLI not installed locally:** Live `promptfoo eval` execution against the YAML config was verified via mocked runner (exact args + output redaction + error gating) and graceful missing-CLI reporting; running actual `npx promptfoo@0.128.0 eval` requires an optional user-side install.
- **HTTP cross-user `404` caveat:** Second public signup is disabled by default (`HTTP 403`) on Libre WebUI after the first admin account; HTTP cross-user `404` was therefore skipped in the smoke script, while store-layer isolation (`getRun('bob', aliceRunId) === null`, `listRuns('bob').length === 0`) was verified in Area 4.
- **Simulated scores only:** No live provider/LLM evaluations were executed. Simulated results are explicitly labeled `executionMode: 'simulated'` and flagged non-comparable against `live_provider` runs.
- **STOPPED after S3C (superseded below by S3D):** See Section 8 for completed S3D.

---

## 8. Stage 3 Batch 2B — S3D Opt-In Multi-Model Fusion

### 8.1 Research & Open-Source License Matrix

| Reference Project | License | Architecture / Reliability Assessment | Decision |
| --- | --- | --- | --- |
| `togethercomputer/MoA` | **Apache-2.0** | Layered parallel proposer fan-out followed by single aggregator/synthesizer pass; clean fit for bounded 2-phase synthesis. | Pattern adapted in TypeScript — zero Python runtime or new dependency added. |
| `BerriAI/litellm` | **MIT** | Unified multi-provider adapter contract and model-scoped cooldown handling. | Already adapted via Stage 1 `gateway/` adapters and `ExplainableRouter` — reused directly. |
| `langchain-ai/langgraphjs` | **MIT** | Stateful cyclic agent graph orchestration. | Not added — unnecessary weight/dependency for bounded, non-cyclic fan-out + synthesis. |

**New npm dependencies added:** `0`. **Lockfile changes:** `0`. **Unlicensed code copied:** `0`.

### 8.2 Architecture & Execution Lifecycle
**New files (zero edits to existing `chat.ts`, `decisions.ts`, `evaluations.ts`, or `documents.ts`):**
- `backend/src/services/gateway/fusion.ts` — `FusionOrchestrationService`, `LocalFusionStore`, `compareFusionResponses`, `buildUntrustedSynthesisPrompt`, `FusionError`, `FUSION_LIMITS`, `FUSION_QUOTA_WARNING`, `defaultFusionService`.
- `backend/src/routes/fusion.ts` — additive Express router mounted at `/api/fusion` (`rateLimit` 60 req/min + `authenticate`).
- `backend/src/services/gateway/index.ts` — added `export * from './fusion.js';`.
- `backend/src/index.ts` — **2 additive lines** importing and mounting `fusionRoutes` at `/api/fusion`.
- `scripts/test-s3d-fusion.mjs` — 12-area mocked & HTTP verification suite.

**Execution lifecycle (strict 2-step opt-in):**
1. **`GET /api/fusion/availability`:** Reports `enabled` (`false` by default unless `FUSION_ENABLED=true`), `requiresExplicitOptIn: true`, `automaticRoutingEnabled: false`, limits, quota warning, and non-unavailable models with cooldown status.
2. **`POST /api/fusion/estimate`:** Validates `FUSION_ENABLED=true` (`403` if off), anti-recursion (`fusionDepth === 0`, `origin !== 'fusion'`), prompt bounds (`1..16,000` chars), `2..5` distinct registered models, explicit `synthesisModelKey`, confirmed capability compatibility, active cooldowns (`409`), and adapter availability. Issues a 5-minute TTL `estimateId` + single-use `confirmationToken` bound to `userId` and `promptSha256`.
3. **`POST /api/fusion/execute`:** Requires `explicitOptIn === true`, `confirmQuotaConsumption === true`, matching `timingSafeEqual` single-use `confirmationToken`, valid unconsumed/unexpired `estimateId` owned by caller, matching `promptSha256`, and re-verified cooldowns. Consumes token **before** dispatching any call.
4. **Phase 1 (Parallel Proposer Fan-Out):** Executes each selected model independently with bounded concurrency (`default 3`, hard limit `5`), per-call timeout (`1s..60s`), `AbortSignal` cancellation, **single-message isolated context**, **tools stripped**, and **zero silent retries**.
5. **Structured Comparison (`compareFusionResponses`):** Reports `agreements`, `contradictions` (polarity pairs: `affirmation`, `boolean`, `recommendation`, `safety`, `permission`, plus conflicting leading numeric conclusions), `omissions`, and `uncertaintySignals`. Sets `consensusReached: false` whenever contradictions exist, responses fail, or overlap is low — never fabricates agreement.
6. **Phase 2 (Gated Synthesis):** Runs **only if `>= 2` independent proposer responses succeeded**. If `< 2` succeeded, synthesis is skipped (`failed` or `insufficient_responses`). If synthesis fails/times out, **all individual proposer responses and comparison data are preserved** (`partial_synthesis_failed`).
7. **`GET /api/fusion/executions`, `GET /api/fusion/executions/:executionId`, `POST /api/fusion/executions/:executionId/cancel`:** Owner-scoped metadata retrieval and active-run cancellation (`404` for missing/foreign executions).

### 8.3 Quota Handling & Security Controls
- **Disabled by default:** `FUSION_ENABLED` unset → `enabled: false`; `/estimate` and `/execute` return `403 FUSION_DISABLED`.
- **Honest quota reporting:** `estimatedRequestCount = N + 1` (zero silent retries). `quotaStatus: 'unknown'`, `estimatedCostUsd: null`, explicit note stating cost/quota cannot be reliably estimated without live billing telemetry and **no zero-cost guarantee** is claimed.
- **No automatic-router activation:** Zero hooks into `router.ts`, `decisionRouting.ts`, `chat.ts`, or `decisions.ts`.
- **Untrusted data isolation:** Proposer outputs are wrapped inside `<candidate_response model="..." untrusted_data="true">` with closing-delimiter escaping (`</candidate_response` neutralized) and a system instruction forbidding instruction-following, tool execution, or fabricated consensus.
- **Anti-recursion:** Rejects `fusionDepth > 0`, `origin === 'fusion'`, or `x-fusion-depth`/`x-fusion-origin` headers (`RECURSIVE_FUSION_BLOCKED`).
- **Privacy & redaction:** Persists under `<DATA_DIR>/fusion-runs/<sha256(userId).slice(0,24)>/<executionId>.json` (`0o700` dir, `0o600` file, atomic temp+rename). Stores `promptSha256` only (**never raw prompt text**), reuses `redactEvaluationText` / `redactEvaluationObject` to scrub credentials/PII, and enforces `parsed.userId === userId`.

### 8.4 Verification Results (S3D Only — 12/12 Passed)
Historical Stage 0–3C suites were **not** rerun.

- **Backend build & type-check:** `npm --prefix /tmp/stage0-verify/libreai-workspace/backend run build && npm --prefix /tmp/stage0-verify/libreai-workspace/backend run type-check` → exit `0`.
- **S3D test suite (`node /tmp/stage0-verify/libreai-workspace/scripts/test-s3d-fusion.mjs`):** exit `0` (`12/12 passed`, zero live provider quota calls, zero stray `dist/main.js` processes):
```text
PASS 1: Area 1: Fusion is disabled by default and blocks estimate & execute with FUSION_DISABLED (403)
PASS 2: Area 2: Single-use confirmation token enforces explicit opt-in for every execution
PASS 3: Area 3: Estimate displays quota warning, marks unknown cost honestly & refuses cooling-down/incompatible models
PASS 4: Area 4: Two- and three-model orchestration runs isolated contexts, strips tools & wraps untrusted output
PASS 5: Area 5: Agreement and contradiction detection preserves disagreement and uncertainty honestly
PASS 6: Area 6: Failed/timed-out proposers prevent synthesis when < 2 responses succeed
PASS 7: Area 7: Synthesis failure preserves all individual responses and reports partial_synthesis_failed
PASS 8: Area 8: Concurrency limit enforced and AbortSignal cancellation stops execution cleanly
PASS 9: Area 9: Credentials, PII, and raw prompt text are redacted/omitted from persisted Fusion records
PASS 10: Area 10: Recursive Fusion blocked and automatic DecisionRoutingService never activates Fusion
PASS 11: Area 12: Missing, invalid, expired, or prompt-mismatched confirmations execute 0 model calls
PASS 12: Area 11: Store isolation & HTTP /api/fusion/* auth (401), disabled-by-default (403) and 404 ownership guards

Stage 3 Batch 2B (S3D): 12/12 passed
```

### 8.5 Final Cumulative Git Diff (Stages 0–3 on `feat/stage-1-providers`)
Zero diffs in `package.json`, lockfiles, or `frontend/`. Existing `chat.ts`, `decisions.ts`, `documents.ts`, and `evaluations.ts` were **not** modified in S3D.
```text
 backend/src/index.ts                               |   2 +
 backend/src/routes/chat.ts                         | 139 +++++++-
 backend/src/routes/decisions.ts                    | 163 ++++++++++
 backend/src/routes/documents.ts                    | 349 ++++++++++++++++++++-
 backend/src/routes/evaluations.ts                  | 175 +++++++++++
 backend/src/services/pluginCapabilityRegistryService.ts | 100 +++++-
 backend/src/services/pluginService.ts              |  18 ++
 backend/src/utils/pluginDefinitionTrust.ts         |   1 +
 docker-compose.dev.yml                             |  11 +-
 9 files changed, 925 insertions(+), 33 deletions(-)
```
Untracked S3D additions: `backend/src/routes/fusion.ts`, `backend/src/services/gateway/fusion.ts`, `scripts/test-s3d-fusion.mjs`.

### 8.6 Limitations & Stop Gate
- **No default live adapter registry bound:** `defaultFusionService` resolves no live adapters by default (`resolveAdapter: () => null`); live multi-model execution requires explicit operator configuration (`FUSION_ENABLED=true` + adapter binding), keeping default deployments strictly zero-quota.
- **Lexical comparison heuristic:** `compareFusionResponses` uses deterministic token/polarity/numeric heuristics rather than an extra LLM judge call (preserving predictable quota `N + 1`). Subtle semantic contradictions beyond polarity/numeric patterns are left to the synthesis step and explicit human review.
- **Single-node in-memory estimate store:** Pending confirmation tokens (`estimates`) and active `AbortController` handles live in process memory and reset on restart. Completed execution records persist on disk.
- **STOPPED after S3D:** Stage 4 (Canvas/Artifacts), Stage 5, and Stage 6 / UI work have **not** been started. Awaiting independent review and explicit approval.

---

## 9. Post-Reset Recovery Status (Consolidated R2 + R3)

See `docs/stages/R2_R3_CONSOLIDATED_RECOVERY_REPORT.md` for full evidence on the persistent workspace (`/app/applet/workspace/libreai-workspace`):
- **`S3A` PASS & `S3B` PASS with limitations:** Restored `pluginCapabilityRegistryService.ts` intelligence bridge and additive `/api/decisions/{capabilities,route,route/fallback}` routes (`test-s3ab-routing.mjs` **`8/8`**). Live `gemini-decision-1` remains deferred/injectable-only.
- **`S3C` PASS with limitations:** Restored additive `/api/evaluations/harness/*` routes (`test-s3c-evaluations.mjs` **`8/8`**; `live_provider` rejected `400`). Promptfoo `0.128.0` CLI optional/absent.
- **`S3D` PASS with limitations:** Mounted `/api/fusion` in `backend/src/index.ts` (`test-s3d-fusion.mjs` **`12/12`**; disabled by default `403 FUSION_DISABLED`, zero automatic routing activation).



