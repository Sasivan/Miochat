# Deployment Readiness Report — Post Stage 6 Technical Closure

**Project:** Self-hosted AI Workspace based on Libre WebUI `v0.47.0`  
**Pinned Upstream Commit:** `686b7ee98f1830c1c61d3c714f832732411e38b5` (Apache-2.0)  
**Assessment Date:** 2026-12-30  
**Scope:** Post-Stage 6 technical closure, hardening, regression verification, and zero-cost (`₹0`-first) self-hosted local/staging deployment readiness.  
**Overall Classification:** **PARTIAL — Ready for Local/Staging Deployment; Live Production Checks Not Yet Executed**

> **Important:** Live Docker daemon, live Ollama, paid/external cloud LLM providers, external MCP servers, reverse-proxy HTTPS termination, and optional native binaries (`whisper.cpp`, `tesseract`, `promptfoo`) were **not** exercised in this container. Do **not** treat this report as a live production sign-off until the Section 3 workstation checklist is completed.

---

## 1. Exact Repository & Runtime State

- **Workspace root:** `/app/applet` (not initialized as a `.git` repository in this container; version pinned to `libre-webui@0.47.0` in root `package.json`, `frontend/package.json`, and `backend/package.json`).
- **Node.js / npm:** Node `v22.24.0` (`engines.node >= 22.22.0`).
- **Installed dependencies added in closure:** `monaco-editor@0.58.0` (MIT) added to root `package.json` (hoisted cleanly for `frontend`). Zero other packages added.
- **Available media/document binaries in container:** `/usr/bin/ffmpeg`, `/usr/bin/ffprobe`, `/usr/bin/gs` (Ghostscript).
- **Unavailable binaries in container:** `docker`, `whisper` / `whisper-cpp`, `tesseract`, `promptfoo`.
- **NVIDIA plugin isolation:** `plugins/nvidia.json` is absent in root `plugins/`; `backend/src/utils/pluginDefinitionTrust.ts` untouched.
- **Preview / Dev-server connection diagnosis (`refused to connect`):**
  - Container env sets `DEFAULT_APP_PORT=3000`, `PORT=8080`, `NGINX_PORT=8080`, `NODE_ENV=development`.
  - Root `npm run dev` launches `concurrently "npm run dev:backend" "npm run dev:frontend"`.
  - `backend/src/index.ts` binds to `127.0.0.1` (unless `DOCKER_ENV=true` or `WEBUI_HOST=0.0.0.0`) and only serves `frontend/dist` when `NODE_ENV=production` or `SERVE_FRONTEND=true`. As a result, `http://127.0.0.1:3000/` returned **`404`** (while `/api/health` returned **`200`**) and Vite served the UI on `http://127.0.0.1:5173` (`200`, `host: false`).
  - For single-port self-hosted / staging serving, run `npm run build` followed by `NODE_ENV=production SERVE_FRONTEND=true WEBUI_HOST=0.0.0.0 PORT=8080 npm start` (or use `docker compose`).

---

## 2. Outstanding Issues & Their Resolution

