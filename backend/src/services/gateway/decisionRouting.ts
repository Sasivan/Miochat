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
  type ModelCapabilityIntelligenceService,
  type ModelCapabilityRecord,
  type TaskCategory,
} from './modelIntelligence.js';
import { ExplainableRouter } from './router.js';
import { evaluateCapability } from './capabilityContract.js';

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

export function isGatewayRoutingSupported(providerId?: string): boolean {
  return Boolean(providerId && providerId.trim().length > 0);
}

export interface TaskPlanContext {
  hasImages?: boolean;
  hasAudio?: boolean;
  hasVideo?: boolean;
  attachmentCount?: number;
}

export type TaskIntentLabel =
  | 'small_talk'
  | 'simple_factual'
  | 'complex_reasoning'
  | 'coding'
  | 'debugging'
  | 'image_analysis'
  | 'image_generation'
  | 'audio'
  | 'video'
  | 'research_synthesis'
  | 'tool_using'
  | 'structured_output'
  | 'planning'
  | 'creative_writing'
  | 'long_context'
  | 'general_chat';

export interface TaskPlan {
  taskCategory: TaskCategory;
  intent: TaskIntentLabel;
  secondaryCategories: TaskCategory[];
  requiredCapabilities: CapabilityName[];
  recommendedMode: DecisionRoutingMode;
  suggestFusion: boolean;
  suggestSupervisor: boolean;
  complexity: 'simple' | 'moderate' | 'complex';
  rationale: string[];
  neverOverridesUserChoice: true;
}

const SMALL_TALK_RE =
  /^(hi|hello|hey|yo|good (morning|afternoon|evening)|thanks|thank you|ok|okay|cool|great|bye|goodbye|how are you)[!?. ]*$/i;
const SIMPLE_FACTUAL_RE =
  /^(what is|what's|who is|who's|when (is|was|did)|where is|capital of|define |how many )\b[^.;\n]{1,90}\??$/i;

