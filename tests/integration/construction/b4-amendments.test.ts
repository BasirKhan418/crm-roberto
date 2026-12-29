/**
 * M07/B4 (T2): amendments through the REAL route handlers (session mocked) on a real replica set: field report
 * (status forced "reported", prices ignored, photos of this project, managers notified), manager drafts priced
 * server-side (M07-D9: remove / modify at the work item's price), REMOVAL_EXCEEDS_UNINVOICED at PATCH and at send,
 * mass assignment ignored, send (number allocated once in the claim transaction, contract snapshot incl. VAT, PDF
 * stored + sha256, token hash only, email with the link + PDF), the public link (no internal data, 404 / 409 / 410 /
 * 400 / 429), accept in ONE transaction (work items + CT per §5.1 step 3, new items A<seq>.<n>, full removal →
 * "removed", the original quote deep-equal before / after, signed PDF written once + immutable contract Document on
 * the project and the client), the concurrent double accept (barrier: exactly one 200, the other 409), refuse
 * (work items untouched), cancel invalidation, the expiry pass (idempotent) + re-open keeping the number, money
 * hidden without projectFinancials:view, index usage.
 */
import { createHash } from "crypto";

import mongoose from "mongoose";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import Amendment from "@/db/models/Amendment";
import AuditLog from "@/db/models/AuditLog";
import Client from "@/db/models/Client";
import Company from "@/db/models/Company";
import Counter from "@/db/models/Counter";
import DocumentModel from "@/db/models/Document";
import Notification from "@/db/models/Notification";
import ProjectMedia from "@/db/models/ProjectMedia";
import Quote from "@/db/models/Quote";
import WorkItem from "@/db/models/WorkItem";
import { amendmentListQuery } from "@/db/repository/amendment";
import { amendmentTokenQuery } from "@/db/repository/amendment-public";
import { addDays, businessToday, dayDate } from "@/lib/calendar/view";
import { runAmendmentExpiryPass } from "@/lib/cron/amendment-expiry-pass";
import { computeProjectFinancials, contractTotalFromWorkItems, type FinanceWorkItem } from "@/lib/construction/project-finance";
import { timelineQueries } from "@/lib/projects/timeline";
import { resetMemoryRateLimits } from "@/lib/rate-limit";
import { getStorageDriver } from "@/lib/storage/driver";
import { clearOutbox, getOutbox } from "@/lib/testing/outbox";
import { expectIndexUsed } from "@/tests/setup/index-usage";
import { makeAmendment, makeProjectMedia } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import type { SessionUser } from "../custom-fields/helpers";
import { overridePermissions } from "../materials/helpers";
import { allKeys, buildConstructionWorld, call, signatureDataUrl, type ConstructionWorld } from "./b34-helpers";

const session: { user: SessionUser | null } = { user: null };
vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

import { GET as listRoute, POST as createRoute } from "@/app/api/projects/[id]/amendments/route";
import { POST as reportRoute } from "@/app/api/projects/[id]/amendments/report/route";
import { DELETE as deleteRoute, GET as getRoute, PATCH as patchRoute } from "@/app/api/projects/[id]/amendments/[amendmentId]/route";
import { POST as sendRoute } from "@/app/api/projects/[id]/amendments/[amendmentId]/send/route";
import { POST as cancelRoute } from "@/app/api/projects/[id]/amendments/[amendmentId]/cancel/route";
import { POST as reopenRoute } from "@/app/api/projects/[id]/amendments/[amendmentId]/reopen/route";
import { GET as pdfRoute } from "@/app/api/projects/[id]/amendments/[amendmentId]/pdf/route";
import { GET as publicGetRoute } from "@/app/api/public/amendment/[token]/route";
import { GET as publicPdfRoute } from "@/app/api/public/amendment/[token]/pdf/route";
import { POST as publicAcceptRoute } from "@/app/api/public/amendment/[token]/accept/route";
import { POST as publicRefuseRoute } from "@/app/api/public/amendment/[token]/refuse/route";
import { GET as timelineRoute } from "@/app/api/projects/[id]/timeline/route";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Loose = Record<string, any>;
let W: ConstructionWorld;
let signature: string;
const as = (user: SessionUser) => {
  session.user = user;
};
const oid = (id: string) => new mongoose.Types.ObjectId(id);
const year = businessToday().slice(0, 4);
const MONEY = ["unitPriceExclTax", "vatRate", "totalExclTax", "vatAmount", "totalInclTax", "totals", "contractTotalsBefore", "contractTotalsAfter", "netExclTax"];
const ADD_DRAINAGE = { action: "add", description: "Extra drainage", unit: "u", quantityDelta: 12, unitPriceExclTax: 10000, vatRate: 17 };

const amendmentParams = (amendmentId: string, projectId = W.projectA) => ({ id: projectId, amendmentId });
const create = (body: Record<string, unknown>, projectId = W.projectA) => call(createRoute, `/api/projects/${projectId}/amendments`, "POST", body, { id: projectId });
const report = (body: Record<string, unknown>, projectId = W.projectA) => call(reportRoute, `/api/projects/${projectId}/amendments/report`, "POST", body, { id: projectId });
const patch = (amendmentId: string, body: Record<string, unknown>) => call(patchRoute, "/x", "PATCH", body, amendmentParams(amendmentId));
const send = (amendmentId: string, body: Record<string, unknown> = {}) => call(sendRoute, "/x", "POST", body, amendmentParams(amendmentId));
const cancel = (amendmentId: string) => call(cancelRoute, "/x", "POST", {}, amendmentParams(amendmentId));
const publicGet = (token: string) => call(publicGetRoute, "/x", "GET", undefined, { token });
const accept = (token: string, body?: Record<string, unknown>) => call(publicAcceptRoute, "/x", "POST", body ?? { signerName: "Marie Client", signatureDataUrl: signature }, { token });
const refuse = (token: string, reason = "Trop cher") => call(publicRefuseRoute, "/x", "POST", { reason }, { token });

