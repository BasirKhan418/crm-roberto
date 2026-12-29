/**
 * M02/B5–B6: per-company settings (CompanySettings, one document per company). Every function takes
 * companyId first and filters by it (00-GROUND-RULES §3). Every change is audited.
 */
import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import CompanySettings, { type CompanySettingsDocument } from "@/db/models/CompanySettings";
import Invoice from "@/db/models/Invoice";
import Quote from "@/db/models/Quote";
import User from "@/db/models/User";
import { recordEntityFieldDiff } from "@/db/repository/audit";
import { peekSequence } from "@/db/repository/counter";
import { loadTenantScope } from "@/lib/company-scope";
import { createI18nKey } from "@/lib/i18n/messages";
import {
  counterKey,
  DEFAULT_NUMBERING_PATTERNS,
  previewExamples,
  renderNumber,
  validatePattern,
  type NumberingDocType,
  type ResetPolicy,
} from "@/lib/numbering/pattern";
import { scopedFilter } from "@/lib/tenant";

type IdLike = string | mongoose.Types.ObjectId;

type Failure = { success: false; status: number; message: string; field?: string };
export type SettingsResult<T> = { success: true; data: T } | Failure;

function oid(value: IdLike): mongoose.Types.ObjectId {
  return typeof value === "string" ? new mongoose.Types.ObjectId(value) : value;
}

function isDuplicateKeyError(error: unknown): boolean {
  return Boolean(error && typeof error === "object" && (error as { code?: number }).code === 11000);
}

/**
 * Settings of the company, created with the schema defaults when missing (atomic upsert; a concurrent
 * first creation surfaces as a duplicate key and is retried, the document then exists).
 */
export async function getCompanySettings(companyId: IdLike): Promise<CompanySettingsDocument> {
  await ConnectDb();
  const filter = { companyId: oid(companyId) };

  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const doc = await CompanySettings.findOneAndUpdate(
        filter,
        { $setOnInsert: filter },
        { upsert: true, returnDocument: "after", setDefaultsOnInsert: true }
      ).lean<CompanySettingsDocument | null>();
      if (doc) return doc;
    } catch (error) {
      if (!isDuplicateKeyError(error) || attempt === 2) throw error;
    }
  }
  throw new Error("Company settings could not be loaded");
}

export type NumberingConfig = { pattern: string; resetPolicy: ResetPolicy };

/** Numbering format of a document type (defaults reproduce DEV-YYYY-NNN / FAC-YYYY-NNN exactly). */
export async function getNumberingConfig(companyId: IdLike, docType: NumberingDocType): Promise<NumberingConfig> {
  const settings = await getCompanySettings(companyId);
  const config = settings.numbering?.[docType];
  const pattern = config?.pattern || DEFAULT_NUMBERING_PATTERNS[docType];
  const resetPolicy: ResetPolicy = config?.resetPolicy === "never" ? "never" : "yearly";
  // A stored pattern is always validated on write; fall back to the default if it ever is not.
  if (!validatePattern(pattern, resetPolicy).ok) {
    return { pattern: DEFAULT_NUMBERING_PATTERNS[docType], resetPolicy: "yearly" };
  }
  return { pattern, resetPolicy };
}

/** Next number of a document type without consuming it (peekSequence + 1, rendered). */
export async function previewNextNumber(companyId: IdLike, docType: NumberingDocType, year: number): Promise<string> {
  const config = await getNumberingConfig(companyId, docType);
  const date = year === new Date().getFullYear() ? new Date() : new Date(year, 0, 1);
  const current = await peekSequence({ companyId, key: counterKey(docType, config.pattern, config.resetPolicy, year) });
  return renderNumber(config.pattern, { date, seq: current + 1, year });
}

/**
 * True when a document of that type was already numbered in `year` (its yearly counter moved or a
 * document carries that numbering year). Used to lock reset-policy changes mid-year.
 */
