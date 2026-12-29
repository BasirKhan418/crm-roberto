'use client';

import { useId } from 'react';

import Link from 'next/link';
import useSWR from 'swr';

import { RecordPicker } from '@/components/contacts/RecordPicker';
import { fetchJson } from '@/hooks/useCustomFields';
import { useAuthMe } from '@/hooks/useAuthMe';
import { hasModuleActionAccess } from '@/lib/route-access';
import { isReadOnlyProjectStatus, PROJECT_STATUSES, type ProjectStatusValue } from '@/lib/projects/status';

/** True when the signed-in person may list projects (the picker hides itself otherwise). */
export function useCanPickProject(): boolean {
  const { user } = useAuthMe();
  return hasModuleActionAccess({ role: user?.role, modulePermissions: user?.modulePermissions, moduleKey: 'projects', action: 'view' });
}

/** Client report 24 Dec 2026 I4: a cancelled or closed project is read-only, nothing new can be put on it. */
const OPEN_STATUSES = PROJECT_STATUSES.filter((status) => !isReadOnlyProjectStatus(status));

/**
 * Test report v3 I20: picks a project (a chantier in building trades) by number and name instead of typing its id.
 * Client report 28 Dec 2026 UX-24: a searchable selector over all the projects, not a dropdown of the latest 100.
 * A stored value that is not one of the listed projects (an old free text, a closed project) stays selected, so saving
 * the form never drops it.
 */
export function ProjectSelect({
  id,
  value,
  onChange,
  noneLabel,
  currentLabel,
  className,
  testId,
  includeClosed = false,
  statuses,
  disabled,
  required,
}: {
  id?: string;
  value: string;
  /** `project` = the chosen project (its client), null when the field is emptied. */
  onChange: (value: string, project?: { _id: string; clientId?: string | null } | null) => void;
  noneLabel: string;
  /** Shown for a stored value that cannot be read; defaults to the value itself for an old free text. */
  currentLabel?: string;
  className?: string;
  testId?: string;
  /** A filter: the closed and cancelled projects can be looked up too. */
  includeClosed?: boolean;
  /** Only the projects in these statuses. */
  statuses?: readonly ProjectStatusValue[];
  disabled?: boolean;
  required?: boolean;
}) {
  const fieldId = useId();
  const canPick = useCanPickProject();
  if (!canPick) return null;
  const name = currentLabel ?? (value && !PROJECT_ID.test(value) ? value : null);
  return (
    <RecordPicker
      source="project"
      id={id ?? fieldId}
      value={value}
      onChange={onChange}
      statuses={statuses ?? (includeClosed ? undefined : OPEN_STATUSES)}
      current={name ? { _id: value, name } : null}
      noneLabel={noneLabel}
      className={className}
      testId={testId}
      disabled={disabled}
      required={required}
    />
  );
}

const PROJECT_ID = /^[a-f0-9]{24}$/i;

/** A stored project reference shown as "number · name" with a link (an old free text is shown as is). */
export function ProjectReference({ value, empty = '-' }: { value: string | null | undefined; empty?: string }) {
  const canPick = useCanPickProject();
  const id = value && PROJECT_ID.test(value) && canPick ? value : null;
  const { data } = useSWR<{ success: boolean; item: { _id: string; number: string; name: string } }>(id ? `/api/projects/${id}` : null, fetchJson, { revalidateOnFocus: false });
  if (!value) return <>{empty}</>;
  const project = data?.item;
  if (!project) return <>{value}</>;
  return (
    <Link href={`/projects/${project._id}`} className="hover:text-primary hover:underline" data-testid="project-reference">
      {`${project.number} · ${project.name}`}
    </Link>
  );
}
