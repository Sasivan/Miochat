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

import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';

export class ProcessingJobError extends Error {
  readonly code: string;
  readonly httpStatus: number;
  readonly retryable: boolean;

  constructor(
    code: string,
    httpStatus: number,
    message: string,
    retryable = false
  ) {
    super(message);
    this.name = 'ProcessingJobError';
    this.code = code;
    this.httpStatus = httpStatus;
    this.retryable = retryable;
  }
}

export async function withIsolatedTempDir<T>(
  prefix: string,
  fn: (dir: string) => Promise<T>
): Promise<T> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  try {
    return await fn(dir);
  } finally {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}

export interface ExecBinaryOptions {
  cwd?: string;
  timeoutMs?: number;
  maxBuffer?: number;
  signal?: AbortSignal;
}

export function execBinary(
  binary: string,
  args: readonly string[],
  options: ExecBinaryOptions = {}
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    if (options.signal?.aborted) {
      reject(new ProcessingJobError('JOB_CANCELLED', 499, 'Cancelled'));
      return;
    }

    execFile(
      binary,
      [...args],
      {
        cwd: options.cwd,
        shell: false,
        windowsHide: true,
        timeout: options.timeoutMs ?? 30000,
        maxBuffer: options.maxBuffer ?? 8 * 1024 * 1024,
        signal: options.signal,
      },
      (err, stdout, stderr) => {
        if (err) {
          const aborted =
            options.signal?.aborted ||
            (err as NodeJS.ErrnoException).code === 'ABORT_ERR' ||
            err.name === 'AbortError';
          if (aborted) {
            reject(
              new ProcessingJobError('JOB_CANCELLED', 499, 'Cancelled')
            );
            return;
          }
          reject(
            new ProcessingJobError(
              'BINARY_EXEC_FAILED',
              500,
              `${binary} failed: ${stderr || err.message}`,
              false
            )
          );
          return;
        }
        resolve({
          stdout: String(stdout ?? ''),
          stderr: String(stderr ?? ''),
        });
      }
    );
  });
}

export async function hasBinary(name: string): Promise<boolean> {
  try {
    await execBinary('which', [name], {
      timeoutMs: 3000,
      maxBuffer: 64 * 1024,
    });
    return true;
  } catch {
    return false;
  }
}

