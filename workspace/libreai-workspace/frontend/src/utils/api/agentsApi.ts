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

import type { ApiResponse } from '@/types';
import { isDemoMode } from '@/utils/demoMode';
import { api, createDemoResponse } from './client';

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
    | 'running'
    | 'awaiting_approval'
    | 'completed'
    | 'failed'
    | 'cancelled';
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
};

export default agentsApi;
