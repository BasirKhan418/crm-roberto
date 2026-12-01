/**
 * M01/B6 files security: private files are only reachable through authorized routes that check the
 * record's companyId, answer with a short-lived (≤ 300 s) presigned URL, and uploads are limited per area.
 */
import { readFileSync } from "fs";
import path from "path";

import { expect, test, type APIRequestContext, type APIResponse } from "@playwright/test";

import type { SeedCompany, SeedIds } from "../../scripts/seed-test";
import { accountantCookieFor, cookieFor } from "../setup/auth";

const seed = JSON.parse(readFileSync(path.join(process.cwd(), "tests", ".seed-ids.json"), "utf8")) as SeedIds;
const alpha = seed.companies.alpha;
const beta = seed.companies.beta;

function crm(company: SeedCompany, role: "administrator" | "manager" = "administrator"): Record<string, string> {
  const user = company.users[role]!;
  return { cookie: cookieFor({ id: user.id, name: user.name, email: user.email, role: user.role, companyId: company.id }) };
}

function accountant(company: SeedCompany): Record<string, string> {
  const user = company.users.external_accountant!;
  return { cookie: accountantCookieFor({ id: user.id, name: user.name, email: user.email, role: user.role, companyId: company.id }) };
}

async function getNoRedirect(api: APIRequestContext, url: string, headers: Record<string, string>) {
  return api.get(url, { headers, maxRedirects: 0, failOnStatusCode: false });
}

function expectShortLivedRedirect(response: APIResponse, storagePrefix: string) {
  expect(response.status()).toBe(302);
  const location = new URL(response.headers()["location"] ?? "");
  const expiresAt = Number(location.searchParams.get("expires"));
  const nowSeconds = Math.floor(Date.now() / 1000);
  expect(expiresAt - nowSeconds).toBeGreaterThan(0);
  expect(expiresAt - nowSeconds).toBeLessThanOrEqual(300);
  expect(decodeURIComponent(location.pathname)).toContain(storagePrefix);
  expect(response.headers()["cache-control"]).toContain("no-store");
  return location;
}

async function expectNotFoundWithoutLeak(response: APIResponse, owner: SeedCompany) {
  expect(response.status()).toBe(404);
  const text = await response.text();
  expect(text).not.toContain(owner.id);
  expect(text).not.toContain("companies/");
}

const downloads = [
  { name: "expense attachment", url: (c: SeedCompany) => `/api/expenses/attachments/${c.attachments.expense}/file`, area: "expenses" },
  { name: "ticket attachment", url: (c: SeedCompany) => `/api/tickets/attachments/${c.attachments.ticket}/file`, area: "tickets" },
  {
    name: "client attachment",
    url: (c: SeedCompany) => `/api/clients/${c.clients[0]}/attachments/${c.attachments.client}/file`,
    area: "client-attachments",
  },
];

test.describe("authorized downloads", () => {
  for (const download of downloads) {
    test(`Alpha gets a ≤ 300 s presigned redirect for its own ${download.name}`, async ({ request }) => {
      const response = await getNoRedirect(request, download.url(alpha), crm(alpha));
      expectShortLivedRedirect(response, `companies/${alpha.id}/${download.area}/`);
    });

    test(`Beta cannot get a download URL for Alpha's ${download.name} (404, nothing leaked)`, async ({ request }) => {
      const response = await getNoRedirect(request, download.url(alpha), crm(beta));
      await expectNotFoundWithoutLeak(response, alpha);
    });
  }

  test("Beta cannot reach Alpha's client attachment through its own client id either", async ({ request }) => {
    const response = await getNoRedirect(
      request,
      `/api/clients/${beta.clients[0]}/attachments/${alpha.attachments.client}/file`,
      crm(beta)
    );
    await expectNotFoundWithoutLeak(response, alpha);
  });

  test("Beta's accountant cannot get Alpha's purchase-invoice attachment; Alpha's accountant can", async ({ request }) => {
    const url = `/api/accountant/purchase-invoices/attachments/${alpha.attachments.expense}/file`;
    await expectNotFoundWithoutLeak(await getNoRedirect(request, url, accountant(beta)), alpha);
    expectShortLivedRedirect(await getNoRedirect(request, url, accountant(alpha)), `companies/${alpha.id}/expenses/`);
  });

  test("client attachment list exposes the authorized route, never a bucket URL", async ({ request }) => {
    const response = await request.get(`/api/clients/${alpha.clients[0]}/attachments`, { headers: crm(alpha) });
    expect(response.status()).toBe(200);
    const body = (await response.json()) as { data: Array<{ _id: string; fileUrl: string }> };
    const seeded = body.data.find((item) => item._id === alpha.attachments.client);
    expect(seeded?.fileUrl).toBe(`/api/clients/${alpha.clients[0]}/attachments/${alpha.attachments.client}/file`);
  });
});

