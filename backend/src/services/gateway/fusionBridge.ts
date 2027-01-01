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

import type {
  ChatMessage,
  ChatProviderSelection,
  Plugin,
  PluginResponse,
} from '../../types/index.js';
import { pluginRequiresApiKey } from '../../utils/pluginValidation.js';
import ollamaService from '../ollamaService.js';
import pluginService from '../pluginService.js';
import { resolveGatewayAdapterForPlugin } from './chatRouteAdapter.js';
import { ModelCapabilityRegistry } from './capabilityRegistry.js';
import {
  classifyProviderError,
  GatewayProviderError,
  type CapabilityFlag,
  type CapabilityName,
  type NormalizedChatMessage,
  type NormalizedChatRequest,
  type NormalizedChatResponse,
  type NormalizedStreamEvent,
  type ProviderAdapter,
} from './contract.js';
import { defaultCatalogDiscoveryService } from './catalogDiscovery.js';
import { buildDeploymentKey } from './deploymentKey.js';
import { parseStructuredSupervisorOutput } from './schemas.js';
import {
  DecisionRoutingService,
  planTask,
  type DecisionRoutingOutcome,
  type TaskPlan,
} from './decisionRouting.js';
import { matchesCapability } from './deploymentRegistry.js';
import type { FusionOrchestrationService } from './fusion.js';
import type { ModelCapabilityIntelligenceService } from './modelIntelligence.js';
import {
  defaultSupervisorService,
  type OrchestrationHistoryMessage,
  type SupervisorOrchestrationService,
} from './supervisor.js';
import { validateImageAttachments } from './uploadGuard.js';
import { toOpenAICompatibleTools } from '../../utils/pluginChatAdapter.js';
import {
  executeWorkspaceTool,
  toWorkspaceNormalizedTools,
  toWorkspaceProviderToolSpecs,
} from '../workWorkspaceTools.js';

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

const NON_VISION_SPECIALIST_RE =
  /\b(embed|embedding|rerank|whisper|tts|stt|transcribe|imagen|dall-e|flux|stable-diffusion)\b/i;

function isNonVisionSpecialist(modelId: string): boolean {
  return NON_VISION_SPECIALIST_RE.test(modelId);
}

function normalizeModalityList(raw?: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((m): m is string => typeof m === 'string')
    .map(m => m.trim().toLowerCase())
    .filter(Boolean);
}

function declaredCapabilitiesForModel(
  plugin: Plugin,
  modelId: string
): Partial<Record<CapabilityName, CapabilityFlag>> {
  const modalities = normalizeModalityList(plugin.modalities);
  const declared: Partial<Record<CapabilityName, CapabilityFlag>> = {
    text: { supported: true, evidence: 'provider_declared' },
    streaming: { supported: true, evidence: 'provider_declared' },
  };
  const perModel = plugin.model_capabilities?.[modelId];
  if (typeof perModel?.vision === 'boolean') {
    declared.vision = {
      supported: perModel.vision,
      evidence: perModel.vision ? 'provider_declared' : 'provider_declared',
    };
  } else if (
    (modalities.includes('vision') || modalities.includes('image')) &&
    !isNonVisionSpecialist(modelId)
  ) {
    // Provider manifest declares vision support for chat models in this provider.
    // Remains 'provider_declared' (never 'verified') until live runtime verification.
    declared.vision = { supported: true, evidence: 'provider_declared' };
  }
  if (typeof perModel?.reasoning === 'boolean') {
    declared.reasoning = {
      supported: perModel.reasoning,
      evidence: 'provider_declared',
    };
  } else if (plugin.model_reasoning?.[modelId]) {
    declared.reasoning = { supported: true, evidence: 'provider_declared' };
  }
  if (typeof perModel?.coding === 'boolean') {
    declared.coding = {
      supported: perModel.coding,
      evidence: 'provider_declared',
    };
  }
  if (
    modalities.includes('audio') &&
    !declared.audio_in &&
    !declared.audio_out &&
    !isNonVisionSpecialist(modelId)
  ) {
    declared.audio_in = { supported: true, evidence: 'provider_declared' };
  }
  if (modalities.includes('video') && !declared.video_in) {
    declared.video_in = { supported: true, evidence: 'provider_declared' };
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

function parseToolArgumentsObject(raw: unknown): Record<string, unknown> {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    return raw as Record<string, unknown>;
  }
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      return {};
    }
  }
  return {};
}

