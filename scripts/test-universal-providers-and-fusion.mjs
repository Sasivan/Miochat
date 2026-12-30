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
 * Offline HTTP acceptance regression for ORCA-DEF-001..005 & ORCA-DEF-014:
 * - Universal catalog P2/P3/P5 bundled manifests + trust anchors + github deprecation
 * - Custom Provider Wizard (`POST /api/plugins/custom`, admin-only, custom headers, encrypted key)
 * - Authenticated connection test (`POST /api/plugins/:id/test`)
 * - Manual model IDs surviving discovery resets (`PUT /api/plugins/:id/manual-models`)
 * - Cloudflare `{ACCOUNT_ID}` fail-closed guard on unresolved account_id
 * - Production HTTP multi-provider Fusion concurrency + cancellation + credential isolation (`₹0` spend)
 */

import assert from 'node:assert/strict';
import http from 'node:http';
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
const tempDir = await mkdtemp(path.join(os.tmpdir(), 'libre-univ-fusion-'));

process.env.DATA_DIR = path.join(tempDir, 'data');
process.env.PLUGINS_DIR = path.join(tempDir, 'plugins');
process.env.JWT_SECRET = 'universal-fusion-jwt-secret-that-is-long-enough';
process.env.ENCRYPTION_KEY = '7'.repeat(64);
process.env.FUSION_ENABLED = 'true';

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
  { default: pluginRoutes },
  { default: fusionRoutes },
  { authenticate },
  { authService },
  { userModel },
  { default: pluginService },
] = await Promise.all([
  importBuilt('routes/plugins.js'),
  importBuilt('routes/fusion.js'),
  importBuilt('middleware/auth.js'),
  importBuilt('services/authService.js'),
  importBuilt('models/userModel.js'),
  importBuilt('services/pluginService.js'),
]);

const adminUser = await userModel.createUser({
  username: 'univ_admin',
  email: 'univ-admin@example.test',
  password: 'Universal-Provider-Admin-1!',
  role: 'admin',
  accountStatus: 'active',
});
const memberUser = await userModel.createUser({
  username: 'univ_member',
  email: 'univ-member@example.test',
  password: 'Universal-Provider-Member-1!',
  role: 'user',
  accountStatus: 'active',
});

const meta = { kind: 'signup', ip: '198.51.100.42', userAgent: 'node-test' };
const adminToken = await authService.issueSession(adminUser, meta);
const memberToken = await authService.issueSession(memberUser, meta);

// Local loopback mock servers simulating two independent inference providers
let inFlightCount = 0;
let maxObservedConcurrent = 0;
let barrierResolvers = [];
let holdRequests = false;
let abortedCount = 0;
const heldResponses = [];
const capturedAuthHeaders = [];
const capturedCustomHeaders = [];

const makeMockProviderServer = (providerTag, modelId) =>
  http.createServer((req, res) => {
    const auth = req.headers.authorization;
    const customHdr = req.headers['x-test-provider'];
    if (req.url === '/v1/models' && req.method === 'GET') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ data: [{ id: modelId }] }));
      return;
    }

    if (req.url === '/v1/chat/completions' && req.method === 'POST') {
      if (auth) capturedAuthHeaders.push(`${providerTag}:${auth}`);
      if (customHdr) capturedCustomHeaders.push(`${providerTag}:${customHdr}`);
      let raw = '';
      req.on('data', chunk => {
        raw += chunk;
      });
      res.on('close', () => {
        if (!res.writableEnded) {
          abortedCount += 1;
        }
        const idx = heldResponses.indexOf(res);
        if (idx >= 0) {
          heldResponses.splice(idx, 1);
        }
      });

      const respond = () => {
        inFlightCount = Math.max(0, inFlightCount - 1);
        if (res.writableEnded) return;
        let parsed = {};
        try {
          parsed = JSON.parse(raw || '{}');
        } catch {
          // ignore
        }
        const allMsgText = JSON.stringify(parsed.messages ?? []).toLowerCase();
        const text = allMsgText.includes('synthes')
          ? `[SYNTH:${providerTag}] combined report`
          : `[DRAFT:${providerTag}] answer for ${modelId}`;
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            id: `chatcmpl-${providerTag}`,
            model: modelId,
            choices: [
              {
                index: 0,
                message: { role: 'assistant', content: text },
                finish_reason: 'stop',
              },
            ],
            usage: { prompt_tokens: 10, completion_tokens: 12, total_tokens: 22 },
          })
        );
      };

      req.on('end', () => {
        if (holdRequests) {
          heldResponses.push(res);
          return;
        }

        inFlightCount += 1;
        maxObservedConcurrent = Math.max(maxObservedConcurrent, inFlightCount);

        if (inFlightCount >= 2) {
          const resolvers = barrierResolvers.splice(0);
          setTimeout(() => {
            resolvers.forEach(fn => fn());
            respond();
          }, 25);
        } else {
          barrierResolvers.push(() => {
            respond();
          });
          setTimeout(() => {
            if (!res.writableEnded && barrierResolvers.length > 0) {
              const idx = barrierResolvers.indexOf(respond);
              if (idx >= 0) barrierResolvers.splice(idx, 1);
              respond();
            }
          }, 300);
        }
      });
      return;
    }

    res.writeHead(404);
    res.end('not found');
  });

