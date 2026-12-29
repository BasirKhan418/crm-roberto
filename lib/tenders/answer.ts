/**
 * Client spec 21 Dec 2026 §2.4: the answer to a tender — the priced bordereau (a copy of the original with the
 * prices), the cover letter (« lettre d'offre ») and the e-mail to the general contractor (main recipient + copies,
 * one e-mail each, send history), after which the tender is « Répondu ». Server only.
 */
import type { DocumentProps } from "@react-pdf/renderer";
import mongoose from "mongoose";
import React from "react";

import ConnectDb from "@/db/connectDb";
import Client from "@/db/models/Client";
import TenderDocument from "@/db/models/TenderDocument";
import User from "@/db/models/User";
import { markDocumentSend, prepareDocumentSend, wasSent } from "@/db/repository/document-send";
import { recordAuditLog } from "@/db/repository/audit";
import { fail, getTender, sentOfferGuard, tenderValidityDays, type TenderRecord, type TenderResult, type TenderStoredFile } from "@/db/repository/tender";
import { markTenderPricing } from "@/db/repository/tender-response";
import { finalizeCompanyPdf } from "@/db/repository/trial-documents";
import { emitActivityChanged } from "@/lib/activity-events";
import { formatStructuredAddress } from "@/lib/address";
import { sendDocumentToRecipients } from "@/lib/email";
import { translate, type TranslationLocale } from "@/lib/i18n/messages";
import { companyBlock } from "@/lib/pdf/company-block";
import { renderPdfToBuffer } from "@/lib/pdf/pdfkit-sync-deflate";
import { TenderOfferLetterPdf, type OfferLetterPdfData } from "@/lib/pdf/TenderOfferLetterPdf";
import { readStoredObject } from "@/lib/chat/storage";
import { getStorageDriver } from "@/lib/storage/driver";
import { buildCompanyStorageKey } from "@/lib/storage/keys";
import { buildPricedFile, pricedCoverage } from "@/lib/tenders/priced-file";
import { pricedFingerprint } from "@/lib/tenders/priced-fingerprint";
import { computeTenderPricing, formatEuros, type PricingRow } from "@/lib/tenders/pricing";
import { effectiveResponseStatus, TENDER_CLOSED_STATUSES } from "@/lib/tenders/response";
import { buildSentOffer } from "@/lib/tenders/sent-offer";
import { USER_DELETED, type TenderZone } from "@/lib/tenders/zones";
import { zoneUnitScale } from "@/lib/tenders/zones-fill";
import { ensureTenderZones, printedOptionIds } from "@/lib/tenders/zones-backfill";

type IdLike = string | mongoose.Types.ObjectId;
const oid = (value: IdLike) => (typeof value === "string" ? new mongoose.Types.ObjectId(value) : value);
const has = (value: unknown): value is string => typeof value === "string" && value.trim().length > 0;

/** Bigger originals are not loaded for stamping (the upload limit of a tender is lower). */
const ORIGINAL_MAX_BYTES = 60 * 1024 * 1024;
/** All the files of one answer e-mail together (most mail servers refuse more than ~25 MB). */
export const ANSWER_ATTACHMENTS_MAX_BYTES = 20 * 1024 * 1024;

/** Where a row is printed: its stored lines, else (older imports) its first line, in the units of the page. */
function rowBoxes(tender: TenderRecord, row: TenderRecord["rows"][number]): number[][] {
  if (row.sourceRef?.boxes?.length) return row.sourceRef.boxes;
  const { page, bbox } = row.sourceRef ?? {};
  const scale = zoneUnitScale(tender.sourceType);
  return page && bbox && bbox.length >= 4 ? [[page, ...bbox.slice(0, 4).map((value) => value * scale)]] : [];
}

