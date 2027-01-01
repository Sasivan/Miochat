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

import React, { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Circle,
  Clock,
  ExternalLink,
  FolderCode,
  Loader2,
  PanelRightOpen,
  RefreshCw,
  SkipForward,
} from 'lucide-react';
import type { ChatSession, ChatToolCall, ToolActivity } from '@/types';
import type { ChatWorkspaceSnapshot } from '@/utils/api';
import type { SupervisorExecutionView } from '@/utils/api/fusionApi';
import { cn } from '@/utils';
import {
  buildInsightActivity,
  isActivePhase,
  type InsightWorkflowStep,
  type StepStatus,
  type WorkflowMode,
} from './insightActivity';

export interface ChatProgressStatusProps {
  session?: ChatSession | null;
  modeHint?: WorkflowMode;
  phase?: string;
  summary?: string;
  isStreaming?: boolean;
  streamingThinking?: string;
  execution?: SupervisorExecutionView | null;
  toolActivities?: ToolActivity[];
  activeToolCalls?: ChatToolCall[];
  workspaceSnapshot?: ChatWorkspaceSnapshot | null;
  error?: string | null;
  /** Request start timestamp (ms) used for live ticking elapsed timer. */
  startedAtMs?: number | null;
  /** Render compactly inside an assistant message rather than as a full-width strip. */
  inline?: boolean;
  onRetry?: () => void;
  onCancel?: () => void;
  onOpenInsight?: () => void;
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

function StepIcon({ status }: { status: StepStatus }) {
  switch (status) {
    case 'completed':
      return (
        <CheckCircle2 className='h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400' />
      );
    case 'active':
      return (
        <Loader2 className='h-3.5 w-3.5 shrink-0 animate-spin text-primary-600 dark:text-primary-400' />
      );
    case 'failed':
      return (
        <AlertTriangle className='h-3.5 w-3.5 shrink-0 text-red-600 dark:text-red-400' />
      );
    case 'warning':
      return (
        <AlertTriangle className='h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400' />
      );
    case 'skipped':
      return <SkipForward className='h-3.5 w-3.5 shrink-0 text-ink-subtle' />;
    default:
      return <Circle className='h-3 w-3 shrink-0 text-ink-subtle/70' />;
  }
}

export const ChatProgressStatus: React.FC<ChatProgressStatusProps> = ({
  session,
  modeHint,
  phase,
  summary,
  isStreaming,
  streamingThinking,
  execution,
  toolActivities,
  activeToolCalls,
  workspaceSnapshot,
  error,
  startedAtMs,
  inline = false,
  onRetry,
  onCancel,
  onOpenInsight,
}) => {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  const [expandedProposers, setExpandedProposers] = useState<
    Record<string, boolean>
  >({});
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  const activeNow =
    Boolean(isStreaming) ||
    (!error && isActivePhase(execution?.status ?? phase));

  // Tick elapsed timer only while request is actively running; freeze on finish.
  useEffect(() => {
    if (!activeNow) return;
    const id = window.setInterval(() => {
      setNowMs(Date.now());
    }, 500);
    return () => {
      window.clearInterval(id);
    };
  }, [activeNow]);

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
      startedAtMs,
      nowMs,
    ]
  );

  if (!phase && !execution && !error && !isStreaming) return null;

  const modeLabel =
    activity.mode === 'fusion'
      ? t('chat.insight.modes.fusion')
      : activity.mode === 'decision'
        ? t('chat.insight.modes.decision')
        : activity.mode === 'auto'
          ? t('chat.insight.modes.auto')
          : t('chat.insight.modes.direct');

  const phaseLabel = PHASE_LABEL_KEYS[activity.activePhase]
    ? t(PHASE_LABEL_KEYS[activity.activePhase])
    : activity.activePhase;

  const toggleProposer = (id: string) => {
    setExpandedProposers(prev => ({ ...prev, [id]: !prev[id] }));
  };

  const renderStepRow = (step: InsightWorkflowStep) => {
    const label = step.titleKey.startsWith('chat.')
      ? t(step.titleKey)
      : step.titleKey;
    return (
      <div
        key={step.id}
        className='flex items-start gap-2 border-b border-line/60 py-1.5 last:border-b-0'
      >
        <div className='mt-0.5'>
          <StepIcon status={step.status} />
        </div>
        <div className='min-w-0 flex-1'>
          <div className='flex flex-wrap items-center justify-between gap-2'>
            <span
              className={cn(
                'text-[11px] font-medium',
                step.status === 'skipped' ? 'text-ink-subtle' : 'text-ink'
              )}
            >
              {label}
            </span>
            {step.summary && (
              <span className='max-w-[55%] truncate text-[10.5px] text-ink-muted'>
                {step.summary}
              </span>
            )}
          </div>
          {step.details.length > 0 && (
            <ul className='mt-0.5 space-y-0.5 text-[10.5px] text-ink-muted'>
              {step.details.slice(0, 3).map((detail, idx) => (
                <li key={idx} className='truncate'>
                  {detail}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    );
  };

  const openInsight = () =>
    onOpenInsight
      ? onOpenInsight()
      : window.dispatchEvent(new CustomEvent('libre:open-insight'));

  // Ordinary chat shows a single ultra-compact expandable activity toggle
  // inside the assistant response (no coding, setup, or workspace stages).
  if (activity.isOrdinaryChat && !error) {
    return (
      <div
        data-testid='chat-inline-execution-status'
        data-mode={activity.mode}
        data-ordinary-chat='true'
        data-inline={String(inline)}
        className={cn(
          'text-[11.5px] text-ink-muted',
          inline
            ? 'mb-2 inline-flex max-w-full flex-col rounded-lg border border-line/70 bg-surface-subtle/50 dark:border-white/10 dark:bg-dark-200/40'
            : 'my-1.5 rounded-lg border border-line/70 bg-surface-subtle/40 px-2 py-1'
        )}
      >
        <button
          type='button'
          data-testid='chat-inline-activity-toggle'
          onClick={() => setExpanded(prev => !prev)}
          aria-expanded={expanded}
          className='flex min-w-0 items-center gap-1.5 rounded-lg px-2 py-1 text-start transition-colors hover:bg-interactive-hover/70 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary-500'
        >
          <StepIcon status={activity.status} />
          <span className='shrink-0 rounded border border-line/80 bg-surface px-1.5 py-0.5 text-[10px] font-medium text-ink-muted dark:border-white/10 dark:bg-dark-100'>
            {modeLabel}
          </span>
          <span className='shrink-0 font-medium text-ink'>
            {activity.thinkingSummary.active
              ? t('chat.insight.thinkingActive')
              : phaseLabel}
          </span>
          {activity.actualModel && (
            <span className='hidden max-w-[160px] truncate font-mono text-[10px] text-ink-subtle sm:inline'>
              {activity.actualModel}
            </span>
          )}
          {activity.elapsedLabel && (
            <span
              data-testid='chat-inline-elapsed'
              className='inline-flex shrink-0 items-center gap-0.5 text-[10px] tabular-nums text-ink-subtle'
            >
              <Clock className='h-2.5 w-2.5' aria-hidden='true' />
              {activity.elapsedLabel}
            </span>
          )}
          {expanded ? (
            <ChevronDown className='ms-1 h-3 w-3 shrink-0 text-ink-subtle' />
          ) : (
            <ChevronRight className='ms-1 h-3 w-3 shrink-0 text-ink-subtle' />
          )}
        </button>

        {expanded && (
          <div className='space-y-1.5 border-t border-line/60 px-2.5 py-2 text-[11px] text-ink-muted'>
            <p>{t('chat.insight.ordinaryChatHint')}</p>
            {activity.requestId && (
              <p className='font-mono text-[10px] text-ink-subtle'>
                {t('chat.insight.labels.requestId')}: {activity.requestId}
              </p>
            )}
            <div className='flex flex-wrap items-center gap-x-3 gap-y-1 text-[10.5px]'>
              <span>
                {t('chat.insight.labels.actualModel')}:{' '}
                <strong className='font-mono text-ink'>
                  {activity.actualModel ?? t('chat.insight.none')}
                </strong>
              </span>
              {activity.ttftMs !== null && (
                <span>
                  {t('chat.insight.labels.ttft')}:{' '}
                  <strong className='tabular-nums text-ink'>
                    {activity.ttftMs}ms
                  </strong>
                </span>
              )}
              {activity.usageSummary && (
                <span>
                  {t('chat.insight.labels.usage')}:{' '}
                  <strong className='text-ink'>
                    {activity.usageSummary.thresholdLabel}
                  </strong>
                </span>
              )}
            </div>
            <div className='flex items-center justify-end pt-0.5'>
              <button
                type='button'
                onClick={openInsight}
                className='inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10.5px] text-primary-600 hover:bg-primary-500/10 dark:text-primary-400'
              >
                <PanelRightOpen className='h-3 w-3' aria-hidden='true' />
                <span>{t('chat.insight.tabs.insight')}</span>
              </button>
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <div
      data-testid='chat-inline-execution-status'
      data-mode={activity.mode}
      data-ordinary-chat={String(activity.isOrdinaryChat)}
      data-inline={String(inline)}
      className={cn(
        'text-xs',
        inline
          ? 'mb-2.5 rounded-xl border border-line/80 bg-surface-subtle/45 dark:border-white/10 dark:bg-dark-200/35'
          : 'my-2 rounded-xl border border-line/80 bg-surface-subtle/40 dark:border-white/10'
      )}
    >
      <div className='flex items-center justify-between gap-2 px-2.5 py-1.5'>
        <button
          type='button'
          data-testid='chat-inline-activity-toggle'
          onClick={() => setExpanded(prev => !prev)}
          className='flex min-w-0 flex-1 items-center gap-1.5 text-start focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary-500'
          aria-expanded={expanded}
        >
          <StepIcon status={activity.status} />
          <span className='shrink-0 rounded border border-primary-500/25 bg-primary-500/10 px-1.5 py-0.5 text-[10px] font-medium text-primary-700 dark:border-primary-400/30 dark:text-primary-300'>
            {modeLabel}
          </span>
          <span className='shrink-0 font-medium text-ink'>{phaseLabel}</span>
          {(summary || execution?.planSummary || error) && (
            <span className='truncate text-[11px] text-ink-muted'>
              {error ?? summary ?? execution?.planSummary}
            </span>
          )}
          {activity.backupActivated && (
            <span className='shrink-0 text-[10px] font-medium text-amber-700 dark:text-amber-300'>
              · {t('chat.workspaceInline.backupSupervisor')}
            </span>
          )}
          {activity.elapsedLabel && (
            <span
              data-testid='chat-inline-elapsed'
              className='hidden shrink-0 items-center gap-0.5 text-[10px] tabular-nums text-ink-subtle sm:inline-flex'
            >
              <Clock className='h-2.5 w-2.5' aria-hidden='true' />
              {activity.elapsedLabel}
            </span>
          )}
          {expanded ? (
            <ChevronDown className='ms-auto h-3.5 w-3.5 shrink-0 text-ink-muted' />
          ) : (
            <ChevronRight className='ms-auto h-3.5 w-3.5 shrink-0 text-ink-muted' />
          )}
        </button>

        <div className='flex shrink-0 items-center gap-1'>
          {activity.previewUrl && (
            <a
              href={activity.previewUrl}
              target='_blank'
              rel='noopener noreferrer'
              className='inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10.5px] font-medium text-emerald-700 hover:bg-emerald-500/10 dark:text-emerald-300'
            >
              <ExternalLink className='h-3 w-3' aria-hidden='true' />
              <span>{t('chat.workspaceInline.preview')}</span>
            </a>
          )}
          {activity.hasWorkspaceActivity && (
            <button
              type='button'
              data-testid='execution-open-project-button'
              onClick={() =>
                window.dispatchEvent(
                  new CustomEvent('libre:open-chat-workspace')
                )
              }
              className='inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10.5px] font-medium text-ink-muted hover:bg-interactive-hover hover:text-ink'
            >
              <FolderCode className='h-3 w-3' aria-hidden='true' />
              <span>{t('chat.workspaceInline.openProject')}</span>
            </button>
          )}
          <button
            type='button'
            onClick={openInsight}
            className='inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10.5px] font-medium text-ink-muted hover:bg-interactive-hover hover:text-ink'
            title={t('chat.insight.tabs.insight')}
          >
            <PanelRightOpen className='h-3 w-3' aria-hidden='true' />
            <span className='hidden sm:inline'>
              {t('chat.insight.tabs.insight')}
            </span>
          </button>
          {onCancel && activity.isActive && (
            <button
              type='button'
              onClick={onCancel}
              className='rounded px-1.5 py-0.5 text-[10.5px] font-medium text-red-700 hover:bg-red-500/10 dark:text-red-300'
            >
              {t('chat.workspaceInline.stop')}
            </button>
          )}
          {onRetry && error && (
            <button
              type='button'
              onClick={onRetry}
              className='inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10.5px] font-medium text-ink hover:bg-interactive-hover'
            >
              <RefreshCw className='h-3 w-3' />
              {t('chat.workspaceInline.retry')}
            </button>
          )}
        </div>
      </div>

      {expanded && (
        <div className='border-t border-line/70 px-3 py-2'>
          {(activity.requestId ||
            activity.actualModel ||
            activity.usageSummary ||
            activity.ttftMs !== null) && (
            <div className='mb-2 flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line/50 pb-1.5 text-[10px] text-ink-muted'>
              {activity.actualModel && (
                <span>
                  {t('chat.insight.labels.actualModel')}:{' '}
                  <strong className='font-mono text-ink'>
                    {activity.actualModel}
                  </strong>
                </span>
              )}
              {activity.selectedModel &&
                activity.selectedModel !== activity.actualModel && (
                  <span>
                    {t('chat.insight.labels.selectedModel')}:{' '}
                    <strong className='font-mono text-ink'>
                      {activity.selectedModel}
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
                <span>
                  {t('chat.insight.labels.usage')}:{' '}
                  <strong className='text-ink'>
                    {activity.usageSummary.thresholdLabel}
                  </strong>
                </span>
              )}
              {activity.requestId && (
                <span className='font-mono text-ink-subtle'>
                  {t('chat.insight.labels.requestId')}: {activity.requestId}
                </span>
              )}
            </div>
          )}

          <div>
            {activity.steps
              .filter(step => step.status !== 'skipped')
              .map(renderStepRow)}
          </div>

          {activity.mode === 'fusion' &&
            activity.synthesisStatus === 'failed' && (
              <p className='mt-2 rounded-md border border-amber-500/30 bg-amber-500/10 px-2 py-1 text-[10.5px] text-amber-800 dark:text-amber-200'>
                {t('chat.insight.synthesisPartialDisclosure')}
              </p>
            )}

          {activity.mode === 'fusion' && activity.proposers.length > 0 && (
            <div className='mt-2 border-t border-line/70 pt-2'>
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
                    className='border-b border-line/50 py-1 last:border-b-0'
                  >
                    <button
                      type='button'
                      onClick={() => toggleProposer(proposer.id)}
                      aria-expanded={isOpen}
                      className='flex w-full items-center gap-2 text-start text-[11px] hover:text-ink'
                    >
                      <StepIcon status={proposer.status} />
                      <span className='min-w-0 flex-1 truncate font-medium text-ink'>
                        {proposer.titleKey}
                      </span>
                      {proposer.deploymentKey && (
                        <span className='truncate font-mono text-[10px] text-ink-subtle'>
                          {proposer.deploymentKey}
                        </span>
                      )}
                      {proposer.latencyMs !== null &&
                        proposer.latencyMs !== undefined && (
                          <span className='shrink-0 text-[10px] tabular-nums text-ink-subtle'>
                            {proposer.latencyMs}ms
                          </span>
                        )}
                      {isOpen ? (
                        <ChevronDown className='h-3 w-3 shrink-0 text-ink-muted' />
                      ) : (
                        <ChevronRight className='h-3 w-3 shrink-0 text-ink-muted' />
                      )}
                    </button>
                    {isOpen && proposer.details.length > 0 && (
                      <ul className='mt-1 space-y-0.5 ps-5 text-[10.5px] text-ink-muted'>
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
    </div>
  );
};
