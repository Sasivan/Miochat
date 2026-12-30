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

export const HTML_ARTIFACT_SANDBOX =
  'allow-scripts allow-forms allow-modals allow-pointer-lock allow-downloads';

export const SVG_ARTIFACT_SANDBOX = '';

/**
 * Reading the clipboard is left out on purpose. The browser keeps that
 * permission per site, so allowing it once for one preview would allow it for
 * every later one. The backend's sandbox host refuses it as well.
 */
export const HTML_ARTIFACT_ALLOW = 'clipboard-write; fullscreen; gamepad';

/**
 * Handshake with the backend-served sandbox host. The host announces itself
 * once it is listening, and artifact markup is delivered as a message rather
 * than as `srcdoc`, which would inherit the application's Content Security
 * Policy and block the inline scripts artifacts are made of.
 */
export const ARTIFACT_SANDBOX_READY = 'libre-artifact:ready';
export const ARTIFACT_SANDBOX_RENDER = 'libre-artifact:render';

/**
 * The sandbox host has an opaque origin, so its messages arrive with a `null`
 * origin and can only be attributed by window identity.
 */
export function isArtifactSandboxReady(
  event: MessageEvent,
  frame: HTMLIFrameElement | null
): boolean {
  if (!frame || event.source !== frame.contentWindow) return false;

  // The host is sandboxed without allow-same-origin, so it always reports an
  // opaque origin. Window identity is the real check — an unrelated page
  // cannot obtain this frame's window — but the origin is verified too.
  const origin = event.origin;
  const expected =
    typeof window === 'undefined' ? undefined : window.location?.origin;
  if (
    typeof origin === 'string' &&
    origin !== '' &&
    origin !== 'null' &&
    origin !== expected
  ) {
    return false;
  }

  const data = event.data as { type?: unknown } | null;
  return Boolean(data) && data?.type === ARTIFACT_SANDBOX_READY;
}

export function postArtifactDocument(
  frame: HTMLIFrameElement | null,
  html: string
): void {
  frame?.contentWindow?.postMessage(
    { type: ARTIFACT_SANDBOX_RENDER, html },
    '*'
  );
}

const DEFAULT_FRAGMENT_STYLE = `
  body {
    font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
    margin: 0;
    padding: 16px;
    background: white;
    color: #333;
  }
  * { box-sizing: border-box; }
`;

export function isFullHtmlDocument(content: string): boolean {
  const trimmed = content.trim();

  return (
    /^<!doctype\s+html/i.test(trimmed) ||
    /<html[\s>]/i.test(trimmed) ||
    (/<head[\s>]/i.test(trimmed) && /<body[\s>]/i.test(trimmed))
  );
}

export function mergeHtmlArtifactFiles(
  htmlContent: string,
  styleBlocks: string[],
  scriptBlocks: string[]
): string {
  let merged = htmlContent.trim();

  if (styleBlocks.length > 0) {
    const styles = `\n<style>\n${styleBlocks.join('\n\n')}\n</style>\n`;
    merged = injectIntoHead(merged, styles);
  }

  if (scriptBlocks.length > 0) {
    const scripts = `\n<script>\n${scriptBlocks.join('\n\n')}\n</script>\n`;
    merged = injectBeforeBodyClose(merged, scripts);
  }

  return merged;
}

export function buildHtmlArtifactDocument(
  content: string,
  title = 'HTML Artifact'
): string {
  const trimmed = content.trim();

  if (isFullHtmlDocument(trimmed)) {
    return ensurePreviewHeadTags(trimmed, title);
  }

  return `<!DOCTYPE html>
<html>
  <head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <base target="_blank">
    <title>${escapeHtml(title)}</title>
    <style>${DEFAULT_FRAGMENT_STYLE}</style>
  </head>
  <body>
    ${trimmed}
  </body>
</html>`;
}

function decodeSvgEntities(value: string): string {
  return value
    .replace(/&#x([0-9a-f]+);?/gi, (_m, hex: string) =>
      String.fromCodePoint(Number.parseInt(hex, 16))
    )
    .replace(/&#([0-9]+);?/g, (_m, dec: string) =>
      String.fromCodePoint(Number.parseInt(dec, 10))
    );
}

export function isSvgArtifactMarkup(content: string): boolean {
  const withoutComments = content
    .replace(/^\s*(?:<\?xml[\s\S]*?\?>|<!--[\s\S]*?-->\s*)+/i, '')
    .trim();
  return /^<svg[\s>]/i.test(withoutComments);
}

function stripControlAndZeroWidthChars(value: string): string {
  let out = '';
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x20 || (code >= 0x200b && code <= 0x200d) || code === 0xfeff) {
      continue;
    }
    out += value[i];
  }
  return out;
}

