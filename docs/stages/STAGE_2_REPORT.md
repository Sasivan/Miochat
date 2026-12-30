# Stage 2 Report — Batch 1 (S2A Finalized + S2B)

**Foundation:** Libre WebUI `v0.47.0` (`686b7ee98f1830c1c61d3c714f832732411e38b5`, Apache-2.0) + accepted Stage 1  
**Branch:** `feat/stage-1-providers` (inside `/tmp/stage0-verify/libreai-workspace`)  
**Stop Gate Status:** **S2A & S2B REVIEW PACKET FINALIZED — STOPPED BEFORE BATCH 2 (S2C + S2D). Awaiting Explicit Approval.**

---

## 1. Substage Verdicts (Batch 1 — Backend-Only Scope)

Per review guidance, live external provider calls are **deferred** to later live-integration testing, and browser UI screenshots are **not required** for a backend-only batch with zero frontend edits.

| Substage | Scope | Status | Notes |
| --- | --- | --- | --- |
| **S2A** | Conversation Engine + **Real `routes/chat.ts` Integration** (`GatewayChatBridge` + `chatRouteAdapter.ts`) | **PASS (Pending Final Sign-Off)** | Live-wired into `POST /sessions/:id/generate`, `POST /sessions/:id/generate/stream`, and `POST /sessions/:id/generations/:assistantMessageId/cancel`, with upstream fallback for unsupported providers. `12/12` route integration checks + `4/4` unit tests pass. Live provider calls deferred; screenshots not required for backend-only scope. |
| **S2B** | Secure File Uploads & Safe Previews (`uploadGuard.ts` + surgical `routes/documents.ts` wiring) | **ACCEPTED** | Unit validation & header tests (`4/4`) AND real backend HTTP smoke test (`9/9`) pass, including restart persistence and delete cleanup. |
| **S2C** | Document & Image Intelligence (`documentIntelligence.ts` + `processingJobs.ts`) | **PASS** | `13/13` tests pass (real `pdfjs-dist` PDF, real Ghostscript `-dSAFER` scanned PDF render, DOCX tables/meta, PPTX slides/notes, XLSX sheets, TXT/MD/HTML/CSV/JSON, PNG dimensions, chunking/provenance, security/limits, jobs/isolation, HTTP routes, zero leaked temp dirs). Native `tesseract` CLI absent (tested via injectable runner + graceful `OCR_BINARY_UNAVAILABLE` partial fallback). |
| **S2D** | Audio & Video Intelligence (`mediaIntelligence.ts` + `processingJobs.ts`) | **PARTIAL** | `10/10` tests pass (real FFmpeg/FFprobe `4.4.2` metadata, 16 kHz mono WAV extraction, frame sampling/scaling/timestamps, visual heuristics, alignment, security/duration/frame limits, jobs/isolation, HTTP routes, zero leaked temp dirs). Marked `PARTIAL` strictly because local `whisper.cpp` binary/GGML model and `tesseract` binary are not installed in this container. |

---

## 2. Key Integration Bugs Caught & Fixed During Finalization

1. **Missing bundled trust anchor for `plugins/nvidia.json` (`backend/src/utils/pluginDefinitionTrust.ts`)**: `POST /api/plugins/activate/nvidia` returned `404 Plugin not found` until the exact SHA-256 fingerprint (`7f12df082bab9da44a1805bf1369d7693cec6b2acd87c7d83b139daa626230eb`) was added to `BUNDLED_PLUGIN_DEFINITION_FINGERPRINTS`.
2. **Concurrent HTTP request race condition (`backend/src/routes/chat.ts` + `chatRouteAdapter.ts`)**: Parallel requests to `POST /sessions/:id/generate/stream` previously appended both user messages before reading context, causing the first request to answer the second prompt. Fixed via per-session `withGatewayRouteTurnLock(sessionId, ...)` wrapping user-message persistence → context read → generation → assistant commit.
3. **Prior Batch 1 post-abort completion fix (`chatBridge.ts`)**: Fixed post-loop `if (controller.signal.aborted)` check so adapters returning early on `signal.aborted` emit `cancelled` instead of `done`.
4. **Prior Batch 1 multer status fix (`routes/documents.ts`)**: Converted unsupported/SVG/oversized uploads from HTTP `500` to HTTP `415`/`413`.

---

## 3. Exact Changed-File Inventory & Final Diff Summary

**Zero new npm dependencies. Zero frontend/UI changes. Zero modifications to `package.json`, `package-lock.json`, or `plugins/gemini.json`.**

```text
 backend/src/routes/chat.ts                 | 139 ++++++++++++++++++++++++++---
 backend/src/routes/documents.ts            |  71 ++++++++++++---
 backend/src/services/pluginService.ts      |  18 ++++
 backend/src/utils/pluginDefinitionTrust.ts |   1 +
 docker-compose.dev.yml                     |  11 +--
 5 files changed, 208 insertions(+), 32 deletions(-)
```

### Tracked File Diffs (All 5 Files)
1. **`backend/src/routes/chat.ts` (`+123 / -16`)**:
   - Imports `stopGatewaySession`, `tryExecuteGatewayChat`, and `withGatewayRouteTurnLock` from `../services/gateway/chatRouteAdapter.js`.
   - Defines `gatewayRouteDeps` delegating strictly to `chatService.getSession`, `chatService.addMessage` (with `assertPersistenceAllowed`), and `pluginService.getGatewayPluginContext`.
   - Hooks `POST /sessions/:sessionId/generate`: runs `tryExecuteGatewayChat` when `preparedGeneration.activePlugin && !preparedGeneration.target.decision`, preserves `webSearchSources` / `ragSources` / `ragContextMode` / `ragFullContextSkipped` in `extraProviderMetadata`, passes `allowExternalMedia: req.body?.allowExternalMedia === true`, maps gateway errors to `400/401/403/429/502` (or `499` on cancel), and falls through to upstream `chatGenerationService.executeNonStreaming` when `handled === false`.
   - Hooks `POST /sessions/:sessionId/generations/:assistantMessageId/cancel`: calls `stopGatewaySession(sessionId)` before `cancelChatGenerationByIdentity`.
   - Hooks `POST /sessions/:sessionId/generate/stream`: wraps the turn inside `withGatewayRouteTurnLock(sessionId, async () => { ... })`, captures `const streamEmit = emitDurable!`, runs `tryExecuteGatewayChat(..., streamEmit)` when `activePlugin && shouldStreamPlugin`, and falls through to upstream streaming when `handled === false`.
