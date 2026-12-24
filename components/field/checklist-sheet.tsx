'use client';

import { useRef, useState } from 'react';
import useSWR from 'swr';

import {
  CameraIcon,
  CheckCircle2Icon,
  CircleIcon,
  ClipboardListIcon,
  FileTextIcon,
  HardHatIcon,
  ImageIcon,
  Loader2Icon,
  PackageIcon,
  StickyNoteIcon,
  TractorIcon,
  WrenchIcon,
} from 'lucide-react';
import { toast } from 'sonner';

import { ResponsivePanel } from '@/components/business/ResponsivePanel';
import { useLocale } from '@/components/providers/locale-provider';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import ErrorMessage from '@/components/ui/ErrorMessage';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { apiMessageText, sendBusinessRequest } from '@/hooks/business-query';
import { uploadPrivateFile } from '@/hooks/private-upload';
import { fetchJson, type ApiError } from '@/hooks/useCustomFields';
import { CHECKLIST_CATEGORIES } from '@/lib/checklists/constants';
import { translate } from '@/lib/i18n/messages';
import { cn } from '@/lib/utils';

export type ChecklistItemData = {
  itemId: string;
  category: string;
  label: string;
  required: boolean;
  confirmed: boolean;
  confirmedBy: { _id: string; name: string } | null;
  confirmedAt: string | null;
  note: string;
  photo: { fileName: string; mimeType: string } | null;
};

export type ChecklistData = {
  _id: string;
  projectId: string;
  project: { _id: string; number: string; name: string } | null;
  date: string;
  title: string;
  status: 'open' | 'completed';
  completedAt: string | null;
  completedBy: { _id: string; name: string } | null;
  items: ChecklistItemData[];
  progress: { confirmed: number; total: number; requiredMissing: number };
};

function CategoryIcon({ category, className }: { category: string; className?: string }) {
  switch (category) {
    case 'materials':
      return <PackageIcon className={className} aria-hidden />;
    case 'tools':
      return <WrenchIcon className={className} aria-hidden />;
    case 'machinery':
      return <TractorIcon className={className} aria-hidden />;
    case 'safety':
      return <HardHatIcon className={className} aria-hidden />;
    case 'documents':
      return <FileTextIcon className={className} aria-hidden />;
    case 'instructions':
      return <ClipboardListIcon className={className} aria-hidden />;
    default:
      return <CircleIcon className={className} aria-hidden />;
  }
}

