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

import type { ApiResponse, ChatMessage } from '@/types';
import { API_BASE_URL } from '@/utils/config';
import { isDemoMode } from '@/utils/demoMode';
import { api, createDemoResponse } from './client';
import { session } from './session';

export type AgentPermissionMode = 'ask' | 'auto_safe' | 'restricted';

export interface CustomAgent {
  id: string;
  userId: string;
  name: string;
  description: string;
  systemPrompt: string;
  model?: string;
  providerId?: string;
  routingMode: 'manual' | 'recommended' | 'automatic';
  taskCategory: string;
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
  name: string;
  description?: string;
  systemPrompt: string;
  model?: string;
  providerId?: string;
  routingMode?: 'manual' | 'recommended' | 'automatic';
  taskCategory?: string;
  allowedTools?: string[];
  mcpServerIds?: string[];
  skillIds?: string[];
  permissionMode?: AgentPermissionMode;
  maxSteps?: number;
  maxIterations?: number;
  stepTimeoutMs?: number;
  enabled?: boolean;
}

export interface AgentRun {
  id: string;
  agentId: string;
  userId: string;
  sessionId?: string;
  status:
    'running' | 'awaiting_approval' | 'completed' | 'failed' | 'cancelled';
  prompt: string;
  finalOutput?: string;
  error?: string;
  iterationCount: number;
  stepCount: number;
  pendingApproval?: {
    approvalId: string;
    callId: string;
    toolName: string;
    permissionTier: string;
    arguments: Record<string, unknown>;
    reason: string;
    createdAt: number;
  };
  createdAt: number;
  updatedAt: number;
  finishedAt?: number;
}

export interface AgentRunStep {
  id: string;
  runId: string;
  stepIndex: number;
  iteration: number;
  kind: 'plan' | 'tool' | 'approval' | 'answer' | 'error';
  toolName?: string;
  status: 'succeeded' | 'failed' | 'denied' | 'awaiting_approval' | 'cancelled';
  summary: string;
  output?: string;
  durationMs?: number;
  createdAt: number;
}

export type AgentRunEvent =
  | { type: 'run_started'; runId: string; agentId: string }
  | { type: 'step'; runId: string; step: AgentRunStep }
  | {
      type: 'approval_required';
      runId: string;
      pending: NonNullable<AgentRun['pendingApproval']>;
    }
  | { type: 'token'; runId: string; text: string }
  | {
      type: 'run_completed';
      runId: string;
      status: AgentRun['status'];
      finalOutput?: string;
    }
  | { type: 'run_error'; runId?: string; error: string }
  | { type: 'summary'; run: AgentRun; steps: AgentRunStep[] };

export interface ChatAgentRunResponse {
  run: AgentRun;
  steps: AgentRunStep[];
  userMessage?: ChatMessage;
  assistantMessage?: ChatMessage;
}

/**
 * Pure incremental SSE frame parser for `/agents/:id/runs?stream=true`.
 * Returns parsed `AgentRunEvent` items plus any trailing incomplete chunk.
 */
