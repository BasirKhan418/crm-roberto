/**
 * Client spec 21 Dec 2026 §3.3: sends a draft client progress report through the shared send window (À + Cc, the
 * report's PDF attached, send history per recipient), then freezes it. Server-only.
 */
import mongoose from "mongoose";

import { clientReportView, getClientReport, markClientReportSent, type ClientReportResult, type ClientReportView } from "@/db/repository/client-progress-report";
import { markDocumentSend, prepareDocumentSend } from "@/db/repository/document-send";
import { recordAuditLog } from "@/db/repository/audit";
import { formatPercent, renderClientReportPdf } from "@/lib/client-reports/pdf";
import { sendDocumentToRecipients } from "@/lib/email";
import { createI18nKey, translate, type TranslationLocale } from "@/lib/i18n/messages";
import { companyBlock } from "@/lib/pdf/company-block";
import { checkRecipients } from "@/lib/send/recipients";
import { getStorageDriver } from "@/lib/storage/driver";
import { buildCompanyStorageKey } from "@/lib/storage/keys";
import type { SendClientReportInput } from "@/validators/client-report.schema";

type IdLike = string | mongoose.Types.ObjectId;

export async function sendClientReport(params: {
  companyId: IdLike;
  projectId: IdLike;
  reportId: string;
  input: SendClientReportInput;
  actorId: string;
  ipAddress?: string | null;
  locale: TranslationLocale;
  now?: Date;
}): Promise<ClientReportResult<ClientReportView>> {
  const row = await getClientReport(params);
  if (!row) return { success: false, status: 404, message: createI18nKey("clientReports.notFound") };
  if (row.status !== "draft") return { success: false, status: 409, message: createI18nKey("clientReports.alreadySent") };
  const recipients = checkRecipients({ to: params.input.to, cc: params.input.cc });
  if (!recipients.ok) return { success: false, status: 400, message: createI18nKey(recipients.messageKey), field: recipients.field };

  const now = params.now ?? new Date();
  const report = clientReportView(row);
  const { pdf, fileName, project } = await renderClientReportPdf({ companyId: params.companyId, report: { ...report, sentAt: now.toISOString() }, locale: params.locale, now });
  const pdfStorageKey = buildCompanyStorageKey({ companyId: String(params.companyId), area: "documents", fileName });
  await getStorageDriver().putObject({ key: pdfStorageKey, body: pdf, contentType: "application/pdf" });

  const company = await companyBlock(params.companyId);
  const prepared = await prepareDocumentSend({
    companyId: params.companyId,
    docType: "client_report",
    docId: row.projectId,
    docNumber: translate(params.locale, "clientReports.pdf.title", { number: report.number }),
    sentBy: params.actorId,
    subject: params.input.subject,
    recipients: recipients.value,
    attachments: [{ name: fileName, kind: "client_report" }],
  });
  try {
    await sendDocumentToRecipients({
      to: recipients.value.to,
      cc: recipients.value.cc,
      pixelUrls: prepared.pixelUrls,
      subject: params.input.subject,
      companyName: company.name,
      clientName: project.clientName ?? "",
      documentLabel: translate(params.locale, "clientReports.documentLabel"),
      documentNumber: [project.number, project.name].filter(Boolean).join(" — "),
      details: [
        { label: translate(params.locale, "clientReports.pdf.overall"), value: formatPercent(report.globalPercent, params.locale) },
        { label: translate(params.locale, "clientReports.pdf.reportNumber"), value: String(report.number) },
      ],
      messageBody: params.input.message,
      locale: params.locale,
      logoUrl: company.logoUrl,
      companyId: params.companyId,
      replyTo: company.email,
      attachments: [{ filename: fileName, content: pdf, contentType: "application/pdf" }],
    });
  } catch (error) {
    await markDocumentSend(prepared.sendId, "failed").catch(() => undefined);
    await getStorageDriver().deleteObject(pdfStorageKey).catch(() => undefined);
    throw error;
  }
  await markDocumentSend(prepared.sendId, "sent");
  const sent = await markClientReportSent({ companyId: params.companyId, reportId: row._id, actorId: params.actorId, sendId: prepared.sendId, pdfStorageKey, now });
  if (!sent) return { success: false, status: 409, message: createI18nKey("clientReports.alreadySent") };
  await recordAuditLog({
    entityType: "project",
    entityId: String(row.projectId),
    fieldName: "clientReport",
    companyId: String(params.companyId),
    action: "emailed",
    newValue: { to: recipients.value.to, cc: recipients.value.cc, number: report.number, reportId: report._id },
    performedBy: params.actorId,
    ipAddress: params.ipAddress ?? null,
  });
  return { success: true, data: clientReportView(sent) };
}
