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

const root = process.cwd();
const read = rel => fs.readFileSync(path.join(root, rel), 'utf8');

test('composer attachment helpers enforce MIME, size, max count, and clipboard extraction', async () => {
  const mod = await import(
    path.join(root, 'frontend/src/components/composer/composerAttachments.ts')
  );

  assert.equal(mod.MAX_COMPOSER_IMAGES, 10);
  assert.equal(mod.MAX_COMPOSER_IMAGE_BYTES, 10 * 1024 * 1024);
  assert.equal(mod.isSupportedImageMime('image/png'), true);
  assert.equal(mod.isSupportedImageMime('image/jpeg'), true);
  assert.equal(mod.isSupportedImageMime('image/gif'), true);
  assert.equal(mod.isSupportedImageMime('image/webp'), true);
  assert.equal(mod.isSupportedImageMime('application/x-msdownload'), false);
  assert.equal(mod.formatAttachmentSize(1536), '2 KB');
  assert.equal(mod.formatAttachmentSize(2 * 1024 * 1024), '2.0 MB');

  const png = new File(['abc'], 'shot.png', { type: 'image/png' });
  const exe = new File(['mz'], 'bad.exe', {
    type: 'application/x-msdownload',
  });
  const doc = new File(['hello'], 'notes.txt', { type: 'text/plain' });
  const huge = new File(['x'], 'big.png', { type: 'image/png' });
  Object.defineProperty(huge, 'size', { value: 11 * 1024 * 1024 });

  const processed = await mod.processAttachmentFiles([png, exe, doc, huge], {
    currentCount: 0,
    readAsDataUrl: async file => `data:${file.type};base64,ZmFrZQ==`,
  });

  assert.equal(processed.items.length, 1);
  assert.equal(processed.items[0].name, 'shot.png');
  assert.equal(processed.items[0].kind, 'image');
  assert.equal(processed.documentFiles.length, 1);
  assert.equal(processed.documentFiles[0].name, 'notes.txt');
  assert.deepEqual(processed.errors.map(e => e.code).sort(), [
    'too_large',
    'unsupported_type',
  ]);

  // Max image count cap
  const capped = await mod.processAttachmentFiles([png], {
    currentCount: 10,
    readAsDataUrl: async () => 'data:image/png;base64,AA==',
  });
  assert.equal(capped.items.length, 0);
  assert.equal(capped.errors[0].code, 'max_count');

  // Clipboard extraction handles unnamed pasted screenshot files
  const unnamed = new File(['img'], '', { type: 'image/png' });
  const files = mod.collectFilesFromClipboard({
    items: [
      {
        kind: 'file',
        type: 'image/png',
        getAsFile: () => unnamed,
      },
    ],
    files: [],
  });
  assert.equal(files.length, 1);
  assert.match(files[0].name, /^pasted-image-1\.png$/);
});

test('refresh deduplication and distinct backend vs Ollama health state are preserved', () => {
  const chatStore = read('frontend/src/store/chatStore.ts');
  const initHook = read('frontend/src/hooks/useInitializeApp.ts');
  const authStore = read('frontend/src/store/authStore.ts');
  const modelApi = read('frontend/src/utils/api/modelApi.ts');

  assert.match(modelApi, /checkBackendLive/);
  assert.match(chatStore, /inFlightLoadModels/);
  assert.match(chatStore, /inFlightLoadSessions/);
  assert.match(chatStore, /inFlightRetryOllama/);
  assert.match(chatStore, /modelCatalogErrorToastId/);
  assert.match(chatStore, /ollamaStatus/);
  assert.match(chatStore, /backendStatus/);
  assert.match(chatStore, /providerDiscoveryError/);
  assert.match(chatStore, /retryOllama/);
  assert.match(initHook, /checkBackendLive/);
  assert.match(initHook, /lastPluginsSigRef/);
  assert.doesNotMatch(authStore, /ollamaApi\.checkHealth/);
});

test('compact composer places attachments above input and wires Ctrl+V paste and drag-drop', () => {
  const chatInput = read('frontend/src/components/ChatInput.tsx');
  const chatPage = read('frontend/src/pages/ChatPage.tsx');

  // Attachments above CodeAwareTextarea in ChatInput
  const attIdxInput = chatInput.indexOf('<ComposerAttachments');
  const taIdxInput = chatInput.indexOf('<CodeAwareTextarea');
  assert.ok(attIdxInput > 0 && taIdxInput > attIdxInput);
  assert.match(chatInput, /onPaste=\{handlePaste\}/);
  assert.match(chatInput, /onDrop=\{handleDrop\}/);

  // Attachments above CodeAwareTextarea in ChatPage welcome screen
  const attIdxPage = chatPage.indexOf('<ComposerAttachments');
  const taIdxPage = chatPage.indexOf('<CodeAwareTextarea');
  assert.ok(attIdxPage > 0 && taIdxPage > attIdxPage);
  assert.match(chatPage, /onPaste=\{handleWelcomePaste\}/);
  assert.match(chatPage, /starter-card-\$\{card\.id\}/);

  // Insight workspace opens on desktop by default and only switches via explicit user/event triggers
  assert.match(chatPage, /libre:open-chat-workspace/);
  assert.match(chatPage, /libre:open-insight/);
  assert.match(chatPage, /data-testid='header-insight-button'/);
});

test('unified Mode & Model popup replaces standalone FusionPanel with Auto/Decision/Fusion/Models tabs', () => {
  const selector = read(
    'frontend/src/components/composer/UnifiedModeModelSelector.tsx'
  );
  const capabilities = read(
    'frontend/src/components/composer/CapabilitiesPopover.tsx'
  );
  const chatInput = read('frontend/src/components/ChatInput.tsx');
  const chatPage = read('frontend/src/pages/ChatPage.tsx');

  // Standalone FusionPanel deleted & unreferenced
  assert.equal(
    fs.existsSync(
      path.join(root, 'frontend/src/components/chat/FusionPanel.tsx')
    ),
    false
  );
  assert.doesNotMatch(chatInput, /FusionPanel/);
  assert.doesNotMatch(chatPage, /FusionPanel/);

  // 4 tabs only: Auto, Decision, Fusion, Models (no Direct tab)
  assert.match(selector, /id: 'auto'/);
  assert.match(selector, /id: 'decision'/);
  assert.match(selector, /id: 'fusion'/);
  assert.match(selector, /id: 'models'/);
  assert.doesNotMatch(selector, /id: 'direct'/);
  assert.match(selector, /libre:open-fusion/);
  assert.match(selector, /retry-ollama-button/);

  // Fusion execution requires explicit opt-in confirmation
  assert.match(selector, /disabled=\{!fusionOptIn \|\| fusionBusy\}/);

  // Capabilities popover holds Thinking, Execution (Ask/Agent/Manual), Web Search
  assert.match(capabilities, /exec-behavior-\$\{item\.id\}/);
  assert.match(capabilities, /capabilities-web-search-toggle/);
  assert.match(capabilities, /thinking-option-/);
});
