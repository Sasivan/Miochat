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

import type { CapabilityEvidence, CapabilityName } from './contract.js';

/**
 * Single canonical tri-state capability contract shared by chatRouteAdapter,
 * deploymentRegistry, decisionRouting, and supervisor routing.
 *
 * Rules:
 * - Missing metadata resolves to `UNKNOWN` (never silently inferred as
 *   `UNSUPPORTED` or `SUPPORTED`).
 * - Model-level overrides take precedence over provider-level declarations.
 * - Verified runtime probes take precedence over declared metadata unless
 *   explicitly marked unsupported at model level.
 * - Hard required capabilities (e.g. `vision`, `audio_in`, `video_in`) are
 *   kept distinct from soft ranking preferences (e.g. `coding`, `reasoning`).
 */

export type CapabilityTriState = 'SUPPORTED' | 'UNSUPPORTED' | 'UNKNOWN';

export type ExtendedCapabilityName = CapabilityName | 'image_out' | 'embedding';

export interface CapabilityEvaluationResult {
  capability: ExtendedCapabilityName;
  state: CapabilityTriState;
  evidence: CapabilityEvidence;
  source:
    | 'model_verified'
    | 'model_override'
    | 'provider_declared'
    | 'modalities_declared'
    | 'legacy_default'
    | 'missing';
  notes?: string;
}

export interface CapabilityEvaluationInput {
  providerId: string;
  modelId: string;
  /** Provider-level modality strings (e.g., `['text', 'vision', 'audio']`). */
  providerModalities?: readonly string[];
  /** Model-level modality strings when explicitly reported. */
  modelInputModalities?: readonly string[];
  modelOutputModalities?: readonly string[];
  /** Provider-level capability booleans (e.g., `plugin.supports_tools`). */
  providerCapabilities?: Partial<
    Record<ExtendedCapabilityName, boolean | null | undefined>
  >;
  /** Model-level capability overrides (e.g., `plugin.model_capabilities[modelId]`). */
  modelCapabilities?: Partial<
    Record<ExtendedCapabilityName, boolean | null | undefined>
  >;
  /** Structured capability evidence flags (e.g., from ModelCapabilityIntelligence). */
  evidenceFlags?: Partial<
    Record<
      ExtendedCapabilityName,
      { supported: boolean | null; evidence: CapabilityEvidence; notes?: string }
    >
  >;
  /** Legacy model_reasoning map flag. */
  modelReasoningFlag?: boolean;
}

export const STRICT_MODALITY_CAPABILITIES: ReadonlySet<ExtendedCapabilityName> =
  new Set(['vision', 'audio_in', 'audio_out', 'video_in', 'image_out']);

export const SOFT_PREFERENCE_CAPABILITIES: ReadonlySet<ExtendedCapabilityName> =
  new Set(['coding', 'reasoning', 'tools', 'structured_output', 'streaming']);

export const ALL_EVALUATED_CAPABILITIES: readonly ExtendedCapabilityName[] = [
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
  'image_out',
  'embedding',
] as const;

const NON_VISION_SPECIALIST_RE =
  /\b(embed|embedding|rerank|whisper|tts|stt|transcribe|imagen|dall-e|flux|stable-diffusion|bge-|e5-)\b/i;

function lowerSet(values?: readonly string[]): Set<string> {
  const out = new Set<string>();
  if (!values) return out;
  for (const v of values) {
    if (typeof v === 'string') {
      const cleaned = v.trim().toLowerCase();
      if (cleaned) out.add(cleaned);
    }
  }
  return out;
}

function modalityMatch(
  cap: ExtendedCapabilityName,
  modalities: Set<string>,
  direction: 'input' | 'output'
): boolean {
  if (modalities.size === 0) return false;
  switch (cap) {
    case 'text':
      return modalities.has('text');
    case 'vision':
      return (
        direction === 'input' &&
        (modalities.has('vision') || modalities.has('image'))
      );
    case 'audio_in':
      return direction === 'input' && modalities.has('audio');
    case 'audio_out':
      return (
        direction === 'output' &&
        (modalities.has('audio') ||
          modalities.has('audio_out') ||
          modalities.has('tts'))
      );
    case 'video_in':
      return direction === 'input' && modalities.has('video');
    case 'image_out':
      return (
        modalities.has('image_out') ||
        (direction === 'output' && modalities.has('image'))
      );
    default:
      return false;
  }
}

