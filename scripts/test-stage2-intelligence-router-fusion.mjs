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
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import express from 'express';

const testEnvDir = await fs.mkdtemp(
  path.join(os.tmpdir(), 'libre-stage2-env-')
);
process.env.DATA_DIR = path.join(testEnvDir, 'data');
process.env.PLUGINS_DIR = path.join(testEnvDir, 'plugins');
process.env.JWT_SECRET = 'stage2-test-jwt-secret-that-is-long-enough';
process.env.ENCRYPTION_KEY = '8'.repeat(64);
process.env.FUSION_ENABLED = 'true';

const { encryptionService } =
  await import('../backend/dist/services/encryptionService.js');
const persistence = await import('../backend/dist/persistence/index.js');
const appPersistence = await persistence.initializePersistence({
  dialect: 'sqlite',
  emailCodec: encryptionService,
  env: process.env,
});
const platformStorage =
  await import('../backend/dist/platform/storage/platformStorageRuntime.js');
await platformStorage.initializePlatformStorageRuntime({
  persistence: appPersistence,
  cipher: encryptionService,
  env: process.env,
});
const coordination =
  await import('../backend/dist/platform/coordination/service.js');
await coordination.initializeCoordinator();

const {
  ALL_DECISION_ROUTING_MODES,
  ALL_TASK_CATEGORIES,
  BENCHMARK_SUITE_VERSION,
  DEFAULT_BENCHMARK_CASES,
  DecisionRoutingService,
  ExplainableRouter,
  FusionOrchestrationService,
  GatewayProviderError,
  LocalFusionStore,
  ModelCapabilityIntelligenceService,
  ModelCapabilityRegistry,
  defaultFusionService,
  planTask,
  runBenchmarkSuite,
} = await import('../backend/dist/services/gateway/index.js');

const { authService } = await import('../backend/dist/services/authService.js');
const { userModel } = await import('../backend/dist/models/userModel.js');
const fusionRouter = (await import('../backend/dist/routes/fusion.js')).default;

function createTempDir() {
  return fs.mkdtemp(path.join(os.tmpdir(), 'libre-stage2-test-'));
}

let testEnvCleaned = false;
async function cleanupTestEnv() {
  if (testEnvCleaned) return;
  testEnvCleaned = true;
  await coordination.closeCoordinator();
  await platformStorage.closePlatformStorageRuntime();
  await persistence.closePersistence();
  await fs.rm(testEnvDir, { recursive: true, force: true });
}

after(async () => {
  await cleanupTestEnv();
});

