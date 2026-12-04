import { NextRequest, NextResponse } from "next/server";

import { runCalendarReminderPass } from "@/lib/calendar/reminder-pass";
import { readCronSecret } from "@/lib/reminders/http";
import { safeEqualSecret } from "@/lib/security/secret-compare";

/** GET|POST /api/cron/calendar-reminders (cron, every 15 minutes): appointment reminders + task due soon / overdue. */
async function runCron(request: NextRequest) {
  if (!safeEqualSecret(readCronSecret(request.headers), process.env.CRON_SECRET || "")) {
    return NextResponse.json({ success: false, message: "Unauthorized" }, { status: 401 });
  }
  try {
    const startedAt = new Date().toISOString();
    const totals = await runCalendarReminderPass();
    console.info({ event: "cron-calendar-reminders", startedAt, ...totals });
    return NextResponse.json({ success: true, totals }, { status: 200 });
  } catch (error) {
    console.error("[cron calendar-reminders]", error);
    return NextResponse.json({ success: false, message: "Internal error" }, { status: 500 });
  }
}

export const GET = runCron;
export const POST = runCron;
