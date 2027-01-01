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
  isProviderHttpError,
  isProviderRequestCancelled,
  isProviderTimeout,
} from '../../utils/providerFetch.js';
import { SsrfValidationError } from './ssrfGuard.js';

export type ProviderProtocol =
  'gemini-native' | 'nvidia-nim' | 'openai-compatible';

export interface ProviderAuthConfig {
  mode: 'none' | 'bearer' | 'header';
  headerName?: string;
  /** Server-side env/reference name only; never a raw secret. */
  secretRef?: string;
}

export interface ProviderAdapterConfig {
  id: string;
  name: string;
  protocol: ProviderProtocol;
  baseUrl: string;
  auth: ProviderAuthConfig;
  timeoutMs?: number;
  discoveryPath?: string | null;
  chatPath?: string;
  customHeaders?: Record<string, string>;
  allowInsecureHttp?: boolean;
  allowedPrivateHosts?: string[];
  declaredFeatures?: {
    streaming?: boolean;
    tools?: boolean;
    structuredOutput?: boolean;
    vision?: boolean;
  };
  staticModels?: string[];
}

export type CapabilityName =
  | 'text'
  | 'vision'
  | 'audio_in'
  | 'audio_out'
  | 'video_in'
  | 'tools'
  | 'structured_output'
  | 'streaming'
  | 'reasoning'
  | 'coding';

export type CapabilityEvidence =
  'unknown' | 'provider_declared' | 'unsupported' | 'verified';

export interface CapabilityFlag {
  supported: boolean | null;
  evidence: CapabilityEvidence;
  notes?: string;
}

export interface DiscoveredModel {
  id: string;
  displayName?: string;
  contextWindow?: number;
  maxOutputTokens?: number;
  capabilities?: Partial<Record<CapabilityName, CapabilityFlag>>;
  raw?: Record<string, unknown>;
}

export interface NormalizedToolDefinition {
  name: string;
  description?: string;
  parameters?: Record<string, unknown>;
}

export interface NormalizedToolCall {
  id: string;
  name: string;
  arguments: string;
  providerMetadata?: Record<string, unknown>;
}

export interface NormalizedChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  images?: string[];
  toolCallId?: string;
  toolCalls?: NormalizedToolCall[];
  providerMetadata?: Record<string, unknown>;
}

export interface NormalizedUsage {
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
}

export type NormalizedFinishReason =
  'stop' | 'length' | 'tool_calls' | 'content_filter' | 'unknown';

export interface NormalizedChatRequest {
  providerId: string;
  model: string;
  messages: NormalizedChatMessage[];
  temperature?: number;
  topP?: number;
  maxTokens?: number;
  stream?: boolean;
  tools?: NormalizedToolDefinition[];
  structuredOutputSchema?: Record<string, unknown>;
  think?: unknown;
  timeoutMs?: number;
  signal?: AbortSignal;
}

export interface NormalizedChatResponse {
  id: string;
  providerId: string;
  model: string;
  content: string;
  reasoningContent?: string;
  finishReason: NormalizedFinishReason;
  toolCalls?: NormalizedToolCall[];
  usage?: NormalizedUsage;
  providerMetadata?: Record<string, unknown>;
  latencyMs: number;
  ttftMs?: number;
}

export type NormalizedStreamEvent =
  | { type: 'text'; delta: string }
  | { type: 'reasoning'; delta: string }
  | { type: 'tool_call'; call: NormalizedToolCall }
  | { type: 'usage'; usage: NormalizedUsage }
  | {
      type: 'done';
      finishReason: NormalizedFinishReason;
      usage?: NormalizedUsage;
      providerMetadata?: Record<string, unknown>;
    };

export type ProviderErrorCategory =
  | 'cancelled'
  | 'timeout'
  | 'network'
  | 'auth'
  | 'quota'
  | 'rate_limit'
  | 'context_overflow'
  | 'unsupported_modality'
  | 'unsupported_tool'
  | 'unsupported_feature'
  | 'invalid_request'
  | 'partial_stream'
  | 'empty_output'
  | 'server'
  | 'safety_blocked';

export interface ProviderErrorDetails {
  category: ProviderErrorCategory;
  providerId: string;
  model?: string;
  status?: number;
  retryable: boolean;
  modelScoped: boolean;
  retryAfterMs?: number;
  message: string;
}

export class GatewayProviderError extends Error {
  readonly details: ProviderErrorDetails;