2. **`backend/src/routes/documents.ts` (`+61 / -10`)**:
   - Replaces multer error throw with `UploadValidationError('UNSUPPORTED_FILE_TYPE', 415, ...)` and wraps `upload.single('document')` in `handleDocumentUpload` returning `413` on `LIMIT_FILE_SIZE`, `err.httpStatus` on `UploadValidationError`, and `400` otherwise.
   - Calls `validateUploadedFile(...)` and checks `storageService.getSession(String(sessionId), userId)` (`404` if missing/foreign) before calling `documentService.queueDocumentProcessing`.
   - Replaces manual preview headers in `GET /:documentId/source` with `getSafePreviewHeaders(...)`.
3. **`backend/src/services/pluginService.ts` (`+18`)**:
   - Adds `getGatewayPluginContext(plugin, userId)` calling `this.getApiKey(plugin, userId)` and `this.getPluginVariables(plugin, userId)` in parallel, preserving upstream routing-auth-fingerprint binding.
4. **`backend/src/utils/pluginDefinitionTrust.ts` (`+1`)**:
   - Adds `nvidia: '7f12df082bab9da44a1805bf1369d7693cec6b2acd87c7d83b139daa626230eb'` to `BUNDLED_PLUGIN_DEFINITION_FINGERPRINTS`.
5. **`docker-compose.dev.yml` (`+2 / -9`)**:
   - Pre-existing Stage 0 S0C removal of the default `/var/run/docker.sock` mount and `group_add`.

### Untracked Files Added (Stage 1 + Stage 2 Batch 1)
- `backend/src/services/gateway/{contract,ssrfGuard,adapters,capabilityRegistry,benchmark,router,chatBridge,chatRouteAdapter,uploadGuard,index}.ts`
- `plugins/nvidia.json`
- `scripts/test-s1a-gemini.mjs`, `scripts/test-s1a-gemini-adapter.mjs`, `scripts/test-s1bc-providers.mjs`, `scripts/test-s1de-intelligence.mjs`
- `scripts/test-s2a-chat-bridge.mjs`, `scripts/test-s2a-route-integration.mjs`, `scripts/test-s2b-uploads.mjs`, `scripts/test-s2b-http-smoke.mjs`

Workspace `/` docs updated: `docs/architecture/CHAT_ENGINE.md`, `docs/stages/STAGE_2_REPORT.md`, `docs/stages/STAGE_ROADMAP.md`.

---

## 4. Detailed Verification Breakdown

### Backend Build & Type Check
- `npm --prefix /tmp/stage0-verify/libreai-workspace/backend run build && npm --prefix /tmp/stage0-verify/libreai-workspace/backend run type-check` → **PASS** (exit `0`).

### A. Real HTTP Chat Route Integration (`scripts/test-s2a-route-integration.mjs`) — **12/12 PASS**
Runs compiled `backend/dist/main.js` on port `3012` with test-only preload `/tmp/stage0-verify/s2a-mock-fetch.mjs` (zero live LLM calls, zero real secrets, strict SSRF validation untouched). First signs up `s2a_admin`, obtains a Bearer token, activates `gemini`, `nvidia`, and `openai` via `POST /api/plugins/activate/:id`, and creates plugin-backed sessions:

| # | Test Name | Method & Endpoint / Function | Key Assertions Verified | Scope Note |
| --- | --- | --- | --- | --- |
| **1** | Auth & missing/foreign session ownership | `GET /api/chat/sessions` (unauth); `POST /api/chat/sessions/foreign-session-xyz/generate/stream` (auth) | Unauth returns `401`; nonexistent/foreign session returns `404`. | Single Admin account over HTTP; two-user (`alice`/`bob`) isolation tested in unit suite below. |
| **2** | Authenticated Gemini SSE route | `POST /api/chat/sessions/:gId/generate/stream` (`Hello Gemini`) | HTTP `200`; fake API key not leaked; `reasoning`=`GemThought`; `chunk`=`Gemini StreamOK`; exactly `1` `done` frame; `statistics.prompt_eval_count === 5`. | Full HTTP → Express → `chatRouteAdapter` → `GatewayChatBridge` → `GeminiNativeAdapter` path. |
| **3** | Persisted Gemini `providerMetadata` & content | `GET /api/chat/sessions/:gId` | Assistant message stored in SQLite has `providerMetadata.providerId === 'gemini'` and `content === 'Gemini StreamOK'`. | Verifies real SQLite persistence via `chatService.addMessage`. |
| **4** | Tool-call emission through Gemini route | `POST /api/chat/sessions/:gId/generate/stream` (`FORCE_TOOL`) | HTTP `200`; emitted `chunk` contains `'calc'`; exactly `1` `done` frame. | Verifies tool-call formatting compatibility on SSE stream. |
| **5** | Manual mode unsupported capability warning | `POST /api/chat/sessions/:gId/generate/stream` (`requiredCapabilities: ['vision']`) | HTTP `200`; SSE includes `type: 'warning'`, `compatible: false`, `incompatibleCapabilities` includes `'vision'`. | Model preserved; warning surfaced explicitly instead of silently dropped. |
| **6** | Failed Gemini `429` redaction & no corrupt msg | `POST /api/chat/sessions/:gId/generate/stream` (`FORCE_FAIL`) + `GET /api/chat/sessions/:gId` | HTTP `200`; raw SSE omits fake secret; includes `type: 'error'`; message count increases by only `1` (the user prompt); last message role is `'user'` (zero partial/corrupt assistant message persisted). | Matches upstream UX keeping user prompt for retry. |
| **7** | Cancellation & client disconnect cleanup | `POST /api/chat/sessions/:gId/generate/stream` (`FORCE_SLOW`) + `reader.cancel()` + `POST /api/chat/sessions/:gId/generations/pending-msg-1/cancel` + `GET /api/chat/sessions/:gId` | Cancel endpoint returns `202` (invokes `stopGatewaySession(sessionId)`); after `150ms` settle, `0` assistant messages contain `'slow-'`. | Local `abortCtrl` in test script was not wired to `postJson` signal; cancellation exercised via `reader.cancel()` + `/cancel` HTTP route. |
| **8** | Edit, truncate/regenerate, and continue | `PUT .../messages/:firstUserMsgId`, `POST .../messages/:firstUserMsgId/truncate`, `POST .../generate/stream` (`Regenerate prompt`), `POST .../generate/stream` (`Continue please`) | All 4 HTTP calls return `200`; both regenerate and continue emit exactly `1` `done` frame. | End-to-end HTTP lifecycle over existing Libre WebUI endpoints. |
| **9** | Concurrent streaming request ordering | Two parallel `POST /api/chat/sessions/:cId/generate/stream` (`FORCE_ORDER_FIRST`, `FORCE_ORDER_SECOND`) + `GET /api/chat/sessions/:cId` | Response 1 contains `'ORDER_FIRST'`; response 2 contains `'ORDER_SECOND'`; exactly `2` assistant messages saved. | Directly validates `withGatewayRouteTurnLock(sessionId, ...)`. |
| **10** | Authenticated NVIDIA NIM route | `POST /api/chat/sessions/:nId/generate/stream` (`Hello NIM`) | HTTP `200`; fake NVIDIA key not leaked; `chunk`=`NvidiaStreamOK`; exactly `1` `done` frame. | Validates `plugins/nvidia.json` activation + trust fingerprint + NIM adapter over HTTP. |
| **11** | Authenticated Generic OpenAI-compatible route | `POST /api/chat/sessions/:oId/generate/stream` (`Hello Generic`) | HTTP `200`; fake OpenAI key not leaked; `chunk`=`GenericOpenAiOK`; exactly `1` `done` frame. | Validates generic OpenAI-compatible adapter over HTTP. |
| **12** | Unsupported providers fallback selection | Direct call to `resolveGatewayAdapterForPlugin(...)` | Returns `null` for `anthropic` (`api.anthropic.com/v1/messages`) and `openai-codex` (`chatgpt.com/backend-api/codex/responses`). | **Direct resolver check** (unit-level inside route test script, not an HTTP request hitting the legacy fallback endpoint). |

