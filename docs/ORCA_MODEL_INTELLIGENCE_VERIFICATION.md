# ORCA Model Intelligence Verification (Stage 2)

**Commit:** `4653ff8882684d4ca506a73105953724a3ccb11c`  
**Modules Inspected:** `backend/src/services/gateway/modelIntelligence.ts`, `backend/src/services/gateway/fusionBridge.ts`, `backend/src/services/gateway/benchmark.ts`

## 1. Five-Plane Isolation Verification

| Plane | Verified Live (`/api/fusion/intelligence`) | Verified Test (`test-stage2-intelligence-router-fusion.mjs`) | Status |
| --- | --- | --- | --- |
| `declared` | Present | Verified | **PASS** |
| `providerReported` | Present | Verified | **PASS** |
| `benchmarkMeasured` | Present | Mock runs (`evidenceKind: 'mock'`) explicitly rejected from mutating this plane | **PASS** |
| `observedRuntime` | Present | Updated independently; `cancelled` ignored | **PASS** |
| `userFeedback` | Present | Updated independently | **PASS** |

## 2. Live Response Evidence (`GET http://localhost:9990/api/fusion/intelligence`)
- **HTTP Status:** `200` (unauthenticated: `401`)
- **Total records:** **`59`** (spanning active `gemini` and `nvidia` providers)
- **Sample pricing object:**
  ```json
  {
    "tier": "unknown",
    "isOpenWeight": null,
    "unlimitedFreeTierClaimed": false,
    "source": "unverified_default",
    "verifiedAt": null
  }
  ```
- **Honest unknowns verified:** `tier` stays `'unknown'` and `unlimitedFreeTierClaimed` stays `false` when unverified — no fabricated free-tier or benchmark claims.

## 3. Benchmark Suite v2.0.0 Verification
- `test-stage2-intelligence-router-fusion.mjs` → `✔ Benchmark Suite v2.0.0 covers mathematics, research, and instruction_following with honest evidence tags` (**PASS**, `MOCK-VERIFIED`).
- Live external / local Ollama benchmark execution: **BLOCKED** (Ollama absent; paid API calls prohibited).
