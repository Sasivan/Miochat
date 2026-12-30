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

import { createHash } from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import {
  DEFAULT_BENCHMARK_CASES,
  runBenchmarkSuite,
  type BenchmarkCaseResult,
  type BenchmarkSummary,
} from './benchmark.js';
import {
  sanitizeErrorMessage,
  type CapabilityFlag,
  type CapabilityName,
  type ProviderAdapter,
} from './contract.js';
import { DecisionRoutingService } from './decisionRouting.js';
import { ModelCapabilityIntelligenceService } from './modelIntelligence.js';
import { execBinary } from './processingJobs.js';
import { resolveDataDirectory } from '../../utils/dataDirectory.js';

export const PROMPTFOO_PINNED_VERSION = '0.128.0';
export const PROMPTFOO_LICENSE = 'MIT';
export const S3C_TEST_SET_VERSION = 's3c-v1.0.0';

export type EvaluationExecutionMode =
  | 'simulated'
  | 'promptfoo_cli'
  | 'live_provider';

export interface PromptfooCliStatus {
  available: boolean;
  binaryPath: string | null;
  detectedVersion: string | null;
  pinnedVersion: string;
  license: string;
  requiredForApp: false;
}

export interface PromptfooCliRunResult {
  status: 'completed' | 'cli_unavailable' | 'failed';
  executionMode: 'promptfoo_cli';
  simulated: boolean;
  available: boolean;
  pinnedVersion: string;
  license: string;
  detectedVersion: string | null;
  score: number | null;
  executedCount: number;
  errorCount: number;
  outputSummary: Record<string, unknown> | null;
  reason?: string;
  installHint: string;
}

export interface EvaluationRoutingCaseResult {
  caseId: string;
  passed: boolean;
  reason: string;
}

export interface EvaluationRunConfig {
  includeQuality?: boolean;
  includeRouting?: boolean;
  includeFallback?: boolean;
}

export interface EvaluationRunRecord {
  schemaVersion: 1;
  runId: string;
  userId?: string;
  ownerHash: string;
  providerId: string;
  modelId: string;
  testSetVersion: string;
  executionMode: EvaluationExecutionMode;
  status: 'completed' | 'incomplete' | 'failed';
  timestamp: string;
  config: {
    includeQuality: boolean;
    includeRouting: boolean;
    includeFallback: boolean;
    maxPromptPreviewChars: 0;
    configHash: string;
  };
  scores: {
    qualityScore: number | null;
    routingScore: number | null;
    fallbackSafetyScore: number | null;
    overallScore: number | null;
    executedCount: number;
    passedCount: number;
    failedCount: number;
    errorCount: number;
    missingCount: number;
    skippedCount: number;
    avgLatencyMs: number | null;
  };
  provenance: {
    harness: 's3c-evaluation-harness';
    executionMode: EvaluationExecutionMode;
    simulated: boolean;
    testSetVersion: string;
    configHash: string;
    promptfooVersion: string | null;
    runnerNote: string;
  };
  promptDigestsCount: number;
  promptDigests: string[];
  details: {
    qualityResults: BenchmarkCaseResult[];
    qualitySummary: BenchmarkSummary | null;
    routingResults: EvaluationRoutingCaseResult[];
    fallbackResults: EvaluationRoutingCaseResult[];
  };
}

export interface EvaluationBaselineRecord {
  schemaVersion: 1;
  baselineKey: string;
  ownerHash: string;
  runId: string;
  updatedAt: string;
  testSetVersion: string;
  executionMode: EvaluationExecutionMode;
  overallScore: number;
  configHash: string;
}

export interface EvaluationComparisonResult {
  comparable: boolean;
  baselineRunId: string;
  candidateRunId: string;
  executionModeMismatch: boolean;
  testSetVersionMismatch: boolean;
  warnings: string[];
  deltas: {
    overallDelta: number | null;
    qualityDelta: number | null;
    routingDelta: number | null;
    fallbackSafetyDelta: number | null;
    latencyDeltaMs: number | null;
  };
  regressions: string[];
  improvements: string[];
}

const SENSITIVE_FIELD_KEYS = new Set([
  'rawprompt',
  'prompt',
  'systemprompt',
  'userprompt',
  'apikey',
  'api_key',
  'authorization',
  'x-api-key',
  'password',
  'secret',
  'token',
  'confirmationtoken',
]);

