'use client';

import { useEffect, useState } from 'react';
import { DownloadIcon, FileSpreadsheetIcon, FileTextIcon, FolderInputIcon, Loader2 } from 'lucide-react';
import { toast } from 'sonner';

import { FinancialPeriodSelector } from '@/components/dashboard/financial-period-selector';
import { useLocale } from '@/components/providers/locale-provider';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import EmptyState from '@/components/ui/EmptyState';
import ErrorMessage from '@/components/ui/ErrorMessage';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { buildFinancialPeriodSearchParams, getDefaultExportFinancialPeriodSelection, type FinancialPeriodSelection } from '@/lib/financial-periods';
import { cn } from '@/lib/utils';
import { localizeServerMessage } from "@/lib/i18n/client-locale";

const STATUS_OPTIONS = {
  all: ['unpaid', 'partial', 'partial_paid', 'paid', 'overdue'],
  purchase: ['unpaid', 'partial', 'paid'],
  sale: ['unpaid', 'partial_paid', 'paid', 'overdue'],
} as const;

const STATUS_LABELS = {
  en: {
    unpaid: 'Unpaid',
    partial: 'Partial payment',
    partial_paid: 'Partial payment',
    paid: 'Paid',
    overdue: 'Overdue',
  },
  fr: {
    unpaid: 'Impaye',
    partial: 'Paiement partiel',
    partial_paid: 'Paiement partiel',
    paid: 'Réglé',
    overdue: 'En retard',
  },
} as const;

type LookupData = {
  suppliers: Array<{ id: string; fullName: string; companyName: string | null }>;
  categories: Array<{ id: string; name: string; nameEn: string | null; nameFr: string | null }>;
};

type SessionPayload = {
  success?: boolean;
  user?: {
    featureFlags?: {
      exports?: boolean;
    };
  };
};

type AccountingExportsPageProps = {
  sessionEndpoint: string;
  lookupsEndpoint: string;
  downloadBasePath: string;
};

function extractFileName(disposition: string | null, fallback: string) {
  if (!disposition) return fallback;
  const match = disposition.match(/filename="?([^\"]+)"?/i);
  return match?.[1] || fallback;
}

const copy = {
  en: {
    title: 'Exports',
    subtitle: 'Download accounting rows, VAT summaries, and a general ledger using the same company filters as the dashboard.',
    type: 'Dataset scope',
    status: 'Status',
    category: 'Category',
    all: 'All',
    purchase: 'Purchase only',
    sale: 'Sales only',
    accountingRows: 'Accounting rows',
    accountingRowsHelp: 'Detailed purchase and sales rows with counterparty, reference, category, and VAT amounts.',
    vatSummary: 'VAT summary',
    vatSummaryHelp: 'Collected VAT, deductible VAT and balance for the selected period, broken down by rate (17, 14, 8, 3, 0 %).',
    pdf: 'PDF',
    fileVat: 'File in Documents › VAT',
    filing: 'Filing…',
    filed: 'Filed in {path}.',
    openDocuments: 'Open',
    generalLedger: 'General ledger',
    generalLedgerHelp: 'Journal-style debit and credit rows built from purchase and sales documents.',
    csv: 'CSV',
    xlsx: 'XLSX',
    accountingRowsTone: 'Operational rows',
    vatSummaryTone: 'Tax summary',
    generalLedgerTone: 'Ledger pack',
    preparing: 'Preparing...',
  },
  fr: {
    title: 'Exports',
    subtitle: 'Téléchargez les écritures comptables, le résumé TVA et le grand livre avec les mêmes filtres que le tableau.',
    type: 'Périmètre',
    status: 'Statut',
    category: 'Catégorie',
    all: 'Tous',
    purchase: 'Achats seulement',
    sale: 'Ventes seulement',
    accountingRows: 'Écritures comptables',
    accountingRowsHelp: 'Lignes détaillées achats et ventes avec tiers, référence, catégorie et TVA.',
    vatSummary: 'Résumé TVA',
    vatSummaryHelp: 'TVA collectée, TVA déductible et solde pour la période choisie, ventilés par taux (17, 14, 8, 3, 0 %).',
    pdf: 'PDF',
    fileVat: 'Classer dans Documents › TVA',
    filing: 'Classement…',
    filed: 'Classé dans {path}.',
    openDocuments: 'Ouvrir',
    generalLedger: 'Grand livre',
    generalLedgerHelp: 'Lignes débit et crédit de style journal à partir des achats et ventes.',
    csv: 'CSV',
    xlsx: 'XLSX',
    accountingRowsTone: 'Lignes opérationnelles',
    vatSummaryTone: 'Synthèse TVA',
    generalLedgerTone: 'Pack grand livre',
    preparing: 'Préparation...',
  },
} as const;