test('Model Intelligence separates 5 evidence planes, pricing tiers, and missing measurements', () => {
  const intel = new ModelCapabilityIntelligenceService();

  // Verify all 13 Stage 2 task profiles exist
  for (const requiredCat of [
    'general_chat',
    'coding',
    'debugging',
    'reasoning',
    'research',
    'mathematics',
    'creative_writing',
    'vision_multimodal',
    'audio',
    'tool_calling',
    'long_context',
    'fast_low_cost',
    'structured_output',
  ]) {
    assert.ok(
      ALL_TASK_CATEGORIES.includes(requiredCat),
      `Missing task category: ${requiredCat}`
    );
  }

  const localRec = intel.upsertDeclaredModel({
    providerId: 'ollama',
    modelId: 'qwen2.5-coder:7b',
    declaredCapabilities: {
      text: { supported: true, evidence: 'provider_declared' },
      coding: { supported: true, evidence: 'provider_declared' },
      streaming: { supported: true, evidence: 'provider_declared' },
    },
    pricing: {
      tier: 'local',
      isOpenWeight: true,
      source: 'local_hardware',
    },
  });

  const openWeightHosted = intel.upsertDeclaredModel({
    providerId: 'deepinfra',
    modelId: 'meta-llama/Llama-3.3-70B-Instruct',
    declaredCapabilities: {
      text: { supported: true, evidence: 'provider_declared' },
    },
    pricing: {
      tier: 'paid',
      isOpenWeight: true,
      source: 'provider_pricing_page',
    },
  });

  assert.equal(localRec.pricing.tier, 'local');
  assert.equal(localRec.pricing.isOpenWeight, true);
  assert.equal(localRec.pricing.unlimitedFreeTierClaimed, false);
  // Open-weight hosted model must NEVER be marked as free_hosted automatically
  assert.equal(openWeightHosted.pricing.tier, 'paid');
  assert.equal(openWeightHosted.pricing.isOpenWeight, true);
  assert.equal(openWeightHosted.pricing.unlimitedFreeTierClaimed, false);

  // Missing measurements are explicitly exposed
  assert.ok(
    localRec.taskScores.coding.missingMeasurements.includes(
      'benchmark_measured'
    )
  );
  assert.ok(
    localRec.taskScores.coding.missingMeasurements.includes('observed_runtime')
  );
  assert.ok(
    localRec.taskScores.coding.missingMeasurements.includes('user_feedback')
  );

  // Mock benchmarks must NOT pollute real benchmarkMeasured plane
  intel.recordBenchmarkResult('ollama', 'qwen2.5-coder:7b', {
    suiteVersion: '2.0.0',
    sampleCount: 10,
    passRate: 1.0,
    evidenceKind: 'mock',
    categoryPassRates: { coding: 1.0 },
  });
  let after = intel.getRecord('ollama', 'qwen2.5-coder:7b');
  assert.equal(after.evidencePlanes.benchmarkMeasured.measured, false);
  assert.equal(after.evidencePlanes.benchmarkMeasured.sampleCount, 0);

  // Real local benchmark updates ONLY benchmarkMeasured
  intel.recordBenchmarkResult('ollama', 'qwen2.5-coder:7b', {
    suiteVersion: '2.0.0',
    sampleCount: 8,
    passRate: 0.75,
    avgLatencyMs: 240,
    evidenceKind: 'local',
    categoryPassRates: { coding: 0.875 },
  });
  intel.recordObservedRuntime('ollama', 'qwen2.5-coder:7b', {
    status: 'succeeded',
    latencyMs: 180,
  });
  intel.recordUserFeedback('ollama', 'qwen2.5-coder:7b', 'positive');

  after = intel.getRecord('ollama', 'qwen2.5-coder:7b');
  assert.equal(after.evidencePlanes.benchmarkMeasured.measured, true);
  assert.equal(after.evidencePlanes.benchmarkMeasured.suiteVersion, '2.0.0');
  assert.equal(after.evidencePlanes.benchmarkMeasured.sampleCount, 8);
  assert.equal(after.evidencePlanes.observedRuntime.sampleCount, 1);
  assert.equal(after.evidencePlanes.observedRuntime.avgLatencyMs, 180);
  assert.equal(after.evidencePlanes.userFeedback.sampleCount, 1);
  assert.equal(after.evidencePlanes.userFeedback.positiveCount, 1);
  assert.equal(after.taskScores.coding.evidenceSource, 'benchmark_measured');
  assert.equal(after.taskScores.coding.benchmarkVersion, '2.0.0');
});

