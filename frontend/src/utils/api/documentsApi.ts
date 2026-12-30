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

import type {
  ApiResponse,
  DocumentChunk,
  DocumentDetail,
  DocumentSummary,
  EmbeddingModel,
  KnowledgeCollection,
  ProcessingCapabilities,
  ProcessingJobPayload,
  ProcessingJobRecord,
} from '@/types';
import { isDemoMode } from '@/utils/demoMode';
import { api, createDemoResponse } from './client';

export const documentsApi = {
  uploadDocument: (
    file: File,
    sessionId?: string
  ): Promise<ApiResponse<DocumentSummary>> => {
    if (isDemoMode()) {
      return createDemoResponse({
        id: 'demo-doc-' + Date.now(),
        filename: file.name,
        fileType: file.name.endsWith('.pdf')
          ? ('pdf' as const)
          : ('txt' as const),
        size: file.size,
        sessionId,
        uploadedAt: Date.now(),
      });
    }

    const formData = new FormData();
    formData.append('document', file);
    if (sessionId) {
      formData.append('sessionId', sessionId);
    }

    return api.post('/documents/upload', formData).then(res => res.data);
  },

  // Knowledge collections
  getCollections: (): Promise<ApiResponse<KnowledgeCollection[]>> => {
    if (isDemoMode()) return createDemoResponse([]);
    return api.get('/documents/collections').then(res => res.data);
  },

  createCollection: (name: string): Promise<ApiResponse<KnowledgeCollection>> =>
    api.post('/documents/collections', { name }).then(res => res.data),

  deleteCollection: (collectionId: string): Promise<ApiResponse> =>
    api.delete(`/documents/collections/${collectionId}`).then(res => res.data),

  setDocumentCollection: (
    documentId: string,
    collectionId: string | null
  ): Promise<ApiResponse> =>
    api
      .put(`/documents/${documentId}/collection`, { collectionId })
      .then(res => res.data),

  fetchWebpage: (
    url: string,
    sessionId?: string
  ): Promise<ApiResponse<DocumentSummary>> => {
    if (isDemoMode()) {
      return createDemoResponse({
        id: 'demo-doc-' + Date.now(),
        filename: 'demo-webpage.txt',
        fileType: 'txt' as const,
        size: 0,
        sessionId,
        uploadedAt: Date.now(),
      });
    }

    return api
      .post('/documents/fetch-url', { url, sessionId })
      .then(res => res.data);
  },

  getDocuments: (
    sessionId?: string
  ): Promise<ApiResponse<DocumentSummary[]>> => {
    if (isDemoMode()) {
      return createDemoResponse([]);
    }

    const url = sessionId ? `/documents/session/${sessionId}` : '/documents';
    return api.get(url).then(res => res.data);
  },

  getDocument: (documentId: string): Promise<ApiResponse<DocumentDetail>> => {
    if (isDemoMode()) {
      return createDemoResponse({
        id: documentId,
        filename: 'demo-document.pdf',
        fileType: 'pdf' as const,
        size: 1024,
        content: 'Demo document content...',
        uploadedAt: Date.now(),
      });
    }

    return api.get(`/documents/${documentId}`).then(res => res.data);
  },

  searchDocuments: (
    query: string,
    sessionId?: string,
    limit?: number
  ): Promise<ApiResponse<DocumentChunk[]>> => {
    if (isDemoMode()) {
      return createDemoResponse([]);
    }

    return api
      .post('/documents/search', { query, sessionId, limit })
      .then(res => res.data);
  },

  deleteDocument: (documentId: string): Promise<ApiResponse<void>> => {
    if (isDemoMode()) {
      return createDemoResponse(undefined);
    }

    return api.delete(`/documents/${documentId}`).then(res => res.data);
  },

  // Embedding management
  getEmbeddingStatus: (): Promise<
    ApiResponse<{
      available: boolean;
      model: string;
      chunksWithEmbeddings: number;
      totalChunks: number;
    }>
  > => {
    if (isDemoMode()) {
      return createDemoResponse({
        available: false,
        model: 'nomic-embed-text',
        chunksWithEmbeddings: 0,
        totalChunks: 0,
      });
    }

    return api.get('/documents/embeddings/status').then(res => res.data);
  },

  regenerateEmbeddings: (): Promise<
    ApiResponse<{
      documentsTotal: number;
      documentsRegenerated: number;
      documentsSkipped: number;
      chunksTotal: number;
      chunksEmbedded: number;
      model: string;
      version: string;
    }>
  > => {
    if (isDemoMode()) {
      return createDemoResponse({
        documentsTotal: 0,
        documentsRegenerated: 0,
        documentsSkipped: 0,
        chunksTotal: 0,
        chunksEmbedded: 0,
        model: 'nomic-embed-text',
        version: 'v1',
      });
    }

    return api.post('/documents/embeddings/regenerate').then(res => res.data);
  },

  // S2C / S2D async local document & media processing
  getProcessingCapabilities: (): Promise<
    ApiResponse<ProcessingCapabilities>
  > => {
    if (isDemoMode()) {
      return createDemoResponse({ document: {}, media: {} });
    }
    return api.get('/documents/processing/capabilities').then(res => res.data);
  },

  processDocument: (
    file: File,
    options?: {
      chunkSize?: number;
      chunkOverlap?: number;
      maxChunks?: number;
    }
  ): Promise<ApiResponse<ProcessingJobRecord<ProcessingJobPayload>>> => {
    const formData = new FormData();
    formData.append('document', file);
    if (options?.chunkSize) {
      formData.append('chunkSize', String(options.chunkSize));
    }
    if (options?.chunkOverlap !== undefined) {
      formData.append('chunkOverlap', String(options.chunkOverlap));
    }
    if (options?.maxChunks) {
      formData.append('maxChunks', String(options.maxChunks));
    }
    return api
      .post('/documents/processing/document', formData)
      .then(res => res.data);
  },

  processMedia: (
    file: File,
    options?: {
      maxDurationSec?: number;
      maxFrames?: number;
      frameMaxWidth?: number;
    }
  ): Promise<ApiResponse<ProcessingJobRecord<ProcessingJobPayload>>> => {
    const formData = new FormData();
    formData.append('media', file);
    if (options?.maxDurationSec) {
      formData.append('maxDurationSec', String(options.maxDurationSec));
    }
    if (options?.maxFrames) {
      formData.append('maxFrames', String(options.maxFrames));
    }
    if (options?.frameMaxWidth) {
      formData.append('frameMaxWidth', String(options.frameMaxWidth));
    }
    return api
      .post('/documents/processing/media', formData)
      .then(res => res.data);
  },

  getProcessingJob: (
    jobId: string
  ): Promise<ApiResponse<ProcessingJobRecord<ProcessingJobPayload>>> =>
    api
      .get(`/documents/processing/jobs/${encodeURIComponent(jobId)}`)
      .then(res => res.data),

  cancelProcessingJob: (
    jobId: string
  ): Promise<ApiResponse<ProcessingJobRecord<ProcessingJobPayload>>> =>
    api
      .post(`/documents/processing/jobs/${encodeURIComponent(jobId)}/cancel`)
      .then(res => res.data),
};

export const embeddingApi = {
  getModels: (): Promise<ApiResponse<EmbeddingModel[]>> => {
    if (isDemoMode()) {
      return createDemoResponse([
        {
          id: 'nomic-embed-text',
          name: 'nomic-embed-text',
          description: 'Ollama - Default embedding model',
          provider: 'ollama',
          dimensions: 0,
          isDetectedEmbedding: true,
        },
      ]);
    }

    return api.get('/embeddings/models').then(res => res.data);
  },
};
