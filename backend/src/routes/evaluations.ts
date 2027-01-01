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
 * Evaluation platform (ADMIN-02): message feedback with topic tags and
 * rated snapshots, blind arena votes with an Elo leaderboard, and
 * reusable evaluation sets whose runs execute as durable jobs under the
 * caller's own identity and provider credentials.
 */

import express from 'express';
import rateLimit from '../middleware/sharedRateLimit.js';
import {
  authenticate,
  requireAdmin,
  type AuthenticatedRequest,
} from '../middleware/auth.js';
import evaluationService from '../services/evaluationService.js';
import { budgetGuard } from '../middleware/index.js';
import { randomUUID } from 'crypto';
import { getDurableJobRuntime } from '../platform/jobs/durableJobRuntime.js';
import {
  EVAL_RUN_JOB_TYPE,
  EVAL_RUN_IDEMPOTENCY_SCOPE,
} from '../platform/jobs/domainJobContracts.js';
import { createLogger } from '../utils/logger.js';
import {
  buildOfflineEvalRunSummary,
  compareEvaluationRuns,
  DEFAULT_BENCHMARK_CASES,
  defaultQualityIntelligenceService,
  detectPromptfooCli,
  listOfflineEvalCasesByCategory,
  LocalBenchmarkStore,
  MAX_EXPLORATION_RATE,
  OFFLINE_EVAL_DATASET_VERSION,
  QUALITY_CATEGORIES,
  runEvaluationHarness,
  S3C_TEST_SET_VERSION,
  type EvaluationRunConfig,
  type OfflineDatasetProvenance,
  type QualityTaskCategory,
} from '../services/gateway/index.js';

const logger = createLogger('routes:evaluations');
const router = express.Router();
const localBenchmarkStore = new LocalBenchmarkStore();

const evaluationsRateLimiter = rateLimit({
  keyPrefix: 'evaluations',
  windowMs: 60_000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
});

router.use(evaluationsRateLimiter, authenticate);

const userId = (req: AuthenticatedRequest): string => {
  if (!req.user) throw new Error('Authenticated user context is required');
  return req.user.userId;
};

const param = (value: string | string[]): string =>
  Array.isArray(value) ? value[0] : value;

const fail = (
  res: express.Response,
  error: unknown,
  fallback: string
): void => {
  const message = error instanceof Error ? error.message : fallback;
  const status = /not found/i.test(message)
    ? 404
    : /required|must be|Unknown|up to|At most|At least/i.test(message)
      ? 400
      : 500;
  if (status === 500) logger.error(fallback, error);
  res.status(status).json({ success: false, message });
};

// ------------------------------------------------------------------ feedback

router.post('/feedback', async (req: AuthenticatedRequest, res) => {
  try {
    const feedback = await evaluationService.upsertFeedback(
      userId(req),
      req.body ?? {}
    );
    res.status(201).json({ success: true, data: feedback });
  } catch (error) {
    fail(res, error, 'Failed to save feedback');
  }
});

router.delete(
  '/feedback/:messageId',
  async (req: AuthenticatedRequest, res) => {
    try {
      const removed = await evaluationService.deleteFeedback(
        userId(req),
        param(req.params.messageId)
      );
      if (!removed) {
        res.status(404).json({ success: false, message: 'Feedback not found' });
        return;
      }
      res.status(204).send();
    } catch (error) {
      fail(res, error, 'Failed to delete feedback');
    }
  }
);

router.get('/feedback', async (req: AuthenticatedRequest, res) => {
  try {
    res.json({
      success: true,
      data: await evaluationService.listFeedback({ userId: userId(req) }),
    });
  } catch (error) {
    fail(res, error, 'Failed to list feedback');
  }
});

/** Instance-wide feedback dataset for administrators. */
router.get('/feedback/all', requireAdmin, async (_req, res) => {
  try {
    res.json({
      success: true,
      data: await evaluationService.listFeedback(),
    });
  } catch (error) {
    fail(res, error, 'Failed to list feedback');
  }
});

