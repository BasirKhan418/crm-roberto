'use client';

import { useRef, useState } from 'react';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { CopyIcon, DownloadIcon, PencilIcon, PlusIcon, UploadIcon } from 'lucide-react';
import { toast } from 'sonner';

import { useLocale } from '@/components/providers/locale-provider';
import {
  createAdminTemplate,
  duplicateAdminTemplate,
  importAdminTemplate,
  useAdminTemplateList,
  adminTemplateExportUrl,
  type AdminTemplateListItem,
} from '@/components/admin/templates/template-admin-api';
import { templateAdminMessages } from '@/components/admin/templates/template-admin-text';
import { TemplateKeyDialog, type KeyDialogValues } from '@/components/admin/templates/TemplateKeyDialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import EmptyState from '@/components/ui/EmptyState';
import ErrorMessage from '@/components/ui/ErrorMessage';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { resolveTranslatedText } from '@/lib/i18n/messages';
import { fillPlaceholders, parseTemplateFile, suggestDuplicateKey } from '@/lib/templates/template-editor';

type DialogState =
  | { kind: 'create' }
  | { kind: 'duplicate'; source: AdminTemplateListItem }
  | { kind: 'importKey'; template: Record<string, unknown>; key: string }
  | null;

const DUPLICATE_KEY_MESSAGE = 'templates.errors.duplicateKey';

