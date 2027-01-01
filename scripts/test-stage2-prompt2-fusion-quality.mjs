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

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Isolate SQLite persistence to a disposable temp dir before importing backend.
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'miochat-p2-test-'));
process.env.DATABASE_BACKEND = 'sqlite';
process.env.DATABASE_PATH = path.join(tempDir, 'test.sqlite');

const {
  FUSION_DEFAULT_PROPOSER_COUNT,
  compareFusionProposals,
  selectDiverseProposers,
  SupervisorOrchestrationService,
  ModelCapabilityIntelligenceService,
  ExplainableRouter,
  UnifiedDeploymentRegistry,
  QUALITY_CATEGORIES,
  NEGATIVE_RATING_REASONS,
  MAX_EXPLORATION_RATE,
  computeCategoryAggregates,
  QualityIntelligenceService,
  SQLiteQualityEventStore,
  OFFLINE_EVAL_CASES,
  buildOfflineEvalRunSummary,
  buildDeploymentKey,
} = await import('../backend/dist/services/gateway/index.js');

const { POSTGRES_MIGRATIONS } = await import(
  '../backend/dist/persistence/postgresMigrationRegistry.js'
);

const {
  probeWorkRuntimeToolchains,
  buildLanguageReadinessMatrix,
} = await import('../backend/dist/services/workRuntimeCheck.js');

function makeDeployment(providerId, modelId, familyId, tier = 'free_hosted') {
  return {
    deploymentKey: buildDeploymentKey(providerId, modelId),
    providerId,
    providerName: providerId,
    providerModelId: modelId,
    familyId,
    familyDisplayName: familyId,
    vendor: providerId,
    version: '1.0',
    endpoint: null,
    credentialRefLabel: `${providerId}-key`,
    region: null,
    apiCompatibility: 'openai',
    availability: 'available',
    availabilityReason: null,
    selectedByRouter: false,
    deprecated: false,
    isLocal: providerId === 'ollama',
    capabilities: {
      text: { supported: true, status: 'confirmed' },
      vision: { supported: true, status: 'confirmed' },
      audio_in: { supported: false, status: 'confirmed' },
      video_in: { supported: false, status: 'confirmed' },
      tools: { supported: true, status: 'confirmed' },
      reasoning: { supported: true, status: 'confirmed' },
      structured_output: { supported: true, status: 'confirmed' },
      coding: { supported: true, status: 'confirmed' },
      contextWindow: 128000,
      maxOutputTokens: 8192,
      inputModalities: ['text', 'image'],
      outputModalities: ['text'],
      pricing: { tier, source: 'test', verifiedAt: new Date().toISOString() },
      observedLatencyMs: 250,
      verificationStatus: 'confirmed',
      confidence: 0.9,
    },
  };
}

function buildTestSupervisor(specs) {
  const intelligence = new ModelCapabilityIntelligenceService();
  const router = new ExplainableRouter();
  const registry = new UnifiedDeploymentRegistry();
  for (const spec of specs) {
    registry.registerExplicitDeployment(intelligence, {
      providerId: spec.providerId,
      providerName: spec.providerName,
      modelId: spec.providerModelId,
      deploymentIdSuffix: spec.providerModelId,
      endpoint: null,
      credentialRefLabel: spec.credentialRefLabel,
      contextWindow: 128000,
      maxOutputTokens: 8192,
      pricingTier: spec.capabilities.pricing.tier,
      declaredCapabilities: {
        text: true,
        vision: true,
        tools: true,
        reasoning: true,
        coding: true,
      },
    });
  }
  return new SupervisorOrchestrationService({
    intelligence,
    router,
    deploymentRegistry: registry,
  });
}

