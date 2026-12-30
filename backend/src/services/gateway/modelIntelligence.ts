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
  | 'verified'
  | 'provider_declared'
  | 'inferred'
  | 'unknown'
  | 'unsupported';

export type ModelVerificationStatus =
  | 'verified'
  | 'partially_verified'
  | 'declared'
  | 'inferred'
  | 'unverified';

export type TaskCategory =
  | 'general_chat'
  | 'coding'
  | 'reasoning'
  | 'vision_multimodal'
  | 'tool_calling'
  | 'long_context'
  | 'fast_low_cost'
  | 'structured_output';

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

export function computeTaskFocusScores(input: {
  modelId: string;
  contextWindow?: number;
  maxOutputTokens?: number;
  capabilities: Record<CapabilityName, CapabilityEvidenceRecord>;
}): Record<TaskCategory, TaskFocusScore> {
  const idLower = input.modelId.toLowerCase();
  const caps = input.capabilities;
  const ctx = input.contextWindow ?? 0;

  const isFastName =
    /\b(flash|mini|nano|lite|8b|7b|3b|fast|instant)\b/i.test(idLower);
  const isCoderName = /\b(code|coder|codestral|devstral)\b/i.test(idLower);
  const isReasoningName =
    /\b(r1|reason|thinking|o1|o3|pro|ultra)\b/i.test(idLower);

  const build = (
    category: TaskCategory,
    rawScore: number,
    confs: number[],
    reasons: string[]
  ): TaskFocusScore => {
    const avgConf =
      confs.length > 0 ? confs.reduce((a, b) => a + b, 0) / confs.length : 0;
    return {
      category,
      score: Math.round(clamp(rawScore, 0, 100)),
      confidence: Number(clamp(avgConf, 0, 1).toFixed(3)),
      reasons,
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

  const rsn = capContribution(caps.reasoning, 65);
  const rsnTxt = capContribution(caps.text, 20);
  const reasoningReasons: string[] = [];
  if (rsn.hit) reasoningReasons.push(`reasoning(${caps.reasoning.status})`);
  if (isReasoningName) reasoningReasons.push('model_name_reasoning_hint');

  const vis = capContribution(caps.vision, 75);
  const vid = capContribution(caps.video_in, 15);
  const aud = capContribution(caps.audio_in, 10);
  const visionReasons: string[] = [];
  if (vis.hit) visionReasons.push(`vision(${caps.vision.status})`);
  if (vid.hit) visionReasons.push(`video_in(${caps.video_in.status})`);
  if (aud.hit) visionReasons.push(`audio_in(${caps.audio_in.status})`);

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
      generalReasons
    ),
    coding: build(
      'coding',
      cod.score + codTools.score + codReason.score + (isCoderName ? 10 : 0),
      [cod.confidence, codTools.confidence, codReason.confidence].filter(
        c => c > 0
      ),
      codingReasons
    ),
    reasoning: build(
      'reasoning',
      rsn.score + rsnTxt.score + (isReasoningName ? 15 : 0),
      [rsn.confidence, rsnTxt.confidence].filter(c => c > 0),
      reasoningReasons
    ),
    vision_multimodal: build(
      'vision_multimodal',
      vis.score + vid.score + aud.score,
      [vis.confidence, vid.confidence, aud.confidence].filter(c => c > 0),
      visionReasons
    ),
    tool_calling: build(
      'tool_calling',
      tls.score + tlsStruct.score + (txt.hit ? 10 : 0),
      [tls.confidence, tlsStruct.confidence, txt.confidence].filter(
        c => c > 0
      ),
      toolReasons
    ),
    long_context: build(
      'long_context',
      ctxScore,
      ctx > 0 ? [Math.max(txt.confidence, 0.8)] : [0.2],
      longCtxReasons
    ),
    fast_low_cost: build(
      'fast_low_cost',
      fastBase,
      [txt.confidence, isFastName ? 0.6 : 0.3].filter(c => c > 0),
      fastReasons
    ),
    structured_output: build(
      'structured_output',
      st.score + stTools.score + (txt.hit ? 10 : 0),
      [st.confidence, stTools.confidence, txt.confidence].filter(c => c > 0),
      structReasons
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
    rec.taskScores = computeTaskFocusScores({
      modelId: rec.modelId,
      contextWindow: rec.contextWindow,
      maxOutputTokens: rec.maxOutputTokens,
      capabilities: rec.capabilities,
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
        }),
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

  getRecord(
    providerId: string,
    modelId: string
  ): ModelCapabilityRecord | null {
    return this.records.get(makeModelKey(providerId, modelId)) ?? null;
  }

  getByKey(key: string): ModelCapabilityRecord | null {
    return this.records.get(key) ?? null;
  }

  listRecords(filter?: {
    providerId?: string;
    taskCategory?: TaskCategory;
  }): ModelCapabilityRecord[] {
    let items = [...this.records.values()];
    if (filter?.providerId) {
      const pid = filter.providerId.trim();
      items = items.filter(r => r.providerId === pid);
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
