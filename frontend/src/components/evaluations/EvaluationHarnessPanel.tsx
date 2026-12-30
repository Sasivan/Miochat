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

import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  BookmarkCheck,
  CheckCircle2,
  GitCompare,
  Loader2,
  Play,
  Terminal,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import { Button, EmptyState } from '@/components/ui';
import { evaluationsApi } from '@/utils/api';
import { extractApiError } from '@/utils/gatewayIntelligence';
import type {
  EvaluationBaselineRecord,
  EvaluationComparisonResult,
  EvaluationFixturesSummary,
  EvaluationRunRecord,
  PromptfooCliStatus,
} from '@/types';

const inputClass =
  'w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm focus:border-primary-500 focus:outline-hidden focus:ring-2 focus:ring-primary-500/30 dark:border-dark-300 dark:bg-dark-50';

function formatPercent(value: number | null | undefined): string {
  if (typeof value !== 'number' || Number.isNaN(value)) return '—';
  return `${Math.round(value * 100)}%`;
}

function formatDelta(value: number | null | undefined): string {
  if (typeof value !== 'number' || Number.isNaN(value)) return '—';
  const pct = Math.round(value * 100);
  if (pct > 0) return `+${pct}%`;
  return `${pct}%`;
}

interface EvaluationHarnessPanelProps {
  modelNames?: string[];
}

