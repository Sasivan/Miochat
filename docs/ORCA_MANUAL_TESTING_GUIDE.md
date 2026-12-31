# ORCA Manual Testing Guide — Local Windows Production App

**Target:** `C:\sasivan\Miochat` (`a0977ef0487d9672a63d293015392aed68423e1e`)  
**Local Application URL:** **http://localhost:9990** (single-port production build serving both UI and `/api/*`)  
**Health Check:** http://localhost:9990/health · http://localhost:9990/health/ready

---

## 1. Windows Startup & Shutdown Commands

### Start (Production Single-Port on `9990`)
```powershell
Set-Location C:\sasivan\Miochat
$env:NODE_ENV = 'production'
$env:SERVE_FRONTEND = 'true'
$env:WEBUI_HOST = '127.0.0.1'
$env:PORT = '9990'
$env:CORS_ORIGIN = 'http://localhost:9990,http://127.0.0.1:9990'
$env:FUSION_ENABLED = 'true'
node backend/dist/main.js
```

### Start (Development Hot Reload: Frontend `:9990` + Backend `:3001`)
```powershell
Set-Location C:\sasivan\Miochat
npm run dev
```

### Stop Server
Press `Ctrl+C` in the terminal running it, or in PowerShell:
```powershell
Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue |
  Where-Object { $_.LocalPort -in 3001,9990 } |
  ForEach-Object { Stop-Process -Id $_.OwningProcess -Force }
```

---

## 2. Login & First-Use Instructions
- **URL:** http://localhost:9990
- **Existing local admin account:** `sasivan` / `<local-password>` (configured locally; do not commit passwords).
- **Rate limit:** `5` login attempts per `15 minutes` per IP (restarting the server clears the solo in-memory limiter).

---

## 3. Manual Test Cases & Navigation

| # | Feature | Exact Navigation | What to Check / Expected Result |
| --- | --- | --- | --- |
| 1 | Auth & Sessions | `/login` → sign in → refresh | Redirects to `/`, survives page reload, logout clears session |
| 2 | Chat & Model Selector | `/chat` | Model dropdown lists configured `gemini` models; messages persist across reload |
| 3 | Provider Catalog & Custom Wizard | **Settings → Providers / Plugins** | Shows `40` providers, filter chips (`All`, `Free API`, `Trial`, `Local`, `Vision`, `Coding`, `Reasoning`, `Deprecated`), deprecation banner on **GitHub Models**, **Add Custom Provider** wizard with **NVIDIA NIM** preset, custom headers, manual models, and **Test Connection** |
| 4 | Parallel Multi-Model Fusion | `/chat` → **Fusion** button in composer | Opens modal, lists **26** Gemini models (live), requires opt-in + confirmation, supports **Cancel** during execution |
| 5 | Agents & Skills | `/agents` | Create/edit/toggle agent, validate `SKILL.md` with framed preview |
| 6 | Tool Registry & Audit | `/agents` → Tools / Audit | Lists `14` tools, executes `get_work_status`, records redacted audit row |
| 7 | MCP Console | **Settings / Agents → MCP Servers** | Add Streamable HTTP server (optional), health probe & escaped resource preview |
| 8 | Workflows (DAG) | `/workflows` | Create DAG (Agent/Tool/Condition), verify cyclic DAG rejected on save, run & approve/deny |
| 9 | Documents & Media Processing | **Settings → Documents** | Upload document; capabilities now detect **`ffmpeg`**, **`ffprobe`**, **`imagemagick`** on Windows; progress displays `0–100%` (not `10000%`) |
| 10 | Canvas, Monaco & Artifacts | Generate HTML/code artifact in Chat | Opens slide-out panel with lazy Monaco editor, Draft/Apply/Revert, isolated sandbox iframe |
| 11 | Evaluations & Routing | `/evaluations` → **Harness** tab | Shows offline simulated disclaimer & fixtures (`promptfoo` CLI not installed) |
| 12 | Backup & Diagnostics | `/system` | Docker shows fail-closed (`socketMounted: false`); recovery drill runs solo SQLite check |
| 13 | Responsive Layout | DevTools `375×812` | No horizontal overflow across `/chat`, `/agents`, `/workflows`, `/evaluations` |

---

## 4. Known Limitations on This Host
- **Ollama** is not installed / disabled by admin settings.
- **Docker Desktop** daemon is stopped; direct `docker.sock` is intentionally disallowed (Work sandboxes disabled).
- Optional binaries absent: `tesseract` (OCR), `gswin64c` (Ghostscript), `whisper.cpp` (ASR), `promptfoo` CLI.
- No live paid multi-provider Fusion test executed (only `gemini` key is configured; zero paid calls made).
- Playwright browser screenshots were not captured during this verification pass.
