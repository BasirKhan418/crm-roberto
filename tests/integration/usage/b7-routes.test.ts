/**
 * M06/B7: GET/PATCH /api/admin/companies/[id]/quotas (Super Admin session only) and GET /api/settings/usage (company
 * settings:view) through the real route handlers. PATCH sets only the given keys (other flags untouched, a null
 * featureFlags object is initialised first), rejects unknown keys (mass assignment), audits old → new, and the company
 * route only ever shows the caller's own company.
 */
import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import AuditLog from "@/db/models/AuditLog";
import Company from "@/db/models/Company";
import { GET as adminGet, PATCH as adminPatch } from "@/app/api/admin/companies/[id]/quotas/route";
import { GET as usageGet } from "@/app/api/settings/usage/route";
import { consumeQuota, usagePeriod } from "@/lib/usage/quotas";
import { makeUser } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { params, request, seedTenant, type SessionUser, type Tenant } from "../custom-fields/helpers";

const session: { user: SessionUser | null } = { user: null };
const adminSession: { ok: boolean } = { ok: true };

vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

vi.mock("@/app/api/admin/_shared", async () => {
  const { NextResponse } = await import("next/server");
  return {
    getAdminSession: async () =>
      adminSession.ok
        ? { success: true, admin: { sub: "64b0000000000000000000aa", name: "Roby Super Admin", email: "admin@roby.test", kind: "admin" } }
        : { success: false, response: NextResponse.json({ success: false, message: "Forbidden" }, { status: 403 }) },
  };
});

let A: Tenant;
let B: Tenant;
const url = (id: string) => `http://localhost/api/admin/companies/${id}/quotas`;
const json = async (response: Response) => (await response.json()) as Record<string, unknown> & { item?: Record<string, unknown> };

beforeAll(async () => {
  await startMongo();
});
afterAll(async () => {
  await stopMongo();
});
beforeEach(async () => {
  await clearDb();
  A = await seedTenant("Alpha");
  B = await seedTenant("Beta");
  session.user = null;
  adminSession.ok = true;
});

describe("GET /api/admin/companies/[id]/quotas", () => {
  it("returns defaults, limits in bytes/seconds, current usage and paid options (all off)", async () => {
    await consumeQuota({ companyId: A.companyId, metric: "storageBytes", increment: 2048 });
    const response = await adminGet(request(url(String(A.companyId))), params(String(A.companyId)));
    expect(response.status).toBe(200);
    const { item } = await json(response);
    expect(item).toEqual({
      companyId: String(A.companyId),
      period: usagePeriod(),
      quotas: { storageGb: 10, voiceMinutesPerMonth: 0, videoGbPerMonth: 0, transcriptionMinutesPerMonth: 0 },
      limits: { storageBytes: 10 * 1024 ** 3, voiceSeconds: 0, videoBytes: 0, transcriptionSeconds: 0 },
      usage: { period: usagePeriod(), storageBytes: 2048, voiceSeconds: 0, videoBytes: 0, transcriptionSeconds: 0 },
      paidOptions: { voiceMessages: false, videoMessages: false, aiTranscription: false },
    });
  });

  it("403 without the Super Admin session", async () => {
    adminSession.ok = false;
    expect((await adminGet(request(url(String(A.companyId))), params(String(A.companyId)))).status).toBe(403);
  });

  it("400 for a malformed id, 404 for an unknown company", async () => {
    expect((await adminGet(request(url("nope")), params("nope"))).status).toBe(400);
    const unknown = String(new mongoose.Types.ObjectId());
    expect((await adminGet(request(url(unknown)), params(unknown))).status).toBe(404);
  });
});

