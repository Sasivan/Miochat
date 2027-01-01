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

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..'
);

const read = rel => fs.readFileSync(path.join(repoRoot, rel), 'utf8');

test('ChatMessages removes system prompt box from rendered thread while preserving session data', () => {
  const source = read('frontend/src/components/ChatMessages.tsx');
  assert.match(
    source,
    /const visibleMessages = messages\.filter\(message => !sortsAsSystem\(message\)\);/
  );
  assert.match(
    source,
    /const sortedMessages = \[\.\.\.visibleMessages\]\.sort/
  );
  // Compaction summaries must remain excluded from sortsAsSystem so they stay visible.
  assert.match(source, /!isCompactionSummaryContent\(message\.content\)/);
});

test('ChatPage mounts unified InsightWorkspacePanel and removes split drawer/sources panel', () => {
  const chatPage = read('frontend/src/pages/ChatPage.tsx');
  assert.match(chatPage, /<InsightWorkspacePanel/);
  assert.doesNotMatch(chatPage, /<ChatWorkspaceDrawer/);
  assert.doesNotMatch(chatPage, /<ChatSourcesPanel/);
  assert.match(chatPage, /data-testid='header-insight-button'/);
  assert.match(chatPage, /libre:open-insight/);
  assert.match(chatPage, /libre:open-chat-workspace/);
});

test('InsightWorkspacePanel exposes 4 top-level tabs and all 9 expandable sections', () => {
  const panel = read('frontend/src/components/chat/InsightWorkspacePanel.tsx');
  for (const tab of ['insight', 'files', 'terminal', 'browser']) {
    assert.match(panel, new RegExp(`id: '${tab}'`));
    assert.match(panel, new RegExp(`data-testid='insight-tab-panel-${tab}'`));
  }
  const sections = [
    'overview',
    'thinking',
    'routing',
    'health',
    'workspace',
    'tools',
    'history',
    'diagnostics',
    'resources',
  ];
  for (const section of sections) {
    assert.match(panel, new RegExp(`renderSectionHeader\\(\\s*'${section}'`));
  }
  assert.match(panel, /sandbox='allow-scripts allow-same-origin allow-forms'/);
});

test('MessageCodeBlock and modelApi expose filename open action and real readiness check', () => {
  const codeBlock = read('frontend/src/components/ui/MessageCodeBlock.tsx');
  assert.match(codeBlock, /data-testid='code-block-filename'/);
  assert.match(codeBlock, /data-testid='code-block-open-file'/);
  assert.match(codeBlock, /isSafeRelativeFilePath/);

  const modelApi = read('frontend/src/utils/api/modelApi.ts');
  assert.match(modelApi, /checkBackendReady:/);
  assert.match(modelApi, /\/health\/ready/);
});

