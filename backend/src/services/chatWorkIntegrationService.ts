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

import { userModel } from '../models/userModel.js';
import type { ChatSession } from '../types/index.js';
import type {
  WorkFileEntry,
  WorkProviderType,
  WorkTaskDetail,
  WorkTaskRecord,
} from '../types/work.js';
import { createLogger } from '../utils/logger.js';
import chatService from './chatService.js';
import { userHasWorkAccess } from './workAccessService.js';
import {
  formatToolchainSummaryForPrompt,
  probeWorkRuntimeToolchains,
  type WorkRuntimeToolchainReport,
} from './workRuntimeCheck.js';
import workRuntimeService, { WorkRuntimeError } from './workRuntimeService.js';
import workTaskService, { WorkNotFoundError } from './workTaskService.js';

const logger = createLogger('services:chat-work');

export class ChatWorkspaceError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(message: string, status = 400, code = 'CHAT_WORKSPACE_ERROR') {
    super(message);
    this.name = 'ChatWorkspaceError';
    this.status = status;
    this.code = code;
  }
}

export interface ChatWorkspaceSnapshot {
  enabled: boolean;
  workTaskId?: string;
  task?: WorkTaskDetail;
  taskRecord?: WorkTaskRecord;
  path: string;
  files: WorkFileEntry[];
  runtimeAvailable: boolean;
  runtimeKind: 'docker' | 'kubernetes' | 'local';
  runtimeError?: string;
  toolchains?: WorkRuntimeToolchainReport;
}

const workspaceExecutionChains = new Map<string, Promise<void>>();

/**
 * Serializes workspace mutations, builds, command runs, and preview restarts
 * per Work task ID so concurrent workers in Decision or Fusion modes never
 * clobber each other's file writes or preview processes.
 */
export async function withWorkspaceExecutionLock<T>(
  taskId: string,
  operation: () => Promise<T>
): Promise<T> {
  const previous = workspaceExecutionChains.get(taskId) ?? Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>(resolve => {
    release = resolve;
  });
  const chained = previous.then(
    () => current,
    () => current
  );
  workspaceExecutionChains.set(taskId, chained);
  await previous.catch(() => undefined);
  try {
    return await operation();
  } finally {
    release();
    if (workspaceExecutionChains.get(taskId) === chained) {
      workspaceExecutionChains.delete(taskId);
    }
  }
}

async function assertUserMayUseChatWorkspace(userId: string): Promise<void> {
  const user = await userModel.getUserById(userId);
  if (!user || user.status !== 'active' || !(await userHasWorkAccess(user))) {
    throw new ChatWorkspaceError(
      'Work workspace access is required for this account.',
      403,
      'WORK_USER_FORBIDDEN'
    );
  }
}

function normalizeWorkProviderFromSession(session: ChatSession): {
  providerType: WorkProviderType;
  providerId?: string;
} {
  if (session.providerType === 'plugin' && session.providerId) {
    return { providerType: 'plugin', providerId: session.providerId };
  }
  return { providerType: 'ollama' };
}

export async function resolveOrCreateWorkspaceForSession(
  userId: string,
  sessionId: string,
  options: {
    enableWorkspace?: boolean;
    networkEnabled?: boolean;
    hostPath?: string;
    policyId?: string;
  } = {}
): Promise<
  | {
      session: ChatSession;
      task: WorkTaskRecord;
      detail: WorkTaskDetail;
      created: boolean;
    }
  | undefined
