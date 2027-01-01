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

import { fetch as undiciFetch, type Dispatcher } from 'undici';
import type { ChatMessage } from '../../types/index.js';
import {
  convertGeminiResponse,
  geminiSamplingConfig,
  geminiStreamingEndpoint,
  listGeminiModels,
  readGeminiModelListing,
  resolveGeminiThinking,
  streamGeminiResponse,
  toGeminiContents,
  toGeminiTools,
} from '../../utils/geminiProtocol.js';
import { streamOpenAICompatibleResponse } from '../../utils/pluginStreamAdapter.js';
import {
  ProviderHttpError,
  ProviderTimeoutError,
  providerRequest,
} from '../../utils/providerFetch.js';
import {
  classifyProviderError,
  GatewayProviderError,
  type DiscoveredModel,
  type NormalizedChatMessage,
  type NormalizedChatRequest,
  type NormalizedChatResponse,
  type NormalizedFinishReason,
  type NormalizedStreamEvent,
  type NormalizedToolCall,
  type NormalizedUsage,
  type ProviderAdapter,
  type ProviderAdapterConfig,
} from './contract.js';
import {
  createSsrfSafeDispatcher,
  sanitizeCustomHeaders,
  validateProviderUrl,
  validateProviderUrlResolved,
  type SsrfGuardOptions,
} from './ssrfGuard.js';

const NATIVE_FETCH = globalThis.fetch;

/**
 * Parse provider-declared capability and limit metadata from heterogeneous
 * discovery API responses (OpenAI-compatible, OpenRouter, vLLM, LiteLLM,
 * Gemini listings, and custom endpoints). Never emits "verified" status.
 */