export function pricingRows(tender: TenderRecord): PricingRow[] {
  return tender.rows.map((row) => ({
    rowId: row.rowId,
    kind: row.kind,
    number: row.number,
    description: row.description,
    unit: row.unit,
    quantity: row.quantity,
    unitPriceExcludingTax: row.unitPriceExcludingTax,
    option: row.option,
    variant: row.variant,
    mention: row.mention ?? null,
    hidden: row.hidden,
    hiddenReason: row.hiddenReason ?? null,
    subtotalKind: row.subtotalKind ?? null,
    proposedProduct: row.proposedProduct ?? null,
    addedByUser: row.addedByUser,
    sourceRef: row.sourceRef,
  }));
}

export function tenderPricing(tender: TenderRecord) {
  return computeTenderPricing(pricingRows(tender), (tender.zones ?? []) as TenderZone[], {
    adjustmentPercent: tender.pricing?.adjustmentPercent ?? 0,
    vatRate: tender.pricing?.vatRate ?? 17,
  });
}

async function storeGenerated(companyId: IdLike, fileName: string, bytes: Buffer, mimeType: string): Promise<TenderStoredFile> {
  const storageKey = buildCompanyStorageKey({ companyId: String(companyId), area: "tenders", fileName });
  await getStorageDriver().putObject({ key: storageKey, body: bytes, contentType: mimeType });
  return { storageKey, fileName, mimeType, sizeBytes: bytes.length, generatedAt: new Date() };
}

async function replaceStoredFile(params: { tender: TenderRecord; field: "pricedFile" | "offerLetter"; file: TenderStoredFile }): Promise<void> {
  await TenderDocument.updateOne({ _id: params.tender._id, companyId: params.tender.companyId }, { $set: { [params.field]: params.file } }, { timestamps: false });
  const previous = params.tender[params.field]?.storageKey;
  // Client report 24 Dec 2026 P1-04: a file that was sent is kept as it left (« Envois »).
  if (previous && previous !== params.file.storageKey && !(await wasSent(params.tender.companyId, previous))) await getStorageDriver().deleteObject(previous).catch(() => undefined);
}

/** POST /api/tenders/[id]/priced-file: builds the priced copy of the original and keeps it on the tender. */
export async function generatePricedFile(params: { companyId: IdLike; id: string; actorId: string }): Promise<TenderResult<{ file: TenderStoredFile; written: number; skipped: number; tender: TenderRecord; pricedCount: number; missing: string[] }>> {
  await ConnectDb();
  const loaded = await getTender({ companyId: params.companyId, id: params.id });
  if (!loaded) return fail(404, "tenders.notFound");
  if (loaded.status !== "review" && loaded.status !== "validated") return fail(409, "tenderResponse.answer.notReady");
  const bytes = new Uint8Array(await readStoredObject(loaded.original.storageKey, ORIGINAL_MAX_BYTES));
  // Client list 23 Dec 2026 §1: every article gets a place, and the result says what is really in the file.
  const tender = await ensureTenderZones(loaded, bytes);
  const rows = pricingRows(tender);
  const printedRowIds = await printedOptionIds(tender);
  if (pricedCoverage({ rows, printedRowIds }, new Set()).pricedCount === 0 && !rows.some((row) => row.kind === "item" && !row.hidden && row.mention)) return fail(409, "tenderResponse.answer.noPrices");
  let priced;
  try {
    priced = await buildPricedFile({
      bytes,
      mimeType: tender.original.mimeType,
      fileName: tender.original.fileName,
      rows,
      zones: (tender.zones ?? []) as TenderZone[],
      settings: { adjustmentPercent: tender.pricing?.adjustmentPercent ?? 0, vatRate: tender.pricing?.vatRate ?? 17 },
      columnMap: tender.extraction?.columnMap ?? null,
      printedRowIds,
      strikeBoxes: new Map(tender.rows.filter((row) => row.hidden && row.hiddenReason === USER_DELETED && !row.addedByUser).map((row) => [row.rowId, rowBoxes(tender, row)])),
    });
  } catch (error) {
    if ((error as Error)?.message === "unsupported_priced_format") return fail(400, "tenderResponse.answer.unsupportedFormat");
    throw error;
  }
  const coverage = pricedCoverage({ rows, printedRowIds }, priced.writtenRowIds);
  // An empty copy is never stored nor announced as ready; the previous file stays.
  if (priced.written === 0 || (coverage.pricedCount > 0 && coverage.missing.length === coverage.pricedCount)) return fail(409, "tenderResponse.answer.nothingWritten");
  const missing = coverage.missing.map((row) => row.number || (row.description ?? "").slice(0, 40));
  const file = { ...(await storeGenerated(params.companyId, priced.fileName, priced.bytes, priced.mimeType)), fingerprint: pricedFingerprint(tender) };
  await replaceStoredFile({ tender, field: "pricedFile", file });
  await markTenderPricing({ companyId: params.companyId, tenderId: tender._id, actorId: params.actorId });
  emitActivityChanged({ userId: params.actorId, type: "updated" });
  return { success: true, data: { file, written: priced.written, skipped: priced.skipped, pricedCount: coverage.pricedCount, missing, tender: { ...tender, pricedFile: file } } };
}

