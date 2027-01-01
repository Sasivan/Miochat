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
  isDefaultHostDockerSocket,
  resolveDockerEndpoint,
} from '../utils/dockerEndpoint.js';
import { WorkRuntimeError } from './workRuntimeShared.js';

export type WorkIsolationMode =
  | 'disabled'
  | 'socket-proxy'
  | 'rootless-docker'
  | 'gvisor'
  | 'microvm-kata'
  | 'local-workspace';

export interface WorkIsolationPolicyResult {
  allowed: boolean;
  mode: WorkIsolationMode;
  code?: string;
  reason?: string;
  vmEquivalent: boolean;
  sharedHostKernel: boolean;
  warning?: string;
}

const VALID_ACTIVE_MODES = new Set<string>([
  'socket-proxy',
  'rootless-docker',
  'gvisor',
  'microvm-kata',
  'local-workspace',
]);

function isWildcardBindHost(hostname: string): boolean {
  const bare = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  return bare === '0.0.0.0' || bare === '::' || bare === '*';
}

export function evaluateWorkIsolationPolicy(
  env: NodeJS.ProcessEnv = process.env
): WorkIsolationPolicyResult {
  if (env.WORK_EXECUTION_ENABLED !== 'true') {
    return {
      allowed: false,
      mode: 'disabled',
      code: 'WORK_EXECUTION_DISABLED',
      reason:
        'Work execution is disabled by default (set WORK_EXECUTION_ENABLED=true with an explicit isolated WORK_ISOLATION_MODE to enable it).',
      vmEquivalent: false,
      sharedHostKernel: true,
    };
  }

  const rawMode = (env.WORK_ISOLATION_MODE ?? '').trim();
  if (!VALID_ACTIVE_MODES.has(rawMode)) {
    return {
      allowed: false,
      mode: 'disabled',
      code: 'WORK_ISOLATION_MODE_INVALID',
      reason:
        'WORK_ISOLATION_MODE must be explicitly set to socket-proxy, rootless-docker, gvisor, microvm-kata, or local-workspace when WORK_EXECUTION_ENABLED=true.',
      vmEquivalent: false,
      sharedHostKernel: true,
    };
  }

  const mode = rawMode as Exclude<WorkIsolationMode, 'disabled'>;
  const allowHostWorkspaces = env.WORK_ALLOW_HOST_WORKSPACES === 'true';

  if (env.WORK_HOST_WORKSPACES_ENABLED === 'true' && !allowHostWorkspaces) {
    return {
      allowed: false,
      mode,
      code: 'WORK_HOST_WORKSPACES_BLOCKED',
      reason:
        'Host workspace bind mounts are blocked unless WORK_ALLOW_HOST_WORKSPACES=true is explicitly acknowledged.',
      vmEquivalent: mode === 'microvm-kata',
      sharedHostKernel: mode === 'socket-proxy' || mode === 'rootless-docker',
    };
  }

  const allowHostSocket = env.WORK_ALLOW_HOST_DOCKER_SOCKET === 'true';
  if (
    !allowHostSocket &&
    (isDefaultHostDockerSocket(env.WORK_DOCKER_SOCKET) ||
      isDefaultHostDockerSocket(env.DOCKER_HOST))
  ) {
    return {
      allowed: false,
      mode,
      code: 'WORK_HOST_SOCKET_BLOCKED',
      reason:
        'Direct access to the host Docker socket (/var/run/docker.sock) is blocked. Use an isolated endpoint or explicitly acknowledge WORK_ALLOW_HOST_DOCKER_SOCKET=true.',
      vmEquivalent: false,
      sharedHostKernel: true,
    };
  }

  if (mode === 'socket-proxy') {
    if (env.WORK_DOCKER_SOCKET?.trim()) {
      return {
        allowed: false,
        mode,
        code: 'WORK_SOCKET_PROXY_INVALID',
        reason:
          'socket-proxy mode must use a tcp:// DOCKER_HOST endpoint rather than WORK_DOCKER_SOCKET.',
        vmEquivalent: false,
        sharedHostKernel: true,
      };
    }
    const dockerHost = (env.DOCKER_HOST ?? '').trim();
    if (!dockerHost.startsWith('tcp://')) {
      return {
        allowed: false,
        mode,
        code: 'WORK_SOCKET_PROXY_INVALID',
        reason:
          'socket-proxy mode requires a tcp:// DOCKER_HOST URL pointing to the internal socket proxy.',
        vmEquivalent: false,
        sharedHostKernel: true,
      };
    }
    try {
      const parsed = new URL(dockerHost);
      if (
        !parsed.hostname ||
        parsed.username ||
        parsed.password ||
        isWildcardBindHost(parsed.hostname)
      ) {
        return {
          allowed: false,
          mode,
          code: 'WORK_SOCKET_PROXY_INVALID',
          reason:
            'socket-proxy DOCKER_HOST must not contain embedded credentials or wildcard bind addresses.',
          vmEquivalent: false,
          sharedHostKernel: true,
        };
      }
    } catch {
      return {
        allowed: false,
        mode,
        code: 'WORK_SOCKET_PROXY_INVALID',
        reason: 'socket-proxy DOCKER_HOST is not a valid URL.',
        vmEquivalent: false,
        sharedHostKernel: true,
      };
    }

    return {
      allowed: true,
      mode,
      vmEquivalent: false,
      sharedHostKernel: true,
      warning:
        'docker-socket-proxy reduces the Docker Engine API surface only and does NOT provide VM-equivalent isolation from a shared Docker host kernel.',
    };
  }

  if (mode === 'local-workspace') {
    const selectedBackend = (env.WORK_RUNTIME_BACKEND ?? '').trim();
    if (selectedBackend !== 'local') {
      return {
        allowed: false,
        mode,
        code: 'WORK_ISOLATION_MODE_INVALID',
        reason:
          'local-workspace isolation mode requires WORK_RUNTIME_BACKEND=local.',
        vmEquivalent: false,
        sharedHostKernel: true,
      };
    }
    return {
      allowed: true,
      mode,
      vmEquivalent: false,
      sharedHostKernel: true,
      warning:
        'local-workspace confines execution to per-task directories on the host kernel without container or VM isolation.',
    };
  }

  const endpoint = resolveDockerEndpoint(
    env.WORK_DOCKER_SOCKET,
    env.DOCKER_HOST,
    env.DOCKER_TLS_VERIFY
  );
  if (!endpoint && !allowHostSocket) {
    return {
      allowed: false,
      mode,
      code: 'WORK_ISOLATED_ENDPOINT_REQUIRED',
      reason: `Work isolation mode "${mode}" requires an explicit isolated Docker endpoint (WORK_DOCKER_SOCKET or DOCKER_HOST) instead of defaulting to /var/run/docker.sock.`,
      vmEquivalent: mode === 'microvm-kata',
      sharedHostKernel: mode === 'rootless-docker',
    };
  }

  return {
    allowed: true,
    mode,
    vmEquivalent: mode === 'microvm-kata',
    sharedHostKernel: mode === 'rootless-docker',
    warning:
      mode === 'rootless-docker'
        ? 'Rootless Docker limits host privilege escalation but still shares the host Linux kernel.'
        : mode === 'gvisor'
          ? 'gVisor intercepts syscalls in a userspace kernel (stronger than namespaces, but not a hardware VM).'
          : undefined,
  };
}

export function assertWorkExecutionAllowed(
  env: NodeJS.ProcessEnv = process.env
): WorkIsolationPolicyResult {
  const evaluation = evaluateWorkIsolationPolicy(env);
  if (!evaluation.allowed) {
    throw new WorkRuntimeError(
      evaluation.reason ?? 'Work execution is disabled.',
      503,
      evaluation.code ?? 'WORK_EXECUTION_DISABLED'
    );
  }
  return evaluation;
}
