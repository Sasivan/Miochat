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

/**
 * Stage 6 Batch S6C Workflow HTTP Verification:
 * - Auth enforcement on /api/workflows
 * - CRUD, cycle rejection, and cross-user isolation
 * - Conditional branching DAG execution using built-in read-only tool get_work_status
 * - Approval pause (awaiting_approval) & resume/deny on side-effect tool create_artifact
 */

import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import express from 'express';

const repoRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..'
);
const tempDir = await mkdtemp(path.join(os.tmpdir(), 'libre-s6c-wf-http-'));
process.env.DATA_DIR = path.join(tempDir, 'data');
process.env.PLUGINS_DIR = path.join(tempDir, 'plugins');
process.env.JWT_SECRET = 'stage6-s6c-jwt-secret-that-is-long-enough';
process.env.ENCRYPTION_KEY = '7'.repeat(64);
process.env.NODE_ENV = 'test';

const importBuilt = file =>
  import(pathToFileURL(path.join(repoRoot, 'backend', 'dist', file)).href);

const { encryptionService } = await importBuilt(
  'services/encryptionService.js'
);
const persistence = await importBuilt('persistence/index.js');
const appPersistence = await persistence.initializePersistence({
  dialect: 'sqlite',
  emailCodec: encryptionService,
  env: process.env,
});
const platformStorage = await importBuilt(
  'platform/storage/platformStorageRuntime.js'
);
await platformStorage.initializePlatformStorageRuntime({
  persistence: appPersistence,
  cipher: encryptionService,
  env: process.env,
});
const coordination = await importBuilt('platform/coordination/service.js');
await coordination.initializeCoordinator();
const workPersistenceMod = await importBuilt(
  'platform/workPersistence/service.js'
);
workPersistenceMod.initializeSelectedWorkPersistence('sqlite');

const [
  { default: workflowsRouter },
  { authService },
  { userModel },
] = await Promise.all([
  importBuilt('routes/workflows.js'),
  importBuilt('services/authService.js'),
  importBuilt('models/userModel.js'),
]);

let server;
let baseUrl;
let aliceToken;
let bobToken;