/** The raw token of the last amendment email (only its hash is stored). */
function lastToken(): string {
  const message = getOutbox().at(-1);
  const match = /\/amendment\/([A-Za-z0-9_-]{43})/.exec(message?.text ?? "");
  if (!match) throw new Error("no amendment link in the outbox");
  return match[1];
}

async function sentDraft(lines: Array<Record<string, unknown>> = [ADD_DRAINAGE], extra: Record<string, unknown> = {}): Promise<{ id: string; token: string; body: Record<string, unknown> }> {
  as(W.manager);
  const created = await create({ title: "Extra drainage", description: "Rainwater outlet", lines, ...extra });
  expect(created.status, created.text).toBe(201);
  const sent = await send(created.body.item._id);
  expect(sent.status, sent.text).toBe(200);
  return { id: created.body.item._id, token: lastToken(), body: sent.body.item };
}

type ItemRow = FinanceWorkItem & { _id: mongoose.Types.ObjectId };
async function financeItems(projectId = W.projectA): Promise<ItemRow[]> {
  const rows = await WorkItem.find({ projectId: oid(projectId) }).sort({ order: 1 }).lean<Array<Record<string, unknown> & { _id: mongoose.Types.ObjectId }>>();
  return rows.map((row) => ({
    _id: row._id,
    id: String(row._id),
    kind: row.kind as string,
    status: row.status as string,
    source: row.source as string,
    number: row.number as string,
    contractQuantity: row.contractQuantity as number,
    originalContractQuantity: row.originalContractQuantity as number | null,
    unitPriceExclTax: row.unitPriceExcludingTax as number,
    vatRate: row.vatRate as number,
    completedQuantity: row.completedQuantity as number,
    invoicedQuantity: row.invoicedQuantity as number,
  }));
}
async function contractTotal(projectId = W.projectA) {
  const items = await financeItems(projectId);
  const amendments = await Amendment.find({ projectId: oid(projectId), status: "accepted" }).lean<Array<{ _id: mongoose.Types.ObjectId; status: string; totals: { netExclTax: number } }>>();
  const financials = computeProjectFinancials({ workItems: items, amendments: amendments.map((row) => ({ id: String(row._id), status: row.status, netExclTax: row.totals.netExclTax })), invoices: [], creditNotes: [], payments: [] });
  return { CT: financials.CT, fromItems: contractTotalFromWorkItems(items), C0: financials.C0, A: financials.A };
}

beforeAll(async () => {
  await startMongo();
  signature = await signatureDataUrl();
});
afterAll(stopMongo);
beforeEach(async () => {
  await clearDb();
  resetMemoryRateLimits();
  clearOutbox();
  W = await buildConstructionWorld();
  session.user = W.manager;
});

describe("field report", () => {
  it("technician: status forced 'reported', prices / status / number ignored, photos linked, managers notified", async () => {
    const photo = await makeProjectMedia({ companyId: W.A.companyId, projectId: W.projectA, uploadedBy: W.technician.id, category: "unexpected" });
    as(W.technician);
    const response = await report({
      title: "Fissure en façade",
      description: "2 m sous la fenêtre",
      mediaIds: [String(photo._id)],
      suggestedLines: [{ description: "Reprise fissure", unit: "m", quantity: "2,5", unitPriceExclTax: 99999 }],
      status: "accepted",
      number: "AVN-HACK-001",
      lines: [ADD_DRAINAGE],
      totals: { netExclTax: 1 },
      companyId: String(W.B.companyId),
    });
    expect(response.status, response.text).toBe(201);
    const item = response.body.item;
    expect(item).toMatchObject({ status: "reported", origin: "field_report", number: null, lines: [], reportMediaIds: [String(photo._id)], reportedBy: { _id: W.technician.id }, suggestedLines: [{ description: "Reprise fissure", unit: "m", quantity: 2.5 }] });
    for (const key of MONEY) expect(allKeys(response.body).has(key), key).toBe(false);
    const stored = await Amendment.findOne({ _id: item._id }).lean<{ companyId: mongoose.Types.ObjectId; totals: { netExclTax: number }; suggestedLines: Array<Record<string, unknown>> }>();
    expect(String(stored!.companyId)).toBe(String(W.A.companyId));
    expect(stored!.totals.netExclTax).toBe(0);
    // Client spec 21 Dec 2026 §3.4: the line has a price field now, but a user without « voir les prix » never sets it.
    expect(stored!.suggestedLines[0].unitPriceExclTax ?? null).toBeNull();
    expect((await ProjectMedia.findOne({ _id: photo._id }).lean<{ linkedAmendmentId: mongoose.Types.ObjectId }>())!.linkedAmendmentId.toString()).toBe(item._id);
    const notified = await Notification.find({ type: "amendment_reported" }).lean<Array<{ userId: mongoose.Types.ObjectId }>>();
    expect(notified.map((row) => String(row.userId)).sort()).toEqual([W.A.admin.id, W.manager.id].sort());
    expect(await AuditLog.countDocuments({ entityType: "amendment", entityId: item._id, action: "created" })).toBe(1);
  });

  it("technician: other project's photo 400; unassigned technician 404; cannot create a priced draft, edit, send or delete (403)", async () => {
    const other = await makeProjectMedia({ companyId: W.A.companyId, projectId: W.otherProjectA, uploadedBy: W.manager.id });
    as(W.technician);
    const badMedia = await report({ title: "X", mediaIds: [String(other._id)] });
    expect(badMedia.status).toBe(400);
    expect(badMedia.body.fieldErrors).toHaveProperty("mediaIds");
    expect((await create({ title: "Draft", lines: [ADD_DRAINAGE] })).status).toBe(403);
    const reported = await report({ title: "Report" });
    for (const response of [await patch(reported.body.item._id, { title: "x" }), await send(reported.body.item._id), await cancel(reported.body.item._id), await call(deleteRoute, "/x", "DELETE", undefined, amendmentParams(reported.body.item._id))]) {
      expect(response.status).toBe(403);
    }
    as(W.outsider);
    expect((await report({ title: "Outsider" })).status).toBe(404);
    as(W.standard);
    expect((await report({ title: "Standard" })).status).toBe(403);
  });
});

