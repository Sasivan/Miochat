# Provider Coverage Matrix & Proposed Implementation Batches

**Project:** Libre WebUI v0.47.0  
**Reference:** FreeLLMAPI (`tashfeenahmed/freellmapi`)  
**Phase:** A — Audit Matrix & Approval Gate (No Code Modified Yet)  
**Verified Date:** 2026-12-30  

> **Honesty Legend (Free-Tier Classification):**
> - **Free API** — Recurring/developer free quota (rate-limited; subject to provider change)
> - **Trial / Promo** — One-time credits, non-production trial key, or expiring quota
> - **Paid / Prepaid** — No standing free API tier
> - **Local Weights** — ₹0 API cost; runs on user's own hardware
> - **Retired** — Upstream service discontinued
> - **Unknown / Custom** — Depends on the target server or volatile provider offer

> **Verification Basis Legend:**
> - **Manifest** — Verified on disk in `/plugins/*.json` + `BUNDLED_PLUGIN_DEFINITION_FINGERPRINTS`
> - **Source** — Verified in backend/frontend TypeScript code
> - **Docs/Web (2026-12)** — Verified via web search of official docs/announcements (still volatile; verify before live use)

---

## 1. Major AI Providers

| Provider | Libre WebUI Status | FreeLLMAPI Status | Protocol / Adapter | Verified Base URL / Endpoint | Auth Pattern | Dynamic Discovery | Free-Tier Class | Key Gaps | Basis |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| **Google Gemini** | Bundled (`gemini.json`, 18 models, `decision`) | Core (native) | Gemini native (`:generateContent`, `GeminiNativeAdapter`) | `https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent` | `x-goog-api-key` (`GEMINI_API_KEY`) | Yes (`/v1beta/models`) | **Free API** (AI Studio quota) + Paid | No free-tier/pricing metadata badge | Manifest + Source |
| **OpenAI** | Bundled (`openai.json`, 52 models, `stt,tts,image,decision`) + `openai-tts.json` (5) | Not primary free | OpenAI `chat_completions` / `responses` | `https://api.openai.com/v1/chat/completions` | `Authorization: Bearer` (`OPENAI_API_KEY`) | Yes (`/v1/models`) | **Paid / Prepaid** | No pricing metadata | Manifest + Source |
| **Anthropic** | Bundled (`anthropic.json`, 22 models) | Compat endpoint only | Anthropic Messages API | `https://api.anthropic.com/v1/messages` | `x-api-key` + `anthropic-version` (`ANTHROPIC_API_KEY`) | Yes (paginated, max 10 pages) | **Paid / Prepaid** | No pricing metadata | Manifest + Source |
| **NVIDIA NIM** | **Missing manifest** (`createNvidiaAdapter()` exists in `gateway/adapters.ts`, NOT in `/plugins/` or trust anchors) | Core | OpenAI-compat (`nvidia-nim` protocol) | `https://integrate.api.nvidia.com/v1/chat/completions` | `Authorization: Bearer` (`NVIDIA_API_KEY`) | Planned (`/v1/models`) | **Free API** (~40 RPM dev prototyping) | Blocked on trust-anchor decision (`fcafa680…` vs missing `7f12df08…`, no `.git`) | Source + Docs/Web |
| **DeepSeek** | Bundled (`deepseek.json`, 4 models) | Community/compat | OpenAI `chat_completions` | `https://api.deepseek.com/chat/completions` | `Authorization: Bearer` (`DEEPSEEK_API_KEY`) | Yes (`/models`) | **Paid / Prepaid** | No pricing metadata | Manifest |
| **Mistral AI** | Bundled (`mistral.json`, 125 models) | Core | OpenAI `chat_completions` | `https://api.mistral.ai/v1/chat/completions` | `Authorization: Bearer` (`MISTRAL_API_KEY`) | Yes (`/v1/models`) | **Free API** (rate-limited La Plateforme) + Paid | No free-tier badge | Manifest + Docs/Web |
| **Cohere** | **Missing** | Core | OpenAI-compat | `https://api.cohere.ai/compatibility/v1/chat/completions` | `Authorization: Bearer` (`COHERE_API_KEY`) | Expected (`/compatibility/v1/models`) | **Trial / Promo** (20 RPM, 1,000 calls/mo, non-prod, no card) | Needs manifest + trust anchor | Docs/Web (2026-12) |
| **xAI (Grok)** | **Missing** | Optional/paid | OpenAI `chat_completions` | `https://api.x.ai/v1/chat/completions` | `Authorization: Bearer` (`XAI_API_KEY`) | Expected (`/v1/models`) | **Paid / Prepaid** (occasional promos) | Needs manifest + trust anchor | Docs/Web (2026-12) |
| **Meta AI** | Bundled (`meta.json`, 7 models) | Indirect via hosts | OpenAI `chat_completions` | `https://api.meta.ai/v1/chat/completions` | `Authorization: Bearer` (`META_API_KEY`) | Yes (`/v1/models`) | **Unknown / Volatile** | Verify live availability/pricing | Manifest |
| **GitHub Models** | Bundled (`github.json`, 35 models) | Legacy (removed upstream) | OpenAI `chat_completions` | `https://models.github.ai/inference/chat/completions` | `Authorization: Bearer` (`GITHUB_API_KEY`) | Yes (`/models`) | **Retired (2026-07-30)** | **Action needed:** mark deprecated / plan safe removal | Manifest + Docs/Web |
| **Amazon Bedrock** | Bundled (`bedrock.json`, 84 models) | No | OpenAI-compat Mantle (`{region}`) | `https://bedrock-mantle.us-east-1.api.aws/v1/chat/completions` | `Authorization: Bearer` (`AWS_BEARER_TOKEN_BEDROCK`) | Yes | **Paid / Prepaid** | — | Manifest + Source |
| **Codex (ChatGPT OAuth)** | Bundled (`codex-oauth.json`, 13 models) | No | Responses API (`chatgpt.com`) | `https://chatgpt.com/backend-api/codex/responses` | OAuth bearer (`CODEX_OAUTH_ACCESS_TOKEN`) | No (bundled) | **Account-tied** (ChatGPT sub) | Keep special trust guard intact | Manifest + Source |

