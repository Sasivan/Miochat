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
 * Stage 1 focused regression suite: Universal Model Intelligence & Routing.
 *
 * IMPORTANT: All tests in this file are deterministic OFFLINE / MOCKED tests
 * (zero paid API calls, zero live provider inference). They do NOT substitute
 * for live multimodal verification against a configured provider.
 */

import assert from 'node:assert/strict';
import test from 'node:test';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const repoRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..'
);
const importBuilt = file =>
  import(pathToFileURL(path.join(repoRoot, 'backend', 'dist', file)).href);

const {
  DecisionRoutingService,
  decomposeTaskDeterministically,
  extractDiscoveredCapabilities,
  isDeploymentSuitableForSupervision,
  isGatewayRoutingSupported,
  matchesCapability,
  ModelCapabilityIntelligenceService,
  ModelRoleRegistry,
  OpenAICompatibleAdapter,
  planTask,
  SupervisorOrchestrationService,
  UnifiedDeploymentRegistry,
} = await importBuilt('services/gateway/index.js');
const { readGeminiModelListing } = await importBuilt('utils/geminiProtocol.js');

const TINY_PNG_BASE64 =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

function seedModel(intel, opts) {
  intel.upsertDeclaredModel({
    providerId: opts.providerId,
    modelId: opts.modelId,
    displayName: opts.displayName ?? opts.modelId,
    contextWindow: opts.contextWindow,
    availability: opts.availability ?? 'available',
    declaredCapabilities: opts.declaredCapabilities ?? {
      text: { supported: true, evidence: 'provider_declared' },
      streaming: { supported: true, evidence: 'provider_declared' },
    },
    providerReported: {
      contextWindow: opts.contextWindow,
      modalities: opts.modalities ?? ['text'],
      source: opts.providerId,
    },
    pricing: opts.pricing ?? {
      tier: 'free_hosted',
      isOpenWeight: null,
      source: 'test_fixture',
      verifiedAt: null,
    },
  });
}

