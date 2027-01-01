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

import { z } from 'zod';

/**
 * Zod validation schemas for Stage 2 Batch 1 shared execution boundaries.
 * Validates incoming normalized requests, DeploymentKeys, tri-state
 * capability declarations, structured supervisor outputs, routing decisions,
 * provider responses, execution events, and persisted lifecycle state.
 */

export const ExecutionModeSchema = z.enum([
  'direct',
  'auto',
  'decision',
  'fusion',
]);
export type SharedExecutionMode = z.infer<typeof ExecutionModeSchema>;

export const LifecycleStateSchema = z.enum([
  'CREATED',
  'CLASSIFYING',
  'ROUTING',
  'EXECUTING',
  'STREAMING',
  'COMPLETED',
  'FAILED',
  'CANCELLED',
  'TIMED_OUT',
  'NO_ELIGIBLE_MODEL',
]);
export type UnifiedLifecycleState = z.infer<typeof LifecycleStateSchema>;

export const TERMINAL_LIFECYCLE_STATES: ReadonlySet<UnifiedLifecycleState> =
  new Set([
    'COMPLETED',
    'FAILED',
    'CANCELLED',
    'TIMED_OUT',
    'NO_ELIGIBLE_MODEL',
  ]);

export const DeploymentKeySchema = z
  .string()
  .trim()
  .min(3)
  .refine(
    val => {
      const idx = val.indexOf(':');
      return idx > 0 && idx < val.length - 1;
    },
    { message: 'DeploymentKey must use canonical "providerId:modelId" format.' }
  );

export const CapabilityNameSchema = z.enum([
  'text',
  'vision',
  'audio_in',
  'audio_out',
  'video_in',
  'tools',
  'structured_output',
  'streaming',
  'reasoning',
  'coding',
]);

export const ExtendedCapabilityNameSchema = z.enum([
  'text',
  'vision',
  'audio_in',
  'audio_out',
  'video_in',
  'tools',
  'structured_output',
  'streaming',
  'reasoning',
  'coding',
  'image_out',
  'embedding',
]);

export const CapabilityTriStateSchema = z.enum([
  'SUPPORTED',
  'UNSUPPORTED',
  'UNKNOWN',
]);

export const CapabilityEvidenceSchema = z.enum([
  'unknown',
  'provider_declared',
  'unsupported',
  'verified',
]);

export const CapabilityDeclarationSchema = z.object({
  capability: ExtendedCapabilityNameSchema,
  state: CapabilityTriStateSchema,
  evidence: CapabilityEvidenceSchema,
  notes: z.string().optional(),
});

export const NormalizedUsageSchema = z.object({
  promptTokens: z.number().int().nonnegative().optional(),
  completionTokens: z.number().int().nonnegative().optional(),
  totalTokens: z.number().int().nonnegative().optional(),
});

export const ProviderErrorCategorySchema = z.enum([
  'cancelled',
  'timeout',
  'network',
  'auth',
  'quota',
  'rate_limit',
  'context_overflow',
  'unsupported_modality',
  'unsupported_tool',
  'unsupported_feature',
  'invalid_request',
  'partial_stream',
  'empty_output',
  'server',
  'safety_blocked',
]);

export const NormalizedRequestSchema = z.object({
  requestId: z.string().trim().min(1).max(128),
  traceId: z.string().trim().min(1).max(128),
  userId: z.string().trim().min(1).max(128),
  sessionId: z.string().trim().min(1).max(128).optional(),
  assistantMessageId: z.string().trim().min(1).max(128).optional(),
  mode: ExecutionModeSchema,
  prompt: z.string(),
  requestedDeploymentKey: DeploymentKeySchema.optional(),
  requestedProviderId: z.string().trim().min(1).optional(),
  requestedModelId: z.string().trim().min(1).optional(),
  hasImages: z.boolean().default(false),
  allowExternalMedia: z.boolean().default(false),
  workspaceEnabled: z.boolean().default(false),
  timeoutMs: z.number().int().positive().max(600_000).optional(),
});

export const RoutingDecisionSchema = z.object({
  mode: z.string().min(1),
  selectedDeploymentKey: DeploymentKeySchema.nullable(),
  selectedProviderId: z.string().min(1).nullable(),
  selectedModelId: z.string().min(1).nullable(),
  compatible: z.boolean(),
  requiredCapabilities: z.array(ExtendedCapabilityNameSchema).default([]),
  warnings: z.array(z.string()).default([]),
  reasons: z.array(z.string()).default([]),
  decisionEngine: z.string().optional(),
});

