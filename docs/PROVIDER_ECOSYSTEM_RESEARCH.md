# Provider Ecosystem Research — Universal AI Provider Catalog

**Project:** Libre WebUI v0.47.0  
**Reference:** FreeLLMAPI (`tashfeenahmed/freellmapi`)  
**Phase:** A — Research & Architecture Audit (No Application Code Modified)  
**Date:** 2026-12-30  

> **Scope Gate:** Per instruction, this document completes Phase A research only. No `plugins/*.json`, `backend/src/*`, `frontend/src/*`, or `BUNDLED_PLUGIN_DEFINITION_FINGERPRINTS` entries have been modified. Implementation waits for explicit approval of the proposed batches in `docs/PROVIDER_COVERAGE_MATRIX.md`.

---

## 1. Reference Analysis: FreeLLMAPI

**Repository:** `https://github.com/tashfeenahmed/freellmapi`

### What FreeLLMAPI Is
- A self-hosted, OpenAI-compatible local proxy/router (default `http://localhost:31415/v1`) that aggregates free-tier developer quotas from 80+ LLM providers/gateways into a single `/v1` endpoint (also exposing Anthropic `/v1/messages` compatibility).
- Encrypts stored upstream API keys locally using AES-256-GCM.
- Maintains a local SQLite usage ledger for per-key quota tracking and smart failover routing when a provider returns HTTP `429` or `5xx`.

### Core FreeLLMAPI Provider Ecosystem
- **Directly documented core providers:** Google AI Studio (Gemini), Groq, OpenRouter (`:free` model pool), NVIDIA NIM, Mistral AI (La Plateforme & Codestral), Cerebras, Cohere, Cloudflare Workers AI, Zhipu AI (`Z.AI` / `BigModel`), Alibaba Cloud Model Studio (DashScope, regional), Moonshot AI (Kimi), W&B Inference, plus community/keyless OpenAI-compatible gateways (e.g., Kilo Gateway).
- **Important 2026 change:** GitHub Models (previously a staple of FreeLLMAPI and still bundled in Libre WebUI as `plugins/github.json`) was **officially retired on July 30, 2026** (playground, inference API, and related BYOK features).

### Key Takeaways for Libre WebUI
1. **No need to re-architect into an external proxy:** Libre WebUI already has a plugin/gateway/encrypted-credential architecture that is richer in multimodality (chat, embeddings, image, video, audio, STT, TTS, decision) than FreeLLMAPI.
2. **Real gap vs. FreeLLMAPI:** FreeLLMAPI excels at (a) **free-tier visibility & filtering**, (b) **broad OpenAI-compatible hosted provider presets** (Cohere, xAI, Cerebras, SambaNova, SiliconFlow, Novita, Hyperbolic, Together, Fireworks, DeepInfra, Cloudflare Workers AI, Zhipu/Z.ai, DashScope), (c) **explicit 429/quota failover tracking**, and (d) **local OpenAI-compatible engine presets** (vLLM, LM Studio, LocalAI, Open WebUI-compatible endpoints).
3. **Optional interoperability:** Users who already run FreeLLMAPI itself can also connect it directly to Libre WebUI as a custom OpenAI-compatible endpoint (`http://localhost:31415/v1`).

---

## 2. Existing Libre WebUI Provider Architecture Audit

### 2.1 Bundled Plugins Inventory (`/plugins/*.json`)
- **Total bundled manifests on disk:** **24** (exact 1:1 match with the 24 entries in `BUNDLED_PLUGIN_DEFINITION_FINGERPRINTS`).
- **Missing from `/plugins/`:** `nvidia.json` is **not present** anywhere in the workspace (`find . -iname "*nvidia*"` returned zero files).
- **Breakdown by type:**
  - `completion` (16): `anthropic`, `baseten`, `bedrock`, `codex-oauth`, `deepseek`, `gemini`, `github` *(retired upstream 2026-07-30)*, `groq`, `huggingface`, `kimi-code`, `llama-cpp`, `meta`, `mistral`, `mlx-lm`, `modal`, `openai`, `openrouter` — *(actually 17 completion plugins; 1 image + 6 tts = 24 total)*.
  - `image` (1): `comfyui`.
  - `tts` (6): `elevenlabs`, `kyutai-tts`, `kyutai-tts-1.6b`, `longcat-audiodit`, `openai-tts`, `qwen-tts`.
