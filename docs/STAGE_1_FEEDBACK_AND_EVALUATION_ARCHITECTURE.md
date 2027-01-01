# Stage 1: Feedback, Ratings, and Evaluation Architecture

- **Mission:** ORCA | Miochat Architecture Replacement — Stage 1 (Design Blueprint Only)
- **Key Baseline Finding:** Miochat **already has** encrypted message feedback (`evaluationService.ts`, `routes/evaluations.ts`, `ChatMessage.tsx:629-666`) with thumbs up/down, optional tags/comments, private-session exclusion, and blind Arena Elo (`K=32`, base `1000`). **Do NOT build a second feedback system — extend it!**
- **Gap to Close:** Today's feedback stores only `model`, `pluginId`, `rating`, `tags`, `comment`, and an encrypted exchange snapshot. It is **blind to task category, execution mode, routing decisions, fallbacks, and Fusion multi-model roles**, and it **never feeds back into Auto/Decision ranking**.

---

## 1. User-Facing Feedback UX (Minimal & Non-Intrusive)

Builds directly on `frontend/src/components/ChatMessage.tsx:629-666`:
- **Thumbs Up (`+1`) / Thumbs Down (`-1`)** already rendered on every completed assistant message.
- **Update & Clear Rating:** Clicking the active thumb clears it (`DELETE /api/evaluations/feedback/:messageId`); clicking the opposite thumb updates the single row (`POST /api/evaluations/feedback` upsert keyed by `(userId, messageId)`).
- **Optional Compact Reason Popover (non-blocking):**
  - On thumbs-down: quick reason chips (`incorrect`, `incomplete`, `wrong_model`, `too_slow`, `ignored_image`, `bad_code`, `formatting`, `refusal`).
  - On thumbs-up: optional chips (`accurate`, `great_code`, `fast`, `good_reasoning`, `great_synthesis`).
  - Optional free-text comment (`<= 2000` chars, existing limit).
- **Privacy Guarantee:** Private/incognito sessions **never** persist feedback rows (existing check `ChatMessage.tsx:634` enforced server-side too).

---

## 2. Extended Attribution Schema (Extending Existing Encrypted Tables)

Append-only SQL migration (compatible with both **SQLite** and **PostgreSQL** repository contracts; never rewrite released migrations):

### 2.1 New Columns / JSON Envelope on `message_feedback`
| Field | Type | Description |
|---|---|---|
| `execution_id` | `TEXT NULL` | Correlates feedback to the exact durable run |
| `execution_mode` | `TEXT NOT NULL` | `'direct' | 'auto' | 'decision' | 'fusion'` |
| `routing_decision_id` | `TEXT NULL` | Links to Auto/Decision routing trace |
| `task_category` | `TEXT NOT NULL` | Primary category (1 of 11 below) |
| `task_categories_json` | `TEXT NULL` | Multi-category array (e.g., `["coding","vision_analysis"]`) |
| `requested_deployment_key` | `TEXT NULL` | What user/router requested (`providerId:modelId`) |
| `selected_deployment_key` | `TEXT NULL` | What router/supervisor selected |
| `actual_deployment_key` | `TEXT NOT NULL` | Deployment that actually produced the final output |
| `fallback_occurred` | `INTEGER DEFAULT 0` | `1` if backup activated |
| `fallback_reason` | `TEXT NULL` | Classified error triggering backup |
| `classifier_source` | `TEXT NULL` | `'deterministic' | 'lightweight_llm' | 'user_focus' | 'manual'` |
| `fusion_roles_json` | `TEXT NULL` | Compact attribution JSON: `{ proposers: [{slot, actualKey, status, contributed}], judgeKey, synthesizerKey, partialSuccess, synthesisFailed, conflictDetected }` |
| `reason_codes_json` | `TEXT NULL` | Standardized reason chips separate from free-text `tags` |
| `latency_ms` | `INTEGER NULL` | Total wall-clock response latency |
| `prompt_tokens` / `completion_tokens` | `INTEGER NULL` | Observed token usage (when reported) |
| `schema_version` | `INTEGER DEFAULT 2` | Forward-compatible migration tag |

