'use client';

import { useState } from 'react';

import { PlusIcon } from 'lucide-react';

import { AbsenceList, type AbsenceAction } from '@/components/absences/absence-list';
import { AbsenceMonthView } from '@/components/absences/absence-month-view';
import { AbsenceRequestForm } from '@/components/absences/absence-request-form';
import { AbsenceReviewDialog, ConflictList } from '@/components/absences/absence-review-dialog';
import { useLocale } from '@/components/providers/locale-provider';
import { Button } from '@/components/ui/button';
import EmptyState from '@/components/ui/EmptyState';
import ErrorMessage from '@/components/ui/ErrorMessage';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { replaceQueryParam } from '@/hooks/business-query';
import { useAbsences, useRefreshAbsences, type AbsenceConflictItem, type AbsenceItem } from '@/hooks/useAbsences';
import { useCompanyUsers } from '@/hooks/useCompanyUsers';
import { ABSENCE_STATUSES, ABSENCE_TYPES } from '@/lib/absences/constants';
import { businessToday } from '@/lib/calendar/view';
import { translate } from '@/lib/i18n/messages';

const PAGE_SIZE = 20;

export type AbsencePermissions = { canCreate: boolean; canManage: boolean; canSeeTeam: boolean; canViewUsers: boolean };
export type AbsenceTab = 'mine' | 'team';

function Pager({ page, totalPages, onPage, label }: { page: number; totalPages: number; onPage: (page: number) => void; label: (key: string, vars?: Record<string, string | number>) => string }) {
  if (totalPages <= 1) return null;
  return (
    <div className="flex items-center justify-between gap-2 pt-1">
      <p className="text-xs text-muted-foreground">{label('page', { page, pages: totalPages })}</p>
      <div className="flex gap-2">
        <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => onPage(page - 1)}>
          {label('previous')}
        </Button>
        <Button variant="outline" size="sm" disabled={page >= totalPages} onClick={() => onPage(page + 1)}>
          {label('next')}
        </Button>
      </div>
    </div>
  );
}

/**
 * M05/F2: "My requests" (absences:create) and "Team requests" (team scope, M05-D2) tabs. The team tab lists pending
 * requests first (server order) with approve / reject, filters, and the month mini-view of approved absences.
 */
