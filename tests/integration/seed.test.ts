import { createHash } from "crypto";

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
import WorkItem from "@/db/models/WorkItem";
import ProjectAssignment from "@/db/models/ProjectAssignment";
import AbsenceRequest from "@/db/models/AbsenceRequest";
import ChecklistTemplate from "@/db/models/ChecklistTemplate";
import ProjectChecklist from "@/db/models/ProjectChecklist";
import CompanyUsage from "@/db/models/CompanyUsage";
import ExternalParticipant from "@/db/models/ExternalParticipant";
import Material from "@/db/models/Material";
import MaterialRequirement from "@/db/models/MaterialRequirement";
import ProjectMedia from "@/db/models/ProjectMedia";
import ProjectMessage from "@/db/models/ProjectMessage";
import ProjectThread from "@/db/models/ProjectThread";
import PurchaseOrder from "@/db/models/PurchaseOrder";
import StockMovement from "@/db/models/StockMovement";
import Amendment from "@/db/models/Amendment";
import InvoiceSchedule from "@/db/models/InvoiceSchedule";
import ProgressEntry from "@/db/models/ProgressEntry";
import CompletionReport from "@/db/models/CompletionReport";
import { getCompanySettings } from "@/db/repository/company-settings";
import { computeProjectFinancials, contractTotalFromWorkItems } from "@/lib/construction/project-finance";
import { isProjectMediaOriginalKey } from "@/lib/media/keys";
import { formatPurchaseOrderNumber, purchaseOrderCounterKey } from "@/lib/numbering/purchase-order";
import { businessToday } from "@/lib/calendar/view";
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
      // M04/B6: + one accepted structured quote per full company (DEV-2026-005).
      Quote: 10,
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
      // M04/B6: the structured quote is DEV-2026-005, the project from it PRJ-2026-004.
      expect(byKey).toMatchObject({ "quote:2026": 5, "invoice:2026": 3, "project:2026": 4 });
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
        // M04/B6: the project created from the accepted structured quote.
        ["PRJ-2026-004", "planned"],
      ]);
      const inProgress = rows[0];
      expect(String(inProgress._id)).toBe(company.projects.inProgress);
      expect(inProgress.teamUserIds.map(String).sort()).toEqual([company.users.technician!.id, company.users.standard_user!.id].sort());
      expect(String(inProgress.supervisorId)).toBe(company.users.manager!.id);
      expect(String((await Quote.findOne({ _id: company.quotes.accepted }).lean())?.projectId)).toBe(company.projects.inProgress);
      expect(String((await Invoice.findOne({ _id: company.invoices.paid }).lean())?.projectId)).toBe(company.projects.inProgress);
      expect((await Expense.findOne({ _id: company.expenses[0] }).lean())?.projectId).toBe(company.projects.inProgress);
      // M04/B6: PRJ-2026-004 (the project created from the structured quote) moves the counter to 4.
      expect((await Counter.findOne({ companyId: company.id, key: "project:2026" }).lean())?.seq).toBe(4);
    }
    expect(first.companies.gamma.projects).toEqual({ draft: "", inProgress: "", completed: "" });
    expect(await Project.countDocuments({})).toBe(8);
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
      // The security matrix's fleet and claim documents (SeedCompany.isolation) are not project documents.
      const isolationDocuments = [company.isolation.fleetDocument, company.isolation.claimDocument];
      const documents = await DocumentModel.find({ companyId: company.id, _id: { $nin: isolationDocuments } }).lean();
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
  it("seeds an accepted structured quote and the project created from it with its work items (M04/B6)", async () => {
    for (const company of [first.companies.alpha, first.companies.beta]) {
      const ids = company.quoteProject;
      const quote = await Quote.findOne({ _id: ids.quote, companyId: company.id }).lean<{
        quoteNumber: string;
        status: string;
        signedStatus: string;
        projectId: unknown;
        totalExcludingTax: number;
        lineItems: Array<{ _id: unknown; kind: string; number: string | null; unit: string | null; quantity: number; totalExcludingTax: number }>;
      }>();
      expect(quote).toMatchObject({ quoteNumber: "DEV-2026-005", status: "accepted", signedStatus: "signed" });
      expect(quote!.lineItems.map((line) => [line.kind, line.number, line.unit, line.quantity])).toEqual([
        ["section", "1", null, 0],
        ["item", "1.1", "m3", 12.5],
        ["item", "1.2", "ml", 40],
        ["note", null, null, 0],
        ["section", "2", null, 0],
        ["item", "2.1", "m²", 85.25],
        ["subtotal", null, null, 0],
      ]);
      // 12.5 × 95.00 + 40 × 68.00 + 85.25 × 24.00 = 1 187.50 + 2 720.00 + 2 046.00
      expect(quote!.totalExcludingTax).toBe(595350);
      expect(String(quote!.projectId)).toBe(ids.project);

      const project = await Project.findOne({ _id: ids.project, companyId: company.id }).lean<{ number: string; status: string; sourceQuoteId: unknown; budget: { amountExclTax: number }; supervisorId: unknown; teamUserIds: unknown[] }>();
      expect(project).toMatchObject({ number: "PRJ-2026-004", status: "planned", budget: { amountExclTax: 5953.5 } });
      expect(String(project!.sourceQuoteId)).toBe(ids.quote);
      expect(String(project!.supervisorId)).toBe(company.users.manager!.id);
      expect(project!.teamUserIds.map(String)).toEqual([company.users.technician!.id]);

      const items = await WorkItem.find({ companyId: company.id, projectId: ids.project }).sort({ order: 1 }).lean<Array<{ _id: unknown; kind: string; number: string | null; parentId: unknown; contractQuantity: number; contractAmountExcludingTax: number; sourceQuoteLineId: unknown }>>();
      expect(items.map((item) => String(item._id))).toEqual(ids.workItems);
      expect(items.map((item) => [item.kind, item.number, item.contractQuantity])).toEqual([
        ["section", "1", 0],
        ["item", "1.1", 12.5],
        ["item", "1.2", 40],
        ["note", null, 0],
        ["section", "2", 0],
        ["item", "2.1", 85.25],
      ]);
      expect(String(items[1].parentId)).toBe(String(items[0]._id));
      expect(String(items[5].parentId)).toBe(String(items[4]._id));
      expect(items.reduce((sum, item) => sum + item.contractAmountExcludingTax, 0)).toBe(quote!.totalExcludingTax);
      expect(String(items[1].sourceQuoteLineId)).toBe(String(quote!.lineItems[1]._id));
    }
    expect(first.companies.gamma.quoteProject).toEqual({ quote: "", project: "", workItems: [] });
  });
  it("seeds the technician's assignment on the in-progress project from today (M05/B1)", async () => {
    const today = businessToday();
    for (const company of [first.companies.alpha, first.companies.beta]) {
      const row = await ProjectAssignment.findOne({ _id: company.planning.technicianToday, companyId: company.id }).lean<{
        projectId: unknown;
        userId: unknown;
        role: string;
        startDate: Date;
        endDate: Date;
        startTime: string;
        departureTime: string;
        instructions: string;
        deletedAt: Date | null;
      }>();
      expect(row).toBeTruthy();
      expect(String(row!.projectId)).toBe(company.projects.inProgress);
      expect(String(row!.userId)).toBe(company.users.technician!.id);
      expect(row!.role).toBe("worker");
      expect(row!.startDate.toISOString().slice(0, 10)).toBe(today);
      expect(row!.startTime).toMatch(/^([01]\d|2[0-3]):[0-5]\d$/);
      expect(row!.departureTime <= row!.startTime).toBe(true);
      expect(row!.instructions.length).toBeGreaterThan(0);
      expect(row!.deletedAt).toBeNull();
    }
    expect(first.companies.gamma.planning).toEqual({ technicianToday: "" });
  });
  it("seeds a pending holiday and an approved sickness with a private sick note (M05/B2)", async () => {
    for (const company of [first.companies.alpha, first.companies.beta]) {
      const pending = await AbsenceRequest.findOne({ _id: company.absences.pending, companyId: company.id }).lean<{ userId: unknown; status: string; type: string; attachment: unknown }>();
      expect(pending).toMatchObject({ status: "pending", type: "holiday", attachment: null });
      expect(String(pending!.userId)).toBe(company.users.standard_user!.id);
      const sick = await AbsenceRequest.findOne({ _id: company.absences.sickNote, companyId: company.id }).lean<{ userId: unknown; status: string; type: string; reviewedBy: unknown; attachment: { storageKey: string; fileName: string } }>();
      expect(sick).toMatchObject({ status: "approved", type: "sickness", attachment: { fileName: "sick-note.pdf" } });
      expect(String(sick!.userId)).toBe(company.users.technician!.id);
      expect(String(sick!.reviewedBy)).toBe(company.users.manager!.id);
      expect(sick!.attachment.storageKey.startsWith(`companies/${company.id}/absences/`)).toBe(true);
    }
    expect(first.companies.gamma.absences).toEqual({ pending: "", sickNote: "" });
  });
  it("seeds the default checklist template and today's checklist of the in-progress project (M05/B3)", async () => {
    const today = businessToday();
    for (const company of [first.companies.alpha, first.companies.beta]) {
      expect(await ChecklistTemplate.countDocuments({ companyId: company.id, isDefault: true })).toBe(1);
      const template = await ChecklistTemplate.findOne({ _id: company.checklists.template, companyId: company.id }).lean<{ items: Array<{ itemId: string; category: string }> }>();
      expect(template!.items).toHaveLength(13);
      expect(new Set(template!.items.map((item) => item.category))).toEqual(new Set(["materials", "tools", "machinery", "safety", "documents", "instructions"]));
      const checklist = await ProjectChecklist.findOne({ _id: company.checklists.today, companyId: company.id }).lean<{ projectId: unknown; date: Date; status: string; items: Array<{ itemId: string; confirmed: boolean; source: string }> }>();
      expect(String(checklist!.projectId)).toBe(company.projects.inProgress);
      expect(checklist!.date.toISOString().slice(0, 10)).toBe(today);
      expect(checklist!.status).toBe("open");
      expect(checklist!.items.map((item) => item.itemId)).toEqual(template!.items.map((item) => item.itemId));
      expect(checklist!.items.every((item) => !item.confirmed && item.source === "template")).toBe(true);
    }
    expect(first.companies.gamma.checklists).toEqual({ template: "", today: "" });
  });
});

