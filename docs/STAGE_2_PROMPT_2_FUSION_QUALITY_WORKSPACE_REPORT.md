# Stage 2 — Prompt 2 Report: Fusion, Quality Intelligence, and Workspace Integration

**Project:** Libre WebUI / Miochat (`v0.47.0`, Apache-2.0)  
**Budget constraint:** Strict ₹0 (zero paid APIs, hosted services, Langfuse/Phoenix/Promptfoo servers, or extra sidecars)  
**Scope status:** Stage 2 complete for Linux sandbox verification; Windows 11 host checks, live provider inference, PostgreSQL runtime drills, and browser screenshots remain honestly marked below.

> **Prerequisite gap note:** `docs/STAGE_2_BATCH_1_SHARED_EXECUTION_REPORT.md` exists and was verified prior to this stage. No separate `docs/STAGE_2_PROMPT_1_*.md` report existed in `docs/` when Prompt 2 began; this report therefore records the exact verified state of Batch 1 and Prompt 2 without inventing missing Prompt 1 deliverables.

---

## 1. Summary of Completed Work

### 1.1 Fusion Orchestration Replacement
- Added `/backend/src/services/gateway/fusionAnalysis.ts` (cleanly implemented, zero copied code):
  - `FUSION_DEFAULT_PROPOSER_COUNT = 2`
  - `selectDiverseProposers()` maximizing provider and model-family diversity across eligible deployments.
  - `compareFusionProposals()` returning `consensusStatus` (`aligned | partial | contradictory | single_response | no_responses`), `contradictionsDetected`, `agreements`, `contradictions`, `missingInformation`, and `shouldRunJudge`.
- Upgraded `/backend/src/services/gateway/supervisor.ts`:
  - Separated `proposerCount` (default `2`) from `maxConcurrency`.
  - Default Fusion runs select diverse proposers automatically when callers do not pin explicit `workerPoolKeys` or per-subtask preferences.
  - Empty or whitespace-only proposer outputs are rejected as failed rather than accepted.
  - Contradictions (polarity or numeric conflicts) set `contradictionsDetected = true`, `consensusStatus = 'contradictory'`, and `verificationOutcome = 'conflicts_detected'`; consensus is never claimed when proposals conflict.
  - Judge evaluation auto-triggers when `includeJudge` is omitted and contradictions or missing coverage are detected.
  - Synthesis failure or empty synthesis output now reports `synthesisStatus = 'failed'` and `status = 'partial_completed'` with an explicit disclosure header above preserved usable partial drafts.
- Updated `/backend/src/routes/fusion.ts`:
  - Accepted `proposerCount` and tri-state `includeJudge` on `POST /supervisor/execute`.
  - Persisted Fusion attribution metadata (`consensusStatus`, `contradictionsDetected`, `synthesisStatus`, `synthesizerDeploymentKey`, `judgeDeploymentKey`, `proposerDeploymentKeys`).
  - Added authenticated `GET /workspace/toolchains` returning probed host toolchains and the language readiness matrix.
- Confirmed existing `UnifiedModeModelSelector.tsx` defaults `proposerCount: 2` and only calls `fusionApi.startExecution` on explicit user confirmation (opening Fusion config never starts requests).

### 1.2 Encrypted Feedback, Quality Intelligence & Controlled Exploration
- Preserved existing AES-256-GCM encrypted `evaluationService.ts` storage and per-record AAD.
- Added `/backend/src/services/gateway/qualityIntelligence.ts`:
  - 11 task categories (`general`, `reasoning`, `coding`, `debugging`, `vision`, `document_analysis`, `research`, `web_search`, `data_analysis`, `tool_execution`, `image_generation`).
  - 7 negative rating reasons (`incorrect_answer`, `poor_reasoning`, `failed_execution`, `wrong_model`, `slow_response`, `incomplete_answer`, `other`).
  - Append-only `feedback_quality_events` (non-PII metadata/metrics only; no prompts, comments, or credentials).
  - Duplicate prevention per `(userId, messageId)` with latest-event-wins replay so users can update ratings.
  - Beta-Binomial Bayesian smoothing (`Beta(2, 2)`, confidence `n / (n + 10)`), preventing small-sample winners (e.g., 1/1) from outranking well-evidenced models (e.g., 48/50).
  - Fusion attribution credits `synthesizerKey` only — never automatically assigns full credit to every proposer.
  - Controlled exploration defaults **OFF**, is user-scoped, hard-clamped to `<= 0.05` (5%), and strictly blocks pinned/manual selections, Workspace tasks, unhealthy models, unconsented external media, and paid spend increases.
- Added append-only PostgreSQL migration **v34** (`quality-intelligence`) in `/backend/src/persistence/postgresQualityIntelligenceMigration.ts` (registered after immutable v32 and v33 in `postgresMigrationRegistry.ts`) and matching SQLite tables in `/backend/src/persistence/sqliteExtensionRepositories.ts`.
- Extended `/backend/src/routes/evaluations.ts` with authenticated endpoints:
  - `GET /quality/aggregates`
  - `GET /quality/exploration` & `PUT /quality/exploration`
  - `GET /datasets/offline`

