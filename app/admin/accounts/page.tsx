'use client';

/**
 * Super Admin → Accounts (/admin/accounts): find any registered email (current or released), see which company it
 * belongs to and in what state, and recover it: reactivate a suspended account of a live company, or release the email
 * of an account left without a live workspace so a new company can be created with it.
 * API: GET /api/admin/accounts?q=, POST /api/admin/accounts/[id]/release, PATCH /api/admin/users (reactivate).
 */
import Link from 'next/link';
import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { ArrowUpRight, Building2, Loader2, MailX, RotateCcw, Search, UserRound } from 'lucide-react';
import { toast } from 'sonner';

import { useLocale } from '@/components/providers/locale-provider';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Button, buttonVariants } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { AdminRequestError, sendAdminJson } from '@/hooks/useAdminCommercial';
import { resolveTranslatedText } from '@/lib/i18n/messages';

type WorkspaceState = 'live' | 'none' | 'missing' | 'deleted' | 'abandoned' | 'placeholder';

type AccountView = {
  id: string;
  name: string;
  email: string;
  releasedEmail: string | null;
  releasedAt: string | null;
  role: string;
  accountStatus: 'active' | 'suspended';
  emailVerified: boolean;
  invitationStatus: string | null;
  isOwner: boolean;
  createdAt: string | null;
  lastLoginAt: string | null;
  workspace: {
    state: WorkspaceState;
    company: { id: string; name: string; slug: string | null; status: string; deletedAt: string | null; createdAt: string | null } | null;
  };
  releasable: boolean;
};

type RegistrationView = { id: string; status: string; companyName: string; ownerName: string; email: string; createdAt: string | null; companyId: string | null };