const serverA = makeMockProviderServer('prov-a', 'alpha-model');
const serverB = makeMockProviderServer('prov-b', 'beta-model');
await Promise.all([
  new Promise(resolve => serverA.listen(0, '127.0.0.1', resolve)),
  new Promise(resolve => serverB.listen(0, '127.0.0.1', resolve)),
]);
const portA = serverA.address().port;
const portB = serverB.address().port;

const app = express();
app.use(express.json());
app.use('/api/plugins', authenticate, pluginRoutes);
app.use('/api/fusion', fusionRoutes);

const apiServer = await new Promise(resolve => {
  const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
});
const apiBase = `http://127.0.0.1:${apiServer.address().port}`;

const callApi = async (
  urlPath,
  { token = adminToken, method = 'GET', body } = {}
) => {
  const res = await fetch(`${apiBase}${urlPath}`, {
    method,
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = { raw: text };
  }
  return { status: res.status, json };
};

test.after(async () => {
  await Promise.all([
    new Promise(resolve => serverA.close(resolve)),
    new Promise(resolve => serverB.close(resolve)),
    new Promise(resolve => apiServer.close(resolve)),
  ]);
  await rm(tempDir, { recursive: true, force: true });
});

test('universal provider catalog, github deprecation, Cloudflare guard, custom wizard, connection test, and manual models', async () => {
  const listRes = await callApi('/api/plugins');
  assert.equal(listRes.status, 200);
  const plugins = listRes.json.data;
  const byId = new Map(plugins.map(p => [p.id, p]));

  for (const expectedId of [
    'cohere',
    'xai',
    'cerebras',
    'sambanova',
    'siliconflow',
    'together',
    'fireworks',
    'hyperbolic',
    'novita',
    'deepinfra',
    'vllm',
    'lmstudio',
    'localai',
    'cloudflare-workers-ai',
    'zhipu',
    'dashscope',
    'github',
  ]) {
    assert.ok(byId.has(expectedId), `Expected bundled plugin ${expectedId}`);
  }

  const gh = byId.get('github');
  assert.equal(gh.availability_status, 'deprecated');
  assert.ok(
    typeof gh.deprecated === 'string' && gh.deprecated.includes('July 30, 2026')
  );

  // Unresolved Cloudflare {ACCOUNT_ID} fails closed with 400 on test
  const cfTest = await callApi('/api/plugins/cloudflare-workers-ai/test', {
    method: 'POST',
  });
  assert.equal(cfTest.status, 400);
  assert.match(cfTest.json.error, /account_id/i);

  // Non-admin cannot invoke Custom Provider Wizard
  const memberDenied = await callApi('/api/plugins/custom', {
    token: memberToken,
    method: 'POST',
    body: {
      id: 'denied-custom',
      name: 'Denied',
      baseUrl: `http://127.0.0.1:${portA}/v1`,
      manualModels: ['alpha-model'],
    },
  });
  assert.equal(memberDenied.status, 403);

  // Admin installs Provider A & Provider B via Custom Provider Wizard (with custom headers + encrypted keys)
  const createA = await callApi('/api/plugins/custom', {
    method: 'POST',
    body: {
      id: 'fusion-prov-a',
      name: 'Fusion Provider A',
      baseUrl: `http://127.0.0.1:${portA}/v1`,
      apiPath: '/chat/completions',
      apiMode: 'chat_completions',
      authHeader: 'Authorization',
      authPrefix: 'Bearer ',
      keyEnv: 'FUSION_A_KEY',
      customHeaders: { 'x-test-provider': 'hdr-alpha' },
      apiKey: 'secret-key-alpha',
      manualModels: ['alpha-model'],
      freeTierStatus: 'free',
    },
  });
  assert.equal(createA.status, 200);
  assert.equal(createA.json.data.free_tier_status, 'free');

  const createB = await callApi('/api/plugins/custom', {
    method: 'POST',
    body: {
      id: 'fusion-prov-b',
      name: 'Fusion Provider B',
      baseUrl: `http://127.0.0.1:${portB}/v1`,
      apiPath: '/chat/completions',
      apiMode: 'chat_completions',
      authHeader: 'Authorization',
      authPrefix: 'Bearer ',
      keyEnv: 'FUSION_B_KEY',
      customHeaders: { 'x-test-provider': 'hdr-beta' },
      apiKey: 'secret-key-beta',
      manualModels: ['beta-model'],
      freeTierStatus: 'free',
    },
  });
  assert.equal(createB.status, 200);

  // Live authenticated connection check against loopback mock
  const testConn = await callApi('/api/plugins/fusion-prov-a/test', {
    method: 'POST',
  });
  assert.equal(testConn.status, 200);
  assert.equal(testConn.json.data.reachable, true);
  assert.equal(testConn.json.data.status, 200);
  assert.equal(testConn.json.data.statusLabel, 'ok');
  assert.equal(testConn.json.data.discoveredCount, 1);

  // Manual models persist even if discovered models cache is cleared
  const manualRes = await callApi('/api/plugins/fusion-prov-a/manual-models', {
    method: 'PUT',
    body: { models: ['alpha-model', '@cf/meta/llama-3.1-8b-instruct'] },
  });
  assert.equal(manualRes.status, 200);
  assert.deepEqual(manualRes.json.data.manual_models, [
    'alpha-model',
    '@cf/meta/llama-3.1-8b-instruct',
  ]);

  await pluginService.clearDiscoveredModels('fusion-prov-a', adminUser.id);
  const reloadedA = await pluginService.getPlugin(
    'fusion-prov-a',
    adminUser.id
  );
  assert.ok(reloadedA.model_map.includes('@cf/meta/llama-3.1-8b-instruct'));

  // Activate both providers for multi-provider Fusion
  await callApi('/api/plugins/activate/fusion-prov-a', { method: 'POST' });
  await callApi('/api/plugins/activate/fusion-prov-b', { method: 'POST' });
});

test('production multi-provider Fusion executes concurrently with encrypted user keys, isolates credentials, and supports first-execution cancellation', async () => {
  const adminAvail = await callApi('/api/fusion/availability');
  assert.equal(adminAvail.status, 200);
  assert.equal(adminAvail.json.data.enabled, true);

  const modelA = adminAvail.json.data.models.find(
    m => m.providerId === 'fusion-prov-a' && m.modelId === 'alpha-model'
  );
  const modelB = adminAvail.json.data.models.find(
    m => m.providerId === 'fusion-prov-b' && m.modelId === 'beta-model'
  );
  assert.ok(modelA && modelA.hasAdapter && modelA.hasCredential);
  assert.ok(modelB && modelB.hasAdapter && modelB.hasCredential);

  // Different user has NO encrypted credentials for admin-configured custom keys
  const memberAvail = await callApi('/api/fusion/availability', {
    token: memberToken,
  });
  assert.equal(memberAvail.status, 200);
  const memberModelA = memberAvail.json.data.models.find(
    m => m.providerId === 'fusion-prov-a' && m.modelId === 'alpha-model'
  );
  assert.equal(memberModelA.hasCredential, false);

  const estRes = await callApi('/api/fusion/estimate', {
    method: 'POST',
    body: {
      prompt: 'Compare parallel outputs from two independent providers',
      modelKeys: [modelA.key, modelB.key],
      synthesisModelKey: modelA.key,
      includeSynthesis: true,
    },
  });
  assert.equal(estRes.status, 200);
  const estimate = estRes.json.data;
  assert.equal(estimate.estimatedRequestCount, 3);

  maxObservedConcurrent = 0;
  inFlightCount = 0;
  capturedAuthHeaders.length = 0;
  capturedCustomHeaders.length = 0;

  const startRes = await callApi('/api/fusion/executions/start', {
    method: 'POST',
    body: {
      prompt: 'Compare parallel outputs from two independent providers',
      modelKeys: [modelA.key, modelB.key],
      synthesisModelKey: modelA.key,
      includeSynthesis: true,
      estimateId: estimate.estimateId,
      confirmationToken: estimate.confirmationToken,
      explicitOptIn: true,
      confirmQuotaConsumption: true,
    },
  });
  assert.equal(startRes.status, 202);
  const executionId = startRes.json.data.executionId;
  assert.ok(executionId);

  let finishedRecord = null;
  for (let i = 0; i < 40; i += 1) {
    const poll = await callApi(`/api/fusion/executions/${executionId}`);
    assert.equal(poll.status, 200);
    if (poll.json.data.status !== 'running') {
      finishedRecord = poll.json.data;
      break;
    }
    await new Promise(r => setTimeout(r, 30));
  }

  assert.ok(finishedRecord, 'Fusion execution must reach terminal state');
  assert.equal(finishedRecord.status, 'completed');
  assert.ok(
    maxObservedConcurrent >= 2,
    `Expected concurrent proposer execution >= 2, got ${maxObservedConcurrent}`
  );
  assert.equal(finishedRecord.proposerResponses.length, 2);
  assert.ok(
    finishedRecord.proposerResponses[0].content.includes('[DRAFT:prov-a]')
  );
  assert.ok(
    finishedRecord.proposerResponses[1].content.includes('[DRAFT:prov-b]')
  );
  assert.ok(finishedRecord.synthesis.content.includes('[SYNTH:prov-a]'));
  assert.ok(capturedAuthHeaders.includes('prov-a:Bearer secret-key-alpha'));
  assert.ok(capturedAuthHeaders.includes('prov-b:Bearer secret-key-beta'));
  assert.ok(capturedCustomHeaders.includes('prov-a:hdr-alpha'));
  assert.ok(capturedCustomHeaders.includes('prov-b:hdr-beta'));

  // First-execution cancellation test on hung requests
  const estCancelRes = await callApi('/api/fusion/estimate', {
    method: 'POST',
    body: {
      prompt: 'Hold and cancel immediately',
      modelKeys: [modelA.key, modelB.key],
      synthesisModelKey: modelA.key,
      includeSynthesis: false,
    },
  });
  assert.equal(estCancelRes.status, 200);
  holdRequests = true;
  inFlightCount = 0;
  abortedCount = 0;

  const cancelStart = await callApi('/api/fusion/executions/start', {
    method: 'POST',
    body: {
      prompt: 'Hold and cancel immediately',
      modelKeys: [modelA.key, modelB.key],
      synthesisModelKey: modelA.key,
      includeSynthesis: false,
      estimateId: estCancelRes.json.data.estimateId,
      confirmationToken: estCancelRes.json.data.confirmationToken,
      explicitOptIn: true,
      confirmQuotaConsumption: true,
    },
  });
  assert.equal(cancelStart.status, 202);
  const cancelExecId = cancelStart.json.data.executionId;

  // Wait until both proposers have entered the mock HTTP servers and are held
  for (let i = 0; i < 200 && heldResponses.length < 2; i += 1) {
    await new Promise(r => setTimeout(r, 25));
  }
  assert.equal(heldResponses.length, 2);

  const cancelRes = await callApi(
    `/api/fusion/executions/${cancelExecId}/cancel`,
    { method: 'POST' }
  );
  assert.equal(cancelRes.status, 200);
  assert.equal(cancelRes.json.data.cancelled, true);

  const cancelledPoll = await callApi(
    `/api/fusion/executions/${cancelExecId}`
  );
  assert.equal(cancelledPoll.status, 200);
  assert.equal(cancelledPoll.json.data.status, 'cancelled');

  for (let i = 0; i < 50 && abortedCount < 2; i += 1) {
    await new Promise(r => setTimeout(r, 20));
  }
  assert.ok(
    abortedCount >= 2,
    `Expected aborted upstream requests >= 2, got ${abortedCount}`
  );
});

test.after(async () => {
  holdRequests = false;
  heldResponses.forEach(r => {
    if (!r.writableEnded) {
      try {
        r.end();
      } catch {
        // ignore
      }
    }
  });
  await Promise.allSettled([
    new Promise(r => serverA.close(r)),
    new Promise(r => serverB.close(r)),
    new Promise(r => apiServer.close(r)),
  ]);
  await rm(tempDir, { recursive: true, force: true });
});