function sleepWithSignal(ms: number, signal: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new ProcessingJobError('JOB_CANCELLED', 499, 'Cancelled'));
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new ProcessingJobError('JOB_CANCELLED', 499, 'Cancelled'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

export type ProcessingJobStatus =
  | 'queued'
  | 'running'
  | 'completed'
  | 'failed'
  | 'cancelled';

export interface ProcessingJobRecord<T = unknown> {
  id: string;
  userId: string;
  kind: 'document' | 'media';
  status: ProcessingJobStatus;
  attempts: number;
  maxRetries: number;
  progress: number;
  idempotencyKey?: string;
  cacheHit?: boolean;
  result?: T;
  error?: {
    code: string;
    httpStatus: number;
    message: string;
  };
  createdAt: number;
  updatedAt: number;
  finishedAt?: number;
}

export interface SubmitJobOptions<T> {
  userId: string;
  kind: 'document' | 'media';
  idempotencyKey?: string;
  maxRetries?: number;
  retryDelayMs?: number;
  run: (ctx: { signal: AbortSignal; attempt: number }) => Promise<T>;
}

export function buildIdempotencyKey(
  buffer: Buffer,
  optionsPayload: Record<string, unknown> = {}
): string {
  const bytesHash = createHash('sha256').update(buffer).digest('hex');
  const optsHash = createHash('sha256')
    .update(
      JSON.stringify(optionsPayload, Object.keys(optionsPayload).sort())
    )
    .digest('hex')
    .slice(0, 16);
  return `${bytesHash}:${optsHash}`;
}

export class ProcessingJobRegistry {
  private readonly jobs = new Map<string, ProcessingJobRecord<unknown>>();
  private readonly controllers = new Map<string, AbortController>();
  private readonly idempotencyIndex = new Map<string, string>();
  private readonly completions = new Map<
    string,
    Promise<ProcessingJobRecord<unknown>>
  >();
  private readonly maxJobs: number;

  constructor(maxJobs = 500) {
    this.maxJobs = maxJobs;
  }

  private evictOldestIfNeeded(): void {
    while (this.jobs.size >= this.maxJobs) {
      const oldestKey = this.jobs.keys().next().value;
      if (!oldestKey) break;
      const old = this.jobs.get(oldestKey);
      if (old?.idempotencyKey) {
        this.idempotencyIndex.delete(`${old.userId}::${old.idempotencyKey}`);
      }
      this.jobs.delete(oldestKey);
      this.controllers.delete(oldestKey);
      this.completions.delete(oldestKey);
    }
  }

  submit<T>(options: SubmitJobOptions<T>): {
    job: ProcessingJobRecord<T>;
    promise: Promise<ProcessingJobRecord<T>>;
    cacheHit: boolean;
  } {
    const scopedIdem = options.idempotencyKey
      ? `${options.userId}::${options.idempotencyKey}`
      : undefined;
    if (scopedIdem) {
      const existingId = this.idempotencyIndex.get(scopedIdem);
      if (existingId) {
        const existingJob = this.jobs.get(existingId) as
          | ProcessingJobRecord<T>
          | undefined;
        if (
          existingJob &&
          existingJob.status !== 'cancelled' &&
          existingJob.status !== 'failed'
        ) {
          const existingPromise = (this.completions.get(existingId) ??
            Promise.resolve(existingJob)) as Promise<ProcessingJobRecord<T>>;
          return {
            job: { ...existingJob, cacheHit: true },
            promise: existingPromise.then(rec => ({ ...rec, cacheHit: true })),
            cacheHit: true,
          };
        }
      }
    }

    this.evictOldestIfNeeded();

    const id = randomUUID();
    const now = Date.now();
    const maxRetries = Math.min(Math.max(options.maxRetries ?? 2, 0), 3);
    const retryDelayMs = options.retryDelayMs ?? 150;
    const ctrl = new AbortController();
    const record: ProcessingJobRecord<T> = {
      id,
      userId: options.userId,
      kind: options.kind,
      status: 'queued',
      attempts: 0,
      maxRetries,
      progress: 0,
      ...(options.idempotencyKey
        ? { idempotencyKey: options.idempotencyKey }
        : {}),
      createdAt: now,
      updatedAt: now,
    };

    this.jobs.set(id, record as ProcessingJobRecord<unknown>);
    this.controllers.set(id, ctrl);
    if (scopedIdem) {
      this.idempotencyIndex.set(scopedIdem, id);
    }

    const promise = (async (): Promise<ProcessingJobRecord<T>> => {
      record.status = 'running';
      record.updatedAt = Date.now();

      for (let attempt = 1; attempt <= maxRetries + 1; attempt += 1) {
        if (ctrl.signal.aborted) {
          record.status = 'cancelled';
          record.updatedAt = Date.now();
          record.finishedAt = Date.now();
          if (scopedIdem) this.idempotencyIndex.delete(scopedIdem);
          return record;
        }

        record.attempts = attempt;
        record.updatedAt = Date.now();

        try {
          const result = await options.run({ signal: ctrl.signal, attempt });
          if (ctrl.signal.aborted) {
            record.status = 'cancelled';
            record.updatedAt = Date.now();
            record.finishedAt = Date.now();
            if (scopedIdem) this.idempotencyIndex.delete(scopedIdem);
            return record;
          }
          record.status = 'completed';
          record.progress = 100;
          record.result = result;
          record.updatedAt = Date.now();
          record.finishedAt = Date.now();
          return record;
        } catch (err) {
          if (
            ctrl.signal.aborted ||
            (err instanceof ProcessingJobError && err.code === 'JOB_CANCELLED')
          ) {
            record.status = 'cancelled';
            record.updatedAt = Date.now();
            record.finishedAt = Date.now();
            if (scopedIdem) this.idempotencyIndex.delete(scopedIdem);
            return record;
          }

          const isRetryable =
            err instanceof ProcessingJobError && err.retryable === true;
          if (isRetryable && attempt <= maxRetries) {
            const backoff = retryDelayMs * 2 ** (attempt - 1);
            try {
              await sleepWithSignal(backoff, ctrl.signal);
              continue;
            } catch {
              record.status = 'cancelled';
              record.updatedAt = Date.now();
              record.finishedAt = Date.now();
              if (scopedIdem) this.idempotencyIndex.delete(scopedIdem);
              return record;
            }
          }

          record.status = 'failed';
          record.updatedAt = Date.now();
          record.finishedAt = Date.now();
          record.error = {
            code:
              err instanceof ProcessingJobError
                ? err.code
                : 'PROCESSING_FAILED',
            httpStatus:
              err instanceof ProcessingJobError ? err.httpStatus : 500,
            message: err instanceof Error ? err.message : String(err),
          };
          if (scopedIdem) this.idempotencyIndex.delete(scopedIdem);
          return record;
        }
      }

      return record;
    })();

    this.completions.set(
      id,
      promise as Promise<ProcessingJobRecord<unknown>>
    );
    return { job: record, promise, cacheHit: false };
  }

  getJob<T = unknown>(
    jobId: string,
    userId: string
  ): ProcessingJobRecord<T> | null {
    const job = this.jobs.get(jobId);
    if (!job || job.userId !== userId) return null;
    return job as ProcessingJobRecord<T>;
  }

  cancelJob(jobId: string, userId: string): ProcessingJobRecord | null {
    const job = this.jobs.get(jobId);
    if (!job || job.userId !== userId) return null;
    const ctrl = this.controllers.get(jobId);
    if (ctrl && !ctrl.signal.aborted) {
      ctrl.abort(new ProcessingJobError('JOB_CANCELLED', 499, 'Cancelled'));
    }
    if (job.status === 'queued' || job.status === 'running') {
      job.status = 'cancelled';
      job.updatedAt = Date.now();
      job.finishedAt = Date.now();
    }
    if (job.idempotencyKey) {
      this.idempotencyIndex.delete(`${job.userId}::${job.idempotencyKey}`);
    }
    return job;
  }
}

export const sharedProcessingJobs = new ProcessingJobRegistry();
