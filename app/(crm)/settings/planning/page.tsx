'use client';

import { useMemo, useState, type FormEvent } from 'react';
import { useDirtySnapshot, useUnsavedChangesGuard } from '@/hooks/useUnsavedChangesGuard';

import Link from 'next/link';
import useSWR from 'swr';

import { ArchiveIcon, ArchiveRestoreIcon, InfoIcon, Loader2Icon, PlusIcon, Trash2Icon, TruckIcon } from 'lucide-react';
import { toast } from 'sonner';

import { paletteOf } from '@/components/planning/planner/palette';
import { useLocale } from '@/components/providers/locale-provider';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { apiFieldErrors, apiMessageText, sendBusinessRequest } from '@/hooks/business-query';
import { useAuthMe } from '@/hooks/useAuthMe';
import { fetchJson } from '@/hooks/useCustomFields';
import { PLANNING_SETTINGS_KEY, usePlanningSettings, useTeams, type TeamItem } from '@/hooks/usePlanningSettings';
import { translate } from '@/lib/i18n/messages';
import {
  BIRTHDAY_VISIBILITIES,
  DEPARTMENT_COLORS,
  INTERNAL_EVENT_VISIBILITIES,
  WEEKDAYS,
  type BirthdayVisibility,
  type DepartmentColor,
  type PlanningDepartment,
} from '@/lib/planning/resources';
import { hasModuleActionAccess } from '@/lib/route-access';
import { cn } from '@/lib/utils';

type Person = { _id: string; name: string; jobTitle: string | null; departmentKey: string | null; birthDate: string | null };
type CustomCategory = { key: string; label: string; color: string; blocks: boolean; visibility: (typeof INTERNAL_EVENT_VISIBILITIES)[number] };

const selectClass = 'h-11 w-full rounded-md border bg-background px-2 text-sm sm:h-9';

/** « Peinture & carrosserie » → « peinture_carrosserie »: a stable key, unique in the list. */
function keyOf(label: string, taken: string[], prefix = '') {
  const base =
    label
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 30) || 'item';
  let key = `${prefix}${base}`;
  for (let index = 2; taken.includes(key); index += 1) key = `${prefix}${base}_${index}`;
  return key;
}

function ColorSelect({ value, onChange, label, disabled }: { value: string; onChange: (value: DepartmentColor) => void; label: string; disabled?: boolean }) {
  return (
    <div className="flex items-center gap-2">
      <span className={cn('size-3 shrink-0 rounded-full', paletteOf(value).dot)} aria-hidden />
      <select aria-label={label} className={cn(selectClass, 'w-32')} value={value} disabled={disabled} onChange={(event) => onChange(event.target.value as DepartmentColor)}>
        {DEPARTMENT_COLORS.map((color) => (
          <option key={color} value={color}>
            {color}
          </option>
        ))}
      </select>
    </div>
  );
}

/**
 * Settings → Planning (Universal Planning spec 18 Dec 2026): working time, departments, teams, the internal agenda
 * (birthdays, company categories) and each member's job title, department and birth date. Equipment and vehicles are
 * managed in Fleet & equipment.
 */
export default function PlanningSettingsPage() {
  const { locale } = useLocale();
  const { user } = useAuthMe();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `planner.settings.${key}`, vars);
  const canManage =
    hasModuleActionAccess({ role: user?.role, modulePermissions: user?.modulePermissions, moduleKey: 'settings', action: 'manage' }) ||
    hasModuleActionAccess({ role: user?.role, modulePermissions: user?.modulePermissions, moduleKey: 'planning', action: 'manage' });
  const { settings, mutate } = usePlanningSettings(Boolean(user));
  const { data: peopleData, mutate: mutatePeople } = useSWR<{ items: Person[] }>(canManage ? '/api/settings/planning/people' : null, fetchJson, { revalidateOnFocus: false });
  const people = useMemo(() => peopleData?.items ?? [], [peopleData]);

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h2 className="text-lg font-semibold">{t('title')}</h2>
        <p className="max-w-3xl text-sm text-muted-foreground">{t('subtitle')}</p>
        {user && !canManage ? (
          <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
            <InfoIcon className="size-4" aria-hidden /> {translate(locale, 'garage.resources.readOnly')}
          </p>
        ) : null}
      </div>
      {!settings ? (
        <Skeleton className="h-72 w-full rounded-2xl" />
      ) : (
        <>
          <GeneralSettings key={JSON.stringify([settings.planning, settings.agenda])} settings={settings} canManage={canManage} onSaved={() => mutate()} />
          <TeamsSection people={people} departments={settings.planning.departments} canManage={canManage} onChanged={() => mutate()} />
          <section className="space-y-2 rounded-2xl border p-4">
            <h3 className="font-semibold">{t('resources')}</h3>
            <p className="text-sm text-muted-foreground">{t('resourcesHint')}</p>
            <Button asChild variant="outline" size="sm" className="min-h-11 sm:min-h-9">
              <Link href="/fleet">
                <TruckIcon className="size-4" aria-hidden />
                {t('openFleet')}
              </Link>
            </Button>
          </section>
          {canManage ? <PeopleSection people={people} departments={settings.planning.departments} onChanged={() => mutatePeople()} /> : null}
        </>
      )}
    </div>
  );
}

