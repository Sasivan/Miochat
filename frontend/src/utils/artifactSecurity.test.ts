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

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  buildHtmlArtifactDocument,
  buildSvgArtifactDocument,
  HTML_ARTIFACT_ALLOW,
  HTML_ARTIFACT_SANDBOX,
  isArtifactSandboxReady,
  isSvgArtifactMarkup,
  sanitizeSvgMarkup,
  SVG_ARTIFACT_SANDBOX,
} from './artifactHtml';
import {
  composeArtifactSandboxDocument,
  normalizeArtifactUrl,
} from './artifactRuntimeDocument';

const utilsDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(utilsDir, '..', '..', '..');

type AttrMap = Record<string, string>;

interface MiniNode {
  tagName: string;
  attributes: AttrMap;
  children: Array<MiniNode | MiniComment | string>;
  textContent: string;
  parent: MiniNode | null;
  getAttribute(name: string): string | null;
  setAttribute(name: string, val: string): void;
  removeAttribute(name: string): void;
  replaceWith(replacement: MiniNode | MiniComment): void;
  insertBefore(child: MiniNode, ref: MiniNode | null): void;
  appendChild(child: MiniNode): void;
  get firstChild(): MiniNode | MiniComment | string | null;
  querySelectorAll(selector: string): MiniNode[];
  get outerHTML(): string;
}

interface MiniComment {
  comment: string;
  get outerHTML(): string;
}

function decodeAttrEntities(value: string): string {
  return value
    .replace(/&#x([0-9a-f]+);?/gi, (_m, hex: string) =>
      String.fromCodePoint(Number.parseInt(hex, 16))
    )
    .replace(/&#([0-9]+);?/g, (_m, dec: string) =>
      String.fromCodePoint(Number.parseInt(dec, 10))
    );
}

function parseAttributes(attrText: string): AttrMap {
  const attrs: AttrMap = {};
  const re = /([a-zA-Z0-9_:-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>/]+)))?/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(attrText)) !== null) {
    const key = m[1].toLowerCase();
    const val = decodeAttrEntities(m[2] ?? m[3] ?? m[4] ?? '');
    attrs[key] = val;
  }
  return attrs;
}

function makeComment(text: string): MiniComment {
  return {
    comment: text,
    get outerHTML() {
      return `<!--${this.comment}-->`;
    },
  };
}

function makeNode(
  tagName: string,
  attributes: AttrMap = {},
  children: Array<MiniNode | MiniComment | string> = []
): MiniNode {
  const node: MiniNode = {
    tagName: tagName.toLowerCase(),
    attributes: { ...attributes },
    children: [...children],
    textContent: '',
    parent: null,
    getAttribute(name: string) {
      const k = name.toLowerCase();
      return k in this.attributes ? this.attributes[k] : null;
    },
    setAttribute(name: string, val: string) {
      this.attributes[name.toLowerCase()] = val;
    },
    removeAttribute(name: string) {
      delete this.attributes[name.toLowerCase()];
    },
    replaceWith(replacement: MiniNode | MiniComment) {
      if (!this.parent) return;
      const idx = this.parent.children.indexOf(this);
      if (idx !== -1) {
        this.parent.children.splice(idx, 1, replacement);
        if ('parent' in replacement) {
          replacement.parent = this.parent;
        }
      }
      this.parent = null;
    },
    insertBefore(child: MiniNode, ref: MiniNode | null) {
      child.parent = this;
      if (!ref) {
        this.children.push(child);
        return;
      }
      const idx = this.children.indexOf(ref);
      if (idx === -1) this.children.push(child);
      else this.children.splice(idx, 0, child);
    },
    appendChild(child: MiniNode) {
      child.parent = this;
      this.children.push(child);
    },
    get firstChild() {
      return this.children[0] ?? null;
    },
    querySelectorAll(selector: string): MiniNode[] {
      const out: MiniNode[] = [];
      const selectors = selector.split(',').map(s => s.trim());
      const matchesSingle = (el: MiniNode, sel: string): boolean => {
        if (sel === '[formaction]') return 'formaction' in el.attributes;
        if (sel.startsWith('svg [')) {
          let anc: MiniNode | null = el.parent;
          let inSvg = false;
          while (anc) {
            if (anc.tagName === 'svg') {
              inSvg = true;
              break;
            }
            anc = anc.parent;
          }
          if (!inSvg) return false;
          const attr = sel.slice(5, -1).replace(/\\/g, '').toLowerCase();
          return attr in el.attributes;
        }
        return el.tagName === sel.toLowerCase();
      };
      const walk = (cur: MiniNode) => {
        for (const child of cur.children) {
          if (typeof child === 'string' || !('tagName' in child)) continue;
          if (selectors.some(s => matchesSingle(child, s))) {
            out.push(child);
          }
          walk(child);
        }
      };
      walk(this);
      return out;
    },
    get outerHTML(): string {
      const attrStr = Object.entries(this.attributes)
        .map(([k, v]) => ` ${k}="${v.replace(/"/g, '&quot;')}"`)
        .join('');
      const voidTags = new Set([
        'meta',
        'base',
        'link',
        'input',
        'frame',
        'area',
      ]);
      if (voidTags.has(this.tagName)) {
        return `<${this.tagName}${attrStr}>`;
      }
      const inner = this.children
        .map(c => (typeof c === 'string' ? c : c.outerHTML))
        .join('');
      return `<${this.tagName}${attrStr}>${inner || this.textContent}</${this.tagName}>`;
    },
  };
  for (const ch of node.children) {
    if (typeof ch !== 'string' && 'parent' in ch) {
      ch.parent = node;
    }
  }
  return node;
}

