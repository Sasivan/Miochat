# ORCA Provider Verification Report

**Audit Role:** ORCA — Offline Independent Verification  
**Scope:** Bundled plugin manifests (`/plugins/`), `pluginDefinitionTrust.ts`, credential isolation (`pluginCredentialsService.ts`), gateway adapters (`backend/src/services/gateway/`), provider routing/discovery/cost tests, and FreeLLMAPI ecosystem parity vs `docs/PROVIDER_COVERAGE_MATRIX.md`.  
**Live External API Calls Executed:** **0** (Strict offline / zero-spend policy enforced; all provider HTTP checks used local mock servers or unit harnesses).

---

## 1. Automated Provider, Routing, Adapter & Cost Verification

**Combined Test Batch Executed:**
```bash
node --test scripts/test-provider-fetch.mjs scripts/test-provider-api-modes.mjs \
  scripts/test-plugin-endpoint-routing.mjs scripts/test-plugin-capability-routing.mjs \
  scripts/test-plugin-model-refresh.mjs scripts/test-plugin-model-context.mjs \
  scripts/test-plugin-usage-analytics.mjs scripts/test-deepseek-plugin.mjs \
  scripts/test-gemini-plugin.mjs scripts/test-meta-plugin.mjs \
  scripts/test-modal-plugin.mjs scripts/test-baseten-plugin.mjs \
  scripts/test-bedrock-plugin.mjs scripts/test-codex-oauth.mjs \
  scripts/test-decision-models.mjs scripts/test-cost-governance.mjs
```

- **Expected:** Zero failures across all provider protocol, SSRF fetch, capability routing, discovery refresh, context window, and cost governance suites.
- **Actual:** **224 subtests total — 222 passed, 0 failed, 2 skipped.**
- **Exact Reason for 2 Skipped Subtests:** Both skips occur in `scripts/test-plugin-usage-analytics.mjs:447` and `954` (`{ skip: postgresUrl ? false : 'TEST_POSTGRES_URL is not configured' }`) because PostgreSQL is not provisioned in this container.
- **Status:** **PASS (SQLite/Offline Unit & Mock HTTP)** / **BLOCKED (PostgreSQL Analytics Subtests)**.

| Test File | Scope Covered | Result | Status |
| --- | --- | --- | --- |
| `scripts/test-provider-fetch.mjs` | Provider egress SSRF guard, redirect blocking, header redaction | Passed | **PASS** |
| `scripts/test-provider-api-modes.mjs` | `chat_completions` vs `responses` payload adapters | Passed | **PASS** |
| `scripts/test-plugin-endpoint-routing.mjs` | `base_url` / `api_path` resolution, credential routing fingerprint binding | Passed | **PASS** |
| `scripts/test-plugin-capability-routing.mjs` | Capability routing (`completion`, `embedding`, `image`, `audio`, `stt`, `tts`, `video`, `decision`) | Passed | **PASS** |
| `scripts/test-plugin-model-refresh.mjs` | Dynamic `/models` discovery + Anthropic cursor pagination + stale refresh | Passed | **PASS** |
| `scripts/test-plugin-model-context.mjs` | Context window & reasoning capability extraction (`pluginModelCatalog.ts`) | Passed | **PASS** |
| `scripts/test-plugin-usage-analytics.mjs` | SQLite usage analytics & token attribution (2 Postgres tests skipped) | Passed (SQLite) / Skipped (PG) | **PASS** (SQLite) / **BLOCKED** (PG) |
| `scripts/test-deepseek-plugin.mjs` | DeepSeek manifest, trust hash, reasoning payloads | Passed | **PASS** |
| `scripts/test-gemini-plugin.mjs` | Gemini native `:generateContent`, `x-goog-api-key` auth, `/v1beta/models` | Passed | **PASS** |
| `scripts/test-meta-plugin.mjs` | Meta plugin manifest & chat completion adapter | Passed | **PASS** |
| `scripts/test-modal-plugin.mjs` | Modal inference manifest & `max_model_len` catalog parsing | Passed | **PASS** |
| `scripts/test-baseten-plugin.mjs` | Baseten manifest & `decision` capability support | Passed | **PASS** |
| `scripts/test-bedrock-plugin.mjs` | AWS Bedrock Mantle `{region}` URL substitution & auth | Passed | **PASS** |
| `scripts/test-codex-oauth.mjs` | Codex OAuth manifest & strict trust verification guard | Passed | **PASS** |
| `scripts/test-decision-models.mjs` | Decision model protocol & structured output routing | Passed | **PASS** |
| `scripts/test-cost-governance.mjs` | Budget caps, token pricing estimates, opt-in guardrails | Passed | **PASS** |

---

## 2. Multi-User & Multi-Provider Credential Isolation Proof

- **Command Executed:** Inline `node --input-type=module` harness against `backend/dist/persistence/index.js`, `backend/dist/services/encryptionService.js`, and `backend/dist/services/pluginCredentialsService.js` in an isolated temp `DATA_DIR`.
- **Expected Result:**
  1. Distinct users (`alice`, `bob`, `carol`) can store keys for overlapping (`openai`) and separate (`anthropic`) providers simultaneously without cross-leakage.
  2. API keys at rest in SQLite `plugin_credentials` are AES-256-GCM ciphertext (never plaintext).
  3. Changing the routing/auth endpoint fingerprint (`fp-rogue-endpoint-swap`) causes `getApiKey()` to fail closed and return `null`, preventing credential exfiltration via URL override.