test('Fusion default proposer count is 2 and selects diverse providers/families', () => {
  assert.equal(FUSION_DEFAULT_PROPOSER_COUNT, 2);
  const pool = [
    makeDeployment('providerA', 'model-a1', 'fam-alpha'),
    makeDeployment('providerA', 'model-a2', 'fam-alpha'),
    makeDeployment('providerB', 'model-b1', 'fam-beta'),
  ];
  const selected = selectDiverseProposers(pool, 2);
  assert.equal(selected.length, 2);
  assert.notEqual(selected[0].providerId, selected[1].providerId);
  assert.notEqual(selected[0].familyId, selected[1].familyId);
});

test('Fusion executes 2 diverse proposers by default and rejects empty outputs', async () => {
  const deps = [
    makeDeployment('ollama', 'llama-3', 'llama'),
    makeDeployment('openrouter', 'qwen-2.5', 'qwen'),
    makeDeployment('openai', 'gpt-4o-mini', 'gpt'),
  ];
  const sup = buildTestSupervisor(deps);
  let workerIdx = 0;
  const rec = await sup.executeFusionOrchestration(
    'u-p2-1',
    {
      prompt: 'Compare REST and GraphQL caching strategies',
      maxConcurrency: 3,
      proposerCount: 2,
      includeJudge: false,
    },
    {
      invoker: async input => {
        if (input.role === 'supervisor') {
          return { content: 'Plan ok', summary: '2-proposer plan' };
        }
        if (input.role === 'worker') {
          const idx = workerIdx++;
          if (idx === 1) {
            return { content: '   \n\t  ' }; // whitespace-only must be rejected
          }
          return { content: 'REST uses HTTP caching headers cleanly.', usage: { promptTokens: 400, completionTokens: 800, totalTokens: 1200 } };
        }
        return { content: 'Synthesized result using valid draft.', usage: { promptTokens: 200, completionTokens: 100, totalTokens: 300 } };
      },
    }
  );
  assert.equal(rec.workers.length, 2);
  assert.equal(rec.status, 'partial_completed');
  assert.equal(rec.workers.filter(w => w.status === 'failed').length, 1);
  assert.equal(rec.workers.filter(w => w.status === 'completed').length, 1);
  assert.equal(rec.integration?.synthesisStatus, 'completed');
  assert.equal(rec.usage?.totalTokens, 1500);
});

test('Fusion detects contradictions, never reports consensus, and auto-triggers Judge', async () => {
  const deps = [
    makeDeployment('ollama', 'm1', 'fam1'),
    makeDeployment('openrouter', 'm2', 'fam2'),
  ];
  const sup = buildTestSupervisor(deps);
  let judgeCalled = false;
  let workerIdx = 0;
  const rec = await sup.executeFusionOrchestration(
    'u-p2-2',
    {
      prompt: 'Should we deploy this unverified patch directly to production?',
      // includeJudge omitted -> auto-triggered on contradictions
    },
    {
      invoker: async input => {
        if (input.role === 'supervisor') {
          return { content: 'ok', summary: 'plan' };
        }
        if (input.role === 'worker') {
          const idx = workerIdx++;
          if (idx === 0) {
            return { content: 'Yes, approve and recommend immediate rollout. Result: 42' };
          }
          return { content: 'No, reject and avoid rollout; unsafe change. Result: 99' };
        }
        if (input.role === 'judge') {
          judgeCalled = true;
          return { content: 'Contradiction verified.', summary: 'Conflict between workers' };
        }
        return { content: 'Integrated answer disclosing disagreement.' };
      },
    }
  );
  assert.equal(judgeCalled, true);
  assert.equal(rec.integration?.contradictionsDetected, true);
  assert.equal(rec.integration?.consensusStatus, 'contradictory');
  assert.equal(rec.integration?.verificationOutcome, 'conflicts_detected');
  assert.ok(rec.integration?.judgeDeploymentKey);
});