**Additional test-coverage honesty note:** Non-streaming `POST /sessions/:sessionId/generate` is wired in `backend/src/routes/chat.ts` and passes `build` + `type-check`, though `test-s2a-route-integration.mjs` exercises `/generate/stream` rather than calling non-streaming `/generate` directly.

### B. S2A Unit Suite (`scripts/test-s2a-chat-bridge.mjs`) — **4/4 PASS (`180.08 ms`)**
1. Per-conversation model/provider selection, two-user isolation (rejects cross-user read), history + system instruction forwarding, and `providerMetadata.usage`.
2. Real Stage 1 Gemini, NVIDIA, and generic adapters execute through `GatewayChatBridge` (`GeminiOK`, `NvidiaOK`, `GenericOK`).
3. Streaming duplicate-`done` guard, stop cancellation (`cancelled`, no partial assistant message), failure rollback, regenerate, continue, and edit.
4. Tool-call lifecycle (`tool_result`), concurrent ordering (`['FIRST', 'reply:FIRST', 'SECOND', 'reply:SECOND']`), manual incompatibility warning (`tools`), and external media policy (`allowExternalMedia: false` strips images).

### C. S2B Unit Suite (`scripts/test-s2b-uploads.mjs`) — **4/4 PASS (`64.53 ms`)**
1. Valid PDF, DOCX/XLSX/PPTX, PNG, TXT, MD, CSV, JSON pass with opaque UUID `storageId` and SHA-256.
2. Rejects MIME/signature mismatch, executables, SVG active content, and binary-as-text.
3. Rejects path traversal, null bytes, empty files, and oversized files.
4. Preview headers isolate HTML/SVG/XML as `attachment` and apply `default-src 'none'; sandbox`, `nosniff`, `private, no-store`.

### D. S2B Live HTTP Smoke & Restart Persistence (`scripts/test-s2b-http-smoke.mjs`) — **9/9 PASS**
```text
PASS 1: Backend healthy on port 3011
PASS 2: Unauthenticated /api/documents and /api/chat/sessions return 401
PASS 3: First user signup succeeded (HTTP 200)
PASS 4: Created session 7bb753d3-4743-480a-a155-03a90c01f51d
PASS 5: Rejected fake PDF (415), MZ executable (415), SVG (415), and foreign sessionId (404)
PASS 6: Valid PDF uploaded (202, UUID id) & duplicate content deduplicated
PASS 7: Preview isolation verified (HTML=attachment, PDF=sandboxed inline, CSP+nosniff)
PASS 8: Session & uploaded document persisted across SIGTERM restart
PASS 9: Document deletion & cleanup verified (HTTP 200 -> subsequent GET 404)
```

---

## 5. Deferred Items (Batch 1)
- **Live provider calls** (Google Gemini, NVIDIA NIM, OpenAI): Deferred to later live integration verification (zero quota spent).
- **Browser UI screenshots / E2E**: Not required for backend-only batches (zero frontend edits).
- **Non-streaming `POST /generate` HTTP test**, **HTTP-level legacy fallback test**, and **multi-user second-account DB HTTP test**: Documented Batch 1 gaps; Batch 1 regression suites were **not** re-run in Batch 2 per scope rules.

---

## 6. Stage 2 Batch 2 — Document, Image, Audio & Video Intelligence (`S2C` + `S2D`)

**Zero new npm dependencies. Zero lockfile modifications. Zero frontend/UI edits. Zero paid/Gemini/LLM API calls.**

