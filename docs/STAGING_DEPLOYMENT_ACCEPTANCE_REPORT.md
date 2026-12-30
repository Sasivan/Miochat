# Staging Deployment Acceptance Report

**Project:** Self-hosted AI Workspace, Libre WebUI `v0.47.0`  
**Pinned Commit:** `686b7ee98f1830c1c61d3c714f832732411e38b5`  
**Date:** 2026-12-30  
**Status:** **PARTIAL — Staging Bundle Prepared & Security/Backup Verified Locally; External Host Provisioning & Public Cutover Pending Operator Confirmation**

> **Honesty & Authorization Boundary Notice:** No cloud provider CLI (`docker`, `caddy`, `cloudflared`, `tailscale`, `flyctl`, `railway`, `render`, `gcloud`, `aws`, `az`, `ssh`, `scp`) and no external hosting credentials exist in this container. Zero paid resources, DNS records, external accounts, or public endpoints were created or modified. Actual spend incurred: **₹0**.

---

## 1. Selected Staging Infrastructure & Free-Tier Comparison

Researched live free-tier limits for stateful apps requiring **persistent SQLite WAL + local blob storage**, continuous availability (no data loss on sleep/restart), and HTTPS reverse proxy:

| Option | Cost | Compute & RAM | Persistent Storage | Sleep Policy | Egress / Bandwidth | Card / Constraints | Verdict |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **Oracle Cloud Always Free Ampere A1** *(Recommended)* | **₹0/mo** (Always Free) | `1,500 OCPU-hrs/mo` + `9,000 GB-hrs/mo` (e.g. **2 OCPU / 12 GB RAM** single VM) | **200 GB** Block Volume + 5 free backups + 20 GB Object Storage | **None** (always-on) | **10 TB/mo** outbound | Home region only; identity-verification card; occasional *"Out of host capacity"* | **SELECTED (Primary)** |
| **Existing Host + Cloudflare Tunnel** | **₹0/mo** | Existing PC / mini-PC / server | Existing local disk | Host uptime | Unlimited (tunnel free) | Requires domain on Cloudflare + local power/network | **SELECTED (Zero-cloud alt)** |
| **Google Cloud `e2-micro` Always Free** | **₹0/mo** (Always Free) | 2 shared vCPU / **1 GB RAM** | **30 GB** pd-standard | **None** (always-on) | 1 GB/mo non-US egress | Eligible US regions only; 1 GB RAM cannot run Ollama (needs swap + Node heap cap) | **Viable Fallback (minimal, no Ollama)** |
| **Fly.io Free Plan** | `$5/mo` recurring credit | Up to 3 × `shared-cpu-1x` (`256 MB` RAM) | Fly Volumes (`$0.15/GB/mo`, deducted from `$5` credit) | Optional auto-stop | Metered beyond credit | Card required; `256 MB` RAM is tight for Libre WebUI + PDF/media processing | **Not Recommended (tight RAM)** |
| **Render Free** | ₹0/mo | Shared free instance | **None (ephemeral only)** | Sleeps after **15 min** (~1 min cold start) | Free cap | Persistent disk paid-only; wipes SQLite & uploads on sleep/redeploy | **REJECTED** |
| **Koyeb Free** | ₹0/mo | `0.1 vCPU / 512 MB RAM` | **None (ephemeral 2 GB SSD)** | Deep sleep after **1 hr** | Free cap | Persistent NVMe volumes paid-only; wipes SQLite & uploads | **REJECTED** |
| **Hugging Face Spaces Free** | ₹0/mo | Free CPU (`2 vCPU / 16 GB RAM`) | **None (ephemeral 50 GB)** | Sleeps on idle | Free cap | Wipes local disk on restart/sleep; requires external DB/storage refactor | **REJECTED** |

**Why Oracle Cloud Always Free Ampere A1 is selected (primary) with existing hardware + Cloudflare Tunnel as zero-cloud alternative:** Both provide true persistent block storage, zero sleep data loss, sufficient RAM for Node.js + SQLite + Ghostscript/ImageMagick/ffmpeg (and small quantized Ollama models on 12 GB A1), HTTPS termination, and **₹0** recurring cost.

---

## 2. Deployment Architecture

