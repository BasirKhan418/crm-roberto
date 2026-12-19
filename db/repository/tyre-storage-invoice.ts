/**
 * Garage report 18 Dec 2026 (FG3): invoice the seasonal storage of a tyre set. Creates a DRAFT invoice (no number of
 * the series yet, editable) for the set's customer and vehicle, with one line "Tyre storage <season>" at the set's
 * storage fee, and records it on the set for this storage period (periodStart = storedAt) so the same season is never
 * billed twice. A period whose draft invoice was deleted can be invoiced again.
 */
import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import Client from "@/db/models/Client";
import CompanySettings from "@/db/models/CompanySettings";
import Invoice from "@/db/models/Invoice";
import TyreSet from "@/db/models/TyreSet";
import { recordAuditLog } from "@/db/repository/audit";
import { resolveVehicleLink } from "@/db/repository/vehicle";
import { defaultInvoiceDueDate } from "@/lib/company-settings/server";
import { TYRE_HISTORY_MAX, type TyreSeason } from "@/lib/garage/tyres";
import { createI18nKey, formatInvoiceDisplayNumber, translate, type TranslationLocale } from "@/lib/i18n/messages";
import { createDraftInvoice } from "@/lib/invoice-number";
import { computeQuoteLine, computeQuoteTotalsFromComputedLines } from "@/lib/quote-calculations";

type ObjectId = mongoose.Types.ObjectId;
type Failure = { success: false; status: number; message: string; field?: string };
type Result<T> = { success: true; data: T } | Failure;
const fail = (status: number, key: string, params?: Record<string, string>): Failure => ({ success: false, status, message: createI18nKey(key, params) });
const isId = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{24}$/i.test(value);

type StorageInvoiceRow = { periodStart: Date; invoiceId: ObjectId; at: Date; by?: ObjectId | null };
type SetRow = {
  _id: ObjectId;
  number: string;
  clientId: ObjectId;
  vehicleId?: ObjectId | null;
  season: TyreSeason;
  size?: string | null;
  quantity: number;
  withRims?: boolean;
  status: string;
  storedAt?: Date | null;
  storageFeeCents?: number | null;
  storageInvoices?: StorageInvoiceRow[];
};

export type TyreStorageInvoice = { invoiceId: string; invoiceNumber: string; status: string };

const sameDay = (a: Date, b: Date) => new Date(a).getTime() === new Date(b).getTime();

/** The invoice of the set's current storage period, if any (a deleted draft does not count). */
export async function currentStorageInvoice(companyId: ObjectId, row: Pick<SetRow, "storedAt" | "storageInvoices">): Promise<TyreStorageInvoice | null> {
  if (!row.storedAt) return null;
  const entry = (row.storageInvoices ?? []).find((item) => sameDay(item.periodStart, row.storedAt as Date));
  if (!entry) return null;
  const invoice = await Invoice.findOne({ _id: entry.invoiceId, companyId }).select("invoiceNumber status").lean<{ _id: ObjectId; invoiceNumber: string; status: string } | null>();
  return invoice ? { invoiceId: String(invoice._id), invoiceNumber: invoice.invoiceNumber, status: invoice.status } : null;
}

async function companyVatRate(companyId: ObjectId): Promise<number> {
  const settings = await CompanySettings.findOne({ companyId }).select("defaults.defaultVatRate").lean<{ defaults?: { defaultVatRate?: number } } | null>();
  return settings?.defaults?.defaultVatRate ?? 17;
}

function formatDay(locale: TranslationLocale, date: Date): string {
  return new Intl.DateTimeFormat(locale === "fr" ? "fr-FR" : "en-GB", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "Europe/Luxembourg" }).format(date);
}

