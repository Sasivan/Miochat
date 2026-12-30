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
import { type AuthzActor } from '../services/authorizationService.js';
import {
  approveWorkflowRun,
  cancelWorkflowRun,
  createWorkflow,
  deleteWorkflow,
  getWorkflow,
  getWorkflowRun,
  listWorkflowRuns,
  listWorkflows,
  startWorkflowRun,
  updateWorkflow,
} from '../services/workflowService.js';

const router = express.Router();
router.use(authenticate);

const userIdOf = (req: AuthenticatedRequest): string =>
  req.user?.userId || 'default';

const actorOf = (req: AuthenticatedRequest): AuthzActor => ({
  userId: userIdOf(req),
  role: req.user?.role,
  status: 'active',
});

function sendWorkflowError(
  res: express.Response,
  error: unknown,
  fallback: string
): void {
  if (error instanceof ResourcePolicyError) {
    res.status(error.statusCode).json({ success: false, error: error.message });
    return;
  }
  res.status(500).json({
    success: false,
    error: error instanceof Error ? error.message : fallback,
  } as ApiResponse);
}

const notFound = (res: express.Response, entity = 'Workflow') => {
  res
    .status(404)
    .json({ success: false, error: `${entity} not found` } as ApiResponse);
};

router.get('/', async (req: AuthenticatedRequest, res) => {
  try {
    res.json({
      success: true,
      data: await listWorkflows(userIdOf(req)),
    } as ApiResponse);
  } catch (error) {
    sendWorkflowError(res, error, 'Failed to list workflows');
  }
});

router.post('/', async (req: AuthenticatedRequest, res) => {
  try {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const workflow = await createWorkflow(userIdOf(req), body);
    res.status(201).json({ success: true, data: workflow } as ApiResponse);
  } catch (error) {
    sendWorkflowError(res, error, 'Failed to create workflow');
  }
});

// Literal /runs routes must precede /:id
router.get('/runs', async (req: AuthenticatedRequest, res) => {
  try {
    const workflowId =
      typeof req.query.workflowId === 'string' && req.query.workflowId.trim()
        ? req.query.workflowId.trim()
        : undefined;
    res.json({
      success: true,
      data: await listWorkflowRuns(userIdOf(req), workflowId),
    } as ApiResponse);
  } catch (error) {
    sendWorkflowError(res, error, 'Failed to list workflow runs');
  }
});

router.get('/runs/:runId', async (req: AuthenticatedRequest, res) => {
  try {
    const run = await getWorkflowRun(
      userIdOf(req),
      req.params.runId as string
    );
    if (!run) return notFound(res, 'Workflow run');
    res.json({ success: true, data: run } as ApiResponse);
  } catch (error) {
    sendWorkflowError(res, error, 'Failed to load workflow run');
  }
});

router.post('/runs/:runId/cancel', async (req: AuthenticatedRequest, res) => {
  try {
    const run = await cancelWorkflowRun(
      userIdOf(req),
      req.params.runId as string
    );
    if (!run) return notFound(res, 'Workflow run');
    res.json({ success: true, data: run } as ApiResponse);
  } catch (error) {
    sendWorkflowError(res, error, 'Failed to cancel workflow run');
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
    const run = await approveWorkflowRun({
      actor: actorOf(req),
      runId: req.params.runId as string,
      approve: body.approve,
      scope,
    });
    if (!run) return notFound(res, 'Workflow run');
    res.json({ success: true, data: run } as ApiResponse);
  } catch (error) {
    sendWorkflowError(res, error, 'Failed to resolve workflow approval');
  }
});

router.get('/:id', async (req: AuthenticatedRequest, res) => {
  try {
    const workflow = await getWorkflow(
      userIdOf(req),
      req.params.id as string
    );
    if (!workflow) return notFound(res);
    res.json({ success: true, data: workflow } as ApiResponse);
  } catch (error) {
    sendWorkflowError(res, error, 'Failed to load workflow');
  }
});

router.put('/:id', async (req: AuthenticatedRequest, res) => {
  try {
    const workflow = await updateWorkflow(
      userIdOf(req),
      req.params.id as string,
      (req.body ?? {}) as Record<string, unknown>
    );
    if (!workflow) return notFound(res);
    res.json({ success: true, data: workflow } as ApiResponse);
  } catch (error) {
    sendWorkflowError(res, error, 'Failed to update workflow');
  }
});

router.delete('/:id', async (req: AuthenticatedRequest, res) => {
  try {
    const deleted = await deleteWorkflow(
      userIdOf(req),
      req.params.id as string
    );
    if (!deleted) return notFound(res);
    res.json({ success: true, message: 'Workflow deleted' } as ApiResponse);
  } catch (error) {
    sendWorkflowError(res, error, 'Failed to delete workflow');
  }
});

router.post('/:id/runs', async (req: AuthenticatedRequest, res) => {
  try {
    const body = (req.body ?? {}) as {
      input?: unknown;
      variables?: unknown;
    };
    const input =
      body.input && typeof body.input === 'object' && !Array.isArray(body.input)
        ? (body.input as Record<string, unknown>)
        : {};
    const variables =
      body.variables &&
      typeof body.variables === 'object' &&
      !Array.isArray(body.variables)
        ? (body.variables as Record<string, unknown>)
        : {};

    const run = await startWorkflowRun({
      actor: actorOf(req),
      workflowId: req.params.id as string,
      input,
      variables,
    });
    if (!run) return notFound(res);
    res.status(201).json({ success: true, data: run } as ApiResponse);
  } catch (error) {
    sendWorkflowError(res, error, 'Failed to run workflow');
  }
});

export default router;
