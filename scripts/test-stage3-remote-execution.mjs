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
 * Stage 3 focused verification suite: Remote Project Development & Execution
 * (LocalProcessWorkRuntimeDriver sandbox, toolchain probes, path/secret
 * security, Python & Node runtime commands, live preview proxy, persistent
 * session workspace binding, and end-to-end tool loops across Direct, Auto,
 * Decision Supervisor, and Fusion Orchestration).
 *
 * IMPORTANT: Model completions in this suite come from a loopback HTTP mock
 * OpenAI-compatible endpoint (zero paid cloud inference, ₹0 spend), while ALL
 * workspace filesystem actions, Python/Node processes, stderr capture, code
 * fixes, and live HTTP previews execute FOR REAL inside isolated temp folders.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { pathToFileURL } from 'node:url';
import express from 'express';

const testEnvDir = await fs.mkdtemp(
  path.join(os.tmpdir(), 'libre-stage3-remote-')
);
process.env.DATA_DIR = path.join(testEnvDir, 'data');
process.env.PLUGINS_DIR = path.join(testEnvDir, 'plugins');
process.env.JWT_SECRET = 'stage3-remote-exec-jwt-secret-at-least-32-chars';
process.env.ENCRYPTION_KEY = 'a'.repeat(64);
process.env.FUSION_ENABLED = 'true';
process.env.WORK_EXECUTION_ENABLED = 'true';
process.env.WORK_ISOLATION_MODE = 'local-workspace';
process.env.WORK_RUNTIME_BACKEND = 'local';
process.env.STAGE3_CANARY_SECRET = 'CANARY_PARENT_SECRET_MUST_NOT_LEAK';

await fs.mkdir(process.env.DATA_DIR, { recursive: true });
await fs.mkdir(process.env.PLUGINS_DIR, { recursive: true });

// Start loopback fake OpenAI-compatible endpoint BEFORE initializing plugins
let fakeServerMode = 'direct-fix';
const serverRequestLog = [];

function parseBodySafe(raw) {
  try {
    return JSON.parse(raw);
  } catch {
    return {};
  }
}

function sendOpenAIResponse(res, stream, payload) {
  if (!stream) {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({
        id: 'chatcmpl-stage3',
        object: 'chat.completion',
        model: payload.model || 'stage3-coder-32b',
        choices: [
          {
            index: 0,
            message: {
              role: 'assistant',
              content: payload.content ?? '',
              ...(payload.tool_calls ? { tool_calls: payload.tool_calls } : {}),
            },
            finish_reason: payload.tool_calls ? 'tool_calls' : 'stop',
          },
        ],
        usage: {
          prompt_tokens: 42,
          completion_tokens: 24,
          total_tokens: 66,
        },
      })
    );
    return;
  }

  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
  });

  if (payload.tool_calls) {
    const deltaCalls = payload.tool_calls.map((tc, index) => ({
      index,
      id: tc.id,
      type: 'function',
      function: tc.function,
    }));
    res.write(
      `data: ${JSON.stringify({
        id: 'chatcmpl-stage3',
        object: 'chat.completion.chunk',
        model: payload.model || 'stage3-coder-32b',
        choices: [
          {
            index: 0,
            delta: { role: 'assistant', tool_calls: deltaCalls },
            finish_reason: null,
          },
        ],
      })}\n\n`
    );
    res.write(
      `data: ${JSON.stringify({
        id: 'chatcmpl-stage3',
        object: 'chat.completion.chunk',
        model: payload.model || 'stage3-coder-32b',
        choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }],
      })}\n\n`
    );
  } else {
    res.write(
      `data: ${JSON.stringify({
        id: 'chatcmpl-stage3',
        object: 'chat.completion.chunk',
        model: payload.model || 'stage3-coder-32b',
        choices: [
          {
            index: 0,
            delta: { role: 'assistant', content: payload.content ?? 'Done.' },
            finish_reason: null,
          },
        ],
      })}\n\n`
    );
    res.write(
      `data: ${JSON.stringify({
        id: 'chatcmpl-stage3',
        object: 'chat.completion.chunk',
        model: payload.model || 'stage3-coder-32b',
        choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
      })}\n\n`
    );
  }
  res.write('data: [DONE]\n\n');
  res.end();
}

