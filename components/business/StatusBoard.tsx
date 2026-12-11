'use client';

import { useMemo, useState, type ReactNode } from 'react';

import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  TouchSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type UniqueIdentifier,
} from '@dnd-kit/core';
import { GripVerticalIcon, MoveRightIcon } from 'lucide-react';

import { sortableAccessibility } from '@/components/dnd/sortable-accessibility';
import { useLocale } from '@/components/providers/locale-provider';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { cn } from '@/lib/utils';

const COLUMN_PREFIX = 'col:';

export type StatusBoardTexts = {
  board: string;
  hint: string;
  moveTo: string;
  emptyColumn: string;
  columnLabel: (status: string, count: number) => string;
};

type BoardItem = { _id: string; status: string };

function Card<T extends BoardItem>({
  item,
  testId,
  itemKey,
  label,
  targets,
  canEdit,
  texts,
  statusLabel,
  onMove,
  children,
}: {
  item: T;
  testId: string;
  itemKey: string;
  label: string;
  targets: string[];
  canEdit: boolean;
  texts: StatusBoardTexts;
  statusLabel: (status: string) => string;
  onMove: (item: T, to: string) => void;
  children: ReactNode;
}) {
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({ id: item._id, disabled: !canEdit });
  const style = transform ? { transform: `translate3d(${transform.x}px, ${transform.y}px, 0)` } : undefined;
  return (
    <li ref={setNodeRef} style={style} className={cn('rounded-xl border bg-card p-3 shadow-sm', isDragging && 'relative z-20 opacity-80 shadow-lg')} data-testid={`${testId}-card-${itemKey}`}>
      <div className="flex items-start gap-2">
        {canEdit ? (
          <button
            type="button"
            className="mt-0.5 inline-flex size-8 shrink-0 cursor-grab touch-none items-center justify-center rounded text-muted-foreground hover:bg-muted"
            aria-label={`${texts.moveTo}: ${label}`}
            {...attributes}
            {...listeners}
          >
            <GripVerticalIcon className="size-4" aria-hidden />
          </button>
        ) : null}
        <div className="min-w-0 flex-1 space-y-1">
          {children}
          {canEdit && targets.length > 0 ? (
            <div className="flex justify-end">
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button type="button" variant="ghost" size="sm" className="h-8 gap-1 px-2 text-xs" data-testid={`${testId}-move-${itemKey}`} aria-label={`${texts.moveTo}: ${label}`}>
                    <MoveRightIcon className="size-3.5" aria-hidden />
                    {texts.moveTo}
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuLabel>{texts.moveTo}</DropdownMenuLabel>
                  {targets.map((to) => (
                    <DropdownMenuItem key={to} onSelect={() => onMove(item, to)} data-testid={`${testId}-move-${itemKey}-${to}`}>
                      {statusLabel(to)}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          ) : null}
        </div>
      </div>
    </li>
  );
}

function Column({ id, testId, label, tone, count, columnLabel, emptyText, children }: { id: string; testId: string; label: string; tone: string; count: number; columnLabel: string; emptyText: string; children: ReactNode }) {
  const { setNodeRef, isOver } = useDroppable({ id: `${COLUMN_PREFIX}${id}` });
  return (
    <section ref={setNodeRef} className={cn('flex w-72 shrink-0 snap-start flex-col rounded-2xl border bg-muted/40 p-2 lg:w-auto lg:min-w-40 lg:flex-1 lg:shrink', isOver && 'ring-2 ring-primary')} aria-label={columnLabel} data-testid={`${testId}-board-col-${id}`}>
      <h3 className="flex items-center justify-between px-1 pb-2 text-sm font-semibold">
        <span className={cn('rounded-full px-2 py-0.5 text-[11px]', tone)}>{label}</span>
        <span className="text-xs text-muted-foreground">{count}</span>
      </h3>
      {count === 0 ? <p className="px-1 py-6 text-center text-xs text-muted-foreground">{emptyText}</p> : children}
    </section>
  );
}

/**
 * M03/F2–F3: items in one column per status. Dragging a card (pointer, touch with a 200 ms delay, keyboard)
 * onto a column, or picking a target in its "Move to" menu, calls onMove; the card only moves after the caller
 * reloads the list, so a refused move snaps back. Announcements are localized (sortableAccessibility, D56).
 * Test ids: `<testId>-board-col-<status>`, `<testId>-card-<key>`, `<testId>-move-<key>[-<status>]`, where
 * key = itemKey(item) (a project number, a task id).
 */
export function StatusBoard<T extends BoardItem>({
  items,
  statuses,
  statusLabel,
  statusTone,
  itemLabel,
  itemKey,
  allowedTargets,
  canEdit,
  texts,
  testId,
  onMove,
  renderCard,
}: {
  items: T[];
  statuses: readonly string[];
  statusLabel: (status: string) => string;
  statusTone: (status: string) => string;
  itemLabel: (item: T) => string;
  itemKey: (item: T) => string;
  allowedTargets: (item: T) => string[];
  canEdit: boolean;
  texts: StatusBoardTexts;
  testId: string;
  onMove: (item: T, to: string) => void;
  renderCard: (item: T) => ReactNode;
}) {
  const { locale } = useLocale();
  const [activeId, setActiveId] = useState<UniqueIdentifier | null>(null);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 6 } }),
    useSensor(KeyboardSensor)
  );
  const byId = useMemo(() => new Map(items.map((item) => [item._id, item])), [items]);
  const accessibility = useMemo(
    () =>
      sortableAccessibility(locale, (id) => {
        const key = String(id);
        if (key.startsWith(COLUMN_PREFIX)) return statusLabel(key.slice(COLUMN_PREFIX.length));
        const item = byId.get(key);
        return item ? itemLabel(item) : key;
      }),
    [byId, itemLabel, locale, statusLabel]
  );

  function handleDragEnd(event: DragEndEvent) {
    setActiveId(null);
    const item = byId.get(String(event.active.id));
    const over = event.over ? String(event.over.id) : null;
    if (!item || !over?.startsWith(COLUMN_PREFIX)) return;
    const to = over.slice(COLUMN_PREFIX.length);
    if (to !== item.status) onMove(item, to);
  }

  return (
    <div className="space-y-2">
      <p className="text-xs text-muted-foreground">{texts.hint}</p>
      <DndContext sensors={sensors} accessibility={accessibility} onDragStart={(event) => setActiveId(event.active.id)} onDragCancel={() => setActiveId(null)} onDragEnd={handleDragEnd}>
        <div className={cn('flex snap-x snap-mandatory gap-3 overflow-x-auto pb-3', activeId && 'snap-none')} role="region" aria-label={texts.board} tabIndex={0} data-testid={`${testId}-board`}>
          {statuses.map((status) => {
            const columnItems = items.filter((item) => item.status === status);
            return (
              <Column
                key={status}
                id={status}
                testId={testId}
                label={statusLabel(status)}
                tone={statusTone(status)}
                count={columnItems.length}
                columnLabel={texts.columnLabel(statusLabel(status), columnItems.length)}
                emptyText={texts.emptyColumn}
              >
                <ul className="space-y-2">
                  {columnItems.map((item) => (
                    <Card key={item._id} item={item} testId={testId} itemKey={itemKey(item)} label={itemLabel(item)} targets={allowedTargets(item)} canEdit={canEdit} texts={texts} statusLabel={statusLabel} onMove={onMove}>
                      {renderCard(item)}
                    </Card>
                  ))}
                </ul>
              </Column>
            );
          })}
        </div>
      </DndContext>
    </div>
  );
}
