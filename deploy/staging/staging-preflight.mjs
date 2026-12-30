#!/usr/bin/env node
/**
 * Staging preflight validator (zero external dependencies).
 * Checks an env file and deploy/staging/docker-compose.yml before boot.
 * Never prints secret values.
 */
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const envPath = args[0] ?? path.resolve('deploy/staging/.env.staging');
const composePath = args[1] ?? path.resolve('deploy/staging/docker-compose.yml');

const errors = [];
const warnings = [];

const parseEnv = (content) => {
  const map = new Map();
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    map.set(key, val);
  }
  return map;
};

if (!fs.existsSync(envPath)) {
  errors.push(`Missing staging env file: ${envPath}`);
} else {
  const env = parseEnv(fs.readFileSync(envPath, 'utf8'));

  const isPlaceholder = (v) =>
    !v || /replace-with|changeme|example|your-|todo|xxx/i.test(v);

  // Secrets
  const jwt = env.get('JWT_SECRET') ?? '';
  if (isPlaceholder(jwt) || jwt.length < 64) {
    errors.push('JWT_SECRET must be a non-placeholder random string of at least 64 characters.');
  }
  const enc = env.get('ENCRYPTION_KEY') ?? '';
  if (isPlaceholder(enc) || !/^[0-9a-fA-F]{64}$/.test(enc)) {
    errors.push('ENCRYPTION_KEY must be a non-placeholder 64-character hex key.');
  }

  // Domain & HTTPS origins
  const domain = env.get('STAGING_DOMAIN') ?? '';
  if (!domain || /example\.com|localhost|127\.0\.0\.1/i.test(domain)) {
    warnings.push(`STAGING_DOMAIN looks like a placeholder or loopback address (${domain || 'unset'}).`);
  }
  const baseUrl = env.get('BASE_URL') ?? '';
  if (!baseUrl.startsWith('https://')) {
    errors.push('BASE_URL must use https:// for staging.');
  }
  const cors = env.get('CORS_ORIGIN') ?? '';
  if (!cors || cors.includes('*') || cors.split(',').some((o) => !o.trim().startsWith('https://'))) {
    errors.push('CORS_ORIGIN must list explicit https:// origin(s) with no wildcard.');
  }
  if ((env.get('TRUST_PROXY') ?? '') !== '1') {
    warnings.push('TRUST_PROXY should be set to "1" when running behind Caddy.');
  }

  // Signup & fail-closed defaults
  if ((env.get('ENABLE_SIGNUP') ?? 'false').toLowerCase() === 'true') {
    warnings.push('ENABLE_SIGNUP=true exposes public account creation on staging; keep false unless intended.');
  }
  if ((env.get('WORK_EXECUTION_ENABLED') ?? 'false').toLowerCase() === 'true') {
    const mode = env.get('WORK_ISOLATION_MODE') ?? 'disabled';
    if (!['socket-proxy', 'rootless-docker', 'gvisor', 'microvm-kata'].includes(mode)) {
      errors.push(`WORK_EXECUTION_ENABLED=true requires a valid WORK_ISOLATION_MODE (got "${mode}").`);
    }
  }
  if ((env.get('FUSION_ENABLED') ?? 'false').toLowerCase() === 'true') {
    warnings.push('FUSION_ENABLED=true allows opt-in multi-model fan-out (may incur provider quota costs).');
  }

  // Image tag pinning
  const image = env.get('LIBRE_WEBUI_IMAGE') ?? '';
  if (/:latest\s*$/.test(image)) {
    warnings.push('LIBRE_WEBUI_IMAGE uses :latest; pin a version tag or sha256 digest for repeatable rollbacks.');
  }
}

if (!fs.existsSync(composePath)) {
  errors.push(`Missing staging compose file: ${composePath}`);
} else {
  const composeRaw = fs.readFileSync(composePath, 'utf8');
  const compose = composeRaw
    .split(/\r?\n/)
    .filter((line) => !line.trimStart().startsWith('#'))
    .join('\n');
  if (/docker\.sock/.test(compose)) {
    errors.push('Staging Compose file must not mount /var/run/docker.sock.');
  }
  if (/privileged:\s*true/i.test(compose)) {
    errors.push('Staging Compose file must not run privileged containers.');
  }
  if (/^\s*-\s*['"]?(?:\d+\.\d+\.\d+\.\d+:)?\d+:3001(?:\/(?:tcp|udp))?['"]?\s*$/m.test(compose)) {
    errors.push('Staging Compose file must not publish backend port 3001 directly; proxy via Caddy.');
  }
  if (!/internal:\s*true/.test(compose)) {
    errors.push('Staging Compose file must isolate the backend on an internal Docker network.');
  }
  if (!/no-new-privileges:true/.test(compose)) {
    errors.push('Staging Compose file must enforce no-new-privileges:true.');
  }
  if (!/read_only:\s*true/.test(compose)) {
    errors.push('Staging Compose file must set read_only: true on libre-webui.');
  }
  if (!/cap_drop:\s*\r?\n\s*-\s*ALL/.test(compose)) {
    errors.push('Staging Compose file must drop ALL Linux capabilities.');
  }
}

const ok = errors.length === 0;
console.log(JSON.stringify({ ok, envPath, composePath, errors, warnings }, null, 2));
process.exit(ok ? 0 : 1);
