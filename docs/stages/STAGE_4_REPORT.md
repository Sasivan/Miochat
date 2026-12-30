# Stage 4 Report — S4A (Canvas Editor) & S4B (Sandbox & Work Isolation)

**Date:** 2026-12-29
**Status:** **S4A, S4B (incl. Docker Socket Corrective Batch), and S4C Complete / Verified** (Stage 5/6 not started)
**Repository:** Libre WebUI `v0.47.0` (`https://github.com/libre-webui/libre-webui`, commit `686b7ee98f1830c1c61d3c714f832732411e38b5`, Apache-2.0)

---

## 1. Summary

Integrated **`monaco-editor@0.58.0` (MIT)** into the existing Libre WebUI Artifact/Canvas slide-out panel (`ArtifactSlideOutPanel.tsx`) as a **lazy-loaded** code editor, preserving:

- Existing Artifact/Canvas layout, resize handle, version switcher, and theme styling (no dashboard redesign).
- Lightweight `react-syntax-highlighter` (`OptimizedSyntaxHighlighter`) for inline chat cards (`ArtifactRenderer.tsx`), message code blocks, and the Suspense loading fallback.
- Existing sandboxed preview isolation (`ArtifactSandboxFrame.tsx`, `artifactSandbox.ts`, `SVG_ARTIFACT_SANDBOX`, `buildSvgArtifactDocument`, and `backend/src/routes/artifacts.ts`) completely untouched.
- All accepted Stage 0–3 backend services, routes, and contracts completely untouched.

---

## 2. Dependency & License Evidence

| Package | Version | License | Install Scope | Lockfile Delta |
| :--- | :--- | :--- | :--- | :--- |
| `monaco-editor` | `0.58.0` (exact) | MIT (`Copyright (c) 2016 - present Microsoft Corporation`) | `frontend/package.json` (`--workspace=frontend --save-exact`) | `+46` lines in root `package-lock.json` |

No other npm dependencies were added, upgraded, or removed. Playwright was not installed or executed in S4A.

### Monaco `0.58.0` ESM Layout Notes

Verified directly against installed `node_modules/monaco-editor`:

- `package.json` `exports` maps `"./*.js"` → `"./esm/vs/*.js"` and `"."` → `"./esm/vs/index.js"`.
- Core API imported via official subpath `monaco-editor/editor/editor.api.js` (NOT bare `monaco-editor` or `editor.main.js`).
- Basic language definitions live under `languages/definitions/<lang>/register.js` (NOT legacy `basic-languages/<lang>/<lang>.contribution.js`).
- Language service features live under `languages/features/{json,css,html,typescript}/register.js` (with `.d.ts` declarations).
- Workers imported via Vite `?worker` from:
  - `monaco-editor/editor/editor.worker.js?worker`
  - `monaco-editor/language/json/json.worker.js?worker`
  - `monaco-editor/language/css/css.worker.js?worker`
  - `monaco-editor/language/html/html.worker.js?worker`
  - `monaco-editor/language/typescript/ts.worker.js?worker`

---

## 3. Architecture & Design

### 3.1 Pure Editor Helpers (`frontend/src/utils/artifactEditor.ts`)

- **Allowed language set:** `javascript`, `typescript`, `json`, `html`, `css`, `scss`, `less`, `markdown`, `xml`, `plaintext`. Unrecognized language hints fall back to `plaintext` instead of requesting unregistered grammars/workers.
- **Deterministic model URIs:** `inmemory://libre-webui-artifacts/<encoded-id>.<ext>` (non-filesystem, collision-safe, infers `.tsx`/`.jsx` for `react` artifacts and `.ts`/`.js` otherwise).
- **Large-file safeguards:**
  - `> 256 KiB` or `> 5,000` lines → `large-lite` mode (keeps file editable; disables folding, wordWrap, hover, bracket pair colorization, occurrences highlight, quickSuggestions, and line highlight).
  - `> 2 MiB` → `readonly-fallback` mode (skips mounting Monaco; renders a lightweight monospace `<pre>` view with an explanatory notice).
- **Malformed content handling:** `validateJsonContent()` performs non-throwing `JSON.parse` validation for inline toolbar feedback without crashing Monaco or the panel.
- **Per-artifact draft store:** `ArtifactDraftMap` keyed by `artifact.id`, tracking `{ baseContent, draftContent, appliedContent, language, updatedAt }`.
  - Unsaved edits (`draftContent !== appliedContent`) stay isolated per artifact and survive panel resizing, `preview` ↔ `code` toggles, switching to another artifact/version, and in-app SPA navigation **while the panel remains mounted and open**. Because `App.tsx` conditionally renders `<ArtifactSlideOutPanel />` behind `hasWorkspaceAccess && artifactPanelOpen`, closing the panel, refreshing the page, logging out, or losing the session unmounts it and discards unsaved drafts.
  - Explicit **Apply** (`Ctrl/Cmd+S`) commits `draftContent` to `appliedContent`, which drives the sandboxed preview iframe (`ArtifactSandboxFrame` / `buildSvgArtifactDocument`) and JSON preview.
  - **Revert** restores `draftContent` to `appliedContent`; **Reset** restores back to original artifact content and prunes clean map entries.

### 3.2 Lazy Monaco Component (`frontend/src/components/ArtifactMonacoEditor.tsx`)

- Loaded **only** via `React.lazy(() => import('@/components/ArtifactMonacoEditor'))` inside `ArtifactSlideOutPanel.tsx`.
- Registers only the 8 targeted language definitions (`css`, `html`, `javascript`, `less`, `markdown`, `scss`, `typescript`, `xml`) plus the 4 language services (`json`, `css`, `html`, `typescript`) and targeted editor contribs (`bracketMatching`, `clipboard`, `comment`, `contextmenu`, `cursorUndo`, `findController`, `folding`, `hoverContribution`, `indentation`, `linesOperations`, `multicursor`, `wordOperations`).
- Configures `self.MonacoEnvironment.getWorker` once with a module-level guard.
- Sets JS/TS compiler options to `target: ScriptTarget.ES2020`, `jsx: JsxEmit.ReactJSX`, `allowJs: true`, `allowNonTsExtensions: true`, `noEmit: true`, `noSemanticValidation: true`, `noSyntaxValidation: false` (prevents spurious missing-module errors on standalone artifact snippets while keeping syntax checks active).
- Enables strict JSON validation (`validate: true`, `allowComments: false`, `trailingCommas: 'error'`).
- Defaults: `automaticLayout: true`, `lineNumbers: 'on'`, `minimap: { enabled: false }`, `tabSize: 2`, `scrollBeyondLastLine: false`, `accessibilitySupport: 'auto'`, `ariaLabel`, light/dark theme synced to Libre WebUI (`vs` / `vs-dark`).
- Keyboard shortcut: `Ctrl/Cmd+S` triggers `onApply`.
- React 19 safe ref syncing via `useEffect` (passes `eslint --max-warnings 0` with `react-hooks/refs`).
- Leak prevention: detaches (`editor.setModel(null)`) and disposes prior/same-URI models and `onDidChangeContent` listeners on artifact/language switch, and disposes listener, editor, and active model on unmount.

