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

import { randomUUID } from 'node:crypto';
import { getStage5SQLiteDatabase } from '../../persistence/index.js';
import type { ProviderErrorCategory } from './contract.js';
import {
  LifecycleStateSchema,
  TERMINAL_LIFECYCLE_STATES,
  UnifiedExecutionEventSchema,
  type SharedExecutionMode,
  type UnifiedLifecycleState,
} from './schemas.js';

/**
 * Shared persisted 10-state execution lifecycle machine and
 * `UnifiedChatOrchestrator` coordinator used by Manual, Auto, Decision, and
 * Fusion requests.
 *
 * Guarantees:
 * - Explicit valid-transition map (invalid transitions throw loudly).
 * - Exactly one terminal state per request (`COMPLETED`, `FAILED`,
 *   `CANCELLED`, `TIMED_OUT`, `NO_ELIGIBLE_MODEL`).
 * - No duplicate terminal events.
 * - Survives process restarts via SQL persistence.
 * - Startup orphan recovery converts abandoned non-terminal requests to
 *   `FAILED` (`interrupted_by_restart`) without re-running non-idempotent
 *   tools or code execution.
 */

export const VALID_LIFECYCLE_TRANSITIONS: Readonly<
  Record<UnifiedLifecycleState, readonly UnifiedLifecycleState[]>
> = Object.freeze({
  CREATED: [
    'CLASSIFYING',
    'ROUTING',
    'EXECUTING',
    'FAILED',
    'CANCELLED',
    'TIMED_OUT',
    'NO_ELIGIBLE_MODEL',
  ],
  CLASSIFYING: [
    'ROUTING',
    'EXECUTING',
    'FAILED',
    'CANCELLED',
    'TIMED_OUT',
    'NO_ELIGIBLE_MODEL',
  ],
  ROUTING: [
    'EXECUTING',
    'STREAMING',
    'FAILED',
    'CANCELLED',
    'TIMED_OUT',
    'NO_ELIGIBLE_MODEL',
  ],
  EXECUTING: [
    'ROUTING',
    'STREAMING',
    'COMPLETED',
    'FAILED',
    'CANCELLED',
    'TIMED_OUT',
    'NO_ELIGIBLE_MODEL',
  ],
  STREAMING: ['COMPLETED', 'FAILED', 'CANCELLED', 'TIMED_OUT'],
  COMPLETED: [],
  FAILED: [],
  CANCELLED: [],
  TIMED_OUT: [],
  NO_ELIGIBLE_MODEL: [],
});

export class InvalidLifecycleTransitionError extends Error {
  readonly requestId: string;
  readonly fromState: UnifiedLifecycleState;
  readonly toState: UnifiedLifecycleState;

  constructor(
    requestId: string,
    fromState: UnifiedLifecycleState,
    toState: UnifiedLifecycleState
  ) {
    super(
      `Invalid lifecycle transition for request "${requestId}": ${fromState} -> ${toState}`
    );
    this.name = 'InvalidLifecycleTransitionError';
    this.requestId = requestId;
    this.fromState = fromState;
    this.toState = toState;
  }
}

export function isTerminalLifecycleState(
  state: UnifiedLifecycleState
): boolean {
  return TERMINAL_LIFECYCLE_STATES.has(state);
}

export function canTransitionLifecycleState(
  fromState: UnifiedLifecycleState,
  toState: UnifiedLifecycleState
): boolean {
  return VALID_LIFECYCLE_TRANSITIONS[fromState].includes(toState);
}

export interface UnifiedExecutionEventRecord {
  seq: number;
  requestId: string;
  traceId: string;
  state: UnifiedLifecycleState;
  phase: string;
  message: string;
  at: string;
  selectedDeploymentKey?: string | null;
  actualDeploymentKey?: string | null;
  errorCategory?: ProviderErrorCategory;
  ttftMs?: number;
  latencyMs?: number;
  usage?: {
    promptTokens?: number;
    completionTokens?: number;
    totalTokens?: number;
  };
}

