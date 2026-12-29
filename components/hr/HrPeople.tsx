'use client';

import { useState, type FormEvent } from 'react';

import { Loader2Icon, PencilIcon, PlusIcon, XIcon } from 'lucide-react';
import { toast } from 'sonner';

import { ResponsivePanel } from '@/components/business/ResponsivePanel';
import { selectClass } from '@/components/hr/HrFormPanel';
import { Empty, hrText, PhoneLink, Pill, Section, type HrText, type Locale } from '@/components/hr/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { apiFieldErrors, apiMessageText, sendBusinessRequest } from '@/hooks/business-query';
import { useDirtySnapshot, useUnsavedChangesGuard } from '@/hooks/useUnsavedChangesGuard';
import { EMERGENCY_CONTACTS_MAX, LANGUAGE_CODES, LANGUAGE_LEVELS, LANGUAGES_MAX } from '@/lib/hr/constants';
import { employeeCountryOptions, employeeCountryValue } from '@/lib/hr/countries';
import type { EmergencyContact, EmployeeAddress, EmployeeLanguage, EmployeeView } from '@/lib/hr/types';

type Draft = { languages: EmployeeLanguage[]; contacts: EmergencyContact[]; phone: string; email: string; address: EmployeeAddress };
const ADDRESS = ['street', 'postalCode', 'city', 'country'] as const;

/**
 * `languages` / `contacts`: one list of an employee file (HR). `own`: what the employee may change themselves, which is
 * the contact details and the emergency contacts.
 */
