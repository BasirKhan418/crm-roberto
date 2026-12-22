/**
 * M06/B3 (T2): materials and requirements through the REAL route handlers (session mocked): company scoping of every
 * reference, money rule M06-D5 on reads AND writes (role-matrix overrides: integration only), audited CRUD, the
 * paginated ledger (newest first, field-staff project filter, index-served sort), adjust / receive through the ledger,
 * requirement rules (required ≥ covered, delete releases the reservation, 409 while on order), reserve / release /
 * consume (site consumption rule for field staff), from-work-items (work items never changed) and the M05 checklist hook.
 */
import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import AuditLog from "@/db/models/AuditLog";
import Material from "@/db/models/Material";
import MaterialRequirement from "@/db/models/MaterialRequirement";
import ProjectChecklist from "@/db/models/ProjectChecklist";
import StockMovement from "@/db/models/StockMovement";
import WorkItem from "@/db/models/WorkItem";
import { addDays, businessToday } from "@/lib/calendar/view";
import { recomputeStock, recordMovement } from "@/lib/materials/stock-ledger";
import { expectIndexUsed } from "@/tests/setup/index-usage";
import { makeCatalogueItem, makeMaterial, makeMaterialRequirement, makeProjectMedia } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { request, type SessionUser } from "../custom-fields/helpers";
import { allKeys, buildMaterialsWorld, MONEY_KEYS, overridePermissions, type MaterialsWorld } from "./helpers";

const session: { user: SessionUser | null } = { user: null };
vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

import { GET as listMaterialsRoute, POST as createMaterialRoute } from "@/app/api/materials/route";
import { DELETE as deleteMaterialRoute, GET as getMaterialRoute, PATCH as patchMaterialRoute } from "@/app/api/materials/[id]/route";
import { GET as movementsRoute } from "@/app/api/materials/[id]/movements/route";
import { POST as adjustRoute } from "@/app/api/materials/[id]/adjust/route";
import { POST as receiveRoute } from "@/app/api/materials/[id]/receive/route";
import { GET as listRequirementsRoute, POST as createRequirementRoute } from "@/app/api/projects/[id]/material-requirements/route";
import { DELETE as deleteRequirementRoute, PATCH as patchRequirementRoute } from "@/app/api/projects/[id]/material-requirements/[reqId]/route";
import { POST as reserveRoute } from "@/app/api/projects/[id]/material-requirements/[reqId]/reserve/route";
import { POST as releaseRoute } from "@/app/api/projects/[id]/material-requirements/[reqId]/release/route";
import { POST as consumeRoute } from "@/app/api/projects/[id]/material-requirements/[reqId]/consume/route";
import { POST as fromWorkItemsRoute } from "@/app/api/projects/[id]/material-requirements/from-work-items/route";
import { POST as createChecklistRoute } from "@/app/api/projects/[id]/checklists/route";

let W: MaterialsWorld;

const idParams = (id: string) => ({ params: Promise.resolve({ id }) });
const reqParams = (id: string, reqId: string) => ({ params: Promise.resolve({ id, reqId }) });
const as = (user: SessionUser) => {
  session.user = user;
};
const body = async (response: Response) => response.json();

async function newMaterial(overrides: Record<string, unknown> = {}) {
  as(W.A.admin);
  const response = await createMaterialRoute(request("/api/materials", "POST", { name: `Material ${new mongoose.Types.ObjectId()}`, unit: "kg", purchasePriceExclTax: 2.5, ...overrides }));
  expect(response.status, JSON.stringify(await response.clone().json())).toBe(201);
  return (await response.json()).item as { _id: string; stockOnHand: number };
}

async function stock(materialId: string, quantity: number) {
  await recordMovement({ companyId: W.A.companyId, materialId, type: "receipt", quantity, userId: W.A.admin.id });
}

async function newRequirement(materialId: string, requiredQty: number, projectId = W.projectA, extra: Record<string, unknown> = {}) {
  as(W.A.admin);
  const response = await createRequirementRoute(request(`/api/projects/${projectId}/material-requirements`, "POST", { materialId, requiredQty, ...extra }), idParams(projectId));
  expect(response.status, JSON.stringify(await response.clone().json())).toBe(201);
  return (await response.json()).item as { _id: string; status: string };
}

