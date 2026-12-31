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

import type { OllamaModel, Plugin } from '@/types';
import { formatContextLength } from '@/utils/modelNames';

export type ModelCapabilityTag =
  | 'chat'
  | 'coding'
  | 'reasoning'
  | 'vision'
  | 'audio'
  | 'embedding'
  | 'image'
  | 'decision';

export type ModelFilterKey =
  | 'all'
  | 'chat'
  | 'coding'
  | 'reasoning'
  | 'vision'
  | 'audio'
  | 'embedding'
  | 'image'
  | 'decision'
  | 'local'
  | 'open-weight'
  | 'free-inference';

export type ModelHostingKind = 'local' | 'remote' | 'unknown';

export interface ModelCapabilityProfile {
  capabilities: ModelCapabilityTag[];
  hosting: ModelHostingKind;
  openWeight: boolean;
  /** Strictly true only when backing plugin explicitly marks free_tier_status === 'free'. */
  freeInference: boolean;
  contextWindowTokens: number | null;
  contextWindowLabel: string;
  availability: 'available' | 'unavailable';
  providerLabel: string;
  providerId: string | null;
  tierLabel: 'free' | 'trial' | 'paid' | 'local' | 'unknown';
  deprecated: boolean;
  supportsTools: boolean | null;
}

const CODING_PATTERN =
  /\b(coder|codex|code|devstral|starcoder|codellama|qwen.*coder|deepseek-coder|sqlcoder|codestral)\b/i;
const REASONING_PATTERN =
  /(^|[-_/:])(r1|o1|o3|o4|reasoner|reasoning|thinking|qwq|magistral)($|[-_/:.]|\d)/i;
const VISION_PATTERN =
  /(^|[-_/:])(vision|vl|llava|bakllava|moondream|pixtral|qwen.*vl|gemma-?3|gemini|gpt-4o|gpt-4\.1|gpt-5|claude-3|claude-4|llama-3\.2-11b|llama-3\.2-90b|llama-4)($|[-_/:.])/i;
const AUDIO_PATTERN =
  /(whisper|audio|tts|speech|transcribe|voice|kokoro|parler|bark)/i;
const EMBEDDING_PATTERN = /(embed|bge|nomic-embed|mxbai-embed|e5-|rerank)/i;
const IMAGE_GEN_PATTERN =
  /(dall-e|gpt-image|flux|stable-diffusion|sdxl|sd3|imagen|midjourney|muse-image|recraft|ideogram|seedream)/i;

const OPEN_WEIGHT_FAMILY_PATTERN =
  /(llama|mistral|mixtral|qwen|gemma|deepseek|phi-?\d|phi\d|yi-|command-r|starcoder|codellama|devstral|llava|olmo|smollm|granite|internlm|zephyr|vicuna|falcon|mpt|nemotron|glm|kimi|minimax)/i;

const LOCAL_PROVIDER_IDS = new Set([
  'ollama',
  'lmstudio',
  'llamacpp',
  'llama-cpp',
  'vllm',
  'localai',
  'comfyui',
]);

function isLocalEndpoint(endpoint?: string): boolean {
  if (!endpoint) return false;
  try {
    const url = new URL(endpoint);
    return (
      url.hostname === 'localhost' ||
      url.hostname === '127.0.0.1' ||
      url.hostname === '::1' ||
      url.hostname === '[::1]'
    );
  } catch {
    return false;
  }
}

export function resolveModelPlugin(
  model: OllamaModel,
  plugins: Plugin[]
): Plugin | undefined {
  if (!model.pluginId) return undefined;
  return plugins.find(plugin => plugin.id === model.pluginId);
}

/**
 * Derive an honest, metadata-grounded capability profile for a model.
 * Open-weight models are NEVER treated as free hosted inference; only an
 * explicit plugin `free_tier_status === 'free'` sets `freeInference`.
 */