export function PeoplePanel({ mode, employee, url, savedMessage, locale, onOpenChange, onSaved }: { mode: 'languages' | 'contacts' | 'own'; employee: EmployeeView; url: string; savedMessage?: string; locale: Locale; onOpenChange: (open: boolean) => void; onSaved: () => Promise<unknown> | void }) {
  const t = hrText(locale);
  const [draft, setDraft] = useState<Draft>({ languages: employee.languages, contacts: employee.emergencyContacts, phone: employee.phone ?? '', email: employee.email ?? '', address: employee.address });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const snapshot = useDirtySnapshot(draft, mode);
  const guard = useUnsavedChangesGuard({ isDirty: snapshot.dirty, onSave: () => save() });
  const close = () => guard.requestLeave(() => onOpenChange(false));
  const setContact = (index: number, change: Partial<EmergencyContact>) => setDraft((current) => ({ ...current, contacts: current.contacts.map((row, at) => (at === index ? { ...row, ...change } : row)) }));
  const setLanguage = (index: number, change: Partial<EmployeeLanguage>) => setDraft((current) => ({ ...current, languages: current.languages.map((row, at) => (at === index ? { ...row, ...change } : row)) }));
  const unused = LANGUAGE_CODES.filter((code) => !draft.languages.some((row) => row.code === code));

  async function save(): Promise<boolean> {
    setSaving(true);
    const body = mode === 'languages' ? { languages: draft.languages } : mode === 'contacts' ? { emergencyContacts: draft.contacts } : { phone: draft.phone, email: draft.email, address: draft.address, emergencyContacts: draft.contacts };
    const result = await sendBusinessRequest(url, 'PATCH', body);
    setSaving(false);
    if (!result.ok) {
      setErrors(apiFieldErrors(locale, result.errors));
      toast.error(apiMessageText(locale, result.message));
      return false;
    }
    toast.success(savedMessage ?? t('actions.saved'));
    await onSaved();
    guard.allowLeave();
    onOpenChange(false);
    return true;
  }
  const error = (path: string) => (errors[path] ? <p className="text-xs text-destructive" role="alert">{errors[path]}</p> : null);
  const title = mode === 'languages' ? t('detail.languages') : mode === 'contacts' ? t('detail.emergency') : t('self.editContact');

  return (
    <ResponsivePanel open onOpenChange={(next) => (next ? undefined : close())} title={title} testId="hr-people-form">
      <form
        onSubmit={(event: FormEvent) => {
          event.preventDefault();
          void save();
        }}
        className="space-y-4 pt-2"
        noValidate
      >
        <fieldset disabled={saving} className="space-y-4">
          {mode === 'own' ? (
            <div className="grid gap-3 sm:grid-cols-2">
              {(['phone', 'email'] as const).map((key) => (
                <div key={key} className="space-y-1.5">
                  <Label htmlFor={`own-${key}`}>{t(`form.${key}`)}</Label>
                  <Input id={`own-${key}`} type={key === 'phone' ? 'tel' : 'email'} value={draft[key]} onChange={(event) => setDraft({ ...draft, [key]: event.target.value })} data-testid={`hr-own-${key}`} />
                  {error(key)}
                </div>
              ))}
              {ADDRESS.map((key) => (
                <div key={key} className={key === 'street' ? 'space-y-1.5 sm:col-span-2' : 'space-y-1.5'}>
                  <Label htmlFor={`own-${key}`}>{t(`form.${key}`)}</Label>
                  {key === 'country' ? (
                    <select id={`own-${key}`} className={selectClass} value={employeeCountryValue(draft.address.country)} onChange={(event) => setDraft({ ...draft, address: { ...draft.address, country: event.target.value } })}>
                      {employeeCountryOptions(locale, employee.address.country).map((option) => (
                        <option key={option.value} value={option.value}>
                          {option.label}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <Input id={`own-${key}`} value={draft.address[key] ?? ''} onChange={(event) => setDraft({ ...draft, address: { ...draft.address, [key]: event.target.value } })} />
                  )}
                  {error(`address.${key}`)}
                </div>
              ))}
              <h3 className="border-b pt-3 pb-1 text-sm font-semibold sm:col-span-2">{t('detail.emergency')}</h3>
            </div>
          ) : null}
          {mode === 'languages' ? (
            <>
              {draft.languages.map((row, index) => (
                <div key={row.code} className="flex items-end gap-2">
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <Label htmlFor={`language-${index}`}>{t('languageForm.language')}</Label>
                    <select id={`language-${index}`} className={selectClass} value={row.code} onChange={(event) => setLanguage(index, { code: event.target.value as EmployeeLanguage['code'] })}>
                      {LANGUAGE_CODES.filter((code) => code === row.code || unused.includes(code)).map((code) => (
                        <option key={code} value={code}>
                          {t(`languages.${code}`)}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <Label htmlFor={`level-${index}`}>{t('languageForm.level')}</Label>
                    <select id={`level-${index}`} className={selectClass} value={row.level} onChange={(event) => setLanguage(index, { level: event.target.value as EmployeeLanguage['level'] })}>
                      {LANGUAGE_LEVELS.map((level) => (
                        <option key={level} value={level}>
                          {t(`levels.${level}`)}
                        </option>
                      ))}
                    </select>
                  </div>
                  <Button type="button" size="icon" variant="ghost" className="size-11 sm:size-9" aria-label={`${t('languageForm.remove')} (${t(`languages.${row.code}`)})`} onClick={() => setDraft({ ...draft, languages: draft.languages.filter((_, at) => at !== index) })}>
                    <XIcon className="size-4" aria-hidden />
                  </Button>
                </div>
              ))}
              {unused.length > 0 && draft.languages.length < LANGUAGES_MAX ? (
                <Button type="button" variant="outline" className="min-h-11 sm:min-h-9" onClick={() => setDraft({ ...draft, languages: [...draft.languages, { code: unused[0], level: 'B1' }] })} data-testid="hr-language-add">
                  <PlusIcon className="size-4" aria-hidden />
                  {t('languageForm.add')}
                </Button>
              ) : null}
            </>
          ) : (
            <>
              {draft.contacts.map((row, index) => (
                <div key={index} className="space-y-3 rounded-xl border p-3">
                  <div className="grid gap-3 sm:grid-cols-2">
                    {(['name', 'relation', 'phone', 'secondPhone'] as const).map((key) => (
                      <div key={key} className="space-y-1.5">
                        <Label htmlFor={`contact-${index}-${key}`}>
                          {t(`emergency.${key}`)}
                          {key === 'name' || key === 'phone' ? <span aria-hidden> *</span> : null}
                        </Label>
                        <Input id={`contact-${index}-${key}`} type={key === 'phone' || key === 'secondPhone' ? 'tel' : 'text'} value={row[key] ?? ''} onChange={(event) => setContact(index, { [key]: event.target.value })} data-testid={`hr-contact-${index}-${key}`} />
                        {error(`emergencyContacts.${index}.${key}`)}
                      </div>
                    ))}
                  </div>
                  <Button type="button" size="sm" variant="ghost" className="min-h-11 sm:min-h-8" onClick={() => setDraft({ ...draft, contacts: draft.contacts.filter((_, at) => at !== index) })}>
                    <XIcon className="size-4" aria-hidden />
                    {t('emergency.remove')}
                  </Button>
                </div>
              ))}
              {draft.contacts.length < EMERGENCY_CONTACTS_MAX ? (
                <Button type="button" variant="outline" className="min-h-11 sm:min-h-9" onClick={() => setDraft({ ...draft, contacts: [...draft.contacts, { name: '', relation: null, phone: '', secondPhone: null }] })} data-testid="hr-contact-add">
                  <PlusIcon className="size-4" aria-hidden />
                  {t('emergency.add')}
                </Button>
              ) : null}
            </>
          )}
        </fieldset>
        <div className="flex justify-end gap-2 border-t pt-4">
          <Button type="button" variant="outline" className="min-h-11 sm:min-h-9" onClick={close}>
            {t('actions.cancel')}
          </Button>
          <Button type="submit" className="min-h-11 sm:min-h-9" disabled={saving} data-testid="hr-people-submit">
            {saving ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : null}
            {t('actions.save')}
          </Button>
        </div>
      </form>
    </ResponsivePanel>
  );
}

const EditButton = ({ label, onClick, testId }: { label: string; onClick: () => void; testId: string }) => (
  <Button type="button" size="sm" variant="outline" className="min-h-11 sm:min-h-8" onClick={onClick} data-testid={testId}>
    <PencilIcon className="size-3.5" aria-hidden />
    {label}
  </Button>
);

export function EmergencyList({ contacts, t }: { contacts: EmergencyContact[]; t: HrText }) {
  if (contacts.length === 0) return <Empty>{t('detail.emergencyEmpty')}</Empty>;
  return (
    <ul className="divide-y rounded-xl border">
      {contacts.map((contact, index) => (
        <li key={index} className="flex flex-wrap items-center justify-between gap-x-4 px-3 py-2 text-sm">
          <span className="min-w-0">
            <span className="font-medium">{contact.name}</span>
            {contact.relation ? <span className="text-muted-foreground"> · {contact.relation}</span> : null}
          </span>
          <span className="flex flex-wrap gap-x-4">
            <PhoneLink phone={contact.phone} />
            {contact.secondPhone ? <PhoneLink phone={contact.secondPhone} /> : null}
          </span>
        </li>
      ))}
    </ul>
  );
}

export function EmergencySection({ employee, locale, onEdit }: { employee: EmployeeView; locale: Locale; onEdit?: () => void }) {
  const t = hrText(locale);
  return (
    <Section title={t('detail.emergency')} action={onEdit ? <EditButton label={t('actions.edit')} onClick={onEdit} testId="hr-emergency-edit" /> : null} testId="hr-emergency">
      <EmergencyList contacts={employee.emergencyContacts} t={t} />
    </Section>
  );
}

export function LanguageSection({ employee, locale, onEdit }: { employee: EmployeeView; locale: Locale; onEdit?: () => void }) {
  const t = hrText(locale);
  return (
    <Section title={t('detail.languages')} action={onEdit ? <EditButton label={t('actions.edit')} onClick={onEdit} testId="hr-languages-edit" /> : null} testId="hr-languages">
      {employee.languages.length === 0 ? (
        <Empty>{t('detail.languagesEmpty')}</Empty>
      ) : (
        <ul className="flex flex-wrap gap-1.5">
          {employee.languages.map((row) => (
            <li key={row.code}>
              <Pill>{`${t(`languages.${row.code}`)} · ${row.level === 'native' ? t('levels.native') : row.level}`}</Pill>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}