export const NormalizedProviderResponseSchema = z.object({
  id: z.string().min(1),
  providerId: z.string().min(1),
  model: z.string().min(1),
  content: z.string(),
  reasoningContent: z.string().optional(),
  finishReason: z.enum([
    'stop',
    'length',
    'tool_calls',
    'content_filter',
    'unknown',
  ]),
  toolCalls: z
    .array(
      z.object({
        id: z.string().min(1),
        name: z.string().min(1),
        arguments: z.string(),
        providerMetadata: z.record(z.string(), z.unknown()).optional(),
      })
    )
    .optional(),
  usage: NormalizedUsageSchema.optional(),
  providerMetadata: z.record(z.string(), z.unknown()).optional(),
  latencyMs: z.number().nonnegative(),
  ttftMs: z.number().nonnegative().optional(),
});

export const DecomposedSubtaskSpecSchema = z.object({
  taskId: z.string().trim().min(1).max(100),
  title: z.string().trim().min(1).max(200),
  description: z.string().trim().min(1).max(4000),
  inputRefs: z.array(z.string().trim().min(1)).default(['user_prompt']),
  requiredCapabilities: z.array(CapabilityNameSchema).default(['text']),
  completionCriteria: z.array(z.string().trim().min(1)).default([]),
  preferredDeploymentKey: DeploymentKeySchema.optional(),
  backupPoolKeys: z.array(DeploymentKeySchema).optional(),
});

export const SupervisorReviewDecisionSchema = z.enum([
  'accept',
  'request_correction',
  'abort',
]);

/**
 * Validated structured supervisor payload preserved from provider output to
 * Decision/Fusion orchestration consumers.
 */
export const StructuredSupervisorResponseSchema = z.object({
  content: z.string(),
  summary: z.string().trim().min(1).max(2000).optional(),
  evidence: z.array(z.string()).default([]),
  reviewDecision: SupervisorReviewDecisionSchema.optional(),
  reviewIssues: z.array(z.string().trim().min(1)).optional(),
  subtasks: z.array(DecomposedSubtaskSpecSchema).max(10).optional(),
  correctionTargetTaskIds: z.array(z.string().trim().min(1)).optional(),
  usage: NormalizedUsageSchema.optional(),
});

export type ValidatedSupervisorResponse = z.infer<
  typeof StructuredSupervisorResponseSchema
>;

export const UnifiedExecutionEventSchema = z.object({
  seq: z.number().int().positive(),
  requestId: z.string().min(1),
  traceId: z.string().min(1),
  state: LifecycleStateSchema,
  phase: z.string().min(1),
  message: z.string(),
  at: z.string().min(1),
  selectedDeploymentKey: DeploymentKeySchema.nullable().optional(),
  actualDeploymentKey: DeploymentKeySchema.nullable().optional(),
  errorCategory: ProviderErrorCategorySchema.optional(),
  ttftMs: z.number().nonnegative().optional(),
  latencyMs: z.number().nonnegative().optional(),
  usage: NormalizedUsageSchema.optional(),
});

export const StateTransitionSchema = z.object({
  requestId: z.string().min(1),
  fromState: LifecycleStateSchema,
  toState: LifecycleStateSchema,
  reason: z.string().optional(),
  at: z.string().min(1),
});

/**
 * Extract the outermost JSON object from raw model text (stripping optional
 * ```json ... ``` markdown fences) without unsafe casting.
 */
function extractJsonObjectCandidate(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const target = fenced ? fenced[1].trim() : trimmed;
  if (target.startsWith('{') && target.endsWith('}')) {
    return target;
  }
  const firstBrace = target.indexOf('{');
  const lastBrace = target.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    return target.slice(firstBrace, lastBrace + 1);
  }
  return null;
}

export interface ParsedSupervisorOutputResult {
  ok: boolean;
  output?: ValidatedSupervisorResponse;
  structuredPayloadPresent: boolean;
  error?: string;
}

/**
 * Safely parse and validate a structured supervisor response from provider
 * text + optional already-parsed structured fields. Never silently discards
 * valid `subtasks`, `reviewDecision`, `reviewIssues`, or
 * `correctionTargetTaskIds`, and explicitly reports malformed JSON when a
 * structured stage (`PLAN`, `DECOMPOSE`, `REVIEW`) returned invalid JSON.
 */
