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

import type { ChatMessage, Plugin, PluginResponse } from '../../types/index.js';
import { pluginRequiresApiKey } from '../../utils/pluginValidation.js';
import ollamaService from '../ollamaService.js';
import pluginService from '../pluginService.js';
import { resolveGatewayAdapterForPlugin } from './chatRouteAdapter.js';
import type {
  CapabilityFlag,
  CapabilityName,
  NormalizedChatRequest,
  NormalizedChatResponse,
  NormalizedStreamEvent,
  ProviderAdapter,
} from './contract.js';
import type { FusionOrchestrationService } from './fusion.js';
import type { ModelCapabilityIntelligenceService } from './modelIntelligence.js';
import {
  defaultSupervisorService,
  type SupervisorOrchestrationService,
} from './supervisor.js';

function isChatCapablePlugin(plugin: Plugin): boolean {
  return (
    plugin.type === 'completion' ||
    plugin.type === 'chat' ||
    Boolean(plugin.capabilities?.completion)
  );
}

function getPluginModelList(plugin: Plugin): string[] {
  const capModels = plugin.capabilities?.completion?.model_map ?? [];
  const baseModels = Array.isArray(plugin.model_map) ? plugin.model_map : [];
  const manualModels = Array.isArray(plugin.manual_models)
    ? plugin.manual_models
    : [];
  const seen = new Set<string>();
  const merged: string[] = [];
  for (const raw of [...capModels, ...baseModels, ...manualModels]) {
    if (typeof raw !== 'string') continue;
    const trimmed = raw.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    merged.push(trimmed);
  }
  return merged;
}

function declaredCapabilitiesForModel(
  plugin: Plugin,
  modelId: string
): Partial<Record<CapabilityName, CapabilityFlag>> {
  const declared: Partial<Record<CapabilityName, CapabilityFlag>> = {
    text: { supported: true, evidence: 'provider_declared' },
    streaming: { supported: true, evidence: 'provider_declared' },
  };
  const perModel = plugin.model_capabilities?.[modelId];
  if (perModel?.vision) {
    declared.vision = { supported: true, evidence: 'provider_declared' };
  }
  if (perModel?.reasoning || plugin.model_reasoning?.[modelId]) {
    declared.reasoning = { supported: true, evidence: 'provider_declared' };
  }
  if (perModel?.coding) {
    declared.coding = { supported: true, evidence: 'provider_declared' };
  }
  if (plugin.supports_tools) {
    declared.tools = { supported: true, evidence: 'provider_declared' };
  }
  if (plugin.supports_structured_output) {
    declared.structured_output = {
      supported: true,
      evidence: 'provider_declared',
    };
  }
  return declared;
}

function extractPluginResponseText(response: PluginResponse): string {
  const asAny = response as unknown as {
    choices?: Array<{ message?: { content?: string } }>;
    content?: Array<{ text?: string }>;
    response?: string;
    output_text?: unknown;
    output?: Array<{ content?: Array<{ text?: string }> }>;
  };
  if (Array.isArray(asAny.choices) && asAny.choices[0]?.message?.content) {
    return asAny.choices[0].message.content;
  }
  if (Array.isArray(asAny.content) && asAny.content[0]?.text) {
    return asAny.content[0].text;
  }
  if (typeof asAny.response === 'string') {
    return asAny.response;
  }
  if (typeof asAny.output_text === 'string') {
    return asAny.output_text;
  }
  if (Array.isArray(asAny.output)) {
    const parts: string[] = [];
    for (const item of asAny.output) {
      if (!Array.isArray(item?.content)) continue;
      for (const c of item.content) {
        if (typeof c?.text === 'string') parts.push(c.text);
      }
    }
    if (parts.length > 0) return parts.join('');
  }
  return '';
}

function toChatMessages(request: NormalizedChatRequest): ChatMessage[] {
  return request.messages.map((m, idx) => ({
    id: `fusion-${idx}`,
    role: m.role === 'tool' ? 'user' : m.role,
    content: m.content,
    timestamp: Date.now(),
    ...(m.images && m.images.length > 0 ? { images: m.images } : {}),
  }));
}

