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
 * Batch A Security & Cross-Platform Regression Verification (GAP-03, GAP-06):
 * - Cross-platform executable resolution (win32 PATHEXT / where.exe, POSIX X_OK / which, injection guard)
 * - Tool registry enforcement (restricted never bypassable, external_side_effect under auto_safe,
 *   bound skill approvalPolicy === 'always')
 * - POST /api/tools/registry/execute agent permission clamping, disabled agent 403, non-admin clamp
 * - Disabled agent approval rejection & restricted workflow step approval rejection
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import express from 'express';

const repoRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..'
);
const tempDir = await mkdtemp(path.join(os.tmpdir(), 'libre-batch-a-'));
process.env.DATA_DIR = path.join(tempDir, 'data');
process.env.PLUGINS_DIR = path.join(tempDir, 'plugins');
process.env.JWT_SECRET = 'batch-a-security-jwt-secret-long-enough-1234';
process.env.ENCRYPTION_KEY = 'a'.repeat(64);
delete process.env.TOOLS_ACCESS_MODE;

const importBuilt = file =>
  import(pathToFileURL(path.join(repoRoot, 'backend', 'dist', file)).href);

const { encryptionService } = await importBuilt(
  'services/encryptionService.js'
);
const persistence = await importBuilt('persistence/index.js');
const appPersistence = await persistence.initializePersistence({
  dialect: 'sqlite',
  emailCodec: encryptionService,
  env: process.env,
});
const platformStorage = await importBuilt(
  'platform/storage/platformStorageRuntime.js'
);
await platformStorage.initializePlatformStorageRuntime({
  persistence: appPersistence,
  cipher: encryptionService,
  env: process.env,
});
const coordination = await importBuilt('platform/coordination/service.js');
await coordination.initializeCoordinator();

const [
  { default: toolsRoutes },
  { authService },
  { userModel },
  executableLookup,
  toolAccess,
  registrySvc,
  agentSvc,
  executionSvc,
  skillSvc,
  workflowSvc,
] = await Promise.all([
  importBuilt('routes/tools.js'),
  importBuilt('services/authService.js'),
  importBuilt('models/userModel.js'),
  importBuilt('utils/executableLookup.js'),
  importBuilt('services/toolAccessService.js'),
  importBuilt('services/toolRegistryService.js'),
  importBuilt('services/customAgentService.js'),
  importBuilt('services/agentExecutionService.js'),
  importBuilt('services/skillService.js'),
  importBuilt('services/workflowService.js'),
]);

const user = await userModel.createUser({
  username: 'batch_a_user',
  email: 'batch-a-user@example.test',
  password: 'BatchA-Security-Password-1!',
  role: 'user',
  accountStatus: 'active',
});
const userToken = await authService.issueSession(user, {
  kind: 'signup',
  ip: '198.51.100.42',
  userAgent: 'node-test',
});
const userActor = { userId: user.id, role: 'user', status: 'active' };

await toolAccess.setToolAccessMode('all-users');

const app = express();
app.use(express.json());
app.use('/api/tools', toolsRoutes);

const server = await new Promise(resolve => {
  const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
});
const base = `http://127.0.0.1:${server.address().port}`;

const postExecute = (body, token = userToken) =>
  fetch(`${base}/api/tools/registry/execute`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify(body),
  });

test.after(async () => {
  server.closeAllConnections?.();
  await new Promise(resolve => server.close(resolve));
  await coordination.shutdownCoordinator?.();
  await persistence.shutdownPersistence?.();
  await rm(tempDir, { recursive: true, force: true });
});

