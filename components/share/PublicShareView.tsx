'use client';

import { useCallback, useEffect, useState } from 'react';

import { DownloadIcon, FileIcon, Link2OffIcon, Loader2Icon, ShieldCheckIcon } from 'lucide-react';

import { formatDateTime } from '@/lib/business-center/format';
import { formatFileSize } from '@/lib/documents/format';
import { translate } from '@/lib/i18n/messages';

type ShareMeta = { fileName: string; size: number | null; mimeType: string | null; companyName: string; expiresAt: string; downloadsRemaining: number | null };
type State = { status: 'loading' } | { status: 'ready'; item: ShareMeta } | { status: 'unavailable' } | { status: 'limited' };

/** M03/F5: shows the shared file (company, name, size, expiry) and its download button; friendly page when invalid. */
export function PublicShareView({ token, locale }: { token: string; locale: 'en' | 'fr' }) {
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `share.public.${key}`, vars);
  const [state, setState] = useState<State>({ status: 'loading' });
  const encoded = encodeURIComponent(token);

  const load = useCallback(async () => {
    try {
      const response = await fetch(`/api/share/${encoded}`, { cache: 'no-store' });
      if (response.status === 429) return setState({ status: 'limited' });
      if (!response.ok) return setState({ status: 'unavailable' });
      const body = (await response.json()) as { item: ShareMeta };
      setState({ status: 'ready', item: body.item });
    } catch {
      setState({ status: 'unavailable' });
    }
  }, [encoded]);

  useEffect(() => {
    let active = true;
    fetch(`/api/share/${encoded}`, { cache: 'no-store' })
      .then(async (response) => {
        if (!active) return;
        if (response.status === 429) setState({ status: 'limited' });
        else if (!response.ok) setState({ status: 'unavailable' });
        else setState({ status: 'ready', item: ((await response.json()) as { item: ShareMeta }).item });
      })
      .catch(() => active && setState({ status: 'unavailable' }));
    return () => {
      active = false;
    };
  }, [encoded]);

  return (
    <main lang={locale} className="flex min-h-[var(--app-viewport-height,100vh)] items-center justify-center bg-muted/30 px-4 py-10">
      <div className="w-full max-w-md rounded-2xl border bg-card p-6 shadow-sm" data-testid="share-public">
        {state.status === 'loading' ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground" aria-live="polite">
            <Loader2Icon className="size-4 animate-spin" aria-hidden />
            {t('loading')}
          </p>
        ) : state.status === 'ready' ? (
          <div className="space-y-5">
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <ShieldCheckIcon className="size-4 text-emerald-600" aria-hidden />
              <span data-testid="share-public-company">{t('sharedBy', { company: state.item.companyName })}</span>
            </div>
            <div className="flex items-start gap-3">
              <FileIcon className="mt-0.5 size-8 shrink-0 text-primary" aria-hidden />
              <div className="min-w-0">
                <h1 className="text-lg font-semibold break-words" data-testid="share-public-file">
                  {state.item.fileName}
                </h1>
                <p className="text-sm text-muted-foreground">{t('title')}</p>
              </div>
            </div>
            <dl className="grid grid-cols-2 gap-3 text-sm">
              {typeof state.item.size === 'number' ? (
                <div>
                  <dt className="text-muted-foreground">{t('size')}</dt>
                  <dd className="font-medium">{formatFileSize(locale, state.item.size)}</dd>
                </div>
              ) : null}
              <div>
                <dt className="text-muted-foreground">{t('expires')}</dt>
                <dd className="font-medium" data-testid="share-public-expires">
                  {formatDateTime(locale, state.item.expiresAt)}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">{t('downloadsRemaining')}</dt>
                <dd className="font-medium">{state.item.downloadsRemaining ?? t('unlimited')}</dd>
              </div>
            </dl>
            <a
              href={`/api/share/${encoded}/download`}
              className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              onClick={() => window.setTimeout(() => void load(), 1500)}
              data-testid="share-public-download"
            >
              <DownloadIcon className="size-4" aria-hidden />
              {t('download')}
            </a>
          </div>
        ) : (
          <div className="space-y-2 text-center" data-testid="share-public-unavailable">
            <Link2OffIcon className="mx-auto size-10 text-muted-foreground" aria-hidden />
            <h1 className="text-lg font-semibold">{state.status === 'limited' ? t('tooManyTitle') : t('unavailableTitle')}</h1>
            <p className="text-sm text-muted-foreground">{state.status === 'limited' ? t('tooManyBody') : t('unavailableBody')}</p>
          </div>
        )}
        <p className="mt-6 text-center text-xs text-muted-foreground">{t('poweredBy')}</p>
      </div>
    </main>
  );
}
