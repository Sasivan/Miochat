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
 * Stage 2 focused verification suite: Unified Chat & Execution Orchestration
 * (Direct, Auto, Decision, Fusion, Multimodal, Consent, Idempotency, Credentials, Security).
 *
 * IMPORTANT: Every test in this suite is OFFLINE / LOCAL (mocked or loopback HTTP).
 * Zero paid cloud inference or external API calls are executed.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { pathToFileURL } from 'node:url';
import express from 'express';

const testEnvDir = await fs.mkdtemp(
  path.join(os.tmpdir(), 'libre-stage2-unified-')
);
process.env.DATA_DIR = path.join(testEnvDir, 'data');
process.env.PLUGINS_DIR = path.join(testEnvDir, 'plugins');
process.env.JWT_SECRET = 'stage2-unified-chat-jwt-secret-at-least-32-chars';
process.env.ENCRYPTION_KEY = '9'.repeat(64);
process.env.FUSION_ENABLED = 'true';

const distUrl = rel =>
  pathToFileURL(path.resolve(process.cwd(), 'backend/dist', rel)).href;

const { encryptionService } = await import(
  distUrl('services/encryptionService.js')
);
const persistenceModule = await import(distUrl('persistence/index.js'));
const appPersistence = await persistenceModule.initializePersistence({
  dialect: 'sqlite',
  emailCodec: encryptionService,
  env: process.env,
});
const platformStorageModule = await import(
  distUrl('platform/storage/platformStorageRuntime.js')
);
await platformStorageModule.initializePlatformStorageRuntime({
  persistence: appPersistence,
  cipher: encryptionService,
  env: process.env,
});
const coordinationModule = await import(
  distUrl('platform/coordination/service.js')
);
const coordinator = await coordinationModule.initializeCoordinator();
const jobsModule = await import(distUrl('platform/jobs/index.js'));
const durableRuntime = jobsModule.initializeDurableJobRuntime({
  role: 'embedded',
  runWorker: false,
  handlers: new Map(),
  env: process.env,
});
const eventModule = await import(distUrl('platform/events/index.js'));
eventModule.initializeDurableEventGateway(durableRuntime.service, coordinator);

const [
  { authService },
  { userModel },
  { default: chatService },
  { personaService },
  { default: pluginService },
  { default: pluginCredentialsService },
  { default: ollamaService },
  { default: durableChatGenerationService },
  { default: chatRouter },
  { default: fusionRouter },
  {
    classifyProviderError,
    defaultSupervisorService,
    GeminiNativeAdapter,
    OpenAICompatibleAdapter,
    UploadValidationError,
    validateImageAttachments,
  },
  {
    checkDirectModelCompatibility,
    createAuthorizedSupervisorInvoker,
    resolveAutoModelForChatTurn,
  },
] = await Promise.all([
  import(distUrl('services/authService.js')),
  import(distUrl('models/userModel.js')),
  import(distUrl('services/chatService.js')),
  import(distUrl('services/personaService.js')),
  import(distUrl('services/pluginService.js')),
  import(distUrl('services/pluginCredentialsService.js')),
  import(distUrl('services/ollamaService.js')),
  import(distUrl('services/durableChatGenerationService.js')),
  import(distUrl('routes/chat.js')),
  import(distUrl('routes/fusion.js')),
  import(distUrl('services/gateway/index.js')),
  import(distUrl('services/gateway/fusionBridge.js')),
]);

// 1x1 PNG test payload
const TINY_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const TINY_PNG_DATA_URL = `data:image/png;base64,${TINY_PNG_BASE64}`;

// Create isolated test users (admin + two normal users)
const adminUser = await userModel.createUser({
  username: 'stage2_admin',
  email: 'stage2-admin@example.test',
  password: 'Stage2-Admin-Password-1!',
  role: 'admin',
  accountStatus: 'active',
});
const userA = await userModel.createUser({
  username: 'stage2_alice',
  email: 'stage2-alice@example.test',
  password: 'Stage2-Alice-Password-1!',
  role: 'user',
  accountStatus: 'active',
});
const userB = await userModel.createUser({
  username: 'stage2_bob',
  email: 'stage2-bob@example.test',
  password: 'Stage2-Bob-Password-1!',
  role: 'user',
  accountStatus: 'active',
});

const tokenA = await authService.issueSession(userA, {
  kind: 'signup',
  ip: '127.0.0.1',
  userAgent: 'stage2-test',
});
const tokenB = await authService.issueSession(userB, {
  kind: 'signup',
  ip: '127.0.0.1',
  userAgent: 'stage2-test',
});

// Mount production Express routers for API-level integration assertions
const app = express();
app.use(express.json({ limit: '25mb' }));
app.use('/api/chat', chatRouter);
app.use('/api/fusion', fusionRouter);
const server = http.createServer(app);
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const addr = server.address();
const apiBaseUrl = `http://127.0.0.1:${addr.port}`;

