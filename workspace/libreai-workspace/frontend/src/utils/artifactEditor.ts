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

import type { Artifact } from '@/types';

export type SupportedArtifactEditorLanguage =
  | 'javascript'
  | 'typescript'
  | 'json'
  | 'html'
  | 'css'
  | 'scss'
  | 'less'
  | 'markdown'
  | 'xml'
  | 'plaintext';

export type ArtifactEditorProfileMode =
  | 'normal'
  | 'large-lite'
  | 'readonly-fallback';

export interface ArtifactEditorProfile {
  mode: ArtifactEditorProfileMode;
  byteLength: number;
  lineCount: number;
}

export interface ArtifactDraftEntry {
  baseContent: string;
  draftContent: string;
  appliedContent: string;
  language: SupportedArtifactEditorLanguage;
  updatedAt: number;
}

export type ArtifactDraftMap = Record<string, ArtifactDraftEntry>;

export interface ArtifactDraftState {
  draftContent: string;
  appliedContent: string;
  baseContent: string;
  language: SupportedArtifactEditorLanguage;
  hasUnappliedEdits: boolean;
  hasAppliedEdits: boolean;
}

export interface JsonValidationResult {
  valid: boolean;
  error?: string;
}

export const LARGE_LITE_BYTE_LIMIT = 256 * 1024;
export const LARGE_LITE_LINE_LIMIT = 5000;
export const READONLY_BYTE_LIMIT = 2 * 1024 * 1024;

const ALLOWED_LANGUAGES = new Set<SupportedArtifactEditorLanguage>([
  'javascript',
  'typescript',
  'json',
  'html',
  'css',
  'scss',
  'less',
  'markdown',
  'xml',
  'plaintext',
]);

const LANGUAGE_ALIASES: Record<string, SupportedArtifactEditorLanguage> = {
  js: 'javascript',
  jsx: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  javascript: 'javascript',
  ts: 'typescript',
  tsx: 'typescript',
  mts: 'typescript',
  cts: 'typescript',
  typescript: 'typescript',
  json: 'json',
  jsonc: 'json',
  html: 'html',
  htm: 'html',
  css: 'css',
  scss: 'scss',
  sass: 'scss',
  less: 'less',
  md: 'markdown',
  markdown: 'markdown',
  svg: 'xml',
  xml: 'xml',
  xhtml: 'xml',
  txt: 'plaintext',
  text: 'plaintext',
  plain: 'plaintext',
  plaintext: 'plaintext',
};

const LANGUAGE_EXTENSIONS: Record<SupportedArtifactEditorLanguage, string> = {
  javascript: 'js',
  typescript: 'ts',
  json: 'json',
  html: 'html',
  css: 'css',
  scss: 'scss',
  less: 'less',
  markdown: 'md',
  xml: 'xml',
  plaintext: 'txt',
};

const textEncoder = new TextEncoder();

function normalizeExplicitLanguage(
  language?: string
): SupportedArtifactEditorLanguage | null {
  if (!language) return null;
  const normalized = language.trim().toLowerCase();
  if (!normalized) return null;
  if (normalized in LANGUAGE_ALIASES) {
    return LANGUAGE_ALIASES[normalized];
  }
  return ALLOWED_LANGUAGES.has(normalized as SupportedArtifactEditorLanguage)
    ? (normalized as SupportedArtifactEditorLanguage)
    : null;
}

export function resolveArtifactEditorLanguage(
  artifact: Pick<Artifact, 'type' | 'language' | 'title'>
): SupportedArtifactEditorLanguage {
  const explicit = normalizeExplicitLanguage(artifact.language);
  if (explicit) return explicit;

  switch (artifact.type.trim().toLowerCase()) {
    case 'html':
      return 'html';
    case 'svg':
      return 'xml';
    case 'json':
      return 'json';
    case 'css':
      return 'css';
    case 'react': {
      const title = (artifact.title ?? '').trim().toLowerCase();
      return /\.(tsx|ts)$/.test(title) ? 'typescript' : 'javascript';
    }
    case 'mermaid':
      return 'markdown';
    default:
      return 'plaintext';
  }
}

export function getArtifactEditorProfile(
  content: string
): ArtifactEditorProfile {
  const byteLength = textEncoder.encode(content).byteLength;
  const lineCount = content.length === 0 ? 1 : content.split(/\r?\n/).length;

  if (byteLength > READONLY_BYTE_LIMIT) {
    return {
      mode: 'readonly-fallback',
      byteLength,
      lineCount,
    };
  }
  if (
    byteLength > LARGE_LITE_BYTE_LIMIT ||
    lineCount > LARGE_LITE_LINE_LIMIT
  ) {
    return {
      mode: 'large-lite',
      byteLength,
      lineCount,
    };
  }
  return {
    mode: 'normal',
    byteLength,
    lineCount,
  };
}