> {
  const session = await chatService.getSession(sessionId, userId);
  if (!session) {
    throw new ChatWorkspaceError('Chat session not found.', 404, 'NOT_FOUND');
  }

  const wantsEnable =
    options.enableWorkspace === true ||
    (options.enableWorkspace !== false &&
      session.settings?.workEnabled === true);
  const existingTaskId = session.settings?.workTaskId?.trim();

  if (!existingTaskId && !wantsEnable) {
    return undefined;
  }

  await assertUserMayUseChatWorkspace(userId);

  let task: WorkTaskRecord | undefined;
  let detail: WorkTaskDetail | undefined;
  let created = false;

  if (existingTaskId) {
    try {
      task = await workTaskService.requireMutableTaskRecord(
        existingTaskId,
        userId
      );
      detail = await workTaskService.requireTaskDetail(existingTaskId, userId);
    } catch (error) {
      if (!(error instanceof WorkNotFoundError)) {
        throw error;
      }
    }
  }

  if (!task || !detail) {
    if (!wantsEnable) {
      return undefined;
    }
    detail = await workTaskService.createIdleTaskForChat({
      userId,
      title: session.title || 'Chat Project Workspace',
      model: session.model || 'chat-workspace',
      networkEnabled: options.networkEnabled ?? true,
      provider: normalizeWorkProviderFromSession(session),
      hostPath: options.hostPath,
      policyId: options.policyId,
    });
    task = await workTaskService.requireMutableTaskRecord(detail.id, userId);
    created = true;
  }

  const shouldUpdateSettings =
    session.settings?.workTaskId !== detail.id ||
    (options.enableWorkspace !== undefined &&
      session.settings?.workEnabled !== options.enableWorkspace);

  let updatedSession = session;
  if (shouldUpdateSettings) {
    const nextSettings = {
      ...session.settings,
      workTaskId: detail.id,
      workEnabled:
        options.enableWorkspace !== undefined
          ? options.enableWorkspace
          : (session.settings?.workEnabled ?? true),
    };
    const saved = await chatService.updateSession(
      sessionId,
      { settings: nextSettings },
      userId
    );
    if (saved) updatedSession = saved;
  }

  if (await workRuntimeService.isRuntimeAvailable()) {
    try {
      await workRuntimeService.driver.ensureWorkspace(task);
    } catch (error) {
      logger.warn(
        `Could not pre-create workspace directory for chat task ${task.id}:`,
        error
      );
    }
  }

  return {
    session: updatedSession,
    task,
    detail,
    created,
  };
}

export async function setWorkspaceEnabledForSession(
  userId: string,
  sessionId: string,
  enabled: boolean,
  options: { deleteTask?: boolean } = {}
): Promise<ChatWorkspaceSnapshot> {
  const session = await chatService.getSession(sessionId, userId);
  if (!session) {
    throw new ChatWorkspaceError('Chat session not found.', 404, 'NOT_FOUND');
  }

  if (enabled) {
    await resolveOrCreateWorkspaceForSession(userId, sessionId, {
      enableWorkspace: true,
    });
    return getSessionWorkspaceSnapshot(userId, sessionId);
  }

  const existingTaskId = session.settings?.workTaskId;
  if (options.deleteTask && existingTaskId) {
    await assertUserMayUseChatWorkspace(userId);
    try {
      const task = await workTaskService.requireMutableTaskRecord(
        existingTaskId,
        userId
      );
      if (await workRuntimeService.isRuntimeAvailable()) {
        await workRuntimeService.driver
          .removeTaskResources(task)
          .catch(() => undefined);
      }
      await workTaskService.deleteTask(existingTaskId, userId);
    } catch (error) {
      if (!(error instanceof WorkNotFoundError)) {
        throw error;
      }
    }
  }

  const nextSettings = {
    ...session.settings,
    workEnabled: false,
    ...(options.deleteTask ? { workTaskId: undefined } : {}),
  };
  await chatService.updateSession(
    sessionId,
    { settings: nextSettings },
    userId
  );
  return getSessionWorkspaceSnapshot(userId, sessionId);
}

