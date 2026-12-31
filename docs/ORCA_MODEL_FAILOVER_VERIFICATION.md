# ORCA Pre-Stage 3 Model Failover Verification

**Environment:** Linux container (`/app/applet`, Node `v22.24.0`, `GIT=NO`)
**External spend:** ₹0 (deterministic mock tests only)
**Stage 3 status:** NOT APPROVED

## Verified Deterministic Failover Behavior

`scripts/test-pre-stage3-supervisor-failover-chat.mjs` passed **7/7** (part of **94/94** combined backend suite PASS):

| Failure Scenario | Deterministic Backend Test | Live/UI Manual Test | Notes |
| --- | --- | --- | --- |
| Rate limit (`Retry-After` / cooldown) | ✓ PASS | ⊘ BLOCKED | Verified in `SharedFailoverEngine` test (`line 135`) |
| Authentication failure quarantine | ✓ PASS | ⊘ BLOCKED | Deployment quarantined; not endlessly retried |
| Context overflow / unsupported modality / partial stream | ✓ PASS | ⊘ BLOCKED | Error classification & failover covered in `line 135` |
| Supervisor primary → backup failover with checkpoint | ✓ PASS | ⊘ BLOCKED | Verified in `Decision Supervisor` test (`line 260`) |
| Single-worker failover without restarting siblings | ✓ PASS | ⊘ BLOCKED | Verified in `5-worker Fusion` test (`line 320`) |
| Secret/API key redaction in errors | ✓ PASS | ⊘ BLOCKED | `sanitizeErrorMessage()` tightened (`contract.ts`) |
| All backups exhausted truthfulness | ✓ PASS | ⊘ BLOCKED | `actualDeploymentKey` / `backupActivated` truthful |
| Failover history persists across app restart | ✗ FAIL | ✗ FAIL | `ORCA-P3-001`: `fallbackHistory` stored in `new Map()` (`modelRoles.ts:264`) |
| Prompt injection sanitization on worker outputs | ✗ FAIL | ✗ FAIL | `ORCA-P3-006`: no untrusted-data delimiting in `supervisor.ts` |
| Browser refresh / network interruption during live execution | ⊘ BLOCKED | ⊘ BLOCKED | Requires running server (`http://localhost:9990`) and browser UI |
