# PRE-STAGE 3: DECISION SUPERVISOR, INTELLIGENT MODEL FAILOVER, FUSION ORCHESTRATION AND LIVE CHAT REPAIR

## 0. Role and authority

You are the principal AI systems architect and implementation engineer for Libre WebUI.

- Project: Libre WebUI v0.47.0
- Workspace: `C:\sasivan\Miochat`
- Verified baseline: `4653ff8882684d4ca506a73105953724a3ccb11c`
- Stage 1 and Stage 2 are implemented and independently checked by ORCA.
- Stage 3 has **not** been approved.

This is a pre-Stage 3 correction and architecture-alignment phase. Audit the existing implementation, research suitable open-source approaches, repair the critical chat experience, and align Decision Mode and Fusion Mode with the requirements below.

Do not begin Stage 3. Do not implement Hermes, OpenClaw, an agent marketplace, or the broader Stage 3 agent ecosystem.

Preserve existing features, security, user data, provider configurations, Stage 1 UI and completed Stage 5 backend capabilities.

### Strict constraints

- ₹0 external API spend. No paid APIs, subscriptions, hosted inference or paid services.
- Do not require Gemini API calls for development or verification.
- Use existing provider integrations and credentials.
- Use deterministic local/mock adapters for tests.
- Do not add dependencies without proving they are necessary.
- Do not replace the existing gateway with LiteLLM or another proxy.
- Do not weaken authentication, sandboxing, SSRF protections or user isolation.
- Do not overwrite user databases or environment files.

---

## 1. Product requirements: Decision Mode and Fusion Mode

The application can have multiple providers and multiple API keys per provider. Each provider may expose dozens of models. The same model family may appear through different endpoints, credentials or deployments, with different context limits, output limits, capabilities, latency, reliability, quotas and pricing.

Users must not have to compare hundreds of model entries manually for every task. They should choose a high-level execution mode while the system selects suitable underlying deployments.

### Decision Mode

Decision Mode is a supervisory AI system. It understands the task, plans it, selects appropriate worker models, delegates work, monitors execution, reviews results and requests corrections until explicit completion criteria are met.

The Decision Supervisor has a primary model and ordered backup models. If the primary fails or becomes unavailable, another qualified supervisor model takes over. Every worker also has its own backup pool.

The supervisor is an orchestrator, not necessarily the model that performs every specialist task.

### Fusion Mode

Fusion is a supervisory multi-model orchestration system. The supervisor decomposes a task into independent or complementary subtasks, assigns them to workers and runs eligible workers concurrently.

Each worker has its own primary model and backup pool. The supervisor monitors workers, handles failures, collects results, checks integration and consistency, requests corrections and produces the final response.

Fusion must perform genuine parallel work. It must not merely send the identical prompt to several models and concatenate their answers.

Decision and Fusion must share reliable model-registry, execution, failover, cancellation and persistence foundations.

---

## 2. Phase A: Architecture audit

Inspect the actual source code before implementing changes. Read project documentation, Stage 1 and Stage 2 reports, ORCA reports and defect register, deployment readiness and local deployment acceptance reports, gateway/provider adapters, model registry, router/planner, Fusion engine, chat routes, SSE transport, frontend chat transport, attachment processing, persistence and tests.

Investigate these known ORCA findings:

1. `ORCA-S1-001`: Home and `/models` show zero models while Fusion intelligence reports 59.
2. `ORCA-S1-002`: `pluginApi.ts` requests `/api/plugins/status`, while backend exposes `/status/all`.
3. `ORCA-SEC-001`: high-severity `ws` dependency advisory.
4. `ORCA-S2-001`: cost-aware routing may report `substituted: false` after switching models.
5. `ORCA-TEST-001`: flaky session transport assertion.
6. `ORCA-WIN-001`: Windows SQLite WAL cleanup EBUSY.

Reproduce the critical chat defect:
- User selects a model or execution mode.
- User enters a prompt and attaches an image or other media.
- User sends the message.
- Chat remains loading or running indefinitely without a meaningful response.

Trace the complete path from composer through attachment resolution, routing, provider adapter, stream parser, frontend transport, persistence and rendered assistant message. Do not assume passing unit tests proves the live path works.

