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

import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  FileText,
  Film,
  Loader2,
  RefreshCw,
  Square,
  X,
  XCircle,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import { Button } from '@/components/ui';
import { documentsApi } from '@/utils/api';
import {
  MEDIA_PROCESSING_ACCEPT_ATTRIBUTE,
  MEDIA_PROCESSING_MAX_BYTES,
  UPLOAD_ACCEPT_ATTRIBUTE,
  isSupportedMediaProcessingFile,
  isSupportedUploadFile,
} from '@/utils/documentUploadTypes';
import { extractApiError } from '@/utils/gatewayIntelligence';
import {
  clampProcessingProgress,
  isProcessingJobExpiredError,
  isTerminalProcessingStatus,
  markProcessingJobExpired,
  normalizeMediaPayload,
  upsertProcessingJobRecord,
} from '@/utils/processingJobs';
import type {
  DocumentProcessingPayload,
  MediaProcessingPayload,
  ProcessingCapabilities,
  ProcessingJobPayload,
  ProcessingJobRecord,
  ProcessingJobStatus,
} from '@/types';

const POLL_INTERVAL_MS = 1200;

function isDocumentPayload(
  payload: ProcessingJobPayload | null | undefined
): payload is DocumentProcessingPayload {
  return Boolean(payload && 'document' in payload && 'chunks' in payload);
}

function isMediaPayload(
  payload: ProcessingJobPayload | null | undefined
): payload is MediaProcessingPayload {
  return Boolean(payload && 'media' in payload);
}

function formatSeconds(value: number | null | undefined): string {
  if (typeof value !== 'number' || Number.isNaN(value)) return '0.0s';
  return `${value.toFixed(1)}s`;
}

