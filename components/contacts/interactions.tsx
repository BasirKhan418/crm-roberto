'use client';

/** Interactions of a contact (calls, meetings, e-mails, discussions), shared by the client and supplier profiles. */
import { useState, type ReactNode } from 'react';

import { ClockIcon, MailIcon, MessageSquareIcon, PhoneCallIcon, PlusIcon, Trash2Icon, VideoIcon } from 'lucide-react';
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
import { Button } from '@/components/ui/button';
import EmptyState from '@/components/ui/EmptyState';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { localizeServerMessage } from '@/lib/i18n/client-locale';
import { resolveTranslatedError, translate } from '@/lib/i18n/messages';

const INTERACTION_TYPES = ['call', 'meeting', 'email', 'discussion'] as const;
export type InteractionType = (typeof INTERACTION_TYPES)[number];

export interface InteractionItem {
  _id: string;
  type: InteractionType;
  title: string;
  notes?: string | null;
  date: string;
  followUpDate?: string | null;
  createdAt: string;
}

export const INTERACTION_ICONS: Record<InteractionType, ReactNode> = {
  call: <PhoneCallIcon className="size-3.5" />,
  meeting: <VideoIcon className="size-3.5" />,
  email: <MailIcon className="size-3.5" />,
  discussion: <MessageSquareIcon className="size-3.5" />,
};

export const INTERACTION_COLORS: Record<InteractionType, string> = {
  call: 'border-l-violet-400 bg-violet-50/60 dark:bg-violet-950/20',
  meeting: 'border-l-sky-400 bg-sky-50/60 dark:bg-sky-950/20',
  email: 'border-l-amber-400 bg-amber-50/60 dark:bg-amber-950/20',
  discussion: 'border-l-teal-400 bg-teal-50/60 dark:bg-teal-950/20',
};

export const INTERACTION_DOT_COLORS: Record<InteractionType, string> = {
  call: 'bg-violet-400',
  meeting: 'bg-sky-400',
  email: 'bg-amber-400',
  discussion: 'bg-teal-400',
};

export function InteractionCard({ interaction, dateFormatter, onDelete }: { interaction: InteractionItem; dateFormatter: Intl.DateTimeFormat; onDelete: () => void }) {
  const { locale } = useLocale();
  return (
    <div className={`rounded-xl border border-l-4 border-border/70 p-4 shadow-sm ${INTERACTION_COLORS[interaction.type]}`}>
      <div className="flex items-start justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="inline-flex items-center gap-1 rounded bg-background/60 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
            {INTERACTION_ICONS[interaction.type]} {translate(locale, `contacts.interactionForm.types.${interaction.type}`)}
          </span>
          <p className="text-sm font-semibold">{interaction.title}</p>
        </div>
        <Button variant="ghost" size="icon-sm" onClick={onDelete} aria-label={translate(locale, 'contacts.interactionForm.remove')}>
          <Trash2Icon className="size-3.5 text-muted-foreground" />
        </Button>
      </div>
      {interaction.notes ? <p className="mt-1 whitespace-pre-line text-sm text-muted-foreground">{interaction.notes}</p> : null}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <span className="text-[11px] text-muted-foreground">{dateFormatter.format(new Date(interaction.date))}</span>
        {interaction.followUpDate ? (
          <span className="flex items-center gap-1 rounded-md bg-sky-100 px-1.5 py-0.5 text-[11px] font-medium text-sky-700 dark:bg-sky-900/30 dark:text-sky-300">
            <ClockIcon className="size-3" />
            {translate(locale, 'contacts.interactionForm.followUpOn', { date: dateFormatter.format(new Date(interaction.followUpDate)) })}
          </span>
        ) : null}
      </div>
    </div>
  );
}

/** The « Interactions » tab of a profile. Without `onAdd` (no right to edit the contact) the list is read only. */
export function InteractionsPanel({ interactions, dateFormatter, onAdd, onDelete }: { interactions: InteractionItem[]; dateFormatter: Intl.DateTimeFormat; onAdd?: () => void; onDelete: (id: string) => void }) {
  const { locale } = useLocale();
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold text-muted-foreground">{translate(locale, 'contacts.interactionForm.all')}</h3>
        {onAdd ? (
          <Button size="sm" variant="outline" onClick={onAdd}>
            <PlusIcon className="size-3.5" />
            {translate(locale, 'contacts.interactionForm.add')}
          </Button>
        ) : null}
      </div>
      {interactions.length === 0 ? <EmptyState message={translate(locale, 'contacts.interactionForm.empty')} /> : null}
      {interactions.map((interaction) => (
        <InteractionCard key={interaction._id} interaction={interaction} dateFormatter={dateFormatter} onDelete={() => onDelete(interaction._id)} />
      ))}
    </div>
  );
}

const emptyForm = () => ({ type: 'call' as InteractionType, title: '', notes: '', date: new Date().toISOString().slice(0, 10), followUpDate: '' });

