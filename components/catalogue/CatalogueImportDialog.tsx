'use client';

import { useMemo, useRef, useState } from 'react';

import { AlertTriangleIcon, CheckCircle2Icon, DownloadIcon, Loader2Icon, UploadCloudIcon } from 'lucide-react';

import { useLocale } from '@/components/providers/locale-provider';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { FileDropZone } from '@/components/ui/file-drop-zone';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import {
  CATALOGUE_IMPORT_FIELDS,
  catalogueRowValues,
  guessCatalogueImportMapping,
  isCatalogueHeader,
  normalizeCatalogueImportRow,
  setCatalogueMappingField,
  type CatalogueImportField,
  type CatalogueImportMapping,
  type CatalogueImportPayload,
  type CatalogueImportTable,
  type CatalogueRowIssueCode,
} from '@/lib/catalogue/import';
import {
  buildRejectedRowsCsv,
  CLIENT_IMPORT_MAX_BYTES,
  CLIENT_IMPORT_MAX_ROWS,
  ClientImportFileError,
  parseClientImportFile,
  type ClientImportFileErrorCode,
} from '@/lib/clients/import';
import { localizeServerMessage } from '@/lib/i18n/client-locale';

type Issue = { field: string; message: string; code?: string };
type Duplicate = { source: 'existing' | 'file'; name: string; row?: number };
type RowStatus = 'ready' | 'created' | 'duplicate' | 'exists' | 'invalid' | 'error';
type RowResult = { row: number; status: RowStatus; errors?: Issue[]; duplicate?: Duplicate; id?: string };
type ImportAnswer = { success: boolean; message?: string; data?: { rows: RowResult[]; summary: { created: number; ready: number; skipped: number; errors: number } } };

type PreparedRow = { row: number; cells: string[]; payload: CatalogueImportPayload; issues: Array<{ field: CatalogueImportField; code: CatalogueRowIssueCode }> };
type Step = 'upload' | 'mapping' | 'preview' | 'done';

const NONE = '__none';

