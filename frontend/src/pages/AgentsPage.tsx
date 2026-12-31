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
import { useLocation } from 'react-router';
import toast from 'react-hot-toast';
import {
  Bot,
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
  PageHeader,
  PageShell,
  Switch,
} from '@/components/ui';
import { confirmAction } from '@/components/ui/confirmStore';
import { AgentModal } from '@/components/agents/AgentModal';
import { AgentRunDrawer } from '@/components/agents/AgentRunDrawer';
import { WorkflowsPanel } from '@/components/workflows/WorkflowsPanel';
import {
  agentsApi,
  type AgentPermissionMode,
  type AgentRun,
  type CustomAgent,
} from '@/utils/api';
import { filterAgents, formatPermissionModeLabel } from '@/utils/s6bHelpers';

type HubTab = 'agents' | 'runs' | 'workflows';

export const AgentsPage: React.FC = () => {
  const location = useLocation();
  const routeTab: HubTab = location.pathname.startsWith('/workflows')
    ? 'workflows'
    : 'agents';
  const [activeTab, setActiveTab] = useState<HubTab>(routeTab);
  const [lastPathname, setLastPathname] = useState(location.pathname);
  if (location.pathname !== lastPathname) {
    setLastPathname(location.pathname);
    setActiveTab(routeTab);
  }
  const [agents, setAgents] = useState<CustomAgent[]>([]);
  const [runs, setRuns] = useState<AgentRun[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<
    'all' | 'enabled' | 'disabled'
  >('all');
  const [permissionFilter, setPermissionFilter] = useState<
    'all' | AgentPermissionMode
  >('all');

  const [modalOpen, setModalOpen] = useState(false);
  const [editingAgent, setEditingAgent] = useState<CustomAgent | null>(null);
  const [runDrawerState, setRunDrawerState] = useState<{
    agent: CustomAgent;
    run?: AgentRun | null;
  } | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [agentsRes, runsRes] = await Promise.all([
        agentsApi.list(),
        agentsApi.listRuns(),
      ]);
      if (!agentsRes.success) {
        throw new Error(agentsRes.error || 'Failed to load agents');
      }
      setAgents(agentsRes.data ?? []);
      setRuns(runsRes.success && runsRes.data ? runsRes.data : []);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to load custom agents'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    Promise.all([agentsApi.list(), agentsApi.listRuns()])
      .then(([agentsRes, runsRes]) => {
        if (!active) return;
        if (!agentsRes.success) {
          throw new Error(agentsRes.error || 'Failed to load agents');
        }
        setAgents(agentsRes.data ?? []);
        setRuns(runsRes.success && runsRes.data ? runsRes.data : []);
        setError(null);
      })
      .catch(err => {
        if (!active) return;
        setError(
          err instanceof Error ? err.message : 'Failed to load custom agents'
        );
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const filteredAgents = useMemo(
    () =>
      filterAgents(agents, {
        query: searchQuery,
        status: statusFilter,
        permissionMode: permissionFilter,
      }),
    [agents, permissionFilter, searchQuery, statusFilter]
  );

  const agentById = useMemo(
    () => new Map(agents.map(agent => [agent.id, agent])),
    [agents]
  );

  const handleToggle = async (agent: CustomAgent) => {
    try {
      const res = await agentsApi.toggle(agent.id, !agent.enabled);
      if (!res.success || !res.data) {
        throw new Error(res.error || 'Failed to update agent state');
      }
      setAgents(prev =>
        prev.map(item => (item.id === agent.id ? res.data! : item))
      );
      toast.success(res.data.enabled ? 'Agent enabled' : 'Agent disabled');
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : 'Failed to toggle agent'
      );
    }
  };

  const handleDuplicate = async (agent: CustomAgent) => {
    try {
      const res = await agentsApi.duplicate(agent.id);
      if (!res.success || !res.data) {
        throw new Error(res.error || 'Failed to duplicate agent');
      }
      setAgents(prev => [res.data!, ...prev]);
      toast.success(`Duplicated "${agent.name}"`);
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : 'Failed to duplicate agent'
      );
    }
  };

  const handleDelete = async (agent: CustomAgent) => {
    const accepted = await confirmAction({
      title: 'Delete custom agent',
      description: `Delete "${agent.name}"? Existing run history will remain unreadable once removed.`,
      confirmLabel: 'Delete',
      destructive: true,
    });
    if (!accepted) return;

    try {
      const res = await agentsApi.remove(agent.id);
      if (!res.success) {
        throw new Error(res.error || 'Failed to delete agent');
      }
      setAgents(prev => prev.filter(item => item.id !== agent.id));
      toast.success('Agent deleted');
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : 'Failed to delete agent'
      );
    }
  };

  return (
    <PageShell>
      <PageHeader
        eyebrow='Automation & Tooling'
        title={activeTab === 'workflows' ? 'Workflows' : 'Custom Agents'}
        description={
          activeTab === 'workflows'
            ? 'Design and execute multi-step DAG workflows combining custom agents, registered tools, and structured branching conditions.'
            : 'Create, configure, and run owner-scoped AI agents with explicit tool permissions, bound skills, and live approval controls.'
        }
        actions={
          activeTab === 'workflows' ? undefined : (
            <Button
              type='button'
              data-testid='create-agent-button'
              onClick={() => {
                setEditingAgent(null);
                setModalOpen(true);
              }}
            >
              <Plus className='h-4 w-4' />
              New Agent
            </Button>
          )
        }
      />

      <div
        role='tablist'
        aria-label='Agents workspace sections'
        className='mb-6 flex min-w-0 items-center gap-2 overflow-x-auto border-b border-line pb-3'
      >
        <Button
          type='button'
          size='sm'
          variant={activeTab === 'agents' ? 'primary' : 'ghost'}
          role='tab'
          aria-selected={activeTab === 'agents'}
          onClick={() => setActiveTab('agents')}
        >
          <Bot className='h-4 w-4' />
          Agents ({agents.length})
        </Button>
        <Button
          type='button'
          size='sm'
          variant={activeTab === 'runs' ? 'primary' : 'ghost'}
          role='tab'
          aria-selected={activeTab === 'runs'}
          onClick={() => setActiveTab('runs')}
          data-testid='agents-runs-tab'
        >
          <History className='h-4 w-4' />
          Run History ({runs.length})
        </Button>
        <Button
          type='button'
          size='sm'
          variant={activeTab === 'workflows' ? 'primary' : 'ghost'}
          role='tab'
          aria-selected={activeTab === 'workflows'}
          onClick={() => setActiveTab('workflows')}
          data-testid='agents-workflows-tab'
        >
          <GitBranch className='h-4 w-4' />
          Workflows
        </Button>
      </div>

      {activeTab === 'workflows' ? (
        <WorkflowsPanel />
      ) : loading ? (
        <LoadingState label='Loading agents...' />
      ) : error ? (
        <ErrorState message={error} onRetry={loadData} />
      ) : activeTab === 'agents' ? (
        <div className='space-y-5'>
          <div className='flex flex-col gap-3 sm:flex-row sm:items-center'>
            <div className='relative flex-1'>
              <Search className='pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted' />
              <input
                type='search'
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                placeholder='Search agents by name, instructions, model, or tool...'
                data-testid='agents-search-input'
                className='w-full rounded-xl border border-line bg-surface-raised py-2 pe-3 ps-9 text-sm text-ink placeholder:text-ink-muted focus:border-primary-500 focus:outline-hidden focus:ring-2 focus:ring-primary-500/30'
              />
            </div>
            <div className='flex flex-wrap items-center gap-2'>
              <select
                aria-label='Filter by status'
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
              <select
                aria-label='Filter by permission mode'
                value={permissionFilter}
                onChange={e =>
                  setPermissionFilter(
                    e.target.value as 'all' | AgentPermissionMode
                  )
                }
                className='rounded-xl border border-line bg-surface-raised px-3 py-2 text-xs text-ink'
              >
                <option value='all'>All permissions</option>
                <option value='ask'>Ask before side effects</option>
                <option value='auto_safe'>Auto-approve safe reads</option>
                <option value='restricted'>Restricted</option>
              </select>
            </div>
          </div>

          {filteredAgents.length === 0 ? (
            <EmptyState
              icon={Bot}
              title={
                agents.length === 0
                  ? 'No custom agents yet'
                  : 'No matching agents'
              }
              description={
                agents.length === 0
                  ? 'Create your first agent to combine instructions, permitted tools, and skills.'
                  : 'Try adjusting your search or filter criteria.'
              }
              action={
                agents.length === 0 ? (
                  <Button
                    type='button'
                    onClick={() => {
                      setEditingAgent(null);
                      setModalOpen(true);
                    }}
                  >
                    <Plus className='h-4 w-4' />
                    Create Agent
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <div className='grid grid-cols-1 gap-4 lg:grid-cols-2'>
              {filteredAgents.map(agent => (
                <article
                  key={agent.id}
                  data-testid='agent-card'
                  className='flex flex-col justify-between rounded-2xl border border-line bg-surface-raised p-4 shadow-xs'
                >
                  <div className='space-y-2.5'>
                    <div className='flex items-start justify-between gap-3'>
                      <div className='min-w-0'>
                        <h2 className='truncate text-base font-medium text-ink'>
                          {agent.name}
                        </h2>
                        <p className='mt-0.5 text-xs text-ink-muted'>
                          {agent.description || 'No description provided.'}
                        </p>
                      </div>
                      <Switch
                        checked={agent.enabled}
                        onChange={() => void handleToggle(agent)}
                        aria-label={`Enable ${agent.name}`}
                      />
                    </div>

                    <div className='flex flex-wrap gap-1.5 text-[11px] text-ink-muted'>
                      <span className='rounded-md border border-line px-2 py-0.5'>
                        {formatPermissionModeLabel(agent.permissionMode)}
                      </span>
                      <span className='rounded-md border border-line px-2 py-0.5'>
                        {agent.model || 'Default model'}
                      </span>
                      <span className='rounded-md border border-line px-2 py-0.5'>
                        {agent.allowedTools.length} tools ·{' '}
                        {agent.skillIds.length} skills
                      </span>
                      <span className='rounded-md border border-line px-2 py-0.5'>
                        max {agent.maxSteps} steps
                      </span>
                    </div>
                  </div>

                  <div className='mt-4 flex flex-wrap items-center gap-2 border-t border-line pt-3'>
                    <Button
                      type='button'
                      size='sm'
                      disabled={!agent.enabled}
                      data-testid='agent-run-button'
                      onClick={() => setRunDrawerState({ agent })}
                    >
                      <Play className='h-3.5 w-3.5' />
                      Run
                    </Button>
                    <Button
                      type='button'
                      size='sm'
                      variant='outline'
                      data-testid='agent-edit-button'
                      onClick={() => {
                        setEditingAgent(agent);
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
                      onClick={() => handleDuplicate(agent)}
                    >
                      <Copy className='h-3.5 w-3.5' />
                      Duplicate
                    </Button>
                    <Button
                      type='button'
                      size='sm'
                      variant='ghost'
                      className='ms-auto text-red-600 hover:text-red-700 dark:text-red-400'
                      onClick={() => handleDelete(agent)}
                    >
                      <Trash2 className='h-3.5 w-3.5' />
                      Delete
                    </Button>
                  </div>
                </article>
              ))}
            </div>
          )}
        </div>
      ) : runs.length === 0 ? (
        <EmptyState
          icon={History}
          title='No agent runs yet'
          description='Launch a custom agent from the Agents tab or inside a Chat session to build execution history.'
        />
      ) : (
        <div className='space-y-2.5'>
          {runs.map(run => {
            const ownerAgent = agentById.get(run.agentId);
            return (
              <div
                key={run.id}
                data-testid='agent-history-row'
                className='flex flex-col justify-between gap-3 rounded-xl border border-line bg-surface-raised p-3.5 sm:flex-row sm:items-center'
              >
                <div className='min-w-0 space-y-1'>
                  <div className='flex flex-wrap items-center gap-2'>
                    <span className='text-sm font-medium text-ink'>
                      {ownerAgent?.name || 'Custom Agent'}
                    </span>
                    <span className='rounded-md border border-line px-1.5 py-0.5 text-[10px] font-medium uppercase text-ink-muted'>
                      {run.status.replace('_', ' ')}
                    </span>
                    {run.sessionId && (
                      <span className='text-[11px] text-ink-muted'>
                        Chat session linked
                      </span>
                    )}
                  </div>
                  <p className='truncate text-xs text-ink-muted'>
                    {run.prompt}
                  </p>
                </div>
                <div className='flex shrink-0 items-center gap-2'>
                  <span className='text-[11px] text-ink-muted'>
                    {run.stepCount} steps
                  </span>
                  {ownerAgent && (
                    <Button
                      type='button'
                      size='sm'
                      variant='outline'
                      onClick={() =>
                        setRunDrawerState({ agent: ownerAgent, run })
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
        <AgentModal
          agent={editingAgent}
          onClose={() => setModalOpen(false)}
          onSaved={savedAgent => {
            setAgents(prev => {
              const exists = prev.some(item => item.id === savedAgent.id);
              return exists
                ? prev.map(item =>
                    item.id === savedAgent.id ? savedAgent : item
                  )
                : [savedAgent, ...prev];
            });
            setModalOpen(false);
          }}
        />
      )}

      {runDrawerState && (
        <AgentRunDrawer
          agent={runDrawerState.agent}
          initialRun={runDrawerState.run ?? null}
          onClose={() => setRunDrawerState(null)}
          onRunUpdated={updatedRun => {
            setRuns(prev => {
              const exists = prev.some(item => item.id === updatedRun.id);
              return exists
                ? prev.map(item =>
                    item.id === updatedRun.id ? updatedRun : item
                  )
                : [updatedRun, ...prev];
            });
          }}
        />
      )}
    </PageShell>
  );
};

export default AgentsPage;
