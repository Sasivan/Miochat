# Consolidated Recovery Report — R4 (HTML Rewriter Security) + R5 (Dependency Advisories) + S1B / S2A #10 Investigation

**Project:** Self-Hosted AI Workspace based on Libre WebUI `v0.47.0`  
**Pinned Upstream Commit:** `686b7ee98f1830c1c61d3c714f832732411e38b5` (Apache-2.0)  
**Workspace:** `/app/applet/workspace/libreai-workspace` (detached `HEAD` at `686b7ee98f1830c1c61d3c714f832732411e38b5`)  
**Stop Gate Status:** **R4 + R5 Complete; S1B / S2A #10 Root Cause Concluded & Isolated Pending Trust-Anchor Sign-Off — Stopped Before Next Stage**

---

## 1. Resume Integrity Check (Zero-Byte Guard)

Before any modification in this batch, all files under `workspace/libreai-workspace` (excluding `node_modules`, `.git`, `dist`) were scanned for zero-byte truncation:

- **Finding on resume:** `backend/src/utils/pluginDefinitionTrust.ts` was again observed at `0` bytes (SHA-256 `e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855`). The other 7 previously affected backend files (`index.ts`, `routes/{chat,decisions,documents,evaluations}.ts`, `services/{pluginService,pluginCapabilityRegistryService}.ts`) were intact and non-empty.
- **Remediation:** Restored `backend/src/utils/pluginDefinitionTrust.ts` verbatim from `686b7ee98f1830c1c61d3c714f832732411e38b5` (`git checkout 686b7ee98f1830c1c61d3c714f832732411e38b5 -- backend/src/utils/pluginDefinitionTrust.ts`), verified SHA-256 `6fbb38b882d3bc4b4ddb038083c13b3478fe1045f183ab278e38bb74683ea137`, and rebuilt `backend/dist/`.
- **Post-batch check:** `find workspace/libreai-workspace -type f -size 0 ! -path '*/node_modules/*' ! -path '*/.git/*' ! -path '*/dist/*'` returned **zero** files.
- **Git checkpoint note:** Dangling stash commit `0435c49214eb517a552ec5ac369ee90804cbd2df` (`r1-pre-restore-checkpoint`) still exists as a commit object in `.git` (not listed in `git stash list`).

---

## 2. NVIDIA Trust Anchor & S1B Investigation

### Evidence Collected

| Item | Observed Value |
| :--- | :--- |
| Upstream `gemini` computed vs `BUNDLED_PLUGIN_DEFINITION_FINGERPRINTS.gemini` | `b748b6c18d23c9f779ac4cd9df969bac251b7a1a1c7e1a3d895dc7eba21990da` (`matches: true`) |
| Upstream `openai` computed vs `BUNDLED_PLUGIN_DEFINITION_FINGERPRINTS.openai` | `fc9a6a15a241b20c736e2d30a5a7343ea8caaa5d4feb5bc7a7441946e6775ba9` (`matches: true`) |
| Upstream `anthropic` computed vs `BUNDLED_PLUGIN_DEFINITION_FINGERPRINTS.anthropic` | `5566ff9e8cebca61bb6598381eb2eddd7b8bb475883044de728f4666668f1aa5` (`matches: true`) |
| Surviving `plugins/nvidia.json` raw file SHA-256 | `2abfdd0cf35790325b4df41089369215b3af28b553c528501efb863decbdf883` |
| Surviving `plugins/nvidia.json` `getPluginDefinitionFingerprint()` | **`fcafa680d983d4d23adb95dc8e897b5cb73ad308cbe11b1e1113a8f26cc789df`** |
| Surviving `plugins/nvidia.json` `getCredentialBindingDefinitionFingerprint()` | `8f7fbe577879398342f870a203114c44734512476720659457cd433fd4a26bdc` |
| Surviving `plugins/nvidia.json` `JSON.stringify(parsed)` SHA-256 | `7b4a70c390a7bd2482a57bf5e2f0d7f67ad12e225a66f44df4111b5f856f466f` |
| Historical `STAGE_2_REPORT.md` anchor (`7f12df08…`) | `7f12df082bab9da44a1805bf1369d7693cec6b2acd87c7d83b139daa626230eb` |
| `BUNDLED_PLUGIN_DEFINITION_FINGERPRINTS.nvidia` (current upstream file) | `undefined` (`matchesBundledPluginTrustAnchor: false`) |

