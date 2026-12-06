import { NextRequest, NextResponse } from "next/server";

import { runLicencePass } from "@/lib/cron/licence-pass";
import { runTrialPass } from "@/lib/cron/trial-pass";
import { dispatcherNow, readCronSecret } from "@/lib/reminders/http";
import { safeEqualSecret } from "@/lib/security/secret-compare";

export const maxDuration = 60;

/**
 * GET|POST /api/cron/licences (cron, CRON_SECRET; M09/B4, M09-D10): the daily licence pass — trial ended → past_due,
 * grace, suspension, cancelled licences ending, renewal reminders (lib/cron/licence-pass.ts). Daily 06:15 Luxembourg
 * from cron/reminders-scheduler.js job "licences", and run by every /api/cron/reminders call; never its own vercel.json
 * entry. Idempotent. `asOf` (ISO) is honoured only on test servers (testOverrideEnv() === "test").
 */
async function runCron(request: NextRequest) {
  if (!safeEqualSecret(readCronSecret(request.headers), process.env.CRON_SECRET || "")) {
    return NextResponse.json({ success: false, message: "Unauthorized" }, { status: 401 });
  }
  try {
    const now = dispatcherNow(request.nextUrl.searchParams.get("asOf"));
    const result = await runLicencePass({ now });
    // Universal free trial: reminders, expiry (read-only workspace), retention, daily commercial snapshot.
    const trials = await runTrialPass({ now });
    console.info({ event: "cron-licences", now: now.toISOString(), ran: result.ran, ...result.totals, trials: trials.totals });
    return NextResponse.json({ success: true, ran: result.ran, totals: result.totals, trials: trials.totals }, { status: 200 });
  } catch (error) {
    console.error("[cron licences]", error);
    return NextResponse.json({ success: false, message: "Internal error" }, { status: 500 });
  }
}

export const GET = runCron;
export const POST = runCron;
