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
import type { CustomAgent } from './api/agentsApi';
import type { ToolRegistryEntry } from './api/toolsApi';
import {
  filterAgents,
  filterRegistryTools,
  formatDurationMs,
  formatPermissionModeLabel,
  formatPermissionTierLabel,
  parseAgentSseBuffer,
  parseToolArgumentsJson,
  permissionTierRequiresConfirm,
  validateAgentFormInput,
} from './s6bHelpers';

const sampleAgents: CustomAgent[] = [
  {
    id: 'agent-1',
    userId: 'user-1',
    name: 'Research Analyst',
    description: 'Searches docs and summarizes findings',
    systemPrompt: 'Cite sources clearly.',
    model: 'llama3.2',
    routingMode: 'manual',
    taskCategory: 'research',
    allowedTools: ['search_documents', 'read_document'],
    mcpServerIds: ['mcp-1'],
    skillIds: ['skill-1'],
    permissionMode: 'ask',
    maxSteps: 8,
    maxIterations: 4,
    stepTimeoutMs: 30000,
    enabled: true,
    createdAt: 1000,
    updatedAt: 2000,
  },
  {
    id: 'agent-2',
    userId: 'user-1',
    name: 'Code Reviewer',
    description: 'Audits patches for security bugs',
    systemPrompt: 'Check auth and injection risks.',
    model: 'qwen2.5-coder',
    routingMode: 'recommended',
    taskCategory: 'coding',
    allowedTools: ['get_work_status'],
    mcpServerIds: [],
    skillIds: [],
    permissionMode: 'restricted',
    maxSteps: 6,
    maxIterations: 3,
    stepTimeoutMs: 20000,
    enabled: false,
    createdAt: 1500,
    updatedAt: 2500,
  },
];

const sampleTools: ToolRegistryEntry[] = [
  {
    name: 'read_document',
    toolName: 'read_document',
    description: 'Read a user document by ID',
    source: 'builtin',
    permissionTier: 'read_only',
    sideEffect: false,
    paramsSchema: { type: 'object', properties: { id: { type: 'string' } } },
  },
  {
    name: 'web_fetch_safe',
    toolName: 'web_fetch_safe',
    description: 'Fetch a public URL with SSRF protection',
    source: 'stage5_workspace',
    permissionTier: 'network_egress',
    sideEffect: false,
    paramsSchema: { type: 'object', properties: { url: { type: 'string' } } },
  },
  {
    name: 'mcp_docs:search',
    toolName: 'search',
    description: 'Search MCP documentation server',
    source: 'mcp',
    permissionTier: 'external_side_effect',
    sideEffect: true,
    serverId: 'mcp-1',
    serverName: 'Docs MCP',
    paramsSchema: { type: 'object', properties: { query: { type: 'string' } } },
  },
];

test('S6B parseAgentSseBuffer parses complete events and preserves trailing chunk', () => {
  const chunk1 =
    'data: {"type":"run_started","runId":"r1","agentId":"a1"}\n\n' +
    'data: {"type":"token","runId":"r1","text":"Hel"}';
  const res1 = parseAgentSseBuffer(chunk1);
  assert.equal(res1.events.length, 1);
  assert.deepEqual(res1.events[0], {
    type: 'run_started',
    runId: 'r1',
    agentId: 'a1',
  });
  assert.equal(
    res1.remainder,
    'data: {"type":"token","runId":"r1","text":"Hel"}'
  );

  const chunk2 = `${res1.remainder}\n\ndata: not-json\n\ndata: [DONE]\n\ndata: {"type":"run_completed","runId":"r1","status":"completed","finalOutput":"Hello"}\n\n`;
  const res2 = parseAgentSseBuffer(chunk2);
  assert.equal(res2.events.length, 2);
  assert.equal(res2.events[0].type, 'token');
  assert.equal(res2.events[1].type, 'run_completed');
  assert.equal(res2.remainder, '');
});