function createOllamaFusionAdapter(userId?: string): ProviderAdapter {
  return {
    id: 'ollama',
    protocol: 'openai-compatible',
    async discoverModels() {
      const models = await listFastOllamaModels();
      return models.map(id => ({
        id,
        displayName: id,
        capabilities: {
          text: { supported: true, evidence: 'provider_declared' },
          streaming: { supported: true, evidence: 'provider_declared' },
        },
      }));
    },
    async chat(
      request: NormalizedChatRequest
    ): Promise<NormalizedChatResponse> {
      const started = Date.now();
      const resp = await ollamaService.generateChatResponse(
        {
          model: request.model,
          stream: false,
          messages: request.messages.map(m => ({
            role: m.role === 'tool' ? 'user' : m.role,
            content: m.content,
            ...(m.images && m.images.length > 0 ? { images: m.images } : {}),
          })),
          ...(request.temperature !== undefined ||
          request.maxTokens !== undefined
            ? {
                options: {
                  ...(request.temperature !== undefined
                    ? { temperature: request.temperature }
                    : {}),
                  ...(request.maxTokens !== undefined
                    ? { num_predict: request.maxTokens }
                    : {}),
                },
              }
            : {}),
        },
        request.signal,
        userId ? { userId } : undefined
      );
      return {
        id: `ollama-${Date.now()}`,
        providerId: 'ollama',
        model: request.model,
        content: resp.message?.content ?? '',
        finishReason: resp.done ? 'stop' : 'unknown',
        latencyMs: Math.max(0, Date.now() - started),
      };
    },
    async *streamChat(
      request: NormalizedChatRequest
    ): AsyncIterable<NormalizedStreamEvent> {
      const res = await this.chat(request, () => undefined);
      yield { type: 'text', delta: res.content };
      yield { type: 'done', finishReason: res.finishReason };
    },
  };
}

function createPluginBridgeAdapter(
  plugin: Plugin,
  userId?: string
): ProviderAdapter {
  return {
    id: plugin.id,
    protocol: 'openai-compatible',
    async discoverModels() {
      return getPluginModelList(plugin).map(id => ({
        id,
        displayName: id,
        capabilities: declaredCapabilitiesForModel(plugin, id),
      }));
    },
    async chat(
      request: NormalizedChatRequest
    ): Promise<NormalizedChatResponse> {
      const started = Date.now();
      const resp = await pluginService.executePluginRequest(
        request.model,
        toChatMessages(request),
        {
          ...(request.temperature !== undefined
            ? { temperature: request.temperature }
            : {}),
          ...(request.maxTokens !== undefined
            ? { num_predict: request.maxTokens }
            : {}),
        },
        userId,
        plugin.id,
        request.signal
      );
      const rawUsage = resp.usage as
        | {
            prompt_tokens?: number;
            completion_tokens?: number;
            input_tokens?: number;
            output_tokens?: number;
            total_tokens?: number;
          }
        | undefined;
      return {
        id: resp.id || `${plugin.id}-${Date.now()}`,
        providerId: plugin.id,
        model: request.model,
        content: extractPluginResponseText(resp),
        finishReason: 'stop',
        ...(rawUsage
          ? {
              usage: {
                promptTokens: rawUsage.prompt_tokens ?? rawUsage.input_tokens,
                completionTokens:
                  rawUsage.completion_tokens ?? rawUsage.output_tokens,
                totalTokens: rawUsage.total_tokens,
              },
            }
          : {}),
        latencyMs: Math.max(0, Date.now() - started),
      };
    },
    async *streamChat(
      request: NormalizedChatRequest
    ): AsyncIterable<NormalizedStreamEvent> {
      const res = await this.chat(request, () => undefined);
      yield { type: 'text', delta: res.content };
      yield { type: 'done', finishReason: res.finishReason };
    },
  };
}

async function listFastOllamaModels(): Promise<string[]> {
  try {
    const models = await Promise.race([
      ollamaService.getModels().catch(() => []),
      new Promise<never[]>(resolve => setTimeout(() => resolve([]), 350)),
    ]);
    return Array.isArray(models)
      ? models
          .map(m => (typeof m?.name === 'string' ? m.name.trim() : ''))
          .filter(Boolean)
      : [];
  } catch {
    return [];
  }
}