const fakeModelServer = http.createServer((req, res) => {
  const chunks = [];
  req.on('data', chunk => chunks.push(chunk));
  req.on('end', () => {
    const raw = Buffer.concat(chunks).toString('utf8');
    const body = parseBodySafe(raw);
    const messages = Array.isArray(body.messages) ? body.messages : [];
    const stream = body.stream === true;
    serverRequestLog.push({
      url: req.url,
      mode: fakeServerMode,
      stream,
      toolCount: Array.isArray(body.tools) ? body.tools.length : 0,
      msgCount: messages.length,
    });

    const toolMessages = messages.filter(m => m.role === 'tool');
    const sysText = messages
      .filter(m => m.role === 'system')
      .map(m => String(m.content || ''))
      .join('\n');
    const lastUserText =
      messages
        .slice()
        .reverse()
        .find(m => m.role === 'user')?.content || '';

    // Decision Supervisor planner / evaluator / Fusion planner / synthesizer JSON responses
    if (fakeServerMode === 'decision' && sysText.includes('PLAN_STAGE:')) {
      return sendOpenAIResponse(res, stream, {
        model: body.model,
        content: JSON.stringify({
          planSummary: 'Build & verify Python script in project workspace',
          subtasks: [
            {
              taskId: 'workspace-build',
              title: 'Create & test math helper',
              description:
                'Write calc.py in the project workspace and run it with python3.',
              inputRefs: ['user_prompt'],
              requiredCapabilities: ['text', 'coding'],
              completionCriteria: ['calc.py exists and python3 execution succeeds'],
            },
          ],
        }),
      });
    }

    if (fakeServerMode === 'fusion' && sysText.includes('DECOMPOSE_STAGE:')) {
      return sendOpenAIResponse(res, stream, {
        model: body.model,
        content: JSON.stringify({
          planSummary: 'Write module and unit test in parallel against workspace',
          subtasks: [
            {
              taskId: 'fusion-code',
              title: 'Create Node module',
              description: 'Write lib.mjs in the project workspace.',
              inputRefs: ['user_prompt'],
              requiredCapabilities: ['text', 'coding'],
              completionCriteria: ['lib.mjs saved cleanly'],
            },
            {
              taskId: 'fusion-test',
              title: 'Create README note',
              description: 'Write NOTES.md in the project workspace.',
              inputRefs: ['user_prompt'],
              requiredCapabilities: ['text'],
              completionCriteria: ['NOTES.md saved cleanly'],
            },
          ],
        }),
      });
    }

    if (sysText.includes('REVIEW_STAGE:') || sysText.includes('JUDGE_STAGE:')) {
      return sendOpenAIResponse(res, stream, {
        model: body.model,
        content: JSON.stringify({
          verdict: 'ACCEPT',
          score: 10,
          reasoning: 'Workspace deliverable verified.',
          missingCriteria: [],
        }),
      });
    }

    if (sysText.includes('SYNTHESIS_STAGE:')) {
      return sendOpenAIResponse(res, stream, {
        model: body.model,
        content: 'Fusion verified workspace synthesis complete.',
      });
    }

    // Tool-driven flows by active mode
    if (fakeServerMode === 'direct-fix') {
      const round = toolMessages.length;
      if (round === 0) {
        return sendOpenAIResponse(res, stream, {
          model: body.model,
          tool_calls: [
            {
              id: 'call_direct_1',
              function: {
                name: 'work_write_file',
                arguments: JSON.stringify({
                  path: 'app.py',
                  content:
                    'def greet(name):\n    raise RuntimeError("broken greeting bug")\nprint(greet("Stage3"))\n',
                }),
              },
            },
          ],
        });
      }
      if (round === 1) {
        return sendOpenAIResponse(res, stream, {
          model: body.model,
          tool_calls: [
            {
              id: 'call_direct_2',
              function: {
                name: 'work_run_command',
                arguments: JSON.stringify({ command: 'python3 app.py' }),
              },
            },
          ],
        });
      }
      if (round === 2) {
        return sendOpenAIResponse(res, stream, {
          model: body.model,
          tool_calls: [
            {
              id: 'call_direct_3',
              function: {
                name: 'work_write_file',
                arguments: JSON.stringify({
                  path: 'app.py',
                  content:
                    'def greet(name):\n    return f"Hello {name}"\nprint(greet("Stage3"))\n',
                }),
              },
            },
          ],
        });
      }
      if (round === 3) {
        return sendOpenAIResponse(res, stream, {
          model: body.model,
          tool_calls: [
            {
              id: 'call_direct_4',
              function: {
                name: 'work_run_command',
                arguments: JSON.stringify({ command: 'python3 app.py' }),
              },
            },
          ],
        });
      }
      if (round === 4) {
        return sendOpenAIResponse(res, stream, {
          model: body.model,
          tool_calls: [
            {
              id: 'call_direct_5',
              function: {
                name: 'work_write_file',
                arguments: JSON.stringify({
                  path: 'web.py',
                  content: [
                    'import http.server, os',
                    'port = int(os.environ.get("PORT", "8000"))',
                    'class H(http.server.BaseHTTPRequestHandler):',
                    '    def do_GET(self):',
                    '        body = b"<h1>Direct Mode Live Preview OK</h1>"',
                    '        self.send_response(200)',
                    '        self.send_header("Content-Type", "text/html")',
                    '        self.send_header("Content-Length", str(len(body)))',
                    '        self.end_headers()',
                    '        self.wfile.write(body)',
                    '    def log_message(self, *args): pass',
                    'http.server.HTTPServer(("127.0.0.1", port), H).serve_forever()',
                  ].join('\n'),
                }),
              },
            },
          ],
        });
      }
      if (round === 5) {
        return sendOpenAIResponse(res, stream, {
          model: body.model,
          tool_calls: [
            {
              id: 'call_direct_6',
              function: {
                name: 'work_start_preview',
                arguments: JSON.stringify({ command: 'python3 -u web.py' }),
              },
            },
          ],
        });
      }
      return sendOpenAIResponse(res, stream, {
        model: body.model,
        content:
          'Created app.py, reproduced and fixed RuntimeError, verified python3 app.py output "Hello Stage3", and launched live preview web.py.',
      });
    }

    if (fakeServerMode === 'direct-followup') {
      const round = toolMessages.length;
      if (round === 0) {
        return sendOpenAIResponse(res, stream, {
          model: body.model,
          tool_calls: [
            {
              id: 'call_follow_1',
              function: {
                name: 'work_read_file',
                arguments: JSON.stringify({ path: 'app.py' }),
              },
            },
          ],
        });
      }
      const prevContent = toolMessages[0]?.content || '';
      return sendOpenAIResponse(res, stream, {
        model: body.model,
        content: `Followup verified app.py content exists=${prevContent.includes('Hello')}`,
      });
    }

    if (fakeServerMode === 'auto-mode') {
      const round = toolMessages.length;
      if (round === 0) {
        return sendOpenAIResponse(res, stream, {
          model: body.model,
          tool_calls: [
            {
              id: 'call_auto_1',
              function: {
                name: 'work_write_file',
                arguments: JSON.stringify({
                  path: 'auto_check.mjs',
                  content: 'console.log("AUTO_WORKSPACE_NODE_OK");\n',
                }),
              },
            },
          ],
        });
      }
      if (round === 1) {
        return sendOpenAIResponse(res, stream, {
          model: body.model,
          tool_calls: [
            {
              id: 'call_auto_2',
              function: {
                name: 'work_run_command',
                arguments: JSON.stringify({ command: 'node auto_check.mjs' }),
              },
            },
          ],
        });
      }
      return sendOpenAIResponse(res, stream, {
        model: body.model,
        content: `Auto mode ran auto_check.mjs: ${toolMessages[1]?.content || ''}`,
      });
    }

    if (
      fakeServerMode === 'decision' &&
      (sysText.includes('WORKER_STAGE:') || sysText.includes('CORRECTION_STAGE:')) &&
      Array.isArray(body.tools) &&
      body.tools.length > 0
    ) {
      const round = toolMessages.length;
      if (round === 0) {
        return sendOpenAIResponse(res, stream, {
          model: body.model,
          tool_calls: [
            {
              id: 'call_dec_1',
              function: {
                name: 'work_write_file',
                arguments: JSON.stringify({
                  path: 'calc.py',
                  content: 'print("DECISION_CALC_OK", 6 * 7)\n',
                }),
              },
            },
          ],
        });
      }
      if (round === 1) {
        return sendOpenAIResponse(res, stream, {
          model: body.model,
          tool_calls: [
            {
              id: 'call_dec_2',
              function: {
                name: 'work_run_command',
                arguments: JSON.stringify({ command: 'python3 calc.py' }),
              },
            },
          ],
        });
      }
      return sendOpenAIResponse(res, stream, {
        model: body.model,
        content: `Decision worker created and verified calc.py: ${toolMessages[1]?.content || ''}`,
      });
    }

    if (
      fakeServerMode === 'fusion' &&
      sysText.includes('FUSION_WORKER:') &&
      Array.isArray(body.tools) &&
      body.tools.length > 0
    ) {
      const round = toolMessages.length;
      const writeNotes =
        sysText.includes('Create README note') ||
        sysText.includes('Scope & requirements breakdown');
      if (round === 0) {
        return sendOpenAIResponse(res, stream, {
          model: body.model,
          tool_calls: [
            {
              id: writeNotes ? 'call_fus_2' : 'call_fus_1',
              function: {
                name: 'work_write_file',
                arguments: JSON.stringify(
                  writeNotes
                    ? { path: 'NOTES.md', content: '# Stage 3 Fusion Notes\n' }
                    : { path: 'lib.mjs', content: 'export const ok = true;\n' }
                ),
              },
            },
          ],
        });
      }
      return sendOpenAIResponse(res, stream, {
        model: body.model,
        content: writeNotes ? 'Saved NOTES.md.' : 'Saved lib.mjs.',
      });
    }

    return sendOpenAIResponse(res, stream, {
      model: body.model,
      content: 'Default Stage 3 fake server reply.',
    });
  });
});

