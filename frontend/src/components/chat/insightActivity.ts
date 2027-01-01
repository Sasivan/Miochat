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

import type { ChatSession, ChatToolCall, ToolActivity } from '@/types';
import type { ChatWorkspaceSnapshot } from '@/utils/api';
import type {
  ModelDeploymentView,
  ModelRoleView,
  RoleFallbackEventView,
  SupervisorExecutionView,
  UnifiedCatalogSnapshot,
} from '@/utils/api/fusionApi';
import type { PublicHealthReport } from '@/utils/api/modelApi';

export type InsightTab =
  'insight' | 'files' | 'terminal' | 'browser' | 'history';

export type InsightSectionId =
  | 'overview'
  | 'thinking'
  | 'routing'
  | 'health'
  | 'workspace'
  | 'tools'
  | 'history'
  | 'diagnostics'
  | 'architecture'
  | 'resources';

export const INSIGHT_SECTION_ORDER: readonly InsightSectionId[] = [
  'overview',
  'thinking',
  'routing',
  'health',
  'workspace',
  'tools',
  'history',
  'diagnostics',
  'architecture',
  'resources',
] as const;

export type HistoryFilterScope = 'workspace' | 'project' | 'all';

export type ArchitectureStatus =
  'integrated' | 'native' | 'reference_only' | 'unavailable';

export interface ArchitectureMappingEntry {
  id: string;
  layer: string;
  implementation: string;
  status: ArchitectureStatus;
  detail: string;
}

export const ARCHITECTURE_MAPPING: readonly ArchitectureMappingEntry[] = [
  {
    id: 'frontend',
    layer: 'Frontend chat interface',
    implementation: 'Libre WebUI React frontend',
    status: 'integrated',
    detail: 'Inline execution toggles, composer popups, and Insight workspace.',
  },
  {
    id: 'classifier',
    layer: 'Request intent classification',
    implementation: 'Miochat TypeScript classification pipeline',
    status: 'native',
    detail: 'Deterministic task/intent classification before routing.',
  },
  {
    id: 'auto-router',
    layer: 'Automatic routing',
    implementation: 'Miochat hybrid automatic router',
    status: 'native',
    detail: 'Selects compatible local or configured plugin deployments.',
  },
  {
    id: 'decision',
    layer: 'Decision supervisor',
    implementation: 'Miochat bounded Decision Supervisor',
    status: 'native',
    detail: 'Ranks eligible deployments with bounded retries and fallbacks.',
  },
  {
    id: 'fusion',
    layer: 'Fusion orchestration',
    implementation: 'Miochat two-proposer Fusion pipeline',
    status: 'native',
    detail:
      'Concurrent proposers, contradiction check, optional judge & synthesis.',
  },
  {
    id: 'gateway',
    layer: 'Provider gateway',
    implementation: 'Miochat Node.js/TypeScript provider gateway',
    status: 'native',
    detail: 'Unified deployment keys, health states, and cooldown handling.',
  },
  {
    id: 'lifecycle',
    layer: 'Request lifecycle & validation',
    implementation: 'UnifiedChatOrchestrator with Zod contracts',
    status: 'native',
    detail: 'Single durable execution foundation across all chat modes.',
  },
  {
    id: 'storage',
    layer: 'Persistence',
    implementation: 'SQLite (solo) / PostgreSQL (team) repositories',
    status: 'integrated',
    detail: 'Authoritative state for sessions, executions, and feedback.',
  },
  {
    id: 'streaming',
    layer: 'Streaming transport',
    implementation: 'Durable SSE / WebSocket event gateway',
    status: 'integrated',
    detail: 'Replayable streaming progress without polling silos.',
  },
  {
    id: 'workspace',
    layer: 'Project execution',
    implementation: 'Libre Workspace runtime',
    status: 'integrated',
    detail:
      'Opt-in files, commands, and live preview (deferred when inactive).',
  },
  {
    id: 'quality',
    layer: 'Rating & quality intelligence',
    implementation: 'Native Miochat encrypted feedback & quality store',
    status: 'native',
    detail: 'Beta-smoothed category aggregates and capped 5% exploration.',
  },
  {
    id: 'eval',
    layer: 'Evaluation & datasets',
    implementation: 'Native offline eval dataset suite',
    status: 'native',
    detail:
      'Deterministic offline test matrix; Promptfoo is optional/reference.',
  },
] as const;

export const OPEN_SOURCE_REFERENCES: readonly ArchitectureMappingEntry[] = [
  {
    id: 'ref-routellm',
    layer: 'Routing research',
    implementation: 'RouteLLM',
    status: 'reference_only',
    detail:
      'Referenced for routing tradeoffs; not deployed as a runtime service.',
  },
  {
    id: 'ref-vllm-sr',
    layer: 'Semantic routing research',
    implementation: 'vLLM Semantic Router',
    status: 'reference_only',
    detail: 'Referenced for classification design; not installed or running.',
  },
  {
    id: 'ref-openfusion',
    layer: 'Multi-model synthesis research',
    implementation: 'OpenFusion',
    status: 'reference_only',
    detail: 'Referenced for proposer/synthesis patterns; not deployed.',
  },
  {
    id: 'ref-langgraph',
    layer: 'Graph orchestration research',
    implementation: 'LangGraph',
    status: 'reference_only',
    detail: 'Referenced for bounded state flows; not a runtime dependency.',
  },
  {
    id: 'ref-promptfoo',
    layer: 'Evaluation tooling',
    implementation: 'Promptfoo',
    status: 'reference_only',
    detail: 'Optional external eval runner; not running in this deployment.',
  },
  {
    id: 'ref-langfuse',
    layer: 'Observability reference',
    implementation: 'Langfuse / LiteLLM / Portkey / Phoenix',
    status: 'unavailable',
    detail: 'Not integrated or running; zero external telemetry by design.',
  },
] as const;

