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

import type { CapabilityName, ProviderErrorCategory } from './contract.js';
import {
  isConfirmedSupported,
  type ModelCapabilityIntelligenceService,
  type ModelCapabilityRecord,
  type TaskCategory,
} from './modelIntelligence.js';
import { ExplainableRouter, smoothedReliability } from './router.js';

export type DecisionRoutingMode = 'manual' | 'recommended' | 'automatic';

export const NON_RETRYABLE_CATEGORIES: ReadonlySet<ProviderErrorCategory> =
  new Set([
    'auth',
    'invalid_request',
    'unsupported_feature',
    'cancelled',
    'safety_blocked',
  ]);

const GATEWAY_ROUTING_PROVIDERS = new Set(['gemini', 'nvidia', 'openai']);

export function isGatewayRoutingSupported(providerId?: string): boolean {
  if (!providerId) return false;
  return GATEWAY_ROUTING_PROVIDERS.has(providerId.trim().toLowerCase());
}

export interface DecisionEvaluatorInput {
  promptSummary?: string;
  taskCategory: TaskCategory;
  requiredCapabilities: readonly CapabilityName[];
  candidates: readonly ModelCapabilityRecord[];
}

export interface DecisionEvaluatorOutput {
  preferredModelKey?: string;
  scoreAdjustments?: Record<string, number>;
  rationale?: string;
}

export type DecisionModelEvaluator = (
  input: DecisionEvaluatorInput
) => Promise<DecisionEvaluatorOutput | null>;

export interface DecisionRoutingRequest {
  mode: DecisionRoutingMode;
  selectedModelKey?: string;
  taskCategory?: TaskCategory;
  requiredCapabilities?: readonly CapabilityName[];
  preferredProviders?: readonly string[];
  useDecisionModel?: boolean;
  promptSummary?: string;
  decisionEvaluator?: DecisionModelEvaluator;
  nowMs?: number;
}

export interface DecisionCandidateRank {
  key: string;
  providerId: string;
  modelId: string;
  score: number;
  taskScore: number;
  verificationStatus: ModelCapabilityRecord['verificationStatus'];
  reasons: string[];
}

export interface DecisionExcludedCandidate {
  key: string;
  reason: string;
}

export interface DecisionRoutingOutcome {
  mode: DecisionRoutingMode;
  taskCategory: TaskCategory;
  selected: ModelCapabilityRecord | null;
  selectedKey: string | null;
  substituted: boolean;
  compatible: boolean;
  incompatibleCapabilities: CapabilityName[];
  decisionEngine:
    | 'manual-override'
    | 'heuristic'
    | 'gemini-decision-1'
    | 'heuristic-fallback';
  upstreamBehavior: 'gateway' | 'preserve_upstream';
  warnings: string[];
  reasons: string[];
  evidence: Record<string, unknown>;
  alternatives: DecisionCandidateRank[];
  excluded: DecisionExcludedCandidate[];
}

export interface FallbackEvaluationInput {
  mode: DecisionRoutingMode;
  failedModelKey: string;
  errorCategory: ProviderErrorCategory;
  retryable?: boolean;
  partialOutputDelivered: boolean;
  taskCategory?: TaskCategory;
  requiredCapabilities?: readonly CapabilityName[];
  preferredProviders?: readonly string[];
  nowMs?: number;
}

export interface FallbackEvaluationResult {
  allowFallback: boolean;
  reason: string;
  nextModelKey: string | null;
  alternatives: DecisionCandidateRank[];
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

export class DecisionRoutingService {
  private readonly intelligence: ModelCapabilityIntelligenceService;
  private readonly router: ExplainableRouter;

  constructor(
    intelligence: ModelCapabilityIntelligenceService,
    router: ExplainableRouter = new ExplainableRouter()
  ) {
    this.intelligence = intelligence;
    this.router = router;
  }

  getExplainableRouter(): ExplainableRouter {
    return this.router;
  }

  getIntelligence(): ModelCapabilityIntelligenceService {
    return this.intelligence;
  }

