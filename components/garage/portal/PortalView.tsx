'use client';

import { CalendarClockIcon, CarIcon, CreditCardIcon, DownloadIcon, FileTextIcon, Link2OffIcon, Loader2Icon, PenLineIcon, ShieldCheckIcon, WrenchIcon } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';

import { formatCents } from '@/lib/construction/billing-ui';
import { formatFileSize } from '@/lib/documents/format';
import { formatInvoiceDisplayNumber, translate } from '@/lib/i18n/messages';
import { cn } from '@/lib/utils';

type Locale = 'en' | 'fr';

type CustomerView = {
  kind: 'customer';
  companyName: string;
  customerName: string;
  expiresAt: string;
  vehicles: Array<{ _id: string; plate: string; label: string | null; year: number | null; fuel: string | null; mileageKm: number | null; mileageAt: string | null }>;
  repairOrders: Array<{ _id: string; number: string; name: string; plate: string | null; step: string; status: string; arrivalAt: string | null; expectedCompletionAt: string | null; pickupAt: string | null; updatedAt: string }>;
  quotes: Array<{ _id: string; number: string; date: string | null; status: string; totalInclTax: number; plate: string | null; signUrl: string | null }>;
  additionalWork: Array<{ _id: string; number: string | null; title: string; repairOrder: string | null; status: string; totalInclTax: number; validUntil: string | null; canSign: boolean }>;
  invoices: Array<{ _id: string; number: string; date: string | null; dueDate: string | null; status: string; creditNote: boolean; totalInclTax: number; paid: number; outstanding: number; plate: string | null; payUrl: string | null }>;
  reminders: Array<{ _id: string; plate: string | null; kind: string; label: string | null; dueDate: string; dueMileageKm: number | null; overdue: boolean }>;
};

type ClaimView = {
  kind: 'claim';
  companyName: string;
  recipient: string | null;
  expiresAt: string;
  claim: { number: string; type: string; status: string; claimReference: string | null; policyNumber: string | null; accidentDate: string | null; accidentPlace: string | null; expertReference: string | null };
  vehicle: { plate: string; label: string | null; vin: string | null } | null;
  documents: Array<{ _id: string; name: string; fileName: string; mimeType: string; size: number; addedAt: string }>;
};

type State = { status: 'loading' } | { status: 'ready'; item: CustomerView | ClaimView } | { status: 'unavailable' } | { status: 'limited' };

const DONE_STEPS = new Set(['ready', 'delivered', 'closed']);

/**
 * Garage portal (§18): the public page of a portal link. Customer: vehicles, repair progress, quotes (sign), additional
 * work (approve), invoices (PDF, pay online), upcoming maintenance. Insurer / expert: the claim and its shared
 * documents. Read-only apart from the existing sign / pay flows it links to.
 */
export function PortalView({ token, locale }: { token: string; locale: Locale }) {
  const [state, setState] = useState<State>({ status: 'loading' });
  const encoded = encodeURIComponent(token);
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `garage.portal.public.${key}`, vars);

  useEffect(() => {
    let active = true;
    fetch(`/api/portal/${encoded}`, { cache: 'no-store' })
      .then(async (response) => {
        if (!active) return;
        if (response.status === 429) setState({ status: 'limited' });
        else if (!response.ok) setState({ status: 'unavailable' });
        else setState({ status: 'ready', item: ((await response.json()) as { item: CustomerView | ClaimView }).item });
      })
      .catch(() => active && setState({ status: 'unavailable' }));
    return () => {
      active = false;
    };
  }, [encoded]);

  if (state.status !== 'ready') {
    return (
      <main lang={locale} className="flex min-h-[var(--app-viewport-height,100vh)] items-center justify-center bg-muted/30 px-4 py-10">
        <div className="w-full max-w-md rounded-2xl border bg-card p-6 shadow-sm" data-testid="portal-public-status">
          {state.status === 'loading' ? (
            <p className="flex items-center gap-2 text-sm text-muted-foreground" aria-live="polite">
              <Loader2Icon className="size-4 animate-spin" aria-hidden />
              {t('loading')}
            </p>
          ) : (
            <div className="space-y-2">
              <h1 className="flex items-center gap-2 text-lg font-semibold">
                <Link2OffIcon className="size-5 text-muted-foreground" aria-hidden />
                {t('unavailableTitle')}
              </h1>
              <p className="text-sm text-muted-foreground">{t(state.status === 'limited' ? 'limited' : 'unavailable')}</p>
            </div>
          )}
        </div>
      </main>
    );
  }

  const item = state.item;
  const dateFormat = new Intl.DateTimeFormat(locale === 'fr' ? 'fr-FR' : 'en-GB', { dateStyle: 'medium', timeZone: 'Europe/Luxembourg' });
  const date = (value: string | null) => (value ? dateFormat.format(new Date(value)) : '—');

  return (
    <main lang={locale} className="min-h-[var(--app-viewport-height,100vh)] bg-muted/30 px-4 py-6 sm:py-10" data-testid="portal-public">
      <div className="mx-auto w-full max-w-3xl space-y-5">
        <header className="space-y-1">
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <ShieldCheckIcon className="size-4 text-emerald-600" aria-hidden />
            {t(item.kind === 'customer' ? 'customerOf' : 'claimOf', { company: item.companyName })}
          </p>
          <h1 className="text-2xl font-semibold tracking-tight" data-testid="portal-public-title">
            {item.kind === 'customer' ? t('hello', { name: item.customerName }) : `${item.claim.number}${item.claim.claimReference ? ` · ${item.claim.claimReference}` : ''}`}
          </h1>
          <p className="text-xs text-muted-foreground">{t('expires', { date: date(item.expiresAt) })}</p>
        </header>

        {item.kind === 'customer' ? <CustomerSections item={item} token={encoded} locale={locale} date={date} /> : <ClaimSections item={item} token={encoded} locale={locale} date={date} />}

        <p className="pb-6 text-center text-xs text-muted-foreground">{t('footer')}</p>
      </div>
    </main>
  );
}

