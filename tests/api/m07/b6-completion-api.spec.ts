/**
 * M07/B6 (T3): completion-report API contract (01-TESTING-STRATEGY §4.3) on projects this spec creates on Alpha
 * (never the seeded projects): 401 without a session, 403 by role / feature off on Beta, 400 validation, 404 unknown
 * report or unreachable project (technician not on the team), 409 transitions and immutability (report + archived
 * documents), happy path with strict Zod schemas: create → patch → sign on site → signed PDF (302) → new version →
 * resolve a reservation. Money keys are absent for the technician (no projectFinancials:view).
 */
import { expect, test, type APIRequestContext } from "@playwright/test";
import { z } from "zod";

import { SIGNATURE_DATA_URL } from "../../fixtures/signatures/signature";
import { alpha, as, beta, expectStatus, expectValidationError, send, UNKNOWN_ID, type Role } from "../helpers";
import { removeOwnProject } from "./m07-cleanup";

test.describe.configure({ mode: "serial" });

const id = z.string().regex(/^[a-f\d]{24}$/);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const isoOrNull = z.string().nullable();
const reportSchema = z
  .object({
    _id: id,
    projectId: id,
    clientId: id,
    version: z.number().int().min(1),
    supersedesId: id.nullable(),
    status: z.enum(["draft", "sent", "signed", "refused", "superseded"]),
    completionDate: day,
    summary: z.string().nullable(),
    workSnapshot: z.array(
      z
        .object({
          workItemId: id,
          number: z.string().nullable(),
          description: z.string(),
          unit: z.string().nullable(),
          contractQuantity: z.number(),
          completedQuantity: z.number(),
          completedPercent: z.number(),
          contractAmountExclTax: z.number().nullable().optional(),
        })
        .strict()
    ),
    amendmentSnapshot: z.array(z.object({ amendmentId: id, number: z.string().nullable(), title: z.string(), netExclTax: z.number().optional() }).strict()),
    mediaIds: z.array(id),
    reservations: z.array(
      z.object({ _id: id, description: z.string(), mediaIds: z.array(id), dueDate: day.nullable(), addedBy: z.enum(["company", "customer"]), resolvedAt: isoOrNull, resolvedBy: id.nullable() }).strict()
    ),
    customerComments: z.string().nullable(),
    signature: z
      .object({
        method: z.enum(["onsite", "remote"]).nullable(),
        signerName: z.string().nullable(),
        signerEmail: z.string().nullable(),
        signedAt: isoOrNull,
        ip: z.string().nullable(),
        userAgent: z.string().nullable(),
        geo: z.object({ lat: z.number(), lng: z.number() }).nullable(),
        tokenExpiresAt: isoOrNull,
        refusalReason: z.string().nullable(),
      })
      .strict(),
    sentAt: isoOrNull,
    sentTo: z.array(z.string()),
    pdfSha256: z.string().regex(/^[a-f\d]{64}$/).nullable(),
    pdfUrl: z.string().nullable(),
    archivedDocumentIds: z.object({ project: id.nullable(), client: id.nullable() }).strict(),
    // Garage sector (§14): final mileage, test drive and recommendations; null elsewhere.
    garage: z.object({ finalMileageKm: z.number().nullable(), testDrive: z.boolean().nullable(), testDriveNotes: z.string().nullable(), recommendations: z.string().nullable() }).strict().nullable(),
    createdBy: id,
    updatedBy: id.nullable(),
    createdAt: z.string(),
    updatedAt: z.string(),
  })
  .strict();
const itemResponse = z.object({ success: z.literal(true), item: reportSchema }).strict();
// Client report 17 Dec 2026 (R22): the list also returns the client's e-mail (default on-site signer address).
const listResponse = z.object({ success: z.literal(true), items: z.array(reportSchema), clientEmail: z.string().nullable() }).strict();

const technician = alpha.users.technician!;
let projectId = "";
let otherProjectId = "";
let reportId = "";

const base = (project = projectId) => `/api/projects/${project}/completion-reports`;

/** Projects this spec creates, soft-deleted at the end (m07-cleanup: the seeded /projects page 1 stays as it was). */
const ownProjects: string[] = [];

test.afterAll(async ({ request }) => {
  for (const id of ownProjects) await removeOwnProject(request, id);
});

