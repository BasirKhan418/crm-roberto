'use client';

import { useState } from 'react';
import useSWR from 'swr';

import { closestCenter, DndContext, KeyboardSensor, PointerSensor, TouchSensor, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { arrayMove, SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { ArchiveIcon, GripVerticalIcon, Loader2Icon, PlusIcon, Trash2Icon } from 'lucide-react';
import { toast } from 'sonner';

import { sortableAccessibility } from '@/components/dnd/sortable-accessibility';
import { useLocale } from '@/components/providers/locale-provider';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import EmptyState from '@/components/ui/EmptyState';
import ErrorMessage from '@/components/ui/ErrorMessage';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { apiFieldErrors, apiMessageText, sendBusinessRequest } from '@/hooks/business-query';
import { fetchJson } from '@/hooks/useCustomFields';
import { CHECKLIST_CATEGORIES, CHECKLIST_LABEL_MAX, CHECKLIST_TEMPLATE_ITEMS_MAX, CHECKLIST_TEMPLATE_NAME_MAX, type ChecklistCategory } from '@/lib/checklists/constants';
import { translate } from '@/lib/i18n/messages';
import { cn } from '@/lib/utils';

type TemplateItem = { itemId: string; category: ChecklistCategory; label: string; required: boolean };
type Template = { _id: string; name: string; items: TemplateItem[]; isDefault: boolean; archivedAt: string | null };
/** Editor row: `key` is stable for dnd-kit; `itemId` is kept for existing items so confirmed history stays linked. */
type DraftItem = { key: string; itemId?: string; category: ChecklistCategory; label: string; required: boolean };
type Draft = { id: string | null; name: string; items: DraftItem[] };

let draftKeySeed = 0;
const nextKey = () => `new-${(draftKeySeed += 1)}`;

function toDraft(template: Template | null): Draft {
  if (!template) return { id: null, name: '', items: [{ key: nextKey(), category: 'materials', label: '', required: true }] };
  return { id: template._id, name: template.name, items: template.items.map((item) => ({ key: item.itemId, itemId: item.itemId, category: item.category, label: item.label, required: item.required })) };
}

function ItemRow({
  item,
  index,
  count,
  disabled,
  errors,
  onChange,
  onRemove,
  onMove,
}: {
  item: DraftItem;
  index: number;
  count: number;
  disabled: boolean;
  errors: Record<string, string>;
  onChange: (next: DraftItem) => void;
  onRemove: () => void;
  onMove: (direction: -1 | 1) => void;
}) {
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `checklists.ui.${key}`, vars);
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: item.key, disabled });
  const labelId = `template-item-${item.key}-label`;
  const name = item.label || t('itemNumber', { number: index + 1 });
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={cn('grid grid-cols-[auto_1fr] gap-2 rounded-xl border bg-card p-2 sm:grid-cols-[auto_10rem_1fr_auto_auto]', isDragging && 'relative z-10 shadow-md')}
      data-testid={`template-item-${index}`}
    >
      <button
        type="button"
        ref={setActivatorNodeRef}
        className="row-span-3 inline-flex size-11 cursor-grab touch-none items-center justify-center rounded text-muted-foreground hover:bg-muted sm:row-span-1 sm:size-9"
        aria-label={t('dragItem', { label: name })}
        disabled={disabled}
        {...attributes}
        {...listeners}
      >
        <GripVerticalIcon className="size-4" aria-hidden />
      </button>
      <div>
        <Label htmlFor={`${labelId}-category`} className="sr-only">
          {t('categoryOf', { label: name })}
        </Label>
        <select
          id={`${labelId}-category`}
          className="h-10 w-full rounded-md border bg-background px-2 text-sm"
          value={item.category}
          disabled={disabled}
          onChange={(event) => onChange({ ...item, category: event.target.value as ChecklistCategory })}
          data-testid={`template-item-category-${index}`}
        >
          {CHECKLIST_CATEGORIES.map((category) => (
            <option key={category} value={category}>
              {translate(locale, `checklists.categories.${category}`)}
            </option>
          ))}
        </select>
      </div>
      <div className="space-y-1">
        <Label htmlFor={labelId} className="sr-only">
          {t('labelOf', { number: index + 1 })}
        </Label>
        <Input
          id={labelId}
          className="h-10"
          maxLength={CHECKLIST_LABEL_MAX}
          value={item.label}
          disabled={disabled}
          placeholder={t('labelPlaceholder')}
          aria-invalid={Boolean(errors.label)}
          onChange={(event) => onChange({ ...item, label: event.target.value })}
          data-testid={`template-item-label-${index}`}
        />
        {errors.label ? <p className="text-xs text-red-700 dark:text-red-300">{errors.label}</p> : null}
      </div>
      <div className="flex min-h-10 items-center gap-2">
        <Checkbox id={`${labelId}-required`} checked={item.required} disabled={disabled} onCheckedChange={(value) => onChange({ ...item, required: value === true })} />
        <Label htmlFor={`${labelId}-required`} className="font-normal">
          {t('required')}
        </Label>
      </div>
      <div className="flex items-center gap-1">
        <Button type="button" variant="ghost" size="sm" className="min-h-10 px-2" disabled={disabled || index === 0} aria-label={t('moveUp', { label: name })} onClick={() => onMove(-1)}>
          ↑
        </Button>
        <Button type="button" variant="ghost" size="sm" className="min-h-10 px-2" disabled={disabled || index === count - 1} aria-label={t('moveDown', { label: name })} onClick={() => onMove(1)}>
          ↓
        </Button>
        <Button type="button" variant="ghost" size="icon" className="size-10" disabled={disabled || count <= 1} aria-label={t('removeItem', { label: name })} onClick={onRemove}>
          <Trash2Icon className="size-4" aria-hidden />
        </Button>
      </div>
    </li>
  );
}

