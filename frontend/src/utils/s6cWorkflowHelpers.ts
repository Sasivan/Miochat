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

import type {
  Workflow,
  WorkflowConditionOp,
  WorkflowInput,
  WorkflowStep,
  WorkflowStepType,
} from './api/workflowsApi';

export const WORKFLOW_MAX_STEPS = 32;
export const WORKFLOW_DEFAULT_TIMEOUT_MS = 120_000;
export const WORKFLOW_STEP_ID_PATTERN = /^[a-zA-Z0-9_-]{1,64}$/;
export const WORKFLOW_UNSAFE_KEYS = new Set([
  '__proto__',
  'constructor',
  'prototype',
]);

export const WORKFLOW_CONDITION_OPS: ReadonlyArray<{
  value: WorkflowConditionOp;
  label: string;
  needsRight: boolean;
}> = [
  { value: 'eq', label: 'Equals (eq)', needsRight: true },
  { value: 'neq', label: 'Not equals (neq)', needsRight: true },
  { value: 'contains', label: 'Contains', needsRight: true },
  { value: 'exists', label: 'Exists', needsRight: false },
  { value: 'truthy', label: 'Is truthy', needsRight: false },
  { value: 'gt', label: 'Greater than (gt)', needsRight: true },
  { value: 'lt', label: 'Less than (lt)', needsRight: true },
];

export interface WorkflowGraphEdge {
  from: string;
  to: string;
  label: 'next' | 'then' | 'else';
}

export interface WorkflowValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
  templateRefs: string[];
}

const TEMPLATE_REF_PATTERN = /\{\{\s*([^{}]+?)\s*\}\}/g;
const ALLOWED_TEMPLATE_PREFIX = /^(?:input|vars|steps)\.[a-zA-Z0-9_.-]+$/;

export function extractTemplateRefs(text: string): string[] {
  const refs = new Set<string>();
  if (!text) return [];
  for (const match of text.matchAll(TEMPLATE_REF_PATTERN)) {
    const token = match[1]?.trim();
    if (token) refs.add(token);
  }
  return [...refs];
}

export function isValidTemplateRef(ref: string): boolean {
  if (!ALLOWED_TEMPLATE_PREFIX.test(ref)) return false;
  const parts = ref.split('.');
  if (parts.some(part => !part || WORKFLOW_UNSAFE_KEYS.has(part))) return false;
  if (parts[0] === 'steps') {
    return parts.length >= 3 && parts[2] === 'output';
  }
  return parts.length >= 2;
}

export function parseJsonObjectField(
  raw: string,
  label: string
): { value?: Record<string, unknown>; error?: string } {
  const trimmed = raw.trim();
  if (!trimmed) return { value: {} };
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { error: `${label} must be a JSON object.` };
    }
    return { value: parsed as Record<string, unknown> };
  } catch (err) {
    return {
      error: `${label} contains invalid JSON: ${
        err instanceof Error ? err.message : 'parse error'
      }`,
    };
  }
}

export function buildWorkflowEdges(steps: WorkflowStep[]): WorkflowGraphEdge[] {
  const edges: WorkflowGraphEdge[] = [];
  for (const step of steps) {
    if (step.type === 'condition') {
      if (step.thenStepId) {
        edges.push({ from: step.id, to: step.thenStepId, label: 'then' });
      }
      if (step.elseStepId) {
        edges.push({ from: step.id, to: step.elseStepId, label: 'else' });
      }
    } else if (step.nextStepId) {
      edges.push({ from: step.id, to: step.nextStepId, label: 'next' });
    }
  }
  return edges;
}

export function detectWorkflowCycle(steps: WorkflowStep[]): boolean {
  const adjacency = new Map<string, string[]>();
  for (const step of steps) {
    adjacency.set(step.id, []);
  }
  for (const edge of buildWorkflowEdges(steps)) {
    if (adjacency.has(edge.from) && adjacency.has(edge.to)) {
      adjacency.get(edge.from)!.push(edge.to);
    }
  }

  const state = new Map<string, 0 | 1 | 2>();
  const visit = (id: string): boolean => {
    const cur = state.get(id) ?? 0;
    if (cur === 1) return true;
    if (cur === 2) return false;
    state.set(id, 1);
    for (const next of adjacency.get(id) ?? []) {
      if (visit(next)) return true;
    }
    state.set(id, 2);
    return false;
  };

  for (const step of steps) {
    if ((state.get(step.id) ?? 0) === 0 && visit(step.id)) {
      return true;
    }
  }
  return false;
}

function collectRefsFromValue(value: unknown, out: string[]): void {
  if (typeof value === 'string') {
    for (const ref of extractTemplateRefs(value)) out.push(ref);
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectRefsFromValue(item, out);
    return;
  }
  if (value && typeof value === 'object') {
    for (const nested of Object.values(value as Record<string, unknown>)) {
      collectRefsFromValue(nested, out);
    }
  }
}