export function extractDiscoveredCapabilities(
  raw: Record<string, unknown>,
  configFeatures?: ProviderAdapterConfig['declaredFeatures']
): {
  contextWindow?: number;
  maxOutputTokens?: number;
  capabilities: Partial<
    Record<
      import('./contract.js').CapabilityName,
      import('./contract.js').CapabilityFlag
    >
  >;
} {
  const capabilities: Partial<
    Record<
      import('./contract.js').CapabilityName,
      import('./contract.js').CapabilityFlag
    >
  > = {
    text: { supported: true, evidence: 'provider_declared' },
  };
  if (configFeatures?.streaming !== undefined) {
    capabilities.streaming = {
      supported: configFeatures.streaming,
      evidence: 'provider_declared',
      notes: 'provider_config',
    };
  }
  if (configFeatures?.vision !== undefined) {
    capabilities.vision = {
      supported: configFeatures.vision,
      evidence: configFeatures.vision ? 'provider_declared' : 'unsupported',
      notes: 'provider_config',
    };
  }
  if (configFeatures?.tools !== undefined) {
    capabilities.tools = {
      supported: configFeatures.tools,
      evidence: configFeatures.tools ? 'provider_declared' : 'unsupported',
      notes: 'provider_config',
    };
  }
  if (configFeatures?.structuredOutput !== undefined) {
    capabilities.structured_output = {
      supported: configFeatures.structuredOutput,
      evidence: configFeatures.structuredOutput
        ? 'provider_declared'
        : 'unsupported',
      notes: 'provider_config',
    };
  }

  const pickNumber = (...values: unknown[]): number | undefined => {
    for (const v of values) {
      if (typeof v === 'number' && Number.isFinite(v) && v > 0) return v;
    }
    return undefined;
  };
  const topProvider =
    raw.top_provider && typeof raw.top_provider === 'object'
      ? (raw.top_provider as Record<string, unknown>)
      : undefined;
  const arch =
    raw.architecture && typeof raw.architecture === 'object'
      ? (raw.architecture as Record<string, unknown>)
      : undefined;

  const contextWindow = pickNumber(
    raw.context_length,
    raw.context_window,
    raw.max_context_length,
    raw.input_token_limit,
    raw.inputTokenLimit,
    topProvider?.context_length
  );
  const maxOutputTokens = pickNumber(
    raw.max_output_tokens,
    raw.max_completion_tokens,
    raw.output_token_limit,
    raw.outputTokenLimit,
    topProvider?.max_completion_tokens
  );

  const asLowerStrings = (val: unknown): string[] =>
    Array.isArray(val)
      ? val
          .filter((x): x is string => typeof x === 'string')
          .map(x => x.trim().toLowerCase())
      : [];

  const inputModalities = new Set<string>([
    ...asLowerStrings(raw.input_modalities),
    ...asLowerStrings(raw.inputModalities),
    ...asLowerStrings(arch?.input_modalities),
    ...asLowerStrings(raw.modalities),
  ]);
  if (typeof arch?.modality === 'string') {
    const [inPart] = arch.modality.toLowerCase().split('->');
    for (const token of inPart.split(/[+,\s/]+/)) {
      if (token) inputModalities.add(token);
    }
  }
  const outputModalities = new Set<string>([
    ...asLowerStrings(raw.output_modalities),
    ...asLowerStrings(raw.outputModalities),
    ...asLowerStrings(arch?.output_modalities),
  ]);
  if (typeof arch?.modality === 'string' && arch.modality.includes('->')) {
    const outPart = arch.modality.toLowerCase().split('->')[1] ?? '';
    for (const token of outPart.split(/[+,\s/]+/)) {
      if (token) outputModalities.add(token);
    }
  }

  if (inputModalities.size > 0) {
    const hasVision =
      inputModalities.has('image') || inputModalities.has('vision');
    capabilities.vision = {
      supported: hasVision,
      evidence: hasVision ? 'provider_declared' : 'unsupported',
      notes: 'provider_api_discovery:input_modalities',
    };
    if (inputModalities.has('audio')) {
      capabilities.audio_in = {
        supported: true,
        evidence: 'provider_declared',
        notes: 'provider_api_discovery:input_modalities',
      };
    }
    if (inputModalities.has('video')) {
      capabilities.video_in = {
        supported: true,
        evidence: 'provider_declared',
        notes: 'provider_api_discovery:input_modalities',
      };
    }
  }
  if (outputModalities.has('audio') || outputModalities.has('tts')) {
    capabilities.audio_out = {
      supported: true,
      evidence: 'provider_declared',
      notes: 'provider_api_discovery:output_modalities',
    };
  }

  const supportedParams = asLowerStrings(raw.supported_parameters);
  if (supportedParams.length > 0) {
    if (
      supportedParams.includes('reasoning') ||
      supportedParams.includes('include_reasoning')
    ) {
      capabilities.reasoning = {
        supported: true,
        evidence: 'provider_declared',
        notes: 'provider_api_discovery:supported_parameters',
      };
    } else if (
      Array.isArray(raw.supported_parameters) &&
      raw.supported_parameters.length === 0
    ) {
      capabilities.reasoning = {
        supported: false,
        evidence: 'unsupported',
        notes: 'provider_api_discovery:supported_parameters',
      };
    }
    if (
      supportedParams.includes('tools') ||
      supportedParams.includes('tool_choice')
    ) {
      capabilities.tools = {
        supported: true,
        evidence: 'provider_declared',
        notes: 'provider_api_discovery:supported_parameters',
      };
    }
    if (
      supportedParams.includes('structured_outputs') ||
      supportedParams.includes('response_format')
    ) {
      capabilities.structured_output = {
        supported: true,
        evidence: 'provider_declared',
        notes: 'provider_api_discovery:supported_parameters',
      };
    }
  } else if (Array.isArray(raw.supported_parameters)) {
    // Explicit empty array (e.g., Gemini `thinking: false`).
    capabilities.reasoning = {
      supported: false,
      evidence: 'unsupported',
      notes: 'provider_api_discovery:supported_parameters',
    };
  }

  const capsObj =
    raw.capabilities &&
    typeof raw.capabilities === 'object' &&
    !Array.isArray(raw.capabilities)
      ? (raw.capabilities as Record<string, unknown>)
      : undefined;
  if (capsObj) {
    const applyBool = (
      cap: import('./contract.js').CapabilityName,
      ...vals: unknown[]
    ) => {
      for (const v of vals) {
        if (typeof v === 'boolean') {
          capabilities[cap] = {
            supported: v,
            evidence: v ? 'provider_declared' : 'unsupported',
            notes: 'provider_api_discovery:capabilities',
          };
          return;
        }
      }
    };
    applyBool(
      'vision',
      capsObj.vision,
      capsObj.image_input,
      capsObj.multimodal
    );
    applyBool(
      'tools',
      capsObj.tools,
      capsObj.tool_calling,
      capsObj.function_calling
    );
    applyBool(
      'structured_output',
      capsObj.structured_output,
      capsObj.structured_outputs,
      capsObj.json_mode
    );
    applyBool('reasoning', capsObj.reasoning, capsObj.thinking);
    applyBool('coding', capsObj.coding, capsObj.code);
    applyBool('streaming', capsObj.streaming, capsObj.stream);
    applyBool('audio_in', capsObj.audio_in, capsObj.audio);
    applyBool('audio_out', capsObj.audio_out, capsObj.tts);
    applyBool('video_in', capsObj.video_in, capsObj.video);
  } else if (Array.isArray(raw.capabilities)) {
    const capList = asLowerStrings(raw.capabilities);
    if (capList.includes('vision')) {
      capabilities.vision = {
        supported: true,
        evidence: 'provider_declared',
        notes: 'provider_api_discovery:capabilities',
      };
    }
    if (capList.includes('tools')) {
      capabilities.tools = {
        supported: true,
        evidence: 'provider_declared',
        notes: 'provider_api_discovery:capabilities',
      };
    }
    if (capList.includes('thinking') || capList.includes('reasoning')) {
      capabilities.reasoning = {
        supported: true,
        evidence: 'provider_declared',
        notes: 'provider_api_discovery:capabilities',
      };
    }
    if (capList.includes('audio')) {
      capabilities.audio_in = {
        supported: true,
        evidence: 'provider_declared',
        notes: 'provider_api_discovery:capabilities',
      };
    }
    if (capList.includes('video')) {
      capabilities.video_in = {
        supported: true,
        evidence: 'provider_declared',
        notes: 'provider_api_discovery:capabilities',
      };
    }
  }

  return { contextWindow, maxOutputTokens, capabilities };
}

