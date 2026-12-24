import mongoose, { type InferSchemaType, type Model } from "mongoose";
import { vehicleLinkFields } from "./vehicle-snapshot";

import { companyIdFromOwnerPlugin } from "./plugins/company-id-from-owner";
import { formatCanonicalInvoiceNumber, parseInvoiceNumber } from '@/lib/invoice-number';
import { normalizeQuoteLineKind, QUOTE_LINE_KINDS } from '@/lib/quote-calculations';
import { ADVANCE_MODES, CREDIT_NOTE_REASON_MAX, INVOICE_KINDS } from '@/lib/construction/constants';
import { CLAIM_PAYERS } from '@/lib/garage/claims';

/**
 * Client report 17 Dec 2026 (I8): "draft" = an invoice being prepared (editable, deletable, placeholder number
 * DRAFT-<id>, no legal number). Issuing it allocates the next number of the series and locks it; corrections then
 * go through a credit note.
 */
export const INVOICE_STATUS = ["draft", "unpaid", "partial_paid", "paid", "overdue"] as const;

/** Placeholder number of a draft invoice: never in the legal series, unique per company. */
export const DRAFT_INVOICE_NUMBER_PREFIX = "DRAFT-";

const InvoiceLineItemSchema = new mongoose.Schema(
  {
    lineType: {
      type: String,
      enum: ['catalog', 'custom', 'free_text', 'item'],
      default: 'custom',
    },
    productId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "CatalogueItem",
      default: null,
    },
    productImageUrl: {
      type: String,
      trim: true,
      default: null,
    },
    name: {
      type: String,
      required: [true, "Line item name is required"],
      trim: true,
    },
    // M04/B1: decimals allowed (3); an item needs quantity > 0, section/note/subtotal rows carry 0 (validator below).
    quantity: {
      type: Number,
      required: [true, "Quantity is required"],
      min: [0, "Quantity cannot be negative"],
      default: 1,
    },
    unitPriceExcludingTax: {
      type: Number,
      required: [true, "Unit price is required"],
      min: [0, "Price cannot be negative"],
    },
    baseUnitPriceExcludingTax: {
      type: Number,
      required: [true, "Base unit price is required"],
      min: [0, "Base price cannot be negative"],
    },
    discountPercentage: {
      type: Number,
      required: [true, "Discount percentage is required"],
      min: [0, "Discount cannot be negative"],
      max: [100, "Discount cannot exceed 100"],
      default: 0,
    },
    vatRate: {
      type: Number,
      required: [true, "VAT rate is required"],
      min: [0, "VAT rate cannot be negative"],
      max: [100, "VAT rate cannot exceed 100"],
    },
    totalExcludingTaxBeforeDiscount: {
      type: Number,
      min: [0, "Total before discount cannot be negative"],
      default: 0,
    },
    discountAmountExcludingTax: {
      type: Number,
      min: [0, "Discount amount cannot be negative"],
      default: 0,
    },
    totalExcludingTax: {
      type: Number,
      required: true,
      min: [0, "Total cannot be negative"],
    },
    vatAmount: {
      type: Number,
      min: [0, "VAT amount cannot be negative"],
      default: 0,
    },
    totalIncludingTax: {
      type: Number,
      min: [0, "Total including tax cannot be negative"],
      default: 0,
    },
    // ── M04/B1: structure copied from a structured quote (missing kind = "item": legacy invoices unchanged) ──
    kind: {
      type: String,
      enum: { values: QUOTE_LINE_KINDS, message: "Line kind must be item, section, note or subtotal" },
      default: "item",
    },
    number: { type: String, default: null, trim: true, maxlength: [40, "Line number cannot exceed 40 characters"] },
    level: { type: Number, default: 0, min: [0, "Level cannot be negative"], max: [6, "Level cannot exceed 6"] },
    unit: { type: String, default: null, trim: true, maxlength: [20, "Unit cannot exceed 20 characters"] },
    sourceRowId: { type: String, default: null },
    // Client report 18 Dec 2026 B3: « PM » / « Inclus » of the quote line follows it to the invoice (no default:
    // older invoices are unchanged).
    mention: { type: String, enum: { values: ["pm", "included"], message: "Line mention must be pm or included" } },
  },
  { _id: true }
);

