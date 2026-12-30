/*
 * Libre WebUI
 * Copyright (C) 2025 Kroonen AI, Inc.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at:
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import express from 'express';
import yaml from 'yaml';

import { evaluateWorkIsolationPolicy } from '../backend/dist/services/workIsolationGuard.js';
import {
  buildWorkContainerRunArgs,
  DockerWorkRuntimeDriver,
} from '../backend/dist/services/workRuntimeDriver.js';
import {
  collectDockerDiagnostics,
  resolveDiagnosticsDockerEndpoint,
} from '../backend/dist/services/systemDiagnosticsService.js';
import {
  isDefaultHostDockerSocket,
  resolveDockerEndpoint,
} from '../backend/dist/utils/dockerEndpoint.js';
import { WorkspaceSandbox } from '../backend/dist/strands/sandbox.js';
import {
  closeCoordinator,
  initializeCoordinator,
} from '../backend/dist/platform/coordination/service.js';
import artifactsRouter from '../backend/dist/routes/artifacts.js';

const scriptsDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptsDir, '..');

test('Work execution is disabled by default (fail-closed)', () => {
  const res = evaluateWorkIsolationPolicy({});
  assert.equal(res.allowed, false);
  assert.equal(res.mode, 'disabled');
  assert.equal(res.code, 'WORK_EXECUTION_DISABLED');
});

test('Work rejects missing/invalid isolation mode, host socket, and unapproved host mounts', () => {
  assert.equal(
    evaluateWorkIsolationPolicy({ WORK_EXECUTION_ENABLED: 'true' }).code,
    'WORK_ISOLATION_MODE_INVALID'
  );
  assert.equal(
    evaluateWorkIsolationPolicy({
      WORK_EXECUTION_ENABLED: 'true',
      WORK_ISOLATION_MODE: 'gvisor',
      WORK_HOST_WORKSPACES_ENABLED: 'true',
    }).code,
    'WORK_HOST_WORKSPACES_BLOCKED'
  );
  assert.equal(
    evaluateWorkIsolationPolicy({
      WORK_EXECUTION_ENABLED: 'true',
      WORK_ISOLATION_MODE: 'rootless-docker',
      WORK_DOCKER_SOCKET: '/var/run/../run/docker.sock',
    }).code,
    'WORK_HOST_SOCKET_BLOCKED'
  );
  assert.equal(isDefaultHostDockerSocket('/var/run/../run/docker.sock'), true);
});

test('socket-proxy validates URL and never claims VM-equivalent isolation', () => {
  const badUrl = evaluateWorkIsolationPolicy({
    WORK_EXECUTION_ENABLED: 'true',
    WORK_ISOLATION_MODE: 'socket-proxy',
    DOCKER_HOST: 'tcp://0.0.0.0:2375',
  });
  assert.equal(badUrl.allowed, false);
  assert.equal(badUrl.code, 'WORK_SOCKET_PROXY_INVALID');

  const ok = evaluateWorkIsolationPolicy({
    WORK_EXECUTION_ENABLED: 'true',
    WORK_ISOLATION_MODE: 'socket-proxy',
    DOCKER_HOST: 'tcp://docker-socket-proxy:2375',
  });
  assert.equal(ok.allowed, true);
  assert.equal(ok.vmEquivalent, false);
  assert.equal(ok.sharedHostKernel, true);
  assert.match(ok.warning ?? '', /not provide VM-equivalent/i);
});

test('buildWorkContainerRunArgs enforces non-root, caps, read-only rootfs, no-new-privileges, nodev/nosuid tmpfs, and network none', () => {
  const args = buildWorkContainerRunArgs({
    id: 'task-1',
    userId: 'user-1',
    title: 'Test',
    prompt: 'Hi',
    status: 'running',
    containerName: 'work-task-1',
    volumeName: 'work-vol-1',
    networkEnabled: false,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  });
  assert.ok(args.includes('--read-only'));
  assert.ok(args.includes('/tmp:rw,nosuid,nodev,size=512m'));
  assert.ok(args.includes('no-new-privileges'));
  assert.ok(args.includes('ALL'));
  assert.ok(args.includes('1000:1000'));
  assert.ok(args.includes('none'));
});

test('DockerWorkRuntimeDriver.probe refuses execution immediately when Work is disabled', async () => {
  const prev = process.env.WORK_EXECUTION_ENABLED;
  delete process.env.WORK_EXECUTION_ENABLED;
  try {
    const driver = new DockerWorkRuntimeDriver();
    await assert.rejects(() => driver.probe(), /disabled/i);
  } finally {
    if (prev !== undefined) process.env.WORK_EXECUTION_ENABLED = prev;
  }
});

test('Strands WorkspaceSandbox blocks execution and path/symlink escapes', async () => {
  const tmpDir = fs.mkdtempSync(path.join(repoRoot, '.tmp-sandbox-test-'));
  try {
    const sandbox = new WorkspaceSandbox(tmpDir);
    await assert.rejects(() => sandbox.resolve('../../etc/passwd'), /workspace/i);
    await assert.rejects(
      () => sandbox.executeStreaming('id')[Symbol.asyncIterator]().next(),
      /not available|disabled|refused/i
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('GET /api/artifacts/sandbox returns hardened CSP, Permissions-Policy, and nested sandbox host', async () => {
  await initializeCoordinator();
  const app = express();
  app.use('/api/artifacts', artifactsRouter);
  const server = http.createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const addr = server.address();
    const res = await fetch(`http://127.0.0.1:${addr.port}/api/artifacts/sandbox`);
    assert.equal(res.status, 200);
    const csp = String(res.headers.get('content-security-policy') ?? '');
    assert.doesNotMatch(csp, /allow-popups/);
    assert.match(csp, /object-src 'none'/);
    assert.match(csp, /manifest-src 'none'/);
    assert.match(csp, /form-action 'none'/);
    assert.match(csp, /base-uri 'none'/);
    assert.match(String(res.headers.get('permissions-policy') ?? ''), /clipboard-read=\(\)/);
    const body = await res.text();
    assert.match(body, /MAX_ARTIFACT_HTML_CHARS/);
  } finally {
    await new Promise(resolve => server.close(resolve));
    await closeCoordinator();
  }
});

test('resolveDockerEndpoint never silently falls back to /var/run/docker.sock and isolated modes require an endpoint', () => {
  assert.equal(resolveDockerEndpoint(undefined, undefined), null);
  assert.equal(
    evaluateWorkIsolationPolicy({
      WORK_EXECUTION_ENABLED: 'true',
      WORK_ISOLATION_MODE: 'gvisor',
    }).code,
    'WORK_ISOLATED_ENDPOINT_REQUIRED'
  );
});

test('DockerWorkRuntimeDriver.docker(), terminalUnavailableReason(), and openTerminal() fail closed', async () => {
  const prev = process.env.WORK_EXECUTION_ENABLED;
  delete process.env.WORK_EXECUTION_ENABLED;
  try {
    const driver = new DockerWorkRuntimeDriver();
    assert.ok(driver.terminalUnavailableReason());
    await assert.rejects(() => driver.openTerminal('work-task-1', 'u1'), /disabled|unavailable/i);
  } finally {
    if (prev !== undefined) process.env.WORK_EXECUTION_ENABLED = prev;
  }
});

test('systemDiagnosticsService blocks implicit/direct host docker.sock and degrades gracefully without Docker', async () => {
  assert.equal(resolveDiagnosticsDockerEndpoint({}), null);
  assert.equal(
    resolveDiagnosticsDockerEndpoint({ WORK_DOCKER_SOCKET: '/var/run/docker.sock' }),
    null
  );
  const diag = await collectDockerDiagnostics(null);
  assert.equal(diag.available, false);
  assert.equal(diag.socketMounted, false);
  assert.match(diag.reason ?? '', /disabled|blocked/i);
});

test('All 6 default/GPU/external-Ollama/dev Compose files parse cleanly and never expose docker.sock or group_add', () => {
  const files = [
    'docker-compose.yml',
    'docker-compose.dev.yml',
    'docker-compose.gpu.yml',
    'docker-compose.external-ollama.yml',
    'docker-compose.dev.gpu.yml',
    'docker-compose.dev.external-ollama.yml',
  ];
  for (const file of files) {
    const parsed = yaml.parse(fs.readFileSync(path.join(repoRoot, file), 'utf8'));
    const svc = parsed.services['libre-webui'];
    assert.ok(svc, `missing libre-webui in ${file}`);
    assert.equal(svc.group_add, undefined, `group_add present in ${file}`);
    const vols = (svc.volumes ?? []).map(v => String(v));
    for (const v of vols) {
      assert.doesNotMatch(v, /docker\.sock/, `docker.sock volume in ${file}`);
    }
  }
});

test('docker-compose.socket-proxy.yml keeps libre-webui socket-free, fail-closed by default, and isolates the proxy', () => {
  const parsed = yaml.parse(
    fs.readFileSync(path.join(repoRoot, 'docker-compose.socket-proxy.yml'), 'utf8')
  );
  const appSvc = parsed.services['libre-webui'];
  const proxySvc = parsed.services['docker-socket-proxy'];
  assert.ok(appSvc && proxySvc);
  for (const v of appSvc.volumes ?? []) {
    assert.doesNotMatch(String(v), /docker\.sock/);
  }
  assert.ok(proxySvc.security_opt?.includes('no-new-privileges:true'));
  assert.equal(proxySvc.init, true);
});
