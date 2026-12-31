# ORCA Final Windows Verification Report

**Date:** 2026-12-31  
**Workspace:** `C:\sasivan\Miochat`  
**Verified Commit:** `a0977ef0487d9672a63d293015392aed68423e1e` (`origin/main`)  
**Host OS:** `Microsoft Windows NT 10.0.26300.0` (Windows 11)  
**Node.js / npm:** `v26.15.0` / `11.21.3`  
**Live Production URL:** **http://localhost:9990** (`backend/dist/main.js`, `SERVE_FRONTEND=true`, `FUSION_ENABLED=true`)  
**Role:** ORCA — Independent Verification Only (zero application code modified)

---

## 1. Install, Type-Check, Audit, Lint & Production Build

| Check | Command | Status | Exact Result |
| --- | --- | --- | --- |
| Locked install (Windows) | `npm ci --ignore-scripts --no-audit --no-fund` | **PASS** | `added 964 packages in 6m` (avoids implicit `node-gyp rebuild` for `better-sqlite3@13.2.0`) |
| Native SQLite | `better-sqlite3` `:memory:` query | **PASS** | `SQLite 3.54.1` via bundled prebuilt N-API binary |
| Backend TypeScript | `npm run type-check --workspace=backend` | **PASS** | `exit 0` |
| Frontend TypeScript | `npm run type-check --workspace=frontend` | **PASS** | `exit 0` (`monaco-editor@0.58.0` resolved) |
| Production Build | `npm run build` | **PASS** | Artifact runtime + Vite `15.78s` + backend `tsc` (`exit 0`) |
| Prod Vulnerability Audit | `npm audit --omit=dev --audit-level=low` | **PASS** | `found 0 vulnerabilities` (`exit 0`) |
| Full Vulnerability Audit | `npm audit --audit-level=low` | **PASS** | `found 0 vulnerabilities` (`exit 0`) |
| Backend ESLint | `npm run lint:backend` | **PASS** | `exit 0` |
| Frontend ESLint | `npm run lint:frontend` | **PASS** | `exit 0` |

---

## 2. Automated Regression Suites on Windows

| Suite | Status | Result |
| --- | --- | --- |
| `npm run test:unit --workspace=frontend` | **PASS** | `359/359` passed (`exit 0`) |
| `test-persistence-boundary.mjs`, `test-capability-contracts.mjs`, `test-global-capability-contracts.mjs`, `test-plugin-endpoint-routing.mjs` | **PASS** | `61/61` passed (`exit 0`) |
| `test-chat-rest-responses.mjs` | **PASS** | `31/31` passed |
| `test-provider-fetch.mjs` | **PASS** | `10/10` passed |
| `test-webpage-fetch-security.mjs` | **PASS** | `5/5` passed |
| `test-rag-retrieval.mjs --test-name-pattern="100,001"` | **PASS** | `1/1` passed (`exit 0`) |
| `test-work-egress.mjs` | **PASS** | `12/12` passed (`exit 0`) — including tests `#6`, `#7`, `#10` previously blocked in gVisor |
| `test-artifact-sandbox.mjs` | **PASS** | `6/6` passed (`exit 0`) |
| `test-universal-providers-and-fusion.mjs` | **PASS (teardown EBUSY)** | `2/2` logic tests passed; Windows `EBUSY` unlink on temp `data.sqlite-shm` (`ORCA-WIN-001`) |
| `test-batch-a-security-and-win32.mjs` | **PASS (teardown EBUSY)** | `4/4` logic tests passed; Windows `EBUSY` unlink on temp `data.sqlite` (`ORCA-WIN-001`) |
| `test-s6c-workflow-http.mjs` | **PASS (teardown EBUSY)** | `3/3` logic tests passed; Windows `EBUSY` unlink on temp `data.sqlite` (`ORCA-WIN-001`) |

---

## 3. Live Production Endpoint Verification (`http://127.0.0.1:9990`)

| Endpoint | HTTP | Verified Output |
| --- | --- | --- |
| `/health`, `/health/live`, `/health/ready` | `200` | `status: "alive"` / `"ready"` |
| `/api/auth/system-info` | `200` | `requiresAuth: true, hasUsers: true, version: "0.47.0"` |
| `/`, `/chat`, `/agents`, `/workflows`, `/evaluations`, `/work`, `/system` | `200` | Single-port production SPA serving confirmed |
| `/api/does-not-exist` | `404` | Proper API 404 |
| `/api/artifacts/sandbox` | `200` | `hasNoPopups: true`, `nosniff: nosniff`, strict CSP |
| `/api/plugins` (auth) | `200` | `count: 40`, `active: ['gemini']`, all `16` new presets present, `github` deprecated |
| `/api/fusion/availability` (auth) | `200` | `enabled: true`, **`modelCount: 26`** (Gemini models wired live!) |
| `/api/documents/processing/capabilities` (auth) | `200` | **`ffmpeg: true, ffprobe: true, imagemagick: true`** (Windows detection fixed!) |
| `/api/tools/registry` (auth) | `200` | `count: 14` |
| `/api/decisions/capabilities` (auth) | `200` | `count: 1230` |
| `/api/evaluations/harness/cli` (auth) | `200` | `available: false, pinnedVersion: "0.128.0"` |
| `/api/system` (auth) | `200` | Docker `available: false, socketMounted: false` |
| `/api/work/agents/access` (auth) | `200` | `mode: "disabled", lockedByEnv: false` |
| `/api/auth/logout` | `200` | Session terminated cleanly |

---

## 4. Known Environment Blockers & Open Items
- **`ORCA-WIN-001` [LOW]:** Three test scripts hit Windows `EBUSY` when deleting temp SQLite files after all assertions pass.
- **Optional binaries absent:** `ollama` (disabled), `tesseract`, `gswin64c`, `whisper.cpp`, `promptfoo`, `redis-server`. Docker Desktop daemon is stopped (`socketMounted: false`).
- **Live paid provider calls:** Not executed (₹0 spend policy).
- **Playwright screenshots:** Not captured in this pass.
