# Local Deployment Acceptance Report

**Project:** Libre WebUI `v0.47.0` AI Workspace  
**Pinned commit:** `686b7ee98f1830c1c61d3c714f832732411e38b5`  
**Date:** 2026-12-30  
**Authorized scope:** **LOCAL deployment setup and verification only** (no public exposure, staging infrastructure, DNS, HTTPS, reverse proxy, tunnels, or paid services).

---

## 1. Exact Start Command & Local Endpoint

### Standard Local Production Command (workstation)
```bash
npm run build
NODE_ENV=production SERVE_FRONTEND=true WEBUI_HOST=0.0.0.0 PORT=8080 npm start
```
Then open `http://localhost:8080` (health check: `http://localhost:8080/api/health`).

### Required Runtime Environment Variables
Generate strong random values before starting outside ephemeral checks:
- `JWT_SECRET` (64 hex chars / 32 random bytes)
- `ENCRYPTION_KEY` (64 hex chars / 32 random bytes)
- `DATA_DIR` (persistent writable directory; defaults to the configured data directory holding `data.sqlite` and `blobs/`)
- `PLUGINS_DIR` (plugin directory; keep `plugins/nvidia.json` absent while NVIDIA trust-anchor approval remains pending)
- `CORS_ORIGIN` (match the local origin, e.g. `http://localhost:8080`)
- `OLLAMA_BASE_URL` (optional; defaults to `http://127.0.0.1:11434`)

### Port Used During Container Verification
- **`0.0.0.0:8080`** is already occupied inside this container by the platform nginx proxy (`NGINX_PORT=8080`).
- Live production verification ran the exact built server (`node backend/dist/main.js`) with `NODE_ENV=production SERVE_FRONTEND=true WEBUI_HOST=0.0.0.0` on isolated loopback ports **`18080`–`18083`** (`http://127.0.0.1:18080`), using temporary `DATA_DIR` and `PLUGINS_DIR` cleaned up immediately after each run.

---

## 2. Pre-Deployment Audit & Build Verification

| Check | Status | Evidence |
| --- | --- | --- |
| Runtime dependency audit (`npm audit --omit=dev --audit-level=low`) | **PASS** | `found 0 vulnerabilities` (`exit 0`). Added compatible same-major overrides in `package.json`: `"es-toolkit": "^1.53.1"` (`1.54.0` installed, resolves `GHSA-mc5p-3gj7-h877` via `recharts@3.11.3`) and `"hono": "^4.13.26"` (`4.13.28` installed, resolves `GHSA-fchq-xxfc-3c5m` via `@modelcontextprotocol/sdk@1.32.3`). No findings suppressed. |
| Full dependency audit incl. dev dependencies (`npm audit --audit-level=low`) | **PARTIAL** | 2 dev-only advisories remain (not in runtime production graph, not suppressed): `minimatch` `11.0.0 - 11.0.24` (moderate, `GHSA-p9q2-3w37-w9wr`) and `tar` `<=8.2.0` (low, `GHSA-q375-c72j-q2hj`, Windows drive root). |
| Production build (`npm run build`) | **PASS** | `frontend` Vite build succeeded (`11.57s`) and `backend` `tsc` compiled cleanly. |
| Compose security test 36 (`scripts/test-live-deployment-security.mjs`) | **PASS** | Updated expectation to `'local Compose defaults keep Work socket-free without publishing Ollama'` (`assert.doesNotMatch` for `docker.sock` and `group_add:`). `1/1 PASS`. |
| Work isolation suite (`scripts/test-s4b-work-isolation.mjs`) | **PASS** | `12/12 PASS`. |
| All 6 default Compose files socket-free | **PASS** | Zero matches for `docker.sock` across `docker-compose.yml`, `docker-compose.dev.yml`, `docker-compose.gpu.yml`, `docker-compose.external-ollama.yml`, `docker-compose.dev.gpu.yml`, `docker-compose.dev.external-ollama.yml`. |
| Socket-proxy Compose hardening (`docker-compose.socket-proxy.yml`) | **PASS** | Verified `init: true`, `no-new-privileges:true`, `internal: true`, and `/var/run/docker.sock:/var/run/docker.sock:ro` mounted only inside the isolated proxy container (not in `libre-webui`). |
| NVIDIA plugin isolation | **PASS** | `plugins/nvidia.json` absent; trust-anchor verifier untouched. |

---

## 3. Single-Port Production Server & Restart Persistence

