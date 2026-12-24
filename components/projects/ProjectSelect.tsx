'use client';

import Link from 'next/link';
import useSWR from 'swr';

import { fetchJson } from '@/hooks/useCustomFields';
import { useAuthMe } from '@/hooks/useAuthMe';
import { useProjects } from '@/hooks/useProjects';
import { hasModuleActionAccess } from '@/lib/route-access';
import { isReadOnlyProjectStatus } from '@/lib/projects/status';
import { cn } from '@/lib/utils';

/** True when the signed-in person may list projects (the picker hides itself otherwise). */
export function useCanPickProject(): boolean {
  const { user } = useAuthMe();
  return hasModuleActionAccess({ role: user?.role, modulePermissions: user?.modulePermissions, moduleKey: 'projects', action: 'view' });
}

/**
 * Test report v3 I20: picks a project (a chantier in building trades) by number and name instead of typing its id.
 * A stored value that is not one of the listed projects (an old free text, or a project past the first 100) stays
 * selectable, so saving the form never drops it.
 */
export function ProjectSelect({
  id,
  value,
  onChange,
  noneLabel,
  currentLabel,
  className,
  testId,
  enabled = true,
  includeClosed = false,
}: {
  id?: string;
  value: string;
  /** `project` = the chosen project (its client), when it is one of the listed projects. */
  onChange: (value: string, project?: { _id: string; clientId?: string | null } | null) => void;
  noneLabel: string;
  /** Shown for a stored value that is not in the list; defaults to the value itself. */
  currentLabel?: string;
  className?: string;
  testId?: string;
  enabled?: boolean;
  /** A filter: the closed and cancelled projects can be looked up too. */
  includeClosed?: boolean;
}) {
  const canPick = useCanPickProject();
  const { projects } = useProjects({ limit: 100, sortBy: 'number', sortOrder: 'desc' }, enabled && canPick);
  if (!canPick) return null;
  // Client report 24 Dec 2026 I4: a cancelled or closed project is read-only, nothing new can be put on it. The one
  // already chosen stays visible.
  const choices = (projects ?? []).filter((project) => includeClosed || project._id === value || !isReadOnlyProjectStatus(project.status));
  const listed = choices.some((project) => project._id === value);
  return (
    <select
      id={id}
      className={cn('h-10 w-full rounded-lg border border-input bg-background px-2.5 text-sm', className)}
      value={value}
      onChange={(event) => onChange(event.target.value, (projects ?? []).find((project) => project._id === event.target.value) ?? null)}
      data-testid={testId}
    >
      <option value="">{noneLabel}</option>
      {value && !listed ? <option value={value}>{currentLabel ?? value}</option> : null}
      {choices.map((project) => (
        <option key={project._id} value={project._id}>
          {`${project.number} · ${project.name}`}
        </option>
      ))}
    </select>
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
