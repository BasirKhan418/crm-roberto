import mongoose, { type InferSchemaType, type Model } from "mongoose";
import { vehicleLinkFields } from "./vehicle-snapshot";

import { normalizeQuoteLineKind, QUOTE_LINE_KINDS } from "@/lib/quote-calculations";

import { companyIdFromOwnerPlugin } from "./plugins/company-id-from-owner";
export type QuoteStatus = "draft" | "sent" | "accepted" | "refused" | "rejected";
export type QuoteSignedStatus = "not_signed" | "signed";

const QUOTE_NUMBER_REGEX = /^DEV-(\d{4})-(\d+)$/i;

function parseQuoteNumber(input: string | null | undefined): { year: number; sequence: number } | null {
  if (!input) {
    return null;
  }

  const normalized = input.trim().toUpperCase();
  const match = QUOTE_NUMBER_REGEX.exec(normalized);
  if (!match) {
    return null;
  }

  const year = Number.parseInt(match[1], 10);
  const sequence = Number.parseInt(match[2], 10);
  if (!Number.isFinite(year) || !Number.isFinite(sequence) || sequence <= 0) {
    return null;
  }

  return { year, sequence };
}

function formatCanonicalQuoteNumber(year: number, sequence: number): string {
  const normalizedSequence = Math.max(1, Math.round(sequence));
  const width = Math.max(3, String(normalizedSequence).length);
  return `DEV-${year}-${String(normalizedSequence).padStart(width, '0')}`;
}

const LineItemSchema = new mongoose.Schema(
  {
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

    // ── M04 §4.2: structured lines (all optional; missing kind = "item", so legacy quotes are unchanged) ──
    kind: {
      type: String,
      enum: { values: QUOTE_LINE_KINDS, message: "Line kind must be item, section, note or subtotal" },
      default: "item",
    },
    number: { type: String, default: null, trim: true, maxlength: [40, "Line number cannot exceed 40 characters"] },
    level: { type: Number, default: 0, min: [0, "Level cannot be negative"], max: [6, "Level cannot exceed 6"] },
    unit: { type: String, default: null, trim: true, maxlength: [20, "Unit cannot exceed 20 characters"] },
    sourceRowId: { type: String, default: null },
    // Client report 18 Dec 2026 B3: « PM » (pour mémoire) / « Inclus » printed instead of « 0,00 € » on an article
    // without a price. Absent on every other line (no default: older quotes are unchanged).
    mention: { type: String, enum: { values: ["pm", "included"], message: "Line mention must be pm or included" } },
  },
  { _id: true } 
);

LineItemSchema.path("quantity").validate(function validateQuantityByKind(this: { kind?: string | null }, value: number) {
  return normalizeQuoteLineKind(this?.kind) === "item" ? value > 0 : value === 0;
}, "Quantity must be greater than 0 for an item and 0 for a section, note or subtotal");

LineItemSchema.path("unitPriceExcludingTax").validate(function validateNonItemPrice(this: { kind?: string | null }, value: number) {
  return normalizeQuoteLineKind(this?.kind) === "item" || value === 0;
}, "A section, note or subtotal line cannot have a price");

LineItemSchema.path("discountPercentage").validate(function validateNonItemDiscount(this: { kind?: string | null }, value: number) {
  return normalizeQuoteLineKind(this?.kind) === "item" || !value;
}, "A section, note or subtotal line cannot have a discount");

const ClientAddressDetailsSchema = new mongoose.Schema(
  {
    streetNumber: { type: String, default: null },
    streetName: { type: String, default: null },
    postalCode: { type: String, default: null },
    city: { type: String, default: null },
    country: { type: String, default: null },
  },
  { _id: false }
);

const ClientSnapshotSchema = new mongoose.Schema(
  {
    fullName:    { type: String, required: true },
    email:       { type: String, default: null },
    phone:       { type: String, default: null },
    address:     { type: String, default: null },
    addressDetails: { type: ClientAddressDetailsSchema, default: null },
    companyName: { type: String, default: null },
    vatNumber:   { type: String, default: null },
  },
  { _id: false } 
);


const StatusHistorySchema = new mongoose.Schema(
  {
    from:      { type: String, enum: ["draft", "sent", "accepted", "refused", "rejected"] },
    to:        { type: String, enum: ["draft", "sent", "accepted", "refused", "rejected"], required: true },
    changedAt: { type: Date, default: () => new Date() },
  },
  { _id: false }
);