const messages = {
  en: {
    searchLabel: 'Email or name',
    searchPlaceholder: 'e.g. info@company.lu',
    search: 'Search',
    hint: 'Type at least 3 characters. Released addresses are found too.',
    intro: 'One line per company a person belongs to. The same email can be in several companies, each with its own role and status.',
    noResults: 'No account or registration matches this search.',
    accounts: 'Accounts',
    registrations: 'Public registrations',
    active: 'Active',
    suspended: 'Suspended',
    released: 'Email released',
    archived: 'Archived account (history only)',
    freeNote: (email: string) => `${email} was detached from this record. This archived record cannot sign in; it is kept only for history.`,
    verified: 'Email verified',
    notVerified: 'Email not verified',
    owner: 'Owner',
    formerEmail: 'Former email',
    created: 'Created',
    lastLogin: 'Last sign-in',
    never: 'Never',
    company: 'Company',
    noCompany: 'No company',
    openCompany: 'Open company',
    workspace: {
      live: 'Active workspace',
      none: 'No workspace',
      missing: 'Company missing',
      deleted: 'Company deleted',
      abandoned: 'Never activated',
      placeholder: 'Empty placeholder workspace',
    } satisfies Record<WorkspaceState, string>,
    explain: {
      live: '',
      none: 'This account has no company. It does not block its email: the person can join or create a company.',
      missing: 'The company of this account no longer exists. It does not block its email: the person can join or create a company.',
      deleted: 'The company of this account was deleted. It does not block its email: the person can join or create a company.',
      abandoned: 'Nobody can sign in to this account: its invitation expired or was revoked, or its email was never verified. It does not block its email.',
      placeholder: 'This account only owns an empty workspace created automatically (no other user, no trial, no licence, no data).',
    } satisfies Record<WorkspaceState, string>,
    reactivate: 'Reactivate',
    release: 'Release email',
    releaseTitle: 'Release this email address?',
    releaseText: (email: string) => `${email} is detached from this old record. This is only a clean-up: an email never blocks a new company or invitation. The record is kept for history, suspended, under a placeholder address.`,
    releasePlaceholder: 'The empty placeholder workspace will be closed too.',
    cancel: 'Cancel',
    createCompany: 'Create a company with this email',
    reactivated: 'The account has been reactivated.',
    error: 'Something went wrong. Please try again.',
    regStatus: { pending_verification: 'Code not confirmed', pending_approval: 'Waiting for approval', approved: 'Approved', rejected: 'Rejected' } as Record<string, string>,
  },
  fr: {
    searchLabel: 'E-mail ou nom',
    searchPlaceholder: 'ex. info@entreprise.lu',
    search: 'Rechercher',
    hint: 'Saisissez au moins 3 caractères. Les adresses libérées sont aussi trouvées.',
    intro: 'Une ligne par entreprise à laquelle une personne appartient. Le même e-mail peut être dans plusieurs entreprises, avec un rôle et un statut propres à chacune.',
    noResults: 'Aucun compte ni inscription ne correspond à cette recherche.',
    accounts: 'Comptes',
    registrations: 'Inscriptions publiques',
    active: 'Actif',
    suspended: 'Suspendu',
    released: 'E-mail libéré',
    archived: 'Compte archivé (historique uniquement)',
    freeNote: (email: string) => `${email} a été détaché de cet enregistrement. Cet enregistrement archivé ne peut pas se connecter ; il est conservé uniquement pour l’historique.`,
    verified: 'E-mail vérifié',
    notVerified: 'E-mail non vérifié',
    owner: 'Propriétaire',
    formerEmail: 'Ancien e-mail',
    created: 'Créé le',
    lastLogin: 'Dernière connexion',
    never: 'Jamais',
    company: 'Entreprise',
    noCompany: 'Aucune entreprise',
    openCompany: 'Ouvrir l’entreprise',
    workspace: {
      live: 'Espace actif',
      none: 'Aucun espace',
      missing: 'Entreprise introuvable',
      deleted: 'Entreprise supprimée',
      abandoned: 'Jamais activé',
      placeholder: 'Espace vide créé automatiquement',
    } satisfies Record<WorkspaceState, string>,
    explain: {
      live: '',
      none: 'Ce compte n’a aucune entreprise. Il ne bloque pas son e-mail : la personne peut rejoindre ou créer une entreprise.',
      missing: 'L’entreprise de ce compte n’existe plus. Il ne bloque pas son e-mail : la personne peut rejoindre ou créer une entreprise.',
      deleted: 'L’entreprise de ce compte a été supprimée. Il ne bloque pas son e-mail : la personne peut rejoindre ou créer une entreprise.',
      abandoned: 'Personne ne peut se connecter à ce compte : son invitation a expiré ou a été révoquée, ou son e-mail n’a jamais été vérifié. Il ne bloque pas son e-mail.',
      placeholder: 'Ce compte ne possède qu’un espace vide créé automatiquement (aucun autre utilisateur, ni essai, ni licence, ni donnée).',
    } satisfies Record<WorkspaceState, string>,
    reactivate: 'Réactiver',
    release: 'Libérer l’e-mail',
    releaseTitle: 'Libérer cette adresse e-mail ?',
    releaseText: (email: string) => `${email} sera détaché de cet ancien enregistrement. C’est un simple nettoyage : un e-mail ne bloque jamais une nouvelle entreprise ni une invitation. L’enregistrement est conservé pour l’historique, suspendu, sous une adresse de remplacement.`,
    releasePlaceholder: 'L’espace vide créé automatiquement sera aussi fermé.',
    cancel: 'Annuler',
    createCompany: 'Créer une entreprise avec cet e-mail',
    reactivated: 'Le compte a été réactivé.',
    error: 'Une erreur est survenue. Veuillez réessayer.',
    regStatus: { pending_verification: 'Code non confirmé', pending_approval: 'En attente de validation', approved: 'Validée', rejected: 'Refusée' } as Record<string, string>,
  },
} as const;

const stateTone: Record<WorkspaceState, string> = {
  live: 'border-emerald-200 bg-emerald-50 text-emerald-800',
  none: 'border-amber-200 bg-amber-50 text-amber-800',
  missing: 'border-amber-200 bg-amber-50 text-amber-800',
  deleted: 'border-rose-200 bg-rose-50 text-rose-800',
  abandoned: 'border-amber-200 bg-amber-50 text-amber-800',
  placeholder: 'border-amber-200 bg-amber-50 text-amber-800',
};