### 3.3 Surgical Panel Integration (`frontend/src/components/ArtifactSlideOutPanel.tsx`)

- Replaced read-only `OptimizedSyntaxHighlighter` inside `renderCode()` with the lazy `LazyArtifactMonacoEditor` wrapped in `Suspense` (using `OptimizedSyntaxHighlighter` as loading fallback) and `ArtifactEditorErrorBoundary` (falling back to an accessible `<textarea>` with retry if chunk/worker loading or editor init throws).
- Added a compact single-row editor toolbar (`artifact-editor-toolbar`) showing resolved language, `Unsaved edits` / `Edited` indicator, inline malformed-JSON warning, and `Revert`/`Reset` + `Apply` buttons.
- Added a subtle amber unsaved-edits dot in the panel header when switching back to `preview` with unapplied edits.
- Added `json` to `shouldShowViewToggle()` so users can switch between formatted JSON preview and raw Monaco editing (including a `Code` button inside the invalid-JSON fallback).
- Preserved `ArtifactSandboxFrame`, `SVG_ARTIFACT_SANDBOX`, `buildSvgArtifactDocument`, resize handle, version switcher, and copy/download actions. Sandboxed preview always receives `appliedContent`; copy/download use `draftContent` while in code view and `appliedContent` while in preview view.
- No locale JSON files were modified (new labels use `t(key, defaultValue)` to avoid cross-locale drift across 20+ translations).

---

## 4. Before / After Bundle Measurements

Built with Vite `^8.4.4` (Rolldown) and TypeScript `^7.1.2` (`npm run build`, exit `0`, `10.22s`).

| Metric | Before Monaco (Baseline) | After S4A | Delta |
| :--- | ---: | ---: | ---: |
| Initial `index.html` eager payload (raw) | `1646.89 KB` | `1647.45 KB` (42 files) | `+0.56 KB` (`+0.03%`) |
| Initial `index.html` eager payload (gzip) | — | `457.49 KB` | — |
| Monaco refs in initial `index.html` assets | `0` | **`0` (NONE)** | `0` |
| `js/ArtifactSlideOutPanel-*.js` (raw / gz) | `15.68 KB` | `22.53 KB` / `6.10 KB` | `+6.85 KB` |
| `js/ArtifactContainer-*.js` (raw / gz) | — | `14.51 KB` / `3.17 KB` | Zero Monaco |
| `js/artifactEditor-*.js` (pure TS, raw / gz) | — | `3.01 KB` / `1.16 KB` | New |
| `js/ArtifactMonacoEditor-*.js` (lazy, raw / gz) | — | `11.23 KB` / `3.96 KB` | New (lazy) |
| `js/editor.api-*.js` (lazy core, raw / gz) | — | `2752.75 KB` / `701.51 KB` | New (lazy) |
| `assets/codicon-*.ttf` (raw / gz) | — | `150.90 KB` / `74.36 KB` | New (lazy) |
| `assets/editor.worker-*.js` (raw / gz) | — | `333.09 KB` / `96.87 KB` | New (lazy worker) |
| `assets/json.worker-*.js` (raw / gz) | — | `458.93 KB` / `131.55 KB` | New (lazy worker) |
| `assets/html.worker-*.js` (raw / gz) | — | `761.90 KB` / `197.38 KB` | New (lazy worker) |
| `assets/css.worker-*.js` (raw / gz) | — | `1088.79 KB` / `246.58 KB` | New (lazy worker) |
| `assets/ts.worker-*.js` (raw / gz) | — | `6793.71 KB` / `1459.48 KB` | New (lazy worker) |
| Total `dist/js` | `123` files / `10424.00 KB` | `144` files / `14484.86 KB` | `+21` files / `+4060.86 KB` |

Verified dynamic import boundary: `js/ArtifactSlideOutPanel-YK_H5cJj.js` references `ArtifactMonacoEditor` solely via `import("./ArtifactMonacoEditor-...")`. No other chunk or `index.html` asset imports it.

---

## 5. File Inventory (S4A Only)

### Modified
- `frontend/package.json` (`+1` line: `"monaco-editor": "0.58.0"`)
- `package-lock.json` (`+46` lines)
- `frontend/src/components/ArtifactSlideOutPanel.tsx` (`+331 / -38` lines)

### Added
- `frontend/src/utils/artifactEditor.ts`
- `frontend/src/components/ArtifactMonacoEditor.tsx`
- `frontend/src/utils/artifactEditor.test.ts`

### Verified Untouched (empty `git diff`)
- `backend/src/routes/artifacts.ts`
- `backend/src/strands/sandbox.ts`
- `frontend/src/components/ArtifactSandboxFrame.tsx`
- `frontend/src/components/ArtifactRenderer.tsx`
- `frontend/src/utils/artifactSandbox.ts`
- `frontend/src/utils/artifactHtml.ts`
- `frontend/src/utils/artifactParser.ts`
- All Stage 0–3 accepted backend files and `frontend/vite.config.ts`.

---

## 6. Verification Results

All checks ran cleanly on the final code:

1. **ESLint (`--max-warnings 0`)** on `artifactEditor.ts`, `artifactEditor.test.ts`, `ArtifactMonacoEditor.tsx`, `ArtifactSlideOutPanel.tsx`: **0 errors, 0 warnings** (after fixing React 19 `react-hooks/refs` in `ArtifactMonacoEditor.tsx` by moving callback ref updates into `useEffect`).
2. **Type-check (`npm run type-check`)** (`tsc --noEmit && tsc --noEmit --project tsconfig.node.json` on TypeScript `7.1.2`): **PASS (exit 0)**.
3. **Production build (`npm run build`)** (including `build:artifact-runtime`): **PASS (exit 0, 10.22s)**.
4. **Unit & bundle tests (`node --import tsx --test src/utils/artifactEditor.test.ts src/utils/artifactParser.test.ts src/utils/artifactHtml.test.ts`)**: **14/14 PASS** (`1446.95 ms`).
   - `artifactEditor.test.ts` (`8/8`):
     1. `language resolution covers JS/TS/JSON/HTML/CSS/Markdown/XML/SVG and falls back safely`
     2. `model URIs are isolated, non-filesystem, and safe for special characters`
     3. `edit, apply, revert, reset, and reopen draft lifecycle works cleanly`
     4. `unsaved edits are isolated across artifact switching and preserved on reopen`
     5. `large-file safeguards downgrade rich features and fall back to read-only past limit`
     6. `malformed JSON and hostile markup are handled safely without throwing`
     7. `Monaco wrapper, panel, and lightweight renderer preserve architecture & security invariants`
     8. `built frontend excludes Monaco from initial index.html and isolates lazy workers`
   - `artifactHtml.test.ts` (`4/4`): sandbox policy, clipboard delegation, SVG CSP/escaping, no `dangerouslySetInnerHTML`.
   - `artifactParser.test.ts` (`2/2`): hostile title parsing without live DOM execution, non-DOM fallback.

Historical Stage 0–3 test suites and Playwright E2E were intentionally **not** run per S4A scope constraints.

---

## 7. Honest Limitations & Deferred Items

