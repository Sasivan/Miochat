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
import type { ModelDeploymentRecord } from './deploymentRegistry.js';
import { matchesCapability } from './deploymentRegistry.js';
import type { ExplainableRouter } from './router.js';
import type { SupervisorPersistenceStore } from './supervisorPersistence.js';

export type ModelRoleId =
  | 'ordinary_chat'
  | 'decision_supervisor'
  | 'decision_supervisor_backups'
  | 'decision_workers'
  | 'fusion_supervisor'
  | 'fusion_supervisor_backups'
  | 'fusion_workers'
  | 'judge_reviewer'
  | 'synthesizer'
  | 'image_generation'
  | 'vision_understanding'
  | 'audio_transcription';

export const ALL_MODEL_ROLES: readonly ModelRoleId[] = [
  'ordinary_chat',
  'decision_supervisor',
  'decision_supervisor_backups',
  'decision_workers',
  'fusion_supervisor',
  'fusion_supervisor_backups',
  'fusion_workers',
  'judge_reviewer',
  'synthesizer',
  'image_generation',
  'vision_understanding',
  'audio_transcription',
] as const;

export interface ModelRoleDefinition {
  role: ModelRoleId;
  label: string;
  description: string;
  isPool: boolean;
  requiredCapabilities: readonly (CapabilityName | 'image_out' | 'embedding')[];
  minContextWindow?: number;
}

export const MODEL_ROLE_DEFINITIONS: Readonly<
  Record<ModelRoleId, ModelRoleDefinition>
> = Object.freeze({
  ordinary_chat: {
    role: 'ordinary_chat',
    label: 'Ordinary Chat',
    description: 'Default deployment for direct streaming conversations.',
    isPool: false,
    requiredCapabilities: ['text'],
  },
  decision_supervisor: {
    role: 'decision_supervisor',
    label: 'Decision Supervisor',
    description: 'Primary planner, delegator, and reviewer for Decision Mode.',
    isPool: false,
    requiredCapabilities: ['text'],
    minContextWindow: 8192,
  },
  decision_supervisor_backups: {
    role: 'decision_supervisor_backups',
    label: 'Decision Supervisor Backups',
    description:
      'Ordered fallback supervisor deployments when the primary fails.',
    isPool: true,
    requiredCapabilities: ['text'],
  },
  decision_workers: {
    role: 'decision_workers',
    label: 'Decision Workers',
    description: 'Eligible specialist worker pool for Decision Mode tasks.',
    isPool: true,
    requiredCapabilities: ['text'],
  },
  fusion_supervisor: {
    role: 'fusion_supervisor',
    label: 'Fusion Supervisor',
    description: 'Primary task decomposer and integrator for Fusion Mode.',
    isPool: false,
    requiredCapabilities: ['text'],
  },
  fusion_supervisor_backups: {
    role: 'fusion_supervisor_backups',
    label: 'Fusion Supervisor Backups',
    description: 'Ordered fallback supervisor deployments for Fusion Mode.',
    isPool: true,
    requiredCapabilities: ['text'],
  },
  fusion_workers: {
    role: 'fusion_workers',
    label: 'Fusion Workers',
    description:
      'Concurrent specialist workers eligible for decomposed Fusion subtasks.',
    isPool: true,
    requiredCapabilities: ['text'],
  },
  judge_reviewer: {
    role: 'judge_reviewer',
    label: 'Judge / Reviewer',
    description:
      'Optional independent rubric evaluator for drafts and integration.',
    isPool: false,
    requiredCapabilities: ['text'],
  },
  synthesizer: {
    role: 'synthesizer',
    label: 'Synthesizer',
    description: 'Combines verified worker outputs into the final response.',
    isPool: false,
    requiredCapabilities: ['text'],
  },
  image_generation: {
    role: 'image_generation',
    label: 'Image Generation',
    description: 'Deployment for generating images from prompts.',
    isPool: false,
    requiredCapabilities: ['image_out'],
  },
  vision_understanding: {
    role: 'vision_understanding',
    label: 'Vision / Understanding',
    description:
      'Multimodal deployment capable of inspecting image attachments.',
    isPool: false,
    requiredCapabilities: ['vision'],
  },
  audio_transcription: {
    role: 'audio_transcription',
    label: 'Audio / Transcription',
    description: 'Deployment supporting audio input or transcription.',
    isPool: false,
    requiredCapabilities: ['audio_in'],
  },
});

