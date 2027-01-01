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

import {
  classifyProviderError,
  GatewayProviderError,
  sanitizeErrorMessage,
  type CapabilityName,
  type ProviderErrorCategory,
} from './contract.js';
import type {
  ModelDeploymentRecord,
  UnifiedDeploymentRegistry,
} from './deploymentRegistry.js';
import { deploymentSatisfiesRequirements } from './deploymentRegistry.js';
import { ExplainableRouter } from './router.js';

export type FailoverAction =
  | 'retry_same_deployment'
  | 'failover_backup'
  | 'failover_higher_context'
  | 'failover_compatible_modality'
  | 'failover_compatible_tools'
  | 'quarantine_and_failover'
  | 'stop_no_retry'
  | 'stop_preserve_partial'
  | 'stop_cancelled';

export interface FailoverAttemptRecord {
  attemptNumber: number;
  deploymentKey: string;
  providerId: string;
  modelId: string;
  credentialRefLabel: string;
  startedAtMs: number;
  finishedAtMs: number;
  latencyMs: number;
  outcome: 'succeeded' | 'failed' | 'timed_out' | 'cancelled' | 'skipped';
  errorCategory?: ProviderErrorCategory;
  errorMessage?: string;
  actionTaken?: FailoverAction;
  retryAfterMs?: number;
  backupActivated: boolean;
}

export interface FailoverExecutionPolicy {
  maxRetriesPerDeployment: number;
  maxGlobalAttempts: number;
  globalTimeoutMs: number;
  attemptTimeoutMs: number;
  baseBackoffMs: number;
  maxBackoffMs: number;
  jitterRatio: number;
  requiredCapabilities?: readonly CapabilityName[];
  minContextTokens?: number;
  allowCapabilityDowngrade?: false;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  random?: () => number;
  now?: () => number;
}

export const DEFAULT_FAILOVER_POLICY: Omit<
  FailoverExecutionPolicy,
  'sleep' | 'random' | 'now'
> = {
  maxRetriesPerDeployment: 1,
  maxGlobalAttempts: 6,
  globalTimeoutMs: 60_000,
  attemptTimeoutMs: 25_000,
  baseBackoffMs: 150,
  maxBackoffMs: 5_000,
  jitterRatio: 0.25,
  allowCapabilityDowngrade: false,
};

export interface FailoverExecutionResult<T> {
  ok: boolean;
  value?: T;
  requestedDeploymentKey: string;
  actualDeploymentKey: string | null;
  backupActivated: boolean;
  partialOutputPreserved: boolean;
  attempts: FailoverAttemptRecord[];
  finalErrorCategory?: ProviderErrorCategory;
  finalErrorMessage?: string;
  cancelled: boolean;
}

