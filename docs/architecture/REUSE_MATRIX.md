# Open-Source Research & Reuse Matrix (Stage 0 — S0A)

**Inspection Date:** 2026-12-28
**Verification Method:** Live GitHub REST API metadata, release endpoints, `LICENSE` files, and source/manifest inspection.

---

## 1. Repository Comparison Matrix

| Repository | Pinned Release / HEAD | Last Pushed | Stars | License (Verified) | Runtime / Stack | Decision | Role & Rationale |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `libre-webui/libre-webui` | `v0.47.0` (`686b7ee98f18`) | 2026-12-28 | 125 | **Apache-2.0** | TypeScript (React + Express + SQLite/PG) | **Adopt (Foundation)** | Clean Apache-2.0 license, no CLA/relicensing, zero telemetry, built-in `gemini.json`, MCP SDK, Strands harness, sandboxed Work containers, and local-first SQLite. |
| `Sasivan/Mioai` (FusionRelay) | `main` (`c4de099419b8`) | 2026-12-26 | 0 | **Missing / Unknown** (`LICENSE` 404) | JavaScript ESM (Node >=20) | **Concept Only** | Reference only for provider routing concepts. **Do not copy verbatim source code** until a permissive license is added. Never modify original repo. |
| `modelcontextprotocol/typescript-sdk` | `v2.6.0` (`09a097deb995`) | 2026-12-24 | 14,015 | **Apache-2.0 / MIT** (transitioning to Apache-2.0) | TypeScript | **Reuse Existing** | Already declared in Libre WebUI `backend/package.json` (`@modelcontextprotocol/sdk`, `@modelcontextprotocol/client`). Zero new install needed. |
| `microsoft/monaco-editor` | `v0.58.0` (`0418f2436ebd`) | 2026-12-28 | 47,096 | **MIT** | TypeScript / JS | **Defer (Stage 4 Canvas)** | Mature code editor for enhanced Canvas editing. Not installed in `v0.47.0` (which uses `react-syntax-highlighter` + `refractor`). Heavy bundle; lazy-load only when Canvas stage begins. |
| `microsoft/playwright` | `v1.66.1` (`854ed017757d`) | 2026-12-28 | 103,699 | **Apache-2.0** | TypeScript / Node + Browsers | **Reuse Existing** | Already declared in Libre WebUI `frontend/package.json` (`@playwright/test: ^1.66.1`) with **86** E2E specs under `frontend/e2e/`. Zero new install needed. |
| `promptfoo/promptfoo` | `0.128.0` (`15b41af8dd50`) | 2026-12-28 | 28,950 | **MIT** | TypeScript / Node | **Defer (Stage 3 Evals)** | Strong CLI/YAML benchmark & prompt regression suite. Complements Libre WebUI's existing `routes/evaluations.ts`. Run as optional CLI/dev tool, not mandatory runtime dep. |
| `BerriAI/litellm` | `v1.115.1` (`5b900033d152`) | 2026-12-28 | 66,291 | **MIT** (core) / Commercial (`litellm/enterprise/`) | Python + Rust hot-path | **Reject as Runtime Dep** | Adds Python/Rust operational footprint and duplicates Libre WebUI's own plugin gateway. Enterprise governance features are paid/non-MIT. Revisit only if >10 providers require a standalone proxy. |
| `danny-avila/LibreChat` | `v0.8.9` (`991b5a5fd23f`) | 2026-12-27 | 48,688 | **MIT** | TypeScript (Node + MongoDB) | **Reject (Redundant)** | Complete competing AI chat app. Installing alongside Libre WebUI violates single-foundation constraint and introduces MongoDB operational overhead. |
| `open-webui/open-webui` | `v0.14.3` (`8f8ff29b4c6e`) | 2026-12-28 | 162,338 | **Open WebUI License** (BSD-3-Clause + branding clause) | Python + Svelte | **Reject (License + Redundant)** | Complete competing AI chat app. Branding/white-label removal is restricted above 50 end-users without an Enterprise License. Incompatible with unconstrained new product branding. |

---

## 2. Detailed License & Stewardship Findings

### Critical Compliance Check — `libre-webui/libre-webui`
- Verified `LICENSE` begins with **Apache License, Version 2.0 (January 2004)**.
- No Contributor License Agreement (CLA) assignment requirement noted in upstream charter (`CHARTER.md`).
- Zero built-in application telemetry or phone-home analytics.
- **Obligations for our workspace:** Retain `LICENSE`, preserve upstream copyright/attribution notices, document modifications in `THIRD_PARTY_NOTICES.md` and `CHANGELOG` notes.

### Critical Compliance Check — `Sasivan/Mioai`
- Direct fetch to `https://raw.githubusercontent.com/Sasivan/Mioai/c4de099419b8562d3c1bd04e6b1dce9c81f522bd/LICENSE` returned **HTTP 404**.
- GitHub API returned `license: null`.
- Under default copyright law, repositories without a license grant no automatic redistribution rights.
- **Action:** Treat FusionRelay strictly as an **architectural reference** owned by the project stakeholder. Do not copy code files verbatim into an Apache-2.0 repository unless the owner explicitly confirms copyright ownership and adds an Apache-2.0/MIT grant.

