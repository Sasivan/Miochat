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

import { createHash, randomUUID } from 'node:crypto';
import sanitizeFilename from 'sanitize-filename';
import {
  resolveDocumentFileType,
  type DocumentFileType,
} from '../../utils/documentExtraction.js';
import {
  contentDisposition,
  UNTRUSTED_CONTENT_CSP,
} from '../../utils/filenames.js';

export const DEFAULT_UPLOAD_MAX_BYTES = 10 * 1024 * 1024;

export class UploadValidationError extends Error {
  readonly code: string;
  readonly httpStatus: number;

  constructor(code: string, httpStatus: number, message: string) {
    super(message);
    this.name = 'UploadValidationError';
    this.code = code;
    this.httpStatus = httpStatus;
  }
}

export interface ValidatedUpload {
  storageId: string;
  sha256: string;
  sanitizedFilename: string;
  originalExtension: string;
  detectedMimeType: string;
  fileType: DocumentFileType;
  byteLength: number;
}

const EXECUTABLE_EXTENSIONS = new Set([
  'exe',
  'dll',
  'bat',
  'cmd',
  'msi',
  'ps1',
  'sh',
  'bash',
  'com',
  'scr',
  'cpl',
  'jar',
  'app',
  'deb',
  'rpm',
  'so',
  'dylib',
  'wasm',
  'vbs',
  'hta',
  'lnk',
]);

const ACTIVE_SVG_EXTENSIONS = new Set(['svg', 'svgz']);
const ACTIVE_PREVIEW_EXTENSIONS = new Set([
  'html',
  'htm',
  'xhtml',
  'svg',
  'svgz',
  'xml',
]);
const ACTIVE_PREVIEW_MIMES = new Set([
  'text/html',
  'application/xhtml+xml',
  'image/svg+xml',
  'text/xml',
  'application/xml',
]);

function extractExtension(filename: string): string {
  const base = filename.split(/[\\/]/).pop() ?? filename;
  if (base.toLowerCase() === 'dockerfile') return 'dockerfile';
  const dot = base.lastIndexOf('.');
  return dot <= 0 ? '' : base.slice(dot + 1).toLowerCase();
}

export function isExecutableMagicBytes(buffer: Buffer): boolean {
  if (buffer.length >= 2 && buffer[0] === 0x4d && buffer[1] === 0x5a) {
    // MZ (Windows PE/DOS executable)
    return true;
  }
  if (
    buffer.length >= 4 &&
    buffer[0] === 0x7f &&
    buffer[1] === 0x45 &&
    buffer[2] === 0x4c &&
    buffer[3] === 0x46
  ) {
    // ELF
    return true;
  }
  if (
    buffer.length >= 4 &&
    buffer[0] === 0x00 &&
    buffer[1] === 0x61 &&
    buffer[2] === 0x73 &&
    buffer[3] === 0x6d
  ) {
    // WebAssembly
    return true;
  }
  if (buffer.length >= 4) {
    const u32 = buffer.readUInt32BE(0);
    if (
      u32 === 0xfeedface ||
      u32 === 0xfeedfacf ||
      u32 === 0xcefaedfe ||
      u32 === 0xcffaedfe
    ) {
      // Mach-O
      return true;
    }
  }
  return false;
}

export function looksLikeSvgPayload(buffer: Buffer): boolean {
  const head = buffer.subarray(0, 1024).toString('utf8').toLowerCase();
  return /<svg[\s>]|<!doctype\s+svg/i.test(head);
}

function detectImageMagic(buffer: Buffer): string | null {
  if (
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return 'image/png';
  }
  if (
    buffer.length >= 3 &&
    buffer[0] === 0xff &&
    buffer[1] === 0xd8 &&
    buffer[2] === 0xff
  ) {
    return 'image/jpeg';
  }
  if (buffer.length >= 6) {
    const sig = buffer.subarray(0, 6).toString('ascii');
    if (sig === 'GIF87a' || sig === 'GIF89a') return 'image/gif';
  }
  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }
  return null;
}

function isZipSignature(buffer: Buffer): boolean {
  if (buffer.length < 4) return false;
  const sig = buffer.readUInt32BE(0);
  return sig === 0x504b0304 || sig === 0x504b0506 || sig === 0x504b0708;
}

