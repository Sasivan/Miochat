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

import { expect, test } from '@playwright/test';
import { mockLibreWebUiApi } from './lib/mockApi';

test('/api/artifacts/sandbox route headers enforce strict CSP and nested sandbox attributes', async ({
  page,
}) => {
  await mockLibreWebUiApi(page);
  await page.goto('/');

  const probe = await page.evaluate(async () => {
    const res = await fetch('/api/artifacts/sandbox');
    return {
      status: res.status,
      csp: res.headers.get('content-security-policy') || '',
      permissions: res.headers.get('permissions-policy') || '',
      nosniff: res.headers.get('x-content-type-options') || '',
      referrer: res.headers.get('referrer-policy') || '',
      body: await res.text(),
    };
  });

  expect(probe.status).toBe(200);
  expect(probe.csp).not.toContain('allow-popups');
  expect(probe.csp).toContain("object-src 'none'");
  expect(probe.csp).toContain("manifest-src 'none'");
  expect(probe.csp).toContain("form-action 'none'");
  expect(probe.csp).toContain("base-uri 'none'");
  expect(probe.nosniff).toBe('nosniff');
  expect(probe.referrer).toBe('no-referrer');
  expect(probe.permissions).toContain('clipboard-read=()');
  expect(probe.body).toContain('MAX_ARTIFACT_HTML_CHARS');
});

test('hostile HTML artifact enforces opaque origin, blocks parent access and popups, and strips dangerous markup', async ({
  page,
}) => {
  const now = Date.now();
  const hostileHtml = `<!DOCTYPE html>
<html>
  <head>
    <base href="https://evil.example/">
    <meta http-equiv="refresh" content="0;url=https://evil.example/">
  </head>
  <body>
    <object data="https://evil.example/a"></object>
    <embed src="https://evil.example/b">
    <form id="f" action="https://evil.example/submit"></form>
    <a id="jslink" href="javascript:alert(1)" target="_top">Bad</a>
    <iframe id="evil-nested" src="https://evil.example/frame"></iframe>
    <div id="probe"></div>
    <script>
      var canReadParent = false;
      try { canReadParent = Boolean(parent.document.body); } catch (e) {}
      var canReadStorage = false;
      try { canReadStorage = Boolean(parent.localStorage); } catch (e) {}
      var popupOpened = null;
      try { popupOpened = window.open('https://example.com/'); } catch (e) { popupOpened = null; }
      document.getElementById('probe').textContent = JSON.stringify({
        origin: window.origin,
        canReadParent: canReadParent,
        canReadStorage: canReadStorage,
        popupBlocked: popupOpened === null
      });
    </script>
  </body>
</html>`;

  await mockLibreWebUiApi(page, {
    sessions: [
      {
        id: 'hostile-html',
        title: 'Hostile HTML',
        model: 'llama3.2:3b',
        createdAt: now,
        updatedAt: now,
        messages: [
          {
            id: 'a-hostile',
            role: 'assistant',
            content: 'Hostile preview',
            timestamp: now,
            artifacts: [
              {
                id: 'hostile-html-1',
                type: 'html',
                title: 'Hostile Test',
                content: hostileHtml,
                createdAt: now,
                updatedAt: now,
              },
            ],
          },
        ],
      },
    ],
  });

  await page.goto('/c/hostile-html');
  await page.locator('button[title="Open in panel"]:visible').first().click();

  const panel = page.getByTestId('artifact-slide-out-panel');
  await expect(panel).toBeVisible();

  const frame = panel
    .frameLocator('iframe[title="Hostile Test"]')
    .first()
    .frameLocator('iframe[title="Artifact"]');
  await expect(frame.locator('#probe')).toBeVisible();

  const result = JSON.parse(
    (await frame.locator('#probe').textContent()) || '{}'
  );
  expect(result).toEqual({
    origin: 'null',
    canReadParent: false,
    canReadStorage: false,
    popupBlocked: true,
  });

  await expect(frame.locator('#evil-nested')).toHaveCount(0);
  await expect(frame.locator('object')).toHaveCount(0);
  await expect(frame.locator('embed')).toHaveCount(0);
  await expect(frame.locator('meta[http-equiv="refresh"]')).toHaveCount(0);
  expect(await frame.locator('#f').getAttribute('action')).toBeNull();
  expect(await frame.locator('#jslink').getAttribute('href')).toBeNull();
  expect(await frame.locator('#jslink').getAttribute('target')).toBe('_blank');
});

