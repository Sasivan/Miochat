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

import { expect, test, type Page } from '@playwright/test';
import { mockLibreWebUiApi } from './lib/mockApi';
import { openSettingsTab } from './lib/settingsTab';

function trackRuntimeErrors(page: Page): string[] {
  const runtimeErrors: string[] = [];
  page.on('pageerror', err => {
    runtimeErrors.push(err.message);
  });
  page.on('console', msg => {
    if (msg.type() === 'error') {
      const text = msg.text();
      if (
        /status of 404|\[api\] API Error/i.test(text) ||
        /Encountered two children with the same key/i.test(text)
      ) {
        return;
      }
      runtimeErrors.push(text);
    }
  });
  return runtimeErrors;
}

const now = Date.now();

const s6aModels = [
  {
    name: 'llama3.2:3b',
    size: 2_048_000_000,
    digest: 'e2e-llama-digest',
    modified_at: new Date(now).toISOString(),
    details: {
      format: 'gguf',
      family: 'llama',
      families: ['llama'],
      parameter_size: '3B',
      quantization_level: 'Q4_0',
    },
  },
  {
    name: 'gpt-4o-mini',
    size: 0,
    digest: 'e2e-openai-digest',
    modified_at: new Date(now).toISOString(),
    isPlugin: true,
    pluginId: 'openai-alt',
    pluginName: 'OpenAI Alt',
    details: {
      format: 'api',
      family: 'gpt',
      families: ['gpt'],
      parameter_size: 'cloud',
      quantization_level: 'api',
    },
  },
];

const s6aPlugins = [
  {
    id: 'openai-alt',
    name: 'OpenAI Alt',
    type: 'chat' as const,
    endpoint: 'https://api.openai.com/v1/chat/completions',
    auth: {
      header: 'Authorization',
      key_env: 'OPENAI_API_KEY',
      prefix: 'Bearer ',
    },
    model_map: ['gpt-4o-mini'],
    active: true,
  },
];