```text
Internet (HTTPS :443, HTTP/3 :443/udp, ACME :80)
        │
        ▼
┌─────────────────────────────────────────┐
│  caddy (caddy:2.9-alpine)               │  ← edge + internal bridge
│  - Automatic Let's Encrypt TLS 1.2/1.3  │  ← 256m RAM, 0.5 CPU, cap_drop ALL + NET_BIND_SERVICE
│  - HSTS, nosniff, Referrer-Policy       │  ← Redacted JSON logs (strips Authorization/Cookie/Set-Cookie)
│  - max_size 52MB, SSE flush_interval -1 │  ← Preserves Express CSP on /api/artifacts/sandbox & previews
└────────────────────┬────────────────────┘
                     │  internal bridge (internal: true — NO published host port for :3001)
                     ▼
┌─────────────────────────────────────────┐
│  libre-webui (v0.47.0, non-root :1001)  │  ← read_only rootfs, cap_drop ALL, no-new-privileges
│  - Serves frontend/dist + /api + /ws    │  ← 1536m RAM, 1.5 CPU, 256 PIDs, tmpfs /tmp & /app/temp
│  - Socket-free (NO docker.sock mount)   │  ← WORK_EXECUTION_ENABLED=false, FUSION_ENABLED=false
│  - Volumes: libre_staging_data (SQLite  │
│             WAL + blobs), _temp         │
└────────────────────┬────────────────────┘
                     │  (optional: --profile ollama, hosts >= 8 GB RAM only)
                     ▼
┌─────────────────────────────────────────┐
│  ollama (internal only, no host port)   │  ← 6g RAM, 2 CPU, volume: ollama_staging_data
└─────────────────────────────────────────┘
```

### Files Prepared in This Repository (Reversible, Zero Secrets)
- `deploy/staging/docker-compose.yml` — socket-free, hardened Compose stack with Caddy, internal network, resource limits, health checks, JSON log rotation, persistent named volumes, and optional `ollama` profile.
- `deploy/staging/Caddyfile` — automatic Let's Encrypt HTTPS, HSTS, upload cap (`52MB` matching backend `50 MiB` media/archive limit + multipart overhead), SSE/WebSocket streaming, sandbox CSP preservation, and header-redacted JSON logs.
- `deploy/staging/.env.staging.example` — zero-secret staging environment template with secure defaults.
- `deploy/staging/staging-preflight.mjs` — zero-dependency pre-boot validator rejecting weak/placeholder secrets, wildcard/HTTP origins, `docker.sock` mounts, privileged containers, or published `:3001`.
- `deploy/staging/README.md` — concise operator runbook referencing shipped encrypted backup/restore tooling.

*(Existing `deploy/private/` templates, `docker-compose*.yml` files, and `plugins/nvidia.json` isolation were preserved unchanged.)*

---

## 3. Domain, HTTPS & Environment Configuration

| Variable | Staging Policy / Default | Purpose |
| --- | --- | --- |
| `LIBRE_WEBUI_IMAGE` | `librewebui/libre-webui:v0.47.0` | Pin exact version tag or immutable digest before promotion. |
| `STAGING_DOMAIN` / `ACME_EMAIL` | Operator-supplied | Public hostname and Let's Encrypt certificate email. |
| `BASE_URL` / `CORS_ORIGIN` | `https://<STAGING_DOMAIN>` | Exact HTTPS origin (no wildcard, no trailing slash). |
| `TRUST_PROXY` | `1` | Enables Express `req.secure` / `X-Forwarded-Host` behind Caddy. |
| `ENABLE_SIGNUP` | `false` | First registered account becomes `admin`; subsequent signups return `403`. |
| `JWT_SECRET` | `openssl rand -hex 64` | Required >=64-char secret (stored only in `0600` `.env.staging`). |
| `ENCRYPTION_KEY` | `openssl rand -hex 32` | Required 64-char hex AES-256-GCM key (**back up with DB**). |
| `BLOB_QUOTA_BYTES_PER_USER` | `1073741824` (1 GiB) | Per-user upload quota sized for free-tier block storage. |
| `WORK_EXECUTION_ENABLED` / `WORK_ISOLATION_MODE` | `false` / `disabled` | Fail-closed; no Docker socket mounted in default staging. |
| `FUSION_ENABLED` | `false` | Disabled by default (zero accidental multi-model API charges). |

---

## 4. Security Verification Results (Actually Executed)

Verified live against the compiled production build (`backend/dist/main.js`) with `NODE_ENV=production SERVE_FRONTEND=true TRUST_PROXY=1 BASE_URL=https://staging.example.com CORS_ORIGIN=https://staging.example.com` and automated security test suites.

