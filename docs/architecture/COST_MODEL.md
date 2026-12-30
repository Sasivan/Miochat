# Cost Model — ₹0-First Architecture (Stage 0)

**Principle:** Every mandatory component in Stage 0 and baseline self-hosting must run at **₹0 incremental software licensing cost** using open-source software and the user's existing Google Gemini and NVIDIA API credentials.

---

## 1. Software & Licensing Cost Breakdown

| Component | Technology | License | Software Cost |
| --- | --- | --- | --- |
| Application Foundation | Libre WebUI `v0.47.0` | Apache-2.0 | ₹0 |
| Database (Default) | SQLite (`better-sqlite3`) | MIT | ₹0 |
| Optional Scale Database | PostgreSQL (self-hosted, future) | PostgreSQL License | ₹0 (self-hosted hardware only) |
| Optional Cache / Coordination | Redis (self-hosted, future) | Open-source self-hosted | ₹0 (not needed in Stage 0) |
| Tool Protocol | `@modelcontextprotocol/sdk` (bundled) | Apache-2.0 / MIT | ₹0 |
| Agent Harness | `@strands-agents/sdk` (bundled) | Open-source (bundled in Libre WebUI) | ₹0 |
| Containerization | Docker Engine / Compose | Apache-2.0 (Engine) | ₹0 (note: check Docker Desktop commercial terms on large orgs; use Linux Engine / Podman / Colima) |
| Future Code Editor | `monaco-editor` (Stage 4) | MIT | ₹0 |
| E2E Testing | `@playwright/test` (`^1.66.1`, bundled in `frontend/`) | Apache-2.0 | ₹0 |
| Future Eval CLI | `promptfoo` (Stage 3) | MIT | ₹0 |
| Optional Local Inference | Ollama / llama.cpp / MLX (optional) | MIT / Apache-2.0 | ₹0 (user hardware only) |

---

## 2. LLM Provider & API Credential Cost Policy

- **No additional mandatory LLM providers.**
- **Existing credentials only:**
  1. **Google Gemini (`GEMINI_API_KEY`)** — uses user's existing Google AI Studio / Gemini API access via Libre WebUI's native `plugins/gemini.json`.
  2. **NVIDIA NIM (`NVIDIA_API_KEY`, added in Stage 1)** — uses user's existing NVIDIA Build API credentials via OpenAI-compatible endpoint (`https://integrate.api.nvidia.com/v1`).
- **Stage 0 API Spend:** **₹0 / 0 LLM API calls** made by Stage 0 initialization research or documentation build.
- **Quota Protection Rules (Stages 1–3):**
  - Default routing uses **single-model execution** (`explicit` or `auto`), never multi-model fan-out.
  - Multi-model **Fusion** (parallel `k` drafts + judge call) is strictly **opt-in** because one prompt consumes `k + 1` model calls.
  - Failover attempts are capped (default ≤3) and stop immediately on client cancellation (`AbortSignal`).
  - Decision routing (`gemini-decision-1`) should only trigger when the user selects `auto`/`decision` mode.

---

## 3. Hosting & Infrastructure Assumptions (No Free Cloud Assumption)

Do **not** assume any third-party cloud hosting tier remains permanently free.

| Deployment Mode | Infrastructure Cost | Notes |
| --- | --- | --- |
| **Local Workstation / Laptop** (Stage 0 default) | ₹0 incremental | Node.js ≥22.22.0 or Docker Compose bound to `127.0.0.1` |
| **Existing Home Server / Mini-PC** | ₹0 SaaS (electricity + ISP only) | Self-hosted reverse proxy (Caddy/Nginx) + SQLite volume backup |
| **Cloud VPS / Managed DB / Managed S3** | **Paid (>₹0)** | Optional later; not assumed free and not required for Stage 0 |

---

## 4. Cost Controls Built into Architecture

- SQLite file persistence avoids paid managed database instances.
- Local filesystem storage (`DATA_DIR=./data`) avoids paid S3 egress in single-node mode.
- In-memory BM25 + vector ranking avoids hosted vector DB subscriptions (Pinecone, Weaviate Cloud, etc.).
- No LiteLLM Enterprise, Open WebUI Enterprise, or paid SaaS observability required.
- Libre WebUI includes `routes/costs.ts` and `PluginUsagePage.tsx` for future per-provider usage tracking.