const s6aCapabilities = [
  {
    key: 'ollama:llama3.2:3b',
    providerId: 'ollama',
    modelId: 'llama3.2:3b',
    displayName: 'Llama 3.2 3B',
    availability: 'available' as const,
    verificationStatus: 'verified',
    capabilities: {
      text: {
        capability: 'text',
        supported: true,
        status: 'verified',
        confidence: 0.98,
        provenance: 'probe',
        updatedAt: now,
      },
      streaming: {
        capability: 'streaming',
        supported: true,
        status: 'verified',
        confidence: 0.98,
        provenance: 'probe',
        updatedAt: now,
      },
      reasoning: {
        capability: 'reasoning',
        supported: true,
        status: 'inferred',
        confidence: 0.72,
        provenance: 'name',
        updatedAt: now,
      },
      vision: {
        capability: 'vision',
        supported: false,
        status: 'unsupported',
        confidence: 0.95,
        provenance: 'probe',
        updatedAt: now,
      },
      audio_in: {
        capability: 'audio_in',
        supported: false,
        status: 'unsupported',
        confidence: 0.95,
        provenance: 'probe',
        updatedAt: now,
      },
      audio_out: {
        capability: 'audio_out',
        supported: null,
        status: 'unknown',
        confidence: 0,
        provenance: 'default',
        updatedAt: now,
      },
      video_in: {
        capability: 'video_in',
        supported: null,
        status: 'unknown',
        confidence: 0,
        provenance: 'default',
        updatedAt: now,
      },
      tools: {
        capability: 'tools',
        supported: true,
        status: 'verified',
        confidence: 0.9,
        provenance: 'probe',
        updatedAt: now,
      },
      structured_output: {
        capability: 'structured_output',
        supported: true,
        status: 'verified',
        confidence: 0.9,
        provenance: 'probe',
        updatedAt: now,
      },
      coding: {
        capability: 'coding',
        supported: true,
        status: 'provider_declared',
        confidence: 0.85,
        provenance: 'manifest',
        updatedAt: now,
      },
    },
    taskScores: {
      general_chat: {
        category: 'general_chat',
        score: 0.9,
        confidence: 0.92,
        reasons: ['Verified default chat runtime'],
      },
    },
    lastUpdatedAt: now,
    lastVerifiedAt: now,
  },
  {
    key: 'openai-alt:gpt-4o-mini',
    providerId: 'openai-alt',
    modelId: 'gpt-4o-mini',
    displayName: 'GPT-4o Mini',
    availability: 'available' as const,
    verificationStatus: 'verified',
    capabilities: {
      text: {
        capability: 'text',
        supported: true,
        status: 'verified',
        confidence: 0.99,
        provenance: 'probe',
        updatedAt: now,
      },
      streaming: {
        capability: 'streaming',
        supported: true,
        status: 'verified',
        confidence: 0.99,
        provenance: 'probe',
        updatedAt: now,
      },
      reasoning: {
        capability: 'reasoning',
        supported: true,
        status: 'verified',
        confidence: 0.9,
        provenance: 'probe',
        updatedAt: now,
      },
      vision: {
        capability: 'vision',
        supported: true,
        status: 'verified',
        confidence: 0.96,
        provenance: 'probe',
        updatedAt: now,
      },
      audio_in: {
        capability: 'audio_in',
        supported: false,
        status: 'unsupported',
        confidence: 0.95,
        provenance: 'probe',
        updatedAt: now,
      },
      audio_out: {
        capability: 'audio_out',
        supported: false,
        status: 'unsupported',
        confidence: 0.95,
        provenance: 'probe',
        updatedAt: now,
      },
      video_in: {
        capability: 'video_in',
        supported: false,
        status: 'unsupported',
        confidence: 0.95,
        provenance: 'probe',
        updatedAt: now,
      },
      tools: {
        capability: 'tools',
        supported: true,
        status: 'verified',
        confidence: 0.95,
        provenance: 'probe',
        updatedAt: now,
      },
      structured_output: {
        capability: 'structured_output',
        supported: true,
        status: 'verified',
        confidence: 0.95,
        provenance: 'probe',
        updatedAt: now,
      },
      coding: {
        capability: 'coding',
        supported: true,
        status: 'verified',
        confidence: 0.94,
        provenance: 'probe',
        updatedAt: now,
      },
    },
    taskScores: {
      coding: {
        category: 'coding',
        score: 0.96,
        confidence: 0.95,
        reasons: ['Verified coding & structured output'],
      },
    },
    lastUpdatedAt: now,
    lastVerifiedAt: now,
  },
];

const sentStreams = () =>
  ((window as unknown as Record<string, unknown>).__libreChatStreams as
    Array<{ model?: string; content?: string }> | undefined) ?? [];

