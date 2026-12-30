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

import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import {
  extractPdfEmbeddedJpegs,
  type DocumentFileType,
} from '../../utils/documentExtraction.js';
import { readZipArchive } from '../../utils/zipArchive.js';
import {
  execBinary,
  hasBinary,
  ProcessingJobError,
  withIsolatedTempDir,
} from './processingJobs.js';
import { validateUploadedFile } from './uploadGuard.js';

const readArchiveText = (
  archive: Awaited<ReturnType<typeof readZipArchive>>,
  entryPath: string
): string | null => archive.read(entryPath)?.toString('utf8') ?? null;

export const S2C_LIMITS = {
  maxBytes: 10 * 1024 * 1024,
  maxPages: 100 as const,
  maxChunks: 250 as const,
  zipLimits: {
    maxEntries: 500 as const,
    maxEntryBytes: 5 * 1024 * 1024,
    maxTotalBytes: 25 * 1024 * 1024,
  },
} as const;

export interface LocalDocumentCapabilities {
  ghostscript: boolean;
  imagemagick: boolean;
  tesseract: boolean;
}

export async function detectLocalDocumentCapabilities(): Promise<LocalDocumentCapabilities> {
  const [ghostscript, convertBin, identifyBin, tesseract] = await Promise.all([
    hasBinary('gs'),
    hasBinary('convert'),
    hasBinary('identify'),
    hasBinary('tesseract'),
  ]);
  return {
    ghostscript,
    imagemagick: convertBin || identifyBin,
    tesseract,
  };
}

export type SegmentSourceType = 'text' | 'table' | 'notes' | 'ocr' | 'image';

export interface DocumentProvenance {
  page?: number;
  slide?: number;
  sheet?: string;
  section?: string;
  tableIndex?: number;
  source?: SegmentSourceType;
  segments?: ChunkSegmentRef[];
}

export interface NormalizedSegment {
  kind: 'page' | 'slide' | 'sheet' | 'section' | 'table' | 'image';
  label: string;
  startChar: number;
  endChar: number;
  text: string;
  provenance: DocumentProvenance;
}

export interface NormalizedDocumentResult {
  filename: string;
  fileType: DocumentFileType;
  detectedMimeType: string;
  sha256: string;
  extractor: string;
  extractionStatus: 'extracted' | 'partial';
  warnings: string[];
  content: string;
  metadata: Record<string, unknown>;
  segments: NormalizedSegment[];
}

export interface ChunkSegmentRef {
  kind: NormalizedSegment['kind'];
  label: string;
  startChar: number;
  endChar: number;
  overlapStart: number;
  overlapEnd: number;
  sourceType?: SegmentSourceType;
  page?: number;
  slide?: number;
  sheet?: string;
  section?: string;
  tableIndex?: number;
}

export interface DocumentChunk {
  chunkIndex: number;
  label: string;
  text: string;
  startChar: number;
  endChar: number;
  tokenEstimate: number;
  sourceType: SegmentSourceType | 'mixed';
  spansMultipleSegments: boolean;
  segments: ChunkSegmentRef[];
  provenance: DocumentProvenance;
}

export type OcrRunner = (
  imageBuffer: Buffer,
  signal?: AbortSignal
) => Promise<string>;

export interface ProcessDocumentOptions {
  filename: string;
  mimeType?: string;
  buffer: Buffer;
  maxPages?: number;
  ocrRunner?: OcrRunner;
  signal?: AbortSignal;
}

export interface ChunkDocumentOptions {
  chunkSize?: number;
  chunkOverlap?: number;
  maxChunks?: number;
  preserveSegmentBoundaries?: boolean;
}

function decodeXmlEntities(value: string): string {
  return value
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, dec) => String.fromCodePoint(Number(dec)))
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex) =>
      String.fromCodePoint(parseInt(hex, 16))
    );
}

function parseCoreXmlMetadata(
  xml?: string
): { title?: string; author?: string } {
  if (!xml) return {};
  const titleMatch = /<dc:title>([\s\S]*?)<\/dc:title>/i.exec(xml);
  const creatorMatch = /<dc:creator>([\s\S]*?)<\/dc:creator>/i.exec(xml);
  return {
    ...(titleMatch?.[1]?.trim()
      ? { title: decodeXmlEntities(titleMatch[1].trim()) }
      : {}),
    ...(creatorMatch?.[1]?.trim()
      ? { author: decodeXmlEntities(creatorMatch[1].trim()) }
      : {}),
  };
}

/**
 * Depth-aware matching closing tag finder so nested tags (such as nested
 * `<w:tbl>` inside `<w:tc>`) never terminate prematurely.
 */
function findMatchingCloseTag(
  xml: string,
  tagName: string,
  openEndIndex: number
): { innerEnd: number; closeEnd: number } | null {
  const tokenRegex = new RegExp(`<(\\/?)${tagName}(?=\\s|>|\\/)`, 'g');
  tokenRegex.lastIndex = openEndIndex;
  let depth = 1;
  let match: RegExpExecArray | null;
  while ((match = tokenRegex.exec(xml)) !== null) {
    const isClosing = match[1] === '/';
    const tagGt = xml.indexOf('>', match.index);
    if (tagGt === -1) return null;
    const isSelfClosing = !isClosing && xml[tagGt - 1] === '/';
    if (isClosing) {
      depth -= 1;
      if (depth === 0) {
        return { innerEnd: match.index, closeEnd: tagGt + 1 };
      }
    } else if (!isSelfClosing) {
      depth += 1;
    }
    tokenRegex.lastIndex = tagGt + 1;
  }
  return null;
}

function readNextTagOpen(
  xml: string,
  tagName: string,
  fromIndex: number
): {
  tagStart: number;
  innerStart: number;
  selfClosing: boolean;
  tagEnd: number;
} | null {
  const openRe = new RegExp(`<${tagName}(?=\\s|>|\\/)`, 'g');
  openRe.lastIndex = fromIndex;
  const match = openRe.exec(xml);
  if (!match) return null;
  const gt = xml.indexOf('>', match.index);
  if (gt === -1) return null;
  return {
    tagStart: match.index,
    innerStart: gt + 1,
    selfClosing: xml[gt - 1] === '/',
    tagEnd: gt + 1,
  };
}

