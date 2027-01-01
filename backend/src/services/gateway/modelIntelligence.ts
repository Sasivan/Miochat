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
  ALL_CAPABILITIES,
  makeModelKey,
  ModelCapabilityRegistry,
  type ManualModelInput,
} from './capabilityRegistry.js';
import type { CapabilityFlag, CapabilityName } from './contract.js';

export type CapabilityEvidenceStatus =
  'verified' | 'provider_declared' | 'inferred' | 'unknown' | 'unsupported';

export type ModelVerificationStatus =
  'verified' | 'partially_verified' | 'declared' | 'inferred' | 'unverified';

export type TaskCategory =
  | 'general_chat'
  | 'coding'
  | 'debugging'
  | 'reasoning'
  | 'research'
  | 'mathematics'
  | 'creative_writing'
  | 'vision_multimodal'
  | 'audio'
  | 'tool_calling'
  | 'long_context'
  | 'fast_low_cost'
  | 'structured_output';

export const ALL_TASK_CATEGORIES: readonly TaskCategory[] = [
  'general_chat',
  'coding',
  'debugging',
  'reasoning',
  'research',
  'mathematics',
  'creative_writing',
  'vision_multimodal',
  'audio',
  'tool_calling',
  'long_context',
  'fast_low_cost',
  'structured_output',
] as const;

export type PricingTierClassification =
  'free_hosted' | 'free_trial' | 'paid' | 'local' | 'open_weight' | 'unknown';

export interface ModelPricingClassification {
  tier: PricingTierClassification;
  isOpenWeight: boolean | null;
  unlimitedFreeTierClaimed: false;
  source: string;
  verifiedAt: string | null;
}

export interface BenchmarkEvidencePlane {
  measured: boolean;
  suiteVersion: string | null;
  sampleCount: number;
  passRate: number | null;
  avgLatencyMs: number | null;
  evidenceKind: 'mock' | 'local' | 'live_authorized' | null;
  lastEvaluatedAt: number | null;
  categoryPassRates: Partial<Record<TaskCategory, number>>;
}

export interface ObservedRuntimeEvidencePlane {
  sampleCount: number;
  successCount: number;
  failureCount: number;
  timeoutCount: number;
  avgLatencyMs: number | null;
  lastObservedAt: number | null;
}

export interface UserFeedbackEvidencePlane {
  sampleCount: number;
  positiveCount: number;
  negativeCount: number;
  lastFeedbackAt: number | null;
}

export interface ModelEvidencePlanes {
  declared: {
    capabilityCount: number;
    sources: string[];
    updatedAt: number;
  };
  providerReported: {
    reported: boolean;
    contextWindow: number | null;
    maxOutputTokens: number | null;
    modalities: string[];
    source: string | null;
    updatedAt: number | null;
  };
  benchmarkMeasured: BenchmarkEvidencePlane;
  observedRuntime: ObservedRuntimeEvidencePlane;
  userFeedback: UserFeedbackEvidencePlane;
}

export const EVIDENCE_CONFIDENCE: Readonly<
  Record<CapabilityEvidenceStatus, number>
> = Object.freeze({
  verified: 1.0,
  unsupported: 1.0,
  provider_declared: 0.8,
  inferred: 0.5,
  unknown: 0.0,
});

export interface CapabilityEvidenceRecord {
  capability: CapabilityName;
  supported: boolean | null;
  status: CapabilityEvidenceStatus;
  confidence: number;
  provenance: string;
  updatedAt: number;
  verifiedAt?: number | null;
  note?: string;
}

export interface TaskFocusScore {
  category: TaskCategory;
  score: number;
  confidence: number;
  reasons: string[];
  evidenceSource:
    | 'declared'
    | 'provider_reported'
    | 'benchmark_measured'
    | 'observed_runtime'
    | 'user_feedback'
    | 'inferred'
    | 'unmeasured';
  benchmarkVersion: string | null;
  sampleCount: number;
  lastEvaluatedAt: number | null;
  missingMeasurements: string[];
}

export interface ModelCapabilityRecord {
  key: string;
  providerId: string;
  modelId: string;
  displayName?: string;
  contextWindow?: number;
  maxOutputTokens?: number;
  availability: 'available' | 'unavailable';
  verificationStatus: ModelVerificationStatus;
  capabilities: Record<CapabilityName, CapabilityEvidenceRecord>;
  taskScores: Record<TaskCategory, TaskFocusScore>;
  evidencePlanes: ModelEvidencePlanes;
  pricing: ModelPricingClassification;
  lastUpdatedAt: number;
  lastVerifiedAt: number | null;
  metadata?: Record<string, unknown>;
}