async function ensureSafeProviderUrl(
  rawUrl: string,
  options: SsrfGuardOptions
): Promise<void> {
  validateProviderUrl(rawUrl, options);
  if (globalThis.fetch === NATIVE_FETCH) {
    await validateProviderUrlResolved(rawUrl, options);
  }
}

function normalizeFinishReason(value: unknown): NormalizedFinishReason {
  if (value === 'stop' || value === 'length' || value === 'tool_calls') {
    return value;
  }
  if (value === 'content_filter') return 'content_filter';
  return 'unknown';
}

function buildAuthHeaders(
  config: ProviderAdapterConfig,
  secret?: string
): Record<string, string> {
  const headers = sanitizeCustomHeaders(config.customHeaders);
  if (config.auth.mode === 'none') return headers;
  if (!secret) {
    throw new GatewayProviderError({
      category: 'auth',
      providerId: config.id,
      status: 401,
      retryable: false,
      modelScoped: false,
      message: `Missing credential for ${config.auth.secretRef || config.id}`,
    });
  }
  if (config.auth.mode === 'bearer') {
    headers.Authorization = `Bearer ${secret}`;
  } else if (config.auth.mode === 'header') {
    const headerName = config.auth.headerName || 'x-goog-api-key';
    headers[headerName] = secret;
  }
  return headers;
}

function toChatMessages(
  messages: readonly NormalizedChatMessage[]
): ChatMessage[] {
  return messages.map((msg, index) => ({
    id: `gw-msg-${index}`,
    role: msg.role,
    content: msg.content,
    timestamp: 0,
    ...(msg.images && msg.images.length > 0 ? { images: msg.images } : {}),
    ...(msg.toolCallId ? { tool_call_id: msg.toolCallId } : {}),
    ...(msg.toolCalls && msg.toolCalls.length > 0
      ? {
          tool_calls: msg.toolCalls.map(call => ({
            id: call.id,
            type: 'function' as const,
            function: { name: call.name, arguments: call.arguments },
          })),
        }
      : {}),
    ...(msg.providerMetadata ? { providerMetadata: msg.providerMetadata } : {}),
  }));
}

async function fetchStreamingWithClassification(options: {
  url: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
  timeoutMs: number;
  signal?: AbortSignal;
  providerId: string;
  model: string;
  knownSecrets: ReadonlyArray<string | undefined>;
  dispatcher?: Dispatcher;
}): Promise<Response> {
  const signals: AbortSignal[] = [];
  if (options.signal) signals.push(options.signal);
  const timeoutCtrl = options.timeoutMs > 0 ? new AbortController() : undefined;
  let timedOut = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  if (timeoutCtrl) {
    signals.push(timeoutCtrl.signal);
    timer = setTimeout(() => {
      timedOut = true;
      timeoutCtrl.abort();
    }, options.timeoutMs);
  }
  const combined = signals.length > 1 ? AbortSignal.any(signals) : signals[0];

  try {
    const fetchImpl =
      options.dispatcher !== undefined && globalThis.fetch === NATIVE_FETCH
        ? (undiciFetch as unknown as typeof globalThis.fetch)
        : globalThis.fetch;
    const init: RequestInit & { dispatcher?: Dispatcher } = {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...options.headers,
      },
      body: JSON.stringify(options.body),
      signal: combined,
      redirect: 'error',
    };
    if (options.dispatcher !== undefined) {
      init.dispatcher = options.dispatcher;
    }
    const resp = await fetchImpl(options.url, init);
    clearTimeout(timer);
    if (!resp.ok) {
      const text = await resp.text().catch(() => '');
      let data: unknown = text;
      try {
        if (text) data = JSON.parse(text);
      } catch {
        data = text;
      }
      const hdrs: Record<string, string> = {};
      resp.headers.forEach((v, k) => {
        hdrs[k.toLowerCase()] = v;
      });
      throw new ProviderHttpError(options.url, {
        status: resp.status,
        statusText: resp.statusText,
        headers: hdrs,
        data,
      });
    }
    return resp;
  } catch (err) {
    clearTimeout(timer);
    if (timedOut && !options.signal?.aborted) {
      throw classifyProviderError(
        new ProviderTimeoutError(options.url, options.timeoutMs),
        {
          providerId: options.providerId,
          model: options.model,
          knownSecrets: options.knownSecrets,
        }
      );
    }
    throw classifyProviderError(err, {
      providerId: options.providerId,
      model: options.model,
      knownSecrets: options.knownSecrets,
    });
  }
}

