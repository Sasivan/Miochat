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

import type { Plugin } from '../types/index.js';

export type PluginFreeTierStatus =
  'free' | 'trial' | 'paid' | 'local' | 'unknown';

export type PluginAvailabilityStatus = 'active' | 'deprecated' | 'preview';

export interface ProviderCatalogMetadata {
  free_tier_status: PluginFreeTierStatus;
  pricing_source: string;
  modalities: string[];
  supports_tools: boolean;
  supports_structured_output: boolean;
  availability_status: PluginAvailabilityStatus;
  data_verified_at: string;
  deprecated?: string;
}

const VERIFIED_AT = '2026-12-30';
const SOURCE_PROVIDER_DOCS = `Provider-reported / Volatile (checked ${VERIFIED_AT})`;
const SOURCE_LOCAL_WEIGHTS = `Local self-hosted inference (₹0 API cost; hardware-dependent)`;

export const BUNDLED_CATALOG_METADATA: Readonly<
  Record<string, ProviderCatalogMetadata>
> = Object.freeze({
  anthropic: {
    free_tier_status: 'paid',
    pricing_source: SOURCE_PROVIDER_DOCS,
    modalities: ['text', 'vision'],
    supports_tools: true,
    supports_structured_output: true,
    availability_status: 'active',
    data_verified_at: VERIFIED_AT,
  },
  baseten: {
    free_tier_status: 'paid',
    pricing_source: SOURCE_PROVIDER_DOCS,
    modalities: ['text', 'decision'],
    supports_tools: true,
    supports_structured_output: true,
    availability_status: 'active',
    data_verified_at: VERIFIED_AT,
  },
  bedrock: {
    free_tier_status: 'paid',
    pricing_source: SOURCE_PROVIDER_DOCS,
    modalities: ['text', 'vision'],
    supports_tools: true,
    supports_structured_output: true,
    availability_status: 'active',
    data_verified_at: VERIFIED_AT,
  },
  cerebras: {
    free_tier_status: 'trial',
    pricing_source: SOURCE_PROVIDER_DOCS,
    modalities: ['text'],
    supports_tools: true,
    supports_structured_output: true,
    availability_status: 'active',
    data_verified_at: VERIFIED_AT,
  },
  'cloudflare-workers-ai': {
    free_tier_status: 'free',
    pricing_source: SOURCE_PROVIDER_DOCS,
    modalities: ['text'],
    supports_tools: true,
    supports_structured_output: true,
    availability_status: 'active',
    data_verified_at: VERIFIED_AT,
  },
  'codex-oauth': {
    free_tier_status: 'paid',
    pricing_source: 'ChatGPT account OAuth session',
    modalities: ['text'],
    supports_tools: true,
    supports_structured_output: true,
    availability_status: 'active',
    data_verified_at: VERIFIED_AT,
  },
  cohere: {
    free_tier_status: 'trial',
    pricing_source: SOURCE_PROVIDER_DOCS,
    modalities: ['text'],
    supports_tools: true,
    supports_structured_output: true,
    availability_status: 'active',
    data_verified_at: VERIFIED_AT,
  },
  comfyui: {
    free_tier_status: 'local',
    pricing_source: SOURCE_LOCAL_WEIGHTS,
    modalities: ['image'],
    supports_tools: false,
    supports_structured_output: false,
    availability_status: 'active',
    data_verified_at: VERIFIED_AT,
  },
  dashscope: {
    free_tier_status: 'trial',
    pricing_source: SOURCE_PROVIDER_DOCS,
    modalities: ['text', 'vision'],
    supports_tools: true,
    supports_structured_output: true,
    availability_status: 'active',
    data_verified_at: VERIFIED_AT,
  },
  deepinfra: {
    free_tier_status: 'trial',
    pricing_source: SOURCE_PROVIDER_DOCS,
    modalities: ['text', 'vision'],
    supports_tools: true,
    supports_structured_output: true,
    availability_status: 'active',
    data_verified_at: VERIFIED_AT,
  },
  deepseek: {
    free_tier_status: 'paid',
    pricing_source: SOURCE_PROVIDER_DOCS,
    modalities: ['text'],
    supports_tools: true,
    supports_structured_output: true,
    availability_status: 'active',
    data_verified_at: VERIFIED_AT,
  },
  elevenlabs: {
    free_tier_status: 'free',
    pricing_source: SOURCE_PROVIDER_DOCS,
    modalities: ['tts', 'audio'],
    supports_tools: false,
    supports_structured_output: false,
    availability_status: 'active',
    data_verified_at: VERIFIED_AT,
  },
  fireworks: {
    free_tier_status: 'trial',
    pricing_source: SOURCE_PROVIDER_DOCS,
    modalities: ['text', 'vision'],
    supports_tools: true,
    supports_structured_output: true,
    availability_status: 'active',
    data_verified_at: VERIFIED_AT,
  },
  gemini: {
    free_tier_status: 'free',
    pricing_source: SOURCE_PROVIDER_DOCS,
    modalities: ['text', 'vision', 'decision'],
    supports_tools: true,
    supports_structured_output: true,
    availability_status: 'active',
    data_verified_at: VERIFIED_AT,
  },
  github: {
    free_tier_status: 'unknown',
    pricing_source: 'Upstream service retired July 30, 2026',
    modalities: ['text', 'vision'],
    supports_tools: true,
    supports_structured_output: true,
    availability_status: 'deprecated',
    data_verified_at: VERIFIED_AT,
    deprecated:
      'GitHub Models was retired upstream on July 30, 2026. Migrate to OpenRouter, Groq, or Hugging Face.',
  },
  groq: {
    free_tier_status: 'free',
    pricing_source: SOURCE_PROVIDER_DOCS,
    modalities: ['text', 'vision'],
    supports_tools: true,
    supports_structured_output: true,
    availability_status: 'active',
    data_verified_at: VERIFIED_AT,
  },
  huggingface: {
    free_tier_status: 'free',
    pricing_source: SOURCE_PROVIDER_DOCS,
    modalities: ['text', 'image', 'embedding', 'stt', 'tts'],
    supports_tools: true,
    supports_structured_output: true,
    availability_status: 'active',
    data_verified_at: VERIFIED_AT,
  },
  hyperbolic: {
    free_tier_status: 'trial',
    pricing_source: SOURCE_PROVIDER_DOCS,
    modalities: ['text', 'vision'],
    supports_tools: true,
    supports_structured_output: false,
    availability_status: 'active',
    data_verified_at: VERIFIED_AT,
  },
  'kimi-code': {
    free_tier_status: 'unknown',
    pricing_source: SOURCE_PROVIDER_DOCS,
    modalities: ['text'],
    supports_tools: true,
    supports_structured_output: true,
    availability_status: 'active',
    data_verified_at: VERIFIED_AT,
  },
  'kyutai-tts': {
    free_tier_status: 'local',
    pricing_source: SOURCE_LOCAL_WEIGHTS,
    modalities: ['tts'],
    supports_tools: false,
    supports_structured_output: false,
    availability_status: 'active',
    data_verified_at: VERIFIED_AT,
  },
  'kyutai-tts-1.6b': {
    free_tier_status: 'local',
    pricing_source: SOURCE_LOCAL_WEIGHTS,
    modalities: ['tts'],
    supports_tools: false,
    supports_structured_output: false,
    availability_status: 'active',
    data_verified_at: VERIFIED_AT,
  },
  'llama-cpp': {
    free_tier_status: 'local',
    pricing_source: SOURCE_LOCAL_WEIGHTS,
    modalities: ['text', 'vision', 'decision'],
    supports_tools: true,
    supports_structured_output: true,
    availability_status: 'active',
    data_verified_at: VERIFIED_AT,
  },
  lmstudio: {
    free_tier_status: 'local',
    pricing_source: SOURCE_LOCAL_WEIGHTS,
    modalities: ['text', 'vision'],
    supports_tools: true,
    supports_structured_output: true,
    availability_status: 'active',
    data_verified_at: VERIFIED_AT,
  },
  localai: {
    free_tier_status: 'local',
    pricing_source: SOURCE_LOCAL_WEIGHTS,
    modalities: ['text'],
    supports_tools: true,
    supports_structured_output: true,
    availability_status: 'active',
    data_verified_at: VERIFIED_AT,
  },
  'longcat-audiodit': {
    free_tier_status: 'local',
    pricing_source: SOURCE_LOCAL_WEIGHTS,
    modalities: ['tts'],
    supports_tools: false,
    supports_structured_output: false,
    availability_status: 'active',
    data_verified_at: VERIFIED_AT,
  },
  meta: {
    free_tier_status: 'unknown',
    pricing_source: SOURCE_PROVIDER_DOCS,
    modalities: ['text', 'vision'],
    supports_tools: true,
    supports_structured_output: true,
    availability_status: 'active',
    data_verified_at: VERIFIED_AT,
  },
  mistral: {
    free_tier_status: 'free',
    pricing_source: SOURCE_PROVIDER_DOCS,
    modalities: ['text', 'vision'],
    supports_tools: true,
    supports_structured_output: true,
    availability_status: 'active',
    data_verified_at: VERIFIED_AT,
  },
  'mlx-lm': {
    free_tier_status: 'local',
    pricing_source: SOURCE_LOCAL_WEIGHTS,
    modalities: ['text'],
    supports_tools: true,
    supports_structured_output: true,
    availability_status: 'active',
    data_verified_at: VERIFIED_AT,
  },
  modal: {
    free_tier_status: 'trial',
    pricing_source: SOURCE_PROVIDER_DOCS,
    modalities: ['text'],
    supports_tools: true,
    supports_structured_output: true,
    availability_status: 'active',
    data_verified_at: VERIFIED_AT,
  },
  novita: {
    free_tier_status: 'trial',
    pricing_source: SOURCE_PROVIDER_DOCS,
    modalities: ['text', 'vision'],
    supports_tools: true,
    supports_structured_output: true,
    availability_status: 'active',
    data_verified_at: VERIFIED_AT,
  },
  nvidia: {
    free_tier_status: 'free',
    pricing_source: SOURCE_PROVIDER_DOCS,
    modalities: ['text', 'vision'],
    supports_tools: true,
    supports_structured_output: true,
    availability_status: 'active',
    data_verified_at: VERIFIED_AT,
  },
  openai: {
    free_tier_status: 'paid',
    pricing_source: SOURCE_PROVIDER_DOCS,
    modalities: ['text', 'vision', 'image', 'stt', 'tts', 'decision'],
    supports_tools: true,
    supports_structured_output: true,
    availability_status: 'active',
    data_verified_at: VERIFIED_AT,
  },
  'openai-tts': {
    free_tier_status: 'paid',
    pricing_source: SOURCE_PROVIDER_DOCS,
    modalities: ['tts'],
    supports_tools: false,
    supports_structured_output: false,
    availability_status: 'active',
    data_verified_at: VERIFIED_AT,
  },
  openrouter: {
    free_tier_status: 'free',
    pricing_source: SOURCE_PROVIDER_DOCS,
    modalities: [
      'text',
      'vision',
      'image',
      'tts',
      'audio',
      'video',
      'decision',
    ],
    supports_tools: true,
    supports_structured_output: true,
    availability_status: 'active',
    data_verified_at: VERIFIED_AT,
  },
  'qwen-tts': {
    free_tier_status: 'local',
    pricing_source: SOURCE_LOCAL_WEIGHTS,
    modalities: ['tts'],
    supports_tools: false,
    supports_structured_output: false,
    availability_status: 'active',
    data_verified_at: VERIFIED_AT,
  },
  sambanova: {
    free_tier_status: 'free',
    pricing_source: SOURCE_PROVIDER_DOCS,
    modalities: ['text', 'vision'],
    supports_tools: true,
    supports_structured_output: true,
    availability_status: 'active',
    data_verified_at: VERIFIED_AT,
  },
  siliconflow: {
    free_tier_status: 'free',
    pricing_source: SOURCE_PROVIDER_DOCS,
    modalities: ['text', 'vision'],
    supports_tools: true,
    supports_structured_output: true,
    availability_status: 'active',
    data_verified_at: VERIFIED_AT,
  },
  together: {
    free_tier_status: 'paid',
    pricing_source: SOURCE_PROVIDER_DOCS,
    modalities: ['text', 'vision'],
    supports_tools: true,
    supports_structured_output: true,
    availability_status: 'active',
    data_verified_at: VERIFIED_AT,
  },
  vllm: {
    free_tier_status: 'local',
    pricing_source: SOURCE_LOCAL_WEIGHTS,
    modalities: ['text', 'vision'],
    supports_tools: true,
    supports_structured_output: true,
    availability_status: 'active',
    data_verified_at: VERIFIED_AT,
  },
  xai: {
    free_tier_status: 'paid',
    pricing_source: SOURCE_PROVIDER_DOCS,
    modalities: ['text', 'vision'],
    supports_tools: true,
    supports_structured_output: true,
    availability_status: 'active',
    data_verified_at: VERIFIED_AT,
  },
  zhipu: {
    free_tier_status: 'free',
    pricing_source: SOURCE_PROVIDER_DOCS,
    modalities: ['text', 'vision'],
    supports_tools: true,
    supports_structured_output: true,
    availability_status: 'active',
    data_verified_at: VERIFIED_AT,
  },
});

