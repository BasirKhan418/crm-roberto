import mongoose, { type Model } from "mongoose";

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
    },
    emailTemplates: {
      quoteSend: { type: EmailTemplateSchema, default: () => ({}) },
      invoiceSend: { type: EmailTemplateSchema, default: () => ({}) },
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
  };
  emailTemplates: {
    quoteSend: { subject: LocalizedText; body: LocalizedText };
    invoiceSend: { subject: LocalizedText; body: LocalizedText };
  };
  updatedBy?: mongoose.Types.ObjectId | null;
  createdAt?: Date;
  updatedAt?: Date;
}

const CompanySettings: Model<CompanySettingsDocument> =
  (mongoose.models.CompanySettings as Model<CompanySettingsDocument>) ||
  mongoose.model<CompanySettingsDocument>("CompanySettings", CompanySettingsSchema);

export default CompanySettings;