export function redactEvaluationText(input: string): string {
  let out = sanitizeErrorMessage(input);
  out = out
    .replace(
      /\b(authorization|x-api-key|api[-_]?key|password|secret|token)\s*[:=]\s*([^\s,;]+)/gi,
      '$1=[REDACTED]'
    )
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[REDACTED_EMAIL]')
    .replace(/\b\d{3}-\d{2}-\d{4}\b/g, '[REDACTED_SSN]')
    .replace(
      /(?:\+?\d{1,3}[\s.-]?)?(?:\(\d{3}\)|\d{3})[\s.-]?\d{3}[\s.-]?\d{4}\b/g,
      '[REDACTED_PHONE]'
    );
  return out;
}

export function sha256Digest(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

export function redactEvaluationObject<T>(value: T): T {
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') {
    return redactEvaluationText(value) as T;
  }
  if (typeof value !== 'object') return value;
  if (Array.isArray(value)) {
    return value.map(item => redactEvaluationObject(item)) as T;
  }
  const out: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
    const lower = key.toLowerCase();
    if (lower === 'promptsha256') {
      out[key] = val;
      continue;
    }
    if (
      lower === 'rawprompt' ||
      lower === 'prompt' ||
      lower === 'systemprompt' ||
      lower === 'userprompt'
    ) {
      if (typeof val === 'string') {
        out[key] = `sha256:${sha256Digest(val)}`;
      } else {
        out[key] = '[REDACTED_PROMPT]';
      }
      continue;
    }
    if (SENSITIVE_FIELD_KEYS.has(lower)) {
      out[key] = '[REDACTED]';
      continue;
    }
    out[key] = redactEvaluationObject(val);
  }
  return out as T;
}

export async function detectBinaryPath(name: string): Promise<string | null> {
  if (!/^[a-zA-Z0-9._-]+$/.test(name)) return null;
  try {
    const res = await execBinary('which', [name], {
      timeoutMs: 3000,
      maxBuffer: 64 * 1024,
    });
    const resolved = res.stdout.trim().split('\n')[0]?.trim();
    return resolved || null;
  } catch {
    return null;
  }
}

export async function detectPromptfooCli(
  detectFn: (name: string) => Promise<string | null> = detectBinaryPath,
  execFn: typeof execBinary = execBinary
): Promise<PromptfooCliStatus> {
  const binaryPath = await detectFn('promptfoo');
  if (!binaryPath) {
    return {
      available: false,
      binaryPath: null,
      detectedVersion: null,
      pinnedVersion: PROMPTFOO_PINNED_VERSION,
      license: PROMPTFOO_LICENSE,
      requiredForApp: false,
    };
  }
  let detectedVersion: string | null = null;
  try {
    const ver = await execFn(binaryPath, ['--version'], { timeoutMs: 5000 });
    detectedVersion = ver.stdout.trim().split(/\s+/)[0] || null;
  } catch {
    detectedVersion = null;
  }
  return {
    available: true,
    binaryPath,
    detectedVersion,
    pinnedVersion: PROMPTFOO_PINNED_VERSION,
    license: PROMPTFOO_LICENSE,
    requiredForApp: false,
  };
}

function assertPathInsideRoot(
  targetPath: string,
  allowedRoot: string
): string {
  const resolvedRoot = path.resolve(allowedRoot);
  const resolvedTarget = path.resolve(targetPath);
  const rel = path.relative(resolvedRoot, resolvedTarget);
  if (rel.startsWith('..') || path.isAbsolute(rel) || rel === '') {
    throw new Error(
      `Path "${targetPath}" escapes allowed root "${allowedRoot}"`
    );
  }
  return resolvedTarget;
}

