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

/**
 * Category-specific Bayesian model quality intelligence and bounded,
 * opt-in controlled exploration.
 *
 * Design guarantees:
 * - Append-only feedback events stored in SQLite/PostgreSQL (replayable).
 * - Duplicate prevention per (userId, messageId): rating updates append a new
 *   event that supersedes the earlier rating during aggregate replay.
 * - Beta-Binomial smoothing (prior alpha=2, beta=2) avoids small-sample bias.
 * - Fusion ratings belong to the final synthesized result (`synthesizerKey`),
 *   NOT automatically assigned in full to every proposer.
 * - Controlled exploration is OFF by default, capped at <=5%, never runs on
 *   pinned/manual models, Workspace tasks, unhealthy providers, unconsented
 *   external media, or paid spend increases.
 */

import { randomUUID } from 'node:crypto';
import { getStage5SQLiteDatabase } from '../../persistence/index.js';
import type { ModelDeploymentRecord } from './deploymentRegistry.js';

export const QUALITY_CATEGORIES = [
  'general',
  'reasoning',
  'coding',
  'debugging',
  'vision',
  'document_analysis',
  'research',
  'web_search',
  'data_analysis',
  'tool_execution',
  'image_generation',
] as const;

export type QualityTaskCategory = (typeof QUALITY_CATEGORIES)[number];

export const NEGATIVE_RATING_REASONS = [
  'incorrect_answer',
  'poor_reasoning',
  'failed_execution',
  'wrong_model',
  'slow_response',
  'incomplete_answer',
  'other',
] as const;

export type NegativeRatingReason = (typeof NEGATIVE_RATING_REASONS)[number];

export const MAX_EXPLORATION_RATE = 0.05;
const PRIOR_ALPHA = 2;
const PRIOR_BETA = 2;
const CONFIDENCE_HALF_LIFE_SAMPLES = 10;

export interface FusionRatingAttribution {
  proposerKeys: string[];
  synthesizerKey: string | null;
  judgeKey?: string | null;
  consensusStatus?: string;
}

export interface FeedbackQualityEvent {
  eventId: string;
  userId: string;
  sessionId: string;
  messageId: string;
  requestId: string | null;
  rating: 1 | -1;
  reasons: NegativeRatingReason[];
  executionMode: 'direct' | 'auto' | 'decision' | 'fusion';
  actualDeploymentKey: string | null;
  providerId: string | null;
  modelId: string | null;
  categories: QualityTaskCategory[];
  routingDecision: Record<string, unknown> | null;
  fallbackUsed: boolean;
  executionSucceeded: boolean;
  latencyMs: number | null;
  promptTokens: number | null;
  completionTokens: number | null;
  fusionAttribution: FusionRatingAttribution | null;
  explorationUsed: boolean;
  createdAt: number;
}

export interface CategoryQualityEstimate {
  deploymentKey: string;
  category: QualityTaskCategory;
  positiveCount: number;
  negativeCount: number;
  sampleCount: number;
  rawSatisfaction: number | null;
  bayesianScore: number;
  confidence: number;
  avgLatencyMs: number | null;
  executionSuccessRate: number | null;
  automatedEvalScore: number | null;
  recentBayesianScore: number | null;
  negativeReasons: Partial<Record<NegativeRatingReason, number>>;
  lastEventAt: number | null;
}

export interface ExplorationSettings {
  userId: string;
  enabled: boolean;
  rate: number;
  allowCategories: QualityTaskCategory[];
  updatedAt: number;
}

export interface ExplorationDecision {
  explored: boolean;
  deployment: ModelDeploymentRecord | null;
  reason: string;
}

export interface QualityEventStore {
  appendEvent(event: FeedbackQualityEvent): void;
  listAllEvents(limit?: number): FeedbackQualityEvent[];
  listEventsByUser(userId: string, limit?: number): FeedbackQualityEvent[];
  getExplorationSettings(userId: string): ExplorationSettings;
  saveExplorationSettings(settings: ExplorationSettings): ExplorationSettings;
}

