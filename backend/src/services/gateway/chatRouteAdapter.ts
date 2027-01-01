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

import type { ChatMessage, ChatSession, Plugin } from '../../types/index.js';
import { resolvePluginApiConfig } from '../../utils/pluginValidation.js';
import { hasUnresolvedAccountId } from '../../utils/cloudflareWorkersAi.js';
import { sanitizeCustomHeaders } from './ssrfGuard.js';
import {
  createNvidiaAdapter,
  GeminiNativeAdapter,
  OpenAICompatibleAdapter,
} from './adapters.js';
import {
  GatewayChatBridge,
  type GatewayConversationStore,
  type GatewayTurnInput,
} from './chatBridge.js';
import { ModelCapabilityRegistry } from './capabilityRegistry.js';
import { evaluateAllCapabilities } from './capabilityContract.js';
import {
  GatewayProviderError,
  sanitizeErrorMessage,
  type CapabilityName,
  type ProviderAdapter,
  type ProviderAuthConfig,
} from './contract.js';
import { ExplainableRouter } from './router.js';

export type PluginVariablesRecord = Record<string, string | number | boolean>;

export interface GatewayRouteDependencies {
  getSession(sessionId: string, userId: string): Promise<ChatSession | null>;
  addMessage(
    sessionId: string,
    message: Omit<ChatMessage, 'id' | 'timestamp'>,
    userId: string,
    options?: { assertPersistenceAllowed?: () => void }
  ): Promise<ChatMessage | null>;
  getGatewayPluginContext(
    plugin: Plugin,
    userId?: string
  ): Promise<{ apiKey: string | null; variables: PluginVariablesRecord }>;
}

const sharedBridge = new GatewayChatBridge();
const sharedRouter = new ExplainableRouter();

function isLoopbackOrPrivateAllowedHost(endpointUrl: string): {
  allowInsecureHttp: boolean;
  allowedPrivateHosts: string[];
} {
  try {
    const parsed = new URL(endpointUrl);
    const host = parsed.hostname.toLowerCase();
    const isLocal =
      host === 'localhost' || host === '127.0.0.1' || host === '::1';
    return {
      allowInsecureHttp: isLocal && parsed.protocol === 'http:',
      allowedPrivateHosts: isLocal ? [host] : [],
    };
  } catch {
    return { allowInsecureHttp: false, allowedPrivateHosts: [] };
  }
}

function buildAuthConfig(plugin: Plugin): ProviderAuthConfig {
  const headerName = plugin.auth?.header?.trim() || '';
  const keyEnv = plugin.auth?.key_env?.trim() || '';
  if (!headerName && !keyEnv) {
    return { mode: 'none' };
  }
  const resolvedHeader = headerName || 'Authorization';
  const prefix = plugin.auth?.prefix ?? 'Bearer ';
  if (
    resolvedHeader.toLowerCase() === 'authorization' &&
    /^bearer/i.test(prefix)
  ) {
    return {
      mode: 'bearer',
      secretRef: keyEnv || plugin.id,
    };
  }
  return {
    mode: 'header',
    headerName: resolvedHeader,
    secretRef: keyEnv || plugin.id,
  };
}

export function resolveGatewayAdapterForPlugin(
  plugin: Plugin,
  variables: PluginVariablesRecord = {}
): ProviderAdapter | null {
  const hasEndpoint =
    typeof plugin?.endpoint === 'string' && plugin.endpoint.trim().length > 0;
  const hasBaseOrOverride =
    (typeof plugin?.base_url === 'string' &&
      plugin.base_url.trim().length > 0) ||
    (typeof variables.endpoint === 'string' &&
      variables.endpoint.trim().length > 0) ||
    (typeof variables.api_url === 'string' &&
      variables.api_url.trim().length > 0) ||
    (typeof variables.base_url === 'string' &&
      variables.base_url.trim().length > 0);
  if (!hasEndpoint && !hasBaseOrOverride) {
    return null;
  }

  const resolved = resolvePluginApiConfig(plugin, variables);
  const endpoint = resolved.endpoint || plugin.endpoint;
  if (hasUnresolvedAccountId(endpoint)) {
    return null;
  }
  const customHeaders = plugin.custom_headers
    ? sanitizeCustomHeaders(plugin.custom_headers)
    : undefined;

  // Exclude OAuth/Codex and native Anthropic/Responses paths so upstream handles them
  if (
    plugin.id === 'codex-oauth' ||
    plugin.id === 'anthropic' ||
    endpoint.includes('chatgpt.com') ||
    endpoint.includes('api.anthropic.com')
  ) {
    return null;
  }

  const hostPolicy = isLoopbackOrPrivateAllowedHost(endpoint);
  if (plugin.id === 'gemini') {
    const baseUrl = endpoint.includes('/models')
      ? endpoint.replace(/\/models\/.*$/, '')
      : endpoint;
    return new GeminiNativeAdapter({
      id: plugin.id,
      name: plugin.name,
      protocol: 'gemini-native',
      baseUrl,
      auth: {
        mode: 'header',
        headerName: plugin.auth?.header || 'x-goog-api-key',
        secretRef: plugin.auth?.key_env || 'GEMINI_API_KEY',
      },
      ...(customHeaders ? { customHeaders } : {}),
      ...hostPolicy,
    });
  }

  if (plugin.id === 'nvidia') {
    const baseUrl = endpoint.replace(/\/chat\/completions\/?$/, '');
    return createNvidiaAdapter({
      id: plugin.id,
      name: plugin.name,
      baseUrl,
      auth: buildAuthConfig(plugin),
      ...(customHeaders ? { customHeaders } : {}),
      ...hostPolicy,
    });
  }

  if (resolved.apiMode === 'chat_completions') {
    const chatPath = '/chat/completions';
    const baseUrl = endpoint.endsWith(chatPath)
      ? endpoint.slice(0, -chatPath.length)
      : endpoint;
    return new OpenAICompatibleAdapter({
      id: plugin.id,
      name: plugin.name,
      protocol: 'openai-compatible',
      baseUrl,
      chatPath: endpoint.endsWith(chatPath) ? chatPath : '',
      auth: buildAuthConfig(plugin),
      ...(customHeaders ? { customHeaders } : {}),
      ...hostPolicy,
    });
  }

  return null;
}

