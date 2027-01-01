# Stage 1: Open-Source Research and Licensing

- **Mission:** ORCA | Miochat Architecture Replacement — Stage 1 (Research Only)
- **Verification Date:** Verified live via web search during Stage 1 session
- **Constraints:** Strict ₹0 budget, native Windows + Node.js (`>= 22.22`) compatibility, Apache-2.0 compatibility (root repo license), no duplicate HTTP gateways, no mandatory Python/Docker daemon on Windows, zero telemetry.
- **Classification Legend:**
  - **REUSE:** Install and use directly as a lightweight Node.js dependency.
  - **ADAPT:** Port specific algorithms, schemas, or static data formats natively into TypeScript without installing the full runtime/service.
  - **USE AS REFERENCE:** Study architecture/patterns only; install nothing.
  - **REJECT:** Do not adopt (wrong license, heavy infra, duplicate gateway, or poor Windows/₹0 fit).

---

## 1. Ten Named Repositories Evaluation Matrix

| Repository | Verified License | Primary Language & Runtime | Key Dependencies / Infra | Windows Fit (No Docker) | CPU / RAM Footprint | Multimodal / Streaming / Cancel / Fallback | Hosted / Paid Requirement | Decision |
|---|---|---|---|---|---|---|---|---|
| **`vllm-project/semantic-router`** | **Apache-2.0** | Go (core proxy) + Python (`vllm-sr`, ML scripts) | Envoy `extproc`, Kubernetes/Helm, PyTorch/transformers for classifiers, vLLM backends | **Poor** (designed around Envoy/K8s/Docker; Linux-first GPU images) | High if running classifier + Envoy stack | MoM routing patterns; gateway proxy model | Self-hosted OSS (no mandatory paid key) | **USE AS REFERENCE** |
| **`lm-sys/RouteLLM`** | **Apache-2.0** | Python (`pip install -e .[serve,eval]`) | `torch`, `transformers`, `numpy`, `openai`, HuggingFace router weights | **Moderate-Poor** (native Windows wheels/PyTorch friction; prefers WSL) | High (PyTorch + MF/BERT router weights: 1–4+ GB RAM) | Text-first binary strong/weak routing; no native tool/vision routing | Self-hosted OSS; HuggingFace weights free | **USE AS REFERENCE** |
| **`ulab-uiuc/LLMRouter`** | **MIT** | Python | `litellm`, optional PyTorch, graph/RL extras (`knnrouter`, `svmrouter`, `graphrouter`, `router_r1`) | **Poor** (requires Python + LiteLLM + optional PyTorch) | Medium–High depending on router | Research benchmark (`xRouteBench`) covering 16+ single/multi-round/personalized routers; text-centric | Self-hosted OSS | **USE AS REFERENCE** |
| **`BerriAI/litellm`** | **MIT** (core) + **BerriAI Enterprise License** (`litellm/enterprise/`) | Python proxy/SDK | `httpx`, `openai`, `tiktoken`, `tokenizers`, `pydantic`, `aiohttp`, `boto3`; proxy adds `fastapi`/`uvicorn`/DB | **Moderate** (Python sidecar required) | Medium–High (separate Python service + memory) | Strong catalog (`model_prices_and_context_window.json`), fallback/cooldown design; **duplicates Miochat gateway** | Core free; Enterprise features paid | **ADAPT (data schema / JSON catalog format & error taxonomy ONLY — do NOT install proxy)** |
| **`Portkey-AI/gateway`** | **MIT** | TypeScript / Node.js (`@hono/node-server`) or Cloudflare Workers | `hono`, `zod`, `ws`, `async-retry`, `ioredis`, `jose`, `@smithy/signature-v4` | **Good** (pure Node.js/TS) | Low–Medium | Multi-provider fallback, retries, streaming, cancel, multimodal passthrough; **duplicates Miochat's SSRF-guarded gateway & auth** | Core free; hosted control plane paid | **USE AS REFERENCE** |
| **`shrdgn/openfusion`** | **MIT** | Python (`~84%`) + TypeScript (`~15%`) | Python 3.11+ proxy service | **Moderate** (requires Python 3.11+ sidecar) | Low–Medium (mostly I/O bound) | Compound-model fan-out + synthesis proxy pattern; lacks Miochat Workspace/consent/SQL durability | Self-hosted OSS | **ADAPT (fan-out/synthesis prompt & contradiction patterns ONLY — do NOT run Python proxy)** |
| **`langchain-ai/langgraph`** / **`langgraphjs`** | **MIT** | Python (`langgraph`) / TypeScript (`@langchain/langgraph`) | `@langchain/core`, `zod`, optional SQLite/Postgres checkpointers | **Good** (JS/TS package) | Medium (large dependency tree) | State machine, `Send` fan-out, checkpointing, cancellation, recursion limits; **duplicates Miochat SQL persistence & durable events** | Core free; LangSmith tracing optional/paid | **USE AS REFERENCE** (already aligned with `PRE_STAGE_3_OPEN_SOURCE_RESEARCH.md`) |
| **`langfuse/langfuse`** | **MIT** (core) + **Commercial EE** (`/ee` dir) | TypeScript / Next.js + Worker | **6 services:** Web, Worker, **PostgreSQL, ClickHouse, Redis/Valkey, S3/MinIO** | **Very Poor** (requires Docker Compose; **4+ CPU, 16 GiB RAM, 100 GB SSD minimum**) | **Prohibitive** (`16 GiB+` RAM) | Observability, datasets, scores, evals; overkill for single-user local-first Miochat | Core free; Cloud/EE paid | **REJECT (deployment)** / **USE AS REFERENCE (trace/score data model)** |
| **`Arize-ai/phoenix`** | **Elastic License 2.0 (ELv2)** *(source-available, NOT OSI-approved open source; forbids offering as a managed service)* | Python (FastAPI, Pandas, SQLAlchemy, Uvicorn) | OpenTelemetry / OpenInference, SQLite or Postgres | **Moderate** (Python daemon; ELv2 redistribution caveat) | Medium–High (Python server + Pandas) | Traces, spans, evals, datasets | Free self-host for internal use; **ELv2 blocks hosted SaaS resale** | **REJECT** |
| **`promptfoo/promptfoo`** | **MIT** *(note: Promptfoo is part of OpenAI, core CLI remains MIT)* | Node.js / TypeScript CLI (`>= 22.x` recommended) | Node.js + npm/`npx`; local cache & SQLite results | **Excellent** (native Windows PowerShell/CMD/WSL, `npx` / devDep) | Low when run on demand (0 idle RAM!) | Offline local evals (Ollama/mock JS providers), regression assertions, `--no-share` privacy flag, red-teaming | Core CLI 100% free & offline-capable; cloud sharing opt-in | **REUSE (optional dev/CLI evaluation harness — NOT a runtime app dependency)** |