await new Promise(resolve => fakeModelServer.listen(0, '127.0.0.1', resolve));
const fakeAddr = fakeModelServer.address();
const fakeEndpoint = `http://127.0.0.1:${fakeAddr.port}/v1/chat/completions`;
const fakeBaseUrl = `http://127.0.0.1:${fakeAddr.port}/v1`;

const distUrl = rel =>
  pathToFileURL(path.resolve(process.cwd(), 'backend/dist', rel)).href;

const { encryptionService } = await import(
  distUrl('services/encryptionService.js')
);
const persistenceModule = await import(distUrl('persistence/index.js'));
const appPersistence = await persistenceModule.initializePersistence({
  dialect: 'sqlite',
  emailCodec: encryptionService,
  env: process.env,
});
const platformStorageModule = await import(
  distUrl('platform/storage/platformStorageRuntime.js')
);
await platformStorageModule.initializePlatformStorageRuntime({
  persistence: appPersistence,
  cipher: encryptionService,
  env: process.env,
});
const workPersistenceModule = await import(
  distUrl('platform/workPersistence/index.js')
);
workPersistenceModule.initializeSelectedWorkPersistence('sqlite');
const coordinationModule = await import(
  distUrl('platform/coordination/service.js')
);
const coordinator = await coordinationModule.initializeCoordinator();
const jobsModule = await import(distUrl('platform/jobs/index.js'));
const { createDomainDurableJobHandlers } = await import(
  distUrl('platform/jobs/domainJobHandlers.js')
);
const durableRuntime = jobsModule.initializeDurableJobRuntime({
  role: 'embedded',
  runWorker: true,
  handlers: createDomainDurableJobHandlers(),
  env: process.env,
});
const eventModule = await import(distUrl('platform/events/index.js'));
eventModule.initializeDurableEventGateway(durableRuntime.service, coordinator);

