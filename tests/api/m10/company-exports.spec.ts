/**
 * M10/B4: Super Admin per-company export API —
 *   POST /api/admin/companies/[id]/exports { includeFiles } → 202 { success, exportId }
 *   GET  /api/admin/companies/[id]/exports → latest 20 (never storage keys)
 *   GET  /api/admin/companies/[id]/exports/[exportId]/download → 302 to a 300 s presigned URL (M10-D4)
 *
 * Isolation: the spec creates TWO companies of its own (workspace setup with the test bootstrap code, like
 * tests/api/m09/admin-commercial.spec.ts); no seeded company is exported or changed. The test server has no Valkey,
 * so the export runs in-process after the 202 (M10-D5). Expiry uses the test-only `x-test-now` header (honoured only
 * with ENABLE_TEST_ROUTES / NODE_ENV test, lib/exports/http.ts).
 * Serial; api project only.
 */
import { randomUUID } from "crypto";

import { expect, test, type APIRequestContext } from "@playwright/test";
import JSZip from "jszip";

import { alpha, as, expectStatus, expectValidationError, send, superAdmin, UNKNOWN_ID } from "../helpers";

const I18N = (key: string) => `__i18n__:${key}`;

type Company = { id: string; cookie: Record<string, string> };
type ExportItem = { id: string; status: string; includeFiles: boolean; sizeBytes: number; counts: Record<string, number>; totalDocuments: number; expiresAt: string | null; requestedBy: { id: string; name: string | null } };

let first: Company;
let second: Company;
let firstExportId = "";
let secondExportId = "";

async function createCompany(playwright: { request: { newContext: () => Promise<APIRequestContext> } }, request: APIRequestContext): Promise<Company> {
  const context = await playwright.request.newContext();
  let cookie: Record<string, string> = {};
  try {
    const setup = await context.post("/api/workspace-setup", {
      data: {
        companyName: `M10 Export ${randomUUID().slice(0, 8)}`,
        name: "Export Owner",
        email: `m10-export-${randomUUID()}@export.test`,
        password: "Export1234!",
        confirmPassword: "Export1234!",
        bootstrapCode: "test-bootstrap-code",
      },
      failOnStatusCode: false,
    });
    expect(setup.status(), await setup.text()).toBe(200);
    const token = /(?:^|[;,\s])token=([^;]+)/.exec(setup.headers()["set-cookie"] ?? "")?.[1];
    expect(token, "workspace-setup set no session cookie").toBeTruthy();
    cookie = { cookie: `token=${token}` };
  } finally {
    await context.dispose();
  }
  const usage = await send(request, "GET", "/api/settings/usage", cookie);
  expect(usage.status(), await usage.text()).toBe(200);
  return { id: (await usage.json()).item.companyId, cookie };
}

const exportsUrl = (companyId: string) => `/api/admin/companies/${companyId}/exports`;
const downloadUrl = (companyId: string, exportId: string) => `/api/admin/companies/${companyId}/exports/${exportId}/download`;

async function list(request: APIRequestContext, companyId: string, headers: Record<string, string> = {}): Promise<ExportItem[]> {
  const response = await send(request, "GET", exportsUrl(companyId), { ...superAdmin(), ...headers });
  const text = await response.text();
  expect(response.status(), text).toBe(200);
  return JSON.parse(text).items as ExportItem[];
}

async function waitReady(request: APIRequestContext, companyId: string, exportId: string): Promise<ExportItem> {
  let item: ExportItem | undefined;
  await expect
    .poll(
      async () => {
        item = (await list(request, companyId)).find((candidate) => candidate.id === exportId);
        return item?.status;
      },
      { timeout: 60_000, intervals: [250, 500, 1000] }
    )
    .toBe("ready");
  return item as ExportItem;
}

test.describe.configure({ mode: "serial" });

test.beforeAll(async ({ playwright, request }) => {
  first = await createCompany(playwright, request);
  second = await createCompany(playwright, request);
});

test("CRM cookies (another company's administrator, the company's own owner) and no cookie → 403 on every route", async ({ request }) => {
  const routes: Array<["GET" | "POST", string]> = [
    ["POST", exportsUrl(first.id)],
    ["GET", exportsUrl(first.id)],
    ["GET", downloadUrl(first.id, UNKNOWN_ID)],
  ];
  for (const [method, url] of routes) {
    for (const headers of [as(alpha, "administrator"), first.cookie, {}]) {
      const response = await send(request, method, url, headers, { includeFiles: false });
      expect(response.status(), `${method} ${url} ${JSON.stringify(Object.keys(headers))}`).toBe(403);
    }
  }
  // Nothing was created.
  expect(await list(request, first.id)).toEqual([]);
});

test("validation: strict body, boolean includeFiles, well-formed ids; unknown company → 404", async ({ request }) => {
  const admin = superAdmin();
  await expectValidationError(await send(request, "POST", exportsUrl(first.id), admin, {}), "includeFiles");
  await expectValidationError(await send(request, "POST", exportsUrl(first.id), admin, { includeFiles: "yes" }), "includeFiles");
  expect((await send(request, "POST", exportsUrl(first.id), admin, { includeFiles: false, companyId: second.id })).status()).toBe(400);
  expect((await send(request, "POST", exportsUrl("not-an-id"), admin, { includeFiles: false })).status()).toBe(400);
  expect((await send(request, "GET", downloadUrl(first.id, "not-an-id"), admin)).status()).toBe(400);
  await expectStatus(await send(request, "POST", exportsUrl(UNKNOWN_ID), admin, { includeFiles: false }), 404, I18N("adminCompanyExport.errors.companyNotFound"));
  await expectStatus(await send(request, "GET", exportsUrl(UNKNOWN_ID), admin), 404, I18N("adminCompanyExport.errors.companyNotFound"));
  expect(await list(request, first.id)).toEqual([]);
});

