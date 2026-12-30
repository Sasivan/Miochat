# Stage 0 Completion Report

**Project:** New Self-Hosted AI Workspace
**Date:** 2026-12-28
**Stage Gate Status:**
- **S0A — Foundation & Repository Research:** **PASS**
- **S0B — Project Architecture & Technology Decisions:** **PASS**
- **S0C — New Repository Initialization & Runtime Verification:** **PARTIAL** (all documentation, upstream pinning, license/attribution files, and setup runbooks are complete; full `libre-webui` monorepo clone, Docker Compose boot, admin setup, and live chat smoke test must be executed on a local/Docker host outside this single-SPA preview container)

> **STOP AFTER STAGE 0.** No Stage 1 provider changes, UI redesigns, or new runtime dependencies have been implemented. Awaiting independent review and explicit approval.

---

## 1. Selected Upstream Version & Commit

- **Repository:** `https://github.com/libre-webui/libre-webui`
- **Release Tag:** `v0.47.0` (published `2026-12-22T18:35:36Z`)
- **Exact Commit SHA:** `686b7ee98f1830c1c61d3c714f832732411e38b5`
- **Default Branch:** `main` (last pushed `2026-12-28T09:09:00Z`)
- **License:** Apache License 2.0 (verified via raw `LICENSE`)
- **Reference Repo Inspected:** `https://github.com/Sasivan/Mioai` (`main` @ `c4de099419b8562d3c1bd04e6b1dce9c81f522bd`, **no LICENSE file — HTTP 404**; original repository untouched)

---

## 2. Deliverable Inventory

| # | Deliverable | Path | Status |
| --- | --- | --- | --- |
| 1 | Foundation Architecture | `docs/architecture/FOUNDATION.md` | Created |
| 2 | Reuse & Research Matrix | `docs/architecture/REUSE_MATRIX.md` | Created |
| 3 | Provider & Internal Contracts | `docs/architecture/PROVIDER_CONTRACT.md` | Created |
| 4 | Security Model | `docs/architecture/SECURITY_MODEL.md` | Created |
| 5 | Cost Model (₹0-First) | `docs/architecture/COST_MODEL.md` | Created |
| 6 | Stage 0 Report | `docs/stages/STAGE_0_REPORT.md` | Created |
| 7 | Stage Roadmap | `docs/stages/STAGE_ROADMAP.md` | Created |
| 8 | License & Third-Party Attribution | `LICENSE`, `THIRD_PARTY_NOTICES.md` | Created |
| 9 | Repo Initialization & Setup Guide | `docs/setup/REPO_INITIALIZATION.md`, `docs/setup/upstream-manifest.json` | Created |

---

## 3. Existing Libre WebUI Functionality Preserved

No upstream UI files were redesigned, removed, or replaced. The architecture explicitly preserves:
- Sidebar, navigation, and responsive layout.
- Conversation history, chat layout, and message rendering.
- Composer and attachment controls.
- Model selector and plugin configuration UI.
- Artifact rendering and live preview panels.
- Work terminal (`@xterm/xterm`) and screen (`@novnc/novnc`) layout.
- Themes, i18n, settings, user management, and first-user Admin onboarding.
- Native `plugins/gemini.json` and existing `/api/*` + `/v1/*` API boundaries.

---

## 4. Selected Technologies vs. Alternatives

- **Selected Foundation:** Libre WebUI `v0.47.0` (Apache-2.0, Copyright 2025 Kroonen AI, Inc., TypeScript React 19 + Express 5 + SQLite default with optional PG/Redis/S3).
- **Selected Tool Protocol:** Existing `@modelcontextprotocol/sdk` (`^1.30.1`) & `@modelcontextprotocol/client` (`^2.3.1`) (already bundled in Libre WebUI backend).
- **Selected E2E Harness:** Existing `@playwright/test` (`^1.66.1`) with 86 E2E specs under `frontend/e2e/` (already bundled in Libre WebUI frontend devDependencies).
- **Selected Agent Harness:** Existing `@strands-agents/sdk` & `@strands-agents/harness` (already bundled).
- **Rejected Redundant Apps:** `danny-avila/LibreChat` (`v0.8.9`, MIT, MongoDB + full second chat app) and `open-webui/open-webui` (`v0.14.3`, custom branding clause >50 users + full second chat app).
- **Rejected Heavy Proxy Dep:** `BerriAI/litellm` (`v1.115.1`, Python/Rust extra runtime, commercial `litellm/enterprise/` folder, duplicates native plugin architecture).
- **Deferred Selective Tools:** `microsoft/monaco-editor` (`v0.58.0`, MIT → Stage 4 Canvas), `promptfoo/promptfoo` (`0.128.0`, MIT → Stage 3 Evals).

---

## 5. Dependencies Added or Avoided

