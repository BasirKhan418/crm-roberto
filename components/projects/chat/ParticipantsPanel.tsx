'use client';

import { useRef, useState } from 'react';

import { Loader2Icon, RefreshCwIcon, UserPlusIcon, UserXIcon } from 'lucide-react';
import { toast } from 'sonner';

import { toastChatFailure } from '@/components/projects/chat/chat-feedback';
import { InviteLinkDialog } from '@/components/projects/chat/InviteLinkDialog';
import { InviteParticipantDialog } from '@/components/projects/chat/InviteParticipantDialog';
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
import { Button } from '@/components/ui/button';
import EmptyState from '@/components/ui/EmptyState';
import ErrorMessage from '@/components/ui/ErrorMessage';
import { Skeleton } from '@/components/ui/skeleton';
import { chatRequest } from '@/hooks/chat-request';
import { useProjectParticipants } from '@/hooks/useProjectParticipants';
import { formatDateTime } from '@/lib/business-center/format';
import { initialsOf, type UiLocale } from '@/lib/chat/ui-format';
import type { ParticipantItem, ThreadItem } from '@/lib/chat/ui-types';
import { translate } from '@/lib/i18n/messages';
import { cn } from '@/lib/utils';

const STATUS_TONE: Record<ParticipantItem['status'], string> = {
  active: 'bg-emerald-100 text-emerald-900',
  revoked: 'bg-red-100 text-red-800',
  expired: 'bg-slate-200 text-slate-800',
};

/**
 * M06/F4: "Participants" panel of the Messages tab (projectChat:manage): invite, list with last seen, revoke, renew
 * the link, copy / share the link returned once by the invite or the renewal.
 */
