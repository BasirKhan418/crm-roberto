/**
 * Client spec 21 Dec 2026 (waterproofing): the reminders the spec asks for, run with the calendar cron (every minute,
 * under its lock). Each pass is idempotent (atomic claim markers) and isolated: a failure is logged and counted, it
 * never stops the calendar reminders nor the other passes. The CRM never SENDS a document by itself except the site
 * sheet the company scheduled (§3.5); everything else is a reminder to a person. Server-only.
 */
import { runClientReportDuePass } from "@/lib/client-reports/due-pass";
import { runRetentionReminderPass } from "@/lib/construction/retention-reminder-pass";
import { runDocumentExpiryPass } from "@/lib/documents/expiry-pass";
import { runSiteSheetAutoSendPass } from "@/lib/site-sheets/auto-send-pass";
import { runTenderDeadlinePass } from "@/lib/tenders/deadline-pass";

export type EtancheitePassTotals = Record<string, number>;

type Pass = { name: string; run: (now: Date) => Promise<{ notified?: number; sent?: number; failed: number }> };

const PASSES: Pass[] = [
  // §2.2: tender submission deadline (3 days and 1 day before).
  { name: "tenderDeadlines", run: runTenderDeadlinePass },
  // §2.6: company administrative documents (30 days and 7 days before expiry).
  { name: "documentExpiry", run: runDocumentExpiryPass },
  // §3.3: « Il est temps d'envoyer un compte rendu à votre client » (never sends anything).
  { name: "clientReportsDue", run: runClientReportDuePass },
  // §3.5: the site sheet to the site lead the evening before the start (only when switched on for the project).
  { name: "siteSheets", run: runSiteSheetAutoSendPass },
  // §4.1: retenue de garantie releasable (PV de réception + months) and bank guarantee expiry (30 days before).
  { name: "retentionReminders", run: runRetentionReminderPass },
];

export async function runEtancheitePasses(now: Date = new Date()): Promise<EtancheitePassTotals> {
  const totals: EtancheitePassTotals = { failed: 0 };
  for (const pass of PASSES) {
    try {
      const result = await pass.run(now);
      totals[pass.name] = (result.notified ?? 0) + (result.sent ?? 0);
      totals.failed += result.failed;
    } catch (error) {
      totals.failed += 1;
      console.error(`[etancheite-pass] ${pass.name} failed`, error);
    }
  }
  return totals;
}
