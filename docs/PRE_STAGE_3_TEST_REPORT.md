# Pre-Stage 3: Verification & Test Report

> **Honest Evidence Labeling**: All orchestration, failover, registry, and routing tests below ran against **deterministic local mocks** (₹0 external spend). No live paid API inference was executed.

## Test Suites Executed
| Check | Command | Result |
| --- | --- | --- |
| Dependency audit (`ORCA-SEC-001`) | `npm audit --omit=dev --audit-level=high` | **PASS** (`found 0 vulnerabilities`, `ws@8.23.4`) |
| Full build (frontend + backend) | `npm run build` | **PASS** |
| Backend build (post-redaction fix) | `npm run build:backend` | **PASS** |
| Pre-Stage 3 suite (registry, failover, roles, Decision Supervisor, Fusion 5-worker parallel, `ORCA-S2-001`, `ORCA-WIN-001`) | `timeout 45 node --test scripts/test-pre-stage3-supervisor-failover-chat.mjs` | **PASS (7/7)** |
| Regression suite (Stage 2, universal providers, decision models, capability & global contracts, routing, cancellation, WS close codes) | `timeout 45 node --test scripts/test-stage2-*.mjs scripts/test-universal-providers-and-fusion.mjs ...` | **PASS (87/87)** |
| Frontend unit tests (`ORCA-S1-001`, `ORCA-TEST-001`) | `node --import tsx --test frontend/src/utils/pluginProviderCatalog.test.ts frontend/src/utils/sessionTransport.test.ts` | **PASS (28/28)** |
| Global capability contract inventory | `node scripts/test-global-capability-contracts.mjs --write-inventory` | **PASS (5/5)** |
| Backend lint | `npm run lint:backend` | **PASS (0 errors, 0 warnings)** |
| Frontend lint | `npm run lint:frontend` | **PASS (0 errors, 0 warnings)** |

## Notes & Known Non-Blocking Observations
- In `test-pre-stage3-supervisor-failover-chat.mjs`, `closeDatabase()` caught a `SQLITE_LOCKED` error during `wal_checkpoint(TRUNCATE)` in the synthetic test environment and logged a warning without crashing — expected best-effort checkpoint behavior on an in-use connection.
- Live provider API calls and Playwright visual screenshots were **NOT RUN** in this container.


## Post-ORCA Defect Fix Verification (`ORCA-P3-001`–`ORCA-P3-007`)
- `scripts/test-orca-p3-defects.mjs` — **PASS (6/6)** (restart persistence, PostgreSQL migration 32, unavailable exclusion & backup dedup, fail-closed invoker + consent denied/approved, untrusted worker sanitization & XML tag escape, frontend wiring checks).
- Combined backend regression suite (including `test-orca-p3-defects.mjs` after fixing test helper call, `test-pre-stage3-supervisor-failover-chat.mjs`, Stage 2, universal providers, decision models, capability & global contracts, routing, cancellation, WS close codes) — **PASS (94/94 + 6/6 = 100/100)**.
- Frontend unit tests (`pluginProviderCatalog.test.ts`, `sessionTransport.test.ts`) — **PASS (28/28)**.
- Type-checks (`frontend` & `backend`) — **PASS**.
- Dependency audit (`npm audit --omit=dev --audit-level=high`) — **PASS (`found 0 vulnerabilities`)**.
- Live external provider calls and Windows browser manual screenshots — **NOT RUN / ⊘ BLOCKED** (₹0 spend; `GIT=NO`; `localhost:9990` unavailable in Linux container).
