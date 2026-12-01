/**
 * M02/B2: custom field definitions repository + routes against the in-memory MongoDB.
 */
import mongoose from "mongoose";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import AuditLog from "@/db/models/AuditLog";
import Client from "@/db/models/Client";
import CustomFieldDefinition from "@/db/models/CustomFieldDefinition";
import {
  archiveDefinition,
  createDefinition,
  listDefinitions,
  reorderDefinitions,
  restoreDefinition,
  updateDefinition,
} from "@/db/repository/custom-field";
import { MAX_ACTIVE_CUSTOM_FIELDS_PER_ENTITY } from "@/lib/custom-fields/constants";
import { makeClient, makeCompany, makeCustomFieldDefinition, makeUser } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";
import { createCustomFieldSchema, type CreateCustomFieldInput } from "@/validators/custom-field.schema";

type SessionUser = { id: string; name: string; email: string; role: string; companyId: string | null };
const session: { user: SessionUser | null } = { user: null };

vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () =>
    session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" };
  return { default: getMe, useMe: getMe };
});

type Tenant = { companyId: mongoose.Types.ObjectId; admin: SessionUser; secretary: SessionUser; standard: SessionUser };

async function seedTenant(name: string, featureFlags?: Record<string, boolean>): Promise<Tenant> {
  const company = await makeCompany({ name, ...(featureFlags ? { featureFlags } : {}) });
  const companyId = company._id as mongoose.Types.ObjectId;
  const as = async (role: "administrator" | "secretary" | "standard_user"): Promise<SessionUser> => {
    const user = await makeUser({ companyId, role });
    return { id: String(user._id), name: user.name as string, email: user.email as string, role, companyId: String(companyId) };
  };
  return { companyId, admin: await as("administrator"), secretary: await as("secretary"), standard: await as("standard_user") };
}

const surface = (): CreateCustomFieldInput =>
  createCustomFieldSchema.parse({
    entity: "client",
    key: "surface",
    label: { en: "Surface", fr: "Surface" },
    type: "amount_unit",
    unit: "m²",
  });

const segment = (key = "segment"): CreateCustomFieldInput =>
  createCustomFieldSchema.parse({
    entity: "client",
    key,
    label: { en: "Segment", fr: "Segment" },
    type: "list",
    options: [
      { value: "private", label: { en: "Private", fr: "Particulier" } },
      { value: "pro", label: { en: "Professional", fr: "Professionnel" } },
    ],
    filterable: true,
  });

function jsonRequest(url: string, method: string, body?: unknown) {
  return new NextRequest(new URL(url, "http://localhost"), {
    method,
    ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { "content-type": "application/json" } }),
  });
}

let A: Tenant;
let B: Tenant;

beforeAll(async () => {
  await startMongo();
});

afterAll(async () => {
  await stopMongo();
});

beforeEach(async () => {
  await clearDb();
  await CustomFieldDefinition.init();
  A = await seedTenant("Alpha");
  B = await seedTenant("Beta");
  session.user = null;
});