export interface ModelRoleAssignment {
  role: ModelRoleId;
  mode: 'automatic' | 'pinned';
  primaryDeploymentKey: string | null;
  backupDeploymentKeys: string[];
  preferredProviders: string[];
  capabilityFilters: string[];
  /** Independent ordered backup deployment lists keyed by worker slot ID. */
  workerBackupPools?: Record<string, string[]>;
  updatedAt: string;
}

export interface RoleFallbackEvent {
  role: ModelRoleId;
  fromDeploymentKey: string;
  toDeploymentKey: string;
  reason: string;
  at: string;
}

const NON_SUPERVISION_MODEL_RE =
  /\b(embed|embedding|rerank|whisper|tts|stt|transcribe|imagen|dall-e|flux|stable-diffusion|bge-|e5-|nomic-embed)\b/i;

function isSupervisionRole(role: ModelRoleId): boolean {
  return (
    role === 'decision_supervisor' ||
    role === 'decision_supervisor_backups' ||
    role === 'fusion_supervisor' ||
    role === 'fusion_supervisor_backups' ||
    role === 'judge_reviewer' ||
    role === 'synthesizer'
  );
}

/**
 * Returns true if the deployment is suitable for planning, judging, or
 * synthesis (excludes embedding-only, audio-only, image-gen-only, and
 * unavailable/quarantined models).
 */
export function isDeploymentSuitableForSupervision(
  deployment: ModelDeploymentRecord
): boolean {
  if (deployment.availability !== 'available') return false;
  if (deployment.deprecated) return false;
  if (deployment.capabilities.embeddings === true) return false;
  if (NON_SUPERVISION_MODEL_RE.test(deployment.providerModelId)) return false;
  const inMods = deployment.capabilities.inputModalities;
  const outMods = deployment.capabilities.outputModalities;
  // Exclude image-generation-only or audio-only deployments that do not output text.
  if (!outMods.includes('text') && outMods.length > 0) return false;
  if (
    deployment.capabilities.imageOutput === true &&
    !outMods.includes('text')
  ) {
    return false;
  }
  if (!inMods.includes('text') && inMods.length > 0) return false;
  return true;
}

/**
 * Evidence-based candidate scoring for role recommendations.
 * Never ranks a deployment higher solely because of its brand/marketing name.
 */
export function scoreDeploymentForRole(
  role: ModelRoleId,
  deployment: ModelDeploymentRecord,
  router?: ExplainableRouter
): { score: number; reasons: string[] } {
  const def = MODEL_ROLE_DEFINITIONS[role];
  const reasons: string[] = [];
  if (deployment.availability !== 'available') {
    return { score: -1, reasons: [`unavailable:${deployment.availability}`] };
  }
  if (
    isSupervisionRole(role) &&
    !isDeploymentSuitableForSupervision(deployment)
  ) {
    return { score: -1, reasons: ['unsuitable_for_supervision'] };
  }
  for (const cap of def.requiredCapabilities) {
    if (!matchesCapability(deployment, cap)) {
      return { score: -1, reasons: [`missing_capability:${cap}`] };
    }
  }
  if (
    def.minContextWindow &&
    deployment.capabilities.contextWindow !== null &&
    deployment.capabilities.contextWindow < def.minContextWindow
  ) {
    return {
      score: -1,
      reasons: [`context_below_min_${def.minContextWindow}`],
    };
  }

  let score = 0;
  const c = deployment.capabilities;

  // 1. Observed reliability (weighted highest for supervisors)
  const health = router?.getHealthSnapshot(deployment.deploymentKey);
  const rel = health ? health.reliability : 0.92;
  const relWeight =
    role.includes('supervisor') || role === 'judge_reviewer' ? 0.3 : 0.22;
  score += rel * relWeight;
  reasons.push(`reliability=${rel.toFixed(2)}`);

  // 2. Context capacity (known only; unknown gets neutral baseline, never fabricated)
  if (c.contextWindow !== null) {
    const ctxScore = Math.min(c.contextWindow / 128_000, 1);
    score += ctxScore * (role.includes('supervisor') ? 0.2 : 0.1);
    reasons.push(`context=${c.contextWindow}`);
  } else {
    reasons.push('context=unknown');
  }

  // 3. Structured output, reasoning, and tools for supervisors/judges
  if (
    role.includes('supervisor') ||
    role === 'judge_reviewer' ||
    role === 'synthesizer'
  ) {
    if (c.structuredOutput?.supported === true) {
      score += 0.14;
      reasons.push('structured_output=supported');
    }
    if (c.reasoning?.supported === true) {
      score += 0.12;
      reasons.push('reasoning=supported');
    }
    if (c.tools?.supported === true && role.includes('supervisor')) {
      score += 0.08;
      reasons.push('tools=supported');
    }
  } else if (role.includes('worker')) {
    if (c.reasoning?.supported === true) score += 0.08;
    if (c.tools?.supported === true) score += 0.08;
  }

  // 4. Latency observation
  if (c.observedLatencyMs !== null) {
    const speedScore = 1 - Math.min(c.observedLatencyMs / 12_000, 1);
    score += speedScore * 0.12;
    reasons.push(`latencyMs=${c.observedLatencyMs}`);
  }

  // 5. Known free/local preference (₹0-first policy)
  if (c.pricing.tier === 'local' || c.pricing.tier === 'free_hosted') {
    score += 0.08;
    reasons.push(`pricing=${c.pricing.tier}`);
  } else if (c.pricing.tier === 'unknown') {
    reasons.push('pricing=unknown');
  } else {
    reasons.push(`pricing=${c.pricing.tier}`);
  }

  // 6. Evidence confidence bonus
  score += c.confidence * 0.06;

  return { score: Number(score.toFixed(6)), reasons };
}