export interface DiscoveredModelSeed {
  providerId: string;
  modelId: string;
  displayName?: string;
  contextWindow?: number;
  maxOutputTokens?: number;
  availability?: 'available' | 'unavailable';
  declaredCapabilities?: Partial<Record<CapabilityName, CapabilityFlag>>;
  inferredHints?: readonly CapabilityName[];
  providerReported?: {
    contextWindow?: number;
    maxOutputTokens?: number;
    modalities?: string[];
    source?: string;
  };
  pricing?: Partial<
    Omit<ModelPricingClassification, 'unlimitedFreeTierClaimed'>
  >;
  metadata?: Record<string, unknown>;
}

export function isVerifiedCapability(
  rec: CapabilityEvidenceRecord | undefined
): boolean {
  return Boolean(rec && rec.status === 'verified' && rec.supported === true);
}

export function isConfirmedSupported(
  rec: CapabilityEvidenceRecord | undefined
): boolean {
  return Boolean(
    rec &&
    rec.supported === true &&
    (rec.status === 'verified' || rec.status === 'provider_declared')
  );
}

function emptyEvidenceMap(
  nowMs: number
): Record<CapabilityName, CapabilityEvidenceRecord> {
  const result = {} as Record<CapabilityName, CapabilityEvidenceRecord>;
  for (const cap of ALL_CAPABILITIES) {
    result[cap] = {
      capability: cap,
      supported: null,
      status: 'unknown',
      confidence: EVIDENCE_CONFIDENCE.unknown,
      provenance: 'unverified_default',
      updatedAt: nowMs,
      verifiedAt: null,
    };
  }
  return result;
}

