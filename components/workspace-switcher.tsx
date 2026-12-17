'use client';

/**
 * The companies of the signed-in account (GET /api/workspaces) and the invitations waiting for it. Hidden for the many
 * people who have only one company and no invitation.
 */
import { useState } from 'react';
import useSWR from 'swr';
import { Building2Icon, CheckIcon, ChevronsUpDownIcon, Loader2Icon, MailPlusIcon } from 'lucide-react';
import { toast } from 'sonner';

import { useLocale } from '@/components/providers/locale-provider';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { announceWorkspaceSwitch } from '@/lib/auth-refresh';
import { resolveTranslatedText, translate } from '@/lib/i18n/messages';
import { cn } from '@/lib/utils';
import { companyLogoSrc } from '@/lib/storage/public-asset';

type Workspace = { companyId: string; name: string; logoUrl: string | null; role: string; portal: 'crm' | 'accountant'; active: boolean; current: boolean };
type Invitation = { id: string; companyId: string; name: string; logoUrl: string | null; role: string; portal: 'crm' | 'accountant'; invitedBy: string | null };
type Workspaces = { items: Workspace[]; invitations: Invitation[] };

/** Typed for one company, must not pre-fill another (app/onboarding/page.tsx). */
const ONBOARDING_DRAFT_KEY = 'onboarding_company_profile_draft';

async function fetchWorkspaces(url: string): Promise<Workspaces> {
  const response = await fetch(url, { cache: 'no-store' });
  if (!response.ok) throw new Error(`GET /api/workspaces: ${response.status}`);
  const body = (await response.json()) as Partial<Workspaces>;
  return { items: body.items ?? [], invitations: body.invitations ?? [] };
}

function Logo({ workspace }: { workspace: { logoUrl: string | null } }) {
  return (
    <span className="relative flex size-7 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-slate-100 ring-1 ring-slate-200">
      <Building2Icon className="size-4 text-slate-500" aria-hidden />
      {/* Tenant logos may come from dynamic external URLs not covered by Next image optimizer patterns. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {workspace.logoUrl ? <img src={companyLogoSrc(workspace.logoUrl) ?? undefined} alt="" loading="lazy" className="absolute inset-0 size-full bg-white object-contain" /> : null}
    </span>
  );
}

export function WorkspaceSwitcher({ portal, className }: { portal: 'crm' | 'accountant'; className?: string }) {
  const { locale } = useLocale();
  const { data } = useSWR<Workspaces>(`/api/workspaces?portal=${portal}`, fetchWorkspaces, { revalidateOnFocus: false, shouldRetryOnError: false });
  const [switchingTo, setSwitchingTo] = useState<string | null>(null);
  const t = (key: string, params?: Record<string, string>) => translate(locale, `workspaces.${key}`, params);

  if (!data || (data.items.length < 2 && data.invitations.length === 0)) return null;
  const current = data.items.find((workspace) => workspace.current);
  const roleLabel = (role: string) => translate(locale, `workflow.ui.roleNames.${role}`);

  /** POST, then a full load of the company opened: nothing of the previous company may stay in memory. */
  async function go(target: string, path: string, payload: Record<string, string>, failure: string) {
    if (switchingTo) return;
    setSwitchingTo(target);
    try {
      const response = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...payload, portal }) });
      const body = (await response.json().catch(() => ({}))) as { success?: boolean; message?: string; data?: { redirectTo?: string } };
      if (!response.ok || !body.success) {
        toast.error(resolveTranslatedText(locale, body.message, failure));
        setSwitchingTo(null);
        return;
      }
      if (body.message) toast.success(resolveTranslatedText(locale, body.message));
      try {
        window.localStorage.removeItem(ONBOARDING_DRAFT_KEY);
      } catch {
        // Private mode: there is no draft either.
      }
      announceWorkspaceSwitch();
      window.location.assign(body.data?.redirectTo ?? '/dashboard');
    } catch {
      toast.error(failure);
      setSwitchingTo(null);
    }
  }

  const open = (workspace: Workspace) => {
    if (!workspace.current) void go(workspace.companyId, '/api/workspaces/switch', { companyId: workspace.companyId }, t('errors.switchFailed'));
  };
  const join = (invitation: Invitation) => void go(invitation.id, '/api/workspaces/join', { invitationId: invitation.id }, t('invitations.joinFailed'));

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          data-testid="workspace-switcher"
          data-invitations={data.invitations.length || undefined}
          aria-label={t('switchTo')}
          className={cn('flex h-11 w-full min-w-0 items-center gap-2 rounded-xl border border-sidebar-border/60 bg-background px-2 text-left text-sm outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring', className)}
        >
          {current ? <Logo workspace={current} /> : null}
          <span className="min-w-0 flex-1 truncate font-medium">{current?.name ?? t('switchTo')}</span>
          {data.invitations.length > 0 ? (
            <span className="shrink-0 rounded-full bg-blue-600 px-1.5 text-[11px] font-semibold leading-5 text-white" aria-label={t('invitations.menuTitle')}>
              {data.invitations.length}
            </span>
          ) : null}
          {switchingTo ? <Loader2Icon className="size-4 shrink-0 animate-spin text-muted-foreground" /> : <ChevronsUpDownIcon className="size-4 shrink-0 text-muted-foreground" />}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="max-h-80 w-(--radix-dropdown-menu-trigger-width) min-w-60 overflow-y-auto">
        <DropdownMenuLabel>{t('title')}</DropdownMenuLabel>
        {data.items.map((workspace) => (
          <DropdownMenuItem
            key={workspace.companyId}
            disabled={Boolean(switchingTo) || (!workspace.active && !workspace.current)}
            onSelect={() => open(workspace)}
            data-testid="workspace-option"
            data-current={workspace.current ? 'true' : undefined}
            className="min-h-11 gap-2"
          >
            <Logo workspace={workspace} />
            <span className="min-w-0 flex-1">
              <span className="block truncate font-medium">{workspace.name}</span>
              <span className="block truncate text-xs text-muted-foreground">{workspace.active ? roleLabel(workspace.role) : t('suspended')}</span>
            </span>
            {workspace.current ? <CheckIcon className="size-4 shrink-0" aria-label={t('current')} /> : null}
          </DropdownMenuItem>
        ))}
        {data.invitations.length > 0 ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuLabel>{t('invitations.menuTitle')}</DropdownMenuLabel>
            {data.invitations.map((invitation) => (
              <DropdownMenuItem
                key={invitation.id}
                disabled={Boolean(switchingTo)}
                onSelect={() => join(invitation)}
                data-testid="workspace-invitation"
                aria-label={t('invitations.joinCompany', { company: invitation.name })}
                className="min-h-11 gap-2"
              >
                <Logo workspace={invitation} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{invitation.name}</span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {invitation.invitedBy ? t('invitations.invitedBy', { name: invitation.invitedBy }) : roleLabel(invitation.role)}
                  </span>
                </span>
                <span className="flex shrink-0 items-center gap-1 text-xs font-semibold text-blue-700">
                  <MailPlusIcon className="size-3.5" aria-hidden />
                  {t('invitations.join')}
                </span>
              </DropdownMenuItem>
            ))}
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
