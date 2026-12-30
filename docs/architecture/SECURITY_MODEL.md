# Security Model (Stage 0 — Threat Boundaries & Hardening)

**Reference Baseline:** `libre-webui/libre-webui` `v0.47.0` (`SECURITY.md`, `backend/.env.example`, `docker-compose.socket-proxy.yml`)

---

## 1. Core Security Principles

1. **Zero Credential Exposure to Browser:** Provider keys (`GEMINI_API_KEY`, `NVIDIA_API_KEY`, plugin credentials) remain exclusively server-side. Frontend requests reference opaque plugin/slot IDs only.
2. **Least-Privilege Agent & Tool Execution:** Unrestricted host shell access is strictly forbidden. Any future side-effecting tool execution (file edits, shell, git, network egress) must pause for explicit human-in-the-loop approval via `toolApprovalService.ts`.
3. **No Implicit Docker Socket Access:** Confirmed directly from upstream `docker-compose.socket-proxy.yml`:
   > *"This narrows the API surface, but it is not a host-security boundary: container creation can request bind mounts or privileged settings and therefore remains root-equivalent Docker-host control."*
   Therefore, **do not mount `/var/run/docker.sock`** unless the operator explicitly accepts that trust boundary and enables the Work container feature.
4. **Environment Separation:** Local development (`.env`, `NODE_ENV=development`, `CORS_ORIGIN=http://localhost:5173`) and production (`.env.production`, HTTPS reverse proxy, locked CORS origins, `127.0.0.1` loopback bind behind proxy) remain strictly separated.
5. **Secrets Outside Git:** `.env`, `.env.local`, `data/`, SQLite databases, encryption keys, and key dumps must remain `.gitignore`d. Only placeholder `.env.example` files are committed.
6. **Zero Application Telemetry:** Preserves Libre WebUI's no-analytics, no-phone-home commitment.

---

## 2. Threat & Mitigation Matrix

| Threat | Surface | Upstream Protection (v0.47.0) | Stage 0+ Required Control |
| --- | --- | --- | --- |
| API key leakage in client bundle / devtools | Frontend & API responses | Server-side `pluginCredentialsService.ts`, `x-goog-api-key` / `Bearer` headers injected server-side | Redact secrets in error traces, logs, and Stage 2 routing diagnostics |
| Weak / leaked session signing secret | Auth (`JWT_SECRET`) | Server refuses startup if `JWT_SECRET` is too short or copied from an example file | Generate ≥32 random bytes (`openssl rand -hex 64`) per environment; keep outside Git |
| Unauthorized plugin / provider mutation | `/api/plugins` | Admin-only RBAC for install/upload/update/delete; standard users toggle activation only | Preserve RBAC on future Stage 2 key-pool & failover admin routes |
| Open public registration abuse | Auth / Signup | First account = Admin; subsequent public registration disabled by default | Keep closed unless explicitly configured by Admin |
| Host compromise via Docker socket | Work containers | `docker-compose.socket-proxy.yml` denies swarm/secrets/configs/plugins/build/commit; containers run non-root, read-only, dropped caps | Keep socket unmounted by default; prefer remote sandbox or gVisor/VM isolation for multi-tenant deployments |
| SSRF via custom OpenAI-compatible endpoints or web fetch | Provider plugins & web tools | `ipaddr.js`, `workEgressProxy.ts`, `test-webpage-fetch-security.mjs`, `test-provider-fetch.mjs` | Enforce private-IP egress blocking by default; allowlist `localhost` only for explicitly configured local Ollama/vLLM |
| XSS via rendered AI HTML / SVG artifacts | Artifact preview panel | `rehype-sanitize`, `frontend/src/artifact-runtime/` sandbox | Keep iframe sandboxing strict (`sandbox="allow-scripts"` without `allow-same-origin` for untrusted artifacts) |
| Malicious uploaded filenames / path traversal | File uploads | `multer` + `sanitize-filename` | Validate MIME allowlists, enforce size caps, store under opaque UUID keys |
| Plaintext secrets or RAG data at rest | Local disk (`DATA_DIR`) | AES-256-GCM encryption for chats/knowledge/credentials; no plaintext search index on disk | Back up `ENCRYPTION_KEY` separately from database backups |
| Unbounded token / quota drain via failover or fusion | Stage 2–3 router | Existing `routes/costs.ts` & rate limiting (`express-rate-limit`) | Cap retry/failover attempts (default ≤3), keep multi-model Fusion OFF by default, honor `AbortSignal` |

---

## 3. Supply-Chain & License Hygiene

- Pin upstream commits explicitly (`686b7ee98f1830c1c61d3c714f832732411e38b5` for `v0.47.0`).
- Review upstream `SECURITY.md` and `CHANGELOG.md` before merging future Libre WebUI tags.
- Reject packages with incompatible branding/commercial lock-in (`open-webui` license restriction >50 users) or missing licenses (`Sasivan/Mioai` — concepts only, zero verbatim code copy).
- Keep dependencies minimal; audit lockfile changes on every stage gate.

---

## 4. Stage 0 Security Checklist

- [x] No real API keys committed in repository or `.env.example`.
- [x] No API keys exposed in browser/client code.
- [x] No unrestricted agent execution enabled.
- [x] No Docker socket mounted by default.
- [x] Separate development and production configuration conventions documented.
- [x] Upstream Apache-2.0 license and security model preserved.
- [x] Unverified runtime controls (admin onboarding, HttpOnly cookie check, egress tests) deferred honestly to local/Docker Stage 0 completion.
