import { NextRequest, NextResponse } from "next/server";

import { runConstructionReminders } from "@/lib/reminders/dispatcher";
import { dispatcherNow, readCronSecret } from "@/lib/reminders/http";
import { safeEqualSecret } from "@/lib/security/secret-compare";

// A run stops claiming after 40 s and must end within 50 s.
export const maxDuration = 60;

/**
 * GET|POST /api/cron/construction-reminders (cron, every 5 minutes, CRON_SECRET like /api/cron/reminders): delivers
 * the due site reminders (push, email, optional SMS, in-app) and the checklist reminders. Returns the run's counts.
 */
async function runCron(request: NextRequest) {
  if (!safeEqualSecret(readCronSecret(request.headers), process.env.CRON_SECRET || "")) {
    return NextResponse.json({ success: false, message: "Unauthorized" }, { status: 401 });
  }
  try {
    const now = dispatcherNow(request.nextUrl.searchParams.get("asOf"));
    const totals = await runConstructionReminders({ now });
    console.info({ event: "cron-construction-reminders", now: now.toISOString(), ...totals });
    return NextResponse.json({ success: true, totals }, { status: 200 });
  } catch (error) {
    console.error("[cron construction-reminders]", error);
    return NextResponse.json({ success: false, message: "Internal error" }, { status: 500 });
  }
}

export const GET = runCron;
export const POST = runCron;
