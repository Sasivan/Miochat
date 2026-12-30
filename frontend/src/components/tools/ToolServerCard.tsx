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
import { useTranslation } from 'react-i18next';
import {
  Activity,
  ChevronDown,
  ChevronRight,
  Database,
  KeyRound,
  Link2,
  Loader2,
  Pencil,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { Button, IconAction, Switch, modalFieldClass } from '@/components/ui';
import { toolsApi } from '@/utils/api';
import type {
  McpResourceItem,
  McpResourceReadResult,
  McpServerHealth,
  ToolServerOAuthStatus,
  ToolServerToolView,
  ToolServerView,
} from '@/utils/api/toolsApi';
import { cn } from '@/utils';
import { createLogger } from '@/utils/logger';

const logger = createLogger('components:tools');

/** The backend's explanation for a failed request (e.g. the egress guard
 * refusing a private address) — far more useful than a generic toast. */
const apiErrorMessage = (error: unknown): string | undefined => {
  const backendError = (error as { response?: { data?: { error?: string } } })
    .response?.data?.error;
  if (backendError) return backendError;
  // A locally thrown Error carries the API's message; an Axios error's own
  // message is just the status line, so skip it.
  return error instanceof Error && !('response' in error) && error.message
    ? error.message
    : undefined;
};

interface ToolServerCardProps {
  server: ToolServerView;
  isAdmin: boolean;
  onEdit: (server: ToolServerView) => void;
  onDelete: (server: ToolServerView) => void;
  /** Re-reads the server list after a mutation that changes it. */
  onChanged: () => void;
}

export const ToolServerCard: React.FC<ToolServerCardProps> = ({
  server,
  isAdmin,
  onEdit,
  onDelete,
  onChanged,
}) => {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  const [tools, setTools] = useState<ToolServerToolView[]>([]);
  const [toolsLoading, setToolsLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [credentialOpen, setCredentialOpen] = useState(false);
  const [secret, setSecret] = useState('');
  const [savingSecret, setSavingSecret] = useState(false);
  const isOAuth = server.authMode === 'oauth';
  const [oauthStatus, setOauthStatus] = useState<ToolServerOAuthStatus | null>(
    null
  );
  const [oauthBusy, setOauthBusy] = useState(false);
  const [healthLoading, setHealthLoading] = useState(false);
  const [healthResult, setHealthResult] = useState<McpServerHealth | null>(
    null
  );
  const [healthError, setHealthError] = useState<string | null>(null);
  const [resourcesOpen, setResourcesOpen] = useState(false);
  const [resourcesLoading, setResourcesLoading] = useState(false);
  const [resources, setResources] = useState<McpResourceItem[]>([]);
  const [resourcesError, setResourcesError] = useState<string | null>(null);
  const [selectedResource, setSelectedResource] =
    useState<McpResourceReadResult | null>(null);
  const [readingUri, setReadingUri] = useState<string | null>(null);

  const handleCheckHealth = async () => {
    setHealthLoading(true);
    setHealthError(null);
    try {
      const response = await toolsApi.probeServerHealth(server.id);
      if (!response.success || !response.data) {
        throw new Error(response.error || 'Health check failed');
      }
      setHealthResult(response.data);
      if (response.data.healthy) {
        toast.success(`${server.name} healthy (${response.data.latencyMs} ms)`);
      } else {
        toast.error(response.data.error || `${server.name} reported unhealthy`);
      }
    } catch (error) {
      const message = apiErrorMessage(error) || 'Health check failed';
      setHealthError(message);
      setHealthResult(null);
      toast.error(message);
    } finally {
      setHealthLoading(false);
    }
  };

  const handleToggleResources = async () => {
    const next = !resourcesOpen;
    setResourcesOpen(next);
    if (!next) return;
    setResourcesLoading(true);
    setResourcesError(null);
    try {
      const response = await toolsApi.listServerResources(server.id);
      if (!response.success || !response.data) {
        throw new Error(response.error || 'Failed to list resources');
      }
      setResources(response.data);
    } catch (error) {
      setResourcesError(apiErrorMessage(error) || 'Failed to list resources');
      setResources([]);
    } finally {
      setResourcesLoading(false);
    }
  };

  const handleReadResource = async (uri: string) => {
    setReadingUri(uri);
    setResourcesError(null);
    try {
      const response = await toolsApi.readServerResource(server.id, uri);
      if (!response.success || !response.data) {
        throw new Error(response.error || 'Failed to read resource');
      }
      setSelectedResource(response.data);
    } catch (error) {
      const message = apiErrorMessage(error) || 'Failed to read resource';
      setResourcesError(message);
      toast.error(message);
    } finally {
      setReadingUri(null);
    }
  };

  // An OAuth server reports the connection per person, so the card asks
  // rather than inferring it from the shared server row.
  useEffect(() => {
    if (!isOAuth) return undefined;
    let cancelled = false;
    toolsApi
      .getOAuthStatus(server.id)
      .then(response => {
        if (cancelled || !response.success || !response.data) return;
        setOauthStatus(response.data);
      })
      .catch(error => {
        logger.error('Failed to read the OAuth status:', error);
      });
    return () => {
      cancelled = true;
    };
  }, [isOAuth, server.id]);

  const oauthConnected = oauthStatus?.connected ?? server.hasCredential;

  const handleConnect = async () => {
    setOauthBusy(true);
    try {
      const response = await toolsApi.startOAuth(server.id);
      if (!response.success || !response.data?.authorizeUrl) {
        throw new Error(response.error);
      }
      // A full-page redirect, like every other sign-in here: the tokens are
      // exchanged server-side and never touch this page.
      window.location.assign(response.data.authorizeUrl);
    } catch (error) {
      logger.error('Failed to start the OAuth connection:', error);
      toast.error(apiErrorMessage(error) || t('toolsPage.oauth.connectFailed'));
      setOauthBusy(false);
    }
  };

  const handleDisconnect = async () => {
    setOauthBusy(true);
    try {
      const response = await toolsApi.disconnectOAuth(server.id);
      if (!response.success) throw new Error(response.error);
      setOauthStatus({ connected: false, configured: true });
      toast.success(t('toolsPage.oauth.disconnected'));
      onChanged();
    } catch (error) {
      logger.error('Failed to disconnect the tool server:', error);
      toast.error(
        apiErrorMessage(error) || t('toolsPage.oauth.disconnectFailed')
      );
    } finally {
      setOauthBusy(false);
    }
  };

  const loadTools = async () => {
    setToolsLoading(true);
    try {
      const response = await toolsApi.getServer(server.id);
      if (response.success && response.data) {
        setTools(response.data.tools);
      } else {
        toast.error(response.error || t('toolsPage.toolsLoadFailed'));
      }
    } catch (error) {
      logger.error('Failed to load pinned tools:', error);
      toast.error(t('toolsPage.toolsLoadFailed'));
    } finally {
      setToolsLoading(false);
    }
  };

  const toggleExpanded = () => {
    const next = !expanded;
    setExpanded(next);
    if (next && tools.length === 0) void loadTools();
  };

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      const response = await toolsApi.refreshServer(server.id);
      if (!response.success) throw new Error(response.error);
      toast.success(t('toolsPage.refreshed'));
      await loadTools();
      onChanged();
    } catch (error) {
      logger.error('Failed to refresh the tool server:', error);
      toast.error(apiErrorMessage(error) || t('toolsPage.refreshFailed'));
    } finally {
      setRefreshing(false);
    }
  };

  const overrideTool = async (
    tool: ToolServerToolView,
    overrides: { enabled?: boolean; sideEffect?: boolean }
  ) => {
    // Optimistic: these are switches, so a round trip of dead time reads as
    // a broken control. Reverted below on failure.
    setTools(current =>
      current.map(item =>
        item.name === tool.name ? { ...item, ...overrides } : item
      )
    );
    try {
      const response = await toolsApi.overrideServerTool(
        server.id,
        tool.name,
        overrides
      );
      if (!response.success) throw new Error(response.error);
    } catch (error) {
      logger.error('Failed to override the tool:', error);
      toast.error(t('toolsPage.overrideFailed'));
      setTools(current =>
        current.map(item => (item.name === tool.name ? tool : item))
      );
    }
  };

  const handleSaveCredential = async () => {
    if (!secret.trim()) return;
    setSavingSecret(true);
    try {
      const response = await toolsApi.setCredential(server.id, secret);
      if (!response.success) throw new Error(response.error);
      setSecret('');
      setCredentialOpen(false);
      toast.success(t('toolsPage.credentialSaved'));
      onChanged();
    } catch (error) {
      logger.error('Failed to save the credential:', error);
      toast.error(t('toolsPage.credentialSaveFailed'));
    } finally {
      setSavingSecret(false);
    }
  };

  const handleDeleteCredential = async () => {
    setSavingSecret(true);
    try {
      const response = await toolsApi.deleteCredential(server.id);
      if (!response.success) throw new Error(response.error);
      toast.success(t('toolsPage.credentialRemoved'));
      onChanged();
    } catch (error) {
      logger.error('Failed to remove the credential:', error);
      toast.error(t('toolsPage.credentialRemoveFailed'));
    } finally {
      setSavingSecret(false);
    }
  };

  return (
    <div
      data-testid='tool-server-row'
      className='rounded-2xl border border-black/6 bg-white/60 px-4 py-3 dark:border-white/[0.07] dark:bg-dark-100/60'
    >
      <div className='flex flex-wrap items-start justify-between gap-3'>
        <div className='min-w-0 flex-[1_1_16rem]'>
          <div className='flex flex-wrap items-center gap-2'>
            <p className='min-w-0 max-w-full wrap-break-word text-[14px] font-medium text-gray-900 wrap-anywhere dark:text-dark-900'>
              {server.name}
            </p>
            <span className='rounded-full bg-black/4 px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide text-gray-500 dark:bg-white/6 dark:text-dark-500'>
              {t(`toolsPage.kinds.${server.kind}`)}
            </span>
            <span
              className={cn(
                'rounded-full px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide',
                server.enabled
                  ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                  : 'bg-gray-500/10 text-gray-500 dark:text-dark-500'
              )}
            >
              {server.enabled ? t('common.enabled') : t('common.disabled')}
            </span>
            {server.authMode !== 'none' && (
              <span
                className={cn(
                  'rounded-full px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide',
                  (isOAuth ? oauthConnected : server.hasCredential)
                    ? 'bg-primary-500/10 text-primary-600 dark:text-primary-400'
                    : 'bg-amber-500/10 text-amber-600 dark:text-amber-400'
                )}
              >
                {isOAuth
                  ? oauthConnected
                    ? t('toolsPage.oauth.connected')
                    : t('toolsPage.oauth.notConnected')
                  : server.hasCredential
                    ? t('toolsPage.credentialSet')
                    : t('toolsPage.credentialMissing')}
              </span>
            )}
          </div>
          {server.description && (
            <p className='mt-1 wrap-break-word text-[12px] text-gray-500 wrap-anywhere dark:text-dark-500'>
              {server.description}
            </p>
          )}
          {isAdmin && server.baseUrl && (
            <p className='mt-1 truncate text-[11px] text-gray-400 dark:text-dark-500'>
              {server.baseUrl}
              {' · '}
              {t('toolsPage.specRevision', { revision: server.specRevision })}
              {server.specDigest && ` · ${server.specDigest.slice(0, 12)}`}
            </p>
          )}
        </div>
        <div className='flex min-w-0 max-w-full shrink-0 flex-wrap items-center gap-1 [&>button]:inline-flex [&>button]:min-h-11 [&>button]:min-w-11 [&>button]:items-center [&>button]:justify-center'>
          {server.authMode !== 'none' && !isOAuth && (
            <IconAction
              icon={KeyRound}
              label={t('toolsPage.credential')}
              testId='tool-credential-toggle'
              onClick={() => setCredentialOpen(current => !current)}
            />
          )}
          <IconAction
            icon={Activity}
            label='Check Health'
            testId='tool-server-health-button'
            disabled={healthLoading}
            onClick={() => void handleCheckHealth()}
          />
          {server.kind === 'mcp' && (
            <IconAction
              icon={Database}
              label='Resources'
              testId='tool-server-resources-button'
              onClick={() => void handleToggleResources()}
            />
          )}
          {isOAuth && (
            <IconAction
              icon={Link2}
              label={t('toolsPage.oauth.title')}
              testId='tool-oauth-toggle'
              onClick={() => setCredentialOpen(current => !current)}
            />
          )}
          {isAdmin && (
            <>
              <IconAction
                icon={RefreshCw}
                label={t('toolsPage.refresh')}
                testId='tool-server-refresh'
                disabled={refreshing}
                onClick={() => void handleRefresh()}
              />
              <IconAction
                icon={Pencil}
                label={t('common.edit')}
                testId='tool-server-edit'
                onClick={() => onEdit(server)}
              />
              <IconAction
                icon={Trash2}
                label={t('common.delete')}
                testId='tool-server-delete'
                destructive
                onClick={() => onDelete(server)}
              />
              <IconAction
                icon={expanded ? ChevronDown : ChevronRight}
                label={t('toolsPage.pinnedTools')}
                testId='tool-server-expand'
                onClick={toggleExpanded}
              />
            </>
          )}
        </div>
      </div>

      {(healthResult || healthError) && (
        <div
          data-testid='tool-server-health-status'
          className={cn(
            'mt-3 rounded-xl border p-2.5 text-xs',
            healthResult?.healthy
              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200'
              : 'border-red-500/30 bg-red-500/10 text-red-700 dark:text-red-300'
          )}
        >
          {healthError ? (
            <span>Health check error: {healthError}</span>
          ) : healthResult ? (
            <div className='flex flex-wrap items-center gap-x-3 gap-y-1'>
              <span className='font-medium'>
                {healthResult.healthy ? 'Healthy' : 'Unhealthy'}
              </span>
              <span>{healthResult.latencyMs} ms</span>
              {healthResult.serverName && (
                <span>
                  {healthResult.serverName}
                  {healthResult.serverVersion
                    ? ` v${healthResult.serverVersion}`
                    : ''}
                </span>
              )}
              {healthResult.capabilities && (
                <span className='text-[11px] opacity-80'>
                  tools: {healthResult.capabilities.tools ? 'yes' : 'no'} ·
                  resources:{' '}
                  {healthResult.capabilities.resources ? 'yes' : 'no'}
                </span>
              )}
              {healthResult.error && (
                <span className='w-full'>{healthResult.error}</span>
              )}
            </div>
          ) : null}
        </div>
      )}

      {resourcesOpen && server.kind === 'mcp' && (
        <div
          data-testid='tool-server-resources-panel'
          className='mt-3 space-y-2.5 rounded-xl border border-black/6 bg-black/2 p-3 dark:border-white/[0.07] dark:bg-white/3'
        >
          <div className='flex items-center justify-between gap-2'>
            <p className='text-[11px] font-medium uppercase tracking-wide text-gray-500 dark:text-dark-500'>
              MCP Resources (Untrusted Preview)
            </p>
            <Button
              type='button'
              variant='ghost'
              size='sm'
              onClick={() => setResourcesOpen(false)}
            >
              Close
            </Button>
          </div>

          {resourcesError && (
            <p role='alert' className='text-xs text-red-700 dark:text-red-300'>
              {resourcesError}
            </p>
          )}

          {resourcesLoading ? (
            <div className='flex justify-center py-4'>
              <Loader2 className='h-4 w-4 animate-spin text-gray-400' />
            </div>
          ) : resources.length === 0 ? (
            <p className='text-xs text-ink-muted'>
              No resources exposed by this MCP server.
            </p>
          ) : (
            <div className='space-y-1.5'>
              {resources.map(resource => (
                <div
                  key={resource.uri}
                  data-testid='mcp-resource-row'
                  className='flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line bg-canvas px-2.5 py-2 text-xs'
                >
                  <div className='min-w-0'>
                    <p className='font-medium text-ink'>
                      {resource.name || resource.uri}
                    </p>
                    <code className='block truncate font-mono text-[11px] text-ink-muted'>
                      {resource.uri}
                    </code>
                    {resource.description && (
                      <p className='text-[11px] text-ink-muted'>
                        {resource.description}
                      </p>
                    )}
                  </div>
                  <Button
                    type='button'
                    size='sm'
                    variant='outline'
                    disabled={readingUri === resource.uri}
                    onClick={() => void handleReadResource(resource.uri)}
                    data-testid='mcp-resource-read-button'
                  >
                    {readingUri === resource.uri ? 'Reading...' : 'Preview'}
                  </Button>
                </div>
              ))}
            </div>
          )}

          {selectedResource && (
            <div
              data-testid='mcp-resource-preview'
              className='space-y-1.5 rounded-lg border border-amber-500/30 bg-amber-500/5 p-2.5 text-xs'
            >
              <div className='flex flex-wrap items-center justify-between gap-2'>
                <span className='font-mono text-[11px] font-medium text-ink'>
                  {selectedResource.uri}
                  {selectedResource.truncated ? ' (truncated)' : ''}
                </span>
                <Button
                  type='button'
                  variant='ghost'
                  size='sm'
                  onClick={() => setSelectedResource(null)}
                >
                  Hide
                </Button>
              </div>
              {selectedResource.suspiciousPatternsDetected.length > 0 && (
                <p className='text-amber-800 dark:text-amber-300'>
                  Neutralized patterns:{' '}
                  {selectedResource.suspiciousPatternsDetected.join(', ')}
                </p>
              )}
              <pre className='max-h-52 overflow-auto rounded-lg border border-line bg-surface-raised p-2 font-mono text-[11px] whitespace-pre-wrap text-ink'>
                {selectedResource.framedText}
              </pre>
            </div>
          )}
        </div>
      )}

      {credentialOpen && isOAuth && (
        <div
          data-testid='tool-oauth-panel'
          className='mt-3 rounded-xl border border-black/6 bg-black/2 p-3 dark:border-white/[0.07] dark:bg-white/3'
        >
          <p className='mb-2 text-[11px] text-gray-500 dark:text-dark-500'>
            {t('toolsPage.oauth.hint')}
          </p>
          {oauthConnected && oauthStatus?.expiresAt && (
            <p className='mb-2 text-[11px] text-gray-400 dark:text-dark-500'>
              {t('toolsPage.oauth.expiresAt', {
                when: new Date(oauthStatus.expiresAt).toLocaleString(),
              })}
            </p>
          )}
          <div className='flex flex-wrap items-center gap-2'>
            <Button
              size='sm'
              disabled={oauthBusy}
              onClick={() => void handleConnect()}
              data-testid='tool-oauth-connect'
            >
              {oauthConnected
                ? t('toolsPage.oauth.reconnect')
                : t('toolsPage.oauth.connect')}
            </Button>
            {oauthConnected && (
              <Button
                size='sm'
                variant='outline'
                disabled={oauthBusy}
                onClick={() => void handleDisconnect()}
                data-testid='tool-oauth-disconnect'
              >
                {t('toolsPage.oauth.disconnect')}
              </Button>
            )}
          </div>
        </div>
      )}

      {credentialOpen && server.authMode !== 'none' && !isOAuth && (
        <div
          data-testid='tool-credential-panel'
          className='mt-3 rounded-xl border border-black/6 bg-black/2 p-3 dark:border-white/[0.07] dark:bg-white/3'
        >
          <p className='mb-2 text-[11px] text-gray-500 dark:text-dark-500'>
            {t('toolsPage.credentialHint')}
          </p>
          <div className='flex flex-wrap items-center gap-2'>
            <input
              type='password'
              value={secret}
              onChange={event => setSecret(event.target.value)}
              placeholder={t('toolsPage.credentialPlaceholder')}
              aria-label={t('toolsPage.credential')}
              autoComplete='off'
              data-testid='tool-credential-secret'
              className={`${modalFieldClass} min-w-0 max-w-full sm:w-72`}
            />
            <Button
              size='sm'
              disabled={savingSecret || !secret.trim()}
              onClick={() => void handleSaveCredential()}
              data-testid='tool-credential-save'
            >
              {t('common.save')}
            </Button>
            {server.hasCredential && (
              <Button
                size='sm'
                variant='outline'
                disabled={savingSecret}
                onClick={() => void handleDeleteCredential()}
                data-testid='tool-credential-remove'
              >
                {t('toolsPage.credentialRemove')}
              </Button>
            )}
          </div>
        </div>
      )}

      {isAdmin && expanded && (
        <div className='mt-3 rounded-xl border border-black/6 p-3 dark:border-white/[0.07]'>
          <p className='mb-2 text-[11px] font-medium uppercase tracking-wide text-gray-400 dark:text-dark-500'>
            {t('toolsPage.pinnedTools')}
          </p>
          {toolsLoading ? (
            <div className='flex justify-center py-6'>
              <Loader2 className='h-4 w-4 animate-spin text-gray-400' />
            </div>
          ) : tools.length === 0 ? (
            <p className='py-4 text-center text-[12px] text-gray-400 dark:text-dark-500'>
              {t('toolsPage.noPinnedTools')}
            </p>
          ) : (
            <div className='space-y-1.5'>
              {tools.map(tool => (
                <div
                  key={tool.name}
                  data-testid='tool-server-tool'
                  className='flex flex-wrap items-center justify-between gap-3 rounded-lg bg-black/2 px-2.5 py-2 dark:bg-white/3'
                >
                  <div className='min-w-0 flex-[1_1_16rem]'>
                    <div className='flex flex-wrap items-center gap-2'>
                      <code className='min-w-0 max-w-full wrap-break-word text-[12px] text-gray-900 wrap-anywhere dark:text-dark-900'>
                        {tool.name}
                      </code>
                      {tool.sideEffect && (
                        <span className='rounded-full bg-amber-500/10 px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide text-amber-600 dark:text-amber-400'>
                          {t('toolsPage.sideEffect')}
                        </span>
                      )}
                    </div>
                    {tool.description && (
                      <p className='mt-0.5 wrap-break-word text-[11px] text-gray-500 wrap-anywhere dark:text-dark-500'>
                        {tool.description}
                      </p>
                    )}
                  </div>
                  <div className='flex max-w-full flex-wrap items-center gap-x-4 gap-y-2'>
                    <label className='flex min-w-0 items-center gap-1.5 text-[11px] text-gray-500 dark:text-dark-500'>
                      {t('toolsPage.sideEffectOverride')}
                      <Switch
                        checked={tool.sideEffect}
                        onChange={checked =>
                          void overrideTool(tool, { sideEffect: checked })
                        }
                      />
                    </label>
                    <label className='flex min-w-0 items-center gap-1.5 text-[11px] text-gray-500 dark:text-dark-500'>
                      {t('common.enabled')}
                      <Switch
                        checked={tool.enabled}
                        onChange={checked =>
                          void overrideTool(tool, { enabled: checked })
                        }
                      />
                    </label>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