InvoiceLineItemSchema.path("quantity").validate(function validateQuantityByKind(this: { kind?: string | null }, value: number) {
  return normalizeQuoteLineKind(this?.kind) === "item" ? value > 0 : value === 0;
}, "Quantity must be greater than 0 for an item and 0 for a section, note or subtotal");

InvoiceLineItemSchema.path("unitPriceExcludingTax").validate(function validateNonItemPrice(this: { kind?: string | null }, value: number) {
  return normalizeQuoteLineKind(this?.kind) === "item" || value === 0;
}, "A section, note or subtotal line cannot have a price");

const InvoiceAddressDetailsSchema = new mongoose.Schema(
  {
    streetNumber: { type: String, default: null },
    streetName: { type: String, default: null },
    postalCode: { type: String, default: null },
    city: { type: String, default: null },
    country: { type: String, default: null },
  },
  { _id: false }
);

const InvoiceClientSnapshotSchema = new mongoose.Schema(
  {
    fullName: { type: String, required: true },
    email: { type: String, default: null },
    phone: { type: String, default: null },
    address: { type: String, default: null },
    addressDetails: { type: InvoiceAddressDetailsSchema, default: null },
    companyName: { type: String, default: null },
    vatNumber: { type: String, default: null },
  },
  { _id: false }
);

const InvoiceReminderStateSchema = new mongoose.Schema(
  {
    level: {
      type: Number,
      min: 0,
      max: 4,
      default: 0,
    },
    lastSentAt: {
      type: Date,
      default: null,
    },
    nextScheduledAt: {
      type: Date,
      default: null,
    },
    isPaused: {
      type: Boolean,
      default: false,
    },
    lateFeeAmount: {
      type: Number,
      min: 0,
      default: 0,
    },
    formalNoticeSentAt: {
      type: Date,
      default: null,
    },
    formalNoticeDeadline: {
      type: Date,
      default: null,
    },
    legalRecoveryInitiatedAt: {
      type: Date,
      default: null,
    },
    legalRecoverySentToCourtAt: {
      type: Date,
      default: null,
    },
    legalRecoveryRegisteredMailNumber: {
      type: String,
      trim: true,
      default: null,
      maxlength: 64,
    },
    legalRecoveryRegisteredMailDate: {
      type: Date,
      default: null,
    },
    legalRecoveryClaimAmount: {
      type: Number,
      min: 0,
      default: null,
    },
  },
  { _id: false }
);

const InvoiceRecurrenceTemplateSchema = new mongoose.Schema(
  {
    lineItems: {
      type: [InvoiceLineItemSchema],
      default: undefined,
    },
    totalExcludingTax: {
      type: Number,
      min: 0,
      default: null,
    },
    totalVat: {
      type: Number,
      min: 0,
      default: null,
    },
    totalIncludingTax: {
      type: Number,
      min: 0,
      default: null,
    },
    depositPercentage: {
      type: Number,
      min: 0,
      max: 100,
      default: null,
    },
    notes: {
      type: String,
      trim: true,
      default: null,
      maxlength: 2000,
    },
  },
  { _id: false }
);

const InvoiceRecurrenceSchema = new mongoose.Schema(
  {
    isActive: {
      type: Boolean,
      default: false,
    },
    frequency: {
      type: String,
      enum: ["monthly", "quarterly", "yearly", "custom"],
      default: null,
    },
    customIntervalDays: {
      type: Number,
      min: 1,
      default: null,
    },
    nextOccurrenceAt: {
      type: Date,
      default: null,
    },
    lastGeneratedAt: {
      type: Date,
      default: null,
    },
    lastGeneratedInvoiceId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Invoice",
      default: null,
    },
    endDate: {
      type: Date,
      default: null,
    },
    stoppedAt: {
      type: Date,
      default: null,
    },
    stoppedReason: {
      type: String,
      trim: true,
      default: null,
    },
    autoGenerate: {
      type: Boolean,
      default: false,
    },
    autoSend: {
      type: Boolean,
      default: false,
    },
    template: {
      type: InvoiceRecurrenceTemplateSchema,
      default: null,
    },
  },
  { _id: false }
);

