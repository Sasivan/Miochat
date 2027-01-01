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
  supportsAll,
  type ModelCapabilityRegistry,
  type ModelRegistryEntry,
} from './capabilityRegistry.js';
import { GatewayProviderError, type CapabilityName } from './contract.js';
import {
  computeBoundedCooldownMs,
  normalizeHealthKey,
  type ModelHealthPersistenceStore,
  type PersistedModelHealthRecord,
} from './modelHealthStore.js';

export type RoutingMode =
  | 'manual'
  | 'recommended'
  | 'automatic'
  | 'task-based'
  | 'capability-based'
  | 'cost-aware'
  | 'reliability-aware';

export interface RoutingRequest {
  mode: RoutingMode;
  selectedModelKey?: string;
  requiredCapabilities?: readonly CapabilityName[];
  preferredProviders?: readonly string[];
  nowMs?: number;
}

export interface RankedCandidate {
  entry: ModelRegistryEntry;
  score: number;
  reasons: string[];
}

export interface ExcludedCandidate {
  key: string;
  entry?: ModelRegistryEntry;
  reason: string;
}

export interface RoutingDecision {
  mode: RoutingMode;
  selected: ModelRegistryEntry | null;
  compatible: boolean;
  incompatibleCapabilities: CapabilityName[];
  warnings: string[];
  reasons: string[];
  alternatives: RankedCandidate[];
  excluded: ExcludedCandidate[];
}

interface ModelHealthState {
  successes: number;
  total: number;
  consecutiveFailures: number;
  emaLatencyMs: number;
  cooldownUntilMs: number;
  lastSuccessAt: string | null;
  lastFailureAt: string | null;
  lastFailureCategory: GatewayProviderError['details']['category'] | null;
  cooldownStartedAt: string | null;
  lastHealthCheckAt: string | null;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

export function smoothedReliability(successes: number, total: number): number {
  return (successes + 0.92 * 4) / (total + 4);
}

export class ExplainableRouter {
  private readonly health = new Map<string, ModelHealthState>();
  private store?: ModelHealthPersistenceStore;
  private hydrated = false;

  constructor(store?: ModelHealthPersistenceStore) {
    this.store = store;
  }

  setStore(store?: ModelHealthPersistenceStore): void {
    this.store = store;
    this.hydrated = false;
  }

  hydrateFromStore(): void {
    if (!this.store || this.hydrated) return;
    this.hydrated = true;
    try {
      const rows = this.store.loadAll();
      for (const row of rows) {
        this.health.set(row.deploymentKey, {
          successes: row.successes,
          total: row.totalRequests,
          consecutiveFailures: row.consecutiveFailures,
          emaLatencyMs: row.emaLatencyMs,
          cooldownUntilMs: row.cooldownUntilMs,
          lastSuccessAt: row.lastSuccessAt,
          lastFailureAt: row.lastFailureAt,
          lastFailureCategory: row.lastFailureCategory,
          cooldownStartedAt: row.cooldownStartedAt,
          lastHealthCheckAt: row.lastHealthCheckAt,
        });
      }
    } catch {
      // Keep router operational if storage is temporarily unavailable.
    }
  }

  private getState(key: string): ModelHealthState {
    this.hydrateFromStore();
    let state = this.health.get(key);
    if (!state) {
      state = {
        successes: 0,
        total: 0,
        consecutiveFailures: 0,
        emaLatencyMs: 1500,
        cooldownUntilMs: 0,
        lastSuccessAt: null,
        lastFailureAt: null,
        lastFailureCategory: null,
        cooldownStartedAt: null,
        lastHealthCheckAt: null,
      };
      this.health.set(key, state);
    }
    return state;
  }

  private persistState(
    key: string,
    state: ModelHealthState,
    nowMs = Date.now(),
    providerId?: string,
    modelId?: string
  ): void {
    if (!this.store) return;
    try {
      const normalized = normalizeHealthKey(key, providerId, modelId);
      const inCooldown = state.cooldownUntilMs > nowMs;
      const healthState: PersistedModelHealthRecord['healthState'] = inCooldown
        ? 'cooldown'
        : state.consecutiveFailures > 0
          ? 'degraded'
          : 'healthy';
      const nowIso = new Date(nowMs).toISOString();
      this.store.upsert({
        deploymentKey: normalized.deploymentKey,
        providerId: normalized.providerId,
        modelId: normalized.modelId,
        healthState,
        successes: state.successes,
        totalRequests: state.total,
        consecutiveFailures: state.consecutiveFailures,
        emaLatencyMs: state.emaLatencyMs,
        lastSuccessAt: state.lastSuccessAt,
        lastFailureAt: state.lastFailureAt,
        lastFailureCategory: state.lastFailureCategory,
        cooldownStartedAt: state.cooldownStartedAt,
        cooldownUntilMs: state.cooldownUntilMs,
        lastHealthCheckAt: state.lastHealthCheckAt ?? nowIso,
        updatedAt: nowIso,
      });
    } catch {
      // Never break live request execution on transient health store errors.
    }
  }

