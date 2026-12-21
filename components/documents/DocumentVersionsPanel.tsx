'use client';

import { useState } from 'react';

import { DownloadIcon, Share2Icon, Trash2Icon, UploadIcon } from 'lucide-react';
import { toast } from 'sonner';

import { ResponsivePanel } from '@/components/business/ResponsivePanel';
import { useLocale } from '@/components/providers/locale-provider';
import { ShareDialog, type ShareResource } from '@/components/share/ShareDialog';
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
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import ErrorMessage from '@/components/ui/ErrorMessage';
import { Skeleton } from '@/components/ui/skeleton';
import { apiMessageText, sendBusinessRequest } from '@/hooks/business-query';
import { useDocumentCategories } from '@/hooks/useDocumentCategories';
import { useDocument } from '@/hooks/useDocuments';
import { formatDateTime } from '@/lib/business-center/format';
import { formatFileSize } from '@/lib/documents/format';
import { translate } from '@/lib/i18n/messages';

import { DocumentCategorySelect } from './DocumentCategoryTabs';
import { DocumentUploadPanel } from './DocumentUploadPanel';

/** M03/F5: every version of a document (who / when / note / size) with download, share and "new version". */
export function DocumentVersionsPanel({
  documentId,
  onClose,
  onChanged,
  canEdit,
  canDelete,
  canShare,
}: {
  documentId: string;
  onClose: () => void;
  onChanged: () => Promise<unknown> | void;
  canEdit: boolean;
  canDelete: boolean;
  canShare: boolean;
}) {
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `documents.ui.${key}`, vars);
  const { document, isLoading, error, mutate } = useDocument(documentId);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [share, setShare] = useState<ShareResource | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const versions = [...(document?.versions ?? [])].sort((a, b) => b.version - a.version);
  // Client spec 21 Dec 2026 §3.7: the document's category (of its area: company / site).
  const { categories, mutate: mutateCategories } = useDocumentCategories(document?.projectId ? 'project' : 'company', null, Boolean(document));
  const [savingCategory, setSavingCategory] = useState(false);

  async function changeCategory(categoryId: string) {
    setSavingCategory(true);
    const result = await sendBusinessRequest(`/api/documents/${documentId}`, 'PATCH', { categoryId: categoryId || null });
    setSavingCategory(false);
    if (!result.ok) {
      toast.error(apiMessageText(locale, result.message));
      return;
    }
    toast.success(translate(locale, 'documentCategories.ui.categoryChanged'));
    await Promise.all([mutate(), onChanged(), mutateCategories()]);
  }

  async function remove() {
    const result = await sendBusinessRequest(`/api/documents/${documentId}`, 'DELETE');
    if (!result.ok) {
      toast.error(apiMessageText(locale, result.message));
      return;
    }
    toast.success(t('deleted'));
    await onChanged();
    onClose();
  }

  const shareVersion = (version: (typeof versions)[number]) =>
    setShare({ resourceType: 'document_version', resourceId: documentId, documentVersionId: version._id, name: `${document?.name ?? version.fileName} (v${version.version})` });

  return (
    <ResponsivePanel open onOpenChange={(open) => (!open ? onClose() : undefined)} title={document ? t('versionsTitle', { name: document.name }) : t('versions')} testId="doc-versions">
      {isLoading && !document ? <Skeleton className="h-40 w-full" /> : null}
      {error ? <ErrorMessage message={apiMessageText(locale, error.message)} /> : null}
      {document ? (
        <div className="space-y-4 pt-2">
          <div className="flex flex-wrap gap-2">
            {canEdit ? (
              <Button type="button" className="min-h-11 sm:min-h-9" onClick={() => setUploadOpen(true)} data-testid="doc-new-version">
                <UploadIcon className="size-4" aria-hidden />
                {t('newVersion')}
              </Button>
            ) : null}
            {canShare && versions[0] ? (
              <Button type="button" variant="outline" className="min-h-11 sm:min-h-9" onClick={() => shareVersion(versions[0])} data-testid="doc-share">
                <Share2Icon className="size-4" aria-hidden />
                {t('share')}
              </Button>
            ) : null}
            {canDelete ? (
              <Button type="button" variant="outline" className="min-h-11 text-destructive sm:min-h-9" onClick={() => setConfirmDelete(true)} data-testid="doc-delete">
                <Trash2Icon className="size-4" aria-hidden />
                {t('delete')}
              </Button>
            ) : null}
          </div>
          <div className="max-w-sm space-y-1.5">
            <Label htmlFor="doc-category-change">{translate(locale, 'documentCategories.ui.category')}</Label>
            {canEdit && !document.immutable ? (
              <DocumentCategorySelect id="doc-category-change" categories={categories} value={document.categoryId ?? ''} onChange={(value) => void changeCategory(value)} testId="doc-category-change" />
            ) : (
              <p id="doc-category-change" className="text-sm">
                {categories.find((row) => row._id === document.categoryId)?.label ?? translate(locale, 'documentCategories.ui.others')}
              </p>
            )}
            {savingCategory ? <p className="text-xs text-muted-foreground">…</p> : null}
          </div>
          <ol className="space-y-2">
            {versions.map((version) => (
              <li key={version._id} className="rounded-lg border p-3" data-testid={`doc-version-${version.version}`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold">{t('versionLine', { version: version.version })}</span>
                    {version.version === document.currentVersion ? <Badge variant="secondary">{t('current')}</Badge> : null}
                  </div>
                  <div className="flex gap-1">
                    <Button asChild variant="outline" size="sm" className="min-h-11 sm:min-h-8">
                      <a href={version.downloadUrl} aria-label={t('downloadVersion', { version: version.version })} data-testid={`doc-version-download-${version.version}`}>
                        <DownloadIcon className="size-4" aria-hidden />
                        <span className="hidden sm:inline">{t('download')}</span>
                      </a>
                    </Button>
                    {canShare ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="min-h-11 sm:min-h-8"
                        aria-label={t('shareVersion', { version: version.version })}
                        onClick={() => shareVersion(version)}
                        data-testid={`doc-version-share-${version.version}`}
                      >
                        <Share2Icon className="size-4" aria-hidden />
                      </Button>
                    ) : null}
                  </div>
                </div>
                <p className="mt-1 text-xs text-muted-foreground">
                  {version.fileName} · {formatFileSize(locale, version.size)} · {t('uploadedBy', { name: version.uploadedByName ?? '—', date: formatDateTime(locale, version.uploadedAt) })}
                </p>
                {version.note ? <p className="mt-1 text-sm break-words">{version.note}</p> : null}
              </li>
            ))}
          </ol>
        </div>
      ) : null}

      {uploadOpen && document ? (
        <DocumentUploadPanel
          open={uploadOpen}
          onOpenChange={setUploadOpen}
          documentId={documentId}
          documentName={document.name}
          projects={null}
          onUploaded={async () => {
            await Promise.all([mutate(), onChanged()]);
          }}
        />
      ) : null}
      {share ? <ShareDialog open onOpenChange={(open) => (!open ? setShare(null) : undefined)} resource={share} /> : null}

      <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('deleteTitle')}</AlertDialogTitle>
            <AlertDialogDescription>{t('deleteDescription')}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('cancel')}</AlertDialogCancel>
            <AlertDialogAction onClick={() => void remove()} data-testid="doc-delete-confirm">
              {t('delete')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </ResponsivePanel>
  );
}