export type WorkflowMode = 'direct' | 'auto' | 'decision' | 'fusion';

export type StepStatus =
  'completed' | 'active' | 'pending' | 'skipped' | 'failed' | 'warning';

export interface InsightWorkflowStep {
  id: string;
  titleKey: string;
  status: StepStatus;
  summary?: string;
  details: string[];
  kind: 'planned' | 'model' | 'tool' | 'verification';
  deploymentKey?: string | null;
  latencyMs?: number | null;
  errors?: string[];
  proposer?: boolean;
  taskId?: string;
  backupActivated?: boolean;
}

export type DiagnosticState = 'ok' | 'degraded' | 'offline' | 'unverified';

export interface BackendDiagnosticItem {
  id: 'api' | 'gateway' | 'provider' | 'runtime' | 'workspace' | 'tools';
  status: DiagnosticState;
  detail: string;
  latencyMs?: number | null;
}

export interface InsightWebResource {
  title: string;
  url: string;
  hostname: string;
}

export interface InsightRagResource {
  id: string;
  filename: string;
  citationsCount: number;
  full: boolean;
}

export interface InsightAttachedDoc {
  id: string;
  filename: string;
  contentChars?: number;
}

export interface InsightResourcesSnapshot {
  web: InsightWebResource[];
  rag: InsightRagResource[];
  attached: InsightAttachedDoc[];
  workspaceFiles: Array<{ path: string; type: 'file' | 'directory' }>;
  totalCount: number;
}

export interface InsightHistoryEntry {
  id: string;
  kind: 'turn' | 'execution' | 'fallback';
  scope: 'workspace' | 'project';
  label: string;
  model?: string | null;
  mode?: string | null;
  status?: string | null;
  timestamp: number;
}

export function filterInsightHistory(
  entries: InsightHistoryEntry[],
  scope: HistoryFilterScope
): InsightHistoryEntry[] {
  if (scope === 'all') return entries;
  return entries.filter(entry => entry.scope === scope);
}

export interface InsightActivityInput {
  session?: ChatSession | null;
  modeHint?: WorkflowMode;
  phase?: string;
  summary?: string;
  error?: string | null;
  isStreaming?: boolean;
  streamingThinking?: string;
  execution?: SupervisorExecutionView | null;
  toolActivities?: ToolActivity[];
  activeToolCalls?: ChatToolCall[];
  workspaceSnapshot?: ChatWorkspaceSnapshot | null;
  catalog?: UnifiedCatalogSnapshot | null;
  roles?: ModelRoleView[];
  roleFallbacks?: RoleFallbackEventView[];
  attachedDocuments?: InsightAttachedDoc[];
  backendStatus?: string | null;
  ollamaStatus?: string | null;
  providerDiscoveryError?: string | null;
  readyReport?: PublicHealthReport | null;
  runtimeChecked?: boolean;
  runtimeAvailable?: boolean | null;
  terminalEnabled?: boolean | null;
  /** Optional wall-clock tick (ms) supplied while request is active. */
  nowMs?: number;
  /** Optional request start timestamp (ms) when no execution record exists yet. */
  startedAtMs?: number | null;
}

export interface InsightActivityModel {
  mode: WorkflowMode;
  isActive: boolean;
  isOrdinaryChat: boolean;
  hasWorkspaceActivity: boolean;
  hasToolActivity: boolean;
  activePhase: string;
  status: StepStatus;
  elapsedLabel: string | null;
  elapsedMs: number | null;
  requestId: string | null;
  selectedModel: string | null;
  actualModel: string | null;
  backupActivated: boolean;
  thinkingSummary: {
    active: boolean;
    hasContent: boolean;
    wordCount: number;
    durationMs: number | null;
  };
  steps: InsightWorkflowStep[];
  proposers: InsightWorkflowStep[];
  rejectedDeployments: Array<{
    deploymentKey: string;
    providerName: string;
    reason: string;
  }>;
  diagnostics: BackendDiagnosticItem[];
  resources: InsightResourcesSnapshot;
  history: InsightHistoryEntry[];
  previewUrl: string | null;
  recommendedSection: InsightSectionId;
  ttftMs: number | null;
  usageSummary: {
    promptTokens: number | null;
    completionTokens: number | null;
    totalTokens: number;
    thresholdLabel: string;
  } | null;
  consensusStatus: string | null;
  contradictionsDetected: boolean;
  synthesisStatus: string | null;
}

/**
 * Bucket real token counts at 1K/5K thresholds. Returns null when token usage
 * is unavailable so the UI never fabricates or estimates usage.
 */
export function formatTokenThreshold(
  tokens: number | null | undefined
): string | null {
  if (typeof tokens !== 'number' || !Number.isFinite(tokens) || tokens < 0) {
    return null;
  }
  if (tokens >= 5000) return '5K+ tok';
  if (tokens >= 1000) return '1K+ tok';
  return '<1K tok';
}

const ACTIVE_PHASES = new Set([
  'draft',
  'submitted',
  'queued',
  'inspecting_attachments',
  'planning',
  'selecting_model',
  'creating_files',
  'installing_dependencies',
  'executing',
  'streaming',
  'reviewing',
  'correction_requested',
  'retrying_failover',
  'integrating',
  'verifying',
]);

const WORKSPACE_PHASES = new Set([
  'creating_files',
  'installing_dependencies',
  'verifying',
]);

const ROUTING_PHASES = new Set(['selecting_model', 'retrying_failover']);