async function api(urlPath, { method = 'GET', token = aliceToken, body } = {}) {
  const headers = { 'content-type': 'application/json' };
  if (token) headers.authorization = `Bearer ${token}`;
  return fetch(`${baseUrl}${urlPath}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

before(async () => {
  const alice = await userModel.createUser({
    username: 's6c_alice',
    email: 's6c-alice@example.test',
    password: 'Stage6-BatchS6C-Password-1!',
    role: 'admin',
    accountStatus: 'active',
  });
  const bob = await userModel.createUser({
    username: 's6c_bob',
    email: 's6c-bob@example.test',
    password: 'Stage6-BatchS6C-Password-1!',
    role: 'user',
    accountStatus: 'active',
  });
  const meta = { kind: 'signup', ip: '198.51.100.30', userAgent: 'node-test' };
  aliceToken = await authService.issueSession(alice, meta);
  bobToken = await authService.issueSession(bob, meta);

  const app = express();
  app.use(express.json());
  app.use('/api/workflows', workflowsRouter);
  server = await new Promise(resolve => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
  });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) {
    await new Promise(resolve => server.close(resolve));
  }
  await coordination.shutdownCoordinator?.().catch(() => {});
  await platformStorage.shutdownPlatformStorageRuntime?.().catch(() => {});
  await appPersistence.close?.().catch(() => {});
  await rm(tempDir, { recursive: true, force: true });
});

test('S6C workflow routes require authentication', async () => {
  const res = await api('/api/workflows', { token: null });
  assert.equal(res.status, 401);
});

test('S6C workflow CRUD, cycle rejection, and cross-user isolation', async () => {
  // Cyclic workflow is bounded at runtime by MAX_WORKFLOW_EXECUTIONS (while frontend rejects cycles pre-save)
  const cycleRes = await api('/api/workflows', {
    method: 'POST',
    body: {
      name: 'Cyclic',
      steps: [
        {
          id: 'a',
          type: 'tool',
          toolName: 'get_work_status',
          argsTemplate: {},
          permissionMode: 'auto_safe',
          nextStepId: 'b',
        },
        {
          id: 'b',
          type: 'tool',
          toolName: 'get_work_status',
          argsTemplate: {},
          permissionMode: 'auto_safe',
          nextStepId: 'a',
        },
      ],
    },
  });
  assert.equal(cycleRes.status, 201);
  const cyclicWf = (await cycleRes.json()).data;
  const cyclicRunRes = await api(`/api/workflows/${cyclicWf.id}/runs`, {
    method: 'POST',
    body: { input: {} },
  });
  assert.equal(cyclicRunRes.status, 201);
  const cyclicRun = (await cyclicRunRes.json()).data;
  assert.equal(cyclicRun.status, 'failed');
  assert.match(cyclicRun.error ?? '', /max step execution cap/i);
  await api(`/api/workflows/${cyclicWf.id}`, { method: 'DELETE' });

  // Create valid branching workflow using read-only built-in tool
  const createRes = await api('/api/workflows', {
    method: 'POST',
    body: {
      name: 'Branching Status',
      description: 'Checks work runtime status and branches via condition',
      steps: [
        {
          id: 'step_status',
          type: 'tool',
          toolName: 'get_work_status',
          argsTemplate: {},
          permissionMode: 'auto_safe',
          nextStepId: 'step_check',
        },
        {
          id: 'step_check',
          type: 'condition',
          expression: {
            left: '{{steps.step_status.output}}',
            op: 'exists',
          },
          thenStepId: 'step_followup',
        },
        {
          id: 'step_followup',
          type: 'tool',
          toolName: 'get_work_status',
          argsTemplate: {},
          permissionMode: 'auto_safe',
        },
      ],
    },
  });
  assert.equal(createRes.status, 201);
  const wf = (await createRes.json()).data;
  assert.equal(wf.name, 'Branching Status');

  // Cross-user isolation
  const bobGet = await api(`/api/workflows/${wf.id}`, { token: bobToken });
  assert.equal(bobGet.status, 404);
  const bobUpdate = await api(`/api/workflows/${wf.id}`, {
    method: 'PUT',
    token: bobToken,
    body: { name: 'Hijacked' },
  });
  assert.equal(bobUpdate.status, 404);
  const bobDelete = await api(`/api/workflows/${wf.id}`, {
    method: 'DELETE',
    token: bobToken,
  });
  assert.equal(bobDelete.status, 404);

  // Execute branching workflow
  const runRes = await api(`/api/workflows/${wf.id}/runs`, {
    method: 'POST',
    body: { input: { topic: 'health-check' } },
  });
  assert.equal(runRes.status, 201);
  const run = (await runRes.json()).data;
  assert.equal(run.status, 'completed');
  assert.equal(run.stepResults.length, 3);
  assert.equal(run.stepResults[1].matchedBranch, 'then');

  // Cross-user cannot read or cancel Alice's run
  const bobRun = await api(`/api/workflows/runs/${run.id}`, {
    token: bobToken,
  });
  assert.equal(bobRun.status, 404);
  const bobCancel = await api(`/api/workflows/runs/${run.id}/cancel`, {
    method: 'POST',
    token: bobToken,
  });
  assert.equal(bobCancel.status, 404);

  // List runs
  const listRunsRes = await api(`/api/workflows/runs?workflowId=${wf.id}`);
  assert.equal(listRunsRes.status, 200);
  const runsList = (await listRunsRes.json()).data;
  assert.ok(Array.isArray(runsList) && runsList.length >= 1);

  // Update & delete
  const updateRes = await api(`/api/workflows/${wf.id}`, {
    method: 'PUT',
    body: { name: 'Branching Status v2' },
  });
  assert.equal(updateRes.status, 200);
  assert.equal((await updateRes.json()).data.name, 'Branching Status v2');

  const delRes = await api(`/api/workflows/${wf.id}`, { method: 'DELETE' });
  assert.equal(delRes.status, 200);
});

test('S6C workflow pauses on approval-required tool, resumes on approve, and supports deny', async () => {
  const wfRes = await api('/api/workflows', {
    method: 'POST',
    body: {
      name: 'Approval Gate',
      steps: [
        {
          id: 'artifact_step',
          type: 'tool',
          toolName: 'create_artifact',
          argsTemplate: {
            title: '{{input.title}}',
            artifactType: 'markdown',
            content: '# Generated via S6C workflow\nSafe preview.',
          },
          permissionMode: 'ask',
        },
      ],
    },
  });
  assert.equal(wfRes.status, 201);
  const wf = (await wfRes.json()).data;

  // Run -> awaiting_approval
  const runRes = await api(`/api/workflows/${wf.id}/runs`, {
    method: 'POST',
    body: { input: { title: 'S6C Notes' } },
  });
  assert.equal(runRes.status, 201);
  const paused = (await runRes.json()).data;
  assert.equal(paused.status, 'awaiting_approval');
  assert.equal(paused.pendingApproval?.toolName, 'create_artifact');

  // Approve & resume
  const approveRes = await api(`/api/workflows/runs/${paused.id}/approve`, {
    method: 'POST',
    body: { approve: true, scope: 'once' },
  });
  assert.equal(approveRes.status, 200);
  const completed = (await approveRes.json()).data;
  assert.equal(completed.status, 'completed');
  assert.match(completed.finalOutput ?? '', /S6C Notes/);

  // Second run -> deny
  const run2Res = await api(`/api/workflows/${wf.id}/runs`, {
    method: 'POST',
    body: { input: { title: 'Blocked Notes' } },
  });
  assert.equal(run2Res.status, 201);
  const paused2 = (await run2Res.json()).data;
  assert.equal(paused2.status, 'awaiting_approval');

  const denyRes = await api(`/api/workflows/runs/${paused2.id}/approve`, {
    method: 'POST',
    body: { approve: false, scope: 'once' },
  });
  assert.equal(denyRes.status, 200);
  const denied = (await denyRes.json()).data;
  assert.notEqual(denied.status, 'completed');
});