const [
  { authService },
  { userModel },
  { default: chatService },
  { default: pluginService },
  { default: workTaskService },
  { default: workRuntimeService },
  { workPreviewProxyService, WORK_PREVIEW_PROXY_PREFIX },
  { evaluateWorkIsolationPolicy },
  { probeWorkRuntimeToolchains, clearWorkRuntimeToolchainCache },
  { default: chatRouter },
  { default: workRouter },
  { default: fusionRouter },
  { defaultSupervisorService },
  { syncUnifiedCatalogForUser },
  { setWorkAccessMode },
] = await Promise.all([
  import(distUrl('services/authService.js')),
  import(distUrl('models/userModel.js')),
  import(distUrl('services/chatService.js')),
  import(distUrl('services/pluginService.js')),
  import(distUrl('services/workTaskService.js')),
  import(distUrl('services/workRuntimeService.js')),
  import(distUrl('services/workPreviewProxyService.js')),
  import(distUrl('services/workIsolationGuard.js')),
  import(distUrl('services/workRuntimeCheck.js')),
  import(distUrl('routes/chat.js')),
  import(distUrl('routes/work.js')),
  import(distUrl('routes/fusion.js')),
  import(distUrl('services/gateway/index.js')),
  import(distUrl('services/gateway/fusionBridge.js')),
  import(distUrl('services/workAccessService.js')),
]);

await setWorkAccessMode('all-users');

const adminUser = await userModel.createUser({
  username: 'stage3_admin',
  email: 'stage3-admin@example.test',
  password: 'Stage3-Admin-Password-1!',
  role: 'admin',
  accountStatus: 'active',
});
const userA = await userModel.createUser({
  username: 'stage3_alice',
  email: 'stage3-alice@example.test',
  password: 'Stage3-Alice-Password-1!',
  role: 'user',
  accountStatus: 'active',
});
const userB = await userModel.createUser({
  username: 'stage3_bob',
  email: 'stage3-bob@example.test',
  password: 'Stage3-Bob-Password-1!',
  role: 'user',
  accountStatus: 'active',
});

// Install, approve, and activate loopback plugin through real pluginService
await pluginService.installPlugin(
  {
    id: 'stage3-loopback-coder',
    name: 'Stage 3 Loopback Coder',
    type: 'completion',
    endpoint: fakeEndpoint,
    base_url: fakeBaseUrl,
    api_mode: 'chat_completions',
    auth: { header: '', prefix: '', key_env: '' },
    model_map: ['stage3-coder-32b'],
    modalities: ['text'],
    capabilities: {
      'stage3-coder-32b': {
        text: true,
        streaming: true,
        coding: true,
        reasoning: true,
        tools: true,
      },
    },
    active: true,
    free_tier_status: 'free',
  },
  adminUser.id
);
await pluginService.activatePlugin('stage3-loopback-coder');
await pluginService.activatePlugin('stage3-loopback-coder', userA.id);

const tokenA = await authService.issueSession(userA, {
  kind: 'signup',
  ip: '127.0.0.1',
  userAgent: 'stage3-test',
});
const tokenB = await authService.issueSession(userB, {
  kind: 'signup',
  ip: '127.0.0.1',
  userAgent: 'stage3-test',
});

const app = express();
app.use(express.json({ limit: '25mb' }));
app.use(WORK_PREVIEW_PROXY_PREFIX, workPreviewProxyService.handleHttp);
app.use('/api/work', workRouter);
app.use('/api/chat', chatRouter);
app.use('/api/fusion', fusionRouter);
const server = http.createServer(app);
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const addr = server.address();
const apiBaseUrl = `http://127.0.0.1:${addr.port}`;

async function waitForGenerationDone(sessionId, token, assistantMessageId) {
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    const res = await fetch(
      `${apiBaseUrl}/api/chat/sessions/${encodeURIComponent(sessionId)}`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    assert.equal(res.status, 200);
    const body = await res.json();
    const msgs = body?.data?.messages || [];
    const found = msgs.find(
      m => m.id === assistantMessageId && m.role === 'assistant' && m.content?.trim()
    );
    if (found) {
      return { session: body.data, message: found };
    }
    await new Promise(r => setTimeout(r, 80));
  }
  throw new Error(
    `Timed out waiting for durable generation ${assistantMessageId} on session ${sessionId}`
  );
}

