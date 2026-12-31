# ORCA Pre-Stage 3 Defect Register

**Date:** 2026-12-31  
**Commit:** `cb9e67abf9dbcd0b2a35ca59d9dec09c841fd7d6` (`origin/main`)

## 1. Seven Pre-Stage 3 Defects (`ORCA-P3-001` – `ORCA-P3-007`)

| ID | Description | Status | Evidence |
| --- | --- | --- | --- |
| `ORCA-P3-001` | Persistent model roles, executions & fallback history | `✓ PASS` | `test-orca-p3-defects.mjs` (restart recovery + PG migration 32) |
| `ORCA-P3-002` | Editable ordered supervisor & worker backups UI | `✓ PASS` | Live `/models` → **Model Roles (`12`)** tab + `test-orca-p3-defects.mjs` |
| `ORCA-P3-003` | Real Chat UI integration for Decision & Fusion | `✓ PASS` | `ChatPage.tsx`, `ChatInput.tsx`, `ChatProgressStatus.tsx` + live UI screenshot `P3-04` |
| `ORCA-P3-004` | Real authenticated provider invoker (no prod mock) | `✓ PASS` (code/fail-closed) / `⊘ BLOCKED` (live paid call) | `routes/fusion.ts:622,743` wires `createAuthorizedSupervisorInvoker(userId)` |
| `ORCA-P3-005` | Explicit external image consent | `✓ PASS` (UI/server enforcement) / `⊘ BLOCKED` (live vision call) | `ChatInput.tsx:151,742,979` + `fusionBridge.ts:634` + `test-orca-p3-defects.mjs` |
| `ORCA-P3-006` | Untrusted worker evidence & injection protection | `✓ PASS` | `supervisor.ts:660,752,1394,1484,1948,2024,2067` + `test-orca-p3-defects.mjs` |
| `ORCA-P3-007` | Canonical catalog consistency across Home, Models & Fusion | `✓ PASS` (w/ count-semantics note) | `HomePage.tsx:102` matches `/api/fusion/catalog?includeUnavailable=true` (`1234` total deployments); `/models → Model Catalog` shows `51` active chat models |

## 2. Prior Defects Re-Verified
- **`ORCA-SEC-001` (`ws` advisory):** `✓ RESOLVED` — `ws@8.23.4`, `npm audit --omit=dev --audit-level=low` → `0 vulnerabilities`.
- **`ORCA-S1-002` (`404 /api/plugins/status`):** `✓ RESOLVED` — `pluginApi.ts:343` calls `/plugins/status/all` (`200` live, `0` failed requests).
- **`ORCA-S2-001` (`cost-aware` `substituted`):** `✓ RESOLVED` — live `POST /api/fusion/route` returned `substituted: true`.

## 3. Remaining Minor Open Items (Low Severity)
- **`ORCA-WIN-001` [LOW]:** `test-stage2-intelligence-router-fusion.mjs:590` still hits Windows `EBUSY` on temp `data.sqlite-wal` unlink at cleanup (whereas `test-pre-stage3-supervisor-failover-chat.mjs` passes with a `SQLITE_LOCKED` pragma warning).
- **`ORCA-TEST-001` [LOW]:** `frontend/src/utils/sessionTransport.test.ts:830` still flaked once under full `npm run test:unit` load (`actual: []`, `expected: [true]`).
- **`ORCA-UX-001` [LOW]:** `HomePage` shows `Available models: 1234` (all catalog deployments incl. unavailable), whereas `/models → Model Catalog` shows `51` active chat models (`Deployments` tab holds the full `1234`). Consider clarifying the label on HomePage as `"Catalog deployments"`.
