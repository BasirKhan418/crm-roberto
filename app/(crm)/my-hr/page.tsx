'use client';

import { Suspense, useState } from 'react';

import Link from 'next/link';

import { PencilIcon, SirenIcon } from 'lucide-react';

import CrmShell from '@/components/crm-shell';
import { HrDocuments } from '@/components/hr/HrDocuments';
import { HrFormPanel } from '@/components/hr/HrFormPanel';
import { AbsenceRows, JobSection, PersonalSection, WorkSections } from '@/components/hr/HrOverview';
import { EmergencySection, LanguageSection, PeoplePanel } from '@/components/hr/HrPeople';
import { AdminSection, ClaimForm, ClaimsSection, LeaveSection, PaySection } from '@/components/hr/HrPay';
import { AccidentSection, CredentialSection, VisitSection } from '@/components/hr/HrRecords';
import { ClockCard, ScheduleSection } from '@/components/hr/HrTime';
import { CARD_COLUMNS, hrText, Section } from '@/components/hr/shared';
import { useHrAccess } from '@/components/hr/useHrAccess';
import { useLocale } from '@/components/providers/locale-provider';
import { Button } from '@/components/ui/button';
import ErrorMessage from '@/components/ui/ErrorMessage';
import { Skeleton } from '@/components/ui/skeleton';
import { apiMessageText, sendBusinessRequest } from '@/hooks/business-query';
import { useOwnFile } from '@/hooks/useHr';
import { usePlanningSettings } from '@/hooks/usePlanningSettings';
import { businessToday } from '@/lib/calendar/view';
import { canAccessCrmPath } from '@/lib/route-access';

const READ_ONLY = { create: false, edit: false, delete: false };

