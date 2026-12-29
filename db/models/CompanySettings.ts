import mongoose, { type Model } from "mongoose";

import { CLAIM_VAT_TREATMENTS } from "@/lib/garage/claims";
import { VEHICLE_REMINDER_KINDS } from "@/lib/vehicles/format";

import {
  ADVANCE_RECOVERY_MODES,
  DEFAULT_AMENDMENT_NUMBERING_PATTERN,
  DEFAULT_BILLING_SETTINGS,
  DEFAULT_CREDIT_NOTE_NUMBERING_PATTERN,
} from "@/lib/construction/constants";
import { DEFAULT_NUMBERING_PATTERNS, DEFAULT_PROJECT_NUMBERING_PATTERN, RESET_POLICIES } from "@/lib/numbering/pattern";

/**
 * M02 §4.3: one settings document per company (numbering formats, defaults, document texts, email
 * templates). Created lazily with defaults by db/repository/company-settings.ts getCompanySettings.
 * Reminder templates stay in ReminderSettings (never duplicated here).
 */

const localizedText = (maxlength?: number) => ({
  en: { type: String, default: null, ...(maxlength ? { maxlength } : {}) },
  fr: { type: String, default: null, ...(maxlength ? { maxlength } : {}) },
});

const NumberingDocSchema = (defaultPattern: string) =>
  new mongoose.Schema(
    {
      pattern: { type: String, default: defaultPattern, maxlength: 40 },
      resetPolicy: { type: String, enum: RESET_POLICIES, default: "yearly" },
    },
    { _id: false }
  );

const NumberingHistorySchema = new mongoose.Schema(
  {
    docType: { type: String, enum: ["quote", "invoice"], required: true },
    pattern: { type: String, required: true },
    resetPolicy: { type: String, enum: RESET_POLICIES, required: true },
    changedAt: { type: Date, required: true },
    changedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  },
  { _id: false }
);

const EmailTemplateSchema = new mongoose.Schema(
  {
    subject: localizedText(200),
    body: localizedText(5000),
  },
  { _id: false }
);

