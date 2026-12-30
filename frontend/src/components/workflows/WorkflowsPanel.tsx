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

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import {
  Copy,
  Edit3,
  GitBranch,
  History,
  Play,
  Plus,
  Search,
  Trash2,
} from 'lucide-react';
import {
  Button,
  EmptyState,
  ErrorState,
  LoadingState,
  Switch,
} from '@/components/ui';
import { confirmAction } from '@/components/ui/confirmStore';
import {
  workflowsApi,
  type Workflow,
  type WorkflowRun,
} from '@/utils/api';
import {
  duplicateWorkflowPayload,
  filterWorkflows,
  formatWorkflowStatusLabel,
} from '@/utils/s6cWorkflowHelpers';
import { WorkflowModal } from './WorkflowModal';
import { WorkflowRunDrawer } from './WorkflowRunDrawer';

export const WorkflowsPanel: React.FC = () => {
  const [view, setView] = useState<'definitions' | 'runs'>('definitions');
  const [workflows, setWorkflows] = useState<Workflow[]>([]);
  const [runs, setRuns] = useState<WorkflowRun[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<
    'all' | 'enabled' | 'disabled'
  >('all');

  const [modalOpen, setModalOpen] = useState(false);
  const [editingWorkflow, setEditingWorkflow] = useState<Workflow | null>(null);
  const [runDrawerState, setRunDrawerState] = useState<{
    workflow: Workflow;
    run?: WorkflowRun | null;
  } | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [wfRes, runsRes] = await Promise.all([
        workflowsApi.list(),
        workflowsApi.listRuns(),
      ]);
      if (!wfRes.success) {
        throw new Error(wfRes.error || 'Failed to load workflows');
      }
      setWorkflows(wfRes.data ?? []);
      setRuns(runsRes.success && runsRes.data ? runsRes.data : []);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to load workflows'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    Promise.all([workflowsApi.list(), workflowsApi.listRuns()])
      .then(([wfRes, runsRes]) => {
        if (!active) return;
        if (!wfRes.success) {
          throw new Error(wfRes.error || 'Failed to load workflows');
        }
        setWorkflows(wfRes.data ?? []);
        setRuns(runsRes.success && runsRes.data ? runsRes.data : []);
        setError(null);
      })
      .catch(err => {
        if (!active) return;
        setError(
          err instanceof Error ? err.message : 'Failed to load workflows'
        );
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const filteredWorkflows = useMemo(
    () => filterWorkflows(workflows, { query: searchQuery, status: statusFilter }),
    [searchQuery, statusFilter, workflows]
  );

  const workflowById = useMemo(
    () => new Map(workflows.map(wf => [wf.id, wf])),
    [workflows]
  );

  const handleToggle = async (workflow: Workflow) => {
    try {
      const res = await workflowsApi.update(workflow.id, {
        enabled: !workflow.enabled,
      });
      if (!res.success || !res.data) {
        throw new Error(res.error || 'Failed to update workflow');
      }
      setWorkflows(prev =>
        prev.map(item => (item.id === workflow.id ? res.data! : item))
      );
      toast.success(res.data.enabled ? 'Workflow enabled' : 'Workflow disabled');
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : 'Failed to toggle workflow'
      );
    }
  };

  const handleDuplicate = async (workflow: Workflow) => {
    try {
      const res = await workflowsApi.create(duplicateWorkflowPayload(workflow));
      if (!res.success || !res.data) {
        throw new Error(res.error || 'Failed to duplicate workflow');
      }
      setWorkflows(prev => [res.data!, ...prev]);
      toast.success(`Duplicated "${workflow.name}"`);
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : 'Failed to duplicate workflow'
      );
    }
  };

  const handleDelete = async (workflow: Workflow) => {
    const accepted = await confirmAction({
      title: 'Delete workflow',
      description: `Delete "${workflow.name}"? This cannot be undone.`,
      confirmLabel: 'Delete',
      destructive: true,
    });
    if (!accepted) return;

    try {
      const res = await workflowsApi.remove(workflow.id);
      if (!res.success) {
        throw new Error(res.error || 'Failed to delete workflow');
      }
      setWorkflows(prev => prev.filter(item => item.id !== workflow.id));
      toast.success('Workflow deleted');
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : 'Failed to delete workflow'
      );
    }
  };

  if (loading) {
    return <LoadingState label='Loading workflows...' />;
  }
  if (error) {
    return <ErrorState message={error} onRetry={loadData} />;
  }

  return (
    <div className='space-y-5' data-testid='workflows-panel'>
      <div className='flex flex-wrap items-center justify-between gap-3'>
        <div className='flex flex-wrap items-center gap-2'>
          <Button
            type='button'
            size='sm'
            variant={view === 'definitions' ? 'primary' : 'ghost'}
            data-testid='workflows-definitions-tab'
            onClick={() => setView('definitions')}
          >
            <GitBranch className='h-3.5 w-3.5' />
            Definitions ({workflows.length})
          </Button>
          <Button
            type='button'
            size='sm'
            variant={view === 'runs' ? 'primary' : 'ghost'}
            data-testid='workflows-runs-tab'
            onClick={() => setView('runs')}
          >
            <History className='h-3.5 w-3.5' />
            Execution History ({runs.length})
          </Button>
        </div>
        <Button
          type='button'
          size='sm'
          data-testid='create-workflow-button'
          onClick={() => {
            setEditingWorkflow(null);
            setModalOpen(true);
          }}
        >
          <Plus className='h-4 w-4' />
          New Workflow
        </Button>
      </div>

      {view === 'definitions' ? (
        <>
          <div className='flex flex-col gap-3 sm:flex-row sm:items-center'>
            <div className='relative flex-1'>
              <Search className='pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted' />
              <input
                type='search'
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                placeholder='Search workflows by name, step, or tool...'
                data-testid='workflows-search-input'
                className='w-full rounded-xl border border-line bg-surface-raised py-2 pe-3 ps-9 text-sm text-ink placeholder:text-ink-muted focus:border-primary-500 focus:outline-hidden focus:ring-2 focus:ring-primary-500/30'
              />
            </div>
            <select
              aria-label='Filter workflows by status'
              value={statusFilter}
              onChange={e =>
                setStatusFilter(
                  e.target.value as 'all' | 'enabled' | 'disabled'
                )
              }
              className='rounded-xl border border-line bg-surface-raised px-3 py-2 text-xs text-ink'
            >
              <option value='all'>All statuses</option>
              <option value='enabled'>Enabled</option>
              <option value='disabled'>Disabled</option>
            </select>
          </div>

          {filteredWorkflows.length === 0 ? (
            <EmptyState
              icon={GitBranch}
              title={
                workflows.length === 0
                  ? 'No workflows yet'
                  : 'No matching workflows'
              }
              description={
                workflows.length === 0
                  ? 'Build a DAG workflow combining custom agents, registered tools, and safe branching conditions.'
                  : 'Try adjusting your search or filter criteria.'
              }
              action={
                workflows.length === 0 ? (
                  <Button
                    type='button'
                    onClick={() => {
                      setEditingWorkflow(null);
                      setModalOpen(true);
                    }}
                  >
                    <Plus className='h-4 w-4' />
                    Create Workflow
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <div className='grid grid-cols-1 gap-4 lg:grid-cols-2'>
              {filteredWorkflows.map(workflow => (
                <article
                  key={workflow.id}
                  data-testid='workflow-card'
                  className='flex flex-col justify-between rounded-2xl border border-line bg-surface-raised p-4 shadow-xs'
                >
                  <div className='space-y-2.5'>
                    <div className='flex items-start justify-between gap-3'>
                      <div className='min-w-0'>
                        <h3 className='truncate text-base font-medium text-ink'>
                          {workflow.name}
                        </h3>
                        <p className='mt-0.5 text-xs text-ink-muted'>
                          {workflow.description || 'No description provided.'}
                        </p>
                      </div>
                      <Switch
                        checked={workflow.enabled}
                        onChange={() => void handleToggle(workflow)}
                        aria-label={`Enable ${workflow.name}`}
                      />
                    </div>
                    <div className='flex flex-wrap gap-1.5 text-[11px] text-ink-muted'>
                      <span className='rounded-md border border-line px-2 py-0.5'>
                        {workflow.steps.length} step
                        {workflow.steps.length === 1 ? '' : 's'}
                      </span>
                      <span className='rounded-md border border-line px-2 py-0.5'>
                        {
                          workflow.steps.filter(s => s.type === 'condition')
                            .length
                        }{' '}
                        condition
                        {workflow.steps.filter(s => s.type === 'condition')
                          .length === 1
                          ? ''
                          : 's'}
                      </span>
                      <span className='rounded-md border border-line px-2 py-0.5'>
                        max {Math.round(workflow.maxRunTimeoutMs / 1000)}s
                      </span>
                    </div>
                  </div>

                  <div className='mt-4 flex flex-wrap items-center gap-2 border-t border-line pt-3'>
                    <Button
                      type='button'
                      size='sm'
                      disabled={!workflow.enabled}
                      data-testid='workflow-run-button'
                      onClick={() => setRunDrawerState({ workflow })}
                    >
                      <Play className='h-3.5 w-3.5' />
                      Run
                    </Button>
                    <Button
                      type='button'
                      size='sm'
                      variant='outline'
                      data-testid='workflow-edit-button'
                      onClick={() => {
                        setEditingWorkflow(workflow);
                        setModalOpen(true);
                      }}
                    >
                      <Edit3 className='h-3.5 w-3.5' />
                      Edit
                    </Button>
                    <Button
                      type='button'
                      size='sm'
                      variant='ghost'
                      onClick={() => void handleDuplicate(workflow)}
                    >
                      <Copy className='h-3.5 w-3.5' />
                      Duplicate
                    </Button>
                    <Button
                      type='button'
                      size='sm'
                      variant='ghost'
                      className='ms-auto text-red-600 hover:text-red-700 dark:text-red-400'
                      onClick={() => void handleDelete(workflow)}
                    >
                      <Trash2 className='h-3.5 w-3.5' />
                      Delete
                    </Button>
                  </div>
                </article>
              ))}
            </div>
          )}
        </>
      ) : runs.length === 0 ? (
        <EmptyState
          icon={History}
          title='No workflow runs yet'
          description='Run a workflow definition to inspect step traces, conditional branches, and approval gates.'
        />
      ) : (
        <div className='space-y-2.5'>
          {runs.map(run => {
            const ownerWorkflow = workflowById.get(run.workflowId);
            return (
              <div
                key={run.id}
                data-testid='workflow-history-row'
                className='flex flex-col justify-between gap-3 rounded-xl border border-line bg-surface-raised p-3.5 sm:flex-row sm:items-center'
              >
                <div className='min-w-0 space-y-1'>
                  <div className='flex flex-wrap items-center gap-2'>
                    <span className='text-sm font-medium text-ink'>
                      {ownerWorkflow?.name || 'Workflow'}
                    </span>
                    <span className='rounded-md border border-line px-1.5 py-0.5 text-[10px] font-medium uppercase text-ink-muted'>
                      {formatWorkflowStatusLabel(run.status)}
                    </span>
                  </div>
                  <p className='truncate font-mono text-[11px] text-ink-muted'>
                    Run {run.id} · {run.stepResults.length} step result
                    {run.stepResults.length === 1 ? '' : 's'}
                  </p>
                </div>
                <div className='flex shrink-0 items-center gap-2'>
                  {ownerWorkflow && (
                    <Button
                      type='button'
                      size='sm'
                      variant='outline'
                      onClick={() =>
                        setRunDrawerState({ workflow: ownerWorkflow, run })
                      }
                    >
                      Inspect
                    </Button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {modalOpen && (
        <WorkflowModal
          workflow={editingWorkflow}
          onClose={() => setModalOpen(false)}
          onSaved={saved => {
            setWorkflows(prev => {
              const exists = prev.some(item => item.id === saved.id);
              return exists
                ? prev.map(item => (item.id === saved.id ? saved : item))
                : [saved, ...prev];
            });
            setModalOpen(false);
          }}
        />
      )}

      {runDrawerState && (
        <WorkflowRunDrawer
          workflow={runDrawerState.workflow}
          initialRun={runDrawerState.run ?? null}
          onClose={() => setRunDrawerState(null)}
          onRunUpdated={updated => {
            setRuns(prev => {
              const exists = prev.some(item => item.id === updated.id);
              return exists
                ? prev.map(item => (item.id === updated.id ? updated : item))
                : [updated, ...prev];
            });
          }}
        />
      )}
    </div>
  );
};
