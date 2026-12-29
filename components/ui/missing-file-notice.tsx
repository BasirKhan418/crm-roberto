'use client';

import Link from 'next/link';

import { FileWarningIcon } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { useAuthMe } from '@/hooks/useAuthMe';
import { translate } from '@/lib/i18n/messages';
import { canAccessCrmPath } from '@/lib/route-access';

/** Client report 29 Dec 2026: a file the storage does not have, instead of a technical error; administrators get the way to put it back. */
export function MissingFileNotice({ locale }: { locale: 'en' | 'fr' }) {
  const { user } = useAuthMe();
  const t = (key: string) => translate(locale, `fileRecovery.${key}`);
  return (
    <div className="mx-auto max-w-md space-y-2 p-6 text-center text-sm" role="status" data-testid="missing-file">
      <FileWarningIcon className="mx-auto size-8 text-amber-600" aria-hidden />
      <p className="text-base font-semibold">{t('missing.title')}</p>
      <p className="text-muted-foreground">{t('missing.message')}</p>
      <p className="text-muted-foreground">{t('missing.safe')}</p>
      {canAccessCrmPath('/settings/files', user?.role, user?.modulePermissions, user?.featureFlags) ? (
        <Button asChild variant="outline" className="min-h-11 sm:min-h-9">
          <Link href="/settings/files">{t('nav')}</Link>
        </Button>
      ) : null}
    </div>
  );
}
