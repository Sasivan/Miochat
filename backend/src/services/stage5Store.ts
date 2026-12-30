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
 * Stage 5 persistence façade routed exclusively through the audited
 * backend/src/persistence boundary.
 */

import {
  getStage5SQLiteDatabase,
  type Stage5DatabaseHandle,
  type Stage5StatementHandle,
} from '../persistence/index.js';

export type { Stage5DatabaseHandle, Stage5StatementHandle };

export function getStage5Database(): Stage5DatabaseHandle {
  return getStage5SQLiteDatabase();
}
