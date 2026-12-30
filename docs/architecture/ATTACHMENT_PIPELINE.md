# Attachment & Upload Pipeline (Stage 2 Batch 1 — S2B)

**Added Guard Module:** `backend/src/services/gateway/uploadGuard.ts`  
**Surgically Wired Route:** `backend/src/routes/documents.ts` (`POST /api/documents/upload`, `GET /api/documents/:documentId/source`)  
**Scope Note:** Batch 1 implements secure uploads, validation, preview isolation, and storage lifecycle checks. Batch 2 (`S2C` local document/image intelligence and `S2D` audio/video processing) has **not** started yet.

---

## 1. Reused Upstream Infrastructure (Zero New Dependencies)
- `multer` (`^2.2.0`) via upstream `createMultipartUpload` (`memoryStorage`, `10 MiB` limit).
- `sanitize-filename` (`^1.6.3`) and upstream `repairLatin1Mojibake` / `boundFilenameBytes`.
- `resolveDocumentFileType` and `detectImageMimeType` (`backend/src/utils/documentExtraction.ts`).
- `UNTRUSTED_CONTENT_CSP` (`"default-src 'none'; sandbox"`) from `backend/src/utils/filenames.ts`.
- `documentService.queueDocumentProcessing` with SHA-256 deduplication, opaque `randomUUID()` document IDs, and encrypted `platform.blobStore` persistence.
- Existing frontend upload components (`DocumentUpload.tsx`, `ImageUpload.tsx`, `MediaUpload.tsx`, `ChatInput.tsx`) preserved unmodified.

---

## 2. Upload Validation Flow (`POST /api/documents/upload`)
1. **Multipart wrapper (`handleDocumentUpload`)**: Converts `UploadValidationError` into HTTP `400`/`413`/`415`, and `multer.MulterError` (`LIMIT_FILE_SIZE`) into HTTP `413` (previously returned HTTP `500` for rejected extensions/SVG).
2. **Synchronous `validateUploadedFile()`**:
   - Rejects null bytes, `..` traversal, absolute paths, and Windows drive letters (`400`).
   - Sanitizes base filename via `sanitize-filename` (`400` if empty).
   - Rejects empty files (`400`) and files exceeding `maxBytes` (`413`, default `10 MiB`).
   - Blocks dangerous executable extensions and binary executable signatures (`MZ` PE, `\x7fELF`, Mach-O, WASM) regardless of declared extension/MIME (`415`).
   - Blocks SVG uploads and SVG XML disguised as raster images (`415`).
   - Validates actual magic bytes for PDF (`%PDF-`), OOXML Office (`docx`/`pptx`/`xlsx` ZIP `PK\x03\x04`/`PK\x05\x06`), and raster images (`png`/`jpeg`/`webp`/`gif` matched against declared MIME) (`415`).
   - Rejects NUL-byte binary payloads masquerading as text/markdown/CSV/HTML/code (`415`).
   - Generates opaque UUID `storageId` and SHA-256 content hash.
3. **Session ownership guard**: When `sessionId` is supplied, verifies ownership via `storageService.getSession(String(sessionId), userId)` and returns HTTP `404` if missing or owned by another user.
4. **Upstream persistence & dedupe**: Calls `documentService.queueDocumentProcessing(validated.sanitizedFilename, buffer, validated.detectedMimeType, userId, sessionId)`.

---

## 3. Safe Preview Headers (`GET /api/documents/:documentId/source`)
Applied via `getSafePreviewHeaders()`:
- Always sets `Content-Security-Policy: default-src 'none'; sandbox`, `X-Content-Type-Options: nosniff`, and `Cache-Control: private, no-store`.
- Forces `Content-Disposition: attachment; filename="..."; filename*=UTF-8''...` for active/scriptable content (`html`, `htm`, `xhtml`, `svg`, `xml`, `text/html`, `application/xhtml+xml`, `image/svg+xml`, `text/xml`, `application/xml`).
- Permits sandboxed `Content-Disposition: inline` for passive formats (raster images, PDF, plain text).
- Preserves Range requests (`206 Partial Content`) for large previews.

---

## 4. Researched Upload Packages Not Added (₹0-First)
| Repository | License | Latest Verified Tag | Decision |
| --- | --- | --- | --- |
| `transloadit/uppy` | MIT | `@uppy/zoom@5.0.1` | **Not added** — existing React upload components + `multer@2.2.0` cover Batch 1 requirements. |
| `lovell/sharp` | Apache-2.0 wrapper / LGPL-3.0 `libvips` | `v0.35.6` | **Not added** — pure-TS header parser + installed ImageMagick/FFmpeg cover Batch 2 needs. |

---

## 5. Stage 2 Batch 2 — Local Document, Image, Audio & Video Pipeline (`S2C` + `S2D`)