/**
 * M05/F4: checklist templates (GET /api/checklists/templates; create / edit / archive with checklists:manage). Items
 * are reordered with @dnd-kit (handle, keyboard) or the ↑ / ↓ buttons; existing items keep their itemId.
 */
export function ChecklistTemplates({ canManage }: { canManage: boolean }) {
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `checklists.ui.${key}`, vars);
  const { data, error, isLoading, mutate } = useSWR<{ success: boolean; items: Template[] }>('/api/checklists/templates', fetchJson, { revalidateOnFocus: false });
  const [draft, setDraft] = useState<Draft | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }), useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 6 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));
  const templates = (data?.items ?? []).filter((template) => !template.archivedAt);
  const selected = draft ?? (templates[0] ? toDraft(templates[0]) : null);

  function select(template: Template | null) {
    setErrors({});
    setFormError(null);
    setDraft(toDraft(template));
  }

  function updateItems(items: DraftItem[]) {
    if (!selected) return;
    setDraft({ ...selected, items });
  }

  function onDragEnd(event: DragEndEvent) {
    if (!selected || !event.over || event.active.id === event.over.id) return;
    const keys = selected.items.map((item) => item.key);
    updateItems(arrayMove(selected.items, keys.indexOf(String(event.active.id)), keys.indexOf(String(event.over.id))));
  }

  async function save() {
    if (!selected) return;
    setSaving(true);
    setErrors({});
    setFormError(null);
    const body = { name: selected.name, items: selected.items.map(({ itemId, category, label, required }) => ({ ...(itemId ? { itemId } : {}), category, label, required })) };
    const result = selected.id
      ? await sendBusinessRequest<{ item: Template }>(`/api/checklists/templates/${selected.id}`, 'PATCH', body)
      : await sendBusinessRequest<{ item: Template }>('/api/checklists/templates', 'POST', body);
    setSaving(false);
    if (!result.ok) {
      setErrors(apiFieldErrors(locale, result.errors));
      setFormError(apiMessageText(locale, result.message));
      return;
    }
    toast.success(t('saved'));
    setDraft(toDraft(result.data.item));
    void mutate();
  }

  async function archive() {
    if (!selected?.id) return;
    setSaving(true);
    const result = await sendBusinessRequest(`/api/checklists/templates/${selected.id}`, 'DELETE');
    setSaving(false);
    if (!result.ok) {
      toast.error(apiMessageText(locale, result.message));
      return;
    }
    toast.success(t('archived'));
    setDraft(null);
    void mutate();
  }

  if (error) {
    return (
      <div className="space-y-2">
        <ErrorMessage message={t('loadFailed')} />
        <Button type="button" variant="outline" size="sm" onClick={() => void mutate()}>
          {t('retry')}
        </Button>
      </div>
    );
  }
  if (isLoading && !data) {
    return <Skeleton className="h-72 w-full rounded-2xl" role="status" aria-busy="true" aria-label={t('loading')} />;
  }

  const itemErrors = (index: number) => {
    const prefix = `items.${index}.`;
    return Object.fromEntries(Object.entries(errors).filter(([key]) => key.startsWith(prefix)).map(([key, value]) => [key.slice(prefix.length), value]));
  };
  const selectedTemplate = templates.find((template) => template._id === selected?.id) ?? null;
  const disabled = saving || !canManage;

  return (
    <div className="space-y-4" data-testid="checklist-templates">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-lg font-semibold">{t('templatesTitle')}</h2>
          <p className="text-sm text-muted-foreground">{t('templatesSubtitle')}</p>
        </div>
        {canManage ? (
          <Button type="button" variant="outline" className="min-h-11 sm:min-h-9" onClick={() => select(null)} data-testid="checklist-template-new">
            <PlusIcon className="size-4" aria-hidden />
            {t('newTemplate')}
          </Button>
        ) : null}
      </div>

      {templates.length > 0 ? (
        <div className="flex flex-wrap gap-2" role="group" aria-label={t('templatesTitle')}>
          {templates.map((template) => (
            <Button
              key={template._id}
              type="button"
              size="sm"
              variant={selected?.id === template._id ? 'default' : 'outline'}
              aria-pressed={selected?.id === template._id}
              className="min-h-11 sm:min-h-8"
              onClick={() => select(template)}
              data-testid={`checklist-template-${template._id}`}
            >
              {template.name}
              {template.isDefault ? <span className="text-[10px] font-semibold uppercase opacity-80">· {t('default')}</span> : null}
            </Button>
          ))}
        </div>
      ) : null}

      {!selected ? (
        <EmptyState message={t('emptyTemplates')} />
      ) : (
        <section className="space-y-3 rounded-2xl border bg-muted/20 p-3" aria-labelledby="template-editor-title">
          <h3 id="template-editor-title" className="text-base font-semibold">
            {selected.id ? t('editTemplate') : t('newTemplate')}
          </h3>
          <div className="space-y-1.5 sm:max-w-md">
            <Label htmlFor="template-name">{t('name')}</Label>
            <Input
              id="template-name"
              maxLength={CHECKLIST_TEMPLATE_NAME_MAX}
              value={selected.name}
              disabled={disabled}
              aria-invalid={Boolean(errors.name)}
              onChange={(event) => setDraft({ ...selected, name: event.target.value })}
              data-testid="checklist-template-name"
            />
            {errors.name ? <p className="text-xs text-red-700 dark:text-red-300">{errors.name}</p> : null}
          </div>
          <DndContext
            sensors={sensors}
            collisionDetection={closestCenter}
            onDragEnd={onDragEnd}
            accessibility={sortableAccessibility(locale, (id) => selected.items.find((item) => item.key === String(id))?.label || String(id))}
          >
            <SortableContext items={selected.items.map((item) => item.key)} strategy={verticalListSortingStrategy}>
              <ul className="space-y-2" aria-label={t('items')}>
                {selected.items.map((item, index) => (
                  <ItemRow
                    key={item.key}
                    item={item}
                    index={index}
                    count={selected.items.length}
                    disabled={disabled}
                    errors={itemErrors(index)}
                    onChange={(next) => updateItems(selected.items.map((entry, position) => (position === index ? next : entry)))}
                    onRemove={() => updateItems(selected.items.filter((_, position) => position !== index))}
                    onMove={(direction) => updateItems(arrayMove(selected.items, index, index + direction))}
                  />
                ))}
              </ul>
            </SortableContext>
          </DndContext>
          {errors.items ? <p className="text-xs text-red-700 dark:text-red-300">{errors.items}</p> : null}
          {formError && Object.keys(errors).length === 0 ? (
            <p className="text-sm text-red-700 dark:text-red-300" role="alert">
              {formError}
            </p>
          ) : null}
          {canManage ? (
            <div className="flex flex-wrap justify-between gap-2">
              <Button
                type="button"
                variant="outline"
                className="min-h-11 sm:min-h-9"
                disabled={disabled || selected.items.length >= CHECKLIST_TEMPLATE_ITEMS_MAX}
                onClick={() => updateItems([...selected.items, { key: nextKey(), category: selected.items[selected.items.length - 1]?.category ?? 'materials', label: '', required: true }])}
                data-testid="checklist-template-add-item"
              >
                <PlusIcon className="size-4" aria-hidden />
                {t('addItem')}
              </Button>
              <div className="flex gap-2">
                {selectedTemplate && !selectedTemplate.isDefault ? (
                  <Button type="button" variant="outline" className="min-h-11 sm:min-h-9" disabled={disabled} onClick={() => void archive()} data-testid="checklist-template-archive">
                    <ArchiveIcon className="size-4" aria-hidden />
                    {t('archive')}
                  </Button>
                ) : null}
                <Button type="button" className="min-h-11 sm:min-h-9" disabled={disabled} onClick={() => void save()} data-testid="checklist-template-save">
                  {saving ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : null}
                  {t('save')}
                </Button>
              </div>
            </div>
          ) : null}
        </section>
      )}
    </div>
  );
}
