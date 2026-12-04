'use client';

import { useState } from 'react';

import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useLocale } from '@/components/providers/locale-provider';
import { resolveTranslatedText } from '@/lib/i18n/messages';
import { TEMPLATE_KEY_PATTERN, templateNameSchema } from '@/lib/templates/validate-template';

import { templateAdminMessages } from './template-admin-text';

type Localized = { en: string; fr: string };
export type KeyDialogValues = { key: string; name: Localized | null };

/**
 * M09/F5: one small form for "New template" (key + names), "Duplicate" (new key, names prefilled) and "Import under
 * another key" (key only). Validates with the same key pattern / name schema as the API; server errors are shown inline.
 */
export function TemplateKeyDialog({
  open,
  mode,
  title,
  description,
  initialKey,
  initialName,
  testId,
  onCancel,
  onSubmit,
  onCloseAutoFocus,
}: {
  open: boolean;
  mode: 'create' | 'duplicate' | 'key';
  title: string;
  description: string;
  initialKey: string;
  initialName: Localized | null;
  testId: string;
  onCancel: () => void;
  /** Resolves to null on success, else the (i18n) message to show under the key. */
  onSubmit: (values: KeyDialogValues) => Promise<string | null>;
  onCloseAutoFocus?: (event: Event) => void;
}) {
  const { locale } = useLocale();
  const t = templateAdminMessages[locale].create;
  const [key, setKey] = useState(initialKey);
  const [name, setName] = useState<Localized>(initialName ?? { en: '', fr: '' });
  const [error, setError] = useState<string | null>(null);
  const [nameError, setNameError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const withName = mode !== 'key';

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const trimmed = key.trim();
    const keyValid = TEMPLATE_KEY_PATTERN.test(trimmed) && trimmed !== 'import';
    setError(keyValid ? null : resolveTranslatedText(locale, '__i18n__:templates.errors.invalidKey'));
    let parsedName: Localized | null = null;
    if (withName) {
      const parsed = templateNameSchema.safeParse(name);
      setNameError(parsed.success ? null : resolveTranslatedText(locale, '__i18n__:templates.errors.nameRequired'));
      if (!parsed.success) return;
      parsedName = parsed.data;
    }
    if (!keyValid) return;
    setPending(true);
    const message = await onSubmit({ key: trimmed, name: parsedName });
    setPending(false);
    if (message) setError(resolveTranslatedText(locale, message, t.failed));
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && !pending && onCancel()}>
      <DialogContent data-testid={testId} onCloseAutoFocus={onCloseAutoFocus}>
        <form onSubmit={(event) => void submit(event)} className="space-y-4" noValidate>
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>{description}</DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor={`${testId}-key`}>{t.key}</Label>
            <Input
              id={`${testId}-key`}
              data-testid={`${testId}-key`}
              value={key}
              maxLength={40}
              className="font-mono"
              aria-invalid={error ? true : undefined}
              aria-describedby={`${testId}-key-help`}
              onChange={(event) => setKey(event.target.value)}
            />
            <p id={`${testId}-key-help`} className="text-xs text-muted-foreground">
              {t.keyHelp}
            </p>
            {error ? <p className="text-xs text-destructive">{error}</p> : null}
          </div>
          {withName ? (
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor={`${testId}-name-en`}>{t.nameEn}</Label>
                <Input id={`${testId}-name-en`} data-testid={`${testId}-name-en`} value={name.en} maxLength={80} onChange={(event) => setName({ ...name, en: event.target.value })} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={`${testId}-name-fr`}>{t.nameFr}</Label>
                <Input id={`${testId}-name-fr`} data-testid={`${testId}-name-fr`} value={name.fr} maxLength={80} onChange={(event) => setName({ ...name, fr: event.target.value })} />
              </div>
              {nameError ? <p className="text-xs text-destructive sm:col-span-2">{nameError}</p> : null}
            </div>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="ghost" className="min-h-11" disabled={pending} onClick={onCancel}>
              {t.cancel}
            </Button>
            <Button type="submit" className="min-h-11" data-testid={`${testId}-confirm`} disabled={pending}>
              {pending ? t.creating : t.create}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