/** M09/F5: Super Admin list of industry templates (edit, duplicate, export / import JSON, new). */
export default function AdminTemplatesPage() {
  const { locale } = useLocale();
  const t = templateAdminMessages[locale];
  const router = useRouter();
  const { items, error, isLoading, mutate } = useAdminTemplateList();
  const [dialog, setDialog] = useState<DialogState>(null);
  const [dialogNonce, setDialogNonce] = useState(0);
  const [importing, setImporting] = useState(false);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const openerRef = useRef<HTMLElement | null>(null);

  function openDialog(next: Exclude<DialogState, null>, opener: HTMLElement | null) {
    openerRef.current = opener;
    setDialogNonce((value) => value + 1);
    setDialog(next);
  }

  async function submitDialog(values: KeyDialogValues): Promise<string | null> {
    if (!dialog) return null;
    const result =
      dialog.kind === 'create'
        ? await createAdminTemplate({ key: values.key, name: values.name! })
        : dialog.kind === 'duplicate'
          ? await duplicateAdminTemplate(dialog.source.key, { key: values.key, ...(values.name ? { name: values.name } : {}) })
          : await importAdminTemplate(dialog.template, values.key);
    if (!result.ok) return result.errors?.[0]?.message ?? result.message;
    toast.success(dialog.kind === 'create' ? t.create.created : dialog.kind === 'duplicate' ? t.create.duplicated : t.list.imported);
    setDialog(null);
    await mutate();
    router.push(`/admin/templates/${result.data.item.key}`);
    return null;
  }

  async function importFile(file: File) {
    setImporting(true);
    const parsed = parseTemplateFile(await file.text());
    if (!parsed.ok) {
      setImporting(false);
      toast.error(t.list.importInvalid);
      return;
    }
    const result = await importAdminTemplate(parsed.template);
    setImporting(false);
    if (!result.ok) {
      if (result.status === 409 && result.message.endsWith(DUPLICATE_KEY_MESSAGE)) {
        openDialog({ kind: 'importKey', template: parsed.template, key: suggestDuplicateKey(parsed.key ?? 'template', items.map((item) => item.key)) }, fileRef.current);
        return;
      }
      toast.error(resolveTranslatedText(locale, result.errors?.[0]?.message ?? result.message, t.list.importFailed));
      return;
    }
    toast.success(t.list.imported);
    await mutate();
    router.push(`/admin/templates/${result.data.item.key}`);
  }

  const dialogProps =
    dialog?.kind === 'create'
      ? { mode: 'create' as const, title: t.create.title, description: t.create.description, initialKey: '', initialName: null, testId: 'template-create' }
      : dialog?.kind === 'duplicate'
        ? {
            mode: 'duplicate' as const,
            title: fillPlaceholders(t.create.duplicateTitle, { name: dialog.source.name[locale] || dialog.source.name.en }),
            description: t.create.duplicateDescription,
            initialKey: suggestDuplicateKey(dialog.source.key, items.map((item) => item.key)),
            initialName: { en: `${dialog.source.name.en} (copy)`, fr: `${dialog.source.name.fr} (copie)` },
            testId: 'template-duplicate-dialog',
          }
        : dialog?.kind === 'importKey'
          ? { mode: 'key' as const, title: t.list.importKeyTitle, description: t.list.importKeyDescription, initialKey: dialog.key, initialName: null, testId: 'template-import-key' }
          : null;

  return (
    <Card className="min-w-0" data-testid="admin-templates-page">
      <CardHeader className="gap-3 sm:flex sm:flex-row sm:items-start sm:justify-between">
        <div className="space-y-1">
          <CardTitle>
            <h1 className="text-xl font-semibold">{t.list.title}</h1>
          </CardTitle>
          <CardDescription>{t.list.description}</CardDescription>
        </div>
        <div className="flex flex-wrap gap-2">
          <input
            ref={fileRef}
            type="file"
            accept="application/json,.json"
            className="sr-only"
            tabIndex={-1}
            aria-hidden
            data-testid="template-import-file"
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = '';
              if (file) void importFile(file);
            }}
          />
          <Button type="button" variant="outline" className="min-h-11" data-testid="template-import" disabled={importing} onClick={() => fileRef.current?.click()}>
            <UploadIcon className="size-4" aria-hidden />
            {importing ? t.list.importing : t.list.import}
          </Button>
          <Button type="button" className="min-h-11" data-testid="template-new" onClick={(event) => openDialog({ kind: 'create' }, event.currentTarget)}>
            <PlusIcon className="size-4" aria-hidden />
            {t.list.newTemplate}
          </Button>
        </div>
      </CardHeader>
      <CardContent>
        {isLoading ? (
          <div className="space-y-2" role="status" aria-label={t.list.title}>
            <Skeleton className="h-12 w-full" />
            <Skeleton className="h-12 w-full" />
            <Skeleton className="h-12 w-full" />
          </div>
        ) : error ? (
          <div className="space-y-2">
            <ErrorMessage message={error.message || t.list.loadError} />
            <Button type="button" variant="outline" size="sm" onClick={() => void mutate()}>
              {t.list.retry}
            </Button>
          </div>
        ) : items.length === 0 ? (
          <EmptyState message={t.list.empty} actionLabel={t.list.newTemplate} onAction={() => openDialog({ kind: 'create' }, null)} />
        ) : (
          <>
            <div className="hidden md:block">
              <Table data-testid="admin-templates-table">
                <TableHeader>
                  <TableRow>
                    <TableHead>{t.list.name}</TableHead>
                    <TableHead>{t.list.key}</TableHead>
                    <TableHead>{t.list.version}</TableHead>
                    <TableHead>{t.list.status}</TableHead>
                    <TableHead>{t.list.companies}</TableHead>
                    <TableHead className="text-right">{t.list.actions}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {items.map((item) => (
                    <TableRow key={item.key} data-testid={`admin-template-row-${item.key}`}>
                      <TableCell>
                        <div className="font-medium">{item.name[locale] || item.name.en}</div>
                        <div className="text-xs text-muted-foreground">
                          {fillPlaceholders(t.list.itemsCount, { fields: item.counts.customFields, workflows: item.counts.workflows, terms: item.counts.terminology })}
                        </div>
                      </TableCell>
                      <TableCell className="font-mono text-xs">{item.key}</TableCell>
                      <TableCell>v{item.version}</TableCell>
                      <TableCell>
                        <Badge variant={item.isPublished ? 'default' : 'outline'}>{item.isPublished ? t.list.published : t.list.draft}</Badge>
                      </TableCell>
                      <TableCell>{item.companiesUsing}</TableCell>
                      <TableCell>
                        <RowActions item={item} locale={locale} onDuplicate={(opener) => openDialog({ kind: 'duplicate', source: item }, opener)} />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
            <ul className="space-y-3 md:hidden" data-testid="admin-templates-cards">
              {items.map((item) => (
                <li key={item.key} className="space-y-2 rounded-xl border border-border/60 p-3" data-testid={`admin-template-card-${item.key}`}>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{item.name[locale] || item.name.en}</span>
                    <Badge variant={item.isPublished ? 'default' : 'outline'}>{item.isPublished ? t.list.published : t.list.draft}</Badge>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    <span className="font-mono">{item.key}</span> · v{item.version} · {fillPlaceholders(t.list.companiesUsing, { count: item.companiesUsing })}
                  </p>
                  <RowActions item={item} locale={locale} onDuplicate={(opener) => openDialog({ kind: 'duplicate', source: item }, opener)} />
                </li>
              ))}
            </ul>
          </>
        )}
      </CardContent>

      {dialogProps ? (
        <TemplateKeyDialog
          key={dialogNonce}
          open={dialog !== null}
          {...dialogProps}
          onCancel={() => setDialog(null)}
          onSubmit={submitDialog}
          onCloseAutoFocus={(event) => {
            if (!openerRef.current) return;
            event.preventDefault();
            openerRef.current.focus();
          }}
        />
      ) : null}
    </Card>
  );
}

function RowActions({ item, locale, onDuplicate }: { item: AdminTemplateListItem; locale: 'en' | 'fr'; onDuplicate: (opener: HTMLElement) => void }) {
  const t = templateAdminMessages[locale].list;
  const name = item.name[locale] || item.name.en;
  return (
    <div className="flex flex-wrap justify-end gap-1">
      <Button asChild variant="ghost" size="sm" className="min-h-11">
        <Link href={`/admin/templates/${item.key}`} data-testid={`template-edit-${item.key}`}>
          <PencilIcon className="size-4" aria-hidden />
          {t.edit}
          <span className="sr-only">: {name}</span>
        </Link>
      </Button>
      <Button type="button" variant="ghost" size="sm" className="min-h-11" data-testid={`template-duplicate-${item.key}`} onClick={(event) => onDuplicate(event.currentTarget)}>
        <CopyIcon className="size-4" aria-hidden />
        {t.duplicate}
        <span className="sr-only">: {name}</span>
      </Button>
      <Button asChild variant="ghost" size="sm" className="min-h-11">
        <a href={adminTemplateExportUrl(item.key)} download={`industry-template-${item.key}.json`} data-testid={`template-export-${item.key}`}>
          <DownloadIcon className="size-4" aria-hidden />
          {t.export}
          <span className="sr-only">: {name}</span>
        </a>
      </Button>
    </div>
  );
}