test.describe("upload → download round trip (client attachment)", () => {
  test("uploads under the company prefix, downloads the same bytes, and stays invisible to Beta", async ({ request }) => {
    const content = `roby-b6-${Date.now()}`;
    const presign = await request.post("/api/upload", {
      headers: crm(alpha, "manager"),
      data: { fileName: "Contrat Signé.pdf", fileType: "application/pdf", fileSize: content.length, folder: `clients/${alpha.clients[1]}` },
    });
    expect(presign.status()).toBe(200);
    const presigned = (await presign.json()) as { uploadUrl: string; fileUrl: string; key: string; expiresIn: number };
    expect(presigned.key).toMatch(new RegExp(`^companies/${alpha.id}/client-attachments/\\d{4}/\\d{2}/[0-9a-f-]{36}-contrat-signe\\.pdf$`));
    expect(presigned.expiresIn).toBeLessThanOrEqual(300);
    expect(presigned.fileUrl).not.toContain("amazonaws.com");

    const put = await request.put(presigned.uploadUrl, { headers: { "content-type": "application/pdf" }, data: content });
    expect(put.status()).toBeLessThan(300);

    const created = await request.post(`/api/clients/${alpha.clients[1]}/attachments`, {
      headers: crm(alpha, "manager"),
      data: { fileName: "Contrat Signé.pdf", fileUrl: presigned.fileUrl, fileType: "application/pdf", fileSize: content.length, s3Key: presigned.key },
    });
    expect(created.status()).toBe(201);
    const attachment = ((await created.json()) as { data: { _id: string; fileUrl: string } }).data;
    expect(attachment.fileUrl).toBe(`/api/clients/${alpha.clients[1]}/attachments/${attachment._id}/file`);

    const redirect = await getNoRedirect(request, attachment.fileUrl, crm(alpha));
    const location = expectShortLivedRedirect(redirect, presigned.key);
    const file = await request.get(location.toString());
    expect(file.status()).toBe(200);
    expect(await file.text()).toBe(content);

    await expectNotFoundWithoutLeak(await getNoRedirect(request, attachment.fileUrl, crm(beta)), alpha);

    const cleanup = await request.delete(`/api/clients/${alpha.clients[1]}/attachments/${attachment._id}`, { headers: crm(alpha) });
    expect(cleanup.status()).toBe(200);
  });
});

test.describe("upload limits", () => {
  test("rejects a disallowed content type (generic upload)", async ({ request }) => {
    const response = await request.post("/api/upload", {
      headers: crm(alpha),
      data: { fileName: "run.exe", fileType: "application/x-msdownload", fileSize: 100, folder: `clients/${alpha.clients[0]}` },
    });
    expect(response.status()).toBe(400);
    expect(((await response.json()) as { reason?: string }).reason).toBe("content_type");
  });

  test("rejects an oversize file (generic upload, 25 MB default)", async ({ request }) => {
    const response = await request.post("/api/upload", {
      headers: crm(alpha),
      data: { fileName: "big.pdf", fileType: "application/pdf", fileSize: 25 * 1024 * 1024 + 1, folder: `clients/${alpha.clients[0]}` },
    });
    expect(response.status()).toBe(400);
    expect(((await response.json()) as { reason?: string }).reason).toBe("size");
  });

  test("rejects a missing file size (generic upload)", async ({ request }) => {
    const response = await request.post("/api/upload", {
      headers: crm(alpha),
      data: { fileName: "logo.png", fileType: "image/png", folder: "logos" },
    });
    expect(response.status()).toBe(400);
  });

  test("rejects a disallowed content type and an oversize file (expense presign)", async ({ request }) => {
    const badType = await request.post("/api/expenses/upload-presign", {
      headers: crm(alpha),
      data: { fileName: "page.html", fileType: "text/html", fileSize: 100 },
    });
    expect(badType.status()).toBe(400);
    const tooBig = await request.post("/api/expenses/upload-presign", {
      headers: crm(alpha),
      data: { fileName: "scan.pdf", fileType: "application/pdf", fileSize: 25 * 1024 * 1024 + 1 },
    });
    expect(tooBig.status()).toBe(400);
  });

  test("expense and ticket presigns issue keys under the caller's company", async ({ request }) => {
    for (const url of ["/api/expenses/upload-presign", "/api/tickets/upload-presign"]) {
      const response = await request.post(url, {
        headers: crm(beta),
        data: { fileName: "Facture Été.pdf", fileType: "application/pdf", fileSize: 2048 },
      });
      expect(response.status()).toBe(200);
      const body = (await response.json()) as { key: string; expiresIn: number };
      expect(body.key.startsWith(`companies/${beta.id}/`)).toBe(true);
      expect(body.key.endsWith("-facture-ete.pdf")).toBe(true);
      expect(body.expiresIn).toBeLessThanOrEqual(300);
    }
  });
});

test.describe("storage keys from the client must belong to the caller's company", () => {
  const alphaExpenseKey = `companies/${alpha.id}/expenses/2026/11/seed-alpha-receipt.pdf`;

  test("Beta cannot attach Alpha's storage key to its own expense", async ({ request }) => {
    const response = await request.post(`/api/expenses/${beta.expenses[0]}/attachments`, {
      headers: crm(beta),
      data: {
        attachment: {
          originalName: "x.pdf",
          displayName: "x.pdf",
          mimeType: "application/pdf",
          extension: "pdf",
          sizeBytes: 10,
          storageKey: alphaExpenseKey,
          url: `https://private.invalid/${alphaExpenseKey}`,
        },
      },
    });
    expect(response.status()).toBe(400);
  });

  test("Beta cannot attach Alpha's key to a client attachment", async ({ request }) => {
    const key = `companies/${alpha.id}/client-attachments/2026/11/seed-alpha-contract.pdf`;
    const response = await request.post(`/api/clients/${beta.clients[0]}/attachments`, {
      headers: crm(beta),
      data: { fileName: "x.pdf", fileUrl: `https://private.invalid/${key}`, fileType: "application/pdf", fileSize: 10, s3Key: key },
    });
    expect(response.status()).toBe(400);
  });

  test("Beta cannot set Alpha's object as its logo (and so can never get it deleted)", async ({ request }) => {
    const response = await request.post("/api/cprofile/logo", {
      headers: crm(beta),
      data: { logoUrl: "https://example.invalid/x.png", logoKey: alphaExpenseKey },
    });
    expect(response.status()).toBe(400);
  });
});