function ItemRow({
  checklistId,
  item,
  disabled,
  onChanged,
}: {
  checklistId: string;
  item: ChecklistItemData;
  disabled: boolean;
  onChanged: (next: ChecklistData) => void;
}) {
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `field.ui.checklist.${key}`, vars);
  const photoRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<'confirm' | 'note' | 'photo' | null>(null);
  const [noteOpen, setNoteOpen] = useState(false);
  const [note, setNote] = useState(item.note);
  const checkboxId = `checklist-item-${item.itemId}-box`;

  async function patch(body: Record<string, unknown>, kind: 'confirm' | 'note' | 'photo') {
    setBusy(kind);
    const result = await sendBusinessRequest<{ item: ChecklistData }>(`/api/checklists/${checklistId}/items/${encodeURIComponent(item.itemId)}`, 'PATCH', body);
    setBusy(null);
    if (!result.ok) {
      toast.error(apiMessageText(locale, result.errors?.[0]?.message ?? result.message));
      return false;
    }
    onChanged(result.data.item);
    return true;
  }

  async function addPhoto(file: File | undefined) {
    if (!file) return;
    setBusy('photo');
    const uploaded = await uploadPrivateFile('/api/checklists/upload-presign', file);
    if (!uploaded.ok) {
      setBusy(null);
      toast.error(apiMessageText(locale, uploaded.message));
      return;
    }
    const saved = await patch({ photo: { storageKey: uploaded.storageKey, fileName: uploaded.fileName, mimeType: uploaded.mimeType } }, 'photo');
    if (saved) toast.success(t('photoSaved'));
  }

  return (
    <li className={cn('rounded-xl border p-2', item.confirmed && 'border-emerald-700/40 bg-emerald-50/60 dark:bg-emerald-950/40')} data-testid={`checklist-row-${item.itemId}`}>
      <div className="flex min-h-11 items-center gap-3">
        <Checkbox
          id={checkboxId}
          className="size-7"
          checked={item.confirmed}
          disabled={disabled || busy !== null}
          onCheckedChange={(value) => void patch({ confirmed: value === true }, 'confirm')}
          data-testid={`checklist-item-${item.itemId}`}
        />
        <Label htmlFor={checkboxId} className="min-h-11 flex-1 cursor-pointer items-center py-2 text-sm leading-snug font-normal">
          <span>
            {item.label}
            {item.required ? <span className="ml-1 text-xs text-muted-foreground">({t('required')})</span> : null}
          </span>
        </Label>
        {busy === 'confirm' ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : null}
      </div>
      {item.confirmed && item.confirmedBy ? <p className="pl-10 text-xs text-muted-foreground">{t('confirmedBy', { name: item.confirmedBy.name })}</p> : null}
      {item.note && !noteOpen ? <p className="pl-10 text-xs whitespace-pre-line">{item.note}</p> : null}
      <div className="flex flex-wrap items-center gap-1 pl-8">
        <Button type="button" variant="ghost" size="sm" className="min-h-11" disabled={disabled} aria-expanded={noteOpen} onClick={() => setNoteOpen((value) => !value)} data-testid={`checklist-note-toggle-${item.itemId}`}>
          <StickyNoteIcon className="size-4" aria-hidden />
          {item.note ? t('editNote') : t('addNote')}
        </Button>
        <input
          ref={photoRef}
          type="file"
          accept="image/*"
          capture="environment"
          className="sr-only"
          tabIndex={-1}
          aria-hidden
          onChange={(event) => {
            void addPhoto(event.target.files?.[0]);
            event.target.value = '';
          }}
          data-testid={`checklist-photo-input-${item.itemId}`}
        />
        <Button type="button" variant="ghost" size="sm" className="min-h-11" disabled={disabled || busy !== null} onClick={() => photoRef.current?.click()} data-testid={`checklist-photo-${item.itemId}`}>
          {busy === 'photo' ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : <CameraIcon className="size-4" aria-hidden />}
          {item.photo ? t('replacePhoto') : t('addPhoto')}
        </Button>
        {item.photo ? (
          <Button asChild variant="ghost" size="sm" className="min-h-11">
            <a href={`/api/checklists/${checklistId}/items/${encodeURIComponent(item.itemId)}/photo`} target="_blank" rel="noopener noreferrer" data-testid={`checklist-photo-view-${item.itemId}`}>
              <ImageIcon className="size-4" aria-hidden />
              {t('viewPhoto')}
            </a>
          </Button>
        ) : null}
      </div>
      {noteOpen ? (
        <div className="space-y-2 pt-1 pl-10">
          <Label htmlFor={`checklist-note-${item.itemId}`} className="sr-only">
            {t('noteLabel', { label: item.label })}
          </Label>
          <Textarea id={`checklist-note-${item.itemId}`} rows={2} maxLength={500} value={note} onChange={(event) => setNote(event.target.value)} disabled={disabled} />
          <Button
            type="button"
            size="sm"
            className="min-h-11"
            disabled={disabled || busy !== null}
            onClick={async () => {
              if (await patch({ note }, 'note')) setNoteOpen(false);
            }}
            data-testid={`checklist-note-save-${item.itemId}`}
          >
            {t('saveNote')}
          </Button>
        </div>
      ) : null}
    </li>
  );
}

/**
 * M05/F3: checklist confirmation on the phone (bottom drawer; side sheet on desktop). Items grouped by category with
 * icons, ≥ 44 px targets, a note and a camera photo per item (private upload, `photo`; photoMediaId stays null until
 * M06), and "Complete checklist" once every required item is confirmed. Offline: everything is read-only.
 */
