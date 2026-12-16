import { NextRequest, NextResponse } from "next/server";

import { listCreditNotes } from "@/db/repository/credit-notes";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { unexpectedErrorMessage } from "@/lib/i18n/server-messages";

/** Client report 16 Dec 2026, « Menu Avoirs »: GET the company's credit notes (search, period, page). */
function dateParam(value: string | null, endOfDay = false): Date | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T${endOfDay ? "23:59:59.999" : "00:00:00.000"}Z`);
  return Number.isNaN(date.getTime()) ? null : date;
}

export async function GET(request: NextRequest) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "invoices", action: "view" });
    if (!auth.success) return auth.response;
    const params = request.nextUrl.searchParams;
    const data = await listCreditNotes({
      tenant: auth.tenant,
      search: params.get("search"),
      from: dateParam(params.get("from")),
      to: dateParam(params.get("to"), true),
      page: Number(params.get("page") ?? "1") || 1,
      limit: Number(params.get("limit") ?? "25") || 25,
    });
    return NextResponse.json({ success: true, data });
  } catch (error) {
    console.error("GET /api/invoices/credit-notes", error);
    return NextResponse.json({ success: false, message: unexpectedErrorMessage(error, "Error fetching credit notes") }, { status: 500 });
  }
}
