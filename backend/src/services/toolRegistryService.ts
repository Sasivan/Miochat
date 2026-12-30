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
 * Centralized Tool Registry (S5C):
 * - Normalizes Libre WebUI builtins, OpenAPI/MCP server tools, Strands
 *   workspace descriptors, and hardened Stage 5 tools (`web_fetch_safe`,
 *   `create_artifact`, `get_work_status`) under one unified catalog.
 * - Enforces permission tiers, agent allowlists, strict JSON Schema argument
 *   validation, timeouts, normalized error codes, and redacted audit logging.
 */

import { randomUUID } from 'node:crypto';
import type { EffectiveTool } from '../types/tools.js';
import {
  secureToolRequest,
  ToolEgressError,
  validateToolServerUrl,
} from '../utils/toolEgress.js';
import type { AuthzActor } from './authorizationService.js';
import { sanitizeUntrustedSkillText } from './skillExtensions.js';
import {
  redactAuditDetails,
  recordAuditEvent,
} from './securityAuditService.js';
import { getStage5Database } from './stage5Store.js';
import {
  actorCanUseTools,
  buildToolCatalog,
  executeToolCall,
} from './toolGatewayService.js';
import { findStandingApproval } from './toolApprovalService.js';
import { listSkills, SKILL_APPROVAL_TOOLS } from './skillService.js';
import type { AgentPermissionMode } from './customAgentService.js';

export type ToolPermissionTier =
  | 'read_only'
  | 'network_egress'
  | 'workspace_write'
  | 'external_side_effect'
  | 'restricted';

export type NormalizedToolSource =
  'builtin' | 'openapi' | 'mcp' | 'stage5_workspace' | 'strands_workspace';

export type ToolRegistryErrorCode =
  | 'VALIDATION_ERROR'
  | 'PERMISSION_DENIED'
  | 'APPROVAL_REQUIRED'
  | 'NOT_FOUND'
  | 'TIMEOUT'
  | 'EXECUTION_ERROR';

export interface RegistryToolDescriptor {
  name: string;
  toolName: string;
  description: string;
  source: NormalizedToolSource;
  permissionTier: ToolPermissionTier;
  sideEffect: boolean;
  paramsSchema: Record<string, unknown>;
  serverId?: string;
  serverName?: string;
  effectiveTool?: EffectiveTool;
}

export interface ToolAuditEntry {
  id: string;
  userId: string;
  agentId?: string;
  runId?: string;
  workflowRunId?: string;
  toolName: string;
  source: string;
  permissionTier: ToolPermissionTier;
  status: 'success' | 'error' | 'denied';
  durationMs: number;
  redactedArgs?: Record<string, unknown>;
  error?: string;
  createdAt: number;
}

export interface RegistryExecuteRequest {
  actor: AuthzActor;
  toolName: string;
  args: Record<string, unknown>;
  sessionId?: string;
  agentId?: string;
  runId?: string;
  workflowRunId?: string;
  allowedTools?: readonly string[];
  mcpServerIds?: readonly string[];
  skillIds?: readonly string[];
  permissionMode?: AgentPermissionMode;
  bypassTierGate?: boolean;
  timeoutMs?: number;
  signal?: AbortSignal;
}

export interface RegistryExecuteResult {
  ok: boolean;
  toolName: string;
  source: NormalizedToolSource;
  permissionTier: ToolPermissionTier;
  outputText: string;
  structuredOutput?: Record<string, unknown>;
  truncated: boolean;
  durationMs: number;
  errorCode?: ToolRegistryErrorCode;
  auditId: string;
}

const READ_ONLY_BUILTINS = new Set([
  'search_documents',
  'list_documents',
  'read_document',
  'list_notes',
  'read_note',
  'list_calendar_events',
  'load_skill',
  'read_skill_file',
]);

const WORKSPACE_WRITE_BUILTINS = new Set(['create_note', 'update_note']);
const EXTERNAL_SIDE_EFFECT_BUILTINS = new Set([
  'create_calendar_event',
  'delete_calendar_event',
]);

const MAX_FETCH_RESPONSE_BYTES = 128 * 1024;
const MAX_FETCH_TEXT_CHARS = 12_000;
const MAX_ARTIFACT_CHARS = 100_000;
const ALLOWED_ARTIFACT_TYPES = new Set([
  'code',
  'html',
  'svg',
  'json',
  'markdown',
  'mermaid',
  'text',
]);