  recordSuccess(
    key: string,
    latencyMs: number,
    nowMs = Date.now(),
    providerId?: string,
    modelId?: string
  ): void {
    const state = this.getState(key);
    const nowIso = new Date(nowMs).toISOString();
    state.successes += 1;
    state.total += 1;
    state.consecutiveFailures = 0;
    state.cooldownUntilMs = 0;
    state.cooldownStartedAt = null;
    state.lastSuccessAt = nowIso;
    state.lastHealthCheckAt = nowIso;
    const boundedLatency = Math.max(0, latencyMs);
    state.emaLatencyMs = 0.6 * state.emaLatencyMs + 0.4 * boundedLatency;
    this.persistState(key, state, nowMs, providerId, modelId);
  }

  recordFailure(
    key: string,
    err: GatewayProviderError,
    nowMs = Date.now()
  ): void {
    const state = this.getState(key);
    const nowIso = new Date(nowMs).toISOString();
    state.total += 1;
    const { category, modelScoped, retryAfterMs, providerId, model } =
      err.details;
    if (category !== 'cancelled' && category !== 'invalid_request') {
      state.consecutiveFailures += 1;
    }
    state.lastFailureAt = nowIso;
    state.lastFailureCategory = category;
    state.lastHealthCheckAt = nowIso;

    const cooldownMs = computeBoundedCooldownMs({
      category,
      consecutiveFailures: state.consecutiveFailures,
      retryAfterMs,
      modelScoped,
    });
    if (cooldownMs > 0) {
      const targetUntil = nowMs + cooldownMs;
      if (targetUntil > state.cooldownUntilMs) {
        state.cooldownStartedAt = nowIso;
        state.cooldownUntilMs = targetUntil;
      }
    }
    this.persistState(key, state, nowMs, providerId, model);
  }

  isInCooldown(key: string, nowMs = Date.now()): boolean {
    this.hydrateFromStore();
    const state = this.health.get(key);
    return Boolean(state && state.cooldownUntilMs > nowMs);
  }

  getHealthSnapshot(
    key: string,
    nowMs = Date.now()
  ): {
    successes: number;
    total: number;
    consecutiveFailures: number;
    reliability: number;
    emaLatencyMs: number;
    inCooldown: boolean;
    cooldownUntilMs: number;
    lastSuccessAt: string | null;
    lastFailureAt: string | null;
    lastFailureCategory: GatewayProviderError['details']['category'] | null;
  } {
    this.hydrateFromStore();
    const state = this.health.get(key);
    if (!state) {
      return {
        successes: 0,
        total: 0,
        consecutiveFailures: 0,
        reliability: smoothedReliability(0, 0),
        emaLatencyMs: 1500,
        inCooldown: false,
        cooldownUntilMs: 0,
        lastSuccessAt: null,
        lastFailureAt: null,
        lastFailureCategory: null,
      };
    }
    return {
      successes: state.successes,
      total: state.total,
      consecutiveFailures: state.consecutiveFailures,
      reliability: smoothedReliability(state.successes, state.total),
      emaLatencyMs: state.emaLatencyMs,
      inCooldown: state.cooldownUntilMs > nowMs,
      cooldownUntilMs: state.cooldownUntilMs,
      lastSuccessAt: state.lastSuccessAt,
      lastFailureAt: state.lastFailureAt,
      lastFailureCategory: state.lastFailureCategory,
    };
  }

  canFallback(
    err: GatewayProviderError,
    partialOutputDelivered: boolean
  ): boolean {
    if (partialOutputDelivered) return false;
    return err.details.retryable;
  }

  private scoreCandidate(
    entry: ModelRegistryEntry,
    requiredCapabilities: readonly CapabilityName[],
    preferredProviders: readonly string[]
  ): RankedCandidate {
    const state = this.getState(entry.key);
    const reliability = smoothedReliability(state.successes, state.total);
    const speedScore = 1 - clamp(state.emaLatencyMs / 12000, 0, 1);
    const prefBoost = preferredProviders.includes(entry.providerId) ? 0.1 : 0;
    const verifiedCount = requiredCapabilities.filter(
      cap => entry.capabilities[cap]?.evidence === 'verified'
    ).length;
    const evidenceBoost =
      requiredCapabilities.length > 0
        ? (verifiedCount / requiredCapabilities.length) * 0.1
        : 0;
    const score = Number(
      (
        0.65 * reliability +
        0.15 * speedScore +
        prefBoost +
        evidenceBoost
      ).toFixed(6)
    );
    const reasons = [
      `reliability=${reliability.toFixed(3)}`,
      `speedScore=${speedScore.toFixed(3)}`,
      ...(prefBoost > 0 ? ['preferred_provider=+0.10'] : []),
      ...(evidenceBoost > 0
        ? [`verified_capabilities=+${evidenceBoost.toFixed(3)}`]
        : []),
    ];
    return { entry, score, reasons };
  }

