# Stage 1 Report — Provider Integrations & Model Intelligence (Final QA Revision)

**Foundation:** `libre-webui/libre-webui` `v0.47.0` (`686b7ee98f1830c1c61d3c714f832732411e38b5`, Apache-2.0)  
**Branch:** `feat/stage-1-providers` (inside `/tmp/stage0-verify/libreai-workspace`)  
**Stop Gate Status:** **Stage 1 QA Corrections Complete (Mocked Verification) — Stopped Awaiting Independent Review & Approval**

---

## 1. Final Substage Verdicts Summary

| Substage | Scope | Verdict | Notes |
| --- | --- | --- | --- |
| **S1A** | Gemini Integration (`plugins/gemini.json`, `geminiProtocol.ts`, `GeminiNativeAdapter`) | **PARTIAL** | All mocked protocol & direct adapter tests pass (`test-s1a-gemini.mjs`: `6/6`, `test-s1a-gemini-adapter.mjs`: `6/6`). Live Gemini API call intentionally **NOT TESTED** (no authorization / mocked-only rule). |
| **S1B** | NVIDIA NIM Integration (`plugins/nvidia.json`, `createNvidiaAdapter`) | **PARTIAL** | Manifest & mocked chat/stream/tool/discovery tests pass (`2/2` inside `test-s1bc-providers.mjs`). Live NVIDIA NIM API call intentionally **NOT TESTED** (mocked-only rule). |
| **S1C** | Generic Provider Contract, Error Normalization & SSRF Guard | **PASS** | Reusable `OpenAICompatibleAdapter` verified across two distinct mocked base URLs; error normalization (`quota` vs `rate_limit`), `Retry-After`, secret redaction, and SSRF/header guard pass (`3/3` inside `test-s1bc-providers.mjs`). |
| **S1D** | Evidence-Based Model Capability Registry & Discovery | **PASS** | Deterministic `${providerId}:${modelId}` keys, `unknown < provider_declared < unsupported < verified` precedence, duplicate prevention, and non-destructive discovery failure handling pass (`1/1` inside `test-s1de-intelligence.mjs`). |
| **S1E** | Deterministic Benchmark Harness & Optional Explainable Router | **PASS** | 7-category offline benchmark suite skips unsupported capabilities and nulls unknown cost; router preserves exact manual model **with explicit `compatible`, `incompatibleCapabilities`, and `warnings` reporting**, enforces model-scoped 429 cooldowns, smoothed reliability prior, and forbids partial-stream fallback (`2/2` inside `test-s1de-intelligence.mjs`). |

> **Honest Verdict Note:** `S1A` and `S1B` remain **PARTIAL** strictly because live API requests to Google Gemini and NVIDIA NIM were **not authorized or executed**. All **20/20** reproducible mocked Stage 1 tests pass.

---

## 2. QA Corrections Applied

1. **Reproducible `GeminiNativeAdapter` test script (`scripts/test-s1a-gemini-adapter.mjs`)**
   - Replaced the prior ad-hoc inline `node --input-type=module` check (where 3/4 assertions passed and the 4th failed only because it wrongly expected `'rate_limit'` instead of `'quota'`) with a committed reproducible `node:test` script (`6/6` passing).
   - Verifies `discoverModels()`, `chat()`, `streamChat()`, HTTP `429` model-scoped `quota` (`modelScoped: true`, `retryable: true`, `retryAfterMs: 12000`, secret redacted to `[REDACTED]`), HTTP `429` generic `rate_limit` (`modelScoped: false`, `retryable: true`, `retryAfterMs: 7000`), and model-specific conversion parity.
2. **Gemini model-specific conversion parity**
   - Updated `scripts/test-s1a-gemini.mjs` to pass an explicit model ID (`'gemini-2.5-flash'`) to `toGeminiContents(messages, 'gemini-2.5-flash')`.
   - Added dedicated parity test in `scripts/test-s1a-gemini-adapter.mjs` verifying:
     - `toGeminiContents(storedMessages, 'gemini-2.5-flash')` retains model-scoped `thoughtSignature` metadata, whereas `toGeminiContents(storedMessages, 'gemini-2.5-pro')` drops it (matching `readGeminiThoughtSignatures`).
     - `GeminiNativeAdapter.chat()` serialized request body matches direct `toGeminiContents` / `toGeminiTools` output for `systemInstruction`, `contents`, and `tools`.
     - Model-specific `generationConfig` matches `geminiSamplingConfig`: `'gemini-2.5-flash'` keeps `temperature` & `topP`; `'gemini-3.6-flash'` omits both per `geminiIgnoresSampling`.
