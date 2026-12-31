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
 * Persistent storage for model-role assignments, ordered backup pools,
 * fallback history, and Decision/Fusion supervisor execution records.
 */
export const POSTGRES_SUPERVISOR_PERSISTENCE_SQL = `CREATE TABLE IF NOT EXISTS supervisor_role_assignments (
  user_id text NOT NULL,
  role text NOT NULL,
  mode text NOT NULL,
  primary_deployment_key text,
  backup_deployment_keys_json text NOT NULL,
  preferred_providers_json text NOT NULL,
  capability_filters_json text NOT NULL,
  worker_backup_pools_json text NOT NULL DEFAULT '{}',
  updated_at text NOT NULL,
  PRIMARY KEY (user_id, role)
);

CREATE TABLE IF NOT EXISTS supervisor_role_fallbacks (
  id bigserial PRIMARY KEY,
  user_id text NOT NULL,
  role text NOT NULL,
  from_deployment_key text NOT NULL,
  to_deployment_key text NOT NULL,
  reason text NOT NULL,
  at text NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_supervisor_role_fallbacks_user_id
  ON supervisor_role_fallbacks(user_id, id DESC);

CREATE TABLE IF NOT EXISTS supervisor_executions (
  execution_id text PRIMARY KEY,
  user_id text NOT NULL,
  owner_hash text NOT NULL,
  mode text NOT NULL,
  status text NOT NULL,
  created_at text NOT NULL,
  updated_at text NOT NULL,
  finished_at text,
  record_json text NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_supervisor_executions_user_mode_created
  ON supervisor_executions(user_id, mode, created_at DESC);`;

const version = 32;
const name = 'supervisor-persistence';

export const POSTGRES_SUPERVISOR_PERSISTENCE_MIGRATION: PostgresMigration =
  Object.freeze({
    version,
    name,
    checksum: createHash('sha256')
      .update(`${version}\n${name}\n${POSTGRES_SUPERVISOR_PERSISTENCE_SQL}`)
      .digest('hex'),
    sql: POSTGRES_SUPERVISOR_PERSISTENCE_SQL,
    rollbackPlan:
      'DROP TABLE IF EXISTS supervisor_executions; ' +
      'DROP TABLE IF EXISTS supervisor_role_fallbacks; ' +
      'DROP TABLE IF EXISTS supervisor_role_assignments; ' +
      'delete ledger row 32.',
    minimumCompatibleVersion: 31,
  });