test('Gateway Intelligence: capability provenance, strict manual default, recommended notice, and automatic routing', async ({
  page,
}) => {
  const runtimeErrors = trackRuntimeErrors(page);
  await mockLibreWebUiApi(page, {
    models: s6aModels,
    plugins: s6aPlugins,
    gatewayCapabilities: s6aCapabilities,
    sessions: [
      {
        id: 's6a-routing-session',
        title: 'Routing Check',
        model: 'llama3.2:3b',
        providerType: 'ollama',
        createdAt: now,
        updatedAt: now,
        messages: [],
      },
    ],
  });

  await page.goto('/c/s6a-routing-session');
  const composer = page.getByRole('textbox', { name: 'Send a message' });
  await expect(composer).toBeVisible();

  // Open ModelSelector and inspect provenance + unsupported warnings
  await page.locator('button:has-text("llama3.2")').last().click();
  await expect(
    page.getByTestId('model-selector-capabilities').first()
  ).toContainText('98%');
  await expect(
    page.getByTestId('model-selector-capability-warning').first()
  ).toContainText(/Unsupported:.*vision/i);
  await page.keyboard.press('Escape');

  // Open ChatControlsPanel and verify strict manual default
  await page.getByRole('button', { name: 'Chat controls' }).click();
  await expect(page.getByTestId('chat-controls-routing-section')).toBeVisible();
  await expect(page.getByTestId('chat-control-routing-mode')).toHaveValue(
    'manual'
  );
  await expect(
    page.getByTestId('chat-controls-capability-provenance')
  ).toContainText('98%');

  // Send in manual mode -> model stays llama3.2:3b with no routing notice
  await composer.fill('Stay on manual selection');
  await page.keyboard.press('Enter');
  await expect
    .poll(async () => (await page.evaluate(sentStreams)).length)
    .toBe(1);
  expect((await page.evaluate(sentStreams))[0]?.model).toBe('llama3.2:3b');
  await expect(page.getByTestId('chat-routing-notice')).toHaveCount(0);

  // Switch to recommended -> evaluates recommendation without auto-switching
  await page
    .getByTestId('chat-control-routing-mode')
    .selectOption('recommended');
  await page.getByTestId('chat-control-routing-task').selectOption('coding');
  await expect(page.getByTestId('chat-controls-routing-preview')).toContainText(
    'gpt-4o-mini'
  );
  await page
    .getByTestId('chat-controls-routing-section')
    .locator('..')
    .locator('..')
    .getByRole('button', { name: 'Save' })
    .click();

  await composer.fill('Evaluate recommended mode');
  await page.keyboard.press('Enter');
  await expect
    .poll(async () => (await page.evaluate(sentStreams)).length)
    .toBe(2);
  expect((await page.evaluate(sentStreams))[1]?.model).toBe('llama3.2:3b');

  const notice = page.getByTestId('chat-routing-notice');
  await expect(notice).toBeVisible();
  await expect(notice).toContainText('gpt-4o-mini');
  await notice.getByRole('button', { name: 'Apply' }).click();
  await expect(notice).toHaveCount(0);

  // Switch to automatic -> substitutes model upon sending
  await page.getByTestId('chat-control-routing-mode').selectOption('automatic');
  await page
    .getByTestId('chat-controls-routing-section')
    .locator('..')
    .locator('..')
    .getByRole('button', { name: 'Save' })
    .click();

  await composer.fill('Use automatic gateway substitution');
  await page.keyboard.press('Enter');
  await expect
    .poll(async () => (await page.evaluate(sentStreams)).length)
    .toBe(3);
  expect((await page.evaluate(sentStreams))[2]?.model).toBe('llama3.2:3b');
  await expect(page.getByTestId('chat-routing-notice')).toContainText(
    /Automatic routing switched gpt-4o-mini to llama3\.2:3b/i
  );

  expect(runtimeErrors).toEqual([]);
});