describe("drafts and pricing", () => {
  it("lines priced server-side: add at the given price, remove / modify at the work item's own price (client price ignored)", async () => {
    const response = await create({
      title: "Changes",
      lines: [
        ADD_DRAINAGE,
        { action: "remove", workItemId: W.wi3, quantityDelta: -5.5, unitPriceExclTax: 1, vatRate: 0 },
        { action: "modify_quantity", workItemId: W.wi2, quantityDelta: 2, unitPriceExclTax: 1 },
      ],
    });
    expect(response.status, response.text).toBe(201);
    const lines = response.body.item.lines;
    expect(lines[0]).toMatchObject({ action: "add", unitPriceExclTax: 10000, vatRate: 17, totalExclTax: 120000, vatAmount: 20400, totalInclTax: 140400 });
    // 35.5 → 30 m² at 22.50: lineValue(30) − lineValue(35.5) = 67500 − 79875 = −12375; VAT 3 % = −371.25 → −371.
    expect(lines[1]).toMatchObject({ action: "remove", number: "1.3", description: "Peinture", unit: "m²", unitPriceExclTax: 2250, vatRate: 3, totalExclTax: -12375, vatAmount: -371 });
    expect(lines[2]).toMatchObject({ action: "modify_quantity", unitPriceExclTax: 12000, vatRate: 8, totalExclTax: 24000, vatAmount: 1920 });
    expect(response.body.item.totals).toEqual({ netExclTax: 120000 - 12375 + 24000, vat: 20400 - 371 + 1920, netInclTax: 120000 - 12375 + 24000 + 20400 - 371 + 1920 });
    expect(response.body.item.status).toBe("draft");
  });

  it("400 / 409 on lines: unknown / other project item, section, removal beyond the uninvoiced quantity, empty add", async () => {
    await WorkItem.updateOne({ _id: W.wi1 }, { $set: { invoicedQuantity: 60 } });
    const exceeds = await create({ title: "x", lines: [{ action: "remove", workItemId: W.wi1, quantityDelta: -50 }] });
    expect(exceeds.status).toBe(409);
    expect(exceeds.body).toMatchObject({ message: "__i18n__:amendments.removalExceedsUninvoiced", code: "REMOVAL_EXCEEDS_UNINVOICED", field: "lines.0.quantityDelta" });
    expect((await create({ title: "x", lines: [{ action: "remove", workItemId: W.wi1, quantityDelta: -40 }] })).status).toBe(201);
    const foreign = await create({ title: "x", lines: [{ action: "remove", workItemId: W.wiB, quantityDelta: -1 }] });
    expect(foreign.status).toBe(400);
    expect(foreign.body.fieldErrors).toHaveProperty("lines.0.workItemId");
    const section = await create({ title: "x", lines: [{ action: "modify_quantity", workItemId: W.section, quantityDelta: 1 }] });
    expect(section.body.message).toBe("__i18n__:amendments.workItemNotBillable");
    const add = await create({ title: "x", lines: [{ action: "add", quantityDelta: 0 }] });
    expect(add.body.fieldErrors).toHaveProperty("lines.0.description");
    expect(add.body.fieldErrors).toHaveProperty("lines.0.quantityDelta");
    expect((await create({ title: "x", validUntil: addDays(businessToday(), -1) })).body.fieldErrors).toHaveProperty("validUntil");
  });

  it("PATCH: a priced report becomes a draft; mass assignment of status / number / totals / signing / companyId ignored; removal check at PATCH", async () => {
    as(W.technician);
    const reported = (await report({ title: "Report" })).body.item;
    as(W.manager);
    const titleOnly = await patch(reported._id, { title: "Renamed" });
    expect(titleOnly.body.item).toMatchObject({ title: "Renamed", status: "reported" });
    const priced = await patch(reported._id, {
      lines: [ADD_DRAINAGE],
      status: "accepted",
      number: "AVN-1999-999",
      totals: { netExclTax: 1, vat: 1, netInclTax: 2 },
      signing: { tokenHash: "x", decision: "accepted" },
      companyId: String(W.B.companyId),
      appliedAt: new Date().toISOString(),
    });
    expect(priced.status, priced.text).toBe(200);
    expect(priced.body.item).toMatchObject({ status: "draft", number: null, totals: { netExclTax: 120000, vat: 20400, netInclTax: 140400 }, signing: { decision: null }, appliedAt: null });
    const raw = await Amendment.findOne({ _id: reported._id }).lean<{ companyId: mongoose.Types.ObjectId; signing: { tokenHash: string | null } }>();
    expect(String(raw!.companyId)).toBe(String(W.A.companyId));
    expect(raw!.signing.tokenHash).toBeNull();
    await WorkItem.updateOne({ _id: W.wi1 }, { $set: { invoicedQuantity: 95 } });
    const exceeds = await patch(reported._id, { lines: [{ action: "remove", workItemId: W.wi1, quantityDelta: -10 }] });
    expect(exceeds.status).toBe(409);
  });

  it("without projectFinancials:view: no money in responses and lines are not writable (dropped)", async () => {
    await overridePermissions(W.A, "manager", "projectFinancials", { canView: false });
    const created = await create({ title: "Hidden money", lines: [ADD_DRAINAGE] });
    expect(created.status).toBe(201);
    for (const key of MONEY) expect(allKeys(created.body).has(key), key).toBe(false);
    expect(created.body.item.lines).toEqual([]);
    const sent = await send(created.body.item._id);
    expect(sent.status).toBe(403);
    expect(sent.body.message).toBe("__i18n__:amendments.financialsRequired");
    const list = await call(listRoute, "/x", "GET", undefined, { id: W.projectA });
    for (const key of MONEY) expect(allKeys(list.body).has(key), key).toBe(false);
  });

  it("DELETE: draft soft-deleted (404 afterwards); a sent amendment → 409", async () => {
    const draft = (await create({ title: "To delete" })).body.item;
    expect((await call(deleteRoute, "/x", "DELETE", undefined, amendmentParams(draft._id))).status).toBe(200);
    expect((await call(getRoute, "/x", "GET", undefined, amendmentParams(draft._id))).status).toBe(404);
    const sent = await sentDraft();
    expect((await call(deleteRoute, "/x", "DELETE", undefined, amendmentParams(sent.id))).status).toBe(409);
  });
});