test('TaskPlanner and DecisionRoutingService cover all 7 modes, live health, and manual override', async () => {
  const debugPlan = planTask(
    'Please debug this TypeScript stack trace and compare trade-offs of two fixes'
  );
  assert.equal(debugPlan.taskCategory, 'debugging');
  assert.ok(debugPlan.requiredCapabilities.includes('coding'));
  assert.equal(debugPlan.neverOverridesUserChoice, true);

  const mathPlan = planTask('Solve the integral and verify the proof equation');
  assert.equal(mathPlan.taskCategory, 'mathematics');

  const researchPlan = planTask(
    'Research and compare sources with evidence and citations on vector databases'
  );
  assert.equal(researchPlan.taskCategory, 'research');
  assert.equal(researchPlan.suggestFusion, true);

  for (const mode of [
    'manual',
    'recommended',
    'automatic',
    'task-based',
    'capability-based',
    'cost-aware',
    'reliability-aware',
  ]) {
    assert.ok(ALL_DECISION_ROUTING_MODES.includes(mode));
  }

  const intel = new ModelCapabilityIntelligenceService();
  const router = new ExplainableRouter();
  const service = new DecisionRoutingService(intel, router);

  intel.upsertDeclaredModel({
    providerId: 'openai',
    modelId: 'paid-fast',
    declaredCapabilities: {
      text: { supported: true, evidence: 'verified' },
      reasoning: { supported: true, evidence: 'verified' },
    },
    pricing: { tier: 'paid', isOpenWeight: false, source: 'openai' },
  });
  intel.upsertDeclaredModel({
    providerId: 'ollama',
    modelId: 'local-coder',
    declaredCapabilities: {
      text: { supported: true, evidence: 'provider_declared' },
      coding: { supported: true, evidence: 'provider_declared' },
    },
    pricing: { tier: 'local', isOpenWeight: true, source: 'local' },
  });
  intel.upsertDeclaredModel({
    providerId: 'gemini',
    modelId: 'free-general',
    declaredCapabilities: {
      text: { supported: true, evidence: 'provider_declared' },
    },
    pricing: { tier: 'free_hosted', isOpenWeight: false, source: 'ai_studio' },
  });

  // Record real failures on paid-fast and successes on free-general
  for (let i = 0; i < 6; i++) {
    router.recordFailure(
      'openai:paid-fast',
      new GatewayProviderError('bad request', {
        category: 'server',
        providerId: 'openai',
        retryable: true,
        modelScoped: false,
      })
    );
    router.recordSuccess('gemini:free-general', 120);
  }

  // Manual mode MUST strictly preserve requested model without substitution
  const manual = await service.route({
    mode: 'manual',
    selectedModelKey: 'openai:paid-fast',
    requiredCapabilities: ['text'],
    includeAllRegisteredProviders: true,
  });
  assert.equal(manual.selectedKey, 'openai:paid-fast');
  assert.equal(manual.substituted, false);
  assert.equal(manual.decisionEngine, 'manual-override');

  // Cost-aware prefers local > free_hosted > paid
  const costAware = await service.route({
    mode: 'cost-aware',
    requiredCapabilities: ['text'],
    includeAllRegisteredProviders: true,
  });
  assert.equal(costAware.selectedKey, 'ollama:local-coder');
  assert.ok(costAware.policy.toLowerCase().includes('local'));

  // Reliability-aware must reflect live router health snapshots (not hardcoded 0,0)
  const relAware = await service.route({
    mode: 'reliability-aware',
    requiredCapabilities: ['text'],
    includeAllRegisteredProviders: true,
  });
  assert.equal(relAware.selectedKey, 'gemini:free-general');
  assert.ok(relAware.evidence.reliability > 0.85);

  // Evaluator failure falls back deterministically
  const fallback = await service.route({
    mode: 'automatic',
    requiredCapabilities: ['text'],
    useDecisionModel: true,
    decisionEvaluator: async () => {
      throw new Error('offline evaluator unreachable');
    },
  });
  assert.equal(fallback.decisionEngine, 'heuristic-fallback');
  assert.ok(fallback.selectedKey !== null);
});