let cleanedUp = false;
async function cleanup() {
  if (cleanedUp) return;
  cleanedUp = true;
  // Stop any running local preview processes
  try {
    const tasks = await workTaskService.listAllTasks?.().catch(() => []);
    if (Array.isArray(tasks)) {
      for (const task of tasks) {
        await workRuntimeService
          .stopPreview(task, { onStopped: async () => {} })
          .catch(() => {});
      }
    }
  } catch {
    // Ignore
  }
  fakeModelServer.closeAllConnections?.();
  if (fakeModelServer.listening) {
    await new Promise(resolve => fakeModelServer.close(() => resolve()));
  }
  server.closeAllConnections?.();
  if (server.listening) {
    await new Promise(resolve => server.close(() => resolve()));
  }
  await eventModule.closeDurableEventGateway();
  await jobsModule.closeDurableJobRuntime();
  await coordinationModule.closeCoordinator();
  workPersistenceModule.resetWorkPersistenceForTests();
  await platformStorageModule.closePlatformStorageRuntime();
  await persistenceModule.closePersistence();
  await fs.rm(testEnvDir, { recursive: true, force: true });
}

after(async () => {
  await cleanup();
});

test('1. Toolchain probe reflects real container binaries & fail-closed isolation gate', async () => {
  clearWorkRuntimeToolchainCache();
  const report = await probeWorkRuntimeToolchains({ forceRefresh: true });
  assert.equal(report.tools.python3.installed, true);
  assert.ok(report.tools.python3.version?.includes('3.'));
  assert.equal(report.tools.node.installed, true);
  assert.equal(report.tools.npm.installed, true);
  assert.equal(report.tools.bash.installed, true);
  // Missing tools in this sandbox are reported honestly, never faked
  for (const missingTool of ['java', 'javac', 'mvn', 'docker']) {
    if (!report.tools[missingTool].installed) {
      assert.ok(
        typeof report.tools[missingTool].unavailableReason === 'string' &&
          report.tools[missingTool].unavailableReason.length > 0
      );
    }
  }

  // Verify isolation gate stays fail-closed unless explicitly opted in
  const blocked = evaluateWorkIsolationPolicy({
    WORK_EXECUTION_ENABLED: 'false',
    WORK_ISOLATION_MODE: 'local-workspace',
    WORK_RUNTIME_BACKEND: 'local',
  });
  assert.equal(blocked.allowed, false);

  const wrongMode = evaluateWorkIsolationPolicy({
    WORK_EXECUTION_ENABLED: 'true',
    WORK_ISOLATION_MODE: 'shared-host',
    WORK_RUNTIME_BACKEND: 'local',
  });
  assert.equal(wrongMode.allowed, false);

  const allowedLocal = evaluateWorkIsolationPolicy(process.env);
  assert.equal(allowedLocal.allowed, true);
  assert.equal(allowedLocal.mode, 'local-workspace');

  // /api/work/capabilities surfaces local runtime and real toolchains
  const capRes = await fetch(`${apiBaseUrl}/api/work/capabilities`, {
    headers: { Authorization: `Bearer ${tokenA}` },
  });
  assert.equal(capRes.status, 200);
  const capJson = await capRes.json();
  assert.equal(capJson.success, true);
  assert.equal(capJson.data.runtime, 'local');
  assert.equal(capJson.data.available, true);
  assert.equal(capJson.data.toolchains.tools.python3.installed, true);
});

test('2. Sandbox security: traversal rejection, secret env scrubbing, and per-user isolation', async () => {
  const sessA = await chatService.createSession(
    'stage3-coder-32b',
    'Security Test Session',
    userA.id,
    undefined,
    { providerType: 'plugin', providerId: 'stage3-loopback-coder' }
  );
  const enableRes = await fetch(
    `${apiBaseUrl}/api/chat/sessions/${encodeURIComponent(sessA.id)}/workspace`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ enabled: true }),
    }
  );
  assert.equal(enableRes.status, 200);
  const snapA = (await enableRes.json()).data;
  const workTaskId = snapA.workTaskId;
  assert.ok(workTaskId);

  // Path traversal & absolute system path rejected on write & command file APIs
  const travRes = await fetch(
    `${apiBaseUrl}/api/work/tasks/${encodeURIComponent(workTaskId)}/file?path=${encodeURIComponent('../escape.txt')}`,
    {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${tokenA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ content: 'bad' }),
    }
  );
  assert.equal(travRes.status, 400);

  const absRes = await fetch(
    `${apiBaseUrl}/api/work/tasks/${encodeURIComponent(workTaskId)}/file?path=${encodeURIComponent('/etc/passwd')}`,
    {
      method: 'GET',
      headers: { Authorization: `Bearer ${tokenA}` },
    }
  );
  assert.ok([400, 403].includes(absRes.status));

  // Verify parent environment secrets are scrubbed inside sandbox command execution
  const envCheckRes = await fetch(
    `${apiBaseUrl}/api/work/tasks/${encodeURIComponent(workTaskId)}/command`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        command:
          'node -e "console.log(JSON.stringify({s:process.env.STAGE3_CANARY_SECRET||null,j:process.env.JWT_SECRET||null,e:process.env.ENCRYPTION_KEY||null}))"',
      }),
    }
  );
  assert.equal(envCheckRes.status, 200);
  const envCheckJson = await envCheckRes.json();
  assert.equal(envCheckJson.data.exitCode, 0);
  const parsed = JSON.parse(envCheckJson.data.stdout.trim());
  assert.deepEqual(parsed, { s: null, j: null, e: null });

  // User B is denied access to User A's session workspace & Work task
  const bobChatWsRes = await fetch(
    `${apiBaseUrl}/api/chat/sessions/${encodeURIComponent(sessA.id)}/workspace`,
    { headers: { Authorization: `Bearer ${tokenB}` } }
  );
  assert.ok([403, 404].includes(bobChatWsRes.status));

  const bobWorkCmdRes = await fetch(
    `${apiBaseUrl}/api/work/tasks/${encodeURIComponent(workTaskId)}/command`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenB}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ command: 'pwd' }),
    }
  );
  assert.ok([403, 404].includes(bobWorkCmdRes.status));
});

