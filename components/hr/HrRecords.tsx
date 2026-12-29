'use client';

import { useState, type ReactNode } from 'react';

import { PencilIcon, PlusIcon } from 'lucide-react';
import { toast } from 'sonner';

import { DeleteButton } from '@/components/hr/DeleteButton';
import { AttachedFiles, UploadButton } from '@/components/hr/HrDocuments';
import { HrFormPanel, type FormValues, type HrField } from '@/components/hr/HrFormPanel';
import { dueTone, Empty, formatDay, hrText, Pill, Section, type HrText, type Locale, type Tone } from '@/components/hr/shared';
import { Button } from '@/components/ui/button';
import { apiMessageText, sendBusinessRequest } from '@/hooks/business-query';
import { businessToday } from '@/lib/calendar/view';
import { ACCIDENT_SEVERITIES, ACCIDENT_STATUSES, CREDENTIAL_KINDS, CREDENTIAL_LEAD_DAYS, CREDENTIAL_STATUSES, dueState, LICENCE_CATEGORIES, VISIT_KINDS, VISIT_OUTCOMES, VISIT_STATUSES, type HrRelatedType } from '@/lib/hr/constants';
import type { AccidentView, CredentialView, HrDocumentView, VisitView } from '@/lib/hr/types';

/** `base` = /api/hr/employees/<id>. Without `can`, the list is read-only (the employee's own page). */
type Common = { base: string; documentsBase: string; documents: HrDocumentView[]; can: { create: boolean; edit: boolean; delete: boolean }; canAttach: boolean; locale: Locale; onChanged: () => Promise<unknown> | void };
const options = (t: HrText, group: string, values: readonly string[]) => values.map((value) => ({ value, label: t(`${group}.${value}`) }));

function RecordRow({ common, type, path, id, name, onEdit, children }: { common: Common; type: HrRelatedType; path: string; id: string; name: string; onEdit: () => void; children: ReactNode }) {
  const t = hrText(common.locale);
  return (
    <li className="flex items-start gap-1 px-3 py-3 text-sm" data-testid={`hr-${type}-${id}`}>
      <div className="min-w-0 flex-1 space-y-1">
        {children}
        <AttachedFiles base={common.documentsBase} documents={common.documents} type={type} recordId={id} locale={common.locale} />
      </div>
      {common.canAttach ? <UploadButton base={common.documentsBase} extra={{ relatedType: type, relatedId: id, category: type === 'credential' ? 'certificate' : type === 'visit' ? 'medical' : 'accident' }} label={`${t('documents.attachTo')} (${name})`} icon="clip" variant="ghost" compact locale={common.locale} successMessage={t('documents.uploaded')} onUploaded={common.onChanged} testId={`hr-attach-${id}`} /> : null}
      {common.can.edit ? (
        <Button type="button" size="icon" variant="ghost" className="size-11 sm:size-8" aria-label={`${t('actions.edit')} ${name}`} title={t('actions.edit')} onClick={onEdit}>
          <PencilIcon className="size-4" aria-hidden />
        </Button>
      ) : null}
      {common.can.delete ? <DeleteButton url={`${common.base}/${path}/${id}`} label={`${t('actions.delete')} ${name}`} locale={common.locale} onDeleted={common.onChanged} /> : null}
    </li>
  );
}

const AddButton = ({ label, onClick, testId }: { label: string; onClick: () => void; testId: string }) => (
  <Button type="button" variant="outline" className="min-h-11 sm:min-h-9" onClick={onClick} data-testid={testId}>
    <PlusIcon className="size-4" aria-hidden />
    {label}
  </Button>
);
const Line = ({ children }: { children: ReactNode }) => <p className="text-xs break-words text-muted-foreground">{children}</p>;
const joined = (...parts: Array<string | null | undefined>) => parts.filter(Boolean).join(' · ');

// ── qualifications, trainings, driving licences ──────────────────────────────

