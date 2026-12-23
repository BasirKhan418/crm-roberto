/**
 * M05/B6: the caller's own work (employee self-service, /field): their assignments (project, site address,
 * times, instructions, supervisor name + phone), the checklists of those projects for today, their open tasks,
 * their own absences and the unread notification count. NO money at all: projects are read with a field whitelist
 * (never budget / financial keys), and no key of the payload matches /price|amount|total|cost|budget/i (M05 §B6;
 * checklist progress uses `itemCount`, M05-D31). Every query is scoped by companyId + the caller's userId.
 * Server-only.
 */
import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import AbsenceRequest from "@/db/models/AbsenceRequest";
import Notification from "@/db/models/Notification";
import Project from "@/db/models/Project";
import ProjectAssignment from "@/db/models/ProjectAssignment";
import ProjectChecklist from "@/db/models/ProjectChecklist";
import Task from "@/db/models/Task";
import User from "@/db/models/User";
import { checklistProgress } from "@/lib/checklists/constants";
import { addDays, dateToDay, dayToDate } from "@/lib/planning/constants";
import { OPEN_TASK_STATUSES } from "@/lib/tasks/constants";

type ObjectIdT = mongoose.Types.ObjectId;

export const MY_WORK_TASKS_LIMIT = 50;
export const MY_WORK_ABSENCES_LIMIT = 20;

export type MyWorkPerson = { _id: string; name: string; phone: string | null };
export type MyWorkAssignment = {
  _id: string;
  role: string;
  startDate: string;
  endDate: string;
  startTime: string | null;
  departureTime: string | null;
  instructions: string;
  project: {
    _id: string;
    number: string;
    name: string;
    status: string;
    siteAddress: { street: string | null; postalCode: string | null; city: string | null; country: string | null; notes: string | null; label: string };
    supervisor: MyWorkPerson | null;
  } | null;
};
export type MyWorkChecklist = { _id: string; projectId: string; date: string; title: string; status: string; progress: { confirmed: number; itemCount: number; requiredMissing: number } };
export type MyWorkTask = { _id: string; title: string; status: string; priority: string; dueDate: string | null; projectId: string | null; projectNumber: string | null };
export type MyWorkAbsence = { _id: string; type: string; status: string; startDate: string; endDate: string; halfDayStart: boolean; halfDayEnd: boolean };

export type MyWork = {
  range: { from: string; to: string };
  today: string;
  /**
   * False when the company has no construction module: checklists stay empty. Assignments and absences belong to
   * every sector since the Universal Planning spec (18 Dec 2026, §6).
   */
  construction: boolean;
  assignments: MyWorkAssignment[];
  checklists: MyWorkChecklist[];
  tasks: MyWorkTask[];
  absences: MyWorkAbsence[];
  unreadNotifications: number;
};

type AssignmentRow = { _id: ObjectIdT; projectId: ObjectIdT; role?: string; startDate: Date; endDate: Date; startTime?: string | null; departureTime?: string | null; instructions?: string };
type ProjectRow = {
  _id: ObjectIdT;
  number?: string;
  name?: string;
  status?: string;
  supervisorId?: ObjectIdT | null;
  siteAddress?: { street?: string | null; postalCode?: string | null; city?: string | null; country?: string | null; notes?: string | null } | null;
};

const iso = (value: Date | null | undefined) => (value ? new Date(value).toISOString() : null);

export function siteAddressLabel(address: ProjectRow["siteAddress"]): string {
  if (!address) return "";
  const city = [address.postalCode, address.city].filter(Boolean).join(" ");
  return [address.street, city].filter(Boolean).join(", ");
}

