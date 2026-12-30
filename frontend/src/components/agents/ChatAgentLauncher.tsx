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

import React, { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { Bot, Loader2, Play } from 'lucide-react';
import {
  Button,
  ModalShell,
  modalFieldClass,
  modalLabelClass,
} from '@/components/ui';
import {
  agentsApi,
  type AgentRun,
  type AgentRunStep,
  type CustomAgent,
} from '@/utils/api';
import { AgentRunDrawer } from './AgentRunDrawer';

interface ChatAgentLauncherProps {
  sessionId?: string;
  defaultPrompt?: string;
  onCompleted?: (payload: {
    run: AgentRun;
    steps: AgentRunStep[];
    agent: CustomAgent;
  }) => void;
}

export const ChatAgentLauncher: React.FC<ChatAgentLauncherProps> = ({
  sessionId,
  defaultPrompt = '',
  onCompleted,
}) => {
  const [open, setOpen] = useState(false);
  const [agents, setAgents] = useState<CustomAgent[]>([]);
  const [loading, setLoading] = useState(false);
  const [selectedAgentId, setSelectedAgentId] = useState('');
  const [prompt, setPrompt] = useState(defaultPrompt);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeRunDrawer, setActiveRunDrawer] = useState<{
    agent: CustomAgent;
    run: AgentRun;
  } | null>(null);

  const handleOpen = () => {
    setPrompt(defaultPrompt);
    setError(null);
    setLoading(true);
    setOpen(true);
  };

  useEffect(() => {
    if (!open) return;
    let active = true;
    agentsApi
      .list()
      .then(res => {
        if (!active) return;
        if (!res.success || !res.data) {
          throw new Error(res.error || 'Could not load agents');
        }
        const enabled = res.data.filter(agent => agent.enabled);
        setAgents(enabled);
        setSelectedAgentId(prev =>
          enabled.some(a => a.id === prev) ? prev : (enabled[0]?.id ?? '')
        );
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
  }, [open]);

  const handleRunInSession = async (event: React.FormEvent) => {
    event.preventDefault();
    const agent = agents.find(item => item.id === selectedAgentId);
    if (!agent) {
      setError('Select an enabled custom agent.');
      return;
    }
    const trimmed = prompt.trim();
    if (!trimmed) {
      setError('Enter a prompt for the agent.');
      return;
    }
    if (!sessionId) {
      setError('Start or select a saved chat session before running an agent.');
      return;
    }

    setRunning(true);
    setError(null);
    try {
      const res = await agentsApi.runInChat(sessionId, agent.id, trimmed);
      if (!res.success || !res.data) {
        throw new Error(res.error || 'Agent execution failed');
      }
      const { run, steps } = res.data;
      toast.success(
        run.status === 'awaiting_approval'
          ? 'Agent paused awaiting approval'
          : `Agent run ${run.status}`
      );
      onCompleted?.({ run, steps, agent });
      setOpen(false);
      if (run.status === 'awaiting_approval' || run.status === 'running') {
        setActiveRunDrawer({ agent, run });
      }
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Failed to run agent in chat';
      setError(message);
      toast.error(message);
    } finally {
      setRunning(false);
    }
  };

  return (
    <>
      <button
        type='button'
        onClick={handleOpen}
        disabled={!sessionId}
        title={
          sessionId
            ? 'Run a custom agent in this chat session'
            : 'Send a message first to run a custom agent in this session'
        }
        aria-label='Run custom agent'
        data-testid='chat-run-agent-button'
        className='inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-surface-raised px-2.5 text-xs font-medium text-ink-muted transition-colors hover:bg-interactive-hover hover:text-ink disabled:cursor-not-allowed disabled:opacity-50'
      >
        <Bot className='h-3.5 w-3.5' />
        <span className='hidden sm:inline'>Run Agent</span>
      </button>

      {open && (
        <ModalShell
          titleId='chat-agent-launcher-title'
          title='Run Agent in Chat Session'
          subtitle='Execute an enabled custom agent with this conversation’s recent context and persist the result here.'
          onClose={() => setOpen(false)}
          testId='chat-agent-launcher-modal'
          footer={
            <>
              <Button
                type='button'
                variant='outline'
                size='sm'
                onClick={() => setOpen(false)}
                disabled={running}
              >
                Cancel
              </Button>
              <Button
                type='submit'
                form='chat-agent-launcher-form'
                size='sm'
                disabled={running || agents.length === 0 || !selectedAgentId}
                data-testid='chat-agent-launch-submit'
              >
                {running ? (
                  <Loader2 className='h-3.5 w-3.5 animate-spin' />
                ) : (
                  <Play className='h-3.5 w-3.5' />
                )}
                {running ? 'Running...' : 'Run Agent'}
              </Button>
            </>
          }
        >
          <form
            id='chat-agent-launcher-form'
            onSubmit={handleRunInSession}
            className='space-y-3'
          >
            {error && (
              <div
                role='alert'
                className='rounded-xl border border-red-500/30 bg-red-500/10 p-2.5 text-xs text-red-700 dark:text-red-300'
              >
                {error}
              </div>
            )}

            {loading ? (
              <p className='text-xs text-ink-muted'>Loading custom agents...</p>
            ) : agents.length === 0 ? (
              <p className='text-xs text-ink-muted'>
                No enabled custom agents found. Create and enable one on the
                Agents page first.
              </p>
            ) : (
              <>
                <div>
                  <label
                    htmlFor='chat-agent-select'
                    className={modalLabelClass}
                  >
                    Agent
                  </label>
                  <select
                    id='chat-agent-select'
                    data-testid='chat-agent-select'
                    value={selectedAgentId}
                    onChange={e => setSelectedAgentId(e.target.value)}
                    className={modalFieldClass}
                  >
                    {agents.map(agent => (
                      <option key={agent.id} value={agent.id}>
                        {agent.name} ({agent.permissionMode})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label
                    htmlFor='chat-agent-prompt'
                    className={modalLabelClass}
                  >
                    Prompt
                  </label>
                  <textarea
                    id='chat-agent-prompt'
                    data-testid='chat-agent-prompt-input'
                    rows={4}
                    value={prompt}
                    onChange={e => setPrompt(e.target.value)}
                    placeholder='What should this agent do with the current chat context?'
                    className={modalFieldClass}
                    required
                  />
                </div>
              </>
            )}
          </form>
        </ModalShell>
      )}

      {activeRunDrawer && (
        <AgentRunDrawer
          agent={activeRunDrawer.agent}
          initialRun={activeRunDrawer.run}
          onClose={() => setActiveRunDrawer(null)}
        />
      )}
    </>
  );
};