function computeVerificationStatus(
  caps: Record<CapabilityName, CapabilityEvidenceRecord>
): ModelVerificationStatus {
  const values = ALL_CAPABILITIES.map(cap => caps[cap]);
  const hasVerified = values.some(v => v.status === 'verified');
  const hasDeclared = values.some(v => v.status === 'provider_declared');
  const hasInferred = values.some(v => v.status === 'inferred');
  const allConfirmedOrUnsupported = values.every(
    v => v.status === 'verified' || v.status === 'unsupported'
  );
  if (hasVerified && allConfirmedOrUnsupported) return 'verified';
  if (hasVerified) return 'partially_verified';
  if (hasDeclared) return 'declared';
  if (hasInferred) return 'inferred';
  return 'unverified';
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

function capContribution(
  rec: CapabilityEvidenceRecord | undefined,
  weight: number
): { score: number; confidence: number; hit: boolean } {
  if (!rec || rec.supported !== true) {
    return { score: 0, confidence: 0, hit: false };
  }
  const tierFactor =
    rec.status === 'verified'
      ? 1.0
      : rec.status === 'provider_declared'
        ? 0.85
        : rec.status === 'inferred'
          ? 0.55
          : 0;
  return {
    score: weight * tierFactor,
    confidence: rec.confidence,
    hit: tierFactor > 0,
  };
}

function emptyEvidencePlanes(nowMs: number): ModelEvidencePlanes {
  return {
    declared: {
      capabilityCount: 0,
      sources: [],
      updatedAt: nowMs,
    },
    providerReported: {
      reported: false,
      contextWindow: null,
      maxOutputTokens: null,
      modalities: [],
      source: null,
      updatedAt: null,
    },
    benchmarkMeasured: {
      measured: false,
      suiteVersion: null,
      sampleCount: 0,
      passRate: null,
      avgLatencyMs: null,
      evidenceKind: null,
      lastEvaluatedAt: null,
      categoryPassRates: {},
    },
    observedRuntime: {
      sampleCount: 0,
      successCount: 0,
      failureCount: 0,
      timeoutCount: 0,
      avgLatencyMs: null,
      lastObservedAt: null,
    },
    userFeedback: {
      sampleCount: 0,
      positiveCount: 0,
      negativeCount: 0,
      lastFeedbackAt: null,
    },
  };
}

function defaultPricingClassification(): ModelPricingClassification {
  return {
    tier: 'unknown',
    isOpenWeight: null,
    unlimitedFreeTierClaimed: false,
    source: 'unverified_default',
    verifiedAt: null,
  };
}

export function computeTaskFocusScores(input: {
  modelId: string;
  contextWindow?: number;
  maxOutputTokens?: number;
  capabilities: Record<CapabilityName, CapabilityEvidenceRecord>;
  evidencePlanes?: ModelEvidencePlanes;
}): Record<TaskCategory, TaskFocusScore> {
  const idLower = input.modelId.toLowerCase();
  const caps = input.capabilities;
  const ctx = input.contextWindow ?? 0;
  const planes = input.evidencePlanes;

  const isFastName = /\b(flash|mini|nano|lite|8b|7b|3b|fast|instant)\b/i.test(
    idLower
  );
  const isCoderName = /\b(code|coder|codestral|devstral)\b/i.test(idLower);
  const isReasoningName = /\b(r1|reason|thinking|o1|o3|pro|ultra)\b/i.test(
    idLower
  );
  const isMathName = /\b(math|qwen.*math|r1|reasoning|o1|o3)\b/i.test(idLower);
  const isAudioName = /\b(audio|whisper|tts|stt|speech|voice|omni)\b/i.test(
    idLower
  );

  const deriveEvidenceMeta = (
    category: TaskCategory,
    contributingCaps: CapabilityEvidenceRecord[],
    hasHintOnly: boolean
  ): Pick<
    TaskFocusScore,
    | 'evidenceSource'
    | 'benchmarkVersion'
    | 'sampleCount'
    | 'lastEvaluatedAt'
    | 'missingMeasurements'
  > => {
    const missingMeasurements: string[] = [];
    const bench = planes?.benchmarkMeasured;
    const benchRate = bench?.categoryPassRates[category];
    if (!bench?.measured || benchRate === undefined) {
      missingMeasurements.push('benchmark_measured');
    }
    if (!planes?.observedRuntime.sampleCount) {
      missingMeasurements.push('observed_runtime');
    }
    if (!planes?.userFeedback.sampleCount) {
      missingMeasurements.push('user_feedback');
    }
    if (ctx <= 0) {
      missingMeasurements.push('context_window');
    }

    if (bench?.measured && benchRate !== undefined) {
      return {
        evidenceSource: 'benchmark_measured',
        benchmarkVersion: bench.suiteVersion,
        sampleCount: bench.sampleCount,
        lastEvaluatedAt: bench.lastEvaluatedAt,
        missingMeasurements,
      };
    }

    const activeStatuses = contributingCaps
      .filter(c => c.supported === true)
      .map(c => c.status);
    if (activeStatuses.includes('verified')) {
      return {
        evidenceSource: 'declared',
        benchmarkVersion: null,
        sampleCount: planes?.observedRuntime.sampleCount ?? 0,
        lastEvaluatedAt: planes?.observedRuntime.lastObservedAt ?? null,
        missingMeasurements,
      };
    }
    if (
      planes?.providerReported.reported &&
      activeStatuses.includes('provider_declared')
    ) {
      return {
        evidenceSource: 'provider_reported',
        benchmarkVersion: null,
        sampleCount: 0,
        lastEvaluatedAt: planes.providerReported.updatedAt,
        missingMeasurements,
      };
    }
    if (activeStatuses.includes('provider_declared')) {
      return {
        evidenceSource: 'declared',
        benchmarkVersion: null,
        sampleCount: 0,
        lastEvaluatedAt: null,
        missingMeasurements,
      };
    }
    if (hasHintOnly || activeStatuses.includes('inferred')) {
      return {
        evidenceSource: 'inferred',
        benchmarkVersion: null,
        sampleCount: 0,
        lastEvaluatedAt: null,
        missingMeasurements,
      };
    }
    return {
      evidenceSource: 'unmeasured',
      benchmarkVersion: null,
      sampleCount: 0,
      lastEvaluatedAt: null,
      missingMeasurements,
    };
  };

  const build = (
    category: TaskCategory,
    rawScore: number,
    confs: number[],
    reasons: string[],
    contributingCaps: CapabilityEvidenceRecord[],
    hasHintOnly = false
  ): TaskFocusScore => {
    const avgConf =
      confs.length > 0 ? confs.reduce((a, b) => a + b, 0) / confs.length : 0;
    const meta = deriveEvidenceMeta(category, contributingCaps, hasHintOnly);
    return {
      category,
      score: Math.round(clamp(rawScore, 0, 100)),
      confidence: Number(clamp(avgConf, 0, 1).toFixed(3)),
      reasons,
      ...meta,
    };
  };

  const txt = capContribution(caps.text, 70);
  const str = capContribution(caps.streaming, 20);
  const generalReasons: string[] = [];
  if (txt.hit) generalReasons.push(`text(${caps.text.status})`);
  if (str.hit) generalReasons.push(`streaming(${caps.streaming.status})`);
  if (ctx >= 32000) generalReasons.push('context>=32k');

  const cod = capContribution(caps.coding, 55);
  const codTools = capContribution(caps.tools, 20);
  const codReason = capContribution(caps.reasoning, 15);
  const codingReasons: string[] = [];
  if (cod.hit) codingReasons.push(`coding(${caps.coding.status})`);
  if (codTools.hit) codingReasons.push(`tools(${caps.tools.status})`);
  if (isCoderName) codingReasons.push('model_name_coding_hint');

  const debugReasons: string[] = [...codingReasons];
  if (codReason.hit) debugReasons.push(`reasoning(${caps.reasoning.status})`);

  const rsn = capContribution(caps.reasoning, 65);
  const rsnTxt = capContribution(caps.text, 20);
  const reasoningReasons: string[] = [];
  if (rsn.hit) reasoningReasons.push(`reasoning(${caps.reasoning.status})`);
  if (isReasoningName) reasoningReasons.push('model_name_reasoning_hint');

  const researchReasons: string[] = [];
  if (rsn.hit) researchReasons.push(`reasoning(${caps.reasoning.status})`);
  if (ctx >= 64000) researchReasons.push(`contextWindow=${ctx}`);
  if (codTools.hit) researchReasons.push(`tools(${caps.tools.status})`);

  const mathReasons: string[] = [];
  if (rsn.hit) mathReasons.push(`reasoning(${caps.reasoning.status})`);
  if (isMathName) mathReasons.push('model_name_math_hint');

  const creativeReasons: string[] = [];
  if (txt.hit) creativeReasons.push(`text(${caps.text.status})`);
  if (ctx >= 32000) creativeReasons.push('context>=32k');

  const vis = capContribution(caps.vision, 75);
  const vid = capContribution(caps.video_in, 15);
  const aud = capContribution(caps.audio_in, 10);
  const visionReasons: string[] = [];
  if (vis.hit) visionReasons.push(`vision(${caps.vision.status})`);
  if (vid.hit) visionReasons.push(`video_in(${caps.video_in.status})`);
  if (aud.hit) visionReasons.push(`audio_in(${caps.audio_in.status})`);

  const audOut = capContribution(caps.audio_out, 45);
  const audIn = capContribution(caps.audio_in, 55);
  const audioReasons: string[] = [];
  if (audIn.hit) audioReasons.push(`audio_in(${caps.audio_in.status})`);
  if (audOut.hit) audioReasons.push(`audio_out(${caps.audio_out.status})`);
  if (isAudioName) audioReasons.push('model_name_audio_hint');

  const tls = capContribution(caps.tools, 70);
  const tlsStruct = capContribution(caps.structured_output, 20);
  const toolReasons: string[] = [];
  if (tls.hit) toolReasons.push(`tools(${caps.tools.status})`);
  if (tlsStruct.hit)
    toolReasons.push(`structured_output(${caps.structured_output.status})`);

  const ctxScore =
    ctx >= 1000000
      ? 95
      : ctx >= 200000
        ? 85
        : ctx >= 128000
          ? 75
          : ctx >= 32000
            ? 55
            : txt.hit
              ? 25
              : 0;
  const longCtxReasons = [
    ctx > 0 ? `contextWindow=${ctx}` : 'contextWindow_unknown',
  ];

  const fastBase =
    (txt.hit ? 40 : 0) + (str.hit ? 15 : 0) + (isFastName ? 35 : 0);
  const fastReasons: string[] = [];
  if (isFastName) fastReasons.push('fast_tier_model_hint');
  if (str.hit) fastReasons.push(`streaming(${caps.streaming.status})`);

  const st = capContribution(caps.structured_output, 70);
  const stTools = capContribution(caps.tools, 15);
  const structReasons: string[] = [];
  if (st.hit)
    structReasons.push(`structured_output(${caps.structured_output.status})`);
  if (stTools.hit) structReasons.push(`tools(${caps.tools.status})`);

  return {
    general_chat: build(
      'general_chat',
      txt.score + str.score + (ctx >= 32000 ? 10 : 0),
      [txt.confidence, str.confidence].filter(c => c > 0),
      generalReasons,
      [caps.text, caps.streaming]
    ),
    coding: build(
      'coding',
      cod.score + codTools.score + codReason.score + (isCoderName ? 10 : 0),
      [cod.confidence, codTools.confidence, codReason.confidence].filter(
        c => c > 0
      ),
      codingReasons,
      [caps.coding, caps.tools, caps.reasoning],
      !cod.hit && isCoderName
    ),
    debugging: build(
      'debugging',
      cod.score * 0.75 +
        codReason.score * 2 +
        codTools.score * 0.5 +
        (isCoderName ? 10 : 0),
      [cod.confidence, codReason.confidence, codTools.confidence].filter(
        c => c > 0
      ),
      debugReasons,
      [caps.coding, caps.reasoning, caps.tools],
      !cod.hit && !codReason.hit && isCoderName
    ),
    reasoning: build(
      'reasoning',
      rsn.score + rsnTxt.score + (isReasoningName ? 15 : 0),
      [rsn.confidence, rsnTxt.confidence].filter(c => c > 0),
      reasoningReasons,
      [caps.reasoning, caps.text],
      !rsn.hit && isReasoningName
    ),
    research: build(
      'research',
      rsn.score * 0.65 +
        codTools.score * 0.9 +
        (ctx >= 128000 ? 30 : ctx >= 64000 ? 20 : ctx >= 32000 ? 10 : 0) +
        (txt.hit ? 10 : 0),
      [rsn.confidence, codTools.confidence, txt.confidence].filter(c => c > 0),
      researchReasons,
      [caps.reasoning, caps.tools, caps.text]
    ),
    mathematics: build(
      'mathematics',
      rsn.score + rsnTxt.score * 0.6 + (isMathName ? 15 : 0),
      [rsn.confidence, rsnTxt.confidence].filter(c => c > 0),
      mathReasons,
      [caps.reasoning, caps.text],
      !rsn.hit && isMathName
    ),
    creative_writing: build(
      'creative_writing',
      txt.score * 0.8 + (ctx >= 32000 ? 10 : 0),
      [txt.confidence].filter(c => c > 0),
      creativeReasons,
      [caps.text]
    ),
    vision_multimodal: build(
      'vision_multimodal',
      vis.score + vid.score + aud.score,
      [vis.confidence, vid.confidence, aud.confidence].filter(c => c > 0),
      visionReasons,
      [caps.vision, caps.video_in, caps.audio_in]
    ),
    audio: build(
      'audio',
      audIn.score + audOut.score + (isAudioName && !audIn.hit ? 20 : 0),
      [audIn.confidence, audOut.confidence].filter(c => c > 0),
      audioReasons,
      [caps.audio_in, caps.audio_out],
      !audIn.hit && !audOut.hit && isAudioName
    ),
    tool_calling: build(
      'tool_calling',
      tls.score + tlsStruct.score + (txt.hit ? 10 : 0),
      [tls.confidence, tlsStruct.confidence, txt.confidence].filter(c => c > 0),
      toolReasons,
      [caps.tools, caps.structured_output, caps.text]
    ),
    long_context: build(
      'long_context',
      ctxScore,
      ctx > 0 ? [Math.max(txt.confidence, 0.8)] : [0.2],
      longCtxReasons,
      [caps.text]
    ),
    fast_low_cost: build(
      'fast_low_cost',
      fastBase,
      [txt.confidence, isFastName ? 0.6 : 0.3].filter(c => c > 0),
      fastReasons,
      [caps.text, caps.streaming],
      isFastName
    ),
    structured_output: build(
      'structured_output',
      st.score + stTools.score + (txt.hit ? 10 : 0),
      [st.confidence, stTools.confidence, txt.confidence].filter(c => c > 0),
      structReasons,
      [caps.structured_output, caps.tools, caps.text]
    ),
  };
}

export class ModelCapabilityIntelligenceService {
  private readonly records = new Map<string, ModelCapabilityRecord>();

  private recomputeDerivedFields(
    rec: ModelCapabilityRecord
  ): ModelCapabilityRecord {
    rec.verificationStatus = computeVerificationStatus(rec.capabilities);
    const verifiedTimestamps = ALL_CAPABILITIES.map(
      cap => rec.capabilities[cap].verifiedAt
    ).filter((ts): ts is number => typeof ts === 'number' && ts > 0);
    rec.lastVerifiedAt =
      verifiedTimestamps.length > 0
        ? verifiedTimestamps[verifiedTimestamps.length - 1]
        : null;

    const declaredCaps = ALL_CAPABILITIES.map(
      cap => rec.capabilities[cap]
    ).filter(c => c.status === 'provider_declared' || c.status === 'verified');
    rec.evidencePlanes.declared = {
      capabilityCount: declaredCaps.length,
      sources: [...new Set(declaredCaps.map(c => c.provenance))],
      updatedAt: rec.lastUpdatedAt,
    };

    rec.taskScores = computeTaskFocusScores({
      modelId: rec.modelId,
      contextWindow: rec.contextWindow,
      maxOutputTokens: rec.maxOutputTokens,
      capabilities: rec.capabilities,
      evidencePlanes: rec.evidencePlanes,
    });
    return rec;
  }

  upsertDeclaredModel(
    seed: DiscoveredModelSeed,
    nowMs = Date.now()
  ): ModelCapabilityRecord {
    const key = makeModelKey(seed.providerId, seed.modelId);
    const existing = this.records.get(key);
    const capabilities = existing
      ? { ...existing.capabilities }
      : emptyEvidenceMap(nowMs);
    const evidencePlanes: ModelEvidencePlanes = existing
      ? {
          declared: { ...existing.evidencePlanes.declared },
          providerReported: { ...existing.evidencePlanes.providerReported },
          benchmarkMeasured: {
            ...existing.evidencePlanes.benchmarkMeasured,
            categoryPassRates: {
              ...existing.evidencePlanes.benchmarkMeasured.categoryPassRates,
            },
          },
          observedRuntime: { ...existing.evidencePlanes.observedRuntime },
          userFeedback: { ...existing.evidencePlanes.userFeedback },
        }
      : emptyEvidencePlanes(nowMs);

    if (seed.providerReported) {
      evidencePlanes.providerReported = {
        reported: true,
        contextWindow:
          seed.providerReported.contextWindow ??
          evidencePlanes.providerReported.contextWindow ??
          null,
        maxOutputTokens:
          seed.providerReported.maxOutputTokens ??
          evidencePlanes.providerReported.maxOutputTokens ??
          null,
        modalities:
          seed.providerReported.modalities &&
          seed.providerReported.modalities.length > 0
            ? [...new Set(seed.providerReported.modalities)]
            : evidencePlanes.providerReported.modalities,
        source:
          seed.providerReported.source ??
          evidencePlanes.providerReported.source ??
          seed.providerId,
        updatedAt: nowMs,
      };
    }

    if (seed.declaredCapabilities) {
      for (const [rawCap, flag] of Object.entries(seed.declaredCapabilities)) {
        const cap = rawCap as CapabilityName;
        if (!ALL_CAPABILITIES.includes(cap) || !flag) continue;
        const current = capabilities[cap];
        if (current.status === 'verified' || current.status === 'unsupported') {
          continue;
        }
        const status: CapabilityEvidenceStatus =
          flag.evidence === 'verified'
            ? 'verified'
            : flag.evidence === 'unsupported'
              ? 'unsupported'
              : flag.evidence === 'provider_declared'
                ? 'provider_declared'
                : 'unknown';
        capabilities[cap] = {
          capability: cap,
          supported: flag.supported,
          status,
          confidence: EVIDENCE_CONFIDENCE[status],
          provenance: flag.notes ?? 'provider_declaration',
          updatedAt: nowMs,
          verifiedAt: status === 'verified' ? nowMs : null,
          ...(flag.notes ? { note: flag.notes } : {}),
        };
      }
    }

    const basePricing = existing?.pricing ?? defaultPricingClassification();
    const pricing: ModelPricingClassification = seed.pricing
      ? {
          tier: seed.pricing.tier ?? basePricing.tier,
          isOpenWeight:
            seed.pricing.isOpenWeight !== undefined
              ? seed.pricing.isOpenWeight
              : basePricing.isOpenWeight,
          unlimitedFreeTierClaimed: false,
          source: seed.pricing.source ?? basePricing.source,
          verifiedAt:
            seed.pricing.verifiedAt !== undefined
              ? seed.pricing.verifiedAt
              : basePricing.verifiedAt,
        }
      : { ...basePricing, unlimitedFreeTierClaimed: false };

    const record: ModelCapabilityRecord = {
      key,
      providerId: seed.providerId.trim(),
      modelId: seed.modelId,
      displayName: seed.displayName ?? existing?.displayName,
      contextWindow: seed.contextWindow ?? existing?.contextWindow,
      maxOutputTokens: seed.maxOutputTokens ?? existing?.maxOutputTokens,
      availability: seed.availability ?? existing?.availability ?? 'available',
      verificationStatus: existing?.verificationStatus ?? 'unverified',
      capabilities,
      taskScores:
        existing?.taskScores ??
        computeTaskFocusScores({
          modelId: seed.modelId,
          contextWindow: seed.contextWindow,
          maxOutputTokens: seed.maxOutputTokens,
          capabilities,
          evidencePlanes,
        }),
      evidencePlanes,
      pricing,
      lastUpdatedAt: nowMs,
      lastVerifiedAt: existing?.lastVerifiedAt ?? null,
      metadata: { ...(existing?.metadata ?? {}), ...(seed.metadata ?? {}) },
    };

    if (seed.inferredHints?.length) {
      for (const cap of seed.inferredHints) {
        this.applyInferredHintToRecord(
          record,
          cap,
          'model_name_inference',
          nowMs
        );
      }
    }

    this.recomputeDerivedFields(record);
    this.records.set(key, record);
    return record;
  }

  private applyInferredHintToRecord(
    record: ModelCapabilityRecord,
    capability: CapabilityName,
    provenance: string,
    nowMs: number
  ): void {
    const cur = record.capabilities[capability];
    if (
      cur &&
      (cur.status === 'verified' ||
        cur.status === 'unsupported' ||
        cur.status === 'provider_declared')
    ) {
      return;
    }
    record.capabilities[capability] = {
      capability,
      supported: true,
      status: 'inferred',
      confidence: EVIDENCE_CONFIDENCE.inferred,
      provenance,
      updatedAt: nowMs,
      verifiedAt: null,
    };
  }

  addInferredHint(
    providerId: string,
    modelId: string,
    capability: CapabilityName,
    provenance = 'heuristic_hint',
    nowMs = Date.now()
  ): ModelCapabilityRecord {
    const key = makeModelKey(providerId, modelId);
    const record =
      this.records.get(key) ??
      this.upsertDeclaredModel({ providerId, modelId }, nowMs);
    this.applyInferredHintToRecord(record, capability, provenance, nowMs);
    record.lastUpdatedAt = nowMs;
    return this.recomputeDerivedFields(record);
  }

  recordVerifiedCapability(
    providerId: string,
    modelId: string,
    capability: CapabilityName,
    supported: boolean,
    provenance = 'runtime_probe',
    nowMs = Date.now()
  ): ModelCapabilityRecord {
    const key = makeModelKey(providerId, modelId);
    const record =
      this.records.get(key) ??
      this.upsertDeclaredModel({ providerId, modelId }, nowMs);
    const status: CapabilityEvidenceStatus = supported
      ? 'verified'
      : 'unsupported';
    record.capabilities[capability] = {
      capability,
      supported,
      status,
      confidence: EVIDENCE_CONFIDENCE[status],
      provenance,
      updatedAt: nowMs,
      verifiedAt: nowMs,
    };
    record.lastUpdatedAt = nowMs;
    return this.recomputeDerivedFields(record);
  }

  recordProviderReportedMetadata(
    providerId: string,
    modelId: string,
    metadata: {
      contextWindow?: number;
      maxOutputTokens?: number;
      modalities?: string[];
      source?: string;
    },
    nowMs = Date.now()
  ): ModelCapabilityRecord {
    const key = makeModelKey(providerId, modelId);
    const record =
      this.records.get(key) ??
      this.upsertDeclaredModel({ providerId, modelId }, nowMs);
    record.evidencePlanes.providerReported = {
      reported: true,
      contextWindow:
        metadata.contextWindow ??
        record.evidencePlanes.providerReported.contextWindow,
      maxOutputTokens:
        metadata.maxOutputTokens ??
        record.evidencePlanes.providerReported.maxOutputTokens,
      modalities:
        metadata.modalities && metadata.modalities.length > 0
          ? [...new Set(metadata.modalities)]
          : record.evidencePlanes.providerReported.modalities,
      source: metadata.source ?? providerId,
      updatedAt: nowMs,
    };
    if (metadata.contextWindow !== undefined) {
      record.contextWindow = metadata.contextWindow;
    }
    if (metadata.maxOutputTokens !== undefined) {
      record.maxOutputTokens = metadata.maxOutputTokens;
    }
    record.lastUpdatedAt = nowMs;
    return this.recomputeDerivedFields(record);
  }

  recordBenchmarkResult(
    providerId: string,
    modelId: string,
    result: {
      suiteVersion: string;
      sampleCount: number;
      passRate: number;
      avgLatencyMs?: number | null;
      evidenceKind: 'mock' | 'local' | 'live_authorized';
      categoryPassRates?: Partial<Record<TaskCategory, number>>;
    },
    nowMs = Date.now()
  ): ModelCapabilityRecord {
    const key = makeModelKey(providerId, modelId);
    const record =
      this.records.get(key) ??
      this.upsertDeclaredModel({ providerId, modelId }, nowMs);
    // Keep mock/synthetic runs cleanly isolated from real benchmark metrics.
    if (result.evidenceKind === 'mock') {
      return record;
    }
    record.evidencePlanes.benchmarkMeasured = {
      measured: result.sampleCount > 0,
      suiteVersion: result.suiteVersion,
      sampleCount: Math.max(0, result.sampleCount),
      passRate: clamp(result.passRate, 0, 1),
      avgLatencyMs:
        result.avgLatencyMs !== undefined ? result.avgLatencyMs : null,
      evidenceKind: result.evidenceKind,
      lastEvaluatedAt: nowMs,
      categoryPassRates: {
        ...record.evidencePlanes.benchmarkMeasured.categoryPassRates,
        ...(result.categoryPassRates ?? {}),
      },
    };
    record.lastUpdatedAt = nowMs;
    return this.recomputeDerivedFields(record);
  }

  recordObservedRuntime(
    providerId: string,
    modelId: string,
    outcome: {
      status: 'succeeded' | 'failed' | 'timed_out' | 'cancelled';
      latencyMs: number;
    },
    nowMs = Date.now()
  ): ModelCapabilityRecord {
    const key = makeModelKey(providerId, modelId);
    const record =
      this.records.get(key) ??
      this.upsertDeclaredModel({ providerId, modelId }, nowMs);
    if (outcome.status === 'cancelled') {
      return record;
    }
    const plane = record.evidencePlanes.observedRuntime;
    const prevSamples = plane.sampleCount;
    plane.sampleCount += 1;
    if (outcome.status === 'succeeded') {
      plane.successCount += 1;
    } else if (outcome.status === 'timed_out') {
      plane.timeoutCount += 1;
    } else {
      plane.failureCount += 1;
    }
    const clampedLatency = Math.max(0, outcome.latencyMs);
    plane.avgLatencyMs =
      plane.avgLatencyMs === null
        ? clampedLatency
        : Math.round(
            (plane.avgLatencyMs * prevSamples + clampedLatency) /
              plane.sampleCount
          );
    plane.lastObservedAt = nowMs;
    record.lastUpdatedAt = nowMs;
    return this.recomputeDerivedFields(record);
  }

  recordUserFeedback(
    providerId: string,
    modelId: string,
    rating: 'positive' | 'negative',
    nowMs = Date.now()
  ): ModelCapabilityRecord {
    const key = makeModelKey(providerId, modelId);
    const record =
      this.records.get(key) ??
      this.upsertDeclaredModel({ providerId, modelId }, nowMs);
    const plane = record.evidencePlanes.userFeedback;
    plane.sampleCount += 1;
    if (rating === 'positive') {
      plane.positiveCount += 1;
    } else {
      plane.negativeCount += 1;
    }
    plane.lastFeedbackAt = nowMs;
    record.lastUpdatedAt = nowMs;
    return this.recomputeDerivedFields(record);
  }

  getRecord(providerId: string, modelId: string): ModelCapabilityRecord | null {
    return this.records.get(makeModelKey(providerId, modelId)) ?? null;
  }

  getByKey(key: string): ModelCapabilityRecord | null {
    return this.records.get(key) ?? null;
  }

  removeModel(providerId: string, modelId: string): boolean {
    return this.records.delete(makeModelKey(providerId, modelId));
  }

  /**
   * Prune stale model records for a provider whose IDs are no longer present in
   * the active inventory. Returns removed keys without affecting other providers.
   */
  pruneProviderModels(
    providerId: string,
    activeModelIds: ReadonlySet<string>
  ): string[] {
    const pid = providerId.trim();
    const removed: string[] = [];
    for (const [key, rec] of this.records.entries()) {
      if (rec.providerId === pid && !activeModelIds.has(rec.modelId)) {
        this.records.delete(key);
        removed.push(key);
      }
    }
    return removed;
  }

  listRecords(filter?: {
    providerId?: string;
    taskCategory?: TaskCategory;
    pricingTier?: PricingTierClassification;
  }): ModelCapabilityRecord[] {
    let items = [...this.records.values()];
    if (filter?.providerId) {
      const pid = filter.providerId.trim();
      items = items.filter(r => r.providerId === pid);
    }
    if (filter?.pricingTier) {
      items = items.filter(r => r.pricing.tier === filter.pricingTier);
    }
    if (filter?.taskCategory) {
      const cat = filter.taskCategory;
      items.sort(
        (a, b) =>
          (b.taskScores[cat]?.score ?? 0) - (a.taskScores[cat]?.score ?? 0) ||
          a.key.localeCompare(b.key)
      );
    } else {
      items.sort((a, b) => a.key.localeCompare(b.key));
    }
    return items;
  }

  toRegistry(): ModelCapabilityRegistry {
    const registry = new ModelCapabilityRegistry();
    for (const rec of this.records.values()) {
      const caps = {} as Partial<Record<CapabilityName, CapabilityFlag>>;
      for (const cap of ALL_CAPABILITIES) {
        const ev = rec.capabilities[cap];
        const regEvidence =
          ev.status === 'verified'
            ? 'verified'
            : ev.status === 'unsupported'
              ? 'unsupported'
              : ev.status === 'provider_declared'
                ? 'provider_declared'
                : 'unknown';
        caps[cap] = {
          supported: regEvidence === 'unknown' ? null : ev.supported,
          evidence: regEvidence,
          notes: ev.provenance,
        };
      }
      const manualInput: ManualModelInput = {
        providerId: rec.providerId,
        modelId: rec.modelId,
        displayName: rec.displayName,
        contextWindow: rec.contextWindow,
        maxOutputTokens: rec.maxOutputTokens,
        availability: rec.availability,
        capabilities: caps,
        providerMetadata: rec.metadata,
      };
      registry.registerManualModel(manualInput);
    }
    return registry;
  }
}
