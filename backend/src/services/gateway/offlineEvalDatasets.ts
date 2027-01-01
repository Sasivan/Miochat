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
 * Reproducible local-first offline evaluation datasets by task category.
 *
 * Design references (zero heavyweight services deployed):
 * - Promptfoo (MIT): declarative test-case / assertion format (CLI optional via
 *   `detectPromptfooCli()` in `evaluationHarness.ts`).
 * - Langfuse (MIT): append-only event & trace-id correlation pattern.
 * - Phoenix (Elastic-2.0): explicit separation of mocked / local / live runs.
 */

import type { QualityTaskCategory } from './qualityIntelligence.js';

export type OfflineDatasetProvenance = 'mocked' | 'local' | 'live_provider';

export interface OfflineEvalCase {
  id: string;
  category: QualityTaskCategory;
  prompt: string;
  expectedTraits: string[];
  requiresVision?: boolean;
  requiresTools?: boolean;
}

export const OFFLINE_EVAL_DATASET_VERSION = 'stage2-p2-v1.0.0';

export const OFFLINE_EVAL_CASES: readonly OfflineEvalCase[] = Object.freeze([
  {
    id: 'general-concise-01',
    category: 'general',
    prompt: 'Summarize the difference between HTTP and HTTPS in two sentences.',
    expectedTraits: ['TLS/encryption', 'concise'],
  },
  {
    id: 'reasoning-logic-01',
    category: 'reasoning',
    prompt:
      'If all A are B and some B are C, does it follow that some A are C? Explain.',
    expectedTraits: ['no', 'counterexample'],
  },
  {
    id: 'coding-python-01',
    category: 'coding',
    prompt: 'Write a pure Python function that flattens arbitrarily nested lists.',
    expectedTraits: ['python', 'recursion_or_stack', 'handles_empty'],
  },
  {
    id: 'debugging-stack-01',
    category: 'debugging',
    prompt:
      'Why does TypeError: Cannot read properties of undefined occur when accessing obj.a.b?',
    expectedTraits: ['null_check', 'optional_chaining'],
  },
  {
    id: 'vision-diagram-01',
    category: 'vision',
    prompt: 'Describe the nodes and directed edges in the attached architecture image.',
    expectedTraits: ['requires_vision', 'node_list'],
    requiresVision: true,
  },
  {
    id: 'doc-analysis-01',
    category: 'document_analysis',
    prompt: 'Extract the key action items and risks from the attached report.',
    expectedTraits: ['action_items', 'risks'],
  },
  {
    id: 'research-synthesis-01',
    category: 'research',
    prompt: 'Compare SQLite WAL mode vs PostgreSQL MVCC for multi-replica deployments.',
    expectedTraits: ['concurrency', 'write_lock', 'multi_replica'],
  },
  {
    id: 'web-search-01',
    category: 'web_search',
    prompt: 'Find and cite the official Apache-2.0 license terms regarding redistribution.',
    expectedTraits: ['citation', 'notice_preservation'],
  },
  {
    id: 'data-analysis-01',
    category: 'data_analysis',
    prompt: 'Explain when to use median instead of mean for skewed latency distributions.',
    expectedTraits: ['outliers', 'p50_p95'],
  },
  {
    id: 'tool-exec-01',
    category: 'tool_execution',
    prompt: 'Create a minimal Node.js script that prints the runtime version and run it.',
    expectedTraits: ['file_created', 'stdout_verified'],
    requiresTools: true,
  },
  {
    id: 'image-gen-01',
    category: 'image_generation',
    prompt: 'Generate a minimalist geometric icon on a dark background.',
    expectedTraits: ['prompt_preservation'],
  },
]);

export function listOfflineEvalCasesByCategory(
  category?: QualityTaskCategory
): OfflineEvalCase[] {
  if (!category) return [...OFFLINE_EVAL_CASES];
  return OFFLINE_EVAL_CASES.filter(c => c.category === category);
}

export interface OfflineEvalRunSummary {
  datasetVersion: string;
  provenance: OfflineDatasetProvenance;
  categoryCounts: Partial<Record<QualityTaskCategory, number>>;
  totalCases: number;
  note: string;
}

export function buildOfflineEvalRunSummary(
  provenance: OfflineDatasetProvenance = 'mocked'
): OfflineEvalRunSummary {
  const categoryCounts: Partial<Record<QualityTaskCategory, number>> = {};
  for (const c of OFFLINE_EVAL_CASES) {
    categoryCounts[c.category] = (categoryCounts[c.category] ?? 0) + 1;
  }
  return {
    datasetVersion: OFFLINE_EVAL_DATASET_VERSION,
    provenance,
    categoryCounts,
    totalCases: OFFLINE_EVAL_CASES.length,
    note:
      provenance === 'mocked'
        ? 'Offline deterministic dataset summary; no live or paid provider calls executed.'
        : provenance === 'local'
          ? 'Local-only runtime evaluation; zero paid cloud spend.'
          : 'Live provider evaluation.',
  };
}