test('Parallel Fusion executes cross-provider drafts concurrently, runs separate Judge rubric with fallback, and supports first-execution cancellation', async () => {
  const tempDir = await createTempDir();
  try {
    const intel = new ModelCapabilityIntelligenceService();
    intel.upsertDeclaredModel({
      providerId: 'prov-a',
      modelId: 'model-a',
      declaredCapabilities: {
        text: { supported: true, evidence: 'verified' },
      },
      pricing: { tier: 'local', isOpenWeight: true, source: 'mock' },
    });
    intel.upsertDeclaredModel({
      providerId: 'prov-b',
      modelId: 'model-b',
      declaredCapabilities: {
        text: { supported: true, evidence: 'verified' },
      },
      pricing: { tier: 'free_hosted', isOpenWeight: false, source: 'mock' },
    });
    intel.upsertDeclaredModel({
      providerId: 'prov-judge',
      modelId: 'judge-model',
      declaredCapabilities: {
        text: { supported: true, evidence: 'verified' },
      },
      pricing: { tier: 'local', isOpenWeight: true, source: 'mock' },
    });

    let inFlight = 0;
    let maxInFlight = 0;
    let judgeModeBehavior = 'valid_json';
    let judgeCalls = 0;
    let synthCalls = 0;
    let slowDelayMs = 40;
    let failModelB = false;

    const createMockAdapter = (providerId, handler) => ({
      id: providerId,
      protocol: 'openai-compatible',
      discoverModels: async () => [],
      chat: handler,
      async *streamChat() {},
    });

    const waitWithAbort = (delayMs, signal) =>
      new Promise(resolve => {
        if (delayMs <= 0 || signal?.aborted) {
          resolve();
          return;
        }
        const timer = setTimeout(() => {
          signal?.removeEventListener('abort', onAbort);
          resolve();
        }, delayMs);
        const onAbort = () => {
          clearTimeout(timer);
          resolve();
        };
        signal?.addEventListener('abort', onAbort, { once: true });
      });

    const adapterA = createMockAdapter('prov-a', async req => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      try {
        await waitWithAbort(slowDelayMs, req.signal);
        if (req.signal?.aborted) throw new Error('aborted');
        return {
          id: 'a-1',
          providerId: 'prov-a',
          model: req.model,
          content:
            'We should recommend SQLite for local-first single-node deployments.',
          finishReason: 'stop',
          latencyMs: 42,
          usage: { promptTokens: 20, completionTokens: 15, totalTokens: 35 },
        };
      } finally {
        inFlight -= 1;
      }
    });

    const adapterB = createMockAdapter('prov-b', async req => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      try {
        await waitWithAbort(slowDelayMs, req.signal);
        if (req.signal?.aborted) throw new Error('aborted');
        if (failModelB) throw new Error('Simulated provider B outage');
        return {
          id: 'b-1',
          providerId: 'prov-b',
          model: req.model,
          content:
            'Do not recommend SQLite for multi-replica clusters; use PostgreSQL.',
          finishReason: 'stop',
          latencyMs: 45,
          usage: { promptTokens: 20, completionTokens: 18, totalTokens: 38 },
        };
      } finally {
        inFlight -= 1;
      }
    });

    const adapterJudge = createMockAdapter('prov-judge', async req => {
      const system = req.messages.find(m => m.role === 'system')?.content ?? '';
      if (system.includes('impartial judge')) {
        judgeCalls += 1;
        if (judgeModeBehavior === 'invalid_json') {
          return {
            id: 'j-bad',
            providerId: 'prov-judge',
            model: req.model,
            content: 'not valid json response',
            finishReason: 'stop',
            latencyMs: 12,
          };
        }
        return {
          id: 'j-1',
          providerId: 'prov-judge',
          model: req.model,
          content: JSON.stringify({
            correctness: 9,
            completeness: 8,
            evidence: 8.5,
            logicalConsistency: 9,
            taskRelevance: 9.5,
            instructionCompliance: 10,
            agreements: ['Both address database selection'],
            contradictions: ['Single-node SQLite vs multi-replica PostgreSQL'],
            unsupportedClaims: ['None flagged'],
            uniqueFindings: ['PostgreSQL needed for multi-replica'],
            missingInformation: ['Expected write throughput'],
            confidence: 'medium',
            uncertainty: ['Deployment topology unspecified'],
            summary: 'Both answers are valid under different topologies.',
          }),
          finishReason: 'stop',
          latencyMs: 18,
          usage: { promptTokens: 60, completionTokens: 45, totalTokens: 105 },
        };
      }
      synthCalls += 1;
      return {
        id: 's-1',
        providerId: 'prov-judge',
        model: req.model,
        content: 'Synthesized: SQLite for solo, PostgreSQL for team replicas.',
        finishReason: 'stop',
        latencyMs: 25,
        usage: { promptTokens: 80, completionTokens: 22, totalTokens: 102 },
      };
    });

    const store = new LocalFusionStore(tempDir);
    const service = new FusionOrchestrationService({
      enabled: true,
      intelligence: intel,
      store,
      resolveAdapter: pid =>
        pid === 'prov-a'
          ? adapterA
          : pid === 'prov-b'
            ? adapterB
            : pid === 'prov-judge'
              ? adapterJudge
              : null,
    });

    // 1. Estimate counts proposers + judge + synthesis and exposes provider diversity & heuristic tokens
    const prompt = 'Compare SQLite vs PostgreSQL for our deployment.';
    const est = service.estimate('alice', {
      prompt,
      modelKeys: ['prov-a:model-a', 'prov-b:model-b'],
      includeJudge: true,
      judgeModelKey: 'prov-judge:judge-model',
      includeSynthesis: true,
      synthesisModelKey: 'prov-judge:judge-model',
    });
    assert.equal(est.estimatedRequestCount, 4);
    assert.equal(est.providerDiversity.distinctProviders, 2);
    assert.equal(est.estimatedCostUsd, null);
    assert.ok(est.estimatedInputTokens > 0);
    assert.ok(est.estimatedOutputTokens > 0);

    // Execute with valid judge rubric
    const run1 = await service.execute('alice', {
      estimateId: est.estimateId,
      confirmationToken: est.confirmationToken,
      explicitOptIn: true,
      confirmQuotaConsumption: true,
      prompt,
    });
    assert.equal(run1.status, 'completed');
    assert.ok(
      maxInFlight >= 2,
      `Expected true parallel execution (maxInFlight=${maxInFlight})`
    );
    assert.equal(run1.actualRequestCount, 4);
    assert.equal(run1.evaluation?.mode, 'model');
    assert.equal(run1.evaluation?.fallbackUsed, false);
    assert.equal(run1.evaluation?.rubric.correctness, 9);
    assert.equal(run1.proposerResponses[0].usage?.totalTokens, 35);
    assert.equal(run1.proposerResponses[1].usage?.totalTokens, 38);
    assert.equal(run1.synthesis.usage?.totalTokens, 102);

    // Single-use token replay must fail with 409
    await assert.rejects(
      () =>
        service.execute('alice', {
          estimateId: est.estimateId,
          confirmationToken: est.confirmationToken,
          explicitOptIn: true,
          confirmQuotaConsumption: true,
          prompt,
        }),
      err => err.httpStatus === 409
    );

    // Cross-user isolation: bob cannot read alice's execution
    assert.equal(await service.getExecution('bob', run1.executionId), null);

    // 2. Judge returns invalid JSON -> deterministic fallback labeled honestly
    judgeModeBehavior = 'invalid_json';
    const est2 = service.estimate('alice', {
      prompt,
      modelKeys: ['prov-a:model-a', 'prov-b:model-b'],
      includeJudge: true,
      judgeModelKey: 'prov-judge:judge-model',
      includeSynthesis: true,
      synthesisModelKey: 'prov-judge:judge-model',
    });
    const run2 = await service.execute('alice', {
      estimateId: est2.estimateId,
      confirmationToken: est2.confirmationToken,
      explicitOptIn: true,
      confirmQuotaConsumption: true,
      prompt,
    });
    assert.equal(run2.status, 'completed');
    assert.equal(run2.evaluation?.mode, 'deterministic_fallback');
    assert.equal(run2.evaluation?.fallbackUsed, true);
    assert.equal(run2.synthesis.fallbackSynthesis, true);

    // 3. Partial failure preserves successful draft
    failModelB = true;
    const est3 = service.estimate('alice', {
      prompt,
      modelKeys: ['prov-a:model-a', 'prov-b:model-b'],
      includeSynthesis: false,
    });
    const run3 = await service.execute('alice', {
      estimateId: est3.estimateId,
      confirmationToken: est3.confirmationToken,
      explicitOptIn: true,
      confirmQuotaConsumption: true,
      prompt,
    });
    assert.equal(run3.status, 'insufficient_responses');
    assert.equal(
      run3.proposerResponses.filter(r => r.status === 'succeeded').length,
      1
    );
    assert.equal(
      run3.proposerResponses.filter(r => r.status === 'failed').length,
      1
    );
    failModelB = false;

    // 4. First-execution cancellation stops before judge/synthesis
    slowDelayMs = 250;
    const beforeJudge = judgeCalls;
    const beforeSynth = synthCalls;
    const est4 = service.estimate('alice', {
      prompt,
      modelKeys: ['prov-a:model-a', 'prov-b:model-b'],
      includeJudge: true,
      judgeModelKey: 'prov-judge:judge-model',
      includeSynthesis: true,
      synthesisModelKey: 'prov-judge:judge-model',
    });
    const started = await service.startExecution('alice', {
      estimateId: est4.estimateId,
      confirmationToken: est4.confirmationToken,
      explicitOptIn: true,
      confirmQuotaConsumption: true,
      prompt,
    });
    assert.equal(started.status, 'running');
    const cancelRes = service.cancelExecution('alice', started.executionId);
    assert.equal(cancelRes.cancelled, true);
    const deadline = Date.now() + 2000;
    let persisted = null;
    while (Date.now() < deadline) {
      if (inFlight === 0) {
        persisted = await store.get('alice', started.executionId);
        if (persisted?.status === 'cancelled') break;
      }
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    const cancelledRecord = await service.getExecution(
      'alice',
      started.executionId
    );
    assert.equal(persisted?.status, 'cancelled');
    assert.equal(cancelledRecord?.status, 'cancelled');
    assert.equal(judgeCalls, beforeJudge);
    assert.equal(synthCalls, beforeSynth);
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});

