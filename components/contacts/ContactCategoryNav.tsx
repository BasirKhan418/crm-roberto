'use client';

import Link from 'next/link';

import { useLocale } from '@/components/providers/locale-provider';
import { useContactCategories } from '@/hooks/useContactCategories';
import { ALL_CONTACTS_URL, CONTACT_CATEGORY_URLS, type ContactCategory } from '@/lib/contacts/categories';
import { translate } from '@/lib/i18n/messages';
import { cn } from '@/lib/utils';

/** The categories above a contact list: one tap from prospects to clients, suppliers… or to every contact. */
export function ContactCategoryNav({ active }: { active: ContactCategory | 'all' }) {
  const { locale } = useLocale();
  const categories = useContactCategories();
  if (categories.length < 2) return null;
  // Every contact is read with clients:view, like the categories other than suppliers.
  const showAll = categories.includes('clients');
  const entries = [
    ...(showAll ? [{ key: 'all' as const, url: ALL_CONTACTS_URL, label: translate(locale, 'contacts.allShort') }] : []),
    ...categories.map((key) => ({ key, url: CONTACT_CATEGORY_URLS[key], label: translate(locale, `contacts.categories.${key}`) })),
  ];
  return (
    <nav aria-label={translate(locale, 'contacts.categoriesLabel')} data-testid="contact-categories" className="-mx-1 overflow-x-auto px-1 pb-1">
      <ul className="flex w-max gap-2 sm:w-auto sm:flex-wrap">
        {entries.map((entry) => {
          const current = entry.key === active;
          return (
            <li key={entry.key}>
              <Link
                href={entry.url}
                aria-current={current ? 'page' : undefined}
                data-testid={`contact-category-${entry.key}`}
                className={cn(
                  'inline-flex min-h-9 items-center whitespace-nowrap rounded-full border px-3 text-xs font-medium transition-colors sm:text-sm',
                  current ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-background text-muted-foreground hover:bg-muted hover:text-foreground'
                )}
              >
                {entry.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
