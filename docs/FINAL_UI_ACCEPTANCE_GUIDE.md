# Final UI Manual Acceptance Guide

**Project:** Libre WebUI `v0.47.0` AI Workspace  
**Status:** Ready for manual browser testing (deployment is paused; no infrastructure provisioned or published).  
**Related Report:** See [`docs/AI_STUDIO_PREVIEW_ROOT_CAUSE_REPORT.md`](./AI_STUDIO_PREVIEW_ROOT_CAUSE_REPORT.md) for the full embedded preview diagnosis.

---

## 1. Where to Test: Embedded Preview vs. Standalone Application

Use the right environment for each test so Google's outer iframe auth layer and strict browser cookie policies do not produce false failures.

| Mode | URL | What Works | Known Limitations |
| --- | --- | --- | --- |
| **Standalone Cloud Run Dev URL** *(recommended for quick hosted check)* | `https://ais-dev-nzrziibfpoa7pjsce2tgsu-1040841962799.asia-southeast1.run.app` | Full Google auth handoff at top level; Libre WebUI setup, login, `SameSite=Strict` (`__Host-libre_session`) cookies, navigation, agents, workflows, tools, chat, and artifacts. | Must be signed into the owner Google account (`akanshaagnihotri09875@gmail.com`). No Ollama inside the container unless a remote provider key is configured. HMR WebSockets are disabled (`npm run build:frontend` required after frontend edits). |
| **Windows 11 Local Production** *(recommended for full acceptance incl. Ollama & persistence)* | `http://127.0.0.1:8080` | Everything including local Ollama, document/media tools, restart persistence, and same-origin artifact sandboxing without Google's proxy layer. | Requires local Node.js `>= 22.22.0` (and optional Ollama/native tools). |
| **Local Development (`npm run dev`)** | `http://127.0.0.1:5173` (API on `127.0.0.1:3001`) | Fast local UI/API development with Vite HMR and `/api` + `/ws` proxy. | Separate ports (`:5173` → `:3001`); not identical to single-port production serving. |
| **Embedded Google AI Studio Preview Panel** *(smoke check only)* | Outer UI at `https://aistudio.google.com` | Unauthenticated shell / setup / login page renders when third-party cookies are enabled for `aistudio.google.com` and `*.run.app`. | Platform `/__cookie_check.html` → `applet-auth-bridge` fails if third-party cookies are blocked. **Authenticated sessions** are restricted by `SameSite=Strict` cookies in cross-site iframes. **Artifact previews** are blocked in third-party parent frames by strict `frame-ancestors`. |

> **Shared App URL note:** `https://ais-pre-nzrziibfpoa7pjsce2tgsu-1040841962799.asia-southeast1.run.app` currently returns `HTTP/2 404` because no snapshot is published and deployment remains paused.

### Known Security Limitations (Intentional — Do Not Weaken)
1. **Google AI Studio `/__cookie_check.html` Redirect:** Owned by Google's platform `nginx`/Lua auth layer, not Libre WebUI. If the embedded Preview panel stays blank, allow third-party cookies for `aistudio.google.com` and `*.run.app` or open the Standalone Cloud Run Dev URL directly in a new tab.
2. **`SameSite=Strict` Session Cookies:** Libre WebUI sets `HttpOnly`, `SameSite=Strict` (`__Host-libre_session` over HTTPS, `libre_session` over HTTP). Browsers withhold `SameSite=Strict` cookies inside cross-site iframes, so **always run authenticated acceptance testing in a standalone top-level browser tab**.
3. **Artifact Sandbox Iframe Isolation (`/api/artifacts/sandbox`):** Artifacts render on an opaque origin (`origin: "null"`) with `default-src 'none'`, `object-src 'none'`, `manifest-src 'none'`, `form-action 'none'`, `base-uri 'none'`, `Referrer-Policy: no-referrer`, `X-Content-Type-Options: nosniff`, no `allow-popups`, and `frame-ancestors 'self' http://localhost:* http://127.0.0.1:* file:`. Embedded artifact previews must be tested in a standalone top-level tab (`http://127.0.0.1:8080`, `http://127.0.0.1:5173`, or the standalone Cloud Run Dev URL), not nested inside `https://aistudio.google.com`.
4. **Auth Rate Limiting:** Rapid repeated login/signup probes return `HTTP 429` for ~15 minutes (currently surfaced as `"Login failed. Please check your credentials."` in the login form). Wait for the window to expire if triggered during testing.
5. **Local Container Proxy `Host` Behavior:** On the container's local `127.0.0.1:8080`, `nginx` drops `:8080` from `Host`, triggering strict `403 CROSS_ORIGIN_REQUEST` on `POST /api/auth/login`. Test authenticated local container flows via `http://127.0.0.1:3000`, or use Windows 11 local production (`http://127.0.0.1:8080`) / the standalone Cloud Run HTTPS URL.