test('Production Express /api/fusion routes enforce auth and serve intelligence, plan, and route endpoints', async () => {
  const prevEnabled = process.env.FUSION_ENABLED;
  process.env.FUSION_ENABLED = 'true';
  // Inject a clean test bridge on defaultFusionService without hitting external networks
  defaultFusionService.configureBridge({
    syncCatalog: async (_uid, intel) => {
      intel.upsertDeclaredModel({
        providerId: 'mock-local',
        modelId: 'local-7b',
        declaredCapabilities: {
          text: { supported: true, evidence: 'provider_declared' },
          coding: { supported: true, evidence: 'provider_declared' },
        },
        pricing: { tier: 'local', isOpenWeight: true, source: 'test' },
      });
    },
    resolveAdapter: () => null,
    resolveSecret: () => undefined,
  });

  const app = express();
  app.use(express.json());
  app.use('/api/fusion', fusionRouter);
  const server = http.createServer(app);
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    const baseUrl = `http://127.0.0.1:${addr.port}`;
    const testUser = await userModel.createUser({
      username: 'stage2_tester',
      email: 'stage2-tester@example.test',
      password: 'Stage2-Test-Password-1!',
      role: 'user',
      accountStatus: 'active',
    });
    const token = await authService.issueSession(testUser, {
      kind: 'signup',
      ip: '127.0.0.1',
      userAgent: 'node-test',
    });

    // Unauthenticated rejected with 401
    const unauth = await fetch(`${baseUrl}/api/fusion/intelligence`);
    assert.equal(unauth.status, 401);

    const headers = {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    };

    const intelRes = await fetch(`${baseUrl}/api/fusion/intelligence`, {
      headers,
    });
    assert.equal(intelRes.status, 200);
    const intelJson = await intelRes.json();
    assert.equal(intelJson.success, true);
    assert.ok(Array.isArray(intelJson.data));
    assert.ok(
      intelJson.data.some(r => r.key === 'mock-local:local-7b'),
      'Expected mock-local:local-7b in intelligence snapshot'
    );

    const planRes = await fetch(`${baseUrl}/api/fusion/plan`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        prompt: 'Debug this TypeScript exception and compare trade-offs',
      }),
    });
    assert.equal(planRes.status, 200);
    const planJson = await planRes.json();
    assert.equal(planJson.data.taskCategory, 'debugging');
    assert.equal(planJson.data.neverOverridesUserChoice, true);

    const routeRes = await fetch(`${baseUrl}/api/fusion/route`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        mode: 'cost-aware',
        requiredCapabilities: ['text'],
      }),
    });
    assert.equal(routeRes.status, 200);
    const routeJson = await routeRes.json();
    assert.equal(routeJson.success, true);
    assert.equal(routeJson.data.mode, 'cost-aware');
    assert.equal(routeJson.data.selectedKey, 'mock-local:local-7b');
  } finally {
    server.closeAllConnections?.();
    if (server.listening) {
      await new Promise((resolve, reject) =>
        server.close(err => (err ? reject(err) : resolve()))
      );
    }
    if (prevEnabled === undefined) delete process.env.FUSION_ENABLED;
    else process.env.FUSION_ENABLED = prevEnabled;
    await cleanupTestEnv();
  }
});