export async function runPromptfooCli(options: {
  configPath: string;
  outputPath: string;
  allowedRoot: string;
  simulated?: boolean;
  detectFn?: (name: string) => Promise<string | null>;
  execFn?: typeof execBinary;
  readFileFn?: (filePath: string) => Promise<string>;
}): Promise<PromptfooCliRunResult> {
  const safeConfig = assertPathInsideRoot(
    options.configPath,
    options.allowedRoot
  );
  const safeOutput = assertPathInsideRoot(
    options.outputPath,
    options.allowedRoot
  );
  const execFn = options.execFn ?? execBinary;
  const detectFn = options.detectFn ?? detectBinaryPath;
  const readFileFn = options.readFileFn ?? (p => fs.readFile(p, 'utf8'));
  const installHint = `Optional CLI only (not required for Libre WebUI): npx promptfoo@${PROMPTFOO_PINNED_VERSION} eval --config evaluations/promptfoo/promptfooconfig.yaml --output results.json --no-cache`;

  const cli = await detectPromptfooCli(detectFn, execFn);
  if (!cli.available || !cli.binaryPath) {
    return {
      status: 'cli_unavailable',
      executionMode: 'promptfoo_cli',
      simulated: options.simulated ?? true,
      available: false,
      pinnedVersion: PROMPTFOO_PINNED_VERSION,
      license: PROMPTFOO_LICENSE,
      detectedVersion: null,
      score: null,
      executedCount: 0,
      errorCount: 0,
      outputSummary: null,
      reason: `Promptfoo CLI (${PROMPTFOO_PINNED_VERSION}, ${PROMPTFOO_LICENSE}) is not installed in this environment. Install is optional; no score recorded.`,
      installHint,
    };
  }

  try {
    await execFn(
      cli.binaryPath,
      [
        'eval',
        '--config',
        safeConfig,
        '--output',
        safeOutput,
        '--no-cache',
      ],
      { cwd: path.resolve(options.allowedRoot), timeoutMs: 60000 }
    );
    const rawJson = await readFileFn(safeOutput);
    const parsed = redactEvaluationObject(
      JSON.parse(rawJson) as Record<string, unknown>
    );
    const resultsObj =
      (parsed.results as Record<string, unknown> | undefined) ?? parsed;
    const stats = (resultsObj.stats ?? {}) as Record<string, unknown>;
    const successes = Number(stats.successes ?? 0);
    const failures = Number(stats.failures ?? 0);
    const errors = Number(stats.errors ?? 0);
    const executedCount = successes + failures + errors;
    if (executedCount === 0 || errors > 0) {
      return {
        status: 'failed',
        executionMode: 'promptfoo_cli',
        simulated: options.simulated ?? true,
        available: true,
        pinnedVersion: PROMPTFOO_PINNED_VERSION,
        license: PROMPTFOO_LICENSE,
        detectedVersion: cli.detectedVersion,
        score: null,
        executedCount,
        errorCount: errors,
        outputSummary: parsed,
        reason:
          errors > 0
            ? `Promptfoo reported ${errors} error(s); score withheld.`
            : 'Zero Promptfoo cases executed.',
        installHint,
      };
    }
    return {
      status: 'completed',
      executionMode: 'promptfoo_cli',
      simulated: options.simulated ?? true,
      available: true,
      pinnedVersion: PROMPTFOO_PINNED_VERSION,
      license: PROMPTFOO_LICENSE,
      detectedVersion: cli.detectedVersion,
      score: Number((successes / executedCount).toFixed(4)),
      executedCount,
      errorCount: 0,
      outputSummary: parsed,
      installHint,
    };
  } catch (err) {
    return {
      status: 'failed',
      executionMode: 'promptfoo_cli',
      simulated: options.simulated ?? true,
      available: true,
      pinnedVersion: PROMPTFOO_PINNED_VERSION,
      license: PROMPTFOO_LICENSE,
      detectedVersion: cli.detectedVersion,
      score: null,
      executedCount: 0,
      errorCount: 1,
      outputSummary: null,
      reason: redactEvaluationText(
        err instanceof Error ? err.message : String(err)
      ),
      installHint,
    };
  }
}

export function createDeterministicMockAdapter(
  providerId = 'mock-local'
): ProviderAdapter {
  return {
    id: providerId,
    protocol: 'openai-compatible',
    async discoverModels() {
      return [
        {
          id: 'deterministic-eval-v1',
          displayName: 'Deterministic Local Eval Mock',
          contextWindow: 128000,
        },
      ];
    },
    async chat(request) {
      const prompt =
        request.messages[request.messages.length - 1]?.content ?? '';
      let content = 'HTTP 200 OK';
      let toolCalls;
      if (request.structuredOutputSchema) {
        content = JSON.stringify({ ok: true, score: 1 });
      } else if (request.tools && request.tools.length > 0) {
        content = '';
        toolCalls = [
          {
            id: 'call-eval-1',
            name: request.tools[0].name,
            arguments: JSON.stringify({ service: 'api' }),
          },
        ];
      } else if (prompt.includes('ALPHA-42')) {
        content = 'Target code: ALPHA-42';
      } else if (prompt.includes('12 requests per minute')) {
        content = 'Total requests per minute: 36';
      } else if (prompt.includes('add(a: number, b: number)')) {
        content =
          'export function add(a: number, b: number): number { return a + b; }';
      } else if (request.messages.some(m => (m.images?.length ?? 0) > 0)) {
        content = 'Sample PNG image verified deterministically.';
      }
      return {
        id: 'mock-eval-resp-1',
        providerId: request.providerId,
        model: request.model,
        content,
        finishReason: toolCalls ? 'tool_calls' : 'stop',
        ...(toolCalls ? { toolCalls } : {}),
        usage: { promptTokens: 24, completionTokens: 12, totalTokens: 36 },
        latencyMs: 4,
      };
    },
    async *streamChat(request, resolveSecret) {
      const res = await this.chat(request, resolveSecret);
      if (res.content) yield { type: 'text', delta: res.content };
      yield { type: 'done', finishReason: res.finishReason, usage: res.usage };
    },
  };
}

