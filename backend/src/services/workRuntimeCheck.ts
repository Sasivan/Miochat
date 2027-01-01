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
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export type WorkRuntimeToolName =
  | 'python3'
  | 'python'
  | 'pip3'
  | 'node'
  | 'npm'
  | 'npx'
  | 'tsc'
  | 'java'
  | 'javac'
  | 'mvn'
  | 'gcc'
  | 'g++'
  | 'clang'
  | 'go'
  | 'rustc'
  | 'cargo'
  | 'php'
  | 'ruby'
  | 'git'
  | 'docker'
  | 'bash';

export interface WorkRuntimeToolProbe {
  name: WorkRuntimeToolName;
  installed: boolean;
  command: string;
  version?: string;
  unavailableReason?: string;
}

export interface WorkRuntimeToolchainReport {
  checkedAt: number;
  platform: NodeJS.Platform;
  arch: string;
  tools: Record<WorkRuntimeToolName, WorkRuntimeToolProbe>;
}

const TOOL_SPECS: ReadonlyArray<{
  name: WorkRuntimeToolName;
  command: string;
  args: string[];
}> = [
  { name: 'python3', command: 'python3', args: ['--version'] },
  { name: 'python', command: 'python', args: ['--version'] },
  { name: 'pip3', command: 'pip3', args: ['--version'] },
  { name: 'node', command: 'node', args: ['--version'] },
  { name: 'npm', command: 'npm', args: ['--version'] },
  { name: 'npx', command: 'npx', args: ['--version'] },
  { name: 'tsc', command: 'tsc', args: ['--version'] },
  { name: 'java', command: 'java', args: ['-version'] },
  { name: 'javac', command: 'javac', args: ['-version'] },
  { name: 'mvn', command: 'mvn', args: ['--version'] },
  { name: 'gcc', command: 'gcc', args: ['--version'] },
  { name: 'g++', command: 'g++', args: ['--version'] },
  { name: 'clang', command: 'clang', args: ['--version'] },
  { name: 'go', command: 'go', args: ['version'] },
  { name: 'rustc', command: 'rustc', args: ['--version'] },
  { name: 'cargo', command: 'cargo', args: ['--version'] },
  { name: 'php', command: 'php', args: ['--version'] },
  { name: 'ruby', command: 'ruby', args: ['--version'] },
  { name: 'git', command: 'git', args: ['--version'] },
  { name: 'docker', command: 'docker', args: ['--version'] },
  { name: 'bash', command: 'bash', args: ['--version'] },
];

const PROBE_CACHE_TTL_MS = 30_000;
let cachedReport: WorkRuntimeToolchainReport | null = null;

async function probeSingleTool(spec: {
  name: WorkRuntimeToolName;
  command: string;
  args: string[];
}): Promise<WorkRuntimeToolProbe> {
  try {
    const { stdout, stderr } = await execFileAsync(spec.command, spec.args, {
      timeout: 2_500,
      maxBuffer: 32_768,
    });
    const combined = `${stdout || ''}\n${stderr || ''}`
      .split(/\r?\n/)
      .map(line => line.trim())
      .find(Boolean);
    return {
      name: spec.name,
      installed: true,
      command: spec.command,
      version: combined ? combined.slice(0, 160) : 'installed',
    };
  } catch (error) {
    const err = error as NodeJS.ErrnoException;
    const reason =
      err?.code === 'ENOENT'
        ? `"${spec.command}" is not installed on PATH.`
        : err?.message || `Failed to probe "${spec.command}".`;
    return {
      name: spec.name,
      installed: false,
      command: spec.command,
      unavailableReason: reason,
    };
  }
}

export async function probeWorkRuntimeToolchains(options?: {
  forceRefresh?: boolean;
}): Promise<WorkRuntimeToolchainReport> {
  const now = Date.now();
  if (
    !options?.forceRefresh &&
    cachedReport &&
    now - cachedReport.checkedAt < PROBE_CACHE_TTL_MS
  ) {
    return cachedReport;
  }
  const results = await Promise.all(TOOL_SPECS.map(probeSingleTool));
  const tools = {} as Record<WorkRuntimeToolName, WorkRuntimeToolProbe>;
  for (const probe of results) {
    tools[probe.name] = probe;
  }
  const report: WorkRuntimeToolchainReport = {
    checkedAt: now,
    platform: process.platform,
    arch: process.arch,
    tools,
  };
  cachedReport = report;
  return report;
}

