'use client';

import { Suspense, use, useState } from 'react';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';

import { ArrowLeftIcon, LogOutIcon, PencilIcon, PlusIcon, RotateCcwIcon } from 'lucide-react';
import { toast } from 'sonner';

import { ContactProfileTabs, type ProfileTab } from '@/components/contacts/ContactProfileTabs';
import CrmShell from '@/components/crm-shell';
import { DeleteButton } from '@/components/hr/DeleteButton';
import { EmployeeForm } from '@/components/hr/EmployeeForm';
import { HrDocuments } from '@/components/hr/HrDocuments';
import { HrFormPanel } from '@/components/hr/HrFormPanel';
import { AbsenceRows, JobSection, PersonalSection, WorkSections } from '@/components/hr/HrOverview';
import { EmergencySection, LanguageSection, PeoplePanel } from '@/components/hr/HrPeople';
import { AdminSection, ClaimsSection, LeaveSection, PaySection } from '@/components/hr/HrPay';
import { AccidentSection, CredentialSection, VisitSection } from '@/components/hr/HrRecords';
import { SchedulePanel, ScheduleSection } from '@/components/hr/HrTime';
import { formatDay, hrText, Initials, Pill, Section } from '@/components/hr/shared';
import { useHrAccess } from '@/components/hr/useHrAccess';
import { useLocale } from '@/components/providers/locale-provider';
import { Button } from '@/components/ui/button';
import ErrorMessage from '@/components/ui/ErrorMessage';
import { Skeleton } from '@/components/ui/skeleton';
import { apiMessageText, replaceQueryParam, sendBusinessRequest } from '@/hooks/business-query';
import { useEmployeeFile, useEmployees, useHrMembers } from '@/hooks/useHr';
import { usePlanningSettings } from '@/hooks/usePlanningSettings';
import { ABSENCE_TYPES } from '@/lib/absences/constants';
import { businessToday } from '@/lib/calendar/view';
import { translate } from '@/lib/i18n/messages';

type PanelName = 'edit' | 'leave' | 'languages' | 'contacts' | 'absence' | 'schedule' | 'leave-right' | null;

