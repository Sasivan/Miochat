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

import {
  sanitizeErrorMessage,
  type CapabilityEvidence,
  type CapabilityFlag,
  type CapabilityName,
  type DiscoveredModel,
} from './contract.js';

export const ALL_CAPABILITIES: readonly CapabilityName[] = [
  'text',
  'vision',
  'audio_in',
  'audio_out',
  'video_in',
  'tools',
  'structured_output',
  'streaming',
  'reasoning',
  'coding',
] as const;

export const EVIDENCE_RANK: Readonly<Record<CapabilityEvidence, number>> = {
  unknown: 0,
  provider_declared: 1,
  unsupported: 2,
  verified: 3,
};

export interface ModelRegistryEntry {
  key: string;
  providerId: string;
  modelId: string;
  displayName?: string;
  contextWindow?: number;
  maxOutputTokens?: number;
  availability: 'available' | 'unavailable';
  source: 'manual' | 'provider_api';
  capabilities: Record<CapabilityName, CapabilityFlag>;
  lastDiscoveredAt?: number;
  lastDiscoveryError?: string;
  providerMetadata?: Record<string, unknown>;
}

export interface ManualModelInput {
  providerId: string;
  modelId: string;
  displayName?: string;
  contextWindow?: number;
  maxOutputTokens?: number;
  capabilities?: Partial<Record<CapabilityName, CapabilityFlag>>;
  availability?: 'available' | 'unavailable';
  providerMetadata?: Record<string, unknown>;
}

export interface RegistrySnapshot {
  version: number;
  entries: ModelRegistryEntry[];
}

export function makeModelKey(providerId: string, modelId: string): string {
  return `${providerId.trim()}:${modelId}`;
}

function emptyCapabilities(): Record<CapabilityName, CapabilityFlag> {
  const result = {} as Record<CapabilityName, CapabilityFlag>;
  for (const cap of ALL_CAPABILITIES) {
    result[cap] = { supported: null, evidence: 'unknown' };
  }
  return result;
}

function cloneCapabilities(
  caps: Record<CapabilityName, CapabilityFlag>
): Record<CapabilityName, CapabilityFlag> {
  const result = {} as Record<CapabilityName, CapabilityFlag>;
  for (const cap of ALL_CAPABILITIES) {
    result[cap] = { ...caps[cap] };
  }
  return result;
}

function mergeCapabilityFlag(
  current: CapabilityFlag,
  incoming?: CapabilityFlag
): CapabilityFlag {
  if (!incoming) return current;
  const currentRank = EVIDENCE_RANK[current.evidence];
  const incomingRank = EVIDENCE_RANK[incoming.evidence];
  if (incomingRank > currentRank) {
    return { ...incoming };
  }
  if (incomingRank === currentRank && current.evidence === 'unknown') {
    return { ...incoming };
  }
  return current;
}

export function supportsAll(
  entry: ModelRegistryEntry,
  requiredCapabilities: readonly CapabilityName[]
): boolean {
  for (const cap of requiredCapabilities) {
    const flag = entry.capabilities[cap];
    if (
      !flag ||
      flag.supported !== true ||
      (flag.evidence !== 'verified' && flag.evidence !== 'provider_declared')
    ) {
      return false;
    }
  }
  return true;
}

export class ModelCapabilityRegistry {
  private readonly entries = new Map<string, ModelRegistryEntry>();

  registerManualModel(input: ManualModelInput): ModelRegistryEntry {
    const providerId = input.providerId.trim();
    const key = makeModelKey(providerId, input.modelId);
    const existing = this.entries.get(key);
    const mergedCaps = existing
      ? cloneCapabilities(existing.capabilities)
      : emptyCapabilities();

    if (input.capabilities) {
      for (const cap of ALL_CAPABILITIES) {
        mergedCaps[cap] = mergeCapabilityFlag(
          mergedCaps[cap],
          input.capabilities[cap]
        );
      }
    }

    const updated: ModelRegistryEntry = {
      key,
      providerId,
      modelId: input.modelId,
      displayName: input.displayName ?? existing?.displayName ?? input.modelId,
      contextWindow: input.contextWindow ?? existing?.contextWindow,
      maxOutputTokens: input.maxOutputTokens ?? existing?.maxOutputTokens,
      availability: input.availability ?? existing?.availability ?? 'available',
      source: existing?.source ?? 'manual',
      capabilities: mergedCaps,
      lastDiscoveredAt: existing?.lastDiscoveredAt,
      lastDiscoveryError: existing?.lastDiscoveryError,
      providerMetadata: input.providerMetadata ?? existing?.providerMetadata,
    };
    this.entries.set(key, updated);
    return updated;
  }