const TEXT = {
  en: {
    title: 'Import products and services',
    stepUpload: 'Choose an Excel (.xlsx) or CSV file. The first row must hold the column names.',
    stepMapping: 'Check which field each column fills. Columns set to « Ignore » are not imported.',
    stepPreview: 'Check the rows before importing. Rows with an error are not imported; duplicates are skipped unless you tick them.',
    stepDone: 'Import finished.',
    dropHere: 'Drop the file here or',
    chooseFile: 'choose a file',
    fileHint: `.xlsx or .csv (";" or "," separator), up to ${CLIENT_IMPORT_MAX_ROWS.toLocaleString('en')} rows. A catalogue export imports as is.`,
    reading: 'Reading the file…',
    fileErrors: {
      unsupported: 'Only .xlsx and .csv files can be imported.',
      tooLarge: `The file is too large (${Math.round(CLIENT_IMPORT_MAX_BYTES / 1024 / 1024)} MB max).`,
      empty: 'The file holds no product row.',
      tooManyRows: `The file has more than ${CLIENT_IMPORT_MAX_ROWS.toLocaleString('en')} rows: split it into several files.`,
      unreadable: 'The file could not be read.',
    } satisfies Record<ClientImportFileErrorCode, string>,
    column: 'Column in the file',
    example: 'Example',
    field: 'Catalogue field',
    ignore: 'Ignore',
    needName: 'Map a name column and a price column (excl. or incl. VAT).',
    defaultVat: (rate: string) => `Rows without a VAT rate take ${rate} %; rows without a type are products.`,
    rowsFound: (count: number, file: string) => `${count} row${count === 1 ? '' : 's'} in ${file}`,
    back: 'Back',
    check: 'Check the rows',
    checking: 'Checking…',
    importCol: 'Import',
    lineCol: 'Line',
    nameCol: 'Name',
    typeCol: 'Type',
    unitCol: 'Unit',
    priceCol: 'Price excl. VAT',
    vatCol: 'VAT',
    statusCol: 'Status',
    product: 'Product',
    service: 'Service',
    ready: 'Ready',
    invalid: 'Error',
    duplicate: 'Duplicate',
    exists: 'Already imported',
    created: 'Created',
    error: 'Error',
    skippedByUser: 'Skipped',
    dupExisting: (name: string) => `Same name as the catalogue item « ${name} »`,
    dupFile: (row: number) => `Same name as line ${row} of the file`,
    onlyProblems: 'Show only rows to check',
    previewCounts: (ready: number, duplicates: number, errors: number) => `${ready} ready · ${duplicates} duplicate(s) · ${errors} with errors`,
    importN: (count: number) => `Import ${count} item${count === 1 ? '' : 's'}`,
    importing: 'Importing…',
    created_: 'Created',
    skipped_: 'Skipped',
    errors_: 'Errors',
    download: 'Download the rejected rows',
    close: 'Close',
    failed: 'The import failed. Try again.',
    running: 'An import is already running for your company. Wait for it to finish.',
    codes: {
      unknownType: 'unknown type (use Product or Service)',
      invalidPrice: 'unreadable amount',
      missingPrice: 'no price',
      invalidVatRate: 'unreadable VAT rate (0 to 100)',
      invalidCostPrice: 'unreadable amount',
      customFields: 'a required custom field cannot be filled from a file',
      failed: 'the row could not be created',
    } as Record<string, string>,
    csvLine: 'Line',
    csvReason: 'Reason',
    fields: {
      name: 'Name',
      reference: 'Reference (added to the description)',
      type: 'Type (product / service)',
      description: 'Description',
      unit: 'Unit',
      priceExcludingTax: 'Unit price excl. VAT',
      priceIncludingTax: 'Unit price incl. VAT',
      vatRate: 'VAT rate',
      costPriceExcludingTax: 'Cost price excl. VAT',
    } satisfies Record<CatalogueImportField, string>,
  },
  fr: {
    title: 'Importer des produits et services',
    stepUpload: 'Choisissez un fichier Excel (.xlsx) ou CSV. La première ligne doit contenir les noms des colonnes.',
    stepMapping: 'Vérifiez le champ rempli par chaque colonne. Les colonnes « Ignorer » ne sont pas importées.',
    stepPreview: 'Vérifiez les lignes avant l’import. Les lignes en erreur ne sont pas importées ; les doublons sont ignorés sauf si vous les cochez.',
    stepDone: 'Import terminé.',
    dropHere: 'Déposez le fichier ici ou',
    chooseFile: 'choisissez un fichier',
    fileHint: `.xlsx ou .csv (séparateur « ; » ou « , »), ${CLIENT_IMPORT_MAX_ROWS.toLocaleString('fr')} lignes au maximum. Un export du catalogue s’importe tel quel.`,
    reading: 'Lecture du fichier…',
    fileErrors: {
      unsupported: 'Seuls les fichiers .xlsx et .csv peuvent être importés.',
      tooLarge: `Le fichier est trop volumineux (${Math.round(CLIENT_IMPORT_MAX_BYTES / 1024 / 1024)} Mo maximum).`,
      empty: 'Le fichier ne contient aucune ligne de produit.',
      tooManyRows: `Le fichier dépasse ${CLIENT_IMPORT_MAX_ROWS.toLocaleString('fr')} lignes : découpez-le en plusieurs fichiers.`,
      unreadable: 'Le fichier n’a pas pu être lu.',
    } satisfies Record<ClientImportFileErrorCode, string>,
    column: 'Colonne du fichier',
    example: 'Exemple',
    field: 'Champ du catalogue',
    ignore: 'Ignorer',
    needName: 'Associez une colonne « Nom » et une colonne de prix (HT ou TTC).',
    defaultVat: (rate: string) => `Les lignes sans taux de TVA prennent ${rate} % ; les lignes sans type sont des produits.`,
    rowsFound: (count: number, file: string) => `${count} ligne${count > 1 ? 's' : ''} dans ${file}`,
    back: 'Retour',
    check: 'Vérifier les lignes',
    checking: 'Vérification…',
    importCol: 'Importer',
    lineCol: 'Ligne',
    nameCol: 'Nom',
    typeCol: 'Type',
    unitCol: 'Unité',
    priceCol: 'Prix HT',
    vatCol: 'TVA',
    statusCol: 'Statut',
    product: 'Produit',
    service: 'Service',
    ready: 'Prête',
    invalid: 'Erreur',
    duplicate: 'Doublon',
    exists: 'Déjà importée',
    created: 'Créée',
    error: 'Erreur',
    skippedByUser: 'Ignorée',
    dupExisting: (name: string) => `Même nom que l’élément « ${name} » du catalogue`,
    dupFile: (row: number) => `Même nom que la ligne ${row} du fichier`,
    onlyProblems: 'Afficher seulement les lignes à vérifier',
    previewCounts: (ready: number, duplicates: number, errors: number) => `${ready} prête(s) · ${duplicates} doublon(s) · ${errors} en erreur`,
    importN: (count: number) => `Importer ${count} élément${count > 1 ? 's' : ''}`,
    importing: 'Import en cours…',
    created_: 'Créés',
    skipped_: 'Ignorés',
    errors_: 'Erreurs',
    download: 'Télécharger les lignes rejetées',
    close: 'Fermer',
    failed: 'L’import a échoué. Réessayez.',
    running: 'Un import est déjà en cours pour votre entreprise. Attendez qu’il se termine.',
    codes: {
      unknownType: 'type inconnu (Produit ou Service)',
      invalidPrice: 'montant illisible',
      missingPrice: 'aucun prix',
      invalidVatRate: 'taux de TVA illisible (0 à 100)',
      invalidCostPrice: 'montant illisible',
      customFields: 'un champ personnalisé obligatoire ne peut pas venir d’un fichier',
      failed: 'la ligne n’a pas pu être créée',
    } as Record<string, string>,
    csvLine: 'Ligne',
    csvReason: 'Motif',
    fields: {
      name: 'Nom',
      reference: 'Référence (ajoutée à la description)',
      type: 'Type (produit / service)',
      description: 'Description',
      unit: 'Unité',
      priceExcludingTax: 'Prix unitaire HT',
      priceIncludingTax: 'Prix unitaire TTC',
      vatRate: 'Taux de TVA',
      costPriceExcludingTax: 'Prix d’achat HT',
    } satisfies Record<CatalogueImportField, string>,
  },
};