export function buildArtifactModelUri(
  artifactId: string,
  language: SupportedArtifactEditorLanguage,
  artifactType?: string
): string {
  const encodedId =
    encodeURIComponent(artifactId.trim() || 'artifact').replace(/\./g, '%2E') ||
    'artifact';
  const normalizedType = (artifactType ?? '').trim().toLowerCase();
  let ext = LANGUAGE_EXTENSIONS[language] ?? 'txt';
  if (normalizedType === 'react') {
    ext = language === 'typescript' ? 'tsx' : 'jsx';
  }
  return `inmemory://libre-webui-artifacts/${encodedId}.${ext}`;
}

export function validateJsonContent(content: string): JsonValidationResult {
  try {
    JSON.parse(content);
    return { valid: true };
  } catch (error) {
    return {
      valid: false,
      error: error instanceof Error ? error.message : 'Invalid JSON',
    };
  }
}

export function getArtifactDraftState(
  drafts: ArtifactDraftMap,
  artifact: Pick<Artifact, 'id' | 'type' | 'content' | 'language' | 'title'>
): ArtifactDraftState {
  const entry = drafts[artifact.id];
  const resolvedLanguage = resolveArtifactEditorLanguage(artifact);

  if (!entry || entry.baseContent !== artifact.content) {
    return {
      draftContent: artifact.content,
      appliedContent: artifact.content,
      baseContent: artifact.content,
      language: resolvedLanguage,
      hasUnappliedEdits: false,
      hasAppliedEdits: false,
    };
  }

  return {
    draftContent: entry.draftContent,
    appliedContent: entry.appliedContent,
    baseContent: entry.baseContent,
    language: entry.language,
    hasUnappliedEdits: entry.draftContent !== entry.appliedContent,
    hasAppliedEdits: entry.appliedContent !== entry.baseContent,
  };
}

export function updateArtifactDraft(
  drafts: ArtifactDraftMap,
  artifact: Pick<Artifact, 'id' | 'type' | 'content' | 'language' | 'title'>,
  nextDraftContent: string,
  language: SupportedArtifactEditorLanguage = resolveArtifactEditorLanguage(
    artifact
  )
): ArtifactDraftMap {
  const state = getArtifactDraftState(drafts, artifact);
  if (
    nextDraftContent === state.baseContent &&
    state.appliedContent === state.baseContent
  ) {
    if (!(artifact.id in drafts)) return drafts;
    const next = { ...drafts };
    delete next[artifact.id];
    return next;
  }

  return {
    ...drafts,
    [artifact.id]: {
      baseContent: state.baseContent,
      draftContent: nextDraftContent,
      appliedContent: state.appliedContent,
      language,
      updatedAt: Date.now(),
    },
  };
}

export function applyArtifactDraft(
  drafts: ArtifactDraftMap,
  artifact: Pick<Artifact, 'id' | 'content'>
): ArtifactDraftMap {
  const entry = drafts[artifact.id];
  if (!entry || entry.baseContent !== artifact.content) return drafts;

  if (entry.draftContent === entry.baseContent) {
    const next = { ...drafts };
    delete next[artifact.id];
    return next;
  }

  return {
    ...drafts,
    [artifact.id]: {
      ...entry,
      appliedContent: entry.draftContent,
      updatedAt: Date.now(),
    },
  };
}

export function revertArtifactDraft(
  drafts: ArtifactDraftMap,
  artifact: Pick<Artifact, 'id' | 'content'>
): ArtifactDraftMap {
  const entry = drafts[artifact.id];
  if (!entry || entry.baseContent !== artifact.content) return drafts;

  if (entry.appliedContent === entry.baseContent) {
    const next = { ...drafts };
    delete next[artifact.id];
    return next;
  }

  return {
    ...drafts,
    [artifact.id]: {
      ...entry,
      draftContent: entry.appliedContent,
      updatedAt: Date.now(),
    },
  };
}

export function resetArtifactDraft(
  drafts: ArtifactDraftMap,
  artifact: Pick<Artifact, 'id'>
): ArtifactDraftMap {
  if (!(artifact.id in drafts)) return drafts;
  const next = { ...drafts };
  delete next[artifact.id];
  return next;
}
