# Provider Security Controls (Stage 1 — S1A–S1C)

**Implementations:**
- `backend/src/services/gateway/ssrfGuard.ts` (reuses upstream `ipaddr.js`, zero new dependencies)
- `backend/src/services/gateway/contract.ts` (`sanitizeErrorMessage`)
- `backend/src/services/gateway/adapters.ts` (`redirect: 'error'`, URL validation before every request/page fetch, header sanitization)
- Upstream `backend/src/utils/logRedaction.ts` (preserved and verified in S1A)

---

## 1. Secret Isolation & Redaction

- **Server-side only**: `GEMINI_API_KEY` and `NVIDIA_API_KEY` are referenced via `auth.secretRef` / `auth.key_env` and resolved exclusively inside backend runtime code. Never passed to frontend bundles, browser responses, WebSocket frames, or registry snapshots.
- **Error sanitization (`sanitizeErrorMessage`)**:
  - Replaces any exact known secret (length `>= 6`) with `[REDACTED]`.
  - Redacts common token shapes via regex: `AIza[0-9A-Za-z_-]{16,}`, `nvapi-[0-9A-Za-z_-]{12,}`, `Bearer <token>`, and `sk-[0-9A-Za-z_-]{16,}`.
  - Truncates error messages to 400 characters to prevent oversized upstream payload echoes.
- **Upstream build check**: Verified zero API key values present in `frontend/dist/`.

---

## 2. SSRF Protection & Upstream Gap Analysis

### Gap Found in Upstream `pluginValidation.ts`
Auditing `backend/src/utils/pluginValidation.ts` (lines 79–81) in Libre WebUI `v0.47.0` revealed:
```ts
export function isSafePluginEndpoint(endpoint: string): boolean {
  const url = new URL(endpoint);
  return url.protocol === 'https:' || url.protocol === 'http:';
}
```
This only validates the URL scheme and does **not** block cloud metadata hosts, link-local addresses, RFC1918 private networks, loopback addresses, or embedded credentials.

### Stage 1 Mitigation (`gateway/ssrfGuard.ts`)
`validateProviderUrl(rawUrl, options)` enforces:
1. **Valid URL syntax**; rejects malformed URLs with `SsrfValidationError`.
2. **No embedded credentials** (`username` / `password` forbidden).
3. **HTTPS required** by default (`http:` rejected unless `allowInsecureHttp: true` is explicitly set for a self-hosted deployment).
4. **Cloud metadata always blocked**: `metadata.google.internal`, `*.metadata.google.internal`, `metadata.goog`, `metadata`, `instance-data`.
5. **Link-local / metadata IPs always blocked** (even if listed in `allowedPrivateHosts`): `range === 'linkLocal'`, `169.254.169.254`, `169.254.170.2`.
6. **IPv4-mapped IPv6 normalization**: Unwraps `::ffff:x.x.x.x` via `ipaddr.js` before range checking so mapped addresses cannot bypass rules.
7. **Private/loopback/reserved ranges blocked by default**: `private`, `loopback`, `unspecified`, `uniqueLocal`, `carrierGradeNat`, `reserved`, `broadcast`, `multicast`, and hostname `localhost` — allowed only if explicitly named in `allowedPrivateHosts`.
8. **Validated per page**: Paginated discovery calls (e.g. Gemini `nextPageToken` page fetches) re-run `validateProviderUrl` on each page URL.

> **Residual Note (DNS Rebinding):** `validateProviderUrl` checks literal IPs and known metadata/loopback hostnames at URL validation time. If untrusted tenant-supplied URLs are ever exposed to standard users in a later stage, add DNS resolution pinning / egress-proxy enforcement in that stage.

---

## 3. Redirect Refusal & Custom Header Controls

- **Redirect refusal**: All adapter requests (`providerRequest` and streaming `globalThis.fetch`) pass `redirect: 'error'` so a compromised or misconfigured endpoint cannot bounce credentialed headers to an internal or third-party host.
- **Header allowlisting / blocklisting (`sanitizeCustomHeaders`)**:
  - Enforces strict header name syntax (`/^[a-zA-Z0-9-]+$/`).
  - Rejects CR/LF characters in header values (prevents CRLF header injection).
  - Blocks overriding privileged auth/routing/proxy headers: `host`, `cookie`, `set-cookie`, `authorization`, `x-goog-api-key`, `content-length`, `transfer-encoding`, `connection`, `keep-alive`, `proxy-authorization`, `x-forwarded-for`, `x-forwarded-host`, `x-forwarded-proto`, `x-real-ip`.

---

## 4. Timeout, Size Caps & Auth Boundaries

- Default request timeouts and cancellation via `AbortSignal` prevent runaway sockets and wasted quota.
- Non-streaming JSON responses enforce `MAX_JSON_BYTES` in `providerRequest`.
- Admin vs. Standard User RBAC and SQLite AES-256-GCM credential encryption from Libre WebUI `v0.47.0` remain unmodified.