export function sanitizeSvgMarkup(content: string): string {
  let sanitized = content
    .replace(/<\?xml[\s\S]*?\?>/gi, '')
    .replace(/<!DOCTYPE[\s\S]*?(\[[\s\S]*?\])?\s*>/gi, '')
    .replace(/<!ENTITY[\s\S]*?>/gi, '')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<script\b[^>]*\/?>/gi, '')
    .replace(/<foreignObject\b[^>]*>[\s\S]*?<\/foreignObject>/gi, '')
    .replace(/<foreignObject\b[^>]*\/?>/gi, '')
    .replace(/<iframe\b[^>]*>[\s\S]*?<\/iframe>/gi, '')
    .replace(/<iframe\b[^>]*\/?>/gi, '')
    .replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');

  sanitized = sanitized.replace(
    /\s+((?:xlink:)?href)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi,
    (match, attr: string, dq?: string, sq?: string, bare?: string) => {
      const raw = dq ?? sq ?? bare ?? '';
      const normalized = stripControlAndZeroWidthChars(
        decodeSvgEntities(raw)
      ).toLowerCase();
      if (normalized.startsWith('#')) return match;
      if (
        normalized.startsWith('data:image/') &&
        !normalized.startsWith('data:image/svg+xml')
      ) {
        return match;
      }
      if (
        /^(?:javascript|vbscript|data|https?|ftp|file|blob):/i.test(
          normalized
        ) ||
        normalized.startsWith('//')
      ) {
        return ` ${attr}=""`;
      }
      return match;
    }
  );

  sanitized = sanitized.replace(
    /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*))\s*\)/gi,
    (match, dq?: string, sq?: string, bare?: string) => {
      const raw = (dq ?? sq ?? bare ?? '').trim();
      const normalized = stripControlAndZeroWidthChars(
        decodeSvgEntities(raw)
      ).toLowerCase();
      if (normalized.startsWith('#')) return match;
      return 'none';
    }
  );

  return sanitized;
}

export function buildSvgArtifactDocument(
  content: string,
  title = 'SVG Artifact'
): string {
  const safeContent = sanitizeSvgMarkup(content);
  return `<!DOCTYPE html>
<html>
  <head>
    <meta charset="UTF-8">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'none'; object-src 'none'; img-src data: blob:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>${escapeHtml(title)}</title>
    <style>
      html, body { width: 100%; height: 100%; margin: 0; }
      body { display: flex; align-items: center; justify-content: center; overflow: auto; }
      svg { max-width: 100%; max-height: 100%; }
    </style>
  </head>
  <body>${safeContent}</body>
</html>`;
}

function ensurePreviewHeadTags(htmlContent: string, title: string): string {
  let html = htmlContent.replace(/<base\b[^>]*>/gi, '');

  if (!/<head[\s>]/i.test(html)) {
    html = html.replace(/<html([^>]*)>/i, '<html$1><head></head>');
  }

  const tags: string[] = [];
  if (!/<meta\s+charset=/i.test(html)) {
    tags.push('<meta charset="UTF-8">');
  }
  if (!/<meta\s+name=["']viewport["']/i.test(html)) {
    tags.push(
      '<meta name="viewport" content="width=device-width, initial-scale=1.0">'
    );
  }
  tags.push('<base target="_blank">');
  if (!/<title[\s>]/i.test(html)) {
    tags.push(`<title>${escapeHtml(title)}</title>`);
  }

  return injectAfterHeadOpen(html, `\n    ${tags.join('\n    ')}`);
}

function injectAfterHeadOpen(htmlContent: string, payload: string): string {
  // The whitespace is required: `<head[^>]*>` also matches `<header>`, which
  // would move these tags into the body.
  const headOpen = /<head(\s[^>]*)?>/i;
  if (headOpen.test(htmlContent)) {
    return htmlContent.replace(headOpen, match => `${match}${payload}`);
  }

  return `${payload}\n${htmlContent}`;
}

function injectIntoHead(htmlContent: string, payload: string): string {
  if (/<\/head>/i.test(htmlContent)) {
    return htmlContent.replace(/<\/head>/i, `${payload}</head>`);
  }

  if (/<html[^>]*>/i.test(htmlContent)) {
    return htmlContent.replace(
      /<html([^>]*)>/i,
      `<html$1><head>${payload}</head>`
    );
  }

  return `${payload}${htmlContent}`;
}

function injectBeforeBodyClose(htmlContent: string, payload: string): string {
  if (/<\/body>/i.test(htmlContent)) {
    return htmlContent.replace(/<\/body>/i, `${payload}</body>`);
  }

  return `${htmlContent}${payload}`;
}

export function escapeArtifactHtml(value: string): string {
  return escapeHtml(value);
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
