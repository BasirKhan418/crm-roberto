'use client';

import { useState, type RefObject } from 'react';

import { zodResolver } from '@hookform/resolvers/zod';
import { Loader2Icon } from 'lucide-react';
import { useForm, useWatch } from 'react-hook-form';
import { toast } from 'sonner';
import type { z } from 'zod';

import { ContactLinkField, type ContactLinkValue, type LinkableContact } from '@/components/contacts/ContactLinkField';
import { toastChatFailure } from '@/components/projects/chat/chat-feedback';
import { CheckboxList } from '@/components/projects/chat/CheckboxList';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { apiFieldErrors, apiMessageText } from '@/hooks/business-query';
import { chatRequest } from '@/hooks/chat-request';
import type { UiLocale } from '@/lib/chat/ui-format';
import type { ParticipantItem, ThreadItem } from '@/lib/chat/ui-types';
import { translate } from '@/lib/i18n/messages';
import { EXTERNAL_PARTICIPANT_NAME_MAX, EXTERNAL_PARTICIPANT_ROLES, type ExternalParticipantRole } from '@/lib/media/constants';
import { createParticipantSchema } from '@/validators/project-chat.schema';

type FormInput = z.input<typeof createParticipantSchema>;
type FormOutput = z.output<typeof createParticipantSchema>;

const FIELDS = ['role', 'name', 'email', 'phone'] as const;
const PERMISSIONS = ['canPost', 'canUpload', 'canSeeSharedMedia'] as const;

/** What the contact is in the contacts list says what they are on the project. */
function participantRoleOf(contact: LinkableContact): ExternalParticipantRole | null {
  const role = EXTERNAL_PARTICIPANT_ROLES.find((entry) => (contact.roles as string[]).includes(entry));
  return role ?? (contact.kind === 'supplier' ? 'supplier' : null);
}

export type InviteResult = { participant: ParticipantItem; inviteUrl: string; emailSent: boolean };

/**
 * M06/F4: invite an external participant (POST /api/projects/[id]/external-participants: role, name, email, phone,
 * permissions) and optionally add them to external conversations (PATCH each thread's externalParticipantIds).
 */