const SAFE_PREVIEW_REGEX = /^\/api\/work\/previews\/[a-zA-Z0-9_-]+(?:\/.*)?$/;

export function safePreviewUrl(value?: string | null): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return SAFE_PREVIEW_REGEX.test(trimmed) ? trimmed : null;
}

export function isActivePhase(phase?: string | null): boolean {
  if (!phase) return false;
  return ACTIVE_PHASES.has(phase);
}

function hostnameOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

function isSafeHttpUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function inferWorkflowMode(input: InsightActivityInput): WorkflowMode {
  if (input.execution?.mode === 'fusion') return 'fusion';
  if (input.execution?.mode === 'decision_supervisor') return 'decision';
  if (input.modeHint) return input.modeHint;
  const lastAssistant = input.session?.messages
    ? [...input.session.messages]
        .reverse()
        .find(message => message.role === 'assistant')
    : undefined;
  const metaMode = lastAssistant?.providerMetadata?.executionMode;
  if (metaMode === 'fusion') return 'fusion';
  if (metaMode === 'decision' || metaMode === 'decision_supervisor') {
    return 'decision';
  }
  if (metaMode === 'auto') return 'auto';
  return 'direct';
}

export function summarizeThinking(
  streamingThinking: string | undefined,
  session: ChatSession | null | undefined,
  isStreaming: boolean | undefined
): InsightActivityModel['thinkingSummary'] {
  if (streamingThinking && streamingThinking.trim().length > 0) {
    const words = streamingThinking.trim().split(/\s+/).filter(Boolean).length;
    return {
      active: Boolean(isStreaming),
      hasContent: true,
      wordCount: words,
      durationMs: null,
    };
  }
  const lastAssistant = session?.messages
    ? [...session.messages]
        .reverse()
        .find(message => message.role === 'assistant')
    : undefined;
  const persisted = lastAssistant?.thinking?.trim() ?? '';
  const words = persisted ? persisted.split(/\s+/).filter(Boolean).length : 0;
  const durationMs =
    typeof lastAssistant?.statistics?.thinking_duration_ms === 'number'
      ? Math.round(lastAssistant.statistics.thinking_duration_ms)
      : null;
  return {
    active: false,
    hasContent: words > 0,
    wordCount: words,
    durationMs,
  };
}

export function extractInsightResources(
  session: ChatSession | null | undefined,
  attachedDocuments: InsightAttachedDoc[] = [],
  workspaceSnapshot: ChatWorkspaceSnapshot | null | undefined = null
): InsightResourcesSnapshot {
  const webMap = new Map<string, InsightWebResource>();
  const ragMap = new Map<string, InsightRagResource>();

  for (const message of session?.messages ?? []) {
    const metadata = message.providerMetadata;
    if (!metadata) continue;
    if (Array.isArray(metadata.webSearchSources)) {
      for (const raw of metadata.webSearchSources as unknown[]) {
        if (!raw || typeof raw !== 'object') continue;
        const candidate = raw as { url?: unknown; title?: unknown };
        if (
          typeof candidate.url !== 'string' ||
          !isSafeHttpUrl(candidate.url)
        ) {
          continue;
        }
        const title =
          typeof candidate.title === 'string' && candidate.title.trim()
            ? candidate.title.trim()
            : candidate.url;
        webMap.set(candidate.url, {
          url: candidate.url,
          title,
          hostname: hostnameOf(candidate.url),
        });
      }
    }
    if (Array.isArray(metadata.ragSources)) {
      for (const raw of metadata.ragSources as unknown[]) {
        if (!raw || typeof raw !== 'object') continue;
        const candidate = raw as {
          id?: unknown;
          filename?: unknown;
          citations?: unknown;
          full?: unknown;
        };
        if (typeof candidate.id !== 'string' || !candidate.id.trim()) continue;
        const citationsCount = Array.isArray(candidate.citations)
          ? candidate.citations.length
          : 0;
        ragMap.set(candidate.id, {
          id: candidate.id,
          filename:
            typeof candidate.filename === 'string' && candidate.filename.trim()
              ? candidate.filename.trim()
              : candidate.id,
          citationsCount,
          full: candidate.full === true,
        });
      }
    }
  }

  const workspaceFiles = (workspaceSnapshot?.files ?? [])
    .slice(0, 20)
    .map(entry => ({
      path: entry.path,
      type: entry.type,
    }));

  const web = Array.from(webMap.values());
  const rag = Array.from(ragMap.values());
  const attached = attachedDocuments.filter(
    doc => doc && typeof doc.id === 'string' && doc.id.trim().length > 0
  );

  return {
    web,
    rag,
    attached,
    workspaceFiles,
    totalCount:
      web.length + rag.length + attached.length + workspaceFiles.length,
  };
}

