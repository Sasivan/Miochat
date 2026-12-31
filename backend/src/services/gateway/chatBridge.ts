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

import { AsyncLocalStorage } from 'node:async_hooks';
import type { ChatMessage, ChatSession } from '../../types/index.js';
import {
  classifyProviderError,
  sanitizeErrorMessage,
  type CapabilityName,
  type NormalizedChatMessage,
  type NormalizedChatResponse,
  type NormalizedToolCall,
  type NormalizedUsage,
  type ProviderAdapter,
} from './contract.js';
import { ModelCapabilityRegistry } from './capabilityRegistry.js';
import { ExplainableRouter, type RoutingDecision } from './router.js';

export interface GatewayConversationStore {
  getSession(sessionId: string, userId: string): Promise<ChatSession | null>;
  addMessage(
    sessionId: string,
    message: Omit<ChatMessage, 'id' | 'timestamp'>,
    userId: string
  ): Promise<ChatMessage | null>;
}

export type GatewayChatStreamEvent =
  | {
      type: 'warning';
      compatible: boolean;
      incompatibleCapabilities: CapabilityName[];
      warnings: string[];
      done: false;
    }
  | { type: 'chunk'; content: string; done: false }
  | { type: 'reasoning'; content: string; done: false }
  | { type: 'tool_call'; call: NormalizedToolCall; done: false }
  | {
      type: 'done';
      statistics?: Record<string, unknown>;
      message?: ChatMessage;
      providerMetadata?: Record<string, unknown>;
    }
  | { type: 'cancelled'; done: true }
  | { type: 'error'; error: string; done: true };

export interface GatewayTurnInput {
  sessionId: string;
  userId: string;
  model: string;
  messages: readonly ChatMessage[];
  adapter: ProviderAdapter;
  resolveSecret: (ref?: string) => string | undefined;
  temperature?: number;
  topP?: number;
  maxTokens?: number;
  think?: unknown;
  requiredCapabilities?: readonly CapabilityName[];
  allowExternalMedia?: boolean;
  registry?: ModelCapabilityRegistry;
  router?: ExplainableRouter;
  persistAssistantMessage?: boolean;
  signal?: AbortSignal;
  extraProviderMetadata?: Record<string, unknown>;
}

function hasMessageImages(messages: readonly ChatMessage[]): boolean {
  return messages.some(
    msg => Array.isArray(msg.images) && msg.images.length > 0
  );
}

function toNormalizedMessages(
  messages: readonly ChatMessage[],
  allowExternalMedia: boolean
): NormalizedChatMessage[] {
  return messages.map(msg => ({
    role: msg.role,
    content: msg.content,
    ...(allowExternalMedia && msg.images && msg.images.length > 0
      ? { images: [...msg.images] }
      : {}),
    ...(msg.tool_call_id ? { toolCallId: msg.tool_call_id } : {}),
    ...(msg.tool_calls && msg.tool_calls.length > 0
      ? {
          toolCalls: msg.tool_calls.map(tc => ({
            id: tc.id,
            name: tc.function.name,
            arguments: tc.function.arguments,
          })),
        }
      : {}),
    ...(msg.providerMetadata ? { providerMetadata: msg.providerMetadata } : {}),
  }));
}

function formatToolCallsForText(calls: readonly NormalizedToolCall[]): string {
  if (calls.length === 0) return '';
  return calls
    .map(call => `[tool_call:${call.name}(${call.arguments || '{}'})]`)
    .join('\n');
}

export class GatewayChatBridge {
  private readonly storeContext =
    new AsyncLocalStorage<GatewayConversationStore>();
  private readonly inFlight = new Map<string, AbortController>();
  private readonly sessionLocks = new Map<string, Promise<void>>();
  private readonly defaultStore?: GatewayConversationStore;

  constructor(defaultStore?: GatewayConversationStore) {
    this.defaultStore = defaultStore;
  }

  runWithStore<T>(
    store: GatewayConversationStore,
    fn: () => Promise<T>
  ): Promise<T> {
    return this.storeContext.run(store, fn);
  }

  private resolveStore(): GatewayConversationStore | undefined {
    return this.storeContext.getStore() ?? this.defaultStore;
  }

  withSessionLock<T>(sessionId: string, fn: () => Promise<T>): Promise<T> {
    const previous = this.sessionLocks.get(sessionId) ?? Promise.resolve();
    let release!: () => void;
    const gate = new Promise<void>(resolve => {
      release = resolve;
    });
    const nextChain = previous.then(() => gate);
    this.sessionLocks.set(sessionId, nextChain);
    return previous
      .then(() => fn())
      .finally(() => {
        release();
        if (this.sessionLocks.get(sessionId) === nextChain) {
          this.sessionLocks.delete(sessionId);
        }
      });
  }

