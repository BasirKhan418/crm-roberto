/**
 * M05/B2: absence API contract on Alpha (construction ON): 401, role matrix (technician creates its own, cannot list
 * the team or approve; manager approves), 400 shapes, 404 unknown / Beta ids, own review 403, mass assignment,
 * pagination, attachment privacy on the seeded sick note, and the full request → approve → "Approved" flow.
 * Every request created here uses a unique far-future week and is cancelled afterwards (absences are never deleted).
 */
import { randomInt } from "crypto";

import { expect, test, type APIRequestContext } from "@playwright/test";
import { z } from "zod";

import { alpha, as, beta, expectStatus, expectValidationError, send, UNKNOWN_ID, type Role } from "../helpers";

const absenceSchema = z.object({
  _id: z.string(),
  userId: z.string(),
  user: z.object({ _id: z.string(), name: z.string() }).nullable(),
  type: z.enum(["holiday", "sickness", "training", "unpaid", "other"]),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  halfDayStart: z.boolean(),
  halfDayEnd: z.boolean(),
  workingDays: z.number(),
  reason: z.string(),
  attachment: z.object({ fileName: z.string(), mimeType: z.string() }).nullable(),
  status: z.enum(["pending", "approved", "rejected", "cancelled"]),
  reviewedBy: z.object({ _id: z.string(), name: z.string() }).nullable(),
  reviewedAt: z.string().nullable(),
  reviewNote: z.string(),
  createdBy: z.string(),
  createdAt: z.string().nullable(),
}).strict();

const listSchema = z.object({
  success: z.literal(true),
  items: z.array(absenceSchema),
  pagination: z.object({ page: z.number(), limit: z.number(), total: z.number(), totalPages: z.number() }),
});

/** A unique Monday–Friday in 2031–2039, so parallel specs never overlap (409). */
function farWeek(): { startDate: string; endDate: string } {
  const monday = new Date(Date.UTC(2031 + randomInt(0, 9), 0, 6 + 7 * randomInt(0, 50)));
  const day = monday.getUTCDay();
  monday.setUTCDate(monday.getUTCDate() + ((8 - day) % 7));
  const friday = new Date(monday.getTime() + 4 * 86_400_000);
  return { startDate: monday.toISOString().slice(0, 10), endDate: friday.toISOString().slice(0, 10) };
}

const created: Array<{ id: string; owner: Role }> = [];

async function requestHoliday(api: APIRequestContext, role: Role, extra: Record<string, unknown> = {}) {
  const response = await send(api, "POST", "/api/absences", as(alpha, role), { type: "holiday", ...farWeek(), reason: "API spec", ...extra });
  expect(response.status(), await response.text()).toBe(201);
  const body = await response.json();
  created.push({ id: body.item._id, owner: role });
  return body.item as z.infer<typeof absenceSchema>;
}

test.afterAll(async ({ request }) => {
  for (const row of created) {
    await send(request, "POST", `/api/absences/${row.id}/cancel`, as(alpha, "administrator"), { note: "API spec cleanup" });
  }
});

