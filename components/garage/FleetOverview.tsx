'use client';

import { FileSignatureIcon, PencilIcon } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { toast } from 'sonner';

import { useLocale } from '@/components/providers/locale-provider';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import ErrorMessage from '@/components/ui/ErrorMessage';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Textarea } from '@/components/ui/textarea';
import { apiFieldErrors, apiMessageText } from '@/hooks/business-query';
import { saveFleetAgreement, useFleet, type FleetAgreement } from '@/hooks/useFleet';
import { formatCents } from '@/lib/construction/billing-ui';
import { translate } from '@/lib/i18n/messages';
import { cn } from '@/lib/utils';
import { BUSINESS_TIME_ZONE } from '@/lib/business-center/format';

const toDateInput = (value: string | null) => (value ? value.slice(0, 10) : '');

/**
 * Garage sector (§16): the fleet of a company customer on its 360° profile. Totals, one row per vehicle (owned,
 * billed or leased: driver, mileage, open repair orders, next maintenance, invoiced cost when allowed) and the fleet
 * maintenance agreement.
 */
export function FleetOverview({ clientId, canEdit }: { clientId: string; canEdit: boolean }) {
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `garage.fleet.${key}`, vars);
  const { fleet, isLoading, error, mutate } = useFleet(clientId);
  const money = (cents: number) => formatCents(locale === 'en' ? 'en' : 'fr', cents);
  const dateFormat = new Intl.DateTimeFormat(locale === 'fr' ? 'fr-FR' : 'en-GB', { dateStyle: 'medium', timeZone: BUSINESS_TIME_ZONE });

  if (error && !fleet) return <ErrorMessage message={t('loadFailed')} />;
  if (isLoading || !fleet) return <Skeleton className="h-64 w-full rounded-2xl" />;

  const tiles = [
    { key: 'vehicles', value: String(fleet.totals.vehicles) },
    { key: 'openOrders', value: String(fleet.totals.openOrders) },
    { key: 'remindersOverdue', value: String(fleet.totals.remindersOverdue), warn: fleet.totals.remindersOverdue > 0 },
    { key: 'remindersSoon', value: String(fleet.totals.remindersSoon) },
    ...(fleet.totals.costExclTax != null ? [{ key: 'cost', value: money(fleet.totals.costExclTax) }] : []),
  ];
  const showCost = fleet.totals.costExclTax != null;

  return (
    <div className="space-y-4" data-testid="fleet-overview">
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
        {tiles.map((tile) => (
          <div key={tile.key} className={cn('rounded-xl border p-3', tile.warn && 'border-amber-300 bg-amber-50 dark:border-amber-700 dark:bg-amber-950/40')}>
            <dt className="text-xs text-muted-foreground">{t(`totals.${tile.key}`)}</dt>
            <dd className="mt-1 text-xl font-semibold tabular-nums">{tile.value}</dd>
          </div>
        ))}
      </dl>

      <Card>
        <CardContent className="pt-6">
          {fleet.vehicles.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t('empty')}</p>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t('columns.vehicle')}</TableHead>
                    <TableHead>{t('columns.driver')}</TableHead>
                    <TableHead className="text-right">{t('columns.mileage')}</TableHead>
                    <TableHead className="text-right">{t('columns.orders')}</TableHead>
                    <TableHead>{t('columns.next')}</TableHead>
                    {showCost ? <TableHead className="text-right">{t('columns.cost')}</TableHead> : null}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {fleet.vehicles.map((vehicle) => (
                    <TableRow key={vehicle._id}>
                      <TableCell>
                        <Link href={`/vehicles/${vehicle._id}`} className="font-medium underline-offset-4 hover:underline">
                          {vehicle.plate}
                        </Link>
                        <div className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
                          {vehicle.label ? <span>{vehicle.label}</span> : null}
                          {vehicle.roles.map((role) => (
                            <Badge key={role} variant="outline" className="px-1.5 py-0 text-[11px]">
                              {t(`roles.${role}`)}
                            </Badge>
                          ))}
                        </div>
                      </TableCell>
                      <TableCell className="text-sm">
                        {vehicle.driverName ?? '—'}
                        {vehicle.driverPhone ? <div className="text-xs text-muted-foreground">{vehicle.driverPhone}</div> : null}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{vehicle.mileageKm != null ? `${vehicle.mileageKm.toLocaleString(locale)} km` : '—'}</TableCell>
                      <TableCell className="text-right tabular-nums">{vehicle.openOrders}</TableCell>
                      <TableCell className="text-sm">
                        {vehicle.nextReminder ? (
                          <span className={cn(vehicle.nextReminder.overdue && 'font-medium text-destructive')}>
                            {vehicle.nextReminder.label || translate(locale, `vehicles.reminders.kinds.${vehicle.nextReminder.kind}`)} · {dateFormat.format(new Date(vehicle.nextReminder.dueAt))}
                            {vehicle.nextReminder.overdue ? ` (${t('overdue')})` : ''}
                          </span>
                        ) : (
                          '—'
                        )}
                      </TableCell>
                      {showCost ? <TableCell className="text-right tabular-nums">{money(vehicle.costExclTax ?? 0)}</TableCell> : null}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              {showCost ? <p className="mt-2 text-xs text-muted-foreground">{t('costHint')}</p> : null}
            </div>
          )}
        </CardContent>
      </Card>

      <AgreementCard clientId={clientId} agreement={fleet.agreement} canEdit={canEdit} onSaved={() => void mutate()} />
    </div>
  );
}