function Section({ icon, title, empty, count, children, testId }: { icon: ReactNode; title: string; empty: string; count: number; children: ReactNode; testId: string }) {
  return (
    <section className="rounded-2xl border bg-card shadow-sm" data-testid={testId} aria-labelledby={`${testId}-title`}>
      <h2 id={`${testId}-title`} className="flex items-center gap-2 border-b px-4 py-3 text-sm font-semibold">
        {icon}
        {title}
      </h2>
      {count === 0 ? <p className="px-4 py-4 text-sm text-muted-foreground">{empty}</p> : <ul className="divide-y">{children}</ul>}
    </section>
  );
}

function Pill({ tone, children }: { tone: 'neutral' | 'info' | 'warn' | 'ok'; children: ReactNode }) {
  return (
    <span
      className={cn(
        'inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium',
        tone === 'neutral' && 'bg-muted text-muted-foreground',
        tone === 'info' && 'bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-200',
        tone === 'warn' && 'bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200',
        tone === 'ok' && 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200'
      )}
    >
      {children}
    </span>
  );
}

const linkButton = 'inline-flex min-h-9 items-center gap-1.5 rounded-lg px-3 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';
const primaryButton = `${linkButton} bg-primary text-primary-foreground hover:bg-primary/90`;
const outlineButton = `${linkButton} border bg-background hover:bg-muted`;