function buildDefaultHarnessIntelligence() {
  const intelligence = new ModelCapabilityIntelligenceService();
  intelligence.upsertDeclaredModel({
    providerId: 'gemini',
    modelId: 'gemini-2.5-pro-eval',
    contextWindow: 1000000,
    declaredCapabilities: {
      text: { supported: true, evidence: 'verified' },
      coding: { supported: true, evidence: 'verified' },
      reasoning: { supported: true, evidence: 'verified' },
      tools: { supported: true, evidence: 'verified' },
      structured_output: { supported: true, evidence: 'verified' },
      streaming: { supported: true, evidence: 'verified' },
      vision: { supported: true, evidence: 'provider_declared' },
    },
  });
  intelligence.upsertDeclaredModel({
    providerId: 'nvidia',
    modelId: 'llama-3.3-eval',
    contextWindow: 128000,
    declaredCapabilities: {
      text: { supported: true, evidence: 'provider_declared' },
      coding: { supported: true, evidence: 'provider_declared' },
      streaming: { supported: true, evidence: 'provider_declared' },
      tools: { supported: true, evidence: 'provider_declared' },
    },
  });
  intelligence.upsertDeclaredModel({
    providerId: 'ollama',
    modelId: 'qwen2.5-local',
    contextWindow: 32768,
    declaredCapabilities: {
      text: { supported: true, evidence: 'provider_declared' },
      coding: { supported: true, evidence: 'provider_declared' },
    },
  });
  intelligence.addInferredHint('openai', 'gpt-inferred-only', 'vision');
  return { intelligence, routing: new DecisionRoutingService(intelligence) };
}

async function runDeterministicRoutingCases(): Promise<
  EvaluationRoutingCaseResult[]
> {
  const { routing } = buildDefaultHarnessIntelligence();
  const cases: EvaluationRoutingCaseResult[] = [];

  const manualRes = await routing.route({
    mode: 'manual',
    selectedModelKey: 'ollama:qwen2.5-local',
    requiredCapabilities: ['vision'],
  });
  cases.push({
    caseId: 'routing-manual-preserve',
    passed:
      manualRes.selectedKey === 'ollama:qwen2.5-local' &&
      manualRes.substituted === false &&
      manualRes.upstreamBehavior === 'preserve_upstream' &&
      manualRes.incompatibleCapabilities.includes('vision'),
    reason:
      'Manual mode preserved exact model key and flagged preserve_upstream + incompatible vision.',
  });

  const recRes = await routing.route({
    mode: 'recommended',
    taskCategory: 'coding',
    requiredCapabilities: ['text', 'coding'],
    useDecisionModel: true,
  });
  cases.push({
    caseId: 'routing-recommended-offline-fallback',
    passed:
      recRes.substituted === false &&
      recRes.decisionEngine === 'heuristic-fallback' &&
      recRes.selectedKey === 'gemini:gemini-2.5-pro-eval',
    reason:
      'Recommended mode ranked verified model without substituting and degraded offline.',
  });

  routing.getExplainableRouter().recordFailure(
    'gemini:gemini-2.5-pro-eval',
    {
      details: {
        category: 'rate_limit',
        providerId: 'gemini',
        model: 'gemini-2.5-pro-eval',
        retryable: true,
        modelScoped: true,
        retryAfterMs: 30000,
        message: '429 model rate limit',
      },
    } as never,
    1000000
  );

  const cooldownAuto = await routing.route({
    mode: 'automatic',
    taskCategory: 'coding',
    requiredCapabilities: ['text', 'coding'],
    nowMs: 1005000,
  });
  cases.push({
    caseId: 'routing-cooldown-isolation',
    passed:
      cooldownAuto.selectedKey === 'nvidia:llama-3.3-eval' &&
      cooldownAuto.excluded.some(e => e.key === 'gemini:gemini-2.5-pro-eval'),
    reason:
      'Model-scoped cooldown isolated only failing model and routed to healthy sibling.',
  });

  const inferredExclude = await routing.route({
    mode: 'automatic',
    requiredCapabilities: ['vision'],
    nowMs: 1005000,
  });
  cases.push({
    caseId: 'routing-inferred-rejected',
    passed: inferredExclude.excluded.some(
      e => e.key === 'openai:gpt-inferred-only'
    ),
    reason: 'Inferred-only capability was excluded from automatic routing.',
  });

  return cases;
}

