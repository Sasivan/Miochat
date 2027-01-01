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

import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useTranslation } from 'react-i18next';
import {
  Activity,
  AlertTriangle,
  BookOpen,
  Brain,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Circle,
  ExternalLink,
  FilePlus2,
  FileText,
  FolderCode,
  FolderInput,
  Globe,
  History,
  Layers,
  Loader2,
  Play,
  Plus,
  RefreshCw,
  Route,
  Server,
  SkipForward,
  Smartphone,
  Sparkles,
  Square,
  Terminal,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { Button } from '@/components/ui';
import { WorkspacePane } from '@/components/work/WorkspacePane';
import type { ChatSession, ChatToolCall, ToolActivity } from '@/types';
import type {
  WorkCapabilities,
  WorkFile,
  WorkFileEntry,
  WorkTask,
} from '@/types/work';
import {
  chatApi,
  documentsApi,
  fusionApi,
  ollamaApi,
  workApi,
  type ChatWorkspaceSnapshot,
} from '@/utils/api';
import type {
  ModelRoleView,
  RoleFallbackEventView,
  SupervisorExecutionView,
  UnifiedCatalogSnapshot,
} from '@/utils/api/fusionApi';
import type { PublicHealthReport } from '@/utils/api/modelApi';
import { useChatStore } from '@/store/chatStore';
import { cn } from '@/utils';
import {
  ARCHITECTURE_MAPPING,
  OPEN_SOURCE_REFERENCES,
  buildInsightActivity,
  filterInsightHistory,
  isActivePhase,
  safePreviewUrl,
  type ArchitectureStatus,
  type DiagnosticState,
  type HistoryFilterScope,
  type InsightAttachedDoc,
  type InsightSectionId,
  type InsightTab,
  type InsightWorkflowStep,
  type StepStatus,
  type WorkflowMode,
} from './insightActivity';

interface TerminalLogEntry {
  id: string;
  command: string;
  cwd: string;
  startedAt: string;
  status: 'running' | 'completed' | 'failed';
  exitCode: number | null;
  stdout: string;
  stderr: string;
}

export interface InsightWorkspacePanelProps {
  session: ChatSession;
  open: boolean;
  activeTab: InsightTab;
  onTabChange: (tab: InsightTab) => void;
  onClose: () => void;
  modeHint?: WorkflowMode;
  phase?: string;
  summary?: string;
  error?: string | null;
  isStreaming?: boolean;
  streamingThinking?: string;
  execution?: SupervisorExecutionView | null;
  toolActivities?: ToolActivity[];
  activeToolCalls?: ChatToolCall[];
  workspaceSnapshot: ChatWorkspaceSnapshot | null;
  workspaceLoading?: boolean;
  workspaceToggling?: boolean;
  refreshNonce?: number;
  requestedFilePath?: { path: string; nonce: number } | null;
  startedAtMs?: number | null;
  onToggleWorkspaceEnabled: (enabled: boolean) => Promise<void> | void;
  onSnapshotChange: (snapshot: ChatWorkspaceSnapshot) => void;
}

const SECTION_ICONS: Record<
  InsightSectionId,
  React.ComponentType<{ className?: string }>
> = {
  overview: Activity,
  thinking: Brain,
  routing: Route,
  health: Sparkles,
  workspace: FolderCode,
  tools: Wrench,
  history: History,
  diagnostics: Server,
  architecture: Layers,
  resources: BookOpen,
};

function architectureBadgeClass(status: ArchitectureStatus): string {
  switch (status) {
    case 'integrated':
      return 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300';
    case 'native':
      return 'border-primary-500/30 bg-primary-500/10 text-primary-700 dark:text-primary-300';
    case 'reference_only':
      return 'border-line bg-surface-subtle text-ink-muted';
    case 'unavailable':
      return 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300';
  }
}

function StatusGlyph({ status }: { status: StepStatus | DiagnosticState }) {
  switch (status) {
    case 'completed':
    case 'ok':
      return (
        <CheckCircle2 className='h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400' />
      );
    case 'active':
      return (
        <Loader2 className='h-3.5 w-3.5 shrink-0 animate-spin text-primary-600 dark:text-primary-400' />
      );
    case 'failed':
    case 'offline':
      return (
        <AlertTriangle className='h-3.5 w-3.5 shrink-0 text-red-600 dark:text-red-400' />
      );
    case 'warning':
    case 'degraded':
      return (
        <AlertTriangle className='h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400' />
      );
    case 'skipped':
      return <SkipForward className='h-3.5 w-3.5 shrink-0 text-ink-subtle' />;
    default:
      return <Circle className='h-3 w-3 shrink-0 text-ink-subtle/70' />;
  }
}

function diagnosticDotClass(status: DiagnosticState): string {
  switch (status) {
    case 'ok':
      return 'bg-emerald-500';
    case 'degraded':
      return 'bg-amber-500';
    case 'offline':
      return 'bg-red-500';
    default:
      return 'bg-ink-subtle/60';
  }
}

function isSafeHttpLink(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export const InsightWorkspacePanel: React.FC<InsightWorkspacePanelProps> = ({
  session,
  open,
  activeTab,
  onTabChange,
  onClose,
  modeHint,
  phase,
  summary,
  error,
  isStreaming,
  streamingThinking,
  execution,
  toolActivities,
  activeToolCalls,
  workspaceSnapshot,
  workspaceLoading = false,
  workspaceToggling = false,
  refreshNonce = 0,
  requestedFilePath = null,
  startedAtMs = null,
  onToggleWorkspaceEnabled,
  onSnapshotChange,
}) => {
  const { t } = useTranslation();
  const ollamaStatus = useChatStore(state => state.ollamaStatus);
  const backendStatus = useChatStore(state => state.backendStatus);
  const providerDiscoveryError = useChatStore(
    state => state.providerDiscoveryError
  );

  // User-toggled Insight section states (preserved across active requests)
  const [userSectionOverrides, setUserSectionOverrides] = useState<
    Partial<Record<InsightSectionId, boolean>>
  >({});
  const [expandedProposers, setExpandedProposers] = useState<
    Record<string, boolean>
  >({});
  const [toolMenuOpen, setToolMenuOpen] = useState(false);
  const [historyFilter, setHistoryFilter] = useState<HistoryFilterScope>('all');
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [backendToolchainPlatform, setBackendToolchainPlatform] = useState<
    string | null
  >(null);
  const [backendBashInstalled, setBackendBashInstalled] = useState<
    boolean | null
  >(null);

  // Live backend diagnostic snapshots (never mocked)
  const [readyReport, setReadyReport] = useState<PublicHealthReport | null>(
    null
  );
  const [catalog, setCatalog] = useState<UnifiedCatalogSnapshot | null>(null);
  const [roles, setRoles] = useState<ModelRoleView[]>([]);
  const [roleFallbacks, setRoleFallbacks] = useState<RoleFallbackEventView[]>(
    []
  );
  const [attachedDocs, setAttachedDocs] = useState<{
    sessionId: string;
    docs: InsightAttachedDoc[];
  }>({ sessionId: '', docs: [] });
  const [diagnosticsRefreshing, setDiagnosticsRefreshing] = useState(false);

  // Workspace Files / Terminal / Browser state
  const [files, setFiles] = useState<WorkFileEntry[]>([]);
  const [currentSubdir, setCurrentSubdir] = useState('');
  const [selectedFile, setSelectedFile] = useState<WorkFile | null>(null);
  const [openFileRequest, setOpenFileRequest] = useState<{
    path: string;
    nonce: number;
  } | null>(null);
  const [loadingFiles, setLoadingFiles] = useState(false);
  const [actionLoading, setActionLoading] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [capabilities, setCapabilities] = useState<WorkCapabilities | null>(
    null
  );

  // File CRUD helpers
  const [newFilePath, setNewFilePath] = useState('');
  const [renameTargetPath, setRenameTargetPath] = useState('');
  const [renamingOpen, setRenamingOpen] = useState(false);
  const [confirmingDeletePath, setConfirmingDeletePath] = useState<
    string | null
  >(null);

  // Terminal command log
  const [commandInput, setCommandInput] = useState('');
  const [runningCommand, setRunningCommand] = useState(false);
  const [terminalLogs, setTerminalLogs] = useState<TerminalLogEntry[]>([]);
  const [followTerminal, setFollowTerminal] = useState(true);
  const terminalEndRef = useRef<HTMLDivElement>(null);

  // Browser preview state
  const [previewIframeKey, setPreviewIframeKey] = useState(0);
  const [previewBusy, setPreviewBusy] = useState(false);

  const workTaskId =
    workspaceSnapshot?.workTaskId || workspaceSnapshot?.task?.id || null;
  const runtimeAvailable = workspaceSnapshot?.runtimeAvailable === true;

  const normalizedTask: WorkTask | null = useMemo(() => {
    if (!workspaceSnapshot?.task) return null;
    const raw = workspaceSnapshot.task;
    return {
      ...raw,
      messages: Array.isArray(raw.messages) ? raw.messages : [],
      hasMoreMessages: Boolean(raw.hasMoreMessages),
    };
  }, [workspaceSnapshot?.task]);

  const activeSessionDocs = useMemo(
    () =>
      !session.isPrivate && attachedDocs.sessionId === session.id
        ? attachedDocs.docs
        : [],
    [attachedDocs.docs, attachedDocs.sessionId, session.id, session.isPrivate]
  );

  const previewUrl =
    safePreviewUrl(execution?.workspace?.previewUrl) ??
    safePreviewUrl(workspaceSnapshot?.task?.previewUrl) ??
    null;

  const loadDiagnostics = useCallback(async () => {
    setDiagnosticsRefreshing(true);
    try {
      const [readyRes, catalogRes, rolesRes, fallbacksRes] =
        await Promise.allSettled([
          ollamaApi.checkBackendReady(),
          fusionApi.getCatalog({ includeUnavailable: true }),
          fusionApi.getRoles(),
          fusionApi.getRoleFallbacks(),
        ]);

      if (readyRes.status === 'fulfilled' && readyRes.value) {
        const data = readyRes.value as unknown as PublicHealthReport & {
          data?: PublicHealthReport;
        };
        const normalized = data.checks ? data : data.data;
        if (normalized && Array.isArray(normalized.checks)) {
          setReadyReport(normalized);
        }
      }
      if (
        catalogRes.status === 'fulfilled' &&
        catalogRes.value.success &&
        catalogRes.value.data
      ) {
        setCatalog(catalogRes.value.data);
      }
      if (
        rolesRes.status === 'fulfilled' &&
        rolesRes.value.success &&
        Array.isArray(rolesRes.value.data)
      ) {
        setRoles(rolesRes.value.data);
      }
      if (
        fallbacksRes.status === 'fulfilled' &&
        fallbacksRes.value.success &&
        Array.isArray(fallbacksRes.value.data)
      ) {
        setRoleFallbacks(fallbacksRes.value.data);
      }
    } finally {
      setDiagnosticsRefreshing(false);
    }
  }, []);

  // Load real backend health/catalog/roles when panel opens
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void (async () => {
      if (cancelled) return;
      await loadDiagnostics();
    })();
    return () => {
      cancelled = true;
    };
  }, [open, loadDiagnostics, refreshNonce]);

  // Load real attached documents for the active session
  useEffect(() => {
    if (!open || session.isPrivate || !session.id) return;
    let cancelled = false;
    documentsApi
      .getDocuments(session.id)
      .then(res => {
        if (!cancelled && res.success && Array.isArray(res.data)) {
          setAttachedDocs({
            sessionId: session.id,
            docs: res.data.map(doc => ({
              id: doc.id,
              filename: doc.filename,
              contentChars: doc.contentChars,
            })),
          });
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [open, session.id, session.isPrivate]);

  // Load Work capabilities once when panel opens
  useEffect(() => {
    if (!open || capabilities) return;
    let cancelled = false;
    workApi
      .capabilities()
      .then(res => {
        if (!cancelled && res.success && res.data) {
          setCapabilities(res.data);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [open, capabilities]);

  // Fetch backend host platform/shell probe once when panel opens (never rely on browser UA sniffing).
  useEffect(() => {
    if (!open || workspaceSnapshot?.toolchains?.platform) return;
    if (backendToolchainPlatform !== null) return;
    let cancelled = false;
    fusionApi
      .getWorkspaceToolchains()
      .then(res => {
        if (!cancelled && res.success && res.data) {
          const tc = res.data;
          setBackendToolchainPlatform(
            typeof tc.platform === 'string' ? tc.platform : null
          );
          setBackendBashInstalled(
            typeof tc.tools?.bash?.installed === 'boolean'
              ? tc.tools.bash.installed
              : null
          );
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [open, workspaceSnapshot?.toolchains?.platform, backendToolchainPlatform]);

  const panelActiveNow =
    Boolean(isStreaming) ||
    (!error && isActivePhase(execution?.status ?? phase));

  useEffect(() => {
    if (!open || !panelActiveNow) return;
    const id = window.setInterval(() => {
      setNowMs(Date.now());
    }, 500);
    return () => {
      window.clearInterval(id);
    };
  }, [open, panelActiveNow]);

  // Sync displayed files with latest snapshot
  const displayedFiles = useMemo(() => {
    if (!currentSubdir || currentSubdir === '.') {
      return workspaceSnapshot?.files ?? files;
    }
    return files;
  }, [currentSubdir, files, workspaceSnapshot?.files]);

  // Scroll terminal to bottom when following
  useEffect(() => {
    if (followTerminal && activeTab === 'terminal') {
      terminalEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [terminalLogs, followTerminal, activeTab]);

  // Handle requested file open from chat code block
  const lastHandledFileNonceRef = useRef<number>(0);
  useEffect(() => {
    if (
      !requestedFilePath ||
      requestedFilePath.nonce === lastHandledFileNonceRef.current ||
      !workTaskId
    ) {
      return;
    }
    lastHandledFileNonceRef.current = requestedFilePath.nonce;
    let cancelled = false;
    workApi
      .getFile(workTaskId, requestedFilePath.path)
      .then(res => {
        if (!cancelled && res.success && res.data) {
          setSelectedFile(res.data);
          setOpenFileRequest({
            path: requestedFilePath.path,
            nonce: requestedFilePath.nonce,
          });
        }
      })
      .catch(() => {
        if (!cancelled) {
          toast.error(t('chat.insight.fileNotFound'));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [requestedFilePath, workTaskId, t]);

  const activity = useMemo(
    () =>
      buildInsightActivity({
        session,
        modeHint,
        phase,
        summary,
        error,
        isStreaming,
        streamingThinking,
        execution,
        toolActivities,
        activeToolCalls,
        workspaceSnapshot,
        catalog,
        roles,
        roleFallbacks,
        attachedDocuments: activeSessionDocs,
        backendStatus,
        ollamaStatus,
        providerDiscoveryError,
        readyReport,
        runtimeChecked: workspaceSnapshot !== null,
        runtimeAvailable: workspaceSnapshot?.runtimeAvailable ?? null,
        terminalEnabled: capabilities?.terminal?.available ?? null,
        startedAtMs,
        nowMs,
      }),
    [
      session,
      modeHint,
      phase,
      summary,
      error,
      isStreaming,
      streamingThinking,
      execution,
      toolActivities,
      activeToolCalls,
      workspaceSnapshot,
      catalog,
      roles,
      roleFallbacks,
      activeSessionDocs,
      backendStatus,
      ollamaStatus,
      providerDiscoveryError,
      readyReport,
      capabilities,
      startedAtMs,
      nowMs,
    ]
  );

  const isSectionOpen = (id: InsightSectionId): boolean => {
    const override = userSectionOverrides[id];
    if (typeof override === 'boolean') return override;
    return id === activity.recommendedSection;
  };

  const toggleSection = (id: InsightSectionId) => {
    const currentlyOpen = isSectionOpen(id);
    setUserSectionOverrides(prev => ({ ...prev, [id]: !currentlyOpen }));
  };

  const refreshSnapshotAndFiles = useCallback(
    async (subdir = currentSubdir) => {
      if (session.isPrivate) return;
      setLoadingFiles(true);
      try {
        const snapRes = await chatApi.getSessionWorkspace(
          session.id,
          subdir || '.'
        );
        if (snapRes.success && snapRes.data) {
          onSnapshotChange(snapRes.data);
          if (!subdir || subdir === '.') {
            setFiles(snapRes.data.files);
          } else if (snapRes.data.workTaskId) {
            const listRes = await workApi.listFiles(
              snapRes.data.workTaskId,
              subdir
            );
            if (listRes.success && Array.isArray(listRes.data)) {
              setFiles(listRes.data);
            }
          }
        }
      } catch {
        // Silent background refresh
      } finally {
        setLoadingFiles(false);
      }
    },
    [currentSubdir, onSnapshotChange, session.id, session.isPrivate]
  );

  const handleLoadFiles = useCallback(
    async (path = '') => {
      if (!workTaskId) return [];
      const normalized = path.trim();
      setCurrentSubdir(normalized);
      setLoadingFiles(true);
      try {
        const res = await workApi.listFiles(workTaskId, normalized);
        if (res.success && Array.isArray(res.data)) {
          setFiles(res.data);
          return res.data;
        }
        return [];
      } catch {
        return [];
      } finally {
        setLoadingFiles(false);
      }
    },
    [workTaskId]
  );

  const handleLoadFile = useCallback(
    async (path: string): Promise<WorkFile> => {
      if (!workTaskId) {
        throw new Error('Workspace is not active.');
      }
      setActionLoading(true);
      try {
        const res = await workApi.getFile(workTaskId, path);
        if (res.success && res.data) {
          setSelectedFile(res.data);
          return res.data;
        }
        throw new Error(t('chat.insight.fileNotFound'));
      } finally {
        setActionLoading(false);
      }
    },
    [workTaskId, t]
  );

  const handleSaveFile = useCallback(
    async (path: string, content: string): Promise<WorkFile | false> => {
      if (!workTaskId) return false;
      setActionLoading(true);
      try {
        const res = await workApi.saveFile(workTaskId, path, content);
        if (res.success && res.data) {
          setSelectedFile(res.data);
          setDirty(false);
          await refreshSnapshotAndFiles(currentSubdir);
          toast.success(t('chat.workspace.fileSaved'));
          return res.data;
        }
        return false;
      } catch {
        toast.error(t('chat.workspace.fileSaveFailed'));
        return false;
      } finally {
        setActionLoading(false);
      }
    },
    [workTaskId, currentSubdir, refreshSnapshotAndFiles, t]
  );

  const handleCreateFile = async (event: React.FormEvent) => {
    event.preventDefault();
    const target = newFilePath.trim();
    if (!workTaskId || !target) return;
    setActionLoading(true);
    try {
      const res = await workApi.saveFile(workTaskId, target, '');
      if (res.success && res.data) {
        setNewFilePath('');
        setSelectedFile(res.data);
        setOpenFileRequest({ path: res.data.path, nonce: Date.now() });
        await refreshSnapshotAndFiles(currentSubdir);
      }
    } catch {
      toast.error(t('chat.workspace.fileSaveFailed'));
    } finally {
      setActionLoading(false);
    }
  };

  const handleRenameSelected = async (event: React.FormEvent) => {
    event.preventDefault();
    const target = renameTargetPath.trim();
    if (!workTaskId || !selectedFile || !target) return;
    setActionLoading(true);
    try {
      const res = await workApi.moveFile(workTaskId, selectedFile.path, target);
      if (res.success) {
        setRenamingOpen(false);
        await refreshSnapshotAndFiles(currentSubdir);
        const reloaded = await workApi.getFile(workTaskId, target);
        if (reloaded.success && reloaded.data) {
          setSelectedFile(reloaded.data);
        }
      }
    } catch {
      toast.error(t('chat.workspace.fileSaveFailed'));
    } finally {
      setActionLoading(false);
    }
  };

  const handleDeleteSelected = async () => {
    if (!workTaskId || !selectedFile) return;
    setActionLoading(true);
    try {
      const res = await workApi.deleteFile(workTaskId, selectedFile.path);
      if (res.success) {
        setConfirmingDeletePath(null);
        setSelectedFile(null);
        await refreshSnapshotAndFiles(currentSubdir);
      }
    } catch {
      toast.error(t('chat.workspace.fileDeleteFailed'));
    } finally {
      setActionLoading(false);
    }
  };

  const handleRunCommand = async (event: React.FormEvent) => {
    event.preventDefault();
    const command = commandInput.trim();
    if (!workTaskId || !command || runningCommand) return;
    const entryId = `cmd-${Date.now()}`;
    const cwd = currentSubdir || '.';
    const startedAt = new Date().toLocaleTimeString();

    setTerminalLogs(prev => [
      ...prev,
      {
        id: entryId,
        command,
        cwd,
        startedAt,
        status: 'running',
        exitCode: null,
        stdout: '',
        stderr: '',
      },
    ]);
    setCommandInput('');
    setRunningCommand(true);

    try {
      const res = await workApi.runCommand(workTaskId, command);
      if (res.success && res.data) {
        const result = res.data;
        const ok = result.exitCode === 0;
        setTerminalLogs(prev =>
          prev.map(item =>
            item.id === entryId
              ? {
                  ...item,
                  status: ok ? 'completed' : 'failed',
                  exitCode: result.exitCode,
                  stdout: result.output || '',
                  stderr: ok ? '' : result.output || '',
                }
              : item
          )
        );
        await refreshSnapshotAndFiles(currentSubdir);
      } else {
        setTerminalLogs(prev =>
          prev.map(item =>
            item.id === entryId
              ? {
                  ...item,
                  status: 'failed',
                  exitCode: 1,
                  stderr: t('chat.workspace.commandFailed'),
                }
              : item
          )
        );
      }
    } catch (err) {
      const message =
        err instanceof Error ? err.message : t('chat.workspace.commandFailed');
      setTerminalLogs(prev =>
        prev.map(item =>
          item.id === entryId
            ? {
                ...item,
                status: 'failed',
                exitCode: 1,
                stderr: message,
              }
            : item
        )
      );
    } finally {
      setRunningCommand(false);
    }
  };

  const handleStartPreview = useCallback(async () => {
    if (!workTaskId) return;
    setPreviewBusy(true);
    try {
      const res = await workApi.startPreview(workTaskId);
      if (res.success) {
        await refreshSnapshotAndFiles(currentSubdir);
        setPreviewIframeKey(k => k + 1);
      }
    } catch {
      toast.error(t('chat.insight.previewStartFailed'));
    } finally {
      setPreviewBusy(false);
    }
  }, [workTaskId, currentSubdir, refreshSnapshotAndFiles, t]);

  const handleStopPreview = useCallback(async () => {
    if (!workTaskId) return;
    setPreviewBusy(true);
    try {
      const res = await workApi.stopPreview(workTaskId);
      if (res.success) {
        await refreshSnapshotAndFiles(currentSubdir);
      }
    } catch {
      toast.error(t('chat.insight.previewStopFailed'));
    } finally {
      setPreviewBusy(false);
    }
  }, [workTaskId, currentSubdir, refreshSnapshotAndFiles, t]);

  const renderSectionHeader = (
    id: InsightSectionId,
    title: string,
    summaryText: string,
    status?: StepStatus | DiagnosticState
  ) => {
    const Icon = SECTION_ICONS[id];
    const expanded = isSectionOpen(id);
    return (
      <button
        type='button'
        data-testid={`insight-section-toggle-${id}`}
        onClick={() => toggleSection(id)}
        aria-expanded={expanded}
        className='flex w-full items-center gap-2 py-2.5 text-start transition-colors hover:bg-interactive-hover/60 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-primary-500 px-3'
      >
        <Icon className='h-3.5 w-3.5 shrink-0 text-primary-600/80 dark:text-primary-400/80' />
        <div className='min-w-0 flex-1'>
          <div className='flex items-center gap-1.5'>
            <span className='truncate text-[12px] font-medium text-ink'>
              {title}
            </span>
            {status && <StatusGlyph status={status} />}
          </div>
          {summaryText && (
            <p className='truncate text-[10.5px] text-ink-muted'>
              {summaryText}
            </p>
          )}
        </div>
        {expanded ? (
          <ChevronDown className='h-3.5 w-3.5 shrink-0 text-ink-subtle' />
        ) : (
          <ChevronRight className='h-3.5 w-3.5 shrink-0 text-ink-subtle' />
        )}
      </button>
    );
  };

  const renderStepItem = (step: InsightWorkflowStep) => {
    const label = step.titleKey.startsWith('chat.')
      ? t(step.titleKey)
      : step.titleKey;
    return (
      <div
        key={step.id}
        className='flex items-start gap-2 border-b border-line/50 py-1.5 last:border-b-0'
      >
        <div className='mt-0.5'>
          <StatusGlyph status={step.status} />
        </div>
        <div className='min-w-0 flex-1'>
          <div className='flex items-center justify-between gap-2'>
            <span
              className={cn(
                'truncate text-[11px] font-medium',
                step.status === 'skipped' ? 'text-ink-subtle' : 'text-ink'
              )}
            >
              {label}
            </span>
            {step.summary && (
              <span className='max-w-[50%] truncate text-[10px] text-ink-muted'>
                {step.summary}
              </span>
            )}
          </div>
          {step.details.length > 0 && (
            <ul className='mt-0.5 space-y-0.5 text-[10px] text-ink-muted'>
              {step.details.slice(0, 4).map((line, idx) => (
                <li key={idx} className='break-words'>
                  {line}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    );
  };

  const modeLabel =
    activity.mode === 'fusion'
      ? t('chat.insight.modes.fusion')
      : activity.mode === 'decision'
        ? t('chat.insight.modes.decision')
        : activity.mode === 'auto'
          ? t('chat.insight.modes.auto')
          : t('chat.insight.modes.direct');

  const catalogAvailable = catalog?.availableDeployments ?? 0;
  const catalogTotal = catalog?.totalDeployments ?? 0;
  const diagHealthyCount = activity.diagnostics.filter(
    item => item.status === 'ok'
  ).length;
  const diagSummary = `${diagHealthyCount}/${activity.diagnostics.length} ${t('chat.insight.verified')}`;

  const tabs: Array<{
    id: InsightTab;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    { id: 'insight', label: t('chat.insight.tabs.insight'), icon: Activity },
    { id: 'files', label: t('chat.insight.tabs.files'), icon: FolderCode },
    { id: 'terminal', label: t('chat.insight.tabs.terminal'), icon: Terminal },
    { id: 'browser', label: t('chat.insight.tabs.browser'), icon: Globe },
    { id: 'history', label: t('chat.insight.tabs.history'), icon: History },
  ];
  const hostToolchains = workspaceSnapshot?.toolchains as
    | { platform?: string; tools?: { bash?: { installed?: boolean } } }
    | undefined;
  const hostPlatform = hostToolchains?.platform ?? backendToolchainPlatform;
  const hostBashInstalled =
    typeof hostToolchains?.tools?.bash?.installed === 'boolean'
      ? hostToolchains.tools.bash.installed
      : backendBashInstalled;
  const filteredHistory = useMemo(
    () => filterInsightHistory(activity.history, historyFilter),
    [activity.history, historyFilter]
  );

  const panelBody = (
    <div className='flex h-full min-h-0 flex-col bg-surface text-ink dark:bg-dark-50'>
      {/* Compact top tab bar */}
      <div className='flex h-11 shrink-0 items-center justify-between border-b border-line px-2'>
        <div
          role='tablist'
          aria-label={t('chat.insight.title')}
          className='flex h-full items-center gap-0.5'
        >
          {tabs.map(tab => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type='button'
                role='tab'
                data-testid={`insight-tab-${tab.id}`}
                aria-selected={active}
                onClick={() => onTabChange(tab.id)}
                className={cn(
                  'relative flex h-full items-center gap-1.5 px-2.5 text-[11.5px] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-primary-500',
                  active
                    ? 'text-primary-600 dark:text-primary-400'
                    : 'text-ink-muted hover:text-ink'
                )}
              >
                <Icon className='h-3.5 w-3.5 shrink-0' />
                <span>{tab.label}</span>
                {active && (
                  <span className='absolute inset-x-1.5 bottom-0 h-[2px] rounded-full bg-primary-500' />
                )}
              </button>
            );
          })}
        </div>
        <div className='relative flex shrink-0 items-center gap-0.5'>
          <button
            type='button'
            onClick={() => setToolMenuOpen(openState => !openState)}
            data-testid='insight-plus-menu-trigger'
            aria-label={t('chat.insight.toolMenu.title')}
            title={t('chat.insight.toolMenu.title')}
            aria-expanded={toolMenuOpen}
            aria-haspopup='menu'
            className='flex h-7 w-7 items-center justify-center rounded-md text-ink-subtle transition-colors hover:bg-interactive-hover hover:text-ink'
          >
            <Plus className='h-4 w-4' />
          </button>
          {toolMenuOpen && (
            <div
              role='menu'
              data-testid='insight-plus-menu'
              className='absolute end-0 top-9 z-50 w-60 rounded-xl border border-line bg-surface p-1.5 shadow-xl dark:border-white/10 dark:bg-dark-100'
            >
              {hostPlatform === 'win32' ? (
                <>
                  <button
                    type='button'
                    role='menuitem'
                    onClick={() => {
                      setToolMenuOpen(false);
                      onTabChange('terminal');
                    }}
                    className='flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-start text-[11px] text-ink hover:bg-interactive-hover'
                  >
                    <Terminal className='h-3.5 w-3.5 shrink-0 text-ink-muted' />
                    <span>{t('chat.insight.toolMenu.terminalPowerShell')}</span>
                  </button>
                  <button
                    type='button'
                    role='menuitem'
                    onClick={() => {
                      setToolMenuOpen(false);
                      onTabChange('terminal');
                    }}
                    className='flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-start text-[11px] text-ink hover:bg-interactive-hover'
                  >
                    <Terminal className='h-3.5 w-3.5 shrink-0 text-ink-muted' />
                    <span>{t('chat.insight.toolMenu.terminalCmd')}</span>
                  </button>
                  <button
                    type='button'
                    role='menuitem'
                    disabled={hostBashInstalled === false}
                    onClick={() => {
                      setToolMenuOpen(false);
                      onTabChange('terminal');
                    }}
                    className='flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-start text-[11px] text-ink hover:bg-interactive-hover disabled:cursor-not-allowed disabled:opacity-45'
                  >
                    <span className='flex items-center gap-2'>
                      <Terminal className='h-3.5 w-3.5 shrink-0 text-ink-muted' />
                      <span>{t('chat.insight.toolMenu.terminalGitBash')}</span>
                    </span>
                    {hostBashInstalled === false && (
                      <span className='text-[9.5px] text-ink-subtle'>
                        {t('chat.insight.toolMenu.unavailableShort')}
                      </span>
                    )}
                  </button>
                </>
              ) : (
                <button
                  type='button'
                  role='menuitem'
                  disabled={hostBashInstalled === false}
                  onClick={() => {
                    setToolMenuOpen(false);
                    onTabChange('terminal');
                  }}
                  className='flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-start text-[11px] text-ink hover:bg-interactive-hover disabled:cursor-not-allowed disabled:opacity-45'
                >
                  <span className='flex items-center gap-2'>
                    <Terminal className='h-3.5 w-3.5 shrink-0 text-ink-muted' />
                    <span>
                      {hostPlatform === 'linux' || hostPlatform === 'darwin'
                        ? t('chat.insight.toolMenu.terminalBash')
                        : t('chat.insight.toolMenu.terminalDefault')}
                    </span>
                  </span>
                  {hostPlatform === null && (
                    <span className='text-[9.5px] text-ink-subtle'>
                      {t('chat.insight.unverified')}
                    </span>
                  )}
                </button>
              )}
              <button
                type='button'
                role='menuitem'
                onClick={() => {
                  setToolMenuOpen(false);
                  onTabChange('browser');
                }}
                className='flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-start text-[11px] text-ink hover:bg-interactive-hover'
              >
                <Globe className='h-3.5 w-3.5 shrink-0 text-ink-muted' />
                <span>{t('chat.insight.toolMenu.newBrowser')}</span>
              </button>
              <button
                type='button'
                role='menuitem'
                onClick={() => {
                  setToolMenuOpen(false);
                  setNewFilePath('notes.md');
                  onTabChange('files');
                }}
                className='flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-start text-[11px] text-ink hover:bg-interactive-hover'
              >
                <FilePlus2 className='h-3.5 w-3.5 shrink-0 text-ink-muted' />
                <span>{t('chat.insight.toolMenu.newMarkdown')}</span>
              </button>
              <button
                type='button'
                role='menuitem'
                onClick={() => {
                  setToolMenuOpen(false);
                  onTabChange('files');
                }}
                className='flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-start text-[11px] text-ink hover:bg-interactive-hover'
              >
                <FolderCode className='h-3.5 w-3.5 shrink-0 text-ink-muted' />
                <span>{t('chat.insight.tabs.files')}</span>
              </button>
              <button
                type='button'
                role='menuitem'
                onClick={() => {
                  setToolMenuOpen(false);
                  onTabChange('history');
                }}
                className='flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-start text-[11px] text-ink hover:bg-interactive-hover'
              >
                <History className='h-3.5 w-3.5 shrink-0 text-ink-muted' />
                <span>{t('chat.insight.toolMenu.agentHistory')}</span>
              </button>
              <div className='my-1 border-t border-line/70' />
              <div
                role='menuitem'
                aria-disabled='true'
                data-testid='insight-menu-mobile-emulator'
                className='flex w-full cursor-not-allowed items-center justify-between gap-2 rounded-md px-2 py-1.5 text-start text-[11px] text-ink-subtle opacity-65'
                title={t('chat.insight.toolMenu.emulatorUnavailableHint')}
              >
                <span className='flex items-center gap-2'>
                  <Smartphone className='h-3.5 w-3.5 shrink-0' />
                  <span>{t('chat.insight.toolMenu.newMobileEmulator')}</span>
                </span>
                <span className='text-[9.5px]'>
                  {t('chat.insight.toolMenu.unavailableShort')}
                </span>
              </div>
              <div
                role='menuitem'
                aria-disabled='true'
                className='flex w-full cursor-not-allowed items-center justify-between gap-2 rounded-md px-2 py-1.5 text-start text-[11px] text-ink-subtle opacity-65'
                title={t('chat.insight.toolMenu.emulatorUnavailableHint')}
              >
                <span className='flex items-center gap-2'>
                  <Smartphone className='h-3.5 w-3.5 shrink-0' />
                  <span>{t('chat.insight.toolMenu.chooseEmulatorDevice')}</span>
                </span>
                <span className='text-[9.5px]'>
                  {t('chat.insight.toolMenu.unavailableShort')}
                </span>
              </div>
            </div>
          )}
          <button
            type='button'
            onClick={onClose}
            data-testid='insight-panel-close'
            aria-label={t('chat.insight.close')}
            className='flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-ink-subtle transition-colors hover:bg-interactive-hover hover:text-ink'
          >
            <X className='h-3.5 w-3.5' />
          </button>
        </div>
      </div>

      {/* Tab content */}
      {activeTab === 'insight' && (
        <div
          data-testid='insight-tab-panel-insight'
          className='min-h-0 flex-1 overflow-y-auto'
        >
          {/* 1. Execution overview */}
          <section className='border-b border-line'>
            {renderSectionHeader(
              'overview',
              t('chat.insight.sections.overview'),
              `${modeLabel} · ${activity.actualModel ?? t('chat.insight.none')}${activity.elapsedLabel ? ` · ${activity.elapsedLabel}` : ''}`,
              activity.status
            )}
            {isSectionOpen('overview') && (
              <div className='space-y-2 px-3 pb-3 text-[11px]'>
                <div className='flex flex-wrap items-center gap-x-3 gap-y-1 text-[10.5px] text-ink-muted'>
                  <span>
                    {t('chat.insight.labels.mode')}:{' '}
                    <strong className='text-ink'>{modeLabel}</strong>
                  </span>
                  <span>
                    {t('chat.insight.labels.stage')}:{' '}
                    <strong className='text-ink'>{activity.activePhase}</strong>
                  </span>
                  {activity.requestId && (
                    <span className='font-mono text-[10px] text-ink-subtle'>
                      {t('chat.insight.labels.requestId')}:{' '}
                      <strong className='text-ink'>{activity.requestId}</strong>
                    </span>
                  )}
                  {activity.elapsedLabel && (
                    <span data-testid='insight-elapsed'>
                      {t('chat.insight.labels.elapsed')}:{' '}
                      <strong className='tabular-nums text-ink'>
                        {activity.elapsedLabel}
                      </strong>
                    </span>
                  )}
                  {activity.ttftMs !== null && (
                    <span>
                      {t('chat.insight.labels.ttft')}:{' '}
                      <strong className='tabular-nums text-ink'>
                        {activity.ttftMs}ms
                      </strong>
                    </span>
                  )}
                  {activity.usageSummary && (
                    <span data-testid='insight-token-threshold'>
                      {t('chat.insight.labels.usage')}:{' '}
                      <strong className='text-ink'>
                        {activity.usageSummary.thresholdLabel}
                      </strong>
                    </span>
                  )}
                  {activity.mode === 'fusion' && activity.consensusStatus && (
                    <span>
                      {t('chat.insight.labels.consensus')}:{' '}
                      <strong
                        className={cn(
                          activity.contradictionsDetected
                            ? 'text-amber-600 dark:text-amber-400'
                            : 'text-ink'
                        )}
                      >
                        {activity.consensusStatus}
                      </strong>
                    </span>
                  )}
                  {activity.mode === 'fusion' &&
                    activity.synthesisStatus === 'failed' && (
                      <span className='text-amber-600 dark:text-amber-400'>
                        {t('chat.insight.synthesisPartialDisclosure')}
                      </span>
                    )}
                </div>

                {activity.isOrdinaryChat ? (
                  <p className='text-[11px] text-ink-muted'>
                    {t('chat.insight.ordinaryChatHint')}
                  </p>
                ) : (
                  <div>{activity.steps.map(renderStepItem)}</div>
                )}

                {activity.mode === 'fusion' &&
                  activity.proposers.length > 0 && (
                    <div className='border-t border-line/60 pt-2'>
                      <div className='mb-1 text-[10.5px] font-medium text-ink-muted'>
                        {t('chat.insight.proposersTitle', {
                          count: activity.proposers.length,
                        })}
                      </div>
                      {activity.proposers.map(proposer => {
                        const isOpen = Boolean(expandedProposers[proposer.id]);
                        return (
                          <div
                            key={proposer.id}
                            className='border-b border-line/40 py-1 last:border-b-0'
                          >
                            <button
                              type='button'
                              onClick={() =>
                                setExpandedProposers(prev => ({
                                  ...prev,
                                  [proposer.id]: !prev[proposer.id],
                                }))
                              }
                              aria-expanded={isOpen}
                              className='flex w-full items-center gap-1.5 text-start text-[11px]'
                            >
                              <StatusGlyph status={proposer.status} />
                              <span className='min-w-0 flex-1 truncate font-medium text-ink'>
                                {proposer.titleKey}
                              </span>
                              {proposer.latencyMs !== null &&
                                proposer.latencyMs !== undefined && (
                                  <span className='text-[10px] text-ink-subtle'>
                                    {proposer.latencyMs}ms
                                  </span>
                                )}
                              {isOpen ? (
                                <ChevronDown className='h-3 w-3 text-ink-subtle' />
                              ) : (
                                <ChevronRight className='h-3 w-3 text-ink-subtle' />
                              )}
                            </button>
                            {isOpen && proposer.details.length > 0 && (
                              <ul className='mt-1 space-y-0.5 ps-5 text-[10px] text-ink-muted'>
                                {proposer.details.map((line, idx) => (
                                  <li key={idx} className='break-words'>
                                    {line}
                                  </li>
                                ))}
                              </ul>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
              </div>
            )}
          </section>

          {/* 2. Thinking and task understanding (NO private chain-of-thought) */}
          <section className='border-b border-line'>
            {renderSectionHeader(
              'thinking',
              t('chat.insight.sections.thinking'),
              activity.thinkingSummary.active
                ? t('chat.insight.thinkingActive')
                : activity.thinkingSummary.hasContent
                  ? t('chat.insight.thinkingRecorded', {
                      count: activity.thinkingSummary.wordCount,
                    })
                  : t('chat.insight.thinkingNone'),
              activity.thinkingSummary.active ? 'active' : undefined
            )}
            {isSectionOpen('thinking') && (
              <div className='space-y-1.5 px-3 pb-3 text-[11px] text-ink-muted'>
                <p>
                  {activity.thinkingSummary.active
                    ? t('chat.insight.thinkingActiveDetail')
                    : t('chat.insight.thinkingPrivacyNote')}
                </p>
                {summary && <p className='text-ink'>{summary}</p>}
                {execution?.planSummary && (
                  <p className='text-ink'>{execution.planSummary}</p>
                )}
                {activity.thinkingSummary.durationMs !== null && (
                  <p className='text-[10.5px]'>
                    {t('chat.insight.labels.elapsed')}:{' '}
                    {(activity.thinkingSummary.durationMs / 1000).toFixed(1)}s
                  </p>
                )}
              </div>
            )}
          </section>

          {/* 3. Model routing */}
          <section className='border-b border-line'>
            {renderSectionHeader(
              'routing',
              t('chat.insight.sections.routing'),
              activity.actualModel ?? t('chat.insight.none'),
              activity.backupActivated ? 'warning' : undefined
            )}
            {isSectionOpen('routing') && (
              <div className='space-y-2 px-3 pb-3 text-[11px]'>
                <div className='space-y-1 text-[10.5px] text-ink-muted'>
                  <div className='flex justify-between gap-2'>
                    <span>{t('chat.insight.labels.selectedModel')}</span>
                    <span className='truncate font-mono text-ink'>
                      {activity.selectedModel ?? t('chat.insight.none')}
                    </span>
                  </div>
                  <div className='flex justify-between gap-2'>
                    <span>{t('chat.insight.labels.actualModel')}</span>
                    <span className='truncate font-mono text-ink'>
                      {activity.actualModel ?? t('chat.insight.none')}
                    </span>
                  </div>
                  <div className='flex justify-between gap-2'>
                    <span>{t('chat.insight.labels.fallback')}</span>
                    <span className='text-ink'>
                      {activity.backupActivated
                        ? t('chat.insight.fallbackActive')
                        : execution?.supervisorBackupStatus ===
                            'single_model_no_backup'
                          ? t('chat.insight.noBackup')
                          : t('chat.insight.none')}
                    </span>
                  </div>
                </div>

                {execution?.supervisorSelectionReasons &&
                  execution.supervisorSelectionReasons.length > 0 && (
                    <div className='border-t border-line/50 pt-1.5'>
                      <div className='mb-1 text-[10px] font-medium text-ink-muted'>
                        {t('chat.insight.labels.reasons')}
                      </div>
                      <ul className='space-y-0.5 text-[10.5px] text-ink-muted'>
                        {execution.supervisorSelectionReasons.map(
                          (reason, idx) => (
                            <li key={idx}>· {reason}</li>
                          )
                        )}
                      </ul>
                    </div>
                  )}

                {activity.rejectedDeployments.length > 0 && (
                  <div className='border-t border-line/50 pt-1.5'>
                    <div className='mb-1 text-[10px] font-medium text-ink-muted'>
                      {t('chat.insight.labels.excludedModels')}
                    </div>
                    <ul className='space-y-1 text-[10px] text-ink-muted'>
                      {activity.rejectedDeployments.slice(0, 6).map(item => (
                        <li
                          key={item.deploymentKey}
                          className='flex items-start justify-between gap-2'
                        >
                          <span className='truncate font-mono text-ink'>
                            {item.deploymentKey}
                          </span>
                          <span className='shrink-0 text-end'>
                            {item.reason}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {roles.length > 0 && (
                  <div className='border-t border-line/50 pt-1.5'>
                    <div className='mb-1 text-[10px] font-medium text-ink-muted'>
                      {t('chat.insight.labels.configuredRoles')}
                    </div>
                    {roles.slice(0, 4).map(role => (
                      <div
                        key={role.role}
                        className='flex items-center justify-between gap-2 py-0.5 text-[10px]'
                      >
                        <span className='text-ink-muted'>{role.label}</span>
                        <span className='truncate font-mono text-ink'>
                          {role.resolvedPrimary ?? t('chat.insight.none')}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </section>

          {/* 4. Provider and model health */}
          <section className='border-b border-line'>
            {renderSectionHeader(
              'health',
              t('chat.insight.sections.health'),
              catalog
                ? t('chat.insight.catalogSummary', {
                    available: catalogAvailable,
                    total: catalogTotal,
                  })
                : (ollamaStatus ?? t('chat.insight.unverified')),
              catalog
                ? catalogAvailable > 0
                  ? 'ok'
                  : 'degraded'
                : ollamaStatus === 'connected'
                  ? 'ok'
                  : ollamaStatus === 'offline' ||
                      ollamaStatus === 'error' ||
                      ollamaStatus === 'disabled'
                    ? 'degraded'
                    : 'unverified'
            )}
            {isSectionOpen('health') && (
              <div className='space-y-1.5 px-3 pb-3 text-[10.5px]'>
                {providerDiscoveryError && (
                  <p className='text-amber-700 dark:text-amber-300'>
                    {providerDiscoveryError}
                  </p>
                )}
                {catalog ? (
                  <>
                    <div className='flex justify-between text-ink-muted'>
                      <span>{t('chat.insight.labels.eligibleModels')}</span>
                      <span className='font-medium text-ink'>
                        {catalogAvailable}
                      </span>
                    </div>
                    <div className='flex justify-between text-ink-muted'>
                      <span>{t('chat.insight.labels.unavailableModels')}</span>
                      <span className='font-medium text-ink'>
                        {catalog.unavailableDeployments}
                      </span>
                    </div>
                    <div className='flex justify-between text-ink-muted'>
                      <span>{t('chat.insight.labels.totalDeployments')}</span>
                      <span className='font-medium text-ink'>
                        {catalogTotal}
                      </span>
                    </div>
                  </>
                ) : (
                  <p className='text-ink-muted'>
                    {t('chat.insight.catalogUnavailable')}
                  </p>
                )}
              </div>
            )}
          </section>

          {/* 5. Workspace activity */}
          <section className='border-b border-line'>
            {renderSectionHeader(
              'workspace',
              t('chat.insight.sections.workspace'),
              activity.hasWorkspaceActivity
                ? `${displayedFiles.length} ${t('chat.insight.filesCount')}${previewUrl ? ' · preview' : ''}`
                : t('chat.insight.workspaceInactive'),
              activity.hasWorkspaceActivity ? 'ok' : undefined
            )}
            {isSectionOpen('workspace') && (
              <div className='space-y-2 px-3 pb-3 text-[10.5px]'>
                {activity.hasWorkspaceActivity ? (
                  <>
                    <div className='flex flex-wrap items-center gap-1.5'>
                      <button
                        type='button'
                        onClick={() => onTabChange('files')}
                        className='rounded border border-line px-2 py-0.5 text-ink hover:bg-interactive-hover'
                      >
                        {t('chat.insight.tabs.files')} ({displayedFiles.length})
                      </button>
                      <button
                        type='button'
                        onClick={() => onTabChange('terminal')}
                        className='rounded border border-line px-2 py-0.5 text-ink hover:bg-interactive-hover'
                      >
                        {t('chat.insight.tabs.terminal')} ({terminalLogs.length}
                        )
                      </button>
                      <button
                        type='button'
                        onClick={() => onTabChange('browser')}
                        className='rounded border border-line px-2 py-0.5 text-ink hover:bg-interactive-hover'
                      >
                        {t('chat.insight.tabs.browser')}
                      </button>
                    </div>
                    {displayedFiles.length > 0 && (
                      <ul className='space-y-0.5 font-mono text-[10px] text-ink-muted'>
                        {displayedFiles.slice(0, 8).map(entry => (
                          <li key={entry.path} className='truncate'>
                            {entry.type === 'directory' ? 'dir' : 'file'} ·{' '}
                            {entry.path}
                          </li>
                        ))}
                      </ul>
                    )}
                  </>
                ) : (
                  <p className='text-ink-muted'>
                    {t('chat.insight.workspaceInactiveHint')}
                  </p>
                )}
              </div>
            )}
          </section>

          {/* 6. Dependencies and tools */}
          <section className='border-b border-line'>
            {renderSectionHeader(
              'tools',
              t('chat.insight.sections.tools'),
              `${(activeToolCalls?.length ?? 0) + (toolActivities?.length ?? 0)} ${t('chat.insight.actions')}`,
              (activeToolCalls ?? []).some(c => c.status === 'running')
                ? 'active'
                : undefined
            )}
            {isSectionOpen('tools') && (
              <div className='space-y-1.5 px-3 pb-3 text-[10.5px]'>
                {(activeToolCalls?.length ?? 0) === 0 &&
                (toolActivities?.length ?? 0) === 0 ? (
                  <p className='text-ink-muted'>
                    {t('chat.insight.toolsNone')}
                  </p>
                ) : (
                  <ul className='space-y-1'>
                    {(activeToolCalls ?? []).map(call => (
                      <li
                        key={call.id}
                        className='flex items-center justify-between gap-2 border-b border-line/40 py-1 last:border-b-0'
                      >
                        <span className='truncate font-mono text-ink'>
                          {call.name}
                        </span>
                        <span className='shrink-0 text-[10px] text-ink-muted'>
                          {call.status}
                        </span>
                      </li>
                    ))}
                    {(toolActivities ?? []).map(item => (
                      <li
                        key={item.toolCallId}
                        className='flex items-center justify-between gap-2 border-b border-line/40 py-1 last:border-b-0'
                      >
                        <span className='truncate font-mono text-ink'>
                          {item.name}
                        </span>
                        <span className='shrink-0 text-[10px] text-ink-muted'>
                          {item.phase}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
                {workspaceSnapshot?.toolchains?.tools && (
                  <div className='border-t border-line/50 pt-1.5'>
                    <div className='flex flex-wrap gap-1.5 font-mono text-[10px] text-ink-muted'>
                      {Object.entries(workspaceSnapshot.toolchains.tools)
                        .filter(([, info]) => info?.installed)
                        .slice(0, 8)
                        .map(([name]) => (
                          <span key={name} className='text-ink'>
                            {name}
                          </span>
                        ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </section>

          {/* 7. Execution history */}
          <section className='border-b border-line'>
            {renderSectionHeader(
              'history',
              t('chat.insight.sections.history'),
              `${activity.history.length} ${t('chat.insight.entries')}`
            )}
            {isSectionOpen('history') && (
              <div className='px-3 pb-3'>
                {activity.history.length === 0 ? (
                  <p className='text-[10.5px] text-ink-muted'>
                    {t('chat.insight.historyNone')}
                  </p>
                ) : (
                  <ul className='space-y-1'>
                    {activity.history.map(item => (
                      <li
                        key={item.id}
                        className='border-b border-line/40 py-1 text-[10.5px] last:border-b-0'
                      >
                        <div className='flex items-center justify-between gap-2'>
                          <span className='truncate font-medium text-ink'>
                            {item.label}
                          </span>
                          {item.status && (
                            <span className='shrink-0 text-[10px] text-ink-subtle'>
                              {item.status}
                            </span>
                          )}
                        </div>
                        <div className='flex items-center gap-2 text-[10px] text-ink-muted'>
                          {item.mode && <span>{item.mode}</span>}
                          {item.model && (
                            <span className='truncate font-mono'>
                              {item.model}
                            </span>
                          )}
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </section>

          {/* 8. Backend diagnostics (REAL status only, NO green for unverified) */}
          <section className='border-b border-line'>
            {renderSectionHeader(
              'diagnostics',
              t('chat.insight.sections.diagnostics'),
              diagSummary,
              activity.diagnostics.some(d => d.status === 'offline')
                ? 'offline'
                : activity.diagnostics.some(d => d.status === 'degraded')
                  ? 'degraded'
                  : activity.diagnostics.every(d => d.status === 'ok')
                    ? 'ok'
                    : 'unverified'
            )}
            {isSectionOpen('diagnostics') && (
              <div className='space-y-1.5 px-3 pb-3'>
                <div className='flex justify-end'>
                  <button
                    type='button'
                    onClick={() => void loadDiagnostics()}
                    disabled={diagnosticsRefreshing}
                    className='inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] text-ink-muted hover:bg-interactive-hover hover:text-ink'
                  >
                    <RefreshCw
                      className={cn(
                        'h-2.5 w-2.5',
                        diagnosticsRefreshing && 'animate-spin'
                      )}
                    />
                    <span>{t('chat.insight.refresh')}</span>
                  </button>
                </div>
                {activity.diagnostics.map(item => (
                  <div
                    key={item.id}
                    data-testid={`insight-diagnostic-${item.id}`}
                    data-status={item.status}
                    className='flex items-center justify-between gap-2 border-b border-line/40 py-1 text-[10.5px] last:border-b-0'
                  >
                    <div className='flex items-center gap-1.5'>
                      <span
                        className={cn(
                          'h-1.5 w-1.5 shrink-0 rounded-full',
                          diagnosticDotClass(item.status)
                        )}
                      />
                      <span className='font-medium text-ink'>
                        {t(`chat.insight.diagnostics.${item.id}`)}
                      </span>
                    </div>
                    <span className='truncate text-[10px] text-ink-muted'>
                      {item.detail}
                      {item.latencyMs !== null && item.latencyMs !== undefined
                        ? ` (${item.latencyMs}ms)`
                        : ''}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* 9. Backend Architecture & Open-Source Status */}
          <section className='border-b border-line'>
            {renderSectionHeader(
              'architecture',
              t('chat.insight.sections.architecture'),
              t('chat.insight.architectureSummary', {
                deployed: ARCHITECTURE_MAPPING.length,
                refs: OPEN_SOURCE_REFERENCES.length,
              })
            )}
            {isSectionOpen('architecture') && (
              <div
                data-testid='insight-architecture-section'
                className='space-y-3 px-3 pb-3 text-[10.5px]'
              >
                <div className='space-y-1'>
                  <div className='text-[10px] font-semibold uppercase tracking-wide text-ink-subtle'>
                    {t('chat.insight.architectureActive')}
                  </div>
                  {ARCHITECTURE_MAPPING.map(item => (
                    <div
                      key={item.id}
                      className='rounded-md border border-line/60 bg-surface-subtle/30 p-2'
                    >
                      <div className='flex items-start justify-between gap-2'>
                        <div className='min-w-0'>
                          <div className='font-medium text-ink'>
                            {item.layer}
                          </div>
                          <div className='text-[10px] text-ink-muted'>
                            {item.implementation}
                          </div>
                        </div>
                        <span
                          className={cn(
                            'shrink-0 rounded border px-1.5 py-0.5 text-[9.5px] font-medium',
                            architectureBadgeClass(item.status)
                          )}
                        >
                          {t(`chat.insight.architectureStatus.${item.status}`)}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>

                <div className='space-y-1 border-t border-line/60 pt-2'>
                  <div className='text-[10px] font-semibold uppercase tracking-wide text-ink-subtle'>
                    {t('chat.insight.architectureReferences')}
                  </div>
                  {OPEN_SOURCE_REFERENCES.map(item => (
                    <div
                      key={item.id}
                      className='flex items-start justify-between gap-2 border-b border-line/40 py-1 last:border-b-0'
                    >
                      <div className='min-w-0'>
                        <div className='font-medium text-ink'>
                          {item.implementation}
                        </div>
                        <div className='text-[10px] text-ink-muted'>
                          {item.detail}
                        </div>
                      </div>
                      <span
                        className={cn(
                          'shrink-0 rounded border px-1.5 py-0.5 text-[9.5px] font-medium',
                          architectureBadgeClass(item.status)
                        )}
                      >
                        {t(`chat.insight.architectureStatus.${item.status}`)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </section>

          {/* 10. Resources and references (REAL sources only) */}
          <section className='border-b border-line'>
            {renderSectionHeader(
              'resources',
              t('chat.insight.sections.resources'),
              activity.resources.totalCount > 0
                ? `${activity.resources.totalCount} ${t('chat.insight.items')}`
                : t('chat.insight.resourcesNone')
            )}
            {isSectionOpen('resources') && (
              <div className='space-y-2 px-3 pb-3 text-[10.5px]'>
                {activity.resources.totalCount === 0 ? (
                  <p className='text-ink-muted'>
                    {t('chat.insight.resourcesNoneHint')}
                  </p>
                ) : (
                  <>
                    {activity.resources.web.length > 0 && (
                      <div>
                        <div className='mb-1 text-[10px] font-medium text-ink-muted'>
                          {t('chat.insight.resourceGroups.web')}
                        </div>
                        <ul className='space-y-1'>
                          {activity.resources.web.map(item =>
                            isSafeHttpLink(item.url) ? (
                              <li key={item.url} className='truncate'>
                                <a
                                  href={item.url}
                                  target='_blank'
                                  rel='noopener noreferrer'
                                  className='inline-flex max-w-full items-center gap-1 text-primary-600 hover:underline dark:text-primary-400'
                                >
                                  <Globe className='h-3 w-3 shrink-0' />
                                  <span className='truncate'>{item.title}</span>
                                </a>
                              </li>
                            ) : null
                          )}
                        </ul>
                      </div>
                    )}
                    {activity.resources.rag.length > 0 && (
                      <div>
                        <div className='mb-1 text-[10px] font-medium text-ink-muted'>
                          {t('chat.insight.resourceGroups.rag')}
                        </div>
                        <ul className='space-y-1'>
                          {activity.resources.rag.map(item => (
                            <li
                              key={item.id}
                              className='flex items-center gap-1.5 text-ink'
                            >
                              <FileText className='h-3 w-3 shrink-0 text-ink-subtle' />
                              <span className='truncate'>{item.filename}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                    {activity.resources.attached.length > 0 && (
                      <div>
                        <div className='mb-1 text-[10px] font-medium text-ink-muted'>
                          {t('chat.insight.resourceGroups.attached')}
                        </div>
                        <ul className='space-y-1'>
                          {activity.resources.attached.map(item => (
                            <li
                              key={item.id}
                              className='flex items-center gap-1.5 text-ink'
                            >
                              <FileText className='h-3 w-3 shrink-0 text-ink-subtle' />
                              <span className='truncate'>{item.filename}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                    {activity.resources.workspaceFiles.length > 0 && (
                      <div>
                        <div className='mb-1 text-[10px] font-medium text-ink-muted'>
                          {t('chat.insight.resourceGroups.files')}
                        </div>
                        <ul className='space-y-0.5 font-mono text-[10px] text-ink-muted'>
                          {activity.resources.workspaceFiles
                            .slice(0, 8)
                            .map(entry => (
                              <li key={entry.path} className='truncate'>
                                {entry.path}
                              </li>
                            ))}
                        </ul>
                      </div>
                    )}
                  </>
                )}
              </div>
            )}
          </section>
        </div>
      )}

      {activeTab === 'files' && (
        <div
          data-testid='insight-tab-panel-files'
          className='flex min-h-0 flex-1 flex-col'
        >
          {session.isPrivate ? (
            <div className='p-4 text-xs text-ink-muted'>
              {t('chat.insight.privateNoWorkspace')}
            </div>
          ) : !workTaskId ? (
            <div className='flex flex-col items-start gap-3 p-4 text-xs text-ink-muted'>
              <p>{t('chat.insight.enableWorkspacePrompt')}</p>
              <Button
                type='button'
                size='sm'
                variant='primary'
                disabled={workspaceToggling || workspaceLoading}
                onClick={() => void onToggleWorkspaceEnabled(true)}
              >
                {workspaceToggling
                  ? t('common.loading')
                  : t('chat.workspace.enable')}
              </Button>
            </div>
          ) : (
            <>
              <div className='flex shrink-0 items-center gap-1.5 border-b border-line px-2.5 py-2'>
                <form
                  onSubmit={event => void handleCreateFile(event)}
                  className='flex min-w-0 flex-1 items-center gap-1.5'
                >
                  <input
                    type='text'
                    value={newFilePath}
                    onChange={e => setNewFilePath(e.target.value)}
                    placeholder={t('chat.workspace.newFilePlaceholder')}
                    dir='ltr'
                    className='h-7 min-w-0 flex-1 rounded border border-line bg-surface-subtle px-2 text-[11px] text-ink focus:border-primary-500 focus:outline-hidden'
                  />
                  <Button
                    type='submit'
                    size='sm'
                    variant='outline'
                    disabled={!newFilePath.trim() || actionLoading}
                    className='h-7 shrink-0 px-2 text-[11px]'
                  >
                    <FilePlus2 className='h-3 w-3' />
                  </Button>
                </form>
                {selectedFile && (
                  <div className='flex shrink-0 items-center gap-1'>
                    {renamingOpen ? (
                      <form
                        onSubmit={event => void handleRenameSelected(event)}
                        className='flex items-center gap-1'
                      >
                        <input
                          type='text'
                          value={renameTargetPath}
                          onChange={e => setRenameTargetPath(e.target.value)}
                          dir='ltr'
                          className='h-7 w-24 rounded border border-line bg-surface-subtle px-1.5 text-[10.5px] text-ink focus:border-primary-500 focus:outline-hidden'
                        />
                        <Button
                          type='submit'
                          size='sm'
                          variant='primary'
                          disabled={!renameTargetPath.trim() || actionLoading}
                          className='h-7 px-1.5 text-[10.5px]'
                        >
                          {t('chat.workspace.move')}
                        </Button>
                      </form>
                    ) : (
                      <Button
                        type='button'
                        size='sm'
                        variant='ghost'
                        onClick={() => {
                          setConfirmingDeletePath(null);
                          setRenameTargetPath(selectedFile.path);
                          setRenamingOpen(true);
                        }}
                        aria-label={t('chat.workspace.rename')}
                        className='h-7 px-1.5'
                      >
                        <FolderInput className='h-3 w-3' />
                      </Button>
                    )}
                    {confirmingDeletePath === selectedFile.path ? (
                      <Button
                        type='button'
                        size='sm'
                        variant='primary'
                        onClick={() => void handleDeleteSelected()}
                        disabled={actionLoading}
                        className='h-7 bg-red-600 px-2 text-[10.5px] text-white hover:bg-red-700'
                      >
                        {t('chat.workspace.confirmDelete')}
                      </Button>
                    ) : (
                      <Button
                        type='button'
                        size='sm'
                        variant='ghost'
                        onClick={() => {
                          setRenamingOpen(false);
                          setConfirmingDeletePath(selectedFile.path);
                        }}
                        aria-label={t('chat.workspace.deleteFile')}
                        className='h-7 px-1.5 text-ink-muted hover:text-red-600 dark:hover:text-red-400'
                      >
                        <Trash2 className='h-3 w-3' />
                      </Button>
                    )}
                  </div>
                )}
              </div>
              <div className='min-h-0 flex-1 overflow-hidden'>
                {normalizedTask ? (
                  <WorkspacePane
                    key={workTaskId}
                    task={normalizedTask}
                    openFileRequest={openFileRequest}
                    files={displayedFiles}
                    selectedFile={selectedFile}
                    loadingFiles={loadingFiles}
                    actionLoading={actionLoading}
                    onLoadFiles={handleLoadFiles}
                    onLoadFile={handleLoadFile}
                    onClearSelectedFile={() => setSelectedFile(null)}
                    onSaveFile={handleSaveFile}
                    onStartPreview={handleStartPreview}
                    onStopPreview={handleStopPreview}
                    onDirtyChange={setDirty}
                    terminal={capabilities?.terminal}
                  />
                ) : (
                  <div className='p-4 text-xs text-ink-muted'>
                    {t('common.loading')}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      )}

      {activeTab === 'terminal' && (
        <div
          data-testid='insight-tab-panel-terminal'
          className='flex min-h-0 flex-1 flex-col'
        >
          {session.isPrivate || !workTaskId ? (
            <div className='p-4 text-xs text-ink-muted'>
              {t('chat.insight.terminalUnavailable')}
            </div>
          ) : (
            <>
              <div className='flex shrink-0 items-center justify-between border-b border-line px-3 py-1.5 text-[10.5px] text-ink-muted'>
                <span className='font-mono'>cwd: {currentSubdir || '.'}</span>
                <div className='flex items-center gap-2'>
                  <button
                    type='button'
                    onClick={() => setFollowTerminal(prev => !prev)}
                    className={cn(
                      'hover:text-ink',
                      followTerminal && 'text-primary-600 dark:text-primary-400'
                    )}
                  >
                    {t('chat.insight.followOutput')}
                  </button>
                  {terminalLogs.length > 0 && (
                    <button
                      type='button'
                      onClick={() => setTerminalLogs([])}
                      className='hover:text-ink'
                    >
                      {t('chat.insight.clearLog')}
                    </button>
                  )}
                </div>
              </div>

              <div className='min-h-0 flex-1 overflow-y-auto px-3 py-2 font-mono text-[11px]'>
                {terminalLogs.length === 0 ? (
                  <p className='font-sans text-xs text-ink-muted'>
                    {runtimeAvailable
                      ? t('chat.insight.terminalEmpty')
                      : t('chat.insight.runtimeOffline')}
                  </p>
                ) : (
                  terminalLogs.map(entry => (
                    <div
                      key={entry.id}
                      className='mb-3 border-b border-line/60 pb-2 last:border-b-0'
                    >
                      <div
                        dir='ltr'
                        className='flex items-center justify-between gap-2 text-[10.5px]'
                      >
                        <span className='truncate font-medium text-ink'>
                          $ {entry.command}
                        </span>
                        <span
                          className={cn(
                            'shrink-0',
                            entry.status === 'completed'
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : entry.status === 'failed'
                                ? 'text-red-600 dark:text-red-400'
                                : 'text-primary-600 dark:text-primary-400'
                          )}
                        >
                          {entry.status === 'running'
                            ? t('chat.insight.running')
                            : `exit ${entry.exitCode ?? 1}`}
                        </span>
                      </div>
                      <div className='mt-0.5 text-[9.5px] text-ink-subtle'>
                        {entry.startedAt} · {entry.cwd}
                      </div>
                      {entry.stdout && (
                        <pre
                          dir='ltr'
                          className='mt-1 max-h-48 overflow-auto whitespace-pre-wrap break-words text-[10.5px] leading-relaxed text-ink-muted'
                        >
                          {entry.stdout}
                        </pre>
                      )}
                      {entry.stderr && (
                        <pre
                          dir='ltr'
                          className='mt-1 max-h-48 overflow-auto whitespace-pre-wrap break-words text-[10.5px] leading-relaxed text-red-600 dark:text-red-400'
                        >
                          {entry.stderr}
                        </pre>
                      )}
                    </div>
                  ))
                )}
                <div ref={terminalEndRef} />
              </div>

              <form
                onSubmit={event => void handleRunCommand(event)}
                className='flex shrink-0 items-center gap-1.5 border-t border-line bg-surface-subtle/50 p-2.5'
              >
                <Terminal className='h-3.5 w-3.5 shrink-0 text-ink-subtle' />
                <input
                  type='text'
                  value={commandInput}
                  onChange={e => setCommandInput(e.target.value)}
                  placeholder={t('chat.workspace.commandPlaceholder')}
                  disabled={!runtimeAvailable || runningCommand}
                  dir='ltr'
                  className='h-7 min-w-0 flex-1 rounded border border-line bg-surface px-2 font-mono text-[11px] text-ink focus:border-primary-500 focus:outline-hidden disabled:opacity-60'
                />
                <Button
                  type='submit'
                  size='sm'
                  variant='outline'
                  disabled={
                    !runtimeAvailable || runningCommand || !commandInput.trim()
                  }
                  className='h-7 shrink-0 px-2.5 text-[11px]'
                >
                  {runningCommand ? (
                    <Loader2 className='h-3 w-3 animate-spin' />
                  ) : (
                    <Play className='h-3 w-3' />
                  )}
                </Button>
              </form>
            </>
          )}
        </div>
      )}

      {activeTab === 'browser' && (
        <div
          data-testid='insight-tab-panel-browser'
          className='flex min-h-0 flex-1 flex-col'
        >
          <div className='flex shrink-0 items-center gap-1.5 border-b border-line px-2.5 py-2'>
            <div
              dir='ltr'
              className='min-w-0 flex-1 truncate rounded border border-line bg-surface-subtle px-2 py-1 font-mono text-[10.5px] text-ink-muted'
            >
              {previewUrl ?? t('chat.insight.noPreviewUrl')}
            </div>
            {previewUrl && (
              <>
                <button
                  type='button'
                  onClick={() => setPreviewIframeKey(k => k + 1)}
                  title={t('chat.insight.refresh')}
                  aria-label={t('chat.insight.refresh')}
                  className='flex h-7 w-7 shrink-0 items-center justify-center rounded border border-line text-ink-muted hover:bg-interactive-hover hover:text-ink'
                >
                  <RefreshCw className='h-3 w-3' />
                </button>
                <a
                  href={previewUrl}
                  target='_blank'
                  rel='noopener noreferrer'
                  title={t('chat.insight.openLarger')}
                  aria-label={t('chat.insight.openLarger')}
                  className='flex h-7 w-7 shrink-0 items-center justify-center rounded border border-line text-ink-muted hover:bg-interactive-hover hover:text-ink'
                >
                  <ExternalLink className='h-3 w-3' />
                </a>
              </>
            )}
            {workTaskId && runtimeAvailable && (
              <Button
                type='button'
                size='sm'
                variant='outline'
                disabled={previewBusy}
                onClick={() =>
                  void (previewUrl ? handleStopPreview() : handleStartPreview())
                }
                className='h-7 shrink-0 px-2 text-[10.5px]'
              >
                {previewBusy ? (
                  <Loader2 className='h-3 w-3 animate-spin' />
                ) : previewUrl ? (
                  <Square className='h-3 w-3' />
                ) : (
                  <Play className='h-3 w-3' />
                )}
              </Button>
            )}
          </div>

          <div className='min-h-0 flex-1'>
            {previewUrl ? (
              <iframe
                key={previewIframeKey}
                src={previewUrl}
                title={t('chat.insight.browserTitle')}
                sandbox='allow-scripts allow-same-origin allow-forms'
                className='h-full w-full border-0 bg-white'
              />
            ) : (
              <div className='flex h-full flex-col items-center justify-center gap-2 p-6 text-center text-xs text-ink-muted'>
                <Globe className='h-6 w-6 text-ink-subtle' />
                <p className='font-medium text-ink'>
                  {t('chat.insight.noPreviewTitle')}
                </p>
                <p className='max-w-[260px] text-[11px]'>
                  {t('chat.insight.noPreviewDescription')}
                </p>
              </div>
            )}
          </div>
        </div>
      )}

      {activeTab === 'history' && (
        <div
          data-testid='insight-tab-panel-history'
          className='min-h-0 flex-1 overflow-y-auto p-3'
        >
          <div className='mb-2 flex items-center justify-between gap-2'>
            <h3 className='text-xs font-semibold text-ink'>
              {t('chat.insight.sections.history')}
            </h3>
            <span className='text-[10px] text-ink-subtle'>
              {filteredHistory.length} {t('chat.insight.entries')}
            </span>
          </div>
          <div
            role='tablist'
            aria-label={t('chat.insight.historyFilterLabel')}
            className='mb-2.5 grid grid-cols-3 gap-1 rounded-lg border border-line bg-surface-subtle/50 p-0.5'
          >
            {(['workspace', 'project', 'all'] as const).map(scope => {
              const selected = historyFilter === scope;
              return (
                <button
                  key={scope}
                  type='button'
                  role='tab'
                  data-testid={`history-filter-${scope}`}
                  aria-selected={selected}
                  onClick={() => setHistoryFilter(scope)}
                  className={cn(
                    'rounded-md px-2 py-1 text-[10.5px] font-medium transition-colors',
                    selected
                      ? 'bg-surface text-ink shadow-xs dark:bg-dark-100'
                      : 'text-ink-muted hover:text-ink'
                  )}
                >
                  {t(`chat.insight.historyFilters.${scope}`)}
                </button>
              );
            })}
          </div>
          {filteredHistory.length === 0 ? (
            <p className='text-[11px] text-ink-muted'>
              {t('chat.insight.historyNone')}
            </p>
          ) : (
            <ul className='space-y-1.5'>
              {filteredHistory.map(item => (
                <li
                  key={item.id}
                  className='rounded-md border border-line/60 p-2 text-[11px]'
                >
                  <div className='flex items-center justify-between gap-2'>
                    <span className='truncate font-medium text-ink'>
                      {item.label}
                    </span>
                    {item.status && (
                      <span className='shrink-0 text-[10px] text-ink-subtle'>
                        {item.status}
                      </span>
                    )}
                  </div>
                  <div className='mt-0.5 flex flex-wrap items-center gap-2 text-[10px] text-ink-muted'>
                    <span className='uppercase tracking-wide text-ink-subtle'>
                      {t(`chat.insight.historyFilters.${item.scope}`)}
                    </span>
                    {item.mode && <span>{item.mode}</span>}
                    {item.model && (
                      <span className='truncate font-mono'>{item.model}</span>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );

  // Note: avoid unused dirty warning while preserving WorkspacePane contract
  void dirty;

  if (!open) return null;

  return (
    <>
      {/* Persistent right-side desktop workspace */}
      <aside
        data-testid='insight-workspace-panel'
        aria-label={t('chat.insight.title')}
        className='hidden h-full shrink-0 border-s border-line lg:flex lg:w-[370px] xl:w-[410px] flex-col'
      >
        {panelBody}
      </aside>

      {/* Slide-over drawer on smaller screens */}
      <div className='fixed inset-0 z-40 flex justify-end lg:hidden'>
        <button
          type='button'
          aria-label={t('chat.insight.close')}
          onClick={onClose}
          className='absolute inset-0 bg-black/40 backdrop-blur-[1px]'
        />
        <aside
          data-testid='insight-workspace-drawer-mobile'
          aria-label={t('chat.insight.title')}
          className='relative z-10 flex h-full w-full max-w-[390px] flex-col border-s border-line shadow-xl'
        >
          {panelBody}
        </aside>
      </div>
    </>
  );
};