describe("PATCH /api/admin/companies/[id]/quotas", () => {
  it("sets only the given quotas and paid options, keeps other flags (aiTenderImport null stays null) and audits", async () => {
    await Company.updateOne({ _id: A.companyId }, { $set: { "featureFlags.construction": true, "featureFlags.aiTenderImport": null } });
    const response = await adminPatch(
      request(url(String(A.companyId)), "PATCH", { quotas: { voiceMinutesPerMonth: 120, storageGb: 2.5 }, featureFlags: { voiceMessages: true, aiTranscription: true } }),
      params(String(A.companyId))
    );
    expect(response.status).toBe(200);
    const { item } = await json(response);
    expect(item).toMatchObject({
      quotas: { storageGb: 2.5, voiceMinutesPerMonth: 120, videoGbPerMonth: 0, transcriptionMinutesPerMonth: 0 },
      limits: { storageBytes: Math.floor(2.5 * 1024 ** 3), voiceSeconds: 7200 },
      paidOptions: { voiceMessages: true, videoMessages: false, aiTranscription: true },
    });
    const raw = await Company.findOne({ _id: A.companyId }).lean<{ featureFlags: Record<string, unknown> }>();
    expect(raw!.featureFlags).toMatchObject({ construction: true, aiTenderImport: null, voiceMessages: true, videoMessages: false, aiTranscription: true });
    const audit = await AuditLog.findOne({ companyId: A.companyId, fieldName: "company.quotas" }).lean<{ oldValue: Record<string, unknown>; newValue: Record<string, unknown>; performedBy: unknown }>();
    expect(audit!.oldValue).toMatchObject({ quotas: { voiceMinutesPerMonth: 0 }, paidOptions: { voiceMessages: false } });
    expect(audit!.newValue).toMatchObject({ quotas: { voiceMinutesPerMonth: 120 }, paidOptions: { voiceMessages: true } });
    const other = await Company.findOne({ _id: B.companyId }).lean<{ quotas: Record<string, number> }>();
    expect(other!.quotas.voiceMinutesPerMonth).toBe(0);
  });

  it("initialises a null featureFlags object before setting a paid option (M05-D41)", async () => {
    await Company.collection.updateOne({ _id: A.companyId }, { $set: { featureFlags: null, quotas: null } });
    const response = await adminPatch(request(url(String(A.companyId)), "PATCH", { featureFlags: { videoMessages: true }, quotas: { videoGbPerMonth: 1 } }), params(String(A.companyId)));
    expect(response.status).toBe(200);
    const { item } = await json(response);
    expect(item).toMatchObject({ paidOptions: { videoMessages: true }, quotas: { videoGbPerMonth: 1, storageGb: 10 } });
  });

  it.each([
    [{}, "quotas"],
    [{ quotas: {} }, "quotas"],
    [{ quotas: { storageGb: -1 } }, "quotas.storageGb"],
    [{ quotas: { voiceMinutesPerMonth: 1.5 } }, "quotas.voiceMinutesPerMonth"],
    [{ quotas: { storageGb: 1.234 } }, "quotas.storageGb"],
    [{ quotas: { storageGb: "5" } }, "quotas.storageGb"],
    [{ quotas: { storageBytes: 1 } }, "quotas"],
    [{ featureFlags: { construction: true } }, "featureFlags"],
    [{ featureFlags: { voiceMessages: "yes" } }, "featureFlags.voiceMessages"],
    [{ companyId: String(new mongoose.Types.ObjectId()), quotas: { storageGb: 1 } }, ""],
  ])("400 for %j (field %s)", async (body, field) => {
    const response = await adminPatch(request(url(String(A.companyId)), "PATCH", body), params(String(A.companyId)));
    expect(response.status).toBe(400);
    const payload = (await response.json()) as { fieldErrors?: Record<string, unknown>; errors?: Array<{ field: string }> };
    if (field) expect((payload.errors ?? []).map((error) => error.field)).toContain(field);
    const raw = await Company.findOne({ _id: A.companyId }).lean<{ quotas: Record<string, number>; featureFlags: Record<string, unknown> }>();
    expect(raw!.quotas).toMatchObject({ storageGb: 10, voiceMinutesPerMonth: 0 });
    expect(raw!.featureFlags.construction).not.toBe(true);
  });

  it("400 on a non-JSON body, 403 without the session, 404 for an unknown company", async () => {
    const broken = new (await import("next/server")).NextRequest(new URL(url(String(A.companyId))), { method: "PATCH", body: "{oops", headers: { "content-type": "application/json" } });
    expect((await adminPatch(broken, params(String(A.companyId)))).status).toBe(400);
    const unknown = String(new mongoose.Types.ObjectId());
    expect((await adminPatch(request(url(unknown), "PATCH", { quotas: { storageGb: 1 } }), params(unknown))).status).toBe(404);
    adminSession.ok = false;
    expect((await adminPatch(request(url(String(A.companyId)), "PATCH", { quotas: { storageGb: 1 } }), params(String(A.companyId)))).status).toBe(403);
    expect((await Company.findOne({ _id: A.companyId }).lean<{ quotas: { storageGb: number } }>())!.quotas.storageGb).toBe(10);
  });
});

describe("GET /api/settings/usage", () => {
  it("shows the caller's own company only (administrator)", async () => {
    await consumeQuota({ companyId: A.companyId, metric: "storageBytes", increment: 100 });
    await consumeQuota({ companyId: B.companyId, metric: "storageBytes", increment: 999 });
    session.user = A.admin;
    const response = await usageGet();
    expect(response.status).toBe(200);
    const { item } = await json(response);
    expect(item).toMatchObject({ companyId: String(A.companyId), usage: { storageBytes: 100 } });
  });

  it("401 without a session; 403 for a technician (settings:view is administrators only)", async () => {
    expect((await usageGet()).status).toBe(401);
    session.user = A.technician;
    expect((await usageGet()).status).toBe(403);
    const manager = await makeUser({ companyId: A.companyId, role: "manager" });
    session.user = { id: String(manager._id), name: "M", email: String(manager.email), role: "manager", companyId: String(A.companyId) };
    expect((await usageGet()).status).toBe(403);
  });
});