- **Added to Libre WebUI:** **0** (Stage 0 makes no modifications to Libre WebUI code or dependencies).
- **Added to Stage 0 Portal Preview:** **0** (built using pre-installed React 19, Vite, Tailwind CSS v4, TypeScript, and `lucide-react`).
- **Avoided:** LibreChat, Open WebUI, LiteLLM, duplicate MCP SDK, duplicate `@google/genai` inside Libre WebUI, Monaco/Playwright/Promptfoo binaries, paid SaaS DB/vector services.

---

## 6. S0C Acceptance Check Matrix (Executed 2026-12-28)

| # | Acceptance Check | Status | Exact Evidence / Reason |
| --- | --- | --- | --- |
| 1 | Node.js `>=22.22.0` & exact commit `686b7ee98f1830c1c61d3c714f832732411e38b5` | **PASS** | `node -v` → `v22.24.0`; `npm -v` → `10.9.9`; `git -C /tmp/stage0-verify/libreai-workspace rev-parse HEAD` → `686b7ee98f1830c1c61d3c714f832732411e38b5` on branch `feat/stage-0-foundation`. |
| 2 | Actual `npm ci` + zero upstream dependency changes | **PASS** | `npm --prefix /tmp/stage0-verify/libreai-workspace ci --no-audit --no-fund` exited `0` (`added 961 packages in 1m`; `better-sqlite3@13.2.0` native `node-gyp rebuild` exited `0`). `git diff --stat -- package.json package-lock.json backend/package.json frontend/package.json` returned empty (0 edits). |
| 3 | Full `frontend` + `backend` build (`npm run build`) | **PASS** | Built `artifact-runtime`, Vite frontend (`✓ built in 4.87s`), and backend `tsc` with **`EXIT:0`**. Zero API key patterns (`AIza...`, `nvapi-...`, `sk-proj/live/test-...`) found in `frontend/dist/`. |
| 4a | Backend startup, health endpoint, & clean shutdown | **PASS** | `node backend/dist/main.js` on isolated `PORT=3009` returned `GET /health` → `200 {"success":true,"status":"alive","timestamp":"2026-12-28T15:57:55.570Z","version":"0.47.0"}` (`GET /api/health` returned `404` — fixed in `REPO_INITIALIZATION.md`). `SIGTERM` exited cleanly with code `0`; zero leftover backend processes. |
| 4b | First-user Admin onboarding & closed subsequent signup | **PASS** | Unauth `GET /api/chat/sessions` → `401`; unauth `GET /api/documents` → `401`. `POST /api/auth/signup` created `s0c_admin` (`200`, `role: "admin"`). Second `POST /api/auth/signup` returned **`403`** (`"Registration is disabled"`). |
| 4c | Plugins & documents APIs reachable (no NVIDIA plugin yet) | **PASS** | `GET /api/plugins` → `200` (`23` runtime plugins loaded, `hasGemini: true`, `hasNvidia: false`). `GET /api/documents` → `200`. |
| 4d | Browser UI click-through, navigation, responsive layout, screenshots, model selector & attachment UI | **NOT TESTED** | No Chromium/Firefox/Chrome binary installed in this sandbox (`~/.cache/ms-playwright/` contains no browser downloads; no system browser found). Cannot render real screenshots or test interactive drag/drop UI here. |
| 4e | HttpOnly cookie transport in real browser | **NOT TESTED** | API-only `fetch` returned `cookieCount: 0` (token mode without browser `Origin`/cookie session). Must be confirmed in a real browser via Vite proxy (`changeOrigin: false` verified in `frontend/vite.config.ts:154`). |
| 5 | Conversation creation, SQLite encryption at rest & restart persistence | **PASS** | `POST /api/chat/sessions` → `200` (`id: "5aab0aa2-9cb7-426d-8543-c1342ed30487"`, `model: "gemini-2.5-flash"`). Disk `DATA_DIR` verified: `data.sqlite` (`1,335,296` bytes, `84` tables), `.encryption_key` (`64` bytes), `.preflight-verification.json`, `blobs/`, `plugins/`. Title stored AES-256-GCM encrypted (`iv:authTag:ciphertext`). After full `SIGTERM` restart and re-login (`200`), `GET /api/chat/sessions` returned `foundOriginalSession: true`, `persistedTitle: "Stage 0 Persistence Check"`, `persistedModel: "gemini-2.5-flash"`. |
| 6a | Audit Docker Compose & remove default `/var/run/docker.sock` mount | **PASS** | Confirmed all 6 standard Compose files (`docker-compose.yml`, `docker-compose.dev.yml`, `docker-compose.gpu.yml`, `docker-compose.dev.gpu.yml`, `docker-compose.external-ollama.yml`, `docker-compose.dev.external-ollama.yml`) mount `/var/run/docker.sock` at line 61 and `group_add: ['${DOCKER_GID:-0}']` at line 67. Removed both from `/tmp/stage0-verify/libreai-workspace/docker-compose.dev.yml` and saved hardened copy to `docs/setup/docker-compose.dev.no-socket.yml`. |
| 6b | Live `docker compose up` startup | **BLOCKED** | `docker` CLI is not installed in this sandbox container. |
| 7 | Minimal live Gemini chat request (authorized free quota only) | **NOT TESTED** | `GEMINI_API_KEY` env var name exists in shell, but value was never read/exposed and **0 LLM API calls** were executed because free quota availability and explicit authorization for a live call were not confirmed. Backend smoke tests explicitly passed `GEMINI_API_KEY=""`. |
| 8 | Upstream license, attribution & Stage 0 portal build/lint | **PASS** | Verbatim Apache-2.0 `LICENSE` (`Copyright 2025 Kroonen AI, Inc.`) and `THIRD_PARTY_NOTICES.md` preserved. Stage 0 portal verified via `compile_applet` and `lint_applet` together. |