export function withGatewayRouteTurnLock<T>(
  sessionId: string,
  fn: () => Promise<T>
): Promise<T> {
  return sharedBridge.withSessionLock(sessionId, fn);
}

export function stopGatewaySession(sessionId: string): boolean {
  return sharedBridge.stop(sessionId);
}

function buildCapabilityRegistryForPlugin(
  plugin: Plugin,
  model: string
): ModelCapabilityRegistry {
  const registry = new ModelCapabilityRegistry();
  const caps = (plugin.capabilities ?? {}) as Record<string, unknown>;
  const perModel = plugin.model_capabilities?.[model];
  const modalities = Array.isArray(plugin.modalities)
    ? plugin.modalities.filter((m): m is string => typeof m === 'string')
    : undefined;
  const evaluated = evaluateAllCapabilities({
    providerId: plugin.id,
    modelId: model,
    providerModalities: modalities,
    providerCapabilities: {
      vision: typeof caps.vision === 'boolean' ? caps.vision : undefined,
      tools:
        typeof plugin.supports_tools === 'boolean'
          ? plugin.supports_tools
          : typeof caps.tools === 'boolean'
            ? caps.tools
            : undefined,
      structured_output:
        typeof plugin.supports_structured_output === 'boolean'
          ? plugin.supports_structured_output
          : undefined,
    },
    modelCapabilities: perModel
      ? {
          vision: perModel.vision,
          reasoning: perModel.reasoning,
          coding: perModel.coding,
        }
      : undefined,
    modelReasoningFlag: Boolean(plugin.model_reasoning?.[model]),
  });

  const toFlag = (cap: keyof typeof evaluated) => {
    const res = evaluated[cap];
    if (res.state === 'SUPPORTED') {
      return { supported: true, evidence: res.evidence, notes: res.notes };
    }
    if (res.state === 'UNSUPPORTED') {
      return { supported: false, evidence: 'unsupported' as const, notes: res.notes };
    }
    return undefined;
  };

  registry.registerManualModel({
    providerId: plugin.id,
    modelId: model,
    capabilities: {
      text: { supported: true, evidence: 'provider_declared' },
      streaming: { supported: true, evidence: 'provider_declared' },
      ...(toFlag('reasoning') ? { reasoning: toFlag('reasoning') } : {}),
      ...(toFlag('vision') ? { vision: toFlag('vision') } : {}),
      ...(toFlag('tools') ? { tools: toFlag('tools') } : {}),
      ...(toFlag('structured_output')
        ? { structured_output: toFlag('structured_output') }
        : {}),
      ...(toFlag('coding') ? { coding: toFlag('coding') } : {}),
    },
  });
  return registry;
}

function mapGatewayErrorToHttpStatus(err: GatewayProviderError): number {
  switch (err.details.category) {
    case 'cancelled':
      return 499;
    case 'auth':
      return err.details.status ?? 401;
    case 'invalid_request':
    case 'safety_blocked':
      return 400;
    case 'rate_limit':
    case 'quota':
      return 429;
    default:
      return 502;
  }
}

