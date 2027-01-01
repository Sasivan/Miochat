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

import express from 'express';
import { randomUUID } from 'node:crypto';
import rateLimit from '../middleware/sharedRateLimit.js';
import { authenticate, type AuthenticatedRequest } from '../middleware/auth.js';
import {
  ALL_DECISION_ROUTING_MODES,
  ALL_MODEL_ROLES,
  ALL_TASK_CATEGORIES,
  buildDeploymentKey,
  defaultCatalogDiscoveryService,
  defaultFusionService,
  defaultSupervisorService,
  defaultUnifiedOrchestrator,
  FusionError,
  GatewayProviderError,
  isTerminalLifecycleState,
  sanitizeErrorMessage,
  type CapabilityName,
  type DecisionRoutingMode,
  type DeploymentAvailabilityStatus,
  type ModelRoleId,
  type OrchestrationHistoryMessage,
  type PricingTierClassification,
  type SupervisorExecutionRecord,
  type TaskCategory,
} from '../services/gateway/index.js';
import {
  attachDefaultFusionBridge,
  createAuthorizedSupervisorInvoker,
  refreshModelCatalogForUser,
  syncUnifiedCatalogForUser,
} from '../services/gateway/fusionBridge.js';
import {
  UploadValidationError,
  validateImageAttachments,
} from '../services/gateway/uploadGuard.js';
import chatService from '../services/chatService.js';
import { personaService } from '../services/personaService.js';
import { buildChatDocumentContext } from '../utils/chatDocumentContext.js';
import {
  buildWorkspaceSystemPrompt,
  getSessionWorkspaceSnapshot,
  resolveOrCreateWorkspaceForSession,
  setWorkspaceEnabledForSession,
} from '../services/chatWorkIntegrationService.js';
import {
  buildLanguageReadinessMatrix,
  probeWorkRuntimeToolchains,
} from '../services/workRuntimeCheck.js';
import workRuntimeService from '../services/workRuntimeService.js';
import workTaskService from '../services/workTaskService.js';
import { getErrorMessage } from '../types/index.js';
import { createLogger } from '../utils/logger.js';

attachDefaultFusionBridge(defaultFusionService);

const logger = createLogger('routes:fusion');
const router = express.Router();

router.use(
  rateLimit({
    keyPrefix: 'fusion',
    windowMs: 60000,
    max: 60,
    standardHeaders: true,
    legacyHeaders: false,
  }),
  authenticate
);

const actorId = (req: AuthenticatedRequest): string => {
  if (!req.user?.userId) {
    throw new FusionError('UNAUTHENTICATED', 401, 'Authentication required');
  }
  return req.user.userId;
};

const param = (value: string | string[]): string =>
  Array.isArray(value) ? value[0] : value;

const parseExecutePayload = (req: AuthenticatedRequest) => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const headerDepth = Number(req.headers['x-fusion-depth'] ?? 0);
  const headerOrigin =
    typeof req.headers['x-fusion-origin'] === 'string'
      ? req.headers['x-fusion-origin']
      : undefined;
  return {
    estimateId: typeof body.estimateId === 'string' ? body.estimateId : '',
    confirmationToken:
      typeof body.confirmationToken === 'string' ? body.confirmationToken : '',
    explicitOptIn: body.explicitOptIn === true,
    confirmQuotaConsumption: body.confirmQuotaConsumption === true,
    prompt: typeof body.prompt === 'string' ? body.prompt : '',
    executionId:
      typeof body.executionId === 'string' && body.executionId.trim()
        ? body.executionId.trim()
        : undefined,
    fusionDepth:
      typeof body.fusionDepth === 'number'
        ? Math.max(
            body.fusionDepth,
            Number.isFinite(headerDepth) ? headerDepth : 0
          )
        : Number.isFinite(headerDepth)
          ? headerDepth
          : 0,
    origin: typeof body.origin === 'string' ? body.origin : headerOrigin,
  };
};

const mapGatewayStatus = (err: GatewayProviderError): number => {
  switch (err.details.category) {
    case 'auth':
      return err.details.status ?? 401;
    case 'rate_limit':
    case 'quota':
      return 429;
    case 'timeout':
      return 408;
    case 'unsupported_modality':
    case 'unsupported_feature':
    case 'unsupported_tool':
      return 422;
    case 'invalid_request':
    case 'safety_blocked':
      return 400;
    default:
      return 502;
  }
};

const handleFusionError = (
  res: express.Response,
  error: unknown,
  fallback: string
): void => {
  if (error instanceof FusionError) {
    res.status(error.httpStatus).json({
      success: false,
      code: error.code,
      error: error.message,
    });
    return;
  }
  if (error instanceof UploadValidationError) {
    res.status(error.httpStatus).json({
      success: false,
      code: error.code,
      error: error.message,
    });
    return;
  }
  if (error instanceof GatewayProviderError) {
    res.status(mapGatewayStatus(error)).json({
      success: false,
      code: error.details.category,
      error: sanitizeErrorMessage(error.message),
    });
    return;
  }
  logger.error(fallback, error);
  res.status(500).json({
    success: false,
    error: sanitizeErrorMessage(getErrorMessage(error, fallback)),
  });
};

