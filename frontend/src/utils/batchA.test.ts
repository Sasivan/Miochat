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

import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { HttpError } from './api/httpClient';
import { parseRetryAfterSeconds, resolveAuthError } from './authError';
import {
  clampProcessingProgress,
  normalizeMediaPayload,
} from './processingJobs';

const identityTranslate = (
  key: string,
  options: Record<string, unknown>
): string => {
  const defaultValue =
    typeof options.defaultValue === 'string' ? options.defaultValue : key;
  const interpolated = defaultValue.replace(
    /{{\s*([^}\s]+)\s*}}/g,
    (_, token: string) => String(options[token] ?? '')
  );
  return `${key}:${interpolated}`;
};

const makeHttpError = (
  status: number,
  data: unknown,
  headers?: HeadersInit
): HttpError => {
  const config = { url: '/auth/login' };
  return new HttpError(`HTTP ${status}`, 'ERR_BAD_REQUEST', config, {
    data,
    status,
    statusText: 'Error',
    headers: new Headers(headers),
    config,
  });
};

test('clampProcessingProgress keeps backend 0..100 scale and clamps extremes', () => {
  assert.equal(clampProcessingProgress(undefined), 0);
  assert.equal(clampProcessingProgress(null), 0);
  assert.equal(clampProcessingProgress(Number.NaN), 0);
  assert.equal(clampProcessingProgress(-12), 0);
  assert.equal(clampProcessingProgress(0), 0);
  assert.equal(clampProcessingProgress(42.6), 43);
  assert.equal(clampProcessingProgress(100), 100);
  assert.equal(clampProcessingProgress(180), 100);
});

test('normalizeMediaPayload safely extracts canonical transcript object and duration', () => {
  const view = normalizeMediaPayload({
    media: {
      filename: 'clip.mp4',
      metadata: {
        durationSec: 47.5,
        hasAudio: true,
        hasVideo: true,
      },
      transcript: {
        status: 'ok',
        fullText: 'Hello world from transcript',
        segments: [
          {
            startSec: 0,
            endSec: 2.5,
            timestamp: '00:00',
            text: 'Hello world',
          },
        ],
      },
      frames: [{ index: 0, timestampSec: 12, ocrText: 'Slide 1' }],
      warnings: ['Minor audio clipping'],
    },
  });

  assert.equal(view.filename, 'clip.mp4');
  assert.equal(view.durationSec, 47.5);
  assert.equal(view.transcriptionStatus, 'ok');
  assert.equal(view.transcriptText, 'Hello world from transcript');
  assert.equal(view.transcriptSegments.length, 1);
  assert.equal(view.frames.length, 1);
  assert.deepEqual(view.warnings, ['Minor audio clipping']);
});

test('normalizeMediaPayload preserves legacy string transcript and unavailable reason', () => {
  const legacyView = normalizeMediaPayload({
    media: {
      durationSec: 12,
      transcript: 'Legacy plain transcript',
      frames: [],
      warnings: [],
    },
  });
  assert.equal(legacyView.durationSec, 12);
  assert.equal(legacyView.transcriptionStatus, 'ok');
  assert.equal(legacyView.transcriptText, 'Legacy plain transcript');

  const unavailableView = normalizeMediaPayload({
    media: {
      metadata: { durationSec: 9, hasAudio: false, hasVideo: true },
      transcript: {
        status: 'unavailable',
        reason: 'whisper binary not installed',
        fullText: '',
        segments: [],
      },
      frames: [],
      warnings: [],
    },
  });
  assert.equal(unavailableView.durationSec, 9);
  assert.equal(unavailableView.transcriptionStatus, 'unavailable');
  assert.equal(
    unavailableView.transcriptReason,
    'whisper binary not installed'
  );
  assert.equal(unavailableView.transcriptText, '');
});

test('parseRetryAfterSeconds parses delta seconds, RateLimit-Reset, and HTTP-date', () => {
  assert.equal(parseRetryAfterSeconds({ 'Retry-After': '45' }), 45);
  assert.equal(
    parseRetryAfterSeconds(new Headers({ 'RateLimit-Reset': '90' })),
    90
  );
  assert.equal(parseRetryAfterSeconds({ 'Retry-After': '0' }), null);

  const nowMs = Date.UTC(2026, 0, 1, 0, 0, 0);
  const futureDate = new Date(nowMs + 125_000).toUTCString();
  assert.equal(
    parseRetryAfterSeconds({ 'retry-after': futureDate }, nowMs),
    125
  );
});

