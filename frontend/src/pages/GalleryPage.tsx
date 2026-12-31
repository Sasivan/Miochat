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

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { useTranslation } from 'react-i18next';
import {
  AlertCircle,
  ExternalLink,
  Eye,
  Film,
  History,
  ImageIcon,
  MessageSquare,
  Settings,
  Sparkles,
  Volume2,
  Wand2,
} from 'lucide-react';
import { ImageGenerationPanel } from '@/components/ImageGenerationPanel';
import { MediaGenerationPanel } from '@/components/MediaGenerationPanel';
import { ImageEditPanel } from '@/components/ImageEditPanel';
import MediaGallery from '@/components/MediaGallery';
import { Button, EmptyState, PageHeader, PageShell } from '@/components/ui';
import { useAppStore } from '@/store/appStore';
import { useChatStore } from '@/store/chatStore';
import { usePluginStore } from '@/store/pluginStore';
import { imageGenApi, type ImageGenPlugin } from '@/utils/api';
import { filterVisionCapableModels } from '@/utils/modelCapabilities';
import { startNewChat } from '@/utils/appNavigation';
import type { GeneratedMedia, GeneratedMediaKind } from '@/types';
import { cn } from '@/utils';

type ImageWorkspaceTab = 'generate' | 'understand' | 'edit' | 'history';

function openSettingsTab(tab: string) {
  window.dispatchEvent(
    new CustomEvent('libre:open-settings', { detail: { tab } })
  );
}

