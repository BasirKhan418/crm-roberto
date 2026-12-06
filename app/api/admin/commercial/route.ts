import { NextResponse } from "next/server";

import { getAdminSession } from "@/app/api/admin/_shared";
import { getCommercialDashboard } from "@/db/repository/commercial-metrics";
import { createI18nKey } from "@/lib/i18n/messages";

/**
 * GET /api/admin/commercial (Super Admin): the commercial dashboard — registrations, trials and conversion, paying
 * companies, MRR / ARR (estimated from the catalogue prices until M11), revenue by plan / module, past-due licences,
 * churn, revenue evolution, consumption (OCR / AI / documents / emails / storage) and subscription requests.
 */
export async function GET() {
  const session = await getAdminSession();
  if (!session.success) return session.response;
  try {
    return NextResponse.json({ success: true, item: await getCommercialDashboard() }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("[GET /api/admin/commercial]", error);
    return NextResponse.json({ success: false, message: createI18nKey("serverMessages.internalError") }, { status: 500 });
  }
}