export interface UnifiedExecutionRecord {
  requestId: string;
  traceId: string;
  userId: string;
  sessionId: string | null;
  assistantMessageId: string | null;
  mode: SharedExecutionMode;
  state: UnifiedLifecycleState;
  requestedDeploymentKey: string | null;
  selectedDeploymentKey: string | null;
  actualDeploymentKey: string | null;
  fallbackOccurred: boolean;
  workspaceTaskId: string | null;
  idempotencyKey: string | null;
  errorCategory: ProviderErrorCategory | null;
  errorMessage: string | null;
  terminalReason: string | null;
  ttftMs: number | null;
  latencyMs: number | null;
  usage: {
    promptTokens?: number;
    completionTokens?: number;
    totalTokens?: number;
  } | null;
  hasNonIdempotentTools: boolean;
  createdAt: string;
  updatedAt: string;
  finishedAt: string | null;
  events: UnifiedExecutionEventRecord[];
}

export interface UnifiedExecutionStore {
  save(record: UnifiedExecutionRecord): void;
  loadById(
    requestId: string,
    userId?: string
  ): UnifiedExecutionRecord | null;
  loadNonTerminal(): UnifiedExecutionRecord[];
  listByUser(userId: string, limit?: number): UnifiedExecutionRecord[];
}

function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export class SQLiteUnifiedExecutionStore implements UnifiedExecutionStore {
  private getDb(): ReturnType<typeof getStage5SQLiteDatabase> {
    return getStage5SQLiteDatabase();
  }

  save(record: UnifiedExecutionRecord): void {
    const db = this.getDb();
    db.prepare(
      `INSERT INTO unified_execution_requests (
         request_id, trace_id, user_id, session_id, assistant_message_id,
         mode, state, requested_deployment_key, selected_deployment_key,
         actual_deployment_key, fallback_occurred, workspace_task_id,
         idempotency_key, error_category, error_message, terminal_reason,
         ttft_ms, latency_ms, usage_json, has_non_idempotent_tools,
         events_json, created_at, updated_at, finished_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(request_id) DO UPDATE SET
         state = excluded.state,
         selected_deployment_key = excluded.selected_deployment_key,
         actual_deployment_key = excluded.actual_deployment_key,
         fallback_occurred = excluded.fallback_occurred,
         workspace_task_id = excluded.workspace_task_id,
         error_category = excluded.error_category,
         error_message = excluded.error_message,
         terminal_reason = excluded.terminal_reason,
         ttft_ms = excluded.ttft_ms,
         latency_ms = excluded.latency_ms,
         usage_json = excluded.usage_json,
         has_non_idempotent_tools = excluded.has_non_idempotent_tools,
         events_json = excluded.events_json,
         updated_at = excluded.updated_at,
         finished_at = excluded.finished_at
       WHERE unified_execution_requests.user_id = excluded.user_id`
    ).run(
      record.requestId,
      record.traceId,
      record.userId,
      record.sessionId,
      record.assistantMessageId,
      record.mode,
      record.state,
      record.requestedDeploymentKey,
      record.selectedDeploymentKey,
      record.actualDeploymentKey,
      record.fallbackOccurred ? 1 : 0,
      record.workspaceTaskId,
      record.idempotencyKey,
      record.errorCategory,
      record.errorMessage,
      record.terminalReason,
      record.ttftMs,
      record.latencyMs,
      record.usage ? JSON.stringify(record.usage) : null,
      record.hasNonIdempotentTools ? 1 : 0,
      JSON.stringify(record.events),
      record.createdAt,
      record.updatedAt,
      record.finishedAt
    );
  }

  loadById(
    requestId: string,
    userId?: string
  ): UnifiedExecutionRecord | null {
    const db = this.getDb();
    const row = (
      userId
        ? db
            .prepare(
              `SELECT * FROM unified_execution_requests
               WHERE request_id = ? AND user_id = ?`
            )
            .get(requestId, userId)
        : db
            .prepare(
              `SELECT * FROM unified_execution_requests WHERE request_id = ?`
            )
            .get(requestId)
    ) as Record<string, unknown> | undefined;
    return row ? mapExecutionRow(row) : null;
  }

  loadNonTerminal(): UnifiedExecutionRecord[] {
    const db = this.getDb();
    const rows = db
      .prepare(
        `SELECT * FROM unified_execution_requests
         WHERE state NOT IN ('COMPLETED', 'FAILED', 'CANCELLED', 'TIMED_OUT', 'NO_ELIGIBLE_MODEL')
         ORDER BY created_at ASC`
      )
      .all() as Array<Record<string, unknown>>;
    return rows.map(mapExecutionRow);
  }

  listByUser(userId: string, limit = 50): UnifiedExecutionRecord[] {
    const db = this.getDb();
    const safeLimit = Math.max(1, Math.min(200, Math.floor(limit)));
    const rows = db
      .prepare(
        `SELECT * FROM unified_execution_requests
         WHERE user_id = ?
         ORDER BY created_at DESC
         LIMIT ?`
      )
      .all(userId, safeLimit) as Array<Record<string, unknown>>;
    return rows.map(mapExecutionRow);
  }
}