async function hasNumberedDocumentInYear(companyId: mongoose.Types.ObjectId, docType: NumberingDocType, year: number) {
  if ((await peekSequence({ companyId, key: `${docType}:${year}` })) > 0) return true;
  const scope = await loadTenantScope(companyId);
  if (docType === "invoice") {
    return Boolean(await Invoice.exists(scopedFilter(scope, "userId", { invoiceNumberYear: year, isTestDocument: { $ne: true } })));
  }
  return Boolean(await Quote.exists(scopedFilter(scope, "user", { quoteNumberYear: year })));
}

export type NumberingOverview = {
  /** nextSequence (M02/F4, additive): the sequence the next document gets, for the settings page preview. */
  quote: NumberingConfig & { nextNumber: string; nextSequence: number; examples: string[] };
  invoice: NumberingConfig & { nextNumber: string; nextSequence: number; examples: string[] };
  history: Array<{
    docType: NumberingDocType;
    pattern: string;
    resetPolicy: ResetPolicy;
    changedAt: Date;
    changedBy: string | null;
    changedByName: string | null;
  }>;
};

export async function getNumberingOverview(companyId: IdLike): Promise<NumberingOverview> {
  const settings = await getCompanySettings(companyId);
  const year = new Date().getFullYear();

  const describe = async (docType: NumberingDocType) => {
    const config = await getNumberingConfig(companyId, docType);
    const current = await peekSequence({ companyId, key: counterKey(docType, config.pattern, config.resetPolicy, year) });
    return {
      ...config,
      nextNumber: renderNumber(config.pattern, { date: new Date(), seq: current + 1 }),
      nextSequence: current + 1,
      examples: previewExamples(config.pattern, config.resetPolicy, { fromSeq: current + 1 }),
    };
  };

  const history = [...(settings.numbering?.history ?? [])].sort(
    (a, b) => new Date(b.changedAt).getTime() - new Date(a.changedAt).getTime()
  );
  const userIds = Array.from(new Set(history.map((entry) => entry.changedBy).filter(Boolean).map(String)));
  const users = userIds.length
    ? await User.find({ _id: { $in: userIds.map((id) => oid(id)) }, companyId: oid(companyId) })
        .select("_id name")
        .lean<Array<{ _id: mongoose.Types.ObjectId; name?: string }>>()
    : [];
  const names = new Map(users.map((user) => [String(user._id), user.name ?? null]));

  return {
    quote: await describe("quote"),
    invoice: await describe("invoice"),
    history: history.map((entry) => ({
      docType: entry.docType,
      pattern: entry.pattern,
      resetPolicy: entry.resetPolicy,
      changedAt: entry.changedAt,
      changedBy: entry.changedBy ? String(entry.changedBy) : null,
      changedByName: entry.changedBy ? names.get(String(entry.changedBy)) ?? null : null,
    })),
  };
}

export type UpdateNumberingInput = Partial<Record<NumberingDocType, NumberingConfig>>;

/**
 * Changes numbering formats. Issued documents are NEVER renumbered: only future allocations use the
 * new pattern, and the sequence continues (counter keys don't depend on the pattern).
 * Changing a reset policy is refused (409 numbering.resetPolicyLocked) once a document of that type
 * was numbered in the current year, because the sequence would restart or collide mid-year.
 */
