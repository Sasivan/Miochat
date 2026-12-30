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
import { Loader2, Play, RefreshCw, Search, ShieldAlert } from 'lucide-react';
import { Button, modalFieldClass, modalLabelClass } from '@/components/ui';
import { confirmAction } from '@/components/ui/confirmStore';
import {
  toolsApi,
  type ToolAuditEntry,
  type ToolRegistryEntry,
  type ToolRegistryExecuteResult,
} from '@/utils/api';
import {
  filterRegistryTools,
  formatDurationMs,
  formatPermissionTierLabel,
  parseToolArgumentsJson,
  permissionTierRequiresConfirm,
} from '@/utils/s6bHelpers';

export const ToolRegistryPanel: React.FC = () => {
  const [tools, setTools] = useState<ToolRegistryEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [sourceFilter, setSourceFilter] = useState('all');
  const [tierFilter, setTierFilter] = useState('all');
  const [selectedTool, setSelectedTool] = useState<ToolRegistryEntry | null>(
    null
  );
  const [argsInput, setArgsInput] = useState('{}');
  const [executing, setExecuting] = useState(false);
  const [execError, setExecError] = useState<string | null>(null);
  const [execResult, setExecResult] =
    useState<ToolRegistryExecuteResult | null>(null);

  const loadRegistry = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await toolsApi.getRegistry(false);
      if (!response.success || !response.data) {
        throw new Error(response.error || 'Failed to load tool registry');
      }
      setTools(response.data.tools ?? []);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to load tool registry'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    toolsApi
      .getRegistry(false)
      .then(response => {
        if (!active) return;
        if (!response.success || !response.data) {
          throw new Error(response.error || 'Failed to load tool registry');
        }
        setTools(response.data.tools ?? []);
        setError(null);
      })
      .catch(err => {
        if (!active) return;
        setError(
          err instanceof Error ? err.message : 'Failed to load tool registry'
        );
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const filtered = useMemo(
    () =>
      filterRegistryTools(tools, {
        query,
        source: sourceFilter,
        tier: tierFilter,
      }),
    [query, sourceFilter, tierFilter, tools]
  );

  const handleTestExecute = async () => {
    if (!selectedTool) return;
    const parsed = parseToolArgumentsJson(argsInput);
    if (!parsed.ok) {
      setExecError(parsed.error);
      return;
    }

    if (permissionTierRequiresConfirm(selectedTool.permissionTier)) {
      const accepted = await confirmAction({
        title: `Execute ${selectedTool.name}?`,
        description: `This tool has permission tier "${formatPermissionTierLabel(selectedTool.permissionTier)}" and may access external resources or modify workspace data.`,
        confirmLabel: 'Execute Tool',
        destructive: selectedTool.permissionTier === 'restricted',
      });
      if (!accepted) return;
    }

    setExecError(null);
    setExecResult(null);
    setExecuting(true);
    try {
      const response = await toolsApi.executeRegistryTool({
        toolName: selectedTool.name,
        args: parsed.args,
        permissionMode: 'ask',
      });
      if (!response.success || !response.data) {
        throw new Error(response.error || 'Tool execution failed');
      }
      setExecResult(response.data);
      if (response.data.ok) {
        toast.success(`Executed ${selectedTool.name}`);
      } else {
        toast.error(
          response.data.error ||
            response.data.outputText ||
            'Tool call refused or failed'
        );
      }
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Tool execution failed';
      setExecError(message);
      toast.error(message);
    } finally {
      setExecuting(false);
    }
  };

  return (
    <div data-testid='tool-registry-panel' className='space-y-4'>
      <div className='flex flex-col gap-2 sm:flex-row sm:items-center'>
        <div className='relative flex-1'>
          <Search className='pointer-events-none absolute start-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-muted' />
          <input
            type='search'
            value={query}
            onChange={e => setQuery(e.target.value)}
            placeholder='Search tools by name, description, or server...'
            data-testid='tool-registry-search'
            className={`${modalFieldClass} ps-8`}
          />
        </div>
        <select
          aria-label='Filter by source'
          value={sourceFilter}
          onChange={e => setSourceFilter(e.target.value)}
          className='rounded-lg border border-line bg-surface-raised px-2.5 py-1.5 text-xs text-ink'
        >
          <option value='all'>All sources</option>
          <option value='builtin'>Builtin</option>
          <option value='stage5_workspace'>Workspace</option>
          <option value='mcp'>MCP</option>
          <option value='openapi'>OpenAPI</option>
        </select>
        <select
          aria-label='Filter by permission tier'
          value={tierFilter}
          onChange={e => setTierFilter(e.target.value)}
          className='rounded-lg border border-line bg-surface-raised px-2.5 py-1.5 text-xs text-ink'
        >
          <option value='all'>All tiers</option>
          <option value='read_only'>Read-only</option>
          <option value='network_egress'>Network egress</option>
          <option value='workspace_write'>Workspace write</option>
          <option value='external_side_effect'>External side effect</option>
          <option value='restricted'>Restricted</option>
        </select>
        <Button
          type='button'
          variant='outline'
          size='sm'
          onClick={() => void loadRegistry()}
        >
          <RefreshCw className='h-3.5 w-3.5' />
        </Button>
      </div>

      {loading ? (
        <div className='flex justify-center py-8'>
          <Loader2 className='h-5 w-5 animate-spin text-ink-muted' />
        </div>
      ) : error ? (
        <p role='alert' className='text-xs text-red-700 dark:text-red-300'>
          {error}
        </p>
      ) : filtered.length === 0 ? (
        <p className='py-6 text-center text-xs text-ink-muted'>
          No tools match your filters.
        </p>
      ) : (
        <div className='grid grid-cols-1 gap-3 lg:grid-cols-2'>
          <div className='max-h-96 space-y-1.5 overflow-y-auto pe-1'>
            {filtered.map(tool => {
              const active = selectedTool?.name === tool.name;
              return (
                <button
                  key={tool.name}
                  type='button'
                  data-testid='registry-tool-row'
                  onClick={() => {
                    setSelectedTool(tool);
                    setArgsInput('{}');
                    setExecError(null);
                    setExecResult(null);
                  }}
                  className={`w-full rounded-xl border p-3 text-start transition-colors ${
                    active
                      ? 'border-primary-500 bg-primary-500/5'
                      : 'border-line bg-surface-raised hover:bg-interactive-hover'
                  }`}
                >
                  <div className='flex flex-wrap items-center gap-2'>
                    <code className='font-mono text-xs font-medium text-ink'>
                      {tool.name}
                    </code>
                    <span className='rounded-md border border-line px-1.5 py-0.5 text-[10px] uppercase text-ink-muted'>
                      {tool.source}
                    </span>
                    <span className='ms-auto rounded-md bg-black/5 px-1.5 py-0.5 text-[10px] font-medium text-ink-muted dark:bg-white/10'>
                      {formatPermissionTierLabel(tool.permissionTier)}
                    </span>
                  </div>
                  <p className='mt-1 line-clamp-2 text-[11px] text-ink-muted'>
                    {tool.description || 'No description provided.'}
                  </p>
                </button>
              );
            })}
          </div>

          <div className='rounded-xl border border-line bg-surface-raised p-3.5 text-xs'>
            {!selectedTool ? (
              <p className='py-10 text-center text-ink-muted'>
                Select a tool to inspect its JSON schema and run a validated
                test call.
              </p>
            ) : (
              <div className='space-y-3'>
                <div>
                  <code className='font-mono text-sm font-medium text-ink'>
                    {selectedTool.name}
                  </code>
                  <p className='mt-1 text-ink-muted'>
                    {selectedTool.description}
                  </p>
                  <p className='mt-1 text-[11px] text-ink-muted'>
                    Tier:{' '}
                    {formatPermissionTierLabel(selectedTool.permissionTier)} ·
                    Side effect: {selectedTool.sideEffect ? 'yes' : 'no'}
                    {selectedTool.serverName
                      ? ` · Server: ${selectedTool.serverName}`
                      : ''}
                  </p>
                </div>

                <div>
                  <div className={modalLabelClass}>Parameters Schema</div>
                  <pre className='max-h-36 overflow-auto rounded-lg border border-line bg-canvas p-2 font-mono text-[10px] text-ink-muted'>
                    {JSON.stringify(selectedTool.paramsSchema ?? {}, null, 2)}
                  </pre>
                </div>

                <div>
                  <label
                    htmlFor='registry-args-input'
                    className={modalLabelClass}
                  >
                    Test Arguments (JSON Object)
                  </label>
                  <textarea
                    id='registry-args-input'
                    data-testid='registry-args-input'
                    rows={3}
                    value={argsInput}
                    onChange={e => setArgsInput(e.target.value)}
                    className={`${modalFieldClass} font-mono`}
                  />
                </div>

                {permissionTierRequiresConfirm(selectedTool.permissionTier) && (
                  <p className='flex items-center gap-1.5 text-[11px] text-amber-800 dark:text-amber-300'>
                    <ShieldAlert className='h-3.5 w-3.5 shrink-0' />
                    Non-read tool: confirmation required before execution.
                  </p>
                )}

                <Button
                  type='button'
                  size='sm'
                  disabled={executing}
                  onClick={() => void handleTestExecute()}
                  data-testid='registry-execute-button'
                >
                  {executing ? (
                    <Loader2 className='h-3.5 w-3.5 animate-spin' />
                  ) : (
                    <Play className='h-3.5 w-3.5' />
                  )}
                  {executing ? 'Executing...' : 'Test Execute'}
                </Button>

                {execError && (
                  <p
                    role='alert'
                    className='rounded-lg border border-red-500/30 bg-red-500/10 p-2 text-red-700 dark:text-red-300'
                  >
                    {execError}
                  </p>
                )}

                {execResult && (
                  <div
                    data-testid='registry-execute-result'
                    className='space-y-1'
                  >
                    <p className='font-medium text-ink'>
                      Result: {execResult.ok ? 'Succeeded' : 'Blocked / Failed'}
                      {(execResult.errorCode ?? execResult.code)
                        ? ` (${execResult.errorCode ?? execResult.code})`
                        : ''}{' '}
                      · {formatDurationMs(execResult.durationMs)}
                    </p>
                    <pre className='max-h-40 overflow-auto rounded-lg border border-line bg-canvas p-2 font-mono text-[10px] whitespace-pre-wrap text-ink'>
                      {(() => {
                        const payload = execResult.ok
                          ? (execResult.structuredOutput ??
                            execResult.output ??
                            execResult.outputText ??
                            '')
                          : (execResult.error ?? execResult.outputText ?? '');
                        return typeof payload === 'string'
                          ? payload
                          : JSON.stringify(payload, null, 2);
                      })()}
                    </pre>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export const ToolAuditPanel: React.FC = () => {
  const [entries, setEntries] = useState<ToolAuditEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [agentIdFilter, setAgentIdFilter] = useState('');
  const [runIdFilter, setRunIdFilter] = useState('');

  const loadAudit = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await toolsApi.getAudit({
        limit: 50,
        ...(agentIdFilter.trim() ? { agentId: agentIdFilter.trim() } : {}),
        ...(runIdFilter.trim() ? { runId: runIdFilter.trim() } : {}),
      });
      if (!response.success || !response.data) {
        throw new Error(response.error || 'Failed to load execution audit');
      }
      setEntries(response.data);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to load execution audit'
      );
    } finally {
      setLoading(false);
    }
  }, [agentIdFilter, runIdFilter]);

  useEffect(() => {
    let active = true;
    toolsApi
      .getAudit({
        limit: 50,
        ...(agentIdFilter.trim() ? { agentId: agentIdFilter.trim() } : {}),
        ...(runIdFilter.trim() ? { runId: runIdFilter.trim() } : {}),
      })
      .then(response => {
        if (!active) return;
        if (!response.success || !response.data) {
          throw new Error(response.error || 'Failed to load execution audit');
        }
        setEntries(response.data);
        setError(null);
      })
      .catch(err => {
        if (!active) return;
        setError(
          err instanceof Error ? err.message : 'Failed to load execution audit'
        );
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [agentIdFilter, runIdFilter]);

  return (
    <div data-testid='tool-audit-panel' className='space-y-4'>
      <div className='flex flex-col gap-2 sm:flex-row sm:items-center'>
        <input
          type='text'
          value={agentIdFilter}
          onChange={e => setAgentIdFilter(e.target.value)}
          placeholder='Filter by agent ID'
          className={`${modalFieldClass} sm:max-w-xs`}
        />
        <input
          type='text'
          value={runIdFilter}
          onChange={e => setRunIdFilter(e.target.value)}
          placeholder='Filter by run ID'
          className={`${modalFieldClass} sm:max-w-xs`}
        />
        <Button
          type='button'
          variant='outline'
          size='sm'
          onClick={() => void loadAudit()}
        >
          <RefreshCw className='h-3.5 w-3.5' />
          Refresh
        </Button>
      </div>

      {loading ? (
        <div className='flex justify-center py-8'>
          <Loader2 className='h-5 w-5 animate-spin text-ink-muted' />
        </div>
      ) : error ? (
        <p role='alert' className='text-xs text-red-700 dark:text-red-300'>
          {error}
        </p>
      ) : entries.length === 0 ? (
        <p className='py-6 text-center text-xs text-ink-muted'>
          No tool execution audit records yet.
        </p>
      ) : (
        <div className='space-y-2'>
          {entries.map(entry => (
            <div
              key={entry.id}
              data-testid='tool-audit-row'
              className='rounded-xl border border-line bg-surface-raised p-3 text-xs'
            >
              <div className='flex flex-wrap items-center gap-2'>
                <code className='font-mono font-medium text-ink'>
                  {entry.toolName}
                </code>
                <span className='rounded-md border border-line px-1.5 py-0.5 text-[10px] uppercase text-ink-muted'>
                  {entry.source}
                </span>
                <span
                  className={`rounded-md px-1.5 py-0.5 text-[10px] font-medium uppercase ${
                    entry.status === 'success'
                      ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                      : entry.status === 'denied'
                        ? 'bg-amber-500/15 text-amber-800 dark:text-amber-300'
                        : 'bg-red-500/15 text-red-700 dark:text-red-300'
                  }`}
                >
                  {entry.status}
                </span>
                <span className='ms-auto text-[11px] text-ink-muted'>
                  {formatDurationMs(entry.durationMs)} ·{' '}
                  {new Date(entry.createdAt).toLocaleString()}
                </span>
              </div>
              {entry.error && (
                <p className='mt-1.5 text-red-700 dark:text-red-300'>
                  {entry.error}
                </p>
              )}
              {entry.redactedArgs && (
                <pre className='mt-1.5 max-h-24 overflow-auto rounded-lg border border-line bg-canvas p-2 font-mono text-[10px] text-ink-muted'>
                  {JSON.stringify(entry.redactedArgs, null, 2)}
                </pre>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