Create `docs/PRE_STAGE_3_ARCHITECTURE_AUDIT.md` with existing architecture, actual versus intended behaviour, missing/conflicting capabilities, severity, proposed corrections, affected files/routes, dependencies and security implications. Do not begin large refactoring before this audit.

---

## 3. Phase B: Unified model and deployment registry

Build on the existing five-plane intelligence registry.

### 3.1 Three distinct identities

**Canonical model family:** underlying model family and version. Do not treat every API key or endpoint as a different model family.

**Model deployment:** the actual execution target, including provider, endpoint/deployment, provider-specific model ID, credential/account reference, region/deployment identifier where relevant, API compatibility and deployment status. Never expose credential contents. Different deployments of the same family must remain distinguishable.

**Capability profile:** maintain per-deployment values for:
- Context window and maximum output tokens.
- Input/output modalities.
- Reasoning support.
- Tool calling and structured output.
- Streaming.
- Image, audio and video capabilities where actually supported.
- Embeddings.
- Rate limits and quota.
- Pricing.
- Latency and success/failure observations.
- Evidence, confidence and last-verified timestamp.

Retain the five evidence planes:
1. Declared.
2. Provider-reported.
3. Benchmark.
4. Runtime-observed.
5. User feedback.

Never convert missing evidence into verified capability. Never infer one deployment's context limit or capabilities from another deployment of the same model family.

### 3.2 Catalogue behaviour

- Group duplicate model families.
- Show expandable deployments.
- Identify provider/account clearly without exposing secrets.
- Preserve differences in context, limits and capabilities.
- Show which deployment the router selected.
- Provide search and capability filters.
- Distinguish unavailable deployments from missing models.
- Label unknown pricing and context as unknown, never invent values.

Fix `ORCA-S1-001` at the source: establish one consistent registry for Home, `/models`, model selector, Decision and Fusion. Do not merely change the displayed count.

---

## 4. Phase C: Decision Supervisor

Implement Decision Mode as a real supervisory orchestration system.

### 4.1 Supervisor responsibilities

The supervisor must:
1. Receive the request and relevant conversation context.
2. Understand the intended outcome and input modalities.
3. Determine complexity and required capabilities.
4. Decide whether one or multiple workers are needed.
5. Produce a structured execution plan.
6. Select suitable worker deployments.
7. Execute and monitor workers.
8. Collect structured results and evidence.
9. Verify results against the original task.
10. Request targeted corrections when needed.
11. Decide whether another cycle is necessary.
12. Produce the final answer.

### 4.2 Decision model pool

Provide:
- Primary supervisor deployment.
- Ordered backup deployments.
- Eligibility and capability requirements.
- Context requirements.
- Minimum reliability requirements.
- Timeout policy.
- Health and cooldown state.
- Last success and failure.
- Administrator override and pinning.

Select the recommended primary using evidence, not hardcoded model-brand assumptions. Evaluate reasoning/planning, context, structured output, tool reliability, instruction following, relevant modalities, observed reliability, latency, quota and known pricing.

Do not rank a model highly solely because its provider markets it as a flagship model.

### 4.3 Supervisor failover

On failure:
- Classify the error and determine whether retry is appropriate.
- Respect provider retry instructions.
- Mark unhealthy deployments and apply cooldown.
- Activate the next eligible backup.
- Preserve execution state and resume from a safe checkpoint.
- Record and expose the switch.

If all backups fail, stop cleanly and explain why. Never retry indefinitely or lose completed worker results when the supervisor changes models.

### 4.4 Worker records and correction loop

Each worker assignment needs task ID, parent execution ID, task description, input references, required capabilities, selected deployment, backup pool, status, timeout, output, evidence, errors and completion criteria.

Workers should return structured results, not dump their entire transcript into the supervisor context.

The supervisor must be able to accept, clarify, correct, reassign, fail or stop a worker. Bound correction cycles, total execution time, worker calls, token budget where available and retry attempts. Define explicit stopping conditions. Do not promise unlimited self-improvement.

---

## 5. Phase D: Fusion supervisor and parallel workers

Use the same supervisor and failover foundation.

### 5.1 Planning and decomposition

The supervisor decides the goal, independent and dependent subtasks, specialist capabilities, worker count, whether Fusion is beneficial, integration strategy and verification criteria.

