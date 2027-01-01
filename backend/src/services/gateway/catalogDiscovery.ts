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
 * Stale-while-revalidate catalog discovery service.
 *
 * Replaces the brittle 350ms Ollama race that silently returned `[]`.
 * - Returns cached entries immediately whenever available.
 * - Deduplicates concurrent refreshes per `(userId, providerId)`.
 * - Enforces provider-specific timeouts (never blocks the whole app on one
 *   slow provider).
 * - Distinguishes a valid empty catalog (`status: 'empty'`) from an
 *   unavailable/failing provider (`status: 'unavailable'`).
 * - Preserves last-known-good cached models when a refresh fails.
 * - Tracks discovery state separately from per-model runtime health.
 */

export type ProviderDiscoveryStatus =
  | 'idle'
  | 'refreshing'
  | 'ready'
  | 'empty'
  | 'unavailable';

export interface ProviderDiscoveryState<T = unknown> {
  providerId: string;
  status: ProviderDiscoveryStatus;
  models: T[];
  lastAttemptAt: string | null;
  lastSuccessAt: string | null;
  lastError: string | null;
  timeoutMs: number;
  stale: boolean;
  servedFromCache: boolean;
  consecutiveFailures: number;
}

export interface ProviderCatalogSource<T = unknown> {
  providerId: string;
  timeoutMs?: number;
  staleAfterMs?: number;
  discover: (signal: AbortSignal) => Promise<T[]>;
}

const DEFAULT_TIMEOUT_MS_BY_PROVIDER: Record<string, number> = {
  ollama: 4_000,
  lmstudio: 4_000,
  'llama-cpp': 4_000,
  localai: 4_000,
  vllm: 5_000,
};

const DEFAULT_TIMEOUT_MS = 8_000;
const DEFAULT_STALE_AFTER_MS = 30_000;

export function getProviderDiscoveryTimeoutMs(providerId: string): number {
  const key = providerId.trim().toLowerCase();
  return DEFAULT_TIMEOUT_MS_BY_PROVIDER[key] ?? DEFAULT_TIMEOUT_MS;
}

export class CatalogDiscoveryService {
  private readonly cache = new Map<
    string,
    {
      models: unknown[];
      status: ProviderDiscoveryStatus;
      lastAttemptAtMs: number;
      lastSuccessAtMs: number | null;
      lastError: string | null;
      timeoutMs: number;
      staleAfterMs: number;
      consecutiveFailures: number;
    }
  >();

  private readonly inFlight = new Map<
    string,
    Promise<ProviderDiscoveryState<unknown>>
  >();

  private cacheKey(userId: string, providerId: string): string {
    return `${userId.trim()}::${providerId.trim().toLowerCase()}`;
  }

  getCached<T>(
    userId: string,
    providerId: string,
    nowMs = Date.now()
  ): ProviderDiscoveryState<T> | null {
    const key = this.cacheKey(userId, providerId);
    const entry = this.cache.get(key);
    if (!entry) return null;
    const isRefreshing = this.inFlight.has(key);
    const stale =
      entry.lastSuccessAtMs === null ||
      nowMs - entry.lastSuccessAtMs > entry.staleAfterMs;
    return {
      providerId: providerId.trim().toLowerCase(),
      status: isRefreshing ? 'refreshing' : entry.status,
      models: [...(entry.models as T[])],
      lastAttemptAt: entry.lastAttemptAtMs
        ? new Date(entry.lastAttemptAtMs).toISOString()
        : null,
      lastSuccessAt: entry.lastSuccessAtMs
        ? new Date(entry.lastSuccessAtMs).toISOString()
        : null,
      lastError: entry.lastError,
      timeoutMs: entry.timeoutMs,
      stale,
      servedFromCache: true,
      consecutiveFailures: entry.consecutiveFailures,
    };
  }

  /**
   * Read provider models using stale-while-revalidate:
   * - If cached data exists and is fresh -> return immediately (0 network wait).
   * - If cached data exists and is stale -> return cached immediately AND kick
   *   off a single deduplicated background refresh (unless `forceRefresh`).
   * - If no cache exists yet -> await the provider discovery bounded by its
   *   provider-specific timeout (deduplicated across concurrent callers).
   */
  async getModels<T>(
    userId: string,
    source: ProviderCatalogSource<T>,
    options: {
      forceRefresh?: boolean;
      nowMs?: number;
      waitForStaleRefresh?: boolean;
    } = {}
  ): Promise<ProviderDiscoveryState<T>> {
    const nowMs = options.nowMs ?? Date.now();
    const providerId = source.providerId.trim().toLowerCase();
    const key = this.cacheKey(userId, providerId);
    const existing = this.cache.get(key);

    if (existing && !options.forceRefresh) {
      const stale =
        existing.lastSuccessAtMs === null ||
        nowMs - existing.lastSuccessAtMs > existing.staleAfterMs;
      if (!stale) {
        return {
          providerId,
          status: existing.status,
          models: [...(existing.models as T[])],
          lastAttemptAt: new Date(existing.lastAttemptAtMs).toISOString(),
          lastSuccessAt: existing.lastSuccessAtMs
            ? new Date(existing.lastSuccessAtMs).toISOString()
            : null,
          lastError: existing.lastError,
          timeoutMs: existing.timeoutMs,
          stale: false,
          servedFromCache: true,
          consecutiveFailures: existing.consecutiveFailures,
        };
      }

      const refreshPromise = this.refreshProvider(userId, source);
      if (options.waitForStaleRefresh) {
        return refreshPromise;
      }
      // Fire-and-forget background revalidation; never reject unhandled.
      void refreshPromise.catch(() => undefined);
      return {
        providerId,
        status: existing.status,
        models: [...(existing.models as T[])],
        lastAttemptAt: new Date(existing.lastAttemptAtMs).toISOString(),
        lastSuccessAt: existing.lastSuccessAtMs
          ? new Date(existing.lastSuccessAtMs).toISOString()
          : null,
        lastError: existing.lastError,
        timeoutMs: existing.timeoutMs,
        stale: true,
        servedFromCache: true,
        consecutiveFailures: existing.consecutiveFailures,
      };
    }

    return this.refreshProvider(userId, source);
  }