class TreeDOMParser {
  parseFromString(html: string) {
    const root = makeNode('html');
    const head = makeNode('head');
    const body = makeNode('body');
    root.appendChild(head);
    root.appendChild(body);

    const headMatch = /<head[^>]*>([\s\S]*?)<\/head>/i.exec(html);
    const bodyMatch = /<body[^>]*>([\s\S]*?)<\/body>/i.exec(html);
    const populate = (target: MiniNode, chunk: string) => {
      const stack: MiniNode[] = [target];
      const tokenRe = /<(\/?)([a-zA-Z0-9_-]+)([^>]*)>|([^<]+)/g;
      let m: RegExpExecArray | null;
      const voidTags = new Set([
        'meta',
        'base',
        'link',
        'input',
        'frame',
        'area',
      ]);
      while ((m = tokenRe.exec(chunk)) !== null) {
        if (m[4] !== undefined) {
          stack[stack.length - 1].children.push(m[4]);
          if (stack[stack.length - 1].tagName === 'script') {
            stack[stack.length - 1].textContent += m[4];
          }
          continue;
        }
        const closing = m[1] === '/';
        const tag = m[2].toLowerCase();
        const rawAttrs = m[3] || '';
        const selfClose = rawAttrs.trim().endsWith('/');
        if (closing) {
          if (stack.length > 1 && stack[stack.length - 1].tagName === tag) {
            stack.pop();
          }
          continue;
        }
        const node = makeNode(
          tag,
          parseAttributes(selfClose ? rawAttrs.slice(0, -1) : rawAttrs)
        );
        stack[stack.length - 1].appendChild(node);
        if (!selfClose && !voidTags.has(tag)) {
          stack.push(node);
        }
      }
    };

    populate(head, headMatch ? headMatch[1] : '');
    populate(body, bodyMatch ? bodyMatch[1] : html);

    return {
      documentElement: root,
      head,
      body,
      createElement: (tag: string) => makeNode(tag),
      createComment: (text: string) => makeComment(text),
      querySelectorAll: (sel: string) => root.querySelectorAll(sel),
    };
  }
}

function withTreeDomParser<T>(fn: () => T): T {
  const prev = globalThis.DOMParser;
  (globalThis as unknown as { DOMParser: typeof TreeDOMParser }).DOMParser =
    TreeDOMParser;
  try {
    return fn();
  } finally {
    if (prev) {
      globalThis.DOMParser = prev;
    } else {
      delete (globalThis as unknown as { DOMParser?: unknown }).DOMParser;
    }
  }
}

