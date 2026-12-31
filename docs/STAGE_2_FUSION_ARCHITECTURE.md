# Stage 2 Fusion Architecture

**Engine:** `backend/src/services/gateway/fusion.ts`  
**Bridge:** `backend/src/services/gateway/fusionBridge.ts`  
**Routes:** `backend/src/routes/fusion.ts`  
**UI:** `frontend/src/components/chat/FusionPanel.tsx`

## 1. Execution Pipeline Roles

```
User Prompt (Explicit Opt-In Required — Never Auto-Triggered)
   │
   ├─► Optional Planner Preview  (POST /api/fusion/plan)   — read-only task classification
   ├─► Optional Router Preview   (POST /api/fusion/route)  — read-only policy ranking
   │
   ▼
Step 1: Estimate (POST /api/fusion/estimate)
   ├─ Validates 2–5 distinct proposer models, optional judge, optional synthesizer
   ├─ Checks adapter availability, capability compatibility, cooldowns, recursion depth
   ├─ Computes providerDiversity, estimatedRequestCount (N + judge? + synthesis?)
   ├─ Computes heuristic token estimates (~4 chars/token; estimatedCostUsd = null)
   └─ Issues single-use SHA-256 confirmation token (5-minute TTL)
   │
   ▼
Step 2: Start Async Execution (POST /api/fusion/executions/start → HTTP 202)
   ├─ Verifies explicitOptIn === true && confirmQuotaConsumption === true
   ├─ Validates promptSha256 match and consumes token (timingSafeEqual; replay → 409)
   ├─ Dispatches 2–5 Proposer models in parallel (runBoundedConcurrency, per-call AbortController)
   ├─ Preserves each proposer draft, status, latency, and token usage independently
   ├─ Runs deterministic compareFusionResponses() pre-check
   ├─ Records observed runtime outcomes into ModelCapabilityIntelligenceService & ExplainableRouter
   ├─ If cancelled: skips Judge and Synthesis immediately, preserves completed drafts
   ├─ Optional Judge phase (separate role, <candidate_response untrusted_data="true"> delimiters)
   │    ├─ Parses strict JSON 6-dimension rubric (correctness, completeness, evidence,
   │    │  logicalConsistency, taskRelevance, instructionCompliance)
   │    └─ On skip/failure/invalid JSON → deterministic fallback (fallbackUsed: true)
   └─ Optional Synthesis phase (separate role, receives judge evaluation + untrusted drafts)
        └─ Marks fallbackSynthesis: true when judge fell back deterministically
   │
   ▼
Persistence & History (LocalFusionStore)
   ├─ Owner-scoped directory hash (sha256(userId).slice(0,24)), mode 0o700/0o600
   ├─ Atomic temp-file write + rename with credential/text redaction
   └─ GET /api/fusion/executions & GET /api/fusion/executions/:id inspect without re-executing
```

## 2. Security Boundaries Preserved
- **Fail-closed default:** Disabled (`403`) unless `FUSION_ENABLED=true`.
- **No recursive Fusion:** Rejects `fusionDepth > 0` or `origin === 'fusion'` (`400`).
- **Prompt-injection isolation:** Escapes `</candidate_response` and marks every draft `untrusted_data="true"` for both Judge and Synthesizer.
- **Single-use confirmation:** SHA-256 + `timingSafeEqual`; token replay returns `409`.
- **Multi-user isolation:** Cross-user estimate/execution lookup and cancellation return `404` / `{ cancelled: false }`.
- **First-execution cancellation:** `POST /api/fusion/executions/start` returns `executionId` immediately so `POST /api/fusion/executions/:id/cancel` aborts the very first run mid-flight.
- **Zero credential leakage:** Per-user encrypted API keys are resolved in-memory for each provider call and never persisted to execution records or returned to clients.
