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

export type WorkflowStepType = 'agent' | 'tool' | 'condition';
export type WorkflowConditionOp =
  | 'eq'
  | 'neq'
  | 'contains'
  | 'exists'
  | 'truthy'
  | 'gt'
  | 'lt';

export interface WorkflowStep {
  id: string;
  name?: string;
  type: WorkflowStepType;
  timeoutMs?: number;
  retryCount?: number;
  nextStepId?: string;
  agentId?: string;
  promptTemplate?: string;
  toolName?: string;
  argsTemplate?: Record<string, unknown>;
  permissionMode?: 'ask' | 'auto_safe' | 'restricted';
  expression?: {
    left: string;
    op: WorkflowConditionOp;
    right?: string | number | boolean;
  };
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

export interface WorkflowInput {
  name: string;
  description?: string;
  steps: WorkflowStep[];
  enabled?: boolean;
  maxRunTimeoutMs?: number;
}

export interface WorkflowRun {
  id: string;
  workflowId: string;
  userId: string;
  status:
    | 'running'
    | 'awaiting_approval'
    | 'completed'
    | 'failed'
    | 'cancelled';
  currentStepId?: string;
  input: Record<string, unknown>;
  variables: Record<string, unknown>;
  stepResults: Array<{
    stepId: string;
    type: WorkflowStepType;
    status: 'succeeded' | 'failed' | 'denied' | 'awaiting_approval' | 'skipped';
    attempts: number;
    output?: string;
    matchedBranch?: 'then' | 'else';
    durationMs: number;
    error?: string;
  }>;
  pendingApproval?: {
    kind: 'tool' | 'agent';
    approvalId: string;
    stepId: string;
    toolName: string;
    agentRunId?: string;
    reason: string;
  };
  finalOutput?: string;
  error?: string;
  createdAt: number;
  updatedAt: number;
  finishedAt?: number;
}

export const workflowsApi = {
  list: (): Promise<ApiResponse<Workflow[]>> => {
    if (isDemoMode()) return createDemoResponse([]);
    return api.get('/workflows').then(res => res.data);
  },

  get: (workflowId: string): Promise<ApiResponse<Workflow>> =>
    api.get(`/workflows/${workflowId}`).then(res => res.data),

  create: (input: WorkflowInput): Promise<ApiResponse<Workflow>> =>
    api.post('/workflows', input).then(res => res.data),

  update: (
    workflowId: string,
    input: Partial<WorkflowInput>
  ): Promise<ApiResponse<Workflow>> =>
    api.put(`/workflows/${workflowId}`, input).then(res => res.data),

  remove: (workflowId: string): Promise<ApiResponse> =>
    api.delete(`/workflows/${workflowId}`).then(res => res.data),

  run: (
    workflowId: string,
    payload: {
      input?: Record<string, unknown>;
      variables?: Record<string, unknown>;
    } = {}
  ): Promise<ApiResponse<WorkflowRun>> =>
    api.post(`/workflows/${workflowId}/runs`, payload).then(res => res.data),

  listRuns: (workflowId?: string): Promise<ApiResponse<WorkflowRun[]>> => {
    if (isDemoMode()) return createDemoResponse([]);
    return api
      .get('/workflows/runs', {
        params: workflowId ? { workflowId } : undefined,
      })
      .then(res => res.data);
  },

  getRun: (runId: string): Promise<ApiResponse<WorkflowRun>> =>
    api.get(`/workflows/runs/${runId}`).then(res => res.data),

  approveRun: (
    runId: string,
    approve: boolean,
    scope: 'once' | 'session' | 'always' = 'once'
  ): Promise<ApiResponse<WorkflowRun>> =>
    api
      .post(`/workflows/runs/${runId}/approve`, { approve, scope })
      .then(res => res.data),

  cancelRun: (runId: string): Promise<ApiResponse<WorkflowRun>> =>
    api.post(`/workflows/runs/${runId}/cancel`).then(res => res.data),
};

export default workflowsApi;
