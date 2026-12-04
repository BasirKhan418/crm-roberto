import { NextRequest, NextResponse } from "next/server";

import { runDeliveryRiskPass } from "@/lib/cron/delivery-risk-pass";
import { dispatcherNow, readCronSecret } from "@/lib/reminders/http";
import { safeEqualSecret } from "@/lib/security/secret-compare";

export const maxDuration = 60;

/**
 * GET|POST /api/cron/delivery-risks (cron, every 2 hours from cron/reminders-scheduler.js, never vercel.json: M06-D2;
 * CRON_SECRET like the other crons): flags overdue / needed-before-expected / short deliveries on purchase orders and
 * tells the managers once per order and flag. Returns the run's counts.
 */
async function runCron(request: NextRequest) {
  if (!safeEqualSecret(readCronSecret(request.headers), process.env.CRON_SECRET || "")) {
    return NextResponse.json({ success: false, message: "Unauthorized" }, { status: 401 });
  }
  try {
    const now = dispatcherNow(request.nextUrl.searchParams.get("asOf"));
    const result = await runDeliveryRiskPass({ now });
    console.info({ event: "cron-delivery-risks", now: now.toISOString(), ran: result.ran, ...result.totals });
    return NextResponse.json({ success: true, ran: result.ran, totals: result.totals }, { status: 200 });
  } catch (error) {
    console.error("[cron delivery-risks]", error);
    return NextResponse.json({ success: false, message: "Internal error" }, { status: 500 });
  }
}

export const GET = runCron;
export const POST = runCron;