function classifyBuiltinTier(
  name: string,
  sideEffect: boolean
): ToolPermissionTier {
  if (name === 'web_search' || name === 'web_fetch_safe')
    return 'network_egress';
  if (READ_ONLY_BUILTINS.has(name) || name === 'get_work_status')
    return 'read_only';
  if (WORKSPACE_WRITE_BUILTINS.has(name) || name === 'create_artifact') {
    return 'workspace_write';
  }
  if (EXTERNAL_SIDE_EFFECT_BUILTINS.has(name) || sideEffect) {
    return 'external_side_effect';
  }
  return 'read_only';
}

function stripHtmlToPlainText(html: string): string {
  const withoutBlocks = html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi, ' ');
  return withoutBlocks
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

export function validateToolArguments(
  schema: Record<string, unknown> | undefined,
  args: unknown
): { valid: boolean; errors: string[] } {
  const errors: string[] = [];
  if (!args || typeof args !== 'object' || Array.isArray(args)) {
    return { valid: false, errors: ['Tool arguments must be a JSON object'] };
  }
  if (!schema || typeof schema !== 'object') {
    return { valid: true, errors };
  }

  const record = args as Record<string, unknown>;
  const required = Array.isArray(schema.required)
    ? schema.required.filter(
        (entry): entry is string => typeof entry === 'string'
      )
    : [];
  const properties =
    schema.properties &&
    typeof schema.properties === 'object' &&
    !Array.isArray(schema.properties)
      ? (schema.properties as Record<string, Record<string, unknown>>)
      : {};

  for (const field of required) {
    const val = record[field];
    if (val === undefined || val === null) {
      errors.push(`Missing required parameter "${field}"`);
    } else if (typeof val === 'string' && !val.trim()) {
      const prop = properties[field];
      if (!prop || (prop.minLength === undefined && prop.type === 'string')) {
        // Reject empty required strings cleanly when schema declares string
        errors.push(`Parameter "${field}" cannot be empty`);
      }
    }
  }

  if (schema.additionalProperties === false) {
    for (const key of Object.keys(record)) {
      if (!(key in properties)) {
        errors.push(`Unexpected parameter "${key}"`);
      }
    }
  }

  for (const [key, prop] of Object.entries(properties)) {
    const val = record[key];
    if (val === undefined || val === null) continue;
    const expectedType = typeof prop.type === 'string' ? prop.type : undefined;
    if (expectedType === 'string') {
      if (typeof val !== 'string') {
        errors.push(`Parameter "${key}" must be a string`);
        continue;
      }
      if (typeof prop.minLength === 'number' && val.length < prop.minLength) {
        errors.push(
          `Parameter "${key}" must be at least ${prop.minLength} characters`
        );
      }
      if (typeof prop.maxLength === 'number' && val.length > prop.maxLength) {
        errors.push(
          `Parameter "${key}" exceeds max length of ${prop.maxLength}`
        );
      }
    } else if (expectedType === 'integer') {
      if (typeof val !== 'number' || !Number.isInteger(val)) {
        errors.push(`Parameter "${key}" must be an integer`);
        continue;
      }
    } else if (expectedType === 'number') {
      if (typeof val !== 'number' || !Number.isFinite(val)) {
        errors.push(`Parameter "${key}" must be a finite number`);
        continue;
      }
    } else if (expectedType === 'boolean') {
      if (typeof val !== 'boolean') {
        errors.push(`Parameter "${key}" must be a boolean`);
        continue;
      }
    } else if (expectedType === 'array') {
      if (!Array.isArray(val)) {
        errors.push(`Parameter "${key}" must be an array`);
        continue;
      }
    } else if (expectedType === 'object') {
      if (typeof val !== 'object' || Array.isArray(val)) {
        errors.push(`Parameter "${key}" must be an object`);
        continue;
      }
    }

    if (
      (expectedType === 'integer' || expectedType === 'number') &&
      typeof val === 'number'
    ) {
      if (typeof prop.minimum === 'number' && val < prop.minimum) {
        errors.push(`Parameter "${key}" must be >= ${prop.minimum}`);
      }
      if (typeof prop.maximum === 'number' && val > prop.maximum) {
        errors.push(`Parameter "${key}" must be <= ${prop.maximum}`);
      }
    }

    if (Array.isArray(prop.enum) && !prop.enum.includes(val)) {
      errors.push(
        `Parameter "${key}" must be one of: ${prop.enum.map(String).join(', ')}`
      );
    }
  }

  return { valid: errors.length === 0, errors };
}