export function EvaluationHarnessPanel({
  modelNames = [],
}: EvaluationHarnessPanelProps) {
  const { t, i18n } = useTranslation();
  const [cliStatus, setCliStatus] = useState<PromptfooCliStatus | null>(null);
  const [fixtures, setFixtures] = useState<EvaluationFixturesSummary | null>(
    null
  );
  const [runs, setRuns] = useState<EvaluationRunRecord[]>([]);
  const [baselines, setBaselines] = useState<EvaluationBaselineRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState(false);

  const [selectedModelId, setSelectedModelId] = useState('');
  const [providerId, setProviderId] = useState('');
  const [includeQuality, setIncludeQuality] = useState(true);
  const [includeRouting, setIncludeRouting] = useState(true);
  const [includeFallback, setIncludeFallback] = useState(true);

  const [baselineKey, setBaselineKey] = useState('default');
  const [baselineRunId, setBaselineRunId] = useState('');
  const [candidateRunId, setCandidateRunId] = useState('');
  const [comparing, setComparing] = useState(false);
  const [comparison, setComparison] =
    useState<EvaluationComparisonResult | null>(null);

  const loadHarnessData = async () => {
    setLoading(true);
    try {
      const [cliRes, fixturesRes, runsRes, baselinesRes] = await Promise.all([
        evaluationsApi.getHarnessCli(),
        evaluationsApi.getHarnessFixtures(),
        evaluationsApi.listHarnessRuns(),
        evaluationsApi.listHarnessBaselines(),
      ]);
      if (cliRes.success && cliRes.data) setCliStatus(cliRes.data);
      if (fixturesRes.success && fixturesRes.data) {
        setFixtures(fixturesRes.data);
      }
      if (runsRes.success && runsRes.data) {
        setRuns(runsRes.data);
        if (runsRes.data.length >= 2) {
          setCandidateRunId(current => current || runsRes.data![0].runId);
          setBaselineRunId(current => current || runsRes.data![1].runId);
        } else if (runsRes.data.length === 1) {
          setCandidateRunId(current => current || runsRes.data![0].runId);
          setBaselineRunId(current => current || runsRes.data![0].runId);
        }
      }
      if (baselinesRes.success && baselinesRes.data) {
        setBaselines(baselinesRes.data);
      }
    } catch (error) {
      toast.error(
        extractApiError(
          error,
          t(
            'evaluations.harness.loadFailed',
            'Failed to load evaluation harness state'
          )
        )
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    let cancelled = false;
    void Promise.resolve().then(() => {
      if (!cancelled) {
        void loadHarnessData();
      }
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleRunSimulated = async () => {
    if (running) return;
    setRunning(true);
    try {
      const res = await evaluationsApi.runHarness({
        providerId: providerId.trim() || undefined,
        modelId: selectedModelId || undefined,
        executionMode: 'simulated',
        config: {
          includeQuality,
          includeRouting,
          includeFallback,
        },
      });
      if (!res.success || !res.data) {
        throw new Error(res.message || res.error || 'Run failed');
      }
      const created = res.data;
      setRuns(prev => [
        created,
        ...prev.filter(r => r.runId !== created.runId),
      ]);
      setCandidateRunId(created.runId);
      setBaselineRunId(prev => prev || created.runId);
      toast.success(
        t(
          'evaluations.harness.runCompleted',
          'Simulated evaluation harness run completed'
        )
      );
    } catch (error) {
      toast.error(
        extractApiError(
          error,
          t('evaluations.harness.runFailed', 'Evaluation harness run failed')
        )
      );
    } finally {
      setRunning(false);
    }
  };

  const handlePinBaseline = async (runId: string) => {
    const key = baselineKey.trim() || 'default';
    try {
      const res = await evaluationsApi.pinHarnessBaseline({
        baselineKey: key,
        runId,
      });
      if (!res.success || !res.data) {
        throw new Error(res.message || res.error || 'Failed to pin baseline');
      }
      const saved = res.data;
      setBaselines(prev => [
        saved,
        ...prev.filter(b => b.baselineKey !== saved.baselineKey),
      ]);
      setBaselineRunId(saved.runId);
      toast.success(
        t('evaluations.harness.baselinePinned', {
          key: saved.baselineKey,
          defaultValue: `Pinned baseline "${saved.baselineKey}"`,
        })
      );
    } catch (error) {
      toast.error(
        extractApiError(
          error,
          t(
            'evaluations.harness.pinFailed',
            'Failed to pin evaluation baseline'
          )
        )
      );
    }
  };

  const handleCompare = async () => {
    if (!baselineRunId || !candidateRunId || comparing) return;
    setComparing(true);
    try {
      const res = await evaluationsApi.compareHarness({
        baselineRunId,
        candidateRunId,
      });
      if (!res.success || !res.data) {
        throw new Error(res.message || res.error || 'Compare failed');
      }
      setComparison(res.data);
    } catch (error) {
      toast.error(
        extractApiError(
          error,
          t(
            'evaluations.harness.compareFailed',
            'Failed to compare evaluation runs'
          )
        )
      );
    } finally {
      setComparing(false);
    }
  };

  return (
    <div
      id='evaluations-tabpanel'
      role='tabpanel'
      aria-labelledby='evaluations-tab-harness'
      data-testid='evaluation-harness-panel'
      className='space-y-4'
    >
      {/* Explicit offline simulated disclaimer */}
      <div
        data-testid='harness-simulated-disclaimer'
        className='flex items-start gap-2.5 rounded-xl border border-amber-500/30 bg-amber-50/70 px-4 py-3 text-xs text-amber-900 dark:border-amber-400/25 dark:bg-amber-950/30 dark:text-amber-200'
      >
        <AlertTriangle className='mt-0.5 h-4 w-4 shrink-0' />
        <div>
          <p className='font-semibold'>
            {t(
              'evaluations.harness.simulatedNoticeTitle',
              'Offline Simulated Evaluation Mode'
            )}
          </p>
          <p className='mt-0.5 opacity-90'>
            {t(
              'evaluations.harness.simulatedNoticeBody',
              'Harness runs execute deterministic offline fixture simulations (executionMode: simulated) and do not consume live provider quota or test real live endpoints.'
            )}
          </p>
        </div>
      </div>

      {/* CLI & Fixtures overview */}
      <div className='grid gap-4 md:grid-cols-2'>
        <div
          data-testid='harness-cli-card'
          className='rounded-xl border border-gray-200 bg-white p-4 dark:border-dark-300 dark:bg-dark-100'
        >
          <div className='mb-2 flex items-center gap-2'>
            <Terminal className='h-4 w-4 text-gray-500 dark:text-dark-500' />
            <h3 className='text-sm font-semibold text-gray-900 dark:text-gray-100'>
              {t('evaluations.harness.cliTitle', 'Promptfoo CLI Status')}
            </h3>
          </div>
          {cliStatus ? (
            <div className='space-y-1 text-xs text-gray-600 dark:text-dark-600 tabular-nums'>
              <p>
                {t('evaluations.harness.cliAvailability', 'Status')}:{' '}
                <span className='font-medium text-gray-900 dark:text-gray-100'>
                  {cliStatus.available
                    ? t('evaluations.harness.cliDetected', 'Detected')
                    : t(
                        'evaluations.harness.cliOptionalMissing',
                        'Not installed (optional for offline suite)'
                      )}
                </span>
              </p>
              <p>
                {t('evaluations.harness.cliVersion', 'Version')}:{' '}
                {cliStatus.detectedVersion ?? cliStatus.pinnedVersion} ·{' '}
                {t('evaluations.harness.cliLicense', 'License')}:{' '}
                {cliStatus.license}
              </p>
              {cliStatus.binaryPath && (
                <p className='truncate font-mono text-[11px]'>
                  {cliStatus.binaryPath}
                </p>
              )}
              {cliStatus.notes ? (
                <p className='text-gray-500 dark:text-dark-500'>
                  {cliStatus.notes}
                </p>
              ) : (
                <p className='text-gray-500 dark:text-dark-500'>
                  {t(
                    'evaluations.harness.cliOptionalNote',
                    'Optional external CLI; offline simulation suite runs without installing Promptfoo.'
                  )}
                </p>
              )}
            </div>
          ) : (
            <p className='text-xs text-gray-500'>
              {loading
                ? t('common.loading', 'Loading...')
                : t('evaluations.harness.unavailable', 'Unavailable')}
            </p>
          )}
        </div>

        <div
          data-testid='harness-fixtures-card'
          className='rounded-xl border border-gray-200 bg-white p-4 dark:border-dark-300 dark:bg-dark-100'
        >
          <h3 className='mb-2 text-sm font-semibold text-gray-900 dark:text-gray-100'>
            {t('evaluations.harness.fixturesTitle', 'Evaluation Fixtures')}
          </h3>
          {fixtures ? (
            <div className='space-y-1 text-xs text-gray-600 dark:text-dark-600 tabular-nums'>
              <p>
                {t('evaluations.harness.testSetVersion', 'Test set')}:{' '}
                <span className='font-mono font-medium text-gray-900 dark:text-gray-100'>
                  {fixtures.testSetVersion}
                </span>{' '}
                · {fixtures.totalCases}{' '}
                {t('evaluations.harness.totalCases', 'total cases')}
              </p>
              <p>
                {t('evaluations.harness.qualityCases', 'Quality')}:{' '}
                {fixtures.qualityCases} ·{' '}
                {t('evaluations.harness.routingCases', 'Routing')}:{' '}
                {fixtures.routingCases} ·{' '}
                {t('evaluations.harness.fallbackCases', 'Fallback')}:{' '}
                {fixtures.fallbackCases}
              </p>
            </div>
          ) : (
            <p className='text-xs text-gray-500'>
              {loading
                ? t('common.loading', 'Loading...')
                : t('evaluations.harness.unavailable', 'Unavailable')}
            </p>
          )}
        </div>
      </div>

      {/* Run launcher */}
      <div className='rounded-xl border border-gray-200 bg-white p-4 space-y-3 dark:border-dark-300 dark:bg-dark-100'>
        <h3 className='text-sm font-semibold text-gray-900 dark:text-gray-100'>
          {t('evaluations.harness.launchTitle', 'Launch Simulated Harness Run')}
        </h3>
        <div className='grid gap-3 sm:grid-cols-2'>
          <label className='text-xs text-gray-600 dark:text-dark-600'>
            {t('evaluations.harness.targetModel', 'Model (optional)')}
            <select
              data-testid='harness-model-select'
              className={`${inputClass} mt-1`}
              value={selectedModelId}
              onChange={event => setSelectedModelId(event.target.value)}
            >
              <option value=''>
                {t('evaluations.harness.allModels', 'Default fixture target')}
              </option>
              {modelNames.map(name => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <label className='text-xs text-gray-600 dark:text-dark-600'>
            {t('evaluations.harness.targetProvider', 'Provider ID (optional)')}
            <input
              data-testid='harness-provider-input'
              className={`${inputClass} mt-1`}
              value={providerId}
              onChange={event => setProviderId(event.target.value)}
              placeholder='ollama'
            />
          </label>
        </div>

        <div className='flex flex-wrap items-center gap-4 text-xs text-gray-700 dark:text-dark-700'>
          <label className='inline-flex items-center gap-1.5 cursor-pointer'>
            <input
              type='checkbox'
              checked={includeQuality}
              onChange={event => setIncludeQuality(event.target.checked)}
            />
            {t('evaluations.harness.includeQuality', 'Quality cases')}
          </label>
          <label className='inline-flex items-center gap-1.5 cursor-pointer'>
            <input
              type='checkbox'
              checked={includeRouting}
              onChange={event => setIncludeRouting(event.target.checked)}
            />
            {t('evaluations.harness.includeRouting', 'Routing cases')}
          </label>
          <label className='inline-flex items-center gap-1.5 cursor-pointer'>
            <input
              type='checkbox'
              checked={includeFallback}
              onChange={event => setIncludeFallback(event.target.checked)}
            />
            {t('evaluations.harness.includeFallback', 'Fallback safety cases')}
          </label>
        </div>

        <div>
          <Button
            type='button'
            data-testid='harness-run-btn'
            disabled={
              running ||
              (!includeQuality && !includeRouting && !includeFallback)
            }
            onClick={() => void handleRunSimulated()}
          >
            {running ? (
              <Loader2 className='me-1.5 h-4 w-4 animate-spin' />
            ) : (
              <Play className='me-1.5 h-4 w-4' />
            )}
            {t('evaluations.harness.runButton', 'Run Simulated Evaluation')}
          </Button>
        </div>
      </div>

      {/* Run History & Baseline Pinning */}
      <div className='rounded-xl border border-gray-200 bg-white p-4 space-y-3 dark:border-dark-300 dark:bg-dark-100'>
        <div className='flex flex-wrap items-center justify-between gap-2'>
          <h3 className='text-sm font-semibold text-gray-900 dark:text-gray-100'>
            {t('evaluations.harness.historyTitle', 'Harness Run History')}
          </h3>
          <div className='flex items-center gap-2 text-xs'>
            <label className='text-gray-600 dark:text-dark-600'>
              {t('evaluations.harness.baselineKeyLabel', 'Pin key')}:
            </label>
            <input
              value={baselineKey}
              onChange={event => setBaselineKey(event.target.value)}
              className='w-28 rounded-lg border border-gray-300 bg-white px-2 py-1 text-xs dark:border-dark-300 dark:bg-dark-50'
            />
          </div>
        </div>

        {runs.length === 0 ? (
          <EmptyState
            icon={CheckCircle2}
            size='sm'
            title={t(
              'evaluations.harness.noRuns',
              'No harness runs recorded yet'
            )}
          />
        ) : (
          <div className='overflow-x-auto'>
            <table
              data-testid='harness-runs-table'
              className='w-full text-start text-xs tabular-nums'
            >
              <thead className='text-gray-500 dark:text-dark-500'>
                <tr>
                  <th className='py-1.5 pe-3 text-start'>
                    {t('evaluations.harness.colRun', 'Run')}
                  </th>
                  <th className='py-1.5 pe-3 text-start'>
                    {t('evaluations.harness.colMode', 'Mode')}
                  </th>
                  <th className='py-1.5 pe-3 text-start'>
                    {t('evaluations.harness.colOverall', 'Overall')}
                  </th>
                  <th className='py-1.5 pe-3 text-start'>
                    {t('evaluations.harness.colQuality', 'Quality')}
                  </th>
                  <th className='py-1.5 pe-3 text-start'>
                    {t('evaluations.harness.colRouting', 'Routing')}
                  </th>
                  <th className='py-1.5 pe-3 text-start'>
                    {t('evaluations.harness.colFallback', 'Fallback')}
                  </th>
                  <th className='py-1.5 pe-3 text-start'>
                    {t('evaluations.harness.colCases', 'Pass / Fail')}
                  </th>
                  <th className='py-1.5 text-end'>
                    {t('evaluations.harness.colAction', 'Action')}
                  </th>
                </tr>
              </thead>
              <tbody className='divide-y divide-gray-100 dark:divide-dark-300'>
                {runs.map(run => (
                  <tr
                    key={run.runId}
                    data-testid={`harness-run-row-${run.runId}`}
                  >
                    <td className='py-2 pe-3'>
                      <div className='font-medium text-gray-900 dark:text-gray-100'>
                        {run.modelId || run.providerId || run.runId.slice(0, 8)}
                      </div>
                      <div className='text-[11px] text-gray-500 dark:text-dark-500'>
                        {new Intl.DateTimeFormat(i18n.language, {
                          dateStyle: 'short',
                          timeStyle: 'short',
                        }).format(new Date(run.timestamp))}
                      </div>
                    </td>
                    <td className='py-2 pe-3 text-amber-700 dark:text-amber-300'>
                      {run.provenance.simulated
                        ? t('evaluations.harness.modeSimulated', 'Simulated')
                        : run.executionMode}
                    </td>
                    <td className='py-2 pe-3 font-medium'>
                      {formatPercent(run.scores.overallScore)}
                    </td>
                    <td className='py-2 pe-3'>
                      {formatPercent(run.scores.qualityScore)}
                    </td>
                    <td className='py-2 pe-3'>
                      {formatPercent(run.scores.routingScore)}
                    </td>
                    <td className='py-2 pe-3'>
                      {formatPercent(run.scores.fallbackSafetyScore)}
                    </td>
                    <td className='py-2 pe-3'>
                      {run.scores.passedCount} / {run.scores.failedCount}
                    </td>
                    <td className='py-2 text-end'>
                      <Button
                        type='button'
                        size='sm'
                        variant='outline'
                        data-testid={`harness-pin-btn-${run.runId}`}
                        onClick={() => void handlePinBaseline(run.runId)}
                      >
                        <BookmarkCheck className='me-1 h-3 w-3' />
                        {t('evaluations.harness.pinBaseline', 'Pin Baseline')}
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {baselines.length > 0 && (
          <div
            data-testid='harness-baselines-list'
            className='border-t border-gray-100 pt-2.5 text-xs text-gray-600 dark:border-dark-300 dark:text-dark-600 tabular-nums'
          >
            {t('evaluations.harness.pinnedBaselinesLabel', 'Pinned baselines')}:{' '}
            {baselines
              .map(
                b =>
                  `${b.baselineKey} → ${b.runId.slice(0, 8)}${b.testSetVersion ? ` (${b.testSetVersion})` : ''}`
              )
              .join(' · ')}
          </div>
        )}
      </div>

      {/* Baseline Comparison */}
      {runs.length > 0 && (
        <div className='rounded-xl border border-gray-200 bg-white p-4 space-y-3 dark:border-dark-300 dark:bg-dark-100'>
          <h3 className='text-sm font-semibold text-gray-900 dark:text-gray-100'>
            {t('evaluations.harness.compareTitle', 'Compare Runs')}
          </h3>
          <div className='grid gap-3 sm:grid-cols-3 sm:items-end'>
            <label className='text-xs text-gray-600 dark:text-dark-600'>
              {t('evaluations.harness.baselineRun', 'Baseline run')}
              <select
                data-testid='harness-compare-baseline'
                className={`${inputClass} mt-1`}
                value={baselineRunId}
                onChange={event => setBaselineRunId(event.target.value)}
              >
                {runs.map(run => (
                  <option key={`base-${run.runId}`} value={run.runId}>
                    {run.modelId || run.runId.slice(0, 8)} (
                    {formatPercent(run.scores.overallScore)})
                  </option>
                ))}
              </select>
            </label>
            <label className='text-xs text-gray-600 dark:text-dark-600'>
              {t('evaluations.harness.candidateRun', 'Candidate run')}
              <select
                data-testid='harness-compare-candidate'
                className={`${inputClass} mt-1`}
                value={candidateRunId}
                onChange={event => setCandidateRunId(event.target.value)}
              >
                {runs.map(run => (
                  <option key={`cand-${run.runId}`} value={run.runId}>
                    {run.modelId || run.runId.slice(0, 8)} (
                    {formatPercent(run.scores.overallScore)})
                  </option>
                ))}
              </select>
            </label>
            <Button
              type='button'
              variant='outline'
              data-testid='harness-compare-btn'
              disabled={!baselineRunId || !candidateRunId || comparing}
              onClick={() => void handleCompare()}
            >
              {comparing ? (
                <Loader2 className='me-1.5 h-4 w-4 animate-spin' />
              ) : (
                <GitCompare className='me-1.5 h-4 w-4' />
              )}
              {t('evaluations.harness.compareButton', 'Compare Runs')}
            </Button>
          </div>

          {comparison && (
            <div
              data-testid='harness-comparison-result'
              className='border-t border-gray-200 pt-3 space-y-2 text-xs tabular-nums dark:border-dark-300'
            >
              <div className='font-medium text-gray-900 dark:text-gray-100'>
                {t('evaluations.harness.deltaOverall', 'Overall')}:{' '}
                {formatDelta(comparison.deltas.overallDelta)} ·{' '}
                {t('evaluations.harness.colQuality', 'Quality')}:{' '}
                {formatDelta(comparison.deltas.qualityDelta)} ·{' '}
                {t('evaluations.harness.colRouting', 'Routing')}:{' '}
                {formatDelta(comparison.deltas.routingDelta)} ·{' '}
                {t('evaluations.harness.colFallback', 'Fallback')}:{' '}
                {formatDelta(comparison.deltas.fallbackSafetyDelta)}
              </div>
              {comparison.warnings.length > 0 && (
                <p className='text-amber-700 dark:text-amber-300'>
                  {comparison.warnings.join(' · ')}
                </p>
              )}
              {comparison.regressions.length > 0 && (
                <p className='text-red-700 dark:text-red-300'>
                  {t('evaluations.harness.regressions', 'Regressions')}:{' '}
                  {comparison.regressions.join(', ')}
                </p>
              )}
              {comparison.improvements.length > 0 && (
                <p className='text-emerald-700 dark:text-emerald-300'>
                  {t('evaluations.harness.improvements', 'Improvements')}:{' '}
                  {comparison.improvements.join(', ')}
                </p>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