const QuoteSchema = new mongoose.Schema(
  {
    // M01: the company this record belongs to (owner field below stays "created by").
    // Required since M10/B2 (scripts/migrations/20261206-finalize-company-scope.ts verifies no record lacks it).
    companyId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Company",
      required: true, // M10/B2: closes the M01 transition (every legacy record carries its company)
      default: null,
      index: true,
    },
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    quoteNumber: {
      type: String,
      required: true,
      trim: true,
      // example: "DEV-001"
    },
    quoteNumberYear: {
      type: Number,
      default: null,
      min: 2000,
      max: 9999,
    },
    quoteNumberSequence: {
      type: Number,
      default: null,
      min: 1,
    },
    // M02/B5: numbering pattern that produced quoteNumber (CompanySettings). Set only by the
    // allocator (db/repository/quote.ts); such numbers are stored as rendered and never re-parsed.
    quoteNumberPattern: {
      type: String,
      default: null,
    },

    date: {
      type: Date,
      required: true,
      default: () => new Date(),
    },
    status: {
      type: String,
      required: true,
      enum: {
        values: ["draft", "sent", "accepted", "refused", "rejected"],
        message: "Status must be draft, sent, accepted, refused, or rejected",
      },
      default: "draft",
    },

    signedStatus: {
      type: String,
      required: true,
      enum: {
        values: ["not_signed", "signed"],
        message: "Signed status must be not_signed or signed",
      },
      default: "not_signed",
    },

    statusHistory: {
      type: [StatusHistorySchema],
      default: [],
    },
    clientId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Client",
      required: true,
    },

    clientSnapshot: {
      type: ClientSnapshotSchema,
      required: true,
    },

    lineItems: {
      type: [LineItemSchema],
      required: true,
      validate: {
        validator: (items: unknown[]) => items.length > 0,
        message: "A quote must have at least one line item",
      },
    },

    // ── Calculated totals (stored for PDF speed + accounting integrity) ───────

    // Sum of all lineItem.totalExcludingTax
    totalExcludingTax: {
      type: Number,
      required: true,
      min: 0,
    },

    totalExcludingTaxBeforeDiscount: {
      type: Number,
      min: 0,
      default: 0,
    },

    totalDiscountExcludingTax: {
      type: Number,
      min: 0,
      default: 0,
    },

    // Sum of VAT per line (each line can have a different VAT rate)
    totalVat: {
      type: Number,
      required: true,
      min: 0,
    },

    // totalExcludingTax + totalVat
    totalIncludingTax: {
      type: Number,
      required: true,
      min: 0,
    },

    // Client report 17 Dec 2026 B3/B4: overall quote discount, applied after the line discounts
    // (lib/quote-calculations.ts computeQuoteTotalsFromComputedLines). 0 = none (every older quote).
    globalDiscountPercent: {
      type: Number,
      min: [0, "Discount cannot be negative"],
      max: [100, "Discount cannot exceed 100"],
      default: 0,
    },
    // Its amount in cents (excl. VAT), included in totalDiscountExcludingTax.
    globalDiscountExcludingTax: {
      type: Number,
      min: 0,
      default: 0,
    },

    // ── Optional fields ───────────────────────────────────────────────────────

    // Optional comment left by the client when they reject the quote
    rejectionComment: {
      type: String,
      trim: true,
      default: null,
      maxlength: [1000, "Rejection comment cannot exceed 1000 characters"],
    },

    // Free text shown at bottom of quote
    notes: {
      type: String,
      trim: true,
      default: null,
      maxlength: [2000, "Notes cannot exceed 2000 characters"],
    },

    // Dedicated payment terms field (e.g. "Paiement à 30 jours")
    paymentTerms: {
      type: String,
      trim: true,
      default: null,
      maxlength: [500, "Payment terms cannot exceed 500 characters"],
    },

    // Validity period in days (default 30)
    validityDays: {
      type: Number,
      default: 30,
      min: [1, "Validity must be at least 1 day"],
    },

    // Short subject label for quick identification (e.g. "Website", "Logo")
    subject: {
      type: String,
      trim: true,
      default: null,
      maxlength: [200, "Subject cannot exceed 200 characters"],
    },

    // Test report v3 I23 / I14: address of the works (building trades), printed on the quote and the signing page.
    // Client list 23 Dec 2026 §2: reference and lot of the tender this quote answers (printed on the PDF).
    tenderReference: { type: String, trim: true, default: null, maxlength: 120 },
    tenderLot: { type: String, trim: true, default: null, maxlength: 120 },
    // Client report 24 Dec 2026 P2-03: the lead time of the answer, and the general contractor who sent the tender.
    leadTime: { type: String, trim: true, default: null, maxlength: 300 },
    generalContractor: {
      type: new mongoose.Schema(
        {
          clientId: { type: mongoose.Schema.Types.ObjectId, ref: "Client", default: null },
          name: { type: String, trim: true, default: null, maxlength: 200 },
          contactName: { type: String, trim: true, default: null, maxlength: 120 },
          email: { type: String, trim: true, default: null, maxlength: 254 },
          phone: { type: String, trim: true, default: null, maxlength: 40 },
        },
        { _id: false }
      ),
      default: null,
    },
    siteAddress: { type: String, trim: true, default: null, maxlength: [300, "Site address cannot exceed 300 characters"] },
    // v3 I14: planned dates of the works (from the tender's conditions or typed), copied to the chantier.
    plannedStartDate: { type: Date, default: null },
    plannedEndDate: { type: Date, default: null },
    // v3 I14: payment schedule ("30 % à la commande, 40 %…, 30 %…"); percentages add up to 100 (or empty).
    paymentSchedule: {
      type: [
        {
          _id: false,
          label: { type: String, trim: true, default: "", maxlength: 120 },
          percent: { type: Number, required: true, min: 0, max: 100 },
          // Client spec 21 Dec 2026 §4.1: Acompte / Situation / Solde (null on older quotes: guessed from the label).
          type: { type: String, enum: ["advance", "progress", "final", null], default: null },
        },
      ],
      default: [],
    },
    // v3 C6: retenue de garantie announced on the quote (percent of each situation incl. VAT, 0 = none) and how long
    // it is held; copied to the chantier's billing schedule (lib/construction/retention.ts).
    // Client spec 21 Dec 2026 §4.1: « % libre » and « durée libre en mois ».
    retentionPercent: { type: Number, default: 0, min: 0, max: 100 },
    retentionMonths: { type: Number, default: 12, min: 0, max: 600 },
    // v3 I22: who the invoices go to when it is not the maître d'ouvrage (null = the client itself).
    billToClientId: { type: mongoose.Schema.Types.ObjectId, ref: "Client", default: null },
    billToSnapshot: { type: ClientSnapshotSchema, default: null },

    signatureToken: {
      type: String,
      default: null,
      index: true,
    },

    signatureTokenExpiry: {
      type: Date,
      default: null,
    },

    signedAt: {
      type: Date,
      default: null,
    },

    convertedToInvoice: {
      type: Boolean,
      default: false,
    },

    invoiceId: {
      type: mongoose.Schema.Types.ObjectId,
      default: null,
    },

    rejectionAcknowledgedAt: {
      type: Date,
      default: null,
    },

    ownerHasUnread: {
      type: Boolean,
      default: true,
      index: true,
    },

    rejectedSignToken: {
      type: String,
      default: null,
      index: true,
    },

    adminReplyMessage: {
      type: String,
      trim: true,
      default: null,
      maxlength: [2000, "Admin reply cannot exceed 2000 characters"],
    },

    conversationMessages: {
      type: [
        {
          _id: false,
          role: {
            type: String,
            enum: ["admin", "client"],
            required: true,
          },
          text: {
            type: String,
            trim: true,
            required: true,
            maxlength: [2000, "Message cannot exceed 2000 characters"],
          },
          sentAt: {
            type: Date,
            default: () => new Date(),
          },
        },
      ],
      default: [],
    },

    quotepdfUrl: {
      type: String,
      default: null,
    },
    invoicepdfUrl: {
      type: String,
      default: null,
    },
    // Garage sector: the vehicle this document is for (db/models/vehicle-snapshot.ts).
    ...vehicleLinkFields,
    // M03 §4.1: the project this record is linked to (same company and same client; POST /api/projects/[id]/links).
    projectId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Project",
      default: null,
    },
    // M04 §4.2: the tender (bill of quantities) this quote was validated from (POST /api/tenders/[id]/validate).
    tenderDocumentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "TenderDocument",
      default: null,
    },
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