function mapPricingClassification(plugin: Plugin) {
  const raw = plugin.free_tier_status;
  const source =
    plugin.pricing_source?.trim() || 'provider_manifest_unverified';
  const verifiedAt = plugin.data_verified_at?.trim() || null;
  if (raw === 'local') {
    return {
      tier: 'local' as const,
      isOpenWeight: true,
      source: plugin.pricing_source?.trim() || 'local_self_hosted',
      verifiedAt,
    };
  }
  if (raw === 'free') {
    return {
      tier: 'free_hosted' as const,
      isOpenWeight: null,
      source,
      verifiedAt,
    };
  }
  if (raw === 'trial') {
    return {
      tier: 'free_trial' as const,
      isOpenWeight: null,
      source,
      verifiedAt,
    };
  }
  if (raw === 'paid') {
    return {
      tier: 'paid' as const,
      isOpenWeight: null,
      source,
      verifiedAt,
    };
  }
  return {
    tier: 'unknown' as const,
    isOpenWeight: null,
    source: 'unverified_default',
    verifiedAt,
  };
}

export function attachDefaultFusionBridge(
  fusionService: FusionOrchestrationService
): void {
  fusionService.configureBridge({
    syncCatalog: async (
      userId,
      intelligence: ModelCapabilityIntelligenceService
    ) => {
      const [plugins, ollamaModels] = await Promise.all([
        pluginService.getAllPlugins(userId),
        listFastOllamaModels(),
      ]);

      for (const plugin of plugins) {
        if (!plugin.active || !isChatCapablePlugin(plugin)) continue;
        const pricing = mapPricingClassification(plugin);
        const modalities = Array.isArray(plugin.modalities)
          ? plugin.modalities.filter((m): m is string => typeof m === 'string')
          : [];
        const hasCred =
          !pluginRequiresApiKey(plugin) ||
          Boolean(await pluginService.getApiKey(plugin, userId));
        const credLabel = pluginRequiresApiKey(plugin)
          ? hasCred
            ? `account:${plugin.id}`
            : `missing:${plugin.id}`
          : 'local:none';
        const availability =
          plugin.availability_status === 'deprecated'
            ? ('unavailable' as const)
            : pluginRequiresApiKey(plugin) && !hasCred
              ? ('unavailable' as const)
              : ('available' as const);
        for (const modelId of getPluginModelList(plugin)) {
          const declared = declaredCapabilitiesForModel(plugin, modelId);
          if (
            modalities.includes('audio') &&
            !declared.audio_in &&
            !declared.audio_out
          ) {
            declared.audio_in = {
              supported: true,
              evidence: 'provider_declared',
            };
          }
          intelligence.upsertDeclaredModel({
            providerId: plugin.id,
            modelId,
            displayName: modelId,
            contextWindow: plugin.model_context?.[modelId],
            availability,
            declaredCapabilities: declared,
            providerReported: {
              contextWindow: plugin.model_context?.[modelId],
              modalities,
              source: plugin.id,
            },
            pricing,
            metadata: {
              ...(plugin.availability_status
                ? { availabilityStatus: plugin.availability_status }
                : {}),
              ...(plugin.deprecated ? { deprecated: plugin.deprecated } : {}),
              ...(plugin.endpoint ? { endpoint: plugin.endpoint } : {}),
            },
          });
          defaultSupervisorService.deploymentRegistry.registerDeploymentMeta({
            providerId: plugin.id,
            providerName: plugin.name || plugin.id,
            modelId,
            endpoint:
              typeof plugin.endpoint === 'string' ? plugin.endpoint : null,
            credentialRefLabel: credLabel,
            availability,
            availabilityReason:
              availability === 'unavailable'
                ? pluginRequiresApiKey(plugin) && !hasCred
                  ? 'API key not configured'
                  : plugin.availability_status || 'Provider unavailable'
                : null,
            deprecated: Boolean(plugin.deprecated),
            imageOutput: modalities.includes('image_out') ? true : null,
            embeddings: /embed/i.test(modelId) ? true : null,
          });
        }
      }

      for (const modelId of ollamaModels) {
        intelligence.upsertDeclaredModel({
          providerId: 'ollama',
          modelId,
          displayName: modelId,
          availability: 'available',
          declaredCapabilities: {
            text: { supported: true, evidence: 'provider_declared' },
            streaming: { supported: true, evidence: 'provider_declared' },
          },
          providerReported: {
            modalities: ['text'],
            source: 'ollama_local',
          },
          pricing: {
            tier: 'local',
            isOpenWeight: true,
            source: 'ollama_local_hardware',
            verifiedAt: null,
          },
        });
        defaultSupervisorService.deploymentRegistry.registerDeploymentMeta({
          providerId: 'ollama',
          providerName: 'Ollama (Local)',
          modelId,
          endpoint: 'http://127.0.0.1:11434',
          credentialRefLabel: 'local:ollama',
          apiCompatibility: 'ollama-native',
          availability: 'available',
        });
      }
    },

    resolveAdapter: async (providerId: string, userId?: string) => {
      if (providerId === 'ollama') {
        return createOllamaFusionAdapter(userId);
      }
      const plugin = await pluginService.getPlugin(providerId, userId);
      if (!plugin || !plugin.active || !isChatCapablePlugin(plugin)) {
        return null;
      }
      const ctx = await pluginService.getGatewayPluginContext(plugin, userId);
      const gatewayAdapter = resolveGatewayAdapterForPlugin(
        plugin,
        ctx.variables
      );
      if (gatewayAdapter) {
        return gatewayAdapter;
      }
      return createPluginBridgeAdapter(plugin, userId);
    },

    resolveSecret: async (_ref, context) => {
      const providerId = context?.providerId;
      if (!providerId || providerId === 'ollama') return undefined;
      const plugin = await pluginService.getPlugin(providerId, context?.userId);
      if (!plugin) return undefined;
      const key = await pluginService.getApiKey(plugin, context?.userId);
      return key ?? undefined;
    },

    hasCredentialChecker: async (providerId: string, userId?: string) => {
      if (providerId === 'ollama') return true;
      const plugin = await pluginService.getPlugin(providerId, userId);
      if (!plugin || !plugin.active) return false;
      if (!pluginRequiresApiKey(plugin)) return true;
      const key = await pluginService.getApiKey(plugin, userId);
      return Boolean(key);
    },
  });
}