function seedCatalogOnSupervisor(supervisor) {
  const specs = [
    {
      providerId: 'ollama',
      providerName: 'Ollama (Local)',
      modelId: 'llama3.2:3b',
      availability: 'available',
      tier: 'local',
      caps: { text: true, streaming: true },
    },
    {
      providerId: 'ollama',
      providerName: 'Ollama (Local)',
      modelId: 'llava:7b',
      availability: 'available',
      tier: 'local',
      caps: { text: true, streaming: true, vision: true },
    },
    {
      providerId: 'cloud-alpha',
      providerName: 'Cloud Alpha',
      modelId: 'alpha-coder-32b',
      availability: 'available',
      tier: 'free_hosted',
      caps: { text: true, streaming: true, coding: true, reasoning: true },
    },
    {
      providerId: 'cloud-beta',
      providerName: 'Cloud Beta',
      modelId: 'beta-vision-pro',
      availability: 'available',
      tier: 'paid',
      caps: {
        text: true,
        streaming: true,
        vision: true,
        reasoning: true,
        tools: true,
      },
    },
  ];
  for (const spec of specs) {
    const declaredCapabilities = {
      text: { supported: true, evidence: 'provider_declared' },
      streaming: { supported: true, evidence: 'provider_declared' },
      ...(spec.caps.vision
        ? { vision: { supported: true, evidence: 'provider_declared' } }
        : {}),
      ...(spec.caps.coding
        ? { coding: { supported: true, evidence: 'provider_declared' } }
        : {}),
      ...(spec.caps.reasoning
        ? { reasoning: { supported: true, evidence: 'provider_declared' } }
        : {}),
      ...(spec.caps.tools
        ? { tools: { supported: true, evidence: 'provider_declared' } }
        : {}),
    };
    supervisor.intelligence.upsertDeclaredModel({
      providerId: spec.providerId,
      modelId: spec.modelId,
      displayName: spec.modelId,
      contextWindow: 65536,
      availability: spec.availability,
      declaredCapabilities,
      providerReported: {
        contextWindow: 65536,
        modalities: spec.caps.vision ? ['text', 'vision'] : ['text'],
        source: spec.providerId,
      },
      pricing: {
        tier: spec.tier,
        isOpenWeight: spec.tier === 'local',
        source: 'stage2_test',
        verifiedAt: null,
      },
    });
    supervisor.deploymentRegistry.registerDeploymentMeta({
      providerId: spec.providerId,
      providerName: spec.providerName,
      modelId: spec.modelId,
      availability: spec.availability,
      credentialRefLabel:
        spec.tier === 'local' ? 'local:ollama' : `account:${spec.providerId}`,
    });
  }
}

let cleanedUp = false;
async function cleanup() {
  if (cleanedUp) return;
  cleanedUp = true;
  server.closeAllConnections?.();
  if (server.listening) {
    await new Promise(resolve => server.close(() => resolve()));
  }
  await eventModule.closeDurableEventGateway();
  await jobsModule.closeDurableJobRuntime();
  await coordinationModule.closeCoordinator();
  await platformStorageModule.closePlatformStorageRuntime();
  await persistenceModule.closePersistence();
  await fs.rm(testEnvDir, { recursive: true, force: true });
}

after(async () => {
  await cleanup();
});

test('1. Direct mode preserves exact user model and reports compatibility warnings without substitution', async () => {
  seedCatalogOnSupervisor(defaultSupervisorService);
  const compat = await checkDirectModelCompatibility({
    userId: userA.id,
    providerId: 'ollama',
    model: 'llama3.2:3b',
    requiredCapabilities: ['text', 'vision'],
    supervisor: defaultSupervisorService,
  });
  assert.equal(compat.compatible, false);
  assert.ok(compat.incompatibleCapabilities.includes('vision'));
  assert.equal(compat.deploymentKey, 'ollama:llama3.2:3b');
  assert.equal(compat.isExternalProvider, false);
  assert.ok(compat.warnings.length >= 1);

  const cloudCompat = await checkDirectModelCompatibility({
    userId: userA.id,
    providerId: 'cloud-beta',
    model: 'beta-vision-pro',
    requiredCapabilities: ['text', 'vision'],
    supervisor: defaultSupervisorService,
  });
  assert.equal(cloudCompat.compatible, true);
  assert.equal(cloudCompat.isExternalProvider, true);
});

