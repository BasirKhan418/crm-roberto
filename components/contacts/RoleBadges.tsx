'use client';

import { useLocale } from '@/components/providers/locale-provider';
import type { ClientRole } from '@/lib/clients/roles';
import { translate } from '@/lib/i18n/messages';
import { cn } from '@/lib/utils';

const ROLE_STYLES: Record<ClientRole, string> = {
  prospect: 'bg-amber-100 text-amber-900 dark:bg-amber-900/50 dark:text-amber-100',
  client: 'bg-sky-100 text-sky-900 dark:bg-sky-900/50 dark:text-sky-100',
  bill_to: 'bg-sky-100 text-sky-900 dark:bg-sky-900/50 dark:text-sky-100',
  owner: 'bg-indigo-100 text-indigo-900 dark:bg-indigo-900/50 dark:text-indigo-100',
  project_manager: 'bg-violet-100 text-violet-900 dark:bg-violet-900/50 dark:text-violet-100',
  architect: 'bg-violet-100 text-violet-900 dark:bg-violet-900/50 dark:text-violet-100',
  engineering_office: 'bg-violet-100 text-violet-900 dark:bg-violet-900/50 dark:text-violet-100',
  supplier: 'bg-teal-100 text-teal-900 dark:bg-teal-900/50 dark:text-teal-100',
  subcontractor: 'bg-teal-100 text-teal-900 dark:bg-teal-900/50 dark:text-teal-100',
  general_contractor: 'bg-slate-200 text-slate-900 dark:bg-slate-700 dark:text-slate-100',
  insurer: 'bg-emerald-100 text-emerald-900 dark:bg-emerald-900/50 dark:text-emerald-100',
  automotive_expert: 'bg-orange-100 text-orange-900 dark:bg-orange-900/50 dark:text-orange-100',
  leasing_company: 'bg-cyan-100 text-cyan-900 dark:bg-cyan-900/50 dark:text-cyan-100',
  fleet_manager: 'bg-slate-200 text-slate-900 dark:bg-slate-700 dark:text-slate-100',
  partner: 'bg-slate-200 text-slate-900 dark:bg-slate-700 dark:text-slate-100',
};

/** Every role of a contact, as small labels (nothing without a role: an ordinary client). */
export function RoleBadges({ roles, className }: { roles: ReadonlyArray<ClientRole>; className?: string }) {
  const { locale } = useLocale();
  if (roles.length === 0) return null;
  return (
    <span className={cn('flex flex-wrap gap-1', className)} data-testid="contact-roles">
      {roles.map((role) => (
        <span key={role} className={cn('inline-flex items-center whitespace-nowrap rounded-full px-2 py-0.5 text-[10px] font-semibold', ROLE_STYLES[role])}>
          {translate(locale, `clientRoles.${role}`)}
        </span>
      ))}
    </span>
  );
}