function letterDate(value: Date, locale: TranslationLocale): string {
  return new Intl.DateTimeFormat(locale === "fr" ? "fr-FR" : "en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "Europe/Luxembourg" }).format(value);
}

/** The cover letter's data (pure apart from the inputs): totals in « 1 234,56 € ». */
/**
 * The « Destinataire » block: the client, else the tender's contact person, else the sender's address (a tender
 * imported without a client still names who gets the offer); empty when nothing is known (the PDF hides it).
 */
function letterRecipient(
  label: string,
  client: { name: string; rows: string[] } | null | undefined,
  info: { contact?: { name?: string | null; email?: string | null } | null; senderEmail?: string | null; senderName?: string | null } | null | undefined,
  attention: (name: string) => string
): { label: string; name: string; rows: string[] } {
  const contactName = info?.contact?.name?.trim() || info?.senderName?.trim() || "";
  const contactEmail = info?.contact?.email?.trim() || "";
  const sender = info?.senderEmail?.trim() || "";
  if (client?.name) return { label, name: client.name, rows: [...client.rows, ...(contactName ? [attention(contactName)] : [])] };
  if (contactName) return { label, name: contactName, rows: [contactEmail || sender].filter(Boolean) };
  if (contactEmail || sender) return { label, name: contactEmail || sender, rows: [] };
  return { label, name: "", rows: [] };
}

export function offerLetterData(params: {
  tender: TenderRecord;
  company: { name: string; rows: string[]; logoUrl: string | null; city: string | null };
  client: { name: string; rows: string[] } | null;
  /** Name and position of the person who makes the letter, used when no signatory was chosen on the tender. */
  signatory?: string | null;
  signatoryTitle?: string | null;
  locale: TranslationLocale;
  now: Date;
}): OfferLetterPdfData {
  const { tender, locale } = params;
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `tenderResponse.letter.${key}`, vars);
  const pricing = tenderPricing(tender);
  const info = tender.response ?? null;
  const date = letterDate(params.now, locale);
  const adjustment = pricing.adjustmentPercent;
  const percent = (value: number) => `${String(Math.abs(value)).replace(".", ",")} %`;
  const totals: OfferLetterPdfData["totals"] = [{ label: t("totalBeforeAdjustment"), value: formatEuros(pricing.totalExclTax) }];
  if (adjustment !== 0) {
    totals.push({ label: adjustment < 0 ? t("discount", { percent: percent(adjustment) }) : t("markUp", { percent: percent(adjustment) }), value: formatEuros(pricing.adjustmentCents) });
    totals.push({ label: t("totalExclTax"), value: formatEuros(pricing.offerExclTax), strong: true });
  } else totals[0] = { ...totals[0], label: t("totalExclTax"), strong: true };
  totals.push({ label: t("vat", { rate: String(pricing.vatRate).replace(".", ",") }), value: formatEuros(pricing.vatCents) });
  totals.push({ label: t("totalInclTax"), value: formatEuros(pricing.offerInclTax), strong: true });
  const facts = [
    has(info?.projectReference) ? { label: t("projectReference"), value: info!.projectReference! } : null,
    has(info?.lot) ? { label: t("lot"), value: info!.lot! } : null,
    has(info?.siteLocation) ? { label: t("siteLocation"), value: info!.siteLocation! } : null,
    info?.submissionDeadline ? { label: t("deadline"), value: letterDate(new Date(info.submissionDeadline), locale) } : null,
  ].filter((fact): fact is { label: string; value: string } => fact !== null);
  const options = pricing.optionsExclTax > 0 ? [t("options", { amount: formatEuros(pricing.optionsExclTax) })] : [];
  return {
    title: t("title"),
    company: { name: params.company.name, rows: params.company.rows, logoUrl: params.company.logoUrl },
    recipient: letterRecipient(t("recipient"), params.client, info, (name) => t("attention", { name })),
    placeAndDate: params.company.city ? t("placeAndDate", { city: params.company.city, date }) : date,
    facts,
    subject: t("subject", { title: tender.title }),
    paragraphs: [t("greeting"), t("body")],
    totals,
    // After the amounts table: « Notre offre s'élève à : » must be followed by the table (browser re-test 22 Dec).
    afterTotals: options,
    conditions: [
      { label: t("validity"), value: t("validityDays", { days: tenderValidityDays(tender.pricing, tender.documentInfo) ?? 90 }) },
      ...(has(tender.pricing?.leadTime) ? [{ label: t("leadTime"), value: tender.pricing!.leadTime!.trim() }] : []),
    ],
    reservations: has(tender.pricing?.reservations) ? { title: t("reservations"), text: tender.pricing!.reservations!.trim() } : null,
    closing: t("closing"),
    signature: params.company.name,
    // Client report 24 Dec 2026 P3-02: who signs, and the place for the signature.
    // Client report 28 Dec 2026: the signatory chosen on the tender, with the position; else who makes the letter.
    signatory: tender.pricing?.signatoryName?.trim() || params.signatory?.trim() || null,
    signatoryTitle: (tender.pricing?.signatoryName?.trim() ? tender.pricing.signatoryTitle : params.signatoryTitle)?.trim() || null,
    signatureLabel: t("signatureLabel"),
    footer: [params.company.name, ...params.company.rows].join(" · "),
  };
}

