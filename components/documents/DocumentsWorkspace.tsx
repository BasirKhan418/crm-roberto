'use client';

import { useState } from 'react';

import { ArchiveIcon, DownloadIcon, FileIcon, FileImageIcon, FileSpreadsheetIcon, FileTextIcon, LayoutGridIcon, ListIcon, PencilRulerIcon, SearchIcon, UploadIcon, type LucideIcon } from 'lucide-react';

import { useLocale } from '@/components/providers/locale-provider';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import EmptyState from '@/components/ui/EmptyState';
import ErrorMessage from '@/components/ui/ErrorMessage';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useClients } from '@/hooks/useClients';
import { useDocumentCategories, type DocumentCategoryScope } from '@/hooks/useDocumentCategories';
import { useDocuments, type DocumentListItem } from '@/hooks/useDocuments';
import { useIsMobile } from '@/hooks/use-mobile';
import { useProjects } from '@/hooks/useProjects';
import { formatDateTime } from '@/lib/business-center/format';
import { fileKind, type FileKind } from '@/lib/documents/format';
import { translate } from '@/lib/i18n/messages';
import { cn } from '@/lib/utils';

import { DocumentCategoryTabs, selectedCategoryParam, type CategorySelection } from './DocumentCategoryTabs';
import { DocumentUploadPanel } from './DocumentUploadPanel';
import { DocumentVersionsPanel } from './DocumentVersionsPanel';

const VIEW_KEY = 'crm.documents.viewMode.v1';
const KIND_ICON: Record<FileKind, LucideIcon> = {
  pdf: FileTextIcon,
  image: FileImageIcon,
  sheet: FileSpreadsheetIcon,
  text: FileTextIcon,
  archive: ArchiveIcon,
  drawing: PencilRulerIcon,
  other: FileIcon,
};

export type DocumentPermissions = { canCreate: boolean; canEdit: boolean; canDelete: boolean; canViewProjects: boolean; canViewClients: boolean };

function ClientFilter({ value, onChange, label, allLabel }: { value: string; onChange: (value: string) => void; label: string; allLabel: string }) {
  const { clients } = useClients();
  return (
    <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
      {label}
      <select className="h-11 rounded-md border bg-background px-2 text-sm text-foreground sm:h-9" value={value} onChange={(event) => onChange(event.target.value)} data-testid="doc-filter-client">
        <option value="">{allLabel}</option>
        {clients.map((client) => (
          <option key={client._id} value={client._id}>
            {client.fullName}
          </option>
        ))}
      </select>
    </label>
  );
}

/**
 * M03/F5: documents list/grid with filters (project, client, category, search), upload, versions and sharing.
 * Used by /documents and (with `projectId`) by the project Documents tab. Legacy client attachments are listed
 * read-only with a "Legacy" badge (D31).
 */
