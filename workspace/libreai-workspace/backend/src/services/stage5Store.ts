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
 * Lazy SQLite schema bootstrapper for Stage 5 tables (custom agents,
 * agent skill bindings, agent execution runs/steps, workflows/runs, and
 * redacted tool execution audit logs).
 *
 * Keeps Libre WebUI's checksum-sealed core migration ledger untouched while
 * guaranteeing transactional ACID persistence and AES-256-GCM field encryption
 * through the active database connection.
 */

import type Database from 'better-sqlite3';
import { getDatabase } from '../db.js';

const initializedDatabases = new WeakSet<Database.Database>();

export function getStage5Database(): Database.Database {
  const db = getDatabase();
  if (!initializedDatabases.has(db)) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS custom_agents (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        name TEXT NOT NULL,
        description TEXT NOT NULL,
        system_prompt TEXT NOT NULL,
        model TEXT,
        provider_id TEXT,
        routing_mode TEXT NOT NULL DEFAULT 'manual',
        task_category TEXT NOT NULL DEFAULT 'general',
        allowed_tools TEXT NOT NULL,
        mcp_server_ids TEXT NOT NULL,
        permission_mode TEXT NOT NULL DEFAULT 'ask',
        max_steps INTEGER NOT NULL DEFAULT 8,
        max_iterations INTEGER NOT NULL DEFAULT 6,
        step_timeout_ms INTEGER NOT NULL DEFAULT 15000,
        enabled INTEGER NOT NULL DEFAULT 1,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_custom_agents_user_updated
        ON custom_agents(user_id, updated_at DESC);

      CREATE TABLE IF NOT EXISTS custom_agent_skills (
        agent_id TEXT NOT NULL,
        skill_id TEXT NOT NULL,
        position INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (agent_id, skill_id),
        FOREIGN KEY (agent_id) REFERENCES custom_agents(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS agent_runs (
        id TEXT PRIMARY KEY,
        agent_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        session_id TEXT,
        status TEXT NOT NULL,
        prompt TEXT NOT NULL,
        final_output TEXT,
        error TEXT,
        iteration_count INTEGER NOT NULL DEFAULT 0,
        step_count INTEGER NOT NULL DEFAULT 0,
        pending_approval TEXT,
        state_json TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        finished_at INTEGER,
        FOREIGN KEY (agent_id) REFERENCES custom_agents(id) ON DELETE CASCADE,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_agent_runs_user_created
        ON agent_runs(user_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_agent_runs_agent_created
        ON agent_runs(agent_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS agent_run_steps (
        id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL,
        step_index INTEGER NOT NULL,
        iteration INTEGER NOT NULL,
        kind TEXT NOT NULL,
        tool_name TEXT,
        status TEXT NOT NULL,
        summary TEXT,
        output TEXT,
        duration_ms INTEGER,
        created_at INTEGER NOT NULL,
        FOREIGN KEY (run_id) REFERENCES agent_runs(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_agent_run_steps_run_index
        ON agent_run_steps(run_id, step_index ASC);

      CREATE TABLE IF NOT EXISTS workflows (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        name TEXT NOT NULL,
        description TEXT NOT NULL,
        steps_json TEXT NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 1,
        max_run_timeout_ms INTEGER NOT NULL DEFAULT 60000,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_workflows_user_updated
        ON workflows(user_id, updated_at DESC);

      CREATE TABLE IF NOT EXISTS workflow_runs (
        id TEXT PRIMARY KEY,
        workflow_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        status TEXT NOT NULL,
        current_step_id TEXT,
        input_json TEXT NOT NULL,
        variables_json TEXT NOT NULL,
        step_results_json TEXT NOT NULL,
        pending_approval TEXT,
        final_output TEXT,
        error TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        finished_at INTEGER,
        FOREIGN KEY (workflow_id) REFERENCES workflows(id) ON DELETE CASCADE,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_workflow_runs_user_created
        ON workflow_runs(user_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_workflow_runs_workflow_created
        ON workflow_runs(workflow_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS tool_execution_audits (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        agent_id TEXT,
        run_id TEXT,
        workflow_run_id TEXT,
        tool_name TEXT NOT NULL,
        source TEXT NOT NULL,
        permission_tier TEXT NOT NULL,
        status TEXT NOT NULL,
        duration_ms INTEGER NOT NULL DEFAULT 0,
        redacted_args TEXT,
        error TEXT,
        created_at INTEGER NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_tool_execution_audits_user_created
        ON tool_execution_audits(user_id, created_at DESC);
    `);
    initializedDatabases.add(db);
  }
  return db;
}
