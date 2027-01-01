/*
 * Libre WebUI
 * Copyright (C) 2025 Kroonen AI, Inc.
 * Licensed under the Apache License, Version 2.0 (the "License");
 */

import { userModel } from '../models/userModel.js';
import { getDurableEventGateway } from '../platform/events/index.js';
import { getDurableJobRuntime } from '../platform/jobs/durableJobRuntime.js';
import { durableEventId } from '../platform/jobs/durableEventIdentity.js';
import type { DurableJobExecutionContext } from '../platform/jobs/embeddedDurableJobWorker.js';
import { DurableJobExecutionError } from '../platform/jobs/durableJobTypes.js';
import { CHAT_GENERATE_JOB_TYPE } from '../platform/jobs/domainJobContracts.js';
import type {
  ChatMessage,
  GenerationOptions,
  OllamaChatMessage,
  OllamaChatResponse,
} from '../types/index.js';
import {
  buildChatDocumentContext,
  EMPTY_CHAT_DOCUMENT_CONTEXT,
} from '../utils/chatDocumentContext.js';
import { extractStatistics } from '../utils/generationUtils.js';
import { formatPluginStreamToolCalls } from '../utils/pluginStreaming.js';
import { createChatStreamCoalescer } from '../utils/chatStreamCoalescer.js';
import agentCliService from './agentCliService.js';
import chatGenerationService from './chatGenerationService.js';
import { ChatRequestService } from './chatRequestService.js';
import { getDecisionService, isDecisionChatModel } from './decisionService.js';
import type { AuthzActor } from './authorizationService.js';
import {
  runPluginToolLoop,
  type ToolLoopEventSink,
} from './chatToolRuntimeService.js';
import { createToolRoundStarter } from './toolRoundStarter.js';
import {
  actorCanUseTools,
  buildToolCatalog,
  intersectToolSelection,
  sanitizeRequestedToolSelection,
  type RequestedToolSelection,
  type ToolCatalog,
} from './toolGatewayService.js';
import { assertDurableChatCompletionEvent } from './durableChatCompletion.js';
import chatService from './chatService.js';
import { personaService } from './personaService.js';
import preferencesService from './preferencesService.js';
import ollamaService from './ollamaService.js';
import pluginService from './pluginService.js';
import {
  buildWebSearchEnhancedContent,
  isWebSearchAvailable,
  userCanUseWebSearch,
} from './webSearchService.js';
import { runPlannedWebSearch } from './webSearchPlanService.js';
import {
  classifyProviderError,
  GatewayProviderError,
  type CapabilityName,
  type ProviderErrorCategory,
} from './gateway/contract.js';
import { buildDeploymentKey } from './gateway/deploymentKey.js';
import { defaultSupervisorService } from './gateway/supervisor.js';
import { defaultUnifiedOrchestrator } from './gateway/unifiedLifecycle.js';
import {
  checkDirectModelCompatibility,
  resolveAutoModelForChatTurn,
} from './gateway/fusionBridge.js';
import {
  buildWorkspaceSystemPrompt,
  getSessionWorkspaceSnapshot,
  resolveOrCreateWorkspaceForSession,
  type ChatWorkspaceSnapshot,
} from './chatWorkIntegrationService.js';
import workTaskService from './workTaskService.js';

export interface DurableChatGenerationInput {
  sessionId: string;
  actorUserId: string;
  userMessageId: string;
  assistantMessageId: string;
  message: string;
  hasImages: boolean;
  options: Record<string, unknown>;
  webSearch: boolean;
  tools: boolean;
  toolSelection?: RequestedToolSelection;
  regenerate: boolean;
  originalMessageId?: string;
  modelOverride?: {
    model: string;
    providerType?: string | null;
    providerId?: string | null;
  };
  compare?: boolean;
  executionMode?: 'direct' | 'auto' | 'chat';
  allowExternalMedia?: boolean;
  workspaceEnabled?: boolean;
}

const requestService = new ChatRequestService({
  chatGenerationService,
  personaService,
  preferencesService,
  isDecisionModel: isDecisionChatModel,
});

/**
 * A completion event has to fit the durable payload ceiling, and a long reply
 * with reasoning does not. The message itself is persisted in the same
 * transaction, so an oversized event drops the bulky fields and marks itself
 * truncated; a client that was not streaming reloads the session instead of
 * reading them off the event.
 */
const boundCompletionPayload = (value: {
  type: 'done';
  messageId: string;
  content: string;
  thinking?: string;
  statistics?: unknown;
  providerMetadata?: unknown;
}): Record<string, unknown> => {
  const BUDGET_BYTES = 48 * 1024;
  const size = (candidate: unknown): number =>
    Buffer.byteLength(JSON.stringify(candidate), 'utf8');
  if (size(value) <= BUDGET_BYTES) return value;

  // The payload must hold JSON values only, so bulky fields are removed
  // rather than blanked with undefined.
  const withoutThinking: Record<string, unknown> = {
    ...value,
    truncated: true,
  };
  delete withoutThinking.thinking;
  if (size(withoutThinking) <= BUDGET_BYTES) return withoutThinking;

  return { ...withoutThinking, content: '' };
};

/**
 * Split text into pieces that each fit a byte budget, never cutting a
 * character in half. A provider is free to emit one enormous delta, and a
 * single event that exceeds the durable payload ceiling would fail the whole
 * generation.
 */
