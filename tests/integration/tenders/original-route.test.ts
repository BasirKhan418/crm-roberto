/**
 * M04/T3: GET /api/tenders/[id]/original chooses the disposition of the presigned download: inline for PDFs and
 * images (the review viewer), attachment for spreadsheets/Word/CSV, and always attachment with ?download=1.
 * The local test storage driver ignores the disposition (only S3 sets ResponseContentDisposition), so the
 * decision is asserted on the arguments of authorizeFileDownload. Another company's tender never reaches it.
 */
import { NextResponse } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import Company from "@/db/models/Company";
import { makeTender } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { params, request, seedTenant, type SessionUser, type Tenant } from "../custom-fields/helpers";

const session: { user: SessionUser | null } = { user: null };
const download = vi.hoisted(() => ({ calls: [] as Array<Record<string, unknown>> }));

vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});
vi.mock("@/lib/storage/authorize-file", () => ({
  authorizeFileDownload: async (input: Record<string, unknown>) => {
    download.calls.push(input);
    return { success: true, response: NextResponse.redirect("http://localhost/presigned", 302) };
  },
}));

import { GET } from "@/app/api/tenders/[id]/original/route";

let A: Tenant;
let B: Tenant;

async function tender(owner: Tenant, mimeType: string, fileName: string) {
  const doc = await makeTender({
    companyId: owner.companyId,
    createdBy: owner.admin.id,
    title: fileName,
    original: { storageKey: `companies/${owner.companyId}/tenders/2026/12/x-${fileName}`, fileName, mimeType, sizeBytes: 1, sha256: "c".repeat(64) },
    sourceType: mimeType === "application/pdf" ? "pdf_text" : mimeType.startsWith("image/") ? "image" : "csv",
  });
  return String(doc._id);
}

beforeAll(startMongo);
afterAll(stopMongo);

beforeEach(async () => {
  await clearDb();
  download.calls = [];
  A = await seedTenant("Alpha Original");
  B = await seedTenant("Beta Original");
  await Company.updateMany({ _id: { $in: [A.companyId, B.companyId] } }, { $set: { "featureFlags.construction": true } });
  session.user = A.admin;
});

describe("GET /api/tenders/[id]/original", () => {
  it.each([
    ["application/pdf", "dqe.pdf", "", "inline"],
    ["image/png", "photo.png", "", "inline"],
    ["application/pdf", "dqe.pdf", "?download=1", "attachment"],
    ["image/png", "photo.png", "?download=1", "attachment"],
    ["text/csv", "dpgf.csv", "", "attachment"],
    ["application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "dpgf.xlsx", "", "attachment"],
    ["application/vnd.openxmlformats-officedocument.wordprocessingml.document", "bordereau.docx", "", "attachment"],
  ])("%s %s%s → %s, with the stored key, name and type of THIS company's tender", async (mimeType, fileName, query, disposition) => {
    const id = await tender(A, mimeType, fileName);
    const response = await GET(request(`/api/tenders/${id}/original${query}`), params(id));
    expect(response.status).toBe(302);
    expect(download.calls).toHaveLength(1);
    expect(download.calls[0]).toMatchObject({
      companyId: String(A.companyId),
      key: `companies/${A.companyId}/tenders/2026/12/x-${fileName}`,
      fileName,
      contentType: mimeType,
      disposition,
    });
  });

  it("404 for another company's tender, without presigning anything", async () => {
    const foreign = await tender(B, "application/pdf", "foreign.pdf");
    const response = await GET(request(`/api/tenders/${foreign}/original`), params(foreign));
    expect(response.status).toBe(404);
    expect(download.calls).toHaveLength(0);
  });

  it("401 without a session and 403 for a technician, without presigning anything", async () => {
    const id = await tender(A, "application/pdf", "dqe.pdf");
    session.user = null;
    expect((await GET(request(`/api/tenders/${id}/original`), params(id))).status).toBe(401);
    session.user = A.technician;
    expect((await GET(request(`/api/tenders/${id}/original`), params(id))).status).toBe(403);
    expect(download.calls).toHaveLength(0);
  });
});
