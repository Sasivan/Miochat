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
 * Multi-step Workflow Engine (S5F):
 * - Sequential and conditional branching DAG workflows combining custom
 *   agent steps, registry tool steps, and safe predicate conditions (no eval).
 * - Safe dot-path variable & step output template interpolation.
 * - Bounded execution count, retries, per-step/run timeouts, AbortController
 *   cancellation, and unified pause/resume when an inner agent/tool needs approval.
 */

import { randomUUID } from 'node:crypto';
import type { ToolApprovalScope } from '../types/tools.js';
import { ResourcePolicyError } from '../utils/resourceLimits.js';
import type { AuthzActor } from './authorizationService.js';
import {
  approveAgentRun,
  cancelAgentRun,
  startAgentRun,
  type AgentStepPlanner,
} from './agentExecutionService.js';
import {
  getCustomAgent,
  type AgentPermissionMode,
} from './customAgentService.js';
import { encryptionService } from './encryptionService.js';
import { recordAuditEvent } from './securityAuditService.js';
import { getStage5Database } from './stage5Store.js';
import {
  createPendingApproval,
  decideApproval,
} from './toolApprovalService.js';
import { actorCanUseTools } from './toolGatewayService.js';
import { executeRegistryTool } from './toolRegistryService.js';

export type WorkflowStepType = 'agent' | 'tool' | 'condition';
export type ConditionOp =
  'eq' | 'neq' | 'contains' | 'exists' | 'truthy' | 'gt' | 'lt';

export interface WorkflowConditionExpr {
  left: string;
  op: ConditionOp;
  right?: string | number | boolean;
}

export interface WorkflowStep {
  id: string;
  name?: string;
  type: WorkflowStepType;
  timeoutMs?: number;
  retryCount?: number;
  nextStepId?: string;
  // Agent step
  agentId?: string;
  promptTemplate?: string;
  // Tool step
  toolName?: string;
  argsTemplate?: Record<string, unknown>;
  permissionMode?: AgentPermissionMode;
  // Condition step
  expression?: WorkflowConditionExpr;
  thenStepId?: string;
  elseStepId?: string;
}

export interface Workflow {
  id: string;
  userId: string;
  name: string;
  description: string;
  steps: WorkflowStep[];
  enabled: boolean;
  maxRunTimeoutMs: number;
  createdAt: number;
  updatedAt: number;
}

export type WorkflowRunStatus =
  'running' | 'awaiting_approval' | 'completed' | 'failed' | 'cancelled';

export interface WorkflowPendingApproval {
  kind: 'tool' | 'agent';
  approvalId: string;
  stepId: string;
  toolName: string;
  agentRunId?: string;
  reason: string;
}

export interface WorkflowStepResult {
  stepId: string;
  type: WorkflowStepType;
  status: 'succeeded' | 'failed' | 'denied' | 'awaiting_approval' | 'skipped';
  attempts: number;
  output?: string;
  structuredOutput?: Record<string, unknown>;
  matchedBranch?: 'then' | 'else';
  durationMs: number;
  error?: string;
}

export interface WorkflowRun {
  id: string;
  workflowId: string;
  userId: string;
  status: WorkflowRunStatus;
  currentStepId?: string;
  input: Record<string, unknown>;
  variables: Record<string, unknown>;
  stepResults: WorkflowStepResult[];
  pendingApproval?: WorkflowPendingApproval;
  finalOutput?: string;
  error?: string;
  createdAt: number;
  updatedAt: number;
  finishedAt?: number;
}

export const MAX_WORKFLOWS_PER_USER = 100;
export const MAX_WORKFLOW_STEPS = 32;
export const MAX_WORKFLOW_EXECUTIONS = 48;

const STEP_ID_PATTERN = /^[a-zA-Z0-9_-]{1,64}$/;
const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const CONDITION_OPS: readonly ConditionOp[] = [
  'eq',
  'neq',
  'contains',
  'exists',
  'truthy',
  'gt',
  'lt',
];

const activeWorkflowControllers = new Map<
  string,
  { controller: AbortController; activeAgentRunId?: string }
>();

interface StoredWorkflowRow {
  id: string;
  user_id: string;
  name: string;
  description: string;
  steps_json: string;
  enabled: number;
  max_run_timeout_ms: number;
  created_at: number;
  updated_at: number;
}

interface StoredWorkflowRunRow {
  id: string;
  workflow_id: string;
  user_id: string;
  status: string;
  current_step_id: string | null;
  input_json: string;
  variables_json: string;
  step_results_json: string;
  pending_approval: string | null;
  final_output: string | null;
  error: string | null;
  created_at: number;
  updated_at: number;
  finished_at: number | null;
}

function decryptJson<T>(cipherText: string | null, fallback: T): T {
  if (!cipherText) return fallback;
  try {
    return JSON.parse(encryptionService.decrypt(cipherText)) as T;
  } catch {
    return fallback;
  }
}