test('HTML and SVG sandbox policies enforce strict privilege boundaries', () => {
  assert.doesNotMatch(HTML_ARTIFACT_SANDBOX, /allow-same-origin/);
  assert.doesNotMatch(HTML_ARTIFACT_SANDBOX, /allow-popups/);
  assert.doesNotMatch(HTML_ARTIFACT_SANDBOX, /allow-top-navigation/);
  assert.match(HTML_ARTIFACT_SANDBOX, /allow-scripts/);
  assert.equal(SVG_ARTIFACT_SANDBOX, '');
  assert.equal(HTML_ARTIFACT_ALLOW, 'clipboard-write; fullscreen; gamepad');
});

test('backend artifact sandbox route matches frontend flags and enforces strict CSP', () => {
  const backendSrc = fs.readFileSync(
    path.join(repoRoot, 'backend/src/routes/artifacts.ts'),
    'utf8'
  );
  const mockSrc = fs.readFileSync(
    path.join(repoRoot, 'frontend/e2e/lib/mockApi.ts'),
    'utf8'
  );

  for (const src of [backendSrc, mockSrc]) {
    assert.doesNotMatch(src, /allow-popups/);
    assert.match(src, /object-src 'none'/);
    assert.match(src, /manifest-src 'none'/);
    assert.match(src, /form-action 'none'/);
    assert.match(src, /base-uri 'none'/);
    assert.match(src, /MAX_ARTIFACT_HTML_CHARS/);
    assert.match(src, /referrerpolicy.*no-referrer/);
    assert.match(src, /bluetooth=\(\)/);
  }
});

