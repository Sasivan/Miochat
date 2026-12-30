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

function trackMonacoRequests(page: Page) {
  const monacoRequests: string[] = [];
  const runtimeErrors: string[] = [];
  page.on('request', req => {
    const url = req.url();
    if (/monaco|ArtifactMonacoEditor|editor\.api|\.worker/i.test(url)) {
      monacoRequests.push(url);
    }
  });
  page.on('pageerror', err => {
    runtimeErrors.push(err.message);
  });
  page.on('console', msg => {
    if (msg.type() === 'error') {
      runtimeErrors.push(msg.text());
    }
  });
  return { monacoRequests, runtimeErrors };
}

test('zero Monaco chunks or workers load on /login', async ({ page }) => {
  await mockLibreWebUiApi(page, {
    systemInfo: {
      requiresAuth: true,
      hasUsers: true,
      userCount: 1,
      signupEnabled: false,
      version: '0.47.0-e2e',
    },
  });
  const { monacoRequests } = trackMonacoRequests(page);
  await page.goto('/login');
  await expect(
    page.getByRole('button', { name: /sign in|login/i })
  ).toBeVisible();
  expect(monacoRequests).toEqual([]);
});

test('zero Monaco chunks or workers load on initial chat before opening Canvas', async ({
  page,
}) => {
  await mockLibreWebUiApi(page);
  const { monacoRequests } = trackMonacoRequests(page);
  await page.goto('/');
  await page.getByRole('button', { name: /New Chat/i }).click();
  await expect(page.locator('textarea').first()).toBeVisible();
  expect(monacoRequests).toEqual([]);
});

test('chat composer and file attachment input work cleanly', async ({
  page,
}) => {
  await mockLibreWebUiApi(page);
  await page.goto('/');
  await page.getByRole('button', { name: /New Chat/i }).click();
  const composer = page.locator('textarea').first();
  await expect(composer).toBeVisible();
  await composer.fill('Verify composer input');
  await expect(composer).toHaveValue('Verify composer input');
  await page.getByRole('button', { name: /Attach images/i }).click();
  const fileInput = page.locator('input[type="file"]').first();
  await expect(fileInput).toBeAttached();
});

test('Monaco mounts cleanly for JS, TS, JSON, HTML, and SVG with zero DI or worker errors', async ({
  page,
}) => {
  const now = Date.now();
  await mockLibreWebUiApi(page, {
    sessions: [
      {
        id: 'monaco-langs',
        title: 'Multi-language artifacts',
        model: 'llama3.2:3b',
        createdAt: now,
        updatedAt: now,
        messages: [
          {
            id: 'a-langs',
            role: 'assistant',
            content: 'Artifacts ready',
            timestamp: now,
            artifacts: [
              {
                id: 'art-js',
                type: 'code',
                language: 'javascript',
                title: 'app.js',
                content: 'const x = 1;',
                createdAt: now,
                updatedAt: now,
              },
              {
                id: 'art-ts',
                type: 'code',
                language: 'typescript',
                title: 'app.ts',
                content: 'const y: number = 2;',
                createdAt: now,
                updatedAt: now,
              },
              {
                id: 'art-json',
                type: 'json',
                title: 'data.json',
                content: '{"ok": true}',
                createdAt: now,
                updatedAt: now,
              },
              {
                id: 'art-html',
                type: 'html',
                title: 'index.html',
                content: '<h1>Hello</h1>',
                createdAt: now,
                updatedAt: now,
              },
              {
                id: 'art-svg',
                type: 'svg',
                title: 'icon.svg',
                content:
                  '<svg xmlns="http://www.w3.org/2000/svg"><rect width="10" height="10"/></svg>',
                createdAt: now,
                updatedAt: now,
              },
            ],
          },
        ],
      },
    ],
  });

  const { runtimeErrors } = trackMonacoRequests(page);
  await page.goto('/c/monaco-langs');

  const openButtons = page.locator('button[title="Open in panel"]:visible');
  await expect(openButtons.first()).toBeVisible();
  await openButtons.nth(0).click();

  const panel = page.getByTestId('artifact-slide-out-panel');
  await expect(panel.getByTestId('artifact-monaco-editor')).toBeVisible({
    timeout: 15_000,
  });
  await expect(panel.locator('.monaco-editor')).toBeVisible({
    timeout: 15_000,
  });

  await openButtons.nth(1).click();
  await expect(panel.locator('.monaco-editor')).toBeVisible();

  await openButtons.nth(2).click();
  await panel.getByRole('button', { name: /code/i }).click();
  await expect(panel.locator('.monaco-editor')).toBeVisible();

  await openButtons.nth(3).click();
  await panel.getByRole('button', { name: /code/i }).click();
  await expect(panel.locator('.monaco-editor')).toBeVisible();

  await openButtons.nth(4).click();
  await panel.getByRole('button', { name: /code/i }).click();
  await expect(panel.locator('.monaco-editor')).toBeVisible();

  expect(runtimeErrors.filter(e => /UNKNOWN service|worker/i.test(e))).toEqual(
    []
  );
});