### Root-Cause Conclusions
1. **Verification algorithm is intact:** `getPluginDefinitionFingerprint()` matches upstream `v0.47.0` verbatim and validates all three tested upstream manifests (`gemini`, `openai`, `anthropic`) to `true`.
2. **Historical `7f12df08…` artifact is irrecoverable:** Neither Git history (`686b7ee`), nor the `r1-pre-restore-checkpoint` commit (`0435c492…`), nor any surviving file under `/app/applet` contains the earlier ephemeral `/tmp/stage0-verify` version of `plugins/nvidia.json` that hashed to `7f12df08…`. Variants removing `api_mode` / `base_url` / adding `active: false` also do not reproduce `7f12df08…`.
3. **Why `fcafa680…` is the exact canonical hash of the current manifest:** `plugins/nvidia.json` was reconstructed into `/app/applet/workspace/libreai-workspace/plugins/nvidia.json` during S4C recovery (2,293 bytes, `endpoint: https://integrate.api.nvidia.com/v1/chat/completions`, `base_url: https://integrate.api.nvidia.com/v1`, `auth: Authorization Bearer NVIDIA_API_KEY`, models `meta/llama-3.3-70b-instruct`, `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning`, `deepseek-ai/deepseek-r1`, standard numeric/boolean parameters). Its canonical SHA-256 produced by the unchanged upstream `getPluginDefinitionFingerprint()` is `fcafa680d983d4d23adb95dc8e897b5cb73ad308cbe11b1e1113a8f26cc789df`.
4. **Trust policy strictly preserved:** Neither `backend/src/utils/pluginDefinitionTrust.ts` nor `plugins/nvidia.json` was modified. `nvidia` remains **disabled / untrusted** pending your explicit sign-off.

### Proposed Correction (Pending Explicit Approval — Not Applied)
If you approve the current `plugins/nvidia.json` manifest as the canonical NVIDIA NIM definition, add **one line** inside `BUNDLED_PLUGIN_DEFINITION_FINGERPRINTS` in `backend/src/utils/pluginDefinitionTrust.ts` (alphabetically between `modal` and `openai-tts`):

```ts
  nvidia: 'fcafa680d983d4d23adb95dc8e897b5cb73ad308cbe11b1e1113a8f26cc789df',
```

*(Alternatively, supply the original reviewed `plugins/nvidia.json` matching `7f12df082bab9da44a1805bf1369d7693cec6b2acd87c7d83b139daa626230eb`.)*

---

## 3. S2A HTTP Test #10 Resolution & Root Cause

Live diagnostic against freshly compiled `backend/dist/main.js` (port `3019`, mock fetch preload, zero live API calls):

| Step | HTTP Status | Exact Response Body |
| :--- | :---: | :--- |
| `POST /api/plugins/activate/nvidia` | **`404`** | `{"success":false,"error":"Plugin not found"}` |
| `POST /api/plugins/activate/gemini` | **`200`** | `{"success":true,"data":true}` |
| `GET /api/plugins` | `200` | `nvidia: false`, `gemini: true` |
| `POST /api/chat/sessions` (`providerId: 'nvidia'`) | `200` | Session created |
| `POST /api/chat/sessions/:id/generate/stream` (`nvidia`) | **`500`** | `{"success":false,"error":"Plugin not found: nvidia"}` |

- **Root Cause:** Strictly the intentional fail-closed S1B trust-anchor block. Because `nvidia` is not in `BUNDLED_PLUGIN_DEFINITION_FINGERPRINTS`, `pluginService.ts` refuses to expose or activate `plugins/nvidia.json`. Route registration, middleware, authentication, persistence, and test setup are **not** defective (`11/12` other S2A HTTP tests pass, including Gemini SSE, tool calls, warnings, 429 redaction, `/cancel` `202`, edit/truncate/regenerate, turn-lock serialization, and `mock-openai`).
- **Action Taken:** Retained the security block untouched and left `test-s2a-route-integration.mjs` Test #10 honestly failing (`11/12`, `500 !== 200`) until S1B trust approval is granted.
- **Additional observation:** `scripts/test-s2a-route-integration.mjs` sets `PLUGINS_DIR: path.join(repoRoot, 'plugins')`, so `POST /api/plugins/install` writes the untracked fixture `plugins/mock-openai.json` directly into `workspace/libreai-workspace/plugins/`. Left unchanged to preserve test behavior in this batch; recommend isolating `PLUGINS_DIR` into `testRunDir` in a future test-hygiene cleanup if desired.

---

## 4. Batch R4 — HTML Rewriter Security Polish

Modified **`frontend/src/utils/artifactRuntimeDocument.ts`** and **`frontend/src/utils/artifactSecurity.test.ts`** only. Zero UI redesign, zero relaxation of CSP or opaque-origin sandbox flags, zero `allow-same-origin`, zero `allow-popups`, zero `allow-top-navigation`.

