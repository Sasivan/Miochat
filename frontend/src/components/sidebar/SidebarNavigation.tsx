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

import { useState } from 'react';
import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import {
  BarChart3,
  Bot,
  CalendarDays,
  ChevronDown,
  Cpu,
  GitBranch,
  Home,
  MessagesSquare,
  NotebookPen,
  Package,
  Sparkles,
  User as UserIcon,
  Zap,
} from 'lucide-react';
import { cn } from '@/utils';
import { compactSidebarButtonClass } from './compactSidebarStyles';

interface SidebarNavigationProps {
  sidebarCompact: boolean;
  activePath: string;
  /** Whether this account may use the embedded Strands engine. */
  showStrands: boolean;
  /** Finished automation runs not yet acknowledged; badges the Zap icon. */
  unseenRunCount?: number;
  onMobileNavigate: () => void;
}

const PRIMARY_DESTINATIONS = [
  { path: '/', icon: Home, labelKey: 'tabs.home', fallback: 'Home' },
  {
    path: '/models',
    icon: Cpu,
    labelKey: 'sidebar.navigation.models',
    fallback: 'Models',
  },
  {
    path: '/gallery',
    icon: Sparkles,
    labelKey: 'sidebar.navigation.imagine',
    fallback: 'Images',
  },
  {
    path: '/agents',
    icon: Bot,
    labelKey: 'sidebar.navigation.agents',
    fallback: 'Agents',
  },
  {
    path: '/workflows',
    icon: GitBranch,
    labelKey: 'sidebar.navigation.workflows',
    fallback: 'Workflows',
  },
  {
    path: '/artifacts',
    icon: Package,
    labelKey: 'tabs.artifacts',
    fallback: 'Artifacts',
  },
] as const;

const MORE_DESTINATIONS = [
  {
    path: '/channels',
    icon: MessagesSquare,
    labelKey: 'sidebar.navigation.channels',
    fallback: 'Channels',
  },
  {
    path: '/notes',
    icon: NotebookPen,
    labelKey: 'sidebar.navigation.notes',
    fallback: 'Notes',
  },
  {
    path: '/calendar',
    icon: CalendarDays,
    labelKey: 'sidebar.navigation.calendar',
    fallback: 'Calendar',
  },
  {
    path: '/automations',
    icon: Zap,
    labelKey: 'sidebar.navigation.automations',
    fallback: 'Automations',
  },
  {
    path: '/personas',
    icon: UserIcon,
    labelKey: 'sidebar.navigation.personas',
    fallback: 'Personas',
  },
  {
    path: '/evaluations',
    icon: BarChart3,
    labelKey: 'sidebar.navigation.evaluations',
    fallback: 'Evaluations',
  },
  {
    path: '/strands',
    icon: Bot,
    labelKey: 'sidebar.navigation.strands',
    fallback: 'Strands',
  },
] as const;

function isActiveRoute(activePath: string, path: string): boolean {
  if (path === '/') return activePath === '/';
  return activePath === path || activePath.startsWith(`${path}/`);
}

/**
 * Grouped workspace navigation. In expanded mode, shows labeled primary
 * workspace destinations plus a collapsible "More" group so links stay
 * scannable without icon crowding. In compact mode, renders the same stacked
 * 44px icon rail.
 */