async function expectConsistent(materialId: string) {
  const row = await Material.findOne({ _id: materialId }).lean<{ stockOnHand: number; stockReserved: number }>();
  expect({ onHand: row!.stockOnHand, reserved: row!.stockReserved }).toEqual(await recomputeStock(W.A.companyId, materialId));
}

beforeAll(startMongo);
afterAll(stopMongo);
beforeEach(async () => {
  await clearDb();
  W = await buildMaterialsWorld();
  session.user = W.A.admin;
});

describe("materials CRUD", () => {
  it("creates with stock 0, ignores stock caches / companyId in the body, audits; GET of another company's id → 404", async () => {
    as(W.A.admin);
    const response = await createMaterialRoute(
      request("/api/materials", "POST", { name: "Ciment", unit: "sac", sku: "CEM-1", defaultSupplierId: W.supplierA, purchasePriceExclTax: 8.5, stockOnHand: 500, stockReserved: 3, companyId: String(W.B.companyId) })
    );
    expect(response.status).toBe(201);
    const item = (await body(response)).item;
    expect(item).toMatchObject({ name: "Ciment", sku: "CEM-1", stockOnHand: 0, stockReserved: 0, available: 0, purchasePriceExclTax: 8.5, supplier: { _id: W.supplierA, name: "Alpha Supplies" } });
    expect(await Material.countDocuments({ companyId: W.B.companyId })).toBe(0);
    expect(await AuditLog.countDocuments({ companyId: W.A.companyId, entityType: "material", entityId: item._id, action: "created" })).toBe(1);

    as(W.B.admin);
    expect((await getMaterialRoute(request(`/api/materials/${item._id}`), idParams(item._id))).status).toBe(404);
    expect((await patchMaterialRoute(request(`/api/materials/${item._id}`, "PATCH", { name: "x" }), idParams(item._id))).status).toBe(404);
    expect((await deleteMaterialRoute(request(`/api/materials/${item._id}`, "DELETE"), idParams(item._id))).status).toBe(404);
    expect((await movementsRoute(request(`/api/materials/${item._id}/movements`), idParams(item._id))).status).toBe(404);
    expect((await adjustRoute(request(`/api/materials/${item._id}/adjust`, "POST", { quantity: 1, reason: "x" }), idParams(item._id))).status).toBe(404);
    expect((await receiveRoute(request(`/api/materials/${item._id}/receive`, "POST", { quantity: 1 }), idParams(item._id))).status).toBe(404);
  });

  it("references must be the company's: supplier / catalogue item of another company → 400 with the field", async () => {
    as(W.A.admin);
    const supplier = await createMaterialRoute(request("/api/materials", "POST", { name: "x", unit: "kg", defaultSupplierId: W.supplierB }));
    expect(supplier.status).toBe(400);
    expect((await body(supplier)).errors[0].field).toBe("defaultSupplierId");
    const foreignItem = await makeCatalogueItem({ userId: W.B.admin.id, companyId: W.B.companyId });
    const catalogue = await createMaterialRoute(request("/api/materials", "POST", { name: "x", unit: "kg", catalogueItemId: String(foreignItem._id) }));
    expect((await body(catalogue)).errors[0].field).toBe("catalogueItemId");
    const ownItem = await makeCatalogueItem({ userId: W.A.admin.id, companyId: W.A.companyId });
    expect((await createMaterialRoute(request("/api/materials", "POST", { name: "x", unit: "kg", catalogueItemId: String(ownItem._id) }))).status).toBe(201);
  });

  it("a duplicate SKU → 409 sku (unique per company, free across companies)", async () => {
    await newMaterial({ sku: "DUP-1" });
    as(W.A.admin);
    const duplicate = await createMaterialRoute(request("/api/materials", "POST", { name: "Other", unit: "kg", sku: "DUP-1" }));
    expect(duplicate.status).toBe(409);
    expect(await body(duplicate)).toMatchObject({ message: "__i18n__:materials.skuInUse", field: "sku" });
    as(W.B.admin);
    expect((await createMaterialRoute(request("/api/materials", "POST", { name: "Other", unit: "kg", sku: "DUP-1" }))).status).toBe(201);
  });

  it("PATCH writes one audit row per changed field and never touches stock", async () => {
    const material = await newMaterial({ name: "Before", reorderLevel: 1 });
    await stock(material._id, 4);
    as(W.A.admin);
    const response = await patchMaterialRoute(request(`/api/materials/${material._id}`, "PATCH", { name: "After", reorderLevel: 5, stockOnHand: 0 }), idParams(material._id));
    expect(response.status).toBe(200);
    expect((await body(response)).item).toMatchObject({ name: "After", reorderLevel: 5, stockOnHand: 4, lowStock: true });
    const diff = await AuditLog.find({ companyId: W.A.companyId, entityType: "material", entityId: material._id, action: "updated", fieldName: { $in: ["name", "reorderLevel"] } }).lean();
    expect(diff.map((row) => [row.fieldName, row.oldValue, row.newValue]).sort()).toEqual([["name", "Before", "After"], ["reorderLevel", 1, 5]]);
  });

  it("DELETE is refused while stock, an active requirement or an open order remains; then soft-deletes", async () => {
    const material = await newMaterial();
    await stock(material._id, 2);
    as(W.A.admin);
    const refused = await deleteMaterialRoute(request(`/api/materials/${material._id}`, "DELETE"), idParams(material._id));
    expect(refused.status).toBe(409);
    expect((await body(refused)).message).toBe("__i18n__:materials.inUse");
    await adjustRoute(request(`/api/materials/${material._id}/adjust`, "POST", { quantity: -2, reason: "Counted" }), idParams(material._id));
    const requirement = await newRequirement(material._id, 1);
    expect((await deleteMaterialRoute(request(`/api/materials/${material._id}`, "DELETE"), idParams(material._id))).status).toBe(409);
    await deleteRequirementRoute(request("/x", "DELETE"), reqParams(W.projectA, requirement._id));
    const deleted = await deleteMaterialRoute(request(`/api/materials/${material._id}`, "DELETE"), idParams(material._id));
    expect(deleted.status).toBe(200);
    expect(await body(deleted)).toEqual({ success: true, item: { _id: material._id } });
    expect((await getMaterialRoute(request("/x"), idParams(material._id))).status).toBe(404);
    expect(await Material.findOne({ _id: material._id }).lean()).toMatchObject({ isActive: false });
    expect(await AuditLog.countDocuments({ entityType: "material", entityId: material._id, action: "deleted" })).toBe(1);
  });

  it("list: search (regex-escaped), lowStock, supplier filter, pagination, sort served by material_list", async () => {
    await newMaterial({ name: "Alpha (1)", reorderLevel: 10, defaultSupplierId: W.supplierA });
    await newMaterial({ name: "Beta", reorderLevel: 0 });
    await newMaterial({ name: "Gamma", reorderLevel: 1 });
    as(W.A.admin);
    const searched = await body(await listMaterialsRoute(request("/api/materials?search=(1)")));
    expect(searched.items.map((row: { name: string }) => row.name)).toEqual(["Alpha (1)"]);
    const low = await body(await listMaterialsRoute(request("/api/materials?lowStock=true")));
    expect(low.items.map((row: { name: string }) => row.name)).toEqual(["Alpha (1)", "Gamma"]);
    const bySupplier = await body(await listMaterialsRoute(request(`/api/materials?supplierId=${W.supplierA}`)));
    expect(bySupplier.items).toHaveLength(1);
    const page = await body(await listMaterialsRoute(request("/api/materials?limit=2&page=2")));
    expect(page.items.map((row: { name: string }) => row.name)).toEqual(["Gamma"]);
    expect(page.pagination).toEqual({ page: 2, limit: 2, total: 3, totalPages: 2 });
    const plan = await expectIndexUsed(Material, { companyId: W.A.companyId, deletedAt: null }, { name: 1, _id: 1 });
    expect(plan.indexes).toContain("material_list");
    expect(plan.stages).not.toContain("SORT");
  });
});

