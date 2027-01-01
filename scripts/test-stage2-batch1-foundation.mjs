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
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'miochat-batch1-test-'));
process.env.DATA_DIR = tmpDir;
process.env.DATABASE_BACKEND = 'sqlite';
process.env.JWT_SECRET = 'batch1-test-jwt-secret-0123456789abcdef';
process.env.ENCRYPTION_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
process.env.LOG_LEVEL = 'error';

const distUrl = rel =>
  pathToFileURL(path.resolve(process.cwd(), 'backend/dist', rel)).href;

const { initializePersistence, closePersistence, getStage5SQLiteDatabase } =
  await import(distUrl('persistence/index.js'));
const { POSTGRES_MIGRATIONS } = await import(
  distUrl('persistence/postgresMigrationRegistry.js')
);
const {
  buildDeploymentKey,
  parseDeploymentKey,
  isCanonicalDeploymentKey,
  resolveDeploymentKey,
  formatDisplayModelIdentity,
  evaluateCapability,
  evaluateAllCapabilities,
  evaluateCapabilityRequirements,
  parseStructuredSupervisorOutput,
  CatalogDiscoveryService,
  computeBoundedCooldownMs,
  SQLiteModelHealthStore,
  SQLiteUnifiedExecutionStore,
  UnifiedChatOrchestrator,
  InvalidLifecycleTransitionError,
  isTerminalLifecycleState,
  ExplainableRouter,
  GatewayProviderError,
  classifyFailoverAction,
  defaultCatalogDiscoveryService,
  createAuthorizedSupervisorInvoker,
  defaultSupervisorService,
} = await import(distUrl('services/gateway/index.js'));
const { createAuthorizedSupervisorInvoker: invokerFromBridge } = await import(
  distUrl('services/gateway/fusionBridge.js')
);

await initializePersistence({
  dialect: 'sqlite',
  env: process.env,
});

