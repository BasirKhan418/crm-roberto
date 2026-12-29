/**
 * Client spec 21 Dec 2026 §4.2: « Remplir le modèle de l'entreprise générale » — the GC's own statement template
 * (uploaded as a project document) filled with free-text zones on a COPY, the same engine as the priced tender
 * (§2.4). One template per situation; the filled copy is filed with the project's documents. Server-only.
 */
import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import DocumentModel from "@/db/models/Document";
import Invoice from "@/db/models/Invoice";
import StatementTemplate, { type StatementTemplateDoc } from "@/db/models/StatementTemplate";
import { recordAuditLog } from "@/db/repository/audit";
import { fileGeneratedDocument, uniqueDocumentName, type DocumentAccess } from "@/db/repository/document";
import { defaultCategoryId } from "@/db/repository/document-category";
import { readStoredObject } from "@/lib/chat/storage";
import { formatCents } from "@/lib/construction/billing-ui";
import { filledStatementName, formerStatementNames, statementOriginKey } from "@/lib/construction/statement-files";
import { isNumericStatementValue } from "@/lib/construction/statement-values";
import { createI18nKey, formatInvoiceDisplayNumber, translate, type TranslationLocale } from "@/lib/i18n/messages";
import { projectBillingPdfDataOf, PROJECT_BILLING_PDF_FIELDS } from "@/lib/pdf/project-billing-pdf";
import { overallProgressAt, retentionCumulativeOf } from "@/lib/pdf/project-billing-terms";
import { loadQuoteCompanyProfile } from "@/lib/pdf/quote-pdf-data";
import { amountCentsToWords } from "@/lib/reminders/amount-in-words";
import { getStorageDriver } from "@/lib/storage/driver";
import { buildCompanyStorageKey } from "@/lib/storage/keys";
import { scopedFilter, type TenantScope } from "@/lib/tenant";
import { buildPricedFile } from "@/lib/tenders/priced-file";
import type { TenderZone } from "@/lib/tenders/zones";
import type { StatementTemplateInput } from "@/validators/statement-template.schema";

type ObjectIdT = mongoose.Types.ObjectId;
type Failure = { success: false; status: number; message: string; field?: string };
type Result<T> = { success: true; data: T } | Failure;

const SOURCE_MAX_BYTES = 60 * 1024 * 1024;
const fail = (status: number, key: string, field?: string): Failure => ({ success: false, status, message: createI18nKey(key), ...(field ? { field } : {}) });
const versionUrl = (documentId: unknown, versionId: unknown) => `/api/documents/${String(documentId)}/versions/${String(versionId)}/download`;

type InvoiceRow = {
  _id: ObjectIdT;
  companyId: ObjectIdT;
  projectId?: ObjectIdT | null;
  invoiceKind?: string | null;
  invoiceNumber: string;
  date?: Date | null;
  totalExcludingTax?: number;
  totalVat?: number;
  totalIncludingTax?: number;
  retention?: { amount?: number | null } | null;
  dueDate?: Date | null;
  billingSnapshot?: { contractTotal?: number | null; invoicedToDate?: number | null; overallPercent?: number | null } | null;
  clientId?: ObjectIdT | null;
  userId?: ObjectIdT | null;
};

type DocumentRow = { _id: ObjectIdT; name: string; projectId?: ObjectIdT | null; current?: { _id: ObjectIdT; storageKey: string; fileName?: string | null; mimeType?: string | null } | null };

export type StatementTemplateView = {
  invoiceId: string;
  projectId: string;
  situation: number | null;
  source: { documentId: string; name: string; fileName: string | null; mimeType: string | null; url: string } | null;
  zones: TenderZone[];
  filled: { documentId: string; name: string; url: string | null; at: string | null } | null;
  /** Client report 24 Dec 2026 P2-11: the template and its zones come from an earlier situation of the project (or of the general contractor). */
  inherited: boolean;
  /** The situation's figures: a zone linked to one shows it (labels translated). */
  values: Array<{ key: string; label: string; value: string }>;
};