export function AbsencesWorkspace({ permissions, currentUserId, initialTab, title }: { permissions: AbsencePermissions; currentUserId: string; initialTab: string | null; title?: string }) {
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `absences.ui.${key}`, vars);
  const today = businessToday();
  const tabs: AbsenceTab[] = [...(permissions.canCreate ? (['mine'] as const) : []), ...(permissions.canSeeTeam ? (['team'] as const) : [])];
  const fallbackTab: AbsenceTab = permissions.canManage && permissions.canSeeTeam ? 'team' : tabs[0] ?? 'mine';
  const [tab, setTab] = useState<AbsenceTab>(() => (tabs.includes(initialTab as AbsenceTab) ? (initialTab as AbsenceTab) : fallbackTab));
  const [minePage, setMinePage] = useState(1);
  const [teamPage, setTeamPage] = useState(1);
  const [status, setStatus] = useState('');
  const [type, setType] = useState('');
  const [personId, setPersonId] = useState('');
  const [formOpen, setFormOpen] = useState(false);
  const [review, setReview] = useState<{ absence: AbsenceItem; action: AbsenceAction } | null>(null);
  const [conflicts, setConflicts] = useState<AbsenceConflictItem[]>([]);
  const refresh = useRefreshAbsences();

  const { users } = useCompanyUsers(permissions.canViewUsers && (permissions.canManage || permissions.canSeeTeam));
  const mine = useAbsences({ scope: 'mine', page: minePage, limit: PAGE_SIZE }, tab === 'mine' && permissions.canCreate);
  const team = useAbsences({ scope: 'team', status, type, userId: personId, page: teamPage, limit: PAGE_SIZE }, tab === 'team' && permissions.canSeeTeam);

  function actionsFor(absence: AbsenceItem): AbsenceAction[] {
    const own = absence.userId === currentUserId;
    const actions: AbsenceAction[] = [];
    if (permissions.canManage && absence.status === 'pending' && !own) actions.push('approve', 'reject');
    if (absence.status === 'pending' && (own || permissions.canManage)) actions.push('cancel');
    if (absence.status === 'approved' && permissions.canManage) actions.push('cancel');
    return actions;
  }

  function changeTab(value: string) {
    const next = value === 'team' ? 'team' : 'mine';
    setTab(next);
    replaceQueryParam('tab', next === fallbackTab ? null : next);
  }

  const list = (data: ReturnType<typeof useAbsences>, showPerson: boolean, emptyKey: string, page: number, onPage: (page: number) => void) =>
    data.error ? (
      <div className="space-y-2">
        <ErrorMessage message={t('loadFailed')} />
        <Button type="button" variant="outline" size="sm" onClick={() => void data.mutate()}>
          {t('retry')}
        </Button>
      </div>
    ) : data.isLoading && data.absences.length === 0 ? (
      <div className="space-y-2" role="status" aria-busy="true" aria-label={t('loading')}>
        {Array.from({ length: 3 }).map((_, index) => (
          <Skeleton key={index} className="h-20 w-full rounded-2xl" />
        ))}
      </div>
    ) : data.absences.length === 0 ? (
      <EmptyState message={t(emptyKey)} />
    ) : (
      <>
        <AbsenceList locale={locale} items={data.absences} showPerson={showPerson} actionsFor={actionsFor} onAction={(absence, action) => setReview({ absence, action })} />
        <Pager page={page} totalPages={data.pagination?.totalPages ?? 1} onPage={onPage} label={t} />
      </>
    );

  return (
    <div className="space-y-4" data-testid="absences-workspace">
      {/* Test report v3 (display): the page title and its subtitle form one block, like the other pages. */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div data-testid="absences-page-header">
          {title ? <h1 className="font-heading text-2xl font-bold tracking-tight">{title}</h1> : null}
          <p className={title ? 'mt-0.5 text-sm text-muted-foreground' : 'text-sm text-muted-foreground'}>{t('intro')}</p>
        </div>
        {permissions.canCreate ? (
          <Button type="button" className="min-h-11 sm:min-h-9" onClick={() => setFormOpen(true)} data-testid="absence-new">
            <PlusIcon className="size-4" aria-hidden />
            {t('new')}
          </Button>
        ) : null}
      </div>

      {conflicts.length > 0 ? <ConflictList conflicts={conflicts} /> : null}

      <Tabs value={tab} onValueChange={changeTab}>
        {tabs.length > 1 ? (
          <TabsList>
            <TabsTrigger value="mine" data-testid="absence-tab-mine">
              {t('tabMine')}
            </TabsTrigger>
            <TabsTrigger value="team" data-testid="absence-tab-team">
              {t('tabTeam')}
            </TabsTrigger>
          </TabsList>
        ) : null}
        {permissions.canCreate ? (
          <TabsContent value="mine" className="space-y-3 pt-2">
            {list(mine, false, 'emptyMine', minePage, setMinePage)}
          </TabsContent>
        ) : null}
        {permissions.canSeeTeam ? (
          <TabsContent value="team" className="space-y-3 pt-2">
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <div className="space-y-1.5">
                <Label htmlFor="absence-filter-status">{t('statusFilter')}</Label>
                <select
                  id="absence-filter-status"
                  className="h-10 w-full rounded-md border bg-background px-2 text-sm"
                  value={status}
                  onChange={(event) => {
                    setStatus(event.target.value);
                    setTeamPage(1);
                  }}
                  data-testid="absence-filter-status"
                >
                  <option value="">{t('allStatuses')}</option>
                  {ABSENCE_STATUSES.map((value) => (
                    <option key={value} value={value}>
                      {translate(locale, `absences.statuses.${value}`)}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="absence-filter-type">{t('typeFilter')}</Label>
                <select
                  id="absence-filter-type"
                  className="h-10 w-full rounded-md border bg-background px-2 text-sm"
                  value={type}
                  onChange={(event) => {
                    setType(event.target.value);
                    setTeamPage(1);
                  }}
                  data-testid="absence-filter-type"
                >
                  <option value="">{t('allTypes')}</option>
                  {ABSENCE_TYPES.map((value) => (
                    <option key={value} value={value}>
                      {translate(locale, `absences.types.${value}`)}
                    </option>
                  ))}
                </select>
              </div>
              {users ? (
                <div className="space-y-1.5">
                  <Label htmlFor="absence-filter-person">{t('personFilter')}</Label>
                  <select
                    id="absence-filter-person"
                    className="h-10 w-full rounded-md border bg-background px-2 text-sm"
                    value={personId}
                    onChange={(event) => {
                      setPersonId(event.target.value);
                      setTeamPage(1);
                    }}
                    data-testid="absence-filter-person"
                  >
                    <option value="">{t('allPeople')}</option>
                    {users.map((user) => (
                      <option key={user._id} value={user._id}>
                        {user.name}
                      </option>
                    ))}
                  </select>
                </div>
              ) : null}
            </div>
            <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
              <div className="min-w-0 space-y-3">{list(team, true, 'emptyTeam', teamPage, setTeamPage)}</div>
              <AbsenceMonthView today={today} />
            </div>
          </TabsContent>
        ) : null}
      </Tabs>

      {formOpen ? (
        <AbsenceRequestForm
          open={formOpen}
          onOpenChange={setFormOpen}
          today={today}
          people={permissions.canManage && users ? users : null}
          currentUserId={currentUserId}
          onSaved={(found) => {
            setConflicts(found);
            void refresh();
          }}
        />
      ) : null}
      {review ? (
        <AbsenceReviewDialog
          absence={review.absence}
          action={review.action}
          onOpenChange={(open) => {
            if (!open) setReview(null);
          }}
          onDone={() => void refresh()}
        />
      ) : null}
    </div>
  );
}
