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

import { getStage5SQLiteDatabase } from '../../persistence/index.js';
import type { ProviderErrorCategory } from './contract.js';
import { buildDeploymentKey, parseDeploymentKey } from './deploymentKey.js';

/**
 * Durable SQL-backed provider/model health and bounded cooldown state.
 * Keeps unrelated models healthy when a single model fails, survives process
 * restarts, and never permanently blacklists a deployment after transient
 * errors.
 */

export type ModelHealthStatus = 'healthy' | 'degraded' | 'cooldown';

export interface PersistedModelHealthRecord {
  deploymentKey: string;
  providerId: string;
  modelId: string;
  healthState: ModelHealthStatus;
  successes: number;
  totalRequests: number;
  consecutiveFailures: number;
  emaLatencyMs: number;
  lastSuccessAt: string | null;
  lastFailureAt: string | null;
  lastFailureCategory: ProviderErrorCategory | null;
  cooldownStartedAt: string | null;
  cooldownUntilMs: number;
  lastHealthCheckAt: string | null;
  updatedAt: string;
}

export interface ModelHealthPersistenceStore {
  loadAll(): PersistedModelHealthRecord[];
  load(deploymentKey: string): PersistedModelHealthRecord | null;
  upsert(record: PersistedModelHealthRecord): void;
  delete(deploymentKey: string): void;
}

const MAX_COOLDOWN_MS = 10 * 60 * 1000; // Hard 10-minute cap: never blacklist permanently.
const MIN_COOLDOWN_MS = 5 * 1000;

export function computeBoundedCooldownMs(input: {
  category: ProviderErrorCategory;
  consecutiveFailures: number;
  retryAfterMs?: number;
  modelScoped: boolean;
}): number {
  if (input.category === 'cancelled' || input.category === 'invalid_request') {
    return 0;
  }
  if (input.category === 'safety_blocked') {
    return 0;
  }
  if (input.retryAfterMs && input.retryAfterMs > 0) {
    return Math.min(Math.max(input.retryAfterMs, MIN_COOLDOWN_MS), MAX_COOLDOWN_MS);
  }
  const backoffExp = Math.min(Math.max(input.consecutiveFailures - 1, 0), 5);
  const multiplier = Math.pow(2, backoffExp);

  switch (input.category) {
    case 'rate_limit':
      return Math.min(15_000 * multiplier, MAX_COOLDOWN_MS);
    case 'quota':
      return input.modelScoped
        ? Math.min(30_000 * multiplier, MAX_COOLDOWN_MS)
        : 0;
    case 'empty_output':
      return Math.min(8_000 * multiplier, 60_000);
    case 'timeout':
      return Math.min(10_000 * multiplier, 120_000);
    case 'server':
    case 'network':
      return input.modelScoped
        ? Math.min(10_000 * multiplier, 120_000)
        : Math.min(5_000 * multiplier, 30_000);
    default:
      return 0;
  }
}

export class SQLiteModelHealthStore implements ModelHealthPersistenceStore {
  private getDb(): ReturnType<typeof getStage5SQLiteDatabase> {
    return getStage5SQLiteDatabase();
  }

  loadAll(): PersistedModelHealthRecord[] {
    const db = this.getDb();
    const rows = db
      .prepare(
        `SELECT deployment_key, provider_id, model_id, health_state,
                successes, total_requests, consecutive_failures,
                ema_latency_ms, last_success_at, last_failure_at,
                last_failure_category, cooldown_started_at,
                cooldown_until_ms, last_health_check_at, updated_at
         FROM model_health_state`
      )
      .all() as Array<Record<string, unknown>>;
    return rows.map(mapRow);
  }

  load(deploymentKey: string): PersistedModelHealthRecord | null {
    const db = this.getDb();
    const row = db
      .prepare(
        `SELECT deployment_key, provider_id, model_id, health_state,
                successes, total_requests, consecutive_failures,
                ema_latency_ms, last_success_at, last_failure_at,
                last_failure_category, cooldown_started_at,
                cooldown_until_ms, last_health_check_at, updated_at
         FROM model_health_state
         WHERE deployment_key = ?`
      )
      .get(deploymentKey) as Record<string, unknown> | undefined;
    return row ? mapRow(row) : null;
  }

