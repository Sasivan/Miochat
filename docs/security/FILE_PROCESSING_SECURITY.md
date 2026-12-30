# File Processing Security Controls (Stage 2 Batch 1 — S2B)

**Scope:** Upload intake, storage isolation, preview sandboxing, and cross-user access enforcement. *(Batch 2 `S2C`/`S2D` document/media extractor security controls will be appended in Batch 2.)*

---

## 1. Upload Security Matrix

| Threat | Mitigation | Implementation | HTTP Status |
| --- | --- | --- | --- |
| Path traversal / absolute path / null byte | Rejects `..`, leading `/` or `\`, drive letters (`C:\`), and `\0`; strips directory components and sanitizes via `sanitize-filename`. | `uploadGuard.ts` | `400` |
| Empty or oversized file | Rejects `0` bytes and payloads `> 10 MiB` (`DEFAULT_MAX_UPLOAD_BYTES` + multer `LIMIT_FILE_SIZE`). | `uploadGuard.ts`, `handleDocumentUpload` | `400` / `413` |
| Disguised executable | Blocks `.exe`, `.dll`, `.so`, `.dylib`, `.bin`, `.msi`, `.bat`, `.cmd`, `.ps1`, `.jar`, `.wasm`, `.apk`, `.elf` AND inspects binary magic bytes (`MZ`, `\x7fELF`, Mach-O, `\x00asm`) regardless of extension. | `uploadGuard.ts` | `415` |
| MIME / signature mismatch | Verifies `%PDF-` for PDFs, ZIP header for DOCX/PPTX/XLSX, `detectImageMimeType` matching declared `image/*`, and rejects NUL bytes in text/code uploads. | `uploadGuard.ts` + upstream `documentExtraction.ts` | `415` |
| Stored XSS via SVG / HTML / XML | Rejects SVG uploads (including SVG XML disguised as `.png`). Forces `Content-Disposition: attachment` for `html`/`htm`/`xhtml`/`svg`/`xml`. Applies `Content-Security-Policy: default-src 'none'; sandbox` and `X-Content-Type-Options: nosniff` on every preview response. | `uploadGuard.ts`, `routes/documents.ts` | `415` (SVG upload) / forced download (`GET /source`) |
| Local filesystem path leakage | Generates opaque UUID `storageId` and `documentId`; stores bytes in encrypted `platform.blobStore`; API responses return metadata only (never host paths). | `uploadGuard.ts`, `documentService.ts` | N/A |
| Cross-user access / hijacked `sessionId` | All document routes enforce `authenticate`. `POST /upload` checks `storageService.getSession(sessionId, userId)` before attaching uploads. `GET /:documentId/source` and `DELETE /:documentId` scope by owner/shared grant. | `routes/documents.ts` | `401` (unauth) / `404` (foreign session/doc) |
| External provider data leakage | `GatewayChatBridge` defaults `allowExternalMedia: false` so images are never sent to external LLM providers without explicit policy/authorization. | `chatBridge.ts` | N/A |
| Caching sensitive previews | Sets `Cache-Control: private, no-store` on all `/source` responses. | `uploadGuard.ts` | N/A |

---

## 2. Real Bugs Caught & Fixed During Batch 1 Verification
1. **Post-abort completion bug (`chatBridge.ts`)**: When a provider adapter returned cleanly (instead of throwing) after `stop()` aborted its `AbortSignal`, `executeTurnUnlocked` fell through and emitted `done` instead of `cancelled`. Fixed with an explicit post-loop `if (controller.signal.aborted)` check.
2. **Multer `fileFilter` returning HTTP `500` (`routes/documents.ts`)**: Unsupported file types (e.g., `.svg`) previously passed a generic `Error` from `fileFilter`, returning HTTP `500`. Fixed by throwing `UploadValidationError('UNSUPPORTED_FILE_TYPE', 415, ...)` and wrapping `upload.single('document')` in `handleDocumentUpload` to emit proper `413`/`415`/`400` responses.

---

## 3. Stage 2 Batch 2 Security Controls (`S2C` + `S2D`)

| Control Area | Enforcement | Implementation | Status / Code |
| --- | --- | --- | --- |
| No shell execution / command injection | All local tools (`ffmpeg`, `ffprobe`, `gs`, `convert`, `tesseract`, `whisper-cli`) invoked strictly via `execFile(..., { shell: false })` with allowlisted flags, strict regex-validated language tags, timeouts, and output buffer caps. | `processingJobs.ts` | `BINARY_UNAVAILABLE` / `PROCESSING_TIMEOUT` / `BINARY_FAILED` |
| Ghostscript PDF hardening | Scanned PDF page rendering runs with `-dSAFER -dBATCH -dNOPAUSE -dQUIET`, capped DPI (`72–200`), and bounded `-dFirstPage`/`-dLastPage`. | `documentIntelligence.ts` | `PDF_RENDER_FAILED` |
| FFmpeg SSRF / playlist injection prevention | All `ffprobe`/`ffmpeg` calls enforce `-nostdin -protocol_whitelist file,pipe` so crafted playlists/URLs inside containers cannot make network requests. | `mediaIntelligence.ts` | `CORRUPTED_MEDIA` / `BINARY_FAILED` |
| Media magic-byte validation | `validateMediaFile` inspects actual signatures (`RIFF/WAVE`, `RIFF/AVI `, `fLaC`, `OggS`, `ID3`/MPEG sync, WebM/MKV EBML, ISO `ftyp`) and blocks executables (`MZ`, ELF, Mach-O, WASM), SVGs, HTML/XML, scripts (`#!/`), and disallowed extensions. | `mediaIntelligence.ts` | `415 UNSUPPORTED_MEDIA_TYPE` |
| Resource caps (DoS prevention) | Documents: `10 MiB`, `maxPdfPages=50` (hard cap `200`), `maxScannedRenderPages=12`, `maxChunks=500`, bounded ZIP decompression (`zipArchive.ts`). Media: `50 MiB`, `maxDurationSec=600` (hard cap `3600`), `maxVideoWidth/Height=4096`, `maxFrames=12` (hard cap `60`), `frameMaxWidth=640` (hard cap `1280`). | `documentIntelligence.ts`, `mediaIntelligence.ts` | `413` (`PDF_PAGE_LIMIT_EXCEEDED`, `MEDIA_TOO_LARGE`, `MEDIA_DURATION_LIMIT_EXCEEDED`, `VIDEO_RESOLUTION_LIMIT_EXCEEDED`) |
| Isolated temporary directories & cleanup | Every subprocess operation runs inside `mkdtemp(tmpdir()/libreai-*)` and unconditionally executes `rm(dir, { recursive: true, force: true })` in `finally`, including on error or cancellation. Verified `0` leaked directories in both S2C and S2D suites. | `processingJobs.ts` | Verified (`0` leftover dirs) |
| Cross-user job & cache isolation | Idempotency keys are scoped by `(userId, sha256, optionsKey)`. `getJob` and `cancelJob` return `null` (HTTP `404`) when `job.userId !== userId`, preventing job existence leakage. | `processingJobs.ts`, `routes/documents.ts` | `401` (unauth) / `404` (foreign/missing) |
| Fail-closed zero-cost policy | Missing `tesseract`, `gs`, `ffmpeg`, `ffprobe`, `whisper.cpp`, or `WHISPER_MODEL_PATH` **never** triggers a silent fallback to Gemini, OpenAI, or any paid/cloud API; returns structured `partial` warnings or `503` fail-closed errors. | `documentIntelligence.ts`, `mediaIntelligence.ts` | `OCR_BINARY_UNAVAILABLE`, `ASR_BINARY_UNAVAILABLE`, `ASR_MODEL_MISSING`, `FRAME_OCR_UNAVAILABLE`, `MEDIA_BINARY_UNAVAILABLE` |
| Host path privacy | `/api/documents/processing/capabilities` returns booleans only — never exposes `WHISPER_MODEL_PATH` or executable filesystem paths. | `mediaIntelligence.ts`, `routes/documents.ts` | N/A |

