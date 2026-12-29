'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import useSWR from 'swr';

import { Building2Icon, ChevronRightIcon, SearchIcon, UserIcon } from 'lucide-react';

import { ContactCategoryNav } from '@/components/contacts/ContactCategoryNav';
import { RoleBadges } from '@/components/contacts/RoleBadges';
import CrmShell from '@/components/crm-shell';
import { useLocale } from '@/components/providers/locale-provider';
import { Button } from '@/components/ui/button';
import EmptyState from '@/components/ui/EmptyState';
import ErrorMessage from '@/components/ui/ErrorMessage';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { useAuthMe } from '@/hooks/useAuthMe';
import { fetchJson } from '@/hooks/useCustomFields';
import type { ClientRole } from '@/lib/clients/roles';
import { localizeServerMessage } from '@/lib/i18n/client-locale';
import { translate } from '@/lib/i18n/messages';
import { getDefaultCrmLandingPath, hasModuleActionAccess } from '@/lib/route-access';

type ContactItem = {
  _id: string;
  kind: 'client' | 'supplier';
  name: string;
  companyName: string | null;
  clientType: 'company' | 'individual';
  email: string | null;
  phone: string | null;
  address: string | null;
  roles: ClientRole[];
};
type Answer = { items: ContactItem[]; pagination: { page: number; limit: number; total: number; totalPages: number } };

/** Every contact of the company by name: one line per company, with all its roles. */
export function AllContacts() {
  const { locale } = useLocale();
  const router = useRouter();
  const { user, loading: authLoading } = useAuthMe();
  const canView = hasModuleActionAccess({ role: user?.role, modulePermissions: user?.modulePermissions, moduleKey: 'clients', action: 'view' });
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);

  useEffect(() => {
    if (authLoading || canView) return;
    router.replace(getDefaultCrmLandingPath(user?.role, user?.modulePermissions, user?.featureFlags, user?.hiddenModules));
  }, [authLoading, canView, router, user?.featureFlags, user?.hiddenModules, user?.modulePermissions, user?.role]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setSearch(searchInput.trim());
      setPage(1);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const params = new URLSearchParams({ page: String(page), limit: '24', ...(search ? { search } : {}) });
  const { data, error, isLoading } = useSWR<Answer>(!authLoading && canView ? `/api/contacts?${params}` : null, fetchJson, { keepPreviousData: true, shouldRetryOnError: false });

  const title = translate(locale, 'contacts.all');
  if (!authLoading && !canView) return null;
  const pagination = data?.pagination;
  return (
    <CrmShell title={translate(locale, 'contacts.title')}>
      <div className="pb-2">
        <h1 className="font-heading text-2xl font-bold tracking-tight">{title}</h1>
        <p className="mt-0.5 text-sm text-muted-foreground">{translate(locale, 'contacts.allSubtitle')}</p>
      </div>
      <ContactCategoryNav active="all" />
      <div className="relative w-full sm:max-w-md">
        <SearchIcon className="pointer-events-none absolute top-3 left-2.5 size-4 text-muted-foreground" aria-hidden="true" />
        <Input className="h-10 pl-8" aria-label={translate(locale, 'contacts.search')} placeholder={translate(locale, 'contacts.search')} value={searchInput} onChange={(event) => setSearchInput(event.target.value)} />
      </div>

      {error ? <ErrorMessage message={localizeServerMessage((error as Error).message)} /> : null}
      {isLoading || authLoading ? (
        <div className="space-y-2">{Array.from({ length: 6 }, (_, index) => <Skeleton key={index} className="h-16 w-full rounded-xl" />)}</div>
      ) : data && data.items.length === 0 ? (
        <EmptyState message={translate(locale, 'contacts.allEmpty')} />
      ) : data ? (
        <>
          <ul className="divide-y divide-border/60 overflow-hidden rounded-xl border bg-card" data-testid="all-contacts">
            {data.items.map((contact) => (
              <li key={`${contact.kind}-${contact._id}`}>
                <Link href={`/${contact.kind === 'client' ? 'clients' : 'suppliers'}/${contact._id}`} className="flex items-center gap-3 px-4 py-3 transition-colors hover:bg-muted/60">
                  <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
                    {contact.clientType === 'individual' ? <UserIcon className="size-4" aria-hidden="true" /> : <Building2Icon className="size-4" aria-hidden="true" />}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="truncate text-sm font-semibold">{contact.name}</span>
                      <RoleBadges roles={contact.roles.length > 0 ? contact.roles : ['client']} />
                    </span>
                    <span className="block text-xs break-words text-muted-foreground sm:truncate">{[contact.email, contact.phone, contact.address].filter(Boolean).join(' · ') || '—'}</span>
                  </span>
                  <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                </Link>
              </li>
            ))}
          </ul>
          {pagination && pagination.totalPages > 1 ? (
            <div className="flex items-center justify-between gap-3">
              <p className="text-xs text-muted-foreground">
                {pagination.page} / {pagination.totalPages} · {pagination.total}
              </p>
              <div className="flex gap-2">
                <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>{translate(locale, 'contacts.previousPage')}</Button>
                <Button variant="outline" size="sm" disabled={page >= pagination.totalPages} onClick={() => setPage(page + 1)}>{translate(locale, 'contacts.nextPage')}</Button>
              </div>
            </div>
          ) : null}
        </>
      ) : null}
    </CrmShell>
  );
}