describe("money rule (M06-D5)", () => {
  it("a role without catalogue:manage / projectFinancials:view never sees and cannot write material costs", async () => {
    await overridePermissions(W.A, "standard_user", "materials", { canView: true, canCreate: true, canEdit: true });
    as(W.standard);
    const created = await createMaterialRoute(request("/api/materials", "POST", { name: "Hidden price", unit: "kg", purchasePriceExclTax: 99 }));
    expect(created.status).toBe(201);
    const item = (await body(created)).item;
    expect(item).not.toHaveProperty("purchasePriceExclTax");
    // The 99 sent is ignored: no price is stored (null since the 21 Dec 2026 spec §5.2, « – » on screen).
    expect((await Material.findOne({ _id: item._id }).lean<{ purchasePriceExclTax: number | null }>())?.purchasePriceExclTax).toBeNull();

    as(W.A.admin);
    await patchMaterialRoute(request("/x", "PATCH", { purchasePriceExclTax: 7 }), idParams(item._id));
    as(W.standard);
    await patchMaterialRoute(request("/x", "PATCH", { purchasePriceExclTax: 1, name: "Renamed" }), idParams(item._id));
    expect(await Material.findOne({ _id: item._id }).lean()).toMatchObject({ purchasePriceExclTax: 7, name: "Renamed" });

    const received = await receiveRoute(request("/x", "POST", { quantity: 2, unitCostExclTax: 1234 }), idParams(item._id));
    expect(received.status).toBe(201);
    const receivedBody = await body(received);
    expect([...allKeys(receivedBody)].filter((key) => MONEY_KEYS.includes(key))).toEqual([]);
    expect((await StockMovement.findOne({ materialId: item._id, type: "receipt" }).lean<{ unitCostExclTax: number | null }>())?.unitCostExclTax).toBeNull();

    const listed = await body(await listMaterialsRoute(request("/api/materials")));
    const movements = await body(await movementsRoute(request("/x"), idParams(item._id)));
    for (const payload of [listed, movements, await body(await getMaterialRoute(request("/x"), idParams(item._id)))]) {
      expect([...allKeys(payload)].filter((key) => MONEY_KEYS.includes(key))).toEqual([]);
    }
    // read_only has projectFinancials:view → sees the price.
    as(W.readOnly);
    expect((await body(await getMaterialRoute(request("/x"), idParams(item._id)))).item.purchasePriceExclTax).toBe(7);
  });
});