async function clientBlock(tender: TenderRecord) {
  if (!tender.clientId) return null;
  const client = await Client.findOne({ _id: tender.clientId, companyId: tender.companyId })
    .select("companyName fullName email phone addressDetails address")
    .lean<{ companyName?: string; fullName?: string; email?: string; addressDetails?: Record<string, string>; address?: string } | null>();
  if (!client) return null;
  const address = formatStructuredAddress(client.addressDetails as never) ?? client.address ?? null;
  return { name: client.companyName || client.fullName || "", rows: [address].filter(has), email: client.email ?? null };
}

/** POST /api/tenders/[id]/offer-letter: renders the cover letter PDF and keeps it on the tender. */
export async function generateOfferLetter(params: { companyId: IdLike; id: string; actorId: string; locale?: TranslationLocale; now?: Date }): Promise<TenderResult<{ file: TenderStoredFile; tender: TenderRecord }>> {
  await ConnectDb();
  const tender = await getTender({ companyId: params.companyId, id: params.id });
  if (!tender) return fail(404, "tenders.notFound");
  const now = params.now ?? new Date();
  const locale = params.locale ?? "fr";
  const company = await companyBlock(params.companyId);
  const client = await clientBlock(tender);
  const maker = await User.findOne({ _id: oid(params.actorId) }).select("name jobTitle").lean<{ name?: string; jobTitle?: string | null } | null>();
  const element = (logoUrl: string | null) =>
    React.createElement(TenderOfferLetterPdf, { data: offerLetterData({ tender, company: { ...company, logoUrl }, client, signatory: maker?.name ?? null, signatoryTitle: maker?.jobTitle ?? null, locale, now }) }) as unknown as React.ReactElement<DocumentProps>;
  const finalize = (pdf: Buffer) => finalizeCompanyPdf({ companyId: params.companyId, documentKey: `tenderOffer:${String(tender._id)}`, createdAt: now, pdf });
  let pdf: Buffer;
  try {
    pdf = await finalize(await renderPdfToBuffer(element(company.logoUrl)));
  } catch (error) {
    if ((error as { name?: string } | null)?.name === "TrialLimitError" || !company.logoUrl) throw error;
    pdf = await finalize(await renderPdfToBuffer(element(null)));
  }
  const name = translate(locale, "tenderResponse.letter.fileName", { title: tender.title.replace(/[\\/:*?"<>|]/g, "-").slice(0, 80) });
  const file = await storeGenerated(params.companyId, `${name}.pdf`, pdf, "application/pdf");
  await replaceStoredFile({ tender, field: "offerLetter", file });
  emitActivityChanged({ userId: params.actorId, type: "updated" });
  return { success: true, data: { file, tender: { ...tender, offerLetter: file } } };
}

export type AnswerAttachmentChoice = { pricedFile: boolean; offerLetter: boolean; attachmentIds: string[]; companyDocumentIds: string[] };

export type CompanyDocumentLoader = (params: { companyId: IdLike; ids: string[] }) => Promise<Array<{ fileName: string; mimeType: string; storageKey: string }>>;

/**
 * POST /api/tenders/[id]/answer: sends the answer (À + Cc, one e-mail each, with the files chosen) and moves the
 * tender to « Répondu ». The files are read from storage; the e-mails go out before the status changes, so a
 * failed send leaves the tender as it was.
 */
export async function sendTenderAnswer(params: {
  companyId: IdLike;
  id: string;
  actorId: string;
  to: string;
  cc: string[];
  subject: string;
  message: string;
  attachments: AnswerAttachmentChoice;
  loadCompanyDocuments?: CompanyDocumentLoader;
  locale?: TranslationLocale;
  ipAddress?: string | null;
  now?: Date;
}): Promise<TenderResult<{ tender: TenderRecord; sendId: string }>> {
  await ConnectDb();
  const companyId = oid(params.companyId);
  let tender = await getTender({ companyId, id: params.id });
  if (!tender) return fail(404, "tenders.notFound");
  const status = effectiveResponseStatus(tender);
  if (TENDER_CLOSED_STATUSES.includes(status)) return fail(409, "tenderResponse.validation.closed", "status");

  const files: Array<{ fileName: string; mimeType: string; storageKey: string; kind: string }> = [];
  if (params.attachments.pricedFile) {
    // Client report 24 Dec 2026 P1-04: always made from what the screen shows now, never the last file generated.
    const priced = await generatePricedFile({ companyId, id: params.id, actorId: params.actorId });
    if (!priced.success) return { ...priced, field: "attachments" };
    tender = priced.data.tender;
    files.push({ ...priced.data.file, kind: "priced_bordereau" });
  }
  if (params.attachments.offerLetter) {
    const letter = await generateOfferLetter({ companyId, id: params.id, actorId: params.actorId, locale: params.locale, now: params.now });
    if (!letter.success) return { ...letter, field: "attachments" };
    tender = letter.data.tender;
    files.push({ ...letter.data.file, kind: "offer_letter" });
  }
  for (const attachmentId of params.attachments.attachmentIds) {
    const attachment = tender.response?.attachments?.find((item) => item.attachmentId === attachmentId);
    if (!attachment) return fail(400, "tenderResponse.answer.attachmentMissing", "attachments");
    files.push({ fileName: attachment.fileName, mimeType: attachment.mimeType, storageKey: attachment.storageKey, kind: attachment.kind ?? "attachment" });
  }
  if (params.attachments.companyDocumentIds.length) {
    const documents = params.loadCompanyDocuments ? await params.loadCompanyDocuments({ companyId, ids: params.attachments.companyDocumentIds }) : [];
    if (documents.length !== params.attachments.companyDocumentIds.length) return fail(400, "tenderResponse.answer.attachmentMissing", "attachments");
    files.push(...documents.map((document) => ({ ...document, kind: "company_document" })));
  }
  if (files.length === 0) return fail(400, "tenderResponse.answer.noAttachment", "attachments");

  const buffers: Array<{ filename: string; content: Buffer; contentType: string }> = [];
  let total = 0;
  for (const file of files) {
    const content = await readStoredObject(file.storageKey, ANSWER_ATTACHMENTS_MAX_BYTES).catch(() => null);
    if (!content) return fail(400, "tenderResponse.answer.attachmentMissing", "attachments");
    total += content.length;
    if (total > ANSWER_ATTACHMENTS_MAX_BYTES) return fail(400, "tenderResponse.answer.tooLarge", "attachments");
    buffers.push({ filename: file.fileName, content, contentType: file.mimeType });
  }

  const company = await companyBlock(companyId);
  const client = await clientBlock(tender);
  const locale = params.locale ?? "fr";
  const pricing = tenderPricing(tender);
  const prepared = await prepareDocumentSend({
    companyId,
    docType: "tender_response",
    docId: tender._id,
    sentBy: params.actorId,
    subject: params.subject,
    recipients: { to: params.to, cc: params.cc },
    // The files made for this answer are kept as sent; attachments and company documents keep their own storage.
    attachments: files.map((file) => ({ name: file.fileName, kind: file.kind, ...(file.kind === "priced_bordereau" || file.kind === "offer_letter" ? { storageKey: file.storageKey, mimeType: file.mimeType } : {}) })),
  });
  try {
    await sendDocumentToRecipients({
      to: params.to,
      cc: params.cc,
      pixelUrls: prepared.pixelUrls,
      subject: params.subject,
      companyName: company.name,
      clientName: client?.name || tender.response?.contact?.name || "",
      documentLabel: translate(locale, "tenderResponse.answer.documentLabel"),
      documentNumber: tender.response?.projectReference || tender.title,
      details: [
        { label: translate(locale, "tenderResponse.letter.totalExclTax"), value: formatEuros(pricing.offerExclTax) },
        ...(tender.response?.lot ? [{ label: translate(locale, "tenderResponse.letter.lot"), value: tender.response.lot }] : []),
      ],
      messageBody: params.message,
      locale,
      logoUrl: company.logoUrl,
      companyId,
      replyTo: company.email,
      attachments: buffers,
    });
  } catch (error) {
    await markDocumentSend(prepared.sendId, "failed").catch(() => undefined);
    throw error;
  }
  await markDocumentSend(prepared.sendId, "sent");

  const now = params.now ?? new Date();
  const set: Record<string, unknown> = { answerSendId: new mongoose.Types.ObjectId(prepared.sendId), answeredAt: tender.answeredAt ?? now,
    // Client report 24 Dec 2026 P1-05: the prices as sent; the next change asks again.
    sentOffer: buildSentOffer(pricingRows(tender), pricing, now, prepared.sendId),
    sentOfferUnlockedAt: null,
  };
  const update: Record<string, unknown> = { $set: set };
  if (status !== "answered") {
    set.responseStatus = "answered";
    update.$push = { responseHistory: { status: "answered", at: now, by: oid(params.actorId) } };
  }
  const updated = await TenderDocument.findOneAndUpdate({ _id: tender._id, companyId, deletedAt: null }, update, { returnDocument: "after", timestamps: false })
    .select("-rowsOriginal")
    .lean<TenderRecord | null>();
  await recordAuditLog({
    entityType: "tender",
    entityId: String(tender._id),
    companyId: String(companyId),
    action: "emailed",
    performedBy: params.actorId,
    newValue: { to: params.to, cc: params.cc, files: files.map((file) => file.kind), responseStatus: "answered" },
    ipAddress: params.ipAddress,
  });
  emitActivityChanged({ userId: params.actorId, type: "updated" });
  return { success: true, data: { tender: updated ?? tender, sendId: prepared.sendId } };
}

/** PUT /api/tenders/[id]/zones: the whole zone list of the tender (moved, resized, added, removed by the user). */
export async function saveTenderZones(params: { companyId: IdLike; id: string; actorId: string; zones: TenderZone[] }): Promise<TenderResult<TenderRecord>> {
  await ConnectDb();
  const tender = await getTender({ companyId: params.companyId, id: params.id });
  if (!tender) return fail(404, "tenders.notFound");
  const rowIds = new Set(tender.rows.map((row) => row.rowId));
  const zones = params.zones.map((zone) => ({ ...zone, rowId: zone.rowId && rowIds.has(zone.rowId) ? zone.rowId : null }));
  const updated = await TenderDocument.findOneAndUpdate({ _id: tender._id, companyId: tender.companyId, deletedAt: null }, { $set: { zones } }, { returnDocument: "after", timestamps: false })
    .select("-rowsOriginal")
    .lean<TenderRecord | null>();
  if (!updated) return fail(404, "tenders.notFound");
  await markTenderPricing({ companyId: params.companyId, tenderId: tender._id, actorId: params.actorId });
  emitActivityChanged({ userId: params.actorId, type: "updated" });
  return { success: true, data: updated };
}

/** PUT /api/tenders/[id]/pricing: global percentage, VAT, validity, lead time and reservations of the answer. */
export async function saveTenderPricingSettings(params: {
  companyId: IdLike;
  id: string;
  actorId: string;
  input: { adjustmentPercent?: number; vatRate?: number; validityDays?: number; leadTime?: string | null; reservations?: string | null; signatoryName?: string | null; signatoryTitle?: string | null };
  confirmSentChange?: boolean;
}): Promise<TenderResult<TenderRecord>> {
  await ConnectDb();
  const tender = await getTender({ companyId: params.companyId, id: params.id });
  if (!tender) return fail(404, "tenders.notFound");
  const adjusted = params.input.adjustmentPercent !== undefined && params.input.adjustmentPercent !== (tender.pricing?.adjustmentPercent ?? 0);
  const locked = await sentOfferGuard({ tender, changes: adjusted, confirmed: Boolean(params.confirmSentChange), userId: params.actorId });
  if (locked) return locked;
  const set: Record<string, unknown> = { "pricing.updatedAt": new Date() };
  for (const key of ["adjustmentPercent", "vatRate", "validityDays", "leadTime", "reservations", "signatoryName", "signatoryTitle"] as const) {
    if (params.input[key] !== undefined) set[`pricing.${key}`] = params.input[key];
  }
  const updated = await TenderDocument.findOneAndUpdate({ _id: tender._id, companyId: tender.companyId, deletedAt: null }, { $set: set }, { returnDocument: "after", timestamps: false, runValidators: true })
    .select("-rowsOriginal")
    .lean<TenderRecord | null>();
  if (!updated) return fail(404, "tenders.notFound");
  await markTenderPricing({ companyId: params.companyId, tenderId: tender._id, actorId: params.actorId });
  emitActivityChanged({ userId: params.actorId, type: "updated" });
  return { success: true, data: updated };
}
