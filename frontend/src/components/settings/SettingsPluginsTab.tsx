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

import {
  useId,
  useMemo,
  useState,
  type ChangeEvent,
  type RefObject,
} from 'react';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronUp,
  Download,
  Eye,
  EyeOff,
  Key,
  Loader2,
  PlugZap,
  Plus,
  Puzzle,
  RefreshCw,
  Search,
  SearchX,
  Sliders,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { PluginVariablesEditor } from '@/components/PluginManager';
import { Button, EmptyState, LoadingState } from '@/components/ui';
import { useAuthStore } from '@/store/authStore';
import type { Plugin } from '@/types';
import type {
  CreateCustomProviderPayload,
  CustomProviderPreset,
  PluginConnectionTestResult,
} from '@/utils/api';
import {
  buildPluginProviderCatalog,
  pluginMatchesProviderFilter,
  pluginMatchesProviderSearch,
  pluginSupportsModelRefresh,
  type PluginProviderCatalogEntry,
  type ProviderFilterKey,
} from '@/utils/pluginProviderCatalog';
import { getPluginConnectionVariableNames } from '@/utils/pluginVariableOverrides';
import { SettingsTabHeader } from './SettingsTabHeader';

interface SettingsPluginsTabProps {
  plugins: Plugin[];
  loading: boolean;
  uploading: boolean;
  error: string | null;
  hasKeys: Record<string, boolean>;
  showUploadForm: boolean;
  showJsonForm: boolean;
  jsonInput: string;
  fileInputRef: RefObject<HTMLInputElement | null>;
  expandedPluginId: string | null;
  pluginApiKeys: Record<string, string>;
  showApiKey: Record<string, boolean>;
  savingApiKey: string | null;
  refreshingPluginIds: Record<string, boolean>;
  onClearError: () => void;
  onShowUploadFormChange: (show: boolean) => void;
  onShowJsonFormChange: (show: boolean) => void;
  onJsonInputChange: (json: string) => void;
  onFileUpload: (event: ChangeEvent<HTMLInputElement>) => void;
  onJsonSubmit: () => void;
  onExpandedPluginChange: (pluginId: string | null) => void;
  onPluginApiKeyChange: (pluginId: string, apiKey: string) => void;
  onShowApiKeyChange: (pluginId: string, show: boolean) => void;
  onActivatePlugin: (pluginId: string) => void;
  onDeletePlugin: (pluginId: string) => void;
  onExportPlugin: (pluginId: string) => void;
  onSaveApiKey: (pluginId: string) => void;
  onDeleteApiKey: (pluginId: string) => void;
  onRefreshModels: (pluginId: string) => void;
  onCreateCustomPlugin?: (
    payload: CreateCustomProviderPayload
  ) => Promise<boolean>;
  onTestPluginConnection?: (
    pluginId: string
  ) => Promise<PluginConnectionTestResult | null>;
  onUpdateManualModels?: (
    pluginId: string,
    models: string[]
  ) => Promise<boolean>;
}

interface WizardPresetConfig {
  key: CustomProviderPreset;
  labelKey: string;
  defaultLabel: string;
  id: string;
  name: string;
  baseUrl: string;
  apiPath: string;
  apiMode: 'chat_completions' | 'responses';
  authHeader: string;
  authPrefix: string;
  keyEnv: string;
  noAuthRequired: boolean;
  freeTierStatus: 'free' | 'trial' | 'paid' | 'local' | 'unknown';
  manualModelsText: string;
}

const WIZARD_PRESETS: WizardPresetConfig[] = [
  {
    key: 'nvidia-nim',
    labelKey: 'settings.plugins.wizardPresetNvidiaNim',
    defaultLabel: 'NVIDIA NIM',
    id: 'nvidia',
    name: 'NVIDIA NIM',
    baseUrl: 'https://integrate.api.nvidia.com/v1',
    apiPath: '/chat/completions',
    apiMode: 'chat_completions',
    authHeader: 'Authorization',
    authPrefix: 'Bearer ',
    keyEnv: 'NVIDIA_API_KEY',
    noAuthRequired: false,
    freeTierStatus: 'free',
    manualModelsText:
      'meta/llama-3.1-8b-instruct, nvidia/llama-3.1-nemotron-70b-instruct',
  },
  {
    key: 'open-webui',
    labelKey: 'settings.plugins.wizardPresetOpenWebui',
    defaultLabel: 'Open WebUI',
    id: 'open-webui-custom',
    name: 'Open WebUI Endpoint',
    baseUrl: 'http://localhost:3000/api',
    apiPath: '/chat/completions',
    apiMode: 'chat_completions',
    authHeader: 'Authorization',
    authPrefix: 'Bearer ',
    keyEnv: 'OPENWEBUI_API_KEY',
    noAuthRequired: false,
    freeTierStatus: 'local',
    manualModelsText: 'llama3.2:latest',
  },
  {
    key: 'freellmapi',
    labelKey: 'settings.plugins.wizardPresetFreeLlmApi',
    defaultLabel: 'FreeLLMAPI',
    id: 'freellmapi-custom',
    name: 'FreeLLMAPI Proxy',
    baseUrl: 'https://api.example.com/v1',
    apiPath: '/chat/completions',
    apiMode: 'chat_completions',
    authHeader: 'Authorization',
    authPrefix: 'Bearer ',
    keyEnv: 'FREELLMAPI_KEY',
    noAuthRequired: false,
    freeTierStatus: 'free',
    manualModelsText: 'gpt-4o-mini',
  },
  {
    key: 'custom',
    labelKey: 'settings.plugins.wizardPresetCustom',
    defaultLabel: 'Custom',
    id: '',
    name: '',
    baseUrl: '',
    apiPath: '/chat/completions',
    apiMode: 'chat_completions',
    authHeader: 'Authorization',
    authPrefix: 'Bearer ',
    keyEnv: 'CUSTOM_API_KEY',
    noAuthRequired: false,
    freeTierStatus: 'unknown',
    manualModelsText: '',
  },
];

const FILTER_OPTIONS: Array<{
  key: ProviderFilterKey;
  labelKey: string;
  defaultLabel: string;
}> = [
  { key: 'all', labelKey: 'settings.plugins.filterAll', defaultLabel: 'All' },
  {
    key: 'free',
    labelKey: 'settings.plugins.filterFree',
    defaultLabel: 'Free API',
  },
  {
    key: 'trial',
    labelKey: 'settings.plugins.filterTrial',
    defaultLabel: 'Trial',
  },
  {
    key: 'local',
    labelKey: 'settings.plugins.filterLocal',
    defaultLabel: 'Local',
  },
  {
    key: 'vision',
    labelKey: 'settings.plugins.filterVision',
    defaultLabel: 'Vision',
  },
  {
    key: 'coding',
    labelKey: 'settings.plugins.filterCoding',
    defaultLabel: 'Coding',
  },
  {
    key: 'reasoning',
    labelKey: 'settings.plugins.filterReasoning',
    defaultLabel: 'Reasoning',
  },
  {
    key: 'deprecated',
    labelKey: 'settings.plugins.filterDeprecated',
    defaultLabel: 'Deprecated',
  },
];

interface HeaderPair {
  id: number;
  name: string;
  value: string;
}