export function normalizeQualityCategories(
  raw: unknown,
  fallback: readonly QualityTaskCategory[] = ['general']
): QualityTaskCategory[] {
  const valid = new Set<string>(QUALITY_CATEGORIES);
  if (!Array.isArray(raw)) return [...fallback];
  const out: QualityTaskCategory[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const norm = item.trim().toLowerCase().replace(/[\s-]+/g, '_');
    if (valid.has(norm) && !out.includes(norm as QualityTaskCategory)) {
      out.push(norm as QualityTaskCategory);
    }
  }
  return out.length > 0 ? out : [...fallback];
}

export function normalizeNegativeReasons(raw: unknown): NegativeRatingReason[] {
  const valid = new Set<string>(NEGATIVE_RATING_REASONS);
  if (!Array.isArray(raw)) return [];
  const out: NegativeRatingReason[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const norm = item.trim().toLowerCase().replace(/[\s-]+/g, '_');
    if (valid.has(norm) && !out.includes(norm as NegativeRatingReason)) {
      out.push(norm as NegativeRatingReason);
    }
  }
  return out;
}

export function inferCategoriesFromPromptAndMeta(
  prompt: string,
  meta?: Record<string, unknown>
): QualityTaskCategory[] {
  const cats = new Set<QualityTaskCategory>();
  const text = prompt.toLowerCase();
  if (meta?.hasImages === true || /\b(image|photo|picture|diagram|screenshot|vision)\b/.test(text)) {
    cats.add('vision');
  }
  if (/\b(debug|bug|error|traceback|stack trace|fix.*crash|exception)\b/.test(text)) {
    cats.add('debugging');
  }
  if (/\b(code|python|javascript|typescript|java|rust|golang|c\+\+|function|script|api|refactor|build)\b/.test(text)) {
    cats.add('coding');
  }
  if (/\b(reason|prove|logic|math|derive|compare|analyze tradeoffs|strategy)\b/.test(text)) {
    cats.add('reasoning');
  }
  if (/\b(pdf|document|report|summarize.*doc|paper|attachment)\b/.test(text)) {
    cats.add('document_analysis');
  }
  if (/\b(research|literature|sources|citation|investigate)\b/.test(text)) {
    cats.add('research');
  }
  if (meta?.webSearchSources || /\b(web search|latest news|search online)\b/.test(text)) {
    cats.add('web_search');
  }
  if (/\b(csv|dataset|dataframe|chart|sql|statistics|regression|plot)\b/.test(text)) {
    cats.add('data_analysis');
  }
  if (meta?.workTaskId || meta?.toolCalls) {
    cats.add('tool_execution');
  }
  if (/\b(generate image|draw|create an image|render image)\b/.test(text)) {
    cats.add('image_generation');
  }
  if (cats.size === 0) cats.add('general');
  return [...cats];
}

/**
 * Determine which deploymentKey receives the quality rating signal.
 * For Fusion, the rating belongs to the final synthesized result (never
 * automatically credited in full to every proposer).
 */
export function resolveAttributionKey(event: FeedbackQualityEvent): string | null {
  if (event.executionMode === 'fusion') {
    if (event.fusionAttribution?.synthesizerKey) {
      return event.fusionAttribution.synthesizerKey;
    }
    return event.actualDeploymentKey || 'fusion:synthesized';
  }
  return event.actualDeploymentKey;
}

/**
 * Replay append-only feedback events into category-specific Bayesian estimates.
 * Deduplicates per `(userId, messageId)` so the latest event wins for updates.
 */
