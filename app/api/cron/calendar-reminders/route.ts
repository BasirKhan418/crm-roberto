import { NextRequest, NextResponse } from "next/server";

import { runCalendarReminderPass } from "@/lib/calendar/reminder-pass";

/** Same secret handling as /api/cron/reminders: `x-cron-secret` header or `Authorization: Bearer <CRON_SECRET>`. */
function readCronSecret(request: NextRequest): string {
  const explicitSecret = request.headers.get("x-cron-secret")?.trim();
  if (explicitSecret) return explicitSecret;
  const authHeader = request.headers.get("authorization")?.trim();
  if (authHeader?.toLowerCase().startsWith("bearer ")) return authHeader.slice(7).trim();
  return "";
}

/** GET|POST /api/cron/calendar-reminders (cron, every 15 minutes): appointment reminders + task due soon / overdue. */
async function runCron(request: NextRequest) {
  if (!process.env.CRON_SECRET || readCronSecret(request) !== process.env.CRON_SECRET) {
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