function extractInlineRunsFromParagraph(pXml: string): string {
  const tokens: string[] = [];
  const tokenRe =
    /<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:tab\s*\/>|<w:br\s*\/>/g;
  let m: RegExpExecArray | null;
  while ((m = tokenRe.exec(pXml)) !== null) {
    if (m[0].startsWith('<w:tab')) {
      tokens.push('\t');
    } else if (m[0].startsWith('<w:br')) {
      tokens.push('\n');
    } else if (m[1] !== undefined) {
      tokens.push(decodeXmlEntities(m[1]));
    }
  }
  return tokens.join('').replace(/\s+\n/g, '\n').trim();
}

function extractTopLevelParagraphsFromXml(xml: string): string[] {
  const paras: string[] = [];
  let cursor = 0;
  while (cursor < xml.length) {
    const nextP = readNextTagOpen(xml, 'w:p', cursor);
    if (!nextP) break;
    if (nextP.selfClosing) {
      cursor = nextP.tagEnd;
      continue;
    }
    const closed = findMatchingCloseTag(xml, 'w:p', nextP.innerStart);
    if (!closed) break;
    const text = extractInlineRunsFromParagraph(
      xml.slice(nextP.innerStart, closed.innerEnd)
    );
    if (text) paras.push(text);
    cursor = closed.closeEnd;
  }
  return paras;
}

function extractCellText(tcXml: string): string {
  // Flatten nested inner tables once as semicolon-separated row cells
  let cursor = 0;
  const parts: string[] = [];
  while (cursor < tcXml.length) {
    const nextP = readNextTagOpen(tcXml, 'w:p', cursor);
    const nextTbl = readNextTagOpen(tcXml, 'w:tbl', cursor);
    if (!nextP && !nextTbl) break;
    if (nextTbl && (!nextP || nextTbl.tagStart < nextP.tagStart)) {
      if (nextTbl.selfClosing) {
        cursor = nextTbl.tagEnd;
        continue;
      }
      const closed = findMatchingCloseTag(tcXml, 'w:tbl', nextTbl.innerStart);
      if (!closed) break;
      const innerRows = extractTableRows(
        tcXml.slice(nextTbl.innerStart, closed.innerEnd)
      );
      if (innerRows.length > 0) {
        parts.push(innerRows.map(r => r.join(': ')).join('; '));
      }
      cursor = closed.closeEnd;
      continue;
    }
    if (nextP) {
      if (nextP.selfClosing) {
        cursor = nextP.tagEnd;
        continue;
      }
      const closed = findMatchingCloseTag(tcXml, 'w:p', nextP.innerStart);
      if (!closed) break;
      const txt = extractInlineRunsFromParagraph(
        tcXml.slice(nextP.innerStart, closed.innerEnd)
      );
      if (txt) parts.push(txt);
      cursor = closed.closeEnd;
    }
  }
  return parts.join(' ').trim();
}

function extractTableRows(tblXml: string): string[][] {
  const rows: string[][] = [];
  let cursor = 0;
  while (cursor < tblXml.length) {
    const nextTr = readNextTagOpen(tblXml, 'w:tr', cursor);
    if (!nextTr) break;
    if (nextTr.selfClosing) {
      cursor = nextTr.tagEnd;
      continue;
    }
    const closedTr = findMatchingCloseTag(tblXml, 'w:tr', nextTr.innerStart);
    if (!closedTr) break;
    const rowXml = tblXml.slice(nextTr.innerStart, closedTr.innerEnd);
    const cells: string[] = [];
    let cellCursor = 0;
    while (cellCursor < rowXml.length) {
      const nextTc = readNextTagOpen(rowXml, 'w:tc', cellCursor);
      if (!nextTc) break;
      if (nextTc.selfClosing) {
        cells.push('');
        cellCursor = nextTc.tagEnd;
        continue;
      }
      const closedTc = findMatchingCloseTag(rowXml, 'w:tc', nextTc.innerStart);
      if (!closedTc) break;
      cells.push(
        extractCellText(rowXml.slice(nextTc.innerStart, closedTc.innerEnd))
      );
      cellCursor = closedTc.closeEnd;
    }
    if (cells.some(Boolean)) rows.push(cells);
    cursor = closedTr.closeEnd;
  }
  return rows;
}