  constructor(details: ProviderErrorDetails) {
    super(details.message);
    this.name = 'GatewayProviderError';
    this.details = details;
  }
}

export interface ProviderAdapter {
  readonly id: string;
  readonly protocol: ProviderProtocol;
  discoverModels(
    resolveSecret: (ref?: string) => string | undefined,
    signal?: AbortSignal
  ): Promise<DiscoveredModel[]>;
  chat(
    request: NormalizedChatRequest,
    resolveSecret: (ref?: string) => string | undefined
  ): Promise<NormalizedChatResponse>;
  streamChat(
    request: NormalizedChatRequest,
    resolveSecret: (ref?: string) => string | undefined
  ): AsyncIterable<NormalizedStreamEvent>;
}

const MAX_ERROR_MESSAGE_CHARS = 400;
const MAX_RETRY_AFTER_MS = 3600000;

export function sanitizeErrorMessage(
  raw: string,
  knownSecrets: ReadonlyArray<string | undefined> = []
): string {
  let text = String(raw || '');
  for (const secret of knownSecrets) {
    if (typeof secret === 'string' && secret.length >= 6) {
      text = text.split(secret).join('[REDACTED]');
    }
  }
  text = text
    .replace(/AIza[0-9A-Za-z_-]{8,}/g, '[REDACTED]')
    .replace(/nvapi-[0-9A-Za-z_-]{8,}/g, '[REDACTED]')
    .replace(/ghp_[0-9A-Za-z]{8,}/g, '[REDACTED]')
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED]')
    .replace(/\bsk-[0-9A-Za-z_-]{8,}/g, '[REDACTED]');

  if (text.length > MAX_ERROR_MESSAGE_CHARS) {
    return `${text.slice(0, MAX_ERROR_MESSAGE_CHARS)}...`;
  }
  return text;
}

export function parseRetryAfterMs(
  headerValue?: string | null,
  nowMs = Date.now()
): number | undefined {
  if (!headerValue || typeof headerValue !== 'string') return undefined;
  const trimmed = headerValue.trim();
  if (!trimmed) return undefined;
  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    const ms = Math.round(Number(trimmed) * 1000);
    return Math.min(Math.max(ms, 0), MAX_RETRY_AFTER_MS);
  }
  const parsedDate = Date.parse(trimmed);
  if (Number.isFinite(parsedDate)) {
    const delta = Math.max(0, parsedDate - nowMs);
    return Math.min(delta, MAX_RETRY_AFTER_MS);
  }
  return undefined;
}

export function isModelScopedQuotaMessage(message: string): boolean {
  return /per[_ -]?model|limit:\s*0\b|free[_ -]?tier.*model|quota exceeded for metric|model.*quota/i.test(
    message
  );
}

function extractRawErrorText(error: unknown): string {
  if (isProviderHttpError(error)) {
    const data = error.response.data;
    if (typeof data === 'string' && data) return data;
    if (data && typeof data === 'object') {
      const obj = data as Record<string, unknown>;
      const nested =
        obj.error && typeof obj.error === 'object'
          ? (obj.error as Record<string, unknown>)
          : undefined;
      if (typeof nested?.message === 'string') return nested.message;
      if (typeof obj.error === 'string') return obj.error;
      if (typeof obj.message === 'string') return obj.message;
      return JSON.stringify(obj);
    }
    return error.message;
  }
  if (error instanceof Error) return error.message;
  if (
    error &&
    typeof error === 'object' &&
    typeof (error as Record<string, unknown>).message === 'string'
  ) {
    return (error as Record<string, unknown>).message as string;
  }
  return String(error ?? 'Unknown provider error');
}