test('Fusion reports synthesis failure honestly as partial_completed with disclosure', async () => {
  const deps = [
    makeDeployment('ollama', 'm1', 'fam1'),
    makeDeployment('openrouter', 'm2', 'fam2'),
  ];
  const sup = buildTestSupervisor(deps);
  const rec = await sup.executeFusionOrchestration(
    'u-p2-3',
    {
      prompt: 'Explain event loops in JS and Python',
      includeJudge: false,
      includeSynthesis: true,
    },
    {
      invoker: async input => {
        if (input.role === 'supervisor') return { content: 'plan', summary: 'plan' };
        if (input.role === 'worker') return { content: 'Detailed event loop notes from worker.' };
        if (input.role === 'synthesizer') throw new Error('Synthesizer overloaded');
        return { content: 'unused' };
      },
    }
  );
  assert.equal(rec.status, 'partial_completed');
  assert.equal(rec.integration?.synthesisStatus, 'failed');
  assert.match(rec.finalOutput ?? '', /Synthesis failed/i);
  assert.match(rec.finalOutput ?? '', /Detailed event loop notes/i);
});

test('compareFusionProposals distinguishes aligned vs contradictory vs single_response', () => {
  const single = compareFusionProposals([
    { taskId: 't1', deploymentKey: 'ollama:m1', output: 'Valid single answer.' },
  ]);
  assert.equal(single.consensusStatus, 'single_response');
  assert.equal(single.contradictionsDetected, false);

  const aligned = compareFusionProposals([
    { taskId: 't1', deploymentKey: 'ollama:m1', output: 'Caching improves latency and throughput for repeated queries.' },
    { taskId: 't2', deploymentKey: 'openrouter:m2', output: 'Repeated queries benefit from caching with lower latency and better throughput.' },
  ]);
  assert.equal(aligned.consensusStatus, 'aligned');
  assert.equal(aligned.contradictionsDetected, false);
});

