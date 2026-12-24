'use client';

import { useState } from 'react';

import { MinusCircleIcon, PackageCheckIcon, PlusIcon, ShoppingCartIcon, TruckIcon, WrenchIcon } from 'lucide-react';

import { MoneyOrHidden } from '@/components/business/MoneyOrHidden';
import { RequirementStatusBadge } from '@/components/materials/material-badges';
import { AddRequirementDialog } from '@/components/projects/materials/AddRequirementDialog';
import { RequirementQuantityDialog } from '@/components/projects/materials/RequirementQuantityDialog';
import { ShortageOrdersDialog } from '@/components/projects/materials/ShortageOrdersDialog';
import { PoRiskBadges } from '@/components/purchase-orders/po-badges';
import { LoadingSlipsPanel } from '@/components/loading-slips/LoadingSlipsPanel';
import { GoodsReceiptDialog } from '@/components/purchasing/GoodsReceiptDialog';
import { MaterialCheckPanel } from '@/components/purchasing/MaterialCheckPanel';
import { useLocale } from '@/components/providers/locale-provider';
import { Button } from '@/components/ui/button';
import EmptyState from '@/components/ui/EmptyState';
import ErrorMessage from '@/components/ui/ErrorMessage';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useIsMobile } from '@/hooks/use-mobile';
import { useAuthMe } from '@/hooks/useAuthMe';
import { useMaterialRequirements, useRefreshMaterialRequirements, type RequirementItem } from '@/hooks/useMaterialRequirements';
import { formatDay } from '@/lib/business-center/format';
import { translate, type TranslationLocale } from '@/lib/i18n/messages';
import { materialsUiAccess, requirementActionsFor, type RequirementStockAction } from '@/lib/materials/ui-access';
import { displayUnit, formatQuantity, formatQuantityWithUnit, requirementProgress } from '@/lib/materials/ui-format';
import { hasModuleActionAccess } from '@/lib/route-access';
import { cn } from '@/lib/utils';

type Dialog = { kind: 'add' } | { kind: 'shortages' } | { kind: 'goodsReceipt' } | { kind: 'order'; requirement: RequirementItem } | { kind: RequirementStockAction; requirement: RequirementItem } | null;

/** The five quantities of a requirement as labelled chips (text, never colour only). */
function ProgressChips({ locale, requirement }: { locale: TranslationLocale; requirement: RequirementItem }) {
  const { chips, coveredPercent } = requirementProgress(requirement);
  const unit = displayUnit(requirement.material?.unit);
  return (
    <div className="space-y-1.5">
      <ul className="flex flex-wrap gap-1" aria-label={translate(locale, 'materials.ui.progressLabel')}>
        {chips.map((chip) => (
          <li key={chip.key} className={cn('rounded-md border px-1.5 py-0.5 text-[11px] whitespace-nowrap', chip.key === 'requiredQty' ? 'bg-muted font-semibold' : 'bg-background')}>
            {translate(locale, `materials.ui.progress.${chip.key}`)} {formatQuantity(locale, chip.value)}
            {unit ? ` ${unit}` : ''}
          </li>
        ))}
      </ul>
      <div className="h-1.5 w-full max-w-56 overflow-hidden rounded-full bg-muted" aria-hidden>
        <div className="h-full rounded-full bg-emerald-600" style={{ width: `${coveredPercent}%` }} />
      </div>
    </div>
  );
}

function ShortagePill({ locale, requirement }: { locale: TranslationLocale; requirement: RequirementItem }) {
  if (requirement.shortage <= 0 || requirement.status === 'cancelled') return null;
  return (
    <span className="inline-flex items-center whitespace-nowrap rounded-full bg-red-100 px-2 py-0.5 text-[11px] font-semibold text-red-900 dark:bg-red-950 dark:text-red-100" data-testid={`req-shortage-${requirement._id}`}>
      {translate(locale, 'materials.ui.shortageOf', { quantity: formatQuantityWithUnit(locale, requirement.shortage, displayUnit(requirement.material?.unit)) })}
    </span>
  );
}