function CustomerSections({ item, token, locale, date }: { item: CustomerView; token: string; locale: Locale; date: (value: string | null) => string }) {
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `garage.portal.public.${key}`, vars);
  const money = (cents: number) => formatCents(locale, cents);
  const km = (value: number) => new Intl.NumberFormat(locale === 'fr' ? 'fr-FR' : 'en-GB').format(value);
  const [opening, setOpening] = useState<string | null>(null);
  const [signError, setSignError] = useState(false);

  const openAmendment = async (id: string) => {
    setOpening(id);
    setSignError(false);
    try {
      const response = await fetch(`/api/portal/${token}/amendments/${id}`, { method: 'POST' });
      if (!response.ok) throw new Error('unavailable');
      const body = (await response.json()) as { url: string };
      window.location.assign(body.url);
    } catch {
      setSignError(true);
      setOpening(null);
    }
  };

  return (
    <>
      <Section icon={<WrenchIcon className="size-4" aria-hidden />} title={t('sections.repairOrders')} empty={t('empty.repairOrders')} count={item.repairOrders.length} testId="portal-repairs">
        {item.repairOrders.map((order) => (
          <li key={order._id} className="space-y-1.5 px-4 py-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm font-medium">
                {order.plate ? <span className="mr-2 rounded border px-1.5 py-0.5 font-mono text-xs">{order.plate}</span> : null}
                {order.name}
              </p>
              <Pill tone={DONE_STEPS.has(order.step) ? 'ok' : order.step === 'quote_sent' ? 'warn' : 'info'}>{t(`steps.${order.step}`)}</Pill>
            </div>
            <p className="text-xs text-muted-foreground">
              {order.number}
              {order.arrivalAt ? ` · ${t('repairOrder.arrival')} ${date(order.arrivalAt)}` : ''}
              {order.expectedCompletionAt ? ` · ${t('repairOrder.expected')} ${date(order.expectedCompletionAt)}` : ''}
              {order.pickupAt ? ` · ${t('repairOrder.pickup')} ${date(order.pickupAt)}` : ''}
            </p>
          </li>
        ))}
      </Section>

      <Section icon={<PenLineIcon className="size-4" aria-hidden />} title={t('sections.additionalWork')} empty={t('empty.additionalWork')} count={item.additionalWork.length} testId="portal-additional">
        {signError ? (
          <li className="px-4 py-2 text-sm text-destructive" role="alert">
            {t('additional.signFailed')}
          </li>
        ) : null}
        {item.additionalWork.map((work) => (
          <li key={work._id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
            <div className="min-w-0 space-y-1">
              <p className="text-sm font-medium">{work.title}</p>
              <p className="text-xs text-muted-foreground">
                {[work.number, work.repairOrder ? t('additional.order', { number: work.repairOrder }) : null, work.status === 'sent' && work.validUntil ? t('additional.validUntil', { date: date(work.validUntil) }) : null].filter(Boolean).join(' · ')}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-semibold tabular-nums">{money(work.totalInclTax)}</span>
              <Pill tone={work.status === 'accepted' ? 'ok' : work.status === 'sent' ? 'warn' : 'neutral'}>{t(`additional.statuses.${work.status}`)}</Pill>
              {work.canSign ? (
                <button type="button" className={primaryButton} onClick={() => void openAmendment(work._id)} disabled={opening !== null} data-testid="portal-additional-sign">
                  {opening === work._id ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : <PenLineIcon className="size-4" aria-hidden />}
                  {t('additional.sign')}
                </button>
              ) : null}
            </div>
          </li>
        ))}
      </Section>

      <Section icon={<FileTextIcon className="size-4" aria-hidden />} title={t('sections.quotes')} empty={t('empty.quotes')} count={item.quotes.length} testId="portal-quotes">
        {item.quotes.map((quote) => (
          <li key={quote._id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
            <div className="min-w-0 space-y-1">
              <p className="text-sm font-medium">{quote.number}</p>
              <p className="text-xs text-muted-foreground">{[date(quote.date), quote.plate].filter(Boolean).join(' · ')}</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-semibold tabular-nums">{money(quote.totalInclTax)}</span>
              <Pill tone={quote.status === 'accepted' ? 'ok' : quote.status === 'sent' ? 'warn' : 'neutral'}>{t(`quote.statuses.${quote.status}`)}</Pill>
              <a className={outlineButton} href={`/api/portal/${token}/files/quote/${quote._id}`} rel="noopener noreferrer">
                <DownloadIcon className="size-4" aria-hidden />
                {t('pdf')}
              </a>
              {quote.signUrl ? (
                <a className={primaryButton} href={quote.signUrl} data-testid="portal-quote-sign">
                  <PenLineIcon className="size-4" aria-hidden />
                  {t('quote.sign')}
                </a>
              ) : quote.status === 'sent' ? (
                <p className="w-full text-xs text-muted-foreground sm:w-auto">{t('quote.signUnavailable')}</p>
              ) : null}
            </div>
          </li>
        ))}
      </Section>

      <Section icon={<CreditCardIcon className="size-4" aria-hidden />} title={t('sections.invoices')} empty={t('empty.invoices')} count={item.invoices.length} testId="portal-invoices">
        {item.invoices.map((invoice) => (
          <li key={invoice._id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
            <div className="min-w-0 space-y-1">
              <p className="text-sm font-medium">
                {formatInvoiceDisplayNumber(locale, invoice.number)}
                {invoice.creditNote ? <span className="ml-2 text-xs text-muted-foreground">{t('invoice.creditNote')}</span> : null}
              </p>
              <p className="text-xs text-muted-foreground">
                {[date(invoice.date), invoice.plate, !invoice.creditNote && invoice.outstanding > 0 && invoice.dueDate ? t('invoice.due', { date: date(invoice.dueDate) }) : null].filter(Boolean).join(' · ')}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-semibold tabular-nums">{money(invoice.totalInclTax)}</span>
              {!invoice.creditNote ? <Pill tone={invoice.status === 'paid' ? 'ok' : invoice.status === 'overdue' ? 'warn' : 'neutral'}>{t(`invoice.statuses.${invoice.status}`)}</Pill> : null}
              {!invoice.creditNote && invoice.outstanding > 0 && invoice.outstanding !== invoice.totalInclTax ? (
                <span className="text-xs text-muted-foreground">
                  {t('invoice.outstanding')} {money(invoice.outstanding)}
                </span>
              ) : null}
              <a className={outlineButton} href={`/api/portal/${token}/files/invoice/${invoice._id}`} rel="noopener noreferrer">
                <DownloadIcon className="size-4" aria-hidden />
                {t('pdf')}
              </a>
              {invoice.payUrl ? (
                <a className={primaryButton} href={invoice.payUrl} data-testid="portal-invoice-pay">
                  <CreditCardIcon className="size-4" aria-hidden />
                  {t('invoice.pay')}
                </a>
              ) : null}
            </div>
          </li>
        ))}
      </Section>

      <Section icon={<CarIcon className="size-4" aria-hidden />} title={t('sections.vehicles')} empty={t('empty.vehicles')} count={item.vehicles.length} testId="portal-vehicles">
        {item.vehicles.map((vehicle) => (
          <li key={vehicle._id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
            <p className="text-sm font-medium">
              <span className="mr-2 rounded border px-1.5 py-0.5 font-mono text-xs">{vehicle.plate}</span>
              {vehicle.label ?? ''}
            </p>
            <p className="text-xs text-muted-foreground">
              {[vehicle.year ? t('vehicle.year', { year: vehicle.year }) : null, vehicle.mileageKm != null ? t('vehicle.mileage', { km: km(vehicle.mileageKm) }) : null].filter(Boolean).join(' · ')}
            </p>
          </li>
        ))}
      </Section>

      <Section icon={<CalendarClockIcon className="size-4" aria-hidden />} title={t('sections.reminders')} empty={t('empty.reminders')} count={item.reminders.length} testId="portal-reminders">
        {item.reminders.map((reminder) => (
          <li key={reminder._id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
            <p className="text-sm font-medium">
              {reminder.plate ? <span className="mr-2 rounded border px-1.5 py-0.5 font-mono text-xs">{reminder.plate}</span> : null}
              {reminder.label || translate(locale, `vehicles.reminders.kinds.${reminder.kind}`)}
            </p>
            <p className="flex items-center gap-2 text-xs text-muted-foreground">
              {date(reminder.dueDate)}
              {reminder.dueMileageKm != null ? ` ${t('reminder.dueMileage', { km: km(reminder.dueMileageKm) })}` : ''}
              {reminder.overdue ? <Pill tone="warn">{t('reminder.overdue')}</Pill> : null}
            </p>
          </li>
        ))}
      </Section>
    </>
  );
}

function ClaimSections({ item, token, locale, date }: { item: ClaimView; token: string; locale: Locale; date: (value: string | null) => string }) {
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `garage.portal.public.${key}`, vars);
  const rows: Array<[string, string | null]> = [
    ['claim.type', translate(locale, `garage.claims.types.${item.claim.type}`)],
    ['claim.status', translate(locale, `garage.claims.statuses.${item.claim.status}`)],
    ['claim.reference', item.claim.claimReference],
    ['claim.policy', item.claim.policyNumber],
    ['claim.accidentDate', item.claim.accidentDate ? date(item.claim.accidentDate) : null],
    ['claim.accidentPlace', item.claim.accidentPlace],
    ['claim.expertReference', item.claim.expertReference],
    ['claim.vehicle', item.vehicle ? [item.vehicle.plate, item.vehicle.label].filter(Boolean).join(' · ') : null],
    ['claim.vin', item.vehicle?.vin ?? null],
  ];
  return (
    <>
      <section className="rounded-2xl border bg-card p-4 shadow-sm" data-testid="portal-claim">
        <h2 className="mb-3 text-sm font-semibold">{t('sections.claim')}</h2>
        <dl className="grid grid-cols-1 gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
          {rows
            .filter(([, value]) => Boolean(value))
            .map(([key, value]) => (
              <div key={key}>
                <dt className="text-xs text-muted-foreground">{t(key)}</dt>
                <dd className="font-medium break-words">{value}</dd>
              </div>
            ))}
        </dl>
      </section>
      <Section icon={<FileTextIcon className="size-4" aria-hidden />} title={t('sections.documents')} empty={t('empty.documents')} count={item.documents.length} testId="portal-documents">
        {item.documents.map((document) => (
          <li key={document._id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
            <div className="min-w-0">
              <p className="truncate text-sm font-medium">{document.name}</p>
              <p className="text-xs text-muted-foreground">
                {document.fileName} · {formatFileSize(locale, document.size)}
              </p>
            </div>
            <a className={outlineButton} href={`/api/portal/${token}/files/document/${document._id}`} rel="noopener noreferrer">
              <DownloadIcon className="size-4" aria-hidden />
              {t('download')}
            </a>
          </li>
        ))}
      </Section>
    </>
  );
}