function buildDiagnostics(
  input: InsightActivityInput,
  hasToolCalls: boolean
): BackendDiagnosticItem[] {
  const readyChecks = input.readyReport?.checks ?? [];
  const apiStatus: DiagnosticState = input.readyReport
    ? input.readyReport.status === 'ready'
      ? 'ok'
      : 'degraded'
    : input.backendStatus === 'connected' || input.backendStatus === 'online'
      ? 'ok'
      : input.backendStatus === 'unreachable' ||
          input.backendStatus === 'offline'
        ? 'offline'
        : 'unverified';

  const gatewayCheck = readyChecks.find(
    check =>
      check.id.includes('gateway') ||
      check.id.includes('database') ||
      check.id.includes('persistence') ||
      check.id.includes('sqlite') ||
      check.id.includes('postgres')
  );
  const gatewayStatus: DiagnosticState = gatewayCheck
    ? gatewayCheck.status === 'pass'
      ? 'ok'
      : gatewayCheck.status === 'warn'
        ? 'degraded'
        : 'offline'
    : input.readyReport
      ? input.readyReport.status === 'ready'
        ? 'ok'
        : 'degraded'
      : 'unverified';

  const deployments = input.catalog?.deployments ?? [];
  const availableCount = deployments.filter(
    item => item.availability === 'available'
  ).length;
  const providerStatus: DiagnosticState = input.catalog
    ? availableCount > 0
      ? input.providerDiscoveryError
        ? 'degraded'
        : 'ok'
      : deployments.length > 0
        ? 'degraded'
        : 'offline'
    : input.ollamaStatus === 'connected' || input.ollamaStatus === 'online'
      ? 'ok'
      : input.ollamaStatus === 'offline' ||
          input.ollamaStatus === 'error' ||
          input.ollamaStatus === 'disabled'
        ? 'degraded'
        : 'unverified';

  const runtimeStatus: DiagnosticState =
    input.workspaceSnapshot?.runtimeAvailable === true ||
    input.runtimeAvailable === true
      ? 'ok'
      : input.workspaceSnapshot?.runtimeAvailable === false ||
          input.runtimeAvailable === false
        ? 'offline'
        : input.runtimeChecked
          ? 'degraded'
          : 'unverified';

  const workspaceStatus: DiagnosticState = input.workspaceSnapshot?.enabled
    ? input.workspaceSnapshot.workTaskId
      ? 'ok'
      : 'degraded'
    : input.workspaceSnapshot
      ? 'unverified'
      : 'unverified';

  const toolsObj = input.workspaceSnapshot?.toolchains?.tools;
  const toolCount = toolsObj
    ? Object.values(toolsObj).filter(tool => tool?.installed).length
    : 0;
  const toolsStatus: DiagnosticState = toolsObj
    ? toolCount > 0
      ? 'ok'
      : 'degraded'
    : hasToolCalls || input.terminalEnabled === true
      ? 'ok'
      : input.terminalEnabled === false
        ? 'offline'
        : 'unverified';

  return [
    {
      id: 'api',
      status: apiStatus,
      detail: input.readyReport
        ? `${input.readyReport.status} (v${input.readyReport.version})`
        : (input.backendStatus ?? 'unverified'),
      latencyMs:
        readyChecks.length > 0
          ? Math.round(
              readyChecks.reduce((sum, item) => sum + item.latencyMs, 0)
            )
          : null,
    },
    {
      id: 'gateway',
      status: gatewayStatus,
      detail: gatewayCheck
        ? `${gatewayCheck.id}: ${gatewayCheck.status}`
        : input.readyReport
          ? `${readyChecks.length} checks`
          : 'unverified',
      latencyMs: gatewayCheck ? Math.round(gatewayCheck.latencyMs) : null,
    },
    {
      id: 'provider',
      status: providerStatus,
      detail: input.catalog
        ? `${availableCount}/${input.catalog.totalDeployments} eligible`
        : input.providerDiscoveryError
          ? input.providerDiscoveryError
          : (input.ollamaStatus ?? 'unverified'),
    },
    {
      id: 'runtime',
      status: runtimeStatus,
      detail:
        runtimeStatus === 'ok'
          ? 'available'
          : runtimeStatus === 'offline'
            ? 'unavailable'
            : 'unverified',
    },
    {
      id: 'workspace',
      status: workspaceStatus,
      detail: input.workspaceSnapshot?.enabled
        ? input.workspaceSnapshot.workTaskId
          ? `task:${input.workspaceSnapshot.workTaskId.slice(0, 8)}`
          : 'enabled'
        : 'inactive',
    },
    {
      id: 'tools',
      status: toolsStatus,
      detail: toolsObj
        ? `${toolCount} toolchains`
        : input.terminalEnabled === false
          ? 'terminal disabled'
          : hasToolCalls
            ? 'active'
            : 'unverified',
    },
  ];
}

function buildHistory(input: InsightActivityInput): InsightHistoryEntry[] {
  const entries: InsightHistoryEntry[] = [];
  const hasProjectTask = Boolean(
    input.workspaceSnapshot?.workTaskId ||
    input.execution?.workspace?.workTaskId
  );

  if (input.execution) {
    entries.push({
      id: `exec-${input.execution.executionId}`,
      kind: 'execution',
      scope: input.execution.workspace?.workTaskId ? 'project' : 'workspace',
      label: input.execution.planSummary || input.execution.mode,
      model:
        input.execution.supervisorActualKey ??
        input.execution.supervisorPrimaryKey,
      mode: input.execution.mode,
      status: input.execution.status,
      timestamp: Date.parse(input.execution.createdAt) || Date.now(),
    });
  }

  for (const fallback of input.roleFallbacks ?? []) {
    entries.push({
      id: `fb-${fallback.role}-${fallback.at}`,
      kind: 'fallback',
      scope: 'workspace',
      label: `${fallback.fromDeploymentKey} -> ${fallback.toDeploymentKey}`,
      model: fallback.toDeploymentKey,
      mode: fallback.role,
      status: fallback.reason,
      timestamp: Date.parse(fallback.at) || 0,
    });
  }

  const recentTurns = (input.session?.messages ?? [])
    .filter(message => message.role === 'assistant')
    .slice(-12)
    .reverse();

  for (const message of recentTurns) {
    const mode =
      typeof message.providerMetadata?.executionMode === 'string'
        ? message.providerMetadata.executionMode
        : null;
    const isProjectTurn =
      hasProjectTask ||
      typeof message.providerMetadata?.workTaskId === 'string' ||
      typeof message.providerMetadata?.previewUrl === 'string';
    entries.push({
      id: `turn-${message.id}`,
      kind: 'turn',
      scope: isProjectTurn ? 'project' : 'workspace',
      label: message.content.trim().slice(0, 72) || '(empty response)',
      model: message.model ?? null,
      mode,
      status: message.statistics?.eval_count
        ? `${message.statistics.eval_count} tok`
        : null,
      timestamp: message.timestamp,
    });
  }

  return entries.sort((a, b) => b.timestamp - a.timestamp).slice(0, 20);
}

