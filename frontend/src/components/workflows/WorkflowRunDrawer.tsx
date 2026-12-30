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

import React, { useCallback, useEffect, useId, useState } from 'react';
import toast from 'react-hot-toast';
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  Clock,
  GitBranch,
  Play,
  RefreshCw,
  ShieldAlert,
  Square,
  Wrench,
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
  workflowsApi,
  type AgentRun,
  type AgentRunStep,
  type ToolApprovalScope,
  type Workflow,
  type WorkflowRun,
} from '@/utils/api';
import { formatDurationMs } from '@/utils/s6bHelpers';
import {
  formatWorkflowStatusLabel,
  parseJsonObjectField,
} from '@/utils/s6cWorkflowHelpers';

interface WorkflowRunDrawerProps {
  workflow: Workflow;
  initialRun?: WorkflowRun | null;
  onClose: () => void;
  onRunUpdated?: (run: WorkflowRun) => void;
}

export const WorkflowRunDrawer: React.FC<WorkflowRunDrawerProps> = ({
  workflow,
  initialRun = null,
  onClose,
  onRunUpdated,
}) => {
  const titleId = useId();
  const [run, setRun] = useState<WorkflowRun | null>(initialRun);
  const [inputJson, setInputJson] = useState(
    initialRun
      ? JSON.stringify(initialRun.input ?? {}, null, 2)
      : '{\n  "prompt": ""\n}'
  );
  const [varsJson, setVarsJson] = useState(
    initialRun ? JSON.stringify(initialRun.variables ?? {}, null, 2) : '{}'
  );
  const [starting, setStarting] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const [approvalScope, setApprovalScope] = useState<ToolApprovalScope>('once');
  const [nestedAgentRun, setNestedAgentRun] = useState<{
    run: AgentRun;
    steps: AgentRunStep[];
  } | null>(null);
  const [loadingNested, setLoadingNested] = useState(false);

  const updateRun = useCallback(
    (next: WorkflowRun) => {
      setRun(next);
      onRunUpdated?.(next);
    },
    [onRunUpdated]
  );

  // Poll live status while execution is running
  useEffect(() => {
    if (!run || run.status !== 'running') return;
    let active = true;
    const timer = window.setInterval(() => {
      void workflowsApi
        .getRun(run.id)
        .then(res => {
          if (active && res.success && res.data) {
            updateRun(res.data);
          }
        })
        .catch(() => {
          // Transient poll errors surface on manual refresh
        });
    }, 1500);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [run, updateRun]);

  const handleStart = async (event: React.FormEvent) => {
    event.preventDefault();
    const parsedInput = parseJsonObjectField(inputJson, 'Workflow input');
    if (parsedInput.error) {
      toast.error(parsedInput.error);
      return;
    }
    const parsedVars = parseJsonObjectField(varsJson, 'Workflow variables');
    if (parsedVars.error) {
      toast.error(parsedVars.error);
      return;
    }

    setStarting(true);
    try {
      const res = await workflowsApi.run(workflow.id, {
        input: parsedInput.value ?? {},
        variables: parsedVars.value ?? {},
      });
      if (!res.success || !res.data) {
        throw new Error(res.error || 'Failed to start workflow run');
      }
      updateRun(res.data);
      toast.success('Workflow run started');
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : 'Failed to start workflow run'
      );
    } finally {
      setStarting(false);
    }
  };

  const handleRefresh = async () => {
    if (!run) return;
    setActionBusy(true);
    try {
      const res = await workflowsApi.getRun(run.id);
      if (!res.success || !res.data) {
        throw new Error(res.error || 'Failed to refresh run');
      }
      updateRun(res.data);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to refresh run');
    } finally {
      setActionBusy(false);
    }
  };

  const handleApproval = async (approve: boolean) => {
    if (!run) return;
    setActionBusy(true);
    try {
      const res = await workflowsApi.approveRun(run.id, approve, approvalScope);
      if (!res.success || !res.data) {
        throw new Error(res.error || 'Failed to resolve approval');
      }
      updateRun(res.data);
      toast.success(
        approve ? 'Approved and resumed workflow' : 'Denied action'
      );
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : 'Failed to resolve approval'
      );
    } finally {
      setActionBusy(false);
    }
  };

  const handleCancel = async () => {
    if (!run) return;
    setActionBusy(true);
    try {
      const res = await workflowsApi.cancelRun(run.id);
      if (!res.success || !res.data) {
        throw new Error(res.error || 'Failed to cancel run');
      }
      updateRun(res.data);
      toast.success('Workflow cancelled');
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : 'Failed to cancel workflow'
      );
    } finally {
      setActionBusy(false);
    }
  };

  const handleInspectNestedAgent = async (agentRunId: string) => {
    setLoadingNested(true);
    try {
      const res = await agentsApi.getRun(agentRunId);
      if (!res.success || !res.data) {
        throw new Error(res.error || 'Nested agent run not found');
      }
      setNestedAgentRun(res.data);
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : 'Failed to load nested agent run'
      );
    } finally {
      setLoadingNested(false);
    }
  };

  const statusTone = (status: string) => {
    switch (status) {
      case 'completed':
      case 'succeeded':
        return 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900/50 dark:bg-emerald-950/30 dark:text-emerald-300';
      case 'awaiting_approval':
        return 'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-300';
      case 'failed':
      case 'denied':
        return 'border-red-200 bg-red-50 text-red-700 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-300';
      case 'skipped':
      case 'cancelled':
        return 'border-line bg-surface-sunken text-ink-muted';
      default:
        return 'border-primary-200 bg-primary-50 text-primary-700 dark:border-primary-900/50 dark:bg-primary-950/30 dark:text-primary-300';
    }
  };

  return (
    <ModalShell
      onClose={onClose}
      titleId={titleId}
      title={
        <div className='flex flex-wrap items-center gap-2'>
          <span>{workflow.name}</span>
          {run && (
            <span
              data-testid='workflow-run-status'
              className={`rounded-md border px-2 py-0.5 text-[11px] font-medium uppercase ${statusTone(
                run.status
              )}`}
            >
              {formatWorkflowStatusLabel(run.status)}
            </span>
          )}
        </div>
      }
      subtitle={
        run
          ? `Run ID: ${run.id}`
          : 'Provide initial JSON input and variables to execute this DAG workflow.'
      }
      widthClassName='max-w-3xl'
      testId='workflow-run-drawer'
      footer={
        <div className='flex w-full flex-wrap items-center justify-between gap-2'>
          <div className='flex items-center gap-2'>
            {run && (
              <Button
                type='button'
                size='sm'
                variant='outline'
                disabled={actionBusy}
                data-testid='workflow-run-refresh-btn'
                onClick={() => void handleRefresh()}
              >
                <RefreshCw className='h-3.5 w-3.5' />
                Refresh
              </Button>
            )}
            {run &&
              (run.status === 'running' ||
                run.status === 'awaiting_approval') && (
                <Button
                  type='button'
                  size='sm'
                  variant='ghost'
                  disabled={actionBusy}
                  data-testid='workflow-run-cancel-btn'
                  className='text-red-600 hover:text-red-700 dark:text-red-400'
                  onClick={() => void handleCancel()}
                >
                  <Square className='h-3.5 w-3.5' />
                  Cancel
                </Button>
              )}
          </div>
          <Button type='button' variant='outline' onClick={onClose}>
            Close
          </Button>
        </div>
      }
    >
      <div className='space-y-5'>
          {!run ? (
            <form onSubmit={handleStart} className='space-y-4'>
              <div>
                <label htmlFor='wf-run-input' className={modalLabelClass}>
                  Input (JSON)
                </label>
                <textarea
                  id='wf-run-input'
                  rows={5}
                  value={inputJson}
                  onChange={e => setInputJson(e.target.value)}
                  data-testid='workflow-run-input-json'
                  className={`${modalFieldClass} font-mono text-xs`}
                />
              </div>
              <div>
                <label htmlFor='wf-run-vars' className={modalLabelClass}>
                  Variables (JSON)
                </label>
                <textarea
                  id='wf-run-vars'
                  rows={3}
                  value={varsJson}
                  onChange={e => setVarsJson(e.target.value)}
                  data-testid='workflow-run-vars-json'
                  className={`${modalFieldClass} font-mono text-xs`}
                />
              </div>
              <div className='flex justify-end gap-2'>
                <Button type='button' variant='ghost' onClick={onClose}>
                  Close
                </Button>
                <Button
                  type='submit'
                  disabled={starting || !workflow.enabled}
                  data-testid='workflow-run-start-btn'
                >
                  <Play className='h-4 w-4' />
                  {starting ? 'Starting...' : 'Run Workflow'}
                </Button>
              </div>
            </form>
          ) : (
            <>
              {/* Pending approval card */}
              {run.status === 'awaiting_approval' && run.pendingApproval && (
                <div
                  role='alert'
                  data-testid='workflow-approval-panel'
                  className='space-y-3 rounded-xl border border-amber-300 bg-amber-50 p-4 dark:border-amber-800 dark:bg-amber-950/30'
                >
                  <div className='flex items-start gap-2.5'>
                    <ShieldAlert className='mt-0.5 h-5 w-5 shrink-0 text-amber-700 dark:text-amber-300' />
                    <div className='min-w-0 flex-1 space-y-1'>
                      <h3 className='text-sm font-semibold text-amber-900 dark:text-amber-100'>
                        Approval Required — Step &ldquo;
                        {run.pendingApproval.stepId}&rdquo;
                      </h3>
                      <p className='text-xs text-amber-800 dark:text-amber-200'>
                        {run.pendingApproval.kind === 'agent'
                          ? 'Nested agent action'
                          : 'Tool execution'}{' '}
                        <code className='rounded bg-amber-100 px-1 py-0.5 font-mono dark:bg-amber-900/50'>
                          {run.pendingApproval.toolName}
                        </code>{' '}
                        requires permission: {run.pendingApproval.reason}
                      </p>
                    </div>
                  </div>

                  <div className='flex flex-wrap items-center justify-between gap-2 pt-1'>
                    <div className='flex flex-wrap items-center gap-2'>
                      <label
                        htmlFor='wf-approval-scope'
                        className='text-xs text-amber-900 dark:text-amber-200'
                      >
                        Scope:
                      </label>
                      <select
                        id='wf-approval-scope'
                        value={approvalScope}
                        onChange={e =>
                          setApprovalScope(e.target.value as ToolApprovalScope)
                        }
                        className='rounded-lg border border-amber-300 bg-white px-2 py-1 text-xs text-gray-900 dark:border-amber-700 dark:bg-dark-100 dark:text-gray-100'
                      >
                        <option value='once'>Once</option>
                        <option value='session'>This session</option>
                        <option value='always'>Always allow</option>
                      </select>
                      {run.pendingApproval.agentRunId && (
                        <Button
                          type='button'
                          size='sm'
                          variant='outline'
                          disabled={loadingNested}
                          data-testid='workflow-inspect-nested-agent-btn'
                          onClick={() =>
                            void handleInspectNestedAgent(
                              run.pendingApproval!.agentRunId!
                            )
                          }
                        >
                          <Bot className='h-3.5 w-3.5' />
                          {loadingNested
                            ? 'Loading...'
                            : 'Inspect Nested Agent Run'}
                        </Button>
                      )}
                    </div>
                    <div className='flex items-center gap-2'>
                      <Button
                        type='button'
                        size='sm'
                        variant='ghost'
                        disabled={actionBusy}
                        data-testid='workflow-deny-btn'
                        className='text-red-700 hover:bg-red-100 dark:text-red-300'
                        onClick={() => void handleApproval(false)}
                      >
                        Deny
                      </Button>
                      <Button
                        type='button'
                        size='sm'
                        disabled={actionBusy}
                        data-testid='workflow-approve-btn'
                        onClick={() => void handleApproval(true)}
                      >
                        Approve &amp; Resume
                      </Button>
                    </div>
                  </div>
                </div>
              )}

              {/* Nested agent execution inspector */}
              {nestedAgentRun && (
                <div
                  data-testid='workflow-nested-agent-trace'
                  className='space-y-2 rounded-xl border border-line bg-surface-sunken/50 p-3.5'
                >
                  <div className='flex items-center justify-between gap-2'>
                    <div className='flex items-center gap-2 text-xs font-medium text-ink'>
                      <Bot className='h-4 w-4 text-primary-500' />
                      <span>
                        Nested Agent Run ({nestedAgentRun.run.id}) —{' '}
                        {nestedAgentRun.run.status}
                      </span>
                    </div>
                    <Button
                      type='button'
                      size='sm'
                      variant='ghost'
                      onClick={() => setNestedAgentRun(null)}
                    >
                      Hide
                    </Button>
                  </div>
                  <pre className='max-h-48 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-line bg-surface-raised p-2.5 font-mono text-[11px] text-ink'>
                    {JSON.stringify(nestedAgentRun.steps ?? [], null, 2)}
                  </pre>
                </div>
              )}

              {/* Run error banner */}
              {run.error && (
                <div
                  role='alert'
                  className='flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-800 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-200'
                >
                  <AlertTriangle className='mt-0.5 h-4 w-4 shrink-0' />
                  <pre className='whitespace-pre-wrap break-words font-mono'>
                    {run.error}
                  </pre>
                </div>
              )}

              {/* Step trace */}
              <div className='space-y-2.5'>
                <h3 className='text-sm font-medium text-ink'>
                  Execution Trace ({run.stepResults.length} step
                  {run.stepResults.length === 1 ? '' : 's'})
                </h3>
                {run.stepResults.length === 0 ? (
                  <p className='text-xs text-ink-muted'>
                    Waiting for first step result...
                  </p>
                ) : (
                  run.stepResults.map((result, idx) => (
                    <article
                      key={`${result.stepId}-${idx}`}
                      data-testid={`workflow-step-result-${result.stepId}`}
                      className='space-y-2 rounded-xl border border-line bg-surface-raised p-3.5'
                    >
                      <div className='flex flex-wrap items-center justify-between gap-2'>
                        <div className='flex flex-wrap items-center gap-2'>
                          {result.type === 'agent' ? (
                            <Bot className='h-4 w-4 text-primary-500' />
                          ) : result.type === 'tool' ? (
                            <Wrench className='h-4 w-4 text-amber-500' />
                          ) : (
                            <GitBranch className='h-4 w-4 text-emerald-500' />
                          )}
                          <span className='font-mono text-xs font-medium text-ink'>
                            {result.stepId}
                          </span>
                          <span
                            className={`rounded-md border px-1.5 py-0.5 text-[10px] font-medium uppercase ${statusTone(
                              result.status
                            )}`}
                          >
                            {formatWorkflowStatusLabel(result.status)}
                          </span>
                          {result.matchedBranch && (
                            <span
                              data-testid={`workflow-branch-${result.stepId}`}
                              className='rounded-md border border-emerald-300 bg-emerald-50 px-1.5 py-0.5 font-mono text-[10px] text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-200'
                            >
                              branch: {result.matchedBranch}
                            </span>
                          )}
                          {result.attempts > 1 && (
                            <span className='rounded-md border border-amber-300 bg-amber-50 px-1.5 py-0.5 text-[10px] text-amber-800 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-200'>
                              {result.attempts} attempts
                            </span>
                          )}
                        </div>
                        <span className='flex items-center gap-1 font-mono text-[11px] tabular-nums text-ink-muted'>
                          {result.status === 'succeeded' ? (
                            <CheckCircle2 className='h-3.5 w-3.5 text-emerald-500' />
                          ) : result.status === 'failed' ||
                            result.status === 'denied' ? (
                            <XCircle className='h-3.5 w-3.5 text-red-500' />
                          ) : (
                            <Clock className='h-3.5 w-3.5' />
                          )}
                          {formatDurationMs(result.durationMs)}
                        </span>
                      </div>

                      {result.output !== undefined && result.output !== '' && (
                        <div>
                          <p className='mb-1 text-[10px] font-medium uppercase tracking-wide text-ink-muted'>
                            Output (escaped)
                          </p>
                          <pre className='max-h-40 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-line bg-surface-sunken p-2 font-mono text-[11px] text-ink'>
                            {result.output}
                          </pre>
                        </div>
                      )}

                      {result.error && (
                        <pre className='whitespace-pre-wrap break-words rounded-lg border border-red-200 bg-red-50 p-2 font-mono text-[11px] text-red-700 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-300'>
                          {result.error}
                        </pre>
                      )}
                    </article>
                  ))
                )}
              </div>

              {/* Final output */}
              {run.finalOutput !== undefined && run.finalOutput !== '' && (
                <div className='space-y-1.5 rounded-xl border border-line bg-surface-sunken/50 p-3.5'>
                  <h3 className='text-xs font-medium uppercase tracking-wide text-ink-muted'>
                    Final Output (escaped)
                  </h3>
                  <pre
                    data-testid='workflow-final-output'
                    className='max-h-56 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-line bg-surface-raised p-3 font-mono text-xs text-ink'
                  >
                    {run.finalOutput}
                  </pre>
                </div>
              )}

              {/* Inputs & variables */}
              <div className='grid grid-cols-1 gap-3 sm:grid-cols-2'>
                <div className='rounded-xl border border-line bg-surface-sunken/40 p-3'>
                  <p className='mb-1 text-[10px] font-medium uppercase tracking-wide text-ink-muted'>
                    Input
                  </p>
                  <pre className='max-h-32 overflow-auto whitespace-pre-wrap break-words font-mono text-[11px] text-ink'>
                    {JSON.stringify(run.input ?? {}, null, 2)}
                  </pre>
                </div>
                <div className='rounded-xl border border-line bg-surface-sunken/40 p-3'>
                  <p className='mb-1 text-[10px] font-medium uppercase tracking-wide text-ink-muted'>
                    Variables
                  </p>
                  <pre className='max-h-32 overflow-auto whitespace-pre-wrap break-words font-mono text-[11px] text-ink'>
                    {JSON.stringify(run.variables ?? {}, null, 2)}
                  </pre>
                </div>
              </div>
            </>
          )}
      </div>
    </ModalShell>
  );
};
