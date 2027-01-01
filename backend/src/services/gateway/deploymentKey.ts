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
 * Canonical provider-qualified model identity (`providerId:modelId`).
 * Preserves exact provider IDs and model IDs (including model IDs containing
 * colons such as Ollama tags like `ollama:qwen2.5:7b` or slashes such as
 * `openrouter:meta-llama/llama-3.3-70b-instruct`).
 */

export type DeploymentKey = `${string}:${string}`;

export interface ParsedDeploymentKey {
  deploymentKey: DeploymentKey;
  providerId: string;
  modelId: string;
}

export function normalizeProviderId(providerId: string): string {
  return providerId.trim().toLowerCase();
}

export function buildDeploymentKey(
  providerId: string,
  modelId: string
): DeploymentKey {
  const cleanProvider = normalizeProviderId(providerId);
  const cleanModel = modelId.trim();
  if (!cleanProvider) {
    throw new Error('DeploymentKey requires a non-empty providerId.');
  }
  if (!cleanModel) {
    throw new Error('DeploymentKey requires a non-empty modelId.');
  }
  // Avoid double-prefixing if caller already passed `providerId:modelId`.
  const prefix = `${cleanProvider}:`;
  if (cleanModel.toLowerCase().startsWith(prefix)) {
    const stripped = cleanModel.slice(prefix.length).trim();
    if (stripped) {
      return `${cleanProvider}:${stripped}`;
    }
  }
  return `${cleanProvider}:${cleanModel}`;
}

export function parseDeploymentKey(raw: string): ParsedDeploymentKey | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const colonIdx = trimmed.indexOf(':');
  if (colonIdx <= 0 || colonIdx === trimmed.length - 1) return null;
  const providerId = normalizeProviderId(trimmed.slice(0, colonIdx));
  const modelId = trimmed.slice(colonIdx + 1).trim();
  if (!providerId || !modelId) return null;
  return {
    deploymentKey: `${providerId}:${modelId}`,
    providerId,
    modelId,
  };
}

export function isCanonicalDeploymentKey(raw: string): raw is DeploymentKey {
  return parseDeploymentKey(raw) !== null;
}

export interface LegacyResolutionCandidate {
  deploymentKey: DeploymentKey;
  providerId: string;
  modelId: string;
  available?: boolean;
}

/**
 * Safely resolve either a canonical `providerId:modelId` key, a legacy
 * `providerId/modelId` form, or a bare `modelId` against known deployments.
 * Returns `ambiguous: true` when multiple providers expose the same bare
 * model name so callers never silently bind the wrong provider.
 */
export function resolveDeploymentKey(
  raw: string | null | undefined,
  candidates: readonly LegacyResolutionCandidate[],
  preferredProviderId?: string | null
): {
  resolved: ParsedDeploymentKey | null;
  source:
    | 'canonical'
    | 'legacy_slash'
    | 'bare_unique'
    | 'bare_preferred_provider'
    | 'ambiguous'
    | 'unresolved';
  matches: ParsedDeploymentKey[];
} {
  const empty = { resolved: null, source: 'unresolved' as const, matches: [] };
  if (typeof raw !== 'string') return empty;
  const trimmed = raw.trim();
  if (!trimmed) return empty;

  const preferred = preferredProviderId
    ? normalizeProviderId(preferredProviderId)
    : undefined;

  // 1. Canonical `providerId:modelId` check against known candidates first.
  const exactMatch = candidates.find(
    c =>
      c.deploymentKey.toLowerCase() === trimmed.toLowerCase() ||
      buildDeploymentKey(c.providerId, c.modelId).toLowerCase() ===
        trimmed.toLowerCase()
  );
  if (exactMatch) {
    const parsed: ParsedDeploymentKey = {
      deploymentKey: buildDeploymentKey(
        exactMatch.providerId,
        exactMatch.modelId
      ),
      providerId: normalizeProviderId(exactMatch.providerId),
      modelId: exactMatch.modelId.trim(),
    };
    return { resolved: parsed, source: 'canonical', matches: [parsed] };
  }

  // 2. If it parses as `providerId:modelId` with a known provider, preserve it
  // (e.g., Ollama tag `qwen2.5:7b` must NOT be misparsed as provider `qwen2.5`).
  const colonIdx = trimmed.indexOf(':');
  if (colonIdx > 0 && colonIdx < trimmed.length - 1) {
    const maybeProvider = normalizeProviderId(trimmed.slice(0, colonIdx));
    const knownProviders = new Set(
      candidates.map(c => normalizeProviderId(c.providerId))
    );
    if (knownProviders.has(maybeProvider)) {
      const parsed = parseDeploymentKey(trimmed);
      if (parsed) {
        return { resolved: parsed, source: 'canonical', matches: [parsed] };
      }
    }
  }

  // 3. Legacy `providerId/modelId` form when the prefix matches a known provider.
  const slashIdx = trimmed.indexOf('/');
  if (slashIdx > 0 && slashIdx < trimmed.length - 1) {
    const maybeProvider = normalizeProviderId(trimmed.slice(0, slashIdx));
    const maybeModel = trimmed.slice(slashIdx + 1).trim();
    const slashMatch = candidates.find(
      c =>
        normalizeProviderId(c.providerId) === maybeProvider &&
        c.modelId.trim() === maybeModel
    );
    if (slashMatch) {
      const parsed: ParsedDeploymentKey = {
        deploymentKey: buildDeploymentKey(
          slashMatch.providerId,
          slashMatch.modelId
        ),
        providerId: maybeProvider,
        modelId: maybeModel,
      };
      return { resolved: parsed, source: 'legacy_slash', matches: [parsed] };
    }
  }

  // 4. Bare model ID lookup (handles legacy sessions and Ollama tags like `llama3.2:3b`).
  const bareMatches = candidates
    .filter(c => c.modelId.trim() === trimmed)
    .map(c => ({
      deploymentKey: buildDeploymentKey(c.providerId, c.modelId),
      providerId: normalizeProviderId(c.providerId),
      modelId: c.modelId.trim(),
    }));

  if (bareMatches.length === 1) {
    return {
      resolved: bareMatches[0],
      source: 'bare_unique',
      matches: bareMatches,
    };
  }
  if (bareMatches.length > 1) {
    if (preferred) {
      const byPref = bareMatches.find(m => m.providerId === preferred);
      if (byPref) {
        return {
          resolved: byPref,
          source: 'bare_preferred_provider',
          matches: bareMatches,
        };
      }
    }
    return { resolved: null, source: 'ambiguous', matches: bareMatches };
  }

  // 5. Fallback: if a preferred provider was supplied, qualify the bare name.
  if (preferred) {
    const parsed: ParsedDeploymentKey = {
      deploymentKey: buildDeploymentKey(preferred, trimmed),
      providerId: preferred,
      modelId: trimmed,
    };
    return {
      resolved: parsed,
      source: 'bare_preferred_provider',
      matches: [parsed],
    };
  }

  return empty;
}

export function formatDisplayModelIdentity(input: {
  deploymentKey?: string | null;
  providerId?: string | null;
  modelId?: string | null;
}): string {
  if (input.providerId && input.modelId) {
    return buildDeploymentKey(input.providerId, input.modelId);
  }
  if (input.deploymentKey) {
    const parsed = parseDeploymentKey(input.deploymentKey);
    if (parsed) return parsed.deploymentKey;
    return input.deploymentKey.trim();
  }
  return input.modelId?.trim() || 'unknown';
}