function stepFromStatus(
  id: string,
  titleKey: string,
  status: StepStatus,
  kind: InsightWorkflowStep['kind'],
  summary?: string,
  details: string[] = []
): InsightWorkflowStep {
  return { id, titleKey, status, kind, summary, details };
}

function buildProposerSteps(
  execution: SupervisorExecutionView | null | undefined
): InsightWorkflowStep[] {
  if (!execution || execution.workers.length === 0) return [];
  return execution.workers.map(worker => {
    let status: StepStatus = 'pending';
    if (worker.status === 'completed' || worker.status === 'verified') {
      status = 'completed';
    } else if (worker.status === 'failed') {
      status = 'failed';
    } else if (
      worker.status === 'running' ||
      worker.status === 'executing' ||
      worker.status === 'retrying_failover'
    ) {
      status = 'active';
    } else if (worker.errors.length > 0) {
      status = 'warning';
    }
    const details: string[] = [];
    if (worker.selectedDeploymentKey) {
      details.push(`Selected: ${worker.selectedDeploymentKey}`);
    }
    if (
      worker.actualDeploymentKey &&
      worker.actualDeploymentKey !== worker.selectedDeploymentKey
    ) {
      details.push(`Actual: ${worker.actualDeploymentKey}`);
    }
    if (worker.backupActivated) {
      details.push('Backup activated');
    }
    if (worker.summary) {
      details.push(worker.summary);
    }
    if (worker.errors.length > 0) {
      details.push(...worker.errors);
    }
    return {
      id: `proposer-${worker.taskId}`,
      titleKey: worker.title,
      status,
      kind: 'model',
      summary: worker.summary ?? undefined,
      details,
      deploymentKey: worker.actualDeploymentKey ?? worker.selectedDeploymentKey,
      latencyMs: worker.latencyMs,
      errors: worker.errors,
      proposer: true,
      taskId: worker.taskId,
      backupActivated: worker.backupActivated,
    };
  });
}

function buildAutoSteps(
  input: InsightActivityInput,
  hasWorkspace: boolean,
  hasTools: boolean,
  isActive: boolean,
  activePhase: string
): InsightWorkflowStep[] {
  const done = !isActive && !input.error;
  const failed = Boolean(input.error);
  const selected = input.session?.model || null;
  return [
    stepFromStatus(
      'auto-intent',
      'chat.insight.steps.intentAnalysis',
      done || input.isStreaming || activePhase !== 'draft'
        ? 'completed'
        : isActive
          ? 'active'
          : 'pending',
      'planned',
      input.summary
    ),
    stepFromStatus(
      'auto-caps',
      'chat.insight.steps.capabilityDetection',
      done || activePhase === 'streaming' || activePhase === 'executing'
        ? 'completed'
        : activePhase === 'planning' || activePhase === 'inspecting_attachments'
          ? 'active'
          : 'pending',
      'planned'
    ),
    stepFromStatus(
      'auto-routing',
      'chat.insight.steps.modelRouting',
      selected
        ? 'completed'
        : ROUTING_PHASES.has(activePhase)
          ? 'active'
          : 'pending',
      'planned',
      selected ?? undefined
    ),
    stepFromStatus(
      'auto-setup',
      'chat.insight.steps.projectSetup',
      hasWorkspace
        ? activePhase === 'creating_files' ||
          activePhase === 'installing_dependencies'
          ? 'active'
          : 'completed'
        : 'skipped',
      'tool',
      hasWorkspace
        ? (input.workspaceSnapshot?.workTaskId ?? undefined)
        : undefined
    ),
    stepFromStatus(
      'auto-tools',
      'chat.insight.steps.toolSelection',
      hasTools
        ? (input.activeToolCalls ?? []).some(call => call.status === 'running')
          ? 'active'
          : 'completed'
        : 'skipped',
      'tool',
      hasTools
        ? `${(input.activeToolCalls?.length ?? 0) + (input.toolActivities?.length ?? 0)} tool actions`
        : undefined
    ),
    stepFromStatus(
      'auto-exec',
      'chat.insight.steps.execution',
      failed
        ? 'failed'
        : input.isStreaming || activePhase === 'executing'
          ? 'active'
          : done
            ? 'completed'
            : 'pending',
      hasTools || hasWorkspace ? 'tool' : 'model',
      input.error ?? undefined
    ),
    stepFromStatus(
      'auto-verify',
      'chat.insight.steps.resultVerification',
      hasWorkspace || hasTools
        ? activePhase === 'verifying'
          ? 'active'
          : done
            ? 'completed'
            : 'pending'
        : 'skipped',
      'verification'
    ),
    stepFromStatus(
      'auto-final',
      'chat.insight.steps.finalResponse',
      failed
        ? 'failed'
        : done
          ? 'completed'
          : input.isStreaming
            ? 'active'
            : 'pending',
      'model',
      selected ?? undefined
    ),
  ];
}

