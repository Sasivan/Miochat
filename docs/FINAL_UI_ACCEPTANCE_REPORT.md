# Final UI Audit & Acceptance Report

**Project:** Libre WebUI `v0.47.0` AI Workspace  
**Pinned Commit:** `686b7ee98f1830c1c61d3c714f832732411e38b5`  
**Date:** 2026-12-30  
**Scope:** Complete UI audit, targeted polish fixes, and handoff for **manual user browser acceptance**. Deployment remains **PAUSED** (no cloud infrastructure, DNS, or public exposure).

---

## 1. Inspected Surfaces (Live Headless Chromium + Source Audit)

Inspected against the freshly built production app (`NODE_ENV=production SERVE_FRONTEND=true`) with zero API mocks:

| Surface | Desktop `1280×800` | Tablet `768×1024` | Mobile `375×812` | Unlabeled Visible Buttons | Broken Images | Uncaught `pageerror`s |
| --- | --- | --- | --- | --- | --- | --- |
| `/login` | Clean (`hasH1: true`) | — | — | `0` | `0` | `0` |
| `/` (Home) | `0px` overflow (`432` chars) | `0px` overflow | `0px` overflow | `0` | `0` | `0` |
| `/chat` | `0px` overflow (`829` chars) | `0px` overflow | `0px` overflow | `0` | `0` | `0` |
| `/agents` | `0px` overflow (`707` chars) | `0px` overflow | `0px` overflow | `0` | `0` | `0` |
| `/workflows` | `0px` overflow (`619` chars) | `0px` overflow | `0px` overflow | `0` | `0` | `0` |
| `/evaluations` | `0px` overflow (`445` chars) | `0px` overflow | `0px` overflow | `0` | `0` | `0` |
| `/notes` | `0px` overflow (`278` chars) | `0px` overflow | `0px` overflow | `0` | `0` | `0` |
| `/calendar` | `0px` overflow (`431` chars) | — | — | `0` | `0` | `0` |
| `/automations` | `0px` overflow (`709` chars) | — | — | `0` | `0` | `0` |
| `/personas` | `0px` overflow (`517` chars) | — | — | `0` | `0` | `0` |
| `/gallery` | `0px` overflow (`446` chars) | — | — | `0` | `0` | `0` |
| `/work` | `0px` overflow (`752` chars) | — | — | `0` | `0` | `0` |
| `/system` | `0px` overflow (`2671` chars) | `0px` overflow | `0px` overflow | `0` | `0` | `0` |
| `/artifacts` | `0px` overflow (`1290` chars) | — | — | `0` | `0` | `0` |

**All 9 audited Settings tabs** (`Documents`, `Skills`, `Tools`, `Plugins`, `Models`, `API keys`, `Search`, `User Management`, `About`) opened cleanly with **`0px` horizontal overflow** and real content (`313`–`2212` chars).

*(Also previously verified live in Chromium against production build: admin login/signup closure, custom agent persistence, tool registry `14` tools & audit trail, workflow approval pause → `Inspect` → `Approve` → `completed` with escaped `<script>` output and `0` alerts, `Evaluations → Harness` fixtures, `Settings → Documents` offline embedding status, and `localStorage` / SQLite restart persistence.)*

---

## 2. Classified Defect Inventory & Resolution

