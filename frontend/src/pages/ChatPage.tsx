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

import React, {
  useCallback,
  useEffect,
  useState,
  useRef,
  useMemo,
} from 'react';
import { useParams, useNavigate, useLocation } from 'react-router';
import { useTranslation } from 'react-i18next';
import {
  ArrowUp,
  Code2,
  FolderCode,
  Ghost,
  GitFork,
  Globe,
  ImageIcon,
  MessageSquare,
  PanelRightClose,
  PanelRightOpen,
  Paperclip,
  SlidersHorizontal,
} from 'lucide-react';
import { ChatMessages } from '@/components/ChatMessages';
import {
  ChatInput,
  type ComposerExecutionMeta,
  type ComposerExecutionMode,
} from '@/components/ChatInput';
import { VoiceModeOverlay } from '@/components/VoiceModeOverlay';
import { ChatControlsPanel } from '@/components/ChatControlsPanel';
import { ChatProgressStatus } from '@/components/chat/ChatProgressStatus';
import { InsightWorkspacePanel } from '@/components/chat/InsightWorkspacePanel';
import type { InsightTab } from '@/components/chat/insightActivity';
import { fusionApi, type SupervisorExecutionView } from '@/utils/api/fusionApi';
import { ConnectModels } from '@/components/ConnectModels';
import { CodeAwareTextarea } from '@/components/CodeAwareTextarea';
import {
  ComposerSuggestions,
  type ComposerSuggestionsHandle,
} from '@/components/composer/ComposerSuggestions';
import { ComposerAttachments } from '@/components/composer/ComposerAttachments';
import {
  MAX_COMPOSER_IMAGES,
  SUPPORTED_IMAGE_MIME_TYPES,
  collectFilesFromClipboard,
  collectFilesFromDrop,
  ensureAttachmentItems,
  processAttachmentFiles,
  type AttachmentValidationError,
  type ComposerAttachmentItem,
} from '@/components/composer/composerAttachments';
import {
  CapabilitiesPopover,
  type ExecutionBehavior,
} from '@/components/composer/CapabilitiesPopover';
import {
  UnifiedModeModelSelector,
  type DecisionConfig,
  type FusionConfig,
} from '@/components/composer/UnifiedModeModelSelector';
import {
  composerDragOverClass,
  composerSendButtonClass,
  composerSurfaceClass,
} from '@/components/composer/composerStyles';
import {
  DEFAULT_COMPOSER_TOOLS,
  composerToolsRequest,
  type ComposerToolsValue,
} from '@/components/composer/composerTools';
import { LogoMark } from '@/components/LogoMark';
import { Button } from '@/components/ui';
import { useChatStore } from '@/store/chatStore';
import { assistantDisplayName } from '@/utils/modelPresentation';
import { UPLOAD_ACCEPT_ATTRIBUTE } from '@/utils/documentUploadTypes';
import { useAuthStore } from '@/store/authStore';
import { useAppStore } from '@/store/appStore';
import { useChat } from '@/hooks/useChat';
import {
  chatApi,
  documentsApi,
  ollamaApi,
  searchApi,
  type ChatWorkspaceSnapshot,
} from '@/utils/api';
import { cn, generateId } from '@/utils';
import type { ChatSession, ThinkingPreference } from '@/types';
import { createLogger } from '@/utils/logger';
import { triggerHapticFeedback } from '@/utils/haptics';
import { isRTL } from '@/i18n';
import {
  chatModelOptionKey,
  chatModelSelectionFromKey,
  chatModelSelectionFromModel,
  chatModelSelectionKeyForModels,
  findChatModelForSelection,
  isChatModelSelectionAvailable,
  withUnavailableChatModel,
} from '@/utils/chatModelSelection';
import { DecisionQuestionsBar } from '@/components/decisions/DecisionQuestionsBar';
import toast from 'react-hot-toast';
import {
  getWelcomePromptId,
  getWelcomePromptIndex,
  WELCOME_PROMPT_CHANGE_EVENT,
  type WelcomePromptId,
} from '@/utils/welcomePrompts';

const logger = createLogger('pages:chat-page');

interface WelcomePrompt {
  id: WelcomePromptId;
  title: string;
  subtitle: string;
}

const getTimeWelcomePrompt = (
  username?: string,
  t?: (key: string) => string,
  rtl = false
): WelcomePrompt => {
  const hour = new Date().getHours();
  const name = username ? `${rtl ? '،' : ','} \u2068${username}\u2069` : '';

  if (hour >= 5 && hour < 12) {
    const greetingText = t ? t('chat.greeting.morning') : 'Good morning';
    return {
      id: 'time',
      title: `${greetingText}${name}`,
      subtitle: t ? t('chat.welcome.helpToday') : 'What can I help with today?',
    };
  } else if (hour >= 12 && hour < 17) {
    const greetingText = t ? t('chat.greeting.afternoon') : 'Good afternoon';
    return {
      id: 'time',
      title: `${greetingText}${name}`,
      subtitle: t ? t('chat.welcome.helpToday') : 'What can I help with today?',
    };
  } else if (hour >= 17 && hour < 21) {
    const greetingText = t ? t('chat.greeting.evening') : 'Good evening';
    return {
      id: 'time',
      title: `${greetingText}${name}`,
      subtitle: t
        ? t('chat.welcome.helpTonight')
        : 'What can I help with tonight?',
    };
  } else {
    const greetingText = t ? t('chat.greeting.night') : 'Good night';
    return {
      id: 'time',
      title: `${greetingText}${name}`,
      subtitle: t
        ? t('chat.welcome.helpTonight')
        : 'What can I help with tonight?',
    };
  }
};

const getWelcomePrompt = (
  index: number,
  username?: string,
  t?: (key: string) => string,
  rtl = false
): WelcomePrompt => {
  const id = getWelcomePromptId(index);

  if (id === 'time') {
    return getTimeWelcomePrompt(username, t, rtl);
  }

  return {
    id,
    title: t ? t(`chat.welcome.variety.${id}.title`) : 'What should we make?',
    subtitle: t
      ? t(`chat.welcome.variety.${id}.subtitle`)
      : 'Start with a thought, a sketch, or a stubborn problem.',
  };
};

const findLastAssistantMessage = (
  messages: Array<{ id: string; role: string; content: string }> | undefined
): { id: string; content: string } | null => {
  if (!messages) return null;
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const candidate = messages[index];
    if (candidate.role === 'assistant') {
      return { id: candidate.id, content: candidate.content };
    }
  }
  return null;
};

