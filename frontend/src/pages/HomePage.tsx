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
  ArrowRight,
  BookOpen,
  Bot,
  Briefcase,
  Cpu,
  Ghost,
  GitBranch,
  MessageSquare,
  Package,
  Plug,
  Sparkles,
} from 'lucide-react';
import { useAuthStore } from '@/store/authStore';
import { useChatStore } from '@/store/chatStore';
import { usePluginStore } from '@/store/pluginStore';
import { useWorkStore } from '@/store/workStore';
import { agentsApi, fusionApi, type CustomAgent } from '@/utils/api';
import type { UnifiedCatalogSnapshot } from '@/utils/api/fusionApi';
import {
  startIncognitoChat,
  startNewChat,
  startNewWork,
} from '@/utils/appNavigation';
import { workStatusPresentation } from '@/utils/workStatus';
import { isWorkTaskActive } from '@/types/work';
import { cn, formatTimestamp, isMac } from '@/utils';
import { resolveAppVersion } from '@/utils/appVersion';

const greetingKeyForHour = (hour: number): string => {
  if (hour < 5) return 'chat.greeting.night';
  if (hour < 12) return 'chat.greeting.morning';
  if (hour < 18) return 'chat.greeting.afternoon';
  return 'chat.greeting.evening';
};

const sectionHeadingClass = 'text-xs font-medium text-ink-muted';

const rowClass =
  'group flex min-h-10 w-full items-center gap-3 rounded-lg px-2.5 py-2 text-start text-sm text-ink-muted transition-colors hover:bg-interactive-hover hover:text-ink outline-hidden focus-visible:ring-2 focus-visible:ring-primary-500 touch-manipulation';

function openSettingsTab(tab: string) {
  window.dispatchEvent(
    new CustomEvent('libre:open-settings', { detail: { tab } })
  );
}

