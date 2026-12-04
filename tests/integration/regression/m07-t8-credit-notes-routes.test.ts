/**
 * M07/T8 regression, through the real HTTP handlers (m07-b7-invoice-kinds.test.ts covers the repository / pass level):
 *  - "reminders never send for credit notes": GET /api/cron/reminders (CRON_SECRET) sends the overdue standard
 *    invoice's reminder and nothing for a credit note, even one whose stored status was corrupted to unpaid with a due
 *    reminder; the manual POST /api/invoices/[id]/reminders/send refuses a credit note (400, no email, no log).
 *  - "accountant exports totals with credit notes negative": the three accountant export downloads
 *    (/api/accountant/exports/accounting-rows, vat-summary, general-ledger; CSV) print the credit note negative and
 *    net totals (6,600.00 HT / 1,122.00 VAT / 7,722.00 TTC), and the ledger stays balanced.
 * Dataset (cents): standard FAC-2026-001 1,000.00 HT overdue · advance FAC-2026-002 3,000.00 HT paid · progress
 * FAC-2026-003 2,800.00 HT paid · credit note AV-2026-001 200.00 HT on the progress invoice.
 */
import mongoose from "mongoose";
import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import Invoice from "@/db/models/Invoice";
import ReminderLog from "@/db/models/ReminderLog";
import { clearOutbox, getOutbox } from "@/lib/testing/outbox";
import { makeClient, makeCompany, makeInvoice, makeProject, makeProjectInvoice, makeUser, setCompanyOwner } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

type SessionUser = { id: string; name: string; email: string; role: string; companyId: string | null };
const session: { user: SessionUser | null; accountant: Record<string, unknown> | null } = { user: null, accountant: null };
vi.mock("@/lib/cron/redis-lock", () => ({ acquireLock: async () => true, releaseLock: async () => undefined }));
vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "no session" });
  return { default: getMe, useMe: getMe };
});
vi.mock("@/utils/middlewares/accountantSession", () => ({
  default: async () => (session.accountant ? { success: true, message: "ok", user: session.accountant } : { success: false, message: "no session" }),
}));

const { GET: cronReminders } = await import("@/app/api/cron/reminders/route");
const { POST: sendReminder } = await import("@/app/api/invoices/[id]/reminders/send/route");
const { GET: exportAccountingRows } = await import("@/app/api/accountant/exports/accounting-rows/route");
const { GET: exportVatSummary } = await import("@/app/api/accountant/exports/vat-summary/route");
const { GET: exportGeneralLedger } = await import("@/app/api/accountant/exports/general-ledger/route");

const SECRET = "m07-t8-cron-secret";
const DAY = 24 * 60 * 60 * 1000;
const STANDARD_EMAIL = "standard-client@m07-t8.test";
const PROJECT_EMAIL = "project-client@m07-t8.test";
let previousSecret: string | undefined;
let W: { companyId: mongoose.Types.ObjectId; standard: mongoose.Types.ObjectId; progress: mongoose.Types.ObjectId; credit: mongoose.Types.ObjectId };

const cronRequest = () => new NextRequest(new URL("/api/cron/reminders", "http://localhost"), { method: "GET", headers: { authorization: "Bearer " + SECRET } });
const get = (url: string) => new NextRequest(new URL(url, "http://localhost"), { method: "GET" });
const outboxTo = (email: string) => getOutbox().filter((mail) => mail.to.includes(email));

const QUOTE = String.fromCharCode(34);

/** Minimal CSV reader (comma separated, quoted cells with doubled-quote escapes): one header → cell record per line. */
function readCsv(text: string): Array<Record<string, string>> {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (quoted) {
      if (char === QUOTE && text[index + 1] === QUOTE) {
        cell += QUOTE;
        index += 1;
      } else if (char === QUOTE) quoted = false;
      else cell += char;
    } else if (char === QUOTE) quoted = true;
    else if (char === ",") {
      row.push(cell);
      cell = "";
    } else if (char === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else if (char !== "\r") cell += char;
  }
  row.push(cell);
  rows.push(row);
  const [headers, ...body] = rows;
  // trim() also drops a byte-order mark.
  const names = headers.map((header) => header.trim());
  return body
    .filter((cells) => cells.some((value) => value !== ""))
    .map((cells) => Object.fromEntries(names.map((name, index) => [name, cells[index] ?? ""])));
}

/** "-200.00" → -20000 (the exports print euros with 2 decimals). */
const cents = (value: string | undefined) => Math.round(Number(value || "0") * 100);

