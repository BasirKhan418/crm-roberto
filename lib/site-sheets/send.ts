/**
 * Client spec 21 Dec 2026 §3.5: sends the site sheet (no prices) — by hand from the project (« Envoyer au
 * responsable », shared send window) or by the evening-before pass. History per recipient (DocumentSend
 * "site_sheet", docId = the project). Server-only.
 */
import mongoose from "mongoose";

import { markDocumentSend, prepareDocumentSend } from "@/db/repository/document-send";
import { sendDocumentToRecipients } from "@/lib/email";
import { translate, type TranslationLocale } from "@/lib/i18n/messages";
import { companyBlock } from "@/lib/pdf/company-block";
import { checkRecipients } from "@/lib/send/recipients";
import { renderSiteSheetPdf } from "@/lib/site-sheets/data";

type IdLike = string | mongoose.Types.ObjectId;

export type SiteSheetSendResult = { ok: true; sendId: string } | { ok: false; status: number; messageKey: string; field?: string };

export async function sendSiteSheet(params: {
  companyId: IdLike;
  projectId: IdLike;
  to: string;
  cc: string[];
  subject?: string | null;
  message?: string | null;
  actorId: string | null;
  locale: TranslationLocale;
}): Promise<SiteSheetSendResult> {
  const recipients = checkRecipients({ to: params.to, cc: params.cc });
  if (!recipients.ok) return { ok: false, status: 400, messageKey: recipients.messageKey, field: recipients.field };
  const rendered = await renderSiteSheetPdf({ companyId: params.companyId, projectId: params.projectId, locale: params.locale });
  if (!rendered) return { ok: false, status: 404, messageKey: "projects.notFound" };
  const { pdf, fileName, source } = rendered;
  const project = [source.project.number, source.project.name].filter(Boolean).join(" — ");
  const subject = params.subject?.trim() || translate(params.locale, "siteSheet.email.subject", { project });
  const message = params.message?.trim() || translate(params.locale, "siteSheet.email.body", { project, start: source.project.startDay ? `${source.project.startDay.slice(8, 10)}/${source.project.startDay.slice(5, 7)}/${source.project.startDay.slice(0, 4)}` : "—" });
  const company = await companyBlock(params.companyId);
  const prepared = await prepareDocumentSend({
    companyId: params.companyId,
    docType: "site_sheet",
    docId: params.projectId,
    docNumber: source.project.number,
    sentBy: params.actorId,
    subject,
    recipients: recipients.value,
    attachments: [{ name: fileName, kind: "site_sheet" }],
  });
  try {
    await sendDocumentToRecipients({
      to: recipients.value.to,
      cc: recipients.value.cc,
      pixelUrls: prepared.pixelUrls,
      subject,
      companyName: company.name,
      clientName: source.supervisor?.name ?? "",
      documentLabel: translate(params.locale, "siteSheet.documentLabel"),
      documentNumber: project,
      details: [
        ...(source.project.address ? [{ label: translate(params.locale, "siteSheet.pdf.address"), value: source.project.address }] : []),
        ...(source.project.startDay ? [{ label: translate(params.locale, "siteSheet.pdf.start"), value: `${source.project.startDay.slice(8, 10)}/${source.project.startDay.slice(5, 7)}/${source.project.startDay.slice(0, 4)}` }] : []),
      ],
      messageBody: message,
      locale: params.locale,
      logoUrl: company.logoUrl,
      companyId: params.companyId,
      replyTo: company.email,
      pdfNote: translate(params.locale, "siteSheet.email.pdfNote"),
      attachments: [{ filename: fileName, content: pdf, contentType: "application/pdf" }],
    });
  } catch (error) {
    await markDocumentSend(prepared.sendId, "failed").catch(() => undefined);
    throw error;
  }
  await markDocumentSend(prepared.sendId, "sent");
  return { ok: true, sendId: prepared.sendId };
}
