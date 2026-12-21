/**
 * Test report v3 (C6, I13, I22, I23): a chantier made from a signed quote takes its subject, dates, site address,
 * retention and bill-to; chantier invoices go to the bill-to; the template-fields migration moves the duplicated
 * custom fields into the built-in ones.
 */
import { mkdtempSync } from "fs";
import os from "os";
import path from "path";

import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import CustomFieldDefinition from "@/db/models/CustomFieldDefinition";
import InvoiceSchedule from "@/db/models/InvoiceSchedule";
import Project from "@/db/models/Project";
import Quote from "@/db/models/Quote";
import { issueProjectInvoice } from "@/db/repository/project-billing";
import { updateProject, type ProjectAccess } from "@/db/repository/project";
import { createProjectFromQuote } from "@/db/repository/work-item";
import { runTemplateFields } from "@/scripts/migrations/20261216-template-fields";
import { makeClient, makeCustomFieldDefinition, makeProject, makeQuote } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { buildBillingWorld, type BillingWorld } from "./b5-helpers";

let W: BillingWorld;
let admin: ProjectAccess;

beforeAll(startMongo);
afterAll(stopMongo);
beforeEach(async () => {
  await clearDb();
  W = await buildBillingWorld({ name: "Terms SARL" });
  admin = { userId: W.admin.id, role: "administrator", canManage: true };
});

describe("chantier from a signed quote", () => {
  it("takes the subject, dates, site address, retention and bill-to of the quote", async () => {
    const payer = await makeClient({ userId: W.admin.id, companyId: W.companyId, fullName: "Syndic Horizon", email: "factures@horizon.test" });
    const quote = await makeQuote({ userId: W.admin.id, companyId: W.companyId, client: W.client, status: "accepted", sequence: 1 });
    await Quote.updateOne(
      { _id: quote._id },
      {
        $set: {
          subject: "Extension de maison individuelle de 30 m²",
          siteAddress: "12 rue des Lilas, L-8077 Bertrange",
          plannedStartDate: new Date("2027-03-01T00:00:00.000Z"),
          plannedEndDate: new Date("2027-04-30T00:00:00.000Z"),
          retentionPercent: 5,
          retentionMonths: 12,
          billToClientId: payer._id,
          billToSnapshot: { fullName: "Syndic Horizon", email: "factures@horizon.test" },
        },
      }
    );

    const result = await createProjectFromQuote({ companyId: W.companyId, scope: W.tenant, access: admin, userId: W.admin.id, quoteId: String(quote._id), input: {}, customFields: {} });
    expect(result.success).toBe(true);
    if (!result.success) return;
    const project = await Project.findById(result.data.project._id).lean<Record<string, unknown>>();
    expect(project).toMatchObject({
      name: "Extension de maison individuelle de 30 m²",
      siteAddress: expect.objectContaining({ street: "12 rue des Lilas", postalCode: "8077", city: "Bertrange", country: "LU" }),
      billToClientId: payer._id,
    });
    expect((project?.startDate as Date).toISOString()).toBe("2027-03-01T00:00:00.000Z");
    expect((project?.endDate as Date).toISOString()).toBe("2027-04-30T00:00:00.000Z");
    const schedule = await InvoiceSchedule.findOne({ companyId: W.companyId, projectId: result.data.project._id }).lean<{ retentionPercent: number; retentionMonths: number | null; retentionReleaseDate: Date | null }>();
    expect(schedule?.retentionPercent).toBe(5);
    // Client spec 21 Dec 2026 §4.1: the release is counted from the PV de réception (+ the quote's months), not from
    // the planned end: no fixed date until the PV is signed.
    expect(schedule?.retentionMonths).toBe(12);
    expect(schedule?.retentionReleaseDate ?? null).toBeNull();
  });

  it("keeps the client name and number when the quote has no subject, and no retention", async () => {
    const quote = await makeQuote({ userId: W.admin.id, companyId: W.companyId, client: W.client, status: "accepted", sequence: 2 });
    const result = await createProjectFromQuote({ companyId: W.companyId, scope: W.tenant, access: admin, userId: W.admin.id, quoteId: String(quote._id), input: {}, customFields: {} });
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data.project.name).toContain(quote.quoteNumber as string);
    expect(await InvoiceSchedule.countDocuments({ projectId: result.data.project._id })).toBe(0);
  });
});

