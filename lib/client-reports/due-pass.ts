/**
 * Client spec 21 Dec 2026 §3.3: « Il est temps d'envoyer un compte rendu à votre client – chantier X ». For every
 * project in progress with a frequency, once its next report is due (last report sent + interval, else the start
 * date + interval), the site lead (Responsable) and the project managers get a notification — once per due day
 * (claimed with clientReport.lastDueNotice). Nothing is ever sent to the client automatically. Server-only.
 */
import mongoose from "mongoose";

import ClientProgressReport from "@/db/models/ClientProgressReport";
import Company from "@/db/models/Company";
import Project from "@/db/models/Project";
import { businessToday } from "@/lib/calendar/view";
import type { ClientReportFrequency } from "@/lib/client-reports/constants";
import { nextReportDue } from "@/lib/client-reports/helpers";
import { translate } from "@/lib/i18n/messages";
import { notifyUsers } from "@/lib/notifications/notify";
import { managerIdsFor } from "@/lib/notifications/recipients";

type ObjectIdT = mongoose.Types.ObjectId;
const BATCH = 500;

type Row = {
  _id: ObjectIdT;
  companyId: ObjectIdT;
  name: string;
  number?: string;
  startDate?: Date | null;
  createdAt?: Date | null;
  supervisorId?: ObjectIdT | null;
  createdBy: ObjectIdT;
  clientReport: { frequency: ClientReportFrequency; everyDays?: number | null; lastDueNotice?: string | null };
};

export async function runClientReportDuePass(now: Date = new Date()): Promise<{ notified: number; failed: number }> {
  const totals = { notified: 0, failed: 0 };
  const today = businessToday(now);
  const projects = await Project.find({ deletedAt: null, status: { $in: ["planned", "in_progress"] }, "clientReport.frequency": { $in: ["weekly", "biweekly", "monthly", "custom"] } })
    .select("_id companyId name number startDate createdAt supervisorId createdBy clientReport")
    .limit(BATCH)
    .lean<Row[]>();
  if (projects.length === 0) return totals;
  const companies = await Company.find({ _id: { $in: [...new Set(projects.map((row) => String(row.companyId)))] }, status: { $ne: "suspended" }, deletedAt: null })
    .select("_id featureFlags")
    .lean<Array<{ _id: ObjectIdT; featureFlags?: Record<string, boolean> }>>();
  const companyById = new Map(companies.map((row) => [String(row._id), row]));
  const managers = new Map<string, string[]>();

  for (const project of projects) {
    const company = companyById.get(String(project.companyId));
    if (!company || company.featureFlags?.construction === false) continue;
    const last = await ClientProgressReport.findOne({ companyId: project.companyId, projectId: project._id, status: "sent", deletedAt: null })
      .sort({ number: -1 })
      .select("sentAt periodTo")
      .lean<{ sentAt?: Date | null; periodTo: Date } | null>();
    const lastDay = last ? (last.sentAt ? businessToday(new Date(last.sentAt)) : new Date(last.periodTo).toISOString().slice(0, 10)) : null;
    const due = nextReportDue({
      frequency: project.clientReport.frequency,
      everyDays: project.clientReport.everyDays,
      lastSentDay: lastDay,
      startDay: project.startDate ? new Date(project.startDate).toISOString().slice(0, 10) : null,
      createdDay: project.createdAt ? businessToday(new Date(project.createdAt)) : null,
    });
    if (!due || due > today || project.clientReport.lastDueNotice === due) continue;
    const claimed = await Project.updateOne(
      { _id: project._id, companyId: project.companyId, "clientReport.lastDueNotice": { $ne: due } },
      { $set: { "clientReport.lastDueNotice": due } },
      { timestamps: false },
    );
    if (claimed.modifiedCount !== 1) continue;
    try {
      const key = String(company._id);
      if (!managers.has(key)) managers.set(key, await managerIdsFor(company._id, "projects", company.featureFlags as never));
      const link = `/projects/${project._id}?tab=clientReports`;
      const recipients = [...new Set([project.supervisorId ? String(project.supervisorId) : String(project.createdBy), ...(managers.get(key) ?? [])])];
      await notifyUsers({
        companyId: company._id,
        userIds: recipients,
        type: "client_report_due",
        entityType: "clientReport",
        entityId: project._id,
        entityName: project.name,
        metadata: { link, due, projectId: String(project._id) },
        link,
        title: (locale) => translate(locale, "clientReports.due.title"),
        message: (locale) => translate(locale, "clientReports.due.body", { project: [project.number, project.name].filter(Boolean).join(" — ") }),
        push: true,
      });
      totals.notified += 1;
    } catch (error) {
      await Project.updateOne({ _id: project._id, companyId: project.companyId }, { $set: { "clientReport.lastDueNotice": project.clientReport.lastDueNotice ?? null } }, { timestamps: false });
      totals.failed += 1;
      console.error("[client-report-due] notification failed", error);
    }
  }
  return totals;
}