export function validateUploadedFile(input: {
  filename: string;
  mimeType?: string;
  buffer: Buffer;
  maxBytes?: number;
}): ValidatedUpload {
  const maxBytes = input.maxBytes ?? DEFAULT_UPLOAD_MAX_BYTES;
  const rawName = String(input.filename ?? '');
  if (
    rawName.includes('\0') ||
    rawName.includes('..') ||
    rawName.startsWith('/') ||
    rawName.startsWith('\\') ||
    /^[a-zA-Z]:/.test(rawName)
  ) {
    throw new UploadValidationError(
      'INVALID_FILENAME',
      400,
      'Filename contains forbidden path traversal or control sequences'
    );
  }

  const base = rawName.split(/[\\/]/).pop() ?? '';
  const sanitized = sanitizeFilename(base).trim();
  if (!sanitized) {
    throw new UploadValidationError(
      'INVALID_FILENAME',
      400,
      'Filename is invalid or empty after sanitization'
    );
  }

  if (!Buffer.isBuffer(input.buffer) || input.buffer.length === 0) {
    throw new UploadValidationError(
      'EMPTY_FILE',
      400,
      'Uploaded file must not be empty'
    );
  }

  if (input.buffer.length > maxBytes) {
    throw new UploadValidationError(
      'FILE_TOO_LARGE',
      413,
      `File exceeds maximum allowed size (${maxBytes} bytes)`
    );
  }

  const ext = extractExtension(sanitized);
  const declaredMime = String(input.mimeType ?? 'application/octet-stream')
    .toLowerCase()
    .split(';')[0]
    .trim();

  if (EXECUTABLE_EXTENSIONS.has(ext) || isExecutableMagicBytes(input.buffer)) {
    throw new UploadValidationError(
      'UNSUPPORTED_FILE_TYPE',
      415,
      'Executable and binary program files are not allowed'
    );
  }

  if (
    ACTIVE_SVG_EXTENSIONS.has(ext) ||
    declaredMime === 'image/svg+xml' ||
    looksLikeSvgPayload(input.buffer)
  ) {
    throw new UploadValidationError(
      'UNSUPPORTED_FILE_TYPE',
      415,
      'Active SVG uploads are rejected for security isolation'
    );
  }

  const fileType = resolveDocumentFileType(sanitized, declaredMime);
  if (!fileType) {
    throw new UploadValidationError(
      'UNSUPPORTED_FILE_TYPE',
      415,
      `Unsupported upload file type "${ext || declaredMime}"`
    );
  }

  let detectedMimeType = declaredMime || 'application/octet-stream';

  if (fileType === 'pdf') {
    if (!input.buffer.subarray(0, 5).equals(Buffer.from('%PDF-'))) {
      throw new UploadValidationError(
        'MIME_SIGNATURE_MISMATCH',
        415,
        'File claims to be PDF but lacks valid %PDF- magic bytes'
      );
    }
    detectedMimeType = 'application/pdf';
  } else if (
    fileType === 'docx' ||
    fileType === 'pptx' ||
    fileType === 'xlsx'
  ) {
    if (!isZipSignature(input.buffer)) {
      throw new UploadValidationError(
        'MIME_SIGNATURE_MISMATCH',
        415,
        `OOXML ${fileType} upload lacks valid ZIP archive header`
      );
    }
    detectedMimeType =
      fileType === 'docx'
        ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
        : fileType === 'pptx'
          ? 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
          : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  } else if (fileType === 'image') {
    const imgMagic = detectImageMagic(input.buffer);
    if (!imgMagic) {
      throw new UploadValidationError(
        'MIME_SIGNATURE_MISMATCH',
        415,
        'Image upload does not match PNG, JPEG, WebP, or GIF magic bytes'
      );
    }
    if (
      (ext === 'png' && imgMagic !== 'image/png') ||
      ((ext === 'jpg' || ext === 'jpeg') && imgMagic !== 'image/jpeg') ||
      (ext === 'gif' && imgMagic !== 'image/gif') ||
      (ext === 'webp' && imgMagic !== 'image/webp')
    ) {
      throw new UploadValidationError(
        'MIME_SIGNATURE_MISMATCH',
        415,
        'Image file extension does not match detected magic bytes'
      );
    }
    detectedMimeType = imgMagic;
  } else if (
    fileType === 'txt' ||
    fileType === 'md' ||
    fileType === 'csv' ||
    fileType === 'html' ||
    fileType === 'code'
  ) {
    if (input.buffer.subarray(0, 8192).includes(0x00)) {
      throw new UploadValidationError(
        'BINARY_AS_TEXT_REJECTED',
        415,
        'Binary payload with NUL bytes cannot be uploaded as text'
      );
    }
    if (fileType === 'txt' && detectedMimeType === 'application/octet-stream') {
      detectedMimeType = 'text/plain';
    } else if (fileType === 'md') {
      detectedMimeType = 'text/markdown';
    } else if (fileType === 'csv') {
      detectedMimeType =
        ext === 'tsv' ? 'text/tab-separated-values' : 'text/csv';
    } else if (fileType === 'html') {
      detectedMimeType = 'text/html';
    }
  }

  return {
    storageId: randomUUID(),
    sha256: createHash('sha256').update(input.buffer).digest('hex'),
    sanitizedFilename: sanitized,
    originalExtension: ext,
    detectedMimeType,
    fileType,
    byteLength: input.buffer.length,
  };
}

