'use client';

import { useState } from 'react';

import { GlobeIcon, Link2OffIcon, MessagesSquareIcon, ShieldCheckIcon } from 'lucide-react';

import { ExternalConversation } from '@/components/external/ExternalConversation';
import { Button } from '@/components/ui/button';
import EmptyState from '@/components/ui/EmptyState';
import ErrorMessage from '@/components/ui/ErrorMessage';
import { Skeleton } from '@/components/ui/skeleton';
import { useIsMobile } from '@/hooks/use-mobile';
import { externalBasePath, useExternalPortal } from '@/hooks/useExternalPortal';
import { formatDateTime } from '@/lib/business-center/format';
import type { UiLocale } from '@/lib/chat/ui-format';
import { translate } from '@/lib/i18n/messages';
import { cn } from '@/lib/utils';

const LOCALES: readonly UiLocale[] = ['en', 'fr'];

/**
 * M06/F4: public page of an external participant's magic link (no CRM shell, no login): company + project, EN/FR
 * switch, the external conversations they belong to, the composer when allowed, the photos shared with them. An
 * invalid / expired / revoked link shows one neutral "link not valid" page (the API never says which).
 */
export function ExternalPortalView({ token, initialLocale }: { token: string; initialLocale: UiLocale }) {
  const [locale, setLocale] = useState<UiLocale>(initialLocale);
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `external.ui.${key}`, vars);
  const { portal, isLoading, error, mutate } = useExternalPortal(token);
  const isMobile = useIsMobile();
  const [selected, setSelected] = useState<string | null>(null);
  const basePath = externalBasePath(token);

  const threads = portal?.threads ?? [];
  const selectedThread = selected ? (threads.find((thread) => thread._id === selected) ?? null) : null;
  // One conversation (the usual case) opens directly; desktop opens the newest one; phones start on the list.
  const activeThread = selectedThread ?? (threads.length === 1 || !isMobile ? (threads[0] ?? null) : null);
  const showList = threads.length > 1 && (!isMobile || !activeThread);

  const invalid = error?.status === 404;
  const limited = error?.status === 429;

  const languageSwitch = (
    <div className="flex shrink-0 items-center gap-1 rounded-lg border bg-background p-0.5" role="group" aria-label={t('language')}>
      <GlobeIcon className="ml-1.5 size-4 text-muted-foreground" aria-hidden />
      {LOCALES.map((option) => (
        <button
          key={option}
          type="button"
          lang={option}
          aria-pressed={locale === option}
          onClick={() => setLocale(option)}
          className={cn(
            'min-h-8 rounded-md px-2.5 text-xs font-semibold uppercase focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
            locale === option ? 'bg-primary text-primary-foreground' : 'text-foreground hover:bg-muted'
          )}
          data-testid={`external-lang-${option}`}
        >
          <span aria-hidden>{option}</span>
          <span className="sr-only">{option === 'en' ? 'English' : 'Français'}</span>
        </button>
      ))}
    </div>
  );

  return (
    <main lang={locale} className="min-h-[var(--app-viewport-height,100vh)] overflow-x-hidden bg-muted/30" data-testid="external-portal">
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-4 px-3 py-4 sm:px-6 sm:py-6">
        <header className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            {portal ? (
              <>
                <p className="flex items-center gap-1.5 text-sm text-slate-600 dark:text-slate-300">
                  <ShieldCheckIcon className="size-4 shrink-0 text-emerald-700" aria-hidden />
                  <span className="break-words" data-testid="external-company">
                    {portal.company.name}
                  </span>
                </p>
                <h1 className="text-xl font-semibold break-words sm:text-2xl" data-testid="external-project">
                  {portal.project.name}
                </h1>
                {portal.project.city ? <p className="text-sm text-slate-600 dark:text-slate-300">{portal.project.city}</p> : null}
              </>
            ) : (
              <h1 className="text-xl font-semibold">{t('portalTitle')}</h1>
            )}
          </div>
          {languageSwitch}
        </header>

        {invalid || limited ? (
          <div className="mx-auto mt-6 w-full max-w-md space-y-2 rounded-2xl border bg-card p-6 text-center shadow-sm" data-testid="external-invalid">
            <Link2OffIcon className="mx-auto size-10 text-muted-foreground" aria-hidden />
            <h2 className="text-lg font-semibold">{limited ? t('limitedTitle') : t('invalidTitle')}</h2>
            <p className="text-sm text-muted-foreground">{limited ? translate(locale, 'external.tooManyRequests') : t('invalidBody')}</p>
            {limited ? (
              <Button type="button" variant="outline" size="sm" onClick={() => void mutate()}>
                {t('retry')}
              </Button>
            ) : null}
          </div>
        ) : error && !portal ? (
          <div className="space-y-2">
            <ErrorMessage message={t('loadFailed')} />
            <Button type="button" variant="outline" size="sm" onClick={() => void mutate()}>
              {t('retry')}
            </Button>
          </div>
        ) : isLoading || !portal ? (
          <div className="space-y-3" role="status" aria-label={t('loading')}>
            <Skeleton className="h-12 w-full" />
            <Skeleton className="h-72 w-full" />
          </div>
        ) : threads.length === 0 ? (
          <EmptyState message={t('noThreads')} />
        ) : (
          <div className={cn('grid min-w-0 gap-4', showList && activeThread ? 'md:grid-cols-[minmax(0,16rem)_minmax(0,1fr)]' : '')}>
            {showList ? (
              <nav aria-label={t('threadsLabel')} className="min-w-0">
                <ul className="flex flex-col gap-1">
                  {threads.map((thread) => (
                    <li key={thread._id}>
                      <button
                        type="button"
                        onClick={() => setSelected(thread._id)}
                        aria-current={thread._id === activeThread?._id ? 'true' : undefined}
                        className={cn(
                          'flex w-full min-w-0 items-center gap-2 rounded-lg border bg-card px-3 py-2.5 text-left text-sm hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
                          thread._id === activeThread?._id ? 'border-primary' : ''
                        )}
                        data-testid={`external-thread-${thread._id}`}
                      >
                        <MessagesSquareIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                        <span className="min-w-0 flex-1 truncate font-medium">{thread.title}</span>
                        {thread.lastMessageAt ? (
                          <time className="shrink-0 text-xs text-muted-foreground" dateTime={thread.lastMessageAt}>
                            {formatDateTime(locale, thread.lastMessageAt)}
                          </time>
                        ) : null}
                      </button>
                    </li>
                  ))}
                </ul>
              </nav>
            ) : null}
            {activeThread ? (
              <ExternalConversation
                key={activeThread._id}
                token={token}
                basePath={basePath}
                thread={activeThread}
                participant={portal.participant}
                locale={locale}
                onBack={isMobile && threads.length > 1 ? () => setSelected(null) : null}
              />
            ) : null}
          </div>
        )}

        <footer className="space-y-1 pt-2 text-center text-xs text-slate-600 dark:text-slate-300">
          {portal ? <p>{t('linkValidUntil', { date: formatDateTime(locale, portal.participant.tokenExpiresAt) })}</p> : null}
          <p>{t('poweredBy')}</p>
        </footer>
      </div>
    </main>
  );
}