export function getModelCapabilityProfile(
  model: OllamaModel,
  plugin?: Plugin
): ModelCapabilityProfile {
  const id = (model.name || model.model || '').trim();
  const normalizedId = id.toLocaleLowerCase();
  const family = (model.details?.family || '').toLocaleLowerCase();
  const families = (model.details?.families || []).map(f =>
    f.toLocaleLowerCase()
  );
  const haystack = `${normalizedId} ${family} ${families.join(' ')}`;

  const capabilities = new Set<ModelCapabilityTag>();

  if (model.isDecision) {
    capabilities.add('decision');
  }
  if (EMBEDDING_PATTERN.test(haystack) || plugin?.type === 'embedding') {
    capabilities.add('embedding');
  }
  if (IMAGE_GEN_PATTERN.test(haystack) || plugin?.type === 'image') {
    capabilities.add('image');
  }
  if (
    AUDIO_PATTERN.test(haystack) ||
    plugin?.type === 'audio' ||
    plugin?.type === 'stt' ||
    plugin?.type === 'tts'
  ) {
    capabilities.add('audio');
  }

  const isNonChatOnly =
    model.isDecision ||
    capabilities.has('embedding') ||
    capabilities.has('image') ||
    capabilities.has('audio');

  if (!isNonChatOnly) {
    capabilities.add('chat');
  }

  if (CODING_PATTERN.test(haystack)) {
    capabilities.add('coding');
    capabilities.add('chat');
  }

  const pluginReasoning = plugin?.model_reasoning?.[id];
  if (
    model.reasoningSupport === true ||
    pluginReasoning === true ||
    REASONING_PATTERN.test(haystack)
  ) {
    capabilities.add('reasoning');
  }

  const pluginVisionCapable =
    plugin?.modalities?.includes('vision') === true &&
    !model.isDecision &&
    !capabilities.has('embedding');
  if (
    model.decisionImages === true ||
    families.includes('clip') ||
    families.includes('mllama') ||
    VISION_PATTERN.test(normalizedId) ||
    (pluginVisionCapable && !IMAGE_GEN_PATTERN.test(normalizedId))
  ) {
    capabilities.add('vision');
  }

  // Also capture explicit plugin capability map membership.
  if (plugin?.capabilities) {
    if (plugin.capabilities.embedding?.model_map?.includes(id)) {
      capabilities.add('embedding');
    }
    if (plugin.capabilities.image?.model_map?.includes(id)) {
      capabilities.add('image');
    }
    if (
      plugin.capabilities.audio?.model_map?.includes(id) ||
      plugin.capabilities.stt?.model_map?.includes(id) ||
      plugin.capabilities.tts?.model_map?.includes(id)
    ) {
      capabilities.add('audio');
    }
    if (plugin.capabilities.decision?.model_map?.includes(id)) {
      capabilities.add('decision');
    }
  }

  const isOllamaLocal =
    !model.isPlugin &&
    !model.isPersona &&
    !model.isAgent &&
    !/(^|[-:])cloud$/i.test(id);

  const isPluginLocal =
    Boolean(plugin) &&
    (plugin?.free_tier_status === 'local' ||
      LOCAL_PROVIDER_IDS.has(plugin?.id || '') ||
      isLocalEndpoint(plugin?.endpoint) ||
      isLocalEndpoint(plugin?.base_url));

  let hosting: ModelHostingKind = 'unknown';
  if (isOllamaLocal || isPluginLocal) {
    hosting = 'local';
  } else if (model.isPlugin || model.isAgent || /(^|[-:])cloud$/i.test(id)) {
    hosting = 'remote';
  } else if (model.isPersona) {
    hosting = 'unknown';
  }

  const openWeight = isOllamaLocal || OPEN_WEIGHT_FAMILY_PATTERN.test(haystack);

  // Strictly metadata-backed free inference — never infer from open-weight.
  const freeInference = plugin?.free_tier_status === 'free';

  const contextTokens =
    typeof model.contextLength === 'number' && model.contextLength > 0
      ? model.contextLength
      : typeof plugin?.model_context?.[id] === 'number' &&
          plugin.model_context[id] > 0
        ? plugin.model_context[id]
        : null;

  const providerLabel = model.isPersona
    ? 'Persona'
    : model.isAgent
      ? model.agentName || model.agentId || 'Agent'
      : model.isPlugin
        ? model.pluginName || plugin?.name || model.pluginId || 'Provider'
        : /(^|[-:])cloud$/i.test(id)
          ? 'Ollama Cloud'
          : 'Ollama';

  const tierLabel: ModelCapabilityProfile['tierLabel'] =
    plugin?.free_tier_status && plugin.free_tier_status !== 'unknown'
      ? plugin.free_tier_status
      : isOllamaLocal
        ? 'local'
        : 'unknown';

  return {
    capabilities: Array.from(capabilities),
    hosting,
    openWeight,
    freeInference,
    contextWindowTokens: contextTokens,
    contextWindowLabel: contextTokens
      ? formatContextLength(contextTokens)
      : 'Unknown',
    availability: model.isUnavailable ? 'unavailable' : 'available',
    providerLabel,
    providerId: model.pluginId ?? (isOllamaLocal ? 'ollama' : null),
    tierLabel,
    deprecated:
      plugin?.availability_status === 'deprecated' ||
      Boolean(plugin?.deprecated),
    supportsTools:
      typeof plugin?.supports_tools === 'boolean'
        ? plugin.supports_tools
        : null,
  };
}

export function modelMatchesCapabilityFilter(
  model: OllamaModel,
  filter: ModelFilterKey,
  plugin?: Plugin
): boolean {
  if (filter === 'all') return true;
  const profile = getModelCapabilityProfile(model, plugin);
  if (filter === 'local') return profile.hosting === 'local';
  if (filter === 'open-weight') return profile.openWeight;
  if (filter === 'free-inference') return profile.freeInference;
  return profile.capabilities.includes(filter);
}

/**
 * Resolve models that appear capable of understanding image inputs (vision).
 * Used by the Images → Understand tab to hand off directly to Chat.
 */
export function filterVisionCapableModels(
  models: OllamaModel[],
  plugins: Plugin[]
): OllamaModel[] {
  return models.filter(model => {
    if (model.isUnavailable || model.isPersona || model.isDecision)
      return false;
    const plugin = resolveModelPlugin(model, plugins);
    const profile = getModelCapabilityProfile(model, plugin);
    return (
      profile.capabilities.includes('vision') &&
      profile.capabilities.includes('chat')
    );
  });
}
