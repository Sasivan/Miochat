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
import {
  AlertTriangle,
  CheckCircle2,
  Compass,
  Layers,
  Loader2,
  Scale,
  ShieldAlert,
  Square,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import {
  Button,
  ModalShell,
  modalFieldClass,
  modalLabelClass,
} from '@/components/ui';
import { fusionApi } from '@/utils/api';
import { extractApiError } from '@/utils/gatewayIntelligence';
import type {
  FusionAvailability,
  FusionEstimateResult,
  FusionExecutionRecord,
  FusionRouteOutcome,
  FusionTaskPlan,
  FusionTokenUsage,
} from '@/types';

interface FusionPanelProps {
  open?: boolean;
  initialPrompt?: string;
  onClose: () => void;
  onUseSynthesis?: (text: string) => void;
}

type ResultTab =
  | 'synthesis'
  | 'drafts'
  | 'comparison'
  | 'contradictions'
  | 'evaluation'
  | 'details';

const ROUTING_MODE_OPTIONS = [
  { value: 'manual', label: 'Manual (no override)' },
  { value: 'recommended', label: 'Recommended' },
  { value: 'task-based', label: 'Task-based' },
  { value: 'capability-based', label: 'Capability-based' },
  { value: 'cost-aware', label: 'Cost-aware (local / free first)' },
  { value: 'reliability-aware', label: 'Reliability-aware' },
] as const;

function formatTokenUsage(usage?: FusionTokenUsage): string | null {
  if (!usage) return null;
  const total =
    usage.totalTokens ??
    (usage.promptTokens !== undefined || usage.completionTokens !== undefined
      ? (usage.promptTokens ?? 0) + (usage.completionTokens ?? 0)
      : undefined);
  if (total === undefined) return null;
  return `${total} tok`;
}

function statusBadgeTone(status: string): string {
  switch (status) {
    case 'succeeded':
    case 'completed':
      return 'border-emerald-500/30 bg-emerald-50/70 text-emerald-800 dark:border-emerald-400/25 dark:bg-emerald-950/30 dark:text-emerald-200';
    case 'running':
    case 'pending':
      return 'border-primary-500/30 bg-primary-50/70 text-primary-800 dark:border-primary-400/25 dark:bg-primary-950/30 dark:text-primary-200';
    case 'timed_out':
    case 'cancelled':
      return 'border-amber-500/30 bg-amber-50/70 text-amber-800 dark:border-amber-400/25 dark:bg-amber-950/30 dark:text-amber-200';
    case 'failed':
    case 'partial_synthesis_failed':
      return 'border-red-500/30 bg-red-50/70 text-red-800 dark:border-red-400/25 dark:bg-red-950/30 dark:text-red-200';
    default:
      return 'border-line bg-surface-subtle text-ink-muted';
  }
}

export const FusionPanel: React.FC<FusionPanelProps> = ({
  open = true,
  initialPrompt = '',
  onClose,
  onUseSynthesis,
}) => {
  const { t, i18n } = useTranslation();
  const titleId = useId();
  const [availability, setAvailability] = useState<FusionAvailability | null>(
    null
  );
  const [executions, setExecutions] = useState<FusionExecutionRecord[]>([]);
  const [loading, setLoading] = useState(true);

  const [prompt, setPrompt] = useState(initialPrompt);
  const [routingMode, setRoutingMode] = useState<string>('manual');
  const [taskPlan, setTaskPlan] = useState<FusionTaskPlan | null>(null);
  const [routeOutcome, setRouteOutcome] = useState<FusionRouteOutcome | null>(
    null
  );
  const [planning, setPlanning] = useState(false);

  const [selectedModelKeys, setSelectedModelKeys] = useState<string[]>([]);
  const [includeJudge, setIncludeJudge] = useState(false);
  const [judgeModelKey, setJudgeModelKey] = useState('');
  const [includeSynthesis, setIncludeSynthesis] = useState(true);
  const [synthesisModelKey, setSynthesisModelKey] = useState('');

  const [estimating, setEstimating] = useState(false);
  const [estimate, setEstimate] = useState<FusionEstimateResult | null>(null);
  const [explicitOptIn, setExplicitOptIn] = useState(false);
  const [confirmQuotaConsumption, setConfirmQuotaConsumption] = useState(false);

  const [executing, setExecuting] = useState(false);
  const [activeExecution, setActiveExecution] =
    useState<FusionExecutionRecord | null>(null);
  const [resultTab, setResultTab] = useState<ResultTab>('synthesis');
  const [elapsedMs, setElapsedMs] = useState(0);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void Promise.allSettled([
      fusionApi.getAvailability(),
      fusionApi.listExecutions(),
    ])
      .then(([availRes, execRes]) => {
        if (cancelled) return;
        if (
          availRes.status === 'fulfilled' &&
          availRes.value.success &&
          availRes.value.data
        ) {
          const data = availRes.value.data;
          setAvailability(data);
          const readyKeys = data.models
            .filter(model => model.hasAdapter && !model.inCooldown)
            .map(model => model.key);
          if (readyKeys.length >= data.limits.minModels) {
            setSelectedModelKeys(
              readyKeys.slice(0, Math.min(2, data.limits.maxModels))
            );
          }
          if (readyKeys.length > 0) {
            setSynthesisModelKey(readyKeys[0]);
            setJudgeModelKey(readyKeys[Math.min(1, readyKeys.length - 1)]);
          }
        }
        if (
          execRes.status === 'fulfilled' &&
          execRes.value.success &&
          execRes.value.data
        ) {
          setExecutions(execRes.value.data);
          if (execRes.value.data.length > 0) {
            setActiveExecution(execRes.value.data[0]);
          }
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open]);

  const clearEstimate = () => {
    setEstimate(null);
    setExplicitOptIn(false);
    setConfirmQuotaConsumption(false);
  };

  const toggleModelKey = (key: string) => {
    clearEstimate();
    setSelectedModelKeys(prev => {
      if (prev.includes(key)) {
        return prev.filter(item => item !== key);
      }
      const maxModels = availability?.limits.maxModels ?? 5;
      if (prev.length >= maxModels) return prev;
      return [...prev, key];
    });
  };

  const providerDiversity = useMemo(() => {
    const ids = new Set(
      selectedModelKeys.map(k => k.split(':')[0]?.trim() || 'unknown')
    );
    return {
      count: ids.size,
      providers: [...ids].sort(),
    };
  }, [selectedModelKeys]);

  const readyModels = useMemo(
    () =>
      (availability?.models ?? []).filter(
        model => model.hasAdapter && !model.inCooldown
      ),
    [availability?.models]
  );

  useEffect(() => {
    if (
      !open ||
      !executing ||
      !activeExecution?.executionId ||
      activeExecution.status !== 'running'
    ) {
      return;
    }
    const targetId = activeExecution.executionId;
    const startedAt = new Date(activeExecution.createdAt).getTime();
    let stopped = false;

    const elapsedTimer = setInterval(() => {
      if (!stopped && Number.isFinite(startedAt)) {
        setElapsedMs(Math.max(0, Date.now() - startedAt));
      }
    }, 200);

    const pollOnce = async () => {
      try {
        const res = await fusionApi.getExecution(targetId);
        if (stopped || !res.success || !res.data) return;
        const record = res.data;
        setActiveExecution(record);
        setExecutions(prev => [
          record,
          ...prev.filter(e => e.executionId !== record.executionId),
        ]);
        if (record.status !== 'running') {
          setExecuting(false);
          setResultTab(
            record.synthesis?.content
              ? 'synthesis'
              : record.evaluation && record.evaluation.mode !== 'skipped'
                ? 'evaluation'
                : 'drafts'
          );
          if (record.status === 'cancelled') {
            toast.success(
              t('chat.fusion.cancelled', 'Fusion execution cancelled')
            );
          } else if (record.status === 'failed') {
            toast.error(
              t('chat.fusion.executeFailed', 'Failed to execute fusion request')
            );
          } else {
            toast.success(
              t('chat.fusion.executeSuccess', 'Multi-model fusion completed')
            );
          }
        }
      } catch {
        // Retry on next interval tick while active
      }
    };

    const timer = setInterval(() => {
      void pollOnce();
    }, 300);

    return () => {
      stopped = true;
      clearInterval(timer);
      clearInterval(elapsedTimer);
    };
  }, [
    open,
    executing,
    activeExecution?.executionId,
    activeExecution?.status,
    activeExecution?.createdAt,
    t,
  ]);

  const handlePreviewPlanAndRoute = async () => {
    if (!prompt.trim() || planning) return;
    setPlanning(true);
    try {
      const planRes = await fusionApi.planTask(prompt.trim());
      if (planRes.success && planRes.data) {
        setTaskPlan(planRes.data);
        const routeRes = await fusionApi.routeDecision({
          mode: routingMode,
          taskCategory: planRes.data.taskCategory,
          requiredCapabilities: planRes.data.requiredCapabilities,
          selectedModelKey: selectedModelKeys[0],
          includeAllRegisteredProviders: true,
          promptSummary: prompt.trim().slice(0, 200),
        });
        if (routeRes.success && routeRes.data) {
          setRouteOutcome(routeRes.data);
        }
      }
    } catch (error) {
      toast.error(
        extractApiError(
          error,
          t(
            'chat.fusion.planFailed',
            'Unable to preview task plan and routing decision'
          )
        )
      );
    } finally {
      setPlanning(false);
    }
  };

  const minModels = availability?.limits.minModels ?? 2;
  const maxModels = availability?.limits.maxModels ?? 5;
  const canEstimate =
    Boolean(availability?.enabled) &&
    prompt.trim().length > 0 &&
    selectedModelKeys.length >= minModels &&
    selectedModelKeys.length <= maxModels &&
    (!includeJudge || Boolean(judgeModelKey)) &&
    (!includeSynthesis || Boolean(synthesisModelKey)) &&
    !estimating &&
    !executing;

  const handleEstimate = async () => {
    if (!canEstimate) return;
    setEstimating(true);
    clearEstimate();
    try {
      const res = await fusionApi.estimate({
        prompt: prompt.trim(),
        modelKeys: selectedModelKeys,
        includeJudge,
        ...(includeJudge ? { judgeModelKey } : {}),
        includeSynthesis,
        ...(includeSynthesis ? { synthesisModelKey } : {}),
      });
      if (!res.success || !res.data) {
        throw new Error(res.error || 'Estimate failed');
      }
      setEstimate(res.data);
    } catch (error) {
      toast.error(
        extractApiError(
          error,
          t('chat.fusion.estimateFailed', 'Failed to estimate fusion request')
        )
      );
    } finally {
      setEstimating(false);
    }
  };

  const canExecute =
    Boolean(estimate) &&
    explicitOptIn &&
    confirmQuotaConsumption &&
    prompt.trim().length > 0 &&
    !executing;

  const handleExecute = async () => {
    if (!estimate || !canExecute) return;
    setExecuting(true);
    setElapsedMs(0);
    try {
      const res = await fusionApi.startExecution({
        estimateId: estimate.estimateId,
        confirmationToken: estimate.confirmationToken,
        explicitOptIn: true,
        confirmQuotaConsumption: true,
        prompt: prompt.trim(),
      });
      if (!res.success || !res.data) {
        throw new Error(res.error || 'Execution failed');
      }
      const record = res.data;
      setActiveExecution(record);
      setExecutions(prev => [
        record,
        ...prev.filter(e => e.executionId !== record.executionId),
      ]);
      clearEstimate();
      if (record.status !== 'running') {
        setExecuting(false);
        toast.success(
          t('chat.fusion.executeSuccess', 'Multi-model fusion completed')
        );
      }
    } catch (error) {
      setExecuting(false);
      toast.error(
        extractApiError(
          error,
          t('chat.fusion.executeFailed', 'Failed to execute fusion request')
        )
      );
    }
  };

  const handleCancelActive = async (executionId: string) => {
    try {
      const res = await fusionApi.cancelExecution(executionId);
      if (res.success && res.data?.cancelled) {
        setExecuting(false);
        const refreshed = await fusionApi
          .getExecution(executionId)
          .catch(() => null);
        if (refreshed?.success && refreshed.data) {
          const updated = refreshed.data;
          setActiveExecution(updated);
          setExecutions(prev =>
            prev.map(e => (e.executionId === updated.executionId ? updated : e))
          );
        } else {
          setActiveExecution(prev =>
            prev && prev.executionId === executionId
              ? { ...prev, status: 'cancelled' }
              : prev
          );
        }
        toast.success(t('chat.fusion.cancelled', 'Fusion execution cancelled'));
      }
    } catch (error) {
      toast.error(
        extractApiError(
          error,
          t('chat.fusion.cancelFailed', 'Unable to cancel fusion execution')
        )
      );
    }
  };

  if (!open) return null;

  const isRunning = executing || activeExecution?.status === 'running';
  const rubric = activeExecution?.evaluation?.rubric;
  const contradictionCount =
    rubric?.contradictions.length ??
    activeExecution?.comparison?.contradictions.length ??
    0;

  return (
    <ModalShell
      titleId={titleId}
      testId='fusion-modal'
      widthClassName='max-w-4xl'
      title={
        <span className='inline-flex items-center gap-2'>
          <Layers className='h-5 w-5 text-primary-600 dark:text-primary-400' />
          {t('chat.fusion.title', 'Opt-In Multi-Model Fusion')}
        </span>
      }
      subtitle={t(
        'chat.fusion.subtitle',
        'Run multiple models in parallel with optional independent judging and synthesis. Never triggered automatically.'
      )}
      onClose={onClose}
      footer={
        <Button type='button' variant='outline' onClick={onClose}>
          {t('common.close')}
        </Button>
      }
    >
      {loading ? (
        <div className='flex items-center justify-center py-8 text-xs text-ink-muted'>
          <Loader2 className='h-4 w-4 animate-spin me-2' />
          {t('common.loading', 'Loading...')}
        </div>
      ) : (
        <div className='space-y-4'>
          {!availability?.enabled && (
            <div
              data-testid='fusion-disabled-banner'
              className='flex items-start gap-2.5 rounded-xl border border-amber-500/30 bg-amber-50/70 px-3.5 py-3 text-xs text-amber-900 dark:border-amber-400/25 dark:bg-amber-950/30 dark:text-amber-200'
            >
              <ShieldAlert className='mt-0.5 h-4 w-4 shrink-0' />
              <div className='space-y-0.5'>
                <p className='font-semibold'>
                  {t(
                    'chat.fusion.disabledTitle',
                    'Multi-Model Fusion is Disabled (Fail-Closed)'
                  )}
                </p>
                <p>
                  {t(
                    'chat.fusion.disabledBody',
                    'Enable FUSION_ENABLED=true on the server to unlock explicit two-step estimate and opt-in fusion execution. Automatic fusion remains disabled.'
                  )}
                </p>
              </div>
            </div>
          )}

          {availability?.enabled && (
            <div className='space-y-4 rounded-xl border border-line p-4'>
              <div>
                <label
                  htmlFor='fusion-prompt-input'
                  className={modalLabelClass}
                >
                  {t('chat.fusion.promptLabel', 'Fusion Prompt')}
                </label>
                <textarea
                  id='fusion-prompt-input'
                  data-testid='fusion-prompt-input'
                  rows={3}
                  value={prompt}
                  onChange={event => {
                    setPrompt(event.target.value);
                    clearEstimate();
                  }}
                  placeholder={t(
                    'chat.fusion.promptPlaceholder',
                    'Enter the prompt to evaluate across selected models...'
                  )}
                  className={modalFieldClass}
                />
              </div>

              <div className='flex flex-wrap items-end gap-3 rounded-lg border border-line bg-surface-subtle p-3'>
                <div className='min-w-[180px] flex-1'>
                  <label
                    htmlFor='fusion-routing-mode-select'
                    className={modalLabelClass}
                  >
                    {t('chat.fusion.routingModeLabel', 'Router Policy Preview')}
                  </label>
                  <select
                    id='fusion-routing-mode-select'
                    data-testid='fusion-routing-mode-select'
                    value={routingMode}
                    onChange={event => setRoutingMode(event.target.value)}
                    className={modalFieldClass}
                  >
                    {ROUTING_MODE_OPTIONS.map(opt => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
                <Button
                  type='button'
                  size='sm'
                  variant='outline'
                  data-testid='fusion-plan-preview-btn'
                  disabled={!prompt.trim() || planning}
                  onClick={() => void handlePreviewPlanAndRoute()}
                >
                  {planning ? (
                    <Loader2 className='me-1.5 h-3.5 w-3.5 animate-spin' />
                  ) : (
                    <Compass className='me-1.5 h-3.5 w-3.5' />
                  )}
                  {t('chat.fusion.previewPlanBtn', 'Plan & Explain Route')}
                </Button>
                {(taskPlan || routeOutcome) && (
                  <div
                    data-testid='fusion-plan-summary'
                    className='w-full space-y-1 border-t border-line pt-2 text-[11px] text-ink-muted'
                  >
                    {taskPlan && (
                      <p>
                        <strong className='text-ink'>Planner:</strong>{' '}
                        {taskPlan.taskCategory} · {taskPlan.complexity} ·
                        Recommended mode: {taskPlan.recommendedMode}
                        {taskPlan.suggestFusion
                          ? ' · Multi-model comparison may help (opt-in only)'
                          : ''}
                      </p>
                    )}
                    {routeOutcome && (
                      <p>
                        <strong className='text-ink'>
                          Router ({routeOutcome.mode}):
                        </strong>{' '}
                        {routeOutcome.selectedKey ?? 'no eligible candidate'} ·{' '}
                        {routeOutcome.policy}
                        {routeOutcome.excluded.length > 0
                          ? ` · ${routeOutcome.excluded.length} excluded`
                          : ''}
                      </p>
                    )}
                  </div>
                )}
              </div>

              <div className='grid gap-4 md:grid-cols-2'>
                <div>
                  <div className='mb-1 flex items-center justify-between gap-2'>
                    <p className={modalLabelClass}>
                      {t('chat.fusion.proposerModelsLabel', {
                        min: minModels,
                        max: maxModels,
                        defaultValue: `Proposer models (${minModels}–${maxModels})`,
                      })}
                    </p>
                    <span
                      data-testid='fusion-provider-diversity'
                      className='text-[11px] tabular-nums text-ink-muted'
                    >
                      {
                        availability.models.filter(
                          m => m.hasAdapter && !m.inCooldown
                        ).length
                      }{' '}
                      eligible / {availability.models.length} registered ·{' '}
                      {providerDiversity.count} provider
                      {providerDiversity.count === 1 ? '' : 's'}
                    </span>
                  </div>
                  <div
                    data-testid='fusion-model-list'
                    className='max-h-52 overflow-y-auto divide-y divide-line rounded-lg border border-line scrollbar-thin'
                  >
                    {availability.models.map(model => {
                      const checked = selectedModelKeys.includes(model.key);
                      const modelReady = model.hasAdapter && !model.inCooldown;
                      const disabled =
                        !modelReady ||
                        (!checked && selectedModelKeys.length >= maxModels);
                      return (
                        <label
                          key={model.key}
                          className={`flex items-start gap-2 px-2.5 py-2 text-xs ${
                            disabled
                              ? 'cursor-not-allowed opacity-50'
                              : 'cursor-pointer hover:bg-interactive-hover'
                          }`}
                        >
                          <input
                            type='checkbox'
                            data-testid={`fusion-model-checkbox-${model.key}`}
                            checked={checked}
                            disabled={disabled}
                            onChange={() => toggleModelKey(model.key)}
                            className='mt-0.5'
                          />
                          <div className='min-w-0 flex-1'>
                            <div className='truncate font-medium text-ink'>
                              {model.modelId}
                            </div>
                            <div className='truncate text-[11px] tabular-nums text-ink-muted'>
                              {model.providerId} · {model.verificationStatus}
                              {model.inCooldown
                                ? ` · ${t('chat.routing.cooldownActive', 'Cooldown active')}`
                                : !model.hasAdapter
                                  ? ` · ${t('evaluations.harness.unavailable', 'Unavailable')}`
                                  : model.hasCredential === false
                                    ? ` · ${t('chat.fusion.missingKey', 'No key saved')}`
                                    : ''}
                            </div>
                          </div>
                        </label>
                      );
                    })}
                  </div>
                </div>

                <div className='space-y-3'>
                  <div className='rounded-lg border border-line p-2.5 space-y-2'>
                    <label className='flex items-start gap-2 text-xs text-ink cursor-pointer'>
                      <input
                        type='checkbox'
                        data-testid='fusion-include-judge-checkbox'
                        checked={includeJudge}
                        onChange={event => {
                          setIncludeJudge(event.target.checked);
                          clearEstimate();
                        }}
                        className='mt-0.5'
                      />
                      <span className='inline-flex items-center gap-1'>
                        <Scale className='h-3.5 w-3.5 text-ink-muted' />
                        {t(
                          'chat.fusion.includeJudgeLabel',
                          'Include separate Judge evaluation model (+1 request)'
                        )}
                      </span>
                    </label>
                    {includeJudge && (
                      <div>
                        <label
                          htmlFor='fusion-judge-select'
                          className={modalLabelClass}
                        >
                          {t('chat.fusion.judgeModelLabel', 'Judge model')}
                        </label>
                        <select
                          id='fusion-judge-select'
                          data-testid='fusion-judge-select'
                          value={judgeModelKey}
                          onChange={event => {
                            setJudgeModelKey(event.target.value);
                            clearEstimate();
                          }}
                          className={modalFieldClass}
                        >
                          <option value=''>—</option>
                          {readyModels.map(model => (
                            <option
                              key={`judge-${model.key}`}
                              value={model.key}
                            >
                              {model.modelId} ({model.providerId})
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                  </div>

                  <div className='rounded-lg border border-line p-2.5 space-y-2'>
                    <label className='flex items-start gap-2 text-xs text-ink cursor-pointer'>
                      <input
                        type='checkbox'
                        data-testid='fusion-include-synthesis-checkbox'
                        checked={includeSynthesis}
                        onChange={event => {
                          setIncludeSynthesis(event.target.checked);
                          clearEstimate();
                        }}
                        className='mt-0.5'
                      />
                      <span>
                        {t(
                          'chat.fusion.includeSynthesisLabel',
                          'Include Synthesizer model (+1 request)'
                        )}
                      </span>
                    </label>
                    {includeSynthesis && (
                      <div>
                        <label
                          htmlFor='fusion-synthesis-select'
                          className={modalLabelClass}
                        >
                          {t(
                            'chat.fusion.synthesisModelLabel',
                            'Synthesis model'
                          )}
                        </label>
                        <select
                          id='fusion-synthesis-select'
                          data-testid='fusion-synthesis-select'
                          value={synthesisModelKey}
                          onChange={event => {
                            setSynthesisModelKey(event.target.value);
                            clearEstimate();
                          }}
                          className={modalFieldClass}
                        >
                          <option value=''>—</option>
                          {readyModels.map(model => (
                            <option
                              key={`synth-${model.key}`}
                              value={model.key}
                            >
                              {model.modelId} ({model.providerId})
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                  </div>

                  <Button
                    type='button'
                    data-testid='fusion-estimate-btn'
                    disabled={!canEstimate}
                    onClick={() => void handleEstimate()}
                  >
                    {estimating && (
                      <Loader2 className='me-1.5 h-4 w-4 animate-spin' />
                    )}
                    {t(
                      'chat.fusion.estimateButton',
                      'Step 1: Estimate Requests & Tokens'
                    )}
                  </Button>
                </div>
              </div>

              {estimate && (
                <div
                  data-testid='fusion-estimate-card'
                  className='space-y-3 rounded-xl border border-amber-500/30 bg-amber-50/40 p-3.5 text-xs dark:border-amber-400/25 dark:bg-amber-950/20'
                >
                  <div className='flex flex-wrap items-center justify-between gap-2 font-medium text-ink tabular-nums'>
                    <span>
                      {t('chat.fusion.estimatedRequests', {
                        count: estimate.estimatedRequestCount,
                        defaultValue: `Estimated requests: ${estimate.estimatedRequestCount} (proposers${estimate.includeJudge ? ' + judge' : ''}${estimate.includeSynthesis ? ' + synthesis' : ''})`,
                      })}
                    </span>
                    <span className='text-ink-muted'>
                      {t('chat.fusion.quotaLabel', 'Quota')}:{' '}
                      {estimate.quotaStatus} ·{' '}
                      {t('chat.fusion.costLabel', 'Cost')}:{' '}
                      {estimate.estimatedCostUsd === null
                        ? t('chat.fusion.costUnknown', 'Unknown (unmetered)')
                        : `$${estimate.estimatedCostUsd.toFixed(4)}`}
                    </span>
                  </div>
                  {(estimate.estimatedInputTokens !== undefined ||
                    estimate.estimatedOutputTokens !== undefined) && (
                    <p className='text-[11px] tabular-nums text-ink-muted'>
                      Heuristic token estimate: ~
                      {estimate.estimatedInputTokens ?? 0} input / ~
                      {estimate.estimatedOutputTokens ?? 0} output tokens
                      {estimate.providerDiversity
                        ? ` · ${estimate.providerDiversity.distinctProviders} distinct provider(s): ${estimate.providerDiversity.providerIds.join(', ')}`
                        : ''}
                    </p>
                  )}
                  <p className='text-amber-800 dark:text-amber-200'>
                    <AlertTriangle className='me-1 inline h-3.5 w-3.5' />
                    {estimate.quotaWarning}
                  </p>
                  <p className='text-[11px] tabular-nums text-ink-muted'>
                    {t('chat.fusion.expiresAt', 'Estimate expires')}:{' '}
                    {new Intl.DateTimeFormat(i18n.language, {
                      timeStyle: 'medium',
                    }).format(new Date(estimate.expiresAt))}
                  </p>

                  <div className='space-y-2 border-t border-line pt-2.5'>
                    <label className='flex items-start gap-2 cursor-pointer text-ink'>
                      <input
                        type='checkbox'
                        data-testid='fusion-opt-in-checkbox'
                        checked={explicitOptIn}
                        onChange={event =>
                          setExplicitOptIn(event.target.checked)
                        }
                        className='mt-0.5'
                      />
                      <span>
                        {t(
                          'chat.fusion.confirmOptIn',
                          'I explicitly opt in to running multiple models and optional judge/synthesis steps for this prompt.'
                        )}
                      </span>
                    </label>
                    <label className='flex items-start gap-2 cursor-pointer text-ink'>
                      <input
                        type='checkbox'
                        data-testid='fusion-quota-checkbox'
                        checked={confirmQuotaConsumption}
                        onChange={event =>
                          setConfirmQuotaConsumption(event.target.checked)
                        }
                        className='mt-0.5'
                      />
                      <span>
                        {t(
                          'chat.fusion.confirmQuota',
                          'I understand this will consume quota across the selected provider models.'
                        )}
                      </span>
                    </label>
                  </div>

                  <Button
                    type='button'
                    data-testid='fusion-execute-btn'
                    disabled={!canExecute}
                    onClick={() => void handleExecute()}
                  >
                    {executing ? (
                      <Loader2 className='me-1.5 h-4 w-4 animate-spin' />
                    ) : (
                      <CheckCircle2 className='me-1.5 h-4 w-4' />
                    )}
                    {t(
                      'chat.fusion.executeButton',
                      'Step 2: Execute Multi-Model Fusion'
                    )}
                  </Button>
                </div>
              )}
            </div>
          )}

          {activeExecution && (
            <div
              data-testid='fusion-execution-result'
              className='space-y-3 rounded-xl border border-line p-4 text-xs'
            >
              {/* Execution Monitor Header */}
              <div className='flex flex-wrap items-center justify-between gap-2'>
                <div className='flex flex-wrap items-center gap-2 font-medium text-ink tabular-nums'>
                  <span
                    className={`rounded-md border px-2 py-0.5 text-[11px] font-semibold ${statusBadgeTone(activeExecution.status)}`}
                  >
                    {activeExecution.status}
                  </span>
                  <span>
                    {activeExecution.proposerResponses.length} /{' '}
                    {activeExecution.modelKeys.length}{' '}
                    {t('chat.fusion.proposersCount', 'proposers')}
                  </span>
                  {isRunning && elapsedMs > 0 && (
                    <span className='text-ink-muted'>
                      · {(elapsedMs / 1000).toFixed(1)}s
                    </span>
                  )}
                </div>
                <div className='flex items-center gap-2'>
                  {isRunning && (
                    <Button
                      type='button'
                      size='sm'
                      variant='outline'
                      data-testid='fusion-cancel-btn'
                      onClick={() =>
                        void handleCancelActive(activeExecution.executionId)
                      }
                    >
                      <Square className='me-1 h-3 w-3' />
                      {t('common.cancel')}
                    </Button>
                  )}
                  {onUseSynthesis && activeExecution.synthesis?.content && (
                    <Button
                      type='button'
                      size='sm'
                      variant='outline'
                      data-testid='fusion-use-synthesis-btn'
                      onClick={() => {
                        const content = activeExecution.synthesis?.content;
                        if (content) onUseSynthesis(content);
                        onClose();
                      }}
                    >
                      {t('chat.fusion.insertSynthesis', 'Insert into composer')}
                    </Button>
                  )}
                </div>
              </div>

              {/* Per-proposer Monitor Strip */}
              <div
                data-testid='fusion-monitor-grid'
                className='grid gap-2 sm:grid-cols-2 lg:grid-cols-3'
              >
                {activeExecution.modelKeys.map(key => {
                  const resp = activeExecution.proposerResponses.find(
                    r => r.modelKey === key
                  );
                  const state =
                    resp?.status ?? (isRunning ? 'running' : 'pending');
                  const tok = formatTokenUsage(resp?.usage);
                  return (
                    <div
                      key={`monitor-${key}`}
                      className='rounded-lg border border-line bg-surface-subtle p-2.5 space-y-1'
                    >
                      <div className='flex items-center justify-between gap-2'>
                        <span className='truncate font-medium text-ink'>
                          {key}
                        </span>
                        <span
                          className={`shrink-0 rounded border px-1.5 py-0.5 text-[10px] font-medium ${statusBadgeTone(state)}`}
                        >
                          {state}
                        </span>
                      </div>
                      <div className='flex items-center justify-between text-[11px] tabular-nums text-ink-muted'>
                        <span>
                          {typeof resp?.latencyMs === 'number'
                            ? `${resp.latencyMs}ms`
                            : '—'}
                        </span>
                        {tok && <span>{tok}</span>}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Comparison Workspace Tabs */}
              <div
                role='tablist'
                aria-label='Fusion result tabs'
                className='flex flex-wrap gap-1 border-b border-line pb-2'
              >
                {(
                  [
                    ['synthesis', 'Final synthesis'],
                    ['drafts', 'Individual drafts'],
                    ['comparison', 'Comparison'],
                    [
                      'contradictions',
                      `Contradictions (${contradictionCount})`,
                    ],
                    ['evaluation', 'Evaluation'],
                    ['details', 'Execution details'],
                  ] as Array<[ResultTab, string]>
                ).map(([tabKey, label]) => {
                  const active = resultTab === tabKey;
                  return (
                    <button
                      key={tabKey}
                      type='button'
                      role='tab'
                      aria-selected={active}
                      data-testid={`fusion-tab-${tabKey}`}
                      onClick={() => setResultTab(tabKey)}
                      className={`rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 ${
                        active
                          ? 'bg-primary-600 text-white dark:bg-primary-500'
                          : 'text-ink-muted hover:bg-interactive-hover hover:text-ink'
                      }`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>

              {/* Tab Content */}
              {resultTab === 'synthesis' && (
                <div className='space-y-2'>
                  {activeExecution.synthesis?.fallbackSynthesis && (
                    <p className='text-[11px] text-amber-700 dark:text-amber-300'>
                      Fallback synthesis: Judge evaluation used deterministic
                      fallback comparison.
                    </p>
                  )}
                  {activeExecution.synthesis?.content ? (
                    <pre
                      data-testid='fusion-synthesis-output'
                      className='max-h-64 overflow-y-auto whitespace-pre-wrap rounded-lg border border-line bg-surface-subtle p-3 font-sans text-xs text-ink'
                    >
                      {activeExecution.synthesis.content}
                    </pre>
                  ) : (
                    <p className='text-ink-muted'>
                      {activeExecution.synthesis?.error ||
                        `Synthesis status: ${activeExecution.synthesis?.status ?? 'skipped'}. Review individual drafts or comparison tabs.`}
                    </p>
                  )}
                </div>
              )}

              {resultTab === 'drafts' && (
                <div className='grid gap-2.5 md:grid-cols-2'>
                  {activeExecution.proposerResponses.length === 0 ? (
                    <p className='text-ink-muted'>
                      No proposer drafts completed yet.
                    </p>
                  ) : (
                    activeExecution.proposerResponses.map(response => {
                      const tok = formatTokenUsage(response.usage);
                      return (
                        <div
                          key={response.modelKey}
                          className='rounded-lg border border-line p-3 space-y-1.5'
                        >
                          <div className='flex items-center justify-between gap-2 tabular-nums'>
                            <span className='truncate font-medium text-ink'>
                              {response.modelKey}
                            </span>
                            <span className='shrink-0 text-[11px] text-ink-muted'>
                              {response.status}
                              {typeof response.latencyMs === 'number'
                                ? ` · ${response.latencyMs}ms`
                                : ''}
                              {tok ? ` · ${tok}` : ''}
                            </span>
                          </div>
                          {response.error ? (
                            <p className='text-red-600 dark:text-red-400'>
                              {response.error}
                            </p>
                          ) : (
                            <pre className='max-h-56 overflow-y-auto whitespace-pre-wrap font-sans text-ink-muted'>
                              {response.content}
                            </pre>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              )}

              {resultTab === 'comparison' && activeExecution.comparison && (
                <div className='space-y-2'>
                  <p className='text-ink'>
                    {activeExecution.comparison.consensusSummary}
                  </p>
                  {activeExecution.comparison.agreements.length > 0 && (
                    <div className='space-y-1'>
                      <p className='font-semibold text-emerald-700 dark:text-emerald-300'>
                        {t('chat.fusion.agreements', 'Agreements')}
                      </p>
                      <ul className='list-disc ps-4 text-ink-muted'>
                        {activeExecution.comparison.agreements.map(item => (
                          <li key={item}>{item}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {activeExecution.comparison.omissions.length > 0 && (
                    <div className='space-y-1'>
                      <p className='font-semibold text-ink'>
                        {t('chat.fusion.omissions', 'Unique / Omissions')}
                      </p>
                      <ul className='list-disc ps-4 text-ink-muted'>
                        {activeExecution.comparison.omissions.map(item => (
                          <li key={item}>{item}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {(activeExecution.comparison.uncertaintySignals?.length ??
                    0) > 0 && (
                    <div className='space-y-1'>
                      <p className='font-semibold text-amber-700 dark:text-amber-300'>
                        Uncertainty signals
                      </p>
                      <ul className='list-disc ps-4 text-ink-muted'>
                        {activeExecution.comparison.uncertaintySignals?.map(
                          item => (
                            <li key={item}>{item}</li>
                          )
                        )}
                      </ul>
                    </div>
                  )}
                </div>
              )}

              {resultTab === 'contradictions' && (
                <div className='space-y-2'>
                  {(rubric?.contradictions.length ??
                    activeExecution.comparison?.contradictions.length ??
                    0) > 0 ? (
                    <ul className='list-disc ps-4 space-y-1 text-amber-800 dark:text-amber-200'>
                      {(
                        rubric?.contradictions ??
                        activeExecution.comparison?.contradictions ??
                        []
                      ).map(item => (
                        <li key={item}>{item}</li>
                      ))}
                    </ul>
                  ) : (
                    <p className='text-ink-muted'>
                      No contradictions were detected across completed drafts.
                    </p>
                  )}
                </div>
              )}

              {resultTab === 'evaluation' && (
                <div className='space-y-3'>
                  <div className='flex flex-wrap items-center justify-between gap-2 text-ink-muted'>
                    <span>
                      Judge mode:{' '}
                      <strong className='text-ink'>
                        {activeExecution.evaluation?.mode ?? 'skipped'}
                      </strong>
                      {activeExecution.evaluation?.fallbackUsed
                        ? ' (deterministic fallback)'
                        : ''}
                    </span>
                    <span>
                      Confidence:{' '}
                      <strong className='text-ink'>
                        {rubric?.confidence ?? 'unknown'}
                      </strong>
                    </span>
                  </div>
                  {activeExecution.evaluation?.error && (
                    <p className='text-amber-700 dark:text-amber-300'>
                      {activeExecution.evaluation.error}
                    </p>
                  )}
                  <div className='grid gap-2 sm:grid-cols-3'>
                    {(
                      [
                        ['Correctness', rubric?.correctness],
                        ['Completeness', rubric?.completeness],
                        ['Evidence', rubric?.evidence],
                        ['Logical consistency', rubric?.logicalConsistency],
                        ['Task relevance', rubric?.taskRelevance],
                        [
                          'Instruction compliance',
                          rubric?.instructionCompliance,
                        ],
                      ] as Array<[string, number | null | undefined]>
                    ).map(([label, score]) => (
                      <div
                        key={label}
                        className='rounded-lg border border-line bg-surface-subtle p-2.5 tabular-nums'
                      >
                        <p className='text-[11px] text-ink-muted'>{label}</p>
                        <p className='font-semibold text-ink'>
                          {typeof score === 'number'
                            ? `${score} / 10`
                            : 'Not scored'}
                        </p>
                      </div>
                    ))}
                  </div>
                  {(rubric?.unsupportedClaims.length ?? 0) > 0 && (
                    <div>
                      <p className='font-semibold text-red-700 dark:text-red-300'>
                        Unsupported claims
                      </p>
                      <ul className='list-disc ps-4 text-ink-muted'>
                        {rubric?.unsupportedClaims.map(item => (
                          <li key={item}>{item}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {(rubric?.missingInformation.length ?? 0) > 0 && (
                    <div>
                      <p className='font-semibold text-ink'>
                        Missing information
                      </p>
                      <ul className='list-disc ps-4 text-ink-muted'>
                        {rubric?.missingInformation.map(item => (
                          <li key={item}>{item}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}

              {resultTab === 'details' && (
                <dl className='grid gap-2 sm:grid-cols-2 tabular-nums text-[11px]'>
                  <div className='rounded-lg border border-line p-2'>
                    <dt className='text-ink-muted'>Execution ID</dt>
                    <dd className='truncate font-mono text-ink'>
                      {activeExecution.executionId}
                    </dd>
                  </div>
                  <div className='rounded-lg border border-line p-2'>
                    <dt className='text-ink-muted'>Requests (est / actual)</dt>
                    <dd className='text-ink'>
                      {activeExecution.estimatedRequestCount ?? '—'} /{' '}
                      {activeExecution.actualRequestCount ?? '—'}
                    </dd>
                  </div>
                  <div className='rounded-lg border border-line p-2'>
                    <dt className='text-ink-muted'>Provider diversity</dt>
                    <dd className='text-ink'>
                      {activeExecution.providerDiversity
                        ? `${activeExecution.providerDiversity.distinctProviders} (${activeExecution.providerDiversity.providerIds.join(', ')})`
                        : '—'}
                    </dd>
                  </div>
                  <div className='rounded-lg border border-line p-2'>
                    <dt className='text-ink-muted'>
                      Heuristic tokens (in / out)
                    </dt>
                    <dd className='text-ink'>
                      ~{activeExecution.estimatedInputTokens ?? '—'} / ~
                      {activeExecution.estimatedOutputTokens ?? '—'}
                    </dd>
                  </div>
                  {activeExecution.plannerSummary && (
                    <div className='rounded-lg border border-line p-2 sm:col-span-2'>
                      <dt className='text-ink-muted'>Planner classification</dt>
                      <dd className='text-ink'>
                        {activeExecution.plannerSummary.taskCategory} ·{' '}
                        {activeExecution.plannerSummary.complexity} ·{' '}
                        {activeExecution.plannerSummary.recommendedMode}
                      </dd>
                    </div>
                  )}
                  {activeExecution.promptSha256 && (
                    <div className='rounded-lg border border-line p-2 sm:col-span-2'>
                      <dt className='text-ink-muted'>Prompt SHA-256</dt>
                      <dd className='truncate font-mono text-ink'>
                        {activeExecution.promptSha256}
                      </dd>
                    </div>
                  )}
                </dl>
              )}
            </div>
          )}

          {executions.length > 1 && (
            <div className='border-t border-line pt-3 text-xs'>
              <p className='mb-1.5 font-medium text-ink'>
                {t(
                  'chat.fusion.historyTitle',
                  'Recent Fusion Executions (inspect without re-executing)'
                )}
              </p>
              <div className='divide-y divide-line rounded-lg border border-line'>
                {executions.slice(0, 8).map(exec => (
                  <button
                    key={exec.executionId}
                    type='button'
                    onClick={() => {
                      setActiveExecution(exec);
                      setResultTab(
                        exec.synthesis?.content
                          ? 'synthesis'
                          : exec.evaluation &&
                              exec.evaluation.mode !== 'skipped'
                            ? 'evaluation'
                            : 'drafts'
                      );
                    }}
                    className='flex w-full items-center justify-between gap-2 px-3 py-2 text-start hover:bg-interactive-hover tabular-nums'
                  >
                    <span className='truncate font-mono text-ink'>
                      {exec.executionId}
                    </span>
                    <span className='shrink-0 text-ink-muted'>
                      {exec.status} · {exec.modelKeys.length} models ·{' '}
                      {new Intl.DateTimeFormat(i18n.language, {
                        dateStyle: 'short',
                        timeStyle: 'short',
                      }).format(new Date(exec.createdAt))}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </ModalShell>
  );
};
