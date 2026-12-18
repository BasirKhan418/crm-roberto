/**
 * Garage sector, phase 2 slice 7 (automotive requirements §17): the workshop indicators of the dashboard. Counts only
 * (no money). Each part is computed only when the caller may see its module (null otherwise); field staff count only
 * their own repair orders (`projectIds`). Every query is filtered by companyId.
 */
import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import Amendment from "@/db/models/Amendment";
import CalendarEvent from "@/db/models/CalendarEvent";
import InsuranceClaim from "@/db/models/InsuranceClaim";
import Invoice from "@/db/models/Invoice";
import Project from "@/db/models/Project";
import Quote from "@/db/models/Quote";
import VehicleReminder from "@/db/models/VehicleReminder";
import { ACTIVE_PROJECT_STATUSES } from "@/db/repository/workshop";
import { CLAIM_DONE_STATUSES } from "@/lib/garage/claims";
import { GARAGE_DONE_STEPS, GARAGE_IN_WORKSHOP_STEPS, GARAGE_REMINDER_SOON_DAYS } from "@/lib/garage/constants";
import { NOT_CREDIT_NOTE_FILTER } from "@/lib/invoices/kind";
import { dayBounds } from "@/lib/tasks/dates";

type ObjectId = mongoose.Types.ObjectId;
const DAY_MS = 24 * 60 * 60 * 1000;
/** First step of the repair-order workflow (GARAGE_REPAIR_ORDER_STEPS). */
const GARAGE_FIRST_STEP = "scheduled";

export type GarageDashboard = {
  orders: {
    expectedToday: number;
    inWorkshop: number;
    waitingApproval: number;
    waitingInsurance: number;
    waitingParts: number;
    ready: number;
    late: number;
    byStep: Array<{ step: string; count: number }>;
  } | null;
  additionalWorkPending: number | null;
  /** Insurance claims in progress (§9) and those waiting for the insurer's decision. */
  claims: { pending: number; waitingApproval: number } | null;
  appointmentsToday: number | null;
  quotesPending: number | null;
  invoices: { unpaid: number; overdue: number } | null;
  reminders: { overdue: number; soon: number } | null;
};

