/**
 * M07/T2: the §5.1 worked example with EVERY step through the real route handlers of B3–B6 (the B5 flow test sets
 * completed quantities directly and fakes the amendment; here nothing is faked):
 *   advance 30 % (FAC-2026-001) → technician records 40 % on the progress route → progress #1 (FAC-2026-002) →
 *   manager drafts the 12 × 100.00 € amendment, sends it, the customer accepts on the public link (AVN-2026-001;
 *   B4 creates WI-2 "A1.1"); the original quote document AND its rendered PDF are byte-identical before / after →
 *   technician batch: WI-1 75 % + WI-2 9 u → progress #2 (FAC-2026-003) → payments → summary OUT / R / WNI →
 *   final (FAC-2026-004) → credit note 2 m² on progress #1 (AV-2026-001, invoicedQuantity −2, D10) →
 *   completion report sent and signed remotely → ONE immutable archive Document (sha256 of the stored PDF) carrying
 *   projectId + clientId (M07-D17), listed by GET /api/documents for the project AND for the client.
 * Company of its own (never the seed), Date frozen ({ toFake: ["Date"] }), money in cents.
 */
import { createHash } from "crypto";
import { mkdtemp, rm } from "fs/promises";
import os from "os";
import path from "path";

import mongoose from "mongoose";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import Amendment from "@/db/models/Amendment";
import CompletionReport from "@/db/models/CompletionReport";
import DocumentModel from "@/db/models/Document";
import Invoice from "@/db/models/Invoice";
import Project from "@/db/models/Project";
import ProgressEntry from "@/db/models/ProgressEntry";
import Quote from "@/db/models/Quote";
import WorkItem from "@/db/models/WorkItem";
import { resetMemoryRateLimits } from "@/lib/rate-limit";
import { getStorageDriver } from "@/lib/storage/driver";
import { clearOutbox, getOutbox } from "@/lib/testing/outbox";
import { SIGNATURE_DATA_URL } from "@/tests/fixtures/signatures/signature";
import { makeQuote } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { buildBillingWorld, recordPayment, type BillingWorld, type SessionUser } from "./b5-helpers";

const session: { user: SessionUser | null } = { user: null };
vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

import { GET as documentsRoute } from "@/app/api/documents/route";
import { POST as creditNoteRoute } from "@/app/api/invoices/[id]/credit-note/route";
import { POST as createAmendmentRoute } from "@/app/api/projects/[id]/amendments/route";
import { POST as sendAmendmentRoute } from "@/app/api/projects/[id]/amendments/[amendmentId]/send/route";
import { POST as issueRoute } from "@/app/api/projects/[id]/billing/issue/route";
import { GET as summaryRoute } from "@/app/api/projects/[id]/billing/summary/route";
import { POST as createReportRoute } from "@/app/api/projects/[id]/completion-reports/route";
import { POST as sendRemoteRoute } from "@/app/api/projects/[id]/completion-reports/[reportId]/send-remote/route";
import { POST as batchRoute } from "@/app/api/projects/[id]/progress/batch/route";
import { POST as progressRoute } from "@/app/api/projects/[id]/work-items/[workItemId]/progress/route";
import { POST as publicAcceptRoute } from "@/app/api/public/amendment/[token]/accept/route";
import { POST as publicSignRoute } from "@/app/api/public/completion/[token]/sign/route";
import { GET as quotePdfRoute } from "@/app/api/quotes/[id]/pdf/route";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Loose = Record<string, any>;
type Handler = (req: never, ctx: never) => Promise<Response>;

const NOW = new Date("2026-12-04T10:00:00Z");
let W: BillingWorld;
let quoteId: string;
let storageDir = "";
const originalStorageDir = process.env.LOCAL_STORAGE_DIR;