test('2. Auto mode resolves optimal model via Stage 1 intelligence without mutating session binding', async () => {
  seedCatalogOnSupervisor(defaultSupervisorService);
  // Install & activate an active vision-capable test plugin + local ollama mock
  const origGetAllPlugins = pluginService.getAllPlugins.bind(pluginService);
  const origGetApiKey = pluginService.getApiKey.bind(pluginService);
  const origGetModels = ollamaService.getModels.bind(ollamaService);
  const origStreamChat =
    ollamaService.generateChatStreamResponse.bind(ollamaService);
  const origGetPlugin = pluginService.getPlugin.bind(pluginService);

  pluginService.getAllPlugins = async () => [
    {
      id: 'stage2-vision-cloud',
      name: 'Stage2 Vision Cloud',
      type: 'completion',
      endpoint: 'https://api.example.invalid/v1/chat/completions',
      auth: { header: 'Authorization', prefix: 'Bearer ', key_env: 'S2_KEY' },
      model_map: ['s2-vision-model'],
      modalities: ['text', 'vision'],
      active: true,
      free_tier_status: 'free',
    },
  ];
  pluginService.getApiKey = async plugin =>
    plugin.id === 'stage2-vision-cloud' ? 'dummy-test-key' : null;
  ollamaService.getModels = async () => [
    { name: 'llama3.2:3b', details: { families: ['llama'] } },
  ];

  try {
    // Prompt with image selects an available vision-capable model
    const visionRoute = await resolveAutoModelForChatTurn({
      userId: userA.id,
      prompt: 'Describe what you see in this diagram',
      hasImages: true,
      attachmentCount: 1,
      supervisor: defaultSupervisorService,
    });
    assert.ok(visionRoute.selected);
    assert.equal(visionRoute.selected.providerType, 'plugin');
    assert.ok(
      ['s2-vision-model', 'beta-vision-pro'].includes(
        visionRoute.selected.model
      )
    );

    // Text-only prompt with soft capability keywords that aren't explicitly declared still falls back cleanly to hard caps
    const textRoute = await resolveAutoModelForChatTurn({
      userId: userA.id,
      prompt: 'Write a quick python hello world script',
      hasImages: false,
      supervisor: defaultSupervisorService,
    });
    assert.ok(textRoute.selected);
    assert.ok(
      ['llama3.2:3b', 's2-vision-model', 'alpha-coder-32b'].includes(
        textRoute.selected.model
      )
    );

    // Explicit soft-capability fallback: when only text+streaming is declared for a coding prompt, Auto mode still resolves an eligible model rather than failing
    ollamaService.getModels = async () => [
      { name: 'basic-text:7b', details: { families: ['llama'] } },
    ];
    pluginService.getAllPlugins = async () => [];
    const {
      SupervisorOrchestrationService,
      ModelCapabilityIntelligenceService,
      defaultCatalogDiscoveryService,
    } = await import(distUrl('services/gateway/index.js'));
    // Simulate a separate daemon inventory by clearing SWR discovery cache.
    defaultCatalogDiscoveryService.clear(userA.id);
    const minimalSup = new SupervisorOrchestrationService({
      intelligence: new ModelCapabilityIntelligenceService(),
    });
    const fallbackRoute = await resolveAutoModelForChatTurn({
      userId: userA.id,
      prompt: 'Write a quick python hello world script',
      hasImages: false,
      supervisor: minimalSup,
    });
    assert.equal(fallbackRoute.selected?.model, 'basic-text:7b');
    defaultCatalogDiscoveryService.clear(userA.id);
    ollamaService.getModels = async () => [
      { name: 'llama3.2:3b', details: { families: ['llama'] } },
    ];

    // Verify durableChatGenerationService in Auto mode via real POST /generations + durableRuntime claim
    const session = await chatService.createSession(
      'pinned-direct-model:1b',
      'Auto Session Test',
      userA.id,
      undefined,
      { providerType: 'ollama' }
    );
    const assistantMsgId = 'assist-auto-1';
    const userMsgId = 'user-auto-1';

    let seenModel = null;
    ollamaService.generateChatStreamResponse = async (req, onChunk) => {
      seenModel = req.model;
      onChunk({
        model: req.model,
        created_at: new Date().toISOString(),
        message: { role: 'assistant', content: 'Hello!' },
        done: true,
      });
    };
    pluginService.getPlugin = async () => null;
    pluginService.getAllPlugins = async () => [];
    // Clear cloud entries seeded in Test 1 so Ollama local model is the only available candidate
    for (const pid of ['cloud-alpha', 'cloud-beta']) {
      defaultSupervisorService.intelligence.pruneProviderModels(pid, new Set());
      defaultSupervisorService.deploymentRegistry.pruneProviderDeployments(
        pid,
        new Set()
      );
    }

    const genRes = await fetch(
      `${apiBaseUrl}/api/chat/sessions/${encodeURIComponent(session.id)}/generations`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${tokenA}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          message: 'Say hi in one word',
          userMessageId: userMsgId,
          assistantMessageId: assistantMsgId,
          executionMode: 'auto',
        }),
      }
    );
    assert.equal(genRes.status, 202);
    const lease = await durableRuntime.service.claim('auto-worker', 30_000);
    assert.ok(lease);
    const payload = durableRuntime.service.readPayload(lease);
    assert.equal(payload.executionMode, 'auto');

    await durableChatGenerationService.execute(payload, {
      signal: new AbortController().signal,
      attemptCount: lease.attemptCount,
      sideEffectLease: {
        jobId: lease.id,
        workerId: lease.workerId,
        leaseToken: lease.leaseToken,
      },
      assertSideEffectAllowed: async () => undefined,
    });

    assert.equal(seenModel, 'llama3.2:3b');
    const updated = await chatService.getSession(session.id, userA.id);
    // Session bound model MUST stay 'pinned-direct-model:1b' (Auto never mutates session model)
    assert.equal(updated.model, 'pinned-direct-model:1b');
    const savedAssist = updated.messages.find(m => m.id === assistantMsgId);
    assert.ok(savedAssist);
    assert.equal(savedAssist.model, 'llama3.2:3b');
    assert.equal(savedAssist.providerMetadata?.executionMode, 'auto');
    assert.ok(savedAssist.providerMetadata?.routingDecision);
  } finally {
    pluginService.getAllPlugins = origGetAllPlugins;
    pluginService.getApiKey = origGetApiKey;
    pluginService.getPlugin = origGetPlugin;
    ollamaService.getModels = origGetModels;
    ollamaService.generateChatStreamResponse = origStreamChat;
  }
});