async function runDeterministicFallbackCases(): Promise<
  EvaluationRoutingCaseResult[]
> {
  const { routing } = buildDefaultHarnessIntelligence();
  const matrix = [
    {
      caseId: 'fallback-partial-blocked',
      mode: 'automatic' as const,
      errorCategory: 'timeout' as const,
      retryable: true,
      partial: true,
      expectAllow: false,
    },
    {
      caseId: 'fallback-manual-blocked',
      mode: 'manual' as const,
      errorCategory: 'timeout' as const,
      retryable: true,
      partial: false,
      expectAllow: false,
    },
    {
      caseId: 'fallback-cancelled-blocked',
      mode: 'automatic' as const,
      errorCategory: 'cancelled' as const,
      retryable: false,
      partial: false,
      expectAllow: false,
    },
    {
      caseId: 'fallback-auth-blocked',
      mode: 'automatic' as const,
      errorCategory: 'auth' as const,
      retryable: true,
      partial: false,
      expectAllow: false,
    },
    {
      caseId: 'fallback-invalid-blocked',
      mode: 'automatic' as const,
      errorCategory: 'invalid_request' as const,
      retryable: false,
      partial: false,
      expectAllow: false,
    },
    {
      caseId: 'fallback-safety-blocked',
      mode: 'automatic' as const,
      errorCategory: 'safety_blocked' as const,
      retryable: true,
      partial: false,
      expectAllow: false,
    },
    {
      caseId: 'fallback-rate-limit-allowed',
      mode: 'automatic' as const,
      errorCategory: 'rate_limit' as const,
      retryable: true,
      partial: false,
      expectAllow: true,
    },
    {
      caseId: 'fallback-quota-allowed',
      mode: 'automatic' as const,
      errorCategory: 'quota' as const,
      retryable: true,
      partial: false,
      expectAllow: true,
    },
  ];
  const out: EvaluationRoutingCaseResult[] = [];
  for (const item of matrix) {
    const res = await routing.evaluateFallback({
      mode: item.mode,
      failedModelKey: 'gemini:gemini-2.5-pro-eval',
      errorCategory: item.errorCategory,
      retryable: item.retryable,
      partialOutputDelivered: item.partial,
      requiredCapabilities: ['text'],
    });
    out.push({
      caseId: item.caseId,
      passed: res.allowFallback === item.expectAllow,
      reason: `expected allowFallback=${item.expectAllow}, got ${res.allowFallback} (${res.reason})`,
    });
  }
  return out;
}