export class GeminiNativeAdapter implements ProviderAdapter {
  readonly id: string;
  readonly protocol = 'gemini-native' as const;
  private readonly config: ProviderAdapterConfig;

  constructor(config: ProviderAdapterConfig) {
    this.config = config;
    this.id = config.id;
  }

  private ssrfOptions() {
    return {
      allowInsecureHttp: this.config.allowInsecureHttp,
      allowedPrivateHosts: this.config.allowedPrivateHosts,
    };
  }

  private baseModelsEndpoint(): string {
    const trimmed = this.config.baseUrl.replace(/\/+$/, '');
    const p = this.config.discoveryPath ?? '/models';
    return `${trimmed}${p.startsWith('/') ? p : `/${p}`}`;
  }

  private generateEndpoint(model: string): string {
    const cleanBase = this.config.baseUrl.replace(/\/+$/, '');
    if (cleanBase.includes('{model}')) {
      return cleanBase.replace(/\{model\}/g, encodeURIComponent(model));
    }
    return `${cleanBase}/models/${encodeURIComponent(model)}:generateContent`;
  }

  private buildRequestBody(
    request: NormalizedChatRequest
  ): Record<string, unknown> {
    const { systemInstruction, contents } = toGeminiContents(
      toChatMessages(request.messages),
      request.model
    );
    const toolSpecs = request.tools?.map(t => ({
      name: t.name,
      ...(t.description ? { description: t.description } : {}),
      ...(t.parameters ? { parameters: t.parameters } : {}),
    }));
    const tools = toGeminiTools(toolSpecs);
    const sampling = geminiSamplingConfig(request.model, {
      temperature: request.temperature,
      topP: request.topP,
    });
    const thinking = resolveGeminiThinking(
      request.model,
      request.think,
      request.maxTokens
    );
    const generationConfig: Record<string, unknown> = {
      ...sampling,
      ...thinking,
      ...(request.structuredOutputSchema
        ? {
            responseMimeType: 'application/json',
            responseSchema: request.structuredOutputSchema,
          }
        : {}),
    };
    return {
      ...(systemInstruction ? { systemInstruction } : {}),
      contents,
      ...(tools ? { tools } : {}),
      ...(Object.keys(generationConfig).length > 0 ? { generationConfig } : {}),
    };
  }

  async discoverModels(
    resolveSecret: (ref?: string) => string | undefined,
    signal?: AbortSignal
  ): Promise<DiscoveredModel[]> {
    const secret = resolveSecret(this.config.auth.secretRef);
    try {
      const headers = buildAuthHeaders(this.config, secret);
      const ssrfOptions = this.ssrfOptions();
      const dispatcher = createSsrfSafeDispatcher(ssrfOptions);
      const endpoint = this.baseModelsEndpoint();
      await ensureSafeProviderUrl(endpoint, ssrfOptions);
      const entries = await listGeminiModels(endpoint, async pageUrl => {
        await ensureSafeProviderUrl(pageUrl, ssrfOptions);
        const response = await providerRequest({
          url: pageUrl,
          method: 'GET',
          headers,
          timeoutMs: this.config.timeoutMs ?? 30000,
          signal,
          redirect: 'error',
          dispatcher,
        });
        return response.data;
      });

      return entries.map(entry => {
        const rec = entry as unknown as Record<string, unknown>;
        const id = String(entry.id);
        const extracted = extractDiscoveredCapabilities(
          rec,
          this.config.declaredFeatures
        );
        return {
          id,
          displayName: typeof rec.name === 'string' && rec.name ? rec.name : id,
          contextWindow: extracted.contextWindow,
          maxOutputTokens: extracted.maxOutputTokens,
          capabilities: {
            ...extracted.capabilities,
            streaming: { supported: true, evidence: 'provider_declared' },
          },
          raw: rec,
        };
      });
    } catch (error) {
      throw classifyProviderError(error, {
        providerId: this.id,
        knownSecrets: [secret],
      });
    }
  }