  route(
    registry: ModelCapabilityRegistry,
    request: RoutingRequest
  ): RoutingDecision {
    const nowMs = request.nowMs ?? Date.now();
    const required = request.requiredCapabilities ?? [];
    const preferred = request.preferredProviders ?? [];
    const entries = registry.list();

    if (request.mode === 'manual') {
      const selectedKey = request.selectedModelKey?.trim();
      const selected = selectedKey ? (registry.get(selectedKey) ?? null) : null;
      if (!selected) {
        const missingWarning = selectedKey
          ? `Requested manual model "${selectedKey}" was not found in the capability registry.`
          : 'No manual model key provided.';
        return {
          mode: 'manual',
          selected: null,
          compatible: false,
          incompatibleCapabilities: [...required],
          warnings: [missingWarning],
          reasons: [missingWarning],
          alternatives: [],
          excluded: [],
        };
      }

      const incompatibleCapabilities: CapabilityName[] = [];
      const warnings: string[] = [];

      if (selected.availability === 'unavailable') {
        warnings.push(`Manual model "${selected.key}" is marked unavailable.`);
      }

      for (const cap of required) {
        const flag = selected.capabilities[cap];
        const ok =
          flag &&
          flag.supported === true &&
          (flag.evidence === 'verified' ||
            flag.evidence === 'provider_declared');
        if (!ok) {
          incompatibleCapabilities.push(cap);
          warnings.push(
            `Manual model "${selected.key}" does not satisfy capability "${cap}" (evidence=${flag?.evidence ?? 'unknown'}).`
          );
        }
      }

      if (this.isInCooldown(selected.key, nowMs)) {
        warnings.push(
          `Manual model "${selected.key}" is currently in model-scoped cooldown.`
        );
      }

      const compatible =
        selected.availability !== 'unavailable' &&
        incompatibleCapabilities.length === 0;

      return {
        mode: 'manual',
        selected,
        compatible,
        incompatibleCapabilities,
        warnings,
        reasons: [
          `Manual mode preserves exact requested model "${selected.key}" without override.`,
          ...warnings,
        ],
        alternatives: [],
        excluded: [],
      };
    }

    const eligible: RankedCandidate[] = [];
    const excluded: ExcludedCandidate[] = [];

    for (const entry of entries) {
      if (entry.availability === 'unavailable') {
        excluded.push({
          key: entry.key,
          entry,
          reason: 'Model availability is marked unavailable.',
        });
        continue;
      }

      if (!supportsAll(entry, required)) {
        const missing = required.filter(cap => {
          const flag = entry.capabilities[cap];
          return (
            !flag ||
            flag.supported !== true ||
            (flag.evidence !== 'verified' &&
              flag.evidence !== 'provider_declared')
          );
        });
        excluded.push({
          key: entry.key,
          entry,
          reason: `Lacks verified/declared capabilities: ${missing.join(', ')}.`,
        });
        continue;
      }

      if (this.isInCooldown(entry.key, nowMs)) {
        excluded.push({
          key: entry.key,
          entry,
          reason: 'Model is currently in model-scoped cooldown.',
        });
        continue;
      }

      eligible.push(this.scoreCandidate(entry, required, preferred));
    }

    eligible.sort(
      (a, b) => b.score - a.score || a.entry.key.localeCompare(b.entry.key)
    );

    const top = eligible[0] ?? null;
    if (!top) {
      return {
        mode: request.mode,
        selected: null,
        compatible: false,
        incompatibleCapabilities: [...required],
        warnings: [
          'No eligible models satisfied capability and health constraints.',
        ],
        reasons: ['No eligible candidate models available.'],
        alternatives: [],
        excluded,
      };
    }

    return {
      mode: request.mode,
      selected: top.entry,
      compatible: true,
      incompatibleCapabilities: [],
      warnings: [],
      reasons: [
        `Selected "${top.entry.key}" with score=${top.score.toFixed(6)}.`,
        ...top.reasons,
      ],
      alternatives: eligible.slice(1, 4),
      excluded,
    };
  }
}