### 2.2 Standardized 11 Task Categories (Multi-Category Capable)
1. `general_chat`
2. `coding`
3. `debugging`
4. `vision_analysis`
5. `multimodal_coding`
6. `reasoning`
7. `research`
8. `summarization`
9. `translation`
10. `creative`
11. `data_analysis` *(plus orthogonal capability tag `agent_task` / `tools` when Workspace or web search is active)*

> **Multi-category handling:** A prompt like *"Analyze this UI screenshot and write React code"* receives `primaryCategory = 'multimodal_coding'` and `secondaryCategories = ['vision_analysis', 'coding']`. When updating aggregate scores, `primaryCategory` receives weight **`1.0`**, and each `secondaryCategory` receives weight **`0.5`**.

### 2.3 Duplicate Prevention & Integrity
- **Primary idempotency key:** `UNIQUE(user_id, message_id)` (one active vote per user per message).
- Updating a vote **replaces** the old vote delta in aggregate stats (decrement old `+1/-1`, increment new `+1/-1`) rather than double-counting.
- Deleting a vote removes its contribution during aggregation recomputation.
- **Anti-spam:** Rate limit existing `evaluationsRateLimiter` (`120 req/min`), ignore ratings on `failed`/`cancelled`/empty placeholder messages when computing model quality scores.

---

## 3. Scoring Algorithm (Bayesian Smoothing + Sample Thresholds + Decay)

Raw `thumbsUp / total` is unsafe on small samples (1/1 = 100% would beat 95/100 = 95%). We use a **Bayesian-smoothed posterior mean** per `(userId, deploymentKey, taskCategory)`:

```ts
// Neutral prior equivalent to PRIOR_WEIGHT=5 pseudo-votes at PRIOR_MEAN=0.50
const PRIOR_WEIGHT = 5;
const PRIOR_MEAN = 0.50;
const MIN_EFFECTIVE_SAMPLES = 3; // Below 3 votes -> blend minimally (mostly prior)
const HALF_LIFE_DAYS = 90;       // Recent votes weigh more than stale model behavior

// For each valid feedback row i (weighted by primary=1.0, secondary=0.5, and recency decay):
// decay_i = 0.5 ^ (ageDays_i / HALF_LIFE_DAYS)
// y_i = (rating_i === 1 ? 1.0 : 0.0)
// effectiveUp   = sum(w_i * decay_i * y_i)
// effectiveTotal = sum(w_i * decay_i)
smoothedScore = (PRIOR_WEIGHT * PRIOR_MEAN + effectiveUp) / (PRIOR_WEIGHT + effectiveTotal);
```