async function call(handler: Handler, url: string, method: string, body: unknown, params: Record<string, string>, headers: Record<string, string> = {}) {
  const request = new NextRequest(new URL(url, "http://localhost"), {
    method,
    headers: { ...(body === undefined ? {} : { "content-type": "application/json" }), "user-agent": "Vitest/T2", ...headers },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const response = await handler(request as never, { params: Promise.resolve(params) } as never);
  const isJson = (response.headers.get("content-type") ?? "").includes("json");
  const raw = Buffer.from(await response.arrayBuffer());
  return { status: response.status, body: isJson ? (JSON.parse(raw.toString("utf8")) as Loose) : null, raw, text: isJson ? raw.toString("utf8") : "" };
}

const pid = () => String(W.projectId);
const as = (user: SessionUser) => {
  session.user = user;
};

async function issue(body: Record<string, unknown>) {
  as(W.admin);
  const result = await call(issueRoute, `/api/projects/${pid()}/billing/issue`, "POST", body, { id: pid() });
  expect(result.status, result.text).toBe(201);
  return result.body!.item as { _id: string; invoiceNumber: string; invoiceKind: string; totals: { totalExcludingTax: number; totalVat: number; totalIncludingTax: number } };
}

async function summary() {
  as(W.admin);
  const result = await call(summaryRoute, `/api/projects/${pid()}/billing/summary`, "GET", undefined, { id: pid() });
  expect(result.status, result.text).toBe(200);
  return result.body!.item as Loose;
}

async function quotePdfSha(): Promise<string> {
  as(W.admin);
  vi.setSystemTime(NOW); // the PDF creation date comes from the clock: same instant for both renders
  const result = await call(quotePdfRoute, `/api/quotes/${quoteId}/pdf?locale=fr`, "GET", undefined, { id: quoteId });
  expect(result.status).toBe(200);
  expect(result.raw.subarray(0, 5).toString()).toBe("%PDF-");
  return createHash("sha256").update(result.raw).digest("hex");
}

async function readStored(key: string): Promise<Buffer> {
  const stream = await getStorageDriver().getObjectStream(key);
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(Buffer.from(chunk as Buffer));
  return Buffer.concat(chunks);
}

beforeAll(async () => {
  storageDir = await mkdtemp(path.join(os.tmpdir(), "roby-m07-t2-chain-"));
  process.env.LOCAL_STORAGE_DIR = storageDir;
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  await startMongo();
});

afterAll(async () => {
  await stopMongo();
  vi.useRealTimers();
  if (originalStorageDir === undefined) delete process.env.LOCAL_STORAGE_DIR;
  else process.env.LOCAL_STORAGE_DIR = originalStorageDir;
  await rm(storageDir, { recursive: true, force: true });
});

beforeEach(async () => {
  await clearDb();
  await Promise.all([Invoice.init(), Amendment.init(), CompletionReport.init(), DocumentModel.init(), WorkItem.init(), ProgressEntry.init()]);
  resetMemoryRateLimits();
  clearOutbox();
  vi.setSystemTime(NOW);
  W = await buildBillingWorld();
  // The project comes from an accepted quote (WI-1 = its line) and the technician is on the team.
  const quote = await makeQuote({
    userId: W.admin.id,
    companyId: W.companyId,
    client: W.client,
    status: "accepted",
    sequence: 1,
    lines: [{ name: "Étanchéité toiture-terrasse", unit: "m²", quantity: 100, unitPriceExcludingTax: 10000, vatRate: 17 }],
  });
  quoteId = String(quote._id);
  await Project.updateOne({ _id: W.projectId }, { $set: { sourceQuoteId: quote._id, teamUserIds: [new mongoose.Types.ObjectId(W.technician.id)], supervisorId: new mongoose.Types.ObjectId(W.manager.id) } });
  await WorkItem.updateOne({ _id: W.wi1 }, { $set: { sourceQuoteId: quote._id, source: "quote", originalContractQuantity: 100 } });
});

describe("§5.1 through every M07 route (progress → amendment → billing → credit note → completion archive)", () => {
  it("FAC-2026-001…004, AVN-2026-001, AV-2026-001 to the cent; quote doc + PDF unchanged; ONE archive on the project and the client", async () => {
    // Step 1: advance 30 %.
    const advance = await issue({ kind: "advance", mode: "percent", value: 30 });
    expect(advance).toMatchObject({ invoiceNumber: "FAC-2026-001", invoiceKind: "advance", totals: { totalExcludingTax: 300000, totalVat: 51000, totalIncludingTax: 351000 } });

    // Step 2: the technician records 40 % on the progress route → progress #1.
    as(W.technician);
    const recorded = await call(progressRoute, `/api/projects/${pid()}/work-items/${W.wi1}/progress`, "POST", { mode: "percent", value: 40 }, { id: pid(), workItemId: String(W.wi1) });
    expect(recorded.status, recorded.text).toBe(201);
    expect(recorded.body!.entry).toMatchObject({ cumulativeQuantity: 40, cumulativePercent: 40 });
    const p1 = await issue({ kind: "progress" });
    expect(p1).toMatchObject({ invoiceNumber: "FAC-2026-002", invoiceKind: "progress", totals: { totalExcludingTax: 280000, totalVat: 47600, totalIncludingTax: 327600 } });
    expect((await WorkItem.findOne({ _id: W.wi1 }).lean<Loose>())!.invoicedQuantity).toBe(40);

    // Step 3: amendment priced by the manager, sent, accepted by the customer on the public link.
    const quoteBefore = await Quote.findOne({ _id: quoteId }).lean();
    const quoteShaBefore = await quotePdfSha();
    as(W.manager);
    const created = await call(createAmendmentRoute, `/api/projects/${pid()}/amendments`, "POST", { title: "Drainage supplémentaire", lines: [{ action: "add", description: "Extra drainage", unit: "u", quantityDelta: 12, unitPriceExclTax: 10000, vatRate: 17 }] }, { id: pid() });
    expect(created.status, created.text).toBe(201);
    const amendmentId = String(created.body!.item._id);
    const sent = await call(sendAmendmentRoute, "/x", "POST", {}, { id: pid(), amendmentId });
    expect(sent.status, sent.text).toBe(200);
    expect(sent.body!.item).toMatchObject({ status: "sent", number: "AVN-2026-001", totals: { netExclTax: 120000, vat: 20400, netInclTax: 140400 } });
    const mail = getOutbox().at(-1)!;
    expect(mail.to).toContain("client@billing.test");
    const token = /\/amendment\/([A-Za-z0-9_-]{43})/.exec(mail.text ?? "")![1];
    session.user = null; // public: no session at all
    const accepted = await call(publicAcceptRoute, "/x", "POST", { signerName: "Marie Client", signatureDataUrl: SIGNATURE_DATA_URL }, { token }, { "x-forwarded-for": "203.0.113.30" });
    expect(accepted.status, accepted.text).toBe(200);
    const wi2 = await WorkItem.findOne({ projectId: W.projectId, source: "amendment" }).lean<Loose>();
    expect(wi2).toMatchObject({ number: "A1.1", contractQuantity: 12, originalContractQuantity: 0, unitPriceExcludingTax: 10000, vatRate: 17 });
    expect(String(wi2!.sourceAmendmentId)).toBe(amendmentId);
    // The original quote is never modified: the stored document and its rendered PDF are byte-identical.
    expect(await Quote.findOne({ _id: quoteId }).lean()).toEqual(quoteBefore);
    expect(await quotePdfSha()).toBe(quoteShaBefore);
    expect(await summary()).toMatchObject({ C0: 1000000, A: 120000, CT: 1120000 });

    // Step 4: the technician saves WI-1 75 % and WI-2 9 u in ONE batch → progress #2.
    as(W.technician);
    const batch = await call(batchRoute, `/api/projects/${pid()}/progress/batch`, "POST", { entries: [{ workItemId: String(W.wi1), mode: "percent", value: 75 }, { workItemId: String(wi2!._id), mode: "quantity", value: "9" }] }, { id: pid() });
    expect(batch.status, batch.text).toBe(201);
    expect(batch.body!.entries).toHaveLength(2);
    const p2 = await issue({ kind: "progress" });
    expect(p2).toMatchObject({ invoiceNumber: "FAC-2026-003", invoiceKind: "progress", totals: { totalExcludingTax: 322143, totalVat: 54764, totalIncludingTax: 376907 } });
    const p2Doc = await Invoice.findOne({ _id: p2._id }).lean<Loose>();
    expect(p2Doc!.advanceRecovery).toMatchObject({ amountExclTax: 117857 });
    expect(p2Doc!.progressLines.map((line: Loose) => [line.number, line.previousQuantity, line.cumulativeQuantity, line.thisAmountExclTax])).toEqual([
      ["1.1", 40, 75, 350000],
      ["A1.1", 0, 9, 90000],
    ]);

    // Payments → the §5.1 "after step 4" block.
    await recordPayment(W, advance._id, 351000);
    await recordPayment(W, p1._id, 327600);
    await recordPayment(W, p2._id, 200000);
    expect(await summary()).toMatchObject({ CT: 1120000, A: 120000, W: 840000, I: 902143, WB: 840000, REC: 237857, ADV: 300000, INV_TTC: 1055507, PAID: 878600, OUT: 176907, R: 217857, WNI: 0 });

    // Step 5: everything done (one more batch) → final.
    as(W.technician);
    const done = await call(batchRoute, `/api/projects/${pid()}/progress/batch`, "POST", { entries: [{ workItemId: String(W.wi1), mode: "percent", value: 100 }, { workItemId: String(wi2!._id), mode: "percent", value: 100 }] }, { id: pid() });
    expect(done.status, done.text).toBe(201);
    const final = await issue({ kind: "final" });
    expect(final).toMatchObject({ invoiceNumber: "FAC-2026-004", invoiceKind: "final", totals: { totalExcludingTax: 217857, totalVat: 37036, totalIncludingTax: 254893 } });
    const issued = await Invoice.find({ companyId: W.companyId, invoiceKind: { $ne: "credit_note" } }).sort({ invoiceNumberSequence: 1 }).lean<Loose[]>();
    expect(issued.map((row) => [row.invoiceNumber, row.invoiceKind])).toEqual([
      ["FAC-2026-001", "advance"],
      ["FAC-2026-002", "progress"],
      ["FAC-2026-003", "progress"],
      ["FAC-2026-004", "final"],
    ]);
    expect(issued.reduce((sum, row) => sum + row.totalExcludingTax, 0)).toBe(1120000);
    expect(issued.reduce((sum, row) => sum + row.totalIncludingTax, 0)).toBe(1310400);
    expect(await summary()).toMatchObject({ I: 1120000, R: 0, REC: 300000, ADV: 300000, WB: 1120000, W: 1120000, WNI: 0, percentComplete: 100 });

    // Credit note 2 m² on progress #1 → AV-2026-001, WI-1 invoiced 100 → 98 (D10), R = WNI = 200.00.
    as(W.admin);
    const credit = await call(creditNoteRoute, `/api/invoices/${p1._id}/credit-note`, "POST", { lines: [{ workItemId: String(W.wi1), quantity: 2 }], reason: "Surface remesurée" }, { id: p1._id });
    expect(credit.status, credit.text).toBe(201);
    expect(credit.body!.item).toMatchObject({ invoiceNumber: "AV-2026-001", totals: { totalExcludingTax: 20000, totalVat: 3400, totalIncludingTax: 23400 } });
    expect((await WorkItem.findOne({ _id: W.wi1 }).lean<Loose>())!.invoicedQuantity).toBe(98);
    expect(await summary()).toMatchObject({ I: 1100000, R: 20000, WB: 1100000, WNI: 20000, INV_TTC: 1310400 - 23400 });

    // Completion report: created, sent, signed remotely by the customer.
    as(W.manager);
    const report = await call(createReportRoute, `/api/projects/${pid()}/completion-reports`, "POST", {}, { id: pid() });
    expect(report.status, report.text).toBe(201);
    const reportId = String(report.body!.item._id);
    const stored = await CompletionReport.findOne({ _id: reportId }).lean<Loose>();
    expect(stored!.workSnapshot.map((line: Loose) => [line.number, line.contractQuantity, line.completedQuantity, line.contractAmountExclTax])).toEqual([
      ["1.1", 100, 100, 1000000],
      ["A1.1", 12, 12, 120000],
    ]);
    expect(stored!.amendmentSnapshot.map((row: Loose) => row.number)).toEqual(["AVN-2026-001"]);
    const sentReport = await call(sendRemoteRoute, "/x", "POST", {}, { id: pid(), reportId });
    expect(sentReport.status, sentReport.text).toBe(200);
    const completionToken = String(sentReport.body!.link).split("/completion/")[1];
    session.user = null;
    const signed = await call(publicSignRoute, "/x", "POST", { signerName: "Marie Client", signatureDataUrl: SIGNATURE_DATA_URL }, { token: completionToken }, { "x-forwarded-for": "203.0.113.31" });
    expect(signed.status, signed.text).toBe(200);

    // M07-D17: ONE immutable archive per signed record (amendment + completion report), each carrying project + client.
    const signedReport = await CompletionReport.findOne({ _id: reportId }).lean<Loose>();
    expect(signedReport!.status).toBe("signed");
    const pdf = await readStored(signedReport!.pdfStorageKey);
    expect(createHash("sha256").update(pdf).digest("hex")).toBe(signedReport!.pdfSha256);
    const archives = await DocumentModel.find({ companyId: W.companyId, immutable: true }).lean<Loose[]>();
    expect(archives).toHaveLength(2);
    const completionArchive = archives.find((doc) => doc.versions[0].storageKey === signedReport!.pdfStorageKey)!;
    expect(completionArchive).toBeTruthy();
    expect(String(completionArchive.projectId)).toBe(pid());
    expect(String(completionArchive.clientId)).toBe(String(W.client._id));
    expect(completionArchive.versions).toHaveLength(1);
    expect(completionArchive.versions[0]).toMatchObject({ sha256: signedReport!.pdfSha256, size: pdf.length, mimeType: "application/pdf" });
    expect(String(signedReport!.archivedDocumentIds.project)).toBe(String(completionArchive._id));
    expect(String(signedReport!.archivedDocumentIds.client)).toBe(String(completionArchive._id));
    const amendmentRow = await Amendment.findOne({ _id: amendmentId }).lean<Loose>();
    const amendmentArchive = archives.find((doc) => doc.versions[0].storageKey === amendmentRow!.signedPdfStorageKey)!;
    expect(String(amendmentArchive.projectId)).toBe(pid());
    expect(String(amendmentArchive.clientId)).toBe(String(W.client._id));
    expect(amendmentArchive.versions[0].sha256).toBe(amendmentRow!.signedPdfSha256);

    // Both archives are listed in the project's documents AND in the client's documents.
    as(W.admin);
    for (const query of [`projectId=${pid()}`, `clientId=${String(W.client._id)}`]) {
      const listed = await call(documentsRoute, `/api/documents?${query}`, "GET", undefined, {});
      expect(listed.status, listed.text).toBe(200);
      const ids = (listed.body!.items as Loose[]).map((row) => String(row._id));
      expect(ids, query).toEqual(expect.arrayContaining([String(completionArchive._id), String(amendmentArchive._id)]));
    }

    // Nothing in this chain changed the quote either.
    expect(await Quote.findOne({ _id: quoteId }).lean()).toEqual(quoteBefore);
  });
});