| Item | Issue Found | Resolution Applied | Status |
| --- | --- | --- | --- |
| **A. Monaco & Editor Tests** | `monaco-editor` was missing from root `package.json`, leaving `ArtifactMonacoEditor.tsx` dormant and failing `artifactEditor.test.ts` (last 2 tests). | Installed `monaco-editor@0.58.0` in root `package.json`; wired `React.lazy(() => import('@/components/ArtifactMonacoEditor'))` with `appliedContent` draft/Apply/Revert/Reset flow into `frontend/src/components/ArtifactSlideOutPanel.tsx` (preserving `OptimizedSyntaxHighlighter` as fallback and keeping Monaco out of initial `index.html`). | **PASS** (`artifactEditor.test.ts` **8/8**) |
| **B. Docker Isolation Mismatch** | All 6 standard/dev/GPU/external-Ollama Compose files mounted `${DOCKER_SOCKET:-/var/run/docker.sock}` and set `group_add: ['${DOCKER_GID:-0}']`; `docker-compose.socket-proxy.yml` lacked `init: true` and `security_opt: ['no-new-privileges:true']`; `isDefaultHostDockerSocket` did not normalize `..` paths; `resolveDockerEndpoint(undefined, undefined)` silently fell back to `/var/run/docker.sock`; `DockerWorkRuntimeDriver` did not check `assertWorkExecutionAllowed()` before probing Docker CLI; `/tmp` tmpfs lacked `nodev`. | Removed `docker.sock` mount and `group_add` from all 6 Compose files; added `init: true` and `security_opt: ['no-new-privileges:true']` to `docker-socket-proxy`; added `path.posix.normalize()` in `isDefaultHostDockerSocket()`; changed `resolveDockerEndpoint()` to return `null` without explicit endpoint; added `assertWorkExecutionAllowed()` / `evaluateWorkIsolationPolicy()` guards in `probe()`, `terminalUnavailableReason()`, and `openTerminal()`; hardened `/tmp:rw,nosuid,nodev,size=512m`; aligned `scripts/test-work-terminal.mjs` (both the fail-closed endpoint test and stubbing `terminalUnavailableReason` in the mocked cancellation test). | **PASS** (`test-s4b-work-isolation.mjs` **12/12**, `test-work-terminal.mjs` **11/11**) |
| **C. Artifact Security Tests (Node Window Shim)** | `artifactSecurity.test.ts` failed under plain Node because `config.ts`, `artifactSandbox.ts`, and `artifactRuntimeLoader.ts` accessed `window.location` or Vite's `__ARTIFACT_RUNTIME_FINGERPRINT__` unguarded at module load. | Added minimal `typeof window === 'undefined'` guards in `frontend/src/utils/config.ts` and `frontend/src/utils/artifactSandbox.ts`, and `typeof __ARTIFACT_RUNTIME_FINGERPRINT__ === 'string'` guard in `frontend/src/utils/artifactRuntimeLoader.ts`. | **PASS** (`artifactSecurity.test.ts` passes in plain Node without extra deps) |
| **D. Remaining Frontend TS Errors** | 29 `tsc --noEmit` errors existed in dormant `ArtifactMonacoEditor.tsx`. | Resolved completely by installing `monaco-editor@0.58.0`. | **PASS** (`0` TS errors across frontend & backend) |
| **E. Locale Parity & Root Build Integration** | `workTranslations.test.ts` failed because 24 non-English locale files missed 3 keys added in S6B/S6C (`sidebar.navigation.agents`, `sidebar.navigation.workflows`, `evaluations.tabs.harness`). Preview proxy port `3000` returned `404` on `/` under `NODE_ENV=development` without `SERVE_FRONTEND=true`. | Backfilled the 3 missing keys across all 24 locale files (English fallback values until human-translated). Documented exact single-port production serving flags above. | **PARTIAL** (locale parity **352/352 PASS**; preview host/port proxy config remains external to app source) |

---

## 3. Verified Regression Test Results

| Suite / Command | Result | Classification |
| --- | --- | --- |
| `npm run type-check --workspace=backend && npm run build --workspace=backend && npm run lint:strict --workspace=backend` | `exit 0` (0 errors, 0 warnings) | **PASS** |
| `npm run type-check --workspace=frontend` | `exit 0` (0 errors total, incl. Monaco) | **PASS** |
| `npm run build:frontend` | `exit 0` (16.14s, lazy `ArtifactMonacoEditor` chunk + workers) | **PASS** |
| ESLint on edited frontend files (`ArtifactSlideOutPanel.tsx`, `config.ts`, `artifactSandbox.ts`, `artifactRuntimeLoader.ts`) | `exit 0` (0 errors, 0 warnings) | **PASS** |
| `npm exec --workspace=frontend -- node --import tsx --test artifactEditor, artifactSecurity, artifactHtml, artifactParser, s6aContracts, s6bContracts, s6cWorkflowHelpers` | **41/41 PASS** | **PASS** |
| `npm run test:unit --workspace=frontend` | **352/352 PASS** (including all 24 locales) | **PASS** |
| `node --test scripts/test-work-terminal.mjs scripts/test-s4b-work-isolation.mjs` | **23/23 PASS** (`12/12` S4B + `11/11` terminal) | **PASS** |
| `node --test scripts/test-s5-batch1* scripts/test-s5-batch2* scripts/test-s6a-gateway-routes.mjs scripts/test-s6c-workflow-http.mjs scripts/test-artifact-sandbox.mjs scripts/test-system-diagnostics.mjs scripts/test-health-probes.mjs scripts/test-recovery-inventory.mjs` | **56/56 PASS** | **PASS** |
| `node --test scripts/test-package-layout.mjs scripts/test-static-assets.mjs scripts/test-cors.mjs scripts/test-authorization.mjs scripts/test-security-audit.mjs` | **47/47 PASS** | **PASS** |
| `scripts/test-docker-layout.mjs` (4 Compose render tests) & `scripts/test-live-deployment-security.mjs` test 35 | Failed with `spawnSync docker ENOENT` (Docker CLI absent in container) | **BLOCKED (env)** |
| `scripts/test-live-deployment-security.mjs` test 36 (`local Compose defaults enable Work without publishing Ollama`) | Fails intentionally because upstream test expected default `docker.sock` mount, which is now removed per fail-closed policy | **PARTIAL (intentional hardening)** |
| `npm audit --omit=dev --audit-level=low` | 2 transitive advisories: `es-toolkit@1.50.0` (high, `GHSA-mc5p-3gj7-h877` via `recharts@3.11.3` — `compat` `template`), `hono@4.13.18` (low, `GHSA-fchq-xxfc-3c5m` via `@modelcontextprotocol/sdk@1.32.3` — AWS Lambda adapter host header) | **PARTIAL (audit findings)** |