async function prepareSessionOrchestrationContext(input: {
  userId: string;
  prompt: string;
  validatedImages: string[];
  body: Record<string, unknown>;
}) {
  const sessionId =
    typeof input.body.sessionId === 'string' && input.body.sessionId.trim()
      ? input.body.sessionId.trim()
      : undefined;
  const userMessageId =
    typeof input.body.userMessageId === 'string' &&
    input.body.userMessageId.trim()
      ? input.body.userMessageId.trim()
      : undefined;
  const assistantMessageId =
    typeof input.body.assistantMessageId === 'string' &&
    input.body.assistantMessageId.trim()
      ? input.body.assistantMessageId.trim()
      : undefined;
  const executionId =
    typeof input.body.executionId === 'string' && input.body.executionId.trim()
      ? input.body.executionId.trim()
      : undefined;

  const workspaceEnabled =
    typeof input.body.workspaceEnabled === 'boolean'
      ? input.body.workspaceEnabled
      : undefined;
  const rawWorkTaskId =
    typeof input.body.workTaskId === 'string' && input.body.workTaskId.trim()
      ? input.body.workTaskId.trim()
      : undefined;

  if (!sessionId) {
    let standaloneWorkspace:
      { workTaskId: string; userId: string; systemSummary: string } | undefined;
    if (workspaceEnabled !== false && rawWorkTaskId) {
      const task = await workTaskService.requireMutableTaskRecord(
        rawWorkTaskId,
        input.userId
      );
      const detail = await workTaskService.requireTaskDetail(
        rawWorkTaskId,
        input.userId
      );
      const [runtimeAvailable, toolchains, listing] = await Promise.all([
        workRuntimeService.isRuntimeAvailable(),
        probeWorkRuntimeToolchains().catch(() => undefined),
        workRuntimeService
          .listFiles(task, '.')
          .catch(() => ({ entries: [] as Array<never> })),
      ]);
      standaloneWorkspace = {
        workTaskId: detail.id,
        userId: input.userId,
        systemSummary: buildWorkspaceSystemPrompt({
          enabled: true,
          workTaskId: detail.id,
          task: detail,
          taskRecord: task,
          path: '.',
          files: listing.entries,
          runtimeAvailable,
          runtimeKind: workRuntimeService.runtimeKind,
          ...(toolchains ? { toolchains } : {}),
        }),
      };
    }
    return {
      sessionId: undefined,
      historyMessages: undefined,
      documentContextText: undefined,
      ragSources: [] as Array<{ id: string; filename: string }>,
      userMessage: undefined,
      assistantMessageId,
      sessionModel: undefined as string | undefined,
      workspaceContext: standaloneWorkspace,
      earlyRecord: undefined as Record<string, unknown> | undefined,
    };
  }

  const session = await chatService.getSession(sessionId, input.userId);
  if (!session) {
    throw new FusionError('SESSION_NOT_FOUND', 404, 'Session not found');
  }

  const existingAssistant = assistantMessageId
    ? session.messages.find(m => m.id === assistantMessageId)
    : undefined;
  const existingUserById = userMessageId
    ? session.messages.find(m => m.id === userMessageId)
    : undefined;
  if (existingAssistant) {
    const existingExec = executionId
      ? defaultSupervisorService.getExecution(input.userId, executionId)
      : undefined;
    return {
      sessionId,
      historyMessages: undefined,
      documentContextText: undefined,
      ragSources: [],
      userMessage: existingUserById,
      assistantMessageId,
      sessionModel: session.model,
      workspaceContext: undefined,
      earlyRecord: {
        ...(existingExec ?? {}),
        executionId:
          existingExec?.executionId ?? executionId ?? assistantMessageId,
        sessionMessage: existingAssistant,
        ...(existingUserById ? { userMessage: existingUserById } : {}),
      } as Record<string, unknown>,
    };
  }

  if (existingUserById) {
    if (
      existingUserById.role !== 'user' ||
      existingUserById.content !== input.prompt
    ) {
      throw new FusionError(
        'IDEMPOTENCY_CONFLICT',
        409,
        'User message identifier is already in use with different content.'
      );
    }
  }

  const rawContextMsgs = await chatService.getMessagesForContext(
    sessionId,
    input.userId
  );
  const persona = session.personaId
    ? await personaService.getPersonaById(session.personaId, input.userId)
    : null;
  const personaPrompt = persona?.parameters?.system_prompt?.trim();

  const historyMessages: OrchestrationHistoryMessage[] = [];
  if (personaPrompt) {
    historyMessages.push({ role: 'system', content: personaPrompt });
  }
  for (const m of rawContextMsgs) {
    if (m.id === userMessageId || m.id === assistantMessageId) continue;
    const role: OrchestrationHistoryMessage['role'] =
      m.role === 'tool' ? 'assistant' : m.role;
    historyMessages.push({
      role,
      content: m.content,
      ...(m.images && m.images.length > 0 ? { images: m.images } : {}),
    });
  }

  const resolvedUserMessageId = userMessageId ?? randomUUID();
  const userMessage =
    existingUserById ??
    (await chatService.addMessage(
      sessionId,
      {
        id: resolvedUserMessageId,
        role: 'user',
        content: input.prompt,
        ...(input.validatedImages.length > 0
          ? { images: input.validatedImages }
          : {}),
      },
      input.userId
    ));

  const wantsWorkspace =
    workspaceEnabled === true ||
    (workspaceEnabled !== false && session.settings?.workEnabled === true);
  let workspaceContext:
    { workTaskId: string; userId: string; systemSummary: string } | undefined;
  if (workspaceEnabled === false) {
    await setWorkspaceEnabledForSession(input.userId, sessionId, false);
  } else if (wantsWorkspace) {
    await resolveOrCreateWorkspaceForSession(input.userId, sessionId, {
      enableWorkspace: workspaceEnabled,
    });
    const snap = await getSessionWorkspaceSnapshot(input.userId, sessionId);
    if (snap.workTaskId) {
      workspaceContext = {
        workTaskId: snap.workTaskId,
        userId: input.userId,
        systemSummary: buildWorkspaceSystemPrompt(snap),
      };
    }
  }

  const docCtx = await buildChatDocumentContext(
    input.prompt,
    sessionId,
    input.userId
  );

  return {
    sessionId,
    historyMessages,
    documentContextText: docCtx.documentContext || undefined,
    ragSources: docCtx.sources,
    userMessage,
    assistantMessageId,
    sessionModel: session.model,
    workspaceContext,
    earlyRecord: undefined,
  };
}

