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
import { ExplainableRouter } from './router.js';

export type DecisionRoutingMode =
  | 'manual'
  | 'recommended'
  | 'automatic'
  | 'task-based'
  | 'capability-based'
  | 'cost-aware'
  | 'reliability-aware';

export const ALL_DECISION_ROUTING_MODES: readonly DecisionRoutingMode[] = [
  'manual',
  'recommended',
  'automatic',
  'task-based',
  'capability-based',
  'cost-aware',
  'reliability-aware',
] as const;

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

export interface TaskPlan {
  taskCategory: TaskCategory;
  requiredCapabilities: CapabilityName[];
  recommendedMode: DecisionRoutingMode;
  suggestFusion: boolean;
  complexity: 'simple' | 'moderate' | 'complex';
  rationale: string[];
  neverOverridesUserChoice: true;
}

export function planTask(prompt: string): TaskPlan {
  const clean = prompt.trim();
  const lower = clean.toLowerCase();
  const requiredCapabilities = new Set<CapabilityName>(['text']);
  const rationale: string[] = [];
  let taskCategory: TaskCategory = 'general_chat';

  if (
    /\b(debug|stack ?trace|exception|bug|segfault|traceback|error:|fix this code)\b/i.test(
      lower
    )
  ) {
    taskCategory = 'debugging';
    requiredCapabilities.add('coding');
    rationale.push('Detected debugging / error-analysis intent.');
  } else if (
    /\b(code|typescript|javascript|python|rust|refactor|implement|function|class|sql|regex|unit test)\b/i.test(
      lower
    )
  ) {
    taskCategory = 'coding';
    requiredCapabilities.add('coding');
    rationale.push('Detected software engineering / code-generation intent.');
  } else if (
    /\b(integral|derivative|theorem|proof|equation|matrix|probability|calculate|algebra|calculus)\b/i.test(
      lower
    )
  ) {
    taskCategory = 'mathematics';
    requiredCapabilities.add('reasoning');
    rationale.push('Detected mathematical / quantitative reasoning intent.');
  } else if (
    /\b(research|literature|compare sources|synthesize findings|citations|evidence|trade-?offs)\b/i.test(
      lower
    )
  ) {
    taskCategory = 'research';
    requiredCapabilities.add('reasoning');
    rationale.push('Detected multi-source research / comparison intent.');
  } else if (
    /\b(image|screenshot|diagram|photo|ocr|chart|picture|visual)\b/i.test(lower)
  ) {
    taskCategory = 'vision_multimodal';
    requiredCapabilities.add('vision');
    rationale.push('Detected visual / multimodal inspection intent.');
  } else if (
    /\b(audio|transcribe|voice|speech|podcast|whisper|tts|stt)\b/i.test(lower)
  ) {
    taskCategory = 'audio';
    rationale.push('Detected audio / speech task intent.');
  } else if (
    /\b(json|schema|structured output|yaml|extract fields|zod)\b/i.test(lower)
  ) {
    taskCategory = 'structured_output';
    requiredCapabilities.add('structured_output');
    rationale.push('Detected structured output / schema constraint intent.');
  } else if (/\b(call tool|function calling|mcp|agent tool)\b/i.test(lower)) {
    taskCategory = 'tool_calling';
    requiredCapabilities.add('tools');
    rationale.push('Detected tool-calling execution intent.');
  } else if (
    /\b(story|poem|essay|narrative|creative|screenplay|rewrite tone)\b/i.test(
      lower
    )
  ) {
    taskCategory = 'creative_writing';
    rationale.push('Detected creative writing intent.');
  } else if (
    /\b(analyze|architecture|why|reason|step by step|security audit|evaluate)\b/i.test(
      lower
    )
  ) {
    taskCategory = 'reasoning';
    requiredCapabilities.add('reasoning');
    rationale.push('Detected multi-step reasoning intent.');
  } else if (clean.length > 6000) {
    taskCategory = 'long_context';
    rationale.push('Prompt length exceeds 6000 chars; favoring long context.');
  } else {
    rationale.push('Defaulted to general_chat task profile.');
  }

  const complexity: TaskPlan['complexity'] =
    clean.length > 2000 ||
    taskCategory === 'research' ||
    taskCategory === 'debugging' ||
    taskCategory === 'reasoning' ||
    taskCategory === 'mathematics'
      ? 'complex'
      : clean.length > 400 ||
          taskCategory === 'coding' ||
          taskCategory === 'structured_output'
        ? 'moderate'
        : 'simple';

  const suggestFusion =
    complexity === 'complex' &&
    /\b(compare|debate|critique|audit|architecture|consensus|trade-?offs|second opinion|verify)\b/i.test(
      lower
    );

  if (suggestFusion) {
    rationale.push(
      'Multi-model Fusion may add value via independent proposals and contradiction checks (requires explicit user opt-in).'
    );
  }

  const recommendedMode: DecisionRoutingMode =
    taskCategory === 'general_chat' && complexity === 'simple'
      ? 'cost-aware'
      : requiredCapabilities.size > 1
        ? 'capability-based'
        : 'task-based';

  return {
    taskCategory,
    requiredCapabilities: [...requiredCapabilities],
    recommendedMode,
    suggestFusion,
    complexity,
    rationale,
    neverOverridesUserChoice: true,
  };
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
  allowedProviders?: readonly string[];
  includeAllRegisteredProviders?: boolean;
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
  reliability: number;
  emaLatencyMs: number;
  pricingTier: ModelCapabilityRecord['pricing']['tier'];
  verificationStatus: ModelCapabilityRecord['verificationStatus'];
  evidenceSource: string;
  reasons: string[];
}

