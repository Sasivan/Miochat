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
 * Stage 6 Batch S6A Backend Route & Service Verification:
 * - Auth enforcement and Gateway Intelligence endpoints (/api/decisions/capabilities, /route, /route/fallback)
 * - Local multimodal processing endpoints (/api/documents/processing/capabilities, /document, /jobs/:id, /cancel)
 * - Evaluation harness endpoints (/api/evaluations/harness/* including live_provider fail-closed rejection)
 * - Opt-in Multi-Model Fusion routes (disabled by default 403) + FusionOrchestrationService 2-step flow
 */

import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import express from 'express';

const repoRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..'
);
const tempDir = await mkdtemp(path.join(os.tmpdir(), 'libre-s6a-routes-'));
process.env.DATA_DIR = path.join(tempDir, 'data');
process.env.PLUGINS_DIR = path.join(tempDir, 'plugins');
process.env.JWT_SECRET = 'stage6-s6a-jwt-secret-that-is-long-enough';
process.env.ENCRYPTION_KEY = '6'.repeat(64);
delete process.env.FUSION_ENABLED;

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

const [
  { default: decisionsRoutes },
  { default: documentsRoutes },
  { default: evaluationsRoutes },
  { default: fusionRoutes },
  { authService },
  { userModel },
  gateway,
] = await Promise.all([
  importBuilt('routes/decisions.js'),
  importBuilt('routes/documents.js'),
  importBuilt('routes/evaluations.js'),
  importBuilt('routes/fusion.js'),
  importBuilt('services/authService.js'),
  importBuilt('models/userModel.js'),
  importBuilt('services/gateway/index.js'),
]);

const alice = await userModel.createUser({
  username: 's6a_alice',
  email: 's6a-alice@example.test',
  password: 'Stage6-BatchS6A-Password-1!',
  role: 'admin',
  accountStatus: 'active',
});
const bob = await userModel.createUser({
  username: 's6a_bob',
  email: 's6a-bob@example.test',
  password: 'Stage6-BatchS6A-Password-1!',
  role: 'user',
  accountStatus: 'active',
});

const meta = { kind: 'signup', ip: '198.51.100.20', userAgent: 'node-test' };
const aliceToken = await authService.issueSession(alice, meta);
const bobToken = await authService.issueSession(bob, meta);

const app = express();
app.use(express.json());
app.use('/api/decisions', decisionsRoutes);
app.use('/api/documents', documentsRoutes);
app.use('/api/evaluations', evaluationsRoutes);
app.use('/api/fusion', fusionRoutes);

const server = await new Promise(resolve => {
  const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
});
const base = `http://127.0.0.1:${server.address().port}`;

const api = (
  urlPath,
  { token = aliceToken, method = 'GET', body, headers } = {}
) =>
  fetch(`${base}${urlPath}`, {
    method,
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(body !== undefined && !(body instanceof FormData)
        ? { 'content-type': 'application/json' }
        : {}),
      ...(headers ?? {}),
    },
    body:
      body === undefined
        ? undefined
        : body instanceof FormData
          ? body
          : JSON.stringify(body),
  });

test.after(async () => {
  await new Promise(resolve => server.close(resolve));
  await coordination.shutdownCoordinator?.();
  await appPersistence.close?.();
  await rm(tempDir, { recursive: true, force: true });
});

test('S6A Gateway Intelligence routes enforce auth and routing semantics', async () => {
  const unauthRes = await api('/api/decisions/capabilities', { token: null });
  assert.equal(unauthRes.status, 401);

  const capsRes = await api('/api/decisions/capabilities');
  assert.equal(capsRes.status, 200);
  const capsJson = await capsRes.json();
  assert.equal(capsJson.success, true);
  assert.ok(Array.isArray(capsJson.data.records));
  assert.equal(typeof capsJson.data.total, 'number');

  const invalidModeRes = await api('/api/decisions/route', {
    method: 'POST',
    body: { mode: 'invalid-mode' },
  });
  assert.equal(invalidModeRes.status, 400);

  const manualRes = await api('/api/decisions/route', {
    method: 'POST',
    body: {
      mode: 'manual',
      selectedModelKey: 'ollama:llama3.2:3b',
      taskCategory: 'coding',
      requiredCapabilities: ['text'],
    },
  });
  assert.equal(manualRes.status, 200);
  const manualData = (await manualRes.json()).data;
  assert.equal(manualData.mode, 'manual');
  assert.equal(manualData.substituted, false);
  assert.equal(manualData.selectedKey, 'ollama:llama3.2:3b');

  const missingSessionRes = await api('/api/decisions/route', {
    method: 'POST',
    body: { sessionId: 'does-not-exist', mode: 'manual' },
  });
  assert.equal(missingSessionRes.status, 404);

  const fallbackRes = await api('/api/decisions/route/fallback', {
    method: 'POST',
    body: {
      failedModelKey: 'ollama:llama3.2:3b',
      mode: 'manual',
      errorCategory: 'rate_limit',
      retryable: true,
    },
  });
  assert.equal(fallbackRes.status, 200);
  const fallbackData = (await fallbackRes.json()).data;
  assert.equal(fallbackData.allowFallback, false);
});

