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
import {
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Loader2,
  Plus,
  RotateCcw,
  ShieldAlert,
  X,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { Button } from '@/components/ui';
import {
  fusionApi,
  type ModelDeploymentView,
  type ModelRoleView,
  type RoleFallbackEventView,
} from '@/utils/api/fusionApi';
import { cn } from '@/utils';

const WORKER_SLOTS = [
  'worker-1',
  'worker-2',
  'worker-3',
  'worker-4',
  'worker-5',
] as const;

function deploymentMeetsRole(
  role: ModelRoleView,
  d: ModelDeploymentView
): boolean {
  if (d.availability !== 'available') return false;
  for (const cap of role.requiredCapabilities) {
    if (cap === 'vision') {
      if (d.capabilities.vision?.supported === false) return false;
      if (
        d.capabilities.vision?.supported !== true &&
        !d.capabilities.inputModalities.includes('image')
      ) {
        return false;
      }
    }
    if (
      cap === 'audio_in' &&
      !d.capabilities.inputModalities.includes('audio')
    ) {
      return false;
    }
  }
  if (
    role.minContextWindow &&
    d.capabilities.contextWindow !== null &&
    d.capabilities.contextWindow < role.minContextWindow
  ) {
    return false;
  }
  return true;
}

function formatContextTag(d: ModelDeploymentView): string {
  return d.capabilities.contextWindow !== null
    ? `${Math.round(d.capabilities.contextWindow / 1000)}k ctx`
    : 'ctx unknown';
}

export const ModelRolesPanel: React.FC = () => {
  const [roles, setRoles] = useState<ModelRoleView[]>([]);
  const [deployments, setDeployments] = useState<ModelDeploymentView[]>([]);
  const [fallbacks, setFallbacks] = useState<RoleFallbackEventView[]>([]);
  const [loading, setLoading] = useState(true);
  const [savingRole, setSavingRole] = useState<string | null>(null);
  const [addBackupSelection, setAddBackupSelection] = useState<
    Record<string, string>
  >({});
  const [addWorkerBackupSelection, setAddWorkerBackupSelection] = useState<
    Record<string, string>
  >({});

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [rolesRes, catalogRes, fbRes] = await Promise.all([
        fusionApi.getRoles(),
        fusionApi.getCatalog({ includeUnavailable: true }),
        fusionApi.getRoleFallbacks(),
      ]);
      if (rolesRes.success && rolesRes.data) setRoles(rolesRes.data);
      if (catalogRes.success && catalogRes.data) {
        setDeployments(catalogRes.data.deployments);
      }
      if (fbRes.success && fbRes.data) setFallbacks(fbRes.data);
    } catch {
      toast.error('Failed to load model role assignments');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    void Promise.all([
      fusionApi.getRoles(),
      fusionApi.getCatalog({ includeUnavailable: true }),
      fusionApi.getRoleFallbacks(),
    ])
      .then(([rolesRes, catalogRes, fbRes]) => {
        if (cancelled) return;
        if (rolesRes.success && rolesRes.data) setRoles(rolesRes.data);
        if (catalogRes.success && catalogRes.data) {
          setDeployments(catalogRes.data.deployments);
        }
        if (fbRes.success && fbRes.data) setFallbacks(fbRes.data);
      })
      .catch(() => {
        if (!cancelled) toast.error('Failed to load model role assignments');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const unavailableCount = useMemo(
    () => deployments.filter(d => d.availability !== 'available').length,
    [deployments]
  );

  const byKey = useMemo(
    () => new Map(deployments.map(d => [d.deploymentKey, d])),
    [deployments]
  );

  const persistRole = async (
    role: ModelRoleView,
    patch: {
      mode?: 'automatic' | 'pinned';
      primaryDeploymentKey?: string | null;
      backupDeploymentKeys?: string[];
      workerBackupPools?: Record<string, string[]>;
    }
  ) => {
    setSavingRole(role.role);
    try {
      await fusionApi.updateRole(role.role, {
        mode: patch.mode ?? role.assignment.mode,
        primaryDeploymentKey:
          patch.primaryDeploymentKey !== undefined
            ? patch.primaryDeploymentKey
            : (role.assignment.primaryDeploymentKey ?? role.resolvedPrimary),
        backupDeploymentKeys:
          patch.backupDeploymentKeys ?? role.assignment.backupDeploymentKeys,
        workerBackupPools:
          patch.workerBackupPools ?? role.assignment.workerBackupPools,
      });
      await load();
      toast.success(`Saved ${role.label}`);
    } catch {
      toast.error(`Failed to update ${role.label}`);
    } finally {
      setSavingRole(null);
    }
  };

  const handleReorderBackup = (
    role: ModelRoleView,
    index: number,
    direction: -1 | 1
  ) => {
    const current = [...role.assignment.backupDeploymentKeys];
    const target = index + direction;
    if (target < 0 || target >= current.length) return;
    [current[index], current[target]] = [current[target], current[index]];
    void persistRole(role, { mode: 'pinned', backupDeploymentKeys: current });
  };

  const handleRemoveBackup = (role: ModelRoleView, key: string) => {
    const next = role.assignment.backupDeploymentKeys.filter(k => k !== key);
    void persistRole(role, { mode: 'pinned', backupDeploymentKeys: next });
  };

  const handleAddBackup = (role: ModelRoleView) => {
    const selected = addBackupSelection[role.role];
    if (!selected) return;
    const next = Array.from(
      new Set([...role.assignment.backupDeploymentKeys, selected])
    );
    setAddBackupSelection(prev => ({ ...prev, [role.role]: '' }));
    void persistRole(role, { mode: 'pinned', backupDeploymentKeys: next });
  };

  const handleUpdateWorkerBackup = (
    role: ModelRoleView,
    slotId: string,
    nextList: string[]
  ) => {
    const existingPools = { ...(role.assignment.workerBackupPools ?? {}) };
    existingPools[slotId] = Array.from(new Set(nextList));
    void persistRole(role, {
      mode: 'pinned',
      workerBackupPools: existingPools,
    });
  };

  const handleReset = async (role: ModelRoleView) => {
    setSavingRole(role.role);
    try {
      await fusionApi.resetRole(role.role);
      await load();
      toast.success(`Reset ${role.label} to recommended`);
    } catch {
      toast.error(`Failed to reset ${role.label}`);
    } finally {
      setSavingRole(null);
    }
  };

  const handleResetAll = async () => {
    setLoading(true);
    try {
      await fusionApi.resetAllRoles();
      await load();
      toast.success('Reset all roles to recommended defaults');
    } catch {
      toast.error('Failed to reset roles');
      setLoading(false);
    }
  };

  if (loading && roles.length === 0) {
    return (
      <div className='flex items-center justify-center gap-2 py-8 text-xs text-ink-muted'>
        <Loader2 className='h-4 w-4 animate-spin' />
        Loading model roles...
      </div>
    );
  }

  return (
    <div className='space-y-4'>
      <div className='flex flex-wrap items-center justify-between gap-2'>
        <div>
          <h3 className='text-sm font-semibold text-ink'>
            Model Role Assignments
          </h3>
          <p className='text-xs text-ink-muted'>
            Configure primary, ordered backup, and independent per-worker pools.
            Unavailable deployments are excluded from selectable candidates (
            {unavailableCount} excluded).
          </p>
        </div>
        <Button
          variant='outline'
          size='sm'
          onClick={() => void handleResetAll()}
          disabled={loading}
        >
          <RotateCcw className='mr-1.5 h-3.5 w-3.5' />
          Reset all
        </Button>
      </div>

      <div className='grid gap-3'>
        {roles.map(role => {
          const isPinned = role.assignment.mode === 'pinned';
          const busy = savingRole === role.role;
          const eligibleDeployments = deployments.filter(d =>
            deploymentMeetsRole(role, d)
          );
          const primaryKey = role.resolvedPrimary ?? '';
          const primaryDep = primaryKey ? byKey.get(primaryKey) : undefined;
          const backupKeys = role.assignment.backupDeploymentKeys;
          const addableBackups = eligibleDeployments.filter(
            d =>
              d.deploymentKey !== primaryKey &&
              !backupKeys.includes(d.deploymentKey)
          );
          const isWorkerRole =
            role.role === 'fusion_workers' || role.role === 'decision_workers';
          const isSupervisorRole =
            role.role === 'decision_supervisor' ||
            role.role === 'fusion_supervisor';

          return (
            <div
              key={role.role}
              data-testid={`role-card-${role.role}`}
              className='rounded-lg border border-line bg-surface p-3 text-xs'
            >
              <div className='flex flex-wrap items-start justify-between gap-2'>
                <div className='min-w-0 space-y-1'>
                  <div className='flex flex-wrap items-center gap-2'>
                    <span className='font-medium text-ink'>{role.label}</span>
                    <span
                      className={cn(
                        'rounded border px-1.5 py-0.5 text-[10px] font-medium',
                        isSupervisorRole
                          ? 'border-blue-500/30 bg-blue-50/70 text-blue-800 dark:bg-blue-950/30 dark:text-blue-200'
                          : isWorkerRole
                            ? 'border-purple-500/30 bg-purple-50/70 text-purple-800 dark:bg-purple-950/30 dark:text-purple-200'
                            : 'border-line bg-surface-subtle text-ink-muted'
                      )}
                    >
                      {isSupervisorRole
                        ? 'Primary Supervisor'
                        : isWorkerRole
                          ? 'Worker Pool'
                          : role.isPool
                            ? 'Backup Pool'
                            : 'Role'}
                    </span>
                    <span
                      className={cn(
                        'rounded border px-1.5 py-0.5 text-[10px] font-medium',
                        isPinned
                          ? 'border-primary-500/30 bg-primary-50/70 text-primary-800 dark:bg-primary-950/30 dark:text-primary-200'
                          : 'border-line bg-surface-subtle text-ink-muted'
                      )}
                    >
                      {isPinned ? 'Pinned' : 'Automatic'}
                    </span>
                    <span
                      className={cn(
                        'inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-medium',
                        primaryDep?.availability === 'available'
                          ? 'border-emerald-500/30 bg-emerald-50/70 text-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-200'
                          : 'border-amber-500/30 bg-amber-50/70 text-amber-800 dark:bg-amber-950/30 dark:text-amber-200'
                      )}
                    >
                      <CheckCircle2 className='h-2.5 w-2.5' />
                      {primaryDep?.availability === 'available'
                        ? 'Healthy'
                        : eligibleDeployments.length > 0
                          ? 'Needs selection'
                          : 'No eligible'}
                    </span>
                  </div>
                  <p className='text-[11px] text-ink-muted'>
                    {role.description}
                  </p>
                  <p className='text-[10px] text-ink-muted'>
                    Requires: {role.requiredCapabilities.join(', ')}
                    {role.minContextWindow
                      ? ` · min ${Math.round(role.minContextWindow / 1000)}k ctx`
                      : ''}
                    {' · '}
                    {eligibleDeployments.length} eligible deployment
                    {eligibleDeployments.length === 1 ? '' : 's'}
                  </p>
                  {role.backupStatus === 'single_model_no_backup' && (
                    <p className='text-[10px] text-amber-700 dark:text-amber-300'>
                      No backup available (single eligible model)
                    </p>
                  )}
                  {role.compatibilityWarnings &&
                    role.compatibilityWarnings.length > 0 && (
                      <ul className='space-y-0.5 text-[10px] text-amber-700 dark:text-amber-300'>
                        {role.compatibilityWarnings.map((warning, idx) => (
                          <li key={idx}>Warning: {warning}</li>
                        ))}
                      </ul>
                    )}
                  {role.recommendationReasons.length > 0 && (
                    <p className='text-[10px] text-ink-muted'>
                      Basis:{' '}
                      {role.recommendationReasons.slice(0, 4).join(' · ')}
                    </p>
                  )}
                </div>

                <div className='flex items-center gap-1.5'>
                  <select
                    aria-label={`${role.label} primary deployment`}
                    value={primaryKey}
                    disabled={busy}
                    onChange={e =>
                      void persistRole(role, {
                        mode: 'pinned',
                        primaryDeploymentKey: e.target.value || null,
                      })
                    }
                    className='max-w-[260px] rounded border border-line bg-surface px-2 py-1 text-[11px] text-ink focus-visible:outline-2 focus-visible:outline-primary-500'
                  >
                    <option value=''>No eligible deployment</option>
                    {eligibleDeployments.map(d => (
                      <option key={d.deploymentKey} value={d.deploymentKey}>
                        {d.deploymentKey} ({formatContextTag(d)})
                      </option>
                    ))}
                  </select>
                  {isPinned && (
                    <Button
                      variant='ghost'
                      size='sm'
                      disabled={busy}
                      onClick={() => void handleReset(role)}
                      title='Reset to automatic recommendation'
                    >
                      <RotateCcw className='h-3.5 w-3.5' />
                    </Button>
                  )}
                </div>
              </div>

              <div className='mt-2.5 space-y-2 border-t border-line/60 pt-2.5'>
                <div className='flex flex-wrap items-center justify-between gap-2'>
                  <span className='text-[11px] font-medium text-ink'>
                    Ordered backups ({backupKeys.length})
                  </span>
                  <div className='flex items-center gap-1.5'>
                    <select
                      aria-label={`Add backup for ${role.label}`}
                      value={addBackupSelection[role.role] ?? ''}
                      disabled={busy || addableBackups.length === 0}
                      onChange={e =>
                        setAddBackupSelection(prev => ({
                          ...prev,
                          [role.role]: e.target.value,
                        }))
                      }
                      className='max-w-[220px] rounded border border-line bg-surface px-2 py-0.5 text-[11px] text-ink'
                    >
                      <option value=''>Add eligible backup...</option>
                      {addableBackups.map(d => (
                        <option key={d.deploymentKey} value={d.deploymentKey}>
                          {d.deploymentKey} ({formatContextTag(d)})
                        </option>
                      ))}
                    </select>
                    <Button
                      variant='outline'
                      size='sm'
                      disabled={busy || !addBackupSelection[role.role]}
                      onClick={() => handleAddBackup(role)}
                    >
                      <Plus className='h-3 w-3' />
                    </Button>
                  </div>
                </div>

                {backupKeys.length === 0 ? (
                  <p className='text-[11px] text-ink-muted'>
                    No pinned backups configured. Automatic pool:{' '}
                    {role.resolvedBackups.length > 0
                      ? role.resolvedBackups.join(', ')
                      : 'none'}
                  </p>
                ) : (
                  <ol className='space-y-1'>
                    {backupKeys.map((key, idx) => {
                      const dep = byKey.get(key);
                      const isUnavailable =
                        dep && dep.availability !== 'available';
                      return (
                        <li
                          key={key}
                          className='flex items-center justify-between gap-2 rounded border border-line bg-surface-subtle/50 px-2 py-1 text-[11px]'
                        >
                          <div className='flex min-w-0 items-center gap-2'>
                            <span className='font-mono text-[10px] text-ink-muted'>
                              #{idx + 1}
                            </span>
                            <span className='truncate text-ink'>{key}</span>
                            {isUnavailable && (
                              <span className='rounded border border-amber-500/30 bg-amber-50/70 px-1 py-0.5 text-[9px] text-amber-800 dark:bg-amber-950/30 dark:text-amber-200'>
                                {dep.availability}
                              </span>
                            )}
                          </div>
                          <div className='flex shrink-0 items-center gap-0.5'>
                            <button
                              type='button'
                              disabled={busy || idx === 0}
                              aria-label={`Move ${key} up`}
                              onClick={() => handleReorderBackup(role, idx, -1)}
                              className='rounded p-0.5 text-ink-muted hover:bg-surface hover:text-ink disabled:opacity-30'
                            >
                              <ArrowUp className='h-3 w-3' />
                            </button>
                            <button
                              type='button'
                              disabled={busy || idx === backupKeys.length - 1}
                              aria-label={`Move ${key} down`}
                              onClick={() => handleReorderBackup(role, idx, 1)}
                              className='rounded p-0.5 text-ink-muted hover:bg-surface hover:text-ink disabled:opacity-30'
                            >
                              <ArrowDown className='h-3 w-3' />
                            </button>
                            <button
                              type='button'
                              disabled={busy}
                              aria-label={`Remove ${key}`}
                              onClick={() => handleRemoveBackup(role, key)}
                              className='rounded p-0.5 text-ink-muted hover:bg-surface hover:text-red-600 disabled:opacity-30'
                            >
                              <X className='h-3 w-3' />
                            </button>
                          </div>
                        </li>
                      );
                    })}
                  </ol>
                )}
              </div>

              {isWorkerRole && (
                <div className='mt-2.5 space-y-1.5 border-t border-line/60 pt-2.5'>
                  <p className='text-[11px] font-medium text-ink'>
                    Independent per-worker backup pools
                  </p>
                  <div className='grid gap-1.5 sm:grid-cols-2'>
                    {WORKER_SLOTS.map(slotId => {
                      const slotList =
                        role.assignment.workerBackupPools?.[slotId] ?? [];
                      const selectKey = `${role.role}:${slotId}`;
                      const slotOptions = eligibleDeployments.filter(
                        d => !slotList.includes(d.deploymentKey)
                      );
                      return (
                        <div
                          key={slotId}
                          className='rounded border border-line bg-surface-subtle/30 p-2 text-[11px]'
                        >
                          <div className='mb-1 flex items-center justify-between gap-1'>
                            <span className='font-medium text-ink'>
                              {slotId}
                            </span>
                            <div className='flex items-center gap-1'>
                              <select
                                aria-label={`Add backup for ${role.label} ${slotId}`}
                                value={
                                  addWorkerBackupSelection[selectKey] ?? ''
                                }
                                disabled={busy || slotOptions.length === 0}
                                onChange={e =>
                                  setAddWorkerBackupSelection(prev => ({
                                    ...prev,
                                    [selectKey]: e.target.value,
                                  }))
                                }
                                className='max-w-[140px] rounded border border-line bg-surface px-1 py-0.5 text-[10px] text-ink'
                              >
                                <option value=''>Add backup...</option>
                                {slotOptions.map(d => (
                                  <option
                                    key={d.deploymentKey}
                                    value={d.deploymentKey}
                                  >
                                    {d.deploymentKey}
                                  </option>
                                ))}
                              </select>
                              <button
                                type='button'
                                disabled={
                                  busy || !addWorkerBackupSelection[selectKey]
                                }
                                aria-label={`Confirm backup for ${slotId}`}
                                onClick={() => {
                                  const picked =
                                    addWorkerBackupSelection[selectKey];
                                  if (!picked) return;
                                  setAddWorkerBackupSelection(prev => ({
                                    ...prev,
                                    [selectKey]: '',
                                  }));
                                  handleUpdateWorkerBackup(role, slotId, [
                                    ...slotList,
                                    picked,
                                  ]);
                                }}
                                className='rounded border border-line bg-surface p-0.5 text-ink hover:bg-surface-subtle disabled:opacity-30'
                              >
                                <Plus className='h-3 w-3' />
                              </button>
                            </div>
                          </div>
                          {slotList.length === 0 ? (
                            <span className='text-[10px] text-ink-muted'>
                              Uses role default backup pool.
                            </span>
                          ) : (
                            <div className='flex flex-wrap gap-1'>
                              {slotList.map((key, idx) => (
                                <span
                                  key={key}
                                  className='inline-flex items-center gap-1 rounded border border-line bg-surface px-1.5 py-0.5 text-[10px] text-ink'
                                >
                                  <span>
                                    {idx + 1}. {key}
                                  </span>
                                  <button
                                    type='button'
                                    disabled={busy}
                                    aria-label={`Remove ${key} from ${slotId}`}
                                    onClick={() =>
                                      handleUpdateWorkerBackup(
                                        role,
                                        slotId,
                                        slotList.filter(k => k !== key)
                                      )
                                    }
                                    className='text-ink-muted hover:text-red-600'
                                  >
                                    <X className='h-2.5 w-2.5' />
                                  </button>
                                </span>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {fallbacks.length > 0 && (
        <div className='rounded-lg border border-amber-500/30 bg-amber-50/40 p-3 text-xs dark:bg-amber-950/20'>
          <div className='mb-1.5 flex items-center gap-1.5 font-medium text-amber-800 dark:text-amber-200'>
            <ShieldAlert className='h-3.5 w-3.5' />
            Recent Failover Switches
          </div>
          <ul className='space-y-1 text-[11px] text-ink-muted'>
            {fallbacks.slice(0, 8).map((ev, idx) => (
              <li key={idx}>
                <strong className='text-ink'>{ev.role}</strong>:{' '}
                {ev.fromDeploymentKey} → {ev.toDeploymentKey} ({ev.reason})
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
};
