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

import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { Duplex } from 'node:stream';

import type { WorkTaskRecord } from '../types/work.js';
import { resolveDataDirectory } from '../utils/dataDirectory.js';
import { createLogger } from '../utils/logger.js';
import workHostWorkspaceService from './workHostWorkspaceService.js';
import {
  assertWorkExecutionAllowed,
  evaluateWorkIsolationPolicy,
} from './workIsolationGuard.js';
import {
  sandboxEnvironmentPairs,
  type DiscoveredWorkContainer,
  type WorkExecOptions,
  type WorkProcessOptions,
  type WorkRuntimeDriver,
  type WorkRuntimeState,
  type WorkSandboxProcess,
  type WorkTerminalTransport,
} from './workRuntimeDriver.js';
import {
  type ProcessResult,
  WorkRuntimeError,
  workRuntimeConfig as config,
} from './workRuntimeShared.js';

const logger = createLogger('services:work-local-driver');

const SAFE_TASK_ID_PATTERN = /^[A-Za-z0-9_-]{1,100}$/;
const SAFE_CONTAINER_NAME_PATTERN = /^[A-Za-z0-9_.-]{1,160}$/;

interface LocalWorkspaceMetadata {
  taskId: string;
  userId: string;
  containerName: string;
  volumeName: string;
  workspaceRoot: string;
  createdAt: number;
}

function isInside(parentReal: string, candidateReal: string): boolean {
  return (
    candidateReal === parentReal ||
    candidateReal.startsWith(parentReal + path.sep)
  );
}

function assertValidTaskId(taskId: string): string {
  const trimmed = String(taskId || '').trim();
  if (!SAFE_TASK_ID_PATTERN.test(trimmed)) {
    throw new WorkRuntimeError(
      'Invalid Work task identifier for local workspace.',
      400,
      'WORK_INVALID_TASK_ID'
    );
  }
  return trimmed;
}

function isPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function killProcessGroup(pid: number, signal: NodeJS.Signals): void {
  if (!Number.isInteger(pid) || pid <= 0) return;
  try {
    process.kill(-pid, signal);
  } catch {
    // Fall back to direct pid if child was not group leader.
    try {
      process.kill(pid, signal);
    } catch {
      // Already exited.
    }
  }
}

async function terminateProcessGroup(pid: number): Promise<void> {
  if (!isPidAlive(pid)) return;
  killProcessGroup(pid, 'SIGTERM');
  const deadline = Date.now() + 800;
  while (Date.now() < deadline && isPidAlive(pid)) {
    await new Promise(resolve => setTimeout(resolve, 40));
  }
  if (isPidAlive(pid)) {
    killProcessGroup(pid, 'SIGKILL');
  }
}

async function allocateEphemeralLoopbackPort(
  reservedPorts: Set<number>
): Promise<number> {
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const port = await new Promise<number>((resolve, reject) => {
      const server = net.createServer();
      server.unref();
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => {
        const address = server.address();
        server.close(closeError => {
          if (closeError) {
            reject(closeError);
            return;
          }
          if (!address || typeof address === 'string') {
            reject(new Error('Could not determine loopback port.'));
            return;
          }
          resolve(address.port);
        });
      });
    });
    if (!reservedPorts.has(port)) {
      return port;
    }
  }
  throw new WorkRuntimeError(
    'Could not allocate a loopback preview port for local Work execution.',
    503,
    'WORK_PREVIEW_PORT_UNAVAILABLE'
  );
}

async function canConnectLoopback(port: number): Promise<boolean> {
  if (!Number.isInteger(port) || port <= 0) return false;
  return new Promise(resolve => {
    const socket = net.createConnection({ host: '127.0.0.1', port });
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(500, () => finish(false));
    socket.once('connect', () => finish(true));
    socket.once('error', () => finish(false));
  });
}

export class LocalProcessWorkRuntimeDriver implements WorkRuntimeDriver {
  readonly kind = 'local' as const;
  private readonly explicitRootDir?: string;
  private readonly activeProcesses = new Map<string, Set<ChildProcess>>();
  private readonly previewPorts = new Map<string, number>();

  constructor(rootDir?: string) {
    this.explicitRootDir = rootDir ? path.resolve(rootDir) : undefined;
  }