export function classifyFailoverAction(
  category: ProviderErrorCategory,
  partialOutputDelivered: boolean
): {
  action: FailoverAction;
  shouldQuarantineCredential: boolean;
  shouldApplyCooldown: boolean;
  cooldownFallbackMs: number;
  allowRetrySame: boolean;
  allowBackup: boolean;
} {
  if (category === 'cancelled') {
    return {
      action: 'stop_cancelled',
      shouldQuarantineCredential: false,
      shouldApplyCooldown: false,
      cooldownFallbackMs: 0,
      allowRetrySame: false,
      allowBackup: false,
    };
  }
  if (partialOutputDelivered || category === 'partial_stream') {
    return {
      action: 'stop_preserve_partial',
      shouldQuarantineCredential: false,
      shouldApplyCooldown: false,
      cooldownFallbackMs: 0,
      allowRetrySame: false,
      allowBackup: false,
    };
  }
  switch (category) {
    case 'rate_limit':
    case 'quota':
      return {
        action: 'failover_backup',
        shouldQuarantineCredential: false,
        shouldApplyCooldown: true,
        cooldownFallbackMs: 15_000,
        allowRetrySame: false,
        allowBackup: true,
      };
    case 'context_overflow':
      return {
        action: 'failover_higher_context',
        shouldQuarantineCredential: false,
        shouldApplyCooldown: false,
        cooldownFallbackMs: 0,
        allowRetrySame: false,
        allowBackup: true,
      };
    case 'auth':
      return {
        action: 'quarantine_and_failover',
        shouldQuarantineCredential: true,
        shouldApplyCooldown: true,
        cooldownFallbackMs: 300_000,
        allowRetrySame: false,
        allowBackup: true,
      };
    case 'empty_output':
      return {
        action: 'failover_backup',
        shouldQuarantineCredential: false,
        shouldApplyCooldown: true,
        cooldownFallbackMs: 8_000,
        allowRetrySame: false,
        allowBackup: true,
      };
    case 'server':
    case 'network':
      return {
        action: 'failover_backup',
        shouldQuarantineCredential: false,
        shouldApplyCooldown: true,
        cooldownFallbackMs: 10_000,
        allowRetrySame: false,
        allowBackup: true,
      };
    case 'timeout':
      return {
        action: 'retry_same_deployment',
        shouldQuarantineCredential: false,
        shouldApplyCooldown: true,
        cooldownFallbackMs: 10_000,
        allowRetrySame: true,
        allowBackup: true,
      };
    case 'unsupported_modality':
      return {
        action: 'failover_compatible_modality',
        shouldQuarantineCredential: false,
        shouldApplyCooldown: false,
        cooldownFallbackMs: 0,
        allowRetrySame: false,
        allowBackup: true,
      };
    case 'unsupported_tool':
      return {
        action: 'failover_compatible_tools',
        shouldQuarantineCredential: false,
        shouldApplyCooldown: false,
        cooldownFallbackMs: 0,
        allowRetrySame: false,
        allowBackup: true,
      };
    case 'invalid_request':
    case 'safety_blocked':
    case 'unsupported_feature':
      return {
        action: 'stop_no_retry',
        shouldQuarantineCredential: false,
        shouldApplyCooldown: false,
        cooldownFallbackMs: 0,
        allowRetrySame: false,
        allowBackup: false,
      };
  }
}