function EmployeeContent({ id }: { id: string }) {
  const { locale } = useLocale();
  const t = hrText(locale);
  const params = useSearchParams();
  const { loading, allowed, can, user } = useHrAccess('/hr');
  const enabled = allowed && !loading;
  const { file, error, mutate } = useEmployeeFile(enabled ? id : null);
  const { settings } = usePlanningSettings(enabled);
  const [panel, setPanel] = useState<PanelName>(null);
  const { employees } = useEmployees(false, enabled && panel === 'edit');
  const { members } = useHrMembers(enabled && panel === 'edit' && can('hr', 'edit'));
  if (!loading && !allowed) return null;

  const departments = settings?.planning.departments ?? [];
  const employee = file?.employee ?? null;
  const url = `/api/hr/employees/${id}`;
  const close = () => setPanel(null);
  const refresh = () => mutate();
  const canEdit = can('hr', 'edit');
  const confidentialEdit = can('hrConfidential', 'edit');

  async function restore() {
    const result = await sendBusinessRequest(url, 'PATCH', { leftAt: null });
    if (!result.ok) toast.error(apiMessageText(locale, result.message));
    else {
      toast.success(t('actions.saved'));
      await mutate();
    }
  }

  const tabs: ProfileTab[] = [];
  if (file && employee) {
    const records = (moduleKey: 'hr' | 'hrConfidential') => ({ base: url, documentsBase: `${url}/documents`, documents: file.documents, can: { create: can(moduleKey, 'create'), edit: can(moduleKey, 'edit'), delete: can(moduleKey, 'delete') }, canAttach: canEdit && (moduleKey === 'hr' || confidentialEdit), locale, onChanged: refresh });
    tabs.push(
      {
        value: 'overview',
        label: t('detail.tabs.overview'),
        content: (
          <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
            <PersonalSection file={file} locale={locale} />
            <JobSection file={file} departments={departments} locale={locale} />
            <EmergencySection employee={employee} locale={locale} onEdit={canEdit ? () => setPanel('contacts') : undefined} />
            <LanguageSection employee={employee} locale={locale} onEdit={canEdit ? () => setPanel('languages') : undefined} />
            <WorkSections file={file} locale={locale} />
          </div>
        ),
      },
      { value: 'credentials', label: t('detail.tabs.credentials'), count: file.credentials.length, content: <CredentialSection credentials={file.credentials} {...records('hr')} /> }
    );
    if (file.visits && file.accidents) {
      tabs.push({
        value: 'health',
        label: t('detail.tabs.health'),
        count: file.visits.length + file.accidents.length,
        content: (
          <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
            <VisitSection visits={file.visits} {...records('hrConfidential')} />
            <AccidentSection accidents={file.accidents} {...records('hrConfidential')} />
          </div>
        ),
      });
    }
    const own = employee.account?._id === user?.id;
    if (file.pay && file.admin) {
      tabs.push({
        value: 'pay',
        label: t('detail.tabs.pay'),
        content: (
          <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
            <PaySection base={url} pay={file.pay} can={{ create: can('hrConfidential', 'create'), edit: confidentialEdit, delete: can('hrConfidential', 'delete') }} locale={locale} onChanged={refresh} />
            <AdminSection base={url} admin={file.admin} canEdit={confidentialEdit} locale={locale} onChanged={refresh} />
          </div>
        ),
      });
    }
    tabs.push({
      value: 'time',
      label: t('detail.tabs.time'),
      content: (
        <ScheduleSection
          schedule={file.schedule}
          locale={locale}
          onEdit={can('hrTime', 'edit') ? () => setPanel('schedule') : undefined}
          action={
            can('hrTime', 'view') ? (
              <Button asChild variant="outline" className="min-h-11 sm:min-h-9">
                <Link href={`/hr/time?employee=${id}`}>{t('nav.time')}</Link>
              </Button>
            ) : null
          }
        />
      ),
    });
    tabs.push(
      {
        value: 'absences',
        label: t('detail.tabs.absences'),
        count: file.absences.length,
        content: (
          <div className="space-y-4">
            <LeaveSection leave={file.leave} locale={locale} onEdit={canEdit ? () => setPanel('leave-right') : undefined} />
            <Section
              title={t('absences.title')}
              hint={employee.account ? undefined : t('absences.withoutAccount')}
              action={
                <div className="flex flex-wrap gap-2">
                  {employee.account ? (
                    <Button asChild variant="outline" className="min-h-11 sm:min-h-9">
                      <Link href="/team/absences">{t('absences.openTeam')}</Link>
                    </Button>
                  ) : null}
                  {canEdit && !own ? (
                    <Button type="button" className="min-h-11 sm:min-h-9" onClick={() => setPanel('absence')} data-testid="hr-absence-add">
                      <PlusIcon className="size-4" aria-hidden />
                      {t('absences.new')}
                    </Button>
                  ) : null}
                </div>
              }
              testId="hr-absences"
            >
              <AbsenceRows absences={file.absences} locale={locale} action={canEdit && !employee.account ? (row) => <DeleteButton url={`${url}/absences/${row._id}`} label={t('absences.cancel')} locale={locale} onDeleted={refresh} /> : undefined} />
            </Section>
          </div>
        ),
      },
      ...(file.claims ? [{ value: 'expenses', label: t('detail.tabs.expenses'), count: file.claims.length, content: <ClaimsSection claims={file.claims} locale={locale} links /> }] : []),
      { value: 'documents', label: t('detail.tabs.documents'), count: file.documents.length, content: <HrDocuments base={`${url}/documents`} documents={file.documents} can={{ edit: canEdit, delete: can('hr', 'delete') }} confidential={confidentialEdit} locale={locale} onChanged={refresh} /> }
    );
  }

  return (
    <CrmShell title={employee?.name ?? t('title')}>
      <div className="space-y-5">
        <Link href="/hr/employees" className="inline-flex min-h-11 items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground sm:min-h-8">
          <ArrowLeftIcon className="size-4" aria-hidden />
          {t('actions.back')}
        </Link>
        {error ? (
          <ErrorMessage message={error.status === 404 ? t('detail.notFound') : apiMessageText(locale, error.message)} />
        ) : !file || !employee ? (
          <Skeleton className="h-96 w-full rounded-2xl" />
        ) : (
          <>
            <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
              <div className="flex min-w-0 flex-1 items-start gap-4">
                <Initials name={employee.name} className="size-16 text-xl" />
                <div className="min-w-0 flex-1 space-y-1">
                  <h1 className="font-heading text-2xl font-bold tracking-tight break-words" data-testid="hr-employee-name">
                    {employee.name}
                  </h1>
                  <p className="text-sm text-muted-foreground">{[employee.employeeNumber, employee.jobTitle, t(`contractTypes.${employee.contractType}`)].filter(Boolean).join(' · ')}</p>
                  <div className="flex flex-wrap gap-1.5">
                    {employee.leftAt ? <Pill tone="amber">{t('list.left', { date: formatDay(locale, employee.leftAt) })}</Pill> : null}
                    <Pill tone={employee.account?.active ? 'green' : 'neutral'} testId="hr-account-pill">
                      {employee.account ? `${employee.account.email ?? employee.account.name}${employee.account.active ? '' : ` (${t('detail.accountInactive')})`}` : t('list.noAccount')}
                    </Pill>
                  </div>
                </div>
              </div>
              {canEdit ? (
                <div className="flex shrink-0 flex-wrap gap-2">
                  <Button className="min-h-11 sm:min-h-9" onClick={() => setPanel('edit')} data-testid="hr-employee-edit">
                    <PencilIcon className="size-4" aria-hidden />
                    {t('actions.edit')}
                  </Button>
                  {employee.leftAt ? (
                    <Button variant="outline" className="min-h-11 sm:min-h-9" onClick={() => void restore()} data-testid="hr-employee-restore">
                      <RotateCcwIcon className="size-4" aria-hidden />
                      {t('detail.restore')}
                    </Button>
                  ) : (
                    <Button variant="outline" className="min-h-11 sm:min-h-9" onClick={() => setPanel('leave')} data-testid="hr-employee-leave">
                      <LogOutIcon className="size-4" aria-hidden />
                      {t('detail.leave')}
                    </Button>
                  )}
                </div>
              ) : null}
            </div>
            {file.visits ? null : <p className="text-xs text-muted-foreground">{t('detail.restricted')}</p>}
            <ContactProfileTabs tabs={tabs} active={params.get('tab') ?? 'overview'} onChange={(value) => replaceQueryParam('tab', value === 'overview' ? null : value)} data-testid="hr-tabs" />
          </>
        )}
      </div>
      {employee && panel === 'edit' && employees ? <EmployeeForm open onOpenChange={close} employee={employee} members={members} managers={employees} departments={departments} confidential={confidentialEdit} locale={locale} onSaved={refresh} /> : null}
      {employee && (panel === 'languages' || panel === 'contacts') ? <PeoplePanel mode={panel} employee={employee} url={url} locale={locale} onOpenChange={close} onSaved={refresh} /> : null}
      {file && panel === 'schedule' ? <SchedulePanel url={`${url}/schedule`} schedule={file.schedule} locale={locale} onOpenChange={close} onSaved={refresh} /> : null}
      {file && panel === 'leave-right' ? (
        <HrFormPanel
          open
          onOpenChange={close}
          title={t('leave.title', { year: file.leave.year })}
          description={t('leave.isDefault')}
          fields={[
            { name: 'days', label: t('leave.days', { year: file.leave.year }), type: 'number', required: true },
            { name: 'carryOver', label: t('leave.carryOver'), type: 'number' },
          ]}
          initial={{ days: String(file.leave.days), carryOver: String(file.leave.carryOver) }}
          submit={(values) => sendBusinessRequest(`${url}/leave`, 'PUT', { year: file.leave.year, days: String(values.days).replace(',', '.'), carryOver: String(values.carryOver).replace(',', '.') })}
          onSaved={refresh}
          locale={locale}
          testId="hr-leave-right-form"
        />
      ) : null}
      {employee && panel === 'leave' ? (
        <HrFormPanel open onOpenChange={close} title={t('detail.leaveTitle')} description={t('detail.leaveDescription')} fields={[{ name: 'leftAt', label: t('detail.leaveDate'), type: 'date', required: true, wide: true }]} initial={{ leftAt: businessToday() }} submit={(values) => sendBusinessRequest(url, 'PATCH', values)} onSaved={refresh} locale={locale} testId="hr-leave-form" />
      ) : null}
      {employee && panel === 'absence' ? (
        <HrFormPanel
          open
          onOpenChange={close}
          title={t('absences.new')}
          description={employee.account ? t('absences.approvedAtOnce') : t('absences.withoutAccount')}
          fields={[
            { name: 'type', label: t('absences.type'), type: 'select', options: ABSENCE_TYPES.map((value) => ({ value, label: translate(locale, `absences.types.${value}`) })), wide: true },
            { name: 'startDate', label: t('absences.startDate'), type: 'date', required: true },
            { name: 'endDate', label: t('absences.endDate'), type: 'date', required: true },
          ]}
          initial={{ type: 'holiday', startDate: '', endDate: '' }}
          submit={(values) => sendBusinessRequest(`${url}/absences`, 'POST', values)}
          onSaved={refresh}
          locale={locale}
          testId="hr-absence-form"
        />
      ) : null}
    </CrmShell>
  );
}

export default function EmployeePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return (
    <Suspense fallback={null}>
      <EmployeeContent id={id} />
    </Suspense>
  );
}