export function classifyProviderError(
  error: unknown,
  ctx: {
    providerId: string;
    model?: string;
    knownSecrets?: ReadonlyArray<string | undefined>;
  }
): GatewayProviderError {
  if (error instanceof GatewayProviderError) {
    return error;
  }

  const safeMessage = sanitizeErrorMessage(
    extractRawErrorText(error),
    ctx.knownSecrets
  );

  if (isProviderRequestCancelled(error)) {
    return new GatewayProviderError({
      category: 'cancelled',
      providerId: ctx.providerId,
      model: ctx.model,
      retryable: false,
      modelScoped: false,
      message: safeMessage || 'Request cancelled',
    });
  }

  if (isProviderTimeout(error)) {
    return new GatewayProviderError({
      category: 'timeout',
      providerId: ctx.providerId,
      model: ctx.model,
      retryable: true,
      modelScoped: true,
      message: safeMessage || 'Provider request timed out',
    });
  }

  if (error instanceof SsrfValidationError) {
    return new GatewayProviderError({
      category: 'invalid_request',
      providerId: ctx.providerId,
      model: ctx.model,
      retryable: false,
      modelScoped: false,
      message: safeMessage,
    });
  }

  let status: number | undefined;
  let retryAfterMs: number | undefined;
  if (isProviderHttpError(error)) {
    status = error.response.status;
    retryAfterMs = parseRetryAfterMs(error.response.headers['retry-after']);
  } else if (
    error &&
    typeof error === 'object' &&
    typeof (error as Record<string, unknown>).status === 'number'
  ) {
    status = (error as Record<string, unknown>).status as number;
  }

  if (status !== undefined) {
    if (status === 401 || status === 403) {
      return new GatewayProviderError({
        category: 'auth',
        providerId: ctx.providerId,
        model: ctx.model,
        status,
        retryable: false,
        modelScoped: false,
        message: safeMessage,
      });
    }
    if (status === 429) {
      const isQuota =
        /quota|billing|insufficient_quota|exceeded your current quota/i.test(
          safeMessage
        );
      if (isQuota) {
        const modelScoped = isModelScopedQuotaMessage(safeMessage);
        return new GatewayProviderError({
          category: 'quota',
          providerId: ctx.providerId,
          model: ctx.model,
          status,
          retryable: modelScoped,
          modelScoped,
          retryAfterMs,
          message: safeMessage,
        });
      }
      return new GatewayProviderError({
        category: 'rate_limit',
        providerId: ctx.providerId,
        model: ctx.model,
        status,
        retryable: true,
        modelScoped: false,
        retryAfterMs,
        message: safeMessage,
      });
    }
    if (status === 404 || status === 405 || status === 501) {
      return new GatewayProviderError({
        category: 'unsupported_feature',
        providerId: ctx.providerId,
        model: ctx.model,
        status,
        retryable: false,
        modelScoped: true,
        message: safeMessage,
      });
    }
    if (status >= 400 && status < 500) {
      const isSafety = /safety|blocked|prohibited|content_filter/i.test(
        safeMessage
      );
      if (isSafety) {
        return new GatewayProviderError({
          category: 'safety_blocked',
          providerId: ctx.providerId,
          model: ctx.model,
          status,
          retryable: false,
          modelScoped: false,
          message: safeMessage,
        });
      }
      const isContextOverflow =
        /context[_ -]?length|maximum context|too many tokens|prompt is too long|token limit exceeded/i.test(
          safeMessage
        );
      if (isContextOverflow) {
        return new GatewayProviderError({
          category: 'context_overflow',
          providerId: ctx.providerId,
          model: ctx.model,
          status,
          retryable: true,
          modelScoped: true,
          message: safeMessage,
        });
      }
      const isUnsupportedModality =
        /does not support (images?|vision|audio|video|multimodal)|image input not supported|unsupported modality/i.test(
          safeMessage
        );
      if (isUnsupportedModality) {
        return new GatewayProviderError({
          category: 'unsupported_modality',
          providerId: ctx.providerId,
          model: ctx.model,
          status,
          retryable: true,
          modelScoped: true,
          message: safeMessage,
        });
      }
      const isUnsupportedTool =
        /does not support (tools?|function calling)|tools? (are |is )?not supported/i.test(
          safeMessage
        );
      if (isUnsupportedTool) {
        return new GatewayProviderError({
          category: 'unsupported_tool',
          providerId: ctx.providerId,
          model: ctx.model,
          status,
          retryable: true,
          modelScoped: true,
          message: safeMessage,
        });
      }
      return new GatewayProviderError({
        category: 'invalid_request',
        providerId: ctx.providerId,
        model: ctx.model,
        status,
        retryable: false,
        modelScoped: false,
        message: safeMessage,
      });
    }
    if (status >= 500) {
      return new GatewayProviderError({
        category: 'server',
        providerId: ctx.providerId,
        model: ctx.model,
        status,
        retryable: true,
        modelScoped: status === 503 || status === 504,
        retryAfterMs,
        message: safeMessage,
      });
    }
  }

  return new GatewayProviderError({
    category: 'network',
    providerId: ctx.providerId,
    model: ctx.model,
    retryable: true,
    modelScoped: false,
    message: safeMessage || 'Provider network failure',
  });
}
