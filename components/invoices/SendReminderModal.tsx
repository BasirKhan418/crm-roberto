'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';

import useSWR from 'swr';
import { ChevronDownIcon, ChevronUpIcon, ExternalLinkIcon, InfoIcon, Loader2Icon, RotateCcwIcon, SendIcon } from 'lucide-react';
import { toast } from 'sonner';

import { getInvoiceDueDayOffset } from '@/lib/invoices/overdue';
import { resolveTranslatedError, translate } from '@/lib/i18n/messages';
import {
  getReminderLevelKey,
  normalizeLateFeeStages,
  type LateFeeConfig,
  type ReminderLevel,
  type ReminderLevelKey,
} from '@/lib/reminders/core';
import { Badge } from '@/components/ui/badge';
import { RecipientsField, type RecipientsFieldHandle } from '@/components/send/RecipientsField';
import { useSendPrefill } from '@/components/send/SendHistoryPanel';
import { checkRecipients, type SendRecipients } from '@/lib/send/recipients';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Textarea } from '@/components/ui/textarea';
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
import { localizeServerMessage } from "@/lib/i18n/client-locale";
import { companyText } from '@/lib/i18n/company-text';

type Locale = 'en' | 'fr';

/**
 * Client report 18 Dec 2026 (I14): the preview is the server's answer (POST /api/invoices/[id]/reminders/preview),
 * rendered by the same function as the e-mail. This dialog computes no amount, date, name or link on its own.
 */
interface ReminderPreviewData {
  level: number;
  heading: string;
  subject: string;
  body: string;
  variables: Record<string, string>;
  remainingAmountCents: number;
  totalIncludingTaxCents: number;
  lateFeeAmountCents: number;
  totalWithLateFeeCents: number;
  lateFeeConfigured: boolean;
  daysOverdue: number;
  overdue: boolean;
  daysUntilDue: number;
  legalDeadline: string | null;
  paymentLink: string;
  recipients?: SendRecipients;
}

interface SendReminderModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  invoiceId: string;
  locale: Locale;
  nextLevel: ReminderLevel;
  clientName?: string | null;
  invoiceNumber?: string | null;
  dueDate?: string | Date | null;
  invoiceDate?: string | Date | null;
  amountDue?: number | null;
  /** Client report 17 Dec 2026 (I14): the invoice's total incl. VAT ({{amountOriginal}}); amountDue is what remains. */
  amountOriginal?: number | null;
  companyName?: string | null;
  onSent?: () => void;
}

interface ReminderTemplate {
  subject: string;
  body: string;
}

type ReminderTemplatesByLevel = Record<ReminderLevelKey, ReminderTemplate>;

interface ReminderSettingsData {
  templates?: {
    en?: ReminderTemplatesByLevel;
    fr?: ReminderTemplatesByLevel;
  };
  lateFee?: LateFeeConfig;
  legalNotice?: {
    delayDays?: 8 | 15 | null;
    includeInterestClause?: boolean | null;
    customFooter?: string | null;
  } | null;
}

interface ReminderSettingsResponse {
  success: boolean;
  data?: ReminderSettingsData;
  message?: string;
}

function formatAmount(cents: number | null | undefined, locale: Locale): string {
  const normalized = Number.isFinite(cents) ? Number(cents) : 0;
  return new Intl.NumberFormat(locale === 'fr' ? 'fr-FR' : 'en-GB', {
    style: 'currency',
    currency: 'EUR',
  }).format(normalized / 100);
}

type ReminderVariableName =
  | 'clientName'
  | 'companyName'
  | 'invoiceNumber'
  | 'invoiceDate'
  | 'dueDate'
  | 'daysOverdue'
  | 'amountDue'
  | 'amountOriginal'
  | 'lateFees'
  | 'paymentLink'
  | 'legalDeadline'
  | 'totalDue';

const EDITABLE_TEMPLATE_VARIABLE_REGEX = /\{\{\s*([a-zA-Z][\w]*)\s*\}\}|\{\s*([a-zA-Z][\w]*)\s*\}/g;

