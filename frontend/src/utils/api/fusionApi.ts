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
  ApiResponse,
  CapabilityName,
  ChatMessage,
  FusionAvailability,
  FusionEstimateResult,
  FusionExecutionRecord,
  FusionRouteOutcome,
  FusionTaskPlan,
  FusionTokenUsage,
} from '@/types';
import { isDemoMode } from '@/utils/demoMode';
import { API_BASE_URL } from '@/utils/config';
import { api, createDemoResponse } from './client';
import { session } from './session';

export interface FusionEstimateRequest {
  prompt: string;
  modelKeys: string[];
  judgeModelKey?: string;
  includeJudge?: boolean;
  synthesisModelKey?: string;
  includeSynthesis?: boolean;
  requiredCapabilities?: CapabilityName[];
  concurrency?: number;
  timeoutMs?: number;
  fusionDepth?: number;
  origin?: string;
}

export interface FusionExecuteRequest {
  estimateId: string;
  confirmationToken: string;
  explicitOptIn: boolean;
  confirmQuotaConsumption: boolean;
  prompt: string;
  executionId?: string;
  fusionDepth?: number;
  origin?: string;
}

export interface FusionRouteRequest {
  mode: string;
  selectedModelKey?: string;
  taskCategory?: string;
  requiredCapabilities?: CapabilityName[];
  preferredProviders?: string[];
  includeAllRegisteredProviders?: boolean;
  promptSummary?: string;
}