export function validateWorkflowInput(
  input: WorkflowInput
): WorkflowValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const allRefs: string[] = [];

  if (!input.name.trim()) {
    errors.push('Workflow name is required.');
  }
  if (!Array.isArray(input.steps) || input.steps.length === 0) {
    errors.push('Add at least one step to the workflow.');
    return { valid: false, errors, warnings, templateRefs: [] };
  }
  if (input.steps.length > WORKFLOW_MAX_STEPS) {
    errors.push(`Workflows cannot exceed ${WORKFLOW_MAX_STEPS} steps.`);
  }

  const ids = new Set<string>();
  for (const step of input.steps) {
    const id = step.id.trim();
    if (!WORKFLOW_STEP_ID_PATTERN.test(id)) {
      errors.push(
        `Step ID "${step.id || '(empty)'}" must use only letters, digits, "_" or "-" (max 64 chars).`
      );
    } else if (ids.has(id)) {
      errors.push(
        `Duplicate step ID "${id}". Each step must have a unique ID.`
      );
    } else {
      ids.add(id);
    }

    if (step.type === 'agent') {
      if (!step.agentId?.trim()) {
        errors.push(`Agent step "${id}" requires a selected agent.`);
      }
      if (!step.promptTemplate?.trim()) {
        errors.push(`Agent step "${id}" requires a prompt template.`);
      } else {
        collectRefsFromValue(step.promptTemplate, allRefs);
      }
    } else if (step.type === 'tool') {
      if (!step.toolName?.trim()) {
        errors.push(`Tool step "${id}" requires a registered tool.`);
      }
      if (step.argsTemplate) {
        collectRefsFromValue(step.argsTemplate, allRefs);
      }
    } else if (step.type === 'condition') {
      const expr = step.expression;
      if (!expr || !expr.left.trim()) {
        errors.push(`Condition step "${id}" requires a left operand.`);
      } else {
        collectRefsFromValue(expr.left, allRefs);
      }
      const validOp = WORKFLOW_CONDITION_OPS.find(op => op.value === expr?.op);
      if (!validOp) {
        errors.push(`Condition step "${id}" uses an unsupported operator.`);
      } else if (
        validOp.needsRight &&
        (expr?.right === undefined ||
          (typeof expr.right === 'string' && expr.right === ''))
      ) {
        errors.push(
          `Condition step "${id}" requires a comparison value for "${validOp.value}".`
        );
      }
      if (!step.thenStepId && !step.elseStepId) {
        warnings.push(
          `Condition step "${id}" has no branch targets; execution will stop after evaluation.`
        );
      }
    } else {
      errors.push(`Step "${id}" has unsupported type "${String(step.type)}".`);
    }
  }

  for (const edge of buildWorkflowEdges(input.steps)) {
    if (!ids.has(edge.to)) {
      errors.push(
        `Step "${edge.from}" points its "${edge.label}" branch to missing step "${edge.to}".`
      );
    }
    if (edge.from === edge.to) {
      errors.push(`Step "${edge.from}" cannot link directly to itself.`);
    }
  }

  if (detectWorkflowCycle(input.steps)) {
    errors.push(
      'Workflow contains a cycle. Remove circular branch references to form a valid DAG.'
    );
  }

  const uniqueRefs = [...new Set(allRefs)];
  for (const ref of uniqueRefs) {
    if (!isValidTemplateRef(ref)) {
      errors.push(
        `Unsupported template reference "{{${ref}}}". Use {{input.*}}, {{vars.*}}, or {{steps.<id>.output}}.`
      );
    } else if (ref.startsWith('steps.')) {
      const referencedStep = ref.split('.')[1];
      if (!ids.has(referencedStep)) {
        warnings.push(
          `Template "{{${ref}}}" references unknown step "${referencedStep}".`
        );
      }
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    templateRefs: uniqueRefs,
  };
}

export function createDefaultStep(
  type: WorkflowStepType,
  index: number
): WorkflowStep {
  const id = `${type}_${index}`;
  if (type === 'agent') {
    return {
      id,
      name: `Agent Step ${index}`,
      type: 'agent',
      promptTemplate: '{{input.prompt}}',
      retryCount: 0,
      timeoutMs: 60_000,
    };
  }
  if (type === 'tool') {
    return {
      id,
      name: `Tool Step ${index}`,
      type: 'tool',
      toolName: '',
      argsTemplate: {},
      permissionMode: 'ask',
      retryCount: 0,
      timeoutMs: 30_000,
    };
  }
  return {
    id,
    name: `Condition ${index}`,
    type: 'condition',
    expression: {
      left: '{{input.value}}',
      op: 'exists',
    },
  };
}

export function duplicateWorkflowPayload(workflow: Workflow): WorkflowInput {
  return {
    name: `${workflow.name} (Copy)`,
    description: workflow.description,
    enabled: false,
    maxRunTimeoutMs: workflow.maxRunTimeoutMs,
    steps: workflow.steps.map(step => ({
      ...step,
      ...(step.argsTemplate ? { argsTemplate: { ...step.argsTemplate } } : {}),
      ...(step.expression ? { expression: { ...step.expression } } : {}),
    })),
  };
}

export function filterWorkflows(
  workflows: Workflow[],
  filters: { query: string; status: 'all' | 'enabled' | 'disabled' }
): Workflow[] {
  const q = filters.query.trim().toLowerCase();
  return workflows.filter(wf => {
    if (filters.status === 'enabled' && !wf.enabled) return false;
    if (filters.status === 'disabled' && wf.enabled) return false;
    if (!q) return true;
    const haystack = [
      wf.name,
      wf.description,
      ...wf.steps.map(
        s => `${s.id} ${s.name ?? ''} ${s.type} ${s.toolName ?? ''}`
      ),
    ]
      .join(' ')
      .toLowerCase();
    return haystack.includes(q);
  });
}

export function formatWorkflowStatusLabel(status: string): string {
  switch (status) {
    case 'running':
      return 'Running';
    case 'awaiting_approval':
      return 'Awaiting Approval';
    case 'completed':
      return 'Completed';
    case 'succeeded':
      return 'Succeeded';
    case 'failed':
      return 'Failed';
    case 'denied':
      return 'Denied';
    case 'skipped':
      return 'Skipped';
    case 'cancelled':
      return 'Cancelled';
    default:
      return status;
  }
}