export function CredentialSection({ credentials, ...common }: Common & { credentials: CredentialView[] }) {
  const { locale } = common;
  const t = hrText(locale);
  const [editing, setEditing] = useState<CredentialView | 'new' | null>(null);
  const row = editing === 'new' ? null : editing;
  const today = businessToday();
  const planned = (values: FormValues) => values.kind === 'training' && values.status === 'planned';
  const fields: HrField[] = [
    { name: 'kind', label: t('credentials.kind'), type: 'select', options: options(t, 'credentialKinds', CREDENTIAL_KINDS) },
    { name: 'status', label: t('credentials.status'), type: 'select', options: options(t, 'credentialStatuses', CREDENTIAL_STATUSES), when: (values) => values.kind === 'training' },
    { name: 'title', label: t('credentials.name'), required: true, maxLength: 160, wide: true, placeholder: t('credentials.namePlaceholder') },
    { name: 'categories', label: t('credentials.categories'), type: 'multi', options: LICENCE_CATEGORIES.map((value) => ({ value, label: value })), when: (values) => values.kind === 'driving_licence' },
    { name: 'issuer', label: t('credentials.issuer'), maxLength: 160 },
    { name: 'reference', label: t('credentials.reference'), maxLength: 80 },
    { name: 'obtainedOn', label: t('credentials.obtainedOn'), type: 'date' },
    { name: 'expiresOn', label: t('credentials.expiresOn'), type: 'date', when: (values) => !planned(values) },
    { name: 'leadDays', label: t('credentials.leadDays'), type: 'number', when: (values) => !planned(values) && Boolean(values.expiresOn) },
    { name: 'notes', label: t('credentials.notes'), type: 'textarea', maxLength: 1000 },
  ];
  return (
    <Section title={t('credentials.title')} action={common.can.create ? <AddButton label={t('credentials.new')} onClick={() => setEditing('new')} testId="hr-credential-add" /> : null} testId="hr-credentials">
      {credentials.length === 0 ? (
        <Empty>{t('credentials.empty')}</Empty>
      ) : (
        <ul className="divide-y rounded-xl border">
          {credentials.map((item) => {
            const state = dueState(item.expiresOn, item.leadDays, today);
            return (
              <RecordRow key={item._id} common={common} type="credential" path="credentials" id={item._id} name={item.title} onEdit={() => setEditing(item)}>
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="font-medium break-words">{item.title}</span>
                  {item.status === 'planned' ? <Pill tone="blue">{t('credentialStatuses.planned')}</Pill> : item.expiresOn ? <Pill tone={dueTone(state)}>{t(`dueStates.${state}`)}</Pill> : null}
                  {item.categories.map((category) => (
                    <Pill key={category}>{category}</Pill>
                  ))}
                </div>
                <Line>{joined(t(`credentialKinds.${item.kind}`), item.issuer, item.reference)}</Line>
                <Line>{item.status === 'planned' ? (item.obtainedOn ? t('credentials.on', { date: formatDay(locale, item.obtainedOn) }) : null) : item.expiresOn ? t('credentials.validUntil', { date: formatDay(locale, item.expiresOn) }) : t('credentials.noExpiry')}</Line>
                {item.notes ? <Line>{item.notes}</Line> : null}
              </RecordRow>
            );
          })}
        </ul>
      )}
      {editing ? (
        <HrFormPanel
          open
          onOpenChange={(next) => (next ? undefined : setEditing(null))}
          title={row ? row.title : t('credentials.new')}
          fields={fields}
          initial={{ kind: row?.kind ?? 'qualification', status: row?.status ?? 'completed', title: row?.title ?? '', categories: row?.categories ?? [], issuer: row?.issuer ?? '', reference: row?.reference ?? '', obtainedOn: row?.obtainedOn ?? '', expiresOn: row?.expiresOn ?? '', leadDays: String(row?.leadDays ?? CREDENTIAL_LEAD_DAYS), notes: row?.notes ?? '' }}
          submit={(values) => {
            // A field that is not shown is emptied, not kept from before.
            const body = { expiresOn: null, ...values };
            return row ? sendBusinessRequest(`${common.base}/credentials/${row._id}`, 'PUT', body) : sendBusinessRequest(`${common.base}/credentials`, 'POST', body);
          }}
          onSaved={common.onChanged}
          locale={locale}
          testId="hr-credential-form"
        />
      ) : null}
    </Section>
  );
}

// ── occupational health ──────────────────────────────────────────────────────

const VISIT_TONES: Record<string, Tone> = { planned: 'blue', done: 'green', missed: 'red', cancelled: 'neutral' };
const OUTCOME_TONES: Record<string, Tone> = { fit: 'green', fit_with_restrictions: 'amber', unfit: 'red' };