export async function extractDocxStructured(buffer: Buffer): Promise<{
  content: string;
  segments: NormalizedSegment[];
  metadata: Record<string, unknown>;
}> {
  let archive;
  try {
    archive = await readZipArchive(buffer, S2C_LIMITS.zipLimits);
  } catch (err) {
    throw new ProcessingJobError(
      'CORRUPT_DOCUMENT',
      400,
      err instanceof Error ? err.message : 'Invalid DOCX zip container'
    );
  }
  const docEntry = readArchiveText(archive, 'word/document.xml');
  if (!docEntry) {
    throw new ProcessingJobError(
      'CORRUPT_DOCUMENT',
      400,
      'DOCX archive is missing word/document.xml'
    );
  }
  const core = parseCoreXmlMetadata(
    readArchiveText(archive, 'docProps/core.xml') ?? undefined
  );
  const bodyOpen = readNextTagOpen(docEntry, 'w:body', 0);
  const bodyClosed =
    bodyOpen && !bodyOpen.selfClosing
      ? findMatchingCloseTag(docEntry, 'w:body', bodyOpen.innerStart)
      : null;
  const bodyXml =
    bodyOpen && bodyClosed
      ? docEntry.slice(bodyOpen.innerStart, bodyClosed.innerEnd)
      : docEntry;

  const rawBlocks: Array<
    { type: 'para'; text: string } | { type: 'table'; rows: string[][] }
  > = [];
  let cursor = 0;
  while (cursor < bodyXml.length) {
    const nextP = readNextTagOpen(bodyXml, 'w:p', cursor);
    const nextTbl = readNextTagOpen(bodyXml, 'w:tbl', cursor);
    if (!nextP && !nextTbl) break;
    if (nextTbl && (!nextP || nextTbl.tagStart < nextP.tagStart)) {
      if (nextTbl.selfClosing) {
        cursor = nextTbl.tagEnd;
        continue;
      }
      const closed = findMatchingCloseTag(
        bodyXml,
        'w:tbl',
        nextTbl.innerStart
      );
      if (!closed) break;
      const rows = extractTableRows(
        bodyXml.slice(nextTbl.innerStart, closed.innerEnd)
      );
      if (rows.length > 0) {
        rawBlocks.push({ type: 'table', rows });
      }
      cursor = closed.closeEnd;
      continue;
    }
    if (nextP) {
      if (nextP.selfClosing) {
        cursor = nextP.tagEnd;
        continue;
      }
      const closed = findMatchingCloseTag(bodyXml, 'w:p', nextP.innerStart);
      if (!closed) break;
      const text = extractInlineRunsFromParagraph(
        bodyXml.slice(nextP.innerStart, closed.innerEnd)
      );
      if (text) rawBlocks.push({ type: 'para', text });
      cursor = closed.closeEnd;
    }
  }

  // Group contiguous top-level paragraphs into ordered Section segments interleaved with Table segments
  const segments: NormalizedSegment[] = [];
  let sectionIndex = 0;
  let tableIndex = 0;
  let pendingParas: string[] = [];
  const textParts: string[] = [];
  let offset = 0;

  const pushSegment = (
    kind: NormalizedSegment['kind'],
    label: string,
    text: string,
    provenance: DocumentProvenance
  ) => {
    if (!text) return;
    if (textParts.length > 0) offset += 2; // "\n\n" separator
    const startChar = offset;
    const endChar = startChar + text.length;
    textParts.push(text);
    offset = endChar;
    segments.push({ kind, label, startChar, endChar, text, provenance });
  };

  const flushParas = () => {
    if (pendingParas.length === 0) return;
    sectionIndex += 1;
    const label = `Document Body (Section ${sectionIndex})`;
    pushSegment('section', label, pendingParas.join('\n\n'), {
      section: label,
      source: 'text',
    });
    pendingParas = [];
  };

  for (const block of rawBlocks) {
    if (block.type === 'para') {
      pendingParas.push(block.text);
    } else {
      flushParas();
      tableIndex += 1;
      const tableText = block.rows.map(row => row.join('\t')).join('\n');
      const label = `Table ${tableIndex}`;
      pushSegment('table', label, tableText, {
        tableIndex,
        section: label,
        source: 'table',
      });
    }
  }
  flushParas();

  if (segments.length === 0) {
    // Fallback if body had structured elements outside top-level p/tbl
    const fallbackParas = extractTopLevelParagraphsFromXml(bodyXml);
    if (fallbackParas.length > 0) {
      pushSegment(
        'section',
        'Document Body (Section 1)',
        fallbackParas.join('\n\n'),
        { section: 'Document Body (Section 1)', source: 'text' }
      );
    }
  }

  return {
    content: textParts.join('\n\n'),
    segments,
    metadata: {
      ...core,
      tableCount: tableIndex,
      sectionCount: sectionIndex,
    },
  };
}

function collectXmlTextNodes(xml: string, tagName = 'a:t'): string[] {
  const re = new RegExp(
    `<${tagName}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tagName}>`,
    'g'
  );
  const out: string[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml)) !== null) {
    const val = decodeXmlEntities(m[1]).trim();
    if (val) out.push(val);
  }
  return out;
}

async function extractPptxStructured(buffer: Buffer): Promise<{
  content: string;
  segments: NormalizedSegment[];
  metadata: Record<string, unknown>;
}> {
  let archive;
  try {
    archive = await readZipArchive(buffer, S2C_LIMITS.zipLimits);
  } catch (err) {
    throw new ProcessingJobError(
      'CORRUPT_DOCUMENT',
      400,
      err instanceof Error ? err.message : 'Invalid PPTX zip container'
    );
  }
  const slideNames = archive
    .entryPaths()
    .filter(name => /^ppt\/slides\/slide\d+\.xml$/i.test(name))
    .sort((a, b) => {
      const na = Number(/slide(\d+)/i.exec(a)?.[1] ?? 0);
      const nb = Number(/slide(\d+)/i.exec(b)?.[1] ?? 0);
      return na - nb;
    });
  if (slideNames.length === 0) {
    throw new ProcessingJobError(
      'CORRUPT_DOCUMENT',
      400,
      'PPTX archive contains no slides'
    );
  }
  const core = parseCoreXmlMetadata(
    readArchiveText(archive, 'docProps/core.xml') ?? undefined
  );
  const segments: NormalizedSegment[] = [];
  const parts: string[] = [];
  let offset = 0;
  let speakerNotesCount = 0;

  for (const slidePath of slideNames) {
    const slideNum = Number(/slide(\d+)/i.exec(slidePath)?.[1] ?? 0);
    const slideXml = readArchiveText(archive, slidePath) ?? '';
    const slideText = collectXmlTextNodes(slideXml, 'a:t').join('\n');
    if (slideText) {
      if (parts.length > 0) offset += 2;
      const startChar = offset;
      const endChar = startChar + slideText.length;
      parts.push(slideText);
      offset = endChar;
      segments.push({
        kind: 'slide',
        label: `Slide ${slideNum}`,
        startChar,
        endChar,
        text: slideText,
        provenance: { slide: slideNum, source: 'text' },
      });
    }
    const notesPath = `ppt/notesSlides/notesSlide${slideNum}.xml`;
    const notesXml = readArchiveText(archive, notesPath);
    if (notesXml) {
      const notesText = collectXmlTextNodes(notesXml, 'a:t')
        .filter(t => t !== String(slideNum))
        .join('\n');
      if (notesText) {
        speakerNotesCount += 1;
        if (parts.length > 0) offset += 2;
        const startChar = offset;
        const endChar = startChar + notesText.length;
        parts.push(notesText);
        offset = endChar;
        segments.push({
          kind: 'slide',
          label: `Slide ${slideNum} Notes`,
          startChar,
          endChar,
          text: notesText,
          provenance: {
            slide: slideNum,
            section: 'Speaker Notes',
            source: 'notes',
          },
        });
      }
    }
  }

  return {
    content: parts.join('\n\n'),
    segments,
    metadata: {
      ...core,
      slideCount: slideNames.length,
      speakerNotesCount,
    },
  };
}

