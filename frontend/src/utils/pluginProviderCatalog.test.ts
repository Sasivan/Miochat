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
import { getPluginChatModels } from './pluginProviderCatalog';

test('getPluginChatModels merges completion capability, base model_map, and manual_models (ORCA-S1-001)', () => {
  const models = getPluginChatModels({
    id: 'openrouter',
    model_map: [
      'meta-llama/llama-3.3-70b-instruct:free',
      'openai/whisper-large-v3',
    ],
    manual_models: [
      'custom/my-free-model',
      'meta-llama/llama-3.3-70b-instruct:free',
    ],
    capabilities: {
      completion: {
        endpoint: '/chat/completions',
        model_map: [
          'deepseek/deepseek-r1:free',
          'meta-llama/llama-3.3-70b-instruct:free',
        ],
      },
      embedding: {
        endpoint: '/embeddings',
        model_map: ['text-embedding-3-small'],
      },
    },
  });

  assert.deepEqual(models, [
    'deepseek/deepseek-r1:free',
    'meta-llama/llama-3.3-70b-instruct:free',
    'custom/my-free-model',
  ]);
});