test('3. External media consent blocks unconsented cloud image requests across Direct, Auto, and Supervisor invoker', async () => {
  const origGetAllPlugins = pluginService.getAllPlugins.bind(pluginService);
  const origGetApiKey = pluginService.getApiKey.bind(pluginService);
  const origGetPlugin = pluginService.getPlugin.bind(pluginService);
  const origIsActive = pluginService.isPluginActive.bind(pluginService);
  const origGetActiveForModel =
    pluginService.getActivePluginForModel.bind(pluginService);
  const origGetCtx = pluginService.getGatewayPluginContext.bind(pluginService);

  const cloudPlugin = {
    id: 'cloud-consent-test',
    name: 'Cloud Consent Test',
    type: 'completion',
    endpoint: 'https://api.example.invalid/v1/chat/completions',
    auth: { header: 'Authorization', prefix: 'Bearer ', key_env: 'CC_KEY' },
    model_map: ['cloud-vision-1'],
    modalities: ['text', 'vision'],
    active: true,
    free_tier_status: 'free',
  };

  pluginService.getAllPlugins = async () => [cloudPlugin];
  pluginService.getApiKey = async () => 'sk-consent-secret';
  pluginService.getPlugin = async id =>
    id === 'cloud-consent-test' ? cloudPlugin : null;
  pluginService.isPluginActive = async id => id === 'cloud-consent-test';
  pluginService.getActivePluginForModel = async () => cloudPlugin;
  pluginService.getGatewayPluginContext = async () => ({
    apiKey: 'sk-consent-secret',
    variables: {},
  });

  try {
    // 3a. Durable Direct turn with image to cloud plugin without consent throws external_media_consent_required
    const session = await chatService.createSession(
      'cloud-vision-1',
      'Consent Session',
      userA.id,
      undefined,
      { providerType: 'plugin', providerId: 'cloud-consent-test' }
    );
    const uMsg = await chatService.addMessage(
      session.id,
      {
        role: 'user',
        content: 'Inspect this image',
        images: [TINY_PNG_DATA_URL],
      },
      userA.id
    );
    const ac = new AbortController();
    await assert.rejects(
      () =>
        durableChatGenerationService.execute(
          {
            sessionId: session.id,
            actorUserId: userA.id,
            userMessageId: uMsg.id,
            assistantMessageId: 'assist-consent-blocked',
            message: 'Inspect this image',
            hasImages: true,
            options: {},
            webSearch: false,
            tools: false,
            regenerate: false,
            executionMode: 'direct',
            allowExternalMedia: false,
          },
          {
            signal: ac.signal,
            attemptCount: 1,
            assertSideEffectAllowed: async () => undefined,
            sideEffectLease: undefined,
          }
        ),
      err => err.safeCode === 'external-media-consent-required'
    );

    // 3b. Supervisor invoker blocks unconsented cloud image with statusCode 403
    seedCatalogOnSupervisor(defaultSupervisorService);
    const invoker = createAuthorizedSupervisorInvoker(userA.id);
    const cloudDep = defaultSupervisorService.deploymentRegistry
      .getDeployments(defaultSupervisorService.intelligence)
      .find(d => d.deploymentKey === 'cloud-beta:beta-vision-pro');
    assert.ok(cloudDep);

    await assert.rejects(
      () =>
        invoker({
          executionId: 'exec-consent-1',
          role: 'worker',
          deployment: cloudDep,
          prompt: 'Describe image',
          systemInstruction: 'Analyze image',
          signal: new AbortController().signal,
          attemptNumber: 1,
          images: [TINY_PNG_DATA_URL],
          allowExternalMedia: false,
        }),
      err => err.statusCode === 403
    );
  } finally {
    pluginService.getAllPlugins = origGetAllPlugins;
    pluginService.getApiKey = origGetApiKey;
    pluginService.getPlugin = origGetPlugin;
    pluginService.isPluginActive = origIsActive;
    pluginService.getActivePluginForModel = origGetActiveForModel;
    pluginService.getGatewayPluginContext = origGetCtx;
  }
});