async function createProject(request: APIRequestContext, name: string, extra: Record<string, unknown> = {}) {
  const response = await send(request, "POST", "/api/projects", as(alpha), { name, clientId: alpha.clients[0], ...extra });
  expect(response.status(), await response.text()).toBe(201);
  const id = String((await response.json()).item._id);
  ownProjects.push(id);
  return id;
}

test.beforeAll(async ({ request }) => {
  projectId = await createProject(request, "B6 completion API", { supervisorId: technician.id });
  otherProjectId = await createProject(request, "B6 completion API (no team)");
});

test("401 without a session on every route", async ({ request }) => {
  const report = UNKNOWN_ID;
  const calls: Array<["GET" | "POST" | "PATCH", string]> = [
    ["GET", base()],
    ["POST", base()],
    ["GET", `${base()}/${report}`],
    ["PATCH", `${base()}/${report}`],
    ["POST", `${base()}/${report}/sign-onsite`],
    ["POST", `${base()}/${report}/send-remote`],
    ["POST", `${base()}/${report}/new-version`],
    ["GET", `${base()}/${report}/pdf`],
    ["PATCH", `${base()}/${report}/reservations/${UNKNOWN_ID}/resolve`],
  ];
  for (const [method, url] of calls) expect((await send(request, method, url)).status(), `${method} ${url}`).toBe(401);
});

test("401/403: external accountant cannot read; read_only cannot create; Beta (construction off) → Feature disabled", async ({ request }) => {
  // The accountant session is portal-only (401 auth.externalAccountantPortalOnly), never completion data.
  expect([401, 403]).toContain((await send(request, "GET", base(), as(alpha, "external_accountant"))).status());
  await expectStatus(await send(request, "POST", base(), as(alpha, "read_only"), {}), 403);
  await expectStatus(await send(request, "GET", `/api/projects/${beta.projects.inProgress}/completion-reports`, as(beta)), 403, "Feature disabled");
});

test("400 validation (Zod field errors)", async ({ request }) => {
  await expectValidationError(await send(request, "POST", base(), as(alpha), { completionDate: "30/11/2026" }), "completionDate");
  await expectValidationError(await send(request, "POST", base(), as(alpha), { summary: "x".repeat(5001) }), "summary");
});

test("create (201, strict schema) → list → get; a second create → 409; unknown report → 404; technician off the team → 404", async ({ request }) => {
  const created = await send(request, "POST", base(), as(alpha, "manager"), { completionDate: "2026-11-30", summary: "Fin de chantier", status: "signed", version: 7, companyId: beta.id, pdfSha256: "a".repeat(64) });
  expect(created.status(), await created.text()).toBe(201);
  const item = itemResponse.parse(await created.json()).item;
  expect(item).toMatchObject({ projectId, clientId: alpha.clients[0], version: 1, status: "draft", completionDate: "2026-11-30", summary: "Fin de chantier", pdfSha256: null, pdfUrl: null });
  reportId = item._id;

  await expectStatus(await send(request, "POST", base(), as(alpha, "manager"), {}), 409, "__i18n__:completion.alreadyExists");
  const list = listResponse.parse(await (await send(request, "GET", base(), as(alpha, "manager"))).json());
  expect(list.items.map((row) => row._id)).toEqual([reportId]);
  itemResponse.parse(await (await send(request, "GET", `${base()}/${reportId}`, as(alpha, "secretary"))).json());

  await expectStatus(await send(request, "GET", `${base()}/${UNKNOWN_ID}`, as(alpha)), 404, "__i18n__:completion.notFound");
  await expectStatus(await send(request, "GET", `${base()}/${reportId}`, as(alpha, "manager")), 200);
  await expectStatus(await send(request, "GET", `${base(otherProjectId)}/${reportId}`, as(alpha)), 404);
  await expectStatus(await send(request, "GET", base(otherProjectId), as(alpha, "technician")), 404, "__i18n__:projects.notFound");
});

