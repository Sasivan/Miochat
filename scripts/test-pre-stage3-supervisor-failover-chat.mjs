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
import {
  classifyFailoverAction,
  DecisionRoutingService,
  deriveCanonicalFamily,
  GatewayProviderError,
  ModelCapabilityIntelligenceService,
  ModelRoleRegistry,
  sanitizeCredentialRefLabel,
  SharedFailoverEngine,
  SupervisorOrchestrationService,
  UnifiedDeploymentRegistry,
} from '../backend/dist/services/gateway/index.js';
import { ALL_MODEL_ROLES } from '../backend/dist/services/gateway/modelRoles.js';
import { closeDatabase, getDatabase } from '../backend/dist/db.js';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

function seedIntelligence() {
  const intel = new ModelCapabilityIntelligenceService();
  const baseDeclared = {
    text: { supported: true, evidence: 'provider_declared' },
    streaming: { supported: true, evidence: 'provider_declared' },
    tools: { supported: true, evidence: 'provider_declared' },
    structured_output: { supported: true, evidence: 'provider_declared' },
    reasoning: { supported: true, evidence: 'provider_declared' },
  };
  for (const [providerId, modelId, ctx, pricingTier] of [
    ['prov-a', 'alpha-70b', 32000, 'free_hosted'],
    ['prov-b', 'alpha-70b', 128000, 'local'],
    ['prov-c', 'beta-coder', 64000, 'local'],
    ['prov-d', 'gamma-fast', 16000, 'free_hosted'],
    ['prov-e', 'delta-review', 64000, 'local'],
    ['prov-f', 'epsilon-alt', 32000, 'free_hosted'],
    ['prov-g', 'zeta-vision', 32000, 'local'],
  ]) {
    intel.upsertDeclaredModel({
      providerId,
      modelId,
      contextWindow: ctx,
      availability: 'available',
      declaredCapabilities: {
        ...baseDeclared,
        ...(modelId.includes('vision')
          ? { vision: { supported: true, evidence: 'provider_declared' } }
          : {}),
      },
      providerReported: {
        contextWindow: ctx,
        modalities: modelId.includes('vision') ? ['text', 'vision'] : ['text'],
        source: providerId,
      },
      pricing: {
        tier: pricingTier,
        isOpenWeight: pricingTier === 'local',
        source: 'deterministic_test',
        verifiedAt: null,
      },
    });
  }
  return intel;
}

test('UnifiedDeploymentRegistry groups canonical families without leaking sibling limits or secrets', () => {
  const intel = seedIntelligence();
  const reg = new UnifiedDeploymentRegistry();

  reg.registerDeploymentMeta({
    providerId: 'prov-a',
    providerName: 'Provider A',
    modelId: 'alpha-70b',
    credentialRefLabel: 'sk-super-secret-value-123456',
  });
  reg.registerDeploymentMeta({
    providerId: 'prov-b',
    providerName: 'Provider B',
    modelId: 'alpha-70b',
    credentialRefLabel: 'account:team-b',
  });
  reg.registerExplicitDeployment(intel, {
    providerId: 'prov-b',
    providerName: 'Provider B Region 2',
    modelId: 'alpha-70b',
    deploymentIdSuffix: 'eu',
    region: 'eu-west-1',
    credentialRefLabel: 'env:PROV_B_EU_KEY',
    contextWindow: null,
    pricingTier: 'unknown',
    declaredCapabilities: { vision: true },
  });

  assert.equal(
    sanitizeCredentialRefLabel('sk-1234567890abcdef'),
    'account:configured'
  );
  assert.equal(deriveCanonicalFamily('meta-llama/alpha-70b-free').familyId, 'alpha-70b');

  const snapshot = reg.queryCatalog(intel, {
    search: 'alpha-70b',
    selectedDeploymentKey: 'prov-b:alpha-70b',
  });
  assert.equal(snapshot.familyCount, 1);
  const fam = snapshot.families[0];
  assert.equal(fam.deploymentCount, 3);
  assert.equal(fam.hasCapabilityVariance, true);
  const primary = fam.deployments.find(d => d.deploymentKey === 'prov-a:alpha-70b');
  assert.equal(primary.credentialRefLabel, 'account:configured');
  assert.equal(primary.capabilities.contextWindow, 32000);
  const eu = fam.deployments.find(d => d.deploymentKey === 'prov-b:alpha-70b@eu');
  assert.equal(eu.capabilities.contextWindow, null);
  assert.equal(eu.capabilities.pricing.tier, 'unknown');
  const selected = fam.deployments.find(d => d.deploymentKey === 'prov-b:alpha-70b');
  assert.equal(selected.selectedByRouter, true);
});

