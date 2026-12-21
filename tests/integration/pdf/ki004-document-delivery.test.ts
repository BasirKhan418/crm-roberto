/**
 * KI-004 / M07-D15: quote and invoice emails with their PDF can be delivered by the document-delivery worker
 * (PDF_RENDER_MODE=queue) instead of the send request.
 * - mode: queue by default, inline only when PDF_RENDER_MODE=inline (tests set it, tests/setup/vitest.setup.ts);
 * - queue mode: the request answers at once (additive `delivery: "queued"`), sends nothing and leaves the record as
 *   it was; the job then renders the SAME PDF (byte-identical with a frozen clock: the props survive the JSON trip),
 *   sends the same email with the same attachment and records the send (quote → "sent" + activity; invoice → sentAt
 *   + sendHistory);
 * - a job that cannot be queued falls back to inline delivery in the request (never lost);
 * - a failing delivery throws (BullMQ retries it), is logged, and the record does not show "sent".
 */
import mongoose from "mongoose";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import ActivityLog from "@/db/models/Activity";
import Invoice from "@/db/models/Invoice";
import Quote from "@/db/models/Quote";
import { clearOutbox, getOutbox } from "@/lib/testing/outbox";
import { makeClient, makeCompany, makeCompanyProfile, makeInvoice, makeQuote, makeUser, setCompanyOwner } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import type { DocumentDeliveryJobData } from "@/lib/pdf/delivery";

const session: { user: Record<string, unknown> | null } = { user: null };
vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

const queued: DocumentDeliveryJobData[] = [];
const enqueueResult = { value: true };
vi.mock("@/lib/pdf/delivery", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/pdf/delivery")>();
  return {
    ...actual,
    enqueueDocumentDelivery: vi.fn(async (data: DocumentDeliveryJobData) => {
      if (!enqueueResult.value) return false;
      queued.push(JSON.parse(JSON.stringify(data)));
      return true;
    }),
  };
});

import { POST as sendInvoiceRoute } from "@/app/api/invoices/[id]/send/route";
import { POST as sendQuoteRoute } from "@/app/api/quotes/[id]/send/route";
import { pdfRenderMode, renderPdfSpec } from "@/lib/pdf/delivery";
import { processDocumentDelivery } from "@/lib/pdf/delivery-job";
import { NextRequest } from "next/server";

const savedMode = process.env.PDF_RENDER_MODE;
let world: { companyId: mongoose.Types.ObjectId; admin: { _id: mongoose.Types.ObjectId }; client: Awaited<ReturnType<typeof makeClient>> };

const post = (url: string, body: unknown) => new NextRequest(new URL(url, "http://localhost"), { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } });
const params = (id: string) => ({ params: Promise.resolve({ id }) });

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-04T10:00:00Z"));
  await startMongo();
});
afterAll(async () => {
  await stopMongo();
  vi.useRealTimers();
});
beforeEach(async () => {
  await clearDb();
  clearOutbox();
  queued.length = 0;
  enqueueResult.value = true;
  process.env.PDF_RENDER_MODE = "queue";
  const company = await makeCompany({ name: "Delivery SARL" });
  const companyId = company._id as mongoose.Types.ObjectId;
  const admin = await makeUser({ companyId, role: "administrator", locale: "fr" });
  await setCompanyOwner(companyId, admin._id);
  await makeCompanyProfile({ ownerUserId: admin._id, companyId, companyName: "Delivery SARL" });
  const client = await makeClient({ userId: admin._id, companyId, email: "client@delivery.test" });
  world = { companyId, admin: { _id: admin._id as mongoose.Types.ObjectId }, client };
  session.user = { id: String(admin._id), name: admin.name, email: admin.email, role: "administrator", companyId: String(companyId), locale: "fr" };
});
afterEach(() => {
  if (savedMode === undefined) delete process.env.PDF_RENDER_MODE;
  else process.env.PDF_RENDER_MODE = savedMode;
});

describe("PDF_RENDER_MODE", () => {
  it("queue by default, inline only when set to inline", () => {
    delete process.env.PDF_RENDER_MODE;
    expect(pdfRenderMode()).toBe("queue");
    process.env.PDF_RENDER_MODE = "INLINE";
    expect(pdfRenderMode()).toBe("queue");
    process.env.PDF_RENDER_MODE = "inline";
    expect(pdfRenderMode()).toBe("inline");
  });
});

