'use client';

import { useEffect, useRef, useState, type RefObject } from 'react';

import { ArchiveIcon, ArrowLeftIcon, GlobeIcon, LockIcon, SettingsIcon } from 'lucide-react';
import { toast } from 'sonner';

import { MessageComposer } from '@/components/projects/chat/MessageComposer';
import { MessageLog } from '@/components/projects/chat/MessageLog';
import type { ChatMessageView } from '@/components/projects/chat/MessageBubble';
import { Button } from '@/components/ui/button';
import ErrorMessage from '@/components/ui/ErrorMessage';
import { Skeleton } from '@/components/ui/skeleton';
import { apiMessageText } from '@/hooks/business-query';
import { chatRequest } from '@/hooks/chat-request';
import type { ApiError } from '@/hooks/useCustomFields';
import { fetchOlderMessages, threadMessagesPath, useThreadMessages } from '@/hooks/useThreadMessages';
import type { CompanyFeatureFlags } from '@/lib/company-features';
import type { UiLocale } from '@/lib/chat/ui-format';
import { mergeMessages, newestMessageId, olderCursor } from '@/lib/chat/ui-messages';
import type { InternalMessageItem, MessagePageResponse, ThreadItem } from '@/lib/chat/ui-types';
import { translate } from '@/lib/i18n/messages';

export function toInternalView(message: InternalMessageItem, projectId: string): ChatMessageView {
  return {
    _id: message._id,
    authorName: message.author.displayName,
    authorType: message.author.type,
    isMine: message.isOwn,
    kind: message.kind,
    body: message.body,
    attachments: message.attachments.map((attachment) => ({
      key: `${message._id}-${attachment.index}`,
      name: attachment.originalName,
      mimeType: attachment.mimeType,
      sizeBytes: attachment.sizeBytes,
      durationSec: attachment.durationSec,
      url: attachment.url,
    })),
    photos: message.mediaIds.map((mediaId) => ({
      _id: mediaId,
      title: null,
      thumbUrl: `/api/projects/${projectId}/media/${mediaId}/file?variant=thumb`,
      displayUrl: `/api/projects/${projectId}/media/${mediaId}/file?variant=display`,
    })),
    transcript: { status: message.transcript.status, text: message.transcript.text },
    edited: Boolean(message.editedAt),
    createdAt: message.createdAt,
  };
}

/**
 * M06/F4: right pane of the Messages tab (full screen with a back button on phones): header, the log (newest page
 * polled every 10 s, older pages on demand), the composer. Opening the thread and every new message mark it read.
 * Mounted with key={thread._id}, so the older pages reset when another thread opens.
 */
