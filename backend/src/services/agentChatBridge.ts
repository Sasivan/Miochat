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

/**
 * Chat / Document / Artifact / Work integration bridge for Custom Agents (S5G):
 * Executes an owner-scoped custom agent inside a persisted chat session,
 * supplies bounded session transcript & document inventory context, and
 * records structured assistant responses & artifact metadata on the session.
 */

import type { ChatMessage } from '../types/index.js';
import { ResourcePolicyError } from '../utils/resourceLimits.js';
import type { AuthzActor } from './authorizationService.js';
import {
  listAgentRunSteps,
  startAgentRun,
  type AgentRun,
  type AgentRunStep,
  type AgentStepPlanner,
} from './agentExecutionService.js';
import chatService from './chatService.js';
import { getCustomAgent } from './customAgentService.js';
import documentService from './documentService.js';

export interface ChatAgentBridgeResult {
  run: AgentRun;
  steps: AgentRunStep[];
  userMessage?: ChatMessage;
  assistantMessage?: ChatMessage;
}

export async function executeAgentInChatSession(options: {
  actor: AuthzActor;
  sessionId: string;
  agentId: string;
  prompt: string;
  planner?: AgentStepPlanner;
}): Promise<ChatAgentBridgeResult | null> {
  const prompt = options.prompt.trim();
  if (!prompt) {
    throw new ResourcePolicyError('prompt is required', 400);
  }

  const session = await chatService.getSession(
    options.sessionId,
    options.actor.userId
  );
  if (!session) return null;

  const agent = await getCustomAgent(options.actor.userId, options.agentId);
  if (!agent) return null;
  if (!agent.enabled) {
    throw new ResourcePolicyError('Custom agent is disabled', 400);
  }

  const docs = await documentService.getDocumentsInScope(
    options.actor.userId,
    options.sessionId
  );
  const docContextLines = docs
    .slice(0, 8)
    .map(
      doc =>
        `- ${doc.filename} (id: ${doc.id}, ${(doc.content ?? '').length} chars)`
    );

  const recentTranscript = (session.messages ?? [])
    .slice(-6)
    .map(m => `${m.role}: ${m.content.slice(0, 300)}`)
    .join('\n');

  const contextSections: string[] = [];
  if (recentTranscript) {
    contextSections.push(`Recent conversation:\n${recentTranscript}`);
  }
  if (docContextLines.length > 0) {
    contextSections.push(
      `Available session documents (use search_documents/read_document):\n${docContextLines.join('\n')}`
    );
  }
  const composedPrompt =
    contextSections.length > 0
      ? `${contextSections.join('\n\n')}\n\nUser request:\n${prompt}`
      : prompt;

  const userMessage = await chatService.addMessage(
    options.sessionId,
    { role: 'user', content: prompt },
    options.actor.userId
  );

  const run = await startAgentRun({
    actor: options.actor,
    agentId: agent.id,
    prompt: composedPrompt,
    sessionId: options.sessionId,
    ...(options.planner ? { planner: options.planner } : {}),
  });
  if (!run) return null;

  const steps = (await listAgentRunSteps(options.actor.userId, run.id)) ?? [];

  let assistantMessage: ChatMessage | undefined;
  if (run.status === 'completed') {
    const toolNames = [
      ...new Set(
        steps.filter(s => s.kind === 'tool' && s.toolName).map(s => s.toolName!)
      ),
    ];
    assistantMessage = await chatService.addMessage(
      options.sessionId,
      {
        role: 'assistant',
        content: run.finalOutput ?? '',
        ...(agent.model ? { model: agent.model } : {}),
        providerMetadata: {
          agentId: agent.id,
          agentName: agent.name,
          agentRunId: run.id,
          toolsUsed: toolNames,
        },
      },
      options.actor.userId
    );
  }

  return {
    run,
    steps,
    ...(userMessage ? { userMessage } : {}),
    ...(assistantMessage ? { assistantMessage } : {}),
  };
}
