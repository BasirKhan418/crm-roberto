/**
 * M07/B5: invoice-schedule pass (cron /api/cron/invoice-schedule, daily 06:00 Luxembourg from
 * cron/reminders-scheduler.js, and called by /api/cron/reminders — the daily Vercel cron — M07-D14).
 * For every active company with the construction feature: each schedule entry that is "planned", has autoPropose
 * and a plannedDate ≤ today (Luxembourg) becomes "proposed" (atomic claim per entry: { status: "planned" } →
 * "proposed"), and the managers who may issue invoices (invoices:create + projectFinancials:view) get the
 * "invoice_proposal_ready" notification (bell + push, link to the billing tab with the entry preselected) and an
 * email. It NEVER creates an invoice: a manager issues it (legal + client approval). Running it twice proposes and
 * notifies once. A step already proposed when someone read the schedule (client report 17 Dec, B5) is marked
 * notifyPending: this pass sends its notification, once. Redis-optional lock.
 */
import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import { findCompaniesWithFeature } from "@/lib/modules/entitlements";
import InvoiceSchedule from "@/db/models/InvoiceSchedule";
import Project from "@/db/models/Project";
import User from "@/db/models/User";
import { reconcileProjectSchedule } from "@/db/repository/project-billing";
import { businessToday, dayDate } from "@/lib/calendar/view";
import type { CompanyFeatureFlags } from "@/lib/company-features";
import { withOptionalLock } from "@/lib/cron/optional-lock";
import { sendInvoiceProposalEmail } from "@/lib/email";
import { translate } from "@/lib/i18n/messages";
import { localeOf, notifyUsers } from "@/lib/notifications/notify";
import { getEffectiveModulePermissions } from "@/lib/role-matrix";

type ObjectIdT = mongoose.Types.ObjectId;

export const INVOICE_SCHEDULE_LOCK_KEY = "cron:invoice-schedule";
const LOCK_TTL_SECONDS = 300;
const MANAGER_ROLES = ["administrator", "manager"] as const;

export type InvoiceScheduleTotals = { companies: number; schedules: number; proposed: number; notified: number; emailed: number };

type DueEntry = { _id: ObjectIdT; type: "advance" | "progress" | "final" | "fixed"; label?: string | null; plannedDate: Date; status: string; autoPropose?: boolean; notifyPending?: boolean };
type ScheduleRow = { _id: ObjectIdT; projectId: ObjectIdT; entries: DueEntry[] };

/** The billing tab of a project with the entry preselected (bell, push and email link). */
export function proposalLink(projectId: string, entryId: string): string {
  return `/projects/${projectId}?tab=billing&entry=${entryId}`;
}

/** Administrators / managers whose effective rights include invoices:create and projectFinancials:view. */
export async function invoiceProposalRecipients(companyId: ObjectIdT, featureFlags?: CompanyFeatureFlags): Promise<string[]> {
  const roles: string[] = [];
  for (const role of MANAGER_ROLES) {
    const [invoices, financials] = await Promise.all([
      getEffectiveModulePermissions({ companyId: String(companyId), role, moduleKey: "invoices", featureFlags }),
      getEffectiveModulePermissions({ companyId: String(companyId), role, moduleKey: "projectFinancials", featureFlags }),
    ]);
    if (invoices.canCreate && financials.canView) roles.push(role);
  }
  if (roles.length === 0) return [];
  const rows = await User.find({ companyId, role: { $in: roles }, account_status: { $ne: "suspended" }, accessRevokedAt: null, invitationStatus: { $ne: "revoked" } })
    .select("_id")
    .limit(500)
    .lean<Array<{ _id: ObjectIdT }>>();
  return rows.map((row) => String(row._id));
}

function formatDay(date: Date, locale: "en" | "fr"): string {
  return new Intl.DateTimeFormat(locale === "fr" ? "fr-FR" : "en-GB", { timeZone: "UTC", day: "2-digit", month: "2-digit", year: "numeric" }).format(date);
}

