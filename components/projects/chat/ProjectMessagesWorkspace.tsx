'use client';

import { useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';

import { MessagesSquareIcon, PlusIcon, UsersIcon } from 'lucide-react';

import { ParticipantsPanel } from '@/components/projects/chat/ParticipantsPanel';
import { ThreadConversation } from '@/components/projects/chat/ThreadConversation';
import { ThreadFormDialog } from '@/components/projects/chat/ThreadFormDialog';
import { ThreadList } from '@/components/projects/chat/ThreadList';
import { useLocale } from '@/components/providers/locale-provider';
import { Button } from '@/components/ui/button';
import EmptyState from '@/components/ui/EmptyState';
import ErrorMessage from '@/components/ui/ErrorMessage';
import { Skeleton } from '@/components/ui/skeleton';
import { replaceQueryParam } from '@/hooks/business-query';
import { useIsMobile } from '@/hooks/use-mobile';
import { useAuthMe } from '@/hooks/useAuthMe';
import { useCompanyUsers } from '@/hooks/useCompanyUsers';
import { useProjectParticipants } from '@/hooks/useProjectParticipants';
import { useProjectThreads } from '@/hooks/useProjectThreads';
import { useTaskAssignees } from '@/hooks/useTasks';
import type { ThreadItem } from '@/lib/chat/ui-types';
import { translate } from '@/lib/i18n/messages';
import type { PermissionModuleKey } from '@/lib/permissions';
import { hasModuleActionAccess } from '@/lib/route-access';
import { cn } from '@/lib/utils';

type Section = 'threads' | 'participants';
type DialogState = { mode: 'create' } | { mode: 'settings'; threadId: string } | null;

/**
 * M06/F4: content of the project tab "Messages" (loaded on demand by ProjectMessagesTab). Left: the threads the caller may see (polled every 30 s); right: the open
 * conversation (polled every 10 s). Phones: list → full-screen conversation with a back button. The open thread is
 * kept in the URL (?thread=<id>, deep links from notifications). projectChat:manage users also get the
 * "Participants" panel (external participants: invite, revoke, renew, copy link).
 */
export function ProjectMessagesWorkspace({ projectId, readOnly = false }: { projectId: string; readOnly?: boolean }) {
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `projectChat.ui.${key}`, vars);
  const { user, loading: authLoading } = useAuthMe();
  const access = (moduleKey: PermissionModuleKey, action: 'view' | 'create' | 'edit' | 'manage') =>
    hasModuleActionAccess({ role: user?.role, modulePermissions: user?.modulePermissions, moduleKey, action });
  // Client report 18 Dec 2026 I4: on a cancelled / closed project nobody posts, creates a conversation, changes its
  // settings or shares a photo. A manager still sees the guests (to revoke a link), but cannot invite or edit them.
  const canCreate = !readOnly && access('projectChat', 'create');
  const canEdit = !readOnly && access('projectChat', 'edit');
  const canManage = access('projectChat', 'manage');
  const canShareExternally = !readOnly && access('projectMedia', 'manage');
  const isMobile = useIsMobile();
  const searchParams = useSearchParams();
  const [section, setSection] = useState<Section>('threads');
  const [showArchived, setShowArchived] = useState(false);
  const [dialog, setDialog] = useState<DialogState>(null);
  const newButtonRef = useRef<HTMLButtonElement | null>(null);
  const settingsButtonRef = useRef<HTMLButtonElement | null>(null);
  const dialogOpenerRef = useRef<HTMLElement | null>(null);

  const { threads, isLoading, error, mutate } = useProjectThreads(authLoading ? null : projectId, showArchived);
  const { participants } = useProjectParticipants(!authLoading && canEdit ? projectId : null);
  const canListUsers = access('users', 'view');
  const { users } = useCompanyUsers(!authLoading && canEdit && canListUsers);
  const assignees = useTaskAssignees(!authLoading && canEdit && !canListUsers && access('tasks', 'view'));
  const people = users ?? assignees ?? null;

  const requested = searchParams?.get('thread') ?? null;
  const visible = threads ?? [];
  const requestedThread = requested ? (visible.find((thread) => thread._id === requested) ?? null) : null;
  // ?thread=<id> (History tab, notifications) opens that thread. Without it, or with an unknown / invisible id (ignored),
  // desktop opens the newest thread and phones start on the list.
  const activeThread: ThreadItem | null = requestedThread ?? (!isMobile ? (visible[0] ?? null) : null);
  const externalThreads = visible.filter((thread) => thread.visibility === 'external' && !thread.archivedAt);
  const settingsThread = dialog?.mode === 'settings' ? (visible.find((thread) => thread._id === dialog.threadId) ?? null) : null;

  const select = (threadId: string | null) => replaceQueryParam('thread', threadId);
  const backToList = () => {
    const previous = activeThread?._id ?? null;
    select(null);
    // The list item of the thread we leave gets the focus back.
    window.requestAnimationFrame(() => {
      if (previous) document.querySelector<HTMLElement>(`[data-testid="chat-thread-${previous}"]`)?.focus();
    });
  };

  if (authLoading || (isLoading && !threads)) {
    return (
      <div className="grid gap-4 md:grid-cols-[minmax(0,20rem)_1fr]" role="status" aria-label={t('loadingThreads')} data-testid="chat-loading">
        <div className="space-y-2">
          <Skeleton className="h-14 w-full" />
          <Skeleton className="h-14 w-full" />
          <Skeleton className="h-14 w-full" />
        </div>
        <Skeleton className="hidden h-96 w-full md:block" />
      </div>
    );
  }

  if (error && !threads) {
    return (
      <div className="space-y-2" data-testid="chat-error">
        <ErrorMessage message={error.message} />
        <Button type="button" variant="outline" size="sm" onClick={() => void mutate()}>
          {t('retry')}
        </Button>
      </div>
    );
  }

  const conversation = activeThread ? (
    <ThreadConversation
      key={activeThread._id}
      projectId={projectId}
      thread={activeThread}
      locale={locale}
      featureFlags={user?.featureFlags}
      canPost={canCreate}
      canShareExternally={canShareExternally}
      canChangeSettings={canEdit && (canManage || activeThread.createdBy === user?.id)}
      onBack={isMobile ? backToList : null}
      settingsButtonRef={settingsButtonRef}
      onOpenSettings={() => {
        dialogOpenerRef.current = settingsButtonRef.current;
        setDialog({ mode: 'settings', threadId: activeThread._id });
      }}
      onThreadsChanged={() => void mutate()}
    />
  ) : null;

  const threadPane = (
    <div className="flex min-w-0 flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        {canCreate ? (
          <Button
            ref={newButtonRef}
            type="button"
            size="sm"
            onClick={() => {
              dialogOpenerRef.current = newButtonRef.current;
              setDialog({ mode: 'create' });
            }}
            data-testid="chat-new-thread"
          >
            <PlusIcon className="size-4" aria-hidden />
            {t('newThread')}
          </Button>
        ) : null}
        <div className="ml-auto flex items-center gap-2">
          <input id="chat-show-archived" type="checkbox" className="size-4 accent-primary" checked={showArchived} onChange={(event) => setShowArchived(event.target.checked)} data-testid="chat-show-archived" />
          <label htmlFor="chat-show-archived" className="text-sm">
            {t('showArchived')}
          </label>
        </div>
      </div>
      {visible.length === 0 ? (
        <EmptyState
          message={canCreate ? t('noThreadsCreate') : t('noThreads')}
          actionLabel={canCreate ? t('newThread') : undefined}
          onAction={
            canCreate
              ? () => {
                  dialogOpenerRef.current = newButtonRef.current;
                  setDialog({ mode: 'create' });
                }
              : undefined
          }
        />
      ) : (
        <ThreadList threads={visible} activeId={activeThread?._id ?? null} locale={locale} onSelect={select} />
      )}
    </div>
  );

  return (
    <div className="space-y-4" data-testid="project-messages-tab">
      {canManage ? (
        <div className="flex gap-1 rounded-lg bg-muted p-1" role="group" aria-label={t('sectionsLabel')}>
          {(
            [
              ['threads', MessagesSquareIcon, t('conversations')],
              ['participants', UsersIcon, t('participantsTitle')],
            ] as const
          ).map(([key, Icon, label]) => (
            <button
              key={key}
              type="button"
              aria-pressed={section === key}
              onClick={() => setSection(key)}
              className={cn(
                'flex flex-1 items-center justify-center gap-2 rounded-md px-3 py-1.5 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring sm:flex-none',
                section === key ? 'bg-background text-foreground shadow-sm' : 'text-slate-700 hover:text-foreground dark:text-slate-300'
              )}
              data-testid={`chat-section-${key}`}
            >
              <Icon className="size-4" aria-hidden />
              {label}
            </button>
          ))}
        </div>
      ) : null}

      {section === 'participants' && canManage ? (
        <ParticipantsPanel projectId={projectId} locale={locale} externalThreads={externalThreads} onThreadsChanged={() => void mutate()} readOnly={readOnly} />
      ) : isMobile ? (
        activeThread ? (
          // data-fullscreen-view: app/globals.css opens toasts below this view's header (Back, Settings) on phones.
          <div className="fixed inset-0 z-50 flex h-[var(--app-viewport-height,100dvh)] flex-col bg-background" data-fullscreen-view="chat" data-testid="chat-mobile-conversation">
            {conversation}
          </div>
        ) : (
          threadPane
        )
      ) : (
        <div className="grid min-w-0 gap-4 md:grid-cols-[minmax(0,20rem)_minmax(0,1fr)]">
          {threadPane}
          <div className="flex h-[min(70vh,44rem)] min-h-[24rem] min-w-0 flex-col overflow-hidden rounded-lg border bg-card">
            {conversation ?? (
              <div className="flex flex-1 items-center justify-center p-6">
                <EmptyState message={visible.length === 0 ? t('noThreadSelectedEmpty') : t('noThreadSelected')} />
              </div>
            )}
          </div>
        </div>
      )}

      {dialog?.mode === 'create' || settingsThread ? (
        <ThreadFormDialog
          projectId={projectId}
          locale={locale}
          thread={settingsThread}
          people={people}
          participants={participants}
          returnFocusRef={dialogOpenerRef}
          onClose={() => setDialog(null)}
          onSaved={(saved) => {
            setDialog(null);
            void mutate();
            if (!settingsThread) select(saved._id);
          }}
        />
      ) : null}
    </div>
  );
}
