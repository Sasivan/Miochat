# New Repository Initialization & Setup Runbook (Stage 0 — S0C)

This runbook creates a clean, reproducible **Libre WebUI v0.47.0** workspace repository on your local workstation or Docker host without modifying the original `Sasivan/Mioai` repository or overwriting this Stage 0 documentation portal.

---

## 1. Prerequisites

- Git ≥ 2.34
- Node.js ≥ 22.22.0 (verified from upstream `package.json` `engines`) & npm ≥ 10
- Optional (for containerized dev / Work sandboxes): Docker Engine ≥ 24 & Docker Compose v2

---

## 2. Initialize the Clean Workspace Repository

```bash
# 1. Create a new empty directory (never inside Sasivan/Mioai)
mkdir ai-workspace && cd ai-workspace

# 2. Clone Libre WebUI directly and pin the verified Stage 0 release/commit
git clone https://github.com/libre-webui/libre-webui.git .
git remote rename origin upstream
git checkout -b main 686b7ee98f1830c1c61d3c714f832732411e38b5

# 3. Verify exact commit matches Stage 0 manifest
git rev-parse HEAD
# Expected: 686b7ee98f1830c1c61d3c714f832732411e38b5

# 4. Point 'origin' to your own NEW empty repository
git remote add origin https://github.com/<your-org>/<your-new-workspace>.git

# 5. Create the active development branch (never commit directly to main)
git checkout -b dev

# 6. Copy this Stage 0 docs/ and THIRD_PARTY_NOTICES.md into the new repo
# (Do NOT overwrite upstream's Apache-2.0 LICENSE file!)
```

---

## 3. Reproducible Dependency Installation

```bash
# Use npm ci to install exact locked versions from upstream package-lock.json
npm ci
```

Verify lockfile cleanliness:
```bash
git status
```

---

## 4. Environment Configuration (No Secrets in Git)

Copy upstream's `backend/.env.example` to `backend/.env` (development only):

```bash
cp backend/.env.example backend/.env
```

Generate a cryptographically strong `JWT_SECRET` (required ≥ 32 chars; Libre WebUI refuses startup if copied from an example):

```bash
openssl rand -hex 64
```

Key local development variables (keep credentials out of Git):
```env
NODE_ENV=development
PORT=3001
CORS_ORIGIN=http://localhost:5173
DATA_DIR=./data
SINGLE_USER_MODE=false
JWT_SECRET=<generated-64-byte-hex>
JWT_EXPIRES_IN=7d
# Optional existing Gemini key (server-side only, never in frontend/.env):
# GEMINI_API_KEY=<your-existing-key>
# NVIDIA_API_KEY= # Reserved for Stage 1 plugin
```

> **Note:** Keep `backend/.env` (development) separate from `.env.production` (production). Confirm both are ignored by `.gitignore`.

---

## 5. Local Development Startup (Unmodified Libre WebUI)

```bash
npm run dev
```

Expected local endpoints:
- Frontend UI: `http://localhost:5173`
- Backend API: `http://localhost:3001`
- Health Check: `http://localhost:3001/health` and `http://localhost:3001/health/live` (verified: `/api/health` returns `404`; `/health` returns `200 { success: true, status: "alive", version: "0.47.0" }` with `Cache-Control: no-store`)
- Hardened Socket-Free Dev Compose: `docs/setup/docker-compose.dev.no-socket.yml` (removes default `/var/run/docker.sock` mount and `group_add`)

---

## 6. Optional Docker Development Startup

### Standard Dev Compose (Important: Docker Socket Mounted Upstream!)
> **Security Note (Verified 2026-12-28):** Upstream `docker-compose.dev.yml` **mounts `${DOCKER_SOCKET:-/var/run/docker.sock}:/var/run/docker.sock` by default** for the `Work` container feature. Before running it, **remove that volume mount and `group_add` block** in a local override file unless you explicitly accept root-equivalent Docker host control.
```bash
docker compose -f docker-compose.dev.yml up --build
```

### Socket-Proxy Profile (Only If Testing Sandboxed "Work" Containers)
Read `docker-compose.socket-proxy.yml` carefully first: even a filtered socket proxy still represents root-equivalent host control via container creation.
```bash
docker compose -f docker-compose.socket-proxy.yml up -d
```

---

## 7. Stage 0 Verification Checklist (Run on Target Host)

Complete and record results in `docs/stages/STAGE_0_REPORT.md` to promote **S0C** from `PARTIAL` to `PASS`:

- [ ] `git rev-parse HEAD` equals `686b7ee98f1830c1c61d3c714f832732411e38b5` (`v0.47.0`).
- [ ] `npm ci` finishes cleanly with zero unintended lockfile edits.
- [ ] `npm run dev` (and/or `docker-compose.dev.yml`) starts cleanly with no fatal errors.
- [ ] First visit prompts creation of initial **Administrator** account; public signup remains closed by default.
- [ ] Sidebar, chat layout, composer, model picker, artifact panel, settings, and mobile responsive viewport render properly.
- [ ] Create a test conversation (using local Ollama or configured Gemini key if testing live inference), restart server, and confirm conversation persists in SQLite under `DATA_DIR=./data`.
- [ ] Confirm `LICENSE` (Apache-2.0) and `THIRD_PARTY_NOTICES.md` are intact and `backend/.env` is untracked (`git status`).
- [ ] Push `main` (clean `v0.47.0` tag baseline) and `dev` to your new `origin` repository.

---

## 8. Merging Future Upstream Releases

```bash
git fetch upstream --tags
git checkout main
git merge --ff-only v0.48.0   # Replace with reviewed target tag
git checkout dev
git merge --no-ff main        # Resolve only minimal isolated conflicts
npm ci && npm run test:package
```
