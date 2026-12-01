import argon2 from "argon2";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { hashShareToken } from "@/lib/share/token";

import Admin from "@/db/models/Admin";
import CalendarEvent from "@/db/models/CalendarEvent";
import DecisionLog from "@/db/models/DecisionLog";
import DocumentModel from "@/db/models/Document";
import ShareLink from "@/db/models/ShareLink";
import CatalogueItem from "@/db/models/Catelogue";
import Client from "@/db/models/Client";
import ClientAttachment from "@/db/models/ClientAttachment";
import Company from "@/db/models/Company";
import Counter from "@/db/models/Counter";
import CustomFieldDefinition from "@/db/models/CustomFieldDefinition";
import Expense from "@/db/models/Expense";
import ExpenseAttachment from "@/db/models/ExpenseAttachment";
import Invoice from "@/db/models/Invoice";
import Payment from "@/db/models/Payment";
import Project from "@/db/models/Project";
import Quote from "@/db/models/Quote";
import Supplier from "@/db/models/Supplier";
import Task from "@/db/models/Task";
import Ticket from "@/db/models/Ticket";
import TicketAttachment from "@/db/models/TicketAttachment";
import TenderDocument from "@/db/models/TenderDocument";
import TimeEntry from "@/db/models/TimeEntry";
import User from "@/db/models/User";
import WorkflowDefinition from "@/db/models/WorkflowDefinition";
import { hashFeedToken } from "@/db/repository/calendar";
import { dayBounds } from "@/lib/tasks/dates";
import { assertSafeSeedUri, runSeed, type SeedIds } from "@/scripts/seed-test";
import { SEED_ROLES } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

const MODELS = { Admin, CatalogueItem, Client, Company, Expense, Invoice, Payment, Quote, Supplier, Ticket, User } as const;

async function counts() {
  const entries = await Promise.all(
    Object.entries(MODELS).map(async ([name, model]) => [name, await (model as typeof User).countDocuments({})] as const)
  );
  return Object.fromEntries(entries);
}

let first: SeedIds;

beforeAll(async () => {
  await startMongo();
  await clearDb();
  first = await runSeed({ writeIdsFile: false });
});

afterAll(async () => {
  await stopMongo();
});

