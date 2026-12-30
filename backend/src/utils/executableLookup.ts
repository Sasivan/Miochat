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
import * as fs from 'node:fs';
import * as fsp from 'node:fs/promises';
import * as path from 'node:path';

const SAFE_EXECUTABLE_NAME = /^[a-zA-Z0-9._-]+$/;
const DEFAULT_WINDOWS_PATHEXT = ['.EXE', '.COM', '.BAT', '.CMD'];

export interface ExecutableLookupOptions {
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
  statSyncFn?: (target: string) => fs.Stats;
  accessSyncFn?: (target: string, mode: number) => void;
  statFn?: (target: string) => Promise<fs.Stats>;
  accessFn?: (target: string, mode: number) => Promise<void>;
  execFn?: (
    binary: string,
    args: readonly string[]
  ) => Promise<{ stdout: string; stderr: string }>;
}

function defaultExec(
  binary: string,
  args: readonly string[]
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    execFile(
      binary,
      [...args],
      {
        shell: false,
        windowsHide: true,
        timeout: 3000,
        maxBuffer: 64 * 1024,
      },
      (err, stdout, stderr) => {
        if (err) {
          reject(err);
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

function readPathEntries(
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform
): string[] {
  const delimiter =
    platform === 'win32' ? path.win32.delimiter : path.posix.delimiter;
  const raw = env.PATH ?? env.Path ?? env.path ?? '';
  return raw
    .split(delimiter)
    .map(entry => entry.trim().replace(/^"(.*)"$/, '$1'))
    .filter(Boolean);
}

function buildWindowsCandidates(
  dir: string,
  name: string,
  env: NodeJS.ProcessEnv
): string[] {
  const pathextRaw = env.PATHEXT ?? DEFAULT_WINDOWS_PATHEXT.join(';');
  const extensions = pathextRaw
    .split(';')
    .map(ext => ext.trim())
    .filter(Boolean)
    .map(ext => (ext.startsWith('.') ? ext : `.${ext}`));

  // Prefer native executables over batch shims when both exist, while keeping
  // any remaining PATHEXT entries in order.
  const orderedExts = [
    ...DEFAULT_WINDOWS_PATHEXT.filter(ext =>
      extensions.some(e => e.toUpperCase() === ext)
    ),
    ...extensions.filter(
      ext => !DEFAULT_WINDOWS_PATHEXT.includes(ext.toUpperCase())
    ),
  ];
  const effectiveExts =
    orderedExts.length > 0 ? orderedExts : DEFAULT_WINDOWS_PATHEXT;

  const hasKnownExt = effectiveExts.some(ext =>
    name.toLowerCase().endsWith(ext.toLowerCase())
  );
  if (hasKnownExt || path.extname(name)) {
    return [
      path.win32.join(dir, name),
      ...effectiveExts.map(ext => path.win32.join(dir, `${name}${ext}`)),
    ];
  }
  return [
    ...effectiveExts.map(ext => path.win32.join(dir, `${name}${ext}`)),
    path.win32.join(dir, name),
  ];
}

export function resolveExecutablePathSync(
  name: string,
  options: ExecutableLookupOptions = {}
): string | null {
  if (!SAFE_EXECUTABLE_NAME.test(name)) return null;
  const platform = options.platform ?? process.platform;
  const env = options.env ?? process.env;
  const statSyncFn = options.statSyncFn ?? fs.statSync;
  const accessSyncFn = options.accessSyncFn ?? fs.accessSync;
  const pathDirs = readPathEntries(env, platform);

  if (platform === 'win32') {
    for (const dir of pathDirs) {
      for (const candidate of buildWindowsCandidates(dir, name, env)) {
        try {
          const stats = statSyncFn(candidate);
          if (stats.isFile()) return candidate;
        } catch {
          // Continue scanning PATH entries
        }
      }
    }
    return null;
  }

  for (const dir of pathDirs) {
    const candidate = path.posix.join(dir, name);
    try {
      const stats = statSyncFn(candidate);
      if (!stats.isFile()) continue;
      accessSyncFn(candidate, fs.constants.X_OK);
      return candidate;
    } catch {
      // Continue scanning PATH entries
    }
  }
  return null;
}

export async function resolveExecutablePath(
  name: string,
  options: ExecutableLookupOptions = {}
): Promise<string | null> {
  if (!SAFE_EXECUTABLE_NAME.test(name)) return null;
  const platform = options.platform ?? process.platform;
  const env = options.env ?? process.env;
  const statFn = options.statFn ?? fsp.stat;
  const accessFn = options.accessFn ?? fsp.access;
  const execFn = options.execFn ?? defaultExec;
  const pathDirs = readPathEntries(env, platform);

  if (platform === 'win32') {
    for (const dir of pathDirs) {
      for (const candidate of buildWindowsCandidates(dir, name, env)) {
        try {
          const stats = await statFn(candidate);
          if (stats.isFile()) return candidate;
        } catch {
          // Continue scanning PATH entries
        }
      }
    }
    try {
      const res = await execFn('where.exe', [name]);
      const matches = res.stdout
        .split(/\r?\n/)
        .map(line => line.trim())
        .filter(Boolean);
      return matches[0] || null;
    } catch {
      return null;
    }
  }

  for (const dir of pathDirs) {
    const candidate = path.posix.join(dir, name);
    try {
      const stats = await statFn(candidate);
      if (!stats.isFile()) continue;
      await accessFn(candidate, fs.constants.X_OK);
      return candidate;
    } catch {
      // Continue scanning PATH entries
    }
  }

  try {
    const res = await execFn('which', [name]);
    const matches = res.stdout
      .split(/\r?\n/)
      .map(line => line.trim())
      .filter(Boolean);
    return matches[0] || null;
  } catch {
    return null;
  }
}