/**
 * Sync both active and inactive plugins plus local Ollama models into a
 * SupervisorOrchestrationService instance so the unified catalog accurately
 * distinguishes available, unavailable, and unknown deployments.
 */
export async function syncUnifiedCatalogForUser(
  userId: string,
  supervisor: SupervisorOrchestrationService = defaultSupervisorService
): Promise<void> {
  const [plugins, ollamaModels] = await Promise.all([
    pluginService.getAllPlugins(userId),
    listFastOllamaModels(),
  ]);

  for (const plugin of plugins) {
    if (!isChatCapablePlugin(plugin)) continue;
    const pricing = mapPricingClassification(plugin);
    const modalities = Array.isArray(plugin.modalities)
      ? plugin.modalities.filter((m): m is string => typeof m === 'string')
      : [];
    const hasCred =
      !pluginRequiresApiKey(plugin) ||
      Boolean(await pluginService.getApiKey(plugin, userId));
    const credLabel = pluginRequiresApiKey(plugin)
      ? hasCred
        ? `account:${plugin.id}`
        : `missing:${plugin.id}`
      : 'local:none';
    const availability =
      !plugin.active ||
      plugin.availability_status === 'deprecated' ||
      (pluginRequiresApiKey(plugin) && !hasCred)
        ? ('unavailable' as const)
        : ('available' as const);
    const reason =
      availability === 'unavailable'
        ? !plugin.active
          ? 'Provider disabled'
          : pluginRequiresApiKey(plugin) && !hasCred
            ? 'API key not configured'
            : plugin.availability_status || 'Provider unavailable'
        : null;

    for (const modelId of getPluginModelList(plugin)) {
      const declared = declaredCapabilitiesForModel(plugin, modelId);
      if (
        modalities.includes('audio') &&
        !declared.audio_in &&
        !declared.audio_out
      ) {
        declared.audio_in = {
          supported: true,
          evidence: 'provider_declared',
        };
      }
      supervisor.intelligence.upsertDeclaredModel({
        providerId: plugin.id,
        modelId,
        displayName: modelId,
        contextWindow: plugin.model_context?.[modelId],
        availability,
        declaredCapabilities: declared,
        providerReported: {
          contextWindow: plugin.model_context?.[modelId],
          modalities,
          source: plugin.id,
        },
        pricing,
        metadata: {
          ...(plugin.availability_status
            ? { availabilityStatus: plugin.availability_status }
            : {}),
          ...(plugin.deprecated ? { deprecated: plugin.deprecated } : {}),
          ...(plugin.endpoint ? { endpoint: plugin.endpoint } : {}),
        },
      });
      supervisor.deploymentRegistry.registerDeploymentMeta({
        providerId: plugin.id,
        providerName: plugin.name || plugin.id,
        modelId,
        endpoint: typeof plugin.endpoint === 'string' ? plugin.endpoint : null,
        credentialRefLabel: credLabel,
        availability,
        availabilityReason: reason,
        deprecated: Boolean(plugin.deprecated),
        imageOutput: modalities.includes('image_out') ? true : null,
        embeddings: /embed/i.test(modelId) ? true : null,
      });
    }
  }

  for (const modelId of ollamaModels) {
    supervisor.intelligence.upsertDeclaredModel({
      providerId: 'ollama',
      modelId,
      displayName: modelId,
      availability: 'available',
      declaredCapabilities: {
        text: { supported: true, evidence: 'provider_declared' },
        streaming: { supported: true, evidence: 'provider_declared' },
      },
      providerReported: {
        modalities: ['text'],
        source: 'ollama_local',
      },
      pricing: {
        tier: 'local',
        isOpenWeight: true,
        source: 'ollama_local_hardware',
        verifiedAt: null,
      },
    });
    supervisor.deploymentRegistry.registerDeploymentMeta({
      providerId: 'ollama',
      providerName: 'Ollama (Local)',
      modelId,
      endpoint: 'http://127.0.0.1:11434',
      credentialRefLabel: 'local:ollama',
      apiCompatibility: 'ollama-native',
      availability: 'available',
    });
  }
}