test('Multimodal Processing: binary capabilities, async doc/media completion, cancellation, and 404 expiry recovery', async ({
  page,
}) => {
  const runtimeErrors = trackRuntimeErrors(page);
  await mockLibreWebUiApi(page, {
    processingHoldJobIds: ['proc-doc-3'],
    processingPollMissingJobIds: ['proc-doc-4'],
  });

  await page.goto('/');
  await openSettingsTab(page, 'documents');

  await expect(page.getByTestId('local-processing-capabilities')).toContainText(
    /Ghostscript:\s*ready/i
  );
  await expect(page.getByTestId('local-processing-capabilities')).toContainText(
    /whisper\.cpp:\s*ready/i
  );

  // 1. Document async job -> OCR completion
  await page.getByTestId('process-document-input').setInputFiles({
    name: 'scanned-contract.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from('%PDF-1.4\n%scanned', 'utf8'),
  });
  const docResult = page.getByTestId('processing-job-doc-result-proc-doc-1');
  await expect(docResult).toBeVisible({ timeout: 10000 });
  await expect(docResult).toContainText('Scanned OCR document content.');
  await expect(docResult).toContainText('tesseract');

  // 2. Media async job -> ASR transcript & timestamped frame OCR
  await page.getByTestId('process-media-input').setInputFiles({
    name: 'demo-briefing.mp4',
    mimeType: 'video/mp4',
    buffer: Buffer.from('00000018ftypmp42', 'utf8'),
  });
  const mediaResult = page.getByTestId(
    'processing-job-media-result-proc-media-2'
  );
  await expect(mediaResult).toBeVisible({ timeout: 10000 });
  await expect(mediaResult).toContainText(
    'Sample local ASR transcript segment.'
  );
  await expect(mediaResult).toContainText('Slide 1 Overview');

  // 3. Cancellation of held queued job
  await page.getByTestId('process-document-input').setInputFiles({
    name: 'cancel-target.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from('%PDF-1.4\n%cancel', 'utf8'),
  });
  const cancelBtn = page.getByTestId('processing-job-cancel-proc-doc-3');
  await expect(cancelBtn).toBeVisible();
  await cancelBtn.click();
  await expect(page.getByTestId('processing-job-row-proc-doc-3')).toContainText(
    'Cancelled'
  );

  // 4. 404 expired job handling stops polling and shows re-upload notice
  await page.getByTestId('process-document-input').setInputFiles({
    name: 'expired-job.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from('%PDF-1.4\n%expire', 'utf8'),
  });
  const expiredBanner = page.getByTestId('processing-job-expired-proc-doc-4');
  await expect(expiredBanner).toBeVisible({ timeout: 10000 });
  await expect(expiredBanner).toContainText(
    /expired from in-memory server queue/i
  );

  expect(runtimeErrors).toEqual([]);
});

test('Evaluation Harness: simulated disclaimer, CLI status, fixture runs, baseline pinning, and comparison', async ({
  page,
}) => {
  const runtimeErrors = trackRuntimeErrors(page);
  await mockLibreWebUiApi(page, { models: s6aModels });

  await page.goto('/evaluations');
  await page.getByRole('tab', { name: 'Evaluation Harness' }).click();

  await expect(page.getByTestId('harness-simulated-disclaimer')).toContainText(
    /Offline Simulated Evaluation Mode/i
  );
  await expect(page.getByTestId('harness-cli-card')).toContainText('0.128.0');
  await expect(page.getByTestId('harness-fixtures-card')).toContainText(
    /16\s+total cases/i
  );

  await page.getByTestId('harness-run-btn').click();
  await expect(page.getByTestId('harness-run-row-harness-run-1')).toBeVisible();
  await expect(page.getByTestId('harness-run-row-harness-run-1')).toContainText(
    '89%'
  );

  await page.getByTestId('harness-run-btn').click();
  await expect(page.getByTestId('harness-run-row-harness-run-2')).toBeVisible();
  await expect(page.getByTestId('harness-run-row-harness-run-2')).toContainText(
    '94%'
  );

  await page.getByTestId('harness-pin-btn-harness-run-1').click();
  await expect(page.getByTestId('harness-baselines-list')).toContainText(
    /default.*harness-/i
  );

  await page
    .getByTestId('harness-compare-baseline')
    .selectOption('harness-run-1');
  await page
    .getByTestId('harness-compare-candidate')
    .selectOption('harness-run-2');
  await page.getByTestId('harness-compare-btn').click();

  const comparison = page.getByTestId('harness-comparison-result');
  await expect(comparison).toBeVisible();
  await expect(comparison).toContainText('+5%');
  await expect(comparison).toContainText('overallScore');

  expect(runtimeErrors).toEqual([]);
});

