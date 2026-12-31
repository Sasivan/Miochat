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
import type {
  ModelRoleAssignment,
  ModelRoleId,
  RoleFallbackEvent,
} from './modelRoles.js';
import type { SupervisorExecutionRecord } from './supervisor.js';

/**
 * Storage contract for model-role assignments, ordered backups, fallback
 * history, and Decision/Fusion supervisor execution records.
 * Keeps domain services independent from SQLite / PostgreSQL drivers.
 */
export interface SupervisorPersistenceStore {
  loadRoleAssignments(userId: string): ModelRoleAssignment[];
  saveRoleAssignment(userId: string, assignment: ModelRoleAssignment): void;
  deleteRoleAssignment(userId: string, role: ModelRoleId): void;
  deleteAllRoleAssignments(userId: string): void;
  loadFallbackEvents(userId: string, limit?: number): RoleFallbackEvent[];
  appendFallbackEvent(userId: string, event: RoleFallbackEvent): void;
  saveExecution(userId: string, record: SupervisorExecutionRecord): void;
  loadExecutions(
    userId: string,
    mode?: SupervisorExecutionRecord['mode'],
    limit?: number
  ): SupervisorExecutionRecord[];
  loadExecutionById(
    userId: string,
    executionId: string
  ): SupervisorExecutionRecord | null;
}

const ACTIVE_STATUSES = new Set([
  'queued',
  'planning',
  'executing',
  'reviewing',
  'correction_requested',
  'integrating',
  'verifying',
]);

/**
 * Recover records that were still in flight when the backend stopped so they
 * never remain stuck as zombie "running" executions after restart.
 */
export function recoverInterruptedExecution(
  record: SupervisorExecutionRecord
): SupervisorExecutionRecord {
  if (!ACTIVE_STATUSES.has(record.status)) return record;
  const now = new Date().toISOString();
  return {
    ...record,
    status: 'failed',
    updatedAt: now,
    finishedAt: record.finishedAt ?? now,
    stoppingReason: 'interrupted_by_restart',
    error:
      record.error ??
      'Execution was interrupted because the server restarted before completion.',
    checkpoint: {
      ...record.checkpoint,
      phase: 'failed',
      savedAt: now,
    },
    events: [
      ...record.events,
      {
        seq: record.events.length + 1,
        phase: 'failed',
        message: 'Execution marked failed during restart recovery.',
        at: now,
      },
    ],
  };
}

function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

/**
 * No-op kept for test compatibility; table creation lives in
 * ensureSQLiteStage5Database inside the persistence boundary.
 */
export function resetSupervisorPersistenceCache(): void {}

export class SQLiteSupervisorPersistenceStore implements SupervisorPersistenceStore {
  private getDb(): ReturnType<typeof getStage5SQLiteDatabase> {
    return getStage5SQLiteDatabase();
  }

  loadRoleAssignments(userId: string): ModelRoleAssignment[] {
    const db = this.getDb();
    const rows = db
      .prepare(
        `SELECT role, mode, primary_deployment_key, backup_deployment_keys_json,
                preferred_providers_json, capability_filters_json,
                worker_backup_pools_json, updated_at
         FROM supervisor_role_assignments
         WHERE user_id = ?`
      )
      .all(userId) as Array<{
      role: ModelRoleId;
      mode: 'automatic' | 'pinned';
      primary_deployment_key: string | null;
      backup_deployment_keys_json: string;
      preferred_providers_json: string;
      capability_filters_json: string;
      worker_backup_pools_json?: string;
      updated_at: string;
    }>;

    return rows.map(row => ({
      role: row.role,
      mode: row.mode === 'pinned' ? 'pinned' : 'automatic',
      primaryDeploymentKey: row.primary_deployment_key,
      backupDeploymentKeys: safeJsonParse<string[]>(
        row.backup_deployment_keys_json,
        []
      ),
      preferredProviders: safeJsonParse<string[]>(
        row.preferred_providers_json,
        []
      ),
      capabilityFilters: safeJsonParse<string[]>(
        row.capability_filters_json,
        []
      ),
      workerBackupPools: safeJsonParse<Record<string, string[]>>(
        row.worker_backup_pools_json,
        {}
      ),
      updatedAt: row.updated_at,
    }));
  }

  saveRoleAssignment(userId: string, assignment: ModelRoleAssignment): void {
    const db = this.getDb();
    db.prepare(
      `INSERT INTO supervisor_role_assignments (
         user_id, role, mode, primary_deployment_key,
         backup_deployment_keys_json, preferred_providers_json,
         capability_filters_json, worker_backup_pools_json, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id, role) DO UPDATE SET
         mode = excluded.mode,
         primary_deployment_key = excluded.primary_deployment_key,
         backup_deployment_keys_json = excluded.backup_deployment_keys_json,
         preferred_providers_json = excluded.preferred_providers_json,
         capability_filters_json = excluded.capability_filters_json,
         worker_backup_pools_json = excluded.worker_backup_pools_json,
         updated_at = excluded.updated_at`
    ).run(
      userId,
      assignment.role,
      assignment.mode,
      assignment.primaryDeploymentKey,
      JSON.stringify(assignment.backupDeploymentKeys),
      JSON.stringify(assignment.preferredProviders),
      JSON.stringify(assignment.capabilityFilters),
      JSON.stringify(assignment.workerBackupPools ?? {}),
      assignment.updatedAt
    );
  }