describe("custom field definitions repository", () => {
  it("creates, lists in order and writes an audit entry", async () => {
    const first = await createDefinition({ companyId: A.companyId, userId: A.admin.id, payload: segment() });
    const second = await createDefinition({ companyId: A.companyId, userId: A.admin.id, payload: surface() });
    expect(first.success && second.success).toBe(true);
    const items = await listDefinitions({ companyId: A.companyId, entity: "client" });
    expect(items.map((item) => [item.key, item.order])).toEqual([
      ["segment", 0],
      ["surface", 1],
    ]);
    const audits = await AuditLog.find({ companyId: A.companyId, entityType: "customField", action: "created" }).lean();
    expect(audits).toHaveLength(2);
  });

  it("returns 409 on a duplicate key in the same company and entity", async () => {
    await createDefinition({ companyId: A.companyId, userId: A.admin.id, payload: segment() });
    const duplicate = await createDefinition({ companyId: A.companyId, userId: A.admin.id, payload: segment() });
    expect(duplicate).toMatchObject({ success: false, status: 409 });
  });

  it("allows the same key in another company", async () => {
    await createDefinition({ companyId: A.companyId, userId: A.admin.id, payload: segment() });
    const other = await createDefinition({ companyId: B.companyId, userId: B.admin.id, payload: segment() });
    expect(other.success).toBe(true);
  });

  it(`enforces at most ${MAX_ACTIVE_CUSTOM_FIELDS_PER_ENTITY} active definitions per entity`, async () => {
    for (let i = 0; i < MAX_ACTIVE_CUSTOM_FIELDS_PER_ENTITY; i += 1) {
      await makeCustomFieldDefinition({ companyId: A.companyId, createdBy: A.admin.id, entity: "client", key: `field_${i}`, type: "text", order: i });
    }
    const over = await createDefinition({ companyId: A.companyId, userId: A.admin.id, payload: segment() });
    expect(over).toMatchObject({ success: false, status: 409 });
    // Another entity is not affected.
    const supplierField = await createDefinition({ companyId: A.companyId, userId: A.admin.id, payload: { ...segment(), entity: "supplier" } });
    expect(supplierField.success).toBe(true);
    // Archiving one frees a slot; restoring it while full is refused.
    const firstId = String((await CustomFieldDefinition.findOne({ companyId: A.companyId, key: "field_0" }).lean<{ _id: unknown }>())?._id);
    await archiveDefinition({ companyId: A.companyId, id: firstId, userId: A.admin.id });
    expect((await createDefinition({ companyId: A.companyId, userId: A.admin.id, payload: segment() })).success).toBe(true);
    expect(await restoreDefinition({ companyId: A.companyId, id: firstId, userId: A.admin.id })).toMatchObject({ success: false, status: 409 });
  });

  it("updates labels and flags, keeps key/type, and audits the diff", async () => {
    const created = await createDefinition({ companyId: A.companyId, userId: A.admin.id, payload: segment() });
    if (!created.success) throw new Error("create failed");
    const result = await updateDefinition({
      companyId: A.companyId,
      id: String(created.data._id),
      userId: A.admin.id,
      payload: { label: { en: "Customer type", fr: "Type de client" }, showInList: true },
    });
    expect(result.success).toBe(true);
    const stored = await CustomFieldDefinition.findOne({ _id: created.data._id }).lean<{ key: string; type: string; label: { en: string }; showInList: boolean }>();
    expect(stored).toMatchObject({ key: "segment", type: "list", label: { en: "Customer type" }, showInList: true });
    const diffs = await AuditLog.find({ companyId: A.companyId, entityType: "customField", action: "updated" }).lean<Array<{ fieldName: string }>>();
    expect(diffs.map((diff) => diff.fieldName).sort()).toEqual(["label", "showInList"]);
  });

  it("refuses to remove a list option that a record uses, allows archiving it", async () => {
    const created = await createDefinition({ companyId: A.companyId, userId: A.admin.id, payload: segment() });
    if (!created.success) throw new Error("create failed");
    const client = await makeClient({ userId: A.admin.id, companyId: A.companyId });
    await Client.collection.updateOne({ _id: client._id }, { $set: { customFields: { segment: "pro" } } });

    const remove = await updateDefinition({
      companyId: A.companyId,
      id: String(created.data._id),
      userId: A.admin.id,
      payload: { options: [{ value: "private", label: { en: "Private", fr: "Particulier" }, archived: false }] },
    });
    expect(remove).toMatchObject({ success: false, status: 409 });

    const archive = await updateDefinition({
      companyId: A.companyId,
      id: String(created.data._id),
      userId: A.admin.id,
      payload: {
        options: [
          { value: "private", label: { en: "Private", fr: "Particulier" }, archived: false },
          { value: "pro", label: { en: "Professional", fr: "Professionnel" }, archived: true },
        ],
      },
    });
    expect(archive.success).toBe(true);
  });

  it("refuses an update that breaks a rule on the merged definition", async () => {
    const created = await createDefinition({ companyId: A.companyId, userId: A.admin.id, payload: surface() });
    if (!created.success) throw new Error("create failed");
    const result = await updateDefinition({ companyId: A.companyId, id: String(created.data._id), userId: A.admin.id, payload: { unit: null } });
    expect(result).toMatchObject({ success: false, status: 400, field: "unit" });
  });

  it("archives and restores (never deletes) with audit entries", async () => {
    const created = await createDefinition({ companyId: A.companyId, userId: A.admin.id, payload: segment() });
    if (!created.success) throw new Error("create failed");
    const id = String(created.data._id);
    expect((await archiveDefinition({ companyId: A.companyId, id, userId: A.admin.id })).success).toBe(true);
    expect(await listDefinitions({ companyId: A.companyId, entity: "client" })).toHaveLength(0);
    expect(await listDefinitions({ companyId: A.companyId, entity: "client", includeArchived: true })).toHaveLength(1);
    expect((await restoreDefinition({ companyId: A.companyId, id, userId: A.admin.id })).success).toBe(true);
    expect(await listDefinitions({ companyId: A.companyId, entity: "client" })).toHaveLength(1);
    const actions = (await AuditLog.find({ companyId: A.companyId, entityType: "customField" }).lean<Array<{ action: string }>>()).map((a) => a.action);
    expect(actions).toEqual(expect.arrayContaining(["archived", "restored"]));
    expect(await CustomFieldDefinition.countDocuments({})).toBe(1);
  });

  it("reorders, and rejects foreign or other-entity ids with 400", async () => {
    const a1 = await createDefinition({ companyId: A.companyId, userId: A.admin.id, payload: segment("a_one") });
    const a2 = await createDefinition({ companyId: A.companyId, userId: A.admin.id, payload: segment("a_two") });
    const aSupplier = await createDefinition({ companyId: A.companyId, userId: A.admin.id, payload: { ...segment("a_sup"), entity: "supplier" } });
    const b1 = await createDefinition({ companyId: B.companyId, userId: B.admin.id, payload: segment("b_one") });
    if (!a1.success || !a2.success || !aSupplier.success || !b1.success) throw new Error("create failed");

    const ok = await reorderDefinitions({ companyId: A.companyId, entity: "client", orderedIds: [String(a2.data._id), String(a1.data._id)], userId: A.admin.id });
    expect(ok.success).toBe(true);
    expect((await listDefinitions({ companyId: A.companyId, entity: "client" })).map((d) => d.key)).toEqual(["a_two", "a_one"]);

    const foreign = await reorderDefinitions({ companyId: A.companyId, entity: "client", orderedIds: [String(a1.data._id), String(b1.data._id)], userId: A.admin.id });
    expect(foreign).toMatchObject({ success: false, status: 400 });
    const wrongEntity = await reorderDefinitions({ companyId: A.companyId, entity: "client", orderedIds: [String(a1.data._id), String(aSupplier.data._id)], userId: A.admin.id });
    expect(wrongEntity).toMatchObject({ success: false, status: 400 });
    const duplicates = await reorderDefinitions({ companyId: A.companyId, entity: "client", orderedIds: [String(a1.data._id), String(a1.data._id)], userId: A.admin.id });
    expect(duplicates).toMatchObject({ success: false, status: 400 });
    // B's definition was never touched.
    expect((await CustomFieldDefinition.findOne({ _id: b1.data._id }).lean<{ order: number }>())?.order).toBe(0);
  });

  it("isolates companies: updates/archives of another company's id are 404", async () => {
    const b1 = await createDefinition({ companyId: B.companyId, userId: B.admin.id, payload: segment() });
    if (!b1.success) throw new Error("create failed");
    const id = String(b1.data._id);
    expect(await updateDefinition({ companyId: A.companyId, id, userId: A.admin.id, payload: { showInList: true } })).toMatchObject({ status: 404 });
    expect(await archiveDefinition({ companyId: A.companyId, id, userId: A.admin.id })).toMatchObject({ status: 404 });
    expect(await restoreDefinition({ companyId: A.companyId, id, userId: A.admin.id })).toMatchObject({ status: 404 });
    expect(await listDefinitions({ companyId: A.companyId })).toHaveLength(0);
  });
});