  async chat(
    request: NormalizedChatRequest,
    resolveSecret: (ref?: string) => string | undefined
  ): Promise<NormalizedChatResponse> {
    const secret = resolveSecret(this.config.auth.secretRef);
    const startedAt = Date.now();
    try {
      const headers = buildAuthHeaders(this.config, secret);
      const ssrfOptions = this.ssrfOptions();
      const url = this.generateEndpoint(request.model);
      await ensureSafeProviderUrl(url, ssrfOptions);
      const body = this.buildRequestBody(request);
      const response = await providerRequest({
        url,
        method: 'POST',
        headers,
        json: body,
        timeoutMs: request.timeoutMs ?? this.config.timeoutMs ?? 60000,
        signal: request.signal,
        redirect: 'error',
        dispatcher: createSsrfSafeDispatcher(ssrfOptions),
      });
      const converted = convertGeminiResponse(
        (response.data ?? {}) as Record<string, unknown>,
        request.model
      );
      const choice = converted.choices[0];
      const msg = choice?.message;
      const toolCalls: NormalizedToolCall[] | undefined = msg?.tool_calls?.map(
        call => ({
          id: call.id,
          name: call.function.name,
          arguments: call.function.arguments,
        })
      );
      const usage: NormalizedUsage | undefined = converted.usage
        ? {
            promptTokens: converted.usage.prompt_tokens,
            completionTokens: converted.usage.completion_tokens,
            totalTokens: converted.usage.total_tokens,
          }
        : undefined;

      return {
        id: converted.id,
        providerId: this.id,
        model: request.model,
        content: msg?.content ?? '',
        ...(msg?.reasoning_content
          ? { reasoningContent: msg.reasoning_content }
          : {}),
        finishReason: normalizeFinishReason(choice?.finish_reason),
        ...(toolCalls && toolCalls.length > 0 ? { toolCalls } : {}),
        ...(usage ? { usage } : {}),
        ...(converted.providerMetadata
          ? { providerMetadata: converted.providerMetadata }
          : {}),
        latencyMs: Math.max(0, Date.now() - startedAt),
      };
    } catch (error) {
      throw classifyProviderError(error, {
        providerId: this.id,
        model: request.model,
        knownSecrets: [secret],
      });
    }
  }

  async *streamChat(
    request: NormalizedChatRequest,
    resolveSecret: (ref?: string) => string | undefined
  ): AsyncIterable<NormalizedStreamEvent> {
    const secret = resolveSecret(this.config.auth.secretRef);
    let headers: Record<string, string>;
    let streamUrl: string;
    const ssrfOptions = this.ssrfOptions();
    try {
      headers = buildAuthHeaders(this.config, secret);
      const endpoint = this.generateEndpoint(request.model);
      streamUrl = geminiStreamingEndpoint(endpoint);
      await ensureSafeProviderUrl(streamUrl, ssrfOptions);
    } catch (error) {
      throw classifyProviderError(error, {
        providerId: this.id,
        model: request.model,
        knownSecrets: [secret],
      });
    }

    const body = this.buildRequestBody(request);
    const response = await fetchStreamingWithClassification({
      url: streamUrl,
      headers,
      body,
      timeoutMs: request.timeoutMs ?? this.config.timeoutMs ?? 60000,
      signal: request.signal,
      providerId: this.id,
      model: request.model,
      knownSecrets: [secret],
      dispatcher: createSsrfSafeDispatcher(ssrfOptions),
    });

    let latestUsage: NormalizedUsage | undefined;
    try {
      for await (const chunk of streamGeminiResponse(response, request.model)) {
        if (chunk.type === 'content') {
          yield { type: 'text', delta: chunk.content };
        } else if (chunk.type === 'reasoning') {
          yield { type: 'reasoning', delta: chunk.content };
        } else if (chunk.type === 'tool_call') {
          yield { type: 'tool_call', call: chunk.toolCall };
        } else if (chunk.type === 'usage' && chunk.usage) {
          latestUsage = chunk.usage;
          yield { type: 'usage', usage: chunk.usage };
        } else if (chunk.type === 'done') {
          yield {
            type: 'done',
            finishReason: normalizeFinishReason(chunk.doneReason ?? 'stop'),
            ...(latestUsage ? { usage: latestUsage } : {}),
            ...(chunk.providerMetadata
              ? { providerMetadata: chunk.providerMetadata }
              : {}),
          };
        }
      }
    } catch (error) {
      throw classifyProviderError(error, {
        providerId: this.id,
        model: request.model,
        knownSecrets: [secret],
      });
    }
  }
}

