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

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AlertTriangle,
  Brain,
  Check,
  ChevronDown,
  Cpu,
  Layers,
  Loader2,
  Minus,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import { toast } from 'react-hot-toast';
import {
  fusionApi,
  type ModelDeploymentView,
  type ModelRoleView,
} from '@/utils/api/fusionApi';
import { useChatStore } from '@/store/chatStore';
import type {
  ChatSessionSettings,
  FusionAvailability,
  FusionEstimateResult,
  FusionExecutionRecord,
  OllamaModel,
} from '@/types';
import { chatModelOptionKey } from '@/utils/chatModelSelection';
import { cn } from '@/utils';

export type ComposerExecutionMode = 'direct' | 'auto' | 'decision' | 'fusion';
type PopupTab = 'auto' | 'decision' | 'fusion' | 'models';

export type DecisionConfig = NonNullable<ChatSessionSettings['decisionConfig']>;
export type FusionConfig = NonNullable<ChatSessionSettings['fusionConfig']>;

interface UnifiedModeModelSelectorProps {
  executionMode: ComposerExecutionMode;
  onExecutionModeChange: (mode: ComposerExecutionMode) => void;
  models: OllamaModel[];
  selectedModelKey: string;
  onSelectModelKey: (key: string) => void;
  decisionConfig?: DecisionConfig;
  onDecisionConfigChange: (config: DecisionConfig) => void;
  fusionConfig?: FusionConfig;
  onFusionConfigChange: (config: FusionConfig) => void;
  initialPrompt?: string;
  onUseFusionSynthesis?: (text: string) => void;
  isPrivateSession?: boolean;
  isDecisionModel?: boolean;
  disabled?: boolean;
}

const DEFAULT_DECISION_CONFIG: DecisionConfig = {
  supervisorPrimaryKey: null,
  maxFallbacks: 2,
  taskFocus: 'general',
  useWorkspace: false,
};

const DEFAULT_FUSION_CONFIG: FusionConfig = {
  modelKeys: [],
  proposerCount: 2,
  synthesisModelKey: null,
  includeSynthesis: true,
  includeJudge: false,
  judgeModelKey: null,
  routingMode: 'recommended',
  showIndividualResults: true,
};

const TASK_FOCUS_OPTIONS: Array<{
  id: NonNullable<DecisionConfig['taskFocus']>;
  labelKey: string;
}> = [
  { id: 'general', labelKey: 'chat.decisionConfig.focusGeneral' },
  { id: 'coding', labelKey: 'chat.decisionConfig.focusCoding' },
  { id: 'vision', labelKey: 'chat.decisionConfig.focusVision' },
  { id: 'research', labelKey: 'chat.decisionConfig.focusResearch' },
];

const ROUTING_POLICIES: Array<{
  id: NonNullable<FusionConfig['routingMode']>;
  labelKey: string;
}> = [
  { id: 'recommended', labelKey: 'chat.fusionConfig.policyRecommended' },
  { id: 'manual', labelKey: 'chat.fusionConfig.policyManual' },
  { id: 'task-based', labelKey: 'chat.fusionConfig.policyTask' },
  { id: 'capability-based', labelKey: 'chat.fusionConfig.policyCapability' },
  { id: 'cost-aware', labelKey: 'chat.fusionConfig.policyCost' },
  { id: 'reliability-aware', labelKey: 'chat.fusionConfig.policyReliability' },
];

function providerGroupLabel(model: OllamaModel): string {
  if (model.isPersona) return 'Personas';
  if (model.isAgent) return 'Agents';
  if (model.isPlugin && (model.pluginName || model.pluginId)) {
    return model.pluginName || model.pluginId || 'Plugin';
  }
  return 'Ollama';
}

function modelCapabilityTags(
  model: OllamaModel,
  deployment?: ModelDeploymentView
): string[] {
  const tags: string[] = [];
  if (
    deployment?.capabilities?.vision?.supported === true ||
    deployment?.capabilities?.inputModalities?.includes('image') ||
    model.decisionImages === true
  ) {
    tags.push('Vision');
  }
  if (
    deployment?.capabilities?.reasoning?.supported === true ||
    model.reasoningSupport === true
  ) {
    tags.push('Reasoning');
  }
  if (deployment?.capabilities?.tools?.supported === true) {
    tags.push('Tools');
  }
  if (
    deployment?.capabilities?.coding?.supported === true ||
    model.name.toLowerCase().includes('code') ||
    model.name.toLowerCase().includes('coder')
  ) {
    tags.push('Coding');
  }
  const ctx =
    deployment?.capabilities?.contextWindow ?? model.contextLength ?? 0;
  if (ctx >= 100_000) tags.push('Long');
  return tags.slice(0, 3);
}

function deploymentKeyForModel(model: OllamaModel): string {
  if (model.isPlugin && model.pluginId)
    return `${model.pluginId}:${model.name}`;
  return `ollama:${model.name}`;
}

export const UnifiedModeModelSelector: React.FC<
  UnifiedModeModelSelectorProps