// --------------------------------------------------------------------- arena

router.post('/arena/votes', async (req: AuthenticatedRequest, res) => {
  try {
    const recorded = await evaluationService.recordArenaVote(
      userId(req),
      req.body ?? {}
    );
    if (!recorded) {
      res.status(409).json({
        success: false,
        message: 'You already voted on this comparison',
      });
      return;
    }
    res.status(201).json({ success: true, data: { recorded: true } });
  } catch (error) {
    fail(res, error, 'Failed to record the vote');
  }
});

/**
 * Blind arena match: generate the same prompt against two models under the
 * caller\'s credentials and return the candidates in randomized order. The
 * client withholds model identities until the vote lands.
 */
router.post(
  '/arena/matches',
  budgetGuard,
  async (req: AuthenticatedRequest, res) => {
    try {
      const actor = userId(req);
      const { prompt, modelA, modelB, providerIdA, providerIdB } = (req.body ??
        {}) as Record<string, unknown>;
      if (
        typeof prompt !== 'string' ||
        !prompt.trim() ||
        prompt.length > 8000 ||
        typeof modelA !== 'string' ||
        typeof modelB !== 'string' ||
        !modelA.trim() ||
        !modelB.trim()
      ) {
        res.status(400).json({
          success: false,
          message: 'prompt, modelA, and modelB are required',
        });
        return;
      }
      if (modelA === modelB) {
        res.status(400).json({
          success: false,
          message: 'Pick two different models',
        });
        return;
      }
      const { default: chatGenerationService } =
        await import('../services/chatGenerationService.js');
      const compareGroup = randomUUID();
      const now = Date.now();
      const generate = async (model: string, providerId: unknown) => {
        const target = await chatGenerationService.prepareGenerationTarget(
          model,
          actor,
          {},
          typeof providerId === 'string' && providerId
            ? ({ providerType: 'plugin', providerId } as never)
            : undefined
        );
        const messages = [
          {
            id: `${compareGroup}-${model}`,
            role: 'user' as const,
            content: prompt.trim(),
            timestamp: now,
          },
        ];
        const result = await chatGenerationService.executeNonStreaming({
          target,
          ollamaMessages: messages.map(message => ({
            role: message.role,
            content: message.content,
          })),
          pluginMessages: messages,
          userId: actor,
        });
        return result.assistantContent;
      };
      const [outputA, outputB] = await Promise.all([
        generate(modelA, providerIdA),
        generate(modelB, providerIdB),
      ]);
      const candidates = [
        { key: 'a' as const, model: modelA.trim(), output: outputA },
        { key: 'b' as const, model: modelB.trim(), output: outputB },
      ];
      if (Math.random() < 0.5) candidates.reverse();
      res.json({ success: true, data: { compareGroup, candidates } });
    } catch (error) {
      fail(res, error, 'Failed to run the arena match');
    }
  }
);

router.get('/arena/leaderboard', async (_req, res) => {
  try {
    res.json({
      success: true,
      data: await evaluationService.arenaLeaderboard(),
    });
  } catch (error) {
    fail(res, error, 'Failed to compute the leaderboard');
  }
});

// ----------------------------------------------------------------- eval sets

router.get('/sets', async (req: AuthenticatedRequest, res) => {
  try {
    res.json({
      success: true,
      data: await evaluationService.listEvalSets(userId(req)),
    });
  } catch (error) {
    fail(res, error, 'Failed to list evaluation sets');
  }
});

router.post('/sets', async (req: AuthenticatedRequest, res) => {
  try {
    res.status(201).json({
      success: true,
      data: await evaluationService.saveEvalSet(userId(req), req.body ?? {}),
    });
  } catch (error) {
    fail(res, error, 'Failed to save the evaluation set');
  }
});

router.put('/sets/:setId', async (req: AuthenticatedRequest, res) => {
  try {
    res.json({
      success: true,
      data: await evaluationService.saveEvalSet(userId(req), {
        ...(req.body ?? {}),
        id: param(req.params.setId),
      }),
    });
  } catch (error) {
    fail(res, error, 'Failed to save the evaluation set');
  }
});