async function extractXlsxStructured(buffer: Buffer): Promise<{
  content: string;
  segments: NormalizedSegment[];
  metadata: Record<string, unknown>;
}> {
  let archive;
  try {
    archive = await readZipArchive(buffer, S2C_LIMITS.zipLimits);
  } catch (err) {
    throw new ProcessingJobError(
      'CORRUPT_DOCUMENT',
      400,
      err instanceof Error ? err.message : 'Invalid XLSX zip container'
    );
  }
  const workbookXml = readArchiveText(archive, 'xl/workbook.xml');
  if (!workbookXml) {
    throw new ProcessingJobError(
      'CORRUPT_DOCUMENT',
      400,
      'XLSX archive is missing xl/workbook.xml'
    );
  }
  const core = parseCoreXmlMetadata(
    readArchiveText(archive, 'docProps/core.xml') ?? undefined
  );
  const sharedStringsXml =
    readArchiveText(archive, 'xl/sharedStrings.xml') ?? '';
  const sharedStrings: string[] = [];
  const siRe = /<si>([\s\S]*?)<\/si>/g;
  let siMatch: RegExpExecArray | null;
  while ((siMatch = siRe.exec(sharedStringsXml)) !== null) {
    const tParts = collectXmlTextNodes(siMatch[1], 't');
    sharedStrings.push(tParts.join(''));
  }

  const sheetDefs: Array<{ name: string; sheetId: number }> = [];
  const sheetTagRe = /<sheet\b([^>]+)\/?>/g;
  let stMatch: RegExpExecArray | null;
  let idx = 1;
  while ((stMatch = sheetTagRe.exec(workbookXml)) !== null) {
    const attrs = stMatch[1];
    const nameMatch = /\bname="([^"]+)"/.exec(attrs);
    sheetDefs.push({
      name: nameMatch ? decodeXmlEntities(nameMatch[1]) : `Sheet${idx}`,
      sheetId: idx,
    });
    idx += 1;
  }

  const sheetFiles = archive
    .entryPaths()
    .filter(name => /^xl\/worksheets\/sheet\d+\.xml$/i.test(name))
    .sort((a, b) => {
      const na = Number(/sheet(\d+)/i.exec(a)?.[1] ?? 0);
      const nb = Number(/sheet(\d+)/i.exec(b)?.[1] ?? 0);
      return na - nb;
    });

  if (sheetFiles.length === 0) {
    throw new ProcessingJobError(
      'CORRUPT_DOCUMENT',
      400,
      'XLSX archive contains no worksheet XML files'
    );
  }

  const segments: NormalizedSegment[] = [];
  const parts: string[] = [];
  const sheetsMeta: Array<{ name: string; rowCount: number }> = [];
  let offset = 0;

  for (let i = 0; i < sheetFiles.length; i += 1) {
    const sheetName = sheetDefs[i]?.name ?? `Sheet ${i + 1}`;
    const sheetXml = readArchiveText(archive, sheetFiles[i]) ?? '';
    const rows: string[] = [];
    const rowRe = /<row\b[^>]*>([\s\S]*?)<\/row>/g;
    let rMatch: RegExpExecArray | null;
    while ((rMatch = rowRe.exec(sheetXml)) !== null) {
      const cells: string[] = [];
      const cellRe = /<c\b([^>]*)>([\s\S]*?)<\/c>/g;
      let cMatch: RegExpExecArray | null;
      while ((cMatch = cellRe.exec(rMatch[1])) !== null) {
        const typeAttr = /\bt="([^"]+)"/.exec(cMatch[1])?.[1];
        const vMatch = /<v>([\s\S]*?)<\/v>/.exec(cMatch[2]);
        const isMatch =
          /<is>[\s\S]*?<t[^>]*>([\s\S]*?)<\/t>[\s\S]*?<\/is>/.exec(cMatch[2]);
        if (typeAttr === 's' && vMatch) {
          cells.push(sharedStrings[Number(vMatch[1])] ?? '');
        } else if (isMatch) {
          cells.push(decodeXmlEntities(isMatch[1]));
        } else if (vMatch) {
          cells.push(decodeXmlEntities(vMatch[1]));
        }
      }
      if (cells.some(c => c.length > 0)) {
        rows.push(cells.join('\t'));
      }
    }
    sheetsMeta.push({ name: sheetName, rowCount: rows.length });
    const sheetText = `Sheet: ${sheetName}\n${rows.join('\n')}`.trim();
    if (parts.length > 0) offset += 2;
    const startChar = offset;
    const endChar = startChar + sheetText.length;
    parts.push(sheetText);
    offset = endChar;
    segments.push({
      kind: 'sheet',
      label: sheetName,
      startChar,
      endChar,
      text: sheetText,
      provenance: { sheet: sheetName, source: 'table' },
    });
  }

  return {
    content: parts.join('\n\n'),
    segments,
    metadata: {
      ...core,
      sheetCount: sheetsMeta.length,
      sheets: sheetsMeta,
    },
  };
}

