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

import { Plugin, PluginType } from '../types/index.js';
import {
  ModelCapabilityIntelligenceService,
  type ModelCapabilityRecord,
} from './gateway/modelIntelligence.js';

export interface PluginCapabilityRegistryDependencies {
  getAllPlugins(userId?: string): Plugin[] | Promise<Plugin[]>;
  getApiKey(
    plugin: Plugin,
    userId?: string
  ): string | null | Promise<string | null>;
  intelligence?: ModelCapabilityIntelligenceService;
}

export class PluginCapabilityRegistryService {
  private readonly deps: PluginCapabilityRegistryDependencies;
  private readonly intelligence: ModelCapabilityIntelligenceService;

  constructor(deps: PluginCapabilityRegistryDependencies) {
    this.deps = deps;
    this.intelligence =
      deps.intelligence ?? new ModelCapabilityIntelligenceService();
  }

  getIntelligence(): ModelCapabilityIntelligenceService {
    return this.intelligence;
  }

  private async syncPluginModels(
    userId?: string,
    providerIdFilter?: string
  ): Promise<void> {
    const allPlugins = await this.deps.getAllPlugins(userId);
    const normalizedFilter = providerIdFilter?.trim().toLowerCase();

    for (const plugin of allPlugins) {
      if (normalizedFilter && plugin.id.toLowerCase() !== normalizedFilter) {
        continue;
      }

      const models = Array.isArray(plugin.model_map) ? plugin.model_map : [];
      const caps = (plugin.capabilities ?? {}) as Record<string, unknown>;

      for (const modelId of models) {
        if (typeof modelId !== 'string' || !modelId.trim()) continue;
        this.intelligence.upsertDeclaredModel({
          providerId: plugin.id,
          modelId: modelId.trim(),
          declaredCapabilities: {
            text: {
              supported: true,
              evidence: 'provider_declared',
              notes: 'plugin_manifest',
            },
            ...(caps.vision
              ? {
                  vision: {
                    supported: true,
                    evidence: 'provider_declared',
                    notes: 'plugin_manifest',
                  },
                }
              : {}),
            ...(caps.tools
              ? {
                  tools: {
                    supported: true,
                    evidence: 'provider_declared',
                    notes: 'plugin_manifest',
                  },
                }
              : {}),
            ...(plugin.model_reasoning?.[modelId]
              ? {
                  reasoning: {
                    supported: true,
                    evidence: 'provider_declared',
                    notes: 'plugin_manifest',
                  },
                }
              : {}),
          },
        });
      }
    }
  }

  async getModelCapabilityRecords(
    userId?: string,
    providerIdFilter?: string
  ): Promise<ModelCapabilityRecord[]> {
    await this.syncPluginModels(userId, providerIdFilter);
    return this.intelligence.listRecords(
      providerIdFilter?.trim()
        ? { providerId: providerIdFilter.trim() }
        : undefined
    );
  }

  async getModelCapabilityRecord(
    providerId: string,
    modelId: string,
    userId?: string
  ): Promise<ModelCapabilityRecord | null> {
    await this.syncPluginModels(userId, providerId);
    return this.intelligence.getRecord(providerId, modelId);
  }

  async getPluginsByCapability(
    capabilityType: PluginType,
    userId?: string
  ): Promise<Plugin[]> {
    const allPlugins = await this.deps.getAllPlugins(userId);
    const result: Plugin[] = [];

    for (const plugin of allPlugins) {
      if (plugin.type === capabilityType) {
        const capabilityConfig =
          capabilityType === 'tts'
            ? plugin.capabilities?.tts?.config
            : capabilityType === 'stt'
              ? plugin.capabilities?.stt?.config
              : capabilityType === 'image'
                ? plugin.capabilities?.image?.config
                : undefined;

        const noAuthRequired =
          (capabilityConfig as { no_auth_required?: boolean } | undefined)
            ?.no_auth_required === true;

        const apiKey = await this.deps.getApiKey(plugin, userId);
        if (apiKey || noAuthRequired) {
          result.push(plugin);
        }
        continue;
      }

      if (plugin.capabilities) {
        let hasCapability = false;
        let noAuthRequired = false;

        switch (capabilityType) {
          case 'tts':
            hasCapability = !!plugin.capabilities.tts;
            noAuthRequired =
              plugin.capabilities.tts?.config?.no_auth_required === true;
            break;
          case 'stt':
            hasCapability = !!plugin.capabilities.stt;
            noAuthRequired =
              plugin.capabilities.stt?.config?.no_auth_required === true;
            break;
          case 'embedding':
            hasCapability = !!plugin.capabilities.embedding;
            break;
          case 'image':
            hasCapability = !!plugin.capabilities.image;
            noAuthRequired =
              plugin.capabilities.image?.config?.no_auth_required === true;
            break;
          case 'audio':
            hasCapability = !!plugin.capabilities.audio;
            break;
          case 'video':
            hasCapability = !!plugin.capabilities.video;
            break;
          case 'completion':
          case 'chat':
            hasCapability = !!plugin.capabilities.completion;
            break;
        }

        if (hasCapability) {
          const apiKey = await this.deps.getApiKey(plugin, userId);
          if (apiKey || noAuthRequired) {
            result.push(plugin);
          }
        }
      }
    }

    return result;
  }
}