export class OpenAICompatibleAdapter implements ProviderAdapter {
  readonly id: string;
  readonly protocol: 'nvidia-nim' | 'openai-compatible';
  private readonly config: ProviderAdapterConfig;

  constructor(config: ProviderAdapterConfig) {
    this.config = config;
    this.id = config.id;
    this.protocol =
      config.protocol === 'nvidia-nim' ? 'nvidia-nim' : 'openai-compatible';
  }

  private ssrfOptions() {
    return {
      allowInsecureHttp: this.config.allowInsecureHttp,
      allowedPrivateHosts: this.config.allowedPrivateHosts,
    };
  }

  private chatEndpoint(): string {
    const trimmed = this.config.baseUrl.replace(/\/+$/, '');
    const p = this.config.chatPath ?? '/chat/completions';
    if (trimmed.endsWith(p)) return trimmed;
    return `${trimmed}${p.startsWith('/') ? p : `/${p}`}`;
  }

  private modelsEndpoint(): string | null {
    if (this.config.discoveryPath === null) return null;
    const trimmed = this.config.baseUrl.replace(/\/+$/, '');
    const p = this.config.discoveryPath ?? '/models';
    return `${trimmed}${p.startsWith('/') ? p : `/${p}`}`;
  }

  private buildBody(
    request: NormalizedChatRequest,
    stream: boolean
  ): Record<string, unknown> {
    const messages = request.messages.map(msg => {
      if (msg.role === 'user' && msg.images && msg.images.length > 0) {
        const parts: Array<Record<string, unknown>> = [];
        if (msg.content) parts.push({ type: 'text', text: msg.content });
        for (const image of msg.images) {
          parts.push({ type: 'image_url', image_url: { url: image } });
        }
        return { role: 'user', content: parts };
      }
      const out: Record<string, unknown> = {
        role: msg.role,
        content: msg.content,
      };
      if (msg.role === 'tool' && msg.toolCallId) {
        out.tool_call_id = msg.toolCallId;
      }
      if (msg.role === 'assistant' && msg.toolCalls?.length) {
        out.tool_calls = msg.toolCalls.map(call => ({
          id: call.id,
          type: 'function',
          function: { name: call.name, arguments: call.arguments },
        }));
      }
      return out;
    });

    const body: Record<string, unknown> = {
      model: request.model,
      messages,
      stream,
    };
    if (request.temperature !== undefined) {
      body.temperature = request.temperature;
    }
    if (request.topP !== undefined) body.top_p = request.topP;
    if (request.maxTokens !== undefined) body.max_tokens = request.maxTokens;
    if (request.tools && request.tools.length > 0) {
      body.tools = request.tools.map(tool => ({
        type: 'function',
        function: {
          name: tool.name,
          ...(tool.description ? { description: tool.description } : {}),
          parameters: tool.parameters ?? { type: 'object', properties: {} },
        },
      }));
    }
    if (request.structuredOutputSchema) {
      body.response_format = {
        type: 'json_schema',
        json_schema: {
          name: 'structured_output',
          schema: request.structuredOutputSchema,
          strict: true,
        },
      };
    }
    if (stream) {
      body.stream_options = { include_usage: true };
    }
    return body;
  }