export async function updateNumbering(params: {
  companyId: IdLike;
  userId: string;
  payload: UpdateNumberingInput;
  ipAddress?: string | null;
}): Promise<SettingsResult<NumberingOverview>> {
  const companyId = oid(params.companyId);
  const settings = await getCompanySettings(companyId);
  const year = new Date().getFullYear();
  const now = new Date();

  const $set: Record<string, unknown> = {};
  const history: CompanySettingsDocument["numbering"]["history"] = [];
  const previous: Record<string, unknown> = {};
  const next: Record<string, unknown> = {};

  for (const docType of ["quote", "invoice"] as const) {
    const requested = params.payload[docType];
    if (!requested) continue;

    const current = await getNumberingConfig(companyId, docType);
    if (current.pattern === requested.pattern && current.resetPolicy === requested.resetPolicy) continue;

    const validation = validatePattern(requested.pattern, requested.resetPolicy);
    if (!validation.ok) {
      return {
        success: false,
        status: 400,
        message: createI18nKey(`numbering.${validation.code}`),
        field: `${docType}.pattern`,
      };
    }

    if (current.resetPolicy !== requested.resetPolicy && (await hasNumberedDocumentInYear(companyId, docType, year))) {
      return {
        success: false,
        status: 409,
        message: createI18nKey("numbering.resetPolicyLocked"),
        field: `${docType}.resetPolicy`,
      };
    }

    $set[`numbering.${docType}.pattern`] = requested.pattern;
    $set[`numbering.${docType}.resetPolicy`] = requested.resetPolicy;
    history.push({ docType, pattern: requested.pattern, resetPolicy: requested.resetPolicy, changedAt: now, changedBy: oid(params.userId) });
    previous[`numbering.${docType}.pattern`] = current.pattern;
    previous[`numbering.${docType}.resetPolicy`] = current.resetPolicy;
    next[`numbering.${docType}.pattern`] = requested.pattern;
    next[`numbering.${docType}.resetPolicy`] = requested.resetPolicy;
  }

  if (history.length > 0) {
    await CompanySettings.updateOne(
      { _id: settings._id, companyId },
      { $set: { ...$set, updatedBy: oid(params.userId) }, $push: { "numbering.history": { $each: history } } }
    );
    await recordEntityFieldDiff({
      entityType: "companySettings",
      entityId: String(settings._id),
      companyId: String(companyId),
      performedBy: params.userId,
      previous,
      next,
      ipAddress: params.ipAddress ?? null,
    });
  }

  return { success: true, data: await getNumberingOverview(companyId) };
}

// ---------------------------------------------------------------------------------------------------
// M02/B6: company defaults, document texts, email templates.

export type CompanySettingsView = Pick<CompanySettingsDocument, "defaults" | "emailTemplates"> & { documentTexts: Required<CompanySettingsDocument["documentTexts"]> };

function toView(settings: CompanySettingsDocument): CompanySettingsView {
  const text = (value?: { en?: string | null; fr?: string | null } | null) => ({ en: value?.en ?? null, fr: value?.fr ?? null });
  const template = (value?: { subject?: { en?: string | null; fr?: string | null }; body?: { en?: string | null; fr?: string | null } } | null) => ({
    subject: text(value?.subject),
    body: text(value?.body),
  });
  const defaults = settings.defaults ?? ({} as CompanySettingsDocument["defaults"]);
  const texts = settings.documentTexts ?? ({} as CompanySettingsDocument["documentTexts"]);
  return {
    defaults: {
      paymentTermsDays: defaults.paymentTermsDays ?? 30,
      paymentTermsText: text(defaults.paymentTermsText),
      quoteValidityDays: defaults.quoteValidityDays ?? 30,
      defaultVatRate: defaults.defaultVatRate ?? 17,
      allowedVatRates: defaults.allowedVatRates?.length ? [...defaults.allowedVatRates] : [0, 3, 8, 14, 17],
      currency: defaults.currency ?? "EUR",
    },
    documentTexts: {
      quoteIntro: text(texts.quoteIntro),
      quoteFooter: text(texts.quoteFooter),
      invoiceFooter: text(texts.invoiceFooter),
      legalMentions: text(texts.legalMentions),
      termsAndConditions: text(texts.termsAndConditions),
      quoteNotes: text(texts.quoteNotes),
      invoiceNotes: text(texts.invoiceNotes),
      creditNoteNotes: text(texts.creditNoteNotes),
    },
    emailTemplates: {
      quoteSend: template(settings.emailTemplates?.quoteSend),
      invoiceSend: template(settings.emailTemplates?.invoiceSend),
      priceRequest: template(settings.emailTemplates?.priceRequest),
      offerAccepted: template(settings.emailTemplates?.offerAccepted),
      offerDeclined: template(settings.emailTemplates?.offerDeclined),
      purchaseOrder: template(settings.emailTemplates?.purchaseOrder),
    },
  };
}

/** Defaults, document texts and email templates of the company (created with defaults if missing). */
export async function getCompanySettingsView(companyId: IdLike): Promise<CompanySettingsView> {
  return toView(await getCompanySettings(companyId));
}