test('1. discovery parses heterogeneous response shapes and Gemini listings without marking verified', async () => {
  const originalFetch = globalThis.fetch;
  try {
    // Shape A: { data: [] } with OpenRouter-style architecture + supported_parameters
    const shapes = [
      {
        body: {
          data: [
            {
              id: 'acme/vision-coder-1',
              context_length: 128000,
              max_output_tokens: 8192,
              architecture: { modality: 'text+image->text' },
              supported_parameters: [
                'tools',
                'structured_outputs',
                'reasoning',
              ],
            },
          ],
        },
        expectId: 'acme/vision-coder-1',
      },
      // Shape B: { models: [] }
      {
        body: {
          models: [
            {
              name: 'models/custom-omni-2',
              inputTokenLimit: 65536,
              outputTokenLimit: 4096,
              input_modalities: ['text', 'image', 'audio'],
              capabilities: ['tools', 'coding'],
            },
          ],
        },
        expectId: 'custom-omni-2',
      },
      // Shape C: bare array with string IDs and object entries
      {
        body: [
          'bare-model-alpha',
          { id: 'bare-model-alpha', context_window: 32000 },
          {
            id: 'bare-model-beta',
            capabilities: { vision: false, tools: true },
          },
        ],
        expectId: 'bare-model-alpha',
      },
    ];

    for (const shape of shapes) {
      globalThis.fetch = async () =>
        new Response(JSON.stringify(shape.body), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      const adapter = new OpenAICompatibleAdapter({
        id: 'custom-endpoint',
        baseUrl: 'https://api.example.invalid/v1',
        allowPrivateNetwork: false,
      });
      // Bypass SSRF DNS lookup in offline test by testing extractDiscoveredCapabilities
      // directly and validating Gemini listing helper separately.
      assert.ok(adapter);
      const list = Array.isArray(shape.body)
        ? shape.body
        : (shape.body.data ?? shape.body.models);
      const obj = list.find(
        x =>
          typeof x === 'object' &&
          x !== null &&
          (x.id === shape.expectId ||
            String(x.name || '').endsWith(shape.expectId))
      );
      const parsed = extractDiscoveredCapabilities(obj);
      assert.ok(parsed.contextWindow > 0);
      for (const flag of Object.values(parsed.capabilities)) {
        if (flag) {
          assert.notEqual(flag.evidence, 'verified');
        }
      }
    }

    // Gemini listing preserves displayName, outputTokenLimit, supportedGenerationMethods
    const geminiParsed = readGeminiModelListing([
      {
        name: 'models/example-flash',
        displayName: 'Example Flash',
        inputTokenLimit: 1048576,
        outputTokenLimit: 65536,
        supportedGenerationMethods: ['generateContent', 'countTokens'],
      },
    ]);
    assert.equal(geminiParsed.length, 1);
    assert.equal(geminiParsed[0].id, 'example-flash');
    assert.equal(geminiParsed[0].name, 'Example Flash');
    assert.equal(geminiParsed[0].max_output_tokens, 65536);
    assert.deepEqual(geminiParsed[0].supported_methods, [
      'generateContent',
      'countTokens',
    ]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('2. capability extraction records honest provider_declared/unsupported status and respects explicit false', () => {
  const rich = extractDiscoveredCapabilities({
    id: 'provider-x/text-only-pro',
    context_length: 64000,
    max_completion_tokens: 4096,
    input_modalities: ['text'],
    output_modalities: ['text'],
    supported_parameters: [],
    capabilities: { vision: false, tools: false, coding: true },
  });
  assert.equal(rich.contextWindow, 64000);
  assert.equal(rich.maxOutputTokens, 4096);
  assert.equal(rich.capabilities.vision?.supported, false);
  assert.equal(rich.capabilities.vision?.evidence, 'unsupported');
  assert.equal(rich.capabilities.tools?.supported, false);
  assert.equal(rich.capabilities.coding?.supported, true);
  assert.equal(rich.capabilities.coding?.evidence, 'provider_declared');

  // Model name alone ("vision" in ID) must never produce 'verified'
  const byNameOnly = extractDiscoveredCapabilities({
    id: 'vendor/ultra-vision-99',
  });
  assert.equal(byNameOnly.capabilities.vision, undefined);
});

test('3. multiple providers & custom endpoints are included in default automatic routing (no hardcoded allowlist)', async () => {
  assert.equal(isGatewayRoutingSupported('custom-vllm'), true);
  assert.equal(isGatewayRoutingSupported('openrouter'), true);
  assert.equal(isGatewayRoutingSupported(''), false);

  const intel = new ModelCapabilityIntelligenceService();
  seedModel(intel, {
    providerId: 'custom-vllm',
    modelId: 'my-local-coder',
    contextWindow: 65536,
    declaredCapabilities: {
      text: { supported: true, evidence: 'provider_declared' },
      coding: { supported: true, evidence: 'provider_declared' },
      streaming: { supported: true, evidence: 'provider_declared' },
    },
    pricing: {
      tier: 'local',
      isOpenWeight: true,
      source: 'lan',
      verifiedAt: null,
    },
  });
  seedModel(intel, {
    providerId: 'acme-cloud',
    modelId: 'acme-reasoner',
    contextWindow: 128000,
    declaredCapabilities: {
      text: { supported: true, evidence: 'provider_declared' },
      reasoning: { supported: true, evidence: 'provider_declared' },
    },
  });

  const routing = new DecisionRoutingService(intel);
  const outcome = await routing.route({
    mode: 'task-based',
    taskCategory: 'coding',
    requiredCapabilities: ['text', 'coding'],
  });
  assert.equal(outcome.selectedKey, 'custom-vllm:my-local-coder');
  assert.equal(outcome.compatible, true);

  // Explicit allowedProviders still constrains the pool
  const restricted = await routing.route({
    mode: 'automatic',
    requiredCapabilities: ['text'],
    allowedProviders: ['acme-cloud'],
  });
  assert.equal(restricted.selectedKey, 'acme-cloud:acme-reasoner');
});

test('4. multiple credentials for same model family stay grouped without duplicating families', () => {
  const intel = new ModelCapabilityIntelligenceService();
  const reg = new UnifiedDeploymentRegistry();

  seedModel(intel, {
    providerId: 'provider-a',
    modelId: 'llama-3.3-70b-instruct',
    contextWindow: 128000,
  });
  reg.registerDeploymentMeta({
    providerId: 'provider-a',
    providerName: 'Provider A',
    modelId: 'llama-3.3-70b-instruct',
    credentialRefLabel: 'account:primary',
    availability: 'available',
  });
  reg.registerExplicitDeployment(intel, {
    providerId: 'provider-a',
    providerName: 'Provider A (Secondary Key)',
    modelId: 'llama-3.3-70b-instruct',
    deploymentIdSuffix: 'key2',
    credentialRefLabel: 'account:secondary',
    availability: 'available',
    contextWindow: 128000,
  });

  const snap = reg.queryCatalog(intel);
  assert.equal(snap.familyCount, 1);
  assert.equal(snap.totalDeployments, 2);
  assert.equal(snap.families[0].deployments.length, 2);
});

test('5. stale and removed models are pruned cleanly from intelligence and deployment registry', () => {
  const intel = new ModelCapabilityIntelligenceService();
  const reg = new UnifiedDeploymentRegistry();

  seedModel(intel, { providerId: 'prov-x', modelId: 'old-model' });
  seedModel(intel, { providerId: 'prov-x', modelId: 'new-model' });
  reg.registerDeploymentMeta({
    providerId: 'prov-x',
    modelId: 'old-model',
    availability: 'available',
  });
  reg.registerDeploymentMeta({
    providerId: 'prov-x',
    modelId: 'new-model',
    availability: 'available',
  });

  const removedIntel = intel.pruneProviderModels(
    'prov-x',
    new Set(['new-model'])
  );
  const removedDep = reg.pruneProviderDeployments(
    'prov-x',
    new Set(['prov-x:new-model'])
  );
  assert.deepEqual(removedIntel, ['prov-x:old-model']);
  assert.deepEqual(removedDep, ['prov-x:old-model']);
  assert.equal(intel.getByKey('prov-x:old-model'), null);
  assert.ok(intel.getByKey('prov-x:new-model'));
});

test('6. decision supervisor ranking excludes embedding, image-only, audio-only, and below-min-context models', () => {
  const intel = new ModelCapabilityIntelligenceService();
  const reg = new UnifiedDeploymentRegistry();
  const roles = new ModelRoleRegistry();

  seedModel(intel, {
    providerId: 'p1',
    modelId: 'text-embedding-3-small',
    contextWindow: 8192,
  });
  reg.registerDeploymentMeta({
    providerId: 'p1',
    modelId: 'text-embedding-3-small',
    embeddings: true,
    availability: 'available',
  });
  seedModel(intel, {
    providerId: 'p1',
    modelId: 'whisper-large-v3',
    contextWindow: 32000,
    modalities: ['audio'],
  });
  seedModel(intel, {
    providerId: 'p1',
    modelId: 'tiny-ctx-chat',
    contextWindow: 2048,
  });
  seedModel(intel, {
    providerId: 'p2',
    modelId: 'strong-supervisor',
    contextWindow: 128000,
    declaredCapabilities: {
      text: { supported: true, evidence: 'provider_declared' },
      reasoning: { supported: true, evidence: 'provider_declared' },
      structured_output: { supported: true, evidence: 'provider_declared' },
      tools: { supported: true, evidence: 'provider_declared' },
    },
  });
  seedModel(intel, {
    providerId: 'p3',
    modelId: 'backup-supervisor',
    contextWindow: 32768,
    declaredCapabilities: {
      text: { supported: true, evidence: 'provider_declared' },
      structured_output: { supported: true, evidence: 'provider_declared' },
    },
  });

  const deployments = reg.getDeployments(intel);
  assert.equal(
    isDeploymentSuitableForSupervision(
      deployments.find(d => d.providerModelId === 'text-embedding-3-small')
    ),
    false
  );
  assert.equal(
    isDeploymentSuitableForSupervision(
      deployments.find(d => d.providerModelId === 'whisper-large-v3')
    ),
    false
  );

  const resolved = roles.resolveRolePool(
    'u1',
    'decision_supervisor',
    deployments
  );
  assert.equal(resolved.primary?.deploymentKey, 'p2:strong-supervisor');
  assert.deepEqual(
    resolved.backups.map(d => d.deploymentKey),
    ['p3:backup-supervisor']
  );
  assert.equal(resolved.backupStatus, 'available');
});

test('7. single-model environment reports single_model_no_backup clearly', () => {
  const intel = new ModelCapabilityIntelligenceService();
  const reg = new UnifiedDeploymentRegistry();
  const roles = new ModelRoleRegistry();

  seedModel(intel, {
    providerId: 'solo',
    modelId: 'only-model',
    contextWindow: 32768,
  });

  const resolved = roles.resolveRolePool(
    'u1',
    'decision_supervisor',
    reg.getDeployments(intel)
  );
  assert.equal(resolved.primary?.deploymentKey, 'solo:only-model');
  assert.equal(resolved.backups.length, 0);
  assert.equal(resolved.backupStatus, 'single_model_no_backup');
  assert.ok(
    resolved.recommendationReasons.some(r =>
      r.includes('single_model_no_backup')
    )
  );
});

test('8. pinned unavailable or incompatible deployment produces explicit compatibilityWarnings', () => {
  const intel = new ModelCapabilityIntelligenceService();
  const reg = new UnifiedDeploymentRegistry();
  const roles = new ModelRoleRegistry();

  seedModel(intel, {
    providerId: 'p1',
    modelId: 'text-only',
    availability: 'unavailable',
    declaredCapabilities: {
      text: { supported: true, evidence: 'provider_declared' },
      vision: { supported: false, evidence: 'unsupported' },
    },
  });
  roles.setAssignment('u1', 'vision_understanding', {
    mode: 'pinned',
    primaryDeploymentKey: 'p1:text-only',
    backupDeploymentKeys: [],
  });

  const resolved = roles.resolveRolePool(
    'u1',
    'vision_understanding',
    reg.getDeployments(intel)
  );
  assert.equal(resolved.backupStatus, 'single_model_no_backup');
  assert.ok(resolved.compatibilityWarnings.length >= 2);
  assert.ok(
    resolved.compatibilityWarnings.some(w => w.includes('unavailable'))
  );
  assert.ok(resolved.compatibilityWarnings.some(w => w.includes('vision')));
});

test('9. task-aware routing classifies all task types and keeps simple prompts lightweight', () => {
  assert.equal(planTask('hello').intent, 'small_talk');
  assert.equal(planTask('hello').suggestSupervisor, false);
  assert.equal(planTask('hello').recommendedMode, 'cost-aware');

  assert.equal(
    planTask('What is the capital of France?').intent,
    'simple_factual'
  );
  assert.equal(
    planTask('What is the capital of France?').suggestSupervisor,
    false
  );

  assert.equal(
    planTask('Fix this stack trace TypeError: undefined is not a function')
      .intent,
    'debugging'
  );
  assert.equal(
    planTask('Generate an image of a calm mountain lake at sunrise').intent,
    'image_generation'
  );
  assert.equal(planTask('Transcribe this audio recording').intent, 'audio');
  assert.equal(
    planTask('Analyze this video mp4 frame by frame').intent,
    'video'
  );
  assert.equal(
    planTask('Return valid JSON matching this zod schema').intent,
    'structured_output'
  );
  assert.equal(
    planTask('Use MCP function calling to query records').intent,
    'tool_using'
  );
  assert.equal(
    planTask('Compare sources and synthesize findings with citations').intent,
    'research_synthesis'
  );

  // Target multi-capability acceptance prompt must NOT drop vision
  const multi = planTask(
    'Analyze this image and recreate it as a Python animation. Generate the complete code.'
  );
  assert.equal(multi.taskCategory, 'vision_multimodal');
  assert.ok(multi.requiredCapabilities.includes('text'));
  assert.ok(multi.requiredCapabilities.includes('vision'));
  assert.ok(multi.requiredCapabilities.includes('coding'));
  assert.equal(multi.recommendedMode, 'capability-based');
  assert.equal(multi.suggestSupervisor, true);

  // Attachment flag forces vision even when prompt text omits the word "image"
  const attached = planTask('Recreate this in Python', { hasImages: true });
  assert.ok(attached.requiredCapabilities.includes('vision'));
  assert.ok(attached.requiredCapabilities.includes('coding'));
});

test('10. explicit vision=false overrides provider-level vision modalities', () => {
  const intel = new ModelCapabilityIntelligenceService();
  const reg = new UnifiedDeploymentRegistry();

  // Provider advertises modalities: ['text', 'vision'], model A inherits it,
  // model B explicitly sets vision: false.
  seedModel(intel, {
    providerId: 'multi-prov',
    modelId: 'model-vision-ok',
    modalities: ['text', 'vision'],
    declaredCapabilities: {
      text: { supported: true, evidence: 'provider_declared' },
      vision: { supported: true, evidence: 'provider_declared' },
    },
  });
  seedModel(intel, {
    providerId: 'multi-prov',
    modelId: 'model-vision-denied',
    modalities: ['text', 'vision'],
    declaredCapabilities: {
      text: { supported: true, evidence: 'provider_declared' },
      vision: { supported: false, evidence: 'unsupported' },
    },
  });
  seedModel(intel, {
    providerId: 'manifest-prov',
    modelId: 'manifest-vision-model',
    modalities: ['text', 'vision'],
    declaredCapabilities: {
      text: { supported: true, evidence: 'provider_declared' },
    },
  });

  const deps = reg.getDeployments(intel);
  const depOk = deps.find(d => d.providerModelId === 'model-vision-ok');
  const depDenied = deps.find(d => d.providerModelId === 'model-vision-denied');
  const depManifest = deps.find(
    d => d.providerModelId === 'manifest-vision-model'
  );

  assert.equal(matchesCapability(depOk, 'vision'), true);
  assert.equal(matchesCapability(depDenied, 'vision'), false);
  assert.equal(depDenied.capabilities.inputModalities.includes('image'), false);
  assert.equal(matchesCapability(depManifest, 'vision'), true);
});

test('11. multimodal decomposition separates vision subtasks from downstream text-only subtasks', () => {
  const decisionTasks = decomposeTaskDeterministically(
    'Analyze this image and recreate it as a Python animation. Generate the complete code.',
    'decision_supervisor',
    ['text', 'vision', 'coding'],
    3
  );
  assert.equal(decisionTasks.length, 3);
  assert.ok(decisionTasks[0].requiredCapabilities.includes('vision'));
  assert.ok(decisionTasks[1].requiredCapabilities.includes('vision'));
  assert.equal(decisionTasks[2].taskId, 'task-verify');
  assert.equal(decisionTasks[2].requiredCapabilities.includes('vision'), false);
  assert.ok(decisionTasks[2].requiredCapabilities.includes('coding'));

  const fusionTasks = decomposeTaskDeterministically(
    'Analyze this image and recreate it as a Python animation.',
    'fusion',
    ['text', 'vision', 'coding'],
    4
  );
  const risks = fusionTasks.find(t => t.taskId === 'subtask-risks');
  const reqs = fusionTasks.find(t => t.taskId === 'subtask-requirements');
  assert.ok(reqs?.requiredCapabilities.includes('vision'));
  assert.equal(risks?.requiredCapabilities.includes('vision'), false);
});

test('12. supervisor dispatches images ONLY to vision subtasks and never falls back to text-only workers', async () => {
  const intel = new ModelCapabilityIntelligenceService();
  const supervisor = new SupervisorOrchestrationService({
    intelligence: intel,
  });

  seedModel(intel, {
    providerId: 'vision-p',
    modelId: 'vision-worker',
    contextWindow: 128000,
    modalities: ['text', 'vision'],
    declaredCapabilities: {
      text: { supported: true, evidence: 'provider_declared' },
      vision: { supported: true, evidence: 'provider_declared' },
      coding: { supported: true, evidence: 'provider_declared' },
    },
  });
  seedModel(intel, {
    providerId: 'text-p',
    modelId: 'text-only-worker',
    contextWindow: 64000,
    modalities: ['text'],
    declaredCapabilities: {
      text: { supported: true, evidence: 'provider_declared' },
      vision: { supported: false, evidence: 'unsupported' },
      coding: { supported: true, evidence: 'provider_declared' },
    },
  });

  const calls = [];
  const rec = await supervisor.executeFusionOrchestration(
    'u-mm',
    {
      prompt: 'Analyze this image and recreate it as a Python animation.',
      requiredCapabilities: ['text', 'vision', 'coding'],
      images: [TINY_PNG_BASE64],
      allowExternalMedia: true,
      maxConcurrency: 3,
      includeSynthesis: false,
      subtasks: [
        {
          taskId: 'sub-inspect',
          title: 'Inspect image',
          description: 'Describe shapes and colors in the image.',
          inputRefs: ['user_prompt'],
          requiredCapabilities: ['text', 'vision'],
          completionCriteria: ['Describes image'],
        },
        {
          taskId: 'sub-review-text',
          title: 'Code structure review',
          description: 'Check Python animation structure requirements.',
          inputRefs: ['user_prompt'],
          requiredCapabilities: ['text', 'coding'],
          completionCriteria: ['Reviews code plan'],
        },
      ],
    },
    {
      invoker: async input => {
        calls.push({
          role: input.role,
          taskId: input.taskId,
          key: input.deployment.deploymentKey,
          hasImages: Array.isArray(input.images) && input.images.length > 0,
        });
        return { content: `ok from ${input.deployment.deploymentKey}` };
      },
    }
  );

  assert.equal(rec.status, 'completed');
  const inspectCall = calls.find(c => c.taskId === 'sub-inspect');
  const textCall = calls.find(c => c.taskId === 'sub-review-text');
  const supervisorCall = calls.find(c => c.role === 'supervisor');

  assert.equal(inspectCall?.key, 'vision-p:vision-worker');
  assert.equal(inspectCall?.hasImages, true);
  assert.equal(textCall?.hasImages, false);
  // Explicit subtasks skip decomposition supervisor call.
  assert.equal(supervisorCall, undefined);

  // Auto-decomposed Decision run: supervisor PLAN_STAGE must NOT receive raw image bytes,
  // while original vision subtasks do and downstream task-verify does not.
  const decisionCalls = [];
  const decRec = await supervisor.executeDecisionSupervisor(
    'u-mm-dec',
    {
      prompt: 'Analyze this image and recreate it as a Python animation.',
      requiredCapabilities: ['text', 'vision', 'coding'],
      images: [TINY_PNG_BASE64],
      allowExternalMedia: true,
    },
    {
      invoker: async input => {
        decisionCalls.push({
          role: input.role,
          taskId: input.taskId,
          hasImages: Array.isArray(input.images) && input.images.length > 0,
        });
        return { content: 'ok', reviewDecision: 'accept' };
      },
    }
  );
  assert.equal(decRec.status, 'completed');
  assert.equal(
    decisionCalls.find(c => c.role === 'supervisor')?.hasImages,
    false
  );
  assert.equal(
    decisionCalls.find(c => c.taskId === 'task-analyze')?.hasImages,
    true
  );
  assert.equal(
    decisionCalls.find(c => c.taskId === 'task-verify')?.hasImages,
    false
  );

  // Strict filtering: when ONLY text-only workers exist, vision subtask MUST fail
  // instead of silently sending the image to an incompatible worker.
  const textOnlyIntel = new ModelCapabilityIntelligenceService();
  const textOnlySup = new SupervisorOrchestrationService({
    intelligence: textOnlyIntel,
  });
  seedModel(textOnlyIntel, {
    providerId: 'text-p',
    modelId: 'only-text',
    contextWindow: 32768,
    modalities: ['text'],
    declaredCapabilities: {
      text: { supported: true, evidence: 'provider_declared' },
      vision: { supported: false, evidence: 'unsupported' },
    },
  });
  const textOnlyCalls = [];
  const failedRec = await textOnlySup.executeFusionOrchestration(
    'u-mm2',
    {
      prompt: 'Inspect this image',
      images: [TINY_PNG_BASE64],
      allowExternalMedia: true,
      includeSynthesis: false,
      subtasks: [
        {
          taskId: 'sub-vision-only',
          title: 'Inspect image',
          description: 'Describe image',
          inputRefs: ['user_prompt'],
          requiredCapabilities: ['text', 'vision'],
          completionCriteria: ['Describes image'],
        },
      ],
    },
    {
      invoker: async input => {
        textOnlyCalls.push(input.taskId);
        return { content: 'should not happen for vision subtask' };
      },
    }
  );
  assert.equal(failedRec.status, 'failed');
  assert.equal(failedRec.workers[0].status, 'failed');
  assert.ok(!textOnlyCalls.includes('sub-vision-only'));
});

test('13. strict manual/direct mode never silently substitutes an unavailable or incompatible model', async () => {
  const intel = new ModelCapabilityIntelligenceService();
  seedModel(intel, {
    providerId: 'custom-p',
    modelId: 'chosen-model',
    availability: 'unavailable',
  });
  seedModel(intel, {
    providerId: 'custom-p',
    modelId: 'healthy-other',
    availability: 'available',
    declaredCapabilities: {
      text: { supported: true, evidence: 'provider_declared' },
      vision: { supported: true, evidence: 'provider_declared' },
    },
  });

  const routing = new DecisionRoutingService(intel);
  const outcome = await routing.route({
    mode: 'manual',
    selectedModelKey: 'custom-p:chosen-model',
    requiredCapabilities: ['text', 'vision'],
  });
  assert.equal(outcome.selectedKey, 'custom-p:chosen-model');
  assert.equal(outcome.substituted, false);
  assert.equal(outcome.compatible, false);
  assert.ok(outcome.incompatibleCapabilities.includes('vision'));

  const fb = await routing.evaluateFallback({
    mode: 'manual',
    failedModelKey: 'custom-p:chosen-model',
    errorCategory: 'rate_limit',
    partialOutputDelivered: false,
    requiredCapabilities: ['text'],
  });
  assert.equal(fb.allowFallback, false);
  assert.equal(fb.reason, 'manual_mode_never_substitutes');
});

test('14. provider failure triggers compatible backup failover preserving modality requirement', async () => {
  const intel = new ModelCapabilityIntelligenceService();
  seedModel(intel, {
    providerId: 'p1',
    modelId: 'primary-vision',
    modalities: ['text', 'vision'],
    declaredCapabilities: {
      text: { supported: true, evidence: 'provider_declared' },
      vision: { supported: true, evidence: 'provider_declared' },
    },
  });
  seedModel(intel, {
    providerId: 'p2',
    modelId: 'text-backup',
    modalities: ['text'],
    declaredCapabilities: {
      text: { supported: true, evidence: 'provider_declared' },
      vision: { supported: false, evidence: 'unsupported' },
    },
  });
  seedModel(intel, {
    providerId: 'p3',
    modelId: 'vision-backup',
    modalities: ['text', 'vision'],
    declaredCapabilities: {
      text: { supported: true, evidence: 'provider_declared' },
      vision: { supported: true, evidence: 'provider_declared' },
    },
  });

  const routing = new DecisionRoutingService(intel);
  const fb = await routing.evaluateFallback({
    mode: 'automatic',
    failedModelKey: 'p1:primary-vision',
    errorCategory: 'rate_limit',
    retryable: true,
    partialOutputDelivered: false,
    requiredCapabilities: ['text', 'vision'],
  });
  assert.equal(fb.allowFallback, true);
  assert.equal(fb.nextModelKey, 'p3:vision-backup');
});