test("PATCH a draft: fields set, protected fields ignored, photos of another project → 400", async ({ request }) => {
  const response = await send(request, "PATCH", `${base()}/${reportId}`, as(alpha, "manager"), {
    summary: "Résumé final",
    reservations: [{ description: "Joint à reprendre", dueDate: "2026-12-20" }],
    customerComments: "Rien à signaler",
    status: "signed",
    signature: { method: "onsite", signerName: "Injected" },
    pdfSha256: "b".repeat(64),
    companyId: beta.id,
  });
  expect(response.status(), await response.text()).toBe(200);
  const item = itemResponse.parse(await response.json()).item;
  expect(item).toMatchObject({ status: "draft", summary: "Résumé final", customerComments: "Rien à signaler", pdfSha256: null, signature: { method: null, signerName: null } });
  expect(item.reservations).toEqual([expect.objectContaining({ description: "Joint à reprendre", dueDate: "2026-12-20", addedBy: "company", resolvedAt: null })]);
  await expectStatus(await send(request, "PATCH", `${base()}/${reportId}`, as(alpha, "manager"), { mediaIds: [alpha.media.before] }), 400, "__i18n__:completion.validation.invalidMedia");
  await expectValidationError(await send(request, "PATCH", `${base()}/${reportId}`, as(alpha, "manager"), { mediaIds: ["nope"] }), "mediaIds.0");
});

test("money keys: present for the administrator, absent for the technician (no projectFinancials:view)", async ({ request }) => {
  const admin = itemResponse.parse(await (await send(request, "GET", `${base()}/${reportId}`, as(alpha))).json()).item;
  const tech = itemResponse.parse(await (await send(request, "GET", `${base()}/${reportId}`, as(alpha, "technician"))).json()).item;
  expect(JSON.stringify(tech)).not.toContain("contractAmountExclTax");
  expect(JSON.stringify(tech)).not.toContain("netExclTax");
  expect(admin.workSnapshot.every((line) => "contractAmountExclTax" in line)).toBe(true);
});

test("sign on site: 400 bad signature / missing name; supervisor (technician) signs → 200; then PATCH / sign / send → 409", async ({ request }) => {
  const url = `${base()}/${reportId}/sign-onsite`;
  await expectValidationError(await send(request, "POST", url, as(alpha, "technician"), { signatureDataUrl: SIGNATURE_DATA_URL }), "signerName");
  await expectStatus(await send(request, "POST", url, as(alpha, "technician"), { signerName: "Client", signatureDataUrl: "data:image/png;base64,AAAA" }), 400, "__i18n__:completion.public.invalidSignature");
  await expectStatus(await send(request, "POST", url, as(alpha, "read_only"), { signerName: "Client", signatureDataUrl: SIGNATURE_DATA_URL }), 403);

  const response = await send(request, "POST", url, { ...as(alpha, "technician"), "user-agent": "B6-API-Spec" }, { signerName: "Claire Client", signerEmail: "claire@client.test", signatureDataUrl: SIGNATURE_DATA_URL, reservations: [{ description: "Rayure porte" }] });
  expect(response.status(), await response.text()).toBe(200);
  const item = itemResponse.parse(await response.json()).item;
  expect(item).toMatchObject({ status: "signed", signature: { method: "onsite", signerName: "Claire Client", signerEmail: "claire@client.test", userAgent: "B6-API-Spec" }, pdfUrl: `/api/projects/${projectId}/completion-reports/${reportId}/pdf` });
  expect(item.pdfSha256).toMatch(/^[a-f\d]{64}$/);
  expect(item.archivedDocumentIds.project).not.toBeNull();
  expect(item.archivedDocumentIds.client).not.toBeNull();
  expect(item.reservations.map((row) => row.addedBy)).toEqual(["company", "customer"]);

  await expectStatus(await send(request, "PATCH", `${base()}/${reportId}`, as(alpha), { summary: "late" }), 409, "__i18n__:completion.immutable");
  await expectStatus(await send(request, "POST", url, as(alpha), { signerName: "Again", signatureDataUrl: SIGNATURE_DATA_URL }), 409);
  await expectStatus(await send(request, "POST", `${base()}/${reportId}/send-remote`, as(alpha), { recipients: ["x@client.test"] }), 409, "__i18n__:completion.immutable");
});