router.delete('/sets/:setId', async (req: AuthenticatedRequest, res) => {
  try {
    const removed = await evaluationService.deleteEvalSet(
      param(req.params.setId),
      userId(req)
    );
    if (!removed) {
      res
        .status(404)
        .json({ success: false, message: 'Evaluation set not found' });
      return;
    }
    res.status(204).send();
  } catch (error) {
    fail(res, error, 'Failed to delete the evaluation set');
  }
});

// ----------------------------------------------------------------- eval runs

router.get('/runs', async (req: AuthenticatedRequest, res) => {
  try {
    const setId =
      typeof req.query.setId === 'string' ? req.query.setId : undefined;
    res.json({
      success: true,
      data: await evaluationService.listRuns(userId(req), setId),
    });
  } catch (error) {
    fail(res, error, 'Failed to list evaluation runs');
  }
});

router.post('/runs', async (req: AuthenticatedRequest, res) => {
  try {
    const actor = userId(req);
    const run = await evaluationService.createRunRecord(actor, req.body ?? {});
    try {
      await getDurableJobRuntime().service.enqueue({
        jobType: EVAL_RUN_JOB_TYPE,
        actorUserId: actor,
        idempotencyScope: EVAL_RUN_IDEMPOTENCY_SCOPE,
        idempotencyKey: run.id,
        payload: { mode: 'encrypted', value: { runId: run.id } },
        maxAttempts: 2,
      });
    } catch (error) {
      await evaluationService.updateRunStatus(run.id, actor, 'failed', {
        error: 'The evaluation job could not be queued',
      });
      throw error;
    }
    res.status(202).json({
      success: true,
      data: await evaluationService.getRun(run.id, actor),
    });
  } catch (error) {
    fail(res, error, 'Failed to start the evaluation run');
  }
});

router.get('/runs/:runId', async (req: AuthenticatedRequest, res) => {
  try {
    const run = await evaluationService.getRun(
      param(req.params.runId),
      userId(req)
    );
    if (!run) {
      res
        .status(404)
        .json({ success: false, message: 'Evaluation run not found' });
      return;
    }
    res.json({ success: true, data: run });
  } catch (error) {
    fail(res, error, 'Failed to load the evaluation run');
  }
});

router.post('/runs/:runId/cancel', async (req: AuthenticatedRequest, res) => {
  try {
    const actor = userId(req);
    const run = await evaluationService.getRun(param(req.params.runId), actor);
    if (!run) {
      res
        .status(404)
        .json({ success: false, message: 'Evaluation run not found' });
      return;
    }
    const service = getDurableJobRuntime().service;
    const job = await service.getByIdempotency(
      actor,
      EVAL_RUN_IDEMPOTENCY_SCOPE,
      run.id
    );
    if (job) await service.cancel(job.id, actor, 'user-requested');
    res.json({ success: true, data: { cancelled: true } });
  } catch (error) {
    fail(res, error, 'Failed to cancel the evaluation run');
  }
});