describe("scripts/seed-test.ts: M06 records (B1)", () => {
  type Ledger = { type: string; quantity: number };
  const replay = (rows: Ledger[]) =>
    rows.reduce(
      (state, row) => {
        if (row.type === "receipt" || row.type === "return" || row.type === "adjustment") state.onHand += row.quantity;
        if (row.type === "reservation") state.reserved += row.quantity;
        if (row.type === "release") state.reserved -= row.quantity;
        if (row.type === "consumption") state.onHand -= row.quantity;
        return state;
      },
      { onHand: 0, reserved: 0 }
    );

  it("seeds 6 Alpha materials and 1 Beta material whose stock caches equal the ledger replay", async () => {
    const alpha = first.companies.alpha;
    expect(alpha.materials.all).toHaveLength(6);
    expect(first.companies.beta.materials.all).toHaveLength(1);
    for (const company of [alpha, first.companies.beta]) {
      for (const id of company.materials.all) {
        const material = await Material.findOne({ _id: id, companyId: company.id }).lean<{ stockOnHand: number; stockReserved: number }>();
        const rows = await StockMovement.find({ companyId: company.id, materialId: id }).lean<Ledger[]>();
        expect({ onHand: material!.stockOnHand, reserved: material!.stockReserved }).toEqual(replay(rows));
        expect(material!.stockOnHand - material!.stockReserved).toBeGreaterThanOrEqual(0);
      }
    }
    const cement = await Material.findOne({ _id: alpha.materials.cement, companyId: alpha.id }).lean<{ stockOnHand: number; stockReserved: number; defaultSupplierId: unknown }>();
    expect(cement).toMatchObject({ stockOnHand: 100, stockReserved: 20 });
    expect(String(cement!.defaultSupplierId)).toBe(alpha.suppliers[0]);
    const render = await Material.findOne({ _id: alpha.materials.render, companyId: alpha.id }).lean<{ defaultSupplierId: unknown; sku: unknown }>();
    expect(render).toMatchObject({ defaultSupplierId: null, sku: null });
    const conduit = await Material.findOne({ _id: alpha.materials.conduit, companyId: alpha.id }).lean<{ stockOnHand: number; reorderLevel: number }>();
    expect(conduit!.stockOnHand).toBeLessThan(conduit!.reorderLevel);
    const withSupplier = await Material.countDocuments({ companyId: alpha.id, defaultSupplierId: { $ne: null } });
    expect(withSupplier).toBe(5);
  });

  it("seeds the three requirement cases on the in-progress project (stocked, partial, zero stock)", async () => {
    const alpha = first.companies.alpha;
    const rows = await MaterialRequirement.find({ companyId: alpha.id, projectId: alpha.projects.inProgress }).lean<Array<{ _id: unknown; requiredQty: number; reservedQty: number; orderedQty: number; status: string }>>();
    const byId = new Map(rows.map((row) => [String(row._id), row]));
    expect(byId.get(alpha.requirements.stocked)).toMatchObject({ requiredQty: 20, reservedQty: 20, status: "reserved" });
    expect(byId.get(alpha.requirements.partial)).toMatchObject({ requiredQty: 5, reservedQty: 2.5, status: "partially_reserved" });
    expect(byId.get(alpha.requirements.zeroStock)).toMatchObject({ requiredQty: 40, reservedQty: 0, orderedQty: 40, status: "ordered" });
    const reservedByRequirement = await StockMovement.find({ companyId: alpha.id, type: "reservation" }).lean<Array<{ requirementId: unknown; quantity: number; projectId: unknown }>>();
    for (const movement of reservedByRequirement) {
      expect(String(movement.projectId)).toBe(alpha.projects.inProgress);
      expect(byId.get(String(movement.requirementId))!.reservedQty).toBe(movement.quantity);
    }
    expect(first.companies.beta.requirements.stocked).not.toBe("");
    expect(first.companies.gamma.requirements).toEqual({ stocked: "", partial: "", zeroStock: "" });
  });

  it("seeds one PO per status draft / pending_approval / sent with continuous BC numbers, totals and the counter", async () => {
    const alpha = first.companies.alpha;
    const now = new Date();
    const pos = await PurchaseOrder.find({ companyId: alpha.id }).sort({ number: 1 }).lean<Array<{ _id: unknown; number: string; status: string; totalExclTax: number; totalVat: number; totalInclTax: number; requestedBy: unknown; submittedBy: unknown; approvedBy: unknown; pdfStorageKey: string | null; lines: Array<{ _id: unknown; requirementId: unknown }> }>>();
    expect(pos.map((po) => po.number)).toEqual([1, 2, 3].map((seq) => formatPurchaseOrderNumber(now, seq)));
    expect(pos.map((po) => po.status)).toEqual(["draft", "pending_approval", "sent"]);
    expect(pos.map((po) => [po.totalExclTax, po.totalVat, po.totalInclTax])).toEqual([
      [220, 37.4, 257.4],
      [60, 10.2, 70.2],
      [166, 28.22, 194.22],
    ]);
    const [, pending, sent] = pos;
    expect(String(pending.requestedBy)).toBe(alpha.users.manager!.id);
    expect(String(pending.submittedBy)).toBe(alpha.users.manager!.id);
    expect(String(sent.approvedBy)).toBe(alpha.users.administrator!.id);
    expect(String(sent.lines[0]._id)).toBe(alpha.purchaseOrders.sentLine);
    expect(String(sent.lines[0].requirementId)).toBe(alpha.requirements.zeroStock);
    expect(sent.pdfStorageKey!.startsWith(`companies/${alpha.id}/purchase-orders/${alpha.purchaseOrders.sent}/`)).toBe(true);
    const counter = await Counter.findOne({ companyId: alpha.id, key: purchaseOrderCounterKey(now) }).lean<{ seq: number }>();
    expect(counter!.seq).toBe(3);
    expect(await PurchaseOrder.countDocuments({ companyId: first.companies.beta.id })).toBe(1);
  });

  it("seeds 6 ready Alpha photos across the 3 phases (one shared externally) with keys in the company's media area", async () => {
    const alpha = first.companies.alpha;
    const media = await ProjectMedia.find({ companyId: alpha.id }).lean<Array<{ _id: unknown; projectId: unknown; phase: string; category: string; processingStatus: string; sharedExternally: boolean; original: { storageKey: string; checksum: string; sizeBytes: number }; thumbnail: { storageKey: string }; display: { storageKey: string } }>>();
    expect(media).toHaveLength(6);
    expect(media.map((row) => row.phase).sort()).toEqual(["after", "after", "before", "before", "during", "during"]);
    expect(media.filter((row) => row.sharedExternally).map((row) => String(row._id))).toEqual([alpha.media.shared]);
    expect(media.find((row) => String(row._id) === alpha.media.defect)!.category).toBe("defect");
    for (const row of media) {
      expect(row.processingStatus).toBe("ready");
      expect(String(row.projectId)).toBe(alpha.projects.inProgress);
      expect(isProjectMediaOriginalKey({ companyId: alpha.id, projectId: alpha.projects.inProgress, key: row.original.storageKey })).toBe(true);
      expect(row.thumbnail.storageKey.endsWith("/thumb.jpg")).toBe(true);
      expect(row.display.storageKey.endsWith("/display.jpg")).toBe(true);
      expect(row.original.checksum).toMatch(/^[a-f0-9]{64}$/);
    }
    expect(first.companies.beta.media.all).toHaveLength(1);
    expect(first.companies.gamma.media.all).toEqual([]);
  });

  it("seeds internal + external threads; the participants' raw tokens are 43 chars and only their SHA-256 is stored", async () => {
    const alpha = first.companies.alpha;
    const internal = await ProjectThread.findOne({ _id: alpha.chat.internalThread, companyId: alpha.id }).lean<{ visibility: string; externalParticipantIds: unknown[] }>();
    expect(internal).toMatchObject({ visibility: "internal", externalParticipantIds: [] });
    const external = await ProjectThread.findOne({ _id: alpha.chat.externalThread, companyId: alpha.id }).lean<{ visibility: string; externalParticipantIds: unknown[] }>();
    expect(external!.visibility).toBe("external");
    expect(external!.externalParticipantIds.map(String).sort()).toEqual([alpha.chat.participant, alpha.chat.revokedParticipant, alpha.chat.expiredParticipant].sort());
    expect(await ProjectMessage.countDocuments({ companyId: alpha.id, threadId: alpha.chat.internalThread })).toBe(2);
    expect(await ProjectMessage.countDocuments({ companyId: alpha.id, threadId: alpha.chat.externalThread })).toBe(2);
    const shared = await ProjectMessage.findOne({ _id: alpha.chat.externalMessage, companyId: alpha.id }).lean<{ mediaIds: unknown[] }>();
    expect(shared!.mediaIds.map(String)).toEqual([alpha.media.shared]);
    const now = Date.now();
    for (const [id, token, state] of [
      [alpha.chat.participant, alpha.chat.participantToken, "active"],
      [alpha.chat.revokedParticipant, alpha.chat.revokedToken, "revoked"],
      [alpha.chat.expiredParticipant, alpha.chat.expiredToken, "expired"],
    ] as const) {
      expect(token).toHaveLength(43);
      const row = await ExternalParticipant.findOne({ _id: id, companyId: alpha.id }).lean<{ tokenHash: string; revokedAt: Date | null; tokenExpiresAt: Date }>();
      expect(row!.tokenHash).toBe(createHash("sha256").update(token).digest("hex"));
      expect(JSON.stringify(row)).not.toContain(token);
      expect(row!.revokedAt !== null).toBe(state === "revoked");
      expect(row!.tokenExpiresAt.getTime() < now).toBe(state === "expired");
    }
    expect(first.companies.beta.chat.participantToken).not.toBe(alpha.chat.participantToken);
    expect(first.companies.gamma.chat.participant).toBe("");
  });

  it("seeds the current month's CompanyUsage with the media bytes", async () => {
    for (const company of [first.companies.alpha, first.companies.beta]) {
      const usage = await CompanyUsage.findOne({ companyId: company.id, period: company.usage.period }).lean<{ storageBytes: number }>();
      expect(company.usage.period).toBe(businessToday().slice(0, 7));
      expect(usage!.storageBytes).toBe(company.usage.storageBytes);
      expect(company.usage.storageBytes).toBeGreaterThan(0);
    }
  });

  it("re-running the seed keeps the M06 records unique", async () => {
    await runSeed({ writeIdsFile: false });
    expect(await Material.countDocuments({})).toBe(7);
    expect(await StockMovement.countDocuments({})).toBe(5);
    expect(await PurchaseOrder.countDocuments({})).toBe(4);
    expect(await ProjectMedia.countDocuments({})).toBe(7);
    expect(await ExternalParticipant.countDocuments({})).toBe(4);
    expect(await CompanyUsage.countDocuments({})).toBe(2);
  });
  // ── M07/B1 (M07-D12: on existing projects; the M03–M06 counts above are unchanged) ──
  it("seeds the §5.1 work item on the in-progress project and the multi-VAT items on the completed project (M07)", async () => {
    for (const company of [first.companies.alpha, first.companies.beta]) {
      const m07 = company.m07;
      expect(m07.journeyProject).toBe(company.projects.inProgress);
      expect(m07.multiVatProject).toBe(company.projects.completed);
      const journey = await WorkItem.find({ companyId: company.id, projectId: m07.journeyProject }).sort({ order: 1 }).lean<Array<Record<string, unknown>>>();
      expect(journey.map((item) => [String(item._id), item.kind, item.number, item.contractQuantity, item.originalContractQuantity, item.unitPriceExcludingTax, item.vatRate, item.source, item.completedQuantity, item.invoicedQuantity])).toEqual([
        [m07.journeySection, "section", "1", 0, 0, 0, 0, "quote", 0, 0],
        [m07.journeyWorkItem, "item", "1.1", 100, 100, 10000, 17, "quote", 0, 0],
      ]);
      const multi = await WorkItem.find({ companyId: company.id, projectId: m07.multiVatProject, kind: "item" }).sort({ order: 1 }).lean<Array<Record<string, unknown>>>();
      expect(multi.map((item) => String(item._id))).toEqual(m07.multiVatItems);
      expect(multi.map((item) => [item.vatRate, item.contractQuantity, item.unitPriceExcludingTax, item.completedQuantity, item.completedPercent])).toEqual([
        [17, 20, 4500, 12, 60],
        [8, 8, 12000, 0, 0],
        [3, 35.5, 2250, 0, 0],
      ]);
      const finance = (items: Array<Record<string, unknown>>) =>
        items.map((item) => ({ id: String(item._id), kind: item.kind as string, status: item.status as string, source: item.source as string, contractQuantity: item.contractQuantity as number, originalContractQuantity: item.originalContractQuantity as number, unitPriceExclTax: item.unitPriceExcludingTax as number, vatRate: item.vatRate as number, completedQuantity: item.completedQuantity as number }));
      expect(contractTotalFromWorkItems(finance(journey))).toBe(1000000);
      const multiFinancials = computeProjectFinancials({ workItems: finance(multi), amendments: [], invoices: [], creditNotes: [], payments: [] });
      expect([multiFinancials.CT, multiFinancials.W]).toEqual([90000 + 96000 + 79875, 54000]);
    }
    expect(first.companies.gamma.m07.journeyWorkItem).toBe("");
  });

  it("seeds a progress history whose last entry equals the work-item caches (M07)", async () => {
    const alpha = first.companies.alpha;
    const entries = await ProgressEntry.find({ companyId: alpha.id, workItemId: alpha.m07.multiVatItems[0] }).sort({ recordedAt: 1 }).lean<Array<Record<string, unknown>>>();
    expect(entries.map((entry) => String(entry._id))).toEqual(alpha.m07.progressEntries);
    expect(entries.map((entry) => [entry.mode, entry.inputValue, entry.cumulativeQuantity, entry.cumulativePercent, entry.previousCumulativeQuantity])).toEqual([
      ["percent", 40, 8, 40, 0],
      ["quantity", 12, 12, 60, 8],
    ]);
    const item = await WorkItem.findOne({ _id: alpha.m07.multiVatItems[0], companyId: alpha.id }).lean<Record<string, unknown>>();
    expect([item!.completedQuantity, item!.completedPercent]).toEqual([entries[1].cumulativeQuantity, entries[1].cumulativePercent]);
    expect(item!.lastProgressAt).toEqual(entries[1].recordedAt);
  });

  it("seeds a reported field amendment, a 3-entry schedule and billing defaults; Beta has a sent amendment with a hashed token (M07)", async () => {
    for (const company of [first.companies.alpha, first.companies.beta]) {
      const reported = await Amendment.findOne({ _id: company.m07.reportedAmendment, companyId: company.id }).lean<Record<string, unknown>>();
      expect(reported).toMatchObject({ status: "reported", origin: "field_report", number: null, lines: [] });
      expect(String(reported!.reportedBy)).toBe(company.users.technician!.id);
      const schedule = await InvoiceSchedule.findOne({ _id: company.m07.schedule, companyId: company.id }).lean<{ projectId: unknown; entries: Array<{ _id: unknown; type: string; status: string }> }>();
      expect(String(schedule!.projectId)).toBe(company.m07.multiVatProject);
      expect(schedule!.entries.map((entry) => [String(entry._id), entry.type, entry.status])).toEqual([
        [company.m07.scheduleEntries[0], "advance", "planned"],
        [company.m07.scheduleEntries[1], "progress", "planned"],
        [company.m07.scheduleEntries[2], "final", "planned"],
      ]);
      const settings = await getCompanySettings(company.id);
      expect(settings.billing).toMatchObject({ advanceRecoveryMode: "prorata", allowProgressOverrun: false, amendmentValidityDays: 30, completionLinkValidityDays: 14 });
    }
    const alpha = first.companies.alpha;
    expect([alpha.m07.sentAmendment, alpha.m07.sentAmendmentToken]).toEqual(["", ""]);
    const beta = first.companies.beta;
    expect(beta.m07.sentAmendmentToken).toHaveLength(43);
    const sent = await Amendment.findOne({ _id: beta.m07.sentAmendment, companyId: beta.id }).lean<Record<string, unknown> & { signing: { tokenHash: string; tokenExpiresAt: Date } }>();
    expect(sent).toMatchObject({ status: "sent", number: `AVN-${businessToday().slice(0, 4)}-001`, totals: { netExclTax: 5000, vat: 850, netInclTax: 5850 } });
    expect(sent!.signing.tokenHash).toBe(createHash("sha256").update(beta.m07.sentAmendmentToken).digest("hex"));
    expect(JSON.stringify(sent)).not.toContain(beta.m07.sentAmendmentToken);
    expect(sent!.signing.tokenExpiresAt.getTime()).toBeGreaterThan(Date.now());
    expect((await Counter.findOne({ companyId: beta.id, key: `amendment:${businessToday().slice(0, 4)}` }).lean())?.seq).toBe(1);
  });

  it("seeds a draft completion report with one open reservation on the multi-VAT project (M07)", async () => {
    for (const company of [first.companies.alpha, first.companies.beta]) {
      const report = await CompletionReport.findOne({ _id: company.m07.completionReport, companyId: company.id }).lean<Record<string, unknown> & { reservations: Array<{ _id: unknown; resolvedAt: unknown }> }>();
      expect(report).toMatchObject({ status: "draft", version: 1, pdfStorageKey: null });
      expect(String(report!.projectId)).toBe(company.m07.multiVatProject);
      expect(report!.reservations.map((reservation) => [String(reservation._id), reservation.resolvedAt])).toEqual([[company.m07.completionReservation, null]]);
    }
    expect(first.companies.gamma.m07.completionReport).toBe("");
  });

  it("re-running the seed keeps the M07 records unique", async () => {
    await runSeed({ writeIdsFile: false });
    expect(await ProgressEntry.countDocuments({})).toBe(4);
    expect(await Amendment.countDocuments({})).toBe(3);
    expect(await InvoiceSchedule.countDocuments({})).toBe(1 + 1);
    expect(await CompletionReport.countDocuments({})).toBe(2);
    expect(await WorkItem.countDocuments({ projectId: { $in: [first.companies.alpha.m07.journeyProject, first.companies.beta.m07.journeyProject] } })).toBe(4);
  });
});

