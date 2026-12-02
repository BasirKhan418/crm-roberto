/**
 * M04/B5: the review/validate route handlers with a mocked session. Role-matrix overrides live here (they would
 * race with the parallel API specs): validation needs tenders:create AND quotes:create.
 */
import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import Company from "@/db/models/Company";
import Quote from "@/db/models/Quote";
import RoleMatrix from "@/db/models/RoleMatrix";
import TenderDocument from "@/db/models/TenderDocument";
import { makeClient, makeTender, makeUser } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { params, request, seedTenant, type SessionUser, type Tenant } from "../custom-fields/helpers";

const session: { user: SessionUser | null } = { user: null };

vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

let A: Tenant;
let manager: SessionUser;
let tenderId: string;
let clientId: string;

beforeAll(startMongo);
afterAll(stopMongo);

beforeEach(async () => {
  await clearDb();
  A = await seedTenant("Alpha Review Routes");
  await Company.updateOne({ _id: A.companyId }, { $set: { "featureFlags.construction": true } });
  const user = await makeUser({ companyId: A.companyId, role: "manager" });
  manager = { id: String(user._id), name: user.name as string, email: user.email as string, role: "manager", companyId: String(A.companyId) };
  clientId = String((await makeClient({ userId: A.admin.id, companyId: A.companyId }))._id);
  const tender = await makeTender({
    companyId: A.companyId,
    createdBy: A.admin.id,
    title: "Routes BOQ",
    original: { storageKey: `companies/${A.companyId}/tenders/2026/12/x-routes.csv`, fileName: "routes.csv", mimeType: "text/csv", sizeBytes: 1, sha256: "b".repeat(64) },
    sourceType: "csv",
    rows: [
      { rowId: "s1", kind: "section", number: "1", description: "LOT 1" },
      { rowId: "i1", kind: "item", number: "1.1", description: "Item", unit: "u", unitNormalized: "u", quantity: 2 },
    ],
  });
  tenderId = String(tender._id);
});

describe("POST /api/tenders/[id]/validate", () => {
  it("403 for a manager whose quotes:create was removed (tenders:create is not enough); nothing changes", async () => {
    await Company.updateOne({ _id: A.companyId }, { $set: { "featureFlags.advancedRoles": true } });
    await RoleMatrix.create({
      companyId: A.companyId,
      role: "manager",
      moduleKey: "quotes",
      permissions: { canView: true, canCreate: false, canEdit: true, canDelete: false, canExport: false, canManage: false },
      updatedBy: new mongoose.Types.ObjectId(A.admin.id),
    });
    const { POST } = await import("@/app/api/tenders/[id]/validate/route");
    session.user = manager;
    const response = await POST(request(`/api/tenders/${tenderId}/validate`, "POST", { clientId, defaultVatRate: 17 }), params(tenderId));
    expect(response.status).toBe(403);
    expect(await Quote.countDocuments({})).toBe(0);
    expect((await TenderDocument.findOne({ _id: tenderId }).lean<{ status: string }>())!.status).toBe("review");
  });

  it("201 with the quote id/number and the validated tender (no storage key, no snapshot)", async () => {
    const { POST } = await import("@/app/api/tenders/[id]/validate/route");
    session.user = manager;
    const response = await POST(request(`/api/tenders/${tenderId}/validate`, "POST", { clientId, defaultVatRate: 17, title: "Devis lot 1" }), params(tenderId));
    expect(response.status).toBe(201);
    const body = await response.json();
    expect(body).toMatchObject({ success: true, quote: { _id: expect.stringMatching(/^[a-f0-9]{24}$/), quoteNumber: expect.any(String) }, tender: { status: "validated" } });
    expect(body.tender.rowsOriginal).toBeUndefined();
    expect(body.tender.original.storageKey).toBeUndefined();
    expect((await Quote.findOne({ _id: body.quote._id }).lean<{ subject: string }>())!.subject).toBe("Devis lot 1");

    const again = await POST(request(`/api/tenders/${tenderId}/validate`, "POST", { clientId, defaultVatRate: 17 }), params(tenderId));
    expect(again.status).toBe(409);
    expect(await again.json()).toMatchObject({ success: false, message: "__i18n__:tenders.review.alreadyValidated", quoteId: body.quote._id });
  });
});

describe("PATCH /api/tenders/[id]/rows and POST reset-row", () => {
  it("200 with the recomputed tender; 400 with rowIds; 409 with the current updatedAt", async () => {
    const { PATCH } = await import("@/app/api/tenders/[id]/rows/route");
    const { POST: RESET } = await import("@/app/api/tenders/[id]/reset-row/route");
    session.user = manager;
    const stored = (await TenderDocument.findOne({ _id: tenderId }).lean<{ updatedAt: Date }>())!;
    const rows = [
      { rowId: "s1", kind: "section", number: "1", description: "LOT 1" },
      { rowId: "i1", kind: "item", number: "1.1", description: "Item", unit: "u", quantity: "2,5", unitPriceExcludingTax: 1250 },
    ];
    const ok = await PATCH(request(`/api/tenders/${tenderId}/rows`, "PATCH", { rows, baseUpdatedAt: stored.updatedAt }), params(tenderId));
    expect(ok.status).toBe(200);
    const body = await ok.json();
    expect(body.tender.rows[1]).toMatchObject({ quantity: 2.5, unitPriceExcludingTax: 1250, parentRowId: "s1", editedByUser: true });
    expect(body.tender.rowsOriginal).toBeUndefined();

    const stale = await PATCH(request(`/api/tenders/${tenderId}/rows`, "PATCH", { rows, baseUpdatedAt: stored.updatedAt }), params(tenderId));
    expect(stale.status).toBe(409);
    expect(await stale.json()).toMatchObject({ message: "__i18n__:tenders.review.conflict", updatedAt: body.tender.updatedAt });

    const deleting = await PATCH(request(`/api/tenders/${tenderId}/rows`, "PATCH", { rows: rows.slice(0, 1), baseUpdatedAt: body.tender.updatedAt }), params(tenderId));
    expect(deleting.status).toBe(400);
    expect(await deleting.json()).toMatchObject({ field: "rows", rowIds: ["i1"], fieldErrors: { rows: ["__i18n__:tenders.review.sourceRowDeleted"] } });

    const fractionPrice = await PATCH(request(`/api/tenders/${tenderId}/rows`, "PATCH", { rows: [rows[0], { ...rows[1], unitPriceExcludingTax: 12.5 }], baseUpdatedAt: body.tender.updatedAt }), params(tenderId));
    expect(fractionPrice.status).toBe(400);

    const reset = await RESET(request(`/api/tenders/${tenderId}/reset-row`, "POST", { rowId: "i1" }), params(tenderId));
    expect(reset.status).toBe(200);
    expect((await reset.json()).tender.rows[1]).toMatchObject({ quantity: 2, unitPriceExcludingTax: null, editedByUser: false });
  });
});
