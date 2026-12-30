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
  CapabilityEvidenceRecord,
  CapabilityName,
  ChatModelSelection,
  DecisionRoutingMode,
  ModelCapabilityRecord,
  ModelVerificationStatus,
  OllamaModel,
  TaskCategory,
} from '@/types';
import { isHttpError } from '@/utils/api/httpClient';

export const DEFAULT_ROUTING_MODE: DecisionRoutingMode = 'manual';

export const ALL_TASK_CATEGORIES: readonly TaskCategory[] = [
  'general_chat',
  'coding',
  'reasoning',
  'vision_multimodal',
  'tool_calling',
  'long_context',
  'fast_low_cost',
  'structured_output',
] as const;

export const GATEWAY_CAPABILITY_ORDER: readonly CapabilityName[] = [
  'text',
  'streaming',
  'vision',
  'tools',
  'structured_output',
  'reasoning',
  'coding',
  'audio_in',
  'audio_out',
  'video_in',
] as const;

/**
 * Maps a UI model entry to the backend gateway capability key (`providerId:modelId`).
 * Personas and external CLI agents do not map to single static gateway records.
 */
export function gatewayModelKeyFromModel(model: OllamaModel): string | null {
  if (model.isPersona || model.isAgent || model.isLegacySelection) {
    return null;
  }
  if (model.isPlugin && model.pluginId) {
    return `${model.pluginId}:${model.name}`;
  }
  return `ollama:${model.name}`;
}

export function gatewayModelKeyFromSelection(
  selection: ChatModelSelection
): string | null {
  if (!selection.model || selection.model.startsWith('persona:')) {
    return null;
  }
  if (selection.providerType === 'agent' || !selection.providerType) {
    return null;
  }
  if (selection.providerType === 'plugin' && selection.providerId) {
    return `${selection.providerId}:${selection.model}`;
  }
  if (selection.providerType === 'ollama') {
    return `ollama:${selection.model}`;
  }
  return null;
}

export function findModelCapabilityRecord(
  records: readonly ModelCapabilityRecord[],
  model: OllamaModel
): ModelCapabilityRecord | undefined {
  const key = gatewayModelKeyFromModel(model);
  if (!key) return undefined;
  return records.find(record => record.key === key);
}

export interface CapabilitySummary {
  verifiedCount: number;
  declaredCount: number;
  inferredCount: number;
  unsupportedCapabilities: CapabilityName[];
  supportedCapabilities: CapabilityName[];
  supportedLabels: string[];
  unsupportedLabels: string[];
  maxConfidencePercent: number;
  verificationStatus: ModelVerificationStatus;
}

export function getCapabilityConfidencePercent(
  record: ModelCapabilityRecord
): number {
  const entries = Object.values(record.capabilities) as Array<
    CapabilityEvidenceRecord | undefined
  >;
  const confidences = entries
    .filter((entry): entry is CapabilityEvidenceRecord => Boolean(entry))
    .map(entry => entry.confidence)
    .filter(value => typeof value === 'number' && !Number.isNaN(value));
  if (confidences.length === 0) return 0;
  return Math.round(Math.max(...confidences) * 100);
}

export function summarizeModelCapabilities(
  record: ModelCapabilityRecord
): CapabilitySummary {
  const entries = Object.values(record.capabilities).filter(
    (entry): entry is CapabilityEvidenceRecord => Boolean(entry)
  );
  const verifiedCount = entries.filter(
    entry => entry.status === 'verified' && entry.supported === true
  ).length;
  const declaredCount = entries.filter(
    entry => entry.status === 'provider_declared' && entry.supported === true
  ).length;
  const inferredCount = entries.filter(
    entry => entry.status === 'inferred' && entry.supported === true
  ).length;
  const unsupportedCapabilities = entries
    .filter(
      entry => entry.status === 'unsupported' || entry.supported === false
    )
    .map(entry => entry.capability);
  const supportedCapabilities = entries
    .filter(entry => entry.supported === true)
    .map(entry => entry.capability);
  const supportedConfidences = entries
    .filter(entry => entry.supported === true)
    .map(entry => entry.confidence);
  const maxConfidencePercent =
    supportedConfidences.length > 0
      ? Math.round(Math.max(...supportedConfidences) * 100)
      : 0;

  return {
    verifiedCount,
    declaredCount,
    inferredCount,
    unsupportedCapabilities,
    supportedCapabilities,
    supportedLabels: supportedCapabilities.map(cap => cap.replace(/_/g, ' ')),
    unsupportedLabels: unsupportedCapabilities.map(cap =>
      cap.replace(/_/g, ' ')
    ),
    maxConfidencePercent,
    verificationStatus: record.verificationStatus,
  };
}

export function inferRequiredCapabilities(input: {
  hasImages?: boolean;
  hasTools?: boolean;
  tools?: boolean;
  webSearch?: boolean;
  hasStructuredOutput?: boolean;
  stream?: boolean;
}): CapabilityName[] {
  const required: CapabilityName[] = ['text'];
  if (input.stream) required.push('streaming');
  if (input.hasImages) required.push('vision');
  if (input.hasTools || input.tools || input.webSearch) required.push('tools');
  if (input.hasStructuredOutput) required.push('structured_output');
  return required;
}

export function resolveEffectiveRoutingMode(
  mode?: DecisionRoutingMode | null
): DecisionRoutingMode {
  if (mode === 'recommended' || mode === 'automatic') {
    return mode;
  }
  return DEFAULT_ROUTING_MODE;
}

export function extractApiError(error: unknown, fallback: string): string {
  if (isHttpError<Record<string, unknown>>(error)) {
    const data = error.response?.data;
    if (data && typeof data === 'object') {
      if (typeof data.message === 'string' && data.message.trim()) {
        return data.message;
      }
      if (typeof data.error === 'string' && data.error.trim()) {
        return data.error;
      }
    }
    if (error.message?.trim()) {
      return error.message;
    }
    return fallback;
  }
  if (error && typeof error === 'object') {
    const record = error as Record<string, unknown>;
    const nested = record.data;
    if (nested && typeof nested === 'object') {
      const nestedRecord = nested as Record<string, unknown>;
      if (
        typeof nestedRecord.message === 'string' &&
        nestedRecord.message.trim()
      ) {
        return nestedRecord.message;
      }
      if (typeof nestedRecord.error === 'string' && nestedRecord.error.trim()) {
        return nestedRecord.error;
      }
    }
    if (typeof record.message === 'string' && record.message.trim()) {
      return record.message;
    }
    if (typeof record.error === 'string' && record.error.trim()) {
      return record.error;
    }
  }
  if (error instanceof Error && error.message.trim()) {
    return error.message;
  }
  return fallback;
}
