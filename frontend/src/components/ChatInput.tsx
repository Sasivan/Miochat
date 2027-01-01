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

import React, { useState, useRef, useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ArrowUp,
  Square,
  Paperclip,
  ImageIcon,
  FileText,
  Globe,
  Braces,
  Loader2,
  Mic,
  AudioLines,
  BookOpen,
  Check,
  Columns2,
  X,
} from 'lucide-react';
import { Button } from '@/components/ui';
import { unlockTTSAudioPlayback } from '@/utils/ttsBatching';
import { CodeAwareTextarea } from './CodeAwareTextarea';
import { DocumentIndicator } from './DocumentIndicator';
import { StructuredOutput } from './StructuredOutput';
import { ContextMeter } from './ContextMeter';
import { useAppStore } from '@/store/appStore';
import { useChatStore } from '@/store/chatStore';
import { assistantDisplayName } from '@/utils/modelPresentation';
import PromptQueueList from '@/components/composer/PromptQueueList';
import ComposerCompareMenu from '@/components/composer/ComposerCompareMenu';
import {
  compareModelOptions,
  compareTargetsFromKeys,
  type CompareTarget,
} from '@/components/composer/compareTargets';
import { applyPromptQueueToChatStore } from '@/utils/promptQueue';
import { UPLOAD_ACCEPT_ATTRIBUTE } from '@/utils/documentUploadTypes';
import {
  personaApi,
  chatApi,
  documentsApi,
  ollamaApi,
  searchApi,
} from '@/utils/api';
import { useDictation } from '@/hooks/useDictation';
import {
  ComposerSuggestions,
  type ComposerSuggestionsHandle,
} from './composer/ComposerSuggestions';
import { ComposerAttachments } from './composer/ComposerAttachments';
import {
  MAX_COMPOSER_IMAGES,
  SUPPORTED_IMAGE_MIME_TYPES,
  collectFilesFromClipboard,
  collectFilesFromDrop,
  ensureAttachmentItems,
  processAttachmentFiles,
  type AttachmentValidationError,
  type ComposerAttachmentItem,
} from './composer/composerAttachments';
import {
  CapabilitiesPopover,
  type ExecutionBehavior,
} from './composer/CapabilitiesPopover';
import {
  UnifiedModeModelSelector,
  type ComposerExecutionMode,
  type DecisionConfig,
  type FusionConfig,
} from './composer/UnifiedModeModelSelector';
import {
  composerDragOverClass,
  composerSendButtonClass,
  composerSurfaceClass,
} from './composer/composerStyles';
import {
  DEFAULT_COMPOSER_TOOLS,
  composerToolsRequest,
  type ComposerToolsValue,
} from './composer/composerTools';
import { toast } from 'react-hot-toast';
import { cn } from '@/utils';
import { buildContextUsage, resolveContextBudget } from '@/utils/contextUsage';
import {
  Persona,
  KnowledgeCollection,
  ChatSession,
  DecisionQuestions,
  GenerationOptions,
  ThinkingPreference,
} from '@/types';
import { createLogger } from '@/utils/logger';
import {
  chatModelOptionKey,
  isChatModelSelectionAvailable,
  chatModelSelectionFromKey,
  chatModelSelectionFromSession,
  chatModelSelectionKey,
  chatModelSelectionKeyForModels,
  findChatModelForSelection,
  withUnavailableChatModel,
} from '@/utils/chatModelSelection';
import { DecisionQuestionsBar } from '@/components/decisions/DecisionQuestionsBar';

const logger = createLogger('components:chat-input');

const COMPACT_COMPOSER_WIDTH = 560;

export type { ComposerExecutionMode };

export interface ComposerExecutionMeta {
  mode: ComposerExecutionMode;
  allowExternalMedia: boolean;
  workspaceEnabled?: boolean;
  executionBehavior?: ExecutionBehavior;
  decisionConfig?: DecisionConfig;
  fusionConfig?: FusionConfig;
}

interface ChatInputProps {
  onSendMessage: (
    message: string,
    images?: string[],
    format?: string | Record<string, unknown>,
    webSearch?: boolean,
    tools?: boolean,
    toolSelection?: { builtinTools?: string[]; serverIds?: string[] },
    compareTargets?: CompareTarget[],
    executionMeta?: ComposerExecutionMeta
  ) => void;
  onStopGeneration: () => void;
  onCancelComparison?: (assistantMessageId: string) => void;
  onOpenVoiceMode?: () => void;
  disabled?: boolean;
  supervisorBusy?: boolean;
  workspaceEnabled?: boolean;
  workspaceOpen?: boolean;
  onToggleWorkspace?: () => void;
  onOpenWorkspaceDrawer?: () => void;
}