export async function garageDashboard(params: {
  companyId: ObjectId;
  /** null = every order of the company; otherwise only these (field staff). */
  projectIds: ObjectId[] | null;
  userId: string;
  can: { projects: boolean; amendments: boolean; calendar: boolean; quotes: boolean; invoices: boolean; vehicles: boolean };
  now?: Date;
}): Promise<GarageDashboard> {
  await ConnectDb();
  const { companyId, can } = params;
  const now = params.now ?? new Date();
  const { start: todayStart, end: todayEnd } = dayBounds(now);
  const projectScope: Record<string, unknown> = { companyId, deletedAt: null, status: { $in: ACTIVE_PROJECT_STATUSES } };
  if (params.projectIds) projectScope._id = { $in: params.projectIds };

  const orders = async (): Promise<GarageDashboard["orders"]> => {
    if (!can.projects) return null;
    // Garage report 18 Dec 2026 (G10): the step cards and chips count exactly like the « Activité » block
    // (dashboard-operations pipelineFor): every order that is not cancelled, by its step, an order without a step
    // being at the first one. So « Prêt à récupérer » shows the same number everywhere.
    const stepScope: Record<string, unknown> = { companyId, deletedAt: null, status: { $ne: "cancelled" } };
    if (params.projectIds) stepScope._id = { $in: params.projectIds };
    const [rawSteps, expectedToday, late] = await Promise.all([
      Project.aggregate<{ _id: string | null; count: number }>([{ $match: stepScope }, { $group: { _id: "$workflowStep", count: { $sum: 1 } } }]),
      Project.countDocuments({ ...projectScope, "repairOrder.arrivalAt": { $gte: todayStart, $lt: todayEnd } }),
      Project.countDocuments({ ...projectScope, "repairOrder.expectedCompletionAt": { $ne: null, $lt: now }, workflowStep: { $nin: [...GARAGE_DONE_STEPS] } }),
    ]);
    const merged = new Map<string, number>();
    for (const row of rawSteps) {
      const key = row._id || GARAGE_FIRST_STEP;
      merged.set(key, (merged.get(key) ?? 0) + row.count);
    }
    const steps = [...merged.entries()].map(([step, total]) => ({ _id: step, count: total }));
    const count = (step: string) => merged.get(step) ?? 0;
    const inWorkshop = GARAGE_IN_WORKSHOP_STEPS.reduce((sum, step) => sum + count(step), 0);
    return {
      expectedToday,
      inWorkshop,
      waitingApproval: count("quote_sent"),
      waitingInsurance: count("awaiting_insurance"),
      waitingParts: count("waiting_parts"),
      ready: count("ready"),
      late,
      byStep: steps.filter((row) => row._id).map((row) => ({ step: String(row._id), count: row.count })),
    };
  };

  const additionalWork = async () => {
    if (!can.projects || !can.amendments) return null;
    const filter: Record<string, unknown> = { companyId, deletedAt: null, status: "sent" };
    if (params.projectIds) filter.projectId = { $in: params.projectIds };
    return Amendment.countDocuments(filter);
  };

  const claims = async (): Promise<GarageDashboard["claims"]> => {
    if (!can.projects) return null;
    const filter: Record<string, unknown> = { companyId, deletedAt: null, status: { $nin: [...CLAIM_DONE_STATUSES] } };
    if (params.projectIds) filter.projectId = { $in: params.projectIds };
    const [pending, waitingApproval] = await Promise.all([InsuranceClaim.countDocuments(filter), InsuranceClaim.countDocuments({ ...filter, status: "waiting_approval" })]);
    return { pending, waitingApproval };
  };

  const appointments = async () => {
    if (!can.calendar) return null;
    const filter: Record<string, unknown> = { companyId, deletedAt: null, start: { $lt: todayEnd }, end: { $gt: todayStart }, $or: [{ vehicleId: { $ne: null } }, { resourceId: { $ne: null } }] };
    if (params.projectIds) filter.$and = [{ $or: [{ attendeeUserIds: new mongoose.Types.ObjectId(params.userId) }, { projectId: { $in: params.projectIds } }] }];
    return CalendarEvent.countDocuments(filter);
  };

  const quotes = async () => (can.quotes ? Quote.countDocuments({ companyId, status: "sent" }) : null);

  const invoices = async (): Promise<GarageDashboard["invoices"]> => {
    if (!can.invoices) return null;
    const open = { companyId, ...NOT_CREDIT_NOTE_FILTER, status: { $in: ["unpaid", "partial_paid", "overdue"] } };
    const [unpaid, overdue] = await Promise.all([
      Invoice.countDocuments(open),
      Invoice.countDocuments({ ...open, $or: [{ status: "overdue" }, { dueDate: { $lt: todayStart } }] }),
    ]);
    return { unpaid, overdue };
  };

  const reminders = async (): Promise<GarageDashboard["reminders"]> => {
    if (!can.vehicles) return null;
    const soonEnd = new Date(todayEnd.getTime() + GARAGE_REMINDER_SOON_DAYS * DAY_MS);
    // Due = the date, or the estimated mileage date when it comes first ("whichever comes first", §13).
    const dueBefore = (limit: Date) => ({ $or: [{ dueDate: { $lt: limit } }, { estimatedDueDate: { $ne: null, $lt: limit } }] });
    const base = { companyId, status: "open" };
    const [overdue, upTo30] = await Promise.all([VehicleReminder.countDocuments({ ...base, ...dueBefore(todayStart) }), VehicleReminder.countDocuments({ ...base, ...dueBefore(soonEnd) })]);
    return { overdue, soon: upTo30 - overdue };
  };

  const [ordersPart, additionalWorkPending, claimsPart, appointmentsToday, quotesPending, invoicesPart, remindersPart] = await Promise.all([orders(), additionalWork(), claims(), appointments(), quotes(), invoices(), reminders()]);
  return { orders: ordersPart, additionalWorkPending, claims: claimsPart, appointmentsToday, quotesPending, invoices: invoicesPart, reminders: remindersPart };
}
