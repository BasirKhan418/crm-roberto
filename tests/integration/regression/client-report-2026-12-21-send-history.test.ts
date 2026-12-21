/**
 * Client spec 21 Dec 2026 §1.3 (G3): send history per recipient (who, when, opened or not) and reminders that go
 * back to the same main recipient and copies.
 */
import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import DocumentSend from "@/db/models/DocumentSend";
import { lastSendRecipients, listDocumentSends, markDocumentSend, prepareDocumentSend, recordMailOpen, recordMainRecipientOpen } from "@/db/repository/document-send";
import { resolveInvoiceRecipients } from "@/lib/invoices/recipient";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

const companyId = new mongoose.Types.ObjectId();
const otherCompany = new mongoose.Types.ObjectId();
const quoteId = new mongoose.Types.ObjectId();

beforeAll(async () => {
  await startMongo();
});
afterAll(async () => {
  await stopMongo();
});
beforeEach(async () => {
  await clearDb();
});

const tokenOf = (url: string) => url.split("/").pop() as string;

describe("G3 send history", () => {
  it("records 1 main recipient + 2 Cc, then who opened", async () => {
    const prepared = await prepareDocumentSend({
      companyId,
      docType: "quote",
      docId: quoteId,
      docNumber: "D-2026-001",
      recipients: { to: "chef@eg.lu", cc: ["a@eg.lu", "b@eg.lu"] },
      baseUrl: "https://crm.test",
    });
    expect(Object.keys(prepared.pixelUrls)).toEqual(["chef@eg.lu", "a@eg.lu", "b@eg.lu"]);
    await markDocumentSend(prepared.sendId, "sent");

    await recordMailOpen(tokenOf(prepared.pixelUrls["a@eg.lu"]));
    await recordMailOpen(tokenOf(prepared.pixelUrls["a@eg.lu"]));
    await recordMainRecipientOpen(companyId, "quote", quoteId);
    await recordMailOpen("not-a-token");

    const [send] = await listDocumentSends(companyId, ["quote"], quoteId);
    expect(send.status).toBe("sent");
    const byEmail = Object.fromEntries(send.recipients.map((recipient) => [recipient.email, recipient]));
    expect(byEmail["chef@eg.lu"]).toMatchObject({ role: "to", openCount: 1 });
    expect(byEmail["chef@eg.lu"].openedAt).not.toBeNull();
    expect(byEmail["a@eg.lu"]).toMatchObject({ role: "cc", openCount: 2 });
    expect(byEmail["b@eg.lu"]).toMatchObject({ role: "cc", openCount: 0, openedAt: null });
    // Raw tokens are never stored.
    const stored = await DocumentSend.findOne({}).lean<{ recipients: Array<{ tokenHash: string }> }>();
    expect(stored?.recipients.every((recipient) => recipient.tokenHash.length === 64)).toBe(true);
    // Another company sees nothing.
    expect(await listDocumentSends(otherCompany, ["quote"], quoteId)).toEqual([]);
  });

  it("reminders go back to the same main recipient and copies", async () => {
    const invoiceId = new mongoose.Types.ObjectId();
    const prepared = await prepareDocumentSend({ companyId, docType: "invoice", docId: invoiceId, recipients: { to: "compta@eg.lu", cc: ["chef@eg.lu", "moa@x.lu"] } });
    await markDocumentSend(prepared.sendId, "sent");
    expect(await lastSendRecipients(companyId, ["invoice", "reminder"], invoiceId)).toEqual({ to: "compta@eg.lu", cc: ["chef@eg.lu", "moa@x.lu"] });
    const resolved = await resolveInvoiceRecipients({ _id: invoiceId, companyId, clientSnapshot: { email: "old@x.lu" } });
    expect(resolved).toEqual({ to: "compta@eg.lu", cc: ["chef@eg.lu", "moa@x.lu"] });
    // A failed send is not a reference.
    const failed = await prepareDocumentSend({ companyId, docType: "reminder", docId: invoiceId, recipients: { to: "x@y.lu", cc: [] } });
    await markDocumentSend(failed.sendId, "failed", "smtp");
    expect((await resolveInvoiceRecipients({ _id: invoiceId, companyId })).to).toBe("compta@eg.lu");
  });

  it("falls back on the invoice's own send history (sent before the shared window)", async () => {
    const resolved = await resolveInvoiceRecipients({
      _id: new mongoose.Types.ObjectId(),
      companyId,
      sendHistory: [{ sentAt: new Date("2026-12-01"), to: ["main@x.lu", "second@x.lu"], cc: ["copy@x.lu"] } as never],
    });
    expect(resolved).toEqual({ to: "main@x.lu", cc: ["second@x.lu", "copy@x.lu"] });
  });
});