describe("bill-to of a chantier (I22)", () => {
  it("is set and cleared through the chantier, and its invoices are made out to it", async () => {
    const payer = await makeClient({ userId: W.admin.id, companyId: W.companyId, fullName: "Entreprise Générale Batilux", email: "compta@batilux.test" });
    const architect = await makeClient({ userId: W.admin.id, companyId: W.companyId, fullName: "Atelier d'architecture Weber" });
    const updated = await updateProject({ companyId: W.companyId, scope: W.tenant, access: admin, id: String(W.projectId), input: { billToClientId: String(payer._id), architectClientId: String(architect._id) } as never });
    expect(updated.success).toBe(true);
    if (updated.success) {
      expect(updated.data.billTo?.name).toBe("Entreprise Générale Batilux");
      expect(updated.data.architect?.name).toBe("Atelier d'architecture Weber");
    }

    const issued = await issueProjectInvoice({
      companyId: W.companyId,
      tenant: W.tenant,
      userId: W.admin.id,
      project: { _id: W.projectId, companyId: W.companyId, number: "PRJ", name: "Résidence Test", clientId: W.client._id as mongoose.Types.ObjectId },
      request: { kind: "advance", mode: "percent", value: 30 },
      locale: "fr",
    });
    const { default: Invoice } = await import("@/db/models/Invoice");
    const invoice = await Invoice.findById(issued._id).lean<{ clientId?: unknown; clientSnapshot?: Record<string, unknown>; ownerClientId?: unknown; ownerSnapshot?: { fullName?: string } }>();
    expect(String(invoice?.clientId)).toBe(String(payer._id));
    expect(invoice?.clientSnapshot).toMatchObject({ fullName: "Entreprise Générale Batilux", email: "compta@batilux.test" });
    expect(String(invoice?.ownerClientId)).toBe(String(W.client._id));
    expect(invoice?.ownerSnapshot?.fullName).toBe("Résidence Test SA");

    const cleared = await updateProject({ companyId: W.companyId, scope: W.tenant, access: admin, id: String(W.projectId), input: { billToClientId: null } as never });
    expect(cleared.success).toBe(true);
    expect((await Project.findById(W.projectId).lean<Record<string, unknown>>())?.billToClientId).toBeNull();
  });

  it("refuses a bill-to of another company", async () => {
    const stranger = await makeClient({ userId: new mongoose.Types.ObjectId(), companyId: new mongoose.Types.ObjectId(), fullName: "Stranger" });
    const result = await updateProject({ companyId: W.companyId, scope: W.tenant, access: admin, id: String(W.projectId), input: { billToClientId: String(stranger._id) } as never });
    expect(result).toMatchObject({ success: false, status: 400, field: "billToClientId" });
  });
});

describe("template-fields migration", () => {
  it("dry run, apply, second run, rollback", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "template-fields-"));
    await makeCustomFieldDefinition({ companyId: W.companyId, createdBy: W.admin.id, entity: "quote", key: "validity_days", type: "number" });
    await makeCustomFieldDefinition({ companyId: W.companyId, createdBy: W.admin.id, entity: "project", key: "site_access_info", type: "text" });
    // I7: the waterproofing system becomes a column of the chantier list.
    const waterproofing = await makeCustomFieldDefinition({ companyId: W.companyId, createdBy: W.admin.id, entity: "project", key: "waterproofing_system", type: "text" });
    await CustomFieldDefinition.updateOne({ _id: waterproofing._id }, { $set: { showInList: false } });
    const quote = await makeQuote({ userId: W.admin.id, companyId: W.companyId, client: W.client, status: "draft", sequence: 3 });
    await Quote.updateOne({ _id: quote._id }, { $set: { validityDays: 30, "customFields.validity_days": 45 } });
    const site = await makeProject({ companyId: W.companyId, createdBy: W.admin.id, clientId: W.client._id, number: "PRJ-2026-990", status: "planned" } as never);
    await Project.updateOne({ _id: site._id }, { $set: { "siteAddress.notes": "Clé chez le voisin", "customFields.site_access_info": "Accès par la rue arrière" } });

    const dry = await runTemplateFields({ mode: "dry-run", reportDir: dir });
    expect(dry.report.counts).toEqual({ definitions: 3, quotes: 1, projects: 1 });
    expect((await Quote.findById(quote._id).lean<{ validityDays: number }>())?.validityDays).toBe(30);

    const applied = await runTemplateFields({ mode: "apply", backupPath: dir, reportDir: dir });
    expect(applied.report.counts).toEqual({ definitions: 3, quotes: 1, projects: 1 });
    expect((await Quote.findById(quote._id).lean<{ validityDays: number }>())?.validityDays).toBe(45);
    expect((await Project.findById(site._id).lean<{ siteAddress: { notes: string } }>())?.siteAddress.notes).toBe("Clé chez le voisin\nAccès par la rue arrière");
    expect(await CustomFieldDefinition.countDocuments({ companyId: W.companyId, archivedAt: null })).toBe(1);
    expect((await CustomFieldDefinition.findById(waterproofing._id).lean<{ showInList: boolean }>())?.showInList).toBe(true);
    expect((await runTemplateFields({ mode: "apply", backupPath: dir, reportDir: dir })).report.counts).toEqual({ definitions: 0, quotes: 0, projects: 0 });

    const undone = await runTemplateFields({ mode: "rollback", rollbackReportPath: applied.reportPath, reportDir: dir });
    expect(undone.report.rollback?.restored).toBe(5);
    expect((await Quote.findById(quote._id).lean<{ validityDays: number }>())?.validityDays).toBe(30);
    expect((await Project.findById(site._id).lean<{ siteAddress: { notes: string } }>())?.siteAddress.notes).toBe("Clé chez le voisin");
    expect(await CustomFieldDefinition.countDocuments({ companyId: W.companyId, archivedAt: null })).toBe(3);
    expect((await CustomFieldDefinition.findById(waterproofing._id).lean<{ showInList: boolean }>())?.showInList).toBe(false);
  });
});