const sliceByBytes = (text: string, maxBytes: number): string[] => {
  if (Buffer.byteLength(text, 'utf8') <= maxBytes) return text ? [text] : [];
  const pieces: string[] = [];
  let current = '';
  let currentBytes = 0;
  for (const character of text) {
    const width = Buffer.byteLength(character, 'utf8');
    if (currentBytes + width > maxBytes) {
      pieces.push(current);
      current = '';
      currentBytes = 0;
    }
    current += character;
    currentBytes += width;
  }
  if (current) pieces.push(current);
  return pieces;
};

const toSafeJobCode = (raw: string): string => {
  const normalized = raw
    .toLowerCase()
    .replace(/[^a-z0-9.-]+/g, '-')
    .replace(/^[^a-z]+/, '')
    .replace(/-+$/, '')
    .slice(0, 64);
  return normalized || 'provider-error';
};

const streamId = (sessionId: string): string => `chat:${sessionId}`;

const append = async (
  input: DurableChatGenerationInput,
  eventType: string,
  payload: Record<string, unknown>,
  occurrenceId: string
): Promise<void> => {
  await getDurableEventGateway().append({
    eventId: durableEventId(
      'chat',
      input.sessionId,
      input.assistantMessageId,
      occurrenceId
    ),
    streamId: streamId(input.sessionId),
    eventType,
    subjectId: input.assistantMessageId,
    actorUserId: input.actorUserId,
    payload: { mode: 'encrypted', value: payload },
  });
};

const emitProgress = async (
  input: DurableChatGenerationInput,
  phase:
    | 'queued'
    | 'inspecting_attachments'
    | 'selecting_model'
    | 'executing'
    | 'streaming',
  summary: string,
  occurrenceId: string,
  extra?: Record<string, unknown>
): Promise<void> => {
  try {
    await append(
      input,
      'chat.progress.v1',
      {
        type: 'progress',
        messageId: input.assistantMessageId,
        phase,
        summary,
        at: new Date().toISOString(),
        ...(extra ?? {}),
      },
      `progress:${occurrenceId}`
    );
  } catch {
    // Progress frames are non-fatal telemetry for the live turn UX.
  }
};

const completionAlreadyPublished = async (
  input: DurableChatGenerationInput
): Promise<boolean> => {
  const expectedEventId = durableEventId(
    'chat',
    input.sessionId,
    input.assistantMessageId,
    'done'
  );
  const event = await getDurableJobRuntime().service.getEvent(expectedEventId);
  if (!event) return false;
  assertDurableChatCompletionEvent(event, {
    eventId: expectedEventId,
    sessionId: input.sessionId,
    assistantMessageId: input.assistantMessageId,
    actorUserId: input.actorUserId,
  });
  return true;
};

interface GeneratedAssistant {
  response: OllamaChatResponse;
  content: string;
  thinking?: string;
}

interface DurableToolContext {
  actor: AuthzActor;
  catalog: ToolCatalog;
  /** Profile-bound skills; they carry their own approval demands. */
  skillIds?: readonly string[];
  maxRounds?: number;
}

const injectWorkspacePromptIntoMessages = (
  ollamaMessages: OllamaChatMessage[],
  pluginMessages: ChatMessage[],
  workspacePrompt: string
): void => {
  const trimmed = workspacePrompt.trim();
  if (!trimmed) return;
  if (ollamaMessages[0]?.role === 'system') {
    ollamaMessages[0] = {
      ...ollamaMessages[0],
      content: `${ollamaMessages[0].content}\n\n${trimmed}`,
    };
  } else {
    ollamaMessages.unshift({ role: 'system', content: trimmed });
  }
  if (pluginMessages[0]?.role === 'system') {
    pluginMessages[0] = {
      ...pluginMessages[0],
      content: `${pluginMessages[0].content}\n\n${trimmed}`,
    };
  } else {
    pluginMessages.unshift({
      id: 'workspace-system',
      role: 'system',
      content: trimmed,
      timestamp: Date.now(),
    });
  }
};