test('S6B parseAgentSseBuffer handles CRLF framing and multi-line data events', () => {
  const raw =
    'data: {"type":"approval_required",\r\n' +
    'data: "runId":"r2","pending":{"approvalId":"ap1","callId":"c1","toolName":"create_artifact","permissionTier":"workspace_write","arguments":{},"reason":"write","createdAt":1}}\r\n\r\n';
  const parsed = parseAgentSseBuffer(raw);
  assert.equal(parsed.events.length, 1);
  assert.equal(parsed.events[0].type, 'approval_required');
  assert.equal(parsed.remainder, '');
});

test('S6B filterAgents filters by query, enabled status, and permission mode', () => {
  assert.equal(
    filterAgents(sampleAgents, {
      query: '',
      status: 'all',
      permissionMode: 'all',
    }).length,
    2
  );
  assert.deepEqual(
    filterAgents(sampleAgents, {
      query: '',
      status: 'enabled',
      permissionMode: 'all',
    }).map(a => a.id),
    ['agent-1']
  );
  assert.deepEqual(
    filterAgents(sampleAgents, {
      query: 'security',
      status: 'disabled',
      permissionMode: 'restricted',
    }).map(a => a.id),
    ['agent-2']
  );
  assert.deepEqual(
    filterAgents(sampleAgents, {
      query: 'search_documents',
      status: 'all',
      permissionMode: 'ask',
    }).map(a => a.id),
    ['agent-1']
  );
});

test('S6B validateAgentFormInput enforces required fields and execution bounds', () => {
  assert.deepEqual(
    validateAgentFormInput({
      name: 'Valid Agent',
      systemPrompt: 'Follow instructions safely.',
      maxSteps: 8,
      maxIterations: 4,
      stepTimeoutMs: 30000,
    }),
    []
  );

  const errors = validateAgentFormInput({
    name: '   ',
    systemPrompt: '',
    maxSteps: 0,
    maxIterations: 99,
    stepTimeoutMs: 500,
  });
  assert.equal(errors.length, 5);
});

test('S6B filterRegistryTools filters by query, source, and permission tier', () => {
  assert.deepEqual(
    filterRegistryTools(sampleTools, {
      query: 'ssrf',
      source: 'all',
      tier: 'all',
    }).map(t => t.name),
    ['web_fetch_safe']
  );
  assert.deepEqual(
    filterRegistryTools(sampleTools, {
      query: 'docs',
      source: 'mcp',
      tier: 'external_side_effect',
    }).map(t => t.name),
    ['mcp_docs:search']
  );
  assert.equal(
    filterRegistryTools(sampleTools, {
      query: '',
      source: 'builtin',
      tier: 'workspace_write',
    }).length,
    0
  );
});

test('S6B parseToolArgumentsJson rejects non-object JSON and invalid syntax', () => {
  assert.deepEqual(parseToolArgumentsJson(''), { ok: true, args: {} });
  assert.deepEqual(parseToolArgumentsJson('{"q":"hello"}'), {
    ok: true,
    args: { q: 'hello' },
  });
  assert.equal(parseToolArgumentsJson('[1,2,3]').ok, false);
  assert.equal(parseToolArgumentsJson('"string"').ok, false);
  assert.equal(parseToolArgumentsJson('{bad json').ok, false);
});

test('S6B permission tier confirmation and formatting helpers', () => {
  assert.equal(permissionTierRequiresConfirm('read_only'), false);
  assert.equal(permissionTierRequiresConfirm('network_egress'), true);
  assert.equal(permissionTierRequiresConfirm('workspace_write'), true);
  assert.equal(permissionTierRequiresConfirm('external_side_effect'), true);
  assert.equal(permissionTierRequiresConfirm('restricted'), true);
  assert.equal(formatPermissionTierLabel('network_egress'), 'Network egress');
  assert.equal(
    formatPermissionModeLabel('restricted'),
    'Restricted (read-only)'
  );
  assert.equal(formatDurationMs(undefined), '—');
  assert.equal(formatDurationMs(42), '42 ms');
  assert.equal(formatDurationMs(1250), '1.25 s');
});
