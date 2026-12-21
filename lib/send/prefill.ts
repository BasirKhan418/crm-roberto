/**
 * Client spec 21 Dec 2026 §1.3 (G3) — pre-fill of the send window (server only).
 * Candidates, in priority order: the document's client, the "Facturer à" contact, the sender + other recipients
 * typed at the tender import, the contacts linked to the project; for a resend / reminder the last send comes first.
 * The main recipient (À) is the first candidate; the tender's other recipients and the last send's copies are put
 * in Cc. Every other candidate stays a one-click suggestion.
 */
import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import Amendment from "@/db/models/Amendment";
import Client from "@/db/models/Client";
import Invoice from "@/db/models/Invoice";
import Project from "@/db/models/Project";
import PurchaseOrder from "@/db/models/PurchaseOrder";
import Quote from "@/db/models/Quote";
import Supplier from "@/db/models/Supplier";
import TenderDocument from "@/db/models/TenderDocument";
import User from "@/db/models/User";
import { lastSendRecipients } from "@/db/repository/document-send";
import { prefillFrom, type RecipientSource, type RecipientSuggestion, type SendDocType, type SendRecipients } from "@/lib/send/recipients";

type IdLike = string | mongoose.Types.ObjectId;
type ClientRow = { _id: mongoose.Types.ObjectId; fullName?: string | null; companyName?: string | null; email?: string | null; billingEmail?: string | null };
type TenderResponseRow = {
  response?: {
    senderEmail?: string | null;
    ccEmails?: string[] | null;
    contact?: { name?: string | null; email?: string | null } | null;
  } | null;
};

const oid = (value: IdLike | null | undefined) => (value && mongoose.isValidObjectId(String(value)) ? new mongoose.Types.ObjectId(String(value)) : null);

async function clientCandidates(companyId: mongoose.Types.ObjectId, clientId: IdLike | null | undefined, source: RecipientSource): Promise<RecipientSuggestion[]> {
  const id = oid(clientId);
  if (!id) return [];
  const client = await Client.findOne({ _id: id, companyId }).select({ fullName: 1, companyName: 1, email: 1, billingEmail: 1 }).lean<ClientRow | null>();
  if (!client) return [];
  const name = client.companyName || client.fullName || null;
  // The billing address first for the "bill to" party; the main e-mail first for the client.
  const emails = source === "billTo" ? [client.billingEmail, client.email] : [client.email, client.billingEmail];
  return emails.filter((email): email is string => Boolean(email)).map((email) => ({ email, name, source }));
}

async function tenderCandidates(companyId: mongoose.Types.ObjectId, tenderId: IdLike | null | undefined): Promise<RecipientSuggestion[]> {
  const id = oid(tenderId);
  if (!id) return [];
  const tender = await TenderDocument.findOne({ _id: id, companyId }).select({ response: 1 }).lean<TenderResponseRow | null>();
  const response = tender?.response;
  if (!response) return [];
  return [
    ...(response.senderEmail ? [{ email: response.senderEmail, source: "tenderSender" as const }] : []),
    ...(response.ccEmails ?? []).map((email) => ({ email, source: "tenderCc" as const })),
    ...(response.contact?.email ? [{ email: response.contact.email, name: response.contact.name ?? null, source: "tenderContact" as const }] : []),
  ];
}

async function projectCandidates(companyId: mongoose.Types.ObjectId, projectId: IdLike | null | undefined): Promise<{ candidates: RecipientSuggestion[]; tenderId: mongoose.Types.ObjectId | null; clientId: mongoose.Types.ObjectId | null; billToClientId: mongoose.Types.ObjectId | null }> {
  const id = oid(projectId);
  if (!id) return { candidates: [], tenderId: null, clientId: null, billToClientId: null };
  const project = await Project.findOne({ _id: id, companyId })
    .select({ clientId: 1, billToClientId: 1, architectClientId: 1, tenderDocumentId: 1 })
    .lean<{ clientId?: mongoose.Types.ObjectId; billToClientId?: mongoose.Types.ObjectId | null; architectClientId?: mongoose.Types.ObjectId | null; tenderDocumentId?: mongoose.Types.ObjectId | null } | null>();
  if (!project) return { candidates: [], tenderId: null, clientId: null, billToClientId: null };
  const candidates = [
    ...(await clientCandidates(companyId, project.clientId, "project")),
    ...(await clientCandidates(companyId, project.billToClientId, "project")),
    ...(await clientCandidates(companyId, project.architectClientId, "project")),
  ];
  return { candidates, tenderId: project.tenderDocumentId ?? null, clientId: project.clientId ?? null, billToClientId: project.billToClientId ?? null };
}