  async route(
    request: DecisionRoutingRequest
  ): Promise<DecisionRoutingOutcome> {
    const nowMs = request.nowMs ?? Date.now();
    const taskCategory = request.taskCategory ?? 'general_chat';
    const required = request.requiredCapabilities ?? [];
    const preferred = request.preferredProviders ?? [];
    const warnings: string[] = [];

    if (request.mode === 'manual') {
      const key = request.selectedModelKey?.trim() || null;
      const selected = key ? this.intelligence.getByKey(key) : null;
      const incompatible: CapabilityName[] = [];

      if (!selected) {
        warnings.push(
          key
            ? `Manual model "${key}" is not registered in local capability intelligence; preserving requested selection.`
            : 'No manual model key supplied.'
        );
      } else {
        if (!isGatewayRoutingSupported(selected.providerId)) {
          warnings.push(
            `Provider "${selected.providerId}" uses upstream execution (preserve_upstream).`
          );
        }
        if (selected.availability === 'unavailable') {
          warnings.push(
            `Manual model "${selected.key}" is marked unavailable.`
          );
        }
        if (this.router.isInCooldown(selected.key, nowMs)) {
          warnings.push(
            `Manual model "${selected.key}" is currently in model-scoped cooldown.`
          );
        }
        for (const cap of required) {
          const ev = selected.capabilities[cap];
          if (!isConfirmedSupported(ev)) {
            incompatible.push(cap);
            warnings.push(
              `Manual model "${selected.key}" has ${ev?.status ?? 'unknown'} capability status for "${cap}".`
            );
          }
        }
      }

      return {
        mode: 'manual',
        taskCategory,
        selected,
        selectedKey: key,
        substituted: false,
        compatible: Boolean(
          selected &&
          selected.availability !== 'unavailable' &&
          incompatible.length === 0
        ),
        incompatibleCapabilities: incompatible,
        decisionEngine: 'manual-override',
        upstreamBehavior:
          selected && !isGatewayRoutingSupported(selected.providerId)
            ? 'preserve_upstream'
            : selected
              ? 'gateway'
              : key && !isGatewayRoutingSupported(key.split(':')[0])
                ? 'preserve_upstream'
                : 'gateway',
        warnings,
        reasons: [
          `Manual mode strictly preserved "${key ?? 'none'}" without substitution.`,
          ...warnings,
        ],
        evidence: {
          preservedExactKey: key,
          verificationStatus: selected?.verificationStatus ?? 'unverified',
        },
        alternatives: [],
        excluded: [],
      };
    }

    const allRecords = this.intelligence.listRecords();
    const eligible: ModelCapabilityRecord[] = [];
    const excluded: DecisionExcludedCandidate[] = [];

    for (const rec of allRecords) {
      if (!isGatewayRoutingSupported(rec.providerId)) {
        excluded.push({
          key: rec.key,
          reason: `preserve_upstream provider (${rec.providerId}) excluded from automatic gateway pool.`,
        });
        continue;
      }
      if (rec.availability === 'unavailable') {
        excluded.push({
          key: rec.key,
          reason: 'Model availability is unavailable.',
        });
        continue;
      }
      if (this.router.isInCooldown(rec.key, nowMs)) {
        excluded.push({
          key: rec.key,
          reason: 'Model is in active model-scoped cooldown.',
        });
        continue;
      }
      const unconfirmed = required.filter(
        cap => !isConfirmedSupported(rec.capabilities[cap])
      );
      if (unconfirmed.length > 0) {
        excluded.push({
          key: rec.key,
          reason: `Lacks confirmed (verified/provider_declared) support for: ${unconfirmed.join(', ')}.`,
        });
        continue;
      }
      eligible.push(rec);
    }

    let decisionEngine: DecisionRoutingOutcome['decisionEngine'] = 'heuristic';
    let evaluatorOutput: DecisionEvaluatorOutput | null = null;
    if (request.useDecisionModel) {
      if (typeof request.decisionEvaluator === 'function') {
        try {
          evaluatorOutput = await request.decisionEvaluator({
            promptSummary: request.promptSummary,
            taskCategory,
            requiredCapabilities: required,
            candidates: eligible,
          });
          if (evaluatorOutput) {
            decisionEngine = 'gemini-decision-1';
          } else {
            decisionEngine = 'heuristic-fallback';
            warnings.push(
              'Decision evaluator returned empty output; fell back to deterministic heuristic routing.'
            );
          }
        } catch (err) {
          decisionEngine = 'heuristic-fallback';
          warnings.push(
            `Decision evaluator failed (${err instanceof Error ? err.message : String(err)}); fell back to deterministic heuristic routing.`
          );
        }
      } else {
        decisionEngine = 'heuristic-fallback';
        warnings.push(
          'gemini-decision-1 evaluator is not configured in offline mode; using deterministic heuristic routing.'
        );
      }
    }

    const baseRegistry = this.intelligence.toRegistry();
    const routerDecision = this.router.route(baseRegistry, {
      mode: request.mode,
      requiredCapabilities: required,
      preferredProviders: preferred,
      nowMs,
    });

    const ranked: DecisionCandidateRank[] = eligible.map(rec => {
      const reliability = smoothedReliability(0, 0);
      const taskScore = rec.taskScores[taskCategory]?.score ?? 0;
      const verifiedCaps = required.filter(
        cap => rec.capabilities[cap]?.status === 'verified'
      ).length;
      const verifiedBoost =
        required.length > 0 ? (verifiedCaps / required.length) * 0.1 : 0;
      const prefBoost = preferred.includes(rec.providerId) ? 0.08 : 0;
      const routerEntryBonus =
        routerDecision.selected?.key === rec.key ? 0.02 : 0;
      const decisionBoost =
        evaluatorOutput?.preferredModelKey === rec.key
          ? 0.25
          : clamp(
              evaluatorOutput?.scoreAdjustments?.[rec.key] ?? 0,
              -0.25,
              0.25
            );

      const score = Number(
        (
          0.45 * reliability +
          0.3 * (taskScore / 100) +
          0.1 * 0.875 +
          verifiedBoost +
          prefBoost +
          routerEntryBonus +
          decisionBoost
        ).toFixed(6)
      );

      const reasons = [
        `task(${taskCategory})=${taskScore}`,
        ...(verifiedBoost > 0 ? [`verified=+${verifiedBoost.toFixed(3)}`] : []),
        ...(prefBoost > 0 ? ['preferred=+0.080'] : []),
        ...(decisionBoost !== 0
          ? [
              `decision_eval=${decisionBoost >= 0 ? '+' : ''}${decisionBoost.toFixed(3)}`,
            ]
          : []),
      ];

      return {
        key: rec.key,
        providerId: rec.providerId,
        modelId: rec.modelId,
        score,
        taskScore,
        verificationStatus: rec.verificationStatus,
        reasons,
      };
    });

    ranked.sort((a, b) => b.score - a.score || a.key.localeCompare(b.key));
    const winnerRank = ranked[0] ?? null;
    const winner = winnerRank
      ? this.intelligence.getByKey(winnerRank.key)
      : null;

    if (!winner) {
      return {
        mode: request.mode,
        taskCategory,
        selected: null,
        selectedKey: null,
        substituted: false,
        compatible: false,
        incompatibleCapabilities: [...required],
        decisionEngine,
        upstreamBehavior: 'gateway',
        warnings: [
          ...warnings,
          'No eligible healthy gateway model satisfied capability requirements.',
        ],
        reasons: [
          'All candidates were excluded by capability, health, or provider policy.',
        ],
        evidence: {
          eligibleCount: 0,
          excludedCount: excluded.length,
        },
        alternatives: [],
        excluded,
      };
    }

    const substituted =
      request.mode === 'automatic' &&
      Boolean(
        request.selectedModelKey &&
        request.selectedModelKey.trim() !== winner.key
      );

    return {
      mode: request.mode,
      taskCategory,
      selected: winner,
      selectedKey: winner.key,
      substituted,
      compatible: true,
      incompatibleCapabilities: [],
      decisionEngine,
      upstreamBehavior: 'gateway',
      warnings,
      reasons: [
        `${request.mode === 'recommended' ? 'Recommended' : 'Selected'} "${winner.key}" (score=${winnerRank.score}) via ${decisionEngine}.`,
        ...(evaluatorOutput?.rationale ? [evaluatorOutput.rationale] : []),
      ],
      evidence: {
        winnerScore: winnerRank.score,
        verificationStatus: winner.verificationStatus,
        decisionEngine,
      },
      alternatives: ranked.slice(1, 5),
      excluded,
    };
  }