async function finalizeSessionOrchestrationMessage(input: {
  sessionId?: string;
  sessionModel?: string;
  assistantMessageId?: string;
  userId: string;
  modeLabel: 'decision' | 'fusion';
  record: SupervisorExecutionRecord;
  ragSources: Array<{ id: string; filename: string }>;
}) {
  if (!input.sessionId) return undefined;
  const { record } = input;
  const partialDrafts =
    record.status === 'cancelled'
      ? record.workers
          .filter(w => w.status === 'completed' && w.output)
          .map(w => `### ${w.title}\n${w.output ?? ''}`)
          .join('\n\n')
      : '';
  const content = (record.finalOutput?.trim() || partialDrafts.trim()) ?? '';
  if (!content || record.status === 'failed') {
    return undefined;
  }

  const rawPrimaryKey = record.supervisorPrimaryKey ?? '';
  const rawActualKey = record.supervisorActualKey ?? record.supervisorPrimaryKey ?? '';
  const effectiveDeploymentKey = rawActualKey;
  const providerId = effectiveDeploymentKey.includes(':')
    ? effectiveDeploymentKey.split(':')[0]
    : undefined;
  const canonicalActualKey =
    providerId && effectiveDeploymentKey.includes(':')
      ? buildDeploymentKey(
          providerId,
          effectiveDeploymentKey.slice(providerId.length + 1)
        )
      : effectiveDeploymentKey || null;
  const canonicalPrimaryKey = rawPrimaryKey.includes(':')
    ? buildDeploymentKey(
        rawPrimaryKey.split(':')[0],
        rawPrimaryKey.slice(rawPrimaryKey.indexOf(':') + 1)
      )
    : rawPrimaryKey || null;

  const providerMetadata: Record<string, unknown> = {
    executionMode: input.modeLabel,
    executionId: record.executionId,
    requestId: record.executionId,
    status: record.status,
    ...(providerId ? { providerId } : {}),
    requestedDeploymentKey: canonicalPrimaryKey,
    selectedDeploymentKey: canonicalPrimaryKey,
    actualDeploymentKey: canonicalActualKey,
    fallbackOccurred: Boolean(
      record.supervisorBackupActivated ||
        (canonicalPrimaryKey &&
          canonicalActualKey &&
          canonicalPrimaryKey !== canonicalActualKey)
    ),
    supervisorPrimaryKey: record.supervisorPrimaryKey,
    supervisorActualKey: record.supervisorActualKey,
    supervisorBackupActivated: record.supervisorBackupActivated,
    ...(record.supervisorBackupStatus
      ? { supervisorBackupStatus: record.supervisorBackupStatus }
      : {}),
    stoppingReason: record.stoppingReason,
    partialOutput: record.status !== 'completed',
    ...(record.integration?.verificationOutcome
      ? { verificationOutcome: record.integration.verificationOutcome }
      : {}),
    ...(record.integration?.consensusStatus
      ? { consensusStatus: record.integration.consensusStatus }
      : {}),
    ...(typeof record.integration?.contradictionsDetected === 'boolean'
      ? { contradictionsDetected: record.integration.contradictionsDetected }
      : {}),
    ...(record.integration?.synthesisStatus
      ? { synthesisStatus: record.integration.synthesisStatus }
      : {}),
    ...(record.integration?.synthesizerDeploymentKey
      ? { synthesizerDeploymentKey: record.integration.synthesizerDeploymentKey }
      : {}),
    ...(record.integration?.judgeDeploymentKey
      ? { judgeDeploymentKey: record.integration.judgeDeploymentKey }
      : {}),
    ...(record.integration?.proposerDeploymentKeys
      ? { proposerDeploymentKeys: record.integration.proposerDeploymentKeys }
      : {}),
    ...(record.usage ? { usage: record.usage } : {}),
    ...(input.ragSources.length > 0 ? { ragSources: input.ragSources } : {}),
    ...(record.workspace?.workTaskId
      ? {
          workTaskId: record.workspace.workTaskId,
          ...(record.workspace.previewUrl
            ? { previewUrl: record.workspace.previewUrl }
            : {}),
          ...(record.workspace.previewStatus
            ? { previewStatus: record.workspace.previewStatus }
            : {}),
        }
      : {}),
    workers: record.workers.map(w => ({
      taskId: w.taskId,
      title: w.title,
      status: w.status,
      selectedDeploymentKey: w.selectedDeploymentKey,
      actualDeploymentKey: w.actualDeploymentKey,
      backupActivated: w.backupActivated,
    })),
  };

  return chatService.addMessage(
    input.sessionId,
    {
      id: input.assistantMessageId ?? `assist-${record.executionId}`,
      role: 'assistant',
      content,
      model: effectiveDeploymentKey || input.sessionModel || input.modeLabel,
      providerMetadata,
    },
    input.userId
  );
}

router.get('/availability', async (req: AuthenticatedRequest, res) => {
  try {
    const data = await defaultFusionService.syncAndGetAvailability(
      actorId(req)
    );
    res.json({ success: true, data });
  } catch (error) {
    handleFusionError(res, error, 'Failed to check Fusion availability');
  }
});

router.get('/catalog/discovery-status', (req: AuthenticatedRequest, res) => {
  try {
    const data = defaultCatalogDiscoveryService.listStates(actorId(req));
    res.json({ success: true, data });
  } catch (error) {
    handleFusionError(res, error, 'Failed to load catalog discovery status');
  }
});

router.get('/intelligence', async (req: AuthenticatedRequest, res) => {
  try {
    const userId = actorId(req);
    const providerId =
      typeof req.query.providerId === 'string' && req.query.providerId.trim()
        ? req.query.providerId.trim()
        : undefined;
    const rawTask =
      typeof req.query.taskCategory === 'string'
        ? req.query.taskCategory.trim()
        : '';
    const taskCategory = ALL_TASK_CATEGORIES.includes(rawTask as TaskCategory)
      ? (rawTask as TaskCategory)
      : undefined;
    const rawTier =
      typeof req.query.pricingTier === 'string'
        ? req.query.pricingTier.trim()
        : '';
    const validTiers = new Set<PricingTierClassification>([
      'free_hosted',
      'free_trial',
      'paid',
      'local',
      'open_weight',
      'unknown',
    ]);
    const pricingTier = validTiers.has(rawTier as PricingTierClassification)
      ? (rawTier as PricingTierClassification)
      : undefined;

    const records = await defaultFusionService.getIntelligenceSnapshot(userId, {
      ...(providerId ? { providerId } : {}),
      ...(taskCategory ? { taskCategory } : {}),
      ...(pricingTier ? { pricingTier } : {}),
    });
    res.json({ success: true, data: records });
  } catch (error) {
    handleFusionError(res, error, 'Failed to load model intelligence registry');
  }
});

router.post('/plan', (req: AuthenticatedRequest, res) => {
  try {
    actorId(req);
    const body = (req.body ?? {}) as Record<string, unknown>;
    const prompt = typeof body.prompt === 'string' ? body.prompt : '';
    if (!prompt.trim()) {
      res.status(400).json({
        success: false,
        error: 'prompt is required',
      });
      return;
    }
    const plan = defaultFusionService.planPrompt(prompt, {
      hasImages: body.hasImages === true,
      hasAudio: body.hasAudio === true,
      hasVideo: body.hasVideo === true,
      attachmentCount:
        typeof body.attachmentCount === 'number' &&
        Number.isFinite(body.attachmentCount)
          ? Math.max(0, Math.floor(body.attachmentCount))
          : undefined,
    });
    res.json({ success: true, data: plan });
  } catch (error) {
    handleFusionError(res, error, 'Failed to plan task routing');
  }
});

