"use client"

import { Building2, Loader2 } from "lucide-react"

import { useLocale } from "@/components/providers/locale-provider"
import { Button } from "@/components/ui/button"
import { translate } from "@/lib/i18n/messages"
import { companyLogoSrc } from '@/lib/storage/public-asset';

export type OfferedInvitation = {
  id: string
  companyName: string
  logoUrl: string | null
  invitedBy: string | null
}

/**
 * Invitations offered at sign-in (409 of the login routes): the password was right and the person is in no company
 * of this portal yet. Joining one signs in to that company.
 */
export function PendingInvitations({
  invitations,
  joiningId,
  onJoin,
}: {
  invitations: OfferedInvitation[]
  joiningId: string | null
  onJoin: (invitationId: string) => void
}) {
  const { locale } = useLocale()
  return (
    <section data-testid="login-invitations" className="space-y-3 rounded-xl border border-blue-200 bg-blue-50/60 p-4">
      <p className="text-sm font-medium text-zinc-900">{translate(locale, "workspaces.invitations.pending")}</p>
      <ul className="space-y-2">
        {invitations.map((invitation) => (
          <li key={invitation.id} data-testid="login-invitation" className="flex items-center gap-3 rounded-lg border border-zinc-200 bg-white p-3">
            <span className="relative flex size-9 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-zinc-100 ring-1 ring-zinc-200">
              <Building2 className="size-4 text-zinc-500" />
              {invitation.logoUrl ? (
                // Tenant logos may come from dynamic external URLs not covered by Next image optimizer patterns.
                // eslint-disable-next-line @next/next/no-img-element
                <img src={companyLogoSrc(invitation.logoUrl) ?? undefined} alt="" loading="lazy" className="absolute inset-0 size-full object-cover" />
              ) : null}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-semibold text-zinc-900">{invitation.companyName}</span>
              {invitation.invitedBy ? (
                <span className="block truncate text-xs text-zinc-500">
                  {translate(locale, "workspaces.invitations.invitedBy", { name: invitation.invitedBy })}
                </span>
              ) : null}
            </span>
            <Button
              type="button"
              size="sm"
              disabled={joiningId !== null}
              onClick={() => onJoin(invitation.id)}
              aria-label={translate(locale, "workspaces.invitations.joinCompany", { company: invitation.companyName })}
              className="bg-[#001e3c] text-white hover:bg-[#002b54]"
            >
              {joiningId === invitation.id ? <Loader2 className="size-4 animate-spin" /> : translate(locale, "workspaces.invitations.join")}
            </Button>
          </li>
        ))}
      </ul>
    </section>
  )
}