export function clearWorkRuntimeToolchainCache(): void {
  cachedReport = null;
}

export function formatToolchainSummaryForPrompt(
  report: WorkRuntimeToolchainReport
): string {
  const available: string[] = [];
  const unavailable: string[] = [];
  for (const tool of Object.values(report.tools)) {
    if (tool.installed) {
      available.push(
        tool.version ? `${tool.name} (${tool.version})` : tool.name
      );
    } else {
      unavailable.push(tool.name);
    }
  }
  return [
    `Available runtimes: ${available.length > 0 ? available.join(', ') : 'none'}`,
    `Unavailable runtimes (not installed on host): ${unavailable.length > 0 ? unavailable.join(', ') : 'none'}`,
  ].join('\n');
}

export type LanguageReadinessStatus = 'ready' | 'partial' | 'missing';

export interface LanguageReadinessEntry {
  language: string;
  label: string;
  status: LanguageReadinessStatus;
  detectedTools: WorkRuntimeToolName[];
  missingTools: WorkRuntimeToolName[];
  setupNote: string;
}

const LANGUAGE_SPECS: ReadonlyArray<{
  language: string;
  label: string;
  primaryAny: WorkRuntimeToolName[];
  recommended: WorkRuntimeToolName[];
  installHint: string;
}> = [
  {
    language: 'python',
    label: 'Python',
    primaryAny: ['python3', 'python'],
    recommended: ['python3', 'pip3'],
    installHint:
      'System Python/pip installation requires administrator permission.',
  },
  {
    language: 'javascript',
    label: 'JavaScript / TypeScript',
    primaryAny: ['node'],
    recommended: ['node', 'npm', 'npx', 'tsc'],
    installHint:
      'Node.js is used for JS/TS execution; install missing toolchain packages explicitly.',
  },
  {
    language: 'java',
    label: 'Java',
    primaryAny: ['java'],
    recommended: ['java', 'javac', 'mvn'],
    installHint: 'JDK/Maven installation requires administrator permission.',
  },
  {
    language: 'c_cpp',
    label: 'C / C++',
    primaryAny: ['gcc', 'g++', 'clang'],
    recommended: ['gcc', 'g++'],
    installHint:
      'Compiler toolchain installation requires administrator permission.',
  },
  {
    language: 'go',
    label: 'Go',
    primaryAny: ['go'],
    recommended: ['go'],
    installHint: 'Go toolchain installation requires administrator permission.',
  },
  {
    language: 'rust',
    label: 'Rust',
    primaryAny: ['rustc'],
    recommended: ['rustc', 'cargo'],
    installHint:
      'Install Rust explicitly via rustup; system-wide installs require admin permission.',
  },
  {
    language: 'php',
    label: 'PHP',
    primaryAny: ['php'],
    recommended: ['php'],
    installHint: 'PHP installation requires administrator permission.',
  },
  {
    language: 'ruby',
    label: 'Ruby',
    primaryAny: ['ruby'],
    recommended: ['ruby'],
    installHint: 'Ruby installation requires administrator permission.',
  },
];

export function buildLanguageReadinessMatrix(
  report: WorkRuntimeToolchainReport
): LanguageReadinessEntry[] {
  return LANGUAGE_SPECS.map(spec => {
    const allChecks = Array.from(
      new Set<WorkRuntimeToolName>([...spec.primaryAny, ...spec.recommended])
    );
    const detectedTools = allChecks.filter(t => report.tools[t]?.installed);
    const missingTools = spec.recommended.filter(
      t => !report.tools[t]?.installed
    );
    const hasPrimary = spec.primaryAny.some(t => report.tools[t]?.installed);
    const hasAllRecommended = missingTools.length === 0;
    const status: LanguageReadinessStatus = !hasPrimary
      ? 'missing'
      : hasAllRecommended
        ? 'ready'
        : 'partial';
    return {
      language: spec.language,
      label: spec.label,
      status,
      detectedTools,
      missingTools,
      setupNote:
        status === 'ready'
          ? 'Ready to execute.'
          : status === 'partial'
            ? `Available with limited tooling (missing: ${missingTools.join(', ')}). ${spec.installHint}`
            : `Not installed on host. ${spec.installHint}`,
    };
  });
}