test.describe("absences API", () => {
  test("401 without a session", async ({ request }) => {
    for (const [method, url] of [["GET", "/api/absences"], ["POST", "/api/absences"], ["POST", "/api/absences/upload-presign"], ["POST", `/api/absences/${alpha.absences.pending}/approve`], ["GET", `/api/absences/${alpha.absences.sickNote}/attachment`]] as const) {
      expect((await send(request, method, url, {}, {})).status()).toBe(401);
    }
  });

  test("a technician requests its own holiday (201, full shape), lists it, cannot list the team or approve", async ({ request }) => {
    const item = await requestHoliday(request, "technician");
    absenceSchema.parse(item);
    expect(item).toMatchObject({ status: "pending", userId: alpha.users.technician!.id, workingDays: 5 });
    const mine = listSchema.parse(await (await send(request, "GET", "/api/absences?scope=mine&limit=100", as(alpha, "technician"))).json());
    expect(mine.items.some((row) => row._id === item._id)).toBe(true);
    expect(mine.items.every((row) => row.userId === alpha.users.technician!.id)).toBe(true);
    await expectStatus(await send(request, "GET", "/api/absences?scope=team", as(alpha, "technician")), 403, "Forbidden");
    await expectStatus(await send(request, "POST", `/api/absences/${item._id}/approve`, as(alpha, "technician"), {}), 403, "Forbidden");
  });

  test("manager approves; the technician sees Approved; the manager's team list is pending-first", async ({ request }) => {
    const item = await requestHoliday(request, "technician");
    const team = listSchema.parse(await (await send(request, "GET", "/api/absences?scope=team&status=pending&limit=100", as(alpha, "manager"))).json());
    expect(team.items.some((row) => row._id === item._id)).toBe(true);
    const approved = await send(request, "POST", `/api/absences/${item._id}/approve`, as(alpha, "manager"), { note: "OK" });
    await expectStatus(approved, 200);
    const body = await approved.json();
    expect(body.item).toMatchObject({ status: "approved", reviewNote: "OK", reviewedBy: { _id: alpha.users.manager!.id } });
    expect(Array.isArray(body.conflicts)).toBe(true);
    const mine = listSchema.parse(await (await send(request, "GET", "/api/absences?scope=mine&status=approved&limit=100", as(alpha, "technician"))).json());
    expect(mine.items.find((row) => row._id === item._id)?.status).toBe("approved");
    // Approved → approve again is an invalid transition.
    await expectStatus(await send(request, "POST", `/api/absences/${item._id}/approve`, as(alpha, "manager"), {}), 409, "__i18n__:absences.errors.invalidTransition");
  });

  test("own review 403; overlap 409; mass assignment ignored", async ({ request }) => {
    const own = await requestHoliday(request, "manager");
    await expectStatus(await send(request, "POST", `/api/absences/${own._id}/approve`, as(alpha, "manager"), {}), 403, "__i18n__:absences.errors.ownReview");
    const overlap = await send(request, "POST", "/api/absences", as(alpha, "manager"), { type: "training", startDate: own.startDate, endDate: own.startDate });
    expect(overlap.status()).toBe(409);
    expect((await overlap.json()).code).toBe("absence_overlap");
    const forced = await requestHoliday(request, "standard_user", { status: "approved", reviewedBy: alpha.users.administrator!.id, companyId: beta.id, userId: undefined });
    expect(forced).toMatchObject({ status: "pending", reviewedBy: null });
  });

  test("400 shapes, 404 unknown and Beta ids, pagination", async ({ request }) => {
    await expectValidationError(await send(request, "POST", "/api/absences", as(alpha, "technician"), { type: "holiday", startDate: "2026-12-10", endDate: "2026-12-01" }), "endDate");
    await expectValidationError(await send(request, "POST", "/api/absences", as(alpha, "technician"), { type: "beach", startDate: "2026-12-10", endDate: "2026-12-11" }), "type");
    await expectValidationError(await send(request, "GET", "/api/absences?scope=team&limit=101", as(alpha, "manager")), "limit");
    for (const id of [UNKNOWN_ID, beta.absences.pending]) {
      await expectStatus(await send(request, "POST", `/api/absences/${id}/approve`, as(alpha, "administrator"), {}), 404, "__i18n__:absences.errors.notFound");
      await expectStatus(await send(request, "POST", `/api/absences/${id}/cancel`, as(alpha, "administrator"), { note: "x" }), 404);
    }
    const beyond = listSchema.parse(await (await send(request, "GET", "/api/absences?scope=team&page=999", as(alpha, "manager"))).json());
    expect(beyond.items).toEqual([]);
  });

  test("the seeded sick note: owner and manager get a presigned redirect, colleagues and Beta 404", async ({ request }) => {
    const url = `/api/absences/${alpha.absences.sickNote}/attachment`;
    for (const role of ["technician", "manager", "administrator"] as const) {
      const response = await send(request, "GET", url, as(alpha, role));
      expect(response.status(), role).toBe(302);
      expect(response.headers()["location"]).toBeTruthy();
    }
    for (const role of ["standard_user", "secretary", "read_only"] as const) {
      expect((await send(request, "GET", url, as(alpha, role))).status(), role).toBe(404);
    }
    expect((await send(request, "GET", `/api/absences/${beta.absences.sickNote}/attachment`, as(alpha))).status()).toBe(404);
  });

  test("read_only lists the team but cannot request; external accountant is refused", async ({ request }) => {
    expect((await send(request, "GET", "/api/absences?scope=team", as(alpha, "read_only"))).status()).toBe(200);
    await expectStatus(await send(request, "POST", "/api/absences", as(alpha, "read_only"), { type: "holiday", ...farWeek() }), 403, "Forbidden");
    expect((await send(request, "GET", "/api/absences", as(alpha, "external_accountant"))).status()).toBeGreaterThanOrEqual(401);
  });
});
