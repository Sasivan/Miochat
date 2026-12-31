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

import { supportsAll, type ModelRegistryEntry } from './capabilityRegistry.js';
import {
  GatewayProviderError,
  type CapabilityName,
  type NormalizedChatResponse,
  type ProviderAdapter,
} from './contract.js';

export const BENCHMARK_SUITE_VERSION = '2.0.0';

export type BenchmarkEvidenceKind = 'mock' | 'local' | 'live_authorized';

export type BenchmarkCategory =
  | 'general'
  | 'reasoning'
  | 'mathematics'
  | 'research'
  | 'instruction_following'
  | 'coding'
  | 'structured_output'
  | 'tool_calling'
  | 'long_context'
  | 'multimodal';

export interface BenchmarkCase {
  id: string;
  category: BenchmarkCategory;
  title: string;
  requiredCapabilities: CapabilityName[];
  prompt: string;
  images?: string[];
  structuredOutputSchema?: Record<string, unknown>;
  tools?: Array<{
    name: string;
    description?: string;
    parameters?: Record<string, unknown>;
  }>;
  validate?: (response: NormalizedChatResponse) => boolean;
}

export interface BenchmarkPricing {
  inputPerMillionUsd: number;
  outputPerMillionUsd: number;
}

export interface BenchmarkCaseResult {
  caseId: string;
  category: BenchmarkCategory;
  status: 'passed' | 'failed' | 'error' | 'timeout' | 'skipped_unsupported';
  latencyMs: number;
  ttftMs: number | null;
  schemaValid: boolean | null;
  promptTokens: number;
  completionTokens: number;
  reason?: string;
}

export interface BenchmarkSummary {
  modelKey: string;
  suiteVersion: string;
  evidenceKind: BenchmarkEvidenceKind;
  evaluatedAt: string;
  executed: number;
  skipped: number;
  passed: number;
  failed: number;
  timeoutCount: number;
  errorCount: number;
  successRate: number;
  schemaValidityRate: number | null;
  avgLatencyMs: number | null;
  avgTtftMs: number | null;
  failureRate: number;
  timeoutRate: number;
  totalPromptTokens: number;
  totalCompletionTokens: number;
  estimatedCostUsd: number | null;
  categoryBreakdown: Partial<
    Record<
      BenchmarkCategory,
      { executed: number; passed: number; passRate: number }
    >
  >;
}

