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

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  applyArtifactDraft,
  buildArtifactModelUri,
  getArtifactDraftState,
  getArtifactEditorProfile,
  LARGE_LITE_BYTE_LIMIT,
  LARGE_LITE_LINE_LIMIT,
  READONLY_BYTE_LIMIT,
  resetArtifactDraft,
  resolveArtifactEditorLanguage,
  revertArtifactDraft,
  updateArtifactDraft,
  validateJsonContent,
  type ArtifactDraftMap,
} from './artifactEditor';

const utilsDir = path.dirname(fileURLToPath(import.meta.url));
const frontendDir = path.resolve(utilsDir, '..', '..');

test('language resolution covers JS/TS/JSON/HTML/CSS/Markdown/XML/SVG and falls back safely', () => {
  assert.equal(
    resolveArtifactEditorLanguage({
      type: 'code',
      language: 'tsx',
      title: 'App',
    }),
    'typescript'
  );
  assert.equal(
    resolveArtifactEditorLanguage({
      type: 'code',
      language: 'jsx',
      title: 'App',
    }),
    'javascript'
  );
  assert.equal(
    resolveArtifactEditorLanguage({ type: 'json', title: 'data.json' }),
    'json'
  );
  assert.equal(
    resolveArtifactEditorLanguage({ type: 'html', title: 'page.html' }),
    'html'
  );
  assert.equal(
    resolveArtifactEditorLanguage({
      type: 'code',
      language: 'sass',
      title: 's',
    }),
    'scss'
  );
  assert.equal(
    resolveArtifactEditorLanguage({ type: 'mermaid', title: 'chart' }),
    'markdown'
  );
  assert.equal(
    resolveArtifactEditorLanguage({ type: 'svg', title: 'logo.svg' }),
    'xml'
  );
  assert.equal(
    resolveArtifactEditorLanguage({ type: 'react', title: 'Widget.tsx' }),
    'typescript'
  );
  assert.equal(
    resolveArtifactEditorLanguage({ type: 'react', title: 'Widget.jsx' }),
    'javascript'
  );
  assert.equal(
    resolveArtifactEditorLanguage({
      type: 'code',
      language: 'unknown-dsl',
      title: 'x',
    }),
    'plaintext'
  );
});