---

## 2. Prerequisites & Startup Instructions

### Prerequisites

- **Node.js** `>= 22.22.0` (`node -v`) and **npm** (`npm -v`).
- **Optional — Ollama (for ₹0 local chat, agents, and embeddings):** install Ollama for Windows, start it, and pull a small chat + embedding model:
  ```powershell
  ollama serve
  ollama pull llama3.2:3b
  ollama pull nomic-embed-text
  ```
- **Optional native tools (only if testing OCR / ASR / CLI evals):** `tesseract`, `whisper.cpp` (with model), `promptfoo`, and `ffmpeg` / `gs` (Ghostscript).

### Option A: Standalone Cloud Run Dev URL Workaround (No Local Setup)
1. Open Chrome, Edge, or Firefox signed into **`akanshaagnihotri09875@gmail.com`**.
2. Navigate directly (top-level tab, **not** inside the Preview iframe) to:  
   `https://ais-dev-nzrziibfpoa7pjsce2tgsu-1040841962799.asia-southeast1.run.app`
3. Complete Google's one-time cookie check and sign-in redirect if prompted.
4. Confirm `/api/health` returns `{"success":true,"status":"alive",...}` at:  
   `https://ais-dev-nzrziibfpoa7pjsce2tgsu-1040841962799.asia-southeast1.run.app/api/health`

### Option B: Local Development Mode (Windows 11 PowerShell)
Use this for fast local UI/API iteration with HMR (runs backend on `127.0.0.1:3001` and Vite frontend on `127.0.0.1:5173`, proxying `/api` and `/ws` automatically):

```powershell
# 1. Install dependencies (first time only)
npm install

# 2. Start backend + frontend dev servers
npm run dev
```

- **Local Dev URL:** `http://127.0.0.1:5173`
- **Backend API Health:** `http://127.0.0.1:5173/api/health` (proxied to `http://127.0.0.1:3001/api/health`)
- **Stop:** Press **`Ctrl + C`** in the PowerShell window.

### Option C: Local Production Build (Windows 11 PowerShell)
Open PowerShell in the project folder and run:

```powershell
# 1. Install dependencies (first time only) & build production bundles
npm install
npm run build

# 2. Generate strong local secrets (save these if you want data to stay readable across restarts!)
$env:JWT_SECRET = $(node -e "console.log(require('crypto').randomBytes(64).toString('hex'))")
$env:ENCRYPTION_KEY = $(node -e "console.log(require('crypto').randomBytes(32).toString('hex'))")

# 3. Configure single-port local production serving
$env:NODE_ENV = "production"
$env:SERVE_FRONTEND = "true"
$env:WEBUI_HOST = "127.0.0.1"
$env:PORT = "8080"
$env:DATA_DIR = "$PWD\data"
$env:CORS_ORIGIN = "http://127.0.0.1:8080"
$env:OLLAMA_BASE_URL = "http://127.0.0.1:11434"
$env:ENABLE_SIGNUP = "false"

# 4. Start the app (runs backend/dist/main.js and serves frontend/dist)
npm start
```

> **Tip for keeping your data readable on restart:** Save `JWT_SECRET` and `ENCRYPTION_KEY` in a private local file outside git, or reuse the exact same values each time you start PowerShell. If port `8080` is occupied, change `$env:PORT` and `$env:CORS_ORIGIN` together so they match exactly.

**Local Production URL:** `http://127.0.0.1:8080`  
**Health Check:** `http://127.0.0.1:8080/api/health` (should return `{"success":true,"status":"alive",...}`).