async function loadSituation(params: { companyId: ObjectIdT; tenant: TenantScope; invoiceId: string }): Promise<Result<InvoiceRow & Record<string, unknown>>> {
  if (!mongoose.isValidObjectId(params.invoiceId)) return fail(404, "serverMessages.invoiceNotFound");
  const invoice = await Invoice.findOne(scopedFilter(params.tenant, "userId", { _id: params.invoiceId, companyId: params.companyId }))
    .select(`_id companyId invoiceNumber date dueDate clientId userId totalExcludingTax totalVat totalIncludingTax ${PROJECT_BILLING_PDF_FIELDS}`)
    .lean<(InvoiceRow & Record<string, unknown>) | null>();
  if (!invoice) return fail(404, "serverMessages.invoiceNotFound");
  if (invoice.invoiceKind !== "progress" || !invoice.projectId) return fail(400, "billing.validation.statementOnlyProgress");
  return { success: true, data: invoice };
}

async function documentOf(companyId: ObjectIdT, id: ObjectIdT | null | undefined): Promise<DocumentRow | null> {
  if (!id) return null;
  const row = await DocumentModel.findOne({ _id: id, companyId, deletedAt: null })
    .select("_id name projectId currentVersion versions")
    .lean<{ _id: ObjectIdT; name: string; projectId?: ObjectIdT | null; currentVersion?: number; versions?: Array<{ _id: ObjectIdT; version: number; storageKey: string; fileName?: string | null; mimeType?: string | null }> } | null>();
  if (!row) return null;
  const current = (row.versions ?? []).find((version) => version.version === (row.currentVersion ?? 1)) ?? (row.versions ?? []).at(-1) ?? null;
  return { _id: row._id, name: row.name, projectId: row.projectId ?? null, current };
}

function situationValues(invoice: InvoiceRow & Record<string, unknown>, figures: { cumulative: number; previousWork: number; overallPercent: number | null; iban: string | null }, locale: TranslationLocale): StatementTemplateView["values"] {
  const { cumulative } = figures;
  const day = (value: Date | null | undefined) => (value ? new Intl.DateTimeFormat(locale === "fr" ? "fr-FR" : "en-GB", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "Europe/Luxembourg" }).format(new Date(value)) : "");
  const billing = projectBillingPdfDataOf(invoice as never);
  const t = (key: string) => translate(locale, `billing.ui.statementTemplate.values.${key}`);
  const money = (cents: number) => formatCents(locale, cents);
  const retention = Math.max(0, Math.round(invoice.retention?.amount ?? 0));
  const ttc = Math.round(invoice.totalIncludingTax ?? 0);
  const values: StatementTemplateView["values"] = [
    { key: "number", label: t("number"), value: billing?.sequence ? String(billing.sequence) : "" },
    { key: "invoice", label: t("invoice"), value: formatInvoiceDisplayNumber(locale, invoice.invoiceNumber) },
    { key: "date", label: t("date"), value: day(invoice.date) },
    { key: "dueDate", label: t("dueDate"), value: day(invoice.dueDate) },
    { key: "project", label: t("project"), value: [billing?.projectNumber, billing?.projectName].filter(Boolean).join(" · ") },
    { key: "workThisPeriod", label: t("workThisPeriod"), value: typeof billing?.workBilled === "number" ? money(billing.workBilled) : "" },
    { key: "previousWork", label: t("previousWork"), value: money(figures.previousWork) },
    { key: "excl", label: t("excl"), value: money(Math.round(invoice.totalExcludingTax ?? 0)) },
    { key: "vat", label: t("vat"), value: money(Math.round(invoice.totalVat ?? 0)) },
    { key: "incl", label: t("incl"), value: money(ttc) },
    { key: "retention", label: t("retention"), value: retention > 0 ? money(retention) : "" },
    { key: "netToPay", label: t("netToPay"), value: money(ttc - retention) },
    { key: "netToPayWords", label: t("netToPayWords"), value: amountCentsToWords(ttc - retention, locale === "fr" ? "fr" : "en") },
    { key: "retentionCumulative", label: t("retentionCumulative"), value: cumulative > 0 ? money(cumulative) : "" },
    { key: "contractOriginal", label: t("contractOriginal"), value: billing?.contract ? money(billing.contract.original) : "" },
    { key: "amendments", label: t("amendments"), value: billing?.contract ? money(billing.contract.amendments) : "" },
    { key: "invoicedToDate", label: t("invoicedToDate"), value: billing?.contract ? money(billing.contract.invoicedToDate) : "" },
    { key: "contractTotal", label: t("contractTotal"), value: billing?.contract ? money(billing.contract.total) : "" },
    {
      key: "overallPercent",
      label: t("overallPercent"),
      value: figures.overallPercent !== null ? `${new Intl.NumberFormat(locale === "fr" ? "fr-FR" : "en-GB", { maximumFractionDigits: 2 }).format(figures.overallPercent)} %` : "",
    },
    { key: "iban", label: t("iban"), value: figures.iban ?? "" },
  ];
  return values.filter((entry) => entry.value !== "");
}

