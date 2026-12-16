'use client';

import { useMemo, useState } from 'react';

import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  PointerSensor,
  TouchSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core';
import { restrictToVerticalAxis } from '@dnd-kit/modifiers';
import { arrayMove, SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { GripVerticalIcon, InfoIcon, PencilIcon, PlusIcon, ArchiveIcon, ArchiveRestoreIcon } from 'lucide-react';
import { toast } from 'sonner';

import { CustomFieldDefinitionForm, type DefinitionFormSubmit } from '@/components/custom-fields/CustomFieldDefinitionForm';
import { useLocale } from '@/components/providers/locale-provider';
import EmptyState from '@/components/ui/EmptyState';
import ErrorMessage from '@/components/ui/ErrorMessage';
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
import { sortableAccessibility } from '@/components/dnd/sortable-accessibility';
import { Drawer, DrawerContent, DrawerDescription, DrawerHeader, DrawerTitle } from '@/components/ui/drawer';
import { Label } from '@/components/ui/label';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useIsMobile } from '@/hooks/use-mobile';
import { useBusinessCenterAvailable } from '@/hooks/useBusinessCenterAvailable';
import { useAuthMe } from '@/hooks/useAuthMe';
import { useCustomFields, type CustomFieldDefinitionItem } from '@/hooks/useCustomFields';
import { CUSTOM_FIELD_ENTITIES, type CustomFieldEntity } from '@/lib/custom-fields/constants';
import { usesVehicles } from '@/lib/industry/modules';
import { resolveTranslatedText, translate } from '@/lib/i18n/messages';
import { hasModuleActionAccess } from '@/lib/route-access';
import { cn } from '@/lib/utils';

type Locale = 'en' | 'fr';
type ApiIssue = { field?: string; message: string };

/** Entities whose records arrive with M03 (Business Center). */
const BUSINESS_CENTER_ENTITIES = new Set<CustomFieldEntity>(['project', 'task']);
const FLAG_KEYS = ['showInForm', 'showInList', 'filterable', 'showOnPdf', 'includeInExport'] as const;

async function sendJson(url: string, method: string, body?: unknown): Promise<{ ok: boolean; issues: ApiIssue[]; message: string }> {
  const response = await fetch(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const payload = (await response.json().catch(() => ({}))) as { message?: string; errors?: Array<{ field: string; message: string }> };
  const issues = (payload.errors ?? []).map((error) => ({ field: error.field, message: error.message }));
  return { ok: response.ok, issues, message: payload.message ?? '' };
}

function FieldRow({
  definition,
  locale,
  canManage,
  sortable,
  onEdit,
  onArchive,
  onRestore,
}: {
  definition: CustomFieldDefinitionItem;
  locale: Locale;
  canManage: boolean;
  sortable: boolean;
  onEdit: () => void;
  onArchive: () => void;
  onRestore: () => void;
}) {
  const t = (key: string, replacements?: Record<string, string>) => translate(locale, `customFields.ui.${key}`, replacements);
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({
    id: definition._id,
    disabled: !sortable,
  });
  const label = definition.label[locale] || definition.label.en;
  const archived = Boolean(definition.archivedAt);

  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      data-testid={`cf-row-${definition.key}`}
      className={cn(
        'flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-border/60 bg-card p-3 shadow-sm sm:flex-nowrap',
        isDragging && 'relative z-10 shadow-md',
        archived && 'opacity-70'
      )}
    >
      {sortable ? (
        <button
          type="button"
          ref={setActivatorNodeRef}
          className="flex size-11 shrink-0 cursor-grab touch-none items-center justify-center rounded-md text-muted-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:cursor-grabbing"
          aria-label={t('dragHandle', { label })}
          data-testid={`cf-drag-${definition.key}`}
          {...attributes}
          {...listeners}
        >
          <GripVerticalIcon className="size-4" aria-hidden />
        </button>
      ) : null}
      <div className="min-w-0 flex-1 basis-40">
        <div className="flex flex-wrap items-center gap-2">
          <span className="truncate font-medium">{label}</span>
          <Badge variant="secondary">{t(`types.${definition.type}`)}</Badge>
          {definition.required ? <Badge variant="outline">{t('required')}</Badge> : null}
          {archived ? <Badge variant="outline">{t('archived')}</Badge> : null}
        </div>
        <p className="mt-0.5 font-mono text-xs text-muted-foreground">{definition.key}</p>
        <div className="mt-1.5 flex flex-wrap gap-1" aria-label={t('settings')}>
          {FLAG_KEYS.filter((flag) => definition[flag]).map((flag) => (
            <span key={flag} className="rounded-full bg-muted px-2 py-0.5 text-[11px] text-foreground/80">
              {t(`flags.${flag}`)}
            </span>
          ))}
        </div>
      </div>
      {canManage ? (
        <div className="ml-auto flex shrink-0 gap-1">
          {!archived ? (
            <>
              <Button type="button" variant="ghost" size="sm" onClick={onEdit} data-testid={`cf-edit-${definition.key}`}>
                <PencilIcon className="size-4" aria-hidden /> {t('edit')}
              </Button>
              <Button type="button" variant="ghost" size="sm" onClick={onArchive} data-testid={`cf-archive-${definition.key}`}>
                <ArchiveIcon className="size-4" aria-hidden /> {t('archive')}
              </Button>
            </>
          ) : (
            <Button type="button" variant="ghost" size="sm" onClick={onRestore} data-testid={`cf-restore-${definition.key}`}>
              <ArchiveRestoreIcon className="size-4" aria-hidden /> {t('restore')}
            </Button>
          )}
        </div>
      ) : null}
    </li>
  );
}

