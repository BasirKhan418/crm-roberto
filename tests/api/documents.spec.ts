/**
 * M03/B4: API contract of /api/documents* and /api/projects/[id]/decisions* (01-TESTING-STRATEGY §4.3). Alpha only;
 * everything created here is deleted; seeded documents/decisions are only read (or refused). Feature-off checks live
 * in m02-feature-flags.spec.ts.
 */
import { expect, test, type APIRequestContext } from "@playwright/test";
import { z } from "zod";

import { alpha, as, beta, expectStatus, expectValidationError, send, UNKNOWN_ID } from "./helpers";

const versionSchema = z
  .object({
    _id: z.string(),
    version: z.number().int().positive(),
    fileName: z.string(),
    mimeType: z.string(),
    size: z.number(),
    sha256: z.string().regex(/^[a-f0-9]{64}$/).nullable(),
    uploadedBy: z.string(),
    uploadedAt: z.string(),
    uploadedByName: z.string().nullable(),
    downloadUrl: z.string().startsWith("/api/documents/"),
  })
  .passthrough();
const documentSchema = z
  .object({
    _id: z.string(),
    companyId: z.string(),
    source: z.literal("document"),
    name: z.string(),
    category: z.enum(["contract", "plan", "photo", "quote", "invoice", "report", "admin", "other"]),
    currentVersion: z.number(),
    versions: z.array(versionSchema).min(1),
    createdBy: z.string(),
  })
  .passthrough();
const itemResponse = z.object({ success: z.literal(true), item: documentSchema }).strict();
const listItemSchema = z
  .object({
    _id: z.string(),
    source: z.enum(["document", "client_attachment"]),
    name: z.string(),
    readOnly: z.boolean(),
    currentVersion: z.number(),
    downloadUrl: z.string().nullable(),
  })
  .passthrough();
const listResponse = z
  .object({
    success: z.literal(true),
    items: z.array(listItemSchema),
    pagination: z.object({ page: z.number(), limit: z.number(), total: z.number(), totalPages: z.number() }).strict(),
  })
  .strict();
const decisionSchema = z
  .object({ _id: z.string(), projectId: z.string(), title: z.string(), decision: z.string(), decidedAt: z.string(), editable: z.boolean(), deletable: z.boolean() })
  .passthrough();

/** upload-url → PUT the bytes to the presigned URL → storageKey. */
async function uploadFile(request: APIRequestContext, headers: Record<string, string>, fileName: string, body: string): Promise<string> {
  const signed = await send(request, "POST", "/api/documents/upload-url", headers, { fileName, mimeType: "application/pdf", size: Buffer.byteLength(body) });
  expect(signed.status()).toBe(200);
  const { item } = z
    .object({ success: z.literal(true), item: z.object({ uploadUrl: z.string(), storageKey: z.string(), expiresIn: z.number().max(300) }).strict() })
    .strict()
    .parse(await signed.json());
  expect(item.storageKey.startsWith(`companies/${alpha.id}/documents/`)).toBe(true);
  const put = await request.put(item.uploadUrl, { data: Buffer.from(body), headers: { "content-type": "application/pdf" } });
  expect(put.status()).toBeLessThan(300);
  return item.storageKey;
}