/** The figures of a situation, as shown and as written in the linked zones. */
async function valuesOf(companyId: ObjectIdT, tenant: TenantScope, invoice: InvoiceRow & Record<string, unknown>, locale: TranslationLocale): Promise<StatementTemplateView["values"]> {
  const before = { companyId, projectId: invoice.projectId, _id: { $lt: invoice._id }, status: { $nin: ["draft", "cancelled"] }, invoiceKind: { $in: ["progress", "final"] } };
  const snapshot = invoice.billingSnapshot ?? null;
  const [cumulative, previous, company, frozen] = await Promise.all([
    retentionCumulativeOf({ companyId, projectId: invoice.projectId!, invoiceId: invoice._id }),
    Invoice.aggregate<{ total: number }>([{ $match: before }, { $group: { _id: null, total: { $sum: { $ifNull: ["$billingSnapshot.workBilled", 0] } } } }]),
    loadQuoteCompanyProfile({ tenant, companyId: String(companyId), userId: String(invoice.userId ?? "") }).catch(() => null),
    typeof snapshot?.overallPercent === "number"
      ? snapshot.overallPercent
      : typeof snapshot?.contractTotal === "number"
        ? overallProgressAt({ companyId, projectId: invoice.projectId!, invoiceId: invoice._id, invoicedToDate: snapshot.invoicedToDate ?? 0, contractTotal: snapshot.contractTotal })
        : null,
  ]);
  return situationValues(invoice, { cumulative, previousWork: Math.round(previous[0]?.total ?? 0), overallPercent: frozen, iban: typeof company?.iban === "string" ? company.iban.trim() || null : null }, locale);
}

type TemplateRow = StatementTemplateDoc | null;

/**
 * Client report 24 Dec 2026 P2-11: the template of a situation — its own, else the last one of the project, else the
 * last one used for the same general contractor (the client billed). Zones typed by hand keep their place without
 * their text: only the linked figures are right on another situation.
 */
async function templateOf(companyId: ObjectIdT, invoice: InvoiceRow): Promise<{ row: TemplateRow; inherited: boolean }> {
  const own = await StatementTemplate.findOne({ companyId, invoiceId: invoice._id }).lean<TemplateRow>();
  if (own) return { row: own, inherited: false };
  let previous = await StatementTemplate.findOne({ companyId, projectId: invoice.projectId }).sort({ updatedAt: -1 }).lean<TemplateRow>();
  if (!previous && invoice.clientId) {
    const projects = await Invoice.distinct("projectId", { companyId, clientId: invoice.clientId, invoiceKind: "progress" });
    previous = await StatementTemplate.findOne({ companyId, projectId: { $in: projects } }).sort({ updatedAt: -1 }).lean<TemplateRow>();
  }
  if (!previous) return { row: null, inherited: false };
  const zones = (previous.zones ?? []).map((zone) => ({ ...zone, text: zone.valueKey ? null : keepsText(zone.text) }));
  return { row: { ...previous, zones: zones as never, filledDocumentId: null, filledAt: null } as TemplateRow, inherited: true };
}