router.get('/runs/:runId/export', async (req: AuthenticatedRequest, res) => {
  try {
    const run = await evaluationService.getRun(
      param(req.params.runId),
      userId(req)
    );
    if (!run) {
      res
        .status(404)
        .json({ success: false, message: 'Evaluation run not found' });
      return;
    }
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="eval-run-${run.id}.json"`
    );
    res.send(JSON.stringify(run, null, 2));
  } catch (error) {
    fail(res, error, 'Failed to export the evaluation run');
  }
});

// ---------------------------------------------------------- S3C harness API

router.get('/harness/cli', async (_req, res) => {
  try {
    const cli = await detectPromptfooCli();
    res.json({ success: true, data: cli });
  } catch (error) {
    fail(res, error, 'Failed to inspect Promptfoo CLI availability');
  }
});

router.get('/harness/fixtures', async (_req, res) => {
  const qualityCases = DEFAULT_BENCHMARK_CASES.length;
  const routingCases = 4;
  const fallbackCases = 8;
  res.json({
    success: true,
    data: {
      testSetVersion: S3C_TEST_SET_VERSION,
      qualityCases,
      routingCases,
      fallbackCases,
      totalCases: qualityCases + routingCases + fallbackCases,
    },
  });
});

router.post('/harness/run', async (req: AuthenticatedRequest, res) => {
  try {
    const actor = userId(req);
    const body = (req.body ?? {}) as Record<string, unknown>;
    const executionMode =
      typeof body.executionMode === 'string' ? body.executionMode : 'simulated';
    if (executionMode === 'live_provider') {
      res.status(400).json({
        success: false,
        message:
          'live_provider execution mode is disabled in this offline harness endpoint',
      });
      return;
    }
    if (executionMode !== 'simulated') {
      res.status(400).json({
        success: false,
        message: 'Unsupported executionMode; expected "simulated"',
      });
      return;
    }
    const rawConfig =
      body.config && typeof body.config === 'object'
        ? (body.config as Partial<EvaluationRunConfig>)
        : undefined;
    const record = await runEvaluationHarness({
      userId: actor,
      providerId:
        typeof body.providerId === 'string' ? body.providerId : undefined,
      modelId: typeof body.modelId === 'string' ? body.modelId : undefined,
      executionMode: 'simulated',
      config: rawConfig,
    });
    const saved = await localBenchmarkStore.saveRun(actor, record);
    res.status(201).json({ success: true, data: saved });
  } catch (error) {
    fail(res, error, 'Failed to execute evaluation harness run');
  }
});

router.get('/harness/runs', async (req: AuthenticatedRequest, res) => {
  try {
    res.json({
      success: true,
      data: await localBenchmarkStore.listRuns(userId(req)),
    });
  } catch (error) {
    fail(res, error, 'Failed to list harness runs');
  }
});

router.get('/harness/runs/:runId', async (req: AuthenticatedRequest, res) => {
  try {
    const run = await localBenchmarkStore.getRun(
      userId(req),
      param(req.params.runId)
    );
    if (!run) {
      res
        .status(404)
        .json({ success: false, message: 'Harness run not found' });
      return;
    }
    res.json({ success: true, data: run });
  } catch (error) {
    fail(res, error, 'Failed to load harness run');
  }
});

router.get('/harness/baselines', async (req: AuthenticatedRequest, res) => {
  try {
    res.json({
      success: true,
      data: await localBenchmarkStore.listBaselines(userId(req)),
    });
  } catch (error) {
    fail(res, error, 'Failed to list harness baselines');
  }
});

router.put(
  '/harness/baselines/:baselineKey',
  async (req: AuthenticatedRequest, res) => {
    try {
      const actor = userId(req);
      const runId =
        typeof req.body?.runId === 'string' ? req.body.runId.trim() : '';
      if (!runId) {
        res.status(400).json({
          success: false,
          message: 'runId is required',
        });
        return;
      }
      const baseline = await localBenchmarkStore.setBaseline(
        actor,
        param(req.params.baselineKey),
        runId
      );
      res.json({ success: true, data: baseline });
    } catch (error) {
      fail(res, error, 'Failed to update harness baseline');
    }
  }
);

router.post('/harness/compare', async (req: AuthenticatedRequest, res) => {
  try {
    const actor = userId(req);
    const body = (req.body ?? {}) as Record<string, unknown>;
    const baselineRunId =
      typeof body.baselineRunId === 'string' ? body.baselineRunId.trim() : '';
    const candidateRunId =
      typeof body.candidateRunId === 'string' ? body.candidateRunId.trim() : '';
    if (!baselineRunId || !candidateRunId) {
      res.status(400).json({
        success: false,
        message: 'baselineRunId and candidateRunId are required',
      });
      return;
    }
    const [baseline, candidate] = await Promise.all([
      localBenchmarkStore.getRun(actor, baselineRunId),
      localBenchmarkStore.getRun(actor, candidateRunId),
    ]);
    if (!baseline || !candidate) {
      res.status(404).json({
        success: false,
        message: 'Harness run not found',
      });
      return;
    }
    res.json({
      success: true,
      data: compareEvaluationRuns(baseline, candidate),
    });
  } catch (error) {
    fail(res, error, 'Failed to compare harness runs');
  }
});

// ------------------------------------- Stage 2 Prompt 2 quality & datasets

router.get('/quality/aggregates', (req: AuthenticatedRequest, res) => {
  try {
    userId(req);
    const deploymentKey =
      typeof req.query.deploymentKey === 'string' &&
      req.query.deploymentKey.trim()
        ? req.query.deploymentKey.trim()
        : undefined;
    const rawCat =
      typeof req.query.category === 'string'
        ? req.query.category.trim().toLowerCase()
        : '';
    const category = QUALITY_CATEGORIES.includes(rawCat as QualityTaskCategory)
      ? (rawCat as QualityTaskCategory)
      : undefined;
    const data = defaultQualityIntelligenceService.getAggregates({
      deploymentKey,
      category,
    });
    res.json({ success: true, data });
  } catch (error) {
    fail(res, error, 'Failed to load quality aggregates');
  }
});

router.get('/quality/exploration', (req: AuthenticatedRequest, res) => {
  try {
    const data = defaultQualityIntelligenceService.getExplorationSettings(
      userId(req)
    );
    res.json({
      success: true,
      data: {
        ...data,
        maxRate: MAX_EXPLORATION_RATE,
      },
    });
  } catch (error) {
    fail(res, error, 'Failed to load exploration settings');
  }
});

router.put('/quality/exploration', (req: AuthenticatedRequest, res) => {
  try {
    const actor = userId(req);
    const body = (req.body ?? {}) as Record<string, unknown>;
    const patch: {
      enabled?: boolean;
      rate?: number;
      allowCategories?: QualityTaskCategory[];
    } = {};
    if (typeof body.enabled === 'boolean') {
      patch.enabled = body.enabled;
    }
    if (typeof body.rate === 'number' && Number.isFinite(body.rate)) {
      patch.rate = Math.max(0, Math.min(MAX_EXPLORATION_RATE, body.rate));
    }
    if (Array.isArray(body.allowCategories)) {
      patch.allowCategories = body.allowCategories
        .filter((c): c is string => typeof c === 'string')
        .map(c => c.trim().toLowerCase())
        .filter((c): c is QualityTaskCategory =>
          QUALITY_CATEGORIES.includes(c as QualityTaskCategory)
        );
    }
    const updated = defaultQualityIntelligenceService.updateExplorationSettings(
      actor,
      patch
    );
    res.json({
      success: true,
      data: {
        ...updated,
        maxRate: MAX_EXPLORATION_RATE,
      },
    });
  } catch (error) {
    fail(res, error, 'Failed to update exploration settings');
  }
});

router.get('/datasets/offline', (req: AuthenticatedRequest, res) => {
  try {
    userId(req);
    const rawCat =
      typeof req.query.category === 'string'
        ? req.query.category.trim().toLowerCase()
        : '';
    const category = QUALITY_CATEGORIES.includes(rawCat as QualityTaskCategory)
      ? (rawCat as QualityTaskCategory)
      : undefined;
    const rawProv =
      typeof req.query.provenance === 'string'
        ? req.query.provenance.trim().toLowerCase()
        : 'mocked';
    const provenance: OfflineDatasetProvenance =
      rawProv === 'local' || rawProv === 'live_provider' ? rawProv : 'mocked';
    res.json({
      success: true,
      data: {
        datasetVersion: OFFLINE_EVAL_DATASET_VERSION,
        summary: buildOfflineEvalRunSummary(provenance),
        cases: listOfflineEvalCasesByCategory(category),
      },
    });
  } catch (error) {
    fail(res, error, 'Failed to load offline evaluation datasets');
  }
});

export default router;
