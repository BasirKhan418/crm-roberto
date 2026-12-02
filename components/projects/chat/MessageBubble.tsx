'use client';

import { useState } from 'react';

import { FileIcon, FileVideoIcon, ImageIcon, MicIcon } from 'lucide-react';

import { formatClock, formatMessageTime, initialsOf, type UiLocale } from '@/lib/chat/ui-format';
import { formatFileSize } from '@/lib/documents/format';
import { translate } from '@/lib/i18n/messages';
import { cn } from '@/lib/utils';

/** Display model shared by the internal Messages tab and the external portal (built from either API view). */
export type ChatMessageView = {
  _id: string;
  authorName: string;
  authorType: 'user' | 'external' | 'system';
  isMine: boolean;
  kind: 'text' | 'file' | 'voice' | 'video' | 'system';
  body: string;
  attachments: Array<{ key: string; name: string; mimeType: string; sizeBytes: number; durationSec: number | null; url: string }>;
  photos: Array<{ _id: string; title: string | null; thumbUrl: string; displayUrl: string }>;
  transcript: { status: 'none' | 'pending' | 'ready' | 'failed'; text: string | null };
  edited: boolean;
  createdAt: string;
};

const INLINE_IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

function PhotoThumb({ photo, locale }: { photo: ChatMessageView['photos'][number]; locale: UiLocale }) {
  const [failed, setFailed] = useState(false);
  const label = photo.title || translate(locale, 'projectChat.ui.sharedPhoto');
  return (
    <a
      href={photo.displayUrl}
      target="_blank"
      rel="noopener noreferrer"
      className="block size-20 overflow-hidden rounded-md border bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring sm:size-24"
      aria-label={translate(locale, 'projectChat.ui.openPhoto', { title: label })}
    >
      {failed ? (
        <span className="flex size-full items-center justify-center text-muted-foreground">
          <ImageIcon className="size-6" aria-hidden />
        </span>
      ) : (
        // eslint-disable-next-line @next/next/no-img-element -- presigned 302 URL of a private object; next/image cannot proxy it.
        <img src={photo.thumbUrl} alt="" loading="lazy" className="size-full object-cover" onError={() => setFailed(true)} />
      )}
    </a>
  );
}