function EntityPanel({ entity, locale, canManage }: { entity: CustomFieldEntity; locale: Locale; canManage: boolean }) {
  const t = (key: string, replacements?: Record<string, string>) => translate(locale, `customFields.ui.${key}`, replacements);
  const tr = (message: string, fallbackKey: string) => resolveTranslatedText(locale, message, t(fallbackKey));
  const isMobile = useIsMobile();
  const [showArchived, setShowArchived] = useState(false);
  const { definitions, isLoading, error, mutate } = useCustomFields(entity, { includeArchived: showArchived });
  const [order, setOrder] = useState<string[] | null>(null);
  const [editing, setEditing] = useState<CustomFieldDefinitionItem | null | undefined>(undefined);
  const [archiving, setArchiving] = useState<CustomFieldDefinitionItem | null>(null);

  const active = useMemo(() => {
    const list = definitions.filter((definition) => !definition.archivedAt);
    if (!order) return list;
    const position = new Map(order.map((id, index) => [id, index]));
    return [...list].sort((a, b) => (position.get(a._id) ?? 0) - (position.get(b._id) ?? 0));
  }, [definitions, order]);
  const archived = definitions.filter((definition) => definition.archivedAt);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 150, tolerance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );

  async function handleDragEnd(event: DragEndEvent) {
    if (!event.over || event.active.id === event.over.id) return;
    const ids = active.map((definition) => definition._id);
    const next = arrayMove(ids, ids.indexOf(String(event.active.id)), ids.indexOf(String(event.over.id)));
    setOrder(next);
    const result = await sendJson('/api/custom-fields/reorder', 'PUT', { entity, orderedIds: next });
    if (!result.ok) {
      setOrder(null);
      toast.error(tr(result.message, 'reorderFailed'));
      return;
    }
    toast.success(t('reorderSaved'));
    await mutate();
    setOrder(null);
  }

  async function handleSubmit(submit: DefinitionFormSubmit): Promise<ApiIssue[] | null> {
    const result =
      submit.mode === 'create'
        ? await sendJson('/api/custom-fields', 'POST', submit.body)
        : await sendJson(`/api/custom-fields/${editing?._id}`, 'PATCH', submit.body);
    if (!result.ok) {
      const issues = result.issues.length > 0 ? result.issues : /duplicateKey/.test(result.message) ? [{ field: 'key', message: result.message }] : [];
      toast.error(tr(result.message, 'saveFailed'));
      return issues;
    }
    toast.success(t(submit.mode === 'create' ? 'created' : 'updated'));
    setEditing(undefined);
    await mutate();
    return null;
  }

  async function setArchivedState(definition: CustomFieldDefinitionItem, archive: boolean) {
    const result = await sendJson(`/api/custom-fields/${definition._id}/${archive ? 'archive' : 'restore'}`, 'POST');
    if (!result.ok) {
      toast.error(tr(result.message, 'saveFailed'));
      return;
    }
    toast.success(t(archive ? 'archivedToast' : 'restoredToast'));
    await mutate();
  }

  const formOpen = editing !== undefined;
  const formTitle = editing ? t('editTitle') : t('createTitle');
  const form = formOpen ? (
    <CustomFieldDefinitionForm
      key={editing?._id ?? 'new'}
      entity={entity}
      locale={locale}
      definition={editing}
      onSubmit={handleSubmit}
      onCancel={() => setEditing(undefined)}
    />
  ) : null;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Switch id={`cf-show-archived-${entity}`} checked={showArchived} onCheckedChange={setShowArchived} />
          <Label htmlFor={`cf-show-archived-${entity}`} className="text-sm font-normal">
            {t('showArchived')}
          </Label>
        </div>
        {canManage ? (
          <Button type="button" onClick={() => setEditing(null)} data-testid="cf-add">
            <PlusIcon className="size-4" aria-hidden /> {t('add')}
          </Button>
        ) : null}
      </div>

      {isLoading ? (
        <div className="space-y-2" aria-busy="true">
          {[0, 1, 2].map((index) => (
            <Skeleton key={index} className="h-20 w-full rounded-xl" />
          ))}
        </div>
      ) : error ? (
        <div className="space-y-2">
          <ErrorMessage message={t('loadFailed')} />
          <Button type="button" variant="outline" size="sm" onClick={() => void mutate()}>
            {t('retry')}
          </Button>
        </div>
      ) : active.length === 0 && archived.length === 0 ? (
        <EmptyState message={t('empty')} actionLabel={canManage ? t('add') : undefined} onAction={canManage ? () => setEditing(null) : undefined} />
      ) : (
        <>
          <DndContext
            sensors={sensors}
            collisionDetection={closestCenter}
            modifiers={[restrictToVerticalAxis]}
            accessibility={sortableAccessibility(locale, (id) => {
              const definition = active.find((item) => item._id === String(id));
              return definition ? definition.label[locale] || definition.label.en : String(id);
            })}
            onDragEnd={(event) => void handleDragEnd(event)}
          >
            <SortableContext items={active.map((definition) => definition._id)} strategy={verticalListSortingStrategy}>
              <ul className="space-y-2">
                {active.map((definition) => (
                  <FieldRow
                    key={definition._id}
                    definition={definition}
                    locale={locale}
                    canManage={canManage}
                    sortable={canManage && active.length > 1}
                    onEdit={() => setEditing(definition)}
                    onArchive={() => setArchiving(definition)}
                    onRestore={() => undefined}
                  />
                ))}
              </ul>
            </SortableContext>
          </DndContext>
          {archived.length > 0 ? (
            <ul className="space-y-2">
              {archived.map((definition) => (
                <FieldRow
                  key={definition._id}
                  definition={definition}
                  locale={locale}
                  canManage={canManage}
                  sortable={false}
                  onEdit={() => undefined}
                  onArchive={() => undefined}
                  onRestore={() => void setArchivedState(definition, false)}
                />
              ))}
            </ul>
          ) : null}
        </>
      )}

      {isMobile ? (
        <Drawer open={formOpen} onOpenChange={(open) => !open && setEditing(undefined)}>
          <DrawerContent className="h-[calc(var(--app-viewport-height)-0.75rem)]">
            <DrawerHeader>
              <DrawerTitle>{formTitle}</DrawerTitle>
              <DrawerDescription>{t('formDescription')}</DrawerDescription>
            </DrawerHeader>
            {form}
          </DrawerContent>
        </Drawer>
      ) : (
        <Sheet open={formOpen} onOpenChange={(open) => !open && setEditing(undefined)}>
          <SheetContent side="right" className="w-full gap-0 sm:max-w-2xl data-[side=right]:sm:max-w-2xl">
            <SheetHeader>
              <SheetTitle>{formTitle}</SheetTitle>
              <SheetDescription>{t('formDescription')}</SheetDescription>
            </SheetHeader>
            {form}
          </SheetContent>
        </Sheet>
      )}

      <AlertDialog open={Boolean(archiving)} onOpenChange={(open) => !open && setArchiving(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('archiveTitle')}</AlertDialogTitle>
            <AlertDialogDescription>{t('archiveDescription')}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('cancel')}</AlertDialogCancel>
            <AlertDialogAction
              data-testid="cf-archive-confirm"
              onClick={() => {
                if (archiving) void setArchivedState(archiving, true);
                setArchiving(null);
              }}
            >
              {t('archive')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

export default function CustomFieldsSettingsPage() {
  const { locale } = useLocale();
  const { user } = useAuthMe();
  const t = (key: string) => translate(locale, `customFields.ui.${key}`);
  const canManage = hasModuleActionAccess({ role: user?.role, modulePermissions: user?.modulePermissions, moduleKey: 'customFields', action: 'manage' });
  const [entity, setEntity] = useState<CustomFieldEntity>('client');
  const businessCenter = useBusinessCenterAvailable(BUSINESS_CENTER_ENTITIES.has(entity));
  // Vehicle fields: garages only (industry capability "vehicles").
  const entities = CUSTOM_FIELD_ENTITIES.filter((item) => item !== 'vehicle' || usesVehicles(user));

  return (
    <div className="space-y-5">
      <div className="space-y-1">
        <h2 className="text-lg font-semibold">{t('pageTitle')}</h2>
        <p className="text-sm text-muted-foreground">{t('pageDescription')}</p>
        {user && !canManage ? (
          <p className="flex items-center gap-1.5 text-sm text-muted-foreground" data-testid="cf-read-only">
            <InfoIcon className="size-4" aria-hidden /> {t('readOnly')}
          </p>
        ) : null}
      </div>

      <Tabs value={entity} onValueChange={(value) => setEntity(value as CustomFieldEntity)}>
        <div className="no-scrollbar -mx-1 overflow-x-auto px-1">
          <TabsList className="w-max">
            {entities.map((item) => (
              <TabsTrigger key={item} value={item} data-testid={`cf-tab-${item}`}>
                {t(`entities.${item}`)}
              </TabsTrigger>
            ))}
          </TabsList>
        </div>
        {entities.map((item) => (
          <TabsContent key={item} value={item} className="pt-3">
            {BUSINESS_CENTER_ENTITIES.has(item) && businessCenter !== true ? (
              businessCenter === null ? (
                <Skeleton className="h-20 w-full rounded-xl" />
              ) : (
                <EmptyState message={t('businessCenterUnavailable')} />
              )
            ) : entity === item ? (
              <EntityPanel entity={item} locale={locale} canManage={canManage} />
            ) : null}
          </TabsContent>
        ))}
      </Tabs>
    </div>
  );
}