test('Benchmark Suite v2.0.0 covers mathematics, research, and instruction_following with honest evidence tags', async () => {
  assert.equal(BENCHMARK_SUITE_VERSION, '2.0.0');
  const categories = new Set(DEFAULT_BENCHMARK_CASES.map(c => c.category));
  assert.ok(categories.has('mathematics'));
  assert.ok(categories.has('research'));
  assert.ok(categories.has('instruction_following'));

  const registry = new ModelCapabilityRegistry();
  const entry = registry.registerManualModel({
    providerId: 'mock',
    modelId: 'mock-text-only',
    capabilities: {
      text: { supported: true, evidence: 'verified' },
      reasoning: { supported: true, evidence: 'verified' },
    },
  });

  const { summary } = await runBenchmarkSuite({
    entry,
    evidenceKind: 'mock',
    resolveSecret: () => undefined,
    adapter: {
      id: 'mock',
      protocol: 'openai-compatible',
      discoverModels: async () => [],
      async chat(req) {
        const p = req.messages[0]?.content ?? '';
        if (p.includes('3x + 7 = 28')) {
          return {
            id: '1',
            providerId: 'mock',
            model: req.model,
            content: '7',
            finishReason: 'stop',
            latencyMs: 5,
          };
        }
        if (p.includes('OK-READY')) {
          return {
            id: '2',
            providerId: 'mock',
            model: req.model,
            content: 'OK-READY',
            finishReason: 'stop',
            latencyMs: 5,
          };
        }
        if (p.includes('SQLite and PostgreSQL')) {
          return {
            id: '3',
            providerId: 'mock',
            model: req.model,
            content:
              'SQLite suits single-node local-first setups while PostgreSQL fits multi-replica deployments with higher operational overhead.',
            finishReason: 'stop',
            latencyMs: 5,
          };
        }
        return {
          id: '4',
          providerId: 'mock',
          model: req.model,
          content: 'HTTP 200 confirmed, total is 36, ALPHA-42.',
          finishReason: 'stop',
          latencyMs: 5,
        };
      },
      async *streamChat() {},
    },
  });

  assert.equal(summary.suiteVersion, '2.0.0');
  assert.equal(summary.evidenceKind, 'mock');
  assert.ok(summary.skipped >= 1);
  assert.equal(summary.categoryBreakdown.mathematics?.passRate, 1);
  assert.equal(summary.categoryBreakdown.instruction_following?.passRate, 1);
  assert.equal(summary.categoryBreakdown.research?.passRate, 1);
});
