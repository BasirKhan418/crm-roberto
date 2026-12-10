'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

import { FileTextIcon, Loader2Icon, Trash2Icon, UploadCloudIcon } from 'lucide-react';
import { toast } from 'sonner';

import { useLocale } from '@/components/providers/locale-provider';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import EmptyState from '@/components/ui/EmptyState';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { nativeSelectClass } from '@/components/vehicles/VehicleFormDialog';
import { formatDay } from '@/lib/business-center/format';
import { localizeServerMessage } from '@/lib/i18n/client-locale';
import { translate } from '@/lib/i18n/messages';

export const VEHICLE_DOCUMENT_CATEGORIES = ['registration', 'damage_photo', 'photo', 'inspection', 'invoice', 'other'] as const;

type VehicleDocument = {
  _id: string;
  fileName: string;
  fileUrl: string;
  fileType?: string | null;
  fileSize?: number | null;
  category?: string | null;
  createdAt: string;
};

const isImage = (type: string | null | undefined) => Boolean(type && type.startsWith('image/'));

/**
 * Garage sector: files of one vehicle (registration document, damage photos, inspection reports). They are client
 * attachments tagged with the vehicle and a category: private storage, served through the authorised file route.
 */
export function VehicleDocuments({ vehicleId, clientId, canEdit }: { vehicleId: string; clientId: string; canEdit: boolean }) {
  const { locale } = useLocale();
  const t = (key: string) => translate(locale, `vehicles.documents.${key}`);
  const [items, setItems] = useState<VehicleDocument[] | null>(null);
  const [category, setCategory] = useState<string>('damage_photo');
  const [uploading, setUploading] = useState(false);
  const [deleting, setDeleting] = useState<VehicleDocument | null>(null);
  const [filter, setFilter] = useState<string>('');
  const inputRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    const response = await fetch(`/api/clients/${clientId}/attachments?vehicleId=${vehicleId}`, { cache: 'no-store' });
    const payload = (await response.json().catch(() => ({}))) as {
      success?: boolean;
      data?: VehicleDocument[];
    };
    setItems(payload.success ? (payload.data ?? []) : []);
  }, [clientId, vehicleId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function upload(files: FileList | null) {
    if (!files || files.length === 0) return;
    setUploading(true);
    try {
      for (const file of Array.from(files)) {
        const presign = await fetch('/api/upload', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            fileName: file.name,
            fileType: file.type,
            fileSize: file.size,
            folder: `clients/${clientId}`,
          }),
        });
        const presignData = (await presign.json()) as {
          success: boolean;
          uploadUrl?: string;
          fileUrl?: string;
          key?: string;
          message?: string;
        };
        if (!presign.ok || !presignData.success || !presignData.uploadUrl || !presignData.fileUrl) throw new Error(localizeServerMessage(presignData.message || 'common.genericErrorRefresh'));
        const put = await fetch(presignData.uploadUrl, {
          method: 'PUT',
          body: file,
          headers: { 'Content-Type': file.type },
        });
        if (!put.ok) throw new Error(translate(locale, 'common.genericErrorRefresh'));
        const save = await fetch(`/api/clients/${clientId}/attachments`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            fileName: file.name,
            fileUrl: presignData.fileUrl,
            fileType: file.type,
            fileSize: file.size,
            s3Key: presignData.key,
            vehicleId,
            category,
          }),
        });
        const saveData = (await save.json()) as {
          success: boolean;
          message?: string;
        };
        if (!save.ok || !saveData.success) throw new Error(localizeServerMessage(saveData.message || 'common.genericErrorRefresh'));
      }
      toast.success(t('uploaded'));
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : translate(locale, 'common.genericErrorRefresh'));
    } finally {
      setUploading(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  }

  async function remove() {
    if (!deleting) return;
    const target = deleting;
    setDeleting(null);
    const response = await fetch(`/api/clients/${clientId}/attachments/${target._id}`, { method: 'DELETE' });
    if (!response.ok) {
      const payload = (await response.json().catch(() => ({}))) as {
        message?: string;
      };
      toast.error(localizeServerMessage(payload.message || 'common.genericErrorRefresh'));
      return;
    }
    await load();
  }

  const visible = (items ?? []).filter((item) => !filter || item.category === filter);
  const photos = visible.filter((item) => isImage(item.fileType));
  const files = visible.filter((item) => !isImage(item.fileType));
  const categoryLabel = (value: string | null | undefined) => (value ? t(`categories.${value}`) : t('categories.other'));

  return (
    <section className="space-y-3" aria-labelledby="vehicle-documents-title">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <h2 id="vehicle-documents-title" className="text-base font-semibold">
          {t('title')}
        </h2>
        <div className="space-y-1 sm:w-56">
          <Label htmlFor="vehicle-documents-filter" className="text-xs">
            {t('category')}
          </Label>
          <select id="vehicle-documents-filter" className={nativeSelectClass} value={filter} onChange={(event) => setFilter(event.target.value)}>
            <option value="">—</option>
            {VEHICLE_DOCUMENT_CATEGORIES.map((value) => (
              <option key={value} value={value}>
                {t(`categories.${value}`)}
              </option>
            ))}
          </select>
        </div>
      </div>

      {canEdit ? (
        <div className="flex flex-col gap-3 rounded-xl border-2 border-dashed p-4 sm:flex-row sm:items-end">
          <div className="space-y-1 sm:w-56">
            <Label htmlFor="vehicle-document-category" className="text-xs">
              {t('category')}
            </Label>
            <select id="vehicle-document-category" className={nativeSelectClass} value={category} onChange={(event) => setCategory(event.target.value)} data-testid="vehicle-document-category">
              {VEHICLE_DOCUMENT_CATEGORIES.map((value) => (
                <option key={value} value={value}>
                  {t(`categories.${value}`)}
                </option>
              ))}
            </select>
          </div>
          <Button type="button" variant="outline" className="min-h-10" disabled={uploading} onClick={() => inputRef.current?.click()} data-testid="vehicle-document-upload">
            {uploading ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : <UploadCloudIcon className="size-4" aria-hidden />}
            {t('upload')}
          </Button>
          <input ref={inputRef} type="file" multiple accept="image/*,application/pdf" className="hidden" onChange={(event) => void upload(event.target.files)} data-testid="vehicle-document-input" />
        </div>
      ) : null}

      {items === null ? (
        <Skeleton className="h-32 w-full rounded-xl" />
      ) : visible.length === 0 ? (
        <EmptyState message={t('empty')} />
      ) : (
        <div className="space-y-4">
          {photos.length > 0 ? (
            <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
              {photos.map((item) => (
                <li key={item._id} className="group relative overflow-hidden rounded-xl border bg-card" data-testid={`vehicle-document-${item._id}`}>
                  <a href={item.fileUrl} target="_blank" rel="noopener noreferrer" className="block">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={item.fileUrl} alt={item.fileName} className="aspect-4/3 w-full object-cover" loading="lazy" />
                  </a>
                  <div className="flex items-center gap-1 p-2">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xs font-medium">{categoryLabel(item.category)}</p>
                      <p className="text-[11px] text-muted-foreground">{formatDay(locale, item.createdAt)}</p>
                    </div>
                    {canEdit ? (
                      <Button type="button" variant="ghost" size="icon-sm" onClick={() => setDeleting(item)} aria-label={translate(locale, 'vehicles.reminders.delete')}>
                        <Trash2Icon className="size-3.5 text-muted-foreground" aria-hidden />
                      </Button>
                    ) : null}
                  </div>
                </li>
              ))}
            </ul>
          ) : null}
          {files.length > 0 ? (
            <ul className="space-y-2">
              {files.map((item) => (
                <li key={item._id} className="flex items-center gap-3 rounded-xl border bg-card px-4 py-3" data-testid={`vehicle-document-${item._id}`}>
                  <FileTextIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                  <div className="min-w-0 flex-1">
                    <a href={item.fileUrl} target="_blank" rel="noopener noreferrer" className="block truncate text-sm font-medium hover:underline">
                      {item.fileName}
                    </a>
                    <p className="text-[11px] text-muted-foreground">
                      {categoryLabel(item.category)} · {formatDay(locale, item.createdAt)}
                    </p>
                  </div>
                  {canEdit ? (
                    <Button type="button" variant="ghost" size="icon-sm" onClick={() => setDeleting(item)} aria-label={translate(locale, 'vehicles.reminders.delete')}>
                      <Trash2Icon className="size-3.5 text-muted-foreground" aria-hidden />
                    </Button>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      )}

      <Dialog open={Boolean(deleting)} onOpenChange={(value) => (!value ? setDeleting(null) : undefined)}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>{deleting?.fileName}</DialogTitle>
            <DialogDescription>{t('deleteConfirm')}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setDeleting(null)}>
              {translate(locale, 'vehicles.actions.cancel')}
            </Button>
            <Button type="button" variant="destructive" onClick={remove}>
              {translate(locale, 'vehicles.reminders.delete')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