---

## 2. Inference Platforms & Gateways

| Provider | Libre WebUI Status | FreeLLMAPI Status | Protocol / Adapter | Verified Base URL / Endpoint | Auth Pattern | Dynamic Discovery | Free-Tier Class | Key Gaps | Basis |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| **Groq** | Bundled (`groq.json`, 24 models) | Core | OpenAI `chat_completions` | `https://api.groq.com/openai/v1/chat/completions` | `Authorization: Bearer` (`GROQ_API_KEY`) | Yes (`/openai/v1/models`) | **Free API** (rate-limited) + Paid | No free-tier badge | Manifest + Docs/Web |
| **OpenRouter** | Bundled (`openrouter.json`, 537 models, `image,tts,audio,video,decision`) | Core (`:free` pool) | OpenAI `chat_completions` (+ attribution headers) | `https://openrouter.ai/api/v1/chat/completions` | `Authorization: Bearer` (`OPENROUTER_API_KEY`) | Yes (rich metadata incl. `supported_parameters`) | **Free API** (`:free` suffix models) + Paid | Does not yet surface `:free` filter or `pricing` field from `/models`! | Manifest + Source |
| **Hugging Face** | Bundled (`huggingface.json`, 178 models, `tts,image,embedding,stt`) | Compat/community | OpenAI-compat router | `https://router.huggingface.co/v1/chat/completions` | `Authorization: Bearer` (`HUGGINGFACE_API_KEY`) | Yes (`/v1/models`) | **Free API** (limited monthly credits) + Paid | No free-tier/pricing metadata | Manifest + Source |
| **Baseten** | Bundled (`baseten.json`, 21 models, `decision`) | No | OpenAI `chat_completions` | `https://inference.baseten.co/v1/chat/completions` | `Authorization: Bearer` (`BASETEN_API_KEY`) | Yes | **Paid / Prepaid** | — | Manifest |
| **Modal** | Bundled (`modal.json`, 20 models) | No | OpenAI `chat_completions` | `https://inference.us-west.modal.direct/v1/chat/completions` | `Authorization: Bearer` (`MODAL_PROXY_TOKEN`) | Yes (`max_model_len`) | **Trial / Promo** (monthly starter credits) + Paid | — | Manifest |
| **Kimi Code (Moonshot)** | Bundled (`kimi-code.json`, 6 models) | Related (Moonshot) | OpenAI `chat_completions` | `https://api.kimi.com/coding/v1/chat/completions` | `Authorization: Bearer` (`KIMI_API_KEY`) | Yes | **Unknown / Volatile** | General Moonshot API (`api.moonshot.ai/v1`) not separately bundled | Manifest |
| **Cerebras** | **Missing** | Core | OpenAI `chat_completions` | `https://api.cerebras.ai/v1/chat/completions` | `Authorization: Bearer` (`CEREBRAS_API_KEY`) | Expected (`/v1/models`) | **Trial / Promo** ($5 / 30d, card required; no permanent free tier) | Needs manifest + trust anchor | Docs/Web (2026-12) |
| **SambaNova** | **Missing** | Common | OpenAI `chat_completions` | `https://api.sambanova.ai/v1/chat/completions` | `Authorization: Bearer` (`SAMBANOVA_API_KEY`) | Expected (`/v1/models`) | **Free API** (strict RPM/RPD caps, no card) + Paid | Needs manifest + trust anchor | Docs/Web (2026-12) |
| **SiliconFlow** | **Missing** | Common | OpenAI `chat_completions` | `https://api.siliconflow.com/v1/chat/completions` | `Authorization: Bearer` (`SILICONFLOW_API_KEY`) | Expected (`/v1/models`) | **Free API** (select lightweight models) + Paid | Needs manifest + trust anchor | Docs/Web (2026-12) |
| **Together AI** | **Missing** | Optional | OpenAI `chat_completions` | `https://api.together.xyz/v1/chat/completions` | `Authorization: Bearer` (`TOGETHER_API_KEY`) | Expected (`/v1/models`) | **Paid / Prepaid** (no ongoing free tier; startup credits exist) | Needs manifest + trust anchor | Docs/Web (2026-12) |
| **Fireworks AI** | **Missing** | Optional | OpenAI `chat_completions` | `https://api.fireworks.ai/inference/v1/chat/completions` | `Authorization: Bearer` (`FIREWORKS_API_KEY`) | Expected (`/inference/v1/models`) | **Trial / Promo** (small starter credit) + Paid | Needs manifest + trust anchor | Docs/Web (2026-12) |
| **Hyperbolic** | **Missing** | Optional | OpenAI `chat_completions` | `https://api.hyperbolic.xyz/v1/chat/completions` | `Authorization: Bearer` (`HYPERBOLIC_API_KEY`) | Expected (`/v1/models`) | **Trial / Promo** ($1 w/ phone verification) + Paid | Needs manifest + trust anchor | Docs/Web (2026-12) |
| **Novita AI** | **Missing** | Optional | OpenAI `chat_completions` | `https://api.novita.ai/openai/v1/chat/completions` | `Authorization: Bearer` (`NOVITA_API_KEY`) | Expected (`/openai/v1/models`) | **Trial / Promo** (signup credits) + Paid | Needs manifest + trust anchor | Docs/Web (2026-12) |
| **DeepInfra** | **Missing** | Optional | OpenAI `chat_completions` | `https://api.deepinfra.com/v1/openai/chat/completions` | `Authorization: Bearer` (`DEEPINFRA_API_KEY`) | Expected (`/v1/openai/models`) | **Trial / Promo** (signup promo) + Paid | Needs manifest + trust anchor | Docs/Web (2026-12) |
| **Cloudflare Workers AI** | **Missing** | Core | OpenAI-compat w/ `{ACCOUNT_ID}` path | `https://api.cloudflare.com/client/v4/accounts/{ACCOUNT_ID}/ai/v1/chat/completions` | `Authorization: Bearer` + `account_id` variable | Expected | **Free API** (10,000 Neurons/day, no card) | Needs `{ACCOUNT_ID}` substitution (like Bedrock `{region}`) | Docs/Web (2026-12) |
| **Zhipu AI (Z.AI / BigModel)** | **Missing** | Community/core | OpenAI `chat_completions` | Regional (`open.bigmodel.cn/api/paas/v4` or `Z.AI` intl endpoint — verify before bundling) | `Authorization: Bearer` | Expected | **Free API** (select `GLM-Flash` tiers) + Paid | Verify exact intl endpoint & ToS before bundling | Docs/Web (2026-12) |
| **Alibaba DashScope (Model Studio)** | **Missing** | Regional | OpenAI-compat (`dashscope-intl`) | Regional (Singapore / CN — verify exact host before bundling) | `Authorization: Bearer` | Expected | **Trial / Promo** (1M tokens/model, 90d, Singapore region) | Regional host variable needed | Docs/Web (2026-12) |
| **ElevenLabs** | Bundled (`elevenlabs.json`, 10 models, `tts`) | No | ElevenLabs TTS API | `https://api.elevenlabs.io/v1/text-to-speech/{voice_id}` | `xi-api-key` (`ELEVENLABS_API_KEY`) | No (TTS) | **Free API** (limited chars/mo) + Paid | — | Manifest |