describe("quote send", () => {
  it("queue: answers at once, the job renders the same PDF, sends the same email and marks the quote sent", async () => {
    const quote = await makeQuote({ userId: world.admin._id, companyId: world.companyId, client: world.client, sequence: 1 });
    const response = await sendQuoteRoute(post(`/api/quotes/${quote._id}/send`, { email: "client@delivery.test", locale: "fr" }), params(String(quote._id)));
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body).toMatchObject({ success: true, message: "__i18n__:serverMessages.quoteSentForSigning", delivery: "queued" });
    expect(typeof body.signUrl).toBe("string");
    expect(getOutbox()).toHaveLength(0);
    expect((await Quote.findOne({ _id: quote._id }).lean())?.status).toBe("draft");
    expect(queued).toHaveLength(1);
    const job = queued[0];
    expect(job).toMatchObject({ companyId: String(world.companyId), record: { type: "quote", id: String(quote._id), number: "DEV-2026-001" }, after: { kind: "quote", markSent: true } });

    // Same PDF after the JSON trip (Dates become ISO strings): byte-identical with the frozen clock.
    const reference = await renderPdfSpec({ ...job.pdf, props: { ...job.pdf.props, quote: { ...(job.pdf.props as unknown as { quote: Record<string, unknown> }).quote, date: quote.date } } } as typeof job.pdf);
    const fromJob = await renderPdfSpec(job.pdf);
    expect(fromJob.equals(reference)).toBe(true);

    const result = await processDocumentDelivery(job, { finalAttempt: false });
    expect(result.bytes).toBe(fromJob.length);
    const [mail] = getOutbox();
    expect(mail.to).toEqual(["client@delivery.test"]);
    expect(mail.text).toContain(body.signUrl.split("/").pop());
    expect(mail.attachments).toEqual([{ filename: "DEV-2026-001.pdf", contentType: "application/pdf", size: fromJob.length }]);
    expect((await Quote.findOne({ _id: quote._id }).lean())?.status).toBe("sent");
    expect(await ActivityLog.countDocuments({ action: "quote_sent", entityId: quote._id })).toBe(1);
  });

  it("queue unavailable: falls back to inline delivery in the request (never lost)", async () => {
    enqueueResult.value = false;
    const quote = await makeQuote({ userId: world.admin._id, companyId: world.companyId, client: world.client, sequence: 2 });
    const response = await sendQuoteRoute(post(`/api/quotes/${quote._id}/send`, { locale: "fr" }), params(String(quote._id)));
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.delivery).toBeUndefined();
    expect(getOutbox()).toHaveLength(1);
    expect(getOutbox()[0].attachments[0]).toMatchObject({ filename: "DEV-2026-002.pdf", contentType: "application/pdf" });
    expect((await Quote.findOne({ _id: quote._id }).lean())?.status).toBe("sent");
  });

  it("inline mode: unchanged (no job, email sent in the request)", async () => {
    process.env.PDF_RENDER_MODE = "inline";
    const quote = await makeQuote({ userId: world.admin._id, companyId: world.companyId, client: world.client, sequence: 3 });
    const response = await sendQuoteRoute(post(`/api/quotes/${quote._id}/send`, { locale: "fr" }), params(String(quote._id)));
    expect(Object.keys(await response.json()).sort()).toEqual(["message", "signUrl", "success"]);
    expect(queued).toHaveLength(0);
    expect(getOutbox()).toHaveLength(1);
  });
});

describe("invoice send", () => {
  it("queue: the job sends the invoice and then records sentAt + sendHistory", async () => {
    const invoice = await makeInvoice({ userId: world.admin._id, companyId: world.companyId, client: world.client, sequence: 7 });
    await Invoice.updateOne({ _id: invoice._id }, { $set: { sentAt: null } });
    const response = await sendInvoiceRoute(post(`/api/invoices/${invoice._id}/send`, { locale: "fr", to: ["a@delivery.test", "b@delivery.test"] }), params(String(invoice._id)));
    expect(await response.json()).toMatchObject({ success: true, message: "__i18n__:serverMessages.invoiceSentSuccessfully", delivery: "queued" });
    expect(getOutbox()).toHaveLength(0);
    expect((await Invoice.findOne({ _id: invoice._id }).lean())?.sentAt).toBeNull();

    await processDocumentDelivery(queued[0]);
    // Client spec 21 Dec 2026 §1.3 (G3): one e-mail per address (per-recipient "opened" in the send history).
    expect(getOutbox().map((mail) => mail.to)).toEqual([["a@delivery.test"], ["b@delivery.test"]]);
    for (const mail of getOutbox()) expect(mail.attachments[0]).toMatchObject({ filename: "FAC-2026-007.pdf", contentType: "application/pdf" });
    const stored = await Invoice.findOne({ _id: invoice._id }).lean();
    expect(stored?.sentAt).toBeTruthy();
    expect(stored?.sendHistory?.[0]).toMatchObject({ to: ["a@delivery.test", "b@delivery.test"], cc: [] });
  });

  it("a failing delivery throws (BullMQ retries), is logged and never marks the invoice sent", async () => {
    const invoice = await makeInvoice({ userId: world.admin._id, companyId: world.companyId, client: world.client, sequence: 8 });
    await Invoice.updateOne({ _id: invoice._id }, { $set: { sentAt: null } });
    await sendInvoiceRoute(post(`/api/invoices/${invoice._id}/send`, { locale: "fr" }), params(String(invoice._id)));
    const job = queued[0];
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const savedTransport = process.env.EMAIL_TRANSPORT;
    process.env.EMAIL_TRANSPORT = "";
    const savedHost = process.env.EMAIL_HOST;
    delete process.env.EMAIL_HOST;
    try {
      await expect(processDocumentDelivery(job, { finalAttempt: true })).rejects.toThrow();
      expect(errors.mock.calls.some((call) => String(call[0]).includes("FAILED (last attempt)"))).toBe(true);
    } finally {
      process.env.EMAIL_TRANSPORT = savedTransport;
      if (savedHost !== undefined) process.env.EMAIL_HOST = savedHost;
      errors.mockRestore();
    }
    expect(getOutbox()).toHaveLength(0);
    expect((await Invoice.findOne({ _id: invoice._id }).lean())?.sentAt).toBeNull();
    // The retry succeeds once the transport is back.
    await processDocumentDelivery(job);
    expect(getOutbox()).toHaveLength(1);
    expect((await Invoice.findOne({ _id: invoice._id }).lean())?.sentAt).toBeTruthy();
  });
});
