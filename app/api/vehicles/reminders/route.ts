import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { listDueVehicleReminders } from "@/db/repository/vehicle";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { internalError } from "@/lib/projects/http";
import { VEHICLE_REMINDER_KINDS } from "@/lib/vehicles/format";
import { buildValidationError } from "@/utils/api/validation";

const querySchema = z
  .object({
    /** Due within this many days (overdue included); "all": every open reminder. */
    days: z.union([z.literal("all"), z.coerce.number().int().min(0).max(3650)]).optional(),
    overdue: z.enum(["true", "false"]).optional(),
    /** "true": only the reminders the customer is told about (« Rappels clients »). */
    customer: z.enum(["true", "false"]).optional(),
    kind: z.enum(VEHICLE_REMINDER_KINDS).optional(),
    q: z.string().trim().max(80).optional(),
    limit: z.coerce.number().int().min(1).max(500).optional(),
  })
  .strip();

/**
 * GET /api/vehicles/reminders?days=30&overdue=&customer=&kind=&q= (clients:view): open maintenance reminders of the company,
 * soonest effective date first (the estimated mileage date when it comes before the due date). Garage maintenance
 * pages (Entretiens périodiques, Contrôles techniques) and the dashboard card.
 */
export async function GET(request: NextRequest) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "clients", action: "view" });
    if (!auth.success) return auth.response;
    const parsed = querySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const { days = 30, overdue, customer, kind, q, limit } = parsed.data;
    const until = days === "all" ? null : new Date(Date.now() + days * 24 * 60 * 60 * 1000);
    const items = await listDueVehicleReminders({ companyId: auth.companyObjectId, scope: auth.tenant, until, kind: kind ?? null, overdueOnly: overdue === "true", customerOnly: customer === "true", q: q ?? null, limit: limit ?? 200 });
    return NextResponse.json({ success: true, items });
  } catch (error) {
    return internalError("GET /api/vehicles/reminders", error);
  }
}