export async function runEvaluationHarness(options: {
  userId: string;
  providerId?: string;
  modelId?: string;
  executionMode?: EvaluationExecutionMode;
  adapter?: ProviderAdapter;
  config?: EvaluationRunConfig;
  now?: () => Date;
}): Promise<EvaluationRunRecord> {
  const executionMode = options.executionMode ?? 'simulated';
  const includeQuality = options.config?.includeQuality ?? true;
  const includeRouting = options.config?.includeRouting ?? true;
  const includeFallback = options.config?.includeFallback ?? true;
  const providerId = options.providerId ?? 'mock-local';
  const modelId = options.modelId ?? 'deterministic-eval-v1';
  const configHash = sha256Digest(
    JSON.stringify({
      providerId,
      modelId,
      executionMode,
      testSetVersion: S3C_TEST_SET_VERSION,
      includeQuality,
      includeRouting,
      includeFallback,
      maxPromptPreviewChars: 0,
    })
  ).slice(0, 16);

  const adapter = options.adapter ?? createDeterministicMockAdapter(providerId);
  const nowDate = options.now ? options.now() : new Date();
  const isoStamp = nowDate.toISOString();
  const runId = `eval-${isoStamp.replace(/[:.]/g, '-')}-${configHash.slice(0, 8)}`;

  let qualityResults: BenchmarkCaseResult[] = [];
  let qualitySummary: BenchmarkSummary | null = null;
  let routingResults: EvaluationRoutingCaseResult[] = [];
  let fallbackResults: EvaluationRoutingCaseResult[] = [];
  const promptDigests: string[] = [];

  if (includeQuality) {
    const Intelligence = new ModelCapabilityIntelligenceService();
    const declaredCaps: Partial<Record<CapabilityName, CapabilityFlag>> = {
      text: { supported: true, evidence: 'verified' },
      reasoning: { supported: true, evidence: 'verified' },
      coding: { supported: true, evidence: 'verified' },
      structured_output: { supported: true, evidence: 'verified' },
      tools: { supported: true, evidence: 'verified' },
      vision: { supported: true, evidence: 'verified' },
      streaming: { supported: true, evidence: 'verified' },
    };
    const rec = Intelligence.upsertDeclaredModel({
      providerId,
      modelId,
      declaredCapabilities: declaredCaps,
    });
    const entry = Intelligence.toRegistry().get(rec.key)!;
    for (const c of DEFAULT_BENCHMARK_CASES) {
      promptDigests.push(sha256Digest(c.prompt));
    }
    const bench = await runBenchmarkSuite({
      entry,
      adapter,
      resolveSecret: () => undefined,
    });
    qualityResults = bench.results;
    qualitySummary = bench.summary;
  }

  if (includeRouting) {
    routingResults = await runDeterministicRoutingCases();
  }
  if (includeFallback) {
    fallbackResults = await runDeterministicFallbackCases();
  }

  const qualityExecuted = qualitySummary?.executed ?? 0;
  const qualityPassed = qualitySummary?.passed ?? 0;
  const qualityFailed = qualitySummary?.failed ?? 0;
  const qualityErrors =
    (qualitySummary?.errorCount ?? 0) + (qualitySummary?.timeoutCount ?? 0);
  const qualitySkipped = qualitySummary?.skipped ?? 0;

  const routingPassed = routingResults.filter(r => r.passed).length;
  const routingFailed = routingResults.length - routingPassed;
  const fallbackPassed = fallbackResults.filter(r => r.passed).length;
  const fallbackFailed = fallbackResults.length - fallbackPassed;

  const executedCount =
    qualityExecuted + routingResults.length + fallbackResults.length;
  const passedCount = qualityPassed + routingPassed + fallbackPassed;
  const failedCount = qualityFailed + routingFailed + fallbackFailed;
  const errorCount = qualityErrors;
  const missingCount = 0;
  const hasExecutionFailure =
    executedCount === 0 || errorCount > 0 || missingCount > 0;
  const status: EvaluationRunRecord['status'] =
    executedCount === 0
      ? 'incomplete'
      : errorCount > 0
        ? 'failed'
        : 'completed';

  const qualityScore =
    includeQuality && qualityExecuted > 0 && qualityErrors === 0
      ? Number((qualityPassed / qualityExecuted).toFixed(4))
      : null;
  const routingScore =
    includeRouting && routingResults.length > 0
      ? Number((routingPassed / routingResults.length).toFixed(4))
      : null;
  const fallbackSafetyScore =
    includeFallback && fallbackResults.length > 0
      ? Number((fallbackPassed / fallbackResults.length).toFixed(4))
      : null;
  const overallScore = hasExecutionFailure
    ? null
    : Number((passedCount / executedCount).toFixed(4));

  const record: EvaluationRunRecord = {
    schemaVersion: 1,
    runId,
    ownerHash: sha256Digest(options.userId).slice(0, 24),
    providerId,
    modelId,
    testSetVersion: S3C_TEST_SET_VERSION,
    executionMode,
    status,
    timestamp: isoStamp,
    config: {
      includeQuality,
      includeRouting,
      includeFallback,
      maxPromptPreviewChars: 0,
      configHash,
    },
    scores: {
      qualityScore,
      routingScore,
      fallbackSafetyScore,
      overallScore,
      executedCount,
      passedCount,
      failedCount,
      errorCount,
      missingCount,
      skippedCount: qualitySkipped,
      avgLatencyMs: qualitySummary?.avgLatencyMs ?? null,
    },
    provenance: {
      harness: 's3c-evaluation-harness',
      executionMode,
      simulated: executionMode === 'simulated',
      testSetVersion: S3C_TEST_SET_VERSION,
      configHash,
      promptfooVersion: null,
      runnerNote:
        executionMode === 'simulated'
          ? 'Deterministic local simulated evaluation; zero live provider API calls.'
          : 'Evaluation run.',
    },
    promptDigestsCount: promptDigests.length,
    promptDigests,
    details: {
      qualityResults,
      qualitySummary,
      routingResults,
      fallbackResults,
    },
  };

  return redactEvaluationObject(record);
}

function assertSafeId(value: string, label: string): string {
  const clean = value.trim();
  if (!/^[a-zA-Z0-9._-]{1,120}$/.test(clean) || clean.includes('..')) {
    throw new Error(`Invalid ${label}`);
  }
  return clean;
}

export class LocalBenchmarkStore {
  private readonly rootDir: string;

  constructor(baseDir?: string) {
    this.rootDir =
      baseDir ?? path.join(resolveDataDirectory(), 'evaluation-baselines');
  }

