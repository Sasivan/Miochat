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
 * Append-only PostgreSQL migration v34: Quality Intelligence & Controlled
 * Exploration persistence. Leaves v32 and v33 immutable.
 */
export const POSTGRES_QUALITY_INTELLIGENCE_SQL = `CREATE TABLE IF NOT EXISTS feedback_quality_events (
  event_id text PRIMARY KEY,
  user_id text NOT NULL,
  session_id text NOT NULL,
  message_id text NOT NULL,
  request_id text,
  rating integer NOT NULL CHECK (rating IN (-1, 1)),
  reasons_json text NOT NULL DEFAULT '[]',
  execution_mode text NOT NULL DEFAULT 'direct',
  actual_deployment_key text,
  provider_id text,
  model_id text,
  categories_json text NOT NULL DEFAULT '["general"]',
  routing_decision_json text,
  fallback_used integer NOT NULL DEFAULT 0,
  execution_succeeded integer NOT NULL DEFAULT 1,
  latency_ms double precision,
  prompt_tokens integer,
  completion_tokens integer,
  fusion_attribution_json text,
  exploration_used integer NOT NULL DEFAULT 0,
  created_at bigint NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_fqe_user_msg_created
  ON feedback_quality_events(user_id, message_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_fqe_deployment_created
  ON feedback_quality_events(actual_deployment_key, created_at DESC);

CREATE TABLE IF NOT EXISTS exploration_settings (
  user_id text PRIMARY KEY,
  enabled integer NOT NULL DEFAULT 0,
  rate double precision NOT NULL DEFAULT 0.05 CHECK (rate >= 0 AND rate <= 0.05),
  allow_categories_json text NOT NULL DEFAULT '[]',
  updated_at bigint NOT NULL
);`;

const version = 34;
const name = 'quality-intelligence';

export const POSTGRES_QUALITY_INTELLIGENCE_MIGRATION: PostgresMigration =
  Object.freeze({
    version,
    name,
    checksum: createHash('sha256')
      .update(`${version}\n${name}\n${POSTGRES_QUALITY_INTELLIGENCE_SQL}`)
      .digest('hex'),
    sql: POSTGRES_QUALITY_INTELLIGENCE_SQL,
    rollbackPlan:
      'DROP TABLE IF EXISTS exploration_settings; ' +
      'DROP TABLE IF EXISTS feedback_quality_events; ' +
      'delete ledger row 34.',
    minimumCompatibleVersion: 33,
  });