router.post('/route', async (req: AuthenticatedRequest, res) => {
  try {
    const userId = actorId(req);
    const body = (req.body ?? {}) as Record<string, unknown>;
    const rawMode =
      typeof body.mode === 'string' ? body.mode.trim() : 'recommended';
    const mode: DecisionRoutingMode = ALL_DECISION_ROUTING_MODES.includes(
      rawMode as DecisionRoutingMode
    )
      ? (rawMode as DecisionRoutingMode)
      : 'recommended';
    const rawTask =
      typeof body.taskCategory === 'string' ? body.taskCategory.trim() : '';
    const taskCategory = ALL_TASK_CATEGORIES.includes(rawTask as TaskCategory)
      ? (rawTask as TaskCategory)
      : undefined;
    const outcome = await defaultFusionService.routeDecision(userId, {
      mode,
      selectedModelKey:
        typeof body.selectedModelKey === 'string'
          ? body.selectedModelKey
          : undefined,
      taskCategory,
      requiredCapabilities: Array.isArray(body.requiredCapabilities)
        ? body.requiredCapabilities.filter(
            (c): c is CapabilityName => typeof c === 'string'
          )
        : undefined,
      preferredProviders: Array.isArray(body.preferredProviders)
        ? body.preferredProviders.filter(
            (p): p is string => typeof p === 'string'
          )
        : undefined,
      allowedProviders: Array.isArray(body.allowedProviders)
        ? body.allowedProviders.filter(
            (p): p is string => typeof p === 'string'
          )
        : undefined,
      includeAllRegisteredProviders:
        typeof body.includeAllRegisteredProviders === 'boolean'
          ? body.includeAllRegisteredProviders
          : undefined,
      promptSummary:
        typeof body.promptSummary === 'string' ? body.promptSummary : undefined,
    });
    res.json({ success: true, data: outcome });
  } catch (error) {
    handleFusionError(res, error, 'Failed to compute routing decision');
  }
});

router.post('/estimate', async (req: AuthenticatedRequest, res) => {
  try {
    const userId = actorId(req);
    const body = (req.body ?? {}) as Record<string, unknown>;
    const headerDepth = Number(req.headers['x-fusion-depth'] ?? 0);
    const headerOrigin =
      typeof req.headers['x-fusion-origin'] === 'string'
        ? req.headers['x-fusion-origin']
        : undefined;
    const estimate = await defaultFusionService.estimateForUser(userId, {
      prompt: typeof body.prompt === 'string' ? body.prompt : '',
      modelKeys: Array.isArray(body.modelKeys)
        ? body.modelKeys.filter((k): k is string => typeof k === 'string')
        : [],
      judgeModelKey:
        typeof body.judgeModelKey === 'string' ? body.judgeModelKey : '',
      includeJudge:
        typeof body.includeJudge === 'boolean' ? body.includeJudge : undefined,
      synthesisModelKey:
        typeof body.synthesisModelKey === 'string'
          ? body.synthesisModelKey
          : '',
      includeSynthesis:
        typeof body.includeSynthesis === 'boolean'
          ? body.includeSynthesis
          : undefined,
      requiredCapabilities: Array.isArray(body.requiredCapabilities)
        ? body.requiredCapabilities.filter(
            (c): c is CapabilityName => typeof c === 'string'
          )
        : undefined,
      concurrency:
        typeof body.concurrency === 'number' ? body.concurrency : undefined,
      timeoutMs:
        typeof body.timeoutMs === 'number' ? body.timeoutMs : undefined,
      fusionDepth:
        typeof body.fusionDepth === 'number'
          ? Math.max(
              body.fusionDepth,
              Number.isFinite(headerDepth) ? headerDepth : 0
            )
          : Number.isFinite(headerDepth)
            ? headerDepth
            : 0,
      origin: typeof body.origin === 'string' ? body.origin : headerOrigin,
    });
    res.json({ success: true, data: estimate });
  } catch (error) {
    handleFusionError(res, error, 'Failed to estimate Fusion request');
  }
});

router.post('/executions/start', async (req: AuthenticatedRequest, res) => {
  try {
    const userId = actorId(req);
    const record = await defaultFusionService.startExecution(
      userId,
      parseExecutePayload(req)
    );
    res.status(202).json({ success: true, data: record });
  } catch (error) {
    handleFusionError(res, error, 'Failed to start Fusion execution');
  }
});

router.post('/execute', async (req: AuthenticatedRequest, res) => {
  try {
    const userId = actorId(req);
    const record = await defaultFusionService.execute(
      userId,
      parseExecutePayload(req)
    );
    res.status(201).json({ success: true, data: record });
  } catch (error) {
    handleFusionError(res, error, 'Failed to execute Fusion request');
  }
});

router.get('/executions', async (req: AuthenticatedRequest, res) => {
  try {
    const executions = await defaultFusionService.listExecutions(actorId(req));
    res.json({ success: true, data: executions });
  } catch (error) {
    handleFusionError(res, error, 'Failed to list Fusion executions');
  }
});

router.get(
  '/executions/:executionId',
  async (req: AuthenticatedRequest, res) => {
    try {
      const execution = await defaultFusionService.getExecution(
        actorId(req),
        param(req.params.executionId)
      );
      if (!execution) {
        res.status(404).json({
          success: false,
          error: 'Fusion execution not found',
        });
        return;
      }
      res.json({ success: true, data: execution });
    } catch (error) {
      handleFusionError(res, error, 'Failed to load Fusion execution');
    }
  }
);

router.post(
  '/executions/:executionId/cancel',
  (req: AuthenticatedRequest, res) => {
    try {
      const result = defaultFusionService.cancelExecution(
        actorId(req),
        param(req.params.executionId)
      );
      res.json({ success: true, data: result });
    } catch (error) {
      handleFusionError(res, error, 'Failed to cancel Fusion execution');
    }
  }
);

const VALID_ROLES = new Set<string>(ALL_MODEL_ROLES);
const VALID_AVAILABILITY = new Set<DeploymentAvailabilityStatus>([
  'available',
  'unavailable',
  'degraded',
  'quarantined',
  'unknown',
]);
const VALID_PRICING_TIERS = new Set<PricingTierClassification>([
  'free_hosted',
  'free_trial',
  'paid',
  'local',
  'open_weight',
  'unknown',
]);

router.get('/catalog', async (req: AuthenticatedRequest, res) => {
  try {
    const userId = actorId(req);
    await syncUnifiedCatalogForUser(userId, defaultSupervisorService);
    const rawAvail =
      typeof req.query.availability === 'string'
        ? req.query.availability.trim()
        : '';
    const rawTier =
      typeof req.query.pricingTier === 'string'
        ? req.query.pricingTier.trim()
        : '';
    const minCtxRaw = Number(req.query.minContextWindow);
    const snapshot = defaultSupervisorService.deploymentRegistry.queryCatalog(
      defaultSupervisorService.intelligence,
      {
        search:
          typeof req.query.search === 'string' ? req.query.search : undefined,
        providerId:
          typeof req.query.providerId === 'string' &&
          req.query.providerId.trim()
            ? req.query.providerId.trim()
            : undefined,
        capability:
          typeof req.query.capability === 'string' &&
          req.query.capability.trim()
            ? (req.query.capability.trim() as
                CapabilityName | 'image_out' | 'embedding')
            : undefined,
        pricingTier: VALID_PRICING_TIERS.has(
          rawTier as PricingTierClassification
        )
          ? (rawTier as PricingTierClassification)
          : undefined,
        availability: VALID_AVAILABILITY.has(
          rawAvail as DeploymentAvailabilityStatus
        )
          ? (rawAvail as DeploymentAvailabilityStatus)
          : undefined,
        includeUnavailable: req.query.includeUnavailable !== 'false',
        minContextWindow:
          Number.isFinite(minCtxRaw) && minCtxRaw > 0 ? minCtxRaw : undefined,
        selectedDeploymentKey:
          typeof req.query.selectedDeploymentKey === 'string' &&
          req.query.selectedDeploymentKey.trim()
            ? req.query.selectedDeploymentKey.trim()
            : undefined,
      }
    );
    res.json({ success: true, data: snapshot });
  } catch (error) {
    handleFusionError(res, error, 'Failed to load unified deployment catalog');
  }
});