export const fusionApi = {
  getAvailability: async (): Promise<ApiResponse<FusionAvailability>> => {
    if (isDemoMode()) {
      return createDemoResponse<FusionAvailability>({
        enabled: false,
        requiresExplicitOptIn: true,
        automaticRoutingEnabled: false,
        limits: {
          minModels: 2,
          maxModels: 5,
          maxPromptChars: 16000,
          defaultConcurrency: 3,
          maxConcurrency: 5,
          minTimeoutMs: 1000,
          maxTimeoutMs: 60000,
          defaultTimeoutMs: 20000,
          estimateTtlMs: 300000,
        },
        quotaWarning: 'Multi-model fusion is disabled in demo mode.',
        quotaStatus: 'unknown',
        models: [],
      });
    }
    const response = await api.get('/fusion/availability');
    return response.data;
  },

  getIntelligence: async (params?: {
    providerId?: string;
    taskCategory?: string;
    pricingTier?: string;
  }): Promise<ApiResponse<unknown[]>> => {
    if (isDemoMode()) {
      return createDemoResponse<unknown[]>([]);
    }
    const response = await api.get('/fusion/intelligence', { params });
    return response.data;
  },

  planTask: async (
    prompt: string,
    context?: {
      hasImages?: boolean;
      hasAudio?: boolean;
      hasVideo?: boolean;
      attachmentCount?: number;
    }
  ): Promise<ApiResponse<FusionTaskPlan>> => {
    const response = await api.post('/fusion/plan', { prompt, ...context });
    return response.data;
  },

  routeDecision: async (
    request: FusionRouteRequest
  ): Promise<ApiResponse<FusionRouteOutcome>> => {
    const response = await api.post('/fusion/route', request);
    return response.data;
  },

  estimate: async (
    request: FusionEstimateRequest
  ): Promise<ApiResponse<FusionEstimateResult>> => {
    const response = await api.post('/fusion/estimate', request);
    return response.data;
  },

  execute: async (
    request: FusionExecuteRequest
  ): Promise<ApiResponse<FusionExecutionRecord>> => {
    const response = await api.post('/fusion/execute', request);
    return response.data;
  },

  startExecution: async (
    request: FusionExecuteRequest
  ): Promise<ApiResponse<FusionExecutionRecord>> => {
    const response = await api.post('/fusion/executions/start', request);
    return response.data;
  },

  listExecutions: async (): Promise<ApiResponse<FusionExecutionRecord[]>> => {
    if (isDemoMode()) {
      return createDemoResponse<FusionExecutionRecord[]>([]);
    }
    const response = await api.get('/fusion/executions');
    return response.data;
  },

  getExecution: async (
    executionId: string
  ): Promise<ApiResponse<FusionExecutionRecord>> => {
    const response = await api.get(
      `/fusion/executions/${encodeURIComponent(executionId)}`
    );
    return response.data;
  },

  cancelExecution: async (
    executionId: string
  ): Promise<ApiResponse<{ cancelled: boolean }>> => {
    const response = await api.post(
      `/fusion/executions/${encodeURIComponent(executionId)}/cancel`
    );
    return response.data;
  },

  getCatalog: async (params?: {
    search?: string;
    providerId?: string;
    capability?: string;
    pricingTier?: string;
    availability?: string;
    includeUnavailable?: boolean;
    minContextWindow?: number;
    selectedDeploymentKey?: string;
  }): Promise<ApiResponse<UnifiedCatalogSnapshot>> => {
    if (isDemoMode()) {
      return createDemoResponse<UnifiedCatalogSnapshot>({
        generatedAt: new Date().toISOString(),
        totalDeployments: 0,
        availableDeployments: 0,
        unavailableDeployments: 0,
        familyCount: 0,
        families: [],
        deployments: [],
        selectedDeploymentKey: null,
      });
    }
    const response = await api.get('/fusion/catalog', { params });
    return response.data;
  },

  refreshCatalog: async (options?: {
    forceRefresh?: boolean;
  }): Promise<
    ApiResponse<{
      summary: {
        refreshedAt: string;
        providersSynced: number;
        modelsDiscovered: number;
        prunedModels: number;
        prunedDeployments: number;
        ollamaModels: number;
      };
      snapshot: UnifiedCatalogSnapshot;
    }>
  > => {
    if (isDemoMode()) {
      return createDemoResponse({
        summary: {
          refreshedAt: new Date().toISOString(),
          providersSynced: 0,
          modelsDiscovered: 0,
          prunedModels: 0,
          prunedDeployments: 0,
          ollamaModels: 0,
        },
        snapshot: {
          generatedAt: new Date().toISOString(),
          totalDeployments: 0,
          availableDeployments: 0,
          unavailableDeployments: 0,
          familyCount: 0,
          families: [],
          deployments: [],
          selectedDeploymentKey: null,
        },
      });
    }
    const response = await api.post('/fusion/catalog/refresh', {
      forceRefresh: options?.forceRefresh !== false,
    });
    return response.data;
  },

  getRoles: async (): Promise<ApiResponse<ModelRoleView[]>> => {
    if (isDemoMode()) return createDemoResponse<ModelRoleView[]>([]);
    const response = await api.get('/fusion/roles');
    return response.data;
  },

  getRoleFallbacks: async (): Promise<ApiResponse<RoleFallbackEventView[]>> => {
    if (isDemoMode()) return createDemoResponse<RoleFallbackEventView[]>([]);
    const response = await api.get('/fusion/roles/fallbacks');
    return response.data;
  },

  updateRole: async (
    role: string,
    payload: {
      mode: 'automatic' | 'pinned';
      primaryDeploymentKey?: string | null;
      backupDeploymentKeys?: string[];
      preferredProviders?: string[];
      capabilityFilters?: string[];
      workerBackupPools?: Record<string, string[]>;
    }
  ): Promise<ApiResponse<unknown>> => {
    const response = await api.put(
      `/fusion/roles/${encodeURIComponent(role)}`,
      payload
    );
    return response.data;
  },

  resetRole: async (
    role: string
  ): Promise<ApiResponse<{ reset: boolean; role: string }>> => {
    const response = await api.post(
      `/fusion/roles/${encodeURIComponent(role)}/reset`
    );
    return response.data;
  },

  resetAllRoles: async (): Promise<ApiResponse<{ reset: boolean }>> => {
    const response = await api.post('/fusion/roles/reset-all');
    return response.data;
  },

  executeDecisionSupervisor: async (payload: {
    prompt: string;
    requiredCapabilities?: CapabilityName[];
    maxCorrectionCycles?: number;
    maxWorkerCalls?: number;
    supervisorPrimaryKey?: string;
    supervisorBackupKeys?: string[];
    workerPoolKeys?: string[];
    images?: string[];
    allowExternalMedia?: boolean;
    workspaceEnabled?: boolean;
    workTaskId?: string;
    executionId?: string;
    sessionId?: string;
    userMessageId?: string;
    assistantMessageId?: string;
  }): Promise<ApiResponse<SupervisorExecutionView>> => {
    const response = await api.post('/fusion/decision/execute', payload);
    return response.data;
  },

  executeFusionOrchestration: async (payload: {
    prompt: string;
    requiredCapabilities?: CapabilityName[];
    maxConcurrency?: number;
    allowExtendedConcurrency?: boolean;
    includeJudge?: boolean;
    includeSynthesis?: boolean;
    supervisorPrimaryKey?: string;
    supervisorBackupKeys?: string[];
    workerPoolKeys?: string[];
    images?: string[];
    allowExternalMedia?: boolean;
    workspaceEnabled?: boolean;
    workTaskId?: string;
    executionId?: string;
    sessionId?: string;
    userMessageId?: string;
    assistantMessageId?: string;
  }): Promise<ApiResponse<SupervisorExecutionView>> => {
    const response = await api.post('/fusion/supervisor/execute', payload);
    return response.data;
  },

  listSupervisorExecutions: async (): Promise<
    ApiResponse<SupervisorExecutionView[]>
  > => {
    if (isDemoMode()) return createDemoResponse<SupervisorExecutionView[]>([]);
    const response = await api.get('/fusion/supervisor/executions');
    return response.data;
  },

  getSupervisorExecution: async (
    executionId: string
  ): Promise<ApiResponse<SupervisorExecutionView>> => {
    const response = await api.get(
      `/fusion/supervisor/executions/${encodeURIComponent(executionId)}`
    );
    return response.data;
  },

  cancelSupervisorExecution: async (
    executionId: string
  ): Promise<ApiResponse<{ cancelled: boolean }>> => {
    const response = await api.post(
      `/fusion/supervisor/executions/${encodeURIComponent(executionId)}/cancel`
    );
    return response.data;
  },

  streamExecution: (
    executionId: string,
    handlers: {
      onSnapshot: (snapshot: SupervisorExecutionView) => void;
      onDone?: () => void;
      onError?: () => void;
    }
  ): (() => void) => {
    const controller = new AbortController();
    const url = `${API_BASE_URL}/fusion/executions/${encodeURIComponent(executionId)}/stream`;
    void (async () => {
      try {
        const res = await fetch(url, {
          method: 'GET',
          headers: {
            Accept: 'text/event-stream',
            ...session.requestHeaders(),
          },
          credentials: 'include',
          signal: controller.signal,
        });
        if (!res.ok || !res.body) {
          handlers.onError?.();
          return;
        }
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const frames = buffer.split('\n\n');
          buffer = frames.pop() ?? '';
          for (const frame of frames) {
            const lines = frame.split('\n');
            let eventName = 'message';
            let dataLine = '';
            for (const line of lines) {
              if (line.startsWith('event:')) {
                eventName = line.slice(6).trim();
              } else if (line.startsWith('data:')) {
                dataLine += line.slice(5).trim();
              }
            }
            if (!dataLine) continue;
            if (eventName === 'snapshot') {
              try {
                handlers.onSnapshot(
                  JSON.parse(dataLine) as SupervisorExecutionView
                );
              } catch {
                // Ignore malformed SSE payload frames.
              }
            } else if (eventName === 'done') {
              handlers.onDone?.();
              return;
            }
          }
        }
        handlers.onDone?.();
      } catch {
        if (!controller.signal.aborted) {
          handlers.onError?.();
        }
      }
    })();
    return () => {
      controller.abort();
    };
  },

  getWorkspaceToolchains: async (
    refresh = false
  ): Promise<
    ApiResponse<{
      checkedAt: number;
      platform: string;
      arch: string;
      tools: Record<
        string,
        {
          name: string;
          installed: boolean;
          command: string;
          version?: string;
          unavailableReason?: string;
        }
      >;
      languages: Array<{
        language: string;
        label: string;
        status: 'ready' | 'partial' | 'missing';
        detectedTools: string[];
        missingTools: string[];
        setupNote: string;
      }>;
    }>
  > => {
    if (isDemoMode()) {
      return createDemoResponse({
        checkedAt: Date.now(),
        platform: 'browser',
        arch: 'unknown',
        tools: {},
        languages: [],
      });
    }
    const response = await api.get('/fusion/workspace/toolchains', {
      params: refresh ? { refresh: 'true' } : undefined,
    });
    return response.data;
  },
};

