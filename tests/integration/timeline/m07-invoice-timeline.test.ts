/**
 * M07/B7: project-billing documents on the project timeline (M07-D18). Advance / progress / final invoices and credit
 * notes appear (newest first, money in refs) only for viewers with invoices:view AND projectFinancials:view; standard
 * invoices linked to the project never do (unchanged M06 behaviour); the source is served by invoice_project_timeline.
 */
import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import Invoice from "@/db/models/Invoice";
import { decodeTimelineCursor, getProjectTimeline, timelineQueries, type TimelineViewer } from "@/lib/projects/timeline";
import { makeClient, makeCompany, makeInvoice, makeProject, makeProjectInvoice, makeUser, setCompanyOwner } from "@/tests/setup/factories";
import { expectIndexUsed } from "@/tests/setup/index-usage";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { planStages } from "../media/helpers";

let W: { companyId: mongoose.Types.ObjectId; ownerId: string; projectId: mongoose.Types.ObjectId; ids: Record<string, string> };

const viewer = (overrides: Partial<TimelineViewer> = {}): TimelineViewer => ({
  userId: W.ownerId,
  canViewChat: false,
  canManageChat: false,
  canViewStock: false,
  canViewAudit: false,
  canViewMaterialCost: false,
  canViewProjectFinancials: true,
  canViewInvoices: true,
  ...overrides,
});

beforeAll(startMongo);
afterAll(stopMongo);
beforeEach(async () => {
  await clearDb();
  const company = await makeCompany({ name: "Timeline billing" });
  const owner = await makeUser({ companyId: company._id, role: "administrator" });
  await setCompanyOwner(company._id, owner._id);
  const client = await makeClient({ userId: owner._id, companyId: company._id });
  const project = await makeProject({ companyId: company._id, createdBy: owner._id, clientId: client._id, number: "PRJ-2026-081", status: "in_progress" });
  const common = { userId: owner._id, companyId: company._id, projectId: project._id, client };
  const standard = await makeInvoice({ userId: owner._id, companyId: company._id, client, sequence: 1 });
  await Invoice.collection.updateOne({ _id: standard._id }, { $set: { projectId: project._id, date: new Date("2026-06-09T10:00:00Z") } });
  const advance = await makeProjectInvoice({ ...common, invoiceKind: "advance", invoiceNumber: "FAC-2026-002", sequence: 2, date: new Date("2026-06-10T10:00:00Z"), totalExcludingTax: 300000, totalVat: 51000 });
  const progress = await makeProjectInvoice({ ...common, invoiceKind: "progress", invoiceNumber: "FAC-2026-003", sequence: 3, date: new Date("2026-06-11T10:00:00Z"), totalExcludingTax: 280000, totalVat: 47600 });
  const credit = await makeProjectInvoice({ ...common, invoiceKind: "credit_note", invoiceNumber: "AV-2026-001", date: new Date("2026-06-12T10:00:00Z"), totalExcludingTax: 20000, totalVat: 3400, creditNoteOfInvoiceId: progress._id });
  W = { companyId: company._id, ownerId: String(owner._id), projectId: project._id, ids: { standard: String(standard._id), advance: String(advance._id), progress: String(progress._id), credit: String(credit._id) } };
});

describe("project timeline: billing documents", () => {
  it("lists advance / progress / credit note newest first with money; never the standard invoice", async () => {
    const page = await getProjectTimeline({ companyId: W.companyId, projectId: W.projectId, viewer: viewer(), cursor: null, limit: 30 });
    const invoices = page.items.filter((item) => item.type === "invoice");
    expect(invoices.map((item) => item.id)).toEqual([W.ids.credit, W.ids.progress, W.ids.advance]);
    expect(invoices[0]).toMatchObject({
      summary: "__i18n__:billing.timeline.credit_note",
      actor: { id: W.ownerId },
      refs: { invoiceId: W.ids.credit, number: "AV-2026-001", kind: "credit_note", totalExcludingTax: 20000, creditNoteOfInvoiceId: W.ids.progress },
    });
    expect(invoices[2].summary).toBe("__i18n__:billing.timeline.advance");
    expect(page.items.some((item) => item.id === W.ids.standard)).toBe(false);
  });

  it("hidden without invoices:view or without projectFinancials:view", async () => {
    for (const overrides of [{ canViewInvoices: false }, { canViewProjectFinancials: false }, { canViewInvoices: undefined }]) {
      const page = await getProjectTimeline({ companyId: W.companyId, projectId: W.projectId, viewer: viewer(overrides), cursor: null, limit: 30 });
      expect(page.items.filter((item) => item.type === "invoice")).toEqual([]);
    }
  });

  it("cursor pages without gap or duplicate", async () => {
    const first = await getProjectTimeline({ companyId: W.companyId, projectId: W.projectId, viewer: viewer(), cursor: null, limit: 2 });
    expect(first.items.map((item) => item.id)).toEqual([W.ids.credit, W.ids.progress]);
    const second = await getProjectTimeline({ companyId: W.companyId, projectId: W.projectId, viewer: viewer(), cursor: decodeTimelineCursor(first.nextCursor!), limit: 2 });
    expect(second.items.map((item) => item.id)).toEqual([W.ids.advance]);
    expect(second.nextCursor).toBeNull();
  });

  it("is served by invoice_project_timeline without a SORT stage (first page and cursor page)", async () => {
    for (const cursor of [null, { at: new Date("2026-06-11T10:00:00Z"), id: new mongoose.Types.ObjectId() }]) {
      const query = timelineQueries(W.companyId, W.projectId, cursor).invoice;
      await expectIndexUsed(Invoice, query.filter, { ...query.sort }, 31);
      const plan = await planStages(Invoice, query.filter, { ...query.sort }, 31, query.hint);
      expect(plan.stages).not.toContain("SORT");
      expect(plan.indexes).toContain("invoice_project_timeline");
    }
  });
});