function extractPluginToolCalls(
  response: PluginResponse
): NormalizedChatResponse['toolCalls'] {
  const asAny = response as unknown as {
    choices?: Array<{
      message?: {
        tool_calls?: Array<{
          id?: string;
          type?: string;
          function?: { name?: string; arguments?: unknown };
        }>;
      };
    }>;
    tool_calls?: Array<{
      id?: string;
      type?: string;
      function?: { name?: string; arguments?: unknown };
    }>;
  };
  const rawCalls =
    (Array.isArray(asAny.choices) && asAny.choices[0]?.message?.tool_calls) ||
    asAny.tool_calls;
  if (!Array.isArray(rawCalls) || rawCalls.length === 0) return undefined;
  const calls = rawCalls
    .map((tc, idx) => {
      const name = tc?.function?.name?.trim();
      if (!name) return null;
      const args =
        typeof tc.function?.arguments === 'string'
          ? tc.function.arguments
          : JSON.stringify(tc.function?.arguments ?? {});
      return {
        id:
          typeof tc.id === 'string' && tc.id.trim()
            ? tc.id.trim()
            : `tool-${Date.now()}-${idx}`,
        name,
        arguments: args,
      };
    })
    .filter((item): item is NonNullable<typeof item> => item !== null);
  return calls.length > 0 ? calls : undefined;
}

function toChatMessages(request: NormalizedChatRequest): ChatMessage[] {
  return request.messages.map((m, idx) => ({
    id: `fusion-${idx}`,
    role: m.role,
    content: m.content,
    timestamp: Date.now(),
    ...(m.images && m.images.length > 0 ? { images: m.images } : {}),
    ...(m.toolCallId ? { tool_call_id: m.toolCallId } : {}),
    ...(m.toolCalls && m.toolCalls.length > 0
      ? {
          tool_calls: m.toolCalls.map(call => ({
            id: call.id,
            type: 'function' as const,
            function: { name: call.name, arguments: call.arguments },
          })),
        }
      : {}),
  }));
}