1. **No live browser / Web Worker runtime smoke test yet:** No system browser (`chromium`, `google-chrome`, `firefox`) or Playwright browser binary is installed in this container (`~/.cache/ms-playwright` contains no browser executable), and installing Playwright is out of scope for S4A. All 5 emitted workers were verified as classic scripts via `new vm.Script(...)` (zero ESM syntax leakage), and the compiled `MonacoEnvironment.getWorker` mapping was inspected verbatim; live browser worker instantiation, keyboard focus, pointer-drag `automaticLayout`, and DOM leak profiling remain deferred to the Playwright E2E batch.
2. **In-session, mount-scoped draft persistence only:** Edited artifact drafts live in React state inside `ArtifactSlideOutPanel`. They survive panel resizing, `preview` ↔ `code` toggles, artifact/version switching, and SPA route navigation **only while the panel remains open and mounted**. Closing the panel, refreshing the page, logging out, or session expiration unmounts `ArtifactSlideOutPanel` (via `App.tsx` `hasWorkspaceAccess && artifactPanelOpen`) and discards drafts. No edits persist to backend message history or across reloads (keeping auth/ownership/persistence contracts untouched for S4A).
3. **Heavy lazy TS worker & core chunk:** `ts.worker-*.js` (`6793.71 KB` raw / `1459.48 KB` gzip) and `editor.api-*.js` (`2752.75 KB` raw / `701.51 KB` gzip) are standard Monaco `0.58.0` assets, strictly isolated from `index.html` and fetched only on demand when opening editable code artifacts.
4. **Deferred Stage 4 batches (not started):** iframe preview hardening audit (**S4B**), **Work** container isolation review (`backend/src/strands/sandbox.ts`, **S4B**), and Playwright E2E smoke suite (**S4C**).
5. **Pre-existing non-S4A note:** Running `npm --prefix frontend exec` triggers an upstream `EOVERRIDE` conflict on `refractor@^5.0.0`; installing via workspace root (`npm --workspace=frontend`) and invoking `node --import tsx --test` directly inside `frontend/` avoids it cleanly.

---

## 8. Final Review Supplement (Verification Points & Git Diff)

### 8.1 Worker Configuration & Built Asset Verification

Source configuration in `frontend/src/components/ArtifactMonacoEditor.tsx` (lines 54–101):

```ts
import editorWorker from 'monaco-editor/editor/editor.worker.js?worker';
import jsonWorker from 'monaco-editor/language/json/json.worker.js?worker';
import cssWorker from 'monaco-editor/language/css/css.worker.js?worker';
import htmlWorker from 'monaco-editor/language/html/html.worker.js?worker';
import tsWorker from 'monaco-editor/language/typescript/ts.worker.js?worker';

let monacoConfigured = false;

function ensureMonacoEnvironment(): void {
  if (monacoConfigured || typeof self === 'undefined') {
    return;
  }
  monacoConfigured = true;

  const target = self as typeof self & {
    MonacoEnvironment?: {
      getWorker: (moduleId: string, label: string) => Worker;
    };
  };

  target.MonacoEnvironment = {
    getWorker(_moduleId: string, label: string): Worker {
      switch (label) {
        case 'json':
          return new jsonWorker();
        case 'css':
        case 'scss':
        case 'less':
          return new cssWorker();
        case 'html':
        case 'handlebars':
        case 'razor':
          return new htmlWorker();
        case 'typescript':
        case 'javascript':
          return new tsWorker();
        default:
          return new editorWorker();
      }
    },
  };
  // ... compilerOptions / diagnosticsOptions ...
}
```

Compiled output inside `frontend/dist/js/ArtifactMonacoEditor-dycttO5X.js`:

```js
function F(e){return new Worker(`/assets/editor.worker-665jy1n2.js`,{name:e?.name})}
function I(e){return new Worker(`/assets/json.worker-CSJbk2vQ.js`,{name:e?.name})}
function L(e){return new Worker(`/assets/css.worker-EDKYm3Ks.js`,{name:e?.name})}
function R(e){return new Worker(`/assets/html.worker-B9jltwAP.js`,{name:e?.name})}
function z(e){return new Worker(`/assets/ts.worker-C39tFd8X.js`,{name:e?.name})}
```

Classic-script syntax verification (`new vm.Script(code, { filename })` on each emitted worker):
- `assets/css.worker-EDKYm3Ks.js` (`1088.5 KB`) — **CLASSIC SCRIPT PARSE OK**
- `assets/editor.worker-665jy1n2.js` (`333.0 KB`) — **CLASSIC SCRIPT PARSE OK**
- `assets/html.worker-B9jltwAP.js` (`757.9 KB`) — **CLASSIC SCRIPT PARSE OK**
- `assets/json.worker-CSJbk2vQ.js` (`458.9 KB`) — **CLASSIC SCRIPT PARSE OK**
- `assets/ts.worker-C39tFd8X.js` (`6793.5 KB`) — **CLASSIC SCRIPT PARSE OK** (IIFE ending in `globalThis.ts=Nc,self.onmessage=...`)

Note on CSP: The main application shell has no restrictive `worker-src` blocking same-origin `/assets/*.worker-*.js` (only the untrusted artifact preview routes/documents set `worker-src blob:` and `UNTRUSTED_CONTENT_CSP`).

Note on deployed browser check: Live browser worker initialization has **not** been executed in this container because no browser binary is present; it should be verified in a real browser (opening JS/TS, JSON, HTML, CSS, and plain-text artifacts and confirming zero console/worker 404/CSP errors) as part of S4C / workstation QA.

### 8.2 Draft Lifecycle Verification Matrix

Confirmed directly against `frontend/src/App.tsx` (lines 491–499 and 830–834) and `frontend/src/components/ArtifactSlideOutPanel.tsx`:

| Scenario | Component Mounted? | Unsaved Draft Behavior |
| :--- | :--- | :--- |
| Panel resize (drag or keyboard arrow) | Yes | **Preserved** |
| Toggle `preview` ↔ `code` | Yes | **Preserved** (amber dot shown in header) |
| Switch artifact / version while panel stays open | Yes | **Preserved per `artifact.id`** |
| In-app SPA navigation while panel stays open | Yes (mounted outside `<Routes>`) | **Preserved** |
| Close panel & reopen | No (`artifactPanelOpen` toggles unmount) | **Discarded** *(correction from initial report wording)* |
| Full browser refresh / tab close | No | **Discarded** |
| Explicit logout | No (`hasWorkspaceAccess` becomes `false` → `closeArtifactPanel()`) | **Discarded** (no cross-user leak) |
| Session expiration / unauthenticated `/login` visit | No (`hasWorkspaceAccess` becomes `false` → `closeArtifactPanel()`) | **Discarded** (no cross-user leak) |

### 8.3 Editor Security Confirmation