---

## 4. Security Assessment

- **Docker socket exposure:** **PASS** — Zero default/dev/GPU/external-Ollama Compose files mount `/var/run/docker.sock` or set `group_add`. `resolveDockerEndpoint()` never silently falls back to `/var/run/docker.sock`. `isDefaultHostDockerSocket()` normalizes traversal paths (`..`).
- **Socket-proxy overlay (`docker-compose.socket-proxy.yml`):** **PASS** — `libre-webui` remains socket-free; `docker-socket-proxy` lives on an `internal: true` network with `init: true`, `no-new-privileges:true`, and `EVENTS=0`. Note: socket-proxy narrows the Engine API surface only and is **not** VM-equivalent isolation.
- **Work container hardening:** **PASS** — `buildWorkContainerRunArgs()` enforces `--user 1000:1000`, `--read-only`, `--tmpfs /tmp:rw,nosuid,nodev,size=512m`, `--cap-drop ALL`, `--security-opt no-new-privileges`, memory/swap/PID/CPU limits, and `--network none` when disabled.
- **Artifact sandboxes & Monaco:** **PASS** — `allow-popups` removed, `object-src 'none'`, `manifest-src 'none'`, `referrerPolicy='no-referrer'`, nested iframe sandbox, SVG sanitizer, `enableSchemaRequest: false`, `allowComments: false`, and Applied-only draft flow (`appliedContent`).
- **Fusion & tool/agent defaults:** **PASS** — Fusion disabled by default (`FUSION_ENABLED=true` required with 2-step opt-in token); Work execution disabled by default (`WORK_EXECUTION_ENABLED=true` + explicit `WORK_ISOLATION_MODE` required); tool access disabled for non-admin accounts by default.
- **Dependency advisories:** **PARTIAL** — 2 transitive advisories listed in Section 3 (`es-toolkit` via `recharts`, `hono` via `@modelcontextprotocol/sdk`). Neither the AWS Lambda adapter nor `es-toolkit/compat` `template` is called by app code; upgrade when upstream releases compatible minor versions.
- **Secrets & NVIDIA:** **PASS** — No hardcoded API keys or frontend secrets; `plugins/nvidia.json` absent/isolated; `pluginDefinitionTrust.ts` unchanged.

---

## 5. Live Workstation Verification Checklist (NOT TESTED in Container)

Run each check on your target workstation/staging host and record PASS/FAIL:

1. **Ollama connectivity & model discovery:** `curl -s http://localhost:11434/api/tags` → confirm models appear in Model Selector. **Status: NOT TESTED**
2. **Configured provider credentials:** Add keys in Settings/env (e.g. Gemini, OpenRouter, or local llama.cpp) → verify test chat succeeds and keys are masked/never returned in API responses. **Status: NOT TESTED**
3. **Streaming & cancellation:** Send a long prompt → verify tokens stream via SSE and clicking Stop cancels cleanly without orphaned server streams. **Status: NOT TESTED**
4. **Agent execution & approvals:** Launch a Custom Agent from Chat and `/agents` → verify SSE steps, pause on approval-gated tool, approve/deny/cancel, and verify run history persists across refresh. **Status: NOT TESTED**
5. **MCP server connections:** Connect a real Streamable HTTP MCP server → run Health probe, list/read resources (verify escaped preview), and execute a read-only tool. **Status: NOT TESTED**
6. **Workflow execution:** Create & run a branching DAG workflow in `/workflows` combining Agent + Tool + Condition steps → verify `matchedBranch`, approval pause/resume, and cancellation. **Status: NOT TESTED**
7. **Artifact preview & Monaco editing:** Generate an HTML/React/SVG/JSON artifact → open Code view, confirm lazy Monaco loads (check network tab), edit draft, click Apply/Revert/Reset, and confirm preview updates only on Apply. **Status: NOT TESTED**
8. **Docker Work runtime (isolated boundary):** Run `docker compose -f docker-compose.socket-proxy.yml config` and `up -d` with `WORK_EXECUTION_ENABLED=true WORK_ISOLATION_MODE=socket-proxy` (or rootless/gVisor/Kata) → confirm `/api/health` is 200 and Work tasks run without mounting `/var/run/docker.sock` into `libre-webui`. **Status: NOT TESTED**
9. **Whisper.cpp & Tesseract availability:** Verify `which whisper-cpp tesseract` (optional; only needed for local ASR/OCR) and test uploading a scanned PDF / short WAV in `Settings → Documents`. **Status: NOT TESTED**
10. **Promptfoo availability:** Verify `npx promptfoo --version` (optional; pinned config under `evaluations/promptfoo/`) and run a simulated harness evaluation from `/evaluations` → `Harness`. **Status: NOT TESTED**

---

## 6. Deployment Prerequisites & Environment Configuration

### Prerequisites
- Node.js `>= 22.22.0` (bare-metal/PM2/systemd) **or** Docker Engine + Docker Compose v2.
- Persistent volume/directory for `DATA_DIR` (SQLite database, encrypted credentials, uploaded documents, backups).
- Local Ollama (`http://localhost:11434` or `http://ollama:11434`) for `₹0` inference, or user-supplied provider API keys.
- Optional: Caddy/Nginx/Traefik for HTTPS termination in staging.

### Core Environment Variables (no secrets committed)
| Variable | Default | Purpose |
| --- | --- | --- |
| `NODE_ENV` | `development` | Set to `production` to serve built `frontend/dist` and tighten defaults. |
| `SERVE_FRONTEND` | `false` | Set `true` to serve `frontend/dist` when not using `NODE_ENV=production`. |
| `PORT` / `WEBUI_HOST` | `8080` (prod) / `127.0.0.1` | Listen port and bind host (`0.0.0.0` inside Docker/reverse proxy). |
| `DATA_DIR` | `./data` | Persistent SQLite DB, encrypted store, uploads, and temp files. |
| `JWT_SECRET` | *(required in prod)* | Generate with `openssl rand -hex 64`. |
| `ENCRYPTION_KEY` | *(auto-generated in `DATA_DIR`)* | Optional 64-char hex AES-256-GCM key (back up with DB!). |
| `CORS_ORIGIN` | *(same-origin in prod)* | Comma-separated allowed origins when serving cross-origin. |
| `ENABLE_SIGNUP` | `false` | Keep `false` for private self-hosted deployments; first user becomes admin. |
| `OLLAMA_BASE_URL` | `http://localhost:11434` | Local Ollama endpoint (`http://ollama:11434` in Compose). |
| `FUSION_ENABLED` | *(unset / false)* | Explicit opt-in required (`true`) to enable Multi-Model Fusion routes. |
| `WORK_EXECUTION_ENABLED` | *(unset / false)* | Explicit opt-in required (`true`) with `WORK_ISOLATION_MODE` to enable Work. |
| `WORK_ISOLATION_MODE` | `disabled` | `socket-proxy`, `rootless-docker`, `gvisor`, or `microvm-kata`. |

