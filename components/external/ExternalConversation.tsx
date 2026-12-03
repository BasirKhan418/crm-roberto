'use client';

import { useState } from 'react';

import { ArrowLeftIcon } from 'lucide-react';
import { toast } from 'sonner';

import { ExternalComposer } from '@/components/external/ExternalComposer';
import type { ChatMessageView } from '@/components/projects/chat/MessageBubble';
import { MessageLog } from '@/components/projects/chat/MessageLog';
import { Button } from '@/components/ui/button';
import ErrorMessage from '@/components/ui/ErrorMessage';
import { Skeleton } from '@/components/ui/skeleton';
import { externalMessagesPath, useExternalMessages } from '@/hooks/useExternalPortal';
import { fetchOlderMessages } from '@/hooks/useThreadMessages';
import type { UiLocale } from '@/lib/chat/ui-format';
import { mergeMessages, olderCursor, sharedPhotos } from '@/lib/chat/ui-messages';
import type { ExternalMessageItem, ExternalPortalItem, MessagePageResponse } from '@/lib/chat/ui-types';
import { translate } from '@/lib/i18n/messages';

export function toExternalView(message: ExternalMessageItem, basePath: string): ChatMessageView {
  return {
    _id: message._id,
    authorName: message.author.displayName,
    authorType: message.author.type,
    isMine: message.author.isMe,
    kind: message.kind,
    body: message.body,
    attachments: message.attachments.map((attachment) => ({
      key: `${message._id}-${attachment.index}`,
      name: attachment.originalName,
      mimeType: attachment.mimeType,
      sizeBytes: attachment.sizeBytes,
      durationSec: attachment.durationSec,
      url: `${basePath}/files/${message._id}/${attachment.index}`,
    })),
    photos: message.media
      .filter((media) => media.kind === 'photo')
      .map((media) => ({ _id: media._id, title: media.title, thumbUrl: `${basePath}/media/${media._id}?variant=thumb`, displayUrl: `${basePath}/media/${media._id}?variant=display` })),
    transcript: { status: message.transcript.status, text: message.transcript.text },
    edited: Boolean(message.editedAt),
    createdAt: message.createdAt,
  };
}

/**
 * M06/F4: one external conversation of the portal (newest page polled every 10 s, "Load older" via nextBefore), the
 * composer when the participant may post, and the gallery of the photos shared in it. Mounted with key={threadId}.
 */
export function ExternalConversation({
  token,
  basePath,
  thread,
  participant,
  locale,
  onBack,
}: {
  token: string;
  basePath: string;
  thread: ExternalPortalItem['threads'][number];
  participant: ExternalPortalItem['participant'];
  locale: UiLocale;
  onBack: (() => void) | null;
}) {
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `external.ui.${key}`, vars);
  const { page, isLoading, error, mutate } = useExternalMessages(token, thread._id);
  const [older, setOlder] = useState<Array<MessagePageResponse<ExternalMessageItem>>>([]);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const messages = mergeMessages(...older.map((entry) => entry.items), page?.items);
  const cursor = olderCursor(page?.pagination, older);
  const photos = participant.permissions.canSeeSharedMedia ? sharedPhotos(messages) : [];

  async function loadOlder() {
    if (!cursor) return;
    setLoadingOlder(true);
    try {
      const next = await fetchOlderMessages<ExternalMessageItem>(externalMessagesPath(token, thread._id), cursor);
      setOlder((current) => [...current, next]);
    } catch {
      toast.error(t('loadFailed'));
    } finally {
      setLoadingOlder(false);
    }
  }

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <section className="flex h-[min(75dvh,44rem)] min-h-[22rem] min-w-0 flex-col overflow-hidden rounded-xl border bg-card" aria-labelledby={`external-thread-title-${thread._id}`} data-testid="external-conversation">
        <header className="flex items-center gap-2 border-b px-3 py-2 sm:px-4">
          {onBack ? (
            <Button type="button" variant="ghost" size="icon" onClick={onBack} aria-label={t('backToThreads')} data-testid="external-back">
              <ArrowLeftIcon className="size-5" aria-hidden />
            </Button>
          ) : null}
          <h2 id={`external-thread-title-${thread._id}`} className="min-w-0 flex-1 truncate text-base font-semibold">
            {thread.title}
          </h2>
        </header>
        {error && !page ? (
          <div className="space-y-2 p-4">
            <ErrorMessage message={error.status === 429 ? translate(locale, 'external.tooManyRequests') : t('loadFailed')} />
            <Button type="button" variant="outline" size="sm" onClick={() => void mutate()}>
              {t('retry')}
            </Button>
          </div>
        ) : isLoading && !page ? (
          <div className="flex-1 space-y-3 p-4" role="status" aria-label={t('loadingMessages')}>
            <Skeleton className="h-12 w-2/3" />
            <Skeleton className="ml-auto h-12 w-1/2" />
          </div>
        ) : (
          <MessageLog
            messages={messages.map((message) => toExternalView(message, basePath))}
            locale={locale}
            label={t('logLabel', { thread: thread.title })}
            hasOlder={Boolean(cursor)}
            loadingOlder={loadingOlder}
            onLoadOlder={() => void loadOlder()}
            emptyText={t('noMessages')}
            testIdPrefix="external"
          />
        )}
        {participant.permissions.canPost ? (
          <ExternalComposer basePath={basePath} threadId={thread._id} threadTitle={thread.title} locale={locale} canUpload={participant.permissions.canUpload} onSent={() => void mutate()} />
        ) : (
          <p className="border-t px-4 py-3 text-sm text-muted-foreground">{t('readOnly')}</p>
        )}
      </section>

      {photos.length > 0 ? (
        <section className="rounded-xl border bg-card p-3 sm:p-4" aria-labelledby="external-gallery-title" data-testid="external-gallery">
          <h2 id="external-gallery-title" className="mb-2 text-base font-semibold">
            {t('sharedPhotos')}
          </h2>
          <ul className="grid grid-cols-3 gap-2 sm:grid-cols-5">
            {photos.map((photo) => (
              <li key={photo._id}>
                <a
                  href={`${basePath}/media/${photo._id}?variant=display`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="block aspect-square overflow-hidden rounded-md border bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                  aria-label={t('openPhoto', { title: photo.title || t('photo') })}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element -- presigned 302 URL of a private object. */}
                  <img src={`${basePath}/media/${photo._id}?variant=thumb`} alt="" loading="lazy" className="size-full object-cover" />
                </a>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
