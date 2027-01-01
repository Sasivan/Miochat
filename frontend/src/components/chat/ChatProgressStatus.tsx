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

import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  ExternalLink,
  FolderCode,
  GitBranch,
  Loader2,
  RefreshCw,
} from 'lucide-react';
import type { SupervisorExecutionView } from '@/utils/api/fusionApi';
import { cn } from '@/utils';

interface ChatProgressStatusProps {
  phase?: string;
  summary?: string;
  execution?: SupervisorExecutionView | null;
  error?: string | null;
  onRetry?: () => void;
  onCancel?: () => void;
}

const PHASE_LABEL_KEYS: Record<string, string> = {
  draft: 'chat.workspaceInline.phaseDraft',
  submitted: 'chat.workspaceInline.phaseSubmitted',
  queued: 'chat.workspaceInline.phaseQueued',
  inspecting_attachments: 'chat.workspaceInline.phaseAttachments',
  planning: 'chat.workspaceInline.phasePlanning',
  selecting_model: 'chat.workspaceInline.phaseSelectingModel',
  creating_files: 'chat.workspaceInline.phaseCreatingFiles',
  installing_dependencies: 'chat.workspaceInline.phaseInstallingDeps',
  executing: 'chat.workspaceInline.phaseRunning',
  streaming: 'chat.workspaceInline.phaseStreaming',
  reviewing: 'chat.workspaceInline.phaseReviewing',
  correction_requested: 'chat.workspaceInline.phaseRefining',
  retrying_failover: 'chat.workspaceInline.phaseFailover',
  integrating: 'chat.workspaceInline.phaseIntegrating',
  verifying: 'chat.workspaceInline.phaseVerifying',
  completed: 'chat.workspaceInline.phaseCompleted',
  partial_completed: 'chat.workspaceInline.phasePartial',
  failed: 'chat.workspaceInline.phaseFailed',
  cancelled: 'chat.workspaceInline.phaseCancelled',
};

function statusTone(status: string): string {
  if (status === 'completed' || status === 'verified') {
    return 'text-emerald-700 dark:text-emerald-300 border-emerald-500/30 bg-emerald-50/70 dark:bg-emerald-950/30';
  }
  if (status === 'failed' || status === 'conflicts_detected') {
    return 'text-red-700 dark:text-red-300 border-red-500/30 bg-red-50/70 dark:bg-red-950/30';
  }
  if (
    status === 'cancelled' ||
    status === 'partial_completed' ||
    status === 'partial_with_gaps' ||
    status === 'retrying_failover'
  ) {
    return 'text-amber-700 dark:text-amber-300 border-amber-500/30 bg-amber-50/70 dark:bg-amber-950/30';
  }
  return 'text-ink-muted border-line bg-surface-subtle';
}