export interface ModelDeploymentView {
  deploymentKey: string;
  familyId: string;
  familyDisplayName: string;
  vendor: string;
  version: string | null;
  providerId: string;
  providerName: string;
  providerModelId: string;
  endpoint: string | null;
  credentialRefLabel: string;
  region: string | null;
  apiCompatibility: string;
  availability:
    'available' | 'unavailable' | 'degraded' | 'quarantined' | 'unknown';
  availabilityReason: string | null;
  selectedByRouter: boolean;
  deprecated: boolean;
  capabilities: {
    contextWindow: number | null;
    maxOutputTokens: number | null;
    inputModalities: string[];
    outputModalities: string[];
    reasoning?: { supported: boolean | null; status: string } | null;
    tools?: { supported: boolean | null; status: string } | null;
    structuredOutput?: { supported: boolean | null; status: string } | null;
    vision?: { supported: boolean | null; status: string } | null;
    coding?: { supported: boolean | null; status: string } | null;
    pricing: { tier: string; source: string; verifiedAt: string | null };
    observedLatencyMs: number | null;
    verificationStatus: string;
    confidence: number;
  };
}

export interface CanonicalModelFamilyView {
  familyId: string;
  displayName: string;
  vendor: string;
  version: string | null;
  deploymentCount: number;
  availableDeploymentCount: number;
  unavailableDeploymentCount: number;
  hasCapabilityVariance: boolean;
  deployments: ModelDeploymentView[];
}