QuoteSchema.plugin(companyIdFromOwnerPlugin, { ownerField: "user" });

// M02 §4.4: records per workflow step.
QuoteSchema.index({ companyId: 1, workflowStep: 1, updatedAt: -1 });
QuoteSchema.index({ companyId: 1, projectId: 1 });
QuoteSchema.index({ companyId: 1, vehicleId: 1 }, { partialFilterExpression: { vehicleId: { $type: "objectId" } } });

QuoteSchema.pre('validate', function normalizeQuoteNumber() {
  if (this.quoteNumberPattern) {
    // M02/B5: number rendered from the company pattern; keep it exactly as allocated.
    if (!this.quoteNumber || typeof this.quoteNumberYear !== 'number' || typeof this.quoteNumberSequence !== 'number') {
      this.invalidate('quoteNumber', 'Quote number, year and sequence are required');
    }
    return;
  }

  const parsed = parseQuoteNumber(this.quoteNumber);
  if (!parsed) {
    this.invalidate('quoteNumber', 'Quote number must follow DEV-YYYY-### format');
    return;
  }

  this.quoteNumber = formatCanonicalQuoteNumber(parsed.year, parsed.sequence);
  this.quoteNumberYear = parsed.year;
  this.quoteNumberSequence = parsed.sequence;
});



