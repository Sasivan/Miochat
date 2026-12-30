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

import { expect, test } from '@playwright/test';
import { mockLibreWebUiApi } from './lib/mockApi';

test.describe('Stage 6 S6C Final Acceptance & Workflows', () => {
  test('workflow builder creates DAG with agent, tool, and condition steps, executes, and inspects branch trace', async ({
    page,
  }) => {
    const workflows: Array<Record<string, unknown>> = [];
    const runs: Array<Record<string, unknown>> = [];

    await mockLibreWebUiApi(page);
    await page.route('**/api/agents', async route => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          data: [
            {
              id: 'agent-triage',
              name: 'Triage Agent',
              description: 'Classifies incoming requests',
              instructions: 'Classify urgency.',
              permissionMode: 'auto_safe',
              allowedTools: [],
              mcpServerIds: [],
              skillIds: [],
              maxSteps: 4,
              maxIterations: 4,
              stepTimeoutMs: 30000,
              enabled: true,
              createdAt: 1000,
              updatedAt: 1000,
            },
          ],
        }),
      });
    });
    await page.route('**/api/tools/registry', async route => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          data: {
            tools: [
              {
                name: 'builtin_echo',
                description: 'Echoes text',
                source: 'builtin',
                permissionTier: 'read',
                inputSchema: { type: 'object', properties: {} },
              },
            ],
            total: 1,
          },
        }),
      });
    });
    await page.route('**/api/workflows', async route => {
      if (route.request().method() === 'GET') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ success: true, data: workflows }),
        });
        return;
      }
      const body = route.request().postDataJSON() as Record<string, unknown>;
      const created = {
        id: 'wf-1',
        userId: 'user-1',
        createdAt: Date.now(),
        updatedAt: Date.now(),
        enabled: true,
        maxRunTimeoutMs: 120000,
        ...body,
      };
      workflows.unshift(created);
      await route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, data: created }),
      });
    });
    await page.route('**/api/workflows/runs', async route => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, data: runs }),
      });
    });
    await page.route('**/api/workflows/wf-1/runs', async route => {
      const run = {
        id: 'wfrun-1',
        workflowId: 'wf-1',
        userId: 'user-1',
        status: 'completed',
        input: { prompt: 'urgent outage' },
        variables: {},
        stepResults: [
          {
            stepId: 'agent_1',
            type: 'agent',
            status: 'succeeded',
            attempts: 1,
            output: 'urgent',
            durationMs: 120,
          },
          {
            stepId: 'condition_2',
            type: 'condition',
            status: 'succeeded',
            attempts: 1,
            matchedBranch: 'then',
            durationMs: 3,
          },
          {
            stepId: 'tool_3',
            type: 'tool',
            status: 'succeeded',
            attempts: 2,
            output: 'escalated:urgent',
            durationMs: 42,
          },
        ],
        finalOutput: 'escalated:urgent',
        createdAt: Date.now(),
        updatedAt: Date.now(),
        finishedAt: Date.now(),
      };
      runs.unshift(run);
      await route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, data: run }),
      });
    });

    await page.goto('/workflows');
    await expect(page.getByTestId('workflows-panel')).toBeVisible();

    await page.getByTestId('create-workflow-button').click();
    await expect(page.getByTestId('workflow-modal')).toBeVisible();
    await page.getByTestId('workflow-name-input').fill('Incident DAG');
    await page
      .getByTestId('workflow-step-agent-0')
      .selectOption('agent-triage');
    await page
      .getByTestId('workflow-step-prompt-0')
      .fill('Triage {{input.prompt}}');

    await page.getByTestId('workflow-add-condition-step').click();
    await page
      .getByTestId('workflow-step-left-1')
      .fill('{{steps.agent_1.output}}');
    await page.getByTestId('workflow-step-op-1').selectOption('contains');
    await page.getByTestId('workflow-step-right-1').fill('urgent');

    await page.getByTestId('workflow-add-tool-step').click();
    await page.getByTestId('workflow-step-tool-2').selectOption('builtin_echo');
    await page
      .getByTestId('workflow-step-args-2')
      .fill('{"text":"{{steps.agent_1.output}}"}');

    await page.getByTestId('workflow-step-next-0').selectOption('condition_2');
    await page.getByTestId('workflow-step-then-1').selectOption('tool_3');

    await page.getByTestId('workflow-validate-button').click();
    await expect(page.getByTestId('workflow-validation-panel')).toContainText(
      'valid DAG'
    );

    await page.getByTestId('workflow-save-button').click();
    await expect(page.getByTestId('workflow-card')).toContainText(
      'Incident DAG'
    );

    await page.getByTestId('workflow-run-button').click();
    await expect(page.getByTestId('workflow-run-drawer')).toBeVisible();
    await page.getByTestId('workflow-run-start-btn').click();
    await expect(page.getByTestId('workflow-run-status')).toContainText(
      'Completed'
    );
    await expect(page.getByTestId('workflow-branch-condition_2')).toContainText(
      'branch: then'
    );
    await expect(page.getByTestId('workflow-final-output')).toContainText(
      'escalated:urgent'
    );
  });

  test('workflow approval gate pauses execution, inspects nested agent run, and resumes on approve', async ({
    page,
  }) => {
    const wf = {
      id: 'wf-approve',
      userId: 'user-1',
      name: 'Approval Gate Flow',
      description: 'Requires human approval',
      enabled: true,
      maxRunTimeoutMs: 60000,
      createdAt: 1000,
      updatedAt: 1000,
      steps: [
        {
          id: 's1',
          type: 'agent',
          agentId: 'a1',
          promptTemplate: '{{input.q}}',
        },
      ],
    };

    await mockLibreWebUiApi(page);
    await page.route('**/api/workflows', async route => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, data: [wf] }),
      });
    });
    await page.route('**/api/workflows/runs', async route => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, data: [] }),
      });
    });
    await page.route('**/api/workflows/wf-approve/runs', async route => {
      await route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          data: {
            id: 'wfrun-paused',
            workflowId: 'wf-approve',
            userId: 'user-1',
            status: 'awaiting_approval',
            input: { q: 'deploy' },
            variables: {},
            stepResults: [
              {
                stepId: 's1',
                type: 'agent',
                status: 'awaiting_approval',
                attempts: 1,
                durationMs: 25,
              },
            ],
            pendingApproval: {
              kind: 'agent',
              approvalId: 'apr-1',
              stepId: 's1',
              toolName: 'fs_write',
              agentRunId: 'arun-nested',
              reason: 'Modifies workspace file',
            },
            createdAt: Date.now(),
            updatedAt: Date.now(),
          },
        }),
      });
    });
    await page.route('**/api/agents/runs/arun-nested', async route => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          data: {
            run: {
              id: 'arun-nested',
              agentId: 'a1',
              status: 'awaiting_approval',
              prompt: 'deploy',
              stepCount: 1,
              createdAt: Date.now(),
              updatedAt: Date.now(),
            },
            steps: [
              {
                id: 'step-1',
                runId: 'arun-nested',
                stepNumber: 1,
                type: 'tool_call',
                content: 'fs_write',
                createdAt: Date.now(),
              },
            ],
          },
        }),
      });
    });
    await page.route(
      '**/api/workflows/runs/wfrun-paused/approve',
      async route => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            success: true,
            data: {
              id: 'wfrun-paused',
              workflowId: 'wf-approve',
              userId: 'user-1',
              status: 'completed',
              input: { q: 'deploy' },
              variables: {},
              stepResults: [
                {
                  stepId: 's1',
                  type: 'agent',
                  status: 'succeeded',
                  attempts: 1,
                  output: 'Approved <script>alert(1)</script>',
                  durationMs: 90,
                },
              ],
              finalOutput: 'Approved <script>alert(1)</script>',
              createdAt: Date.now(),
              updatedAt: Date.now(),
              finishedAt: Date.now(),
            },
          }),
        });
      }
    );

    await page.goto('/workflows');
    await page.getByTestId('workflow-run-button').click();
    await page.getByTestId('workflow-run-start-btn').click();

    await expect(page.getByTestId('workflow-approval-panel')).toBeVisible();
    await page.getByTestId('workflow-inspect-nested-agent-btn').click();
    await expect(page.getByTestId('workflow-nested-agent-trace')).toContainText(
      'fs_write'
    );

    await page.getByTestId('workflow-approve-btn').click();
    await expect(page.getByTestId('workflow-run-status')).toContainText(
      'Completed'
    );
    await expect(page.getByTestId('workflow-final-output')).toContainText(
      'Approved <script>alert(1)</script>'
    );
  });

  test('chat opens opt-in fusion modal and evaluations exposes harness tab', async ({
    page,
  }) => {
    await mockLibreWebUiApi(page);
    await page.route('**/api/fusion/availability', async route => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          data: {
            enabled: false,
            requiresExplicitOptIn: true,
            automaticRoutingEnabled: false,
            limits: {
              minModels: 2,
              maxModels: 5,
              maxPromptChars: 16000,
              defaultConcurrency: 3,
              maxConcurrency: 5,
              minTimeoutMs: 1000,
              maxTimeoutMs: 60000,
              defaultTimeoutMs: 20000,
              estimateTtlMs: 300000,
            },
            quotaWarning: 'Disabled by default.',
            quotaStatus: 'unknown',
            models: [],
          },
        }),
      });
    });
    await page.route('**/api/fusion/executions', async route => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, data: [] }),
      });
    });
    await page.route('**/api/evaluations/harness/**', async route => {
      const url = route.request().url();
      const data = url.endsWith('/cli')
        ? {
            available: false,
            pinnedVersion: '0.103.5',
            detectedVersion: null,
            license: 'MIT',
            binaryPath: null,
            notes: 'Optional CLI not installed; simulated mode ready.',
          }
        : url.endsWith('/fixtures')
          ? {
              testSetVersion: 's3c-v1',
              qualityCases: 4,
              routingCases: 4,
              fallbackCases: 8,
              totalCases: 16,
            }
          : [];
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, data }),
      });
    });

    await page.goto('/');
    await page.getByRole('button', { name: /New Chat/i }).click();
    await expect(page.getByTestId('open-fusion-button')).toBeVisible();
    await page.getByTestId('open-fusion-button').click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.keyboard.press('Escape');

    await page.goto('/evaluations');
    await page.getByRole('tab', { name: 'Harness' }).click();
    await expect(page.getByText('s3c-v1')).toBeVisible();
  });

  test('375px mobile viewport has zero horizontal overflow on chat, agents, workflows, and evaluations', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await mockLibreWebUiApi(page);
    await page.route('**/api/workflows', async route => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, data: [] }),
      });
    });
    await page.route('**/api/workflows/runs', async route => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, data: [] }),
      });
    });
    await page.route('**/api/agents', async route => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, data: [] }),
      });
    });
    await page.route('**/api/agents/runs', async route => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, data: [] }),
      });
    });

    for (const path of ['/', '/agents', '/workflows', '/evaluations']) {
      await page.goto(path);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth
      );
      expect(overflow, `horizontal overflow on ${path}`).toBeLessThanOrEqual(1);
    }
  });
});
