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

import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Bot,
  Globe,
  MessageSquare,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Wrench,
  X,
} from 'lucide-react';
import type { ThinkingPreference } from '@/types';
import { cn } from '@/utils';
import type { ComposerToolsValue } from './composerTools';
import { ComposerToolsMenu } from './ComposerToolsMenu';
import { ChatAgentLauncher } from '@/components/agents/ChatAgentLauncher';

export type ExecutionBehavior = 'ask' | 'agent' | 'manual';
export type CapabilitiesExecutionMode =
  'direct' | 'auto' | 'decision' | 'fusion';

interface CapabilitiesPopoverProps {
  executionMode?: CapabilitiesExecutionMode;
  thinkingAvailable: boolean;
  supportsMaxThinking?: boolean;
  thinkingValue: ThinkingPreference | null | undefined;
  inheritedThinking?: ThinkingPreference | null;
  onThinkingChange: (value: ThinkingPreference | null) => void;
  executionBehavior: ExecutionBehavior;
  onExecutionBehaviorChange: (behavior: ExecutionBehavior) => void;
  webSearchAvailable: boolean;
  webSearchActive: boolean;
  webSearchDisabledReason?: string;
  onWebSearchChange: (active: boolean) => void;
  isPrivateSession?: boolean;
  isDecisionModel?: boolean;
  composerTools?: ComposerToolsValue;
  onComposerToolsChange?: (value: ComposerToolsValue) => void;
  sessionId?: string;
  defaultPrompt?: string;
  onAgentCompleted?: () => void;
  disabled?: boolean;
}

interface ThinkingOption {
  value: ThinkingPreference | null;
  labelKey: string;
}