### Exact Executed Commands & Key Log Output

```text
# 1. Node & commit pin
node -v                                     => v22.24.0
npm -v                                      => 10.9.9
git -C /tmp/stage0-verify/libreai-workspace rev-parse HEAD
                                            => 686b7ee98f1830c1c61d3c714f832732411e38b5

# 2. Reproducible install & native better-sqlite3 build
npm --prefix /tmp/stage0-verify/libreai-workspace ci --no-audit --no-fund
                                            => added 961 packages in 1m (EXIT:0)
                                            => better-sqlite3@13.2.0 node-gyp rebuild (code 0)

# 3. Full frontend + backend build
npm --prefix /tmp/stage0-verify/libreai-workspace run build
                                            => frontend: ✓ built in 4.87s
                                            => backend: tsc (EXIT:0)

# 4. Two-phase cold start -> signup -> session -> restart -> verify persistence
node /tmp/stage0-verify/s0c-smoke.mjs       => EXIT:0
  Health /health: {"success":true,"status":"alive","version":"0.47.0"}
  Unauth GET /api/chat/sessions status: 401
  First signup status: 200 role: admin
  Second signup status: 403 ("Registration is disabled")
  GET /api/plugins status: 200 count: 23 hasGemini: true hasNvidia: false
  GET /api/documents status: 200
  POST /api/chat/sessions status: 200 id: 5aab0aa2-9cb7-426d-8543-c1342ed30487
  Phase 1 stopped cleanly. Exit code: 0
  data.sqlite: 1,335,296 bytes (84 tables; encrypted title ciphertext verified)
  Phase 2 login status: 200 role: admin
  Phase 2 GET /api/chat/sessions: foundOriginalSession: true
  Phase 2 stopped cleanly. Exit code: 0

# 5. Secret scan & cleanup check
grep -roE "(AIza[0-9A-Za-z_-]{30,}|nvapi-[0-9A-Za-z_-]{20,}|sk-(proj|live|test)-[0-9A-Za-z_-]{20,})" frontend/dist/
                                            => CLEAN (zero matches)
ps -ef | grep backend/dist/main.js          => CLEAN (zero leftover processes)
```

---

## 7. Outstanding Limitations & Risks

1. **Browser UI & Screenshots Not Executed Here:** Install Chromium (`npx playwright install chromium`) on a desktop workstation and run `npm run dev` to capture desktop + mobile screenshots of First-Time Setup, Chat, Model Selector, Attachments, and verify HttpOnly cookie session binding.
2. **Docker Startup Blocked Here:** Run `docker compose -f docs/setup/docker-compose.dev.no-socket.yml up --build` on a host with Docker Engine installed. Do not re-add `/var/run/docker.sock` unless explicitly approving root-equivalent Work container access.
3. **Optional Live Gemini Request Not Executed:** Authorize and run one minimal chat prompt only after confirming your existing `GEMINI_API_KEY` has available free quota.
4. **Mioai License Ambiguity:** `Sasivan/Mioai` has no `LICENSE` file. Reuse **concepts only** until a license is added.
5. **No Bundled NVIDIA Plugin:** Libre WebUI `v0.47.0` ships `gemini.json` but no `nvidia.json` (Stage 1 scope).
6. **Health Route Path:** Upstream mounts health at **`/health`** (not `/api/health`).

---

## 8. Final Gate Verdict Summary

| Gate | Status | Rationale |
| --- | --- | --- |
| **S0A** | **PASS** | All 8 ecosystem repos + `Sasivan/Mioai` inspected live with verified releases, commits, licenses, and stack trade-offs. |
| **S0B** | **PASS** | Five-boundary architecture, internal contracts, security threat matrix, and ₹0-first cost model fully documented against real `v0.47.0` APIs. |
| **S0C** | **PARTIAL** | Node ≥22.22.0, exact commit pin, real `npm ci`, full frontend+backend build, Admin bootstrap, closed signup, auth gating, plugin/documents APIs, SQLite AES-256-GCM encryption, cold-restart persistence, zero secret leaks, and hardened socket-free Compose **ALL PASS**. Live browser UI screenshots (`NOT TESTED`), `docker compose up` (`BLOCKED` — Docker unavailable), and live Gemini request (`NOT TESTED` — awaiting quota authorization) remain open. |
