'use client';

import dynamic from 'next/dynamic';
import { useState } from 'react';

import { MegaphoneIcon } from 'lucide-react';

import { useLocale } from '@/components/providers/locale-provider';
import { Button } from '@/components/ui/button';
import { useAuthMe } from '@/hooks/useAuthMe';
import { showsConstruction } from '@/lib/industry/modules';
import { translate } from '@/lib/i18n/messages';
import { hasModuleActionAccess } from '@/lib/route-access';

// The report form (and the uploader inside) loads only when the button is pressed: /field stays light on phones.
const ReportExtraWorkPanel = dynamic(() => import('@/components/projects/amendments/ReportExtraWorkPanel').then((module) => module.ReportExtraWorkPanel), { ssr: false });

/** amendments:create with the construction feature (technicians have it by default; the button is hidden otherwise). */
export function useCanReportExtraWork(): boolean {
  const { user } = useAuthMe();
  return showsConstruction(user) && hasModuleActionAccess({ role: user?.role, modulePermissions: user?.modulePermissions, moduleKey: 'amendments', action: 'create' });
}

/**
 * M07/F2: the /field "Report extra work" button of an assigned project: title, description, photos and
 * suggested lines without prices (POST …/amendments/report; the managers are notified). No money anywhere.
 */
export function FieldReportExtraWork({ projectId, projectLabel, online }: { projectId: string; projectLabel: string; online: boolean }) {
  const { locale } = useLocale();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button type="button" variant="outline" className="min-h-14 w-full whitespace-normal" disabled={!online} onClick={() => setOpen(true)} data-testid={`field-report-extra-${projectId}`}>
        <MegaphoneIcon className="size-5 shrink-0" aria-hidden />
        {translate(locale, 'amendments.ui.reportExtraWork')}
      </Button>
      {open ? <ReportExtraWorkPanel open onOpenChange={setOpen} projectId={projectId} projectLabel={projectLabel} /> : null}
    </>
  );
}
