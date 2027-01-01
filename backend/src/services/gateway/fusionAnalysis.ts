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
 * Fusion proposal comparison, diversity selection, and contradiction detection.
 *
 * Architectural pattern informed by OpenFusion (MIT/Apache-2.0 ecosystem):
 * run two diverse independent proposers concurrently by default, compare
 * outputs explicitly, detect contradictions/missing coverage, and never claim
 * consensus when proposals disagree. Written cleanly from scratch for Miochat.
 */

import type { ModelDeploymentRecord } from './deploymentRegistry.js';

export const FUSION_DEFAULT_PROPOSER_COUNT = 2;

export type FusionConsensusStatus =
  | 'aligned'
  | 'partial'
  | 'contradictory'
  | 'single_response'
  | 'no_responses';

export interface FusionProposalComparison {
  consensusStatus: FusionConsensusStatus;
  contradictionsDetected: boolean;
  agreements: string[];
  contradictions: string[];
  missingInformation: string[];
  shouldRunJudge: boolean;
}

const STOPWORDS = new Set([
  'the',
  'and',
  'for',
  'with',
  'that',
  'this',
  'from',
  'are',
  'was',
  'were',
  'have',
  'has',
  'not',
  'but',
  'can',
  'will',
  'would',
  'could',
  'should',
  'into',
  'about',
  'there',
  'their',
  'they',
  'what',
  'when',
  'where',
  'which',
  'also',
  'more',
  'than',
]);

function extractTerms(text: string): Set<string> {
  const words = text
    .toLowerCase()
    .replace(/[^a-z0-9_.\s-]/g, ' ')
    .split(/\s+/)
    .filter(w => w.length >= 4 && !STOPWORDS.has(w));
  return new Set(words);
}

/**
 * Select `count` compatible proposer deployments, preferring diversity across
 * providers and model families so Fusion gets genuinely independent viewpoints.
 */
export function selectDiverseProposers(
  eligiblePool: readonly ModelDeploymentRecord[],
  count: number = FUSION_DEFAULT_PROPOSER_COUNT
): ModelDeploymentRecord[] {
  const target = Math.max(1, Math.round(count));
  if (eligiblePool.length <= 1) return eligiblePool.slice(0, target);

  const selected: ModelDeploymentRecord[] = [];
  const usedKeys = new Set<string>();
  const usedProviders = new Set<string>();
  const usedFamilies = new Set<string>();

  // Pass 1: maximize both provider and family diversity.
  for (const dep of eligiblePool) {
    if (selected.length >= target) break;
    if (usedKeys.has(dep.deploymentKey)) continue;
    if (
      !usedProviders.has(dep.providerId) &&
      !usedFamilies.has(dep.familyId)
    ) {
      selected.push(dep);
      usedKeys.add(dep.deploymentKey);
      usedProviders.add(dep.providerId);
      usedFamilies.add(dep.familyId);
    }
  }

  // Pass 2: allow same family on a different provider.
  for (const dep of eligiblePool) {
    if (selected.length >= target) break;
    if (usedKeys.has(dep.deploymentKey)) continue;
    if (!usedProviders.has(dep.providerId)) {
      selected.push(dep);
      usedKeys.add(dep.deploymentKey);
      usedProviders.add(dep.providerId);
    }
  }

  // Pass 3: fill remaining slots with distinct deployments.
  for (const dep of eligiblePool) {
    if (selected.length >= target) break;
    if (usedKeys.has(dep.deploymentKey)) continue;
    selected.push(dep);
    usedKeys.add(dep.deploymentKey);
  }

  return selected;
}

/**
 * Compare completed proposer outputs for shared findings, contradictions
 * (polarity, recommendation, boolean/numeric conflicts), and missing details.
 */