  upsert(record: PersistedModelHealthRecord): void {
    const db = this.getDb();
    db.prepare(
      `INSERT INTO model_health_state (
         deployment_key, provider_id, model_id, health_state,
         successes, total_requests, consecutive_failures,
         ema_latency_ms, last_success_at, last_failure_at,
         last_failure_category, cooldown_started_at,
         cooldown_until_ms, last_health_check_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(deployment_key) DO UPDATE SET
         provider_id = excluded.provider_id,
         model_id = excluded.model_id,
         health_state = excluded.health_state,
         successes = excluded.successes,
         total_requests = excluded.total_requests,
         consecutive_failures = excluded.consecutive_failures,
         ema_latency_ms = excluded.ema_latency_ms,
         last_success_at = excluded.last_success_at,
         last_failure_at = excluded.last_failure_at,
         last_failure_category = excluded.last_failure_category,
         cooldown_started_at = excluded.cooldown_started_at,
         cooldown_until_ms = excluded.cooldown_until_ms,
         last_health_check_at = excluded.last_health_check_at,
         updated_at = excluded.updated_at`
    ).run(
      record.deploymentKey,
      record.providerId,
      record.modelId,
      record.healthState,
      record.successes,
      record.totalRequests,
      record.consecutiveFailures,
      record.emaLatencyMs,
      record.lastSuccessAt,
      record.lastFailureAt,
      record.lastFailureCategory,
      record.cooldownStartedAt,
      record.cooldownUntilMs,
      record.lastHealthCheckAt,
      record.updatedAt
    );
  }

  delete(deploymentKey: string): void {
    const db = this.getDb();
    db.prepare(`DELETE FROM model_health_state WHERE deployment_key = ?`).run(
      deploymentKey
    );
  }
}

function mapRow(row: Record<string, unknown>): PersistedModelHealthRecord {
  const healthStateRaw = String(row.health_state ?? 'healthy');
  const healthState: ModelHealthStatus =
    healthStateRaw === 'cooldown' || healthStateRaw === 'degraded'
      ? healthStateRaw
      : 'healthy';
  return {
    deploymentKey: String(row.deployment_key),
    providerId: String(row.provider_id),
    modelId: String(row.model_id),
    healthState,
    successes: Number(row.successes ?? 0),
    totalRequests: Number(row.total_requests ?? 0),
    consecutiveFailures: Number(row.consecutive_failures ?? 0),
    emaLatencyMs: Number(row.ema_latency_ms ?? 1500),
    lastSuccessAt: row.last_success_at ? String(row.last_success_at) : null,
    lastFailureAt: row.last_failure_at ? String(row.last_failure_at) : null,
    lastFailureCategory: row.last_failure_category
      ? (String(row.last_failure_category) as ProviderErrorCategory)
      : null,
    cooldownStartedAt: row.cooldown_started_at
      ? String(row.cooldown_started_at)
      : null,
    cooldownUntilMs: Number(row.cooldown_until_ms ?? 0),
    lastHealthCheckAt: row.last_health_check_at
      ? String(row.last_health_check_at)
      : null,
    updatedAt: String(row.updated_at ?? new Date().toISOString()),
  };
}

export function normalizeHealthKey(
  rawKey: string,
  providerId?: string,
  modelId?: string
): { deploymentKey: string; providerId: string; modelId: string } {
  if (providerId && modelId) {
    const key = buildDeploymentKey(providerId, modelId);
    const parsed = parseDeploymentKey(key)!;
    return parsed;
  }
  const parsed = parseDeploymentKey(rawKey);
  if (parsed) return parsed;
  return {
    deploymentKey: rawKey.trim(),
    providerId: 'unknown',
    modelId: rawKey.trim(),
  };
}

export function createDefaultModelHealthStore():
  ModelHealthPersistenceStore | undefined {
  const selected = process.env.DATABASE_BACKEND?.trim().toLowerCase();
  if (selected === 'postgres') return undefined;
  return new SQLiteModelHealthStore();
}