async function supervisorCandidate(companyId: mongoose.Types.ObjectId, projectId: IdLike | null | undefined): Promise<RecipientSuggestion[]> {
  const id = oid(projectId);
  if (!id) return [];
  const project = await Project.findOne({ _id: id, companyId }).select({ supervisorId: 1 }).lean<{ supervisorId?: mongoose.Types.ObjectId | null } | null>();
  if (!project?.supervisorId) return [];
  const user = await User.findById(project.supervisorId).select({ name: 1, email: 1 }).lean<{ name?: string | null; email?: string | null } | null>();
  return user?.email ? [{ email: user.email, name: user.name ?? null, source: "supervisor" }] : [];
}

function lastSendCandidates(last: SendRecipients | null): RecipientSuggestion[] {
  if (!last) return [];
  return [{ email: last.to, source: "lastSend" as const }, ...last.cc.map((email) => ({ email, source: "lastSend" as const }))];
}

export type SendPrefill = SendRecipients & { suggestions: RecipientSuggestion[] };

/** The pre-filled recipients of one document (empty lists when the document is unknown). */
export async function prefillRecipientsFor(companyIdLike: IdLike, docType: SendDocType, docId: IdLike): Promise<SendPrefill> {
  await ConnectDb();
  const companyId = new mongoose.Types.ObjectId(String(companyIdLike));
  const id = oid(docId);
  const empty: SendPrefill = { to: "", cc: [], suggestions: [] };
  if (!id) return empty;
  const historyTypes: SendDocType[] = docType === "reminder" ? ["invoice", "reminder"] : [docType];
  const last = await lastSendRecipients(companyId, historyTypes, id);
  const ccSources: RecipientSource[] = ["tenderCc", "lastSend"];
  const lastTo = last?.to ?? null;

  if (docType === "quote") {
    const quote = await Quote.findOne({ _id: id, companyId })
      .select({ clientId: 1, billToClientId: 1, projectId: 1, tenderDocumentId: 1, "clientSnapshot.email": 1 })
      .lean<{ clientId?: mongoose.Types.ObjectId; billToClientId?: mongoose.Types.ObjectId | null; projectId?: mongoose.Types.ObjectId | null; tenderDocumentId?: mongoose.Types.ObjectId | null; clientSnapshot?: { email?: string | null } } | null>();
    if (!quote) return empty;
    const project = await projectCandidates(companyId, quote.projectId);
    const tender = await tenderCandidates(companyId, quote.tenderDocumentId ?? project.tenderId);
    // A quote from a tender answers the general contractor: the sender of the bill of quantities signs.
    const candidates = [
      ...lastSendCandidates(last),
      ...tender.filter((entry) => entry.source === "tenderSender"),
      ...(await clientCandidates(companyId, quote.clientId, "client")),
      ...(quote.clientSnapshot?.email ? [{ email: quote.clientSnapshot.email, source: "client" as const }] : []),
      ...(await clientCandidates(companyId, quote.billToClientId, "billTo")),
      ...tender.filter((entry) => entry.source !== "tenderSender"),
      ...project.candidates,
    ];
    return prefillFrom(candidates, { to: lastTo, ccSources });
  }

  if (docType === "invoice" || docType === "reminder" || docType === "decompte" || docType === "retention_release") {
    const invoice =
      docType === "retention_release"
        ? null
        : await Invoice.findOne({ _id: id, companyId })
            .select({ clientId: 1, projectId: 1, "clientSnapshot.email": 1, sendHistory: 1 })
            .lean<{ clientId?: mongoose.Types.ObjectId; projectId?: mongoose.Types.ObjectId | null; clientSnapshot?: { email?: string | null }; sendHistory?: Array<{ to?: string[]; cc?: string[] }> } | null>();
    const projectId = invoice?.projectId ?? (docType === "retention_release" ? id : null);
    const project = await projectCandidates(companyId, projectId);
    // Invoices sent before the shared window: their own history.
    const legacy = invoice?.sendHistory?.length ? invoice.sendHistory[invoice.sendHistory.length - 1] : null;
    const legacyLast: SendRecipients | null = !last && legacy?.to?.[0] ? { to: legacy.to[0], cc: [...legacy.to.slice(1), ...(legacy.cc ?? [])] } : null;
    const candidates = [
      ...lastSendCandidates(last ?? legacyLast),
      ...(await clientCandidates(companyId, project.billToClientId, "billTo")),
      ...(await clientCandidates(companyId, invoice?.clientId ?? project.clientId, "client")),
      ...(invoice?.clientSnapshot?.email ? [{ email: invoice.clientSnapshot.email, source: "client" as const }] : []),
      ...(await tenderCandidates(companyId, project.tenderId)),
      ...project.candidates,
    ];
    return prefillFrom(candidates, { to: (last ?? legacyLast)?.to ?? null, ccSources: ["lastSend"] });
  }

  if (docType === "amendment") {
    const amendment = await Amendment.findOne({ _id: id, companyId }).select({ projectId: 1 }).lean<{ projectId?: mongoose.Types.ObjectId } | null>();
    if (!amendment) return empty;
    const project = await projectCandidates(companyId, amendment.projectId);
    const tender = await tenderCandidates(companyId, project.tenderId);
    const candidates = [
      ...lastSendCandidates(last),
      ...tender.filter((entry) => entry.source === "tenderSender"),
      ...(await clientCandidates(companyId, project.clientId, "client")),
      ...(await clientCandidates(companyId, project.billToClientId, "billTo")),
      ...tender.filter((entry) => entry.source !== "tenderSender"),
      ...project.candidates,
    ];
    return prefillFrom(candidates, { to: lastTo, ccSources });
  }

  if (docType === "purchase_order") {
    const order = await PurchaseOrder.findOne({ _id: id, companyId }).select({ supplierId: 1, sentTo: 1 }).lean<{ supplierId?: mongoose.Types.ObjectId; sentTo?: string[] } | null>();
    if (!order) return empty;
    const supplier = order.supplierId
      ? await Supplier.findOne({ _id: order.supplierId, companyId }).select({ fullName: 1, email: 1 }).lean<{ fullName?: string | null; email?: string | null } | null>()
      : null;
    const legacyLast: SendRecipients | null = !last && order.sentTo?.[0] ? { to: order.sentTo[0], cc: order.sentTo.slice(1) } : null;
    const candidates = [
      ...lastSendCandidates(last ?? legacyLast),
      ...(supplier?.email ? [{ email: supplier.email, name: supplier.fullName ?? null, source: "supplier" as const }] : []),
    ];
    return prefillFrom(candidates, { to: (last ?? legacyLast)?.to ?? null, ccSources: ["lastSend"] });
  }

  if (docType === "tender_response") {
    const tender = await TenderDocument.findOne({ _id: id, companyId }).select({ clientId: 1, projectId: 1 }).lean<{ clientId?: mongoose.Types.ObjectId | null; projectId?: mongoose.Types.ObjectId | null } | null>();
    if (!tender) return empty;
    const project = await projectCandidates(companyId, tender.projectId);
    const candidates = [
      ...lastSendCandidates(last),
      ...(await tenderCandidates(companyId, id)),
      ...(await clientCandidates(companyId, tender.clientId, "client")),
      ...project.candidates,
    ];
    return prefillFrom(candidates, { to: lastTo, ccSources });
  }

  if (docType === "client_report" || docType === "site_sheet") {
    // `docId` is the project for these two (one window per project).
    const project = await projectCandidates(companyId, id);
    const candidates =
      docType === "site_sheet"
        ? [...lastSendCandidates(last), ...(await supervisorCandidate(companyId, id))]
        : [
            ...lastSendCandidates(last),
            ...(await clientCandidates(companyId, project.clientId, "client")),
            ...(await clientCandidates(companyId, project.billToClientId, "billTo")),
            ...(await tenderCandidates(companyId, project.tenderId)),
            ...project.candidates,
          ];
    return prefillFrom(candidates, { to: lastTo, ccSources });
  }

  return prefillFrom(lastSendCandidates(last), { to: lastTo, ccSources });
}