export function applyCatalogMetadata(plugin: Plugin): Plugin {
  if (
    !Object.prototype.hasOwnProperty.call(BUNDLED_CATALOG_METADATA, plugin.id)
  ) {
    return plugin;
  }

  const known = BUNDLED_CATALOG_METADATA[plugin.id];
  const freeTierStatus = plugin.free_tier_status ?? known.free_tier_status;
  const pricingSource = plugin.pricing_source ?? known.pricing_source;
  const modalities = plugin.modalities ?? known.modalities;
  const supportsTools = plugin.supports_tools ?? known.supports_tools;
  const supportsStructuredOutput =
    plugin.supports_structured_output ?? known.supports_structured_output;
  const availabilityStatus =
    plugin.availability_status ??
    known.availability_status ??
    (plugin.deprecated ? 'deprecated' : 'active');
  const dataVerifiedAt = plugin.data_verified_at ?? known.data_verified_at;
  const deprecated = plugin.deprecated ?? known.deprecated;

  return {
    ...plugin,
    free_tier_status: freeTierStatus,
    pricing_source: pricingSource,
    modalities,
    supports_tools: supportsTools,
    supports_structured_output: supportsStructuredOutput,
    availability_status: availabilityStatus,
    data_verified_at: dataVerifiedAt,
    ...(deprecated ? { deprecated } : {}),
  };
}
