/**
 * Client spec 21 Dec 2026 §3.6 (CH6) through the real routes:
 *  - vehicle record: plate, model, MOT (CT) and insurance dates (deadlines, reminded by the fleet pass);
 *  - assignment to an employee (the card shows the name + phone) OR to a site; assigning again closes the previous one;
 *    « Terminer l'affectation »; history newest first;
 *  - refusals: unknown employee / site of another company, same assignment twice, read-only users;
 *  - a vehicle assigned to a site is listed in that site's sheet (equipment to take).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import User from "@/db/models/User";
import WorkshopResource from "@/db/models/WorkshopResource";
import { loadSiteSheet } from "@/lib/site-sheets/data";
import { makeClient, makeProject } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { params, request, seedTenant, type SessionUser, type Tenant } from "../custom-fields/helpers";
import { sessionFor } from "../materials/helpers";

const session: { user: SessionUser | null } = { user: null };
vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

import { GET as listRoute } from "@/app/api/fleet/route";
import { GET as itemRoute } from "@/app/api/fleet/[id]/route";
import { GET as historyRoute, POST as assignRoute } from "@/app/api/fleet/[id]/assignments/route";
import { PATCH as patchResourceRoute } from "@/app/api/workshop/resources/[id]/route";

let A: Tenant;
let B: Tenant;
let van = "";
let project = "";
let bProject = "";

const assign = (body: Record<string, unknown>) => assignRoute(request("http://localhost/x", "POST", body), params(van));
async function json(response: Response) {
  return (await response.json()) as Record<string, unknown> & { items?: Array<Record<string, unknown>>; item?: Record<string, unknown> };
}

beforeAll(startMongo);
afterAll(stopMongo);
beforeEach(async () => {
  await clearDb();
  A = await seedTenant("Alpha Fleet");
  B = await seedTenant("Beta Fleet");
  await User.updateOne({ _id: A.technician.id }, { $set: { phone: "+352 621 555 444" } });
  const client = await makeClient({ userId: A.admin.id, companyId: A.companyId, fullName: "Fleet Client" });
  project = String((await makeProject({ companyId: A.companyId, createdBy: A.admin.id, clientId: client._id, number: "PRJ-F-1", name: "Toiture école", status: "in_progress" }))._id);
  const bClient = await makeClient({ userId: B.admin.id, companyId: B.companyId, fullName: "B" });
  bProject = String((await makeProject({ companyId: B.companyId, createdBy: B.admin.id, clientId: bClient._id, number: "PRJ-B-9" }))._id);
  van = String((await WorkshopResource.create({ companyId: A.companyId, name: "Camionnette 2", kind: "company_vehicle", createdBy: A.admin.id }))._id);
  session.user = A.admin;
});

describe("CH6 — vehicles", () => {
  it("plate, model, MOT and insurance dates on the record", async () => {
    const response = await patchResourceRoute(
      request("http://localhost/x", "PATCH", {
        reference: "AB 1234",
        brand: "Renault",
        model: "Master",
        deadlines: [
          { kind: "inspection", dueDate: "2027-03-15", leadDays: 30, intervalMonths: 12 },
          { kind: "insurance", dueDate: "2027-01-01", leadDays: 30, intervalMonths: 12 },
        ],
      }),
      params(van)
    );
    expect(response.status).toBe(200);
    const detail = await json(await itemRoute(request("http://localhost/x"), params(van)));
    const item = detail.item as { reference: string; model: string; deadlines: Array<{ kind: string; dueDate: string }> };
    expect(item).toMatchObject({ reference: "AB 1234", model: "Master" });
    // Listed by due date (the next deadline first), as on the card.
    expect(item.deadlines.map((row) => [row.kind, row.dueDate.slice(0, 10)])).toEqual([
      ["insurance", "2027-01-01"],
      ["inspection", "2027-03-15"],
    ]);
  });

  it("employee (phone shown) → site → end; history newest first", async () => {
    const toUser = await assign({ target: "user", userId: A.technician.id, note: "Équipe toiture" });
    expect(toUser.status).toBe(200);
    let list = await json(await listRoute(request("http://localhost/api/fleet")));
    let card = (list.items ?? []).find((row) => row._id === van) as { assignment: { target: string; user: { name: string; phone: string } } };
    expect(card.assignment).toMatchObject({ target: "user", user: { phone: "+352 621 555 444" } });

    // Same again → 409; a site of another company → 400.
    expect((await assign({ target: "user", userId: A.technician.id })).status).toBe(409);
    expect((await assign({ target: "project", projectId: bProject })).status).toBe(400);

    const toSite = await assign({ target: "project", projectId: project });
    expect(toSite.status).toBe(200);
    list = await json(await listRoute(request("http://localhost/api/fleet")));
    card = (list.items ?? []).find((row) => row._id === van) as typeof card;
    expect(card.assignment).toMatchObject({ target: "project", project: { label: "PRJ-F-1 · Toiture école" } });
    // The site sheet lists the van in the equipment to take.
    const sheet = await loadSiteSheet(A.companyId, project, "fr");
    expect(sheet?.equipment.some((row) => row.startsWith("Camionnette 2"))).toBe(true);

    expect((await assign({ target: "none" })).status).toBe(200);
    expect((await assign({ target: "none" })).status).toBe(409);
    const history = (await json(await historyRoute(request("http://localhost/x"), params(van)))).items as Array<{ target: string; to: string | null; note: string | null }>;
    expect(history.map((row) => row.target)).toEqual(["project", "user"]);
    expect(history.every((row) => row.to !== null)).toBe(true);
    expect(history[1].note).toBe("Équipe toiture");
  });

  it("read-only users and other companies cannot assign", async () => {
    session.user = await sessionFor(A, "read_only");
    expect((await assign({ target: "project", projectId: project })).status).toBe(403);
    session.user = B.admin;
    expect((await assign({ target: "project", projectId: bProject })).status).toBe(404);
    // Another company's vehicle does not exist for them.
    expect((await historyRoute(request("http://localhost/x"), params(van))).status).toBe(404);
  });
});