export function SettingsPluginsTab({
  plugins,
  loading,
  uploading,
  error,
  hasKeys,
  showUploadForm,
  showJsonForm,
  jsonInput,
  fileInputRef,
  expandedPluginId,
  pluginApiKeys,
  showApiKey,
  savingApiKey,
  refreshingPluginIds,
  onClearError,
  onShowUploadFormChange,
  onShowJsonFormChange,
  onJsonInputChange,
  onFileUpload,
  onJsonSubmit,
  onExpandedPluginChange,
  onPluginApiKeyChange,
  onShowApiKeyChange,
  onActivatePlugin,
  onDeletePlugin,
  onExportPlugin,
  onSaveApiKey,
  onDeleteApiKey,
  onRefreshModels,
  onCreateCustomPlugin,
  onTestPluginConnection,
  onUpdateManualModels,
}: SettingsPluginsTabProps) {
  const { t } = useTranslation();
  const user = useAuthStore(state => state.user);
  const systemInfo = useAuthStore(state => state.systemInfo);
  const canManagePlugins =
    systemInfo?.requiresAuth === false || user?.role === 'admin';
  const [searchQuery, setSearchQuery] = useState('');
  const [activeFilter, setActiveFilter] = useState<ProviderFilterKey>('all');
  const [selectedPluginId, setSelectedPluginId] = useState<string | null>(null);
  const [showWizard, setShowWizard] = useState(false);
  const [testingPluginId, setTestingPluginId] = useState<string | null>(null);
  const [connectionResults, setConnectionResults] = useState<
    Record<string, PluginConnectionTestResult>
  >({});
  const [savingManualModelsId, setSavingManualModelsId] = useState<
    string | null
  >(null);

  const searchInputId = useId();
  const filteredPlugins = useMemo(
    () =>
      plugins.filter(
        plugin =>
          pluginMatchesProviderFilter(plugin, activeFilter) &&
          pluginMatchesProviderSearch(plugin, searchQuery)
      ),
    [plugins, activeFilter, searchQuery]
  );
  const effectiveSelectedPluginId =
    selectedPluginId && plugins.some(plugin => plugin.id === selectedPluginId)
      ? selectedPluginId
      : (plugins[0]?.id ?? null);
  const selectedPlugin =
    plugins.find(plugin => plugin.id === effectiveSelectedPluginId) ?? null;

  const selectProvider = (pluginId: string) => {
    if (pluginId === effectiveSelectedPluginId) return;
    onExpandedPluginChange(null);
    setSelectedPluginId(pluginId);
  };

  const handleTestConnection = async (pluginId: string) => {
    if (!onTestPluginConnection || testingPluginId === pluginId) return;
    setTestingPluginId(pluginId);
    try {
      const result = await onTestPluginConnection(pluginId);
      if (result) {
        setConnectionResults(prev => ({ ...prev, [pluginId]: result }));
      }
    } finally {
      setTestingPluginId(null);
    }
  };

  const handleSaveManualModels = async (
    pluginId: string,
    models: string[]
  ): Promise<boolean> => {
    if (!onUpdateManualModels) return false;
    setSavingManualModelsId(pluginId);
    try {
      return await onUpdateManualModels(pluginId, models);
    } finally {
      setSavingManualModelsId(null);
    }
  };

  return (
    <div className='space-y-6'>
      <div>
        <SettingsTabHeader
          title={t('settings.plugins.providerConnections', {
            defaultValue: 'Provider connections',
          })}
          description={t('settings.plugins.providerConnectionsDescription', {
            defaultValue:
              'Connect, configure, and inspect model providers through plugins.',
          })}
        />

        {error && (
          <div
            role='alert'
            className='mb-4 rounded-lg border border-error-200 bg-error-50 p-4 dark:border-error-800/60 dark:bg-error-900/20'
          >
            <div className='flex items-center justify-between gap-3'>
              <p className='text-error-800 dark:text-error-200'>{error}</p>
              <Button
                variant='ghost'
                size='sm'
                onClick={onClearError}
                aria-label={t('settings.plugins.dismissError')}
                className='text-error-800 hover:text-error-900 dark:text-error-200 dark:hover:text-error-100'
              >
                <X className='h-4 w-4' />
              </Button>
            </div>
          </div>
        )}

        {canManagePlugins && (
          <div className='mb-6 rounded-lg border border-gray-200 bg-white p-4 dark:border-dark-300 dark:bg-dark-100'>
            <div className='mb-4 flex flex-wrap items-center justify-between gap-2'>
              <h4 className='text-sm font-medium text-gray-700 dark:text-gray-300'>
                {t('settings.plugins.addNew')}
              </h4>
              <div className='flex flex-wrap items-center gap-2'>
                {onCreateCustomPlugin && (
                  <Button
                    variant={showWizard ? 'primary' : 'outline'}
                    size='sm'
                    data-testid='custom-provider-wizard-btn'
                    onClick={() => setShowWizard(!showWizard)}
                    disabled={loading}
                  >
                    <Plus className='me-1.5 h-4 w-4' />
                    {t('settings.plugins.customProviderWizard', {
                      defaultValue: 'Custom Provider',
                    })}
                  </Button>
                )}
                <Button
                  variant='outline'
                  size='sm'
                  onClick={() => onShowUploadFormChange(!showUploadForm)}
                  disabled={loading || uploading}
                >
                  <Upload className='me-2 h-4 w-4' />
                  {t('settings.plugins.upload')}
                </Button>
                <Button
                  variant='outline'
                  size='sm'
                  onClick={() => onShowJsonFormChange(!showJsonForm)}
                  disabled={loading}
                >
                  {t('settings.plugins.addJson')}
                </Button>
              </div>
            </div>

            {showWizard && onCreateCustomPlugin && (
              <CustomProviderWizardForm
                loading={loading}
                onClose={() => setShowWizard(false)}
                onSubmit={async payload => {
                  const ok = await onCreateCustomPlugin(payload);
                  if (ok) {
                    setShowWizard(false);
                    if (payload.id) {
                      setSelectedPluginId(payload.id);
                    }
                  }
                  return ok;
                }}
              />
            )}

            {showUploadForm && (
              <div className='mb-4 rounded-lg border border-gray-200 bg-gray-50 p-4 dark:border-dark-300 dark:bg-dark-50'>
                <div className='flex items-center gap-4'>
                  <input
                    ref={fileInputRef}
                    type='file'
                    accept='.json,.zip'
                    aria-label={t('settings.plugins.upload')}
                    onChange={onFileUpload}
                    className='flex-1 rounded-md border border-gray-300 bg-white p-2 text-gray-900 file:me-4 file:rounded-md file:border-0 file:bg-gray-100 file:px-4 file:py-2 file:text-sm file:font-medium file:text-gray-700 hover:file:bg-gray-200 dark:border-dark-300 dark:bg-dark-100 dark:text-dark-800 dark:file:bg-dark-200 dark:file:text-dark-700 dark:hover:file:bg-dark-300'
                    disabled={uploading}
                  />
                  <Button
                    variant='outline'
                    size='sm'
                    onClick={() => onShowUploadFormChange(false)}
                    disabled={uploading}
                  >
                    {t('common.cancel')}
                  </Button>
                </div>
                {uploading && (
                  <p className='mt-2 text-sm text-gray-600 dark:text-gray-400'>
                    {t('settings.plugins.uploading')}
                  </p>
                )}
              </div>
            )}

            {showJsonForm && (
              <div className='rounded-lg border border-gray-200 bg-gray-50 p-4 dark:border-dark-300 dark:bg-dark-50'>
                <div className='space-y-3'>
                  <textarea
                    value={jsonInput}
                    onChange={event => onJsonInputChange(event.target.value)}
                    placeholder={t('settings.plugins.jsonPlaceholder')}
                    aria-label={t('settings.plugins.addJson')}
                    className='h-32 w-full rounded-md border border-gray-300 bg-white p-3 font-mono text-sm text-gray-900 placeholder:text-ink-muted dark:border-dark-300 dark:bg-dark-100 dark:text-dark-800'
                    disabled={loading}
                  />
                  <div className='flex items-center justify-end gap-2'>
                    <Button
                      variant='outline'
                      size='sm'
                      onClick={() => {
                        onShowJsonFormChange(false);
                        onJsonInputChange('');
                      }}
                    >
                      {t('common.cancel')}
                    </Button>
                    <Button
                      size='sm'
                      onClick={onJsonSubmit}
                      disabled={!jsonInput.trim() || loading}
                    >
                      {t('settings.plugins.install')}
                    </Button>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        <div
          data-testid='provider-workspace'
          className='overflow-hidden rounded-xl border border-gray-200 bg-white dark:border-dark-300 dark:bg-dark-100'
        >
          <div className='grid min-h-120 grid-cols-1 lg:grid-cols-[minmax(15rem,0.8fr)_minmax(0,1.6fr)]'>
            <section
              data-testid='provider-list'
              aria-label={t('settings.plugins.providers', {
                defaultValue: 'Providers',
              })}
              className='border-b border-gray-200 dark:border-dark-300 lg:flex lg:min-h-0 lg:flex-col lg:border-b-0 lg:border-e'
            >
              <div className='space-y-3 border-b border-gray-200 p-4 dark:border-dark-300'>
                <div className='flex items-center justify-between gap-2'>
                  <h4 className='text-sm font-semibold text-gray-900 dark:text-gray-100'>
                    {t('settings.plugins.providers', {
                      defaultValue: 'Providers',
                    })}
                  </h4>
                  <span className='font-mono text-xs tabular-nums text-gray-500 dark:text-gray-400'>
                    {filteredPlugins.length}/{plugins.length}
                  </span>
                </div>
                <label htmlFor={searchInputId} className='sr-only'>
                  {t('settings.plugins.searchProviders', {
                    defaultValue: 'Search providers',
                  })}
                </label>
                <div className='relative'>
                  <Search
                    aria-hidden='true'
                    className='absolute inset-s-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400'
                  />
                  <input
                    id={searchInputId}
                    type='search'
                    value={searchQuery}
                    onChange={event => setSearchQuery(event.target.value)}
                    placeholder={t('settings.plugins.searchProviders', {
                      defaultValue: 'Search providers',
                    })}
                    className='w-full rounded-lg border border-gray-300 bg-white py-2 pe-3 ps-9 text-sm text-gray-900 placeholder:text-ink-muted focus:border-primary-500 focus:outline-hidden focus:ring-2 focus:ring-primary-500/30 dark:border-dark-300 dark:bg-dark-50 dark:text-gray-100'
                  />
                </div>
                <div
                  data-testid='provider-filter-bar'
                  className='flex flex-wrap gap-1'
                >
                  {FILTER_OPTIONS.map(option => {
                    const isSelected = activeFilter === option.key;
                    return (
                      <button
                        key={option.key}
                        type='button'
                        data-testid={`provider-filter-${option.key}`}
                        aria-pressed={isSelected}
                        onClick={() => setActiveFilter(option.key)}
                        className={`whitespace-nowrap shrink-0 rounded-md px-2 py-1 text-xs font-medium transition-colors ${
                          isSelected
                            ? 'bg-gray-900 text-white dark:bg-gray-100 dark:text-gray-900'
                            : 'bg-gray-100 text-gray-600 hover:bg-gray-200 dark:bg-dark-200 dark:text-gray-300 dark:hover:bg-dark-300'
                        }`}
                      >
                        {t(option.labelKey, {
                          defaultValue: option.defaultLabel,
                        })}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className='max-h-128 space-y-2 overflow-y-auto p-3 lg:min-h-0 lg:max-h-none lg:flex-1'>
                {loading && plugins.length === 0 ? (
                  <LoadingState
                    size='sm'
                    label={t('settings.plugins.loading')}
                  />
                ) : plugins.length === 0 ? (
                  <EmptyState
                    icon={Puzzle}
                    size='sm'
                    title={t('settings.plugins.noPlugins')}
                    description={t('settings.plugins.noPluginsDescription')}
                  />
                ) : filteredPlugins.length === 0 ? (
                  <EmptyState
                    icon={SearchX}
                    size='sm'
                    title={t('settings.plugins.noProvidersFound', {
                      defaultValue: 'No providers match your search.',
                    })}
                  />
                ) : (
                  filteredPlugins.map(plugin => {
                    const selected = effectiveSelectedPluginId === plugin.id;
                    const modelCount =
                      buildPluginProviderCatalog(plugin).length;
                    const isDeprecated =
                      plugin.availability_status === 'deprecated' ||
                      Boolean(plugin.deprecated);

                    return (
                      <button
                        key={plugin.id}
                        type='button'
                        aria-current={selected ? 'true' : undefined}
                        onClick={() => selectProvider(plugin.id)}
                        className={`w-full rounded-xl border p-3 text-start transition-colors ${
                          selected
                            ? 'border-blue-500 bg-blue-50/70 dark:border-blue-500 dark:bg-blue-950/20'
                            : 'border-gray-200 hover:border-gray-300 hover:bg-gray-50 dark:border-dark-300 dark:hover:border-dark-400 dark:hover:bg-dark-50'
                        }`}
                      >
                        <div className='flex items-start gap-3'>
                          <span
                            aria-hidden='true'
                            className={`mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full ${
                              plugin.active
                                ? 'bg-green-500'
                                : 'bg-gray-400 dark:bg-gray-500'
                            }`}
                          />
                          <span className='min-w-0 flex-1'>
                            <span className='sr-only'>
                              {plugin.active
                                ? t('settings.plugins.activeLabel')
                                : t('settings.plugins.inactive')}
                              .{' '}
                            </span>
                            <span className='block truncate text-sm font-medium text-gray-900 dark:text-gray-100'>
                              {plugin.name}
                            </span>
                            <span className='mt-0.5 block text-xs text-gray-500 dark:text-gray-400'>
                              <span className='capitalize'>{plugin.type}</span>
                              {plugin.free_tier_status && (
                                <>
                                  {' · '}
                                  <span>
                                    {t(
                                      `settings.plugins.tier.${plugin.free_tier_status}`,
                                      { defaultValue: plugin.free_tier_status }
                                    )}
                                  </span>
                                </>
                              )}
                              {' · '}
                              <span className='tabular-nums'>
                                {modelCount}
                              </span>{' '}
                              {t('settings.plugins.models')}
                              {isDeprecated && (
                                <>
                                  {' · '}
                                  <span className='text-amber-700 dark:text-amber-300'>
                                    {t('settings.plugins.deprecatedLabel', {
                                      defaultValue: 'Deprecated',
                                    })}
                                  </span>
                                </>
                              )}
                            </span>
                          </span>
                        </div>
                      </button>
                    );
                  })
                )}
              </div>
            </section>

            <section
              data-testid='provider-detail'
              className='min-w-0 p-4 sm:p-5'
            >
              {selectedPlugin ? (
                <ProviderDetail
                  plugin={selectedPlugin}
                  loading={loading}
                  hasApiKey={hasKeys[selectedPlugin.id] || false}
                  expanded={expandedPluginId === selectedPlugin.id}
                  apiKey={pluginApiKeys[selectedPlugin.id] || ''}
                  showApiKey={showApiKey[selectedPlugin.id] || false}
                  savingApiKey={savingApiKey === selectedPlugin.id}
                  refreshingModels={Boolean(
                    refreshingPluginIds[selectedPlugin.id]
                  )}
                  testingConnection={testingPluginId === selectedPlugin.id}
                  connectionResult={connectionResults[selectedPlugin.id]}
                  savingManualModels={
                    savingManualModelsId === selectedPlugin.id
                  }
                  canManagePlugin={canManagePlugins}
                  onExpand={() =>
                    onExpandedPluginChange(
                      expandedPluginId === selectedPlugin.id
                        ? null
                        : selectedPlugin.id
                    )
                  }
                  onActivate={() => onActivatePlugin(selectedPlugin.id)}
                  onExport={() => onExportPlugin(selectedPlugin.id)}
                  onDelete={() => onDeletePlugin(selectedPlugin.id)}
                  onRefreshModels={() => onRefreshModels(selectedPlugin.id)}
                  onTestConnection={
                    onTestPluginConnection
                      ? () => void handleTestConnection(selectedPlugin.id)
                      : undefined
                  }
                  onSaveManualModels={
                    onUpdateManualModels
                      ? models =>
                          handleSaveManualModels(selectedPlugin.id, models)
                      : undefined
                  }
                  onApiKeyChange={apiKey =>
                    onPluginApiKeyChange(selectedPlugin.id, apiKey)
                  }
                  onShowApiKeyChange={show =>
                    onShowApiKeyChange(selectedPlugin.id, show)
                  }
                  onSaveApiKey={() => onSaveApiKey(selectedPlugin.id)}
                  onDeleteApiKey={() => onDeleteApiKey(selectedPlugin.id)}
                />
              ) : (
                <div className='flex min-h-96 items-center justify-center text-center'>
                  <div>
                    <Puzzle className='mx-auto mb-3 h-10 w-10 text-gray-400' />
                    <p className='text-sm font-medium text-gray-700 dark:text-gray-300'>
                      {t('settings.plugins.selectProvider', {
                        defaultValue: 'Select a provider',
                      })}
                    </p>
                    <p className='mt-1 text-xs text-gray-500 dark:text-gray-400'>
                      {t('settings.plugins.selectProviderDescription', {
                        defaultValue:
                          'Choose a provider to inspect its connection and model catalog.',
                      })}
                    </p>
                  </div>
                </div>
              )}
            </section>
          </div>
        </div>
      </div>
    </div>
  );
}

interface CustomProviderWizardFormProps {
  loading: boolean;
  onClose: () => void;
  onSubmit: (payload: CreateCustomProviderPayload) => Promise<boolean>;
}

function CustomProviderWizardForm({
  loading,
  onClose,
  onSubmit,
}: CustomProviderWizardFormProps) {
  const { t } = useTranslation();
  const initialPreset = WIZARD_PRESETS[0];
  const [presetKey, setPresetKey] = useState<CustomProviderPreset>(
    initialPreset.key
  );
  const [id, setId] = useState(initialPreset.id);
  const [name, setName] = useState(initialPreset.name);
  const [baseUrl, setBaseUrl] = useState(initialPreset.baseUrl);
  const [apiPath, setApiPath] = useState(initialPreset.apiPath);
  const [apiMode, setApiMode] = useState<'chat_completions' | 'responses'>(
    initialPreset.apiMode
  );
  const [noAuthRequired, setNoAuthRequired] = useState(
    initialPreset.noAuthRequired
  );
  const [authHeader, setAuthHeader] = useState(initialPreset.authHeader);
  const [authPrefix, setAuthPrefix] = useState(initialPreset.authPrefix);
  const [keyEnv, setKeyEnv] = useState(initialPreset.keyEnv);
  const [apiKey, setApiKey] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [freeTierStatus, setFreeTierStatus] = useState<
    'free' | 'trial' | 'paid' | 'local' | 'unknown'
  >(initialPreset.freeTierStatus);
  const [manualModelsText, setManualModelsText] = useState(
    initialPreset.manualModelsText
  );
  const [headers, setHeaders] = useState<HeaderPair[]>([]);
  const [submitting, setSubmitting] = useState(false);

  const applyPreset = (preset: WizardPresetConfig) => {
    setPresetKey(preset.key);
    setId(preset.id);
    setName(preset.name);
    setBaseUrl(preset.baseUrl);
    setApiPath(preset.apiPath);
    setApiMode(preset.apiMode);
    setNoAuthRequired(preset.noAuthRequired);
    setAuthHeader(preset.authHeader);
    setAuthPrefix(preset.authPrefix);
    setKeyEnv(preset.keyEnv);
    setFreeTierStatus(preset.freeTierStatus);
    setManualModelsText(preset.manualModelsText);
  };

  const handleSave = async () => {
    const manualModels = manualModelsText
      .split(/[\n,]/)
      .map(entry => entry.trim())
      .filter(Boolean);
    const customHeaders: Record<string, string> = {};
    for (const pair of headers) {
      const headerName = pair.name.trim();
      const headerValue = pair.value.trim();
      if (headerName && headerValue) {
        customHeaders[headerName] = headerValue;
      }
    }

    setSubmitting(true);
    try {
      await onSubmit({
        preset: presetKey,
        id: id.trim(),
        name: name.trim(),
        baseUrl: baseUrl.trim(),
        apiPath: apiPath.trim() || '/chat/completions',
        apiMode,
        noAuthRequired,
        authHeader: noAuthRequired ? '' : authHeader.trim(),
        authPrefix: noAuthRequired ? '' : authPrefix,
        keyEnv: noAuthRequired ? '' : keyEnv.trim(),
        ...(Object.keys(customHeaders).length > 0 ? { customHeaders } : {}),
        ...(apiKey.trim() && !noAuthRequired ? { apiKey: apiKey.trim() } : {}),
        manualModels,
        freeTierStatus,
      });
    } finally {
      setSubmitting(false);
    }
  };

  const inputClass =
    'w-full rounded-md border border-gray-300 bg-white px-3 py-1.5 text-sm text-gray-900 placeholder:text-ink-muted focus:border-primary-500 focus:outline-hidden focus:ring-2 focus:ring-primary-500/30 dark:border-dark-300 dark:bg-dark-100 dark:text-gray-100';

  return (
    <div
      data-testid='custom-provider-wizard'
      className='mb-4 space-y-4 rounded-lg border border-gray-200 bg-gray-50 p-4 dark:border-dark-300 dark:bg-dark-50'
    >
      <div className='flex flex-wrap items-center justify-between gap-2'>
        <div>
          <h5 className='text-sm font-semibold text-gray-900 dark:text-gray-100'>
            {t('settings.plugins.wizardTitle', {
              defaultValue: 'Custom OpenAI-Compatible Provider Wizard',
            })}
          </h5>
          <p className='text-xs text-gray-500 dark:text-gray-400'>
            {t('settings.plugins.wizardSubtitle', {
              defaultValue:
                'Configure NVIDIA NIM, Open WebUI, FreeLLMAPI, or any custom endpoint.',
            })}
          </p>
        </div>
        <div className='flex flex-wrap gap-1.5'>
          {WIZARD_PRESETS.map(preset => (
            <button
              key={preset.key}
              type='button'
              data-testid={`wizard-preset-${preset.key}`}
              onClick={() => applyPreset(preset)}
              aria-pressed={presetKey === preset.key}
              className={`whitespace-nowrap shrink-0 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${
                presetKey === preset.key
                  ? 'border-blue-500 bg-blue-50 text-blue-700 dark:bg-blue-950/30 dark:text-blue-300'
                  : 'border-gray-300 bg-white text-gray-700 hover:bg-gray-100 dark:border-dark-300 dark:bg-dark-100 dark:text-gray-300'
              }`}
            >
              {t(preset.labelKey, { defaultValue: preset.defaultLabel })}
            </button>
          ))}
        </div>
      </div>

      <div className='grid gap-3 sm:grid-cols-2'>
        <label className='block space-y-1 text-xs text-gray-700 dark:text-gray-300'>
          <span>
            {t('settings.plugins.wizardIdLabel', {
              defaultValue: 'Provider ID',
            })}
          </span>
          <input
            type='text'
            value={id}
            onChange={e => setId(e.target.value)}
            placeholder='nvidia'
            className={inputClass}
          />
        </label>
        <label className='block space-y-1 text-xs text-gray-700 dark:text-gray-300'>
          <span>
            {t('settings.plugins.wizardNameLabel', {
              defaultValue: 'Display Name',
            })}
          </span>
          <input
            type='text'
            value={name}
            onChange={e => setName(e.target.value)}
            placeholder='NVIDIA NIM'
            className={inputClass}
          />
        </label>
        <label className='block space-y-1 text-xs text-gray-700 dark:text-gray-300'>
          <span>
            {t('settings.plugins.wizardBaseUrlLabel', {
              defaultValue: 'Base URL',
            })}
          </span>
          <input
            type='url'
            value={baseUrl}
            onChange={e => setBaseUrl(e.target.value)}
            placeholder='https://integrate.api.nvidia.com/v1'
            className={inputClass}
          />
        </label>
        <div className='grid grid-cols-2 gap-2'>
          <label className='block space-y-1 text-xs text-gray-700 dark:text-gray-300'>
            <span>
              {t('settings.plugins.wizardApiPathLabel', {
                defaultValue: 'API Path',
              })}
            </span>
            <input
              type='text'
              value={apiPath}
              onChange={e => setApiPath(e.target.value)}
              placeholder='/chat/completions'
              className={inputClass}
            />
          </label>
          <label className='block space-y-1 text-xs text-gray-700 dark:text-gray-300'>
            <span>
              {t('settings.plugins.wizardApiModeLabel', {
                defaultValue: 'API Mode',
              })}
            </span>
            <select
              value={apiMode}
              onChange={e =>
                setApiMode(e.target.value as 'chat_completions' | 'responses')
              }
              className={inputClass}
            >
              <option value='chat_completions'>chat_completions</option>
              <option value='responses'>responses</option>
            </select>
          </label>
        </div>
      </div>

      <div className='flex flex-wrap items-center gap-4'>
        <label className='flex items-center gap-2 text-xs text-gray-700 dark:text-gray-300'>
          <input
            type='checkbox'
            checked={noAuthRequired}
            onChange={e => setNoAuthRequired(e.target.checked)}
            className='rounded-sm border-gray-300'
          />
          <span>
            {t('settings.plugins.wizardNoAuthLabel', {
              defaultValue: 'No authentication header (local keyless endpoint)',
            })}
          </span>
        </label>
        <label className='flex items-center gap-2 text-xs text-gray-700 dark:text-gray-300'>
          <span>
            {t('settings.plugins.wizardTierLabel', {
              defaultValue: 'Access tier',
            })}
          </span>
          <select
            value={freeTierStatus}
            onChange={e =>
              setFreeTierStatus(
                e.target.value as
                  'free' | 'trial' | 'paid' | 'local' | 'unknown'
              )
            }
            className='rounded-md border border-gray-300 bg-white px-2 py-1 text-xs dark:border-dark-300 dark:bg-dark-100 dark:text-gray-100'
          >
            <option value='free'>free</option>
            <option value='trial'>trial</option>
            <option value='paid'>paid</option>
            <option value='local'>local</option>
            <option value='unknown'>unknown</option>
          </select>
        </label>
      </div>

      {!noAuthRequired && (
        <div className='grid gap-3 sm:grid-cols-3'>
          <label className='block space-y-1 text-xs text-gray-700 dark:text-gray-300'>
            <span>
              {t('settings.plugins.wizardAuthHeaderLabel', {
                defaultValue: 'Auth Header',
              })}
            </span>
            <input
              type='text'
              value={authHeader}
              onChange={e => setAuthHeader(e.target.value)}
              placeholder='Authorization'
              className={inputClass}
            />
          </label>
          <label className='block space-y-1 text-xs text-gray-700 dark:text-gray-300'>
            <span>
              {t('settings.plugins.wizardAuthPrefixLabel', {
                defaultValue: 'Auth Prefix',
              })}
            </span>
            <input
              type='text'
              value={authPrefix}
              onChange={e => setAuthPrefix(e.target.value)}
              placeholder='Bearer '
              className={inputClass}
            />
          </label>
          <label className='block space-y-1 text-xs text-gray-700 dark:text-gray-300'>
            <span>
              {t('settings.plugins.wizardApiKeyLabel', {
                defaultValue: 'API Key (encrypted storage)',
              })}
            </span>
            <div className='relative'>
              <input
                type={showKey ? 'text' : 'password'}
                value={apiKey}
                onChange={e => setApiKey(e.target.value)}
                placeholder={t('settings.plugins.apiKeyPlaceholder')}
                className={`${inputClass} pe-8`}
              />
              <button
                type='button'
                onClick={() => setShowKey(!showKey)}
                aria-label={
                  showKey
                    ? t('settings.plugins.hideApiKey')
                    : t('settings.plugins.showApiKey')
                }
                className='absolute inset-e-2 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600'
              >
                {showKey ? (
                  <EyeOff className='h-3.5 w-3.5' />
                ) : (
                  <Eye className='h-3.5 w-3.5' />
                )}
              </button>
            </div>
          </label>
        </div>
      )}

      <div className='space-y-2'>
        <div className='flex items-center justify-between'>
          <span className='text-xs font-medium text-gray-700 dark:text-gray-300'>
            {t('settings.plugins.wizardCustomHeadersLabel', {
              defaultValue: 'Custom HTTP Headers (optional)',
            })}
          </span>
          <Button
            variant='outline'
            size='sm'
            onClick={() =>
              setHeaders(prev => [
                ...prev,
                { id: Date.now() + prev.length, name: '', value: '' },
              ])
            }
          >
            <Plus className='me-1 h-3.5 w-3.5' />
            {t('settings.plugins.wizardAddHeader', {
              defaultValue: 'Add header',
            })}
          </Button>
        </div>
        {headers.map(pair => (
          <div key={pair.id} className='flex items-center gap-2'>
            <input
              type='text'
              value={pair.name}
              onChange={e =>
                setHeaders(prev =>
                  prev.map(row =>
                    row.id === pair.id ? { ...row, name: e.target.value } : row
                  )
                )
              }
              placeholder='X-Custom-Header'
              className={inputClass}
            />
            <input
              type='text'
              value={pair.value}
              onChange={e =>
                setHeaders(prev =>
                  prev.map(row =>
                    row.id === pair.id ? { ...row, value: e.target.value } : row
                  )
                )
              }
              placeholder='value'
              className={inputClass}
            />
            <Button
              variant='ghost'
              size='sm'
              onClick={() =>
                setHeaders(prev => prev.filter(row => row.id !== pair.id))
              }
              aria-label={t('common.remove')}
            >
              <X className='h-4 w-4' />
            </Button>
          </div>
        ))}
      </div>

      <label className='block space-y-1 text-xs text-gray-700 dark:text-gray-300'>
        <span>
          {t('settings.plugins.wizardManualModelsLabel', {
            defaultValue: 'Initial Model Identifiers (comma or line separated)',
          })}
        </span>
        <textarea
          rows={2}
          value={manualModelsText}
          onChange={e => setManualModelsText(e.target.value)}
          placeholder='meta/llama-3.1-8b-instruct'
          className={`${inputClass} font-mono text-xs`}
        />
      </label>

      <div className='flex items-center justify-end gap-2'>
        <Button
          variant='outline'
          size='sm'
          onClick={onClose}
          disabled={submitting || loading}
        >
          {t('common.cancel')}
        </Button>
        <Button
          size='sm'
          data-testid='custom-provider-save-btn'
          onClick={() => void handleSave()}
          disabled={
            submitting ||
            loading ||
            !id.trim() ||
            !name.trim() ||
            !baseUrl.trim() ||
            !manualModelsText.trim()
          }
        >
          {submitting ? (
            <>
              <Loader2 className='me-2 h-4 w-4 animate-spin' />
              {t('common.saving')}
            </>
          ) : (
            t('settings.plugins.wizardSaveButton', {
              defaultValue: 'Save custom provider',
            })
          )}
        </Button>
      </div>
    </div>
  );
}

interface ProviderDetailProps {
  plugin: Plugin;
  loading: boolean;
  hasApiKey: boolean;
  expanded: boolean;
  apiKey: string;
  showApiKey: boolean;
  savingApiKey: boolean;
  refreshingModels: boolean;
  testingConnection: boolean;
  connectionResult?: PluginConnectionTestResult;
  savingManualModels: boolean;
  canManagePlugin: boolean;
  onExpand: () => void;
  onActivate: () => void;
  onExport: () => void;
  onDelete: () => void;
  onRefreshModels: () => void;
  onTestConnection?: () => void;
  onSaveManualModels?: (models: string[]) => Promise<boolean>;
  onApiKeyChange: (apiKey: string) => void;
  onShowApiKeyChange: (show: boolean) => void;
  onSaveApiKey: () => void;
  onDeleteApiKey: () => void;
}

function ProviderDetail({
  plugin,
  loading,
  hasApiKey,
  expanded,
  apiKey,
  showApiKey,
  savingApiKey,
  refreshingModels,
  testingConnection,
  connectionResult,
  savingManualModels,
  canManagePlugin,
  onExpand,
  onActivate,
  onExport,
  onDelete,
  onRefreshModels,
  onTestConnection,
  onSaveManualModels,
  onApiKeyChange,
  onShowApiKeyChange,
  onSaveApiKey,
  onDeleteApiKey,
}: ProviderDetailProps) {
  const { t } = useTranslation();
  const [newManualModelId, setNewManualModelId] = useState('');
  const requiresApiKey = Boolean(plugin.auth?.header || plugin.auth?.key_env);
  const connectionVariables = getPluginConnectionVariableNames(plugin);
  const visibleVariables = canManagePlugin
    ? plugin.variables || []
    : (plugin.variables || []).filter(
        definition => !connectionVariables.has(definition.name)
      );
  const hasVariables = visibleVariables.length > 0;
  const hasConfiguration = requiresApiKey || hasVariables;
  const configurationPanelId = useId();
  const catalog = buildPluginProviderCatalog(plugin);
  const defaultEndpoint = plugin.base_url || plugin.endpoint;
  const manualModels = plugin.manual_models || [];
  const isDeprecated =
    plugin.availability_status === 'deprecated' || Boolean(plugin.deprecated);

  const handleAddManualModel = async () => {
    const trimmed = newManualModelId.trim();
    if (!trimmed || !onSaveManualModels) return;
    if (manualModels.includes(trimmed)) {
      setNewManualModelId('');
      return;
    }
    const saved = await onSaveManualModels([...manualModels, trimmed]);
    if (saved) {
      setNewManualModelId('');
    }
  };

  return (
    <div>
      {isDeprecated && (
        <div
          data-testid='provider-deprecation-banner'
          role='alert'
          className='mb-4 flex items-start gap-2.5 rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-700/60 dark:bg-amber-950/20 dark:text-amber-200'
        >
          <AlertTriangle className='mt-0.5 h-4 w-4 shrink-0' />
          <div>
            <p className='font-semibold'>
              {t('settings.plugins.deprecatedBannerTitle', {
                defaultValue: 'Deprecated provider integration',
              })}
            </p>
            <p className='mt-0.5'>
              {plugin.deprecated ||
                t('settings.plugins.deprecatedBannerFallback', {
                  defaultValue:
                    'This upstream provider is retired or deprecated. Migrate to a supported alternative.',
                })}
            </p>
          </div>
        </div>
      )}

      <div className='flex flex-col gap-4 border-b border-gray-200 pb-4 dark:border-dark-300'>
        <div className='flex flex-wrap items-start justify-between gap-3'>
          <div className='min-w-0'>
            <div className='flex items-center gap-2'>
              <span
                className={`h-2.5 w-2.5 shrink-0 rounded-full ${
                  plugin.active
                    ? 'bg-green-500'
                    : 'bg-gray-400 dark:bg-gray-500'
                }`}
              />
              <h4 className='truncate text-lg font-semibold text-gray-900 dark:text-gray-100'>
                {plugin.name}
              </h4>
            </div>
            <p className='mt-1 text-xs text-gray-500 dark:text-gray-400'>
              {plugin.id} · <span className='capitalize'>{plugin.type}</span>
              {plugin.free_tier_status && (
                <>
                  {' · '}
                  <span>
                    {t(`settings.plugins.tier.${plugin.free_tier_status}`, {
                      defaultValue: plugin.free_tier_status,
                    })}
                  </span>
                </>
              )}
              {requiresApiKey && hasApiKey && (
                <span className='text-green-600 dark:text-green-400'>
                  {' '}
                  · {t('settings.plugins.apiKeySet')}
                </span>
              )}
            </p>
          </div>

          <div className='flex flex-wrap items-center gap-1.5'>
            {onTestConnection && (
              <Button
                variant='outline'
                size='sm'
                data-testid='test-provider-connection-btn'
                onClick={onTestConnection}
                disabled={testingConnection || loading}
              >
                {testingConnection ? (
                  <Loader2 className='me-1.5 h-4 w-4 animate-spin' />
                ) : (
                  <PlugZap className='me-1.5 h-4 w-4' />
                )}
                {t('settings.plugins.testConnection', {
                  defaultValue: 'Test connection',
                })}
              </Button>
            )}

            {hasConfiguration && (
              <Button
                variant='outline'
                size='sm'
                onClick={onExpand}
                aria-expanded={expanded}
                aria-controls={configurationPanelId}
                title={t('settings.plugins.configure')}
                className={
                  hasApiKey ? 'text-green-600 dark:text-green-400' : ''
                }
              >
                {requiresApiKey ? (
                  <Key className='h-4 w-4' />
                ) : (
                  <Sliders className='h-4 w-4' />
                )}
                {t('settings.plugins.configure')}
                {expanded ? (
                  <ChevronUp className='h-3 w-3' />
                ) : (
                  <ChevronDown className='h-3 w-3' />
                )}
              </Button>
            )}

            <Button
              variant='outline'
              size='sm'
              onClick={onActivate}
              disabled={loading}
              className={plugin.active ? 'border-green-300 text-green-600' : ''}
            >
              {plugin.active ? (
                <>
                  <Check className='h-4 w-4' />
                  {t('settings.plugins.deactivate')}
                </>
              ) : (
                t('settings.plugins.activate')
              )}
            </Button>

            {canManagePlugin && (
              <>
                <Button
                  variant='ghost'
                  size='sm'
                  onClick={onExport}
                  disabled={loading}
                  title={t('settings.plugins.exportPlugin', 'Export plugin')}
                  aria-label={t(
                    'settings.plugins.exportPlugin',
                    'Export plugin'
                  )}
                  className='px-2'
                >
                  <Download className='h-4 w-4' />
                </Button>
                <Button
                  variant='ghost'
                  size='sm'
                  onClick={onDelete}
                  disabled={loading}
                  className='px-2 text-error-700 hover:bg-error-500/10 hover:text-error-800 dark:text-error-400 dark:hover:text-error-300'
                  title={t('settings.plugins.deletePlugin', 'Delete plugin')}
                  aria-label={t(
                    'settings.plugins.deletePlugin',
                    'Delete plugin'
                  )}
                >
                  <Trash2 className='h-4 w-4' />
                </Button>
              </>
            )}
          </div>
        </div>

        {connectionResult && (
          <div
            data-testid='provider-connection-result'
            role={connectionResult.reachable ? 'status' : 'alert'}
            className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs ${
              connectionResult.reachable && connectionResult.status < 400
                ? 'border-green-200 bg-green-50 text-green-800 dark:border-green-800/60 dark:bg-green-950/20 dark:text-green-200'
                : 'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-700/60 dark:bg-amber-950/20 dark:text-amber-200'
            }`}
          >
            <div className='flex items-center gap-2'>
              {connectionResult.reachable && connectionResult.status < 400 ? (
                <Check className='h-4 w-4 shrink-0' />
              ) : (
                <AlertTriangle className='h-4 w-4 shrink-0' />
              )}
              <span>
                {connectionResult.statusLabel}
                {connectionResult.status > 0
                  ? ` (HTTP ${connectionResult.status})`
                  : ''}
                {connectionResult.error ? ` — ${connectionResult.error}` : ''}
              </span>
            </div>
            <div className='font-mono tabular-nums text-xs'>
              {connectionResult.latencyMs}ms ·{' '}
              {connectionResult.discoveredCount} {t('settings.plugins.models')}
            </div>
          </div>
        )}

        <div className='grid gap-3 sm:grid-cols-3'>
          <div className='rounded-lg bg-gray-50 p-3 dark:bg-dark-50'>
            <p className='text-xs font-medium uppercase tracking-wide text-gray-500 dark:text-gray-400'>
              {t('settings.plugins.status', { defaultValue: 'Status' })}
            </p>
            <p className='mt-1 text-sm text-gray-900 dark:text-gray-100'>
              {plugin.active
                ? t('settings.plugins.activeLabel')
                : t('settings.plugins.inactive')}
            </p>
          </div>
          <div className='rounded-lg bg-gray-50 p-3 dark:bg-dark-50'>
            <p className='text-xs font-medium uppercase tracking-wide text-gray-500 dark:text-gray-400'>
              {t('settings.plugins.models')}
            </p>
            <p className='mt-1 font-mono text-sm tabular-nums text-gray-900 dark:text-gray-100'>
              {catalog.length}
            </p>
          </div>
          <div className='min-w-0 rounded-lg bg-gray-50 p-3 dark:bg-dark-50'>
            <p className='text-xs font-medium uppercase tracking-wide text-gray-500 dark:text-gray-400'>
              {t('settings.plugins.defaultEndpoint', {
                defaultValue: 'Default endpoint',
              })}
            </p>
            <p
              className='mt-1 truncate text-sm text-gray-900 dark:text-gray-100'
              title={defaultEndpoint}
            >
              {defaultEndpoint}
            </p>
          </div>
        </div>

        {(plugin.pricing_source ||
          (plugin.modalities && plugin.modalities.length > 0)) && (
          <p className='text-xs text-gray-500 dark:text-gray-400'>
            {plugin.modalities && plugin.modalities.length > 0 && (
              <span>{plugin.modalities.join(' / ')}</span>
            )}
            {plugin.modalities?.length && plugin.pricing_source ? ' · ' : ''}
            {plugin.pricing_source && <span>{plugin.pricing_source}</span>}
            {plugin.data_verified_at && (
              <span>
                {' · '}
                {plugin.data_verified_at}
              </span>
            )}
          </p>
        )}
      </div>

      {expanded && hasConfiguration && (
        <div id={configurationPanelId}>
          {requiresApiKey && (
            <ApiKeyPanel
              plugin={plugin}
              hasApiKey={hasApiKey}
              apiKey={apiKey}
              showApiKey={showApiKey}
              savingApiKey={savingApiKey}
              onApiKeyChange={onApiKeyChange}
              onShowApiKeyChange={onShowApiKeyChange}
              onSaveApiKey={onSaveApiKey}
              onDeleteApiKey={onDeleteApiKey}
            />
          )}

          {hasVariables && (
            <div className='mt-4 rounded-lg border border-gray-200 bg-gray-50 p-4 dark:border-dark-300 dark:bg-dark-50'>
              <div className='mb-2 flex items-center gap-2'>
                <Sliders className='h-4 w-4 text-gray-500' />
                <h5 className='text-sm font-medium text-gray-700 dark:text-gray-300'>
                  {t('settings.plugins.providerSettings')} (
                  {visibleVariables.length})
                </h5>
              </div>
              <PluginVariablesEditor key={plugin.id} plugin={plugin} />
            </div>
          )}
        </div>
      )}

      {onSaveManualModels && (
        <section
          data-testid='manual-models-section'
          className='mt-5 rounded-lg border border-gray-200 bg-gray-50 p-4 dark:border-dark-300 dark:bg-dark-50'
        >
          <div className='mb-2 flex flex-wrap items-center justify-between gap-2'>
            <div>
              <h5 className='text-sm font-medium text-gray-800 dark:text-gray-200'>
                {t('settings.plugins.manualModelsTitle', {
                  defaultValue: 'Manual Model IDs',
                })}
              </h5>
              <p className='text-xs text-gray-500 dark:text-gray-400'>
                {t('settings.plugins.manualModelsDescription', {
                  defaultValue:
                    'Pin model identifiers that are kept across catalog refreshes.',
                })}
              </p>
            </div>
          </div>
          <div className='flex items-center gap-2'>
            <input
              type='text'
              value={newManualModelId}
              onChange={e => setNewManualModelId(e.target.value)}
              placeholder={t('settings.plugins.manualModelPlaceholder', {
                defaultValue: 'e.g. meta/llama-3.1-8b-instruct',
              })}
              className='flex-1 rounded-md border border-gray-300 bg-white px-3 py-1.5 font-mono text-xs text-gray-900 placeholder:text-ink-muted dark:border-dark-300 dark:bg-dark-100 dark:text-gray-100'
              disabled={savingManualModels}
            />
            <Button
              variant='outline'
              size='sm'
              data-testid='add-manual-model-btn'
              onClick={() => void handleAddManualModel()}
              disabled={savingManualModels || !newManualModelId.trim()}
            >
              {savingManualModels ? (
                <Loader2 className='h-4 w-4 animate-spin' />
              ) : (
                <>
                  <Plus className='me-1 h-3.5 w-3.5' />
                  {t('settings.plugins.addManualModel', {
                    defaultValue: 'Add model',
                  })}
                </>
              )}
            </Button>
          </div>
          {manualModels.length > 0 && (
            <ul className='mt-3 space-y-1.5'>
              {manualModels.map(modelId => (
                <li
                  key={modelId}
                  className='flex items-center justify-between rounded-md border border-gray-200 bg-white px-2.5 py-1.5 font-mono text-xs text-gray-800 dark:border-dark-300 dark:bg-dark-100 dark:text-gray-200'
                >
                  <span className='truncate'>{modelId}</span>
                  <button
                    type='button'
                    onClick={() =>
                      void onSaveManualModels(
                        manualModels.filter(entry => entry !== modelId)
                      )
                    }
                    disabled={savingManualModels}
                    aria-label={t('common.remove')}
                    className='ms-2 text-gray-400 hover:text-error-600'
                  >
                    <X className='h-3.5 w-3.5' />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      <ProviderModelCatalog
        catalog={catalog}
        canRefresh={pluginSupportsModelRefresh(plugin)}
        refreshing={refreshingModels}
        onRefresh={onRefreshModels}
      />
    </div>
  );
}

interface ProviderModelCatalogProps {
  catalog: PluginProviderCatalogEntry[];
  canRefresh: boolean;
  refreshing: boolean;
  onRefresh: () => void;
}

function ProviderModelCatalog({
  catalog,
  canRefresh,
  refreshing,
  onRefresh,
}: ProviderModelCatalogProps) {
  const { t } = useTranslation();

  return (
    <section data-testid='provider-model-catalog' className='mt-5'>
      <div className='mb-3 flex flex-wrap items-center justify-between gap-2'>
        <div>
          <h5 className='text-sm font-semibold text-gray-900 dark:text-gray-100'>
            {t('settings.plugins.modelCatalog', {
              defaultValue: 'Model catalog',
            })}
          </h5>
          <p className='mt-0.5 text-xs text-gray-500 dark:text-gray-400'>
            {t('settings.plugins.modelCatalogDescription', {
              defaultValue:
                'Discovered and configured models for this provider and its capabilities.',
            })}
          </p>
        </div>
        {canRefresh && (
          <Button
            variant='outline'
            size='sm'
            onClick={onRefresh}
            disabled={refreshing}
            aria-busy={refreshing}
          >
            {refreshing ? (
              <Loader2 className='h-4 w-4 animate-spin' />
            ) : (
              <RefreshCw className='h-4 w-4' />
            )}
            {t('settings.plugins.refreshModels', {
              defaultValue: 'Refresh models',
            })}
          </Button>
        )}
      </div>

      {catalog.length === 0 ? (
        <div className='rounded-lg border border-dashed border-gray-300 p-6 text-center text-sm text-gray-500 dark:border-dark-300 dark:text-gray-400'>
          {t('settings.plugins.noModelsConfigured', {
            defaultValue: 'No models are configured for this provider.',
          })}
        </div>
      ) : (
        <div className='max-h-104 overflow-auto rounded-lg border border-gray-200 dark:border-dark-300'>
          <table className='w-full min-w-[24rem] text-start text-sm'>
            <thead className='sticky top-0 z-10 bg-gray-50 text-xs uppercase tracking-wide text-gray-500 dark:bg-dark-50 dark:text-gray-400'>
              <tr>
                <th scope='col' className='px-3 py-2 text-start font-medium'>
                  {t('settings.plugins.modelId', {
                    defaultValue: 'Model ID',
                  })}
                </th>
                <th scope='col' className='px-3 py-2 text-start font-medium'>
                  {t('settings.plugins.capabilities', {
                    defaultValue: 'Capabilities',
                  })}
                </th>
              </tr>
            </thead>
            <tbody className='divide-y divide-gray-200 dark:divide-dark-300'>
              {catalog.map(model => (
                <tr key={model.id}>
                  <td className='px-3 py-2.5 font-mono text-xs text-gray-900 dark:text-gray-100'>
                    {model.id}
                  </td>
                  <td className='px-3 py-2.5 text-xs text-gray-600 dark:text-gray-300'>
                    {model.capabilities
                      .map(capability =>
                        t(
                          `settings.plugins.capability.${capability.toLowerCase()}`,
                          { defaultValue: capability }
                        )
                      )
                      .join(' · ')}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

interface ApiKeyPanelProps {
  plugin: Plugin;
  hasApiKey: boolean;
  apiKey: string;
  showApiKey: boolean;
  savingApiKey: boolean;
  onApiKeyChange: (apiKey: string) => void;
  onShowApiKeyChange: (show: boolean) => void;
  onSaveApiKey: () => void;
  onDeleteApiKey: () => void;
}

function ApiKeyPanel({
  plugin,
  hasApiKey,
  apiKey,
  showApiKey,
  savingApiKey,
  onApiKeyChange,
  onShowApiKeyChange,
  onSaveApiKey,
  onDeleteApiKey,
}: ApiKeyPanelProps) {
  const { t } = useTranslation();
  const apiKeyInputId = useId();

  return (
    <div className='mt-4 rounded-lg border border-gray-200 bg-gray-50 p-4 dark:border-dark-300 dark:bg-dark-50'>
      <div className='mb-3 flex items-center gap-2'>
        <Key className='h-4 w-4 text-gray-500' />
        <h6 className='text-sm font-medium text-gray-700 dark:text-gray-300'>
          {t('settings.plugins.apiKeyConfiguration')}
        </h6>
      </div>
      <p className='mb-3 text-xs text-gray-500 dark:text-gray-400'>
        {t('settings.plugins.apiKeyDescription', {
          name: plugin.name,
          defaultValue: 'Store a personal API key for {{name}}.',
        })}
        {plugin.auth?.key_env && (
          <span className='mt-1 block'>
            {t('settings.plugins.apiKeyEnvAlternative')}{' '}
            <code className='rounded-sm bg-gray-200 px-1 dark:bg-dark-200'>
              {plugin.auth.key_env}
            </code>{' '}
            {t('settings.plugins.environmentVariable')}.
          </span>
        )}
      </p>

      {hasApiKey ? (
        <div className='flex items-center justify-between rounded-lg border border-green-200 bg-green-50 p-3 dark:border-green-800 dark:bg-green-900/20'>
          <div className='flex items-center gap-2'>
            <Check className='h-4 w-4 text-green-600' />
            <span className='text-sm text-green-700 dark:text-green-300'>
              {t('settings.plugins.apiKeyConfigured')}
            </span>
          </div>
          <Button
            variant='danger'
            size='sm'
            onClick={onDeleteApiKey}
            disabled={savingApiKey}
          >
            {savingApiKey ? (
              <Loader2 className='h-4 w-4 animate-spin' />
            ) : (
              t('common.remove')
            )}
          </Button>
        </div>
      ) : (
        <div className='space-y-3'>
          <div className='relative'>
            <label htmlFor={apiKeyInputId} className='sr-only'>
              {t('settings.plugins.apiKey.title')}
            </label>
            <input
              id={apiKeyInputId}
              type={showApiKey ? 'text' : 'password'}
              value={apiKey}
              onChange={event => onApiKeyChange(event.target.value)}
              placeholder={t('settings.plugins.apiKeyPlaceholder')}
              disabled={savingApiKey}
              className='w-full rounded-md border border-gray-300 bg-white p-2 pe-10 text-gray-900 placeholder:text-ink-muted dark:border-dark-300 dark:bg-dark-100 dark:text-dark-800'
            />
            <button
              type='button'
              onClick={() => onShowApiKeyChange(!showApiKey)}
              aria-controls={apiKeyInputId}
              aria-label={
                showApiKey
                  ? t('settings.plugins.hideApiKey')
                  : t('settings.plugins.showApiKey')
              }
              disabled={savingApiKey}
              className='absolute inset-e-2 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 disabled:cursor-not-allowed disabled:opacity-50'
            >
              {showApiKey ? (
                <EyeOff className='h-4 w-4' />
              ) : (
                <Eye className='h-4 w-4' />
              )}
            </button>
          </div>
          <div className='flex justify-end'>
            <Button
              size='sm'
              onClick={onSaveApiKey}
              disabled={savingApiKey || !apiKey.trim()}
            >
              {savingApiKey ? (
                <>
                  <Loader2 className='me-2 h-4 w-4 animate-spin' />
                  {t('common.saving')}
                </>
              ) : (
                t('settings.plugins.saveApiKey')
              )}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
