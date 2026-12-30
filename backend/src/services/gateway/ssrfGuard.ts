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

import dns from 'node:dns/promises';
import type { LookupAddress } from 'node:dns';
import net from 'node:net';
import ipaddr from 'ipaddr.js';
import { Agent } from 'undici';

export class SsrfValidationError extends Error {
  readonly code = 'ERR_SSRF_BLOCKED';

  constructor(message: string) {
    super(message);
    this.name = 'SsrfValidationError';
  }
}

export type DnsLookupFn = (
  hostname: string
) => Promise<ReadonlyArray<Pick<LookupAddress, 'address' | 'family'>>>;

export interface SsrfGuardOptions {
  allowInsecureHttp?: boolean;
  allowedPrivateHosts?: readonly string[];
  lookup?: DnsLookupFn;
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

function unwrapIpAddress(host: string): ipaddr.IPv4 | ipaddr.IPv6 | null {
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

export function validateResolvedAddress(
  address: string,
  originalHost: string,
  options: SsrfGuardOptions = {}
): string {
  const normalizedAddr = normalizeHost(address);
  const host = normalizeHost(originalHost);
  const ip = unwrapIpAddress(normalizedAddr);
  if (!ip) {
    throw new SsrfValidationError(
      `Invalid IP resolution "${address}" for host "${originalHost}"`
    );
  }
  const normalizedIp = ip.toNormalizedString();
  const range = ip.range();
  if (range === 'linkLocal' || ALWAYS_BLOCKED_METADATA_IPS.has(normalizedIp)) {
    throw new SsrfValidationError(
      `Link-local / metadata IP "${normalizedIp}" is unconditionally blocked`
    );
  }
  const allowedHosts = new Set(
    (options.allowedPrivateHosts ?? []).map(item => normalizeHost(item))
  );
  if (BLOCKED_IP_RANGES.has(range) && !allowedHosts.has(host)) {
    throw new SsrfValidationError(
      `Private or non-public IP range (${range}) blocked for host "${originalHost}" (${normalizedIp})`
    );
  }
  return normalizedAddr;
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
    validateResolvedAddress(host, host, options);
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

export async function validateProviderUrlResolved(
  rawUrl: string,
  options: SsrfGuardOptions = {}
): Promise<{ url: URL; addresses: string[] }> {
  const url = validateProviderUrl(rawUrl, options);
  const host = normalizeHost(url.hostname);
  if (net.isIP(host) !== 0 || ipaddr.isValid(host)) {
    return {
      url,
      addresses: [validateResolvedAddress(host, host, options)],
    };
  }

  const lookupFn: DnsLookupFn =
    options.lookup ??
    (hostname => dns.lookup(hostname, { all: true, verbatim: true }));
  let records: ReadonlyArray<Pick<LookupAddress, 'address' | 'family'>>;
  try {
    records = await lookupFn(host);
  } catch {
    throw new SsrfValidationError(
      `Failed to resolve hostname "${host}" safely`
    );
  }
  if (!records || records.length === 0) {
    throw new SsrfValidationError(
      `Hostname "${host}" returned no DNS addresses`
    );
  }

  const addresses = records.map(record =>
    validateResolvedAddress(record.address, host, options)
  );
  return { url, addresses };
}

const dispatcherCache = new Map<string, Agent>();

export function createSsrfSafeDispatcher(
  options: SsrfGuardOptions = {}
): Agent {
  const allowInsecureHttp = options.allowInsecureHttp === true;
  const allowedPrivateHosts = [...(options.allowedPrivateHosts ?? [])]
    .map(item => normalizeHost(item))
    .sort();
  const key = `${allowInsecureHttp}:${allowedPrivateHosts.join(',')}`;
  if (!options.lookup) {
    const existing = dispatcherCache.get(key);
    if (existing) return existing;
  }

  const agent = new Agent({
    connect: {
      lookup: (hostname, _opts, callback) => {
        const host = normalizeHost(hostname);
        if (isAlwaysBlockedMetadataHost(host)) {
          callback(
            new SsrfValidationError(
              `Cloud metadata host "${host}" is unconditionally blocked`
            ),
            []
          );
          return;
        }
        if (net.isIP(host) !== 0 || ipaddr.isValid(host)) {
          try {
            const checked = validateResolvedAddress(host, host, options);
            const family = net.isIPv6(checked) ? 6 : 4;
            callback(null, [{ address: checked, family }]);
          } catch (err) {
            callback(err as Error, []);
          }
          return;
        }
        const lookupPromise = options.lookup
          ? options.lookup(host)
          : dns.lookup(host, { all: true, verbatim: true });
        void lookupPromise.then(
          records => {
            try {
              if (!records || records.length === 0) {
                throw new SsrfValidationError(
                  `Hostname "${host}" returned no DNS addresses`
                );
              }
              const verified = records.map(rec => {
                const address = validateResolvedAddress(
                  rec.address,
                  host,
                  options
                );
                const family = rec.family === 6 || net.isIPv6(address) ? 6 : 4;
                return { address, family };
              });
              callback(null, verified);
            } catch (err) {
              callback(err as Error, []);
            }
          },
          err => callback(err as Error, [])
        );
      },
    },
  });

  if (!options.lookup) {
    if (dispatcherCache.size >= 64) {
      const oldest = dispatcherCache.keys().next().value;
      if (oldest) dispatcherCache.delete(oldest);
    }
    dispatcherCache.set(key, agent);
  }
  return agent;
}

export function sanitizeCustomHeaders(
  headers?: Readonly<Record<string, string>>
): Record<string, string> {
  if (!headers) return {};
  const clean: Record<string, string> = {};
  for (const [rawKey, rawValue] of Object.entries(headers)) {
    const key = rawKey.trim();
    if (!/^[a-zA-Z0-9-]+$/.test(key)) {
      throw new SsrfValidationError(`Invalid custom header name: "${rawKey}"`);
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