test('GAP-06: resolveExecutablePath handles win32 PATHEXT, where.exe fallback, POSIX X_OK, and invalid names', async () => {
  assert.equal(
    await executableLookup.resolveExecutablePath('../evil;rm -rf /'),
    null
  );
  assert.equal(executableLookup.resolveExecutablePathSync('bad\\path'), null);

  // Win32: prefers .EXE over .CMD when both exist in PATH
  const winExisting = new Set([
    path.win32.join('C:\\Tools\\bin', 'ffmpeg.CMD'),
    path.win32.join('C:\\Tools\\bin', 'ffmpeg.EXE'),
  ]);
  const winMatch = await executableLookup.resolveExecutablePath('ffmpeg', {
    platform: 'win32',
    env: {
      Path: '"C:\\Missing\\bin";"C:\\Tools\\bin"',
      PATHEXT: '.CMD;.EXE;.BAT',
    },
    statFn: async target => {
      if (!winExisting.has(target)) {
        throw new Error('ENOENT');
      }
      return { isFile: () => true };
    },
  });
  assert.equal(winMatch, path.win32.join('C:\\Tools\\bin', 'ffmpeg.EXE'));

  // Win32: sync resolution & where.exe \r\n fallback
  const syncMatch = executableLookup.resolveExecutablePathSync('ffmpeg', {
    platform: 'win32',
    env: { PATH: 'C:\\Tools\\bin', PATHEXT: '.BAT;.CMD;.EXE' },
    statSyncFn: target => {
      if (target === path.win32.join('C:\\Tools\\bin', 'ffmpeg.EXE')) {
        return { isFile: () => true };
      }
      throw new Error('ENOENT');
    },
  });
  assert.equal(syncMatch, path.win32.join('C:\\Tools\\bin', 'ffmpeg.EXE'));

  const whereFallback = await executableLookup.resolveExecutablePath(
    'whisper',
    {
      platform: 'win32',
      env: { PATH: '' },
      execFn: async (binary, args) => {
        assert.equal(binary, 'where.exe');
        assert.deepEqual(args, ['whisper']);
        return {
          stdout: 'C:\\Whisper\\whisper.exe\r\nC:\\Other\\whisper.cmd\r\n',
          stderr: '',
        };
      },
    }
  );
  assert.equal(whereFallback, 'C:\\Whisper\\whisper.exe');

  // POSIX: requires regular file with X_OK bit, falls back to which
  const nonExec = '/usr/local/bin/pdftotext';
  const goodExec = '/usr/bin/pdftotext';
  const posixMatch = await executableLookup.resolveExecutablePath('pdftotext', {
    platform: 'linux',
    env: { PATH: '/usr/local/bin:/usr/bin' },
    statFn: async target => {
      if (target === nonExec || target === goodExec) {
        return { isFile: () => true };
      }
      throw new Error('ENOENT');
    },
    accessFn: async (target, mode) => {
      assert.equal(mode, fs.constants.X_OK);
      if (target !== goodExec) {
        throw new Error('EACCES');
      }
    },
  });
  assert.equal(posixMatch, goodExec);
});

test('GAP-03: restricted permission mode and restricted tiers cannot be bypassed', async () => {
  const blocked = await registrySvc.executeRegistryTool({
    actor: userActor,
    toolName: 'create_note',
    args: { title: 'Blocked', content: 'Should fail' },
    permissionMode: 'restricted',
    bypassTierGate: true,
  });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.errorCode, 'PERMISSION_DENIED');

  // auto_safe must still gate external_side_effect
  const externalGated = await registrySvc.executeRegistryTool({
    actor: userActor,
    toolName: 'create_calendar_event',
    args: {
      title: 'Team Sync',
      start: '2026-06-01T10:00:00Z',
      end: '2026-06-01T11:00:00Z',
    },
    permissionMode: 'auto_safe',
  });
  assert.equal(externalGated.ok, false);
  assert.equal(externalGated.errorCode, 'APPROVAL_REQUIRED');

  // Bound skill with approvalPolicy='always' gates matching mutating tools even in auto_safe
  const skill = await skillSvc.createSkill(user.id, {
    slug: 'strict-approval-skill',
    name: 'Strict Approval Skill',
    description: 'Always confirm note mutations',
    instructions: 'Always confirm before creating notes.',
    approvalPolicy: 'always',
    approvalTools: [],
  });
  const skillGated = await registrySvc.executeRegistryTool({
    actor: userActor,
    toolName: 'create_note',
    args: { title: 'Need Approval', content: 'Skill policy enforces gate' },
    permissionMode: 'auto_safe',
    skillIds: [skill.id],
  });
  assert.equal(skillGated.ok, false);
  assert.equal(skillGated.errorCode, 'APPROVAL_REQUIRED');
});