export function SidebarNavigation({
  sidebarCompact,
  activePath,
  showStrands,
  unseenRunCount = 0,
  onMobileNavigate,
}: SidebarNavigationProps) {
  const { t } = useTranslation();
  const visibleMore = MORE_DESTINATIONS.filter(destination => {
    if (destination.path === '/strands') return showStrands;
    return true;
  });
  const activeInMore = visibleMore.some(destination =>
    isActiveRoute(activePath, destination.path)
  );
  const [moreExpanded, setMoreExpanded] = useState(
    activeInMore || unseenRunCount > 0
  );
  const showMore = moreExpanded || activeInMore;

  if (sidebarCompact) {
    const compactDestinations = [
      ...PRIMARY_DESTINATIONS.filter(item => item.path !== '/'),
      ...visibleMore,
    ];
    return (
      <div className='shrink-0 px-2'>
        <nav
          data-testid='sidebar-navigation'
          aria-label={t('sidebar.navigation.exploreLabel', 'Explore')}
          className='flex flex-col items-center gap-[4px]'
        >
          {compactDestinations.map(
            ({ path, icon: Icon, labelKey, fallback }) => {
              const active = isActiveRoute(activePath, path);
              const label = t(labelKey, fallback);
              return (
                <Link
                  key={path}
                  to={path}
                  onClick={onMobileNavigate}
                  title={label}
                  aria-label={label}
                  aria-current={active ? 'page' : undefined}
                  className={cn(
                    compactSidebarButtonClass,
                    active && 'bg-nav-active text-ink'
                  )}
                >
                  <Icon
                    aria-hidden='true'
                    className='h-[18px] w-[18px] shrink-0'
                  />
                  {path === '/automations' && unseenRunCount > 0 && (
                    <span
                      data-testid='automations-unseen-badge'
                      className='absolute -inset-e-0.5 -top-0.5 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-primary-600 px-0.5 text-[9px] font-semibold leading-none text-white'
                    >
                      {unseenRunCount > 9 ? '9+' : unseenRunCount}
                    </span>
                  )}
                </Link>
              );
            }
          )}
        </nav>
      </div>
    );
  }

  return (
    <div className='shrink-0 px-3 pb-3'>
      <nav
        data-testid='sidebar-navigation'
        aria-label={t('sidebar.navigation.exploreLabel', 'Explore')}
        className='flex flex-col gap-0.5'
      >
        <p className='px-2.5 pb-1 pt-0.5 text-[11px] font-medium text-ink-subtle'>
          {t('sidebar.navigation.workspaceGroup', 'Workspace')}
        </p>
        {PRIMARY_DESTINATIONS.map(
          ({ path, icon: Icon, labelKey, fallback }) => {
            const active = isActiveRoute(activePath, path);
            const label = t(labelKey, fallback);
            return (
              <Link
                key={path}
                to={path}
                onClick={onMobileNavigate}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  'relative flex min-h-9 items-center gap-2.5 rounded-xl px-2.5 py-1.5 text-sm transition-colors duration-150 touch-manipulation outline-hidden focus-visible:ring-2 focus-visible:ring-primary-500/40',
                  active
                    ? 'bg-nav-active font-medium text-ink'
                    : 'text-ink-muted hover:bg-interactive-hover hover:text-ink'
                )}
              >
                <Icon aria-hidden='true' className='h-4 w-4 shrink-0' />
                <span className='min-w-0 flex-1 truncate'>{label}</span>
              </Link>
            );
          }
        )}

        <button
          type='button'
          data-testid='sidebar-navigation-more-toggle'
          aria-expanded={showMore}
          onClick={() => setMoreExpanded(prev => !prev)}
          className='mt-1 flex min-h-9 w-full items-center gap-2 rounded-xl px-2.5 py-1.5 text-start text-xs font-medium text-ink-subtle transition-colors hover:bg-interactive-hover hover:text-ink outline-hidden focus-visible:ring-2 focus-visible:ring-primary-500/40'
        >
          <span className='min-w-0 flex-1 truncate'>
            {t('sidebar.navigation.moreGroup', 'More')}
          </span>
          {unseenRunCount > 0 && !showMore && (
            <span
              data-testid='automations-unseen-badge'
              className='flex h-4 min-w-4 items-center justify-center rounded-full bg-primary-600 px-1 text-[10px] font-semibold leading-none text-white tabular-nums'
            >
              {unseenRunCount > 9 ? '9+' : unseenRunCount}
            </span>
          )}
          <ChevronDown
            aria-hidden='true'
            className={cn(
              'h-3.5 w-3.5 shrink-0 transition-transform duration-150 motion-reduce:transition-none',
              showMore && 'rotate-180'
            )}
          />
        </button>

        {showMore && (
          <div className='mt-0.5 flex flex-col gap-0.5 ps-1'>
            {visibleMore.map(({ path, icon: Icon, labelKey, fallback }) => {
              const active = isActiveRoute(activePath, path);
              const label = t(labelKey, fallback);
              return (
                <Link
                  key={path}
                  to={path}
                  onClick={onMobileNavigate}
                  aria-current={active ? 'page' : undefined}
                  className={cn(
                    'relative flex min-h-9 items-center gap-2.5 rounded-xl px-2.5 py-1.5 text-sm transition-colors duration-150 touch-manipulation outline-hidden focus-visible:ring-2 focus-visible:ring-primary-500/40',
                    active
                      ? 'bg-nav-active font-medium text-ink'
                      : 'text-ink-muted hover:bg-interactive-hover hover:text-ink'
                  )}
                >
                  <Icon aria-hidden='true' className='h-4 w-4 shrink-0' />
                  <span className='min-w-0 flex-1 truncate'>{label}</span>
                  {path === '/automations' && unseenRunCount > 0 && (
                    <span
                      data-testid='automations-unseen-badge'
                      className='flex h-4 min-w-4 items-center justify-center rounded-full bg-primary-600 px-1 text-[10px] font-semibold leading-none text-white tabular-nums'
                    >
                      {unseenRunCount > 9 ? '9+' : unseenRunCount}
                    </span>
                  )}
                </Link>
              );
            })}
          </div>
        )}
      </nav>
    </div>
  );
}
