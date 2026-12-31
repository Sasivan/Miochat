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

import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { useTranslation } from 'react-i18next';
import {
  AlertTriangle,
  Cpu,
  ExternalLink,
  MessageSquare,
  Plug,
  RefreshCw,
  Search,
  Settings,
  X,
} from 'lucide-react';
import { Button, EmptyState, PageHeader, PageShell } from '@/components/ui';
import { ModelRolesPanel } from '@/components/chat/ModelRolesPanel';
import { UnifiedDeploymentsPanel } from '@/components/chat/UnifiedDeploymentsPanel';
import { useChatStore } from '@/store/chatStore';
import { usePluginStore } from '@/store/pluginStore';
import {
  buildPluginProviderCatalog,
  pluginMatchesProviderFilter,
  pluginMatchesProviderSearch,
  type ProviderFilterKey,
} from '@/utils/pluginProviderCatalog';
import {
  getModelCapabilityProfile,
  modelMatchesCapabilityFilter,
  resolveModelPlugin,
  type ModelFilterKey,
} from '@/utils/modelCapabilities';
import { startNewChat } from '@/utils/appNavigation';
import type { OllamaModel, Plugin } from '@/types';
import { cn } from '@/utils';

type ModelsTab =
  'catalog' | 'deployments' | 'roles' | 'connected' | 'providers';

const MODEL_FILTERS: Array<{
  key: ModelFilterKey;
  labelKey: string;
  fallback: string;
}> = [
  { key: 'all', labelKey: 'modelsPage.filters.all', fallback: 'All' },
  { key: 'chat', labelKey: 'modelsPage.filters.chat', fallback: 'Chat' },
  { key: 'coding', labelKey: 'modelsPage.filters.coding', fallback: 'Coding' },
  {
    key: 'reasoning',
    labelKey: 'modelsPage.filters.reasoning',
    fallback: 'Reasoning',
  },
  { key: 'vision', labelKey: 'modelsPage.filters.vision', fallback: 'Vision' },
  { key: 'audio', labelKey: 'modelsPage.filters.audio', fallback: 'Audio' },
  {
    key: 'embedding',
    labelKey: 'modelsPage.filters.embedding',
    fallback: 'Embeddings',
  },
  { key: 'image', labelKey: 'modelsPage.filters.image', fallback: 'Image' },
  { key: 'local', labelKey: 'modelsPage.filters.local', fallback: 'Local' },
  {
    key: 'open-weight',
    labelKey: 'modelsPage.filters.openWeight',
    fallback: 'Open-weight',
  },
  {
    key: 'free-inference',
    labelKey: 'modelsPage.filters.freeInference',
    fallback: 'Free inference',
  },
];

const PROVIDER_FILTERS: Array<{
  key: ProviderFilterKey;
  labelKey: string;
  fallback: string;
}> = [
  { key: 'all', labelKey: 'modelsPage.providerFilters.all', fallback: 'All' },
  {
    key: 'free',
    labelKey: 'modelsPage.providerFilters.free',
    fallback: 'Free tier',
  },
  {
    key: 'trial',
    labelKey: 'modelsPage.providerFilters.trial',
    fallback: 'Trial',
  },
  {
    key: 'local',
    labelKey: 'modelsPage.providerFilters.local',
    fallback: 'Local',
  },
  {
    key: 'vision',
    labelKey: 'modelsPage.providerFilters.vision',
    fallback: 'Vision',
  },
  {
    key: 'coding',
    labelKey: 'modelsPage.providerFilters.coding',
    fallback: 'Coding',
  },
  {
    key: 'reasoning',
    labelKey: 'modelsPage.providerFilters.reasoning',
    fallback: 'Reasoning',
  },
  {
    key: 'deprecated',
    labelKey: 'modelsPage.providerFilters.deprecated',
    fallback: 'Deprecated',
  },
];

function openSettingsTab(tab: string) {
  window.dispatchEvent(
    new CustomEvent('libre:open-settings', { detail: { tab } })
  );
}

function modelKey(model: OllamaModel): string {
  if (model.isPersona) return `persona:${model.name}`;
  if (model.isPlugin && model.pluginId) {
    return `plugin:${model.pluginId}:${model.name}`;
  }
  return `ollama:${model.name}`;
}