  deleteRoleAssignment(userId: string, role: ModelRoleId): void {
    const db = this.getDb();
    db.prepare(
      `DELETE FROM supervisor_role_assignments WHERE user_id = ? AND role = ?`
    ).run(userId, role);
  }

  deleteAllRoleAssignments(userId: string): void {
    const db = this.getDb();
    db.prepare(`DELETE FROM supervisor_role_assignments WHERE user_id = ?`).run(
      userId
    );
  }

  loadFallbackEvents(userId: string, limit = 50): RoleFallbackEvent[] {
    const db = this.getDb();
    const safeLimit = Math.max(1, Math.min(200, Math.floor(limit)));
    const rows = db
      .prepare(
        `SELECT role, from_deployment_key, to_deployment_key, reason, at
         FROM supervisor_role_fallbacks
         WHERE user_id = ?
         ORDER BY id DESC
         LIMIT ?`
      )
      .all(userId, safeLimit) as Array<{
      role: ModelRoleId;
      from_deployment_key: string;
      to_deployment_key: string;
      reason: string;
      at: string;
    }>;

    return rows.map(r => ({
      role: r.role,
      fromDeploymentKey: r.from_deployment_key,
      toDeploymentKey: r.to_deployment_key,
      reason: r.reason,
      at: r.at,
    }));
  }

  appendFallbackEvent(userId: string, event: RoleFallbackEvent): void {
    const db = this.getDb();
    db.prepare(
      `INSERT INTO supervisor_role_fallbacks (
         user_id, role, from_deployment_key, to_deployment_key, reason, at
       ) VALUES (?, ?, ?, ?, ?, ?)`
    ).run(
      userId,
      event.role,
      event.fromDeploymentKey,
      event.toDeploymentKey,
      event.reason,
      event.at
    );
  }

  saveExecution(userId: string, record: SupervisorExecutionRecord): void {
    const db = this.getDb();
    db.prepare(
      `INSERT INTO supervisor_executions (
         execution_id, user_id, owner_hash, mode, status,
         created_at, updated_at, finished_at, record_json
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(execution_id) DO UPDATE SET
         status = excluded.status,
         updated_at = excluded.updated_at,
         finished_at = excluded.finished_at,
         record_json = excluded.record_json
       WHERE supervisor_executions.user_id = excluded.user_id`
    ).run(
      record.executionId,
      userId,
      record.ownerHash,
      record.mode,
      record.status,
      record.createdAt,
      record.updatedAt,
      record.finishedAt,
      JSON.stringify(record)
    );
  }

  loadExecutions(
    userId: string,
    mode?: SupervisorExecutionRecord['mode'],
    limit = 50
  ): SupervisorExecutionRecord[] {
    const db = this.getDb();
    const safeLimit = Math.max(1, Math.min(200, Math.floor(limit)));
    const rows = (
      mode
        ? db
            .prepare(
              `SELECT record_json FROM supervisor_executions
               WHERE user_id = ? AND mode = ?
               ORDER BY created_at DESC
               LIMIT ?`
            )
            .all(userId, mode, safeLimit)
        : db
            .prepare(
              `SELECT record_json FROM supervisor_executions
               WHERE user_id = ?
               ORDER BY created_at DESC
               LIMIT ?`
            )
            .all(userId, safeLimit)
    ) as Array<{ record_json: string }>;

    const result: SupervisorExecutionRecord[] = [];
    for (const row of rows) {
      const parsed = safeJsonParse<SupervisorExecutionRecord | null>(
        row.record_json,
        null
      );
      if (!parsed) continue;
      result.push(recoverInterruptedExecution(parsed));
    }
    return result;
  }

  loadExecutionById(
    userId: string,
    executionId: string
  ): SupervisorExecutionRecord | null {
    const db = this.getDb();
    const row = db
      .prepare(
        `SELECT record_json FROM supervisor_executions
         WHERE user_id = ? AND execution_id = ?`
      )
      .get(userId, executionId) as { record_json: string } | undefined;
    if (!row) return null;
    const parsed = safeJsonParse<SupervisorExecutionRecord | null>(
      row.record_json,
      null
    );
    if (!parsed) return null;
    return recoverInterruptedExecution(parsed);
  }
}

/**
 * Create the SQLite-backed store only when running outside PostgreSQL mode so
 * PostgreSQL deployments never open a local SQLite sidecar.
 */
export function createDefaultSupervisorPersistenceStore():
  SupervisorPersistenceStore | undefined {
  const selected = process.env.DATABASE_BACKEND?.trim().toLowerCase();
  if (selected === 'postgres') return undefined;
  return new SQLiteSupervisorPersistenceStore();
}
