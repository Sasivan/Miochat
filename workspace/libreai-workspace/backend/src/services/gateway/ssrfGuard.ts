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

import ipaddr from 'ipaddr.js';

export class SsrfValidationError extends Error {
  readonly code = 'ERR_SSRF_BLOCKED';

  constructor(message: string) {
    super(message);
    this.name = 'SsrfValidationError';
  }
}

export interface SsrfGuardOptions {
  allowInsecureHttp?: boolean;
  allowedPrivateHosts?: readonly string[];
}

const ALWAYS_BLOCKED_METADATA_HOSTS = new Set([
  'metadata.google.internal',
  'metadata.goog',
  'metadata',
  'instance-data',
]);

const ALWAYS_BLOCKED_METADATA_IPS = new Set([
  '169.254.169.254',
  '169.254.170.2',
]);

const BLOCKED_IP_RANGES = new Set([
  'private',
  'loopback',
  'unspecified',
  'uniqueLocal',
  'carrierGradeNat',
  'reserved',
  'broadcast',
  'multicast',
  'amt',
  'as112',
  'as112v6',
  'benchmarking',
  'discard',
  'nat64',
  'teredo',
  '6to4',
]);

const PRIVILEGED_HEADERS = new Set([
  'host',
  'cookie',
  'set-cookie',
  'authorization',
  'x-goog-api-key',
  'content-length',
  'transfer-encoding',
  'connection',
  'keep-alive',
  'proxy-authorization',
  'x-forwarded-for',
  'x-forwarded-host',
  'x-forwarded-proto',
  'x-real-ip',
]);

function normalizeHost(hostname: string): string {
  return hostname
    .replace(/^\[|\]$/g, '')
    .trim()
    .toLowerCase();
}

function isAlwaysBlockedMetadataHost(host: string): boolean {
  return (
    ALWAYS_BLOCKED_METADATA_HOSTS.has(host) ||
    host.endsWith('.metadata.google.internal') ||
    ALWAYS_BLOCKED_METADATA_IPS.has(host)
  );
}

function unwrapIpAddress(
  host: string
): ipaddr.IPv4 | ipaddr.IPv6 | null {
  if (!ipaddr.isValid(host)) return null;
  const parsed = ipaddr.parse(host);
  if (parsed.kind() === 'ipv6') {
    const v6 = parsed as ipaddr.IPv6;
    if (v6.isIPv4MappedAddress()) {
      return v6.toIPv4Address();
    }
  }
  return parsed;
}

export function validateProviderUrl(
  rawUrl: string,
  options: SsrfGuardOptions = {}
): URL {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new SsrfValidationError('Invalid provider URL syntax');
  }

  if (url.username || url.password) {
    throw new SsrfValidationError(
      'Provider URL must not contain embedded credentials'
    );
  }

  const allowHttp = options.allowInsecureHttp === true;
  if (url.protocol !== 'https:' && !(allowHttp && url.protocol === 'http:')) {
    throw new SsrfValidationError(
      `Unsupported or insecure provider URL scheme: ${url.protocol}`
    );
  }

  const host = normalizeHost(url.hostname);
  if (!host) {
    throw new SsrfValidationError('Provider URL hostname is required');
  }

  if (isAlwaysBlockedMetadataHost(host)) {
    throw new SsrfValidationError(
      `Cloud metadata host "${host}" is unconditionally blocked`
    );
  }

  const ip = unwrapIpAddress(host);
  if (ip) {
    const normalizedIp = ip.toNormalizedString();
    const range = ip.range();
    if (
      range === 'linkLocal' ||
      ALWAYS_BLOCKED_METADATA_IPS.has(normalizedIp)
    ) {
      throw new SsrfValidationError(
        `Link-local / metadata IP "${normalizedIp}" is unconditionally blocked`
      );
    }
    const allowedHosts = new Set(
      (options.allowedPrivateHosts ?? []).map(item => normalizeHost(item))
    );
    if (BLOCKED_IP_RANGES.has(range) && !allowedHosts.has(host)) {
      throw new SsrfValidationError(
        `Private or non-public IP range (${range}) blocked for host "${host}"`
      );
    }
    return url;
  }

  const allowedHosts = new Set(
    (options.allowedPrivateHosts ?? []).map(item => normalizeHost(item))
  );
  if (
    (host === 'localhost' || host.endsWith('.localhost')) &&
    !allowedHosts.has(host)
  ) {
    throw new SsrfValidationError(
      `Loopback host "${host}" blocked unless explicitly allowlisted`
    );
  }

  return url;
}

export function sanitizeCustomHeaders(
  headers?: Readonly<Record<string, string>>
): Record<string, string> {
  if (!headers) return {};
  const clean: Record<string, string> = {};
  for (const [rawKey, rawValue] of Object.entries(headers)) {
    const key = rawKey.trim();
    if (!/^[a-zA-Z0-9-]+$/.test(key)) {
      throw new SsrfValidationError(
        `Invalid custom header name: "${rawKey}"`
      );
    }
    if (PRIVILEGED_HEADERS.has(key.toLowerCase())) {
      throw new SsrfValidationError(
        `Custom header "${key}" cannot override privileged auth/routing headers`
      );
    }
    if (typeof rawValue !== 'string' || /[\r\n]/.test(rawValue)) {
      throw new SsrfValidationError(
        `Custom header "${key}" contains invalid control characters`
      );
    }
    clean[key] = rawValue;
  }
  return clean;
}