export interface DecisionExcludedCandidate {
  key: string;
  reason: string;
}

export interface DecisionRoutingOutcome {
  mode: DecisionRoutingMode;
  policy: string;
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
  allowedProviders?: readonly string[];
  includeAllRegisteredProviders?: boolean;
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

function pricingPreferenceScore(
  tier: ModelCapabilityRecord['pricing']['tier']
): number {
  switch (tier) {
    case 'local':
      return 1.0;
    case 'free_hosted':
      return 0.9;
    case 'open_weight':
      return 0.7;
    case 'free_trial':
      return 0.55;
    case 'unknown':
      return 0.35;
    case 'paid':
      return 0.15;
  }
}

function describePolicy(mode: DecisionRoutingMode): string {
  switch (mode) {
    case 'manual':
      return 'Exact user-selected model preserved without substitution.';
    case 'task-based':
      return 'Weights task profile score highest with live reliability tie-breaking.';
    case 'capability-based':
      return 'Prioritizes verified and declared capability evidence coverage.';
    case 'cost-aware':
      return 'Prioritizes local and recurring free-tier providers before trial/paid (unknown never assumed free).';
    case 'reliability-aware':
      return 'Weights observed runtime reliability and latency health snapshots highest.';
    case 'recommended':
      return 'Balances reliability, task fit, and verification without overriding user choice.';
    case 'automatic':
      return 'Selects top healthy eligible candidate by combined task, capability, and reliability score.';
  }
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

  plan(prompt: string): TaskPlan {
    return planTask(prompt);
  }

  async route(
    request: DecisionRoutingRequest
  ): Promise<DecisionRoutingOutcome> {
    const nowMs = request.nowMs ?? Date.now();
    const taskCategory = request.taskCategory ?? 'general_chat';
    const required = request.requiredCapabilities ?? [];
    const preferred = request.preferredProviders ?? [];
    const allowedSet = request.allowedProviders?.length
      ? new Set(request.allowedProviders.map(p => p.trim().toLowerCase()))
      : null;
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
        policy: describePolicy('manual'),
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
          pricingTier: selected?.pricing.tier ?? 'unknown',
          missingMeasurements:
            selected?.taskScores[taskCategory]?.missingMeasurements ?? [],
        },
        alternatives: [],
        excluded: [],
      };
    }

    const allRecords = this.intelligence.listRecords();
    const eligible: ModelCapabilityRecord[] = [];
    const excluded: DecisionExcludedCandidate[] = [];

    for (const rec of allRecords) {
      const pidLower = rec.providerId.trim().toLowerCase();
      const providerAllowed = request.includeAllRegisteredProviders
        ? true
        : allowedSet
          ? allowedSet.has(pidLower)
          : isGatewayRoutingSupported(pidLower);
      if (!providerAllowed) {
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
      const health = this.router.getHealthSnapshot(rec.key, nowMs);
      const reliability = health.reliability;
      const speedScore = 1 - clamp(health.emaLatencyMs / 12000, 0, 1);
      const taskEntry = rec.taskScores[taskCategory];
      const taskScore = taskEntry?.score ?? 0;
      const taskNorm = taskScore / 100;
      const verifiedCaps = required.filter(
        cap => rec.capabilities[cap]?.status === 'verified'
      ).length;
      const capCoverage =
        required.length > 0 ? verifiedCaps / required.length : 0;
      const verifiedBoost = capCoverage * 0.1;
      const prefBoost = preferred.includes(rec.providerId) ? 0.08 : 0;
      const routerEntryBonus =
        routerDecision.selected?.key === rec.key ? 0.02 : 0;
      const costNorm = pricingPreferenceScore(rec.pricing.tier);
      const decisionBoost =
        evaluatorOutput?.preferredModelKey === rec.key
          ? 0.25
          : clamp(
              evaluatorOutput?.scoreAdjustments?.[rec.key] ?? 0,
              -0.25,
              0.25
            );

      let baseScore: number;
      switch (request.mode) {
        case 'task-based':
          baseScore = 0.55 * taskNorm + 0.25 * reliability + 0.1 * speedScore;
          break;
        case 'capability-based':
          baseScore = 0.4 * capCoverage + 0.35 * taskNorm + 0.2 * reliability;
          break;
        case 'cost-aware':
          baseScore = 0.5 * costNorm + 0.25 * taskNorm + 0.2 * reliability;
          break;
        case 'reliability-aware':
          baseScore = 0.6 * reliability + 0.2 * speedScore + 0.15 * taskNorm;
          break;
        default:
          baseScore = 0.45 * reliability + 0.3 * taskNorm + 0.1 * speedScore;
          break;
      }

      const score = Number(
        (
          baseScore +
          verifiedBoost +
          prefBoost +
          routerEntryBonus +
          decisionBoost
        ).toFixed(6)
      );

      const reasons = [
        `mode=${request.mode}`,
        `task(${taskCategory})=${taskScore}`,
        `reliability=${reliability.toFixed(3)}(n=${health.total})`,
        `pricing=${rec.pricing.tier}`,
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
        reliability: Number(reliability.toFixed(3)),
        emaLatencyMs: Math.round(health.emaLatencyMs),
        pricingTier: rec.pricing.tier,
        verificationStatus: rec.verificationStatus,
        evidenceSource: taskEntry?.evidenceSource ?? 'unmeasured',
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
        policy: describePolicy(request.mode),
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
      policy: describePolicy(request.mode),
      taskCategory,
      selected: winner,
      selectedKey: winner.key,
      substituted,
      compatible: true,
      incompatibleCapabilities: [],
      decisionEngine,
      upstreamBehavior: isGatewayRoutingSupported(winner.providerId)
        ? 'gateway'
        : 'preserve_upstream',
      warnings,
      reasons: [
        `${request.mode === 'recommended' ? 'Recommended' : 'Selected'} "${winner.key}" (score=${winnerRank.score}) via ${decisionEngine}.`,
        ...(evaluatorOutput?.rationale ? [evaluatorOutput.rationale] : []),
      ],
      evidence: {
        winnerScore: winnerRank.score,
        verificationStatus: winner.verificationStatus,
        pricingTier: winner.pricing.tier,
        evidenceSource: winnerRank.evidenceSource,
        reliability: winnerRank.reliability,
        decisionEngine,
        missingMeasurements:
          winner.taskScores[taskCategory]?.missingMeasurements ?? [],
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
      allowedProviders: input.allowedProviders,
      includeAllRegisteredProviders: input.includeAllRegisteredProviders,
      nowMs: input.nowMs,
    });

    const winnerHealth =
      routed.selectedKey !== null
        ? this.router.getHealthSnapshot(routed.selectedKey, input.nowMs)
        : null;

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
              reliability: Number((winnerHealth?.reliability ?? 0).toFixed(3)),
              emaLatencyMs: Math.round(winnerHealth?.emaLatencyMs ?? 1500),
              pricingTier: routed.selected.pricing.tier,
              verificationStatus: routed.selected.verificationStatus,
              evidenceSource:
                routed.selected.taskScores[routed.taskCategory]
                  ?.evidenceSource ?? 'unmeasured',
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