### 6.1 Research & Reuse Matrix (Licenses & Decisions)
| Tool / Library | License | Status / Version | Decision |
| --- | --- | --- | --- |
| `mozilla/pdf.js` (`pdfjs-dist`) | Apache-2.0 | Installed (`^6.0.227`) | **Reused** — PDF text, page segments, and PDF metadata (`getMetadata()`). |
| In-repo `zipArchive.ts` + `documentExtraction.ts` | Apache-2.0 | In-repo | **Reused & extended** — bounded OOXML parsing (DOCX tables, PPTX slides + speaker notes, XLSX multi-sheet + row counts, `docProps/core.xml`). |
| `FFmpeg` / `ffprobe` | LGPL-2.1+ / GPL-2+ (CLI subprocess) | Installed (`4.4.2`) | **Used via `execFile`** — metadata probing (`-protocol_whitelist file,pipe`), 16 kHz mono PCM16 WAV extraction, capped video frame sampling/scaling. |
| `Ghostscript` (`gs`) | AGPL-3.0 (external CLI subprocess) | Installed (`9.55.0`) | **Used via `execFile -dSAFER`** — scanned PDF page rendering fallback when embedded JPEGs are absent. |
| `ImageMagick` (`convert`/`identify`) | ImageMagick License (CLI) | Installed (`6.9.11-60`) | **Optional CLI** — image metadata & local brightness heuristics (pure-TS header parser built in). |
| `ggml-org/whisper.cpp` | MIT | Not installed locally | **Preferred local ASR** (`whisper-cli`/`whisper-cpp`/`whisper -oj` + `WHISPER_MODEL_PATH`). Missing binary/model returns `partial` (`ASR_BINARY_UNAVAILABLE` / `ASR_MODEL_MISSING`), never paid fallback. |
| `tesseract` (native CLI) | Apache-2.0 | Not installed locally | **Preferred local OCR** for images, scanned PDFs, and video frames. Missing binary returns `partial` (`OCR_BINARY_UNAVAILABLE` / `FRAME_OCR_UNAVAILABLE`), never paid fallback. |
| `apache/tika` | Apache-2.0 | `4.3.0` | **Rejected** — JVM memory footprint unnecessary given `pdfjs-dist` + OOXML parser. |
| `mwilliamson/mammoth.js` | BSD-2-Clause | `1.13.x` | **Rejected** — redundant with bounded in-repo DOCX extractor. |
| `SheetJS` / `xlsx` | Apache-2.0 | npm stuck at `0.18.5` | **Rejected** — public npm release contains unpatched prototype pollution/ReDoS; bounded in-repo XLSX parser avoids supply-chain risk. |
| `naptha/tesseract.js` | Apache-2.0 | JS/WASM | **Rejected** — runtime WASM/`.traineddata` download violates offline-by-default constraint. |
| `lovell/sharp` | Apache-2.0 wrapper / LGPL-3.0 `libvips` | `v0.35.6` | **Rejected** — native addon unnecessary with pure-TS header parser + ImageMagick/FFmpeg. |

### 6.2 Batch 2 File Inventory & Cumulative Diff Stat
New modules added inside `backend/src/services/gateway/`:
- `processingJobs.ts` — shared async job registry (`ProcessingJobRegistry`), cooperative cancellation, bounded retries with exponential backoff, `(userId, sha256, optionsKey)` idempotency cache, cross-user `404` isolation, `withIsolatedTempDir`, safe `execBinary` (`shell: false`).
- `documentIntelligence.ts` (**S2C**) — PDF, scanned PDF (`extractPdfEmbeddedJpegs` + Ghostscript `-dSAFER`), DOCX tables/metadata, PPTX slides/speaker notes/metadata, XLSX multi-sheet/row counts/metadata, TXT/MD/HTML/CSV/JSON, PNG/JPEG/WebP/GIF header dimension parser + OCR hook, `chunkNormalizedDocument` provenance-preserving chunker.
- `mediaIntelligence.ts` (**S2D**) — strict media magic-byte validator, FFprobe metadata, 16 kHz mono WAV extraction, local `whisper.cpp` adapter, configurable capped video frame sampling/scaling, optional local `tesseract` frame OCR, `local-heuristic` visual summaries, and `alignTranscriptWithFrames`.
- `index.ts` — re-exports the 3 new modules.

Additive route additions (existing Batch 1 routes untouched):
- `backend/src/routes/documents.ts` — added `GET /processing/capabilities`, `POST /processing/document`, `POST /processing/media`, `GET /processing/jobs/:jobId`, `POST /processing/jobs/:jobId/cancel` (placed before `GET /:documentId`).

Cumulative tracked `git diff --stat` inside `/tmp/stage0-verify/libreai-workspace` (includes Stage 0/1/2 Batch 1 + Batch 2):
```text
 backend/src/routes/chat.ts                 | 139 ++++++++++--
 backend/src/routes/documents.ts            | 349 ++++++++++++++++++++++++++++-
 backend/src/services/pluginService.ts      |  18 ++
 backend/src/utils/pluginDefinitionTrust.ts |   1 +
 docker-compose.dev.yml                     |  11 +-
 5 files changed, 486 insertions(+), 32 deletions(-)
```

New verification scripts added:
- `scripts/test-s2c-documents.mjs`
- `scripts/test-s2d-media.mjs`

### 6.3 Exact Commands & Verification Outputs (Batch 2 Only)

#### Backend Build & Type-Check
- `npm --prefix /tmp/stage0-verify/libreai-workspace/backend run build && npm --prefix /tmp/stage0-verify/libreai-workspace/backend run type-check` → **PASS** (exit `0`).

#### S2C Verification — `node /tmp/stage0-verify/libreai-workspace/scripts/test-s2c-documents.mjs` (**13/13 PASS**)
```text
PASS 1: Real multi-page PDF extracted via pdfjs-dist with metadata and page provenance
PASS 2: Scanned PDF rendered via Ghostscript (-dSAFER) and OCR provenance attached
PASS 3: Missing local tesseract degrades scanned PDF to partial (OCR_BINARY_UNAVAILABLE, no paid fallback)
PASS 4: Real DOCX extracted paragraphs, tables, and core metadata
PASS 5: Real PPTX extracted slides, speaker notes, and metadata
PASS 6: Real XLSX extracted multiple sheets, shared strings, row metadata, and sheet provenance
PASS 7: TXT/Markdown/HTML/CSV/JSON normalized with heading, meta, column, and key metadata
PASS 8: Image dimensions parsed locally; OCR supported and degrades cleanly without tesseract
PASS 9: Chunking preserves provenance, overlap, token estimates, and enforces maxChunks truncation
PASS 10: Disguised executables, SVG, corrupted PDF/DOCX, traversal, oversized, and page-limit inputs rejected
PASS 11: Async jobs verified: retries, idempotency, cancellation, and strict cross-user isolation
PASS 12: S2C HTTP endpoints verified: 401 unauth, capabilities, PDF wait=true processing, and job retrieval
PASS 13: Zero leftover libreai-* temporary directories after S2C runs
ALL S2C TESTS PASSED (13/13)
```

