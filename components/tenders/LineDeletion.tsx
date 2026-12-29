'use client';

/**
 * Client report 24 Dec 2026 §3: taking lines, or a whole lot, out of a tender — the same on « Vérifier les lignes » and
 * « Chiffrer l'appel d'offres ». A line taken out stays on screen, struck in red, and « Rétablir » gives it back with its
 * quantity and price. Deleting a lot asks first.
 */
import { useCallback, useMemo, useState } from 'react';

import { RotateCcwIcon, Trash2Icon } from 'lucide-react';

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
import { Button, buttonVariants } from '@/components/ui/button';
import { translate } from '@/lib/i18n/messages';
import { deletedItemCount, deleteRows, isDeletedRow, lotRowIds, restoreRows, type EditorRow } from '@/lib/tenders/review-editor';
import { cn } from '@/lib/utils';

type Locale = 'en' | 'fr';
export const lineDeletionText = (locale: Locale, key: string, vars?: Record<string, string | number>) => translate(locale, `tenderResponse.lines.${key}`, vars);

/** Classes of a deleted line: struck red text on a light red background. */
export const DELETED_ROW_CLASS = 'bg-red-50 text-red-700 line-through decoration-red-600 dark:bg-red-950/40 dark:text-red-300';

export type LineDeletion = {
  selected: ReadonlySet<string>;
  toggle: (rowId: string, on: boolean) => void;
  toggleAll: (on: boolean) => void;
  remove: (rowIds: Iterable<string>) => void;
  restore: (rowIds: Iterable<string>) => void;
  askLot: (row: EditorRow) => void;
  restoreLot: (row: EditorRow) => void;
  lot: EditorRow | null;
  cancelLot: () => void;
  confirmLot: () => void;
  rows: readonly EditorRow[];
  locale: Locale;
};

/** `onRows` gets the function that changes the row list (the screen decides how it is stored, undone and confirmed). */
export function useLineDeletion({ rows, onRows, locale }: { rows: readonly EditorRow[]; onRows: (change: (rows: readonly EditorRow[]) => EditorRow[]) => void; locale: Locale }): LineDeletion {
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set());
  const [lot, setLot] = useState<EditorRow | null>(null);
  const remove = useCallback(
    (rowIds: Iterable<string>) => {
      const ids = new Set(rowIds);
      onRows((current) => deleteRows(current, ids));
      setSelected(new Set());
    },
    [onRows],
  );
  const restore = useCallback(
    (rowIds: Iterable<string>) => {
      const ids = new Set(rowIds);
      onRows((current) => restoreRows(current, ids));
      setSelected(new Set());
    },
    [onRows],
  );
  return {
    selected,
    toggle: (rowId, on) =>
      setSelected((current) => {
        const next = new Set(current);
        if (on) next.add(rowId);
        else next.delete(rowId);
        return next;
      }),
    toggleAll: (on) => setSelected(on ? new Set(rows.filter((row) => !row.hidden || isDeletedRow(row)).map((row) => row.rowId)) : new Set()),
    remove,
    restore,
    askLot: setLot,
    restoreLot: (row) => restore(lotRowIds(rows, row.rowId)),
    lot,
    cancelLot: () => setLot(null),
    confirmLot: () => {
      if (lot) remove(lotRowIds(rows, lot.rowId));
      setLot(null);
    },
    rows,
    locale,
  };
}

/** « Supprimer les lignes » / « Rétablir » above the table. */
export function LineDeletionToolbar({ deletion, className }: { deletion: LineDeletion; className?: string }) {
  const { rows, selected, locale } = deletion;
  const { active, deleted } = useMemo(() => {
    const chosen = rows.filter((row) => selected.has(row.rowId));
    return { active: chosen.filter((row) => !row.hidden).map((row) => row.rowId), deleted: chosen.filter(isDeletedRow).map((row) => row.rowId) };
  }, [rows, selected]);
  const t = (key: string, vars?: Record<string, string | number>) => lineDeletionText(locale, key, vars);
  return (
    <div className={cn('flex flex-wrap items-center gap-2', className)} data-testid="line-deletion-toolbar">
      <Button type="button" variant="destructive" size="sm" disabled={active.length === 0} onClick={() => deletion.remove(active)} data-testid="lines-delete">
        <Trash2Icon className="size-4" aria-hidden />
        {active.length > 0 ? t('deleteCount', { count: active.length }) : t('delete')}
      </Button>
      <Button type="button" variant="outline" size="sm" disabled={deleted.length === 0} onClick={() => deletion.restore(deleted)} data-testid="lines-restore">
        <RotateCcwIcon className="size-4" aria-hidden />
        {deleted.length > 0 ? t('restoreCount', { count: deleted.length }) : t('restore')}
      </Button>
    </div>
  );
}

/** « Supprimer le lot » / « Rétablir le lot » on the title of a lot. */
export function LotDeletionButton({ deletion, row, className }: { deletion: LineDeletion; row: EditorRow; className?: string }) {
  const deleted = isDeletedRow(row);
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      className={cn('h-7 shrink-0 px-2 text-xs no-underline', deleted ? 'text-foreground' : 'text-red-700 dark:text-red-300', className)}
      onClick={(event) => {
        event.stopPropagation();
        if (deleted) deletion.restoreLot(row);
        else deletion.askLot(row);
      }}
      data-testid={`lot-${deleted ? 'restore' : 'delete'}-${row.rowId}`}
    >
      {deleted ? <RotateCcwIcon className="size-3.5" aria-hidden /> : <Trash2Icon className="size-3.5" aria-hidden />}
      {lineDeletionText(deletion.locale, deleted ? 'restoreLot' : 'deleteLot')}
    </Button>
  );
}

/** « 3 positions supprimées, non comptées dans le total » under the table. */
export function DeletedLinesNotice({ rows, locale, className }: { rows: readonly EditorRow[]; locale: Locale; className?: string }) {
  const count = deletedItemCount(rows);
  if (count === 0) return null;
  return (
    <p className={cn('text-xs font-medium text-red-700 dark:text-red-300', className)} data-testid="lines-deleted-notice">
      {lineDeletionText(locale, count === 1 ? 'noticeOne' : 'notice', { count })}
    </p>
  );
}

export function LotDeletionDialog({ deletion }: { deletion: LineDeletion }) {
  const { lot, rows, locale } = deletion;
  const positions = lot ? rows.filter((row) => row.kind === 'item' && !row.hidden && lotRowIds(rows, lot.rowId).includes(row.rowId)).length : 0;
  const name = lot ? lot.number?.replace(/^lot\s*/i, '') || `« ${lot.description.slice(0, 60)} »` : '';
  return (
    <AlertDialog open={lot !== null} onOpenChange={(open) => (!open ? deletion.cancelLot() : undefined)}>
      <AlertDialogContent data-testid="lot-delete-dialog">
        <AlertDialogHeader>
          <AlertDialogTitle>{lineDeletionText(locale, positions === 1 ? 'confirmLotOne' : 'confirmLot', { name, count: positions })}</AlertDialogTitle>
          <AlertDialogDescription>{lineDeletionText(locale, 'confirmLotHint')}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{lineDeletionText(locale, 'cancel')}</AlertDialogCancel>
          <AlertDialogAction className={buttonVariants({ variant: 'destructive' })} onClick={deletion.confirmLot} data-testid="lot-delete-confirm">
            {lineDeletionText(locale, 'deleteLot')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