router.post('/catalog/refresh', async (req: AuthenticatedRequest, res) => {
  try {
    const userId = actorId(req);
    const body = (req.body ?? {}) as Record<string, unknown>;
    const summary = await refreshModelCatalogForUser(
      userId,
      defaultSupervisorService,
      { forceRefresh: body.forceRefresh !== false }
    );
    const snapshot = defaultSupervisorService.deploymentRegistry.queryCatalog(
      defaultSupervisorService.intelligence,
      { includeUnavailable: true }
    );
    res.json({
      success: true,
      data: {
        summary,
        snapshot,
      },
    });
  } catch (error) {
    handleFusionError(
      res,
      error,
      'Failed to refresh unified deployment catalog'
    );
  }
});

router.get('/roles', async (req: AuthenticatedRequest, res) => {
  try {
    const userId = actorId(req);
    await syncUnifiedCatalogForUser(userId, defaultSupervisorService);
    const deployments =
      defaultSupervisorService.deploymentRegistry.getDeployments(
        defaultSupervisorService.intelligence
      );
    const roles = defaultSupervisorService.roleRegistry.describeAllRoles(
      userId,
      deployments,
      defaultSupervisorService.router
    );
    res.json({ success: true, data: roles });
  } catch (error) {
    handleFusionError(res, error, 'Failed to load model role assignments');
  }
});

router.get('/roles/fallbacks', (req: AuthenticatedRequest, res) => {
  try {
    const history = defaultSupervisorService.roleRegistry.getFallbackHistory(
      actorId(req)
    );
    res.json({ success: true, data: history });
  } catch (error) {
    handleFusionError(res, error, 'Failed to load role fallback history');
  }
});

router.post('/roles/reset-all', (req: AuthenticatedRequest, res) => {
  try {
    const userId = actorId(req);
    defaultSupervisorService.roleRegistry.resetAll(userId);
    res.json({ success: true, data: { reset: true } });
  } catch (error) {
    handleFusionError(res, error, 'Failed to reset model roles');
  }
});

router.put('/roles/:role', (req: AuthenticatedRequest, res) => {
  try {
    const userId = actorId(req);
    const role = param(req.params.role);
    if (!VALID_ROLES.has(role)) {
      res.status(400).json({ success: false, error: 'Unknown model role' });
      return;
    }
    const body = (req.body ?? {}) as Record<string, unknown>;
    const mode = body.mode === 'pinned' ? 'pinned' : 'automatic';
    const assignment = defaultSupervisorService.roleRegistry.setAssignment(
      userId,
      role as ModelRoleId,
      {
        mode,
        primaryDeploymentKey:
          typeof body.primaryDeploymentKey === 'string'
            ? body.primaryDeploymentKey.trim() || null
            : null,
        backupDeploymentKeys: Array.isArray(body.backupDeploymentKeys)
          ? body.backupDeploymentKeys.filter(
              (k): k is string => typeof k === 'string' && k.trim().length > 0
            )
          : [],
        preferredProviders: Array.isArray(body.preferredProviders)
          ? body.preferredProviders.filter(
              (p): p is string => typeof p === 'string' && p.trim().length > 0
            )
          : [],
        capabilityFilters: Array.isArray(body.capabilityFilters)
          ? body.capabilityFilters.filter(
              (c): c is string => typeof c === 'string' && c.trim().length > 0
            )
          : [],
        workerBackupPools:
          body.workerBackupPools &&
          typeof body.workerBackupPools === 'object' &&
          !Array.isArray(body.workerBackupPools)
            ? Object.fromEntries(
                Object.entries(
                  body.workerBackupPools as Record<string, unknown>
                )
                  .filter(([, val]) => Array.isArray(val))
                  .map(([slot, val]) => [
                    slot,
                    (val as unknown[]).filter(
                      (k): k is string =>
                        typeof k === 'string' && k.trim().length > 0
                    ),
                  ])
              )
            : undefined,
      }
    );
    res.json({ success: true, data: assignment });
  } catch (error) {
    handleFusionError(res, error, 'Failed to update model role');
  }
});

router.post('/roles/:role/reset', (req: AuthenticatedRequest, res) => {
  try {
    const userId = actorId(req);
    const role = param(req.params.role);
    if (!VALID_ROLES.has(role)) {
      res.status(400).json({ success: false, error: 'Unknown model role' });
      return;
    }
    defaultSupervisorService.roleRegistry.resetRole(
      userId,
      role as ModelRoleId
    );
    res.json({ success: true, data: { reset: true, role } });
  } catch (error) {
    handleFusionError(res, error, 'Failed to reset model role');
  }
});

