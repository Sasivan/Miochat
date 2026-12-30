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

import { createHash } from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import sanitizeFilename from 'sanitize-filename';
import {
  execBinary,
  hasBinary,
  ProcessingJobError,
  withIsolatedTempDir,
} from './processingJobs.js';
import { isExecutableMagicBytes, looksLikeSvgPayload } from './uploadGuard.js';

export const S2D_LIMITS = {
  maxBytes: 50 * 1024 * 1024,
  defaultMaxDurationSec: 600,
  hardMaxDurationSec: 3600,
  defaultMaxFrames: 12,
  hardMaxFrames: 60,
  defaultFrameMaxWidth: 768,
  maxVideoWidth: 4096,
  maxVideoHeight: 4096,
} as const;

export interface LocalMediaCapabilities {
  ffmpeg: boolean;
  ffprobe: boolean;
  tesseract: boolean;
  whisperCpp: boolean;
  whisperModelConfigured: boolean;
}

export async function detectLocalMediaCapabilities(): Promise<LocalMediaCapabilities> {
  const [ffmpeg, ffprobe, tesseract, whisperCli, whisperCpp, whisperPlain] =
    await Promise.all([
      hasBinary('ffmpeg'),
      hasBinary('ffprobe'),
      hasBinary('tesseract'),
      hasBinary('whisper-cli'),
      hasBinary('whisper-cpp'),
      hasBinary('whisper'),
    ]);
  const modelPath = process.env.WHISPER_MODEL_PATH?.trim() || '';
  return {
    ffmpeg,
    ffprobe,
    tesseract,
    whisperCpp: whisperCli || whisperCpp || whisperPlain,
    whisperModelConfigured: modelPath.length > 0,
  };
}

const BLOCKED_MEDIA_EXTENSIONS = new Set([
  'exe',
  'dll',
  'bat',
  'cmd',
  'ps1',
  'sh',
  'bash',
  'svg',
  'svgz',
  'html',
  'htm',
  'xhtml',
  'js',
  'mjs',
  'ts',
  'wasm',
]);

const ALLOWED_AUDIO_EXTENSIONS = new Set([
  'wav',
  'mp3',
  'ogg',
  'flac',
  'm4a',
  'aac',
]);
const ALLOWED_VIDEO_EXTENSIONS = new Set(['mp4', 'mkv', 'webm', 'mov', 'avi']);

function detectMediaMagic(
  buffer: Buffer
): 'audio' | 'container' | 'video' | null {
  if (buffer.length < 12) return null;
  const first4 = buffer.subarray(0, 4).toString('ascii');
  if (first4 === 'RIFF') {
    const sub = buffer.subarray(8, 12).toString('ascii');
    if (sub === 'WAVE') return 'audio';
    if (sub === 'AVI ') return 'video';
  }
  if (first4 === 'fLaC' || first4 === 'OggS') return 'audio';
  if (buffer.subarray(0, 3).toString('ascii') === 'ID3') return 'audio';
  if (buffer[0] === 0xff && (buffer[1] & 0xe0) === 0xe0) return 'audio';
  if (
    buffer[0] === 0x1a &&
    buffer[1] === 0x45 &&
    buffer[2] === 0xdf &&
    buffer[3] === 0xa3
  ) {
    return 'container';
  }
  if (buffer.subarray(4, 8).toString('ascii') === 'ftyp') {
    return 'container';
  }
  return null;
}

