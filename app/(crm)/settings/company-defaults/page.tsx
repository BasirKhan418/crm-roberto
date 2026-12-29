'use client';

import { useRef, useState } from 'react';
import { useUnsavedChangesGuard } from '@/hooks/useUnsavedChangesGuard';

import { ExternalLinkIcon, InfoIcon, PlusIcon, XIcon } from 'lucide-react';
import { toast } from 'sonner';

import { useLocale } from '@/components/providers/locale-provider';
import ErrorMessage from '@/components/ui/ErrorMessage';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { NumberInput } from '@/components/ui/number-input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { useAuthMe } from '@/hooks/useAuthMe';
import { COMPANY_DEFAULTS_KEY, useCompanyDefaults, type CompanyDefaultsResponse } from '@/hooks/useCompanyDefaults';
import { EMAIL_TEMPLATE_VARIABLES, findUnknownVariables } from '@/lib/company-settings/templates';
import { resolveTranslatedText, translate } from '@/lib/i18n/messages';
import { hasModuleActionAccess } from '@/lib/route-access';
import { updateCompanySettingsSchema } from '@/validators/company-settings.schema';

type Lang = 'en' | 'fr';
type Form = Pick<CompanyDefaultsResponse, 'defaults' | 'documentTexts' | 'emailTemplates'>;
type TextKey = keyof Form['documentTexts'];
type TemplateKind = keyof Form['emailTemplates'];
type TemplatePart = 'subject' | 'body';

// Client report 27 Dec 2026: the default notes of a new quote, invoice and credit note come first.
const NOTE_KEYS: TextKey[] = ['quoteNotes', 'invoiceNotes', 'creditNoteNotes'];
const TEXT_KEYS: TextKey[] = [...NOTE_KEYS, 'quoteIntro', 'quoteFooter', 'invoiceFooter', 'legalMentions', 'termsAndConditions'];
const TEXT_TESTID: Record<TextKey, string> = {
  quoteIntro: 'texts-quote-intro',
  quoteFooter: 'texts-quote-footer',
  invoiceFooter: 'texts-invoice-footer',
  legalMentions: 'texts-legal',
  termsAndConditions: 'texts-terms',
  quoteNotes: 'texts-quote-notes',
  invoiceNotes: 'texts-invoice-notes',
  creditNoteNotes: 'texts-credit-note-notes',
};
const MAX_TEXT = 4000;
const MAX_NOTES = 2000;
const maxOf = (key: TextKey) => (NOTE_KEYS.includes(key) ? MAX_NOTES : MAX_TEXT);
const MAX_SUBJECT = 200;
const MAX_BODY = 5000;

function cloneForm(data: CompanyDefaultsResponse): Form {
  return JSON.parse(JSON.stringify({ defaults: data.defaults, documentTexts: data.documentTexts, emailTemplates: data.emailTemplates })) as Form;
}