export function planTask(prompt: string, context?: TaskPlanContext): TaskPlan {
  const clean = prompt.trim();
  const lower = clean.toLowerCase();
  const requiredCapabilities = new Set<CapabilityName>(['text']);
  const detectedCategories = new Set<TaskCategory>();
  const rationale: string[] = [];

  const hasVisionSignal =
    Boolean(context?.hasImages) ||
    /\b(image|screenshot|diagram|photo|ocr|chart|picture|visual|this pic|attached image)\b/i.test(
      lower
    );
  const hasImageGenSignal =
    /\b(generate (an? )?(image|picture|photo|illustration|icon|logo|poster)|draw (an? )?|create (an? )?(image|illustration|artwork|logo|diagram image)|render (an? )?(image|photo))\b/i.test(
      lower
    );
  const hasAudioSignal =
    Boolean(context?.hasAudio) ||
    /\b(audio|transcribe|voice|speech|podcast|whisper|tts|stt|recording)\b/i.test(
      lower
    );
  const hasVideoSignal =
    Boolean(context?.hasVideo) ||
    /\b(video|mp4|mov|webm|frame[- ]by[- ]frame|watch this clip|analyze this video)\b/i.test(
      lower
    );
  const hasDebugSignal =
    /\b(debug|stack ?trace|exception|bug|segfault|traceback|error:|fix this code|not working)\b/i.test(
      lower
    );
  const hasCodingSignal =
    /\b(code|typescript|javascript|python|rust|go|java|c\+\+|html|css|animation|pygame|manim|matplotlib|refactor|implement|function(?!\s+calling\b)|class|sql|regex|unit test|script|recreate it as)\b/i.test(
      lower
    );
  const hasMathSignal =
    /\b(integral|derivative|theorem|proof|equation|matrix|probability|calculate|algebra|calculus)\b/i.test(
      lower
    );
  const hasResearchSignal =
    /\b(research|literature|compare sources|synthesize findings|citations|evidence|trade-?offs)\b/i.test(
      lower
    );
  const hasStructuredSignal =
    /\b(json|schema|structured output|yaml|extract fields|zod)\b/i.test(lower);
  const hasToolSignal =
    /\b(call tool|function calling|mcp|agent tool|use (a|the) tool)\b/i.test(
      lower
    );
  const hasPlanningSignal =
    /\b(plan|roadmap|decompose|task breakdown|milestones|step-by-step plan|architecture plan)\b/i.test(
      lower
    );
  const hasCreativeSignal =
    /\b(story|poem|essay|narrative|creative|screenplay|rewrite tone)\b/i.test(
      lower
    );
  const hasReasoningSignal =
    /\b(analyze|analyse|architecture|why|reason|step by step|security audit|evaluate|compare|critique)\b/i.test(
      lower
    );

  if (hasVisionSignal && !hasImageGenSignal) {
    requiredCapabilities.add('vision');
    detectedCategories.add('vision_multimodal');
    rationale.push(
      context?.hasImages
        ? 'Image attachment present; vision capability required.'
        : 'Detected visual / multimodal inspection intent.'
    );
  }
  if (hasImageGenSignal) {
    detectedCategories.add('vision_multimodal');
    rationale.push('Detected image generation intent.');
  }
  if (hasVideoSignal) {
    requiredCapabilities.add('video_in');
    detectedCategories.add('vision_multimodal');
    rationale.push(
      context?.hasVideo
        ? 'Video attachment present; video understanding capability required.'
        : 'Detected video understanding intent.'
    );
  }
  if (hasAudioSignal) {
    requiredCapabilities.add('audio_in');
    detectedCategories.add('audio');
    rationale.push(
      context?.hasAudio
        ? 'Audio attachment present; audio input capability required.'
        : 'Detected audio / speech task intent.'
    );
  }
  if (hasDebugSignal) {
    requiredCapabilities.add('coding');
    detectedCategories.add('debugging');
    rationale.push('Detected debugging / error-analysis intent.');
  } else if (hasCodingSignal) {
    requiredCapabilities.add('coding');
    detectedCategories.add('coding');
    rationale.push('Detected software engineering / code-generation intent.');
  }
  if (hasMathSignal) {
    requiredCapabilities.add('reasoning');
    detectedCategories.add('mathematics');
    rationale.push('Detected mathematical / quantitative reasoning intent.');
  }
  if (hasResearchSignal) {
    requiredCapabilities.add('reasoning');
    detectedCategories.add('research');
    rationale.push('Detected multi-source research / comparison intent.');
  }
  if (hasStructuredSignal) {
    requiredCapabilities.add('structured_output');
    detectedCategories.add('structured_output');
    rationale.push('Detected structured output / schema constraint intent.');
  }
  if (hasToolSignal) {
    requiredCapabilities.add('tools');
    detectedCategories.add('tool_calling');
    rationale.push('Detected tool-calling execution intent.');
  }
  if (hasPlanningSignal) {
    requiredCapabilities.add('reasoning');
    detectedCategories.add('reasoning');
    rationale.push('Detected planning / task-decomposition intent.');
  }
  if (hasCreativeSignal) {
    detectedCategories.add('creative_writing');
    rationale.push('Detected creative writing intent.');
  }
  if (hasReasoningSignal) {
    requiredCapabilities.add('reasoning');
    detectedCategories.add('reasoning');
    rationale.push('Detected multi-step reasoning intent.');
  }
  if (clean.length > 6000) {
    detectedCategories.add('long_context');
    rationale.push('Prompt length exceeds 6000 chars; favoring long context.');
  }

  let taskCategory: TaskCategory = 'general_chat';
  let intent: TaskIntentLabel = 'general_chat';

  if (
    detectedCategories.size === 0 &&
    !context?.hasImages &&
    !context?.hasAudio &&
    !context?.hasVideo &&
    SMALL_TALK_RE.test(clean)
  ) {
    taskCategory = 'general_chat';
    intent = 'small_talk';
    rationale.push('Detected lightweight small talk; keep routing fast.');
  } else if (
    detectedCategories.size === 0 &&
    !context?.hasImages &&
    !context?.hasAudio &&
    !context?.hasVideo &&
    SIMPLE_FACTUAL_RE.test(clean)
  ) {
    taskCategory = 'general_chat';
    intent = 'simple_factual';
    rationale.push(
      'Detected simple factual question; avoid heavy supervision.'
    );
  } else if (hasImageGenSignal && !context?.hasImages) {
    taskCategory = 'vision_multimodal';
    intent = 'image_generation';
  } else if (hasVisionSignal) {
    taskCategory = 'vision_multimodal';
    intent = hasVideoSignal ? 'video' : 'image_analysis';
  } else if (hasVideoSignal) {
    taskCategory = 'vision_multimodal';
    intent = 'video';
  } else if (hasAudioSignal) {
    taskCategory = 'audio';
    intent = 'audio';
  } else if (hasDebugSignal) {
    taskCategory = 'debugging';
    intent = 'debugging';
  } else if (hasCodingSignal) {
    taskCategory = 'coding';
    intent = 'coding';
  } else if (hasMathSignal) {
    taskCategory = 'mathematics';
    intent = 'complex_reasoning';
  } else if (hasResearchSignal) {
    taskCategory = 'research';
    intent = 'research_synthesis';
  } else if (hasStructuredSignal) {
    taskCategory = 'structured_output';
    intent = 'structured_output';
  } else if (hasToolSignal) {
    taskCategory = 'tool_calling';
    intent = 'tool_using';
  } else if (hasPlanningSignal) {
    taskCategory = 'reasoning';
    intent = 'planning';
  } else if (hasCreativeSignal) {
    taskCategory = 'creative_writing';
    intent = 'creative_writing';
  } else if (hasReasoningSignal) {
    taskCategory = 'reasoning';
    intent = 'complex_reasoning';
  } else if (clean.length > 6000) {
    taskCategory = 'long_context';
    intent = 'long_context';
  } else {
    rationale.push('Defaulted to general_chat task profile.');
  }

  const secondaryCategories = [...detectedCategories].filter(
    c => c !== taskCategory
  );

  const isMultiCapability = requiredCapabilities.size >= 3;
  const complexity: TaskPlan['complexity'] =
    intent === 'small_talk' || intent === 'simple_factual'
      ? 'simple'
      : clean.length > 2000 ||
          isMultiCapability ||
          taskCategory === 'research' ||
          taskCategory === 'debugging' ||
          taskCategory === 'reasoning' ||
          taskCategory === 'mathematics' ||
          (taskCategory === 'vision_multimodal' && hasCodingSignal)
        ? 'complex'
        : clean.length > 400 ||
            taskCategory === 'coding' ||
            taskCategory === 'structured_output' ||
            taskCategory === 'vision_multimodal' ||
            requiredCapabilities.size > 1
          ? 'moderate'
          : 'simple';

  const suggestSupervisor =
    complexity === 'complex' &&
    intent !== 'small_talk' &&
    intent !== 'simple_factual';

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
    intent,
    secondaryCategories,
    requiredCapabilities: [...requiredCapabilities],
    recommendedMode,
    suggestFusion,
    suggestSupervisor,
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

  plan(prompt: string, context?: TaskPlanContext): TaskPlan {
    return planTask(prompt, context);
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
          const evaluated = evaluateCapability(
            {
              providerId: selected.providerId,
              modelId: selected.modelId,
              evidenceFlags: {
                [cap]: ev
                  ? {
                      supported: ev.supported,
                      evidence: ev.status,
                      notes: ev.provenance,
                    }
                  : undefined,
              },
            },
            cap
          );
          if (evaluated.state !== 'SUPPORTED') {
            incompatible.push(cap);
            warnings.push(
              `Manual model "${selected.key}" has ${evaluated.state} capability status for "${cap}".`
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
      const providerAllowed = allowedSet
        ? allowedSet.has(pidLower)
        : request.includeAllRegisteredProviders === false
          ? isGatewayRoutingSupported(pidLower)
          : true;
      if (!providerAllowed) {
        excluded.push({
          key: rec.key,
          reason: `Provider (${rec.providerId}) excluded by allowedProviders filter.`,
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
      const unconfirmed = required.filter(cap => {
        const ev = rec.capabilities[cap];
        const evaluated = evaluateCapability(
          {
            providerId: rec.providerId,
            modelId: rec.modelId,
            evidenceFlags: {
              [cap]: ev
                ? {
                    supported: ev.supported,
                    evidence: ev.status,
                    notes: ev.provenance,
                  }
                : undefined,
            },
          },
          cap
        );
        return evaluated.state !== 'SUPPORTED';
      });
      if (unconfirmed.length > 0) {
        excluded.push({
          key: rec.key,
          reason: `Lacks SUPPORTED capability evidence for: ${unconfirmed.join(', ')}.`,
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

    const substituted = Boolean(
      request.selectedModelKey && request.selectedModelKey.trim() !== winner.key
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