function Attachment({ attachment, kind, locale }: { attachment: ChatMessageView['attachments'][number]; kind: ChatMessageView['kind']; locale: UiLocale }) {
  if (kind === 'voice') {
    return (
      <div className="flex w-full min-w-0 flex-col gap-1">
        <span className="flex items-center gap-1 text-xs">
          <MicIcon className="size-3.5" aria-hidden />
          {translate(locale, 'projectChat.ui.voiceNote', { duration: formatClock(attachment.durationSec) })}
        </span>
        <audio controls preload="none" src={attachment.url} className="h-10 w-full max-w-full min-w-0 sm:w-64" aria-label={translate(locale, 'projectChat.ui.playVoice')}>
          <a href={attachment.url}>{attachment.name}</a>
        </audio>
      </div>
    );
  }
  if (kind === 'video') {
    return (
      <div className="flex w-full min-w-0 flex-col gap-1">
        <video controls preload="metadata" src={attachment.url} className="max-h-64 w-full max-w-full rounded-md bg-black" aria-label={attachment.name}>
          <a href={attachment.url}>{attachment.name}</a>
        </video>
        <a href={attachment.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs underline underline-offset-2">
          <FileVideoIcon className="size-3.5" aria-hidden />
          <span className="break-all">{attachment.name}</span>
        </a>
      </div>
    );
  }
  const size = formatFileSize(locale, attachment.sizeBytes);
  return (
    <a
      href={attachment.url}
      target="_blank"
      rel="noopener noreferrer"
      className="flex min-w-0 items-center gap-2 rounded-md border border-current/20 bg-background/60 px-2 py-1.5 text-xs text-foreground hover:bg-background focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
    >
      {INLINE_IMAGE_TYPES.has(attachment.mimeType) ? <ImageIcon className="size-4 shrink-0" aria-hidden /> : <FileIcon className="size-4 shrink-0" aria-hidden />}
      <span className="min-w-0 flex-1 break-all">{attachment.name}</span>
      {size ? <span className="shrink-0 text-muted-foreground">{size}</span> : null}
    </a>
  );
}

/** One message of the conversation log (own messages on the right). */
export function MessageBubble({ message, locale, testIdPrefix = 'chat' }: { message: ChatMessageView; locale: UiLocale; testIdPrefix?: string }) {
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `projectChat.ui.${key}`, vars);
  if (message.kind === 'system') {
    return (
      <li className="flex justify-center" data-testid={`${testIdPrefix}-message-${message._id}`}>
        <p className="max-w-[90%] rounded-full bg-muted px-3 py-1 text-center text-xs text-muted-foreground">{message.body}</p>
      </li>
    );
  }
  const mine = message.isMine;
  return (
    <li className={cn('flex gap-2', mine ? 'flex-row-reverse' : 'flex-row')} data-testid={`${testIdPrefix}-message-${message._id}`}>
      {mine ? null : (
        <span
          aria-hidden
          className={cn(
            'mt-5 flex size-8 shrink-0 items-center justify-center rounded-full text-xs font-semibold',
            message.authorType === 'external' ? 'bg-amber-100 text-amber-900' : 'bg-sky-100 text-sky-900'
          )}
        >
          {initialsOf(message.authorName)}
        </span>
      )}
      <div className={cn('flex max-w-[85%] min-w-0 flex-col gap-1 sm:max-w-[75%]', mine ? 'items-end' : 'items-start')}>
        <p className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
          <span className="font-medium text-foreground">{mine ? t('you') : message.authorName}</span>
          {message.authorType === 'external' && !mine ? <span className="rounded bg-amber-100 px-1.5 text-[11px] font-medium text-amber-900">{t('externalAuthor')}</span> : null}
          <time dateTime={message.createdAt}>{formatMessageTime(locale, message.createdAt)}</time>
          {message.edited ? <span>{t('edited')}</span> : null}
        </p>
        <div className={cn('flex w-full min-w-0 flex-col gap-2 rounded-2xl px-3 py-2 text-sm', mine ? 'rounded-tr-sm bg-primary/10 text-foreground' : 'rounded-tl-sm border bg-card text-foreground')}>
          {message.body ? <p className="break-words whitespace-pre-wrap">{message.body}</p> : null}
          {message.attachments.length > 0 ? (
            <ul className="flex flex-col gap-1.5" aria-label={t('attachments')}>
              {message.attachments.map((attachment) => (
                <li key={attachment.key} className="min-w-0">
                  <Attachment attachment={attachment} kind={message.kind} locale={locale} />
                </li>
              ))}
            </ul>
          ) : null}
          {message.photos.length > 0 ? (
            <ul className="flex flex-wrap gap-2" aria-label={t('sharedPhotos')}>
              {message.photos.map((photo) => (
                <li key={photo._id}>
                  <PhotoThumb photo={photo} locale={locale} />
                </li>
              ))}
            </ul>
          ) : null}
          {message.kind === 'voice' && message.transcript.status === 'pending' ? (
            <p className="text-xs text-muted-foreground italic" data-testid={`${testIdPrefix}-transcript-pending`}>
              {t('transcribing')}
            </p>
          ) : null}
          {message.kind === 'voice' && message.transcript.status === 'ready' && message.transcript.text ? (
            <details className="text-xs" data-testid={`${testIdPrefix}-transcript`}>
              <summary className="cursor-pointer font-medium select-none">{t('transcript')}</summary>
              <p className="mt-1 break-words whitespace-pre-wrap">{message.transcript.text}</p>
            </details>
          ) : null}
          {message.kind === 'voice' && message.transcript.status === 'failed' ? <p className="text-xs text-muted-foreground">{t('transcriptFailed')}</p> : null}
        </div>
      </div>
    </li>
  );
}