function mapExecutionRow(row: Record<string, unknown>): UnifiedExecutionRecord {
  const parsedState = LifecycleStateSchema.safeParse(row.state);
  return {
    requestId: String(row.request_id),
    traceId: String(row.trace_id),
    userId: String(row.user_id),
    sessionId: row.session_id ? String(row.session_id) : null,
    assistantMessageId: row.assistant_message_id
      ? String(row.assistant_message_id)
      : null,
    mode: String(row.mode) as SharedExecutionMode,
    state: parsedState.success ? parsedState.data : 'FAILED',
    requestedDeploymentKey: row.requested_deployment_key
      ? String(row.requested_deployment_key)
      : null,
    selectedDeploymentKey: row.selected_deployment_key
      ? String(row.selected_deployment_key)
      : null,
    actualDeploymentKey: row.actual_deployment_key
      ? String(row.actual_deployment_key)
      : null,
    fallbackOccurred: Number(row.fallback_occurred ?? 0) === 1,
    workspaceTaskId: row.workspace_task_id
      ? String(row.workspace_task_id)
      : null,
    idempotencyKey: row.idempotency_key ? String(row.idempotency_key) : null,
    errorCategory: row.error_category
      ? (String(row.error_category) as ProviderErrorCategory)
      : null,
    errorMessage: row.error_message ? String(row.error_message) : null,
    terminalReason: row.terminal_reason ? String(row.terminal_reason) : null,
    ttftMs:
      row.ttft_ms === null || row.ttft_ms === undefined
        ? null
        : Number(row.ttft_ms),
    latencyMs:
      row.latency_ms === null || row.latency_ms === undefined
        ? null
        : Number(row.latency_ms),
    usage: safeJsonParse(
      row.usage_json ? String(row.usage_json) : null,
      null
    ),
    hasNonIdempotentTools: Number(row.has_non_idempotent_tools ?? 0) === 1,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
    finishedAt: row.finished_at ? String(row.finished_at) : null,
    events: safeJsonParse<UnifiedExecutionEventRecord[]>(
      row.events_json ? String(row.events_json) : null,
      []
    ),
  };
}

export type ExecutionEventListener = (
  event: UnifiedExecutionEventRecord,
  record: UnifiedExecutionRecord
) => void;

export class UnifiedChatOrchestrator {
  private readonly records = new Map<string, UnifiedExecutionRecord>();
  private readonly controllers = new Map<string, AbortController>();
  private readonly listeners = new Map<string, Set<ExecutionEventListener>>();
  private store?: UnifiedExecutionStore;

  constructor(store?: UnifiedExecutionStore) {
    this.store = store;
  }

  setStore(store?: UnifiedExecutionStore): void {
    this.store = store;
  }

  private persist(record: UnifiedExecutionRecord): void {
    try {
      this.store?.save(record);
    } catch {
      // Never break execution teardown on transient storage failures.
    }
  }