### 1.3 Reproducible Local-First Offline Evaluation Datasets
- Added `/backend/src/services/gateway/offlineEvalDatasets.ts` (`stage2-p2-v1.0.0`) covering all 11 task categories with explicit `mocked | local | live_provider` provenance separation.
- Existing `detectPromptfooCli()` and offline harness routes are preserved; zero heavyweight evaluation servers were added.

### 1.4 Multi-Language Workspace Toolchains
- Expanded `/backend/src/services/workRuntimeCheck.ts` to probe `python3`, `python`, `pip3`, `node`, `npm`, `npx`, `tsc`, `java`, `javac`, `mvn`, `gcc`, `g++`, `clang`, `go`, `rustc`, `cargo`, `php`, `ruby`, `git`, `docker`, and `bash`.
- Added `buildLanguageReadinessMatrix()` reporting honest `ready | partial | missing` status with detected/missing tools and explicit notices when administrator installation is required (never installs system software silently).

### 1.5 Insight Workspace Panel, Compact Tool Menu, Feedback UI & i18n
- Updated `/frontend/src/components/chat/insightActivity.ts`:
  - Added `'history'` tab to `InsightTab`.
  - Added `formatTokenThreshold()` bucketing real token usage at **1K / 5K** thresholds (`<1K tok`, `1K+ tok`, `5K+ tok`) and returning `null` when unavailable (never estimates or fabricates usage).
  - Exposed real `ttftMs`, `usageSummary`, `consensusStatus`, `contradictionsDetected`, and `synthesisStatus`.
- Updated `/frontend/src/components/chat/InsightWorkspacePanel.tsx`:
  - Added dedicated `History` tab alongside `Insight`, `Files`, `Terminal`, and `Browser`.
  - Added one compact, platform-aware Workspace Tool Menu dropdown in the panel header (`New Terminal`, `New Browser Tab`, `New Markdown File`, `Files`, `History`).
  - Surfaced live `TTFT`, 1K/5K token usage buckets, and Fusion consensus/synthesis partial disclosure inside the `Insight` tab.
- Updated `/frontend/src/components/ChatMessage.tsx` and `/frontend/src/utils/api/evaluationsApi.ts` to expose and submit the 7 negative rating reasons on thumbs-down feedback.
- Synced all newly added i18n keys across all **25** locale files under `frontend/src/i18n/locales/`.

---

## 2. Verification Results

| Check | Status | Details |
| --- | --- | --- |
| `npm run build:backend` | **PASSED** | Zero TypeScript errors |
| `npm run type-check --workspace=backend` | **PASSED** | Zero errors |
| `npm run type-check --workspace=frontend` | **PASSED** | Zero errors |
| `npm run test:unit --workspace=frontend` | **PASSED** | `358/358` passed (`0` fail, `0` skipped) |
| Stage 1 + Stage 2 Batch 1 + Stage 2 Prompt 2 + Pre-Stage 3 backend suites | **PASSED** | `57/57` passed (`0` fail, `0` skipped) |
| Live provider inference (`₹0` constraint) | **NOT RUN** | Intentionally disabled to preserve zero spend |
| PostgreSQL v34 live runtime drill | **NOT RUN** | No live PostgreSQL service in sandbox; SQL contract and migration registry validated |
| Windows 11 host verification (PowerShell / CMD / Git Bash) | **BLOCKED** | Sandbox runs Linux only |
| Browser E2E screenshots | **BLOCKED** | Chromium unavailable in sandbox |
| Git commit / push | **NOT RUN** | Not authorized; no git repository in sandbox |

### Linux Sandbox Detected Runtimes
- **Detected:** `python3`, `node`, `npm`, `npx`, `gcc`, `g++`, `git`, `bash`.
- **Reported missing:** `python`, `pip3`, `tsc` (global), `java`, `javac`, `mvn`, `clang`, `go`, `rustc`, `cargo`, `php`, `ruby`, `docker`.

---

## 3. Safeguards Verified
- Protected backend routes enforce authentication and user-scoped ownership (`authenticate`, `userId(req)`).
- SQLite and PostgreSQL operations use parameterized queries with append-only immutable migrations (v32, v33, v34).
- Encrypted feedback comments and snapshots retain AES-256-GCM with per-record AAD; `feedback_quality_events` omits prompts, comments, and credentials.
- External media consent checks, `<= 5%` exploration cap, Workspace task protection, and pinned-model protection remain enforced.
- No secrets hardcoded, no telemetry added, no new dependencies installed.

---

## 4. Stage 2 Final Completion Summary
- **Batch 1 (Shared Execution Foundation):** Complete and verified (`docs/STAGE_2_BATCH_1_SHARED_EXECUTION_REPORT.md`).
- **Prompt 1 (Auto & Decision Replacement):** No standalone report file existed prior to Prompt 2; core Batch 1 + Stage 2 routing tests continue to pass.
- **Prompt 2 (Fusion, Quality Intelligence, Offline Datasets, Insight & Multi-Language Workspace):** Complete and verified offline in the Linux sandbox (`57/57` backend tests, `358/358` frontend unit tests).