- **Actual Result:**
  - `alice` retrieved `sk-alice-secret-key-1111` (OpenAI) and `sk-alice-anthropic-3333` (Anthropic) exclusively.
  - `bob` retrieved `sk-bob-secret-key-2222` (OpenAI) and could not access `alice`'s OpenAI or Anthropic credentials.
  - `carol` (no stored keys) received `null`.
  - Raw SQLite column `api_key` did not contain the plaintext key and passed `encryptionService.isEncrypted(...) === true`.
  - Querying with mismatched fingerprint `fp-rogue-endpoint-swap` returned `null` (`allowEnvironmentFallback: false`).
  - Log marker: `ISOLATION_AND_FINGERPRINT_BINDING: PASS`.
- **Status:** **PASS**.

---

## 3. Bundled Provider Manifest Inventory (24 On-Disk vs Trust Anchors)

Verified via `ls -1 plugins/` vs `backend/src/utils/pluginDefinitionTrust.ts`: **24 manifests on disk, 24 matching entries in `BUNDLED_PLUGIN_DEFINITION_FINGERPRINTS`.**

| Category | Bundled Manifests Verified on Disk | Total | Notes |
| --- | --- | --- | --- |
| Completion / Chat | `anthropic.json`, `baseten.json`, `bedrock.json`, `codex-oauth.json`, `deepseek.json`, `gemini.json`, `github.json`, `groq.json`, `huggingface.json`, `kimi-code.json`, `llama-cpp.json`, `meta.json`, `mistral.json`, `mlx-lm.json`, `modal.json`, `openai.json`, `openrouter.json` | 17 | `github.json` targets retired upstream `models.github.ai` (July 30, 2026) with no deprecation flag |
| Image | `comfyui.json` | 1 | Local `http://localhost:8189/prompt` |
| TTS | `elevenlabs.json`, `kyutai-tts.json`, `kyutai-tts-1.6b.json`, `longcat-audiodit.json`, `openai-tts.json`, `qwen-tts.json` | 6 | Multimodal speech adapters |
| Native (Non-Plugin) | Ollama (`backend/src/routes/ollama.ts`) | 1 | Separate UI settings tab (`SettingsModelManager`) |

---

## 4. Ecosystem & Architecture Parity Verification (vs FreeLLMAPI / Brief)

Comparing actual codebase state against the Universal AI Provider Catalog objectives and `docs/PROVIDER_COVERAGE_MATRIX.md`:

| Check ID | Capability / Provider Group | Expected State | Actual Verified State | Status |
| --- | --- | --- | --- | --- |
| PROV-01 | **NVIDIA NIM** (`nvidia.json` + trust anchor) | Bundled manifest matching `createNvidiaAdapter()` (`backend/src/services/gateway/adapters.ts:771`) | `plugins/nvidia.json` does **NOT** exist; no `nvidia` entry in `pluginDefinitionTrust.ts` (`ORCA-DEF-003`) | **FAIL** |
| PROV-02 | **Hosted Providers:** Cohere, xAI, Cerebras, SambaNova, SiliconFlow, Together AI, Fireworks AI, Hyperbolic, Novita AI, DeepInfra | Validated manifests + trust entries + protocol support | None of these 10 providers exist in `/plugins/` or trust anchors (`ORCA-DEF-004`) | **FAIL** |
| PROV-03 | **Cloudflare Workers AI** (`{ACCOUNT_ID}` substitution) & Zhipu / DashScope | `{ACCOUNT_ID}` path substitution & manifests | Absent; `resolvePluginApiConfig()` only supports `{region}` and `{model}` (`ORCA-DEF-004`) | **FAIL** |
| PROV-04 | **Local Engines:** vLLM, LM Studio, LocalAI, Open WebUI-compat | Presets/manifests available for quick setup | `ollama`, `llama-cpp`, `mlx-lm` work; **vLLM, LM Studio, LocalAI, Open WebUI-compat presets missing** (`ORCA-DEF-004`) | **FAIL** |
| PROV-05 | **Custom OpenAI-Compatible Wizard, Custom Headers, Connection Test, Manual Model Add, Free-Tier Filters** | Guided UI form + multi-header config + authenticated test-connection + free-tier/capability filters in `SettingsPluginsTab.tsx` | Only raw `.json`/`.zip` upload, raw JSON paste, plain text search, and unauthenticated `POST /api/plugins/probe-endpoint` exist (`ORCA-DEF-005`) | **FAIL** |
| PROV-06 | **GitHub Models Deprecation** (`plugins/github.json`) | Retired status flagged clearly or safely removed | Bundled active manifest still points to `https://models.github.ai/inference/chat/completions` with no retirement warning (`ORCA-DEF-014`) | **FAIL** |
| PROV-07 | **Live Provider Endpoints** (OpenAI, Gemini, Anthropic, Groq, OpenRouter, Ollama, etc.) | Verified live completions with real API keys | Not executed under zero-spend / offline audit mandate | **BLOCKED** |