const streamGeneratedAssistant = async (
  input: DurableChatGenerationInput,
  prepared: Awaited<ReturnType<ChatRequestService['prepareGenerationRequest']>>,
  context: Pick<
    DurableJobExecutionContext,
    'signal' | 'attemptCount' | 'assertSideEffectAllowed'
  >,
  toolContext?: DurableToolContext
): Promise<GeneratedAssistant> => {
  let content = '';
  let thinking = '';
  let providerMetadata: Record<string, unknown> | undefined;
  let finalResponse: OllamaChatResponse | undefined;
  let streamEventSequence = 0;
  let toolEventSequence = 0;
  const toolSink: ToolLoopEventSink = {
    toolEvent: async event => {
      await context.assertSideEffectAllowed();
      await append(
        input,
        'chat.tool.v1',
        event as unknown as Record<string, unknown>,
        `attempt:${context.attemptCount}:tool:${++toolEventSequence}`
      );
    },
  };
  // Chunk events carry only their delta. Persisting the accumulated total in
  // every event made storage quadratic in message length; consumers rebuild
  // the message by replaying the generation's ordered deltas.
  // Leaves room for the event envelope inside the durable payload ceiling.
  const MAX_DELTA_BYTES = 32 * 1024;
  const publish = async (batch: {
    contentDelta: string;
    thinkingDelta: string;
  }): Promise<void> => {
    await context.assertSideEffectAllowed();
    const emit = async (content: string, thinking?: string): Promise<void> => {
      await append(
        input,
        'chat.stream.v1',
        {
          type: 'chunk',
          messageId: input.assistantMessageId,
          content,
          ...(thinking ? { thinking } : {}),
          done: false,
        },
        `attempt:${context.attemptCount}:stream:${++streamEventSequence}`
      );
    };

    const fitsInOneEvent =
      Buffer.byteLength(batch.contentDelta, 'utf8') +
        Buffer.byteLength(batch.thinkingDelta, 'utf8') <=
      MAX_DELTA_BYTES;
    if (fitsInOneEvent) {
      await emit(batch.contentDelta, batch.thinkingDelta || undefined);
      return;
    }

    // Ordered pieces: reasoning first, then the answer, exactly as a
    // consumer replaying the stream would rebuild them.
    for (const piece of sliceByBytes(batch.thinkingDelta, MAX_DELTA_BYTES)) {
      await emit('', piece);
    }
    for (const piece of sliceByBytes(batch.contentDelta, MAX_DELTA_BYTES)) {
      await emit(piece);
    }
  };
  const streamPublisher = createChatStreamCoalescer(publish);
  const queuePublish = (contentDelta = '', thinkingDelta = ''): void => {
    streamPublisher.queue({
      contentDelta,
      thinkingDelta,
    });
  };

  // Agent CLIs and decision models both answer in one stream shape.
  const directChunks = prepared.target.decision
    ? (await getDecisionService()).streamChatTurn(
        prepared.target.decision,
        prepared.pluginMessages,
        input.actorUserId,
        {
          questions: prepared.target.decision.questions,
          signal: context.signal,
        }
      )
    : prepared.target.providerType === 'agent' && prepared.target.providerId
      ? agentCliService.executeAgentStreamRequest(
          prepared.target.providerId,
          prepared.pluginMessages,
          input.actorUserId,
          { model: prepared.target.actualModelName, signal: context.signal }
        )
      : undefined;
  if (directChunks) {
    let usage: { promptTokens?: number; completionTokens?: number } | undefined;
    let timings: { promptMs?: number; predictedMs?: number } | undefined;
    try {
      for await (const chunk of directChunks) {
        if (chunk.type === 'content' && chunk.content) {
          content += chunk.content;
          queuePublish(chunk.content);
        } else if (chunk.type === 'reasoning' && chunk.content) {
          thinking += chunk.content;
          queuePublish('', chunk.content);
        } else if (chunk.type === 'usage') {
          if (chunk.usage) usage = { ...usage, ...chunk.usage };
          if (chunk.timings) timings = { ...timings, ...chunk.timings };
        } else if (chunk.type === 'done' && chunk.providerMetadata) {
          providerMetadata = chunk.providerMetadata;
        }
      }
    } finally {
      await streamPublisher.drain();
    }
    return {
      response: chatGenerationService.createStreamedChatResponse(
        prepared.target.actualModelName,
        content,
        thinking || undefined,
        providerMetadata,
        usage,
        timings
      ),
      content,
      ...(thinking ? { thinking } : {}),
    };
  }

  if (
    prepared.target.activePlugin &&
    (prepared.shouldStreamPlugin || toolContext)
  ) {
    const toolCalls: Array<{
      id: string;
      name: string;
      arguments: string;
    }> = [];
    // Token counts the provider reported; without them the statistics strip
    // shows nothing for provider-backed replies.
    let usage: { promptTokens?: number; completionTokens?: number } | undefined;
    let providerTimings:
      { promptMs?: number; predictedMs?: number } | undefined;
    const activePluginId = prepared.target.activePlugin.id;
    const toolLoop = toolContext
      ? runPluginToolLoop({
          actor: toolContext.actor,
          sessionId: input.sessionId,
          assistantMessageId: input.assistantMessageId,
          catalog: toolContext.catalog,
          skillIds: toolContext.skillIds,
          maxRounds: toolContext.maxRounds,
          sink: toolSink,
          signal: context.signal,
          startRound: createToolRoundStarter({
            target: prepared.target,
            ollamaMessages: prepared.ollamaMessages,
            pluginMessages: prepared.pluginMessages,
            userId: input.actorUserId,
            ollamaState: {},
            signal: context.signal,
          }),
        })
      : undefined;
    try {
      for await (const chunk of toolLoop
        ? toolLoop.chunks
        : pluginService.executePluginStreamRequest(
            prepared.target.actualModelName,
            prepared.pluginMessages,
            prepared.target.mergedOptions,
            input.actorUserId,
            activePluginId,
            context.signal
          )) {
        if (chunk.type === 'content' && chunk.content) {
          content += chunk.content;
          queuePublish(chunk.content);
        } else if (chunk.type === 'reasoning' && chunk.content) {
          thinking += chunk.content;
          queuePublish('', chunk.content);
        } else if (chunk.type === 'tool_call' && chunk.toolCall) {
          toolCalls.push(chunk.toolCall);
        } else if (chunk.type === 'usage') {
          if (chunk.usage) usage = { ...usage, ...chunk.usage };
          if (chunk.timings)
            providerTimings = { ...providerTimings, ...chunk.timings };
        } else if (chunk.type === 'done') {
          if (chunk.doneReason?.startsWith('incomplete:')) {
            throw new Error(
              `Provider returned an incomplete response (${chunk.doneReason.slice('incomplete:'.length) || 'unknown'})`
            );
          }
          providerMetadata = chunk.providerMetadata;
        }
      }
    } finally {
      await streamPublisher.drain();
    }
    const toolContent = formatPluginStreamToolCalls(toolCalls);
    if (toolContent) {
      content += toolContent;
      queuePublish(toolContent);
      await streamPublisher.drain();
    }
    if (toolLoop && toolLoop.state.toolCalls.length > 0) {
      providerMetadata = {
        ...(providerMetadata ?? {}),
        toolCalls: toolLoop.state.toolCalls,
      };
    }
    return {
      response: chatGenerationService.createPluginChatResponse(
        prepared.target.actualModelName,
        content,
        thinking || undefined,
        providerMetadata,
        {
          ...(usage?.promptTokens !== undefined
            ? { prompt_tokens: usage.promptTokens }
            : {}),
          ...(usage?.completionTokens !== undefined
            ? { completion_tokens: usage.completionTokens }
            : {}),
        },
        // The server reports milliseconds; the statistics contract is
        // nanoseconds, matching Ollama.
        providerTimings
          ? {
              ...(providerTimings.promptMs !== undefined
                ? { firstTokenNs: providerTimings.promptMs * 1e6 }
                : {}),
              ...(providerTimings.predictedMs !== undefined
                ? { generationNs: providerTimings.predictedMs * 1e6 }
                : {}),
              ...(providerTimings.promptMs !== undefined &&
              providerTimings.predictedMs !== undefined
                ? {
                    totalNs:
                      (providerTimings.promptMs + providerTimings.predictedMs) *
                      1e6,
                  }
                : {}),
            }
          : undefined
      ),
      content,
      ...(thinking ? { thinking } : {}),
    };
  }

  if (prepared.target.activePlugin) {
    const generated = await chatGenerationService.executeNonStreaming({
      target: prepared.target,
      ollamaMessages: prepared.ollamaMessages,
      pluginMessages: prepared.pluginMessages,
      userId: input.actorUserId,
      pluginFallbackPolicy: 'allow',
      signal: context.signal,
    });
    content = generated.assistantContent;
    thinking = generated.assistantThinking || '';
    await publish({
      contentDelta: content,
      thinkingDelta: thinking,
    });
    return {
      response: generated.response,
      content,
      ...(thinking ? { thinking } : {}),
    };
  }

  if (toolContext) {
    const bridgeState: { finalChunk?: OllamaChatResponse } = {};
    const loop = runPluginToolLoop({
      actor: toolContext.actor,
      sessionId: input.sessionId,
      assistantMessageId: input.assistantMessageId,
      catalog: toolContext.catalog,
      skillIds: toolContext.skillIds,
      maxRounds: toolContext.maxRounds,
      sink: toolSink,
      signal: context.signal,
      startRound: createToolRoundStarter({
        target: prepared.target,
        ollamaMessages: prepared.ollamaMessages,
        pluginMessages: prepared.pluginMessages,
        userId: input.actorUserId,
        ollamaState: bridgeState,
        signal: context.signal,
      }),
    });
    try {
      for await (const chunk of loop.chunks) {
        if (chunk.type === 'content' && chunk.content) {
          content += chunk.content;
          queuePublish(chunk.content);
        } else if (chunk.type === 'reasoning' && chunk.content) {
          thinking += chunk.content;
          queuePublish('', chunk.content);
        }
      }
    } finally {
      await streamPublisher.drain();
    }
    const finalChunk = bridgeState.finalChunk;
    if (!finalChunk) throw new Error('Provider stream produced no response');
    return {
      response: {
        ...finalChunk,
        message: {
          ...finalChunk.message,
          content,
          ...(thinking ? { thinking } : {}),
          ...(loop.state.toolCalls.length > 0
            ? {
                providerMetadata: {
                  ...(finalChunk.message.providerMetadata ?? {}),
                  toolCalls: loop.state.toolCalls,
                },
              }
            : {}),
        },
      },
      content,
      ...(thinking ? { thinking } : {}),
    };
  }

  let streamError: Error | undefined;
  await ollamaService.generateChatStreamResponse(
    {
      model: prepared.target.actualModelName,
      messages: prepared.ollamaMessages,
      stream: true,
      options: prepared.target.mergedOptions as Record<string, unknown>,
    },
    chunk => {
      const contentDelta = chunk.message.content || '';
      const thinkingDelta = chunk.message.thinking || '';
      content += contentDelta;
      thinking += thinkingDelta;
      finalResponse = chunk;
      if (contentDelta || thinkingDelta) {
        queuePublish(contentDelta, thinkingDelta);
      }
    },
    error => {
      streamError = error;
    },
    () => undefined,
    context.signal,
    { userId: input.actorUserId }
  );
  await streamPublisher.drain();
  if (streamError) throw streamError;
  if (!finalResponse) throw new Error('Provider stream produced no response');
  return {
    response: {
      ...finalResponse,
      message: {
        ...finalResponse.message,
        content,
        ...(thinking ? { thinking } : {}),
      },
    },
    content,
    ...(thinking ? { thinking } : {}),
  };
};