export class ModelRoleRegistry {
  private readonly assignments = new Map<
    string,
    Map<ModelRoleId, ModelRoleAssignment>
  >();
  private readonly fallbackHistory = new Map<string, RoleFallbackEvent[]>();
  private readonly loadedUsers = new Set<string>();
  private store?: SupervisorPersistenceStore;

  constructor(store?: SupervisorPersistenceStore) {
    this.store = store;
  }

  setStore(store?: SupervisorPersistenceStore): void {
    this.store = store;
    this.loadedUsers.clear();
  }

  private ensureLoaded(userId: string): void {
    if (!this.store || this.loadedUsers.has(userId)) return;
    this.loadedUsers.add(userId);
    try {
      const saved = this.store.loadRoleAssignments(userId);
      const map = new Map<ModelRoleId, ModelRoleAssignment>();
      for (const item of saved) {
        map.set(item.role, item);
      }
      this.assignments.set(userId, map);
      const fallbacks = this.store.loadFallbackEvents(userId, 50);
      this.fallbackHistory.set(userId, fallbacks);
    } catch {
      // Keep memory map working if storage is temporarily unavailable.
    }
  }

  private getUserMap(userId: string): Map<ModelRoleId, ModelRoleAssignment> {
    this.ensureLoaded(userId);
    let map = this.assignments.get(userId);
    if (!map) {
      map = new Map();
      this.assignments.set(userId, map);
    }
    return map;
  }

  setAssignment(
    userId: string,
    role: ModelRoleId,
    input: {
      mode: 'automatic' | 'pinned';
      primaryDeploymentKey?: string | null;
      backupDeploymentKeys?: string[];
      preferredProviders?: string[];
      capabilityFilters?: string[];
      workerBackupPools?: Record<string, string[]>;
    }
  ): ModelRoleAssignment {
    const existing = this.getUserMap(userId).get(role);
    const cleanedWorkerPools: Record<string, string[]> = {};
    const rawWorkerPools =
      input.workerBackupPools ?? existing?.workerBackupPools ?? {};
    for (const [slotId, keys] of Object.entries(rawWorkerPools)) {
      const safeSlot = slotId.trim();
      if (!safeSlot || !Array.isArray(keys)) continue;
      cleanedWorkerPools[safeSlot] = Array.from(
        new Set(
          keys.map(k => (typeof k === 'string' ? k.trim() : '')).filter(Boolean)
        )
      );
    }
    const dedupBackups = Array.from(
      new Set(
        (input.backupDeploymentKeys ?? []).map(k => k.trim()).filter(Boolean)
      )
    );
    const record: ModelRoleAssignment = {
      role,
      mode: input.mode,
      primaryDeploymentKey: input.primaryDeploymentKey ?? null,
      backupDeploymentKeys: dedupBackups,
      preferredProviders: (input.preferredProviders ?? []).filter(Boolean),
      capabilityFilters: (input.capabilityFilters ?? []).filter(Boolean),
      ...(Object.keys(cleanedWorkerPools).length > 0
        ? { workerBackupPools: cleanedWorkerPools }
        : {}),
      updatedAt: new Date().toISOString(),
    };
    this.getUserMap(userId).set(role, record);
    try {
      this.store?.saveRoleAssignment(userId, record);
    } catch {
      // Do not crash role mutation on transient store errors.
    }
    return record;
  }