export const GalleryPage: React.FC = () => {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [activeTab, setActiveTab] = useState<ImageWorkspaceTab>('generate');
  const [mediaCount, setMediaCount] = useState<number | null>(null);
  const [showImageGen, setShowImageGen] = useState(false);
  const [mediaGenerationKind, setMediaGenerationKind] = useState<
    'video' | 'audio' | null
  >(null);
  const [filter, setFilter] = useState<'all' | GeneratedMediaKind>('all');
  const [editSource, setEditSource] = useState<GeneratedMedia | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [imagePlugins, setImagePlugins] = useState<ImageGenPlugin[] | null>(
    null
  );
  const [pluginLoadError, setPluginLoadError] = useState<string | null>(null);

  const imageGenerationEnabled = useAppStore(
    state => state.preferences.imageGenSettings?.enabled === true
  );
  const chatModels = useChatStore(state => state.models);
  const setSelectedModel = useChatStore(state => state.setSelectedModel);
  const plugins = usePluginStore(state => state.plugins);
  const loadPlugins = usePluginStore(state => state.loadPlugins);

  useEffect(() => {
    void loadPlugins().catch(() => {});
    let active = true;
    imageGenApi
      .getPlugins()
      .then(res => {
        if (!active) return;
        if (res.success && Array.isArray(res.data)) {
          setImagePlugins(res.data);
          setPluginLoadError(null);
        } else {
          setImagePlugins([]);
          setPluginLoadError(res.error || null);
        }
      })
      .catch(err => {
        if (!active) return;
        setImagePlugins([]);
        setPluginLoadError(
          err instanceof Error ? err.message : 'Unable to check image providers'
        );
      });
    return () => {
      active = false;
    };
  }, [loadPlugins]);

  const visionModels = useMemo(
    () => filterVisionCapableModels(chatModels, plugins),
    [chatModels, plugins]
  );

  const hasImageProviders = (imagePlugins?.length ?? 0) > 0;
  const readyToGenerate = imageGenerationEnabled && hasImageProviders;

  const handleImageGenerated = useCallback(() => {
    setRefreshKey(prev => prev + 1);
  }, []);

  const handleStartVisionChat = async (
    model: (typeof visionModels)[number]
  ) => {
    if (model.isPlugin && model.pluginId) {
      await setSelectedModel(model.name, 'plugin', model.pluginId);
    } else if (model.isAgent && model.agentId) {
      await setSelectedModel(model.name, 'agent', model.agentId);
    } else {
      await setSelectedModel(model.name, 'ollama', null);
    }
    startNewChat(navigate);
  };

  const renderGenerationDiagnostic = () => {
    const reason = !hasImageProviders
      ? pluginLoadError
        ? t('gallery.diagnostics.errorReason', {
            error: pluginLoadError,
            defaultValue: 'Could not query image providers: {{error}}',
          })
        : t(
            'gallery.diagnostics.noPlugin',
            'No image generation provider is currently connected.'
          )
      : t(
          'gallery.diagnostics.disabled',
          'Image generation is turned off in Settings.'
        );

    return (
      <div
        data-testid='gallery-setup-diagnostic'
        className='mb-6 rounded-xl border border-line bg-surface-subtle/50 p-5'
      >
        <div className='flex items-start gap-3'>
          <AlertCircle className='mt-0.5 h-5 w-5 shrink-0 text-warning-600 dark:text-warning-400' />
          <div className='min-w-0 flex-1'>
            <h2 className='text-sm font-semibold text-ink'>
              {t('gallery.diagnostics.title', 'Image Generation Needs Setup')}
            </h2>
            <p className='mt-1 text-sm text-ink-muted'>{reason}</p>
            <p className='mt-2 text-xs text-ink-subtle'>
              {t(
                'gallery.diagnostics.distinction',
                'Image Generation creates new images using a connected image provider. To analyze an existing image with a vision model, switch to the Understand tab.'
              )}
            </p>

            <div className='mt-4 flex flex-wrap gap-2'>
              <Button
                type='button'
                size='sm'
                onClick={() => openSettingsTab('image-gen')}
              >
                <Settings className='h-4 w-4' />
                {t(
                  'gallery.diagnostics.openImageSettings',
                  'Image Generation Settings'
                )}
              </Button>
              <Button
                type='button'
                size='sm'
                variant='outline'
                onClick={() => openSettingsTab('plugins')}
              >
                {t(
                  'gallery.diagnostics.openProviderSettings',
                  'Provider Settings'
                )}
              </Button>
              <Button
                type='button'
                size='sm'
                variant='outline'
                onClick={() => setActiveTab('understand')}
              >
                <Eye className='h-4 w-4' />
                {t('gallery.tabs.understand', 'Understand')}
              </Button>
            </div>

            <div className='mt-5 border-t border-line pt-4'>
              <h3 className='text-xs font-semibold text-ink'>
                {t(
                  'gallery.comfyui.title',
                  'Optional local setup: ComfyUI (GPL-3.0, free & self-hosted)'
                )}
              </h3>
              <p className='mt-1 text-xs leading-relaxed text-ink-muted'>
                {t(
                  'gallery.comfyui.description',
                  'Libre WebUI includes an optional local ComfyUI plugin manifest (plugins/comfyui.json) targeting http://localhost:8189/prompt with no API key required. Start ComfyUI locally, activate the ComfyUI plugin in Provider Settings, then enable Image Generation in Settings.'
                )}
              </p>
              <a
                href='https://docs.comfy.org/'
                target='_blank'
                rel='noreferrer'
                className='mt-2 inline-flex items-center gap-1 text-xs font-medium text-ink hover:underline'
              >
                {t('gallery.comfyui.docsLink', 'ComfyUI documentation')}
                <ExternalLink className='h-3 w-3' />
              </a>
            </div>
          </div>
        </div>
      </div>
    );
  };

  return (
    <PageShell width='wide'>
      <div data-testid='gallery-page'>
        <PageHeader
          eyebrow={t('modelsPage.eyebrow', 'Workspace')}
          title={t('sidebar.navigation.imagine', 'Images')}
          description={t('gallery.subtitle')}
          meta={
            mediaCount !== null && mediaCount > 0 ? (
              <span className='text-xs tabular-nums text-ink-muted'>
                {t('mediaGallery.itemCount', { count: mediaCount })}
              </span>
            ) : null
          }
          actions={
            <div className='flex flex-wrap gap-2'>
              <Button
                type='button'
                onClick={() => {
                  if (readyToGenerate) {
                    setShowImageGen(true);
                  } else {
                    setActiveTab('generate');
                    openSettingsTab('image-gen');
                  }
                }}
                className='gap-2 px-4'
              >
                <ImageIcon className='h-4 w-4' aria-hidden='true' />
                {readyToGenerate
                  ? t('gallery.generate')
                  : t('gallery.setupGenerate', 'Set up Image Gen')}
              </Button>
              <Button
                type='button'
                variant='outline'
                onClick={() => setMediaGenerationKind('video')}
                className='gap-2 px-4'
              >
                <Film className='h-4 w-4' aria-hidden='true' />
                {t('mediaGeneration.video')}
              </Button>
              <Button
                type='button'
                variant='outline'
                onClick={() => setMediaGenerationKind('audio')}
                className='gap-2 px-4'
              >
                <Volume2 className='h-4 w-4' aria-hidden='true' />
                {t('mediaGeneration.audio')}
              </Button>
            </div>
          }
        />

        <div
          role='tablist'
          aria-label={t('gallery.tabsLabel', 'Image workspace sections')}
          className='mb-6 flex min-w-0 items-center gap-1 overflow-x-auto border-b border-line pb-px'
        >
          {(
            [
              {
                id: 'generate',
                icon: Sparkles,
                label: t('gallery.tabs.generate', 'Generate'),
              },
              {
                id: 'understand',
                icon: Eye,
                label: t('gallery.tabs.understand', 'Understand'),
              },
              {
                id: 'edit',
                icon: Wand2,
                label: t('gallery.tabs.edit', 'Edit'),
              },
              {
                id: 'history',
                icon: History,
                label: t('gallery.tabs.history', 'History'),
              },
            ] as const
          ).map(tab => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type='button'
                role='tab'
                aria-selected={active}
                data-testid={`gallery-tab-${tab.id}`}
                onClick={() => setActiveTab(tab.id)}
                className={cn(
                  'inline-flex shrink-0 items-center gap-1.5 border-b-2 px-3.5 py-2.5 text-sm font-medium whitespace-nowrap transition-colors outline-hidden focus-visible:ring-2 focus-visible:ring-primary-500',
                  active
                    ? 'border-ink text-ink'
                    : 'border-transparent text-ink-muted hover:text-ink'
                )}
              >
                <Icon className='h-4 w-4 shrink-0' aria-hidden='true' />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        {activeTab === 'generate' && (
          <div>
            {!readyToGenerate ? (
              renderGenerationDiagnostic()
            ) : (
              <div className='mb-6 flex flex-col gap-3 rounded-xl border border-line bg-surface-subtle/50 p-5 sm:flex-row sm:items-center sm:justify-between'>
                <div>
                  <h2 className='text-sm font-semibold text-ink'>
                    {t('gallery.ready.title', 'Ready to generate images')}
                  </h2>
                  <p className='mt-0.5 text-xs text-ink-muted tabular-nums'>
                    {t('gallery.ready.providers', {
                      count: imagePlugins?.length ?? 0,
                      defaultValue:
                        '{{count}} connected image provider(s) active.',
                    })}
                  </p>
                </div>
                <div className='flex flex-wrap gap-2'>
                  <Button type='button' onClick={() => setShowImageGen(true)}>
                    <ImageIcon className='h-4 w-4' />
                    {t('gallery.generate')}
                  </Button>
                  <Button
                    type='button'
                    variant='outline'
                    onClick={() => openSettingsTab('image-gen')}
                  >
                    <Settings className='h-4 w-4' />
                    {t('common.settings', 'Settings')}
                  </Button>
                </div>
              </div>
            )}

            <MediaGallery
              kind='image'
              refreshKey={refreshKey}
              onCountChange={setMediaCount}
              onEditImage={setEditSource}
            />
          </div>
        )}

        {activeTab === 'understand' && (
          <div data-testid='gallery-understand-panel'>
            <div className='mb-5 rounded-xl border border-line bg-surface-subtle/40 p-5'>
              <h2 className='text-sm font-semibold text-ink'>
                {t(
                  'gallery.understand.title',
                  'Analyze images with a vision model'
                )}
              </h2>
              <p className='mt-1 text-sm text-ink-muted'>
                {t(
                  'gallery.understand.description',
                  'Image understanding works directly inside Chat — pick a vision-capable model below, then attach an image in the composer.'
                )}
              </p>
            </div>

            {visionModels.length > 0 ? (
              <div className='rounded-xl border border-line bg-surface-subtle/40 px-4'>
                {visionModels.map(model => (
                  <div
                    key={`${model.pluginId || 'ollama'}:${model.name}`}
                    className='flex flex-col gap-3 border-b border-line py-3.5 last:border-b-0 sm:flex-row sm:items-center sm:justify-between'
                  >
                    <div className='min-w-0'>
                      <p
                        dir='ltr'
                        className='truncate font-mono text-sm font-medium text-ink'
                      >
                        {model.name}
                      </p>
                      <p className='text-xs text-ink-muted'>
                        {model.pluginName || model.pluginId || 'Ollama'}
                      </p>
                    </div>
                    <Button
                      type='button'
                      size='sm'
                      onClick={() => void handleStartVisionChat(model)}
                    >
                      <MessageSquare className='h-3.5 w-3.5' />
                      {t(
                        'gallery.understand.openVisionChat',
                        'Open Vision Chat'
                      )}
                    </Button>
                  </div>
                ))}
              </div>
            ) : (
              <EmptyState
                icon={Eye}
                title={t(
                  'gallery.understand.emptyTitle',
                  'No vision-capable models detected'
                )}
                description={t(
                  'gallery.understand.emptyDescription',
                  'Connect a vision provider or install a local vision model (such as LLaVA or Gemma 3) in Settings.'
                )}
                action={
                  <div className='flex flex-wrap justify-center gap-2'>
                    <Button
                      type='button'
                      onClick={() => openSettingsTab('models')}
                    >
                      {t('gallery.understand.openModels', 'Model Settings')}
                    </Button>
                    <Button
                      type='button'
                      variant='outline'
                      onClick={() => navigate('/models')}
                    >
                      {t('home.browseModels', 'Browse Models')}
                    </Button>
                  </div>
                }
              />
            )}
          </div>
        )}

        {activeTab === 'edit' && (
          <div data-testid='gallery-edit-panel'>
            <p className='mb-4 text-sm text-ink-muted'>
              {t(
                'gallery.editHint',
                'Select any generated image below to open the image editor and apply refinements.'
              )}
            </p>
            <MediaGallery
              kind='image'
              refreshKey={refreshKey}
              onCountChange={setMediaCount}
              onEditImage={setEditSource}
            />
          </div>
        )}

        {activeTab === 'history' && (
          <div data-testid='gallery-history-panel'>
            <div className='mb-5 flex flex-wrap gap-2'>
              {(['all', 'image', 'video', 'audio'] as const).map(value => (
                <button
                  key={value}
                  type='button'
                  onClick={() => setFilter(value)}
                  aria-pressed={filter === value}
                  className={cn(
                    'rounded-lg border px-3 py-1.5 text-sm transition-colors outline-hidden focus-visible:ring-2 focus-visible:ring-primary-500',
                    filter === value
                      ? 'border-ink bg-ink text-canvas'
                      : 'border-line text-ink-muted hover:text-ink'
                  )}
                >
                  {t(`mediaGallery.filters.${value}`)}
                </button>
              ))}
            </div>
            <MediaGallery
              kind={filter === 'all' ? undefined : filter}
              refreshKey={refreshKey}
              onCountChange={setMediaCount}
              onEditImage={setEditSource}
            />
          </div>
        )}

        <ImageEditPanel
          isOpen={editSource !== null}
          source={editSource}
          onClose={() => setEditSource(null)}
          onEdited={handleImageGenerated}
        />

        <ImageGenerationPanel
          isOpen={showImageGen && readyToGenerate}
          onClose={() => setShowImageGen(false)}
          onImageGenerated={handleImageGenerated}
        />

        <MediaGenerationPanel
          key={mediaGenerationKind || 'closed'}
          isOpen={mediaGenerationKind !== null}
          initialKind={mediaGenerationKind || 'video'}
          onClose={() => setMediaGenerationKind(null)}
          onGenerated={handleImageGenerated}
        />
      </div>
    </PageShell>
  );
};

export default GalleryPage;