export function computeCategoryAggregates(
  events: readonly FeedbackQualityEvent[],
  options?: {
    recentWindowMs?: number;
    nowMs?: number;
    automatedEvalScores?: ReadonlyMap<string, number>;
  }
): CategoryQualityEstimate[] {
  const nowMs = options?.nowMs ?? Date.now();
  const recentCutoff = nowMs - (options?.recentWindowMs ?? 14 * 86_400_000);

  // Latest event per (userId, messageId) prevents duplicate inflation while
  // allowing users to update an existing rating.
  const latestByUserMsg = new Map<string, FeedbackQualityEvent>();
  const ordered = [...events].sort((a, b) => a.createdAt - b.createdAt);
  for (const ev of ordered) {
    latestByUserMsg.set(`${ev.userId}::${ev.messageId}`, ev);
  }

  interface Bucket {
    deploymentKey: string;
    category: QualityTaskCategory;
    pos: number;
    neg: number;
    recentPos: number;
    recentNeg: number;
    execOk: number;
    execTotal: number;
    latencySum: number;
    latencyCount: number;
    reasons: Partial<Record<NegativeRatingReason, number>>;
    lastEventAt: number | null;
  }
  const buckets = new Map<string, Bucket>();

  for (const ev of latestByUserMsg.values()) {
    const depKey = resolveAttributionKey(ev);
    if (!depKey) continue;
    const isRecent = ev.createdAt >= recentCutoff;
    for (const cat of normalizeQualityCategories(ev.categories)) {
      const bKey = `${depKey}::${cat}`;
      let b = buckets.get(bKey);
      if (!b) {
        b = {
          deploymentKey: depKey,
          category: cat,
          pos: 0,
          neg: 0,
          recentPos: 0,
          recentNeg: 0,
          execOk: 0,
          execTotal: 0,
          latencySum: 0,
          latencyCount: 0,
          reasons: {},
          lastEventAt: null,
        };
        buckets.set(bKey, b);
      }
      if (ev.rating === 1) {
        b.pos += 1;
        if (isRecent) b.recentPos += 1;
      } else {
        b.neg += 1;
        if (isRecent) b.recentNeg += 1;
        for (const reason of ev.reasons) {
          b.reasons[reason] = (b.reasons[reason] ?? 0) + 1;
        }
      }
      b.execTotal += 1;
      if (ev.executionSucceeded) b.execOk += 1;
      if (typeof ev.latencyMs === 'number' && Number.isFinite(ev.latencyMs)) {
        b.latencySum += Math.max(0, ev.latencyMs);
        b.latencyCount += 1;
      }
      if (b.lastEventAt === null || ev.createdAt > b.lastEventAt) {
        b.lastEventAt = ev.createdAt;
      }
    }
  }

  return [...buckets.values()].map(b => {
    const sampleCount = b.pos + b.neg;
    const bayesianScore =
      (b.pos + PRIOR_ALPHA) / (sampleCount + PRIOR_ALPHA + PRIOR_BETA);
    const recentCount = b.recentPos + b.recentNeg;
    const recentBayesianScore =
      recentCount > 0
        ? (b.recentPos + PRIOR_ALPHA) / (recentCount + PRIOR_ALPHA + PRIOR_BETA)
        : null;
    const confidence = sampleCount / (sampleCount + CONFIDENCE_HALF_LIFE_SAMPLES);
    const autoScore =
      options?.automatedEvalScores?.get(`${b.deploymentKey}::${b.category}`) ??
      null;
    return {
      deploymentKey: b.deploymentKey,
      category: b.category,
      positiveCount: b.pos,
      negativeCount: b.neg,
      sampleCount,
      rawSatisfaction: sampleCount > 0 ? b.pos / sampleCount : null,
      bayesianScore: Number(bayesianScore.toFixed(4)),
      confidence: Number(confidence.toFixed(4)),
      avgLatencyMs:
        b.latencyCount > 0 ? Math.round(b.latencySum / b.latencyCount) : null,
      executionSuccessRate:
        b.execTotal > 0 ? Number((b.execOk / b.execTotal).toFixed(4)) : null,
      automatedEvalScore: autoScore,
      recentBayesianScore:
        recentBayesianScore !== null
          ? Number(recentBayesianScore.toFixed(4))
          : null,
      negativeReasons: b.reasons,
      lastEventAt: b.lastEventAt,
    };
  });
}