test('resolveAuthError handles 429 seconds, 429 minutes, 503 unavailable, and server error policy', () => {
  const rateSecError = makeHttpError(
    429,
    { error: 'Too many requests' },
    { 'Retry-After': '25' }
  );
  const secResolved = resolveAuthError(
    rateSecError,
    identityTranslate,
    'Fallback message'
  );
  assert.equal(secResolved.isRateLimited, true);
  assert.equal(secResolved.retryAfterSeconds, 25);
  assert.match(secResolved.message, /^auth\.errors\.rateLimitedSeconds:/);
  assert.match(secResolved.message, /25/);

  const rateMinError = {
    response: {
      status: 429,
      headers: { 'RateLimit-Reset': '180' },
      data: {},
    },
  };
  const minResolved = resolveAuthError(
    rateMinError,
    identityTranslate,
    'Fallback message'
  );
  assert.equal(minResolved.isRateLimited, true);
  assert.equal(minResolved.retryAfterSeconds, 180);
  assert.match(minResolved.message, /^auth\.errors\.rateLimitedMinutes:/);
  assert.match(minResolved.message, /3/);

  const rateNoHeaderError = makeHttpError(429, {});
  const noHeaderResolved = resolveAuthError(
    rateNoHeaderError,
    identityTranslate,
    'Fallback message'
  );
  assert.equal(noHeaderResolved.isRateLimited, true);
  assert.equal(noHeaderResolved.retryAfterSeconds, null);
  assert.match(noHeaderResolved.message, /^auth\.errors\.rateLimited:/);

  const unavailableError = makeHttpError(503, {});
  const unavailableResolved = resolveAuthError(
    unavailableError,
    identityTranslate,
    'Fallback message'
  );
  assert.equal(unavailableResolved.isUnavailable, true);
  assert.match(
    unavailableResolved.message,
    /^auth\.errors\.serviceUnavailable:/
  );

  const pendingError = makeHttpError(403, {
    code: 'ACCOUNT_PENDING',
    message: 'Account awaiting administrator approval',
  });
  const preferredResolved = resolveAuthError(
    pendingError,
    identityTranslate,
    'Fallback message',
    { preferServerMessage: true }
  );
  assert.equal(
    preferredResolved.message,
    'Account awaiting administrator approval'
  );
  assert.equal(preferredResolved.code, 'ACCOUNT_PENDING');

  const fallbackResolved = resolveAuthError(
    makeHttpError(401, { error: 'Bad' }),
    identityTranslate,
    'Invalid username or password'
  );
  assert.equal(fallbackResolved.message, 'Invalid username or password');
});

test('all 25 shipped locales define auth.errors rate-limit keys with preserved placeholders', async () => {
  const localeDir = join(
    dirname(fileURLToPath(import.meta.url)),
    '..',
    'i18n',
    'locales'
  );
  const files = (await readdir(localeDir))
    .filter(name => name.endsWith('.json'))
    .sort();
  assert.equal(files.length, 25);

  for (const file of files) {
    const data = JSON.parse(await readFile(join(localeDir, file), 'utf8')) as {
      auth?: {
        errors?: Record<string, string>;
      };
    };
    const errors = data.auth?.errors ?? {};
    assert.ok(
      typeof errors.rateLimited === 'string' && errors.rateLimited.trim(),
      `${file}: missing auth.errors.rateLimited`
    );
    assert.ok(
      typeof errors.rateLimitedSeconds === 'string' &&
        errors.rateLimitedSeconds.includes('{{seconds}}'),
      `${file}: missing {{seconds}} in auth.errors.rateLimitedSeconds`
    );
    assert.ok(
      typeof errors.rateLimitedMinutes === 'string' &&
        errors.rateLimitedMinutes.includes('{{minutes}}'),
      `${file}: missing {{minutes}} in auth.errors.rateLimitedMinutes`
    );
    assert.ok(
      typeof errors.serviceUnavailable === 'string' &&
        errors.serviceUnavailable.trim(),
      `${file}: missing auth.errors.serviceUnavailable`
    );
  }
});