router.post('/decision/execute', async (req: AuthenticatedRequest, res) => {
  try {
    const userId = actorId(req);
    await syncUnifiedCatalogForUser(userId, defaultSupervisorService);
    const body = (req.body ?? {}) as Record<string, unknown>;
    const prompt = typeof body.prompt === 'string' ? body.prompt : '';
    const validatedImages = validateImageAttachments(body.images);
    if (!prompt.trim() && validatedImages.length === 0) {
      res.status(400).json({ success: false, error: 'prompt is required' });
      return;
    }
    const effectivePrompt =
      prompt.trim() || 'Analyze the attached image(s) in detail.';

    const sessionCtx = await prepareSessionOrchestrationContext({
      userId,
      prompt: effectivePrompt,
      validatedImages,
      body,
    });
    if (sessionCtx.earlyRecord) {
      res.status(200).json({ success: true, data: sessionCtx.earlyRecord });
      return;
    }

    const executionId =
      typeof body.executionId === 'string' && body.executionId.trim()
        ? body.executionId.trim()
        : `dec-${randomUUID()}`;
    const startedAt = Date.now();
    defaultUnifiedOrchestrator.createRequest({
      requestId: executionId,
      userId,
      sessionId: sessionCtx.sessionId ?? null,
      assistantMessageId: sessionCtx.assistantMessageId ?? null,
      mode: 'decision',
      requestedDeploymentKey:
        typeof body.supervisorPrimaryKey === 'string'
          ? body.supervisorPrimaryKey
          : null,
      workspaceTaskId: sessionCtx.workspaceContext?.workTaskId ?? null,
      hasNonIdempotentTools: Boolean(sessionCtx.workspaceContext?.workTaskId),
    });
    defaultUnifiedOrchestrator.transition(executionId, 'CLASSIFYING', {
      phase: 'classifying',
      message: 'Analyzing Decision Supervisor request and capabilities.',
    });
    defaultUnifiedOrchestrator.transition(executionId, 'ROUTING', {
      phase: 'routing',
      message: 'Selecting supervisor and worker deployments.',
    });

    let record: SupervisorExecutionRecord;
    try {
      defaultUnifiedOrchestrator.transition(executionId, 'EXECUTING', {
        phase: 'executing',
        message: 'Running Decision Supervisor workflow.',
      });
      record = await defaultSupervisorService.executeDecisionSupervisor(
        userId,
        {
          prompt: effectivePrompt,
          requiredCapabilities: Array.isArray(body.requiredCapabilities)
            ? body.requiredCapabilities.filter(
                (c): c is CapabilityName => typeof c === 'string'
              )
            : undefined,
          minContextTokens:
            typeof body.minContextTokens === 'number'
              ? body.minContextTokens
              : undefined,
          supervisorPrimaryKey:
            typeof body.supervisorPrimaryKey === 'string'
              ? body.supervisorPrimaryKey
              : undefined,
          supervisorBackupKeys: Array.isArray(body.supervisorBackupKeys)
            ? body.supervisorBackupKeys.filter(
                (k): k is string => typeof k === 'string'
              )
            : undefined,
          workerPoolKeys: Array.isArray(body.workerPoolKeys)
            ? body.workerPoolKeys.filter(
                (k): k is string => typeof k === 'string'
              )
            : undefined,
          maxCorrectionCycles:
            typeof body.maxCorrectionCycles === 'number'
              ? body.maxCorrectionCycles
              : undefined,
          maxWorkerCalls:
            typeof body.maxWorkerCalls === 'number'
              ? body.maxWorkerCalls
              : undefined,
          maxTotalTimeoutMs:
            typeof body.maxTotalTimeoutMs === 'number'
              ? body.maxTotalTimeoutMs
              : undefined,
          maxRetriesPerStep:
            typeof body.maxRetriesPerStep === 'number'
              ? body.maxRetriesPerStep
              : undefined,
          workerTimeoutMs:
            typeof body.workerTimeoutMs === 'number'
              ? body.workerTimeoutMs
              : undefined,
          executionId,
          ...(validatedImages.length > 0 ? { images: validatedImages } : {}),
          allowExternalMedia: body.allowExternalMedia === true,
          ...(sessionCtx.historyMessages
            ? { historyMessages: sessionCtx.historyMessages }
            : {}),
          ...(sessionCtx.documentContextText
            ? { documentContextText: sessionCtx.documentContextText }
            : {}),
          ...(sessionCtx.workspaceContext
            ? { workspaceContext: sessionCtx.workspaceContext }
            : {}),
        },
        body.mockExecution === true
          ? undefined
          : { invoker: createAuthorizedSupervisorInvoker(userId) }
      );
    } catch (execErr) {
      const msg = execErr instanceof Error ? execErr.message : String(execErr);
      defaultUnifiedOrchestrator.ensureTerminal(executionId, 'FAILED', {
        phase: 'failed',
        message: msg,
        errorMessage: msg,
        terminalReason: 'execution_error',
        latencyMs: Math.max(0, Date.now() - startedAt),
      });
      throw execErr;
    }

    const terminalState =
      record.status === 'cancelled'
        ? 'CANCELLED'
        : record.status === 'failed'
          ? record.stoppingReason?.toLowerCase().includes('timeout')
            ? 'TIMED_OUT'
            : record.stoppingReason?.toLowerCase().includes('no eligible')
              ? 'NO_ELIGIBLE_MODEL'
              : 'FAILED'
          : 'COMPLETED';
    defaultUnifiedOrchestrator.ensureTerminal(executionId, terminalState, {
      phase: terminalState.toLowerCase(),
      message: record.stoppingReason || `Execution ${record.status}.`,
      selectedDeploymentKey: record.supervisorPrimaryKey ?? null,
      actualDeploymentKey:
        record.supervisorActualKey ?? record.supervisorPrimaryKey ?? null,
      fallbackOccurred: record.supervisorBackupActivated === true,
      terminalReason: record.stoppingReason ?? record.status,
      ...(record.error ? { errorMessage: record.error } : {}),
      latencyMs: Math.max(0, Date.now() - startedAt),
    });

    if (record.workspace?.workTaskId) {
      const freshTask = await workTaskService
        .getTaskDetail(record.workspace.workTaskId, userId)
        .catch(() => null);
      if (freshTask) {
        record.workspace = {
          workTaskId: freshTask.id,
          ...(freshTask.previewUrl ? { previewUrl: freshTask.previewUrl } : {}),
          ...(freshTask.previewStatus
            ? { previewStatus: freshTask.previewStatus }
            : {}),
        };
      }
    }

    const sessionMessage = await finalizeSessionOrchestrationMessage({
      sessionId: sessionCtx.sessionId,
      sessionModel: sessionCtx.sessionModel,
      assistantMessageId: sessionCtx.assistantMessageId,
      userId,
      modeLabel: 'decision',
      record,
      ragSources: sessionCtx.ragSources,
    });

    res.status(201).json({
      success: true,
      data: {
        ...record,
        ...(sessionMessage ? { sessionMessage } : {}),
        ...(sessionCtx.userMessage
          ? { userMessage: sessionCtx.userMessage }
          : {}),
      },
    });
  } catch (error) {
    handleFusionError(res, error, 'Failed to execute Decision Supervisor');
  }
});

router.get('/decision/executions', (req: AuthenticatedRequest, res) => {
  try {
    const items = defaultSupervisorService.listExecutions(
      actorId(req),
      'decision_supervisor'
    );
    res.json({ success: true, data: items });
  } catch (error) {
    handleFusionError(res, error, 'Failed to list Decision executions');
  }
});

router.get(
  '/decision/executions/:executionId',
  (req: AuthenticatedRequest, res) => {
    try {
      const record = defaultSupervisorService.getExecution(
        actorId(req),
        param(req.params.executionId)
      );
      if (!record || record.mode !== 'decision_supervisor') {
        res
          .status(404)
          .json({ success: false, error: 'Decision execution not found' });
        return;
      }
      res.json({ success: true, data: record });
    } catch (error) {
      handleFusionError(res, error, 'Failed to load Decision execution');
    }
  }
);

