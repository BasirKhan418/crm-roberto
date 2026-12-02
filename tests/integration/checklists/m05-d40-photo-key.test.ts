/**
 * M05-D40: a checklist photo storage key is attached once, like absence attachments. Re-sending an item's own key is
 * idempotent; attaching a key already used by another item (same or another checklist of the company) is a 400 on
 * photo.storageKey; the lookup is served by the project_checklist_photo_key index.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import Company from "@/db/models/Company";
import ProjectChecklist from "@/db/models/ProjectChecklist";
import { makeClient, makeProject, makeUser } from "@/tests/setup/factories";
import { expectIndexUsed } from "@/tests/setup/index-usage";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { request, seedTenant, type SessionUser, type Tenant } from "../custom-fields/helpers";

const session: { user: SessionUser | null } = { user: null };
vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

import { POST as createChecklist } from "@/app/api/projects/[id]/checklists/route";
import { PATCH as patchItem } from "@/app/api/checklists/[checklistId]/items/[itemId]/route";

let A: Tenant;
let projectA: string;
const idParams = (id: string) => ({ params: Promise.resolve({ id }) });
const itemParams = (checklistId: string, itemId: string) => ({ params: Promise.resolve({ checklistId, itemId }) });
const keyOf = (name: string) => `companies/${A.companyId}/checklists/2026/12/${name}.jpg`;

async function newChecklist(day: string): Promise<{ _id: string; items: Array<{ itemId: string }> }> {
  const response = await createChecklist(request(`/api/projects/${projectA}/checklists`, "POST", { date: day }), idParams(projectA));
  expect(response.status).toBe(201);
  return (await response.json()).item;
}

const attach = (checklistId: string, itemId: string, storageKey: string) =>
  patchItem(request("x", "PATCH", { photo: { storageKey, fileName: "photo.jpg", mimeType: "image/jpeg" } }), itemParams(checklistId, itemId));

beforeAll(startMongo);
afterAll(stopMongo);
beforeEach(async () => {
  await clearDb();
  A = await seedTenant("Alpha D40");
  await Company.updateOne({ _id: A.companyId }, { $set: { "featureFlags.construction": true } });
  const manager = await makeUser({ companyId: A.companyId, role: "manager" as never, locale: "en" });
  session.user = { id: String(manager._id), name: manager.name as string, email: manager.email as string, role: "manager", companyId: String(A.companyId) };
  const client = await makeClient({ userId: A.admin.id, companyId: A.companyId });
  projectA = String((await makeProject({ companyId: A.companyId, createdBy: A.admin.id, clientId: client._id, number: "PRJ-D40", name: "Photo site", status: "in_progress" }))._id);
});

describe("checklist photo key reuse (M05-D40)", () => {
  it("re-sending the item's own key is idempotent (200)", async () => {
    const checklist = await newChecklist("2026-12-07");
    const itemId = checklist.items[0].itemId;
    expect((await attach(checklist._id, itemId, keyOf("own"))).status).toBe(200);
    expect((await attach(checklist._id, itemId, keyOf("own"))).status).toBe(200);
  });

  it("a key attached to another item of the same checklist is refused with the field path", async () => {
    const checklist = await newChecklist("2026-12-07");
    expect((await attach(checklist._id, checklist.items[0].itemId, keyOf("shared"))).status).toBe(200);
    const response = await attach(checklist._id, checklist.items[1].itemId, keyOf("shared"));
    expect(response.status).toBe(400);
    const body = await response.json();
    expect(JSON.stringify(body)).toContain("photo.storageKey");
    expect(JSON.stringify(body)).not.toContain(keyOf("shared"));
    const stored = await ProjectChecklist.findOne({ _id: checklist._id }).lean();
    expect(stored?.items.find((item: { itemId: string }) => item.itemId === checklist.items[1].itemId)?.photo ?? null).toBeNull();
  });

  it("a key attached on another day's checklist is refused; a fresh key is accepted", async () => {
    const first = await newChecklist("2026-12-07");
    const second = await newChecklist("2026-12-08");
    expect((await attach(first._id, first.items[0].itemId, keyOf("day1"))).status).toBe(200);
    expect((await attach(second._id, second.items[0].itemId, keyOf("day1"))).status).toBe(400);
    expect((await attach(second._id, second.items[0].itemId, keyOf("day2"))).status).toBe(200);
  });

  it("the reuse lookup is served by an index (no COLLSCAN)", async () => {
    await expectIndexUsed(ProjectChecklist, { companyId: A.companyId, "items.photo.storageKey": keyOf("x") });
  });
});