### Added Modules (Zero New Dependencies)
- `backend/src/services/gateway/processingJobs.ts` — shared async job runner (`ProcessingJobRegistry`), cooperative `AbortController` cancellation, bounded retries with exponential backoff (skips permanent errors), `(userId, sha256, optionsKey)` idempotency cache, strict cross-user `404` isolation, `withIsolatedTempDir` guaranteed cleanup, and safe `execBinary` (`execFile`, `shell: false`, timeout + output buffer caps).
- `backend/src/services/gateway/documentIntelligence.ts` (**S2C**) — local document & image extraction, metadata enrichment, scanned-PDF Ghostscript (`gs -dSAFER`) page rendering + optional `tesseract` OCR fallback, pure-TS image dimension parser (PNG/JPEG/WebP/GIF), and `chunkNormalizedDocument` provenance-preserving chunker (`page`, `slide`, `sheet`, `section`, `table`, `ocr`, `notes`).
- `backend/src/services/gateway/mediaIntelligence.ts` (**S2D**) — local FFprobe/FFmpeg (`4.4.2`) metadata probing (`-protocol_whitelist file,pipe`), 16 kHz mono PCM16 WAV extraction, optional local `whisper.cpp` (`-oj` JSON) timestamped ASR, configurable capped video frame sampling (`frameIntervalSec` / `targetFps`, `maxFrames`, `frameMaxWidth`), optional local `tesseract` frame OCR, honest `local-heuristic` visual summaries, and `alignTranscriptWithFrames` timestamped timeline alignment.

### Additive Authenticated Endpoints (`backend/src/routes/documents.ts`)
Placed **before** `router.get('/:documentId', ...)` so no existing Batch 1 route is shadowed or modified:
- `GET /api/documents/processing/capabilities` — boolean detection for `ffmpeg`, `ffprobe`, `ghostscript`, `imagemagick`, `tesseract`, `whisperCpp`, and `whisperModelConfigured` (never leaks host paths).
- `POST /api/documents/processing/document` — accepts multipart `file`; returns `202` async job (or `200` with `?wait=true`).
- `POST /api/documents/processing/media` — accepts multipart `media`; returns `202` async job (or `200` with `?wait=true`).
- `GET /api/documents/processing/jobs/:jobId` — owner-scoped status/progress/result/error (`404` for missing or foreign user).
- `POST /api/documents/processing/jobs/:jobId/cancel` — owner-scoped cooperative cancellation (`404` for missing or foreign user).

### Tooling Research & Reuse Matrix (Batch 2)
| Tool / Library | License | Version / Status | Decision |
| --- | --- | --- | --- |
| `mozilla/pdf.js` (`pdfjs-dist`) | Apache-2.0 | `^6.0.227` (installed) | **Reused** — PDF text, per-page segments, and metadata. |
| In-repo `zipArchive.ts` + `documentExtraction.ts` | Apache-2.0 | In-repo | **Reused & extended** — bounded OOXML DOCX tables, PPTX speaker notes, XLSX sheets, core metadata. |
| `FFmpeg` / `ffprobe` | LGPL-2.1+ / GPL-2+ (CLI subprocess) | `4.4.2` (system binary present) | **Reused via `execFile`** — metadata probing, 16 kHz mono WAV extraction, frame sampling. |
| `Ghostscript` (`gs`) | AGPL-3.0 (external CLI subprocess) | `9.55.0` (system binary present) | **Reused via `execFile -dSAFER`** — scanned PDF page rendering fallback. |
| `ImageMagick` (`convert`/`identify`) | ImageMagick License (CLI) | `6.9.11-60` (system binary present) | **Optional CLI** — image metadata & brightness heuristic; pure-TS fallback built in. |
| `ggml-org/whisper.cpp` | MIT | Optional external CLI (not installed here) | **Preferred local ASR** — invoked via `-oj` JSON when installed with `WHISPER_MODEL_PATH`; degrades cleanly to `partial` (`ASR_BINARY_UNAVAILABLE` / `ASR_MODEL_MISSING`). |
| `tesseract` (native CLI) | Apache-2.0 | Optional external CLI (not installed here) | **Preferred local OCR** — degrades cleanly to `partial` (`OCR_BINARY_UNAVAILABLE` / `FRAME_OCR_UNAVAILABLE`). |
| `apache/tika` | Apache-2.0 | `4.3.0` | **Rejected** — JVM footprint unnecessary given existing `pdfjs-dist` + OOXML parser. |
| `mwilliamson/mammoth.js` | BSD-2-Clause | `1.13.x` | **Rejected** — redundant with bounded in-repo DOCX extractor. |
| `SheetJS` / `xlsx` | Apache-2.0 | npm stuck at `0.18.5` | **Rejected** — public npm version has known unpatched prototype pollution/ReDoS issues; bounded in-repo XLSX parser avoids supply-chain risk. |
| `naptha/tesseract.js` | Apache-2.0 | JS/WASM | **Rejected** — downloads WASM & `.traineddata` at runtime; violates offline-by-default constraint. |
| `lovell/sharp` | Apache-2.0 / LGPL-3.0 `libvips` | `v0.35.6` | **Rejected** — native addon unnecessary with pure-TS header parser + ImageMagick/FFmpeg. |