export function VisitSection({ visits, self = false, ...common }: Common & { visits: VisitView[]; self?: boolean }) {
  const { locale } = common;
  const t = hrText(locale);
  const [editing, setEditing] = useState<VisitView | 'new' | null>(null);
  const row = editing === 'new' ? null : editing;
  const done = (values: FormValues) => values.status === 'done';
  const fields: HrField[] = [
    { name: 'kind', label: t('visits.kind'), type: 'select', options: options(t, 'visitKinds', VISIT_KINDS) },
    { name: 'status', label: t('visits.status'), type: 'select', options: options(t, 'visitStatuses', VISIT_STATUSES) },
    { name: 'visitDate', label: t('visits.visitDate'), type: 'date', required: true },
    { name: 'visitTime', label: t('visits.visitTime'), type: 'time' },
    { name: 'provider', label: t('visits.provider'), maxLength: 160 },
    { name: 'location', label: t('visits.location'), maxLength: 200 },
    { name: 'outcome', label: t('visits.outcome'), type: 'select', options: [{ value: '', label: t('visits.noOutcome') }, ...options(t, 'outcomes', VISIT_OUTCOMES)], when: done },
    { name: 'nextDueDate', label: t('visits.nextDueDate'), type: 'date', when: done },
    { name: 'restrictions', label: t('visits.restrictions'), type: 'textarea', maxLength: 1000, when: (values) => done(values) && values.outcome === 'fit_with_restrictions' },
    { name: 'notes', label: t('visits.notes'), type: 'textarea', maxLength: 1000 },
  ];
  return (
    <Section title={self ? t('self.nextVisits') : t('visits.title')} hint={self ? undefined : t('visits.hint')} action={common.can.create ? <AddButton label={t('visits.new')} onClick={() => setEditing('new')} testId="hr-visit-add" /> : null} testId="hr-visits">
      {visits.length === 0 ? (
        <Empty>{t('visits.empty')}</Empty>
      ) : (
        <ul className="divide-y rounded-xl border">
          {visits.map((item) => {
            const name = `${t(`visitKinds.${item.kind}`)}, ${formatDay(locale, item.visitDate)}`;
            return (
              <RecordRow key={item._id} common={common} type="visit" path="visits" id={item._id} name={name} onEdit={() => setEditing(item)}>
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="font-medium">{joined(formatDay(locale, item.visitDate, 'long'), item.visitTime)}</span>
                  <Pill tone={VISIT_TONES[item.status]}>{t(`visitStatuses.${item.status}`)}</Pill>
                  {item.outcome ? <Pill tone={OUTCOME_TONES[item.outcome]}>{t(`outcomes.${item.outcome}`)}</Pill> : null}
                </div>
                <Line>{joined(t(`visitKinds.${item.kind}`), item.provider, item.location)}</Line>
                {item.restrictions ? <Line>{`${t('visits.restrictions')}: ${item.restrictions}`}</Line> : null}
                {item.nextDueDate ? <Line>{t('visits.nextDue', { date: formatDay(locale, item.nextDueDate) })}</Line> : null}
                {item.notes ? <Line>{item.notes}</Line> : null}
              </RecordRow>
            );
          })}
        </ul>
      )}
      {editing ? (
        <HrFormPanel
          open
          onOpenChange={(next) => (next ? undefined : setEditing(null))}
          title={t(row ? 'visits.title' : 'visits.new')}
          description={t('visits.hint')}
          fields={fields}
          initial={{ kind: row?.kind ?? 'periodic', status: row?.status ?? 'planned', visitDate: row?.visitDate ?? '', visitTime: row?.visitTime ?? '', provider: row?.provider ?? '', location: row?.location ?? '', outcome: row?.outcome ?? '', nextDueDate: row?.nextDueDate ?? '', restrictions: row?.restrictions ?? '', notes: row?.notes ?? '' }}
          submit={(values) => {
            const body = { restrictions: null, ...values };
            return row ? sendBusinessRequest(`${common.base}/visits/${row._id}`, 'PUT', body) : sendBusinessRequest(`${common.base}/visits`, 'POST', body);
          }}
          onSaved={common.onChanged}
          locale={locale}
          testId="hr-visit-form"
        />
      ) : null}
    </Section>
  );
}

// ── workplace accidents ──────────────────────────────────────────────────────

const ACCIDENT_TONES: Record<string, Tone> = { reported: 'red', declared: 'blue', closed: 'neutral' };