export function parseImageDimensions(
  buffer: Buffer
): { width: number; height: number } | null {
  if (
    buffer.length >= 24 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47
  ) {
    return {
      width: buffer.readUInt32BE(16),
      height: buffer.readUInt32BE(20),
    };
  }
  if (
    buffer.length >= 10 &&
    buffer.subarray(0, 3).toString('ascii') === 'GIF'
  ) {
    return {
      width: buffer.readUInt16LE(6),
      height: buffer.readUInt16LE(8),
    };
  }
  if (buffer.length >= 4 && buffer[0] === 0xff && buffer[1] === 0xd8) {
    let i = 2;
    while (i + 9 < buffer.length) {
      if (buffer[i] !== 0xff) {
        i += 1;
        continue;
      }
      const marker = buffer[i + 1];
      if (marker === 0xc0 || marker === 0xc2) {
        return {
          height: buffer.readUInt16BE(i + 5),
          width: buffer.readUInt16BE(i + 7),
        };
      }
      const segLen = buffer.readUInt16BE(i + 2);
      if (segLen < 2) break;
      i += 2 + segLen;
    }
  }
  if (
    buffer.length >= 30 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    const chunkType = buffer.subarray(12, 16).toString('ascii');
    if (chunkType === 'VP8X' && buffer.length >= 30) {
      const width =
        1 + (buffer[24] | (buffer[25] << 8) | (buffer[26] << 16));
      const height =
        1 + (buffer[27] | (buffer[28] << 8) | (buffer[29] << 16));
      return { width, height };
    }
    if (chunkType === 'VP8 ' && buffer.length >= 30) {
      return {
        width: buffer.readUInt16LE(26) & 0x3fff,
        height: buffer.readUInt16LE(28) & 0x3fff,
      };
    }
  }
  return null;
}

async function runDefaultTesseractOcr(
  imageBuffer: Buffer,
  signal?: AbortSignal
): Promise<string> {
  return withIsolatedTempDir('libreai-ocr-', async dir => {
    const inputPath = path.join(dir, 'page.png');
    await fs.writeFile(inputPath, imageBuffer);
    const { stdout } = await execBinary(
      'tesseract',
      [inputPath, 'stdout', '--psm', '6'],
      { timeoutMs: 30000, signal }
    );
    return stdout.trim();
  });
}

async function renderScannedPdfPagesWithGs(
  pdfBuffer: Buffer,
  maxPages: number,
  signal?: AbortSignal
): Promise<Buffer[]> {
  return withIsolatedTempDir('libreai-gs-', async dir => {
    const inPdf = path.join(dir, 'input.pdf');
    await fs.writeFile(inPdf, pdfBuffer);
    const outPattern = path.join(dir, 'page-%03d.png');
    await execBinary(
      'gs',
      [
        '-dSAFER',
        '-dBATCH',
        '-dNOPAUSE',
        '-sDEVICE=png16m',
        '-r144',
        '-dFirstPage=1',
        `-dLastPage=${maxPages}`,
        `-sOutputFile=${outPattern}`,
        inPdf,
      ],
      { timeoutMs: 45000, signal }
    );
    const files = (await fs.readdir(dir))
      .filter(f => /^page-\d+\.png$/i.test(f))
      .sort();
    const buffers: Buffer[] = [];
    for (const file of files) {
      buffers.push(await fs.readFile(path.join(dir, file)));
    }
    return buffers;
  });
}

async function processPdfLocally(
  buffer: Buffer,
  maxPages: number,
  ocrRunner?: OcrRunner,
  signal?: AbortSignal
): Promise<{
  content: string;
  segments: NormalizedSegment[];
  metadata: Record<string, unknown>;
  extractionStatus: 'extracted' | 'partial';
  warnings: string[];
}> {
  const pdfjs = (await import('pdfjs-dist/legacy/build/pdf.mjs')) as {
    getDocument: (src: {
      data: Uint8Array;
      useWorkerFetch: boolean;
      isEvalSupported: boolean;
    }) => {
      promise: Promise<{
        numPages: number;
        getMetadata: () => Promise<{ info?: Record<string, unknown> }>;
        getPage: (n: number) => Promise<{
          getTextContent: () => Promise<{ items: Array<{ str?: string }> }>;
        }>;
        destroy?: () => Promise<void>;
      }>;
    };
  };
  let pdfDoc;
  try {
    pdfDoc = await pdfjs.getDocument({
      data: new Uint8Array(buffer),
      useWorkerFetch: false,
      isEvalSupported: false,
    }).promise;
  } catch (err) {
    throw new ProcessingJobError(
      'CORRUPT_DOCUMENT',
      400,
      err instanceof Error ? err.message : 'Failed to parse PDF document'
    );
  }

  try {
    if (pdfDoc.numPages > maxPages) {
      throw new ProcessingJobError(
        'PAGE_LIMIT_EXCEEDED',
        413,
        `PDF page count (${pdfDoc.numPages}) exceeds maxPages (${maxPages})`
      );
    }
    const meta = await pdfDoc.getMetadata().catch(() => ({ info: {} }));
    const info = (meta.info ?? {}) as Record<string, unknown>;
    const metadata: Record<string, unknown> = {
      ...(typeof info.Title === 'string' && info.Title
        ? { title: info.Title }
        : {}),
      ...(typeof info.Author === 'string' && info.Author
        ? { author: info.Author }
        : {}),
      pageCount: pdfDoc.numPages,
    };

    const pageTexts: string[] = [];
    for (let pageNo = 1; pageNo <= pdfDoc.numPages; pageNo += 1) {
      if (signal?.aborted) {
        throw new ProcessingJobError('JOB_CANCELLED', 499, 'Cancelled');
      }
      const page = await pdfDoc.getPage(pageNo);
      const tc = await page.getTextContent();
      const text = tc.items
        .map(item => (typeof item.str === 'string' ? item.str : ''))
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim();
      pageTexts.push(text);
    }

    const hasEmbeddedText = pageTexts.some(t => t.length > 0);
    const segments: NormalizedSegment[] = [];
    const warnings: string[] = [];
    const extractionStatus: 'extracted' | 'partial' = 'extracted';

    if (hasEmbeddedText) {
      const parts: string[] = [];
      let offset = 0;
      for (let i = 0; i < pageTexts.length; i += 1) {
        const text = pageTexts[i];
        if (!text) continue;
        if (parts.length > 0) offset += 2;
        const startChar = offset;
        const endChar = startChar + text.length;
        parts.push(text);
        offset = endChar;
        segments.push({
          kind: 'page',
          label: `Page ${i + 1}`,
          startChar,
          endChar,
          text,
          provenance: { page: i + 1, source: 'text' },
        });
      }
      return {
        content: parts.join('\n\n'),
        segments,
        metadata,
        extractionStatus,
        warnings,
      };
    }

    // Scanned PDF path
    const embeddedImages = extractPdfEmbeddedJpegs(buffer);
    let pageImages = embeddedImages;
    if (pageImages.length === 0 && (await hasBinary('gs'))) {
      pageImages = await renderScannedPdfPagesWithGs(
        buffer,
        maxPages,
        signal
      ).catch(() => []);
    }
    const tesseractAvailable =
      Boolean(ocrRunner) || (await hasBinary('tesseract'));
    if (!tesseractAvailable) {
      warnings.push('OCR_BINARY_UNAVAILABLE');
      return {
        content: '',
        segments: [],
        metadata: {
          ...metadata,
          scanned: true,
          renderedPages: pageImages.length,
        },
        extractionStatus: 'partial',
        warnings,
      };
    }

    const runner = ocrRunner ?? runDefaultTesseractOcr;
    const parts: string[] = [];
    let offset = 0;
    for (let i = 0; i < pageImages.length; i += 1) {
      const ocrText = (await runner(pageImages[i], signal)).trim();
      if (!ocrText) continue;
      if (parts.length > 0) offset += 2;
      const startChar = offset;
      const endChar = startChar + ocrText.length;
      parts.push(ocrText);
      offset = endChar;
      segments.push({
        kind: 'page',
        label: `Page ${i + 1}`,
        startChar,
        endChar,
        text: ocrText,
        provenance: { page: i + 1, source: 'ocr' },
      });
    }
    return {
      content: parts.join('\n\n'),
      segments,
      metadata: {
        ...metadata,
        scanned: true,
        ocrPageCount: pageImages.length,
      },
      extractionStatus: parts.length > 0 ? 'extracted' : 'partial',
      warnings,
    };
  } finally {
    await pdfDoc.destroy?.().catch(() => undefined);
  }
}