export const ModelsPage: React.FC = () => {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const models = useChatStore(state => state.models);
  const loadModels = useChatStore(state => state.loadModels);
  const setSelectedModel = useChatStore(state => state.setSelectedModel);
  const plugins = usePluginStore(state => state.plugins);
  const pluginStatus = usePluginStore(state => state.pluginStatus);
  const loadPlugins = usePluginStore(state => state.loadPlugins);
  const loadPluginStatus = usePluginStore(state => state.loadPluginStatus);

  const [activeTab, setActiveTab] = useState<ModelsTab>('catalog');
  const [searchQuery, setSearchQuery] = useState('');
  const [modelFilter, setModelFilter] = useState<ModelFilterKey>('all');
  const [providerFilter, setProviderFilter] = useState<string>('all');
  const [catalogFilter, setCatalogFilter] = useState<ProviderFilterKey>('all');
  const [selectedEntryKey, setSelectedEntryKey] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  useEffect(() => {
    void loadModels({ quiet: true }).catch(() => {});
    void loadPlugins().catch(() => {});
    void loadPluginStatus().catch(() => {});
  }, [loadModels, loadPlugins, loadPluginStatus]);

  const statusByPluginId = useMemo(
    () => new Map(pluginStatus.map(status => [status.id, status])),
    [pluginStatus]
  );

  // Exclude persona shortcuts from the raw model catalog so models stay distinct.
  const catalogModels = useMemo(
    () => models.filter(model => !model.isPersona),
    [models]
  );

  const enrichedModels = useMemo(
    () =>
      catalogModels.map(model => {
        const plugin = resolveModelPlugin(model, plugins);
        return {
          key: modelKey(model),
          model,
          plugin,
          profile: getModelCapabilityProfile(model, plugin),
        };
      }),
    [catalogModels, plugins]
  );

  const providerOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const entry of enrichedModels) {
      const id = entry.profile.providerId || entry.profile.providerLabel;
      if (!map.has(id)) map.set(id, entry.profile.providerLabel);
    }
    return Array.from(map.entries()).sort((a, b) => a[1].localeCompare(b[1]));
  }, [enrichedModels]);

  const filteredModels = useMemo(() => {
    const q = searchQuery.trim().toLocaleLowerCase();
    return enrichedModels.filter(({ model, plugin, profile }) => {
      if (providerFilter !== 'all') {
        const id = profile.providerId || profile.providerLabel;
        if (id !== providerFilter) return false;
      }
      if (!modelMatchesCapabilityFilter(model, modelFilter, plugin)) {
        return false;
      }
      if (!q) return true;
      return [
        model.name,
        profile.providerLabel,
        profile.capabilities.join(' '),
        profile.tierLabel,
      ].some(val => val.toLocaleLowerCase().includes(q));
    });
  }, [enrichedModels, modelFilter, providerFilter, searchQuery]);

  const selectedEntry = useMemo(
    () =>
      selectedEntryKey
        ? (enrichedModels.find(entry => entry.key === selectedEntryKey) ?? null)
        : null,
    [enrichedModels, selectedEntryKey]
  );

  const connectedPlugins = useMemo(
    () =>
      plugins.filter(plugin => {
        const status = statusByPluginId.get(plugin.id);
        return Boolean(plugin.active || status?.active || status?.available);
      }),
    [plugins, statusByPluginId]
  );

  const filteredCatalogPlugins = useMemo(
    () =>
      plugins.filter(
        plugin =>
          pluginMatchesProviderFilter(plugin, catalogFilter) &&
          pluginMatchesProviderSearch(plugin, searchQuery)
      ),
    [catalogFilter, plugins, searchQuery]
  );

  const hasDeprecatedConnected = useMemo(
    () =>
      connectedPlugins.some(
        plugin =>
          plugin.availability_status === 'deprecated' ||
          Boolean(plugin.deprecated)
      ),
    [connectedPlugins]
  );

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await Promise.allSettled([
        loadModels({ quiet: true }),
        loadPlugins(),
        loadPluginStatus(),
      ]);
    } finally {
      setRefreshing(false);
    }
  };

  const handleStartChatWithModel = async (model: OllamaModel) => {
    if (model.isPlugin && model.pluginId) {
      await setSelectedModel(model.name, 'plugin', model.pluginId);
    } else if (model.isAgent && model.agentId) {
      await setSelectedModel(model.name, 'agent', model.agentId);
    } else {
      await setSelectedModel(model.name, 'ollama', null);
    }
    startNewChat(navigate);
  };

  const renderTierText = (tier: string) => {
    if (tier === 'free') return t('modelsPage.tiers.free', 'Free tier');
    if (tier === 'trial') return t('modelsPage.tiers.trial', 'Trial');
    if (tier === 'paid') return t('modelsPage.tiers.paid', 'Paid');
    if (tier === 'local') return t('modelsPage.tiers.local', 'Local');
    return t('modelsPage.unknown', 'Unknown');
  };

  const renderPluginStatusRow = (plugin: Plugin) => {
    const status = statusByPluginId.get(plugin.id);
    const modelCount = buildPluginProviderCatalog(plugin).length;
    const isDeprecated =
      plugin.availability_status === 'deprecated' || Boolean(plugin.deprecated);
    const statusText =
      plugin.active || status?.active
        ? status?.available === false
          ? t('modelsPage.status.activeUnavailable', 'Active (unreachable)')
          : t('modelsPage.status.active', 'Active')
        : t('modelsPage.status.configured', 'Inactive');

    return (
      <div
        key={plugin.id}
        data-testid='models-provider-row'
        className='flex flex-col gap-3 border-b border-line py-3.5 last:border-b-0 sm:flex-row sm:items-center sm:justify-between'
      >
        <div className='min-w-0 flex-1'>
          <div className='flex flex-wrap items-center gap-2'>
            <span className='truncate text-sm font-medium text-ink'>
              {plugin.name}
            </span>
            {isDeprecated && (
              <span className='inline-flex items-center gap-1 rounded-md border border-warning-500/30 bg-warning-500/10 px-1.5 py-0.5 text-[11px] font-medium text-warning-700 dark:text-warning-300'>
                <AlertTriangle className='h-3 w-3 shrink-0' />
                {t('modelsPage.deprecated', 'Deprecated')}
              </span>
            )}
          </div>
          <p className='mt-0.5 text-xs text-ink-muted tabular-nums'>
            {statusText}
            {' · '}
            {plugin.type}
            {' · '}
            {t('modelsPage.modelCount', {
              count: modelCount,
              defaultValue: '{{count}} models',
            })}
            {' · '}
            {renderTierText(plugin.free_tier_status || 'unknown')}
          </p>
          {plugin.deprecated && (
            <p className='mt-1 text-xs text-warning-700 dark:text-warning-300'>
              {plugin.deprecated}
            </p>
          )}
        </div>
        <div className='flex shrink-0 items-center gap-2'>
          <Button
            type='button'
            size='sm'
            variant='outline'
            onClick={() => openSettingsTab('plugins')}
          >
            <Settings className='h-3.5 w-3.5' />
            {t('modelsPage.manageProvider', 'Configure')}
          </Button>
        </div>
      </div>
    );
  };

  return (
    <PageShell width='wide'>
      <div data-testid='models-page'>
        <PageHeader
          eyebrow={t('modelsPage.eyebrow', 'Workspace')}
          title={t('modelsPage.title', 'Models & Providers')}
          description={t(
            'modelsPage.description',
            'Browse available models, inspect verified metadata, and manage connected providers without leaving your workspace.'
          )}
          meta={
            <span className='text-xs text-ink-muted tabular-nums'>
              {t('modelsPage.summaryCount', {
                models: catalogModels.length,
                providers: connectedPlugins.length,
                defaultValue:
                  '{{models}} models · {{providers}} connected providers',
              })}
            </span>
          }
          actions={
            <div className='flex flex-wrap gap-2'>
              <Button
                type='button'
                variant='outline'
                size='sm'
                onClick={() => void handleRefresh()}
                disabled={refreshing}
              >
                <RefreshCw
                  className={cn('h-4 w-4', refreshing && 'animate-spin')}
                />
                {t('common.refresh', 'Refresh')}
              </Button>
              <Button
                type='button'
                size='sm'
                onClick={() => openSettingsTab('plugins')}
              >
                <Plug className='h-4 w-4' />
                {t('modelsPage.openProviderSettings', 'Provider Settings')}
              </Button>
            </div>
          }
        />

        {hasDeprecatedConnected && (
          <div
            role='alert'
            className='mb-5 flex items-start gap-2.5 rounded-xl border border-warning-500/30 bg-warning-500/10 px-4 py-3 text-sm text-ink'
          >
            <AlertTriangle className='mt-0.5 h-4 w-4 shrink-0 text-warning-600 dark:text-warning-400' />
            <p className='min-w-0 flex-1'>
              {t(
                'modelsPage.deprecatedBanner',
                'One or more connected providers are marked deprecated. Review them in Connected Providers before relying on them for new workflows.'
              )}
            </p>
          </div>
        )}

        <div
          role='tablist'
          aria-label={t('modelsPage.tabsLabel', 'Models workspace sections')}
          className='mb-5 flex min-w-0 items-center gap-1 overflow-x-auto border-b border-line pb-px'
        >
          {(
            [
              {
                id: 'catalog',
                label: t('modelsPage.tabs.catalog', 'Model Catalog'),
                count: catalogModels.length,
              },
              {
                id: 'deployments',
                label: 'Deployments',
                count: undefined,
              },
              {
                id: 'roles',
                label: 'Model Roles',
                count: 12,
              },
              {
                id: 'connected',
                label: t('modelsPage.tabs.connected', 'Connected Providers'),
                count: connectedPlugins.length,
              },
              {
                id: 'providers',
                label: t('modelsPage.tabs.providers', 'Provider Catalog'),
                count: plugins.length,
              },
            ] as const
          ).map(tab => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type='button'
                role='tab'
                aria-selected={active}
                data-testid={`models-tab-${tab.id}`}
                onClick={() => setActiveTab(tab.id)}
                className={cn(
                  'shrink-0 border-b-2 px-3.5 py-2.5 text-sm font-medium transition-colors whitespace-nowrap outline-hidden focus-visible:ring-2 focus-visible:ring-primary-500',
                  active
                    ? 'border-ink text-ink'
                    : 'border-transparent text-ink-muted hover:text-ink'
                )}
              >
                {tab.label}
                {tab.count !== undefined && (
                  <span className='ms-1.5 font-mono text-xs tabular-nums text-ink-subtle'>
                    {tab.count}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {(activeTab === 'catalog' || activeTab === 'providers') && (
          <div className='mb-5 flex flex-col gap-3'>
            <div className='flex flex-col gap-3 sm:flex-row sm:items-center'>
              <div className='relative min-w-0 flex-1'>
                <Search
                  aria-hidden='true'
                  className='pointer-events-none absolute inset-s-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-subtle'
                />
                <input
                  type='text'
                  value={searchQuery}
                  onChange={e => setSearchQuery(e.target.value)}
                  placeholder={
                    activeTab === 'catalog'
                      ? t(
                          'modelsPage.searchModels',
                          'Search by model name, provider, or capability…'
                        )
                      : t(
                          'modelsPage.searchProviders',
                          'Search providers or model IDs…'
                        )
                  }
                  className='w-full rounded-xl border border-line bg-surface-subtle py-2.5 ps-9 pe-4 text-sm text-ink placeholder:text-ink-subtle outline-hidden focus:border-primary-500 focus:ring-2 focus:ring-primary-500/30'
                />
              </div>
              {activeTab === 'catalog' && providerOptions.length > 1 && (
                <select
                  aria-label={t(
                    'modelsPage.filterByProvider',
                    'Filter by provider'
                  )}
                  value={providerFilter}
                  onChange={e => setProviderFilter(e.target.value)}
                  className='h-10 rounded-xl border border-line bg-surface-subtle px-3 text-sm text-ink outline-hidden focus:border-primary-500 focus:ring-2 focus:ring-primary-500/30 sm:max-w-[220px]'
                >
                  <option value='all'>
                    {t('modelsPage.allProviders', 'All providers')}
                  </option>
                  {providerOptions.map(([id, label]) => (
                    <option key={id} value={id}>
                      {label}
                    </option>
                  ))}
                </select>
              )}
            </div>

            {activeTab === 'catalog' ? (
              <div
                className='flex min-w-0 flex-wrap gap-1.5'
                aria-label={t(
                  'modelsPage.capabilityFiltersLabel',
                  'Filter models by capability'
                )}
              >
                {MODEL_FILTERS.map(filter => {
                  const active = modelFilter === filter.key;
                  return (
                    <button
                      key={filter.key}
                      type='button'
                      aria-pressed={active}
                      data-testid={`models-filter-${filter.key}`}
                      onClick={() => setModelFilter(filter.key)}
                      className={cn(
                        'min-h-8 rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors outline-hidden focus-visible:ring-2 focus-visible:ring-primary-500',
                        active
                          ? 'border-ink bg-ink text-canvas'
                          : 'border-line bg-surface-subtle text-ink-muted hover:text-ink'
                      )}
                    >
                      {t(filter.labelKey, filter.fallback)}
                    </button>
                  );
                })}
              </div>
            ) : (
              <div
                className='flex min-w-0 flex-wrap gap-1.5'
                aria-label={t(
                  'modelsPage.providerFiltersLabel',
                  'Filter providers'
                )}
              >
                {PROVIDER_FILTERS.map(filter => {
                  const active = catalogFilter === filter.key;
                  return (
                    <button
                      key={filter.key}
                      type='button'
                      aria-pressed={active}
                      onClick={() => setCatalogFilter(filter.key)}
                      className={cn(
                        'min-h-8 rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors outline-hidden focus-visible:ring-2 focus-visible:ring-primary-500',
                        active
                          ? 'border-ink bg-ink text-canvas'
                          : 'border-line bg-surface-subtle text-ink-muted hover:text-ink'
                      )}
                    >
                      {t(filter.labelKey, filter.fallback)}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {activeTab === 'catalog' && (
          <div className='grid min-w-0 grid-cols-1 gap-6 lg:grid-cols-3'>
            <div
              className={cn(
                'min-w-0',
                selectedEntry ? 'lg:col-span-2' : 'lg:col-span-3'
              )}
            >
              {filteredModels.length === 0 ? (
                <EmptyState
                  icon={Cpu}
                  title={t('modelsPage.empty.title', 'No matching models')}
                  description={t(
                    'modelsPage.empty.description',
                    'Try adjusting your search or capability filter, or connect a local or remote provider in Settings.'
                  )}
                  action={
                    <div className='flex flex-wrap justify-center gap-2'>
                      {(searchQuery ||
                        modelFilter !== 'all' ||
                        providerFilter !== 'all') && (
                        <Button
                          type='button'
                          variant='outline'
                          onClick={() => {
                            setSearchQuery('');
                            setModelFilter('all');
                            setProviderFilter('all');
                          }}
                        >
                          {t('modelsPage.clearFilters', 'Clear filters')}
                        </Button>
                      )}
                      <Button
                        type='button'
                        onClick={() => openSettingsTab('plugins')}
                      >
                        <Plug className='h-4 w-4' />
                        {t(
                          'modelsPage.openProviderSettings',
                          'Provider Settings'
                        )}
                      </Button>
                    </div>
                  }
                />
              ) : (
                <div className='rounded-xl border border-line bg-surface-subtle/40 px-4'>
                  {filteredModels.map(({ key, model, profile }) => {
                    const isSelected = selectedEntryKey === key;
                    return (
                      <div
                        key={key}
                        data-testid='models-catalog-row'
                        className={cn(
                          'flex flex-col gap-3 border-b border-line py-3.5 last:border-b-0 sm:flex-row sm:items-center sm:justify-between',
                          isSelected && 'bg-interactive-hover/40 -mx-4 px-4'
                        )}
                      >
                        <button
                          type='button'
                          onClick={() => setSelectedEntryKey(key)}
                          className='min-w-0 flex-1 text-start outline-hidden focus-visible:ring-2 focus-visible:ring-primary-500 rounded-md'
                        >
                          <div className='flex flex-wrap items-center gap-2'>
                            <span
                              dir='ltr'
                              className='truncate font-mono text-sm font-medium text-ink'
                            >
                              {model.name}
                            </span>
                            {profile.deprecated && (
                              <span className='text-[11px] font-medium text-warning-700 dark:text-warning-300'>
                                {t('modelsPage.deprecated', 'Deprecated')}
                              </span>
                            )}
                          </div>
                          <p className='mt-0.5 text-xs text-ink-muted tabular-nums'>
                            {profile.providerLabel}
                            {' · '}
                            {profile.hosting === 'local'
                              ? t('modelsPage.hosting.local', 'Local')
                              : profile.hosting === 'remote'
                                ? t('modelsPage.hosting.remote', 'Remote')
                                : t('modelsPage.unknown', 'Unknown')}
                            {' · '}
                            {t('modelsPage.contextShort', {
                              size: profile.contextWindowLabel,
                              defaultValue: 'Context: {{size}}',
                            })}
                            {' · '}
                            {profile.capabilities.join(', ')}
                            {profile.freeInference
                              ? ` · ${t('modelsPage.tiers.free', 'Free tier')}`
                              : ''}
                          </p>
                        </button>
                        <div className='flex shrink-0 items-center gap-2'>
                          <Button
                            type='button'
                            size='sm'
                            variant='ghost'
                            onClick={() => setSelectedEntryKey(key)}
                          >
                            {t('modelsPage.details', 'Details')}
                          </Button>
                          <Button
                            type='button'
                            size='sm'
                            variant='outline'
                            disabled={profile.availability === 'unavailable'}
                            onClick={() => void handleStartChatWithModel(model)}
                          >
                            <MessageSquare className='h-3.5 w-3.5' />
                            {t('modelsPage.useInChat', 'Chat')}
                          </Button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {selectedEntry && (
              <aside
                aria-label={t('modelsPage.detailPanelTitle', 'Model details')}
                data-testid='models-detail-panel'
                className='h-fit rounded-xl border border-line bg-surface-subtle/60 p-4 lg:sticky lg:top-4'
              >
                <div className='flex items-start justify-between gap-2 border-b border-line pb-3'>
                  <div className='min-w-0'>
                    <h2
                      className='truncate font-mono text-sm font-semibold text-ink'
                      dir='ltr'
                    >
                      {selectedEntry.model.name}
                    </h2>
                    <p className='mt-0.5 text-xs text-ink-muted'>
                      {selectedEntry.profile.providerLabel}
                    </p>
                  </div>
                  <button
                    type='button'
                    onClick={() => setSelectedEntryKey(null)}
                    aria-label={t('common.close', 'Close')}
                    className='flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-ink-muted hover:bg-interactive-hover hover:text-ink outline-hidden focus-visible:ring-2 focus-visible:ring-primary-500'
                  >
                    <X className='h-4 w-4' />
                  </button>
                </div>

                <dl className='mt-3 space-y-2.5 text-xs'>
                  <div className='flex justify-between gap-3'>
                    <dt className='text-ink-muted'>
                      {t('modelsPage.detail.availability', 'Availability')}
                    </dt>
                    <dd className='font-medium text-ink'>
                      {selectedEntry.profile.availability === 'available'
                        ? t('modelsPage.status.available', 'Available')
                        : t('modelsPage.status.unavailable', 'Unavailable')}
                    </dd>
                  </div>
                  <div className='flex justify-between gap-3'>
                    <dt className='text-ink-muted'>
                      {t('modelsPage.detail.hosting', 'Hosting')}
                    </dt>
                    <dd className='font-medium text-ink'>
                      {selectedEntry.profile.hosting === 'local'
                        ? t('modelsPage.hosting.local', 'Local')
                        : selectedEntry.profile.hosting === 'remote'
                          ? t('modelsPage.hosting.remote', 'Remote')
                          : t('modelsPage.unknown', 'Unknown')}
                    </dd>
                  </div>
                  <div className='flex justify-between gap-3'>
                    <dt className='text-ink-muted'>
                      {t('modelsPage.detail.tier', 'Inference tier')}
                    </dt>
                    <dd className='font-medium text-ink'>
                      {renderTierText(selectedEntry.profile.tierLabel)}
                    </dd>
                  </div>
                  <div className='flex justify-between gap-3'>
                    <dt className='text-ink-muted'>
                      {t('modelsPage.detail.context', 'Context window')}
                    </dt>
                    <dd className='font-mono font-medium tabular-nums text-ink'>
                      {selectedEntry.profile.contextWindowLabel}
                    </dd>
                  </div>
                  <div className='flex justify-between gap-3'>
                    <dt className='text-ink-muted'>
                      {t('modelsPage.detail.openWeight', 'Open-weight')}
                    </dt>
                    <dd className='font-medium text-ink'>
                      {selectedEntry.profile.openWeight
                        ? t('common.yes', 'Yes')
                        : t('modelsPage.unknown', 'Unknown')}
                    </dd>
                  </div>
                  <div className='flex justify-between gap-3'>
                    <dt className='text-ink-muted'>
                      {t('modelsPage.detail.tools', 'Tool calling')}
                    </dt>
                    <dd className='font-medium text-ink'>
                      {selectedEntry.profile.supportsTools === true
                        ? t('common.yes', 'Yes')
                        : selectedEntry.profile.supportsTools === false
                          ? t('common.no', 'No')
                          : t('modelsPage.unknown', 'Unknown')}
                    </dd>
                  </div>
                  <div className='border-t border-line pt-2.5'>
                    <dt className='mb-1 text-ink-muted'>
                      {t('modelsPage.detail.capabilities', 'Capabilities')}
                    </dt>
                    <dd className='font-medium text-ink'>
                      {selectedEntry.profile.capabilities.join(' · ')}
                    </dd>
                  </div>
                </dl>

                <p className='mt-3 text-[11px] leading-relaxed text-ink-subtle'>
                  {t(
                    'modelsPage.detail.metadataNote',
                    'Metadata is sourced directly from installed model records and provider manifests. Unknown values are shown honestly when a provider does not publish them.'
                  )}
                </p>

                <div className='mt-4 flex flex-col gap-2'>
                  <Button
                    type='button'
                    disabled={
                      selectedEntry.profile.availability === 'unavailable'
                    }
                    onClick={() =>
                      void handleStartChatWithModel(selectedEntry.model)
                    }
                  >
                    <MessageSquare className='h-4 w-4' />
                    {t('modelsPage.startChat', 'Start Chat with Model')}
                  </Button>
                  {selectedEntry.plugin && (
                    <Button
                      type='button'
                      variant='outline'
                      onClick={() => openSettingsTab('plugins')}
                    >
                      <ExternalLink className='h-4 w-4' />
                      {t(
                        'modelsPage.openProviderSettings',
                        'Provider Settings'
                      )}
                    </Button>
                  )}
                </div>
              </aside>
            )}
          </div>
        )}

        {activeTab === 'connected' && (
          <div>
            {connectedPlugins.length === 0 ? (
              <EmptyState
                icon={Plug}
                title={t(
                  'modelsPage.noConnected.title',
                  'No active providers connected'
                )}
                description={t(
                  'modelsPage.noConnected.description',
                  'Local Ollama models appear in Model Catalog automatically when available. Configure remote or optional local providers in Settings.'
                )}
                action={
                  <Button
                    type='button'
                    onClick={() => openSettingsTab('plugins')}
                  >
                    <Settings className='h-4 w-4' />
                    {t('modelsPage.openProviderSettings', 'Provider Settings')}
                  </Button>
                }
              />
            ) : (
              <div className='rounded-xl border border-line bg-surface-subtle/40 px-4'>
                {connectedPlugins.map(renderPluginStatusRow)}
              </div>
            )}
          </div>
        )}

        {activeTab === 'providers' && (
          <div>
            {filteredCatalogPlugins.length === 0 ? (
              <EmptyState
                icon={Plug}
                title={t(
                  'modelsPage.noProviders.title',
                  'No providers match your filter'
                )}
                description={t(
                  'modelsPage.noProviders.description',
                  'Clear the filter or add a custom OpenAI-compatible provider in Settings.'
                )}
                action={
                  <Button
                    type='button'
                    variant='outline'
                    onClick={() => {
                      setSearchQuery('');
                      setCatalogFilter('all');
                    }}
                  >
                    {t('modelsPage.clearFilters', 'Clear filters')}
                  </Button>
                }
              />
            ) : (
              <div className='rounded-xl border border-line bg-surface-subtle/40 px-4'>
                {filteredCatalogPlugins.map(renderPluginStatusRow)}
              </div>
            )}
          </div>
        )}

        {activeTab === 'deployments' && (
          <div role='tabpanel' data-testid='models-deployments-panel'>
            <UnifiedDeploymentsPanel />
          </div>
        )}

        {activeTab === 'roles' && (
          <div role='tabpanel' data-testid='models-roles-panel'>
            <ModelRolesPanel />
          </div>
        )}
      </div>
    </PageShell>
  );
};

export default ModelsPage;