test('Monaco editing lifecycle: unsaved badge, JSON warning, Revert, Apply, Reset, and resize drag', async ({
  page,
}) => {
  const now = Date.now();
  await mockLibreWebUiApi(page, {
    sessions: [
      {
        id: 'monaco-edit',
        title: 'Edit JSON',
        model: 'llama3.2:3b',
        createdAt: now,
        updatedAt: now,
        messages: [
          {
            id: 'a-edit',
            role: 'assistant',
            content: 'JSON',
            timestamp: now,
            artifacts: [
              {
                id: 'edit-json',
                type: 'json',
                title: 'config.json',
                content: '{"count": 1}',
                createdAt: now,
                updatedAt: now,
              },
            ],
          },
        ],
      },
    ],
  });

  await page.setViewportSize({ width: 1400, height: 900 });
  await page.goto('/c/monaco-edit');
  await page.locator('button[title="Open in panel"]:visible').first().click();

  const panel = page.getByTestId('artifact-slide-out-panel');
  await panel.getByRole('button', { name: /code/i }).click();
  const monaco = panel.getByTestId('artifact-monaco-editor');
  await expect(monaco.locator('.monaco-editor')).toBeVisible();

  await monaco.locator('.monaco-editor').click();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.press('Backspace');
  await page.keyboard.insertText('{invalid');

  await expect(panel.getByTestId('artifact-unsaved-badge')).toBeVisible();
  await expect(panel.getByTestId('artifact-json-warning')).toBeVisible();

  await panel.getByRole('button', { name: /preview/i }).click();
  await expect(panel.getByTestId('artifact-unsaved-dot')).toBeVisible();
  await panel.getByRole('button', { name: /code/i }).click();

  await panel.getByTestId('artifact-revert-button').click();
  await expect(panel.getByTestId('artifact-unsaved-badge')).toBeHidden();

  await monaco.locator('.monaco-editor').click();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.press('Backspace');
  await page.keyboard.insertText('{"count": 42}');
  await page.keyboard.press('ControlOrMeta+s');

  await expect(panel.getByTestId('artifact-edited-badge')).toBeVisible();
  await panel.getByRole('button', { name: /preview/i }).click();
  await expect(panel).toContainText('42');

  await panel.getByRole('button', { name: /code/i }).click();
  await panel.getByTestId('artifact-reset-button').click();
  await expect(panel.getByTestId('artifact-edited-badge')).toBeHidden();

  const handle = panel.getByTestId('artifact-resize-handle');
  const box = await handle.boundingBox();
  if (box) {
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x - 100, box.y + box.height / 2);
    await page.mouse.up();
  }
  await expect(monaco.locator('.monaco-editor')).toBeVisible();
});
