# ORCA Manual Acceptance Guide — Stage 1 + Stage 2

**Commit Running:** `4653ff8882684d4ca506a73105953724a3ccb11c` (`origin/main`)  
**Local Application URL:** **http://localhost:9990**  
**Health Probes:** http://localhost:9990/health · http://localhost:9990/health/ready  
**Login:** `sasivan` / `<local-password>` (5 attempts / 15 min per IP)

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

### Stop
Press `Ctrl+C`, or run:
```powershell
Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue |
  Where-Object { $_.LocalPort -in 3001,9990 } |
  ForEach-Object { Stop-Process -Id $_.OwningProcess -Force }
```

---

## 2. Manual Testing Checklist

1. **Homepage (`/`):** Check greeting, CTAs, `Continue`, `Providers & Models` (`2 / 41`). Note known defect `ORCA-S1-001` (`Available models: 0`).
2. **Models Hub (`/models`):** Check `Model Catalog`, `Connected Providers (2)`, `Provider Catalog (41)`, capability filter chips.
3. **Images (`/gallery`):** Check `Generate` (honest setup notice + ComfyUI docs), `Understand`, `Edit`, `History`.
4. **Work (`/work`):** Confirm red `Runtime unavailable` badge and accurate prerequisite banner.
5. **Providers (Settings → Plugins):** Confirm **Gemini** and **NVIDIA NIM** are both active, and `GitHub Models` shows deprecation warning.
6. **Fusion & Router (`/chat` → Fusion button):**
   - Confirm **59** models appear across `gemini` and `nvidia`.
   - Test **Router Policy Preview** → `Plan & Explain Route` (read-only, zero spend!).
   - *Optional paid test:* Only if you authorize spend, pick 2 models, toggle Judge/Synthesizer, click Estimate → Start, and verify Cancel.
7. **Responsive:** Resize to `768×1024` and `375×812` — confirm `0px` horizontal overflow and working mobile drawer.
8. **Stop Gate:** Do **not** begin Stage 3 until you review the open defects (`ORCA-S1-001`, `ORCA-S1-002`, `ORCA-SEC-001`) and explicitly approve Stage 3.
