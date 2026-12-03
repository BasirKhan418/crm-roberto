'use client';

import { ArchiveIcon, GlobeIcon, LockIcon } from 'lucide-react';

import { formatDateTime } from '@/lib/business-center/format';
import { initialsOf, type UiLocale } from '@/lib/chat/ui-format';
import type { ThreadItem } from '@/lib/chat/ui-types';
import { translate } from '@/lib/i18n/messages';
import { cn } from '@/lib/utils';

const MAX_AVATARS = 3;

/**
 * M06/F4: left column of the Messages tab: one button per thread (lock = internal / globe = external, with a text
 * for screen readers), participant initials, the caller's unread count, the last activity.
 */
export function ThreadList({ threads, activeId, locale, onSelect }: { threads: ThreadItem[]; activeId: string | null; locale: UiLocale; onSelect: (threadId: string) => void }) {
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `projectChat.ui.${key}`, vars);
  return (
    <ul className="flex flex-col gap-1" aria-label={t('threadListLabel')}>
      {threads.map((thread) => {
        const external = thread.visibility === 'external';
        const Icon = external ? GlobeIcon : LockIcon;
        const people = [
          ...thread.members.map((member) => ({ id: member._id, name: member.name, external: false })),
          ...thread.externalParticipants.map((participant) => ({ id: participant._id, name: participant.name, external: true })),
        ];
        const shown = people.slice(0, MAX_AVATARS);
        const active = thread._id === activeId;
        return (
          <li key={thread._id}>
            <button
              type="button"
              onClick={() => onSelect(thread._id)}
              aria-current={active ? 'true' : undefined}
              className={cn(
                'flex w-full min-w-0 items-start gap-3 rounded-lg border px-3 py-2.5 text-left transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
                active ? 'border-primary bg-primary/5' : 'border-transparent'
              )}
              data-testid={`chat-thread-${thread._id}`}
            >
              <span className={cn('mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full', external ? 'bg-amber-100 text-amber-900' : 'bg-slate-100 text-slate-700')}>
                <Icon className="size-4" aria-hidden />
                <span className="sr-only">{external ? t('externalThread') : t('internalThread')}</span>
              </span>
              <span className="flex min-w-0 flex-1 flex-col gap-1">
                <span className="flex min-w-0 items-center gap-2">
                  <span className={cn('min-w-0 flex-1 truncate text-sm', thread.unreadCount > 0 ? 'font-semibold' : 'font-medium')}>{thread.title}</span>
                  {thread.unreadCount > 0 ? (
                    <span className="shrink-0 rounded-full bg-red-600 px-1.5 text-xs leading-5 font-semibold text-white" data-testid={`chat-thread-unread-${thread._id}`}>
                      <span aria-hidden>{thread.unreadCount > 99 ? '99+' : thread.unreadCount}</span>
                      <span className="sr-only">{t('unreadCount', { count: thread.unreadCount })}</span>
                    </span>
                  ) : null}
                </span>
                <span className="flex min-w-0 items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
                  {shown.length > 0 ? (
                    <span className="flex shrink-0 -space-x-1.5" aria-hidden>
                      {shown.map((person) => (
                        <span
                          key={person.id}
                          title={person.name}
                          className={cn(
                            'flex size-5 items-center justify-center rounded-full border border-background text-[10px] font-semibold',
                            person.external ? 'bg-amber-100 text-amber-900' : 'bg-sky-100 text-sky-900'
                          )}
                        >
                          {initialsOf(person.name)}
                        </span>
                      ))}
                      {people.length > MAX_AVATARS ? (
                        <span className="flex size-5 items-center justify-center rounded-full border border-background bg-muted text-[10px] font-semibold text-foreground">+{people.length - MAX_AVATARS}</span>
                      ) : null}
                    </span>
                  ) : null}
                  <span className="sr-only">{people.length > 0 ? t('participantsList', { names: people.map((person) => person.name).join(', ') }) : t('everyoneWithAccess')}</span>
                  {thread.archivedAt ? (
                    <span className="flex items-center gap-1">
                      <ArchiveIcon className="size-3" aria-hidden />
                      {t('archived')}
                    </span>
                  ) : null}
                  {thread.lastMessageAt ? (
                    <time className="ml-auto shrink-0" dateTime={thread.lastMessageAt}>
                      {formatDateTime(locale, thread.lastMessageAt)}
                    </time>
                  ) : null}
                </span>
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