test('4. Live credential wiring: createAuthorizedSupervisorInvoker passes decrypted API key over loopback HTTP and fails closed when absent', async () => {
  const expectedSecret = 'sk-stage2-real-decrypted-key-987654';
  const receivedHeaders = [];
  const receivedBodies = [];

  const mockProviderServer = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', c => chunks.push(c));
    req.on('end', () => {
      receivedHeaders.push(req.headers);
      const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      receivedBodies.push(parsed);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          id: 'chatcmpl-stage2-local',
          choices: [
            {
              index: 0,
              message: { role: 'assistant', content: 'Verified loopback ok' },
              finish_reason: 'stop',
            },
          ],
          usage: {
            prompt_tokens: 14,
            completion_tokens: 6,
            total_tokens: 20,
          },
        })
      );
    });
  });

  await new Promise(resolve =>
    mockProviderServer.listen(0, '127.0.0.1', resolve)
  );
  const pAddr = mockProviderServer.address();
  const pluginId = 'stage2-loopback-provider';

  try {
    const pluginDef = {
      id: pluginId,
      name: 'Stage2 Loopback Provider',
      type: 'completion',
      endpoint: `http://127.0.0.1:${pAddr.port}/v1/chat/completions`,
      auth: {
        header: 'Authorization',
        prefix: 'Bearer ',
        key_env: 'STAGE2_LOOPBACK_API_KEY',
      },
      model_map: ['loopback-vision-1'],
      modalities: ['text', 'vision'],
    };

    await pluginService.installPlugin(pluginDef, adminUser.id);
    await pluginService.activatePlugin(pluginId, userA.id);
    const installedPlugin = await pluginService.getPlugin(pluginId, userA.id);
    assert.ok(installedPlugin);

    defaultSupervisorService.intelligence.upsertDeclaredModel({
      providerId: pluginId,
      modelId: 'loopback-vision-1',
      displayName: 'loopback-vision-1',
      contextWindow: 65536,
      availability: 'available',
      declaredCapabilities: {
        text: { supported: true, evidence: 'provider_declared' },
        vision: { supported: true, evidence: 'provider_declared' },
      },
      providerReported: {
        contextWindow: 65536,
        modalities: ['text', 'vision'],
        source: pluginId,
      },
      pricing: {
        tier: 'free_hosted',
        isOpenWeight: null,
        source: 'test',
        verifiedAt: null,
      },
    });
    defaultSupervisorService.deploymentRegistry.registerDeploymentMeta({
      providerId: pluginId,
      providerName: pluginDef.name,
      modelId: 'loopback-vision-1',
      endpoint: pluginDef.endpoint,
      credentialRefLabel: `account:${pluginId}`,
      availability: 'available',
    });
    const deployment = defaultSupervisorService.deploymentRegistry
      .getDeployments(defaultSupervisorService.intelligence)
      .find(d => d.deploymentKey === `${pluginId}:loopback-vision-1`);
    assert.ok(deployment);

    const invoker = createAuthorizedSupervisorInvoker(userA.id);
    await assert.rejects(
      () =>
        invoker({
          executionId: 'exec-cred-missing',
          role: 'worker',
          deployment,
          prompt: 'Hello',
          systemInstruction: 'Test',
          signal: new AbortController().signal,
          attemptNumber: 1,
        }),
      err => err.statusCode === 401 && err.code === 'auth'
    );

    // 4b. Save encrypted API key for userA and confirm decrypted Bearer header reaches loopback server
    const fingerprint = await pluginService.getCredentialRoutingAuthFingerprint(
      installedPlugin,
      userA.id
    );
    const saved = await pluginCredentialsService.setApiKey(
      pluginId,
      expectedSecret,
      userA.id,
      fingerprint
    );
    assert.equal(saved, true);

    const out = await invoker({
      executionId: 'exec-cred-ok',
      role: 'worker',
      deployment,
      prompt: 'Inspect attached frame',
      systemInstruction: 'Test system prompt',
      signal: new AbortController().signal,
      attemptNumber: 1,
      historyMessages: [
        { role: 'user', content: 'Previous question' },
        { role: 'assistant', content: 'Previous answer' },
      ],
      documentContextText: 'Doc snippet: frame height is 480px',
      images: [TINY_PNG_DATA_URL],
      allowExternalMedia: true,
    });

    assert.equal(out.content, 'Verified loopback ok');
    assert.deepEqual(out.usage, {
      promptTokens: 14,
      completionTokens: 6,
      totalTokens: 20,
    });
    assert.equal(receivedHeaders.length, 1);
    assert.equal(receivedHeaders[0].authorization, `Bearer ${expectedSecret}`);
    const sentMsgs = receivedBodies[0].messages;
    assert.equal(sentMsgs[0].role, 'system');
    assert.ok(sentMsgs[0].content.includes('frame height is 480px'));
    assert.equal(sentMsgs[1].content, 'Previous question');
    assert.equal(sentMsgs[2].content, 'Previous answer');
    assert.equal(sentMsgs[3].role, 'user');
    assert.ok(Array.isArray(sentMsgs[3].content));
    assert.ok(
      sentMsgs[3].content.some(
        part =>
          part.type === 'image_url' && part.image_url?.url === TINY_PNG_DATA_URL
      )
    );
  } finally {
    mockProviderServer.closeAllConnections?.();
    await new Promise(resolve => mockProviderServer.close(() => resolve()));
  }
});

