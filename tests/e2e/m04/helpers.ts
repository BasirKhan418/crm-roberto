/**
 * M04 E2E helpers: create a tender of the current user through the real upload flow (presign → PUT → POST) with
 * page.request (the browser's session), wait until the inline extraction reaches "review", delete it afterwards.
 */
import { readFileSync } from "fs";
import path from "path";

import { expect, type APIRequestContext } from "@playwright/test";

export const TENDER_FIXTURES = path.join(process.cwd(), "tests", "fixtures", "tenders");

export type TenderFile = { name: string; mimeType: string; buffer: Buffer };

export function fixtureFile(name: string, mimeType: string): TenderFile {
  return { name, mimeType, buffer: readFileSync(path.join(TENDER_FIXTURES, name)) };
}

export function csvFile(name: string, lines: string[]): TenderFile {
  return { name, mimeType: "text/csv", buffer: Buffer.from(`${lines.join("\n")}\n`, "utf8") };
}

export async function createTender(request: APIRequestContext, file: TenderFile, body: { title: string; clientId?: string | null; projectId?: string | null }): Promise<string> {
  const signed = await request.post("/api/tenders/upload-presign", { data: { fileName: file.name, mimeType: file.mimeType, sizeBytes: file.buffer.length } });
  expect(signed.status(), await signed.text()).toBe(200);
  const { item } = (await signed.json()) as { item: { uploadUrl: string; storageKey: string } };
  const put = await request.put(item.uploadUrl, { data: file.buffer, headers: { "content-type": file.mimeType } });
  expect(put.status()).toBeLessThan(300);
  const created = await request.post("/api/tenders", {
    data: { ...body, storageKey: item.storageKey, fileName: file.name, mimeType: file.mimeType, sizeBytes: file.buffer.length },
  });
  expect(created.status(), await created.text()).toBe(202);
  const id = ((await created.json()) as { tender: { id: string } }).tender.id;
  await expect
    .poll(async () => ((await (await request.get(`/api/tenders/${id}/status`)).json()) as { item: { status: string } }).item.status, { timeout: 60_000 })
    .toBe("review");
  return id;
}

/** Deletes a tender that was not validated (a validated tender keeps its quote and cannot be deleted). */
export async function deleteTender(request: APIRequestContext, id: string) {
  const response = await request.delete(`/api/tenders/${id}`);
  expect([200, 404, 409]).toContain(response.status());
}