  private get baseWorkspacesDir(): string {
    if (this.explicitRootDir) return this.explicitRootDir;
    const envDir = process.env.WORK_LOCAL_WORKSPACES_DIR?.trim();
    if (envDir) return path.resolve(envDir);
    return path.join(resolveDataDirectory(), 'work-workspaces');
  }

  private get metadataDir(): string {
    return path.join(this.baseWorkspacesDir, '.metadata');
  }

  private get runtimeDir(): string {
    return path.join(this.baseWorkspacesDir, '.runtime');
  }

  private taskMetadataPath(taskId: string): string {
    return path.join(this.metadataDir, `${assertValidTaskId(taskId)}.json`);
  }

  private taskRuntimeDir(taskId: string): string {
    return path.join(this.runtimeDir, assertValidTaskId(taskId));
  }

  private taskPreviewPidFile(taskId: string): string {
    return path.join(this.taskRuntimeDir(taskId), 'preview.pid');
  }

  private taskPreviewLogFile(taskId: string): string {
    return path.join(this.taskRuntimeDir(taskId), 'preview.log');
  }

  private taskPreviewPortFile(taskId: string): string {
    return path.join(this.taskRuntimeDir(taskId), 'preview.port');
  }

  getWorkspaceRoot(task: WorkTaskRecord): string {
    const taskId = assertValidTaskId(task.id);
    if (task.hostPath) {
      return workHostWorkspaceService.resolveWorkspacePath(task.hostPath);
    }
    fs.mkdirSync(this.baseWorkspacesDir, { recursive: true, mode: 0o750 });
    const baseReal = fs.realpathSync(this.baseWorkspacesDir);
    const candidate = path.resolve(baseReal, taskId);
    if (!isInside(baseReal, candidate) || candidate === baseReal) {
      throw new WorkRuntimeError(
        'Resolved workspace directory escapes local Work root.',
        400,
        'WORK_UNSAFE_PATH'
      );
    }
    return candidate;
  }

  getPreviewPort(task: WorkTaskRecord): number {
    const taskId = assertValidTaskId(task.id);
    const cached = this.previewPorts.get(taskId);
    if (cached && cached > 0) return cached;
    const portFile = this.taskPreviewPortFile(taskId);
    try {
      const parsed = Number(fs.readFileSync(portFile, 'utf8').trim());
      if (Number.isInteger(parsed) && parsed > 0) {
        this.previewPorts.set(taskId, parsed);
        return parsed;
      }
    } catch {
      // Fall back below if not allocated yet.
    }
    return config.previewPort;
  }

  private buildSandboxEnv(
    task: WorkTaskRecord,
    extraEnv?: Record<string, string>
  ): NodeJS.ProcessEnv {
    const taskId = assertValidTaskId(task.id);
    const workspaceRoot = this.getWorkspaceRoot(task);
    const taskRuntime = this.taskRuntimeDir(taskId);
    const tmpDir = path.join(taskRuntime, 'tmp');
    const pipCache = path.join(taskRuntime, 'pip-cache');
    const npmCache = path.join(taskRuntime, 'npm-cache');
    fs.mkdirSync(tmpDir, { recursive: true, mode: 0o750 });
    fs.mkdirSync(pipCache, { recursive: true, mode: 0o750 });
    fs.mkdirSync(npmCache, { recursive: true, mode: 0o750 });

    const previewPort = this.getPreviewPort(task);
    // Strict allowlist: never inherit process.env API keys, DB credentials,
    // JWT secrets, encryption keys, or other server-side secrets.
    const env: NodeJS.ProcessEnv = {
      PATH:
        process.env.PATH ||
        '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin',
      LANG: process.env.LANG || 'C.UTF-8',
      LC_ALL: process.env.LC_ALL || 'C.UTF-8',
      TERM: process.env.TERM || 'xterm-256color',
      SHELL: '/bin/bash',
      HOME: workspaceRoot,
      TMPDIR: tmpDir,
      TEMP: tmpDir,
      TMP: tmpDir,
      PYTHONUNBUFFERED: '1',
      PYTHONDONTWRITEBYTECODE: '1',
      PIP_CACHE_DIR: pipCache,
      npm_config_cache: npmCache,
      WORK_WORKSPACE_ROOT: workspaceRoot,
      WORK_PREVIEW_PID_FILE: this.taskPreviewPidFile(taskId),
      WORK_PREVIEW_LOG_FILE: this.taskPreviewLogFile(taskId),
      PORT: String(previewPort),
      WORK_PREVIEW_PORT: String(previewPort),
    };

    for (const pair of sandboxEnvironmentPairs(extraEnv)) {
      const idx = pair.indexOf('=');
      if (idx > 0) {
        const key = pair.slice(0, idx);
        const value = pair.slice(idx + 1);
        env[key] = value;
      }
    }
    return env;
  }

