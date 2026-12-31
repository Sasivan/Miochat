# ORCA Pre-Stage 3 Manual Acceptance Checklist

**Environment:** Linux container (`/app/applet`) — Node `v22.24.0`, `GIT=NO`, `PORT3000=DOWN`, `PORT9990=DOWN`
**External spend:** ₹0 (no live provider calls made)
**User-provided baseline:** `4653ff8882684d4ca506a73105953724a3ccb11c`
**Tested commit SHA:** `UNKNOWN (no .git in /app/applet)`
**Stage 3:** **NOT APPROVED**

## 1. Source and Environment Verification
- `⊘ BLOCKED` GitHub repository / branch / commit SHA / Git history / no conflicts (`GIT=NO` in `/app/applet`)
- `✓ PASS` All 10 `docs/PRE_STAGE_3_*.md` reports present (`ls -la docs/PRE_STAGE_3_*.md`)
- `✓ PASS` All Stage 1 (6) and Stage 2 (7) report files remain intact
- `✓ PASS` `.env` and `backend/.env` absent from workspace root/backend (`ENV_ROOT=MISSING`, `ENV_BACKEND=MISSING`); `backend/data/data.sqlite` preserved
- `✓ PASS` `npm run type-check --workspace=backend` PASS
- `✓ PASS` `npm run type-check --workspace=frontend` PASS
- `✓ PASS` `npm run lint:backend` PASS (0 errors, 0 warnings)
- `✓ PASS` `npm run lint:frontend` PASS (0 errors, 0 warnings)
- `✓ PASS` `npm run format:check` PASS (`All matched files use Prettier code style!`)
- `✓ PASS` Production build (`compile_applet` / `npm run build`) PASS
- `✓ PASS` Dependency audit `npm audit --omit=dev --audit-level=high` (`found 0 vulnerabilities`, `ws@8.23.4`)

**Recorded:**
- Tested commit SHA: `UNKNOWN (GIT=NO)`
- Branch: `UNKNOWN (GIT=NO)`
- Node version: `v22.24.0`
- Application URL: `http://localhost:9990` (DOWN in this sandbox; `localhost:3000` also DOWN)
- Build result: PASS
- Dependency audit result: PASS (`found 0 vulnerabilities`)

## 2. Provider & Google API Key Configuration
- `⊘ BLOCKED` All live UI credential/connectivity/catalogue/free-tier authorization tests (`GEMINI_API_KEY` env var name is present, value NOT read; free-tier eligibility NOT confirmed; no running UI)

## 3. Model Registry & Duplicate Model Handling
- `✓ PASS` Backend `UnifiedDeploymentRegistry` groups canonical families, preserves distinct context/limits/modalities, hides raw secrets (`test-pre-stage3-supervisor-failover-chat.mjs:83`)
- `✓ PASS` `UnifiedDeploymentsPanel` labels unknown context as `Unknown`, displays opaque key label, and shows `Deployment variance` badge (`UnifiedDeploymentsPanel.tsx:168-216`)
- `⊘ BLOCKED` Home vs. `/models` vs. Fusion count equality (`ORCA-P3-007` — `HomePage.tsx` does not use `/api/fusion/catalog`; no browser verification)

## 4–15. Summary of Checklist Outcomes
See full item-by-item results returned in chat and paired reports:
- `docs/ORCA_DECISION_MODEL_VERIFICATION.md`
- `docs/ORCA_FUSION_MODEL_VERIFICATION.md`
- `docs/ORCA_MODEL_FAILOVER_VERIFICATION.md`
- `docs/ORCA_MULTIMODAL_IMAGE_VERIFICATION.md`
- `docs/ORCA_LIVE_CHAT_VERIFICATION.md`
- `docs/ORCA_PRE_STAGE_3_DEFECT_REGISTER.md`
- `docs/ORCA_PRE_STAGE_3_FINAL_ACCEPTANCE.md`

## 16. Result Summary Table
| Area | PASS | FAIL | BLOCKED | Notes/evidence |
| --- | ---: | ---: | ---: | --- |
| Source integrity | 10 | 0 | 7 | Checks/lint/type-check/format/build PASS; Git checks blocked (`GIT=NO`) |
| Provider configuration | 0 | 0 | 18 | Free-tier auth unconfirmed; server down |
| Model registry | 10 | 0 | 7 | Backend & panel verified; live/Home-count parity blocked (`ORCA-P3-007`) |
| Normal Chat | 0 | 0 | 26 | Live server down; free-tier unconfirmed |
| Live streaming | 6 | 0 | 10 | Unit/cancel/WS tests PASS; browser streaming blocked |
| Decision Supervisor | 9 | 3 | 12 | Backend PASS; `ORCA-P3-001/002/003/004` FAIL |
| Supervisor backups | 2 | 1 | 6 | Mock failover PASS; UI backup editor missing (`ORCA-P3-002`) |
| Decision workers | 2 | 2 | 6 | Backend PASS; `ORCA-P3-003/004` FAIL |
| Worker backups | 4 | 0 | 2 | Deterministic mock PASS; live blocked |
| Fusion supervisor | 5 | 3 | 7 | Backend PASS; `ORCA-P3-001/002/003/004` FAIL |
| Fusion concurrency | 12 | 0 | 14 | 5-worker mock parallel PASS; live browser blocked |
| Fusion worker failover | 8 | 0 | 4 | Mock isolation PASS; live blocked |
| Judge/review | 2 | 0 | 3 | Cancellation skips judge/synth (`supervisor.ts:1770`) |
| Image understanding | 4 | 1 | 21 | `ORCA-P3-005` (`allowExternalMedia` missing in UI); live blocked |
| Image generation | 0 | 0 | 14 | No ₹0 live provider configured/verified |
| Image failover | 0 | 0 | 12 | Live/deterministic UI image failover blocked |
| Cancellation | 6 | 0 | 7 | Backend/cancel/judge-skip PASS; browser stop blocked |
| Persistence | 0 | 6 | 5 | `ORCA-P3-001`: in-memory `Map` only |
| Security | 6 | 1 | 7 | Auth/rate-limit/CORS/redaction/audit PASS; `ORCA-P3-006` prompt injection |
| Dependency audit | 1 | 0 | 0 | `found 0 vulnerabilities` (`ws@8.23.4`) |

## 18. Required 18 Screenshots
All 18 browser screenshots: `⊘ BLOCKED` (no running app on `http://localhost:9990` or port 3000; Playwright browsers not installed/runnable against live app).