export default function CompanyDefaultsPage() {
  const { locale } = useLocale();
  const t = (key: string, values?: Record<string, string | number>) => translate(locale, `companySettings.ui.${key}`, values);
  const { user } = useAuthMe();
  const canManage = hasModuleActionAccess({ role: user?.role, modulePermissions: user?.modulePermissions, moduleKey: 'settings', action: 'manage' });
  const { data, error, isLoading, mutate } = useCompanyDefaults(true);

  const [form, setForm] = useState<Form | null>(null);
  const [loadedFrom, setLoadedFrom] = useState<CompanyDefaultsResponse | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [newVat, setNewVat] = useState('');
  const [tab, setTab] = useState('payments');
  const lastTemplateField = useRef<{ kind: TemplateKind; part: TemplatePart; lang: Lang; element: HTMLInputElement | HTMLTextAreaElement } | null>(null);

  if (data && data !== loadedFrom) {
    setLoadedFrom(data);
    setForm(cloneForm(data));
    setErrors({});
  }

  const dirty = Boolean(form && data && JSON.stringify(form) !== JSON.stringify(cloneForm(data)));
  const disabled = !canManage || saving;

  function update(mutator: (draft: Form) => void) {
    setForm((prev) => {
      if (!prev) return prev;
      const next = JSON.parse(JSON.stringify(prev)) as Form;
      mutator(next);
      return next;
    });
  }

  const errorFor = (path: string) => (errors[path] ? resolveTranslatedText(locale, errors[path]) : null);

  // Client spec 21 Dec 2026 §1.1 (G1).
  useUnsavedChangesGuard({ isDirty: dirty && canManage, onSave: () => save() });

  async function save(): Promise<boolean> {
    if (!form) return false;
    const parsed = updateCompanySettingsSchema.safeParse(form);
    if (!parsed.success) {
      const next: Record<string, string> = {};
      for (const issue of parsed.error.issues) {
        const path = issue.path.join('.');
        if (!next[path]) next[path] = issue.message;
      }
      setErrors(next);
      toast.error(t('saveFailed'));
      return false;
    }
    setSaving(true);
    setErrors({});
    try {
      const response = await fetch(COMPANY_DEFAULTS_KEY, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(form),
      });
      const payload = (await response.json().catch(() => ({}))) as CompanyDefaultsResponse & {
        message?: string;
        errors?: Array<{ field: string; message: string }>;
      };
      if (!response.ok || !payload.success) {
        const next: Record<string, string> = {};
        for (const item of payload.errors ?? []) if (!next[item.field]) next[item.field] = item.message;
        setErrors(next);
        toast.error(resolveTranslatedText(locale, payload.message, t('saveFailed')));
        return false;
      }
      await mutate();
      toast.success(t('saved'));
      return true;
    } catch {
      toast.error(t('saveFailed'));
      return false;
    } finally {
      setSaving(false);
    }
  }

  async function openPdfPreview() {
    const response = await fetch('/api/quotes?page=1&limit=1&sort=number_desc', { cache: 'no-store' });
    const payload = (await response.json().catch(() => ({}))) as { data?: Array<{ _id: string }> };
    const id = payload.data?.[0]?._id;
    if (!response.ok || !id) {
      toast.info(t('previewPdfNoQuote'));
      return;
    }
    window.open(`/api/quotes/${id}/pdf?locale=${locale}`, '_blank', 'noopener');
  }

  function insertVariable(name: string) {
    const target = lastTemplateField.current ?? null;
    const kind = target?.kind ?? 'quoteSend';
    const part = target?.part ?? 'body';
    const lang = target?.lang ?? (locale as Lang);
    const token = `{{${name}}}`;
    const current = form?.emailTemplates[kind][part][lang] ?? '';
    const start = target?.element.selectionStart ?? current.length;
    const end = target?.element.selectionEnd ?? current.length;
    const next = `${current.slice(0, start)}${token}${current.slice(end)}`;
    update((draft) => {
      draft.emailTemplates[kind][part][lang] = next;
    });
    requestAnimationFrame(() => {
      const element = target?.element;
      if (!element) return;
      element.focus();
      element.setSelectionRange(start + token.length, start + token.length);
    });
  }

  if (error) {
    return (
      <div className="space-y-2">
        <ErrorMessage message={t('loadFailed')} />
        <Button type="button" variant="outline" onClick={() => void mutate()}>
          {t('retry')}
        </Button>
      </div>
    );
  }

  if (isLoading || !form || !data) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-8 w-56" />
        <Skeleton className="h-10 w-full max-w-md" />
        <Skeleton className="h-72 w-full rounded-xl" />
      </div>
    );
  }

  const langLabel = (lang: Lang) => t(lang === 'en' ? 'english' : 'french');

  const templateField = (kind: TemplateKind, part: TemplatePart, lang: Lang) => {
    const value = form.emailTemplates[kind][part][lang] ?? '';
    const unknown = findUnknownVariables(value);
    const path = `emailTemplates.${kind}.${part}.${lang}`;
    const id = `email-${kind === 'quoteSend' ? 'quote' : kind === 'invoiceSend' ? 'invoice' : kind}-${part}-${lang}`;
    const max = part === 'subject' ? MAX_SUBJECT : MAX_BODY;
    const serverError = errorFor(path);
    const common = {
      id,
      value,
      disabled,
      'data-testid': id,
      'aria-invalid': unknown.length > 0 || serverError ? true : undefined,
      'aria-describedby': unknown.length > 0 || serverError ? `${id}-error` : undefined,
      onFocus: (event: React.FocusEvent<HTMLInputElement | HTMLTextAreaElement>) => {
        lastTemplateField.current = { kind, part, lang, element: event.currentTarget };
      },
      onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
        const next = event.target.value;
        update((draft) => {
          draft.emailTemplates[kind][part][lang] = next || null;
        });
      },
    };
    return (
      <div className="space-y-1.5" key={id}>
        <div className="flex items-center justify-between gap-2">
          <Label htmlFor={id}>
            {t(part)} · {langLabel(lang)}
          </Label>
          <span className="text-xs text-muted-foreground">{t('characters', { count: value.length, max })}</span>
        </div>
        {part === 'subject' ? <Input {...common} maxLength={max} /> : <Textarea {...common} rows={6} maxLength={max} />}
        {unknown.length > 0 || serverError ? (
          <p id={`${id}-error`} role="alert" className="text-xs text-destructive" data-testid={`${id}-error`}>
            {unknown.length > 0 ? t('unknownVariablesList', { names: unknown.map((name) => `{{${name}}}`).join(', ') }) : serverError}
          </p>
        ) : null}
      </div>
    );
  };

  return (
    <div className="space-y-5">
      <div className="space-y-1">
        <h2 className="text-lg font-semibold">{t('pageTitle')}</h2>
        <p className="text-sm text-muted-foreground">{t('pageDescription')}</p>
        {!canManage ? (
          <p className="flex items-center gap-1.5 text-sm text-muted-foreground" data-testid="defaults-read-only">
            <InfoIcon className="size-4" aria-hidden />
            {t('readOnly')}
          </p>
        ) : null}
      </div>

      <Tabs value={tab} onValueChange={setTab}>
        <div className="no-scrollbar -mx-1 overflow-x-auto px-1">
          <TabsList>
            <TabsTrigger value="payments" data-testid="defaults-tab-payments">
              {t('tabPayments')}
            </TabsTrigger>
            <TabsTrigger value="texts" data-testid="defaults-tab-texts">
              {t('tabTexts')}
            </TabsTrigger>
            <TabsTrigger value="emails" data-testid="defaults-tab-emails">
              {t('tabEmails')}
            </TabsTrigger>
          </TabsList>
        </div>

        <TabsContent value="payments" className="mt-4">
          <Card>
            <CardContent className="space-y-5 pt-6">
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="defaults-payment-days">{t('paymentTermsDays')}</Label>
                  {/* No limit on the field: the page says « entre 0 et 365 » when saving. */}
                  <NumberInput
                    id="defaults-payment-days"
                    showZero
                    emptyValue={0}
                    value={form.defaults.paymentTermsDays}
                    disabled={disabled}
                    data-testid="defaults-payment-days"
                    aria-describedby="defaults-payment-days-help"
                    onValueChange={(next) => update((draft) => void (draft.defaults.paymentTermsDays = next ?? 0))}
                  />
                  <p id="defaults-payment-days-help" className="text-xs text-muted-foreground">
                    {t('paymentTermsDaysHelp')}
                  </p>
                  {errorFor('defaults.paymentTermsDays') ? <p className="text-xs text-destructive">{errorFor('defaults.paymentTermsDays')}</p> : null}
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="defaults-validity-days">{t('quoteValidityDays')}</Label>
                  <NumberInput
                    id="defaults-validity-days"
                    showZero
                    value={form.defaults.quoteValidityDays}
                    disabled={disabled}
                    data-testid="defaults-validity-days"
                    onValueChange={(next) => (next === null ? undefined : update((draft) => void (draft.defaults.quoteValidityDays = next)))}
                  />
                  {errorFor('defaults.quoteValidityDays') ? <p className="text-xs text-destructive">{errorFor('defaults.quoteValidityDays')}</p> : null}
                </div>
              </div>

              <div className="space-y-1.5">
                <p className="text-sm font-medium">{t('paymentTermsText')}</p>
                <div className="grid gap-3 sm:grid-cols-2">
                  {(['en', 'fr'] as const).map((lang) => (
                    <div key={lang} className="space-y-1">
                      <Label htmlFor={`defaults-terms-${lang}`} className="text-xs text-muted-foreground">
                        {langLabel(lang)}
                      </Label>
                      <Textarea
                        id={`defaults-terms-${lang}`}
                        rows={3}
                        maxLength={500}
                        disabled={disabled}
                        data-testid={`defaults-terms-${lang}`}
                        value={form.defaults.paymentTermsText[lang] ?? ''}
                        onChange={(event) => update((draft) => void (draft.defaults.paymentTermsText[lang] = event.target.value || null))}
                      />
                    </div>
                  ))}
                </div>
                <p className="text-xs text-muted-foreground">{t('paymentTermsTextHelp')}</p>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="defaults-vat">{t('defaultVat')}</Label>
                  <Select
                    value={String(form.defaults.defaultVatRate)}
                    disabled={disabled}
                    onValueChange={(value) => update((draft) => void (draft.defaults.defaultVatRate = Number(value)))}
                  >
                    <SelectTrigger id="defaults-vat" className="w-full" data-testid="defaults-vat">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {form.defaults.allowedVatRates.map((rate) => (
                        <SelectItem key={rate} value={String(rate)} data-testid={`defaults-vat-option-${rate}`}>
                          {rate} %
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {errorFor('defaults.defaultVatRate') ? <p className="text-xs text-destructive">{errorFor('defaults.defaultVatRate')}</p> : null}
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="defaults-new-vat">{t('allowedVat')}</Label>
                  <div className="flex flex-wrap gap-1.5" data-testid="defaults-allowed-vat">
                    {form.defaults.allowedVatRates.map((rate) => (
                      <span key={rate} className="inline-flex items-center gap-1 rounded-full border bg-muted/50 py-0.5 pr-1 pl-2.5 text-sm">
                        {rate} %
                        <button
                          type="button"
                          className="inline-flex size-6 items-center justify-center rounded-full hover:bg-muted disabled:opacity-50"
                          aria-label={t('removeVat', { rate })}
                          disabled={disabled || form.defaults.allowedVatRates.length <= 1 || rate === form.defaults.defaultVatRate}
                          onClick={() => update((draft) => void (draft.defaults.allowedVatRates = draft.defaults.allowedVatRates.filter((item) => item !== rate)))}
                        >
                          <XIcon className="size-3.5" aria-hidden />
                        </button>
                      </span>
                    ))}
                  </div>
                  <div className="flex gap-2">
                    <Input
                      id="defaults-new-vat"
                      type="number"
                      inputMode="decimal"
                      min={0}
                      max={100}
                      step="0.01"
                      className="max-w-32"
                      placeholder={t('newVatPlaceholder')}
                      value={newVat}
                      disabled={disabled}
                      onChange={(event) => setNewVat(event.target.value)}
                    />
                    <Button
                      type="button"
                      variant="outline"
                      disabled={disabled || newVat.trim() === ''}
                      onClick={() => {
                        const rate = Number(newVat.replace(',', '.'));
                        if (!Number.isFinite(rate) || rate < 0 || rate > 100) return;
                        update((draft) => {
                          if (!draft.defaults.allowedVatRates.includes(rate)) {
                            draft.defaults.allowedVatRates = [...draft.defaults.allowedVatRates, rate].sort((a, b) => a - b);
                          }
                        });
                        setNewVat('');
                      }}
                    >
                      <PlusIcon aria-hidden />
                      {t('addVat')}
                    </Button>
                  </div>
                  {errorFor('defaults.allowedVatRates') ? <p className="text-xs text-destructive">{errorFor('defaults.allowedVatRates')}</p> : null}
                </div>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="texts" className="mt-4 space-y-4">
          {TEXT_KEYS.map((key) => (
            <Card key={key}>
              <CardHeader>
                <CardTitle className="text-base">{t(`texts.${key}`)}</CardTitle>
                {NOTE_KEYS.includes(key) ? <CardDescription>{t('notesHelp')}</CardDescription> : null}
              </CardHeader>
              <CardContent className="grid gap-3 sm:grid-cols-2">
                {(['en', 'fr'] as const).map((lang) => {
                  const id = `${TEXT_TESTID[key]}-${lang}`;
                  const value = form.documentTexts[key][lang] ?? '';
                  const fieldError = errorFor(`documentTexts.${key}.${lang}`);
                  return (
                    <div key={lang} className="space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <Label htmlFor={id} className="text-xs text-muted-foreground">
                          {langLabel(lang)}
                        </Label>
                        <span className="text-xs text-muted-foreground">{t('characters', { count: value.length, max: maxOf(key) })}</span>
                      </div>
                      <Textarea
                        id={id}
                        rows={4}
                        maxLength={maxOf(key)}
                        disabled={disabled}
                        data-testid={id}
                        value={value}
                        onChange={(event) => update((draft) => void (draft.documentTexts[key][lang] = event.target.value || null))}
                      />
                      {fieldError ? <p className="text-xs text-destructive">{fieldError}</p> : null}
                    </div>
                  );
                })}
              </CardContent>
            </Card>
          ))}
          <div className="flex flex-col items-start gap-1">
            <Button type="button" variant="outline" disabled={dirty} onClick={() => void openPdfPreview()} data-testid="texts-preview-pdf">
              <ExternalLinkIcon aria-hidden />
              {t('previewPdf')}
            </Button>
            {dirty ? <p className="text-xs text-muted-foreground">{t('previewPdfSaveFirst')}</p> : null}
          </div>
        </TabsContent>

        <TabsContent value="emails" className="mt-4 space-y-4">
          <div className="space-y-2 rounded-xl border bg-muted/30 p-3">
            <p className="text-sm font-medium">{t('variables')}</p>
            <div className="flex flex-wrap gap-1.5">
              {EMAIL_TEMPLATE_VARIABLES.map((name) => (
                <Button
                  key={name}
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-8 font-mono text-xs"
                  disabled={disabled}
                  aria-label={t('insertVariable', { name })}
                  data-testid={`email-insert-var-${name}`}
                  // Keep the focus (and caret) of the template field being edited.
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => insertVariable(name)}
                >
                  {`{{${name}}}`}
                </Button>
              ))}
            </div>
            <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
              <InfoIcon className="mt-0.5 size-3.5 shrink-0" aria-hidden />
              {t('linkNote')}
            </p>
          </div>
          {(['quoteSend', 'invoiceSend'] as const).map((kind) => (
            <Card key={kind}>
              <CardHeader>
                <CardTitle className="text-base">{t(kind)}</CardTitle>
                <CardDescription className="sr-only">{t('linkNote')}</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="grid gap-3 sm:grid-cols-2">{(['en', 'fr'] as const).map((lang) => templateField(kind, 'subject', lang))}</div>
                <div className="grid gap-3 sm:grid-cols-2">{(['en', 'fr'] as const).map((lang) => templateField(kind, 'body', lang))}</div>
              </CardContent>
            </Card>
          ))}
          {/* Client spec 21 Dec 2026 §5.3: the purchasing e-mails, editable like the quote / invoice ones. */}
          <div className="space-y-1 pt-2" data-testid="email-purchasing-section">
            <h2 className="text-base font-semibold">{t('purchasingTitle')}</h2>
            <p className="text-xs text-muted-foreground">{t('purchasingHint')}</p>
          </div>
          {(['priceRequest', 'offerAccepted', 'offerDeclined', 'purchaseOrder'] as const).map((kind) => (
            <Card key={kind}>
              <CardHeader>
                <CardTitle className="text-base">{t(kind)}</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="grid gap-3 sm:grid-cols-2">{(['en', 'fr'] as const).map((lang) => templateField(kind, 'subject', lang))}</div>
                <div className="grid gap-3 sm:grid-cols-2">{(['en', 'fr'] as const).map((lang) => templateField(kind, 'body', lang))}</div>
              </CardContent>
            </Card>
          ))}
        </TabsContent>
      </Tabs>

      {canManage ? (
        <div className="sticky bottom-0 z-10 -mx-1 flex flex-col-reverse gap-2 border-t bg-background/95 px-1 py-3 backdrop-blur sm:flex-row sm:justify-end">
          <Button type="button" variant="outline" disabled={saving || !dirty} onClick={() => setForm(cloneForm(data))}>
            {t('reset')}
          </Button>
          <Button type="button" disabled={saving || !dirty} onClick={() => void save()} data-testid="defaults-save">
            {saving ? t('saving') : t('save')}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