test('Opt-In Fusion: fails closed cleanly when disabled on server', async ({
  page,
}) => {
  const runtimeErrors = trackRuntimeErrors(page);
  await mockLibreWebUiApi(page, {
    models: s6aModels,
    plugins: s6aPlugins,
    fusionEnabled: false,
    sessions: [
      {
        id: 's6a-fusion-disabled',
        title: 'Fusion Disabled',
        model: 'llama3.2:3b',
        providerType: 'ollama',
        createdAt: now,
        updatedAt: now,
        messages: [],
      },
    ],
  });

  await page.goto('/c/s6a-fusion-disabled');
  await page
    .getByRole('button', { name: 'Attachments and advanced features' })
    .click();
  await page.getByTestId('composer-menu-fusion').click();

  await expect(page.getByTestId('fusion-modal')).toBeVisible();
  await expect(page.getByTestId('fusion-disabled-banner')).toContainText(
    /Multi-Model Fusion is Disabled/i
  );
  await expect(page.getByTestId('fusion-estimate-btn')).toHaveCount(0);

  expect(runtimeErrors).toEqual([]);
});

test('Opt-In Fusion: requires estimate, double unchecked confirmation, and renders synthesis safely without script execution', async ({
  page,
}) => {
  const runtimeErrors = trackRuntimeErrors(page);
  await mockLibreWebUiApi(page, {
    models: s6aModels,
    plugins: s6aPlugins,
    fusionEnabled: true,
    fusionModels: [
      {
        key: 'ollama:llama3.2:3b',
        providerId: 'ollama',
        modelId: 'llama3.2:3b',
        inCooldown: false,
        hasAdapter: true,
        verificationStatus: 'verified',
      },
      {
        key: 'openai-alt:gpt-4o-mini',
        providerId: 'openai-alt',
        modelId: 'gpt-4o-mini',
        inCooldown: false,
        hasAdapter: true,
        verificationStatus: 'verified',
      },
    ],
    sessions: [
      {
        id: 's6a-fusion-enabled',
        title: 'Fusion Enabled',
        model: 'llama3.2:3b',
        providerType: 'ollama',
        createdAt: now,
        updatedAt: now,
        messages: [],
      },
    ],
  });

  await page.goto('/c/s6a-fusion-enabled');
  await page
    .getByRole('button', { name: 'Attachments and advanced features' })
    .click();
  await page.getByTestId('composer-menu-fusion').click();

  await expect(page.getByTestId('fusion-modal')).toBeVisible();
  await page
    .getByTestId('fusion-prompt-input')
    .fill('Compare safety and latency tradeoffs.');

  await page.getByTestId('fusion-estimate-btn').click();
  await expect(page.getByTestId('fusion-estimate-card')).toBeVisible();
  await expect(page.getByTestId('fusion-estimate-card')).toContainText(
    /Estimated requests:\s*3/i
  );

  const optInBox = page.getByTestId('fusion-opt-in-checkbox');
  const quotaBox = page.getByTestId('fusion-quota-checkbox');
  const executeBtn = page.getByTestId('fusion-execute-btn');

  // Both checkboxes must start unchecked and gate execution
  await expect(optInBox).not.toBeChecked();
  await expect(quotaBox).not.toBeChecked();
  await expect(executeBtn).toBeDisabled();

  await optInBox.check();
  await expect(executeBtn).toBeDisabled();

  await quotaBox.check();
  await expect(executeBtn).toBeEnabled();

  await executeBtn.click();
  await expect(page.getByTestId('fusion-execution-result')).toBeVisible();
  const synthesisOutput = page.getByTestId('fusion-synthesis-output');
  await expect(synthesisOutput).toContainText(
    '<script>window.__xss=true</script>'
  );

  const xssExecuted = await page.evaluate(
    () => (window as unknown as { __xss?: boolean }).__xss
  );
  expect(xssExecuted).toBeUndefined();

  await page.getByTestId('fusion-use-synthesis-btn').click();
  await expect(page.getByTestId('fusion-modal')).toHaveCount(0);
  await expect(
    page.getByRole('textbox', { name: 'Send a message' })
  ).toHaveValue(/Synthesized result/);

  expect(runtimeErrors).toEqual([]);
});