describe("custom field routes", () => {
  it("GET: secretary (clients:view) may read client definitions but not all definitions", async () => {
    const { GET } = await import("@/app/api/custom-fields/route");
    await createDefinition({ companyId: A.companyId, userId: A.admin.id, payload: segment() });
    session.user = A.secretary;
    const ok = await GET(jsonRequest("/api/custom-fields?entity=client", "GET"));
    expect(ok.status).toBe(200);
    expect((await ok.json()).items).toHaveLength(1);
    expect((await GET(jsonRequest("/api/custom-fields", "GET"))).status).toBe(403);
  });

  it("POST: standard_user → 403, admin → 201, companyId in body ignored", async () => {
    const { POST } = await import("@/app/api/custom-fields/route");
    session.user = A.standard;
    expect((await POST(jsonRequest("/api/custom-fields", "POST", segment()))).status).toBe(403);
    session.user = A.admin;
    const created = await POST(jsonRequest("/api/custom-fields", "POST", { ...segment(), companyId: String(B.companyId) }));
    expect(created.status).toBe(201);
    const body = await created.json();
    expect(body.item.companyId).toBe(String(A.companyId));
  });

  it("POST: invalid body → 400 with the field path", async () => {
    const { POST } = await import("@/app/api/custom-fields/route");
    session.user = A.admin;
    const response = await POST(jsonRequest("/api/custom-fields", "POST", { ...segment(), options: [] }));
    expect(response.status).toBe(400);
    expect((await response.json()).errors[0].field).toBe("options");
  });

  it("feature disabled → 403", async () => {
    const C = await seedTenant("Gamma", { customFields: false });
    const { GET } = await import("@/app/api/custom-fields/route");
    session.user = C.admin;
    const response = await GET(jsonRequest("/api/custom-fields?entity=client", "GET"));
    expect(response.status).toBe(403);
    expect((await response.json()).message).toBe("Feature disabled");
  });

  it("PATCH ignores key/type/entity changes and companyId", async () => {
    const created = await createDefinition({ companyId: A.companyId, userId: A.admin.id, payload: segment() });
    if (!created.success) throw new Error("create failed");
    const { PATCH } = await import("@/app/api/custom-fields/[id]/route");
    session.user = A.admin;
    const response = await PATCH(
      jsonRequest(`/api/custom-fields/${created.data._id}`, "PATCH", { key: "hacked", type: "text", entity: "invoice", companyId: String(B.companyId), showInList: true }),
      { params: Promise.resolve({ id: String(created.data._id) }) }
    );
    expect(response.status).toBe(200);
    const stored = await CustomFieldDefinition.findOne({ _id: created.data._id }).lean<{ key: string; type: string; entity: string; companyId: unknown }>();
    expect(stored).toMatchObject({ key: "segment", type: "list", entity: "client" });
    expect(String(stored?.companyId)).toBe(String(A.companyId));
  });
});
