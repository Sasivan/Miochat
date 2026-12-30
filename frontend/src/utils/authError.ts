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

import { isHttpError } from '@/utils/api/httpClient';

type TranslateFn = (key: string, options: Record<string, unknown>) => string;

type HeaderBag =
  Headers | Record<string, string | number | string[] | undefined>;

export interface ResolvedAuthError {
  message: string;
  isRateLimited: boolean;
  isUnavailable: boolean;
  retryAfterSeconds: number | null;
  status?: number;
  code?: string;
}

interface ErrorResponseLike {
  status?: number;
  headers?: HeaderBag;
  data?: unknown;
}

function readHeader(
  headers: HeaderBag | undefined,
  name: string
): string | null {
  if (!headers) return null;
  if (typeof (headers as Headers).get === 'function') {
    return (headers as Headers).get(name);
  }
  const wanted = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() !== wanted || value === undefined) continue;
    if (Array.isArray(value)) return value[0] ?? null;
    return String(value);
  }
  return null;
}

export function parseRetryAfterSeconds(
  headers: HeaderBag | undefined,
  nowMs = Date.now()
): number | null {
  const raw =
    readHeader(headers, 'retry-after') ??
    readHeader(headers, 'ratelimit-reset');
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  if (/^\d+$/.test(trimmed)) {
    const seconds = Number(trimmed);
    return Number.isFinite(seconds) && seconds > 0 ? Math.ceil(seconds) : null;
  }

  const parsedDateMs = Date.parse(trimmed);
  if (Number.isFinite(parsedDateMs)) {
    const deltaSeconds = Math.ceil((parsedDateMs - nowMs) / 1000);
    return deltaSeconds > 0 ? deltaSeconds : null;
  }

  return null;
}

function extractResponseLike(error: unknown): ErrorResponseLike | undefined {
  if (isHttpError(error)) {
    return error.response;
  }
  if (error && typeof error === 'object' && 'response' in error) {
    const response = (error as { response?: unknown }).response;
    if (response && typeof response === 'object') {
      return response as ErrorResponseLike;
    }
  }
  return undefined;
}

function extractPayloadDetails(data: unknown): {
  serverMessage?: string;
  code?: string;
} {
  if (typeof data === 'string' && data.trim()) {
    return { serverMessage: data.trim() };
  }
  if (data && typeof data === 'object') {
    const record = data as Record<string, unknown>;
    const serverMessage =
      typeof record.message === 'string' && record.message.trim()
        ? record.message.trim()
        : typeof record.error === 'string' && record.error.trim()
          ? record.error.trim()
          : undefined;
    const code =
      typeof record.code === 'string' && record.code.trim()
        ? record.code.trim()
        : undefined;
    return { serverMessage, code };
  }
  return {};
}

export function resolveAuthError(
  error: unknown,
  t: TranslateFn,
  fallbackMessage: string,
  options?: {
    preferServerMessage?: boolean;
  }
): ResolvedAuthError {
  const response = extractResponseLike(error);
  const status = response?.status;
  const { serverMessage, code } = extractPayloadDetails(response?.data);

  if (status === 429) {
    const retryAfterSeconds = parseRetryAfterSeconds(response?.headers);
    let message: string;
    if (retryAfterSeconds !== null && retryAfterSeconds >= 60) {
      const minutes = Math.ceil(retryAfterSeconds / 60);
      message = t('auth.errors.rateLimitedMinutes', {
        minutes,
        defaultValue:
          'Too many attempts. Please wait about {{minutes}} minutes and try again.',
      });
    } else if (retryAfterSeconds !== null) {
      message = t('auth.errors.rateLimitedSeconds', {
        seconds: retryAfterSeconds,
        defaultValue:
          'Too many attempts. Please wait {{seconds}} seconds and try again.',
      });
    } else {
      message = t('auth.errors.rateLimited', {
        defaultValue: 'Too many attempts. Wait a few minutes and try again.',
      });
    }
    return {
      message,
      isRateLimited: true,
      isUnavailable: false,
      retryAfterSeconds,
      status,
      code,
    };
  }

  if (status === 503) {
    return {
      message: t('auth.errors.serviceUnavailable', {
        defaultValue:
          'Authentication protection is temporarily unavailable. Please try again shortly.',
      }),
      isRateLimited: false,
      isUnavailable: true,
      retryAfterSeconds: parseRetryAfterSeconds(response?.headers),
      status,
      code,
    };
  }

  return {
    message:
      options?.preferServerMessage && serverMessage
        ? serverMessage
        : fallbackMessage,
    isRateLimited: false,
    isUnavailable: false,
    retryAfterSeconds: null,
    status,
    code,
  };
}