export function validateMediaFile(input: {
  filename: string;
  mimeType?: string;
  buffer: Buffer;
  maxBytes?: number;
}): {
  sanitizedFilename: string;
  extension: string;
  kind: 'audio' | 'video';
  sha256: string;
  byteLength: number;
} {
  const rawName = String(input.filename ?? '');
  if (
    rawName.includes('\0') ||
    rawName.includes('..') ||
    rawName.startsWith('/') ||
    rawName.startsWith('\\') ||
    /^[a-zA-Z]:/.test(rawName)
  ) {
    throw new ProcessingJobError(
      'INVALID_FILENAME',
      400,
      'Media filename contains forbidden path traversal or control bytes'
    );
  }
  const base = rawName.split(/[\\/]/).pop() ?? '';
  const sanitized = sanitizeFilename(base).trim();
  if (!sanitized) {
    throw new ProcessingJobError(
      'INVALID_FILENAME',
      400,
      'Invalid media filename'
    );
  }
  if (!Buffer.isBuffer(input.buffer) || input.buffer.length === 0) {
    throw new ProcessingJobError('EMPTY_FILE', 400, 'Media buffer is empty');
  }
  const maxBytes = input.maxBytes ?? S2D_LIMITS.maxBytes;
  if (input.buffer.length > maxBytes) {
    throw new ProcessingJobError(
      'FILE_TOO_LARGE',
      413,
      `Media size exceeds limit (${maxBytes} bytes)`
    );
  }

  const ext = sanitized.includes('.')
    ? sanitized.split('.').pop()!.toLowerCase()
    : '';
  const headText = input.buffer.subarray(0, 512).toString('utf8').trimStart();
  if (
    BLOCKED_MEDIA_EXTENSIONS.has(ext) ||
    isExecutableMagicBytes(input.buffer) ||
    looksLikeSvgPayload(input.buffer) ||
    headText.startsWith('<!DOCTYPE html') ||
    headText.startsWith('<html') ||
    headText.startsWith('#!')
  ) {
    throw new ProcessingJobError(
      'UNSUPPORTED_MEDIA_TYPE',
      415,
      'Executable, script, HTML, or SVG payload rejected as media'
    );
  }

  const magic = detectMediaMagic(input.buffer);
  if (!magic) {
    throw new ProcessingJobError(
      'UNSUPPORTED_MEDIA_TYPE',
      415,
      'Unrecognized audio/video magic bytes'
    );
  }

  const mime = String(input.mimeType ?? '').toLowerCase();
  let kind: 'audio' | 'video';
  if (ALLOWED_VIDEO_EXTENSIONS.has(ext) || mime.startsWith('video/')) {
    kind = 'video';
  } else if (ALLOWED_AUDIO_EXTENSIONS.has(ext) || mime.startsWith('audio/')) {
    kind = 'audio';
  } else {
    throw new ProcessingJobError(
      'UNSUPPORTED_MEDIA_TYPE',
      415,
      `Unsupported media extension "${ext}"`
    );
  }

  return {
    sanitizedFilename: sanitized,
    extension: ext,
    kind,
    sha256: createHash('sha256').update(input.buffer).digest('hex'),
    byteLength: input.buffer.length,
  };
}

export interface TranscriptSegment {
  startSec: number;
  endSec: number;
  timestamp: string;
  text: string;
}

export interface VideoFrameSummary {
  index: number;
  timestampSec: number;
  timestamp: string;
  byteSize: number;
  width?: number;
  height?: number;
  ocrStatus: 'ok' | 'unavailable';
  ocrText?: string;
  visualSummary: string;
  visualSummarySource: 'local-heuristic';
}

export interface AlignedTimelineEntry {
  frameIndex: number;
  timestampSec: number;
  timestamp: string;
  transcriptText: string;
  ocrText?: string;
  visualSummary: string;
}

export interface MediaProcessingResult {
  filename: string;
  kind: 'audio' | 'video';
  sha256: string;
  extractionStatus: 'extracted' | 'partial';
  warnings: string[];
  metadata: {
    durationSec: number;
    hasAudio: boolean;
    hasVideo: boolean;
    width?: number;
    height?: number;
    formatName?: string;
  };
  audioExtracted: boolean;
  transcript: {
    status: 'ok' | 'unavailable';
    reason?: string;
    fullText: string;
    segments: TranscriptSegment[];
  };
  frames: VideoFrameSummary[];
  timeline: AlignedTimelineEntry[];
}

export type AsrRunner = (
  wavPath: string,
  signal?: AbortSignal
) => Promise<TranscriptSegment[]>;
export type FrameOcrRunner = (
  frameBuffer: Buffer,
  signal?: AbortSignal
) => Promise<string>;

