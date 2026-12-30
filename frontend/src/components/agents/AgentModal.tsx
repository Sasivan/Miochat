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
import {
  Button,
  ModalShell,
  modalFieldClass,
  modalLabelClass,
} from '@/components/ui';
import {
  agentsApi,
  skillsApi,
  toolsApi,
  type AgentPermissionMode,
  type CustomAgent,
  type CustomAgentInput,
  type Skill,
  type ToolRegistryEntry,
  type ToolServerView,
} from '@/utils/api';
import {
  AGENT_MAX_ITERATIONS,
  AGENT_MAX_STEPS,
  AGENT_MAX_TIMEOUT_MS,
  AGENT_MIN_ITERATIONS,
  AGENT_MIN_STEPS,
  AGENT_MIN_TIMEOUT_MS,
  formatPermissionModeLabel,
  formatPermissionTierLabel,
  validateAgentFormInput,
} from '@/utils/s6bHelpers';

interface AgentModalProps {
  agent: CustomAgent | null;
  onClose: () => void;
  onSaved: (agent: CustomAgent) => void;
}

const TASK_CATEGORIES = [
  'general',
  'coding',
  'reasoning',
  'research',
  'creative',
  'vision',
  'extraction',
] as const;

export const AgentModal: React.FC<AgentModalProps> = ({
  agent,
  onClose,
  onSaved,
}) => {
  const isEditing = Boolean(agent);
  const [name, setName] = useState(agent?.name ?? '');
  const [description, setDescription] = useState(agent?.description ?? '');
  const [systemPrompt, setSystemPrompt] = useState(agent?.systemPrompt ?? '');
  const [model, setModel] = useState(agent?.model ?? '');
  const [providerId, setProviderId] = useState(agent?.providerId ?? '');
  const [routingMode, setRoutingMode] = useState<
    'manual' | 'recommended' | 'automatic'
  >(agent?.routingMode ?? 'manual');
  const [taskCategory, setTaskCategory] = useState(
    agent?.taskCategory ?? 'general'
  );
  const [permissionMode, setPermissionMode] = useState<AgentPermissionMode>(
    agent?.permissionMode ?? 'ask'
  );
  const [maxSteps, setMaxSteps] = useState(agent?.maxSteps ?? 8);
  const [maxIterations, setMaxIterations] = useState(agent?.maxIterations ?? 4);
  const [stepTimeoutMs, setStepTimeoutMs] = useState(
    agent?.stepTimeoutMs ?? 30000
  );
  const [enabled, setEnabled] = useState(agent?.enabled ?? true);
  const [allowedTools, setAllowedTools] = useState<string[]>(
    agent?.allowedTools ?? []
  );
  const [mcpServerIds, setMcpServerIds] = useState<string[]>(
    agent?.mcpServerIds ?? []
  );
  const [skillIds, setSkillIds] = useState<string[]>(agent?.skillIds ?? []);

  const [registryTools, setRegistryTools] = useState<ToolRegistryEntry[]>([]);
  const [servers, setServers] = useState<ToolServerView[]>([]);
  const [skills, setSkills] = useState<Skill[]>([]);
  const [loadingOptions, setLoadingOptions] = useState(true);
  const [saving, setSaving] = useState(false);
  const [validationErrors, setValidationErrors] = useState<string[]>([]);

  useEffect(() => {
    let active = true;
    const loadOptions = async () => {
      setLoadingOptions(true);
      try {
        const [registryRes, serversRes, skillsRes, boundSkillsRes] =
          await Promise.allSettled([
            toolsApi.getRegistry(false),
            toolsApi.listServers(),
            skillsApi.list(),
            agent ? skillsApi.listForAgent(agent.id) : Promise.resolve(null),
          ]);
        if (!active) return;
        if (
          registryRes.status === 'fulfilled' &&
          registryRes.value.success &&
          registryRes.value.data
        ) {
          setRegistryTools(registryRes.value.data.tools ?? []);
        }
        if (
          serversRes.status === 'fulfilled' &&
          serversRes.value.success &&
          serversRes.value.data
        ) {
          setServers(serversRes.value.data);
        }
        if (
          skillsRes.status === 'fulfilled' &&
          skillsRes.value.success &&
          skillsRes.value.data
        ) {
          setSkills(skillsRes.value.data);
        }
        if (
          boundSkillsRes.status === 'fulfilled' &&
          boundSkillsRes.value &&
          boundSkillsRes.value.success &&
          boundSkillsRes.value.data
        ) {
          setSkillIds(boundSkillsRes.value.data.map(s => s.id));
        }
      } finally {
        if (active) setLoadingOptions(false);
      }
    };
    void loadOptions();
    return () => {
      active = false;
    };
  }, [agent]);

  const toggleItem = (
    list: string[],
    setList: React.Dispatch<React.SetStateAction<string[]>>,
    value: string
  ) => {
    setList(prev =>
      prev.includes(value)
        ? prev.filter(item => item !== value)
        : [...prev, value]
    );
  };

  const handleSave = async (event: React.FormEvent) => {
    event.preventDefault();
    const payload: CustomAgentInput = {
      name: name.trim(),
      description: description.trim(),
      systemPrompt: systemPrompt.trim(),
      ...(model.trim() ? { model: model.trim() } : {}),
      ...(providerId.trim() ? { providerId: providerId.trim() } : {}),
      routingMode,
      taskCategory,
      permissionMode,
      maxSteps: Number(maxSteps),
      maxIterations: Number(maxIterations),
      stepTimeoutMs: Number(stepTimeoutMs),
      enabled,
      allowedTools,
      mcpServerIds,
      skillIds,
    };

    const errors = validateAgentFormInput(payload);
    if (errors.length > 0) {
      setValidationErrors(errors);
      return;
    }

    setValidationErrors([]);
    setSaving(true);
    try {
      const response = agent
        ? await agentsApi.update(agent.id, payload)
        : await agentsApi.create(payload);

      if (!response.success || !response.data) {
        throw new Error(response.error || 'Failed to save agent');
      }

      const savedAgent = response.data;
      try {
        await skillsApi.setForAgent(savedAgent.id, skillIds);
      } catch {
        toast.error('Agent saved, but syncing bound skills failed.');
      }

      toast.success(isEditing ? 'Agent updated' : 'Agent created');
      onSaved(savedAgent);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Failed to save agent';
      setValidationErrors([message]);
      toast.error(message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <ModalShell
      titleId='agent-modal-title'
      title={isEditing ? 'Edit Custom Agent' : 'Create Custom Agent'}
      subtitle='Configure instructions, model routing, execution bounds, tools, MCP servers, and bound skills.'
      onClose={onClose}
      widthClassName='max-w-2xl'
      testId='agent-modal'
      footer={
        <>
          <Button
            type='button'
            variant='outline'
            onClick={onClose}
            disabled={saving}
          >
            Cancel
          </Button>
          <Button
            type='submit'
            form='agent-modal-form'
            data-testid='agent-save-button'
            disabled={saving}
          >
            {saving ? 'Saving...' : isEditing ? 'Save Changes' : 'Create Agent'}
          </Button>
        </>
      }
    >
      <form id='agent-modal-form' onSubmit={handleSave} className='space-y-4'>
        {validationErrors.length > 0 && (
          <div
            role='alert'
            data-testid='agent-validation-errors'
            className='rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-700 dark:text-red-300'
          >
            <ul className='list-disc space-y-1 ps-4'>
              {validationErrors.map(err => (
                <li key={err}>{err}</li>
              ))}
            </ul>
          </div>
        )}

        <div className='grid grid-cols-1 gap-3 sm:grid-cols-2'>
          <div>
            <label htmlFor='agent-name' className={modalLabelClass}>
              Name *
            </label>
            <input
              id='agent-name'
              data-testid='agent-name-input'
              type='text'
              value={name}
              onChange={e => setName(e.target.value)}
              placeholder='e.g. Research Analyst'
              className={modalFieldClass}
              required
            />
          </div>
          <div>
            <label htmlFor='agent-category' className={modalLabelClass}>
              Task Category
            </label>
            <select
              id='agent-category'
              value={taskCategory}
              onChange={e => setTaskCategory(e.target.value)}
              className={modalFieldClass}
            >
              {TASK_CATEGORIES.map(category => (
                <option key={category} value={category}>
                  {category.charAt(0).toUpperCase() + category.slice(1)}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div>
          <label htmlFor='agent-description' className={modalLabelClass}>
            Description
          </label>
          <input
            id='agent-description'
            data-testid='agent-description-input'
            type='text'
            value={description}
            onChange={e => setDescription(e.target.value)}
            placeholder='Short summary of what this agent does'
            className={modalFieldClass}
          />
        </div>

        <div>
          <label htmlFor='agent-instructions' className={modalLabelClass}>
            Instructions (System Prompt) *
          </label>
          <textarea
            id='agent-instructions'
            data-testid='agent-prompt-input'
            rows={5}
            value={systemPrompt}
            onChange={e => setSystemPrompt(e.target.value)}
            placeholder='Define role, constraints, tool usage rules, and expected output format...'
            className={modalFieldClass}
            required
          />
        </div>

        <div className='grid grid-cols-1 gap-3 sm:grid-cols-3'>
          <div>
            <label htmlFor='agent-model' className={modalLabelClass}>
              Preferred Model
            </label>
            <input
              id='agent-model'
              type='text'
              value={model}
              onChange={e => setModel(e.target.value)}
              placeholder='Default workspace model'
              className={modalFieldClass}
            />
          </div>
          <div>
            <label htmlFor='agent-provider' className={modalLabelClass}>
              Provider ID
            </label>
            <input
              id='agent-provider'
              type='text'
              value={providerId}
              onChange={e => setProviderId(e.target.value)}
              placeholder='Optional (e.g. ollama)'
              className={modalFieldClass}
            />
          </div>
          <div>
            <label htmlFor='agent-routing' className={modalLabelClass}>
              Routing Mode
            </label>
            <select
              id='agent-routing'
              value={routingMode}
              onChange={e =>
                setRoutingMode(
                  e.target.value as 'manual' | 'recommended' | 'automatic'
                )
              }
              className={modalFieldClass}
            >
              <option value='manual'>Manual (Default)</option>
              <option value='recommended'>Recommended</option>
              <option value='automatic'>Automatic</option>
            </select>
          </div>
        </div>

        <div className='grid grid-cols-1 gap-3 sm:grid-cols-4'>
          <div className='sm:col-span-2'>
            <label htmlFor='agent-permission' className={modalLabelClass}>
              Permission Mode
            </label>
            <select
              id='agent-permission'
              data-testid='agent-permission-select'
              value={permissionMode}
              onChange={e =>
                setPermissionMode(e.target.value as AgentPermissionMode)
              }
              className={modalFieldClass}
            >
              {(['ask', 'auto_safe', 'restricted'] as const).map(mode => (
                <option key={mode} value={mode}>
                  {formatPermissionModeLabel(mode)}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor='agent-max-steps' className={modalLabelClass}>
              Max Steps
            </label>
            <input
              id='agent-max-steps'
              type='number'
              min={AGENT_MIN_STEPS}
              max={AGENT_MAX_STEPS}
              value={maxSteps}
              onChange={e => setMaxSteps(Number(e.target.value))}
              className={modalFieldClass}
            />
          </div>
          <div>
            <label htmlFor='agent-max-iterations' className={modalLabelClass}>
              Max Iterations
            </label>
            <input
              id='agent-max-iterations'
              type='number'
              min={AGENT_MIN_ITERATIONS}
              max={AGENT_MAX_ITERATIONS}
              value={maxIterations}
              onChange={e => setMaxIterations(Number(e.target.value))}
              className={modalFieldClass}
            />
          </div>
        </div>

        <div className='grid grid-cols-1 gap-3 sm:grid-cols-2'>
          <div>
            <label htmlFor='agent-timeout' className={modalLabelClass}>
              Step Timeout (ms)
            </label>
            <input
              id='agent-timeout'
              type='number'
              min={AGENT_MIN_TIMEOUT_MS}
              max={AGENT_MAX_TIMEOUT_MS}
              step={1000}
              value={stepTimeoutMs}
              onChange={e => setStepTimeoutMs(Number(e.target.value))}
              className={modalFieldClass}
            />
          </div>
          <div className='flex items-end pb-1'>
            <label className='flex cursor-pointer items-center gap-2 text-xs text-ink'>
              <input
                type='checkbox'
                checked={enabled}
                onChange={e => setEnabled(e.target.checked)}
                className='h-4 w-4 rounded border-line'
              />
              <span>Enabled for launch in Hub and Chat</span>
            </label>
          </div>
        </div>

        <div className='space-y-3 border-t border-line pt-3'>
          <div>
            <div className={modalLabelClass}>
              Permitted Tools ({allowedTools.length} selected)
            </div>
            {loadingOptions ? (
              <p className='text-xs text-ink-muted'>Loading tool registry...</p>
            ) : registryTools.length === 0 ? (
              <p className='text-xs text-ink-muted'>
                No registered tools available.
              </p>
            ) : (
              <div className='grid max-h-40 grid-cols-1 gap-1.5 overflow-y-auto rounded-lg border border-line bg-surface-raised p-2 sm:grid-cols-2'>
                {registryTools.map(tool => {
                  const checked = allowedTools.includes(tool.name);
                  return (
                    <label
                      key={tool.name}
                      className='flex cursor-pointer items-start gap-2 rounded-md px-1.5 py-1 text-xs hover:bg-interactive-hover'
                    >
                      <input
                        type='checkbox'
                        checked={checked}
                        onChange={() =>
                          toggleItem(allowedTools, setAllowedTools, tool.name)
                        }
                        className='mt-0.5 h-3.5 w-3.5 rounded border-line'
                      />
                      <span className='min-w-0'>
                        <span className='block truncate font-mono text-[11px] font-medium text-ink'>
                          {tool.toolName || tool.name}
                        </span>
                        <span className='block text-[10px] text-ink-muted'>
                          {tool.source} ·{' '}
                          {formatPermissionTierLabel(tool.permissionTier)}
                        </span>
                      </span>
                    </label>
                  );
                })}
              </div>
            )}
          </div>

          <div className='grid grid-cols-1 gap-3 sm:grid-cols-2'>
            <div>
              <div className={modalLabelClass}>
                MCP / Tool Servers ({mcpServerIds.length} selected)
              </div>
              {servers.length === 0 ? (
                <p className='text-xs text-ink-muted'>
                  No tool servers configured.
                </p>
              ) : (
                <div className='max-h-32 space-y-1 overflow-y-auto rounded-lg border border-line bg-surface-raised p-2'>
                  {servers.map(server => (
                    <label
                      key={server.id}
                      className='flex cursor-pointer items-center gap-2 rounded-md px-1.5 py-1 text-xs hover:bg-interactive-hover'
                    >
                      <input
                        type='checkbox'
                        checked={mcpServerIds.includes(server.id)}
                        onChange={() =>
                          toggleItem(mcpServerIds, setMcpServerIds, server.id)
                        }
                        className='h-3.5 w-3.5 rounded border-line'
                      />
                      <span className='min-w-0 truncate text-ink'>
                        {server.name}
                      </span>
                      <span className='ms-auto text-[10px] uppercase text-ink-muted'>
                        {server.kind}
                      </span>
                    </label>
                  ))}
                </div>
              )}
            </div>

            <div>
              <div className={modalLabelClass}>
                Bound Skills ({skillIds.length} selected)
              </div>
              {skills.length === 0 ? (
                <p className='text-xs text-ink-muted'>No skills created yet.</p>
              ) : (
                <div className='max-h-32 space-y-1 overflow-y-auto rounded-lg border border-line bg-surface-raised p-2'>
                  {skills.map(skill => (
                    <label
                      key={skill.id}
                      className='flex cursor-pointer items-center gap-2 rounded-md px-1.5 py-1 text-xs hover:bg-interactive-hover'
                    >
                      <input
                        type='checkbox'
                        checked={skillIds.includes(skill.id)}
                        onChange={() =>
                          toggleItem(skillIds, setSkillIds, skill.id)
                        }
                        className='h-3.5 w-3.5 rounded border-line'
                      />
                      <span className='min-w-0 truncate text-ink'>
                        {skill.name}
                      </span>
                      <span className='ms-auto text-[10px] text-ink-muted'>
                        v{skill.version}
                      </span>
                    </label>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </form>
    </ModalShell>
  );
};