#### S2D Verification — `node /tmp/stage0-verify/libreai-workspace/scripts/test-s2d-media.mjs` (**10/10 PASS**)
```text
PASS 1: Local capability detection accurate (ffmpeg=true, ffprobe=true, gs=true, tesseract=false, whisper=false)
PASS 2: Audio (WAV/MP3) probed, normalized to 16 kHz mono WAV, transcribed with timestamps, and degraded honestly when whisper is missing
PASS 3: Missing WHISPER_MODEL_PATH reported cleanly as ASR_MODEL_MISSING without paid fallback
PASS 4: Real MP4 video processed: metadata, 16 kHz audio, capped frames, scaling, local OCR, heuristics, and timestamp alignment
PASS 5: Missing tesseract for video frames degrades to partial (FRAME_OCR_UNAVAILABLE, no paid fallback)
PASS 6: Timestamp formatting and overlapping transcript-to-frame alignment verified
PASS 7: Disguised executables, SVG, scripts, traversal, size/duration limits, corrupt MP4, and missing FFmpeg all rejected safely
PASS 8: Media job cancellation, idempotency scoping, and cross-user isolation verified
PASS 9: S2D HTTP endpoint verified: 401 unauth, wait=true MP4 processing, honest partial status, and 404 missing job
PASS 10: Zero leftover libreai-* temporary directories after S2D runs
ALL S2D TESTS PASSED (10/10)
```

### 6.4 Known Limitations (Honest Scope)
- **Native `tesseract` OCR binary** is **not installed** in this container: image/scanned-PDF/video-frame OCR paths were verified via injectable local OCR runners plus graceful `OCR_BINARY_UNAVAILABLE` / `FRAME_OCR_UNAVAILABLE` degradation. Live `tesseract` CLI execution remains **NOT TESTED** until run on a host with `tesseract-ocr` installed.
- **Native `whisper.cpp` binary & GGML model** (`WHISPER_MODEL_PATH`) are **not installed** in this container: WAV normalization (`16 kHz` mono PCM16), timestamped JSON parsing contract, and alignment were verified via injectable ASR runners plus graceful `ASR_BINARY_UNAVAILABLE` / `ASR_MODEL_MISSING` degradation. Real live `whisper.cpp` inference remains **NOT TESTED** until installed locally.
- **Local visual descriptions** are honest `local-heuristic` summaries (resolution + scene brightness via ImageMagick); semantic image captioning is intentionally NOT simulated with fake text or paid vision APIs.
- **In-memory job registry**: `ProcessingJobRegistry` keeps bounded job state (`maxJobs=500`) in memory for this batch; durable cross-restart job persistence can be added in a future stage if required.
- **Cross-user HTTP check**: Two-user (`user-a`/`user-b` and `alice`/`bob`) isolation was verified in unit tests inside both S2C and S2D suites; HTTP smoke used a single Admin account plus `401` unauth / `404` missing job checks (public signup closes after first Admin).
- **Non-fatal `pdfjs-dist` console warning**: Node legacy build emits optional `@napi-rs/canvas` / `standardFontDataUrl` warnings while extracting text accurately.

### 6.5 Reproducible Commands
```bash
# Build & type-check backend
npm --prefix /tmp/stage0-verify/libreai-workspace/backend run build && npm --prefix /tmp/stage0-verify/libreai-workspace/backend run type-check

# Run S2C document/image/OCR/chunking verification
node /tmp/stage0-verify/libreai-workspace/scripts/test-s2c-documents.mjs

# Run S2D audio/video/ASR/frame verification
node /tmp/stage0-verify/libreai-workspace/scripts/test-s2d-media.mjs
```

### 6.6 Final Approval Review Packet Details

#### A. Actual Extraction Output Examples (Verbatim from Compiled `processDocumentLocally`)
*(Fixtures matched `scripts/test-s2c-documents.mjs`; PDF used `chunkSize: 100, chunkOverlap: 0`, DOCX/PPTX/XLSX used default `chunkSize: 1200`.)*

- **PDF (`report.pdf`, `pdfjs-dist`, `extractionStatus: "extracted"`, `pageCount: 2`)**:
  - `metadata`: `{"title":"Annual Report 2026","author":"Engineering QA","pageCount":2,"detectedMimeType":"application/pdf"}`
  - `segments`: `[{"kind":"page","label":"Page 1","provenance":{"page":1,"source":"text"}},{"kind":"page","label":"Page 2","provenance":{"page":2,"source":"text"}}]`
  - `chunks`:
    - `chunkIndex: 0`, `page: 1`, `tokenEstimate: 19`: `"Quarterly revenue reached forty million dollars in Q4 across all regions."`
    - `chunkIndex: 1`, `page: 2`, `tokenEstimate: 19`: `"Customer retention improved to ninety six percent after onboarding updates."`
- **DOCX (`design.docx`, `ooxml-docx`, `extractionStatus: "extracted"`)**:
  - `metadata`: `{"title":"Design Doc","author":"Ada","tableCount":1}`
  - `segments`: `Document Body` (`source: "text"`) + `Table 1` (`kind: "table"`, `tableIndex: 1`, `source: "table"`)
  - `chunks[0].text`: `"Architecture overview paragraph.\n\nService\n\nPort\n\nBackend\n\n3001\n\nService\tPort\nBackend\t3001"`