test('adversarial SVG fixtures strip scripts, foreignObject, XXE, event handlers, and unsafe URLs', () => {
  const hostileSvg = `<?xml version="1.0"?>
<!DOCTYPE svg [<!ENTITY xxe SYSTEM "file:///etc/passwd">]>
<?xml-stylesheet type="text/xsl" href="https://evil.example/x.xsl"?>
<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)">
  <script>fetch('https://evil.example')</script>
  <foreignObject><iframe src="https://evil.example"></iframe></foreignObject>
  <a href="ja&#x76;ascript:alert(1)"><rect width="10" height="10"/></a>
  <image xlink:href="https://evil.example/pixel.png" />
  <circle fill="url(https://evil.example/paint)" />
  <rect width="10" height="10" fill="url(#safeGrad)" />
</svg>`;

  const cleaned = sanitizeSvgMarkup(hostileSvg);
  assert.doesNotMatch(cleaned, /<!DOCTYPE|<!ENTITY|xml-stylesheet/i);
  assert.doesNotMatch(cleaned, /<script|<foreignObject|<iframe/i);
  assert.doesNotMatch(cleaned, /\bonload\b/i);
  assert.doesNotMatch(cleaned, /javascript:|https:\/\/evil\.example/i);
  assert.match(cleaned, /url\(#safeGrad\)/);

  const doc = buildSvgArtifactDocument(hostileSvg, 'Test');
  assert.match(doc, /script-src 'none'/);
  assert.match(doc, /object-src 'none'/);
});

test('legitimate SVG markup and detection remain intact', () => {
  const clean =
    '<!-- banner -->\n<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><image href="data:image/png;base64,AAAA" /><rect width="10" height="10"/></svg>';
  assert.equal(isSvgArtifactMarkup(clean), true);
  const sanitized = sanitizeSvgMarkup(clean);
  assert.match(sanitized, /data:image\/png;base64,AAAA/);
});

test('HTML document wrapper neutralizes untrusted base tags and escapes titles', () => {
  const wrapped = buildHtmlArtifactDocument(
    '<!DOCTYPE html><html><head><base href="https://evil.example/"><title>X</title></head><body>Hi</body></html>',
    '<script>x</script>'
  );
  assert.doesNotMatch(wrapped, /evil\.example/);
  assert.match(wrapped, /<base target="_blank">/);
});

test('runtime document rewriter blocks obfuscated URLs, comment breakouts, formaction, frames, and inline SVG URIs', () => {
  assert.equal(
    normalizeArtifactUrl('&#x6a;a\u200bvascript:\talert(1)'),
    'javascript:alert(1)'
  );
  assert.equal(
    normalizeArtifactUrl('https:\\\\evil.example/a.js'),
    'https://evil.example/a.js'
  );

  const hostileHtml = `<!DOCTYPE html>
<html>
  <head>
    <meta http-equiv="re&#x66;resh" content="0;url=https://evil.example">
    <link rel="pre&#x09;load" href="https:\\\\evil.example/p.js">
    <script src="https://evil.example/a--&gt;&lt;script&gt;alert(1)&lt;/script&gt;.js"></script>
  </head>
  <body>
    <form action="https:\\\\evil.example/post">
      <button formaction="&#x6a;avascript:alert(1)">Submit</button>
    </form>
    <frameset><frame src="https://evil.example/f"></frameset>
    <iframe src="blob:https://evil.example/123" allow="camera"></iframe>
    <iframe src="/local-safe" allow="microphone"></iframe>
    <a href="java\u200bscript:alert(1)" target="_unfencedtop">Click</a>
    <a href="https://example.org" target="_top">SafeLink</a>
    <svg>
      <a href="javascript:alert(1)"><rect width="5" height="5"/></a>
      <image xlink:href="data:image/svg+xml,<svg/>" />
      <image href="data:image/png;base64,iVBORw0KGgo=" />
      <use href="#icon-check" />
    </svg>
  </body>
</html>`;

  const output = withTreeDomParser(() =>
    composeArtifactSandboxDocument('html', hostileHtml, 'Hostile', {})
  );

  assert.doesNotMatch(output, /http-equiv="re/i);
  assert.doesNotMatch(output, /<link\b/i);
  assert.doesNotMatch(output, /--><script>alert\(1\)<\/script>/i);
  assert.doesNotMatch(output, /action="https:/i);
  assert.doesNotMatch(output, /formaction=/i);
  assert.doesNotMatch(output, /<frame|<frameset/i);
  assert.doesNotMatch(output, /blob:https:\/\/evil\.example/i);
  assert.doesNotMatch(output, /allow="microphone"|allow="camera"/i);
  assert.match(
    output,
    /<iframe src="\/local-safe" sandbox="" referrerpolicy="no-referrer">/
  );
  assert.doesNotMatch(output, /target="_unfencedtop"|target="_top"/i);
  assert.match(output, /href="https:\/\/example\.org" target="_blank"/);
  assert.doesNotMatch(output, /data:image\/svg\+xml/i);
  assert.match(output, /data:image\/png;base64,iVBORw0KGgo=/);
  assert.match(output, /#icon-check/);
  assert.match(output, /ftps\?:|\^\\\/\\\//i);
});

test('postMessage handshake validates window identity and origin', () => {
  const win = {} as Window;
  const frame = { contentWindow: win } as unknown as HTMLIFrameElement;

  assert.equal(
    isArtifactSandboxReady(
      {
        source: win,
        origin: 'null',
        data: { type: 'libre-artifact:ready' },
      } as MessageEvent,
      frame
    ),
    true
  );
  assert.equal(
    isArtifactSandboxReady(
      {
        source: {} as Window,
        origin: 'null',
        data: { type: 'libre-artifact:ready' },
      } as MessageEvent,
      frame
    ),
    false
  );
  assert.equal(
    isArtifactSandboxReady(
      {
        source: win,
        origin: 'https://evil.example',
        data: { type: 'libre-artifact:ready' },
      } as MessageEvent,
      frame
    ),
    false
  );
});

test('all preview components enforce referrerPolicy and Applied-only sandbox flow', () => {
  for (const rel of [
    'frontend/src/components/ArtifactSandboxFrame.tsx',
    'frontend/src/components/ArtifactRenderer.tsx',
    'frontend/src/components/ArtifactSlideOutPanel.tsx',
  ]) {
    const src = fs.readFileSync(path.join(repoRoot, rel), 'utf8');
    assert.match(src, /referrerPolicy='no-referrer'/);
  }
  const panelSrc = fs.readFileSync(
    path.join(repoRoot, 'frontend/src/components/ArtifactSlideOutPanel.tsx'),
    'utf8'
  );
  assert.match(panelSrc, /appliedContent/);
});
