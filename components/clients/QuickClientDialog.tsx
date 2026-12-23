'use client';

import { useState, type FormEvent } from 'react';

import { Loader2Icon } from 'lucide-react';
import { toast } from 'sonner';

import { DuplicateContactNotice } from '@/components/contacts/DuplicateContactNotice';
import { useLocale } from '@/components/providers/locale-provider';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { apiFieldErrors, apiMessageText, sendBusinessRequest } from '@/hooks/business-query';
import { translate } from '@/lib/i18n/messages';

export type QuickClient = { _id: string; fullName: string; companyName?: string | null; email?: string | null };

/**
 * Client spec 21 Dec 2026 §2.2: « + Nouveau client » without leaving the tender import. A small dialog (company
 * name, e-mail, phone, city) that opens ON TOP of the import panel (its own Radix layer, so the panel stays open
 * with everything typed); the client created is returned to the caller, which selects it.
 */
export function QuickClientDialog({
  open,
  onOpenChange,
  defaultEmail,
  defaultName,
  defaultPhone,
  purpose = 'client',
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  defaultEmail?: string | null;
  defaultName?: string | null;
  defaultPhone?: string | null;
  /** "contact": the sender of a tender, not (yet) a client. */
  purpose?: 'client' | 'contact';
  onCreated: (client: QuickClient) => void;
}) {
  const { locale } = useLocale();
  const t = (key: string) => translate(locale, `tenderResponse.${purpose === 'contact' ? 'quickContact' : 'quickClient'}.${key}`);
  const [companyName, setCompanyName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [city, setCity] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [openedWith, setOpenedWith] = useState<boolean>(false);

  // Each opening starts clean, with the tender sender's e-mail as a suggestion.
  if (open !== openedWith) {
    setOpenedWith(open);
    if (open) {
      setCompanyName(defaultName?.trim() ?? '');
      setEmail(defaultEmail?.trim() ?? '');
      setPhone(defaultPhone?.trim() ?? '');
      setCity('');
      setErrors({});
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    // The import form around this dialog must not be submitted.
    event.stopPropagation();
    if (!companyName.trim()) {
      setErrors({ companyName: t('nameRequired') });
      return;
    }
    setSaving(true);
    const result = await sendBusinessRequest<{ data: QuickClient }>('/api/clients', 'POST', {
      clientType: 'company',
      companyName: companyName.trim(),
      fullName: companyName.trim(),
      email: email.trim() || undefined,
      phone: phone.trim() || undefined,
      ...(purpose === 'contact' ? { roles: ['prospect'] } : {}),
      addressDetails: city.trim() ? { city: city.trim() } : undefined,
    });
    setSaving(false);
    if (!result.ok) {
      const fieldErrors = apiFieldErrors(locale, result.errors);
      setErrors({ companyName: fieldErrors.companyName ?? fieldErrors.fullName ?? '', email: fieldErrors.email ?? '', phone: fieldErrors.phone ?? '' });
      toast.error(apiMessageText(locale, result.message));
      return;
    }
    toast.success(t('created'));
    onCreated(result.data.data);
    onOpenChange(false);
  }

  const field = (id: string, label: string, value: string, onChange: (value: string) => void, extra?: { type?: string; autoComplete?: string; required?: boolean }) => (
    <div className="space-y-1.5">
      <Label htmlFor={`quick-client-${id}`}>
        {label}
        {extra?.required ? <span aria-hidden> *</span> : null}
      </Label>
      <Input
        id={`quick-client-${id}`}
        className="min-h-11 sm:min-h-9"
        type={extra?.type ?? 'text'}
        autoComplete={extra?.autoComplete}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        aria-invalid={Boolean(errors[id])}
        aria-describedby={errors[id] ? `quick-client-${id}-error` : undefined}
        data-testid={`quick-client-${id}`}
      />
      {errors[id] ? (
        <p id={`quick-client-${id}-error`} className="text-xs text-destructive" role="alert">
          {errors[id]}
        </p>
      ) : null}
    </div>
  );

  return (
    <Dialog open={open} onOpenChange={(next) => (saving ? undefined : onOpenChange(next))}>
      <DialogContent className="sm:max-w-md" data-testid="quick-client-dialog">
        <DialogHeader>
          <DialogTitle>{t('title')}</DialogTitle>
          <DialogDescription>{t('description')}</DialogDescription>
        </DialogHeader>
        <form id="quick-client-form" className="space-y-3" noValidate onSubmit={(event) => void submit(event)}>
          {open ? (
            <DuplicateContactNotice
              name={companyName}
              email={email}
              roles={[]}
              onDone={() => undefined}
              onUseExisting={(clientId, name) => {
                onCreated({ _id: clientId, fullName: name });
                onOpenChange(false);
              }}
            />
          ) : null}
          {field('companyName', t('companyName'), companyName, setCompanyName, { autoComplete: 'organization', required: true })}
          {field('email', t('email'), email, setEmail, { type: 'email', autoComplete: 'email' })}
          {field('phone', t('phone'), phone, setPhone, { type: 'tel', autoComplete: 'tel' })}
          {field('city', t('city'), city, setCity, { autoComplete: 'address-level2' })}
        </form>
        <DialogFooter>
          <Button type="button" variant="outline" className="min-h-11 sm:min-h-9" onClick={() => onOpenChange(false)} disabled={saving}>
            {translate(locale, 'abandonForm.cancel')}
          </Button>
          <Button type="submit" form="quick-client-form" className="min-h-11 sm:min-h-9" disabled={saving} data-testid="quick-client-create">
            {saving ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : null}
            {t('create')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
