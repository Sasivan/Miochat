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
  emaLatencyMs: number;
  cooldownUntilMs: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

export function smoothedReliability(successes: number, total: number): number {
  return (successes + 0.92 * 4) / (total + 4);
}

export class ExplainableRouter {
  private readonly health = new Map<string, ModelHealthState>();

  private getState(key: string): ModelHealthState {
    let state = this.health.get(key);
    if (!state) {
      state = {
        successes: 0,
        total: 0,
        emaLatencyMs: 1500,
        cooldownUntilMs: 0,
      };
      this.health.set(key, state);
    }
    return state;
  }

  recordSuccess(key: string, latencyMs: number): void {
    const state = this.getState(key);
    state.successes += 1;
    state.total += 1;
    state.cooldownUntilMs = 0;
    const boundedLatency = Math.max(0, latencyMs);
    state.emaLatencyMs = 0.6 * state.emaLatencyMs + 0.4 * boundedLatency;
  }

  recordFailure(
    key: string,
    err: GatewayProviderError,
    nowMs = Date.now()
  ): void {
    const state = this.getState(key);
    state.total += 1;
    const { category, modelScoped, retryAfterMs } = err.details;
    if (category === 'rate_limit' || (category === 'quota' && modelScoped)) {
      const durationMs = clamp(retryAfterMs ?? 15000, 5000, 3600000);
      state.cooldownUntilMs = Math.max(
        state.cooldownUntilMs,
        nowMs + durationMs
      );
    } else if (
      category === 'timeout' ||
      (category === 'server' && modelScoped)
    ) {
      state.cooldownUntilMs = Math.max(state.cooldownUntilMs, nowMs + 10000);
    }
  }

  isInCooldown(key: string, nowMs = Date.now()): boolean {
    const state = this.health.get(key);
    return Boolean(state && state.cooldownUntilMs > nowMs);
  }

  getHealthSnapshot(
    key: string,
    nowMs = Date.now()
  ): {
    successes: number;
    total: number;
    reliability: number;
    emaLatencyMs: number;
    inCooldown: boolean;
    cooldownUntilMs: number;
  } {
    const state = this.health.get(key);
    if (!state) {
      return {
        successes: 0,
        total: 0,
        reliability: smoothedReliability(0, 0),
        emaLatencyMs: 1500,
        inCooldown: false,
        cooldownUntilMs: 0,
      };
    }
    return {
      successes: state.successes,
      total: state.total,
      reliability: smoothedReliability(state.successes, state.total),
      emaLatencyMs: state.emaLatencyMs,
      inCooldown: state.cooldownUntilMs > nowMs,
      cooldownUntilMs: state.cooldownUntilMs,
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
