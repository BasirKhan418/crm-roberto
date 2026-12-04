import { NextRequest, NextResponse } from "next/server";

import { runInvoiceSchedulePass } from "@/lib/cron/invoice-schedule-pass";
import { dispatcherNow, readCronSecret } from "@/lib/reminders/http";
import { safeEqualSecret } from "@/lib/security/secret-compare";

export const maxDuration = 60;

/**
 * GET|POST /api/cron/invoice-schedule (cron, CRON_SECRET; daily 06:00 Luxembourg from cron/reminders-scheduler.js job
 * "invoice-schedule", and run by /api/cron/reminders, M07-D14; never its own vercel.json entry): due invoicing steps
 * become "proposed" and the managers are notified. It never creates an invoice. Returns the run's counts.
 */
async function runCron(request: NextRequest) {
  if (!safeEqualSecret(readCronSecret(request.headers), process.env.CRON_SECRET || "")) {
    return NextResponse.json({ success: false, message: "Unauthorized" }, { status: 401 });
  }
  try {
    const now = dispatcherNow(request.nextUrl.searchParams.get("asOf"));
    const result = await runInvoiceSchedulePass({ now });
    console.info({ event: "cron-invoice-schedule", now: now.toISOString(), ran: result.ran, ...result.totals });
    return NextResponse.json({ success: true, ran: result.ran, totals: result.totals }, { status: 200 });
  } catch (error) {
    console.error("[cron invoice-schedule]", error);
    return NextResponse.json({ success: false, message: "Internal error" }, { status: 500 });
  }
}

export const GET = runCron;
export const POST = runCron;