export const ChatPage: React.FC = () => {
  const { t, i18n } = useTranslation();
  const { sessionId } = useParams<{ sessionId: string }>();
  const navigate = useNavigate();
  const location = useLocation();
  const {
    currentSession,
    sessions,
    models,
    selectedModel,
    selectedProviderType,
    selectedProviderId,
    setSelectedModel,
    createSession,
    setCurrentSession,
    loadSessions,
    getCurrentPersona,
  } = useChatStore();
  const { user } = useAuthStore();
  const {
    sendMessage,
    stopGeneration,
    cancelComparison,
    regenerateLastMessage,
    editAndResendMessage,
    selectBranch,
    isStreaming,
    streamingMessage,
    streamingThinking,
    streamingMessageId,
    generationProgress,
    toolActivities,
    activeToolCalls,
    pendingToolApproval,
    decideToolApproval,
  } = useChat(currentSession?.id || '');
  const [supervisorBusy, setSupervisorBusy] = useState(false);
  const [supervisorExecution, setSupervisorExecution] =
    useState<SupervisorExecutionView | null>(null);
  const [supervisorError, setSupervisorError] = useState<string | null>(null);
  const activeSupervisorIdRef = useRef<string | null>(null);
  const supervisorPollTimerRef = useRef<number | null>(null);
  const [lastSupervisorRequest, setLastSupervisorRequest] = useState<{
    sessionId: string;
    message: string;
    images?: string[];
    userMessageId: string;
    mode: 'decision' | 'fusion';
    allowExternalMedia: boolean;
    workspaceEnabled?: boolean;
    decisionConfig?: DecisionConfig;
    fusionConfig?: FusionConfig;
  } | null>(null);
  const handleSendMessageRef = useRef<
    | ((
        message: string,
        images?: string[],
        format?: string | Record<string, unknown>,
        webSearch?: boolean,
        tools?: boolean,
        toolSelection?: { builtinTools?: string[]; serverIds?: string[] },
        compareTargets?: Array<{
          model: string;
          providerType?: string | null;
          providerId?: string | null;
        }>,
        executionMeta?: ComposerExecutionMeta,
        retryContext?: {
          userMessageId: string;
        }
      ) => void)
    | null
  >(null);
  const addMessage = useChatStore(state => state.addMessage);
  const updateMessage = useChatStore(state => state.updateMessage);

  useEffect(() => {
    return () => {
      if (supervisorPollTimerRef.current !== null) {
        window.clearInterval(supervisorPollTimerRef.current);
        supervisorPollTimerRef.current = null;
      }
    };
  }, []);
  const currentPersona = getCurrentPersona();
  const selectedModelState = useMemo(
    () => ({
      model: selectedModel,
      providerType: selectedProviderType,
      providerId: selectedProviderId,
    }),
    [selectedModel, selectedProviderId, selectedProviderType]
  );
  const welcomeModels = useMemo(
    () => withUnavailableChatModel(models, selectedModelState),
    [models, selectedModelState]
  );
  // Decision models answer typed questions; see the same rule in ChatInput.
  const welcomeIsDecisionModel =
    findChatModelForSelection(models, selectedModelState)?.isDecision === true;
  const selectedModelKey = selectedModel
    ? chatModelSelectionKeyForModels(welcomeModels, selectedModelState)
    : '';
  const modelMetadata = useChatStore(state => state.modelMetadata);
  const welcomeAssistantName = assistantDisplayName(
    welcomeModels.find(model => chatModelOptionKey(model) === selectedModelKey),
    modelMetadata
  );
  const selectedModelAvailable = isChatModelSelectionAvailable(
    models,
    selectedModelState
  );
  const incognitoRequested =
    new URLSearchParams(location.search).get('incognito') === '1';

  const [welcomePromptIndex, setWelcomePromptIndex] = useState(
    getWelcomePromptIndex
  );
  // Keyed by session so switching chats naturally hides stale suggestions.
  const [followUps, setFollowUps] = useState<{
    sessionId: string;
    suggestions: string[];
  } | null>(null);
  const [controlsOpen, setControlsOpen] = useState(false);
  const [workspaceSnapshot, setWorkspaceSnapshot] =
    useState<ChatWorkspaceSnapshot | null>(null);
  const [workspaceLoading, setWorkspaceLoading] = useState(false);
  const [workspaceToggling, setWorkspaceToggling] = useState(false);
  const [workspaceDrawerOpen, setWorkspaceDrawerOpen] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true
  );
  const [insightTab, setInsightTab] = useState<InsightTab>('insight');
  const [requestedFilePath, setRequestedFilePath] = useState<{
    path: string;
    nonce: number;
  } | null>(null);
  const [workspaceRefreshNonce, setWorkspaceRefreshNonce] = useState(0);
  const followUpsEnabled = useAppStore(
    state => state.preferences.showFollowUpSuggestions !== false
  );
  const lastFollowUpFetchRef = useRef<string | null>(null);
  const wasStreamingRef = useRef(false);
  const wasSupervisorBusyRef = useRef(false);

  // Fetch follow-up suggestions when a response finishes streaming.
  useEffect(() => {
    const sessionId = currentSession?.id;
    const streamingJustEnded = wasStreamingRef.current && !isStreaming;
    wasStreamingRef.current = isStreaming;

    if (!sessionId || isStreaming) return;
    if (!followUpsEnabled || currentSession?.isPrivate) return;
    if (!streamingJustEnded) return;

    const lastMessage =
      currentSession.messages[currentSession.messages.length - 1];
    if (
      !lastMessage ||
      lastMessage.role !== 'assistant' ||
      !lastMessage.content.trim()
    ) {
      return;
    }
    if (lastFollowUpFetchRef.current === lastMessage.id) return;
    lastFollowUpFetchRef.current = lastMessage.id;

    let cancelled = false;
    chatApi
      .generateFollowUps(sessionId)
      .then(response => {
        if (cancelled || !response.success) return;
        // Ignore stale results if the user already moved on.
        const state = useChatStore.getState();
        if (state.currentSession?.id !== sessionId) return;
        setFollowUps({
          sessionId,
          suggestions: response.data?.suggestions ?? [],
        });
      })
      .catch(() => {
        // Suggestions are decorative; failures stay silent.
      });
    return () => {
      cancelled = true;
    };
  }, [isStreaming, currentSession, followUpsEnabled]);

  const followUpSuggestions =
    followUps && followUps.sessionId === currentSession?.id
      ? followUps.suggestions
      : [];

  const welcomePrompt = useMemo(
    () =>
      getWelcomePrompt(
        welcomePromptIndex,
        user?.username,
        t,
        isRTL(i18n.language)
      ),
    [i18n.language, t, user?.username, welcomePromptIndex]
  );

  // Welcome screen state
  const [welcomeMessage, setWelcomeMessage] = useState('');
  const [welcomeImages, setWelcomeImages] = useState<string[]>([]);
  const [welcomeAttachmentMeta, setWelcomeAttachmentMeta] = useState<
    ComposerAttachmentItem[]
  >([]);
  const [welcomeDragOver, setWelcomeDragOver] = useState(false);
  const [welcomeExecutionMode, setWelcomeExecutionMode] =
    useState<ComposerExecutionMode>('auto');
  const [welcomeExecutionBehavior, setWelcomeExecutionBehavior] =
    useState<ExecutionBehavior>('ask');
  const [welcomeDecisionConfig, setWelcomeDecisionConfig] =
    useState<DecisionConfig>({});
  const [welcomeFusionConfig, setWelcomeFusionConfig] = useState<FusionConfig>(
    {}
  );
  const [welcomeAllowExternalMedia, setWelcomeAllowExternalMedia] =
    useState(false);
  // Web search from the very first message: same permission-driven toggle
  // as the in-session composer.
  const [welcomeWebSearchAllowed, setWelcomeWebSearchAllowed] = useState(false);
  const [welcomeWebSearch, setWelcomeWebSearch] = useState(false);
  const [welcomeTools, setWelcomeTools] = useState<ComposerToolsValue>(
    DEFAULT_COMPOSER_TOOLS
  );
  const [welcomeUploadingDocument, setWelcomeUploadingDocument] =
    useState(false);
  const welcomeDocumentInputRef = useRef<HTMLInputElement>(null);
  const welcomeImageInputRef = useRef<HTMLInputElement>(null);

  // Thinking from the very first message. The choice is kept as a draft and
  // carried onto the session that the first message creates, so the chat opens
  // already set the way it was asked for.
  const draftSessionSettings = useChatStore(
    state => state.draftSessionSettings
  );
  const setDraftSessionSettings = useChatStore(
    state => state.setDraftSessionSettings
  );
  const welcomeThinking = draftSessionSettings.generationOptions?.think;
  const welcomeInheritedThinking = useAppStore(state => {
    const pinned = selectedModel
      ? state.preferences.modelGenerationOptions?.[selectedModel]?.think
      : undefined;
    return pinned ?? state.preferences.generationOptions?.think ?? null;
  });
  const selectedModelEntry = useMemo(
    () => models.find(model => model.name === selectedModel),
    [models, selectedModel]
  );
  // Only Ollama says whether a model reasons, and only its answer can hide the
  // toggle: a model reached through a plugin decides for itself.
  const [welcomeThinkingSupport, setWelcomeThinkingSupport] = useState<{
    model: string;
    supported?: boolean;
  } | null>(null);

  useEffect(() => {
    // Only a model resolved as a local Ollama model is worth asking Ollama
    // about — see the same guard in ChatInput.
    if (
      !selectedModel ||
      models.length === 0 ||
      !selectedModelEntry ||
      selectedModelEntry.isPlugin ||
      selectedModelEntry.isAgent
    ) {
      return;
    }

    let cancelled = false;
    void ollamaApi
      .getModelDefaults(selectedModel)
      .then(response => {
        if (cancelled || !response.success || !response.data) return;
        setWelcomeThinkingSupport({
          model: selectedModel,
          supported: response.data.supportsThinking,
        });
      })
      .catch(() => {
        // A model that cannot be inspected keeps the toggle available.
      });

    return () => {
      cancelled = true;
    };
  }, [selectedModel, selectedModelEntry, models.length]);

  const welcomeThinkingAvailable = Boolean(
    selectedModel &&
    !welcomeIsDecisionModel &&
    !selectedModelEntry?.isAgent &&
    (selectedModelEntry?.isPlugin
      ? selectedModelEntry.reasoningSupport !== false
      : welcomeThinkingSupport?.model === selectedModel
        ? welcomeThinkingSupport.supported !== false
        : true)
  );

  const setWelcomeThinking = (think: ThinkingPreference | null) => {
    const draft = useChatStore.getState().draftSessionSettings;
    const generationOptions = { ...draft.generationOptions };
    // "Model default" is the absence of a setting, so it is removed rather
    // than carried onto the new chat as a value.
    if (think === null) delete generationOptions.think;
    else generationOptions.think = think;

    setDraftSessionSettings({
      ...draft,
      generationOptions: Object.keys(generationOptions).length
        ? generationOptions
        : undefined,
    });
  };

  const welcomeWorkspaceEnabled = draftSessionSettings.workEnabled === true;
  const setWelcomeWorkspaceEnabled = (enabled: boolean) => {
    const draft = useChatStore.getState().draftSessionSettings;
    setDraftSessionSettings({
      ...draft,
      workEnabled: enabled ? true : undefined,
    });
  };

  const showWelcomeAttachmentErrors = (errors: AttachmentValidationError[]) => {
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

  const uploadWelcomeDocument = async (file: File) => {
    setWelcomeUploadingDocument(true);
    try {
      const response = await documentsApi.uploadDocument(file);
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
      setWelcomeUploadingDocument(false);
    }
  };

  const ingestWelcomeFiles = async (files: File[]) => {
    if (files.length === 0) return;
    const result = await processAttachmentFiles(files, {
      currentCount: welcomeImages.length,
      maxImages: MAX_COMPOSER_IMAGES,
    });
    if (result.items.length > 0) {
      setWelcomeImages(prev => [
        ...prev,
        ...result.items.map(item => item.dataUrl),
      ]);
      setWelcomeAttachmentMeta(prev => [...prev, ...result.items]);
    }
    for (const docFile of result.documentFiles) {
      void uploadWelcomeDocument(docFile);
    }
    if (result.errors.length > 0) {
      showWelcomeAttachmentErrors(result.errors);
    }
  };

  const handleWelcomeImageFilesSelected = async (
    event: React.ChangeEvent<HTMLInputElement>
  ) => {
    const files = event.target.files ? Array.from(event.target.files) : [];
    event.target.value = '';
    await ingestWelcomeFiles(files);
  };

  const handleWelcomePaste = (
    event: React.ClipboardEvent<HTMLTextAreaElement>
  ) => {
    const files = collectFilesFromClipboard(event.clipboardData);
    if (files.length === 0) return;
    event.preventDefault();
    void ingestWelcomeFiles(files);
  };

  // Documents attached before the first message are user-scoped; retrieval
  // picks them up for the session created on send.
  const handleWelcomeDocumentSelected = async (
    event: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    await uploadWelcomeDocument(file);
  };

  useEffect(() => {
    let cancelled = false;
    searchApi
      .getConfig()
      .then(response => {
        if (!cancelled && response.success && response.data) {
          setWelcomeWebSearchAllowed(response.data.allowed);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);
  const welcomeTextareaRef = useRef<HTMLTextAreaElement>(null);
  const welcomeSuggestionsRef = useRef<ComposerSuggestionsHandle>(null);

  useEffect(() => {
    const handleWelcomePromptChange = () => {
      setWelcomePromptIndex(getWelcomePromptIndex());
    };

    window.addEventListener(
      WELCOME_PROMPT_CHANGE_EVENT,
      handleWelcomePromptChange
    );
    return () =>
      window.removeEventListener(
        WELCOME_PROMPT_CHANGE_EVENT,
        handleWelcomePromptChange
      );
  }, []);

  const [voiceModeOpen, setVoiceModeOpen] = useState(false);
  const lastAssistantMessage = findLastAssistantMessage(
    currentSession?.messages
  );

  const startPrivateSession = useCallback(
    (notifyWhenUnavailable = true) => {
      const privateSelection = selectedModel
        ? selectedModelState
        : models[0]
          ? chatModelSelectionFromModel(models[0])
          : null;
      if (
        !privateSelection ||
        !isChatModelSelectionAvailable(models, privateSelection)
      ) {
        if (notifyWhenUnavailable) {
          toast.error(t('chat.model.selectBeforePrivateChat'));
        }
        return false;
      }

      const now = Date.now();
      setCurrentSession({
        id: `private-${now}`,
        title: t('chat.session.incognito', 'Incognito Chat'),
        model: privateSelection.model,
        providerType: privateSelection.providerType,
        providerId: privateSelection.providerId,
        messages: [],
        createdAt: now,
        updatedAt: now,
        isPrivate: true,
      });
      return true;
    },
    [models, selectedModel, selectedModelState, setCurrentSession, t]
  );

  // Load sessions on mount
  useEffect(() => {
    if (sessions.length === 0) {
      loadSessions();
    }
  }, [loadSessions, sessions.length]); // Include both dependencies

  useEffect(() => {
    if (!incognitoRequested || currentSession?.isPrivate) return;
    startPrivateSession(false);
  }, [currentSession?.isPrivate, incognitoRequested, startPrivateSession]);

  // Check image gen plugins skipped on welcome (handled inside Models tab when needed)

  // Handle URL session parameter
  useEffect(() => {
    const handleSessionFromUrl = () => {
      // Check if we should force welcome screen (from sidebar click)
      const forceWelcome = sessionStorage.getItem('forceWelcomeScreen');
      if (forceWelcome) {
        sessionStorage.removeItem('forceWelcomeScreen');
        return; // Don't load any session, show welcome screen
      }

      // Keep an incognito session on the unsaved /chat route, but allow an
      // explicit saved-session URL to leave incognito mode.
      if (currentSession?.isPrivate && !sessionId) {
        return;
      }

      // Only proceed if sessions are loaded
      if (sessions.length === 0) {
        return; // Sessions not loaded yet, wait for them
      }

      if (sessionId) {
        // Find the session in the loaded sessions
        const foundSession = sessions.find(s => s.id === sessionId);
        if (foundSession && foundSession.id !== currentSession?.id) {
          setCurrentSession(foundSession);
        } else if (!foundSession) {
          // Session not found for this user, redirect to most recent session or root
          logger.warn(
            `Session ${sessionId} not found for current user, redirecting...`
          );
          if (sessions.length > 0) {
            navigate(`/c/${sessions[0].id}`, { replace: true });
          } else {
            navigate('/', { replace: true });
          }
        }
      } else if (sessions.length > 0 && location.pathname === '/') {
        // No sessionId in URL but we have sessions, redirect to the most recent session
        // Only redirect from root path (/), not from /chat (which should show welcome screen)
        navigate(`/c/${sessions[0].id}`, { replace: true });
      }
    };

    handleSessionFromUrl();
  }, [
    sessionId,
    sessions,
    setCurrentSession,
    navigate,
    currentSession?.id,
    currentSession?.isPrivate,
    location.pathname,
  ]);

  // A persona's background stands in for the account wallpaper while its chat
  // is open, drawn by the shell with the account's wallpaper settings. It
  // never touches the saved wallpaper (backgroundImage).
  const setChatWallpaper = useAppStore(state => state.setChatWallpaper);
  const personaWallpaper =
    (currentSession && currentPersona?.background) || null;
  useEffect(() => {
    setChatWallpaper(personaWallpaper);
    return () => setChatWallpaper(null);
  }, [personaWallpaper, setChatWallpaper]);

  const syncWorkspaceIntoSessionStore = useCallback(
    (targetSessionId: string, snap: ChatWorkspaceSnapshot) => {
      setWorkspaceSnapshot(snap);
      useChatStore.setState(state => {
        const patch = (s: ChatSession): ChatSession => {
          if (s.id !== targetSessionId) return s;
          const prevEnabled = s.settings?.workEnabled === true;
          const prevTaskId = s.settings?.workTaskId;
          const nextTaskId = snap.workTaskId || prevTaskId;
          if (prevEnabled === snap.enabled && prevTaskId === nextTaskId) {
            return s;
          }
          return {
            ...s,
            settings: {
              ...s.settings,
              workEnabled: snap.enabled,
              ...(nextTaskId ? { workTaskId: nextTaskId } : {}),
            },
          };
        };
        return {
          sessions: state.sessions.map(patch),
          currentSession: state.currentSession
            ? patch(state.currentSession)
            : null,
        };
      });
    },
    []
  );

  // Load workspace attachment whenever active session changes
  useEffect(() => {
    const activeId = currentSession?.id;
    const isPrivate = currentSession?.isPrivate === true;
    if (!activeId || isPrivate) {
      setWorkspaceSnapshot(null);
      setWorkspaceDrawerOpen(false);
      return;
    }

    let cancelled = false;
    setWorkspaceLoading(true);
    chatApi
      .getSessionWorkspace(activeId)
      .then(res => {
        if (cancelled || !res.success || !res.data) return;
        syncWorkspaceIntoSessionStore(activeId, res.data);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setWorkspaceLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [
    currentSession?.id,
    currentSession?.isPrivate,
    syncWorkspaceIntoSessionStore,
  ]);

  // Open Insight workspace when requested from inline cards or code blocks
  useEffect(() => {
    const handleOpenWorkspace = (event: Event) => {
      if (!currentSession?.id) return;
      const detail = (event as CustomEvent<{ filePath?: unknown }>).detail;
      const filePath =
        typeof detail?.filePath === 'string' && detail.filePath.trim()
          ? detail.filePath.trim()
          : null;
      setInsightTab('files');
      setWorkspaceDrawerOpen(true);
      setWorkspaceRefreshNonce(n => n + 1);
      if (filePath && !currentSession.isPrivate) {
        setRequestedFilePath({ path: filePath, nonce: Date.now() });
      }
    };
    const handleOpenInsight = () => {
      if (!currentSession?.id) return;
      setInsightTab('insight');
      setWorkspaceDrawerOpen(true);
    };
    window.addEventListener('libre:open-chat-workspace', handleOpenWorkspace);
    window.addEventListener('libre:open-insight', handleOpenInsight);
    return () => {
      window.removeEventListener(
        'libre:open-chat-workspace',
        handleOpenWorkspace
      );
      window.removeEventListener('libre:open-insight', handleOpenInsight);
    };
  }, [currentSession?.id, currentSession?.isPrivate]);

  // Refresh workspace files & preview state when a turn completes across any mode
  useEffect(() => {
    const activeId = currentSession?.id;
    const supervisorEnded = wasSupervisorBusyRef.current && !supervisorBusy;
    wasSupervisorBusyRef.current = supervisorBusy;

    if (
      !activeId ||
      currentSession?.isPrivate ||
      isStreaming ||
      supervisorBusy
    ) {
      return;
    }

    const activeWorkspace =
      currentSession?.settings?.workEnabled === true ||
      workspaceSnapshot?.enabled === true ||
      Boolean(currentSession?.settings?.workTaskId);
    if (!activeWorkspace) return;

    if (supervisorEnded) {
      setWorkspaceRefreshNonce(n => n + 1);
      void chatApi
        .getSessionWorkspace(activeId)
        .then(res => {
          if (res.success && res.data) {
            syncWorkspaceIntoSessionStore(activeId, res.data);
          }
        })
        .catch(() => {});
    }
  }, [
    currentSession?.id,
    currentSession?.isPrivate,
    currentSession?.settings?.workEnabled,
    currentSession?.settings?.workTaskId,
    isStreaming,
    supervisorBusy,
    syncWorkspaceIntoSessionStore,
    workspaceSnapshot?.enabled,
  ]);

  // Also refresh workspace right after streaming ends (Direct / Auto)
  const prevStreamForWorkspaceRef = useRef(false);
  useEffect(() => {
    const activeId = currentSession?.id;
    const ended = prevStreamForWorkspaceRef.current && !isStreaming;
    prevStreamForWorkspaceRef.current = isStreaming;
    if (!ended || !activeId || currentSession?.isPrivate) return;

    const activeWorkspace =
      currentSession?.settings?.workEnabled === true ||
      workspaceSnapshot?.enabled === true ||
      Boolean(currentSession?.settings?.workTaskId);
    if (!activeWorkspace) return;

    setWorkspaceRefreshNonce(n => n + 1);
    void chatApi
      .getSessionWorkspace(activeId)
      .then(res => {
        if (res.success && res.data) {
          syncWorkspaceIntoSessionStore(activeId, res.data);
        }
      })
      .catch(() => {});
  }, [
    isStreaming,
    currentSession?.id,
    currentSession?.isPrivate,
    currentSession?.settings?.workEnabled,
    currentSession?.settings?.workTaskId,
    workspaceSnapshot?.enabled,
    syncWorkspaceIntoSessionStore,
  ]);

  const handleSetWorkspaceEnabled = useCallback(
    async (enabled: boolean) => {
      if (
        !currentSession?.id ||
        currentSession.isPrivate ||
        workspaceToggling
      ) {
        return;
      }
      const targetId = currentSession.id;
      setWorkspaceToggling(true);
      try {
        const res = await chatApi.setSessionWorkspace(targetId, enabled);
        if (res.success && res.data) {
          syncWorkspaceIntoSessionStore(targetId, res.data);
        } else {
          toast.error(res.error || t('chat.workspace.toggleFailed'));
        }
      } catch {
        toast.error(t('chat.workspace.toggleFailed'));
      } finally {
        setWorkspaceToggling(false);
      }
    },
    [
      currentSession?.id,
      currentSession?.isPrivate,
      syncWorkspaceIntoSessionStore,
      t,
      workspaceToggling,
    ]
  );

  // Check for pending message from welcome screen and send it
  useEffect(() => {
    if (currentSession?.id) {
      const pendingMessageStr = sessionStorage.getItem('pendingMessage');
      if (pendingMessageStr) {
        sessionStorage.removeItem('pendingMessage');
        try {
          const pendingMessage = JSON.parse(pendingMessageStr) as {
            content: string;
            images?: string[];
            webSearch?: boolean;
            tools?: boolean;
            toolSelection?: { builtinTools?: string[]; serverIds?: string[] };
            executionMode?: ComposerExecutionMode;
            executionBehavior?: ExecutionBehavior;
            decisionConfig?: DecisionConfig;
            fusionConfig?: FusionConfig;
            allowExternalMedia?: boolean;
            workspaceEnabled?: boolean;
          };
          setTimeout(() => {
            handleSendMessageRef.current?.(
              pendingMessage.content,
              pendingMessage.images,
              undefined,
              pendingMessage.webSearch === true,
              pendingMessage.tools === true,
              pendingMessage.toolSelection,
              undefined,
              {
                mode: pendingMessage.executionMode ?? 'auto',
                allowExternalMedia: pendingMessage.allowExternalMedia === true,
                workspaceEnabled: pendingMessage.workspaceEnabled === true,
                executionBehavior: pendingMessage.executionBehavior,
                decisionConfig: pendingMessage.decisionConfig,
                fusionConfig: pendingMessage.fusionConfig,
              }
            );
          }, 100);
        } catch (e) {
          logger.error('Failed to parse pending message:', e);
        }
      }
    }
  }, [currentSession?.id]);

  // Auto-resize welcome textarea
  useEffect(() => {
    const textarea = welcomeTextareaRef.current;
    if (textarea) {
      textarea.style.height = 'auto';
      // An empty box keeps its natural height: Chromium counts the wrapped
      // placeholder in scrollHeight, which would grow the bar on narrow
      // screens before anything has been typed.
      textarea.style.height = welcomeMessage
        ? `${Math.min(textarea.scrollHeight, 200)}px`
        : '';
    }
  }, [welcomeMessage]);

  const welcomeRequiresExternalConsent =
    welcomeImages.length > 0 &&
    (welcomeExecutionMode !== 'direct' ||
      Boolean(
        selectedModelEntry?.isPlugin ||
        (selectedProviderType === 'plugin' && selectedProviderId !== 'ollama')
      ));

  // Handle welcome screen message submission
  const handleWelcomeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!welcomeMessage.trim()) return;
    if (welcomeExecutionMode === 'direct') {
      if (!selectedModel || !selectedModelAvailable) {
        toast.error(t('chat.model.selectBeforeSending'));
        return;
      }
    } else if (welcomeModels.length === 0) {
      toast.error(t('chat.model.selectBeforeSending'));
      return;
    }
    if (welcomeRequiresExternalConsent && !welcomeAllowExternalMedia) {
      toast.error(t('chat.input.externalMediaConsentRequired'));
      return;
    }

    const fallbackSelection =
      selectedModel && selectedModelAvailable
        ? {
            model: selectedModel,
            providerType: selectedProviderType,
            providerId: selectedProviderId,
          }
        : chatModelSelectionFromModel(welcomeModels[0]);

    triggerHapticFeedback('impact');

    // Store the pending message in sessionStorage before creating session
    // This allows the new session page to pick it up and send it
    const isSupervisorWelcome =
      welcomeExecutionMode === 'decision' || welcomeExecutionMode === 'fusion';
    const pendingMessage = {
      content: welcomeMessage.trim(),
      images: welcomeImages.length > 0 ? welcomeImages : undefined,
      executionMode: welcomeExecutionMode,
      executionBehavior: welcomeExecutionBehavior,
      decisionConfig: welcomeDecisionConfig,
      fusionConfig: welcomeFusionConfig,
      allowExternalMedia: welcomeAllowExternalMedia,
      workspaceEnabled:
        welcomeWorkspaceEnabled ||
        welcomeExecutionBehavior === 'agent' ||
        (welcomeExecutionMode === 'decision' &&
          Boolean(welcomeDecisionConfig.useWorkspace))
          ? true
          : undefined,
      webSearch:
        !isSupervisorWelcome &&
        welcomeWebSearchAllowed &&
        welcomeWebSearch &&
        !welcomeIsDecisionModel
          ? true
          : undefined,
      ...(welcomeIsDecisionModel || isSupervisorWelcome
        ? {}
        : composerToolsRequest({
            ...welcomeTools,
            enabled:
              welcomeExecutionBehavior === 'agent' ||
              welcomeExecutionBehavior === 'manual' ||
              welcomeTools.enabled,
          })),
    };
    sessionStorage.setItem('pendingMessage', JSON.stringify(pendingMessage));

    const draft = {
      message: welcomeMessage,
      images: welcomeImages,
      meta: welcomeAttachmentMeta,
      allowExternalMedia: welcomeAllowExternalMedia,
      executionMode: welcomeExecutionMode,
      webSearch: welcomeWebSearch,
      tools: welcomeTools,
    };
    setWelcomeMessage('');
    setWelcomeImages([]);
    setWelcomeAttachmentMeta([]);
    setWelcomeAllowExternalMedia(false);
    setWelcomeWebSearch(false);
    setWelcomeTools(DEFAULT_COMPOSER_TOOLS);

    // Create a new session and navigate to it
    let newSession: ChatSession | undefined;
    try {
      newSession = await createSession(
        fallbackSelection.model,
        undefined,
        fallbackSelection.model.startsWith('persona:')
          ? fallbackSelection.model.slice('persona:'.length)
          : undefined,
        fallbackSelection.providerType,
        fallbackSelection.providerId
      );
    } catch {
      newSession = undefined;
    }
    if (!newSession) {
      sessionStorage.removeItem('pendingMessage');
      setWelcomeMessage(draft.message);
      setWelcomeImages(draft.images);
      setWelcomeAllowExternalMedia(draft.allowExternalMedia);
      setWelcomeExecutionMode(draft.executionMode);
      setWelcomeWebSearch(draft.webSearch);
      setWelcomeTools(draft.tools);
      // The store reports thrown errors itself; a bare failure is silent.
      if (!useChatStore.getState().error) {
        toast.error(t('chat.toasts.createFailed'));
      }
      return;
    }
    // Carry the settings chosen before the session existed onto it.
    await applyDraftSessionSettings(newSession);
    navigate(`/c/${newSession.id}`, { replace: true });
  };

  /**
   * Moves the welcome screen's draft settings onto a newly created session:
   * its system prompt as the leading message, its sampling as session
   * overrides. Cleared afterwards so the next new chat starts fresh.
   */
  const applyDraftSessionSettings = useCallback(
    async (session: ChatSession) => {
      const draft = useChatStore.getState().draftSessionSettings;
      const prompt = draft.systemPrompt?.trim();
      const options = draft.generationOptions;
      const decisionQuestions = draft.decisionQuestions;
      const workEnabled = draft.workEnabled === true;

      if (!prompt && !options && !decisionQuestions && !workEnabled) return;

      const messages = prompt
        ? [
            {
              id: generateId(),
              role: 'system' as const,
              content: prompt,
              timestamp: Date.now(),
            },
            ...session.messages.filter(message => message.role !== 'system'),
          ]
        : session.messages;

      try {
        if (prompt || options || decisionQuestions) {
          const response = await chatApi.updateSession(session.id, {
            messages,
            settings:
              options || decisionQuestions || workEnabled
                ? {
                    ...(options ? { generationOptions: options } : {}),
                    ...(decisionQuestions ? { decisionQuestions } : {}),
                    ...(workEnabled ? { workEnabled: true } : {}),
                  }
                : undefined,
          } as Partial<ChatSession>);

          if (response.success && response.data) {
            const updated = response.data;
            useChatStore.setState(state => ({
              sessions: state.sessions.map(item =>
                item.id === updated.id ? updated : item
              ),
              currentSession:
                state.currentSession?.id === updated.id
                  ? updated
                  : state.currentSession,
            }));
          }
        }
        if (workEnabled) {
          const wsRes = await chatApi.setSessionWorkspace(session.id, true);
          if (wsRes.success && wsRes.data) {
            syncWorkspaceIntoSessionStore(session.id, wsRes.data);
          }
        }
      } catch (error) {
        logger.error('Failed to apply chat settings to the new session', error);
      } finally {
        useChatStore.getState().setDraftSessionSettings({});
      }
    },
    [syncWorkspaceIntoSessionStore]
  );

  const handleWelcomeKeyDown = (e: React.KeyboardEvent) => {
    if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return;
    if (welcomeSuggestionsRef.current?.handleKeyDown(e)) return;
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleWelcomeSubmit(e);
    }
  };

  const handleSelectWelcomeModelKey = (optionKey: string) => {
    const selection = chatModelSelectionFromKey(welcomeModels, optionKey);
    if (!selection) return;
    setSelectedModel(
      selection.model,
      selection.providerType,
      selection.providerId
    );
  };

  const handleCancelSupervisor = useCallback(async () => {
    const id = activeSupervisorIdRef.current;
    if (!id) return;
    try {
      await fusionApi.cancelSupervisorExecution(id);
    } catch {
      // Backend will return final state on completion.
    }
  }, []);

  const handleSendMessage = (
    message: string,
    images?: string[],
    format?: string | Record<string, unknown>,
    webSearch?: boolean,
    tools?: boolean,
    toolSelection?: { builtinTools?: string[]; serverIds?: string[] },
    compareTargets?: Array<{
      model: string;
      providerType?: string | null;
      providerId?: string | null;
    }>,
    executionMeta?: ComposerExecutionMeta,
    retryContext?: {
      userMessageId: string;
    }
  ) => {
    if (!currentSession) return;
    triggerHapticFeedback('impact');
    setFollowUps(null);

    const effectiveWorkspaceEnabled =
      !currentSession.isPrivate &&
      (executionMeta?.workspaceEnabled ??
        (currentSession.settings?.workEnabled === true ||
          workspaceSnapshot?.enabled === true));
    const effectiveWorkTaskId =
      currentSession.settings?.workTaskId || workspaceSnapshot?.workTaskId;

    if (
      executionMeta &&
      (executionMeta.mode === 'decision' || executionMeta.mode === 'fusion')
    ) {
      if (supervisorBusy) return;
      const executionId = `sup-${generateId()}`;
      const sessionId = currentSession.id;
      const userMessageId = retryContext?.userMessageId ?? generateId();
      const assistantMessageId = generateId();
      const modeChoice = executionMeta.mode;

      setLastSupervisorRequest({
        sessionId,
        message,
        images,
        userMessageId,
        mode: modeChoice,
        allowExternalMedia: executionMeta.allowExternalMedia,
        workspaceEnabled: effectiveWorkspaceEnabled,
        decisionConfig: executionMeta.decisionConfig,
        fusionConfig: executionMeta.fusionConfig,
      });
      activeSupervisorIdRef.current = executionId;
      setSupervisorBusy(true);
      setSupervisorError(null);
      setSupervisorExecution({
        executionId,
        mode: modeChoice === 'decision' ? 'decision_supervisor' : 'fusion',
        status: 'planning',
        createdAt: new Date().toISOString(),
        finishedAt: null,
        planSummary:
          modeChoice === 'decision'
            ? t('chat.progress.submittingDecision')
            : t('chat.progress.submittingFusion'),
        supervisorPrimaryKey: null,
        supervisorActualKey: null,
        supervisorBackupActivated: false,
        stoppingReason: '',
        correctionCyclesCompleted: 0,
        mockExecution: false,
        workers: [],
        finalOutput: null,
        events: [],
      });

      if (!retryContext?.userMessageId) {
        addMessage(sessionId, {
          id: userMessageId,
          role: 'user',
          content: message,
          images,
        });
      }
      addMessage(sessionId, {
        id: assistantMessageId,
        role: 'assistant',
        content: '',
      });

      let stopSse: (() => void) | null = null;
      const startFallbackPolling = () => {
        if (supervisorPollTimerRef.current !== null) return;
        supervisorPollTimerRef.current = window.setInterval(() => {
          if (activeSupervisorIdRef.current !== executionId) return;
          void fusionApi
            .getSupervisorExecution(executionId)
            .then(snapshot => {
              if (
                activeSupervisorIdRef.current === executionId &&
                snapshot.success &&
                snapshot.data
              ) {
                setSupervisorExecution(snapshot.data);
              }
            })
            .catch(() => {
              // Execution may not have flushed its initial record yet.
            });
        }, 650);
      };
      const stopPolling = () => {
        if (stopSse) {
          stopSse();
          stopSse = null;
        }
        if (supervisorPollTimerRef.current !== null) {
          window.clearInterval(supervisorPollTimerRef.current);
          supervisorPollTimerRef.current = null;
        }
      };
      stopPolling();
      stopSse = fusionApi.streamExecution(executionId, {
        onSnapshot: snapshot => {
          if (activeSupervisorIdRef.current === executionId) {
            setSupervisorExecution(snapshot);
          }
        },
        onError: () => {
          if (activeSupervisorIdRef.current === executionId) {
            startFallbackPolling();
          }
        },
      });

      const decisionFocus = executionMeta.decisionConfig?.taskFocus;
      const decisionRequiredCaps =
        decisionFocus === 'coding'
          ? (['coding'] as const)
          : decisionFocus === 'vision'
            ? (['vision'] as const)
            : decisionFocus === 'research'
              ? (['reasoning'] as const)
              : undefined;

      const runPromise =
        modeChoice === 'decision'
          ? fusionApi.executeDecisionSupervisor({
              prompt: message,
              executionId,
              sessionId,
              userMessageId,
              assistantMessageId,
              images,
              allowExternalMedia: executionMeta.allowExternalMedia,
              workspaceEnabled: effectiveWorkspaceEnabled,
              ...(executionMeta.decisionConfig?.supervisorPrimaryKey
                ? {
                    supervisorPrimaryKey:
                      executionMeta.decisionConfig.supervisorPrimaryKey,
                  }
                : {}),
              ...(decisionRequiredCaps
                ? { requiredCapabilities: [...decisionRequiredCaps] }
                : {}),
              ...(effectiveWorkTaskId
                ? { workTaskId: effectiveWorkTaskId }
                : {}),
            })
          : fusionApi.executeFusionOrchestration({
              prompt: message,
              executionId,
              sessionId,
              userMessageId,
              assistantMessageId,
              images,
              allowExternalMedia: executionMeta.allowExternalMedia,
              workspaceEnabled: effectiveWorkspaceEnabled,
              ...(executionMeta.fusionConfig?.modelKeys?.length
                ? { workerPoolKeys: executionMeta.fusionConfig.modelKeys }
                : {}),
              ...(executionMeta.fusionConfig?.proposerCount
                ? { maxConcurrency: executionMeta.fusionConfig.proposerCount }
                : {}),
              ...(executionMeta.fusionConfig?.includeJudge !== undefined
                ? { includeJudge: executionMeta.fusionConfig.includeJudge }
                : {}),
              includeSynthesis:
                executionMeta.fusionConfig?.includeSynthesis !== false,
              ...(effectiveWorkTaskId
                ? { workTaskId: effectiveWorkTaskId }
                : {}),
            });

      void runPromise
        .then(res => {
          stopPolling();
          if (res.success && res.data) {
            const record = res.data;
            setSupervisorExecution(record);
            const fallbackText =
              record.finalOutput?.trim() ||
              record.stoppingReason ||
              `Execution ${record.status}.`;
            const persistedAssistant = record.sessionMessage;
            const persistedUser = record.userMessage;

            useChatStore.setState(state => {
              const patchSession = (session: ChatSession): ChatSession => {
                if (session.id !== sessionId) return session;
                const nextMessages = session.messages.map(msg => {
                  if (persistedUser && msg.id === userMessageId) {
                    return persistedUser;
                  }
                  if (msg.id === assistantMessageId) {
                    if (persistedAssistant) {
                      return persistedAssistant;
                    }
                    return {
                      ...msg,
                      content: fallbackText,
                      model:
                        record.supervisorActualKey ||
                        record.supervisorPrimaryKey ||
                        msg.model,
                      providerMetadata: {
                        executionMode: modeChoice,
                        executionId: record.executionId,
                        status: record.status,
                        supervisorBackupActivated:
                          record.supervisorBackupActivated,
                        partialOutput: record.status !== 'completed',
                      },
                    };
                  }
                  return msg;
                });
                return {
                  ...session,
                  ...(record.workspace?.workTaskId
                    ? {
                        settings: {
                          ...session.settings,
                          workEnabled: true,
                          workTaskId: record.workspace.workTaskId,
                        },
                      }
                    : {}),
                  messages: nextMessages,
                  updatedAt: Date.now(),
                };
              };
              return {
                sessions: state.sessions.map(patchSession),
                currentSession: state.currentSession
                  ? patchSession(state.currentSession)
                  : null,
              };
            });

            if (record.workspace?.workTaskId) {
              setWorkspaceRefreshNonce(n => n + 1);
            }

            if (record.status === 'failed') {
              setSupervisorError(
                record.error ||
                  record.stoppingReason ||
                  t('chat.toasts.generationFailed')
              );
            }
          } else {
            const errMsg = res.error || t('chat.toasts.generationFailed');
            setSupervisorError(errMsg);
            updateMessage(sessionId, assistantMessageId, `Error: ${errMsg}`);
          }
        })
        .catch((err: unknown) => {
          stopPolling();
          const maybeResponseErr = (
            err as { response?: { data?: { error?: string } } }
          )?.response?.data?.error;
          const errMsg =
            maybeResponseErr ||
            (err instanceof Error ? err.message : t('chat.toasts.sendFailed'));
          setSupervisorError(errMsg);
          updateMessage(sessionId, assistantMessageId, `Error: ${errMsg}`);
        })
        .finally(() => {
          stopPolling();
          if (activeSupervisorIdRef.current === executionId) {
            activeSupervisorIdRef.current = null;
          }
          setSupervisorBusy(false);
        });
      return;
    }

    setSupervisorExecution(null);
    setSupervisorError(null);
    sendMessage(
      message,
      images,
      format,
      webSearch,
      tools,
      toolSelection,
      compareTargets,
      executionMeta?.allowExternalMedia,
      executionMeta?.mode === 'auto' ? 'auto' : 'direct',
      effectiveWorkspaceEnabled
    );
  };

  useEffect(() => {
    handleSendMessageRef.current = handleSendMessage;
  });

  const currentSessionIdForFork = currentSession?.id;
  const handleFork = useCallback(
    async (messageId: string) => {
      if (!currentSessionIdForFork) return;
      try {
        const response = await chatApi.forkSession(currentSessionIdForFork, {
          messageId,
        });
        if (response.success && response.data) {
          const fork = response.data;
          useChatStore.setState(state => ({
            sessions: [fork, ...state.sessions],
          }));
          toast.success(t('chat.fork.created'));
          navigate(`/c/${fork.id}`);
        } else {
          toast.error(response.error || t('chat.fork.failed'));
        }
      } catch (error) {
        logger.error('Failed to fork the chat:', error);
        toast.error(t('chat.fork.failed'));
      }
    },
    [currentSessionIdForFork, navigate, t]
  );

  if (!currentSession) {
    const welcomeAttachmentItems = ensureAttachmentItems(
      welcomeImages,
      welcomeAttachmentMeta
    );
    const handleStarterAction = (
      id: 'code' | 'image' | 'research' | 'chat'
    ) => {
      if (id === 'code') {
        setWelcomeExecutionMode('decision');
        setWelcomeExecutionBehavior('agent');
        setWelcomeWorkspaceEnabled(true);
        setWelcomeDecisionConfig(prev => ({
          ...prev,
          taskFocus: 'coding',
          useWorkspace: true,
        }));
        welcomeTextareaRef.current?.focus();
      } else if (id === 'image') {
        setWelcomeExecutionMode('auto');
        welcomeImageInputRef.current?.click();
      } else if (id === 'research') {
        setWelcomeExecutionMode('auto');
        if (welcomeWebSearchAllowed) setWelcomeWebSearch(true);
        welcomeTextareaRef.current?.focus();
      } else {
        setWelcomeExecutionMode('auto');
        setWelcomeExecutionBehavior('ask');
        setWelcomeWorkspaceEnabled(false);
        welcomeTextareaRef.current?.focus();
      }
    };

    const starterActions = [
      {
        id: 'code' as const,
        icon: Code2,
        titleKey: 'chat.composer.starterCodeTitle',
        descKey: 'chat.composer.starterCodeDesc',
      },
      {
        id: 'image' as const,
        icon: ImageIcon,
        titleKey: 'chat.composer.starterImageTitle',
        descKey: 'chat.composer.starterImageDesc',
      },
      {
        id: 'research' as const,
        icon: Globe,
        titleKey: 'chat.composer.starterResearchTitle',
        descKey: 'chat.composer.starterResearchDesc',
      },
      {
        id: 'chat' as const,
        icon: MessageSquare,
        titleKey: 'chat.composer.starterChatTitle',
        descKey: 'chat.composer.starterChatDesc',
      },
    ];

    return (
      <div className='flex h-full min-h-0 flex-1'>
        <div className='relative h-full min-w-0 flex-1 overflow-y-auto overflow-x-hidden px-4 py-16 sm:px-8 sm:py-20'>
          <button
            onClick={() => setControlsOpen(open => !open)}
            className={cn(
              'absolute inset-e-4 top-4 z-10 flex h-9 w-9 items-center justify-center rounded-full border border-line bg-surface/70 text-ink-muted backdrop-blur-md transition-colors hover:bg-interactive-hover hover:text-ink sm:inset-e-6 sm:top-6 dark:border-white/10 dark:bg-dark-200/70',
              controlsOpen && 'text-primary-600 dark:text-primary-400'
            )}
            type='button'
            title={t('chat.controls.title')}
            aria-label={t('chat.controls.title')}
            aria-expanded={controlsOpen}
          >
            <SlidersHorizontal className='h-4 w-4' />
          </button>

          <button
            onClick={() => startPrivateSession()}
            disabled={
              (!selectedModel && models.length === 0) ||
              (Boolean(selectedModel) && !selectedModelAvailable)
            }
            className='absolute inset-e-15 top-4 z-10 flex items-center gap-2 rounded-full border border-line bg-surface/70 px-3 py-2 text-xs font-medium text-ink-muted backdrop-blur-md transition-colors hover:bg-interactive-hover hover:text-ink disabled:cursor-not-allowed disabled:opacity-50 sm:inset-e-17 sm:top-6 dark:border-white/10 dark:bg-dark-200/70'
            title={t('chat.session.privateTooltip')}
          >
            <Ghost className='h-3.5 w-3.5' />
            <span>{t('chat.session.incognito', 'Incognito Chat')}</span>
          </button>

          <div className='relative z-1 mx-auto flex min-h-full w-full max-w-3xl flex-col items-center justify-center'>
            <div
              key={welcomePrompt.id}
              className='mb-6 flex flex-col items-center text-center animate-fade-in'
              aria-live='polite'
            >
              <div className='mb-2.5 flex items-center justify-center gap-2.5'>
                <LogoMark
                  size='sm'
                  label={null}
                  className='h-8 w-8 shrink-0 p-0 text-ink'
                />
                <h1 className='max-w-2xl text-balance text-[clamp(1.6rem,3vw,2.15rem)] font-medium leading-tight tracking-[-0.02em] text-ink rtl:tracking-normal'>
                  {welcomePrompt.title}
                </h1>
              </div>
              <p className='max-w-lg text-balance text-[14px] leading-relaxed text-ink-subtle'>
                {welcomePrompt.subtitle}
              </p>
            </div>

            {welcomeModels.length > 0 ? (
              <div className='w-full space-y-5'>
                {/* Compact optional starter cards */}
                <div className='grid grid-cols-2 gap-2 sm:grid-cols-4'>
                  {starterActions.map(card => {
                    const Icon = card.icon;
                    return (
                      <button
                        key={card.id}
                        type='button'
                        data-testid={`starter-card-${card.id}`}
                        onClick={() => handleStarterAction(card.id)}
                        className='group flex items-start gap-2.5 rounded-xl border border-line bg-surface/80 p-2.5 text-start transition-colors duration-150 hover:border-primary-500/45 hover:bg-primary-500/6 dark:border-white/10 dark:bg-dark-100/80 dark:hover:border-primary-400/50 dark:hover:bg-primary-500/10'
                      >
                        <span className='mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-surface-subtle text-ink-muted transition-colors group-hover:bg-primary-500/15 group-hover:text-primary-600 dark:bg-dark-200 dark:group-hover:text-primary-300'>
                          <Icon className='h-3.5 w-3.5' aria-hidden='true' />
                        </span>
                        <span className='min-w-0'>
                          <span className='block truncate text-[12px] font-medium text-ink'>
                            {t(card.titleKey)}
                          </span>
                          <span className='block truncate text-[10.5px] text-ink-subtle'>
                            {t(card.descKey)}
                          </span>
                        </span>
                      </button>
                    );
                  })}
                </div>

                {welcomeRequiresExternalConsent && (
                  <label
                    data-testid='welcome-external-media-consent'
                    className='flex cursor-pointer items-start gap-2 rounded-xl border border-amber-500/35 bg-amber-50/75 px-3 py-2 text-[11px] text-amber-900 dark:bg-amber-950/35 dark:text-amber-200'
                  >
                    <input
                      type='checkbox'
                      checked={welcomeAllowExternalMedia}
                      onChange={e =>
                        setWelcomeAllowExternalMedia(e.target.checked)
                      }
                      className='mt-0.5 rounded border-amber-500/50 text-primary-600 focus:ring-primary-500'
                    />
                    <span>
                      {t('chat.input.externalMediaConsent', {
                        target:
                          welcomeExecutionMode === 'direct'
                            ? selectedProviderId ||
                              selectedModelEntry?.name ||
                              t('chat.modes.direct')
                            : t(`chat.modes.${welcomeExecutionMode}`),
                      })}
                    </span>
                  </label>
                )}

                {welcomeIsDecisionModel && (
                  <DecisionQuestionsBar
                    questions={draftSessionSettings.decisionQuestions}
                    onSave={questions =>
                      setDraftSessionSettings({
                        ...useChatStore.getState().draftSessionSettings,
                        decisionQuestions: questions,
                      })
                    }
                  />
                )}

                <form onSubmit={handleWelcomeSubmit}>
                  <div
                    data-composer-box=''
                    onDragOver={e => {
                      if (e.dataTransfer.types.includes('Files')) {
                        e.preventDefault();
                        if (!welcomeDragOver) setWelcomeDragOver(true);
                      }
                    }}
                    onDragLeave={e => {
                      if (
                        e.currentTarget.contains(e.relatedTarget as Node | null)
                      ) {
                        return;
                      }
                      setWelcomeDragOver(false);
                    }}
                    onDrop={e => {
                      e.preventDefault();
                      setWelcomeDragOver(false);
                      void ingestWelcomeFiles(
                        collectFilesFromDrop(e.dataTransfer)
                      );
                    }}
                    className={cn(
                      composerSurfaceClass,
                      welcomeDragOver && composerDragOverClass
                    )}
                  >
                    {/* Attachments ABOVE input */}
                    <ComposerAttachments
                      items={welcomeAttachmentItems}
                      onRemove={idx => {
                        setWelcomeImages(prev => {
                          const next = prev.filter((_, i) => i !== idx);
                          if (next.length === 0) {
                            setWelcomeAllowExternalMedia(false);
                          }
                          return next;
                        });
                        setWelcomeAttachmentMeta(prev =>
                          prev.filter((_, i) => i !== idx)
                        );
                      }}
                    />

                    <ComposerSuggestions
                      ref={welcomeSuggestionsRef}
                      message={welcomeMessage}
                      onApply={next => {
                        setWelcomeMessage(next);
                        welcomeTextareaRef.current?.focus();
                      }}
                    />

                    <CodeAwareTextarea
                      ref={welcomeTextareaRef}
                      value={welcomeMessage}
                      onChange={(e: React.ChangeEvent<HTMLTextAreaElement>) =>
                        setWelcomeMessage(e.target.value)
                      }
                      onKeyDown={handleWelcomeKeyDown}
                      onPaste={handleWelcomePaste}
                      placeholder={t('chat.input.messagePlaceholder')}
                      aria-label={t('chat.input.messagePlaceholder')}
                      className='m-0! block w-full min-h-8 max-h-[160px] resize-none rounded-none! border-0! bg-transparent! px-1.5! pt-1! pb-1.5! shadow-none! scrollbar-thin scrollbar-thumb-gray-300 placeholder:text-ink-subtle focus:border-0! focus:bg-transparent! focus:shadow-none! focus:ring-0! dark:scrollbar-thumb-dark-400 text-[0.9rem] leading-relaxed touch-manipulation'
                      rows={1}
                    />

                    {/* Exact compact toolbar: [Attach] ... [Mode/Model] [Capabilities] [Send] */}
                    <div className='flex items-center gap-1'>
                      <button
                        type='button'
                        data-testid='welcome-attach-button'
                        disabled={welcomeUploadingDocument}
                        onClick={() => welcomeImageInputRef.current?.click()}
                        className={cn(
                          'relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-ink-muted transition-colors hover:bg-interactive-hover hover:text-ink focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-primary-500/40 touch-manipulation',
                          welcomeImages.length > 0 &&
                            'text-primary-600 dark:text-primary-400'
                        )}
                        title={t('chat.input.attachImages')}
                        aria-label={t('chat.input.attachImages')}
                      >
                        <Paperclip className='h-4 w-4' aria-hidden='true' />
                        {welcomeImages.length > 0 && (
                          <span
                            aria-hidden='true'
                            className='absolute top-1 inset-e-1 h-1.5 w-1.5 rounded-full bg-primary-500 dark:bg-primary-400'
                          />
                        )}
                      </button>

                      <input
                        ref={welcomeImageInputRef}
                        type='file'
                        accept={`${SUPPORTED_IMAGE_MIME_TYPES.join(',')},${UPLOAD_ACCEPT_ATTRIBUTE}`}
                        multiple
                        className='hidden'
                        onChange={event =>
                          void handleWelcomeImageFilesSelected(event)
                        }
                      />
                      <input
                        ref={welcomeDocumentInputRef}
                        type='file'
                        accept={UPLOAD_ACCEPT_ATTRIBUTE}
                        className='hidden'
                        onChange={event =>
                          void handleWelcomeDocumentSelected(event)
                        }
                      />

                      <div className='min-w-0 flex-1' />

                      <UnifiedModeModelSelector
                        executionMode={welcomeExecutionMode}
                        onExecutionModeChange={setWelcomeExecutionMode}
                        models={welcomeModels}
                        selectedModelKey={selectedModelKey}
                        onSelectModelKey={handleSelectWelcomeModelKey}
                        decisionConfig={welcomeDecisionConfig}
                        onDecisionConfigChange={next => {
                          setWelcomeDecisionConfig(next);
                          if (next.useWorkspace !== undefined) {
                            setWelcomeWorkspaceEnabled(next.useWorkspace);
                          }
                        }}
                        fusionConfig={welcomeFusionConfig}
                        onFusionConfigChange={setWelcomeFusionConfig}
                        initialPrompt={welcomeMessage}
                        onUseFusionSynthesis={text => setWelcomeMessage(text)}
                        isDecisionModel={welcomeIsDecisionModel}
                      />

                      <CapabilitiesPopover
                        thinkingAvailable={welcomeThinkingAvailable}
                        thinkingValue={welcomeThinking}
                        inheritedThinking={welcomeInheritedThinking}
                        onThinkingChange={setWelcomeThinking}
                        executionBehavior={welcomeExecutionBehavior}
                        onExecutionBehaviorChange={behavior => {
                          setWelcomeExecutionBehavior(behavior);
                          setWelcomeWorkspaceEnabled(behavior === 'agent');
                        }}
                        webSearchAvailable={
                          welcomeWebSearchAllowed && !welcomeIsDecisionModel
                        }
                        webSearchActive={welcomeWebSearch}
                        onWebSearchChange={setWelcomeWebSearch}
                        isDecisionModel={welcomeIsDecisionModel}
                        composerTools={welcomeTools}
                        onComposerToolsChange={setWelcomeTools}
                      />

                      <Button
                        type='submit'
                        variant='primary'
                        size='sm'
                        data-testid='welcome-send-button'
                        disabled={
                          !welcomeMessage.trim() ||
                          welcomeModels.length === 0 ||
                          (welcomeExecutionMode === 'direct' &&
                            (!selectedModel || !selectedModelAvailable))
                        }
                        className={composerSendButtonClass}
                        title={t('chat.input.sendMessage')}
                        aria-label={t('chat.input.sendMessage')}
                      >
                        <ArrowUp className='h-4 w-4' />
                      </Button>
                    </div>
                  </div>
                </form>

                <p className='text-center text-[10px] leading-relaxed text-ink-subtle'>
                  {welcomeAssistantName
                    ? t('chat.footer.disclaimerNamed', {
                        name: welcomeAssistantName,
                      })
                    : t('chat.footer.disclaimer')}
                </p>
              </div>
            ) : (
              <div className='flex w-full max-w-lg flex-col items-center gap-4'>
                <p className='text-center text-sm leading-relaxed text-gray-600 dark:text-dark-700'>
                  {t('chat.model.connectDescription')}
                </p>
                <ConnectModels variant='inline' />
              </div>
            )}
          </div>
        </div>

        <ChatControlsPanel
          draftModel={selectedModel}
          open={controlsOpen}
          onClose={() => setControlsOpen(false)}
        />
      </div>
    );
  }

  return (
    <div className='relative flex h-full flex-col'>
      <div className='relative z-10 flex h-full flex-col'>
        {/* One slim header row: private mode or the fork origin at the
            start, chat controls at the end. The persona is shown and changed
            in the composer's model picker. */}
        <div
          data-testid='chat-session-header'
          className='flex h-11 shrink-0 items-center gap-2 ps-4 pe-3'
        >
          {currentSession?.isPrivate && (
            <div className='flex min-w-0 items-center gap-2 text-gray-500 dark:text-dark-600'>
              <Ghost className='h-3.5 w-3.5 shrink-0' />
              <span className='shrink-0 text-xs font-medium'>
                {t('chat.session.privateMode')}
              </span>
              <span className='hidden truncate text-[11px] text-ink-subtle sm:inline'>
                — {t('chat.session.privateDescription')}
              </span>
            </div>
          )}
          {currentSession.settings?.forkedFrom && (
            <button
              type='button'
              onClick={() =>
                navigate(`/c/${currentSession.settings!.forkedFrom!.sessionId}`)
              }
              className='flex min-w-0 items-center gap-1.5 rounded-full border border-black/[0.07] bg-surface/70 px-3 py-1 text-[11px] text-gray-500 transition-colors hover:text-gray-800 dark:border-white/8 dark:bg-dark-200/70 dark:text-dark-600 dark:hover:text-dark-900'
              data-testid='forked-from-banner'
            >
              <GitFork className='h-3 w-3 shrink-0' />
              <span className='truncate'>
                {t('chat.fork.origin', {
                  title:
                    currentSession.settings.forkedFrom.title ||
                    t('chat.fork.originUnknown'),
                })}
              </span>
            </button>
          )}
          <div className='min-w-0 flex-1' />
          {!currentSession?.isPrivate &&
            (Boolean(currentSession.settings?.workTaskId) ||
              workspaceSnapshot?.enabled === true) && (
              <button
                onClick={() => {
                  setInsightTab('files');
                  setWorkspaceDrawerOpen(true);
                }}
                data-testid='header-workspace-button'
                className={cn(
                  'flex h-8 shrink-0 items-center gap-1.5 rounded-full border border-line bg-surface/65 px-2.5 text-[11px] font-medium text-ink-muted backdrop-blur-md transition-colors hover:bg-interactive-hover hover:text-ink dark:border-white/10 dark:bg-dark-200/65',
                  workspaceDrawerOpen &&
                    insightTab === 'files' &&
                    'border-primary-500/40 text-primary-600 dark:text-primary-400'
                )}
                type='button'
                title={t('chat.workspaceInline.openProject')}
                aria-label={t('chat.workspaceInline.openProject')}
                aria-expanded={workspaceDrawerOpen && insightTab === 'files'}
              >
                <FolderCode className='h-3.5 w-3.5 shrink-0' />
                <span className='hidden sm:inline'>
                  {t('chat.workspaceInline.openProject')}
                </span>
              </button>
            )}
          <button
            onClick={() => setWorkspaceDrawerOpen(open => !open)}
            data-testid='header-insight-button'
            className={cn(
              'flex h-8 shrink-0 items-center gap-1.5 rounded-full border border-line bg-surface/65 px-2.5 text-[11px] font-medium text-ink-muted backdrop-blur-md transition-colors hover:bg-interactive-hover hover:text-ink dark:border-white/10 dark:bg-dark-200/65',
              workspaceDrawerOpen &&
                'border-primary-500/40 text-primary-600 dark:text-primary-400'
            )}
            type='button'
            title={t('chat.insight.title')}
            aria-label={t('chat.insight.title')}
            aria-expanded={workspaceDrawerOpen}
          >
            {workspaceDrawerOpen ? (
              <PanelRightClose className='h-3.5 w-3.5 shrink-0' />
            ) : (
              <PanelRightOpen className='h-3.5 w-3.5 shrink-0' />
            )}
            <span className='hidden sm:inline'>
              {t('chat.insight.tabs.insight')}
            </span>
          </button>
          <button
            onClick={() => setControlsOpen(open => !open)}
            className={cn(
              'flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-black/[0.07] bg-surface/65 text-gray-500 backdrop-blur-md transition-colors duration-150 hover:bg-surface-raised hover:text-gray-950 dark:border-white/8 dark:bg-dark-200/65 dark:text-dark-600 dark:hover:bg-dark-200 dark:hover:text-dark-950',
              controlsOpen && 'text-primary-600 dark:text-primary-400'
            )}
            type='button'
            title={t('chat.controls.title')}
            aria-label={t('chat.controls.title')}
            aria-expanded={controlsOpen}
          >
            <SlidersHorizontal className='h-3.5 w-3.5' />
          </button>
        </div>
        <div className='flex min-h-0 flex-1'>
          <div className='relative flex min-w-0 flex-1 flex-col'>
            <ChatMessages
              messages={currentSession.messages}
              streamingMessage={streamingMessage}
              streamingThinking={streamingThinking}
              streamingMessageId={streamingMessageId}
              isStreaming={isStreaming}
              toolActivities={toolActivities}
              activeToolCalls={activeToolCalls}
              pendingToolApproval={pendingToolApproval}
              onDecideToolApproval={decideToolApproval}
              onRegenerate={regenerateLastMessage}
              onSelectBranch={selectBranch}
              onEditResend={editAndResendMessage}
              onFork={handleFork}
              followUpSuggestions={followUpSuggestions}
              onFollowUpSelect={suggestion => handleSendMessage(suggestion)}
              className='flex-1'
            />
            {(isStreaming ||
              generationProgress ||
              supervisorExecution ||
              supervisorError) && (
              <div className='mx-auto w-full max-w-3xl px-4 wide:max-w-none'>
                <ChatProgressStatus
                  session={currentSession}
                  modeHint={
                    lastSupervisorRequest?.sessionId === currentSession.id
                      ? lastSupervisorRequest.mode === 'fusion'
                        ? 'fusion'
                        : lastSupervisorRequest.mode === 'decision'
                          ? 'decision'
                          : 'auto'
                      : undefined
                  }
                  phase={generationProgress?.phase}
                  summary={generationProgress?.summary}
                  isStreaming={isStreaming}
                  streamingThinking={streamingThinking}
                  execution={supervisorExecution}
                  toolActivities={toolActivities}
                  activeToolCalls={activeToolCalls}
                  workspaceSnapshot={workspaceSnapshot}
                  error={supervisorError ?? generationProgress?.error}
                  onOpenInsight={() => {
                    setInsightTab('insight');
                    setWorkspaceDrawerOpen(true);
                  }}
                  onCancel={
                    supervisorBusy
                      ? () => void handleCancelSupervisor()
                      : undefined
                  }
                  onRetry={
                    supervisorError &&
                    !supervisorBusy &&
                    lastSupervisorRequest?.sessionId === currentSession.id
                      ? () => {
                          const prev = lastSupervisorRequest;
                          if (!prev) return;
                          handleSendMessage(
                            prev.message,
                            prev.images,
                            undefined,
                            undefined,
                            undefined,
                            undefined,
                            undefined,
                            {
                              mode: prev.mode,
                              allowExternalMedia: prev.allowExternalMedia,
                              workspaceEnabled: prev.workspaceEnabled,
                              decisionConfig: prev.decisionConfig,
                              fusionConfig: prev.fusionConfig,
                            },
                            { userMessageId: prev.userMessageId }
                          );
                        }
                      : generationProgress?.error && !supervisorExecution
                        ? () => void regenerateLastMessage()
                        : undefined
                  }
                />
              </div>
            )}
            {currentSession?.shared ? (
              <div
                className='mx-auto mb-4 w-full max-w-3xl rounded-xl border wide:max-w-none border-black/6 bg-black/2 px-4 py-3 text-center text-[13px] text-gray-500 dark:border-white/8 dark:bg-white/3 dark:text-dark-600'
                data-testid='chat-shared-readonly'
              >
                {t('chat.sharedReadOnly', {
                  owner: currentSession.shared.ownerUserId,
                })}
              </div>
            ) : (
              <ChatInput
                onSendMessage={handleSendMessage}
                onStopGeneration={
                  supervisorBusy
                    ? () => void handleCancelSupervisor()
                    : stopGeneration
                }
                onCancelComparison={cancelComparison}
                onOpenVoiceMode={() => setVoiceModeOpen(true)}
                disabled={!currentSession}
                supervisorBusy={supervisorBusy}
                workspaceEnabled={
                  currentSession.settings?.workEnabled === true ||
                  workspaceSnapshot?.enabled === true
                }
                workspaceOpen={workspaceDrawerOpen}
                onToggleWorkspace={() =>
                  void handleSetWorkspaceEnabled(
                    !(
                      currentSession.settings?.workEnabled === true ||
                      workspaceSnapshot?.enabled === true
                    )
                  )
                }
                onOpenWorkspaceDrawer={() =>
                  setWorkspaceDrawerOpen(open => !open)
                }
              />
            )}
          </div>
          {voiceModeOpen && currentSession && (
            <VoiceModeOverlay
              onClose={() => setVoiceModeOpen(false)}
              onSendMessage={text => handleSendMessage(text)}
              isStreaming={isStreaming}
              lastAssistantMessage={lastAssistantMessage}
            />
          )}
          {currentSession && (
            <InsightWorkspacePanel
              session={currentSession}
              open={workspaceDrawerOpen}
              activeTab={insightTab}
              onTabChange={setInsightTab}
              onClose={() => setWorkspaceDrawerOpen(false)}
              modeHint={
                lastSupervisorRequest?.sessionId === currentSession.id
                  ? lastSupervisorRequest.mode === 'fusion'
                    ? 'fusion'
                    : lastSupervisorRequest.mode === 'decision'
                      ? 'decision'
                      : 'auto'
                  : undefined
              }
              phase={generationProgress?.phase}
              summary={generationProgress?.summary}
              error={supervisorError ?? generationProgress?.error}
              isStreaming={isStreaming}
              streamingThinking={streamingThinking}
              execution={supervisorExecution}
              toolActivities={toolActivities}
              activeToolCalls={activeToolCalls}
              workspaceSnapshot={workspaceSnapshot}
              workspaceLoading={workspaceLoading}
              workspaceToggling={workspaceToggling}
              refreshNonce={workspaceRefreshNonce}
              requestedFilePath={requestedFilePath}
              onToggleWorkspaceEnabled={handleSetWorkspaceEnabled}
              onSnapshotChange={snap =>
                syncWorkspaceIntoSessionStore(currentSession.id, snap)
              }
            />
          )}
          <ChatControlsPanel
            session={currentSession}
            open={controlsOpen}
            onClose={() => setControlsOpen(false)}
          />
        </div>
      </div>
    </div>
  );
};

export default ChatPage;