- **Separate native local integration:** **Ollama** (`backend/src/routes/ollama.ts`, `frontend/src/components/OllamaProviderSettings.tsx`).
- **Model counts in bundled `model_map`:** OpenRouter (537), HuggingFace (178), Mistral (125), Amazon Bedrock (84), OpenAI (52), GitHub Models (35), Groq (24), Anthropic (22), Baseten (21), Modal (20), Gemini (18), Codex OAuth (13), ElevenLabs (10), Meta (7), Kimi Code (6), OpenAI TTS (5), DeepSeek (4), Qwen3 TTS (4), ComfyUI (3), Kyutai TTS (3), Kyutai TTS 1.6B (2), LongCat AudioDiT (2), llama.cpp (1), MLX LM (1).

### 2.2 What Libre WebUI **Already Supports**
Verified directly from source (`backend/src/types/index.ts`, `backend/src/utils/pluginValidation.ts`, `backend/src/utils/pluginModelCatalog.ts`, `backend/src/utils/pluginDefinitionTrust.ts`, `backend/src/routes/plugins.ts`, `frontend/src/components/settings/SettingsPluginsTab.tsx`, `frontend/src/utils/pluginProviderCatalog.ts`):

| Capability | Existing Implementation | Current Status / Notes |
| --- | --- | --- |
| **Provider registration & upload** | `POST /api/plugins/upload` (`.json`/`.zip`, admin-only), JSON paste form in `SettingsPluginsTab.tsx` | Works; custom/uploaded plugins require SHA-256 record in `pluginApprovals` (`pluginService.ts`). |
| **Structured base URL + API path** | `resolvePluginApiConfig()` supports `base_url`, `api_path`, `api_mode` (`chat_completions` \| `responses`), and legacy `endpoint` / `api_url` | Works; validates path traversal & URL decoding (`validatePluginApiPath`, max 8 decode passes). |
| **Dynamic model discovery** | `POST /api/plugins/discover/:id`, `pluginService.refreshStaleModels()`, `resolvePluginModelsEndpoint()` | Works for `chat`/`completion` plugins, including Anthropic cursor pagination (`listAnthropicModels`, up to 10 pages) and Gemini `/v1beta/models` derivation. |
| **Context & reasoning metadata** | `pluginModelCatalog.ts` (`DISCOVERED_CATALOG_VERSION = 5`) parses `context_length`, `context_window`, `max_context_length`, `max_context_tokens`, `max_input_tokens`, `inputTokenLimit`, `max_model_len`, plus `supported_parameters`, `supported_features`, `capabilities`, `reasoning` | Works; distinguishes unknown (`undefined`) from `false`. |
| **Endpoint reachability probe** | `POST /api/plugins/probe-endpoint` (admin-only, `kind: 'openai' \| 'ollama'`, 5s timeout, 256 KB cap) | Exists, **gap**: no API key or custom auth header forwarding during probe; bypasses `providerFetch.ts`. |
| **Multi-capability registry** | `capabilities` map: `completion`, `embedding`, `image`, `audio`, `stt`, `tts`, `video`, `decision` | Strong foundation (used by OpenRouter, OpenAI, HuggingFace, Gemini, Baseten, llama.cpp). |
| **Gateway adapter layer** | `backend/src/services/gateway/adapters.ts` (`OpenAICompatibleAdapter`, `GeminiNativeAdapter`, `createNvidiaAdapter`) | Routing currently restricted to `GATEWAY_ROUTING_PROVIDERS = new Set(['gemini', 'nvidia', 'openai'])`. |
| **Encrypted credentials & trust** | `pluginCredentialsService.ts`, `pluginDefinitionTrust.ts` (`BUNDLED_PLUGIN_DEFINITION_FINGERPRINTS`, catalog-free credential binding) | Adding models to `model_map`/`model_context`/`model_reasoning` preserves saved keys when `{model}` stays in URL path. |
| **Attribution headers** | `buildPluginAttributionHeaders()` (`openrouter`, `codex-oauth`) | Works, **gap**: no user-configurable custom auth/request headers on arbitrary endpoints. |
| **Usage tracking** | `pluginUsageService.ts`, `frontend/src/pages/PluginUsagePage.tsx` | Exists for token/request accounting. |