- **Cold-start protection:** At `0` votes, `smoothedScore = 0.50`.
- **Small sample safety:** At `1` thumbs-up, `smoothedScore = (2.5 + 1) / 6 = 0.583` (modest boost, cannot bully a proven 0.85 model!).
- **High confidence:** At `20` thumbs-up, `smoothedScore = 22.5 / 25 = 0.900`.
- **Global fallback:** When `(deploymentKey, taskCategory)` has `< MIN_EFFECTIVE_SAMPLES`, fall back `70%` to `(deploymentKey, 'all')` smoothed score + `30%` category-specific score.
- **Reproducible recomputation:** Derived aggregate table `model_feedback_aggregates` can be wiped and rebuilt deterministically from `message_feedback` at any time (matching Arena Elo's replayable design in `evaluationService.ts:26-29`).

---

## 4. Fusion Multi-Model Attribution Rules

Because Fusion outputs come from multiple models, blaming or praising every model equally creates noisy signals:

| Event | Credit / Penalty Allocation |
|---|---|
| **`+1` on clean Fusion synthesis** | `synthesizer`: **`1.0`**, each contributing `completed` proposer: **`0.5`**, `judge` (if ran): **`0.35`**. Failed/skipped proposers: **`0.0`**. |
| **`-1` with tag `bad_synthesis` or `lost_details`** | `synthesizer`: **`1.0`** penalty, proposers: **`0.0`** (do not punish good proposers for a bad merge!). |
| **`-1` with tag `ignored_image` / `wrong_fact`** | Only proposers that handled that subtask (e.g., `vision`) + `synthesizer`: **`0.5`** each. |
| **`-1` with generic thumbs-down (no tag)** | `synthesizer`: **`0.6`**, each contributing `completed` proposer: **`0.4`**. |
| **`partial_completed` / `synthesisFailed`** | Do **not** penalize completed proposers for synthesis outage; record operational reliability penalty against the failed deployment in the unified health store instead. |

*Same principle applies to Decision Mode:* `supervisor` owns planning/review failures (`wrong_model`, `bad_plan`), while the executing worker owns content/code quality ratings.

---

## 5. Privacy, Retention & Export Controls

1. **Local-first & per-user scoped:** Ratings remain strictly inside the user's local SQLite/PostgreSQL database; **zero external telemetry**.
2. **Private sessions excluded:** Never persist feedback rows from private/incognito sessions (enforced both client & server).
3. **Encrypted snapshots:** Keep existing AES-256-GCM AAD encryption on prompt/response snapshots (`evaluationService.ts:131-132`).
4. **Retention & deletion:** Deleting a user account cascades deletion of feedback & aggregates. Provide optional user toggle to store *routing attribution only* (zero prompt/response snapshot). Provide clean JSON export without API keys/secrets (existing `redactEvaluationObject` in `evaluationHarness.ts:198`).
5. **Opt-out toggle:** User setting *"Use my ratings to improve Auto & Decision routing"* (default: `on` locally; disabling resets `userFeedbackScore` weight to neutral `0.50`).

---

## 6. Bounded Contextual-Bandit Exploration (Optional Phase 2.5 — Safety Invariants)

Inspired by `LLMRouter` / `RouteLLM`, Auto Mode *may* later add conservative epsilon-greedy or Thompson-sampling exploration — **ONLY** under strict safety invariants:
1. **Default OFF** until user has `>= 30` rated Auto/Decision turns and explicitly opts in.
2. **Hard eligibility preserved:** Exploration **never** picks an unavailable model, a model lacking required modalities (`vision`/`audio_in`), a non-consented external media endpoint, or a **paid** model under ₹0-first mode!
3. **Bounded exploration rate:** Maximum `epsilon = 0.05` (5% of eligible low-risk turns), only among top-3 candidates within `0.15` score margin of the leader.
4. **Never explore** on `agent_task` / Workspace file-write turns or when the user explicitly pins a model.
5. **Transparent labeling:** Every exploratory choice sets `routingReason = 'bounded_exploration'` so users can inspect it in the Insight panel.

---

## 7. Evaluation Plan (Clearly Separating Offline Mocked vs Local vs Live)

Extends `backend/src/services/gateway/evaluationHarness.ts` (which already pins `promptfoo@0.128.0`, `MIT`):

| Tier | Cost | Tools / Runtime | What It Verifies | Gate Status |
|---|---|---|---|---|
| **Tier A: Deterministic Offline Unit & Contract Suite** | **₹0** | Node test runner (`node --import tsx --test` / `node --test`) + mocked streaming adapters | Tri-state capability rules; `zod` JSON parsing & repair for Auto/Decision/Fusion; `empty_output` failover; `allowExternalMedia` consent block; Bayesian smoothing math & Fusion attribution; lifecycle terminal transitions; orphan-run recovery | **Required CI / Stage 2 Gate** |
| **Tier B: Optional Local Promptfoo Regression Suite** | **₹0** | `npx promptfoo@0.128.0 eval --no-share` targeting deterministic JS provider stubs OR local **Ollama** models | Real end-to-end promptfoo assertions for 11 task categories, structured JSON validity, hallucination/regression checks, latency bands, Windows CLI compatibility | **Optional / Manual (zero cloud calls)** |
| **Tier C: Explicit Opt-In Live Provider Acceptance** | **User quota / opt-in only** | Real configured user keys (Gemini, OpenRouter free tier, etc.) + manual image/workspace checklist | Real multimodal image-to-code, real streaming TTFT, real 429/timeout failover, live Decision/Fusion comparison vs Manual baseline | **Never run automatically; strictly user-approved** |

*(Also verify existing `workTranslations.test.ts` status separately — do not weaken or skip failing tests.)*