describe("ledger routes", () => {
  it("movements: newest first, paginated, field staff only see movements without a project or on their projects", async () => {
    const material = await newMaterial();
    await stock(material._id, 10);
    const mine = await makeMaterialRequirement({ companyId: W.A.companyId, projectId: W.projectA, materialId: material._id, requiredQty: 2, createdBy: W.A.admin.id });
    const other = await makeMaterialRequirement({ companyId: W.A.companyId, projectId: W.otherProjectA, materialId: material._id, requiredQty: 2, createdBy: W.A.admin.id });
    await recordMovement({ companyId: W.A.companyId, materialId: material._id, requirementId: mine._id, type: "reservation", quantity: 1, userId: W.A.admin.id });
    await recordMovement({ companyId: W.A.companyId, materialId: material._id, requirementId: other._id, type: "reservation", quantity: 2, userId: W.A.admin.id });

    as(W.A.admin);
    const all = await body(await movementsRoute(request("/x?limit=2"), idParams(material._id)));
    expect(all.pagination).toEqual({ page: 1, limit: 2, total: 3, totalPages: 2 });
    expect(all.items.map((row: { type: string; quantity: number }) => [row.type, row.quantity])).toEqual([["reservation", 2], ["reservation", 1]]);
    expect(all.items[0]).toMatchObject({ performedBy: { _id: W.A.admin.id }, projectId: W.otherProjectA, requirementId: String(other._id) });
    const past = await body(await movementsRoute(request("/x?page=9"), idParams(material._id)));
    expect(past.items).toEqual([]);
    const receipts = await body(await movementsRoute(request("/x?type=receipt"), idParams(material._id)));
    expect(receipts.items).toHaveLength(1);
    expect((await movementsRoute(request("/x?type=teleport"), idParams(material._id))).status).toBe(400);

    as(W.technician);
    const restricted = await body(await movementsRoute(request("/x"), idParams(material._id)));
    expect(restricted.items.map((row: { projectId: string | null }) => row.projectId)).toEqual([W.projectA, null]);
    expect([...allKeys(restricted)].filter((key) => MONEY_KEYS.includes(key))).toEqual([]);
  });

  it("adjust (manage only, reason required) and receive (edit) go through the ledger; caches == replay", async () => {
    const material = await newMaterial();
    as(W.A.admin);
    const received = await receiveRoute(request("/x", "POST", { quantity: 3.25, unitCostExclTax: 4.1, note: "Counter purchase" }), idParams(material._id));
    expect(received.status).toBe(201);
    expect((await body(received)).item).toMatchObject({ material: { stockOnHand: 3.25, available: 3.25 }, movement: { type: "receipt", quantity: 3.25, unitCostExclTax: 4.1, note: "Counter purchase" } });
    const adjusted = await adjustRoute(request("/x", "POST", { quantity: -0.25, reason: "Damaged bag" }), idParams(material._id));
    expect((await body(adjusted)).item).toMatchObject({ material: { stockOnHand: 3 }, movement: { type: "adjustment", quantity: -0.25, note: "Damaged bag" } });
    const negative = await adjustRoute(request("/x", "POST", { quantity: -3.001, reason: "x" }), idParams(material._id));
    expect(negative.status).toBe(409);
    expect((await body(negative)).message).toBe("__i18n__:materials.ledger.negativeOnHand");
    const invalid = await adjustRoute(request("/x", "POST", { quantity: 1.2345, reason: "x" }), idParams(material._id));
    expect(invalid.status).toBe(400);
    expect((await body(invalid)).errors[0].field).toBe("quantity");
    as(W.manager);
    expect((await adjustRoute(request("/x", "POST", { quantity: 1, reason: "x" }), idParams(material._id))).status).toBe(201);
    await overridePermissions(W.A, "manager", "materials", { canView: true, canCreate: true, canEdit: true });
    expect((await adjustRoute(request("/x", "POST", { quantity: 1, reason: "x" }), idParams(material._id))).status).toBe(403);
    expect((await receiveRoute(request("/x", "POST", { quantity: 1 }), idParams(material._id))).status).toBe(201);
    await expectConsistent(material._id);
  });
});