### Critical Compliance Check — `open-webui/open-webui`
- Verified `LICENSE` uses the custom **Open WebUI License** (branding preservation requirement for >50 users / commercial white-labeling). Confirmed as **NOASSERTION** by GitHub SPDX detector. Rejected in favor of Libre WebUI's pure Apache-2.0.

### Critical Compliance Check — `BerriAI/litellm`
- Verified `LICENSE` grants **MIT** for code outside `litellm/enterprise/`, and a separate commercial license inside `litellm/enterprise/`. Confirmed why GitHub reports `NOASSERTION`. Rejected to avoid dual-runtime complexity and accidental reliance on commercial governance modules.

### Critical Compliance Check — `modelcontextprotocol/typescript-sdk`
- Verified `LICENSE` explicitly notes transition from **MIT** to **Apache-2.0**, with documentation under **CC-BY-4.0**. Both MIT and Apache-2.0 are compatible with our Apache-2.0 foundation.

---

## 3. FusionRelay (`Sasivan/Mioai`) Concept Reuse Evaluation

Inspected files: `README.md`, `package.json`, `src/providers.mjs` (1,045 lines), `src/router.mjs` (3,381 lines), `src/secure.mjs` (51 lines), `src/store.mjs` (177 lines), `src/ratings.mjs`.

| Concept in FusionRelay | Reuse Decision | Integration Target in Libre WebUI | Notes |
| --- | --- | --- | --- |
| **Continuous Round-Robin Key Rotation** (persisted cursor across restarts) | **Adopt Concept (Stage 2)** | New backend `keyPoolService.ts` wrapping `pluginCredentialsService.ts` | Store cursors in SQLite; never persist raw API keys in plaintext JSON or browser state. |
| **Model-Scoped 429 Quota & Key Cooldowns** (`markKeyFailure` skips cooling whole key when error is `limit: 0` / per-model quota or `504` timeout) | **Adopt Concept (Stage 2)** | `providerFailoverService.ts` | Respect upstream `Retry-After` headers (bounded 5–3600s); distinguish per-model quota exhaustion from key-wide auth/rate limits. |
| **Smoothed Reliability Prior** (`(ok + 0.92 * 4) / (calls + 4)` + EMA latency) | **Adopt Concept (Stage 3)** | Model intelligence scoring | Avoids cold-start penalty on newly added models before real benchmark data accumulates. |
| **Failover Hierarchy** (next key → next model → next provider) | **Adopt Concept (Stage 2)** | `providerFailoverService.ts` | Must preserve streaming error semantics and stop immediately on client `AbortSignal`. |
| **Routing Strategies** (`auto`, `decision`, `fusion`, `balanced`, `smartest`, `fastest`, `reliable`, `round-robin`, `priority`) | **Adopt Selectively (Stage 2–3)** | Extend `routes/decisions.ts` | Map `decision` strategy onto Libre WebUI's existing Gemini `gemini-decision-1` capability first. |
| **Multi-Model Fusion Synthesis** (parallel draft panel `k`, quorum, judge merge) | **Defer (Stage 3)** | Optional orchestration pipeline | Respect ₹0/quota constraints; default OFF so requests do not multiply API token spend unintentionally. |
| **Heuristic Task-Focus Ratings** (`heuristicRatings`, `guessVision`, `isNonChatModel`) | **Adopt Concept (Stage 3)** | Model capability registry | Seed initial metadata, then calibrate with real benchmark/Promptfoo results. |
| **AES-256-GCM Secret Vault** (`src/secure.mjs` `<dataDir>/.secret` mode `0600`) | **Already Covered** | Reuse Libre WebUI `encryptionService.ts` | Upstream `v0.47.0` already uses AES-256-GCM (`LWB1` envelope). Do not duplicate. |
| **NVIDIA NIM Preset** (`https://integrate.api.nvidia.com/v1`, image URL `ai.api.nvidia.com/v1/genai`) | **Adopt Config Reference (Stage 1)** | New `plugins/nvidia.json` | Libre WebUI `v0.47.0` does not ship an NVIDIA plugin yet. |
| **Legacy Frontend (`public/app.js`, `public/styles.css`) & Storage (`src/store.mjs`, `firebase`)** | **Reject** | Replaced entirely by Libre WebUI | Do not couple new app to Mioai's standalone UI, `server.mjs`, Firebase config, or file storage. |
| **Demo Mode (`src/demo.mjs`) & `@openai/agents` dep** | **Reject** | Not needed | Libre WebUI already ships `@strands-agents/sdk` and real provider plugins; no mock fallback data required. |

---

## 4. Redundancy & Dependency Discipline

Dependencies **NOT added** in Stage 0:
- No second chat UI framework (Open WebUI, LibreChat).
- No Python gateway runtime (LiteLLM).
- No duplicate MCP SDK (already present in Libre WebUI backend).
- No `@google/genai` duplication inside Libre WebUI (native `plugins/gemini.json` already handles `generateContent` via `x-goog-api-key`).
- No `monaco-editor`, `playwright`, or `promptfoo` until their respective stages are approved.
- No mandatory paid databases, auth SaaS, or hosted vector stores.