function GeneralSettings({
  settings,
  canManage,
  onSaved,
}: {
  settings: NonNullable<ReturnType<typeof usePlanningSettings>['settings']>;
  canManage: boolean;
  onSaved: () => Promise<unknown>;
}) {
  const { locale } = useLocale();
  const t = (key: string) => translate(locale, `planner.settings.${key}`);
  const [workingDays, setWorkingDays] = useState<number[]>(settings.planning.workingDays);
  const [dayStart, setDayStart] = useState(settings.planning.dayStart);
  const [dayEnd, setDayEnd] = useState(settings.planning.dayEnd);
  const [showWeekend, setShowWeekend] = useState(settings.planning.showWeekend);
  const [departments, setDepartments] = useState<PlanningDepartment[]>(settings.planning.departments);
  const [birthdays, setBirthdays] = useState<BirthdayVisibility>(settings.agenda.birthdays);
  const [categories, setCategories] = useState<CustomCategory[]>(settings.agenda.customCategories as CustomCategory[]);
  const [newDepartment, setNewDepartment] = useState('');
  const [newCategory, setNewCategory] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const disabled = !canManage || saving;

  // Client spec 21 Dec 2026 §1.1 (G1).
  const generalSnapshot = useDirtySnapshot({ workingDays, dayStart, dayEnd, showWeekend, departments, birthdays, categories }, 'loaded');
  useUnsavedChangesGuard({ isDirty: canManage && generalSnapshot.dirty, onSave: () => save() });

  async function save(event?: FormEvent): Promise<boolean> {
    event?.preventDefault();
    setSaving(true);
    const result = await sendBusinessRequest(PLANNING_SETTINGS_KEY, 'PATCH', {
      workingDays: [...workingDays].sort(),
      dayStart,
      dayEnd,
      showWeekend,
      departments,
      customCategories: categories,
      birthdays,
    });
    setSaving(false);
    if (!result.ok) {
      setErrors(Object.fromEntries(Object.entries(apiFieldErrors(locale, result.errors)).map(([field, message]) => [field.split('.')[0], message])));
      toast.error(apiMessageText(locale, result.message));
      return false;
    }
    setErrors({});
    generalSnapshot.markClean();
    toast.success(t('saved'));
    await onSaved();
    return true;
  }

  const error = (key: string) => (errors[key] ? <p className="text-xs text-destructive" role="alert">{errors[key]}</p> : null);

  return (
    <form onSubmit={(event) => void save(event)} className="space-y-6" data-testid="planning-settings-form">
      <section className="space-y-3 rounded-2xl border p-4">
        <h3 className="font-semibold">{t('workingTime')}</h3>
        <fieldset className="space-y-1.5">
          <legend className="text-sm font-medium">{t('workingDays')}</legend>
          <div className="flex flex-wrap gap-1.5">
            {WEEKDAYS.map((day) => {
              const on = workingDays.includes(day);
              return (
                <Button
                  key={day}
                  type="button"
                  size="sm"
                  variant={on ? 'default' : 'outline'}
                  aria-pressed={on}
                  disabled={disabled}
                  className="min-h-11 min-w-12 sm:min-h-8"
                  onClick={() => setWorkingDays(on ? workingDays.filter((value) => value !== day) : [...workingDays, day])}
                  data-testid={`planning-day-${day}`}
                >
                  {t(`days.${day}`)}
                </Button>
              );
            })}
          </div>
          {error('workingDays')}
        </fieldset>
        <div className="grid max-w-md grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <Label htmlFor="planning-day-start">{t('dayStart')}</Label>
            <Input id="planning-day-start" type="time" step={900} value={dayStart} disabled={disabled} onChange={(event) => setDayStart(event.target.value)} data-testid="planning-day-start" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="planning-day-end">{t('dayEnd')}</Label>
            <Input id="planning-day-end" type="time" step={900} value={dayEnd} disabled={disabled} onChange={(event) => setDayEnd(event.target.value)} data-testid="planning-day-end" />
            {error('dayEnd')}
          </div>
        </div>
        <label className="flex min-h-11 items-center gap-2 text-sm sm:min-h-8">
          <Checkbox checked={showWeekend} disabled={disabled} onCheckedChange={(next) => setShowWeekend(next === true)} />
          {t('showWeekend')}
        </label>
      </section>

      <section className="space-y-3 rounded-2xl border p-4">
        <div>
          <h3 className="font-semibold">{t('departments')}</h3>
          {settings.planning.departmentsSuggested ? <p className="text-sm text-muted-foreground">{t('departmentsHint')}</p> : null}
          {settings.config.departmentVariant === 'establishments' ? <p className="text-sm text-muted-foreground">{t('departmentsEstablishments')}</p> : null}
        </div>
        <ul className="space-y-2" data-testid="planning-departments">
          {departments.map((department, index) => (
            <li key={department.key} className="flex flex-wrap items-center gap-2">
              <Input
                aria-label={t('departmentName')}
                className="h-11 max-w-xs sm:h-9"
                value={department.label}
                maxLength={60}
                disabled={disabled}
                onChange={(event) => setDepartments(departments.map((row, position) => (position === index ? { ...row, label: event.target.value } : row)))}
              />
              <ColorSelect label={t('color')} value={department.color} disabled={disabled} onChange={(color) => setDepartments(departments.map((row, position) => (position === index ? { ...row, color } : row)))} />
              {canManage ? (
                <Button type="button" variant="ghost" size="icon" className="size-11 sm:size-9" aria-label={t('remove')} disabled={disabled} onClick={() => setDepartments(departments.filter((_, position) => position !== index))}>
                  <Trash2Icon className="size-4" aria-hidden />
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
        {error('departments')}
        {canManage ? (
          <div className="flex flex-wrap gap-2">
            <Input aria-label={t('addDepartment')} placeholder={t('addDepartment')} className="h-11 max-w-xs sm:h-9" value={newDepartment} maxLength={60} onChange={(event) => setNewDepartment(event.target.value)} data-testid="planning-new-department" />
            <Button
              type="button"
              variant="outline"
              className="min-h-11 sm:min-h-9"
              disabled={disabled || !newDepartment.trim()}
              onClick={() => {
                setDepartments([...departments, { key: keyOf(newDepartment, departments.map((row) => row.key)), label: newDepartment.trim(), color: DEPARTMENT_COLORS[departments.length % DEPARTMENT_COLORS.length] }]);
                setNewDepartment('');
              }}
              data-testid="planning-add-department"
            >
              <PlusIcon className="size-4" aria-hidden />
              {t('addDepartment')}
            </Button>
          </div>
        ) : null}
      </section>

      <section className="space-y-3 rounded-2xl border p-4">
        <h3 className="font-semibold">{t('agenda')}</h3>
        <fieldset className="space-y-1.5">
          <legend className="text-sm font-medium">{t('birthdays')}</legend>
          {BIRTHDAY_VISIBILITIES.map((value) => (
            <label key={value} className="flex min-h-11 items-center gap-2 text-sm sm:min-h-8">
              <input type="radio" name="birthdays" className="size-4" checked={birthdays === value} disabled={disabled} onChange={() => setBirthdays(value)} data-testid={`planning-birthdays-${value}`} />
              {t(`birthdayOptions.${value}`)}
            </label>
          ))}
        </fieldset>
        <div className="space-y-1.5">
          <p className="text-sm font-medium">{t('categories')}</p>
          <p className="text-xs text-muted-foreground">{t('categoriesHint')}</p>
          <ul className="space-y-2">
            {categories.map((category, index) => {
              const patch = (next: Partial<CustomCategory>) => setCategories(categories.map((row, position) => (position === index ? { ...row, ...next } : row)));
              return (
                <li key={category.key} className="flex flex-wrap items-center gap-2">
                  <Input aria-label={t('categoryName')} className="h-11 max-w-xs sm:h-9" value={category.label} maxLength={60} disabled={disabled} onChange={(event) => patch({ label: event.target.value })} />
                  <ColorSelect label={t('color')} value={category.color} disabled={disabled} onChange={(color) => patch({ color })} />
                  <select aria-label={translate(locale, 'agenda.ui.form.visibility')} className={cn(selectClass, 'w-44')} value={category.visibility} disabled={disabled} onChange={(event) => patch({ visibility: event.target.value as CustomCategory['visibility'] })}>
                    {INTERNAL_EVENT_VISIBILITIES.map((value) => (
                      <option key={value} value={value}>
                        {translate(locale, `agenda.ui.form.visibilityOptions.${value}`)}
                      </option>
                    ))}
                  </select>
                  <label className="flex min-h-11 items-center gap-2 text-sm sm:min-h-8">
                    <Checkbox checked={category.blocks} disabled={disabled} onCheckedChange={(next) => patch({ blocks: next === true })} />
                    {t('blocks')}
                  </label>
                  {canManage ? (
                    <Button type="button" variant="ghost" size="icon" className="size-11 sm:size-9" aria-label={t('remove')} disabled={disabled} onClick={() => setCategories(categories.filter((_, position) => position !== index))}>
                      <Trash2Icon className="size-4" aria-hidden />
                    </Button>
                  ) : null}
                </li>
              );
            })}
          </ul>
          {error('customCategories')}
          {canManage ? (
            <div className="flex flex-wrap gap-2">
              <Input aria-label={t('addCategory')} placeholder={t('addCategory')} className="h-11 max-w-xs sm:h-9" value={newCategory} maxLength={60} onChange={(event) => setNewCategory(event.target.value)} data-testid="planning-new-category" />
              <Button
                type="button"
                variant="outline"
                className="min-h-11 sm:min-h-9"
                disabled={disabled || !newCategory.trim()}
                onClick={() => {
                  setCategories([...categories, { key: keyOf(newCategory, categories.map((row) => row.key), 'custom:'), label: newCategory.trim(), color: 'slate', blocks: false, visibility: 'company' }]);
                  setNewCategory('');
                }}
                data-testid="planning-add-category"
              >
                <PlusIcon className="size-4" aria-hidden />
                {t('addCategory')}
              </Button>
            </div>
          ) : null}
        </div>
      </section>

      {canManage ? (
        <div className="flex justify-end">
          <Button type="submit" className="min-h-11 sm:min-h-9" disabled={saving} data-testid="planning-settings-save">
            {saving ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : null}
            {t('save')}
          </Button>
        </div>
      ) : null}
    </form>
  );
}

function TeamsSection({ people, departments, canManage, onChanged }: { people: Person[]; departments: PlanningDepartment[]; canManage: boolean; onChanged: () => Promise<unknown> }) {
  const { locale } = useLocale();
  const t = (key: string) => translate(locale, `planner.settings.${key}`);
  const [showArchived, setShowArchived] = useState(false);
  const { teams, mutate } = useTeams(true, showArchived);
  const [name, setName] = useState('');
  const [pending, setPending] = useState(false);

  async function create(event: FormEvent) {
    event.preventDefault();
    setPending(true);
    const result = await sendBusinessRequest('/api/teams', 'POST', { name });
    setPending(false);
    if (!result.ok) {
      toast.error(apiFieldErrors(locale, result.errors).name ?? apiMessageText(locale, result.message));
      return;
    }
    setName('');
    toast.success(t('saved'));
    await Promise.all([mutate(), onChanged()]);
  }

  return (
    <section className="space-y-3 rounded-2xl border p-4" data-testid="planning-teams">
      <h3 className="font-semibold">{t('teams')}</h3>
      {canManage ? (
        <form onSubmit={(event) => void create(event)} className="flex flex-wrap gap-2">
          <Input aria-label={t('teamName')} placeholder={t('teamName')} className="h-11 max-w-xs sm:h-9" value={name} maxLength={80} onChange={(event) => setName(event.target.value)} data-testid="planning-new-team" />
          <Button type="submit" variant="outline" className="min-h-11 sm:min-h-9" disabled={pending || !name.trim()} data-testid="planning-add-team">
            {pending ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : <PlusIcon className="size-4" aria-hidden />}
            {t('addTeam')}
          </Button>
        </form>
      ) : null}
      <label className="flex w-fit items-center gap-2 text-sm">
        <Checkbox checked={showArchived} onCheckedChange={(value) => setShowArchived(value === true)} />
        {translate(locale, 'garage.resources.showArchived')}
      </label>
      {!teams ? (
        <Skeleton className="h-24 w-full" />
      ) : teams.length === 0 ? (
        <p className="rounded-xl border border-dashed p-4 text-center text-sm text-muted-foreground">{t('noTeams')}</p>
      ) : (
        <ul className="divide-y rounded-xl border">
          {teams.map((team) => (
            <TeamRow
              key={`${team._id}:${team.archivedAt ?? ''}:${team.memberUserIds.join(',')}`}
              team={team}
              people={people}
              departments={departments}
              canManage={canManage}
              onChanged={async () => {
                await Promise.all([mutate(), onChanged()]);
              }}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

function TeamRow({ team, people, departments, canManage, onChanged }: { team: TeamItem; people: Person[]; departments: PlanningDepartment[]; canManage: boolean; onChanged: () => Promise<unknown> }) {
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `planner.settings.${key}`, vars);
  const [name, setName] = useState(team.name);
  const [color, setColor] = useState<string>(team.color ?? 'slate');
  const [leader, setLeader] = useState(team.leaderUserId ?? '');
  const [members, setMembers] = useState<string[]>(team.memberUserIds);
  const [department, setDepartment] = useState(team.departmentKey ?? '');
  const [pending, setPending] = useState(false);
  const archived = Boolean(team.archivedAt);
  const disabled = !canManage || archived || pending;
  const dirty =
    name !== team.name ||
    color !== (team.color ?? 'slate') ||
    leader !== (team.leaderUserId ?? '') ||
    department !== (team.departmentKey ?? '') ||
    members.length !== team.memberUserIds.length ||
    members.some((id) => !team.memberUserIds.includes(id));
  const nameOf = (id: string) => people.find((row) => row._id === id)?.name ?? '';

  async function patch(body: Record<string, unknown>) {
    setPending(true);
    const result = await sendBusinessRequest(`/api/teams/${team._id}`, 'PATCH', body);
    setPending(false);
    if (!result.ok) {
      toast.error(apiMessageText(locale, result.message));
      return;
    }
    toast.success(t('saved'));
    await onChanged();
  }

  return (
    <li className="space-y-2 p-3" data-testid={`planning-team-${team._id}`}>
      <div className="flex flex-wrap items-center gap-2">
        <Input aria-label={t('teamName')} className="h-11 max-w-xs sm:h-9" value={name} maxLength={80} disabled={disabled} onChange={(event) => setName(event.target.value)} />
        <ColorSelect label={t('color')} value={color} disabled={disabled} onChange={setColor} />
        <select aria-label={t('leader')} className={cn(selectClass, 'w-48')} value={leader} disabled={disabled} onChange={(event) => setLeader(event.target.value)}>
          <option value="">{t('noLeader')}</option>
          {people.map((person) => (
            <option key={person._id} value={person._id}>
              {person.name}
            </option>
          ))}
        </select>
        {departments.length ? (
          <select aria-label={t('department')} className={cn(selectClass, 'w-44')} value={department} disabled={disabled} onChange={(event) => setDepartment(event.target.value)}>
            <option value="">{t('noDepartment')}</option>
            {departments.map((row) => (
              <option key={row.key} value={row.key}>
                {row.label}
              </option>
            ))}
          </select>
        ) : null}
        {archived ? <Badge variant="secondary">{t('archived')}</Badge> : null}
        {canManage ? (
          <div className="ml-auto flex gap-2">
            {!archived && dirty ? (
              <Button
                size="sm"
                className="min-h-11 sm:min-h-8"
                disabled={pending || !name.trim()}
                onClick={() => void patch({ name, color, leaderUserId: leader || null, memberUserIds: members, departmentKey: department || null })}
                data-testid={`planning-team-save-${team._id}`}
              >
                {t('save')}
              </Button>
            ) : null}
            <Button size="sm" variant="outline" className="min-h-11 sm:min-h-8" disabled={pending} onClick={() => void patch({ archived: !archived })}>
              {archived ? <ArchiveRestoreIcon className="size-4" aria-hidden /> : <ArchiveIcon className="size-4" aria-hidden />}
              {archived ? t('restore') : t('archive')}
            </Button>
          </div>
        ) : null}
      </div>
      <details className="rounded-lg border px-2 py-1">
        <summary className="min-h-9 cursor-pointer py-1.5 text-sm">
          {t('members')} ({members.length}){members.length ? ` · ${members.map(nameOf).filter(Boolean).slice(0, 4).join(', ')}${members.length > 4 ? '…' : ''}` : ''}
        </summary>
        <div className="grid max-h-48 gap-1 overflow-y-auto py-1 sm:grid-cols-2 lg:grid-cols-3">
          {people.map((person) => (
            <label key={person._id} className="flex min-h-11 items-center gap-2 rounded px-1 text-sm hover:bg-muted/50 sm:min-h-8">
              <Checkbox
                checked={members.includes(person._id)}
                disabled={disabled}
                onCheckedChange={(next) => setMembers(next === true ? [...members, person._id] : members.filter((id) => id !== person._id))}
                data-testid={`planning-team-member-${team._id}-${person._id}`}
              />
              <span className="truncate">{person.name}</span>
            </label>
          ))}
        </div>
      </details>
    </li>
  );
}

function PeopleSection({ people, departments, onChanged }: { people: Person[]; departments: PlanningDepartment[]; onChanged: () => Promise<unknown> }) {
  const { locale } = useLocale();
  const t = (key: string) => translate(locale, `planner.settings.${key}`);
  return (
    <section className="space-y-3 rounded-2xl border p-4" data-testid="planning-people">
      <div>
        <h3 className="font-semibold">{t('people')}</h3>
        <p className="text-sm text-muted-foreground">{t('peopleHint')}</p>
      </div>
      <ul className="divide-y rounded-xl border">
        {people.map((person) => (
          <PersonRow key={`${person._id}:${person.jobTitle}:${person.departmentKey}:${person.birthDate}`} person={person} departments={departments} onChanged={onChanged} />
        ))}
      </ul>
    </section>
  );
}

function PersonRow({ person, departments, onChanged }: { person: Person; departments: PlanningDepartment[]; onChanged: () => Promise<unknown> }) {
  const { locale } = useLocale();
  const t = (key: string) => translate(locale, `planner.settings.${key}`);
  const [jobTitle, setJobTitle] = useState(person.jobTitle ?? '');
  const [department, setDepartment] = useState(person.departmentKey ?? '');
  const [birthDate, setBirthDate] = useState(person.birthDate ?? '');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dirty = jobTitle !== (person.jobTitle ?? '') || department !== (person.departmentKey ?? '') || birthDate !== (person.birthDate ?? '');

  useUnsavedChangesGuard({ isDirty: dirty, onSave: () => save() });

  async function save(): Promise<boolean> {
    setPending(true);
    const result = await sendBusinessRequest(`/api/settings/users/${person._id}/planning-profile`, 'PATCH', { jobTitle, departmentKey: department || null, birthDate: birthDate || null });
    setPending(false);
    if (!result.ok) {
      const fields = apiFieldErrors(locale, result.errors);
      setError(fields.birthDate ?? fields.jobTitle ?? apiMessageText(locale, result.message));
      return false;
    }
    toast.success(t('saved'));
    await onChanged();
    return true;
  }

  return (
    <li className="flex flex-wrap items-center gap-2 p-3" data-testid={`planning-person-${person._id}`}>
      <span className="w-40 truncate text-sm font-medium">{person.name}</span>
      <Input aria-label={t('jobTitle')} placeholder={t('jobTitle')} className="h-11 w-44 sm:h-9" value={jobTitle} maxLength={80} onChange={(event) => setJobTitle(event.target.value)} />
      {departments.length ? (
        <select aria-label={t('department')} className={cn(selectClass, 'w-44')} value={department} onChange={(event) => setDepartment(event.target.value)}>
          <option value="">{t('noDepartment')}</option>
          {departments.map((row) => (
            <option key={row.key} value={row.key}>
              {row.label}
            </option>
          ))}
        </select>
      ) : null}
      <label className="flex items-center gap-2 text-xs text-muted-foreground">
        {t('birthDate')}
        <Input type="date" className="h-11 w-40 sm:h-9" value={birthDate} max={new Date().toISOString().slice(0, 10)} onChange={(event) => {
            setBirthDate(event.target.value);
            setError(null);
          }} data-testid={`planning-person-birth-${person._id}`} />
      </label>
      {dirty ? (
        <Button size="sm" className="min-h-11 sm:min-h-8" disabled={pending} onClick={() => void save()} data-testid={`planning-person-save-${person._id}`}>
          {pending ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : null}
          {t('save')}
        </Button>
      ) : null}
      {error ? (
        <p className="basis-full text-xs text-destructive" role="alert">
          {error}
        </p>
      ) : null}
    </li>
  );
}
