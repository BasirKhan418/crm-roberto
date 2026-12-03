'use client';

import { toast } from 'sonner';

import { apiMessageText } from '@/hooks/business-query';
import type { ChatRequestResult } from '@/hooks/chat-request';
import { formatUsageAmount, type UiLocale } from '@/lib/chat/ui-format';
import { translate } from '@/lib/i18n/messages';

type Failure = Extract<ChatRequestResult<unknown>, { ok: false }>;

/**
 * M06/F4: toast of a failed chat request. 402 → "limit reached" with the usage numbers of the metric and "Contact
 * your administrator"; 403 (paid option off, posting not allowed) and every other error → the server's message.
 */
export function toastChatFailure(locale: UiLocale, failure: Failure, fallbackKey = 'projectChat.ui.sendFailed') {
  if (failure.status === 402) {
    const quota = failure.quota;
    const description = quota
      ? translate(locale, 'projectChat.ui.quotaUsage', {
          metric: translate(locale, `projectChat.ui.metric.${quota.metric}`),
          used: formatUsageAmount(quota.metric, quota.used, locale),
          quota: formatUsageAmount(quota.metric, quota.quota, locale),
        })
      : undefined;
    toast.error(translate(locale, 'projectChat.ui.quotaTitle'), {
      description: description ? `${description} ${translate(locale, 'projectChat.ui.contactAdmin')}` : translate(locale, 'projectChat.ui.contactAdmin'),
      duration: 10_000,
    });
    return;
  }
  toast.error(apiMessageText(locale, failure.message, fallbackKey));
}
