# ORCA Provider Verification Report (Windows Host)

**Date:** 2026-12-31  
**HEAD:** `a0977ef0487d9672a63d293015392aed68423e1e`  
**External API Spend:** **₹0** (mock HTTP servers used for automated tests; zero paid provider calls made).

## 1. Live Production Catalog Check (`GET http://127.0.0.1:9990/api/plugins`)
- **Status:** **PASS (`HTTP 200`)**
- **Total bundled plugins loaded:** **`40`** (up from `24`)
- **All 16 new provider presets present:** **PASS** (`cerebras`, `cloudflare-workers-ai`, `cohere`, `dashscope`, `deepinfra`, `fireworks`, `hyperbolic`, `lmstudio`, `localai`, `novita`, `sambanova`, `siliconflow`, `together`, `vllm`, `xai`, `zhipu`)
- **Active plugin on this machine:** `gemini` (encrypted key in `backend/data/data.sqlite`)
- **GitHub Models retirement (`plugins/github.json`):** **PASS** — `deprecated: "GitHub Models was retired upstream on July 30, 2026. Migrate to OpenRouter, Groq, or Hugging Face."`
- **NVIDIA NIM manifest:** `plugins/nvidia.json` is intentionally **absent**; supported via the **Custom Provider Wizard 1-click preset** with user-supplied encrypted API key.
- **Decisions capabilities (`GET /api/decisions/capabilities`):** **PASS (`HTTP 200`, `count: 1230` records)**

## 2. Automated Verification (`scripts/test-universal-providers-and-fusion.mjs` & `scripts/test-plugin-endpoint-routing.mjs`)

| Area | Verification Method | Status | Evidence |
| --- | --- | --- | --- |
| Universal provider catalog, GitHub deprecation, Cloudflare `{ACCOUNT_ID}` guard | `node --test scripts/test-universal-providers-and-fusion.mjs` (Subtest 1) | **PASS** | Mocked loopback test passed (`1546ms`) |
| Custom OpenAI-compatible provider creation, endpoint/header config, authenticated connection test (`POST /api/plugins/:id/test`), manual model registration (`PUT /api/plugins/:id/manual-models`) | `test-universal-providers-and-fusion.mjs` (Subtest 1) | **PASS** | Verified end-to-end with encrypted credentials & zero external calls |
| Capability contracts & global capability contracts | `test-capability-contracts.mjs`, `test-global-capability-contracts.mjs` | **PASS** | `61/61` combined with persistence & endpoint routing (`CONTRACTS_EXIT=0`) |
| Endpoint routing, user-scoped discovery, override rejection (`ftp://`), Gemini streaming protocol, OpenRouter media discovery | `test-plugin-endpoint-routing.mjs` | **PASS** | Included in `61/61 PASS` |
| Local presets (`vLLM`, `LM Studio`, `LocalAI`) | Live `GET /api/plugins` + manifests | **PASS** | Present & loaded; live local daemons not installed (`BLOCKED` for live inference) |
| Live paid cloud provider inference (Gemini, OpenAI, Anthropic, Groq, etc.) | Not executed | **BLOCKED** | Prohibited by zero-spend / no-paid-call rule |
| PostgreSQL multi-replica plugin analytics | Not executed | **BLOCKED** | `TEST_POSTGRES_URL` not configured |

## 3. Windows Test-Teardown Finding
- `test-universal-providers-and-fusion.mjs` passed both functional tests (`2/2`), then threw `EBUSY: resource busy or locked, unlink ... data.sqlite-shm` during temp-directory cleanup (Windows file lock while SQLite handle remained open). See `ORCA_FINAL_DEFECT_REGISTER.md` (`ORCA-WIN-001`).
