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

import type { CapabilityName } from './contract.js';
import { evaluateCapability } from './capabilityContract.js';
import {
  type CapabilityEvidenceRecord,
  type ModelCapabilityRecord,
  type ModelEvidencePlanes,
  type ModelPricingClassification,
  type ModelVerificationStatus,
  type PricingTierClassification,
  ModelCapabilityIntelligenceService,
} from './modelIntelligence.js';

export type DeploymentAvailabilityStatus =
  'available' | 'unavailable' | 'degraded' | 'quarantined' | 'unknown';

export interface DeploymentCapabilityProfile {
  contextWindow: number | null;
  maxOutputTokens: number | null;
  inputModalities: string[];
  outputModalities: string[];
  reasoning: CapabilityEvidenceRecord | null;
  tools: CapabilityEvidenceRecord | null;
  structuredOutput: CapabilityEvidenceRecord | null;
  streaming: CapabilityEvidenceRecord | null;
  vision: CapabilityEvidenceRecord | null;
  audioIn: CapabilityEvidenceRecord | null;
  audioOut: CapabilityEvidenceRecord | null;
  videoIn: CapabilityEvidenceRecord | null;
  coding: CapabilityEvidenceRecord | null;
  imageOutput: boolean | null;
  embeddings: boolean | null;
  rateLimit: {
    requestsPerMinute: number | null;
    tokensPerMinute: number | null;
    quotaStatus: 'known' | 'unknown';
  };
  pricing: ModelPricingClassification;
  observedLatencyMs: number | null;
  successCount: number;
  failureCount: number;
  timeoutCount: number;
  verificationStatus: ModelVerificationStatus;
  confidence: number;
  lastVerifiedAt: string | null;
  evidencePlanes: ModelEvidencePlanes;
}

export interface ModelDeploymentRecord {
  deploymentKey: string;
  familyId: string;
  familyDisplayName: string;
  vendor: string;
  version: string | null;
  providerId: string;
  providerName: string;
  providerModelId: string;
  endpoint: string | null;
  credentialRefLabel: string;
  region: string | null;
  apiCompatibility: string;
  availability: DeploymentAvailabilityStatus;
  availabilityReason: string | null;
  selectedByRouter: boolean;
  deprecated: boolean;
  capabilities: DeploymentCapabilityProfile;
}

export interface CanonicalModelFamily {
  familyId: string;
  displayName: string;
  vendor: string;
  version: string | null;
  deploymentCount: number;
  availableDeploymentCount: number;
  unavailableDeploymentCount: number;
  hasCapabilityVariance: boolean;
  deployments: ModelDeploymentRecord[];
}

export interface DeploymentRegistrationMeta {
  providerId: string;
  providerName?: string;
  modelId: string;
  endpoint?: string | null;
  /** Opaque non-secret reference label such as "env:OPENAI_API_KEY" or "account:default". */
  credentialRefLabel?: string;
  region?: string | null;
  apiCompatibility?: string;
  availability?: DeploymentAvailabilityStatus;
  availabilityReason?: string | null;
  deprecated?: boolean;
  imageOutput?: boolean | null;
  embeddings?: boolean | null;
  requestsPerMinute?: number | null;
  tokensPerMinute?: number | null;
  deploymentIdSuffix?: string;
}

export interface DeploymentCatalogQuery {
  search?: string;
  providerId?: string;
  capability?: CapabilityName | 'image_out' | 'embedding';
  pricingTier?: PricingTierClassification;
  availability?: DeploymentAvailabilityStatus;
  includeUnavailable?: boolean;
  minContextWindow?: number;
  selectedDeploymentKey?: string | null;
}

export interface UnifiedCatalogSnapshot {
  generatedAt: string;
  totalDeployments: number;
  availableDeployments: number;
  unavailableDeployments: number;
  familyCount: number;
  families: CanonicalModelFamily[];
  deployments: ModelDeploymentRecord[];
  selectedDeploymentKey: string | null;
}