const CompanySettingsSchema = new mongoose.Schema(
  {
    companyId: { type: mongoose.Schema.Types.ObjectId, ref: "Company", required: true, unique: true },
    numbering: {
      quote: { type: NumberingDocSchema(DEFAULT_NUMBERING_PATTERNS.quote), default: () => ({}) },
      invoice: { type: NumberingDocSchema(DEFAULT_NUMBERING_PATTERNS.invoice), default: () => ({}) },
      // M03 §4.6: project numbers (Counter key "project:<YYYY>"); not editable in the M02 numbering page yet (M03-D4).
      project: { type: NumberingDocSchema(DEFAULT_PROJECT_NUMBERING_PATTERN), default: () => ({}) },
      // M07/B1 (M07-D5): amendments (Counter "amendment:<YYYY>") and credit notes (Counter "creditNote:<YYYY>"); stored
      // like project numbering, not editable in the M02 numbering page yet (the numbering API shape is unchanged).
      amendment: { type: NumberingDocSchema(DEFAULT_AMENDMENT_NUMBERING_PATTERN), default: () => ({}) },
      creditNote: { type: NumberingDocSchema(DEFAULT_CREDIT_NOTE_NUMBERING_PATTERN), default: () => ({}) },
      history: { type: [NumberingHistorySchema], default: [] },
    },
    defaults: {
      paymentTermsDays: { type: Number, default: 30, min: 0, max: 365 },
      paymentTermsText: localizedText(500),
      quoteValidityDays: { type: Number, default: 30, min: 1, max: 365 },
      defaultVatRate: { type: Number, default: 17, min: 0, max: 100 },
      allowedVatRates: { type: [Number], default: [0, 3, 8, 14, 17] },
      currency: { type: String, default: "EUR" },
    },
    documentTexts: {
      quoteIntro: localizedText(4000),
      quoteFooter: localizedText(4000),
      invoiceFooter: localizedText(4000),
      legalMentions: localizedText(4000),
      termsAndConditions: localizedText(4000),
      // Client report 27 Dec 2026: notes and conditions a new document starts with; editable on the document itself.
      quoteNotes: localizedText(2000),
      invoiceNotes: localizedText(2000),
      creditNoteNotes: localizedText(2000),
    },
    emailTemplates: {
      quoteSend: { type: EmailTemplateSchema, default: () => ({}) },
      invoiceSend: { type: EmailTemplateSchema, default: () => ({}) },
      // Client spec 21 Dec 2026 §5.3: purchasing e-mails.
      priceRequest: { type: EmailTemplateSchema, default: () => ({}) },
      offerAccepted: { type: EmailTemplateSchema, default: () => ({}) },
      offerDeclined: { type: EmailTemplateSchema, default: () => ({}) },
      purchaseOrder: { type: EmailTemplateSchema, default: () => ({}) },
    },
    // M05/B5: optional SMS reminders are a paid option switched on by ROBY (no UI for companies; default off).
    smsEnabled: { type: Boolean, default: false },
    // M06 §4.2: project media options (GPS kept only when keepGps; per-file upload limit in MB).
    media: {
      keepGps: { type: Boolean, default: false },
      maxUploadMb: { type: Number, default: 25, min: 1, max: 200 },
    },
    // M06 B4: a PO receipt linked to a requirement also reserves up to the remaining need (default on).
    materials: {
      autoReserveOnReceipt: { type: Boolean, default: true },
    },
    // M07/B1 §4: project billing options (no company UI in M07; read with defaults by lib/construction/settings.ts).
    billing: {
      advanceRecoveryMode: { type: String, enum: ADVANCE_RECOVERY_MODES, default: DEFAULT_BILLING_SETTINGS.advanceRecoveryMode },
      allowProgressOverrun: { type: Boolean, default: DEFAULT_BILLING_SETTINGS.allowProgressOverrun },
      hideAmountsOnCompletion: { type: Boolean, default: DEFAULT_BILLING_SETTINGS.hideAmountsOnCompletion },
      amendmentValidityDays: { type: Number, default: DEFAULT_BILLING_SETTINGS.amendmentValidityDays, min: 1, max: 365 },
      completionLinkValidityDays: { type: Number, default: DEFAULT_BILLING_SETTINGS.completionLinkValidityDays, min: 1, max: 365 },
    },
    // M09 §4.4: company terminology overrides (termKey -> { en, fr }), on top of the applied template terminology.
    terminology: {
      type: Map,
      of: new mongoose.Schema({ en: { type: String, default: "" }, fr: { type: String, default: "" } }, { _id: false }),
      default: () => new Map(),
    },
    // M09-D7: product units and dashboard widgets a template adds (no other model stores them).
    productUnits: {
      type: [
        new mongoose.Schema(
          { code: { type: String, required: true }, label: { en: { type: String, default: "" }, fr: { type: String, default: "" } } },
          { _id: false }
        ),
      ],
      default: [],
    },
    dashboardWidgets: {
      type: [new mongoose.Schema({ key: { type: String, required: true }, order: { type: Number, default: 0 } }, { _id: false })],
      default: [],
    },
    // Garages (automotive requirements §13): the maintenance intervals the garage confirmed, per reminder type. Only
    // offered as a starting point in the reminder form (never applied without the user seeing them). Empty = none.
    garage: {
      maintenancePresets: {
        type: [
          new mongoose.Schema(
            {
              kind: { type: String, enum: VEHICLE_REMINDER_KINDS, required: true },
              intervalMonths: { type: Number, default: null, min: 1, max: 120 },
              intervalKm: { type: Number, default: null, min: 100, max: 500000 },
              leadDays: { type: Number, default: null, min: 0, max: 90 },
              notifyCustomer: { type: Boolean, default: false },
            },
            { _id: false }
          ),
        ],
        default: [],
      },
      // Insurance claims (§9, §15): who pays the VAT of the insurer's share by default (per-claim override). To be
      // validated with the company's Luxembourg accountant.
      claimVatTreatment: { type: String, enum: CLAIM_VAT_TREATMENTS, default: "insurer_pays_vat" },
    },
    // Universal Planning spec (18 Dec 2026, §3.2 / §5.2 / §7.2): the company's working time and departments
    // (garage: mechanics, bodywork…; never hard-coded), read by the planner and the conflict check. Absent = defaults
    // (lib/planning/resources.ts DEFAULT_PLANNING_SETTINGS).
    planning: {
      type: new mongoose.Schema(
        {
          workingDays: { type: [Number], default: undefined },
          dayStart: { type: String, default: null },
          dayEnd: { type: String, default: null },
          showWeekend: { type: Boolean, default: null },
          departments: {
            type: [new mongoose.Schema({ key: { type: String, required: true }, label: { type: String, required: true }, color: { type: String, default: "slate" } }, { _id: false })],
            default: undefined,
          },
        },
        { _id: false }
      ),
      default: null,
    },
    // Internal agenda (§3.2): the company's own internal event categories and who sees birthdays.
    agenda: {
      type: new mongoose.Schema(
        {
          customCategories: {
            type: [
              new mongoose.Schema(
                {
                  key: { type: String, required: true },
                  label: { type: String, required: true },
                  color: { type: String, default: "slate" },
                  blocks: { type: Boolean, default: false },
                  visibility: { type: String, default: "company" },
                },
                { _id: false }
              ),
            ],
            default: undefined,
          },
          birthdays: { type: String, default: null },
        },
        { _id: false }
      ),
      default: null,
    },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  },
  { timestamps: true }
);