  private resolveExecWorkdir(task: WorkTaskRecord, requested?: string): string {
    const workspaceRoot = this.getWorkspaceRoot(task);
    fs.mkdirSync(workspaceRoot, { recursive: true, mode: 0o750 });
    const workspaceReal = fs.realpathSync(workspaceRoot);

    if (!requested || requested === '/workspace') {
      return workspaceReal;
    }
    if (requested.includes('\0')) {
      throw new WorkRuntimeError(
        'Working directory contains an invalid character.',
        400,
        'WORK_UNSAFE_PATH'
      );
    }

    let candidate: string;
    if (requested.startsWith('/workspace/')) {
      const relative = requested.slice('/workspace/'.length);
      candidate = path.resolve(workspaceReal, relative);
    } else if (path.isAbsolute(requested)) {
      candidate = path.resolve(requested);
    } else {
      candidate = path.resolve(workspaceReal, requested);
    }

    let resolved: string;
    try {
      resolved = fs.realpathSync(candidate);
    } catch {
      resolved = candidate;
    }
    if (!isInside(workspaceReal, resolved)) {
      throw new WorkRuntimeError(
        `Working directory "${requested}" escapes the task workspace.`,
        400,
        'WORK_UNSAFE_PATH'
      );
    }
    return resolved;
  }

  private readMetadata(taskId: string): LocalWorkspaceMetadata | undefined {
    try {
      const raw = fs.readFileSync(this.taskMetadataPath(taskId), 'utf8');
      return JSON.parse(raw) as LocalWorkspaceMetadata;
    } catch {
      return undefined;
    }
  }

  private writeMetadata(metadata: LocalWorkspaceMetadata): void {
    fs.mkdirSync(this.metadataDir, { recursive: true, mode: 0o750 });
    fs.writeFileSync(
      this.taskMetadataPath(metadata.taskId),
      JSON.stringify(metadata, null, 2),
      { mode: 0o640 }
    );
  }

  private readPreviewPid(taskId: string): number | undefined {
    try {
      const raw = fs.readFileSync(this.taskPreviewPidFile(taskId), 'utf8');
      const pid = Number(raw.trim());
      return Number.isInteger(pid) && pid > 0 ? pid : undefined;
    } catch {
      return undefined;
    }
  }

  private trackProcess(taskId: string, child: ChildProcess): void {
    let bucket = this.activeProcesses.get(taskId);
    if (!bucket) {
      bucket = new Set();
      this.activeProcesses.set(taskId, bucket);
    }
    bucket.add(child);
    const remove = () => {
      bucket?.delete(child);
      if (bucket && bucket.size === 0) {
        this.activeProcesses.delete(taskId);
      }
    };
    child.once('close', remove);
    child.once('error', remove);
  }

  async probe(): Promise<void> {
    const policy = assertWorkExecutionAllowed();
    if (policy.mode !== 'local-workspace') {
      throw new WorkRuntimeError(
        `Local Work backend requires WORK_ISOLATION_MODE=local-workspace (got "${policy.mode}").`,
        503,
        'WORK_ISOLATION_MODE_INVALID'
      );
    }
    if (!fs.existsSync('/bin/bash')) {
      throw new WorkRuntimeError(
        '/bin/bash is required for local Work execution but was not found.',
        503,
        'WORK_LOCAL_UNAVAILABLE'
      );
    }
    fs.mkdirSync(this.baseWorkspacesDir, { recursive: true, mode: 0o750 });
  }

  shutdown(): void {
    for (const bucket of this.activeProcesses.values()) {
      for (const child of bucket) {
        if (child.pid) {
          killProcessGroup(child.pid, 'SIGKILL');
        } else {
          child.kill('SIGKILL');
        }
      }
    }
    this.activeProcesses.clear();
  }

