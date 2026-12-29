import { rm } from "fs/promises";
import path from "path";

import { authFile, expect, expectNoHorizontalScroll, isMobileProject, test } from "../fixtures";

/**
 * Client report 29 Dec 2026: a tender whose original is missing says so on its review page and in the browser tab, and
 * an administrator puts the file back in Settings → Files; the preview then works again with the extracted lines kept.
 */
test.use({ storageState: authFile("alpha", "administrator") });

const CSV = Buffer.from("N°;Désignation;Unité;Quantité\n1;Étanchéité bitumineuse;m²;125,5\n", "utf8");

test("a missing original: clear notice, put back in Settings → Files, preview works again", async ({ page }, testInfo) => {
  const name = `ao-${testInfo.project.name}-${Date.now()}.csv`;
  const body = Buffer.concat([CSV, Buffer.from(`2;${name};U;1\n`)]);
  const signed = await (await page.request.post("/api/tenders/upload-presign", { data: { fileName: name, mimeType: "text/csv", sizeBytes: body.length, size: body.length } })).json();
  const { uploadUrl, storageKey } = signed.item as { uploadUrl: string; storageKey: string };
  expect((await page.request.put(uploadUrl, { data: body, headers: { "content-type": "text/csv" } })).ok()).toBe(true);
  const created = await page.request.post("/api/tenders", { data: { storageKey, fileName: name, mimeType: "text/csv", sizeBytes: body.length, title: name } });
  expect(created.status(), await created.text()).toBe(202);
  const { id } = (await created.json()).tender as { id: string };
  await expect.poll(async () => (await (await page.request.get(`/api/tenders/${id}`)).json()).tender?.status, { timeout: 30_000 }).toBe("review");

  await page.goto(`/tenders/${id}/review`);
  await expect(page.getByText("Étanchéité bitumineuse").first()).toBeVisible();

  // The storage loses the file (what happened on 29 December).
  await rm(path.join(process.env.LOCAL_STORAGE_DIR ?? path.join(process.cwd(), ".local-storage"), storageKey));
  await page.reload();
  if (isMobileProject(testInfo.project.name)) await page.getByRole("tab", { name: /original/i }).or(page.getByRole("button", { name: /original/i })).first().click().catch(() => undefined);
  await expect(page.getByTestId("missing-file").first()).toContainText("This file is not available right now");
  const direct = await page.request.get(`/api/tenders/${id}/original?download=1`, { headers: { accept: "text/html", "sec-fetch-dest": "document" }, maxRedirects: 0 });
  expect([direct.status(), direct.headers()["content-type"]]).toEqual([404, "text/html; charset=utf-8"]);

  await page.goto("/settings/files");
  await expect(page.getByTestId("files-status")).toContainText("are missing");
  if (isMobileProject(testInfo.project.name)) await expectNoHorizontalScroll(page);
  await page.getByTestId("files-input").setInputFiles({ name: "renamed by the client.csv", mimeType: "text/csv", buffer: body });
  await expect(page.getByTestId("files-outcomes")).toContainText("renamed by the client.csv: put back in 1 place(s).");

  await page.goto(`/tenders/${id}/review`);
  await expect(page.getByText("Étanchéité bitumineuse").first()).toBeVisible();
  await expect(page.getByTestId("missing-file")).toHaveCount(0);
});