/** `readOnly` (client report 18 Dec 2026 I4): cancelled / closed project — no invitation, no renewal; a link can still be revoked. */
export function ParticipantsPanel({
  projectId,
  locale,
  externalThreads,
  onThreadsChanged,
  readOnly = false,
}: {
  projectId: string;
  locale: UiLocale;
  externalThreads: ThreadItem[];
  onThreadsChanged: () => void;
  readOnly?: boolean;
}) {
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `projectChat.ui.${key}`, vars);
  const { participants, isLoading, error, mutate } = useProjectParticipants(projectId);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [link, setLink] = useState<{ name: string; url: string; emailSent: boolean } | null>(null);
  const [revoking, setRevoking] = useState<ParticipantItem | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const inviteButtonRef = useRef<HTMLButtonElement | null>(null);
  const actionOpenerRef = useRef<HTMLElement | null>(null);
  const lastRevokeIdRef = useRef<string | null>(null);

  async function renew(participant: ParticipantItem, opener: HTMLElement) {
    actionOpenerRef.current = opener;
    setBusyId(participant._id);
    const result = await chatRequest<{ item: ParticipantItem; inviteUrl: string; emailSent: boolean }>(`/api/projects/${projectId}/external-participants/${participant._id}/renew`, 'POST');
    setBusyId(null);
    if (!result.ok) {
      toastChatFailure(locale, result, 'projectChat.ui.renewFailed');
      return;
    }
    void mutate();
    setLink({ name: participant.name, url: result.data.inviteUrl, emailSent: result.data.emailSent });
  }

  async function revoke(participant: ParticipantItem) {
    setBusyId(participant._id);
    const result = await chatRequest(`/api/projects/${projectId}/external-participants/${participant._id}/revoke`, 'POST');
    if (!result.ok) {
      setBusyId(null);
      setRevoking(null);
      toastChatFailure(locale, result, 'projectChat.ui.revokeFailed');
      return;
    }
    // Refresh the list before closing: the focus then lands on the row's "Reactivate" button, not on a removed one.
    await mutate();
    setBusyId(null);
    setRevoking(null);
    toast.success(t('revoked', { name: participant.name }));
    onThreadsChanged();
  }

  return (
    <section className="space-y-3" aria-labelledby="ext-participants-title" data-testid="ext-participants-panel">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 id="ext-participants-title" className="text-base font-semibold">
            {t('participantsTitle')}
          </h3>
          <p className="text-sm text-muted-foreground">{t('participantsDescription')}</p>
        </div>
        {readOnly ? null : (
          <Button ref={inviteButtonRef} type="button" onClick={() => setInviteOpen(true)} data-testid="ext-invite-open">
            <UserPlusIcon className="size-4" aria-hidden />
            {t('invite')}
          </Button>
        )}
      </div>

      {error && !participants ? (
        <div className="space-y-2">
          <ErrorMessage message={error.message} />
          <Button type="button" variant="outline" size="sm" onClick={() => void mutate()}>
            {t('retry')}
          </Button>
        </div>
      ) : isLoading && !participants ? (
        <div className="space-y-2" role="status" aria-label={t('loadingParticipants')}>
          <Skeleton className="h-16 w-full" />
          <Skeleton className="h-16 w-full" />
        </div>
      ) : !participants || participants.length === 0 ? (
        <EmptyState message={t('noParticipants')} />
      ) : (
        <ul className="space-y-2">
          {participants.map((participant) => {
            const busy = busyId === participant._id;
            return (
              <li key={participant._id} className="rounded-lg border bg-card p-3" data-testid={`ext-participant-${participant._id}`}>
                <div className="flex flex-wrap items-start gap-3">
                  <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-amber-100 text-sm font-semibold text-amber-900" aria-hidden>
                    {initialsOf(participant.name)}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-center gap-2">
                      <span className="font-medium break-words">{participant.name}</span>
                      <span className={cn('rounded px-1.5 text-xs leading-5 font-medium', STATUS_TONE[participant.status])} data-testid={`ext-status-${participant._id}`}>
                        {t(`status.${participant.status}`)}
                      </span>
                    </p>
                    <p className="text-sm break-all text-muted-foreground">
                      {t(`role.${participant.role}`)} · {participant.email}
                    </p>
                    <dl className="mt-1 grid gap-x-4 gap-y-0.5 text-xs text-muted-foreground sm:grid-cols-2">
                      <div className="flex gap-1">
                        <dt>{t('lastSeen')}</dt>
                        <dd className="text-foreground">{participant.lastSeenAt ? formatDateTime(locale, participant.lastSeenAt) : t('neverSeen')}</dd>
                      </div>
                      <div className="flex gap-1">
                        <dt>{participant.status === 'revoked' ? t('revokedOn') : t('linkValidUntil')}</dt>
                        <dd className="text-foreground">{formatDateTime(locale, participant.status === 'revoked' ? participant.revokedAt : participant.tokenExpiresAt)}</dd>
                      </div>
                    </dl>
                  </div>
                  <div className="flex w-full flex-wrap gap-2 sm:w-auto">
                    {readOnly ? null : (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={busy}
                        onClick={(event) => void renew(participant, event.currentTarget)}
                        data-testid={`ext-renew-${participant._id}`}
                        aria-label={t('renewFor', { name: participant.name })}
                      >
                        {busy ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : <RefreshCwIcon className="size-4" aria-hidden />}
                        {participant.status === 'active' ? t('renewLink') : t('reactivate')}
                      </Button>
                    )}
                    {participant.status !== 'revoked' ? (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={busy}
                        onClick={(event) => {
                          actionOpenerRef.current = event.currentTarget;
                          lastRevokeIdRef.current = participant._id;
                          setRevoking(participant);
                        }}
                        data-testid={`ext-revoke-${participant._id}`}
                        aria-label={t('revokeFor', { name: participant.name })}
                      >
                        <UserXIcon className="size-4" aria-hidden />
                        {t('revoke')}
                      </Button>
                    ) : null}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {inviteOpen ? (
        <InviteParticipantDialog
          projectId={projectId}
          locale={locale}
          externalThreads={externalThreads}
          returnFocusRef={inviteButtonRef}
          onClose={() => setInviteOpen(false)}
          onInvited={(result) => {
            setInviteOpen(false);
            actionOpenerRef.current = inviteButtonRef.current;
            void mutate();
            onThreadsChanged();
            setLink({ name: result.participant.name, url: result.inviteUrl, emailSent: result.emailSent });
          }}
        />
      ) : null}

      {link ? <InviteLinkDialog locale={locale} name={link.name} url={link.url} emailSent={link.emailSent} returnFocusRef={actionOpenerRef} onClose={() => setLink(null)} /> : null}

      <AlertDialog open={Boolean(revoking)} onOpenChange={(open) => (open ? undefined : setRevoking(null))}>
        <AlertDialogContent
          data-testid="ext-revoke-dialog"
          onCloseAutoFocus={(event) => {
            // After a revoke the opener ("Revoke") disappears: the row's "Reactivate" button takes the focus.
            const opener = actionOpenerRef.current;
            const fallback = lastRevokeIdRef.current ? document.querySelector<HTMLElement>(`[data-testid="ext-renew-${lastRevokeIdRef.current}"]`) : null;
            const target = opener && opener.isConnected ? opener : fallback;
            if (target) {
              event.preventDefault();
              target.focus();
            }
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>{t('revokeTitle', { name: revoking?.name ?? '' })}</AlertDialogTitle>
            <AlertDialogDescription>{t('revokeDescription')}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('cancel')}</AlertDialogCancel>
            <AlertDialogAction
              onClick={(event) => {
                event.preventDefault();
                if (revoking) void revoke(revoking);
              }}
              disabled={Boolean(revoking && busyId === revoking._id)}
              data-testid="ext-revoke-confirm"
            >
              {t('revoke')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