export async function getSessionWorkspaceSnapshot(
  userId: string,
  sessionId: string,
  requestedPath = '.'
): Promise<ChatWorkspaceSnapshot> {
  const session = await chatService.getSession(sessionId, userId);
  if (!session) {
    throw new ChatWorkspaceError('Chat session not found.', 404, 'NOT_FOUND');
  }

  const enabled = session.settings?.workEnabled === true;
  const workTaskId = session.settings?.workTaskId;
  const [runtimeAvailable, toolchains] = await Promise.all([
    workRuntimeService.isRuntimeAvailable(),
    probeWorkRuntimeToolchains().catch(() => undefined),
  ]);

  if (!workTaskId) {
    return {
      enabled,
      path: requestedPath,
      files: [],
      runtimeAvailable,
      runtimeKind: workRuntimeService.runtimeKind,
      ...(runtimeAvailable
        ? {}
        : {
            runtimeError:
              workRuntimeService.runtimeUnavailableReason ||
              `The ${workRuntimeService.runtimeKind} runtime is unavailable.`,
          }),
      ...(toolchains ? { toolchains } : {}),
    };
  }

  let taskRecord: WorkTaskRecord | undefined;
  let task: WorkTaskDetail | undefined;
  try {
    taskRecord = await workTaskService.requireMutableTaskRecord(
      workTaskId,
      userId
    );
    task = await workTaskService.requireTaskDetail(workTaskId, userId);
  } catch (error) {
    if (error instanceof WorkNotFoundError) {
      return {
        enabled: false,
        path: requestedPath,
        files: [],
        runtimeAvailable,
        runtimeKind: workRuntimeService.runtimeKind,
        ...(toolchains ? { toolchains } : {}),
      };
    }
    throw error;
  }

  let files: WorkFileEntry[] = [];
  let runtimeError: string | undefined = runtimeAvailable
    ? undefined
    : workRuntimeService.runtimeUnavailableReason ||
      `The ${workRuntimeService.runtimeKind} runtime is unavailable.`;

  if (runtimeAvailable) {
    try {
      const listing = await workRuntimeService.listFiles(
        taskRecord,
        requestedPath
      );
      files = listing.entries;
    } catch (error) {
      runtimeError =
        error instanceof WorkRuntimeError || error instanceof Error
          ? error.message
          : 'Could not list workspace files.';
    }
  }

  return {
    enabled,
    workTaskId: task.id,
    task,
    taskRecord,
    path: requestedPath,
    files,
    runtimeAvailable,
    runtimeKind: workRuntimeService.runtimeKind,
    ...(runtimeError ? { runtimeError } : {}),
    ...(toolchains ? { toolchains } : {}),
  };
}

export function buildWorkspaceSystemPrompt(
  snapshot: ChatWorkspaceSnapshot
): string {
  const fileSummary =
    snapshot.files.length > 0
      ? snapshot.files
          .slice(0, 40)
          .map(f => `${f.type === 'directory' ? '[dir]' : '[file]'} ${f.path}`)
          .join(', ')
      : '(empty workspace)';
  const toolchainSummary = snapshot.toolchains
    ? formatToolchainSummaryForPrompt(snapshot.toolchains)
    : '';
  const previewLine = snapshot.task?.previewUrl
    ? `Live preview is running at ${snapshot.task.previewUrl}`
    : `Preview status: ${snapshot.task?.previewStatus || 'stopped'}`;

  return [
    '## Persistent Project Workspace',
    `You are connected to a persistent remote project workspace (taskId: ${snapshot.workTaskId ?? 'unknown'}, runtime: ${snapshot.runtimeKind}).`,
    `Current root files: ${fileSummary}`,
    previewLine,
    toolchainSummary,
    'Instructions for software development & execution:',
    '1. Inspect the workspace with `work_list_files` / `work_read_file` before making assumptions.',
    '2. Create or modify real project files with `work_write_file` (do not only print code in chat when building a project).',
    '3. Run builds, dependency installs, tests, or syntax checks with `work_run_command`. Inspect exitCode, stdout, and stderr carefully; if a command fails, diagnose and fix the files and re-run until verified.',
    '4. Only use runtimes listed as installed above. If a user asks for an uninstalled runtime, report honestly that it is not installed rather than pretending it ran.',
    '5. When building a web app or server, start/verify the live application preview with `work_start_preview` (make sure the server binds 0.0.0.0 and honors process.env.PORT / WORK_PREVIEW_PORT when using custom commands) and summarize the files created, command verification results, and preview URL.',
  ]
    .filter(Boolean)
    .join('\n');
}