function buildDecisionSteps(
  input: InsightActivityInput,
  rejected: InsightActivityModel['rejectedDeployments'],
  isActive: boolean,
  activePhase: string
): InsightWorkflowStep[] {
  const exec = input.execution;
  const done =
    !isActive &&
    !input.error &&
    (!exec ||
      exec.status === 'completed' ||
      exec.status === 'partial_completed');
  const failed = Boolean(input.error) || exec?.status === 'failed';
  const eligibleCount = (input.catalog?.deployments ?? []).filter(
    d => d.availability === 'available'
  ).length;
  const primary = exec?.supervisorPrimaryKey ?? input.session?.model ?? null;
  const actual = exec?.supervisorActualKey ?? primary;
  const backupStatus = exec?.supervisorBackupStatus;
  const noEligible = backupStatus === 'none_eligible';

  return [
    stepFromStatus(
      'decision-classify',
      'chat.insight.steps.taskClassification',
      exec || input.isStreaming || done
        ? 'completed'
        : isActive
          ? 'active'
          : 'pending',
      'planned',
      exec?.planSummary || undefined
    ),
    stepFromStatus(
      'decision-caps',
      'chat.insight.steps.capabilityRequirements',
      exec || input.isStreaming || done ? 'completed' : 'pending',
      'planned'
    ),
    stepFromStatus(
      'decision-discovery',
      'chat.insight.steps.eligibleDiscovery',
      noEligible
        ? 'failed'
        : input.catalog
          ? 'completed'
          : exec
            ? 'completed'
            : 'pending',
      'planned',
      input.catalog
        ? `${eligibleCount}/${input.catalog.totalDeployments}`
        : undefined
    ),
    stepFromStatus(
      'decision-ranking',
      'chat.insight.steps.modelScoring',
      rejected.length > 0 || exec?.supervisorSelectionReasons?.length
        ? 'completed'
        : isActive && ROUTING_PHASES.has(activePhase)
          ? 'active'
          : done
            ? 'completed'
            : 'pending',
      'planned',
      rejected.length > 0 ? `${rejected.length} excluded` : undefined,
      [
        ...(exec?.supervisorSelectionReasons ?? []),
        ...rejected
          .slice(0, 5)
          .map(item => `${item.deploymentKey}: ${item.reason}`),
      ]
    ),
    stepFromStatus(
      'decision-primary',
      'chat.insight.steps.primarySelection',
      noEligible ? 'failed' : primary ? 'completed' : 'pending',
      'planned',
      primary ?? undefined
    ),
    stepFromStatus(
      'decision-fallback',
      'chat.insight.steps.fallbackSelection',
      exec?.supervisorBackupActivated
        ? 'warning'
        : backupStatus === 'single_model_no_backup'
          ? 'warning'
          : exec
            ? 'completed'
            : 'pending',
      'planned',
      exec?.supervisorBackupActivated
        ? `${primary ?? 'primary'} -> ${actual ?? 'backup'}`
        : backupStatus === 'single_model_no_backup'
          ? 'Single model, no backup'
          : undefined
    ),
    stepFromStatus(
      'decision-exec',
      'chat.insight.steps.execution',
      failed
        ? 'failed'
        : isActive && !ROUTING_PHASES.has(activePhase)
          ? 'active'
          : done
            ? 'completed'
            : 'pending',
      'model',
      actual ?? undefined,
      exec?.events.slice(-4).map(ev => `${ev.phase}: ${ev.message}`) ?? []
    ),
    stepFromStatus(
      'decision-validate',
      'chat.insight.steps.resultValidation',
      exec?.integration?.verificationOutcome === 'conflicts_detected'
        ? 'warning'
        : exec?.integration
          ? 'completed'
          : failed
            ? 'failed'
            : done
              ? 'completed'
              : 'pending',
      'verification',
      exec?.integration?.verificationOutcome ?? undefined,
      exec?.integration?.verificationNotes ?? []
    ),
  ];
}