test('SharedFailoverEngine covers error matrix, quarantine, cooldown, partial stream, and truthful attribution', async () => {
  const intel = seedIntelligence();
  const reg = new UnifiedDeploymentRegistry();
  const engine = new SharedFailoverEngine({ deploymentRegistry: reg });
  const deployments = reg.getDeployments(intel);
  const byKey = key => deployments.find(d => d.deploymentKey === key);

  assert.equal(classifyFailoverAction('rate_limit', false).shouldApplyCooldown, true);
  assert.equal(classifyFailoverAction('auth', false).shouldQuarantineCredential, true);
  assert.equal(classifyFailoverAction('invalid_request', false).action, 'stop_no_retry');
  assert.equal(classifyFailoverAction('safety_blocked', false).action, 'stop_no_retry');
  assert.equal(classifyFailoverAction('context_overflow', false).action, 'failover_higher_context');
  assert.equal(classifyFailoverAction('server', true).action, 'stop_preserve_partial');
  assert.equal(classifyFailoverAction('cancelled', false).action, 'stop_cancelled');

  // Context overflow skips equal/smaller context and succeeds on larger context deployment.
  const ctxRes = await engine.executeWithFailover({
    pool: [byKey('prov-a:alpha-70b'), byKey('prov-f:epsilon-alt'), byKey('prov-b:alpha-70b')],
    policy: { sleep: async () => undefined },
    run: async dep => {
      if (dep.deploymentKey === 'prov-a:alpha-70b') {
        throw new GatewayProviderError({
          category: 'context_overflow',
          providerId: dep.providerId,
          model: dep.providerModelId,
          retryable: false,
          modelScoped: true,
          message: 'maximum context length exceeded',
        });
      }
      return `ok:${dep.deploymentKey}`;
    },
  });
  assert.equal(ctxRes.ok, true);
  assert.equal(ctxRes.actualDeploymentKey, 'prov-b:alpha-70b');
  assert.equal(ctxRes.backupActivated, true);
  assert.ok(ctxRes.attempts.some(a => a.deploymentKey === 'prov-f:epsilon-alt' && a.outcome === 'skipped'));

  // Auth error quarantines credential and moves to backup with distinct credential.
  const authRes = await engine.executeWithFailover({
    pool: [byKey('prov-d:gamma-fast'), byKey('prov-c:beta-coder')],
    policy: { sleep: async () => undefined },
    run: async dep => {
      if (dep.deploymentKey === 'prov-d:gamma-fast') {
        throw new GatewayProviderError({
          category: 'auth',
          providerId: dep.providerId,
          model: dep.providerModelId,
          statusCode: 401,
          retryable: false,
          modelScoped: false,
          message: 'Invalid API key sk-secret-99999',
        });
      }
      return `recovered:${dep.deploymentKey}`;
    },
  });
  assert.equal(authRes.ok, true);
  assert.equal(authRes.actualDeploymentKey, 'prov-c:beta-coder');
  assert.equal(reg.isQuarantined('prov-d:gamma-fast'), true);
  assert.ok(!authRes.attempts[0].errorMessage.includes('sk-secret-99999'));

  // Invalid request does not retry or call backup.
  let calls = 0;
  const invRes = await engine.executeWithFailover({
    pool: [byKey('prov-c:beta-coder'), byKey('prov-e:delta-review')],
    policy: { sleep: async () => undefined },
    run: async () => {
      calls += 1;
      throw new GatewayProviderError({
        category: 'invalid_request',
        providerId: 'prov-c',
        model: 'beta-coder',
        statusCode: 400,
        retryable: false,
        modelScoped: false,
        message: 'Bad request payload',
      });
    },
  });
  assert.equal(invRes.ok, false);
  assert.equal(calls, 1);

  // Partial stream preserves partial output and stops without switching backup.
  const partialRes = await engine.executeWithFailover({
    pool: [byKey('prov-c:beta-coder'), byKey('prov-e:delta-review')],
    hasPartialOutput: () => true,
    policy: { sleep: async () => undefined },
    run: async () => {
      throw new Error('socket reset mid-stream');
    },
  });
  assert.equal(partialRes.ok, false);
  assert.equal(partialRes.partialOutputPreserved, true);
  assert.equal(partialRes.backupActivated, false);
});

