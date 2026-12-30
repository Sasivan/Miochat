# ORCA Parallel Model Execution (Fusion) Verification Report

**Audit Role:** ORCA — Offline Independent Verification  
**Primary Modules Inspected:**
- `backend/src/services/gateway/fusion.ts` (`FusionOrchestrationService`, `LocalFusionStore`, `defaultFusionService`, `buildUntrustedSynthesisPrompt`, `compareFusionResponses`)
- `backend/src/routes/fusion.ts` (`/api/fusion/*`)
- `backend/src/services/gateway/modelIntelligence.ts` (`ModelCapabilityIntelligenceService`)
- `frontend/src/components/chat/FusionPanel.tsx` & `frontend/src/components/ChatInput.tsx`

**Distinction Notice:** All concurrency, timeout, cancellation, and synthesis checks below were executed offline against **synchronized deterministic mock `ProviderAdapter` implementations**. Zero live external or paid API endpoints were called.

---

## 1. Synchronized Mock-Adapter Concurrency & Feature Proof (`FusionOrchestrationService`)

Verified empirically via two standalone `node --input-type=module` harnesses running compiled `backend/dist/services/gateway/fusion.js` with isolated temp `DATA_DIR`.

| Test ID | Verification Goal | Setup & Command | Expected Result | Actual Result | Status |
| --- | --- | --- | --- | --- | --- |
| PAR-01 | **True Concurrent Overlapping Execution** across distinct providers | 2 mock proposers (`mock-openai`, `mock-anthropic`, 80ms each) coordinated with a shared barrier releasing only once `inFlight >= 2`, plus judge (`mock-gemini`, 90ms) | `maxInFlight >= 2`; proposers execute concurrently rather than sequentially | `maxInFlight = 2`, total wall clock `192 ms` (includes sequential judge phase + JSON atomic disk write; sum of latencies `250 ms`); `CONCURRENCY_SYNTHESIS_ISOLATION: PASS` | **PASS** (Mocked Adapters) |
| PAR-02 | **Independent Draft Retention & Disagreement Detection** | `mock-openai` returns `"Yes, enable TLS..."` and `mock-anthropic` returns `"No, avoid extra hops; however..."` | Both original drafts retained verbatim in `proposerResponses[]`; `comparison` detects contradiction / non-consensus | Both drafts retained intact in `execRes.proposerResponses[0..1]`; `comparison.contradictions.length >= 1` / `consensusReached === false` | **PASS** |
| PAR-03 | **Opt-in Judge Synthesis Separate from Drafts + Untrusted Prompt Delimiters** | Judge adapter (`mock-gemini`) inspects `req.messages` passed to `chat()` | Drafts wrapped inside `<candidate_response untrusted_data="true">...</candidate_response>` and synthesized response stored only under `execRes.synthesis` | `judgeReceivedUntrustedTag = true`; `synthesis.status === 'completed'` and `synthesis.content !== proposerResponses[0].content` | **PASS** |
| PAR-04 | **Partial Failure & Per-Model Timeout** | `mock-openai` completes in 30ms; `mock-anthropic` hangs (`2500ms`) past `timeoutMs: 1000` | Fast draft preserved (`succeeded`), slow proposer marked `timed_out`, aggregate status `insufficient_responses`, synthesis safely `skipped` | `PARTIAL_TIMEOUT_SYNTHESIS_SKIPPED: PASS`; `status === 'insufficient_responses'`, `mock-openai: succeeded`, `mock-anthropic: timed_out`, `synthesis.status === 'skipped'` | **PASS** |
| PAR-05 | **Mid-Flight Cancellation & Cross-User Isolation** | Start execution (`4000ms` mock adapters), invoke `cancelExecution('bob', executionId)` then `cancelExecution('alice', executionId)` | Non-owner cancel returns `{ cancelled: false }`; owner cancel aborts both in-flight adapters cleanly | `bob` -> `{ cancelled: false }`; `alice` -> `{ cancelled: true }`; run finishes `status === 'cancelled'` with all proposers `cancelled` | **PASS** |
| PAR-06 | **Execution History & Owner Scoping** | Query `listExecutions('alice')` vs `listExecutions('bob')` backed by `LocalFusionStore` | Owner-hashed directory isolation (`0o700` dir, `0o600` files, redacted prompts) returns 1 record for `alice`, 0 for `bob` | `alice` count = `1`; `bob` count = `0` | **PASS** |
| PAR-07 | **2-Step Confirmation Token, Single-Use Replay Protection & Quota Disclosure** | Run `estimate()` then `execute()` twice with same token; test missing opt-in and `FUSION_ENABLED=false` | First `execute()` succeeds; replay throws `CONFIRMATION_TOKEN_ALREADY_USED` (409); `estimate()` reports `estimatedRequestCount: 3`, `estimatedCostUsd: null`, `FUSION_QUOTA_WARNING`; disabled fails closed (403) | Replay threw `409`; estimate surfaced `FUSION_QUOTA_WARNING` and `estimatedCostUsd: null`; `test-s6a-gateway-routes.mjs` verified 4/4 quota & opt-in guards | **PASS** |

---

## 2. Production HTTP Route Wiring & UI Control Audit (`FAIL` Findings)

| Test ID | Check Target | Command / File Inspection | Expected Result | Actual Result | Status |
| --- | --- | --- | --- | --- | --- |
| FUS-HTTP-01 | **Production `defaultFusionService` Registry & Adapter Binding** | Inspection of `backend/src/services/gateway/fusion.ts:1041–1044` + live call with `FUSION_ENABLED=true` | `defaultFusionService` resolves user-configured providers from `PluginCapabilityRegistryService`, concrete `ProviderAdapter`s, and per-user decrypted keys (`pluginCredentialsService`) | `defaultFusionService` is constructed with **empty** `new ModelCapabilityIntelligenceService()` and `resolveAdapter: () => null` (and uses synchronous `resolveSecret?: (ref?: string) => string \| undefined` rather than async user credential lookup). `getAvailability()` returned **`models: []`** and `estimate()` threw **`UNKNOWN_MODEL (400)`** (`ORCA-DEF-001`) | **FAIL** |
| FUS-HTTP-02 | **In-Flight Cancellation from `FusionPanel.tsx` UI** | Inspection of `backend/src/routes/fusion.ts` & `frontend/src/components/chat/FusionPanel.tsx:311–350, 541–552` | User can cancel an active first-time Fusion execution mid-flight via Cancel button | `POST /api/fusion/execute` waits until execution finishes before returning `executionId`, and `FusionPanel` guards `handleCancel` behind `activeExecution?.executionId`. An in-flight execution has no `executionId` in UI state to abort until it has already completed (`ORCA-DEF-002`) | **FAIL** |
| FUS-HTTP-03 | **Real External Paid Multi-Provider Execution** | Live OpenAI + Anthropic + Gemini concurrent Fusion call | End-to-end network execution against paid endpoints | Blocked by strict offline / ₹0 spend rule + `ORCA-DEF-001` adapter wiring defect | **BLOCKED** |

---

## 3. Summary Diagnosis

The mathematical & orchestration engine (`FusionOrchestrationService`) is genuinely parallel (`runBoundedConcurrency` + per-call `AbortController` + barrier-verified overlap), safe against prompt injection across models (`<candidate_response untrusted_data="true">`), and strict on opt-in and quota confirmation. However, **because `defaultFusionService` is left unwired (`resolveAdapter: () => null`, empty capability registry, no async per-user secret lookup), end users cannot actually execute multi-provider Fusion through the live Express HTTP API or `FusionPanel` UI.**
