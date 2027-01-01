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
import {
  ARCHITECTURE_MAPPING,
  INSIGHT_SECTION_ORDER,
  OPEN_SOURCE_REFERENCES,
  buildInsightActivity,
  filterInsightHistory,
  formatTokenThreshold,
} from './insightActivity';

const REPO_ROOT = path.resolve(process.cwd(), '..');

test('live elapsed timer ticks while active and freezes at finishedAt when completed', () => {
  const startIso = '2027-01-01T10:00:00.000Z';
  const startMs = Date.parse(startIso);

  const runningEarly = buildInsightActivity({
    modeHint: 'decision',
    phase: 'selecting_model',
    startedAtMs: startMs,
    nowMs: startMs + 2400,
    isStreaming: true,
  });
  assert.equal(runningEarly.isActive, true);
  assert.equal(runningEarly.elapsedLabel, '2.4s');

  const runningLater = buildInsightActivity({
    modeHint: 'decision',
    phase: 'executing',
    startedAtMs: startMs,
    nowMs: startMs + 5900,
    isStreaming: true,
  });
  assert.equal(runningLater.elapsedLabel, '5.9s');

  const finishedIso = '2027-01-01T10:00:03.200Z';
  const finished = buildInsightActivity({
    execution: {
      executionId: 'exec-123',
      mode: 'decision_supervisor',
      status: 'completed',
      createdAt: startIso,
      finishedAt: finishedIso,
      planSummary: 'Classified general query',
      supervisorPrimaryKey: 'ollama:qwen3',
      supervisorActualKey: 'ollama:qwen3',
      supervisorBackupActivated: false,
      workers: [],
      events: [],
    } as never,
    nowMs: startMs + 99_000,
    isStreaming: false,
  });
  assert.equal(finished.isActive, false);
  assert.equal(finished.elapsedLabel, '3.2s');
  assert.equal(finished.requestId, 'exec-123');
});

test('ordinary chat remains compact without workspace or tool activity', () => {
  const ordinary = buildInsightActivity({
    modeHint: 'direct',
    phase: 'streaming',
    isStreaming: true,
    startedAtMs: 1000,
    nowMs: 2500,
    session: {
      id: 's1',
      title: 'Greeting',
      model: 'ollama:llama3.2',
      messages: [
        {
          id: 'u1',
          role: 'user',
          content: 'hy',
          timestamp: 1000,
        },
      ],
      createdAt: 1000,
      updatedAt: 1000,
    } as never,
  });
  assert.equal(ordinary.isOrdinaryChat, true);
  assert.equal(ordinary.hasWorkspaceActivity, false);
  assert.equal(ordinary.hasToolActivity, false);
  assert.equal(ordinary.elapsedLabel, '1.5s');
  assert.equal(ordinary.usageSummary, null);
});

test('history scope filter cleanly separates workspace, project, and all entries', () => {
  const activity = buildInsightActivity({
    session: {
      id: 's2',
      title: 'Mixed session',
      model: 'ollama:qwen3',
      messages: [
        {
          id: 'a1',
          role: 'assistant',
          content: 'Plain answer',
          timestamp: 100,
          providerMetadata: { executionMode: 'auto' },
        },
        {
          id: 'a2',
          role: 'assistant',
          content: 'Built Python animation',
          timestamp: 200,
          providerMetadata: {
            executionMode: 'auto',
            workTaskId: 'wt-1',
          },
        },
      ],
      createdAt: 100,
      updatedAt: 200,
    } as never,
  });
  assert.equal(filterInsightHistory(activity.history, 'all').length, 2);
  assert.equal(filterInsightHistory(activity.history, 'project').length, 1);
  assert.equal(filterInsightHistory(activity.history, 'workspace').length, 1);
});

test('formatTokenThreshold never fabricates missing usage', () => {
  assert.equal(formatTokenThreshold(null), null);
  assert.equal(formatTokenThreshold(undefined), null);
  assert.equal(formatTokenThreshold(420), '<1K tok');
  assert.equal(formatTokenThreshold(1200), '1K+ tok');
  assert.equal(formatTokenThreshold(5000), '5K+ tok');
});

