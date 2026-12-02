'use client';

import { Fragment, useLayoutEffect, useRef } from 'react';

import { Loader2Icon } from 'lucide-react';

import { MessageBubble, type ChatMessageView } from '@/components/projects/chat/MessageBubble';
import { Button } from '@/components/ui/button';
import { formatDay } from '@/lib/business-center/format';
import type { UiLocale } from '@/lib/chat/ui-format';
import { messageDayKey, newestMessageId } from '@/lib/chat/ui-messages';
import { translate } from '@/lib/i18n/messages';

/**
 * M06/F4: the conversation log (role="log", aria-live="polite": new messages are announced), oldest at the top,
 * "Load older" above the first message (cursor paging), day separators, kept scrolled to the newest message.
 */
export function MessageLog({
  messages,
  locale,
  label,
  hasOlder,
  loadingOlder,
  onLoadOlder,
  emptyText,
  testIdPrefix = 'chat',
}: {
  messages: ChatMessageView[];
  locale: UiLocale;
  label: string;
  hasOlder: boolean;
  loadingOlder: boolean;
  onLoadOlder: () => void;
  emptyText: string;
  testIdPrefix?: string;
}) {
  const t = (key: string) => translate(locale, `projectChat.ui.${key}`);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const newestRef = useRef<string | null>(null);
  const newest = newestMessageId(messages);

  // A new newest message (first load, a send, a poll) scrolls to the bottom; loading older pages does not.
  useLayoutEffect(() => {
    if (newest === newestRef.current) return;
    newestRef.current = newest;
    const node = scrollRef.current;
    if (node) node.scrollTop = node.scrollHeight;
  }, [newest]);

  const days = messages.map((message) => messageDayKey(message.createdAt));
  return (
    <div
      ref={scrollRef}
      role="log"
      aria-live="polite"
      aria-relevant="additions"
      aria-label={label}
      tabIndex={0}
      className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto px-3 py-3 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring sm:px-4"
      data-testid={`${testIdPrefix}-log`}
    >
      {hasOlder ? (
        <div className="mb-3 flex justify-center">
          <Button type="button" variant="outline" size="sm" onClick={onLoadOlder} disabled={loadingOlder} data-testid={`${testIdPrefix}-load-older`}>
            {loadingOlder ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : null}
            {t('loadOlder')}
          </Button>
        </div>
      ) : null}
      {messages.length === 0 ? (
        <p className="py-8 text-center text-sm text-muted-foreground">{emptyText}</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {messages.map((message, index) => {
            const day = days[index];
            const separator = Boolean(day) && (index === 0 || days[index - 1] !== day);
            return (
              <Fragment key={message._id}>
                {separator ? (
                  <li className="flex items-center gap-2 py-1 text-xs text-muted-foreground">
                    <span className="h-px flex-1 bg-border" aria-hidden />
                    <span>{formatDay(locale, day)}</span>
                    <span className="h-px flex-1 bg-border" aria-hidden />
                  </li>
                ) : null}
                <MessageBubble message={message} locale={locale} testIdPrefix={testIdPrefix} />
              </Fragment>
            );
          })}
        </ul>
      )}
    </div>
  );
}