test('3. Real Python & Node execution, error-fix loop, file move/delete, and live HTTP preview proxy', async () => {
  const sess = await chatService.createSession(
    'stage3-coder-32b',
    'Runtime Exercise Session',
    userA.id,
    undefined,
    { providerType: 'plugin', providerId: 'stage3-loopback-coder' }
  );
  const wsRes = await fetch(
    `${apiBaseUrl}/api/chat/sessions/${encodeURIComponent(sess.id)}/workspace`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ enabled: true }),
    }
  );
  const workTaskId = (await wsRes.json()).data.workTaskId;

  // 1) Write buggy Python script -> non-zero exit + stderr
  await fetch(
    `${apiBaseUrl}/api/work/tasks/${encodeURIComponent(workTaskId)}/file?path=buggy.py`,
    {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${tokenA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ content: 'assert 1 == 2, "stage3_boom"\n' }),
    }
  );
  const failRun = await (
    await fetch(
      `${apiBaseUrl}/api/work/tasks/${encodeURIComponent(workTaskId)}/command`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${tokenA}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ command: 'python3 buggy.py' }),
      }
    )
  ).json();
  assert.notEqual(failRun.data.exitCode, 0);
  assert.ok(failRun.data.stderr.includes('stage3_boom'));

  // 2) Patch file & move -> passing run
  await fetch(
    `${apiBaseUrl}/api/work/tasks/${encodeURIComponent(workTaskId)}/file?path=buggy.py`,
    {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${tokenA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ content: 'print("PYTHON_REPAIRED_OK")\n' }),
    }
  );
  const moveRes = await (
    await fetch(
      `${apiBaseUrl}/api/work/tasks/${encodeURIComponent(workTaskId)}/file/move`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${tokenA}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ from: 'buggy.py', to: 'src/fixed.py' }),
      }
    )
  ).json();
  assert.equal(moveRes.success, true);
  assert.equal(moveRes.data.from, 'buggy.py');
  assert.equal(moveRes.data.to, 'src/fixed.py');

  const okRun = await (
    await fetch(
      `${apiBaseUrl}/api/work/tasks/${encodeURIComponent(workTaskId)}/command`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${tokenA}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ command: 'python3 src/fixed.py' }),
      }
    )
  ).json();
  assert.equal(okRun.data.exitCode, 0);
  assert.ok(okRun.data.stdout.includes('PYTHON_REPAIRED_OK'));

  // Delete file
  const delRes = await (
    await fetch(
      `${apiBaseUrl}/api/work/tasks/${encodeURIComponent(workTaskId)}/file?path=${encodeURIComponent('src/fixed.py')}`,
      {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${tokenA}` },
      }
    )
  ).json();
  assert.equal(delRes.success, true);
  assert.equal(delRes.data.path, 'src/fixed.py');

  // Node.js execution
  await fetch(
    `${apiBaseUrl}/api/work/tasks/${encodeURIComponent(workTaskId)}/file?path=calc.mjs`,
    {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${tokenA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        content:
          'import assert from "node:assert/strict"; assert.equal(2+2, 4); console.log("NODE_TEST_PASS");\n',
      }),
    }
  );
  const nodeRun = await (
    await fetch(
      `${apiBaseUrl}/api/work/tasks/${encodeURIComponent(workTaskId)}/command`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${tokenA}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ command: 'node calc.mjs' }),
      }
    )
  ).json();
  assert.equal(nodeRun.data.exitCode, 0);
  assert.ok(nodeRun.data.stdout.includes('NODE_TEST_PASS'));

  // Live Python HTTP preview routed through workPreviewProxyService (/api/work/previews/...)
  await fetch(
    `${apiBaseUrl}/api/work/tasks/${encodeURIComponent(workTaskId)}/file?path=app.py`,
    {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${tokenA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        content: [
          'import http.server, os',
          'port = int(os.environ.get("PORT", "8000"))',
          'class Handler(http.server.BaseHTTPRequestHandler):',
          '    def do_GET(self):',
          '        body = b"<!doctype html><html><body>Stage3 Live Python Server</body></html>"',
          '        self.send_response(200)',
          '        self.send_header("Content-Type", "text/html")',
          '        self.send_header("Content-Length", str(len(body)))',
          '        self.end_headers()',
          '        self.wfile.write(body)',
          '    def log_message(self, *args): pass',
          'http.server.HTTPServer(("127.0.0.1", port), Handler).serve_forever()',
        ].join('\n'),
      }),
    }
  );
  const startPrevRes = await fetch(
    `${apiBaseUrl}/api/work/tasks/${encodeURIComponent(workTaskId)}/preview/start`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ command: 'python3 -u app.py' }),
    }
  );
  assert.equal(startPrevRes.status, 200);
  const previewTask = (await startPrevRes.json()).data;
  assert.equal(previewTask.previewStatus, 'running');
  assert.ok(previewTask.previewUrl?.startsWith('/api/work/previews/'));

  const previewHtmlRes = await fetch(`${apiBaseUrl}${previewTask.previewUrl}`);
  assert.equal(previewHtmlRes.status, 200);
  const previewHtml = await previewHtmlRes.text();
  assert.ok(previewHtml.includes('Stage3 Live Python Server'));

  const stopPrevRes = await fetch(
    `${apiBaseUrl}/api/work/tasks/${encodeURIComponent(workTaskId)}/preview/stop`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenA}` },
    }
  );
  assert.equal(stopPrevRes.status, 200);
  assert.equal((await stopPrevRes.json()).data.previewStatus, 'stopped');
});