---

## 3. Local & Self-Hosted Engines

| Provider / Engine | Libre WebUI Status | FreeLLMAPI Status | Protocol / Adapter | Default Local Endpoint | Auth Pattern | Dynamic Discovery | Free-Tier Class | Key Gaps | Basis |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| **Ollama** | Native (`routes/ollama.ts`, `OllamaProviderSettings.tsx`) | Optional local | Ollama native (`/api/tags`, `/api/chat`) | `http://localhost:11434` | None (optional proxy) | Yes (`/api/tags`) | **Local Weights** | Separate from unified plugin catalog badges | Source |
| **llama.cpp (`llama-server`)** | Bundled (`llama-cpp.json`, 1 model, `decision`) | Optional local | OpenAI `chat_completions` | `http://localhost:8080/v1/chat/completions` | None (optional key) | Yes (`/v1/models`) | **Local Weights** | — | Manifest |
| **MLX LM (Apple Silicon)** | Bundled (`mlx-lm.json`, 1 model) | No | OpenAI `chat_completions` | `http://127.0.0.1:8081/v1/chat/completions` | None | Yes (`/v1/models`) | **Local Weights** | — | Manifest |
| **vLLM** | **Missing** | Optional local | OpenAI `chat_completions` | `http://localhost:8000/v1/chat/completions` | Optional Bearer | Yes (`/v1/models`, `max_model_len`) | **Local Weights** | Needs preset manifest | Docs/Web |
| **LM Studio** | **Missing** | Optional local | OpenAI `chat_completions` | `http://localhost:1234/v1/chat/completions` | Optional Bearer | Yes (`/v1/models`) | **Local Weights** | Needs preset manifest | Docs/Web |
| **LocalAI** | **Missing** | Optional local | OpenAI `chat_completions` | `http://localhost:8080/v1/chat/completions` | Optional Bearer | Yes (`/v1/models`) | **Local Weights** | Needs preset manifest | Docs/Web |
| **Open WebUI-compatible** | **Missing** | Compat | OpenAI `chat_completions` | User-supplied `{base_url}/api/chat/completions` or `/v1/chat/completions` | Bearer token | Yes (`/models`) | **Unknown / Custom** | Needs custom endpoint preset / UI wizard | Request + Source |
| **FreeLLMAPI Proxy (Self-hosted)** | Works via manual JSON only | Self | OpenAI `chat_completions` / Anthropic | `http://localhost:31415/v1/chat/completions` | Optional Bearer | Yes (`/v1/models`) | **Unknown / Custom** (depends on upstream keys) | Covered nicely by Custom Provider wizard | Docs/Web |
| **ComfyUI Flux** | Bundled (`comfyui.json`, 3 models, `image`) | No | ComfyUI `/prompt` | `http://localhost:8189/prompt` | Optional `X-ComfyUI-Auth` | No | **Local Weights** | — | Manifest |
| **Kyutai TTS / 1.6B** | Bundled (`kyutai-tts.json`, `kyutai-tts-1.6b.json`, `tts`) | No | OpenAI speech compat | `http://localhost:8200` / `8201/v1/audio/speech` | None | No | **Local Weights** | — | Manifest |
| **LongCat AudioDiT** | Bundled (`longcat-audiodit.json`, 2 models, `tts`) | No | OpenAI speech compat | `http://localhost:8300/v1/audio/speech` | None | `models_endpoint` var | **Local Weights** | — | Manifest |
| **Qwen3 TTS** | Bundled (`qwen-tts.json`, 4 models, `tts`) | No | OpenAI speech compat | `http://localhost:8100/v1/audio/speech` | None | No | **Local Weights** | — | Manifest |