beforeAll(startMongo);
afterAll(stopMongo);
beforeEach(async () => {
  previousSecret = process.env.CRON_SECRET;
  process.env.CRON_SECRET = SECRET;
  await clearDb();
  clearOutbox();
  const company = await makeCompany({ name: "M07 T8 Bâtiment" });
  const owner = await makeUser({ companyId: company._id, role: "administrator" });
  await setCompanyOwner(company._id, owner._id);
  const standardClient = await makeClient({ userId: owner._id, companyId: company._id, fullName: "Standard client T8", email: STANDARD_EMAIL });
  const projectClient = await makeClient({ userId: owner._id, companyId: company._id, fullName: "Project client T8", email: PROJECT_EMAIL });
  const project = await makeProject({ companyId: company._id, createdBy: owner._id, clientId: projectClient._id, number: "PRJ-2026-087", status: "in_progress" });

  const standard = await makeInvoice({ userId: owner._id, companyId: company._id, client: standardClient, sequence: 1 });
  // 10 days overdue (the M05 regression's soft-reminder case), 1,000.00 HT.
  await Invoice.collection.updateOne(
    { _id: standard._id },
    { $set: { status: "unpaid", date: new Date(Date.now() - 40 * DAY), dueDate: new Date(Date.now() - 10 * DAY), totalExcludingTax: 100000, totalVat: 17000, totalIncludingTax: 117000, invoiceKind: "standard" } }
  );
  const common = { userId: owner._id, companyId: company._id, projectId: project._id, client: projectClient };
  const past = (days: number) => new Date(Date.now() - days * DAY);
  await makeProjectInvoice({ ...common, invoiceKind: "advance", invoiceNumber: "FAC-2026-002", sequence: 2, date: past(30), totalExcludingTax: 300000, totalVat: 51000, status: "paid" });
  const progress = await makeProjectInvoice({
    ...common,
    invoiceKind: "progress",
    invoiceNumber: "FAC-2026-003",
    sequence: 3,
    date: past(20),
    totalExcludingTax: 280000,
    totalVat: 47600,
    status: "paid",
    progressLines: [{ workItemId: new mongoose.Types.ObjectId(), contractQuantity: 100, unitPriceExclTax: 10000, vatRate: 17, previousQuantity: 0, cumulativeQuantity: 40, thisQuantity: 40, cumulativePercent: 40, thisAmountExclTax: 400000 }],
    advanceRecovery: { amountExclTax: 120000, vatByRate: [{ vatRate: 17, amountExclTax: 120000, vatAmount: 20400 }] },
  });
  const credit = await makeProjectInvoice({ ...common, invoiceKind: "credit_note", invoiceNumber: "AV-2026-001", date: past(15), totalExcludingTax: 20000, totalVat: 3400, creditNoteOfInvoiceId: progress._id, creditNoteReason: "2 m² not done" });
  W = { companyId: company._id, standard: standard._id, progress: progress._id, credit: credit._id };
  session.user = { id: String(owner._id), name: "Owner", email: "owner@m07-t8.test", role: "administrator", companyId: String(company._id) };
  session.accountant = { id: String(new mongoose.Types.ObjectId()), name: "Accountant", email: "accountant@m07-t8.test", locale: "en", role: "external_accountant", companyId: String(company._id), featureFlags: { } };
});
afterEach(() => {
  if (previousSecret === undefined) delete process.env.CRON_SECRET;
  else process.env.CRON_SECRET = previousSecret;
});

describe("T8: reminders never send for credit notes (cron route + manual send)", () => {
  it("GET /api/cron/reminders sends the overdue standard invoice's reminder and nothing for the credit note", async () => {
    const response = await cronReminders(cronRequest());
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.totals.reminder).toMatchObject({ sent: 1, failed: 0 });
    expect(outboxTo(STANDARD_EMAIL)).toHaveLength(1);
    expect(outboxTo(PROJECT_EMAIL)).toHaveLength(0);
    expect(await ReminderLog.countDocuments({ invoiceId: W.standard })).toBe(1);
    expect(await ReminderLog.countDocuments({ invoiceId: W.credit })).toBe(0);
    const credit = await Invoice.findOne({ _id: W.credit, companyId: W.companyId }).lean<{ status: string; paymentToken?: unknown }>();
    expect(credit!.status).toBe("paid");
    expect(credit!.paymentToken ?? null).toBeNull();
  });

  it("a credit note corrupted to unpaid with a due reminder is still never reminded by the cron route", async () => {
    await Invoice.collection.updateOne(
      { _id: W.credit },
      { $set: { status: "unpaid", dueDate: new Date(Date.now() - 20 * DAY), reminderState: { level: 0, nextScheduledAt: new Date(Date.now() - DAY), isPaused: false, lastSentAt: null } } }
    );
    const before = await Invoice.findOne({ _id: W.credit, companyId: W.companyId }).lean<{ reminderState: unknown }>();
    const body = await (await cronReminders(cronRequest())).json();
    expect(body.totals.reminder.sent).toBe(1); // the standard invoice only
    expect(outboxTo(PROJECT_EMAIL)).toHaveLength(0);
    expect(await ReminderLog.countDocuments({ invoiceId: W.credit })).toBe(0);
    const after = await Invoice.findOne({ _id: W.credit, companyId: W.companyId }).lean<{ reminderState: unknown; paymentToken?: unknown }>();
    expect(after!.reminderState).toEqual(before!.reminderState);
    expect(after!.paymentToken ?? null).toBeNull();
  });

  it("POST /api/invoices/[id]/reminders/send refuses a credit note (400) and sends nothing", async () => {
    const id = String(W.credit);
    const response = await sendReminder(
      new NextRequest(new URL("/api/invoices/" + id + "/reminders/send", "http://localhost"), { method: "POST", body: JSON.stringify({ }), headers: { "content-type": "application/json" } }),
      { params: Promise.resolve({ id }) }
    );
    expect(response.status).toBe(400);
    expect(getOutbox()).toHaveLength(0);
    expect(await ReminderLog.countDocuments({ invoiceId: W.credit })).toBe(0);
  });
});