- **PPTX (`roadmap.pptx`, `ooxml-pptx`, `extractionStatus: "extracted"`, `slideCount: 2`)**:
  - `metadata`: `{"title":"Roadmap Deck","slideCount":2,"speakerNotesCount":1}`
  - `segments`: `Slide 1` (`slide: 1, source: "text"`), `Slide 2` (`slide: 2, source: "text"`), `Slide 1 Notes` (`slide: 1, section: "Speaker Notes", source: "notes"`)
  - `chunks[0]`: `label: "Slide 1 Notes"`, `sourceType: "notes"`, `text: "Slide One Title\n\nSlide Two Metrics\n\nMention zero-cost local design"`
- **XLSX (`budget.xlsx`, `ooxml-xlsx`, `extractionStatus: "extracted"`, `sheetCount: 2`)**:
  - `metadata`: `{"title":"Budget Sheet","sheetCount":2,"sheets":[{"name":"Summary","rowCount":2},{"name":"Costs","rowCount":1}]}`
  - `segments`: `Summary` (`sheet: "Summary"`), `Costs` (`sheet: "Costs"`)
  - `chunks[0]`: `label: "Summary"`, `text: "Sheet: Summary\nItem\tCost\nAPI\t0\n\nSheet: Costs\nHosting\t0"`

**Two honest quality observations surfaced by inspecting the raw output:**
1. **DOCX table duplication**: Upstream `extractDocx` reads all `<w:p>` elements inside `<w:tbl>`, so appending the structured tab-separated `Table 1` segment currently duplicates table cell text in combined `content`.
2. **Short multi-segment chunk attribution**: When an entire short DOCX/PPTX/XLSX fits inside one default `1200`-char chunk, `findBestSegment` attributes that single chunk to whichever segment has the largest char overlap (e.g., `Slide 1 Notes` on the short PPTX fixture because notes were longer than individual slide titles).

#### B. FFmpeg / FFprobe Command Restrictions & Malicious Input Validation
- **Execution**: Strictly `execFile(binary, args, { shell: false, windowsHide: true, timeout, maxBuffer, signal })` — zero shell interpolation.
- **FFprobe flags**: `-v error -protocol_whitelist file,pipe -print_format json -show_format -show_streams <tempInputPath>` (`15s` timeout, `4 MiB` max buffer).
- **FFmpeg audio flags**: `-nostdin -y -protocol_whitelist file,pipe -i <tempInputPath> -vn -ac 1 -ar 16000 -c:a pcm_s16le -t <maxDurationSec> <tempWavPath>` (`60s` timeout).
- **FFmpeg frame flags**: `-nostdin -y -protocol_whitelist file,pipe -i <tempInputPath> -vf fps=<fps>,scale='min(<maxWidth>,iw)':-2 -frames:v <maxFrames> <framesDir>/frame-%04d.png` (`60s` timeout).
- **Pre-execution checks (`validateMediaFile`)**: Rejects path traversal/`\0` (`400`), disallowed exec/script/SVG/HTML extensions (`415`), empty (`400`), `> 50 MiB` (`413`), executable magic bytes (`MZ`, ELF, Mach-O, WASM) (`415`), SVG/HTML/XML/`#!/` payloads (`415`), and requires known magic bytes (`RIFF/WAVE`, `RIFF/AVI `, `fLaC`, `OggS`, `ID3`/MPEG sync, WebM/MKV EBML, ISO `ftyp`).
- **Post-probe checks**: Enforces `maxDurationSec` (default `600s`, hard cap `3600s`, `413`), `maxVideoWidth/Height=4096` (`413`), and rejects media lacking both audio and video streams (`422`).
- **Temp cleanup**: Every run uses `mkdtemp(tmpdir()/libreai-*)` deleted inside `finally` (`0` leftover dirs verified in both S2C and S2D).

#### C. Job Cancellation, Retry, Idempotency & Cross-User Isolation Evidence
- **Retry**: `ProcessingJobRegistry` retries only `err.retryable === true` with exponential backoff (`retryDelayMs * 2^(attempt-1)`), capped at `maxRetries <= 3`. Verified in S2C Test 11 (`flakyCalls` succeeded on `attempt === 2`). Permanent validation/corruption errors never retry.
- **Cancellation**: `cancelJob(jobId, userId)` aborts the job's `AbortController`, flips status to `cancelled` (`499`), clears the idempotency index entry, and exits cleanly even during retry backoff. Verified in S2C Test 11 and S2D Test 8.
- **Idempotency**: Scoped strictly to `${userId}::${idempotencyKey}` (SHA-256 of bytes + options hash). Second submit by same user returns `cacheHit: true` without re-running. Changing options (`chunkSize`, `maxFrames`) produces a distinct key.
- **Cross-user isolation**: `getJob` and `cancelJob` return `null` (HTTP `404`) when `job.userId !== userId`. Verified in S2C Test 11 (`user-a` vs `user-b`) and S2D Test 8 (`alice` vs `bob`). HTTP smoke verified `401` unauth and `404` missing job.

#### D. Explicit Capability Distinctions (No False Successes)
- Video brightness heuristics (`visualSummarySource: "local-heuristic"`) are resolution + average brightness estimates, **not** semantic visual understanding.
- Frame extraction (`frames[].byteSize`, `timestampSec`) is **not** frame OCR (`ocrStatus: "unavailable"` when `tesseract` is missing).
- Audio extraction (`audioExtracted: true`, `16 kHz` mono PCM16 WAV) is **not** speech transcription (`transcript.status: "unavailable"` when `whisper.cpp` or `WHISPER_MODEL_PATH` is missing).
- Missing local binaries/models always produce `extractionStatus: "partial"` with structured warning codes (`OCR_BINARY_UNAVAILABLE`, `FRAME_OCR_UNAVAILABLE`, `ASR_BINARY_UNAVAILABLE`, `ASR_MODEL_MISSING`) or `503 MEDIA_BINARY_UNAVAILABLE` — never false success and never paid fallback.