export function AccidentSection({ accidents, self = false, ...common }: Common & { accidents: AccidentView[]; self?: boolean }) {
  const { locale } = common;
  const t = hrText(locale);
  const [editing, setEditing] = useState<AccidentView | 'new' | null>(null);
  const row = editing === 'new' ? null : editing;
  const stopped = (values: FormValues) => values.severity === 'work_stoppage';
  const fields: HrField[] = [
    { name: 'occurredOn', label: t('accidents.occurredOn'), type: 'date', required: true },
    { name: 'occurredTime', label: t('accidents.occurredTime'), type: 'time' },
    { name: 'projectId', label: t('time.project'), type: 'project', wide: true, placeholder: t('time.noProject'), current: row?.project ? { _id: row.project._id, name: row.project.label } : null },
    { name: 'place', label: t('accidents.place'), maxLength: 200, wide: true, hint: t('accidents.placeHint') },
    { name: 'description', label: t('accidents.description'), type: 'textarea', required: true, maxLength: 3000 },
    { name: 'injury', label: t('accidents.injury'), maxLength: 500 },
    { name: 'witnesses', label: t('accidents.witnesses'), maxLength: 500 },
    { name: 'severity', label: t('accidents.severity'), type: 'select', options: options(t, 'severities', ACCIDENT_SEVERITIES) },
    { name: 'status', label: t('accidents.status'), type: 'select', options: options(t, 'accidentStatuses', ACCIDENT_STATUSES) },
    { name: 'stoppageFrom', label: t('accidents.stoppageFrom'), type: 'date', when: stopped },
    { name: 'stoppageTo', label: t('accidents.stoppageTo'), type: 'date', when: stopped },
    ...(row?.absenceId ? [] : [{ name: 'recordAbsence', label: t('accidents.recordAbsence'), type: 'checkbox' as const, when: (values: FormValues) => stopped(values) && Boolean(values.stoppageFrom && values.stoppageTo) }]),
    { name: 'declaredOn', label: t('accidents.declaredOn'), type: 'date' },
    { name: 'declarationReference', label: t('accidents.declarationReference'), maxLength: 80 },
    { name: 'notes', label: t('accidents.notes'), type: 'textarea', maxLength: 2000 },
  ];
  return (
    <Section title={self ? t('self.accidents') : t('accidents.title')} action={common.can.create ? <AddButton label={t('accidents.new')} onClick={() => setEditing('new')} testId="hr-accident-add" /> : null} testId="hr-accidents">
      {accidents.length === 0 ? (
        <Empty>{t('accidents.empty')}</Empty>
      ) : (
        <ul className="divide-y rounded-xl border">
          {accidents.map((item) => (
            <RecordRow key={item._id} common={common} type="accident" path="accidents" id={item._id} name={formatDay(locale, item.occurredOn)} onEdit={() => setEditing(item)}>
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="font-medium">{joined(formatDay(locale, item.occurredOn, 'long'), item.occurredTime)}</span>
                <Pill tone={ACCIDENT_TONES[item.status]}>{t(`accidentStatuses.${item.status}`)}</Pill>
                <Pill>{t(`severities.${item.severity}`)}</Pill>
              </div>
              <p className="break-words whitespace-pre-line">{item.description}</p>
              <Line>{joined(item.project?.label, item.place, item.injury)}</Line>
              {item.stoppageFrom && item.stoppageTo ? <Line>{joined(t('accidents.offWork', { from: formatDay(locale, item.stoppageFrom), to: formatDay(locale, item.stoppageTo) }), item.absenceId ? t('accidents.absenceRecorded') : null)}</Line> : null}
              {item.declaredOn ? <Line>{joined(`${t('accidents.declaredOn')} ${formatDay(locale, item.declaredOn)}`, item.declarationReference)}</Line> : null}
              {item.selfReported && !self ? <Line>{t('accidents.selfReported')}</Line> : null}
              {item.notes ? <Line>{item.notes}</Line> : null}
            </RecordRow>
          ))}
        </ul>
      )}
      {editing ? (
        <HrFormPanel<{ item: { absenceError: string | null } }>
          open
          onOpenChange={(next) => (next ? undefined : setEditing(null))}
          title={t(row ? 'accidents.title' : 'accidents.new')}
          fields={fields}
          initial={{ occurredOn: row?.occurredOn ?? '', occurredTime: row?.occurredTime ?? '', projectId: row?.project?._id ?? '', place: row?.place ?? '', description: row?.description ?? '', injury: row?.injury ?? '', witnesses: row?.witnesses ?? '', severity: row?.severity ?? 'first_aid', status: row?.status ?? 'reported', stoppageFrom: row?.stoppageFrom ?? '', stoppageTo: row?.stoppageTo ?? '', recordAbsence: false, declaredOn: row?.declaredOn ?? '', declarationReference: row?.declarationReference ?? '', notes: row?.notes ?? '' }}
          submit={(values) => (row ? sendBusinessRequest(`${common.base}/accidents/${row._id}`, 'PUT', values) : sendBusinessRequest(`${common.base}/accidents`, 'POST', values))}
          onSaved={(data) => {
            if (data.item.absenceError) toast.warning(t('accidents.absenceFailed', { reason: apiMessageText(locale, data.item.absenceError) }));
            return common.onChanged();
          }}
          locale={locale}
          testId="hr-accident-form"
        />
      ) : null}
    </Section>
  );
}
