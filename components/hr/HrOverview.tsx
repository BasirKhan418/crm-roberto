'use client';

import Link from 'next/link';

import { Empty, Facts, formatDay, formatPeriod, hrCount, hrText, Pill, PhoneLink, Section, type Locale, type Tone } from '@/components/hr/shared';
import { employeeCountryName } from '@/lib/hr/countries';
import { translate } from '@/lib/i18n/messages';
import type { EmployeeAbsence, EmployeeFile } from '@/lib/hr/types';
import type { PlanningDepartment } from '@/lib/planning/resources';

const ABSENCE_TONES: Record<string, Tone> = { approved: 'green', pending: 'amber' };

export function PersonalSection({ file, locale }: { file: EmployeeFile; locale: Locale }) {
  const t = hrText(locale);
  const { employee } = file;
  const { street, postalCode, city, country } = employee.address;
  const address = [street, [postalCode, city].filter(Boolean).join(' '), employeeCountryName(country, locale)].filter(Boolean).join(', ');
  return (
    <Section title={t('detail.personal')} testId="hr-personal">
      <Facts
        empty={t('detail.noData')}
        items={[
          { label: t('form.phone'), value: employee.phone ? <PhoneLink phone={employee.phone} /> : null },
          { label: t('form.email'), value: employee.email ? <a href={`mailto:${employee.email}`} className="break-all underline-offset-2 hover:underline">{employee.email}</a> : null },
          { label: t('form.address'), value: address },
          { label: t('form.birthDate'), value: employee.birthDate ? formatDay(locale, employee.birthDate, 'long') : null },
          { label: t('form.nationality'), value: employeeCountryName(employee.nationality, locale) },
          { label: t('form.nationalId'), value: employee.nationalId },
          { label: t('form.notes'), value: employee.notes ? <span className="whitespace-pre-line">{employee.notes}</span> : null },
        ]}
      />
    </Section>
  );
}

export function JobSection({ file, departments, locale, links = true }: { file: EmployeeFile; departments: PlanningDepartment[]; locale: Locale; links?: boolean }) {
  const t = hrText(locale);
  const { employee } = file;
  const day = (value: string | null) => (value ? formatDay(locale, value, 'long') : null);
  return (
    <Section title={t('detail.job')} testId="hr-job">
      <Facts
        empty={t('detail.noData')}
        items={[
          { label: t('form.jobTitle'), value: employee.jobTitle },
          { label: t('form.department'), value: employee.departmentKey ? (departments.find((row) => row.key === employee.departmentKey)?.label ?? employee.departmentKey) : null },
          { label: t('form.manager'), value: employee.manager ? links ? <Link href={`/hr/employees/${employee.manager._id}`} className="underline-offset-2 hover:underline">{employee.manager.name}</Link> : employee.manager.name : null },
          { label: t('form.contractType'), value: t(`contractTypes.${employee.contractType}`) },
          { label: t('form.startDate'), value: day(employee.startDate) },
          { label: t('form.trialEndDate'), value: day(employee.trialEndDate) },
          { label: t('form.contractEndDate'), value: day(employee.contractEndDate) },
          { label: t('form.weeklyHours'), value: employee.weeklyHours === null ? null : new Intl.NumberFormat(locale === 'fr' ? 'fr-FR' : 'en-GB').format(employee.weeklyHours) },
        ]}
      />
    </Section>
  );
}

/** Planning and equipment, read from the modules that own them. */
export function WorkSections({ file, locale, links = true }: { file: EmployeeFile; locale: Locale; links?: boolean }) {
  const t = hrText(locale);
  const linked = Boolean(file.employee.account);
  return (
    <>
      <Section title={t('detail.planning')} testId="hr-planning">
        {file.assignments.length === 0 ? (
          <Empty>{t(linked ? 'detail.planningEmpty' : 'detail.needsAccount')}</Empty>
        ) : (
          <ul className="divide-y rounded-xl border">
            {file.assignments.map((row) => (
              <li key={row._id} className="space-y-0.5 px-3 py-2 text-sm">
                {links ? (
                  <Link href={`/projects/${row.projectId}`} className="block break-words underline-offset-2 hover:underline">
                    {row.label}
                  </Link>
                ) : (
                  <span className="block break-words">{row.label}</span>
                )}
                <span className="block text-xs text-muted-foreground">{formatPeriod(locale, row.startDate, row.endDate)}</span>
              </li>
            ))}
          </ul>
        )}
      </Section>
      <Section title={t('detail.equipment')} testId="hr-equipment">
        {file.equipment.length === 0 ? (
          <Empty>{t(linked ? 'detail.equipmentEmpty' : 'detail.needsAccount')}</Empty>
        ) : (
          <ul className="divide-y rounded-xl border">
            {file.equipment.map((row) => (
              <li key={row._id} className="flex flex-wrap items-baseline justify-between gap-x-3 px-3 py-2 text-sm">
                {links ? (
                  <Link href={`/fleet/${row._id}`} className="min-w-0 underline-offset-2 hover:underline">
                    {row.name}
                  </Link>
                ) : (
                  <span className="min-w-0">{row.name}</span>
                )}
                <span className="text-xs text-muted-foreground">{[translate(locale, `garage.resources.kinds.${row.kind}`), row.reference].filter(Boolean).join(' · ')}</span>
              </li>
            ))}
          </ul>
        )}
      </Section>
    </>
  );
}

export function AbsenceRows({ absences, locale, action }: { absences: EmployeeAbsence[]; locale: Locale; action?: (row: EmployeeAbsence) => React.ReactNode }) {
  const t = hrText(locale);
  if (absences.length === 0) return <Empty>{t('absences.empty')}</Empty>;
  return (
    <ul className="divide-y rounded-xl border">
      {absences.map((row) => (
        <li key={row._id} className="flex items-center gap-2 px-3 py-2 text-sm" data-testid={`hr-absence-${row._id}`}>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="font-medium">{translate(locale, `absences.types.${row.type}`)}</span>
              <Pill tone={ABSENCE_TONES[row.status]}>{translate(locale, `absences.statuses.${row.status}`)}</Pill>
            </div>
            <p className="text-xs text-muted-foreground">
              {formatPeriod(locale, row.startDate, row.endDate)} · {hrCount(locale, 'absences.days', row.workingDays)}
            </p>
          </div>
          {action?.(row)}
        </li>
      ))}
    </ul>
  );
}