test('S6A Multimodal processing routes support async queue, polling, and cross-user isolation', async () => {
  const capsRes = await api('/api/documents/processing/capabilities');
  assert.equal(capsRes.status, 200);
  const capsData = (await capsRes.json()).data;
  assert.ok(capsData.document && 'tesseract' in capsData.document);
  assert.ok(capsData.media && 'whisperCpp' in capsData.media);

  const form = new FormData();
  form.append(
    'file',
    new Blob(['Line one of S6A local processing check.\n\nLine two detail.'], {
      type: 'text/plain',
    }),
    's6a-local-doc.txt'
  );
  const enqueueRes = await api('/api/documents/processing/document', {
    method: 'POST',
    body: form,
  });
  assert.equal(enqueueRes.status, 202);
  const queued = (await enqueueRes.json()).data;
  assert.ok(queued.id);

  // Another user must receive 404 on poll and cancel
  const bobPollRes = await api(`/api/documents/processing/jobs/${queued.id}`, {
    token: bobToken,
  });
  assert.equal(bobPollRes.status, 404);
  const bobCancelRes = await api(
    `/api/documents/processing/jobs/${queued.id}/cancel`,
    { token: bobToken, method: 'POST' }
  );
  assert.equal(bobCancelRes.status, 404);

  // Poll until completed
  let finished = queued;
  for (let i = 0; i < 25 && finished.status !== 'completed'; i += 1) {
    await new Promise(resolve => setTimeout(resolve, 40));
    const pollRes = await api(`/api/documents/processing/jobs/${queued.id}`);
    assert.equal(pollRes.status, 200);
    finished = (await pollRes.json()).data;
  }
  assert.equal(finished.status, 'completed');
  assert.equal(finished.result.document.filename, 's6a-local-doc.txt');
  assert.ok(Array.isArray(finished.result.chunks));
  assert.ok(finished.result.chunks.length >= 1);

  const missingJobRes = await api('/api/documents/processing/jobs/nonexistent');
  assert.equal(missingJobRes.status, 404);
});

test('S6A Evaluation Harness routes enforce offline simulated mode and compare baselines', async () => {
  const cliRes = await api('/api/evaluations/harness/cli');
  assert.equal(cliRes.status, 200);
  const cliData = (await cliRes.json()).data;
  assert.equal(typeof cliData.available, 'boolean');
  assert.equal(cliData.requiredForApp, false);

  const fixturesRes = await api('/api/evaluations/harness/fixtures');
  assert.equal(fixturesRes.status, 200);
  const fixturesData = (await fixturesRes.json()).data;
  assert.ok(fixturesData.totalCases > 0);

  // live_provider is fail-closed disabled on this endpoint
  const liveRejected = await api('/api/evaluations/harness/run', {
    method: 'POST',
    body: { executionMode: 'live_provider' },
  });
  assert.equal(liveRejected.status, 400);

  const run1Res = await api('/api/evaluations/harness/run', {
    method: 'POST',
    body: {
      providerId: 'ollama',
      modelId: 'llama3.2:3b',
      executionMode: 'simulated',
    },
  });
  assert.equal(run1Res.status, 201);
  const run1 = (await run1Res.json()).data;
  assert.equal(run1.provenance.simulated, true);

  const run2Res = await api('/api/evaluations/harness/run', {
    method: 'POST',
    body: {
      providerId: 'openai',
      modelId: 'gpt-4o-mini',
      executionMode: 'simulated',
    },
  });
  assert.equal(run2Res.status, 201);
  const run2 = (await run2Res.json()).data;

  const pinRes = await api('/api/evaluations/harness/baselines/prod', {
    method: 'PUT',
    body: { runId: run1.runId },
  });
  assert.equal(pinRes.status, 200);
  assert.equal((await pinRes.json()).data.runId, run1.runId);

  const cmpRes = await api('/api/evaluations/harness/compare', {
    method: 'POST',
    body: { baselineRunId: run1.runId, candidateRunId: run2.runId },
  });
  assert.equal(cmpRes.status, 200);
  const cmpData = (await cmpRes.json()).data;
  assert.equal(cmpData.comparable, true);
  assert.equal(typeof cmpData.deltas.overallDelta, 'number');

  // Bob cannot inspect Alice's harness run
  const bobRunRes = await api(`/api/evaluations/harness/runs/${run1.runId}`, {
    token: bobToken,
  });
  assert.equal(bobRunRes.status, 404);
});