export const DEFAULT_BENCHMARK_CASES: readonly BenchmarkCase[] = [
  {
    id: 'general-concise-fact',
    category: 'general',
    title: 'General comprehension & concise answer',
    requiredCapabilities: ['text'],
    prompt: 'Reply with a concise confirmation mentioning HTTP 200.',
    validate: res => res.content.trim().length > 0,
  },
  {
    id: 'reasoning-multi-step',
    category: 'reasoning',
    title: 'Multi-step deterministic reasoning',
    requiredCapabilities: ['text', 'reasoning'],
    prompt:
      'If three servers handle 12 requests per minute each, how many per minute total?',
    validate: res => /\b36\b/.test(res.content),
  },
  {
    id: 'coding-ts-function',
    category: 'coding',
    title: 'TypeScript function correctness',
    requiredCapabilities: ['text', 'coding'],
    prompt: 'Write a TypeScript add(a: number, b: number) function.',
    validate: res => /add\s*\(/.test(res.content),
  },
  {
    id: 'structured-json-schema',
    category: 'structured_output',
    title: 'JSON schema validity',
    requiredCapabilities: ['text', 'structured_output'],
    prompt: 'Return JSON matching { "ok": boolean, "score": number }.',
    structuredOutputSchema: {
      type: 'object',
      properties: {
        ok: { type: 'boolean' },
        score: { type: 'number' },
      },
      required: ['ok', 'score'],
    },
    validate: res => {
      try {
        const parsed = JSON.parse(res.content) as Record<string, unknown>;
        return (
          typeof parsed.ok === 'boolean' && typeof parsed.score === 'number'
        );
      } catch {
        return false;
      }
    },
  },
  {
    id: 'tool-calling-dispatch',
    category: 'tool_calling',
    title: 'Tool calling function invocation',
    requiredCapabilities: ['text', 'tools'],
    prompt: 'Call get_status for service "api".',
    tools: [
      {
        name: 'get_status',
        description: 'Inspect service health status',
        parameters: {
          type: 'object',
          properties: { service: { type: 'string' } },
          required: ['service'],
        },
      },
    ],
    validate: res => (res.toolCalls?.length ?? 0) > 0,
  },
  {
    id: 'long-context-needle',
    category: 'long_context',
    title: 'Long context recall',
    requiredCapabilities: ['text'],
    prompt: `${'Noise sentence for context padding. '.repeat(20)}Target code: ALPHA-42. Repeat Target code.`,
    validate: res => res.content.includes('ALPHA-42'),
  },
  {
    id: 'multimodal-vision-inspect',
    category: 'multimodal',
    title: 'Vision input inspection',
    requiredCapabilities: ['text', 'vision'],
    prompt: 'Describe the attached sample image.',
    images: ['data:image/png;base64,iVBORw0KGgo='],
    validate: res => res.content.trim().length > 0,
  },
  {
    id: 'mathematics-exact-algebra',
    category: 'mathematics',
    title: 'Exact algebraic calculation',
    requiredCapabilities: ['text', 'reasoning'],
    prompt: 'Solve for x: 3x + 7 = 28. State only the numeric value of x.',
    validate: res => /\b7\b/.test(res.content),
  },
  {
    id: 'research-evidence-synthesis',
    category: 'research',
    title: 'Evidence-grounded comparison',
    requiredCapabilities: ['text'],
    prompt:
      'Compare SQLite and PostgreSQL for local-first vs multi-replica deployments. Mention at least one tradeoff and avoid inventing benchmark numbers.',
    validate: res => {
      const lower = res.content.toLowerCase();
      return (
        lower.includes('sqlite') &&
        lower.includes('postgres') &&
        lower.length >= 40
      );
    },
  },
  {
    id: 'instruction-exact-format',
    category: 'instruction_following',
    title: 'Strict instruction compliance',
    requiredCapabilities: ['text'],
    prompt:
      'Respond with exactly the uppercase token OK-READY and nothing else.',
    validate: res => res.content.trim() === 'OK-READY',
  },
];

export async function runBenchmarkSuite(options: {
  entry: ModelRegistryEntry;
  adapter: ProviderAdapter;
  resolveSecret: (ref?: string) => string | undefined;
  cases?: readonly BenchmarkCase[];
  pricing?: BenchmarkPricing;
  evidenceKind?: BenchmarkEvidenceKind;
}): Promise<{ summary: BenchmarkSummary; results: BenchmarkCaseResult[] }> {
  const cases = options.cases ?? DEFAULT_BENCHMARK_CASES;
  const evidenceKind: BenchmarkEvidenceKind = options.evidenceKind ?? 'local';
  const results: BenchmarkCaseResult[] = [];
  let executed = 0;
  let skipped = 0;
  let passed = 0;
  let failed = 0;
  let timeoutCount = 0;
  let errorCount = 0;
  let latencySum = 0;
  let schemaTotal = 0;
  let schemaValidCount = 0;
  let totalPromptTokens = 0;
  let totalCompletionTokens = 0;

  for (const benchCase of cases) {
    if (!supportsAll(options.entry, benchCase.requiredCapabilities)) {
      skipped += 1;
      results.push({
        caseId: benchCase.id,
        category: benchCase.category,
        status: 'skipped_unsupported',
        latencyMs: 0,
        ttftMs: null,
        schemaValid: null,
        promptTokens: 0,
        completionTokens: 0,
        reason: `Missing verified/declared capabilities: ${benchCase.requiredCapabilities.join(', ')}`,
      });
      continue;
    }

    executed += 1;
    const started = Date.now();
    try {
      const response = await options.adapter.chat(
        {
          providerId: options.entry.providerId,
          model: options.entry.modelId,
          messages: [
            {
              role: 'user',
              content: benchCase.prompt,
              ...(benchCase.images ? { images: benchCase.images } : {}),
            },
          ],
          ...(benchCase.tools ? { tools: benchCase.tools } : {}),
          ...(benchCase.structuredOutputSchema
            ? { structuredOutputSchema: benchCase.structuredOutputSchema }
            : {}),
        },
        options.resolveSecret
      );

      const latencyMs =
        response.latencyMs > 0 ? response.latencyMs : Date.now() - started;
      latencySum += latencyMs;
      const promptTokens = response.usage?.promptTokens ?? 0;
      const completionTokens = response.usage?.completionTokens ?? 0;
      totalPromptTokens += promptTokens;
      totalCompletionTokens += completionTokens;

      let schemaValid: boolean | null = null;
      if (benchCase.structuredOutputSchema) {
        schemaTotal += 1;
        try {
          JSON.parse(response.content);
          schemaValid = true;
          schemaValidCount += 1;
        } catch {
          schemaValid = false;
        }
      }

      const ok = benchCase.validate ? benchCase.validate(response) : true;
      if (ok) {
        passed += 1;
      } else {
        failed += 1;
      }

      results.push({
        caseId: benchCase.id,
        category: benchCase.category,
        status: ok ? 'passed' : 'failed',
        latencyMs,
        ttftMs: latencyMs,
        schemaValid,
        promptTokens,
        completionTokens,
      });
    } catch (err) {
      const latencyMs = Math.max(0, Date.now() - started);
      latencySum += latencyMs;
      const isTimeout =
        err instanceof GatewayProviderError &&
        err.details.category === 'timeout';
      if (isTimeout) {
        timeoutCount += 1;
      } else {
        errorCount += 1;
      }
      results.push({
        caseId: benchCase.id,
        category: benchCase.category,
        status: isTimeout ? 'timeout' : 'error',
        latencyMs,
        ttftMs: null,
        schemaValid: null,
        promptTokens: 0,
        completionTokens: 0,
        reason: err instanceof Error ? err.message : String(err),
      });
    }
  }

  const estimatedCostUsd = options.pricing
    ? (totalPromptTokens / 1000000) * options.pricing.inputPerMillionUsd +
      (totalCompletionTokens / 1000000) * options.pricing.outputPerMillionUsd
    : null;

  const categoryBreakdown: BenchmarkSummary['categoryBreakdown'] = {};
  for (const r of results) {
    if (r.status === 'skipped_unsupported') continue;
    const prev = categoryBreakdown[r.category] ?? {
      executed: 0,
      passed: 0,
      passRate: 0,
    };
    const nextExecuted = prev.executed + 1;
    const nextPassed = prev.passed + (r.status === 'passed' ? 1 : 0);
    categoryBreakdown[r.category] = {
      executed: nextExecuted,
      passed: nextPassed,
      passRate: Number((nextPassed / nextExecuted).toFixed(3)),
    };
  }

  return {
    summary: {
      modelKey: options.entry.key,
      suiteVersion: BENCHMARK_SUITE_VERSION,
      evidenceKind,
      evaluatedAt: new Date().toISOString(),
      executed,
      skipped,
      passed,
      failed,
      timeoutCount,
      errorCount,
      successRate: executed > 0 ? passed / executed : 0,
      schemaValidityRate:
        schemaTotal > 0 ? schemaValidCount / schemaTotal : null,
      avgLatencyMs: executed > 0 ? latencySum / executed : null,
      avgTtftMs: executed > 0 ? latencySum / executed : null,
      failureRate:
        executed > 0 ? (failed + errorCount + timeoutCount) / executed : 0,
      timeoutRate: executed > 0 ? timeoutCount / executed : 0,
      totalPromptTokens,
      totalCompletionTokens,
      estimatedCostUsd,
      categoryBreakdown,
    },
    results,
  };
}