export function InviteParticipantDialog({
  projectId,
  locale,
  externalThreads,
  returnFocusRef,
  onClose,
  onInvited,
}: {
  projectId: string;
  locale: UiLocale;
  externalThreads: ThreadItem[];
  returnFocusRef: RefObject<HTMLElement | null>;
  onClose: () => void;
  onInvited: (result: InviteResult) => void;
}) {
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `projectChat.ui.${key}`, vars);
  const [threadIds, setThreadIds] = useState<string[]>(() => (externalThreads.length === 1 ? [externalThreads[0]._id] : []));
  const {
    register,
    handleSubmit,
    setError,
    setValue,
    getValues,
    control,
    formState: { errors, isSubmitting, dirtyFields },
  } = useForm<FormInput, unknown, FormOutput>({
    resolver: zodResolver(createParticipantSchema),
    defaultValues: { role: 'customer', name: '', email: '', phone: '', permissions: { canPost: true, canUpload: true, canSeeSharedMedia: true } },
  });

  const [link, setLink] = useState<ContactLinkValue>(null);
  const [typedName, typedEmail] = useWatch({ control, name: ['name', 'email'] });

  /** An existing contact: its details fill what is still empty, and the access is linked to its record. */
  function applyContact(contact: LinkableContact) {
    const { name, email, phone } = getValues();
    if (!name.trim()) setValue('name', contact.name.slice(0, EXTERNAL_PARTICIPANT_NAME_MAX), { shouldValidate: true });
    if (!email.includes('@') && contact.email) setValue('email', contact.email, { shouldValidate: true });
    if (!String(phone ?? '').trim() && contact.phone) setValue('phone', contact.phone.slice(0, 40));
    const role = participantRoleOf(contact);
    if (role && !dirtyFields.role) setValue('role', role);
    setLink({ kind: contact.kind, id: contact._id, name: contact.name });
  }

  const fieldError = (name: (typeof FIELDS)[number]) => {
    const message = errors[name]?.message;
    return message ? (
      <p id={`ext-invite-${name}-error`} className="text-xs text-red-700">
        {apiMessageText(locale, message)}
      </p>
    ) : null;
  };

  async function submit(values: FormOutput) {
    const result = await chatRequest<{ item: ParticipantItem; inviteUrl: string; emailSent: boolean }>(`/api/projects/${projectId}/external-participants`, 'POST', {
      ...values,
      clientId: link?.kind === 'client' ? link.id : null,
      supplierId: link?.kind === 'supplier' ? link.id : null,
    });
    if (!result.ok) {
      const fields = apiFieldErrors(locale, result.errors);
      let shown = false;
      for (const [field, message] of Object.entries(fields)) {
        const name = field.split('.')[0] as (typeof FIELDS)[number];
        if ((FIELDS as readonly string[]).includes(name)) {
          setError(name, { message });
          shown = true;
        }
      }
      if (!shown) toastChatFailure(locale, result, 'projectChat.ui.inviteFailed');
      return;
    }
    const participant = result.data.item;
    let addFailed = false;
    for (const threadId of threadIds) {
      const thread = externalThreads.find((entry) => entry._id === threadId);
      if (!thread) continue;
      const ids = [...thread.externalParticipants.map((entry) => entry._id), participant._id];
      const added = await chatRequest(`/api/projects/${projectId}/threads/${threadId}`, 'PATCH', { externalParticipantIds: ids });
      if (!added.ok) addFailed = true;
    }
    if (addFailed) toast.error(t('addToThreadFailed'));
    else toast.success(t('invited', { name: participant.name }));
    onInvited({ participant, inviteUrl: result.data.inviteUrl, emailSent: result.data.emailSent });
  }

  const describedBy = (name: (typeof FIELDS)[number]) => (errors[name] ? `ext-invite-${name}-error` : undefined);

  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent
        className="max-h-[90vh] overflow-y-auto sm:max-w-lg"
        data-testid="ext-invite-dialog"
        onCloseAutoFocus={(event) => {
          const target = returnFocusRef.current;
          if (target && target.isConnected) {
            event.preventDefault();
            target.focus();
          }
        }}
      >
        <DialogHeader>
          <DialogTitle>{t('inviteTitle')}</DialogTitle>
          <DialogDescription>{t('inviteDescription')}</DialogDescription>
        </DialogHeader>
        <form className="space-y-4" onSubmit={handleSubmit(submit)} noValidate>
          <div className="space-y-1.5">
            <Label htmlFor="ext-invite-role">{t('participantRole')}</Label>
            <select
              id="ext-invite-role"
              className="h-9 w-full rounded-md border border-input bg-transparent px-2.5 text-sm"
              aria-invalid={errors.role ? true : undefined}
              aria-describedby={describedBy('role')}
              data-testid="ext-invite-role"
              {...register('role')}
            >
              {EXTERNAL_PARTICIPANT_ROLES.map((role) => (
                <option key={role} value={role}>
                  {t(`role.${role}`)}
                </option>
              ))}
            </select>
            {fieldError('role')}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="ext-invite-name">{t('participantName')}</Label>
            <Input
              id="ext-invite-name"
              maxLength={EXTERNAL_PARTICIPANT_NAME_MAX}
              autoComplete="off"
              aria-invalid={errors.name ? true : undefined}
              aria-describedby={describedBy('name')}
              data-testid="ext-invite-name"
              {...register('name')}
            />
            {fieldError('name')}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="ext-invite-email">{t('participantEmail')}</Label>
            <Input
              id="ext-invite-email"
              type="email"
              inputMode="email"
              autoComplete="off"
              aria-invalid={errors.email ? true : undefined}
              aria-describedby={describedBy('email')}
              data-testid="ext-invite-email"
              // Another address is another person: the link no longer holds.
              {...register('email', { onChange: () => setLink(null) })}
            />
            {fieldError('email')}
          </div>
          <ContactLinkField email={typedEmail ?? ''} name={typedName ?? ''} linked={link} onLink={applyContact} onUnlink={() => setLink(null)} disabled={isSubmitting} testId="ext-invite-link" />
          <div className="space-y-1.5">
            <Label htmlFor="ext-invite-phone">{t('participantPhone')}</Label>
            <Input id="ext-invite-phone" type="tel" inputMode="tel" autoComplete="off" aria-invalid={errors.phone ? true : undefined} aria-describedby={describedBy('phone')} {...register('phone')} />
            {fieldError('phone')}
          </div>
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">{t('permissions')}</legend>
            {PERMISSIONS.map((permission) => (
              <div key={permission} className="flex items-start gap-2">
                <input id={`ext-invite-${permission}`} type="checkbox" className="mt-0.5 size-4 accent-primary" {...register(`permissions.${permission}`)} data-testid={`ext-invite-${permission}`} />
                <label htmlFor={`ext-invite-${permission}`} className="text-sm">
                  {t(`permission.${permission}`)}
                </label>
              </div>
            ))}
          </fieldset>
          {externalThreads.length > 0 ? (
            <CheckboxList
              idPrefix="ext-invite-thread"
              legend={t('addToThreads')}
              description={t('addToThreadsHint')}
              options={externalThreads.map((thread) => ({ id: thread._id, label: thread.title }))}
              value={threadIds}
              onChange={setThreadIds}
              testIdPrefix="ext-invite-thread"
            />
          ) : (
            <p className="text-xs text-muted-foreground">{t('noExternalThreads')}</p>
          )}
          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" onClick={onClose}>
              {t('cancel')}
            </Button>
            <Button type="submit" disabled={isSubmitting} data-testid="ext-invite-submit">
              {isSubmitting ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : null}
              {t('sendInvite')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