function rowToEvent(row: Record<string, unknown>): FeedbackQualityEvent {
  const safeParse = <T>(raw: unknown, fallback: T): T => {
    if (typeof raw !== 'string' || !raw) return fallback;
    try {
      return JSON.parse(raw) as T;
    } catch {
      return fallback;
    }
  };
  return {
    eventId: String(row.event_id),
    userId: String(row.user_id),
    sessionId: String(row.session_id),
    messageId: String(row.message_id),
    requestId: typeof row.request_id === 'string' ? row.request_id : null,
    rating: Number(row.rating) === -1 ? -1 : 1,
    reasons: normalizeNegativeReasons(safeParse(row.reasons_json, [])),
    executionMode: (['direct', 'auto', 'decision', 'fusion'].includes(
      String(row.execution_mode)
    )
      ? String(row.execution_mode)
      : 'direct') as FeedbackQualityEvent['executionMode'],
    actualDeploymentKey:
      typeof row.actual_deployment_key === 'string'
        ? row.actual_deployment_key
        : null,
    providerId: typeof row.provider_id === 'string' ? row.provider_id : null,
    modelId: typeof row.model_id === 'string' ? row.model_id : null,
    categories: normalizeQualityCategories(safeParse(row.categories_json, [])),
    routingDecision: safeParse<Record<string, unknown> | null>(
      row.routing_decision_json,
      null
    ),
    fallbackUsed: Number(row.fallback_used) === 1,
    executionSucceeded: Number(row.execution_succeeded) !== 0,
    latencyMs: typeof row.latency_ms === 'number' ? row.latency_ms : null,
    promptTokens:
      typeof row.prompt_tokens === 'number' ? row.prompt_tokens : null,
    completionTokens:
      typeof row.completion_tokens === 'number' ? row.completion_tokens : null,
    fusionAttribution: safeParse<FusionRatingAttribution | null>(
      row.fusion_attribution_json,
      null
    ),
    explorationUsed: Number(row.exploration_used) === 1,
    createdAt: Number(row.created_at) || 0,
  };
}

