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
 * Custom Agent management service (S5A): user-owned agents with bounded
 * execution limits, per-agent tool/MCP allowlists, skill bindings, S3B
 * routing preferences, and explicit permission modes.
 */

import { randomUUID } from 'node:crypto';
import { ResourcePolicyError } from '../utils/resourceLimits.js';
import { encryptionService } from './encryptionService.js';
import { recordAuditEvent } from './securityAuditService.js';
import { getSkill } from './skillService.js';
import { getStage5Database } from './stage5Store.js';
import {
  ALL_TASK_CATEGORIES,
  type TaskCategory,
  type DecisionRoutingMode,
} from './gateway/index.js';

export type AgentPermissionMode = 'ask' | 'auto_safe' | 'restricted';

export interface CustomAgent {
  id: string;
  userId: string;
  name: string;
  description: string;
  systemPrompt: string;
  model?: string;
  providerId?: string;
  routingMode: DecisionRoutingMode;
  taskCategory: TaskCategory;
  allowedTools: string[];
  mcpServerIds: string[];
  skillIds: string[];
  permissionMode: AgentPermissionMode;
  maxSteps: number;
  maxIterations: number;
  stepTimeoutMs: number;
  enabled: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface CustomAgentInput {
  name?: unknown;
  description?: unknown;
  systemPrompt?: unknown;
  model?: unknown;
  providerId?: unknown;
  routingMode?: unknown;
  taskCategory?: unknown;
  allowedTools?: unknown;
  mcpServerIds?: unknown;
  skillIds?: unknown;
  permissionMode?: unknown;
  maxSteps?: unknown;
  maxIterations?: unknown;
  stepTimeoutMs?: unknown;
  enabled?: unknown;
}

export const MAX_AGENTS_PER_USER = 100;
export const MAX_AGENT_NAME_LENGTH = 120;
export const MAX_AGENT_DESCRIPTION_LENGTH = 1000;
export const MAX_AGENT_PROMPT_LENGTH = 16_000;
export const MIN_AGENT_STEPS = 1;
export const MAX_AGENT_STEPS = 16;
export const MIN_AGENT_ITERATIONS = 1;
export const MAX_AGENT_ITERATIONS = 12;
export const MIN_AGENT_STEP_TIMEOUT_MS = 1000;
export const MAX_AGENT_STEP_TIMEOUT_MS = 60_000;

const PERMISSION_MODES: readonly AgentPermissionMode[] = [
  'ask',
  'auto_safe',
  'restricted',
];

const ROUTING_MODES: readonly DecisionRoutingMode[] = [
  'manual',
  'recommended',
  'automatic',
];

const TASK_CATEGORIES: readonly TaskCategory[] = ALL_TASK_CATEGORIES;

interface StoredCustomAgentRow {
  id: string;
  user_id: string;
  name: string;
  description: string;
  system_prompt: string;
  model: string | null;
  provider_id: string | null;
  routing_mode: string;
  task_category: string;
  allowed_tools: string;
  mcp_server_ids: string;
  permission_mode: string;
  max_steps: number;
  max_iterations: number;
  step_timeout_ms: number;
  enabled: number;
  created_at: number;
  updated_at: number;
}

function readBoundedString(
  value: unknown,
  field: string,
  maxLength: number,
  required: boolean
): string | undefined {
  if (value === undefined || value === null) {
    if (required) throw new ResourcePolicyError(`${field} is required`, 400);
    return undefined;
  }
  if (typeof value !== 'string') {
    throw new ResourcePolicyError(`${field} must be a string`, 400);
  }
  const trimmed = value.trim();
  if (required && !trimmed) {
    throw new ResourcePolicyError(`${field} is required`, 400);
  }
  if (trimmed.length > maxLength) {
    throw new ResourcePolicyError(
      `${field} exceeds maximum length of ${maxLength}`,
      400
    );
  }
  return trimmed;
}

function readOptionalIdString(
  value: unknown,
  field: string
): string | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value !== 'string') {
    throw new ResourcePolicyError(`${field} must be a string`, 400);
  }
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  if (trimmed.length > 160) {
    throw new ResourcePolicyError(`${field} is too long`, 400);
  }
  return trimmed;
}