### Health Checks, Storage, Backup & Recovery
- **Health endpoint:** `GET /api/health` (returns `200`, `Cache-Control: no-store`, checks platform storage readiness).
- **Backup & inventory commands:**
  - `npm run recovery:check` (`node backend/dist/cli/recoveryInventory.js`)
  - `npm run recovery:backup` (`node backend/dist/cli/recoveryBackup.js`)
- **Persistent storage:** Mount `libre_webui_data:/app/backend/data` and `libre_webui_temp:/app/backend/temp`; always back up `ENCRYPTION_KEY` alongside `DATA_DIR` (losing it renders encrypted credentials/agents/skills unreadable).
- **Resource limits:** Default Docker Work containers enforce memory/swap/CPU/PID caps; add host/Compose `deploy.resources.limits` for `libre-webui` and `ollama` sized to your machine.
- **Rollback procedure:** Stop the stack (`docker compose down` or stop Node service), restore the previous image/tag + matching `DATA_DIR` backup snapshot, confirm `npm run recovery:check`, and restart while checking `GET /api/health`.

---

## 7. Local & Staging Deployment Instructions

### Zero-Cost Local Run (Single Port, No Docker Required)
```bash
npm install
npm run build
export NODE_ENV=production
export SERVE_FRONTEND=true
export PORT=8080
export WEBUI_HOST=127.0.0.1
export JWT_SECRET="$(openssl rand -hex 64)"
export DATA_DIR="./data"
export OLLAMA_BASE_URL="http://localhost:11434"
npm start
# Open http://127.0.0.1:8080 and complete initial admin setup.
```

### Zero-Cost Local Docker Compose (Socket-Free Default, Work Disabled)
```bash
cp backend/.env.example .env   # edit JWT_SECRET, CORS_ORIGIN, ENABLE_SIGNUP=false
docker compose config          # validate rendered YAML
docker compose up -d
curl -fsS http://127.0.0.1:8080/api/health
```

### Staging Deployment (Socket-Proxy + Reverse-Proxy HTTPS)
1. Provision a reverse proxy (Caddy/Nginx/Traefik) terminating TLS on `:443` and forwarding to `http://127.0.0.1:8080` with WebSocket upgrade headers (`Upgrade`, `Connection`) for `/ws`.
2. Set `CORS_ORIGIN=https://your-staging-domain.example`, `ENABLE_SIGNUP=false`, strong `JWT_SECRET`, and persistent `ENCRYPTION_KEY` in `.env` (never commit `.env`).
3. Keep Work disabled (`docker-compose.yml`), **or** if Work is explicitly required, run `docker compose -f docker-compose.socket-proxy.yml up -d` with `WORK_EXECUTION_ENABLED=true` and `WORK_ISOLATION_MODE=socket-proxy`.
4. Schedule daily encrypted backups of `libre_webui_data` (`npm run recovery:backup`) and test one restore before inviting users.
5. Complete all 10 checks in Section 5 before declaring production readiness.

---

## 8. Known Limitations

1. **Docker CLI absent in this container:** Compose rendering tests (`test-docker-layout.mjs` 4 tests, `test-live-deployment-security.mjs` test 35) could not run `docker compose config` here.
2. **Upstream Compose test expectation:** `test-live-deployment-security.mjs` test 36 expects `docker-compose.yml` to enable Work with a default socket mount; kept failing intentionally rather than re-introducing `/var/run/docker.sock`.
3. **24 non-English locale files:** The 3 newly added keys (`sidebar.navigation.agents`, `sidebar.navigation.workflows`, `evaluations.tabs.harness`) use English fallback strings until human-translated.
4. **2 transitive npm advisories:** `es-toolkit@1.50.0` (high, via `recharts`) and `hono@4.13.18` (low, via `@modelcontextprotocol/sdk`).
5. **Monaco bundle size warning:** Lazy `editor.api` chunk is `2.82 MB` raw (`725 KB` gzipped), loaded **only** when opening Code view in `ArtifactSlideOutPanel` and excluded from `index.html`.
6. **Optional external tools not installed:** `whisper.cpp` + model, `tesseract`, and `promptfoo` CLI are optional extras.
7. **Live services untested:** No live Ollama, paid cloud providers, external MCP servers, or Docker daemon were executed in this container.