// ── M07 §4.1: project billing (progress / final invoices), advance recovery, credit notes, multi-recipient send ──
// Snapshot of a progress/final invoice line (cents; immutable after issue).
const InvoiceProgressLineSchema = new mongoose.Schema(
  {
    workItemId: { type: mongoose.Schema.Types.ObjectId, ref: "WorkItem", required: true },
    number: { type: String, default: null },
    description: { type: String, default: "" },
    unit: { type: String, default: null },
    contractQuantity: { type: Number, default: 0 },
    unitPriceExclTax: { type: Number, default: 0 },
    vatRate: { type: Number, default: 0 },
    previousQuantity: { type: Number, default: 0 },
    cumulativeQuantity: { type: Number, default: 0 },
    thisQuantity: { type: Number, default: 0 },
    cumulativePercent: { type: Number, default: 0 },
    thisAmountExclTax: { type: Number, default: 0 },
  },
  { _id: false }
);

const InvoiceAdvanceRecoverySchema = new mongoose.Schema(
  {
    amountExclTax: { type: Number, default: 0, min: 0 },
    vatByRate: {
      type: [
        new mongoose.Schema(
          { vatRate: { type: Number, default: 0 }, amountExclTax: { type: Number, default: 0 }, vatAmount: { type: Number, default: 0 } },
          { _id: false }
        ),
      ],
      default: [],
    },
  },
  { _id: false }
);

const InvoiceAdvanceSettingsSchema = new mongoose.Schema(
  {
    mode: { type: String, enum: ADVANCE_MODES },
    value: { type: Number, default: null },
    baseContractTotal: { type: Number, default: null },
  },
  { _id: false }
);

// Test report C6 (additive): retenue de garantie withheld on a progress / final invoice (lib/construction/retention.ts).
// The totals keep the full amounts and VAT; only `amount` (cents) is not due until `releasedAt` is set.
const InvoiceRetentionSchema = new mongoose.Schema(
  {
    percent: { type: Number, required: true, min: 0, max: 100 },
    amount: { type: Number, required: true, min: 0 },
    releasedAt: { type: Date, default: null },
    releasedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  },
  { _id: false }
);

// M07/B5 (additive): what the PDF of a project invoice prints besides its lines, frozen at issue so the document never
// changes afterwards (contract summary box, "Situation de travaux n° X", the project, a credit note's original number).
const InvoiceBillingSnapshotSchema = new mongoose.Schema(
  {
    projectNumber: { type: String, default: null },
    projectName: { type: String, default: null },
    /** Progress invoices: n-th progress invoice of the project. */
    sequence: { type: Number, default: null },
    contractOriginal: { type: Number, default: null },
    amendmentsTotal: { type: Number, default: null },
    contractTotal: { type: Number, default: null },
    /** Net HT invoiced on the project after this document (I). */
    invoicedToDate: { type: Number, default: null },
    remainingToInvoice: { type: Number, default: null },
    /** Progress / final: Σ thisAmountExclTax (work billed by this invoice, before the advance deduction). */
    workBilled: { type: Number, default: null },
    // Client report 24 Dec 2026 P1-07: work billed to date ÷ contract total (%), frozen at issue.
    overallPercent: { type: Number, default: null },
    /** Credit notes: number of the credited invoice. */
    originalInvoiceNumber: { type: String, default: null },
  },
  { _id: false }
);

const InvoiceSendHistorySchema = new mongoose.Schema(
  {
    sentAt: { type: Date, required: true },
    sentBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    to: { type: [String], default: [] },
    cc: { type: [String], default: [] },
  },
  { _id: false }
);