export function DocumentsWorkspace({ projectId = null, permissions, testScope = 'doc' }: { projectId?: string | null; permissions: DocumentPermissions; testScope?: string }) {
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `documents.ui.${key}`, vars);
  const isMobile = useIsMobile();
  const [search, setSearch] = useState('');
  // Client spec 21 Dec 2026 §3.7: two separate areas (company / site documents), category tabs, sort.
  const [areaChoice, setAreaChoice] = useState<DocumentCategoryScope>('company');
  const area: DocumentCategoryScope = projectId ? 'project' : areaChoice;
  const [selection, setSelection] = useState<CategorySelection>({ root: null, child: null });
  const [sort, setSort] = useState<'recent' | 'oldest' | 'name'>('recent');
  const [project, setProject] = useState('');
  const [client, setClient] = useState('');
  const [view, setView] = useState<'list' | 'grid'>(() => {
    try {
      return typeof window !== 'undefined' && window.localStorage.getItem(VIEW_KEY) === 'grid' ? 'grid' : 'list';
    } catch {
      return 'list';
    }
  });
  const [uploadOpen, setUploadOpen] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const { projects } = useProjects({ limit: 100, sortBy: 'number', sortOrder: 'desc' }, permissions.canViewProjects && !projectId);
  const effectiveProject = projectId ?? (area === 'project' ? project || undefined : undefined);
  const categoryParam = selectedCategoryParam(selection);
  const params = { area, projectId: effectiveProject, clientId: client || undefined, categoryId: categoryParam || undefined, sort, search: search.trim() || undefined, limit: 100 };
  const { documents, pagination, isLoading, error, mutate: mutateDocuments } = useDocuments(params);
  const { categories, uncategorised, total, isLoading: categoriesLoading, mutate: mutateCategories } = useDocumentCategories(area, effectiveProject ?? null);
  const mutate = () => Promise.all([mutateDocuments(), mutateCategories()]);
  const categoryLabel = (item: DocumentListItem) => categories.find((row) => row._id === item.categoryId)?.label ?? (categoriesLoading ? '…' : translate(locale, 'documentCategories.ui.others'));
  const filtered = Boolean(params.clientId || params.categoryId || params.search || (!projectId && params.projectId));

  function changeArea(next: DocumentCategoryScope) {
    setAreaChoice(next);
    setSelection({ root: null, child: null });
    setProject('');
  }
  const projectOptions = permissions.canViewProjects ? projects.map((row) => ({ _id: row._id, number: row.number, name: row.name })) : null;

  function changeView(next: 'list' | 'grid') {
    setView(next);
    try {
      window.localStorage.setItem(VIEW_KEY, next);
    } catch {
      // storage unavailable
    }
  }

  const linked = (item: DocumentListItem) => [item.project?.label, item.client?.label, item.supplier?.label].filter(Boolean).join(' · ');
  const updated = (item: DocumentListItem) => (item.updatedAt ? t('updatedBy', { name: item.updatedBy?.name ?? '—', date: formatDateTime(locale, item.updatedAt) }) : '');
  const kindIcon = (item: DocumentListItem) => {
    const Icon = KIND_ICON[fileKind(item.mimeType, item.fileName)];
    return <Icon className="size-5 shrink-0 text-muted-foreground" aria-hidden />;
  };
  const nameCell = (item: DocumentListItem) =>
    item.source === 'document' ? (
      <button type="button" className="min-h-11 text-left font-medium text-primary hover:underline sm:min-h-0" onClick={() => setOpenId(item._id)} aria-label={t('open', { name: item.name })} data-testid={`doc-open-${item._id}`}>
        {item.name}
      </button>
    ) : (
      <span className="font-medium">{item.name}</span>
    );
  // M04/F4: a tender's original file (category tender_original, server-only, M04-D22) gets a visible badge.
  const tenderBadge = (item: DocumentListItem) =>
    item.category === 'tender_original' ? (
      <Badge variant="secondary" data-testid={`doc-tender-original-${item._id}`}>
        {translate(locale, 'quoteProject.ui.originalTenderBadge')}
      </Badge>
    ) : null;

  const legacyBadge = (item: DocumentListItem) =>
    item.source === 'client_attachment' ? (
      <Badge variant="outline" title={t('legacyHint')} data-testid={`doc-legacy-${item._id}`}>
        {t('legacy')}
      </Badge>
    ) : null;
  const downloadLink = (item: DocumentListItem) =>
    item.downloadUrl ? (
      <Button asChild variant="ghost" size="icon" className="size-11 sm:size-8">
        <a href={item.downloadUrl} aria-label={`${t('download')} ${item.name}`} data-testid={`doc-download-${item._id}`}>
          <DownloadIcon className="size-4" aria-hidden />
        </a>
      </Button>
    ) : null;

  return (
    <div className="space-y-3" data-testid={`${testScope}-workspace`}>
      {!projectId ? (
        <div className="inline-flex rounded-lg border bg-background p-1" role="tablist" aria-label={translate(locale, 'documentCategories.ui.areaLabel')}>
          {(['company', 'project'] as const).map((value) => (
            <Button
              key={value}
              type="button"
              role="tab"
              size="sm"
              variant={area === value ? 'default' : 'ghost'}
              aria-selected={area === value}
              className="min-h-11 sm:min-h-8"
              onClick={() => changeArea(value)}
              data-testid={`doc-area-${value}`}
            >
              {translate(locale, value === 'company' ? 'documentCategories.ui.areaCompany' : 'documentCategories.ui.areaProjects')}
            </Button>
          ))}
        </div>
      ) : null}
      <DocumentCategoryTabs
        scope={area}
        categories={categories}
        uncategorised={uncategorised}
        total={total}
        selection={selection}
        onSelect={setSelection}
        onChanged={() => void mutate()}
        permissions={{ canCreate: permissions.canCreate, canEdit: permissions.canEdit, canDelete: permissions.canDelete }}
        testScope={testScope}
      />
      <div className="flex flex-col gap-2 md:flex-row md:flex-wrap md:items-end">
        <label className="flex min-w-0 flex-1 flex-col gap-1 text-xs font-medium text-muted-foreground">
          <span className="sr-only">{t('searchPlaceholder')}</span>
          <span className="relative">
            <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <Input value={search} maxLength={100} placeholder={t('searchPlaceholder')} onChange={(event) => setSearch(event.target.value)} className="h-11 pl-8 sm:h-9" data-testid="doc-search" />
          </span>
        </label>
        <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
          {translate(locale, 'documentCategories.ui.sort')}
          <select className="h-11 rounded-md border bg-background px-2 text-sm text-foreground sm:h-9" value={sort} onChange={(event) => setSort(event.target.value as typeof sort)} data-testid="doc-sort">
            <option value="recent">{translate(locale, 'documentCategories.ui.sortRecent')}</option>
            <option value="oldest">{translate(locale, 'documentCategories.ui.sortOldest')}</option>
            <option value="name">{translate(locale, 'documentCategories.ui.sortName')}</option>
          </select>
        </label>
        {!projectId && area === 'project' && projectOptions ? (
          <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
            {t('project')}
            <select className="h-11 rounded-md border bg-background px-2 text-sm text-foreground sm:h-9" value={project} onChange={(event) => setProject(event.target.value)} data-testid="doc-filter-project">
              <option value="">{t('allProjects')}</option>
              {projectOptions.map((row) => (
                <option key={row._id} value={row._id}>
                  {row.number} · {row.name}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        {!projectId && area === 'project' && permissions.canViewClients ? <ClientFilter value={client} onChange={setClient} label={t('client')} allLabel={t('allClients')} /> : null}
        <div className="flex gap-2 md:ml-auto">
          {!isMobile ? (
            <div className="inline-flex rounded-lg border bg-background p-1" role="group" aria-label={t('viewMode')}>
              <Button type="button" size="sm" variant={view === 'list' ? 'default' : 'ghost'} aria-pressed={view === 'list'} onClick={() => changeView('list')} data-testid="doc-view-list">
                <ListIcon className="size-4" aria-hidden />
                {t('viewList')}
              </Button>
              <Button type="button" size="sm" variant={view === 'grid' ? 'default' : 'ghost'} aria-pressed={view === 'grid'} onClick={() => changeView('grid')} data-testid="doc-view-grid">
                <LayoutGridIcon className="size-4" aria-hidden />
                {t('viewGrid')}
              </Button>
            </div>
          ) : null}
          {permissions.canCreate ? (
            <Button type="button" className="min-h-11 sm:min-h-9" onClick={() => setUploadOpen(true)} data-testid="doc-upload">
              <UploadIcon className="size-4" aria-hidden />
              {t('upload')}
            </Button>
          ) : null}
        </div>
      </div>

      {error ? <ErrorMessage message={error.message} /> : null}
      {isLoading && documents.length === 0 ? (
        <Skeleton className="h-48 w-full rounded-xl" />
      ) : documents.length === 0 ? (
        <EmptyState message={filtered ? t('emptyFiltered') : t('empty')} />
      ) : isMobile || view === 'grid' ? (
        <ul className={cn('grid gap-2', !isMobile && 'sm:grid-cols-2 lg:grid-cols-3')}>
          {documents.map((item) => (
            <li key={`${item.source}-${item._id}`} className="flex min-w-0 gap-3 rounded-xl border bg-card p-3" data-testid={`doc-row-${item._id}`}>
              {kindIcon(item)}
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-1.5 break-words">
                  {nameCell(item)}
                  {legacyBadge(item)}
                  {tenderBadge(item)}
                </div>
                <p className="text-xs text-muted-foreground">
                  {categoryLabel(item)}
                  {item.source === 'document' ? ` · ${t('versionShort', { version: item.currentVersion ?? 1 })}` : ''}
                </p>
                {linked(item) ? <p className="truncate text-xs text-muted-foreground">{linked(item)}</p> : null}
                <p className="text-xs text-muted-foreground">{updated(item)}</p>
              </div>
              {downloadLink(item)}
            </li>
          ))}
        </ul>
      ) : (
        <div className="overflow-x-auto rounded-xl border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('columnName')}</TableHead>
                <TableHead>{t('columnCategory')}</TableHead>
                <TableHead>{t('columnLinkedTo')}</TableHead>
                <TableHead>{t('columnVersion')}</TableHead>
                <TableHead>{t('columnUpdated')}</TableHead>
                <TableHead>
                  <span className="sr-only">{t('download')}</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {documents.map((item) => (
                <TableRow key={`${item.source}-${item._id}`} data-testid={`doc-row-${item._id}`}>
                  <TableCell>
                    <div className="flex items-center gap-2">
                      {kindIcon(item)}
                      {nameCell(item)}
                      {legacyBadge(item)}
                  {tenderBadge(item)}
                    </div>
                  </TableCell>
                  <TableCell>{categoryLabel(item)}</TableCell>
                  <TableCell className="max-w-56 truncate">{linked(item)}</TableCell>
                  <TableCell>{item.source === 'document' ? t('versionShort', { version: item.currentVersion ?? 1 }) : '—'}</TableCell>
                  <TableCell className="text-xs text-muted-foreground">{updated(item)}</TableCell>
                  <TableCell className="text-right">{downloadLink(item)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      {pagination && pagination.total > documents.length ? <p className="text-xs text-muted-foreground">{t('more')}</p> : null}

      {uploadOpen ? (
        <DocumentUploadPanel
          open={uploadOpen}
          onOpenChange={setUploadOpen}
          projectId={projectId ?? (area === 'project' && project ? project : null)}
          projects={area === 'project' ? projectOptions : null}
          categoryId={categoryParam && categoryParam !== 'none' ? categoryParam : ''}
          onUploaded={() => mutate()}
        />
      ) : null}
      {openId ? (
        <DocumentVersionsPanel
          documentId={openId}
          onClose={() => setOpenId(null)}
          onChanged={() => mutate()}
          canEdit={permissions.canEdit}
          canDelete={permissions.canDelete}
          canShare={permissions.canCreate}
        />
      ) : null}
    </div>
  );
}