/**
 * Create an authenticated per-user provider invoker for production supervisor
 * routes (`ORCA-P3-004`). Invokes ONLY the exact deployment selected by the
 * failover engine, fails closed if credentials/authorization are missing, and
 * enforces `allowExternalMedia === true` before forwarding images to non-local
 * providers (`ORCA-P3-005`).
 */
export function createAuthorizedSupervisorInvoker(
  userId: string
): import('./supervisor.js').OrchestratorInvoker {
  return async input => {
    const providerId = input.deployment.providerId;
    const modelId = input.deployment.providerModelId;
    const hasImages = Array.isArray(input.images) && input.images.length > 0;
    const isLocalProvider =
      providerId === 'ollama' ||
      input.deployment.capabilities.pricing.tier === 'local';

    if (hasImages && !isLocalProvider && input.allowExternalMedia !== true) {
      const err = new Error(
        `External media consent required before sending image attachment(s) to provider "${providerId}".`
      );
      (err as Error & { statusCode?: number; code?: string }).statusCode = 403;
      (err as Error & { statusCode?: number; code?: string }).code =
        'unsupported_modality';
      throw err;
    }

    if (hasImages && input.deployment.capabilities.vision?.supported !== true) {
      const err = new Error(
        `Deployment "${input.deployment.deploymentKey}" does not support image input.`
      );
      (err as Error & { statusCode?: number; code?: string }).statusCode = 422;
      (err as Error & { statusCode?: number; code?: string }).code =
        'unsupported_modality';
      throw err;
    }

    const request: NormalizedChatRequest = {
      providerId,
      model: modelId,
      messages: [
        { role: 'system', content: input.systemInstruction },
        {
          role: 'user',
          content: input.prompt,
          ...(hasImages ? { images: input.images } : {}),
        },
      ],
      signal: input.signal,
    };

    if (providerId === 'ollama') {
      const adapter = createOllamaFusionAdapter(userId);
      const res = await adapter.chat(request, () => undefined);
      return {
        content: res.content,
        evidence: [`provider=ollama`, `model=${modelId}`],
      };
    }

    const plugin = await pluginService.getPlugin(providerId, userId);
    if (!plugin || !plugin.active) {
      const err = new Error(
        `Provider "${providerId}" is disabled or not available for this account.`
      );
      (err as Error & { statusCode?: number; code?: string }).statusCode = 503;
      (err as Error & { statusCode?: number; code?: string }).code =
        'unavailable';
      throw err;
    }

    if (pluginRequiresApiKey(plugin)) {
      const key = await pluginService.getApiKey(plugin, userId);
      if (!key) {
        const err = new Error(
          `No API credential configured for provider "${providerId}".`
        );
        (err as Error & { statusCode?: number; code?: string }).statusCode =
          401;
        (err as Error & { statusCode?: number; code?: string }).code = 'auth';
        throw err;
      }
    }

    const adapter = createPluginBridgeAdapter(plugin, userId);
    const res = await adapter.chat(request, () => undefined);
    return {
      content: res.content,
      evidence: [`provider=${providerId}`, `model=${modelId}`],
    };
  };
}
