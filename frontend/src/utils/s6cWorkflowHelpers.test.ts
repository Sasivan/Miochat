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
  buildWorkflowEdges,
  createDefaultStep,
  detectWorkflowCycle,
  duplicateWorkflowPayload,
  extractTemplateRefs,
  filterWorkflows,
  formatWorkflowStatusLabel,
  isValidTemplateRef,
  parseJsonObjectField,
  validateWorkflowInput,
} from './s6cWorkflowHelpers';
import type { Workflow } from './api/workflowsApi';

test('extractTemplateRefs & isValidTemplateRef allow safe paths and reject unsafe/code refs', () => {
  assert.deepEqual(
    extractTemplateRefs(
      'Hi {{input.name}}, prev={{steps.step_1.output}}, v={{vars.tone}}'
    ),
    ['input.name', 'steps.step_1.output', 'vars.tone']
  );
  assert.equal(isValidTemplateRef('input.prompt'), true);
  assert.equal(isValidTemplateRef('vars.flag'), true);
  assert.equal(isValidTemplateRef('steps.triage.output'), true);
  assert.equal(isValidTemplateRef('input.__proto__.pollute'), false);
  assert.equal(isValidTemplateRef('steps.triage.constructor'), false);
  assert.equal(isValidTemplateRef('process.env.SECRET'), false);
  assert.equal(isValidTemplateRef('1 + 1'), false);
  assert.equal(isValidTemplateRef('steps.onlytwo'), false);
});

test('detectWorkflowCycle catches direct loops and multi-node cycles while allowing diamond DAGs', () => {
  assert.equal(
    detectWorkflowCycle([
      { id: 'a', type: 'tool', toolName: 't1', nextStepId: 'b' },
      { id: 'b', type: 'tool', toolName: 't2', nextStepId: 'a' },
    ]),
    true
  );

  assert.equal(
    detectWorkflowCycle([
      { id: 'self', type: 'tool', toolName: 't1', nextStepId: 'self' },
    ]),
    true
  );

  // Diamond DAG: start -> (then: left, else: right) -> finish
  assert.equal(
    detectWorkflowCycle([
      {
        id: 'start',
        type: 'condition',
        expression: { left: '{{input.ok}}', op: 'truthy' },
        thenStepId: 'left',
        elseStepId: 'right',
      },
      { id: 'left', type: 'tool', toolName: 't1', nextStepId: 'finish' },
      { id: 'right', type: 'tool', toolName: 't2', nextStepId: 'finish' },
      {
        id: 'finish',
        type: 'agent',
        agentId: 'a1',
        promptTemplate: '{{input.ok}}',
      },
    ]),
    false
  );
});

test('validateWorkflowInput accepts valid Agent + Tool + Condition DAG and catches errors', () => {
  const valid = validateWorkflowInput({
    name: 'Triage Workflow',
    steps: [
      {
        id: 'classify',
        type: 'agent',
        agentId: 'agent-1',
        promptTemplate: 'Classify: {{input.text}}',
        nextStepId: 'check',
      },
      {
        id: 'check',
        type: 'condition',
        expression: {
          left: '{{steps.classify.output}}',
          op: 'contains',
          right: 'urgent',
        },
        thenStepId: 'notify',
      },
      {
        id: 'notify',
        type: 'tool',
        toolName: 'builtin_echo',
        argsTemplate: { msg: '{{steps.classify.output}}' },
      },
    ],
  });
  assert.equal(valid.valid, true);
  assert.equal(valid.errors.length, 0);
  assert.equal(
    buildWorkflowEdges([
      {
        id: 'check',
        type: 'condition',
        expression: { left: '{{input.x}}', op: 'exists' },
        thenStepId: 'a',
        elseStepId: 'b',
      },
    ]).length,
    2
  );

  const invalid = validateWorkflowInput({
    name: '',
    steps: [
      { id: 'bad id!', type: 'agent', promptTemplate: '{{process.env.KEY}}' },
      {
        id: 'cond',
        type: 'condition',
        expression: { left: '', op: 'eq' },
        thenStepId: 'missing',
      },
    ],
  });
  assert.equal(invalid.valid, false);
  assert.ok(invalid.errors.length >= 4);
});

test('parseJsonObjectField safely rejects non-objects and invalid JSON', () => {
  assert.deepEqual(parseJsonObjectField('', 'Args'), { value: {} });
  assert.deepEqual(parseJsonObjectField('{"a": 1}', 'Args'), {
    value: { a: 1 },
  });
  assert.ok(parseJsonObjectField('[1,2]', 'Args').error);
  assert.ok(parseJsonObjectField('{bad', 'Args').error);
});

test('duplicateWorkflowPayload, filterWorkflows, createDefaultStep, and status labels work cleanly', () => {
  const wf: Workflow = {
    id: 'wf-1',
    userId: 'u-1',
    name: 'Morning Digest',
    description: 'Fetch and summarize notes',
    enabled: true,
    maxRunTimeoutMs: 60000,
    createdAt: 100,
    updatedAt: 200,
    steps: [createDefaultStep('agent', 1)],
  };

  const dup = duplicateWorkflowPayload(wf);
  assert.equal(dup.name, 'Morning Digest (Copy)');
  assert.equal(dup.enabled, false);
  assert.equal(dup.steps.length, 1);

  assert.equal(
    filterWorkflows([wf], { query: 'digest', status: 'enabled' }).length,
    1
  );
  assert.equal(
    filterWorkflows([wf], { query: '', status: 'disabled' }).length,
    0
  );
  assert.equal(
    formatWorkflowStatusLabel('awaiting_approval'),
    'Awaiting Approval'
  );
  assert.equal(formatWorkflowStatusLabel('completed'), 'Completed');
});