- Untrusted artifact source is passed strictly as plain text to `monaco.editor.createModel(value, language, uri)` using non-filesystem `inmemory://libre-webui-artifacts/...` URIs.
- `ArtifactSlideOutPanel.tsx` never uses `dangerouslySetInnerHTML`.
- Clicking **Apply** (`Ctrl/Cmd+S`) only updates local `appliedContent` React state.
- Every preview path still flows through the exact untouched upstream isolation primitives:
  - HTML / React / Mermaid → `<ArtifactSandboxFrame content={appliedContent} ... />` (unchanged `ArtifactSandboxFrame.tsx`, `artifactSandbox.ts`).
  - SVG → `<iframe data-testid='artifact-svg-preview' srcDoc={buildSvgArtifactDocument(appliedContent, artifact.title)} sandbox={SVG_ARTIFACT_SANDBOX} />` (unchanged `artifactHtml.ts`).
  - HTML download → `buildHtmlArtifactDocument(activeExportContent, artifact.title)`.
  - JSON preview → `JSON.parse(appliedContent)` inside a `try/catch` displaying a safe error view with a `Code` button.
- `backend/src/routes/artifacts.ts`, `backend/src/strands/sandbox.ts`, `frontend/src/components/ArtifactSandboxFrame.tsx`, `frontend/src/components/ArtifactRenderer.tsx`, `frontend/src/utils/artifactSandbox.ts`, `frontend/src/utils/artifactHtml.ts`, and `frontend/src/utils/artifactParser.ts` all have **empty `git diff`**.

### 8.4 Final S4A Git Diff Summary

```text
 frontend/package.json                             |   1 +
 frontend/src/components/ArtifactSlideOutPanel.tsx | 331 +++++++++++++++++++---
 package-lock.json                                 |  46 +++
 3 files changed, 340 insertions(+), 38 deletions(-)
```

Untracked S4A files:
- `frontend/src/components/ArtifactMonacoEditor.tsx`
- `frontend/src/utils/artifactEditor.ts`
- `frontend/src/utils/artifactEditor.test.ts`

```diff
diff --git a/frontend/package.json b/frontend/package.json
index f16954d..11cf181 100644
--- a/frontend/package.json
+++ b/frontend/package.json
@@ -37,6 +37,7 @@
     "lucide-react": "^1.94.0",
     "mathjs": "^15.3.0",
     "mermaid": "^13.0.0",
+    "monaco-editor": "0.58.0",
     "papaparse": "^5.7.2",
     "plotly.js-dist-min": "^4.3.1",
     "react": "19.3.1",
```

`ArtifactSlideOutPanel.tsx` key diff summary (unchanged sandbox/header/resize/version code omitted):
- Added `LazyArtifactMonacoEditor = React.lazy(() => import('@/components/ArtifactMonacoEditor'))` and `ArtifactEditorErrorBoundary`.
- Added `drafts` (`ArtifactDraftMap`) and `editorRuntimeError` state, plus `handleDraftChange`, `handleApplyDraft`, `handleRevertDraft`.
- Switched `renderSandbox()` and `renderSvg()` input prop from `artifact.content` to `appliedContent` (leaving `<ArtifactSandboxFrame>`, `sandbox={SVG_ARTIFACT_SANDBOX}`, and `buildSvgArtifactDocument` unchanged).
- Replaced `renderCode()` read-only highlighter with toolbar (`artifact-editor-toolbar`), size-profile banner, `>2 MiB` `<pre>` read-only fallback, `ArtifactEditorErrorBoundary` textarea fallback, and `<Suspense>` loading fallback using `OptimizedSyntaxHighlighter` around `<LazyArtifactMonacoEditor>`.
- Switched `renderJson()` to `appliedContent` with a `Code` button on invalid JSON and added `'json'` to `shouldShowViewToggle()`.
- Switched `copyToClipboard` and `downloadArtifact` to `activeExportContent` (`draftContent` in code view, `appliedContent` in preview view) and added a subtle amber unsaved dot in the panel header.

---

## 9. Stage 4 Batch 2 (S4B): Sandbox & Work Isolation

**Status:** S4B Accepted / Closed (Zero new npm dependencies; Playwright / S4C and Stage 5/6 not started)

### 9.1 Threat Model

All model-generated artifacts, URLs, embedded markup, inline styles, SVG payloads, and optional Work container tasks are treated as **untrusted**:

| Threat Vector | Required Control |
| :--- | :--- |
| Parent DOM / cookie / `localStorage` / auth-state access from artifact previews | Opaque-origin sandboxed iframes — never combine `allow-scripts` with `allow-same-origin` |
| Unwanted popups, top-navigation, form hijacking, referrer leakage | Remove `allow-popups` and `allow-top-navigation`; set `referrerPolicy='no-referrer'`; CSP `form-action 'none'`, `base-uri 'none'`, `object-src 'none'`, `manifest-src 'none'` |
| Active SVG XSS / XXE (`<script>`, `<foreignObject>`, `<!DOCTYPE>`, `on*`, `javascript:`/`data:text/html`) | Validate and sanitize SVG separately from HTML before rendering inside a scriptless (`sandbox=""`) iframe with `script-src 'none'` |
| Malicious runtime-rewritten HTML (`<object>`, `<embed>`, `<applet>`, `<meta http-equiv="refresh">`, `<base href>`, nested `<iframe>`, obfuscated schemes) | Strip/neutralize in `rewriteGeneratedHtml()`, force `sandbox=""` and `referrerpolicy="no-referrer"` on remaining nested iframes, harden `isExternalUrl()` and storage shim regex |
| Oversized or spoofed `postMessage` render payloads | Enforce `MAX_ARTIFACT_HTML_CHARS = 10 * 1024 * 1024` in `SANDBOX_HOST_DOCUMENT`; preserve strict `event.source` and origin checks in `isArtifactSandboxReady()` |
| Host takeover via Docker socket (`/var/run/docker.sock`) or overstated proxy isolation | Keep optional Work execution **fail-closed / disabled by default** (`WORK_EXECUTION_ENABLED !== 'true'`); never claim `socket-proxy` is VM-equivalent; reject raw host socket and unapproved host mounts |

### 9.2 Work Isolation Research & License Matrix

| Option | License | Isolation Boundary | Shared Host Kernel? | VM-Equivalent? | Key Risk / Assessment |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `tecnativa/docker-socket-proxy` | Apache-2.0 | Alpine + HAProxy HTTP API allowlist filter | Yes | **No** | Reduces API surface only; no built-in TLS auth; noted **CVE-2026-78122** (improperly gated `/containers` endpoints) and bind-mount bypass risk when `CONTAINERS=1`/`VOLUMES=1`/`EXEC=1`/`POST=1` are enabled |
| Docker Rootless Mode | Apache-2.0 | RootlessKit + `slirp4netns` + user namespaces | Yes | **No** | Limits host root escalation, still shares host Linux kernel |
| gVisor (`runsc`) | Apache-2.0 | Go userspace application kernel intercepting syscalls (CNCF Sandbox) | No (userspace kernel) | **No** | Stronger syscall isolation than standard namespaces without nested virtualization |
| Kata Containers | Apache-2.0 | OCI/CRI containers inside lightweight VMs (QEMU / Cloud Hypervisor / Firecracker) | No | **Yes** | Hardware-virtualized guest kernel boundary |
| Firecracker microVM | Apache-2.0 | Rust VMM over Linux KVM, minimal device model | No | **Yes** | Dedicated guest kernel; requires KVM host support |