export function parseAgentSseBuffer(buffer: string): {
  events: AgentRunEvent[];
  remainder: string;
} {
  const normalized = buffer.replace(/\r\n/g, '\n');
  const frames = normalized.split('\n\n');
  const remainder = frames.pop() ?? '';
  const events: AgentRunEvent[] = [];

  for (const frame of frames) {
    const dataLines = frame
      .split('\n')
      .filter(line => line.startsWith('data:'))
      .map(line => line.slice(5).trimStart());
    if (dataLines.length === 0) continue;
    const rawJson = dataLines.join('\n').trim();
    if (!rawJson || rawJson === '[DONE]') continue;
    try {
      const parsed = JSON.parse(rawJson) as AgentRunEvent;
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

export const agentsApi = {
  list: (): Promise<ApiResponse<CustomAgent[]>> => {
    if (isDemoMode()) return createDemoResponse([]);
    return api.get('/agents').then(res => res.data);
  },

  get: (agentId: string): Promise<ApiResponse<CustomAgent>> =>
    api.get(`/agents/${agentId}`).then(res => res.data),

  create: (input: CustomAgentInput): Promise<ApiResponse<CustomAgent>> =>
    api.post('/agents', input).then(res => res.data),

  update: (
    agentId: string,
    input: Partial<CustomAgentInput>
  ): Promise<ApiResponse<CustomAgent>> =>
    api.put(`/agents/${agentId}`, input).then(res => res.data),

  remove: (agentId: string): Promise<ApiResponse> =>
    api.delete(`/agents/${agentId}`).then(res => res.data),

  toggle: (
    agentId: string,
    enabled?: boolean
  ): Promise<ApiResponse<CustomAgent>> =>
    api.post(`/agents/${agentId}/toggle`, { enabled }).then(res => res.data),

  duplicate: (agentId: string): Promise<ApiResponse<CustomAgent>> =>
    api.post(`/agents/${agentId}/duplicate`).then(res => res.data),

  run: (
    agentId: string,
    prompt: string,
    sessionId?: string
  ): Promise<ApiResponse<{ run: AgentRun; steps: AgentRunStep[] }>> =>
    api
      .post(`/agents/${agentId}/runs`, { prompt, sessionId })
      .then(res => res.data),

  listRuns: (agentId?: string): Promise<ApiResponse<AgentRun[]>> => {
    if (isDemoMode()) return createDemoResponse([]);
    return api
      .get('/agents/runs', { params: agentId ? { agentId } : undefined })
      .then(res => res.data);
  },

  getRun: (
    runId: string
  ): Promise<ApiResponse<{ run: AgentRun; steps: AgentRunStep[] }>> =>
    api.get(`/agents/runs/${runId}`).then(res => res.data),

  approveRun: (
    runId: string,
    approve: boolean,
    scope: 'once' | 'session' | 'always' = 'once'
  ): Promise<ApiResponse<{ run: AgentRun; steps: AgentRunStep[] }>> =>
    api
      .post(`/agents/runs/${runId}/approve`, { approve, scope })
      .then(res => res.data),

  cancelRun: (runId: string): Promise<ApiResponse<AgentRun>> =>
    api.post(`/agents/runs/${runId}/cancel`).then(res => res.data),

  /**
   * Streams execution events from `POST /agents/:id/runs?stream=true` via fetch
   * + ReadableStream so session auth headers and AbortController cancellation work cleanly.
   */
  runStream: async (
    agentId: string,
    prompt: string,
    options: {
      sessionId?: string;
      signal?: AbortSignal;
      onEvent: (event: AgentRunEvent) => void;
    }
  ): Promise<{ run: AgentRun; steps: AgentRunStep[] } | null> => {
    const response = await fetch(
      `${API_BASE_URL}/agents/${encodeURIComponent(agentId)}/runs?stream=true`,
      {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'text/event-stream',
          ...session.requestHeaders(),
        },
        body: JSON.stringify({
          prompt,
          ...(options.sessionId ? { sessionId: options.sessionId } : {}),
        }),
        signal: options.signal,
      }
    );

    if (!response.ok) {
      let message = `Agent stream failed (${response.status})`;
      try {
        const body = (await response.json()) as { error?: string };
        if (body?.error) message = body.error;
      } catch {
        // Fallback to HTTP status message.
      }
      throw new Error(message);
    }

    if (!response.body) {
      throw new Error('Streaming response body is unavailable');
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let summary: { run: AgentRun; steps: AgentRunStep[] } | null = null;

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const parsed = parseAgentSseBuffer(buffer);
      buffer = parsed.remainder;
      for (const event of parsed.events) {
        if (event.type === 'summary') {
          summary = { run: event.run, steps: event.steps };
        }
        options.onEvent(event);
      }
    }

    if (buffer.trim()) {
      const tail = parseAgentSseBuffer(`${buffer}\n\n`);
      for (const event of tail.events) {
        if (event.type === 'summary') {
          summary = { run: event.run, steps: event.steps };
        }
        options.onEvent(event);
      }
    }

    return summary;
  },

  runInChat: (
    sessionId: string,
    agentId: string,
    prompt: string
  ): Promise<ApiResponse<ChatAgentRunResponse>> =>
    api
      .post(`/chat/sessions/${encodeURIComponent(sessionId)}/agent-run`, {
        agentId,
        prompt,
      })
      .then(res => res.data),
};

export default agentsApi;
