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

import React from 'react';
import { useTranslation } from 'react-i18next';
import { FileText, X } from 'lucide-react';
import {
  formatAttachmentSize,
  type ComposerAttachmentItem,
} from './composerAttachments';

interface ComposerAttachmentsProps {
  items: ComposerAttachmentItem[];
  onRemove: (index: number) => void;
  disabled?: boolean;
}

/**
 * Compact horizontal wrapping attachment row rendered above the message input
 * inside the composer box. Hidden completely when no attachments are present.
 */
export const ComposerAttachments: React.FC<ComposerAttachmentsProps> = ({
  items,
  onRemove,
  disabled = false,
}) => {
  const { t } = useTranslation();

  if (items.length === 0) return null;

  return (
    <div
      data-testid='composer-attachments-row'
      className='mb-1.5 flex flex-wrap items-center gap-1.5 px-1 pt-0.5'
    >
      {items.map((item, index) => {
        const sizeLabel = formatAttachmentSize(item.size);
        const typeLabel = item.mimeType.split('/')[1]?.toUpperCase() || 'FILE';
        return (
          <div
            key={item.id}
            data-testid='composer-attachment-item'
            className='group relative flex max-w-[200px] items-center gap-2 rounded-lg border border-line bg-surface-subtle/90 p-1 pe-1.5 dark:border-white/10 dark:bg-dark-200/80'
          >
            {item.kind === 'image' ? (
              <img
                src={item.dataUrl}
                alt={item.name}
                className='h-9 w-9 shrink-0 rounded-md object-cover'
              />
            ) : (
              <div className='flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-primary-500/10 text-primary-600 dark:text-primary-300'>
                <FileText className='h-4 w-4' aria-hidden='true' />
              </div>
            )}
            <div className='min-w-0 flex-1'>
              <p
                className='truncate text-[11px] font-medium leading-tight text-ink'
                title={item.name}
              >
                {item.name}
              </p>
              <p className='truncate text-[10px] leading-tight text-ink-subtle'>
                {sizeLabel ? `${typeLabel} · ${sizeLabel}` : typeLabel}
              </p>
            </div>
            <button
              type='button'
              disabled={disabled}
              onClick={() => onRemove(index)}
              data-testid='composer-attachment-remove'
              aria-label={t('chat.composer.removeAttachment', {
                name: item.name,
              })}
              title={t('chat.composer.removeAttachment', { name: item.name })}
              className='flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-ink-subtle transition-colors hover:bg-black/10 hover:text-ink disabled:opacity-40 dark:hover:bg-white/10 dark:hover:text-white focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-primary-500/50'
            >
              <X className='h-3 w-3' aria-hidden='true' />
            </button>
          </div>
        );
      })}
    </div>
  );
};

export default ComposerAttachments;