export function parseStructuredSupervisorOutput(input: {
  rawContent: string;
  role: 'supervisor' | 'worker' | 'judge' | 'synthesizer';
  requireStructured?: boolean;
  evidence?: string[];
  usage?: {
    promptTokens?: number;
    completionTokens?: number;
    totalTokens?: number;
  };
}): ParsedSupervisorOutputResult {
  const candidate = extractJsonObjectCandidate(input.rawContent);
  const shouldParse =
    input.role === 'supervisor' ||
    input.role === 'judge' ||
    input.requireStructured === true;

  if (!shouldParse || !candidate) {
    if (input.requireStructured) {
      return {
        ok: false,
        structuredPayloadPresent: false,
        error: 'Expected structured JSON supervisor response, got plain text.',
      };
    }
    const baseValidation = StructuredSupervisorResponseSchema.safeParse({
      content: input.rawContent,
      evidence: input.evidence ?? [],
      ...(input.usage ? { usage: input.usage } : {}),
    });
    if (!baseValidation.success) {
      return {
        ok: false,
        structuredPayloadPresent: false,
        error: baseValidation.error.issues.map(i => i.message).join('; '),
      };
    }
    return {
      ok: true,
      structuredPayloadPresent: false,
      output: baseValidation.data,
    };
  }

  let parsedRaw: unknown;
  try {
    parsedRaw = JSON.parse(candidate);
  } catch (err) {
    return {
      ok: false,
      structuredPayloadPresent: true,
      error: `Malformed JSON in supervisor response: ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  if (!parsedRaw || typeof parsedRaw !== 'object' || Array.isArray(parsedRaw)) {
    return {
      ok: false,
      structuredPayloadPresent: true,
      error: 'Structured supervisor response must be a JSON object.',
    };
  }

  const obj = parsedRaw as Record<string, unknown>;
  const hasKnownStructuredKey =
    'subtasks' in obj ||
    'reviewDecision' in obj ||
    'reviewIssues' in obj ||
    'correctionTargetTaskIds' in obj ||
    'summary' in obj;

  if (!hasKnownStructuredKey) {
    if (input.requireStructured) {
      return {
        ok: false,
        structuredPayloadPresent: true,
        error:
          'Structured JSON object did not contain any recognized supervisor fields.',
      };
    }
    const plain = StructuredSupervisorResponseSchema.safeParse({
      content: input.rawContent,
      evidence: input.evidence ?? [],
      ...(input.usage ? { usage: input.usage } : {}),
    });
    return plain.success
      ? { ok: true, structuredPayloadPresent: false, output: plain.data }
      : {
          ok: false,
          structuredPayloadPresent: true,
          error: plain.error.issues.map(i => i.message).join('; '),
        };
  }

  // Normalize review decision aliases cleanly before strict schema check.
  const rawDecision = obj.reviewDecision;
  const normalizedDecision =
    rawDecision === 'revise' ? 'request_correction' : rawDecision;

  const merged = {
    content: typeof obj.content === 'string' ? obj.content : input.rawContent,
    ...(obj.summary !== undefined ? { summary: obj.summary } : {}),
    evidence: [
      ...(input.evidence ?? []),
      ...(Array.isArray(obj.evidence)
        ? obj.evidence.filter((e): e is string => typeof e === 'string')
        : []),
    ].slice(0, 25),
    ...(normalizedDecision !== undefined
      ? { reviewDecision: normalizedDecision }
      : {}),
    ...(obj.reviewIssues !== undefined
      ? { reviewIssues: obj.reviewIssues }
      : {}),
    ...(obj.subtasks !== undefined ? { subtasks: obj.subtasks } : {}),
    ...(obj.correctionTargetTaskIds !== undefined
      ? { correctionTargetTaskIds: obj.correctionTargetTaskIds }
      : {}),
    ...(input.usage ? { usage: input.usage } : {}),
  };

  const validated = StructuredSupervisorResponseSchema.safeParse(merged);
  if (!validated.success) {
    const details = validated.error.issues
      .map(i => `${i.path.join('.') || 'root'}: ${i.message}`)
      .join('; ');
    return {
      ok: false,
      structuredPayloadPresent: true,
      error: `Invalid structured supervisor response: ${details}`,
    };
  }

  return {
    ok: true,
    structuredPayloadPresent: true,
    output: validated.data,
  };
}