> = ({
  executionMode,
  onExecutionModeChange,
  models,
  selectedModelKey,
  onSelectModelKey,
  decisionConfig,
  onDecisionConfigChange,
  fusionConfig,
  onFusionConfigChange,
  initialPrompt = '',
  onUseFusionSynthesis,
  isPrivateSession = false,
  isDecisionModel = false,
  disabled = false,
}) => {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<PopupTab>('auto');
  const [providerFilter, setProviderFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');

  // Store connection health state (for independent Ollama retry)
  const ollamaStatus = useChatStore(state => state.ollamaStatus);
  const ollamaError = useChatStore(state => state.ollamaError);
  const retryOllama = useChatStore(state => state.retryOllama);
  const [retryingOllama, setRetryingOllama] = useState(false);

  // Lazy-loaded backend catalog / decision roles / fusion availability
  const [catalog, setCatalog] = useState<ModelDeploymentView[]>([]);
  const [decisionRole, setDecisionRole] = useState<ModelRoleView | null>(null);
  const [fusionAvailability, setFusionAvailability] =
    useState<FusionAvailability | null>(null);
  const [loadingConfig, setLoadingConfig] = useState(false);
  const [savingDecisionRole, setSavingDecisionRole] = useState(false);

  // Fusion opt-in execution state (NEVER auto-runs on open)
  const [fusionPrompt, setFusionPrompt] = useState('');
  const [fusionEstimate, setFusionEstimate] =
    useState<FusionEstimateResult | null>(null);
  const [fusionOptIn, setFusionOptIn] = useState(false);
  const [fusionBusy, setFusionBusy] = useState(false);
  const [fusionRecord, setFusionRecord] =
    useState<FusionExecutionRecord | null>(null);
  const [fusionError, setFusionError] = useState<string | null>(null);

  const rootRef = useRef<HTMLDivElement>(null);

  const effectiveDecision: DecisionConfig = {
    ...DEFAULT_DECISION_CONFIG,
    ...(decisionConfig ?? {}),
  };
  const effectiveFusion: FusionConfig = {
    ...DEFAULT_FUSION_CONFIG,
    ...(fusionConfig ?? {}),
  };

  const openPopup = (tab?: PopupTab) => {
    const resolvedTab: PopupTab =
      tab ??
      (executionMode === 'decision' && !isPrivateSession
        ? 'decision'
        : executionMode === 'fusion' && !isPrivateSession
          ? 'fusion'
          : executionMode === 'direct'
            ? 'models'
            : 'auto');
    setActiveTab(resolvedTab);
    if (resolvedTab === 'fusion' && !fusionPrompt && initialPrompt) {
      setFusionPrompt(initialPrompt);
    }
    setOpen(true);
  };

  // Listen for legacy libre:open-fusion event (e.g. from ModelSelector)
  useEffect(() => {
    const handleOpenFusion = () => {
      if (!isPrivateSession && !isDecisionModel) {
        if (initialPrompt) setFusionPrompt(initialPrompt);
        setActiveTab('fusion');
        setOpen(true);
      }
    };
    window.addEventListener('libre:open-fusion', handleOpenFusion);
    return () => {
      window.removeEventListener('libre:open-fusion', handleOpenFusion);
    };
  }, [initialPrompt, isDecisionModel, isPrivateSession]);

  // Outside click & Escape handling
  useEffect(() => {
    if (!open) return;
    const handleOutside = (event: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        setOpen(false);
        rootRef.current?.querySelector<HTMLButtonElement>('button')?.focus();
      }
    };
    window.addEventListener('mousedown', handleOutside);
    window.addEventListener('keydown', handleKey);
    return () => {
      window.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('keydown', handleKey);
    };
  }, [open]);

  // Lazy load Decision/Fusion/Models live catalog metadata when popup opens
  useEffect(() => {
    if (!open || isPrivateSession) return;

    let cancelled = false;
    const loadMeta = async () => {
      try {
        const [catalogRes, rolesRes, availabilityRes] = await Promise.all([
          fusionApi.getCatalog({ includeUnavailable: false }).catch(() => null),
          activeTab === 'decision'
            ? fusionApi.getRoles().catch(() => null)
            : Promise.resolve(null),
          activeTab === 'fusion'
            ? fusionApi.getAvailability().catch(() => null)
            : Promise.resolve(null),
        ]);
        if (cancelled) return;
        if (catalogRes?.success && catalogRes.data) {
          setCatalog(catalogRes.data.deployments);
        }
        if (rolesRes?.success && rolesRes.data) {
          const sup =
            rolesRes.data.find(r => r.role === 'decision_supervisor') ?? null;
          setDecisionRole(sup);
        }
        if (availabilityRes?.success && availabilityRes.data) {
          setFusionAvailability(availabilityRes.data);
        }
      } finally {
        if (!cancelled) setLoadingConfig(false);
      }
    };
    void loadMeta();

    return () => {
      cancelled = true;
    };
  }, [activeTab, isPrivateSession, open]);

  const catalogByKey = useMemo(() => {
    const map = new Map<string, ModelDeploymentView>();
    for (const dep of catalog) {
      map.set(dep.deploymentKey, dep);
      map.set(`${dep.providerId}:${dep.providerModelId}`, dep);
    }
    return map;
  }, [catalog]);

  // Provider grouping derived strictly from live discovered models
  const providerGroups = useMemo(() => {
    const counts = new Map<string, number>();
    for (const model of models) {
      const group = providerGroupLabel(model);
      counts.set(group, (counts.get(group) ?? 0) + 1);
    }
    return Array.from(counts.entries()).sort((a, b) =>
      a[0].localeCompare(b[0])
    );
  }, [models]);

  const filteredModels = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return models.filter(model => {
      if (
        providerFilter !== 'all' &&
        providerGroupLabel(model) !== providerFilter
      ) {
        return false;
      }
      if (!q) return true;
      return (
        model.name.toLowerCase().includes(q) ||
        (model.pluginName ?? '').toLowerCase().includes(q) ||
        (model.pluginId ?? '').toLowerCase().includes(q) ||
        (model.details?.family ?? '').toLowerCase().includes(q)
      );
    });
  }, [models, providerFilter, searchQuery]);

  const availableFusionModels = useMemo(() => {
    if (fusionAvailability && fusionAvailability.models.length > 0) {
      return fusionAvailability.models.map(entry => ({
        modelKey: entry.key,
        name: entry.modelId,
        provider: entry.providerId,
        available: entry.hasAdapter && !entry.inCooldown,
      }));
    }
    return catalog.map(dep => ({
      modelKey: dep.deploymentKey,
      name: dep.providerModelId,
      provider: dep.providerName,
      available: dep.availability === 'available',
    }));
  }, [catalog, fusionAvailability]);

  const selectedModelEntry = useMemo(
    () => models.find(m => chatModelOptionKey(m) === selectedModelKey) ?? null,
    [models, selectedModelKey]
  );

  // Selected trigger label (never displays "Direct" as a mode name)
  const triggerLabel = useMemo(() => {
    if (executionMode === 'auto') return t('chat.modes.auto');
    if (executionMode === 'decision') return t('chat.modes.decision');
    if (executionMode === 'fusion') return t('chat.modes.fusion');
    if (selectedModelEntry) {
      const parts = selectedModelEntry.name.split('/');
      return parts[parts.length - 1] || selectedModelEntry.name;
    }
    return t('chat.composer.selectModel');
  }, [executionMode, selectedModelEntry, t]);

  const handleRetryOllama = async () => {
    setRetryingOllama(true);
    try {
      await retryOllama();
    } finally {
      setRetryingOllama(false);
    }
  };

  const handleSaveDecisionUpdate = (patch: Partial<DecisionConfig>) => {
    const next = { ...effectiveDecision, ...patch };
    onDecisionConfigChange(next);
    if (executionMode !== 'decision') {
      onExecutionModeChange('decision');
    }
    if (patch.supervisorPrimaryKey !== undefined && !isPrivateSession) {
      setSavingDecisionRole(true);
      void fusionApi
        .updateRole('decision_supervisor', {
          mode: patch.supervisorPrimaryKey ? 'pinned' : 'automatic',
          primaryDeploymentKey: patch.supervisorPrimaryKey || null,
          backupDeploymentKeys:
            decisionRole?.assignment.backupDeploymentKeys ?? [],
        })
        .catch(() => {
          // Session-level decisionConfig still applies cleanly.
        })
        .finally(() => setSavingDecisionRole(false));
    }
  };

  const selectedFusionKeys = effectiveFusion.modelKeys ?? [];
  const toggleFusionModelKey = (key: string) => {
    const exists = selectedFusionKeys.includes(key);
    const maxModels = fusionAvailability?.limits.maxModels ?? 5;
    let nextKeys: string[];
    if (exists) {
      nextKeys = selectedFusionKeys.filter(k => k !== key);
    } else if (selectedFusionKeys.length >= maxModels) {
      return;
    } else {
      nextKeys = [...selectedFusionKeys, key];
    }
    setFusionEstimate(null);
    setFusionOptIn(false);
    onFusionConfigChange({
      ...effectiveFusion,
      modelKeys: nextKeys,
      proposerCount: Math.max(2, nextKeys.length),
    });
  };

  const handleEstimateFusion = async () => {
    const prompt = (fusionPrompt || initialPrompt).trim();
    if (!prompt) {
      setFusionError(t('chat.fusionConfig.promptRequired'));
      return;
    }
    const keys =
      selectedFusionKeys.length >= 2
        ? selectedFusionKeys
        : availableFusionModels
            .slice(0, effectiveFusion.proposerCount ?? 2)
            .map(m => m.modelKey);
    if (keys.length < 2) {
      setFusionError(t('chat.fusionConfig.minModelsRequired'));
      return;
    }
    setFusionBusy(true);
    setFusionError(null);
    try {
      const res = await fusionApi.estimate({
        prompt,
        modelKeys: keys,
        includeSynthesis: effectiveFusion.includeSynthesis !== false,
        synthesisModelKey: effectiveFusion.synthesisModelKey || undefined,
        includeJudge: Boolean(effectiveFusion.includeJudge),
        judgeModelKey: effectiveFusion.judgeModelKey || undefined,
      });
      if (res.success && res.data) {
        setFusionEstimate(res.data);
        setFusionOptIn(false);
      } else {
        setFusionError(res.error || t('chat.fusionConfig.estimateFailed'));
      }
    } catch (err) {
      setFusionError(
        err instanceof Error
          ? err.message
          : t('chat.fusionConfig.estimateFailed')
      );
    } finally {
      setFusionBusy(false);
    }
  };

  const handleStartFusion = async () => {
    const prompt = (fusionPrompt || initialPrompt).trim();
    if (!fusionEstimate || !fusionOptIn || !prompt) return;
    setFusionBusy(true);
    setFusionError(null);
    try {
      const res = await fusionApi.startExecution({
        estimateId: fusionEstimate.estimateId,
        confirmationToken: fusionEstimate.confirmationToken,
        explicitOptIn: true,
        confirmQuotaConsumption: true,
        prompt,
      });
      if (res.success && res.data) {
        setFusionRecord(res.data);
        toast.success(t('chat.fusionConfig.started'));
      } else {
        setFusionError(res.error || t('chat.fusionConfig.executeFailed'));
      }
    } catch (err) {
      setFusionError(
        err instanceof Error
          ? err.message
          : t('chat.fusionConfig.executeFailed')
      );
    } finally {
      setFusionBusy(false);
    }
  };

  const tabs: Array<{ id: PopupTab; labelKey: string }> = [
    { id: 'auto', labelKey: 'chat.modes.auto' },
    ...(!isPrivateSession && !isDecisionModel
      ? [
          { id: 'decision' as PopupTab, labelKey: 'chat.modes.decision' },
          { id: 'fusion' as PopupTab, labelKey: 'chat.modes.fusion' },
        ]
      : []),
    { id: 'models', labelKey: 'chat.composer.modelsTab' },
  ];

  const TriggerIcon =
    executionMode === 'auto'
      ? Sparkles
      : executionMode === 'decision'
        ? Brain
        : executionMode === 'fusion'
          ? Layers
          : Cpu;

  return (
    <div ref={rootRef} className='relative shrink-0'>
      <button
        type='button'
        disabled={disabled}
        data-testid='composer-mode-model-trigger'
        onClick={() => (open ? setOpen(false) : openPopup())}
        aria-expanded={open}
        aria-haspopup='dialog'
        className={cn(
          'flex h-8 max-w-[160px] shrink-0 items-center gap-1.5 rounded-full border border-line bg-surface-subtle/80 px-2.5 text-[11.5px] font-medium text-ink transition-colors duration-150 hover:border-primary-500/40 hover:bg-interactive-hover disabled:opacity-40 sm:max-w-[200px] dark:border-white/10 dark:bg-dark-200/70 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-primary-500/40 touch-manipulation',
          open &&
            'border-primary-500/60 bg-primary-500/10 text-primary-700 dark:border-primary-400/60 dark:text-primary-200'
        )}
      >
        <TriggerIcon
          className={cn(
            'h-3.5 w-3.5 shrink-0',
            executionMode !== 'direct'
              ? 'text-primary-600 dark:text-primary-400'
              : 'text-ink-muted'
          )}
          aria-hidden='true'
        />
        <span className='truncate'>{triggerLabel}</span>
        <ChevronDown
          className={cn(
            'h-3 w-3 shrink-0 text-ink-subtle transition-transform duration-150',
            open && 'rotate-180'
          )}
          aria-hidden='true'
        />
      </button>

      {open && (
        <div
          role='dialog'
          data-testid='composer-mode-model-popover'
          aria-label={t('chat.composer.modeAndModel')}
          className='fixed inset-x-3 bottom-20 z-40 flex max-h-[min(520px,75vh)] flex-col overflow-hidden rounded-2xl border border-line bg-surface/98 shadow-xl backdrop-blur-xl sm:absolute sm:inset-x-auto sm:bottom-full sm:inset-e-0 sm:mb-2 sm:w-[460px] dark:border-white/12 dark:bg-dark-100/98'
        >
          {/* Header */}
          <div className='flex items-center justify-between border-b border-line px-3.5 py-2.5 dark:border-white/10'>
            <div className='flex items-center gap-2'>
              <Layers
                className='h-4 w-4 text-primary-500 dark:text-primary-400'
                aria-hidden='true'
              />
              <span className='text-xs font-semibold text-ink'>
                {t('chat.composer.modeAndModel')}
              </span>
            </div>
            <button
              type='button'
              onClick={() => setOpen(false)}
              aria-label={t('common.close')}
              className='flex h-6 w-6 items-center justify-center rounded-full text-ink-subtle hover:bg-interactive-hover hover:text-ink'
            >
              <X className='h-3.5 w-3.5' aria-hidden='true' />
            </button>
          </div>

          {/* 4-tab bar: Auto | Decision | Fusion | Models */}
          <div
            role='tablist'
            className='grid border-b border-line bg-surface-subtle/50 p-1 dark:border-white/10 dark:bg-dark-200/40'
            style={{
              gridTemplateColumns: `repeat(${tabs.length}, minmax(0, 1fr))`,
            }}
          >
            {tabs.map(tab => {
              const selected = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type='button'
                  role='tab'
                  data-testid={`mode-tab-${tab.id}`}
                  aria-selected={selected}
                  onClick={() => setActiveTab(tab.id)}
                  className={cn(
                    'whitespace-nowrap rounded-lg px-2 py-1.5 text-[11.5px] font-medium transition-colors duration-150',
                    selected
                      ? 'bg-surface text-ink shadow-xs dark:bg-dark-100 dark:text-white'
                      : 'text-ink-muted hover:text-ink'
                  )}
                >
                  {t(tab.labelKey)}
                </button>
              );
            })}
          </div>

          {/* Tab content */}
          <div className='min-h-0 flex-1 overflow-y-auto p-3.5'>
            {activeTab === 'auto' && (
              <div className='space-y-3'>
                <div className='rounded-xl border border-primary-500/25 bg-primary-500/8 p-3 dark:border-primary-400/25 dark:bg-primary-500/12'>
                  <div className='flex items-center gap-2'>
                    <Sparkles className='h-4 w-4 text-primary-600 dark:text-primary-300' />
                    <span className='text-xs font-semibold text-ink'>
                      {t('chat.composer.autoTitle')}
                    </span>
                  </div>
                  <p className='mt-1 text-[11.5px] leading-relaxed text-ink-muted'>
                    {t('chat.composer.autoDescription')}
                  </p>
                </div>

                <div className='flex items-center justify-between text-[11px] text-ink-muted'>
                  <span>
                    {t('chat.composer.availablePool', {
                      count: models.length,
                      providers: providerGroups.length,
                    })}
                  </span>
                </div>

                {ollamaStatus === 'offline' && (
                  <div className='flex items-center justify-between gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-800 dark:text-amber-200'>
                    <span className='min-w-0 truncate'>
                      {t('appInitialization.ollamaOfflineShort')}
                    </span>
                    <button
                      type='button'
                      disabled={retryingOllama}
                      onClick={() => void handleRetryOllama()}
                      className='inline-flex shrink-0 items-center gap-1 rounded-md border border-amber-500/40 bg-surface px-2 py-0.5 text-[10.5px] font-medium text-ink hover:bg-interactive-hover dark:bg-dark-100'
                    >
                      <RefreshCw
                        className={cn(
                          'h-3 w-3',
                          retryingOllama && 'animate-spin'
                        )}
                      />
                      {t('appInitialization.retryOllama')}
                    </button>
                  </div>
                )}

                <button
                  type='button'
                  data-testid='confirm-mode-auto'
                  onClick={() => {
                    onExecutionModeChange('auto');
                    setOpen(false);
                  }}
                  className='flex w-full items-center justify-center gap-1.5 rounded-xl bg-primary-600 px-3 py-2 text-xs font-medium text-white transition-colors hover:bg-primary-500 dark:bg-primary-500 dark:hover:bg-primary-400'
                >
                  <Check className='h-3.5 w-3.5' />
                  {t('chat.composer.useAutoMode')}
                </button>
              </div>
            )}

            {activeTab === 'decision' && (
              <div className='space-y-3'>
                <p className='text-[11.5px] leading-relaxed text-ink-muted'>
                  {t('chat.decisionConfig.description')}
                </p>

                {loadingConfig && (
                  <div className='flex items-center gap-2 text-[11px] text-ink-subtle'>
                    <Loader2 className='h-3.5 w-3.5 animate-spin' />
                    {t('common.loading')}
                  </div>
                )}

                <div className='space-y-2.5'>
                  <div className='flex items-center justify-between gap-3'>
                    <label
                      htmlFor='decision-supervisor-select'
                      className='text-[11.5px] font-medium text-ink'
                    >
                      {t('chat.decisionConfig.supervisorModel')}
                    </label>
                    <select
                      id='decision-supervisor-select'
                      data-testid='decision-supervisor-select'
                      value={effectiveDecision.supervisorPrimaryKey ?? ''}
                      disabled={savingDecisionRole}
                      onChange={e =>
                        handleSaveDecisionUpdate({
                          supervisorPrimaryKey: e.target.value || null,
                        })
                      }
                      className='h-8 max-w-[230px] rounded-lg border border-line bg-surface-subtle px-2 text-[11.5px] text-ink focus:border-primary-500 focus:outline-hidden dark:border-white/10 dark:bg-dark-200'
                    >
                      <option value=''>
                        {t('chat.decisionConfig.autoBest')}
                      </option>
                      {catalog.map(dep => (
                        <option
                          key={dep.deploymentKey}
                          value={dep.deploymentKey}
                        >
                          {dep.providerModelId} ({dep.providerName})
                        </option>
                      ))}
                      {catalog.length === 0 &&
                        models.map(m => {
                          const key = deploymentKeyForModel(m);
                          return (
                            <option key={key} value={key}>
                              {m.name}
                            </option>
                          );
                        })}
                    </select>
                  </div>

                  <div className='flex items-center justify-between gap-3'>
                    <label
                      htmlFor='decision-fallback-select'
                      className='text-[11.5px] font-medium text-ink'
                    >
                      {t('chat.decisionConfig.fallbackLabel')}
                    </label>
                    <select
                      id='decision-fallback-select'
                      value={effectiveDecision.maxFallbacks ?? 2}
                      onChange={e =>
                        handleSaveDecisionUpdate({
                          maxFallbacks: Number(e.target.value),
                        })
                      }
                      className='h-8 rounded-lg border border-line bg-surface-subtle px-2 text-[11.5px] text-ink focus:border-primary-500 focus:outline-hidden dark:border-white/10 dark:bg-dark-200'
                    >
                      {[0, 1, 2, 3].map(n => (
                        <option key={n} value={n}>
                          {t('chat.decisionConfig.fallbackCount', { count: n })}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <span className='mb-1.5 block text-[11.5px] font-medium text-ink'>
                      {t('chat.decisionConfig.taskFocus')}
                    </span>
                    <div className='grid grid-cols-4 gap-1'>
                      {TASK_FOCUS_OPTIONS.map(opt => {
                        const selected =
                          (effectiveDecision.taskFocus ?? 'general') === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type='button'
                            aria-pressed={selected}
                            onClick={() =>
                              handleSaveDecisionUpdate({ taskFocus: opt.id })
                            }
                            className={cn(
                              'rounded-lg border px-2 py-1.5 text-[11px] font-medium transition-colors',
                              selected
                                ? 'border-primary-500/60 bg-primary-500/15 text-primary-700 dark:border-primary-400/60 dark:text-primary-200'
                                : 'border-line bg-surface-subtle/50 text-ink-muted hover:text-ink dark:border-white/10 dark:bg-dark-200/40'
                            )}
                          >
                            {t(opt.labelKey)}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className='flex items-center justify-between border-t border-line pt-2.5 dark:border-white/10'>
                    <span className='text-[11.5px] font-medium text-ink'>
                      {t('chat.decisionConfig.useWorkspace')}
                    </span>
                    <button
                      type='button'
                      role='switch'
                      aria-checked={Boolean(effectiveDecision.useWorkspace)}
                      onClick={() =>
                        handleSaveDecisionUpdate({
                          useWorkspace: !effectiveDecision.useWorkspace,
                        })
                      }
                      className={cn(
                        'relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors',
                        effectiveDecision.useWorkspace
                          ? 'border-primary-500 bg-primary-600 dark:border-primary-400 dark:bg-primary-500'
                          : 'border-line bg-surface-subtle dark:border-white/15 dark:bg-dark-200'
                      )}
                    >
                      <span
                        className={cn(
                          'inline-block h-3.5 w-3.5 rounded-full bg-white shadow-xs transition-transform',
                          effectiveDecision.useWorkspace
                            ? 'translate-x-4 rtl:-translate-x-4'
                            : 'translate-x-0.5 rtl:-translate-x-0.5'
                        )}
                      />
                    </button>
                  </div>
                </div>

                <button
                  type='button'
                  data-testid='confirm-mode-decision'
                  onClick={() => {
                    onExecutionModeChange('decision');
                    setOpen(false);
                  }}
                  className='flex w-full items-center justify-center gap-1.5 rounded-xl bg-primary-600 px-3 py-2 text-xs font-medium text-white transition-colors hover:bg-primary-500 dark:bg-primary-500 dark:hover:bg-primary-400'
                >
                  <Check className='h-3.5 w-3.5' />
                  {t('chat.decisionConfig.useDecisionMode')}
                </button>
              </div>
            )}

            {activeTab === 'fusion' && (
              <div className='space-y-3'>
                <p className='text-[11.5px] leading-relaxed text-ink-muted'>
                  {t('chat.fusionConfig.description')}
                </p>

                {loadingConfig && (
                  <div className='flex items-center gap-2 text-[11px] text-ink-subtle'>
                    <Loader2 className='h-3.5 w-3.5 animate-spin' />
                    {t('common.loading')}
                  </div>
                )}

                {/* Proposer count stepper */}
                <div className='flex items-center justify-between gap-2'>
                  <span className='text-[11.5px] font-medium text-ink'>
                    {t('chat.fusionConfig.proposers')}
                  </span>
                  <div className='inline-flex items-center gap-1 rounded-lg border border-line bg-surface-subtle p-0.5 dark:border-white/10 dark:bg-dark-200'>
                    <button
                      type='button'
                      aria-label={t('chat.fusionConfig.decreaseProposers')}
                      onClick={() => {
                        const next = Math.max(
                          2,
                          (effectiveFusion.proposerCount ?? 2) - 1
                        );
                        setFusionEstimate(null);
                        setFusionOptIn(false);
                        onFusionConfigChange({
                          ...effectiveFusion,
                          proposerCount: next,
                          modelKeys: selectedFusionKeys.slice(0, next),
                        });
                      }}
                      className='flex h-6 w-6 items-center justify-center rounded-md text-ink-muted hover:bg-interactive-hover hover:text-ink'
                    >
                      <Minus className='h-3 w-3' />
                    </button>
                    <span className='w-6 text-center text-xs font-semibold tabular-nums text-ink'>
                      {effectiveFusion.proposerCount ?? 2}
                    </span>
                    <button
                      type='button'
                      aria-label={t('chat.fusionConfig.increaseProposers')}
                      onClick={() => {
                        const max = fusionAvailability?.limits.maxModels ?? 5;
                        const next = Math.min(
                          max,
                          (effectiveFusion.proposerCount ?? 2) + 1
                        );
                        setFusionEstimate(null);
                        setFusionOptIn(false);
                        onFusionConfigChange({
                          ...effectiveFusion,
                          proposerCount: next,
                        });
                      }}
                      className='flex h-6 w-6 items-center justify-center rounded-md text-ink-muted hover:bg-interactive-hover hover:text-ink'
                    >
                      <Plus className='h-3 w-3' />
                    </button>
                  </div>
                </div>

                {/* Proposer model checklist */}
                {availableFusionModels.length > 0 && (
                  <div className='max-h-28 space-y-1 overflow-y-auto rounded-lg border border-line bg-surface-subtle/40 p-1.5 dark:border-white/10 dark:bg-dark-200/30'>
                    {availableFusionModels.map(item => {
                      const checked = selectedFusionKeys.includes(
                        item.modelKey
                      );
                      return (
                        <label
                          key={item.modelKey}
                          className='flex cursor-pointer items-center justify-between gap-2 rounded-md px-2 py-1 text-[11px] hover:bg-interactive-hover'
                        >
                          <span className='flex min-w-0 items-center gap-2'>
                            <input
                              type='checkbox'
                              checked={checked}
                              disabled={!item.available}
                              onChange={() =>
                                toggleFusionModelKey(item.modelKey)
                              }
                              className='rounded border-line text-primary-600 focus:ring-primary-500'
                            />
                            <span dir='ltr' className='truncate text-ink'>
                              {item.name}
                            </span>
                          </span>
                          <span className='shrink-0 text-[10px] text-ink-subtle'>
                            {item.provider}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                )}

                {/* Synthesis model */}
                <div className='flex items-center justify-between gap-3'>
                  <label
                    htmlFor='fusion-synthesis-select'
                    className='text-[11.5px] font-medium text-ink'
                  >
                    {t('chat.fusionConfig.synthesisModel')}
                  </label>
                  <select
                    id='fusion-synthesis-select'
                    value={effectiveFusion.synthesisModelKey ?? ''}
                    onChange={e =>
                      onFusionConfigChange({
                        ...effectiveFusion,
                        synthesisModelKey: e.target.value || null,
                        includeSynthesis: true,
                      })
                    }
                    className='h-8 max-w-[220px] rounded-lg border border-line bg-surface-subtle px-2 text-[11.5px] text-ink focus:border-primary-500 focus:outline-hidden dark:border-white/10 dark:bg-dark-200'
                  >
                    <option value=''>{t('chat.composer.thinkingAuto')}</option>
                    {availableFusionModels.map(m => (
                      <option key={m.modelKey} value={m.modelKey}>
                        {m.name}
                      </option>
                    ))}
                  </select>
                </div>

                {/* Judge optional */}
                <div className='flex items-center justify-between gap-3'>
                  <label
                    htmlFor='fusion-judge-select'
                    className='text-[11.5px] font-medium text-ink'
                  >
                    {t('chat.fusionConfig.judgeModel')}
                  </label>
                  <select
                    id='fusion-judge-select'
                    value={
                      effectiveFusion.includeJudge
                        ? (effectiveFusion.judgeModelKey ?? 'auto')
                        : ''
                    }
                    onChange={e => {
                      const val = e.target.value;
                      onFusionConfigChange({
                        ...effectiveFusion,
                        includeJudge: val !== '',
                        judgeModelKey:
                          val === '' || val === 'auto' ? null : val,
                      });
                    }}
                    className='h-8 max-w-[220px] rounded-lg border border-line bg-surface-subtle px-2 text-[11.5px] text-ink focus:border-primary-500 focus:outline-hidden dark:border-white/10 dark:bg-dark-200'
                  >
                    <option value=''>{t('chat.fusionConfig.none')}</option>
                    <option value='auto'>
                      {t('chat.composer.thinkingAuto')}
                    </option>
                    {availableFusionModels.map(m => (
                      <option key={m.modelKey} value={m.modelKey}>
                        {m.name}
                      </option>
                    ))}
                  </select>
                </div>

                {/* Router policy */}
                <div className='flex items-center justify-between gap-3'>
                  <label
                    htmlFor='fusion-policy-select'
                    className='text-[11.5px] font-medium text-ink'
                  >
                    {t('chat.fusionConfig.routerPolicy')}
                  </label>
                  <select
                    id='fusion-policy-select'
                    value={effectiveFusion.routingMode ?? 'recommended'}
                    onChange={e =>
                      onFusionConfigChange({
                        ...effectiveFusion,
                        routingMode: e.target
                          .value as FusionConfig['routingMode'],
                      })
                    }
                    className='h-8 max-w-[220px] rounded-lg border border-line bg-surface-subtle px-2 text-[11.5px] text-ink focus:border-primary-500 focus:outline-hidden dark:border-white/10 dark:bg-dark-200'
                  >
                    {ROUTING_POLICIES.map(pol => (
                      <option key={pol.id} value={pol.id}>
                        {t(pol.labelKey)}
                      </option>
                    ))}
                  </select>
                </div>

                {/* Show individual results toggle */}
                <div className='flex items-center justify-between border-t border-line pt-2 dark:border-white/10'>
                  <span className='text-[11.5px] font-medium text-ink'>
                    {t('chat.fusionConfig.showIndividual')}
                  </span>
                  <button
                    type='button'
                    role='switch'
                    aria-checked={
                      effectiveFusion.showIndividualResults !== false
                    }
                    onClick={() =>
                      onFusionConfigChange({
                        ...effectiveFusion,
                        showIndividualResults: !(
                          effectiveFusion.showIndividualResults !== false
                        ),
                      })
                    }
                    className={cn(
                      'relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors',
                      effectiveFusion.showIndividualResults !== false
                        ? 'border-primary-500 bg-primary-600 dark:border-primary-400 dark:bg-primary-500'
                        : 'border-line bg-surface-subtle dark:border-white/15 dark:bg-dark-200'
                    )}
                  >
                    <span
                      className={cn(
                        'inline-block h-3.5 w-3.5 rounded-full bg-white shadow-xs transition-transform',
                        effectiveFusion.showIndividualResults !== false
                          ? 'translate-x-4 rtl:-translate-x-4'
                          : 'translate-x-0.5 rtl:-translate-x-0.5'
                      )}
                    />
                  </button>
                </div>

                {/* Opt-in estimate + run */}
                <div className='space-y-2 border-t border-line pt-2.5 dark:border-white/10'>
                  <div className='flex items-center gap-2'>
                    <button
                      type='button'
                      disabled={fusionBusy}
                      onClick={() => void handleEstimateFusion()}
                      className='flex-1 rounded-lg border border-line bg-surface-subtle px-2.5 py-1.5 text-[11px] font-medium text-ink hover:bg-interactive-hover disabled:opacity-40 dark:border-white/10 dark:bg-dark-200'
                    >
                      {t('chat.fusionConfig.estimate')}
                    </button>
                    <button
                      type='button'
                      data-testid='confirm-mode-fusion'
                      onClick={() => {
                        onExecutionModeChange('fusion');
                        setOpen(false);
                      }}
                      className='flex-1 rounded-lg bg-primary-600 px-2.5 py-1.5 text-[11px] font-medium text-white hover:bg-primary-500 dark:bg-primary-500 dark:hover:bg-primary-400'
                    >
                      {t('chat.fusionConfig.useFusionMode')}
                    </button>
                  </div>

                  {fusionError && (
                    <p className='flex items-center gap-1.5 text-[11px] text-red-600 dark:text-red-400'>
                      <AlertTriangle className='h-3.5 w-3.5 shrink-0' />
                      {fusionError}
                    </p>
                  )}

                  {fusionEstimate && (
                    <div className='space-y-2 rounded-xl border border-amber-500/35 bg-amber-500/10 p-2.5 text-[11px] text-amber-900 dark:text-amber-100'>
                      <div className='flex items-center justify-between'>
                        <span>
                          {t('chat.fusionConfig.estimateCalls', {
                            count: fusionEstimate.estimatedRequestCount,
                          })}
                        </span>
                        <span className='tabular-nums'>
                          ~
                          {(fusionEstimate.estimatedInputTokens ?? 0) +
                            (fusionEstimate.estimatedOutputTokens ?? 0)}{' '}
                          tok
                        </span>
                      </div>
                      <label className='flex cursor-pointer items-start gap-2'>
                        <input
                          type='checkbox'
                          checked={fusionOptIn}
                          onChange={e => setFusionOptIn(e.target.checked)}
                          className='mt-0.5 rounded border-amber-500/50 text-primary-600'
                        />
                        <span>{t('chat.fusionConfig.optInConfirm')}</span>
                      </label>
                      <button
                        type='button'
                        disabled={!fusionOptIn || fusionBusy}
                        onClick={() => void handleStartFusion()}
                        className='flex w-full items-center justify-center gap-1.5 rounded-lg bg-primary-600 px-2.5 py-1.5 text-[11px] font-medium text-white hover:bg-primary-500 disabled:opacity-40'
                      >
                        {fusionBusy && (
                          <Loader2 className='h-3 w-3 animate-spin' />
                        )}
                        {t('chat.fusionConfig.runNow')}
                      </button>
                    </div>
                  )}

                  {fusionRecord?.synthesis?.content && onUseFusionSynthesis && (
                    <button
                      type='button'
                      onClick={() => {
                        onUseFusionSynthesis(
                          fusionRecord.synthesis?.content ?? ''
                        );
                        setOpen(false);
                      }}
                      className='w-full rounded-lg border border-primary-500/40 bg-primary-500/10 px-2.5 py-1.5 text-[11px] font-medium text-primary-700 hover:bg-primary-500/20 dark:text-primary-200'
                    >
                      {t('chat.fusionConfig.useSynthesis')}
                    </button>
                  )}
                </div>
              </div>
            )}

            {activeTab === 'models' && (
              <div className='space-y-2.5'>
                {/* Independent Ollama offline notice with Retry */}
                {ollamaStatus === 'offline' && (
                  <div className='flex items-center justify-between gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-800 dark:text-amber-200'>
                    <span
                      className='min-w-0 truncate'
                      title={ollamaError ?? undefined}
                    >
                      {t('appInitialization.ollamaOfflineShort')}
                    </span>
                    <button
                      type='button'
                      data-testid='retry-ollama-button'
                      disabled={retryingOllama}
                      onClick={() => void handleRetryOllama()}
                      className='inline-flex shrink-0 items-center gap-1 rounded-md border border-amber-500/40 bg-surface px-2 py-0.5 text-[10.5px] font-medium text-ink hover:bg-interactive-hover dark:bg-dark-100'
                    >
                      <RefreshCw
                        className={cn(
                          'h-3 w-3',
                          retryingOllama && 'animate-spin'
                        )}
                      />
                      {t('appInitialization.retryOllama')}
                    </button>
                  </div>
                )}

                <div className='grid grid-cols-1 gap-2.5 sm:grid-cols-[132px_minmax(0,1fr)]'>
                  {/* Provider sidebar */}
                  <div className='flex flex-row gap-1 overflow-x-auto pb-1 sm:flex-col sm:overflow-visible sm:pb-0'>
                    <button
                      type='button'
                      onClick={() => setProviderFilter('all')}
                      className={cn(
                        'flex shrink-0 items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-[11px] font-medium transition-colors',
                        providerFilter === 'all'
                          ? 'bg-primary-500/15 text-primary-700 dark:bg-primary-500/20 dark:text-primary-200'
                          : 'text-ink-muted hover:bg-interactive-hover hover:text-ink'
                      )}
                    >
                      <span className='truncate'>
                        {t('chat.composer.allModels')}
                      </span>
                      <span className='tabular-nums text-[10px] opacity-75'>
                        {models.length}
                      </span>
                    </button>
                    {providerGroups.map(([name, count]) => (
                      <button
                        key={name}
                        type='button'
                        onClick={() => setProviderFilter(name)}
                        className={cn(
                          'flex shrink-0 items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-[11px] font-medium transition-colors',
                          providerFilter === name
                            ? 'bg-primary-500/15 text-primary-700 dark:bg-primary-500/20 dark:text-primary-200'
                            : 'text-ink-muted hover:bg-interactive-hover hover:text-ink'
                        )}
                      >
                        <span className='truncate'>{name}</span>
                        <span className='tabular-nums text-[10px] opacity-75'>
                          {count}
                        </span>
                      </button>
                    ))}
                  </div>

                  {/* Search + model list */}
                  <div className='min-w-0 space-y-2'>
                    <div className='relative'>
                      <Search
                        className='pointer-events-none absolute top-1/2 inset-s-2.5 h-3.5 w-3.5 -translate-y-1/2 text-ink-subtle'
                        aria-hidden='true'
                      />
                      <input
                        type='text'
                        value={searchQuery}
                        onChange={e => setSearchQuery(e.target.value)}
                        placeholder={t('chat.composer.searchModels')}
                        className='h-8 w-full rounded-lg border border-line bg-surface-subtle ps-8 pe-2.5 text-[11.5px] text-ink placeholder:text-ink-subtle focus:border-primary-500 focus:outline-hidden dark:border-white/10 dark:bg-dark-200'
                      />
                    </div>

                    <div className='max-h-[250px] space-y-1 overflow-y-auto pe-0.5'>
                      {filteredModels.length === 0 ? (
                        <p className='py-6 text-center text-[11.5px] text-ink-subtle'>
                          {t('chat.composer.noModelsMatch')}
                        </p>
                      ) : (
                        filteredModels.map(model => {
                          const optionKey = chatModelOptionKey(model);
                          const isSelected =
                            executionMode === 'direct' &&
                            optionKey === selectedModelKey;
                          const dep = catalogByKey.get(
                            deploymentKeyForModel(model)
                          );
                          const tags = modelCapabilityTags(model, dep);
                          return (
                            <button
                              key={optionKey}
                              type='button'
                              data-testid='composer-model-option'
                              onClick={() => {
                                onSelectModelKey(optionKey);
                                onExecutionModeChange('direct');
                                setOpen(false);
                              }}
                              className={cn(
                                'flex w-full items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-start transition-colors duration-150',
                                isSelected
                                  ? 'border-primary-500/50 bg-primary-500/12 dark:border-primary-400/50 dark:bg-primary-500/15'
                                  : 'border-transparent hover:border-line hover:bg-interactive-hover dark:hover:border-white/10'
                              )}
                            >
                              <div className='flex min-w-0 items-center gap-2'>
                                <span
                                  className={cn(
                                    'flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-full border',
                                    isSelected
                                      ? 'border-primary-500 bg-primary-500 dark:border-primary-400 dark:bg-primary-400'
                                      : 'border-line dark:border-white/25'
                                  )}
                                >
                                  {isSelected && (
                                    <span className='h-1.5 w-1.5 rounded-full bg-white' />
                                  )}
                                </span>
                                <div className='min-w-0'>
                                  <span
                                    dir='ltr'
                                    className='block truncate text-[11.5px] font-medium text-ink'
                                  >
                                    {model.name}
                                  </span>
                                  {model.isUnavailable && (
                                    <span className='block text-[10px] text-amber-600 dark:text-amber-300'>
                                      {t('chat.composer.unavailable')}
                                    </span>
                                  )}
                                </div>
                              </div>
                              {tags.length > 0 && (
                                <span className='shrink-0 text-[10px] text-ink-subtle'>
                                  {tags.join(' · ')}
                                </span>
                              )}
                            </button>
                          );
                        })
                      )}
                    </div>
                  </div>
                </div>

                <div className='border-t border-line pt-2 text-[10.5px] text-ink-subtle dark:border-white/10'>
                  {t('chat.composer.manualSelectionHint')}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export default UnifiedModeModelSelector;