const REMINDER_VARIABLE_LABELS: Record<Locale, Record<ReminderVariableName, string>> = {
  en: {
    clientName: 'Customer name',
    companyName: 'Company name',
    invoiceNumber: 'Invoice number',
    invoiceDate: 'Invoice date',
    dueDate: 'Due date',
    daysOverdue: 'Days overdue',
    amountDue: 'Amount due',
    amountOriginal: 'Original amount',
    lateFees: 'Late fees',
    paymentLink: 'Payment link',
    legalDeadline: 'Legal deadline',
    totalDue: 'Total with late fees',
  },
  fr: {
    clientName: 'Nom du client',
    companyName: 'Nom de l\'entreprise',
    invoiceNumber: 'Numéro de facture',
    invoiceDate: 'Date de facture',
    dueDate: 'Date d\'échéance',
    daysOverdue: 'Jours de retard',
    amountDue: 'Montant dû',
    amountOriginal: 'Montant initial',
    lateFees: 'Pénalités de retard',
    paymentLink: 'Lien de paiement',
    legalDeadline: 'Date limite légale',
    totalDue: 'Total avec pénalités',
  },
};

function extractTemplateVariablesInOrder(template: string): string[] {
  return Array.from(template.matchAll(EDITABLE_TEMPLATE_VARIABLE_REGEX), (match) => match[1] || match[2]).filter(Boolean);
}

function buildLockedMarker(variable: string, labels: Record<string, string>): string {
  return `[${labels[variable] ?? variable}]`;
}

function toEditableTemplate(template: string, labels: Record<string, string>): string {
  return template.replace(EDITABLE_TEMPLATE_VARIABLE_REGEX, (_full, keyA: string, keyB: string) =>
    buildLockedMarker(keyA || keyB, labels)
  );
}

function rebuildTemplateFromEditable(
  editableValue: string,
  originalTemplate: string,
  labels: Record<string, string>
): string {
  const variables = extractTemplateVariablesInOrder(originalTemplate);
  if (variables.length === 0) {
    return editableValue;
  }

  let remainder = editableValue;
  let rebuilt = '';

  for (const variable of variables) {
    const marker = buildLockedMarker(variable, labels);
    const markerIndex = remainder.indexOf(marker);

    if (markerIndex === -1) {
      return originalTemplate;
    }

    rebuilt += remainder.slice(0, markerIndex);
    rebuilt += `{{${variable}}}`;
    remainder = remainder.slice(markerIndex + marker.length);
  }

  return rebuilt + remainder;
}

function mapLevelToKey(level: ReminderLevel): ReminderLevelKey {
  return getReminderLevelKey(level);
}

const REMINDER_LEVELS: ReminderLevel[] = [1, 2, 3, 4];

const fetcher = async (url: string): Promise<ReminderSettingsResponse> => {
  const response = await fetch(url, { cache: 'no-store' });
  const payload = (await response.json()) as ReminderSettingsResponse;

  if (!response.ok || !payload.success) {
    throw new Error(localizeServerMessage(payload.message || 'Failed to load templates'));
  }

  return payload;
};

