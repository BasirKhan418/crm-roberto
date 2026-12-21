'use client';

import { useState } from 'react';

import { Loader2Icon, MoreHorizontalIcon, PencilIcon, PlusIcon, Trash2Icon } from 'lucide-react';
import { toast } from 'sonner';

import { useLocale } from '@/components/providers/locale-provider';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { apiFieldErrors, apiMessageText, sendBusinessRequest } from '@/hooks/business-query';
import { categoryTree, type DocumentCategoryItem, type DocumentCategoryScope } from '@/hooks/useDocumentCategories';
import { translate } from '@/lib/i18n/messages';
import { cn } from '@/lib/utils';

export type CategorySelection = { root: string | null; child: string | null };
/** "" = all, "none" = « Autres », else a category id (a root includes its sub-categories). */
export const selectedCategoryParam = (selection: CategorySelection) => selection.child ?? selection.root ?? '';

type Permissions = { canCreate: boolean; canEdit: boolean; canDelete: boolean };

/**
 * Client spec 21 Dec 2026 §3.7: categories as tabs at the top (« Tous », each category with its count, « Autres »),
 * sub-categories as chips under the selected one, « + Nouvelle catégorie », rename and delete (its documents go to
 * « Autres »).
 */
export function DocumentCategoryTabs({
  scope,
  categories,
  uncategorised,
  total,
  selection,
  onSelect,
  onChanged,
  permissions,
  testScope = 'doc',
}: {
  scope: DocumentCategoryScope;
  categories: DocumentCategoryItem[];
  uncategorised: number;
  total: number;
  selection: CategorySelection;
  onSelect: (selection: CategorySelection) => void;
  onChanged: () => void;
  permissions: Permissions;
  testScope?: string;
}) {
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `documentCategories.ui.${key}`, vars);
  const tree = categoryTree(categories);
  const root = tree.find((item) => item._id === selection.root) ?? null;
  const [editor, setEditor] = useState<{ mode: 'create' | 'createSub' | 'rename'; target: DocumentCategoryItem | null } | null>(null);
  const [toDelete, setToDelete] = useState<(DocumentCategoryItem & { totalCount?: number }) | null>(null);
  const [deleting, setDeleting] = useState(false);

  const tab = (key: string, label: string, count: number, active: boolean, onClick: () => void) => (
    <button
      key={key}
      type="button"
      role="tab"
      aria-selected={active}
      onClick={onClick}
      className={cn(
        'inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-lg border px-3 text-sm font-medium sm:min-h-9',
        active ? 'border-primary bg-primary text-primary-foreground' : 'bg-card text-foreground hover:bg-muted/60'
      )}
      data-testid={`${testScope}-cat-tab-${key}`}
    >
      {label}
      <span className={cn('rounded-full px-1.5 text-xs tabular-nums', active ? 'bg-primary-foreground/20' : 'bg-muted text-muted-foreground')}>{count}</span>
    </button>
  );

  async function remove() {
    if (!toDelete) return;
    setDeleting(true);
    const result = await sendBusinessRequest(`/api/document-categories/${toDelete._id}`, 'DELETE');
    setDeleting(false);
    if (!result.ok) {
      toast.error(apiMessageText(locale, result.message));
      return;
    }
    toast.success(t('deleted'));
    if (selection.root === toDelete._id) onSelect({ root: null, child: null });
    else if (selection.child === toDelete._id) onSelect({ root: selection.root, child: null });
    setToDelete(null);
    onChanged();
  }

  const manageMenu = (item: DocumentCategoryItem & { totalCount?: number }) =>
    permissions.canEdit || permissions.canDelete ? (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button type="button" variant="ghost" size="icon" className="size-11 shrink-0 sm:size-9" aria-label={t('manage', { name: item.label })} data-testid={`${testScope}-cat-manage-${item._id}`}>
            <MoreHorizontalIcon className="size-4" aria-hidden />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {permissions.canEdit ? (
            <DropdownMenuItem onSelect={() => setEditor({ mode: 'rename', target: item })} data-testid={`${testScope}-cat-rename`}>
              <PencilIcon className="size-4" aria-hidden />
              {t('rename')}
            </DropdownMenuItem>
          ) : null}
          {permissions.canDelete ? (
            <DropdownMenuItem className="text-rose-700 focus:text-rose-700" onSelect={() => setToDelete(item)} data-testid={`${testScope}-cat-delete`}>
              <Trash2Icon className="size-4" aria-hidden />
              {t('delete')}
            </DropdownMenuItem>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
    ) : null;

  const deleteCount = toDelete ? (toDelete.totalCount ?? toDelete.documentCount) : 0;
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2">
        <div className="flex min-w-0 flex-1 gap-2 overflow-x-auto pb-1" role="tablist" aria-label={t('tabsLabel')}>
          {tab('all', t('all'), total, selection.root === null, () => onSelect({ root: null, child: null }))}
          {tree.map((item) => tab(item._id, item.label, item.totalCount, selection.root === item._id, () => onSelect({ root: item._id, child: null })))}
          {tab('none', t('others'), uncategorised, selection.root === 'none', () => onSelect({ root: 'none', child: null }))}
        </div>
        {permissions.canCreate ? (
          <Button type="button" variant="outline" className="min-h-11 shrink-0 sm:min-h-9" onClick={() => setEditor({ mode: 'create', target: null })} data-testid={`${testScope}-cat-new`}>
            <PlusIcon className="size-4" aria-hidden />
            {t('newCategory')}
          </Button>
        ) : null}
      </div>
      {root ? (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border bg-muted/30 p-2" data-testid={`${testScope}-cat-subtabs`}>
          <div className="flex min-w-0 flex-1 flex-wrap gap-1.5" role="tablist" aria-label={t('subTabsLabel', { name: root.label })}>
            <button
              type="button"
              role="tab"
              aria-selected={selection.child === null}
              onClick={() => onSelect({ root: root._id, child: null })}
              className={cn('min-h-9 rounded-full border px-3 text-xs font-medium', selection.child === null ? 'border-primary bg-primary/10 text-primary' : 'bg-card hover:bg-muted/60')}
            >
              {t('allSub', { name: root.label })}
            </button>
            {root.children.map((child) => (
              <span key={child._id} className="inline-flex items-center">
                <button
                  type="button"
                  role="tab"
                  aria-selected={selection.child === child._id}
                  onClick={() => onSelect({ root: root._id, child: child._id })}
                  className={cn('min-h-9 rounded-full border px-3 text-xs font-medium', selection.child === child._id ? 'border-primary bg-primary/10 text-primary' : 'bg-card hover:bg-muted/60')}
                  data-testid={`${testScope}-cat-sub-${child._id}`}
                >
                  {t('count', { name: child.label, count: child.documentCount })}
                </button>
                {selection.child === child._id ? manageMenu(child) : null}
              </span>
            ))}
            {permissions.canCreate ? (
              <Button type="button" variant="ghost" size="sm" className="min-h-9" onClick={() => setEditor({ mode: 'createSub', target: root })} data-testid={`${testScope}-cat-new-sub`}>
                <PlusIcon className="size-3.5" aria-hidden />
                {t('newSubCategory')}
              </Button>
            ) : null}
          </div>
          {manageMenu(root)}
        </div>
      ) : null}

      {editor ? (
        <CategoryEditor
          scope={scope}
          mode={editor.mode}
          target={editor.target}
          onClose={() => setEditor(null)}
          onSaved={(created) => {
            setEditor(null);
            onChanged();
            if (created) onSelect(created.parentId ? { root: created.parentId, child: created._id } : { root: created._id, child: null });
          }}
        />
      ) : null}
      <AlertDialog open={toDelete !== null} onOpenChange={(open) => (!open ? setToDelete(null) : undefined)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{toDelete ? t('deleteTitle', { name: toDelete.label }) : ''}</AlertDialogTitle>
            <AlertDialogDescription>{deleteCount > 0 ? t('deleteBody', { count: deleteCount }) : t('deleteBodyEmpty')}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>{t('cancel')}</AlertDialogCancel>
            <AlertDialogAction
              className="bg-rose-700 text-white hover:bg-rose-800"
              disabled={deleting}
              onClick={(event) => {
                event.preventDefault();
                void remove();
              }}
              data-testid={`${testScope}-cat-delete-confirm`}
            >
              {deleting ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : null}
              {t('deleteConfirm')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function CategoryEditor({
  scope,
  mode,
  target,
  onClose,
  onSaved,
}: {
  scope: DocumentCategoryScope;
  mode: 'create' | 'createSub' | 'rename';
  target: DocumentCategoryItem | null;
  onClose: () => void;
  onSaved: (created: DocumentCategoryItem | null) => void;
}) {
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `documentCategories.ui.${key}`, vars);
  const [name, setName] = useState(mode === 'rename' ? (target?.label ?? '') : '');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function save() {
    if (!name.trim()) {
      setError(translate(locale, 'documentCategories.validation.nameRequired'));
      return;
    }
    setBusy(true);
    const result =
      mode === 'rename'
        ? await sendBusinessRequest(`/api/document-categories/${target?._id}`, 'PATCH', { name: name.trim() })
        : await sendBusinessRequest<{ item: DocumentCategoryItem }>('/api/document-categories', 'POST', { scope, name: name.trim(), parentId: mode === 'createSub' ? target?._id : null });
    setBusy(false);
    if (!result.ok) {
      const fields = apiFieldErrors(locale, result.errors);
      setError(fields.name || apiMessageText(locale, result.message));
      return;
    }
    if (mode === 'rename') {
      toast.success(t('renamed'));
      onSaved(null);
    } else {
      toast.success(t('created', { name: name.trim() }));
      onSaved((result.data as { item: DocumentCategoryItem }).item);
    }
  }

  const title = mode === 'rename' ? t('renameTitle') : mode === 'createSub' ? t('createSubTitle', { name: target?.label ?? '' }) : t('createTitle');
  return (
    <Dialog open onOpenChange={(open) => (!open ? onClose() : undefined)}>
      <DialogContent className="sm:max-w-md" data-testid="doc-cat-editor">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        <form
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <div className="space-y-1.5">
            <Label htmlFor="doc-cat-name">{t('name')}</Label>
            <Input id="doc-cat-name" autoFocus value={name} maxLength={60} placeholder={t('namePlaceholder')} aria-invalid={Boolean(error) || undefined} onChange={(event) => setName(event.target.value)} data-testid="doc-cat-name" />
            {error ? <p className="text-sm text-rose-700">{error}</p> : null}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
              {t('cancel')}
            </Button>
            <Button type="submit" disabled={busy} data-testid="doc-cat-save">
              {busy ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : null}
              {mode === 'rename' ? t('save') : t('create')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Category <select> of an upload / an edit: the area's categories (sub-categories indented) + « Autres ». */
export function DocumentCategorySelect({ id, categories, value, onChange, testId }: { id: string; categories: DocumentCategoryItem[]; value: string; onChange: (value: string) => void; testId?: string }) {
  const { locale } = useLocale();
  const tree = categoryTree(categories);
  return (
    <select id={id} className="h-11 w-full rounded-md border bg-background px-2 text-sm sm:h-9" value={value} onChange={(event) => onChange(event.target.value)} data-testid={testId}>
      <option value="">{translate(locale, 'documentCategories.ui.noCategory')}</option>
      {tree.map((root) => [
        <option key={root._id} value={root._id}>
          {root.label}
        </option>,
        ...root.children.map((child) => (
          <option key={child._id} value={child._id}>
            {`${root.label} › ${child.label}`}
          </option>
        )),
      ])}
    </select>
  );
}