### Stop the Local Application (Windows 11 PowerShell)
1. Click the PowerShell window running `npm start` (or `npm run dev`) and press **`Ctrl + C`** (confirm `Y` if prompted).
2. If a background Node process is still holding port `8080`:
   ```powershell
   Get-NetTCPConnection -LocalPort 8080 -ErrorAction SilentlyContinue |
     ForEach-Object { Stop-Process -Id $_.OwningProcess -Force }
   ```
3. Restarting with the exact same `DATA_DIR`, `JWT_SECRET`, and `ENCRYPTION_KEY` preserves all accounts, chats, uploaded documents, agents, workflows, and settings.

---

## 3. Safe Setup, Login & First-Use Instructions

1. Open your **standalone top-level** app URL (`http://127.0.0.1:8080`, `http://127.0.0.1:5173`, or `https://ais-dev-nzrziibfpoa7pjsce2tgsu-1040841962799.asia-southeast1.run.app`).
2. Complete the **Let's Get Started → Create Admin Account** wizard (12+ characters with uppercase, lowercase, and at least one number). The first account is promoted to **admin**; once created, public signup closes automatically when `ENABLE_SIGNUP=false`.
3. Wait between retries if testing wrong passwords so you do not trigger the `HTTP 429` auth rate limiter (~15-minute window).
4. After signing in, the **What's New** dialog opens:
   - Test pressing **`Escape`** (it should close immediately) and note you can reopen it anytime from **Settings → About**.
5. Confirm you land on `/` with the left sidebar visible (`Chat`, `Work`, `Search`, `Channels`, `Notes`, `Calendar`, `Automations`, `Agents`, `Workflows`, `Personas`, `Imagine`, `Notifications`, `Settings`).

---

## 4. Ordered Manual Test Cases

> **Recommended safe sequence (standalone top-level tab):**  
> **Setup & Login** (`MT-01`) → **Navigation** (`MT-02`) → **Agents** (`MT-07`) → **Workflows** (`MT-09`) → **Tools & Audit** (`MT-08`) → **Chat** (`MT-03`) → **Artifacts** (`MT-06`) → **Documents** (`MT-04`) → **Fusion** (`MT-05`) → **Skills** (`MT-10`) → **Evaluations** (`MT-11`) → **Responsive** (`MT-12`) → **Restart Persistence** (`MT-13`).  
> Run **Embedded Preview Panel** separately only as an unauthenticated shell smoke check (do not expect `SameSite=Strict` login cookies or nested artifact previews inside `https://aistudio.google.com`).

### MT-01 — Auth, Admin Role & Protected Routes
- **Steps:** Sign out via account menu → visit `/agents` directly → try wrong password on `/login` → sign back in as admin.
- **Expected:** Redirected to `/login` when signed out; wrong password shows an inline error (no blank screen); valid login succeeds; **Settings → User Management** is visible to admin.
- **Capture if failing:** Screenshot + browser Network status of `/api/auth/login`.

### MT-02 — Main Navigation, What's New & Keyboard Accessibility
- **Steps:** Press **`Ctrl + K`** to open Command Palette, search `Workflows`, press `Enter`. Click through `Home`, `Chat`, `Agents`, `Workflows`, `Evaluations`, `Notes`, `Calendar`, `Automations`, `Personas`, `Gallery`, `Work`, and `System`. Press `Escape` on any open modal/dialog.
- **Expected:** Every route loads with real content (zero blank pages, zero dead links, zero horizontal scroll); `Escape` closes `What's New`, `Command Palette`, and `Settings`.
- **Capture if failing:** Failing URL + DevTools Console screenshot.

### MT-03 — Chat, Model Selector, Streaming & Cancellation *(requires Ollama or provider API key)*
- **Steps:** Open `/chat` → open Model Selector (check capability provenance/warnings & manual default routing) → send a long prompt → click **Stop** mid-stream → refresh page → switch model in a new message → rename/delete a test chat.
- **Expected:** With Ollama/key: tokens stream smoothly, Stop cancels cleanly, history persists after refresh. **Without Ollama:** clear offline state (no HTTP `500` crash spam; `/api/ollama/models` returns `503`).
- **Capture if failing:** Model name, provider, Network response for `/api/ollama/models` or `/api/chat`.