| Security Control | Status | Evidence |
| --- | --- | --- |
| Staging preflight validator (`deploy/staging/staging-preflight.mjs`) | **PASS** | Rejected `.env.staging.example` placeholders (`exit 1`); accepted strong temp `.env.staging` + `deploy/staging/docker-compose.yml` (`ok: true`, `0` errors, `0` warnings). |
| HTTPS secure cookie protocol (`X-Forwarded-Proto: https`) | **PASS** | Signup with `x-libre-client: web` returned `Set-Cookie` with **`__Host-libre_session`**, **`HttpOnly`**, **`Secure`**, **`SameSite=Strict`**, header `X-Libre-Auth: 1`, and **`tokenReturnedForWebClient: false`** (no JWT exposed to JS). |
| CORS & origin restrictions | **PASS** | Untrusted `https://evil.attacker.test` returned **`403`** with **no** `Access-Control-Allow-Origin`; trusted `https://staging.example.com` returned **`200`** with exact origin header. |
| Rate limiting | **PASS** | Verified `RateLimit-Limit: 100`, `RateLimit-Remaining: 96` on `/api/auth/system-info` (plus `/api/preferences` `30/min`, `/api/chat` `60/min`). |
| Upload size & content validation | **PASS** | Valid `.txt` accepted (`202`); executable MZ `.exe` rejected (**`415`**); oversized `>10 MiB` document rejected (**`413`**). |
| Admin & auth endpoint protection | **PASS** | Unauthenticated `/api/system` returned **`401`**; admin returned **`200`**; second signup blocked (`403` from local acceptance test). |
| No direct Docker socket exposure | **PASS** | Live `GET /api/system` reported `docker.available: false`, `docker.socketMounted: false`; `staging-preflight.mjs` confirms zero `docker.sock` in `deploy/staging/docker-compose.yml`; all 6 default Compose files remain socket-free. |
| Artifact sandbox & CSP | **PASS** | `GET /api/artifacts/sandbox` returned `200` with `object-src 'none'`, `frame-ancestors`, `X-Content-Type-Options: nosniff`, and **no** `allow-popups`. Caddy preserves backend CSP headers on `/api/artifacts/sandbox*` and `/api/work/previews/*`. |
| SSRF protection (`/api/documents/fetch-url` + fetch suites) | **PASS** | Blocked `http://127.0.0.1:8080/api/health` (**`400`**), `http://169.254.169.254/latest/meta-data/` (**`400`**), and `file:///etc/passwd` (**`400`**). |
| Security regression suites (`test-webpage-fetch-security`, `test-provider-fetch`, `test-cors`, `test-authorization`, `test-artifact-sandbox`, `test-integrated-backup`) | **PASS** | **`51/51 PASS`** (`0` failed, `13.7s`). |
| Encrypted backup & clean restore drill (`recoveryBackup.js`) | **PASS** | Created Ed25519-signed, AES-256-GCM encrypted archive (`1,338,353 bytes`, `5` files) from real SQLite WAL + blob `DATA_DIR`. `create`, `verify`, `restore-apply`, and `restore-verify` all succeeded with `signatureVerified: true`, `ciphertextVerified: true`, `payloadVerified: true`, `restoreReady: true`, `blockers: []`. |
| Real TLS certificate issuance on public domain | **NOT TESTED** | Requires public domain + DNS record + running Caddy on target host (pending operator confirmation). |
| `docker compose config` YAML render check | **BLOCKED (env)** | `docker` CLI is absent in this container (`MISSING:docker`). |

---

## 5. Feature & Live vs Mocked Verification Matrix

| Capability | Verification Mode | Status |
| --- | --- | --- |
| Startup, health probes (`/api/health`, `/live`, `/ready`, `/deep`) | Live local production build | **PASS** (see `LOCAL_DEPLOYMENT_ACCEPTANCE_REPORT.md`) |
| Login, cookie session, admin RBAC, closed signup | Live local production build + HTTPS proxy simulation | **PASS** |
| File uploads, validation, persistence across restart | Live local production build + encrypted backup/restore drill | **PASS** |
| Custom Agent creation & persistence | Live local production build + unmocked Chromium | **PASS** (LLM run **BLOCKED** — Ollama absent) |
| Unified Tool Registry & audit trail (14 tools) | Live local production build | **PASS** |
| Workflow DAG execution, restart persistence & browser approval | Live local production build + unmocked Chromium | **PASS** (escaped output, `0` alerts) |
| Artifact sandbox & CSP headers | Live local production build + `51/51` security suites | **PASS** |
| Mobile `375×812` access (`0px` overflow) | Live unmocked Chromium | **PASS** |
| Restart & encrypted backup/restore recovery | Live local production build + `recoveryBackup.js` CLI | **PASS** |
| Live LLM chat streaming / cancellation / embeddings | **None available** (Ollama & cloud keys absent) | **BLOCKED (env)** |
| External MCP servers (live network) | Not provisioned | **NOT TESTED** |
| Optional binaries (`tesseract`, `whisper.cpp`, `promptfoo`) | Absent in container (`ghostscript`, `imagemagick`, `ffmpeg`, `ffprobe` present) | **BLOCKED (env)** |
| Public staging deployment on external host | No hosting credentials / DNS / CLI in container | **PENDING CONFIRMATION** |

