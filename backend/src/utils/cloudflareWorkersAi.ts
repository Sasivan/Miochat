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

import type { Plugin } from '../types/index.js';

export const CLOUDFLARE_WORKERS_AI_PLUGIN_ID = 'cloudflare-workers-ai';
const ACCOUNT_ID_PLACEHOLDER = '{ACCOUNT_ID}';
const CLOUDFLARE_ACCOUNT_ID_PATTERN = /^[a-zA-Z0-9_-]{8,64}$/;

export function isCloudflareWorkersAiPlugin(
  plugin: Pick<Plugin, 'id'> & Partial<Pick<Plugin, 'endpoint'>>
): boolean {
  return (
    plugin.id === CLOUDFLARE_WORKERS_AI_PLUGIN_ID ||
    (typeof plugin.endpoint === 'string' &&
      plugin.endpoint.includes(ACCOUNT_ID_PLACEHOLDER))
  );
}

export function hasUnresolvedAccountId(endpoint: string): boolean {
  return endpoint.includes(ACCOUNT_ID_PLACEHOLDER);
}

export function validateCloudflareAccountId(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!CLOUDFLARE_ACCOUNT_ID_PATTERN.test(trimmed)) {
    return null;
  }
  return trimmed;
}

/**
 * Substitute `{ACCOUNT_ID}` strictly inside the URL pathname while ensuring
 * scheme, host, and path boundaries remain invariant.
 */
export function applyCloudflareAccountId(
  endpoint: string,
  accountId: unknown
): string {
  if (!endpoint.includes(ACCOUNT_ID_PLACEHOLDER)) {
    return endpoint;
  }
  const validated = validateCloudflareAccountId(accountId);
  if (!validated) {
    return endpoint;
  }
  try {
    const parsed = new URL(endpoint);
    const updatedPathname = parsed.pathname
      .split(ACCOUNT_ID_PLACEHOLDER)
      .join(validated);
    const updated = new URL(endpoint);
    updated.pathname = updatedPathname;
    if (updated.protocol !== parsed.protocol || updated.host !== parsed.host) {
      return endpoint;
    }
    return updated.toString();
  } catch {
    return endpoint;
  }
}