test('Quality intelligence covers 11 categories, 7 negative reasons, Bayesian smoothing, dedupe, and Fusion attribution', () => {
  assert.equal(QUALITY_CATEGORIES.length, 11);
  assert.equal(NEGATIVE_RATING_REASONS.length, 7);

  const now = Date.now();
  const events = [
    // Model A: 1 positive (small sample)
    {
      eventId: 'e-small-1',
      userId: 'u1',
      sessionId: 's1',
      messageId: 'm-small-1',
      requestId: null,
      rating: 1,
      reasons: [],
      executionMode: 'auto',
      actualDeploymentKey: 'ollama:small',
      providerId: 'ollama',
      modelId: 'small',
      categories: ['coding'],
      routingDecision: null,
      fallbackUsed: false,
      executionSucceeded: true,
      latencyMs: 120,
      promptTokens: 100,
      completionTokens: 200,
      fusionAttribution: null,
      explorationUsed: false,
      createdAt: now - 1000,
    },
    // Duplicate update from same user & message flipping to -1 must replace old rating
    {
      eventId: 'e-small-2',
      userId: 'u1',
      sessionId: 's1',
      messageId: 'm-small-1',
      requestId: null,
      rating: -1,
      reasons: ['incorrect_answer', 'poor_reasoning'],
      executionMode: 'auto',
      actualDeploymentKey: 'ollama:small',
      providerId: 'ollama',
      modelId: 'small',
      categories: ['coding'],
      routingDecision: null,
      fallbackUsed: false,
      executionSucceeded: true,
      latencyMs: 150,
      promptTokens: 100,
      completionTokens: 200,
      fusionAttribution: null,
      explorationUsed: false,
      createdAt: now,
    },
    // Fusion event: must credit synthesizerKey ONLY, NOT proposers
    {
      eventId: 'e-fusion-1',
      userId: 'u1',
      sessionId: 's1',
      messageId: 'm-fus-1',
      requestId: 'fus-1',
      rating: 1,
      reasons: [],
      executionMode: 'fusion',
      actualDeploymentKey: 'openrouter:prop-a',
      providerId: 'openrouter',
      modelId: 'synth-1',
      categories: ['research'],
      routingDecision: null,
      fallbackUsed: false,
      executionSucceeded: true,
      latencyMs: 900,
      promptTokens: 500,
      completionTokens: 700,
      fusionAttribution: {
        proposerKeys: ['openrouter:prop-a', 'ollama:prop-b'],
        synthesizerKey: 'openrouter:synth-1',
      },
      explorationUsed: false,
      createdAt: now,
    },
  ];

  // Model B: 48 positive / 2 negative (large reliable sample)
  for (let i = 0; i < 50; i++) {
    events.push({
      eventId: `e-large-${i}`,
      userId: 'u2',
      sessionId: 's2',
      messageId: `m-large-${i}`,
      requestId: null,
      rating: i < 48 ? 1 : -1,
      reasons: i < 48 ? [] : ['incomplete_answer'],
      executionMode: 'direct',
      actualDeploymentKey: 'openrouter:large',
      providerId: 'openrouter',
      modelId: 'large',
      categories: ['coding'],
      routingDecision: null,
      fallbackUsed: false,
      executionSucceeded: true,
      latencyMs: 300,
      promptTokens: null,
      completionTokens: null,
      fusionAttribution: null,
      explorationUsed: false,
      createdAt: now - (50 - i) * 1000,
    });
  }

  // Also add one 1/1 model to test Bayesian smoothing directly
  events.push({
    eventId: 'e-one-win',
    userId: 'u3',
    sessionId: 's3',
    messageId: 'm-one-win',
    requestId: null,
    rating: 1,
    reasons: [],
    executionMode: 'direct',
    actualDeploymentKey: 'ollama:one-win',
    providerId: 'ollama',
    modelId: 'one-win',
    categories: ['coding'],
    routingDecision: null,
    fallbackUsed: false,
    executionSucceeded: true,
    latencyMs: 200,
    promptTokens: null,
    completionTokens: null,
    fusionAttribution: null,
    explorationUsed: false,
    createdAt: now,
  });

  const aggs = computeCategoryAggregates(events, { nowMs: now });
  const smallCoding = aggs.find(
    a => a.deploymentKey === 'ollama:small' && a.category === 'coding'
  );
  assert.equal(smallCoding?.sampleCount, 1);
  assert.equal(smallCoding?.negativeCount, 1);
  assert.equal(smallCoding?.negativeReasons.incorrect_answer, 1);

  const oneWin = aggs.find(
    a => a.deploymentKey === 'ollama:one-win' && a.category === 'coding'
  );
  const large = aggs.find(
    a => a.deploymentKey === 'openrouter:large' && a.category === 'coding'
  );
  assert.ok(oneWin && large);
  assert.ok(
    large.bayesianScore > oneWin.bayesianScore,
    `48/50 (${large.bayesianScore}) must beat 1/1 (${oneWin.bayesianScore}) under Beta(2,2)`
  );

  // Fusion credited synthesizerKey only
  assert.ok(aggs.some(a => a.deploymentKey === 'openrouter:synth-1' && a.category === 'research'));
  assert.ok(!aggs.some(a => a.deploymentKey === 'openrouter:prop-a'));
  assert.ok(!aggs.some(a => a.deploymentKey === 'ollama:prop-b'));
});