const EXPORT_CARD_TONES = {
  'accounting-rows': {
    card: 'border-sky-200/80 bg-sky-50/70 dark:border-sky-950/50 dark:bg-sky-950/20',
    icon: 'bg-white/80 text-sky-700 dark:bg-slate-950/60 dark:text-sky-300',
    button: 'border-sky-200 bg-sky-50 text-sky-700 hover:bg-sky-100 dark:border-sky-900/60 dark:bg-sky-950/30 dark:text-sky-300 dark:hover:bg-sky-950/50',
  },
  'vat-summary': {
    card: 'border-emerald-200/80 bg-emerald-50/70 dark:border-emerald-950/50 dark:bg-emerald-950/20',
    icon: 'bg-white/80 text-emerald-700 dark:bg-slate-950/60 dark:text-emerald-300',
    button: 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-300 dark:hover:bg-emerald-950/50',
  },
  'general-ledger': {
    card: 'border-amber-200/80 bg-amber-50/70 dark:border-amber-950/50 dark:bg-amber-950/20',
    icon: 'bg-white/80 text-amber-700 dark:bg-slate-950/60 dark:text-amber-300',
    button: 'border-amber-200 bg-amber-50 text-amber-700 hover:bg-amber-100 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-300 dark:hover:bg-amber-950/50',
  },
} as const;