test('4. Persistent session binding survives reloads across follow-ups', async () => {
  const sess = await chatService.createSession(
    'stage3-coder-32b',
    'Persistence Session',
    userA.id,
    undefined,
    { providerType: 'plugin', providerId: 'stage3-loopback-coder' }
  );
  const snap1 = (
    await (
      await fetch(
        `${apiBaseUrl}/api/chat/sessions/${encodeURIComponent(sess.id)}/workspace`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${tokenA}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ enabled: true }),
        }
      )
    ).json()
  ).data;
  await fetch(
    `${apiBaseUrl}/api/work/tasks/${encodeURIComponent(snap1.workTaskId)}/file?path=README.md`,
    {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${tokenA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ content: '# Persisted\n' }),
    }
  );

  // Re-enabling / reloading returns exact same workTaskId and files
  const snap2 = (
    await (
      await fetch(
        `${apiBaseUrl}/api/chat/sessions/${encodeURIComponent(sess.id)}/workspace`,
        { headers: { Authorization: `Bearer ${tokenA}` } }
      )
    ).json()
  ).data;
  assert.equal(snap2.enabled, true);
  assert.equal(snap2.workTaskId, snap1.workTaskId);
  assert.ok(snap2.files.some(f => f.path === 'README.md'));
});

test('5. Direct chat mode: real tool loop writes, hits error, patches, runs, previews, and keeps workTaskId on follow-up', async () => {
  const sess = await chatService.createSession(
    'stage3-coder-32b',
    'Direct Mode Workspace Chat',
    userA.id,
    undefined,
    { providerType: 'plugin', providerId: 'stage3-loopback-coder' }
  );

  fakeServerMode = 'direct-fix';
  const assistantId1 = 'stage3-direct-assist-1';
  const gen1 = await fetch(
    `${apiBaseUrl}/api/chat/sessions/${encodeURIComponent(sess.id)}/generations`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        message: 'Create a Python app with preview and verify it runs.',
        userMessageId: 'stage3-direct-user-1',
        assistantMessageId: assistantId1,
        executionMode: 'direct',
        workspaceEnabled: true,
      }),
    }
  );
  if (gen1.status !== 202) {
    assert.fail(`Expected 202 from /generations, got ${gen1.status}: ${await gen1.text()}`);
  }

  const { session: reloaded1, message: msg1 } = await waitForGenerationDone(
    sess.id,
    tokenA,
    assistantId1
  );
  const workTaskId = reloaded1.settings?.workTaskId;
  assert.ok(workTaskId, 'Session should persist bound workTaskId');
  assert.equal(msg1.providerMetadata?.workTaskId, workTaskId);
  assert.equal(msg1.providerMetadata?.previewStatus, 'running');
  assert.ok(msg1.providerMetadata?.previewUrl?.startsWith('/api/work/previews/'));

  // Real preview server started by model tool call is live over HTTP!
  const prevResp = await fetch(`${apiBaseUrl}${msg1.providerMetadata.previewUrl}`);
  assert.equal(prevResp.status, 200);
  const prevText = await prevResp.text();
  assert.ok(prevText.includes('Direct Mode Live Preview OK'));

  // Follow-up turn uses exact same workTaskId and sees previously created app.py
  fakeServerMode = 'direct-followup';
  const assistantId2 = 'stage3-direct-assist-2';
  const gen2 = await fetch(
    `${apiBaseUrl}/api/chat/sessions/${encodeURIComponent(sess.id)}/generations`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        message: 'Inspect app.py we just created.',
        userMessageId: 'stage3-direct-user-2',
        assistantMessageId: assistantId2,
        executionMode: 'direct',
        workspaceEnabled: true,
      }),
    }
  );
  assert.equal(gen2.status, 202);
  const { session: reloaded2, message: msg2 } = await waitForGenerationDone(
    sess.id,
    tokenA,
    assistantId2
  );
  assert.equal(reloaded2.settings?.workTaskId, workTaskId);
  assert.ok(msg2.content.includes('exists=true'));

  // Cleanly stop preview
  await fetch(
    `${apiBaseUrl}/api/work/tasks/${encodeURIComponent(workTaskId)}/preview/stop`,
    { method: 'POST', headers: { Authorization: `Bearer ${tokenA}` } }
  );
});

