'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';

import { AlertTriangleIcon } from 'lucide-react';
import { toast } from 'sonner';

import { RoleBadges } from '@/components/contacts/RoleBadges';
import { useLocale } from '@/components/providers/locale-provider';
import { Button } from '@/components/ui/button';
import { clientRolesOf, type ClientRole } from '@/lib/clients/roles';
import { localizeServerMessage } from '@/lib/i18n/client-locale';
import { translate } from '@/lib/i18n/messages';

type Match = { _id: string; kind: 'client' | 'supplier'; name: string; roles: ClientRole[] };

const recordUrl = (match: Match) => `/${match.kind === 'client' ? 'clients' : 'suppliers'}/${match._id}`;

/**
 * Shown while a contact is being created: the same name, VAT number or e-mail already exists, so the roles chosen here can be
 * added to that record instead of creating a duplicate.
 */
export function DuplicateContactNotice({
  name,
  vatNumber,
  email,
  roles,
  onDone,
  onUseExisting,
}: {
  name: string;
  vatNumber?: string;
  email?: string;
  roles: ClientRole[];
  onDone: () => void;
  /** Form opened from another one (choosing the client of a quote): the existing contact is chosen, the page stays. */
  onUseExisting?: (clientId: string, name: string) => void;
}) {
  const { locale } = useLocale();
  const router = useRouter();
  const [matches, setMatches] = useState<Match[]>([]);
  const [saving, setSaving] = useState<string | null>(null);

  useEffect(() => {
    const params = new URLSearchParams();
    if (name.trim().length > 1) params.set('name', name.trim());
    if ((vatNumber ?? '').trim().length > 3) params.set('vatNumber', (vatNumber ?? '').trim());
    if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test((email ?? '').trim())) params.set('email', (email ?? '').trim());
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      if (params.size === 0) return setMatches([]);
      try {
        const response = await fetch(`/api/contacts/match?${params}`, { cache: 'no-store', signal: controller.signal });
        const body = (await response.json()) as { success?: boolean; items?: Match[] };
        setMatches(response.ok && body.success ? (body.items ?? []) : []);
      } catch {
        // No answer: the form works without the notice.
      }
    }, 350);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [name, vatNumber, email]);

  const wanted: ClientRole[] = roles.length > 0 ? roles : ['client'];
  // A contact without a role is an ordinary client: it keeps being one.
  const currentRoles = (match: Match): ClientRole[] => (match.kind === 'client' && match.roles.length === 0 ? ['client'] : match.roles);
  /** Nothing to add: the record already has these roles, it only has to be opened. */
  const hasAll = (match: Match) => wanted.every((role) => currentRoles(match).includes(role));

  async function addRoles(match: Match) {
    if (hasAll(match) && onUseExisting && match.kind === 'client') {
      onDone();
      onUseExisting(match._id, match.name);
      return;
    }
    setSaving(match._id);
    try {
      const current = currentRoles(match);
      const response = await fetch(`/api${recordUrl(match)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ roles: clientRolesOf([...current, ...wanted]) }),
      });
      const body = (await response.json()) as { success?: boolean; message?: string; data?: { clientId?: string | null } };
      if (!response.ok || !body.success) throw new Error(localizeServerMessage(body.message || translate(locale, 'contacts.duplicate.failed')));
      toast.success(translate(locale, 'contacts.duplicate.added', { name: match.name }));
      onDone();
      const clientId = match.kind === 'client' ? match._id : body.data?.clientId;
      if (onUseExisting && clientId) onUseExisting(String(clientId), match.name);
      else router.push(clientId ? `/clients/${String(clientId)}` : recordUrl(match));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : translate(locale, 'contacts.duplicate.failed'));
      setSaving(null);
    }
  }

  if (matches.length === 0) return null;
  return (
    <div role="status" data-testid="duplicate-contact" className="space-y-3 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100">
      <div className="flex items-start gap-2">
        <AlertTriangleIcon className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
        <div>
          <p className="font-semibold">{translate(locale, 'contacts.duplicate.title')}</p>
          <p className="text-xs">{translate(locale, 'contacts.duplicate.hint')}</p>
        </div>
      </div>
      <ul className="space-y-2">
        {matches.map((match) => (
          <li key={`${match.kind}-${match._id}`} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-background/80 px-3 py-2 text-foreground">
            <span className="min-w-0">
              <span className="block truncate font-medium">{match.name}</span>
              <RoleBadges roles={match.roles} className="mt-0.5" />
            </span>
            <span className="flex flex-wrap gap-2">
              <Button type="button" size="sm" variant="outline" asChild>
                <Link href={recordUrl(match)} target={onUseExisting ? '_blank' : undefined}>{translate(locale, 'contacts.duplicate.open')}</Link>
              </Button>
              {hasAll(match) && !onUseExisting ? null : (
                <Button type="button" size="sm" onClick={() => void addRoles(match)} disabled={saving !== null} data-testid={`duplicate-add-role-${match._id}`}>
                  {translate(locale, hasAll(match) ? 'contacts.duplicate.use' : 'contacts.duplicate.addRole')}
                </Button>
              )}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