test("admin → 202 { exportId }, the list reaches ready without storage keys, the download is a 302 to the ZIP", async ({ request }) => {
  const response = await send(request, "POST", exportsUrl(first.id), superAdmin(), { includeFiles: true });
  const text = await response.text();
  expect(response.status(), text).toBe(202);
  const body = JSON.parse(text);
  expect(body).toEqual({ success: true, exportId: expect.stringMatching(/^[0-9a-f]{24}$/) });
  firstExportId = body.exportId;

  const item = await waitReady(request, first.id, firstExportId);
  expect(item).toMatchObject({ includeFiles: true, requestedBy: { id: expect.any(String) } });
  expect(item.sizeBytes).toBeGreaterThan(0);
  expect(item.counts.companies).toBe(1);
  expect(item.counts.users).toBe(1);
  expect(item.totalDocuments).toBeGreaterThan(1);
  expect(new Date(item.expiresAt as string).getTime()).toBeGreaterThan(Date.now() + 6 * 86_400_000);
  const listText = JSON.stringify(await list(request, first.id));
  expect(listText).not.toContain("storageKey");
  expect(listText).not.toContain("companies/");

  const download = await send(request, "GET", downloadUrl(first.id, firstExportId), superAdmin());
  expect(download.status(), await download.text()).toBe(302);
  expect(download.headers()["cache-control"]).toContain("no-store");
  const location = download.headers().location;
  expect(location).toContain("/api/__test__/storage/");
  const zipResponse = await request.get(location, { failOnStatusCode: false });
  expect(zipResponse.status()).toBe(200);
  const zip = await JSZip.loadAsync(await zipResponse.body());
  const manifest = JSON.parse(await (zip.file("manifest.json") as JSZip.JSZipObject).async("string"));
  expect(manifest).toMatchObject({ schemaVersion: "roby-export-v1", companyId: first.id, includeFiles: true });
  const companies = await (zip.file("data/companies.json") as JSZip.JSZipObject).async("string");
  expect(companies).toContain(first.id);
  expect(companies).not.toContain(second.id);
  const users = await (zip.file("data/users.json") as JSZip.JSZipObject).async("string");
  expect(users).not.toMatch(/"password"|TokenHash|"token"/);
  expect(zip.file("README.txt")).not.toBeNull();
});

test("request and download are audited (admin company detail shows the export actions)", async ({ request }) => {
  const response = await send(request, "GET", `/api/admin/companies/${first.id}?auditLimit=50`, superAdmin());
  expect(response.status()).toBe(200);
  const actions = ((await response.json()).data.auditLogs as Array<{ action: string; entityId?: string }>).filter((log) => log.entityId === firstExportId).map((log) => log.action);
  expect(actions).toEqual(expect.arrayContaining(["company_export.requested", "company_export.downloaded"]));
});

test("another company's exportId under this company → 404 (both directions); unknown export → 404", async ({ request }) => {
  const response = await send(request, "POST", exportsUrl(second.id), superAdmin(), { includeFiles: false });
  expect(response.status(), await response.text()).toBe(202);
  secondExportId = (await response.json()).exportId;
  await waitReady(request, second.id, secondExportId);

  await expectStatus(await send(request, "GET", downloadUrl(first.id, secondExportId), superAdmin()), 404, I18N("adminCompanyExport.errors.notAvailable"));
  await expectStatus(await send(request, "GET", downloadUrl(second.id, firstExportId), superAdmin()), 404, I18N("adminCompanyExport.errors.notAvailable"));
  await expectStatus(await send(request, "GET", downloadUrl(first.id, UNKNOWN_ID), superAdmin()), 404, I18N("adminCompanyExport.errors.notAvailable"));
  expect((await list(request, first.id)).map((item) => item.id)).not.toContain(secondExportId);
  expect((await list(request, second.id)).map((item) => item.id)).toEqual([secondExportId]);
  // The second company's own download still works.
  expect((await send(request, "GET", downloadUrl(second.id, secondExportId), superAdmin())).status()).toBe(302);
});

test("expired (after 7 days) → download 404 and the list shows expired", async ({ request }) => {
  const later = { "x-test-now": new Date(Date.now() + 8 * 86_400_000).toISOString() };
  await expectStatus(await send(request, "GET", downloadUrl(second.id, secondExportId), { ...superAdmin(), ...later }), 404, I18N("adminCompanyExport.errors.notAvailable"));
  const items = await list(request, second.id, later);
  expect(items.find((item) => item.id === secondExportId)?.status).toBe("expired");
  // Persisted: even "now" it stays expired and cannot be downloaded.
  expect((await list(request, second.id)).find((item) => item.id === secondExportId)?.status).toBe("expired");
  expect((await send(request, "GET", downloadUrl(second.id, secondExportId), superAdmin())).status()).toBe(404);
});
