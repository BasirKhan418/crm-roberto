/**
 * Client functional test report of 16 Dec 2026 (Construction SA), phase 1, against a real database:
 * B1 the hourly cost reaches hours logged before it was set; B2 reminders find the recipient the invoice was sent to,
 * or the client's current e-mail, when the frozen snapshot has none.
 */
import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import Client from "@/db/models/Client";
import Invoice from "@/db/models/Invoice";
import TimeEntry from "@/db/models/TimeEntry";
import { setUserHourlyCostRate } from "@/db/repository/profitability";
import { updateTimeEntry } from "@/db/repository/time-entry";
import { resolveInvoiceRecipientEmail } from "@/lib/invoices/recipient";
import { makeClient, makeCompany, makeInvoice, makeProject, makeTimeEntry, makeUser } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

beforeAll(startMongo);
afterAll(stopMongo);

let companyId: mongoose.Types.ObjectId;
let adminId: mongoose.Types.ObjectId;
let workerId: mongoose.Types.ObjectId;
let projectId: mongoose.Types.ObjectId;

beforeEach(async () => {
  await clearDb();
  const company = await makeCompany({ name: "Construction SA" });
  companyId = company._id as mongoose.Types.ObjectId;
  const admin = await makeUser({ companyId, role: "administrator" });
  adminId = admin._id as mongoose.Types.ObjectId;
  const worker = await makeUser({ companyId, role: "standard_user" });
  workerId = worker._id as mongoose.Types.ObjectId;
  const client = await makeClient({ userId: adminId, companyId });
  const project = await makeProject({ companyId, createdBy: adminId, clientId: client._id, number: "PRJ-B1" });
  projectId = project._id as mongoose.Types.ObjectId;
});

describe("B1: hourly cost", () => {
  it("setting a rate fills the hours logged without one, and never rewrites an existing snapshot", async () => {
    const before = await makeTimeEntry({ companyId, projectId, userId: workerId, date: "2026-12-14", hours: 8, costRateSnapshot: null });
    const historical = await makeTimeEntry({ companyId, projectId, userId: workerId, date: "2026-12-15", hours: 8, costRateSnapshot: 30 });

    const result = await setUserHourlyCostRate({ companyId, actorId: String(adminId), userId: String(workerId), hourlyCostRate: 45 });
    expect(result.success).toBe(true);

    const rows = await TimeEntry.find({ _id: { $in: [before._id, historical._id] } }).lean<Array<{ _id: mongoose.Types.ObjectId; costRateSnapshot: number | null }>>();
    const byId = new Map(rows.map((row) => [String(row._id), row.costRateSnapshot]));
    expect(byId.get(String(before._id))).toBe(45);
    expect(byId.get(String(historical._id))).toBe(30);
  });

  it("editing an unrated entry (the weekly grid adds to the day's entry) applies the current rate", async () => {
    const entry = await makeTimeEntry({ companyId, projectId, userId: workerId, date: "2026-12-16", hours: 4, costRateSnapshot: null });
    // Rate set directly (as if set before the backfill existed): the entry is still unrated.
    await mongoose.connection.collection("users").updateOne({ _id: workerId }, { $set: { hourlyCostRate: 50 } });

    const updated = await updateTimeEntry({
      companyId,
      access: { userId: String(adminId), canManage: true, role: "administrator" } as never,
      id: String(entry._id),
      input: { hours: 6 },
      now: new Date("2026-12-16T18:00:00.000Z"),
    });
    expect(updated.success).toBe(true);
    const row = await TimeEntry.findById(entry._id).lean<{ hours: number; costRateSnapshot: number | null }>();
    expect(row).toMatchObject({ hours: 6, costRateSnapshot: 50 });
  });
});

describe("B2: reminder recipient", () => {
  async function invoiceWithoutSnapshotEmail() {
    const client = await makeClient({ userId: adminId, companyId, email: "first@client.test" });
    const invoice = await makeInvoice({ userId: adminId, companyId, client, sequence: 1, status: "issued" });
    await Invoice.collection.updateOne({ _id: invoice._id }, { $set: { "clientSnapshot.email": null, recipients: [], sendHistory: [] } });
    await Client.collection.updateOne({ _id: client._id }, { $set: { email: null, billingEmail: null } });
    return { client, invoiceId: invoice._id as mongoose.Types.ObjectId };
  }
  const load = (id: mongoose.Types.ObjectId) => Invoice.findById(id).select("clientId companyId userId recipients sendHistory clientSnapshot").lean();

  it("uses the address the invoice was sent to", async () => {
    const { invoiceId } = await invoiceWithoutSnapshotEmail();
    await Invoice.collection.updateOne({ _id: invoiceId }, { $set: { sendHistory: [{ sentAt: new Date(), to: ["sent-to@client.test"], cc: [] }] } });
    expect(await resolveInvoiceRecipientEmail((await load(invoiceId))!)).toBe("sent-to@client.test");
  });

  it("uses the e-mail added to the client record after the invoice was issued", async () => {
    const { client, invoiceId } = await invoiceWithoutSnapshotEmail();
    await Client.collection.updateOne({ _id: client._id }, { $set: { email: "added-later@client.test" } });
    expect(await resolveInvoiceRecipientEmail((await load(invoiceId))!)).toBe("added-later@client.test");
  });

  it("returns '' when nothing is known, and an address typed in the dialog wins", async () => {
    const { invoiceId } = await invoiceWithoutSnapshotEmail();
    const invoice = (await load(invoiceId))!;
    expect(await resolveInvoiceRecipientEmail(invoice)).toBe("");
    expect(await resolveInvoiceRecipientEmail(invoice, "typed@client.test")).toBe("typed@client.test");
  });
});
