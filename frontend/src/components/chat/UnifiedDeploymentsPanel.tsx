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

import React, { useCallback, useEffect, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Loader2,
  RefreshCw,
  Search,
} from 'lucide-react';
import { Button } from '@/components/ui';
import { fusionApi, type UnifiedCatalogSnapshot } from '@/utils/api/fusionApi';
import { cn } from '@/utils';

export const UnifiedDeploymentsPanel: React.FC = () => {
  const [snapshot, setSnapshot] = useState<UnifiedCatalogSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [availability, setAvailability] = useState('');
  const [expanded, setExpanded] = useState<Set<string>>(new Set());

  const handleRefresh = useCallback(async () => {
    setLoading(true);
    try {
      await fusionApi.refreshCatalog({ forceRefresh: true }).catch(() => null);
      const res = await fusionApi.getCatalog({
        search: search.trim() || undefined,
        availability: availability || undefined,
        includeUnavailable: true,
      });
      if (res.success && res.data) {
        setSnapshot(res.data);
      }
    } finally {
      setLoading(false);
    }
  }, [search, availability]);

  useEffect(() => {
    let cancelled = false;
    void fusionApi
      .getCatalog({
        search: search.trim() || undefined,
        availability: availability || undefined,
        includeUnavailable: true,
      })
      .then(res => {
        if (!cancelled && res.success && res.data) {
          setSnapshot(res.data);
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [search, availability]);

  const toggle = (familyId: string) => {
    setExpanded(prev => {
      const next = new Set(prev);
      if (next.has(familyId)) next.delete(familyId);
      else next.add(familyId);
      return next;
    });
  };

  return (
    <div className='space-y-4'>
      <div className='flex flex-wrap items-center justify-between gap-2'>
        <div className='flex flex-1 flex-wrap items-center gap-2'>
          <div className='relative min-w-[200px] flex-1 max-w-sm'>
            <Search className='pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-ink-muted' />
            <input
              type='text'
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder='Search families, providers, keys...'
              className='w-full rounded-lg border border-line bg-surface py-1.5 pl-8 pr-3 text-xs text-ink focus-visible:outline-2 focus-visible:outline-primary-500'
            />
          </div>
          <select
            aria-label='Filter deployments by availability'
            value={availability}
            onChange={e => setAvailability(e.target.value)}
            className='rounded-lg border border-line bg-surface px-2.5 py-1.5 text-xs text-ink'
          >
            <option value=''>All statuses</option>
            <option value='available'>Available</option>
            <option value='unavailable'>Unavailable</option>
            <option value='quarantined'>Quarantined</option>
            <option value='unknown'>Unknown</option>
          </select>
        </div>
        <Button
          variant='outline'
          size='sm'
          onClick={() => void handleRefresh()}
          disabled={loading}
        >
          <RefreshCw
            className={cn('mr-1.5 h-3.5 w-3.5', loading && 'animate-spin')}
          />
          Refresh
        </Button>
      </div>

      {snapshot && (
        <p className='text-xs text-ink-muted tabular-nums'>
          {snapshot.familyCount} model families · {snapshot.totalDeployments}{' '}
          registered deployments ({snapshot.availableDeployments} available,{' '}
          {snapshot.unavailableDeployments} unavailable)
        </p>
      )}

      {loading && !snapshot ? (
        <div className='flex items-center justify-center gap-2 py-8 text-xs text-ink-muted'>
          <Loader2 className='h-4 w-4 animate-spin' />
          Loading unified deployment registry...
        </div>
      ) : !snapshot || snapshot.families.length === 0 ? (
        <div className='rounded-lg border border-line bg-surface-subtle/40 p-6 text-center text-xs text-ink-muted'>
          No model deployments matched the current filter.
        </div>
      ) : (
        <div className='space-y-2'>
          {snapshot.families.map(fam => {
            const isOpen = expanded.has(fam.familyId);
            return (
              <div
                key={fam.familyId}
                className='overflow-hidden rounded-lg border border-line bg-surface'
              >
                <button
                  type='button'
                  onClick={() => toggle(fam.familyId)}
                  aria-expanded={isOpen}
                  className='flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left text-xs hover:bg-surface-subtle/60'
                >
                  <div className='flex min-w-0 items-center gap-2'>
                    {isOpen ? (
                      <ChevronDown className='h-3.5 w-3.5 shrink-0 text-ink-muted' />
                    ) : (
                      <ChevronRight className='h-3.5 w-3.5 shrink-0 text-ink-muted' />
                    )}
                    <span className='truncate font-medium text-ink'>
                      {fam.displayName}
                    </span>
                    <span className='text-[11px] text-ink-muted'>
                      {fam.vendor}
                      {fam.version ? ` · v${fam.version}` : ''}
                    </span>
                    {fam.hasCapabilityVariance && (
                      <span className='rounded border border-amber-500/30 bg-amber-50/70 px-1.5 py-0.5 text-[10px] font-medium text-amber-800 dark:bg-amber-950/30 dark:text-amber-200'>
                        Deployment variance
                      </span>
                    )}
                  </div>
                  <span className='shrink-0 text-[11px] text-ink-muted tabular-nums'>
                    {fam.availableDeploymentCount}/{fam.deploymentCount} ready
                  </span>
                </button>
                {isOpen && (
                  <div className='divide-y divide-line border-t border-line bg-surface-subtle/30'>
                    {fam.deployments.map(d => (
                      <div
                        key={d.deploymentKey}
                        className='flex flex-col gap-1 px-4 py-2.5 text-[11px] sm:flex-row sm:items-center sm:justify-between'
                      >
                        <div className='min-w-0 space-y-0.5'>
                          <div className='flex flex-wrap items-center gap-2'>
                            <span className='font-medium text-ink'>
                              {d.providerName}
                            </span>
                            <code className='rounded bg-surface px-1 py-0.5 text-[10px] text-ink-muted'>
                              {d.providerModelId}
                            </code>
                            <span
                              className={cn(
                                'rounded border px-1.5 py-0.5 text-[10px] font-medium',
                                d.availability === 'available'
                                  ? 'border-emerald-500/30 bg-emerald-50/70 text-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-200'
                                  : 'border-amber-500/30 bg-amber-50/70 text-amber-800 dark:bg-amber-950/30 dark:text-amber-200'
                              )}
                            >
                              {d.availability}
                            </span>
                          </div>
                          <p className='text-ink-muted'>
                            Key: {d.credentialRefLabel} · Context:{' '}
                            {d.capabilities.contextWindow !== null
                              ? `${d.capabilities.contextWindow.toLocaleString()} tok`
                              : 'Unknown'}{' '}
                            · Pricing: {d.capabilities.pricing.tier} ·
                            Modalities:{' '}
                            {d.capabilities.inputModalities.join(', ')} ·
                            Status: {d.capabilities.verificationStatus}
                            {d.availabilityReason
                              ? ` · ${d.availabilityReason}`
                              : ''}
                          </p>
                          <div className='flex flex-wrap gap-1 pt-0.5'>
                            {d.capabilities.vision?.supported === true && (
                              <span className='rounded border border-line bg-surface px-1.5 py-0.5 text-[10px] text-ink-muted'>
                                vision
                              </span>
                            )}
                            {d.capabilities.coding?.supported === true && (
                              <span className='rounded border border-line bg-surface px-1.5 py-0.5 text-[10px] text-ink-muted'>
                                coding
                              </span>
                            )}
                            {d.capabilities.tools?.supported === true && (
                              <span className='rounded border border-line bg-surface px-1.5 py-0.5 text-[10px] text-ink-muted'>
                                tools
                              </span>
                            )}
                            {d.capabilities.reasoning?.supported === true && (
                              <span className='rounded border border-line bg-surface px-1.5 py-0.5 text-[10px] text-ink-muted'>
                                reasoning
                              </span>
                            )}
                            {d.capabilities.structuredOutput?.supported ===
                              true && (
                              <span className='rounded border border-line bg-surface px-1.5 py-0.5 text-[10px] text-ink-muted'>
                                structured
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
