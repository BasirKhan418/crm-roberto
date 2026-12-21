/**
 * Client spec 21 Dec 2026 §4.1: « Demander la libération » — e-mails the client (shared send: À + Cc, history per
 * recipient) to ask for the release of the retenue de garantie. It only asks: nothing changes on the invoices until a
 * manager uses « Libérer la retenue ». Server-only.
 */
import mongoose from "mongoose";

import Client from "@/db/models/Client";
import { recordAuditLog } from "@/db/repository/audit";
import { markDocumentSend, prepareDocumentSend } from "@/db/repository/document-send";
import { formatCents } from "@/lib/construction/billing-ui";
import { sendDocumentToRecipients } from "@/lib/email";
import { createI18nKey, translate, type TranslationLocale } from "@/lib/i18n/messages";
import { companyBlock } from "@/lib/pdf/company-block";
import { checkRecipients } from "@/lib/send/recipients";
import type { RetentionReleaseRequestInput } from "@/validators/project-billing.schema";

type IdLike = string | mongoose.Types.ObjectId;

export type RetentionRequestResult = { success: true; data: { sendId: string } } | { success: false; status: number; message: string; field?: string };

export async function sendRetentionReleaseRequest(params: {
  companyId: IdLike;
  project: { _id: IdLike; number?: string | null; name?: string | null; clientId?: IdLike | null };
  withheld: number;
  input: RetentionReleaseRequestInput;
  actorId: string;
  ipAddress?: string | null;
  locale: TranslationLocale;
}): Promise<RetentionRequestResult> {
  if (params.withheld <= 0) return { success: false, status: 409, message: createI18nKey("billing.retention.nothingToRelease") };
  const recipients = checkRecipients({ to: params.input.to, cc: params.input.cc });
  if (!recipients.ok) return { success: false, status: 400, message: createI18nKey(recipients.messageKey), field: recipients.field };

  const client = params.project.clientId
    ? await Client.findOne({ _id: params.project.clientId, companyId: params.companyId }).select({ fullName: 1, companyName: 1 }).lean<{ fullName?: string | null; companyName?: string | null } | null>()
    : null;
  const company = await companyBlock(params.companyId);
  const projectLabel = [params.project.number, params.project.name].filter(Boolean).join(" — ");
  const prepared = await prepareDocumentSend({
    companyId: params.companyId,
    docType: "retention_release",
    docId: params.project._id,
    docNumber: projectLabel || translate(params.locale, "billing.ui.retention.request.documentLabel"),
    sentBy: params.actorId,
    subject: params.input.subject,
    recipients: recipients.value,
    attachments: [],
  });
  try {
    await sendDocumentToRecipients({
      to: recipients.value.to,
      cc: recipients.value.cc,
      pixelUrls: prepared.pixelUrls,
      subject: params.input.subject,
      companyName: company.name,
      clientName: client?.companyName || client?.fullName || "",
      documentLabel: translate(params.locale, "billing.ui.retention.request.documentLabel"),
      documentNumber: projectLabel,
      details: [{ label: translate(params.locale, "billing.ui.retention.request.amountLabel"), value: formatCents(params.locale, params.withheld) }],
      messageBody: params.input.message,
      locale: params.locale,
      logoUrl: company.logoUrl,
      companyId: params.companyId,
      replyTo: company.email,
      attachments: [],
    });
  } catch (error) {
    await markDocumentSend(prepared.sendId, "failed").catch(() => undefined);
    throw error;
  }
  await markDocumentSend(prepared.sendId, "sent");
  await recordAuditLog({
    entityType: "project",
    entityId: String(params.project._id),
    fieldName: "retentionReleaseRequest",
    companyId: String(params.companyId),
    action: "emailed",
    newValue: { to: recipients.value.to, cc: recipients.value.cc, amount: params.withheld },
    performedBy: params.actorId,
    ipAddress: params.ipAddress ?? null,
  });
  return { success: true, data: { sendId: String(prepared.sendId) } };
}