export default function SendReminderModal({
  open,
  onOpenChange,
  invoiceId,
  locale,
  nextLevel,
  dueDate,
  onSent,
}: SendReminderModalProps) {
  const [level, setLevel] = useState<ReminderLevel>(nextLevel);
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [previewOpen, setPreviewOpen] = useState(true);
  const [preview, setPreview] = useState<ReminderPreviewData | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const previewRequest = useRef(0);
  const [sending, setSending] = useState(false);
  const recipientsRef = useRef<RecipientsFieldHandle>(null);
  const inFlight = useRef(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [subjectTouched, setSubjectTouched] = useState(false);
  const [bodyTouched, setBodyTouched] = useState(false);
  // Client report 24 Dec 2026 P2-09: « À » and « Cc » as in every send window: those of the last send, editable.
  const [recipients, setRecipients] = useState<SendRecipients | null>(null);
  const [recipientError, setRecipientError] = useState<string | null>(null);
  const { prefill } = useSendPrefill('invoice', invoiceId, open);
  const shownRecipients = recipients ?? preview?.recipients ?? { to: '', cc: [] };

  const t = (key: string, replacements?: Record<string, string | number | null | undefined>) =>
    translate(locale, key, replacements);

  const { data: settings, isLoading: settingsLoading } = useSWR<ReminderSettingsResponse>(
    open ? '/api/reminders/settings' : null,
    fetcher
  );

  const templateByLevel = useMemo(() => {
    const selectedLocaleTemplates = locale === 'fr' ? settings?.data?.templates?.fr : settings?.data?.templates?.en;
    return selectedLocaleTemplates ?? null;
  }, [locale, settings?.data?.templates?.en, settings?.data?.templates?.fr]);

  const normalizedLateFeeStages = useMemo(
    () => normalizeLateFeeStages(settings?.data?.lateFee),
    [settings?.data?.lateFee]
  );

  const lateFeeAmountCents = preview?.lateFeeAmountCents ?? 0;
  const totalWithLateFeeCents = preview?.totalWithLateFeeCents ?? 0;
  const currentStageConfig = normalizedLateFeeStages[mapLevelToKey(level)];

  // Formal notice is always available. When the invoice is not yet overdue we surface a
  // non-blocking warning so the user stays in control (parity with reminders 1–3).
  // Client report 18 Dec 2026: an invoice is late from the day after its due date.
  const dueDayOffset = useMemo(() => getInvoiceDueDayOffset(dueDate), [dueDate]);
  const isInvoiceOverdue = preview ? preview.overdue : dueDayOffset !== null && dueDayOffset > 0;
  const daysUntilDue = preview ? preview.daysUntilDue : dueDayOffset !== null && dueDayOffset < 0 ? Math.abs(dueDayOffset) : 0;
  const showFormalNoticeNotOverdueWarning = level === 4 && !isInvoiceOverdue && (preview !== null || dueDayOffset !== null);

  const previewVariableLabels = useMemo<Record<string, string>>(() => companyText(REMINDER_VARIABLE_LABELS[locale], locale), [locale]);

  const editableSubject = useMemo(
    () => toEditableTemplate(subject, previewVariableLabels),
    [previewVariableLabels, subject]
  );

  const editableBody = useMemo(
    () => toEditableTemplate(body, previewVariableLabels),
    [body, previewVariableLabels]
  );

  const applyTemplate = useCallback(
    (targetLevel: ReminderLevel, options?: { force?: boolean }) => {
      const levelKey = mapLevelToKey(targetLevel);
      const template = templateByLevel?.[levelKey];
      if (!template && !options?.force) {
        return;
      }
      setSubject(template?.subject ?? '');
      setBody(template?.body ?? '');
      setSubjectTouched(false);
      setBodyTouched(false);
    },
    [templateByLevel]
  );

  useEffect(() => {
    if (!open) {
      return;
    }

    setLevel(nextLevel);
  }, [nextLevel, open]);

  // When modal opens or level/template set changes, load the template for the level,
  // but don't overwrite user edits made since the last template load.
  useEffect(() => {
    if (!open) {
      return;
    }
    if (!templateByLevel) {
      return;
    }
    if (subjectTouched || bodyTouched) {
      return;
    }
    const template = templateByLevel[mapLevelToKey(level)];
    setSubject(template?.subject ?? '');
    setBody(template?.body ?? '');
  }, [open, level, templateByLevel, subjectTouched, bodyTouched]);

  // Reset touched markers on close so next open starts fresh.
  useEffect(() => {
    if (!open) {
      setSubjectTouched(false);
      setBodyTouched(false);
      setPreviewOpen(true);
      setConfirmOpen(false);
      setRecipients(null);
      setRecipientError(null);
    }
  }, [open]);

  // Server preview, refreshed (debounced) whenever the level or the edited text changes.
  useEffect(() => {
    if (!open) {
      setPreview(null);
      setPreviewError(null);
      return;
    }
    if (!subject.trim() && !body.trim()) {
      return;
    }
    const requestId = ++previewRequest.current;
    setPreviewLoading(true);
    const timer = setTimeout(async () => {
      try {
        const response = await fetch(`/api/invoices/${invoiceId}/reminders/preview`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          cache: 'no-store',
          body: JSON.stringify({ level, locale, subject: subject.trim() || undefined, body: body.trim() || undefined }),
        });
        const payload = (await response.json().catch(() => null)) as { success?: boolean; data?: ReminderPreviewData; message?: string } | null;
        if (requestId !== previewRequest.current) return;
        if (!response.ok || !payload?.success || !payload.data) {
          setPreview(null);
          setPreviewError(localizeServerMessage(payload?.message || translate(locale, 'reminders.collection.sendModal.previewFailed')));
          return;
        }
        setPreview(payload.data);
        setPreviewError(null);
      } catch {
        if (requestId !== previewRequest.current) return;
        setPreview(null);
        setPreviewError(translate(locale, 'reminders.collection.sendModal.previewFailed'));
      } finally {
        if (requestId === previewRequest.current) setPreviewLoading(false);
      }
    }, 350);
    return () => clearTimeout(timer);
  }, [open, invoiceId, level, locale, subject, body]);

  const selectedTemplateExists = Boolean(templateByLevel?.[mapLevelToKey(level)]);
  // The reminder can only be sent once its preview is on screen: what is sent is what was shown.
  const canSubmit = subject.trim().length > 0 && body.trim().length > 0 && preview !== null && !previewLoading && !previewError;
  const previewToggleLabel =
    locale === 'fr'
      ? previewOpen
        ? 'Masquer l\'aperçu'
        : 'Afficher l\'aperçu'
      : previewOpen
        ? 'Hide preview'
        : 'Show preview';

  async function performSend(sendTo: SendRecipients = shownRecipients) {
    if (inFlight.current) return;
    inFlight.current = true;
    setSending(true);

    try {
      const response = await fetch(`/api/invoices/${invoiceId}/reminders/send`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          level,
          subject: subject.trim(),
          body: body.trim(),
          locale,
          email: sendTo.to,
          cc: sendTo.cc,
        }),
      });

      const payload = (await response.json()) as { success?: boolean; message?: string; code?: string };
      if (!response.ok || !payload.success) {
        throw new Error(localizeServerMessage(payload.message || t('reminders.collection.sendModal.sendFailed')));
      }

      toast.success(t('reminders.collection.sendModal.sendSuccess'));
      onSent?.();
      onOpenChange(false);
    } catch (error) {
      toast.error(resolveTranslatedError(locale, error, t('reminders.collection.sendModal.sendFailed')));
    } finally {
      inFlight.current = false;
      setSending(false);
    }
  }

  async function handleSend() {
    if (sending) {
      return;
    }

    if (!subject.trim()) {
      toast.error(t('reminders.collection.sendModal.subjectRequired'));
      return;
    }
    if (!body.trim()) {
      toast.error(t('reminders.collection.sendModal.bodyRequired'));
      return;
    }

    // Client report 27 Dec 2026: an address typed but not confirmed yet is part of this click.
    const typed = recipientsRef.current?.flush() ?? { ok: true as const, value: shownRecipients };
    if (!typed.ok) {
      setRecipientError(typed.message);
      return;
    }
    const checked = checkRecipients(typed.value);
    if (!checked.ok) {
      setRecipientError(translate(locale, checked.messageKey, { email: checked.email ?? '' }));
      return;
    }
    setRecipientError(null);

    // Formal notice is always available, but when the invoice is not yet overdue we ask the
    // user to confirm since this action is usually reserved for overdue invoices.
    if (level === 4 && showFormalNoticeNotOverdueWarning) {
      setConfirmOpen(true);
      return;
    }

    await performSend(checked.value);
  }

  function renderLateFeeBadge(levelValue: ReminderLevel) {
    const stage = normalizedLateFeeStages[mapLevelToKey(levelValue)];
    if (!stage.enabled || stage.value <= 0) {
      return null;
    }
    const label =
      stage.type === 'fixed'
        ? t('reminders.collection.sendModal.lateFeeBadgeFixed', {
            amount: formatAmount(Math.round(stage.value * 100), locale),
          })
        : t('reminders.collection.sendModal.lateFeeBadgePercent', { value: stage.value });
    return (
      <Badge
        variant="secondary"
        className="ml-0 h-auto max-w-full shrink-0 whitespace-normal px-2 py-0.5 text-xs font-medium leading-tight sm:ml-auto sm:max-w-40"
      >
        {label}
      </Badge>
    );
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[calc(100%-0.75rem)] max-w-3xl gap-0 overflow-hidden rounded-2xl p-0 pr-0 sm:w-[min(100%-2rem,48rem)]">
        <div className="flex max-h-[calc(var(--app-viewport-height)-0.75rem-var(--app-safe-area-top)-var(--app-safe-area-bottom))] flex-col sm:max-h-[calc(var(--app-viewport-height)-2rem-var(--app-safe-area-top)-var(--app-safe-area-bottom))]">
          <DialogHeader className="border-b px-4 pb-4 pt-5 text-center sm:px-6 sm:pb-5 sm:pt-6">
            <div className="mx-auto flex w-full max-w-2xl flex-col gap-1.5 text-center">
              <DialogTitle className="flex items-center justify-center gap-2 pr-8 text-balance sm:pr-0">
                <SendIcon className="size-4" />
                {t('reminders.collection.sendModal.title')}
              </DialogTitle>
              <DialogDescription className="text-balance">{t('reminders.collection.sendModal.description')}</DialogDescription>
            </div>
          </DialogHeader>

          <div className="relative flex-1 overflow-y-auto">
            <div className="mx-auto w-full max-w-2xl space-y-4 px-4 py-4 sm:px-6 sm:py-5">
              <div className="space-y-2">
            <Label>{t('reminders.collection.sendModal.level')}</Label>
            <RadioGroup
              value={String(level)}
              onValueChange={(value) => {
                const nextLevelValue: ReminderLevel =
                  value === '1' ? 1 : value === '2' ? 2 : value === '3' ? 3 : 4;
                setLevel(nextLevelValue);
                setSubjectTouched(false);
                setBodyTouched(false);
              }}
              className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4"
            >
              {REMINDER_LEVELS.map((lvl) => {
                const notYetOverdue = lvl === 4 && !isInvoiceOverdue && dueDayOffset !== null;
                return (
                  <Label
                    key={lvl}
                    className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 rounded-lg border p-3 text-sm cursor-pointer"
                    title={
                      notYetOverdue
                        ? t('reminders.collection.sendModal.formalNoticeNotOverdueWarning', { days: daysUntilDue })
                        : undefined
                    }
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-2">
                      <RadioGroupItem value={String(lvl)} className="shrink-0" />
                      <span className="min-w-0 flex-1">{t(`reminders.levels.${mapLevelToKey(lvl)}`)}</span>
                    </div>
                    {notYetOverdue ? (
                      <span className="mt-0.5 basis-full text-xs font-medium uppercase tracking-wide text-amber-700 dark:text-amber-400">
                        {t('reminders.collection.sendModal.formalNoticeNotOverdueShort')}
                      </span>
                    ) : (
                      renderLateFeeBadge(lvl)
                    )}
                  </Label>
                );
              })}
            </RadioGroup>
            {showFormalNoticeNotOverdueWarning ? (
              <p className="text-xs text-amber-700 dark:text-amber-400">
                {t('reminders.collection.sendModal.formalNoticeNotOverdueWarning', { days: daysUntilDue })}
              </p>
            ) : null}
          </div>

          {!currentStageConfig.enabled || currentStageConfig.value <= 0 ? (
            <div className="flex items-start gap-2 rounded-lg border border-dashed bg-muted/30 p-3 text-xs text-muted-foreground">
              <InfoIcon className="mt-0.5 size-4 shrink-0" />
              <div className="flex-1 space-y-1">
                <p>{t('reminders.collection.sendModal.lateFeeNotConfigured')}</p>
                <Link
                  href="/settings/reminders"
                  className="inline-flex items-center gap-1 font-medium text-primary hover:underline"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {t('reminders.collection.sendModal.configureLateFees')}
                  <ExternalLinkIcon className="size-3" />
                </Link>
              </div>
            </div>
          ) : (
            <div className="rounded-lg border bg-muted/20 p-3 text-xs text-muted-foreground">
              <p>
                {t('reminders.collection.sendModal.lateFeeSummary', {
                  amount: preview ? formatAmount(lateFeeAmountCents, locale) : '…',
                })}
              </p>
              <p className="mt-1">
                {t('reminders.collection.sendModal.amountWithFees', {
                  amount: preview ? formatAmount(totalWithLateFeeCents, locale) : '…',
                })}
              </p>
            </div>
          )}

          {!selectedTemplateExists && !settingsLoading ? (
            <div className="rounded-lg border border-dashed bg-amber-50 p-3 text-xs text-amber-900 dark:bg-amber-950 dark:text-amber-100">
              <p className="font-medium">{t('reminders.collection.sendModal.templateMissingTitle')}</p>
              <p className="mt-1">{t('reminders.collection.sendModal.templateMissingBody')}</p>
            </div>
          ) : null}

          <div className="space-y-1.5">
            <RecipientsField
              ref={recipientsRef}
              value={shownRecipients}
              onChange={(next) => {
                setRecipients(next);
                setRecipientError(null);
              }}
              suggestions={prefill?.suggestions ?? []}
              disabled={sending}
              testId="reminder-recipients"
            />
            {recipientError ? <p className="text-xs text-destructive" role="alert">{recipientError}</p> : null}
          </div>

          <div className="space-y-2">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <Label htmlFor="send-reminder-subject">{t('reminders.settings.templates.subject')}</Label>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-8 w-full gap-1 text-xs sm:h-7 sm:w-auto"
                onClick={() => applyTemplate(level, { force: true })}
                disabled={settingsLoading}
              >
                <RotateCcwIcon className="size-3" />
                {t('reminders.collection.sendModal.reloadTemplate')}
              </Button>
            </div>
            <Input
              id="send-reminder-subject"
              value={editableSubject}
              className="text-sm"
              onChange={(event) => {
                setSubject(rebuildTemplateFromEditable(event.target.value, subject, previewVariableLabels));
                setSubjectTouched(true);
              }}
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="send-reminder-body">{t('reminders.settings.templates.body')}</Label>
            <Textarea
              id="send-reminder-body"
              rows={8}
              value={editableBody}
              className="min-h-45 text-sm sm:min-h-55"
              onChange={(event) => {
                setBody(rebuildTemplateFromEditable(event.target.value, body, previewVariableLabels));
                setBodyTouched(true);
              }}
            />
          </div>

          <div className="overflow-hidden rounded-lg border bg-muted/20 text-sm">
            <Button
              type="button"
              variant="ghost"
              className="h-auto w-full justify-between rounded-none px-3 py-3 text-left hover:bg-muted/50"
              aria-expanded={previewOpen}
              aria-label={previewToggleLabel}
              onClick={() => setPreviewOpen((current) => !current)}
            >
              <span className="min-w-0 text-left">
                <span className="block text-xs font-medium uppercase tracking-wide text-muted-foreground">
                  {t('reminders.collection.sendModal.preview')}
                </span>
                <span className="mt-1 block text-xs whitespace-normal text-muted-foreground">
                  {t('reminders.collection.sendModal.previewHint')}
                </span>
              </span>
              <span className="ml-3 inline-flex shrink-0 items-center gap-1 text-xs font-medium text-foreground">
                {previewToggleLabel}
                {previewOpen ? <ChevronUpIcon className="size-4" /> : <ChevronDownIcon className="size-4" />}
              </span>
            </Button>

            {previewOpen ? (
              <div className="border-t px-3 pb-3 pt-3" data-testid="reminder-preview">
                {previewError ? (
                  <p className="text-xs text-destructive" role="alert">{previewError}</p>
                ) : !preview ? (
                  <p className="text-xs text-muted-foreground">{t('reminders.collection.sendModal.loadingTemplates')}</p>
                ) : (
                  <div className={previewLoading ? 'opacity-60 transition-opacity' : 'transition-opacity'} aria-busy={previewLoading}>
                    <div className="mb-3 flex flex-wrap gap-1.5 border-b pb-2">
                      {Object.entries(preview.variables)
                        .filter(([name]) => name in previewVariableLabels)
                        .map(([name, value]) => {
                          const isEmpty = !value || !String(value).trim();
                          // An empty late fee or legal deadline is normal (not configured / not a formal notice).
                          const optional = name === 'lateFees' || name === 'legalDeadline';
                          return (
                            <span
                              key={name}
                              className={
                                isEmpty && !optional
                                  ? 'inline-flex items-center gap-1 rounded bg-amber-100 px-1.5 py-0.5 text-xs text-amber-900 dark:bg-amber-900/40 dark:text-amber-100'
                                  : 'inline-flex items-center gap-1 rounded bg-primary/10 px-1.5 py-0.5 text-xs text-foreground'
                              }
                              title={buildLockedMarker(name, previewVariableLabels)}
                            >
                              <span className="font-mono text-xs opacity-70">{previewVariableLabels[name] ?? name}</span>
                              <span className="max-w-64 truncate font-medium">
                                {isEmpty ? (optional ? '—' : t('reminders.collection.sendModal.emptyValue')) : String(value)}
                              </span>
                            </span>
                          );
                        })}
                    </div>

                    <p className="text-xs uppercase tracking-wide text-muted-foreground">{t('reminders.collection.sendModal.previewSubject')}</p>
                    <p className="font-medium wrap-break-word" data-testid="reminder-preview-subject">{preview.subject}</p>
                    <p className="mt-3 text-xs uppercase tracking-wide text-muted-foreground">{t('reminders.collection.sendModal.previewEmail')}</p>
                    <div className="mt-1 rounded-md border bg-background p-3">
                      <p className="border-b pb-2 text-sm font-semibold" data-testid="reminder-preview-heading">{preview.heading}</p>
                      <p className="mt-2 whitespace-pre-wrap wrap-break-word text-muted-foreground" data-testid="reminder-preview-body">{preview.body}</p>
                    </div>
                    {level === 4 && preview.variables.legalDeadline ? (
                      <p className="mt-3 border-t pt-2 text-xs italic text-muted-foreground">
                        {t('reminders.collection.sendModal.legalDeadlinePreview', {
                          date: preview.variables.legalDeadline,
                        })}
                      </p>
                    ) : null}
                  </div>
                )}
              </div>
            ) : null}
          </div>
            </div>
          </div>

          <DialogFooter className="border-t bg-background/95 px-4 py-4 backdrop-blur sm:px-6">
            <div className="mx-auto flex w-full max-w-2xl flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={sending} className="w-full sm:w-auto">
                {t('reminders.collection.sendModal.cancel')}
              </Button>
              <Button type="button" onClick={() => void handleSend()} disabled={sending || !canSubmit} className="w-full sm:w-auto">
                {sending ? <Loader2Icon className="size-4 animate-spin" /> : null}
                {sending ? t('reminders.collection.sendModal.sending') : t('reminders.collection.sendModal.send')}
              </Button>
            </div>
          </DialogFooter>
        </div>
      </DialogContent>
      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('reminders.collection.sendModal.formalNoticeConfirmTitle')}</AlertDialogTitle>
            <AlertDialogDescription>
              {t('reminders.collection.sendModal.formalNoticeConfirmDescription', { days: daysUntilDue })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={sending}>
              {t('reminders.collection.sendModal.formalNoticeConfirmCancel')}
            </AlertDialogCancel>
            <AlertDialogAction
              disabled={sending}
              onClick={(event) => {
                event.preventDefault();
                setConfirmOpen(false);
                void performSend();
              }}
            >
              {t('reminders.collection.sendModal.formalNoticeConfirmSend')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Dialog>
  );
}