  subscribe(
    requestId: string,
    listener: ExecutionEventListener
  ): () => void {
    let set = this.listeners.get(requestId);
    if (!set) {
      set = new Set();
      this.listeners.set(requestId, set);
    }
    set.add(listener);
    return () => {
      const current = this.listeners.get(requestId);
      if (!current) return;
      current.delete(listener);
      if (current.size === 0) this.listeners.delete(requestId);
    };
  }

  private emitEvent(
    record: UnifiedExecutionRecord,
    input: {
      state: UnifiedLifecycleState;
      phase: string;
      message: string;
      errorCategory?: ProviderErrorCategory;
      ttftMs?: number;
      latencyMs?: number;
      usage?: UnifiedExecutionRecord['usage'];
    }
  ): UnifiedExecutionEventRecord {
    const event: UnifiedExecutionEventRecord = {
      seq: record.events.length + 1,
      requestId: record.requestId,
      traceId: record.traceId,
      state: input.state,
      phase: input.phase,
      message: input.message,
      at: new Date().toISOString(),
      selectedDeploymentKey: record.selectedDeploymentKey,
      actualDeploymentKey: record.actualDeploymentKey,
      ...(input.errorCategory ? { errorCategory: input.errorCategory } : {}),
      ...(input.ttftMs !== undefined ? { ttftMs: input.ttftMs } : {}),
      ...(input.latencyMs !== undefined ? { latencyMs: input.latencyMs } : {}),
      ...(input.usage ? { usage: input.usage } : {}),
    };
    const validated = UnifiedExecutionEventSchema.safeParse(event);
    const finalEvent = validated.success
      ? (validated.data as UnifiedExecutionEventRecord)
      : event;
    record.events.push(finalEvent);
    const subs = this.listeners.get(record.requestId);
    if (subs) {
      const snapshot = structuredClone(record);
      for (const listener of subs) {
        try {
          listener(finalEvent, snapshot);
        } catch {
          // Listener errors must never disrupt orchestration state.
        }
      }
    }
    return finalEvent;
  }

  createRequest(input: {
    requestId?: string;
    traceId?: string;
    userId: string;
    sessionId?: string | null;
    assistantMessageId?: string | null;
    mode: SharedExecutionMode;
    requestedDeploymentKey?: string | null;
    selectedDeploymentKey?: string | null;
    workspaceTaskId?: string | null;
    idempotencyKey?: string | null;
    hasNonIdempotentTools?: boolean;
  }): { record: UnifiedExecutionRecord; controller: AbortController } {
    const requestId =
      input.requestId?.trim() || `req-${randomUUID()}`;
    const existing = this.records.get(requestId);
    if (existing) {
      const existingCtrl = this.controllers.get(requestId);
      if (existingCtrl) {
        return { record: existing, controller: existingCtrl };
      }
      throw new Error(`Duplicate execution requestId "${requestId}"`);
    }
    const now = new Date().toISOString();
    const record: UnifiedExecutionRecord = {
      requestId,
      traceId: input.traceId?.trim() || `tr-${randomUUID()}`,
      userId: input.userId,
      sessionId: input.sessionId ?? null,
      assistantMessageId: input.assistantMessageId ?? null,
      mode: input.mode,
      state: 'CREATED',
      requestedDeploymentKey: input.requestedDeploymentKey ?? null,
      selectedDeploymentKey: input.selectedDeploymentKey ?? null,
      actualDeploymentKey: null,
      fallbackOccurred: false,
      workspaceTaskId: input.workspaceTaskId ?? null,
      idempotencyKey: input.idempotencyKey ?? null,
      errorCategory: null,
      errorMessage: null,
      terminalReason: null,
      ttftMs: null,
      latencyMs: null,
      usage: null,
      hasNonIdempotentTools: input.hasNonIdempotentTools === true,
      createdAt: now,
      updatedAt: now,
      finishedAt: null,
      events: [],
    };
    const controller = new AbortController();
    this.records.set(requestId, record);
    this.controllers.set(requestId, controller);
    this.emitEvent(record, {
      state: 'CREATED',
      phase: 'created',
      message: `Created ${input.mode} execution request.`,
    });
    this.persist(record);
    return { record, controller };
  }