test.describe("/api/documents", () => {
  test("401 / 403 / 400 / 404", async ({ request }) => {
    await expectStatus(await send(request, "GET", "/api/documents"), 401);
    await expectStatus(await send(request, "POST", "/api/documents/upload-url", as(alpha, "technician"), { fileName: "a.pdf", mimeType: "application/pdf", size: 10 }), 403);
    await expectStatus(await send(request, "POST", "/api/documents", as(alpha, "read_only"), { storageKey: "x", name: "x" }), 403);
    await expectValidationError(await send(request, "POST", "/api/documents/upload-url", as(alpha), { fileName: "a.exe", mimeType: "application/x-msdownload", size: 10 }), "mimeType");
    await expectValidationError(await send(request, "POST", "/api/documents", as(alpha), { storageKey: "x" }), "name");
    await expectValidationError(await send(request, "GET", "/api/documents?category=secret", as(alpha)), "category");
    await expectValidationError(await send(request, "POST", "/api/documents", as(alpha), { storageKey: `companies/${beta.id}/documents/2026/11/seed-site-plan-v1-site-plan.pdf`, name: "Stolen" }), "storageKey");
    await expectStatus(await send(request, "GET", `/api/documents/${UNKNOWN_ID}`, as(alpha)), 404);
    await expectStatus(await send(request, "GET", `/api/documents/${beta.documents.sitePlan}`, as(alpha)), 404);
  });

  test("seeded site plan: listed per project with 2 versions; the technician on the team sees it; limit capped at 100", async ({ request }) => {
    const list = listResponse.parse(await (await send(request, "GET", `/api/documents?projectId=${alpha.projects.inProgress}&limit=500`, as(alpha))).json());
    expect(list.pagination.limit).toBe(100);
    const plan = list.items.find((item) => item._id === alpha.documents.sitePlan);
    expect(plan).toMatchObject({ source: "document", currentVersion: 2, readOnly: false });
    const technician = listResponse.parse(await (await send(request, "GET", `/api/documents?projectId=${alpha.projects.inProgress}`, as(alpha, "technician"))).json());
    expect(technician.items.map((item) => item._id)).toContain(alpha.documents.sitePlan);
    expect(technician.items.every((item) => item.source === "document")).toBe(true);
    const beyond = listResponse.parse(await (await send(request, "GET", "/api/documents?page=999", as(alpha))).json());
    expect(beyond.items).toEqual([]);

    const detail = itemResponse.parse(await (await send(request, "GET", `/api/documents/${alpha.documents.sitePlan}`, as(alpha, "read_only"))).json()).item;
    expect(detail.versions.map((version) => version.version)).toEqual([2, 1]);
    expect(detail.versions[0].note).toBe("Updated dimensions");
    expect(JSON.stringify(detail)).not.toContain("storageKey");
  });

  test("upload → create v1 → v2 → download v1 (302 ≤ 300 s, bytes match) → rename → delete", async ({ request }) => {
    const admin = as(alpha);
    const v1Body = "%PDF-1.4\n% api contract v1\n%%EOF\n";
    const created = await send(request, "POST", "/api/documents", admin, {
      storageKey: await uploadFile(request, admin, "Contrat signé.pdf", v1Body),
      name: "API contract document",
      category: "contract",
      projectId: alpha.projects.inProgress,
      fileName: "Contrat signé.pdf",
      mimeType: "application/pdf",
      companyId: beta.id,
    });
    expect(created.status()).toBe(201);
    const doc = itemResponse.parse(await created.json()).item;
    try {
      expect(doc.companyId).toBe(alpha.id);
      expect(doc.versions[0]).toMatchObject({ version: 1, fileName: "Contrat signé.pdf", size: Buffer.byteLength(v1Body) });

      const v2 = await send(request, "POST", `/api/documents/${doc._id}/versions`, as(alpha, "standard_user"), {
        storageKey: await uploadFile(request, admin, "contrat-v2.pdf", "%PDF-1.4\n% v2\n%%EOF\n"),
        note: "Second signature",
      });
      expect(v2.status()).toBe(201);
      const withV2 = itemResponse.parse(await v2.json()).item;
      expect(withV2.currentVersion).toBe(2);
      await expectStatus(await send(request, "POST", `/api/documents/${doc._id}/versions`, as(alpha, "technician"), { storageKey: "x" }), 403);

      const v1 = withV2.versions.find((version) => version.version === 1)!;
      const before = Math.floor(Date.now() / 1000);
      const download = await request.get(v1.downloadUrl, { headers: admin, maxRedirects: 0 });
      expect(download.status()).toBe(302);
      const location = new URL(download.headers()["location"]);
      expect(Number(location.searchParams.get("expires")) - before).toBeLessThanOrEqual(301);
      const file = await request.get(location.toString());
      expect(file.status()).toBe(200);
      expect(await file.text()).toBe(v1Body);

      const renamed = await send(request, "PATCH", `/api/documents/${doc._id}`, admin, { name: "Renamed contract", category: "report" });
      expect(itemResponse.parse(await renamed.json()).item).toMatchObject({ name: "Renamed contract", category: "report" });
      await expectStatus(await send(request, "DELETE", `/api/documents/${doc._id}`, as(alpha, "standard_user")), 403);
    } finally {
      await send(request, "DELETE", `/api/documents/${doc._id}`, admin);
    }
    await expectStatus(await send(request, "GET", `/api/documents/${doc._id}`, admin), 404);
  });
});

test.describe("/api/projects/[id]/decisions", () => {
  test("list seeded decisions; author-only 24 h editing; technician cannot write; Beta → 404", async ({ request }) => {
    const path = `/api/projects/${alpha.projects.inProgress}/decisions`;
    await expectStatus(await send(request, "GET", path), 401);
    const list = z
      .object({ success: z.literal(true), items: z.array(decisionSchema), pagination: z.object({ total: z.number() }).passthrough() })
      .strict()
      .parse(await (await send(request, "GET", path, as(alpha, "technician"))).json());
    expect(list.items.map((item) => item._id)).toEqual(expect.arrayContaining([alpha.decisions.recent, alpha.decisions.old]));
    await expectStatus(await send(request, "POST", path, as(alpha, "technician"), { title: "t", decision: "d" }), 403);
    await expectValidationError(await send(request, "POST", path, as(alpha), { title: "", decision: "d" }), "title");
    await expectStatus(await send(request, "PATCH", `${path}/${alpha.decisions.recent}`, as(alpha, "standard_user"), { title: "Not mine" }), 403);
    await expectStatus(await send(request, "PATCH", `${path}/${alpha.decisions.old}`, as(alpha), { title: "Too late" }), 403);
    await expectStatus(await send(request, "GET", `/api/projects/${alpha.projects.inProgress}/decisions`, as(beta)), 404);

    const created = await send(request, "POST", path, as(alpha, "manager"), { title: "API decision", decision: "Contract test", relatedDocumentIds: [alpha.documents.sitePlan] });
    expect(created.status()).toBe(201);
    const decision = z.object({ success: z.literal(true), item: decisionSchema }).strict().parse(await created.json()).item;
    expect(decision).toMatchObject({ editable: true, deletable: true });
    const edited = await send(request, "PATCH", `${path}/${decision._id}`, as(alpha, "manager"), { decision: "Edited text" });
    expect((await edited.json()).item.decision).toBe("Edited text");
    await expectStatus(await send(request, "DELETE", `${path}/${decision._id}`, as(alpha, "manager")), 200);
    await expectStatus(await send(request, "PATCH", `${path}/${decision._id}`, as(alpha, "manager"), { title: "gone" }), 404);
  });
});