const STAGE5_WORKSPACE_TOOLS: readonly RegistryToolDescriptor[] = [
  {
    name: 'web_fetch_safe',
    toolName: 'web_fetch_safe',
    description:
      'Fetch an external public HTTP/HTTPS webpage through the pinned egress guard, strip executable markup, and return bounded untrusted text.',
    source: 'stage5_workspace',
    permissionTier: 'network_egress',
    sideEffect: false,
    paramsSchema: {
      type: 'object',
      properties: {
        url: {
          type: 'string',
          minLength: 8,
          maxLength: 2048,
          description: 'Public HTTP or HTTPS URL to fetch',
        },
        maxChars: {
          type: 'integer',
          minimum: 100,
          maximum: MAX_FETCH_TEXT_CHARS,
          description: 'Maximum plain-text characters to return',
        },
      },
      required: ['url'],
      additionalProperties: false,
    },
  },
  {
    name: 'create_artifact',
    toolName: 'create_artifact',
    description:
      'Create a structured artifact payload for the Stage 4 sandboxed Canvas workspace.',
    source: 'stage5_workspace',
    permissionTier: 'workspace_write',
    sideEffect: true,
    paramsSchema: {
      type: 'object',
      properties: {
        title: {
          type: 'string',
          minLength: 1,
          maxLength: 160,
          description: 'Artifact display title',
        },
        artifactType: {
          type: 'string',
          enum: [...ALLOWED_ARTIFACT_TYPES],
          description: 'Artifact content format',
        },
        content: {
          type: 'string',
          minLength: 1,
          maxLength: MAX_ARTIFACT_CHARS,
          description: 'Artifact body source',
        },
        language: {
          type: 'string',
          maxLength: 48,
          description:
            'Optional programming language identifier for code artifacts',
        },
      },
      required: ['title', 'artifactType', 'content'],
      additionalProperties: false,
    },
  },
  {
    name: 'get_work_status',
    toolName: 'get_work_status',
    description:
      'Read-only inspection of isolated Work task runtime availability without touching container sockets.',
    source: 'stage5_workspace',
    permissionTier: 'read_only',
    sideEffect: false,
    paramsSchema: {
      type: 'object',
      properties: {
        taskId: {
          type: 'string',
          maxLength: 128,
          description: 'Optional Work task ID to inspect',
        },
      },
      additionalProperties: false,
    },
  },
];

const STRANDS_VIRTUAL_DESCRIPTORS: readonly RegistryToolDescriptor[] = [
  {
    name: 'strands:read',
    toolName: 'read',
    description:
      'Jailed Strands workspace file read (available only inside Strands turns).',
    source: 'strands_workspace',
    permissionTier: 'read_only',
    sideEffect: false,
    paramsSchema: {
      type: 'object',
      properties: { path: { type: 'string' } },
      required: ['path'],
    },
  },
  {
    name: 'strands:write',
    toolName: 'write',
    description:
      'Jailed Strands workspace file write (available only inside Strands turns).',
    source: 'strands_workspace',
    permissionTier: 'workspace_write',
    sideEffect: true,
    paramsSchema: {
      type: 'object',
      properties: { path: { type: 'string' }, content: { type: 'string' } },
      required: ['path', 'content'],
    },
  },
  {
    name: 'strands:edit',
    toolName: 'edit',
    description:
      'Jailed Strands workspace file edit (available only inside Strands turns).',
    source: 'strands_workspace',
    permissionTier: 'workspace_write',
    sideEffect: true,
    paramsSchema: {
      type: 'object',
      properties: { path: { type: 'string' } },
      required: ['path'],
    },
  },
];

