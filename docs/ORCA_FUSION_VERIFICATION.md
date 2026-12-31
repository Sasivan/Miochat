# ORCA Parallel Multi-Model Fusion Verification (Stage 2)

**Commit:** `4653ff8882684d4ca506a73105953724a3ccb11c`  
**Live Server:** `http://localhost:9990`  
**External API Spend:** **₹0** (mock HTTP adapters for concurrency tests; read-only live checks)

## 1. Production HTTP Wiring (`GET http://localhost:9990/api/fusion/availability`)
- **HTTP Status:** `200` (unauthenticated: `401`)
- **Result:** `enabled: true`, **`modelCount: 59`** across **two active real providers** (`gemini` + `nvidia`).
- **History (`GET /api/fusion/executions`):** `200`, `count: 1` (existing user run visible in `FusionPanel` screenshot `S2-01-fusion-panel-1280x800.png` with all 6 tabs: `Final synthesis`, `Individual drafts`, `Comparison`, `Contradictions (0)`, `Evaluation`, `Execution details`).

## 2. 15-Point Acceptance Matrix

| # | Requirement | Mode | Status |
| --- | --- | --- | --- |
| 1 | Multiple proposer models selectable (`2–5`) | Live UI + Mock | **PASS** |
| 2 | Different providers in one execution (`gemini` + `nvidia`) | Live availability + Mock | **PASS** |
| 3 | All proposers receive same isolated task | Mock | **MOCK-VERIFIED** |
| 4 | Genuine concurrent execution (`Promise.all`, timestamps) | Mock (`test-stage2-intelligence-router-fusion.mjs`) | **MOCK-VERIFIED** |
| 5 | Individual drafts preserved | Live UI + Mock | **PASS** |
| 6 | Per-model errors & timeouts isolated | Mock | **MOCK-VERIFIED** |
| 7 | First-execution cancellation (`POST /executions/start` → `202`) | Mock | **MOCK-VERIFIED** |
| 8 | Mid-flight cancellation skips Judge & Synthesis | Mock | **MOCK-VERIFIED** |
| 9 | Judge evaluates drafts with 6-dimension rubric | Mock | **MOCK-VERIFIED** |
| 10 | Deterministic fallback when Judge unavailable/invalid | Mock | **MOCK-VERIFIED** |
| 11 | Synthesizer produces separate final answer | Mock | **MOCK-VERIFIED** |
| 12 | Execution history persists (`LocalFusionStore`) | Live (`count: 1`) | **PASS** |
| 13 | Cross-user ownership enforced | Mock | **MOCK-VERIFIED** |
| 14 | Single-use confirmation tokens (`timingSafeEqual`, replay `409`) | Mock | **MOCK-VERIFIED** |
| 15 | Quotas & concurrency limits respected | Live UI + Mock | **PASS** |

- **Live paid cross-provider Fusion execution:** **BLOCKED** by strict ₹0 zero-spend policy (not executed by ORCA).
- **Windows teardown note:** `test-stage2-intelligence-router-fusion.mjs` test `#4` passed assertions then threw `EBUSY` on `data.sqlite-wal` unlink (`ORCA-WIN-001`).