export interface UnifiedCatalogSnapshot {
  generatedAt: string;
  totalDeployments: number;
  availableDeployments: number;
  unavailableDeployments: number;
  familyCount: number;
  families: CanonicalModelFamilyView[];
  deployments: ModelDeploymentView[];
  selectedDeploymentKey: string | null;
}

export interface ModelRoleView {
  role: string;
  label: string;
  description: string;
  isPool: boolean;
  requiredCapabilities: string[];
  minContextWindow?: number;
  assignment: {
    role: string;
    mode: 'automatic' | 'pinned';
    primaryDeploymentKey: string | null;
    backupDeploymentKeys: string[];
    preferredProviders: string[];
    capabilityFilters: string[];
    workerBackupPools?: Record<string, string[]>;
    updatedAt: string;
  };
  resolvedPrimary: string | null;
  resolvedBackups: string[];
  backupStatus?: 'available' | 'single_model_no_backup' | 'none_eligible';
  compatibilityWarnings?: string[];
  recommendationReasons: string[];
}

export interface RoleFallbackEventView {
  role: string;
  fromDeploymentKey: string;
  toDeploymentKey: string;
  reason: string;
  at: string;
}

export interface SupervisorWorkerView {
  taskId: string;
  title: string;
  description: string;
  selectedDeploymentKey: string | null;
  actualDeploymentKey: string | null;
  backupPool: string[];
  backupActivated: boolean;
  status: string;
  startedAtMs: number | null;
  finishedAtMs: number | null;
  latencyMs: number | null;
  summary: string | null;
  output: string | null;
  errors: string[];
  untrustedInjectionSuspected?: boolean;
  untrustedFlags?: string[];
}

export interface SupervisorExecutionView {
  executionId: string;
  mode: 'decision_supervisor' | 'fusion';
  status: string;
  createdAt: string;
  finishedAt: string | null;
  planSummary: string;
  supervisorPrimaryKey: string | null;
  supervisorActualKey: string | null;
  supervisorBackupActivated: boolean;
  supervisorBackupStatus?:
    'available' | 'single_model_no_backup' | 'none_eligible';
  supervisorSelectionReasons?: string[];
  stoppingReason: string;
  correctionCyclesCompleted: number;
  mockExecution: boolean;
  workers: SupervisorWorkerView[];
  finalOutput: string | null;
  error?: string | null;
  usage?: FusionTokenUsage;
  sessionMessage?: ChatMessage;
  userMessage?: ChatMessage;
  workspace?: {
    workTaskId: string;
    previewUrl?: string | null;
    previewStatus?: string;
  };
  integration?: {
    evidence: string[];
    agreements: string[];
    contradictions: string[];
    duplicates: string[];
    missingSubtasks: string[];
    failedOrIncompleteSubtasks: string[];
    integratedResult: string | null;
    verificationOutcome: string;
    verificationNotes: string[];
    consensusStatus?: string;
    contradictionsDetected?: boolean;
    missingInformation?: string[];
    synthesisStatus?: 'completed' | 'failed' | 'skipped' | 'cancelled';
    synthesizerDeploymentKey?: string | null;
    judgeDeploymentKey?: string | null;
    proposerDeploymentKeys?: string[];
    proposerCount?: number;
  };
  events: Array<{
    seq: number;
    phase: string;
    message: string;
    at: string;
    taskId?: string;
    deploymentKey?: string;
    nextDeploymentKey?: string;
    backupActivated?: boolean;
  }>;
}

export default fusionApi;
