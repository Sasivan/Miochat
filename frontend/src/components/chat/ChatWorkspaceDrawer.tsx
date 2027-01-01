/*
 * Libre WebUI
 * Copyright (C) 2025 Kroonen AI, Inc.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ExternalLink,
  FilePlus2,
  FolderCode,
  FolderInput,
  Loader2,
  Play,
  RefreshCw,
  Square,
  Terminal,
  Trash2,
  X,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui';
import { WorkspacePane } from '@/components/work/WorkspacePane';
import type {
  WorkCapabilities,
  WorkFile,
  WorkFileEntry,
  WorkTask,
} from '@/types/work';
import { cn } from '@/utils';
import {
  chatApi,
  workApi,
  type ChatWorkspaceSnapshot,
  type WorkCommandResult,
} from '@/utils/api';

interface ChatWorkspaceDrawerProps {
  sessionId: string;
  open: boolean;
  snapshot: ChatWorkspaceSnapshot | null;
  loading?: boolean;
  toggling?: boolean;
  refreshNonce?: number;
  onClose: () => void;
  onToggleEnabled: (enabled: boolean) => Promise<void> | void;
  onSnapshotChange: (snapshot: ChatWorkspaceSnapshot) => void;
}

const FEATURED_TOOL_ORDER = [
  'python3',
  'node',
  'npm',
  'bash',
  'git',
  'java',
  'javac',
  'mvn',
  'docker',
];

const safePreviewUrl = (value?: string | null): string | null => {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (/^\/api\/work\/previews\/[a-zA-Z0-9_-]+(?:\/.*)?$/.test(trimmed)) {
    return trimmed;
  }
  return null;
};

export const ChatWorkspaceDrawer: React.FC<ChatWorkspaceDrawerProps> = ({
  sessionId,
  open,
  snapshot,
  loading = false,
  toggling = false,
  refreshNonce = 0,
  onClose,
  onToggleEnabled,
  onSnapshotChange,
}) => {
  const { t } = useTranslation();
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

  // Inline command runner
  const [commandInput, setCommandInput] = useState('');
  const [runningCommand, setRunningCommand] = useState(false);
  const [commandResult, setCommandResult] = useState<WorkCommandResult | null>(
    null
  );
  const [commandError, setCommandError] = useState<string | null>(null);

  // Inline file create / move / delete helpers
  const [newFilePath, setNewFilePath] = useState('');
  const [renameTargetPath, setRenameTargetPath] = useState('');
  const [renamingOpen, setRenamingOpen] = useState(false);
  const [confirmingDeletePath, setConfirmingDeletePath] = useState<
    string | null
  >(null);

  const workTaskId = snapshot?.workTaskId || snapshot?.task?.id;

  const normalizedTask: WorkTask | null = useMemo(() => {
    if (!snapshot?.task) return null;
    const raw = snapshot.task;
    return {
      ...raw,
      messages: Array.isArray(raw.messages) ? raw.messages : [],
      hasMoreMessages: Boolean(raw.hasMoreMessages),
    };
  }, [snapshot?.task]);

  const featuredTools = useMemo(() => {
    const tools = snapshot?.toolchains?.tools;
    if (!tools) return [];
    const seen = new Set<string>();
    const ordered = [];
    for (const key of FEATURED_TOOL_ORDER) {
      if (tools[key]) {
        seen.add(key);
        ordered.push(tools[key]);
      }
    }
    for (const key of Object.keys(tools)) {
      if (!seen.has(key) && tools[key]) {
        ordered.push(tools[key]);
      }
    }
    return ordered.slice(0, 9);
  }, [snapshot?.toolchains?.tools]);

  // Reset per-session transient state when session switches
  useEffect(() => {
    setFiles([]);
    setCurrentSubdir('');
    setSelectedFile(null);
    setOpenFileRequest(null);
    setCommandResult(null);
    setCommandError(null);
    setRenamingOpen(false);
    setConfirmingDeletePath(null);
    setNewFilePath('');
  }, [sessionId]);

  // Load capabilities once when drawer opens so terminal availability matches server config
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

  const refreshSnapshotAndFiles = useCallback(
    async (subdir = currentSubdir) => {
      setLoadingFiles(true);
      try {
        const snapRes = await chatApi.getSessionWorkspace(
          sessionId,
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
        // Silent fallback on background refresh
      } finally {
        setLoadingFiles(false);
      }
    },
    [currentSubdir, onSnapshotChange, sessionId]
  );

  useEffect(() => {
    if (snapshot && (!currentSubdir || currentSubdir === '.')) {
      setFiles(snapshot.files);
    }
  }, [snapshot, currentSubdir]);

  // Reload snapshot & current open file when chat generation finishes
  useEffect(() => {
    if (!open || !sessionId || refreshNonce <= 0) return;
    void refreshSnapshotAndFiles(currentSubdir);
    if (workTaskId && selectedFile && !dirty) {
      void workApi
        .getFile(workTaskId, selectedFile.path)
        .then(res => {
          if (res.success && res.data) {
            setSelectedFile(res.data);
          }
        })
        .catch(() => {});
    }
  }, [
    open,
    sessionId,
    refreshNonce,
    refreshSnapshotAndFiles,
    currentSubdir,
    workTaskId,
    selectedFile,
    dirty,
  ]);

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
      } finally {
        setLoadingFiles(false);
      }
    },
    [workTaskId]
  );

  const handleLoadFile = useCallback(
    async (path: string): Promise<WorkFile> => {
      if (!workTaskId) {
        throw new Error(t('chat.workspace.noWorkspace'));
      }
      const res = await workApi.getFile(workTaskId, path);
      if (!res.success || !res.data) {
        throw new Error(res.error || t('chat.workspace.fileLoadFailed'));
      }
      setSelectedFile(res.data);
      setConfirmingDeletePath(null);
      setRenamingOpen(false);
      return res.data;
    },
    [t, workTaskId]
  );

  const handleClearSelectedFile = useCallback(() => {
    setSelectedFile(null);
    setConfirmingDeletePath(null);
    setRenamingOpen(false);
  }, []);

  const handleSaveFile = useCallback(
    async (
      path: string,
      content: string,
      expectedUpdatedAt?: number
    ): Promise<WorkFile | false> => {
      if (!workTaskId) return false;
      setActionLoading(true);
      try {
        const res = await workApi.saveFile(
          workTaskId,
          path,
          content,
          expectedUpdatedAt
        );
        if (res.success && res.data) {
          setSelectedFile(res.data);
          toast.success(t('chat.workspace.fileSaved'));
          void handleLoadFiles(currentSubdir);
          return res.data;
        }
        toast.error(res.error || t('chat.workspace.fileSaveFailed'));
        return false;
      } catch {
        toast.error(t('chat.workspace.fileSaveFailed'));
        return false;
      } finally {
        setActionLoading(false);
      }
    },
    [currentSubdir, handleLoadFiles, t, workTaskId]
  );

  const handleStartPreview = useCallback(
    async (command?: string, options?: { reopen?: boolean }) => {
      if (!workTaskId) return;
      setActionLoading(true);
      try {
        const res = await workApi.startPreview(workTaskId, command, options);
        if (res.success) {
          await refreshSnapshotAndFiles(currentSubdir);
          toast.success(t('chat.workspace.previewStarted'));
        } else {
          toast.error(res.error || t('chat.workspace.previewStartFailed'));
        }
      } catch {
        toast.error(t('chat.workspace.previewStartFailed'));
      } finally {
        setActionLoading(false);
      }
    },
    [currentSubdir, refreshSnapshotAndFiles, t, workTaskId]
  );

  const handleStopPreview = useCallback(async () => {
    if (!workTaskId) return;
    setActionLoading(true);
    try {
      const res = await workApi.stopPreview(workTaskId);
      if (res.success) {
        await refreshSnapshotAndFiles(currentSubdir);
        toast.success(t('chat.workspace.previewStopped'));
      } else {
        toast.error(res.error || t('chat.workspace.previewStopFailed'));
      }
    } catch {
      toast.error(t('chat.workspace.previewStopFailed'));
    } finally {
      setActionLoading(false);
    }
  }, [currentSubdir, refreshSnapshotAndFiles, t, workTaskId]);

  const handleRunCommand = async (event: React.FormEvent) => {
    event.preventDefault();
    const cmd = commandInput.trim();
    if (!cmd || !workTaskId || runningCommand) return;
    setRunningCommand(true);
    setCommandError(null);
    try {
      const res = await workApi.runCommand(workTaskId, cmd);
      if (res.success && res.data) {
        setCommandResult(res.data);
        await refreshSnapshotAndFiles(currentSubdir);
      } else {
        setCommandError(res.error || t('chat.workspace.commandFailed'));
      }
    } catch (error) {
      const msg =
        (error as { response?: { data?: { error?: string } } })?.response?.data
          ?.error || t('chat.workspace.commandFailed');
      setCommandError(msg);
    } finally {
      setRunningCommand(false);
    }
  };

  const handleCreateFile = async (event: React.FormEvent) => {
    event.preventDefault();
    const raw = newFilePath.trim();
    if (!raw || !workTaskId || actionLoading) return;
    setActionLoading(true);
    try {
      const res = await workApi.saveFile(workTaskId, raw, '');
      if (res.success && res.data) {
        setNewFilePath('');
        setSelectedFile(res.data);
        setOpenFileRequest(prev => ({
          path: res.data!.path,
          nonce: (prev?.nonce ?? 0) + 1,
        }));
        await refreshSnapshotAndFiles(currentSubdir);
        toast.success(t('chat.workspace.fileCreated'));
      } else {
        toast.error(res.error || t('chat.workspace.fileSaveFailed'));
      }
    } catch {
      toast.error(t('chat.workspace.fileSaveFailed'));
    } finally {
      setActionLoading(false);
    }
  };

  const handleRenameSelected = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!workTaskId || !selectedFile || !renameTargetPath.trim()) return;
    setActionLoading(true);
    try {
      const nextPath = renameTargetPath.trim();
      const res = await workApi.moveFile(
        workTaskId,
        selectedFile.path,
        nextPath
      );
      if (res.success && res.data) {
        setRenamingOpen(false);
        setRenameTargetPath('');
        const reopened = await workApi.getFile(workTaskId, res.data.to);
        if (reopened.success && reopened.data) {
          setSelectedFile(reopened.data);
          setOpenFileRequest(prev => ({
            path: reopened.data!.path,
            nonce: (prev?.nonce ?? 0) + 1,
          }));
        }
        await refreshSnapshotAndFiles(currentSubdir);
        toast.success(t('chat.workspace.fileMoved'));
      } else {
        toast.error(res.error || t('chat.workspace.fileMoveFailed'));
      }
    } catch {
      toast.error(t('chat.workspace.fileMoveFailed'));
    } finally {
      setActionLoading(false);
    }
  };

  const handleDeleteSelected = async () => {
    if (!workTaskId || !selectedFile || actionLoading) return;
    const targetPath = selectedFile.path;
    setActionLoading(true);
    try {
      const res = await workApi.deleteFile(workTaskId, targetPath);
      if (res.success) {
        setConfirmingDeletePath(null);
        setSelectedFile(null);
        await refreshSnapshotAndFiles(currentSubdir);
        toast.success(t('chat.workspace.fileDeleted'));
      } else {
        toast.error(res.error || t('chat.workspace.fileDeleteFailed'));
      }
    } catch {
      toast.error(t('chat.workspace.fileDeleteFailed'));
    } finally {
      setActionLoading(false);
    }
  };

  if (!open) return null;

  const isEnabled = snapshot?.enabled === true;
  const runtimeAvailable = snapshot?.runtimeAvailable === true;
  const previewUrl = safePreviewUrl(normalizedTask?.previewUrl);
  const previewRunning =
    normalizedTask?.previewStatus === 'running' && Boolean(previewUrl);

  return (
    <aside
      data-testid='chat-workspace-drawer'
      aria-label={t('chat.workspace.title')}
      className='fixed inset-0 z-30 flex flex-col bg-surface lg:static lg:inset-auto lg:z-auto lg:w-[480px] xl:w-[540px] lg:shrink-0 lg:border-s lg:border-line'
    >
      {/* Header */}
      <div className='flex shrink-0 items-center justify-between gap-2 border-b border-line px-3 py-2.5'>
        <div className='flex min-w-0 items-center gap-2'>
          <FolderCode className='h-4 w-4 shrink-0 text-primary-600 dark:text-primary-400' />
          <div className='min-w-0'>
            <div className='flex items-center gap-2'>
              <h2 className='truncate text-sm font-semibold text-ink'>
                {t('chat.workspace.title')}
              </h2>
              {snapshot && (
                <span className='rounded-md border border-line bg-surface-subtle px-1.5 py-0.5 font-mono text-[10px] uppercase text-ink-muted'>
                  {snapshot.runtimeKind}
                </span>
              )}
            </div>
            <div className='flex items-center gap-1.5 text-[11px] text-ink-subtle'>
              {runtimeAvailable ? (
                <>
                  <CheckCircle2 className='h-3 w-3 shrink-0 text-emerald-600 dark:text-emerald-400' />
                  <span>{t('chat.workspace.runtimeReady')}</span>
                </>
              ) : (
                <>
                  <AlertCircle className='h-3 w-3 shrink-0 text-amber-600 dark:text-amber-400' />
                  <span>{t('chat.workspace.runtimeUnavailable')}</span>
                </>
              )}
            </div>
          </div>
        </div>

        <div className='flex shrink-0 items-center gap-1'>
          <Button
            type='button'
            size='sm'
            variant={isEnabled ? 'primary' : 'outline'}
            data-testid='chat-workspace-enable-toggle'
            disabled={toggling}
            onClick={() => void onToggleEnabled(!isEnabled)}
            className='h-7 px-2.5 text-xs'
          >
            {toggling ? (
              <Loader2 className='me-1 h-3 w-3 animate-spin' />
            ) : null}
            {isEnabled
              ? t('chat.workspace.enabled')
              : t('chat.workspace.enable')}
          </Button>

          <Button
            type='button'
            size='sm'
            variant='ghost'
            data-testid='chat-workspace-refresh-btn'
            disabled={loading || loadingFiles}
            onClick={() => void refreshSnapshotAndFiles(currentSubdir)}
            title={t('chat.workspace.refresh')}
            aria-label={t('chat.workspace.refresh')}
            className='h-7 w-7 p-0'
          >
            <RefreshCw
              className={cn(
                'h-3.5 w-3.5',
                (loading || loadingFiles) && 'animate-spin'
              )}
            />
          </Button>

          <Button
            type='button'
            size='sm'
            variant='ghost'
            data-testid='chat-workspace-close-btn'
            onClick={onClose}
            title={t('chat.workspace.close')}
            aria-label={t('chat.workspace.close')}
            className='h-7 w-7 p-0'
          >
            <X className='h-4 w-4' />
          </Button>
        </div>
      </div>

      {/* Runtime warning */}
      {snapshot && !runtimeAvailable && (
        <div
          role='alert'
          className='flex items-start gap-2 border-b border-amber-500/30 bg-amber-50/70 px-3 py-2 text-xs text-amber-900 dark:bg-amber-950/35 dark:text-amber-200'
        >
          <AlertCircle className='mt-0.5 h-3.5 w-3.5 shrink-0' />
          <span>
            {snapshot.runtimeError || t('chat.workspace.runtimeUnavailable')}
          </span>
        </div>
      )}

      {/* Real toolchain inventory strip */}
      {featuredTools.length > 0 && (
        <div
          data-testid='chat-workspace-toolchains'
          className='flex shrink-0 flex-wrap items-center gap-1 border-b border-line bg-surface-subtle/60 px-3 py-1.5 text-[10px]'
        >
          {featuredTools.map(tool => (
            <span
              key={tool.name}
              title={
                tool.installed
                  ? tool.version || tool.command
                  : tool.unavailableReason || t('chat.workspace.toolMissing')
              }
              className={cn(
                'inline-flex items-center gap-1 rounded border px-1.5 py-0.5 font-mono',
                tool.installed
                  ? 'border-emerald-500/25 bg-emerald-50/60 text-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-300'
                  : 'border-line bg-surface text-ink-subtle opacity-75'
              )}
            >
              {tool.installed ? (
                <CheckCircle2 className='h-2.5 w-2.5 shrink-0' />
              ) : (
                <AlertCircle className='h-2.5 w-2.5 shrink-0' />
              )}
              <span>{tool.name}</span>
            </span>
          ))}
        </div>
      )}

      {/* Main Workspace Area */}
      {!workTaskId || !normalizedTask ? (
        <div className='flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center'>
          <FolderCode className='h-9 w-9 text-ink-subtle' />
          <div className='space-y-1'>
            <p className='text-sm font-medium text-ink'>
              {t('chat.workspace.emptyTitle')}
            </p>
            <p className='max-w-xs text-xs leading-relaxed text-ink-subtle'>
              {t('chat.workspace.emptyDescription')}
            </p>
          </div>
          <Button
            type='button'
            size='sm'
            variant='primary'
            disabled={toggling}
            onClick={() => void onToggleEnabled(true)}
            data-testid='chat-workspace-cta-enable'
          >
            {toggling ? (
              <Loader2 className='me-1.5 h-3.5 w-3.5 animate-spin' />
            ) : (
              <FolderCode className='me-1.5 h-3.5 w-3.5' />
            )}
            {t('chat.workspace.enableAction')}
          </Button>
        </div>
      ) : (
        <div className='flex min-h-0 flex-1 flex-col'>
          {/* Live Preview Banner when running */}
          {previewRunning && previewUrl && (
            <div
              data-testid='chat-workspace-preview-banner'
              className='flex shrink-0 items-center justify-between gap-2 border-b border-emerald-500/25 bg-emerald-50/70 px-3 py-1.5 text-xs text-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-200'
            >
              <div className='flex min-w-0 items-center gap-1.5'>
                <CheckCircle2 className='h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400' />
                <span className='truncate font-medium'>
                  {t('chat.workspace.previewReady')}
                </span>
              </div>
              <div className='flex shrink-0 items-center gap-1.5'>
                <a
                  href={previewUrl}
                  target='_blank'
                  rel='noopener noreferrer'
                  className='inline-flex items-center gap-1 rounded border border-emerald-600/30 bg-surface px-2 py-0.5 text-[11px] font-medium text-emerald-700 hover:bg-emerald-100/60 dark:text-emerald-300 dark:hover:bg-emerald-900/40'
                >
                  <ExternalLink className='h-3 w-3' />
                  <span>{t('chat.workspace.openPreviewTab')}</span>
                </a>
                <Button
                  type='button'
                  size='sm'
                  variant='ghost'
                  onClick={() => void handleStopPreview()}
                  disabled={actionLoading}
                  className='h-6 px-1.5 text-[11px]'
                  title={t('chat.workspace.stopPreview')}
                >
                  <Square className='me-1 h-2.5 w-2.5' />
                  <span>{t('chat.workspace.stopPreview')}</span>
                </Button>
              </div>
            </div>
          )}

          {/* Quick file create / rename / delete bar */}
          <div className='flex shrink-0 flex-wrap items-center gap-1.5 border-b border-line px-3 py-1.5 text-xs'>
            <form
              onSubmit={event => void handleCreateFile(event)}
              className='flex min-w-0 flex-1 items-center gap-1'
            >
              <input
                type='text'
                value={newFilePath}
                onChange={e => setNewFilePath(e.target.value)}
                placeholder={t('chat.workspace.newFilePlaceholder')}
                aria-label={t('chat.workspace.newFilePlaceholder')}
                data-testid='chat-workspace-new-file-input'
                dir='ltr'
                className='h-7 min-w-0 flex-1 rounded-md border border-line bg-surface-subtle px-2 text-xs text-ink placeholder:text-ink-subtle focus:border-primary-500 focus:outline-hidden'
              />
              <Button
                type='submit'
                size='sm'
                variant='outline'
                disabled={!newFilePath.trim() || actionLoading}
                data-testid='chat-workspace-new-file-btn'
                className='h-7 shrink-0 px-2 text-xs'
              >
                <FilePlus2 className='me-1 h-3 w-3' />
                <span>{t('chat.workspace.newFile')}</span>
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
                      placeholder={selectedFile.path}
                      aria-label={t('chat.workspace.renamePlaceholder')}
                      dir='ltr'
                      className='h-7 w-32 rounded-md border border-line bg-surface-subtle px-2 text-xs text-ink focus:border-primary-500 focus:outline-hidden'
                    />
                    <Button
                      type='submit'
                      size='sm'
                      variant='primary'
                      disabled={!renameTargetPath.trim() || actionLoading}
                      className='h-7 px-2 text-xs'
                    >
                      {t('chat.workspace.move')}
                    </Button>
                    <Button
                      type='button'
                      size='sm'
                      variant='ghost'
                      onClick={() => setRenamingOpen(false)}
                      className='h-7 px-1.5 text-xs'
                    >
                      <X className='h-3 w-3' />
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
                    title={t('chat.workspace.rename')}
                    aria-label={t('chat.workspace.rename')}
                    className='h-7 px-2 text-xs'
                  >
                    <FolderInput className='h-3 w-3' />
                  </Button>
                )}

                {confirmingDeletePath === selectedFile.path ? (
                  <div className='flex items-center gap-1'>
                    <Button
                      type='button'
                      size='sm'
                      variant='primary'
                      onClick={() => void handleDeleteSelected()}
                      disabled={actionLoading}
                      data-testid='chat-workspace-confirm-delete-btn'
                      className='h-7 bg-red-600 px-2 text-xs text-white hover:bg-red-700'
                    >
                      {t('chat.workspace.confirmDelete')}
                    </Button>
                    <Button
                      type='button'
                      size='sm'
                      variant='ghost'
                      onClick={() => setConfirmingDeletePath(null)}
                      className='h-7 px-1.5 text-xs'
                    >
                      {t('common.cancel', 'Cancel')}
                    </Button>
                  </div>
                ) : (
                  <Button
                    type='button'
                    size='sm'
                    variant='ghost'
                    onClick={() => {
                      setRenamingOpen(false);
                      setConfirmingDeletePath(selectedFile.path);
                    }}
                    title={t('chat.workspace.deleteFile')}
                    aria-label={t('chat.workspace.deleteFile')}
                    className='h-7 px-2 text-xs text-ink-muted hover:text-red-600 dark:hover:text-red-400'
                  >
                    <Trash2 className='h-3 w-3' />
                  </Button>
                )}
              </div>
            )}
          </div>

          {/* Embedded Work Editor / Preview / Terminal / Git WorkspacePane */}
          <div className='min-h-0 flex-1 overflow-hidden'>
            <WorkspacePane
              key={workTaskId}
              task={normalizedTask}
              openFileRequest={openFileRequest}
              files={files}
              selectedFile={selectedFile}
              loadingFiles={loadingFiles}
              actionLoading={actionLoading}
              onLoadFiles={handleLoadFiles}
              onLoadFile={handleLoadFile}
              onClearSelectedFile={handleClearSelectedFile}
              onSaveFile={handleSaveFile}
              onStartPreview={handleStartPreview}
              onStopPreview={handleStopPreview}
              onDirtyChange={setDirty}
              terminal={capabilities?.terminal}
            />
          </div>

          {/* Quick Command Runner + Collapsible Stdout/Stderr Output */}
          <div className='shrink-0 border-t border-line bg-surface-subtle/50 p-2.5'>
            <form
              onSubmit={event => void handleRunCommand(event)}
              className='flex items-center gap-1.5'
            >
              <Terminal className='h-3.5 w-3.5 shrink-0 text-ink-subtle' />
              <input
                type='text'
                value={commandInput}
                onChange={e => setCommandInput(e.target.value)}
                placeholder={t('chat.workspace.commandPlaceholder')}
                aria-label={t('chat.workspace.commandPlaceholder')}
                data-testid='chat-workspace-command-input'
                disabled={!runtimeAvailable || runningCommand}
                dir='ltr'
                className='h-7 min-w-0 flex-1 rounded-md border border-line bg-surface px-2 font-mono text-xs text-ink placeholder:text-ink-subtle focus:border-primary-500 focus:outline-hidden disabled:opacity-60'
              />
              <Button
                type='submit'
                size='sm'
                variant='outline'
                data-testid='chat-workspace-command-run'
                disabled={
                  !runtimeAvailable || runningCommand || !commandInput.trim()
                }
                className='h-7 shrink-0 px-2.5 text-xs'
              >
                {runningCommand ? (
                  <Loader2 className='me-1 h-3 w-3 animate-spin' />
                ) : (
                  <Play className='me-1 h-3 w-3' />
                )}
                <span>{t('chat.workspace.runCommand')}</span>
              </Button>
            </form>

            {(commandResult || commandError) && (
              <div
                data-testid='chat-workspace-command-output'
                className='mt-2 rounded-lg border border-line bg-surface p-2 text-[11px]'
              >
                <div className='mb-1 flex items-center justify-between gap-2'>
                  <div className='flex items-center gap-1.5'>
                    {commandError ? (
                      <AlertCircle className='h-3 w-3 text-red-600 dark:text-red-400' />
                    ) : commandResult?.exitCode === 0 ? (
                      <CheckCircle2 className='h-3 w-3 text-emerald-600 dark:text-emerald-400' />
                    ) : (
                      <AlertCircle className='h-3 w-3 text-red-600 dark:text-red-400' />
                    )}
                    <span className='font-mono font-medium text-ink'>
                      {commandError
                        ? t('chat.workspace.commandFailed')
                        : t('chat.workspace.exitCode', {
                            code: commandResult?.exitCode ?? 1,
                          })}
                    </span>
                  </div>
                  <button
                    type='button'
                    onClick={() => {
                      setCommandResult(null);
                      setCommandError(null);
                    }}
                    className='text-ink-subtle hover:text-ink'
                    aria-label={t('chat.workspace.closeOutput')}
                  >
                    <X className='h-3 w-3' />
                  </button>
                </div>
                <pre
                  dir='ltr'
                  className='max-h-28 overflow-auto whitespace-pre-wrap break-words font-mono text-[11px] leading-relaxed text-ink-muted'
                >
                  {commandError
                    ? commandError
                    : commandResult?.output || t('chat.workspace.noOutput')}
                </pre>
              </div>
            )}
          </div>
        </div>
      )}
    </aside>
  );
};