function buildFusionSteps(
  input: InsightActivityInput,
  proposers: InsightWorkflowStep[],
  isActive: boolean,
  activePhase: string
): InsightWorkflowStep[] {
  const exec = input.execution;
  const failedProposers = proposers.filter(p => p.status === 'failed').length;
  const completedProposers = proposers.filter(
    p => p.status === 'completed'
  ).length;
  const anyProposerFailed = failedProposers > 0;
  const synthesisSkipped =
    Boolean(exec) &&
    !isActive &&
    !exec?.finalOutput &&
    !exec?.integration?.integratedResult;
  const fusionFailed =
    Boolean(input.error) ||
    exec?.status === 'failed' ||
    (anyProposerFailed && completedProposers === 0) ||
    synthesisSkipped;
  const contradictions = exec?.integration?.contradictions ?? [];
  const hasJudge = Boolean(
    exec?.events.some(event => event.phase.toLowerCase().includes('judge'))
  );

  return [
    stepFromStatus(
      'fusion-analysis',
      'chat.insight.steps.taskAnalysis',
      exec || input.isStreaming ? 'completed' : isActive ? 'active' : 'pending',
      'planned',
      exec?.planSummary || undefined
    ),
    stepFromStatus(
      'fusion-proposers',
      'chat.insight.steps.proposerSelection',
      proposers.length > 0 ? 'completed' : isActive ? 'active' : 'pending',
      'planned',
      proposers.length > 0 ? `${proposers.length} proposers` : undefined
    ),
    stepFromStatus(
      'fusion-run',
      'chat.insight.steps.proposerExecution',
      anyProposerFailed
        ? completedProposers > 0
          ? 'warning'
          : 'failed'
        : proposers.some(p => p.status === 'active')
          ? 'active'
          : proposers.length > 0 && completedProposers === proposers.length
            ? 'completed'
            : 'pending',
      'model',
      proposers.length > 0
        ? `${completedProposers}/${proposers.length} completed`
        : undefined
    ),
    stepFromStatus(
      'fusion-drafts',
      'chat.insight.steps.draftCollection',
      completedProposers > 0
        ? anyProposerFailed
          ? 'warning'
          : 'completed'
        : isActive && activePhase === 'integrating'
          ? 'active'
          : 'pending',
      'model',
      `${completedProposers} drafts`
    ),
    stepFromStatus(
      'fusion-compare',
      'chat.insight.steps.comparisonContradictions',
      contradictions.length > 0
        ? 'warning'
        : exec?.integration
          ? 'completed'
          : isActive && activePhase === 'reviewing'
            ? 'active'
            : 'pending',
      'verification',
      contradictions.length > 0
        ? `${contradictions.length} contradictions`
        : exec?.integration
          ? 'Checked'
          : undefined,
      contradictions
    ),
    stepFromStatus(
      'fusion-judge',
      'chat.insight.steps.judgeEvaluation',
      hasJudge ? 'completed' : exec ? 'skipped' : 'pending',
      'verification'
    ),
    stepFromStatus(
      'fusion-synthesis',
      'chat.insight.steps.synthesis',
      synthesisSkipped
        ? 'warning'
        : isActive && activePhase === 'integrating'
          ? 'active'
          : exec?.integration?.integratedResult || exec?.finalOutput
            ? 'completed'
            : fusionFailed
              ? 'failed'
              : 'pending',
      'model',
      synthesisSkipped ? 'Synthesis skipped' : undefined
    ),
    stepFromStatus(
      'fusion-output',
      'chat.insight.steps.finalOutput',
      fusionFailed
        ? 'failed'
        : exec?.status === 'partial_completed' || anyProposerFailed
          ? 'warning'
          : exec?.finalOutput && !isActive
            ? 'completed'
            : isActive
              ? 'active'
              : 'pending',
      'model',
      exec?.error ?? input.error ?? undefined
    ),
  ];
}

function pickRecommendedSection(
  mode: WorkflowMode,
  activePhase: string,
  hasWorkspace: boolean,
  hasTools: boolean,
  error: string | null | undefined,
  resources: InsightResourcesSnapshot
): InsightSectionId {
  if (error) return 'diagnostics';
  if (ROUTING_PHASES.has(activePhase) || mode === 'decision') return 'routing';
  if (WORKSPACE_PHASES.has(activePhase)) return 'workspace';
  if (hasTools && isActivePhase(activePhase)) return 'tools';
  if (mode === 'fusion') return 'overview';
  if (!isActivePhase(activePhase) && hasWorkspace) return 'workspace';
  if (!isActivePhase(activePhase) && resources.totalCount > 0)
    return 'resources';
  return 'overview';
}

