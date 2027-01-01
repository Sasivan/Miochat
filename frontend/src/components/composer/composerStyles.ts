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

export const composerSurfaceClass =
  'relative rounded-2xl border border-line bg-surface px-2.5 py-2 shadow-subtle transition-[border-color,box-shadow,background-color] duration-150 ease-out focus-within:border-primary-500/60 focus-within:ring-2 focus-within:ring-primary-500/15 dark:border-white/10 dark:bg-dark-100/90 dark:focus-within:border-primary-400/60 dark:focus-within:ring-primary-400/15 motion-reduce:transition-none';

export const composerDragOverClass =
  'border-primary-500/80 bg-primary-50/40 ring-2 ring-primary-500/20 dark:border-primary-400/80 dark:bg-primary-950/25 dark:ring-primary-400/20';

// The global narrow-screen button minimum retains the 44px touch target.
export const composerSendButtonClass =
  'h-8 w-8 shrink-0 rounded-full border-transparent bg-primary-600 p-0 text-white shadow-none hover:bg-primary-500 hover:text-white disabled:border-line disabled:bg-surface-subtle disabled:text-ink-subtle disabled:opacity-100 disabled:hover:bg-surface-subtle disabled:hover:text-ink-subtle dark:bg-primary-500 dark:hover:bg-primary-400 dark:disabled:border-white/10 dark:disabled:bg-surface-raised dark:disabled:hover:bg-surface-raised focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-primary-500/50 focus-visible:ring-offset-2 focus-visible:ring-offset-surface dark:focus-visible:ring-primary-400/50 transition-[background-color,color,opacity,box-shadow] duration-150 ease-out motion-reduce:transition-none touch-manipulation';
