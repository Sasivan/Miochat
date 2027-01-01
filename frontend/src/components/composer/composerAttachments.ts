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

export const MAX_COMPOSER_IMAGES = 10;
export const MAX_COMPOSER_IMAGE_BYTES = 10 * 1024 * 1024;
export const SUPPORTED_IMAGE_MIME_TYPES = [
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
] as const;

export const SUPPORTED_DOCUMENT_EXTENSIONS = [
  '.pdf',
  '.txt',
  '.md',
  '.csv',
  '.json',
  '.py',
  '.js',
  '.ts',
  '.tsx',
  '.jsx',
  '.html',
  '.css',
  '.xml',
  '.yaml',
  '.yml',
] as const;

export type ComposerAttachmentKind = 'image' | 'file';

export interface ComposerAttachmentItem {
  id: string;
  dataUrl: string;
  name: string;
  mimeType: string;
  size: number;
  kind: ComposerAttachmentKind;
}

export interface AttachmentValidationError {
  code: 'unsupported_type' | 'too_large' | 'max_count' | 'read_failed';
  fileName: string;
  maxBytes?: number;
  maxCount?: number;
}

export interface ExtractedAttachmentsResult {
  items: ComposerAttachmentItem[];
  documentFiles: File[];
  errors: AttachmentValidationError[];
}

const MIME_TO_EXT: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
};

let seq = 0;
function nextAttachmentId(): string {
  seq += 1;
  return `att-${Date.now()}-${seq}`;
}

export function isSupportedImageMime(mimeType: string): boolean {
  return (SUPPORTED_IMAGE_MIME_TYPES as readonly string[]).includes(
    mimeType.toLowerCase()
  );
}

export function isDocumentFile(file: File): boolean {
  const mime = (file.type || '').toLowerCase();
  if (mime === 'application/pdf' || mime.startsWith('text/')) {
    return true;
  }
  const lower = (file.name || '').toLowerCase();
  return SUPPORTED_DOCUMENT_EXTENSIONS.some(ext => lower.endsWith(ext));
}

export function inferMimeFromDataUrl(dataUrl: string): string {
  const match = /^data:([^;,]+)[;,]/.exec(dataUrl);
  return match?.[1]?.toLowerCase() || 'image/png';
}

export function formatAttachmentSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function ensureAttachmentItems(
  images: string[],
  existingMeta: ComposerAttachmentItem[] = []
): ComposerAttachmentItem[] {
  const byUrl = new Map<string, ComposerAttachmentItem>();
  for (const item of existingMeta) {
    byUrl.set(item.dataUrl, item);
  }
  return images.map((dataUrl, idx) => {
    const known = byUrl.get(dataUrl);
    if (known) return known;
    const mimeType = inferMimeFromDataUrl(dataUrl);
    const ext = MIME_TO_EXT[mimeType] || 'png';
    return {
      id: `img-sync-${idx}-${dataUrl.length}`,
      dataUrl,
      name: `image-${idx + 1}.${ext}`,
      mimeType,
      size: Math.round((dataUrl.length * 3) / 4),
      kind: 'image' as const,
    };
  });
}

export function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Invalid file reader result'));
      }
    };
    reader.onerror = () => reject(reader.error ?? new Error('Read failed'));
    reader.readAsDataURL(file);
  });
}

export function collectFilesFromClipboard(
  clipboardData: DataTransfer | null | undefined
): File[] {
  if (!clipboardData) return [];
  const collected: File[] = [];
  const seen = new Set<string>();

  const pushFile = (file: File | null | undefined) => {
    if (!file) return;
    const key = `${file.name}:${file.type}:${file.size}:${file.lastModified}`;
    if (seen.has(key)) return;
    seen.add(key);
    collected.push(file);
  };

  if (clipboardData.items) {
    for (let i = 0; i < clipboardData.items.length; i += 1) {
      const item = clipboardData.items[i];
      if (item.kind === 'file') {
        const file = item.getAsFile();
        if (file) {
          const mime = file.type.toLowerCase();
          if (!file.name && isSupportedImageMime(mime)) {
            const ext = MIME_TO_EXT[mime] || 'png';
            pushFile(
              new File([file], `pasted-image-${i + 1}.${ext}`, {
                type: mime,
              })
            );
          } else {
            pushFile(file);
          }
        }
      }
    }
  }

  if (clipboardData.files) {
    for (let i = 0; i < clipboardData.files.length; i += 1) {
      pushFile(clipboardData.files[i]);
    }
  }

  return collected;
}

export function collectFilesFromDrop(
  dataTransfer: DataTransfer | null | undefined
): File[] {
  if (!dataTransfer?.files) return [];
  return Array.from(dataTransfer.files);
}

export async function processAttachmentFiles(
  files: File[],
  options: {
    currentCount: number;
    maxImages?: number;
    maxBytes?: number;
    readAsDataUrl?: (file: File) => Promise<string>;
  }
): Promise<ExtractedAttachmentsResult> {
  const maxImages = options.maxImages ?? MAX_COMPOSER_IMAGES;
  const maxBytes = options.maxBytes ?? MAX_COMPOSER_IMAGE_BYTES;
  const reader = options.readAsDataUrl ?? readFileAsDataUrl;

  const items: ComposerAttachmentItem[] = [];
  const documentFiles: File[] = [];
  const errors: AttachmentValidationError[] = [];

  let remainingSlots = Math.max(0, maxImages - options.currentCount);

  for (const file of files) {
    const mime = (file.type || '').toLowerCase();
    if (isSupportedImageMime(mime)) {
      if (remainingSlots <= 0) {
        errors.push({
          code: 'max_count',
          fileName: file.name || 'image',
          maxCount: maxImages,
        });
        continue;
      }
      if (file.size > maxBytes) {
        errors.push({
          code: 'too_large',
          fileName: file.name || 'image',
          maxBytes,
        });
        continue;
      }
      try {
        const dataUrl = await reader(file);
        const ext = MIME_TO_EXT[mime] || 'png';
        const displayName =
          file.name && file.name.trim().length > 0
            ? file.name.trim()
            : `pasted-image.${ext}`;
        items.push({
          id: nextAttachmentId(),
          dataUrl,
          name: displayName,
          mimeType: mime,
          size: file.size,
          kind: 'image',
        });
        remainingSlots -= 1;
      } catch {
        errors.push({
          code: 'read_failed',
          fileName: file.name || 'image',
        });
      }
    } else if (isDocumentFile(file)) {
      documentFiles.push(file);
    } else {
      errors.push({
        code: 'unsupported_type',
        fileName: file.name || mime || 'file',
      });
    }
  }

  return { items, documentFiles, errors };
}