export const ChatInput: React.FC<ChatInputProps> = ({
  onSendMessage,
  onStopGeneration,
  onCancelComparison,
  onOpenVoiceMode,
  disabled = false,
  supervisorBusy = false,
  workspaceEnabled = false,
}) => {
  const { t } = useTranslation();
  const [message, setMessage] = useState('');
  const dictationBaseRef = useRef('');

  const [images, setImages] = useState<string[]>([]);
  const [attachmentMeta, setAttachmentMeta] = useState<
    ComposerAttachmentItem[]
  >([]);
  const [isDragOver, setIsDragOver] = useState(false);
  const [allowExternalMedia, setAllowExternalMedia] = useState(false);
  const [executionMode, setExecutionMode] =
    useState<ComposerExecutionMode>('auto');
  const [executionBehavior, setExecutionBehavior] =
    useState<ExecutionBehavior>('ask');
  const [decisionConfig, setDecisionConfig] = useState<DecisionConfig>({});
  const [fusionConfig, setFusionConfig] = useState<FusionConfig>({});
  const [format, setFormat] = useState<string | Record<string, unknown> | null>(
    null
  );
  const [showStructuredOutput, setShowStructuredOutput] = useState(false);
  const [attachMenuOpen, setAttachMenuOpen] = useState(false);
  const [webSearchAvailable, setWebSearchAvailable] = useState(false);
  const [webSearchActive, setWebSearchActive] = useState(false);
  const [compareKeys, setCompareKeys] = useState<string[]>([]);
  const [compareMenuOpen, setCompareMenuOpen] = useState(false);
  const pendingComparisons = useChatStore(state => state.pendingComparisons);
  const modelMetadata = useChatStore(state => state.modelMetadata);
  const [composerTools, setComposerTools] = useState<ComposerToolsValue>(
    DEFAULT_COMPOSER_TOOLS
  );
  const isPrivateSession = useChatStore(
    state => state.currentSession?.isPrivate === true
  );

  useEffect(() => {
    let cancelled = false;
    searchApi
      .getConfig()
      .then(response => {
        if (!cancelled && response.success && response.data) {
          setWebSearchAvailable(response.data.allowed);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const [webpageUrl, setWebpageUrl] = useState<string | null>(null);
  const [knowledgeMenuOpen, setKnowledgeMenuOpen] = useState(false);
  const [collections, setCollections] = useState<KnowledgeCollection[]>([]);
  const [attachingWebpage, setAttachingWebpage] = useState(false);
  const [uploadingDocument, setUploadingDocument] = useState(false);
  const [loadedPersona, setLoadedPersona] = useState<Persona | null>(null);
  const attachMenuRef = useRef<HTMLDivElement>(null);
  const documentInputRef = useRef<HTMLInputElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const composerRef = useRef<HTMLDivElement>(null);
  const [compact, setCompact] = useState(false);

  useEffect(() => {
    const node = composerRef.current;
    if (!node) return undefined;
    const observer = new ResizeObserver(entries => {
      const width = entries[0]?.contentRect.width ?? node.clientWidth;
      setCompact(width < COMPACT_COMPOSER_WIDTH);
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const { isGenerating } = useAppStore();
  const globalGenerationOptions = useAppStore(
    state => state.preferences.generationOptions
  );
  const { currentSession, models } = useChatStore();
  const currentPersona =
    loadedPersona && loadedPersona.id === currentSession?.personaId
      ? loadedPersona
      : null;
  const pinnedModelOptions = useAppStore(state =>
    currentSession?.model
      ? state.preferences.modelGenerationOptions?.[currentSession.model]
      : undefined
  );
  const currentSessionId = currentSession?.id;

  // Reset per-session composer ephemeral state when switching sessions
  const [trackedSessionId, setTrackedSessionId] = useState(currentSessionId);
  if (trackedSessionId !== currentSessionId) {
    setTrackedSessionId(currentSessionId);
    setCompareKeys([]);
    setCompareMenuOpen(false);
    setExecutionBehavior(
      currentSession?.settings?.executionBehavior ??
        (currentSession?.settings?.workEnabled ? 'agent' : 'ask')
    );
    setDecisionConfig(currentSession?.settings?.decisionConfig ?? {});
    setFusionConfig(currentSession?.settings?.fusionConfig ?? {});
  }

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const suggestionsRef = useRef<ComposerSuggestionsHandle>(null);
  const sessionSelection = useMemo(
    () =>
      chatModelSelectionFromSession({
        model: currentSession?.model ?? '',
        personaId: currentSession?.personaId,
        providerType: currentSession?.providerType,
        providerId: currentSession?.providerId,
      }),
    [
      currentSession?.model,
      currentSession?.personaId,
      currentSession?.providerId,
      currentSession?.providerType,
    ]
  );
  const selectorModels = useMemo(
    () => withUnavailableChatModel(models, sessionSelection),
    [models, sessionSelection]
  );
  const sessionModelKey = sessionSelection.model
    ? chatModelSelectionKeyForModels(selectorModels, sessionSelection)
    : '';
  const sessionModelAvailable = isChatModelSelectionAvailable(
    models,
    sessionSelection
  );
  const isDecisionModel =
    findChatModelForSelection(models, sessionSelection)?.isDecision === true;
  const webSearchOffered = webSearchAvailable && !isDecisionModel;

  // Close the attach menu on outside clicks or Escape.
  useEffect(() => {
    if (!attachMenuOpen) return;
    const handleClickOutside = (event: MouseEvent) => {
      if (
        attachMenuRef.current &&
        !attachMenuRef.current.contains(event.target as Node)
      ) {
        setAttachMenuOpen(false);
        setWebpageUrl(null);
        setKnowledgeMenuOpen(false);
      }
    };
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      setAttachMenuOpen(false);
      setWebpageUrl(null);
      setKnowledgeMenuOpen(false);
      attachMenuRef.current?.querySelector<HTMLElement>('button')?.focus();
    };
    window.addEventListener('mousedown', handleClickOutside);
    window.addEventListener('keydown', handleEscape);
    return () => {
      window.removeEventListener('mousedown', handleClickOutside);
      window.removeEventListener('keydown', handleEscape);
    };
  }, [attachMenuOpen]);

  const closeAttachMenu = () => {
    setAttachMenuOpen(false);
    setWebpageUrl(null);
    setKnowledgeMenuOpen(false);
  };

  useEffect(() => {
    if (!knowledgeMenuOpen) return;
    let cancelled = false;
    documentsApi
      .getCollections()
      .then(response => {
        if (!cancelled && response.success && response.data) {
          setCollections(response.data);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [knowledgeMenuOpen]);

  const activeThinking = currentSession?.settings?.generationOptions?.think;
  const inheritedThinking =
    pinnedModelOptions?.think ?? globalGenerationOptions?.think ?? null;

  const activeModelEntry = useMemo(
    () => models.find(model => model.name === currentSession?.model),
    [models, currentSession?.model]
  );

  const [modelDefaults, setModelDefaults] = useState<{
    model: string;
    supportsThinking?: boolean;
    options: Partial<GenerationOptions>;
    trainedContextLength?: number;
    contextCapped?: boolean;
  } | null>(null);

  useEffect(() => {
    const model = currentSession?.model;
    if (
      !model ||
      models.length === 0 ||
      !activeModelEntry ||
      activeModelEntry.isPlugin ||
      activeModelEntry.isAgent
    ) {
      return;
    }
    let cancelled = false;
    void ollamaApi
      .getModelDefaults(model)
      .then(response => {
        if (cancelled || !response.success || !response.data) return;
        setModelDefaults({
          model,
          supportsThinking: response.data.supportsThinking,
          options: response.data.options ?? {},
          trainedContextLength: response.data.trainedContextLength,
          contextCapped: response.data.contextCapped,
        });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [activeModelEntry, currentSession?.model, models.length]);

  const activeModelDefaults =
    modelDefaults?.model === currentSession?.model ? modelDefaults : null;
  const ollamaThinkingSupported = activeModelDefaults?.supportsThinking;

  const thinkingAvailable = Boolean(
    currentSession &&
    !isDecisionModel &&
    !activeModelEntry?.isAgent &&
    (activeModelEntry?.isPlugin
      ? activeModelEntry.reasoningSupport !== false
      : ollamaThinkingSupported !== false)
  );

  const contextBudget = resolveContextBudget({
    model: activeModelEntry,
    sessionOptions: currentSession?.settings?.generationOptions,
    pinnedOptions: pinnedModelOptions,
    modelDefaults: activeModelDefaults?.options,
    globalOptions: globalGenerationOptions,
  });
  const contextWindowMessages = useChatStore(
    state => state.contextWindowMessages
  );
  const contextUsage = useMemo(
    () =>
      buildContextUsage({
        messages: currentSession?.messages ?? [],
        budget: contextBudget,
        systemPrompt: currentPersona?.parameters?.system_prompt,
        windowMessages: contextWindowMessages,
      }),
    [
      contextBudget,
      contextWindowMessages,
      currentPersona,
      currentSession?.messages,
    ]
  );

  const attachmentItems = useMemo(
    () => ensureAttachmentItems(images, attachmentMeta),
    [attachmentMeta, images]
  );

  const restoreSessionSetting = <
    K extends keyof NonNullable<ChatSession['settings']>,
  >(
    sessionId: string,
    key: K,
    value: NonNullable<ChatSession['settings']>[K]
  ) => {
    const revert = (settings: ChatSession['settings']) => ({
      ...settings,
      [key]: value,
    });
    useChatStore.setState(state => ({
      currentSession:
        state.currentSession?.id === sessionId
          ? {
              ...state.currentSession,
              settings: revert(state.currentSession.settings),
            }
          : state.currentSession,
      sessions: state.sessions.map(session =>
        session.id === sessionId
          ? { ...session, settings: revert(session.settings) }
          : session
      ),
    }));
  };

  const persistSessionSettingsPatch = async (
    patch: Partial<NonNullable<ChatSession['settings']>>
  ) => {
    if (!currentSession) return;
    const settings = { ...currentSession.settings, ...patch };
    useChatStore.setState(state => ({
      currentSession:
        state.currentSession?.id === currentSession.id
          ? { ...state.currentSession, settings }
          : state.currentSession,
      sessions: state.sessions.map(session =>
        session.id === currentSession.id ? { ...session, settings } : session
      ),
    }));
    if (currentSession.isPrivate) return;
    try {
      await chatApi.updateSession(currentSession.id, {
        settings,
      } as Partial<ChatSession>);
    } catch (error) {
      logger.error('Failed to persist session settings patch:', error);
    }
  };

  const saveDecisionQuestions = async (
    questions: DecisionQuestions | undefined
  ) => {
    if (!currentSession) return;
    const previous = currentSession.settings?.decisionQuestions;
    const settings: NonNullable<ChatSession['settings']> = {
      ...currentSession.settings,
    };
    if (questions) settings.decisionQuestions = questions;
    else delete settings.decisionQuestions;

    useChatStore.setState(state => ({
      currentSession:
        state.currentSession?.id === currentSession.id
          ? { ...state.currentSession, settings }
          : state.currentSession,
      sessions: state.sessions.map(session =>
        session.id === currentSession.id ? { ...session, settings } : session
      ),
    }));

    if (currentSession.isPrivate) return;
    try {
      const response = await chatApi.updateSession(currentSession.id, {
        settings,
      } as Partial<ChatSession>);
      if (!response.success) throw new Error(response.error);
      toast.success(t('chat.decision.saved'));
    } catch (error) {
      logger.error('Failed to save the decision questions:', error);
      restoreSessionSetting(currentSession.id, 'decisionQuestions', previous);
      toast.error(t('chat.decision.saveFailed'));
    }
  };

  const applyThinking = async (think: ThinkingPreference | null) => {
    if (!currentSession) return;
    const generationOptions = {
      ...(currentSession.settings?.generationOptions ?? {}),
    };
    if (think === null) delete generationOptions.think;
    else generationOptions.think = think;

    const settings = {
      ...currentSession.settings,
      generationOptions,
    };

    useChatStore.setState(state => ({
      currentSession:
        state.currentSession?.id === currentSession.id
          ? { ...state.currentSession, settings }
          : state.currentSession,
      sessions: state.sessions.map(session =>
        session.id === currentSession.id ? { ...session, settings } : session
      ),
    }));

    if (currentSession.isPrivate) return;
    try {
      await chatApi.updateSession(currentSession.id, {
        settings,
      } as Partial<ChatSession>);
    } catch (error) {
      logger.error('Failed to update the thinking setting:', error);
      restoreSessionSetting(
        currentSession.id,
        'generationOptions',
        currentSession.settings?.generationOptions
      );
      toast.error(t('chat.input.thinkingUpdateFailed'));
    }
  };

  const handleExecutionBehaviorChange = (next: ExecutionBehavior) => {
    setExecutionBehavior(next);
    if (next === 'ask') {
      setComposerTools({ ...composerTools, enabled: false });
    } else {
      setComposerTools({ ...composerTools, enabled: true });
    }
    void persistSessionSettingsPatch({
      executionBehavior: next,
      workEnabled: next === 'agent',
    });
  };

  const handleDecisionConfigChange = (next: DecisionConfig) => {
    setDecisionConfig(next);
    void persistSessionSettingsPatch({
      decisionConfig: next,
      ...(next.useWorkspace !== undefined
        ? { workEnabled: next.useWorkspace }
        : {}),
    });
  };

  const handleFusionConfigChange = (next: FusionConfig) => {
    setFusionConfig(next);
    void persistSessionSettingsPatch({ fusionConfig: next });
  };

  const attachedCollectionIds =
    currentSession?.settings?.knowledgeCollectionIds ?? [];

  const toggleCollection = async (collectionId: string) => {
    if (!currentSession) return;
    const next = attachedCollectionIds.includes(collectionId)
      ? attachedCollectionIds.filter(id => id !== collectionId)
      : [...attachedCollectionIds, collectionId];
    const settings = {
      ...currentSession.settings,
      knowledgeCollectionIds: next.length > 0 ? next : undefined,
    };

    useChatStore.setState(state => ({
      currentSession:
        state.currentSession?.id === currentSession.id
          ? { ...state.currentSession, settings }
          : state.currentSession,
      sessions: state.sessions.map(session =>
        session.id === currentSession.id ? { ...session, settings } : session
      ),
    }));

    if (currentSession.isPrivate) return;
    try {
      await chatApi.updateSession(currentSession.id, {
        settings,
      } as Partial<ChatSession>);
    } catch (error) {
      logger.error('Failed to update knowledge collections:', error);
      restoreSessionSetting(
        currentSession.id,
        'knowledgeCollectionIds',
        currentSession.settings?.knowledgeCollectionIds
      );
      toast.error(t('chat.input.menu.attachFailed'));
    }
  };

  const dictation = useDictation({
    onStart: () => {
      dictationBaseRef.current = message;
    },
    onText: text => {
      const base = dictationBaseRef.current;
      setMessage(base ? `${base} ${text}` : text);
    },
    ownerKey: currentSessionId,
  });
  const speechStarting = dictation.phase === 'starting';
  const listening = dictation.phase === 'recording';
  const transcribing = dictation.phase === 'transcribing';
  const speechSupported = dictation.supported;
  const providerSttModel = dictation.providerModel;

  const showAttachmentErrors = (errors: AttachmentValidationError[]) => {
    for (const err of errors) {
      if (err.code === 'max_count') {
        toast.error(
          t('chat.composer.attachmentMaxCount', { count: err.maxCount ?? 10 })
        );
      } else if (err.code === 'too_large') {
        toast.error(
          t('chat.composer.attachmentTooLarge', { name: err.fileName })
        );
      } else if (err.code === 'unsupported_type') {
        toast.error(
          t('chat.composer.attachmentUnsupported', { name: err.fileName })
        );
      } else {
        toast.error(
          t('chat.composer.attachmentReadFailed', { name: err.fileName })
        );
      }
    }
  };

  const uploadDocumentFile = async (file: File) => {
    setUploadingDocument(true);
    try {
      const response = await documentsApi.uploadDocument(
        file,
        currentSession?.id
      );
      if (response.success) {
        toast.success(t('chat.input.menu.documentAttached'));
        window.dispatchEvent(new Event('libre:documents-updated'));
      } else {
        toast.error(response.error || t('chat.input.menu.attachFailed'));
      }
    } catch (error) {
      logger.error('Document upload failed:', error);
      toast.error(t('chat.input.menu.attachFailed'));
    } finally {
      setUploadingDocument(false);
    }
  };

  const ingestFiles = async (files: File[]) => {
    if (files.length === 0 || disabled) return;
    const result = await processAttachmentFiles(files, {
      currentCount: images.length,
      maxImages: MAX_COMPOSER_IMAGES,
    });
    if (result.items.length > 0) {
      setImages(prev => [...prev, ...result.items.map(item => item.dataUrl)]);
      setAttachmentMeta(prev => [...prev, ...result.items]);
    }
    for (const docFile of result.documentFiles) {
      void uploadDocumentFile(docFile);
    }
    if (result.errors.length > 0) {
      showAttachmentErrors(result.errors);
    }
  };

  const handlePaste = (event: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const files = collectFilesFromClipboard(event.clipboardData);
    if (files.length === 0) return;
    event.preventDefault();
    void ingestFiles(files);
  };

  const handleDragOver = (event: React.DragEvent<HTMLDivElement>) => {
    if (disabled) return;
    if (event.dataTransfer.types.includes('Files')) {
      event.preventDefault();
      if (!isDragOver) setIsDragOver(true);
    }
  };

  const handleDragLeave = (event: React.DragEvent<HTMLDivElement>) => {
    if (event.currentTarget.contains(event.relatedTarget as Node | null)) {
      return;
    }
    setIsDragOver(false);
  };

  const handleDrop = (event: React.DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setIsDragOver(false);
    if (disabled) return;
    const files = collectFilesFromDrop(event.dataTransfer);
    void ingestFiles(files);
  };

  const handleImageFilesSelected = async (
    event: React.ChangeEvent<HTMLInputElement>
  ) => {
    const files = event.target.files ? Array.from(event.target.files) : [];
    event.target.value = '';
    closeAttachMenu();
    await ingestFiles(files);
  };

  const handleDocumentSelected = async (
    event: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    closeAttachMenu();
    await uploadDocumentFile(file);
  };

  const handleRemoveAttachment = (index: number) => {
    setImages(prev => {
      const next = prev.filter((_, i) => i !== index);
      if (next.length === 0) setAllowExternalMedia(false);
      return next;
    });
    setAttachmentMeta(prev => prev.filter((_, i) => i !== index));
  };

  const handleAttachWebpage = async () => {
    const url = webpageUrl?.trim();
    if (!url || attachingWebpage) return;
    setAttachingWebpage(true);
    try {
      const response = await documentsApi.fetchWebpage(url, currentSession?.id);
      if (response.success) {
        toast.success(t('chat.input.menu.webpageAttached'));
        window.dispatchEvent(new Event('libre:documents-updated'));
        closeAttachMenu();
      } else {
        toast.error(response.error || t('chat.input.menu.attachFailed'));
      }
    } catch (error) {
      const detail =
        (error as { response?: { data?: { error?: string } } })?.response?.data
          ?.error || t('chat.input.menu.attachFailed');
      logger.error('Webpage attach failed:', error);
      toast.error(detail);
    } finally {
      setAttachingWebpage(false);
    }
  };

  const enqueueWhileGenerating = async (content: string) => {
    if (!currentSessionId || isPrivateSession) return;
    try {
      const response = await chatApi.enqueuePrompt(currentSessionId, content);
      if (response.success && response.data) {
        applyPromptQueueToChatStore(currentSessionId, response.data.queue);
        setMessage('');
      } else {
        toast.error(response.error || t('chat.queue.enqueueFailed'));
      }
    } catch (error) {
      const detail =
        (error as { response?: { data?: { error?: string } } })?.response?.data
          ?.error || t('chat.queue.enqueueFailed');
      logger.error('Failed to queue the prompt:', error);
      toast.error(detail);
    }
  };

  const isDirectLocalOllama =
    executionMode === 'direct' &&
    !activeModelEntry?.isPlugin &&
    currentSession?.providerType !== 'plugin';
  const requiresExternalConsent = images.length > 0 && !isDirectLocalOllama;
  const isSupervisorMode =
    executionMode === 'decision' || executionMode === 'fusion';
  const targetProviderLabel =
    executionMode === 'direct'
      ? currentSession?.providerId ||
        activeModelEntry?.name ||
        t('chat.modes.direct')
      : t(`chat.modes.${executionMode}`);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();

    if (!message.trim()) return;
    if (isGenerating || supervisorBusy) {
      if (
        !supervisorBusy &&
        !isSupervisorMode &&
        images.length === 0 &&
        !isPrivateSession &&
        currentSessionId
      ) {
        void enqueueWhileGenerating(message.trim());
      }
      return;
    }
    if (executionMode === 'direct' && !sessionModelAvailable) {
      toast.error(t('chat.model.selectBeforeSending'));
      return;
    }
    if (executionMode === 'auto' && models.length === 0) {
      toast.error(t('chat.model.selectBeforeSending'));
      return;
    }
    if (requiresExternalConsent && !allowExternalMedia) {
      toast.error(t('chat.input.externalMediaConsentRequired'));
      return;
    }

    const effectiveTools =
      isPrivateSession || isDecisionModel || isSupervisorMode
        ? {}
        : executionBehavior === 'ask' && !composerTools.enabled
          ? {}
          : composerToolsRequest({
              ...composerTools,
              enabled:
                executionBehavior === 'agent' ||
                executionBehavior === 'manual' ||
                composerTools.enabled,
            });
    const compareTargets =
      isPrivateSession || isDecisionModel || isSupervisorMode
        ? []
        : compareTargetsFromKeys(models, compareKeys);
    const effectiveWorkspace =
      executionBehavior === 'agent' ||
      Boolean(workspaceEnabled) ||
      (executionMode === 'decision' && Boolean(decisionConfig.useWorkspace));

    onSendMessage(
      message.trim(),
      images.length > 0 ? images : undefined,
      isDecisionModel || isSupervisorMode ? undefined : format || undefined,
      !isSupervisorMode && webSearchOffered && webSearchActive
        ? true
        : undefined,
      effectiveTools.tools,
      effectiveTools.toolSelection,
      compareTargets.length > 0 ? compareTargets : undefined,
      {
        mode: executionMode,
        allowExternalMedia,
        workspaceEnabled: effectiveWorkspace,
        executionBehavior,
        decisionConfig,
        fusionConfig,
      }
    );
    setMessage('');
    setImages([]);
    setAttachmentMeta([]);
    setAllowExternalMedia(false);
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return;
    if (suggestionsRef.current?.handleKeyDown(e)) return;
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSubmit(e);
    }
  };

  useEffect(() => {
    const textarea = textareaRef.current;
    if (textarea) {
      textarea.style.height = 'auto';
      textarea.style.height = message
        ? `${Math.min(textarea.scrollHeight, 180)}px`
        : '';
    }
  }, [message]);

  useEffect(() => {
    const sessionId = currentSession?.id;
    const personaId = currentSession?.personaId;
    if (!sessionId || !personaId) return undefined;
    let cancelled = false;
    const clearReference = () => {
      const { currentSession: latest, setCurrentSession } =
        useChatStore.getState();
      if (latest?.id !== sessionId) return;
      setCurrentSession({ ...latest, personaId: undefined });
    };
    const loadCurrentPersona = async () => {
      try {
        const response = await personaApi.getPersona(personaId);
        if (cancelled) return;
        if (response.success && response.data) {
          setLoadedPersona(response.data);
        } else {
          clearReference();
        }
      } catch (error) {
        if (cancelled) return;
        logger.error('Failed to load current persona:', error);
        clearReference();
      }
    };
    void loadCurrentPersona();
    return () => {
      cancelled = true;
    };
  }, [currentSession?.id, currentSession?.personaId]);

  const handleSelectModelKey = async (optionKey: string) => {
    const selection = chatModelSelectionFromKey(selectorModels, optionKey);
    if (!selection || !currentSession) return;
    try {
      if (selection.model.startsWith('persona:')) {
        const personaId = selection.model.slice('persona:'.length);
        const personaResponse = await personaApi.getPersona(personaId);
        if (!personaResponse.success || !personaResponse.data) {
          toast.error(t('chat.persona.loadFailed'));
          return;
        }
        const response = await chatApi.updateSession(currentSession.id, {
          personaId,
          model: selection.model,
          providerType: 'ollama',
          providerId: null,
        });
        if (response.success && response.data) {
          const { sessions } = useChatStore.getState();
          useChatStore.setState({
            sessions: sessions.map(s =>
              s.id === currentSession.id ? response.data! : s
            ),
            currentSession: response.data,
          });
          toast.success(t('chat.persona.applied'));
        }
      } else {
        const response = await chatApi.updateSession(currentSession.id, {
          model: selection.model,
          providerType: selection.providerType,
          providerId:
            selection.providerType === 'plugin' ||
            selection.providerType === 'agent'
              ? selection.providerId || null
              : null,
          personaId: null,
        });
        if (response.success && response.data) {
          const { sessions } = useChatStore.getState();
          useChatStore.setState({
            sessions: sessions.map(s =>
              s.id === currentSession.id ? response.data! : s
            ),
            currentSession: response.data,
          });
          toast.success(t('chat.model.updated'));
        }
      }
    } catch (error) {
      logger.error('Failed to update session:', error);
      toast.error(t('chat.toasts.updateFailed'));
    }
  };

  const hasAdvancedFeatures = images.length > 0 || format !== null;
  const assistantName =
    currentPersona?.name ||
    assistantDisplayName(
      selectorModels.find(
        model => chatModelOptionKey(model) === sessionModelKey
      ),
      modelMetadata
    );
  const compareCurrentKey = currentSession
    ? chatModelSelectionKey(chatModelSelectionFromSession(currentSession))
    : '';
  const compareAvailable =
    !isPrivateSession &&
    !isDecisionModel &&
    Boolean(currentSession) &&
    compareModelOptions(models, compareCurrentKey).length > 0;
  const micLabel =
    transcribing || speechStarting
      ? t('common.cancel')
      : listening
        ? t('chat.input.voiceStop')
        : providerSttModel
          ? t('chat.input.providerTranscriptionDisclosure', {
              provider: providerSttModel.plugin,
            })
          : t('chat.input.voiceInput');

  return (
    <div className='pointer-events-none'>
      <div
        ref={composerRef}
        className='pointer-events-auto mx-auto w-full max-w-3xl px-4 sm:px-6 md:px-8 wide:max-w-none wide:md:px-12'
      >
        {/* Optional Structured Output panel (only opened explicitly from attach menu) */}
        {showStructuredOutput && !isDecisionModel && (
          <div className='mb-2 rounded-2xl border border-line bg-surface/95 p-3 shadow-lg backdrop-blur-xl dark:border-white/10 dark:bg-dark-100/95'>
            <div className='mb-2 flex items-center justify-between'>
              <span className='text-xs font-medium text-ink'>
                {t('chat.input.menu.structuredOutput')}
              </span>
              <button
                type='button'
                onClick={() => setShowStructuredOutput(false)}
                aria-label={t('common.close')}
                className='rounded-full p-1 text-ink-subtle hover:bg-interactive-hover hover:text-ink'
              >
                <X className='h-3.5 w-3.5' />
              </button>
            </div>
            <StructuredOutput format={format} onFormatChange={setFormat} />
          </div>
        )}

        {/* External Media Consent Banner */}
        {requiresExternalConsent && (
          <label
            data-testid='external-media-consent'
            className='mb-2 flex cursor-pointer items-start gap-2 rounded-xl border border-amber-500/35 bg-amber-50/75 px-3 py-2 text-[11px] text-amber-900 dark:bg-amber-950/35 dark:text-amber-200'
          >
            <input
              type='checkbox'
              checked={allowExternalMedia}
              onChange={e => setAllowExternalMedia(e.target.checked)}
              className='mt-0.5 rounded border-amber-500/50 text-primary-600 focus:ring-primary-500'
            />
            <span>
              {t('chat.input.externalMediaConsent', {
                target: targetProviderLabel,
              })}
            </span>
          </label>
        )}

        <div className='pb-2.5 pt-1 sm:pb-3'>
          {currentSessionId &&
            !isPrivateSession &&
            (currentSession?.settings?.promptQueue?.length ?? 0) > 0 && (
              <PromptQueueList
                sessionId={currentSessionId}
                queue={currentSession!.settings!.promptQueue!}
              />
            )}

          {currentSessionId &&
            pendingComparisons.some(
              entry => entry.sessionId === currentSessionId
            ) && (
              <div
                className='mx-auto mb-1.5 flex w-full max-w-3xl flex-wrap gap-1.5 px-1 wide:max-w-none'
                data-testid='pending-comparisons'
              >
                {pendingComparisons
                  .filter(entry => entry.sessionId === currentSessionId)
                  .map(entry => (
                    <span
                      key={entry.assistantMessageId}
                      className='flex items-center gap-1.5 rounded-full border border-line bg-surface-subtle px-2.5 py-1 text-[11px] text-ink-muted'
                      data-testid='pending-comparison'
                    >
                      <Loader2 className='h-3 w-3 animate-spin' />
                      <span dir='ltr' className='max-w-[160px] truncate'>
                        {entry.model}
                      </span>
                      {onCancelComparison && (
                        <button
                          type='button'
                          onClick={() =>
                            onCancelComparison(entry.assistantMessageId)
                          }
                          className='rounded-full p-0.5 text-ink-subtle hover:text-red-500'
                          aria-label={t('common.cancel')}
                        >
                          <X className='h-3 w-3' aria-hidden='true' />
                        </button>
                      )}
                    </span>
                  ))}
              </div>
            )}

          {isDecisionModel && currentSession && (
            <DecisionQuestionsBar
              questions={currentSession.settings?.decisionQuestions}
              onSave={saveDecisionQuestions}
              disabled={disabled}
            />
          )}

          <form onSubmit={handleSubmit}>
            <div
              data-composer-box=''
              onDragOver={handleDragOver}
              onDragLeave={handleDragLeave}
              onDrop={handleDrop}
              className={cn(
                composerSurfaceClass,
                isDragOver && composerDragOverClass
              )}
            >
              {/* Attachments row positioned ABOVE the message input */}
              <ComposerAttachments
                items={attachmentItems}
                onRemove={handleRemoveAttachment}
                disabled={disabled}
              />

              <ComposerSuggestions
                ref={suggestionsRef}
                message={message}
                disabled={disabled}
                onApply={next => {
                  setMessage(next);
                  textareaRef.current?.focus();
                }}
              />

              <CodeAwareTextarea
                ref={textareaRef}
                value={message}
                onChange={(e: React.ChangeEvent<HTMLTextAreaElement>) =>
                  setMessage(e.target.value)
                }
                onKeyDown={handleKeyDown}
                onPaste={handlePaste}
                placeholder={t('chat.input.placeholder')}
                aria-label={t('chat.input.placeholder')}
                disabled={disabled}
                className='m-0! block w-full min-h-8 max-h-[160px] resize-none rounded-none! border-0! bg-transparent! px-1.5! pt-1! pb-1.5! shadow-none! scrollbar-thin scrollbar-thumb-gray-300 placeholder:text-ink-subtle focus:border-0! focus:bg-transparent! focus:shadow-none! focus:ring-0! dark:scrollbar-thumb-dark-400 text-[0.9rem] leading-relaxed touch-manipulation'
                rows={1}
              />

              {/* Compact Bottom Toolbar: [Attach] ... [Capabilities] [Mode/Model] [Send] */}
              <div className='flex items-center gap-1'>
                {/* [Attach] */}
                <div ref={attachMenuRef} className='relative shrink-0'>
                  <button
                    type='button'
                    data-testid='composer-attach-button'
                    onClick={() => {
                      setAttachMenuOpen(open => !open);
                      setWebpageUrl(null);
                      setKnowledgeMenuOpen(false);
                    }}
                    className={cn(
                      'relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-ink-muted transition-colors duration-150 hover:bg-interactive-hover hover:text-ink focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-primary-500/40 touch-manipulation',
                      (attachMenuOpen || hasAdvancedFeatures) &&
                        'text-primary-600 dark:text-primary-400'
                    )}
                    title={t('chat.input.attachments')}
                    aria-label={t('chat.input.attachments')}
                    aria-expanded={attachMenuOpen}
                  >
                    {uploadingDocument || attachingWebpage ? (
                      <Loader2 className='h-4 w-4 animate-spin' />
                    ) : (
                      <Paperclip className='h-4 w-4' aria-hidden='true' />
                    )}
                    {hasAdvancedFeatures && (
                      <span
                        aria-hidden='true'
                        className='absolute top-1 inset-e-1 h-1.5 w-1.5 rounded-full bg-primary-500 dark:bg-primary-400'
                      />
                    )}
                  </button>

                  {attachMenuOpen && (
                    <div className='absolute bottom-full inset-s-0 z-30 mb-2 w-64 rounded-2xl border border-line bg-surface/98 p-1.5 shadow-xl backdrop-blur-xl dark:border-white/12 dark:bg-dark-100/98'>
                      {knowledgeMenuOpen ? (
                        <div className='p-1'>
                          <p className='mb-1 px-1.5 text-[11px] font-medium text-ink-muted'>
                            {t('chat.input.menu.attachKnowledge')}
                          </p>
                          {collections.length === 0 ? (
                            <p className='px-1.5 pb-1 text-[12px] text-ink-subtle'>
                              {t('chat.input.menu.noCollections')}
                            </p>
                          ) : (
                            collections.map(collection => {
                              const attached = attachedCollectionIds.includes(
                                collection.id
                              );
                              return (
                                <button
                                  key={collection.id}
                                  type='button'
                                  onClick={() =>
                                    void toggleCollection(collection.id)
                                  }
                                  className={cn(
                                    'flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-start text-[12.5px] text-ink hover:bg-interactive-hover',
                                    attached &&
                                      'text-primary-600 dark:text-primary-400'
                                  )}
                                  aria-pressed={attached}
                                >
                                  <span className='flex min-w-0 items-center gap-2'>
                                    <BookOpen className='h-3.5 w-3.5 shrink-0' />
                                    <span className='truncate'>
                                      {collection.name}
                                    </span>
                                  </span>
                                  {attached && (
                                    <Check className='h-3.5 w-3.5 shrink-0' />
                                  )}
                                </button>
                              );
                            })
                          )}
                          <button
                            type='button'
                            onClick={() => setKnowledgeMenuOpen(false)}
                            className='mt-1 w-full rounded-lg border-t border-line px-2.5 py-1.5 text-start text-xs text-ink-muted hover:bg-interactive-hover'
                          >
                            {t('common.back')}
                          </button>
                        </div>
                      ) : webpageUrl !== null ? (
                        <div className='p-1.5'>
                          <label
                            htmlFor='chat-attach-webpage-url'
                            className='mb-1.5 block text-[11px] font-medium text-ink-muted'
                          >
                            {t('chat.input.menu.attachWebpage')}
                          </label>
                          <input
                            id='chat-attach-webpage-url'
                            type='url'
                            value={webpageUrl}
                            onChange={event =>
                              setWebpageUrl(event.target.value)
                            }
                            onKeyDown={event => {
                              if (event.key === 'Enter') {
                                event.preventDefault();
                                void handleAttachWebpage();
                              } else if (event.key === 'Escape') {
                                setWebpageUrl(null);
                              }
                            }}
                            placeholder='https://…'
                            autoFocus
                            dir='ltr'
                            className='w-full rounded-lg border border-line bg-surface-subtle px-2.5 py-1.5 text-[12.5px] text-ink placeholder:text-ink-subtle focus:border-primary-500 focus:outline-hidden'
                          />
                          <div className='mt-2 flex justify-end gap-1.5'>
                            <Button
                              type='button'
                              variant='ghost'
                              size='sm'
                              onClick={() => setWebpageUrl(null)}
                            >
                              {t('common.cancel')}
                            </Button>
                            <Button
                              type='button'
                              size='sm'
                              onClick={() => void handleAttachWebpage()}
                              disabled={!webpageUrl.trim()}
                              loading={attachingWebpage}
                            >
                              {t('chat.input.menu.attach')}
                            </Button>
                          </div>
                        </div>
                      ) : (
                        <>
                          <button
                            type='button'
                            data-testid='attach-image-option'
                            onClick={() => imageInputRef.current?.click()}
                            className='flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-start text-[12.5px] text-ink hover:bg-interactive-hover'
                          >
                            <ImageIcon className='h-4 w-4 text-ink-muted' />
                            {t('chat.input.menu.uploadImages')}
                          </button>
                          <button
                            type='button'
                            onClick={() => documentInputRef.current?.click()}
                            className='flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-start text-[12.5px] text-ink hover:bg-interactive-hover'
                          >
                            <FileText className='h-4 w-4 text-ink-muted' />
                            {t('chat.input.menu.attachDocument')}
                          </button>
                          <button
                            type='button'
                            onClick={() => setWebpageUrl('')}
                            className='flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-start text-[12.5px] text-ink hover:bg-interactive-hover'
                          >
                            <Globe className='h-4 w-4 text-ink-muted' />
                            {t('chat.input.menu.attachWebpage')}
                          </button>
                          <button
                            type='button'
                            onClick={() => setKnowledgeMenuOpen(true)}
                            className='flex w-full items-center justify-between gap-2.5 rounded-xl px-2.5 py-2 text-start text-[12.5px] text-ink hover:bg-interactive-hover'
                          >
                            <span className='flex items-center gap-2.5'>
                              <BookOpen className='h-4 w-4 text-ink-muted' />
                              {t('chat.input.menu.attachKnowledge')}
                            </span>
                            {attachedCollectionIds.length > 0 && (
                              <span className='text-[10.5px] font-medium tabular-nums text-primary-600 dark:text-primary-400'>
                                {attachedCollectionIds.length}
                              </span>
                            )}
                          </button>
                          {!isDecisionModel && (
                            <button
                              type='button'
                              onClick={() => {
                                setShowStructuredOutput(true);
                                closeAttachMenu();
                              }}
                              className='flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-start text-[12.5px] text-ink hover:bg-interactive-hover'
                            >
                              <Braces className='h-4 w-4 text-ink-muted' />
                              {t('chat.input.menu.structuredOutput')}
                            </button>
                          )}
                          {compareAvailable && (
                            <button
                              type='button'
                              onClick={() => {
                                setCompareMenuOpen(true);
                                closeAttachMenu();
                              }}
                              data-testid='composer-menu-compare'
                              className='flex w-full items-center justify-between gap-2.5 rounded-xl px-2.5 py-2 text-start text-[12.5px] text-ink hover:bg-interactive-hover'
                            >
                              <span className='flex items-center gap-2.5'>
                                <Columns2 className='h-4 w-4 text-ink-muted' />
                                {t('chat.compare.title')}
                              </span>
                              {compareKeys.length > 0 && (
                                <span className='text-[10.5px] font-medium tabular-nums text-primary-600 dark:text-primary-400'>
                                  +{compareKeys.length}
                                </span>
                              )}
                            </button>
                          )}
                          {compact && speechSupported && onOpenVoiceMode && (
                            <button
                              type='button'
                              onClick={() => {
                                void unlockTTSAudioPlayback();
                                onOpenVoiceMode();
                                closeAttachMenu();
                              }}
                              className='flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-start text-[12.5px] text-ink hover:bg-interactive-hover'
                            >
                              <AudioLines className='h-4 w-4 text-ink-muted' />
                              {t('voiceMode.open')}
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  )}

                  <input
                    ref={imageInputRef}
                    type='file'
                    accept={SUPPORTED_IMAGE_MIME_TYPES.join(',')}
                    multiple
                    className='hidden'
                    onChange={event => void handleImageFilesSelected(event)}
                  />
                  <input
                    ref={documentInputRef}
                    type='file'
                    accept={UPLOAD_ACCEPT_ATTRIBUTE}
                    className='hidden'
                    onChange={event => void handleDocumentSelected(event)}
                  />
                </div>

                {/* Quiet active compare picker when opened from Attach menu */}
                {compareAvailable &&
                  (compareMenuOpen || compareKeys.length > 0) && (
                    <ComposerCompareMenu
                      models={models}
                      currentModelKey={compareCurrentKey}
                      selectedKeys={compareKeys}
                      onChange={setCompareKeys}
                      open={compareMenuOpen}
                      onOpenChange={setCompareMenuOpen}
                      disabled={disabled}
                    />
                  )}

                {/* Quiet dictation / voice triggers if supported */}
                {speechSupported && (
                  <button
                    type='button'
                    onClick={() => void dictation.toggle()}
                    className={cn(
                      'flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-ink-muted transition-colors hover:bg-interactive-hover hover:text-ink',
                      (speechStarting || listening || transcribing) &&
                        'bg-red-500/15 text-red-500 animate-pulse'
                    )}
                    title={micLabel}
                    aria-label={micLabel}
                    aria-pressed={speechStarting || listening || transcribing}
                  >
                    {speechStarting ? (
                      <Loader2 className='h-3.5 w-3.5 animate-spin' />
                    ) : transcribing || listening ? (
                      <Square className='h-3.5 w-3.5' />
                    ) : (
                      <Mic className='h-3.5 w-3.5' />
                    )}
                  </button>
                )}

                {currentSession && !compact && (
                  <ContextMeter
                    usage={contextUsage}
                    trainedBudget={
                      activeModelDefaults?.contextCapped
                        ? activeModelDefaults.trainedContextLength
                        : undefined
                    }
                  />
                )}

                <div className='min-w-0 flex-1' />

                {/* [Mode & Model] (immediately before Capabilities & Send) */}
                {currentSession && (
                  <UnifiedModeModelSelector
                    executionMode={executionMode}
                    onExecutionModeChange={setExecutionMode}
                    models={selectorModels}
                    selectedModelKey={sessionModelKey}
                    onSelectModelKey={key => void handleSelectModelKey(key)}
                    decisionConfig={decisionConfig}
                    onDecisionConfigChange={handleDecisionConfigChange}
                    fusionConfig={fusionConfig}
                    onFusionConfigChange={handleFusionConfigChange}
                    initialPrompt={message}
                    onUseFusionSynthesis={text => setMessage(text)}
                    isPrivateSession={isPrivateSession}
                    isDecisionModel={isDecisionModel}
                    disabled={disabled}
                  />
                )}

                {/* [Capabilities] */}
                <CapabilitiesPopover
                  executionMode={executionMode}
                  thinkingAvailable={thinkingAvailable}
                  thinkingValue={activeThinking}
                  inheritedThinking={inheritedThinking}
                  onThinkingChange={think => void applyThinking(think)}
                  executionBehavior={executionBehavior}
                  onExecutionBehaviorChange={handleExecutionBehaviorChange}
                  webSearchAvailable={webSearchOffered && !isSupervisorMode}
                  webSearchActive={webSearchActive}
                  webSearchDisabledReason={
                    executionMode === 'decision'
                      ? t('chat.composer.webSearchUnsupportedDecision')
                      : executionMode === 'fusion'
                        ? t('chat.composer.webSearchUnsupportedFusion')
                        : undefined
                  }
                  onWebSearchChange={setWebSearchActive}
                  isPrivateSession={isPrivateSession}
                  isDecisionModel={isDecisionModel}
                  composerTools={composerTools}
                  onComposerToolsChange={setComposerTools}
                  sessionId={currentSession?.id}
                  defaultPrompt={message}
                  onAgentCompleted={() => {
                    setMessage('');
                    void useChatStore.getState().loadSessions();
                  }}
                  disabled={disabled}
                />

                {/* [Send / Stop] */}
                {isGenerating || supervisorBusy ? (
                  <Button
                    type='button'
                    variant='ghost'
                    size='sm'
                    onClick={onStopGeneration}
                    className='flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-red-500/15 p-0 text-red-600 hover:bg-red-500/25 dark:text-red-400'
                    title={t('chat.input.stopGeneration')}
                    aria-label={t('chat.input.stopGeneration')}
                  >
                    <Square className='h-3.5 w-3.5' />
                  </Button>
                ) : (
                  <Button
                    type='submit'
                    variant='primary'
                    size='sm'
                    data-testid='composer-send-button'
                    disabled={
                      !message.trim() ||
                      disabled ||
                      (executionMode === 'direct' && !sessionModelAvailable) ||
                      (executionMode === 'auto' && models.length === 0)
                    }
                    className={composerSendButtonClass}
                    title={t('chat.input.sendMessage')}
                    aria-label={t('chat.input.sendMessage')}
                  >
                    <ArrowUp className='h-4 w-4' />
                  </Button>
                )}
              </div>
            </div>
          </form>

          {providerSttModel && (
            <p
              role='note'
              className='mt-1.5 text-center text-[10px] leading-relaxed text-amber-700 dark:text-amber-300'
            >
              {t('chat.input.providerTranscriptionDisclosure', {
                provider: providerSttModel.plugin,
              })}
            </p>
          )}

          <div className='mt-1.5 flex min-h-4 items-center justify-center gap-2 text-[10px] text-ink-subtle'>
            <DocumentIndicator sessionId={currentSession?.id} />
            <div className='text-center leading-relaxed'>
              <span>
                {assistantName
                  ? t('chat.footer.disclaimerNamed', { name: assistantName })
                  : t('chat.footer.disclaimer')}
              </span>
              {hasAdvancedFeatures && (
                <span className='ms-2 text-primary-600 dark:text-primary-400'>
                  ·{' '}
                  {images.length > 0 &&
                    t('chat.footer.images', { count: images.length })}
                  {images.length > 0 && format && ' · '}
                  {format && t('chat.footer.structuredOutput')}
                </span>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