test('hostile SVG strips scripts, foreignObject, DOCTYPE, event handlers, and unsafe URLs under sandbox=""', async ({
  page,
}) => {
  const now = Date.now();
  const hostileSvg = `<!DOCTYPE svg [<!ENTITY xxe SYSTEM "file:///etc/passwd">]>
<?xml-stylesheet type="text/xsl" href="https://evil.example/x.xsl"?>
<svg xmlns="http://www.w3.org/2000/svg" onload="parent.document.body.dataset.pwn='1'" width="120" height="120">
  <script>parent.document.body.dataset.pwn='2'</script>
  <foreignObject><div>bad</div></foreignObject>
  <a href="javascript:alert(1)"><rect width="120" height="120" fill="blue"/></a>
</svg>`;

  await mockLibreWebUiApi(page, {
    sessions: [
      {
        id: 'hostile-svg-s4c',
        title: 'Hostile SVG',
        model: 'llama3.2:3b',
        createdAt: now,
        updatedAt: now,
        messages: [
          {
            id: 'a-svg',
            role: 'assistant',
            content: 'SVG',
            timestamp: now,
            artifacts: [
              {
                id: 'hostile-svg-1',
                type: 'svg',
                title: 'SVG Shield',
                content: hostileSvg,
                createdAt: now,
                updatedAt: now,
              },
            ],
          },
        ],
      },
    ],
  });

  await page.goto('/c/hostile-svg-s4c');
  await page.locator('button[title="Open in panel"]:visible').first().click();

  const panel = page.getByTestId('artifact-slide-out-panel');
  const svgFrame = panel.getByTestId('artifact-svg-preview');
  await expect(svgFrame).toHaveAttribute('sandbox', '');
  const srcdoc = (await svgFrame.getAttribute('srcdoc')) || '';
  expect(srcdoc).toContain("script-src 'none'");
  expect(srcdoc).not.toContain('<script');
  expect(srcdoc).not.toContain('<foreignObject');
  expect(srcdoc).not.toContain('<!DOCTYPE svg');
  expect(srcdoc).not.toContain('<!ENTITY');
  expect(srcdoc).not.toContain('xml-stylesheet');
  expect(srcdoc).not.toContain('javascript:');
  expect(srcdoc).not.toContain('onload=');
  await expect(page.locator('body')).not.toHaveAttribute('data-pwn');
});

test('editing hostile SVG markup inside Monaco and clicking Apply still enforces sandbox="" and sanitization', async ({
  page,
}) => {
  const now = Date.now();
  await mockLibreWebUiApi(page, {
    sessions: [
      {
        id: 'edit-svg-s4c',
        title: 'Edit SVG',
        model: 'llama3.2:3b',
        createdAt: now,
        updatedAt: now,
        messages: [
          {
            id: 'a-edit-svg',
            role: 'assistant',
            content: 'SVG',
            timestamp: now,
            artifacts: [
              {
                id: 'edit-svg-1',
                type: 'svg',
                title: 'Editable SVG',
                content:
                  '<svg xmlns="http://www.w3.org/2000/svg"><circle cx="10" cy="10" r="5"/></svg>',
                createdAt: now,
                updatedAt: now,
              },
            ],
          },
        ],
      },
    ],
  });

  await page.goto('/c/edit-svg-s4c');
  await page.locator('button[title="Open in panel"]:visible').first().click();

  const panel = page.getByTestId('artifact-slide-out-panel');
  await panel.getByRole('button', { name: /code/i }).click();
  const monaco = panel.getByTestId('artifact-monaco-editor');
  await expect(monaco.locator('.monaco-editor')).toBeVisible();

  await monaco.locator('.monaco-editor').click();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.press('Backspace');
  await page.keyboard.insertText(
    '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><script>alert(1)</script><rect width="10" height="10"/></svg>'
  );
  await panel.getByTestId('artifact-apply-button').click();
  await panel.getByRole('button', { name: /preview/i }).click();

  const svgFrame = panel.getByTestId('artifact-svg-preview');
  await expect(svgFrame).toHaveAttribute('sandbox', '');
  const srcdoc = (await svgFrame.getAttribute('srcdoc')) || '';
  expect(srcdoc).not.toContain('<script');
  expect(srcdoc).not.toContain('onload=');
});