describe("requirements", () => {
  it("material / work item must belong to the company AND the project (400 with the field)", async () => {
    const material = await newMaterial();
    as(W.B.admin);
    const betaMaterial = (await body(await createMaterialRoute(request("/api/materials", "POST", { name: "B", unit: "kg" })))).item;
    const workItemOther = await WorkItem.create({ companyId: W.A.companyId, projectId: W.otherProjectA, order: 1, description: "Other site item", contractQuantity: 2 });
    as(W.A.admin);
    const cases: Array<[Record<string, unknown>, string]> = [
      [{ materialId: betaMaterial._id, requiredQty: 1 }, "materialId"],
      [{ materialId: material._id, requiredQty: 1, workItemId: String(workItemOther._id) }, "workItemId"],
      [{ materialId: material._id, requiredQty: 1.2345 }, "requiredQty"],
      [{ materialId: "nope", requiredQty: 1 }, "materialId"],
    ];
    for (const [payload, field] of cases) {
      const response = await createRequirementRoute(request("/x", "POST", payload), idParams(W.projectA));
      expect(response.status).toBe(400);
      expect((await body(response)).errors.map((error: { field: string }) => error.field)).toContain(field);
    }
    expect((await createRequirementRoute(request("/x", "POST", { materialId: material._id, requiredQty: 1 }), idParams(W.projectB))).status).toBe(404);
    expect(await MaterialRequirement.countDocuments({})).toBe(0);
  });

  it("list is project-scoped and index-served; field staff off the project → 404", async () => {
    const material = await newMaterial();
    await newRequirement(material._id, 2);
    await newRequirement(material._id, 3, W.otherProjectA);
    as(W.A.admin);
    const listed = await body(await listRequirementsRoute(request("/x"), idParams(W.projectA)));
    expect(listed.items).toHaveLength(1);
    expect(listed.items[0]).toMatchObject({ requiredQty: 2, shortage: 2, status: "open", material: { _id: material._id, unit: "kg" } });
    as(W.technician);
    expect((await listRequirementsRoute(request("/x"), idParams(W.projectA))).status).toBe(200);
    expect((await listRequirementsRoute(request("/x"), idParams(W.otherProjectA))).status).toBe(404);
    as(W.outsider);
    expect((await listRequirementsRoute(request("/x"), idParams(W.projectA))).status).toBe(404);
    await expectIndexUsed(MaterialRequirement, { companyId: W.A.companyId, projectId: new mongoose.Types.ObjectId(W.projectA), deletedAt: null });
  });

  it("PATCH: requiredQty never below reserved + consumed; status re-derived; audited", async () => {
    const material = await newMaterial();
    await stock(material._id, 10);
    const requirement = await newRequirement(material._id, 5);
    as(W.A.admin);
    await reserveRoute(request("/x", "POST", { quantity: 4 }), reqParams(W.projectA, requirement._id));
    const below = await patchRequirementRoute(request("/x", "PATCH", { requiredQty: 3.999 }), reqParams(W.projectA, requirement._id));
    expect(below.status).toBe(400);
    expect((await body(below)).errors[0].field).toBe("requiredQty");
    const covered = await patchRequirementRoute(request("/x", "PATCH", { requiredQty: 4, neededBy: "2031-01-15", reservedQty: 0 }), reqParams(W.projectA, requirement._id));
    expect((await body(covered)).item).toMatchObject({ requiredQty: 4, reservedQty: 4, status: "reserved", neededBy: "2031-01-15" });
    expect(await AuditLog.findOne({ entityType: "materialRequirement", entityId: requirement._id, action: "updated", fieldName: null }).lean()).toMatchObject({
      oldValue: { requiredQty: 5, neededBy: null, status: "partially_reserved" },
      newValue: { requiredQty: 4, neededBy: "2031-01-15", status: "reserved" },
    });
  });

  it("DELETE releases the reservation through the ledger (caches == replay); 409 while quantities are on order", async () => {
    const material = await newMaterial();
    await stock(material._id, 10);
    const requirement = await newRequirement(material._id, 6);
    as(W.A.admin);
    await reserveRoute(request("/x", "POST", {}), reqParams(W.projectA, requirement._id));
    const deleted = await deleteRequirementRoute(request("/x", "DELETE"), reqParams(W.projectA, requirement._id));
    expect(deleted.status).toBe(200);
    expect(await MaterialRequirement.findOne({ _id: requirement._id }).lean()).toMatchObject({ status: "cancelled", reservedQty: 0 });
    expect(await Material.findOne({ _id: material._id }).lean()).toMatchObject({ stockOnHand: 10, stockReserved: 0 });
    await expectConsistent(material._id);
    expect((await deleteRequirementRoute(request("/x", "DELETE"), reqParams(W.projectA, requirement._id))).status).toBe(404);

    const onOrder = await makeMaterialRequirement({ companyId: W.A.companyId, projectId: W.projectA, materialId: material._id, requiredQty: 5, orderedQty: 5, status: "ordered", createdBy: W.A.admin.id });
    const refused = await deleteRequirementRoute(request("/x", "DELETE"), reqParams(W.projectA, String(onOrder._id)));
    expect(refused.status).toBe(409);
    expect((await body(refused)).message).toBe("__i18n__:materials.requirementOnOrder");
    // Another project's path → 404 (never touches it).
    expect((await deleteRequirementRoute(request("/x", "DELETE"), reqParams(W.otherProjectA, String(onOrder._id)))).status).toBe(404);
  });

  it("reserve: default = min(available, need); explicit beyond need → 409; nothing available → 409; release > reserved → 409", async () => {
    const material = await newMaterial();
    await stock(material._id, 3);
    const requirement = await newRequirement(material._id, 5);
    as(W.A.admin);
    const first = await reserveRoute(request("/x", "POST", {}), reqParams(W.projectA, requirement._id));
    expect(first.status).toBe(201);
    expect((await body(first)).item).toMatchObject({ requirement: { reservedQty: 3, shortage: 2, status: "partially_reserved" }, material: { stockReserved: 3, available: 0 }, movement: { type: "reservation", quantity: 3 } });
    const empty = await reserveRoute(request("/x", "POST", {}), reqParams(W.projectA, requirement._id));
    expect(empty.status).toBe(409);
    expect((await body(empty)).message).toBe("__i18n__:materials.ledger.insufficientAvailable");
    await stock(material._id, 10);
    const beyond = await reserveRoute(request("/x", "POST", { quantity: 2.001 }), reqParams(W.projectA, requirement._id));
    expect((await body(beyond)).message).toBe("__i18n__:materials.ledger.exceedsRequirement");
    expect((await body(await reserveRoute(request("/x", "POST", {}), reqParams(W.projectA, requirement._id)))).item.requirement).toMatchObject({ reservedQty: 5, status: "reserved" });
    const full = await reserveRoute(request("/x", "POST", {}), reqParams(W.projectA, requirement._id));
    expect((await body(full)).message).toBe("__i18n__:materials.ledger.exceedsRequirement");
    const tooMuch = await releaseRoute(request("/x", "POST", { quantity: 5.5 }), reqParams(W.projectA, requirement._id));
    expect(tooMuch.status).toBe(409);
    expect((await body(tooMuch)).message).toBe("__i18n__:materials.ledger.insufficientReserved");
    expect((await body(await releaseRoute(request("/x", "POST", { quantity: 1.5 }), reqParams(W.projectA, requirement._id)))).item.requirement).toMatchObject({ reservedQty: 3.5 });
    await expectConsistent(material._id);
  });

  it("consume: assigned technician yes (no money in the answer); technician off the project → 404; secretary / read_only → 403", async () => {
    const material = await newMaterial({ purchasePriceExclTax: 3.2 });
    await stock(material._id, 10);
    const requirement = await newRequirement(material._id, 5);
    as(W.A.admin);
    await reserveRoute(request("/x", "POST", {}), reqParams(W.projectA, requirement._id));
    const photo = await makeProjectMedia({ companyId: W.A.companyId, projectId: W.projectA, uploadedBy: W.technician.id });
    const elsewhere = await makeProjectMedia({ companyId: W.A.companyId, projectId: W.otherProjectA, uploadedBy: W.technician.id });

    as(W.technician);
    const wrongPhoto = await consumeRoute(request("/x", "POST", { quantity: 1, mediaId: String(elsewhere._id) }), reqParams(W.projectA, requirement._id));
    expect(wrongPhoto.status).toBe(400);
    expect((await body(wrongPhoto)).errors[0].field).toBe("mediaId");
    const consumed = await consumeRoute(request("/x", "POST", { quantity: 2.5, note: "Ground floor", mediaId: String(photo._id) }), reqParams(W.projectA, requirement._id));
    expect(consumed.status).toBe(201);
    const payload = await body(consumed);
    expect(payload.item).toMatchObject({ requirement: { reservedQty: 2.5, consumedQty: 2.5, status: "reserved" }, movement: { type: "consumption", quantity: 2.5, fromReservedQty: 2.5, mediaId: String(photo._id) } });
    expect([...allKeys(payload)].filter((key) => MONEY_KEYS.includes(key))).toEqual([]);
    expect((await StockMovement.findOne({ type: "consumption" }).lean<{ unitCostExclTax: number }>())?.unitCostExclTax).toBe(3.2);

    for (const user of [W.secretary, W.readOnly]) {
      as(user);
      const response = await consumeRoute(request("/x", "POST", { quantity: 1 }), reqParams(W.projectA, requirement._id));
      expect(response.status).toBe(403);
    }
    as(W.outsider);
    expect((await consumeRoute(request("/x", "POST", { quantity: 1 }), reqParams(W.projectA, requirement._id))).status).toBe(404);
    // The project supervisor (manager) consumes with materials:edit.
    as(W.manager);
    expect((await consumeRoute(request("/x", "POST", { quantity: 1 }), reqParams(W.projectA, requirement._id))).status).toBe(201);
    as(W.B.admin);
    expect((await consumeRoute(request("/x", "POST", { quantity: 1 }), reqParams(W.projectA, requirement._id))).status).toBe(404);
    await expectConsistent(material._id);
  });

  it("from-work-items: contractQuantity × qtyPerUnit per pair, zero pairs skipped, work items never changed, other project's item → 400", async () => {
    const cement = await newMaterial({ name: "Cement" });
    const sand = await newMaterial({ name: "Sand" });
    const wall = await WorkItem.create({ companyId: W.A.companyId, projectId: W.projectA, order: 1, description: "Wall", unit: "m²", contractQuantity: 12.5, unitPriceExcludingTax: 40, contractAmountExcludingTax: 500 });
    const section = await WorkItem.create({ companyId: W.A.companyId, projectId: W.projectA, order: 2, kind: "section", description: "Section", contractQuantity: 0 });
    const foreign = await WorkItem.create({ companyId: W.A.companyId, projectId: W.otherProjectA, order: 1, description: "Other", contractQuantity: 1 });
    const before = await WorkItem.find({ companyId: W.A.companyId }).sort({ _id: 1 }).lean();
    as(W.A.admin);
    const response = await fromWorkItemsRoute(
      request("/x", "POST", { workItemIds: [String(wall._id), String(section._id)], ratios: [{ materialId: cement._id, qtyPerUnit: 0.333 }, { materialId: sand._id, qtyPerUnit: 1.5 }], neededBy: "2031-02-01" }),
      idParams(W.projectA)
    );
    expect(response.status).toBe(201);
    const created = await body(response);
    expect(created.items.map((row: { materialId: string; requiredQty: number; workItemId: string; neededBy: string }) => [row.materialId, row.requiredQty, row.workItemId, row.neededBy])).toEqual([
      [cement._id, 4.163, String(wall._id), "2031-02-01"],
      [sand._id, 18.75, String(wall._id), "2031-02-01"],
    ]);
    expect(created.skipped).toHaveLength(2);
    expect(await WorkItem.find({ companyId: W.A.companyId }).sort({ _id: 1 }).lean()).toEqual(before);
    const refused = await fromWorkItemsRoute(request("/x", "POST", { workItemIds: [String(wall._id), String(foreign._id)], ratios: [{ materialId: cement._id, qtyPerUnit: 1 }] }), idParams(W.projectA));
    expect(refused.status).toBe(400);
    expect((await body(refused)).errors[0].field).toBe("workItemIds.1");
    as(W.B.admin);
    const betaMaterial = (await body(await createMaterialRoute(request("/api/materials", "POST", { name: "B", unit: "kg" })))).item;
    as(W.A.admin);
    const foreignMaterial = await fromWorkItemsRoute(request("/x", "POST", { workItemIds: [String(wall._id)], ratios: [{ materialId: betaMaterial._id, qtyPerUnit: 1 }] }), idParams(W.projectA));
    expect((await body(foreignMaterial)).errors[0].field).toBe("ratios.0.materialId");
  });
});