| Check | Status | Evidence |
| --- | --- | --- |
| Clean boot (`NODE_ENV=production SERVE_FRONTEND=true`) | **PASS** | `boot1Errors: []` (zero critical/fatal startup errors). |
| Health probes (`/api/health`, `/api/health/live`, `/api/health/ready`, `/api/health/deep`) | **PASS** | All returned `200`; `/api/health` returned `Cache-Control: no-store`, `status: "alive"`, `version: "0.47.0"`; `/api/health/ready` and `/api/health/deep` (admin) returned `status: "ready"`. |
| Single-port frontend serving & SPA fallback | **PASS** | `/`, `/chat`, `/agents`, `/workflows`, `/evaluations` all returned `200 text/html; charset=utf-8` with `<div id="root">` and `Cache-Control: no-cache`; unknown `/api/*` returned `404`. No secrets in HTML. |
| First-run admin onboarding & auth lockdown | **PASS** | Unauthenticated `/api/agents`, `/api/workflows`, `/api/documents`, `/api/system` returned `401`. First signup via `/api/auth/signup` created `admin` (`200`). Second signup returned `403` (`signupEnabled: false`). Wrong password returned `401`. Valid login returned `200` (`HttpOnly`, `SameSite=Strict` cookie protocol active). |
| Stop & restart persistence (SQLite WAL + blobs) | **PASS** | Clean `SIGTERM` exit (`code 0`) and Boot #2 `/api/health` `200`. Persisted records created in Boot #1 all survived Boot #2: admin login (`200`), chat session (`true`), uploaded document (`true`, `data.sqlite` + `blobs/`), custom agent (`true`), workflow definition (`true`), and paused workflow run (`awaiting_approval`). |

---

## 4. Actual Local Provider & Binary Availability

Checked directly against the container environment and live backend endpoints (`/api/documents/processing/capabilities`, `/api/fusion/availability`, `/api/ollama/health`):

| Component | Status | Details |
| --- | --- | --- |
| `ghostscript` | **Available** | Detected `true` by `/api/documents/processing/capabilities`. |
| `imagemagick` | **Available** | Detected `true` by `/api/documents/processing/capabilities`. |
| `ffmpeg` / `ffprobe` | **Available** | Detected `true` by `/api/documents/processing/capabilities`. |
| `ollama` | **Absent** | No binary; `127.0.0.1:11434` connection refused. `/api/ollama/health` returned `503`, `/api/ollama/models` returned `500`, and `Settings → Documents` showed embedding model `nomic-embed-text` `Status: Unavailable`. |
| `docker` CLI | **Absent** | Not installed in this container (`spawnSync docker ENOENT` in Docker render tests). |
| `tesseract` (OCR) | **Absent** | Detected `false`. |
| `whisper.cpp` / Whisper model | **Absent** | Detected `whisperCpp: false`, `whisperModelConfigured: false`. |
| `promptfoo` | **Absent** | CLI not installed in container. |
| Multi-model Fusion | **Disabled (fail-closed)** | `/api/fusion/availability` returned `enabled: false`, `requiresExplicitOptIn: true`, `automaticRoutingEnabled: false`, `models: []`. |

---

## 5. Live Unmocked Browser Verification (Headless Chromium)

Tested directly against the running single-port production build (`http://127.0.0.1:18080`–`18083`) using Playwright headless Chromium (zero API mocks).

| User Journey | Status | Evidence |
| --- | --- | --- |
| 1. Sign in via real `/login` UI | **PASS** | Redirected unauthenticated `/` → `/login`; submitted admin credentials; signed in to `/`; zero uncaught `pageerror`s. |
| 2. Open Chat & persisted session visibility | **PARTIAL** | `/chat` rendered cleanly, showed persisted session `'Local Prod Persistence Check'`, leaked no secrets. Live LLM message streaming/cancellation could not execute because Ollama is absent (`503 /api/ollama/health`, `500 /api/ollama/models`). |
| 3. Live LLM chat streaming / cancellation | **BLOCKED** | Ollama binary/service is absent in this container (`127.0.0.1:11434` refused). |
| 4. Upload & process document + `Settings → Documents` | **PARTIAL** | API upload (`POST /api/documents/upload` → `202`) persisted across restart; chunking job (`POST /api/documents/processing/document` → `202`) reached `state: "completed"` (`chunkCount: 1`). `Settings → Documents` opened and honestly showed `Embeddings Status: Unavailable` (`Chunks with embeddings: 0 / 1`). OCR/transcription jobs are unavailable (`tesseract`/`whisper.cpp` absent). |
| 5. Custom Agent creation, persistence & run | **PARTIAL** | `POST /api/agents` (`201`) persisted across restart and displayed `'Local Verify Agent'` on `/agents`. `POST /api/agents/:id/runs` (`201`) failed closed honestly with `"Custom agent has no configured model for live execution"` (no LLM provider available). |
| 6. Unified Tool Registry & audit trail | **PASS** | `GET /api/tools/registry` returned `200` with `14` tools; `POST /api/tools/registry/execute` (`get_work_status`) succeeded (`200`, `dockerSocketExposed: false`); `GET /api/tools/audit` recorded `3` live audit entries. |
| 7. Workflow creation, restart persistence, browser approval & escaped output | **PASS** | Created DAG workflow (`get_work_status` → `condition` → `create_artifact` approval gate). Run paused at `awaiting_approval`, survived full server restart, appeared in `/workflows` → `Execution History (1)` → `Inspect`, clicked `data-testid="workflow-approve-btn"` in live browser, transitioned to `completed`, displayed `'UI Approved Artifact'` in drawer, and triggered `0` alert dialogs despite `<script>alert(1)</script>` in artifact content. |
| 8. Artifact sandbox & CSP isolation | **PASS** | `GET /api/artifacts/sandbox` returned `200` with `object-src 'none'`, `manifest-src 'none'`, `base-uri 'none'`, `form-action 'none'`, `frame-ancestors`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, and no `allow-popups`. |
| 9. `/evaluations` Harness tab | **PASS** | `GET /api/evaluations/harness/fixtures` returned `200` with `5` fixtures; browser clicked `Harness` tab on `/evaluations` and displayed real backend harness/fixture content. |
| 10. Mobile `375×812` horizontal overflow | **PASS** | `overflowPx: 0` (`scrollWidth: 375 === innerWidth: 375`) across `/chat`, `/agents`, `/workflows`, and `/evaluations`. |