export function evaluateCapability(
  input: CapabilityEvaluationInput,
  capability: ExtendedCapabilityName
): CapabilityEvaluationResult {
  const ev = input.evidenceFlags?.[capability];
  const modelOverride = input.modelCapabilities?.[capability];
  const providerBool = input.providerCapabilities?.[capability];
  const providerMods = lowerSet(input.providerModalities);
  const modelInMods = lowerSet(input.modelInputModalities);
  const modelOutMods = lowerSet(input.modelOutputModalities);
  const isSpecialistNonVision = NON_VISION_SPECIALIST_RE.test(input.modelId);

  // 1. Runtime-verified evidence always wins for that exact capability.
  if (ev && ev.evidence === 'verified' && typeof ev.supported === 'boolean') {
    return {
      capability,
      state: ev.supported ? 'SUPPORTED' : 'UNSUPPORTED',
      evidence: 'verified',
      source: 'model_verified',
      notes: ev.notes,
    };
  }

  // 2. Explicit model-level override beats provider-level declarations.
  if (typeof modelOverride === 'boolean') {
    return {
      capability,
      state: modelOverride ? 'SUPPORTED' : 'UNSUPPORTED',
      evidence: modelOverride ? 'provider_declared' : 'unsupported',
      source: 'model_override',
      notes: 'model_capabilities_override',
    };
  }

  // 3. Explicit reasoning flag on model (`plugin.model_reasoning[modelId]`).
  if (capability === 'reasoning' && input.modelReasoningFlag === true) {
    return {
      capability,
      state: 'SUPPORTED',
      evidence: 'provider_declared',
      source: 'model_override',
      notes: 'model_reasoning_flag',
    };
  }

  // 4. Structured evidence flag (provider_declared / unsupported).
  if (ev && typeof ev.supported === 'boolean') {
    if (ev.evidence === 'provider_declared' || ev.evidence === 'unsupported') {
      return {
        capability,
        state: ev.supported ? 'SUPPORTED' : 'UNSUPPORTED',
        evidence: ev.supported ? 'provider_declared' : 'unsupported',
        source: 'provider_declared',
        notes: ev.notes,
      };
    }
  }

  // 5. Explicit model-level modality arrays.
  if (
    modelInMods.size > 0 &&
    modalityMatch(capability, modelInMods, 'input')
  ) {
    return {
      capability,
      state: 'SUPPORTED',
      evidence: 'provider_declared',
      source: 'modalities_declared',
      notes: 'model_input_modalities',
    };
  }
  if (
    modelOutMods.size > 0 &&
    modalityMatch(capability, modelOutMods, 'output')
  ) {
    return {
      capability,
      state: 'SUPPORTED',
      evidence: 'provider_declared',
      source: 'modalities_declared',
      notes: 'model_output_modalities',
    };
  }

  // 6. Explicit provider-level capability boolean.
  if (typeof providerBool === 'boolean') {
    if (capability === 'vision' && isSpecialistNonVision && providerBool) {
      return {
        capability,
        state: 'UNKNOWN',
        evidence: 'unknown',
        source: 'missing',
        notes: 'specialist_non_vision_model_not_inferred',
      };
    }
    return {
      capability,
      state: providerBool ? 'SUPPORTED' : 'UNSUPPORTED',
      evidence: providerBool ? 'provider_declared' : 'unsupported',
      source: 'provider_declared',
      notes: 'provider_capability_flag',
    };
  }

  // 7. Provider-level modalities array.
  if (providerMods.size > 0) {
    if (
      modalityMatch(capability, providerMods, 'input') ||
      modalityMatch(capability, providerMods, 'output')
    ) {
      if (capability === 'vision' && isSpecialistNonVision) {
        return {
          capability,
          state: 'UNKNOWN',
          evidence: 'unknown',
          source: 'missing',
          notes: 'specialist_non_vision_model_not_inferred',
        };
      }
      return {
        capability,
        state: 'SUPPORTED',
        evidence: 'provider_declared',
        source: 'modalities_declared',
        notes: 'provider_manifest_modalities',
      };
    }
  }

  // 8. Missing metadata stays strictly UNKNOWN (never inferred UNSUPPORTED/SUPPORTED).
  return {
    capability,
    state: 'UNKNOWN',
    evidence: 'unknown',
    source: 'missing',
  };
}

export function evaluateAllCapabilities(
  input: CapabilityEvaluationInput
): Record<ExtendedCapabilityName, CapabilityEvaluationResult> {
  const result = {} as Record<
    ExtendedCapabilityName,
    CapabilityEvaluationResult
  >;
  for (const cap of ALL_EVALUATED_CAPABILITIES) {
    result[cap] = evaluateCapability(input, cap);
  }
  return result;
}

export function evaluateCapabilityRequirements(
  input: CapabilityEvaluationInput,
  options: {
    hardRequired?: readonly ExtendedCapabilityName[];
    softPreferred?: readonly ExtendedCapabilityName[];
    allowUnknownForHard?: boolean;
  }
): {
  eligible: boolean;
  hardUnsupported: ExtendedCapabilityName[];
  hardUnknown: ExtendedCapabilityName[];
  softSupported: ExtendedCapabilityName[];
  softUnknown: ExtendedCapabilityName[];
  softUnsupported: ExtendedCapabilityName[];
  evaluations: Record<ExtendedCapabilityName, CapabilityEvaluationResult>;
} {
  const evaluations = evaluateAllCapabilities(input);
  const hardUnsupported: ExtendedCapabilityName[] = [];
  const hardUnknown: ExtendedCapabilityName[] = [];
  const softSupported: ExtendedCapabilityName[] = [];
  const softUnknown: ExtendedCapabilityName[] = [];
  const softUnsupported: ExtendedCapabilityName[] = [];

  for (const cap of options.hardRequired ?? []) {
    const state = evaluations[cap].state;
    if (state === 'UNSUPPORTED') {
      hardUnsupported.push(cap);
    } else if (state === 'UNKNOWN') {
      hardUnknown.push(cap);
    }
  }

  for (const cap of options.softPreferred ?? []) {
    const state = evaluations[cap].state;
    if (state === 'SUPPORTED') {
      softSupported.push(cap);
    } else if (state === 'UNKNOWN') {
      softUnknown.push(cap);
    } else {
      softUnsupported.push(cap);
    }
  }

  const eligible =
    hardUnsupported.length === 0 &&
    (options.allowUnknownForHard === true || hardUnknown.length === 0);

  return {
    eligible,
    hardUnsupported,
    hardUnknown,
    softSupported,
    softUnknown,
    softUnsupported,
    evaluations,
  };
}