/** A label typed by hand (« Lot 08 », a name) goes with the template; an amount or a date belongs to its situation. */
function keepsText(text: string | null | undefined): string | null {
  return text && !/\d+[.,]\d{2}\b|\d{1,2}[/.]\d{1,2}[/.]\d{2,4}|%/.test(text) ? text : null;
}

/** The zones with the figure they are linked to. */
function resolvedZones(zones: readonly TenderZone[], values: StatementTemplateView["values"]): TenderZone[] {
  const byKey = new Map(values.map((entry) => [entry.key, entry.value]));
  return zones.map((zone) => ({ ...zone, rowId: null, userPlaced: true, ...(zone.valueKey ? { text: byKey.get(zone.valueKey) ?? null, numeric: isNumericStatementValue(zone.valueKey) } : {}) }));
}

export async function getStatementTemplate(params: { companyId: ObjectIdT; tenant: TenantScope; invoiceId: string; locale: TranslationLocale }): Promise<Result<StatementTemplateView>> {
  await ConnectDb();
  const loaded = await loadSituation(params);
  if (!loaded.success) return loaded;
  const invoice = loaded.data;
  const { row, inherited } = await templateOf(params.companyId, invoice);
  const [source, filled, values] = await Promise.all([
    documentOf(params.companyId, row?.sourceDocumentId ?? null),
    documentOf(params.companyId, row?.filledDocumentId ?? null),
    valuesOf(params.companyId, params.tenant, invoice, params.locale),
  ]);
  const billing = projectBillingPdfDataOf(invoice as never);
  return {
    success: true,
    data: {
      invoiceId: String(invoice._id),
      projectId: String(invoice.projectId),
      situation: billing?.sequence ?? null,
      source: source?.current
        ? { documentId: String(source._id), name: source.name, fileName: source.current.fileName ?? null, mimeType: source.current.mimeType ?? null, url: versionUrl(source._id, source.current._id) }
        : null,
      zones: source ? resolvedZones((row?.zones ?? []) as unknown as TenderZone[], values) : [],
      inherited: Boolean(source) && inherited,
      filled: filled ? { documentId: String(filled._id), name: filled.name, url: filled.current ? versionUrl(filled._id, filled.current._id) : null, at: row?.filledAt ? new Date(row.filledAt).toISOString() : null } : null,
      values,
    },
  };
}

/** A template imported on this screen is a document of the last minutes; any other document is left as it is. */
const FRESH_UPLOAD_MS = 30 * 60 * 1000;

/**
 * Client report 28 Dec 2026 BUG-10: the same template imported again (for the next situation, or twice) stayed as one
 * more document with the same name and version. The same file is not kept twice: the document already filed is used.
 * Another file under the same name gets its own name, with the situation.
 */
