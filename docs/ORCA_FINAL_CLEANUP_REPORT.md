# ORCA Final Cleanup Report

**Baseline commit (user-provided):** `cb9e67abf9dbcd0b2a35ca59d9dec09c841fd7d6`  
**Environment:** Linux container (`/app/applet`, Node `v22.24.0`, `GIT=NO`)  
**External spend:** ₹0 (no paid API calls or live provider inference)  
**Stage 3 status:** Not started. Completed Decision Supervisor, Fusion, provider invoker, model registry, persistence, image consent, and worker security architecture preserved unchanged.

## Summary of Fixes

### 1. ORCA-WIN-001 — Windows SQLite WAL `EBUSY` cleanup in `scripts/test-stage2-intelligence-router-fusion.mjs`
- **Root cause:**
  - The teardown block called `appPersistence.close()`, which is a no-op in `backend/src/persistence/sqlitePersistence.ts:812` and never invoked `persistence.closePersistence()` / `closeDatabase()` (so SQLite handles and WAL/SHM locks remained open when `fs.rm(testEnvDir, { recursive: true, force: true })` executed).
  - `coordination.closeCoordinator()` and `platformStorage.closePlatformStorageRuntime()` were not called before removing `testEnvDir`.
  - The Express server setup (`server.listen`, `userModel.createUser`, `authService.issueSession`) sat outside `try/finally`, and `server.closeAllConnections?.()` was not called during teardown.
  - The cancellation test waited a fixed `350ms` timer with non-abort-aware mock delays before removing `tempDir`.
- **Fix (`scripts/test-stage2-intelligence-router-fusion.mjs`):**
  - Added idempotent `cleanupTestEnv()` (also registered with `node:test` `after()`) calling `coordination.closeCoordinator()`, `platformStorage.closePlatformStorageRuntime()`, and `persistence.closePersistence()` (which runs `wal_checkpoint(TRUNCATE)` and `db.close()` via `closeDatabase()`) before `fs.rm(testEnvDir, { recursive: true, force: true })` with no swallowed errors or brittle sleeps.
  - Wrapped server startup/teardown inside `try/finally` and called `server.closeAllConnections?.()` before awaiting `server.close(...)`.
  - Made mock `adapterA`/`adapterB` delays abort-aware via `req.signal` and deterministically polled until `inFlight === 0` and the persisted execution record on disk reached `status === 'cancelled'` before removing `tempDir`.

### 2. ORCA-TEST-001 — Flaky `frontend/src/utils/sessionTransport.test.ts:830`
- **Root cause:** The test `'a sign-in broadcast can precede token visibility in the other tab'` opened a second independent `BroadcastChannel('libre-webui-session')` (`heard`) racing `second.transport`'s own channel listener. Whenever `heard` resolved first, `second.transport`'s `waitingForStoredToken` was still `false`, causing both `storedTokenChanged()` calls to be no-ops and `assert.deepEqual(signIns, [true])` at line 830 to fail with `[]`.
- **Fix (`frontend/src/utils/sessionTransport.test.ts`):** Removed the racing second `BroadcastChannel` listener and awaited `waitForCondition(() => second.transport.sessionEpoch() === initialEpoch + 1)` directly on `second.transport` (whose `onmessage` increments `epoch` when receiving `'signed-in'`), with `unsubscribe()` and `first.transport.clear()` in `finally`. No assertions were weakened and the test was not skipped.