test('5. Production Decision & Fusion Express routes persist session turns, forward history+persona, enforce idempotency and ownership', async () => {
  const persona = await personaService.createPersona(
    {
      name: 'Stage2 Architect',
      description: 'Test persona',
      model: 'llama3.2:3b',
      parameters: { system_prompt: 'PERSONA_MARKER_ALPHA: Be concise.' },
    },
    userA.id
  );
  const session = await chatService.createSession(
    'llama3.2:3b',
    'Orchestrated Session',
    userA.id,
    persona.id,
    { providerType: 'ollama' }
  );
  await chatService.addMessage(
    session.id,
    { role: 'user', content: 'Earlier user message' },
    userA.id
  );
  await chatService.addMessage(
    session.id,
    { role: 'assistant', content: 'Earlier assistant reply' },
    userA.id
  );

  const headersA = {
    Authorization: `Bearer ${tokenA}`,
    'Content-Type': 'application/json',
  };
  const headersB = {
    Authorization: `Bearer ${tokenB}`,
    'Content-Type': 'application/json',
  };

  // 5a. Cross-user isolation: userB targeting userA's sessionId gets 404
  const crossUserDecision = await fetch(
    `${apiBaseUrl}/api/fusion/decision/execute`,
    {
      method: 'POST',
      headers: headersB,
      body: JSON.stringify({
        prompt: 'Unauthorized session turn',
        sessionId: session.id,
        mockExecution: true,
      }),
    }
  );
  assert.equal(crossUserDecision.status, 404);

  const crossUserFusion = await fetch(
    `${apiBaseUrl}/api/fusion/supervisor/execute`,
    {
      method: 'POST',
      headers: headersB,
      body: JSON.stringify({
        prompt: 'Unauthorized fusion turn',
        sessionId: session.id,
        mockExecution: true,
      }),
    }
  );
  assert.equal(crossUserFusion.status, 404);

  // 5b. Decision Mode with sessionId persists user & assistant messages with metadata
  const decUserMsgId = 'dec-u-msg-1';
  const decAssistMsgId = 'dec-a-msg-1';
  const decRes = await fetch(`${apiBaseUrl}/api/fusion/decision/execute`, {
    method: 'POST',
    headers: headersA,
    body: JSON.stringify({
      prompt: 'Analyze system modularity trade-offs',
      sessionId: session.id,
      userMessageId: decUserMsgId,
      assistantMessageId: decAssistMsgId,
      mockExecution: true,
    }),
  });
  assert.equal(decRes.status, 201);
  const decJson = await decRes.json();
  assert.equal(decJson.success, true);
  assert.equal(decJson.data.status, 'completed');
  assert.equal(decJson.data.userMessage?.id, decUserMsgId);
  assert.equal(decJson.data.sessionMessage?.id, decAssistMsgId);
  assert.equal(
    decJson.data.sessionMessage?.providerMetadata?.executionMode,
    'decision'
  );
  assert.equal(
    decJson.data.sessionMessage?.providerMetadata?.executionId,
    decJson.data.executionId
  );

  // 5c. Idempotency: repeating same assistantMessageId + userMessageId returns 200 without duplicate messages
  const replayRes = await fetch(`${apiBaseUrl}/api/fusion/decision/execute`, {
    method: 'POST',
    headers: headersA,
    body: JSON.stringify({
      prompt: 'Analyze system modularity trade-offs',
      sessionId: session.id,
      userMessageId: decUserMsgId,
      assistantMessageId: decAssistMsgId,
      executionId: decJson.data.executionId,
      mockExecution: true,
    }),
  });
  assert.equal(replayRes.status, 200);
  const replayJson = await replayRes.json();
  assert.equal(replayJson.data.sessionMessage?.id, decAssistMsgId);

  // Conflict if same userMessageId reused with different prompt
  const conflictRes = await fetch(`${apiBaseUrl}/api/fusion/decision/execute`, {
    method: 'POST',
    headers: headersA,
    body: JSON.stringify({
      prompt: 'Completely different prompt',
      sessionId: session.id,
      userMessageId: decUserMsgId,
      assistantMessageId: 'dec-a-msg-different',
      mockExecution: true,
    }),
  });
  assert.equal(conflictRes.status, 409);

  // 5d. User B cannot fetch user A's execution status
  const crossExecGet = await fetch(
    `${apiBaseUrl}/api/fusion/supervisor/executions/${encodeURIComponent(decJson.data.executionId)}`,
    { headers: headersB }
  );
  assert.equal(crossExecGet.status, 404);

  // 5e. Fusion Mode with sessionId persists integrated output
  const fusRes = await fetch(`${apiBaseUrl}/api/fusion/supervisor/execute`, {
    method: 'POST',
    headers: headersA,
    body: JSON.stringify({
      prompt: 'Compare SQLite WAL and PostgreSQL durability guarantees',
      sessionId: session.id,
      userMessageId: 'fus-u-msg-1',
      assistantMessageId: 'fus-a-msg-1',
      mockExecution: true,
    }),
  });
  assert.equal(fusRes.status, 201);
  const fusJson = await fusRes.json();
  assert.equal(fusJson.success, true);
  assert.equal(fusJson.data.status, 'completed');
  assert.equal(
    fusJson.data.sessionMessage?.providerMetadata?.executionMode,
    'fusion'
  );

  const reloaded = await chatService.getSession(session.id, userA.id);
  // 2 initial + 2 decision + 2 fusion = 6 conversational user/assistant messages (no duplicates from idempotent replay)
  const convMsgs = reloaded.messages.filter(m => m.role !== 'system');
  assert.equal(convMsgs.length, 6);
});

