'use client';

/**
 * Client report 27 Dec 2026 (UX-23): one line of the quote / invoice editor with its order controls — up and down
 * buttons, a drag handle, and « + » on the line's bottom edge to insert a line right below it. From md up the controls
 * sit in a narrow column at the left of the line (LINE_CONTROLS_OFFSET: the header uses the same offset, so each label
 * stays over its cell).
 */
import type { ReactNode } from 'react';

import { useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { ChevronDownIcon, ChevronUpIcon, GripVerticalIcon, HeadingIcon, PackageIcon, PencilLineIcon, PlusIcon, StickyNoteIcon, TextIcon } from 'lucide-react';

import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { translate } from '@/lib/i18n/messages';
import { cn } from '@/lib/utils';

export type InsertKind = 'custom' | 'product' | 'section' | 'note' | 'free_text';

export const LINE_CONTROLS_OFFSET = 'md:pl-7';

const INSERT_OPTIONS = {
  custom: { key: 'insertCustom', icon: PencilLineIcon },
  product: { key: 'insertProduct', icon: PackageIcon },
  section: { key: 'insertSection', icon: HeadingIcon },
  note: { key: 'insertNote', icon: StickyNoteIcon },
  free_text: { key: 'insertFreeText', icon: TextIcon },
} as const;

const CONTROL_CLASS =
  'inline-flex size-9 items-center justify-center rounded-md border border-border/60 text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-30 md:h-5 md:w-6 md:border-0';

export function SortableLine({
  id,
  index,
  lineLabel,
  locale,
  canMoveUp,
  canMoveDown,
  moving,
  insertKinds,
  onMove,
  onInsert,
  onMenuClosed,
  children,
}: {
  id: string;
  index: number;
  lineLabel: string;
  locale: 'en' | 'fr';
  canMoveUp: boolean;
  canMoveDown: boolean;
  /** Part of the section being dragged (its lines move with it). */
  moving: boolean;
  insertKinds: readonly InsertKind[];
  onMove: (index: number, delta: 1 | -1) => void;
  /** Inserts right below this line. */
  onInsert: (kind: InsertKind, at: number) => void;
  /** Called when the insert menu gives the focus back; true = the focus was placed on the new line. */
  onMenuClosed: () => boolean;
  children: ReactNode;
}) {
  const t = (key: string) => translate(locale, `quoteStructure.editor.${key}`, { line: lineLabel });
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id });

  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      data-line-row={index}
      className={cn('relative', LINE_CONTROLS_OFFSET, isDragging && 'z-20 opacity-90 drop-shadow-lg', moving && !isDragging && 'opacity-50')}
    >
      <div className="mb-1 flex items-center gap-1 md:absolute md:inset-y-0 md:left-0 md:mb-0 md:w-6 md:flex-col md:justify-center md:gap-0">
        <button type="button" className={CONTROL_CLASS} disabled={!canMoveUp} aria-label={t('moveUp')} title={t('moveUp')} onClick={() => onMove(index, -1)} data-testid={`line-move-up-${index}`}>
          <ChevronUpIcon className="size-4" aria-hidden />
        </button>
        <button
          type="button"
          ref={setActivatorNodeRef}
          className={cn(CONTROL_CLASS, 'cursor-grab touch-none active:cursor-grabbing')}
          title={t('dragLine')}
          data-testid={`line-drag-${index}`}
          {...attributes}
          {...listeners}
          aria-label={t('dragLine')}
        >
          <GripVerticalIcon className="size-4" aria-hidden />
        </button>
        <button type="button" className={CONTROL_CLASS} disabled={!canMoveDown} aria-label={t('moveDown')} title={t('moveDown')} onClick={() => onMove(index, 1)} data-testid={`line-move-down-${index}`}>
          <ChevronDownIcon className="size-4" aria-hidden />
        </button>
      </div>

      {children}

      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            className="absolute -bottom-4 left-1/2 z-10 inline-flex size-6 -translate-x-1/2 items-center justify-center rounded-full border border-border bg-background text-muted-foreground shadow-sm hover:border-primary hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring data-[state=open]:border-primary data-[state=open]:text-primary"
            aria-label={t('insertBelow')}
            title={t('insertBelow')}
            data-testid={`line-insert-${index}`}
          >
            <PlusIcon className="size-3.5" aria-hidden />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="center"
          onCloseAutoFocus={(event) => {
            if (onMenuClosed()) event.preventDefault();
          }}
        >
          <DropdownMenuLabel>{t('insertTitle')}</DropdownMenuLabel>
          {insertKinds.map((kind) => {
            const { key, icon: Icon } = INSERT_OPTIONS[kind];
            return (
              <DropdownMenuItem key={kind} onSelect={() => onInsert(kind, index + 1)} data-testid={`line-insert-${kind}`}>
                <Icon className="size-4" aria-hidden />
                {t(key)}
              </DropdownMenuItem>
            );
          })}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