3. **Manual routing capability incompatibility warning (`backend/src/services/gateway/router.ts`)**
   - Added typed fields to `RoutingDecision`: `compatible: boolean`, `incompatibleCapabilities: CapabilityName[]`, `warnings: string[]`.
   - In `manual` mode: exact user-selected model is **always preserved** without override, while unsupported or unverified/unknown required capabilities are explicitly reported in `incompatibleCapabilities` and `warnings`, with `compatible: false`. Missing manual model keys also report `compatible: false` with an explicit warning.
   - Added deterministic tests in `scripts/test-s1de-intelligence.mjs` covering incompatible manual selection, compatible manual selection, and missing manual model key.

---

## 3. Clarification: `quota` vs. `rate_limit` Classification (HTTP 429)

Per `backend/src/services/gateway/contract.ts` (`classifyProviderError`, lines 253–261):
- **Trigger for `category: 'quota'`**: HTTP `429` whose sanitized error text matches `/quota|billing|insufficient_quota|exceeded your current quota/i`.
  - `modelScoped`: `isModelScopedQuotaMessage(safeMsg)` (matches `/per[_ -]?model|limit:\s*0\b|free[_ -]?tier.*model|quota exceeded for metric|model.*quota/i`).
  - `retryable`: `modelScoped` (`true` when quota is model-scoped so routing may fall back to another model; `false` when account/billing-wide).
- **Trigger for `category: 'rate_limit'`**: HTTP `429` **without** quota/billing wording.
  - `modelScoped`: `false` (generic transient rate limit).
  - `retryable`: `true`.
- **Both categories** parse `Retry-After` (delta seconds or HTTP date, clamped to `[0, 3_600_000]` ms) and redact secrets via `sanitizeErrorMessage`.

> **Historical Correction Note:** The earlier inline check tested `"Quota exceeded for metric with key <FAKE>"` (which matches both the `quota` regex and `isModelScopedQuotaMessage`) and mistakenly asserted `category === 'rate_limit'`. That prior inline run actually yielded **3 passed, 1 failed assertion** — never 4/4. The contract classification (`category: 'quota'`, `modelScoped: true`, `retryable: true`) is confirmed intentional and is now accurately tested alongside the separate `'rate_limit'` branch in `scripts/test-s1a-gemini-adapter.mjs`.

---

## 4. Exact Verification Commands & Results

### Backend Build & Type Check
- `npm --prefix /tmp/stage0-verify/libreai-workspace/backend run build` → **PASS** (exit `0`).
- `npm --prefix /tmp/stage0-verify/libreai-workspace/backend run type-check` → **PASS** (exit `0`, `tsc --noEmit`).

### Stage 1 Deterministic Mocked Tests (`node v22.24.0`) — **20/20 PASS**
1. `node /tmp/stage0-verify/libreai-workspace/scripts/test-s1a-gemini.mjs` → **PASS (6/6, `93.97 ms`)**
   - Normal completion + usage (including thoughts) + `finishReason`
   - SSE streaming + thought/reasoning parts + final usage
   - History (`toGeminiContents(..., 'gemini-2.5-flash')`), system instruction, multimodal inline image, tool call round-trip
   - Safety blocks & `promptFeedback.blockReason`
   - Malformed stream, 401/429/5xx, timeout, `AbortSignal` cancellation
   - Paginated model discovery + `logRedaction.ts` secret stripping + thinking config
2. `node /tmp/stage0-verify/libreai-workspace/scripts/test-s1a-gemini-adapter.mjs` → **PASS (6/6, `57.83 ms`)**
   - `discoverModels()` (`?pageSize=1000`, `redirect: 'error'`, filters `text-embedding-004`)
   - `chat()` normalization (`content`, `finishReason`, camelCase `usage`)
   - `streamChat()` SSE concatenation + `done` + `usage`
   - HTTP `429` model-scoped quota (`category: 'quota'`, `modelScoped: true`, `retryable: true`, `retryAfterMs: 12000`, secret redacted to `[REDACTED]`)
   - HTTP `429` generic rate limit (`category: 'rate_limit'`, `modelScoped: false`, `retryable: true`, `retryAfterMs: 7000`)
   - Model-specific conversion parity (`toGeminiContents` thoughtSignature scoping for `gemini-2.5-flash` vs `gemini-2.5-pro`, `GeminiNativeAdapter` body match vs direct protocol, `geminiSamplingConfig` for `gemini-2.5-flash` vs `gemini-3.6-flash`)
