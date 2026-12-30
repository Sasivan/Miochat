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
import { ApiResponse } from '../types/index.js';
import { authenticate, AuthenticatedRequest } from '../middleware/auth.js';
import { ResourcePolicyError } from '../utils/resourceLimits.js';
import {
  AuthorizationError,
  type AuthzActor,
} from '../services/authorizationService.js';
import {
  createCustomAgent,
  deleteCustomAgent,
  duplicateCustomAgent,
  getCustomAgent,
  listCustomAgents,
  toggleCustomAgent,
  updateCustomAgent,
  type CustomAgentInput,
} from '../services/customAgentService.js';
import {
  approveAgentRun,
  cancelAgentRun,
  getAgentRun,
  listAgentRuns,
  listAgentRunSteps,
  startAgentRun,
} from '../services/agentExecutionService.js';

const router = express.Router();
router.use(authenticate);

const userIdOf = (req: AuthenticatedRequest): string =>
  req.user?.userId || 'default';

const actorOf = (req: AuthenticatedRequest): AuthzActor => ({
  userId: userIdOf(req),
  role: req.user?.role,
  status: 'active',
});

function sendAgentError(
  res: express.Response,
  error: unknown,
  fallback: string
): void {
  if (error instanceof ResourcePolicyError) {
    res.status(error.statusCode).json({ success: false, error: error.message });
    return;
  }
  if (error instanceof AuthorizationError) {
    res.status(403).json({ success: false, error: error.message });
    return;
  }
  res.status(500).json({
    success: false,
    error: error instanceof Error ? error.message : fallback,
  } as ApiResponse);
}

const notFound = (res: express.Response, entity = 'Agent') => {
  res
    .status(404)
    .json({ success: false, error: `${entity} not found` } as ApiResponse);
};

router.get('/', async (req: AuthenticatedRequest, res) => {
  try {
    const agents = await listCustomAgents(userIdOf(req));
    res.json({ success: true, data: agents } as ApiResponse);
  } catch (error) {
    sendAgentError(res, error, 'Failed to list custom agents');
  }
});

router.post('/', async (req: AuthenticatedRequest, res) => {
  try {
    const agent = await createCustomAgent(
      userIdOf(req),
      (req.body ?? {}) as CustomAgentInput
    );
    res.status(201).json({ success: true, data: agent } as ApiResponse);
  } catch (error) {
    sendAgentError(res, error, 'Failed to create custom agent');
  }
});

// Literal /runs routes must precede /:id
router.get('/runs', async (req: AuthenticatedRequest, res) => {
  try {
    const agentId =
      typeof req.query.agentId === 'string' && req.query.agentId.trim()
        ? req.query.agentId.trim()
        : undefined;
    const runs = await listAgentRuns(userIdOf(req), agentId);
    res.json({ success: true, data: runs } as ApiResponse);
  } catch (error) {
    sendAgentError(res, error, 'Failed to list agent runs');
  }
});

router.get('/runs/:runId', async (req: AuthenticatedRequest, res) => {
  try {
    const userId = userIdOf(req);
    const runId = req.params.runId as string;
    const run = await getAgentRun(userId, runId);
    if (!run) return notFound(res, 'Agent run');
    const steps = (await listAgentRunSteps(userId, runId)) ?? [];
    res.json({ success: true, data: { run, steps } } as ApiResponse);
  } catch (error) {
    sendAgentError(res, error, 'Failed to read agent run');
  }
});

router.post('/runs/:runId/cancel', async (req: AuthenticatedRequest, res) => {
  try {
    const run = await cancelAgentRun(userIdOf(req), req.params.runId as string);
    if (!run) return notFound(res, 'Agent run');
    res.json({ success: true, data: run } as ApiResponse);
  } catch (error) {
    sendAgentError(res, error, 'Failed to cancel agent run');
  }
});

router.post('/runs/:runId/approve', async (req: AuthenticatedRequest, res) => {
  try {
    const body = (req.body ?? {}) as { approve?: unknown; scope?: unknown };
    if (typeof body.approve !== 'boolean') {
      res.status(400).json({
        success: false,
        error: 'An approve boolean is required',
      } as ApiResponse);
      return;
    }
    const scope =
      body.scope === 'session' || body.scope === 'always' ? body.scope : 'once';
    const actor = actorOf(req);
    const run = await approveAgentRun({
      actor,
      runId: req.params.runId as string,
      approve: body.approve,
      scope,
    });
    if (!run) return notFound(res, 'Agent run');
    const steps = (await listAgentRunSteps(actor.userId, run.id)) ?? [];
    res.json({ success: true, data: { run, steps } } as ApiResponse);
  } catch (error) {
    sendAgentError(res, error, 'Failed to resolve agent run approval');
  }
});

