/**
 * M08/B3 (T2): the construction dashboard cache (lib/construction/dashboard-cache.ts) and its invalidation.
 *  - GET /api/construction/dashboard (real handler, vi.mock useMe): cached=false → true on the identical call → after a
 *    progress write the next call is fresh (cached=false) with the new completed value; per-caller money flag and
 *    field-staff restriction are part of the key; `x-no-cache: 1` bypasses it.
 *  - EVERY write path bumps the company version directly (repositories / routes, not only the in-process activity
 *    bus): project, work item, progress, amendment, project invoice, credit note, payment (route), invoice update /
 *    delete (route), material requirement + reservation, purchase order, assignment, absence; plus the activity
 *    listener. Another company's version never moves.
 *  - Redis configured but unreachable → the request is still computed and answered (in-process fallback), the
 *    warning is logged at most once a minute, invalidate never throws.
 * Company of its own (never the seed). Money in cents.
 */
import mongoose from "mongoose";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { createAbsence } from "@/db/repository/absence";
import { createAmendment } from "@/db/repository/amendment";
import { createAssignment } from "@/db/repository/assignment";
import { createRequirement, reserveRequirement } from "@/db/repository/material-requirement";
import { recordProgress } from "@/db/repository/progress";
import { setProjectStatus, updateProject } from "@/db/repository/project";
import { createCreditNote, issueProjectInvoice } from "@/db/repository/project-billing";
import { createPurchaseOrder } from "@/db/repository/purchase-order";
import { updateWorkItem } from "@/db/repository/work-item";
import { emitActivityChanged } from "@/lib/activity-events";
import {
  dashboardCacheKey,
  dashboardCacheVersion,
  invalidateConstructionDashboard,
  memoryDashboardVersion,
  readDashboardCache,
  writeDashboardCache,
} from "@/lib/construction/dashboard-cache";
import { registerConstructionDashboardListener } from "@/lib/construction/dashboard-listener";
import { closeRedisConnection } from "@/utils/otp/connectRedis";
import { makeCompany, makeMaterial, makeStockMovement, makeSupplier, makeUser } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { buildBillingWorld, params, request, type BillingWorld, type SessionUser } from "./b5-helpers";

const session: { user: SessionUser | null } = { user: null };
vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

import { GET as dashboardRoute } from "@/app/api/construction/dashboard/route";
import { DELETE as deleteInvoiceRoute, PATCH as updateInvoiceRoute } from "@/app/api/invoices/[id]/route";
import { POST as paymentRoute } from "@/app/api/invoices/[id]/payments/route";

let W: BillingWorld;
let otherCompanyId: string;
const ASOF = "2026-12-15T12:00:00.000Z";

async function getDashboard(user: SessionUser, query = "", headers: Record<string, string> = {}) {
  session.user = user;
  const req = request(`/api/construction/dashboard?period=year&year=2026&asOf=${ASOF}${query}`);
  for (const [key, value] of Object.entries(headers)) req.headers.set(key, value);
  const response = await dashboardRoute(req);
  return { status: response.status, body: (await response.json()) as Record<string, any> }; // eslint-disable-line @typescript-eslint/no-explicit-any
}

/** Runs a write and returns how much the company's in-process version moved. */
async function bump(work: () => Promise<unknown>): Promise<number> {
  const before = memoryDashboardVersion(String(W.companyId));
  const otherBefore = memoryDashboardVersion(otherCompanyId);
  const result = (await work()) as { success?: boolean; status?: number } | undefined;
  if (result && typeof result === "object" && "success" in result) expect(result.success, JSON.stringify(result)).not.toBe(false);
  expect(memoryDashboardVersion(otherCompanyId)).toBe(otherBefore);
  return memoryDashboardVersion(String(W.companyId)) - before;
}

beforeAll(async () => {
  await startMongo();
  await clearDb();
  W = await buildBillingWorld({ name: "Dashboard Cache SARL", locale: "en" });
  const other = await makeCompany({ featureFlags: { construction: true } });
  otherCompanyId = String(other._id);
}, 120_000);