const InvoiceSchema = new mongoose.Schema(
  {
    invoiceNumber: {
      type: String,
      required: true,
      trim: true,
    },
    invoiceNumberYear: {
      type: Number,
      default: null,
      min: 2000,
      max: 9999,
    },
    invoiceNumberSequence: {
      type: Number,
      default: null,
      min: 1,
    },
    // M02/B5: numbering pattern that produced invoiceNumber (CompanySettings). Set only by the
    // allocator (lib/invoice-number.ts); such numbers are stored as rendered and never re-parsed.
    invoiceNumberPattern: {
      type: String,
      default: null,
    },
    quoteId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Quote",
      default: null,
      index: true,
    },
    quoteNumber: {
      type: String,
      default: null,
      trim: true,
    },
    date: {
      type: Date,
      required: true,
      default: () => new Date(),
    },
    dueDate: {
      type: Date,
      default: null,
    },
    sentAt: {
      type: Date,
      default: null,
    },
    /** Client report 17 Dec 2026 (I8): when a draft was issued (number allocated, document locked). */
    issuedAt: {
      type: Date,
      default: null,
    },
    // Short object/subject label for quick invoice identification.
    subject: {
      type: String,
      trim: true,
      default: null,
      maxlength: [200, "Subject cannot exceed 200 characters"],
    },
    status: {
      type: String,
      required: true,
      enum: {
        values: INVOICE_STATUS,
        message: "Status must be draft, unpaid, partial_paid, paid, or overdue",
      },
      default: "unpaid",
    },
    accountantProcessed: {
      type: Boolean,
      default: false,
      index: true,
    },
    clientId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Client",
      required: true,
      index: true,
    },
    clientSnapshot: {
      type: InvoiceClientSnapshotSchema,
      required: true,
    },
    // Test report v3 I22: an invoice made out to a bill-to (client facturé) keeps the maître d'ouvrage it is for.
    // clientId / clientSnapshot are always who the invoice is addressed to (e-mails, reminders, payment).
    ownerClientId: { type: mongoose.Schema.Types.ObjectId, ref: "Client", default: null },
    ownerSnapshot: { type: InvoiceClientSnapshotSchema, default: null },
    lineItems: {
      type: [InvoiceLineItemSchema],
      required: true,
      validate: {
        validator: (items: unknown[]) => items.length > 0,
        message: "An invoice must have at least one line item",
      },
    },
    totalExcludingTax: {
      type: Number,
      required: true,
      min: 0,
    },
    totalVat: {
      type: Number,
      required: true,
      min: 0,
    },
    totalIncludingTax: {
      type: Number,
      required: true,
      min: 0,
    },
    // Client report 17 Dec 2026 B3/B4: overall discount of the quote this invoice comes from (0 = none), applied
    // after the line discounts; its amount (cents) is already deducted from totalExcludingTax.
    globalDiscountPercent: { type: Number, default: 0, min: 0, max: 100 },
    globalDiscountExcludingTax: { type: Number, default: 0, min: 0 },
    depositPercentage: {
      type: Number,
      default: 100,
      min: [0, "Deposit percentage cannot be negative"],
      max: [100, "Deposit percentage cannot exceed 100"],
    },
    depositAmount: {
      type: Number,
      default: 0,
      min: [0, "Deposit amount cannot be negative"],
    },
    notes: {
      type: String,
      trim: true,
      default: null,
      maxlength: [2000, "Notes cannot exceed 2000 characters"],
    },
    // M01: the company this record belongs to (owner field below stays "created by").
    // Required since M10/B2 (scripts/migrations/20261206-finalize-company-scope.ts verifies no record lacks it).
    companyId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Company",
      required: true, // M10/B2: closes the M01 transition (every legacy record carries its company)
      default: null,
      index: true,
    },
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    stripePaymentLinkId: {
      type: String,
      default: null,
      trim: true,
    },
    stripeDepositLinkId: {
      type: String,
      default: null,
      trim: true,
    },
    paymentToken: {
      type: String,
      default: null,
      trim: true,
    },
    paymentTokenExpiry: {
      type: Date,
      default: null,
    },
    legalRecoveryCourtLocation: {
      type: String,
      enum: ['luxembourg', 'esch_sur_alzette', 'diekirch', null],
      default: null,
    },
    reminderState: {
      type: InvoiceReminderStateSchema,
      default: null,
    },
    recurrence: {
      type: InvoiceRecurrenceSchema,
      default: null,
    },

    ownerHasUnread: {
      type: Boolean,
      default: true,
      index: true,
    },
    // Garage sector: the vehicle this document is for (db/models/vehicle-snapshot.ts).
    ...vehicleLinkFields,
    // M03 §4.1: the project this record is linked to (same company and same client; POST /api/projects/[id]/links).
    projectId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Project",
      default: null,
    },
    // ── M07 §4.1 (additive). Missing invoiceKind = "standard" everywhere ({ $in: [null, "standard"] }). Credit notes
    // are POSITIVE documents (status "paid", never a paymentToken) that every aggregate counts NEGATIVE (M07/B7).
    // projectId (above, M03) also links project-billing invoices. Money in cents, like the rest of the invoice.
    invoiceKind: { type: String, enum: INVOICE_KINDS, default: "standard" },
    // Created during the company's free trial: numbered in the separate TEST series (never the official one) and
    // its PDF always carries the DEMO / TEST watermark, even after the company subscribes.
    isTestDocument: { type: Boolean, default: false },
    progressLines: { type: [InvoiceProgressLineSchema], default: undefined },
    advanceRecovery: { type: InvoiceAdvanceRecoverySchema, default: null },
    advanceSettings: { type: InvoiceAdvanceSettingsSchema, default: null },
    retention: { type: InvoiceRetentionSchema, default: null },
    creditNoteOfInvoiceId: { type: mongoose.Schema.Types.ObjectId, ref: "Invoice", default: null },
    // Garage sector (requirements §8): the accepted additional work (amendment) this invoice bills; one invoice per amendment.
    amendmentId: { type: mongoose.Schema.Types.ObjectId, ref: "Amendment", default: null },
    // Garage sector (requirements §9, §15): the insurance claim this invoice bills and the payer (insurer share /
    // customer share); one invoice per payer and claim.
    claimId: { type: mongoose.Schema.Types.ObjectId, ref: "InsuranceClaim", default: null },
    claimPayer: { type: String, enum: [...CLAIM_PAYERS, null], default: null },
    creditNoteReason: { type: String, default: null, trim: true, maxlength: CREDIT_NOTE_REASON_MAX },
    creditedAmountExclTax: { type: Number, default: 0, min: 0 },
    /** Client report 17 Dec 2026 (I14/I15): TTC credited by credit notes, deducted from the amount due. */
    creditedAmountInclTax: { type: Number, default: 0, min: 0 },
    recipients: { type: [{ type: String, lowercase: true, trim: true }], default: undefined },
    sendHistory: { type: [InvoiceSendHistorySchema], default: undefined },
    scheduleEntryId: { type: mongoose.Schema.Types.ObjectId, default: null },
    // M07/B5 (additive): frozen PDF data of a project invoice / credit note (null on standard invoices).
    billingSnapshot: { type: InvoiceBillingSnapshotSchema, default: null },
    // M02 §4.2: per-company custom field values { [key]: value } (validated by lib/custom-fields/server.ts).
    customFields: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
    // M02 §4.4: internal workflow step, ADDITIONAL to any status field (never replaces it).
    workflowStep: {
      type: String,
      default: null,
    },
    workflowHistory: {
      type: [
        {
          _id: false,
          from: { type: String, default: null },
          to: { type: String, required: true },
          by: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
          at: { type: Date, default: Date.now },
          comment: { type: String, default: null, maxlength: 1000 },
        },
      ],
      default: [],
    },
  },
  { timestamps: true }
);