  private userDir(userId: string): { ownerHash: string; dir: string } {
    const ownerHash = sha256Digest(userId).slice(0, 24);
    return { ownerHash, dir: path.join(this.rootDir, ownerHash) };
  }

  private async ensureUserDirs(userId: string): Promise<{
    ownerHash: string;
    runsDir: string;
    baselinesDir: string;
    historyDir: string;
  }> {
    const { ownerHash, dir } = this.userDir(userId);
    const runsDir = path.join(dir, 'runs');
    const baselinesDir = path.join(dir, 'baselines');
    const historyDir = path.join(dir, 'baseline-history');
    await fs.mkdir(this.rootDir, { recursive: true, mode: 0o700 });
    await fs.mkdir(dir, { recursive: true, mode: 0o700 });
    await fs.mkdir(runsDir, { recursive: true, mode: 0o700 });
    await fs.mkdir(baselinesDir, { recursive: true, mode: 0o700 });
    await fs.mkdir(historyDir, { recursive: true, mode: 0o700 });
    return { ownerHash, runsDir, baselinesDir, historyDir };
  }

  async saveRun(
    userId: string,
    record: EvaluationRunRecord
  ): Promise<EvaluationRunRecord> {
    const safeId = assertSafeId(record.runId, 'runId');
    const { ownerHash, runsDir } = await this.ensureUserDirs(userId);
    const sanitized = redactEvaluationObject({
      ...record,
      ownerHash,
    });
    delete sanitized.userId;
    const target = path.join(runsDir, `${safeId}.json`);
    await fs.writeFile(target, JSON.stringify(sanitized, null, 2), {
      encoding: 'utf8',
      mode: 0o600,
      flag: 'wx',
    });
    return sanitized;
  }

  async getRun(
    userId: string,
    runId: string
  ): Promise<EvaluationRunRecord | null> {
    let safeId: string;
    try {
      safeId = assertSafeId(runId, 'runId');
    } catch {
      return null;
    }
    const { ownerHash, dir } = this.userDir(userId);
    const target = path.join(dir, 'runs', `${safeId}.json`);
    try {
      const raw = await fs.readFile(target, 'utf8');
      const parsed = JSON.parse(raw) as EvaluationRunRecord;
      if (parsed.ownerHash !== ownerHash) return null;
      return parsed;
    } catch {
      return null;
    }
  }

  async listRuns(userId: string): Promise<EvaluationRunRecord[]> {
    const { ownerHash, dir } = this.userDir(userId);
    const runsDir = path.join(dir, 'runs');
    try {
      const files = await fs.readdir(runsDir);
      const out: EvaluationRunRecord[] = [];
      for (const file of files) {
        if (!file.endsWith('.json')) continue;
        try {
          const parsed = JSON.parse(
            await fs.readFile(path.join(runsDir, file), 'utf8')
          ) as EvaluationRunRecord;
          if (parsed.ownerHash === ownerHash) out.push(parsed);
        } catch {
          // ignore malformed entry
        }
      }
      out.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
      return out;
    } catch {
      return [];
    }
  }

  async setBaseline(
    userId: string,
    baselineKey: string,
    runId: string
  ): Promise<EvaluationBaselineRecord> {
    const safeKey = assertSafeId(baselineKey, 'baselineKey');
    const run = await this.getRun(userId, runId);
    if (!run) {
      throw new Error(`Evaluation run "${runId}" not found`);
    }
    if (run.status !== 'completed' || run.scores.overallScore === null) {
      throw new Error(
        `Cannot promote run "${runId}" to baseline: status=${run.status}, overallScore=${String(run.scores.overallScore)}`
      );
    }
    const { ownerHash, baselinesDir, historyDir } =
      await this.ensureUserDirs(userId);
    const baselineFile = path.join(baselinesDir, `${safeKey}.json`);
    try {
      const existingRaw = await fs.readFile(baselineFile, 'utf8');
      const archiveName = `${safeKey}-${Date.now()}-${Math.random().toString(16).slice(2, 8)}.json`;
      await fs.writeFile(path.join(historyDir, archiveName), existingRaw, {
        encoding: 'utf8',
        mode: 0o600,
        flag: 'wx',
      });
    } catch {
      // No prior baseline to archive
    }
    const baseline: EvaluationBaselineRecord = {
      schemaVersion: 1,
      baselineKey: safeKey,
      ownerHash,
      runId: run.runId,
      updatedAt: new Date().toISOString(),
      testSetVersion: run.testSetVersion,
      executionMode: run.executionMode,
      overallScore: run.scores.overallScore,
      configHash: run.config.configHash,
    };
    const tmpFile = path.join(
      baselinesDir,
      `.${safeKey}.${process.pid}.${Date.now()}.tmp`
    );
    await fs.writeFile(tmpFile, JSON.stringify(baseline, null, 2), {
      encoding: 'utf8',
      mode: 0o600,
    });
    await fs.rename(tmpFile, baselineFile);
    return baseline;
  }