export async function processDocumentLocally(
  options: ProcessDocumentOptions
): Promise<NormalizedDocumentResult> {
  if (options.signal?.aborted) {
    throw new ProcessingJobError('JOB_CANCELLED', 499, 'Cancelled');
  }
  let validated;
  try {
    validated = validateUploadedFile({
      filename: options.filename,
      mimeType: options.mimeType,
      buffer: options.buffer,
      maxBytes: S2C_LIMITS.maxBytes,
    });
  } catch (err) {
    if (err instanceof Error && 'httpStatus' in err && 'code' in err) {
      const u = err as Error & { httpStatus: number; code: string };
      throw new ProcessingJobError(u.code, u.httpStatus, u.message);
    }
    throw err;
  }

  const maxPages = Math.min(
    Math.max(options.maxPages ?? S2C_LIMITS.maxPages, 1),
    S2C_LIMITS.maxPages
  );

  if (validated.fileType === 'pdf') {
    const pdf = await processPdfLocally(
      options.buffer,
      maxPages,
      options.ocrRunner,
      options.signal
    );
    return {
      filename: validated.sanitizedFilename,
      fileType: 'pdf',
      detectedMimeType: validated.detectedMimeType,
      sha256: validated.sha256,
      extractor: 'pdfjs-dist',
      extractionStatus: pdf.extractionStatus,
      warnings: pdf.warnings,
      content: pdf.content,
      metadata: {
        ...pdf.metadata,
        detectedMimeType: validated.detectedMimeType,
      },
      segments: pdf.segments,
    };
  }
  if (validated.fileType === 'docx') {
    const docx = await extractDocxStructured(options.buffer);
    return {
      filename: validated.sanitizedFilename,
      fileType: 'docx',
      detectedMimeType: validated.detectedMimeType,
      sha256: validated.sha256,
      extractor: 'ooxml-docx',
      extractionStatus: 'extracted',
      warnings: [],
      content: docx.content,
      metadata: {
        ...docx.metadata,
        detectedMimeType: validated.detectedMimeType,
      },
      segments: docx.segments,
    };
  }
  if (validated.fileType === 'pptx') {
    const pptx = await extractPptxStructured(options.buffer);
    return {
      filename: validated.sanitizedFilename,
      fileType: 'pptx',
      detectedMimeType: validated.detectedMimeType,
      sha256: validated.sha256,
      extractor: 'ooxml-pptx',
      extractionStatus: 'extracted',
      warnings: [],
      content: pptx.content,
      metadata: {
        ...pptx.metadata,
        detectedMimeType: validated.detectedMimeType,
      },
      segments: pptx.segments,
    };
  }
  if (validated.fileType === 'xlsx') {
    const xlsx = await extractXlsxStructured(options.buffer);
    return {
      filename: validated.sanitizedFilename,
      fileType: 'xlsx',
      detectedMimeType: validated.detectedMimeType,
      sha256: validated.sha256,
      extractor: 'ooxml-xlsx',
      extractionStatus: 'extracted',
      warnings: [],
      content: xlsx.content,
      metadata: {
        ...xlsx.metadata,
        detectedMimeType: validated.detectedMimeType,
      },
      segments: xlsx.segments,
    };
  }
  if (validated.fileType === 'image') {
    const dims = parseImageDimensions(options.buffer);
    const tesseractOk =
      Boolean(options.ocrRunner) || (await hasBinary('tesseract'));
    if (!tesseractOk) {
      return {
        filename: validated.sanitizedFilename,
        fileType: 'image',
        detectedMimeType: validated.detectedMimeType,
        sha256: validated.sha256,
        extractor: 'image-local',
        extractionStatus: 'partial',
        warnings: ['OCR_BINARY_UNAVAILABLE'],
        content: '',
        metadata: {
          ...(dims ?? {}),
          detectedMimeType: validated.detectedMimeType,
        },
        segments: [],
      };
    }
    const runner = options.ocrRunner ?? runDefaultTesseractOcr;
    const ocrText = (await runner(options.buffer, options.signal)).trim();
    const segments: NormalizedSegment[] = ocrText
      ? [
          {
            kind: 'image',
            label: 'Image OCR',
            startChar: 0,
            endChar: ocrText.length,
            text: ocrText,
            provenance: { source: 'ocr', section: 'Image OCR' },
          },
        ]
      : [];
    return {
      filename: validated.sanitizedFilename,
      fileType: 'image',
      detectedMimeType: validated.detectedMimeType,
      sha256: validated.sha256,
      extractor: 'image-local',
      extractionStatus: 'extracted',
      warnings: [],
      content: ocrText,
      metadata: {
        ...(dims ?? {}),
        detectedMimeType: validated.detectedMimeType,
      },
      segments,
    };
  }

  // Structured text / MD / HTML / CSV / JSON / Code
  const rawText = options.buffer.toString('utf8');
  const metadata: Record<string, unknown> = {
    detectedMimeType: validated.detectedMimeType,
  };
  let content = rawText;
  const segments: NormalizedSegment[] = [];

  if (validated.fileType === 'md') {
    const headings = [...rawText.matchAll(/^#{1,6}\s+(.+)$/gm)].map(m =>
      m[1].trim()
    );
    metadata.headings = headings;
    const lines = rawText.split('\n');
    let curSection = headings[0] ?? 'Document';
    let curLines: string[] = [];
    const parts: string[] = [];
    let offset = 0;
    const flushMd = () => {
      const txt = curLines.join('\n').trim();
      if (!txt) return;
      if (parts.length > 0) offset += 2;
      const startChar = offset;
      const endChar = startChar + txt.length;
      parts.push(txt);
      offset = endChar;
      segments.push({
        kind: 'section',
        label: curSection,
        startChar,
        endChar,
        text: txt,
        provenance: { section: curSection, source: 'text' },
      });
    };
    for (const line of lines) {
      const h = /^(#{1,6})\s+(.+)$/.exec(line);
      if (h) {
        flushMd();
        curSection = h[2].trim();
        curLines = [line];
      } else {
        curLines.push(line);
      }
    }
    flushMd();
    content = parts.join('\n\n') || rawText.trim();
  } else if (validated.fileType === 'html') {
    const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(rawText);
    const metaDesc =
      /<meta[^>]*name=["']description["'][^>]*content=["']([^"']*)["'][^>]*>/i.exec(
        rawText
      );
    if (titleMatch?.[1])
      metadata.title = decodeXmlEntities(titleMatch[1].trim());
    if (metaDesc?.[1])
      metadata.description = decodeXmlEntities(metaDesc[1].trim());
    content = rawText
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  } else if (validated.fileType === 'csv') {
    const lines = rawText.split(/\r?\n/).filter(l => l.trim().length > 0);
    const sep = validated.originalExtension === 'tsv' ? '\t' : ',';
    const columns = (lines[0] ?? '').split(sep).map(c => c.trim());
    metadata.columns = columns;
    metadata.rowCount = Math.max(0, lines.length - 1);
    content = lines.join('\n');
  } else if (validated.originalExtension === 'json') {
    try {
      const parsed = JSON.parse(rawText) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        metadata.topLevelKeys = Object.keys(parsed);
      } else if (Array.isArray(parsed)) {
        metadata.itemCount = parsed.length;
      }
      content = JSON.stringify(parsed, null, 2);
    } catch {
      throw new ProcessingJobError(
        'CORRUPT_DOCUMENT',
        400,
        'Invalid JSON syntax'
      );
    }
  } else {
    content = rawText.trim();
  }

  if (segments.length === 0 && content) {
    segments.push({
      kind: 'section',
      label: validated.sanitizedFilename,
      startChar: 0,
      endChar: content.length,
      text: content,
      provenance: { section: validated.sanitizedFilename, source: 'text' },
    });
  }

  return {
    filename: validated.sanitizedFilename,
    fileType: validated.fileType,
    detectedMimeType: validated.detectedMimeType,
    sha256: validated.sha256,
    extractor: `text-${validated.originalExtension || validated.fileType}`,
    extractionStatus: 'extracted',
    warnings: [],
    content,
    metadata,
    segments,
  };
}

export function estimateTokens(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4));
}