#### E. `whisper.cpp` & `tesseract` Local Setup Requirements (Zero-Cost / Offline)
- **`whisper.cpp`** (`ggml-org/whisper.cpp`, **MIT License**):
  - Build/install binary as `whisper-cli` or `whisper-cpp` on `PATH` (e.g., `cmake -B build && cmake --build build --config Release`).
  - Download GGML model from `https://huggingface.co/ggerganov/whisper.cpp` (MIT weights) and set `WHISPER_MODEL_PATH=/path/to/ggml-base.en.bin`.
  - Model sizing (disk / approx runtime RAM):
    - `tiny` / `tiny.en` (~39M params): ~75 MiB disk / ~273 MB RAM
    - `base` / `base.en` (~74M params): ~142 MiB disk / ~388 MB RAM
    - `small` / `small.en` (~244M params): ~466 MiB disk / ~852 MB RAM
    - `medium` / `medium.en` (~769M params): ~1.5 GiB disk / ~2.1 GB RAM
    - `large` (~1.55B params): ~2.9 GiB disk / ~3.9 GB RAM
  - Hardware: CPU works for `tiny`/`base`/`small`; quantized variants (`-q5_1`, `-q8_0`) reduce disk/RAM further. GPU (CUDA/Metal/Vulkan) optional.
- **`tesseract`** (`tesseract-ocr`, **Apache-2.0 License**):
  - Ubuntu/Debian: `sudo apt-get install tesseract-ocr tesseract-ocr-eng` (uses `tessdata_fast` integer-quantized LSTM `.traineddata`, **Apache-2.0**).
  - Hardware: Lightweight CPU execution; works on minimal VMs without GPU.

#### F. Confirmation That Stage 2 Batch 1 Remains Untouched
Verified via `git diff` hunk headers and file mtimes (Batch 1 completed ~`16:24–16:38 UTC`, Batch 2 created ~`16:49–16:50 UTC`):
- Untouched in Batch 2: `backend/src/routes/chat.ts`, `backend/src/services/pluginService.ts`, `backend/src/utils/pluginDefinitionTrust.ts`, `docker-compose.dev.yml`, `backend/src/services/gateway/uploadGuard.ts`, `chatBridge.ts`, `chatRouteAdapter.ts`.
- `backend/src/routes/documents.ts`: Only **additive** imports + 5 new `/processing/*` routes inserted before `router.get('/:documentId', ...)` (all Batch 1 hunks for `handleDocumentUpload`, `validateUploadedFile`, session ownership check, and `getSafePreviewHeaders` remain unchanged).
- Cumulative tracked `git diff --stat`: `5 files changed, 486 insertions(+), 32 deletions(-)`. Zero changes to `package.json`, `package-lock.json`, `plugins/gemini.json`, or `frontend/`.

---

### 6.7 Stage 2 S2C — Targeted Corrective Batch (Fixed Both Confirmed Defects)

Only `backend/src/services/gateway/documentIntelligence.ts` was modified in production code, plus new regression suite `scripts/test-s2c-corrective.mjs`. Zero changes to S2A, S2B, S2D, upstream `documentExtraction.ts`, `package.json`, lockfiles, or `frontend/`. Zero paid/LLM API calls.

#### A. Root Causes & Exact Fixes
1. **DOCX duplicate table extraction**:
   - **Root cause**: `processDocumentLocally` called upstream `extractDocumentContentByType(..., 'docx')` (which matches every `<w:p>` globally, including paragraphs nested inside `<w:tbl>` cells) and then appended structured table text from `extractDocxTables`, emitting every table cell twice.
   - **Fix**: Added depth-aware ordered XML scanner `extractDocxStructured(buffer)` using the existing bounded `readZipArchive(buffer, S2C_LIMITS.zipLimits)`. Walks `word/document.xml` `<w:body>` in exact document order with `findMatchingCloseTag` (handles nested formatting, `<w:hyperlink>`, `<w:tab/>`, `<w:br/>`, self-closing `<w:p/>`/`<w:tr/>`/`<w:tc/>`, and nested inner `<w:tbl>`). Top-level paragraphs are emitted as `Document Body` / `Document Body (Section N)` (`source: "text"`) segments; tables are emitted in order as `Table N` (`kind: "table"`, `tableIndex: N`, `source: "table"`), with every cell emitted **exactly once** while preserving legitimate repeated cell values.
2. **Segment-safe chunk provenance**:
   - **Root cause**: `chunkNormalizedDocument` sliced across segment boundaries blindly and called `findBestSegment` (picking whichever single segment had the largest character overlap — misattributing short multi-slide/notes/sheet documents).
   - **Fix**: Replaced `findBestSegment` with `findOverlappingSegments` + segment-aware chunking (`preserveSegmentBoundaries: true` by default). Each chunk stays inside its source segment (keeping paragraph/sentence/whitespace splits, intra-segment overlap, `tokenEstimate`, and document-wide `maxChunks` limit). When a chunk legitimately spans segments (`preserveSegmentBoundaries: false`), `spansMultipleSegments: true` is set, `sourceType` becomes `'mixed'` when sources differ, ambiguous single-valued `provenance.page`/`slide`/`sheet`/`section`/`tableIndex` fields are **omitted**, and every contributing segment is recorded explicitly in `chunk.segments` and `chunk.provenance.segments` with exact `[startChar, endChar]` and `[overlapStart, overlapEnd]`.