function recordToolExecutionAuditRow(input: {
  userId: string;
  agentId?: string;
  runId?: string;
  workflowRunId?: string;
  toolName: string;
  source: string;
  permissionTier: ToolPermissionTier;
  status: 'success' | 'error' | 'denied';
  durationMs: number;
  args: Record<string, unknown>;
  error?: string;
}): string {
  const id = randomUUID();
  const createdAt = Date.now();
  const redactedJson = redactAuditDetails(input.args);
  const db = getStage5Database();
  try {
    db.prepare(
      `INSERT INTO tool_execution_audits (
        id, user_id, agent_id, run_id, workflow_run_id, tool_name, source,
        permission_tier, status, duration_ms, redacted_args, error, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      input.userId,
      input.agentId ?? null,
      input.runId ?? null,
      input.workflowRunId ?? null,
      input.toolName,
      input.source,
      input.permissionTier,
      input.status,
      input.durationMs,
      redactedJson,
      input.error ? input.error.slice(0, 500) : null,
      createdAt
    );
  } catch {
    // Non-fatal fallback; security audit still records below.
  }

  void recordAuditEvent({
    action: 'registry.tool.execute',
    result: input.status === 'success' ? 'success' : 'failure',
    actorUserId: input.userId,
    targetType: 'tool-registry',
    targetId: input.toolName,
    details: {
      source: input.source,
      permissionTier: input.permissionTier,
      status: input.status,
      durationMs: input.durationMs,
      agentId: input.agentId,
      runId: input.runId,
      args: input.args,
    },
  });

  return id;
}

export async function buildUnifiedToolRegistry(
  actor: AuthzActor,
  options: {
    sessionId?: string;
    skillIds?: readonly string[];
    allowedTools?: readonly string[];
    mcpServerIds?: readonly string[];
    includeStrandsWorkspace?: boolean;
  } = {}
): Promise<{
  available: boolean;
  tools: RegistryToolDescriptor[];
  byName: Map<string, RegistryToolDescriptor>;
}> {
  if (!(await actorCanUseTools(actor))) {
    return { available: false, tools: [], byName: new Map() };
  }

  const catalog = await buildToolCatalog(
    actor,
    { ...(options.sessionId ? { sessionId: options.sessionId } : {}) },
    {
      ...(options.skillIds ? { skillIds: options.skillIds } : {}),
      ...(options.mcpServerIds ? { serverIds: options.mcpServerIds } : {}),
    }
  );

  const descriptors: RegistryToolDescriptor[] = [];

  for (const tool of catalog.tools) {
    const tier: ToolPermissionTier =
      tool.source === 'builtin'
        ? classifyBuiltinTier(tool.toolName, tool.sideEffect)
        : tool.sideEffect
          ? 'external_side_effect'
          : 'read_only';
    descriptors.push({
      name: tool.name,
      toolName: tool.toolName,
      description: tool.description ?? '',
      source: tool.source,
      permissionTier: tier,
      sideEffect: tool.sideEffect,
      paramsSchema: tool.paramsSchema ?? { type: 'object', properties: {} },
      ...(tool.serverId ? { serverId: tool.serverId } : {}),
      ...(tool.serverName ? { serverName: tool.serverName } : {}),
      effectiveTool: tool,
    });
  }

  for (const stage5Tool of STAGE5_WORKSPACE_TOOLS) {
    descriptors.push({ ...stage5Tool });
  }

  if (options.includeStrandsWorkspace) {
    for (const strandsTool of STRANDS_VIRTUAL_DESCRIPTORS) {
      descriptors.push({ ...strandsTool });
    }
  }

  const allowSet =
    options.allowedTools && options.allowedTools.length > 0
      ? new Set(options.allowedTools)
      : null;

  const filtered = allowSet
    ? descriptors.filter(tool => allowSet.has(tool.name))
    : descriptors;

  const byName = new Map(filtered.map(tool => [tool.name, tool]));
  return { available: true, tools: filtered, byName };
}

async function executeStage5WorkspaceTool(
  toolName: string,
  args: Record<string, unknown>,
  actor: AuthzActor,
  timeoutMs: number,
  signal?: AbortSignal
): Promise<{
  ok: boolean;
  outputText: string;
  structuredOutput?: Record<string, unknown>;
  truncated: boolean;
  errorCode?: ToolRegistryErrorCode;
}> {
  if (toolName === 'web_fetch_safe') {
    const rawUrl = String(args.url);
    const maxChars =
      typeof args.maxChars === 'number'
        ? Math.min(
            Math.max(Math.trunc(args.maxChars), 100),
            MAX_FETCH_TEXT_CHARS
          )
        : MAX_FETCH_TEXT_CHARS;

    validateToolServerUrl(rawUrl);
    const response = await secureToolRequest({
      url: rawUrl,
      method: 'GET',
      timeoutMs,
      maxResponseBytes: MAX_FETCH_RESPONSE_BYTES,
      ...(signal ? { signal } : {}),
    });
    if (response.status >= 400) {
      return {
        ok: false,
        outputText: `HTTP ${response.status} while fetching URL`,
        truncated: false,
        errorCode: 'EXECUTION_ERROR',
      };
    }

    const contentType = response.headers['content-type'] ?? '';
    const rawText = contentType.includes('html')
      ? stripHtmlToPlainText(response.bodyText)
      : response.bodyText.trim();
    const { sanitized } = sanitizeUntrustedSkillText(rawText);
    const bounded = sanitized.slice(0, maxChars);
    const truncated = response.truncated || bounded.length < sanitized.length;
    const framed = [
      `<<<UNTRUSTED_WEB_CONTENT url="${rawUrl}" status="${response.status}">>>`,
      bounded,
      '<<<END_UNTRUSTED_WEB_CONTENT>>>',
    ].join('\n');

    return {
      ok: true,
      outputText: framed,
      structuredOutput: {
        url: rawUrl,
        status: response.status,
        contentType,
        truncated,
      },
      truncated,
    };
  }

  if (toolName === 'create_artifact') {
    const title = String(args.title).trim();
    const artifactType = String(args.artifactType).trim();
    const content = String(args.content);
    const language =
      typeof args.language === 'string' && args.language.trim()
        ? args.language.trim()
        : undefined;
    if (!ALLOWED_ARTIFACT_TYPES.has(artifactType)) {
      return {
        ok: false,
        outputText: `Unsupported artifact type "${artifactType}"`,
        truncated: false,
        errorCode: 'VALIDATION_ERROR',
      };
    }
    const artifact = {
      id: randomUUID(),
      title,
      artifactType,
      ...(language ? { language } : {}),
      content,
      sandboxPolicy: 'sandbox="allow-scripts"',
      createdAt: Date.now(),
    };
    return {
      ok: true,
      outputText: `Created artifact "${title}" (${artifactType}, ${content.length} chars).`,
      structuredOutput: { artifact },
      truncated: false,
    };
  }

  if (toolName === 'get_work_status') {
    const { userHasWorkAccess } = await import('./workAccessService.js');
    const workTaskService = (await import('./workTaskService.js')).default;
    const canWork = await userHasWorkAccess({
      id: actor.userId,
      ...(actor.role ? { role: actor.role } : {}),
      ...(actor.status ? { status: actor.status } : {}),
    });
    if (!canWork) {
      return {
        ok: true,
        outputText: JSON.stringify({
          available: false,
          dockerSocketExposed: false,
          socketFreeIsolation: true,
          reason: 'Work runtime is disabled or requires admin/granted access.',
        }),
        structuredOutput: {
          available: false,
          dockerSocketExposed: false,
          socketFreeIsolation: true,
        },
        truncated: false,
      };
    }
    try {
      const taskId = typeof args.taskId === 'string' ? args.taskId.trim() : '';
      if (taskId) {
        const detail = await workTaskService.getTaskDetail(
          taskId,
          actor.userId
        );
        if (!detail) {
          return {
            ok: false,
            outputText: `Work task "${taskId}" not found.`,
            truncated: false,
            errorCode: 'NOT_FOUND',
          };
        }
        return {
          ok: true,
          outputText: JSON.stringify({
            available: true,
            dockerSocketExposed: false,
            socketFreeIsolation: true,
            task: {
              id: detail.id,
              title: detail.title,
              status: detail.status,
            },
          }),
          structuredOutput: {
            available: true,
            dockerSocketExposed: false,
            socketFreeIsolation: true,
            task: { id: detail.id, title: detail.title, status: detail.status },
          },
          truncated: false,
        };
      }
      const tasks = await workTaskService.listTasks(actor.userId);
      return {
        ok: true,
        outputText: JSON.stringify({
          available: true,
          dockerSocketExposed: false,
          socketFreeIsolation: true,
          taskCount: tasks.length,
        }),
        structuredOutput: {
          available: true,
          dockerSocketExposed: false,
          socketFreeIsolation: true,
          taskCount: tasks.length,
        },
        truncated: false,
      };
    } catch (error) {
      return {
        ok: true,
        outputText: JSON.stringify({
          available: false,
          dockerSocketExposed: false,
          socketFreeIsolation: true,
          reason:
            error instanceof Error ? error.message : 'Work runtime unavailable',
        }),
        structuredOutput: {
          available: false,
          dockerSocketExposed: false,
          socketFreeIsolation: true,
        },
        truncated: false,
      };
    }
  }

  return {
    ok: false,
    outputText: `Unknown workspace tool "${toolName}"`,
    truncated: false,
    errorCode: 'NOT_FOUND',
  };
}

export async function executeRegistryTool(
  request: RegistryExecuteRequest
): Promise<RegistryExecuteResult> {
  const startedAt = Date.now();
  const timeoutMs = Math.min(
    Math.max(request.timeoutMs ?? 15_000, 500),
    60_000
  );

  const registry = await buildUnifiedToolRegistry(request.actor, {
    ...(request.sessionId ? { sessionId: request.sessionId } : {}),
    ...(request.skillIds ? { skillIds: request.skillIds } : {}),
    ...(request.mcpServerIds ? { mcpServerIds: request.mcpServerIds } : {}),
  });

  if (!registry.available) {
    const durationMs = Date.now() - startedAt;
    const auditId = recordToolExecutionAuditRow({
      userId: request.actor.userId,
      agentId: request.agentId,
      runId: request.runId,
      workflowRunId: request.workflowRunId,
      toolName: request.toolName,
      source: 'unknown',
      permissionTier: 'restricted',
      status: 'denied',
      durationMs,
      args: request.args,
      error: 'Tool access is disabled for this actor',
    });
    return {
      ok: false,
      toolName: request.toolName,
      source: 'builtin',
      permissionTier: 'restricted',
      outputText: 'Tool access is disabled for this account.',
      truncated: false,
      durationMs,
      errorCode: 'PERMISSION_DENIED',
      auditId,
    };
  }

  const descriptor = registry.byName.get(request.toolName);
  if (!descriptor) {
    const durationMs = Date.now() - startedAt;
    const auditId = recordToolExecutionAuditRow({
      userId: request.actor.userId,
      agentId: request.agentId,
      runId: request.runId,
      workflowRunId: request.workflowRunId,
      toolName: request.toolName,
      source: 'unknown',
      permissionTier: 'restricted',
      status: 'error',
      durationMs,
      args: request.args,
      error: `Tool "${request.toolName}" was not found or server not accessible`,
    });
    return {
      ok: false,
      toolName: request.toolName,
      source: 'builtin',
      permissionTier: 'restricted',
      outputText: `Tool "${request.toolName}" was not found or is unavailable.`,
      truncated: false,
      durationMs,
      errorCode: 'NOT_FOUND',
      auditId,
    };
  }

  if (request.allowedTools && !request.allowedTools.includes(descriptor.name)) {
    const durationMs = Date.now() - startedAt;
    const auditId = recordToolExecutionAuditRow({
      userId: request.actor.userId,
      agentId: request.agentId,
      runId: request.runId,
      workflowRunId: request.workflowRunId,
      toolName: descriptor.name,
      source: descriptor.source,
      permissionTier: descriptor.permissionTier,
      status: 'denied',
      durationMs,
      args: request.args,
      error: 'Tool is outside the agent allowlist',
    });
    return {
      ok: false,
      toolName: descriptor.name,
      source: descriptor.source,
      permissionTier: descriptor.permissionTier,
      outputText: `Tool "${descriptor.name}" is outside this agent's allowlist.`,
      truncated: false,
      durationMs,
      errorCode: 'PERMISSION_DENIED',
      auditId,
    };
  }

  // Restricted mode and restricted tools can never be bypassed, even post-approval.
  if (
    descriptor.permissionTier === 'restricted' ||
    (request.permissionMode === 'restricted' &&
      descriptor.permissionTier !== 'read_only')
  ) {
    const durationMs = Date.now() - startedAt;
    const auditId = recordToolExecutionAuditRow({
      userId: request.actor.userId,
      agentId: request.agentId,
      runId: request.runId,
      workflowRunId: request.workflowRunId,
      toolName: descriptor.name,
      source: descriptor.source,
      permissionTier: descriptor.permissionTier,
      status: 'denied',
      durationMs,
      args: request.args,
      error: `Blocked by restricted permission mode (${descriptor.permissionTier})`,
    });
    return {
      ok: false,
      toolName: descriptor.name,
      source: descriptor.source,
      permissionTier: descriptor.permissionTier,
      outputText: `Tool "${descriptor.name}" (${descriptor.permissionTier}) is not allowed under restricted permission mode.`,
      truncated: false,
      durationMs,
      errorCode: 'PERMISSION_DENIED',
      auditId,
    };
  }

  if (!request.bypassTierGate) {
    let forcedBySkill: string | null = null;
    if (request.skillIds && request.skillIds.length > 0) {
      const skills = await listSkills(request.actor.userId);
      for (const skill of skills) {
        if (
          !skill.enabled ||
          !request.skillIds.includes(skill.id) ||
          skill.approvalPolicy !== 'always'
        ) {
          continue;
        }
        const coversTool =
          skill.approvalTools.length > 0
            ? skill.approvalTools.includes(descriptor.toolName) ||
              skill.approvalTools.includes(descriptor.name)
            : SKILL_APPROVAL_TOOLS.includes(descriptor.toolName) ||
              descriptor.permissionTier !== 'read_only';
        if (coversTool) {
          forcedBySkill = skill.name;
          break;
        }
      }
    }

    const standing =
      forcedBySkill === null
        ? await findStandingApproval(
            request.actor.userId,
            descriptor.effectiveTool?.serverId ?? null,
            descriptor.toolName,
            request.sessionId ?? null
          )
        : null;

    const needsAskApproval =
      request.permissionMode === 'ask' &&
      descriptor.permissionTier !== 'read_only';
    const needsExternalApproval =
      request.permissionMode === 'auto_safe' &&
      descriptor.permissionTier === 'external_side_effect';

    if (
      forcedBySkill !== null ||
      ((needsAskApproval || needsExternalApproval) && !standing)
    ) {
      const durationMs = Date.now() - startedAt;
      const reason =
        forcedBySkill !== null
          ? `Skill "${forcedBySkill}" requires explicit approval before running "${descriptor.name}"`
          : needsExternalApproval
            ? `External side-effect tool "${descriptor.name}" requires explicit approval`
            : 'Explicit approval required';
      const auditId = recordToolExecutionAuditRow({
        userId: request.actor.userId,
        agentId: request.agentId,
        runId: request.runId,
        workflowRunId: request.workflowRunId,
        toolName: descriptor.name,
        source: descriptor.source,
        permissionTier: descriptor.permissionTier,
        status: 'denied',
        durationMs,
        args: request.args,
        error: reason,
      });
      return {
        ok: false,
        toolName: descriptor.name,
        source: descriptor.source,
        permissionTier: descriptor.permissionTier,
        outputText:
          forcedBySkill !== null
            ? `${reason}.`
            : `Tool "${descriptor.name}" requires explicit approval before execution.`,
        truncated: false,
        durationMs,
        errorCode: 'APPROVAL_REQUIRED',
        auditId,
      };
    }
  }

  const schemaCheck = validateToolArguments(
    descriptor.paramsSchema,
    request.args
  );
  if (!schemaCheck.valid) {
    const durationMs = Date.now() - startedAt;
    const message = schemaCheck.errors.join('; ');
    const auditId = recordToolExecutionAuditRow({
      userId: request.actor.userId,
      agentId: request.agentId,
      runId: request.runId,
      workflowRunId: request.workflowRunId,
      toolName: descriptor.name,
      source: descriptor.source,
      permissionTier: descriptor.permissionTier,
      status: 'error',
      durationMs,
      args: request.args,
      error: message,
    });
    return {
      ok: false,
      toolName: descriptor.name,
      source: descriptor.source,
      permissionTier: descriptor.permissionTier,
      outputText: message,
      truncated: false,
      durationMs,
      errorCode: 'VALIDATION_ERROR',
      auditId,
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(new Error('Tool execution timed out')),
    timeoutMs
  );
  const forwardAbort = () => controller.abort(request.signal?.reason);
  request.signal?.addEventListener('abort', forwardAbort, { once: true });
  if (request.signal?.aborted) forwardAbort();

  try {
    let ok = true;
    let outputText = '';
    let structuredOutput: Record<string, unknown> | undefined;
    let truncated = false;
    let errorCode: ToolRegistryErrorCode | undefined;

    if (descriptor.source === 'stage5_workspace') {
      const outcome = await executeStage5WorkspaceTool(
        descriptor.name,
        request.args,
        request.actor,
        timeoutMs,
        controller.signal
      );
      ok = outcome.ok;
      outputText = outcome.outputText;
      structuredOutput = outcome.structuredOutput;
      truncated = outcome.truncated;
      errorCode = outcome.errorCode;
    } else if (descriptor.effectiveTool) {
      const callResult = await executeToolCall({
        actor: request.actor,
        tool: descriptor.effectiveTool,
        argumentsJson: JSON.stringify(request.args),
        ...(request.sessionId ? { sessionId: request.sessionId } : {}),
        signal: controller.signal,
        ...(request.skillIds
          ? { selection: { skillIds: request.skillIds } }
          : {}),
      });
      ok = !callResult.isError;
      outputText = callResult.text;
      truncated = callResult.truncated;
      if (!ok) errorCode = 'EXECUTION_ERROR';
    } else {
      ok = false;
      outputText = `Tool "${descriptor.name}" is not directly executable from the registry.`;
      errorCode = 'PERMISSION_DENIED';
    }

    const durationMs = Date.now() - startedAt;
    const auditId = recordToolExecutionAuditRow({
      userId: request.actor.userId,
      agentId: request.agentId,
      runId: request.runId,
      workflowRunId: request.workflowRunId,
      toolName: descriptor.name,
      source: descriptor.source,
      permissionTier: descriptor.permissionTier,
      status: ok ? 'success' : 'error',
      durationMs,
      args: request.args,
      ...(!ok ? { error: outputText } : {}),
    });

    return {
      ok,
      toolName: descriptor.name,
      source: descriptor.source,
      permissionTier: descriptor.permissionTier,
      outputText,
      ...(structuredOutput ? { structuredOutput } : {}),
      truncated,
      durationMs,
      ...(errorCode ? { errorCode } : {}),
      auditId,
    };
  } catch (error) {
    const durationMs = Date.now() - startedAt;
    const isTimeout = controller.signal.aborted && !request.signal?.aborted;
    const code: ToolRegistryErrorCode = isTimeout
      ? 'TIMEOUT'
      : error instanceof ToolEgressError
        ? 'PERMISSION_DENIED'
        : 'EXECUTION_ERROR';
    const message =
      error instanceof Error ? error.message : 'Tool execution failed';
    const auditId = recordToolExecutionAuditRow({
      userId: request.actor.userId,
      agentId: request.agentId,
      runId: request.runId,
      workflowRunId: request.workflowRunId,
      toolName: descriptor.name,
      source: descriptor.source,
      permissionTier: descriptor.permissionTier,
      status: 'error',
      durationMs,
      args: request.args,
      error: message,
    });
    return {
      ok: false,
      toolName: descriptor.name,
      source: descriptor.source,
      permissionTier: descriptor.permissionTier,
      outputText: message,
      truncated: false,
      durationMs,
      errorCode: code,
      auditId,
    };
  } finally {
    clearTimeout(timer);
    request.signal?.removeEventListener('abort', forwardAbort);
  }
}

export function queryToolExecutionAudits(
  userId: string,
  options: { agentId?: string; runId?: string; limit?: number } = {}
): ToolAuditEntry[] {
  const db = getStage5Database();
  const limit = Math.min(Math.max(options.limit ?? 50, 1), 200);
  const clauses = ['user_id = ?'];
  const params: unknown[] = [userId];
  if (options.agentId) {
    clauses.push('agent_id = ?');
    params.push(options.agentId);
  }
  if (options.runId) {
    clauses.push('run_id = ?');
    params.push(options.runId);
  }
  params.push(limit);

  const rows = db
    .prepare(
      `SELECT * FROM tool_execution_audits
       WHERE ${clauses.join(' AND ')}
       ORDER BY created_at DESC
       LIMIT ?`
    )
    .all(...params) as Array<{
    id: string;
    user_id: string;
    agent_id: string | null;
    run_id: string | null;
    workflow_run_id: string | null;
    tool_name: string;
    source: string;
    permission_tier: string;
    status: string;
    duration_ms: number;
    redacted_args: string | null;
    error: string | null;
    created_at: number;
  }>;

  return rows.map(row => {
    let parsedArgs: Record<string, unknown> | undefined;
    if (row.redacted_args) {
      try {
        parsedArgs = JSON.parse(row.redacted_args) as Record<string, unknown>;
      } catch {
        parsedArgs = undefined;
      }
    }
    return {
      id: row.id,
      userId: row.user_id,
      ...(row.agent_id ? { agentId: row.agent_id } : {}),
      ...(row.run_id ? { runId: row.run_id } : {}),
      ...(row.workflow_run_id ? { workflowRunId: row.workflow_run_id } : {}),
      toolName: row.tool_name,
      source: row.source,
      permissionTier: row.permission_tier as ToolPermissionTier,
      status: row.status as ToolAuditEntry['status'],
      durationMs: row.duration_ms,
      ...(parsedArgs ? { redactedArgs: parsedArgs } : {}),
      ...(row.error ? { error: row.error } : {}),
      createdAt: row.created_at,
    };
  });
}