function findOverlappingSegments(
  segments: NormalizedSegment[],
  startChar: number,
  endChar: number
): ChunkSegmentRef[] {
  const refs: ChunkSegmentRef[] = [];
  for (const seg of segments) {
    const overlapStart = Math.max(startChar, seg.startChar);
    const overlapEnd = Math.min(endChar, seg.endChar);
    if (overlapEnd > overlapStart) {
      refs.push({
        kind: seg.kind,
        label: seg.label,
        startChar: seg.startChar,
        endChar: seg.endChar,
        overlapStart,
        overlapEnd,
        sourceType: seg.provenance.source,
        ...(seg.provenance.page !== undefined
          ? { page: seg.provenance.page }
          : {}),
        ...(seg.provenance.slide !== undefined
          ? { slide: seg.provenance.slide }
          : {}),
        ...(seg.provenance.sheet !== undefined
          ? { sheet: seg.provenance.sheet }
          : {}),
        ...(seg.provenance.section !== undefined
          ? { section: seg.provenance.section }
          : {}),
        ...(seg.provenance.tableIndex !== undefined
          ? { tableIndex: seg.provenance.tableIndex }
          : {}),
      });
    }
  }
  return refs;
}

function sliceTextWindows(
  text: string,
  baseOffset: number,
  chunkSize: number,
  chunkOverlap: number
): Array<{ text: string; startChar: number; endChar: number }> {
  if (!text) return [];
  if (text.length <= chunkSize) {
    return [
      { text, startChar: baseOffset, endChar: baseOffset + text.length },
    ];
  }
  const windows: Array<{ text: string; startChar: number; endChar: number }> =
    [];
  let cursor = 0;
  const safeOverlap = Math.min(chunkOverlap, Math.floor(chunkSize / 2));
  while (cursor < text.length) {
    let end = Math.min(cursor + chunkSize, text.length);
    if (end < text.length) {
      const paraBreak = text.lastIndexOf('\n\n', end);
      const sentBreak = text.lastIndexOf('. ', end);
      const spaceBreak = text.lastIndexOf(' ', end);
      const candidate =
        paraBreak > cursor + chunkSize * 0.4
          ? paraBreak
          : sentBreak > cursor + chunkSize * 0.4
            ? sentBreak + 1
            : spaceBreak > cursor + chunkSize * 0.4
              ? spaceBreak
              : end;
      end = Math.max(candidate, cursor + 1);
    }
    const piece = text.slice(cursor, end).trim();
    if (piece) {
      windows.push({
        text: piece,
        startChar: baseOffset + cursor,
        endChar: baseOffset + end,
      });
    }
    if (end >= text.length) break;
    cursor = Math.max(end - safeOverlap, cursor + 1);
  }
  return windows;
}