describe("M05 checklist hook (addMaterialItems)", () => {
  it("a new project/day checklist lists the requirements still to bring on site that day", async () => {
    const today = businessToday(new Date());
    const cement = await makeMaterial({ companyId: W.A.companyId, name: "Cement", unit: "sac" });
    const due = await makeMaterialRequirement({ companyId: W.A.companyId, projectId: W.projectA, materialId: cement._id, requiredQty: 20, consumedQty: 5, createdBy: W.A.admin.id });
    await makeMaterialRequirement({ companyId: W.A.companyId, projectId: W.projectA, materialId: cement._id, requiredQty: 3, neededBy: new Date(`${addDays(today, 5)}T00:00:00.000Z`), createdBy: W.A.admin.id });
    await makeMaterialRequirement({ companyId: W.A.companyId, projectId: W.projectA, materialId: cement._id, requiredQty: 1, consumedQty: 1, status: "consumed", createdBy: W.A.admin.id });
    await makeMaterialRequirement({ companyId: W.A.companyId, projectId: W.otherProjectA, materialId: cement._id, requiredQty: 9, createdBy: W.A.admin.id });
    as(W.manager);
    const response = await createChecklistRoute(request("/x", "POST", { date: today }), idParams(W.projectA));
    expect(response.status).toBe(201);
    const items = (await body(response)).item.items as Array<{ source: string; label: string; category: string; required: boolean }>;
    const materials = items.filter((item) => item.source === "material_requirement");
    expect(materials).toEqual([expect.objectContaining({ label: "Cement – 15 sac", category: "materials", required: true })]);
    const stored = await ProjectChecklist.findOne({ companyId: W.A.companyId, projectId: W.projectA }).lean<{ items: Array<{ source: string; sourceRefId: unknown }> }>();
    expect(stored!.items.filter((item) => item.source === "material_requirement").map((item) => String(item.sourceRefId))).toEqual([String(due._id)]);
  });
});