export const HomePage: React.FC = () => {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const { user, systemInfo, canUseWork } = useAuthStore();
  const sessions = useChatStore(state => state.sessions);
  const chatModels = useChatStore(state => state.models);
  const setSelectedModel = useChatStore(state => state.setSelectedModel);
  const plugins = usePluginStore(state => state.plugins);
  const pluginStatus = usePluginStore(state => state.pluginStatus);
  const loadPlugins = usePluginStore(state => state.loadPlugins);
  const loadPluginStatus = usePluginStore(state => state.loadPluginStatus);
  const workTasks = useWorkStore(state => state.tasks);
  const capabilities = useWorkStore(state => state.capabilities);
  const loadWorkTasks = useWorkStore(state => state.loadTasks);
  const loadCapabilities = useWorkStore(state => state.loadCapabilities);
  const [agents, setAgents] = useState<CustomAgent[] | null>(null);
  const [unifiedCatalog, setUnifiedCatalog] =
    useState<UnifiedCatalogSnapshot | null>(null);

  const showWork = canUseWork();

  useEffect(() => {
    void loadPlugins().catch(() => {});
    void loadPluginStatus().catch(() => {});
    let active = true;
    agentsApi
      .list()
      .then(res => {
        if (!active) return;
        setAgents(res.success && Array.isArray(res.data) ? res.data : []);
      })
      .catch(() => {
        if (active) setAgents([]);
      });
    fusionApi
      .getCatalog({ includeUnavailable: true })
      .then(res => {
        if (!active) return;
        if (res.success && res.data) setUnifiedCatalog(res.data);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [loadPlugins, loadPluginStatus]);

  useEffect(() => {
    if (!showWork) return;
    loadWorkTasks(true).catch(() => {});
    loadCapabilities().catch(() => {});
  }, [showWork, loadWorkTasks, loadCapabilities]);

  const greeting = t(greetingKeyForHour(new Date().getHours()));
  const name = user?.username;
  const mod = isMac() ? '⌘' : 'Ctrl';
  const appVersion = resolveAppVersion(systemInfo?.version);

  const recentSessions = useMemo(
    () => [...sessions].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 5),
    [sessions]
  );

  const recentWork = useMemo(
    () =>
      [...workTasks]
        .sort(
          (a, b) =>
            new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
        )
        .slice(0, 3),
    [workTasks]
  );

  const recentlyUsedModels = useMemo(() => {
    const seen = new Set<string>();
    const list: Array<{
      modelName: string;
      providerId: string | null;
      providerType: 'ollama' | 'plugin' | 'agent' | null;
      lastUsed: number;
      available: boolean;
    }> = [];
    const sorted = [...sessions].sort((a, b) => b.updatedAt - a.updatedAt);
    for (const session of sorted) {
      if (!session.model || session.model.startsWith('persona:')) continue;
      const key = `${session.providerId || 'ollama'}:${session.model}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const match = chatModels.find(
        m =>
          !m.isPersona &&
          m.name === session.model &&
          (!session.providerId || m.pluginId === session.providerId)
      );
      list.push({
        modelName: session.model,
        providerId: session.providerId ?? null,
        providerType:
          session.providerType ?? (session.providerId ? 'plugin' : 'ollama'),
        lastUsed: session.updatedAt,
        available: match ? !match.isUnavailable : false,
      });
      if (list.length >= 4) break;
    }
    return list;
  }, [chatModels, sessions]);

  const statusByPluginId = useMemo(
    () => new Map(pluginStatus.map(status => [status.id, status])),
    [pluginStatus]
  );

  const activePluginsCount = useMemo(
    () =>
      plugins.filter(plugin => {
        const status = statusByPluginId.get(plugin.id);
        return Boolean(plugin.active || status?.active || status?.available);
      }).length,
    [plugins, statusByPluginId]
  );

  const eligibleChatModelsCount = useMemo(
    () =>
      chatModels.filter(m => !m.isPersona && !m.isUnavailable && !m.isDecision)
        .length,
    [chatModels]
  );

  const localDeploymentCounts = useMemo(() => {
    if (unifiedCatalog) {
      const localDeployments = unifiedCatalog.deployments.filter(
        d => d.capabilities.pricing.tier === 'local'
      );
      return {
        available: localDeployments.filter(d => d.availability === 'available')
          .length,
        total: localDeployments.length,
        fromRegistry: true,
      };
    }
    const localChatModels = chatModels.filter(
      m =>
        !m.isPersona &&
        !m.isDecision &&
        !m.isPlugin &&
        !m.isAgent &&
        !/(^|[-:])cloud$/i.test(m.name)
    );
    return {
      available: localChatModels.filter(m => !m.isUnavailable).length,
      total: localChatModels.length,
      fromRegistry: false,
    };
  }, [chatModels, unifiedCatalog]);

  const activeRuntimes = capabilities?.activeRuntimes?.user ?? 0;
  const hasContinue = recentSessions.length > 0 || recentWork.length > 0;

  return (
    <div
      data-testid='home-page'
      className='h-full overflow-y-auto scrollbar-thin'
    >
      <div className='mx-auto w-full max-w-4xl px-4 py-8 sm:px-6 sm:py-10'>
        <header className='border-b border-line pb-6'>
          <h1 className='text-2xl font-semibold tracking-tight text-ink sm:text-[1.75rem]'>
            {name
              ? t('home.greetingWithName', { greeting, name })
              : t('home.greeting', { greeting })}
          </h1>
          <p
            data-testid='app-version'
            className='mt-1 font-mono text-xs text-ink-subtle tabular-nums'
          >
            {window.location.host || 'Libre WebUI'}
            {appVersion ? ` · v${appVersion}` : ''}
          </p>

          <div className='mt-5 flex flex-wrap gap-2'>
            <button
              type='button'
              data-testid='home-new-chat'
              onClick={() => startNewChat(navigate)}
              className='inline-flex min-h-10 items-center gap-2 rounded-xl bg-ink px-4 py-2 text-sm font-medium text-canvas transition-opacity hover:opacity-90 outline-hidden focus-visible:ring-2 focus-visible:ring-primary-500 touch-manipulation'
            >
              <MessageSquare className='h-4 w-4 shrink-0' />
              <span>{t('tabs.newChat', 'New Chat')}</span>
              <span className='hidden font-mono text-[10px] opacity-70 sm:inline'>
                {mod}⇧O
              </span>
            </button>
            <button
              type='button'
              data-testid='home-incognito-chat'
              onClick={() => startIncognitoChat(navigate)}
              className='inline-flex min-h-10 items-center gap-2 rounded-xl border border-line bg-surface-subtle px-3.5 py-2 text-sm font-medium text-ink transition-colors hover:bg-interactive-hover outline-hidden focus-visible:ring-2 focus-visible:ring-primary-500 touch-manipulation'
            >
              <Ghost className='h-4 w-4 shrink-0 text-ink-muted' />
              <span>{t('chat.session.incognito', 'Incognito Chat')}</span>
            </button>
            {showWork && (
              <button
                type='button'
                data-testid='home-new-work'
                onClick={() => startNewWork(navigate)}
                className='inline-flex min-h-10 items-center gap-2 rounded-xl border border-line bg-surface-subtle px-3.5 py-2 text-sm font-medium text-ink transition-colors hover:bg-interactive-hover outline-hidden focus-visible:ring-2 focus-visible:ring-primary-500 touch-manipulation'
              >
                <Briefcase className='h-4 w-4 shrink-0 text-ink-muted' />
                <span>{t('tabs.newWork', 'New Work')}</span>
              </button>
            )}
            <button
              type='button'
              data-testid='home-browse-models'
              onClick={() => navigate('/models')}
              className='inline-flex min-h-10 items-center gap-2 rounded-xl border border-line bg-surface-subtle px-3.5 py-2 text-sm font-medium text-ink transition-colors hover:bg-interactive-hover outline-hidden focus-visible:ring-2 focus-visible:ring-primary-500 touch-manipulation'
            >
              <Cpu className='h-4 w-4 shrink-0 text-ink-muted' />
              <span>{t('home.browseModels', 'Browse Models')}</span>
            </button>
          </div>
        </header>

        <div className='mt-7 grid min-w-0 grid-cols-1 gap-8 md:grid-cols-5'>
          <section className='min-w-0 md:col-span-3'>
            <div className='mb-2 flex items-baseline justify-between'>
              <h2 className={sectionHeadingClass}>
                {t('home.continue', 'Continue')}
              </h2>
              {showWork && activeRuntimes > 0 && (
                <span className='font-mono text-[11px] tabular-nums text-ink-subtle'>
                  {activeRuntimes} {t('home.active', 'active')}
                </span>
              )}
            </div>

            {hasContinue ? (
              <div className='-mx-2.5 flex flex-col divide-y divide-line/60'>
                {recentWork.map(task => {
                  const status = workStatusPresentation[task.status];
                  const statusLabel = t(status.labelKey, status.label);
                  return (
                    <button
                      key={task.id}
                      type='button'
                      data-testid='home-continue-work'
                      className={rowClass}
                      onClick={() => navigate(`/work/${task.id}`)}
                    >
                      <Briefcase className='h-4 w-4 shrink-0 text-ink-subtle' />
                      <span className='min-w-0 flex-1 truncate text-ink'>
                        {task.title ||
                          t('work.tasks.untitled', 'Untitled task')}
                      </span>
                      <span className='shrink-0 font-mono text-[11px] tabular-nums text-ink-subtle'>
                        {statusLabel}
                        {!isWorkTaskActive(task) &&
                          ` · ${formatTimestamp(
                            new Date(task.updatedAt).getTime(),
                            i18n.language
                          )}`}
                      </span>
                    </button>
                  );
                })}
                {recentSessions.map(session => (
                  <button
                    key={session.id}
                    type='button'
                    data-testid='home-continue-chat'
                    className={rowClass}
                    onClick={() => navigate(`/c/${session.id}`)}
                  >
                    <MessageSquare className='h-4 w-4 shrink-0 text-ink-subtle' />
                    <span className='min-w-0 flex-1 truncate text-ink'>
                      {session.title || t('tabs.chat', 'Chat')}
                    </span>
                    <span className='shrink-0 font-mono text-[11px] tabular-nums text-ink-subtle'>
                      <span className='hidden sm:inline'>
                        {session.model.startsWith('persona:')
                          ? chatModels.find(
                              model =>
                                model.isPersona && model.name === session.model
                            )?.personaName || t('chat.persona.label', 'Persona')
                          : session.model}
                        {' · '}
                      </span>
                      {formatTimestamp(session.updatedAt, i18n.language)}
                    </span>
                  </button>
                ))}
              </div>
            ) : (
              <div className='rounded-xl border border-line bg-surface-subtle/40 px-4 py-5 text-sm text-ink-muted'>
                <p>
                  {t(
                    'home.emptyContinue',
                    'No recent chats or work tasks yet. Start a new chat to begin.'
                  )}
                </p>
              </div>
            )}

            <div className='mt-7'>
              <div className='mb-2 flex items-center justify-between'>
                <h2 className={sectionHeadingClass}>
                  {t('home.recentModels', 'Recently Used Models')}
                </h2>
                <button
                  type='button'
                  onClick={() => navigate('/models')}
                  className='inline-flex items-center gap-1 text-xs font-medium text-ink-muted hover:text-ink outline-hidden focus-visible:ring-2 focus-visible:ring-primary-500 rounded-md'
                >
                  {t('home.viewAll', 'View all')}
                  <ArrowRight className='h-3 w-3 rtl:rotate-180' />
                </button>
              </div>

              {recentlyUsedModels.length > 0 ? (
                <div className='-mx-2.5 flex flex-col divide-y divide-line/60'>
                  {recentlyUsedModels.map(item => (
                    <button
                      key={`${item.providerId || 'ollama'}:${item.modelName}`}
                      type='button'
                      className={rowClass}
                      onClick={() => {
                        void setSelectedModel(
                          item.modelName,
                          item.providerType,
                          item.providerId
                        );
                        startNewChat(navigate);
                      }}
                    >
                      <Cpu className='h-4 w-4 shrink-0 text-ink-subtle' />
                      <span
                        dir='ltr'
                        className='min-w-0 flex-1 truncate font-mono text-xs text-ink'
                      >
                        {item.modelName}
                      </span>
                      <span className='shrink-0 font-mono text-[11px] tabular-nums text-ink-subtle'>
                        {item.available
                          ? t('modelsPage.status.available', 'Available')
                          : t('modelsPage.status.unavailable', 'Unavailable')}
                        {' · '}
                        {formatTimestamp(item.lastUsed, i18n.language)}
                      </span>
                    </button>
                  ))}
                </div>
              ) : (
                <p className='text-sm text-ink-muted'>
                  {t(
                    'home.noRecentModels',
                    'Models you chat with will appear here for quick access.'
                  )}
                </p>
              )}
            </div>
          </section>

          <aside className='min-w-0 space-y-7 md:col-span-2'>
            <section>
              <div className='mb-2 flex items-center justify-between'>
                <h2 className={sectionHeadingClass}>
                  {t('home.providerStatus', 'Providers & Models')}
                </h2>
                <button
                  type='button'
                  onClick={() => openSettingsTab('plugins')}
                  className='text-xs font-medium text-ink-muted hover:text-ink outline-hidden focus-visible:ring-2 focus-visible:ring-primary-500 rounded-md'
                >
                  {t('home.configure', 'Configure')}
                </button>
              </div>
              <div className='rounded-xl border border-line bg-surface-subtle/40 p-4'>
                <dl className='space-y-2 text-sm'>
                  <div className='flex items-baseline justify-between gap-2'>
                    <dt className='text-ink-muted'>
                      {t('home.eligibleChatModels', 'Eligible chat models')}
                    </dt>
                    <dd
                      data-testid='home-eligible-chat-models'
                      className='font-mono font-medium tabular-nums text-ink'
                    >
                      {eligibleChatModelsCount}
                    </dd>
                  </div>
                  {unifiedCatalog && (
                    <div className='space-y-0.5'>
                      <div className='flex items-baseline justify-between gap-2'>
                        <dt className='text-ink-muted'>
                          {t(
                            'home.registeredDeployments',
                            'Registered deployments'
                          )}
                        </dt>
                        <dd
                          data-testid='home-registered-deployments'
                          className='font-mono font-medium tabular-nums text-ink'
                        >
                          {unifiedCatalog.totalDeployments}
                        </dd>
                      </div>
                      <p
                        data-testid='home-deployment-breakdown'
                        className='text-end text-[11px] tabular-nums text-ink-subtle'
                      >
                        {t('home.deploymentBreakdown', {
                          available: unifiedCatalog.availableDeployments,
                          unavailable: unifiedCatalog.unavailableDeployments,
                          defaultValue:
                            '{{available}} available · {{unavailable}} unavailable',
                        })}
                      </p>
                    </div>
                  )}
                  <div className='flex items-baseline justify-between gap-2'>
                    <dt className='text-ink-muted'>
                      {localDeploymentCounts.fromRegistry
                        ? t('home.localDeployments', 'Local deployments')
                        : t('home.localModels', 'Local models')}
                    </dt>
                    <dd className='font-mono font-medium tabular-nums text-ink'>
                      {localDeploymentCounts.available}
                      {localDeploymentCounts.total !==
                        localDeploymentCounts.available && (
                        <span className='text-ink-subtle'>
                          {' / '}
                          {localDeploymentCounts.total}
                        </span>
                      )}
                    </dd>
                  </div>
                  <div className='flex items-baseline justify-between gap-2'>
                    <dt className='text-ink-muted'>
                      {t('home.activeProviders', 'Active providers')}
                    </dt>
                    <dd className='font-mono font-medium tabular-nums text-ink'>
                      {activePluginsCount}
                      <span className='text-ink-subtle'>
                        {' / '}
                        {plugins.length}
                      </span>
                    </dd>
                  </div>
                </dl>
                <div className='mt-3 border-t border-line pt-3'>
                  <button
                    type='button'
                    onClick={() => navigate('/models')}
                    className='inline-flex items-center gap-1.5 text-xs font-medium text-ink hover:underline outline-hidden focus-visible:ring-2 focus-visible:ring-primary-500 rounded-md'
                  >
                    <Plug className='h-3.5 w-3.5 text-ink-subtle' />
                    {t('home.openModelCatalog', 'Open Model Catalog')}
                  </button>
                </div>
              </div>
            </section>

            <section>
              <div className='mb-2 flex items-center justify-between'>
                <h2 className={sectionHeadingClass}>
                  {t('home.agentsSummary', 'Agents')}
                </h2>
                <button
                  type='button'
                  onClick={() => navigate('/agents')}
                  className='text-xs font-medium text-ink-muted hover:text-ink outline-hidden focus-visible:ring-2 focus-visible:ring-primary-500 rounded-md'
                >
                  {t('home.manage', 'Manage')}
                </button>
              </div>
              {agents === null ? (
                <p className='text-xs text-ink-subtle'>
                  {t('common.loading', 'Loading…')}
                </p>
              ) : agents.length > 0 ? (
                <div className='-mx-2.5 flex flex-col divide-y divide-line/60'>
                  {agents.slice(0, 3).map(agent => (
                    <button
                      key={agent.id}
                      type='button'
                      className={rowClass}
                      onClick={() => navigate('/agents')}
                    >
                      <Bot className='h-4 w-4 shrink-0 text-ink-subtle' />
                      <span className='min-w-0 flex-1 truncate text-ink'>
                        {agent.name}
                      </span>
                      <span className='shrink-0 text-[11px] text-ink-subtle'>
                        {agent.enabled
                          ? t('home.agentEnabled', 'Enabled')
                          : t('home.agentDisabled', 'Disabled')}
                      </span>
                    </button>
                  ))}
                </div>
              ) : (
                <div className='rounded-xl border border-line bg-surface-subtle/40 px-4 py-3.5 text-xs text-ink-muted'>
                  <p>
                    {t('home.emptyAgents', 'No custom agents created yet.')}
                  </p>
                  <button
                    type='button'
                    onClick={() => navigate('/agents')}
                    className='mt-2 font-medium text-ink hover:underline outline-hidden focus-visible:ring-2 focus-visible:ring-primary-500 rounded-md'
                  >
                    {t('home.createAgent', 'Create your first agent')}
                  </button>
                </div>
              )}
            </section>

            <section>
              <h2 className={cn(sectionHeadingClass, 'mb-2')}>
                {t('home.explore', 'Quick Access')}
              </h2>
              <div className='-mx-2.5 flex flex-col'>
                {(
                  [
                    [
                      '/gallery',
                      Sparkles,
                      t('sidebar.navigation.imagine', 'Images'),
                      () => navigate('/gallery'),
                    ],
                    [
                      '/workflows',
                      GitBranch,
                      t('sidebar.navigation.workflows', 'Workflows'),
                      () => navigate('/workflows'),
                    ],
                    [
                      '/artifacts',
                      Package,
                      t('tabs.artifacts', 'Artifacts'),
                      () => navigate('/artifacts'),
                    ],
                    [
                      'knowledge',
                      BookOpen,
                      t('home.knowledgeSettings', 'Knowledge & Documents'),
                      () => openSettingsTab('documents'),
                    ],
                  ] as const
                ).map(([key, Icon, label, action]) => (
                  <button
                    key={key}
                    type='button'
                    className={rowClass}
                    onClick={action}
                  >
                    <Icon className='h-4 w-4 shrink-0 text-ink-subtle transition-colors group-hover:text-ink-muted' />
                    <span className='flex-1 truncate'>{label}</span>
                  </button>
                ))}
              </div>
            </section>
          </aside>
        </div>
      </div>
    </div>
  );
};

export default HomePage;