**Decision:** Keep Work execution **optional and fail-closed by default** (`WORK_EXECUTION_ENABLED !== 'true'` → HTTP `503` `WORK_EXECUTION_DISABLED`). Support explicit `WORK_ISOLATION_MODE` profiles (`disabled`, `socket-proxy`, `rootless-docker`, `gvisor`, `microvm-kata`) with honest `vmEquivalent` and `sharedHostKernel` metadata (`socket-proxy` explicitly reports `vmEquivalent: false`, `sharedHostKernel: true` with a warning; only `microvm-kata` reports `vmEquivalent: true`). Never restore `/var/run/docker.sock` in dev Compose or operator error messages.

### 9.3 Before / After Artifact Sandbox & SVG Policies

| Control | Before S4B | After S4B |
| :--- | :--- | :--- |
| `HTML_ARTIFACT_SANDBOX` (`artifactHtml.ts`) | `allow-scripts allow-forms allow-modals allow-popups allow-pointer-lock allow-downloads` | `allow-scripts allow-forms allow-modals allow-pointer-lock allow-downloads` (matches upstream Work preview; never combines `allow-scripts` + `allow-same-origin`) |
| `ARTIFACT_SANDBOX_FLAGS` (`backend/src/routes/artifacts.ts`) | Included `allow-popups` | Synced with frontend (`allow-popups` dropped) |
| `artifactSandboxPolicy()` CSP | Missing `object-src 'none'` and `manifest-src 'none'` | Added `"object-src 'none'"` and `"manifest-src 'none'"` |
| `SANDBOX_HOST_DOCUMENT` nested iframe | No explicit `sandbox`/`referrerpolicy` attributes or HTML size cap | Explicit `frame.setAttribute('sandbox', ...)`, `frame.setAttribute('referrerpolicy', 'no-referrer')`, `MAX_ARTIFACT_HTML_CHARS = 10 * 1024 * 1024` |
| Preview iframe `referrerPolicy` | Omitted on HTML & SVG preview iframes | Added `referrerPolicy='no-referrer'` on `ArtifactSandboxFrame.tsx`, `ArtifactRenderer.tsx`, and `ArtifactSlideOutPanel.tsx` |
| SVG sanitization (`artifactHtml.ts`) | Raw `${content}` interpolated into SVG `srcDoc` | Added `isSvgArtifactMarkup()` (comment-regex fixed to `/<!--[\s\S]*?-->/g` during final diff audit) and `sanitizeSvgMarkup()` (strips `<!DOCTYPE>`/`<!ENTITY>`, non-XML PIs, bounded 4-pass loop stripping paired & single dangerous tags incl. `script`, `foreignObject`, `iframe`, `object`, `embed`, `applet`, `audio`, `video`, `form`, `noscript`, `base`, `link`, `meta`, `input`, `button`, `textarea`, `select`, `set`, `animate*`; strips inline `on*` incl. `<svg/onload=...>`; validates `href`/`xlink:href`/`src` after numeric entity decoding + `[\s\p{Cc}]+` stripping allowing only `#fragment` and raster `data:image/*;base64`; strips non-`#` `url(...)` and `@import`) |
| SVG document CSP (`buildSvgArtifactDocument`) | `default-src 'none'; img-src data: blob:; style-src 'unsafe-inline'` | `default-src 'none'; script-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; img-src data: blob:; style-src 'unsafe-inline'` |
| `ensurePreviewHeadTags()` | Skipped `<base target="_blank">` if any `<base` already existed | Strips untrusted existing `<base ...>` tags before injecting `<base target="_blank">` |
| `artifactRuntimeDocument.ts` | `isExternalUrl` skipped leading whitespace/`ftp:`/`ws:`/`wss:`/`file:`; stylesheet shim missed protocol-relative `//...`; `rewriteGeneratedHtml` left `<object>`/`<embed>`/`<applet>`, `<meta refresh>`, `<base href>`, form actions, unsafe schemes, nested iframes | Hardened `isExternalUrl`, `ARTIFACT_STORAGE_SHIM` `blocked` regex, and `rewriteGeneratedHtml()` (removes active/plugin/redirect elements, strips `<base href>`, clears `<form action>`, strips unsafe `href`/`xlink:href`/`formaction` schemes, removes external/unsafe nested `<iframe>` and forces `sandbox=""` + `referrerpolicy="no-referrer"` on remaining nested iframes) |
| `postArtifactDocument()` / `isArtifactSandboxReady()` | `targetOrigin: '*'` required for opaque-origin sandboxed iframes | Kept `targetOrigin: '*'` intentionally (opaque-origin frames reject non-`'*'` targets); verified `isArtifactSandboxReady()` validates `event.source === frame.contentWindow`, `event.origin` (`'null'` or app origin), and message type |

### 9.4 Work Isolation Hardening (`workIsolationGuard.ts` & `workRuntimeDriver.ts`)

- **Added `backend/src/services/workIsolationGuard.ts`:**
  - `WORK_EXECUTION_ENABLED !== 'true'` → `{ allowed: false, mode: 'disabled', code: 'WORK_EXECUTION_DISABLED' }` (HTTP `503`).
  - Rejects missing/invalid `WORK_ISOLATION_MODE`, direct `/var/run/docker.sock` or `/run/docker.sock` (unless `WORK_ALLOW_HOST_DOCKER_SOCKET=true`), `WORK_HOST_WORKSPACES_ENABLED=true` (unless `WORK_ALLOW_HOST_WORKSPACES=true`), and `socket-proxy` URLs that are non-`tcp:`, contain credentials, or bind wildcard hosts (`0.0.0.0` / `::` / `*`).
- **Updated `backend/src/services/workRuntimeDriver.ts`:**
  - Invokes `assertWorkExecutionAllowed()` in `DockerWorkRuntimeDriver.probe()` and `ensureRuntime()`.
  - Hardened tmpfs mount in `buildWorkContainerRunArgs()` from `/tmp:rw,nosuid,size=512m` to `/tmp:rw,nosuid,nodev,size=512m`.
  - Updated `describeDockerUnavailable()` messages so operators are no longer instructed to mount `-v /var/run/docker.sock`.

### 9.5 S4B File Inventory

#### Modified
- `frontend/src/utils/artifactHtml.ts`
- `frontend/src/utils/artifactRuntimeDocument.ts`
- `frontend/src/components/ArtifactSandboxFrame.tsx`
- `frontend/src/components/ArtifactRenderer.tsx`
- `frontend/src/components/ArtifactSlideOutPanel.tsx` (`referrerPolicy='no-referrer'` on SVG preview iframe; S4A Monaco integration preserved)
- `backend/src/routes/artifacts.ts`
- `backend/src/services/workRuntimeDriver.ts`

#### Added
- `backend/src/services/workIsolationGuard.ts`
- `frontend/src/utils/artifactSecurity.test.ts`
- `scripts/test-s4b-work-isolation.mjs`

#### Dependencies
- Zero new npm dependencies; `package.json` and `package-lock.json` unchanged from S4A (`monaco-editor@0.58.0` only).

### 9.6 Verification Results (Re-run After Final Regex Fix)