3. `node /tmp/stage0-verify/libreai-workspace/scripts/test-s1bc-providers.mjs` → **PASS (5/5, `52.76 ms`)**
   - `plugins/nvidia.json` schema conformance
   - `createNvidiaAdapter` chat, streaming, chunked tool calls, `/v1/models` discovery
   - `OpenAICompatibleAdapter` across two distinct mocked base URLs
   - Error normalization, `Retry-After`, secret redaction
   - `ssrfGuard.ts` blocking metadata, private/loopback IPs, insecure HTTP, userinfo, and privileged header overrides
4. `node /tmp/stage0-verify/libreai-workspace/scripts/test-s1de-intelligence.mjs` → **PASS (3/3, `25.43 ms`)**
   - Registry prevents name-based inference, duplicates, and destructive discovery failures
   - Benchmark suite covers 7 categories, skips unsupported, nulls unknown cost
   - Router enforces manual model preservation + explicit `compatible`/`incompatibleCapabilities`/`warnings` reporting (incompatible, compatible, and missing cases), capability constraints, model-scoped 429 cooldown, and blocks partial-stream fallback

### Intentionally NOT TESTED (Unchanged)
- Live Google Gemini API call (not authorized; `GEMINI_API_KEY` never accessed).
- Live NVIDIA NIM API call (not authorized; no `NVIDIA_API_KEY` used).
- Unrelated earlier baseline upstream suites were not re-run for this QA-only correction.
- Browser UI screenshots and Docker runtime checks (not available in container).

---

## 5. Exact Changed-File Inventory (`git status -sb -u`)

```text
## feat/stage-1-providers
 M docker-compose.dev.yml
?? backend/src/services/gateway/adapters.ts
?? backend/src/services/gateway/benchmark.ts
?? backend/src/services/gateway/capabilityRegistry.ts
?? backend/src/services/gateway/contract.ts
?? backend/src/services/gateway/index.ts
?? backend/src/services/gateway/router.ts
?? backend/src/services/gateway/ssrfGuard.ts
?? plugins/nvidia.json
?? scripts/test-s1a-gemini-adapter.mjs
?? scripts/test-s1a-gemini.mjs
?? scripts/test-s1bc-providers.mjs
?? scripts/test-s1de-intelligence.mjs
```

- Zero new npm dependencies added.
- Zero changes to `package.json`, `package-lock.json`, `frontend/`, `plugins/gemini.json`, or upstream auth/encryption/UI files.
- Workspace `/` documentation updated: `docs/stages/STAGE_1_REPORT.md` only in this QA pass.

---

## 6. Next Gate

**STOPPED after Stage 1 QA corrections.** Stage 2 is **not** started and awaits independent approval.

---

## 7. Post-Reset Recovery Status (Consolidated R2 + R3 → R4 + R5)

See `docs/stages/R2_R3_CONSOLIDATED_RECOVERY_REPORT.md` and `docs/stages/R4_R5_CONSOLIDATED_RECOVERY_REPORT.md` for full evidence on the persistent workspace (`/app/applet/workspace/libreai-workspace`):
- `S1A` (`6/6` adapter + `6/6` protocol), `S1C` (`5/5` combined with `S1B` unit checks), `S1D`/`S1E` (`3/3`) **PASS** against freshly rebuilt `backend/dist/` (mocked/offline).
- **`S1B` BLOCKED (trust anchor — root cause confirmed):** Upstream `getPluginDefinitionFingerprint()` matches `gemini`, `openai`, and `anthropic` verbatim (`true`), proving the algorithm is intact. The historical `STAGE_2_REPORT.md` anchor (`7f12df08…`) is absent from Git/stash/disk. The reconstructed `plugins/nvidia.json` hashes canonically to `fcafa680d983d4d23adb95dc8e897b5cb73ad308cbe11b1e1113a8f26cc789df` and remains intentionally isolated pending explicit operator sign-off.