  async ensureImage(): Promise<void> {
    await this.probe();
  }

  async ensureWorkspace(
    task: WorkTaskRecord,
    signal?: AbortSignal
  ): Promise<void> {
    signal?.throwIfAborted();
    assertWorkExecutionAllowed();
    const taskId = assertValidTaskId(task.id);
    const workspaceRoot = this.getWorkspaceRoot(task);
    fs.mkdirSync(workspaceRoot, { recursive: true, mode: 0o750 });
    fs.mkdirSync(this.taskRuntimeDir(taskId), { recursive: true, mode: 0o750 });

    const existing = this.readMetadata(taskId);
    if (existing) {
      if (
        existing.userId !== task.userId ||
        existing.containerName !== task.containerName
      ) {
        throw new WorkRuntimeError(
          `Local workspace "${taskId}" belongs to another Work task or owner.`,
          409,
          'WORK_OWNERSHIP_CONFLICT'
        );
      }
      return;
    }

    this.writeMetadata({
      taskId,
      userId: task.userId,
      containerName: task.containerName,
      volumeName: task.volumeName,
      workspaceRoot,
      createdAt: Date.now(),
    });
  }

  async ensureRuntime(
    task: WorkTaskRecord,
    signal?: AbortSignal
  ): Promise<void> {
    signal?.throwIfAborted();
    await this.ensureWorkspace(task, signal);
    const taskId = assertValidTaskId(task.id);
    if (!this.previewPorts.has(taskId)) {
      const existingPort = this.getPreviewPort(task);
      const occupied = new Set(this.previewPorts.values());
      let assignedPort: number;
      if (existingPort !== config.previewPort && !occupied.has(existingPort)) {
        assignedPort = existingPort;
      } else {
        assignedPort = await allocateEphemeralLoopbackPort(occupied);
      }
      this.previewPorts.set(taskId, assignedPort);
      fs.mkdirSync(this.taskRuntimeDir(taskId), {
        recursive: true,
        mode: 0o750,
      });
      fs.writeFileSync(this.taskPreviewPortFile(taskId), String(assignedPort), {
        mode: 0o640,
      });
    }
  }

  async runtimeState(task: WorkTaskRecord): Promise<WorkRuntimeState> {
    const taskId = assertValidTaskId(task.id);
    const existing = this.readMetadata(taskId);
    if (existing) {
      if (
        existing.userId !== task.userId ||
        existing.containerName !== task.containerName
      ) {
        throw new WorkRuntimeError(
          `Local workspace "${taskId}" belongs to another Work task or owner.`,
          409,
          'WORK_OWNERSHIP_CONFLICT'
        );
      }
    }
    let workspaceExists = false;
    try {
      const root = this.getWorkspaceRoot(task);
      workspaceExists = fs.existsSync(root);
    } catch {
      workspaceExists = false;
    }
    if (!workspaceExists && !existing) {
      return 'absent';
    }
    const previewPid = this.readPreviewPid(taskId);
    if (previewPid && isPidAlive(previewPid)) {
      return 'running';
    }
    const active = this.activeProcesses.get(taskId);
    if (active && active.size > 0) {
      return 'running';
    }
    return workspaceExists ? 'running' : 'absent';
  }

  async stopRuntime(task: WorkTaskRecord): Promise<void> {
    const taskId = assertValidTaskId(task.id);
    const active = this.activeProcesses.get(taskId);
    if (active) {
      for (const child of [...active]) {
        if (child.pid) {
          await terminateProcessGroup(child.pid);
        }
      }
      this.activeProcesses.delete(taskId);
    }
    const previewPid = this.readPreviewPid(taskId);
    if (previewPid) {
      await terminateProcessGroup(previewPid);
    }
    try {
      fs.rmSync(this.taskPreviewPidFile(taskId), { force: true });
    } catch {
      // Best-effort cleanup.
    }
  }

  async removeRuntime(task: WorkTaskRecord): Promise<void> {
    await this.stopRuntime(task);
  }