  async evaluateFallback(
    input: FallbackEvaluationInput
  ): Promise<FallbackEvaluationResult> {
    if (input.partialOutputDelivered) {
      return {
        allowFallback: false,
        reason: 'partial_output_already_delivered',
        nextModelKey: null,
        alternatives: [],
      };
    }
    if (input.mode === 'manual') {
      return {
        allowFallback: false,
        reason: 'manual_mode_never_substitutes',
        nextModelKey: null,
        alternatives: [],
      };
    }
    if (NON_RETRYABLE_CATEGORIES.has(input.errorCategory)) {
      return {
        allowFallback: false,
        reason: `non_retryable_category:${input.errorCategory}`,
        nextModelKey: null,
        alternatives: [],
      };
    }
    if (input.retryable === false) {
      return {
        allowFallback: false,
        reason: 'error_marked_non_retryable',
        nextModelKey: null,
        alternatives: [],
      };
    }

    const routed = await this.route({
      mode: 'automatic',
      taskCategory: input.taskCategory,
      requiredCapabilities: input.requiredCapabilities,
      preferredProviders: input.preferredProviders,
      nowMs: input.nowMs,
    });

    const allRanked: DecisionCandidateRank[] = [
      ...(routed.selected && routed.selectedKey
        ? [
            {
              key: routed.selectedKey,
              providerId: routed.selected.providerId,
              modelId: routed.selected.modelId,
              score: Number(routed.evidence.winnerScore ?? 0),
              taskScore:
                routed.selected.taskScores[routed.taskCategory]?.score ?? 0,
              verificationStatus: routed.selected.verificationStatus,
              reasons: routed.reasons,
            },
          ]
        : []),
      ...routed.alternatives,
    ].filter(c => c.key !== input.failedModelKey);

    const next = allRanked[0] ?? null;
    if (!next) {
      return {
        allowFallback: false,
        reason: 'no_healthy_fallback_candidate',
        nextModelKey: null,
        alternatives: [],
      };
    }

    return {
      allowFallback: true,
      reason: `eligible_fallback_after_${input.errorCategory}`,
      nextModelKey: next.key,
      alternatives: allRanked,
    };
  }
}
