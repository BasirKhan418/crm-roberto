import { NextRequest, NextResponse } from "next/server";

import { runCalendarReminderPass } from "@/lib/calendar/reminder-pass";
import { isCronSecretValid } from "@/lib/reminders/http";

/** GET|POST /api/cron/calendar-reminders (cron, every 15 minutes): appointment reminders + task due soon / overdue. */
async function runCron(request: NextRequest) {
  if (!isCronSecretValid(request.headers)) {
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