---

## 4. Custom Integrations Matrix

| Capability | Current Status | Proposed Enhancement |
| --- | --- | --- |
| **Any OpenAI-compatible endpoint** | Raw JSON upload/paste only | Guided UI form: Name, ID, Base URL, API Mode (`chat_completions`/`responses`), API Path, optional API key, Test Connection |
| **Custom base URLs** | Supported via `base_url` / `endpoint` vars | Exposed directly in Custom Provider form + validation |
| **Custom auth & request headers** | Single `auth.header` + `auth.prefix` only | Add allowlisted/denylisted custom headers (encrypted if secret), blocking hop-by-hop/security headers (`Host`, `Cookie`, etc.) |
| **Custom model IDs (manual registration)** | Not exposed without manifest edit | Allow adding/removing custom model IDs per provider connection (saved in user/admin catalog override) |
| **Authenticated connection test & health check** | `probe-endpoint` is unauthenticated GET | Add authenticated probe reusing `providerFetch.ts` SSRF guards, reporting latency, status (`OK`/`401`/`403`/`429`/`timeout`), and discovered model count |
| **Custom API protocols** | Adapters exist for OpenAI-compat, Responses, Anthropic, Gemini, Bedrock, ComfyUI, ElevenLabs | Keep adapter registry extensible for compound-auth (e.g., Cloudflare `{ACCOUNT_ID}`) without breaking existing plugins |

