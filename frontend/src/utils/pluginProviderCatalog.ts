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

import type { Plugin, PluginCapabilityType, PluginType } from '@/types';

export type PluginModelCapability =
  | 'Chat'
  | 'Embedding'
  | 'Image'
  | 'Video'
  | 'Audio'
  | 'Speech'
  | 'Transcription'
  | 'Decision';

export interface PluginProviderCatalogEntry {
  id: string;
  capabilities: PluginModelCapability[];
}

const CAPABILITY_ORDER: PluginModelCapability[] = [
  'Chat',
  'Image',
  'Video',
  'Audio',
  'Speech',
  'Transcription',
  'Embedding',
  'Decision',
];

const PRIMARY_CAPABILITY: Record<PluginType, PluginModelCapability> = {
  chat: 'Chat',
  completion: 'Chat',
  embedding: 'Embedding',
  image: 'Image',
  audio: 'Audio',
  stt: 'Transcription',
  tts: 'Speech',
  video: 'Video',
  decision: 'Decision',
};

const PLUGIN_CAPABILITY: Record<PluginCapabilityType, PluginModelCapability> = {
  completion: 'Chat',
  embedding: 'Embedding',
  image: 'Image',
  audio: 'Audio',
  stt: 'Transcription',
  tts: 'Speech',
  video: 'Video',
  decision: 'Decision',
};

export function buildPluginProviderCatalog(
  plugin: Plugin
): PluginProviderCatalogEntry[] {
  const catalog = new Map<string, Set<PluginModelCapability>>();

  const addModels = (
    modelIds: string[] | undefined,
    capability: PluginModelCapability
  ) => {
    for (const modelId of modelIds || []) {
      if (typeof modelId !== 'string' || !modelId.trim()) continue;
      const normalizedModelId = modelId.trim();
      const capabilities = catalog.get(normalizedModelId) ?? new Set();
      capabilities.add(capability);
      catalog.set(normalizedModelId, capabilities);
    }
  };

  addModels(plugin.model_map, PRIMARY_CAPABILITY[plugin.type]);

  for (const capabilityType of Object.keys(
    plugin.capabilities || {}
  ) as PluginCapabilityType[]) {
    addModels(
      plugin.capabilities?.[capabilityType]?.model_map,
      PLUGIN_CAPABILITY[capabilityType]
    );
  }

  return Array.from(catalog, ([id, capabilities]) => ({
    id,
    capabilities: CAPABILITY_ORDER.filter(capability =>
      capabilities.has(capability)
    ),
  }));
}

export function pluginSupportsModelRefresh(plugin: Plugin): boolean {
  return plugin.type === 'chat' || plugin.type === 'completion';
}

// A provider's model listing covers every modality it sells, so an
// auto-discovered catalog also carries speech, image and embedding models.
// They stay in the plugin's catalog for the pickers that want them; only the
// chat model list filters them out.
const NON_CHAT_MODEL_PATTERNS = [
  'dall-e',
  'embed',
  'gpt-image',
  'moderation',
  'muse-image',
  'rerank',
  'sam-3',
  'sora',
  'stable-diffusion',
  'text-to-speech',
  'transcribe',
  'tts',
  'whisper',
];

export function isChatCapableModelId(modelId: string): boolean {
  const normalized = modelId.toLocaleLowerCase();
  return !NON_CHAT_MODEL_PATTERNS.some(pattern => normalized.includes(pattern));
}

/**
 * Models a plugin can answer chat requests with: its catalog minus anything it
 * declares under another capability, minus well-known non-chat model families.
 */
export function getPluginChatModels(plugin: {
  id?: string;
  model_map?: string[];
  manual_models?: string[];
  capabilities?: Plugin['capabilities'];
}): string[] {
  const capabilityModels = new Set<string>();
  for (const [capabilityType, capability] of Object.entries(
    plugin.capabilities || {}
  ) as [PluginCapabilityType, { model_map?: string[] } | undefined][]) {
    if (capabilityType === 'completion') continue;
    // OpenRouter's primary list is filtered for text output by the server.
    // A second listing in a media API does not cancel text support.
    if (
      plugin.id === 'openrouter' &&
      ['audio', 'image', 'video'].includes(capabilityType)
    )
      continue;
    for (const modelId of capability?.model_map || []) {
      capabilityModels.add(modelId.trim());
    }
  }

  const seen = new Set<string>();
  const merged: string[] = [];
  const candidates = [
    ...(plugin.capabilities?.completion?.model_map || []),
    ...(plugin.model_map || []),
    ...(plugin.manual_models || []),
  ];
  for (const raw of candidates) {
    if (typeof raw !== 'string') continue;
    const trimmed = raw.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    if (capabilityModels.has(trimmed) || !isChatCapableModelId(trimmed)) {
      continue;
    }
    seen.add(trimmed);
    merged.push(trimmed);
  }
  return merged;
}

export type ProviderFilterKey =
  | 'all'
  | 'free'
  | 'trial'
  | 'local'
  | 'vision'
  | 'coding'
  | 'reasoning'
  | 'deprecated';

export function pluginMatchesProviderFilter(
  plugin: Plugin,
  filter: ProviderFilterKey
): boolean {
  if (filter === 'all') return true;
  if (filter === 'free') return plugin.free_tier_status === 'free';
  if (filter === 'trial') return plugin.free_tier_status === 'trial';
  if (filter === 'local') return plugin.free_tier_status === 'local';
  if (filter === 'deprecated') {
    return (
      plugin.availability_status === 'deprecated' || Boolean(plugin.deprecated)
    );
  }
  if (filter === 'vision') {
    return Boolean(plugin.modalities?.includes('vision'));
  }
  if (filter === 'coding') {
    const modelIds = [
      ...(plugin.model_map || []),
      ...(plugin.manual_models || []),
    ];
    return (
      plugin.id.includes('code') ||
      modelIds.some(id => /coder|codex|code|devstral|starcoder/i.test(id))
    );
  }
  if (filter === 'reasoning') {
    if (Object.values(plugin.model_reasoning || {}).some(Boolean)) {
      return true;
    }
    const modelIds = [
      ...(plugin.model_map || []),
      ...(plugin.manual_models || []),
    ];
    return modelIds.some(id => /r1|o1|o3|o4|reason|thinking|qwq/i.test(id));
  }
  return true;
}

export function pluginMatchesProviderSearch(
  plugin: Plugin,
  query: string
): boolean {
  const normalizedQuery = query.trim().toLocaleLowerCase();
  if (!normalizedQuery) return true;

  return [
    plugin.name,
    plugin.id,
    plugin.type,
    plugin.free_tier_status,
    ...(plugin.modalities || []),
    ...(plugin.manual_models || []),
    ...buildPluginProviderCatalog(plugin).map(model => model.id),
  ].some(value => value?.toLocaleLowerCase().includes(normalizedQuery));
}
