'use client';

import { useEffect, useState } from 'react';

import { LinkIcon, PlusIcon, UserCheckIcon } from 'lucide-react';

import { RoleBadges } from '@/components/contacts/RoleBadges';
import { useLocale } from '@/components/providers/locale-provider';
import { Button } from '@/components/ui/button';
import type { ClientRole } from '@/lib/clients/roles';
import { translate } from '@/lib/i18n/messages';

export type LinkableContact = {
  _id: string;
  kind: 'client' | 'supplier';
  name: string;
  companyName: string | null;
  email: string | null;
  phone: string | null;
  roles: ClientRole[];
};

/** The record a typed person is linked to. */
export type ContactLinkValue = { kind: 'client' | 'supplier'; id: string; name: string } | null;

/**
 * Client list 23 Dec 2026 §1 and §9: while an e-mail (or a name) is typed, the contacts and companies that already
 * exist are offered, so nobody is recorded twice. Without the right to see the contacts nothing is shown and the
 * typed information is simply kept.
 */
export function ContactLinkField({
  email,
  name,
  linked,
  onLink,
  onUnlink,
  onCreate,
  disabled,
  testId = 'contact-link',
}: {
  email: string;
  name: string;
  linked: ContactLinkValue;
  onLink: (contact: LinkableContact) => void;
  onUnlink: () => void;
  /** Offered when nobody has this e-mail yet. */
  onCreate?: () => void;
  disabled?: boolean;
  testId?: string;
}) {
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `contacts.link.${key}`, vars);
  const [found, setFound] = useState<{ query: string; items: LinkableContact[] } | null>(null);
  const typedEmail = email.trim().toLowerCase();
  const query = typedEmail.length >= 3 ? typedEmail : name.trim();
  const search = !linked && query.length >= 3 ? query : '';

  useEffect(() => {
    if (!search) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const response = await fetch(`/api/contacts?${new URLSearchParams({ search, limit: '5' })}`, { cache: 'no-store', signal: controller.signal });
        const body = (await response.json()) as { success?: boolean; items?: LinkableContact[] };
        setFound(response.ok && body.success ? { query: search, items: body.items ?? [] } : null);
      } catch {
        // No answer: the typed information is kept as it is.
      }
    }, 300);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [search]);

  if (linked) {
    return (
      <div className="flex flex-wrap items-center gap-2 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 text-sm text-emerald-950 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-100" role="status" data-testid={`${testId}-linked`}>
        <UserCheckIcon className="size-4 shrink-0" aria-hidden />
        <span className="min-w-0 flex-1 break-words">{linked.name ? t('linkedTo', { name: linked.name }) : t('linked')}</span>
        <Button type="button" variant="ghost" size="sm" onClick={onUnlink} disabled={disabled} data-testid={`${testId}-unlink`}>
          {t('unlink')}
        </Button>
      </div>
    );
  }
  const current = search && found?.query === search ? found : null;
  if (!current) return null;
  const known = current.items.some((item) => (item.email ?? '').trim().toLowerCase() === typedEmail);
  const canCreate = Boolean(onCreate) && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(typedEmail) && !known;
  if (current.items.length === 0 && !canCreate) return null;
  return (
    <div className="space-y-2 rounded-lg border bg-muted/40 p-2 text-sm" role="status" data-testid={`${testId}-suggestions`}>
      <p className="px-1 text-xs text-muted-foreground">{current.items.length > 0 ? t('found') : t('none')}</p>
      {current.items.length > 0 ? (
        <ul className="space-y-1">
          {current.items.map((item) => (
            <li key={`${item.kind}-${item._id}`} className="flex items-center justify-between gap-2 rounded-md bg-background px-2 py-1.5">
              <span className="min-w-0">
                <span className="block truncate font-medium">{item.name}</span>
                <span className="block truncate text-xs text-muted-foreground">{[item.companyName !== item.name ? item.companyName : null, item.email].filter(Boolean).join(' · ')}</span>
                <RoleBadges roles={item.roles} className="mt-0.5" />
              </span>
              <Button type="button" variant="outline" size="sm" className="min-h-11 shrink-0 sm:min-h-8" onClick={() => onLink(item)} disabled={disabled} aria-label={t('linkTo', { name: item.name })} data-testid={`${testId}-pick-${item._id}`}>
                <LinkIcon className="size-4" aria-hidden />
                {t('pick')}
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
      {canCreate ? (
        <Button type="button" variant="outline" size="sm" className="min-h-11 sm:min-h-8" onClick={onCreate} disabled={disabled} data-testid={`${testId}-create`}>
          <PlusIcon className="size-4" aria-hidden />
          {t('create')}
        </Button>
      ) : null}
    </div>
  );
}