### 2.3 Key Architectural Gaps Found
1. **No pricing or free-tier metadata in `Plugin` schema or discovered catalog:** `backend/src/types/index.ts` `Plugin` interface has `model_map`, `model_context`, `model_reasoning`, and `capabilities`, but **no** `model_pricing`, `free_tier`, `modalities`, `tool_calling`, `structured_output`, `streaming`, or `availability_status` fields.
2. **No Free Models discovery/filter UI:** `SettingsPluginsTab.tsx` only offers plain text search (`pluginMatchesProviderSearch`). There is no filter for Free API, Free Trial, Local Inference, Open-Weight, Vision, Coding, Reasoning, or Audio/Multimodal.
3. **No guided "Custom OpenAI-Compatible Provider" form:** Admins currently have to craft raw JSON or upload a `.json`/`.zip` plugin manifest to add a custom endpoint. There is no form for Name + Base URL + API Path + Auth Header/Prefix + Model IDs + Test Connection.
4. **No user-configurable custom headers:** `PluginAuthConfig` supports a single `header`, `prefix`, and `key_env`, not arbitrary extra headers (needed by some corporate gateways, Cloudflare/custom proxies, or tenant routing).
5. **No dedicated per-provider connection test / health check endpoint:** `probe-endpoint` does unauthenticated `GET /models` or `/api/tags` and returns `reachable` + model IDs, without testing configured API keys, custom headers, or reporting structured latency / `401` / `403` / `429` quota status.
6. **Provider-specific `probe-endpoint` hardening gap:** `POST /api/plugins/probe-endpoint` calls raw `fetch()` directly rather than routing through `providerFetch.ts` (note: SSRF posture must be preserved for any new endpoint/probe feature, allowing loopback only for explicitly local/admin-configured endpoints where intended).
7. **Retired upstream plugin still bundled:** `plugins/github.json` targets `https://models.github.ai/inference/chat/completions`, which GitHub retired on July 30, 2026. Needs deprecation warning or removal decision (do not silently break existing configs without user approval).
8. **Compound-auth adapters missing:** Cloudflare Workers AI requires `{ACCOUNT_ID}` in the URL path (`https://api.cloudflare.com/client/v4/accounts/{ACCOUNT_ID}/ai/v1`) plus a Bearer token. Libre WebUI's `resolvePluginApiConfig()` currently only substitutes `{region}` (via `bedrockMantle.ts`) and `{model}`.
9. **Local/self-hosted engine presets missing:** `llama-cpp`, `mlx-lm`, and native `Ollama` exist, but **vLLM**, **LM Studio**, **LocalAI**, and generic **Open WebUI-compatible** presets do not.
10. **Manual model registration UX gap:** Users cannot easily append custom model IDs to an existing provider connection without editing manifests or relying solely on `/models` auto-discovery.

---

## 3. NVIDIA NIM Manifest & Trust-Anchor Investigation

### Exact Facts Confirmed on Disk
1. **Current workspace state:** `plugins/nvidia.json` does **not** exist in `/plugins/` (24 files total; `find . -iname "*nvidia*"` returned empty).
2. **`backend/src/utils/pluginDefinitionTrust.ts`:** Contains 24 exact SHA-256 entries in `BUNDLED_PLUGIN_DEFINITION_FINGERPRINTS`. There is **no `nvidia` entry**.
3. **Gateway adapter already exists:** `backend/src/services/gateway/adapters.ts` (lines 771–797) ships `createNvidiaAdapter()` configured with:
   - `protocol: 'nvidia-nim'`
   - `baseUrl: 'https://integrate.api.nvidia.com/v1'`
   - `auth: { mode: 'bearer', secretRef: 'NVIDIA_API_KEY' }`
   - `staticModels: ['meta/llama-3.3-70b-instruct', 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning', 'deepseek-ai/deepseek-r1']`
   - `GATEWAY_ROUTING_PROVIDERS = new Set(['gemini', 'nvidia', 'openai'])` in `decisionRouting.ts`.
4. **Historical stage reports (`docs/stages/R1_RECOVERY_REPORT.md`, `R2_R3_CONSOLIDATED_RECOVERY_REPORT.md`, `STAGE_1_REPORT.md`, `STAGE_2_REPORT.md`, `STAGE_6_IMPLEMENTATION_PLAN.md`):**
   - Historical `STAGE_2_REPORT.md` recorded trust anchor: `7f12df082bab9da44a1805bf1369d7693cec6b2acd87c7d83b139daa626230eb`.
   - Earlier reconstructed `plugins/nvidia.json` produced canonical `getPluginDefinitionFingerprint()`: `fcafa680d983d4d23adb95dc8e897b5cb73ad308cbe11b1e1113a8f26cc789df`.
   - `matchesBundledPluginTrustAnchor(nvidia)` returned **`false`**, causing `POST /api/plugins/activate/nvidia` to return `404` and `test-s2a-route-integration.mjs` Test #10 to fail (`500 !== 200`).
5. **No Git repository in this workspace:** Git history/stash cannot be used to recover the original `7f12df08…` manifest.