afterAll(async () => {
  await closeRedisConnection();
  await stopMongo();
});

describe("GET /api/construction/dashboard cache", () => {
  it("second identical call is served from the cache; a progress write makes the next call fresh", async () => {
    const first = await getDashboard(W.admin);
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    expect(first.body.cached).toBe(false);
    expect(first.body.kpis.money.contractualHT).toBe(1_000_000);
    expect(first.body.kpis.money.completedHT).toBe(0);

    const second = await getDashboard(W.admin);
    expect(second.body.cached).toBe(true);
    expect(second.body.generatedAt).toBe(first.body.generatedAt);

    const recorded = await recordProgress({
      companyId: W.companyId,
      project: { _id: W.projectId, companyId: W.companyId, name: "Résidence Test", number: "PRJ" },
      workItemId: String(W.wi1),
      actor: { userId: W.manager.id, name: "Manager", canManage: true },
      input: { mode: "quantity", value: 40, recordedAt: "2026-12-01" },
      now: new Date("2026-12-04T10:00:00.000Z"),
    } as Parameters<typeof recordProgress>[0]);
    expect(recorded.success, JSON.stringify(recorded)).toBe(true);

    const third = await getDashboard(W.admin);
    expect(third.body.cached).toBe(false);
    expect(third.body.kpis.money.completedHT).toBe(400_000);
  });

  it("the money flag and the field-staff restriction are part of the key; x-no-cache bypasses on test servers", async () => {
    await getDashboard(W.admin);
    const technician = await getDashboard(W.technician);
    expect(technician.status).toBe(200);
    expect(technician.body.cached).toBe(false);
    expect(technician.body.kpis.money).toBeUndefined();
    expect(technician.body.projects.items).toEqual([]); // not on the project's team (M08-D9)
    const secretary = await getDashboard(W.secretary);
    expect(secretary.status).toBe(403); // no constructionDashboard:view (M08-D1)

    const fresh = await getDashboard(W.admin, "", { "x-no-cache": "1" });
    expect(fresh.body.cached).toBe(false);
    const again = await getDashboard(W.admin, "", { "x-no-cache": "1" });
    expect(again.body.cached).toBe(false);
  });

  it("a money sort without projectFinancials → 403; unknown key / bad filter → 400", async () => {
    expect((await getDashboard(W.technician, "&sort=contractualHT")).status).toBe(403);
    const unknown = await getDashboard(W.admin, "&foo=1");
    expect(unknown.status).toBe(400);
    expect(unknown.body.message).toBe("__i18n__:construction.errors.unknownParam");
    expect((await getDashboard(W.admin, "&limit=101")).status).toBe(400);
  });
});

