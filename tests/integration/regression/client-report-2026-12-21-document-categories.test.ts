/**
 * Client spec 21 Dec 2026 §3.7 (CH7) through the real routes:
 *  - two separate areas: company documents (no project) and site documents, each with its default categories (TVA,
 *    Comptabilité… / Appel d'offres & plans, Fiches techniques, Avenants, PV…);
 *  - « + Nouvelle catégorie » (e.g. TVA did not exist for a company that deleted it), sub-category « TVA › Déclarations
 *    2026 », rename, delete (documents go to « Autres », sub-categories first);
 *  - a category picked at the upload; clicking a tab shows only its documents (parent tab includes the sub-category);
 *    « Autres »; search and sort;
 *  - legacy documents (no categoryId) are shown in the matching default (plan → Appel d'offres & plans…);
 *  - a category of the other area is refused; another company's category is refused.
 */
import { mkdtemp, rm } from "fs/promises";
import os from "os";
import path from "path";

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import DocumentModel from "@/db/models/Document";
import { GET as listCategoriesRoute, POST as createCategoryRoute } from "@/app/api/document-categories/route";
import { DELETE as deleteCategoryRoute, PATCH as renameCategoryRoute } from "@/app/api/document-categories/[id]/route";
import { GET as listRoute, POST as createRoute } from "@/app/api/documents/route";
import { PATCH as patchRoute } from "@/app/api/documents/[id]/route";
import { getStorageDriver } from "@/lib/storage/driver";
import { buildCompanyStorageKey } from "@/lib/storage/keys";
import { makeClient, makeProject } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { params, request, seedTenant, type SessionUser, type Tenant } from "../custom-fields/helpers";
import { sessionFor } from "../materials/helpers";

const session: { user: SessionUser | null } = { user: null };
vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

let A: Tenant;
let B: Tenant;
let project = "";
let storageDir = "";
const originalStorageDir = process.env.LOCAL_STORAGE_DIR;

type Category = { _id: string; label: string; systemKey: string | null; parentId: string | null; documentCount: number };
async function body(response: Response) {
  return (await response.json()) as Record<string, unknown> & { items?: Array<Record<string, unknown>>; item?: Record<string, unknown> };
}
async function categories(scope: "company" | "project", projectId?: string) {
  const response = await listCategoriesRoute(request(`http://localhost/api/document-categories?scope=${scope}${projectId ? `&projectId=${projectId}` : ""}`));
  expect(response.status).toBe(200);
  return (await body(response)) as unknown as { items: Category[]; uncategorised: number; total: number };
}
async function upload(name: string, extra: Record<string, unknown> = {}) {
  const key = buildCompanyStorageKey({ companyId: A.companyId, area: "documents", fileName: `${name}.pdf` });
  await getStorageDriver().putObject({ key, body: Buffer.from(`%PDF-1.4\n% ${name}\n%%EOF\n`), contentType: "application/pdf" });
  const response = await createRoute(request("http://localhost/api/documents", "POST", { storageKey: key, name, fileName: `${name}.pdf`, mimeType: "application/pdf", ...extra }));
  return { status: response.status, json: await body(response) };
}
async function list(query: string) {
  const response = await listRoute(request(`http://localhost/api/documents?${query}`));
  expect(response.status).toBe(200);
  return ((await body(response)).items ?? []) as Array<{ _id: string; name: string; categoryId: string | null }>;
}
const names = (rows: Array<{ name: string }>) => rows.map((row) => row.name);

beforeAll(async () => {
  storageDir = await mkdtemp(path.join(os.tmpdir(), "roby-doccat-"));
  process.env.LOCAL_STORAGE_DIR = storageDir;
  await startMongo();
});
afterAll(async () => {
  await stopMongo();
  if (originalStorageDir === undefined) delete process.env.LOCAL_STORAGE_DIR;
  else process.env.LOCAL_STORAGE_DIR = originalStorageDir;
  await rm(storageDir, { recursive: true, force: true });
});
beforeEach(async () => {
  await clearDb();
  A = await seedTenant("Alpha Cat");
  B = await seedTenant("Beta Cat");
  const client = await makeClient({ userId: A.admin.id, companyId: A.companyId, fullName: "Cat Client" });
  project = String((await makeProject({ companyId: A.companyId, createdBy: A.admin.id, clientId: client._id, number: "PRJ-C-1", name: "Toiture" }))._id);
  session.user = A.admin;
});

