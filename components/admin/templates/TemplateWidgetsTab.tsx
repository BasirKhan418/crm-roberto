'use client';

import { closestCenter, DndContext, KeyboardSensor, PointerSensor, TouchSensor, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { restrictToVerticalAxis } from '@dnd-kit/modifiers';
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { ArrowDownIcon, ArrowUpIcon, GripVerticalIcon } from 'lucide-react';

import { sortableAccessibility } from '@/components/dnd/sortable-accessibility';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import type { Locale } from '@/components/providers/locale-provider';
import { fillPlaceholders, moveRow, type WidgetRow } from '@/lib/templates/template-editor';
import { cn } from '@/lib/utils';

import { templateAdminMessages } from './template-admin-text';

function WidgetItem({
  row,
  index,
  count,
  label,
  locale,
  onToggle,
  onMove,
}: {
  row: WidgetRow;
  index: number;
  count: number;
  label: string;
  locale: Locale;
  onToggle: (enabled: boolean) => void;
  onMove: (delta: -1 | 1) => void;
}) {
  const t = templateAdminMessages[locale].widgets;
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: row.key });
  const checkboxId = `tpl-widget-${index}`;
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={cn('flex items-center gap-2 rounded-lg border border-border/60 bg-card px-2 py-1', isDragging && 'relative z-10 shadow-md')}
      data-testid={`tpl-widget-${row.key}`}
      data-enabled={row.enabled ? 'true' : 'false'}
    >
      <button
        type="button"
        ref={setActivatorNodeRef}
        className="flex size-11 shrink-0 cursor-grab touch-none items-center justify-center rounded-md text-muted-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:cursor-grabbing"
        aria-label={fillPlaceholders(t.drag, { label })}
        {...attributes}
        {...listeners}
      >
        <GripVerticalIcon className="size-4" aria-hidden />
      </button>
      <Checkbox id={checkboxId} checked={row.enabled} onCheckedChange={(checked) => onToggle(checked === true)} data-testid={`tpl-widget-${row.key}-include`} />
      <Label htmlFor={checkboxId} className="flex min-h-11 min-w-0 flex-1 cursor-pointer flex-col items-start justify-center gap-0 font-normal">
        <span className="truncate">{label}</span>
        <span className="truncate font-mono text-xs text-muted-foreground">{row.key}</span>
      </Label>
      <Button type="button" variant="ghost" size="icon" className="size-11" aria-label={fillPlaceholders(t.moveUp, { label })} disabled={index === 0} onClick={() => onMove(-1)}>
        <ArrowUpIcon className="size-4" aria-hidden />
      </Button>
      <Button type="button" variant="ghost" size="icon" className="size-11" aria-label={fillPlaceholders(t.moveDown, { label })} disabled={index === count - 1} onClick={() => onMove(1)}>
        <ArrowDownIcon className="size-4" aria-hidden />
      </Button>
    </li>
  );
}

/** M09/F5 "Dashboard widgets" tab: ordered checklist, sortable with dnd-kit (pointer, touch, keyboard) or the arrows. */
export function TemplateWidgetsTab({
  rows,
  locale,
  errors,
  onChange,
}: {
  rows: WidgetRow[];
  locale: Locale;
  errors: Record<string, string>;
  onChange: (rows: WidgetRow[]) => void;
}) {
  const t = templateAdminMessages[locale].widgets;
  const labelOf = (key: string) => t.names[key] ?? key;
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 150, tolerance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );
  const keys = rows.map((row) => row.key);
  const widgetErrors = Object.entries(errors).filter(([path]) => path.startsWith('dashboardWidgets'));

  function handleDragEnd(event: DragEndEvent) {
    if (!event.over || event.active.id === event.over.id) return;
    onChange(moveRow(rows, keys.indexOf(String(event.active.id)), keys.indexOf(String(event.over.id))));
  }

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">{t.description}</p>
      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        modifiers={[restrictToVerticalAxis]}
        onDragEnd={handleDragEnd}
        accessibility={sortableAccessibility(locale, (id) => labelOf(String(id)))}
      >
        <SortableContext items={keys} strategy={verticalListSortingStrategy}>
          <ul className="space-y-2" data-testid="tpl-widgets">
            {rows.map((row, index) => (
              <WidgetItem
                key={row.key}
                row={row}
                index={index}
                count={rows.length}
                label={labelOf(row.key)}
                locale={locale}
                onToggle={(enabled) => onChange(rows.map((item) => (item.key === row.key ? { ...item, enabled } : item)))}
                onMove={(delta) => onChange(moveRow(rows, index, index + delta))}
              />
            ))}
          </ul>
        </SortableContext>
      </DndContext>
      {widgetErrors.length > 0 ? <p className="text-xs text-destructive">{[...new Set(widgetErrors.map(([, message]) => message))].join(' · ')}</p> : null}
    </div>
  );
}