### MT-04 — Attachments, Documents & Multimodal Processing
- **Steps:** Open **Settings → Documents** → check detected local processing capabilities (`ghostscript`, `imagemagick`, `ffmpeg`, `tesseract`, `whisper.cpp`). Upload a `.txt` or `.md` file in Chat or Documents → verify chunking job status completes → try uploading an `.exe` file (should be rejected) → refresh page and confirm the `.txt` document remains listed.
- **Expected:** Valid doc uploads (`202`) and persists after refresh; `.exe` rejected (`415`); missing OCR/ASR/embedding tools honestly show *Unavailable* rather than faking success.
- **Capture if failing:** File extension/size + status code from Network tab.

### MT-05 — Opt-In Multi-Model Fusion Modal
- **Steps:** On `/chat` (both welcome composer and inside an active chat session), click the **Fusion** button → confirm disabled/fail-closed quota warning appears (since `FUSION_ENABLED` is off by default) → press `Escape` to close.
- **Expected:** Fusion does **not** send hidden paid requests; modal opens cleanly and closes with `Escape`.
- **Capture if failing:** Screenshot of modal + `/api/fusion/availability` response.

### MT-06 — Canvas, Artifacts, Lazy Monaco Editor & Sandbox Preview *(standalone tab)*
- **Steps:** Open `/artifacts` in a **standalone top-level tab** (`http://127.0.0.1:8080` or `http://127.0.0.1:5173`; note the nested artifact sandbox is intentionally blocked inside third-party cross-site frames like `https://aistudio.google.com`) → select an HTML/Markdown/SVG artifact → switch to **Code** view (confirm Monaco editor loads lazily) → make a draft edit **without** clicking Apply → verify preview has **not** changed yet → click **Apply** (preview updates) → click **Revert/Reset** → test an HTML snippet containing `<script>alert(1)</script>`.
- **Expected:** Draft/Apply/Revert flow works; preview stays isolated in its opaque-origin (`origin: "null"`) sandboxed iframe; zero alerts escape into the parent window.
- **Capture if failing:** Artifact type + DevTools Console/Network errors.

### MT-07 — Custom Agents Hub (`/agents`)
- **Steps:** Go to `/agents` → click **New Agent** → create `Test Agent` with instructions, enabled toggle, and permitted tool `get_work_status` → refresh page → search/filter → duplicate, toggle off/on, edit, and delete the duplicate. *(If Ollama/model is configured, also assign a model and launch from Chat to verify live SSE trace & cancel.)*
- **Expected:** Agent persists across refresh; duplicate/toggle/edit/delete all work cleanly. Without a configured model, running an agent fails closed with a clear message (`"Custom agent has no configured model for live execution"`).
- **Capture if failing:** Screenshot + `/api/agents` response.

### MT-08 — Unified Tool Registry, Audit Log & MCP Console (`Settings → Tools`)
- **Steps:** Open **Settings → Tools** → browse/search the `14` registered tools → inspect schema/permission tier for `get_work_status` → run a test read-only call → inspect the **Audit** view. *(If you have a real local MCP server, also test Health probe and resource preview.)*
- **Expected:** Tool schemas display clearly; read-only execution succeeds (`dockerSocketExposed: false`); audit log records the execution.
- **Capture if failing:** Tool name + Network response.

### MT-09 — Workflows Builder, Execution, Browser Approval & History (`/workflows`)
- **Steps:** Go to `/workflows` → click **New Workflow** → add Step 1: Tool `get_work_status` (`auto_safe`), Step 2: Condition (`{{steps.step_1.output}}` `exists`), Step 3: Tool `create_artifact` (`ask` permission, title `Manual Test Artifact`, content `# Safe\n<script>alert(1)</script>`) → save (also try making a cycle to verify pre-save rejection) → click **Run** → switch to **Execution History** → click **Inspect** → verify status `awaiting_approval` → click **Approve** → refresh page and confirm `completed` trace and escaped output remain (no alert popup!).
- **Expected:** Cyclic workflow blocked pre-save; approval gate pauses cleanly; Approve resumes and completes; `<script>` renders safely as text/escaped; history survives refresh.
- **Capture if failing:** Step JSON + `/api/workflows/runs` response.

