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

/**
 * The Decisions API: list the decision models a user can reach and ask one
 * of them typed questions. The access mode is read on every request and the
 * admin toggle lives under /access.
 */

import express, { Response } from 'express';
import rateLimit from '../middleware/sharedRateLimit.js';
import {
  authenticate,
  requireAdmin,
  type AuthenticatedRequest,
} from '../middleware/auth.js';
import {
  decisionAccessModeLockedByEnv,
  getDecisionAccessMode,
  isDecisionAccessMode,
  setDecisionAccessMode,
  userIdCanUseDecisionModels,
} from '../services/decisionAccessService.js';
import {
  DecisionAccessError,
  DecisionModelNotFoundError,
  getDecisionService,
} from '../services/decisionService.js';
import { recordAuditEvent } from '../services/securityAuditService.js';
import {
  DecisionProviderError,
  DecisionValidationError,
  parseDecisionInput,
} from '../utils/decisionProtocol.js';
import { getErrorMessage } from '../types/index.js';
import { isProviderRequestCancelled } from '../utils/providerFetch.js';
import { createLogger } from '../utils/logger.js';
import chatService from '../services/chatService.js';
import pluginService from '../services/pluginService.js';
import { PluginCapabilityRegistryService } from '../services/pluginCapabilityRegistryService.js';
import {
  DecisionRoutingService,
  ModelCapabilityIntelligenceService,
  type CapabilityName,
  type DecisionRoutingMode,
  type ProviderErrorCategory,
  type TaskCategory,
} from '../services/gateway/index.js';

const logger = createLogger('routes:decisions');
const router = express.Router();

const gatewayIntelligence = new ModelCapabilityIntelligenceService();
const gatewayRoutingService = new DecisionRoutingService(gatewayIntelligence);
const gatewayCapabilityRegistry = new PluginCapabilityRegistryService({
  getAllPlugins: userId => pluginService.getAllPlugins(userId),
  getApiKey: (plugin, userId) => pluginService.getApiKey(plugin, userId),
  intelligence: gatewayIntelligence,
});
const VALID_ROUTING_MODES = new Set<DecisionRoutingMode>([
  'manual',
  'recommended',
  'automatic',
]);

router.use(
  rateLimit({
    keyPrefix: 'decisions',
    windowMs: 60_000,
    max: 120,
    standardHeaders: true,
    legacyHeaders: false,
  }),
  authenticate
);

router.get('/access', async (req: AuthenticatedRequest, res: Response) => {
  res.json({
    success: true,
    data: {
      mode: await getDecisionAccessMode(),
      lockedByEnv: decisionAccessModeLockedByEnv(),
      allowed: await userIdCanUseDecisionModels(req.user?.userId),
    },
  });
});

router.put(
  '/access',
  requireAdmin,
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    if (decisionAccessModeLockedByEnv()) {
      res.status(409).json({
        success: false,
        error: 'An environment variable pins this setting',
      });
      return;
    }
    const mode = (req.body as { mode?: unknown })?.mode;
    if (!isDecisionAccessMode(mode)) {
      res.status(400).json({
        success: false,
        error: 'mode must be "admins" or "all-users".',
      });
      return;
    }
    await setDecisionAccessMode(mode);
    recordAuditEvent({
      actorUserId: req.user?.userId,
      action: 'decision-access.mode.update',
      targetType: 'feature',
      targetId: 'decision-models',
      result: 'success',
      details: { mode },
    });
    res.json({ success: true, data: { mode } });
  }
);

router.get(
  '/models',
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const userId = req.user?.userId;
      const allowed = await userIdCanUseDecisionModels(userId);
      const models = await (await getDecisionService()).listModels(userId);
      // The list is returned either way so the pickers can tell a decision
      // model apart from a chat model; `allowed` says whether it can run.
      res.json({ success: true, data: { allowed, models } });
    } catch (error) {
      logger.error('Failed to list decision models:', error);
      res.status(500).json({
        success: false,
        error: getErrorMessage(error, 'Failed to list decision models'),
      });
    }
  }
);

router.post(
  '/',
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    const controller = new AbortController();
    res.on('close', () => {
      if (!res.writableEnded) controller.abort();
    });
    try {
      const body = (req.body ?? {}) as Record<string, unknown>;
      if (typeof body.model !== 'string' || !body.model.trim()) {
        throw new DecisionValidationError('model is required.');
      }
      const providerType =
        body.providerType === 'ollama' || body.providerType === 'plugin'
          ? body.providerType
          : undefined;
      const providerId =
        typeof body.providerId === 'string' && body.providerId.trim()
          ? body.providerId.trim()
          : undefined;
      const input = parseDecisionInput(body);
      const outcome = await (
        await getDecisionService()
      ).decide(
        req.user?.userId || 'default',
        { model: body.model.trim(), providerType, providerId, input },
        controller.signal
      );
      res.json({ success: true, data: outcome });
    } catch (error) {
      if (controller.signal.aborted || isProviderRequestCancelled(error)) {
        return;
      }
      if (error instanceof DecisionAccessError) {
        res.status(403).json({ success: false, error: error.message });
        return;
      }
      if (error instanceof DecisionModelNotFoundError) {
        res.status(404).json({ success: false, error: error.message });
        return;
      }
      if (error instanceof DecisionValidationError) {
        res.status(400).json({ success: false, error: error.message });
        return;
      }
      if (error instanceof DecisionProviderError) {
        res.status(502).json({
          success: false,
          error: error.message,
          ...(error.status ? { providerStatus: error.status } : {}),
        });
        return;
      }
      logger.error('Decision request failed:', error);
      res.status(500).json({
        success: false,
        error: getErrorMessage(error, 'The decision request failed'),
      });
    }
  }
);