#### B. Before / After Extraction Examples (Verbatim)
| Case | Before (Section 6.6) | After (Corrective Batch) |
| --- | --- | --- |
| **Simple DOCX (`design.docx`)** | `chunks[0].text`: `"Architecture overview paragraph.\n\nService\n\nPort\n\nBackend\n\n3001\n\nService\tPort\nBackend\t3001"` (duplicated cells in 1 chunk) | `2` separate chunks: `chunk[0]` (`Document Body (Section 1)`, `sourceType: "text"`): `"Architecture overview paragraph."`; `chunk[1]` (`Table 1`, `sourceType: "table"`, `tableIndex: 1`): `"Service\tPort\nBackend\t3001"` (each cell once) |
| **Complex DOCX (`matrix.docx`)** | N/A (new fixture) | `5` ordered segments (`Section 1` → `Table 1` → `Section 2` → `Table 2` → `Section 3`); nested table cells (`InnerKey`, `InnerVal`) appear `1×`; legitimate repeated `"YES"` cells appear exactly `2×` (not `4×`); `"Intro bold text link"` appears `1×` |
| **Short PPTX (`roadmap.pptx`)** | `1` chunk misattributed to `label: "Slide 1 Notes"`, `sourceType: "notes"` containing Slides 1, 2, and Notes | `3` separate chunks: `Slide 1` (`slide: 1, sourceType: "text"`), `Slide 2` (`slide: 2, sourceType: "text"`), `Slide 1 Notes` (`slide: 1, section: "Speaker Notes", sourceType: "notes"`), all `spansMultipleSegments: false` |
| **Short XLSX (`budget.xlsx`)** | `1` chunk misattributed to `label: "Summary"` containing both `Summary` and `Costs` | `2` separate chunks: `Summary` (`sheet: "Summary"`), `Costs` (`sheet: "Costs"`), both `spansMultipleSegments: false` |
| **Cross-segment PPTX (`preserveSegmentBoundaries: false`)** | Previously returned single arbitrary segment (`Slide 1 Notes`) | `1` chunk with `spansMultipleSegments: true`, `sourceType: "mixed"`, `label: "Slide 1, Slide 2, Slide 1 Notes"`, `provenance.slide: undefined`, and all `3` segment refs with exact `[overlapStart, overlapEnd]` (`0..15`, `17..34`, `36..66`) |

#### C. Verification Commands & Results (Corrective Batch + S2C Only)
Stage 0, Stage 1, Stage 2 Batch 1, and S2D suites were intentionally **not** re-run.
- `npm --prefix /tmp/stage0-verify/libreai-workspace/backend run build && npm --prefix /tmp/stage0-verify/libreai-workspace/backend run type-check` → **PASS** (exit `0`).
- `node /tmp/stage0-verify/libreai-workspace/scripts/test-s2c-corrective.mjs` → **PASS (`6/6`)**:
```text
PASS 1: Simple DOCX emits paragraph and structured Table 1 exactly once in separate provenance chunks
PASS 2: Complex DOCX preserves order, nested formatting, nested tables, repeated "YES" cells (2x not 4x), and zero duplication
PASS 3: Short PPTX emits 3 separate chunks with exact Slide 1, Slide 2, and Slide 1 Notes provenance
PASS 4: Short XLSX emits 2 separate chunks with exact Summary and Costs sheet provenance
PASS 5: Cross-segment chunk retains all 3 contributing segments, sets sourceType=mixed, and omits ambiguous single-segment fields
PASS 6: Segment-aware chunker preserves intra-segment overlap, token estimates, and enforces maxChunks truncation
ALL S2C CORRECTIVE TESTS PASSED (6/6)
```
- `node /tmp/stage0-verify/libreai-workspace/scripts/test-s2c-documents.mjs` → **PASS (`13/13`)**.

#### D. Updated File Inventory & Git Diff
- Modified (untracked gateway module): `backend/src/services/gateway/documentIntelligence.ts`
- Added (untracked regression script): `scripts/test-s2c-corrective.mjs`
- Updated doc: `docs/stages/STAGE_2_REPORT.md`
- Tracked `git diff --stat` is **unchanged** from Batch 2 (`5 files changed, 486 insertions(+), 32 deletions(-)` across `routes/chat.ts`, `routes/documents.ts`, `pluginService.ts`, `pluginDefinitionTrust.ts`, `docker-compose.dev.yml`). Zero changes to `package.json`, `package-lock.json`, `plugins/gemini.json`, or `frontend/`.

#### E. Remaining Limitations
- Native `tesseract` OCR CLI and native `whisper.cpp` binary + `WHISPER_MODEL_PATH` remain absent in this container (`S2D` stays `PARTIAL`, live `tesseract` CLI remains untested).
- In-memory `ProcessingJobRegistry` (`maxJobs=500`) is non-persistent across restarts.
- `pdfjs-dist` legacy Node build emits harmless optional `@napi-rs/canvas` / `standardFontDataUrl` console warnings.
- `extractDocxStructured` flattens nested inner tables into semicolon-separated text inside their parent cell rather than creating nested multi-level table segments (preserves text once without duplication).

---

## 7. Final Acceptance Status

**Stage 2: CLOSED / ACCEPTED (`S2A: PASS`, `S2B: PASS`, `S2C: PASS`, `S2D: PASS with limitations`).** Stage 3 has **not** started and awaits explicit scope confirmation.

---

## 8. Post-Reset Recovery Status (Consolidated R2 + R3 → R4 + R5)

See `docs/stages/R2_R3_CONSOLIDATED_RECOVERY_REPORT.md` and `docs/stages/R4_R5_CONSOLIDATED_RECOVERY_REPORT.md` for full evidence on the persistent workspace (`/app/applet/workspace/libreai-workspace`):
- **`S2A` PARTIAL:** `pluginService.ts` (`getGatewayPluginContext`) and `routes/chat.ts` (`tryExecuteGatewayChat`, `withGatewayRouteTurnLock`, `stopGatewaySession`) verified (`test-s2a-chat-bridge.mjs` **`4/4`**, `test-s2a-route-integration.mjs` **`11/12`**). Live HTTP diagnostic confirmed Test #10 fails solely because `POST /api/plugins/activate/nvidia` returns `404 {"success":false,"error":"Plugin not found"}` and streaming returns `500 {"success":false,"error":"Plugin not found: nvidia"}` under the isolated `plugins/nvidia.json` trust gate (`fcafa680…` vs historical `7f12df08…`).
- **`S2B` PASS:** `routes/documents.ts` upload/size/signature/session-ownership/preview-header guards and `/api/health` alias verified (`test-s2b-uploads.mjs` **`4/4`**, `test-s2b-http-smoke.mjs` **`9/9`**).
- **`S2C` PASS:** `/api/documents/processing/document` + job routes verified (`test-s2c-documents.mjs` **`13/13`**, `test-s2c-corrective.mjs` **`6/6`**).
- **`S2D` PASS with limitations:** `/api/documents/processing/media` + capability/job routes verified (`test-s2d-media.mjs` **`10/10`**); native `whisper.cpp`+model and `tesseract` remain optional/absent.