test('6. Multimodal payload formatting & LLM-decomposed subtask vision coverage guarantee', async () => {
  // 6a. GeminiNativeAdapter formats inlineData and OpenAICompatibleAdapter formats image_url
  const seenRequests = { gemini: null, openai: null };
  const srv = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', c => chunks.push(c));
    req.on('end', () => {
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      if (req.url.includes('generateContent')) {
        seenRequests.gemini = body;
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            candidates: [
              {
                content: { parts: [{ text: 'Gemini vision ok' }] },
                finishReason: 'STOP',
              },
            ],
          })
        );
        return;
      }
      seenRequests.openai = body;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          choices: [
            { message: { content: 'OpenAI vision ok' }, finish_reason: 'stop' },
          ],
        })
      );
    });
  });
  const serverPort = await new Promise(resolve => {
    srv.listen(0, '127.0.0.1', () => resolve(srv.address().port));
  });

  try {
    const geminiAdapter = new GeminiNativeAdapter({
      id: 'gemini-local-test',
      name: 'Gemini Test',
      protocol: 'gemini-native',
      baseUrl: `http://127.0.0.1:${serverPort}`,
      auth: {
        mode: 'header',
        headerName: 'x-goog-api-key',
        secretRef: 'G_KEY',
      },
      allowInsecureHttp: true,
      allowedPrivateHosts: ['127.0.0.1'],
    });
    await geminiAdapter.chat(
      {
        providerId: 'gemini-local-test',
        model: 'gemini-2.5-flash',
        messages: [
          {
            role: 'user',
            content: 'Inspect image',
            images: [TINY_PNG_DATA_URL],
          },
        ],
      },
      () => 'gemini-secret'
    );
    const geminiParts = seenRequests.gemini.contents[0].parts;
    assert.ok(
      geminiParts.some(p => p.inlineData?.data === TINY_PNG_BASE64),
      'Expected Gemini inlineData payload'
    );

    const openaiAdapter = new OpenAICompatibleAdapter({
      id: 'openai-local-test',
      name: 'OpenAI Test',
      protocol: 'openai-compatible',
      baseUrl: `http://127.0.0.1:${serverPort}/v1`,
      auth: { mode: 'bearer', secretRef: 'O_KEY' },
      allowInsecureHttp: true,
      allowedPrivateHosts: ['127.0.0.1'],
    });
    await openaiAdapter.chat(
      {
        providerId: 'openai-local-test',
        model: 'gpt-4o-mini',
        messages: [
          {
            role: 'user',
            content: 'Inspect image',
            images: [TINY_PNG_DATA_URL],
          },
        ],
      },
      () => 'openai-secret'
    );
    const openaiParts = seenRequests.openai.messages[0].content;
    assert.ok(
      openaiParts.some(
        p => p.type === 'image_url' && p.image_url?.url === TINY_PNG_DATA_URL
      ),
      'Expected OpenAI image_url payload'
    );
  } finally {
    srv.closeAllConnections?.();
    await new Promise(resolve => srv.close(() => resolve()));
  }

  // 6b. Supervisor subtask vision coverage guarantee: LLM-decomposed subtasks without vision receive vision on non-verification tasks, while verification tasks stay image-free
  seedCatalogOnSupervisor(defaultSupervisorService);
  const receivedWorkerImages = new Map();
  const seenHistoryAndDoc = { hasHistory: false, hasDoc: false };
  const record = await defaultSupervisorService.executeFusionOrchestration(
    userA.id,
    {
      prompt: 'Analyze the attached image and verify the results',
      images: [TINY_PNG_DATA_URL],
      allowExternalMedia: true,
      historyMessages: [{ role: 'user', content: 'Prior turn context' }],
      documentContextText: 'Doc: reference guide',
    },
    {
      invoker: async input => {
        if (
          input.historyMessages?.some(m => m.content === 'Prior turn context')
        ) {
          seenHistoryAndDoc.hasHistory = true;
        }
        if (input.documentContextText?.includes('reference guide')) {
          seenHistoryAndDoc.hasDoc = true;
        }
        if (input.role === 'supervisor') {
          // Simulate LLM supervisor omitting 'vision' in requiredCapabilities
          return {
            content: 'Plan ready',
            summary: 'LLM-decomposed subtasks',
            subtasks: [
              {
                taskId: 'visual-extract',
                title: 'Extract image details',
                description: 'Read visual properties',
                inputRefs: ['user_prompt'],
                requiredCapabilities: ['text'],
                completionCriteria: ['Extracted elements'],
              },
              {
                taskId: 'verify-risks',
                title: 'Verify & Review Risks',
                description: 'Audit consistency',
                inputRefs: ['user_prompt'],
                requiredCapabilities: ['text'],
                completionCriteria: ['Risk review complete'],
              },
            ],
          };
        }
        if (input.role === 'worker') {
          receivedWorkerImages.set(
            input.taskId,
            Array.isArray(input.images) ? input.images.length : 0
          );
          return { content: `Done ${input.taskId}` };
        }
        return { content: 'Integrated final output' };
      },
    }
  );
  assert.equal(record.status, 'completed');
  assert.equal(seenHistoryAndDoc.hasHistory, true);
  assert.equal(seenHistoryAndDoc.hasDoc, true);
  assert.equal(receivedWorkerImages.get('visual-extract'), 1);
  assert.equal(receivedWorkerImages.get('verify-risks'), 0);
});