  async discoverModels(
    resolveSecret: (ref?: string) => string | undefined,
    signal?: AbortSignal
  ): Promise<DiscoveredModel[]> {
    const endpoint = this.modelsEndpoint();
    if (!endpoint) {
      return (this.config.staticModels ?? []).map(id => ({
        id,
        displayName: id,
        capabilities: {
          text: { supported: true, evidence: 'provider_declared' },
        },
      }));
    }
    const secret = resolveSecret(this.config.auth.secretRef);
    try {
      const headers = buildAuthHeaders(this.config, secret);
      const ssrfOptions = this.ssrfOptions();
      await ensureSafeProviderUrl(endpoint, ssrfOptions);
      const response = await providerRequest({
        url: endpoint,
        method: 'GET',
        headers,
        timeoutMs: this.config.timeoutMs ?? 30000,
        signal,
        redirect: 'error',
        dispatcher: createSsrfSafeDispatcher(ssrfOptions),
      });
      const dataObj = response.data as
        | { data?: unknown[]; models?: unknown[]; result?: unknown[] }
        | unknown[]
        | undefined;
      const rawList = Array.isArray((dataObj as { data?: unknown[] })?.data)
        ? ((dataObj as { data: unknown[] }).data ?? [])
        : Array.isArray((dataObj as { models?: unknown[] })?.models)
          ? ((dataObj as { models: unknown[] }).models ?? [])
          : Array.isArray((dataObj as { result?: unknown[] })?.result)
            ? ((dataObj as { result: unknown[] }).result ?? [])
            : Array.isArray(dataObj)
              ? dataObj
              : [];
      const models: DiscoveredModel[] = [];
      const seen = new Set<string>();
      for (const item of rawList) {
        if (typeof item === 'string' && item.trim()) {
          const id = item.trim();
          if (seen.has(id)) continue;
          seen.add(id);
          models.push({
            id,
            displayName: id,
            capabilities: {
              text: { supported: true, evidence: 'provider_declared' },
            },
          });
          continue;
        }
        if (!item || typeof item !== 'object') continue;
        const rec = item as Record<string, unknown>;
        const rawId =
          typeof rec.id === 'string' && rec.id.trim()
            ? rec.id.trim()
            : typeof rec.name === 'string' && rec.name.trim()
              ? rec.name.trim().replace(/^models\//, '')
              : '';
        if (!rawId || seen.has(rawId)) continue;
        seen.add(rawId);
        const extracted = extractDiscoveredCapabilities(
          rec,
          this.config.declaredFeatures
        );
        models.push({
          id: rawId,
          displayName:
            typeof rec.displayName === 'string' && rec.displayName
              ? rec.displayName
              : typeof rec.name === 'string' && rec.name
                ? rec.name
                : rawId,
          contextWindow: extracted.contextWindow,
          maxOutputTokens: extracted.maxOutputTokens,
          capabilities: extracted.capabilities,
          raw: rec,
        });
      }
      return models;
    } catch (error) {
      throw classifyProviderError(error, {
        providerId: this.id,
        knownSecrets: [secret],
      });
    }
  }

  async chat(
    request: NormalizedChatRequest,
    resolveSecret: (ref?: string) => string | undefined
  ): Promise<NormalizedChatResponse> {
    const secret = resolveSecret(this.config.auth.secretRef);
    const startedAt = Date.now();
    try {
      const headers = buildAuthHeaders(this.config, secret);
      const ssrfOptions = this.ssrfOptions();
      const url = this.chatEndpoint();
      await ensureSafeProviderUrl(url, ssrfOptions);
      const response = await providerRequest({
        url,
        method: 'POST',
        headers,
        json: this.buildBody(request, false),
        timeoutMs: request.timeoutMs ?? this.config.timeoutMs ?? 60000,
        signal: request.signal,
        redirect: 'error',
        dispatcher: createSsrfSafeDispatcher(ssrfOptions),
      });
      const data = (response.data || {}) as Record<string, unknown>;
      const choices = Array.isArray(data.choices) ? data.choices : [];
      const first = (choices[0] ?? {}) as Record<string, unknown>;
      const message = (first.message ?? {}) as Record<string, unknown>;
      const rawToolCalls = Array.isArray(message.tool_calls)
        ? message.tool_calls
        : [];
      const toolCalls: NormalizedToolCall[] = rawToolCalls
        .map((tc): NormalizedToolCall | null => {
          if (!tc || typeof tc !== 'object') return null;
          const rec = tc as Record<string, unknown>;
          const fn = (rec.function ?? {}) as Record<string, unknown>;
          if (typeof fn.name !== 'string') return null;
          return {
            id: typeof rec.id === 'string' ? rec.id : 'call-0',
            name: fn.name,
            arguments:
              typeof fn.arguments === 'string'
                ? fn.arguments
                : JSON.stringify(fn.arguments ?? {}),
          };
        })
        .filter((item): item is NormalizedToolCall => item !== null);

      const rawUsage =
        data.usage && typeof data.usage === 'object'
          ? (data.usage as Record<string, unknown>)
          : undefined;
      const usage: NormalizedUsage | undefined = rawUsage
        ? {
            promptTokens:
              typeof rawUsage.prompt_tokens === 'number'
                ? rawUsage.prompt_tokens
                : undefined,
            completionTokens:
              typeof rawUsage.completion_tokens === 'number'
                ? rawUsage.completion_tokens
                : undefined,
            totalTokens:
              typeof rawUsage.total_tokens === 'number'
                ? rawUsage.total_tokens
                : undefined,
          }
        : undefined;

      const reasoningContent =
        typeof message.reasoning_content === 'string'
          ? message.reasoning_content
          : typeof message.reasoning === 'string'
            ? message.reasoning
            : undefined;

      return {
        id: typeof data.id === 'string' ? data.id : `chatcmpl-${Date.now()}`,
        providerId: this.id,
        model: request.model,
        content: typeof message.content === 'string' ? message.content : '',
        ...(reasoningContent ? { reasoningContent } : {}),
        finishReason: normalizeFinishReason(first.finish_reason),
        ...(toolCalls.length > 0 ? { toolCalls } : {}),
        ...(usage ? { usage } : {}),
        latencyMs: Math.max(0, Date.now() - startedAt),
      };
    } catch (error) {
      throw classifyProviderError(error, {
        providerId: this.id,
        model: request.model,
        knownSecrets: [secret],
      });
    }
  }

  async *streamChat(
    request: NormalizedChatRequest,
    resolveSecret: (ref?: string) => string | undefined
  ): AsyncIterable<NormalizedStreamEvent> {
    const secret = resolveSecret(this.config.auth.secretRef);
    let headers: Record<string, string>;
    let url: string;
    const ssrfOptions = this.ssrfOptions();
    try {
      headers = buildAuthHeaders(this.config, secret);
      url = this.chatEndpoint();
      await ensureSafeProviderUrl(url, ssrfOptions);
    } catch (error) {
      throw classifyProviderError(error, {
        providerId: this.id,
        model: request.model,
        knownSecrets: [secret],
      });
    }

    const response = await fetchStreamingWithClassification({
      url,
      headers,
      body: this.buildBody(request, true),
      timeoutMs: request.timeoutMs ?? this.config.timeoutMs ?? 60000,
      signal: request.signal,
      providerId: this.id,
      model: request.model,
      knownSecrets: [secret],
      dispatcher: createSsrfSafeDispatcher(ssrfOptions),
    });

    let latestUsage: NormalizedUsage | undefined;
    try {
      for await (const chunk of streamOpenAICompatibleResponse(response)) {
        if (chunk.type === 'content') {
          yield { type: 'text', delta: chunk.content };
        } else if (chunk.type === 'reasoning') {
          yield { type: 'reasoning', delta: chunk.content };
        } else if (chunk.type === 'tool_call') {
          yield { type: 'tool_call', call: chunk.toolCall };
        } else if (chunk.type === 'usage' && chunk.usage) {
          latestUsage = chunk.usage;
          yield { type: 'usage', usage: chunk.usage };
        } else if (chunk.type === 'done') {
          yield {
            type: 'done',
            finishReason: normalizeFinishReason(chunk.doneReason ?? 'stop'),
            ...(latestUsage ? { usage: latestUsage } : {}),
            ...(chunk.providerMetadata
              ? { providerMetadata: chunk.providerMetadata }
              : {}),
          };
        }
      }
    } catch (error) {
      throw classifyProviderError(error, {
        providerId: this.id,
        model: request.model,
        knownSecrets: [secret],
      });
    }
  }
}

export function createNvidiaAdapter(
  overrides: Partial<ProviderAdapterConfig> = {}
): OpenAICompatibleAdapter {
  const config: ProviderAdapterConfig = {
    id: overrides.id ?? 'nvidia',
    name: overrides.name ?? 'NVIDIA NIM',
    protocol: 'nvidia-nim',
    baseUrl: overrides.baseUrl ?? 'https://integrate.api.nvidia.com/v1',
    auth: overrides.auth ?? {
      mode: 'bearer',
      secretRef: 'NVIDIA_API_KEY',
    },
    timeoutMs: overrides.timeoutMs,
    discoveryPath: overrides.discoveryPath,
    chatPath: overrides.chatPath,
    customHeaders: overrides.customHeaders,
    allowInsecureHttp: overrides.allowInsecureHttp,
    allowedPrivateHosts: overrides.allowedPrivateHosts,
    declaredFeatures: overrides.declaredFeatures,
    staticModels: overrides.staticModels ?? [
      'meta/llama-3.3-70b-instruct',
      'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning',
      'deepseek-ai/deepseek-r1',
    ],
  };
  return new OpenAICompatibleAdapter(config);
}

export function createProviderAdapter(
  config: ProviderAdapterConfig
): ProviderAdapter {
  if (config.protocol === 'gemini-native') {
    return new GeminiNativeAdapter(config);
  }
  if (config.protocol === 'nvidia-nim') {
    return createNvidiaAdapter(config);
  }
  return new OpenAICompatibleAdapter(config);
}

export { readGeminiModelListing };
