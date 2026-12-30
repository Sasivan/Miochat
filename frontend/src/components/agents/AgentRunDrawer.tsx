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

import React, { useEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import {
  AlertTriangle,
  CheckCircle2,
  Loader2,
  Play,
  RefreshCw,
  ShieldAlert,
  Square,
  XCircle,
} from 'lucide-react';
import {
  Button,
  ModalShell,
  modalFieldClass,
  modalLabelClass,
} from '@/components/ui';
import {
  agentsApi,
  type AgentRun,
  type AgentRunEvent,
  type AgentRunStep,
  type CustomAgent,
} from '@/utils/api';
import { formatDurationMs } from '@/utils/s6bHelpers';

interface AgentRunDrawerProps {
  agent: CustomAgent;
  initialRun?: AgentRun | null;
  onClose: () => void;
  onRunUpdated?: (run: AgentRun) => void;
}

const STATUS_STYLE: Record<AgentRun['status'], string> = {
  running: 'bg-blue-500/15 text-blue-700 dark:text-blue-300',
  awaiting_approval: 'bg-amber-500/15 text-amber-800 dark:text-amber-300',
  completed: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
  failed: 'bg-red-500/15 text-red-700 dark:text-red-300',
  cancelled: 'bg-zinc-500/15 text-zinc-700 dark:text-zinc-300',
};

export const AgentRunDrawer: React.FC<AgentRunDrawerProps> = ({
  agent,
  initialRun = null,
  onClose,
  onRunUpdated,
}) => {
  const [prompt, setPrompt] = useState(initialRun?.prompt ?? '');
  const [run, setRun] = useState<AgentRun | null>(initialRun);
  const [steps, setSteps] = useState<AgentRunStep[]>([]);
  const [events, setEvents] = useState<AgentRunEvent[]>([]);
  const [streamingOutput, setStreamingOutput] = useState('');
  const [isStreaming, setIsStreaming] = useState(false);
  const [busyAction, setBusyAction] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [approvalScope, setApprovalScope] = useState<
    'once' | 'session' | 'always'
  >('once');
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!initialRun) return;
    let active = true;
    agentsApi
      .getRun(initialRun.id)
      .then(res => {
        if (!active || !res.success || !res.data) return;
        setRun(res.data.run);
        setSteps(res.data.steps ?? []);
      })
      .catch(err => {
        if (!active) return;
        setErrorMessage(
          err instanceof Error ? err.message : 'Failed to load run details.'
        );
      });
    return () => {
      active = false;
    };
  }, [initialRun]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const handleLaunch = async (event: React.FormEvent) => {
    event.preventDefault();
    const trimmed = prompt.trim();
    if (!trimmed) {
      setErrorMessage('Enter a prompt to run this agent.');
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setErrorMessage(null);
    setEvents([]);
    setSteps([]);
    setStreamingOutput('');
    setIsStreaming(true);

    try {
      const summary = await agentsApi.runStream(agent.id, trimmed, {
        signal: controller.signal,
        onEvent: evt => {
          setEvents(prev => [...prev.slice(-99), evt]);
          if (evt.type === 'run_started') {
            setRun({
              id: evt.runId,
              agentId: evt.agentId,
              userId: '',
              status: 'running',
              prompt: trimmed,
              iterationCount: 0,
              stepCount: 0,
              createdAt: Date.now(),
              updatedAt: Date.now(),
            });
          } else if (evt.type === 'step') {
            setSteps(prev => {
              if (prev.some(item => item.id === evt.step.id)) return prev;
              return [...prev, evt.step];
            });
          } else if (evt.type === 'approval_required') {
            setRun(prev =>
              prev
                ? {
                    ...prev,
                    status: 'awaiting_approval',
                    pendingApproval: evt.pending,
                  }
                : prev
            );
          } else if (evt.type === 'token') {
            setStreamingOutput(prev => prev + evt.text);
          } else if (evt.type === 'run_completed') {
            setRun(prev =>
              prev
                ? {
                    ...prev,
                    status: evt.status,
                    ...(evt.finalOutput !== undefined
                      ? { finalOutput: evt.finalOutput }
                      : {}),
                  }
                : prev
            );
          } else if (evt.type === 'run_error') {
            setErrorMessage(evt.error);
          } else if (evt.type === 'summary') {
            setRun(evt.run);
            setSteps(evt.steps ?? []);
            onRunUpdated?.(evt.run);
          }
        },
      });

      if (summary) {
        setRun(summary.run);
        setSteps(summary.steps ?? []);
        onRunUpdated?.(summary.run);
      }
    } catch (err) {
      if (controller.signal.aborted) {
        toast('Stream stopped');
      } else {
        const message =
          err instanceof Error ? err.message : 'Agent execution stream failed.';
        setErrorMessage(message);
        toast.error(message);
      }
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
      }
      setIsStreaming(false);
    }
  };

  const handleRefresh = async () => {
    if (!run) return;
    setBusyAction(true);
    setErrorMessage(null);
    try {
      const res = await agentsApi.getRun(run.id);
      if (!res.success || !res.data) {
        throw new Error(res.error || 'Could not reconnect to run.');
      }
      setRun(res.data.run);
      setSteps(res.data.steps ?? []);
      onRunUpdated?.(res.data.run);
      toast.success('Run status refreshed');
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Failed to refresh run status.'
      );
    } finally {
      setBusyAction(false);
    }
  };

  const handleCancel = async () => {
    abortRef.current?.abort();
    if (!run) return;
    setBusyAction(true);
    try {
      const res = await agentsApi.cancelRun(run.id);
      if (res.success && res.data) {
        setRun(res.data);
        onRunUpdated?.(res.data);
        toast.success('Agent run cancelled');
      } else {
        toast.error(res.error || 'Failed to cancel run');
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to cancel run');
    } finally {
      setBusyAction(false);
    }
  };

  const handleApproval = async (approve: boolean) => {
    if (!run) return;
    setBusyAction(true);
    setErrorMessage(null);
    try {
      const res = await agentsApi.approveRun(run.id, approve, approvalScope);
      if (!res.success || !res.data) {
        throw new Error(res.error || 'Failed to resolve approval');
      }
      setRun(res.data.run);
      setSteps(res.data.steps ?? []);
      onRunUpdated?.(res.data.run);
      toast.success(approve ? 'Tool call approved' : 'Tool call denied');
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Failed to resolve approval';
      setErrorMessage(message);
      toast.error(message);
    } finally {
      setBusyAction(false);
    }
  };

  const finalText = run?.finalOutput || streamingOutput;

  return (
    <ModalShell
      titleId='agent-run-drawer-title'
      title={`Run Agent: ${agent.name}`}
      subtitle='Live SSE execution timeline with interactive approvals, cancellation, and reconnect.'
      onClose={onClose}
      widthClassName='max-w-3xl'
      testId='agent-run-drawer'
      footer={
        <>
          {run && (
            <Button
              type='button'
              variant='outline'
              size='sm'
              onClick={handleRefresh}
              disabled={busyAction || isStreaming}
              data-testid='agent-run-refresh'
            >
              <RefreshCw className='h-3.5 w-3.5' />
              Reconnect / Refresh
            </Button>
          )}
          {(isStreaming ||
            run?.status === 'running' ||
            run?.status === 'awaiting_approval') && (
            <Button
              type='button'
              variant='outline'
              size='sm'
              onClick={handleCancel}
              disabled={busyAction}
              data-testid='agent-run-cancel'
            >
              <Square className='h-3.5 w-3.5' />
              Cancel Run
            </Button>
          )}
          <Button type='button' variant='outline' size='sm' onClick={onClose}>
            Close
          </Button>
        </>
      }
    >
      <form onSubmit={handleLaunch} className='space-y-3'>
        <div>
          <label htmlFor='agent-run-prompt' className={modalLabelClass}>
            Task Prompt
          </label>
          <textarea
            id='agent-run-prompt'
            data-testid='agent-run-prompt-input'
            rows={3}
            value={prompt}
            onChange={e => setPrompt(e.target.value)}
            placeholder='Describe what you want this agent to accomplish...'
            className={modalFieldClass}
            disabled={isStreaming}
          />
        </div>
        <div className='flex flex-wrap items-center justify-between gap-2'>
          <span className='text-[11px] text-ink-muted'>
            Max steps: {agent.maxSteps} · Iterations: {agent.maxIterations} ·
            Permission: {agent.permissionMode}
          </span>
          <Button
            type='submit'
            size='sm'
            disabled={isStreaming || !agent.enabled}
            data-testid='agent-run-start-button'
          >
            {isStreaming ? (
              <Loader2 className='h-3.5 w-3.5 animate-spin' />
            ) : (
              <Play className='h-3.5 w-3.5' />
            )}
            {isStreaming ? 'Running...' : 'Launch Run'}
          </Button>
        </div>
      </form>

      {errorMessage && (
        <div
          role='alert'
          className='flex items-start gap-2 rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-700 dark:text-red-300'
        >
          <AlertTriangle className='mt-0.5 h-4 w-4 shrink-0' />
          <span>{errorMessage}</span>
        </div>
      )}

      {run && (
        <div className='space-y-3 border-t border-line pt-4'>
          <div className='flex flex-wrap items-center gap-2'>
            <span
              data-testid='agent-run-status'
              className={`rounded-md px-2 py-0.5 text-[11px] font-medium uppercase tracking-wide ${STATUS_STYLE[run.status]}`}
            >
              {run.status.replace('_', ' ')}
            </span>
            <span className='font-mono text-[11px] text-ink-muted'>
              Run ID: {run.id}
            </span>
            <span className='ms-auto text-[11px] text-ink-muted'>
              {run.iterationCount} iter · {run.stepCount} steps
            </span>
          </div>

          {run.status === 'awaiting_approval' && run.pendingApproval && (
            <div
              data-testid='agent-approval-panel'
              className='space-y-3 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3.5'
            >
              <div className='flex items-center gap-2 text-xs font-medium text-amber-900 dark:text-amber-200'>
                <ShieldAlert className='h-4 w-4 shrink-0' />
                <span>
                  Approval required to run{' '}
                  <code className='font-mono'>
                    {run.pendingApproval.toolName}
                  </code>
                </span>
              </div>
              <p className='text-xs text-ink-muted'>
                {run.pendingApproval.reason} (tier:{' '}
                {run.pendingApproval.permissionTier})
              </p>
              <pre className='max-h-36 overflow-auto rounded-lg border border-line bg-surface-raised p-2 font-mono text-[11px] text-ink'>
                {JSON.stringify(run.pendingApproval.arguments, null, 2)}
              </pre>
              <div className='flex flex-wrap items-center gap-2'>
                <select
                  aria-label='Approval scope'
                  value={approvalScope}
                  onChange={e =>
                    setApprovalScope(
                      e.target.value as 'once' | 'session' | 'always'
                    )
                  }
                  className='rounded-lg border border-line bg-surface-raised px-2 py-1 text-xs text-ink'
                >
                  <option value='once'>Approve once</option>
                  <option value='session'>Approve for session</option>
                  <option value='always'>Standing approval</option>
                </select>
                <Button
                  type='button'
                  size='sm'
                  disabled={busyAction}
                  onClick={() => handleApproval(true)}
                  data-testid='agent-approve-button'
                >
                  <CheckCircle2 className='h-3.5 w-3.5' />
                  Approve
                </Button>
                <Button
                  type='button'
                  variant='outline'
                  size='sm'
                  disabled={busyAction}
                  onClick={() => handleApproval(false)}
                  data-testid='agent-deny-button'
                >
                  <XCircle className='h-3.5 w-3.5' />
                  Deny
                </Button>
              </div>
            </div>
          )}

          <div>
            <div className={modalLabelClass}>
              Execution Steps ({steps.length})
            </div>
            {steps.length === 0 ? (
              <p className='text-xs text-ink-muted'>
                {isStreaming
                  ? 'Waiting for execution events...'
                  : 'No execution steps recorded yet.'}
              </p>
            ) : (
              <div className='max-h-60 space-y-2 overflow-y-auto rounded-xl border border-line bg-surface-raised p-2.5'>
                {steps.map(step => (
                  <div
                    key={step.id}
                    data-testid='agent-run-step'
                    className='rounded-lg border border-line bg-canvas p-2.5 text-xs'
                  >
                    <div className='flex flex-wrap items-center gap-2'>
                      <span className='font-mono text-[10px] uppercase text-ink-muted'>
                        #{step.stepIndex + 1} · {step.kind}
                      </span>
                      {step.toolName && (
                        <code className='rounded bg-interactive-hover px-1.5 py-0.5 font-mono text-[10px] text-ink'>
                          {step.toolName}
                        </code>
                      )}
                      <span className='text-[10px] font-medium uppercase text-ink-muted'>
                        {step.status}
                      </span>
                      <span className='ms-auto text-[10px] text-ink-muted'>
                        {formatDurationMs(step.durationMs)}
                      </span>
                    </div>
                    <p className='mt-1 text-ink'>{step.summary}</p>
                    {step.output && (
                      <pre className='mt-1.5 max-h-32 overflow-auto rounded-md border border-line bg-surface-raised p-2 font-mono text-[11px] whitespace-pre-wrap text-ink-muted'>
                        {step.output}
                      </pre>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {finalText && (
            <div>
              <div className={modalLabelClass}>Output</div>
              <pre
                data-testid='agent-run-output'
                className='max-h-56 overflow-auto rounded-xl border border-line bg-surface-raised p-3 font-mono text-xs whitespace-pre-wrap text-ink'
              >
                {finalText}
              </pre>
            </div>
          )}

          {events.length > 0 && (
            <details className='text-xs'>
              <summary className='cursor-pointer text-ink-muted hover:text-ink'>
                Raw SSE Event Log ({events.length})
              </summary>
              <pre className='mt-2 max-h-36 overflow-auto rounded-lg border border-line bg-surface-raised p-2 font-mono text-[10px] text-ink-muted'>
                {events.map(e => JSON.stringify(e)).join('\n')}
              </pre>
            </details>
          )}
        </div>
      )}
    </ModalShell>
  );
};