describe("send", () => {
  it("number allocated once, contract snapshot incl. VAT, PDF stored with sha256, token hash only, email with the link + PDF", async () => {
    const before = await contractTotal();
    const { id, token, body } = await sentDraft();
    expect(body).toMatchObject({ status: "sent", number: `AVN-${year}-001`, hasPdf: true, pdfUrl: `/api/projects/${W.projectA}/amendments/${id}/pdf`, validUntil: addDays(businessToday(), 30) });
    const ttcBefore = 1_000_000 * 1.17 + 96_000 * 1.08 + Math.round(79_875 * 1.03);
    expect(body.contractTotalsBefore).toEqual({ exclTax: before.CT, inclTax: Math.round(ttcBefore) });
    expect(body.contractTotalsAfter).toEqual({ exclTax: before.CT + 120000, inclTax: Math.round(ttcBefore) + 140400 });
    const raw = await Amendment.findOne({ _id: id }).lean<{ numberSequence: number; pdfStorageKey: string; pdfSha256: string; signing: { tokenHash: string; tokenExpiresAt: Date }; validUntil: Date; sentTo: string[] }>();
    expect(raw!.numberSequence).toBe(1);
    expect(raw!.signing.tokenHash).toBe(createHash("sha256").update(token).digest("hex"));
    expect(JSON.stringify(raw)).not.toContain(token);
    expect(raw!.signing.tokenExpiresAt.toISOString()).toBe(dayDate(addDays(businessToday(), 31)).toISOString());
    expect(raw!.pdfStorageKey).toBe(`companies/${String(W.A.companyId)}/amendments/${W.projectA}/${id}/amendment.pdf`);
    const pdf = await readStored(raw!.pdfStorageKey);
    expect(pdf.subarray(0, 4).toString()).toBe("%PDF");
    expect(createHash("sha256").update(pdf).digest("hex")).toBe(raw!.pdfSha256);
    const client = await Client.findOne({ _id: W.clientA }).lean<{ email: string }>();
    const message = getOutbox().at(-1)!;
    expect(message.to).toEqual([client!.email]);
    expect(message.subject).toContain(`AVN-${year}-001`);
    expect(message.attachments).toEqual([expect.objectContaining({ filename: `AVN-${year}-001.pdf`, contentType: "application/pdf" })]);
    expect(JSON.stringify(body)).not.toContain("companies/");
    // A second send → 409; the PDF route redirects (≤ 300 s), never returns the key.
    expect((await send(id)).status).toBe(409);
    const download = await call(pdfRoute, "/x", "GET", undefined, amendmentParams(id));
    expect(download.status).toBe(302);
    expect(download.headers.get("location")).toMatch(/expires=\d+/);
    expect((await call(pdfRoute, "/x?version=signed", "GET", undefined, amendmentParams(id))).status).toBe(404);
  });

  it("409 empty / removal exceeding the uninvoiced quantity at send (no number consumed); 400 no recipient / past validity; recipients + message", async () => {
    const empty = (await create({ title: "Empty" })).body.item;
    expect((await send(empty._id)).body.message).toBe("__i18n__:amendments.empty");
    const removal = (await create({ title: "Removal", lines: [{ action: "remove", workItemId: W.wi1, quantityDelta: -50 }] })).body.item;
    await WorkItem.updateOne({ _id: W.wi1 }, { $set: { invoicedQuantity: 60 } });
    const exceeds = await send(removal._id);
    expect(exceeds.status).toBe(409);
    expect(exceeds.body.code).toBe("REMOVAL_EXCEEDS_UNINVOICED");
    expect((await Amendment.findOne({ _id: removal._id }).lean<{ status: string; number: string | null }>())).toMatchObject({ status: "draft", number: null });
    expect(await Counter.countDocuments({ key: `amendment:${year}` })).toBe(0);

    await Client.updateOne({ _id: W.clientA }, { $set: { email: "" } });
    const draft = (await create({ title: "No recipient", lines: [ADD_DRAINAGE] })).body.item;
    const noRecipient = await send(draft._id);
    expect(noRecipient.status).toBe(400);
    expect(noRecipient.body.fieldErrors).toHaveProperty("recipients");
    expect((await send(draft._id, { recipients: ["a@b.test"], validUntil: addDays(businessToday(), -1) })).body.fieldErrors).toHaveProperty("validUntil");
    const ok = await send(draft._id, { recipients: ["Site@Customer.test", "boss@customer.test"], message: "Merci de valider", validUntil: addDays(businessToday(), 5) });
    expect(ok.status, ok.text).toBe(200);
    expect(ok.body.item).toMatchObject({ number: `AVN-${year}-001`, sentTo: ["site@customer.test", "boss@customer.test"], validUntil: addDays(businessToday(), 5) });
    // Client spec 21 Dec 2026 §1.3 (G3): the first address signs (link), the other gets a copy without the link.
    const [mainMail, copyMail] = getOutbox().slice(-2);
    expect(mainMail.to).toEqual(["site@customer.test"]);
    expect(mainMail.text).toContain("Merci de valider");
    expect(mainMail.text).toMatch(/\/amendment\/[A-Za-z0-9_-]+/);
    expect(copyMail.to).toEqual(["boss@customer.test"]);
    expect(copyMail.text).toContain("Merci de valider");
    expect(copyMail.text).not.toMatch(/\/amendment\/[A-Za-z0-9_-]+/);
  });
});