describe("every write path bumps the dashboard version", () => {
  it("projects (update, status), work items", async () => {
    const access = { userId: W.admin.id, role: "administrator", canManage: true };
    expect(await bump(() => updateProject({ companyId: W.companyId, scope: W.tenant, access, id: String(W.projectId), input: { name: "Résidence Test bis" } }))).toBeGreaterThan(0);
    expect(await bump(() => setProjectStatus({ companyId: W.companyId, scope: W.tenant, access, id: String(W.projectId), to: "on_hold" }))).toBeGreaterThan(0);
    expect(await bump(() => setProjectStatus({ companyId: W.companyId, scope: W.tenant, access, id: String(W.projectId), to: "in_progress" }))).toBeGreaterThan(0);
    expect(
      await bump(() =>
        updateWorkItem({ companyId: W.companyId, access, id: String(W.wi1), userId: W.admin.id, input: { instructions: "Check the membrane" } as never, canWriteFinancials: true })
      )
    ).toBeGreaterThan(0);
  });

  it("amendments, project invoices, credit notes", async () => {
    const actor = { userId: W.manager.id, name: "Manager", canManage: true, canViewFinancials: true };
    const project = { _id: W.projectId, companyId: W.companyId, number: "PRJ", name: "Résidence Test", clientId: W.client._id };
    expect(
      await bump(() =>
        createAmendment({ companyId: W.companyId, project: project as never, actor, input: { title: "Extra", lines: [{ action: "add", description: "Extra", quantityDelta: 1, unitPriceExclTax: 10000, vatRate: 17 }] } as never })
      )
    ).toBeGreaterThan(0);
    let invoiceId = "";
    expect(
      await bump(async () => {
        const issued = await issueProjectInvoice({ companyId: W.companyId, tenant: W.tenant, userId: W.admin.id, project, request: { kind: "advance", mode: "percent", value: 10 }, locale: "en" });
        invoiceId = issued._id;
      })
    ).toBeGreaterThan(0);
    expect(await bump(() => createCreditNote({ companyId: W.companyId, tenant: W.tenant, userId: W.admin.id, invoiceId, input: { amountExclTax: 1000, reason: "Goodwill" }, locale: "en" }))).toBeGreaterThan(0);

    // Payment route (POST) and the invoice routes (PUT / DELETE) of a standard invoice.
    session.user = W.admin;
    expect(
      await bump(async () => {
        const response = await paymentRoute(request(`/api/invoices/${invoiceId}/payments`, "POST", { amount: 1000, method: "bank_transfer" }) as never, params({ id: invoiceId }) as never);
        expect(response.status, await response.clone().text()).toBeLessThan(300);
      })
    ).toBeGreaterThan(0);
  });

  it("standard invoice update and delete (routes)", async () => {
    const { makeInvoice } = await import("@/tests/setup/factories");
    const invoice = await makeInvoice({ userId: W.admin.id, companyId: W.companyId, client: W.client, invoiceNumber: "FAC-2026-777", sequence: 777 } as never);
    const id = String((invoice as { _id: unknown })._id);
    // Client report 17 Dec 2026 (I8): only a draft is edited or deleted.
    await (await import("@/db/models/Invoice")).default.collection.updateOne({ _id: (invoice as unknown as { _id: never })._id }, { $set: { sentAt: null, status: "draft", invoiceNumber: `DRAFT-${id}`, invoiceNumberYear: null, invoiceNumberSequence: null } });
    session.user = W.admin;
    expect(
      await bump(async () => {
        const response = await updateInvoiceRoute(request(`/api/invoices/${id}`, "PATCH", { subject: "Updated" }) as never, params({ id }) as never);
        expect(response.status, await response.clone().text()).toBeLessThan(300);
      })
    ).toBeGreaterThan(0);
    expect(
      await bump(async () => {
        const response = await deleteInvoiceRoute(request(`/api/invoices/${id}`, "DELETE") as never, params({ id }) as never);
        expect(response.status, await response.clone().text()).toBeLessThan(300);
      })
    ).toBeGreaterThan(0);
  });

  it("material requirements (create, reserve), purchase orders, assignments, absences", async () => {
    const material = await makeMaterial({ companyId: W.companyId, name: "Membrane", unit: "m²", purchasePriceExclTax: 1250, createdBy: W.admin.id });
    await makeStockMovement({ companyId: W.companyId, materialId: material._id, type: "receipt", quantity: 100, performedBy: W.admin.id, unitCostExclTax: 12.5 });
    const { Types } = mongoose;
    await (await import("@/db/models/Material")).default.updateOne({ _id: material._id }, { $set: { stockOnHand: 100 } });
    let requirementId = "";
    expect(
      await bump(async () => {
        const created = await createRequirement({ companyId: W.companyId, projectId: W.projectId, actorId: W.manager.id, input: { materialId: String(material._id), requiredQty: 40, neededBy: "2027-01-08" } as never });
        expect(created.success, JSON.stringify(created)).toBe(true);
        requirementId = (created as { data: { _id: string } }).data._id;
      })
    ).toBeGreaterThan(0);
    expect(await bump(() => reserveRequirement({ companyId: W.companyId, projectId: W.projectId, actorId: W.manager.id, id: requirementId, input: { quantity: 5 } }))).toBeGreaterThan(0);

    const supplier = await makeSupplier({ userId: W.admin.id, companyId: W.companyId, fullName: "Supplier" });
    expect(
      await bump(() =>
        createPurchaseOrder({
          companyId: W.companyId,
          scope: W.tenant,
          actor: { userId: W.manager.id, role: "manager", canManage: true, projectIds: null },
          input: { supplierId: String(supplier._id), projectId: String(W.projectId), lines: [{ materialId: String(material._id), requirementId, quantity: 30, unitPriceExclTax: 12.5 }], expectedDeliveryDate: "2027-01-12" } as never,
        })
      )
    ).toBeGreaterThan(0);

    const worker = await makeUser({ companyId: W.companyId, role: "technician" });
    expect(await bump(() => createAssignment({ companyId: W.companyId, projectId: String(W.projectId), actorId: W.manager.id, input: { userId: String(worker._id), startDate: "2026-12-01", endDate: "2026-12-31" } }))).toBeGreaterThan(0);
    expect(
      await bump(() => createAbsence({ companyId: W.companyId, actor: { userId: String(worker._id), canManage: false, canSeeTeam: false }, input: { type: "holiday", startDate: "2026-12-20", endDate: "2026-12-21" } }))
    ).toBeGreaterThan(0);
    expect(Types.ObjectId.isValid(requirementId)).toBe(true);
  });

  it("the activity listener bumps the version of the actor's company (second line of defence)", async () => {
    registerConstructionDashboardListener();
    registerConstructionDashboardListener(); // idempotent
    const before = memoryDashboardVersion(String(W.companyId));
    emitActivityChanged({ userId: W.admin.id, type: "updated" });
    await vi.waitFor(() => expect(memoryDashboardVersion(String(W.companyId))).toBe(before + 1));
    emitActivityChanged({ userId: W.admin.id, type: "read_all" });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(memoryDashboardVersion(String(W.companyId))).toBe(before + 1);
  });
});