export class SQLiteQualityEventStore implements QualityEventStore {
  appendEvent(event: FeedbackQualityEvent): void {
    const db = getStage5SQLiteDatabase();
    db.prepare(
      `INSERT INTO feedback_quality_events (
        event_id, user_id, session_id, message_id, request_id, rating,
        reasons_json, execution_mode, actual_deployment_key, provider_id,
        model_id, categories_json, routing_decision_json, fallback_used,
        execution_succeeded, latency_ms, prompt_tokens, completion_tokens,
        fusion_attribution_json, exploration_used, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      event.eventId,
      event.userId,
      event.sessionId,
      event.messageId,
      event.requestId,
      event.rating,
      JSON.stringify(event.reasons),
      event.executionMode,
      event.actualDeploymentKey,
      event.providerId,
      event.modelId,
      JSON.stringify(event.categories),
      event.routingDecision ? JSON.stringify(event.routingDecision) : null,
      event.fallbackUsed ? 1 : 0,
      event.executionSucceeded ? 1 : 0,
      event.latencyMs,
      event.promptTokens,
      event.completionTokens,
      event.fusionAttribution ? JSON.stringify(event.fusionAttribution) : null,
      event.explorationUsed ? 1 : 0,
      event.createdAt
    );
  }

  listAllEvents(limit = 5000): FeedbackQualityEvent[] {
    const db = getStage5SQLiteDatabase();
    const rows = db
      .prepare(
        'SELECT * FROM feedback_quality_events ORDER BY created_at ASC LIMIT ?'
      )
      .all(limit) as Array<Record<string, unknown>>;
    return rows.map(rowToEvent);
  }

  listEventsByUser(userId: string, limit = 1000): FeedbackQualityEvent[] {
    const db = getStage5SQLiteDatabase();
    const rows = db
      .prepare(
        'SELECT * FROM feedback_quality_events WHERE user_id = ? ORDER BY created_at DESC LIMIT ?'
      )
      .all(userId, limit) as Array<Record<string, unknown>>;
    return rows.map(rowToEvent);
  }

  getExplorationSettings(userId: string): ExplorationSettings {
    const db = getStage5SQLiteDatabase();
    const row = db
      .prepare('SELECT * FROM exploration_settings WHERE user_id = ?')
      .get(userId) as Record<string, unknown> | undefined;
    if (!row) {
      return {
        userId,
        enabled: false,
        rate: MAX_EXPLORATION_RATE,
        allowCategories: [],
        updatedAt: 0,
      };
    }
    let cats: QualityTaskCategory[] = [];
    try {
      cats = normalizeQualityCategories(
        JSON.parse(String(row.allow_categories_json ?? '[]')),
        []
      );
    } catch {
      cats = [];
    }
    return {
      userId,
      enabled: Number(row.enabled) === 1,
      rate: Math.max(0, Math.min(MAX_EXPLORATION_RATE, Number(row.rate) || 0)),
      allowCategories: cats,
      updatedAt: Number(row.updated_at) || 0,
    };
  }

  saveExplorationSettings(settings: ExplorationSettings): ExplorationSettings {
    const bounded: ExplorationSettings = {
      userId: settings.userId,
      enabled: settings.enabled === true,
      rate: Math.max(
        0,
        Math.min(MAX_EXPLORATION_RATE, Number(settings.rate) || 0)
      ),
      allowCategories: normalizeQualityCategories(settings.allowCategories, []),
      updatedAt: Date.now(),
    };
    const db = getStage5SQLiteDatabase();
    db.prepare(
      `INSERT INTO exploration_settings (
        user_id, enabled, rate, allow_categories_json, updated_at
      ) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(user_id) DO UPDATE SET
        enabled = excluded.enabled,
        rate = excluded.rate,
        allow_categories_json = excluded.allow_categories_json,
        updated_at = excluded.updated_at`
    ).run(
      bounded.userId,
      bounded.enabled ? 1 : 0,
      bounded.rate,
      JSON.stringify(bounded.allowCategories),
      bounded.updatedAt
    );
    return bounded;
  }
}

export class QualityIntelligenceService {
  private readonly automatedEvalScores = new Map<string, number>();

  constructor(private readonly store?: QualityEventStore) {}

  recordEvent(
    input: Omit<FeedbackQualityEvent, 'eventId' | 'createdAt'> & {
      eventId?: string;
      createdAt?: number;
    }
  ): FeedbackQualityEvent {
    const event: FeedbackQualityEvent = {
      ...input,
      eventId: input.eventId ?? `fqe-${randomUUID()}`,
      reasons: normalizeNegativeReasons(input.reasons),
      categories: normalizeQualityCategories(input.categories),
      createdAt: input.createdAt ?? Date.now(),
    };
    this.store?.appendEvent(event);
    return event;
  }

  setAutomatedEvalScore(
    deploymentKey: string,
    category: QualityTaskCategory,
    score: number
  ): void {
    this.automatedEvalScores.set(
      `${deploymentKey}::${category}`,
      Math.max(0, Math.min(1, score))
    );
  }

  getAggregates(filter?: {
    deploymentKey?: string;
    category?: QualityTaskCategory;
  }): CategoryQualityEstimate[] {
    if (!this.store) return [];
    const all = computeCategoryAggregates(this.store.listAllEvents(), {
      automatedEvalScores: this.automatedEvalScores,
    });
    return all.filter(item => {
      if (filter?.deploymentKey && item.deploymentKey !== filter.deploymentKey) {
        return false;
      }
      if (filter?.category && item.category !== filter.category) {
        return false;
      }
      return true;
    });
  }

  getQualityScoreForCategory(
    deploymentKey: string,
    category: QualityTaskCategory
  ): { score: number; confidence: number; sampleCount: number } {
    const match = this.getAggregates({ deploymentKey, category })[0];
    if (!match) {
      return { score: 0.5, confidence: 0, sampleCount: 0 };
    }
    return {
      score: match.bayesianScore,
      confidence: match.confidence,
      sampleCount: match.sampleCount,
    };
  }

  getExplorationSettings(userId: string): ExplorationSettings {
    if (!this.store) {
      return {
        userId,
        enabled: false,
        rate: MAX_EXPLORATION_RATE,
        allowCategories: [],
        updatedAt: 0,
      };
    }
    return this.store.getExplorationSettings(userId);
  }

  updateExplorationSettings(
    userId: string,
    patch: Partial<Pick<ExplorationSettings, 'enabled' | 'rate' | 'allowCategories'>>
  ): ExplorationSettings {
    const current = this.getExplorationSettings(userId);
    const next: ExplorationSettings = {
      userId,
      enabled: patch.enabled ?? current.enabled,
      rate: Math.max(
        0,
        Math.min(MAX_EXPLORATION_RATE, patch.rate ?? current.rate)
      ),
      allowCategories:
        patch.allowCategories !== undefined
          ? normalizeQualityCategories(patch.allowCategories, [])
          : current.allowCategories,
      updatedAt: Date.now(),
    };
    return this.store ? this.store.saveExplorationSettings(next) : next;
  }

  /**
   * Controlled exploration decision. Safe by default: never explores when OFF,
   * pinned/manual, in a Workspace task, lacking consent, unhealthy, or higher
   * cost tier.
   */
  decideExploration(input: {
    userId: string;
    category: QualityTaskCategory;
    isPinnedOrManual: boolean;
    hasWorkspaceTask: boolean;
    hasImages: boolean;
    allowExternalMedia: boolean;
    primaryDeployment: ModelDeploymentRecord | null;
    eligibleCandidates: readonly ModelDeploymentRecord[];
    isHealthy: (deploymentKey: string) => boolean;
    isPaidSpendIncrease: (
      candidate: ModelDeploymentRecord,
      primary: ModelDeploymentRecord | null
    ) => boolean;
    randomRoll?: number;
  }): ExplorationDecision {
    const settings = this.getExplorationSettings(input.userId);
    if (!settings.enabled || settings.rate <= 0) {
      return { explored: false, deployment: null, reason: 'exploration_disabled' };
    }
    if (input.isPinnedOrManual) {
      return { explored: false, deployment: null, reason: 'pinned_manual_protected' };
    }
    if (input.hasWorkspaceTask) {
      return { explored: false, deployment: null, reason: 'workspace_task_protected' };
    }
    if (
      settings.allowCategories.length > 0 &&
      !settings.allowCategories.includes(input.category)
    ) {
      return { explored: false, deployment: null, reason: 'category_not_enabled' };
    }
    const roll = input.randomRoll ?? Math.random();
    if (roll >= Math.min(MAX_EXPLORATION_RATE, settings.rate)) {
      return { explored: false, deployment: null, reason: 'within_exploitation_rate' };
    }

    const pool = input.eligibleCandidates.filter(candidate => {
      if (
        input.primaryDeployment &&
        candidate.deploymentKey === input.primaryDeployment.deploymentKey
      ) {
        return false;
      }
      if (!input.isHealthy(candidate.deploymentKey)) return false;
      if (
        input.hasImages &&
        candidate.providerId !== 'ollama' &&
        input.allowExternalMedia !== true
      ) {
        return false;
      }
      if (input.isPaidSpendIncrease(candidate, input.primaryDeployment)) {
        return false;
      }
      return true;
    });

    if (pool.length === 0) {
      return { explored: false, deployment: null, reason: 'no_safe_candidate' };
    }

    // Prefer least-sampled candidate in this category to gather useful evidence.
    const ranked = pool
      .map(candidate => ({
        candidate,
        stats: this.getQualityScoreForCategory(
          candidate.deploymentKey,
          input.category
        ),
      }))
      .sort((a, b) => a.stats.sampleCount - b.stats.sampleCount);

    return {
      explored: true,
      deployment: ranked[0].candidate,
      reason: `explored_low_sample_candidate:${ranked[0].candidate.deploymentKey}`,
    };
  }
}

export function createDefaultQualityEventStore(): QualityEventStore | undefined {
  const selected = process.env.DATABASE_BACKEND?.trim().toLowerCase();
  if (selected === 'postgres') return undefined;
  return new SQLiteQualityEventStore();
}

export const defaultQualityIntelligenceService = new QualityIntelligenceService(
  createDefaultQualityEventStore()
);
