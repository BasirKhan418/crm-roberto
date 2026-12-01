'use client';

import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { cn } from '@/lib/utils';

export type AvatarPerson = { _id: string; name: string };

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  return (parts.length === 1 ? parts[0].slice(0, 2) : `${parts[0][0]}${parts[parts.length - 1][0]}`).toUpperCase();
}

/** M03/F1: team avatars (initials), at most `max` then "+N"; the full list is in the accessible label. */
export function UserAvatarStack({ people, max = 4, className, label }: { people: AvatarPerson[]; max?: number; className?: string; label?: string }) {
  if (people.length === 0) return null;
  const shown = people.slice(0, max);
  const rest = people.length - shown.length;
  const names = people.map((person) => person.name).join(', ');
  return (
    <span className={cn('flex items-center -space-x-2', className)} role="img" aria-label={label ? `${label}: ${names}` : names} title={names}>
      {shown.map((person) => (
        <Avatar key={person._id} className="size-7 border-2 border-background">
          <AvatarFallback className="bg-sky-100 text-[10px] font-semibold text-sky-900 dark:bg-sky-900 dark:text-sky-100">{initials(person.name)}</AvatarFallback>
        </Avatar>
      ))}
      {rest > 0 ? (
        <span className="z-10 inline-flex size-7 items-center justify-center rounded-full border-2 border-background bg-slate-200 text-[10px] font-semibold text-slate-800 dark:bg-slate-700 dark:text-slate-100">+{rest}</span>
      ) : null}
    </span>
  );
}