function mapWorkflowRow(row: StoredWorkflowRow): Workflow {
  return {
    id: row.id,
    userId: row.user_id,
    name: encryptionService.decrypt(row.name),
    description: encryptionService.decrypt(row.description),
    steps: decryptJson<WorkflowStep[]>(row.steps_json, []),
    enabled: row.enabled === 1,
    maxRunTimeoutMs: row.max_run_timeout_ms,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapWorkflowRunRow(row: StoredWorkflowRunRow): WorkflowRun {
  const pendingApproval = row.pending_approval
    ? decryptJson<WorkflowPendingApproval | undefined>(
        row.pending_approval,
        undefined
      )
    : undefined;
  const finalOutput = row.final_output
    ? (() => {
        try {
          return encryptionService.decrypt(row.final_output);
        } catch {
          return undefined;
        }
      })()
    : undefined;
  return {
    id: row.id,
    workflowId: row.workflow_id,
    userId: row.user_id,
    status: row.status as WorkflowRunStatus,
    ...(row.current_step_id ? { currentStepId: row.current_step_id } : {}),
    input: decryptJson<Record<string, unknown>>(row.input_json, {}),
    variables: decryptJson<Record<string, unknown>>(row.variables_json, {}),
    stepResults: decryptJson<WorkflowStepResult[]>(row.step_results_json, []),
    ...(pendingApproval ? { pendingApproval } : {}),
    ...(finalOutput !== undefined ? { finalOutput } : {}),
    ...(row.error ? { error: row.error } : {}),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    ...(row.finished_at !== null ? { finishedAt: row.finished_at } : {}),
  };
}

function getWorkflowStepTargets(step: WorkflowStep): string[] {
  const targets: string[] = [];
  if (step.type === 'condition') {
    if (step.thenStepId) targets.push(step.thenStepId);
    if (step.elseStepId) targets.push(step.elseStepId);
    if (step.nextStepId) targets.push(step.nextStepId);
  } else if (step.nextStepId) {
    targets.push(step.nextStepId);
  }
  return targets;
}

export function findWorkflowCyclePath(
  steps: readonly WorkflowStep[]
): string[] | null {
  const adjacency = new Map<string, string[]>();
  for (const step of steps) {
    adjacency.set(step.id, []);
  }
  for (const step of steps) {
    const outgoing = adjacency.get(step.id)!;
    for (const target of getWorkflowStepTargets(step)) {
      if (adjacency.has(target)) {
        outgoing.push(target);
      }
    }
  }

  const state = new Map<string, 0 | 1 | 2>();
  const stack: string[] = [];

  const dfs = (nodeId: string): string[] | null => {
    const current = state.get(nodeId) ?? 0;
    if (current === 1) {
      const idx = stack.indexOf(nodeId);
      return [...stack.slice(Math.max(0, idx)), nodeId];
    }
    if (current === 2) return null;

    state.set(nodeId, 1);
    stack.push(nodeId);
    for (const nextId of adjacency.get(nodeId) ?? []) {
      const cycle = dfs(nextId);
      if (cycle) return cycle;
    }
    stack.pop();
    state.set(nodeId, 2);
    return null;
  };

  for (const step of steps) {
    if ((state.get(step.id) ?? 0) === 0) {
      const cycle = dfs(step.id);
      if (cycle) return cycle;
    }
  }
  return null;
}

export function detectWorkflowCycle(steps: readonly WorkflowStep[]): boolean {
  return findWorkflowCyclePath(steps) !== null;
}

async function validateSteps(
  userId: string,
  rawSteps: unknown,
  options: { strictDag?: boolean } = {}
): Promise<WorkflowStep[]> {
  if (!Array.isArray(rawSteps) || rawSteps.length === 0) {
    throw new ResourcePolicyError(
      'Workflow must define at least one step',
      400
    );
  }
  if (rawSteps.length > MAX_WORKFLOW_STEPS) {
    throw new ResourcePolicyError(
      `Workflow may contain at most ${MAX_WORKFLOW_STEPS} steps`,
      400
    );
  }

  const seenIds = new Set<string>();
  const steps: WorkflowStep[] = [];
  for (const item of rawSteps) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new ResourcePolicyError(
        'Each workflow step must be an object',
        400
      );
    }
    const raw = item as Record<string, unknown>;
    const id = typeof raw.id === 'string' ? raw.id.trim() : '';
    if (!id || !STEP_ID_PATTERN.test(id)) {
      throw new ResourcePolicyError(
        `Invalid workflow step id "${id || '(empty)'}"`,
        400
      );
    }
    if (seenIds.has(id)) {
      throw new ResourcePolicyError(`Duplicate workflow step id "${id}"`, 400);
    }
    seenIds.add(id);

    const type = raw.type;
    if (type !== 'agent' && type !== 'tool' && type !== 'condition') {
      throw new ResourcePolicyError(
        `Step "${id}" has unsupported type "${String(type)}"`,
        400
      );
    }

    const retryCount =
      raw.retryCount !== undefined
        ? Math.min(Math.max(Math.trunc(Number(raw.retryCount) || 0), 0), 3)
        : 0;
    const timeoutMs =
      raw.timeoutMs !== undefined
        ? Math.min(
            Math.max(Math.trunc(Number(raw.timeoutMs) || 15_000), 500),
            60_000
          )
        : undefined;

    const clean: WorkflowStep = {
      id,
      ...(typeof raw.name === 'string' && raw.name.trim()
        ? { name: raw.name.trim().slice(0, 120) }
        : {}),
      type,
      retryCount,
      ...(timeoutMs !== undefined ? { timeoutMs } : {}),
      ...(typeof raw.nextStepId === 'string' && raw.nextStepId.trim()
        ? { nextStepId: raw.nextStepId.trim() }
        : {}),
    };

    if (type === 'agent') {
      const agentId = typeof raw.agentId === 'string' ? raw.agentId.trim() : '';
      if (!agentId) {
        throw new ResourcePolicyError(
          `Agent step "${id}" requires agentId`,
          400
        );
      }
      const agent = await getCustomAgent(userId, agentId);
      if (!agent) {
        throw new ResourcePolicyError(
          `Agent step "${id}" references unknown agent "${agentId}"`,
          400
        );
      }
      const promptTemplate =
        typeof raw.promptTemplate === 'string' ? raw.promptTemplate : '';
      if (!promptTemplate.trim()) {
        throw new ResourcePolicyError(
          `Agent step "${id}" requires promptTemplate`,
          400
        );
      }
      clean.agentId = agentId;
      clean.promptTemplate = promptTemplate.slice(0, 16_000);
    } else if (type === 'tool') {
      const toolName =
        typeof raw.toolName === 'string' ? raw.toolName.trim() : '';
      if (!toolName) {
        throw new ResourcePolicyError(
          `Tool step "${id}" requires toolName`,
          400
        );
      }
      const argsTemplate =
        raw.argsTemplate &&
        typeof raw.argsTemplate === 'object' &&
        !Array.isArray(raw.argsTemplate)
          ? (raw.argsTemplate as Record<string, unknown>)
          : {};
      const permissionMode =
        raw.permissionMode === 'restricted' ||
        raw.permissionMode === 'auto_safe' ||
        raw.permissionMode === 'ask'
          ? raw.permissionMode
          : 'ask';
      clean.toolName = toolName;
      clean.argsTemplate = argsTemplate;
      clean.permissionMode = permissionMode;
    } else {
      const expr =
        raw.expression &&
        typeof raw.expression === 'object' &&
        !Array.isArray(raw.expression)
          ? (raw.expression as Record<string, unknown>)
          : null;
      if (
        !expr ||
        typeof expr.left !== 'string' ||
        !CONDITION_OPS.includes(expr.op as ConditionOp)
      ) {
        throw new ResourcePolicyError(
          `Condition step "${id}" requires a valid { left, op } expression`,
          400
        );
      }
      clean.expression = {
        left: expr.left.slice(0, 200),
        op: expr.op as ConditionOp,
        ...(expr.right !== undefined
          ? { right: expr.right as string | number | boolean }
          : {}),
      };
      if (typeof raw.thenStepId === 'string' && raw.thenStepId.trim()) {
        clean.thenStepId = raw.thenStepId.trim();
      }
      if (typeof raw.elseStepId === 'string' && raw.elseStepId.trim()) {
        clean.elseStepId = raw.elseStepId.trim();
      }
    }

    steps.push(clean);
  }

  for (const step of steps) {
    for (const ref of [step.nextStepId, step.thenStepId, step.elseStepId]) {
      if (ref && !seenIds.has(ref)) {
        throw new ResourcePolicyError(
          `Workflow step "${step.id}" references missing step "${ref}"`,
          400
        );
      }
    }
  }

  if (options.strictDag) {
    const cyclePath = findWorkflowCyclePath(steps);
    if (cyclePath) {
      throw new ResourcePolicyError(
        `Workflow graph contains a cycle: ${cyclePath.join(' -> ')}`,
        400
      );
    }
  }

  return steps;
}