describe("Redis optional", () => {
  it("invalidate ignores invalid ids and never throws", async () => {
    await expect(invalidateConstructionDashboard("not-an-id")).resolves.toBeUndefined();
    await expect(invalidateConstructionDashboard(null)).resolves.toBeUndefined();
  });

  it("Redis configured but unreachable → computed answer, in-process cache, one warning per minute", async () => {
    const saved = { host: process.env.REDIS_HOST, port: process.env.REDIS_PORT, password: process.env.REDIS_PASSWORD };
    process.env.REDIS_HOST = "127.0.0.1";
    process.env.REDIS_PORT = "6399"; // nothing listens there
    process.env.REDIS_PASSWORD = "unused";
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    try {
      const companyId = String(W.companyId);
      const version = await dashboardCacheVersion(companyId);
      expect(version.startsWith("m")).toBe(true);
      const key = dashboardCacheKey(companyId, version, { probe: 1 });
      await writeDashboardCache(key, { ok: 1 });
      expect(await readDashboardCache(key)).toEqual({ ok: 1 });
      await expect(invalidateConstructionDashboard(companyId)).resolves.toBeUndefined();

      const first = await getDashboard(W.admin, "&search=Test");
      expect(first.status).toBe(200);
      expect(first.body.cached).toBe(false);
      const second = await getDashboard(W.admin, "&search=Test");
      expect(second.status).toBe(200);
      expect(second.body.cached).toBe(true);
      const dashboardWarnings = warn.mock.calls.filter((call) => String(call[0]).includes("[construction dashboard cache]"));
      expect(dashboardWarnings.length).toBe(1);
    } finally {
      warn.mockRestore();
      await closeRedisConnection();
      error.mockRestore();
      log.mockRestore();
      for (const [key, value] of [["REDIS_HOST", saved.host], ["REDIS_PORT", saved.port], ["REDIS_PASSWORD", saved.password]] as const) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });
});