async function readStored(key: string): Promise<Buffer> {
  const stream = await getStorageDriver().getObjectStream(key);
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(Buffer.from(chunk as Uint8Array));
  return Buffer.concat(chunks);
}

describe("public link and acceptance", () => {
  it("GET: what the customer needs, nothing internal (no user, notes, ids of people, storage key); presigned PDF ≤ 300 s", async () => {
    const { token } = await sentDraft();
    const response = await publicGet(token);
    expect(response.status, response.text).toBe(200);
    expect(response.body).toMatchObject({ state: "open", project: { number: "PRJ-A-1", name: "Résidence Test" }, amendment: { number: `AVN-${year}-001`, title: "Extra drainage", status: "sent", totals: { netExclTax: 120000, vat: 20400, netInclTax: 140400 } } });
    expect(response.body.company.name).toBe("Alpha Construction SARL");
    // Client report 29 Dec 2026: the page holds an address of ours; the storage link is made at the click, each time.
    expect(response.body.pdfUrl).toBe(`/api/public/amendment/${token}/pdf`);
    const openPdf = async (value: string) => publicPdfRoute(new NextRequest(`http://localhost/api/public/amendment/${value}/pdf`), { params: Promise.resolve({ token: value }) });
    const opened = await openPdf(token);
    expect(opened.status).toBe(302);
    expect((await openPdf("x".repeat(43))).status).toBe(404);
    const expires = Number(/expires=(\d+)/.exec(opened.headers.get("location") ?? "")![1]);
    expect(expires - Math.floor(Date.now() / 1000)).toBeLessThanOrEqual(300);
    const keys = allKeys(response.body);
    for (const key of ["companyId", "createdBy", "reportedBy", "suggestedLines", "workItemId", "sentTo", "tokenHash", "pdfStorageKey", "signatureStorageKey", "_id", "ip", "userAgent"]) expect(keys.has(key), key).toBe(false);
    expect(response.text).not.toContain(W.manager.email);
    // No storage key anywhere in the page.
    expect(response.text).not.toContain("companies/");
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("accept: ONE transaction applies the work items (CT per §5.1 step 3), new item A1.1 after the last item, removal → 'removed'; quote untouched; signed PDF archived once", async () => {
    const quoteBefore = await Quote.findOne({ _id: W.quoteA }).lean();
    const before = await contractTotal();
    const lastOrder = (await WorkItem.find({ projectId: oid(W.projectA) }).sort({ order: -1 }).limit(1).lean<Array<{ order: number }>>())[0].order;
    await WorkItem.updateOne({ _id: W.wi3 }, { $set: { completedQuantity: 5, completedPercent: 14.08, status: "in_progress" } });
    const { id, token } = await sentDraft([ADD_DRAINAGE, { action: "remove", workItemId: W.wi3, quantityDelta: -35.5 }, { action: "modify_quantity", workItemId: W.wi2, quantityDelta: -4 }]);
    const accepted = await accept(token);
    expect(accepted.status, accepted.text).toBe(200);
    expect(accepted.body).toMatchObject({ state: "accepted", amendment: { status: "accepted", decision: { decision: "accepted", signerName: "Marie Client" } } });

    const row = await Amendment.findOne({ _id: id }).lean<Loose>();
    expect(row).toMatchObject({ status: "accepted", signing: { decision: "accepted", signerName: "Marie Client" } });
    expect(row!.appliedAt).toBeInstanceOf(Date);
    expect(row!.signing.usedAt).toBeInstanceOf(Date);
    expect(row!.signing.signatureStorageKey).toBe(`companies/${String(W.A.companyId)}/amendments/${W.projectA}/${id}/signature.png`);
    const png = await readStored(row!.signing.signatureStorageKey);
    expect(png.subarray(1, 4).toString()).toBe("PNG");

    // Work items: WI-3 removed (contract 0), WI-2 8 → 4, new A1.1 12 u × 100.00 € source amendment.
    const items = await WorkItem.find({ projectId: oid(W.projectA) }).sort({ order: 1 }).lean<Array<Loose>>();
    const wi3 = items.find((entry) => String(entry._id) === W.wi3)!;
    expect(wi3).toMatchObject({ status: "removed", contractQuantity: 0, contractAmountExcludingTax: 0, originalContractQuantity: 35.5 });
    const wi2 = items.find((entry) => String(entry._id) === W.wi2)!;
    expect(wi2).toMatchObject({ contractQuantity: 4, contractAmountExcludingTax: 48000, originalContractQuantity: 8 });
    const added = items.find((entry) => entry.source === "amendment")!;
    expect(added).toMatchObject({ number: "A1.1", description: "Extra drainage", unit: "u", contractQuantity: 12, originalContractQuantity: 0, unitPriceExcludingTax: 10000, vatRate: 17, contractAmountExcludingTax: 120000, status: "not_started", sourceQuoteLineId: null, order: lastOrder + 1, kind: "item" });
    expect(String(added.sourceAmendmentId)).toBe(id);

    // CT = C0 + A, both ways (§5).
    const after = await contractTotal();
    expect(after.A).toBe(120000 - 79875 - 48000);
    expect(after.CT).toBe(before.CT + after.A);
    expect(after.fromItems).toBe(after.CT);
    expect(after.C0).toBe(before.C0);

    // The original quote is never modified.
    expect(await Quote.findOne({ _id: W.quoteA }).lean()).toEqual(quoteBefore);

    // Signed PDF written once, archived as an immutable contract Document on the project and the client.
    expect(row!.signedPdfStorageKey).toBe(`companies/${String(W.A.companyId)}/amendments/${W.projectA}/${id}/amendment-signed.pdf`);
    const signedPdf = await readStored(row!.signedPdfStorageKey);
    expect(createHash("sha256").update(signedPdf).digest("hex")).toBe(row!.signedPdfSha256);
    const documents = await DocumentModel.find({ companyId: W.A.companyId, "versions.storageKey": row!.signedPdfStorageKey }).lean<Array<Loose>>();
    expect(documents).toHaveLength(1);
    expect(documents[0]).toMatchObject({ category: "contract", immutable: true, name: `AVN-${year}-001 · Extra drainage` });
    expect(String(documents[0].projectId)).toBe(W.projectA);
    expect(String(documents[0].clientId)).toBe(String(W.clientA));
    expect(documents[0].versions[0]).toMatchObject({ sha256: row!.signedPdfSha256, mimeType: "application/pdf", size: signedPdf.length });

    // Notified (author + supervisor + managers); audited; the token is spent.
    expect((await Notification.find({ type: "amendment_accepted" }).lean<Array<{ userId: mongoose.Types.ObjectId }>>()).map((entry) => String(entry.userId)).sort()).toEqual([W.A.admin.id, W.manager.id].sort());
    expect(await AuditLog.countDocuments({ entityType: "amendment", entityId: id, action: "approved" })).toBe(1);
    const again = await accept(token);
    expect(again.status).toBe(409);
    expect(again.body).toMatchObject({ error: "already_decided", message: "__i18n__:amendments.public.alreadyDecided" });
    expect((await refuse(token)).status).toBe(409);
    // The signed PDF is downloadable through the internal route.
    expect((await call(pdfRoute, "/x?version=signed", "GET", undefined, amendmentParams(id))).status).toBe(302);
  });

  it("client list 23 Dec 2026 §4: the customer sees original, change and new total; the signed record keeps them", async () => {
    const item = (await WorkItem.findOne({ _id: W.wi2 }).lean<{ contractQuantity: number }>())!;
    const { id, token } = await sentDraft([{ action: "modify_quantity", workItemId: W.wi2, quantityDelta: -4 }, ADD_DRAINAGE]);
    const expected = { originalQuantity: item.contractQuantity, quantityBefore: item.contractQuantity, quantityDelta: -4, quantityAfter: item.contractQuantity - 4 };
    const shown = await publicGet(token);
    expect(shown.body.amendment.lines[0]).toMatchObject(expected);
    expect(shown.body.amendment.lines[1]).toMatchObject({ originalQuantity: null, quantityBefore: null, quantityAfter: null });
    expect((await accept(token)).status).toBe(200);
    const stored = await Amendment.findOne({ _id: id }).lean<{ lines: Array<Record<string, unknown>> }>();
    expect(stored!.lines[0]).toMatchObject(expected);
  });

  it("two concurrent accepts (barrier: both read the open link first) → exactly one 200, the other 409; work items applied once", async () => {
    const { id, token } = await sentDraft();
    const original = Amendment.findOneAndUpdate.bind(Amendment);
    let arrived = 0;
    let release!: () => void;
    const both = new Promise<void>((resolve) => (release = resolve));
    const barrier = vi.spyOn(Amendment, "findOneAndUpdate").mockImplementation(((...args: Parameters<typeof original>) => {
      arrived += 1;
      if (arrived === 2) release();
      const query = original(...args);
      return { lean: () => (arrived <= 2 ? both.then(() => query.lean()) : query.lean()) };
    }) as never);
    let statuses: number[];
    try {
      statuses = (await Promise.all([accept(token), accept(token, { signerName: "Other", signatureDataUrl: signature })])).map((response) => response.status);
    } finally {
      barrier.mockRestore();
    }
    expect(arrived).toBeGreaterThanOrEqual(2);
    expect(statuses.sort()).toEqual([200, 409]);
    expect(await WorkItem.countDocuments({ projectId: oid(W.projectA), sourceAmendmentId: oid(id) })).toBe(1);
    expect(await DocumentModel.countDocuments({ companyId: W.A.companyId, category: "contract" })).toBe(1);
  });

  it("accept refused when the amendment can no longer be applied (invoiced since send) → 409, nothing applied, link still open", async () => {
    const { id, token } = await sentDraft([{ action: "remove", workItemId: W.wi1, quantityDelta: -50 }]);
    await WorkItem.updateOne({ _id: W.wi1 }, { $set: { invoicedQuantity: 60 } });
    const response = await accept(token);
    expect(response.status).toBe(409);
    expect(response.body.code).toBe("REMOVAL_EXCEEDS_UNINVOICED");
    expect((await Amendment.findOne({ _id: id }).lean<{ status: string; signing: { usedAt: Date | null } }>())).toMatchObject({ status: "sent", signing: { usedAt: null } });
    expect((await WorkItem.findOne({ _id: W.wi1 }).lean<{ contractQuantity: number }>())!.contractQuantity).toBe(100);
  });

  it("refuse: reason stored, managers notified, work items untouched; the link then answers 409 / shows the decision", async () => {
    const itemsBefore = await WorkItem.find({ projectId: oid(W.projectA) }).sort({ order: 1 }).lean();
    const { id, token } = await sentDraft();
    expect((await call(publicRefuseRoute, "/x", "POST", { reason: "" }, { token })).body.fieldErrors).toHaveProperty("reason");
    const refused = await refuse(token, "Budget dépassé");
    expect(refused.status, refused.text).toBe(200);
    expect(refused.body.state).toBe("refused");
    expect(await Amendment.findOne({ _id: id }).lean()).toMatchObject({ status: "refused", signing: { decision: "refused", refusalReason: "Budget dépassé" }, appliedAt: null });
    expect(await WorkItem.find({ projectId: oid(W.projectA) }).sort({ order: 1 }).lean()).toEqual(itemsBefore);
    expect(await Notification.countDocuments({ type: "amendment_refused" })).toBe(2);
    expect((await accept(token)).status).toBe(409);
    expect((await publicGet(token)).body.state).toBe("refused");
  });

  it("400 invalid signatures (blank, JPEG, not a data URL, > 300 KB); 404 unknown / malformed token; 410 expired / cancelled; 429 after 10 requests", async () => {
    const { id, token } = await sentDraft();
    const blank = `data:image/png;base64,${(await (await import("sharp")).default({ create: { width: 50, height: 20, channels: 4, background: { r: 255, g: 255, b: 255, alpha: 1 } } }).png().toBuffer()).toString("base64")}`;
    const jpeg = `data:image/jpeg;base64,${(await (await import("sharp")).default({ create: { width: 10, height: 10, channels: 3, background: "red" } }).jpeg().toBuffer()).toString("base64")}`;
    for (const value of [blank, jpeg, "not a data url", `data:image/png;base64,${"A".repeat(410_000)}`]) {
      const response = await accept(token, { signerName: "X", signatureDataUrl: value });
      expect(response.status).toBe(400);
    }
    expect((await accept(token, { signerName: "X", signatureDataUrl: "x".repeat(500_000) })).status).toBe(400);
    expect((await Amendment.findOne({ _id: id }).lean<{ status: string }>())!.status).toBe("sent");
    resetMemoryRateLimits();
    expect((await publicGet("A".repeat(43))).status).toBe(404);
    expect((await publicGet("short")).status).toBe(404);

    // Expired (token expiry passed) → 410 on every method.
    await Amendment.updateOne({ _id: id }, { $set: { "signing.tokenExpiresAt": new Date(Date.now() - 1000) } });
    expect((await publicGet(token)).body).toMatchObject({ error: "expired" });
    expect((await accept(token)).status).toBe(410);
    expect((await refuse(token)).status).toBe(410);

    resetMemoryRateLimits();
    const second = await sentDraft();
    expect((await cancel(second.id)).status).toBe(200);
    const cancelled = await publicGet(second.token);
    expect(cancelled.status).toBe(410);
    expect(cancelled.body.error).toBe("cancelled");
    expect((await accept(second.token)).status).toBe(410);

    resetMemoryRateLimits();
    const third = await sentDraft();
    const statuses: number[] = [];
    for (let index = 0; index < 11; index += 1) statuses.push((await publicGet(third.token)).status);
    expect(statuses.slice(0, 10).every((status) => status === 200)).toBe(true);
    expect(statuses[10]).toBe(429);
  });

  it("company suspended or construction off → 404 (the record is never revealed nor consumed)", async () => {
    const { id, token } = await sentDraft();
    await Company.updateOne({ _id: W.A.companyId }, { $set: { "featureFlags.construction": false } });
    expect((await publicGet(token)).status).toBe(404);
    expect((await accept(token)).status).toBe(404);
    await Company.updateOne({ _id: W.A.companyId }, { $set: { "featureFlags.construction": true, status: "suspended" } });
    expect((await refuse(token)).status).toBe(404);
    expect((await Amendment.findOne({ _id: id }).lean<{ status: string }>())!.status).toBe("sent");
  });
});

describe("cancel, expiry pass, re-open", () => {
  it("cancel: reported / draft / sent → cancelled; accepted → 409", async () => {
    as(W.technician);
    const reported = (await report({ title: "R" })).body.item;
    as(W.manager);
    expect((await cancel(reported._id)).body.item.status).toBe("cancelled");
    expect((await cancel(reported._id)).status).toBe(409);
    const { id, token } = await sentDraft();
    expect((await accept(token)).status).toBe(200);
    expect((await cancel(id)).status).toBe(409);
  });

  it("expiry pass: sent + validity day passed → expired, idempotent; re-open keeps the number; re-send issues a new link", async () => {
    const { id, token } = await sentDraft([ADD_DRAINAGE], { validUntil: addDays(businessToday(), 1) });
    const fresh = await sentDraft();
    await Amendment.updateOne({ _id: id }, { $set: { validUntil: dayDate(addDays(businessToday(), -1)) } });
    const first = await runAmendmentExpiryPass();
    expect(first).toMatchObject({ expired: 1 });
    expect((await runAmendmentExpiryPass()).expired).toBe(0);
    expect((await Amendment.findOne({ _id: id }).lean<{ status: string }>())!.status).toBe("expired");
    expect((await Amendment.findOne({ _id: fresh.id }).lean<{ status: string }>())!.status).toBe("sent");
    expect(await AuditLog.countDocuments({ entityType: "amendment", entityId: id, action: "status_changed", fieldName: "status" })).toBe(1);
    expect((await publicGet(token)).status).toBe(410);

    expect((await send(id)).status).toBe(409);
    const reopened = await call(reopenRoute, "/x", "POST", {}, amendmentParams(id));
    expect(reopened.body.item).toMatchObject({ status: "draft", number: `AVN-${year}-001` });
    expect((await call(reopenRoute, "/x", "POST", {}, amendmentParams(id))).status).toBe(409);
    const resent = await send(id);
    expect(resent.status, resent.text).toBe(200);
    expect(resent.body.item).toMatchObject({ status: "sent", number: `AVN-${year}-001`, validUntil: addDays(businessToday(), 30) });
    const newToken = lastToken();
    expect(newToken).not.toBe(token);
    expect((await publicGet(token)).status).toBe(404);
    expect((await publicGet(newToken)).status).toBe(200);
  });

  it("the pass finalises an accepted amendment whose archive failed (signed PDF written once)", async () => {
    const { id, token } = await sentDraft();
    const spy = vi.spyOn(DocumentModel, "create").mockRejectedValueOnce(new Error("storage outage") as never);
    try {
      expect((await accept(token)).status).toBe(200);
    } finally {
      spy.mockRestore();
    }
    // The decision and the work items are committed; the signed PDF was written, the archive failed.
    expect(await DocumentModel.countDocuments({ category: "contract" })).toBe(0);
    const stored = await Amendment.findOne({ _id: id }).lean<{ status: string; signedPdfSha256: string; archivedDocumentId: unknown }>();
    expect(stored).toMatchObject({ status: "accepted", archivedDocumentId: null });
    expect(stored!.signedPdfSha256).toMatch(/^[a-f0-9]{64}$/);
    expect(await WorkItem.countDocuments({ sourceAmendmentId: oid(id) })).toBe(1);

    expect((await runAmendmentExpiryPass()).finalized).toBe(1);
    const documents = await DocumentModel.find({ category: "contract", immutable: true }).lean<Array<{ _id: mongoose.Types.ObjectId; versions: Array<{ sha256: string }> }>>();
    expect(documents).toHaveLength(1);
    expect(documents[0].versions[0].sha256).toBe(stored!.signedPdfSha256);
    const after = await Amendment.findOne({ _id: id }).lean<{ signedPdfSha256: string; archivedDocumentId: mongoose.Types.ObjectId }>();
    expect(after!.signedPdfSha256).toBe(stored!.signedPdfSha256);
    expect(String(after!.archivedDocumentId)).toBe(String(documents[0]._id));
    expect((await runAmendmentExpiryPass()).finalized).toBe(0);
    expect(await DocumentModel.countDocuments({ category: "contract" })).toBe(1);
  });
});

describe("lists, timeline and indexes", () => {
  it("list newest first with a status filter; secretary (no financials) gets no money; Beta's project 404", async () => {
    await create({ title: "First" });
    await sentDraft();
    const all = await call(listRoute, "/x", "GET", undefined, { id: W.projectA });
    expect(all.body.items.map((row: { title: string }) => row.title)).toEqual(["Extra drainage", "First"]);
    const sent = await call(listRoute, "/x?status=sent", "GET", undefined, { id: W.projectA });
    expect(sent.body.items).toHaveLength(1);
    expect((await call(listRoute, "/x?status=nope", "GET", undefined, { id: W.projectA })).status).toBe(400);
    as(W.secretary);
    const secretary = await call(listRoute, "/x", "GET", undefined, { id: W.projectA });
    expect(secretary.status).toBe(200);
    for (const key of MONEY) expect(allKeys(secretary.body).has(key), key).toBe(false);
    as(W.manager);
    expect((await call(listRoute, "/x", "GET", undefined, { id: W.projectB })).status).toBe(404);
    const foreign = await makeAmendment({ companyId: W.B.companyId, projectId: W.projectB, createdBy: W.B.admin.id, title: "Beta" });
    expect((await call(getRoute, "/x", "GET", undefined, amendmentParams(String(foreign._id)))).status).toBe(404);
  });

  it("amendment events on the timeline (money only with financials); index-served list and timeline queries", async () => {
    await sentDraft();
    const timeline = await call(timelineRoute, "/x?limit=50", "GET", undefined, { id: W.projectA });
    const events = timeline.body.items.filter((entry: { type: string }) => entry.type === "amendment");
    // Client list 23 Dec 2026 §7: one entry per date (created, then sent), not one entry that changes its name.
    expect(events.map((entry: { summary: string }) => entry.summary)).toEqual(["__i18n__:amendments.timeline.sent", "__i18n__:amendments.timeline.draft"]);
    expect(events[0]).toMatchObject({ summary: "__i18n__:amendments.timeline.sent", refs: { number: `AVN-${year}-001`, status: "sent", netExclTax: 120000 } });
    as(W.technician);
    const technician = await call(timelineRoute, "/x?limit=50", "GET", undefined, { id: W.projectA });
    const technicianEvent = technician.body.items.find((entry: { type: string }) => entry.type === "amendment");
    expect(technicianEvent.refs).not.toHaveProperty("netExclTax");

    for (const status of [undefined, "sent"] as const) {
      const query = amendmentListQuery(W.A.companyId, oid(W.projectA), status);
      const explained = (await Amendment.find(query.filter).sort(query.sort).hint(query.hint).limit(20).explain("executionStats")) as unknown as { queryPlanner: { winningPlan: unknown } };
      const plan = JSON.stringify(explained.queryPlanner.winningPlan);
      expect(plan).not.toContain('"SORT"');
      expect(plan).not.toContain("COLLSCAN");
    }
    const tokenPlan = await expectIndexUsed(Amendment, amendmentTokenQuery("x".repeat(64)));
    expect(tokenPlan.indexes).toContain("amendment_signing_token");
    const source = timelineQueries(W.A.companyId, oid(W.projectA), null).amendment;
    const explained = (await Amendment.find(source.filter).sort(source.sort).hint(source.hint).limit(31).explain("executionStats")) as unknown as { queryPlanner: { winningPlan: unknown } };
    expect(JSON.stringify(explained.queryPlanner.winningPlan)).toContain("companyId_1_projectId_1_createdAt_-1__id_-1");
    await expectIndexUsed(Amendment, { status: "sent", validUntil: { $lt: new Date() }, deletedAt: null });
  });
});