export function getSafePreviewHeaders(input: {
  filename: string;
  contentType: string;
  byteLength?: number;
}): Record<string, string> {
  const ext = extractExtension(input.filename);
  const normalizedMime = input.contentType.toLowerCase().split(';')[0].trim();
  const forceAttachment =
    ACTIVE_PREVIEW_EXTENSIONS.has(ext) ||
    ACTIVE_PREVIEW_MIMES.has(normalizedMime);

  const headers: Record<string, string> = {
    'Content-Type': input.contentType || 'application/octet-stream',
    'Content-Security-Policy': UNTRUSTED_CONTENT_CSP,
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'private, no-store',
    'Content-Disposition': contentDisposition(
      input.filename,
      forceAttachment ? 'attachment' : 'inline'
    ),
  };

  if (input.byteLength !== undefined) {
    headers['Content-Length'] = String(input.byteLength);
  }

  return headers;
}

const ALLOWED_IMAGE_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/gif',
  'image/webp',
]);

export const MAX_CHAT_IMAGE_COUNT = 10;

export function validateImageAttachments(
  raw: unknown,
  options?: { maxCount?: number; maxBytesPerImage?: number }
): string[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) {
    throw new UploadValidationError(
      'INVALID_ATTACHMENTS',
      400,
      'Image attachments must be an array.'
    );
  }
  const maxCount = options?.maxCount ?? MAX_CHAT_IMAGE_COUNT;
  const maxBytes = options?.maxBytesPerImage ?? DEFAULT_UPLOAD_MAX_BYTES;
  if (raw.length > maxCount) {
    throw new UploadValidationError(
      'TOO_MANY_ATTACHMENTS',
      400,
      `At most ${maxCount} image attachment(s) are allowed per turn.`
    );
  }

  const sanitized: string[] = [];
  for (let idx = 0; idx < raw.length; idx++) {
    const entry = raw[idx];
    if (typeof entry !== 'string' || !entry.trim()) {
      throw new UploadValidationError(
        'INVALID_ATTACHMENT_PAYLOAD',
        400,
        `Image attachment #${idx + 1} is empty or malformed.`
      );
    }
    const trimmed = entry.trim();
    if (Buffer.byteLength(trimmed, 'utf8') > Math.ceil(maxBytes * 1.4)) {
      throw new UploadValidationError(
        'ATTACHMENT_TOO_LARGE',
        413,
        `Image attachment #${idx + 1} exceeds the ${Math.round(maxBytes / (1024 * 1024))}MB limit.`
      );
    }

    let base64Body = trimmed;
    if (trimmed.startsWith('data:')) {
      const match =
        /^data:([^;,]+)(?:;charset=[^;,]+)?;base64,([A-Za-z0-9+/=\r\n]+)$/i.exec(
          trimmed
        );
      if (!match) {
        throw new UploadValidationError(
          'INVALID_ATTACHMENT_DATA_URL',
          400,
          `Image attachment #${idx + 1} must be a valid base64 image data URL.`
        );
      }
      const mime = match[1].toLowerCase().trim();
      if (!ALLOWED_IMAGE_MIME_TYPES.has(mime)) {
        throw new UploadValidationError(
          'UNSUPPORTED_IMAGE_TYPE',
          415,
          `Unsupported image MIME type "${mime}". Allowed: PNG, JPEG, GIF, WebP.`
        );
      }
      base64Body = match[2];
    } else if (!/^[A-Za-z0-9+/=\r\n]+$/.test(trimmed)) {
      throw new UploadValidationError(
        'INVALID_ATTACHMENT_BASE64',
        400,
        `Image attachment #${idx + 1} contains invalid base64 data.`
      );
    }

    const compactBase64 = base64Body.replace(/[\r\n]/g, '');
    const decoded = Buffer.from(compactBase64, 'base64');
    if (decoded.length === 0) {
      throw new UploadValidationError(
        'EMPTY_ATTACHMENT',
        400,
        `Image attachment #${idx + 1} decoded to an empty payload.`
      );
    }
    if (decoded.length > maxBytes) {
      throw new UploadValidationError(
        'ATTACHMENT_TOO_LARGE',
        413,
        `Image attachment #${idx + 1} exceeds the ${Math.round(maxBytes / (1024 * 1024))}MB decoded size limit.`
      );
    }
    if (isExecutableMagicBytes(decoded) || looksLikeSvgPayload(decoded)) {
      throw new UploadValidationError(
        'UNSUPPORTED_IMAGE_TYPE',
        415,
        `Image attachment #${idx + 1} contains disallowed executable or active SVG content.`
      );
    }
    sanitized.push(trimmed);
  }
  return sanitized;
}