export type LocalizedText = { en?: string | null; fr?: string | null };

export interface CompanySettingsDocument {
  _id: mongoose.Types.ObjectId;
  companyId: mongoose.Types.ObjectId;
  numbering: {
    quote: { pattern: string; resetPolicy: "yearly" | "never" };
    invoice: { pattern: string; resetPolicy: "yearly" | "never" };
    project?: { pattern: string; resetPolicy: "yearly" | "never" };
    amendment?: { pattern: string; resetPolicy: "yearly" | "never" };
    creditNote?: { pattern: string; resetPolicy: "yearly" | "never" };
    history: Array<{
      docType: "quote" | "invoice";
      pattern: string;
      resetPolicy: "yearly" | "never";
      changedAt: Date;
      changedBy?: mongoose.Types.ObjectId | null;
    }>;
  };
  defaults: {
    paymentTermsDays: number;
    paymentTermsText: LocalizedText;
    quoteValidityDays: number;
    defaultVatRate: number;
    allowedVatRates: number[];
    currency: string;
  };
  documentTexts: {
    quoteIntro: LocalizedText;
    quoteFooter: LocalizedText;
    invoiceFooter: LocalizedText;
    legalMentions: LocalizedText;
    termsAndConditions: LocalizedText;
    quoteNotes?: LocalizedText;
    invoiceNotes?: LocalizedText;
    creditNoteNotes?: LocalizedText;
  };
  emailTemplates: {
    quoteSend: { subject: LocalizedText; body: LocalizedText };
    invoiceSend: { subject: LocalizedText; body: LocalizedText };
    priceRequest?: { subject: LocalizedText; body: LocalizedText };
    offerAccepted?: { subject: LocalizedText; body: LocalizedText };
    offerDeclined?: { subject: LocalizedText; body: LocalizedText };
    purchaseOrder?: { subject: LocalizedText; body: LocalizedText };
  };
  billing?: {
    advanceRecoveryMode?: "prorata" | "final";
    allowProgressOverrun?: boolean;
    hideAmountsOnCompletion?: boolean;
    amendmentValidityDays?: number;
    completionLinkValidityDays?: number;
  };
  updatedBy?: mongoose.Types.ObjectId | null;
  createdAt?: Date;
  updatedAt?: Date;
}

const CompanySettings: Model<CompanySettingsDocument> =
  (mongoose.models.CompanySettings as Model<CompanySettingsDocument>) ||
  mongoose.model<CompanySettingsDocument>("CompanySettings", CompanySettingsSchema);

export default CompanySettings;
