'use client';

import { DownloadIcon, FileTextIcon, ImageIcon, MailIcon, SparklesIcon, UploadIcon } from 'lucide-react';
import { useRef, useState } from 'react';
import { toast } from 'sonner';

import { ClaimSendDialog } from '@/components/garage/claims/ClaimSendDialog';
import { claimText } from '@/components/garage/claims/claim-ui';
import { useLocale } from '@/components/providers/locale-provider';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { apiMessageText } from '@/hooks/business-query';
import { addClaimDocument, importClaimEmail, setClaimDocumentKind, setClaimMedia, uploadClaimFile, useClaimDocuments, type ClaimItem } from '@/hooks/useClaims';
import { useProjectMedia } from '@/hooks/useProjectMedia';
import { CLAIM_DOCUMENT_KINDS, type ClaimDocumentKind } from '@/lib/garage/claims';
import { BUSINESS_TIME_ZONE } from '@/lib/business-center/format';

const formatSize = (bytes: number) => (bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);

/**
 * Garage sector (§9): documents of a claim. Upload with a kind (photo, accident report, expert report…), import of a
 * saved e-mail (.eml read: its attachments become documents; .msg kept as is), and the repair-order photos attached to
 * the claim. Downloads go through the documents module, so its rights and audit apply.
 */
