# Pre-Stage 3: Shared Intelligent Failover Report

## Implementation
- Extended `ProviderErrorCategory` and `classifyProviderError()` in `backend/src/services/gateway/contract.ts` with `context_overflow`, `unsupported_modality`, `unsupported_tool`, and `partial_stream`.
- Built `SharedFailoverEngine` and `classifyFailoverAction()` in `backend/src/services/gateway/failoverEngine.ts`.

## Error Handling Matrix
| Category | Action | Retry Same | Backup | Cooldown | Quarantine |
| --- | --- | --- | --- | --- | --- |
| `rate_limit` | `failover_backup` | No | Yes | Yes (`Retry-After` aware) | No |
| `quota` | `failover_backup` | No | Yes | Yes | No |
| `context_overflow` | `failover_higher_context` | No | Yes (larger context only) | No | No |
| `auth` | `quarantine_and_failover` | No | Yes (distinct credential) | Yes | Yes |
| `server` / `network` | `failover_backup` | No | Yes | Yes | No |
| `timeout` | `retry_same_deployment` | Yes (bounded) | Yes | Yes | No |
| `unsupported_modality` | `failover_compatible_modality` | No | Yes (capable only) | No | No |
| `unsupported_tool` | `failover_compatible_tools` | No | Yes (capable only) | No | No |
| `invalid_request` | `stop_no_retry` | No | No | No | No |
| `safety_blocked` | `stop_no_retry` | No | No | No | No |
| `partial_stream` (or partial output delivered) | `stop_preserve_partial` | No | No | No | No |
| `cancelled` | `stop_cancelled` | No | No | No | No |

## Guarantees
- Exponential backoff with injectable jitter, attempt timeout, global timeout, and no nested retry loops.
- Truthful attribution via `requestedDeploymentKey`, `actualDeploymentKey`, and `backupActivated`.
- Secret redaction tightened in `sanitizeErrorMessage()` (`sk-`, `nvapi-`, `AIza`, `ghp_`, `Bearer`).

## Verification Status
- Failover matrix, context-overflow skip, auth quarantine + distinct backup, invalid-request no-retry, partial-stream preservation, and secret redaction tests: **PASS**.


## Defect Resolution Update (`ORCA-P3-001`, `ORCA-P3-002`, `ORCA-P3-004`)
- Failover fallback history persists via `supervisor_role_fallbacks` table (SQLite + PostgreSQL migration 32).
- `ModelRolesPanel.tsx` provides ordered backup editing (add/remove/reorder), per-worker backup pools, and excludes unavailable deployments from candidate selectors.
- `createAuthorizedSupervisorInvoker()` enforces fail-closed provider availability, credential checks, and external-media consent on every attempted primary/backup deployment.