export function compareFusionProposals(
  proposals: ReadonlyArray<{
    taskId: string;
    deploymentKey: string | null;
    output: string;
  }>
): FusionProposalComparison {
  const usable = proposals.filter(p => p.output.trim().length > 0);
  if (usable.length === 0) {
    return {
      consensusStatus: 'no_responses',
      contradictionsDetected: false,
      agreements: [],
      contradictions: [],
      missingInformation: ['No non-empty proposer responses were produced.'],
      shouldRunJudge: false,
    };
  }
  if (usable.length === 1) {
    return {
      consensusStatus: 'single_response',
      contradictionsDetected: false,
      agreements: [],
      contradictions: [],
      missingInformation: [
        'Only one proposer returned a valid response; cross-model comparison unavailable.',
      ],
      shouldRunJudge: false,
    };
  }

  const agreements: string[] = [];
  const contradictions: string[] = [];
  const missingInformation: string[] = [];

  const termCounts = new Map<string, number>();
  const termSets = usable.map(p => extractTerms(p.output));
  for (const set of termSets) {
    for (const term of set) {
      termCounts.set(term, (termCounts.get(term) ?? 0) + 1);
    }
  }
  for (const [term, count] of termCounts.entries()) {
    if (count >= 2 && agreements.length < 8) {
      agreements.push(`Shared term "${term}" across ${count} proposals`);
    }
  }

  // Polarity / recommendation contradiction detection
  const posIds = usable
    .filter(p =>
      /\b(approve|safe|yes|recommend|pass|supported|valid|correct|true)\b/i.test(
        p.output
      )
    )
    .map(p => p.taskId);
  const negIds = usable
    .filter(p =>
      /\b(reject|unsafe|no|avoid|fail|incompatible|blocked|invalid|incorrect|false|cannot|should not)\b/i.test(
        p.output
      )
    )
    .map(p => p.taskId);

  if (posIds.length > 0 && negIds.length > 0) {
    const overlap = posIds.filter(id => negIds.includes(id));
    if (overlap.length < Math.min(posIds.length, negIds.length)) {
      contradictions.push(
        `Conflicting polarity/recommendation between [${posIds.join(', ')}] and [${negIds.join(', ')}]`
      );
    }
  }

  // Explicit numeric disagreement
  const numMap = new Map<string, string[]>();
  for (const p of usable) {
    const match = p.output.match(
      /(?:answer|total|result|value|score|count|complexity)\s*(?:is|=|:)\s*(-?\d+(?:\.\d+)?)/i
    );
    if (match) {
      const list = numMap.get(match[1]) ?? [];
      list.push(p.taskId);
      numMap.set(match[1], list);
    }
  }
  if (numMap.size > 1) {
    contradictions.push(
      `Conflicting numeric results: ${[...numMap.entries()]
        .map(([val, ids]) => `${val} (${ids.join(', ')})`)
        .join(' vs ')}`
    );
  }

  // Check for substantial missing coverage (one proposal lacks code/steps/caveats)
  const hasCodeBlock = usable.map(p => /```/.test(p.output));
  if (hasCodeBlock.some(Boolean) && hasCodeBlock.some(v => !v)) {
    const missing = usable
      .filter((_, i) => !hasCodeBlock[i])
      .map(p => p.taskId);
    missingInformation.push(
      `Proposal(s) [${missing.join(', ')}] omitted code examples present in sibling proposal(s).`
    );
  }

  const lengths = usable.map(p => p.output.trim().length);
  const maxLen = Math.max(...lengths);
  const minLen = Math.min(...lengths);
  if (maxLen > 240 && minLen < maxLen * 0.35) {
    const brief = usable
      .filter(p => p.output.trim().length === minLen)
      .map(p => p.taskId);
    missingInformation.push(
      `Proposal(s) [${brief.join(', ')}] may be incomplete (substantially shorter than peer output).`
    );
  }

  const contradictionsDetected = contradictions.length > 0;
  const consensusStatus: FusionConsensusStatus = contradictionsDetected
    ? 'contradictory'
    : missingInformation.length > 0 || agreements.length === 0
      ? 'partial'
      : 'aligned';

  return {
    consensusStatus,
    contradictionsDetected,
    agreements,
    contradictions,
    missingInformation,
    shouldRunJudge: contradictionsDetected || missingInformation.length > 0,
  };
}