---

## 6. Security Verification Summary

| Check | Status | Evidence |
| --- | --- | --- |
| Default Compose socket-free | **PASS** | Zero `docker.sock` mounts and zero `group_add:` entries in all 6 default Compose files. |
| No silent fallback to host Docker socket | **PASS** | Live `GET /api/system` reported `docker.available: false`, `docker.socketMounted: false`, `"direct host docker.sock access is disallowed; configure an explicit socket-proxy endpoint."` Live `get_work_status` reported `dockerSocketExposed: false`. |
| Work agent CLI execution disabled by default | **PASS** | `GET /api/work/agents/access` returned `mode: "disabled"`. |
| Artifact sandbox headers & CSP | **PASS** | All strict directives verified live on `GET /api/artifacts/sandbox`. |
| Credentials & secrets kept server-side | **PASS** | Zero `JWT_SECRET` / `ENCRYPTION_KEY` occurrences in served HTML, rendered page text, or `/api/system` diagnostics JSON. |
| Auth & signup closure enforced | **PASS** | Protected endpoints return `401` unauthenticated; second local signup returns `403` after first admin creation. |
| Docker Compose CLI render tests (`test-docker-layout.mjs`, `test-live-deployment-security.mjs` test 35) | **BLOCKED** | `docker` CLI is absent in this container (`spawnSync docker ENOENT`). |

---

## 7. Remaining Limitations & Operational Notes

1. **No local LLM / embedding runtime in this container:** Ollama (`127.0.0.1:11434`) is absent, so live chat streaming/cancellation, live LLM-backed custom agent runs, and document embeddings (`nomic-embed-text`) were not exercised end-to-end. On a workstation with Ollama installed, run `ollama serve` and pull a chat + embedding model before testing those flows.
2. **Optional media/OCR/eval binaries absent:** `tesseract`, `whisper.cpp` (plus model file), `promptfoo`, and `docker` CLI are not installed in this container (`ghostscript`, `imagemagick`, `ffmpeg`, and `ffprobe` *are* present).
3. **Graceful error status on missing Ollama:** When Ollama is unreachable, `/api/ollama/health` returns `503` (good), while `/api/ollama/models` returns `500` and `EmbeddingService.getAvailableModels` logs a stack trace on stderr. Non-blocking, but a minor polish item if desired before staging.
4. **Per-IP rate limits under rapid full-page reloads:** `/api/preferences` enforces `30 req/min/IP` and `/api/chat` enforces `60 req/min/IP`. Normal SPA navigation triggered zero `429`s (`rateLimitedPaths: []`); rapid scripted hard reloads (`page.goto`) hit `429` as designed.
5. **First-run "What's new" modal:** On fresh browser profiles, the `"What's new"` dialog intercepts pointer events until explicitly closed via its close button.
6. **Port `8080` conflict inside this container:** The host container platform nginx occupies `0.0.0.0:8080`; local production testing used `PORT=18080`–`18083`.
7. **2 dev-only npm advisories remain:** `minimatch` (`GHSA-p9q2-3w37-w9wr`, moderate) and `tar` (`GHSA-q375-c72j-q2hj`, low, Windows drive root). Zero runtime (`--omit=dev`) advisories remain.

---

## 8. Authorization Gate

Local deployment setup and verification are complete within the authorized local-only scope. No staging infrastructure, public DNS, HTTPS, reverse proxy, tunnels, or paid services have been configured.

**Pending decision:** Do you authorize proceeding to **staging deployment**?