### Hardening Implemented
1. **Canonical URL normalization (`normalizeArtifactUrl`, `isExternalUrl`, `isDangerousScheme`):**
   - Decodes decimal and hexadecimal numeric HTML entities (`&#104;`, `&#x09;`).
   - Strips whitespace, ASCII control chars (`\p{Cc}`), and invisible format chars (`\p{Cf}` such as `\u200b`).
   - Normalizes backslashes (`\` → `/`) so `\\evil.example` and `https:\\evil.example` are caught.
   - Expands external scheme detection to `http:`, `https:`, `ftp:`, `ftps:`, `ws:`, `wss:`, `file:`, and `//`, and dangerous scheme detection to `javascript:`, `vbscript:`, `data:`, and `filesystem:`.
2. **Storage shim stylesheet filter (`ARTIFACT_STORAGE_SHIM`):**
   - Normalizes appended `<link rel="stylesheet">` `href` values (stripping whitespace/control chars and normalizing backslashes) and blocks `fonts.googleapis.com`, `fonts.gstatic.com`, `http:`, `https:`, `ftp:`, `ftps:`, `ws:`, `wss:`, `file:`, and `//`.
3. **HTML comment breakout prevention (`note()`):**
   - Sanitizes `--+` → `- -` and strips `<`/`>` when emitting offline-unavailable HTML comments derived from untrusted `src`/`href` strings.
4. **External & dangerous navigation/element stripping (`rewriteGeneratedHtml`):**
   - `<link>`: blocks external/dangerous `stylesheet`, `preload`, `modulepreload`, `import`, `.css`, and `fonts.googleapis`/`fonts.gstatic` links after normalization.
   - Removes legacy `<frame>` and `<frameset>` alongside `<object>`, `<embed>`, and `<applet>`.
   - Strips whitespace/control/format characters before checking `<meta http-equiv="refresh">`.
   - Strips `<button formaction>`, `<input formaction>`, and any `[formaction]` matching external or dangerous schemes alongside `<form action>`.
   - Removes nested `<iframe>` elements with `blob:`, external, or dangerous `src` values (after normalization); strips `allow` attribute on remaining local nested iframes while keeping `sandbox=""` and `referrerpolicy="no-referrer"`.
   - Neutralizes `<a href>` / `<area href>` dangerous schemes after normalization and rewrites `_top`, `_parent`, and `_unfencedtop` targets (after stripping whitespace/control chars) to `_blank` while keeping legitimate `https://` links intact.
   - Strips external/dangerous `href`, `xlink:href`, and `src` attributes on inline `<svg>` elements inside HTML documents while preserving local `#fragment` references and base64 raster `data:image/(png|jpe?g|gif|webp|bmp|ico);base64,...` on `<image>`.
5. **Permissions-Policy (`bluetooth=()`):** Intentionally **retained** in both `backend/src/routes/artifacts.ts` and `frontend/e2e/lib/mockApi.ts` so Web Bluetooth remains blocked in browsers that implement it.

### Adversarial Tests Added (`frontend/src/utils/artifactSecurity.test.ts`)
- Upgraded from stubbed `querySelectorAll() => []` to a real element-tree selector harness exercising every branch of `rewriteGeneratedHtml()` directly in Node (zero new dependencies).
- Verified obfuscated control/format/entity/backslash URLs, comment-breakout neutralization, `formaction`, `<frame>`/`<frameset>`, `blob:`/`data:`/obfuscated nested iframes, `allow` stripping, inline SVG `xlink:href` / `data:image/svg+xml` stripping vs safe `#grad1` & PNG data URL preservation, and `mockApi.ts` ↔ `backend/src/routes/artifacts.ts` CSP/header parity.
- **Result:** **`23/23 PASS`** (all 4 artifact unit suites) + **`9/9 PASS`** in real headless Chromium (`s4c-app-canvas-monaco.spec.ts` + `s4c-sandbox-security.spec.ts`).

---

## 5. Batch R5 — Dependency Advisory Triage & Resolution

### Initial Audit (`npm --prefix workspace/libreai-workspace audit --omit=dev`)
`2` pre-existing upstream transitive advisories (`1` high, `1` low, `0` critical, `0` moderate):

| Package | Installed → Patched | Dependency Path & Parent Range | Advisory & Severity | Reachability in This App | Remediation |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **`es-toolkit`** | `1.50.0` → **`1.54.0`** | `libre-webui-frontend@0.47.0` → `recharts@3.11.3` (`^1.39.3`) | `GHSA-mc5p-3gj7-h877` — **High** (`>=1.26.0 <1.53.1`; `compat/template` option compilation) | **Not reachable:** zero imports in `backend/src` or `frontend/src`; `recharts` imports only `sortBy`, `get`, `uniqBy`, `throttle`, `once`, `omit`, `range`, `isEqual`, `maxBy`, `sumBy` (zero `compat/template` imports). | Semver-compatible lockfile-only patch via `npm update es-toolkit hono` |
| **`hono`** | `4.13.18` → **`4.13.28`** | `@modelcontextprotocol/sdk@1.32.3` (`^4.11.4`) / `@hono/node-server@2.1.8` | `GHSA-fchq-xxfc-3c5m` — **Low** (`<4.13.26`; AWS Lambda `Host` header path confusion) | **Not reachable:** app runs self-hosted Express on Node.js; AWS Lambda adapter is unused. | Semver-compatible lockfile-only patch via `npm update es-toolkit hono` |

### Post-Update Audit & Compatibility Impact
- `npm --prefix workspace/libreai-workspace update es-toolkit hono --no-fund` → **`changed 2 packages, and audited 976 packages in 6s — found 0 vulnerabilities`**.
- `npm --prefix workspace/libreai-workspace audit --omit=dev` → **`found 0 vulnerabilities`**.
- Full `npm --prefix workspace/libreai-workspace audit` (including devDependencies) → **`{"info":0,"low":0,"moderate":0,"high":0,"critical":0,"total":0}`**.
- Zero edits to `package.json`, `backend/package.json`, or `frontend/package.json` (`frontend/package.json` retains only its pre-existing S4A `"monaco-editor": "0.58.0"` line).

---

## 6. Exact Modified Files in This Batch

- **Restored from pinned `686b7ee98f1830c1c61d3c714f832732411e38b5` (resume zero-byte incident):**
  - `workspace/libreai-workspace/backend/src/utils/pluginDefinitionTrust.ts`
- **Modified (R4):**
  - `workspace/libreai-workspace/frontend/src/utils/artifactRuntimeDocument.ts`
  - `workspace/libreai-workspace/frontend/src/utils/artifactSecurity.test.ts`
- **Modified (R5):**
  - `workspace/libreai-workspace/package-lock.json` (`es-toolkit` `1.50.0→1.54.0`, `hono` `4.13.18→4.13.28` only)
- **Strictly untouched:** `plugins/nvidia.json`, `backend/src/utils/pluginDefinitionTrust.ts` (verbatim upstream), all 6 socket-free Compose files + hardened `docker-compose.socket-proxy.yml`, `backend/src/services/gateway/*`, `backend/src/routes/*`, `package.json`, `backend/package.json`, `frontend/package.json`.

Cumulative `git diff --stat` vs `686b7ee98f1830c1c61d3c714f832732411e38b5`: `34 files changed, 1960 insertions(+), 313 deletions(-)`.

---

## 7. Build, Lint & Cross-Stage Test Results

*(All executed against current source and freshly rebuilt `backend/dist/` & `frontend/dist/`. Zero live paid API calls.)*

### Static Builds, Lints & Audits
| Check | Result |
| :--- | :--- |
| Backend `type-check && build && lint:strict` | **PASS** (exit `0`, `0` errors, `0` warnings) |
| Frontend `type-check && build && lint:strict` | **PASS** (built in `10.34s`, `0` errors, `0` warnings) |
| Root `compile_applet` | **PASS** (`Build succeeded - the applet is compiled`) |
| Root `lint_applet` (`tsc --noEmit`) | **PASS** |
| `npm audit --omit=dev` & full `npm audit` | **PASS** (`0` vulnerabilities across `976` packages) |

### Automated Regression Suites
| Suite | Result | Type |
| :--- | :--- | :--- |
| `test-s1a-gemini-adapter.mjs` | **6/6 PASS** (`534 ms`) | Mocked unit |
| `test-s1a-gemini.mjs` | **6/6 PASS** (`465 ms`) | Mocked unit |
| `test-s1bc-providers.mjs` | **5/5 PASS** (`520 ms`) | Mocked unit |
| `test-s1de-intelligence.mjs` | **3/3 PASS** (`558 ms`) | Deterministic unit |
| `test-s2a-chat-bridge.mjs` | **4/4 PASS** (`646 ms`) | Mocked unit |
| `test-s2a-route-integration.mjs` | **11/12 PASS** (#10 **BLOCKED** by isolated `nvidia` trust anchor) | Local HTTP + mock fetch |
| `test-s2b-uploads.mjs` | **4/4 PASS** (`641 ms`) | Deterministic unit |
| `test-s2b-http-smoke.mjs` | **9/9 PASS** (`10344 ms`) | Local HTTP + SIGTERM restart |
| `test-s2c-corrective.mjs` | **6/6 PASS** (`529 ms`) | Deterministic unit |
| `test-s2c-documents.mjs` | **13/13 PASS** (`5724 ms`) | Local libs + HTTP |
| `test-s2d-media.mjs` | **10/10 PASS** (`7592 ms`) | Local FFmpeg/FFprobe + HTTP |
| `test-s3ab-routing.mjs` | **8/8 PASS** (`4660 ms`) | Unit + local HTTP |
| `test-s3c-evaluations.mjs` | **8/8 PASS** (`4399 ms`) | Simulated + local HTTP |
| `test-s3d-fusion.mjs` | **12/12 PASS** (`4344 ms`) | Mocked + local HTTP (`403` off) |
| `test-s4b-work-isolation.mjs` | **12/12 PASS** (`644 ms`) | Fresh `dist/` + 7 Compose YAML parses |
| Artifact unit & adversarial suites (`4` files) | **23/23 PASS** (`3377 ms`) | Frontend security/editor/HTML/parser |
| Playwright S4C Chromium (`s4c-app-canvas-monaco.spec.ts`, `s4c-sandbox-security.spec.ts`) | **9/9 PASS** (`1.4m`) | Real headless Chromium (`chromium_headless_shell-1247`) |
| Default 6 Compose `docker.sock` check | **0 mounts** (only comment in `docker-compose.dev.yml:59`) | Static YAML/grep check |
| Leftover `/tmp/libreai-*` temp dirs | **NONE** | Cleanup check |

### Not Tested / Unavailable in This Environment
- Live paid Gemini, NVIDIA NIM, OpenAI, and `gemini-decision-1` API calls (deferred — ₹0-first).
- Optional native `whisper.cpp` + GGML model, `tesseract` OCR CLI, and Promptfoo `0.128.0` CLI (not installed; graceful offline degradation tested).
- Live Docker daemon execution and full upstream 38-test Playwright regression suite (only the 9 S4C browser tests were re-run after editing `artifactRuntimeDocument.ts`).

---

## 8. Updated Substage Status & Remaining Blockers

| Substage | Current Status | Remaining Blocker / Limitation |
| :--- | :--- | :--- |
| **S1A** | **PASS (mocked)** | Live Gemini API deferred (₹0-first). |
| **S1B** | **BLOCKED (trust anchor)** | **Requires explicit approval** of `plugins/nvidia.json` canonical hash `fcafa680d983d4d23adb95dc8e897b5cb73ad308cbe11b1e1113a8f26cc789df` (or original manifest). |
| **S1C–S1E** | **PASS (mocked/deterministic)** | None. |
| **S2A** | **PARTIAL (`11/12` HTTP, `4/4` unit)** | Sole failure is Test #10, directly blocked by **S1B** trust approval above. |
| **S2B–S2C** | **PASS** | Optional native `tesseract` absent (graceful partial fallback). |
| **S2D** | **PASS with limitations** | Optional native `whisper.cpp`+model and `tesseract` absent. |
| **S3A** | **PASS** | None. |
| **S3B–S3D** | **PASS with limitations** | Live `gemini-decision-1`, Promptfoo CLI, and live Fusion adapter binding deferred. |
| **S4A–S4C** | **Accepted / Closed (R4 hardened)** | Live Docker daemon check not run; optional `bluetooth=()` Permissions-Policy warning harmless. |
| **R4 / R5** | **COMPLETE** | `0` vulnerabilities in `npm audit` (prod & dev); R4 HTML rewriter hardened & tested. |
| **Stage 5 / Stage 6** | **Not Started** | Awaiting explicit authorization. |

### Next Logical Action (Requires Explicit Authorization)
1. **S1B / S2A #10 Closure (optional 1-line edit):** Approve adding `nvidia: 'fcafa680d983d4d23adb95dc8e897b5cb73ad308cbe11b1e1113a8f26cc789df'` to `backend/src/utils/pluginDefinitionTrust.ts` (or supply the original manifest) so `test-s2a-route-integration.mjs` reaches `12/12`.
2. **Stage 5 (Custom Agents, MCP Workflows & Skills):** Ready to start once you confirm whether to close S1B first or leave NVIDIA disabled.

**STOPPED — awaiting explicit authorization before making any trust-anchor change or starting Stage 5 / Stage 6.**
