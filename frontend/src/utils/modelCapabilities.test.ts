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
import type { OllamaModel, Plugin } from '@/types';
import {
  filterVisionCapableModels,
  getModelCapabilityProfile,
  modelMatchesCapabilityFilter,
} from './modelCapabilities';

function makeModel(overrides: Partial<OllamaModel> = {}): OllamaModel {
  return {
    name: 'llama3.2:latest',
    size: 2_000_000_000,
    digest: 'abc',
    modified_at: '2025-01-01T00:00:00Z',
    ...overrides,
  };
}

function makePlugin(overrides: Partial<Plugin> = {}): Plugin {
  return {
    id: 'test-provider',
    name: 'Test Provider',
    type: 'chat',
    endpoint: 'https://api.example.com/v1/chat/completions',
    auth: { header: 'Authorization', prefix: 'Bearer ', key_env: 'TEST_KEY' },
    model_map: [],
    ...overrides,
  };
}

test('open-weight model on a paid or unknown remote provider is NOT labeled free inference', () => {
  const model = makeModel({
    name: 'meta-llama/llama-3.3-70b-instruct',
    isPlugin: true,
    pluginId: 'paid-provider',
    pluginName: 'Paid Provider',
  });
  const paidPlugin = makePlugin({
    id: 'paid-provider',
    free_tier_status: 'paid',
  });

  const profile = getModelCapabilityProfile(model, paidPlugin);
  assert.equal(profile.openWeight, true);
  assert.equal(profile.freeInference, false);
  assert.equal(profile.hosting, 'remote');
  assert.equal(profile.contextWindowLabel, 'Unknown');
  assert.equal(
    modelMatchesCapabilityFilter(model, 'free-inference', paidPlugin),
    false
  );
  assert.equal(
    modelMatchesCapabilityFilter(model, 'open-weight', paidPlugin),
    true
  );
});

test('explicit free_tier_status free marks model as freeInference', () => {
  const model = makeModel({
    name: 'qwen-2.5-coder-32b',
    isPlugin: true,
    pluginId: 'free-host',
    pluginName: 'Free Host',
    contextLength: 131072,
  });
  const freePlugin = makePlugin({
    id: 'free-host',
    free_tier_status: 'free',
    supports_tools: true,
  });

  const profile = getModelCapabilityProfile(model, freePlugin);
  assert.equal(profile.freeInference, true);
  assert.equal(profile.capabilities.includes('coding'), true);
  assert.equal(profile.contextWindowTokens, 131072);
  assert.equal(profile.supportsTools, true);
  assert.equal(
    modelMatchesCapabilityFilter(model, 'free-inference', freePlugin),
    true
  );
});

test('local Ollama model is classified local and open-weight without claiming free hosted inference', () => {
  const model = makeModel({
    name: 'deepseek-r1:8b',
    details: { family: 'qwen2' },
  });

  const profile = getModelCapabilityProfile(model);
  assert.equal(profile.hosting, 'local');
  assert.equal(profile.openWeight, true);
  assert.equal(profile.freeInference, false);
  assert.equal(profile.tierLabel, 'local');
  assert.equal(profile.capabilities.includes('reasoning'), true);
});

test('ollama cloud suffix is remote rather than local', () => {
  const model = makeModel({ name: 'llama3.3:70b-cloud' });
  const profile = getModelCapabilityProfile(model);
  assert.equal(profile.hosting, 'remote');
  assert.equal(profile.providerLabel, 'Ollama Cloud');
});

test('filterVisionCapableModels excludes unavailable, persona, decision, and image-gen-only models', () => {
  const visionChat = makeModel({
    name: 'llava:latest',
    details: { families: ['llama', 'clip'] },
  });
  const unavailableVision = makeModel({
    name: 'gpt-4o',
    isPlugin: true,
    pluginId: 'openai',
    isUnavailable: true,
  });
  const persona = makeModel({
    name: 'persona:helper',
    isPersona: true,
  });
  const imageGen = makeModel({
    name: 'flux1-dev',
    isPlugin: true,
    pluginId: 'comfyui',
  });
  const decision = makeModel({
    name: 'decision-v1',
    isDecision: true,
    decisionImages: true,
  });
  const plugins = [
    makePlugin({ id: 'comfyui', type: 'image', free_tier_status: 'local' }),
  ];

  const result = filterVisionCapableModels(
    [visionChat, unavailableVision, persona, imageGen, decision],
    plugins
  );
  assert.deepEqual(
    result.map(m => m.name),
    ['llava:latest']
  );
});

test('plugin deprecation propagates into profile', () => {
  const model = makeModel({
    name: 'gpt-4o-mini',
    isPlugin: true,
    pluginId: 'github',
    pluginName: 'GitHub Models',
  });
  const deprecatedPlugin = makePlugin({
    id: 'github',
    availability_status: 'deprecated',
  });
  const profile = getModelCapabilityProfile(model, deprecatedPlugin);
  assert.equal(profile.deprecated, true);
});