  async removeTaskResources(task: WorkTaskRecord): Promise<void> {
    const taskId = assertValidTaskId(task.id);
    await this.stopRuntime(task);
    if (!task.hostPath) {
      try {
        const workspaceRoot = this.getWorkspaceRoot(task);
        fs.rmSync(workspaceRoot, { recursive: true, force: true });
      } catch (error) {
        logger.warn(
          `Could not remove local workspace directory for task ${taskId}:`,
          error
        );
      }
    }
    fs.rmSync(this.taskRuntimeDir(taskId), { recursive: true, force: true });
    fs.rmSync(this.taskMetadataPath(taskId), { force: true });
    this.previewPorts.delete(taskId);
  }

  async exec(
    task: WorkTaskRecord,
    command: string[],
    options: WorkExecOptions = {}
  ): Promise<ProcessResult> {
    assertWorkExecutionAllowed();
    if (!Array.isArray(command) || command.length === 0 || !command[0]) {
      throw new WorkRuntimeError(
        'Cannot execute an empty command.',
        400,
        'WORK_INVALID_COMMAND'
      );
    }
    const taskId = assertValidTaskId(task.id);
    await this.ensureRuntime(task, options.abortSignal);
    const cwd = this.resolveExecWorkdir(task, options.workdir);
    const env = this.buildSandboxEnv(task);
    const timeoutMs = options.timeoutMs ?? config.commandTimeoutMs;
    const maxOutputChars = options.maxOutputChars ?? config.maxOutputChars;

    return new Promise((resolve, reject) => {
      let stdout = '';
      let stderr = '';
      let truncated = false;
      let settled = false;
      let timedOut = false;
      let aborted = false;

      const append = (current: string, chunk: Buffer): string => {
        if (current.length >= maxOutputChars) {
          truncated = true;
          return current;
        }
        const text = chunk.toString('utf8');
        const remaining = maxOutputChars - current.length;
        if (text.length > remaining) {
          truncated = true;
          return current + text.slice(0, remaining);
        }
        return current + text;
      };

      const child = spawn(command[0], command.slice(1), {
        cwd,
        env,
        detached: true,
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      this.trackProcess(taskId, child);

      const finish = (fn: () => void) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        options.abortSignal?.removeEventListener('abort', onAbort);
        fn();
      };

      const killChild = () => {
        if (child.pid) {
          killProcessGroup(child.pid, 'SIGKILL');
        } else {
          child.kill('SIGKILL');
        }
      };

      const timer = setTimeout(() => {
        timedOut = true;
        killChild();
      }, timeoutMs);

      const onAbort = () => {
        aborted = true;
        killChild();
      };

      if (options.abortSignal) {
        if (options.abortSignal.aborted) {
          aborted = true;
          killChild();
        } else {
          options.abortSignal.addEventListener('abort', onAbort, {
            once: true,
          });
        }
      }

      child.stdout.on('data', (chunk: Buffer) => {
        stdout = append(stdout, chunk);
      });
      child.stderr.on('data', (chunk: Buffer) => {
        stderr = append(stderr, chunk);
      });
      child.stdin.on('error', () => undefined);
      if (options.input !== undefined) {
        child.stdin.end(options.input);
      } else {
        child.stdin.end();
      }

      child.once('error', error => {
        finish(() => {
          reject(
            new WorkRuntimeError(
              `Failed to run "${command[0]}": ${error.message}`,
              503,
              'WORK_COMMAND_FAILED'
            )
          );
        });
      });

      child.once('close', (code, signal) => {
        finish(() => {
          if (aborted) {
            reject(
              new WorkRuntimeError(
                'The command was cancelled.',
                409,
                'WORK_COMMAND_ABORTED'
              )
            );
            return;
          }
          if (timedOut) {
            reject(
              new WorkRuntimeError(
                `Command exceeded ${Math.round(timeoutMs / 1000)}s limit.`,
                408,
                'WORK_COMMAND_TIMEOUT'
              )
            );
            return;
          }
          const exitCode = code ?? (signal ? 128 : 1);
          if (exitCode !== 0 && !options.acceptFailure) {
            reject(
              new WorkRuntimeError(
                stderr.trim() || stdout.trim() || 'Work command failed.',
                503,
                'WORK_COMMAND_FAILED'
              )
            );
            return;
          }
          resolve({
            exitCode,
            stdout,
            stderr,
            truncated,
            ...(signal ? { signal } : {}),
          });
        });
      });
    });
  }

  async openProcess(
    task: WorkTaskRecord,
    command: string[],
    options: WorkProcessOptions = {}
  ): Promise<WorkSandboxProcess> {
    assertWorkExecutionAllowed();
    if (!Array.isArray(command) || command.length === 0 || !command[0]) {
      throw new WorkRuntimeError(
        'Cannot start an empty sandbox process.',
        400,
        'WORK_INVALID_COMMAND'
      );
    }
    const taskId = assertValidTaskId(task.id);
    await this.ensureRuntime(task);
    const cwd = this.resolveExecWorkdir(task, options.workdir);
    const env = this.buildSandboxEnv(task, options.env);
    const child = spawn(command[0], command.slice(1), {
      cwd,
      env,
      detached: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    this.trackProcess(taskId, child);
    const exited = new Promise<number | null>(resolve => {
      child.once('error', error => {
        logger.warn(`Local Work process failed: ${error.message}`);
        resolve(null);
      });
      child.once('close', code => {
        resolve(code);
      });
    });
    child.stdin.on('error', () => undefined);
    return {
      stdin: child.stdin,
      stdout: child.stdout,
      stderr: child.stderr,
      exited,
      kill: () => {
        if (child.pid) {
          killProcessGroup(child.pid, 'SIGKILL');
        } else if (child.exitCode === null && child.signalCode === null) {
          child.kill('SIGKILL');
        }
      },
    };
  }

  async previewEndpoint(
    task: WorkTaskRecord
  ): Promise<{ host: string; port: number } | undefined> {
    const taskId = assertValidTaskId(task.id);
    const port = this.getPreviewPort(task);
    const pid = this.readPreviewPid(taskId);
    if (pid && isPidAlive(pid)) {
      return { host: '127.0.0.1', port };
    }
    if (await canConnectLoopback(port)) {
      return { host: '127.0.0.1', port };
    }
    return undefined;
  }

  async screenEndpoint(): Promise<undefined> {
    return undefined;
  }

  async audioEndpoint(): Promise<undefined> {
    return undefined;
  }

  async listManaged(): Promise<DiscoveredWorkContainer[]> {
    if (!fs.existsSync(this.metadataDir)) return [];
    const entries = fs.readdirSync(this.metadataDir, { withFileTypes: true });
    const list: DiscoveredWorkContainer[] = [];
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith('.json')) continue;
      try {
        const meta = JSON.parse(
          fs.readFileSync(path.join(this.metadataDir, entry.name), 'utf8')
        ) as LocalWorkspaceMetadata;
        const pid = this.readPreviewPid(meta.taskId);
        const running =
          Boolean(pid && isPidAlive(pid)) ||
          Boolean(this.activeProcesses.get(meta.taskId)?.size);
        list.push({
          name: meta.containerName,
          taskId: meta.taskId,
          running,
        });
      } catch {
        // Ignore corrupt metadata file.
      }
    }
    return list;
  }

  async removeOrphan(name: string): Promise<void> {
    if (!SAFE_CONTAINER_NAME_PATTERN.test(name)) return;
    if (!fs.existsSync(this.metadataDir)) return;
    const entries = fs.readdirSync(this.metadataDir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith('.json')) continue;
      const metaPath = path.join(this.metadataDir, entry.name);
      try {
        const meta = JSON.parse(
          fs.readFileSync(metaPath, 'utf8')
        ) as LocalWorkspaceMetadata;
        if (meta.containerName !== name) continue;
        const pid = this.readPreviewPid(meta.taskId);
        if (pid) await terminateProcessGroup(pid);
        fs.rmSync(this.taskRuntimeDir(meta.taskId), {
          recursive: true,
          force: true,
        });
        fs.rmSync(metaPath, { force: true });
      } catch {
        // Best-effort cleanup.
      }
    }
  }