export async function runInvoiceSchedulePassForCompany(params: {
  companyId: ObjectIdT;
  companyName?: string | null;
  featureFlags?: CompanyFeatureFlags;
  now: Date;
  totals?: InvoiceScheduleTotals;
}): Promise<InvoiceScheduleTotals> {
  const totals = params.totals ?? { companies: 0, schedules: 0, proposed: 0, notified: 0, emailed: 0 };
  const { companyId } = params;
  const today = dayDate(businessToday(params.now));
  const due = { status: "planned", autoPropose: { $ne: false }, plannedDate: { $lte: today } };
  // B5: a step proposed when someone read the schedule still owes its notification (notifyPending).
  const owed = { status: "proposed", notifyPending: true };
  const schedules = await InvoiceSchedule.find({ companyId, $or: [{ entries: { $elemMatch: due } }, { entries: { $elemMatch: owed } }] })
    .select("_id projectId entries")
    .limit(5000)
    .lean<ScheduleRow[]>();

  let recipients: string[] | null = null;
  const appUrl = (process.env.NEXT_PUBLIC_APP_URL || "").replace(/\/$/, "");
  for (const schedule of schedules) {
    totals.schedules += 1;
    const project = await Project.findOne({ _id: schedule.projectId, companyId, deletedAt: null })
      .select("_id number name status")
      .lean<{ _id: ObjectIdT; number?: string | null; name?: string | null; status?: string | null } | null>();
    if (!project || project.status === "cancelled") continue;
    const projectLabel = [project.number, project.name].filter(Boolean).join(" – ");

    // Client report 18 Dec 2026 (B5): the steps follow the invoices first; a step already invoiced, or closed by the
    // final invoice, is never proposed (the entries are read again when something changed).
    const reconciled = await reconcileProjectSchedule({ companyId, projectId: schedule.projectId }).catch((error) => {
      console.error("[invoice-schedule] reconciliation failed", { companyId: String(companyId), projectId: String(schedule.projectId), error: error instanceof Error ? error.message : String(error) });
      return 0;
    });
    const entries = reconciled > 0 ? (await InvoiceSchedule.findOne({ _id: schedule._id, companyId }).select("entries").lean<ScheduleRow | null>())?.entries ?? [] : schedule.entries;

    for (const entry of entries) {
      const isDue = entry.status === "planned" && entry.autoPropose !== false && new Date(entry.plannedDate).getTime() <= today.getTime();
      const isOwed = entry.status === "proposed" && entry.notifyPending === true;
      if (!isDue && !isOwed) continue;
      // Atomic claim: only the run that moves the entry from "planned" (or clears its pending notification) notifies.
      const claimed = isDue
        ? await InvoiceSchedule.updateOne(
            { _id: schedule._id, companyId, entries: { $elemMatch: { _id: entry._id, status: "planned" } } },
            { $set: { "entries.$.status": "proposed", "entries.$.proposedAt": params.now, "entries.$.notifyPending": false } }
          )
        : await InvoiceSchedule.updateOne(
            { _id: schedule._id, companyId, entries: { $elemMatch: { _id: entry._id, status: "proposed", notifyPending: true } } },
            { $set: { "entries.$.notifyPending": false } }
          );
      if (claimed.modifiedCount !== 1) continue;
      if (isDue) totals.proposed += 1;

      recipients ??= await invoiceProposalRecipients(companyId, params.featureFlags);
      const link = proposalLink(String(project._id), String(entry._id));
      const stepOf = (locale: "en" | "fr") => entry.label || translate(locale, `billing.step.${entry.type}`);
      const result = await notifyUsers({
        companyId,
        userIds: recipients,
        type: "invoice_proposal_ready",
        entityType: "invoiceSchedule",
        entityId: entry._id,
        entityName: projectLabel,
        metadata: { projectId: String(project._id), entryId: String(entry._id), type: entry.type },
        link,
        title: (locale) => translate(locale, "billing.notifications.proposalTitle"),
        message: (locale) => translate(locale, "billing.notifications.proposalMessage", { project: projectLabel, step: stepOf(locale), date: formatDay(entry.plannedDate, locale) }),
        push: true,
      });
      totals.notified += result.notified;

      const emailRecipients = await User.find({ _id: { $in: result.recipients.map((recipient) => recipient._id) }, companyId })
        .select("_id name email locale notificationPrefs")
        .lean<Array<{ _id: ObjectIdT; name?: string | null; email?: string | null; locale?: string | null; notificationPrefs?: { email?: boolean } | null }>>();
      for (const recipient of emailRecipients) {
        if (!recipient.email || recipient.notificationPrefs?.email === false) continue;
        const locale = localeOf(recipient.locale);
        try {
          await sendInvoiceProposalEmail({
            to: recipient.email,
            recipientName: recipient.name ?? "",
            companyName: params.companyName ?? "ROBY",
            companyId,
            projectLabel,
            stepLabel: stepOf(locale),
            plannedDate: formatDay(entry.plannedDate, locale),
            link: `${appUrl}${link}`,
            locale,
          });
          totals.emailed += 1;
        } catch (error) {
          console.error("[invoice-schedule] proposal email failed", { companyId: String(companyId), entryId: String(entry._id), error: error instanceof Error ? error.message : String(error) });
        }
      }
    }
  }
  return totals;
}

/** Every active company with the construction feature (each query starts with its companyId). */
export async function runInvoiceSchedulePass(params: { now?: Date } = {}): Promise<{ ran: boolean; totals: InvoiceScheduleTotals }> {
  await ConnectDb();
  const now = params.now ?? new Date();
  const empty = (): InvoiceScheduleTotals => ({ companies: 0, schedules: 0, proposed: 0, notified: 0, emailed: 0 });
  const outcome = await withOptionalLock(INVOICE_SCHEDULE_LOCK_KEY, LOCK_TTL_SECONDS, async () => {
    const totals = empty();
    // M09-D12: construction from the entitlements (legacy flag or subscription).
    const companies = await findCompaniesWithFeature<{ name?: string | null }>({ feature: "construction", filter: { status: "active" }, select: "_id name", now });
    for (const { company, featureFlags } of companies) {
      totals.companies += 1;
      try {
        await runInvoiceSchedulePassForCompany({ companyId: company._id, companyName: company.name ?? null, featureFlags, now, totals });
      } catch (error) {
        console.error("[invoice-schedule] company pass failed", { companyId: String(company._id), error });
      }
    }
    return totals;
  });
  return outcome.ran ? { ran: true, totals: outcome.result } : { ran: false, totals: empty() };
}