Do not create ten workers automatically. Start with a configurable default maximum concurrency of five. Permit higher concurrency only when explicitly configured and supported by quotas/resources. Design to support five to ten workers without assuming every provider/account can sustain that load.

### 5.2 Focused worker assignments

Give each worker a focused task and only the context it needs. For a coding task, possible roles include architecture inspection, implementation proposal, security review, test creation/review and integration validation. These are examples, not fixed roles.

Do not allow workers to edit the same shared files concurrently without conflict-safe integration. Use isolated workspaces, branches, patches or existing verified mechanisms. Do not invent file-editing capabilities that the application does not have.

### 5.3 Genuine concurrency

- Start independent workers concurrently.
- Give each worker its own execution state, primary deployment and ordered backups.
- Give each worker an individual timeout and cancellation path.
- Stream worker progress and collect results independently.
- Preserve completed results when another worker fails.

Prove concurrency with synchronized test adapters and execution timestamps. Multiple result cards are not proof of parallel execution.

### 5.4 Worker-specific failover

Every worker must have its own backup pool.

Example:
- Fusion supervisor: primary plus supervisor backups.
- Worker A: A1, then A2, then A3.
- Worker B: B1, then B2, then B3.
- Worker C: C1, then C2.

If Worker B is rate-limited, only Worker B should fail over. Workers A and C continue. The supervisor receives the new deployment identity and continues the same task. Do not restart all workers unless the plan itself must change.

### 5.5 Integration and verification

Distinguish individual outputs, evidence, contradictions, duplicate findings, missing subtasks, failures, incomplete results, integrated result and verification outcome.

For code, use available tests and actual artifacts. For research, preserve source references. For image and multimodal tasks, verify that the selected deployments support the required input/output modalities. Disclose incomplete or failed subtasks accurately.

---

## 6. Phase E: Shared intelligent failover engine

Use one shared failover service for Decision supervisor/workers, Fusion supervisor/workers and ordinary routed chat where enabled.

| Error | Required behaviour |
|---|---|
| Rate limit | Respect `Retry-After`, then try eligible backup |
| Context overflow | Select a deployment with sufficient context |
| Authentication failure | Quarantine the failing credential/deployment |
| Provider outage | Switch deployment |
| Timeout | Apply bounded retry and failover |
| Unsupported modality | Select a compatible deployment |
| Unsupported tool call | Select compatible deployment or safe fallback |
| Invalid request | Do not blindly retry |
| Content refusal | Do not retry to evade provider policy |
| Partial stream failure | Preserve partial state; prevent duplicate appended output |
| Cancellation | Stop remaining work and preserve completed results |

Also implement per-deployment cooldown, per-account quota awareness where available, provider-specific retry limits, global execution timeout, appropriate backoff with jitter, no duplicated nested retry loops, no retries after cancellation, idempotent execution records, clear failure reasons and accurate actual model attribution.

Never report an unconfirmed backup as activated. Never silently downgrade to a deployment that lacks required capabilities.

---

## 7. Phase F: Repair chat execution and streaming

This is the highest-priority user-facing fix. Do not solve it with a decorative loading animation.

Trace:

`Frontend composer → validation → attachment resolution → conversation context → execution mode → deployment resolution → provider adapter → provider response → stream parser → frontend transport → persisted assistant message → rendered chat UI`

Identify and fix the actual failure point.

### 7.1 Explicit message lifecycle

Support:
- Draft.
- Submitted.
- Queued.
- Planning.
- Selecting model.
- Executing.
- Streaming.
- Reviewing.
- Correction requested.
- Retrying/failover.
- Completed.
- Failed.
- Cancelled.

Transitions must reflect real backend events. Never show indefinite thinking after a provider request has failed.

### 7.2 Live progress UI

Add a compact, expandable status area in the assistant message. Display concise status summaries such as:
- Understanding request.
- Inspecting attachments.
- Planning task.
- Selecting model.
- Starting worker.
- Receiving response.
- Reviewing result.
- Requesting correction.
- Switching to backup.
- Combining worker results.
- Completed.

For Fusion, show worker role, model/deployment, status, progress, elapsed time, failover and errors. For Decision, distinguish supervisor and worker status.

These are user-facing progress summaries, not private hidden chain-of-thought.

### 7.3 Actual response streaming