InvoiceSchema.plugin(companyIdFromOwnerPlugin, { ownerField: "userId" });

// M02 §4.4: records per workflow step.
InvoiceSchema.index({ companyId: 1, workflowStep: 1, updatedAt: -1 });
InvoiceSchema.index({ companyId: 1, projectId: 1 });
InvoiceSchema.index({ companyId: 1, vehicleId: 1 }, { partialFilterExpression: { vehicleId: { $type: "objectId" } } });
// M07 §4.1: project billing (kinds by date) and the credit notes of an invoice.
InvoiceSchema.index({ companyId: 1, projectId: 1, invoiceKind: 1, date: 1 });
InvoiceSchema.index({ companyId: 1, creditNoteOfInvoiceId: 1 });
// Garage sector: an accepted amendment is invoiced once (double-billing guard).
InvoiceSchema.index({ companyId: 1, amendmentId: 1 }, { unique: true, name: "invoice_company_amendment", partialFilterExpression: { amendmentId: { $type: "objectId" } } });
InvoiceSchema.index({ companyId: 1, claimId: 1, claimPayer: 1 }, { unique: true, name: "invoice_company_claim_payer", partialFilterExpression: { claimId: { $type: "objectId" } } });
// M07/B7: project timeline (date desc, _id desc; lib/projects/timeline.ts pins it).
InvoiceSchema.index({ companyId: 1, projectId: 1, date: -1, _id: -1 }, { name: "invoice_project_timeline" });