export async function listWorkflows(userId: string): Promise<Workflow[]> {
  const db = getStage5Database();
  const rows = db
    .prepare(
      'SELECT * FROM workflows WHERE user_id = ? ORDER BY updated_at DESC'
    )
    .all(userId) as StoredWorkflowRow[];
  return rows.map(mapWorkflowRow);
}

export async function getWorkflow(
  userId: string,
  workflowId: string
): Promise<Workflow | null> {
  const db = getStage5Database();
  const row = db
    .prepare('SELECT * FROM workflows WHERE id = ? AND user_id = ?')
    .get(workflowId, userId) as StoredWorkflowRow | undefined;
  return row ? mapWorkflowRow(row) : null;
}

export async function createWorkflow(
  userId: string,
  input: {
    name?: unknown;
    description?: unknown;
    steps?: unknown;
    enabled?: unknown;
    maxRunTimeoutMs?: unknown;
    strictDag?: unknown;
  }
): Promise<Workflow> {
  const db = getStage5Database();
  const countRow = db
    .prepare('SELECT COUNT(*) as count FROM workflows WHERE user_id = ?')
    .get(userId) as { count: number };
  if (countRow.count >= MAX_WORKFLOWS_PER_USER) {
    throw new ResourcePolicyError(
      `A user may store at most ${MAX_WORKFLOWS_PER_USER} workflows`,
      409
    );
  }

  const name = typeof input.name === 'string' ? input.name.trim() : '';
  if (!name || name.length > 120) {
    throw new ResourcePolicyError(
      'Workflow name must be 1-120 characters',
      400
    );
  }
  const description =
    typeof input.description === 'string'
      ? input.description.trim().slice(0, 1000)
      : '';
  const steps = await validateSteps(userId, input.steps, {
    strictDag: input.strictDag === true,
  });
  const enabled = input.enabled === undefined ? true : input.enabled !== false;
  const maxRunTimeoutMs =
    input.maxRunTimeoutMs !== undefined
      ? Math.min(
          Math.max(Math.trunc(Number(input.maxRunTimeoutMs) || 60_000), 1000),
          120_000
        )
      : 60_000;

  const id = randomUUID();
  const now = Date.now();
  db.prepare(
    `INSERT INTO workflows (
      id, user_id, name, description, steps_json, enabled,
      max_run_timeout_ms, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    userId,
    encryptionService.encrypt(name),
    encryptionService.encrypt(description),
    encryptionService.encrypt(JSON.stringify(steps)),
    enabled ? 1 : 0,
    maxRunTimeoutMs,
    now,
    now
  );

  await recordAuditEvent({
    action: 'workflow.create',
    result: 'success',
    actorUserId: userId,
    targetType: 'workflow',
    targetId: id,
    details: { stepCount: steps.length },
  });

  return (await getWorkflow(userId, id))!;
}

export async function updateWorkflow(
  userId: string,
  workflowId: string,
  input: {
    name?: unknown;
    description?: unknown;
    steps?: unknown;
    enabled?: unknown;
    maxRunTimeoutMs?: unknown;
    strictDag?: unknown;
  }
): Promise<Workflow | null> {
  const existing = await getWorkflow(userId, workflowId);
  if (!existing) return null;

  const name =
    input.name !== undefined
      ? typeof input.name === 'string' &&
        input.name.trim() &&
        input.name.trim().length <= 120
        ? input.name.trim()
        : (() => {
            throw new ResourcePolicyError(
              'Workflow name must be 1-120 characters',
              400
            );
          })()
      : existing.name;
  const description =
    input.description !== undefined
      ? typeof input.description === 'string'
        ? input.description.trim().slice(0, 1000)
        : ''
      : existing.description;
  const steps =
    input.steps !== undefined
      ? await validateSteps(userId, input.steps, {
          strictDag: input.strictDag === true,
        })
      : existing.steps;
  const enabled =
    input.enabled === undefined ? existing.enabled : input.enabled !== false;
  const maxRunTimeoutMs =
    input.maxRunTimeoutMs !== undefined
      ? Math.min(
          Math.max(Math.trunc(Number(input.maxRunTimeoutMs) || 60_000), 1000),
          120_000
        )
      : existing.maxRunTimeoutMs;

  const db = getStage5Database();
  db.prepare(
    `UPDATE workflows
     SET name = ?, description = ?, steps_json = ?, enabled = ?,
         max_run_timeout_ms = ?, updated_at = ?
     WHERE id = ? AND user_id = ?`
  ).run(
    encryptionService.encrypt(name),
    encryptionService.encrypt(description),
    encryptionService.encrypt(JSON.stringify(steps)),
    enabled ? 1 : 0,
    maxRunTimeoutMs,
    Date.now(),
    workflowId,
    userId
  );

  return getWorkflow(userId, workflowId);
}

export async function deleteWorkflow(
  userId: string,
  workflowId: string
): Promise<boolean> {
  const db = getStage5Database();
  const result = db
    .prepare('DELETE FROM workflows WHERE id = ? AND user_id = ?')
    .run(workflowId, userId);
  return result.changes > 0;
}

function resolveDotPath(
  scope: Record<string, unknown>,
  pathExpr: string
): unknown {
  const clean = pathExpr
    .trim()
    .replace(/^\{\{|\}\}$/g, '')
    .trim();
  const parts = clean.split('.').filter(Boolean);
  let cursor: unknown = scope;
  for (const segment of parts) {
    if (UNSAFE_KEYS.has(segment)) return undefined;
    if (!cursor || typeof cursor !== 'object' || Array.isArray(cursor)) {
      return undefined;
    }
    cursor = (cursor as Record<string, unknown>)[segment];
  }
  return cursor;
}

function renderTemplateString(
  template: string,
  scope: Record<string, unknown>
): string {
  return template.replace(/\{\{\s*([^}]+?)\s*\}\}/g, (_match, expr: string) => {
    const val = resolveDotPath(scope, expr);
    if (val === undefined || val === null) return '';
    return typeof val === 'string' ? val : JSON.stringify(val);
  });
}

function renderTemplateValue(
  value: unknown,
  scope: Record<string, unknown>
): unknown {
  if (typeof value === 'string') return renderTemplateString(value, scope);
  if (Array.isArray(value))
    return value.map(item => renderTemplateValue(item, scope));
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (UNSAFE_KEYS.has(k)) continue;
      out[k] = renderTemplateValue(v, scope);
    }
    return out;
  }
  return value;
}

function evaluateCondition(
  expr: WorkflowConditionExpr,
  scope: Record<string, unknown>
): boolean {
  const leftVal = resolveDotPath(scope, expr.left);
  const rightVal = expr.right;
  switch (expr.op) {
    case 'exists':
      return leftVal !== undefined && leftVal !== null;
    case 'truthy':
      return Boolean(leftVal);
    case 'eq':
      return leftVal === rightVal || String(leftVal) === String(rightVal);
    case 'neq':
      return leftVal !== rightVal && String(leftVal) !== String(rightVal);
    case 'contains':
      return typeof leftVal === 'string' && typeof rightVal === 'string'
        ? leftVal.includes(rightVal)
        : false;
    case 'gt': {
      const a = Number(leftVal);
      const b = Number(rightVal);
      return Number.isFinite(a) && Number.isFinite(b) && a > b;
    }
    case 'lt': {
      const a = Number(leftVal);
      const b = Number(rightVal);
      return Number.isFinite(a) && Number.isFinite(b) && a < b;
    }
  }
}

function updateWorkflowRunRow(
  runId: string,
  userId: string,
  patch: {
    status?: WorkflowRunStatus;
    currentStepId?: string | null;
    variables?: Record<string, unknown>;
    stepResults?: WorkflowStepResult[];
    pendingApproval?: WorkflowPendingApproval | null;
    finalOutput?: string | null;
    error?: string | null;
    finishedAt?: number | null;
  }
): void {
  const db = getStage5Database();
  const sets = ['updated_at = ?'];
  const params: unknown[] = [Date.now()];

  if (patch.status !== undefined) {
    sets.push('status = ?');
    params.push(patch.status);
  }
  if (patch.currentStepId !== undefined) {
    sets.push('current_step_id = ?');
    params.push(patch.currentStepId);
  }
  if (patch.variables !== undefined) {
    sets.push('variables_json = ?');
    params.push(encryptionService.encrypt(JSON.stringify(patch.variables)));
  }
  if (patch.stepResults !== undefined) {
    sets.push('step_results_json = ?');
    params.push(encryptionService.encrypt(JSON.stringify(patch.stepResults)));
  }
  if (patch.pendingApproval !== undefined) {
    sets.push('pending_approval = ?');
    params.push(
      patch.pendingApproval === null
        ? null
        : encryptionService.encrypt(JSON.stringify(patch.pendingApproval))
    );
  }
  if (patch.finalOutput !== undefined) {
    sets.push('final_output = ?');
    params.push(
      patch.finalOutput === null
        ? null
        : encryptionService.encrypt(patch.finalOutput)
    );
  }
  if (patch.error !== undefined) {
    sets.push('error = ?');
    params.push(patch.error);
  }
  if (patch.finishedAt !== undefined) {
    sets.push('finished_at = ?');
    params.push(patch.finishedAt);
  }

  params.push(runId, userId);
  db.prepare(
    `UPDATE workflow_runs SET ${sets.join(', ')} WHERE id = ? AND user_id = ?`
  ).run(...params);
}

function nextDefaultStepId(
  steps: readonly WorkflowStep[],
  currentStepId: string
): string | undefined {
  const idx = steps.findIndex(s => s.id === currentStepId);
  if (idx < 0 || idx + 1 >= steps.length) return undefined;
  const candidate = steps[idx + 1]!;
  // If any condition step explicitly targets the next step as a branch arm
  // (e.g. [cond, thenArm, elseArm]), do not fall through implicitly from the
  // preceding branch arm unless nextStepId was explicitly specified.
  const isConditionBranchArm = steps.some(
    s =>
      s.type === 'condition' &&
      (s.thenStepId === candidate.id || s.elseStepId === candidate.id)
  );
  if (isConditionBranchArm && steps[idx]!.type !== 'condition') {
    return undefined;
  }
  return candidate.id;
}

async function driveWorkflowRun(options: {
  workflow: Workflow;
  runId: string;
  actor: AuthzActor;
  startStepId?: string;
  input: Record<string, unknown>;
  variables: Record<string, unknown>;
  stepResults: WorkflowStepResult[];
  agentPlanner?: AgentStepPlanner;
}): Promise<WorkflowRun> {
  const { workflow, runId, actor, input, variables, stepResults } = options;
  const controller = new AbortController();
  const trackEntry: { controller: AbortController; activeAgentRunId?: string } =
    { controller };
  activeWorkflowControllers.set(runId, trackEntry);

  const runTimer = setTimeout(
    () =>
      controller.abort(
        new Error(`Workflow timed out after ${workflow.maxRunTimeoutMs}ms`)
      ),
    workflow.maxRunTimeoutMs
  );

  const stepMap = new Map(workflow.steps.map(s => [s.id, s]));
  let currentStepId: string | undefined = options.startStepId;
  let executions = stepResults.length;

  const buildScope = () => {
    const stepsScope: Record<string, unknown> = {};
    for (const r of stepResults) {
      stepsScope[r.stepId] = {
        output: r.output ?? '',
        status: r.status,
        ok: r.status === 'succeeded',
        ...(r.structuredOutput ? { data: r.structuredOutput } : {}),
      };
    }
    return { input, vars: variables, variables, steps: stepsScope };
  };

  try {
    while (currentStepId) {
      const dbRun = await getWorkflowRun(actor.userId, runId);
      if (controller.signal.aborted || dbRun?.status === 'cancelled') {
        const message =
          controller.signal.reason instanceof Error
            ? controller.signal.reason.message
            : 'Workflow cancelled';
        const isTimeout = message.includes('timed out');
        updateWorkflowRunRow(runId, actor.userId, {
          status: isTimeout ? 'failed' : 'cancelled',
          currentStepId: null,
          variables,
          stepResults,
          pendingApproval: null,
          error: isTimeout ? message : undefined,
          finishedAt: Date.now(),
        });
        return (await getWorkflowRun(actor.userId, runId))!;
      }

      if (executions >= MAX_WORKFLOW_EXECUTIONS) {
        const err = `Workflow exceeded max step execution cap (${MAX_WORKFLOW_EXECUTIONS})`;
        updateWorkflowRunRow(runId, actor.userId, {
          status: 'failed',
          currentStepId: null,
          variables,
          stepResults,
          pendingApproval: null,
          error: err,
          finishedAt: Date.now(),
        });
        return (await getWorkflowRun(actor.userId, runId))!;
      }

      const step = stepMap.get(currentStepId);
      if (!step) break;
      executions += 1;

      updateWorkflowRunRow(runId, actor.userId, {
        currentStepId: step.id,
        variables,
        stepResults,
      });

      const stepStart = Date.now();
      const scope = buildScope();

      if (step.type === 'condition') {
        const matched = step.expression
          ? evaluateCondition(step.expression, scope)
          : false;
        const result: WorkflowStepResult = {
          stepId: step.id,
          type: 'condition',
          status: 'succeeded',
          attempts: 1,
          matchedBranch: matched ? 'then' : 'else',
          output: matched ? 'true' : 'false',
          durationMs: Date.now() - stepStart,
        };
        stepResults.push(result);
        variables[`${step.id}_branch`] = result.matchedBranch;
        currentStepId = matched
          ? (step.thenStepId ??
            step.nextStepId ??
            nextDefaultStepId(workflow.steps, step.id))
          : (step.elseStepId ??
            step.nextStepId ??
            nextDefaultStepId(workflow.steps, step.id));
        continue;
      }

      if (step.type === 'agent') {
        const renderedPrompt = renderTemplateString(
          step.promptTemplate ?? '',
          scope
        );
        const maxAttempts = (step.retryCount ?? 0) + 1;
        let lastOutput = '';
        let lastError: string | undefined;
        let succeeded = false;
        let pausedPending: WorkflowPendingApproval | undefined;

        for (let attempt = 1; attempt <= maxAttempts; attempt++) {
          if (controller.signal.aborted) break;
          const agentRun = await startAgentRun({
            actor,
            agentId: step.agentId!,
            prompt: renderedPrompt,
            signal: controller.signal,
            ...(options.agentPlanner ? { planner: options.agentPlanner } : {}),
          });
          if (!agentRun) {
            lastError = `Agent "${step.agentId}" not found`;
            break;
          }
          trackEntry.activeAgentRunId = agentRun.id;
          if (controller.signal.aborted || agentRun.status === 'cancelled') {
            break;
          }

          if (
            agentRun.status === 'awaiting_approval' &&
            agentRun.pendingApproval
          ) {
            pausedPending = {
              kind: 'agent',
              approvalId: agentRun.pendingApproval.approvalId,
              agentRunId: agentRun.id,
              stepId: step.id,
              toolName: agentRun.pendingApproval.toolName,
              reason: agentRun.pendingApproval.reason,
            };
            break;
          }
          if (agentRun.status === 'completed') {
            lastOutput = agentRun.finalOutput ?? '';
            succeeded = true;
            break;
          }
          lastError =
            agentRun.error ?? `Agent run ended with ${agentRun.status}`;
        }

        if (pausedPending) {
          stepResults.push({
            stepId: step.id,
            type: 'agent',
            status: 'awaiting_approval',
            attempts: 1,
            durationMs: Date.now() - stepStart,
          });
          updateWorkflowRunRow(runId, actor.userId, {
            status: 'awaiting_approval',
            currentStepId: step.id,
            variables,
            stepResults,
            pendingApproval: pausedPending,
          });
          return (await getWorkflowRun(actor.userId, runId))!;
        }

        if (controller.signal.aborted) {
          updateWorkflowRunRow(runId, actor.userId, {
            status: 'cancelled',
            currentStepId: null,
            variables,
            stepResults,
            pendingApproval: null,
            finishedAt: Date.now(),
          });
          return (await getWorkflowRun(actor.userId, runId))!;
        }

        if (!succeeded) {
          const err = lastError ?? 'Workflow agent step failed';
          stepResults.push({
            stepId: step.id,
            type: 'agent',
            status: 'failed',
            attempts: maxAttempts,
            durationMs: Date.now() - stepStart,
            error: err,
          });
          updateWorkflowRunRow(runId, actor.userId, {
            status: 'failed',
            currentStepId: null,
            variables,
            stepResults,
            pendingApproval: null,
            error: err,
            finishedAt: Date.now(),
          });
          return (await getWorkflowRun(actor.userId, runId))!;
        }

        stepResults.push({
          stepId: step.id,
          type: 'agent',
          status: 'succeeded',
          attempts: 1,
          output: lastOutput,
          durationMs: Date.now() - stepStart,
        });
        variables[`lastOutput`] = lastOutput;
        currentStepId =
          step.nextStepId ?? nextDefaultStepId(workflow.steps, step.id);
        continue;
      }

      // Tool step
      const renderedArgs = renderTemplateValue(
        step.argsTemplate ?? {},
        scope
      ) as Record<string, unknown>;
      const maxAttempts = (step.retryCount ?? 0) + 1;
      let attemptsUsed = 0;
      let lastRes: Awaited<ReturnType<typeof executeRegistryTool>> | undefined;

      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        if (controller.signal.aborted) break;
        attemptsUsed = attempt;
        lastRes = await executeRegistryTool({
          actor,
          toolName: step.toolName!,
          args: renderedArgs,
          workflowRunId: runId,
          permissionMode: step.permissionMode ?? 'ask',
          timeoutMs: step.timeoutMs ?? 15_000,
          signal: controller.signal,
        });
        if (
          lastRes.ok ||
          lastRes.errorCode === 'APPROVAL_REQUIRED' ||
          lastRes.errorCode === 'PERMISSION_DENIED'
        ) {
          break;
        }
      }

      if (lastRes?.errorCode === 'APPROVAL_REQUIRED') {
        const callId = randomUUID();
        const pending = await createPendingApproval({
          userId: actor.userId,
          sessionId: null,
          serverId: null,
          toolName: step.toolName!,
          callId,
          argumentsJson: JSON.stringify(renderedArgs),
        });
        const pendingApproval: WorkflowPendingApproval = {
          kind: 'tool',
          approvalId: pending.id,
          stepId: step.id,
          toolName: step.toolName!,
          reason: lastRes.outputText,
        };
        stepResults.push({
          stepId: step.id,
          type: 'tool',
          status: 'awaiting_approval',
          attempts: attemptsUsed,
          durationMs: Date.now() - stepStart,
        });
        updateWorkflowRunRow(runId, actor.userId, {
          status: 'awaiting_approval',
          currentStepId: step.id,
          variables,
          stepResults,
          pendingApproval,
        });
        return (await getWorkflowRun(actor.userId, runId))!;
      }

      if (!lastRes?.ok) {
        const err = lastRes?.outputText ?? 'Workflow tool step failed';
        stepResults.push({
          stepId: step.id,
          type: 'tool',
          status: 'failed',
          attempts: attemptsUsed,
          output: lastRes?.outputText,
          durationMs: Date.now() - stepStart,
          error: err,
        });
        updateWorkflowRunRow(runId, actor.userId, {
          status: 'failed',
          currentStepId: null,
          variables,
          stepResults,
          pendingApproval: null,
          error: err,
          finishedAt: Date.now(),
        });
        return (await getWorkflowRun(actor.userId, runId))!;
      }

      stepResults.push({
        stepId: step.id,
        type: 'tool',
        status: 'succeeded',
        attempts: attemptsUsed,
        output: lastRes.outputText,
        ...(lastRes.structuredOutput
          ? { structuredOutput: lastRes.structuredOutput }
          : {}),
        durationMs: Date.now() - stepStart,
      });
      variables[`lastOutput`] = lastRes.outputText;
      currentStepId =
        step.nextStepId ?? nextDefaultStepId(workflow.steps, step.id);
    }

    const finalCheckRow = await getWorkflowRun(actor.userId, runId);
    if (controller.signal.aborted || finalCheckRow?.status === 'cancelled') {
      updateWorkflowRunRow(runId, actor.userId, {
        status: 'cancelled',
        currentStepId: null,
        variables,
        stepResults,
        pendingApproval: null,
        finishedAt: Date.now(),
      });
      return (await getWorkflowRun(actor.userId, runId))!;
    }

    const finalOutput =
      typeof variables.lastOutput === 'string'
        ? variables.lastOutput
        : stepResults.length > 0
          ? (stepResults[stepResults.length - 1].output ?? '')
          : '';

    updateWorkflowRunRow(runId, actor.userId, {
      status: 'completed',
      currentStepId: null,
      variables,
      stepResults,
      pendingApproval: null,
      finalOutput,
      finishedAt: Date.now(),
    });
    return (await getWorkflowRun(actor.userId, runId))!;
  } finally {
    clearTimeout(runTimer);
    activeWorkflowControllers.delete(runId);
  }
}

export async function startWorkflowRun(options: {
  actor: AuthzActor;
  workflowId: string;
  input?: Record<string, unknown>;
  variables?: Record<string, unknown>;
  agentPlanner?: AgentStepPlanner;
}): Promise<WorkflowRun | null> {
  const workflow = await getWorkflow(options.actor.userId, options.workflowId);
  if (!workflow) return null;
  if (!workflow.enabled) {
    throw new ResourcePolicyError('Workflow is disabled', 400);
  }

  const runId = randomUUID();
  const now = Date.now();
  const input = options.input ?? {};
  const variables = { ...(options.variables ?? {}) };
  const firstStepId = workflow.steps[0]?.id;

  const db = getStage5Database();
  db.prepare(
    `INSERT INTO workflow_runs (
      id, workflow_id, user_id, status, current_step_id,
      input_json, variables_json, step_results_json,
      pending_approval, final_output, error,
      created_at, updated_at, finished_at
    ) VALUES (?, ?, ?, 'running', ?, ?, ?, ?, NULL, NULL, NULL, ?, ?, NULL)`
  ).run(
    runId,
    workflow.id,
    options.actor.userId,
    firstStepId ?? null,
    encryptionService.encrypt(JSON.stringify(input)),
    encryptionService.encrypt(JSON.stringify(variables)),
    encryptionService.encrypt(JSON.stringify([])),
    now,
    now
  );

  await recordAuditEvent({
    action: 'workflow.run.start',
    result: 'success',
    actorUserId: options.actor.userId,
    targetType: 'workflow',
    targetId: workflow.id,
    details: { runId },
  });

  return driveWorkflowRun({
    workflow,
    runId,
    actor: options.actor,
    ...(firstStepId ? { startStepId: firstStepId } : {}),
    input,
    variables,
    stepResults: [],
    ...(options.agentPlanner ? { agentPlanner: options.agentPlanner } : {}),
  });
}

export async function approveWorkflowRun(options: {
  actor: AuthzActor;
  runId: string;
  approve: boolean;
  scope?: ToolApprovalScope;
  agentPlanner?: AgentStepPlanner;
}): Promise<WorkflowRun | null> {
  const run = await getWorkflowRun(options.actor.userId, options.runId);
  if (!run) return null;
  if (run.status !== 'awaiting_approval' || !run.pendingApproval) {
    throw new ResourcePolicyError(
      'Workflow run is not awaiting tool approval',
      409
    );
  }
  const workflow = await getWorkflow(options.actor.userId, run.workflowId);
  if (!workflow) return null;

  const pending = run.pendingApproval;
  const step = workflow.steps.find(s => s.id === pending.stepId);
  if (!step) {
    throw new ResourcePolicyError('Workflow step no longer exists', 409);
  }

  const scope: ToolApprovalScope =
    options.scope === 'session' || options.scope === 'always'
      ? options.scope
      : 'once';

  const stepResults = [...run.stepResults];
  let lastResultIndex = -1;
  for (let i = stepResults.length - 1; i >= 0; i--) {
    if (
      stepResults[i].stepId === step.id &&
      stepResults[i].status === 'awaiting_approval'
    ) {
      lastResultIndex = i;
      break;
    }
  }
  if (lastResultIndex >= 0) stepResults.splice(lastResultIndex, 1);

  const variables = { ...run.variables };

  if (pending.kind === 'agent' && pending.agentRunId) {
    const resumed = await approveAgentRun({
      actor: options.actor,
      runId: pending.agentRunId,
      approve: options.approve,
      scope,
      ...(options.agentPlanner ? { planner: options.agentPlanner } : {}),
    });
    if (!resumed) return null;
    if (resumed.status === 'awaiting_approval' && resumed.pendingApproval) {
      stepResults.push({
        stepId: step.id,
        type: 'agent',
        status: 'awaiting_approval',
        attempts: 1,
        durationMs: 0,
      });
      const updatedPending: WorkflowPendingApproval = {
        kind: 'agent',
        approvalId: resumed.pendingApproval.approvalId,
        agentRunId: resumed.id,
        stepId: step.id,
        toolName: resumed.pendingApproval.toolName,
        reason: resumed.pendingApproval.reason,
      };
      updateWorkflowRunRow(run.id, options.actor.userId, {
        status: 'awaiting_approval',
        variables,
        stepResults,
        pendingApproval: updatedPending,
      });
      return getWorkflowRun(options.actor.userId, run.id);
    }
    if (resumed.status !== 'completed') {
      const err = resumed.error ?? `Agent ended with status ${resumed.status}`;
      stepResults.push({
        stepId: step.id,
        type: 'agent',
        status: 'failed',
        attempts: 1,
        durationMs: 0,
        error: err,
      });
      updateWorkflowRunRow(run.id, options.actor.userId, {
        status: 'failed',
        currentStepId: null,
        variables,
        stepResults,
        pendingApproval: null,
        error: err,
        finishedAt: Date.now(),
      });
      return getWorkflowRun(options.actor.userId, run.id);
    }

    const output = resumed.finalOutput ?? '';
    stepResults.push({
      stepId: step.id,
      type: 'agent',
      status: 'succeeded',
      attempts: 1,
      output,
      durationMs: 0,
    });
    variables.lastOutput = output;
  } else {
    const decided = await decideApproval(
      options.actor.userId,
      pending.approvalId,
      { approve: options.approve, scope }
    );
    if (!decided) {
      throw new ResourcePolicyError(
        'Pending approval already resolved or expired',
        409
      );
    }
    if (!options.approve) {
      stepResults.push({
        stepId: step.id,
        type: 'tool',
        status: 'denied',
        attempts: 1,
        output: 'The user denied this tool call.',
        durationMs: 0,
        error: 'Denied by user',
      });
      updateWorkflowRunRow(run.id, options.actor.userId, {
        status: 'failed',
        currentStepId: null,
        variables,
        stepResults,
        pendingApproval: null,
        error: `Tool "${pending.toolName}" denied by user`,
        finishedAt: Date.now(),
      });
      return getWorkflowRun(options.actor.userId, run.id);
    }

    const scopeVars = {
      input: run.input,
      vars: variables,
      variables,
      steps: Object.fromEntries(
        stepResults.map(r => [
          r.stepId,
          {
            output: r.output ?? '',
            status: r.status,
            ok: r.status === 'succeeded',
          },
        ])
      ),
    };
    const renderedArgs = renderTemplateValue(
      step.argsTemplate ?? {},
      scopeVars
    ) as Record<string, unknown>;
    if (!(await actorCanUseTools(options.actor))) {
      throw new ResourcePolicyError(
        'Tool access is disabled for this account',
        403
      );
    }
    if (step.permissionMode === 'restricted') {
      throw new ResourcePolicyError(
        `Tool step "${step.id}" is configured as restricted and cannot execute mutating tools`,
        403
      );
    }
    const toolRes = await executeRegistryTool({
      actor: options.actor,
      toolName: step.toolName!,
      args: renderedArgs,
      workflowRunId: run.id,
      permissionMode: step.permissionMode ?? 'ask',
      bypassTierGate: true,
      timeoutMs: step.timeoutMs ?? 15_000,
    });

    if (!toolRes.ok) {
      stepResults.push({
        stepId: step.id,
        type: 'tool',
        status: 'failed',
        attempts: 1,
        output: toolRes.outputText,
        durationMs: toolRes.durationMs,
        error: toolRes.outputText,
      });
      updateWorkflowRunRow(run.id, options.actor.userId, {
        status: 'failed',
        currentStepId: null,
        variables,
        stepResults,
        pendingApproval: null,
        error: toolRes.outputText,
        finishedAt: Date.now(),
      });
      return getWorkflowRun(options.actor.userId, run.id);
    }

    stepResults.push({
      stepId: step.id,
      type: 'tool',
      status: 'succeeded',
      attempts: 1,
      output: toolRes.outputText,
      ...(toolRes.structuredOutput
        ? { structuredOutput: toolRes.structuredOutput }
        : {}),
      durationMs: toolRes.durationMs,
    });
    variables.lastOutput = toolRes.outputText;
  }

  const nextId = step.nextStepId ?? nextDefaultStepId(workflow.steps, step.id);

  updateWorkflowRunRow(run.id, options.actor.userId, {
    status: 'running',
    pendingApproval: null,
    variables,
    stepResults,
  });

  return driveWorkflowRun({
    workflow,
    runId: run.id,
    actor: options.actor,
    ...(nextId ? { startStepId: nextId } : {}),
    input: run.input,
    variables,
    stepResults,
    ...(options.agentPlanner ? { agentPlanner: options.agentPlanner } : {}),
  });
}

export async function cancelWorkflowRun(
  userId: string,
  runId: string
): Promise<WorkflowRun | null> {
  const existing = await getWorkflowRun(userId, runId);
  if (!existing) return null;

  const active = activeWorkflowControllers.get(runId);
  if (active) {
    active.controller.abort(new Error('Workflow cancelled by user'));
    if (active.activeAgentRunId) {
      await cancelAgentRun(userId, active.activeAgentRunId).catch(
        () => undefined
      );
    }
  }

  if (existing.pendingApproval?.agentRunId) {
    await cancelAgentRun(userId, existing.pendingApproval.agentRunId).catch(
      () => undefined
    );
  }

  if (
    existing.status === 'running' ||
    existing.status === 'awaiting_approval'
  ) {
    updateWorkflowRunRow(runId, userId, {
      status: 'cancelled',
      currentStepId: null,
      pendingApproval: null,
      finishedAt: Date.now(),
    });
  }

  return getWorkflowRun(userId, runId);
}

export async function getWorkflowRun(
  userId: string,
  runId: string
): Promise<WorkflowRun | null> {
  const db = getStage5Database();
  const row = db
    .prepare('SELECT * FROM workflow_runs WHERE id = ? AND user_id = ?')
    .get(runId, userId) as StoredWorkflowRunRow | undefined;
  return row ? mapWorkflowRunRow(row) : null;
}

export async function listWorkflowRuns(
  userId: string,
  workflowId?: string
): Promise<WorkflowRun[]> {
  const db = getStage5Database();
  const rows = (
    workflowId
      ? db
          .prepare(
            `SELECT * FROM workflow_runs
             WHERE user_id = ? AND workflow_id = ?
             ORDER BY created_at DESC LIMIT 100`
          )
          .all(userId, workflowId)
      : db
          .prepare(
            `SELECT * FROM workflow_runs
             WHERE user_id = ?
             ORDER BY created_at DESC LIMIT 100`
          )
          .all(userId)
  ) as StoredWorkflowRunRow[];
  return rows.map(mapWorkflowRunRow);
}