export async function buildMyWork(params: { companyId: ObjectIdT; userId: string; from: string; to: string; today: string; construction: boolean }): Promise<MyWork> {
  await ConnectDb();
  const { companyId, from, to, today, construction } = params;
  const userId = new mongoose.Types.ObjectId(params.userId);

  // Client list 23 Dec 2026 §6: nothing is left to do on a cancelled project (its past days stay visible).
  const cancelledIds = await Project.distinct("_id", { companyId, status: "cancelled" });
  const [assignments, tasks, absences, unreadNotifications] = await Promise.all([
    ProjectAssignment.find({ companyId, userId, deletedAt: null, startDate: { $lte: dayToDate(to) }, endDate: { $gte: dayToDate(from) }, $or: [{ projectId: { $nin: cancelledIds } }, { endDate: { $lt: dayToDate(today) } }] })
          .select("projectId role startDate endDate startTime departureTime instructions")
          .sort({ startDate: 1, _id: 1 })
          .limit(200)
          .lean<AssignmentRow[]>(),
    Task.find({ companyId, assigneeId: userId, deletedAt: null, status: { $in: OPEN_TASK_STATUSES }, projectId: { $nin: cancelledIds } })
      .select("title status priority dueDate projectId")
      .sort({ dueDate: 1, _id: 1 })
      .limit(MY_WORK_TASKS_LIMIT)
      .lean<Array<{ _id: ObjectIdT; title: string; status: string; priority?: string; dueDate?: Date | null; projectId?: ObjectIdT | null }>>(),
    AbsenceRequest.find({
          companyId,
          userId,
          $or: [{ status: "pending" }, { status: "approved", endDate: { $gte: dayToDate(from) }, startDate: { $lte: dayToDate(addDays(to, 60)) } }],
        })
          .select("type status startDate endDate halfDayStart halfDayEnd")
          .sort({ startDate: 1, _id: 1 })
          .limit(MY_WORK_ABSENCES_LIMIT)
          .lean<Array<{ _id: ObjectIdT; type: string; status: string; startDate: Date; endDate: Date; halfDayStart?: boolean; halfDayEnd?: boolean }>>(),
    Notification.countDocuments({ companyId, userId, isRead: false }),
  ]);

  const projectIds = [...new Set([...assignments.map((row) => String(row.projectId)), ...tasks.filter((task) => task.projectId).map((task) => String(task.projectId))])].map(
    (id) => new mongoose.Types.ObjectId(id)
  );
  const assignedProjectIds = [...new Set(assignments.map((row) => String(row.projectId)))].map((id) => new mongoose.Types.ObjectId(id));
  const todayInRange = today >= from && today <= to;

  const [projects, checklists] = await Promise.all([
    projectIds.length
      ? Project.find({ companyId, _id: { $in: projectIds }, deletedAt: null }).select("number name status supervisorId siteAddress").lean<ProjectRow[]>()
      : Promise.resolve([] as ProjectRow[]),
    construction && todayInRange && assignedProjectIds.length
      ? ProjectChecklist.find({ companyId, projectId: { $in: assignedProjectIds }, date: dayToDate(today) })
          .select("projectId date title status items.confirmed items.required")
          .lean<Array<{ _id: ObjectIdT; projectId: ObjectIdT; date: Date; title?: string; status: string; items?: Array<{ confirmed?: boolean; required?: boolean }> }>>()
      : Promise.resolve([]),
  ]);
  const projectById = new Map(projects.map((project) => [String(project._id), project]));
  const supervisorIds = [...new Set(projects.map((project) => (project.supervisorId ? String(project.supervisorId) : "")).filter(Boolean))].map((id) => new mongoose.Types.ObjectId(id));
  const supervisors = supervisorIds.length
    ? await User.find({ companyId, _id: { $in: supervisorIds } }).select("name phone").lean<Array<{ _id: ObjectIdT; name?: string; phone?: string | null }>>()
    : [];
  const supervisorById = new Map(supervisors.map((user) => [String(user._id), { _id: String(user._id), name: user.name ?? "", phone: user.phone || null }]));

  return {
    range: { from, to },
    today,
    construction,
    assignments: assignments
      .filter((row) => projectById.has(String(row.projectId)))
      .map((row) => {
        const project = projectById.get(String(row.projectId))!;
        const address = project.siteAddress ?? {};
        return {
          _id: String(row._id),
          role: row.role ?? "worker",
          startDate: dateToDay(row.startDate),
          endDate: dateToDay(row.endDate),
          startTime: row.startTime ?? null,
          departureTime: row.departureTime ?? null,
          instructions: row.instructions ?? "",
          project: {
            _id: String(project._id),
            number: project.number ?? "",
            name: project.name ?? "",
            status: project.status ?? "draft",
            siteAddress: {
              street: address.street ?? null,
              postalCode: address.postalCode ?? null,
              city: address.city ?? null,
              country: address.country ?? null,
              notes: address.notes ?? null,
              label: siteAddressLabel(address),
            },
            supervisor: project.supervisorId ? supervisorById.get(String(project.supervisorId)) ?? null : null,
          },
        };
      }),
    checklists: checklists.map((checklist) => {
      const progress = checklistProgress((checklist.items ?? []).map((item) => ({ confirmed: Boolean(item.confirmed), required: item.required !== false })));
      return {
        _id: String(checklist._id),
        projectId: String(checklist.projectId),
        date: dateToDay(checklist.date),
        title: checklist.title ?? "",
        status: checklist.status,
        progress: { confirmed: progress.confirmed, itemCount: progress.total, requiredMissing: progress.requiredMissing },
      };
    }),
    tasks: tasks.map((task) => ({
      _id: String(task._id),
      title: task.title,
      status: task.status,
      priority: task.priority ?? "normal",
      dueDate: iso(task.dueDate),
      projectId: task.projectId ? String(task.projectId) : null,
      projectNumber: task.projectId ? projectById.get(String(task.projectId))?.number ?? null : null,
    })),
    absences: absences.map((absence) => ({
      _id: String(absence._id),
      type: absence.type,
      status: absence.status,
      startDate: dateToDay(absence.startDate),
      endDate: dateToDay(absence.endDate),
      halfDayStart: Boolean(absence.halfDayStart),
      halfDayEnd: Boolean(absence.halfDayEnd),
    })),
    unreadNotifications,
  };
}