| ID | Severity | Area | Defect Found | Status | Resolution |
| --- | --- | --- | --- | --- | --- |
| — | **P0** | Security / Data Loss | None found in audit. Runtime npm audit is `0` vulnerabilities, default Compose files are socket-free, artifact sandbox CSP/SSRF/upload/CORS/cookie checks all passed. | **None Open** | Verified via prior & current checks. |
| — | **P1** | Core Workflows | None found in available local runtime. (Ollama/external LLM streaming, embeddings, and external MCP remain unverified due to missing local binaries/services — listed honestly in Section 4.) | **None Open** | — |
| **UI-001** | **P2** | `WhatsNewModal.tsx` | First-run `"What's new"` dialog did not close when pressing `Escape` (intercepting pointer events until clicked), and its close icon button had `title` without `aria-label` or explicit `type='button'`. | **FIXED** | Added `Escape` keydown listener, `type='button'`, and `aria-label={t('common.close')}` in `frontend/src/components/WhatsNewModal.tsx`. Verified live in Chromium (`visibleBefore: true`, `closeAriaLabel: "Close"`, `visibleAfterEsc: false`). |
| **UI-002** | **P2** | `backend/src/routes/ollama.ts` | `GET /api/ollama/models`, `/api/ollama/running`, and `/api/ollama/version` returned HTTP **`500`** (Internal Server Error) when Ollama was simply offline (`ECONNREFUSED`), producing 16 spurious `500` errors during a normal walkthrough. | **FIXED** | Added `ollamaErrorStatus(error)` helper in `backend/src/routes/ollama.ts` returning HTTP **`503`** for unreachable upstream Ollama errors while preserving `500` for unexpected errors. Verified live: `/health`, `/models`, `/running`, `/version` all return `503`; `server500s: []`. |
| **UI-003** | **P3** | `backend/src/services/embeddingService.ts` | `getAvailableModels()` logged a full error stack trace object when Ollama was offline. | **FIXED** | Replaced raw error object logging with a concise single-line `logger.warn` message (`error.message`). |
| **UI-004** | **P3** | Non-English Locales (24 files) | `sidebar.navigation.agents`, `sidebar.navigation.workflows`, and `evaluations.tabs.harness` remain English fallback strings pending human translation. | **Open (Deferred)** | Documented honestly; avoids low-quality bulk machine translation. |
| **UI-005** | **P3** | Rate Limiting on Rapid Hard Reloads | Rapid scripted `page.goto` loops across routes hit `/api/preferences` (`30 req/min/IP`) and `/api/chat` (`60 req/min/IP`) `429` limits. Normal SPA navigation triggers `0` `429`s. | **Open (By Design)** | Rate limits intentionally retained for security. |
| **UI-006** | **P3** | Lazy Monaco Chunk Size | Lazy `editor.api` chunk is `2.82 MB` raw (`725 KB` gzipped), loaded **only** when opening Code view in Artifacts (excluded from initial `index.html`). | **Open (Acceptable)** | Preserves full Monaco editing with zero initial-load impact. |

---

## 3. Automated Verification Results (Focused, Current Turn)

| Check / Command | Result | Status |
| --- | --- | --- |
| `npm run type-check --workspace=backend` | `exit 0` (`0` errors) | **PASS** |
| `npm run lint:strict --workspace=backend` | `exit 0` (`0` errors, `0` warnings) | **PASS** |
| `npm run type-check --workspace=frontend` | `exit 0` (`0` errors total, incl. Monaco) | **PASS** |
| `eslint src/components/WhatsNewModal.tsx --max-warnings 0` | `exit 0` (`0` errors, `0` warnings) | **PASS** |
| `npm run test:unit --workspace=frontend` | **`352/352 PASS`** (`0` failed) | **PASS** |
| `npm run build` (`frontend` + `backend`) | `exit 0` (`frontend` built in `10.96s`, `backend` `tsc` clean) | **PASS** |
| Live Chromium post-fix check (`18086`) | `ollamaStatuses: 503` × 4, `server500s: []`, `pageErrors: []`, `WhatsNewModal` `Escape` closed + `aria-label="Close"` | **PASS** |
| Managed local server accessibility check | `127.0.0.1:3000/api/health` → `200`, `127.0.0.1:5173/` → `200`, `127.0.0.1:8080/api/health` → `200` | **PASS** |

---

## 4. Known Limitations & Items Not Verified in This Container

1. **Ollama / live LLM inference absent:** Live chat streaming, cancellation, LLM-backed custom agent runs, and embedding generation (`nomic-embed-text`) require Ollama (`ollama serve`) or a user-supplied provider API key on your workstation.
2. **Optional native binaries absent:** `tesseract` (OCR), `whisper.cpp` + model (audio transcription), `promptfoo` CLI, and `docker` CLI are not installed in this container (`ghostscript`, `imagemagick`, `ffmpeg`, and `ffprobe` *are* present).
3. **External MCP servers:** Not provisioned in this container; test with your own local/remote MCP server during `MT-08`.
4. **2 dev-only npm advisories remain:** `minimatch` (`GHSA-p9q2-3w37-w9wr`, moderate) and `tar` (`GHSA-q375-c72j-q2hj`, low, Windows drive root). Zero runtime (`--omit=dev`) advisories remain.
5. **Deployment paused:** No staging/production host, DNS, TLS certificate, or public endpoint has been provisioned.
6. **NVIDIA plugin isolation:** `plugins/nvidia.json` remains absent and untouched pending separate trust-anchor approval.

---

## 5. Manual Testing Handoff

- **Manual test guide:** `docs/FINAL_UI_ACCEPTANCE_GUIDE.md`
- **No additional features or stages started.** Stopping here for your manual browser acceptance feedback.
