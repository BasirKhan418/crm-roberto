'use client';

import { useState } from 'react';

import { Loader2Icon, PencilIcon } from 'lucide-react';
import Link from 'next/link';
import { toast } from 'sonner';

import { QuickClientDialog } from '@/components/clients/QuickClientDialog';
import { ContactLinkField, type ContactLinkValue } from '@/components/contacts/ContactLinkField';
import { useLocale } from '@/components/providers/locale-provider';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { apiFieldErrors, apiMessageText, sendBusinessRequest } from '@/hooks/business-query';
import type { TenderDetail } from '@/hooks/useTender';
import { translate } from '@/lib/i18n/messages';

/** Client list 23 Dec 2026 §1: who sent the bill of quantities, linked to a contact when there is one. */
export type SenderValue = { name: string; email: string; phone: string; link: ContactLinkValue };
export const EMPTY_SENDER: SenderValue = { name: '', email: '', phone: '', link: null };

export function senderInput(sender: SenderValue) {
  return {
    senderEmail: sender.email.trim() || null,
    senderName: sender.name.trim() || null,
    senderPhone: sender.phone.trim() || null,
    senderClientId: sender.link?.kind === 'client' ? sender.link.id : null,
    senderSupplierId: sender.link?.kind === 'supplier' ? sender.link.id : null,
  };
}

export function SenderFields({
  value,
  onChange,
  emailError,
  disabled,
  onContactCreated,
}: {
  value: SenderValue;
  onChange: (value: SenderValue) => void;
  emailError?: string;
  disabled?: boolean;
  onContactCreated?: () => void;
}) {
  const { locale } = useLocale();
  const t = (key: string) => translate(locale, `tenderResponse.sender.${key}`);
  const [creating, setCreating] = useState(false);
  return (
    <div className="space-y-3">
      <div className="space-y-1.5">
        <Label htmlFor="tender-upload-sender">{t('email')}</Label>
        <Input
          id="tender-upload-sender"
          type="email"
          inputMode="email"
          autoComplete="off"
          className="min-h-11 sm:min-h-9"
          value={value.email}
          maxLength={254}
          disabled={disabled}
          // Another address is another person: the link no longer holds.
          onChange={(event) => onChange({ ...value, email: event.target.value, link: null })}
          aria-invalid={Boolean(emailError)}
          aria-describedby={emailError ? 'tender-upload-senderEmail-error' : undefined}
          data-testid="tender-upload-sender"
        />
        {emailError ? (
          <p className="text-xs text-destructive" role="alert" id="tender-upload-senderEmail-error">
            {emailError}
          </p>
        ) : null}
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="tender-sender-name">{t('name')}</Label>
          <Input id="tender-sender-name" autoComplete="off" className="min-h-11 sm:min-h-9" value={value.name} maxLength={120} disabled={disabled} onChange={(event) => onChange({ ...value, name: event.target.value })} data-testid="tender-sender-name" />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="tender-sender-phone">{t('phone')}</Label>
          <Input id="tender-sender-phone" type="tel" autoComplete="off" className="min-h-11 sm:min-h-9" value={value.phone} maxLength={40} disabled={disabled} onChange={(event) => onChange({ ...value, phone: event.target.value })} data-testid="tender-sender-phone" />
        </div>
      </div>
      <ContactLinkField
        email={value.email}
        name={value.name}
        linked={value.link}
        disabled={disabled}
        testId="tender-sender-link"
        onLink={(contact) =>
          onChange({
            name: value.name.trim() || contact.name.slice(0, 120),
            email: value.email.includes('@') ? value.email : (contact.email ?? value.email),
            phone: value.phone.trim() || (contact.phone ?? '').slice(0, 40),
            link: { kind: contact.kind, id: contact._id, name: contact.name },
          })
        }
        onUnlink={() => onChange({ ...value, link: null })}
        onCreate={() => setCreating(true)}
      />
      <QuickClientDialog
        open={creating}
        onOpenChange={setCreating}
        purpose="contact"
        defaultName={value.name}
        defaultEmail={value.email}
        defaultPhone={value.phone}
        onCreated={(client) => {
          onChange({
            ...value,
            name: value.name.trim() || client.fullName.slice(0, 120),
            link: { kind: 'client', id: client._id, name: client.fullName },
          });
          onContactCreated?.();
        }}
      />
    </div>
  );
}

function senderOf(tender: TenderDetail): SenderValue {
  const info = tender.responseView?.info;
  const id = info?.senderClientId ?? info?.senderSupplierId ?? null;
  return {
    name: info?.senderName ?? '',
    email: info?.senderEmail ?? '',
    phone: info?.senderPhone ?? '',
    link: id ? { kind: info?.senderClientId ? 'client' : 'supplier', id, name: '' } : null,
  };
}

/** The sender on the tender's own screens: read, then edited in place. */
export function TenderSenderCard({ tender, canEdit, onSaved }: { tender: TenderDetail; canEdit: boolean; onSaved: () => Promise<unknown> | void }) {
  const { locale } = useLocale();
  const t = (key: string) => translate(locale, `tenderResponse.sender.${key}`);
  const stored = senderOf(tender);
  const [draft, setDraft] = useState<SenderValue | null>(null);
  const [emailError, setEmailError] = useState('');
  const [saving, setSaving] = useState(false);
  const known = [stored.name, stored.email, stored.phone].filter(Boolean);

  async function save() {
    if (!draft) return;
    setSaving(true);
    const result = await sendBusinessRequest(`/api/tenders/${tender._id}`, 'PATCH', { response: senderInput(draft) });
    setSaving(false);
    if (!result.ok) {
      setEmailError(apiFieldErrors(locale, result.errors)['response.senderEmail'] ?? '');
      toast.error(apiMessageText(locale, result.message));
      return;
    }
    setDraft(null);
    setEmailError('');
    toast.success(t('saved'));
    await onSaved();
  }

  return (
    <section className="rounded-xl border bg-card px-4 py-3" aria-label={t('title')} data-testid="tender-sender-card">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <h2 className="font-heading text-sm font-semibold">{t('title')}</h2>
        {draft ? null : (
          <>
            <span className={known.length > 0 ? 'min-w-0 break-words' : 'text-muted-foreground'} data-testid="tender-sender-value">
              {known.length > 0 ? known.join(' · ') : t('unknown')}
            </span>
            {stored.link ? (
              <Link href={`/${stored.link.kind === 'client' ? 'clients' : 'suppliers'}/${stored.link.id}`} className="text-primary underline underline-offset-2" data-testid="tender-sender-open">
                {t('open')}
              </Link>
            ) : null}
            {canEdit ? (
              <Button type="button" variant="ghost" size="sm" className="ml-auto" onClick={() => setDraft(stored)} data-testid="tender-sender-edit">
                <PencilIcon className="size-4" aria-hidden />
                {known.length > 0 ? t('edit') : t('add')}
              </Button>
            ) : null}
          </>
        )}
      </div>
      {draft ? (
        <div className="mt-3 space-y-3">
          <SenderFields value={draft} onChange={setDraft} emailError={emailError} disabled={saving} />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" size="sm" disabled={saving} onClick={() => { setDraft(null); setEmailError(''); }}>
              {translate(locale, 'abandonForm.cancel')}
            </Button>
            <Button type="button" size="sm" disabled={saving} onClick={() => void save()} data-testid="tender-sender-save">
              {saving ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : null}
              {t('save')}
            </Button>
          </div>
        </div>
      ) : null}
    </section>
  );
}