/** `endpoint`: /api/clients/<id>/interactions or /api/suppliers/<id>/interactions. */
export function InteractionSheet({ endpoint, open, onOpenChange, onSaved }: { endpoint: string; open: boolean; onOpenChange: (open: boolean) => void; onSaved: () => Promise<unknown> | void }) {
  const { locale } = useLocale();
  const t = (key: string) => translate(locale, `contacts.interactionForm.${key}`);
  const [form, setForm] = useState(emptyForm);
  const [saving, setSaving] = useState(false);

  async function save() {
    if (!form.title.trim()) {
      toast.error(t('titleRequired'));
      return;
    }
    setSaving(true);
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: form.type, title: form.title, notes: form.notes || null, date: form.date, followUpDate: form.followUpDate || null }),
      });
      const body = (await response.json()) as { success: boolean; message?: string };
      if (!response.ok || !body.success) throw new Error(localizeServerMessage(body.message || t('addFailed')));
      toast.success(t('added'));
      onOpenChange(false);
      setForm(emptyForm());
      await onSaved();
    } catch (error) {
      toast.error(resolveTranslatedError(locale, error, t('addFailed')));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="w-full sm:max-w-lg data-[side=right]:sm:max-w-lg">
        <SheetHeader>
          <SheetTitle>{t('add')}</SheetTitle>
          <SheetDescription>{t('hint')}</SheetDescription>
        </SheetHeader>
        <div className="relative flex-1 overflow-y-auto px-4 pb-4">
          <div className="space-y-3">
            <fieldset className="space-y-1.5">
              <legend className="text-sm font-medium">{t('type')}</legend>
              <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                {INTERACTION_TYPES.map((type) => (
                  <button
                    key={type}
                    type="button"
                    aria-pressed={form.type === type}
                    onClick={() => setForm((current) => ({ ...current, type }))}
                    className={`flex flex-col items-center gap-1.5 rounded-lg border py-2.5 text-xs font-medium transition-colors ${form.type === type ? 'border-primary bg-primary/10 text-primary' : 'border-border hover:bg-secondary'}`}
                  >
                    <span className="flex items-center justify-center [&_svg]:size-4">{INTERACTION_ICONS[type]}</span>
                    <span>{t(`types.${type}`)}</span>
                  </button>
                ))}
              </div>
            </fieldset>
            <div className="space-y-1.5">
              <Label htmlFor="interaction-title">{t('title')}</Label>
              <Input id="interaction-title" value={form.title} onChange={(event) => setForm((current) => ({ ...current, title: event.target.value }))} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="interaction-notes">{t('notes')}</Label>
              <textarea
                id="interaction-notes"
                className="min-h-20 w-full rounded-lg border border-input bg-transparent px-2.5 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
                value={form.notes}
                onChange={(event) => setForm((current) => ({ ...current, notes: event.target.value }))}
              />
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="interaction-date">{t('date')}</Label>
                <Input id="interaction-date" type="date" value={form.date} onChange={(event) => setForm((current) => ({ ...current, date: event.target.value }))} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="interaction-follow-up">{t('followUp')}</Label>
                <Input id="interaction-follow-up" type="date" value={form.followUpDate} onChange={(event) => setForm((current) => ({ ...current, followUpDate: event.target.value }))} />
              </div>
            </div>
          </div>
        </div>
        <SheetFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>{t('cancel')}</Button>
          <Button onClick={() => void save()} disabled={saving}>{saving ? t('saving') : t('save')}</Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}

/** Confirmation before an interaction is deleted; null = closed. */
export function DeleteInteractionDialog({ endpoint, interactionId, onClose, onDeleted }: { endpoint: string; interactionId: string | null; onClose: () => void; onDeleted: () => Promise<unknown> | void }) {
  const { locale } = useLocale();
  const t = (key: string) => translate(locale, `contacts.interactionForm.${key}`);

  async function remove() {
    if (!interactionId) return;
    try {
      const response = await fetch(`${endpoint}/${interactionId}`, { method: 'DELETE' });
      const body = (await response.json()) as { success: boolean; message?: string };
      if (!response.ok || !body.success) throw new Error(localizeServerMessage(body.message || t('removeFailed')));
      toast.success(t('removed'));
      await onDeleted();
    } catch (error) {
      toast.error(resolveTranslatedError(locale, error, t('removeFailed')));
    } finally {
      onClose();
    }
  }

  return (
    <AlertDialog open={interactionId !== null} onOpenChange={(open) => { if (!open) onClose(); }}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('removeTitle')}</AlertDialogTitle>
          <AlertDialogDescription>{t('removeHint')}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel asChild><Button variant="outline">{t('cancel')}</Button></AlertDialogCancel>
          <AlertDialogAction asChild onClick={(event) => { event.preventDefault(); void remove(); }}>
            <Button variant="destructive">{t('remove')}</Button>
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
