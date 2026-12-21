/**
 * Client spec 21 Dec 2026 (waterproofing): the reminders the spec asks for, run with the calendar cron (every minute,
 * under its lock). Each pass is idempotent (atomic claim markers) and isolated: a failure is logged and counted, it
 * never stops the calendar reminders nor the other passes. The CRM never SENDS a document by itself except the site
 * sheet the company scheduled (§3.5); everything else is a reminder to a person. Server-only.
 */
import { runDocumentExpiryPass } from "@/lib/documents/expiry-pass";
import { runTenderDeadlinePass } from "@/lib/tenders/deadline-pass";

export type EtancheitePassTotals = Record<string, number>;

type Pass = { name: string; run: (now: Date) => Promise<{ notified?: number; sent?: number; failed: number }> };

const PASSES: Pass[] = [
  // §2.2: tender submission deadline (3 days and 1 day before).
  { name: "tenderDeadlines", run: runTenderDeadlinePass },
  // §2.6: company administrative documents (30 days and 7 days before expiry).
  { name: "documentExpiry", run: runDocumentExpiryPass },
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
