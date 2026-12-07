'use client';

/** The companies of the signed-in account (GET /api/workspaces). Hidden for the many people who have only one. */
import { useState } from 'react';
import useSWR from 'swr';
import { Building2Icon, CheckIcon, ChevronsUpDownIcon, Loader2Icon } from 'lucide-react';
import { toast } from 'sonner';

import { useLocale } from '@/components/providers/locale-provider';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { announceWorkspaceSwitch } from '@/lib/auth-refresh';
import { resolveTranslatedText, translate } from '@/lib/i18n/messages';
import { cn } from '@/lib/utils';

type Workspace = { companyId: string; name: string; logoUrl: string | null; role: string; portal: 'crm' | 'accountant'; active: boolean; current: boolean };

/** Typed for one company, must not pre-fill another (app/onboarding/page.tsx). */
const ONBOARDING_DRAFT_KEY = 'onboarding_company_profile_draft';

async function fetchWorkspaces(url: string): Promise<Workspace[]> {
  const response = await fetch(url, { cache: 'no-store' });
  if (!response.ok) throw new Error(`GET /api/workspaces: ${response.status}`);
  return ((await response.json()) as { items?: Workspace[] }).items ?? [];
}

function Logo({ workspace }: { workspace: Workspace }) {
  return (
    <span className="relative flex size-7 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-slate-100 ring-1 ring-slate-200">
      <Building2Icon className="size-4 text-slate-500" aria-hidden />
      {/* Tenant logos may come from dynamic external URLs not covered by Next image optimizer patterns. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {workspace.logoUrl ? <img src={workspace.logoUrl} alt="" loading="lazy" className="absolute inset-0 size-full bg-white object-contain" /> : null}
    </span>
  );
}

export function WorkspaceSwitcher({ portal, className }: { portal: 'crm' | 'accountant'; className?: string }) {
  const { locale } = useLocale();
  const { data } = useSWR<Workspace[]>(`/api/workspaces?portal=${portal}`, fetchWorkspaces, { revalidateOnFocus: false, shouldRetryOnError: false });
  const [switchingTo, setSwitchingTo] = useState<string | null>(null);
  const t = (key: string) => translate(locale, `workspaces.${key}`);

  if (!data || data.length < 2) return null;
  const current = data.find((workspace) => workspace.current);
  const roleLabel = (role: string) => translate(locale, `workflow.ui.roleNames.${role}`);

  async function open(workspace: Workspace) {
    if (workspace.current || switchingTo) return;
    setSwitchingTo(workspace.companyId);
    try {
      const response = await fetch('/api/workspaces/switch', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ companyId: workspace.companyId, portal }) });
      const body = (await response.json().catch(() => ({}))) as { success?: boolean; message?: string; data?: { redirectTo?: string } };
      if (!response.ok || !body.success) {
        toast.error(resolveTranslatedText(locale, body.message, t('errors.switchFailed')));
        setSwitchingTo(null);
        return;
      }
      try {
        window.localStorage.removeItem(ONBOARDING_DRAFT_KEY);
      } catch {
        // Private mode: there is no draft either.
      }
      announceWorkspaceSwitch();
      // A full load: nothing of the previous company may stay in memory.
      window.location.assign(body.data?.redirectTo ?? '/dashboard');
    } catch {
      toast.error(t('errors.switchFailed'));
      setSwitchingTo(null);
    }
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          data-testid="workspace-switcher"
          aria-label={t('switchTo')}
          className={cn('flex h-11 w-full min-w-0 items-center gap-2 rounded-xl border border-sidebar-border/60 bg-background px-2 text-left text-sm outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring', className)}
        >
          {current ? <Logo workspace={current} /> : null}
          <span className="min-w-0 flex-1 truncate font-medium">{current?.name ?? t('switchTo')}</span>
          {switchingTo ? <Loader2Icon className="size-4 shrink-0 animate-spin text-muted-foreground" /> : <ChevronsUpDownIcon className="size-4 shrink-0 text-muted-foreground" />}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="max-h-80 w-(--radix-dropdown-menu-trigger-width) min-w-60 overflow-y-auto">
        <DropdownMenuLabel>{t('title')}</DropdownMenuLabel>
        {data.map((workspace) => (
          <DropdownMenuItem
            key={workspace.companyId}
            disabled={Boolean(switchingTo) || (!workspace.active && !workspace.current)}
            onSelect={() => void open(workspace)}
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
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