---

## 5. Proposed Implementation Batches (STOP — Awaiting Approval)

Please approve which batches (and which NVIDIA NIM option) to implement next:

| Batch | Scope | Files Touched (Est.) | Risk / Notes |
| --- | --- | --- | --- |
| **Batch P1 — Universal Catalog Schema, Free-Model Filters & Custom Provider Wizard** | Extend `Plugin` / catalog metadata types with optional, honesty-tagged fields (`free_tier_status`, `pricing_source`, `modalities`, `supports_tools`, `supports_structured_output`, `availability_status`, `data_verified_at`); parse OpenRouter `pricing` / `:free` & modality flags in `pluginModelCatalog.ts`; add **Free Models** + capability filters (`Free API`, `Free Trial`, `Local`, `Open-Weight`, `Vision`, `Coding`, `Reasoning`, `Audio/Multimodal`) in `SettingsPluginsTab.tsx`; add guided **Custom OpenAI-Compatible Provider** form, manual model ID registration, and authenticated connection test (hardened via `providerFetch.ts`, SSRF intact) + optional custom header support (security-denylisted). | `backend/src/types/index.ts`, `pluginModelCatalog.ts`, `routes/plugins.ts`, `pluginService.ts`, `pluginValidation.ts`, `SettingsPluginsTab.tsx`, `pluginProviderCatalog.ts`, unit tests | Medium. Zero changes to existing bundled trust anchors. |
| **Batch P2 — High-Value Hosted OpenAI-Compatible Providers** | Add reviewed bundled manifests (+ exact SHA-256 entries in `BUNDLED_PLUGIN_DEFINITION_FINGERPRINTS`) for: **Cohere** (`Trial/Promo`), **SambaNova** (`Free API`), **SiliconFlow** (`Free API`), **Cerebras** (`Trial/Promo`), **Together AI** (`Paid`), **Fireworks AI** (`Trial/Promo`), **Hyperbolic** (`Trial/Promo`), **Novita AI** (`Trial/Promo`), **DeepInfra** (`Trial/Promo`), **xAI** (`Paid`). Mark **GitHub Models** (`github.json`) as `Retired (2026-07-30)` in UI metadata (keep file or remove per your preference). | 10 new `plugins/*.json`, `pluginDefinitionTrust.ts`, catalog tests | Low–Medium. All use existing OpenAI `chat_completions` adapter. Will verify each exact SHA-256 before committing. |
| **Batch P3 — Local & Self-Hosted Engine Presets** | Add reviewed bundled presets (+ trust anchors) for **vLLM** (`:8000/v1`), **LM Studio** (`:1234/v1`), **LocalAI** (`:8080/v1`), plus an **Open WebUI / FreeLLMAPI-compatible** preset template in the Custom Provider wizard. | 3 new `plugins/*.json`, `pluginDefinitionTrust.ts`, Custom Provider presets in frontend | Low. All localhost `http://` OpenAI-compatible; zero API key required. |
| **Batch P4 — NVIDIA NIM Decision (Separate Approval)** | Choose **Option A** (new reviewed `plugins/nvidia.json` + explicit approval of its new SHA-256 in `BUNDLED_PLUGIN_DEFINITION_FINGERPRINTS`), **Option B** (install via Custom Provider wizard without touching bundled trust anchors), or **Option C** (keep isolated). | `plugins/nvidia.json` + `pluginDefinitionTrust.ts` (Option A only) | Isolated trust decision — do NOT bundle into P1–P3 implicitly. |
| **Batch P5 — Compound-Auth & Regional Providers** | Add `{ACCOUNT_ID}` variable substitution (mirroring Bedrock `{region}`) and bundled manifest for **Cloudflare Workers AI** (`Free API`, 10k Neurons/day); optionally add **Zhipu AI (Z.AI)** and **Alibaba DashScope** after confirming exact international/regional endpoints. | `pluginValidation.ts`, helper like `cloudflareWorkersAi.ts`, 1–3 `plugins/*.json`, `pluginDefinitionTrust.ts`, tests | Medium. Requires careful URL-template validation so `{ACCOUNT_ID}` cannot alter host/scheme. |

### Open Questions for Your Approval
1. Which batches should proceed first (recommended: **P1 → P3 → P2 → P5**)?
2. For **NVIDIA NIM (P4)**, do you prefer **Option A**, **Option B**, or **Option C**?
3. For **GitHub Models (`github.json`)**, since it was retired upstream on July 30, 2026, should we **mark it Deprecated in the UI** (safest for existing configs) or **remove it**?
4. Should **Batch P2** include only the free-tier/trial providers first (Cohere, SambaNova, SiliconFlow, Cerebras, Hyperbolic, Novita, DeepInfra) or all 10 (including paid Together, Fireworks, xAI)?
