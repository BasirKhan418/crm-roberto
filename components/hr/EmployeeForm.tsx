'use client';

import { HrFormPanel, type FormValues, type HrField } from '@/components/hr/HrFormPanel';
import { hrText, type Locale } from '@/components/hr/shared';
import { sendBusinessRequest } from '@/hooks/business-query';
import type { HrMember } from '@/hooks/useHr';
import { CONTRACT_TYPES, splitName, TERM_CONTRACTS, type ContractType } from '@/lib/hr/constants';
import { employeeCountryOptions, employeeCountryValue } from '@/lib/hr/countries';
import type { EmployeeView } from '@/lib/hr/types';
import type { PlanningDepartment } from '@/lib/planning/resources';

const ADDRESS = ['street', 'postalCode', 'city', 'country'] as const;

/** Create or edit an employee file. `member`: a user account to start from. The ID number shows only with confidential access. */
export function EmployeeForm({
  open,
  onOpenChange,
  employee,
  members,
  managers,
  departments,
  confidential,
  locale,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  employee: EmployeeView | null;
  members: HrMember[];
  managers: Array<{ _id: string; name: string }>;
  departments: PlanningDepartment[];
  confidential: boolean;
  locale: Locale;
  onSaved: (id: string) => Promise<unknown> | void;
}) {
  const t = hrText(locale);
  const f = (key: string) => t(`form.${key}`);
  const accounts = [
    { value: '', label: f('noAccount') },
    ...(employee?.account ? [{ value: employee.account._id, label: [employee.account.name, employee.account.email].filter(Boolean).join(' · ') }] : []),
    ...members.map((member) => ({ value: member._id, label: [member.name, member.email].filter(Boolean).join(' · ') })),
  ];
  // A freelance or other contract keeps an end date it already has; a permanent one has none.
  const hasTerm = (values: FormValues) => TERM_CONTRACTS.includes(values.contractType as ContractType) || (values.contractType !== 'permanent' && Boolean(employee?.contractEndDate));
  const fields: HrField[] = [
    { name: 'userId', label: f('account'), type: 'select', options: accounts, hint: f('accountHint'), wide: true },
    { name: 'firstName', label: f('firstName'), required: true, maxLength: 80, group: f('identity') },
    // Older files without a last name can still be saved.
    { name: 'lastName', label: f('lastName'), required: !employee || Boolean(employee.lastName), maxLength: 80 },
    { name: 'employeeNumber', label: f('employeeNumber'), maxLength: 30, hint: employee ? undefined : f('employeeNumberHint') },
    { name: 'birthDate', label: f('birthDate'), type: 'date' },
    { name: 'nationality', label: f('nationality'), type: 'select', options: employeeCountryOptions(locale, employee?.nationality) },
    ...(confidential ? [{ name: 'nationalId', label: f('nationalId'), maxLength: 40 }] : []),
    { name: 'jobTitle', label: f('jobTitle'), maxLength: 120, group: f('work') },
    { name: 'departmentKey', label: f('department'), type: 'select', options: [{ value: '', label: t('dashboard.noDepartment') }, ...departments.map((row) => ({ value: row.key, label: row.label }))] },
    { name: 'managerId', label: f('manager'), type: 'select', options: [{ value: '', label: t('actions.none') }, ...managers.filter((row) => row._id !== employee?._id).map((row) => ({ value: row._id, label: row.name }))] },
    { name: 'contractType', label: f('contractType'), type: 'select', options: CONTRACT_TYPES.map((value) => ({ value, label: t(`contractTypes.${value}`) })) },
    { name: 'startDate', label: f('startDate'), type: 'date' },
    { name: 'trialEndDate', label: f('trialEndDate'), type: 'date' },
    { name: 'contractEndDate', label: f('contractEndDate'), type: 'date', when: hasTerm },
    { name: 'weeklyHours', label: f('weeklyHours'), type: 'number' },
    { name: 'phone', label: f('phone'), type: 'tel', maxLength: 40, group: f('contact') },
    { name: 'email', label: f('email'), type: 'email', maxLength: 200 },
    { name: 'street', label: f('street'), maxLength: 200, wide: true },
    { name: 'postalCode', label: f('postalCode'), maxLength: 20 },
    { name: 'city', label: f('city'), maxLength: 100 },
    { name: 'country', label: f('country'), type: 'select', options: employeeCountryOptions(locale, employee?.address.country) },
    { name: 'notes', label: f('notes'), type: 'textarea', maxLength: 2000, hint: f('notesHint') },
  ];
  const initial: FormValues = {
    userId: employee?.account?._id ?? '',
    firstName: employee?.firstName ?? '',
    lastName: employee?.lastName ?? '',
    employeeNumber: employee?.employeeNumber ?? '',
    birthDate: employee?.birthDate ?? '',
    nationality: employeeCountryValue(employee?.nationality),
    nationalId: employee?.nationalId ?? '',
    jobTitle: employee?.jobTitle ?? '',
    departmentKey: employee?.departmentKey ?? '',
    managerId: employee?.manager?._id ?? '',
    contractType: employee?.contractType ?? 'permanent',
    startDate: employee?.startDate ?? '',
    trialEndDate: employee?.trialEndDate ?? '',
    contractEndDate: employee?.contractEndDate ?? '',
    weeklyHours: employee?.weeklyHours === null || employee?.weeklyHours === undefined ? '' : String(employee.weeklyHours),
    phone: employee?.phone ?? '',
    email: employee?.email ?? '',
    ...Object.fromEntries(ADDRESS.map((key) => [key, employee?.address[key] ?? ''])),
    country: employeeCountryValue(employee?.address.country),
    notes: employee?.notes ?? '',
  };

  return (
    <HrFormPanel<{ item: { _id: string } }>
      open={open}
      onOpenChange={onOpenChange}
      title={employee ? f('editTitle') : f('newTitle')}
      fields={fields}
      initial={initial}
      // Choosing an account fills in the empty fields it knows.
      derive={(name, value, values) => {
        if (name !== 'userId' || employee) return {};
        const member = members.find((row) => row._id === value);
        if (!member) return {};
        const known: Record<string, string | null> = { ...splitName(member.name), email: member.email, phone: member.phone, jobTitle: member.jobTitle, departmentKey: member.departmentKey };
        return Object.fromEntries(Object.entries(known).filter(([key, next]) => next && !values[key])) as FormValues;
      }}
      submit={({ street, postalCode, city, country, ...rest }) => {
        // Hidden = no end date: a contract that became permanent does not keep the old one and its reminders.
        const body = { contractEndDate: '', ...rest, address: { street, postalCode, city, country } };
        return employee ? sendBusinessRequest(`/api/hr/employees/${employee._id}`, 'PATCH', body) : sendBusinessRequest('/api/hr/employees', 'POST', body);
      }}
      onSaved={(data) => onSaved(data.item._id)}
      locale={locale}
      testId="hr-employee-form"
    />
  );
}
