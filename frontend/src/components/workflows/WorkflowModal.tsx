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

import React, { useEffect, useId, useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import {
  AlertTriangle,
  ArrowDown,
  ArrowRight,
  ArrowUp,
  Bot,
  CheckCircle2,
  GitBranch,
  Plus,
  Trash2,
  Wrench,
} from 'lucide-react';
import {
  Button,
  ModalShell,
  Switch,
  modalFieldClass,
  modalLabelClass,
} from '@/components/ui';
import {
  agentsApi,
  toolsApi,
  workflowsApi,
  type CustomAgent,
  type ToolRegistryEntry,
  type Workflow,
  type WorkflowConditionOp,
  type WorkflowInput,
  type WorkflowStep,
  type WorkflowStepType,
} from '@/utils/api';
import {
  WORKFLOW_CONDITION_OPS,
  WORKFLOW_DEFAULT_TIMEOUT_MS,
  buildWorkflowEdges,
  createDefaultStep,
  parseJsonObjectField,
  validateWorkflowInput,
} from '@/utils/s6cWorkflowHelpers';

interface WorkflowModalProps {
  workflow: Workflow | null;
  onClose: () => void;
  onSaved: (workflow: Workflow) => void;
}

export const WorkflowModal: React.FC<WorkflowModalProps> = ({
  workflow,
  onClose,
  onSaved,
}) => {
  const titleId = useId();
  const [name, setName] = useState(workflow?.name ?? '');
  const [description, setDescription] = useState(workflow?.description ?? '');
  const [enabled, setEnabled] = useState(workflow?.enabled ?? true);
  const [maxRunTimeoutMs, setMaxRunTimeoutMs] = useState(
    String(workflow?.maxRunTimeoutMs ?? WORKFLOW_DEFAULT_TIMEOUT_MS)
  );
  const [steps, setSteps] = useState<WorkflowStep[]>(() =>
    workflow?.steps?.length
      ? workflow.steps.map(step => ({
          ...step,
          ...(step.argsTemplate
            ? { argsTemplate: { ...step.argsTemplate } }
            : {}),
          ...(step.expression ? { expression: { ...step.expression } } : {}),
        }))
      : [createDefaultStep('agent', 1)]
  );
  const [argsTextByIndex, setArgsTextByIndex] = useState<Record<number, string>>(
    () => {
      const initial: Record<number, string> = {};
      (workflow?.steps ?? []).forEach((step, idx) => {
        if (step.type === 'tool') {
          initial[idx] = JSON.stringify(step.argsTemplate ?? {}, null, 2);
        }
      });
      return initial;
    }
  );

  const [agents, setAgents] = useState<CustomAgent[]>([]);
  const [tools, setTools] = useState<ToolRegistryEntry[]>([]);
  const [saving, setSaving] = useState(false);
  const [validationShown, setValidationShown] = useState(false);

  useEffect(() => {
    let active = true;
    void Promise.allSettled([agentsApi.list(), toolsApi.getRegistry()]).then(
      ([agentsRes, toolsRes]) => {
        if (!active) return;
        if (
          agentsRes.status === 'fulfilled' &&
          agentsRes.value.success &&
          agentsRes.value.data
        ) {
          setAgents(agentsRes.value.data);
        }
        if (
          toolsRes.status === 'fulfilled' &&
          toolsRes.value.success &&
          toolsRes.value.data
        ) {
          setTools(toolsRes.value.data.tools ?? []);
        }
      }
    );
    return () => {
      active = false;
    };
  }, []);

  const assembled = useMemo((): {
    payload: WorkflowInput;
    jsonErrors: string[];
  } => {
    const jsonErrors: string[] = [];
    const hydratedSteps = steps.map((step, idx) => {
      if (step.type !== 'tool') return step;
      const raw = argsTextByIndex[idx] ?? JSON.stringify(step.argsTemplate ?? {});
      const parsed = parseJsonObjectField(
        raw,
        `Step "${step.id || idx + 1}" arguments`
      );
      if (parsed.error) {
        jsonErrors.push(parsed.error);
        return step;
      }
      return { ...step, argsTemplate: parsed.value ?? {} };
    });

    const timeout = Number(maxRunTimeoutMs);
    return {
      payload: {
        name: name.trim(),
        description: description.trim(),
        enabled,
        maxRunTimeoutMs:
          Number.isFinite(timeout) && timeout > 0
            ? Math.round(timeout)
            : WORKFLOW_DEFAULT_TIMEOUT_MS,
        steps: hydratedSteps,
      },
      jsonErrors,
    };
  }, [argsTextByIndex, description, enabled, maxRunTimeoutMs, name, steps]);

  const validation = useMemo(() => {
    const result = validateWorkflowInput(assembled.payload);
    return {
      ...result,
      valid: result.valid && assembled.jsonErrors.length === 0,
      errors: [...assembled.jsonErrors, ...result.errors],
    };
  }, [assembled]);

  const edges = useMemo(() => buildWorkflowEdges(steps), [steps]);

  const addStep = (type: WorkflowStepType) => {
    const nextIndex = steps.length + 1;
    let candidate = createDefaultStep(type, nextIndex);
    const existingIds = new Set(steps.map(step => step.id));
    let suffix = nextIndex;
    while (existingIds.has(candidate.id)) {
      suffix += 1;
      candidate = createDefaultStep(type, suffix);
    }
    setSteps(prev => {
      const updated = [...prev, candidate];
      if (type === 'tool') {
        setArgsTextByIndex(prevArgs => ({
          ...prevArgs,
          [updated.length - 1]: '{}',
        }));
      }
      return updated;
    });
  };

  const updateStep = (index: number, patch: Partial<WorkflowStep>) => {
    setSteps(prev =>
      prev.map((step, idx) => (idx === index ? { ...step, ...patch } : step))
    );
  };

  const removeStep = (index: number) => {
    const removedId = steps[index]?.id;
    setSteps(prev =>
      prev
        .filter((_, idx) => idx !== index)
        .map(step => ({
          ...step,
          ...(step.nextStepId === removedId ? { nextStepId: undefined } : {}),
          ...(step.thenStepId === removedId ? { thenStepId: undefined } : {}),
          ...(step.elseStepId === removedId ? { elseStepId: undefined } : {}),
        }))
    );
    setArgsTextByIndex(prev => {
      const next: Record<number, string> = {};
      Object.entries(prev).forEach(([key, val]) => {
        const k = Number(key);
        if (k < index) next[k] = val;
        if (k > index) next[k - 1] = val;
      });
      return next;
    });
  };

  const moveStep = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= steps.length) return;
    setSteps(prev => {
      const copy = [...prev];
      const [moved] = copy.splice(index, 1);
      copy.splice(target, 0, moved);
      return copy;
    });
    setArgsTextByIndex(prev => {
      const next = { ...prev };
      const temp = next[index];
      next[index] = next[target];
      next[target] = temp;
      return next;
    });
  };

  const handleSave = async (event: React.FormEvent) => {
    event.preventDefault();
    setValidationShown(true);
    if (!validation.valid) {
      toast.error(validation.errors[0] || 'Fix validation errors before saving.');
      return;
    }

    setSaving(true);
    try {
      const res = workflow
        ? await workflowsApi.update(workflow.id, assembled.payload)
        : await workflowsApi.create(assembled.payload);
      if (!res.success || !res.data) {
        throw new Error(res.error || 'Failed to save workflow');
      }
      toast.success(workflow ? 'Workflow updated' : 'Workflow created');
      onSaved(res.data);
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : 'Failed to save workflow'
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <ModalShell
      onClose={onClose}
      titleId={titleId}
      title={workflow ? 'Edit Workflow' : 'Create Workflow'}
      subtitle='Chain agent, tool, and structured condition steps into a validated DAG. Expressions use safe operators only — no eval or arbitrary code execution.'
      widthClassName='max-w-3xl'
      testId='workflow-modal'
      footer={
        <div className='flex w-full flex-wrap items-center justify-between gap-2'>
          <Button
            type='button'
            size='sm'
            variant='outline'
            data-testid='workflow-validate-button'
            onClick={() => {
              setValidationShown(true);
              if (validation.valid) {
                toast.success('Workflow definition is valid');
              } else {
                toast.error(validation.errors[0]);
              }
            }}
          >
            <CheckCircle2 className='h-3.5 w-3.5' />
            Validate
          </Button>
          <div className='flex items-center gap-2'>
            <Button type='button' variant='ghost' onClick={onClose}>
              Cancel
            </Button>
            <Button
              type='submit'
              form='workflow-builder-form'
              disabled={saving}
              data-testid='workflow-save-button'
            >
              {saving
                ? 'Saving...'
                : workflow
                  ? 'Save Changes'
                  : 'Create Workflow'}
            </Button>
          </div>
        </div>
      }
    >
      <form
        id='workflow-builder-form'
        onSubmit={handleSave}
        className='space-y-5'
      >
        <div className='space-y-5'>
            <div className='grid grid-cols-1 gap-4 sm:grid-cols-2'>
              <div>
                <label htmlFor='wf-name' className={modalLabelClass}>
                  Workflow Name
                </label>
                <input
                  id='wf-name'
                  type='text'
                  value={name}
                  onChange={e => setName(e.target.value)}
                  placeholder='e.g. Triage & Summarize'
                  data-testid='workflow-name-input'
                  className={modalFieldClass}
                  required
                />
              </div>
              <div>
                <label htmlFor='wf-timeout' className={modalLabelClass}>
                  Max Run Timeout (ms)
                </label>
                <input
                  id='wf-timeout'
                  type='number'
                  min={1000}
                  max={600000}
                  value={maxRunTimeoutMs}
                  onChange={e => setMaxRunTimeoutMs(e.target.value)}
                  className={modalFieldClass}
                />
              </div>
            </div>

            <div>
              <label htmlFor='wf-desc' className={modalLabelClass}>
                Description
              </label>
              <input
                id='wf-desc'
                type='text'
                value={description}
                onChange={e => setDescription(e.target.value)}
                placeholder='Optional summary of what this workflow automates'
                data-testid='workflow-description-input'
                className={modalFieldClass}
              />
            </div>

            <div className='flex items-center justify-between rounded-xl border border-line bg-surface-sunken/50 px-3.5 py-2.5'>
              <div>
                <p className='text-sm font-medium text-ink'>Enabled</p>
                <p className='text-xs text-ink-muted'>
                  Disabled workflows cannot start new runs.
                </p>
              </div>
              <Switch
                checked={enabled}
                onChange={setEnabled}
                aria-label='Enable workflow'
              />
            </div>

            {/* DAG flow strip */}
            {steps.length > 0 && (
              <div className='rounded-xl border border-line bg-surface-sunken/40 p-3'>
                <p className='mb-2 text-[11px] font-medium uppercase tracking-wide text-ink-muted'>
                  Execution Graph Preview
                </p>
                <div className='flex flex-wrap items-center gap-2 text-xs'>
                  {steps.map((step, idx) => {
                    const outEdges = edges.filter(edge => edge.from === step.id);
                    return (
                      <div
                        key={`${step.id}-${idx}`}
                        className='flex items-center gap-1.5 rounded-lg border border-line bg-surface-raised px-2.5 py-1.5'
                      >
                        <span className='font-mono text-[11px] text-ink'>
                          {step.id}
                        </span>
                        <span className='text-[10px] uppercase text-ink-muted'>
                          {step.type}
                        </span>
                        {outEdges.length > 0 && (
                          <span className='flex items-center gap-1 text-[10px] text-ink-muted'>
                            <ArrowRight className='h-3 w-3' />
                            {outEdges
                              .map(edge => `${edge.label}:${edge.to}`)
                              .join(', ')}
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Add step toolbar */}
            <div className='flex flex-wrap items-center justify-between gap-2'>
              <h3 className='text-sm font-medium text-ink'>
                Steps ({steps.length})
              </h3>
              <div className='flex flex-wrap gap-2'>
                <Button
                  type='button'
                  size='sm'
                  variant='outline'
                  data-testid='workflow-add-agent-step'
                  onClick={() => addStep('agent')}
                >
                  <Bot className='h-3.5 w-3.5' />
                  Add Agent Step
                </Button>
                <Button
                  type='button'
                  size='sm'
                  variant='outline'
                  data-testid='workflow-add-tool-step'
                  onClick={() => addStep('tool')}
                >
                  <Wrench className='h-3.5 w-3.5' />
                  Add Tool Step
                </Button>
                <Button
                  type='button'
                  size='sm'
                  variant='outline'
                  data-testid='workflow-add-condition-step'
                  onClick={() => addStep('condition')}
                >
                  <GitBranch className='h-3.5 w-3.5' />
                  Add Condition
                </Button>
              </div>
            </div>

            {/* Step cards */}
            <div className='space-y-3'>
              {steps.map((step, index) => {
                const otherSteps = steps.filter(
                  (candidate, candidateIndex) => candidateIndex !== index
                );
                const selectedOp = WORKFLOW_CONDITION_OPS.find(
                  op => op.value === step.expression?.op
                );
                return (
                  <div
                    key={index}
                    data-testid={`workflow-step-editor-${index}`}
                    className='space-y-3 rounded-xl border border-line bg-surface-raised p-4'
                  >
                    <div className='flex flex-wrap items-center justify-between gap-2 border-b border-line pb-2.5'>
                      <div className='flex items-center gap-2'>
                        {step.type === 'agent' ? (
                          <Bot className='h-4 w-4 text-primary-500' />
                        ) : step.type === 'tool' ? (
                          <Wrench className='h-4 w-4 text-amber-500' />
                        ) : (
                          <GitBranch className='h-4 w-4 text-emerald-500' />
                        )}
                        <span className='text-xs font-semibold uppercase tracking-wide text-ink-muted'>
                          Step {index + 1} · {step.type}
                        </span>
                      </div>
                      <div className='flex items-center gap-1'>
                        <Button
                          type='button'
                          size='sm'
                          variant='ghost'
                          aria-label={`Move step ${step.id} up`}
                          disabled={index === 0}
                          onClick={() => moveStep(index, -1)}
                        >
                          <ArrowUp className='h-3.5 w-3.5' />
                        </Button>
                        <Button
                          type='button'
                          size='sm'
                          variant='ghost'
                          aria-label={`Move step ${step.id} down`}
                          disabled={index === steps.length - 1}
                          onClick={() => moveStep(index, 1)}
                        >
                          <ArrowDown className='h-3.5 w-3.5' />
                        </Button>
                        <Button
                          type='button'
                          size='sm'
                          variant='ghost'
                          aria-label={`Remove step ${step.id}`}
                          className='text-red-600 hover:text-red-700 dark:text-red-400'
                          disabled={steps.length <= 1}
                          onClick={() => removeStep(index)}
                        >
                          <Trash2 className='h-3.5 w-3.5' />
                        </Button>
                      </div>
                    </div>

                    <div className='grid grid-cols-1 gap-3 sm:grid-cols-4'>
                      <div>
                        <label
                          htmlFor={`step-id-${index}`}
                          className={modalLabelClass}
                        >
                          Step ID
                        </label>
                        <input
                          id={`step-id-${index}`}
                          type='text'
                          value={step.id}
                          onChange={e =>
                            updateStep(index, { id: e.target.value })
                          }
                          data-testid={`workflow-step-id-${index}`}
                          className={`${modalFieldClass} font-mono text-xs`}
                        />
                      </div>
                      <div className='sm:col-span-1'>
                        <label
                          htmlFor={`step-name-${index}`}
                          className={modalLabelClass}
                        >
                          Label
                        </label>
                        <input
                          id={`step-name-${index}`}
                          type='text'
                          value={step.name ?? ''}
                          onChange={e =>
                            updateStep(index, { name: e.target.value })
                          }
                          className={modalFieldClass}
                        />
                      </div>
                      <div>
                        <label
                          htmlFor={`step-timeout-${index}`}
                          className={modalLabelClass}
                        >
                          Timeout (ms)
                        </label>
                        <input
                          id={`step-timeout-${index}`}
                          type='number'
                          min={500}
                          max={300000}
                          value={step.timeoutMs ?? 30000}
                          onChange={e =>
                            updateStep(index, {
                              timeoutMs: Number(e.target.value) || 30000,
                            })
                          }
                          className={modalFieldClass}
                        />
                      </div>
                      <div>
                        <label
                          htmlFor={`step-retry-${index}`}
                          className={modalLabelClass}
                        >
                          Retries
                        </label>
                        <input
                          id={`step-retry-${index}`}
                          type='number'
                          min={0}
                          max={3}
                          value={step.retryCount ?? 0}
                          onChange={e =>
                            updateStep(index, {
                              retryCount: Math.max(
                                0,
                                Math.min(3, Number(e.target.value) || 0)
                              ),
                            })
                          }
                          className={modalFieldClass}
                        />
                      </div>
                    </div>

                    {step.type === 'agent' && (
                      <div className='space-y-3'>
                        <div className='grid grid-cols-1 gap-3 sm:grid-cols-2'>
                          <div>
                            <label
                              htmlFor={`step-agent-${index}`}
                              className={modalLabelClass}
                            >
                              Agent
                            </label>
                            <select
                              id={`step-agent-${index}`}
                              value={step.agentId ?? ''}
                              onChange={e =>
                                updateStep(index, { agentId: e.target.value })
                              }
                              data-testid={`workflow-step-agent-${index}`}
                              className={modalFieldClass}
                            >
                              <option value=''>Select an agent...</option>
                              {agents.map(agent => (
                                <option key={agent.id} value={agent.id}>
                                  {agent.name}
                                  {agent.enabled ? '' : ' (disabled)'}
                                </option>
                              ))}
                            </select>
                          </div>
                          <div>
                            <label
                              htmlFor={`step-next-${index}`}
                              className={modalLabelClass}
                            >
                              Next Step
                            </label>
                            <select
                              id={`step-next-${index}`}
                              value={step.nextStepId ?? ''}
                              onChange={e =>
                                updateStep(index, {
                                  nextStepId: e.target.value || undefined,
                                })
                              }
                              data-testid={`workflow-step-next-${index}`}
                              className={modalFieldClass}
                            >
                              <option value=''>End workflow</option>
                              {otherSteps.map(other => (
                                <option key={other.id} value={other.id}>
                                  {other.id}
                                </option>
                              ))}
                            </select>
                          </div>
                        </div>
                        <div>
                          <label
                            htmlFor={`step-prompt-${index}`}
                            className={modalLabelClass}
                          >
                            Prompt Template
                          </label>
                          <textarea
                            id={`step-prompt-${index}`}
                            rows={2}
                            value={step.promptTemplate ?? ''}
                            onChange={e =>
                              updateStep(index, {
                                promptTemplate: e.target.value,
                              })
                            }
                            placeholder='Summarize: {{input.text}} using {{vars.tone}}'
                            data-testid={`workflow-step-prompt-${index}`}
                            className={`${modalFieldClass} font-mono text-xs`}
                          />
                          <div className='mt-1.5 flex flex-wrap gap-1.5'>
                            {[
                              '{{input.prompt}}',
                              '{{vars.mode}}',
                              ...steps
                                .slice(0, index)
                                .map(prev => `{{steps.${prev.id}.output}}`),
                            ].map(chip => (
                              <button
                                key={chip}
                                type='button'
                                onClick={() =>
                                  updateStep(index, {
                                    promptTemplate: `${step.promptTemplate ?? ''}${
                                      step.promptTemplate ? ' ' : ''
                                    }${chip}`,
                                  })
                                }
                                className='rounded-md border border-line bg-surface-sunken px-2 py-0.5 font-mono text-[10px] text-ink-muted hover:text-ink'
                              >
                                <Plus className='me-0.5 inline h-2.5 w-2.5' />
                                {chip}
                              </button>
                            ))}
                          </div>
                        </div>
                      </div>
                    )}

                    {step.type === 'tool' && (
                      <div className='space-y-3'>
                        <div className='grid grid-cols-1 gap-3 sm:grid-cols-3'>
                          <div>
                            <label
                              htmlFor={`step-tool-${index}`}
                              className={modalLabelClass}
                            >
                              Tool
                            </label>
                            <select
                              id={`step-tool-${index}`}
                              value={step.toolName ?? ''}
                              onChange={e =>
                                updateStep(index, { toolName: e.target.value })
                              }
                              data-testid={`workflow-step-tool-${index}`}
                              className={modalFieldClass}
                            >
                              <option value=''>Select a tool...</option>
                              {tools.map(tool => (
                                <option key={tool.name} value={tool.name}>
                                  {tool.name} ({tool.permissionTier})
                                </option>
                              ))}
                            </select>
                          </div>
                          <div>
                            <label
                              htmlFor={`step-perm-${index}`}
                              className={modalLabelClass}
                            >
                              Permission Mode
                            </label>
                            <select
                              id={`step-perm-${index}`}
                              value={step.permissionMode ?? 'ask'}
                              onChange={e =>
                                updateStep(index, {
                                  permissionMode: e.target.value as
                                    | 'ask'
                                    | 'auto_safe'
                                    | 'restricted',
                                })
                              }
                              className={modalFieldClass}
                            >
                              <option value='ask'>Ask before side effects</option>
                              <option value='auto_safe'>
                                Auto-approve safe reads
                              </option>
                              <option value='restricted'>Restricted</option>
                            </select>
                          </div>
                          <div>
                            <label
                              htmlFor={`step-next-${index}`}
                              className={modalLabelClass}
                            >
                              Next Step
                            </label>
                            <select
                              id={`step-next-${index}`}
                              value={step.nextStepId ?? ''}
                              onChange={e =>
                                updateStep(index, {
                                  nextStepId: e.target.value || undefined,
                                })
                              }
                              data-testid={`workflow-step-next-${index}`}
                              className={modalFieldClass}
                            >
                              <option value=''>End workflow</option>
                              {otherSteps.map(other => (
                                <option key={other.id} value={other.id}>
                                  {other.id}
                                </option>
                              ))}
                            </select>
                          </div>
                        </div>
                        <div>
                          <label
                            htmlFor={`step-args-${index}`}
                            className={modalLabelClass}
                          >
                            Arguments Template (JSON)
                          </label>
                          <textarea
                            id={`step-args-${index}`}
                            rows={3}
                            value={
                              argsTextByIndex[index] ??
                              JSON.stringify(step.argsTemplate ?? {}, null, 2)
                            }
                            onChange={e =>
                              setArgsTextByIndex(prev => ({
                                ...prev,
                                [index]: e.target.value,
                              }))
                            }
                            placeholder='{"query": "{{input.topic}}"}'
                            data-testid={`workflow-step-args-${index}`}
                            className={`${modalFieldClass} font-mono text-xs`}
                          />
                        </div>
                      </div>
                    )}

                    {step.type === 'condition' && (
                      <div className='space-y-3'>
                        <div className='grid grid-cols-1 gap-3 sm:grid-cols-3'>
                          <div>
                            <label
                              htmlFor={`step-left-${index}`}
                              className={modalLabelClass}
                            >
                              Left Operand
                            </label>
                            <input
                              id={`step-left-${index}`}
                              type='text'
                              value={step.expression?.left ?? ''}
                              onChange={e =>
                                updateStep(index, {
                                  expression: {
                                    op: step.expression?.op ?? 'exists',
                                    ...(step.expression?.right !== undefined
                                      ? { right: step.expression.right }
                                      : {}),
                                    left: e.target.value,
                                  },
                                })
                              }
                              placeholder='{{steps.step_1.output}}'
                              data-testid={`workflow-step-left-${index}`}
                              className={`${modalFieldClass} font-mono text-xs`}
                            />
                          </div>
                          <div>
                            <label
                              htmlFor={`step-op-${index}`}
                              className={modalLabelClass}
                            >
                              Operator
                            </label>
                            <select
                              id={`step-op-${index}`}
                              value={step.expression?.op ?? 'exists'}
                              onChange={e => {
                                const nextOp = e.target
                                  .value as WorkflowConditionOp;
                                const opDef = WORKFLOW_CONDITION_OPS.find(
                                  op => op.value === nextOp
                                );
                                updateStep(index, {
                                  expression: {
                                    left: step.expression?.left ?? '',
                                    op: nextOp,
                                    ...(opDef?.needsRight
                                      ? { right: step.expression?.right ?? '' }
                                      : {}),
                                  },
                                });
                              }}
                              data-testid={`workflow-step-op-${index}`}
                              className={modalFieldClass}
                            >
                              {WORKFLOW_CONDITION_OPS.map(op => (
                                <option key={op.value} value={op.value}>
                                  {op.label}
                                </option>
                              ))}
                            </select>
                          </div>
                          {selectedOp?.needsRight && (
                            <div>
                              <label
                                htmlFor={`step-right-${index}`}
                                className={modalLabelClass}
                              >
                                Compare Value
                              </label>
                              <input
                                id={`step-right-${index}`}
                                type='text'
                                value={String(step.expression?.right ?? '')}
                                onChange={e =>
                                  updateStep(index, {
                                    expression: {
                                      left: step.expression?.left ?? '',
                                      op: step.expression?.op ?? 'eq',
                                      right: e.target.value,
                                    },
                                  })
                                }
                                data-testid={`workflow-step-right-${index}`}
                                className={modalFieldClass}
                              />
                            </div>
                          )}
                        </div>
                        <div className='grid grid-cols-1 gap-3 sm:grid-cols-2'>
                          <div>
                            <label
                              htmlFor={`step-then-${index}`}
                              className={modalLabelClass}
                            >
                              Then Branch Step
                            </label>
                            <select
                              id={`step-then-${index}`}
                              value={step.thenStepId ?? ''}
                              onChange={e =>
                                updateStep(index, {
                                  thenStepId: e.target.value || undefined,
                                })
                              }
                              data-testid={`workflow-step-then-${index}`}
                              className={modalFieldClass}
                            >
                              <option value=''>End workflow</option>
                              {otherSteps.map(other => (
                                <option key={other.id} value={other.id}>
                                  {other.id}
                                </option>
                              ))}
                            </select>
                          </div>
                          <div>
                            <label
                              htmlFor={`step-else-${index}`}
                              className={modalLabelClass}
                            >
                              Else Branch Step
                            </label>
                            <select
                              id={`step-else-${index}`}
                              value={step.elseStepId ?? ''}
                              onChange={e =>
                                updateStep(index, {
                                  elseStepId: e.target.value || undefined,
                                })
                              }
                              data-testid={`workflow-step-else-${index}`}
                              className={modalFieldClass}
                            >
                              <option value=''>End workflow</option>
                              {otherSteps.map(other => (
                                <option key={other.id} value={other.id}>
                                  {other.id}
                                </option>
                              ))}
                            </select>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Validation feedback */}
            {(validationShown || validation.warnings.length > 0) && (
              <div
                role='status'
                aria-live='polite'
                data-testid='workflow-validation-panel'
                className={`rounded-xl border p-3 text-xs ${
                  validation.valid
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900/50 dark:bg-emerald-950/30 dark:text-emerald-200'
                    : 'border-red-200 bg-red-50 text-red-800 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-200'
                }`}
              >
                <div className='flex items-center gap-1.5 font-medium'>
                  {validation.valid ? (
                    <CheckCircle2 className='h-4 w-4' />
                  ) : (
                    <AlertTriangle className='h-4 w-4' />
                  )}
                  <span>
                    {validation.valid
                      ? 'Workflow definition is valid DAG.'
                      : `${validation.errors.length} validation issue(s) found:`}
                  </span>
                </div>
                {!validation.valid && (
                  <ul className='mt-2 list-disc space-y-1 ps-5'>
                    {validation.errors.map((err, i) => (
                      <li key={i}>{err}</li>
                    ))}
                  </ul>
                )}
                {validation.warnings.length > 0 && (
                  <ul className='mt-2 list-disc space-y-1 ps-5 text-amber-700 dark:text-amber-300'>
                    {validation.warnings.map((warn, i) => (
                      <li key={i}>{warn}</li>
                    ))}
                  </ul>
                )}
              </div>
            )}
        </div>
      </form>
    </ModalShell>
  );
};