class DurableChatGenerationService {
  async execute(
    input: DurableChatGenerationInput,
    context: Pick<
      DurableJobExecutionContext,
      'signal' | 'attemptCount' | 'assertSideEffectAllowed' | 'sideEffectLease'
    >
  ): Promise<void> {
    const session = await chatService.getSession(
      input.sessionId,
      input.actorUserId
    );
    if (!session) throw new Error('Chat session no longer exists');
    const existing = session.messages.find(
      message => message.id === input.assistantMessageId
    );
    const completionPublished = await completionAlreadyPublished(input);
    if (completionPublished) {
      if (!existing) {
        throw new DurableJobExecutionError(
          false,
          'chat-completion-inconsistent',
          'The chat completion event has no assistant message'
        );
      }
      return;
    }
    if (existing) {
      throw new DurableJobExecutionError(
        false,
        'chat-message-conflict',
        'The assistant message identity is already in use'
      );
    }

    const wantsWorkspace =
      input.workspaceEnabled === true ||
      (input.workspaceEnabled !== false &&
        session.settings?.workEnabled === true);
    let workspaceSnapshot: ChatWorkspaceSnapshot | undefined;
    if (wantsWorkspace) {
      await resolveOrCreateWorkspaceForSession(
        input.actorUserId,
        input.sessionId,
        { enableWorkspace: input.workspaceEnabled }
      );
      workspaceSnapshot = await getSessionWorkspaceSnapshot(
        input.actorUserId,
        input.sessionId
      );
    }

    // The tool loop runs when standard tools are requested and permitted OR
    // when a persistent project workspace is bound for this session/turn.
    let toolContext: DurableToolContext | undefined;
    const actorUser = await userModel.getUserById(input.actorUserId);
    const actor: AuthzActor = {
      userId: input.actorUserId,
      ...(actorUser?.role ? { role: actorUser.role } : {}),
    };
    const includeStandardTools =
      input.tools === true && (await actorCanUseTools(actor));
    if (includeStandardTools || workspaceSnapshot?.workTaskId) {
      const bindings =
        includeStandardTools && session.personaId
          ? (
              await personaService.getPersonaById(
                session.personaId,
                input.actorUserId
              )
            )?.bindings
          : undefined;
      // The turn's picker can narrow the offered tools, never widen past
      // the profile binding.
      const requestedSelection = includeStandardTools
        ? sanitizeRequestedToolSelection(input.toolSelection)
        : undefined;
      const catalog = await buildToolCatalog(
        actor,
        { sessionId: input.sessionId },
        {
          includeStandardTools,
          ...(workspaceSnapshot?.workTaskId
            ? { workTaskId: workspaceSnapshot.workTaskId }
            : {}),
          ...(includeStandardTools
            ? {
                builtinTools: intersectToolSelection(
                  bindings?.builtin_tools,
                  requestedSelection?.builtinTools
                ),
                serverIds: intersectToolSelection(
                  bindings?.tool_server_ids,
                  requestedSelection?.serverIds
                ),
                skillIds: bindings?.skill_ids,
                collectionIds: bindings?.knowledge_collection_ids,
              }
            : {}),
        }
      );
      if (catalog.tools.length > 0) {
        toolContext = {
          actor,
          catalog,
          ...(bindings?.skill_ids ? { skillIds: bindings.skill_ids } : {}),
          ...(workspaceSnapshot?.workTaskId ? { maxRounds: 16 } : {}),
        };
      }
    }

    const initialMode: 'direct' | 'auto' =
      input.executionMode === 'auto' ? 'auto' : 'direct';
    const requestedDeploymentKey = input.modelOverride
      ? buildDeploymentKey(
          input.modelOverride.providerId ??
            (input.modelOverride.providerType === 'plugin'
              ? 'plugin'
              : 'ollama'),
          input.modelOverride.model
        )
      : session.model
        ? buildDeploymentKey(
            session.providerId ??
              (session.providerType === 'plugin' ? 'plugin' : 'ollama'),
            session.model
          )
        : null;
    const lifecycleRequestId = `chat-${input.assistantMessageId}-a${context.attemptCount}`;
    const hasNonIdempotentTools = Boolean(toolContext || workspaceSnapshot?.workTaskId);
    const { record: lifecycleRecord } = defaultUnifiedOrchestrator.createRequest({
      requestId: lifecycleRequestId,
      userId: input.actorUserId,
      sessionId: input.sessionId,
      assistantMessageId: input.assistantMessageId,
      mode: initialMode,
      requestedDeploymentKey,
      workspaceTaskId: workspaceSnapshot?.workTaskId ?? null,
      idempotencyKey: `chat:${input.sessionId}:${input.assistantMessageId}`,
      hasNonIdempotentTools,
    });
    const turnStartedAt = Date.now();
    let activeProviderId = 'ollama';
    let activeModelName = session.model;
    let activeDeploymentKey: string | null = requestedDeploymentKey;
    let activeHealthRecorded = false;

    const recordLifecycleFailure = (
      err: unknown,
      fallbackCategory: ProviderErrorCategory = 'server'
    ) => {
      if (context.signal.aborted) {
        defaultUnifiedOrchestrator.ensureTerminal(lifecycleRecord.requestId, 'CANCELLED', {
          phase: 'cancelled',
          message: 'Generation cancelled.',
          terminalReason: 'cancelled',
          errorCategory: 'cancelled',
          latencyMs: Math.max(0, Date.now() - turnStartedAt),
        });
        return;
      }
      const errCode =
        err instanceof DurableJobExecutionError ? err.safeCode : undefined;
      const errMsg = err instanceof Error ? err.message : String(err);
      if (errCode === 'no-eligible-model' || errCode === 'unsupported-modality') {
        defaultUnifiedOrchestrator.ensureTerminal(
          lifecycleRecord.requestId,
          'NO_ELIGIBLE_MODEL',
          {
            phase: 'no_eligible_model',
            message: errMsg,
            terminalReason: errCode,
            errorCategory: 'invalid_request',
            errorMessage: errMsg,
            latencyMs: Math.max(0, Date.now() - turnStartedAt),
          }
        );
        return;
      }
      const classified = classifyProviderError(err, {
        providerId: activeProviderId,
        model: activeModelName,
      });
      const category = classified.details.category || fallbackCategory;
      if (category === 'timeout') {
        defaultUnifiedOrchestrator.ensureTerminal(lifecycleRecord.requestId, 'TIMED_OUT', {
          phase: 'timed_out',
          message: errMsg,
          terminalReason: 'timeout',
          errorCategory: 'timeout',
          errorMessage: errMsg,
          latencyMs: Math.max(0, Date.now() - turnStartedAt),
        });
      } else {
        defaultUnifiedOrchestrator.ensureTerminal(lifecycleRecord.requestId, 'FAILED', {
          phase: 'failed',
          message: errMsg,
          terminalReason: errCode ?? category,
          errorCategory: category,
          errorMessage: errMsg,
          latencyMs: Math.max(0, Date.now() - turnStartedAt),
        });
      }
    };

    defaultUnifiedOrchestrator.transition(lifecycleRecord.requestId, 'CLASSIFYING', {
      phase: input.hasImages ? 'inspecting_attachments' : 'classifying',
      message: input.hasImages
        ? 'Checking image attachments and document context'
        : 'Preparing request context',
    });

    await emitProgress(
      input,
      input.hasImages ? 'inspecting_attachments' : 'queued',
      input.hasImages
        ? 'Checking image attachments and document context'
        : 'Preparing request context',
      `a${context.attemptCount}:start`
    );

    let assistant;
    try {
      let documentContext = EMPTY_CHAT_DOCUMENT_CONTEXT(input.message);
      try {
        documentContext = await buildChatDocumentContext(
          input.message,
          input.sessionId,
          input.actorUserId,
          context.signal
        );
      } catch (error) {
        if (context.signal.aborted) throw error;
      }
      let enhancedContent = documentContext.enhancedContent;
      let hasRelevantContext = documentContext.hasRelevantContext;
      let webSearchSources: Array<{ title: string; url: string }> | undefined;
      if (
        input.webSearch &&
        (await isWebSearchAvailable()) &&
        (await userCanUseWebSearch(
          await userModel.getUserById(input.actorUserId)
        ))
      ) {
        await context.assertSideEffectAllowed();
        try {
          const { results } = await runPlannedWebSearch({
            message: input.message,
            session,
            userId: input.actorUserId,
            signal: context.signal,
          });
          if (results.length > 0) {
            enhancedContent = buildWebSearchEnhancedContent(
              enhancedContent,
              results,
              input.message
            );
            hasRelevantContext = true;
            webSearchSources = results.map(({ title, url }) => ({
              title,
              url,
            }));
          }
        } catch (error) {
          if (context.signal.aborted) throw error;
        }
      }
      // getMessagesForContext may compact the session — a real side effect,
      // so it must run fenced like the generation below it.
      await context.assertSideEffectAllowed();
      const persistedMessages = (
        await chatService.getMessagesForContext(
          input.sessionId,
          input.actorUserId,
          undefined,
          context.signal,
          // Compaction runs once, on the first attempt; a retry serves
          // whatever that attempt already persisted.
          context.attemptCount > 1
        )
      ).filter(message => {
        if (!input.regenerate || !input.originalMessageId) return true;
        const original = session.messages.find(
          candidate => candidate.id === input.originalMessageId
        );
        const parentId = original?.parentId || input.originalMessageId;
        return message.id !== parentId && message.parentId !== parentId;
      });

      const currentUserMsg = persistedMessages.find(
        m => m.id === input.userMessageId
      );
      const currentHasImages = Boolean(
        input.hasImages || (currentUserMsg?.images?.length ?? 0) > 0
      );
      const historyHasImages = persistedMessages.some(
        m => m.id !== input.userMessageId && (m.images?.length ?? 0) > 0
      );
      const effectiveMode: 'direct' | 'auto' =
        input.executionMode === 'auto' ? 'auto' : 'direct';

      let autoRoutingInfo: Record<string, unknown> | undefined;
      let compatibilityWarnings: string[] = [];

      // A comparison turn answers with a different model while the session
      // itself keeps its own binding. Auto mode resolves via Stage 1 routing.
      let generationSession = input.modelOverride
        ? {
            ...session,
            model: input.modelOverride.model,
            providerType: (input.modelOverride.providerType ??
              null) as typeof session.providerType,
            providerId: input.modelOverride.providerId ?? null,
          }
        : session;

      defaultUnifiedOrchestrator.transition(lifecycleRecord.requestId, 'ROUTING', {
        phase: 'routing',
        message:
          effectiveMode === 'auto'
            ? 'Selecting optimal eligible model'
            : 'Validating selected model',
      });

      if (effectiveMode === 'auto' && !input.modelOverride) {
        const autoRoute = await resolveAutoModelForChatTurn({
          userId: input.actorUserId,
          prompt: input.message,
          hasImages: currentHasImages || historyHasImages,
          attachmentCount: currentUserMsg?.images?.length ?? 0,
        });
        if (!autoRoute.selected) {
          throw new DurableJobExecutionError(
            false,
            currentHasImages ? 'unsupported-modality' : 'no-eligible-model',
            autoRoute.decision.warnings.join(' ') ||
              'No healthy configured model satisfies the Auto mode requirements.'
          );
        }
        generationSession = {
          ...session,
          model: autoRoute.selected.model,
          providerType: autoRoute.selected
            .providerType as typeof session.providerType,
          providerId: autoRoute.selected.providerId ?? null,
        };
        autoRoutingInfo = {
          deploymentKey: autoRoute.selected.deploymentKey,
          taskCategory: autoRoute.plan.taskCategory,
          intent: autoRoute.plan.intent,
          routingMode: autoRoute.decision.mode,
          reasons: autoRoute.decision.reasons.slice(0, 4),
        };
      }

      const prepared = await requestService.prepareGenerationRequest({
        session: generationSession,
        userId: input.actorUserId,
        options: input.options as GenerationOptions,
        persistedMessages,
        regenerate: input.regenerate,
        content: input.message,
        hasRelevantContext,
        enhancedContent,
        signal: context.signal,
      });

      if (workspaceSnapshot?.workTaskId) {
        injectWorkspacePromptIntoMessages(
          prepared.ollamaMessages,
          prepared.pluginMessages,
          buildWorkspaceSystemPrompt(workspaceSnapshot)
        );
      }

      const resolvedProviderId =
        prepared.target.providerId ||
        (prepared.target.activePlugin
          ? prepared.target.activePlugin.id
          : 'ollama');
      const isLocalTarget =
        resolvedProviderId === 'ollama' && !prepared.target.activePlugin;

      if (effectiveMode === 'direct') {
        const reqCaps: CapabilityName[] = currentHasImages
          ? ['text', 'vision']
          : ['text'];
        const compat = await checkDirectModelCompatibility({
          userId: input.actorUserId,
          providerId: resolvedProviderId,
          model: prepared.target.actualModelName,
          requiredCapabilities: reqCaps,
        }).catch(() => undefined);
        if (compat?.warnings?.length) {
          compatibilityWarnings = compat.warnings;
        }
      }

      // Strictly enforce external media consent whenever an image attachment
      // is destined for a non-local provider, across both Direct and Auto.
      if (
        currentHasImages &&
        !isLocalTarget &&
        input.allowExternalMedia !== true
      ) {
        throw new DurableJobExecutionError(
          false,
          'external-media-consent-required',
          `External media consent is required before sending image attachments to provider "${resolvedProviderId}".`
        );
      }
      if (
        historyHasImages &&
        !isLocalTarget &&
        input.allowExternalMedia !== true
      ) {
        for (const msg of prepared.ollamaMessages) {
          if (msg.images?.length) {
            delete msg.images;
          }
        }
        for (const msg of prepared.pluginMessages) {
          if (msg.images?.length) {
            delete msg.images;
          }
        }
        compatibilityWarnings.push(
          `Stripped prior-turn image attachments before calling external provider "${resolvedProviderId}" because external media consent was not granted.`
        );
      }

      const selectedDeploymentKey = buildDeploymentKey(
        resolvedProviderId,
        prepared.target.actualModelName
      );
      activeProviderId = resolvedProviderId;
      activeModelName = prepared.target.actualModelName;
      activeDeploymentKey = selectedDeploymentKey;

      defaultUnifiedOrchestrator.transition(lifecycleRecord.requestId, 'EXECUTING', {
        phase: 'executing',
        message: `Executing with ${selectedDeploymentKey}`,
        selectedDeploymentKey,
      });

      await emitProgress(
        input,
        'selecting_model',
        `Selected ${prepared.target.actualModelName}${prepared.target.providerId ? ` (${prepared.target.providerId})` : ''}`,
        `a${context.attemptCount}:model`,
        {
          model: prepared.target.actualModelName,
          providerId: resolvedProviderId,
          deploymentKey: selectedDeploymentKey,
          executionMode: effectiveMode,
          ...(autoRoutingInfo ? { routingDecision: autoRoutingInfo } : {}),
        }
      );
      await context.assertSideEffectAllowed();
      await emitProgress(
        input,
        'executing',
        `Generating reply with ${prepared.target.actualModelName}`,
        `a${context.attemptCount}:exec`,
        {
          model: prepared.target.actualModelName,
          providerId: resolvedProviderId,
          deploymentKey: selectedDeploymentKey,
          executionMode: effectiveMode,
        }
      );
      // Provider calls are at-least-once across a worker crash. Application
      // effects below are keyed by assistantMessageId and remain idempotent.
      let generated: GeneratedAssistant;
      try {
        defaultUnifiedOrchestrator.transition(lifecycleRecord.requestId, 'STREAMING', {
          phase: 'streaming',
          message: `Streaming reply from ${selectedDeploymentKey}`,
          selectedDeploymentKey,
        });
        generated = await streamGeneratedAssistant(
          input,
          prepared,
          context,
          toolContext
        );
        const toolCallsMeta = generated.response.message.providerMetadata?.toolCalls;
        const hasToolCalls = Array.isArray(toolCallsMeta) && toolCallsMeta.length > 0;
        if (!generated.content.trim() && !hasToolCalls) {
          defaultSupervisorService.router.recordFailure(
            selectedDeploymentKey,
            new GatewayProviderError({
              category: 'empty_output',
              providerId: resolvedProviderId,
              model: prepared.target.actualModelName,
              retryable: true,
              modelScoped: true,
              retryAfterMs: 8_000,
              message: `Provider "${resolvedProviderId}" model "${prepared.target.actualModelName}" returned an empty response.`,
            })
          );
          activeHealthRecorded = true;
          throw new DurableJobExecutionError(
            true,
            'provider-empty-output',
            `Provider "${resolvedProviderId}" model "${prepared.target.actualModelName}" returned an empty response.`
          );
        }
        defaultSupervisorService.router.recordSuccess(
          selectedDeploymentKey,
          Math.max(0, Date.now() - turnStartedAt),
          Date.now(),
          resolvedProviderId,
          prepared.target.actualModelName
        );
        activeHealthRecorded = true;
      } catch (err) {
        if (err instanceof DurableJobExecutionError || context.signal.aborted) {
          throw err;
        }
        const classified = classifyProviderError(err, {
          providerId: resolvedProviderId,
          model: prepared.target.actualModelName,
        });
        if (!activeHealthRecorded) {
          defaultSupervisorService.router.recordFailure(
            selectedDeploymentKey,
            classified
          );
          activeHealthRecorded = true;
        }
        throw new DurableJobExecutionError(
          classified.details.retryable,
          toSafeJobCode(classified.details.category),
          classified.message
        );
      }
      await context.assertSideEffectAllowed();
      const authoritative = await chatService.getSession(
        input.sessionId,
        input.actorUserId
      );
      if (!authoritative) {
        throw new Error('Chat session disappeared during generation');
      }
      const conflicting = authoritative.messages.find(
        message => message.id === input.assistantMessageId
      );
      if (conflicting) {
        throw new DurableJobExecutionError(
          false,
          'chat-message-conflict',
          'The assistant message identity is already in use'
        );
      }
      const actualDeploymentKey = buildDeploymentKey(
        resolvedProviderId,
        prepared.target.actualModelName
      );
      const fallbackOccurred = Boolean(
        requestedDeploymentKey &&
          effectiveMode === 'direct' &&
          requestedDeploymentKey !== actualDeploymentKey
      );
      const metadataExtras: Record<string, unknown> = {
        executionMode: effectiveMode,
        requestId: lifecycleRecord.requestId,
        traceId: lifecycleRecord.traceId,
        providerId: resolvedProviderId,
        model: prepared.target.actualModelName,
        requestedDeploymentKey,
        selectedDeploymentKey: activeDeploymentKey ?? actualDeploymentKey,
        actualDeploymentKey,
        fallbackOccurred,
      };
      if (autoRoutingInfo) {
        metadataExtras.routingDecision = autoRoutingInfo;
      }
      if (compatibilityWarnings.length > 0) {
        metadataExtras.compatibilityWarnings = compatibilityWarnings;
      }
      if (webSearchSources?.length) {
        metadataExtras.webSearchSources = webSearchSources;
      }
      if (documentContext.sources.length > 0) {
        metadataExtras.ragSources = documentContext.sources;
        metadataExtras.ragContextMode = documentContext.mode;
      }
      if (documentContext.fullContextSkipped) {
        metadataExtras.ragFullContextSkipped =
          documentContext.fullContextSkipped;
      }
      if (input.compare) {
        metadataExtras.compareGroup = input.userMessageId;
      }
      if (workspaceSnapshot?.workTaskId) {
        metadataExtras.workTaskId = workspaceSnapshot.workTaskId;
        const freshTask = await workTaskService
          .getTaskDetail(workspaceSnapshot.workTaskId, input.actorUserId)
          .catch(() => null);
        if (freshTask?.previewUrl) {
          metadataExtras.previewUrl = freshTask.previewUrl;
        }
        if (freshTask?.previewStatus) {
          metadataExtras.previewStatus = freshTask.previewStatus;
        }
      }
      assistant = {
        id: input.assistantMessageId,
        role: 'assistant' as const,
        content: generated.content,
        thinking: generated.thinking,
        model: prepared.target.actualModelName,
        timestamp: Date.now(),
        statistics: extractStatistics(generated.response),
        providerMetadata:
          Object.keys(metadataExtras).length > 0
            ? {
                ...(generated.response.message.providerMetadata ?? {}),
                ...metadataExtras,
              }
            : generated.response.message.providerMetadata,
        ...(input.regenerate && input.originalMessageId
          ? (() => {
              const original = authoritative.messages.find(
                message => message.id === input.originalMessageId
              );
              return {
                parentId: original?.parentId || input.originalMessageId,
                isActive: true,
              };
            })()
          : {}),
      };
      defaultUnifiedOrchestrator.ensureTerminal(lifecycleRecord.requestId, 'COMPLETED', {
        phase: 'completed',
        message: 'Generation completed.',
        selectedDeploymentKey: activeDeploymentKey ?? actualDeploymentKey,
        actualDeploymentKey,
        fallbackOccurred,
        terminalReason: 'completed',
        latencyMs: Math.max(0, Date.now() - turnStartedAt),
        ...(assistant.statistics?.prompt_eval_count !== undefined ||
        assistant.statistics?.eval_count !== undefined
          ? {
              usage: {
                ...(assistant.statistics?.prompt_eval_count !== undefined
                  ? { promptTokens: assistant.statistics.prompt_eval_count }
                  : {}),
                ...(assistant.statistics?.eval_count !== undefined
                  ? { completionTokens: assistant.statistics.eval_count }
                  : {}),
              },
            }
          : {}),
      });
    } catch (err) {
      recordLifecycleFailure(err);
      throw err;
    }

    const cursor = await chatService.publishDurableChatCompletion({
      sessionId: input.sessionId,
      userId: input.actorUserId,
      message: assistant,
      lease: context.sideEffectLease,
      expectedJobType: CHAT_GENERATE_JOB_TYPE,
      event: {
        eventId: durableEventId(
          'chat',
          input.sessionId,
          input.assistantMessageId,
          'done'
        ),
        streamId: streamId(input.sessionId),
        eventType: 'chat.done.v1',
        subjectId: input.assistantMessageId,
        actorUserId: input.actorUserId,
        payload: {
          mode: 'encrypted',
          value: boundCompletionPayload({
            type: 'done',
            messageId: input.assistantMessageId,
            content: assistant.content,
            ...(assistant.thinking ? { thinking: assistant.thinking } : {}),
            ...(assistant.statistics
              ? { statistics: assistant.statistics }
              : {}),
            ...(assistant.providerMetadata
              ? { providerMetadata: assistant.providerMetadata }
              : {}),
          }),
        },
      },
    });
    await getDurableEventGateway().notify(cursor);
  }
}

export default new DurableChatGenerationService();