function readStringArray(
  value: unknown,
  field: string,
  fallback: string[]
): string[] {
  if (value === undefined) return [...fallback];
  if (!Array.isArray(value)) {
    throw new ResourcePolicyError(`${field} must be an array`, 400);
  }
  const result: string[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    if (typeof item !== 'string') {
      throw new ResourcePolicyError(`${field} entries must be strings`, 400);
    }
    const clean = item.trim();
    if (!clean || clean.length > 128) continue;
    if (!seen.has(clean)) {
      seen.add(clean);
      result.push(clean);
    }
    if (result.length >= 64) break;
  }
  return result;
}

function readBoundedInt(
  value: unknown,
  field: string,
  min: number,
  max: number,
  fallback: number
): number {
  if (value === undefined || value === null) return fallback;
  const parsed = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(parsed)) {
    throw new ResourcePolicyError(`${field} must be a number`, 400);
  }
  const rounded = Math.trunc(parsed);
  if (rounded < min || rounded > max) {
    throw new ResourcePolicyError(
      `${field} must be between ${min} and ${max}`,
      400
    );
  }
  return rounded;
}

function readEnumValue<T extends string>(
  value: unknown,
  allowed: readonly T[],
  field: string,
  fallback: T
): T {
  if (value === undefined || value === null) return fallback;
  if (typeof value !== 'string' || !allowed.includes(value as T)) {
    throw new ResourcePolicyError(
      `${field} must be one of: ${allowed.join(', ')}`,
      400
    );
  }
  return value as T;
}

function parseEncryptedStringArray(cipherText: string): string[] {
  try {
    const raw = JSON.parse(encryptionService.decrypt(cipherText)) as unknown;
    return Array.isArray(raw)
      ? raw.filter((item): item is string => typeof item === 'string')
      : [];
  } catch {
    return [];
  }
}

function readSkillIdsForAgent(agentId: string): string[] {
  const db = getStage5Database();
  const rows = db
    .prepare(
      `SELECT skill_id FROM custom_agent_skills
       WHERE agent_id = ?
       ORDER BY position ASC, created_at ASC`
    )
    .all(agentId) as Array<{ skill_id: string }>;
  return rows.map(row => row.skill_id);
}