/** Flattens nested input into dotted $set paths (undefined leaves are skipped: partial update). */
function flatten(prefix: string, value: unknown, out: Record<string, unknown>) {
  if (value === undefined) return;
  if (value !== null && typeof value === "object" && !Array.isArray(value)) {
    for (const [child, childValue] of Object.entries(value as Record<string, unknown>)) {
      flatten(`${prefix}.${child}`, childValue, out);
    }
    return;
  }
  out[prefix] = value;
}

function readPath(source: unknown, path: string): unknown {
  return path.split(".").reduce<unknown>((current, segment) => (current == null ? undefined : (current as Record<string, unknown>)[segment]), source);
}

type SectionsInput = {
  defaults?: Partial<Omit<CompanySettingsView["defaults"], "currency" | "paymentTermsText">> & {
    paymentTermsText?: { en?: string | null; fr?: string | null };
  };
  documentTexts?: Partial<Record<keyof CompanySettingsView["documentTexts"], { en?: string | null; fr?: string | null }>>;
  emailTemplates?: Partial<
    Record<keyof CompanySettingsView["emailTemplates"], { subject?: { en?: string | null; fr?: string | null }; body?: { en?: string | null; fr?: string | null } }>
  >;
};

/**
 * Partial update of defaults / document texts / email templates (validated by
 * validators/company-settings.schema.ts). The default VAT rate must be one of the allowed rates (the
 * stored ones when the request doesn't change them) → 400 companySettings.defaultVatNotAllowed.
 * Every changed field is audited (old → new).
 */
export async function updateCompanySettingsSections(params: {
  companyId: IdLike;
  userId: string;
  payload: SectionsInput;
  ipAddress?: string | null;
}): Promise<SettingsResult<CompanySettingsView>> {
  const companyId = oid(params.companyId);
  const settings = await getCompanySettings(companyId);
  const current = toView(settings);

  const nextAllowed = params.payload.defaults?.allowedVatRates ?? current.defaults.allowedVatRates;
  const nextDefaultVat = params.payload.defaults?.defaultVatRate ?? current.defaults.defaultVatRate;
  if (!nextAllowed.includes(nextDefaultVat)) {
    return {
      success: false,
      status: 400,
      message: createI18nKey("companySettings.defaultVatNotAllowed"),
      field: "defaults.defaultVatRate",
    };
  }

  const $set: Record<string, unknown> = {};
  flatten("defaults", params.payload.defaults, $set);
  flatten("documentTexts", params.payload.documentTexts, $set);
  flatten("emailTemplates", params.payload.emailTemplates, $set);

  const previous: Record<string, unknown> = {};
  const next: Record<string, unknown> = {};
  for (const [path, value] of Object.entries($set)) {
    const before = readPath(current, path) ?? null;
    if (JSON.stringify(before) === JSON.stringify(value ?? null)) {
      delete $set[path];
      continue;
    }
    previous[path] = before;
    next[path] = value ?? null;
  }

  if (Object.keys($set).length > 0) {
    await CompanySettings.updateOne({ _id: settings._id, companyId }, { $set: { ...$set, updatedBy: oid(params.userId) } }, { runValidators: true });
    await recordEntityFieldDiff({
      entityType: "companySettings",
      entityId: String(settings._id),
      companyId: String(companyId),
      performedBy: params.userId,
      previous,
      next,
      ipAddress: params.ipAddress ?? null,
    });
  }

  return { success: true, data: await getCompanySettingsView(companyId) };
}

export function updateCompanyDefaults(params: { companyId: IdLike; userId: string; defaults: SectionsInput["defaults"]; ipAddress?: string | null }) {
  return updateCompanySettingsSections({ ...params, payload: { defaults: params.defaults } });
}

export function updateDocumentTexts(params: { companyId: IdLike; userId: string; documentTexts: SectionsInput["documentTexts"]; ipAddress?: string | null }) {
  return updateCompanySettingsSections({ ...params, payload: { documentTexts: params.documentTexts } });
}

export function updateEmailTemplates(params: { companyId: IdLike; userId: string; emailTemplates: SectionsInput["emailTemplates"]; ipAddress?: string | null }) {
  return updateCompanySettingsSections({ ...params, payload: { emailTemplates: params.emailTemplates } });
}