test.after(async () => {
  try {
    await closePersistence();
  } catch {
    // ignore teardown error
  }
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('1. Unified 10-state lifecycle enforces valid transitions, single terminal event, timeout, cancellation, and all 4 modes', () => {
  const store = new SQLiteUnifiedExecutionStore();
  const orch = new UnifiedChatOrchestrator(store);

  const modes = ['direct', 'auto', 'decision', 'fusion'];
  for (const mode of modes) {
    const reqId = `life-${mode}-1`;
    const events = [];
    orch.subscribe(reqId, ev => events.push(ev.state));
    const { record } = orch.createRequest({
      requestId: reqId,
      userId: 'u1',
      mode,
      requestedDeploymentKey: 'ollama:llama3.2:3b',
    });
    assert.equal(record.state, 'CREATED');

    orch.transition(reqId, 'CLASSIFYING');
    orch.transition(reqId, 'ROUTING');
    orch.transition(reqId, 'EXECUTING', {
      selectedDeploymentKey: 'ollama:llama3.2:3b',
    });
    orch.transition(reqId, 'STREAMING');
    orch.ensureTerminal(reqId, 'COMPLETED', {
      actualDeploymentKey: 'ollama:llama3.2:3b',
      latencyMs: 120,
      ttftMs: 40,
    });
    // Second ensureTerminal must be idempotent and never emit a duplicate terminal event.
    orch.ensureTerminal(reqId, 'FAILED', { errorMessage: 'should-ignore' });
    const loaded = orch.get('u1', reqId);
    assert.equal(loaded?.state, 'COMPLETED');
    assert.equal(
      events.filter(s => isTerminalLifecycleState(s)).length,
      1
    );
    assert.throws(
      () => orch.transition(reqId, 'EXECUTING'),
      InvalidLifecycleTransitionError
    );
  }

  // Invalid jump directly from CREATED -> STREAMING must throw loudly.
  const badId = 'life-invalid-jump';
  orch.createRequest({ requestId: badId, userId: 'u1', mode: 'auto' });
  assert.throws(
    () => orch.transition(badId, 'STREAMING'),
    InvalidLifecycleTransitionError
  );

  // Cancellation aborts controller and transitions to CANCELLED exactly once.
  const cancelId = 'life-cancel';
  const { controller } = orch.createRequest({
    requestId: cancelId,
    userId: 'u1',
    mode: 'decision',
  });
  orch.transition(cancelId, 'CLASSIFYING');
  assert.equal(orch.cancel('u2', cancelId), false); // Ownership enforced
  assert.equal(orch.cancel('u1', cancelId, 'User clicked stop'), true);
  assert.equal(controller.signal.aborted, true);
  assert.equal(orch.get('u1', cancelId)?.state, 'CANCELLED');
  assert.equal(orch.cancel('u1', cancelId), false);

  // Timeout and NO_ELIGIBLE_MODEL terminal states
  const timeoutId = 'life-timeout';
  orch.createRequest({ requestId: timeoutId, userId: 'u1', mode: 'fusion' });
  orch.ensureTerminal(timeoutId, 'TIMED_OUT', { errorCategory: 'timeout' });
  assert.equal(orch.get('u1', timeoutId)?.state, 'TIMED_OUT');

  const noEligibleId = 'life-no-eligible';
  orch.createRequest({
    requestId: noEligibleId,
    userId: 'u1',
    mode: 'auto',
  });
  orch.ensureTerminal(noEligibleId, 'NO_ELIGIBLE_MODEL');
  assert.equal(orch.get('u1', noEligibleId)?.state, 'NO_ELIGIBLE_MODEL');
});

test('2. Startup orphan recovery marks interrupted SQL executions FAILED and never auto-reruns non-idempotent tools', () => {
  const store1 = new SQLiteUnifiedExecutionStore();
  const orch1 = new UnifiedChatOrchestrator(store1);

  // Case A: non-idempotent tool execution in progress
  orch1.createRequest({
    requestId: 'orphan-tool-1',
    userId: 'u1',
    mode: 'decision',
    workspaceTaskId: 'wt-123',
    hasNonIdempotentTools: true,
    idempotencyKey: 'idem-tool-1',
  });
  orch1.transition('orphan-tool-1', 'CLASSIFYING');
  orch1.transition('orphan-tool-1', 'ROUTING');
  orch1.transition('orphan-tool-1', 'EXECUTING');

  // Case B: idempotent request stuck before execution
  orch1.createRequest({
    requestId: 'orphan-safe-1',
    userId: 'u1',
    mode: 'direct',
    hasNonIdempotentTools: false,
    idempotencyKey: 'idem-safe-1',
  });

  // Simulate process restart with a brand new orchestrator reading SQLite.
  const orch2 = new UnifiedChatOrchestrator(new SQLiteUnifiedExecutionStore());
  const report = orch2.recoverOrphanedExecutions();
  assert.ok(report.markedFailed.includes('orphan-tool-1'));
  assert.ok(report.markedFailed.includes('orphan-safe-1'));
  assert.ok(!report.recoverableIds.includes('orphan-tool-1'));
  assert.ok(report.recoverableIds.includes('orphan-safe-1'));

  const toolRec = orch2.get('u1', 'orphan-tool-1');
  assert.equal(toolRec?.state, 'FAILED');
  assert.equal(toolRec?.terminalReason, 'interrupted_by_restart');

  const safeRec = orch2.get('u1', 'orphan-safe-1');
  assert.equal(safeRec?.state, 'FAILED');
  assert.equal(
    safeRec?.terminalReason,
    'interrupted_before_execution_safe_to_retry'
  );
});

test('3. Zod structured supervisor parser preserves subtasks, reviewDecision, reviewIssues, correctionTargetTaskIds, evidence, and rejects malformed JSON', () => {
  const validPayload = JSON.stringify({
    summary: 'Analyzed diagram and planned two subtasks.',
    reviewDecision: 'revise',
    reviewIssues: ['Missing unit test for edge case'],
    correctionTargetTaskIds: ['t-2'],
    evidence: ['Observed 2-layer architecture diagram'],
    subtasks: [
      {
        taskId: 't-1',
        title: 'Inspect image',
        description: 'Extract labels from diagram',
        requiredCapabilities: ['vision'],
      },
      {
        taskId: 't-2',
        title: 'Write implementation',
        description: 'Generate Python animation',
        requiredCapabilities: ['coding'],
        inputRefs: ['t-1'],
      },
    ],
  });
  const fenced = '```json\n' + validPayload + '\n```';
  const parsed = parseStructuredSupervisorOutput({
    rawContent: fenced,
    role: 'supervisor',
    requireStructured: true,
  });
  assert.equal(parsed.ok, true);
  assert.equal(parsed.output?.reviewDecision, 'request_correction');
  assert.deepEqual(parsed.output?.reviewIssues, ['Missing unit test for edge case']);
  assert.deepEqual(parsed.output?.correctionTargetTaskIds, ['t-2']);
  assert.deepEqual(parsed.output?.evidence, ['Observed 2-layer architecture diagram']);
  assert.equal(parsed.output?.subtasks?.length, 2);
  assert.equal(parsed.output?.subtasks?.[0].requiredCapabilities[0], 'vision');

  // Malformed JSON must fail explicitly instead of silently dropping data.
  const bad = parseStructuredSupervisorOutput({
    rawContent: '{ "subtasks": [ { broken',
    role: 'supervisor',
    requireStructured: true,
  });
  assert.equal(bad.ok, false);
  assert.ok(bad.error && bad.error.length > 0);
});

test('4. SWR catalog discovery handles slow Ollama (>350ms), deduplicates concurrent refreshes, distinguishes empty vs unavailable, and preserves stale cache on failure', async () => {
  const discovery = new CatalogDiscoveryService();
  let calls = 0;

  // Slow Ollama (>350ms old cutoff) succeeds cleanly!
  const slowDiscover = async () => {
    calls += 1;
    await new Promise(r => setTimeout(r, 420));
    return [{ id: 'qwen2.5-coder:7b' }, { id: 'llava:13b' }];
  };
  const [r1, r2] = await Promise.all([
    discovery.getModels('u1', {
      providerId: 'ollama',
      timeoutMs: 2_000,
      staleAfterMs: 5_000,
      discover: slowDiscover,
    }),
    discovery.getModels('u1', {
      providerId: 'ollama',
      timeoutMs: 2_000,
      staleAfterMs: 5_000,
      discover: slowDiscover,
    }),
  ]);
  assert.equal(calls, 1, 'Concurrent refreshes must deduplicate');
  assert.equal(r1.status, 'ready');
  assert.equal(r2.models.length, 2);

  // Cached lookup returns immediately without re-invoking discover
  const cached = await discovery.getModels('u1', {
    providerId: 'ollama',
    timeoutMs: 2_000,
    staleAfterMs: 30_000,
    discover: async () => {
      throw new Error('Should not be called while cache is fresh');
    },
  });
  assert.equal(cached.stale, false);
  assert.equal(cached.status, 'ready');
  assert.equal(cached.models.length, 2);

  // forceRefresh failure preserves stale cached models instead of wiping them
  const fallback = await discovery.getModels(
    'u1',
    {
      providerId: 'ollama',
      timeoutMs: 1_000,
      staleAfterMs: 1,
      discover: async () => {
        throw new Error('Connection refused');
      },
    },
    { forceRefresh: true }
  );
  assert.equal(fallback.models.length, 2);
  assert.equal(fallback.status, 'unavailable');
  assert.equal(fallback.servedFromCache, true);

  // Empty catalog is distinct from unavailable
  const empty = await discovery.getModels('u1', {
    providerId: 'empty-prov',
    timeoutMs: 1_000,
    discover: async () => [],
  });
  assert.equal(empty.status, 'empty');
  assert.equal(empty.models.length, 0);

  // Ensure defaultCatalogDiscoveryService and invoker helper are exported cleanly
  assert.ok(defaultCatalogDiscoveryService);
  assert.equal(typeof (createAuthorizedSupervisorInvoker ?? invokerFromBridge), 'function');
});

test('5. Canonical tri-state capability contract separates SUPPORTED / UNSUPPORTED / UNKNOWN and blocks non-vision specialists', () => {
  // Explicit model false overrides provider-declared vision modality
  const conflict = evaluateCapability(
    {
      providerId: 'custom',
      modelId: 'text-only-v1',
      providerModalities: ['text', 'vision'],
      evidenceFlags: {
        vision: { supported: false, evidence: 'unsupported' },
      },
    },
    'vision'
  );
  assert.equal(conflict.state, 'UNSUPPORTED');

  // Specialist embedding/TTS model never gets inferred as vision SUPPORTED
  const embed = evaluateCapability(
    {
      providerId: 'openai',
      modelId: 'text-embedding-3-small',
      providerModalities: ['text', 'vision'],
    },
    'vision'
  );
  assert.notEqual(embed.state, 'SUPPORTED');
  assert.equal(embed.state, 'UNKNOWN');

  // Unknown model without modality evidence evaluates strictly to UNKNOWN
  const unk = evaluateCapability(
    {
      providerId: 'custom',
      modelId: 'mystery-chat-v1',
    },
    'vision'
  );
  assert.equal(unk.state, 'UNKNOWN');

  // Confirmed vision model evaluates to SUPPORTED
  const ok = evaluateCapability(
    {
      providerId: 'ollama',
      modelId: 'llava:13b',
      modelInputModalities: ['text', 'image'],
    },
    'vision'
  );
  assert.equal(ok.state, 'SUPPORTED');

  const allCaps = evaluateAllCapabilities({
    providerId: 'ollama',
    modelId: 'llava:13b',
    modelInputModalities: ['text', 'image'],
  });
  assert.equal(allCaps.vision.state, 'SUPPORTED');
  assert.equal(allCaps.text.state, 'SUPPORTED');

  const reqCheck = evaluateCapabilityRequirements(
    { providerId: 'custom', modelId: 'mystery-chat-v1' },
    { hardRequired: ['vision'] }
  );
  assert.equal(reqCheck.eligible, false);
  assert.ok(reqCheck.hardUnknown.includes('vision'));
});

test('6. Canonical DeploymentKey handles Ollama colons, legacy slash/bare resolution, and duplicate ambiguity', () => {
  const ollamaKey = buildDeploymentKey('ollama', 'qwen2.5-coder:7b');
  assert.equal(ollamaKey, 'ollama:qwen2.5-coder:7b');
  assert.equal(isCanonicalDeploymentKey(ollamaKey), true);
  assert.deepEqual(parseDeploymentKey(ollamaKey), {
    providerId: 'ollama',
    modelId: 'qwen2.5-coder:7b',
    deploymentKey: 'ollama:qwen2.5-coder:7b',
  });

  const known = [
    {
      deploymentKey: 'prov-a:shared-model',
      providerId: 'prov-a',
      modelId: 'shared-model',
    },
    {
      deploymentKey: 'prov-b:shared-model',
      providerId: 'prov-b',
      modelId: 'shared-model',
    },
    {
      deploymentKey: 'ollama:llama3.2:3b',
      providerId: 'ollama',
      modelId: 'llama3.2:3b',
    },
  ];
  const resolvedSlash = resolveDeploymentKey('prov-a/shared-model', known);
  assert.equal(resolvedSlash.resolved?.deploymentKey, 'prov-a:shared-model');

  const ambiguous = resolveDeploymentKey('shared-model', known);
  assert.equal(ambiguous.source, 'ambiguous');
  assert.equal(ambiguous.resolved, null);

  const uniqueBare = resolveDeploymentKey('llama3.2:3b', known);
  assert.equal(uniqueBare.resolved?.deploymentKey, 'ollama:llama3.2:3b');

  const display = formatDisplayModelIdentity({
    deploymentKey: 'prov-a:shared-model',
  });
  assert.equal(display, 'prov-a:shared-model');
});

test('7. Failover classifies empty_output as bounded retryable failover while auth stays non-retryable on same key', () => {
  const emptyAction = classifyFailoverAction('empty_output', false);
  assert.equal(emptyAction.action, 'failover_backup');
  assert.equal(emptyAction.shouldApplyCooldown, true);
  assert.ok(
    emptyAction.cooldownFallbackMs > 0 &&
      emptyAction.cooldownFallbackMs <= 60_000
  );
  assert.equal(emptyAction.allowBackup, true);

  const partialAction = classifyFailoverAction('empty_output', true);
  assert.equal(partialAction.action, 'stop_preserve_partial');

  const authAction = classifyFailoverAction('auth', false);
  assert.equal(authAction.allowRetrySame, false);
  assert.equal(authAction.shouldQuarantineCredential, true);
});

test('8. SQL health & cooldown persistence survives ExplainableRouter restart with bounded cooldown and model-scoped isolation', () => {
  const healthStore = new SQLiteModelHealthStore();
  const router1 = new ExplainableRouter(healthStore);

  const now = Date.now();
  const keyA = 'prov-x:model-a';
  const keyB = 'prov-x:model-b';
  router1.recordSuccess(keyB, 150, now, 'prov-x', 'model-b');
  router1.recordFailure(
    keyA,
    new GatewayProviderError({
      category: 'empty_output',
      providerId: 'prov-x',
      model: 'model-a',
      retryable: true,
      modelScoped: true,
      retryAfterMs: 12_000,
      message: 'Empty stream',
    }),
    now
  );

  // Max cooldown must always be bounded (never permanently blacklisted).
  const maxCd = computeBoundedCooldownMs({
    category: 'rate_limit',
    consecutiveFailures: 99,
    retryAfterMs: 999_999_999,
    modelScoped: true,
  });
  assert.ok(maxCd <= 10 * 60_000);

  // Simulate process restart with fresh ExplainableRouter hydrated from SQLite.
  const router2 = new ExplainableRouter(new SQLiteModelHealthStore());
  const recA = router2.getHealthSnapshot(keyA, now);
  const recB = router2.getHealthSnapshot(keyB, now);
  assert.equal(router2.isInCooldown(keyA, now), true, 'Cooldown must persist across restart');
  assert.equal(router2.isInCooldown(keyB, now), false, 'Model-scoped cooldown must not taint sibling model');
  assert.ok(recA.cooldownUntilMs > now, 'Cooldown timestamp must persist');
  assert.equal(recB.successes, 1);

  // Verify SQLite table directly has persisted rows
  const db = getStage5SQLiteDatabase();
  const row = db
    .prepare('SELECT deployment_key, health_state FROM model_health_state WHERE deployment_key = ?')
    .get(keyA);
  assert.equal(row?.deployment_key, keyA);
  assert.ok(['degraded', 'cooldown'].includes(row?.health_state));
});

test('9. PostgreSQL migration registry appends v33 execution-foundation without altering v32', () => {
  const v32 = POSTGRES_MIGRATIONS.find(m => m.version === 32);
  const v33 = POSTGRES_MIGRATIONS.find(m => m.version === 33);
  assert.ok(v32, 'Migration v32 must remain intact');
  assert.ok(v33, 'Migration v33 must be registered');
  assert.equal(v33.name, 'execution-foundation');
  assert.match(v33.sql, /model_health_state/);
  assert.match(v33.sql, /unified_execution_requests/);
  assert.ok(defaultSupervisorService);
});
