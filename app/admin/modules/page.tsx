'use client';

/**
 * M09/F3: Super Admin module catalogue (/admin/modules). Table on desktop, cards on phones; Edit opens the drawer.
 * API: GET /api/admin/modules, PATCH /api/admin/modules/[key].
 */
import { useState } from 'react';
import { Pencil, RefreshCw } from 'lucide-react';

import { ModuleEditorSheet } from '@/components/admin/commercial/ModuleEditorSheet';
import { ModuleRequestsCard } from '@/components/admin/commercial/ModuleRequestsCard';
import { commercialMessages } from '@/components/admin/commercial/messages';
import { useLocale } from '@/components/providers/locale-provider';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import EmptyState from '@/components/ui/EmptyState';
import ErrorMessage from '@/components/ui/ErrorMessage';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useIsMobile } from '@/hooks/use-mobile';
import { useAdminModules, type AdminModule } from '@/hooks/useAdminCommercial';
import { formatEuroCents } from '@/lib/modules/admin-commercial-ui';

export default function AdminModulesPage() {
  const { locale } = useLocale();
  const t = commercialMessages[locale];
  const isMobile = useIsMobile();
  const { modules, isLoading, error, mutate } = useAdminModules();
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const editing = modules.find((entry) => entry.key === editingKey) ?? null;

  const activeBadge = (entry: AdminModule) => (
    <Badge variant={entry.isActive ? 'secondary' : 'outline'} className="rounded-full">
      {entry.isActive ? t.common.yes : t.common.no}
    </Badge>
  );
  const editButton = (entry: AdminModule) => (
    <Button
      type="button"
      variant="outline"
      size="sm"
      className="h-10 min-w-11 rounded-full"
      data-testid={`admin-module-edit-${entry.key}`}
      aria-label={`${t.common.edit} ${entry.name[locale] || entry.key}`}
      onClick={() => setEditingKey(entry.key)}
    >
      <Pencil className="size-4" />
      {t.common.edit}
    </Button>
  );

  return (
    <div className="space-y-4">
      <Card className="rounded-2xl border-slate-200/80 bg-white shadow-sm dark:border-slate-800/70 dark:bg-slate-950/40">
        <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <CardTitle className="font-heading text-xl">
              <h2>{t.modules.title}</h2>
            </CardTitle>
            <CardDescription>{t.modules.description}</CardDescription>
          </div>
          <Button type="button" variant="outline" className="h-10 rounded-full" onClick={() => void mutate()} disabled={isLoading}>
            <RefreshCw className={`size-4 ${isLoading ? 'animate-spin' : ''}`} />
            {t.common.refresh}
          </Button>
        </CardHeader>
        <CardContent>
          {isLoading && modules.length === 0 ? (
            <div className="space-y-2" role="status" aria-label={t.common.loading}>
              <Skeleton className="h-10 rounded-lg" />
              <Skeleton className="h-10 rounded-lg" />
              <Skeleton className="h-10 rounded-lg" />
            </div>
          ) : error ? (
            <div className="space-y-3">
              <ErrorMessage message={error.message || t.common.loadError} />
              <Button type="button" variant="outline" className="h-10" onClick={() => void mutate()}>
                {t.common.retry}
              </Button>
            </div>
          ) : modules.length === 0 ? (
            <EmptyState message={t.modules.empty} />
          ) : (
            <div data-testid="admin-modules-table">
              {isMobile ? (
                <ul className="space-y-2" aria-label={t.modules.tableLabel}>
                  {modules.map((entry) => (
                    <li key={entry.key} className="space-y-2 rounded-xl border border-slate-200 p-3 text-sm dark:border-slate-800">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="font-medium">{entry.name[locale] || entry.key}</p>
                          <p className="font-mono text-xs text-slate-700 dark:text-slate-300">{entry.key}</p>
                        </div>
                        {editButton(entry)}
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        <Badge variant="outline" className="rounded-full">{t.categories[entry.category]}</Badge>
                        <Badge variant="outline" className="rounded-full">{t.visibilities[entry.visibility]}</Badge>
                        {activeBadge(entry)}
                      </div>
                      <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
                        <dt className="text-muted-foreground">{t.modules.monthly}</dt>
                        <dd>{entry.prices.monthlyCents === null ? t.common.noPrice : formatEuroCents(entry.prices.monthlyCents, locale)}</dd>
                        <dt className="text-muted-foreground">{t.modules.yearly}</dt>
                        <dd>{entry.prices.yearlyCents === null ? t.common.noPrice : formatEuroCents(entry.prices.yearlyCents, locale)}</dd>
                        <dt className="text-muted-foreground">{t.modules.trialDays}</dt>
                        <dd>
                          {entry.trialDays} {t.common.days}
                        </dd>
                        <dt className="text-muted-foreground">{t.modules.companiesUsing}</dt>
                        <dd>{entry.companiesUsing}</dd>
                      </dl>
                    </li>
                  ))}
                </ul>
              ) : (
                <Table aria-label={t.modules.tableLabel}>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{t.modules.name}</TableHead>
                      <TableHead>{t.modules.category}</TableHead>
                      <TableHead>{t.modules.visibility}</TableHead>
                      <TableHead className="text-right">{t.modules.monthly}</TableHead>
                      <TableHead className="text-right">{t.modules.yearly}</TableHead>
                      <TableHead className="text-right">{t.modules.trialDays}</TableHead>
                      <TableHead>{t.modules.active}</TableHead>
                      <TableHead className="text-right">{t.modules.companiesUsing}</TableHead>
                      <TableHead className="text-right">{t.modules.actions}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {modules.map((entry) => (
                      <TableRow key={entry.key} data-testid={`admin-module-row-${entry.key}`}>
                        <TableCell>
                          <div className="font-medium">{entry.name[locale] || entry.key}</div>
                          <div className="font-mono text-xs text-slate-700 dark:text-slate-300">{entry.key}</div>
                        </TableCell>
                        <TableCell>{t.categories[entry.category]}</TableCell>
                        <TableCell>{t.visibilities[entry.visibility]}</TableCell>
                        <TableCell className="text-right tabular-nums">{entry.prices.monthlyCents === null ? t.common.noPrice : formatEuroCents(entry.prices.monthlyCents, locale)}</TableCell>
                        <TableCell className="text-right tabular-nums">{entry.prices.yearlyCents === null ? t.common.noPrice : formatEuroCents(entry.prices.yearlyCents, locale)}</TableCell>
                        <TableCell className="text-right tabular-nums">
                          {entry.trialDays} {t.common.days}
                        </TableCell>
                        <TableCell>{activeBadge(entry)}</TableCell>
                        <TableCell className="text-right tabular-nums">{entry.companiesUsing}</TableCell>
                        <TableCell className="text-right">{editButton(entry)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      <ModuleRequestsCard locale={locale} t={t} modules={modules} />

      <ModuleEditorSheet
        module={editing}
        modules={modules}
        open={editing !== null}
        onOpenChange={(open) => {
          if (!open) setEditingKey(null);
        }}
        onSaved={() => {
          setEditingKey(null);
          void mutate();
        }}
        locale={locale}
        t={t}
      />
    </div>
  );
}