router.get(
  '/capabilities',
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const providerId =
        typeof req.query.providerId === 'string' && req.query.providerId.trim()
          ? req.query.providerId.trim()
          : undefined;
      const records =
        await gatewayCapabilityRegistry.getModelCapabilityRecords(
          req.user?.userId,
          providerId
        );
      res.json({
        success: true,
        data: { records, total: records.length },
      });
    } catch (error) {
      logger.error('Failed to list model capabilities:', error);
      res.status(500).json({
        success: false,
        error: getErrorMessage(error, 'Failed to list model capabilities'),
      });
    }
  }
);

router.post(
  '/route',
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const userId = req.user?.userId || 'default';
      const body = (req.body ?? {}) as Record<string, unknown>;
      const sessionId =
        typeof body.sessionId === 'string' && body.sessionId.trim()
          ? body.sessionId.trim()
          : undefined;
      if (sessionId) {
        const session = await chatService.getSession(sessionId, userId);
        if (!session) {
          res.status(404).json({
            success: false,
            error: 'Session not found',
          });
          return;
        }
      }
      const rawMode =
        typeof body.mode === 'string' ? body.mode : 'recommended';
      if (!VALID_ROUTING_MODES.has(rawMode as DecisionRoutingMode)) {
        res.status(400).json({
          success: false,
          error: 'mode must be "manual", "recommended", or "automatic".',
        });
        return;
      }
      await gatewayCapabilityRegistry.getModelCapabilityRecords(userId);
      const outcome = await gatewayRoutingService.route({
        mode: rawMode as DecisionRoutingMode,
        selectedModelKey:
          typeof body.selectedModelKey === 'string'
            ? body.selectedModelKey
            : undefined,
        taskCategory:
          typeof body.taskCategory === 'string'
            ? (body.taskCategory as TaskCategory)
            : undefined,
        requiredCapabilities: Array.isArray(body.requiredCapabilities)
          ? (body.requiredCapabilities.filter(
              (c): c is CapabilityName => typeof c === 'string'
            ))
          : undefined,
        preferredProviders: Array.isArray(body.preferredProviders)
          ? body.preferredProviders.filter(
              (p): p is string => typeof p === 'string'
            )
          : undefined,
        useDecisionModel: body.useDecisionModel === true,
        promptSummary:
          typeof body.promptSummary === 'string'
            ? body.promptSummary
            : undefined,
      });
      res.json({ success: true, data: outcome });
    } catch (error) {
      logger.error('Routing decision failed:', error);
      res.status(500).json({
        success: false,
        error: getErrorMessage(error, 'Failed to compute routing decision'),
      });
    }
  }
);

router.post(
  '/route/fallback',
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const failedModelKey =
        typeof body.failedModelKey === 'string'
          ? body.failedModelKey.trim()
          : '';
      if (!failedModelKey) {
        res.status(400).json({
          success: false,
          error: 'failedModelKey is required.',
        });
        return;
      }
      const rawMode = typeof body.mode === 'string' ? body.mode : 'automatic';
      if (!VALID_ROUTING_MODES.has(rawMode as DecisionRoutingMode)) {
        res.status(400).json({
          success: false,
          error: 'mode must be "manual", "recommended", or "automatic".',
        });
        return;
      }
      const result = await gatewayRoutingService.evaluateFallback({
        mode: rawMode as DecisionRoutingMode,
        failedModelKey,
        errorCategory: (typeof body.errorCategory === 'string'
          ? body.errorCategory
          : 'unknown') as ProviderErrorCategory,
        retryable:
          typeof body.retryable === 'boolean' ? body.retryable : undefined,
        partialOutputDelivered: body.partialOutputDelivered === true,
        taskCategory:
          typeof body.taskCategory === 'string'
            ? (body.taskCategory as TaskCategory)
            : undefined,
        requiredCapabilities: Array.isArray(body.requiredCapabilities)
          ? (body.requiredCapabilities.filter(
              (c): c is CapabilityName => typeof c === 'string'
            ))
          : undefined,
        preferredProviders: Array.isArray(body.preferredProviders)
          ? body.preferredProviders.filter(
              (p): p is string => typeof p === 'string'
            )
          : undefined,
      });
      res.json({ success: true, data: result });
    } catch (error) {
      logger.error('Fallback evaluation failed:', error);
      res.status(500).json({
        success: false,
        error: getErrorMessage(error, 'Failed to evaluate fallback'),
      });
    }
  }
);

export default router;