InvoiceSchema.pre("validate", function computeDepositAmount() {
  // M07-D6: a credit note is numbered in its own series (Counter "creditNote:<year>", AV-YYYY-NNN). It carries no
  // invoiceNumberYear/Sequence, so the invoice-series unique indexes (partial on numbers) never see it.
  const isCreditNote = (this as { invoiceKind?: string | null }).invoiceKind === 'credit_note';
  const isDraft = this.status === 'draft';
  const parsedInvoiceNumber = this.invoiceNumberPattern || isCreditNote || isDraft ? null : parseInvoiceNumber(this.invoiceNumber);
  if (isDraft) {
    // Client report 17 Dec 2026 (I8): a draft never holds a number of the legal series.
    if (!this.invoiceNumber || !this.invoiceNumber.startsWith(DRAFT_INVOICE_NUMBER_PREFIX)) {
      this.invalidate('invoiceNumber', 'A draft invoice has a placeholder number only');
    }
    this.invoiceNumberYear = null;
    this.invoiceNumberSequence = null;
    this.invoiceNumberPattern = null;
  } else if (isCreditNote) {
    if (!this.invoiceNumber || !this.invoiceNumberPattern) {
      this.invalidate('invoiceNumber', 'A credit note needs its number and numbering pattern');
    }
    this.invoiceNumberYear = null;
    this.invoiceNumberSequence = null;
  } else if (this.invoiceNumberPattern) {
    // M02/B5: number rendered from the company pattern; keep it exactly as allocated.
    if (
      !this.invoiceNumber ||
      typeof this.invoiceNumberYear !== 'number' ||
      typeof this.invoiceNumberSequence !== 'number'
    ) {
      this.invalidate('invoiceNumber', 'Invoice number, year and sequence are required');
    }
  } else if (!parsedInvoiceNumber) {
    this.invalidate('invoiceNumber', 'Invoice number must follow FAC-YYYY-### format');
  } else {
    this.invoiceNumber = formatCanonicalInvoiceNumber(parsedInvoiceNumber.year, parsedInvoiceNumber.sequence);
    this.invoiceNumberYear = parsedInvoiceNumber.year;
    this.invoiceNumberSequence = parsedInvoiceNumber.sequence;
  }

  const percent = this.depositPercentage ?? 100;
  const total = this.totalIncludingTax ?? 0;
  this.depositAmount = Math.round(total * (percent / 100));
});

type PreFn = (
  method: string | string[],
  fn: (this: unknown) => void
) => void;
const preInvoiceHook = (InvoiceSchema.pre as unknown as PreFn).bind(InvoiceSchema);

preInvoiceHook("save", function () {
  const doc = this as mongoose.HydratedDocument<InvoiceDocument>;
  if (doc.isNew) return;
  if (doc.isModified("ownerHasUnread")) return;
  const otherModified = doc.modifiedPaths().some((p) => p !== "ownerHasUnread");
  if (otherModified) {
    doc.ownerHasUnread = true;
  }
});

preInvoiceHook(["updateOne", "findOneAndUpdate", "updateMany"], function () {
  const query = this as mongoose.Query<unknown, InvoiceDocument>;
  const update = query.getUpdate() as Record<string, unknown> | null;
  if (!update) {
    return;
  }

  const $set = (update.$set ?? {}) as Record<string, unknown>;
  const hasExplicitFlag =
    "ownerHasUnread" in update || "ownerHasUnread" in $set;

  if (!hasExplicitFlag) {
    update.$set = { ...$set, ownerHasUnread: true };
    query.setUpdate(update);
  }
});

/**
 * Client report 17 Dec 2026 (I8): a draft is not an issued invoice. Every list, count and aggregation of invoices
 * (KPIs, dashboards, client totals, exports, reminders, project finance, accountant…) leaves drafts out by default.
 * A query sees drafts only when it asks for them: a status condition naming "draft" (the invoice list) or an explicit
 * _id (one or several given invoices). findOne / updates are not filtered (the invoice page, edit, issue, delete).
 */
const FIRST_ONLY_STAGES = new Set(["$geoNear", "$search", "$searchMeta", "$collStats", "$indexStats", "$vectorSearch"]);

export function invoiceFilterAsksForDrafts(filter: unknown): boolean {
  if (!filter || typeof filter !== "object") return false;
  const record = filter as Record<string, unknown>;
  if ("_id" in record) return true;
  if ("status" in record && JSON.stringify(record.status ?? null).includes('"draft"')) return true;
  for (const key of ["$and", "$or", "$nor"]) {
    const list = record[key];
    if (Array.isArray(list) && list.some((entry) => invoiceFilterAsksForDrafts(entry))) return true;
  }
  return false;
}