test('7. Fusion mid-run cancellation preserves completed drafts and /generations/:id/cancel aborts executionId', async () => {
  seedCatalogOnSupervisor(defaultSupervisorService);
  let releaseSlowWorker;
  const slowWorkerGate = new Promise(resolve => {
    releaseSlowWorker = resolve;
  });

  const execPromise = defaultSupervisorService.executeFusionOrchestration(
    userA.id,
    {
      executionId: 'exec-fusion-cancel-1',
      prompt: 'Parallel draft preservation on cancellation',
      subtasks: [
        {
          taskId: 'fast-subtask',
          title: 'Fast Subtask',
          description: 'Finishes immediately',
          inputRefs: ['user_prompt'],
          requiredCapabilities: ['text'],
          completionCriteria: ['Done'],
        },
        {
          taskId: 'slow-subtask',
          title: 'Slow Subtask',
          description: 'Waits for cancellation',
          inputRefs: ['user_prompt'],
          requiredCapabilities: ['text'],
          completionCriteria: ['Done'],
        },
      ],
    },
    {
      invoker: async input => {
        if (input.role === 'worker' && input.taskId === 'fast-subtask') {
          return { content: 'FAST_DRAFT_CONTENT_PRESERVED' };
        }
        if (input.role === 'worker' && input.taskId === 'slow-subtask') {
          await Promise.race([
            slowWorkerGate,
            new Promise((_, reject) => {
              input.signal.addEventListener('abort', () =>
                reject(new Error('Aborted'))
              );
            }),
          ]);
        }
        return { content: 'Done' };
      },
    }
  );

  // Wait until fast worker completes, then cancel via /api/chat/.../cancel endpoint
  for (let i = 0; i < 40; i++) {
    const cur = defaultSupervisorService.getExecution(
      userA.id,
      'exec-fusion-cancel-1'
    );
    if (
      cur?.workers.some(
        w => w.taskId === 'fast-subtask' && w.status === 'completed'
      )
    ) {
      break;
    }
    await new Promise(r => setTimeout(r, 20));
  }

  const sess = await chatService.createSession(
    'llama3.2:3b',
    'Cancel Target',
    userA.id,
    undefined,
    { providerType: 'ollama' }
  );
  const cancelRes = await fetch(
    `${apiBaseUrl}/api/chat/sessions/${encodeURIComponent(sess.id)}/generations/assist-cancel-1/cancel`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ executionId: 'exec-fusion-cancel-1' }),
    }
  );
  assert.equal(cancelRes.status, 202);
  releaseSlowWorker();

  const finalRec = await execPromise;
  assert.equal(finalRec.status, 'cancelled');
  assert.ok(finalRec.finalOutput?.includes('FAST_DRAFT_CONTENT_PRESERVED'));
  assert.equal(finalRec.integration?.verificationOutcome, 'skipped_cancelled');
});

test('8. Image upload & route validation guards reject malformed, SVG/XSS, executable magic bytes, oversized count, and invalid executionMode', async () => {
  // >10 images rejected
  const eleven = Array.from({ length: 11 }, () => TINY_PNG_DATA_URL);
  assert.throws(
    () => validateImageAttachments(eleven),
    err => err instanceof UploadValidationError && err.httpStatus === 400
  );

  // SVG MIME rejected
  assert.throws(
    () =>
      validateImageAttachments([
        `data:image/svg+xml;base64,${Buffer.from('<svg></svg>').toString('base64')}`,
      ]),
    err => err instanceof UploadValidationError && err.httpStatus === 415
  );

  // SVG payload disguised with PNG MIME rejected
  assert.throws(
    () =>
      validateImageAttachments([
        `data:image/png;base64,${Buffer.from('<svg onload="alert(1)">').toString('base64')}`,
      ]),
    err => err instanceof UploadValidationError && err.httpStatus === 415
  );

  // Executable ELF magic bytes disguised with PNG MIME rejected
  assert.throws(
    () =>
      validateImageAttachments([
        `data:image/png;base64,${Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0x02]).toString('base64')}`,
      ]),
    err => err instanceof UploadValidationError && err.httpStatus === 415
  );

  // Express route rejects invalid executionMode and malformed image
  const sess = await chatService.createSession(
    'llama3.2:3b',
    'Guard Session',
    userA.id,
    undefined,
    { providerType: 'ollama' }
  );
  const badModeRes = await fetch(
    `${apiBaseUrl}/api/chat/sessions/${encodeURIComponent(sess.id)}/generations`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        message: 'Hello',
        executionMode: 'invalid_mode',
      }),
    }
  );
  assert.equal(badModeRes.status, 400);

  const badImgRes = await fetch(
    `${apiBaseUrl}/api/chat/sessions/${encodeURIComponent(sess.id)}/generations`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        message: 'Check SVG',
        images: [
          `data:image/png;base64,${Buffer.from('<svg></svg>').toString('base64')}`,
        ],
      }),
    }
  );
  assert.equal(badImgRes.status, 415);
});

test('9. Error classification normalizes categories and redacts secrets', () => {
  const secret = 'AIzaSyFakeSecretToken999999999999999';
  const authErr = classifyProviderError(
    { status: 401, message: `Invalid key ${secret}` },
    { providerId: 'gemini', model: 'gemini-2.5-flash', knownSecrets: [secret] }
  );
  assert.equal(authErr.details.category, 'auth');
  assert.equal(authErr.message.includes(secret), false);
  assert.ok(authErr.message.includes('[REDACTED]'));

  const rateErr = classifyProviderError(
    { status: 429, message: 'Too many requests, quota exceeded' },
    { providerId: 'openai', model: 'gpt-4o' }
  );
  assert.ok(['rate_limit', 'quota'].includes(rateErr.details.category));

  const modalityErr = classifyProviderError(
    {
      status: 400,
      message: 'Model does not support image input / unsupported modality',
    },
    { providerId: 'ollama', model: 'llama3.2:3b' }
  );
  assert.equal(modalityErr.details.category, 'unsupported_modality');
});

test('10. Local Ollama daemon probe reports honest runtime availability without failing sandbox', async () => {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 700);
  let reachable = false;
  let modelCount = 0;
  try {
    const resp = await fetch('http://127.0.0.1:11434/api/tags', {
      signal: ctrl.signal,
    });
    if (resp.ok) {
      const json = await resp.json();
      reachable = true;
      modelCount = Array.isArray(json.models) ? json.models.length : 0;
    }
  } catch {
    reachable = false;
  } finally {
    clearTimeout(timer);
  }
  assert.equal(typeof reachable, 'boolean');
  assert.ok(modelCount >= 0);
  console.log(
    `[stage2-unified-chat] Local Ollama probe: reachable=${reachable}, models=${modelCount}`
  );
});
