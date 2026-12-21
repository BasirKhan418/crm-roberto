/**
 * Client spec 21 Dec 2026 §4.2: « Remplir le modèle de l'entreprise générale » — the GC's own statement template
 * (uploaded as a project document) filled with free-text zones on a COPY, the same engine as the priced tender
 * (§2.4). One template per situation; the filled copy is filed with the project's documents. Server-only.
 */
import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import DocumentModel from "@/db/models/Document";
import Invoice from "@/db/models/Invoice";
import StatementTemplate from "@/db/models/StatementTemplate";
import { recordAuditLog } from "@/db/repository/audit";
import { createDocument, type DocumentAccess } from "@/db/repository/document";
import { defaultCategoryId } from "@/db/repository/document-category";
import { readStoredObject } from "@/lib/chat/storage";
import { formatCents } from "@/lib/construction/billing-ui";
import { createI18nKey, formatInvoiceDisplayNumber, translate, type TranslationLocale } from "@/lib/i18n/messages";
import { projectBillingPdfDataOf, PROJECT_BILLING_PDF_FIELDS } from "@/lib/pdf/project-billing-pdf";
import { retentionCumulativeOf } from "@/lib/pdf/project-billing-terms";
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
};

type DocumentRow = { _id: ObjectIdT; name: string; projectId?: ObjectIdT | null; current?: { _id: ObjectIdT; storageKey: string; fileName?: string | null; mimeType?: string | null } | null };

export type StatementTemplateView = {
  invoiceId: string;
  projectId: string;
  situation: number | null;
  source: { documentId: string; name: string; fileName: string | null; mimeType: string | null; url: string } | null;
  zones: TenderZone[];
  filled: { documentId: string; name: string; url: string | null; at: string | null } | null;
  /** The situation's figures, ready to copy into a zone (labels translated). */
  values: Array<{ key: string; label: string; value: string }>;
};

