# Stage 2 Evaluation & Benchmark Report

**Module:** `backend/src/services/gateway/benchmark.ts`  
**Suite Version:** `2.0.0` (`BENCHMARK_SUITE_VERSION`)  
**Policy:** Repeatable, locally executable benchmarks; mock tests are strictly separated from real local and user-authorized live measurements.

## 1. Benchmark Suite v2.0.0 Coverage (10 Deterministic Cases)

| Case ID | Category | Required Capabilities | Validation Method |
| --- | --- | --- | --- |
| `general-concise-fact` | `general` | `text` | Non-empty response |
| `reasoning-multi-step` | `reasoning` | `text`, `reasoning` | Contains exact result `36` |
| `mathematics-exact-algebra` | `mathematics` | `text`, `reasoning` | Contains exact value `7` for `3x + 7 = 28` |
| `research-evidence-synthesis` | `research` | `text` | Compares SQLite vs PostgreSQL with tradeoff |
| `instruction-exact-format` | `instruction_following` | `text` | Exact string match `OK-READY` |
| `coding-ts-function` | `coding` | `text`, `coding` | Contains `add(` function signature |
| `structured-json-schema` | `structured_output` | `text`, `structured_output` | Valid JSON matching `{ ok: boolean, score: number }` |
| `tool-calling-dispatch` | `tool_calling` | `text`, `tools` | Non-empty `toolCalls` array |
| `long-context-needle` | `long_context` | `text` | Recalls `ALPHA-42` needle |
| `multimodal-vision-inspect` | `multimodal` | `text`, `vision` | Non-empty image inspection response |

## 2. Separation of Evidence Kinds
- `evidenceKind: 'mock'` — Contract verification only. Explicitly **rejected** by `ModelCapabilityIntelligenceService.recordBenchmarkResult()` so mock results never enter `benchmarkMeasured`.
- `evidenceKind: 'local'` — Locally executed open-weight models (e.g., Ollama / llama.cpp).
- `evidenceKind: 'live_authorized'` — Optional user-authorized live provider evaluations (never executed automatically).

Every `BenchmarkSummary` records `suiteVersion`, `evidenceKind`, `evaluatedAt`, `executed`, `skipped`, `passed`, `failed`, `timeoutCount`, `errorCount`, `successRate`, `schemaValidityRate`, `avgLatencyMs`, `totalPromptTokens`, `totalCompletionTokens`, `estimatedCostUsd` (`null` when pricing unknown), and `categoryBreakdown`.

User feedback (`userFeedback`) and observed runtime reliability (`observedRuntime`) remain completely separate planes in `ModelCapabilityIntelligenceService`.

## 3. Executed Benchmark Evidence (Stage 2)
- `scripts/test-stage2-intelligence-router-fusion.mjs` ran `runBenchmarkSuite()` with `evidenceKind: 'mock'`:
  - `suiteVersion`: `'2.0.0'`
  - `evidenceKind`: `'mock'`
  - Unsupported cases (e.g., `coding`, `vision`, `tools`, `structured_output`) were cleanly reported as `skipped_unsupported` (never fabricated).
  - `mathematics`, `research`, and `instruction_following` each achieved `passRate: 1` against the deterministic mock contract adapter.
- **Live external / local Ollama benchmarks:** **NOT RUN** in this container (Ollama daemon is not running and live external APIs are prohibited under the ₹0 zero-spend policy).