test('insightActivity enforces honest diagnostics, mode-specific workflows, safe URLs, and thinking privacy', async () => {
  const {
    buildInsightActivity,
    extractInsightResources,
    safePreviewUrl,
    summarizeThinking,
  } = await import('../frontend/src/components/chat/insightActivity.ts');

  // 1. Safe preview URL validation
  assert.equal(
    safePreviewUrl('/api/work/previews/task_123/index.html'),
    '/api/work/previews/task_123/index.html'
  );
  assert.equal(safePreviewUrl('https://evil.example/preview'), null);
  assert.equal(safePreviewUrl('javascript:alert(1)'), null);
  assert.equal(safePreviewUrl('/api/work/previews/../secret'), null);

  // 2. Ordinary chat must not show code-execution/setup steps, and unverified diagnostics stay unverified
  const ordinary = buildInsightActivity({
    session: {
      id: 's1',
      title: 'Hello',
      model: 'ollama/llama3',
      createdAt: 1,
      updatedAt: 2,
      messages: [
        { id: 'u1', role: 'user', content: 'Hi', timestamp: 1 },
        { id: 'a1', role: 'assistant', content: 'Hello!', timestamp: 2 },
      ],
    },
    modeHint: 'auto',
    isStreaming: false,
  });
  assert.equal(ordinary.isOrdinaryChat, true);
  assert.equal(ordinary.steps.length, 8);
  assert.equal(
    ordinary.steps.find(s => s.id === 'auto-setup')?.status,
    'skipped'
  );
  assert.equal(
    ordinary.steps.find(s => s.id === 'auto-tools')?.status,
    'skipped'
  );
  for (const diag of ordinary.diagnostics) {
    assert.notEqual(
      diag.status,
      'ok',
      `unverified diagnostic ${diag.id} must not report ok`
    );
  }

  // 3. Decision mode exposes excluded deployments & backup status
  const decision = buildInsightActivity({
    modeHint: 'decision',
    catalog: {
      generatedAt: new Date().toISOString(),
      totalDeployments: 2,
      availableDeployments: 1,
      unavailableDeployments: 1,
      familyCount: 2,
      families: [],
      selectedDeploymentKey: 'p1:m1',
      deployments: [
        {
          deploymentKey: 'p1:m1',
          familyId: 'f1',
          familyDisplayName: 'M1',
          vendor: 'v',
          version: null,
          providerId: 'p1',
          providerName: 'P1',
          providerModelId: 'm1',
          endpoint: null,
          credentialRefLabel: 'k',
          region: null,
          apiCompatibility: 'openai',
          availability: 'available',
          availabilityReason: null,
          selectedByRouter: true,
          deprecated: false,
          capabilities: {
            contextWindow: 128000,
            maxOutputTokens: 8192,
            inputModalities: ['text'],
            outputModalities: ['text'],
            pricing: { tier: 'free', source: 'local', verifiedAt: null },
            observedLatencyMs: 120,
            verificationStatus: 'verified',
            confidence: 0.9,
          },
        },
        {
          deploymentKey: 'p2:m2',
          familyId: 'f2',
          familyDisplayName: 'M2',
          vendor: 'v',
          version: null,
          providerId: 'p2',
          providerName: 'P2',
          providerModelId: 'm2',
          endpoint: null,
          credentialRefLabel: 'k',
          region: null,
          apiCompatibility: 'openai',
          availability: 'unavailable',
          availabilityReason: 'missing API key',
          selectedByRouter: false,
          deprecated: false,
          capabilities: {
            contextWindow: 128000,
            maxOutputTokens: 8192,
            inputModalities: ['text'],
            outputModalities: ['text'],
            pricing: { tier: 'paid', source: 'catalog', verifiedAt: null },
            observedLatencyMs: null,
            verificationStatus: 'unverified',
            confidence: 0.5,
          },
        },
      ],
    },
    execution: {
      executionId: 'e-dec',
      mode: 'decision_supervisor',
      status: 'completed',
      createdAt: '2027-01-01T00:00:00.000Z',
      finishedAt: '2027-01-01T00:00:02.000Z',
      planSummary: 'Route coding request',
      supervisorPrimaryKey: 'p1:m1',
      supervisorActualKey: 'p1:m1',
      supervisorBackupActivated: false,
      supervisorBackupStatus: 'single_model_no_backup',
      supervisorSelectionReasons: ['Supports tools'],
      stoppingReason: 'complete',
      correctionCyclesCompleted: 0,
      mockExecution: false,
      workers: [],
      finalOutput: 'Done',
      events: [],
    },
  });
  assert.equal(decision.mode, 'decision');
  assert.equal(decision.steps.length, 8);
  assert.equal(decision.rejectedDeployments.length, 1);
  assert.equal(decision.rejectedDeployments[0].deploymentKey, 'p2:m2');
  assert.equal(
    decision.steps.find(s => s.id === 'decision-fallback')?.status,
    'warning'
  );

  // 4. Fusion mode never reports completed when a proposer fails or synthesis is skipped
  const fusion = buildInsightActivity({
    modeHint: 'fusion',
    execution: {
      executionId: 'e-fus',
      mode: 'fusion',
      status: 'completed',
      createdAt: '2027-01-01T00:00:00.000Z',
      finishedAt: '2027-01-01T00:00:03.000Z',
      planSummary: 'Compare approaches',
      supervisorPrimaryKey: 'p1:m1',
      supervisorActualKey: 'p1:m1',
      supervisorBackupActivated: false,
      stoppingReason: 'partial',
      correctionCyclesCompleted: 0,
      mockExecution: false,
      workers: [
        {
          taskId: 'w1',
          title: 'Proposer A',
          description: '',
          selectedDeploymentKey: 'p1:m1',
          actualDeploymentKey: 'p1:m1',
          backupPool: [],
          backupActivated: false,
          status: 'completed',
          startedAtMs: 0,
          finishedAtMs: 500,
          latencyMs: 500,
          summary: 'ok',
          output: 'draft A',
          errors: [],
        },
        {
          taskId: 'w2',
          title: 'Proposer B',
          description: '',
          selectedDeploymentKey: 'p2:m2',
          actualDeploymentKey: 'p2:m2',
          backupPool: [],
          backupActivated: false,
          status: 'failed',
          startedAtMs: 0,
          finishedAtMs: 600,
          latencyMs: 600,
          summary: null,
          output: null,
          errors: ['timeout'],
        },
      ],
      finalOutput: null,
      events: [],
    },
  });
  assert.equal(fusion.mode, 'fusion');
  assert.equal(fusion.proposers.length, 2);
  assert.notEqual(fusion.status, 'completed');
  assert.equal(
    fusion.steps.find(s => s.id === 'fusion-output')?.status,
    'failed'
  );

  // 5. Resources reject non-http URLs and only return real metadata
  const resources = extractInsightResources({
    id: 's2',
    title: 'Docs',
    model: 'm',
    createdAt: 1,
    updatedAt: 1,
    messages: [
      {
        id: 'a2',
        role: 'assistant',
        content: 'See docs',
        timestamp: 1,
        providerMetadata: {
          webSearchSources: [
            { title: 'MDN', url: 'https://developer.mozilla.org/en-US/' },
            { title: 'Bad', url: 'javascript:alert(1)' },
          ],
          ragSources: [
            {
              id: 'doc1',
              filename: 'notes.md',
              citations: [{ chunkIndex: 0 }],
            },
          ],
        },
      },
    ],
  });
  assert.equal(resources.web.length, 1);
  assert.equal(resources.web[0].hostname, 'developer.mozilla.org');
  assert.equal(resources.rag.length, 1);
  assert.equal(resources.totalCount, 2);

  // 6. Thinking summary never leaks raw private chain-of-thought text
  const thinking = summarizeThinking(
    'SECRET_INTERNAL_REASONING_TOKEN',
    null,
    true
  );
  assert.equal(thinking.active, true);
  assert.equal(thinking.hasContent, true);
  assert.ok(
    !JSON.stringify(thinking).includes('SECRET_INTERNAL_REASONING_TOKEN')
  );
});