async function withoutTemplateDuplicate(params: { companyId: ObjectIdT; invoice: InvoiceRow; sequence: number | null; source: DocumentRow; actorId: string; locale: TranslationLocale; ipAddress?: string | null }): Promise<ObjectIdT> {
  const { companyId, invoice, source } = params;
  type Row = { _id: ObjectIdT; createdBy: ObjectIdT; createdAt?: Date; immutable?: boolean; currentVersion?: number; versions: Array<{ version: number; sha256?: string | null }> };
  const shaOf = (row: Row) => row.versions.find((version) => version.version === (row.currentVersion ?? 1))?.sha256 ?? null;
  const uploaded = await DocumentModel.findOne({ _id: source._id, companyId, deletedAt: null }).select("createdBy createdAt immutable currentVersion versions.version versions.sha256").lean<Row | null>();
  const fresh =
    uploaded && !uploaded.immutable && uploaded.versions.length === 1 && String(uploaded.createdBy) === params.actorId && Date.now() - new Date(uploaded.createdAt ?? 0).getTime() < FRESH_UPLOAD_MS;
  if (!fresh || !source.projectId || (await StatementTemplate.exists({ companyId, $or: [{ sourceDocumentId: source._id }, { filledDocumentId: source._id }] }))) return source._id;
  const twins = await DocumentModel.find({ companyId, projectId: source.projectId, name: source.name, deletedAt: null, originKey: null, _id: { $ne: source._id } })
    .sort({ createdAt: -1 })
    .select("createdBy createdAt immutable currentVersion versions.version versions.sha256")
    .lean<Row[]>();
  if (twins.length === 0) return source._id;
  const sha = shaOf(uploaded);
  const same = sha ? twins.find((row) => shaOf(row) === sha) : undefined;
  const actor = new mongoose.Types.ObjectId(params.actorId);
  if (same) {
    await DocumentModel.updateOne({ _id: source._id, companyId, deletedAt: null }, { $set: { deletedAt: new Date(), updatedBy: actor } });
    await recordAuditLog({ entityType: "document", entityId: String(source._id), companyId: String(companyId), action: "deleted", performedBy: params.actorId, oldValue: { name: source.name, versions: 1 }, newValue: { sameFileAs: String(same._id) }, ipAddress: params.ipAddress ?? null });
    return same._id;
  }
  const wanted = params.sequence ? translate(params.locale, "billing.ui.statementTemplate.templateNameFor", { name: source.name, n: params.sequence }) : source.name;
  const name = await uniqueDocumentName({ companyId, projectId: invoice.projectId ?? null, name: wanted, exceptId: source._id });
  await DocumentModel.updateOne({ _id: source._id, companyId, deletedAt: null }, { $set: { name, updatedBy: actor } });
  return source._id;
}

export async function saveStatementTemplate(params: { companyId: ObjectIdT; tenant: TenantScope; invoiceId: string; input: StatementTemplateInput; actorId: string; locale: TranslationLocale; ipAddress?: string | null }): Promise<Result<StatementTemplateView>> {
  await ConnectDb();
  const loaded = await loadSituation(params);
  if (!loaded.success) return loaded;
  const invoice = loaded.data;
  const set: Record<string, unknown> = { updatedBy: new mongoose.Types.ObjectId(params.actorId) };
  if (params.input.sourceDocumentId !== undefined) {
    const source = await documentOf(params.companyId, new mongoose.Types.ObjectId(params.input.sourceDocumentId));
    if (!source?.current || (source.projectId && String(source.projectId) !== String(invoice.projectId))) return fail(400, "billing.validation.invalidId", "sourceDocumentId");
    if (source.current.mimeType !== "application/pdf") return fail(400, "billing.ui.statementTemplate.pdfOnly", "sourceDocumentId");
    set.sourceDocumentId = await withoutTemplateDuplicate({ companyId: params.companyId, invoice, sequence: projectBillingPdfDataOf(invoice as never)?.sequence ?? null, source, actorId: params.actorId, locale: params.locale, ipAddress: params.ipAddress });
    // A new template: its zones start empty.
    if (params.input.zones === undefined) set.zones = [];
  }
  if (params.input.zones !== undefined) {
    // A linked zone keeps its link, not the figure of today.
    set.zones = params.input.zones.map((zone) => ({ ...zone, text: zone.valueKey ? null : zone.text, rowId: null, userPlaced: true }));
  }
  const { row: current, inherited } = await templateOf(params.companyId, invoice);
  if (!current && !set.sourceDocumentId) return fail(409, "billing.ui.statementTemplate.noSource");
  // First change on this situation: it takes its own copy of the template it started from.
  if (inherited && current) {
    if (!set.sourceDocumentId) set.sourceDocumentId = current.sourceDocumentId;
    if (!set.zones) set.zones = current.zones;
  }
  await StatementTemplate.updateOne(
    { companyId: params.companyId, invoiceId: invoice._id },
    { $set: set, $setOnInsert: { companyId: params.companyId, invoiceId: invoice._id, projectId: invoice.projectId, createdBy: new mongoose.Types.ObjectId(params.actorId) } },
    { upsert: true }
  );
  return getStatementTemplate(params);
}