function mapAgentRow(row: StoredCustomAgentRow): CustomAgent {
  const routingMode = ROUTING_MODES.includes(
    row.routing_mode as DecisionRoutingMode
  )
    ? (row.routing_mode as DecisionRoutingMode)
    : 'manual';
  const taskCategory = TASK_CATEGORIES.includes(
    row.task_category as TaskCategory
  )
    ? (row.task_category as TaskCategory)
    : 'general_chat';
  const permissionMode = PERMISSION_MODES.includes(
    row.permission_mode as AgentPermissionMode
  )
    ? (row.permission_mode as AgentPermissionMode)
    : 'ask';

  return {
    id: row.id,
    userId: row.user_id,
    name: encryptionService.decrypt(row.name),
    description: encryptionService.decrypt(row.description),
    systemPrompt: encryptionService.decrypt(row.system_prompt),
    ...(row.model ? { model: row.model } : {}),
    ...(row.provider_id ? { providerId: row.provider_id } : {}),
    routingMode,
    taskCategory,
    allowedTools: parseEncryptedStringArray(row.allowed_tools),
    mcpServerIds: parseEncryptedStringArray(row.mcp_server_ids),
    skillIds: readSkillIdsForAgent(row.id),
    permissionMode,
    maxSteps: row.max_steps,
    maxIterations: row.max_iterations,
    stepTimeoutMs: row.step_timeout_ms,
    enabled: row.enabled === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function writeAgentSkillBindings(
  agentId: string,
  skillIds: readonly string[]
): void {
  const db = getStage5Database();
  const now = Date.now();
  db.prepare('DELETE FROM custom_agent_skills WHERE agent_id = ?').run(agentId);
  const insert = db.prepare(
    `INSERT INTO custom_agent_skills (agent_id, skill_id, position, created_at)
     VALUES (?, ?, ?, ?)`
  );
  skillIds.forEach((skillId, index) => {
    insert.run(agentId, skillId, index, now);
  });
}

async function validateSkillOwnership(
  userId: string,
  skillIds: readonly string[]
): Promise<void> {
  if (skillIds.length === 0) return;
  const actor = { userId };
  for (const skillId of skillIds) {
    const skill = await getSkill(skillId, actor);
    if (!skill) {
      throw new ResourcePolicyError(
        `Referenced skill "${skillId}" was not found for this user`,
        400
      );
    }
  }
}

export async function listCustomAgents(userId: string): Promise<CustomAgent[]> {
  const db = getStage5Database();
  const rows = db
    .prepare(
      `SELECT * FROM custom_agents
       WHERE user_id = ?
       ORDER BY updated_at DESC`
    )
    .all(userId) as StoredCustomAgentRow[];
  return rows.map(mapAgentRow);
}

export async function getCustomAgent(
  userId: string,
  agentId: string
): Promise<CustomAgent | null> {
  const db = getStage5Database();
  const row = db
    .prepare('SELECT * FROM custom_agents WHERE id = ? AND user_id = ?')
    .get(agentId, userId) as StoredCustomAgentRow | undefined;
  return row ? mapAgentRow(row) : null;
}

export async function createCustomAgent(
  userId: string,
  input: CustomAgentInput
): Promise<CustomAgent> {
  const db = getStage5Database();
  const countRow = db
    .prepare('SELECT COUNT(*) as count FROM custom_agents WHERE user_id = ?')
    .get(userId) as { count: number };
  if (countRow.count >= MAX_AGENTS_PER_USER) {
    throw new ResourcePolicyError(
      `A user may store at most ${MAX_AGENTS_PER_USER} custom agents`,
      409
    );
  }

  const name = readBoundedString(
    input.name,
    'name',
    MAX_AGENT_NAME_LENGTH,
    true
  )!;
  const description =
    readBoundedString(
      input.description ?? '',
      'description',
      MAX_AGENT_DESCRIPTION_LENGTH,
      false
    ) ?? '';
  const systemPrompt = readBoundedString(
    input.systemPrompt,
    'systemPrompt',
    MAX_AGENT_PROMPT_LENGTH,
    true
  )!;
  const model = readOptionalIdString(input.model, 'model');
  const providerId = readOptionalIdString(input.providerId, 'providerId');
  const routingMode = readEnumValue(
    input.routingMode,
    ROUTING_MODES,
    'routingMode',
    'manual'
  );
  const taskCategory = readEnumValue(
    input.taskCategory,
    TASK_CATEGORIES,
    'taskCategory',
    'general_chat'
  );
  const allowedTools = readStringArray(input.allowedTools, 'allowedTools', []);
  const mcpServerIds = readStringArray(input.mcpServerIds, 'mcpServerIds', []);
  const skillIds = readStringArray(input.skillIds, 'skillIds', []);
  await validateSkillOwnership(userId, skillIds);
  const permissionMode = readEnumValue(
    input.permissionMode,
    PERMISSION_MODES,
    'permissionMode',
    'ask'
  );
  const maxSteps = readBoundedInt(
    input.maxSteps,
    'maxSteps',
    MIN_AGENT_STEPS,
    MAX_AGENT_STEPS,
    8
  );
  const maxIterations = readBoundedInt(
    input.maxIterations,
    'maxIterations',
    MIN_AGENT_ITERATIONS,
    MAX_AGENT_ITERATIONS,
    6
  );
  const stepTimeoutMs = readBoundedInt(
    input.stepTimeoutMs,
    'stepTimeoutMs',
    MIN_AGENT_STEP_TIMEOUT_MS,
    MAX_AGENT_STEP_TIMEOUT_MS,
    15_000
  );
  const enabled = input.enabled === undefined ? true : input.enabled !== false;

  const now = Date.now();
  const id = randomUUID();

  db.transaction(() => {
    db.prepare(
      `INSERT INTO custom_agents (
        id, user_id, name, description, system_prompt, model, provider_id,
        routing_mode, task_category, allowed_tools, mcp_server_ids,
        permission_mode, max_steps, max_iterations, step_timeout_ms,
        enabled, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      userId,
      encryptionService.encrypt(name),
      encryptionService.encrypt(description),
      encryptionService.encrypt(systemPrompt),
      model ?? null,
      providerId ?? null,
      routingMode,
      taskCategory,
      encryptionService.encrypt(JSON.stringify(allowedTools)),
      encryptionService.encrypt(JSON.stringify(mcpServerIds)),
      permissionMode,
      maxSteps,
      maxIterations,
      stepTimeoutMs,
      enabled ? 1 : 0,
      now,
      now
    );
    writeAgentSkillBindings(id, skillIds);
  })();

  await recordAuditEvent({
    action: 'custom-agent.create',
    result: 'success',
    actorUserId: userId,
    targetType: 'custom-agent',
    targetId: id,
    details: {
      permissionMode,
      allowedToolsCount: allowedTools.length,
      enabled,
    },
  });

  return (await getCustomAgent(userId, id))!;
}

export async function updateCustomAgent(
  userId: string,
  agentId: string,
  input: CustomAgentInput
): Promise<CustomAgent | null> {
  const existing = await getCustomAgent(userId, agentId);
  if (!existing) return null;

  const name =
    input.name !== undefined
      ? readBoundedString(input.name, 'name', MAX_AGENT_NAME_LENGTH, true)!
      : existing.name;
  const description =
    input.description !== undefined
      ? (readBoundedString(
          input.description ?? '',
          'description',
          MAX_AGENT_DESCRIPTION_LENGTH,
          false
        ) ?? '')
      : existing.description;
  const systemPrompt =
    input.systemPrompt !== undefined
      ? readBoundedString(
          input.systemPrompt,
          'systemPrompt',
          MAX_AGENT_PROMPT_LENGTH,
          true
        )!
      : existing.systemPrompt;
  const model =
    input.model !== undefined
      ? readOptionalIdString(input.model, 'model')
      : existing.model;
  const providerId =
    input.providerId !== undefined
      ? readOptionalIdString(input.providerId, 'providerId')
      : existing.providerId;
  const routingMode = readEnumValue(
    input.routingMode,
    ROUTING_MODES,
    'routingMode',
    existing.routingMode
  );
  const taskCategory = readEnumValue(
    input.taskCategory,
    TASK_CATEGORIES,
    'taskCategory',
    existing.taskCategory
  );
  const allowedTools = readStringArray(
    input.allowedTools,
    'allowedTools',
    existing.allowedTools
  );
  const mcpServerIds = readStringArray(
    input.mcpServerIds,
    'mcpServerIds',
    existing.mcpServerIds
  );
  const skillIds = readStringArray(
    input.skillIds,
    'skillIds',
    existing.skillIds
  );
  await validateSkillOwnership(userId, skillIds);
  const permissionMode = readEnumValue(
    input.permissionMode,
    PERMISSION_MODES,
    'permissionMode',
    existing.permissionMode
  );
  const maxSteps = readBoundedInt(
    input.maxSteps,
    'maxSteps',
    MIN_AGENT_STEPS,
    MAX_AGENT_STEPS,
    existing.maxSteps
  );
  const maxIterations = readBoundedInt(
    input.maxIterations,
    'maxIterations',
    MIN_AGENT_ITERATIONS,
    MAX_AGENT_ITERATIONS,
    existing.maxIterations
  );
  const stepTimeoutMs = readBoundedInt(
    input.stepTimeoutMs,
    'stepTimeoutMs',
    MIN_AGENT_STEP_TIMEOUT_MS,
    MAX_AGENT_STEP_TIMEOUT_MS,
    existing.stepTimeoutMs
  );
  const enabled =
    input.enabled === undefined ? existing.enabled : input.enabled !== false;

  const db = getStage5Database();
  const now = Date.now();
  db.transaction(() => {
    db.prepare(
      `UPDATE custom_agents
       SET name = ?, description = ?, system_prompt = ?, model = ?,
           provider_id = ?, routing_mode = ?, task_category = ?,
           allowed_tools = ?, mcp_server_ids = ?, permission_mode = ?,
           max_steps = ?, max_iterations = ?, step_timeout_ms = ?,
           enabled = ?, updated_at = ?
       WHERE id = ? AND user_id = ?`
    ).run(
      encryptionService.encrypt(name),
      encryptionService.encrypt(description),
      encryptionService.encrypt(systemPrompt),
      model ?? null,
      providerId ?? null,
      routingMode,
      taskCategory,
      encryptionService.encrypt(JSON.stringify(allowedTools)),
      encryptionService.encrypt(JSON.stringify(mcpServerIds)),
      permissionMode,
      maxSteps,
      maxIterations,
      stepTimeoutMs,
      enabled ? 1 : 0,
      now,
      agentId,
      userId
    );
    if (input.skillIds !== undefined) {
      writeAgentSkillBindings(agentId, skillIds);
    }
  })();

  await recordAuditEvent({
    action: 'custom-agent.update',
    result: 'success',
    actorUserId: userId,
    targetType: 'custom-agent',
    targetId: agentId,
    details: {
      permissionMode,
      allowedToolsCount: allowedTools.length,
      enabled,
    },
  });

  return getCustomAgent(userId, agentId);
}

export async function toggleCustomAgent(
  userId: string,
  agentId: string,
  enabled?: unknown
): Promise<CustomAgent | null> {
  const existing = await getCustomAgent(userId, agentId);
  if (!existing) return null;
  const nextEnabled =
    typeof enabled === 'boolean' ? enabled : !existing.enabled;
  return updateCustomAgent(userId, agentId, { enabled: nextEnabled });
}

export async function duplicateCustomAgent(
  userId: string,
  agentId: string
): Promise<CustomAgent | null> {
  const existing = await getCustomAgent(userId, agentId);
  if (!existing) return null;
  const copySuffix = ' (Copy)';
  const baseName =
    existing.name.length + copySuffix.length > MAX_AGENT_NAME_LENGTH
      ? existing.name.slice(0, MAX_AGENT_NAME_LENGTH - copySuffix.length)
      : existing.name;

  return createCustomAgent(userId, {
    name: `${baseName}${copySuffix}`,
    description: existing.description,
    systemPrompt: existing.systemPrompt,
    ...(existing.model ? { model: existing.model } : {}),
    ...(existing.providerId ? { providerId: existing.providerId } : {}),
    routingMode: existing.routingMode,
    taskCategory: existing.taskCategory,
    allowedTools: existing.allowedTools,
    mcpServerIds: existing.mcpServerIds,
    skillIds: existing.skillIds,
    permissionMode: existing.permissionMode,
    maxSteps: existing.maxSteps,
    maxIterations: existing.maxIterations,
    stepTimeoutMs: existing.stepTimeoutMs,
    enabled: existing.enabled,
  });
}

export async function deleteCustomAgent(
  userId: string,
  agentId: string
): Promise<boolean> {
  const db = getStage5Database();
  const result = db
    .prepare('DELETE FROM custom_agents WHERE id = ? AND user_id = ?')
    .run(agentId, userId);
  if (result.changes === 0) return false;
  await recordAuditEvent({
    action: 'custom-agent.delete',
    result: 'success',
    actorUserId: userId,
    targetType: 'custom-agent',
    targetId: agentId,
  });
  return true;
}