  resetRole(userId: string, role: ModelRoleId): void {
    this.getUserMap(userId).delete(role);
    try {
      this.store?.deleteRoleAssignment(userId, role);
    } catch {
      // Best-effort persistence cleanup.
    }
  }

  resetAll(userId: string): void {
    this.ensureLoaded(userId);
    this.assignments.delete(userId);
    try {
      this.store?.deleteAllRoleAssignments(userId);
    } catch {
      // Best-effort persistence cleanup.
    }
  }

  recordFallbackEvent(
    userId: string,
    event: Omit<RoleFallbackEvent, 'at'>
  ): void {
    this.ensureLoaded(userId);
    const entry: RoleFallbackEvent = { ...event, at: new Date().toISOString() };
    const list = this.fallbackHistory.get(userId) ?? [];
    list.unshift(entry);
    if (list.length > 50) list.length = 50;
    this.fallbackHistory.set(userId, list);
    try {
      this.store?.appendFallbackEvent(userId, entry);
    } catch {
      // Best-effort fallback audit write.
    }
  }

  getFallbackHistory(userId: string): RoleFallbackEvent[] {
    this.ensureLoaded(userId);
    return [...(this.fallbackHistory.get(userId) ?? [])];
  }

  resolveRolePool(
    userId: string,
    role: ModelRoleId,
    deployments: readonly ModelDeploymentRecord[],
    router?: ExplainableRouter
  ): {
    assignment: ModelRoleAssignment;
    primary: ModelDeploymentRecord | null;
    backups: ModelDeploymentRecord[];
    pool: ModelDeploymentRecord[];
    backupStatus: 'available' | 'single_model_no_backup' | 'none_eligible';
    compatibilityWarnings: string[];
    recommendationReasons: string[];
  } {
    const def = MODEL_ROLE_DEFINITIONS[role];
    const byKey = new Map(deployments.map(d => [d.deploymentKey, d]));
    const saved = this.getUserMap(userId).get(role);

    const scored = deployments
      .map(d => ({
        deployment: d,
        ...scoreDeploymentForRole(role, d, router),
      }))
      .filter(s => s.score >= 0)
      .sort(
        (a, b) =>
          b.score - a.score ||
          a.deployment.deploymentKey.localeCompare(b.deployment.deploymentKey)
      );

    if (saved && saved.mode === 'pinned') {
      const compatibilityWarnings: string[] = [];
      const pinnedPrimary = saved.primaryDeploymentKey
        ? (byKey.get(saved.primaryDeploymentKey) ?? null)
        : null;
      if (saved.primaryDeploymentKey && !pinnedPrimary) {
        compatibilityWarnings.push(
          `Pinned primary "${saved.primaryDeploymentKey}" is no longer present in the catalog.`
        );
      } else if (pinnedPrimary) {
        if (pinnedPrimary.availability !== 'available') {
          compatibilityWarnings.push(
            `Pinned primary "${pinnedPrimary.deploymentKey}" is currently ${pinnedPrimary.availability}.`
          );
        }
        for (const cap of def.requiredCapabilities) {
          if (!matchesCapability(pinnedPrimary, cap)) {
            compatibilityWarnings.push(
              `Pinned primary "${pinnedPrimary.deploymentKey}" lacks required capability "${cap}".`
            );
          }
        }
        if (
          def.minContextWindow &&
          pinnedPrimary.capabilities.contextWindow !== null &&
          pinnedPrimary.capabilities.contextWindow < def.minContextWindow
        ) {
          compatibilityWarnings.push(
            `Pinned primary "${pinnedPrimary.deploymentKey}" context (${pinnedPrimary.capabilities.contextWindow}) is below recommended minimum (${def.minContextWindow}).`
          );
        }
      }
      const pinnedBackups = saved.backupDeploymentKeys
        .map(k => byKey.get(k))
        .filter((d): d is ModelDeploymentRecord => Boolean(d));
      const pool: ModelDeploymentRecord[] = [];
      const seen = new Set<string>();
      for (const candidate of [
        ...(pinnedPrimary ? [pinnedPrimary] : []),
        ...pinnedBackups,
      ]) {
        if (!seen.has(candidate.deploymentKey)) {
          seen.add(candidate.deploymentKey);
          pool.push(candidate);
        }
      }
      const backupStatus:
        'available' | 'single_model_no_backup' | 'none_eligible' =
        pool.length === 0
          ? 'none_eligible'
          : pinnedBackups.some(
                b => b.deploymentKey !== pinnedPrimary?.deploymentKey
              )
            ? 'available'
            : 'single_model_no_backup';
      const recommendationReasons = [
        'pinned_by_user_or_admin',
        ...(backupStatus === 'single_model_no_backup'
          ? ['single_model_no_backup: no alternative backup configured']
          : []),
      ];
      return {
        assignment: saved,
        primary: pinnedPrimary,
        backups: pinnedBackups,
        pool,
        backupStatus,
        compatibilityWarnings,
        recommendationReasons,
      };
    }

    const preferredProviders = new Set(saved?.preferredProviders ?? []);
    const orderedScored =
      preferredProviders.size > 0
        ? [...scored].sort((a, b) => {
            const ap = preferredProviders.has(a.deployment.providerId) ? 1 : 0;
            const bp = preferredProviders.has(b.deployment.providerId) ? 1 : 0;
            return (
              bp - ap ||
              b.score - a.score ||
              a.deployment.deploymentKey.localeCompare(
                b.deployment.deploymentKey
              )
            );
          })
        : scored;

    const recommendedPrimary = orderedScored[0]?.deployment ?? null;
    const recommendedBackups = orderedScored.slice(1, 6).map(s => s.deployment);
    const pool = orderedScored.slice(0, 6).map(s => s.deployment);
    const backupStatus:
      'available' | 'single_model_no_backup' | 'none_eligible' =
      pool.length === 0
        ? 'none_eligible'
        : recommendedBackups.length > 0
          ? 'available'
          : 'single_model_no_backup';

    const recommendationReasons = orderedScored[0]
      ? [
          ...orderedScored[0].reasons,
          ...(backupStatus === 'single_model_no_backup'
            ? [
                'single_model_no_backup: no alternative eligible deployment available',
              ]
            : []),
        ]
      : ['no_eligible_deployment_found'];

    return {
      assignment: saved ?? {
        role,
        mode: 'automatic',
        primaryDeploymentKey: recommendedPrimary?.deploymentKey ?? null,
        backupDeploymentKeys: recommendedBackups.map(d => d.deploymentKey),
        preferredProviders: [],
        capabilityFilters: [],
        updatedAt: new Date().toISOString(),
      },
      primary: recommendedPrimary,
      backups: recommendedBackups,
      pool,
      backupStatus,
      compatibilityWarnings: [],
      recommendationReasons,
    };
  }

  describeAllRoles(
    userId: string,
    deployments: readonly ModelDeploymentRecord[],
    router?: ExplainableRouter
  ) {
    return ALL_MODEL_ROLES.map(role => {
      const def = MODEL_ROLE_DEFINITIONS[role];
      const resolved = this.resolveRolePool(userId, role, deployments, router);
      return {
        ...def,
        assignment: resolved.assignment,
        resolvedPrimary: resolved.primary?.deploymentKey ?? null,
        resolvedBackups: resolved.backups.map(d => d.deploymentKey),
        backupStatus: resolved.backupStatus,
        compatibilityWarnings: resolved.compatibilityWarnings,
        recommendationReasons: resolved.recommendationReasons,
      };
    });
  }
}