export async function fillStatementTemplate(params: {
  companyId: ObjectIdT;
  tenant: TenantScope;
  access: DocumentAccess;
  invoiceId: string;
  actorId: string;
  locale: TranslationLocale;
  ipAddress?: string | null;
}): Promise<Result<StatementTemplateView>> {
  await ConnectDb();
  const loaded = await loadSituation(params);
  if (!loaded.success) return loaded;
  const invoice = loaded.data;
  const { row, inherited } = await templateOf(params.companyId, invoice);
  const source = await documentOf(params.companyId, row?.sourceDocumentId ?? null);
  if (!row || !source?.current) return fail(409, "billing.ui.statementTemplate.noSource");
  const zones = resolvedZones((row.zones ?? []) as unknown as TenderZone[], await valuesOf(params.companyId, params.tenant, invoice, params.locale)).filter((zone) => zone.text && zone.text.trim());
  if (zones.length === 0) return fail(409, "billing.ui.statementTemplate.noZones");

  const bytes = await readStoredObject(source.current.storageKey, SOURCE_MAX_BYTES);
  const billing = projectBillingPdfDataOf(invoice as never);
  const naming = { sequence: billing?.sequence ?? null, invoiceNumber: invoice.invoiceNumber, templateName: source.name };
  const filledName = filledStatementName(params.locale, naming);
  const filled = await buildPricedFile({
    bytes: new Uint8Array(bytes),
    mimeType: "application/pdf",
    fileName: `${filledName}.pdf`,
    rows: [],
    zones,
  });
  const fileName = `${filledName.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^A-Za-z0-9]+/g, "_").replace(/^_+|_+$/g, "") || "decompte"}.pdf`;
  const storageKey = buildCompanyStorageKey({ companyId: String(params.companyId), area: "documents", fileName });
  await getStorageDriver().putObject({ key: storageKey, body: filled.bytes, contentType: "application/pdf" });
  const sourceCategory = await DocumentModel.findOne({ _id: source._id, companyId: params.companyId }).select("categoryId").lean<{ categoryId?: ObjectIdT | null } | null>();
  const categoryId = sourceCategory?.categoryId ?? (await defaultCategoryId(params.companyId, "project", "administrative"));
  // Client report 24 Dec 2026 P2-11: filling the statement of a situation again adds a version (v2, v3…) to its document.
  // Client report 28 Dec 2026 BUG-10: also when two people fill it at the same moment, and never a second document when
  // the version could not be added.
  const created = await fileGeneratedDocument({
    companyId: params.companyId,
    scope: params.tenant,
    access: params.access,
    originKey: statementOriginKey(invoice._id),
    adoptId: row.filledDocumentId ?? null,
    formerNames: formerStatementNames(naming),
    input: { storageKey, name: filledName, fileName, mimeType: "application/pdf", projectId: String(invoice.projectId), categoryId: categoryId ? String(categoryId) : null, note: null },
    ipAddress: params.ipAddress,
  });
  if (!created.success) {
    await getStorageDriver().deleteObject(storageKey).catch(() => undefined);
    return created;
  }
  await StatementTemplate.updateOne(
    { companyId: params.companyId, invoiceId: invoice._id },
    {
      $set: { filledDocumentId: new mongoose.Types.ObjectId(String(created.data._id)), filledAt: new Date(), updatedBy: new mongoose.Types.ObjectId(params.actorId), ...(inherited ? { sourceDocumentId: row.sourceDocumentId, zones: row.zones } : {}) },
      $setOnInsert: { companyId: params.companyId, invoiceId: invoice._id, projectId: invoice.projectId, createdBy: new mongoose.Types.ObjectId(params.actorId) },
    },
    { upsert: true }
  );
  await recordAuditLog({
    entityType: "invoice",
    entityId: String(invoice._id),
    companyId: String(params.companyId),
    action: "updated",
    fieldName: "statementTemplate",
    newValue: { filledDocumentId: String(created.data._id), zones: zones.length },
    performedBy: params.actorId,
    ipAddress: params.ipAddress ?? null,
  });
  return getStatementTemplate(params);
}