const ACTION_ICONS = { reserve: PackageCheckIcon, release: MinusCircleIcon, consume: WrenchIcon } as const;

/**
 * M06/F1: project "Materials" tab. Every requirement (GET /api/projects/[id]/materials/overview) with its progress
 * chips required / reserved / ordered / received / consumed, the shortage highlighted, the needed-by day, the status
 * (text badge) and the delivery risks of its orders. Actions follow the caller's rights: add requirement
 * (materials:create), Reserve / Release (materials:edit), Consume (materials:edit or field staff on their project),
 * "Create purchase orders for shortages" (purchaseOrders:create). Money totals only when the API returned them.
 */
export function ProjectMaterialsTab({ projectId, locked = false, projectLabel }: { projectId: string; locked?: boolean; projectLabel?: string }) {
  const { locale } = useLocale();
  const isMobile = useIsMobile();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `materials.ui.${key}`, vars);
  const { user } = useAuthMe();
  // Client report 17 Dec 2026 (I4): a cancelled or closed project is read-only — no new need, reservation,
  // consumption or order; a reservation can still be released (it gives the stock back).
  const baseAccess = materialsUiAccess(user);
  const access = locked
    ? { ...baseAccess, canCreate: false, canEdit: false, canDelete: false, canAdjust: false, canReserve: false, canConsume: false, canOrderShortages: false }
    : baseAccess;
  const canPickSupplier = hasModuleActionAccess({ role: user?.role, modulePermissions: user?.modulePermissions, moduleKey: 'suppliers', action: 'view' });
  // Client spec 21 Dec 2026 §5.5: office (purchase orders) or the site team (field) receive the deliveries of the site.
  const canReceive = !locked && (hasModuleActionAccess({ role: user?.role, modulePermissions: user?.modulePermissions, moduleKey: 'purchaseOrders', action: 'edit' }) || access.canConsume);
  const { requirements, totals, isLoading, error, mutate } = useMaterialRequirements(projectId);
  const refresh = useRefreshMaterialRequirements(projectId);
  const [dialog, setDialog] = useState<Dialog>(null);
  const shortages = requirements.filter((item) => item.status !== 'cancelled' && item.shortage > 0);
  const close = (open: boolean) => {
    if (!open) setDialog(null);
  };

  const actionButtons = (requirement: RequirementItem, mobile: boolean) => {
    const actions = locked
      ? requirementActionsFor(requirement, { canReserve: baseAccess.canReserve, canConsume: false }).filter((action) => action === 'release')
      : requirementActionsFor(requirement, access);
    const canOrder = access.canOrderShortages && requirement.status !== 'cancelled' && requirement.shortage > 0;
    if (actions.length === 0 && !canOrder) return null;
    return (
      <div className={cn('flex flex-wrap gap-2', mobile ? '' : 'justify-end')}>
        {canOrder ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="min-h-11 sm:min-h-8"
            onClick={() => setDialog({ kind: 'order', requirement })}
            aria-label={t('orderNamed', { name: requirement.material?.name ?? '' })}
            data-testid={`req-order-${requirement._id}`}
          >
            <ShoppingCartIcon className="size-4" aria-hidden />
            {t('order')}
          </Button>
        ) : null}
        {actions.map((action) => {
          const Icon = ACTION_ICONS[action];
          return (
            <Button
              key={action}
              type="button"
              size="sm"
              variant={action === 'consume' ? 'default' : 'outline'}
              className="min-h-11 sm:min-h-8"
              onClick={() => setDialog({ kind: action, requirement })}
              aria-label={t(`actionNamed.${action}`, { name: requirement.material?.name ?? '' })}
              data-testid={`req-${action}-${requirement._id}`}
            >
              <Icon className="size-4" aria-hidden />
              {t(`actions.${action}`)}
            </Button>
          );
        })}
      </div>
    );
  };

  const materialCell = (requirement: RequirementItem) => (
    <div className="min-w-0">
      <p className="truncate font-semibold">{requirement.material?.name ?? t('unknownMaterial')}</p>
      <p className="truncate text-xs text-slate-600 dark:text-slate-300">
        {[requirement.material?.sku, requirement.workItem ? [requirement.workItem.number, requirement.workItem.description].filter(Boolean).join(' ') : null].filter(Boolean).join(' · ')}
      </p>
      {requirement.notes ? <p className="mt-0.5 line-clamp-2 text-xs whitespace-pre-line">{requirement.notes}</p> : null}
    </div>
  );

  return (
    <section className="space-y-4" aria-labelledby="project-materials-title" data-testid="project-materials-tab">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 id="project-materials-title" className="text-lg font-semibold">
            {translate(locale, 'materials.entityNamePlural')}
          </h2>
          <p className="text-sm text-muted-foreground">{t('tabSubtitle')}</p>
          {locked ? (
            <p className="mt-1 text-sm text-amber-800 dark:text-amber-300" data-testid="project-materials-locked">
              {translate(locale, 'projects.readOnlyClosed')}
            </p>
          ) : null}
        </div>
        <div className="flex flex-wrap gap-2">
          {canReceive ? (
            <Button type="button" variant="outline" className="min-h-11 flex-1 sm:min-h-9 sm:flex-none" onClick={() => setDialog({ kind: 'goodsReceipt' })} data-testid="project-goods-receipt-open">
              <TruckIcon className="size-4" aria-hidden />
              {translate(locale, 'purchasing.goodsReceipt.open')}
            </Button>
          ) : null}
          {access.canOrderShortages && shortages.length > 0 ? (
            <Button type="button" variant="outline" className="min-h-11 flex-1 sm:min-h-9 sm:flex-none" onClick={() => setDialog({ kind: 'shortages' })} data-testid="req-create-pos">
              <ShoppingCartIcon className="size-4" aria-hidden />
              {t('createPosForShortages')}
            </Button>
          ) : null}
          {access.canCreate ? (
            <Button type="button" className="min-h-11 flex-1 sm:min-h-9 sm:flex-none" onClick={() => setDialog({ kind: 'add' })} data-testid="req-add">
              <PlusIcon className="size-4" aria-hidden />
              {t('addRequirement')}
            </Button>
          ) : null}
        </div>
      </div>

      {totals ? (
        <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4" data-testid="req-totals">
          {(['requiredExclTax', 'reservedExclTax', 'shortageExclTax', 'consumedExclTax'] as const).map((key) => (
            <div key={key} className="rounded-xl border bg-card p-3">
              <dt className="text-xs text-muted-foreground">{t(`totals.${key}`)}</dt>
              <dd className={cn('text-sm font-semibold', key === 'shortageExclTax' && totals[key] > 0 && 'text-red-700 dark:text-red-300')}>
                <MoneyOrHidden euros={totals[key]} />
              </dd>
            </div>
          ))}
        </dl>
      ) : null}

      {error ? (
        <div className="space-y-2">
          <ErrorMessage message={t('loadFailed')} />
          <Button type="button" variant="outline" size="sm" onClick={() => void mutate()}>
            {t('retry')}
          </Button>
        </div>
      ) : isLoading && requirements.length === 0 ? (
        <div className="space-y-2" role="status" aria-label={t('loading')}>
          {Array.from({ length: 4 }).map((_, index) => (
            <Skeleton key={index} className="h-16 w-full rounded-xl" />
          ))}
        </div>
      ) : requirements.length === 0 ? (
        <EmptyState message={t('requirementsEmpty')} actionLabel={access.canCreate ? t('addFirstRequirement') : undefined} onAction={() => setDialog({ kind: 'add' })} />
      ) : isMobile ? (
        <ul className="space-y-3" data-testid="req-cards">
          {requirements.map((requirement) => (
            <li
              key={requirement._id}
              className={cn('space-y-2 rounded-2xl border bg-card p-4 shadow-sm', requirement.shortage > 0 && requirement.status !== 'cancelled' && 'border-l-4 border-l-red-600')}
              data-testid={`req-row-${requirement._id}`}
            >
              <div className="flex items-start justify-between gap-2">
                {materialCell(requirement)}
                <RequirementStatusBadge locale={locale} status={requirement.status} testId={`req-status-${requirement._id}`} />
              </div>
              <ProgressChips locale={locale} requirement={requirement} />
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <ShortagePill locale={locale} requirement={requirement} />
                <span className="text-muted-foreground">{requirement.neededBy ? t('neededByDay', { day: formatDay(locale, requirement.neededBy) }) : t('noNeededBy')}</span>
                <PoRiskBadges locale={locale} flags={requirement.riskFlags} />
              </div>
              {actionButtons(requirement, true)}
            </li>
          ))}
        </ul>
      ) : (
        <div className="overflow-x-auto rounded-xl border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('fieldMaterial')}</TableHead>
                <TableHead>{t('colProgress')}</TableHead>
                <TableHead>{t('fieldNeededBy')}</TableHead>
                <TableHead>{t('colStatus')}</TableHead>
                <TableHead className="text-right">{t('colActions')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {requirements.map((requirement) => (
                <TableRow
                  key={requirement._id}
                  className={cn(requirement.shortage > 0 && requirement.status !== 'cancelled' && 'bg-red-50/60 dark:bg-red-950/30')}
                  data-testid={`req-row-${requirement._id}`}
                >
                  <TableCell className="max-w-64 align-top">{materialCell(requirement)}</TableCell>
                  <TableCell className="align-top">
                    <ProgressChips locale={locale} requirement={requirement} />
                    <div className="mt-1">
                      <ShortagePill locale={locale} requirement={requirement} />
                    </div>
                  </TableCell>
                  <TableCell className="align-top text-xs whitespace-nowrap">{requirement.neededBy ? formatDay(locale, requirement.neededBy) : '–'}</TableCell>
                  <TableCell className="align-top">
                    <div className="flex flex-col items-start gap-1">
                      <RequirementStatusBadge locale={locale} status={requirement.status} testId={`req-status-${requirement._id}`} />
                      <PoRiskBadges locale={locale} flags={requirement.riskFlags} />
                    </div>
                  </TableCell>
                  <TableCell className="align-top">{actionButtons(requirement, false)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      {dialog?.kind === 'add' ? (
        <AddRequirementDialog projectId={projectId} canCreateMaterial={access.canCreate} canViewCost={access.canViewCost} canPickSupplier={canPickSupplier} onOpenChange={close} onDone={() => void refresh()} />
      ) : null}
      {dialog?.kind === 'order' ? (
        <ShortageOrdersDialog
          projectId={projectId}
          shortages={[dialog.requirement]}
          requirementIds={[dialog.requirement._id]}
          canViewPurchaseOrders={access.canViewPurchaseOrders}
          onOpenChange={close}
          onDone={() => void refresh()}
        />
      ) : null}
      {dialog?.kind === 'shortages' ? (
        <ShortageOrdersDialog projectId={projectId} shortages={shortages} canViewPurchaseOrders={access.canViewPurchaseOrders} onOpenChange={close} onDone={() => void refresh()} />
      ) : null}
      {dialog && (dialog.kind === 'reserve' || dialog.kind === 'release' || dialog.kind === 'consume') ? (
        <RequirementQuantityDialog projectId={projectId} requirement={dialog.requirement} action={dialog.kind} onOpenChange={close} onDone={() => void refresh()} />
      ) : null}
      {dialog?.kind === 'goodsReceipt' ? <GoodsReceiptDialog open onOpenChange={close} projectId={projectId} onDone={() => void refresh()} /> : null}
      {/* Client spec 21 Dec 2026 §5.6: planned / ordered / delivered / installed per article. */}
      <MaterialCheckPanel projectId={projectId} />
      {/* Client spec 21 Dec 2026 §3.5: loading slips (depot → site, returns). */}
      <LoadingSlipsPanel projectId={projectId} projectLabel={projectLabel ?? ''} canRecord={access.canConsume} onChanged={() => void refresh()} />
    </section>
  );
}