export function formatTimestampSec(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function alignTranscriptWithFrames(
  transcriptSegments: readonly TranscriptSegment[],
  frames: readonly VideoFrameSummary[],
  windowSec = 2.5
): AlignedTimelineEntry[] {
  return frames.map(frame => {
    const overlapping = transcriptSegments.filter(seg => {
      return (
        seg.endSec >= frame.timestampSec - windowSec &&
        seg.startSec <= frame.timestampSec + windowSec
      );
    });
    return {
      frameIndex: frame.index,
      timestampSec: frame.timestampSec,
      timestamp: frame.timestamp,
      transcriptText: overlapping
        .map(s => s.text)
        .join(' ')
        .trim(),
      ...(frame.ocrText ? { ocrText: frame.ocrText } : {}),
      visualSummary: frame.visualSummary,
    };
  });
}

async function resolveWhisperBinary(): Promise<string | null> {
  for (const candidate of ['whisper-cli', 'whisper-cpp', 'whisper']) {
    if (await hasBinary(candidate)) return candidate;
  }
  return null;
}

async function runWhisperCppAsr(
  wavPath: string,
  signal?: AbortSignal
): Promise<{
  status: 'ok' | 'unavailable';
  reason?: string;
  segments: TranscriptSegment[];
}> {
  const bin = await resolveWhisperBinary();
  if (!bin) {
    return {
      status: 'unavailable',
      reason: 'ASR_BINARY_UNAVAILABLE',
      segments: [],
    };
  }
  const modelPath = process.env.WHISPER_MODEL_PATH?.trim();
  if (!modelPath) {
    return { status: 'unavailable', reason: 'ASR_MODEL_MISSING', segments: [] };
  }
  const outPrefix = `${wavPath}.asr`;
  await execBinary(
    bin,
    ['-m', modelPath, '-f', wavPath, '-oj', '-of', outPrefix],
    {
      timeoutMs: 60000,
      signal,
    }
  );
  const rawJson = await fs.readFile(`${outPrefix}.json`, 'utf8');
  const parsed = JSON.parse(rawJson) as {
    transcription?: Array<{
      offsets?: { from?: number; to?: number };
      text?: string;
    }>;
  };
  const segments: TranscriptSegment[] = (parsed.transcription ?? [])
    .map(item => {
      const startSec = Number(((item.offsets?.from ?? 0) / 1000).toFixed(2));
      const endSec = Number(((item.offsets?.to ?? 0) / 1000).toFixed(2));
      return {
        startSec,
        endSec,
        timestamp: formatTimestampSec(startSec),
        text: String(item.text ?? '').trim(),
      };
    })
    .filter(s => s.text.length > 0);
  return { status: 'ok', segments };
}

export interface ProcessMediaOptions {
  filename: string;
  mimeType?: string;
  buffer: Buffer;
  maxDurationSec?: number;
  maxFrames?: number;
  frameIntervalSec?: number;
  targetFps?: number;
  frameMaxWidth?: number;
  asrRunner?: AsrRunner;
  frameOcrRunner?: FrameOcrRunner;
  signal?: AbortSignal;
  capabilitiesOverride?: Partial<LocalMediaCapabilities>;
}

export async function processMediaLocally(
  options: ProcessMediaOptions
): Promise<MediaProcessingResult> {
  if (options.signal?.aborted) {
    throw new ProcessingJobError('JOB_CANCELLED', 499, 'Cancelled');
  }

  const validated = validateMediaFile({
    filename: options.filename,
    mimeType: options.mimeType,
    buffer: options.buffer,
  });

  const detectedCaps = await detectLocalMediaCapabilities();
  const caps: LocalMediaCapabilities = {
    ...detectedCaps,
    ...(options.capabilitiesOverride ?? {}),
  };

  if (!caps.ffmpeg || !caps.ffprobe) {
    throw new ProcessingJobError(
      'MEDIA_BINARY_UNAVAILABLE',
      503,
      'Local FFmpeg/FFprobe binaries are required for media processing'
    );
  }

  const maxDurationSec = Math.min(
    Math.max(options.maxDurationSec ?? S2D_LIMITS.defaultMaxDurationSec, 1),
    S2D_LIMITS.hardMaxDurationSec
  );
  const maxFrames = Math.min(
    Math.max(options.maxFrames ?? S2D_LIMITS.defaultMaxFrames, 1),
    S2D_LIMITS.hardMaxFrames
  );
  const frameMaxWidth = Math.min(
    Math.max(options.frameMaxWidth ?? S2D_LIMITS.defaultFrameMaxWidth, 64),
    1920
  );

  return withIsolatedTempDir('libreai-media-', async dir => {
    const inputPath = path.join(dir, `input.${validated.extension || 'bin'}`);
    await fs.writeFile(inputPath, options.buffer);

    let probeStdout: string;
    try {
      const probed = await execBinary(
        'ffprobe',
        [
          '-v',
          'error',
          '-protocol_whitelist',
          'file,pipe',
          '-print_format',
          'json',
          '-show_format',
          '-show_streams',
          inputPath,
        ],
        {
          timeoutMs: 15000,
          maxBuffer: 4 * 1024 * 1024,
          signal: options.signal,
        }
      );
      probeStdout = probed.stdout;
    } catch (err) {
      if (err instanceof ProcessingJobError && err.code === 'JOB_CANCELLED') {
        throw err;
      }
      throw new ProcessingJobError(
        'CORRUPT_MEDIA',
        400,
        err instanceof Error
          ? err.message
          : 'FFprobe could not inspect media file'
      );
    }

    const probe = JSON.parse(probeStdout) as {
      format?: { duration?: string; format_name?: string };
      streams?: Array<{
        codec_type?: string;
        width?: number;
        height?: number;
      }>;
    };
    const streams = probe.streams ?? [];
    const audioStream = streams.find(s => s.codec_type === 'audio');
    const videoStream = streams.find(s => s.codec_type === 'video');

    if (!audioStream && !videoStream) {
      throw new ProcessingJobError(
        'NO_MEDIA_STREAMS',
        422,
        'Media container contains neither audio nor video streams'
      );
    }

    const durationSec = Number(probe.format?.duration ?? 0) || 0;
    if (durationSec > maxDurationSec) {
      throw new ProcessingJobError(
        'DURATION_LIMIT_EXCEEDED',
        413,
        `Media duration (${durationSec}s) exceeds maxDurationSec (${maxDurationSec}s)`
      );
    }

    if (
      videoStream &&
      ((videoStream.width ?? 0) > S2D_LIMITS.maxVideoWidth ||
        (videoStream.height ?? 0) > S2D_LIMITS.maxVideoHeight)
    ) {
      throw new ProcessingJobError(
        'RESOLUTION_LIMIT_EXCEEDED',
        413,
        'Video resolution exceeds 4096x4096 safety limit'
      );
    }

    const warnings: string[] = [];
    let audioExtracted = false;
    let transcriptStatus: 'ok' | 'unavailable' = 'unavailable';
    let transcriptReason: string | undefined;
    let transcriptSegments: TranscriptSegment[] = [];

    if (audioStream) {
      const wavPath = path.join(dir, 'audio-16k.wav');
      await execBinary(
        'ffmpeg',
        [
          '-nostdin',
          '-y',
          '-protocol_whitelist',
          'file,pipe',
          '-i',
          inputPath,
          '-vn',
          '-ac',
          '1',
          '-ar',
          '16000',
          '-c:a',
          'pcm_s16le',
          '-t',
          String(maxDurationSec),
          wavPath,
        ],
        { timeoutMs: 60000, signal: options.signal }
      );
      audioExtracted = true;

      if (options.asrRunner) {
        transcriptSegments = await options.asrRunner(wavPath, options.signal);
        transcriptStatus = 'ok';
      } else {
        const asr = await runWhisperCppAsr(wavPath, options.signal);
        transcriptStatus = asr.status;
        transcriptReason = asr.reason;
        transcriptSegments = asr.segments;
        if (asr.status === 'unavailable' && asr.reason) {
          warnings.push(asr.reason);
        }
      }
    }

    const frames: VideoFrameSummary[] = [];
    if (videoStream) {
      const framesDir = path.join(dir, 'frames');
      await fs.mkdir(framesDir, { recursive: true });
      const fps =
        options.targetFps ??
        (options.frameIntervalSec
          ? 1 / Math.max(options.frameIntervalSec, 0.25)
          : Math.max(1 / Math.max(durationSec / maxFrames, 1), 0.2));

      await execBinary(
        'ffmpeg',
        [
          '-nostdin',
          '-y',
          '-protocol_whitelist',
          'file,pipe',
          '-i',
          inputPath,
          '-vf',
          `fps=${fps.toFixed(3)},scale='min(${frameMaxWidth},iw)':-2`,
          '-frames:v',
          String(maxFrames),
          path.join(framesDir, 'frame-%04d.png'),
        ],
        { timeoutMs: 60000, signal: options.signal }
      );

      const frameFiles = (await fs.readdir(framesDir))
        .filter(f => /^frame-\d+\.png$/i.test(f))
        .sort();

      const canFrameOcr = Boolean(options.frameOcrRunner) || caps.tesseract;
      if (!canFrameOcr) {
        warnings.push('FRAME_OCR_UNAVAILABLE');
      }

      for (let i = 0; i < frameFiles.length; i += 1) {
        const frameBuf = await fs.readFile(path.join(framesDir, frameFiles[i]));
        const timestampSec = Number(((i * 1) / fps).toFixed(2));
        let ocrText: string | undefined;
        let ocrStatus: 'ok' | 'unavailable' = 'unavailable';

        if (options.frameOcrRunner) {
          ocrText = (
            await options.frameOcrRunner(frameBuf, options.signal)
          ).trim();
          ocrStatus = 'ok';
        } else if (caps.tesseract) {
          const ocrPath = path.join(dir, `frame-ocr-${i}.png`);
          await fs.writeFile(ocrPath, frameBuf);
          const res = await execBinary(
            'tesseract',
            [ocrPath, 'stdout', '--psm', '6'],
            { timeoutMs: 15000, signal: options.signal }
          ).catch(() => ({ stdout: '', stderr: '' }));
          ocrText = res.stdout.trim();
          ocrStatus = 'ok';
        }

        const w = videoStream.width;
        const h = videoStream.height;
        frames.push({
          index: i + 1,
          timestampSec,
          timestamp: formatTimestampSec(timestampSec),
          byteSize: frameBuf.length,
          ...(w ? { width: w } : {}),
          ...(h ? { height: h } : {}),
          ocrStatus,
          ...(ocrText ? { ocrText } : {}),
          visualSummary: `Sampled frame #${i + 1} (${w ?? '?'}x${h ?? '?'}, ${frameBuf.length} bytes)`,
          visualSummarySource: 'local-heuristic',
        });
      }
    }

    const timeline = alignTranscriptWithFrames(transcriptSegments, frames);
    const extractionStatus = warnings.length > 0 ? 'partial' : 'extracted';

    return {
      filename: validated.sanitizedFilename,
      kind: validated.kind,
      sha256: validated.sha256,
      extractionStatus,
      warnings,
      metadata: {
        durationSec,
        hasAudio: Boolean(audioStream),
        hasVideo: Boolean(videoStream),
        ...(videoStream?.width ? { width: videoStream.width } : {}),
        ...(videoStream?.height ? { height: videoStream.height } : {}),
        ...(probe.format?.format_name
          ? { formatName: probe.format.format_name }
          : {}),
      },
      audioExtracted,
      transcript: {
        status: transcriptStatus,
        ...(transcriptReason ? { reason: transcriptReason } : {}),
        fullText: transcriptSegments
          .map(s => s.text)
          .join(' ')
          .trim(),
        segments: transcriptSegments,
      },
      frames,
      timeline,
    };
  });
}