export function ThreadConversation({
  projectId,
  thread,
  locale,
  featureFlags,
  canPost,
  canShareExternally,
  canChangeSettings,
  onBack,
  onOpenSettings,
  settingsButtonRef,
  onThreadsChanged,
}: {
  projectId: string;
  thread: ThreadItem;
  locale: UiLocale;
  featureFlags?: Partial<CompanyFeatureFlags> | null;
  canPost: boolean;
  canShareExternally: boolean;
  canChangeSettings: boolean;
  onBack: (() => void) | null;
  onOpenSettings: () => void;
  settingsButtonRef: RefObject<HTMLButtonElement | null>;
  onThreadsChanged: () => void;
}) {
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `projectChat.ui.${key}`, vars);
  const { page, isLoading, error, mutate } = useThreadMessages(projectId, thread._id);
  const [older, setOlder] = useState<Array<MessagePageResponse<InternalMessageItem>>>([]);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const backButtonRef = useRef<HTMLButtonElement | null>(null);
  const messages = mergeMessages(...older.map((entry) => entry.items), page?.items);
  const cursor = olderCursor(page?.pagination, older);
  const newest = newestMessageId(page?.items);
  const refreshThreadsRef = useRef(onThreadsChanged);

  useEffect(() => {
    refreshThreadsRef.current = onThreadsChanged;
  });

  // Mark read when the thread opens and whenever a newer message arrives (one POST per newest message id).
  useEffect(() => {
    if (!newest) return;
    let active = true;
    void chatRequest(`/api/projects/${projectId}/threads/${thread._id}/read`, 'POST').then((result) => {
      if (active && result.ok) refreshThreadsRef.current();
    });
    return () => {
      active = false;
    };
  }, [projectId, thread._id, newest]);

  // Phones: the conversation opens full screen; the back button takes the focus.
  useEffect(() => {
    if (onBack) backButtonRef.current?.focus();
  }, [onBack]);

  async function loadOlder() {
    if (!cursor) return;
    setLoadingOlder(true);
    try {
      const next = await fetchOlderMessages<InternalMessageItem>(threadMessagesPath(projectId, thread._id), cursor);
      setOlder((current) => [...current, next]);
    } catch (failure) {
      toast.error(apiMessageText(locale, (failure as ApiError).message));
    } finally {
      setLoadingOlder(false);
    }
  }

  const VisibilityIcon = thread.visibility === 'external' ? GlobeIcon : LockIcon;
  const people = [...thread.members.map((member) => member.name), ...thread.externalParticipants.map((participant) => participant.name)];

  return (
    <section className="flex h-full min-h-0 flex-col" aria-labelledby={`chat-thread-title-${thread._id}`} data-testid="chat-conversation">
      <header className="flex items-center gap-2 border-b px-3 py-2 sm:px-4">
        {onBack ? (
          <Button ref={backButtonRef} type="button" variant="ghost" size="icon" onClick={onBack} aria-label={t('backToThreads')} data-testid="chat-back">
            <ArrowLeftIcon className="size-5" aria-hidden />
          </Button>
        ) : null}
        <div className="min-w-0 flex-1">
          <h3 id={`chat-thread-title-${thread._id}`} className="flex min-w-0 items-center gap-1.5 text-base font-semibold">
            <VisibilityIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
            <span className="truncate">{thread.title}</span>
          </h3>
          <p className="truncate text-xs text-muted-foreground">
            {thread.visibility === 'external' ? t('externalThread') : t('internalThread')}
            {' · '}
            {people.length > 0 ? people.join(', ') : t('everyoneWithAccess')}
          </p>
        </div>
        {canChangeSettings ? (
          <Button ref={settingsButtonRef} type="button" variant="ghost" size="icon" onClick={onOpenSettings} aria-label={t('threadSettings')} data-testid="chat-thread-settings">
            <SettingsIcon className="size-5" aria-hidden />
          </Button>
        ) : null}
      </header>

      {thread.archivedAt ? (
        <p className="flex items-center gap-2 border-b bg-muted px-4 py-2 text-xs text-muted-foreground">
          <ArchiveIcon className="size-3.5" aria-hidden />
          {t('archivedNotice')}
        </p>
      ) : null}

      {error && !page ? (
        <div className="space-y-2 p-4">
          <ErrorMessage message={error.message} />
          <Button type="button" variant="outline" size="sm" onClick={() => void mutate()}>
            {t('retry')}
          </Button>
        </div>
      ) : isLoading && !page ? (
        <div className="flex-1 space-y-3 p-4" role="status" aria-label={t('loadingMessages')}>
          <Skeleton className="h-12 w-2/3" />
          <Skeleton className="ml-auto h-12 w-1/2" />
          <Skeleton className="h-12 w-3/5" />
        </div>
      ) : (
        <MessageLog
          messages={messages.map((message) => toInternalView(message, projectId))}
          locale={locale}
          label={t('logLabel', { thread: thread.title })}
          hasOlder={Boolean(cursor)}
          loadingOlder={loadingOlder}
          onLoadOlder={() => void loadOlder()}
          emptyText={t('noMessages')}
        />
      )}

      {canPost && !thread.archivedAt ? (
        <MessageComposer
          projectId={projectId}
          thread={thread}
          locale={locale}
          featureFlags={featureFlags}
          canShareExternally={canShareExternally}
          onSent={() => {
            void mutate();
            onThreadsChanged();
          }}
        />
      ) : null}
    </section>
  );
}