  transition(
    requestId: string,
    toState: UnifiedLifecycleState,
    details: {
      phase?: string;
      message?: string;
      selectedDeploymentKey?: string | null;
      actualDeploymentKey?: string | null;
      fallbackOccurred?: boolean;
      errorCategory?: ProviderErrorCategory | null;
      errorMessage?: string | null;
      terminalReason?: string | null;
      ttftMs?: number | null;
      latencyMs?: number | null;
      usage?: UnifiedExecutionRecord['usage'];
      hasNonIdempotentTools?: boolean;
    } = {}
  ): UnifiedExecutionRecord {
    const record = this.records.get(requestId) ?? this.store?.loadById(requestId);
    if (!record) {
      throw new Error(`Unknown execution requestId "${requestId}"`);
    }
    if (!this.records.has(requestId)) {
      this.records.set(requestId, record);
    }

    // Prevent duplicate terminal transitions cleanly and loudly.
    if (isTerminalLifecycleState(record.state)) {
      throw new InvalidLifecycleTransitionError(
        requestId,
        record.state,
        toState
      );
    }

    if (!canTransitionLifecycleState(record.state, toState)) {
      throw new InvalidLifecycleTransitionError(
        requestId,
        record.state,
        toState
      );
    }

    const now = new Date().toISOString();
    record.state = toState;
    record.updatedAt = now;
    if (details.selectedDeploymentKey !== undefined) {
      record.selectedDeploymentKey = details.selectedDeploymentKey;
    }
    if (details.actualDeploymentKey !== undefined) {
      record.actualDeploymentKey = details.actualDeploymentKey;
    }
    if (details.fallbackOccurred !== undefined) {
      record.fallbackOccurred = details.fallbackOccurred;
    }
    if (details.errorCategory !== undefined) {
      record.errorCategory = details.errorCategory;
    }
    if (details.errorMessage !== undefined) {
      record.errorMessage = details.errorMessage;
    }
    if (details.terminalReason !== undefined) {
      record.terminalReason = details.terminalReason;
    }
    if (details.ttftMs !== undefined) {
      record.ttftMs = details.ttftMs;
    }
    if (details.latencyMs !== undefined) {
      record.latencyMs = details.latencyMs;
    }
    if (details.usage !== undefined) {
      record.usage = details.usage;
    }
    if (details.hasNonIdempotentTools !== undefined) {
      record.hasNonIdempotentTools = details.hasNonIdempotentTools;
    }

    if (isTerminalLifecycleState(toState)) {
      record.finishedAt = now;
      this.controllers.delete(requestId);
    }

    this.emitEvent(record, {
      state: toState,
      phase: details.phase ?? toState.toLowerCase(),
      message: details.message ?? `Transitioned to ${toState}.`,
      ...(record.errorCategory ? { errorCategory: record.errorCategory } : {}),
      ...(record.ttftMs !== null ? { ttftMs: record.ttftMs } : {}),
      ...(record.latencyMs !== null ? { latencyMs: record.latencyMs } : {}),
      ...(record.usage ? { usage: record.usage } : {}),
    });
    this.persist(record);
    return structuredClone(record);
  }

  /**
   * Idempotently finalize a request into a terminal state if it is still
   * non-terminal (guaranteed no duplicate terminal event).
   */
  ensureTerminal(
    requestId: string,
    toState:
      | 'COMPLETED'
      | 'FAILED'
      | 'CANCELLED'
      | 'TIMED_OUT'
      | 'NO_ELIGIBLE_MODEL',
    details: Parameters<UnifiedChatOrchestrator['transition']>[2] = {}
  ): UnifiedExecutionRecord | null {
    const record = this.records.get(requestId) ?? this.store?.loadById(requestId);
    if (!record) return null;
    if (isTerminalLifecycleState(record.state)) {
      this.controllers.delete(requestId);
      return structuredClone(record);
    }
    return this.transition(requestId, toState, details);
  }

