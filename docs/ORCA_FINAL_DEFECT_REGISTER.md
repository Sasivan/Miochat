# ORCA Final Defect Register — Stage 1 + Stage 2

**Date:** 2026-12-31  
**Commit Tested:** `4653ff8882684d4ca506a73105953724a3ccb11c` (`origin/main`)  
**Workspace:** `C:\sasivan\Miochat`  
**Role:** ORCA — Independent verification only (zero application code modified)

---

## 1. Open Defects Found During Stage 1 + Stage 2 Windows Verification

| ID | Severity | Area | Exact File & Line | Evidence & Root Cause | Recommended Fix for Gemini |
| --- | --- | --- | --- | --- | --- |
| **`ORCA-S1-001`** | **HIGH (P1)** | Home & `/models` Model Catalog | `frontend/src/pages/HomePage.tsx`, `frontend/src/pages/ModelsPage.tsx` (and model store load) | Visually confirmed in `S1-01` & `S1-03`: **`Active providers: 2 / 41`**, **`Connected Providers: 2`**, yet **`Available models: 0`** / **`Model Catalog: 0`** and all 4 recent models show **`Unavailable`** — while `/api/fusion/availability` sees **`59`** active `gemini` + `nvidia` models. Likely exacerbated by `ORCA-S1-002` or Ollama-disabled gating in `chatStore.models`. | Ensure Home & `/models` populate provider models from active plugins even when Ollama is disabled, and fix `ORCA-S1-002`. |
| **`ORCA-S1-002`** | **MEDIUM (P2)** | Plugin Status API Path | `frontend/src/utils/api/pluginApi.ts:343` vs `backend/src/routes/plugins.ts:322` | Live browser network trace caught **`404 GET /api/plugins/status`** twice. Frontend requests `/plugins/status`, while backend mounts `/status/all`. | Change `pluginApi.ts:343` to `api.get('/plugins/status/all')` (or add route alias). |
| **`ORCA-SEC-001`** | **HIGH (P1)** | Dependency Vulnerability | `package-lock.json` (`ws 8.0.0 - 8.23.3`) | `npm audit --omit=dev --audit-level=low` exited `1`: **1 high severity vulnerability** (`GHSA-8862-65x6-997w`, `GHSA-25qv-j4h4-x525` — DoS via decompression/frame parsing). | Upgrade `ws` to patched version (`>=8.23.4`) and re-run `npm audit`. |
| **`ORCA-S2-001`** | **LOW (P3)** | Router `substituted` Flag | `backend/src/services/gateway/decisionRouting.ts:649-654` | Live `POST /api/fusion/route` with `mode: 'cost-aware'` switched from `gemini:gemini-2.5-flash` to `nvidia:moonshotai/kimi-k3.1-pro` but returned `substituted: false` (check is limited to `mode === 'automatic'`). | Set `substituted = request.mode !== 'manual' && Boolean(request.selectedModelKey && request.selectedModelKey.trim() !== winner.key)`. |
| **`ORCA-WIN-001`** | **LOW (P3)** | Windows Test Teardown `EBUSY` | `scripts/test-stage2-intelligence-router-fusion.mjs:590`, `test-universal-providers-and-fusion.mjs:250`, `test-batch-a-security-and-win32.mjs:129`, `test-s6c-workflow-http.mjs:125` | All functional assertions pass, then `rmSync` throws Windows `EBUSY` (`errno -4082`) on temp `data.sqlite` / `-wal` / `-shm`. | Close SQLite handle before deleting temp dir (or add `maxRetries` on `win32`). |
| **`ORCA-TEST-001`** | **LOW (P3)** | Flaky Frontend Unit Test | `frontend/src/utils/sessionTransport.test.ts:808` | Failed once during full `npm run test:unit` (`actual: []`, `expected: [true]`); passed `27/27` immediately on solo re-run. | Wait deterministically on the async broadcast promise instead of short timing window. |

## 2. Prior Defects (Stage 0 / Universal Providers / Fusion)
- All prior `ORCA-DEF-001`–`ORCA-DEF-015` resolutions remain intact in `4653ff8` (Fusion wired live with `59` models, `202` cancellation, 40/41 providers, Windows `ffmpeg`/`ffprobe`/`imagemagick` detection, artifact sandbox CSP, Docker fail-closed).

## 3. Environment-Blocked Checks
- Live paid Gemini / NVIDIA inference & live paid Fusion fan-out (**BLOCKED** by ₹0 zero-spend rule).
- Ollama local models (**BLOCKED** — not installed / disabled by admin settings).
- Docker Work sandboxes (**BLOCKED** — Docker Desktop daemon stopped; `socketMounted: false`).
- Optional binaries absent: `tesseract`, `gswin64c`, `whisper.cpp`, `promptfoo`.
- PostgreSQL multi-replica mode (**BLOCKED** — `TEST_POSTGRES_URL` unset).