export interface TryExecuteGatewayChatInput {
  deps: GatewayRouteDependencies;
  plugin: Plugin;
  model: string;
  sessionId: string;
  userId: string;
  messages: readonly ChatMessage[];
  options?: Record<string, unknown>;
  requiredCapabilities?: readonly CapabilityName[];
  allowExternalMedia?: boolean;
  registry?: ModelCapabilityRegistry;
  extraProviderMetadata?: Record<string, unknown>;
  signal?: AbortSignal;
  assertPersistenceAllowed?: () => void;
  streamEmit?: (payload: Record<string, unknown>) => Promise<void>;
}

export type TryExecuteGatewayChatResult =
  | { handled: false }
  | {
      handled: true;
      cancelled?: boolean;
      errorStatus?: number;
      errorMessage?: string;
      assistantMessage?: ChatMessage;
    };

export async function tryExecuteGatewayChat(
  input: TryExecuteGatewayChatInput
): Promise<TryExecuteGatewayChatResult> {
  if (!input.plugin?.endpoint && !input.plugin?.base_url) {
    return { handled: false };
  }
  const ctx = await input.deps.getGatewayPluginContext(
    input.plugin,
    input.userId
  );
  const adapter = resolveGatewayAdapterForPlugin(input.plugin, ctx.variables);
  if (!adapter) {
    return { handled: false };
  }

  const secret =
    ctx.apiKey ??
    (input.plugin.auth?.key_env
      ? process.env[input.plugin.auth.key_env]
      : undefined);
  const resolveSecret = () => secret || undefined;

  const store: GatewayConversationStore = {
    getSession: (sid, uid) => input.deps.getSession(sid, uid),
    addMessage: (sid, msg, uid) =>
      input.deps.addMessage(sid, msg, uid, {
        assertPersistenceAllowed: input.assertPersistenceAllowed,
      }),
  };

  const registry =
    input.registry ??
    buildCapabilityRegistryForPlugin(input.plugin, input.model);
  const turnInput: GatewayTurnInput = {
    sessionId: input.sessionId,
    userId: input.userId,
    model: input.model,
    messages: input.messages,
    adapter,
    resolveSecret,
    temperature:
      typeof input.options?.temperature === 'number'
        ? input.options.temperature
        : undefined,
    topP:
      typeof input.options?.top_p === 'number'
        ? input.options.top_p
        : undefined,
    maxTokens:
      typeof input.options?.max_tokens === 'number'
        ? input.options.max_tokens
        : undefined,
    think: input.options?.think,
    requiredCapabilities: input.requiredCapabilities,
    allowExternalMedia: input.allowExternalMedia === true,
    registry,
    router: sharedRouter,
    extraProviderMetadata: input.extraProviderMetadata,
    signal: input.signal,
  };

  if (input.streamEmit) {
    const emit = input.streamEmit;
    let assistantMessage: ChatMessage | undefined;
    let sawError = false;
    let sawCancelled = false;
    let lastError = '';

    await sharedBridge.runWithStore(store, async () => {
      for await (const ev of sharedBridge.streamTurn(turnInput)) {
        if (ev.type === 'warning') {
          await emit({
            type: 'warning',
            compatible: ev.compatible,
            incompatibleCapabilities: ev.incompatibleCapabilities,
            warnings: ev.warnings,
            done: false,
          });
        } else if (ev.type === 'chunk') {
          await emit({
            type: 'chunk',
            content: ev.content,
            done: false,
          });
        } else if (ev.type === 'reasoning') {
          await emit({
            type: 'reasoning',
            content: ev.content,
            done: false,
          });
        } else if (ev.type === 'done') {
          assistantMessage = ev.message;
          await emit({
            type: 'done',
            ...(ev.statistics ? { statistics: ev.statistics } : {}),
          });
        } else if (ev.type === 'cancelled') {
          sawCancelled = true;
        } else if (ev.type === 'error') {
          sawError = true;
          lastError = ev.error;
          await emit({
            type: 'error',
            error: ev.error,
          });
        }
      }
    });

    return {
      handled: true,
      ...(sawCancelled ? { cancelled: true } : {}),
      ...(sawError ? { errorMessage: lastError, errorStatus: 502 } : {}),
      ...(assistantMessage ? { assistantMessage } : {}),
    };
  }

  try {
    const result = await sharedBridge.runWithStore(store, () =>
      sharedBridge.generateTurn(turnInput)
    );
    return {
      handled: true,
      assistantMessage: result.message,
    };
  } catch (error) {
    if (error instanceof GatewayProviderError) {
      if (error.details.category === 'cancelled') {
        return { handled: true, cancelled: true, errorStatus: 499 };
      }
      return {
        handled: true,
        errorStatus: mapGatewayErrorToHttpStatus(error),
        errorMessage: sanitizeErrorMessage(error.message, [
          secret || undefined,
        ]),
      };
    }
    return {
      handled: true,
      errorStatus: 502,
      errorMessage: sanitizeErrorMessage(
        error instanceof Error ? error.message : 'Provider execution error',
        [secret || undefined]
      ),
    };
  }
}
