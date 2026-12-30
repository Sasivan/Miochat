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
import test from 'node:test';
import {
  DEFAULT_ROUTING_MODE,
  extractApiError,
  findModelCapabilityRecord,
  gatewayModelKeyFromModel,
  gatewayModelKeyFromSelection,
  inferRequiredCapabilities,
  resolveEffectiveRoutingMode,
  summarizeModelCapabilities,
} from './gatewayIntelligence';
import {
  isProcessingJobExpiredError,
  isTerminalProcessingStatus,
  markProcessingJobExpired,
  mergeProcessingJobRecord,
  upsertProcessingJobRecord,
} from './processingJobs';
import { isSupportedMediaProcessingFile } from './documentUploadTypes';
import { HttpError } from './api/httpClient';
import type {
  CapabilityEvidenceRecord,
  CapabilityName,
  ModelCapabilityRecord,
  ProcessingJobRecord,
  TaskCategory,
  TaskFocusScore,
} from '@/types';

function makeCap(
  capability: CapabilityName,
  supported: boolean | null,
  status: CapabilityEvidenceRecord['status'],
  confidence: number
): CapabilityEvidenceRecord {
  return {
    capability,
    supported,
    status,
    confidence,
    provenance: 'probe',
    updatedAt: 1000,
  };
}

test('gatewayIntelligence defaults routing mode strictly to manual', () => {
  assert.equal(DEFAULT_ROUTING_MODE, 'manual');
  assert.equal(resolveEffectiveRoutingMode(undefined), 'manual');
  assert.equal(resolveEffectiveRoutingMode('manual'), 'manual');
  assert.equal(resolveEffectiveRoutingMode('recommended'), 'recommended');
  assert.equal(resolveEffectiveRoutingMode('automatic'), 'automatic');
});

test('gatewayModelKey helpers resolve ollama and plugin models consistently', () => {
  assert.equal(
    gatewayModelKeyFromSelection({
      model: 'llama3.2:3b',
      providerType: 'ollama',
    }),
    'ollama:llama3.2:3b'
  );
  assert.equal(
    gatewayModelKeyFromSelection({
      model: 'gpt-4o',
      providerType: 'plugin',
      providerId: 'openai',
    }),
    'openai:gpt-4o'
  );
  assert.equal(
    gatewayModelKeyFromModel({
      name: 'claude-3-7',
      size: 0,
      digest: '',
      modified_at: '',
      isPlugin: true,
      pluginId: 'anthropic',
    }),
    'anthropic:claude-3-7'
  );
});

test('findModelCapabilityRecord & summarizeModelCapabilities classify provenance and unsupported flags', () => {
  const emptyCaps = {
    text: makeCap('text', true, 'verified', 1),
    vision: makeCap('vision', true, 'verified', 0.95),
    audio_in: makeCap('audio_in', false, 'unsupported', 0.95),
    audio_out: makeCap('audio_out', null, 'unknown', 0),
    video_in: makeCap('video_in', null, 'unknown', 0),
    tools: makeCap('tools', true, 'provider_declared', 0.85),
    structured_output: makeCap('structured_output', null, 'unknown', 0),
    streaming: makeCap('streaming', true, 'verified', 0.98),
    reasoning: makeCap('reasoning', null, 'unknown', 0),
    coding: makeCap('coding', null, 'unknown', 0),
  };
  const emptyTasks = {} as Record<TaskCategory, TaskFocusScore>;
  const records: ModelCapabilityRecord[] = [
    {
      key: 'openai:gpt-4o',
      providerId: 'openai',
      modelId: 'gpt-4o',
      availability: 'available',
      verificationStatus: 'verified',
      capabilities: emptyCaps,
      taskScores: emptyTasks,
      lastUpdatedAt: 1000,
      lastVerifiedAt: 1000,
    },
  ];
  const matched = findModelCapabilityRecord(records, {
    name: 'gpt-4o',
    size: 0,
    digest: '',
    modified_at: '',
    isPlugin: true,
    pluginId: 'openai',
  });
  assert.ok(matched);
  const summary = summarizeModelCapabilities(matched);
  assert.equal(summary.maxConfidencePercent, 100);
  assert.deepEqual(summary.supportedLabels, [
    'text',
    'vision',
    'tools',
    'streaming',
  ]);
  assert.deepEqual(summary.unsupportedLabels, ['audio in']);
});

test('inferRequiredCapabilities inspects vision and tools flags cleanly', () => {
  assert.deepEqual(inferRequiredCapabilities({}), ['text']);
  assert.deepEqual(
    inferRequiredCapabilities({ hasImages: true, tools: true }),
    ['text', 'vision', 'tools']
  );
  assert.deepEqual(inferRequiredCapabilities({ webSearch: true }), [
    'text',
    'tools',
  ]);
});

test('processingJobs handles terminal states, merging, and 404 expiry', () => {
  assert.equal(isTerminalProcessingStatus('queued'), false);
  assert.equal(isTerminalProcessingStatus('running'), false);
  assert.equal(isTerminalProcessingStatus('completed'), true);
  assert.equal(isTerminalProcessingStatus('failed'), true);
  assert.equal(isTerminalProcessingStatus('cancelled'), true);
  assert.equal(isTerminalProcessingStatus('expired'), true);

  const makeStatusError = (status: number) =>
    new HttpError(
      `HTTP ${status}`,
      'ERR_BAD_REQUEST',
      {},
      {
        data: {},
        status,
        statusText: String(status),
        headers: new Headers(),
        config: {},
      }
    );

  assert.equal(isProcessingJobExpiredError(makeStatusError(404)), true);
  assert.equal(isProcessingJobExpiredError(makeStatusError(500)), false);

  const initial: ProcessingJobRecord = {
    id: 'job-1',
    kind: 'document',
    status: 'queued',
    attempts: 1,
    maxRetries: 2,
    filename: 'scan.pdf',
    createdAt: 100,
    updatedAt: 100,
    progress: 0.1,
  };
  const updated: ProcessingJobRecord = {
    ...initial,
    status: 'running',
    progress: 0.5,
    updatedAt: 200,
  };
  const list = upsertProcessingJobRecord([initial], updated);
  assert.equal(list.length, 1);
  assert.equal(list[0].status, 'running');
  assert.equal(mergeProcessingJobRecord(initial, updated).status, 'running');

  const expired = markProcessingJobExpired(updated, 'Expired from memory');
  assert.equal(expired.status, 'expired');
  assert.equal(expired.error?.message, 'Expired from memory');
  assert.equal(expired.error?.httpStatus, 404);
});

test('extractApiError reads message, error, or fallback cleanly', () => {
  assert.equal(
    extractApiError({ message: 'Run failed' }, 'fallback'),
    'Run failed'
  );
  assert.equal(
    extractApiError({ data: { message: 'Route failed' } }, 'fallback'),
    'Route failed'
  );
  assert.equal(
    extractApiError({ data: { error: 'Forbidden' } }, 'fallback'),
    'Forbidden'
  );
  assert.equal(extractApiError(null, 'fallback'), 'fallback');
});

test('isSupportedMediaProcessingFile validates audio and video extensions', () => {
  assert.equal(
    isSupportedMediaProcessingFile({
      name: 'clip.mp4',
      type: 'video/mp4',
    } as File),
    true
  );
  assert.equal(
    isSupportedMediaProcessingFile({
      name: 'voice.wav',
      type: 'audio/wav',
    } as File),
    true
  );
  assert.equal(
    isSupportedMediaProcessingFile({
      name: 'notes.txt',
      type: 'text/plain',
    } as File),
    false
  );
});