---

## 2. Additional Practical Candidates (Filling Gaps for Miochat)

Because none of the 10 named repos provides a lightweight, zero-Python, zero-Docker Node.js solution for structured validation, concurrency, retry policies, local intent classification, or clean model capability catalogs, we evaluated five additional targeted candidates:

| Candidate | Verified License | Language / Runtime | Purpose in Miochat Replacement | Windows / Offline / RAM Fit | Decision |
|---|---|---|---|---|---|
| **`zod`** (`colinhacks/zod`) | **MIT** | TypeScript / Node.js (zero transitive deps) | Runtime schema validation for structured Auto classification JSON, Decision plan/review JSON, Fusion synthesis JSON, and feedback API payloads | **Excellent** (pure JS/TS, < 1 MB, 0 idle RAM, offline) | **REUSE** *(optional small dep in Stage 2; eliminates silent invalid JSON in `supervisor.ts`)* |
| **`p-limit`** (`sindresorhus/p-limit`) | **MIT** | TypeScript / ESM (tiny, Node native) | Deterministic bounded concurrency queue for Fusion parallel proposers (replaces ad-hoc `runPoolWithConcurrency` helper) | **Excellent** (pure JS/TS, tiny footprint) | **REUSE** *(or keep existing helper if zero-new-deps preferred — tiny delta)* |
| **`connor4312/cockatiel`** | **MIT** | TypeScript / Node.js (zero deps) | Circuit-breaker, retry-with-jitter, timeout, and bulkhead primitives (Polly-inspired) | **Excellent** (pure JS/TS, native AbortSignal) | **ADAPT** *(patterns already largely exist in `failoverEngine.ts`; install only if replacing hand-rolled cooldown/circuit breaker)* |
| **`anomalyco/models.dev`** (`https://models.dev/api.json`) | **MIT** | Static JSON catalog | Community-maintained AI model specs (context windows, input/output modalities, features, pricing) to enrich unknown plugin models when offline snapshot is bundled | **Excellent** (optional static JSON snapshot synced at build/dev time; 0 runtime network calls when bundled offline!) | **ADAPT** *(bundle optional Apache/MIT-attributed snapshot as low-confidence `catalog_reference` metadata — never overrides live API discovery or `verified` runtime probes)* |
| **`@huggingface/transformers`** (`huggingface/transformers.js`) | **Apache-2.0** | Node.js / ONNX Runtime (WASM / CPU) | Optional offline zero-shot / embedding intent classifier for Auto Mode | **Good** on Windows CPU with `q4`/`q8` quantized models, **but** adds `500 MB–1+ GB` RAM + model download weight | **DEFER / OPT-IN ONLY** *(do NOT make mandatory; Auto Mode uses deterministic rules + fast zero-cost/local LLM structured classifier first)* |
| **OpenRouter Routing Spec** (`openrouter.ai/docs`) | Docs / API spec | Zero deps | Conceptual standard for separating **canonical model** vs **deployment endpoint**, fallback arrays, `supported_parameters` filtering, and **actual executed model attribution** | **Excellent** (zero deps) | **ADAPT (spec semantics natively)** |