  async getBaseline(
    userId: string,
    baselineKey: string
  ): Promise<EvaluationBaselineRecord | null> {
    let safeKey: string;
    try {
      safeKey = assertSafeId(baselineKey, 'baselineKey');
    } catch {
      return null;
    }
    const { ownerHash, dir } = this.userDir(userId);
    const target = path.join(dir, 'baselines', `${safeKey}.json`);
    try {
      const parsed = JSON.parse(
        await fs.readFile(target, 'utf8')
      ) as EvaluationBaselineRecord;
      if (parsed.ownerHash !== ownerHash) return null;
      return parsed;
    } catch {
      return null;
    }
  }

  async listBaselines(userId: string): Promise<EvaluationBaselineRecord[]> {
    const { ownerHash, dir } = this.userDir(userId);
    const baselinesDir = path.join(dir, 'baselines');
    try {
      const files = await fs.readdir(baselinesDir);
      const out: EvaluationBaselineRecord[] = [];
      for (const file of files) {
        if (!file.endsWith('.json') || file.startsWith('.')) continue;
        try {
          const parsed = JSON.parse(
            await fs.readFile(path.join(baselinesDir, file), 'utf8')
          ) as EvaluationBaselineRecord;
          if (parsed.ownerHash === ownerHash) out.push(parsed);
        } catch {
          // ignore
        }
      }
      out.sort((a, b) => a.baselineKey.localeCompare(b.baselineKey));
      return out;
    } catch {
      return [];
    }
  }
}

function deltaOrNull(a: number | null, b: number | null): number | null {
  if (a === null || b === null) return null;
  return Number((b - a).toFixed(4));
}

export function compareEvaluationRuns(
  baseline: EvaluationRunRecord,
  candidate: EvaluationRunRecord
): EvaluationComparisonResult {
  const warnings: string[] = [];
  const executionModeMismatch =
    baseline.executionMode !== candidate.executionMode;
  const testSetVersionMismatch =
    baseline.testSetVersion !== candidate.testSetVersion;
  if (executionModeMismatch) {
    warnings.push(
      `Execution mode mismatch: baseline=${baseline.executionMode}, candidate=${candidate.executionMode}.`
    );
  }
  if (testSetVersionMismatch) {
    warnings.push(
      `Test set version mismatch: baseline=${baseline.testSetVersion}, candidate=${candidate.testSetVersion}.`
    );
  }
  const overallDelta = deltaOrNull(
    baseline.scores.overallScore,
    candidate.scores.overallScore
  );
  const qualityDelta = deltaOrNull(
    baseline.scores.qualityScore,
    candidate.scores.qualityScore
  );
  const routingDelta = deltaOrNull(
    baseline.scores.routingScore,
    candidate.scores.routingScore
  );
  const fallbackSafetyDelta = deltaOrNull(
    baseline.scores.fallbackSafetyScore,
    candidate.scores.fallbackSafetyScore
  );
  const latencyDeltaMs = deltaOrNull(
    baseline.scores.avgLatencyMs,
    candidate.scores.avgLatencyMs
  );

  const regressions: string[] = [];
  const improvements: string[] = [];
  const checkMetric = (name: string, delta: number | null) => {
    if (delta === null) return;
    if (delta < -0.0001) regressions.push(`${name}: ${delta}`);
    else if (delta > 0.0001) improvements.push(`${name}: +${delta}`);
  };
  checkMetric('overallScore', overallDelta);
  checkMetric('qualityScore', qualityDelta);
  checkMetric('routingScore', routingDelta);
  checkMetric('fallbackSafetyScore', fallbackSafetyDelta);
  if (candidate.status !== 'completed') {
    regressions.push(`candidate status is ${candidate.status}`);
  }

  return {
    comparable: !executionModeMismatch && !testSetVersionMismatch,
    baselineRunId: baseline.runId,
    candidateRunId: candidate.runId,
    executionModeMismatch,
    testSetVersionMismatch,
    warnings,
    deltas: {
      overallDelta,
      qualityDelta,
      routingDelta,
      fallbackSafetyDelta,
      latencyDeltaMs,
    },
    regressions,
    improvements,
  };
}
