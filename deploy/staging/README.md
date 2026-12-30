# Staging Deployment Runbook (Zero-Cost Self-Hosted)

Uses socket-free defaults, Caddy automatic HTTPS, internal-only backend networking, persistent named volumes, and the repository's shipped Ed25519-signed / AES-256-GCM encrypted backup CLI (`backend/dist/cli/recoveryBackup.js`).

## 1. Prerequisites on Staging Host
- Linux ARM64/x86_64 VM (recommended: **Oracle Cloud Always Free Ampere A1**, 2 OCPU / 12 GB RAM, 200 GB block volume, 10 TB/mo egress) or existing workstation/mini-PC behind Cloudflare Tunnel.
- Docker Engine + Docker Compose v2 (`docker compose version`).
- DNS `A` record for `STAGING_DOMAIN` pointing to the host (requires operator confirmation before modifying DNS).
- Firewall allowing inbound TCP `80`, TCP/UDP `443` only (SSH restricted to operator IP + key auth). Never expose `3001` or `11434`.

## 2. Configure & Validate
```bash
cp deploy/staging/.env.staging.example deploy/staging/.env.staging
chmod 600 deploy/staging/.env.staging
# Fill STAGING_DOMAIN, ACME_EMAIL, BASE_URL, CORS_ORIGIN, JWT_SECRET, ENCRYPTION_KEY
node deploy/staging/staging-preflight.mjs deploy/staging/.env.staging deploy/staging/docker-compose.yml
```

## 3. Build / Pull & Start
```bash
# If building directly on the staging host:
docker build -t librewebui/libre-webui:v0.47.0 .

# Start without Ollama (recommended on <= 4 GB RAM hosts):
docker compose -f deploy/staging/docker-compose.yml --env-file deploy/staging/.env.staging up -d

# Or with local Ollama (hosts with >= 8 GB RAM):
docker compose -f deploy/staging/docker-compose.yml --env-file deploy/staging/.env.staging --profile ollama up -d
```

## 4. Verify Health & First-Run Admin
```bash
curl -fsS https://YOUR_STAGING_DOMAIN/api/health
curl -fsS https://YOUR_STAGING_DOMAIN/api/health/ready
```
Open `https://YOUR_STAGING_DOMAIN` immediately and register the **first** account (automatically promoted to `admin`; registration closes afterward when `ENABLE_SIGNUP=false`).

## 5. Encrypted Backup & Verified Restore
Reuse the shipped recovery scripts (`deploy/private/libre-webui-backup`, `deploy/private/libre-webui-restore`) or run `recoveryBackup.js` directly against `DATA_DIR` while quiesced:
```bash
# Generate backup keys once (store offline separately from backups)
openssl rand -hex 32 > backup-encryption.key
openssl genpkey -algorithm ed25519 -out backup-signing-private.pem
openssl pkey -in backup-signing-private.pem -pubout -out backup-signing-public.pem
chmod 600 backup-encryption.key backup-signing-private.pem

# Create, verify, and restore-verify archive
node backend/dist/cli/recoveryBackup.js create --offline --data-dir ./data \
  --output ./backup.lwb --encryption-key ./backup-encryption.key \
  --signing-private-key ./backup-signing-private.pem
node backend/dist/cli/recoveryBackup.js verify --archive ./backup.lwb \
  --encryption-key ./backup-encryption.key --signing-public-key ./backup-signing-public.pem
```

## 6. Rollback Procedure
1. Stop app traffic: `docker compose -f deploy/staging/docker-compose.yml stop libre-webui`
2. Restore the previous verified image tag/digest in `.env.staging` and restore the matching encrypted backup into a **new** volume using `deploy/private/libre-webui-restore`.
3. Run `node backend/dist/cli/recoveryInventory.js` against the restored data directory.
4. Start the stack and confirm `GET /api/health/ready` returns `200`.