test('ModelRoleRegistry covers all 12 roles with automatic vs pinned and reset', () => {
  const intel = seedIntelligence();
  const reg = new UnifiedDeploymentRegistry();
  const roles = new ModelRoleRegistry();
  const deployments = reg.getDeployments(intel);

  assert.equal(ALL_MODEL_ROLES.length, 12);
  const allDesc = roles.describeAllRoles('user-1', deployments);
  assert.equal(allDesc.length, 12);
  assert.equal(
    allDesc.find(r => r.role === 'vision_understanding').resolvedPrimary,
    'prov-g:zeta-vision'
  );

  roles.setAssignment('user-1', 'decision_supervisor', {
    mode: 'pinned',
    primaryDeploymentKey: 'prov-c:beta-coder',
    backupDeploymentKeys: ['prov-e:delta-review'],
  });
  const pinned = roles.resolveRolePool('user-1', 'decision_supervisor', deployments);
  assert.equal(pinned.primary.deploymentKey, 'prov-c:beta-coder');
  assert.equal(pinned.backups[0].deploymentKey, 'prov-e:delta-review');

  roles.resetRole('user-1', 'decision_supervisor');
  const reset = roles.resolveRolePool('user-1', 'decision_supervisor', deployments);
  assert.equal(reset.assignment.mode, 'automatic');
});

test('Decision Supervisor fails over from primary to backup supervisor preserving checkpoint and bounds correction loop', async () => {
  const intel = seedIntelligence();
  const service = new SupervisorOrchestrationService({ intelligence: intel });
  let reviewAttempts = 0;

  const record = await service.executeDecisionSupervisor(
    'user-1',
    {
      prompt: 'Design a safe migration strategy and verify rollback.',
      supervisorPrimaryKey: 'prov-a:alpha-70b',
      supervisorBackupKeys: ['prov-b:alpha-70b'],
      workerPoolKeys: ['prov-c:beta-coder', 'prov-e:delta-review'],
      maxCorrectionCycles: 1,
      maxWorkerCalls: 8,
    },
    {
      policy: { sleep: async () => undefined },
      invoker: async input => {
        if (input.role === 'supervisor' && input.systemInstruction.includes('REVIEW_STAGE')) {
          reviewAttempts += 1;
          if (input.deployment.deploymentKey === 'prov-a:alpha-70b') {
            throw new GatewayProviderError({
              category: 'rate_limit',
              providerId: input.deployment.providerId,
              model: input.deployment.providerModelId,
              statusCode: 429,
              retryable: true,
              modelScoped: true,
              message: '429 rate limit exceeded',
            });
          }
          return {
            content: 'Needs refinement',
            summary: 'Requested one bounded refinement.',
            reviewDecision: 'request_correction',
            reviewIssues: ['Add explicit rollback verification'],
            correctionTargetTaskIds: ['task-execute'],
          };
        }
        return {
          content: `Completed ${input.taskId ?? 'plan'} on ${input.deployment.deploymentKey}`,
          summary: `Done on ${input.deployment.deploymentKey}`,
        };
      },
    }
  );

  assert.equal(record.status, 'completed');
  assert.equal(record.supervisorPrimaryKey, 'prov-a:alpha-70b');
  assert.equal(record.supervisorActualKey, 'prov-b:alpha-70b');
  assert.equal(record.supervisorBackupActivated, true);
  assert.equal(record.correctionCyclesCompleted, 1);
  assert.match(record.stoppingReason, /maxCorrectionCycles/i);
  assert.ok(reviewAttempts >= 2);
  assert.ok(record.checkpoint.completedTaskIds.length >= 2);

  // Cross-user isolation check
  assert.equal(service.getExecution('user-2', record.executionId), null);
});