### 3. ORCA-UX-001 — Consistent catalog terminology across Home, Models, and Fusion
- **Root cause:** Home labeled `unifiedCatalog.totalDeployments` (which includes unavailable deployments) as `"Available models"` and labeled all `tier === 'local'` deployments (including unavailable ones) as `"Local models"`.
- **Fix (canonical catalog data unchanged, no deployments hidden):**
  - `frontend/src/pages/HomePage.tsx`: Separated **Eligible chat models** (`!isPersona && !isUnavailable && !isDecision`), **Registered deployments** (`unifiedCatalog.totalDeployments` with explicit `{{available}} available · {{unavailable}} unavailable` breakdown), **Local deployments** (`available` or `available / total` when unavailable local deployments exist; falls back to **Local models** when registry is not loaded), and **Active providers** (`active / total`).
  - `frontend/src/components/chat/UnifiedDeploymentsPanel.tsx`: Updated summary text to `registered deployments ({{available}} available, {{unavailable}} unavailable)`.
  - `frontend/src/components/chat/FusionPanel.tsx`: Added `{{eligible}} eligible / {{registered}} registered` alongside provider diversity in the proposer models header.
  - `frontend/src/i18n/locales/*.json` (all 25 locale files): Added `home.eligibleChatModels`, `home.registeredDeployments`, `home.deploymentBreakdown`, and `home.localDeployments`.

## Verification Results

| Check | Command | Result |
| --- | --- | --- |
| Backend build | `npm run build:backend` | **PASS** |
| Stage 2 suite (5 consecutive runs + temp-dir leak check) | `node --test scripts/test-stage2-intelligence-router-fusion.mjs` (×5) | **PASS** (5/5 runs, 5/5 tests each; `/tmp/libre-stage2-*` before=0, after=0) |
| `sessionTransport.test.ts` (15 consecutive runs) | `node --import tsx --test frontend/src/utils/sessionTransport.test.ts` (×15) | **PASS** (15/15 runs, 27/27 tests each) |
| Focused backend regression suites | `node --test scripts/test-orca-p3-defects.mjs scripts/test-pre-stage3-supervisor-failover-chat.mjs scripts/test-universal-providers-and-fusion.mjs scripts/test-decision-models.mjs` | **PASS** (23/23, 0 failed, 0 skipped) |
| Frontend & backend type-checks | `npm run type-check --workspace=frontend && npm run type-check --workspace=backend` | **PASS** |
| Frontend unit test suite | `npm run test:unit --workspace=frontend` | **357/358 PASS**, 1 pre-existing unrelated failure: `workTranslations.test.ts` (`scoped toasts use translation keys` → `components/ChatInput.tsx:743`, untouched per scope) |
| Prettier formatting on touched files | `npx prettier --check ...` | **PASS** (after formatting `frontend/src/pages/HomePage.tsx`) |
| Production build & lint | `compile_applet` + `lint_applet` | **PASS** |
| Dependency audit | `npm audit --omit=dev --audit-level=high` | **PASS** (`found 0 vulnerabilities`) |
| Visual browser verification | Playwright / Chromium | **BLOCKED** — no Chromium binary installed in `/app/applet` (`~/.cache/ms-playwright` has no browser binaries). No screenshots fabricated. |
| Native Windows SQLite `EBUSY` re-run | Windows `C:\sasivan\Miochat` | **BLOCKED** — container is Linux. Re-run `node --test scripts/test-stage2-intelligence-router-fusion.mjs` on Windows after pulling. |
| Git status / commit / push | `git status --short` | **BLOCKED** (`GIT=NO` in `/app/applet`). No automatic push performed. |

## Changed Files

- `scripts/test-stage2-intelligence-router-fusion.mjs`
- `frontend/src/utils/sessionTransport.test.ts`
- `frontend/src/pages/HomePage.tsx`
- `frontend/src/components/chat/UnifiedDeploymentsPanel.tsx`
- `frontend/src/components/chat/FusionPanel.tsx`
- `frontend/src/i18n/locales/*.json` (25 files: `ar`, `bn`, `cs`, `da`, `de`, `en`, `es`, `fr`, `hi`, `id`, `is`, `it`, `ja`, `ko`, `ms`, `nl`, `pl`, `pt`, `ru`, `sv`, `th`, `tr`, `uk`, `vi`, `zh`)
- `docs/ORCA_FINAL_CLEANUP_REPORT.md`