export function LocalProcessingPanel({
  compact = false,
}: {
  compact?: boolean;
}) {
  const { t } = useTranslation();
  const docInputRef = useRef<HTMLInputElement>(null);
  const mediaInputRef = useRef<HTMLInputElement>(null);
  const [jobs, setJobs] = useState<
    Array<ProcessingJobRecord<ProcessingJobPayload>>
  >([]);
  const [expandedJobId, setExpandedJobId] = useState<string | null>(null);
  const [submittingDoc, setSubmittingDoc] = useState(false);
  const [submittingMedia, setSubmittingMedia] = useState(false);

  const {
    data: capabilities,
    isLoading: loadingCapabilities,
    refetch: refetchCapabilities,
  } = useQuery({
    queryKey: ['documents-processing-capabilities'],
    queryFn: async (): Promise<ProcessingCapabilities | null> => {
      try {
        const res = await documentsApi.getProcessingCapabilities();
        return res.success && res.data ? res.data : null;
      } catch {
        return null;
      }
    },
    staleTime: 60_000,
  });

  const activeJobsKey = jobs
    .filter(job => !isTerminalProcessingStatus(job.status))
    .map(job => `${job.id}:${job.status}`)
    .join(',');

  useEffect(() => {
    if (!activeJobsKey) return;
    let cancelled = false;

    const pollOnce = async () => {
      const pending = activeJobsKey
        .split(',')
        .map(entry => entry.split(':')[0])
        .filter(Boolean);

      await Promise.all(
        pending.map(async jobId => {
          try {
            const response = await documentsApi.getProcessingJob(jobId);
            if (cancelled || !response.success || !response.data) return;
            const updated = response.data;
            setJobs(prev => upsertProcessingJobRecord(prev, updated));
            if (isTerminalProcessingStatus(updated.status)) {
              setExpandedJobId(current => current ?? updated.id);
            }
          } catch (error) {
            if (cancelled) return;
            if (isProcessingJobExpiredError(error)) {
              setJobs(prev =>
                prev.map(job =>
                  job.id === jobId
                    ? markProcessingJobExpired(
                        job,
                        t(
                          'settings.documents.processing.expiredMessage',
                          'Job expired from in-memory server queue. Re-upload to inspect results.'
                        )
                      )
                    : job
                )
              );
            }
          }
        })
      );
    };

    const timer = window.setInterval(() => {
      void pollOnce();
    }, POLL_INTERVAL_MS);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [activeJobsKey, t]);

  const handleDocumentSelected = async (
    event: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    if (!isSupportedUploadFile(file)) {
      toast.error(t('documents.unsupportedFileType'));
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      toast.error(t('documents.fileSizeTooLarge'));
      return;
    }

    setSubmittingDoc(true);
    try {
      const res = await documentsApi.processDocument(file);
      if (res.success && res.data) {
        const record = {
          ...res.data,
          filename: res.data.filename ?? file.name,
        };
        setJobs(prev => upsertProcessingJobRecord(prev, record));
        setExpandedJobId(record.id);
        toast.success(
          t('settings.documents.processing.jobQueued', {
            name: file.name,
            defaultValue: `Queued processing for ${file.name}`,
          })
        );
      } else {
        toast.error(
          res.error ||
            t(
              'settings.documents.processing.submitFailed',
              'Failed to start local processing job'
            )
        );
      }
    } catch (error) {
      toast.error(
        extractApiError(
          error,
          t(
            'settings.documents.processing.submitFailed',
            'Failed to start local processing job'
          )
        )
      );
    } finally {
      setSubmittingDoc(false);
    }
  };

  const handleMediaSelected = async (
    event: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    if (!isSupportedMediaProcessingFile(file)) {
      toast.error(
        t(
          'settings.documents.processing.unsupportedMediaType',
          'Unsupported media file type. Use audio or video files.'
        )
      );
      return;
    }
    if (file.size > MEDIA_PROCESSING_MAX_BYTES) {
      toast.error(
        t(
          'settings.documents.processing.mediaTooLarge',
          'Media file exceeds the 50 MB local processing limit.'
        )
      );
      return;
    }

    setSubmittingMedia(true);
    try {
      const res = await documentsApi.processMedia(file);
      if (res.success && res.data) {
        const record = {
          ...res.data,
          filename: res.data.filename ?? file.name,
        };
        setJobs(prev => upsertProcessingJobRecord(prev, record));
        setExpandedJobId(record.id);
        toast.success(
          t('settings.documents.processing.jobQueued', {
            name: file.name,
            defaultValue: `Queued processing for ${file.name}`,
          })
        );
      } else {
        toast.error(
          res.error ||
            t(
              'settings.documents.processing.submitFailed',
              'Failed to start local processing job'
            )
        );
      }
    } catch (error) {
      toast.error(
        extractApiError(
          error,
          t(
            'settings.documents.processing.submitFailed',
            'Failed to start local processing job'
          )
        )
      );
    } finally {
      setSubmittingMedia(false);
    }
  };

  const handleCancelJob = async (jobId: string) => {
    try {
      const res = await documentsApi.cancelProcessingJob(jobId);
      if (res.success && res.data) {
        setJobs(prev => upsertProcessingJobRecord(prev, res.data!));
        toast.success(
          t(
            'settings.documents.processing.jobCancelled',
            'Processing job cancelled'
          )
        );
      }
    } catch (error) {
      if (isProcessingJobExpiredError(error)) {
        setJobs(prev =>
          prev.map(job =>
            job.id === jobId
              ? markProcessingJobExpired(
                  job,
                  t(
                    'settings.documents.processing.expiredMessage',
                    'Job expired from in-memory server queue. Re-upload to inspect results.'
                  )
                )
              : job
          )
        );
      } else {
        toast.error(
          extractApiError(
            error,
            t(
              'settings.documents.processing.cancelFailed',
              'Unable to cancel processing job'
            )
          )
        );
      }
    }
  };

  const dismissJob = (jobId: string) => {
    setJobs(prev => prev.filter(job => job.id !== jobId));
    setExpandedJobId(prev => (prev === jobId ? null : prev));
  };

  const renderStatusLabel = (status: ProcessingJobStatus) => {
    switch (status) {
      case 'completed':
        return (
          <span className='inline-flex items-center gap-1 text-xs font-medium text-emerald-700 dark:text-emerald-300'>
            <CheckCircle2 className='h-3.5 w-3.5' />
            {t('settings.documents.processing.status.completed', 'Completed')}
          </span>
        );
      case 'failed':
        return (
          <span className='inline-flex items-center gap-1 text-xs font-medium text-red-700 dark:text-red-300'>
            <XCircle className='h-3.5 w-3.5' />
            {t('settings.documents.processing.status.failed', 'Failed')}
          </span>
        );
      case 'cancelled':
        return (
          <span className='inline-flex items-center gap-1 text-xs font-medium text-gray-600 dark:text-dark-600'>
            <Square className='h-3 w-3' />
            {t('settings.documents.processing.status.cancelled', 'Cancelled')}
          </span>
        );
      case 'expired':
        return (
          <span className='inline-flex items-center gap-1 text-xs font-medium text-amber-700 dark:text-amber-300'>
            <Clock className='h-3.5 w-3.5' />
            {t('settings.documents.processing.status.expired', 'Expired')}
          </span>
        );
      case 'running':
        return (
          <span className='inline-flex items-center gap-1 text-xs font-medium text-primary-700 dark:text-primary-300'>
            <Loader2 className='h-3.5 w-3.5 animate-spin' />
            {t('settings.documents.processing.status.running', 'Running')}
          </span>
        );
      default:
        return (
          <span className='inline-flex items-center gap-1 text-xs font-medium text-gray-600 dark:text-dark-600'>
            <Clock className='h-3.5 w-3.5' />
            {t('settings.documents.processing.status.queued', 'Queued')}
          </span>
        );
    }
  };

  const binaryEntries = capabilities
    ? [
        {
          key: 'ghostscript',
          label: 'Ghostscript',
          ready: Boolean(capabilities.document?.ghostscript),
        },
        {
          key: 'imagemagick',
          label: 'ImageMagick',
          ready: Boolean(capabilities.document?.imagemagick),
        },
        {
          key: 'tesseract',
          label: 'Tesseract OCR',
          ready: Boolean(
            capabilities.document?.tesseract || capabilities.media?.tesseract
          ),
        },
        {
          key: 'ffmpeg',
          label: 'FFmpeg',
          ready: Boolean(capabilities.media?.ffmpeg),
        },
        {
          key: 'ffprobe',
          label: 'FFprobe',
          ready: Boolean(capabilities.media?.ffprobe),
        },
        {
          key: 'whisperCpp',
          label: 'whisper.cpp',
          ready: Boolean(
            capabilities.media?.whisperCpp &&
            capabilities.media?.whisperModelConfigured
          ),
        },
      ]
    : [];

  return (
    <section
      data-testid='local-processing-panel'
      className={
        compact
          ? 'rounded-xl border border-gray-200 dark:border-dark-300 p-3 space-y-3'
          : 'pt-4 border-t border-gray-200 dark:border-dark-300 space-y-4'
      }
    >
      <div className='flex flex-wrap items-start justify-between gap-3'>
        <div>
          <h4 className='text-md font-medium text-gray-900 dark:text-gray-100'>
            {t(
              'settings.documents.processing.title',
              'Local Multimodal Processing'
            )}
          </h4>
          <p className='text-xs text-gray-500 dark:text-gray-400 mt-0.5'>
            {t(
              'settings.documents.processing.description',
              'Inspect scanned documents, OCR text, chunks, audio ASR transcripts, and timestamped video frames locally.'
            )}
          </p>
        </div>

        <div className='flex flex-wrap items-center gap-2'>
          <Button
            type='button'
            size='sm'
            variant='outline'
            data-testid='process-document-btn'
            disabled={submittingDoc}
            onClick={() => docInputRef.current?.click()}
          >
            {submittingDoc ? (
              <Loader2 className='h-3.5 w-3.5 animate-spin me-1.5' />
            ) : (
              <FileText className='h-3.5 w-3.5 me-1.5' />
            )}
            {t(
              'settings.documents.processing.processDocument',
              'Process Document'
            )}
          </Button>
          {!compact && (
            <Button
              type='button'
              size='sm'
              variant='outline'
              data-testid='process-media-btn'
              disabled={submittingMedia}
              onClick={() => mediaInputRef.current?.click()}
            >
              {submittingMedia ? (
                <Loader2 className='h-3.5 w-3.5 animate-spin me-1.5' />
              ) : (
                <Film className='h-3.5 w-3.5 me-1.5' />
              )}
              {t(
                'settings.documents.processing.processMedia',
                'Process Audio / Video'
              )}
            </Button>
          )}
          <input
            ref={docInputRef}
            data-testid='process-document-input'
            type='file'
            accept={UPLOAD_ACCEPT_ATTRIBUTE}
            className='hidden'
            onChange={event => void handleDocumentSelected(event)}
          />
          <input
            ref={mediaInputRef}
            data-testid='process-media-input'
            type='file'
            accept={MEDIA_PROCESSING_ACCEPT_ATTRIBUTE}
            className='hidden'
            onChange={event => void handleMediaSelected(event)}
          />
        </div>
      </div>

      {!compact && (
        <div
          data-testid='local-processing-capabilities'
          className='rounded-xl border border-gray-200 dark:border-dark-300 px-3.5 py-2.5 space-y-2'
        >
          <div className='flex items-center justify-between gap-2'>
            <span className='text-xs font-medium text-gray-700 dark:text-gray-300'>
              {t(
                'settings.documents.processing.binariesLabel',
                'Local processing binaries'
              )}
            </span>
            <button
              type='button'
              onClick={() => void refetchCapabilities()}
              className='inline-flex items-center gap-1 text-xs text-gray-500 hover:text-gray-800 dark:text-dark-500 dark:hover:text-dark-900'
            >
              <RefreshCw
                className={`h-3 w-3 ${loadingCapabilities ? 'animate-spin' : ''}`}
              />
              {t('common.refresh', 'Refresh')}
            </button>
          </div>
          {capabilities ? (
            <p className='text-xs tabular-nums text-gray-600 dark:text-dark-600'>
              {binaryEntries
                .map(
                  entry =>
                    `${entry.label}: ${
                      entry.ready
                        ? t('settings.documents.processing.available', 'ready')
                        : t(
                            'settings.documents.processing.unavailable',
                            'missing'
                          )
                    }`
                )
                .join(' · ')}
            </p>
          ) : (
            <p className='text-xs text-gray-500 dark:text-dark-500'>
              {loadingCapabilities
                ? t('common.loading', 'Loading...')
                : t(
                    'settings.documents.processing.capabilitiesUnavailable',
                    'Local binary availability could not be queried.'
                  )}
            </p>
          )}
        </div>
      )}

      {jobs.length > 0 && (
        <div
          data-testid='local-processing-jobs'
          className='divide-y divide-gray-200 rounded-xl border border-gray-200 dark:divide-dark-300 dark:border-dark-300'
        >
          {jobs.map(job => {
            const isExpanded = expandedJobId === job.id;
            const docPayload = isDocumentPayload(job.result)
              ? job.result
              : null;
            const mediaPayload = isMediaPayload(job.result)
              ? normalizeMediaPayload(job.result)
              : null;

            return (
              <div
                key={job.id}
                data-testid={`processing-job-row-${job.id}`}
                className='px-3.5 py-3 space-y-2'
              >
                <div className='flex items-center justify-between gap-3'>
                  <div className='min-w-0 flex-1'>
                    <div className='flex items-center gap-2'>
                      {job.kind === 'media' ? (
                        <Film className='h-4 w-4 shrink-0 text-gray-400' />
                      ) : (
                        <FileText className='h-4 w-4 shrink-0 text-gray-400' />
                      )}
                      <span className='truncate text-sm font-medium text-gray-900 dark:text-gray-100'>
                        {job.filename}
                      </span>
                      <span className='shrink-0 font-mono text-[11px] tabular-nums text-gray-400 dark:text-dark-500'>
                        {clampProcessingProgress(job.progress)}%
                      </span>
                    </div>
                    <div className='mt-0.5 flex flex-wrap items-center gap-2 text-xs text-gray-500 dark:text-dark-500'>
                      {renderStatusLabel(job.status)}
                      {job.error && (
                        <span className='text-red-600 dark:text-red-400'>
                          ·{' '}
                          {typeof job.error === 'string'
                            ? job.error
                            : job.error.message}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className='flex shrink-0 items-center gap-2'>
                    {!isTerminalProcessingStatus(job.status) && (
                      <Button
                        type='button'
                        size='sm'
                        variant='outline'
                        data-testid={`processing-job-cancel-${job.id}`}
                        onClick={() => void handleCancelJob(job.id)}
                      >
                        {t('common.cancel')}
                      </Button>
                    )}
                    {(docPayload || mediaPayload) && (
                      <button
                        type='button'
                        data-testid={`processing-job-toggle-${job.id}`}
                        onClick={() =>
                          setExpandedJobId(isExpanded ? null : job.id)
                        }
                        className='text-xs font-medium text-primary-600 hover:underline dark:text-primary-400'
                      >
                        {isExpanded
                          ? t(
                              'settings.documents.processing.hideResult',
                              'Hide'
                            )
                          : t(
                              'settings.documents.processing.inspectResult',
                              'Inspect'
                            )}
                      </button>
                    )}
                    {isTerminalProcessingStatus(job.status) && (
                      <button
                        type='button'
                        onClick={() => dismissJob(job.id)}
                        className='text-gray-400 hover:text-gray-700 dark:text-dark-500 dark:hover:text-dark-900'
                        title={t('common.dismiss', 'Dismiss')}
                        aria-label={t('common.dismiss', 'Dismiss')}
                      >
                        <X className='h-3.5 w-3.5' />
                      </button>
                    )}
                  </div>
                </div>

                {job.status === 'expired' && (
                  <div
                    data-testid={`processing-job-expired-${job.id}`}
                    className='flex items-center justify-between gap-2 text-xs text-amber-700 dark:text-amber-300'
                  >
                    <span className='inline-flex items-center gap-1.5'>
                      <AlertTriangle className='h-3.5 w-3.5 shrink-0' />
                      {job.error?.message ||
                        t(
                          'settings.documents.processing.expiredMessage',
                          'Job expired from in-memory server queue. Re-upload to inspect results.'
                        )}
                    </span>
                    <button
                      type='button'
                      onClick={() =>
                        job.kind === 'media'
                          ? mediaInputRef.current?.click()
                          : docInputRef.current?.click()
                      }
                      className='font-medium underline underline-offset-2 shrink-0'
                    >
                      {t('settings.documents.processing.reupload', 'Re-upload')}
                    </button>
                  </div>
                )}

                {isExpanded && docPayload && (
                  <div
                    data-testid={`processing-job-doc-result-${job.id}`}
                    className='border-t border-gray-200 pt-2.5 space-y-2 text-xs dark:border-dark-300'
                  >
                    <div className='tabular-nums text-gray-600 dark:text-dark-600'>
                      {t(
                        'settings.documents.processing.extractor',
                        'Extractor'
                      )}
                      : {docPayload.document.extractor} ·{' '}
                      {t('settings.documents.processing.chunksCount', {
                        count: docPayload.chunks.length,
                        defaultValue: `${docPayload.chunks.length} chunks`,
                      })}
                    </div>
                    {docPayload.document.content && (
                      <p className='whitespace-pre-wrap text-gray-800 dark:text-gray-200'>
                        {docPayload.document.content.slice(0, 320)}
                        {docPayload.document.content.length > 320 ? '…' : ''}
                      </p>
                    )}
                    {docPayload.document.warnings.length > 0 && (
                      <p className='text-amber-700 dark:text-amber-300'>
                        {docPayload.document.warnings.join(' · ')}
                      </p>
                    )}
                    {docPayload.chunks.slice(0, 3).map(chunk => (
                      <div
                        key={chunk.chunkIndex}
                        className='rounded-lg border border-gray-200 px-2.5 py-2 dark:border-dark-300'
                      >
                        <div className='mb-1 flex items-center justify-between text-[11px] tabular-nums text-gray-500 dark:text-dark-500'>
                          <span>
                            Chunk {chunk.chunkIndex + 1} · {chunk.sourceType}
                          </span>
                          <span>~{chunk.tokenEstimate} tokens</span>
                        </div>
                        <p className='whitespace-pre-wrap text-gray-800 dark:text-gray-200'>
                          {chunk.text.slice(0, 320)}
                          {chunk.text.length > 320 ? '…' : ''}
                        </p>
                      </div>
                    ))}
                  </div>
                )}

                {isExpanded && mediaPayload && (
                  <div
                    data-testid={`processing-job-media-result-${job.id}`}
                    className='border-t border-gray-200 pt-2.5 space-y-2 text-xs dark:border-dark-300'
                  >
                    <div className='tabular-nums text-gray-600 dark:text-dark-600'>
                      {t('settings.documents.processing.duration', 'Duration')}:{' '}
                      {formatSeconds(mediaPayload.durationSec)} ·{' '}
                      {t(
                        'settings.documents.processing.transcriptionStatus',
                        'ASR'
                      )}
                      : {mediaPayload.transcriptionStatus} ·{' '}
                      {mediaPayload.frames.length}{' '}
                      {t('settings.documents.processing.framesLabel', 'frames')}
                    </div>
                    {mediaPayload.warnings.length > 0 && (
                      <p className='text-amber-700 dark:text-amber-300'>
                        {mediaPayload.warnings.join(' · ')}
                      </p>
                    )}
                    {(mediaPayload.transcriptText ||
                      mediaPayload.transcriptReason) && (
                      <div>
                        <p className='font-medium text-gray-800 dark:text-gray-200 mb-1'>
                          {t(
                            'settings.documents.processing.transcriptLabel',
                            'Transcript'
                          )}
                        </p>
                        <p className='whitespace-pre-wrap text-gray-700 dark:text-dark-700'>
                          {mediaPayload.transcriptText ||
                            mediaPayload.transcriptReason}
                        </p>
                      </div>
                    )}
                    {mediaPayload.frames.length > 0 && (
                      <div className='space-y-1'>
                        <p className='font-medium text-gray-800 dark:text-gray-200'>
                          {t(
                            'settings.documents.processing.timelineLabel',
                            'Frames & OCR Timeline'
                          )}
                        </p>
                        {mediaPayload.frames.slice(0, 4).map(frame => (
                          <div
                            key={`${frame.index}-${frame.timestampSec}`}
                            className='flex items-start justify-between gap-3 border-t border-gray-100 py-1 dark:border-dark-200'
                          >
                            <span className='font-mono tabular-nums text-gray-500 dark:text-dark-500'>
                              {frame.timestamp ||
                                formatSeconds(frame.timestampSec)}
                            </span>
                            <span className='min-w-0 flex-1 text-gray-700 dark:text-dark-700'>
                              {frame.ocrText || frame.visualSummary || '—'}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