describe("scripts/seed-test.ts", () => {
  it("creates the contract counts", async () => {
    expect(await counts()).toEqual({
      Admin: 1,
      Company: 3,
      User: 7 + 7 + 1,
      Client: 10,
      Supplier: 6,
      CatalogueItem: 20,
      Quote: 8,
      Invoice: 6,
      Payment: 4,
      Expense: 4,
      Ticket: 4,
    });
  });

  it("is idempotent: a second run keeps the same counts and ids", async () => {
    const before = await counts();
    const second = await runSeed({ writeIdsFile: false });
    expect(await counts()).toEqual(before);
    expect(second.companies.alpha.id).toBe(first.companies.alpha.id);
    expect(second.companies.beta.quotes).toEqual(first.companies.beta.quotes);
  });

  it("finds every seeded user by email with the test password", async () => {
    for (const key of ["alpha", "beta"] as const) {
      for (const role of SEED_ROLES) {
        const user = await User.findOne({ email: `${role}@${key}.test` }).select("+password role companyId").lean<{
          password: string;
          role: string;
          companyId: unknown;
        } | null>();
        expect(user, `${role}@${key}.test`).not.toBeNull();
        expect(user!.role).toBe(role);
        expect(String(user!.companyId)).toBe(first.companies[key].id);
        expect(await argon2.verify(user!.password, `Test1234!${process.env.PASSWORD_PEPPER}`)).toBe(true);
      }
    }
    expect(await User.exists({ email: "administrator@gamma.test" })).not.toBeNull();
    const admin = await Admin.findOne({ email: "admin@roby.test" }).select("+password").lean<{ password: string } | null>();
    expect(await argon2.verify(admin!.password, `Admin1234!${process.env.PASSWORD_PEPPER}`)).toBe(true);
  });

  it("marks Gamma suspended and Alpha/Beta active", async () => {
    const companies = await Company.find({}).select("name status").lean<{ name: string; status: string }[]>();
    const byName = Object.fromEntries(companies.map((company) => [company.name, company.status]));
    expect(byName).toEqual({ "Alpha Bâtiment": "active", "Beta Services": "active", Gamma: "suspended" });
  });

  it("creates the quote and invoice statuses from the contract", async () => {
    const alphaOwner = first.companies.alpha.ownerUserId;
    const quoteStatuses = await Quote.find({ user: alphaOwner }).distinct("status");
    expect(quoteStatuses.sort()).toEqual(["accepted", "draft", "refused", "sent"]);
    const invoiceStatuses = await Invoice.find({ userId: alphaOwner }).distinct("status");
    expect(invoiceStatuses.sort()).toEqual(["paid", "partial_paid", "unpaid"]);
  });

  it("seeds the per-company numbering counters after the seeded numbers (M01/B5)", async () => {
    for (const company of [first.companies.alpha, first.companies.beta]) {
      const rows = await Counter.find({ companyId: company.id }).select("key seq").lean<{ key: string; seq: number }[]>();
      const byKey = Object.fromEntries(rows.map((row) => [row.key, row.seq]));
      expect(byKey).toMatchObject({ "quote:2026": 4, "invoice:2026": 3 });
    }
  });

  it("seeds one private attachment per area for Alpha and Beta with per-company keys (M01/B6)", async () => {
    for (const company of [first.companies.alpha, first.companies.beta]) {
      const prefix = `companies/${company.id}/`;
      const expense = await ExpenseAttachment.findOne({ _id: company.attachments.expense }).lean<{ companyId: unknown; storageKey: string }>();
      const ticket = await TicketAttachment.findOne({ _id: company.attachments.ticket }).lean<{ companyId: unknown; storageKey: string }>();
      const client = await ClientAttachment.findOne({ _id: company.attachments.client }).lean<{ companyId: unknown; s3Key: string }>();
      expect(String(expense?.companyId)).toBe(company.id);
      expect(String(ticket?.companyId)).toBe(company.id);
      expect(String(client?.companyId)).toBe(company.id);
      expect(expense?.storageKey.startsWith(`${prefix}expenses/`)).toBe(true);
      expect(ticket?.storageKey.startsWith(`${prefix}tickets/`)).toBe(true);
      expect(client?.s3Key.startsWith(`${prefix}client-attachments/`)).toBe(true);
    }
    expect(await ExpenseAttachment.countDocuments({})).toBe(2);
    expect(await TicketAttachment.countDocuments({})).toBe(2);
    expect(await ClientAttachment.countDocuments({})).toBe(2);
  });

  it("seeds one note, interaction, activity and notification per full company for the isolation matrix (M01/B7)", async () => {
    for (const company of [first.companies.alpha, first.companies.beta]) {
      expect(Object.values(company.records).every((id) => /^[a-f0-9]{24}$/.test(id))).toBe(true);
    }
    expect(first.companies.gamma.records).toEqual({ note: "", interaction: "", activity: "", notification: "" });
  });

  it("seeds three client custom field definitions per full company (M02/B2)", async () => {
    for (const company of [first.companies.alpha, first.companies.beta]) {
      const rows = await CustomFieldDefinition.find({ companyId: company.id, entity: "client" })
        .sort({ order: 1 })
        .lean<Array<{ _id: unknown; key: string; type: string; unit: string | null }>>();
      expect(rows.map((row) => [row.key, row.type])).toEqual([
        ["site_code", "text"],
        ["segment", "list"],
        ["surface", "amount_unit"],
      ]);
      expect(rows[2].unit).toBe("m²");
      expect(rows.map((row) => String(row._id))).toEqual([company.customFields.siteCode, company.customFields.segment, company.customFields.surface]);
    }
    expect(first.companies.gamma.customFields).toEqual({ siteCode: "", segment: "", surface: "" });
    expect(await CustomFieldDefinition.countDocuments({})).toBe(6);
  });

  it("seeds one active quote and supplier workflow per full company (M02/B7)", async () => {
    for (const company of [first.companies.alpha, first.companies.beta]) {
      const quote = await WorkflowDefinition.findOne({ _id: company.workflows.quote, companyId: company.id }).lean();
      expect(quote?.entity).toBe("quote");
      expect(quote?.isActive).toBe(true);
      expect(quote?.steps.map((step) => step.key)).toEqual(["to_approve", "approved", "sent"]);
      expect(quote?.steps.find((step) => step.isInitial)?.key).toBe("to_approve");
      const approve = quote?.transitions.find((transition) => transition.from === "to_approve" && transition.to === "approved");
      expect(approve?.allowedRoles).toEqual(["administrator", "manager"]);
      expect(approve?.requireComment).toBe(true);

      const supplier = await WorkflowDefinition.findOne({ _id: company.workflows.supplier, companyId: company.id }).lean();
      expect(supplier?.entity).toBe("supplier");
      expect(supplier?.isActive).toBe(true);
      expect(supplier?.steps.map((step) => step.key)).toEqual(["to_check", "validated"]);
    }
    expect(first.companies.gamma.workflows).toEqual({ quote: "", supplier: "" });
    expect(await WorkflowDefinition.countDocuments({})).toBe(4);
  });

  it("seeds three projects per full company with the in-progress project's links (M03/B1)", async () => {
    for (const company of [first.companies.alpha, first.companies.beta]) {
      const rows = await Project.find({ companyId: company.id }).sort({ number: 1 }).lean();
      expect(rows.map((row) => [row.number, row.status])).toEqual([
        ["PRJ-2026-001", "in_progress"],
        ["PRJ-2026-002", "draft"],
        ["PRJ-2026-003", "completed"],
      ]);
      const inProgress = rows[0];
      expect(String(inProgress._id)).toBe(company.projects.inProgress);
      expect(inProgress.teamUserIds.map(String).sort()).toEqual([company.users.technician!.id, company.users.standard_user!.id].sort());
      expect(String(inProgress.supervisorId)).toBe(company.users.manager!.id);
      expect(String((await Quote.findOne({ _id: company.quotes.accepted }).lean())?.projectId)).toBe(company.projects.inProgress);
      expect(String((await Invoice.findOne({ _id: company.invoices.paid }).lean())?.projectId)).toBe(company.projects.inProgress);
      expect((await Expense.findOne({ _id: company.expenses[0] }).lean())?.projectId).toBe(company.projects.inProgress);
      expect((await Counter.findOne({ companyId: company.id, key: "project:2026" }).lean())?.seq).toBe(3);
    }
    expect(first.companies.gamma.projects).toEqual({ draft: "", inProgress: "", completed: "" });
    expect(await Project.countDocuments({})).toBe(6);
  });

  it("seeds four tasks per full company: overdue, due today, done, upcoming (M03/B2)", async () => {
    const { start, end } = dayBounds(new Date());
    for (const company of [first.companies.alpha, first.companies.beta]) {
      const byId = new Map((await Task.find({ companyId: company.id }).lean()).map((row) => [String(row._id), row]));
      expect(byId.size).toBe(4);
      const overdue = byId.get(company.tasks.overdue)!;
      expect(overdue.status).toBe("todo");
      expect(String(overdue.assigneeId)).toBe(company.users.technician!.id);
      expect(String(overdue.projectId)).toBe(company.projects.inProgress);
      expect(new Date(overdue.dueDate).getTime()).toBeLessThan(start.getTime());
      expect(overdue.comments.map((comment: { _id: unknown }) => String(comment._id))).toEqual([company.tasks.comment]);
      const dueToday = byId.get(company.tasks.dueToday)!;
      expect(new Date(dueToday.dueDate).getTime()).toBeGreaterThanOrEqual(start.getTime());
      expect(new Date(dueToday.dueDate).getTime()).toBeLessThan(end.getTime());
      expect(byId.get(company.tasks.done)!.completedAt).toBeInstanceOf(Date);
      expect(byId.get(company.tasks.upcoming)!.relatedType).toBe("client");
    }
    expect(first.companies.gamma.tasks).toEqual({ overdue: "", dueToday: "", done: "", upcoming: "", comment: "" });
  });

  it("seeds three calendar events per full company and an ICS token (hash only) for each administrator (M03/B3)", async () => {
    for (const company of [first.companies.alpha, first.companies.beta]) {
      const rows = await CalendarEvent.find({ companyId: company.id }).lean();
      expect(rows.map((row) => String(row._id)).sort()).toEqual([company.calendar.appointment, company.calendar.siteVisit, company.calendar.meeting].sort());
      const appointment = rows.find((row) => String(row._id) === company.calendar.appointment)!;
      expect(appointment.reminders).toEqual([{ minutesBefore: 15, channels: ["in_app", "email"], sentAt: null }]);
      expect(rows.find((row) => String(row._id) === company.calendar.meeting)?.allDay).toBe(true);
    }
    for (const company of Object.values(first.companies)) {
      expect(company.calendar.feedToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
      const owner = await User.findOne({ _id: company.ownerUserId }).lean();
      expect(owner?.calendarFeedTokenHash).toBe(hashFeedToken(company.calendar.feedToken));
    }
    expect(first.companies.gamma.calendar.appointment).toBe("");
  });

  it("seeds a two-version document and two decisions on the in-progress project per full company (M03/B4)", async () => {
    for (const company of [first.companies.alpha, first.companies.beta]) {
      const documents = await DocumentModel.find({ companyId: company.id }).lean();
      expect(documents.map((row) => String(row._id))).toEqual([company.documents.sitePlan]);
      const plan = documents[0];
      expect(String(plan.projectId)).toBe(company.projects.inProgress);
      expect(plan.currentVersion).toBe(2);
      expect(plan.versions.map((version: { _id: unknown; version: number }) => [String(version._id), version.version])).toEqual([
        [company.documents.sitePlanV1, 1],
        [company.documents.sitePlanV2, 2],
      ]);
      for (const version of plan.versions as Array<{ storageKey: string; sha256: string }>) {
        expect(version.storageKey.startsWith(`companies/${company.id}/documents/`)).toBe(true);
        expect(version.sha256).toMatch(/^[a-f0-9]{64}$/);
      }
      const decisions = await DecisionLog.find({ companyId: company.id }).lean();
      expect(decisions.map((row) => String(row._id)).sort()).toEqual([company.decisions.recent, company.decisions.old].sort());
      const old = decisions.find((row) => String(row._id) === company.decisions.old)!;
      expect(Date.now() - new Date(old.createdAt).getTime()).toBeGreaterThan(24 * 60 * 60 * 1000);
    }
    expect(first.companies.gamma.documents).toEqual({ sitePlan: "", sitePlanV1: "", sitePlanV2: "" });
    expect(first.companies.gamma.decisions).toEqual({ recent: "", old: "" });
  });

  it("seeds an active and an expired share link per full company, stored as SHA-256 hashes (M03/B5)", async () => {
    for (const company of [first.companies.alpha, first.companies.beta]) {
      const rows = await ShareLink.find({ companyId: company.id }).lean();
      expect(rows.map((row) => String(row._id)).sort()).toEqual([company.share.active, company.share.expired].sort());
      const active = rows.find((row) => String(row._id) === company.share.active)!;
      expect(active).toMatchObject({ resourceType: "document_version", tokenHash: hashShareToken(company.share.activeToken), revokedAt: null });
      expect(String(active.documentVersionId)).toBe(company.documents.sitePlanV2);
      expect(new Date(active.expiresAt).getTime()).toBeGreaterThan(Date.now());
      const expired = rows.find((row) => String(row._id) === company.share.expired)!;
      expect(new Date(expired.expiresAt).getTime()).toBeLessThan(Date.now());
      expect(JSON.stringify(rows)).not.toContain(company.share.activeToken);
    }
    expect(first.companies.gamma.share).toEqual({ active: "", activeToken: "", expired: "", expiredToken: "" });
  });

  it("seeds cost rates, a catalogue cost price and three time entries on the in-progress project (M03/B6)", async () => {
    for (const company of [first.companies.alpha, first.companies.beta]) {
      const rates = await User.find({ companyId: company.id, role: { $in: ["technician", "manager", "standard_user"] } }).select("role hourlyCostRate").lean();
      expect(Object.fromEntries(rates.map((row) => [row.role, row.hourlyCostRate ?? null]))).toEqual({ technician: 45, manager: 60, standard_user: null });
      const item = await CatalogueItem.findOne({ _id: company.catalogueItems[0] }).lean();
      expect(item).toMatchObject({ priceExcludingTax: 1000, costPriceExcludingTax: 600 });
      const entries = await TimeEntry.find({ companyId: company.id, deletedAt: null }).lean();
      expect(entries.map((row) => String(row._id)).sort()).toEqual(Object.values(company.timeEntries).sort());
      expect(entries.every((row) => String(row.projectId) === company.projects.inProgress)).toBe(true);
      const byId = new Map(entries.map((row) => [String(row._id), row]));
      expect(byId.get(company.timeEntries.technician)).toMatchObject({ hours: 8, costRateSnapshot: 45, userId: expect.anything() });
      expect(String(byId.get(company.timeEntries.technician)!.userId)).toBe(company.users.technician!.id);
      expect(byId.get(company.timeEntries.manager)).toMatchObject({ hours: 4, costRateSnapshot: 60 });
      expect(byId.get(company.timeEntries.noRate)).toMatchObject({ hours: 3, costRateSnapshot: null });
      expect(entries.every((row) => new Date(row.date).toISOString().endsWith("T00:00:00.000Z"))).toBe(true);
    }
    expect(first.companies.gamma.timeEntries).toEqual({ technician: "", manager: "", noRate: "" });
  });

  it("seeds a review tender per full company and the construction flag on Alpha only (M04/B2)", async () => {
    const construction = async (id: string) =>
      (await Company.findOne({ _id: id }).select("featureFlags").lean<{ featureFlags?: { construction?: boolean } }>())?.featureFlags?.construction ?? false;
    expect(await construction(first.companies.alpha.id)).toBe(true);
    expect(await construction(first.companies.beta.id)).toBe(false);
    expect(await construction(first.companies.gamma.id)).toBe(false);
    for (const company of [first.companies.alpha, first.companies.beta]) {
      const tender = await TenderDocument.findOne({ _id: company.tenders.review, companyId: company.id }).lean<{
        status: string;
        sourceType: string;
        clientId: unknown;
        original: { mimeType: string; sha256: string };
        rows: Array<{ kind: string; number: string | null; unit: string | null; quantity: number | null; parentRowId: string | null; rowId: string }>;
        rowsOriginal: unknown[];
        stats: Record<string, number>;
      }>();
      expect(tender).toMatchObject({ status: "review", sourceType: "csv", original: { mimeType: "text/csv" } });
      expect(String(tender!.clientId)).toBe(company.clients[0]);
      expect(tender!.original.sha256).toMatch(/^[a-f0-9]{64}$/);
      expect(tender!.rows.map((row) => [row.kind, row.number, row.unit, row.quantity])).toEqual([
        ["section", "1", null, null],
        ["item", "1.1", "m²", 125.5],
        ["item", "1.2", "ml", 42],
        ["section", "2", null, null],
        ["item", "2.1", "U", 3],
        ["note", null, null, null],
      ]);
      expect(tender!.rows[1].parentRowId).toBe(tender!.rows[0].rowId);
      expect(tender!.rows[5].parentRowId).toBe(tender!.rows[3].rowId);
      expect(tender!.rowsOriginal).toHaveLength(6);
      expect(tender!.stats).toEqual({ rowCount: 6, itemCount: 3, sectionCount: 2, issueCount: 0 });
    }
    expect(first.companies.gamma.tenders).toEqual({ review: "" });
  });

  it("refuses non-local databases", () => {
    expect(() => assertSafeSeedUri("mongodb+srv://u:p@cluster0.example.mongodb.net/prod")).toThrow(/non-local/);
    expect(() => assertSafeSeedUri("mongodb://db.example.com:27017/prod")).toThrow(/non-local/);
    expect(() => assertSafeSeedUri(undefined)).toThrow(/not set/);
    expect(assertSafeSeedUri("mongodb://127.0.0.1:51234/?replicaSet=testset")).toContain("127.0.0.1");
  });
});