  stop(sessionId: string): boolean {
    const ctrl = this.inFlight.get(sessionId);
    if (!ctrl) return false;
    ctrl.abort(new Error('Chat generation stopped'));
    return true;
  }

  private checkManualCompatibility(
    input: GatewayTurnInput
  ): RoutingDecision | null {
    if (
      !input.router ||
      !input.registry ||
      !input.requiredCapabilities?.length
    ) {
      return null;
    }
    const decision = input.router.route(input.registry, {
      mode: 'manual',
      selectedModelKey: `${input.adapter.id}:${input.model}`,
      requiredCapabilities: input.requiredCapabilities,
    });
    return decision;
  }

  async generateTurn(input: GatewayTurnInput): Promise<{
    response: NormalizedChatResponse;
    message?: ChatMessage;
    compatibility?: RoutingDecision | null;
  }> {
    const controller = new AbortController();
    const onExternalAbort = () => controller.abort(input.signal?.reason);
    if (input.signal) {
      if (input.signal.aborted) controller.abort(input.signal.reason);
      else
        input.signal.addEventListener('abort', onExternalAbort, { once: true });
    }
    this.inFlight.set(input.sessionId, controller);

    try {
      const compatibility = this.checkManualCompatibility(input);
      const allowMedia = input.allowExternalMedia === true;
      const secret = input.resolveSecret(undefined);

      const response = await input.adapter.chat(
        {
          providerId: input.adapter.id,
          model: input.model,
          messages: toNormalizedMessages(input.messages, allowMedia),
          temperature: input.temperature,
          topP: input.topP,
          maxTokens: input.maxTokens,
          think: input.think,
          stream: false,
          signal: controller.signal,
        },
        ref => input.resolveSecret(ref) ?? secret
      );

      if (controller.signal.aborted) {
        throw classifyProviderError(
          new DOMException('Cancelled', 'AbortError'),
          {
            providerId: input.adapter.id,
            model: input.model,
          }
        );
      }

      const store = this.resolveStore();
      let savedMessage: ChatMessage | undefined;
      if (store && input.persistAssistantMessage !== false) {
        const providerMetadata: Record<string, unknown> = {
          ...(response.providerMetadata ?? {}),
          providerId: input.adapter.id,
          ...(response.usage ? { usage: response.usage } : {}),
          ...(compatibility && !compatibility.compatible
            ? { compatibilityWarnings: compatibility.warnings }
            : {}),
          ...(input.extraProviderMetadata ?? {}),
        };
        const created = await store.addMessage(
          input.sessionId,
          {
            role: 'assistant',
            content: response.content,
            thinking: response.reasoningContent,
            model: input.model,
            providerMetadata,
            ...(response.usage
              ? {
                  statistics: {
                    prompt_eval_count: response.usage.promptTokens,
                    eval_count: response.usage.completionTokens,
                    model: input.model,
                  },
                }
              : {}),
          },
          input.userId
        );
        if (created) savedMessage = created;
      }

      return { response, message: savedMessage, compatibility };
    } finally {
      if (this.inFlight.get(input.sessionId) === controller) {
        this.inFlight.delete(input.sessionId);
      }
      input.signal?.removeEventListener('abort', onExternalAbort);
    }
  }