---

## 3. Reconciliation With Existing `docs/PRE_STAGE_3_OPEN_SOURCE_RESEARCH.md`

- Prior decision **confirmed:** Do **NOT** install LangGraph, LiteLLM proxy, or Vercel AI SDK runtime (would duplicate SQL durability, SSRF-guarded gateway, and encrypted SSE streams).
- New nuance added by Stage 1:
  - **Promptfoo (`MIT`)** is already referenced in `backend/src/services/gateway/evaluationHarness.ts:39-40` (`PROMPTFOO_PINNED_VERSION = '0.128.0'`), making it the cleanest optional CLI eval runner (offline with Ollama/mock JS providers, `--no-share`).
  - **Static capability catalog enrichment (`anomalyco/models.dev`, `MIT`, or `BerriAI/litellm` `model_prices_and_context_window.json`, `MIT`):** Safely addresses unknown capabilities on custom OpenAI-compatible/plugin endpoints **without** running Python or requiring live internet calls at runtime (when bundled as an optional dated snapshot and marked `evidence: 'catalog_reference'`).
  - **Zero-dependency / minimal-dependency principle:** Only `zod` (MIT, 0 deps) is strongly recommended as a new runtime package in Stage 2; everything else is **native TypeScript** inside Libre WebUI's existing Express 5 + SQLite/PostgreSQL architecture.

---

## 4. Licensing & Compliance Summary

| License | Components | Apache-2.0 Compatibility | Obligations / Restrictions |
|---|---|---|---|
| **Apache-2.0** | Miochat / Libre WebUI, `vllm-project/semantic-router`, `lm-sys/RouteLLM`, `@huggingface/transformers` | Fully compatible | Retain copyright/license notices; note modifications |
| **MIT** | `ulab-uiuc/LLMRouter`, `BerriAI/litellm` (core only), `Portkey-AI/gateway`, `shrdgn/openfusion`, `langchain-ai/langgraphjs`, `langfuse` (core only), `promptfoo`, `zod`, `p-limit`, `cockatiel`, `models.dev` | Fully compatible | Retain MIT copyright notice; **exclude** `litellm/enterprise/` and `langfuse/ee/` |
| **Elastic License 2.0 (ELv2)** | `Arize-ai/phoenix` | **Not OSI-approved**; restricts SaaS/hosted offering | **Rejected** to avoid license friction |
| **Commercial / Proprietary** | `litellm/enterprise/`, `langfuse/ee/`, OpenRouter hosted proxy, LangSmith cloud | Incompatible with free/local-first requirement | **Excluded** |

---

## 5. Final Recommended Stack (Strict ₹0, Windows-Native, Zero-Docker)

1. **Keep & Consolidate** Libre WebUI's existing Node.js/TypeScript gateway (`adapters.ts`, `ssrfGuard.ts`, `failoverEngine.ts`, `deploymentRegistry.ts`), SQLite+PostgreSQL persistence, AES-256-GCM credentials, external-media consent, and durable SSE/WS event stream.
2. **Add at most 1 tiny runtime dep (optional 2nd):**
   - `zod` (`MIT`) — strict JSON schema validation & repair boundary for Auto/Decision/Fusion structured outputs and feedback payloads.
   - *(Optional)* `p-limit` (`MIT`) — bounded concurrency control for Fusion proposers.
3. **Add 1 optional dev/CLI eval tool (not required to run app):**
   - `promptfoo` (`MIT`) via `npx`/dev script with `--no-share` for offline regression suites against mock & Ollama providers.
4. **Adapt data/patterns (0 runtime services):**
   - `models.dev` / LiteLLM JSON capability schema (`MIT`) → optional offline `catalog_reference` seed.
   - `RouteLLM` / `LLMRouter` → confidence-gated routing + personalized rating feedback concepts (adapted as Bayesian-smoothed scores + optional bounded bandit).
   - `LangGraph` → explicit bounded state machine + checkpoint resume (native TS, SQL-backed).
   - `OpenFusion` → independent proposer fan-out + contradiction surfacing + synthesis (native TS, inside unified durable runner).
   - `OpenRouter` → canonical model vs deployment separation + exact `actualDeploymentKey` attribution.
   - `Langfuse` → trace/span/score attribution schema mapped onto Miochat's existing encrypted SQL evaluation tables.
