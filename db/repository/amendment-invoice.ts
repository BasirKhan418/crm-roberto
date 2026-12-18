/**
 * Garage sector, phase 2 slice 5 (automotive requirements §8): an ACCEPTED additional-work amendment of a repair order
 * is invoiced once. Field-service trades have no work items (accepting an amendment changes nothing to bill through
 * the progress invoices), so the amendment's own lines become the invoice lines.
 *
 * Rules:
 * - only a field-service company, only an accepted amendment (never a refused / draft / sent one: unapproved work is
 *   never billable), only "add" lines;
 * - once: the unique index (companyId, amendmentId) on invoices is the guard, Amendment.invoiceId is the pointer (a
 *   deleted invoice frees the amendment again, see DELETE /api/invoices/[id]);
 * - the invoice goes to the order's bill-to customer when set (the order's customer stays the owner), with the order's
 *   vehicle snapshot and projectId. Money is integer cents on both sides.
 */
import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import Amendment from "@/db/models/Amendment";
import Client from "@/db/models/Client";
import Invoice from "@/db/models/Invoice";
import Project from "@/db/models/Project";
import { createActivityLog } from "@/db/repository/activity";
import { auditAmendment, amendmentFail, isId, type AmendmentResult } from "@/db/repository/amendment";
import { defaultInvoiceDueDate } from "@/lib/company-settings/server";
import { isFieldServiceCompany } from "@/lib/industry/company-industry";
import { createInvoiceWithUniqueNumber } from "@/lib/invoice-number";
import { computeQuoteLine, computeQuoteTotalsFromComputedLines } from "@/lib/quote-calculations";

type ObjectIdT = mongoose.Types.ObjectId;

type ClientRow = {
  _id: ObjectIdT;
  fullName: string;
  email?: string | null;
  billingEmail?: string | null;
  phone?: string | null;
  address?: string | null;
  addressDetails?: unknown;
  companyName?: string | null;
  vatNumber?: string | null;
};

const CLIENT_FIELDS = "_id fullName email billingEmail phone address addressDetails companyName vatNumber";

const snapshotOf = (client: ClientRow, email: string | null) => ({
  fullName: client.fullName,
  email,
  phone: client.phone ?? null,
  address: client.address ?? null,
  addressDetails: client.addressDetails ?? null,
  companyName: client.companyName ?? null,
  vatNumber: client.vatNumber ?? null,
});

const isDuplicateKey = (error: unknown) => Boolean(error && typeof error === "object" && (error as { code?: number }).code === 11000);

export type AmendmentInvoiceResult = { invoiceId: string; invoiceNumber: string };