describe("CH7 — document categories", () => {
  it("two areas with their default categories, in French for a French user", async () => {
    session.user = { ...A.admin, locale: "fr" } as SessionUser;
    const company = await categories("company");
    expect(company.items.map((row) => row.label)).toEqual(["TVA", "Comptabilité", "Banque", "Contrats", "Rapports", "Assurances", "Personnel", "Administratif"]);
    const site = await categories("project");
    expect(site.items.map((row) => row.label)).toEqual(["Appel d’offres & plans", "Fiches techniques", "Avenants", "PV", "Photos", "Garanties", "Administratif"]);
    // Seeded once: listing again does not duplicate.
    expect((await categories("company")).items).toHaveLength(8);
  });

  it("new category + sub-category, upload into it, tab filters, « Autres », rename, delete → « Autres »", async () => {
    const vat = (await categories("company")).items.find((row) => row.systemKey === "vat")!;
    // Delete the default « TVA » then create it again by hand (what the client could not do before).
    expect((await deleteCategoryRoute(request("http://localhost/x", "DELETE"), params(vat._id))).status).toBe(200);
    const created = await createCategoryRoute(request("http://localhost/x", "POST", { scope: "company", name: "TVA" }));
    expect(created.status).toBe(201);
    const tva = (await body(created)).item as unknown as Category;
    const sub = await createCategoryRoute(request("http://localhost/x", "POST", { scope: "company", name: "Déclarations 2026", parentId: tva._id }));
    expect(sub.status).toBe(201);
    const declarations = (await body(sub)).item as unknown as Category;
    expect(declarations.parentId).toBe(tva._id);
    // No third level, no duplicate name among siblings.
    expect((await createCategoryRoute(request("http://localhost/x", "POST", { scope: "company", name: "Q1", parentId: declarations._id }))).status).toBe(400);
    expect((await createCategoryRoute(request("http://localhost/x", "POST", { scope: "company", name: "tva" }))).status).toBe(409);

    expect((await upload("Déclaration T1", { categoryId: declarations._id })).status).toBe(201);
    expect((await upload("Courrier AED", { categoryId: tva._id })).status).toBe(201);
    expect((await upload("Divers")).status).toBe(201);
    expect((await upload("Plan toiture", { projectId: project })).status).toBe(201);

    // Company area only: never the site document.
    expect(names(await list("area=company&sort=name"))).toEqual(["Courrier AED", "Déclaration T1", "Divers"]);
    // Parent tab = its documents + its sub-category's; sub-category tab = only its own.
    expect(names(await list(`area=company&categoryId=${tva._id}&sort=name`))).toEqual(["Courrier AED", "Déclaration T1"]);
    expect(names(await list(`area=company&categoryId=${declarations._id}`))).toEqual(["Déclaration T1"]);
    expect(names(await list("area=company&categoryId=none"))).toEqual(["Divers"]);
    expect(names(await list(`area=company&search=aed`))).toEqual(["Courrier AED"]);
    const counts = await categories("company");
    expect(counts.total).toBe(3);
    expect(counts.uncategorised).toBe(1);
    expect(counts.items.find((row) => row._id === declarations._id)?.documentCount).toBe(1);

    // Rename; a parent with sub-categories cannot be deleted; deleting moves documents to « Autres ».
    expect((await renameCategoryRoute(request("http://localhost/x", "PATCH", { name: "Déclarations TVA 2026" }), params(declarations._id))).status).toBe(200);
    expect((await deleteCategoryRoute(request("http://localhost/x", "DELETE"), params(tva._id))).status).toBe(409);
    const removed = await deleteCategoryRoute(request("http://localhost/x", "DELETE"), params(declarations._id));
    expect(removed.status).toBe(200);
    expect((await body(removed)).moved).toBe(1);
    expect(names(await list("area=company&categoryId=none&sort=name"))).toEqual(["Déclaration T1", "Divers"]);
  });

  it("legacy documents appear in the matching default; a category of the other area / company is refused", async () => {
    const site = await categories("project", project);
    const tender = site.items.find((row) => row.systemKey === "tender_plans")!;
    const photos = site.items.find((row) => row.systemKey === "photos")!;
    // A plan uploaded before categories existed (legacy category only).
    await DocumentModel.create({ companyId: A.companyId, name: "Ancien plan", category: "plan", projectId: project, versions: [], createdBy: A.admin.id });
    await DocumentModel.create({ companyId: A.companyId, name: "Ancien divers", category: "other", projectId: project, versions: [], createdBy: A.admin.id });
    const inTender = await list(`area=project&projectId=${project}&categoryId=${tender._id}`);
    expect(names(inTender)).toEqual(["Ancien plan"]);
    expect(inTender[0].categoryId).toBe(tender._id);
    expect(names(await list(`area=project&projectId=${project}&categoryId=none`))).toEqual(["Ancien divers"]);
    expect((await categories("project", project)).items.find((row) => row._id === tender._id)?.documentCount).toBe(1);

    // Site category on a company document → 400; another company's category → 400.
    const company = await categories("company");
    expect((await upload("Mauvais espace", { categoryId: photos._id })).status).toBe(400);
    expect((await upload("Bon espace", { projectId: project, categoryId: photos._id })).status).toBe(201);
    session.user = B.admin;
    expect((await upload("Autre société", { categoryId: company.items[0]._id })).status).toBe(400);
    expect((await renameCategoryRoute(request("http://localhost/x", "PATCH", { name: "X" }), params(company.items[0]._id))).status).toBe(404);

    // Moving a document from a site to the company drops its site category.
    session.user = A.admin;
    const moved = (await list(`area=project&projectId=${project}&categoryId=${photos._id}`))[0];
    const patched = await patchRoute(request("http://localhost/x", "PATCH", { projectId: null }), params(moved._id));
    expect(patched.status).toBe(200);
    expect((await body(patched)).item?.categoryId).toBeNull();
  });

  it("read-only users cannot create categories", async () => {
    session.user = await sessionFor(A, "read_only");
    expect((await createCategoryRoute(request("http://localhost/x", "POST", { scope: "company", name: "Banque 2" }))).status).toBe(403);
  });
});