1. **ESLint (`--max-warnings 0`)** on `frontend/src/utils/artifactHtml.ts` (and prior run across `artifactRuntimeDocument.ts`, `artifactSecurity.test.ts`, `ArtifactSandboxFrame.tsx`, `ArtifactRenderer.tsx`, `ArtifactSlideOutPanel.tsx`): **0 errors, 0 warnings**.
2. **Frontend `type-check` (`npm run type-check`)**: **PASS (exit 0)**.
3. **Frontend `build` (`npm run build`, Vite/Rolldown)**: **PASS (`11.28s`)**.
4. **Backend `build` (`tsc`)**: **PASS (exit 0)**. *(No backend files modified after last backend build.)*
5. **Combined frontend artifact tests (`22/22 PASS`, `2347.11 ms`):**
   - `artifactEditor.test.ts` (`8/8 PASS` — S4A Monaco invariants & lazy worker isolation preserved)
   - `artifactHtml.test.ts` (`4/4 PASS`)
   - `artifactParser.test.ts` (`2/2 PASS`)
   - `artifactSecurity.test.ts` (`8/8 PASS`):
     1. `HTML and SVG sandbox policies enforce strict privilege boundaries`
     2. `backend artifact sandbox route matches frontend flags and enforces strict CSP`
     3. `adversarial SVG fixtures strip scripts, foreignObject, XXE, event handlers, and unsafe URLs`
     4. `legitimate SVG markup and detection remain intact`
     5. `HTML document wrapper neutralizes untrusted base tags and escapes titles`
     6. `runtime document rewriter blocks dangerous elements, schemes, and external URLs`
     7. `postMessage handshake validates window identity and origin`
     8. `all preview components enforce referrerPolicy and Applied-only sandbox flow`
6. **Backend S4B isolation tests (`scripts/test-s4b-work-isolation.mjs`, `8/8 PASS`, `1149.57 ms`):**
   1. `Work execution is disabled by default (fail-closed)`
   2. `Work rejects missing/invalid isolation mode, host socket, and unapproved host mounts`
   3. `socket-proxy validates URL and never claims VM-equivalent isolation`
   4. `buildWorkContainerRunArgs enforces non-root, caps, read-only rootfs, no-new-privileges, nodev/nosuid tmpfs, and network none`
   5. `DockerWorkRuntimeDriver.probe refuses execution immediately when Work is disabled`
   6. `Strands WorkspaceSandbox blocks execution and path/symlink escapes`
   7. `GET /api/artifacts/sandbox returns hardened CSP, Permissions-Policy, and nested sandbox host`
   8. `docker-compose.dev.yml has no host /var/run/docker.sock mount`

### 9.7 Honest Limitations & Deferred Items