### MT-10 — Skills Management (`Settings → Skills`)
- **Steps:** Open **Settings → Skills** → validate/import a sample `SKILL.md` → check the escaped/framed preview → inspect version history/rollback if edited.
- **Expected:** Valid `SKILL.md` imports cleanly; raw HTML inside preview is safely escaped/sandboxed.
- **Capture if failing:** Screenshot + error toast message.

### MT-11 — Evaluations & Harness Tab (`/evaluations`)
- **Steps:** Go to `/evaluations` → click the **Harness** tab → verify the `5` built-in fixtures load from `/api/evaluations/harness/fixtures` → check simulated vs live-provider labels.
- **Expected:** Real fixture metadata loads; `promptfoo` CLI shows honestly as unavailable if not installed locally.
- **Capture if failing:** Screenshot + Network tab response for `/api/evaluations/harness/fixtures`.

### MT-12 — Responsive Layout (Desktop, Tablet `768px`, Mobile `375px`)
- **Steps:** Open DevTools (`F12`) → Toggle Device Toolbar (`Ctrl + Shift + M`) → test `375×812` and `768×1024` across `/chat`, `/agents`, `/workflows`, `/evaluations`, `/notes`, and `/system` → verify sidebar drawer opens/closes cleanly and no horizontal scrollbar appears.
- **Expected:** Zero horizontal overflow; controls remain clickable and legible on all three viewport sizes.
- **Capture if failing:** Viewport width/height + screenshot of overflowing element.

### MT-13 — Restart Persistence Check
- **Steps:** Stop the server (`Ctrl + C`), restart with the exact same `DATA_DIR`, `JWT_SECRET`, and `ENCRYPTION_KEY`, refresh browser, and confirm your admin login, test agent, workflow run history, and uploaded `.txt` document are still present.
- **Expected:** All created records survive restart intact.

---

## 5. What to Capture When Reporting an Issue
- Exact **Test ID** (e.g., `MT-09`), **mode** (Standalone Cloud Run / Local Production / Local Dev / Embedded Preview), and **URL**.
- **Browser & viewport** (e.g., Chrome 131, `1280×800` or `375×812`).
- **Screenshot** showing the issue.
- **DevTools Console errors** (red lines) and any failing **Network request** (path + HTTP status + response snippet).
- **Backend terminal lines** around the timestamp of the error (redact any passwords or API keys!).

---

## 6. Manual Acceptance Recording Template

| ID | Feature | Mode | Status (`PASS` / `FAIL` / `BLOCKED`) | Viewport | Notes / Defect Ref |
| --- | --- | --- | --- | --- | --- |
| MT-01 | Auth, Admin & Protected Routes | Standalone | ` ` | Desktop | |
| MT-02 | Navigation, What's New & Keyboard | Standalone | ` ` | Desktop | |
| MT-03 | Chat, Model Selector & Streaming | Standalone | ` ` | Desktop | |
| MT-04 | Documents & Multimodal Processing | Standalone | ` ` | Desktop | |
| MT-05 | Opt-In Fusion Modal | Standalone | ` ` | Desktop | |
| MT-06 | Canvas, Artifacts & Monaco | Standalone | ` ` | Desktop | |
| MT-07 | Custom Agents Hub | Standalone | ` ` | Desktop | |
| MT-08 | Tool Registry, Audit & MCP | Standalone | ` ` | Desktop | |
| MT-09 | Workflows Builder & Approval | Standalone | ` ` | Desktop | |
| MT-10 | Skills Import & Safe Preview | Standalone | ` ` | Desktop | |
| MT-11 | Evaluations & Harness Tab | Standalone | ` ` | Desktop | |
| MT-12 | Tablet (`768px`) & Mobile (`375px`) | Standalone | ` ` | Mobile/Tablet | |
| MT-13 | Restart Persistence | Local Prod | ` ` | Desktop | |

---

## 7. Defect Report Template

```text
Defect ID: UI-___
Test Case: MT-__
Severity: P0 (Security/Data Loss) | P1 (Core Workflow Broken) | P2 (UI Interaction Broken) | P3 (Visual/Polish)
URL & Viewport:
Steps to Reproduce:
1.
2.
Expected Result:
Actual Result:
Console / Network Error (redact secrets):
Screenshot attached: Yes / No
```
