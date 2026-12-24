'use client';

import { useState } from 'react';

import { AgendaHeader } from '@/components/agenda/AgendaHeader';
import { AppointmentForm, type AppointmentDraft } from '@/components/calendar/AppointmentForm';
import { Planner } from '@/components/planning/planner/Planner';
import { useLocale } from '@/components/providers/locale-provider';
import { useAuthMe } from '@/hooks/useAuthMe';
import { useCompanyUsers } from '@/hooks/useCompanyUsers';
import { useProjects, openProjects } from '@/hooks/useProjects';
import { useTaskAssignees } from '@/hooks/useTasks';
import { usesVehicles } from '@/lib/industry/modules';
import { hasModuleActionAccess } from '@/lib/route-access';
import type { PlannerPeriod } from '@/lib/planning/planner-view';
import type { PlanningGrouping } from '@/lib/planning/resources';
import { useSWRConfig } from 'swr';

/**
 * The « Planning métier / atelier » tab of the Agenda (Universal Planning spec §4–§5, approved mockups). Garage
 * companies book with the agenda's appointment form (vehicle, repair order, bay, department, duration), the other
 * sectors with the multi-resource booking dialog of the planner.
 */
export function PlanningScreen({
  initialGrouping = null,
  initialPeriod = null,
  initialDate = null,
}: {
  initialGrouping?: PlanningGrouping | null;
  initialPeriod?: PlannerPeriod | null;
  initialDate?: string | null;
}) {
  const { locale } = useLocale();
  const { user } = useAuthMe();
  const { mutate } = useSWRConfig();
  const access = (moduleKey: 'planning' | 'calendar' | 'users' | 'tasks' | 'clients' | 'projects' | 'settings', action: 'view' | 'create' | 'edit' | 'delete' | 'manage') =>
    hasModuleActionAccess({ role: user?.role, modulePermissions: user?.modulePermissions, moduleKey, action });
  const workshop = usesVehicles(user);
  const [focus, setFocus] = useState(false);
  const [appointment, setAppointment] = useState<AppointmentDraft | null>(null);
  const canCreateAppointments = workshop && access('calendar', 'create');
  const { users: companyUsers } = useCompanyUsers(canCreateAppointments && access('users', 'view'));
  const assignees = useTaskAssignees(canCreateAppointments && !access('users', 'view') && access('tasks', 'view'));
  const { projects } = useProjects({ limit: 100, sortBy: 'number', sortOrder: 'desc' }, canCreateAppointments && access('projects', 'view'));

  return (
    <>
      <Planner
        locale={locale}
        focus={focus}
        onFocusChange={setFocus}
        initialGrouping={initialGrouping}
        initialPeriod={initialPeriod}
        initialDate={initialDate}
        permissions={{
          canCreate: access('planning', 'create') || canCreateAppointments,
          canEdit: access('planning', 'edit'),
          canDelete: access('planning', 'delete'),
          canConfigure: access('settings', 'manage') || access('planning', 'manage'),
        }}
        onNewAppointment={canCreateAppointments ? (draft) => setAppointment({ day: draft.day, time: draft.time, resourceId: draft.resourceId ?? null, userId: draft.userId ?? null }) : null}
        head={<AgendaHeader locale={locale} active="planning" showAgenda={access('calendar', 'view')} showPlanning workshop={workshop} />}
      />
      {appointment ? (
        <AppointmentForm
          key={`planner-${appointment.day}-${appointment.time}-${appointment.resourceId ?? ''}`}
          open
          onOpenChange={(next) => (!next ? setAppointment(null) : undefined)}
          item={null}
          draft={appointment}
          users={companyUsers ?? assignees ?? null}
          projects={access('projects', 'view') ? openProjects(projects).map((project) => ({ _id: project._id, number: project.number, name: project.name })) : null}
          canViewClients={access('clients', 'view')}
          canEdit={access('calendar', 'edit')}
          canDelete={access('calendar', 'delete')}
          onSaved={() => mutate((key) => typeof key === 'string' && key.startsWith('/api/planning/board'))}
        />
      ) : null}
    </>
  );
}