  applyDiscoverySuccess(
    providerId: string,
    discovered: readonly DiscoveredModel[],
    timestamp = Date.now()
  ): ModelRegistryEntry[] {
    const cleanProvider = providerId.trim();
    const deduped = new Map<string, DiscoveredModel>();
    for (const model of discovered) {
      const key = makeModelKey(cleanProvider, model.id);
      if (!deduped.has(key)) {
        deduped.set(key, model);
      }
    }

    const updatedEntries: ModelRegistryEntry[] = [];
    for (const [key, model] of deduped.entries()) {
      const existing = this.entries.get(key);
      const mergedCaps = existing
        ? cloneCapabilities(existing.capabilities)
        : emptyCapabilities();
      if (model.capabilities) {
        for (const cap of ALL_CAPABILITIES) {
          mergedCaps[cap] = mergeCapabilityFlag(
            mergedCaps[cap],
            model.capabilities[cap]
          );
        }
      }
      const next: ModelRegistryEntry = {
        key,
        providerId: cleanProvider,
        modelId: model.id,
        displayName: model.displayName ?? existing?.displayName ?? model.id,
        contextWindow: model.contextWindow ?? existing?.contextWindow,
        maxOutputTokens: model.maxOutputTokens ?? existing?.maxOutputTokens,
        availability: 'available',
        source: 'provider_api',
        capabilities: mergedCaps,
        lastDiscoveredAt: timestamp,
        lastDiscoveryError: undefined,
        providerMetadata: existing?.providerMetadata,
      };
      this.entries.set(key, next);
      updatedEntries.push(next);
    }

    return updatedEntries;
  }

  applyDiscoveryFailure(providerId: string, error: unknown): void {
    const cleanProvider = providerId.trim();
    const rawMsg =
      error instanceof Error
        ? error.message
        : String(error ?? 'Discovery error');
    const safeMsg = sanitizeErrorMessage(rawMsg);
    for (const [key, entry] of this.entries.entries()) {
      if (entry.providerId === cleanProvider) {
        this.entries.set(key, {
          ...entry,
          lastDiscoveryError: safeMsg,
        });
      }
    }
  }

  setCapabilityVerified(
    key: string,
    capability: CapabilityName,
    supported: boolean,
    notes?: string
  ): ModelRegistryEntry | undefined {
    const existing = this.entries.get(key);
    if (!existing) return undefined;
    existing.capabilities[capability] = {
      supported,
      evidence: supported ? 'verified' : 'unsupported',
      ...(notes ? { notes } : {}),
    };
    return existing;
  }

  markUnsupported(
    key: string,
    capability: CapabilityName,
    notes?: string
  ): ModelRegistryEntry | undefined {
    const existing = this.entries.get(key);
    if (!existing) return undefined;
    if (
      EVIDENCE_RANK[existing.capabilities[capability].evidence] <=
      EVIDENCE_RANK.unsupported
    ) {
      existing.capabilities[capability] = {
        supported: false,
        evidence: 'unsupported',
        ...(notes ? { notes } : {}),
      };
    }
    return existing;
  }

  get(key: string): ModelRegistryEntry | undefined {
    return this.entries.get(key);
  }

  list(providerId?: string): ModelRegistryEntry[] {
    const all = [...this.entries.values()];
    if (!providerId) return all;
    const clean = providerId.trim();
    return all.filter(entry => entry.providerId === clean);
  }

  exportSnapshot(): RegistrySnapshot {
    return {
      version: 1,
      entries: [...this.entries.values()].map(entry => ({
        ...entry,
        capabilities: cloneCapabilities(entry.capabilities),
      })),
    };
  }

  importSnapshot(snapshot: RegistrySnapshot): void {
    this.entries.clear();
    for (const entry of snapshot.entries) {
      this.entries.set(entry.key, {
        ...entry,
        capabilities: cloneCapabilities(entry.capabilities),
      });
    }
  }
}