function AgreementCard({ clientId, agreement, canEdit, onSaved }: { clientId: string; agreement: FleetAgreement | null; canEdit: boolean; onSaved: () => void }) {
  const { locale } = useLocale();
  const t = (key: string) => translate(locale, `garage.fleet.agreement.${key}`);
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState({ reference: '', startsAt: '', endsAt: '', labourDiscountPercent: '', partsDiscountPercent: '', includedServices: '', notes: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [pending, setPending] = useState(false);
  const dateFormat = new Intl.DateTimeFormat(locale === 'fr' ? 'fr-FR' : 'en-GB', { dateStyle: 'medium', timeZone: BUSINESS_TIME_ZONE });
  const expired = agreement?.endsAt ? new Date(agreement.endsAt) < new Date() : false;

  function open() {
    setForm({
      reference: agreement?.reference ?? '',
      startsAt: toDateInput(agreement?.startsAt ?? null),
      endsAt: toDateInput(agreement?.endsAt ?? null),
      labourDiscountPercent: agreement?.labourDiscountPercent != null ? String(agreement.labourDiscountPercent) : '',
      partsDiscountPercent: agreement?.partsDiscountPercent != null ? String(agreement.partsDiscountPercent) : '',
      includedServices: agreement?.includedServices ?? '',
      notes: agreement?.notes ?? '',
    });
    setErrors({});
    setEditing(true);
  }

  async function save(clear = false) {
    setPending(true);
    const number = (value: string) => (value.trim() ? Number(value.replace(',', '.')) : null);
    const result = await saveFleetAgreement(
      clientId,
      clear
        ? null
        : {
            reference: form.reference || null,
            startsAt: form.startsAt || null,
            endsAt: form.endsAt || null,
            labourDiscountPercent: number(form.labourDiscountPercent),
            partsDiscountPercent: number(form.partsDiscountPercent),
            includedServices: form.includedServices || null,
            notes: form.notes || null,
          }
    );
    setPending(false);
    if (!result.ok) {
      setErrors(apiFieldErrors(locale, result.errors));
      toast.error(apiMessageText(locale, result.errors?.[0]?.message ?? result.message));
      return;
    }
    toast.success(clear ? t('removed') : t('saved'));
    setEditing(false);
    onSaved();
  }

  const set = (key: keyof typeof form) => (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setForm((current) => ({ ...current, [key]: event.target.value }));
  const errorFor = (key: string) => Object.entries(errors).find(([field]) => field.endsWith(key))?.[1];
  const input = (key: keyof typeof form, label: string, props: React.ComponentProps<typeof Input> = {}) => (
    <div className="space-y-1.5">
      <Label htmlFor={`fleet-${key}`}>{label}</Label>
      <Input id={`fleet-${key}`} value={form[key]} onChange={set(key)} aria-invalid={Boolean(errorFor(key))} {...props} />
      {errorFor(key) ? <p className="text-xs text-destructive">{errorFor(key)}</p> : null}
    </div>
  );

  return (
    <Card data-testid="fleet-agreement">
      <CardHeader className="flex flex-row items-start justify-between gap-3 space-y-0">
        <div>
          <CardTitle className="flex items-center gap-2 text-base">
            <FileSignatureIcon className="size-4" aria-hidden />
            {t('title')}
            {expired ? <Badge variant="secondary">{t('expired')}</Badge> : null}
          </CardTitle>
          {!agreement && !editing ? <CardDescription>{t('none')}</CardDescription> : null}
        </div>
        {canEdit && !editing ? (
          <Button type="button" size="sm" variant="outline" className="min-h-9" onClick={open}>
            <PencilIcon className="size-4" aria-hidden />
            {agreement ? t('edit') : t('add')}
          </Button>
        ) : null}
      </CardHeader>
      <CardContent>
        {editing ? (
          <div className="grid gap-3 sm:grid-cols-2">
            {input('reference', t('reference'), { maxLength: 80 })}
            <div />
            {input('startsAt', t('startsAt'), { type: 'date' })}
            {input('endsAt', t('endsAt'), { type: 'date' })}
            {input('labourDiscountPercent', t('labourDiscount'), { inputMode: 'decimal' })}
            {input('partsDiscountPercent', t('partsDiscount'), { inputMode: 'decimal' })}
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="fleet-includedServices">{t('includedServices')}</Label>
              <Textarea id="fleet-includedServices" rows={3} maxLength={2000} value={form.includedServices} onChange={set('includedServices')} />
            </div>
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="fleet-notes">{t('notes')}</Label>
              <Textarea id="fleet-notes" rows={2} maxLength={2000} value={form.notes} onChange={set('notes')} />
            </div>
            <div className="flex flex-wrap gap-2 sm:col-span-2">
              <Button type="button" disabled={pending} onClick={() => void save()} data-testid="fleet-agreement-save">
                {t('save')}
              </Button>
              <Button type="button" variant="outline" onClick={() => setEditing(false)}>
                {t('cancel')}
              </Button>
              {agreement ? (
                <Button type="button" variant="ghost" className="ml-auto text-destructive" disabled={pending} onClick={() => void save(true)}>
                  {t('remove')}
                </Button>
              ) : null}
            </div>
          </div>
        ) : agreement ? (
          <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
            {agreement.reference ? <Item label={t('reference')} value={agreement.reference} /> : null}
            {agreement.startsAt || agreement.endsAt ? (
              <Item label={t('period')} value={[agreement.startsAt ? dateFormat.format(new Date(agreement.startsAt)) : '…', agreement.endsAt ? dateFormat.format(new Date(agreement.endsAt)) : '…'].join(' → ')} />
            ) : null}
            {agreement.labourDiscountPercent != null ? <Item label={t('labourDiscount')} value={`${agreement.labourDiscountPercent} %`} /> : null}
            {agreement.partsDiscountPercent != null ? <Item label={t('partsDiscount')} value={`${agreement.partsDiscountPercent} %`} /> : null}
            {agreement.includedServices ? <Item label={t('includedServices')} value={agreement.includedServices} wide /> : null}
            {agreement.notes ? <Item label={t('notes')} value={agreement.notes} wide /> : null}
          </dl>
        ) : null}
      </CardContent>
    </Card>
  );
}

function Item({ label, value, wide }: { label: string; value: string; wide?: boolean }) {
  return (
    <div className={cn(wide && 'sm:col-span-2')}>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="whitespace-pre-line">{value}</dd>
    </div>
  );
}