---

## 6. Cost Record

| Item | Planned Cost | Actual Cost Incurred |
| --- | --- | --- |
| Staging infrastructure (Oracle Cloud Always Free A1 or local + Cloudflare Tunnel) | **₹0/mo** | **₹0** |
| TLS certificates (Let's Encrypt via Caddy) | **₹0/mo** | **₹0** |
| Backups (local disk + shipped encrypted CLI; optional OCI 20 GB Object Storage) | **₹0/mo** | **₹0** |
| External LLM / paid APIs | **₹0** (Ollama / opt-in user keys only) | **₹0** |

---

## 7. Deployment Steps (Run on Target Staging Host)

1. Provision an **Oracle Cloud Always Free Ampere A1** VM (`2 OCPU / 12 GB RAM`, `Ubuntu 24.04 ARM64`, firewall ports `80/tcp`, `443/tcp`, `443/udp`, restricted SSH `22/tcp`).
2. Clone this repository onto the host, copy `deploy/staging/.env.staging.example` → `deploy/staging/.env.staging` (`chmod 0600`), and populate `STAGING_DOMAIN`, `ACME_EMAIL`, `BASE_URL`, `CORS_ORIGIN`, `JWT_SECRET`, and `ENCRYPTION_KEY`.
3. Validate before launch:
   `node deploy/staging/staging-preflight.mjs deploy/staging/.env.staging deploy/staging/docker-compose.yml`
4. Build the image locally on the host (zero registry fees):
   `docker build -t librewebui/libre-webui:v0.47.0 .`
5. Launch the stack (add `--profile ollama` if using local inference on the 12 GB VM):
   `docker compose -f deploy/staging/docker-compose.yml --env-file deploy/staging/.env.staging up -d`
6. Confirm health (`https://<STAGING_DOMAIN>/api/health/ready`), register the first `admin` account immediately, and run one smoke test for Ollama chat streaming, embeddings, and `npm run recovery:backup`.
7. Schedule daily encrypted backups using `deploy/private/libre-webui-backup.timer` (adapted to `deploy/staging/docker-compose.yml`).

### Rollback & Recovery Procedure
1. Stop app traffic: `docker compose -f deploy/staging/docker-compose.yml stop libre-webui`
2. Pin the previous verified image tag/digest in `deploy/staging/.env.staging`.
3. Restore the matching `.lwb` encrypted backup into a **new** volume using `deploy/private/libre-webui-restore` (or `node backend/dist/cli/recoveryBackup.js restore-apply` + `restore-verify`).
4. Start the stack and confirm `GET /api/health/ready` returns `200` and login/data integrity succeed.

---

## 8. Remaining Limitations

1. **No external staging host provisioned from this container:** Docker, Caddy, SSH, and cloud CLIs/credentials are absent here.
2. **Live TLS & `docker compose config` pending target host:** Both must be verified on the actual staging VM before inviting users.
3. **No live Ollama / LLM / embeddings / MCP in this container:** Must be smoke-tested on the staging host after launch.
4. **2 dev-only npm advisories remain** (`minimatch`, `tar` — zero runtime `--omit=dev` advisories).
5. **Minor polish item:** `/api/ollama/models` returns `500` (with stderr stack trace) when Ollama is unreachable rather than a quiet `503`/empty list.

---

## 9. Actions Requiring Your Explicit Confirmation Before Execution

Per Section 8 authorization boundaries, I have **stopped** before performing any externally visible or irreversible action. To complete live staging cutover, please confirm which target you want and explicitly authorize the specific external actions:

1. **Hosting target:** **Oracle Cloud Always Free Ampere A1** (recommended ₹0 VM), **existing workstation/server + Cloudflare Tunnel** (₹0, no open ports), or **Google Cloud `e2-micro`** (₹0, 1 GB RAM, no Ollama).
2. **DNS & public routing:** Creating/updating the DNS `A` record for your chosen staging hostname (e.g. `staging.<your-domain>`) and exposing TCP `80` / TCP+UDP `443` publicly for Let's Encrypt HTTPS.
3. **External credentials & admin setup:** Supplying target host SSH/deployment access (outside this chat) and completing initial admin account registration once online.