const KNOWN_VENDORS: ReadonlyArray<[RegExp, string]> = [
  [/^gemini|google\//i, 'Google'],
  [/^gpt-|^o[134]-|^o[134]$|openai\//i, 'OpenAI'],
  [/^claude|anthropic\//i, 'Anthropic'],
  [/^deepseek/i, 'DeepSeek'],
  [/^llama|meta-llama\//i, 'Meta'],
  [/^qwen|qwq/i, 'Alibaba'],
  [/^mistral|^mixtral|^codestral|^devstral/i, 'Mistral'],
  [/^command|^aya|cohere\//i, 'Cohere'],
  [/^grok|xai\//i, 'xAI'],
  [/^gemma/i, 'Google'],
  [/^nemotron|nvidia\//i, 'NVIDIA'],
  [/^glm|zhipu/i, 'Zhipu'],
  [/^phi-/i, 'Microsoft'],
];

/**
 * Derive a stable canonical model family identity from a provider-specific model ID.
 * Keeps distinct versions separate while grouping duplicate endpoints/keys of the same model.
 */
export function deriveCanonicalFamily(providerModelId: string): {
  familyId: string;
  displayName: string;
  vendor: string;
  version: string | null;
} {
  const raw = providerModelId.trim();
  const withoutTag = raw.replace(/:latest$/i, '');
  const parts = withoutTag.split('/');
  const leaf = parts[parts.length - 1] || withoutTag;
  const cleaned = leaf
    .replace(/@(default|v\d+)$/i, '')
    .replace(/-(free|preview|instruct-turbo)$/i, match =>
      match.toLowerCase() === '-free' ? '' : match
    );
  const normalized = cleaned
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');

  const versionMatch = cleaned.match(/(\d+(?:\.\d+)+|\d{4}-\d{2}-\d{2})/);
  let vendor = 'Other';
  for (const [pattern, name] of KNOWN_VENDORS) {
    if (pattern.test(raw) || pattern.test(leaf)) {
      vendor = name;
      break;
    }
  }
  const familyId = normalized || raw.toLowerCase();
  return {
    familyId,
    displayName: cleaned || raw,
    vendor,
    version: versionMatch ? versionMatch[1] : null,
  };
}

export function sanitizeCredentialRefLabel(raw?: string | null): string {
  if (!raw || !raw.trim()) return 'account:default';
  const trimmed = raw.trim();
  // Never allow literal API keys to slip into a credential reference label.
  if (
    /^(sk-|AIza|nvapi-|ghp_|xox[baprs]-)/i.test(trimmed) ||
    trimmed.length > 64
  ) {
    return 'account:configured';
  }
  return trimmed.replace(/[^a-zA-Z0-9:_./-]/g, '');
}

export function makeDeploymentKey(
  providerId: string,
  modelId: string,
  deploymentIdSuffix?: string
): string {
  const base = `${providerId.trim()}:${modelId.trim()}`;
  const suffix = deploymentIdSuffix?.trim();
  return suffix ? `${base}@${suffix}` : base;
}

function buildCapabilityProfile(
  rec: ModelCapabilityRecord,
  meta?: DeploymentRegistrationMeta
): DeploymentCapabilityProfile {
  const reportedModalities = rec.evidencePlanes.providerReported.modalities;
  const inputModalities = new Set<string>(['text']);
  const outputModalities = new Set<string>(['text']);

  for (const mod of reportedModalities) {
    const lower = mod.toLowerCase();
    if (lower === 'vision' || lower === 'image') inputModalities.add('image');
    if (lower === 'audio') inputModalities.add('audio');
    if (lower === 'video') inputModalities.add('video');
    if (lower === 'image_out' || lower === 'image_generation') {
      outputModalities.add('image');
    }
    if (lower === 'audio_out' || lower === 'tts') outputModalities.add('audio');
  }
  if (rec.capabilities.vision?.supported === true) {
    inputModalities.add('image');
  } else if (rec.capabilities.vision?.supported === false) {
    inputModalities.delete('image');
  }
  if (rec.capabilities.audio_in?.supported === true) {
    inputModalities.add('audio');
  } else if (rec.capabilities.audio_in?.supported === false) {
    inputModalities.delete('audio');
  }
  if (rec.capabilities.video_in?.supported === true) {
    inputModalities.add('video');
  } else if (rec.capabilities.video_in?.supported === false) {
    inputModalities.delete('video');
  }
  if (rec.capabilities.audio_out?.supported === true) {
    outputModalities.add('audio');
  } else if (rec.capabilities.audio_out?.supported === false) {
    outputModalities.delete('audio');
  }
  if (meta?.imageOutput === true) {
    outputModalities.add('image');
  }

  const runtime = rec.evidencePlanes.observedRuntime;
  const knownCapRecords = Object.values(rec.capabilities);
  const avgConfidence =
    knownCapRecords.length > 0
      ? Number(
          (
            knownCapRecords.reduce((acc, c) => acc + c.confidence, 0) /
            knownCapRecords.length
          ).toFixed(3)
        )
      : 0;

  return {
    // Preserve null/unknown when missing — never fabricate context windows or pricing.
    contextWindow:
      typeof rec.contextWindow === 'number' && rec.contextWindow > 0
        ? rec.contextWindow
        : (rec.evidencePlanes.providerReported.contextWindow ?? null),
    maxOutputTokens:
      typeof rec.maxOutputTokens === 'number' && rec.maxOutputTokens > 0
        ? rec.maxOutputTokens
        : (rec.evidencePlanes.providerReported.maxOutputTokens ?? null),
    inputModalities: [...inputModalities],
    outputModalities: [...outputModalities],
    reasoning: rec.capabilities.reasoning ?? null,
    tools: rec.capabilities.tools ?? null,
    structuredOutput: rec.capabilities.structured_output ?? null,
    streaming: rec.capabilities.streaming ?? null,
    vision: rec.capabilities.vision ?? null,
    audioIn: rec.capabilities.audio_in ?? null,
    audioOut: rec.capabilities.audio_out ?? null,
    videoIn: rec.capabilities.video_in ?? null,
    coding: rec.capabilities.coding ?? null,
    imageOutput: meta?.imageOutput ?? null,
    embeddings: meta?.embeddings ?? null,
    rateLimit: {
      requestsPerMinute: meta?.requestsPerMinute ?? null,
      tokensPerMinute: meta?.tokensPerMinute ?? null,
      quotaStatus:
        meta?.requestsPerMinute != null || meta?.tokensPerMinute != null
          ? 'known'
          : 'unknown',
    },
    pricing: rec.pricing,
    observedLatencyMs: runtime.avgLatencyMs,
    successCount: runtime.successCount,
    failureCount: runtime.failureCount,
    timeoutCount: runtime.timeoutCount,
    verificationStatus: rec.verificationStatus,
    confidence: avgConfidence,
    lastVerifiedAt:
      rec.lastVerifiedAt !== null
        ? new Date(rec.lastVerifiedAt).toISOString()
        : null,
    evidencePlanes: rec.evidencePlanes,
  };
}

function deploymentHasCapabilityVariance(
  deployments: readonly ModelDeploymentRecord[]
): boolean {
  if (deployments.length <= 1) return false;
  const sig = (d: ModelDeploymentRecord) =>
    JSON.stringify({
      ctx: d.capabilities.contextWindow,
      maxOut: d.capabilities.maxOutputTokens,
      inMods: [...d.capabilities.inputModalities].sort(),
      vision: d.capabilities.vision?.supported ?? null,
      tools: d.capabilities.tools?.supported ?? null,
      pricing: d.capabilities.pricing.tier,
      avail: d.availability,
    });
  const first = sig(deployments[0]);
  return deployments.some(d => sig(d) !== first);
}

export class UnifiedDeploymentRegistry {
  private readonly metaByKey = new Map<string, DeploymentRegistrationMeta>();
  private readonly quarantinedKeys = new Map<string, string>();
  private readonly extraDeployments = new Map<string, ModelDeploymentRecord>();

  registerDeploymentMeta(meta: DeploymentRegistrationMeta): string {
    const key = makeDeploymentKey(
      meta.providerId,
      meta.modelId,
      meta.deploymentIdSuffix
    );
    this.metaByKey.set(key, {
      ...meta,
      credentialRefLabel: sanitizeCredentialRefLabel(meta.credentialRefLabel),
    });
    return key;
  }

  /**
   * Register an additional explicit deployment of an existing canonical model family
   * (e.g., a second API key, region, or self-hosted endpoint) without overwriting the primary entry.
   */
  registerExplicitDeployment(
    intelligence: ModelCapabilityIntelligenceService,
    meta: DeploymentRegistrationMeta & {
      deploymentIdSuffix: string;
      contextWindow?: number | null;
      maxOutputTokens?: number | null;
      declaredCapabilities?: Partial<Record<CapabilityName, boolean | null>>;
      pricingTier?: PricingTierClassification;
    }
  ): ModelDeploymentRecord {
    const key = this.registerDeploymentMeta(meta);
    const baseRec =
      intelligence.getRecord(meta.providerId, meta.modelId) ??
      intelligence.upsertDeclaredModel({
        providerId: meta.providerId,
        modelId: meta.modelId,
      });

    // Clone evidence planes so per-deployment overrides never leak across sibling deployments.
    const family = deriveCanonicalFamily(meta.modelId);
    const profile = buildCapabilityProfile(baseRec, meta);
    if (meta.contextWindow !== undefined) {
      profile.contextWindow = meta.contextWindow;
    }
    if (meta.maxOutputTokens !== undefined) {
      profile.maxOutputTokens = meta.maxOutputTokens;
    }
    if (meta.pricingTier) {
      profile.pricing = {
        ...profile.pricing,
        tier: meta.pricingTier,
        unlimitedFreeTierClaimed: false,
      };
    }
    if (meta.declaredCapabilities) {
      const now = Date.now();
      const applyFlag = (
        target: keyof Pick<
          DeploymentCapabilityProfile,
          | 'reasoning'
          | 'tools'
          | 'structuredOutput'
          | 'streaming'
          | 'vision'
          | 'audioIn'
          | 'audioOut'
          | 'videoIn'
          | 'coding'
        >,
        cap: CapabilityName
      ) => {
        const val = meta.declaredCapabilities?.[cap];
        if (val === undefined) return;
        profile[target] = {
          capability: cap,
          supported: val,
          status: val === null ? 'unknown' : 'provider_declared',
          confidence: val === null ? 0 : 0.8,
          provenance: `deployment:${key}`,
          updatedAt: now,
        };
      };
      applyFlag('reasoning', 'reasoning');
      applyFlag('tools', 'tools');
      applyFlag('structuredOutput', 'structured_output');
      applyFlag('streaming', 'streaming');
      applyFlag('vision', 'vision');
      applyFlag('audioIn', 'audio_in');
      applyFlag('audioOut', 'audio_out');
      applyFlag('videoIn', 'video_in');
      applyFlag('coding', 'coding');
      if (meta.declaredCapabilities.vision === true) {
        if (!profile.inputModalities.includes('image')) {
          profile.inputModalities.push('image');
        }
      } else if (meta.declaredCapabilities.vision === false) {
        profile.inputModalities = profile.inputModalities.filter(
          m => m !== 'image'
        );
      }
      if (meta.declaredCapabilities.audio_in === true) {
        if (!profile.inputModalities.includes('audio')) {
          profile.inputModalities.push('audio');
        }
      } else if (meta.declaredCapabilities.audio_in === false) {
        profile.inputModalities = profile.inputModalities.filter(
          m => m !== 'audio'
        );
      }
      if (meta.declaredCapabilities.video_in === true) {
        if (!profile.inputModalities.includes('video')) {
          profile.inputModalities.push('video');
        }
      } else if (meta.declaredCapabilities.video_in === false) {
        profile.inputModalities = profile.inputModalities.filter(
          m => m !== 'video'
        );
      }
    }

    const record: ModelDeploymentRecord = {
      deploymentKey: key,
      familyId: family.familyId,
      familyDisplayName: family.displayName,
      vendor: family.vendor,
      version: family.version,
      providerId: meta.providerId,
      providerName: meta.providerName || meta.providerId,
      providerModelId: meta.modelId,
      endpoint: meta.endpoint ?? null,
      credentialRefLabel: sanitizeCredentialRefLabel(meta.credentialRefLabel),
      region: meta.region ?? null,
      apiCompatibility: meta.apiCompatibility || 'openai-compatible',
      availability: meta.availability ?? 'available',
      availabilityReason: meta.availabilityReason ?? null,
      selectedByRouter: false,
      deprecated: Boolean(meta.deprecated),
      capabilities: profile,
    };
    this.extraDeployments.set(key, record);
    return record;
  }

  quarantineDeployment(deploymentKey: string, reason: string): void {
    this.quarantinedKeys.set(deploymentKey, reason);
    const extra = this.extraDeployments.get(deploymentKey);
    if (extra) {
      extra.availability = 'quarantined';
      extra.availabilityReason = reason;
    }
  }

  clearQuarantine(deploymentKey: string): void {
    this.quarantinedKeys.delete(deploymentKey);
    const extra = this.extraDeployments.get(deploymentKey);
    if (extra && extra.availability === 'quarantined') {
      extra.availability = 'available';
      extra.availabilityReason = null;
    }
  }

  isQuarantined(deploymentKey: string): boolean {
    return this.quarantinedKeys.has(deploymentKey);
  }

  /**
   * Prune stale deployment metadata entries for a provider after refresh so
   * removed model IDs no longer appear as active deployments.
   */
  pruneProviderDeployments(
    providerId: string,
    activeDeploymentKeys: ReadonlySet<string>
  ): string[] {
    const pid = providerId.trim();
    const removed: string[] = [];
    for (const [key, meta] of this.metaByKey.entries()) {
      if (meta.providerId === pid && !activeDeploymentKeys.has(key)) {
        this.metaByKey.delete(key);
        removed.push(key);
      }
    }
    for (const [key, extra] of this.extraDeployments.entries()) {
      if (extra.providerId === pid && !activeDeploymentKeys.has(key)) {
        this.extraDeployments.delete(key);
        if (!removed.includes(key)) removed.push(key);
      }
    }
    return removed;
  }

  getDeployments(
    intelligence: ModelCapabilityIntelligenceService,
    selectedDeploymentKey?: string | null
  ): ModelDeploymentRecord[] {
    const records = intelligence.listRecords();
    const deployments: ModelDeploymentRecord[] = records.map(rec => {
      const meta = this.metaByKey.get(rec.key);
      const family = deriveCanonicalFamily(rec.modelId);
      const quarantineReason = this.quarantinedKeys.get(rec.key);
      const availability: DeploymentAvailabilityStatus = quarantineReason
        ? 'quarantined'
        : (meta?.availability ?? rec.availability);
      return {
        deploymentKey: rec.key,
        familyId: family.familyId,
        familyDisplayName: family.displayName,
        vendor: family.vendor,
        version: family.version,
        providerId: rec.providerId,
        providerName: meta?.providerName || rec.providerId,
        providerModelId: rec.modelId,
        endpoint:
          meta?.endpoint ??
          (typeof rec.metadata?.endpoint === 'string'
            ? rec.metadata.endpoint
            : null),
        credentialRefLabel: sanitizeCredentialRefLabel(
          meta?.credentialRefLabel
        ),
        region: meta?.region ?? null,
        apiCompatibility: meta?.apiCompatibility || 'openai-compatible',
        availability,
        availabilityReason:
          quarantineReason ?? meta?.availabilityReason ?? null,
        selectedByRouter: Boolean(
          selectedDeploymentKey && selectedDeploymentKey === rec.key
        ),
        deprecated: Boolean(meta?.deprecated || rec.metadata?.deprecated),
        capabilities: buildCapabilityProfile(rec, meta),
      };
    });

    for (const extra of this.extraDeployments.values()) {
      const quarantineReason = this.quarantinedKeys.get(extra.deploymentKey);
      deployments.push({
        ...extra,
        availability: quarantineReason ? 'quarantined' : extra.availability,
        availabilityReason: quarantineReason ?? extra.availabilityReason,
        selectedByRouter: Boolean(
          selectedDeploymentKey && selectedDeploymentKey === extra.deploymentKey
        ),
      });
    }

    return deployments.sort((a, b) =>
      a.deploymentKey.localeCompare(b.deploymentKey)
    );
  }

  queryCatalog(
    intelligence: ModelCapabilityIntelligenceService,
    query: DeploymentCatalogQuery = {}
  ): UnifiedCatalogSnapshot {
    const selectedKey = query.selectedDeploymentKey ?? null;
    let items = this.getDeployments(intelligence, selectedKey);

    if (query.includeUnavailable === false) {
      items = items.filter(d => d.availability === 'available');
    }
    if (query.availability) {
      items = items.filter(d => d.availability === query.availability);
    }
    if (query.providerId) {
      const pid = query.providerId.trim().toLowerCase();
      items = items.filter(d => d.providerId.toLowerCase() === pid);
    }
    if (query.pricingTier) {
      items = items.filter(
        d => d.capabilities.pricing.tier === query.pricingTier
      );
    }
    if (query.minContextWindow && query.minContextWindow > 0) {
      items = items.filter(
        d =>
          d.capabilities.contextWindow !== null &&
          d.capabilities.contextWindow >= query.minContextWindow!
      );
    }
    if (query.capability) {
      items = items.filter(d => matchesCapability(d, query.capability!));
    }
    if (query.search?.trim()) {
      const needle = query.search.trim().toLowerCase();
      items = items.filter(d =>
        [
          d.familyId,
          d.familyDisplayName,
          d.vendor,
          d.providerId,
          d.providerName,
          d.providerModelId,
          d.deploymentKey,
          d.credentialRefLabel,
          d.region ?? '',
        ].some(val => val.toLowerCase().includes(needle))
      );
    }

    const familyMap = new Map<string, ModelDeploymentRecord[]>();
    for (const d of items) {
      const existing = familyMap.get(d.familyId);
      if (existing) existing.push(d);
      else familyMap.set(d.familyId, [d]);
    }

    const families: CanonicalModelFamily[] = [...familyMap.entries()]
      .map(([familyId, deployments]) => {
        const availableCount = deployments.filter(
          d => d.availability === 'available'
        ).length;
        return {
          familyId,
          displayName: deployments[0].familyDisplayName,
          vendor: deployments[0].vendor,
          version: deployments[0].version,
          deploymentCount: deployments.length,
          availableDeploymentCount: availableCount,
          unavailableDeploymentCount: deployments.length - availableCount,
          hasCapabilityVariance: deploymentHasCapabilityVariance(deployments),
          deployments,
        };
      })
      .sort((a, b) => a.familyId.localeCompare(b.familyId));

    const availableDeployments = items.filter(
      d => d.availability === 'available'
    ).length;

    return {
      generatedAt: new Date().toISOString(),
      totalDeployments: items.length,
      availableDeployments,
      unavailableDeployments: items.length - availableDeployments,
      familyCount: families.length,
      families,
      deployments: items,
      selectedDeploymentKey: selectedKey,
    };
  }
}

export function matchesCapability(
  deployment: ModelDeploymentRecord,
  capability: CapabilityName | 'image_out' | 'embedding'
): boolean {
  const c = deployment.capabilities;
  if (capability === 'text') return true;
  if (capability === 'embedding') {
    return c.embeddings === true || /embed/i.test(deployment.providerModelId);
  }
  const toFlag = (
    rec:
      | { supported: boolean | null; status: string; note?: string }
      | null
      | undefined
  ) => {
    if (!rec) return undefined;
    const evidence =
      rec.status === 'verified'
        ? 'verified'
        : rec.status === 'provider_declared'
          ? 'provider_declared'
          : rec.status === 'unsupported'
            ? 'unsupported'
            : 'unknown';
    return {
      supported: rec.supported,
      evidence: evidence as
        | 'unknown'
        | 'provider_declared'
        | 'unsupported'
        | 'verified',
      ...(rec.note ? { notes: rec.note } : {}),
    };
  };
  const ev = evaluateCapability(
    {
      providerId: deployment.providerId,
      modelId: deployment.providerModelId,
      modelInputModalities: c.inputModalities,
      modelOutputModalities: c.outputModalities,
      evidenceFlags: {
        vision: toFlag(c.vision),
        audio_in: toFlag(c.audioIn),
        audio_out: toFlag(c.audioOut),
        video_in: toFlag(c.videoIn),
        tools: toFlag(c.tools),
        structured_output: toFlag(c.structuredOutput),
        streaming: toFlag(c.streaming),
        reasoning: toFlag(c.reasoning),
        coding: toFlag(c.coding),
      },
      providerCapabilities: {
        image_out: c.imageOutput === null ? undefined : c.imageOutput,
        embedding: c.embeddings === null ? undefined : c.embeddings,
      },
    },
    capability
  );
  if (ev.state === 'SUPPORTED') return true;
  if (ev.state === 'UNSUPPORTED') return false;
  // Preserve legacy coding heuristic only as a last resort when metadata is UNKNOWN.
  if (capability === 'coding') {
    return /coder|codex|code|devstral|starcoder/i.test(
      deployment.providerModelId
    );
  }
  return false;
}

export function deploymentSatisfiesRequirements(
  deployment: ModelDeploymentRecord,
  requirements: {
    requiredCapabilities?: readonly CapabilityName[];
    minContextTokens?: number;
  }
): { ok: boolean; missing: string[] } {
  const missing: string[] = [];
  if (deployment.availability !== 'available') {
    missing.push(`availability:${deployment.availability}`);
  }
  for (const cap of requirements.requiredCapabilities ?? []) {
    if (!matchesCapability(deployment, cap)) {
      missing.push(`capability:${cap}`);
    }
  }
  if (requirements.minContextTokens && requirements.minContextTokens > 0) {
    const ctx = deployment.capabilities.contextWindow;
    if (ctx === null) {
      missing.push(`context_unknown_required_${requirements.minContextTokens}`);
    } else if (ctx < requirements.minContextTokens) {
      missing.push(`context_${ctx}_lt_${requirements.minContextTokens}`);
    }
  }
  return { ok: missing.length === 0, missing };
}