test("signed PDF: 302 to a presigned URL (≤ 300 s) whose bytes are a PDF; the archives cannot be renamed, versioned or deleted", async ({ request }) => {
  const response = await send(request, "GET", `${base()}/${reportId}/pdf`, as(alpha, "read_only"));
  expect(response.status()).toBe(302);
  const location = String(response.headers()["location"]);
  const file = await request.get(location);
  expect(file.status()).toBe(200);
  expect((await file.body()).subarray(0, 5).toString()).toBe("%PDF-");

  const report = itemResponse.parse(await (await send(request, "GET", `${base()}/${reportId}`, as(alpha))).json()).item;
  for (const documentId of [report.archivedDocumentIds.project!, report.archivedDocumentIds.client!]) {
    const detail = await send(request, "GET", `/api/documents/${documentId}`, as(alpha));
    expect(detail.status()).toBe(200);
    expect((await detail.json()).item).toMatchObject({ category: "report", immutable: true });
    await expectStatus(await send(request, "PATCH", `/api/documents/${documentId}`, as(alpha), { name: "Renamed" }), 409, "__i18n__:completion.documentImmutable");
    await expectStatus(await send(request, "DELETE", `/api/documents/${documentId}`, as(alpha)), 409, "__i18n__:completion.documentImmutable");
    await expectStatus(
      await send(request, "POST", `/api/documents/${documentId}/versions`, as(alpha), { storageKey: `companies/${alpha.id}/documents/2026/12/00000000-0000-4000-8000-000000000000-x.pdf`, fileName: "x.pdf", mimeType: "application/pdf" }),
      409,
      "__i18n__:completion.documentImmutable"
    );
  }
});

test("reservations: resolve (manager) → 200, again → 409, technician → 403, unknown → 404", async ({ request }) => {
  const report = itemResponse.parse(await (await send(request, "GET", `${base()}/${reportId}`, as(alpha))).json()).item;
  const reservationId = report.reservations[0]._id;
  const url = `${base()}/${reportId}/reservations/${reservationId}/resolve`;
  await expectStatus(await send(request, "PATCH", url, as(alpha, "technician")), 403);
  const response = await send(request, "PATCH", url, as(alpha, "manager"));
  expect(response.status(), await response.text()).toBe(200);
  const item = itemResponse.parse(await response.json()).item;
  expect(item.reservations[0]).toMatchObject({ resolvedBy: alpha.users.manager!.id });
  expect(item.pdfSha256).toBe(report.pdfSha256);
  await expectStatus(await send(request, "PATCH", url, as(alpha, "manager")), 409, "__i18n__:completion.alreadyResolved");
  await expectStatus(await send(request, "PATCH", `${base()}/${reportId}/reservations/${UNKNOWN_ID}/resolve`, as(alpha, "manager")), 404, "__i18n__:completion.reservationNotFound");
});

test("new version of the signed report: 201 v2 draft referencing it (manager only); v1 unchanged; v1 again → 409; draft PDF → 409", async ({ request }) => {
  const before = itemResponse.parse(await (await send(request, "GET", `${base()}/${reportId}`, as(alpha))).json()).item;
  await expectStatus(await send(request, "POST", `${base()}/${reportId}/new-version`, as(alpha, "technician")), 403);
  const response = await send(request, "POST", `${base()}/${reportId}/new-version`, as(alpha, "manager"));
  expect(response.status(), await response.text()).toBe(201);
  const v2 = itemResponse.parse(await response.json()).item;
  expect(v2).toMatchObject({ version: 2, status: "draft", supersedesId: reportId, pdfSha256: null });
  const after = itemResponse.parse(await (await send(request, "GET", `${base()}/${reportId}`, as(alpha))).json()).item;
  expect(after).toEqual(before);
  await expectStatus(await send(request, "POST", `${base()}/${reportId}/new-version`, as(alpha, "manager")), 409, "__i18n__:completion.latestOnly");
  await expectStatus(await send(request, "GET", `${base()}/${v2._id}/pdf`, as(alpha)), 409, "__i18n__:completion.notSigned");
  const list = listResponse.parse(await (await send(request, "GET", base(), as(alpha))).json());
  expect(list.items.map((row) => [row.version, row.status])).toEqual([
    [2, "draft"],
    [1, "signed"],
  ]);
});

test("roles on a draft: technician (team) may edit; standard user not on the team → 404; secretary reads only", async ({ request }) => {
  const list = listResponse.parse(await (await send(request, "GET", base(), as(alpha))).json());
  const draft = list.items[0]._id;
  await expectStatus(await send(request, "PATCH", `${base()}/${draft}`, as(alpha, "technician"), { summary: "Technician edit" }), 200);
  await expectStatus(await send(request, "PATCH", `${base()}/${draft}`, as(alpha, "standard_user" as Role), { summary: "x" }), 404);
  await expectStatus(await send(request, "PATCH", `${base()}/${draft}`, as(alpha, "secretary"), { summary: "x" }), 403);
});