/** « My HR space »: the employee's own file (self routes only: the server finds the file from the session). */
function OwnFileContent() {
  const { locale } = useLocale();
  const t = hrText(locale);
  const { loading, allowed, user } = useHrAccess('/my-hr');
  const enabled = allowed && !loading;
  const { file, error, mutate } = useOwnFile(enabled);
  const planning = canAccessCrmPath('/planning', user?.role, user?.modulePermissions, user?.featureFlags);
  const { settings } = usePlanningSettings(enabled && planning);
  const [panel, setPanel] = useState<'contact' | 'accident' | 'claim' | null>(null);
  if (!loading && !allowed) return null;
  const refresh = () => mutate();
  const close = () => setPanel(null);
  const canProjects = canAccessCrmPath('/projects', user?.role, user?.modulePermissions, user?.featureFlags);
  const canAbsences = canAccessCrmPath('/team/absences', user?.role, user?.modulePermissions, user?.featureFlags);
  const shared = file ? { base: '/api/hr/me', documentsBase: '/api/hr/me/documents', documents: file.documents, can: READ_ONLY, canAttach: false, locale, onChanged: refresh } : null;

  return (
    <CrmShell title={t('self.title')}>
      <div className="space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-0.5">
            <h1 className="font-heading text-2xl font-bold tracking-tight">{t('self.title')}</h1>
            <p className="max-w-3xl text-sm text-muted-foreground">{t('self.subtitle')}</p>
          </div>
          {file ? (
            <div className="flex flex-wrap gap-2">
              <Button className="min-h-11 sm:min-h-9" onClick={() => setPanel('contact')} data-testid="hr-own-edit">
                <PencilIcon className="size-4" aria-hidden />
                {t('self.editContact')}
              </Button>
              <Button variant="outline" className="min-h-11 sm:min-h-9" onClick={() => setPanel('accident')} data-testid="hr-own-accident">
                <SirenIcon className="size-4" aria-hidden />
                {t('self.reportAccident')}
              </Button>
            </div>
          ) : null}
        </div>
        {error?.status === 404 ? (
          <p className="rounded-2xl border border-dashed p-8 text-center text-sm text-muted-foreground" data-testid="hr-own-none">
            {t('self.none')}
          </p>
        ) : error ? (
          <ErrorMessage message={apiMessageText(locale, error.message)} />
        ) : !file || !shared ? (
          <Skeleton className="h-96 w-full rounded-2xl" />
        ) : (
          <>
            <ClockCard locale={locale} canPickProject={canProjects} showWeek />
            <LeaveSection
              leave={file.leave}
              locale={locale}
              action={
                canAbsences ? (
                  <Button asChild variant="outline" className="min-h-11 sm:min-h-9">
                    <Link href="/team/absences">{t('self.requestAbsence')}</Link>
                  </Button>
                ) : null
              }
            />
            <div className={CARD_COLUMNS}>
              <HrDocuments base="/api/hr/me/documents" documents={file.documents} can={{ edit: false, delete: false }} confidential={false} self locale={locale} onChanged={refresh} />
              {file.claims ? <ClaimsSection claims={file.claims} locale={locale} onNew={() => setPanel('claim')} /> : null}
              <PersonalSection file={file} locale={locale} />
              <JobSection file={file} departments={settings?.planning.departments ?? []} locale={locale} links={false} />
              <EmergencySection employee={file.employee} locale={locale} />
              <LanguageSection employee={file.employee} locale={locale} />
              <CredentialSection credentials={file.credentials} {...shared} />
              {file.pay?.length ? <PaySection base="/api/hr/me" pay={file.pay} can={READ_ONLY} self locale={locale} onChanged={refresh} /> : null}
              {file.admin ? <AdminSection base="/api/hr/me" admin={file.admin} canEdit={false} locale={locale} onChanged={refresh} /> : null}
              <ScheduleSection schedule={file.schedule} locale={locale} />
              <Section title={t('self.absences')}>
                <AbsenceRows absences={file.absences} locale={locale} />
              </Section>
              {file.visits?.length ? <VisitSection visits={file.visits} self {...shared} /> : null}
              {file.accidents?.length ? <AccidentSection accidents={file.accidents} self {...shared} /> : null}
              <WorkSections file={file} locale={locale} links={false} />
            </div>
          </>
        )}
      </div>
      {file && panel === 'contact' ? <PeoplePanel mode="own" employee={file.employee} url="/api/hr/me" savedMessage={t('self.contactSaved')} locale={locale} onOpenChange={close} onSaved={refresh} /> : null}
      {file && panel === 'claim' ? <ClaimForm locale={locale} onOpenChange={close} onSaved={refresh} /> : null}
      {file && panel === 'accident' ? (
        <HrFormPanel
          open
          onOpenChange={close}
          title={t('self.reportAccident')}
          description={t('self.reportHint')}
          fields={[
            { name: 'occurredOn', label: t('accidents.occurredOn'), type: 'date', required: true },
            { name: 'occurredTime', label: t('accidents.occurredTime'), type: 'time' },
            ...(canProjects ? [{ name: 'projectId', label: t('time.project'), type: 'project' as const, wide: true, placeholder: t('time.noProject') }] : []),
            { name: 'place', label: t('accidents.place'), maxLength: 200, wide: true, hint: t('accidents.placeHint') },
            { name: 'description', label: t('accidents.description'), type: 'textarea', required: true, maxLength: 3000 },
            { name: 'injury', label: t('accidents.injury'), maxLength: 500 },
            { name: 'witnesses', label: t('accidents.witnesses'), maxLength: 500 },
          ]}
          initial={{ occurredOn: businessToday(), occurredTime: '', projectId: '', place: '', description: '', injury: '', witnesses: '' }}
          submit={(values) => sendBusinessRequest('/api/hr/me/accidents', 'POST', values)}
          onSaved={refresh}
          savedMessage={t('self.reportSent')}
          submitLabel={t('self.reportAccident')}
          locale={locale}
          testId="hr-own-accident-form"
        />
      ) : null}
    </CrmShell>
  );
}

export default function MyHrPage() {
  return (
    <Suspense fallback={null}>
      <OwnFileContent />
    </Suspense>
  );
}