router.get('/:id', async (req: AuthenticatedRequest, res) => {
  try {
    const agent = await getCustomAgent(userIdOf(req), req.params.id as string);
    if (!agent) return notFound(res);
    res.json({ success: true, data: agent } as ApiResponse);
  } catch (error) {
    sendAgentError(res, error, 'Failed to read custom agent');
  }
});

router.put('/:id', async (req: AuthenticatedRequest, res) => {
  try {
    const agent = await updateCustomAgent(
      userIdOf(req),
      req.params.id as string,
      (req.body ?? {}) as CustomAgentInput
    );
    if (!agent) return notFound(res);
    res.json({ success: true, data: agent } as ApiResponse);
  } catch (error) {
    sendAgentError(res, error, 'Failed to update custom agent');
  }
});

router.delete('/:id', async (req: AuthenticatedRequest, res) => {
  try {
    const deleted = await deleteCustomAgent(
      userIdOf(req),
      req.params.id as string
    );
    if (!deleted) return notFound(res);
    res.json({ success: true, message: 'Agent deleted' } as ApiResponse);
  } catch (error) {
    sendAgentError(res, error, 'Failed to delete custom agent');
  }
});

router.post('/:id/toggle', async (req: AuthenticatedRequest, res) => {
  try {
    const body = (req.body ?? {}) as { enabled?: unknown };
    const agent = await toggleCustomAgent(
      userIdOf(req),
      req.params.id as string,
      body.enabled
    );
    if (!agent) return notFound(res);
    res.json({ success: true, data: agent } as ApiResponse);
  } catch (error) {
    sendAgentError(res, error, 'Failed to toggle custom agent');
  }
});

router.post('/:id/duplicate', async (req: AuthenticatedRequest, res) => {
  try {
    const copy = await duplicateCustomAgent(
      userIdOf(req),
      req.params.id as string
    );
    if (!copy) return notFound(res);
    res.status(201).json({ success: true, data: copy } as ApiResponse);
  } catch (error) {
    sendAgentError(res, error, 'Failed to duplicate custom agent');
  }
});

router.post('/:id/runs', async (req: AuthenticatedRequest, res) => {
  const actor = actorOf(req);
  const agentId = req.params.id as string;
  const body = (req.body ?? {}) as { prompt?: unknown; sessionId?: unknown };
  const sessionId =
    typeof body.sessionId === 'string' && body.sessionId.trim()
      ? body.sessionId.trim()
      : undefined;
  const wantsStream =
    req.query.stream === 'true' ||
    (req.headers.accept ?? '').includes('text/event-stream');

  if (!wantsStream) {
    try {
      const run = await startAgentRun({
        actor,
        agentId,
        prompt: body.prompt,
        ...(sessionId ? { sessionId } : {}),
      });
      if (!run) return notFound(res);
      const steps = (await listAgentRunSteps(actor.userId, run.id)) ?? [];
      res
        .status(201)
        .json({ success: true, data: { run, steps } } as ApiResponse);
    } catch (error) {
      sendAgentError(res, error, 'Failed to execute custom agent');
    }
    return;
  }

  let headersSent = false;
  const writeSse = (payload: unknown) => {
    if (!headersSent) {
      res.status(200);
      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('Connection', 'keep-alive');
      headersSent = true;
    }
    if (!res.writableEnded && !res.destroyed) {
      res.write(`data: ${JSON.stringify(payload)}\n\n`);
    }
  };

  try {
    const run = await startAgentRun({
      actor,
      agentId,
      prompt: body.prompt,
      ...(sessionId ? { sessionId } : {}),
      onEvent: event => writeSse(event),
    });
    if (!run) {
      if (!headersSent) return notFound(res);
      writeSse({ type: 'run_error', error: 'Agent not found' });
      res.end();
      return;
    }
    const steps = (await listAgentRunSteps(actor.userId, run.id)) ?? [];
    writeSse({ type: 'summary', run, steps });
    res.end();
  } catch (error) {
    if (!headersSent) {
      sendAgentError(res, error, 'Failed to stream agent execution');
      return;
    }
    writeSse({
      type: 'run_error',
      error: error instanceof Error ? error.message : 'Agent execution failed',
    });
    res.end();
  }
});

export default router;
