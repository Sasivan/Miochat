# Pre-Stage 3: Security Hardening Report

## Vulnerabilities & Fixes
1. **`ORCA-SEC-001` (`ws` high-severity advisories `GHSA-8862-65x6-997w`, `GHSA-25qv-j4h4-x525`)** — **RESOLVED**
   - Upgraded `ws` to `^8.23.4` in root `package.json` (`dependencies` and `overrides`) and `backend/package.json`.
   - Updated `package-lock.json` via `npm install --package-lock-only` and installed `ws@8.23.4`.
   - Verified `npm ls ws` resolves all paths (`@kubernetes/client-node`, `isomorphic-ws`, `libre-webui-backend`, root) to `ws@8.23.4`.
   - Verified `npm audit --omit=dev --audit-level=high`: **`found 0 vulnerabilities`**.
2. **Wildcard CORS on authenticated SSE route** (`backend/src/routes/chat.ts`) — **RESOLVED**
   - Removed `res.setHeader('Access-Control-Allow-Origin', '*')` from `POST /api/chat/sessions/:sessionId/generate/stream`.
3. **API key redaction in error strings** (`backend/src/services/gateway/contract.ts`) — **STRENGTHENED**
   - Tightened `sanitizeErrorMessage()` regexes to redact `sk-`, `nvapi-`, `AIza`, and `ghp_` tokens down to 8+ suffix characters in addition to `Bearer` tokens and known secrets.
   - Confirmed opaque `credentialRefLabel` sanitization in `deploymentRegistry.ts` strips literal API keys (`sk-`, `AIza`, `nvapi-`, `ghp_`, `xox*-`) down to `account:configured`.
4. **Authentication, Rate Limiting, and Per-User Isolation**
   - All 14 new `/api/fusion/*` routes inherit `rateLimit` + `authenticate` middleware and scope execution reads/cancellations strictly to `actorId(req)`.
   - Verified cross-user isolation (`user-2` cannot read `user-1`'s execution record) in `scripts/test-pre-stage3-supervisor-failover-chat.mjs`.
5. **Global Capability Contracts**
   - All 14 new backend routes registered in `scripts/global-capability-contracts.json`.
   - `docs/46-GLOBAL_CAPABILITY_CONTRACTS.md` regenerated and verified (`5 / 5 PASS`).
6. **CSP Hygiene**
   - Replaced inline `style` timeline bar in `ChatProgressStatus.tsx` with SVG `<rect>` positioning.
7. **Secrets & Runtime Data**
   - No `.env*`, `/backend/data/`, `.encryption_key`, `.jwt_secret`, or `*.sqlite` files modified or exposed.


## Defect Resolution Update (`ORCA-P3-004`, `ORCA-P3-005`, `ORCA-P3-006`)
- **External media consent (`ORCA-P3-005`)**: `createAuthorizedSupervisorInvoker()` rejects non-local image transmission with HTTP `403` when `allowExternalMedia !== true`, and rejects text-only deployments with HTTP `422`. Frontend defaults consent unchecked and blocks send without explicit confirmation.
- **Untrusted worker output isolation (`ORCA-P3-006`)**: Worker outputs strip control bytes via `charCodeAt`, validate schema and max length, flag heuristic injection patterns (`override_instructions`, `role_spoof`, `tool_permission_escalation`, `evidence_tag_escape`), and wrap content in XML-escaped `<untrusted_worker_evidence>` tags.
- **Policy boundary note**: Text delimiters alone do not provide complete prompt-injection protection; tool permissions, ownership, external-media consent, and failover policy are enforced strictly outside model-generated output in application code.
- **Production dependency audit**: `npm audit --omit=dev --audit-level=high` reports `found 0 vulnerabilities` (`ws@8.23.4`).