router.post(
  '/decision/executions/:executionId/cancel',
  (req: AuthenticatedRequest, res) => {
    try {
      const userId = actorId(req);
      const executionId = param(req.params.executionId);
      const result = defaultSupervisorService.cancelExecution(
        userId,
        executionId
      );
      defaultUnifiedOrchestrator.cancel(userId, executionId);
      res.json({ success: true, data: result });
    } catch (error) {
      handleFusionError(res, error, 'Failed to cancel Decision execution');
    }
  }
);

router.post('/supervisor/execute', async (req: AuthenticatedRequest, res) => {
  try {
    const userId = actorId(req);
    await syncUnifiedCatalogForUser(userId, defaultSupervisorService);
    const body = (req.body ?? {}) as Record<string, unknown>;
    const prompt = typeof body.prompt === 'string' ? body.prompt : '';
    const validatedImages = validateImageAttachments(body.images);
    if (!prompt.trim() && validatedImages.length === 0) {
      res.status(400).json({ success: false, error: 'prompt is required' });
      return;
    }
    const effectivePrompt =
      prompt.trim() || 'Analyze the attached image(s) in detail.';

    const sessionCtx = await prepareSessionOrchestrationContext({
      userId,
      prompt: effectivePrompt,
      validatedImages,
      body,
    });
    if (sessionCtx.earlyRecord) {
      res.status(200).json({ success: true, data: sessionCtx.earlyRecord });
      return;
    }

    const executionId =
      typeof body.executionId === 'string' && body.executionId.trim()
        ? body.executionId.trim()
        : `fus-${randomUUID()}`;
    const startedAt = Date.now();
    defaultUnifiedOrchestrator.createRequest({
      requestId: executionId,
      userId,
      sessionId: sessionCtx.sessionId ?? null,
      assistantMessageId: sessionCtx.assistantMessageId ?? null,
      mode: 'fusion',
      requestedDeploymentKey:
        typeof body.supervisorPrimaryKey === 'string'
          ? body.supervisorPrimaryKey
          : null,
      workspaceTaskId: sessionCtx.workspaceContext?.workTaskId ?? null,
      hasNonIdempotentTools: Boolean(sessionCtx.workspaceContext?.workTaskId),
    });
    defaultUnifiedOrchestrator.transition(executionId, 'CLASSIFYING', {
      phase: 'classifying',
      message: 'Analyzing Fusion request and worker requirements.',
    });
    defaultUnifiedOrchestrator.transition(executionId, 'ROUTING', {
      phase: 'routing',
      message: 'Selecting Fusion proposers, judge, and synthesizer.',
    });

    let record: SupervisorExecutionRecord;
    try {
      defaultUnifiedOrchestrator.transition(executionId, 'EXECUTING', {
        phase: 'executing',
        message: 'Running Fusion multi-model orchestration.',
      });
      record = await defaultSupervisorService.executeFusionOrchestration(
        userId,
        {
          prompt: effectivePrompt,
          requiredCapabilities: Array.isArray(body.requiredCapabilities)
            ? body.requiredCapabilities.filter(
                (c): c is CapabilityName => typeof c === 'string'
              )
            : undefined,
          minContextTokens:
            typeof body.minContextTokens === 'number'
              ? body.minContextTokens
              : undefined,
          supervisorPrimaryKey:
            typeof body.supervisorPrimaryKey === 'string'
              ? body.supervisorPrimaryKey
              : undefined,
          supervisorBackupKeys: Array.isArray(body.supervisorBackupKeys)
            ? body.supervisorBackupKeys.filter(
                (k): k is string => typeof k === 'string'
              )
            : undefined,
          workerPoolKeys: Array.isArray(body.workerPoolKeys)
            ? body.workerPoolKeys.filter(
                (k): k is string => typeof k === 'string'
              )
            : undefined,
          proposerCount:
            typeof body.proposerCount === 'number'
              ? body.proposerCount
              : undefined,
          maxConcurrency:
            typeof body.maxConcurrency === 'number'
              ? body.maxConcurrency
              : undefined,
          allowExtendedConcurrency: body.allowExtendedConcurrency === true,
          maxTotalTimeoutMs:
            typeof body.maxTotalTimeoutMs === 'number'
              ? body.maxTotalTimeoutMs
              : undefined,
          maxRetriesPerStep:
            typeof body.maxRetriesPerStep === 'number'
              ? body.maxRetriesPerStep
              : undefined,
          workerTimeoutMs:
            typeof body.workerTimeoutMs === 'number'
              ? body.workerTimeoutMs
              : undefined,
          includeJudge:
            typeof body.includeJudge === 'boolean'
              ? body.includeJudge
              : undefined,
          includeSynthesis: body.includeSynthesis !== false,
          executionId,
          ...(validatedImages.length > 0 ? { images: validatedImages } : {}),
          allowExternalMedia: body.allowExternalMedia === true,
          ...(sessionCtx.historyMessages
            ? { historyMessages: sessionCtx.historyMessages }
            : {}),
          ...(sessionCtx.documentContextText
            ? { documentContextText: sessionCtx.documentContextText }
            : {}),
          ...(sessionCtx.workspaceContext
            ? { workspaceContext: sessionCtx.workspaceContext }
            : {}),
        },
        body.mockExecution === true
          ? undefined
          : { invoker: createAuthorizedSupervisorInvoker(userId) }
      );
    } catch (execErr) {
      const msg = execErr instanceof Error ? execErr.message : String(execErr);
      defaultUnifiedOrchestrator.ensureTerminal(executionId, 'FAILED', {
        phase: 'failed',
        message: msg,
        errorMessage: msg,
        terminalReason: 'execution_error',
        latencyMs: Math.max(0, Date.now() - startedAt),
      });
      throw execErr;
    }

    const terminalState =
      record.status === 'cancelled'
        ? 'CANCELLED'
        : record.status === 'failed'
          ? record.stoppingReason?.toLowerCase().includes('timeout')
            ? 'TIMED_OUT'
            : record.stoppingReason?.toLowerCase().includes('no eligible')
              ? 'NO_ELIGIBLE_MODEL'
              : 'FAILED'
          : 'COMPLETED';
    defaultUnifiedOrchestrator.ensureTerminal(executionId, terminalState, {
      phase: terminalState.toLowerCase(),
      message: record.stoppingReason || `Execution ${record.status}.`,
      selectedDeploymentKey: record.supervisorPrimaryKey ?? null,
      actualDeploymentKey:
        record.supervisorActualKey ?? record.supervisorPrimaryKey ?? null,
      fallbackOccurred: record.supervisorBackupActivated === true,
      terminalReason: record.stoppingReason ?? record.status,
      ...(record.error ? { errorMessage: record.error } : {}),
      latencyMs: Math.max(0, Date.now() - startedAt),
    });

    if (record.workspace?.workTaskId) {
      const freshTask = await workTaskService
        .getTaskDetail(record.workspace.workTaskId, userId)
        .catch(() => null);
      if (freshTask) {
        record.workspace = {
          workTaskId: freshTask.id,
          ...(freshTask.previewUrl ? { previewUrl: freshTask.previewUrl } : {}),
          ...(freshTask.previewStatus
            ? { previewStatus: freshTask.previewStatus }
            : {}),
        };
      }
    }

    const sessionMessage = await finalizeSessionOrchestrationMessage({
      sessionId: sessionCtx.sessionId,
      sessionModel: sessionCtx.sessionModel,
      assistantMessageId: sessionCtx.assistantMessageId,
      userId,
      modeLabel: 'fusion',
      record,
      ragSources: sessionCtx.ragSources,
    });

    res.status(201).json({
      success: true,
      data: {
        ...record,
        ...(sessionMessage ? { sessionMessage } : {}),
        ...(sessionCtx.userMessage
          ? { userMessage: sessionCtx.userMessage }
          : {}),
      },
    });
  } catch (error) {
    handleFusionError(res, error, 'Failed to execute Fusion orchestration');
  }
});

