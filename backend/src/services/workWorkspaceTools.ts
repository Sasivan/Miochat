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

import type { ProviderToolSpec } from '../types/index.js';
import type { EffectiveTool } from '../types/tools.js';
import type { NormalizedToolDefinition } from './gateway/contract.js';
import { withWorkspaceExecutionLock } from './chatWorkIntegrationService.js';
import { probeWorkRuntimeToolchains } from './workRuntimeCheck.js';
import workRuntimeService, { WorkRuntimeError } from './workRuntimeService.js';
import workTaskService from './workTaskService.js';

const MAX_TOOL_OUTPUT_CHARS = 24_000;

export const WORK_WORKSPACE_TOOL_NAMES = [
  'work_runtime_info',
  'work_list_files',
  'work_read_file',
  'work_write_file',
  'work_delete_file',
  'work_move_file',
  'work_search_files',
  'work_run_command',
  'work_start_preview',
  'work_stop_preview',
] as const;

export type WorkWorkspaceToolName = (typeof WORK_WORKSPACE_TOOL_NAMES)[number];

const WORK_TOOL_NAME_SET = new Set<string>(WORK_WORKSPACE_TOOL_NAMES);

export function isWorkWorkspaceToolName(
  name: string
): name is WorkWorkspaceToolName {
  return WORK_TOOL_NAME_SET.has(name);
}

interface WorkspaceToolSchemaSpec {
  name: WorkWorkspaceToolName;
  description: string;
  paramsSchema: Record<string, unknown>;
}

const WORKSPACE_TOOL_DEFINITIONS: readonly WorkspaceToolSchemaSpec[] = [
  {
    name: 'work_runtime_info',
    description:
      'Inspect the active project workspace status, preview URL/state, runtime backend, and exact host toolchains installed (python3, node, npm, bash, java, etc.).',
    paramsSchema: {
      type: 'object',
      properties: {},
    },
  },
  {
    name: 'work_list_files',
    description:
      'List files and directories inside the persistent project workspace. Pass "." for the root directory or a relative subdirectory path.',
    paramsSchema: {
      type: 'object',
      properties: {
        path: {
          type: 'string',
          description: 'Relative workspace directory path (default ".")',
        },
      },
    },
  },
  {
    name: 'work_read_file',
    description:
      'Read the UTF-8 content and updatedAt timestamp of a file inside the project workspace.',
    paramsSchema: {
      type: 'object',
      properties: {
        path: {
          type: 'string',
          description: 'Relative workspace file path to read',
        },
      },
      required: ['path'],
    },
  },
  {
    name: 'work_write_file',
    description:
      'Create or overwrite a UTF-8 file inside the project workspace. Parent directories are created automatically.',
    paramsSchema: {
      type: 'object',
      properties: {
        path: {
          type: 'string',
          description: 'Relative workspace file path to create or update',
        },
        content: {
          type: 'string',
          description: 'Complete file content',
        },
        expectedUpdatedAt: {
          type: 'number',
          description:
            'Optional updatedAt timestamp from work_read_file for optimistic concurrency',
        },
      },
      required: ['path', 'content'],
    },
  },
  {
    name: 'work_delete_file',
    description:
      'Delete a file, symlink, or directory in the project workspace. Pass recursive: true to remove non-empty directories.',
    paramsSchema: {
      type: 'object',
      properties: {
        path: {
          type: 'string',
          description: 'Relative workspace path to delete',
        },
        recursive: {
          type: 'boolean',
          description: 'Delete directories recursively',
        },
      },
      required: ['path'],
    },
  },
  {
    name: 'work_move_file',
    description:
      'Move or rename a file or directory inside the project workspace.',
    paramsSchema: {
      type: 'object',
      properties: {
        from: { type: 'string', description: 'Source relative path' },
        to: { type: 'string', description: 'Destination relative path' },
      },
      required: ['from', 'to'],
    },
  },
  {
    name: 'work_search_files',
    description: 'Search text across files inside the project workspace.',
    paramsSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Text substring to search for' },
        path: {
          type: 'string',
          description: 'Optional relative directory/file scope (default ".")',
        },
      },
      required: ['query'],
    },
  },
  {
    name: 'work_run_command',
    description:
      'Execute a real shell command inside the project workspace directory (e.g. python3 script.py, npm install, npm test, tsc). Returns exitCode, stdout, stderr, and timedOut. Inspect stderr when exitCode is non-zero and fix errors iteratively.',
    paramsSchema: {
      type: 'object',
      properties: {
        command: {
          type: 'string',
          description: 'Shell command to run in the workspace root',
        },
        timeoutMs: {
          type: 'number',
          description: 'Optional timeout in milliseconds (1000..600000)',
        },
      },
      required: ['command'],
    },
  },
  {
    name: 'work_start_preview',
    description:
      'Start (or restart) the live web application preview for the project workspace and verify it responds on HTTP. Supports static HTML, package.json dev scripts, Python web servers (app.py/main.py/server.py/manage.py), or an explicit command binding 0.0.0.0 on $PORT / $WORK_PREVIEW_PORT.',
    paramsSchema: {
      type: 'object',
      properties: {
        command: {
          type: 'string',
          description:
            'Optional custom start command (must listen on 0.0.0.0:$WORK_PREVIEW_PORT)',
        },
      },
    },
  },
  {
    name: 'work_stop_preview',
    description: 'Stop the currently running live preview for this workspace.',
    paramsSchema: {
      type: 'object',
      properties: {},
    },
  },
];