export async function invoiceAcceptedAmendment(params: {
  companyId: ObjectIdT;
  projectId: ObjectIdT;
  amendmentId: string;
  userId: string;
  dueDate?: Date | null;
  ipAddress?: string | null;
}): Promise<AmendmentResult<AmendmentInvoiceResult>> {
  await ConnectDb();
  const { companyId, projectId } = params;
  if (!isId(params.amendmentId)) return amendmentFail(404, "amendments.notFound");

  // The amendment is looked up first (company + project scoped): an unknown or foreign id is a 404 whatever the trade.
  const amendment = await Amendment.findOne({ _id: params.amendmentId, companyId, projectId, deletedAt: null })
    .select("_id number title status lines invoiceId")
    .lean<{ _id: ObjectIdT; number?: string | null; title: string; status: string; lines: Array<{ action: string; description: string; unit?: string | null; quantityDelta: number; unitPriceExclTax: number; vatRate: number }>; invoiceId?: ObjectIdT | null } | null>();
  if (!amendment) return amendmentFail(404, "amendments.notFound");
  if (!(await isFieldServiceCompany(companyId))) return amendmentFail(409, "garage.additionalWork.errors.notFieldService");
  if (amendment.status !== "accepted") return amendmentFail(409, "garage.additionalWork.errors.notAccepted");

  if (amendment.invoiceId) {
    const existing = await Invoice.findOne({ _id: amendment.invoiceId, companyId }).select("_id").lean();
    if (existing) return amendmentFail(409, "garage.additionalWork.errors.alreadyInvoiced", undefined, { invoiceId: String(amendment.invoiceId) });
  }

  const addLines = amendment.lines.filter((line) => line.action === "add" && line.quantityDelta > 0);
  if (addLines.length === 0 || addLines.length !== amendment.lines.length) return amendmentFail(409, "garage.additionalWork.errors.notInvoiceable");

  const project = await Project.findOne({ _id: projectId, companyId, deletedAt: null })
    .select("_id name number clientId billToClientId vehicleId vehicleSnapshot")
    .lean<{ _id: ObjectIdT; name: string; number?: string | null; clientId: ObjectIdT; billToClientId?: ObjectIdT | null; vehicleId?: ObjectIdT | null; vehicleSnapshot?: unknown } | null>();
  if (!project) return amendmentFail(404, "amendments.notFound");

  const owner = await Client.findOne({ _id: project.clientId, companyId }).select(CLIENT_FIELDS).lean<ClientRow | null>();
  if (!owner) return amendmentFail(404, "serverMessages.clientNotFound");
  const billTo =
    project.billToClientId && String(project.billToClientId) !== String(project.clientId)
      ? await Client.findOne({ _id: project.billToClientId, companyId }).select(CLIENT_FIELDS).lean<ClientRow | null>()
      : null;
  const billed = billTo ?? owner;

  const lineItems = addLines.map((line) => {
    const computed = computeQuoteLine({ quantity: line.quantityDelta, unitPriceExcludingTax: line.unitPriceExclTax, discountPercentage: 0, vatRate: line.vatRate });
    return {
      lineType: "custom" as const,
      productId: null,
      productImageUrl: null,
      name: line.description,
      quantity: computed.quantity,
      unitPriceExcludingTax: computed.unitPriceExcludingTax,
      baseUnitPriceExcludingTax: computed.baseUnitPriceExcludingTax,
      discountPercentage: computed.discountPercentage,
      vatRate: computed.vatRate,
      totalExcludingTaxBeforeDiscount: computed.totalExcludingTaxBeforeDiscount,
      discountAmountExcludingTax: computed.discountAmountExcludingTax,
      totalExcludingTax: computed.totalExcludingTax,
      vatAmount: computed.vatAmount,
      totalIncludingTax: computed.totalIncludingTax,
      unit: line.unit ?? null,
    };
  });
  const totals = computeQuoteTotalsFromComputedLines(lineItems);
  const date = new Date();
  const dueDate = params.dueDate ?? (await defaultInvoiceDueDate({ companyId: String(companyId), date }));
  const subject = [amendment.number, amendment.title].filter(Boolean).join(" – ").slice(0, 200);

  let invoice: { _id: ObjectIdT; invoiceNumber: string };
  try {
    invoice = (await createInvoiceWithUniqueNumber({
      companyId,
      userId: params.userId,
      year: date.getFullYear(),
      payloadFactory: (invoiceNumber) => ({
        userId: new mongoose.Types.ObjectId(params.userId),
        companyId,
        invoiceNumber,
        date,
        dueDate,
        subject,
        status: "unpaid",
        clientId: billed._id,
        clientSnapshot: snapshotOf(billed, billed.billingEmail ?? billed.email ?? null),
        ...(billTo ? { ownerClientId: owner._id, ownerSnapshot: snapshotOf(owner, owner.email ?? null) } : {}),
        lineItems,
        totalExcludingTax: totals.totalExcludingTax,
        totalVat: totals.totalVat,
        totalIncludingTax: totals.totalIncludingTax,
        notes: null,
        projectId: project._id,
        amendmentId: amendment._id,
        ...(project.vehicleId ? { vehicleId: project.vehicleId, vehicleSnapshot: project.vehicleSnapshot ?? null } : {}),
      }),
    })) as unknown as { _id: ObjectIdT; invoiceNumber: string };
  } catch (error) {
    if (isDuplicateKey(error) && /amendment/i.test(String((error as { message?: string }).message ?? ""))) {
      const winner = await Invoice.findOne({ companyId, amendmentId: amendment._id }).select("_id").lean<{ _id: ObjectIdT } | null>();
      return amendmentFail(409, "garage.additionalWork.errors.alreadyInvoiced", undefined, winner ? { invoiceId: String(winner._id) } : undefined);
    }
    throw error;
  }

  await Amendment.updateOne({ _id: amendment._id, companyId }, { $set: { invoiceId: invoice._id } });
  await auditAmendment({ companyId, amendmentId: amendment._id, performedBy: params.userId, action: "updated", fieldName: "invoiceId", oldValue: null, newValue: String(invoice._id), ipAddress: params.ipAddress, projectId });
  await createActivityLog(params.userId, {
    action: "invoice_created",
    entityType: "invoice",
    entityName: invoice.invoiceNumber,
    entityId: String(invoice._id),
    metadata: { source: "amendment", amendmentNumber: amendment.number ?? null, projectId: String(projectId) },
  });
  return { success: true, data: { invoiceId: String(invoice._id), invoiceNumber: invoice.invoiceNumber } };
}

/** DELETE /api/invoices/[id]: a deleted invoice frees its amendment (it can be invoiced again). */
export async function releaseAmendmentInvoice(companyId: ObjectIdT, invoiceId: ObjectIdT) {
  await Amendment.updateMany({ companyId, invoiceId }, { $set: { invoiceId: null } });
}