  async *streamTurn(
    input: GatewayTurnInput
  ): AsyncGenerator<GatewayChatStreamEvent, void, unknown> {
    const controller = new AbortController();
    const onExternalAbort = () => controller.abort(input.signal?.reason);
    if (input.signal) {
      if (input.signal.aborted) controller.abort(input.signal.reason);
      else
        input.signal.addEventListener('abort', onExternalAbort, { once: true });
    }
    this.inFlight.set(input.sessionId, controller);

    const resolvedSecrets: string[] = [];
    const resolveTrackedSecret = (ref?: string): string | undefined => {
      const value = input.resolveSecret(ref);
      if (value) resolvedSecrets.push(value);
      return value;
    };

    try {
      if (controller.signal.aborted) {
        yield { type: 'cancelled', done: true };
        return;
      }

      const compatibility = this.checkManualCompatibility(input);
      if (compatibility && !compatibility.compatible) {
        yield {
          type: 'warning',
          compatible: false,
          incompatibleCapabilities: compatibility.incompatibleCapabilities,
          warnings: compatibility.warnings,
          done: false,
        };
      }

      const allowMedia = input.allowExternalMedia === true;
      if (hasMessageImages(input.messages) && !allowMedia) {
        yield {
          type: 'warning',
          compatible: false,
          incompatibleCapabilities: ['vision'],
          warnings: [
            'Image attachments were not sent to this external provider because external media forwarding is disabled. Enable media forwarding or switch to a local vision-capable model.',
          ],
          done: false,
        };
      }
      let fullContent = '';
      let fullReasoning = '';
      let usage: NormalizedUsage | undefined;
      let providerMetadata: Record<string, unknown> | undefined;
      const toolCalls: NormalizedToolCall[] = [];
      let emittedDone = false;

      for await (const ev of input.adapter.streamChat(
        {
          providerId: input.adapter.id,
          model: input.model,
          messages: toNormalizedMessages(input.messages, allowMedia),
          temperature: input.temperature,
          topP: input.topP,
          maxTokens: input.maxTokens,
          think: input.think,
          stream: true,
          signal: controller.signal,
        },
        resolveTrackedSecret
      )) {
        if (controller.signal.aborted) {
          yield { type: 'cancelled', done: true };
          return;
        }
        if (ev.type === 'text' && ev.delta) {
          fullContent += ev.delta;
          yield { type: 'chunk', content: ev.delta, done: false };
        } else if (ev.type === 'reasoning' && ev.delta) {
          fullReasoning += ev.delta;
          yield { type: 'reasoning', content: ev.delta, done: false };
        } else if (ev.type === 'tool_call') {
          toolCalls.push(ev.call);
          const rendered = formatToolCallsForText([ev.call]);
          if (rendered) {
            fullContent += rendered;
            yield { type: 'chunk', content: rendered, done: false };
          }
          yield { type: 'tool_call', call: ev.call, done: false };
        } else if (ev.type === 'usage') {
          usage = { ...usage, ...ev.usage };
        } else if (ev.type === 'done') {
          if (controller.signal.aborted) {
            yield { type: 'cancelled', done: true };
            return;
          }
          if (ev.usage) usage = { ...usage, ...ev.usage };
          if (ev.providerMetadata) {
            providerMetadata = {
              ...(providerMetadata ?? {}),
              ...ev.providerMetadata,
            };
          }
          break;
        }
      }

      if (controller.signal.aborted) {
        yield { type: 'cancelled', done: true };
        return;
      }

      const combinedMetadata: Record<string, unknown> = {
        ...(providerMetadata ?? {}),
        providerId: input.adapter.id,
        ...(usage ? { usage } : {}),
        ...(compatibility && !compatibility.compatible
          ? { compatibilityWarnings: compatibility.warnings }
          : {}),
        ...(input.extraProviderMetadata ?? {}),
      };

      const statistics =
        usage?.promptTokens !== undefined ||
        usage?.completionTokens !== undefined
          ? {
              ...(usage.promptTokens !== undefined
                ? { prompt_eval_count: usage.promptTokens }
                : {}),
              ...(usage.completionTokens !== undefined
                ? { eval_count: usage.completionTokens }
                : {}),
              model: input.model,
            }
          : undefined;

      const store = this.resolveStore();
      let savedMessage: ChatMessage | undefined;
      if (
        store &&
        input.persistAssistantMessage !== false &&
        (fullContent || fullReasoning || toolCalls.length > 0)
      ) {
        const created = await store.addMessage(
          input.sessionId,
          {
            role: 'assistant',
            content: fullContent,
            thinking: fullReasoning || undefined,
            model: input.model,
            providerMetadata: combinedMetadata,
            ...(statistics ? { statistics } : {}),
          },
          input.userId
        );
        if (created) savedMessage = created;
      }

      if (!emittedDone) {
        emittedDone = true;
        yield {
          type: 'done',
          ...(statistics ? { statistics } : {}),
          ...(savedMessage ? { message: savedMessage } : {}),
          providerMetadata: combinedMetadata,
        };
      }
    } catch (err) {
      if (controller.signal.aborted) {
        yield { type: 'cancelled', done: true };
        return;
      }
      const classified = classifyProviderError(err, {
        providerId: input.adapter.id,
        model: input.model,
        knownSecrets: resolvedSecrets,
      });
      if (classified.details.category === 'cancelled') {
        yield { type: 'cancelled', done: true };
        return;
      }
      yield {
        type: 'error',
        error: sanitizeErrorMessage(classified.message, resolvedSecrets),
        done: true,
      };
    } finally {
      if (this.inFlight.get(input.sessionId) === controller) {
        this.inFlight.delete(input.sessionId);
      }
      input.signal?.removeEventListener('abort', onExternalAbort);
    }
  }
}