/** Payload path of a server issue → the import field it comes from. */
const PATH_FIELDS: Record<string, CatalogueImportField> = {
  name: 'name',
  type: 'type',
  description: 'description',
  unit: 'unit',
  priceExcludingTax: 'priceExcludingTax',
  priceIncludingTax: 'priceIncludingTax',
  vatRate: 'vatRate',
  costPriceExcludingTax: 'costPriceExcludingTax',
};

function downloadText(fileName: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function postImport(body: unknown): Promise<{ ok: true; data: NonNullable<ImportAnswer['data']> } | { ok: false; status: number; message?: string }> {
  try {
    const response = await fetch('/api/catalogue/import', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const json = (await response.json().catch(() => ({}))) as ImportAnswer;
    if (!response.ok || !json.success || !json.data) return { ok: false, status: response.status, message: json.message };
    return { ok: true, data: json.data };
  } catch {
    return { ok: false, status: 0 };
  }
}

/**
 * Client report 17 Dec 2026 (F1): « Importer » on the catalogue page. File → column mapping → preview (server check,
 * duplicates) → import → summary with the rejected rows as a CSV. Same steps as the contact import.
 */
export function CatalogueImportDialog({
  open,
  onOpenChange,
  defaultVatRate,
  onImported,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The company's default VAT rate, for rows without one (as in the product form). */
  defaultVatRate: number;
  onImported: () => void | Promise<void>;
}) {
  const { locale } = useLocale();
  const lang = locale === 'fr' ? 'fr' : 'en';
  const t = TEXT[lang];
  const fileRef = useRef<HTMLInputElement>(null);
  const money = useMemo(() => new Intl.NumberFormat(lang === 'fr' ? 'fr-FR' : 'en-GB', { style: 'currency', currency: 'EUR' }), [lang]);
  const percent = useMemo(() => new Intl.NumberFormat(lang === 'fr' ? 'fr-FR' : 'en-GB', { maximumFractionDigits: 2 }), [lang]);

  const [step, setStep] = useState<Step>('upload');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fileName, setFileName] = useState('');
  const [table, setTable] = useState<CatalogueImportTable | null>(null);
  const [mapping, setMapping] = useState<CatalogueImportMapping>([]);
  const [prepared, setPrepared] = useState<PreparedRow[]>([]);
  const [checks, setChecks] = useState<Map<number, RowResult>>(new Map());
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [onlyProblems, setOnlyProblems] = useState(false);
  const [outcome, setOutcome] = useState<{ results: Map<number, RowResult>; created: number; skipped: number; errors: number } | null>(null);

  function reset() {
    setStep('upload');
    setBusy(false);
    setError(null);
    setFileName('');
    setTable(null);
    setMapping([]);
    setPrepared([]);
    setChecks(new Map());
    setSelected(new Set());
    setOnlyProblems(false);
    setOutcome(null);
  }

  function close(next: boolean) {
    if (busy) return;
    if (!next) {
      if (outcome && outcome.created > 0) void onImported();
      reset();
    }
    onOpenChange(next);
  }

  async function readFile(file: File | null) {
    if (!file) return;
    setError(null);
    if (file.size > CLIENT_IMPORT_MAX_BYTES) {
      setError(t.fileErrors.tooLarge);
      return;
    }
    setBusy(true);
    try {
      const parsed = await parseClientImportFile(new Uint8Array(await file.arrayBuffer()), file.name, isCatalogueHeader);
      setFileName(file.name);
      setTable(parsed);
      setMapping(guessCatalogueImportMapping(parsed.headers));
      setStep('mapping');
    } catch (err) {
      setError(err instanceof ClientImportFileError ? t.fileErrors[err.code] : t.fileErrors.unreadable);
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  }

  const canCheck = mapping.includes('name') && (mapping.includes('priceExcludingTax') || mapping.includes('priceIncludingTax'));

  async function check() {
    if (!table) return;
    const rows: PreparedRow[] = table.rows.map((row) => {
      const { payload, issues } = normalizeCatalogueImportRow(catalogueRowValues(row.cells, mapping), { defaultVatRate, locale: lang });
      return { row: row.row, cells: row.cells, payload, issues };
    });
    setBusy(true);
    setError(null);
    const answer = await postImport({ dryRun: true, fileName, rows: rows.map((row) => ({ row: row.row, issues: row.issues, data: row.payload })) });
    setBusy(false);
    if (!answer.ok) {
      setError(answer.message ? localizeServerMessage(answer.message, t.failed) : t.failed);
      return;
    }
    const results = new Map(answer.data.rows.map((result) => [result.row, result]));
    setPrepared(rows);
    setChecks(results);
    setSelected(new Set(rows.filter((row) => results.get(row.row)?.status === 'ready').map((row) => row.row)));
    setStep('preview');
  }

  async function runImport() {
    const rows = prepared.filter((row) => selected.has(row.row));
    if (rows.length === 0) return;
    setBusy(true);
    setError(null);
    const answer = await postImport({
      dryRun: false,
      fileName,
      rows: rows.map((row) => ({ row: row.row, allowDuplicate: checks.get(row.row)?.status === 'duplicate', issues: row.issues, data: row.payload })),
    });
    setBusy(false);
    if (!answer.ok) {
      setError(answer.status === 409 ? t.running : answer.message ? localizeServerMessage(answer.message, t.failed) : t.failed);
      return;
    }
    const results = new Map(answer.data.rows.map((result) => [result.row, result]));
    const created = answer.data.summary.created;
    const errors = answer.data.summary.errors + prepared.filter((row) => !selected.has(row.row) && isError(checks.get(row.row))).length;
    setOutcome({ results, created, errors, skipped: prepared.length - created - errors });
    setStep('done');
  }

  function isError(result: RowResult | undefined) {
    return result?.status === 'invalid' || result?.status === 'error';
  }

  function issueText(issue: Issue): string {
    const field = PATH_FIELDS[issue.field];
    const label = field ? t.fields[field] : null;
    const message = (issue.code && t.codes[issue.code]) || localizeServerMessage(issue.message);
    return label ? `${label} : ${message}` : message;
  }

  function reasonOf(result: RowResult | undefined, skippedByUser: boolean): string {
    if (!result) return '';
    if (result.errors?.length) return result.errors.map(issueText).join(' ; ');
    if (result.duplicate) return result.duplicate.source === 'existing' ? t.dupExisting(result.duplicate.name) : t.dupFile(result.duplicate.row ?? 0);
    if (result.status === 'exists') return t.exists;
    return skippedByUser ? t.skippedByUser : '';
  }

  function downloadRejected() {
    if (!table || !outcome) return;
    const rows = prepared
      .filter((row) => outcome.results.get(row.row)?.status !== 'created')
      .map((row) => {
        const done = outcome.results.get(row.row);
        const result = done ?? checks.get(row.row);
        const statusLabel = done ? t[done.status] : isError(result) ? t.invalid : t.skippedByUser;
        const reason = reasonOf(result, !done);
        return { row: row.row, cells: row.cells, reason: reason && reason !== statusLabel ? `${statusLabel} : ${reason}` : statusLabel };
      });
    const base = fileName.replace(/\.[^.]+$/, '') || 'catalogue';
    downloadText(`${base}-${lang === 'fr' ? 'rejets' : 'rejected'}.csv`, buildRejectedRowsCsv({ headers: table.headers, lineLabel: t.csvLine, reasonLabel: t.csvReason, rows }));
  }

  const counts = useMemo(() => {
    let ready = 0;
    let duplicates = 0;
    let errors = 0;
    for (const result of checks.values()) {
      if (result.status === 'ready') ready += 1;
      else if (result.status === 'duplicate') duplicates += 1;
      else errors += 1;
    }
    return { ready, duplicates, errors };
  }, [checks]);

  const shownRows = onlyProblems ? prepared.filter((row) => checks.get(row.row)?.status !== 'ready') : prepared;
  const rejectedCount = outcome ? prepared.filter((row) => outcome.results.get(row.row)?.status !== 'created').length : 0;
  const description = { upload: t.stepUpload, mapping: t.stepMapping, preview: t.stepPreview, done: t.stepDone }[step];
  const wide = step === 'mapping' || step === 'preview';

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className={wide ? 'sm:max-w-4xl' : 'sm:max-w-lg'} data-testid="catalogue-import-dialog">
        <DialogHeader>
          <DialogTitle>{t.title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>

        {step === 'upload' ? (
          <FileDropZone onFiles={(files) => void readFile(files?.[0] ?? null)} onPick={() => fileRef.current?.click()} disabled={busy} className="p-6 text-center text-sm">
            <UploadCloudIcon className="mx-auto mb-2 size-8 text-muted-foreground" aria-hidden />
            {busy ? (
              <p className="flex items-center justify-center gap-2">
                <Loader2Icon className="size-4 animate-spin" aria-hidden />
                {t.reading}
              </p>
            ) : (
              <p>
                {t.dropHere}{' '}
                <Button type="button" variant="link" className="h-auto p-0" onClick={() => fileRef.current?.click()}>
                  {t.chooseFile}
                </Button>
              </p>
            )}
            <p className="mt-2 text-xs text-muted-foreground">{t.fileHint}</p>
            <input
              ref={fileRef}
              type="file"
              className="sr-only"
              accept=".csv,.xlsx,.xls,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              aria-label={t.chooseFile}
              onChange={(event) => void readFile(event.target.files?.[0] ?? null)}
              data-testid="catalogue-import-file"
            />
          </FileDropZone>
        ) : null}

        {step === 'mapping' && table ? (
          <div className="space-y-3">
            <p className="text-sm text-muted-foreground">{t.rowsFound(table.rows.length, fileName)}</p>
            <div className="max-h-[50vh] overflow-auto rounded-lg border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t.column}</TableHead>
                    <TableHead>{t.example}</TableHead>
                    <TableHead className="w-64">{t.field}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {table.headers.map((header, column) => {
                    const sample = table.rows.find((row) => row.cells[column]?.trim())?.cells[column] ?? '';
                    return (
                      <TableRow key={column}>
                        <TableCell className="font-medium">{header || `#${column + 1}`}</TableCell>
                        <TableCell className="max-w-56 truncate text-muted-foreground" title={sample}>{sample}</TableCell>
                        <TableCell>
                          <Select
                            value={mapping[column] ?? NONE}
                            onValueChange={(value) => setMapping((current) => setCatalogueMappingField(current, column, value === NONE ? null : (value as CatalogueImportField)))}
                          >
                            <SelectTrigger className="w-full" aria-label={`${t.field} — ${header}`}>
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value={NONE}>{t.ignore}</SelectItem>
                              {CATALOGUE_IMPORT_FIELDS.map((field) => (
                                <SelectItem key={field} value={field}>
                                  {t.fields[field]}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
            <p className="text-xs text-muted-foreground">{t.defaultVat(percent.format(defaultVatRate))}</p>
            {!canCheck ? (
              <p className="flex items-center gap-2 text-sm text-amber-700 dark:text-amber-300" role="status">
                <AlertTriangleIcon className="size-4" aria-hidden />
                {t.needName}
              </p>
            ) : null}
          </div>
        ) : null}

        {step === 'preview' ? (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm font-medium" data-testid="catalogue-import-counts">{t.previewCounts(counts.ready, counts.duplicates, counts.errors)}</p>
              <label className="flex items-center gap-2 text-sm">
                <Checkbox checked={onlyProblems} onCheckedChange={(value) => setOnlyProblems(value === true)} />
                {t.onlyProblems}
              </label>
            </div>
            <div className="max-h-[50vh] overflow-auto rounded-lg border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-16">{t.importCol}</TableHead>
                    <TableHead className="w-14">{t.lineCol}</TableHead>
                    <TableHead>{t.nameCol}</TableHead>
                    <TableHead>{t.typeCol}</TableHead>
                    <TableHead>{t.unitCol}</TableHead>
                    <TableHead className="text-right">{t.priceCol}</TableHead>
                    <TableHead className="text-right">{t.vatCol}</TableHead>
                    <TableHead>{t.statusCol}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {shownRows.map((row) => {
                    const result = checks.get(row.row);
                    const invalid = isError(result);
                    const tone = invalid ? 'text-destructive' : result?.status === 'duplicate' ? 'text-amber-700 dark:text-amber-300' : 'text-emerald-700 dark:text-emerald-400';
                    return (
                      <TableRow key={row.row} data-status={result?.status}>
                        <TableCell>
                          <Checkbox
                            checked={selected.has(row.row)}
                            disabled={invalid}
                            aria-label={`${t.importCol} ${t.lineCol.toLowerCase()} ${row.row}`}
                            onCheckedChange={(value) =>
                              setSelected((current) => {
                                const next = new Set(current);
                                if (value === true) next.add(row.row);
                                else next.delete(row.row);
                                return next;
                              })
                            }
                          />
                        </TableCell>
                        <TableCell className="tabular-nums">{row.row}</TableCell>
                        <TableCell className="max-w-56 truncate font-medium" title={row.payload.name}>{row.payload.name ?? ''}</TableCell>
                        <TableCell>{row.issues.some((issue) => issue.field === 'type') ? '—' : row.payload.type === 'service' ? t.service : t.product}</TableCell>
                        <TableCell>{row.payload.unit ?? ''}</TableCell>
                        <TableCell className="text-right tabular-nums">{typeof row.payload.priceExcludingTax === 'number' ? money.format(row.payload.priceExcludingTax / 100) : ''}</TableCell>
                        <TableCell className="text-right tabular-nums">{percent.format(row.payload.vatRate)} %</TableCell>
                        <TableCell className={`text-xs ${tone}`}>
                          <span className="font-semibold">{result ? t[result.status] : ''}</span>
                          {result && result.status !== 'ready' ? <span className="block whitespace-normal">{reasonOf(result, false)}</span> : null}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          </div>
        ) : null}

        {step === 'done' && outcome ? (
          <div className="space-y-4" data-testid="catalogue-import-summary">
            <div className="grid grid-cols-3 gap-2 text-center">
              <div className="rounded-lg bg-emerald-50 p-3 dark:bg-emerald-950/30">
                <CheckCircle2Icon className="mx-auto mb-1 size-5 text-emerald-600" aria-hidden />
                <p className="text-2xl font-bold">{outcome.created}</p>
                <p className="text-xs text-muted-foreground">{t.created_}</p>
              </div>
              <div className="rounded-lg bg-amber-50 p-3 dark:bg-amber-950/30">
                <p className="text-2xl font-bold">{outcome.skipped}</p>
                <p className="text-xs text-muted-foreground">{t.skipped_}</p>
              </div>
              <div className="rounded-lg bg-red-50 p-3 dark:bg-red-950/30">
                <p className="text-2xl font-bold">{outcome.errors}</p>
                <p className="text-xs text-muted-foreground">{t.errors_}</p>
              </div>
            </div>
            {rejectedCount > 0 ? (
              <Button type="button" variant="outline" onClick={downloadRejected} data-testid="catalogue-import-download">
                <DownloadIcon aria-hidden />
                {t.download} ({rejectedCount})
              </Button>
            ) : null}
          </div>
        ) : null}

        {error ? (
          <p className="text-sm text-destructive" role="alert">
            {error}
          </p>
        ) : null}

        <DialogFooter>
          {step === 'mapping' ? (
            <>
              <Button type="button" variant="outline" onClick={reset} disabled={busy}>{t.back}</Button>
              <Button type="button" onClick={() => void check()} disabled={busy || !canCheck}>
                {busy ? <Loader2Icon className="animate-spin" aria-hidden /> : null}
                {busy ? t.checking : t.check}
              </Button>
            </>
          ) : null}
          {step === 'preview' ? (
            <>
              <Button type="button" variant="outline" onClick={() => setStep('mapping')} disabled={busy}>{t.back}</Button>
              <Button type="button" onClick={() => void runImport()} disabled={busy || selected.size === 0} data-testid="catalogue-import-submit">
                {busy ? <Loader2Icon className="animate-spin" aria-hidden /> : null}
                {busy ? t.importing : t.importN(selected.size)}
              </Button>
            </>
          ) : null}
          {step === 'done' ? (
            <Button type="button" onClick={() => close(false)}>{t.close}</Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
