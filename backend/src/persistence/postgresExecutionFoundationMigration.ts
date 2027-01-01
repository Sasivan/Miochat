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

import { createHash } from 'node:crypto';
import type { PostgresMigration } from './postgresMigrationTypes.js';

/**
 * Stage 2 Batch 1 shared execution foundation tables:
 * - `model_health_state`: durable per-deployment health & bounded cooldowns.
 * - `unified_execution_requests`: durable 10-state lifecycle machine for
 *   Manual, Auto, Decision, and Fusion requests + startup orphan recovery.
 */
export const POSTGRES_EXECUTION_FOUNDATION_SQL = `CREATE TABLE IF NOT EXISTS model_health_state (
  deployment_key text PRIMARY KEY,
  provider_id text NOT NULL,
  model_id text NOT NULL,
  health_state text NOT NULL,
  successes integer NOT NULL DEFAULT 0,
  total_requests integer NOT NULL DEFAULT 0,
  consecutive_failures integer NOT NULL DEFAULT 0,
  ema_latency_ms double precision NOT NULL DEFAULT 1500,
  last_success_at text,
  last_failure_at text,
  last_failure_category text,
  cooldown_started_at text,
  cooldown_until_ms bigint NOT NULL DEFAULT 0,
  last_health_check_at text,
  updated_at text NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_model_health_provider
  ON model_health_state(provider_id, cooldown_until_ms);

CREATE TABLE IF NOT EXISTS unified_execution_requests (
  request_id text PRIMARY KEY,
  trace_id text NOT NULL,
  user_id text NOT NULL,
  session_id text,
  assistant_message_id text,
  mode text NOT NULL,
  state text NOT NULL,
  requested_deployment_key text,
  selected_deployment_key text,
  actual_deployment_key text,
  fallback_occurred integer NOT NULL DEFAULT 0,
  workspace_task_id text,
  idempotency_key text,
  error_category text,
  error_message text,
  terminal_reason text,
  ttft_ms double precision,
  latency_ms double precision,
  usage_json text,
  has_non_idempotent_tools integer NOT NULL DEFAULT 0,
  events_json text NOT NULL DEFAULT '[]',
  created_at text NOT NULL,
  updated_at text NOT NULL,
  finished_at text
);

CREATE INDEX IF NOT EXISTS idx_unified_exec_user_created
  ON unified_execution_requests(user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_unified_exec_state
  ON unified_execution_requests(state);`;

const version = 33;
const name = 'execution-foundation';

export const POSTGRES_EXECUTION_FOUNDATION_MIGRATION: PostgresMigration =
  Object.freeze({
    version,
    name,
    checksum: createHash('sha256')
      .update(`${version}\n${name}\n${POSTGRES_EXECUTION_FOUNDATION_SQL}`)
      .digest('hex'),
    sql: POSTGRES_EXECUTION_FOUNDATION_SQL,
    rollbackPlan:
      'DROP TABLE IF EXISTS unified_execution_requests; ' +
      'DROP TABLE IF EXISTS model_health_state; ' +
      'delete ledger row 33.',
    minimumCompatibleVersion: 32,
  });
