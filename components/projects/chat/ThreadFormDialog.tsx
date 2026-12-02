'use client';

import { useState, type RefObject } from 'react';

import { zodResolver } from '@hookform/resolvers/zod';
import { Loader2Icon } from 'lucide-react';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { toast } from 'sonner';
import type { z } from 'zod';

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
import { THREAD_TITLE_MAX } from '@/lib/media/constants';
import { createThreadSchema } from '@/validators/project-chat.schema';

type FormInput = z.input<typeof createThreadSchema>;
type FormOutput = z.output<typeof createThreadSchema>;

export type PersonOption = { _id: string; name: string };

const sameIds = (a: readonly string[], b: readonly string[]) => a.length === b.length && [...a].sort().join(',') === [...b].sort().join(',');

/**
 * M06/F4: "New conversation" (POST /threads) and "Conversation settings" (PATCH /threads/[threadId]: title, internal
 * members, external participants for external threads only, archive). Same Zod schema as the API; only changed
 * fields are sent on PATCH. Opened from state: the focus goes back to the opener.
 */
export function ThreadFormDialog({
  projectId,
  locale,
  thread,
  people,
  participants,
  returnFocusRef,
  onClose,
  onSaved,
}: {
  projectId: string;
  locale: UiLocale;
  thread: ThreadItem | null;
  people: PersonOption[] | null;
  participants: ParticipantItem[] | null;
  returnFocusRef: RefObject<HTMLElement | null>;
  onClose: () => void;
  onSaved: (thread: ThreadItem) => void;
}) {
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `projectChat.ui.${key}`, vars);
  const editing = Boolean(thread);
  const initialArchived = Boolean(thread?.archivedAt);
  const [archivedValue, setArchivedValue] = useState(initialArchived);
  const form = useForm<FormInput, unknown, FormOutput>({
    resolver: zodResolver(createThreadSchema),
    defaultValues: {
      title: thread?.title ?? '',
      visibility: thread?.visibility ?? 'internal',
      memberUserIds: thread?.members.map((member) => member._id) ?? [],
      externalParticipantIds: thread?.externalParticipants.map((participant) => participant._id) ?? [],
    },
  });
  const {
    register,
    control,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = form;
  const visibility = useWatch({ control, name: 'visibility' });

  const memberOptions = (() => {
    const map = new Map<string, string>();
    for (const person of people ?? []) map.set(person._id, person.name);
    for (const member of thread?.members ?? []) if (!map.has(member._id)) map.set(member._id, member.name);
    return [...map.entries()].map(([id, label]) => ({ id, label })).sort((a, b) => a.label.localeCompare(b.label));
  })();
  const participantOptions = (() => {
    const current = new Set(thread?.externalParticipants.map((participant) => participant._id) ?? []);
    const rows = (participants ?? []).filter((participant) => participant.status === 'active' || current.has(participant._id));
    const map = new Map(rows.map((participant) => [participant._id, { id: participant._id, label: participant.name, detail: t(`role.${participant.role}`) }]));
    for (const participant of thread?.externalParticipants ?? []) if (!map.has(participant._id)) map.set(participant._id, { id: participant._id, label: participant.name, detail: t(`role.${participant.role}`) });
    return [...map.values()];
  })();

  const fieldError = (message: string | undefined) => (message ? apiMessageText(locale, message) : undefined);

  async function submit(values: FormOutput) {
    let payload: Record<string, unknown>;
    if (thread) {
      payload = {};
      if (values.title !== thread.title) payload.title = values.title;
      const members = values.memberUserIds ?? [];
      if (!sameIds(members, thread.members.map((member) => member._id))) payload.memberUserIds = members;
      if (thread.visibility === 'external') {
        const externals = values.externalParticipantIds ?? [];
        if (!sameIds(externals, thread.externalParticipants.map((participant) => participant._id))) payload.externalParticipantIds = externals;
      }
      if (archivedValue !== initialArchived) payload.archived = archivedValue;
      if (Object.keys(payload).length === 0) {
        onClose();
        return;
      }
    } else {
      payload = {
        title: values.title,
        visibility: values.visibility,
        memberUserIds: values.memberUserIds ?? [],
        ...(values.visibility === 'external' ? { externalParticipantIds: values.externalParticipantIds ?? [] } : {}),
      };
    }
    const result = await chatRequest<{ item: ThreadItem }>(thread ? `/api/projects/${projectId}/threads/${thread._id}` : `/api/projects/${projectId}/threads`, thread ? 'PATCH' : 'POST', payload);
    if (!result.ok) {
      const fields = apiFieldErrors(locale, result.errors);
      for (const [field, message] of Object.entries(fields)) {
        const name = field.split('.')[0];
        if (name === 'title' || name === 'memberUserIds' || name === 'externalParticipantIds' || name === 'visibility') setError(name, { message });
      }
      if (Object.keys(fields).length === 0) toastChatFailure(locale, result, 'projectChat.ui.saveFailed');
      return;
    }
    toast.success(thread ? t('threadSaved') : t('threadCreated'));
    onSaved(result.data.item);
  }

  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent
        className="max-h-[90vh] overflow-y-auto sm:max-w-lg"
        data-testid="chat-thread-dialog"
        onCloseAutoFocus={(event) => {
          const target = returnFocusRef.current;
          if (target && target.isConnected) {
            event.preventDefault();
            target.focus();
          }
        }}
      >
        <DialogHeader>
          <DialogTitle>{editing ? t('threadSettings') : t('newThread')}</DialogTitle>
          <DialogDescription>{editing ? t('threadSettingsDescription') : t('newThreadDescription')}</DialogDescription>
        </DialogHeader>
        <form className="space-y-4" onSubmit={handleSubmit(submit)} noValidate>
          <div className="space-y-1.5">
            <Label htmlFor="chat-thread-title">{t('threadTitle')}</Label>
            <Input
              id="chat-thread-title"
              maxLength={THREAD_TITLE_MAX}
              aria-invalid={errors.title ? true : undefined}
              aria-describedby={errors.title ? 'chat-thread-title-error' : undefined}
              data-testid="chat-thread-title-input"
              {...register('title')}
            />
            {errors.title ? (
              <p id="chat-thread-title-error" className="text-xs text-red-700">
                {fieldError(errors.title.message)}
              </p>
            ) : null}
          </div>

          {editing ? null : (
            <fieldset className="space-y-2">
              <legend className="text-sm font-medium">{t('visibility')}</legend>
              {(['internal', 'external'] as const).map((option) => (
                <div key={option} className="flex items-start gap-2">
                  <input id={`chat-thread-visibility-${option}`} type="radio" value={option} className="mt-0.5 size-4 accent-primary" {...register('visibility')} data-testid={`chat-thread-visibility-${option}`} />
                  <label htmlFor={`chat-thread-visibility-${option}`} className="text-sm">
                    {option === 'internal' ? t('internalThread') : t('externalThread')}
                    <span className="block text-xs text-muted-foreground">{option === 'internal' ? t('internalHint') : t('externalHint')}</span>
                  </label>
                </div>
              ))}
            </fieldset>
          )}

          {people ? (
            <Controller
              control={control}
              name="memberUserIds"
              render={({ field }) => (
                <CheckboxList
                  idPrefix="chat-thread-member"
                  legend={t('members')}
                  description={t('membersHint')}
                  options={memberOptions}
                  value={field.value ?? []}
                  onChange={field.onChange}
                  error={fieldError(errors.memberUserIds?.message)}
                />
              )}
            />
          ) : (
            <p className="text-xs text-muted-foreground">{t('membersUnavailable')}</p>
          )}

          {visibility === 'external' ? (
            participantOptions.length > 0 ? (
              <Controller
                control={control}
                name="externalParticipantIds"
                render={({ field }) => (
                  <CheckboxList
                    idPrefix="chat-thread-external"
                    legend={t('externalParticipants')}
                    description={t('externalParticipantsHint')}
                    options={participantOptions}
                    value={field.value ?? []}
                    onChange={field.onChange}
                    error={fieldError(errors.externalParticipantIds?.message)}
                    testIdPrefix="chat-thread-external"
                  />
                )}
              />
            ) : (
              <p className="text-xs text-muted-foreground">{t('noParticipantsYet')}</p>
            )
          ) : null}

          {editing ? (
            <div className="flex items-start gap-2">
              <input
                id="chat-thread-archived"
                type="checkbox"
                className="mt-0.5 size-4 accent-primary"
                checked={archivedValue}
                onChange={(event) => setArchivedValue(event.target.checked)}
                data-testid="chat-thread-archived"
              />
              <label htmlFor="chat-thread-archived" className="text-sm">
                {t('archiveThread')}
                <span className="block text-xs text-muted-foreground">{archivedValue ? t('archiveHintOn') : t('archiveHint')}</span>
              </label>
            </div>
          ) : null}

          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" onClick={onClose}>
              {t('cancel')}
            </Button>
            <Button type="submit" disabled={isSubmitting} data-testid="chat-thread-save">
              {isSubmitting ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : null}
              {editing ? t('save') : t('create')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
