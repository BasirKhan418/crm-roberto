/**
 * Client spec 21 Dec 2026 §3.5: « envoi programmé la veille du début » — the only document the CRM sends by itself,
 * because the company switched it on for the project. On the day before the project's start, once the Luxembourg
 * time reaches the chosen hour (default 16:00), the site sheet goes to the site lead (Responsable). Claimed per
 * start day (siteSheetAutoSend.sentFor), so repeated / concurrent runs send it once; a failure releases the claim
 * (retried at the next run). No site lead with an e-mail → nothing sent. Server-only.
 */
import mongoose from "mongoose";

import Company from "@/db/models/Company";
import Project from "@/db/models/Project";
import User from "@/db/models/User";
import { addDays, businessToday } from "@/lib/calendar/view";
import { sendSiteSheet } from "@/lib/site-sheets/send";

type ObjectIdT = mongoose.Types.ObjectId;

/** "HH:mm" in Europe/Luxembourg of an instant. */
export function luxembourgTime(now: Date): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Luxembourg", hour: "2-digit", minute: "2-digit", hour12: false }).format(now);
}

type Row = { _id: ObjectIdT; companyId: ObjectIdT; supervisorId?: ObjectIdT | null; startDate: Date; siteSheetAutoSend: { enabled: boolean; time?: string | null; sentFor?: string | null } };

export async function runSiteSheetAutoSendPass(now: Date = new Date()): Promise<{ sent: number; failed: number }> {
  const totals = { sent: 0, failed: 0 };
  const tomorrow = addDays(businessToday(now), 1);
  const start = new Date(`${tomorrow}T00:00:00.000Z`);
  const rows = await Project.find({
    deletedAt: null,
    status: { $in: ["draft", "planned", "in_progress"] },
    "siteSheetAutoSend.enabled": true,
    "siteSheetAutoSend.sentFor": { $ne: tomorrow },
    startDate: { $gte: start, $lt: new Date(start.getTime() + 86_400_000) },
  })
    .select("_id companyId supervisorId startDate siteSheetAutoSend")
    .limit(200)
    .lean<Row[]>();
  if (rows.length === 0) return totals;
  const time = luxembourgTime(now);
  for (const project of rows) {
    if (time < (project.siteSheetAutoSend.time || "16:00") || !project.supervisorId) continue;
    const company = await Company.findOne({ _id: project.companyId, status: { $ne: "suspended" }, deletedAt: null }).select("featureFlags").lean<{ featureFlags?: Record<string, boolean> } | null>();
    if (!company || company.featureFlags?.construction === false) continue;
    const lead = await User.findOne({ _id: project.supervisorId }).select("email locale").lean<{ email?: string | null; locale?: string | null } | null>();
    if (!lead?.email) continue;
    const claimed = await Project.updateOne(
      { _id: project._id, companyId: project.companyId, "siteSheetAutoSend.enabled": true, "siteSheetAutoSend.sentFor": { $ne: tomorrow } },
      { $set: { "siteSheetAutoSend.sentFor": tomorrow } },
      { timestamps: false },
    );
    if (claimed.modifiedCount !== 1) continue;
    try {
      const result = await sendSiteSheet({ companyId: project.companyId, projectId: project._id, to: lead.email, cc: [], actorId: null, locale: lead.locale === "en" ? "en" : "fr" });
      if (!result.ok) throw new Error(result.messageKey);
      totals.sent += 1;
    } catch (error) {
      await Project.updateOne({ _id: project._id, companyId: project.companyId }, { $set: { "siteSheetAutoSend.sentFor": project.siteSheetAutoSend.sentFor ?? null } }, { timestamps: false });
      totals.failed += 1;
      console.error("[site-sheet] scheduled send failed", error);
    }
  }
  return totals;
}
