'use client';

import { Suspense, useRef, useState } from 'react';

import { Loader2Icon, SendIcon, UploadCloudIcon, XIcon } from 'lucide-react';
import { toast } from 'sonner';

import CrmShell from '@/components/crm-shell';
import { fileMimeType, putWithProgress } from '@/components/documents/DocumentUploadPanel';
import { formatMonth, hrCount, HrNav, hrText, Pill } from '@/components/hr/shared';
import { useHrAccess } from '@/components/hr/useHrAccess';
import { useLocale } from '@/components/providers/locale-provider';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { apiMessageText, sendBusinessRequest } from '@/hooks/business-query';
import { useEmployees, usePayslipsSent } from '@/hooks/useHr';
import { businessToday } from '@/lib/calendar/view';
import { closeNames, matchesSeveral, matchPayslip } from '@/lib/hr/payslip-match';
import { cn } from '@/lib/utils';

type Row = { key: string; file: File; employeeId: string; state: 'ready' | 'sending' | 'done' | 'failed'; problem: string | null };

/** The payslips of a month in one go: matched by file name, checked by HR, then filed and shown to each employee. */
function PayslipsContent() {
  const { locale } = useLocale();
  const t = hrText(locale);
  const { loading, allowed, can } = useHrAccess('/hr');
  const canSend = allowed && can('hr', 'edit') && can('hrConfidential', 'edit');
  const { employees } = useEmployees(false, canSend && !loading);
  const [month, setMonth] = useState(() => businessToday().slice(0, 7));
  const { sent, mutate: refreshSent } = usePayslipsSent(month, canSend && !loading);
  const [rows, setRows] = useState<Row[]>([]);
  const [sending, setSending] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  if (!loading && !canSend) return null;
  const people = employees ?? [];
  const patch = (key: string, change: Partial<Row>) => setRows((current) => current.map((row) => (row.key === key ? { ...row, ...change } : row)));

  function choose(files: FileList | null) {
    // Copied first: emptying the field below also empties its list of files.
    const chosen = Array.from(files ?? []);
    if (chosen.length === 0) return;
    setRows((current) => [...current, ...chosen.map((file, index) => ({ key: `${file.name}-${file.size}-${current.length + index}`, file, employeeId: matchPayslip(file.name, people) ?? '', state: 'ready' as const, problem: null }))]);
    if (inputRef.current) inputRef.current.value = '';
  }
  const waiting = rows.filter((row) => row.state !== 'done');
  const twice = (row: Row) => row.employeeId !== '' && rows.some((other) => other.key !== row.key && other.employeeId === row.employeeId);
  const ready = waiting.length > 0 && waiting.every((row) => row.employeeId && !twice(row)) && /^\d{4}-\d{2}$/.test(month);

  /** What to check on a line before sending: nobody found, a similar name, a payslip already filed for that month. */
  function warning(row: Row): string | null {
    if (row.state === 'done') return null;
    if (!row.employeeId) return t(matchesSeveral(row.file.name, people) ? 'payslips.several' : 'payslips.nobody');
    if (sent.includes(row.employeeId)) return t('payslips.alreadySent', { month: formatMonth(locale, month) });
    const close = closeNames(row.file.name, row.employeeId, people);
    return close.length ? t('payslips.closeName', { names: close.map((person) => `${person.name} (${person.employeeNumber})`).join(', ') }) : null;
  }

  async function sendOne(row: Row): Promise<string | null> {
    const base = `/api/hr/employees/${row.employeeId}/documents`;
    const mimeType = fileMimeType(row.file);
    const signed = await sendBusinessRequest<{ item: { uploadUrl: string; storageKey: string } }>(`${base}/upload-url`, 'POST', { fileName: row.file.name, mimeType, size: row.file.size });
    if (!signed.ok) return apiMessageText(locale, signed.message);
    if (!(await putWithProgress(signed.data.item.uploadUrl, row.file, mimeType, () => undefined))) return t('documents.uploadFailed');
    const saved = await sendBusinessRequest(base, 'POST', { storageKey: signed.data.item.storageKey, fileName: row.file.name, mimeType, name: t('payslips.period', { month: formatMonth(locale, month) }), category: 'payslip', period: month, confidential: true, visibleToEmployee: true });
    return saved.ok ? null : apiMessageText(locale, saved.message);
  }
  async function send() {
    setSending(true);
    let done = 0;
    // One after the other: a payslip that fails keeps its place and can be sent again.
    for (const row of waiting) {
      patch(row.key, { state: 'sending', problem: null });
      const problem = await sendOne(row);
      patch(row.key, problem ? { state: 'failed', problem } : { state: 'done' });
      if (!problem) done += 1;
    }
    setSending(false);
    void refreshSent();
    if (done) toast.success(hrCount(locale, 'payslips.sent', done));
  }

  return (
    <CrmShell title={t('payslips.title')}>
      <div className="space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-0.5">
            <h1 className="font-heading text-2xl font-bold tracking-tight">{t('payslips.title')}</h1>
            <p className="max-w-3xl text-sm text-muted-foreground">{t('payslips.subtitle')}</p>
          </div>
          <HrNav current="payslips" t={t} can={can} />
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <div className="space-y-1.5">
            <label htmlFor="payslip-month" className="block text-sm font-medium">
              {t('payslips.month')}
            </label>
            <Input id="payslip-month" type="month" className="w-48" value={month} disabled={sending} onChange={(event) => setMonth(event.target.value)} data-testid="hr-payslip-month" />
          </div>
          <input ref={inputRef} type="file" multiple accept="application/pdf" className="sr-only" tabIndex={-1} aria-label={t('payslips.choose')} onChange={(event) => choose(event.target.files)} data-testid="hr-payslip-input" />
          <Button type="button" variant="outline" className="min-h-11 sm:min-h-9" disabled={sending || !employees} onClick={() => inputRef.current?.click()} data-testid="hr-payslip-choose">
            <UploadCloudIcon className="size-4" aria-hidden />
            {t('payslips.choose')}
          </Button>
          {waiting.length ? (
            <Button type="button" className="min-h-11 sm:min-h-9" disabled={sending || !ready} onClick={() => void send()} data-testid="hr-payslip-send">
              {sending ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : <SendIcon className="size-4" aria-hidden />}
              {hrCount(locale, 'payslips.send', waiting.length)}
            </Button>
          ) : null}
        </div>
        {rows.length === 0 ? (
          <p
            className="rounded-2xl border border-dashed p-8 text-center text-sm text-muted-foreground"
            onDragOver={(event) => event.preventDefault()}
            onDrop={(event) => {
              event.preventDefault();
              if (employees) choose(event.dataTransfer.files);
            }}
          >
            {t('payslips.empty')}
          </p>
        ) : (
          <ul className="divide-y rounded-2xl border bg-background" data-testid="hr-payslip-list">
            {rows.map((row) => {
              const person = people.find((item) => item._id === row.employeeId);
              const check = warning(row);
              const problem = row.problem ?? (row.state === 'done' ? null : twice(row) ? t('payslips.twice') : null);
              return (
                <li key={row.key} className="flex flex-wrap items-center gap-3 px-4 py-3 text-sm">
                  <span className="min-w-0 flex-1 basis-48">
                    <span className="block font-medium break-all">{row.file.name}</span>
                    {problem ? <span className="block text-xs text-destructive">{problem}</span> : null}
                    {check ? <span className="block text-xs text-amber-700 dark:text-amber-400" data-testid="hr-payslip-warning">{check}</span> : null}
                    {person && !person.hasAccount ? <span className="block text-xs text-muted-foreground">{t('payslips.noAccount')}</span> : null}
                  </span>
                  <select aria-label={`${t('payslips.employee')}, ${row.file.name}`} className={cn('h-11 w-full rounded-md border bg-background px-2 sm:h-9 sm:w-64', !row.employeeId && 'border-amber-500')} value={row.employeeId} disabled={sending || row.state === 'done'} onChange={(event) => patch(row.key, { employeeId: event.target.value })}>
                    <option value="">{t('payslips.unmatched')}</option>
                    {people.map((item) => (
                      <option key={item._id} value={item._id}>
                        {`${item.name} (${item.employeeNumber})`}
                      </option>
                    ))}
                  </select>
                  {row.state === 'sending' ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : null}
                  {row.state === 'done' ? <Pill tone="green">{t('payslips.done')}</Pill> : row.state === 'failed' ? <Pill tone="red">{t('payslips.failed')}</Pill> : null}
                  {row.state !== 'done' && !sending ? (
                    <Button type="button" size="icon" variant="ghost" className="size-11 sm:size-8" aria-label={`${t('payslips.remove')} (${row.file.name})`} onClick={() => setRows((current) => current.filter((item) => item.key !== row.key))}>
                      <XIcon className="size-4" aria-hidden />
                    </Button>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </CrmShell>
  );
}

export default function PayslipsPage() {
  return (
    <Suspense fallback={null}>
      <PayslipsContent />
    </Suspense>
  );
}