export const CapabilitiesPopover: React.FC<CapabilitiesPopoverProps> = ({
  executionMode = 'direct',
  thinkingAvailable,
  supportsMaxThinking = false,
  thinkingValue,
  inheritedThinking = null,
  onThinkingChange,
  executionBehavior,
  onExecutionBehaviorChange,
  webSearchAvailable,
  webSearchActive,
  webSearchDisabledReason,
  onWebSearchChange,
  isPrivateSession = false,
  isDecisionModel = false,
  composerTools,
  onComposerToolsChange,
  sessionId,
  defaultPrompt,
  onAgentCompleted,
  disabled = false,
}) => {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (event: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        setOpen(false);
        rootRef.current?.querySelector<HTMLButtonElement>('button')?.focus();
      }
    };
    window.addEventListener('mousedown', handleOutside);
    window.addEventListener('keydown', handleKey);
    return () => {
      window.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('keydown', handleKey);
    };
  }, [open]);

  const thinkingOptions: ThinkingOption[] = [
    { value: null, labelKey: 'chat.composer.thinkingAuto' },
    { value: 'low', labelKey: 'chat.composer.thinkingLow' },
    { value: 'medium', labelKey: 'chat.composer.thinkingMedium' },
    { value: 'high', labelKey: 'chat.composer.thinkingHigh' },
    ...(supportsMaxThinking
      ? [
          {
            value: 'xhigh' as ThinkingPreference,
            labelKey: 'chat.composer.thinkingMax',
          },
        ]
      : []),
  ];

  const isSupervisorExecutionMode =
    executionMode === 'decision' || executionMode === 'fusion';
  const showThinkingControls =
    thinkingAvailable && !isDecisionModel && !isSupervisorExecutionMode;
  const showExecutionControls =
    !isPrivateSession && !isDecisionModel && !isSupervisorExecutionMode;
  const showToolsControls =
    !isPrivateSession && !isDecisionModel && !isSupervisorExecutionMode;
  const webSearchEffectiveEnabled =
    webSearchAvailable && !isDecisionModel && !isSupervisorExecutionMode;
  const activeThinking = thinkingValue ?? null;
  const hasActiveOverride =
    (showExecutionControls && executionBehavior !== 'ask') ||
    (webSearchEffectiveEnabled && webSearchActive) ||
    (showThinkingControls && activeThinking !== null);

  const behaviors: Array<{
    id: ExecutionBehavior;
    icon: React.FC<{ className?: string }>;
    titleKey: string;
    descKey: string;
  }> = [
    {
      id: 'ask',
      icon: MessageSquare,
      titleKey: 'chat.composer.execAsk',
      descKey: 'chat.composer.execAskDesc',
    },
    {
      id: 'agent',
      icon: Bot,
      titleKey: 'chat.composer.execAgent',
      descKey: 'chat.composer.execAgentDesc',
    },
    {
      id: 'manual',
      icon: ShieldCheck,
      titleKey: 'chat.composer.execManual',
      descKey: 'chat.composer.execManualDesc',
    },
  ];

  return (
    <div ref={rootRef} className='relative shrink-0'>
      <button
        type='button'
        disabled={disabled}
        data-testid='composer-capabilities-button'
        onClick={() => setOpen(prev => !prev)}
        aria-expanded={open}
        aria-haspopup='dialog'
        aria-label={t('chat.composer.capabilities')}
        title={t('chat.composer.capabilities')}
        className={cn(
          'relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-transparent text-ink-muted transition-colors duration-150 hover:bg-interactive-hover hover:text-ink disabled:opacity-40 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-primary-500/40 touch-manipulation',
          (open || hasActiveOverride) &&
            'border-primary-500/30 bg-primary-500/10 text-primary-600 dark:border-primary-400/35 dark:bg-primary-500/15 dark:text-primary-300'
        )}
      >
        <SlidersHorizontal className='h-4 w-4' aria-hidden='true' />
        {hasActiveOverride && (
          <span
            aria-hidden='true'
            className='absolute top-1 inset-e-1 h-1.5 w-1.5 rounded-full bg-primary-500 dark:bg-primary-400'
          />
        )}
      </button>

      {open && (
        <div
          role='dialog'
          data-testid='composer-capabilities-popover'
          aria-label={t('chat.composer.capabilities')}
          className='fixed inset-x-3 bottom-20 z-40 rounded-2xl border border-line bg-surface/98 p-3.5 shadow-xl backdrop-blur-xl sm:absolute sm:inset-x-auto sm:bottom-full sm:inset-e-0 sm:mb-2 sm:w-[340px] dark:border-white/12 dark:bg-dark-100/98'
        >
          <div className='mb-3 flex items-center justify-between gap-2 border-b border-line pb-2 dark:border-white/10'>
            <div className='flex items-center gap-2'>
              <Sparkles
                className='h-3.5 w-3.5 text-primary-500 dark:text-primary-400'
                aria-hidden='true'
              />
              <span className='text-xs font-semibold text-ink'>
                {t('chat.composer.capabilities')}
              </span>
            </div>
            <button
              type='button'
              onClick={() => setOpen(false)}
              aria-label={t('common.close')}
              className='flex h-6 w-6 items-center justify-center rounded-full text-ink-subtle hover:bg-interactive-hover hover:text-ink'
            >
              <X className='h-3.5 w-3.5' aria-hidden='true' />
            </button>
          </div>

          {/* Mode-specific hint for Decision / Fusion */}
          {isSupervisorExecutionMode && (
            <p
              data-testid='capabilities-mode-note'
              className='mb-3 rounded-lg border border-line/70 bg-surface-subtle/50 px-2.5 py-2 text-[11px] leading-snug text-ink-muted dark:border-white/10 dark:bg-dark-200/40'
            >
              {executionMode === 'decision'
                ? t('chat.composer.decisionManagedHint')
                : t('chat.composer.fusionManagedHint')}
            </p>
          )}

          {/* Thinking level */}
          {showThinkingControls && (
            <div className='mb-3.5'>
              <div className='mb-1.5 flex items-center justify-between'>
                <span className='text-[11px] font-medium text-ink-muted'>
                  {t('chat.composer.thinkingLevel')}
                </span>
                {activeThinking === null && inheritedThinking !== null && (
                  <span className='text-[10px] text-ink-subtle'>
                    {String(inheritedThinking)}
                  </span>
                )}
              </div>
              <div className='grid grid-cols-4 gap-1'>
                {thinkingOptions.map(option => {
                  const selected = activeThinking === option.value;
                  return (
                    <button
                      key={String(option.value ?? 'auto')}
                      type='button'
                      data-testid={`thinking-option-${option.value ?? 'auto'}`}
                      aria-pressed={selected}
                      onClick={() => onThinkingChange(option.value)}
                      className={cn(
                        'whitespace-nowrap rounded-lg border px-2 py-1.5 text-[11px] font-medium transition-colors duration-150',
                        selected
                          ? 'border-primary-500/60 bg-primary-500/15 text-primary-700 dark:border-primary-400/60 dark:bg-primary-500/20 dark:text-primary-200'
                          : 'border-line bg-surface-subtle/60 text-ink-muted hover:border-primary-500/30 hover:text-ink dark:border-white/10 dark:bg-dark-200/50'
                      )}
                    >
                      {t(option.labelKey)}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Execution behavior */}
          {showExecutionControls && (
            <div className='mb-3.5'>
              <span className='mb-1.5 block text-[11px] font-medium text-ink-muted'>
                {t('chat.composer.executionLabel')}
              </span>
              <div className='grid grid-cols-3 gap-1.5'>
                {behaviors.map(item => {
                  const Icon = item.icon;
                  const selected = executionBehavior === item.id;
                  return (
                    <button
                      key={item.id}
                      type='button'
                      data-testid={`exec-behavior-${item.id}`}
                      aria-pressed={selected}
                      onClick={() => onExecutionBehaviorChange(item.id)}
                      className={cn(
                        'flex flex-col items-start gap-1 rounded-xl border p-2 text-start transition-colors duration-150',
                        selected
                          ? 'border-primary-500/60 bg-primary-500/12 text-ink dark:border-primary-400/60 dark:bg-primary-500/20'
                          : 'border-line bg-surface-subtle/50 text-ink-muted hover:border-primary-500/30 hover:text-ink dark:border-white/10 dark:bg-dark-200/40'
                      )}
                    >
                      <Icon
                        className={cn(
                          'h-3.5 w-3.5 shrink-0',
                          selected
                            ? 'text-primary-600 dark:text-primary-300'
                            : 'text-ink-subtle'
                        )}
                      />
                      <span className='text-[11px] font-semibold leading-tight text-ink'>
                        {t(item.titleKey)}
                      </span>
                      <span className='text-[9.5px] leading-tight text-ink-subtle'>
                        {t(item.descKey)}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Web search toggle (honest disabled state when backend mode does not run search) */}
          {!isDecisionModel && (
            <div className='flex items-center justify-between gap-2 border-t border-line pt-2.5 dark:border-white/10'>
              <div className='flex min-w-0 items-center gap-2'>
                <Globe
                  className='h-3.5 w-3.5 shrink-0 text-ink-muted'
                  aria-hidden='true'
                />
                <div className='min-w-0'>
                  <span className='block text-xs font-medium text-ink'>
                    {t('chat.composer.webSearch')}
                  </span>
                  {!webSearchEffectiveEnabled && (
                    <span
                      data-testid='capabilities-web-search-reason'
                      className='block text-[10px] text-ink-subtle'
                    >
                      {webSearchDisabledReason ||
                        t('chat.composer.webSearchUnavailable')}
                    </span>
                  )}
                </div>
              </div>
              <button
                type='button'
                role='switch'
                data-testid='capabilities-web-search-toggle'
                disabled={!webSearchEffectiveEnabled}
                aria-checked={webSearchEffectiveEnabled && webSearchActive}
                onClick={() => onWebSearchChange(!webSearchActive)}
                className={cn(
                  'relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-primary-500/50',
                  webSearchEffectiveEnabled && webSearchActive
                    ? 'border-primary-500 bg-primary-600 dark:border-primary-400 dark:bg-primary-500'
                    : 'border-line bg-surface-subtle dark:border-white/15 dark:bg-dark-200'
                )}
              >
                <span
                  className={cn(
                    'inline-block h-3.5 w-3.5 rounded-full bg-white shadow-xs transition-transform duration-150',
                    webSearchEffectiveEnabled && webSearchActive
                      ? 'translate-x-4 rtl:-translate-x-4'
                      : 'translate-x-0.5 rtl:-translate-x-0.5'
                  )}
                />
              </button>
            </div>
          )}

          {/* Optional compact tool filter & custom agent launcher inside popup */}
          {showToolsControls && (
            <div className='mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-2.5 dark:border-white/10'>
              {composerTools && onComposerToolsChange && (
                <div className='flex items-center gap-1.5 text-[11px] text-ink-muted'>
                  <Wrench className='h-3 w-3 shrink-0' aria-hidden='true' />
                  <span>{t('chat.composer.toolsFilter')}</span>
                  <ComposerToolsMenu
                    value={composerTools}
                    onChange={onComposerToolsChange}
                    buttonClassName='h-7 w-7'
                  />
                </div>
              )}
              {sessionId && (
                <ChatAgentLauncher
                  sessionId={sessionId}
                  defaultPrompt={defaultPrompt}
                  onCompleted={() => {
                    setOpen(false);
                    onAgentCompleted?.();
                  }}
                />
              )}
            </div>
          )}

          {/* Consolidated Session Instructions & Advanced Generation Settings trigger */}
          <div className='mt-2.5 border-t border-line pt-2.5 dark:border-white/10'>
            <button
              type='button'
              data-testid='capabilities-open-session-settings'
              onClick={() => {
                setOpen(false);
                window.dispatchEvent(
                  new CustomEvent('libre:open-chat-controls')
                );
              }}
              className='flex w-full items-center justify-between gap-2 rounded-lg border border-line/70 bg-surface-subtle/50 px-2.5 py-1.5 text-[11px] font-medium text-ink transition-colors hover:border-primary-500/40 hover:bg-interactive-hover dark:border-white/10 dark:bg-dark-200/40'
            >
              <span>{t('chat.controls.openSessionSettings')}</span>
              <SlidersHorizontal
                className='h-3 w-3 shrink-0 text-ink-subtle'
                aria-hidden='true'
              />
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

export default CapabilitiesPopover;