export function ChecklistSheet({
  checklistId,
  open,
  onOpenChange,
  online,
  onChanged,
}: {
  checklistId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  online: boolean;
  onChanged: () => void;
}) {
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `field.ui.checklist.${key}`, vars);
  const { data, error, isLoading, mutate } = useSWR<{ success: boolean; item: ChecklistData }>(`/api/checklists/${checklistId}`, fetchJson, { revalidateOnFocus: false });
  const [completing, setCompleting] = useState(false);
  const checklist = data?.item ?? null;
  const completed = checklist?.status === 'completed';
  const disabled = !online || completed;

  function changed(next: ChecklistData) {
    void mutate({ success: true, item: next }, { revalidate: false });
    onChanged();
  }

  async function complete() {
    setCompleting(true);
    const result = await sendBusinessRequest<{ item: ChecklistData }>(`/api/checklists/${checklistId}/complete`, 'POST');
    setCompleting(false);
    if (!result.ok) {
      toast.error(apiMessageText(locale, result.message));
      void mutate();
      return;
    }
    toast.success(t('completedToast'));
    changed(result.data.item);
  }

  const title = checklist ? `${checklist.project?.number ?? ''} ${checklist.title}`.trim() : t('title');

  return (
    <ResponsivePanel open={open} onOpenChange={onOpenChange} title={title} description={checklist?.project?.name ?? undefined} testId="checklist-sheet" guard={false}>
      {error ? (
        <div className="space-y-2">
          <ErrorMessage message={(error as ApiError).status === 404 ? t('notFound') : t('loadFailed')} />
          <Button type="button" variant="outline" size="sm" onClick={() => void mutate()}>
            {t('retry')}
          </Button>
        </div>
      ) : isLoading || !checklist ? (
        <div className="space-y-2" role="status" aria-busy="true" aria-label={t('loading')}>
          {Array.from({ length: 4 }).map((_, index) => (
            <Skeleton key={index} className="h-14 w-full rounded-xl" />
          ))}
        </div>
      ) : (
        <div className="space-y-4">
          <p className="text-sm font-medium" aria-live="polite" data-testid="checklist-progress">
            {t('progress', { confirmed: checklist.progress.confirmed, total: checklist.progress.total })}
            {checklist.progress.requiredMissing > 0 ? ` · ${t('requiredLeft', { count: checklist.progress.requiredMissing })}` : ''}
          </p>
          {completed ? (
            <p className="flex items-center gap-2 rounded-xl border border-emerald-700/40 bg-emerald-50 p-2 text-sm text-emerald-900 dark:bg-emerald-950 dark:text-emerald-100" role="status" data-testid="checklist-completed">
              <CheckCircle2Icon className="size-4 shrink-0" aria-hidden />
              {t('completedBy', { name: checklist.completedBy?.name ?? '' })}
            </p>
          ) : null}
          {CHECKLIST_CATEGORIES.filter((category) => checklist.items.some((item) => item.category === category)).map((category) => (
            <section key={category} className="space-y-2" aria-labelledby={`checklist-cat-${category}`}>
              <h3 id={`checklist-cat-${category}`} className="flex items-center gap-2 text-sm font-semibold">
                <CategoryIcon category={category} className="size-4" />
                {translate(locale, `checklists.categories.${category}`)}
              </h3>
              <ul className="space-y-2">
                {checklist.items
                  .filter((item) => item.category === category)
                  .map((item) => (
                    <ItemRow key={item.itemId} checklistId={checklist._id} item={item} disabled={disabled} onChanged={changed} />
                  ))}
              </ul>
            </section>
          ))}
          {!completed ? (
            <div className="sticky bottom-0 bg-background pt-2 pb-1">
              <Button type="button" className="min-h-12 w-full" disabled={disabled || completing || checklist.progress.requiredMissing > 0} onClick={() => void complete()} data-testid="checklist-complete">
                {completing ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : <CheckCircle2Icon className="size-4" aria-hidden />}
                {t('complete')}
              </Button>
            </div>
          ) : null}
        </div>
      )}
    </ResponsivePanel>
  );
}
