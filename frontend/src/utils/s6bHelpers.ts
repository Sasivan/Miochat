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

import type {
  AgentPermissionMode,
  CustomAgent,
  CustomAgentInput,
  ToolPermissionTier,
  ToolRegistryEntry,
} from '@/utils/api';

/**
 * Pure incremental SSE frame parser for `/agents/:id/runs?stream=true`.
 * Returns parsed event objects plus any trailing incomplete chunk.
 */
export function parseAgentSseBuffer<
  T extends { type: string } = { type: string; [key: string]: unknown },
>(
  buffer: string
): {
  events: T[];
  remainder: string;
} {
  const normalized = buffer.replace(/\r\n/g, '\n');
  const frames = normalized.split('\n\n');
  const remainder = frames.pop() ?? '';
  const events: T[] = [];

  for (const frame of frames) {
    const dataLines = frame
      .split('\n')
      .filter(line => line.startsWith('data:'))
      .map(line => line.slice(5).trimStart());
    if (dataLines.length === 0) continue;
    const rawJson = dataLines.join('\n').trim();
    if (!rawJson || rawJson === '[DONE]') continue;
    try {
      const parsed = JSON.parse(rawJson) as T;
      if (
        parsed &&
        typeof parsed === 'object' &&
        typeof parsed.type === 'string'
      ) {
        events.push(parsed);
      }
    } catch {
      // Ignore malformed SSE frames so the stream keeps progressing safely.
    }
  }

  return { events, remainder };
}

export const AGENT_MIN_STEPS = 1;
export const AGENT_MAX_STEPS = 40;
export const AGENT_MIN_ITERATIONS = 1;
export const AGENT_MAX_ITERATIONS = 20;
export const AGENT_MIN_TIMEOUT_MS = 1000;
export const AGENT_MAX_TIMEOUT_MS = 120000;

export function filterAgents(
  agents: CustomAgent[],
  options: {
    query: string;
    status: 'all' | 'enabled' | 'disabled';
    permissionMode: 'all' | AgentPermissionMode;
  }
): CustomAgent[] {
  const q = options.query.trim().toLowerCase();
  return agents.filter(agent => {
    if (options.status === 'enabled' && !agent.enabled) return false;
    if (options.status === 'disabled' && agent.enabled) return false;
    if (
      options.permissionMode !== 'all' &&
      agent.permissionMode !== options.permissionMode
    ) {
      return false;
    }
    if (!q) return true;
    const haystack = [
      agent.name,
      agent.description,
      agent.systemPrompt,
      agent.model ?? '',
      agent.taskCategory,
      ...agent.allowedTools,
    ]
      .join(' ')
      .toLowerCase();
    return haystack.includes(q);
  });
}

export function validateAgentFormInput(
  input: Partial<CustomAgentInput>
): string[] {
  const errors: string[] = [];
  if (!input.name?.trim()) {
    errors.push('Agent name is required.');
  } else if (input.name.trim().length > 100) {
    errors.push('Agent name must be 100 characters or fewer.');
  }

  if (!input.systemPrompt?.trim()) {
    errors.push('Instructions (system prompt) are required.');
  }

  if (input.maxSteps !== undefined) {
    if (
      !Number.isInteger(input.maxSteps) ||
      input.maxSteps < AGENT_MIN_STEPS ||
      input.maxSteps > AGENT_MAX_STEPS
    ) {
      errors.push(
        `Max steps must be an integer between ${AGENT_MIN_STEPS} and ${AGENT_MAX_STEPS}.`
      );
    }
  }

  if (input.maxIterations !== undefined) {
    if (
      !Number.isInteger(input.maxIterations) ||
      input.maxIterations < AGENT_MIN_ITERATIONS ||
      input.maxIterations > AGENT_MAX_ITERATIONS
    ) {
      errors.push(
        `Max iterations must be an integer between ${AGENT_MIN_ITERATIONS} and ${AGENT_MAX_ITERATIONS}.`
      );
    }
  }

  if (input.stepTimeoutMs !== undefined) {
    if (
      !Number.isInteger(input.stepTimeoutMs) ||
      input.stepTimeoutMs < AGENT_MIN_TIMEOUT_MS ||
      input.stepTimeoutMs > AGENT_MAX_TIMEOUT_MS
    ) {
      errors.push(
        `Step timeout must be between ${AGENT_MIN_TIMEOUT_MS} and ${AGENT_MAX_TIMEOUT_MS} ms.`
      );
    }
  }

  return errors;
}

export function filterRegistryTools(
  tools: ToolRegistryEntry[],
  options: {
    query: string;
    source: string;
    tier: string;
  }
): ToolRegistryEntry[] {
  const q = options.query.trim().toLowerCase();
  return tools.filter(tool => {
    if (options.source !== 'all' && tool.source !== options.source)
      return false;
    if (options.tier !== 'all' && tool.permissionTier !== options.tier) {
      return false;
    }
    if (!q) return true;
    const haystack = [
      tool.name,
      tool.toolName,
      tool.description,
      tool.source,
      tool.permissionTier,
      tool.serverName ?? '',
    ]
      .join(' ')
      .toLowerCase();
    return haystack.includes(q);
  });
}

export function parseToolArgumentsJson(
  raw: string
): { ok: true; args: Record<string, unknown> } | { ok: false; error: string } {
  const trimmed = raw.trim();
  if (!trimmed) return { ok: true, args: {} };
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ok: false, error: 'Arguments must be a JSON object.' };
    }
    return { ok: true, args: parsed as Record<string, unknown> };
  } catch (error) {
    return {
      ok: false,
      error:
        error instanceof Error
          ? `Invalid JSON: ${error.message}`
          : 'Invalid JSON.',
    };
  }
}

export function permissionTierRequiresConfirm(
  tier: ToolPermissionTier
): boolean {
  return tier !== 'read_only';
}

export function formatDurationMs(durationMs?: number): string {
  if (durationMs === undefined || !Number.isFinite(durationMs)) return '—';
  if (durationMs < 1000) return `${Math.round(durationMs)} ms`;
  return `${(durationMs / 1000).toFixed(2)} s`;
}

export function formatPermissionTierLabel(tier: ToolPermissionTier): string {
  switch (tier) {
    case 'read_only':
      return 'Read-only';
    case 'network_egress':
      return 'Network egress';
    case 'workspace_write':
      return 'Workspace write';
    case 'external_side_effect':
      return 'External side effect';
    case 'restricted':
      return 'Restricted';
  }
}

export function formatPermissionModeLabel(mode: AgentPermissionMode): string {
  switch (mode) {
    case 'ask':
      return 'Ask before side effects';
    case 'auto_safe':
      return 'Auto-approve safe reads';
    case 'restricted':
      return 'Restricted (read-only)';
  }
}