export default function AdminAccountsPage() {
  return (
    <Suspense fallback={<Skeleton className="h-40 rounded-2xl" />}>
      <AccountsLookup />
    </Suspense>
  );
}

function AccountsLookup() {
  const { locale } = useLocale();
  const t = messages[locale];
  const searchParams = useSearchParams();
  const initial = searchParams.get('q') ?? '';
  const [query, setQuery] = useState(initial);
  const [submitted, setSubmitted] = useState(initial.trim().length >= 3 ? initial.trim() : '');
  const [accounts, setAccounts] = useState<AccountView[] | null>(null);
  const [registrations, setRegistrations] = useState<RegistrationView[]>([]);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [releasing, setReleasing] = useState<AccountView | null>(null);
  const latest = useRef(0);

  const dateText = (value: string | null) => (value ? new Date(value).toLocaleString(locale === 'fr' ? 'fr-FR' : 'en-GB', { dateStyle: 'medium', timeStyle: 'short' }) : t.never);
  const errorText = (error: unknown) =>
    resolveTranslatedText(locale, error instanceof Error ? error.message : undefined, t.error, error instanceof AdminRequestError ? (error.extra as Record<string, string | number>) : undefined);

  const load = useCallback(async (q: string) => {
    if (q.length < 3) return;
    const request = ++latest.current;
    setLoading(true);
    try {
      const response = await fetch(`/api/admin/accounts?q=${encodeURIComponent(q)}`, { cache: 'no-store' });
      const payload = (await response.json().catch(() => ({}))) as { success?: boolean; message?: string; accounts?: AccountView[]; registrations?: RegistrationView[] };
      if (request !== latest.current) return;
      if (!response.ok || payload.success === false) throw new Error(payload.message || `HTTP ${response.status}`);
      setAccounts(payload.accounts ?? []);
      setRegistrations(payload.registrations ?? []);
    } catch (error) {
      if (request === latest.current) toast.error(errorText(error));
    } finally {
      if (request === latest.current) setLoading(false);
    }
    // errorText only depends on the locale
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [locale]);

  useEffect(() => {
    if (submitted) void load(submitted);
  }, [submitted, load]);

  function submit(event: React.FormEvent) {
    event.preventDefault();
    const q = query.trim();
    if (q.length < 3) return;
    const url = new URL(window.location.href);
    url.searchParams.set('q', q);
    window.history.replaceState(null, '', url);
    if (q === submitted) void load(q);
    else setSubmitted(q);
  }

  async function reactivate(account: AccountView) {
    setBusyId(account.id);
    try {
      await sendAdminJson('/api/admin/users', 'PATCH', { userId: account.id, account_status: 'active' });
      toast.success(t.reactivated);
      await load(submitted);
    } catch (error) {
      toast.error(errorText(error));
    } finally {
      setBusyId(null);
    }
  }

  async function confirmRelease() {
    if (!releasing) return;
    setBusyId(releasing.id);
    try {
      const result = await sendAdminJson<{ message?: string }>(`/api/admin/accounts/${releasing.id}/release`, 'POST');
      toast.success(resolveTranslatedText(locale, result.message, t.released));
      setReleasing(null);
      await load(submitted);
    } catch (error) {
      toast.error(errorText(error));
    } finally {
      setBusyId(null);
    }
  }

  const hasResults = (accounts?.length ?? 0) > 0 || registrations.length > 0;

  return (
    <div className="space-y-4">
      <Card className="rounded-2xl border-slate-200/80 bg-white py-0 shadow-sm dark:border-slate-800/70 dark:bg-slate-950/40">
        <CardContent className="space-y-3 p-4 sm:p-5">
          <p className="text-sm text-muted-foreground">{t.intro}</p>
          <form onSubmit={submit} className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto]">
            <div className="relative min-w-0">
              <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                data-testid="admin-accounts-search"
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={t.searchPlaceholder}
                aria-label={t.searchLabel}
                autoComplete="off"
                className="h-11 rounded-xl pl-9"
              />
            </div>
            <Button type="submit" className="h-11 rounded-xl px-5" disabled={query.trim().length < 3 || loading} data-testid="admin-accounts-submit">
              {loading ? <Loader2 className="size-4 animate-spin" /> : <Search className="size-4" />}
              {t.search}
            </Button>
          </form>
          <p className="text-xs text-muted-foreground">{t.hint}</p>
        </CardContent>
      </Card>

      {loading && accounts === null ? (
        <div className="space-y-3">{Array.from({ length: 2 }).map((_, index) => <Skeleton key={index} className="h-40 rounded-2xl" />)}</div>
      ) : accounts !== null && !hasResults ? (
        <p className="rounded-2xl border border-dashed border-slate-200 bg-white/60 p-6 text-center text-sm text-muted-foreground dark:border-slate-800">{t.noResults}</p>
      ) : null}

      {accounts && accounts.length > 0 ? (
        <section className="space-y-3" aria-label={t.accounts}>
          <h2 className="font-heading text-lg font-semibold">{t.accounts} <span className="text-sm font-normal text-muted-foreground tabular-nums">({accounts.length})</span></h2>
          <ul className="grid gap-3 xl:grid-cols-2" data-testid="admin-accounts-results">
            {accounts.map((account) => {
              const company = account.workspace.company;
              const state = account.workspace.state;
              const canReactivate = !account.releasedAt && account.accountStatus === 'suspended' && state === 'live' && company?.status === 'active';
              const shownEmail = account.releasedEmail ?? account.email;
              return (
                <li key={account.id} data-testid="admin-account-row" data-released={account.releasedAt ? 'true' : undefined} className={`flex min-w-0 flex-col gap-3 rounded-2xl border p-4 dark:border-slate-800/70 ${account.releasedAt ? 'border-dashed border-slate-300 bg-slate-50/70 dark:bg-slate-900/30' : 'border-slate-200/80 bg-white shadow-sm dark:bg-slate-950/40'}`}>
                  <div className="flex min-w-0 items-start gap-3">
                    <div className="flex size-10 shrink-0 items-center justify-center rounded-full bg-slate-100 text-slate-600 dark:bg-slate-900">
                      <UserRound className="size-5" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium text-slate-900 dark:text-slate-50">{account.name || '—'}</p>
                      <p className={`break-all text-sm text-muted-foreground ${account.releasedAt ? 'line-through decoration-slate-400' : ''}`}>{shownEmail}</p>
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {account.releasedAt ? (
                          <Badge variant="outline" className="rounded-full border-slate-300 bg-slate-100 text-slate-700">{t.archived}</Badge>
                        ) : (
                          <Badge variant="outline" className={`rounded-full ${account.accountStatus === 'active' ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-rose-200 bg-rose-50 text-rose-800'}`}>
                            {account.accountStatus === 'active' ? t.active : t.suspended}
                          </Badge>
                        )}
                        {!account.releasedAt ? (
                          <>
                            <Badge variant="outline" className={`rounded-full ${stateTone[state]}`}>{t.workspace[state]}</Badge>
                            <Badge variant="outline" className="rounded-full">{account.role}{account.isOwner ? ` · ${t.owner}` : ''}</Badge>
                            <Badge variant="outline" className="rounded-full font-normal">{account.emailVerified ? t.verified : t.notVerified}</Badge>
                          </>
                        ) : null}
                      </div>
                    </div>
                  </div>

                  <dl className="grid gap-x-4 gap-y-2 rounded-xl bg-slate-50 p-3 text-sm sm:grid-cols-2 dark:bg-slate-900/40">
                    <div className="min-w-0 sm:col-span-2">
                      <dt className="text-xs text-muted-foreground">{t.company}</dt>
                      <dd className="flex min-w-0 flex-wrap items-center gap-2">
                        <Building2 className="size-4 shrink-0 text-muted-foreground" />
                        {company ? (
                          <>
                            <span className="min-w-0 truncate font-medium">{company.name}</span>
                            <span className="text-xs text-muted-foreground">{company.deletedAt ? `${t.workspace.deleted} · ${dateText(company.deletedAt)}` : company.status === 'suspended' ? t.suspended : t.active}</span>
                            {!company.deletedAt ? (
                              <Link href={`/admin/companies/${company.id}`} className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:underline dark:text-blue-300">
                                {t.openCompany}<ArrowUpRight className="size-3" />
                              </Link>
                            ) : null}
                          </>
                        ) : (
                          <span className="text-muted-foreground">{t.noCompany}</span>
                        )}
                      </dd>
                    </div>
                    <div><dt className="text-xs text-muted-foreground">{t.created}</dt><dd className="tabular-nums">{dateText(account.createdAt)}</dd></div>
                    <div><dt className="text-xs text-muted-foreground">{account.releasedAt ? t.released : t.lastLogin}</dt><dd className="tabular-nums">{dateText(account.releasedAt ?? account.lastLoginAt)}</dd></div>
                  </dl>

                  {account.releasedAt ? (
                    <p className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-900 dark:border-emerald-900/50 dark:bg-emerald-950/30 dark:text-emerald-200" data-testid="admin-account-free-note">{t.freeNote(shownEmail)}</p>
                  ) : null}
                  {!account.releasedAt && t.explain[state] ? (
                    <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200">{t.explain[state]}</p>
                  ) : null}

                  {canReactivate || account.releasable || account.releasedAt ? (
                    <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
                      {canReactivate ? (
                        <Button variant="outline" className="h-10 rounded-xl" disabled={busyId === account.id} onClick={() => void reactivate(account)} data-testid="admin-account-reactivate">
                          {busyId === account.id ? <Loader2 className="size-4 animate-spin" /> : <RotateCcw className="size-4" />}
                          {t.reactivate}
                        </Button>
                      ) : null}
                      {account.releasable ? (
                        <Button variant="destructive" className="h-10 rounded-xl" disabled={busyId === account.id} onClick={() => setReleasing(account)} data-testid="admin-account-release">
                          <MailX className="size-4" />
                          {t.release}
                        </Button>
                      ) : null}
                      {account.releasedAt ? (
                        <Button asChild variant="outline" className="h-10 rounded-xl">
                          <Link href={`/admin/companies?create=1&email=${encodeURIComponent(shownEmail)}`}>
                            <Building2 className="size-4" />
                            {t.createCompany}
                          </Link>
                        </Button>
                      ) : null}
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}

      {registrations.length > 0 ? (
        <section className="space-y-3" aria-label={t.registrations}>
          <h2 className="font-heading text-lg font-semibold">{t.registrations} <span className="text-sm font-normal text-muted-foreground tabular-nums">({registrations.length})</span></h2>
          <ul className="divide-y divide-slate-200/70 overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-sm dark:divide-slate-800/70 dark:border-slate-800/70 dark:bg-slate-950/40">
            {registrations.map((row) => (
              <li key={row.id} className="flex flex-col gap-1 px-4 py-3 text-sm sm:flex-row sm:items-center sm:justify-between sm:gap-3">
                <div className="min-w-0">
                  <p className="truncate font-medium">{row.companyName}</p>
                  <p className="break-all text-muted-foreground">{row.ownerName} · {row.email}</p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <Badge variant="outline" className="rounded-full">{t.regStatus[row.status] ?? row.status}</Badge>
                  <span className="text-xs text-muted-foreground tabular-nums">{dateText(row.createdAt)}</span>
                </div>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <AlertDialog open={releasing !== null} onOpenChange={(open) => { if (!open && busyId === null) setReleasing(null); }}>
        <AlertDialogContent data-testid="admin-account-release-confirm">
          <AlertDialogHeader>
            <AlertDialogTitle>{t.releaseTitle}</AlertDialogTitle>
            <AlertDialogDescription className="break-words">
              {releasing ? t.releaseText(releasing.email) : ''}
              {releasing?.workspace.state === 'placeholder' ? ` ${t.releasePlaceholder}` : ''}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busyId !== null}>{t.cancel}</AlertDialogCancel>
            <AlertDialogAction
              className={buttonVariants({ variant: 'destructive' })}
              disabled={busyId !== null}
              data-testid="admin-account-release-action"
              onClick={(event) => {
                event.preventDefault();
                void confirmRelease();
              }}
            >
              {busyId !== null ? <Loader2 className="size-4 animate-spin" /> : <MailX className="size-4" />}
              {t.release}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