const NOT_DRAFT = { status: { $ne: "draft" } };

preInvoiceHook(["find", "countDocuments"], function () {
  const query = this as mongoose.Query<unknown, InvoiceDocument>;
  if (invoiceFilterAsksForDrafts(query.getFilter())) return;
  query.and([NOT_DRAFT]);
});

preInvoiceHook("aggregate", function () {
  const aggregate = this as mongoose.Aggregate<unknown>;
  const pipeline = aggregate.pipeline() as unknown as Array<Record<string, unknown>>;
  const first = pipeline[0];
  if (first && "$match" in first && invoiceFilterAsksForDrafts(first.$match)) return;
  const at = first && FIRST_ONLY_STAGES.has(Object.keys(first)[0] ?? "") ? 1 : 0;
  pipeline.splice(at, 0, { $match: NOT_DRAFT });
});

// M10/B2 (M10-D2): the per-user uniques unique_user_invoice_number / unique_user_invoice_number_sequence are dropped by
// scripts/migrations/20261206-finalize-company-scope.ts; numbering is unique per company (unique_company_invoice_number_v2).
// M03/B3: calendar feed (invoice due dates by status).
InvoiceSchema.index({ companyId: 1, status: 1, dueDate: 1 });
// M03-D72 (KI-002): period and 12-month trend queries of the financial dashboard filter by issue date.
InvoiceSchema.index({ companyId: 1, date: 1 });
InvoiceSchema.index({ userId: 1, createdAt: -1 });
InvoiceSchema.index({ userId: 1, status: 1 });
InvoiceSchema.index({ userId: 1, quoteId: 1 });

// M01 → M10/B2: per-company numbering (legal: unique per company). Non-partial since M10 (companyId is required).
InvoiceSchema.index({ companyId: 1, invoiceNumber: 1 }, { unique: true, name: "unique_company_invoice_number_v2" });
InvoiceSchema.index({ companyId: 1, status: 1, createdAt: -1 });
InvoiceSchema.index({ companyId: 1, createdAt: -1 });
// M07-D30: the invoice list's default sort (number desc) was a blocking in-memory SORT over every invoice of the
// company (full documents: M07 progress invoices carry progressLines + billingSnapshot). Index-served now.
InvoiceSchema.index({ companyId: 1, invoiceNumberYear: -1, invoiceNumberSequence: -1, createdAt: -1 });
InvoiceSchema.index({ "reminderState.nextScheduledAt": 1 }, { sparse: true });
InvoiceSchema.index({ "recurrence.nextOccurrenceAt": 1 }, { sparse: true });
InvoiceSchema.index(
  { paymentToken: 1 },
  {
    unique: true,
    partialFilterExpression: { paymentToken: { $type: "string" } },
    name: "unique_invoice_payment_token",
  }
);

export type InvoiceDocument = InferSchemaType<typeof InvoiceSchema>;

const INVOICE_MODEL_VERSION = 7;

type VersionedInvoiceModel = Model<InvoiceDocument> & { __ownerUnreadVersion?: number };

const existingInvoiceModel = mongoose.models.Invoice as VersionedInvoiceModel | undefined;

if (
  existingInvoiceModel &&
  (!existingInvoiceModel.schema.path("ownerHasUnread") ||
    !existingInvoiceModel.schema.path('invoiceNumberYear') ||
    !existingInvoiceModel.schema.path('invoiceNumberSequence') ||
    !existingInvoiceModel.schema.path('invoiceNumberPattern') ||
    !existingInvoiceModel.schema.path('legalRecoveryCourtLocation') ||
    !existingInvoiceModel.schema.path('invoiceKind') ||
    !existingInvoiceModel.schema.path('billingSnapshot') ||
    existingInvoiceModel.__ownerUnreadVersion !== INVOICE_MODEL_VERSION)
) {
  delete (mongoose.models as Record<string, VersionedInvoiceModel>).Invoice;
}

const InvoiceModel =
  ((mongoose.models.Invoice as VersionedInvoiceModel | undefined) ||
    mongoose.model<InvoiceDocument>("Invoice", InvoiceSchema)) as VersionedInvoiceModel;

InvoiceModel.__ownerUnreadVersion = INVOICE_MODEL_VERSION;

export default InvoiceModel;
