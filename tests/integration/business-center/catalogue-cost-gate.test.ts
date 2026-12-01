/**
 * M03/T4, M03-D66: the catalogue cost price write gate. With the role defaults, catalogue create/edit always comes
 * with catalogue:manage (cost visible), so the gap only opens through a role-matrix override: catalogue create/edit
 * WITHOUT manage, for a role WITHOUT projectFinancials:view (secretary). Such a caller can neither see nor write
 * costPriceExcludingTax; a caller who sees it (manage, or projectFinancials:view) still writes it.
 * Integration (route handlers + mocked session) because role-matrix overrides would race with parallel API specs.
 */
import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import CatalogueItem from "@/db/models/Catelogue";
import Company from "@/db/models/Company";
import RoleMatrix from "@/db/models/RoleMatrix";
import { makeCatalogueItem, makeUser } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { params, request, seedTenant, type SessionUser, type Tenant } from "../custom-fields/helpers";

const session: { user: SessionUser | null } = { user: null };

vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

let A: Tenant;
let secretary: SessionUser;
let manager: SessionUser;

async function sessionFor(role: "secretary" | "manager"): Promise<SessionUser> {
  const user = await makeUser({ companyId: A.companyId, role });
  return { id: String(user._id), name: user.name as string, email: user.email as string, role, companyId: String(A.companyId) };
}

/** catalogue view/create/edit without manage for `role` (advanced roles on, so the override applies). */
async function catalogueEditWithoutManage(role: string) {
  await Company.updateOne({ _id: A.companyId }, { $set: { "featureFlags.advancedRoles": true } });
  await RoleMatrix.create({
    companyId: A.companyId,
    role,
    moduleKey: "catalogue",
    permissions: { canView: true, canCreate: true, canEdit: true, canDelete: false, canExport: false, canManage: false },
    updatedBy: new mongoose.Types.ObjectId(A.admin.id),
  });
}

async function storedCost(id: unknown): Promise<unknown> {
  const row = await CatalogueItem.findOne({ _id: id, companyId: A.companyId }).lean<{ costPriceExcludingTax?: number | null }>();
  return row?.costPriceExcludingTax ?? null;
}

beforeAll(startMongo);
afterAll(stopMongo);

beforeEach(async () => {
  await clearDb();
  A = await seedTenant("Alpha Catalogue Cost");
  secretary = await sessionFor("secretary");
  manager = await sessionFor("manager");
});

describe("M03-D66 catalogue cost price write gate", () => {
  it("a secretary with catalogue edit but without manage/projectFinancials cannot change the stored cost on PATCH", async () => {
    await catalogueEditWithoutManage("secretary");
    const item = await makeCatalogueItem({ userId: A.admin.id, companyId: A.companyId, name: "Brick", priceExcludingTax: 2000, costPriceExcludingTax: 500 });
    const { PATCH } = await import("@/app/api/catalogue/[id]/route");
    session.user = secretary;

    const response = await PATCH(request(`/api/catalogue/${item._id}`, "PATCH", { name: "Brick v2", costPriceExcludingTax: 1 }), params(String(item._id)));
    expect(response.status).toBe(200);
    const body = (await response.json()).data;
    expect(body.name).toBe("Brick v2");
    expect(body).not.toHaveProperty("costPriceExcludingTax");
    expect(body).not.toHaveProperty("marginPct");
    expect(await storedCost(item._id)).toBe(500);

    // Clearing it is a write too.
    expect((await PATCH(request(`/api/catalogue/${item._id}`, "PATCH", { costPriceExcludingTax: null }), params(String(item._id)))).status).toBe(200);
    expect(await storedCost(item._id)).toBe(500);
  });

  it("a secretary's create stores no cost price", async () => {
    await catalogueEditWithoutManage("secretary");
    const { POST } = await import("@/app/api/catalogue/route");
    session.user = secretary;
    const response = await POST(request("/api/catalogue", "POST", { name: "Service", priceExcludingTax: 2000, type: "service", costPriceExcludingTax: 1 }));
    expect(response.status).toBe(201);
    const created = (await response.json()).data;
    expect(created).not.toHaveProperty("costPriceExcludingTax");
    expect(await storedCost(created._id)).toBeNull();
  });

  it("a manager without catalogue:manage but with projectFinancials:view still writes the cost (they can see it)", async () => {
    await catalogueEditWithoutManage("manager");
    const item = await makeCatalogueItem({ userId: A.admin.id, companyId: A.companyId, priceExcludingTax: 2000, costPriceExcludingTax: 500 });
    const { PATCH } = await import("@/app/api/catalogue/[id]/route");
    session.user = manager;
    const response = await PATCH(request(`/api/catalogue/${item._id}`, "PATCH", { costPriceExcludingTax: 800 }), params(String(item._id)));
    expect(response.status).toBe(200);
    expect((await response.json()).data).toMatchObject({ costPriceExcludingTax: 800, marginPct: 60 });
    expect(await storedCost(item._id)).toBe(800);
  });

  it("the administrator (catalogue:manage) writes the cost on create", async () => {
    const { POST } = await import("@/app/api/catalogue/route");
    session.user = A.admin;
    const response = await POST(request("/api/catalogue", "POST", { name: "Tile", priceExcludingTax: 1000, type: "product", costPriceExcludingTax: 400 }));
    expect(response.status).toBe(201);
    const created = (await response.json()).data;
    expect(created).toMatchObject({ costPriceExcludingTax: 400, marginPct: 60 });
    expect(await storedCost(created._id)).toBe(400);
  });
});