export function AccountingExportsPage({ sessionEndpoint, lookupsEndpoint, downloadBasePath }: AccountingExportsPageProps) {
  const { locale } = useLocale();
  const t = copy[locale];

  const [period, setPeriod] = useState<FinancialPeriodSelection>(getDefaultExportFinancialPeriodSelection());
  const [scope, setScope] = useState<'all' | 'purchase' | 'sale'>('all');
  const [status, setStatus] = useState('all');
  const [categoryId, setCategoryId] = useState('all');
  const [exportsEnabled, setExportsEnabled] = useState<boolean | null>(null);
  const [lookups, setLookups] = useState<LookupData>({ suppliers: [], categories: [] });
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [downloadingKey, setDownloadingKey] = useState<string | null>(null);
  const availableStatuses = STATUS_OPTIONS[scope];
  const availableStatusValues: readonly string[] = availableStatuses;

  useEffect(() => {
    if (status !== 'all' && !availableStatusValues.includes(status)) {
      setStatus('all');
    }
  }, [availableStatusValues, status]);

  useEffect(() => {
    const controller = new AbortController();

    async function loadSession() {
      try {
        const response = await fetch(sessionEndpoint, { cache: 'no-store', signal: controller.signal });
        const payload = (await response.json().catch(() => null)) as SessionPayload | null;
        if (!response.ok || !payload?.success) {
          setExportsEnabled(false);
          return;
        }

        setExportsEnabled(payload.user?.featureFlags?.exports !== false);
      } catch {
        if (!controller.signal.aborted) {
          setExportsEnabled(false);
        }
      }
    }

    void loadSession();
    return () => controller.abort();
  }, [sessionEndpoint]);

  useEffect(() => {
    if (exportsEnabled !== true) {
      return;
    }

    const controller = new AbortController();

    async function loadLookups() {
      setLookupError(null);
      try {
        const response = await fetch(lookupsEndpoint, { cache: 'no-store', signal: controller.signal });
        const payload = (await response.json().catch(() => null)) as { success?: boolean; data?: LookupData; message?: string } | null;
        if (!response.ok || !payload?.success || !payload.data) {
          throw new Error(localizeServerMessage(payload?.message || 'Failed to load export lookups'));
        }
        setLookups(payload.data);
      } catch (error) {
        if (!controller.signal.aborted) {
          setLookupError(error instanceof Error ? error.message : 'Failed to load export lookups');
        }
      }
    }

    void loadLookups();
    return () => controller.abort();
  }, [exportsEnabled, lookupsEndpoint]);

  function exportParams(format: 'csv' | 'xlsx' | 'pdf') {
    const params = buildFinancialPeriodSearchParams(period);
    params.set('format', format);
    params.set('type', scope);
    params.set('locale', locale);
    if (status !== 'all') params.set('status', status);
    if (categoryId !== 'all' && scope !== 'sale') params.set('categoryId', categoryId);
    return params;
  }

  // Client spec 21 Dec 2026 §4.3: « Classer dans Documents › TVA » (company app only, not the accountant portal).
  const canFileVat = downloadBasePath === '/api/exports';
  async function handleFileVat() {
    setDownloadingKey('vat-summary-file');
    try {
      const response = await fetch(`/api/exports/vat-summary/file?${exportParams('pdf').toString()}`, { method: 'POST' });
      const payload = (await response.json().catch(() => null)) as { message?: string; item?: { categoryLabel: string } } | null;
      if (!response.ok || !payload?.item) throw new Error(localizeServerMessage(payload?.message || 'Export failed'));
      toast.success(t.filed.replace('{path}', payload.item.categoryLabel), { action: { label: t.openDocuments, onClick: () => window.location.assign('/documents') } });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Export failed');
    } finally {
      setDownloadingKey(null);
    }
  }

  async function handleDownload(dataset: 'accounting-rows' | 'vat-summary' | 'general-ledger', format: 'csv' | 'xlsx' | 'pdf') {
    const key = `${dataset}-${format}`;
    setDownloadingKey(key);

    try {
      const params = buildFinancialPeriodSearchParams(period);
      params.set('format', format);
      params.set('type', scope);
      params.set('locale', locale);
      if (status !== 'all') params.set('status', status);
      if (categoryId !== 'all' && scope !== 'sale') params.set('categoryId', categoryId);

      const response = await fetch(`${downloadBasePath}/${dataset}?${params.toString()}`);
      if (!response.ok) {
        const payload = (await response.json().catch(() => null)) as { message?: string } | null;
        throw new Error(localizeServerMessage(payload?.message || 'Export failed'));
      }

      const blob = await response.blob();
      const url = window.URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = extractFileName(response.headers.get('Content-Disposition'), `${dataset}.${format}`);
      document.body.append(anchor);
      anchor.click();
      anchor.remove();
      window.URL.revokeObjectURL(url);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Export failed');
    } finally {
      setDownloadingKey(null);
    }
  }

  if (exportsEnabled === false) {
    return <EmptyState message={locale === 'fr' ? 'Les exports sont désactivés pour cette entreprise.' : 'Exports are disabled for this company.'} />;
  }

  return (
    <div className="space-y-6">
      {/* Test report v3 (section 7): the same title block as the other pages. */}
      <div data-testid="exports-page-header">
        <h1 className="font-heading text-2xl font-bold tracking-tight">{t.title}</h1>
        <p className="mt-0.5 text-sm text-muted-foreground">{t.subtitle}</p>
      </div>
      <Card className="border-border/70 bg-white/90 py-0 shadow-sm dark:bg-card">
        <CardContent className="space-y-4 pt-4 pb-4 xl:pb-5">
          <FinancialPeriodSelector value={period} onChange={setPeriod} />
          <div className="grid gap-3 md:grid-cols-3">
            <div className="space-y-1.5">
              <Label>{t.type}</Label>
              <Select value={scope} onValueChange={(value) => setScope(value as 'all' | 'purchase' | 'sale')}>
                <SelectTrigger><SelectValue placeholder={t.type} /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">{t.all}</SelectItem>
                  <SelectItem value="purchase">{t.purchase}</SelectItem>
                  <SelectItem value="sale">{t.sale}</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>{t.status}</Label>
              <Select value={status} onValueChange={setStatus}>
                <SelectTrigger><SelectValue placeholder={t.status} /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">{t.all}</SelectItem>
                  {availableStatuses.map((value) => (
                    <SelectItem key={value} value={value}>{STATUS_LABELS[locale][value]}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>{t.category}</Label>
              <Select value={categoryId} onValueChange={setCategoryId} disabled={scope === 'sale'}>
                <SelectTrigger><SelectValue placeholder={t.category} /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">{t.all}</SelectItem>
                  {lookups.categories.map((category) => (
                    <SelectItem key={category.id} value={category.id}>{locale === 'fr' ? category.nameFr || category.name : category.nameEn || category.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
        </CardContent>
      </Card>

      {lookupError ? <ErrorMessage message={lookupError} /> : null}

      <div className="grid gap-4 xl:grid-cols-3">
        {[
          { id: 'accounting-rows', title: t.accountingRows, description: t.accountingRowsHelp, eyebrow: t.accountingRowsTone, icon: FileTextIcon },
          { id: 'vat-summary', title: t.vatSummary, description: t.vatSummaryHelp, eyebrow: t.vatSummaryTone, icon: DownloadIcon },
          { id: 'general-ledger', title: t.generalLedger, description: t.generalLedgerHelp, eyebrow: t.generalLedgerTone, icon: FileSpreadsheetIcon },
        ].map((item) => {
          const Icon = item.icon;
          const tone = EXPORT_CARD_TONES[item.id as keyof typeof EXPORT_CARD_TONES];
          return (
            <Card key={item.id} className={cn('rounded-[24px] shadow-sm', tone.card)}>
              <CardHeader>
                <div className="space-y-3">
                  <span className="inline-flex w-fit items-center rounded-full border border-white/70 bg-white/75 px-2.5 py-1 text-[11px] font-medium text-slate-600 dark:border-slate-800/70 dark:bg-slate-950/60 dark:text-slate-300">
                    {item.eyebrow}
                  </span>
                  <CardTitle className="flex items-center gap-2 text-base">
                    <span className={cn('rounded-2xl p-2 shadow-sm', tone.icon)}>
                      <Icon className="size-5" />
                    </span>
                    {item.title}
                  </CardTitle>
                </div>
                <CardDescription>{item.description}</CardDescription>
              </CardHeader>
              <CardContent className="flex flex-wrap gap-3">
                <Button
                  type="button"
                  variant="outline"
                  className={cn('shadow-sm', tone.button)}
                  onClick={() => void handleDownload(item.id as 'accounting-rows' | 'vat-summary' | 'general-ledger', 'csv')}
                  disabled={downloadingKey !== null}
                >
                  {downloadingKey === `${item.id}-csv` ? <Loader2 className="size-4 animate-spin" /> : <FileTextIcon className="size-4" />}
                  {downloadingKey === `${item.id}-csv` ? t.preparing : t.csv}
                </Button>
                <Button
                  type="button"
                  className="shadow-sm"
                  onClick={() => void handleDownload(item.id as 'accounting-rows' | 'vat-summary' | 'general-ledger', 'xlsx')}
                  disabled={downloadingKey !== null}
                >
                  {downloadingKey === `${item.id}-xlsx` ? <Loader2 className="size-4 animate-spin" /> : <FileSpreadsheetIcon className="size-4" />}
                  {downloadingKey === `${item.id}-xlsx` ? t.preparing : t.xlsx}
                </Button>
                {item.id === 'vat-summary' ? (
                  <Button
                    type="button"
                    variant="outline"
                    className={cn('shadow-sm', tone.button)}
                    onClick={() => void handleDownload('vat-summary', 'pdf')}
                    disabled={downloadingKey !== null}
                    data-testid="vat-summary-pdf"
                  >
                    {downloadingKey === 'vat-summary-pdf' ? <Loader2 className="size-4 animate-spin" /> : <FileTextIcon className="size-4" />}
                    {downloadingKey === 'vat-summary-pdf' ? t.preparing : t.pdf}
                  </Button>
                ) : null}
              </CardContent>
              {item.id === 'vat-summary' && canFileVat ? (
                <CardContent className="pt-0">
                  <Button
                    type="button"
                    variant="outline"
                    className={cn('w-full shadow-sm sm:w-auto', tone.button)}
                    onClick={() => void handleFileVat()}
                    disabled={downloadingKey !== null}
                    data-testid="vat-summary-file"
                  >
                    {downloadingKey === 'vat-summary-file' ? <Loader2 className="size-4 animate-spin" /> : <FolderInputIcon className="size-4" />}
                    {downloadingKey === 'vat-summary-file' ? t.filing : t.fileVat}
                  </Button>
                </CardContent>
              ) : null}
            </Card>
          );
        })}
      </div>
    </div>
  );
}