test('S6A Opt-In Fusion routes default fail-closed and enabled service enforces 2-step opt-in', async () => {
  const availRes = await api('/api/fusion/availability');
  assert.equal(availRes.status, 200);
  const avail = (await availRes.json()).data;
  assert.equal(avail.enabled, false);
  assert.equal(avail.requiresExplicitOptIn, true);
  assert.equal(avail.automaticRoutingEnabled, false);

  const estDisabledRes = await api('/api/fusion/estimate', {
    method: 'POST',
    body: {
      prompt: 'Test prompt',
      modelKeys: ['ollama:llama3.2:3b', 'openai:gpt-4o-mini'],
      synthesisModelKey: 'openai:gpt-4o-mini',
    },
  });
  assert.equal(estDisabledRes.status, 403);

  // Exercise real FusionOrchestrationService with explicit enabled=true & mock adapters
  const intelligence = new gateway.ModelCapabilityIntelligenceService();
  intelligence.upsertDeclaredModel({
    providerId: 'mock-a',
    modelId: 'model-a',
    availability: 'available',
    declaredCapabilities: { text: { supported: true, evidence: 'verified' } },
  });
  intelligence.upsertDeclaredModel({
    providerId: 'mock-b',
    modelId: 'model-b',
    availability: 'available',
    declaredCapabilities: { text: { supported: true, evidence: 'verified' } },
  });

  const makeMockAdapter = (providerId, replyText) => ({
    id: providerId,
    protocol: 'openai-compatible',
    async chat(request) {
      return {
        id: `resp-${providerId}`,
        providerId,
        model: request.model,
        content: `${replyText} (${request.model})`,
        finishReason: 'stop',
        latencyMs: 12,
      };
    },
    async *streamChat(request) {
      yield {
        type: 'text',
        delta: `${replyText} (${request.model})`,
      };
      yield { type: 'done', finishReason: 'stop' };
    },
  });

  const adapters = {
    'mock-a': makeMockAdapter('mock-a', 'Yes, recommended for safety.'),
    'mock-b': makeMockAdapter('mock-b', 'Confirmed safe approach.'),
  };

  const fusionService = new gateway.FusionOrchestrationService({
    enabled: true,
    intelligence,
    resolveAdapter: providerId => adapters[providerId] ?? null,
    store: new gateway.LocalFusionStore(
      path.join(tempDir, 'fusion-store')
    ),
  });

  const prompt = 'Should input escaping remain active?';
  const est = fusionService.estimate(alice.id, {
    prompt,
    modelKeys: ['mock-a:model-a', 'mock-b:model-b'],
    synthesisModelKey: 'mock-a:model-a',
  });
  assert.equal(est.estimatedRequestCount, 3);
  assert.equal(est.quotaStatus, 'unknown');

  // Unconfirmed execute must reject
  await assert.rejects(
    () =>
      fusionService.execute(alice.id, {
        estimateId: est.estimateId,
        confirmationToken: est.confirmationToken,
        explicitOptIn: false,
        confirmQuotaConsumption: true,
        prompt,
      }),
    err =>
      err instanceof gateway.FusionError &&
      err.httpStatus === 400 &&
      err.code === 'OPT_IN_REQUIRED'
  );

  // Confirmed execute succeeds with 2 proposers + synthesis
  const execRecord = await fusionService.execute(alice.id, {
    estimateId: est.estimateId,
    confirmationToken: est.confirmationToken,
    explicitOptIn: true,
    confirmQuotaConsumption: true,
    prompt,
  });
  assert.equal(execRecord.status, 'completed');
  assert.equal(execRecord.proposerResponses.length, 2);
  assert.equal(execRecord.synthesis.status, 'completed');
  assert.match(execRecord.synthesis.content, /recommended/i);

  // Estimate cannot be replayed twice
  await assert.rejects(
    () =>
      fusionService.execute(alice.id, {
        estimateId: est.estimateId,
        confirmationToken: est.confirmationToken,
        explicitOptIn: true,
        confirmQuotaConsumption: true,
        prompt,
      }),
    err =>
      err instanceof gateway.FusionError &&
      err.httpStatus === 409 &&
      err.code === 'CONFIRMATION_TOKEN_ALREADY_USED'
  );

  // Cross-user isolation on persisted Fusion execution
  const bobRead = await fusionService.getExecution(bob.id, execRecord.executionId);
  assert.equal(bobRead, null);
});