- Stream text chunks as they arrive.
- Render partial responses immediately.
- Persist completed content.
- Keep progress events separate from answer text.
- Handle event types, stream termination, network interruption, malformed events and provider failures.
- Handle cancellation.
- Prevent duplicate chunks and duplicate assistant messages.
- Preserve conversation ordering.
- Prevent concurrent requests from corrupting the same message.

Reuse the existing SSE/streaming architecture if reliable. Do not add an overlapping streaming framework unnecessarily.

### 7.4 Multimodal chat

Test text-only, image plus prompt, multiple images, PDF/document, audio and video where supported, and mixed attachments.

Inspect actual attachment types and deployment capabilities. Never send an image to a text-only deployment or silently drop attachments during failover. If no eligible deployment exists, explain the missing capability.

### 7.5 Cancellation and recovery

Provide a visible Stop control that stops backend execution, aborts provider requests where supported, stops remaining Fusion workers, prevents judge/synthesis after cancellation, preserves completed worker results and permits safe retry without duplicate submissions.

### 7.6 Chat transport tests

Investigate the flaky `sessionTransport.test.ts` assertion. Test active requests, multiple messages, chunks, completion, failure, timeout, cancellation, retry, failover, image attachment, long-running execution and browser navigation/recovery.

HTTP 200 alone does not prove that a rendered assistant response reached the user.

---

## 8. Phase G: Model-role management UI

Using the existing UI architecture, expose these roles:
1. Ordinary Chat.
2. Decision Supervisor.
3. Decision Supervisor Backups.
4. Decision Workers.
5. Fusion Supervisor.
6. Fusion Supervisor Backups.
7. Fusion Workers.
8. Judge/Reviewer, if enabled.
9. Synthesizer, if enabled.
10. Image Generation.
11. Vision/Understanding.
12. Audio/Transcription, where supported.

Use shared model pools and reusable role assignments, not unrelated configuration systems.

Support automatic selection, administrator-selected primary, ordered backups, capability filters, pinning, health status, deployment inspection, fallback history and reset to recommended configuration.

Normal users should choose:
- Chat.
- Decision.
- Fusion.

Optional advanced selection may include automatic selection, preferred model family, preferred provider and advanced deployment selection.

Respect explicit manual selection. If it is unavailable or incompatible, explain why before substituting.

---

## 9. Phase H: Execution visualization

Add an optional expandable execution inspector.

**Decision:** supervisor selection, plan, worker assignments, active worker, backup switches, review cycles and final verification.

**Fusion:** supervisor, worker graph, parallel status, individual outputs, failures/backups, integration, judge/reviewer and final synthesis.

Use clear states: pending, running, streaming, completed, failed, retrying, switched to backup and cancelled.

Do not overload the normal chat interface.

---

## 10. Phase I: Open-source research

Research and evaluate before adding dependencies:

1. **LangGraph:** supervisor architecture, parallel workers, stateful orchestration, checkpointing, streaming, cancellation and human approval.
2. **LiteLLM:** retries, fallbacks, deployment groups, cooldowns and capability/provider routing. Reference only; do not automatically replace the existing gateway.
3. **OpenRouter routing documentation:** provider/model fallback, context-length fallback and actual deployment attribution.
4. **Vercel AI SDK streaming:** UI streaming states, message lifecycle, tool/status events and cancellation.

For each, evaluate license, dependencies, runtime requirements, integration complexity, compatibility, security implications and whether existing code can provide the capability.

Do not blindly install a framework. Prefer smaller, safer integration with the existing architecture.

Create `docs/PRE_STAGE_3_OPEN_SOURCE_RESEARCH.md`.

---

## 11. Phase J: Testing and verification

Use deterministic zero-cost adapters. Do not use paid inference.

### Model registry
- Duplicate family grouping.
- Different deployment context limits and capabilities.
- Multiple credentials.
- Provider outage.
- Unknown pricing.
- Missing evidence.
- Registry consistency across Home, `/models`, Chat and Fusion.

### Decision Supervisor
- Primary success, rate limit, timeout, authentication failure and context overflow.
- Backup activation and all backups exhausted.
- Worker success and worker failover.
- Iterative correction and maximum iteration limit.
- Cancellation and checkpoint resume.