  /**
   * Deduplicated refresh for a single provider. On failure or timeout,
   * preserves previously cached valid models and sets `status: 'unavailable'`.
   * On success returning `[]`, sets `status: 'empty'` (distinguished from
   * unavailable).
   */
  refreshProvider<T>(
    userId: string,
    source: ProviderCatalogSource<T>
  ): Promise<ProviderDiscoveryState<T>> {
    const providerId = source.providerId.trim().toLowerCase();
    const key = this.cacheKey(userId, providerId);
    const active = this.inFlight.get(key);
    if (active) {
      return active as Promise<ProviderDiscoveryState<T>>;
    }

    const timeoutMs =
      source.timeoutMs ?? getProviderDiscoveryTimeoutMs(providerId);
    const staleAfterMs = source.staleAfterMs ?? DEFAULT_STALE_AFTER_MS;

    const run = (async (): Promise<ProviderDiscoveryState<T>> => {
      const startedAtMs = Date.now();
      const previous = this.cache.get(key);
      const controller = new AbortController();
      const timer = setTimeout(() => {
        controller.abort(
          new Error(
            `Provider "${providerId}" discovery timed out after ${timeoutMs}ms`
          )
        );
      }, timeoutMs);
      timer.unref?.();

      try {
        const models = await Promise.race([
          source.discover(controller.signal),
          new Promise<never>((_, reject) => {
            controller.signal.addEventListener(
              'abort',
              () => {
                reject(
                  controller.signal.reason instanceof Error
                    ? controller.signal.reason
                    : new Error(`Provider "${providerId}" discovery timed out`)
                );
              },
              { once: true }
            );
          }),
        ]);
        const safeModels = Array.isArray(models) ? [...models] : [];
        const finishedAtMs = Date.now();
        const status: ProviderDiscoveryStatus =
          safeModels.length > 0 ? 'ready' : 'empty';
        this.cache.set(key, {
          models: safeModels,
          status,
          lastAttemptAtMs: startedAtMs,
          lastSuccessAtMs: finishedAtMs,
          lastError: null,
          timeoutMs,
          staleAfterMs,
          consecutiveFailures: 0,
        });
        return {
          providerId,
          status,
          models: safeModels,
          lastAttemptAt: new Date(startedAtMs).toISOString(),
          lastSuccessAt: new Date(finishedAtMs).toISOString(),
          lastError: null,
          timeoutMs,
          stale: false,
          servedFromCache: false,
          consecutiveFailures: 0,
        };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        const preservedModels = (previous?.models as T[] | undefined) ?? [];
        const consecutiveFailures = (previous?.consecutiveFailures ?? 0) + 1;
        this.cache.set(key, {
          models: preservedModels,
          status: 'unavailable',
          lastAttemptAtMs: startedAtMs,
          lastSuccessAtMs: previous?.lastSuccessAtMs ?? null,
          lastError: message,
          timeoutMs,
          staleAfterMs,
          consecutiveFailures,
        });
        return {
          providerId,
          status: 'unavailable',
          models: [...preservedModels],
          lastAttemptAt: new Date(startedAtMs).toISOString(),
          lastSuccessAt: previous?.lastSuccessAtMs
            ? new Date(previous.lastSuccessAtMs).toISOString()
            : null,
          lastError: message,
          timeoutMs,
          stale: true,
          servedFromCache: preservedModels.length > 0,
          consecutiveFailures,
        };
      } finally {
        clearTimeout(timer);
        this.inFlight.delete(key);
      }
    })();

    this.inFlight.set(key, run);
    return run;
  }

  /**
   * List per-provider discovery states for a user (useful for diagnostics and
   * independent provider retry buttons).
   */
  listStates(userId: string): ProviderDiscoveryState<unknown>[] {
    const prefix = `${userId.trim()}::`;
    const out: ProviderDiscoveryState<unknown>[] = [];
    for (const [key, entry] of this.cache.entries()) {
      if (!key.startsWith(prefix)) continue;
      const providerId = key.slice(prefix.length);
      out.push({
        providerId,
        status: this.inFlight.has(key) ? 'refreshing' : entry.status,
        models: [...entry.models],
        lastAttemptAt: new Date(entry.lastAttemptAtMs).toISOString(),
        lastSuccessAt: entry.lastSuccessAtMs
          ? new Date(entry.lastSuccessAtMs).toISOString()
          : null,
        lastError: entry.lastError,
        timeoutMs: entry.timeoutMs,
        stale:
          entry.lastSuccessAtMs === null ||
          Date.now() - entry.lastSuccessAtMs > entry.staleAfterMs,
        servedFromCache: true,
        consecutiveFailures: entry.consecutiveFailures,
      });
    }
    return out;
  }

  clear(userId?: string): void {
    if (!userId) {
      this.cache.clear();
      this.inFlight.clear();
      return;
    }
    const prefix = `${userId.trim()}::`;
    for (const key of [...this.cache.keys()]) {
      if (key.startsWith(prefix)) this.cache.delete(key);
    }
    for (const key of [...this.inFlight.keys()]) {
      if (key.startsWith(prefix)) this.inFlight.delete(key);
    }
  }
}

export const defaultCatalogDiscoveryService = new CatalogDiscoveryService();