export function toWorkspaceEffectiveTools(): EffectiveTool[] {
  return WORKSPACE_TOOL_DEFINITIONS.map(spec => ({
    name: spec.name,
    description: spec.description,
    paramsSchema: spec.paramsSchema,
    // Project workspace tools are explicitly enabled by the user for the turn
    // and execute only inside the user-owned Work workspace sandbox.
    sideEffect: false,
    source: 'builtin',
    toolName: spec.name,
  }));
}

export function toWorkspaceProviderToolSpecs(): ProviderToolSpec[] {
  return WORKSPACE_TOOL_DEFINITIONS.map(spec => ({
    name: spec.name,
    description: spec.description,
    parameters: spec.paramsSchema,
  }));
}

export function toWorkspaceNormalizedTools(): NormalizedToolDefinition[] {
  return WORKSPACE_TOOL_DEFINITIONS.map(spec => ({
    name: spec.name,
    description: spec.description,
    parameters: spec.paramsSchema,
  }));
}

function boundJsonResult(
  value: unknown,
  isError = false
): {
  text: string;
  isError: boolean;
  truncated: boolean;
} {
  const serialized = JSON.stringify(value, null, 2);
  if (serialized.length <= MAX_TOOL_OUTPUT_CHARS) {
    return { text: serialized, isError, truncated: false };
  }
  return {
    text: `${serialized.slice(0, MAX_TOOL_OUTPUT_CHARS)}\n...[truncated]`,
    isError,
    truncated: true,
  };
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

export async function executeWorkspaceTool(input: {
  userId: string;
  workTaskId: string;
  name: string;
  args: Record<string, unknown>;
  signal?: AbortSignal;
}): Promise<{ text: string; isError: boolean; truncated: boolean }> {
  const { userId, workTaskId, name, args } = input;
  if (input.signal?.aborted) {
    return boundJsonResult({ error: 'Execution aborted.' }, true);
  }
  if (!isWorkWorkspaceToolName(name)) {
    return boundJsonResult({ error: `Unknown workspace tool: ${name}` }, true);
  }

  try {
    const task = await workTaskService.requireMutableTaskRecord(
      workTaskId,
      userId
    );

    if (name === 'work_runtime_info') {
      const [detail, runtimeAvailable, toolchains] = await Promise.all([
        workTaskService.requireTaskDetail(workTaskId, userId),
        workRuntimeService.isRuntimeAvailable(),
        probeWorkRuntimeToolchains().catch(() => undefined),
      ]);
      return boundJsonResult({
        workTaskId: detail.id,
        runtimeAvailable,
        runtimeKind: workRuntimeService.runtimeKind,
        previewStatus: detail.previewStatus,
        previewUrl: detail.previewUrl ?? null,
        toolchains: toolchains ?? null,
      });
    }

    if (name === 'work_list_files') {
      const requestedPath = asString(args.path).trim() || '.';
      const listing = await workRuntimeService.listFiles(task, requestedPath);
      return boundJsonResult(listing);
    }

    if (name === 'work_read_file') {
      const filePath = asString(args.path).trim();
      if (!filePath) {
        return boundJsonResult({ error: 'path is required.' }, true);
      }
      const file = await workRuntimeService.readFile(task, filePath);
      return boundJsonResult(file);
    }

    if (name === 'work_search_files') {
      const query = asString(args.query);
      const scopePath = asString(args.path).trim() || '.';
      if (!query.trim()) {
        return boundJsonResult({ error: 'query is required.' }, true);
      }
      const res = await workRuntimeService.searchFiles(task, query, scopePath);
      return boundJsonResult({
        exitCode: res.exitCode,
        stdout: res.stdout,
        stderr: res.stderr,
        truncated: res.truncated,
      });
    }

    // Serialize all mutating file operations, command runs, and preview
    // lifecycle actions per workspace so Decision/Fusion workers stay consistent.
    return await withWorkspaceExecutionLock(workTaskId, async () => {
      const lockedTask = await workTaskService.requireMutableTaskRecord(
        workTaskId,
        userId
      );

      if (name === 'work_write_file') {
        const filePath = asString(args.path).trim();
        if (!filePath) {
          return boundJsonResult({ error: 'path is required.' }, true);
        }
        if (typeof args.content !== 'string') {
          return boundJsonResult({ error: 'content must be a string.' }, true);
        }
        const expectedUpdatedAt =
          typeof args.expectedUpdatedAt === 'number'
            ? args.expectedUpdatedAt
            : undefined;
        const written = await workRuntimeService.writeFile(
          lockedTask,
          filePath,
          args.content,
          expectedUpdatedAt
        );
        return boundJsonResult({
          path: written.path,
          size: written.size,
          updatedAt: written.updatedAt,
          written: true,
        });
      }

      if (name === 'work_delete_file') {
        const targetPath = asString(args.path).trim();
        if (!targetPath) {
          return boundJsonResult({ error: 'path is required.' }, true);
        }
        const deleted = await workRuntimeService.deletePath(
          lockedTask,
          targetPath,
          args.recursive === true
        );
        return boundJsonResult(deleted);
      }

      if (name === 'work_move_file') {
        const from = asString(args.from).trim();
        const to = asString(args.to).trim();
        if (!from || !to) {
          return boundJsonResult(
            { error: 'Both "from" and "to" paths are required.' },
            true
          );
        }
        const moved = await workRuntimeService.movePath(lockedTask, from, to);
        return boundJsonResult(moved);
      }

      if (name === 'work_run_command') {
        const command = asString(args.command);
        if (!command.trim()) {
          return boundJsonResult({ error: 'command is required.' }, true);
        }
        const timeoutMs =
          typeof args.timeoutMs === 'number' ? args.timeoutMs : undefined;
        let previewAutoStopped = false;
        let res;
        try {
          res = await workRuntimeService.runCommand(
            lockedTask,
            command,
            timeoutMs
          );
        } catch (err) {
          if (
            err instanceof WorkRuntimeError &&
            err.code === 'WORK_COMMAND_REQUIRES_STOPPED_PREVIEW'
          ) {
            await workRuntimeService.stopPreview(lockedTask, {
              onStopped: () =>
                workTaskService.updatePreview(workTaskId, 'stopped'),
            });
            previewAutoStopped = true;
            const refreshedTask =
              await workTaskService.requireMutableTaskRecord(
                workTaskId,
                userId
              );
            res = await workRuntimeService.runCommand(
              refreshedTask,
              command,
              timeoutMs
            );
          } else {
            throw err;
          }
        }
        return boundJsonResult(
          {
            exitCode: res.exitCode,
            stdout: res.stdout,
            stderr: res.stderr,
            output: [res.stdout, res.stderr].filter(Boolean).join('\n'),
            truncated: res.truncated,
            ...(previewAutoStopped ? { previewAutoStopped: true } : {}),
          },
          res.exitCode !== 0
        );
      }

      if (name === 'work_start_preview') {
        const customCommand = asString(args.command).trim() || undefined;
        const startable = await workTaskService.requireStartableTaskRecord(
          workTaskId,
          userId,
          { reopen: true }
        );
        if (
          startable.previewStatus === 'running' ||
          (await workRuntimeService
            .isPreviewRunning(startable)
            .catch(() => false))
        ) {
          await workRuntimeService
            .stopPreview(startable, {
              onStopped: () =>
                workTaskService.updatePreview(workTaskId, 'stopped'),
            })
            .catch(() => undefined);
        }
        const freshTask = await workTaskService.requireStartableTaskRecord(
          workTaskId,
          userId,
          { reopen: true }
        );
        const previewUrl = await workRuntimeService.startPreview(
          freshTask,
          customCommand,
          {
            onStarting: () => workTaskService.beginPreview(workTaskId, userId),
            onRunning: (url, endpoint) =>
              workTaskService.updatePreview(
                workTaskId,
                'running',
                url,
                endpoint
              ),
            onFailed: () => workTaskService.updatePreview(workTaskId, 'failed'),
          }
        );
        return boundJsonResult({
          workTaskId,
          previewStatus: 'running',
          previewUrl,
        });
      }

      if (name === 'work_stop_preview') {
        await workRuntimeService.stopPreview(lockedTask, {
          onStopped: () => workTaskService.updatePreview(workTaskId, 'stopped'),
        });
        return boundJsonResult({
          workTaskId,
          previewStatus: 'stopped',
        });
      }

      return boundJsonResult(
        { error: `Unhandled workspace tool: ${name}` },
        true
      );
    });
  } catch (error) {
    const message =
      error instanceof WorkRuntimeError || error instanceof Error
        ? error.message
        : 'Workspace tool execution failed.';
    return boundJsonResult(
      {
        error: message,
        ...(error instanceof WorkRuntimeError ? { code: error.code } : {}),
      },
      true
    );
  }
}