async function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return;
  if (signal?.aborted) return;
  await new Promise<void>(resolve => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    timer.unref?.();
    const onAbort = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      resolve();
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export class SharedFailoverEngine {
  private readonly router: ExplainableRouter;
  private readonly deploymentRegistry?: UnifiedDeploymentRegistry;
  private readonly quarantinedCredentials = new Map<string, string>();
  private readonly accountCooldowns = new Map<string, number>();

  constructor(
    options: {
      router?: ExplainableRouter;
      deploymentRegistry?: UnifiedDeploymentRegistry;
    } = {}
  ) {
    this.router = options.router ?? new ExplainableRouter();
    this.deploymentRegistry = options.deploymentRegistry;
  }

  getRouter(): ExplainableRouter {
    return this.router;
  }

  isCredentialQuarantined(credentialKey: string): boolean {
    return this.quarantinedCredentials.has(credentialKey);
  }

  quarantineCredential(credentialKey: string, reason: string): void {
    this.quarantinedCredentials.set(credentialKey, reason);
  }

  clearCredentialQuarantine(credentialKey: string): void {
    this.quarantinedCredentials.delete(credentialKey);
  }

  isAccountCoolingDown(accountKey: string, nowMs = Date.now()): boolean {
    const until = this.accountCooldowns.get(accountKey);
    return Boolean(until && until > nowMs);
  }

  private computeBackoffMs(
    attempt: number,
    policy: FailoverExecutionPolicy,
    retryAfterMs?: number
  ): number {
    if (retryAfterMs !== undefined && retryAfterMs > 0) {
      return Math.min(retryAfterMs, policy.maxBackoffMs);
    }
    const exp = Math.min(
      policy.maxBackoffMs,
      policy.baseBackoffMs * Math.pow(2, Math.max(0, attempt - 1))
    );
    const rand = (policy.random ?? Math.random)();
    const jitter = exp * policy.jitterRatio * (rand * 2 - 1);
    return Math.max(0, Math.round(exp + jitter));
  }

  /**
   * Execute an operation across an ordered pool of deployments (primary + backups)
   * with strict error classification, cooldowns, credential quarantine, bounded retries,
   * no nested retry loops, and truthful attribution.
   */
  async executeWithFailover<T>(params: {
    pool: readonly ModelDeploymentRecord[];
    policy?: Partial<FailoverExecutionPolicy>;
    signal?: AbortSignal;
    hasPartialOutput?: () => boolean;
    onEvent?: (event: {
      type:
        | 'attempt_start'
        | 'failover_switch'
        | 'attempt_succeeded'
        | 'attempt_failed';
      deploymentKey: string;
      nextDeploymentKey?: string;
      reason?: string;
      errorCategory?: ProviderErrorCategory;
      attemptNumber: number;
    }) => void;
    run: (
      deployment: ModelDeploymentRecord,
      attemptSignal: AbortSignal,
      attemptNumber: number
    ) => Promise<T>;
  }): Promise<FailoverExecutionResult<T>> {
    const policy: FailoverExecutionPolicy = {
      ...DEFAULT_FAILOVER_POLICY,
      ...params.policy,
    };
    const now = policy.now ?? Date.now;
    const sleep = policy.sleep ?? defaultSleep;
    const attempts: FailoverAttemptRecord[] = [];
    const requestedKey = params.pool[0]?.deploymentKey ?? 'none';

    if (params.pool.length === 0) {
      return {
        ok: false,
        requestedDeploymentKey: requestedKey,
        actualDeploymentKey: null,
        backupActivated: false,
        partialOutputPreserved: false,
        attempts,
        finalErrorCategory: 'unsupported_feature',
        finalErrorMessage:
          'No eligible deployments configured in failover pool.',
        cancelled: false,
      };
    }

    if (params.signal?.aborted) {
      return {
        ok: false,
        requestedDeploymentKey: requestedKey,
        actualDeploymentKey: null,
        backupActivated: false,
        partialOutputPreserved: Boolean(params.hasPartialOutput?.()),
        attempts,
        finalErrorCategory: 'cancelled',
        finalErrorMessage: 'Execution cancelled before start.',
        cancelled: true,
      };
    }

    const globalStartedAt = now();
    let requiredMinContext = policy.minContextTokens ?? 0;
    const failedKeys = new Set<string>();
    const requiredCaps = [...(policy.requiredCapabilities ?? [])];
    let globalAttemptCount = 0;
    let lastErrorCategory: ProviderErrorCategory | undefined;
    let lastErrorMessage = 'All deployments failed.';
    let needsHigherContext = false;
    let needsDistinctCredential: string | null = null;

    // Ordered queue respects primary first, then configured backups.
    const candidates = [...params.pool];

    for (let idx = 0; idx < candidates.length; idx++) {
      if (params.signal?.aborted) {
        return {
          ok: false,
          requestedDeploymentKey: requestedKey,
          actualDeploymentKey: null,
          backupActivated: false,
          partialOutputPreserved: Boolean(params.hasPartialOutput?.()),
          attempts,
          finalErrorCategory: 'cancelled',
          finalErrorMessage: 'Execution cancelled.',
          cancelled: true,
        };
      }

      if (globalAttemptCount >= policy.maxGlobalAttempts) {
        lastErrorMessage = `Reached global retry/failover limit (${policy.maxGlobalAttempts}).`;
        break;
      }
      if (now() - globalStartedAt >= policy.globalTimeoutMs) {
        lastErrorCategory = 'timeout';
        lastErrorMessage = `Exceeded global failover timeout (${policy.globalTimeoutMs}ms).`;
        break;
      }

      const deployment = candidates[idx];
      const credentialKey = `${deployment.providerId}:${deployment.credentialRefLabel}`;

      // Filter ineligible backups without silent capability downgrades.
      if (failedKeys.has(deployment.deploymentKey)) continue;
      if (
        this.isCredentialQuarantined(credentialKey) ||
        this.deploymentRegistry?.isQuarantined(deployment.deploymentKey)
      ) {
        attempts.push({
          attemptNumber: globalAttemptCount + 1,
          deploymentKey: deployment.deploymentKey,
          providerId: deployment.providerId,
          modelId: deployment.providerModelId,
          credentialRefLabel: deployment.credentialRefLabel,
          startedAtMs: now(),
          finishedAtMs: now(),
          latencyMs: 0,
          outcome: 'skipped',
          errorCategory: 'auth',
          errorMessage: 'Skipped quarantined credential/deployment.',
          backupActivated: false,
        });
        continue;
      }
      if (
        needsDistinctCredential &&
        credentialKey === needsDistinctCredential
      ) {
        continue;
      }
      if (
        this.router.isInCooldown(deployment.deploymentKey, now()) ||
        this.isAccountCoolingDown(credentialKey, now())
      ) {
        attempts.push({
          attemptNumber: globalAttemptCount + 1,
          deploymentKey: deployment.deploymentKey,
          providerId: deployment.providerId,
          modelId: deployment.providerModelId,
          credentialRefLabel: deployment.credentialRefLabel,
          startedAtMs: now(),
          finishedAtMs: now(),
          latencyMs: 0,
          outcome: 'skipped',
          errorCategory: 'rate_limit',
          errorMessage: 'Skipped deployment currently in cooldown.',
          backupActivated: false,
        });
        continue;
      }

      if (needsHigherContext && requiredMinContext > 0) {
        const ctx = deployment.capabilities.contextWindow;
        if (ctx === null || ctx <= requiredMinContext) {
          attempts.push({
            attemptNumber: globalAttemptCount + 1,
            deploymentKey: deployment.deploymentKey,
            providerId: deployment.providerId,
            modelId: deployment.providerModelId,
            credentialRefLabel: deployment.credentialRefLabel,
            startedAtMs: now(),
            finishedAtMs: now(),
            latencyMs: 0,
            outcome: 'skipped',
            errorCategory: 'context_overflow',
            errorMessage: `Skipped deployment with insufficient or unknown context (${ctx ?? 'unknown'}).`,
            backupActivated: false,
          });
          continue;
        }
      }

      const reqCheck = deploymentSatisfiesRequirements(deployment, {
        requiredCapabilities: requiredCaps,
        minContextTokens: needsHigherContext ? undefined : requiredMinContext,
      });
      if (!reqCheck.ok) {
        attempts.push({
          attemptNumber: globalAttemptCount + 1,
          deploymentKey: deployment.deploymentKey,
          providerId: deployment.providerId,
          modelId: deployment.providerModelId,
          credentialRefLabel: deployment.credentialRefLabel,
          startedAtMs: now(),
          finishedAtMs: now(),
          latencyMs: 0,
          outcome: 'skipped',
          errorCategory: reqCheck.missing.some(m => m.startsWith('capability:'))
            ? 'unsupported_modality'
            : 'unsupported_feature',
          errorMessage: `Skipped incompatible deployment: ${reqCheck.missing.join(', ')}`,
          backupActivated: false,
        });
        continue;
      }

      const maxSameAttempts = Math.max(1, policy.maxRetriesPerDeployment + 1);
      for (let sameTry = 1; sameTry <= maxSameAttempts; sameTry++) {
        if (params.signal?.aborted) {
          return {
            ok: false,
            requestedDeploymentKey: requestedKey,
            actualDeploymentKey: null,
            backupActivated: false,
            partialOutputPreserved: Boolean(params.hasPartialOutput?.()),
            attempts,
            finalErrorCategory: 'cancelled',
            finalErrorMessage: 'Execution cancelled.',
            cancelled: true,
          };
        }
        if (globalAttemptCount >= policy.maxGlobalAttempts) break;

        globalAttemptCount += 1;
        const startedAtMs = now();
        const remainingGlobalMs = Math.max(
          50,
          policy.globalTimeoutMs - (startedAtMs - globalStartedAt)
        );
        const timeoutMs = Math.min(policy.attemptTimeoutMs, remainingGlobalMs);
        const attemptController = new AbortController();
        let timedOut = false;
        const timer = setTimeout(() => {
          timedOut = true;
          attemptController.abort(
            new Error(`Attempt timed out after ${timeoutMs}ms`)
          );
        }, timeoutMs);
        timer.unref?.();
        const onExternalAbort = () =>
          attemptController.abort(params.signal?.reason);
        params.signal?.addEventListener('abort', onExternalAbort, {
          once: true,
        });

        params.onEvent?.({
          type: 'attempt_start',
          deploymentKey: deployment.deploymentKey,
          attemptNumber: globalAttemptCount,
        });

        try {
          const value = await params.run(
            deployment,
            attemptController.signal,
            globalAttemptCount
          );
          clearTimeout(timer);
          params.signal?.removeEventListener('abort', onExternalAbort);

          const finishedAtMs = now();
          const latencyMs = Math.max(0, finishedAtMs - startedAtMs);
          this.router.recordSuccess(deployment.deploymentKey, latencyMs);
          const isBackup = deployment.deploymentKey !== requestedKey;
          attempts.push({
            attemptNumber: globalAttemptCount,
            deploymentKey: deployment.deploymentKey,
            providerId: deployment.providerId,
            modelId: deployment.providerModelId,
            credentialRefLabel: deployment.credentialRefLabel,
            startedAtMs,
            finishedAtMs,
            latencyMs,
            outcome: 'succeeded',
            backupActivated: isBackup,
          });
          params.onEvent?.({
            type: 'attempt_succeeded',
            deploymentKey: deployment.deploymentKey,
            attemptNumber: globalAttemptCount,
          });
          return {
            ok: true,
            value,
            requestedDeploymentKey: requestedKey,
            actualDeploymentKey: deployment.deploymentKey,
            backupActivated: isBackup,
            partialOutputPreserved: false,
            attempts,
            cancelled: false,
          };
        } catch (err) {
          clearTimeout(timer);
          params.signal?.removeEventListener('abort', onExternalAbort);
          const finishedAtMs = now();
          const latencyMs = Math.max(0, finishedAtMs - startedAtMs);

          const classified = params.signal?.aborted
            ? new GatewayProviderError({
                category: 'cancelled',
                providerId: deployment.providerId,
                model: deployment.providerModelId,
                retryable: false,
                modelScoped: false,
                message: 'Execution cancelled.',
              })
            : timedOut
              ? new GatewayProviderError({
                  category: 'timeout',
                  providerId: deployment.providerId,
                  model: deployment.providerModelId,
                  retryable: true,
                  modelScoped: true,
                  message: `Attempt timed out after ${timeoutMs}ms`,
                })
              : classifyProviderError(err, {
                  providerId: deployment.providerId,
                  model: deployment.providerModelId,
                });

          const partial = Boolean(params.hasPartialOutput?.());
          const decision = classifyFailoverAction(
            classified.details.category,
            partial
          );
          const safeMsg = sanitizeErrorMessage(classified.message);
          lastErrorCategory = classified.details.category;
          lastErrorMessage = safeMsg;

          attempts.push({
            attemptNumber: globalAttemptCount,
            deploymentKey: deployment.deploymentKey,
            providerId: deployment.providerId,
            modelId: deployment.providerModelId,
            credentialRefLabel: deployment.credentialRefLabel,
            startedAtMs,
            finishedAtMs,
            latencyMs,
            outcome:
              classified.details.category === 'cancelled'
                ? 'cancelled'
                : classified.details.category === 'timeout'
                  ? 'timed_out'
                  : 'failed',
            errorCategory: classified.details.category,
            errorMessage: safeMsg,
            actionTaken: decision.action,
            retryAfterMs: classified.details.retryAfterMs,
            backupActivated: false,
          });

          params.onEvent?.({
            type: 'attempt_failed',
            deploymentKey: deployment.deploymentKey,
            reason: safeMsg,
            errorCategory: classified.details.category,
            attemptNumber: globalAttemptCount,
          });

          if (decision.shouldQuarantineCredential) {
            this.quarantineCredential(credentialKey, safeMsg);
            this.deploymentRegistry?.quarantineDeployment(
              deployment.deploymentKey,
              safeMsg
            );
            needsDistinctCredential = credentialKey;
          }
          if (decision.shouldApplyCooldown) {
            this.router.recordFailure(
              deployment.deploymentKey,
              classified,
              finishedAtMs
            );
            if (classified.details.category === 'rate_limit') {
              const cooldownMs = Math.max(
                1000,
                classified.details.retryAfterMs ?? decision.cooldownFallbackMs
              );
              this.accountCooldowns.set(
                credentialKey,
                Math.max(
                  this.accountCooldowns.get(credentialKey) ?? 0,
                  finishedAtMs + cooldownMs
                )
              );
            }
          }

          if (decision.action === 'stop_cancelled') {
            return {
              ok: false,
              requestedDeploymentKey: requestedKey,
              actualDeploymentKey: null,
              backupActivated: false,
              partialOutputPreserved: partial,
              attempts,
              finalErrorCategory: 'cancelled',
              finalErrorMessage: safeMsg,
              cancelled: true,
            };
          }
          if (
            decision.action === 'stop_preserve_partial' ||
            decision.action === 'stop_no_retry'
          ) {
            return {
              ok: false,
              requestedDeploymentKey: requestedKey,
              actualDeploymentKey: deployment.deploymentKey,
              backupActivated: false,
              partialOutputPreserved: partial,
              attempts,
              finalErrorCategory: classified.details.category,
              finalErrorMessage: safeMsg,
              cancelled: false,
            };
          }

          if (classified.details.category === 'context_overflow') {
            needsHigherContext = true;
            requiredMinContext = Math.max(
              requiredMinContext,
              deployment.capabilities.contextWindow ?? 0
            );
          }

          if (
            decision.allowRetrySame &&
            sameTry < maxSameAttempts &&
            globalAttemptCount < policy.maxGlobalAttempts
          ) {
            const delayMs = this.computeBackoffMs(
              sameTry,
              policy,
              classified.details.retryAfterMs
            );
            await sleep(delayMs, params.signal);
            continue;
          }

          failedKeys.add(deployment.deploymentKey);
          const nextCandidate = candidates
            .slice(idx + 1)
            .find(c => !failedKeys.has(c.deploymentKey));
          if (nextCandidate && decision.allowBackup) {
            params.onEvent?.({
              type: 'failover_switch',
              deploymentKey: deployment.deploymentKey,
              nextDeploymentKey: nextCandidate.deploymentKey,
              reason: `${classified.details.category}: ${safeMsg}`,
              errorCategory: classified.details.category,
              attemptNumber: globalAttemptCount,
            });
            const delayMs =
              classified.details.category === 'rate_limit' &&
              classified.details.retryAfterMs
                ? Math.min(classified.details.retryAfterMs, policy.maxBackoffMs)
                : 0;
            if (delayMs > 0) await sleep(delayMs, params.signal);
          }
          break;
        }
      }
    }

    return {
      ok: false,
      requestedDeploymentKey: requestedKey,
      actualDeploymentKey: null,
      backupActivated: false,
      partialOutputPreserved: Boolean(params.hasPartialOutput?.()),
      attempts,
      finalErrorCategory: lastErrorCategory ?? 'server',
      finalErrorMessage: lastErrorMessage,
      cancelled: false,
    };
  }
}
