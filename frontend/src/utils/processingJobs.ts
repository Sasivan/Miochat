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

import type {
  MediaProcessingFrame,
  MediaProcessingPayload,
  MediaProcessingTranscriptSegment,
  ProcessingJobRecord,
  ProcessingJobStatus,
} from '@/types';
import { isHttpError } from '@/utils/api/httpClient';

export function isTerminalProcessingStatus(
  status: ProcessingJobStatus
): boolean {
  return (
    status === 'completed' ||
    status === 'failed' ||
    status === 'cancelled' ||
    status === 'expired'
  );
}

export function isProcessingJobExpiredError(error: unknown): boolean {
  return isHttpError(error) && error.response?.status === 404;
}

export function clampProcessingProgress(
  progress: number | null | undefined
): number {
  if (typeof progress !== 'number' || !Number.isFinite(progress)) {
    return 0;
  }
  return Math.max(0, Math.min(100, Math.round(progress)));
}

export interface NormalizedMediaView {
  filename?: string;
  durationSec: number;
  transcriptionStatus: string;
  transcriptReason?: string;
  transcriptText: string;
  transcriptSegments: MediaProcessingTranscriptSegment[];
  frames: MediaProcessingFrame[];
  warnings: string[];
}

export function normalizeMediaPayload(
  payload: MediaProcessingPayload
): NormalizedMediaView {
  const { media } = payload;
  const durationSec =
    typeof media.metadata?.durationSec === 'number'
      ? media.metadata.durationSec
      : typeof media.durationSec === 'number'
        ? media.durationSec
        : 0;

  let transcriptionStatus = media.transcriptionStatus ?? 'unavailable';
  let transcriptReason: string | undefined;
  let transcriptText = '';
  let transcriptSegments: MediaProcessingTranscriptSegment[] = [];

  if (typeof media.transcript === 'string') {
    transcriptText = media.transcript;
    if (!media.transcriptionStatus) {
      transcriptionStatus = media.transcript.trim() ? 'ok' : 'unavailable';
    }
  } else if (media.transcript && typeof media.transcript === 'object') {
    transcriptionStatus = media.transcript.status || transcriptionStatus;
    transcriptReason = media.transcript.reason;
    transcriptText = media.transcript.fullText ?? '';
    transcriptSegments = Array.isArray(media.transcript.segments)
      ? media.transcript.segments
      : [];
  }

  return {
    filename: media.filename,
    durationSec,
    transcriptionStatus,
    transcriptReason,
    transcriptText,
    transcriptSegments,
    frames: Array.isArray(media.frames) ? media.frames : [],
    warnings: Array.isArray(media.warnings) ? media.warnings : [],
  };
}

export function mergeProcessingJobRecord<T>(
  previous: ProcessingJobRecord<T>,
  next: ProcessingJobRecord<T>
): ProcessingJobRecord<T> {
  return {
    ...previous,
    ...next,
    filename: next.filename ?? previous.filename,
  };
}

export function upsertProcessingJobRecord<T>(
  jobs: Array<ProcessingJobRecord<T>>,
  next: ProcessingJobRecord<T>
): Array<ProcessingJobRecord<T>> {
  const index = jobs.findIndex(item => item.id === next.id);
  if (index === -1) {
    return [next, ...jobs];
  }
  const merged = mergeProcessingJobRecord(jobs[index], next);
  return jobs.map((item, idx) => (idx === index ? merged : item));
}

export function markProcessingJobExpired<T>(
  previous: ProcessingJobRecord<T>,
  message: string
): ProcessingJobRecord<T> {
  return {
    ...previous,
    status: 'expired',
    updatedAt: Date.now(),
    error: {
      code: 'JOB_EXPIRED',
      httpStatus: 404,
      message,
    },
  };
}