router.get('/supervisor/executions', (req: AuthenticatedRequest, res) => {
  try {
    const items = defaultSupervisorService.listExecutions(actorId(req));
    res.json({ success: true, data: items });
  } catch (error) {
    handleFusionError(res, error, 'Failed to list supervisor executions');
  }
});

router.get(
  '/supervisor/executions/:executionId',
  (req: AuthenticatedRequest, res) => {
    try {
      const record = defaultSupervisorService.getExecution(
        actorId(req),
        param(req.params.executionId)
      );
      if (!record) {
        res
          .status(404)
          .json({ success: false, error: 'Supervisor execution not found' });
        return;
      }
      res.json({ success: true, data: record });
    } catch (error) {
      handleFusionError(res, error, 'Failed to load supervisor execution');
    }
  }
);

router.post(
  '/supervisor/executions/:executionId/cancel',
  (req: AuthenticatedRequest, res) => {
    try {
      const userId = actorId(req);
      const executionId = param(req.params.executionId);
      const result = defaultSupervisorService.cancelExecution(
        userId,
        executionId
      );
      defaultUnifiedOrchestrator.cancel(userId, executionId);
      res.json({ success: true, data: result });
    } catch (error) {
      handleFusionError(res, error, 'Failed to cancel supervisor execution');
    }
  }
);

router.get(
  '/executions/:executionId/stream',
  (req: AuthenticatedRequest, res) => {
    if (process.env.ORCHESTRATOR_UNIFIED_STREAM === 'false') {
      res.status(404).json({
        success: false,
        error: 'Unified SSE streaming is disabled by feature flag',
      });
      return;
    }

    const userId = actorId(req);
    const executionId = param(req.params.executionId);
    const existingLifecycle = defaultUnifiedOrchestrator.get(
      userId,
      executionId
    );
    const existingSupervisor = defaultSupervisorService.getExecution(
      userId,
      executionId
    );
    // Pre-registration subscriptions are allowed briefly while the concurrent
    // execute POST initializes; every emitted lifecycle event and snapshot is
    // strictly gated on `userId` ownership.
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    let closed = false;
    const writeEvent = (eventName: string, data: unknown) => {
      if (closed || res.writableEnded) return;
      res.write(`event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    const cleanupAndEnd = () => {
      if (closed) return;
      closed = true;
      clearInterval(snapshotTimer);
      clearInterval(heartbeatTimer);
      unsubscribe();
      if (!res.writableEnded) {
        res.end();
      }
    };

    const unsubscribe = defaultUnifiedOrchestrator.subscribe(
      executionId,
      (event, snapshot) => {
        if (snapshot.userId !== userId) return;
        writeEvent('lifecycle', { event, state: snapshot.state });
        const sup = defaultSupervisorService.getExecution(userId, executionId);
        if (sup) {
          writeEvent('snapshot', sup);
        }
        if (isTerminalLifecycleState(snapshot.state)) {
          writeEvent('done', { state: snapshot.state, executionId });
          cleanupAndEnd();
        }
      }
    );

    const snapshotTimer = setInterval(() => {
      const sup = defaultSupervisorService.getExecution(userId, executionId);
      if (sup) {
        writeEvent('snapshot', sup);
        if (
          sup.status === 'completed' ||
          sup.status === 'partial_completed' ||
          sup.status === 'failed' ||
          sup.status === 'cancelled'
        ) {
          writeEvent('done', { status: sup.status, executionId });
          cleanupAndEnd();
        }
      }
    }, 500);

    const heartbeatTimer = setInterval(() => {
      if (!closed && !res.writableEnded) {
        res.write(': keepalive\n\n');
      }
    }, 15_000);

    if (existingLifecycle) {
      writeEvent('lifecycle', {
        event: existingLifecycle.events[existingLifecycle.events.length - 1],
        state: existingLifecycle.state,
      });
    }
    if (existingSupervisor) {
      writeEvent('snapshot', existingSupervisor);
      if (
        existingSupervisor.status === 'completed' ||
        existingSupervisor.status === 'partial_completed' ||
        existingSupervisor.status === 'failed' ||
        existingSupervisor.status === 'cancelled'
      ) {
        writeEvent('done', { status: existingSupervisor.status, executionId });
        cleanupAndEnd();
        return;
      }
    }

    req.on('close', cleanupAndEnd);
    req.on('error', cleanupAndEnd);
  }
);

router.post(
  '/executions/:executionId/cancel',
  (req: AuthenticatedRequest, res) => {
    try {
      const userId = actorId(req);
      const executionId = param(req.params.executionId);
      const supResult = defaultSupervisorService.cancelExecution(
        userId,
        executionId
      );
      const lifecycleCancelled = defaultUnifiedOrchestrator.cancel(
        userId,
        executionId
      );
      res.json({
        success: true,
        data: {
          ...supResult,
          cancelled: supResult.cancelled || lifecycleCancelled,
        },
      });
    } catch (error) {
      handleFusionError(res, error, 'Failed to cancel execution');
    }
  }
);

router.get('/workspace/toolchains', async (req: AuthenticatedRequest, res) => {
  try {
    actorId(req);
    const forceRefresh = req.query.refresh === 'true';
    const report = await probeWorkRuntimeToolchains({ forceRefresh });
    const matrix = buildLanguageReadinessMatrix(report);
    res.json({
      success: true,
      data: {
        ...report,
        languages: matrix,
      },
    });
  } catch (error) {
    handleFusionError(res, error, 'Failed to probe workspace toolchains');
  }
});

export default router;