export const ChatProgressStatus: React.FC<ChatProgressStatusProps> = ({
  phase,
  summary,
  execution,
  error,
  onRetry,
  onCancel,
}) => {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);

  if (!phase && !execution && !error) return null;

  const activePhase = execution?.status ?? phase ?? 'executing';
  const isActive =
    !error &&
    [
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
    ].includes(activePhase);
  const label = PHASE_LABEL_KEYS[activePhase]
    ? t(PHASE_LABEL_KEYS[activePhase])
    : activePhase;
  const hasWorkspace = Boolean(execution?.workspace?.workTaskId);
  const previewUrl =
    typeof execution?.workspace?.previewUrl === 'string' &&
    execution.workspace.previewUrl.length > 0
      ? execution.workspace.previewUrl
      : null;

  const minStart: number | null =
    execution?.workers.reduce<number | null>((min, w) => {
      if (w.startedAtMs === null) return min;
      return min === null ? w.startedAtMs : Math.min(min, w.startedAtMs);
    }, null) ?? null;
  const maxFinish: number | null =
    execution?.workers.reduce<number | null>((max, w) => {
      if (w.finishedAtMs === null) return max;
      return max === null ? w.finishedAtMs : Math.max(max, w.finishedAtMs);
    }, null) ?? null;
  const totalSpanMs =
    minStart !== null && maxFinish !== null
      ? Math.max(1, maxFinish - minStart)
      : 1;

  return (
    <div
      data-testid='chat-inline-execution-status'
      className='my-2 rounded-xl border border-line bg-surface-subtle/70 text-xs dark:border-white/10 dark:bg-dark-100/80'
    >
      <div className='flex items-center justify-between gap-2 px-3 py-2'>
        <button
          type='button'
          onClick={() => setExpanded(prev => !prev)}
          className='flex min-w-0 flex-1 items-center gap-2 text-start focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary-500'
          aria-expanded={expanded}
        >
          {error ? (
            <AlertTriangle className='h-3.5 w-3.5 shrink-0 text-red-600 dark:text-red-400' />
          ) : isActive ? (
            <Loader2 className='h-3.5 w-3.5 shrink-0 animate-spin text-primary-600 dark:text-primary-400' />
          ) : (
            <CheckCircle2 className='h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400' />
          )}
          <span className='shrink-0 font-medium text-ink'>{label}</span>
          {(summary || execution?.planSummary || error) && (
            <span className='truncate text-ink-muted'>
              {error ?? summary ?? execution?.planSummary}
            </span>
          )}
          {execution?.supervisorBackupActivated && (
            <span className='shrink-0 text-[10px] font-medium text-amber-700 dark:text-amber-300'>
              · {t('chat.workspaceInline.backupSupervisor')}
            </span>
          )}
          {expanded ? (
            <ChevronDown className='ms-auto h-3.5 w-3.5 shrink-0 text-ink-muted' />
          ) : (
            <ChevronRight className='ms-auto h-3.5 w-3.5 shrink-0 text-ink-muted' />
          )}
        </button>

        <div className='flex shrink-0 items-center gap-1.5'>
          {previewUrl && (
            <a
              href={previewUrl}
              target='_blank'
              rel='noopener noreferrer'
              className='inline-flex items-center gap-1 rounded-md border border-emerald-500/35 bg-emerald-500/10 px-2 py-0.5 text-[10.5px] font-medium text-emerald-700 hover:bg-emerald-500/20 dark:text-emerald-300'
            >
              <ExternalLink className='h-3 w-3' aria-hidden='true' />
              {t('chat.workspaceInline.preview')}
            </a>
          )}
          {hasWorkspace && (
            <button
              type='button'
              data-testid='execution-open-project-button'
              onClick={() =>
                window.dispatchEvent(
                  new CustomEvent('libre:open-chat-workspace')
                )
              }
              className='inline-flex items-center gap-1 rounded-md border border-line bg-surface px-2 py-0.5 text-[10.5px] font-medium text-ink hover:bg-interactive-hover dark:border-white/10 dark:bg-dark-200'
            >
              <FolderCode className='h-3 w-3' aria-hidden='true' />
              {t('chat.workspaceInline.openProject')}
            </button>
          )}
          {onCancel && isActive && (
            <button
              type='button'
              onClick={onCancel}
              className='inline-flex items-center gap-1 rounded-md border border-red-500/30 bg-surface px-2 py-0.5 text-[10.5px] font-medium text-red-700 hover:bg-red-50/70 dark:bg-dark-200 dark:text-red-300'
            >
              {t('chat.workspaceInline.stop')}
            </button>
          )}
          {onRetry && error && (
            <button
              type='button'
              onClick={onRetry}
              className='inline-flex items-center gap-1 rounded-md border border-line bg-surface px-2 py-0.5 text-[10.5px] font-medium text-ink hover:bg-interactive-hover dark:bg-dark-200'
            >
              <RefreshCw className='h-3 w-3' />
              {t('chat.workspaceInline.retry')}
            </button>
          )}
        </div>
      </div>

      {expanded && execution && (
        <div className='space-y-3 border-t border-line px-3 py-2.5 dark:border-white/10'>
          <div className='flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-ink-muted'>
            <span>
              Mode:{' '}
              <strong className='text-ink'>
                {execution.mode === 'decision_supervisor'
                  ? 'Decision Supervisor'
                  : 'Fusion Parallel'}
              </strong>
            </span>
            <span>
              Supervisor:{' '}
              <strong className='text-ink'>
                {execution.supervisorActualKey ??
                  execution.supervisorPrimaryKey ??
                  'none'}
              </strong>
              {execution.supervisorBackupStatus ===
                'single_model_no_backup' && (
                <span className='ml-1 text-amber-700 dark:text-amber-300'>
                  (no backup available)
                </span>
              )}
            </span>
            {execution.correctionCyclesCompleted > 0 && (
              <span>Corrections: {execution.correctionCyclesCompleted}</span>
            )}
            <span>{execution.stoppingReason}</span>
          </div>

          {execution.workers.length > 0 && (
            <div className='space-y-1.5'>
              <div className='flex items-center gap-1.5 text-[11px] font-medium text-ink'>
                <GitBranch className='h-3 w-3' />
                Subtasks ({execution.workers.length})
              </div>
              {execution.workers.map(w => {
                const offsetPct =
                  minStart !== null && w.startedAtMs !== null
                    ? ((w.startedAtMs - minStart) / totalSpanMs) * 100
                    : 0;
                const widthPct =
                  w.startedAtMs !== null && w.finishedAtMs !== null
                    ? Math.max(
                        4,
                        ((w.finishedAtMs - w.startedAtMs) / totalSpanMs) * 100
                      )
                    : 0;
                return (
                  <div
                    key={w.taskId}
                    className='rounded border border-line bg-surface p-2'
                  >
                    <div className='flex flex-wrap items-center justify-between gap-2'>
                      <span className='font-medium text-ink'>{w.title}</span>
                      <div className='flex items-center gap-1.5'>
                        {w.backupActivated && (
                          <span className='rounded border border-amber-500/30 bg-amber-50/70 px-1.5 py-0.5 text-[10px] text-amber-800 dark:bg-amber-950/30 dark:text-amber-200'>
                            Backup active
                          </span>
                        )}
                        {w.untrustedInjectionSuspected && (
                          <span
                            title={`Flagged untrusted patterns: ${(w.untrustedFlags ?? []).join(', ')}`}
                            className='rounded border border-red-500/30 bg-red-50/70 px-1.5 py-0.5 text-[10px] text-red-700 dark:bg-red-950/30 dark:text-red-300'
                          >
                            Untrusted flagged
                          </span>
                        )}
                        <span
                          className={cn(
                            'rounded border px-1.5 py-0.5 text-[10px] font-medium',
                            statusTone(w.status)
                          )}
                        >
                          {w.status}
                        </span>
                      </div>
                    </div>
                    <div className='mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-ink-muted'>
                      <span>
                        Model:{' '}
                        {w.actualDeploymentKey ??
                          w.selectedDeploymentKey ??
                          'unassigned'}
                      </span>
                      {w.latencyMs !== null && (
                        <span className='inline-flex items-center gap-1'>
                          <Clock className='h-2.5 w-2.5' />
                          {w.latencyMs}ms
                        </span>
                      )}
                    </div>
                    {widthPct > 0 && (
                      <svg
                        className='mt-1.5 h-1.5 w-full overflow-hidden rounded bg-surface-subtle'
                        role='img'
                        aria-label={`${w.title} timeline`}
                      >
                        <rect
                          x={`${Math.min(offsetPct, 96)}%`}
                          y='0'
                          width={`${Math.min(widthPct, 100 - Math.min(offsetPct, 96))}%`}
                          height='100%'
                          rx='3'
                          className='fill-primary-500/80'
                        />
                      </svg>
                    )}
                    {w.summary && (
                      <p className='mt-1 text-[11px] text-ink-muted'>
                        {w.summary}
                      </p>
                    )}
                    {w.errors.length > 0 && (
                      <p className='mt-1 text-[11px] text-red-600 dark:text-red-400'>
                        {w.errors.join(' | ')}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {execution.integration && (
            <div className='space-y-1 rounded border border-line bg-surface p-2 text-[11px]'>
              <div className='flex items-center justify-between'>
                <span className='font-medium text-ink'>Verification</span>
                <span
                  className={cn(
                    'rounded border px-1.5 py-0.5 text-[10px] font-medium',
                    statusTone(execution.integration.verificationOutcome)
                  )}
                >
                  {execution.integration.verificationOutcome}
                </span>
              </div>
              {execution.integration.contradictions.length > 0 && (
                <p className='text-red-600 dark:text-red-400'>
                  Contradictions:{' '}
                  {execution.integration.contradictions.join('; ')}
                </p>
              )}
              {execution.integration.missingSubtasks.length > 0 && (
                <p className='text-amber-700 dark:text-amber-300'>
                  Missing/incomplete:{' '}
                  {execution.integration.missingSubtasks.join(', ')}
                </p>
              )}
              {execution.integration.verificationNotes.map((note, idx) => (
                <p key={idx} className='text-ink-muted'>
                  {note}
                </p>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