export async function invoiceTyreStorage(params: { companyId: ObjectId; userId: string; id: string; locale: TranslationLocale; ip?: string | null }): Promise<Result<TyreStorageInvoice>> {
  await ConnectDb();
  const { companyId } = params;
  if (!isId(params.id)) return fail(404, "garage.tyres.errors.notFound");
  const row = await TyreSet.findOne({ _id: new mongoose.Types.ObjectId(params.id), companyId, deletedAt: null }).lean<SetRow | null>();
  if (!row) return fail(404, "garage.tyres.errors.notFound");
  if (!row.storageFeeCents || row.storageFeeCents <= 0) return fail(409, "garage.tyres.errors.storageFeeMissing");
  if (!row.storedAt) return fail(409, "garage.tyres.errors.notInStorage");
  const periodStart = new Date(row.storedAt);

  const existing = await currentStorageInvoice(companyId, row);
  // A draft has no number yet: the message says « Brouillon » (garage browser re-test 19 Dec 2026).
  if (existing) return fail(409, "garage.tyres.errors.storageAlreadyInvoiced", { number: formatInvoiceDisplayNumber(params.locale, existing.invoiceNumber) });

  const client = await Client.findOne({ _id: row.clientId, companyId })
    .select("fullName email billingEmail phone address addressDetails companyName vatNumber")
    .lean<{ _id: ObjectId; fullName: string; email?: string | null; billingEmail?: string | null; phone?: string | null; address?: string | null; addressDetails?: unknown; companyName?: string | null; vatNumber?: string | null } | null>();
  if (!client) return fail(404, "garage.tyres.errors.customerNotFound");

  // Reserve the period first (atomic): a second click or a parallel request finds it taken. A stale entry of a deleted
  // draft is dropped by the same update.
  const placeholderId = new mongoose.Types.ObjectId();
  const now = new Date();
  const stale = (row.storageInvoices ?? []).find((item) => sameDay(item.periodStart, periodStart));
  if (stale) {
    // A reservation younger than a minute may be a request still in progress: not stale yet.
    if (now.getTime() - new Date(stale.at).getTime() < 60_000) return fail(409, "garage.tyres.errors.changedMeanwhile");
    await TyreSet.updateOne({ _id: row._id, companyId }, { $pull: { storageInvoices: { periodStart, invoiceId: stale.invoiceId } } });
  }
  const reserved = await TyreSet.findOneAndUpdate(
    { _id: row._id, companyId, deletedAt: null, storageInvoices: { $not: { $elemMatch: { periodStart } } } },
    { $push: { storageInvoices: { periodStart, invoiceId: placeholderId, at: now, by: new mongoose.Types.ObjectId(params.userId) } } },
    { returnDocument: "after" }
  ).lean<SetRow | null>();
  if (!reserved) return fail(409, "garage.tyres.errors.changedMeanwhile");

  try {
    const vehicle = row.vehicleId ? await resolveVehicleLink({ companyId, clientId: row.clientId, vehicleId: String(row.vehicleId) }) : null;
    const vehicleFields = vehicle && vehicle.success && vehicle.data.vehicleId ? { vehicleId: vehicle.data.vehicleId, vehicleSnapshot: vehicle.data.vehicleSnapshot } : {};
    const vatRate = await companyVatRate(companyId);
    const details = [row.size, `×${row.quantity}`, row.withRims ? (params.locale === "fr" ? "avec jantes" : "with rims") : null].filter(Boolean).join(" ");
    const name = translate(params.locale, "garage.tyres.storageInvoice.line", {
      season: translate(params.locale, `garage.tyres.seasons.${row.season}`).toLowerCase(),
      number: row.number,
      details: details ? `, ${details}` : "",
      date: formatDay(params.locale, periodStart),
    }).slice(0, 500);
    const computed = computeQuoteLine({ quantity: 1, unitPriceExcludingTax: row.storageFeeCents / 100, discountPercentage: 0, vatRate });
    const lineItems = [
      {
        lineType: "custom" as const,
        productId: null,
        productImageUrl: null,
        name,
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
        unit: params.locale === "fr" ? "forfait" : "flat rate",
      },
    ];
    const totals = computeQuoteTotalsFromComputedLines(lineItems);
    const date = new Date();
    const dueDate = await defaultInvoiceDueDate({ companyId: String(companyId), date });
    const invoice = (await createDraftInvoice({
      companyId,
      userId: params.userId,
      payload: {
        userId: new mongoose.Types.ObjectId(params.userId),
        date,
        dueDate,
        // Garage browser re-test 19 Dec 2026 (FG3): a subject that says what is billed, not the button label.
        subject: translate(params.locale, "garage.tyres.storageInvoice.subject", { season: translate(params.locale, `garage.tyres.seasons.${row.season}`).toLowerCase(), number: row.number }).slice(0, 200),
        clientId: client._id,
        clientSnapshot: {
          fullName: client.fullName,
          email: client.billingEmail ?? client.email ?? null,
          phone: client.phone ?? null,
          address: client.address ?? null,
          addressDetails: client.addressDetails ?? null,
          companyName: client.companyName ?? null,
          vatNumber: client.vatNumber ?? null,
        },
        lineItems,
        totalExcludingTax: totals.totalExcludingTax,
        totalVat: totals.totalVat,
        totalIncludingTax: totals.totalIncludingTax,
        notes: null,
        ...vehicleFields,
      },
    })) as unknown as { _id: ObjectId; invoiceNumber: string; status: string };

    await TyreSet.updateOne(
      { _id: row._id, companyId, "storageInvoices.invoiceId": placeholderId },
      {
        $set: { "storageInvoices.$.invoiceId": invoice._id },
        $push: {
          history: {
            $each: [{ _id: new mongoose.Types.ObjectId(), kind: "storage_invoiced", at: now, by: new mongoose.Types.ObjectId(params.userId), from: null, to: null, location: null, mileageKm: null, projectId: null, note: invoice.invoiceNumber, data: { invoiceId: String(invoice._id) } }],
            $slice: -TYRE_HISTORY_MAX,
          },
        },
      }
    );
    await recordAuditLog({ entityType: "tyreSet", entityId: String(row._id), companyId: String(companyId), action: "updated", performedBy: params.userId, fieldName: "storageInvoice", oldValue: null, newValue: String(invoice._id), ipAddress: params.ip ?? null });
    return { success: true, data: { invoiceId: String(invoice._id), invoiceNumber: invoice.invoiceNumber, status: invoice.status } };
  } catch (error) {
    await TyreSet.updateOne({ _id: row._id, companyId }, { $pull: { storageInvoices: { invoiceId: placeholderId } } });
    throw error;
  }
}