### Fusion
- Two workers and five workers in parallel.
- Configured higher concurrency.
- Different subtasks.
- Worker-specific backup.
- One worker fails while others continue.
- Worker cancellation.
- Supervisor backup.
- Contradictory/missing outputs.
- Integration failure.
- Review/correction.
- Final synthesis and execution history.

Use synchronized adapters to prove real concurrency.

### Chat
- Text response.
- Image plus prompt.
- Multiple attachments.
- Unsupported attachment.
- Provider error and model failover.
- Streaming and interruption.
- Cancellation and retry.
- Persistence.
- Browser refresh during execution.
- Duplicate-submission prevention.

Verify the actual browser experience.

### Security
- Authentication on protected endpoints.
- Execution ownership and no cross-user access.
- Credential encryption/redaction.
- SSRF protections.
- Attachment ownership.
- No secrets in logs/responses.
- Safe worker output handling.
- Resource limits and cancellation enforcement.
- Dependency audit.

Resolve `ORCA-SEC-001` and rerun relevant checks. Do not apply a downgrade or override without compatibility and dependency-tree verification.

Run focused tests for modified areas. Do not repeatedly run every historical suite for each small batch. At the end of this complete correction phase, perform one comprehensive cross-stage regression and production build.

---

## 12. Acceptance criteria

The phase is incomplete unless all are demonstrated:

1. Model catalogue consistent across Home, `/models`, Chat and Fusion.
2. Duplicate model families grouped without losing deployment differences.
3. Decision Supervisor has primary and ordered backups.
4. Decision workers have independent backup pools.
5. Supervisor failover preserves execution state.
6. Fusion decomposes tasks into meaningful subtasks.
7. Fusion performs genuine parallel execution.
8. Every Fusion worker has its own backup pool.
9. One worker failure does not unnecessarily restart others.
10. Supervisor can inspect results and request corrections.
11. Execution has bounded limits and explicit completion criteria.
12. Normal chat streams visible responses.
13. Image attachments work or produce explicit errors.
14. Stop/cancel actually stops execution.
15. Progress events reflect real backend states.
16. Execution outcomes persist correctly.
17. Security and user ownership remain intact.
18. No paid API spend during verification.
19. The `ws` security advisory is resolved.
20. Existing Stage 1 and Stage 2 functionality remains intact.

Mocked execution verifies orchestration contracts, not live provider inference. Label evidence accurately.

---

## 13. Reports and handoff

Create:
- `docs/PRE_STAGE_3_ARCHITECTURE_AUDIT.md`
- `docs/PRE_STAGE_3_OPEN_SOURCE_RESEARCH.md`
- `docs/PRE_STAGE_3_MODEL_REGISTRY_REPORT.md`
- `docs/PRE_STAGE_3_DECISION_SUPERVISOR_REPORT.md`
- `docs/PRE_STAGE_3_FUSION_ORCHESTRATION_REPORT.md`
- `docs/PRE_STAGE_3_FAILOVER_REPORT.md`
- `docs/PRE_STAGE_3_CHAT_STREAMING_REPORT.md`
- `docs/PRE_STAGE_3_SECURITY_REPORT.md`
- `docs/PRE_STAGE_3_TEST_REPORT.md`
- `docs/PRE_STAGE_3_FINAL_ACCEPTANCE_REPORT.md`

For each requirement, report implementation status, source files, actual behaviour, test evidence, PASS/FAIL/BLOCKED and limitations.

Capture screenshots of model catalogue, Decision configuration/execution/failover, Fusion worker graph/concurrency/worker failover, review/correction, live streaming chat, image attachment chat and failed/cancelled states.

If GitHub synchronization is available, push changes and record exact commit SHA. If interactive authorization is required, stop and provide precise manual synchronization steps.

---

## 14. Stop conditions

- Do not begin Stage 3.
- Do not implement Hermes, OpenClaw, agent marketplace or additional Stage 3 capabilities.
- Do not deploy publicly or alter DNS.
- Do not add paid infrastructure.
- Do not expose credentials.
- Do not claim completion while critical chat functionality remains broken.

Stop after this pre-Stage 3 correction phase. Provide the final acceptance report, remaining defects, test evidence, GitHub commit SHA if synchronized, and manual testing instructions.

Wait for explicit user approval before starting Stage 3.