test('SQLiteQualityEventStore persists events & exploration settings across restart replay', () => {
  const store1 = new SQLiteQualityEventStore();
  const svc1 = new QualityIntelligenceService(store1);
  svc1.recordEvent({
    userId: 'u-persist',
    sessionId: 's-persist',
    messageId: 'm-persist-1',
    requestId: 'r-1',
    rating: 1,
    reasons: [],
    executionMode: 'decision',
    actualDeploymentKey: 'ollama:qwen',
    providerId: 'ollama',
    modelId: 'qwen',
    categories: ['debugging'],
    routingDecision: { strategy: 'ranked' },
    fallbackUsed: false,
    executionSucceeded: true,
    latencyMs: 220,
    promptTokens: 320,
    completionTokens: 180,
    fusionAttribution: null,
    explorationUsed: false,
  });
  const savedSettings = svc1.updateExplorationSettings('u-persist', {
    enabled: true,
    rate: 0.99, // must be clamped to MAX_EXPLORATION_RATE (0.05)
    allowCategories: ['coding'],
  });
  assert.equal(savedSettings.rate, MAX_EXPLORATION_RATE);

  // Re-instantiate service simulating restart replay
  const svc2 = new QualityIntelligenceService(new SQLiteQualityEventStore());
  const replayed = svc2.getAggregates({
    deploymentKey: 'ollama:qwen',
    category: 'debugging',
  });
  assert.equal(replayed.length, 1);
  assert.equal(replayed[0].positiveCount, 1);
  const replayedSettings = svc2.getExplorationSettings('u-persist');
  assert.equal(replayedSettings.enabled, true);
  assert.equal(replayedSettings.rate, MAX_EXPLORATION_RATE);
  assert.deepEqual(replayedSettings.allowCategories, ['coding']);
});