test('architecture section explicitly distinguishes deployed components from reference-only projects', () => {
  assert.ok(INSIGHT_SECTION_ORDER.includes('architecture'));
  assert.ok(
    ARCHITECTURE_MAPPING.every(
      item => item.status === 'integrated' || item.status === 'native'
    )
  );
  assert.ok(
    OPEN_SOURCE_REFERENCES.every(
      item => item.status === 'reference_only' || item.status === 'unavailable'
    )
  );
  const langfuseEntry = OPEN_SOURCE_REFERENCES.find(item =>
    item.implementation.includes('Langfuse')
  );
  assert.equal(langfuseEntry?.status, 'unavailable');
});

test('ChatPage removes redundant header buttons and standalone floating ChatProgressStatus bar', () => {
  const chatPage = fs.readFileSync(
    path.join(REPO_ROOT, 'frontend/src/pages/ChatPage.tsx'),
    'utf8'
  );
  assert.equal(chatPage.includes('header-workspace-button'), false);
  assert.equal(chatPage.includes('header-insight-button'), false);
  assert.equal(chatPage.includes('<ChatProgressStatus'), false);
  assert.equal(chatPage.includes('libre:open-chat-controls'), true);
  assert.equal(chatPage.includes('liveExecutionActivity='), true);
});

test('InsightWorkspacePanel uses backend host toolchains instead of navigator.userAgent', () => {
  const panel = fs.readFileSync(
    path.join(
      REPO_ROOT,
      'frontend/src/components/chat/InsightWorkspacePanel.tsx'
    ),
    'utf8'
  );
  assert.equal(panel.includes('navigator.userAgent'), false);
  assert.equal(panel.includes('insight-plus-menu-trigger'), true);
  assert.equal(panel.includes('`history-filter-${scope}`'), true);
  assert.equal(panel.includes("['workspace', 'project', 'all']"), true);
  assert.equal(panel.includes('insight-architecture-section'), true);
});

test('CapabilitiesPopover is mode-aware and honestly disables unsupported Web Search modes', () => {
  const popover = fs.readFileSync(
    path.join(
      REPO_ROOT,
      'frontend/src/components/composer/CapabilitiesPopover.tsx'
    ),
    'utf8'
  );
  const chatInput = fs.readFileSync(
    path.join(REPO_ROOT, 'frontend/src/components/ChatInput.tsx'),
    'utf8'
  );
  assert.equal(popover.includes('executionMode ='), true);
  assert.equal(popover.includes('capabilities-web-search-reason'), true);
  assert.equal(popover.includes('capabilities-open-session-settings'), true);
  assert.equal(chatInput.includes('webSearchDisabledReason='), true);
  assert.equal(chatInput.includes('webSearchUnsupportedDecision'), true);
  assert.equal(chatInput.includes('webSearchUnsupportedFusion'), true);
});

test('all 25 locale files include the new Stage 2 UI refinement keys', () => {
  const localesDir = path.join(REPO_ROOT, 'frontend/src/i18n/locales');
  const files = fs.readdirSync(localesDir).filter(f => f.endsWith('.json'));
  assert.equal(files.length, 25);

  for (const file of files) {
    const json = JSON.parse(
      fs.readFileSync(path.join(localesDir, file), 'utf8')
    );
    assert.ok(json.chat?.controls?.sessionInstructions, file);
    assert.ok(json.chat?.controls?.advancedGenerationSettings, file);
    assert.ok(json.chat?.controls?.openSessionSettings, file);
    assert.ok(json.chat?.composer?.decisionManagedHint, file);
    assert.ok(json.chat?.composer?.fusionManagedHint, file);
    assert.ok(json.chat?.composer?.webSearchUnsupportedDecision, file);
    assert.ok(json.chat?.composer?.webSearchUnsupportedFusion, file);
    assert.ok(json.chat?.insight?.labels?.requestId, file);
    assert.ok(json.chat?.insight?.sections?.architecture, file);
    assert.ok(json.chat?.insight?.historyFilters?.workspace, file);
    assert.ok(json.chat?.insight?.historyFilters?.project, file);
    assert.ok(json.chat?.insight?.historyFilters?.all, file);
    assert.ok(json.chat?.insight?.toolMenu?.terminalPowerShell, file);
    assert.ok(json.chat?.insight?.toolMenu?.newMobileEmulator, file);
  }
});