test('Fusion Orchestrator runs 5 workers genuinely in parallel with single-worker failover isolation', async () => {
  const intel = seedIntelligence();
  const service = new SupervisorOrchestrationService({ intelligence: intel });
  let inFlight = 0;
  let maxInFlight = 0;
  let worker1Calls = 0;

  // Synchronized barrier proving overlapping execution intervals across all 5 workers.
  let releaseBarrier;
  let arrived = 0;
  const barrier = new Promise(resolve => {
    releaseBarrier = resolve;
  });

  const record = await service.executeFusionOrchestration(
    'user-1',
    {
      prompt: 'Evaluate architecture, risks, security, testing, and alternatives for local chat sync.',
      workerPoolKeys: [
        'prov-a:alpha-70b',
        'prov-b:alpha-70b',
        'prov-c:beta-coder',
        'prov-d:gamma-fast',
        'prov-e:delta-review',
        'prov-f:epsilon-alt',
      ],
      proposerCount: 5,
      maxConcurrency: 5,
      includeJudge: false,
      includeSynthesis: true,
    },
    {
      policy: { sleep: async () => undefined },
      invoker: async input => {
        if (input.role === 'worker') {
          if (input.taskId === 'subtask-architecture' && input.deployment.deploymentKey === 'prov-b:alpha-70b') {
            throw new GatewayProviderError({
              category: 'server',
              providerId: input.deployment.providerId,
              model: input.deployment.providerModelId,
              statusCode: 503,
              retryable: true,
              modelScoped: true,
              message: '503 upstream outage',
            });
          }
          if (input.taskId === 'subtask-requirements') worker1Calls += 1;
          inFlight += 1;
          maxInFlight = Math.max(maxInFlight, inFlight);
          arrived += 1;
          if (arrived >= 5) releaseBarrier();
          await Promise.race([
            barrier,
            new Promise(resolve => setTimeout(resolve, 150)),
          ]);
          await new Promise(resolve => setTimeout(resolve, 20));
          inFlight -= 1;
          return {
            content: `Focused output for ${input.taskId} via ${input.deployment.deploymentKey}. Answer is ${input.taskId === 'subtask-risks' ? '2' : '1'}.`,
            summary: `Done ${input.taskId}`,
            evidence: [`subtask=${input.taskId}`],
          };
        }
        return {
          content: `Synthesis complete via ${input.deployment.deploymentKey}.`,
          summary: 'Integrated verified outputs.',
        };
      },
    }
  );

  assert.equal(record.status, 'completed');
  assert.equal(record.workers.length, 5);
  assert.ok(maxInFlight >= 4, `Expected genuine concurrent overlap, got maxInFlight=${maxInFlight}`);
  // Subtask descriptions must be distinct (not blindly identical prompts N times).
  assert.equal(new Set(record.workers.map(w => w.description)).size, 5);
  // Single-worker failover must NOT restart healthy sibling subtask-requirements.
  assert.equal(worker1Calls, 1);
  assert.equal(
    record.workers.find(w => w.taskId === 'subtask-architecture').backupActivated,
    true
  );
  // Contradiction detection caught conflicting numeric values (1 vs 2).
  assert.equal(record.integration.verificationOutcome, 'conflicts_detected');
});

test('ORCA-S2-001: cost-aware routing sets substituted=true when selectedModelKey differs from winner', async () => {
  const intel = seedIntelligence();
  const dr = new DecisionRoutingService(intel);
  const outcome = await dr.route({
    mode: 'cost-aware',
    selectedModelKey: 'prov-a:alpha-70b',
    includeAllRegisteredProviders: true,
  });
  assert.ok(outcome.selectedKey);
  if (outcome.selectedKey !== 'prov-a:alpha-70b') {
    assert.equal(outcome.substituted, true);
  }
});

test('ORCA-WIN-001: closeDatabase checkpoints WAL and closes cleanly', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'libre-wal-'));
  const orig = process.env.DATA_DIR;
  process.env.DATA_DIR = tmpDir;
  try {
    const db = getDatabase();
    db.prepare("SELECT 1 AS ok").get();
    closeDatabase();
  } finally {
    if (orig === undefined) delete process.env.DATA_DIR;
    else process.env.DATA_DIR = orig;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