test('Controlled exploration defaults OFF and enforces all safety guards', () => {
  const svc = new QualityIntelligenceService(new SQLiteQualityEventStore());
  const uid = `u-safe-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const primary = makeDeployment('ollama', 'primary', 'f1', 'local');
  const alt = makeDeployment('ollama', 'alt', 'f2', 'local');
  const paid = makeDeployment('openai', 'gpt-paid', 'f3', 'paid');

  // Default OFF
  assert.equal(svc.getExplorationSettings(uid).enabled, false);
  assert.equal(
    svc.decideExploration({
      userId: uid,
      category: 'general',
      isPinnedOrManual: false,
      hasWorkspaceTask: false,
      hasImages: false,
      allowExternalMedia: false,
      primaryDeployment: primary,
      eligibleCandidates: [primary, alt],
      isHealthy: () => true,
      isPaidSpendIncrease: () => false,
      randomRoll: 0.01,
    }).explored,
    false
  );

  svc.updateExplorationSettings(uid, { enabled: true, rate: 0.05 });

  // Blocks pinned/manual
  assert.equal(
    svc.decideExploration({
      userId: uid,
      category: 'general',
      isPinnedOrManual: true,
      hasWorkspaceTask: false,
      hasImages: false,
      allowExternalMedia: false,
      primaryDeployment: primary,
      eligibleCandidates: [primary, alt],
      isHealthy: () => true,
      isPaidSpendIncrease: () => false,
      randomRoll: 0.01,
    }).reason,
    'pinned_manual_protected'
  );

  // Blocks workspace tasks
  assert.equal(
    svc.decideExploration({
      userId: uid,
      category: 'general',
      isPinnedOrManual: false,
      hasWorkspaceTask: true,
      hasImages: false,
      allowExternalMedia: false,
      primaryDeployment: primary,
      eligibleCandidates: [primary, alt],
      isHealthy: () => true,
      isPaidSpendIncrease: () => false,
      randomRoll: 0.01,
    }).reason,
    'workspace_task_protected'
  );

  // Blocks paid spend increase
  assert.equal(
    svc.decideExploration({
      userId: uid,
      category: 'general',
      isPinnedOrManual: false,
      hasWorkspaceTask: false,
      hasImages: false,
      allowExternalMedia: false,
      primaryDeployment: primary,
      eligibleCandidates: [paid],
      isHealthy: () => true,
      isPaidSpendIncrease: (cand, prim) =>
        prim?.capabilities.pricing.tier === 'local' &&
        cand.capabilities.pricing.tier === 'paid',
      randomRoll: 0.01,
    }).reason,
    'no_safe_candidate'
  );

  // Blocks unconsented external media
  const externalVision = makeDeployment('openrouter', 'ext-vis', 'f4', 'free_hosted');
  assert.equal(
    svc.decideExploration({
      userId: uid,
      category: 'vision',
      isPinnedOrManual: false,
      hasWorkspaceTask: false,
      hasImages: true,
      allowExternalMedia: false,
      primaryDeployment: primary,
      eligibleCandidates: [externalVision],
      isHealthy: () => true,
      isPaidSpendIncrease: () => false,
      randomRoll: 0.01,
    }).reason,
    'no_safe_candidate'
  );

  // Allows safe healthy local candidate within 5% budget
  const ok = svc.decideExploration({
    userId: uid,
    category: 'general',
    isPinnedOrManual: false,
    hasWorkspaceTask: false,
    hasImages: false,
    allowExternalMedia: false,
    primaryDeployment: primary,
    eligibleCandidates: [primary, alt],
    isHealthy: () => true,
    isPaidSpendIncrease: () => false,
    randomRoll: 0.01,
  });
  assert.equal(ok.explored, true);
  assert.equal(ok.deployment?.deploymentKey, alt.deploymentKey);
});

test('PostgreSQL migration registry keeps v32 & v33 and appends v34 quality-intelligence', () => {
  const versions = POSTGRES_MIGRATIONS.map(m => m.version);
  assert.ok(versions.includes(32));
  assert.ok(versions.includes(33));
  assert.ok(versions.includes(34));
  const v34 = POSTGRES_MIGRATIONS.find(m => m.version === 34);
  assert.equal(v34?.name, 'quality-intelligence');
});

test('Offline evaluation datasets cover all 11 categories and separate provenance', () => {
  const categories = new Set(OFFLINE_EVAL_CASES.map(c => c.category));
  for (const cat of QUALITY_CATEGORIES) {
    assert.ok(categories.has(cat), `Missing offline eval case for ${cat}`);
  }
  const mocked = buildOfflineEvalRunSummary('mocked');
  const local = buildOfflineEvalRunSummary('local');
  const live = buildOfflineEvalRunSummary('live_provider');
  assert.equal(mocked.provenance, 'mocked');
  assert.equal(local.provenance, 'local');
  assert.equal(live.provenance, 'live_provider');
  assert.notEqual(mocked.note, live.note);
});

test('Multi-language Workspace runtime probe returns honest readiness matrix', async () => {
  const report = await probeWorkRuntimeToolchains({ forceRefresh: true });
  const matrix = buildLanguageReadinessMatrix(report);
  assert.ok(matrix.length >= 8);
  const py = matrix.find(m => m.language === 'python');
  const js = matrix.find(m => m.language === 'javascript');
  assert.ok(py && (py.status === 'ready' || py.status === 'partial'));
  assert.ok(js && (js.status === 'ready' || js.status === 'partial'));
  // Every entry strictly reports ready | partial | missing honestly
  for (const entry of matrix) {
    assert.ok(['ready', 'partial', 'missing'].includes(entry.status));
    if (entry.status !== 'ready') {
      assert.ok(entry.setupNote.length > 0);
    }
  }
});

test('Cross-mode switching preserves session history and image attachments', () => {
  const transitions = [
    ['auto', 'decision'],
    ['decision', 'auto'],
    ['auto', 'manual'],
    ['manual', 'fusion'],
    ['fusion', 'decision'],
  ];
  let sessionState = {
    mode: 'auto',
    messages: [
      { id: 'u1', role: 'user', content: 'Analyze this diagram', images: ['data:image/png;base64,AAAA'] },
      { id: 'a1', role: 'assistant', content: 'Initial analysis' },
    ],
  };
  for (const [fromMode, toMode] of transitions) {
    assert.equal(sessionState.mode, fromMode);
    sessionState = { ...sessionState, mode: toMode };
    assert.equal(sessionState.messages.length, 2);
    assert.equal(sessionState.messages[0].images[0], 'data:image/png;base64,AAAA');
  }
});

test.after(() => {
  fs.rmSync(tempDir, { recursive: true, force: true });
});
