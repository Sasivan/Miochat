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
import rateLimit from '../middleware/sharedRateLimit.js';
import { authenticate, type AuthenticatedRequest } from '../middleware/auth.js';
import {
  ALL_DECISION_ROUTING_MODES,
  ALL_TASK_CATEGORIES,
  defaultFusionService,
  FusionError,
  type CapabilityName,
  type DecisionRoutingMode,
  type PricingTierClassification,
  type TaskCategory,
} from '../services/gateway/index.js';
import { attachDefaultFusionBridge } from '../services/gateway/fusionBridge.js';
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
  logger.error(fallback, error);
  res.status(500).json({
    success: false,
    error: getErrorMessage(error, fallback),
  });
};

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
    const plan = defaultFusionService.planPrompt(prompt);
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

export default router;