QuoteSchema.index({ user: 1, createdAt: -1 });

// M10/B2 (M10-D2): the per-user uniques unique_user_quote_number / unique_user_quote_number_sequence are dropped by
// scripts/migrations/20261206-finalize-company-scope.ts; numbering is unique per company (unique_company_quote_number_v2).

QuoteSchema.index({ user: 1, status: 1 });

QuoteSchema.index({ user: 1, date: -1 });

// M01 → M10/B2: per-company numbering. Non-partial since M10 (companyId is required).
QuoteSchema.index({ companyId: 1, quoteNumber: 1 }, { unique: true, name: "unique_company_quote_number_v2" });
QuoteSchema.index({ companyId: 1, status: 1, createdAt: -1 });
// M03/B3: calendar feed (expiry of sent quotes).
QuoteSchema.index({ companyId: 1, status: 1, date: 1 });
QuoteSchema.index({ companyId: 1, createdAt: -1 });

QuoteSchema.index(
  { quoteNumber: "text", "clientSnapshot.fullName": "text" },
  { name: "quote_search_index" }
);


type PreFn = (
  method: string | string[],
  fn: (this: unknown) => void
) => void;
const preHook = (QuoteSchema.pre as unknown as PreFn).bind(QuoteSchema);

preHook("save", function () {
  const doc = this as mongoose.HydratedDocument<QuoteDocument>;
  if (doc.isNew) return;
  if (doc.isModified("ownerHasUnread")) return;
  const otherModified = doc.modifiedPaths().some((p) => p !== "ownerHasUnread");
  if (otherModified) {
    doc.ownerHasUnread = true;
  }
});

preHook(["updateOne", "findOneAndUpdate", "updateMany"], function () {
  const query = this as mongoose.Query<unknown, QuoteDocument>;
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

export type QuoteDocument = InferSchemaType<typeof QuoteSchema>;

const QUOTE_MODEL_VERSION = 6;

type VersionedQuoteModel = Model<QuoteDocument> & { __ownerUnreadVersion?: number };

const existingQuoteModel = mongoose.models.Quote as VersionedQuoteModel | undefined;

if (
  existingQuoteModel &&
  (!existingQuoteModel.schema.path("rejectedSignToken") ||
    !existingQuoteModel.schema.path("adminReplyMessage") ||
    !existingQuoteModel.schema.path("conversationMessages") ||
    !existingQuoteModel.schema.path('quoteNumberYear') ||
    !existingQuoteModel.schema.path('quoteNumberSequence') ||
    !existingQuoteModel.schema.path('quoteNumberPattern') ||
    !existingQuoteModel.schema.path("ownerHasUnread") ||
    !existingQuoteModel.schema.path("tenderDocumentId") ||
    existingQuoteModel.__ownerUnreadVersion !== QUOTE_MODEL_VERSION)
) {
  delete (mongoose.models as Record<string, VersionedQuoteModel>).Quote;
}

const QuoteModel =
  ((mongoose.models.Quote as VersionedQuoteModel | undefined) ||
    mongoose.model<QuoteDocument>("Quote", QuoteSchema)) as VersionedQuoteModel;

QuoteModel.__ownerUnreadVersion = QUOTE_MODEL_VERSION;

export default QuoteModel;