describe("T8: accountant export downloads count credit notes negative", () => {
  it("accounting rows CSV: the credit note row is negative and the sales total is net (6,600.00 / 1,122.00 / 7,722.00)", async () => {
    const response = await exportAccountingRows(get("/api/accountant/exports/accounting-rows?format=csv&type=sale&locale=en"));
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/csv");
    const rows = readCsv(await response.text());
    const headers = Object.keys(rows[0]);
    const net = headers.find((key) => /excl/i.test(key))!;
    const vat = headers.find((key) => key.toLowerCase() === "vat")!;
    const gross = headers.find((key) => /incl/i.test(key))!;
    const reference = headers.find((key) => /reference/i.test(key))!;
    expect([net, vat, gross, reference].every(Boolean), headers.join(", ")).toBe(true);
    const byReference = Object.fromEntries(rows.map((row) => [row[reference], row]));
    expect(Object.keys(byReference).sort()).toEqual(["AV-2026-001", "FAC-2026-001", "FAC-2026-002", "FAC-2026-003"]);
    const credit = byReference["AV-2026-001"];
    expect([cents(credit[net]), cents(credit[vat]), cents(credit[gross])]).toEqual([-20000, -3400, -23400]);
    expect(rows.reduce((sum, row) => sum + cents(row[net]), 0)).toBe(660000);
    expect(rows.reduce((sum, row) => sum + cents(row[vat]), 0)).toBe(112200);
    expect(rows.reduce((sum, row) => sum + cents(row[gross]), 0)).toBe(772200);
  });

  it("VAT summary CSV: the sales section is net of the credit note", async () => {
    const response = await exportVatSummary(get("/api/accountant/exports/vat-summary?format=csv&type=sale&locale=en"));
    expect(response.status).toBe(200);
    const rows = readCsv(await response.text());
    const sales = rows.find((row) => Number(row.Entries) === 4);
    expect(sales, JSON.stringify(rows)).toBeTruthy();
    expect([cents(sales!.Net), cents(sales!.VAT), cents(sales!.Gross)]).toEqual([660000, 112200, 772200]);
  });

  it("general ledger CSV: the credit note reverses the sale (411 credit, 706 + 44571 debit) and the ledger balances", async () => {
    const response = await exportGeneralLedger(get("/api/accountant/exports/general-ledger?format=csv&type=sale&locale=en"));
    expect(response.status).toBe(200);
    const rows = readCsv(await response.text());
    const headers = Object.keys(rows[0]);
    const account = headers.find((key) => /account code/i.test(key))!;
    const reference = headers.find((key) => /reference/i.test(key))!;
    expect(Boolean(account) && Boolean(reference), headers.join(", ")).toBe(true);
    const credit = rows.filter((row) => row[reference] === "AV-2026-001").map((row) => [row[account], cents(row.Debit), cents(row.Credit)]);
    expect(credit).toEqual([
      ["411", 0, 23400],
      ["706", 20000, 0],
      ["44571", 3400, 0],
    ]);
    const entries = rows.filter((row) => row[reference]);
    expect(entries.reduce((sum, row) => sum + cents(row.Debit), 0)).toBe(entries.reduce((sum, row) => sum + cents(row.Credit), 0));
    // Revenue account 706: 7,200.00 credited by the three invoices − 200.00 debited by the credit note = 6,600.00 net.
    const revenue = entries.filter((row) => row[account] === "706").reduce((sum, row) => sum + cents(row.Credit) - cents(row.Debit), 0);
    expect(revenue).toBe(660000);
  });
});