### Trust-Anchor Integrity Decision Options (For User Approval)
We **did not** invent a replacement hash, modify `pluginDefinitionTrust.ts`, or bypass trust verification. Please choose one option for Batch P4:
- **Option A (Recommended — Clean Reviewed Manifest):** Author a fresh, minimal, strictly OpenAI-compatible `plugins/nvidia.json` pointing to `https://integrate.api.nvidia.com/v1/chat/completions`, present the full manifest + computed SHA-256 fingerprint for your explicit sign-off, and only then add its exact reviewed entry to `BUNDLED_PLUGIN_DEFINITION_FINGERPRINTS`.
- **Option B (User-Approved Custom Plugin):** Keep `BUNDLED_PLUGIN_DEFINITION_FINGERPRINTS` unchanged and guide users to install NVIDIA NIM via the new Custom OpenAI-Compatible Provider flow (`pluginApprovals` table). Note: this loses automatic `GATEWAY_ROUTING_PROVIDERS` routing unless wired by ID.
- **Option C (Keep Isolated):** Leave NVIDIA NIM disabled until the original manifest matching `7f12df08…` is supplied externally.

---

## 4. Ecosystem Research: Free-Tier Honesty & Volatility Notes

Never conflate **free open weights (self-hosted local)** with **free hosted API inference**. Based on verified 2026 provider documentation:

| Classification | Meaning | Examples |
| --- | --- | --- |
| **Free API Tier (Recurring / Rate-Limited)** | Ongoing ₹0 / $0 API access under documented RPM/RPD/token/Neuron caps (subject to change by provider) | Google AI Studio (Gemini), Groq, OpenRouter (`:free` models), Mistral (La Plateforme free tier), NVIDIA NIM (developer prototyping ~40 RPM), SambaNova (limited free tier, no card), Cloudflare Workers AI (10,000 Neurons/day), SiliconFlow (select permanently free lightweight models), Zhipu AI / Z.AI (select `GLM-Flash` tiers) |
| **Free Trial / Promo Credits** | One-time starter credit or expiring trial quota; requires payment method on some providers | Cohere Trial Key (20 RPM, 1,000 calls/mo, non-production), Cerebras ($5 / 30 days, card required), Hyperbolic ($1 after phone verification), Novita AI (signup trial credit), DeepInfra (limited signup promo), DashScope Singapore (1M tokens/model, 90 days), Fireworks AI (minimal starter/partner credits) |
| **Paid / Prepaid Only** | No standing free API tier | OpenAI API, Anthropic API, Together AI (prepaid deposit), xAI API (prepaid/promo only), DeepSeek API (paid/promotional), Amazon Bedrock, Baseten, Modal |
| **Free Open Weights (Local Self-Hosted)** | ₹0 API cost; runs on user's hardware (CPU/GPU/RAM cost only) | Ollama, llama.cpp, vLLM, LocalAI, LM Studio, MLX LM, ComfyUI, Kyutai TTS, LongCat AudioDiT, Qwen3 TTS |
| **Retired / Deprecated** | Upstream service discontinued | **GitHub Models** (retired July 30, 2026) |
| **Unknown / Variable** | Aggregator/community endpoint or volatile promotional tier; must be labeled `Provider-reported / Volatile` | Open WebUI-compatible endpoints, custom endpoints, third-party community gateways |

*Note:* All rate limits, trial credit amounts, and free-model rosters are volatile and should be labeled with verification date (`2026-12-30`) and `Provider-reported / Volatile` in the UI rather than hard-coded as guaranteed pricing.

---

## 5. Security & Design Constraints for Implementation Phases

Any approved Phase C implementation must preserve:
1. **Trust-anchor integrity:** Every new bundled `plugins/*.json` receives an explicit, reviewed SHA-256 entry in `BUNDLED_PLUGIN_DEFINITION_FINGERPRINTS`. User-defined providers use `pluginApprovals` and never weaken bundled verification.
2. **Credential encryption & scoping:** Keep AES/encrypted storage via `pluginCredentialsService.ts`, catalog-free credential binding (`getCredentialBindingDefinitionFingerprint`), and zero plaintext key leakage in API responses or logs.
3. **SSRF & URL validation:** Keep `validatePluginApiPath()` / `assertSafePluginEndpoint()` / `providerFetch.ts`. Only allow `http://` loopback/LAN URLs where explicitly intended for local/admin-configured self-hosted providers.
4. **Custom header safety:** When adding custom headers, block hop-by-hop and security-sensitive headers (`Host`, `Content-Length`, `Transfer-Encoding`, `Cookie`, `Set-Cookie`, `Connection`, etc.) and encrypt header values if marked secret.
5. **No weakened app security:** Do **not** alter CSP, `SameSite=Strict`, CSRF, CORS, `/api/artifacts/sandbox`, or `CODEX_OAUTH_PLUGIN_ID` routing protections.
6. **Git / Sync Note:** There is **no `.git` repository** in this workspace. Pushing changes to GitHub requires opening AI Studio's GitHub sync panel (action button provided in chat).