test('model URIs are isolated, non-filesystem, and safe for special characters', () => {
  const uri = buildArtifactModelUri(
    '../../etc/passwd?a=1.2',
    'typescript',
    'react'
  );
  assert.match(uri, /^inmemory:\/\/libre-webui-artifacts\//);
  assert.ok(!uri.includes('..'));
  assert.ok(uri.endsWith('.tsx'));

  const jsUri = buildArtifactModelUri('a1', 'javascript', 'react');
  assert.ok(jsUri.endsWith('.jsx'));

  const emptyUri = buildArtifactModelUri('   ', 'plaintext');
  assert.equal(emptyUri, 'inmemory://libre-webui-artifacts/artifact.txt');
});

test('edit, apply, revert, reset, and reopen draft lifecycle works cleanly', () => {
  const artifact = {
    id: 'art-1',
    type: 'html' as const,
    title: 'Hello',
    content: '<h1>Orig</h1>',
  };
  let drafts: ArtifactDraftMap = {};

  assert.deepEqual(getArtifactDraftState(drafts, artifact), {
    draftContent: '<h1>Orig</h1>',
    appliedContent: '<h1>Orig</h1>',
    baseContent: '<h1>Orig</h1>',
    language: 'html',
    hasUnappliedEdits: false,
    hasAppliedEdits: false,
  });

  drafts = updateArtifactDraft(drafts, artifact, '<h1>Edited</h1>');
  let state = getArtifactDraftState(drafts, artifact);
  assert.equal(state.draftContent, '<h1>Edited</h1>');
  assert.equal(state.appliedContent, '<h1>Orig</h1>');
  assert.equal(state.hasUnappliedEdits, true);
  assert.equal(state.hasAppliedEdits, false);

  drafts = applyArtifactDraft(drafts, artifact);
  state = getArtifactDraftState(drafts, artifact);
  assert.equal(state.appliedContent, '<h1>Edited</h1>');
  assert.equal(state.hasUnappliedEdits, false);
  assert.equal(state.hasAppliedEdits, true);

  drafts = updateArtifactDraft(drafts, artifact, '<h1>Draft 2</h1>');
  drafts = revertArtifactDraft(drafts, artifact);
  state = getArtifactDraftState(drafts, artifact);
  assert.equal(state.draftContent, '<h1>Edited</h1>');
  assert.equal(state.hasUnappliedEdits, false);
  assert.equal(state.hasAppliedEdits, true);

  drafts = resetArtifactDraft(drafts, artifact);
  assert.equal('art-1' in drafts, false);
  assert.equal(
    getArtifactDraftState(drafts, artifact).draftContent,
    '<h1>Orig</h1>'
  );
});

test('unsaved edits are isolated across artifact switching and preserved on reopen', () => {
  const a1 = {
    id: 'a1',
    type: 'code' as const,
    title: 'One',
    content: 'const a = 1;',
  };
  const a2 = {
    id: 'a2',
    type: 'code' as const,
    title: 'Two',
    content: 'const b = 2;',
  };

  let drafts: ArtifactDraftMap = {};
  drafts = updateArtifactDraft(drafts, a1, 'const a = 99;');
  assert.equal(getArtifactDraftState(drafts, a2).draftContent, 'const b = 2;');
  assert.equal(getArtifactDraftState(drafts, a1).draftContent, 'const a = 99;');

  // Updated base content resets stale draft automatically.
  const a1Updated = { ...a1, content: 'const a = 3;' };
  assert.equal(
    getArtifactDraftState(drafts, a1Updated).draftContent,
    'const a = 3;'
  );
});

test('large-file safeguards downgrade rich features and fall back to read-only past limit', () => {
  assert.equal(getArtifactEditorProfile('small').mode, 'normal');

  const overBytes = 'a'.repeat(LARGE_LITE_BYTE_LIMIT + 1);
  assert.equal(getArtifactEditorProfile(overBytes).mode, 'large-lite');

  const overLines = Array.from(
    { length: LARGE_LITE_LINE_LIMIT + 1 },
    () => 'x'
  ).join('\n');
  assert.equal(getArtifactEditorProfile(overLines).mode, 'large-lite');

  const huge = 'a'.repeat(READONLY_BYTE_LIMIT + 1);
  assert.equal(getArtifactEditorProfile(huge).mode, 'readonly-fallback');
});

test('malformed JSON and hostile markup are handled safely without throwing', () => {
  assert.deepEqual(validateJsonContent('{"ok": true}'), { valid: true });
  const bad = validateJsonContent('{bad');
  assert.equal(bad.valid, false);
  assert.ok(typeof bad.error === 'string' && bad.error.length > 0);

  const hostileUri = buildArtifactModelUri('<script>alert(1)</script>', 'html');
  assert.doesNotMatch(hostileUri, /<script>/i);
});

test('Monaco wrapper, panel, and lightweight renderer preserve architecture & security invariants', () => {
  const monacoSrc = fs.readFileSync(
    path.join(frontendDir, 'src/components/ArtifactMonacoEditor.tsx'),
    'utf8'
  );
  assert.match(monacoSrc, /enableSchemaRequest:\s*false/);
  assert.match(monacoSrc, /allowComments:\s*false/);
  assert.match(monacoSrc, /treeViewsDndService\.js/);
  assert.match(monacoSrc, /codeLensCache\.js/);
  assert.match(monacoSrc, /outlineModel\.js/);
  assert.match(monacoSrc, /suggestMemory\.js/);

  const panelSrc = fs.readFileSync(
    path.join(frontendDir, 'src/components/ArtifactSlideOutPanel.tsx'),
    'utf8'
  );
  assert.match(panelSrc, /React\.lazy/);
  assert.doesNotMatch(panelSrc, /dangerouslySetInnerHTML/);

  const rendererSrc = fs.readFileSync(
    path.join(frontendDir, 'src/components/ArtifactRenderer.tsx'),
    'utf8'
  );
  assert.doesNotMatch(rendererSrc, /ArtifactMonacoEditor|monaco-editor/);
});

test('built frontend excludes Monaco from initial index.html and isolates lazy workers', () => {
  const distDir = path.join(frontendDir, 'dist');
  const indexHtml = fs.readFileSync(path.join(distDir, 'index.html'), 'utf8');
  assert.doesNotMatch(
    indexHtml,
    /monaco|editor\.worker|ts\.worker|editor\.api/i
  );

  const assetsDir = path.join(distDir, 'assets');
  const workers = fs
    .readdirSync(assetsDir)
    .filter(name => /\.worker-.*\.js$/.test(name));
  assert.ok(
    workers.length >= 5,
    `expected >= 5 workers, found ${workers.length}`
  );
  for (const worker of workers) {
    const code = fs.readFileSync(path.join(assetsDir, worker), 'utf8');
    new vm.Script(code, { filename: worker });
  }
});