async function loadSituation(params: { companyId: ObjectIdT; tenant: TenantScope; invoiceId: string }): Promise<Result<InvoiceRow & Record<string, unknown>>> {
  if (!mongoose.isValidObjectId(params.invoiceId)) return fail(404, "serverMessages.invoiceNotFound");
  const invoice = await Invoice.findOne(scopedFilter(params.tenant, "userId", { _id: params.invoiceId, companyId: params.companyId }))
    .select(`_id companyId invoiceNumber date totalExcludingTax totalVat totalIncludingTax ${PROJECT_BILLING_PDF_FIELDS}`)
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

function situationValues(invoice: InvoiceRow & Record<string, unknown>, cumulative: number, locale: TranslationLocale): StatementTemplateView["values"] {
  const billing = projectBillingPdfDataOf(invoice as never);
  const t = (key: string) => translate(locale, `billing.ui.statementTemplate.values.${key}`);
  const money = (cents: number) => formatCents(locale, cents);
  const retention = Math.max(0, Math.round(invoice.retention?.amount ?? 0));
  const ttc = Math.round(invoice.totalIncludingTax ?? 0);
  const values: StatementTemplateView["values"] = [
    { key: "number", label: t("number"), value: billing?.sequence ? String(billing.sequence) : "" },
    { key: "invoice", label: t("invoice"), value: formatInvoiceDisplayNumber(locale, invoice.invoiceNumber) },
    { key: "date", label: t("date"), value: invoice.date ? new Intl.DateTimeFormat(locale === "fr" ? "fr-FR" : "en-GB", { timeZone: "Europe/Luxembourg" }).format(new Date(invoice.date)) : "" },
    { key: "workThisPeriod", label: t("workThisPeriod"), value: typeof billing?.workBilled === "number" ? money(billing.workBilled) : "" },
    { key: "excl", label: t("excl"), value: money(Math.round(invoice.totalExcludingTax ?? 0)) },
    { key: "vat", label: t("vat"), value: money(Math.round(invoice.totalVat ?? 0)) },
    { key: "incl", label: t("incl"), value: money(ttc) },
    { key: "retention", label: t("retention"), value: retention > 0 ? money(retention) : "" },
    { key: "netToPay", label: t("netToPay"), value: money(ttc - retention) },
    { key: "retentionCumulative", label: t("retentionCumulative"), value: cumulative > 0 ? money(cumulative) : "" },
    { key: "invoicedToDate", label: t("invoicedToDate"), value: billing?.contract ? money(billing.contract.invoicedToDate) : "" },
    { key: "contractTotal", label: t("contractTotal"), value: billing?.contract ? money(billing.contract.total) : "" },
    {
      key: "overallPercent",
      label: t("overallPercent"),
      value: typeof billing?.overallPercent === "number" ? `${new Intl.NumberFormat(locale === "fr" ? "fr-FR" : "en-GB", { maximumFractionDigits: 2 }).format(billing.overallPercent)} %` : "",
    },
  ];
  return values.filter((entry) => entry.value !== "");
}

export async function getStatementTemplate(params: { companyId: ObjectIdT; tenant: TenantScope; invoiceId: string; locale: TranslationLocale }): Promise<Result<StatementTemplateView>> {
  await ConnectDb();
  const loaded = await loadSituation(params);
  if (!loaded.success) return loaded;
  const invoice = loaded.data;
  const row = await StatementTemplate.findOne({ companyId: params.companyId, invoiceId: invoice._id }).lean();
  const [source, filled, cumulative] = await Promise.all([
    documentOf(params.companyId, row?.sourceDocumentId ?? null),
    documentOf(params.companyId, row?.filledDocumentId ?? null),
    retentionCumulativeOf({ companyId: params.companyId, projectId: invoice.projectId!, invoiceId: invoice._id }),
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
      zones: source ? ((row?.zones ?? []) as unknown as TenderZone[]).map((zone) => ({ ...zone, rowId: null, userPlaced: true })) : [],
      filled: filled ? { documentId: String(filled._id), name: filled.name, url: filled.current ? versionUrl(filled._id, filled.current._id) : null, at: row?.filledAt ? new Date(row.filledAt).toISOString() : null } : null,
      values: situationValues(invoice, cumulative, params.locale),
    },
  };
}

export async function saveStatementTemplate(params: { companyId: ObjectIdT; tenant: TenantScope; invoiceId: string; input: StatementTemplateInput; actorId: string; locale: TranslationLocale }): Promise<Result<StatementTemplateView>> {
  await ConnectDb();
  const loaded = await loadSituation(params);
  if (!loaded.success) return loaded;
  const invoice = loaded.data;
  const set: Record<string, unknown> = { updatedBy: new mongoose.Types.ObjectId(params.actorId) };
  if (params.input.sourceDocumentId !== undefined) {
    const source = await documentOf(params.companyId, new mongoose.Types.ObjectId(params.input.sourceDocumentId));
    if (!source?.current || (source.projectId && String(source.projectId) !== String(invoice.projectId))) return fail(400, "billing.validation.invalidId", "sourceDocumentId");
    if (source.current.mimeType !== "application/pdf") return fail(400, "billing.ui.statementTemplate.pdfOnly", "sourceDocumentId");
    set.sourceDocumentId = source._id;
    // A new template: its zones start empty.
    if (params.input.zones === undefined) set.zones = [];
  }
  if (params.input.zones !== undefined) {
    set.zones = params.input.zones.map((zone) => ({ ...zone, rowId: null, userPlaced: true }));
  }
  const existing = await StatementTemplate.exists({ companyId: params.companyId, invoiceId: invoice._id });
  if (!existing && !set.sourceDocumentId) return fail(409, "billing.ui.statementTemplate.noSource");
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
  const row = await StatementTemplate.findOne({ companyId: params.companyId, invoiceId: invoice._id }).lean();
  const source = await documentOf(params.companyId, row?.sourceDocumentId ?? null);
  if (!row || !source?.current) return fail(409, "billing.ui.statementTemplate.noSource");
  const zones = ((row.zones ?? []) as unknown as TenderZone[]).filter((zone) => zone.text && zone.text.trim());
  if (zones.length === 0) return fail(409, "billing.ui.statementTemplate.noZones");

  const bytes = await readStoredObject(source.current.storageKey, SOURCE_MAX_BYTES);
  const billing = projectBillingPdfDataOf(invoice as never);
  const filledName = translate(params.locale, "billing.ui.statementTemplate.filledName", { n: billing?.sequence ?? "", name: source.name });
  const filled = await buildPricedFile({
    bytes: new Uint8Array(bytes),
    mimeType: "application/pdf",
    fileName: `${filledName}.pdf`,
    rows: [],
    zones: zones.map((zone) => ({ ...zone, rowId: null, userPlaced: true })),
  });
  const fileName = `${filledName.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^A-Za-z0-9]+/g, "_").replace(/^_+|_+$/g, "") || "decompte"}.pdf`;
  const storageKey = buildCompanyStorageKey({ companyId: String(params.companyId), area: "documents", fileName });
  await getStorageDriver().putObject({ key: storageKey, body: filled.bytes, contentType: "application/pdf" });
  const sourceCategory = await DocumentModel.findOne({ _id: source._id, companyId: params.companyId }).select("categoryId").lean<{ categoryId?: ObjectIdT | null } | null>();
  const categoryId = sourceCategory?.categoryId ?? (await defaultCategoryId(params.companyId, "project", "administrative"));
  const created = await createDocument({
    companyId: params.companyId,
    scope: params.tenant,
    access: params.access,
    input: { storageKey, name: filledName, fileName, mimeType: "application/pdf", projectId: String(invoice.projectId), categoryId: categoryId ? String(categoryId) : null, note: null },
    ipAddress: params.ipAddress,
  });
  if (!created.success) {
    await getStorageDriver().deleteObject(storageKey).catch(() => undefined);
    return created;
  }
  await StatementTemplate.updateOne(
    { companyId: params.companyId, invoiceId: invoice._id },
    { $set: { filledDocumentId: new mongoose.Types.ObjectId(String(created.data._id)), filledAt: new Date(), updatedBy: new mongoose.Types.ObjectId(params.actorId) } }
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