export function chunkNormalizedDocument(
  doc: Pick<NormalizedDocumentResult, 'content' | 'segments' | 'filename'>,
  options: ChunkDocumentOptions = {}
): { chunks: DocumentChunk[]; truncated: boolean } {
  const chunkSize = Math.max(options.chunkSize ?? 1200, 40);
  const chunkOverlap = Math.max(options.chunkOverlap ?? 120, 0);
  const maxChunks = Math.min(
    Math.max(options.maxChunks ?? S2C_LIMITS.maxChunks, 1),
    S2C_LIMITS.maxChunks
  );
  const preserveBoundaries = options.preserveSegmentBoundaries !== false;
  const chunks: DocumentChunk[] = [];
  let truncated = false;

  if (preserveBoundaries && doc.segments.length > 0) {
    for (const seg of doc.segments) {
      const windows = sliceTextWindows(
        seg.text,
        seg.startChar,
        chunkSize,
        chunkOverlap
      );
      for (const win of windows) {
        if (chunks.length >= maxChunks) {
          truncated = true;
          return { chunks, truncated };
        }
        const ref: ChunkSegmentRef = {
          kind: seg.kind,
          label: seg.label,
          startChar: seg.startChar,
          endChar: seg.endChar,
          overlapStart: win.startChar,
          overlapEnd: win.endChar,
          sourceType: seg.provenance.source ?? 'text',
          ...(seg.provenance.page !== undefined
            ? { page: seg.provenance.page }
            : {}),
          ...(seg.provenance.slide !== undefined
            ? { slide: seg.provenance.slide }
            : {}),
          ...(seg.provenance.sheet !== undefined
            ? { sheet: seg.provenance.sheet }
            : {}),
          ...(seg.provenance.section !== undefined
            ? { section: seg.provenance.section }
            : {}),
          ...(seg.provenance.tableIndex !== undefined
            ? { tableIndex: seg.provenance.tableIndex }
            : {}),
        };
        chunks.push({
          chunkIndex: chunks.length,
          label: seg.label,
          text: win.text,
          startChar: win.startChar,
          endChar: win.endChar,
          tokenEstimate: estimateTokens(win.text),
          sourceType: seg.provenance.source ?? 'text',
          spansMultipleSegments: false,
          segments: [ref],
          provenance: { ...seg.provenance, segments: [ref] },
        });
      }
    }
    return { chunks, truncated };
  }

  // Whole-document slicing when preserveSegmentBoundaries === false
  const windows = sliceTextWindows(doc.content, 0, chunkSize, chunkOverlap);
  for (const win of windows) {
    if (chunks.length >= maxChunks) {
      truncated = true;
      break;
    }
    const overlapping = findOverlappingSegments(
      doc.segments,
      win.startChar,
      win.endChar
    );
    const spansMultiple = overlapping.length > 1;
    if (spansMultiple) {
      const sourceTypes = new Set(
        overlapping.map(s => s.sourceType ?? 'text')
      );
      const sourceType: SegmentSourceType | 'mixed' =
        sourceTypes.size === 1 ? [...sourceTypes][0] : 'mixed';
      chunks.push({
        chunkIndex: chunks.length,
        label: overlapping.map(s => s.label).join(', '),
        text: win.text,
        startChar: win.startChar,
        endChar: win.endChar,
        tokenEstimate: estimateTokens(win.text),
        sourceType,
        spansMultipleSegments: true,
        segments: overlapping,
        provenance: {
          ...(sourceType !== 'mixed' ? { source: sourceType } : {}),
          segments: overlapping,
        },
      });
    } else if (overlapping.length === 1) {
      const only = overlapping[0];
      const sourceType: SegmentSourceType = only.sourceType ?? 'text';
      chunks.push({
        chunkIndex: chunks.length,
        label: only.label,
        text: win.text,
        startChar: win.startChar,
        endChar: win.endChar,
        tokenEstimate: estimateTokens(win.text),
        sourceType,
        spansMultipleSegments: false,
        segments: overlapping,
        provenance: {
          source: sourceType,
          ...(only.page !== undefined ? { page: only.page } : {}),
          ...(only.slide !== undefined ? { slide: only.slide } : {}),
          ...(only.sheet !== undefined ? { sheet: only.sheet } : {}),
          ...(only.section !== undefined ? { section: only.section } : {}),
          ...(only.tableIndex !== undefined
            ? { tableIndex: only.tableIndex }
            : {}),
          segments: overlapping,
        },
      });
    } else {
      chunks.push({
        chunkIndex: chunks.length,
        label: doc.filename,
        text: win.text,
        startChar: win.startChar,
        endChar: win.endChar,
        tokenEstimate: estimateTokens(win.text),
        sourceType: 'text',
        spansMultipleSegments: false,
        segments: [],
        provenance: { source: 'text', segments: [] },
      });
    }
  }
  return { chunks, truncated };
}