  async listWorkspaces(): Promise<{ name: string; taskId: string }[]> {
    if (!fs.existsSync(this.metadataDir)) return [];
    const entries = fs.readdirSync(this.metadataDir, { withFileTypes: true });
    const items: { name: string; taskId: string }[] = [];
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith('.json')) continue;
      try {
        const meta = JSON.parse(
          fs.readFileSync(path.join(this.metadataDir, entry.name), 'utf8')
        ) as LocalWorkspaceMetadata;
        if (fs.existsSync(meta.workspaceRoot)) {
          items.push({ name: meta.volumeName, taskId: meta.taskId });
        }
      } catch {
        // Ignore unreadable entries.
      }
    }
    return items;
  }

  terminalUnavailableReason(): string | null {
    const policy = evaluateWorkIsolationPolicy();
    if (!policy.allowed) {
      return policy.reason ?? 'Work execution is disabled.';
    }
    if (!fs.existsSync('/bin/bash')) {
      return '/bin/bash is not installed on this host.';
    }
    return null;
  }

  async openTerminal(
    containerName: string,
    signal?: AbortSignal
  ): Promise<WorkTerminalTransport> {
    assertWorkExecutionAllowed();
    signal?.throwIfAborted();
    if (!SAFE_CONTAINER_NAME_PATTERN.test(containerName)) {
      throw new WorkRuntimeError(
        'Invalid Work container name for terminal.',
        400,
        'WORK_TERMINAL_UNAVAILABLE'
      );
    }
    let matched: LocalWorkspaceMetadata | undefined;
    if (fs.existsSync(this.metadataDir)) {
      for (const entry of fs.readdirSync(this.metadataDir, {
        withFileTypes: true,
      })) {
        if (!entry.isFile() || !entry.name.endsWith('.json')) continue;
        try {
          const parsed = JSON.parse(
            fs.readFileSync(path.join(this.metadataDir, entry.name), 'utf8')
          ) as LocalWorkspaceMetadata;
          if (parsed.containerName === containerName) {
            matched = parsed;
            break;
          }
        } catch {
          // Ignore malformed files.
        }
      }
    }
    if (!matched) {
      throw new WorkRuntimeError(
        'Local workspace for this task has not been initialized yet.',
        404,
        'WORK_TERMINAL_UNAVAILABLE'
      );
    }

    const fakeTask = {
      id: matched.taskId,
      userId: matched.userId,
      title: matched.taskId,
      model: '',
      providerType: 'plugin',
      status: 'idle',
      networkEnabled: true,
      volumeName: matched.volumeName,
      containerName: matched.containerName,
      previewStatus: 'stopped',
      isAgent: false,
      createdAt: matched.createdAt,
      updatedAt: matched.createdAt,
    } satisfies WorkTaskRecord;

    fs.mkdirSync(matched.workspaceRoot, { recursive: true, mode: 0o750 });
    const env = this.buildSandboxEnv(fakeTask);
    const hasScript = fs.existsSync('/usr/bin/script');
    const command = hasScript ? '/usr/bin/script' : '/bin/bash';
    const args = hasScript ? ['-qfc', '/bin/bash -l', '/dev/null'] : ['-l'];

    const child = spawn(command, args, {
      cwd: matched.workspaceRoot,
      env,
      detached: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    this.trackProcess(matched.taskId, child);

    const stream = new Duplex({
      write(chunk, _encoding, callback) {
        if (child.stdin.writable) {
          child.stdin.write(chunk, err => callback(err ?? undefined));
        } else {
          callback();
        }
      },
      final(callback) {
        child.stdin.end();
        callback();
      },
      read() {
        // Data is pushed below as stdout/stderr emit.
      },
      destroy(err, callback) {
        if (child.pid) {
          killProcessGroup(child.pid, 'SIGKILL');
        } else {
          child.kill('SIGKILL');
        }
        callback(err);
      },
    });

    child.stdout.on('data', (chunk: Buffer) => {
      stream.push(chunk);
    });
    child.stderr.on('data', (chunk: Buffer) => {
      stream.push(chunk);
    });
    child.once('close', () => {
      stream.push(null);
      if (!stream.destroyed) {
        stream.destroy();
      }
    });
    child.once('error', error => {
      if (!stream.destroyed) {
        stream.destroy(error);
      }
    });
    if (signal) {
      signal.addEventListener(
        'abort',
        () => {
          stream.destroy();
        },
        { once: true }
      );
    }

    return {
      stream,
      resize: async (cols: number, rows: number) => {
        if (
          child.stdin.writable &&
          Number.isInteger(cols) &&
          Number.isInteger(rows) &&
          cols > 0 &&
          rows > 0
        ) {
          // Best-effort stty resize when inside a PTY.
          try {
            if (!hasScript) return;
          } catch {
            // Cosmetic only.
          }
        }
      },
    };
  }
}