test('6. Auto mode: Stage 1 routing resolves healthy coder model and runs workspace tools', async () => {
  await syncUnifiedCatalogForUser(userA.id, defaultSupervisorService);
  const sess = await chatService.createSession(
    'nonexistent-model',
    'Auto Mode Workspace Chat',
    userA.id,
    undefined,
    { providerType: 'ollama' }
  );

  fakeServerMode = 'auto-mode';
  const assistantId = 'stage3-auto-assist-1';
  const gen = await fetch(
    `${apiBaseUrl}/api/chat/sessions/${encodeURIComponent(sess.id)}/generations`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        message: 'Write and execute auto_check.mjs using Node in the workspace.',
        userMessageId: 'stage3-auto-user-1',
        assistantMessageId: assistantId,
        executionMode: 'auto',
        workspaceEnabled: true,
      }),
    }
  );
  assert.equal(gen.status, 202);
  const { session: reloaded, message: msg } = await waitForGenerationDone(
    sess.id,
    tokenA,
    assistantId
  );
  assert.ok(reloaded.settings?.workTaskId);
  assert.ok(msg.content.includes('AUTO_WORKSPACE_NODE_OK'));
});

test('7. Decision Supervisor mode: executes workspace tools and persists workTaskId & output', async () => {
  await syncUnifiedCatalogForUser(userA.id, defaultSupervisorService);
  const sess = await chatService.createSession(
    'stage3-coder-32b',
    'Decision Mode Workspace Chat',
    userA.id,
    undefined,
    { providerType: 'plugin', providerId: 'stage3-loopback-coder' }
  );

  fakeServerMode = 'decision';
  const decRes = await fetch(`${apiBaseUrl}/api/fusion/decision/execute`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${tokenA}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      prompt: 'Build calc.py and execute it with python3.',
      sessionId: sess.id,
      userMessageId: 'stage3-dec-user-1',
      assistantMessageId: 'stage3-dec-assist-1',
      workspaceEnabled: true,
    }),
  });
  if (decRes.status !== 201) {
    assert.fail(`Expected 201 from /decision/execute, got ${decRes.status}: ${await decRes.text()}`);
  }
  const decJson = await decRes.json();
  assert.equal(decJson.success, true);
  const record = decJson.data;
  assert.equal(record.status, 'completed');
  assert.ok(record.workspace?.workTaskId);
  assert.ok(record.finalOutput?.includes('DECISION_CALC_OK'));

  // File physically exists in workspace on disk
  const fileRes = await fetch(
    `${apiBaseUrl}/api/work/tasks/${encodeURIComponent(record.workspace.workTaskId)}/file?path=calc.py`,
    { headers: { Authorization: `Bearer ${tokenA}` } }
  );
  assert.equal(fileRes.status, 200);
  const fileJson = await fileRes.json();
  assert.ok(fileJson.data.content.includes('DECISION_CALC_OK'));
});

test('8. Fusion mode: parallel workers safely write to serialized workspace via lock', async () => {
  await syncUnifiedCatalogForUser(userA.id, defaultSupervisorService);
  const sess = await chatService.createSession(
    'stage3-coder-32b',
    'Fusion Mode Workspace Chat',
    userA.id,
    undefined,
    { providerType: 'plugin', providerId: 'stage3-loopback-coder' }
  );

  fakeServerMode = 'fusion';
  const fusRes = await fetch(`${apiBaseUrl}/api/fusion/supervisor/execute`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${tokenA}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      prompt: 'Create lib.mjs and NOTES.md inside our shared project workspace.',
      sessionId: sess.id,
      userMessageId: 'stage3-fus-user-1',
      assistantMessageId: 'stage3-fus-assist-1',
      workspaceEnabled: true,
      includeSynthesis: true,
    }),
  });
  if (fusRes.status !== 201) {
    assert.fail(`Expected 201 from /supervisor/execute, got ${fusRes.status}: ${await fusRes.text()}`);
  }
  const fusJson = await fusRes.json();
  assert.equal(fusJson.success, true);
  const record = fusJson.data;
  assert.equal(record.status, 'completed');
  const wtId = record.workspace?.workTaskId;
  assert.ok(wtId);

  const listRes = await (
    await fetch(
      `${apiBaseUrl}/api/work/tasks/${encodeURIComponent(wtId)}/files`,
      { headers: { Authorization: `Bearer ${tokenA}` } }
    )
  ).json();
  const entries = Array.isArray(listRes.data)
    ? listRes.data
    : listRes.data?.entries || [];
  const names = entries.map(f => f.path);
  const diag = JSON.stringify({
    names,
    planSummary: record.planSummary,
    workers: (record.workers || []).map(w => ({
      id: w.taskId,
      title: w.title,
      status: w.status,
      desc: w.description,
      evidence: w.evidence,
      errors: w.errors,
    })),
    fusionLogs: serverRequestLog.filter(r => r.mode === 'fusion'),
  });
  assert.ok(names.includes('lib.mjs'), `Missing lib.mjs: ${diag}`);
  assert.ok(names.includes('NOTES.md'), `Missing NOTES.md: ${diag}`);
});