  cancel(userId: string, requestId: string, reason = 'Cancelled by user'): boolean {
    const record = this.records.get(requestId) ?? this.store?.loadById(requestId, userId);
    if (!record || record.userId !== userId) return false;
    if (isTerminalLifecycleState(record.state)) return false;
    const ctrl = this.controllers.get(requestId);
    if (ctrl && !ctrl.signal.aborted) {
      ctrl.abort(new Error(reason));
    }
    this.ensureTerminal(requestId, 'CANCELLED', {
      phase: 'cancelled',
      message: reason,
      terminalReason: reason,
      errorCategory: 'cancelled',
    });
    return true;
  }

  get(userId: string, requestId: string): UnifiedExecutionRecord | null {
    const record =
      this.records.get(requestId) ?? this.store?.loadById(requestId, userId);
    if (!record || record.userId !== userId) return null;
    return structuredClone(record);
  }

  listByUser(userId: string, limit = 50): UnifiedExecutionRecord[] {
    if (this.store) {
      return this.store.listByUser(userId, limit);
    }
    return [...this.records.values()]
      .filter(r => r.userId === userId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, limit)
      .map(r => structuredClone(r));
  }

  /**
   * Startup orphan recovery: inspects persisted non-terminal requests,
   * never auto-reruns non-idempotent tools/code execution, releases abandoned
   * controllers, and marks unrecoverable requests as `FAILED` with
   * `interrupted_by_restart`.
   */
  recoverOrphanedExecutions(): {
    inspected: number;
    markedFailed: string[];
    recoverableIds: string[];
  } {
    if (!this.store) {
      return { inspected: 0, markedFailed: [], recoverableIds: [] };
    }
    const pending = this.store.loadNonTerminal();
    const markedFailed: string[] = [];
    const recoverableIds: string[] = [];

    for (const rec of pending) {
      this.controllers.delete(rec.requestId);
      const canSafelyResume =
        !rec.hasNonIdempotentTools &&
        !rec.workspaceTaskId &&
        Boolean(rec.idempotencyKey) &&
        (rec.state === 'CREATED' || rec.state === 'ROUTING');

      if (canSafelyResume) {
        recoverableIds.push(rec.requestId);
      }

      const now = new Date().toISOString();
      const updated: UnifiedExecutionRecord = {
        ...rec,
        state: 'FAILED',
        updatedAt: now,
        finishedAt: now,
        errorCategory: 'server',
        terminalReason: canSafelyResume
          ? 'interrupted_before_execution_safe_to_retry'
          : 'interrupted_by_restart',
        errorMessage: rec.hasNonIdempotentTools
          ? 'Request was interrupted during tool/code execution and will not be rerun automatically.'
          : 'Request was interrupted because the server restarted before completion.',
        events: [
          ...rec.events,
          {
            seq: rec.events.length + 1,
            requestId: rec.requestId,
            traceId: rec.traceId,
            state: 'FAILED',
            phase: 'orphan_recovery',
            message: canSafelyResume
              ? 'Marked failed on restart (safe for manual retry; no tools ran).'
              : 'Marked failed on restart (non-idempotent execution not rerun).',
            at: now,
            selectedDeploymentKey: rec.selectedDeploymentKey,
            actualDeploymentKey: rec.actualDeploymentKey,
          },
        ],
      };
      this.records.set(rec.requestId, updated);
      this.persist(updated);
      markedFailed.push(rec.requestId);
    }

    return {
      inspected: pending.length,
      markedFailed,
      recoverableIds,
    };
  }
}

export function createDefaultUnifiedExecutionStore():
  UnifiedExecutionStore | undefined {
  const selected = process.env.DATABASE_BACKEND?.trim().toLowerCase();
  if (selected === 'postgres') return undefined;
  return new SQLiteUnifiedExecutionStore();
}

export const defaultUnifiedOrchestrator = new UnifiedChatOrchestrator(
  createDefaultUnifiedExecutionStore()
);