export function buildInsightActivity(
  input: InsightActivityInput
): InsightActivityModel {
  const mode = inferWorkflowMode(input);
  const activePhase =
    input.execution?.status ??
    input.phase ??
    (input.isStreaming ? 'streaming' : 'idle');
  const isActive =
    Boolean(input.isStreaming) || (!input.error && isActivePhase(activePhase));

  const hasToolActivity =
    (input.toolActivities?.length ?? 0) > 0 ||
    (input.activeToolCalls?.length ?? 0) > 0;
  const hasWorkspaceActivity =
    Boolean(input.execution?.workspace?.workTaskId) ||
    Boolean(
      input.workspaceSnapshot?.enabled && input.workspaceSnapshot?.workTaskId
    ) ||
    (input.workspaceSnapshot?.files?.length ?? 0) > 0;

  const isOrdinaryChat =
    (mode === 'direct' || mode === 'auto') &&
    !hasToolActivity &&
    !hasWorkspaceActivity &&
    !input.execution &&
    !WORKSPACE_PHASES.has(activePhase);

  const rejectedDeployments: InsightActivityModel['rejectedDeployments'] = (
    input.catalog?.deployments ?? []
  )
    .filter(
      (dep: ModelDeploymentView) =>
        dep.availability !== 'available' && dep.availabilityReason
    )
    .slice(0, 12)
    .map(dep => ({
      deploymentKey: dep.deploymentKey,
      providerName: dep.providerName,
      reason: dep.availabilityReason || dep.availability,
    }));

  const proposers =
    mode === 'fusion' ? buildProposerSteps(input.execution) : [];

  const steps: InsightWorkflowStep[] =
    mode === 'fusion'
      ? buildFusionSteps(input, proposers, isActive, activePhase)
      : mode === 'decision'
        ? buildDecisionSteps(input, rejectedDeployments, isActive, activePhase)
        : buildAutoSteps(
            input,
            hasWorkspaceActivity,
            hasToolActivity,
            isActive,
            activePhase
          );

  const resources = extractInsightResources(
    input.session,
    input.attachedDocuments,
    input.workspaceSnapshot
  );

  const diagnostics = buildDiagnostics(input, hasToolActivity);
  const history = buildHistory(input);
  const thinkingSummary = summarizeThinking(
    input.streamingThinking,
    input.session,
    input.isStreaming
  );

  const selectedModel =
    input.execution?.supervisorPrimaryKey ?? input.session?.model ?? null;
  const actualModel =
    input.execution?.supervisorActualKey ?? selectedModel ?? null;

  const previewUrl =
    safePreviewUrl(input.execution?.workspace?.previewUrl) ??
    safePreviewUrl(input.workspaceSnapshot?.task?.previewUrl) ??
    null;

  let elapsedMs: number | null = null;
  let elapsedLabel: string | null = null;
  const parsedExecStart = input.execution?.createdAt
    ? Date.parse(input.execution.createdAt)
    : Number.NaN;
  const effectiveStart = Number.isFinite(parsedExecStart)
    ? parsedExecStart
    : typeof input.startedAtMs === 'number' &&
        Number.isFinite(input.startedAtMs)
      ? input.startedAtMs
      : Number.NaN;
  if (Number.isFinite(effectiveStart)) {
    const parsedExecEnd = input.execution?.finishedAt
      ? Date.parse(input.execution.finishedAt)
      : Number.NaN;
    const effectiveEnd = Number.isFinite(parsedExecEnd)
      ? parsedExecEnd
      : isActive &&
          typeof input.nowMs === 'number' &&
          Number.isFinite(input.nowMs)
        ? input.nowMs
        : Number.NaN;
    if (Number.isFinite(effectiveEnd) && effectiveEnd >= effectiveStart) {
      elapsedMs = Math.max(0, Math.round(effectiveEnd - effectiveStart));
      elapsedLabel =
        elapsedMs >= 1000
          ? `${(elapsedMs / 1000).toFixed(1)}s`
          : `${elapsedMs}ms`;
    }
  }

  let overallStatus: StepStatus = 'pending';
  if (input.error || input.execution?.status === 'failed') {
    overallStatus = 'failed';
  } else if (
    input.execution?.status === 'partial_completed' ||
    (mode === 'fusion' && proposers.some(p => p.status === 'failed'))
  ) {
    overallStatus = 'warning';
  } else if (isActive) {
    overallStatus = 'active';
  } else if (
    activePhase === 'completed' ||
    input.execution?.status === 'completed' ||
    (input.session?.messages?.some(m => m.role === 'assistant') ?? false)
  ) {
    overallStatus = 'completed';
  }

  const recommendedSection = pickRecommendedSection(
    mode,
    activePhase,
    hasWorkspaceActivity,
    hasToolActivity,
    input.error,
    resources
  );

  const lastAssistant = input.session?.messages
    ? [...input.session.messages]
        .reverse()
        .find(message => message.role === 'assistant')
    : undefined;
  const execUsage = input.execution?.usage;
  const rawMetaUsage = lastAssistant?.providerMetadata?.usage as
    | {
        promptTokens?: unknown;
        completionTokens?: unknown;
        totalTokens?: unknown;
      }
    | undefined;
  const promptTokens =
    typeof execUsage?.promptTokens === 'number'
      ? execUsage.promptTokens
      : typeof rawMetaUsage?.promptTokens === 'number'
        ? rawMetaUsage.promptTokens
        : typeof lastAssistant?.statistics?.prompt_eval_count === 'number'
          ? lastAssistant.statistics.prompt_eval_count
          : null;
  const completionTokens =
    typeof execUsage?.completionTokens === 'number'
      ? execUsage.completionTokens
      : typeof rawMetaUsage?.completionTokens === 'number'
        ? rawMetaUsage.completionTokens
        : typeof lastAssistant?.statistics?.eval_count === 'number'
          ? lastAssistant.statistics.eval_count
          : null;
  const rawTotal =
    typeof execUsage?.totalTokens === 'number'
      ? execUsage.totalTokens
      : typeof rawMetaUsage?.totalTokens === 'number'
        ? rawMetaUsage.totalTokens
        : promptTokens !== null || completionTokens !== null
          ? (promptTokens ?? 0) + (completionTokens ?? 0)
          : null;
  const thresholdLabel = formatTokenThreshold(rawTotal);
  const usageSummary =
    rawTotal !== null && thresholdLabel
      ? {
          promptTokens,
          completionTokens,
          totalTokens: rawTotal,
          thresholdLabel,
        }
      : null;

  const rawTtft = lastAssistant?.providerMetadata?.ttftMs;
  const ttftMs =
    typeof rawTtft === 'number' && Number.isFinite(rawTtft)
      ? Math.round(rawTtft)
      : null;

  const consensusStatus =
    input.execution?.integration?.consensusStatus ??
    (typeof lastAssistant?.providerMetadata?.consensusStatus === 'string'
      ? lastAssistant.providerMetadata.consensusStatus
      : null);
  const contradictionsDetected =
    input.execution?.integration?.contradictionsDetected === true ||
    lastAssistant?.providerMetadata?.contradictionsDetected === true;
  const synthesisStatus =
    input.execution?.integration?.synthesisStatus ??
    (typeof lastAssistant?.providerMetadata?.synthesisStatus === 'string'
      ? lastAssistant.providerMetadata.synthesisStatus
      : null);

  const requestId =
    input.execution?.executionId ??
    (typeof lastAssistant?.providerMetadata?.requestId === 'string' &&
    lastAssistant.providerMetadata.requestId.trim()
      ? lastAssistant.providerMetadata.requestId.trim()
      : typeof lastAssistant?.providerMetadata?.traceId === 'string' &&
          lastAssistant.providerMetadata.traceId.trim()
        ? lastAssistant.providerMetadata.traceId.trim()
        : null);

  return {
    mode,
    isActive,
    isOrdinaryChat,
    hasWorkspaceActivity,
    hasToolActivity,
    activePhase,
    status: overallStatus,
    elapsedLabel,
    elapsedMs,
    requestId,
    selectedModel,
    actualModel,
    backupActivated: Boolean(input.execution?.supervisorBackupActivated),
    thinkingSummary,
    steps,
    proposers,
    rejectedDeployments,
    diagnostics,
    resources,
    history,
    previewUrl,
    recommendedSection,
    ttftMs,
    usageSummary,
    consensusStatus,
    contradictionsDetected,
    synthesisStatus,
  };
}