1. **No live browser security test yet (deferred to S4C):** No browser binary is installed in this container (`~/.cache/ms-playwright` has no executable). Real browser verification of popup blocking, parent DOM/cookie/`localStorage` denial, CSP enforcement, and Monaco Web Worker loading remains deferred to S4C / Playwright E2E.
2. **Mock CSP string in E2E harness (`frontend/e2e/lib/mockApi.ts:1651`):** Still contains the older `allow-popups` token in the mock `/api/artifacts/sandbox` CSP header; intentionally left untouched in S4B per scope and tracked for update in S4C.
3. **Upstream root `docker-compose.yml:61`:** Still retains `${DOCKER_SOCKET:-/var/run/docker.sock}:/var/run/docker.sock` (Stage 0's `docker-compose.dev.yml` already removed it). Regardless of Compose file, `workIsolationGuard.ts` keeps Work execution **fail-closed / disabled by default** (`WORK_EXECUTION_ENABLED !== 'true'`) at runtime.
4. **In-session diff audit catch:** Reviewing the final S4B diff caught a missing-backslash regex in `isSvgArtifactMarkup()` (`/<!--[sS]*?-->/g`); fixed to `/<!--[\s\S]*?-->/g` and re-verified with ESLint `0/0`, `type-check`, `build`, and `22/22` artifact tests.

### 9.8 Final S4B Git Diff Summary

Repository branch `feat/stage-1-providers` full `git diff --stat` (includes prior accepted Stage 0–3 & S4A edits):

```text
 backend/src/routes/artifacts.ts                    |   9 +-
 backend/src/services/workRuntimeDriver.ts          |   9 +-
 frontend/src/components/ArtifactRenderer.tsx       |   1 +
 frontend/src/components/ArtifactSandboxFrame.tsx   |   1 +
 frontend/src/components/ArtifactSlideOutPanel.tsx  | 332 +++++++++++++++++---  (S4A + 1-line S4B referrerPolicy)
 frontend/src/utils/artifactHtml.ts                 | 123 +++++++-
 frontend/src/utils/artifactRuntimeDocument.ts      |  52 ++-
```

*(Full repo `git diff --stat`: `18 files changed, 1448 insertions(+), 84 deletions(-)`.)*

Key S4B hunks verified:
- `backend/src/routes/artifacts.ts`: removed `allow-popups`, added `"object-src 'none'"` and `"manifest-src 'none'"`, added nested `sandbox`/`referrerpolicy` attributes and `MAX_ARTIFACT_HTML_CHARS = 10 * 1024 * 1024`.
- `backend/src/services/workRuntimeDriver.ts`: imported/called `assertWorkExecutionAllowed()` in `probe()` and `ensureRuntime()`, hardened tmpfs to `rw,nosuid,nodev,size=512m`, replaced raw socket guidance in `describeDockerUnavailable()`.
- `frontend/src/utils/artifactHtml.ts`: removed `allow-popups`, added `isSvgArtifactMarkup()` + `sanitizeSvgMarkup()`, tightened SVG CSP, replaced existing `<base>` tags before injecting `<base target="_blank">`.
- `frontend/src/utils/artifactRuntimeDocument.ts`: hardened `isExternalUrl()` & stylesheet shim regex, added active element / meta-refresh / `<base href>` / `<form action>` / unsafe scheme / nested `<iframe>` guards in `rewriteGeneratedHtml()`.
- `ArtifactSandboxFrame.tsx`, `ArtifactRenderer.tsx`, `ArtifactSlideOutPanel.tsx`: added `referrerPolicy='no-referrer'`.

---

### 9.9 S4B Corrective Batch: Docker Socket Exposure

**Status:** Accepted / Closed with S4B (Zero new dependencies; zero frontend changes; Playwright / S4C and Stage 5/6 not started)

#### A. Compose Audit & Hardening Summary (All 7 In-Scope Compose Files)

| Compose File | `libre-webui` Docker Socket Mount Before | After S4B Corrective Batch | Key Preserved Functionality |
| :--- | :--- | :--- | :--- |
| `docker-compose.yml` | `${DOCKER_SOCKET:-/var/run/docker.sock}:/var/run/docker.sock` + `group_add` | **Removed** (mount + `group_add` stripped) | Production single-node app + bundled `ollama`, ports, volumes |
| `docker-compose.dev.yml` | Already removed in Stage 0 | **Socket-free** (verified unchanged) | Dev image + bundled `ollama`, volumes |
| `docker-compose.gpu.yml` | `${DOCKER_SOCKET:-/var/run/docker.sock}:/var/run/docker.sock` + `group_add` | **Removed** (mount + `group_add` stripped) | Preserves NVIDIA GPU `deploy.resources.reservations.devices` on `ollama` |
| `docker-compose.external-ollama.yml` | `${DOCKER_SOCKET:-/var/run/docker.sock}:/var/run/docker.sock` + `group_add` | **Removed** (mount + `group_add` stripped) | Preserves `OLLAMA_BASE_URL` external Ollama wiring (no bundled `ollama`) |
| `docker-compose.dev.gpu.yml` | `${DOCKER_SOCKET:-/var/run/docker.sock}:/var/run/docker.sock` + `group_add` | **Removed** (mount + `group_add` stripped) | Preserves dev NVIDIA GPU reservation on `ollama` |
| `docker-compose.dev.external-ollama.yml` | `${DOCKER_SOCKET:-/var/run/docker.sock}:/var/run/docker.sock` + `group_add` | **Removed** (mount + `group_add` stripped) | Preserves dev external Ollama wiring |
| `docker-compose.socket-proxy.yml` | None on `libre-webui` (`DOCKER_HOST=tcp://docker-socket-proxy:2375`) | **Hardened**: `WORK_EXECUTION_ENABLED=${WORK_EXECUTION_ENABLED:-false}`, `WORK_ISOLATION_MODE=${WORK_ISOLATION_MODE:-socket-proxy}`, `WORK_HOST_WORKSPACES_ENABLED=false`; proxy adds `init: true`, `no-new-privileges:true`, `pids_limit: 128`, `mem_limit: 256m`, API allowlist (`EVENTS=0`, no Swarm/Secrets/Configs/System/Build/Plugins) | Optional API-filtered Work isolation on internal-only `docker-proxy` network (explicitly documented as **not VM-equivalent**) |

#### B. Eliminating Silent `/var/run/docker.sock` Fallbacks in Backend Code

1. **`backend/src/utils/dockerEndpoint.ts`:**
   - Removed the implicit fallback to `DEFAULT_DOCKER_SOCKET` (`/var/run/docker.sock`) in `resolveDockerEndpoint()`. When neither `WORK_DOCKER_SOCKET` nor `DOCKER_HOST` is explicitly set, it returns `null` rather than guessing `/var/run/docker.sock`.
   - Added `isDefaultHostDockerSocket()` using `path.posix.normalize()` so `/var/run/docker.sock`, `/run/docker.sock`, `unix:///var/run/docker.sock`, and path-traversal variants (`/var/run/../run/docker.sock`) are normalized and detected.
2. **`backend/src/services/workIsolationGuard.ts`:**
   - Uses normalized `isDefaultHostDockerSocket()` to reject direct host sockets unless explicitly acknowledged.
   - Requires an explicit non-default isolated endpoint (`DOCKER_HOST` or `WORK_DOCKER_SOCKET`) for `rootless-docker`, `gvisor`, and `microvm-kata` modes too — preventing the `docker` CLI from silently falling back to `/var/run/docker.sock` when no endpoint env var is set.
   - Rejects `WORK_DOCKER_SOCKET` in `socket-proxy` mode (requires internal `tcp://` `DOCKER_HOST`).
3. **`backend/src/services/workRuntimeDriver.ts`:**
   - Enforced `assertWorkExecutionAllowed()` inside `DockerWorkRuntimeDriver.docker()` (gating **every** Docker CLI operation: `probe`, `ensureRuntime`, `ensureImage`, `ensureWorkspace`, `listManaged`, `removeOrphan`, `exec`), `openTerminal()`, and `terminalUnavailableReason()`.
   - Replaced static constructor `terminalEndpoint` field with dynamic `this.terminalEndpoint()` evaluating `evaluateWorkIsolationPolicy()` and blocking `/var/run/docker.sock`.
4. **`backend/src/services/systemDiagnosticsService.ts`:**
   - Added `resolveDiagnosticsDockerEndpoint()` which refuses silent fallback to `/var/run/docker.sock` and blocks direct `/var/run/docker.sock` / `/run/docker.sock` diagnostics unless explicitly overridden.
   - When no isolated Docker endpoint is configured (or the proxy is unreachable), `GET /api/system` succeeds normally with host, runtime, memory, filesystem, and network diagnostics while `docker` reports `available: false`, `socketMounted: false`, and an explanatory `reason`.

#### C. Documentation Updates

- Updated `docs/23-DOCKER.md`, `docs/26-ENVIRONMENT_VARIABLES.md`, `docs/33-WORKSPACES.md`, and `docs/37-SYSTEM_MONITORING.md` so operator instructions:
  - State clearly that default Compose deployments do not mount `/var/run/docker.sock` or set `DOCKER_GID`, and leave Work disabled by default.
  - Document `WORK_EXECUTION_ENABLED`, `WORK_ISOLATION_MODE`, and the exact security boundary of `docker-compose.socket-proxy.yml` (API-surface reduction only, not VM-equivalent).
  - Document that system diagnostics do not require Docker socket access and never silently probe `/var/run/docker.sock`.

#### D. Corrective Batch Verification Results

1. **Backend `build` (`npm run build` / `tsc`) & `tsc --noEmit`:** **PASS (exit 0)**.
2. **Backend ESLint (`--max-warnings 0`)** on `src/utils/dockerEndpoint.ts`, `src/services/workIsolationGuard.ts`, `src/services/workRuntimeDriver.ts`, `src/services/systemDiagnosticsService.ts`: **0 errors, 0 warnings**.
3. **Backend & Compose Isolation Suite (`node --test scripts/test-s4b-work-isolation.mjs`):** **12/12 PASS (`1265.36 ms`)**:
   - Tests `1`–`7`: existing Work fail-closed, invalid-mode/host-mount, `socket-proxy` URL/non-VM warnings, `buildWorkContainerRunArgs`, `probe()`, `WorkspaceSandbox`, and `GET /api/artifacts/sandbox` checks (with normalized traversal socket test `/var/run/../run/docker.sock` added to Test `2`).
   - Test `8`: `resolveDockerEndpoint never silently falls back to /var/run/docker.sock and isolated modes require an endpoint`.
   - Test `9`: `DockerWorkRuntimeDriver.docker(), terminalUnavailableReason(), and openTerminal() fail closed`.
   - Test `10`: `systemDiagnosticsService blocks implicit/direct host docker.sock and degrades gracefully without Docker`.
   - Test `11`: `All 6 default/GPU/external-Ollama/dev Compose files parse cleanly and never expose docker.sock or group_add` (validated via `yaml.parse`).
   - Test `12`: `docker-compose.socket-proxy.yml keeps libre-webui socket-free, fail-closed by default, and isolates the proxy` (validated via `yaml.parse`).
4. **Frontend Artifact Suite (`artifactSecurity.test.ts`, `artifactHtml.test.ts`, `artifactParser.test.ts`, `artifactEditor.test.ts`):** **22/22 PASS (`2134.04 ms`)** — confirming zero frontend regressions and zero new frontend edits.

#### E. Corrective Batch Diff Summary & Remaining Limitations

- **Compose & backend files modified in corrective batch:** `docker-compose.yml`, `docker-compose.gpu.yml`, `docker-compose.external-ollama.yml`, `docker-compose.dev.gpu.yml`, `docker-compose.dev.external-ollama.yml`, `docker-compose.socket-proxy.yml`, `backend/src/utils/dockerEndpoint.ts`, `backend/src/services/workIsolationGuard.ts`, `backend/src/services/workRuntimeDriver.ts`, `backend/src/services/systemDiagnosticsService.ts`, `docs/23-DOCKER.md`, `docs/26-ENVIRONMENT_VARIABLES.md`, `docs/33-WORKSPACES.md`, `docs/37-SYSTEM_MONITORING.md`, `scripts/test-s4b-work-isolation.mjs`.
- **Remaining non-default / legacy references (documented honestly):**
  - `deploy/private/docker-compose.yml` has no Docker socket mount; `deploy/private/docker-compose.work.yml` and `deploy/private/docker-compose.watchtower.yml` are separate opt-in overlays outside default deployment (`docs/36-PRIVATE_REMOTE_DEPLOYMENT.md` & `docs/06-TROUBLESHOOTING.md` note legacy `DOCKER_GID` setup for explicit `work.yml` opt-in).
  - Live `docker compose config` CLI validation and live container startup were not run because no Docker daemon/CLI is running in this workspace container; structural and policy validation ran via `yaml.parse`.
  - Live browser verification of iframe sandboxing and Monaco workers (`S4C`) completed in Section 10 below.

---

## 10. Stage 4 Batch 3 (S4C): Playwright E2E & Browser Sandbox / Monaco Verification

**Date:** 2026-12-29
**Status:** **S4C Complete / Verified** (Zero new dependencies beyond `monaco-editor@0.58.0`; Stage 5 & 6 not started; see also `docs/stages/S4C_RECOVERY_REPORT.md`)

### 10.1 Real Bugs & Security Gaps Caught in S4C

1. **Monaco `0.58.0` delayed singleton DI race (`frontend/src/components/ArtifactMonacoEditor.tsx`):**
   - Vite/Rolldown placed 4 `registerSingleton(..., Delayed)` calls from lazy language chunks (`cssMode`, `htmlMode`, `jsonMode`, `tsMode`) into `workers-*.js` (`ITreeViewsDnDService`, `ICodeLensCache`, `IOutlineModelService`, `ISuggestMemoryService`). Because `monaco.editor.setTheme(...)` triggered `StandaloneServices.initialize({})` before `workers-*.js` loaded, live Chromium threw `UNKNOWN service ICodeLensCache`, `UNKNOWN service treeViewsDndService`, and `UNKNOWN service ISuggestMemories`.
   - Fixed by statically pre-importing all 4 singleton modules before `StandaloneServices.initialize()`. Zero error suppression and zero disabled Monaco features.
2. **HTML artifact runtime rewriter hardening (`frontend/src/utils/artifactRuntimeDocument.ts`):**
   - Widened `isExternalUrl()` to `/^\s*(?:(?:https?|ftp|wss?|file):\/\/|\/\/|file:)/i`.
   - Stripped external and `javascript:`/`vbscript:`/`data:` `<form action>` attributes in `rewriteGeneratedHtml()`.
   - Replaced external/unsafe nested `<iframe>` elements with comment nodes while enforcing `sandbox=""` and `referrerpolicy="no-referrer"` on remaining nested iframes.
   - Preserved `ARTIFACT_STORAGE_SHIM` `blocked` regex asserted by `artifactSecurity.test.ts`.
3. **Mock sandbox header sync (`frontend/e2e/lib/mockApi.ts`):**
   - Verified `/artifacts/sandbox` matches `backend/src/routes/artifacts.ts` (no `allow-popups`, `object-src 'none'`, `manifest-src 'none'`, `form-action 'none'`, `base-uri 'none'`, `MAX_ARTIFACT_HTML_CHARS`, nested `sandbox` + `referrerpolicy='no-referrer'`).
4. **Backend TypeScript cleanup (post-reset restoration):**
   - `backend/src/services/gateway/decisionRouting.ts`: replaced undefined `GatewayErrorCategory` with `ProviderErrorCategory`.
   - `backend/src/utils/dockerEndpoint.ts`: widened `isDefaultHostDockerSocket(value: string | undefined): boolean`.

### 10.2 S4C Browser Specs Added

- `frontend/e2e/s4c-app-canvas-monaco.spec.ts` (5 tests): zero Monaco on `/login`, zero Monaco on initial chat, chat composer + file attachment input, multi-language Monaco mount (JS/TS/JSON/HTML/SVG) with zero DI/worker errors, and full editing lifecycle (unsaved badge/dot, invalid JSON warning, Preview↔Code draft persistence, Revert, valid JSON Apply via `ControlOrMeta+s`, Reset, and resize handle drag).
- `frontend/e2e/s4c-sandbox-security.spec.ts` (4 tests): `/api/artifacts/sandbox` header/CSP/body audit, hostile HTML opaque-origin isolation (blocks parent DOM/storage, blocks `window.open` popups, strips `<base href>`, `<meta refresh>`, `<object>`, `<embed>`, external `<form action>`, `javascript:`/`_top` links, and external nested `<iframe>`), hostile SVG sanitization under `sandbox=""` + `script-src 'none'`, and editing hostile markup in Monaco + Apply.

### 10.3 Verification Matrix (Final Run)

| Check | Result | Timing |
| :--- | :--- | :--- |
| Playwright S4C (`s4c-app-canvas-monaco.spec.ts`, `s4c-sandbox-security.spec.ts`, Chromium, `workers=1`, port `4173`) | **9/9 PASS** | `1.3m` |
| Playwright regression (`artifacts.spec.ts`, `auth.spec.ts`, `first-run-auth.spec.ts`, `tool-oauth.spec.ts`) | **38/38 PASS** | `3.5m` |
| Frontend `type-check && build && lint:strict` (`--max-warnings 0`) | **PASS** (exit `0`, `0/0`) | build `10.38s` |
| Frontend artifact unit tests (`artifactEditor`, `artifactHtml`, `artifactParser`, `artifactSecurity`) | **22/22 PASS** | `4648.52 ms` |
| Backend `type-check && build && lint:strict` | **PASS** (exit `0`, `0/0`) | — |
| Work/Compose isolation tests (`scripts/test-s4b-work-isolation.mjs`) | **12/12 PASS** | `1018.63 ms` |

### 10.4 Remaining Limitations

- **Post-reset Stage 1–3 upstream route-mount gaps:** 7 surviving Stage 1–3 backend HTTP integration tests report missing route-mount glue reverted by the container reset (documented in full in `docs/stages/S4C_RECOVERY_REPORT.md` Section 6); gateway services and `routes/fusion.ts` are intact.
- **Minor Chromium/Vite notices:** Chromium logs `Error with Permissions-Policy header: Unrecognized feature: 'bluetooth'.` on `/api/artifacts/sandbox`, and Vite logs a harmless upstream `Failed to resolve dependency: axios` notice during dev server startup.
- **No live Docker daemon / no paid API calls:** Compose files were verified via `yaml.parse`; all tests used local mocks and ₹0-first open-source tooling.
- **Stage 5 & Stage 6:** Not started.