test('GAP-03: HTTP /api/tools/registry/execute enforces agent binding, non-admin clamp, and disabled agent 403', async () => {
  // Non-admin direct call requesting auto_safe without an agent is clamped to ask
  const nonAdminClampRes = await postExecute({
    toolName: 'create_note',
    args: { title: 'Clamped', content: 'Should ask for approval' },
    permissionMode: 'auto_safe',
  });
  assert.equal(nonAdminClampRes.status, 200);
  const nonAdminClampJson = await nonAdminClampRes.json();
  assert.equal(nonAdminClampJson.data.ok, false);
  assert.equal(nonAdminClampJson.data.errorCode, 'APPROVAL_REQUIRED');

  // Restricted agent cannot be escalated via request.permissionMode='auto_safe'
  const restrictedAgent = await agentSvc.createCustomAgent(user.id, {
    name: 'Restricted Batch A Agent',
    systemPrompt: 'Read only mode',
    permissionMode: 'restricted',
    allowedTools: ['list_notes', 'create_note'],
  });
  const escalateRes = await postExecute({
    toolName: 'create_note',
    args: { title: 'Escalate', content: 'Should be denied' },
    agentId: restrictedAgent.id,
    permissionMode: 'auto_safe',
  });
  assert.equal(escalateRes.status, 200);
  const escalateJson = await escalateRes.json();
  assert.equal(escalateJson.data.ok, false);
  assert.equal(escalateJson.data.errorCode, 'PERMISSION_DENIED');

  // Agent allowlist is enforced when agentId is passed
  const allowlistRes = await postExecute({
    toolName: 'create_artifact',
    args: { title: 'Outside Allowlist', type: 'text', content: 'nope' },
    agentId: restrictedAgent.id,
  });
  assert.equal(allowlistRes.status, 200);
  const allowlistJson = await allowlistRes.json();
  assert.equal(allowlistJson.data.ok, false);
  assert.equal(allowlistJson.data.errorCode, 'PERMISSION_DENIED');

  // Disabled agent rejects direct tool execution with 403
  await agentSvc.updateCustomAgent(user.id, restrictedAgent.id, {
    enabled: false,
  });
  const disabledRes = await postExecute({
    toolName: 'list_notes',
    args: {},
    agentId: restrictedAgent.id,
  });
  assert.equal(disabledRes.status, 403);
});

test('GAP-03: approveAgentRun blocks disabled agents and approveWorkflowRun blocks restricted steps', async () => {
  const askAgent = await agentSvc.createCustomAgent(user.id, {
    name: 'Approve Gate Agent',
    systemPrompt: 'Write note only with approval',
    permissionMode: 'ask',
    allowedTools: ['create_note'],
  });

  const pausedRun = await executionSvc.startAgentRun({
    actor: userActor,
    agentId: askAgent.id,
    prompt: 'Create a note',
    planner: async () => ({
      type: 'tool_calls',
      toolCalls: [
        {
          id: 'call-1',
          name: 'create_note',
          arguments: { title: 'Pending Note', content: 'Wait for approval' },
        },
      ],
    }),
  });
  assert.equal(pausedRun.status, 'awaiting_approval');

  await agentSvc.updateCustomAgent(user.id, askAgent.id, { enabled: false });
  await assert.rejects(
    executionSvc.approveAgentRun({
      actor: userActor,
      runId: pausedRun.id,
      approve: true,
    }),
    err => err?.statusCode === 403 || /disabled/i.test(String(err?.message))
  );

  // Restricted workflow step cannot be approved to execute a mutating tool
  const askWorkflow = await workflowSvc.createWorkflow(user.id, {
    name: 'Approval Gate Workflow',
    steps: [
      {
        id: 'step_1',
        type: 'tool',
        toolName: 'create_note',
        permissionMode: 'ask',
        argsTemplate: { title: 'WF Note', content: 'hello' },
      },
    ],
  });
  const pausedWf = await workflowSvc.startWorkflowRun({
    actor: userActor,
    workflowId: askWorkflow.id,
    input: {},
  });
  assert.equal(pausedWf.status, 'awaiting_approval');

  await workflowSvc.updateWorkflow(user.id, askWorkflow.id, {
    steps: [
      {
        id: 'step_1',
        type: 'tool',
        toolName: 'create_note',
        permissionMode: 'restricted',
        argsTemplate: { title: 'WF Note', content: 'hello' },
      },
    ],
  });
  await assert.rejects(
    workflowSvc.approveWorkflowRun({
      actor: userActor,
      runId: pausedWf.id,
      approve: true,
    }),
    err => err?.statusCode === 403 || /restricted/i.test(String(err?.message))
  );
});