export function ClaimDocumentsTab({ claim, canEdit, onChanged }: { claim: ClaimItem; canEdit: boolean; onChanged: () => void }) {
  const { locale } = useLocale();
  const t = claimText(locale);
  const { documents, isLoading, mutate } = useClaimDocuments(claim._id);
  const [kind, setKind] = useState<ClaimDocumentKind | 'auto'>('auto');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState<null | 'upload' | 'email'>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const emailInput = useRef<HTMLInputElement>(null);

  const refresh = () => {
    void mutate();
    onChanged();
  };

  async function upload(file: File) {
    setBusy('upload');
    try {
      const stored = await uploadClaimFile(claim._id, file);
      if (!stored.ok) return void toast.error(apiMessageText(locale, stored.message));
      const result = await addClaimDocument(claim._id, { storageKey: stored.storageKey, fileName: stored.fileName, mimeType: stored.mimeType, name: name.trim() || null, kind });
      if (!result.ok) return void toast.error(apiMessageText(locale, result.errors?.[0]?.message ?? result.message));
      toast.success(t('documents.added'));
      setName('');
      refresh();
    } finally {
      setBusy(null);
    }
  }

  async function importEmail(file: File) {
    setBusy('email');
    try {
      const stored = await uploadClaimFile(claim._id, file);
      if (!stored.ok) return void toast.error(apiMessageText(locale, stored.message));
      const result = await importClaimEmail(claim._id, { storageKey: stored.storageKey, fileName: stored.fileName, mimeType: stored.mimeType });
      if (!result.ok) return void toast.error(apiMessageText(locale, result.errors?.[0]?.message ?? result.message));
      toast.success(t('documents.emailImported', { attachments: result.data.imported.attachments }));
      if (result.data.imported.skipped > 0) toast.warning(t('documents.emailSkipped', { count: result.data.imported.skipped }));
      refresh();
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-4" data-testid="claim-documents">
      {canEdit ? (
        <Card>
          <CardContent className="grid gap-3 pt-6 sm:grid-cols-[minmax(0,12rem)_minmax(0,1fr)_auto] sm:items-end">
            <div className="space-y-1.5">
              <Label htmlFor="claim-doc-kind">{t('documents.kind')}</Label>
              <Select value={kind} onValueChange={(value) => setKind(value as ClaimDocumentKind | 'auto')}>
                <SelectTrigger id="claim-doc-kind" className="min-h-10">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="auto">{t('documents.kindAuto')}</SelectItem>
                  {CLAIM_DOCUMENT_KINDS.map((value) => (
                    <SelectItem key={value} value={value}>
                      {t(`documents.kinds.${value}`)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="claim-doc-name">{t('documents.name')}</Label>
              <Input id="claim-doc-name" value={name} maxLength={200} onChange={(event) => setName(event.target.value)} className="min-h-10" />
            </div>
            <div className="flex flex-wrap gap-2">
              <Button type="button" className="min-h-10" disabled={busy !== null} onClick={() => fileInput.current?.click()} data-testid="claim-doc-upload">
                <UploadIcon className="size-4" aria-hidden />
                {busy === 'upload' ? t('documents.uploading') : t('documents.upload')}
              </Button>
              <Button type="button" variant="outline" className="min-h-10" disabled={busy !== null} onClick={() => emailInput.current?.click()} data-testid="claim-email-import">
                <MailIcon className="size-4" aria-hidden />
                {busy === 'email' ? t('documents.uploading') : t('documents.importEmail')}
              </Button>
            </div>
            <p className="text-xs text-muted-foreground sm:col-span-3">{t('documents.emailHint')}</p>
            <input
              ref={fileInput}
              type="file"
              className="sr-only"
              tabIndex={-1}
              aria-hidden
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = '';
                if (file) void upload(file);
              }}
            />
            <input
              ref={emailInput}
              type="file"
              accept=".eml,.msg,message/rfc822"
              className="sr-only"
              tabIndex={-1}
              aria-hidden
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = '';
                if (file) void importEmail(file);
              }}
            />
          </CardContent>
        </Card>
      ) : null}

      <Card>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3 space-y-0">
          <CardTitle className="text-base">{t('documents.title')}</CardTitle>
          {canEdit && documents ? <ClaimSendDialog claim={claim} documents={documents} onSent={onChanged} /> : null}
        </CardHeader>
        <CardContent>
          {isLoading || !documents ? (
            <Skeleton className="h-24 w-full" />
          ) : documents.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t('documents.empty')}</p>
          ) : (
            <ul className="divide-y" data-testid="claim-document-list">
              {documents.map((document) => (
                <li key={document._id} className="flex flex-wrap items-center gap-3 py-2.5">
                  <FileTextIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{document.name}</p>
                    <p className="truncate text-xs text-muted-foreground">
                      {document.fileName} · {formatSize(document.size)} · {new Date(document.addedAt).toLocaleDateString(locale, { timeZone: BUSINESS_TIME_ZONE })}
                    </p>
                  </div>
                  {canEdit && document.suggested ? (
                    <Select
                      value={document.kind}
                      onValueChange={async (value) => {
                        const result = await setClaimDocumentKind(claim._id, document._id, value as ClaimDocumentKind);
                        if (!result.ok) return void toast.error(apiMessageText(locale, result.errors?.[0]?.message ?? result.message));
                        refresh();
                      }}
                    >
                      <SelectTrigger className="h-8 w-auto gap-1 border-dashed text-xs" aria-label={t('documents.suggestedHint')} title={t('documents.suggestedHint')} data-testid="claim-doc-suggested">
                        <SparklesIcon className="size-3.5" aria-hidden />
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {CLAIM_DOCUMENT_KINDS.map((value) => (
                          <SelectItem key={value} value={value}>
                            {t(`documents.kinds.${value}`)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  ) : (
                    <Badge variant="secondary">{t(`documents.kinds.${document.kind}`)}</Badge>
                  )}
                  {canEdit && document.suggested ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-8 text-xs"
                      onClick={async () => {
                        const result = await setClaimDocumentKind(claim._id, document._id, document.kind);
                        if (!result.ok) return void toast.error(apiMessageText(locale, result.message));
                        refresh();
                      }}
                    >
                      {t('documents.confirmKind')}
                    </Button>
                  ) : null}
                  {document.source === 'email' ? <Badge variant="outline">{t('documents.source.email')}</Badge> : null}
                  <Button asChild variant="ghost" size="sm" className="min-h-9">
                    <a href={document.downloadUrl} target="_blank" rel="noopener noreferrer" aria-label={`${t('documents.download')} ${document.name}`}>
                      <DownloadIcon className="size-4" aria-hidden />
                    </a>
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <ClaimPhotos claim={claim} canEdit={canEdit} onChanged={onChanged} />
    </div>
  );
}

function ClaimPhotos({ claim, canEdit, onChanged }: { claim: ClaimItem; canEdit: boolean; onChanged: () => void }) {
  const { locale } = useLocale();
  const t = claimText(locale);
  const projectId = claim.project?._id ?? null;
  const { items, isLoading, hasMore, loadMore } = useProjectMedia(projectId, {});
  const [selected, setSelected] = useState<string[] | null>(null);
  const [saving, setSaving] = useState(false);
  const current = selected ?? claim.mediaIds;
  const dirty = selected !== null && (selected.length !== claim.mediaIds.length || selected.some((id) => !claim.mediaIds.includes(id)));
  const photos = (items ?? []).filter((item) => item.kind === 'photo');

  async function save() {
    if (!selected) return;
    setSaving(true);
    const result = await setClaimMedia(claim._id, selected);
    setSaving(false);
    if (!result.ok) return void toast.error(apiMessageText(locale, result.errors?.[0]?.message ?? result.message));
    toast.success(t('documents.photosSaved'));
    setSelected(null);
    onChanged();
  }

  const toggle = (id: string, on: boolean) => setSelected(on ? [...new Set([...current, id])] : current.filter((value) => value !== id));

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-3 space-y-0">
        <CardTitle className="flex items-center gap-2 text-base">
          <ImageIcon className="size-4" aria-hidden />
          {t('documents.photos')}
          <Badge variant="secondary">{claim.mediaIds.length}</Badge>
        </CardTitle>
        {canEdit && dirty ? (
          <Button type="button" size="sm" className="min-h-9" disabled={saving} onClick={() => void save()} data-testid="claim-photos-save">
            {t('actions.save')}
          </Button>
        ) : null}
      </CardHeader>
      <CardContent className="space-y-3">
        {!projectId ? (
          <p className="text-sm text-muted-foreground">{t('documents.photosNeedOrder')}</p>
        ) : isLoading || !items ? (
          <Skeleton className="h-24 w-full" />
        ) : photos.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('documents.photosNone')}</p>
        ) : (
          <>
            {canEdit ? <p className="text-xs text-muted-foreground">{t('documents.photosHint')}</p> : null}
            <ul className="grid grid-cols-3 gap-2 sm:grid-cols-5 lg:grid-cols-6">
              {photos
                .filter((photo) => canEdit || current.includes(photo._id))
                .map((photo) => {
                  const checked = current.includes(photo._id);
                  return (
                    <li key={photo._id} className="relative">
                      <label className={`block cursor-pointer overflow-hidden rounded-lg border-2 ${checked ? 'border-primary' : 'border-transparent'}`}>
                        {photo.urls.thumb ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={photo.urls.thumb} alt={photo.title ?? photo.file?.originalName ?? ''} className="aspect-square w-full object-cover" loading="lazy" />
                        ) : (
                          <span className="flex aspect-square w-full items-center justify-center bg-muted">
                            <ImageIcon className="size-5 text-muted-foreground" aria-hidden />
                          </span>
                        )}
                        {canEdit ? (
                          <span className="absolute left-1.5 top-1.5 rounded bg-background/90 p-0.5">
                            <Checkbox checked={checked} onCheckedChange={(value) => toggle(photo._id, value === true)} aria-label={photo.title ?? photo.file?.originalName ?? photo._id} />
                          </span>
                        ) : null}
                      </label>
                    </li>
                  );
                })}
            </ul>
            {hasMore ? (
              <Button type="button" variant="outline" size="sm" onClick={() => void loadMore()}>
                {t('documents.photosMore')}
              </Button>
            ) : null}
          </>
        )}
      </CardContent>
    </Card>
  );
}