function createOllamaFusionAdapter(userId?: string): ProviderAdapter {
  return {
    id: 'ollama',
    protocol: 'openai-compatible',
    async discoverModels() {
      const models = await listCachedOllamaModels(userId ?? '__system__');
      return models.map(entry => ({
        id: entry.id,
        displayName: entry.id,
        capabilities: {
          text: { supported: true, evidence: 'provider_declared' },
          streaming: { supported: true, evidence: 'provider_declared' },
          ...(entry.supportsVision
            ? {
                vision: {
                  supported: true,
                  evidence: 'provider_declared' as const,
                },
              }
            : {}),
        },
      }));
    },
    async chat(
      request: NormalizedChatRequest
    ): Promise<NormalizedChatResponse> {
      const started = Date.now();
      const ollamaTools = request.tools?.length
        ? toOpenAICompatibleTools(
            request.tools.map(t => ({
              name: t.name,
              ...(t.description ? { description: t.description } : {}),
              ...(t.parameters ? { parameters: t.parameters } : {}),
            }))
          )
        : undefined;
      const resp = await ollamaService.generateChatResponse(
        {
          model: request.model,
          stream: false,
          messages: request.messages.map(m => ({
            role: m.role,
            content: m.content,
            ...(m.images && m.images.length > 0 ? { images: m.images } : {}),
            ...(m.toolCallId ? { tool_call_id: m.toolCallId } : {}),
            ...(m.toolCalls && m.toolCalls.length > 0
              ? {
                  tool_calls: m.toolCalls.map(call => ({
                    function: {
                      name: call.name,
                      arguments: parseToolArgumentsObject(call.arguments),
                    },
                  })),
                }
              : {}),
          })),
          ...(ollamaTools ? { tools: ollamaTools } : {}),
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
      const rawToolCalls = Array.isArray(resp.message?.tool_calls)
        ? resp.message.tool_calls
        : [];
      const extractedToolCalls = rawToolCalls
        .map((tc, idx) => {
          const fn = (
            tc as {
              id?: string;
              function?: { name?: string; arguments?: unknown };
            }
          ).function;
          const name = fn?.name?.trim();
          if (!name) return null;
          const rawId = (tc as { id?: string }).id;
          return {
            id:
              typeof rawId === 'string' && rawId.trim()
                ? rawId.trim()
                : `ollama-call-${Date.now()}-${idx}`,
            name,
            arguments:
              typeof fn?.arguments === 'string'
                ? fn.arguments
                : JSON.stringify(fn?.arguments ?? {}),
          };
        })
        .filter((c): c is NonNullable<typeof c> => c !== null);
      return {
        id: `ollama-${Date.now()}`,
        providerId: 'ollama',
        model: request.model,
        content: resp.message?.content ?? '',
        finishReason:
          extractedToolCalls.length > 0
            ? 'tool_calls'
            : resp.done
              ? 'stop'
              : 'unknown',
        ...(extractedToolCalls.length > 0
          ? { toolCalls: extractedToolCalls }
          : {}),
        latencyMs: Math.max(0, Date.now() - started),
      };
    },
    async *streamChat(
      request: NormalizedChatRequest
    ): AsyncIterable<NormalizedStreamEvent> {
      const started = Date.now();
      let firstTokenAt: number | undefined;
      let emittedText = '';
      let emittedToolCalls = 0;
      let finishReason: NormalizedChatResponse['finishReason'] = 'unknown';

      const queue: NormalizedStreamEvent[] = [];
      let streamError: unknown;
      let done = false;
      let wake: (() => void) | null = null;
      const notify = () => {
        if (wake) {
          const fn = wake;
          wake = null;
          fn();
        }
      };

      const streamPromise = ollamaService
        .generateChatStreamResponse(
          {
            model: request.model,
            messages: toChatMessages(request).map(m => ({
              role: m.role,
              content: m.content,
              ...(m.images ? { images: m.images } : {}),
            })),
            stream: true,
          },
          chunk => {
            if (chunk.message?.content) {
              if (firstTokenAt === undefined) firstTokenAt = Date.now();
              emittedText += chunk.message.content;
              queue.push({ type: 'text', delta: chunk.message.content });
              notify();
            }
            const thinkingText = (
              chunk.message as { thinking?: string } | undefined
            )?.thinking;
            if (typeof thinkingText === 'string' && thinkingText) {
              queue.push({ type: 'reasoning', delta: thinkingText });
              notify();
            }
            const rawToolCalls = Array.isArray(chunk.message?.tool_calls)
              ? chunk.message.tool_calls
              : [];
            for (const [idx, tc] of rawToolCalls.entries()) {
              const fn = (
                tc as {
                  id?: string;
                  function?: { name?: string; arguments?: unknown };
                }
              ).function;
              const name = fn?.name?.trim();
              if (!name) continue;
              emittedToolCalls += 1;
              queue.push({
                type: 'tool_call',
                call: {
                  id:
                    typeof (tc as { id?: string }).id === 'string' &&
                    (tc as { id?: string }).id!.trim()
                      ? (tc as { id?: string }).id!.trim()
                      : `ollama-call-${Date.now()}-${idx}`,
                  name,
                  arguments:
                    typeof fn?.arguments === 'string'
                      ? fn.arguments
                      : JSON.stringify(fn?.arguments ?? {}),
                },
              });
              notify();
            }
            if (chunk.done) {
              finishReason =
                emittedToolCalls > 0 ? 'tool_calls' : 'stop';
            }
          },
          err => {
            streamError = err;
            done = true;
            notify();
          },
          () => {
            done = true;
            notify();
          },
          request.signal,
          userId ? { userId } : undefined
        )
        .catch(err => {
          streamError = err;
          done = true;
          notify();
        });

      while (!done || queue.length > 0) {
        if (queue.length === 0) {
          await new Promise<void>(resolve => {
            wake = resolve;
          });
          continue;
        }
        const ev = queue.shift()!;
        yield ev;
      }
      await streamPromise;

      if (streamError) {
        throw classifyProviderError(streamError, {
          providerId: 'ollama',
          model: request.model,
        });
      }
      if (!emittedText.trim() && emittedToolCalls === 0) {
        throw new GatewayProviderError({
          category: 'empty_output',
          providerId: 'ollama',
          model: request.model,
          retryable: true,
          modelScoped: true,
          message: `Ollama model "${request.model}" returned an empty response.`,
        });
      }
      yield {
        type: 'done',
        finishReason: finishReason === 'unknown' ? 'stop' : finishReason,
        providerMetadata: {
          latencyMs: Math.max(0, Date.now() - started),
          ...(firstTokenAt !== undefined
            ? { ttftMs: Math.max(0, firstTokenAt - started) }
            : {}),
        },
      };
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
          ...(request.tools?.length
            ? {
                tools: request.tools.map(t => ({
                  name: t.name,
                  ...(t.description ? { description: t.description } : {}),
                  ...(t.parameters ? { parameters: t.parameters } : {}),
                })),
              }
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
      const toolCalls = extractPluginToolCalls(resp);
      return {
        id: resp.id || `${plugin.id}-${Date.now()}`,
        providerId: plugin.id,
        model: request.model,
        content: extractPluginResponseText(resp),
        finishReason: toolCalls?.length ? 'tool_calls' : 'stop',
        ...(toolCalls?.length ? { toolCalls } : {}),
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
      const started = Date.now();
      let firstTokenAt: number | undefined;
      let emittedText = '';
      let emittedToolCalls = 0;
      let latestUsage: NormalizedChatResponse['usage'];

      try {
        for await (const chunk of pluginService.executePluginStreamRequest(
          request.model,
          toChatMessages(request),
          {
            ...(request.temperature !== undefined
              ? { temperature: request.temperature }
              : {}),
            ...(request.maxTokens !== undefined
              ? { num_predict: request.maxTokens }
              : {}),
            ...(request.tools?.length
              ? {
                  tools: request.tools.map(t => ({
                    name: t.name,
                    ...(t.description ? { description: t.description } : {}),
                    ...(t.parameters ? { parameters: t.parameters } : {}),
                  })),
                }
              : {}),
          },
          userId,
          plugin.id,
          request.signal
        )) {
          if (chunk.type === 'content' && chunk.content) {
            if (firstTokenAt === undefined) firstTokenAt = Date.now();
            emittedText += chunk.content;
            yield { type: 'text', delta: chunk.content };
          } else if (chunk.type === 'reasoning' && chunk.content) {
            yield { type: 'reasoning', delta: chunk.content };
          } else if (chunk.type === 'tool_call' && chunk.toolCall) {
            emittedToolCalls += 1;
            yield {
              type: 'tool_call',
              call: {
                id: chunk.toolCall.id || `${plugin.id}-call-${emittedToolCalls}`,
                name: chunk.toolCall.name,
                arguments:
                  typeof chunk.toolCall.arguments === 'string'
                    ? chunk.toolCall.arguments
                    : JSON.stringify(chunk.toolCall.arguments ?? {}),
              },
            };
          } else if (chunk.type === 'usage' && chunk.usage) {
            latestUsage = {
              promptTokens: chunk.usage.promptTokens,
              completionTokens: chunk.usage.completionTokens,
              totalTokens:
                (chunk.usage.promptTokens ?? 0) +
                (chunk.usage.completionTokens ?? 0),
            };
            yield { type: 'usage', usage: latestUsage };
          }
        }
      } catch (err) {
        throw classifyProviderError(err, {
          providerId: plugin.id,
          model: request.model,
        });
      }

      if (!emittedText.trim() && emittedToolCalls === 0) {
        throw new GatewayProviderError({
          category: 'empty_output',
          providerId: plugin.id,
          model: request.model,
          retryable: true,
          modelScoped: true,
          message: `Provider "${plugin.id}" model "${request.model}" returned an empty stream.`,
        });
      }

      yield {
        type: 'done',
        finishReason: emittedToolCalls > 0 ? 'tool_calls' : 'stop',
        ...(latestUsage ? { usage: latestUsage } : {}),
        providerMetadata: {
          latencyMs: Math.max(0, Date.now() - started),
          ...(firstTokenAt !== undefined
            ? { ttftMs: Math.max(0, firstTokenAt - started) }
            : {}),
        },
      };
    },
  };
}

interface DiscoveredOllamaEntry {
  id: string;
  families: string[];
  supportsVision: boolean;
}

const OLLAMA_VISION_FAMILIES = new Set([
  'clip',
  'mllama',
  'qwen2vl',
  'qwen25vl',
  'llava',
  'gemma3',
  'pixtral',
  'internvl',
  'minicpm-v',
  'vision',
]);

async function listCachedOllamaModels(
  userId: string,
  options?: { forceRefresh?: boolean }
): Promise<DiscoveredOllamaEntry[]> {
  const discovery = await defaultCatalogDiscoveryService.getModels<DiscoveredOllamaEntry>(
    userId,
    {
      providerId: 'ollama',
      timeoutMs: 4_000,
      staleAfterMs: 30_000,
      ...(options?.forceRefresh ? { forceRefresh: true } : {}),
      discover: async () => {
        const models = await ollamaService.getModels();
        if (!Array.isArray(models)) return [];
        const entries: DiscoveredOllamaEntry[] = [];
        const seen = new Set<string>();
        for (const m of models) {
          const id = typeof m?.name === 'string' ? m.name.trim() : '';
          if (!id || seen.has(id)) continue;
          seen.add(id);
          const rawFamilies = Array.isArray(m?.details?.families)
            ? m.details.families
            : [];
          const families = rawFamilies
            .filter((f): f is string => typeof f === 'string')
            .map(f => f.trim().toLowerCase())
            .filter(Boolean);
          const supportsVision = families.some(f =>
            OLLAMA_VISION_FAMILIES.has(f)
          );
          entries.push({ id, families, supportsVision });
        }
        return entries;
      },
    }
  );
  return discovery.models;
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

export interface CatalogRefreshSummary {
  refreshedAt: string;
  providersSynced: number;
  modelsDiscovered: number;
  prunedModels: number;
  prunedDeployments: number;
  ollamaModels: number;
}

async function syncPluginsAndOllamaInto(
  userId: string,
  intelligence: ModelCapabilityIntelligenceService,
  supervisor: SupervisorOrchestrationService,
  options: { includeInactive: boolean; pruneStale: boolean; forceRefresh?: boolean }
): Promise<CatalogRefreshSummary> {
  const [plugins, ollamaModels] = await Promise.all([
    pluginService.getAllPlugins(userId),
    listCachedOllamaModels(userId, { forceRefresh: options.forceRefresh }),
  ]);

  let providersSynced = 0;
  let modelsDiscovered = 0;
  let prunedModels = 0;
  let prunedDeployments = 0;

  for (const plugin of plugins) {
    if (!isChatCapablePlugin(plugin)) continue;
    if (!options.includeInactive && !plugin.active) continue;
    providersSynced += 1;

    const pricing = mapPricingClassification(plugin);
    const modalities = normalizeModalityList(plugin.modalities);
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

    const modelList = getPluginModelList(plugin);
    const activeModelIds = new Set<string>();
    const activeDeploymentKeys = new Set<string>();

    for (const modelId of modelList) {
      activeModelIds.add(modelId);
      activeDeploymentKeys.add(`${plugin.id}:${modelId}`);
      modelsDiscovered += 1;

      const declared = declaredCapabilitiesForModel(plugin, modelId);
      const modelModalities = [...modalities];
      if (
        declared.vision?.supported === false &&
        modelModalities.includes('vision')
      ) {
        const idx = modelModalities.indexOf('vision');
        if (idx >= 0) modelModalities.splice(idx, 1);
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
          modalities: modelModalities,
          source: plugin.id,
        },
        pricing,
        metadata: {
          ...(plugin.availability_status
            ? { availabilityStatus: plugin.availability_status }
            : {}),
          ...(plugin.deprecated ? { deprecated: plugin.deprecated } : {}),
          ...(plugin.endpoint ? { endpoint: plugin.endpoint } : {}),
          capabilityProvenance:
            plugin.model_capabilities?.[modelId] !== undefined
              ? 'provider_per_model_metadata'
              : 'provider_manifest_modalities',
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

    // Only prune stale entries when the plugin returned a non-empty list so a
    // transient discovery error returning [] never wipes valid catalog entries.
    if (options.pruneStale && activeModelIds.size > 0) {
      prunedModels += intelligence.pruneProviderModels(
        plugin.id,
        activeModelIds
      ).length;
      prunedDeployments +=
        supervisor.deploymentRegistry.pruneProviderDeployments(
          plugin.id,
          activeDeploymentKeys
        ).length;
    }
  }

  const activeOllamaIds = new Set<string>();
  const activeOllamaKeys = new Set<string>();
  for (const entry of ollamaModels) {
    activeOllamaIds.add(entry.id);
    activeOllamaKeys.add(`ollama:${entry.id}`);
    const modelModalities = entry.supportsVision
      ? ['text', 'vision']
      : ['text'];
    intelligence.upsertDeclaredModel({
      providerId: 'ollama',
      modelId: entry.id,
      displayName: entry.id,
      availability: 'available',
      declaredCapabilities: {
        text: { supported: true, evidence: 'provider_declared' },
        streaming: { supported: true, evidence: 'provider_declared' },
        ...(entry.supportsVision
          ? {
              vision: {
                supported: true,
                evidence: 'provider_declared' as const,
              },
            }
          : {}),
      },
      providerReported: {
        modalities: modelModalities,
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
      modelId: entry.id,
      endpoint: 'http://127.0.0.1:11434',
      credentialRefLabel: 'local:ollama',
      apiCompatibility: 'ollama-native',
      availability: 'available',
    });
  }

  if (options.pruneStale && activeOllamaIds.size > 0) {
    prunedModels += intelligence.pruneProviderModels(
      'ollama',
      activeOllamaIds
    ).length;
    prunedDeployments += supervisor.deploymentRegistry.pruneProviderDeployments(
      'ollama',
      activeOllamaKeys
    ).length;
  }

  return {
    refreshedAt: new Date().toISOString(),
    providersSynced,
    modelsDiscovered: modelsDiscovered + ollamaModels.length,
    prunedModels,
    prunedDeployments,
    ollamaModels: ollamaModels.length,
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
      await syncPluginsAndOllamaInto(
        userId ?? 'default',
        intelligence,
        defaultSupervisorService,
        { includeInactive: false, pruneStale: true }
      );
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
  await syncPluginsAndOllamaInto(userId, supervisor.intelligence, supervisor, {
    includeInactive: true,
    pruneStale: true,
  });
}

/**
 * Trigger bounded stale-model discovery across active configured providers,
 * then re-sync and prune removed models from the unified catalog.
 */
export async function refreshModelCatalogForUser(
  userId: string,
  supervisor: SupervisorOrchestrationService = defaultSupervisorService,
  options?: { forceRefresh?: boolean }
): Promise<CatalogRefreshSummary> {
  if (options?.forceRefresh !== false) {
    try {
      await pluginService.refreshStaleModels(userId);
    } catch {
      // Non-fatal: continue syncing whatever catalog entries are available.
    }
  }
  return syncPluginsAndOllamaInto(userId, supervisor.intelligence, supervisor, {
    includeInactive: true,
    pruneStale: true,
    forceRefresh: options?.forceRefresh !== false,
  });
}

function buildInvokerMessages(input: {
  systemInstruction: string;
  documentContextText?: string;
  historyMessages?: readonly OrchestrationHistoryMessage[];
  prompt: string;
  images?: string[];
  canSendImages: boolean;
}): NormalizedChatMessage[] {
  const sysParts = [input.systemInstruction.trim()].filter(Boolean);
  if (input.documentContextText?.trim()) {
    sysParts.push(
      `Document & retrieval context for this conversation:\n${input.documentContextText.trim()}`
    );
  }
  const messages: NormalizedChatMessage[] = [
    { role: 'system', content: sysParts.join('\n\n') },
  ];
  if (Array.isArray(input.historyMessages)) {
    for (const msg of input.historyMessages) {
      if (!msg.content?.trim() && !(msg.images && msg.images.length > 0)) {
        continue;
      }
      const msgImages =
        input.canSendImages && msg.images && msg.images.length > 0
          ? msg.images
          : undefined;
      messages.push({
        role: msg.role,
        content: msg.content || '',
        ...(msgImages ? { images: msgImages } : {}),
      });
    }
  }
  messages.push({
    role: 'user',
    content: input.prompt,
    ...(input.canSendImages && input.images && input.images.length > 0
      ? { images: input.images }
      : {}),
  });
  return messages;
}

/**
 * Create an authenticated per-user provider invoker for production supervisor
 * routes (`ORCA-P3-004`). Invokes ONLY the exact deployment selected by the
 * failover engine, resolves and forwards the decrypted user credential to the
 * adapter, fails closed if credentials/authorization are missing, validates
 * attachments, and enforces `allowExternalMedia === true` before forwarding
 * images to non-local providers (`ORCA-P3-005`).
 */
export function createAuthorizedSupervisorInvoker(
  userId: string
): import('./supervisor.js').OrchestratorInvoker {
  return async input => {
    const providerId = input.deployment.providerId;
    const modelId = input.deployment.providerModelId;
    const rawImages = Array.isArray(input.images) ? input.images : [];
    const validatedImages =
      rawImages.length > 0 ? validateImageAttachments(rawImages) : [];
    const hasImages = validatedImages.length > 0;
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

    if (hasImages && !matchesCapability(input.deployment, 'vision')) {
      const err = new Error(
        `Deployment "${input.deployment.deploymentKey}" does not support image input.`
      );
      (err as Error & { statusCode?: number; code?: string }).statusCode = 422;
      (err as Error & { statusCode?: number; code?: string }).code =
        'unsupported_modality';
      throw err;
    }

    const canSendImages =
      matchesCapability(input.deployment, 'vision') &&
      (isLocalProvider || input.allowExternalMedia === true);

    const effectiveSystemInstruction = input.workspaceContext?.systemSummary
      ? `${input.systemInstruction}\n\n${input.workspaceContext.systemSummary}`
      : input.systemInstruction;

    const messages = buildInvokerMessages({
      systemInstruction: effectiveSystemInstruction,
      documentContextText: input.documentContextText,
      historyMessages: input.historyMessages,
      prompt: input.prompt,
      images: hasImages ? validatedImages : undefined,
      canSendImages,
    });

    const allowWorkspaceTools = Boolean(
      input.workspaceContext?.workTaskId &&
      input.workspaceContext.allowTools !== false
    );
    const workspaceTools = allowWorkspaceTools
      ? toWorkspaceNormalizedTools()
      : undefined;

    let adapter: ProviderAdapter;
    let knownSecrets: Array<string | undefined> = [];
    let secretResolver: () => string | undefined = () => undefined;

    if (providerId === 'ollama') {
      adapter = createOllamaFusionAdapter(userId);
    } else {
      const plugin = await pluginService.getPlugin(providerId, userId);
      if (!plugin || !plugin.active) {
        const err = new Error(
          `Provider "${providerId}" is disabled or not available for this account.`
        );
        (err as Error & { statusCode?: number; code?: string }).statusCode =
          503;
        (err as Error & { statusCode?: number; code?: string }).code =
          'unavailable';
        throw err;
      }

      let ctx: {
        apiKey: string | null;
        variables: Record<string, string | number | boolean>;
      };
      try {
        ctx = await pluginService.getGatewayPluginContext(plugin, userId);
      } catch {
        ctx = { apiKey: null, variables: {} };
      }

      const envKey =
        plugin.auth?.key_env && process.env[plugin.auth.key_env]
          ? process.env[plugin.auth.key_env]
          : undefined;
      const resolvedKey =
        ctx.apiKey ||
        (await pluginService.getApiKey(plugin, userId)) ||
        envKey ||
        undefined;

      if (pluginRequiresApiKey(plugin) && !resolvedKey) {
        const err = new Error(
          `No API credential configured for provider "${providerId}".`
        );
        (err as Error & { statusCode?: number; code?: string }).statusCode =
          401;
        (err as Error & { statusCode?: number; code?: string }).code = 'auth';
        throw err;
      }

      const gatewayAdapter = resolveGatewayAdapterForPlugin(
        plugin,
        ctx.variables
      );
      adapter = gatewayAdapter ?? createPluginBridgeAdapter(plugin, userId);
      knownSecrets = resolvedKey ? [resolvedKey] : [];
      secretResolver = () => resolvedKey;
    }

    const MAX_ORCHESTRATED_TOOL_ROUNDS = allowWorkspaceTools ? 12 : 1;
    const evidence = [`provider=${providerId}`, `model=${modelId}`];
    let totalPromptTokens = 0;
    let totalCompletionTokens = 0;
    let totalTokens = 0;
    let hasUsage = false;

    try {
      for (let round = 0; round < MAX_ORCHESTRATED_TOOL_ROUNDS; round++) {
        const isFinalRound = round === MAX_ORCHESTRATED_TOOL_ROUNDS - 1;
        const req: NormalizedChatRequest = {
          providerId,
          model: modelId,
          messages: [...messages],
          ...(!isFinalRound && workspaceTools?.length
            ? { tools: workspaceTools }
            : {}),
          signal: input.signal,
        };
        const res = await adapter.chat(req, secretResolver);
        if (res.usage) {
          hasUsage = true;
          totalPromptTokens += res.usage.promptTokens ?? 0;
          totalCompletionTokens += res.usage.completionTokens ?? 0;
          totalTokens +=
            res.usage.totalTokens ??
            (res.usage.promptTokens ?? 0) + (res.usage.completionTokens ?? 0);
        }

        if (
          !isFinalRound &&
          allowWorkspaceTools &&
          input.workspaceContext &&
          res.toolCalls &&
          res.toolCalls.length > 0
        ) {
          messages.push({
            role: 'assistant',
            content: res.content || '',
            toolCalls: res.toolCalls,
          });
          for (const call of res.toolCalls) {
            const toolResult = await executeWorkspaceTool({
              userId: input.workspaceContext.userId,
              workTaskId: input.workspaceContext.workTaskId,
              name: call.name,
              args: parseToolArgumentsObject(call.arguments),
              signal: input.signal,
            });
            evidence.push(
              `tool:${call.name}=${toolResult.isError ? 'err' : 'ok'}`
            );
            messages.push({
              role: 'tool',
              content: toolResult.text,
              toolCallId: call.id,
            });
          }
          continue;
        }

        if (!res.content.trim() && !(res.toolCalls && res.toolCalls.length > 0)) {
          throw new GatewayProviderError({
            category: 'empty_output',
            providerId,
            model: modelId,
            retryable: true,
            modelScoped: true,
            message: `Deployment "${buildDeploymentKey(providerId, modelId)}" returned an empty response.`,
          });
        }

        const usageSummary = hasUsage
          ? {
              promptTokens: totalPromptTokens,
              completionTokens: totalCompletionTokens,
              totalTokens,
            }
          : undefined;

        const isStructuredStage =
          input.role === 'supervisor' &&
          (input.systemInstruction.includes('PLAN_STAGE') ||
            input.systemInstruction.includes('DECOMPOSE_STAGE') ||
            input.systemInstruction.includes('REVIEW_STAGE'));

        const parsedStructured = parseStructuredSupervisorOutput({
          rawContent: res.content,
          role: input.role,
          requireStructured: false,
          evidence: evidence.slice(0, 20),
          usage: usageSummary,
        });

        if (isStructuredStage && !parsedStructured.ok) {
          evidence.push(`structured_validation_error=${parsedStructured.error}`);
        }

        const validated = parsedStructured.ok ? parsedStructured.output : undefined;
        return {
          content: validated?.content ?? res.content,
          ...(validated?.summary ? { summary: validated.summary } : {}),
          evidence: (validated?.evidence ?? evidence).slice(0, 20),
          ...(validated?.reviewDecision
            ? { reviewDecision: validated.reviewDecision }
            : {}),
          ...(validated?.reviewIssues?.length
            ? { reviewIssues: validated.reviewIssues }
            : {}),
          ...(validated?.subtasks?.length
            ? { subtasks: validated.subtasks }
            : {}),
          ...(validated?.correctionTargetTaskIds?.length
            ? { correctionTargetTaskIds: validated.correctionTargetTaskIds }
            : {}),
          ...(usageSummary ? { usage: usageSummary } : {}),
        };
      }
      throw new Error('Supervisor tool loop exhausted maximum rounds.');
    } catch (err) {
      throw classifyProviderError(err, {
        providerId,
        model: modelId,
        knownSecrets,
      });
    }
  };
}
void toWorkspaceProviderToolSpecs;

export interface AutoModelRouteResult {
  selected: {
    model: string;
    providerType: ChatProviderSelection['providerType'];
    providerId?: string;
    deploymentKey: string;
  } | null;
  plan: TaskPlan;
  decision: DecisionRoutingOutcome;
}

/**
 * Resolve the optimal healthy deployment across all configured providers using
 * Stage 1 `planTask` and `DecisionRoutingService` for Auto chat mode.
 */
export async function resolveAutoModelForChatTurn(input: {
  userId: string;
  prompt: string;
  hasImages?: boolean;
  hasAudio?: boolean;
  hasVideo?: boolean;
  attachmentCount?: number;
  supervisor?: SupervisorOrchestrationService;
}): Promise<AutoModelRouteResult> {
  const supervisor = input.supervisor ?? defaultSupervisorService;
  await syncUnifiedCatalogForUser(input.userId, supervisor);

  const plan = planTask(input.prompt, {
    hasImages: input.hasImages,
    hasAudio: input.hasAudio,
    hasVideo: input.hasVideo,
    attachmentCount: input.attachmentCount,
  });

  const decisionRouter = new DecisionRoutingService(
    supervisor.intelligence,
    supervisor.router
  );

  const hardCaps: CapabilityName[] = ['text'];
  if (input.hasImages) hardCaps.push('vision');
  if (input.hasAudio) hardCaps.push('audio_in');
  if (input.hasVideo) hardCaps.push('video_in');

  let decision = await decisionRouter.route({
    mode: plan.recommendedMode,
    taskCategory: plan.taskCategory,
    requiredCapabilities: plan.requiredCapabilities,
    promptSummary: input.prompt.slice(0, 200),
    includeAllRegisteredProviders: true,
  });

  if (!decision.selected) {
    decision = await decisionRouter.route({
      mode: plan.recommendedMode,
      taskCategory: plan.taskCategory,
      requiredCapabilities: hardCaps,
      promptSummary: input.prompt.slice(0, 200),
      includeAllRegisteredProviders: true,
    });
  }

  if (!decision.selected) {
    return { selected: null, plan, decision };
  }

  const providerId = decision.selected.providerId;
  return {
    selected: {
      model: decision.selected.modelId,
      providerType: providerId === 'ollama' ? 'ollama' : 'plugin',
      ...(providerId !== 'ollama' ? { providerId } : {}),
      deploymentKey: decision.selected.key,
    },
    plan,
    decision,
  };
}

/**
 * Evaluate compatibility for a user-pinned Direct model using Stage 1 capability
 * intelligence without ever substituting or overriding the user's choice.
 */
export async function checkDirectModelCompatibility(input: {
  userId: string;
  providerId: string;
  model: string;
  requiredCapabilities?: readonly CapabilityName[];
  supervisor?: SupervisorOrchestrationService;
}): Promise<{
  compatible: boolean;
  incompatibleCapabilities: CapabilityName[];
  warnings: string[];
  isExternalProvider: boolean;
  deploymentKey: string;
}> {
  const supervisor = input.supervisor ?? defaultSupervisorService;
  if (supervisor.intelligence.listRecords().length === 0) {
    await syncUnifiedCatalogForUser(input.userId, supervisor);
  }
  const decisionRouter = new DecisionRoutingService(
    supervisor.intelligence,
    supervisor.router
  );
  const deploymentKey = `${input.providerId}:${input.model}`;
  const outcome = await decisionRouter.route({
    mode: 'manual',
    selectedModelKey: deploymentKey,
    requiredCapabilities: input.requiredCapabilities ?? ['text'],
  });
  const isExternalProvider =
    input.providerId !== 'ollama' && outcome.selected?.pricing.tier !== 'local';
  return {
    compatible: outcome.compatible,
    incompatibleCapabilities: outcome.incompatibleCapabilities,
    warnings: outcome.warnings,
    isExternalProvider,
    deploymentKey,
  };
}

export function buildStage1RegistryForPlugin(
  plugin: Plugin,
  model: string,
  supervisor: SupervisorOrchestrationService = defaultSupervisorService
): ModelCapabilityRegistry | undefined {
  const record = supervisor.intelligence.getByKey(`${plugin.id}:${model}`);
  if (!record) return undefined;
  return supervisor.intelligence.toRegistry();
}
