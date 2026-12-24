import { NextRequest, NextResponse } from "next/server";

import { recordMainRecipientOpen } from "@/db/repository/document-send";
import ConnectDb from "@/db/connectDb";
import CompanyProfile from "@/db/models/CompanyProfile";
import { resolveCompanyOwnerUserId } from "@/db/repository/company-owner";
import { resolveQuoteTenantScope } from "@/db/repository/quote";
import { scopedFilter } from "@/lib/tenant";
import { vehicleLabel } from "@/lib/vehicles/format";
import Quote from "@/db/models/Quote";
import QuoteSignature from "@/db/models/QuoteSignature";
import { createActivityLog } from '@/db/repository/activity';
import User from "@/db/models/User";
import { sendQuoteRejectionNotification, sendSignedQuoteCopy } from "@/lib/email";
import { computeQuotePdfLines } from "@/lib/pdf/quote-pdf-data";
import { renderQuotePdf } from "@/lib/pdf/render-quote";
import { buildQuoteConversation } from '@/lib/quote-conversation';
import { isTokenExpired } from "@/lib/tokens";
import { createI18nKey } from "@/lib/i18n/messages";
import { loadClientTerm, withCompanyTerms } from "@/lib/terminology-server";
import { promoteProspectOnAcceptance } from "@/db/repository/contact";
import { advanceLinkedProjectOnAcceptance } from "@/db/repository/work-item";

interface RouteParams {
  params: Promise<{ token: string }>;
}

function getClientIp(request: NextRequest): string {
  const forwardedFor = request.headers.get("x-forwarded-for");
  if (forwardedFor) {
    return forwardedFor.split(",")[0]?.trim() || "unknown";
  }

  const realIp = request.headers.get("x-real-ip");
  return realIp?.trim() || "unknown";
}

async function findQuoteByToken(token: string) {
  return Quote.findOne({ signatureToken: token });
}

async function findRejectedQuoteByToken(token: string) {
  return Quote.findOne({ rejectedSignToken: token });
}

type QuoteDocument = NonNullable<Awaited<ReturnType<typeof findQuoteByToken>>>;

/** v3 C11: a quote whose total is 0 € (or less) is not ready to be signed. */
function quoteNotReady(quote: QuoteDocument): boolean {
  const lines = (quote.lineItems ?? []) as unknown as Parameters<typeof computeQuotePdfLines>[0]["lineItems"];
  return computeQuotePdfLines({ lineItems: lines }).totals.totalIncludingTax <= 0;
}

/** v3 I4/I26: the terms of the work shown on the signing page (same as the PDF). */
function quoteTermsPayload(quote: QuoteDocument) {
  const q = quote as unknown as {
    subject?: string | null;
    siteAddress?: string | null;
    plannedStartDate?: Date | null;
    plannedEndDate?: Date | null;
    paymentTerms?: string | null;
    paymentSchedule?: Array<{ label: string; percent: number }>;
    retentionPercent?: number;
    retentionMonths?: number;
    validityDays?: number;
    tenderReference?: string | null;
    tenderLot?: string | null;
    leadTime?: string | null;
    billToSnapshot?: { fullName?: string; companyName?: string | null } | null;
    billToClientId?: unknown;
    clientId?: unknown;
    vehicleSnapshot?: { plate?: string | null; make?: string | null; model?: string | null; mileageKm?: number | null } | null;
  };
  const billTo = q.billToSnapshot && q.billToClientId && String(q.billToClientId) !== String(q.clientId) ? q.billToSnapshot : null;
  return {
    subject: q.subject ?? null,
    siteAddress: q.siteAddress ?? null,
    tenderReference: q.tenderReference ?? null,
    tenderLot: q.tenderLot ?? null,
    leadTime: q.leadTime ?? null,
    plannedStartDate: q.plannedStartDate ?? null,
    plannedEndDate: q.plannedEndDate ?? null,
    paymentTerms: q.paymentTerms ?? null,
    paymentSchedule: (q.paymentSchedule ?? []).map((step) => ({ label: step.label ?? "", percent: step.percent })),
    retentionPercent: q.retentionPercent ?? 0,
    retentionMonths: q.retentionMonths ?? 12,
    validityDays: q.validityDays ?? 30,
    billTo: billTo ? { fullName: billTo.fullName ?? "", companyName: billTo.companyName ?? null } : null,
    // Garage report 18 Dec 2026 (RG6): the vehicle, as printed on the PDF the customer receives (plate · make model).
    vehicle: q.vehicleSnapshot?.plate
      ? { plate: q.vehicleSnapshot.plate, label: vehicleLabel(q.vehicleSnapshot) || null, mileageKm: q.vehicleSnapshot.mileageKm ?? null }
      : null,
  };
}

/**
 * Company profile of the quote's company (owner-keyed record + company scope). The company comes
 * from the quote found by its token, never from the request. Null when it cannot be resolved.
 */
async function findQuoteCompanyProfile(
  quote: { companyId?: unknown; user?: unknown },
  projection: Record<string, 1>
) {
  const scope = await resolveQuoteTenantScope(quote as Parameters<typeof resolveQuoteTenantScope>[0]);
  if (!scope) return null;
  const ownerUserId = await resolveCompanyOwnerUserId({ userId: String(quote.user), companyId: scope.companyId });
  return CompanyProfile.findOne(scopedFilter(scope, "user", { user: ownerUserId })).select(projection).lean();
}

async function buildQuotePayload(quote: QuoteDocument) {
  const companyProfile = await findQuoteCompanyProfile(quote, { companyName: 1, ownerName: 1, logoUrl: 1, address: 1, streetNumber: 1, streetName: 1, postalCode: 1, city: 1, country: 1, phone: 1, businessEmail: 1, vatNumber: 1, rcsNumber: 1, matriculeNumber: 1, businessAuthorizationNumber: 1 });

  const companyName =
    (companyProfile?.companyName as string | undefined) ||
    (companyProfile?.ownerName as string | undefined) ||
    "Our Company";
  const logoUrl = (companyProfile?.logoUrl as string | null | undefined) ?? null;

  const [fr, en] = await Promise.all([loadClientTerm(quote.companyId, "fr"), loadClientTerm(quote.companyId, "en")]);

  return {
    /** The company's word for "client", when it uses another one. */
    clientTerm: { fr, en },
    company: {
      companyName,
      logoUrl,
      address: (companyProfile?.address as string | undefined) || null,
      streetNumber: (companyProfile?.streetNumber as string | null | undefined) ?? null,
      streetName: (companyProfile?.streetName as string | null | undefined) ?? null,
      postalCode: (companyProfile?.postalCode as string | null | undefined) ?? null,
      city: (companyProfile?.city as string | null | undefined) ?? null,
      country: (companyProfile?.country as string | null | undefined) ?? null,
      phone: (companyProfile?.phone as string | undefined) || null,
      email: (companyProfile?.businessEmail as string | undefined) || null,
      vatNumber: (companyProfile?.vatNumber as string | undefined) || null,
      rcsNumber: (companyProfile?.rcsNumber as string | undefined) || null,
      matriculeNumber: (companyProfile?.matriculeNumber as string | undefined) || null,
      businessAuthorizationNumber: (companyProfile?.businessAuthorizationNumber as string | undefined) || null,
    },
    quoteNumber: quote.quoteNumber,
    date: quote.date,
    clientSnapshot: quote.clientSnapshot,
    lineItems: quote.lineItems,
    totalExcludingTax: quote.totalExcludingTax,
    totalVat: quote.totalVat,
    totalIncludingTax: quote.totalIncludingTax,
    // Client report 17 Dec 2026 B3/B4: overall discount, shown as on the PDF.
    globalDiscountPercent: (quote as { globalDiscountPercent?: number | null }).globalDiscountPercent ?? 0,
    globalDiscountExcludingTax: (quote as { globalDiscountExcludingTax?: number | null }).globalDiscountExcludingTax ?? 0,
    notes: quote.notes,
    ...quoteTermsPayload(quote),
    // v3 C11: the page shows "not ready" instead of the signature form.
    notReady: quoteNotReady(quote),
  };
}

async function buildAlreadySignedPayload(quote: QuoteDocument, fallbackSignedAt?: Date | string | null) {
  const payload = await buildQuotePayload(quote);
  const signedAtValue =
    quote.signedAt instanceof Date
      ? quote.signedAt
      : quote.signedAt
        ? new Date(quote.signedAt)
        : fallbackSignedAt instanceof Date
          ? fallbackSignedAt
          : fallbackSignedAt
            ? new Date(fallbackSignedAt)
            : null;

  const signature = await QuoteSignature.findOne({ quoteId: quote._id, companyId: quote.companyId, isUsed: true })
    .sort({ signedAt: -1 })
    .select({ signerName: 1, signerRole: 1 })
    .lean<{ signerName?: string | null; signerRole?: string | null } | null>();

  return {
    ...payload,
    state: "already_signed" as const,
    signedAt: signedAtValue?.toISOString() ?? null,
    signerName: signature?.signerName ?? null,
    signerRole: signature?.signerRole ?? null,
  };
}

async function buildAlreadySignedPayloadByToken(token: string) {
  const existingSignature = await QuoteSignature.findOne({ token, isUsed: true })
    .select({ quoteId: 1, signedAt: 1, companyId: 1, userId: 1 })
    .lean();

  if (!existingSignature) {
    return null;
  }

  // M01: the signed quote is looked up inside the signature's company (id + company filter).
  const signatureScope = await resolveQuoteTenantScope({
    companyId: existingSignature.companyId ?? null,
    user: existingSignature.userId ?? null,
  });
  const signedQuote = signatureScope
    ? await Quote.findOne(scopedFilter(signatureScope, "user", { _id: existingSignature.quoteId }))
    : null;
  if (!signedQuote) {
    return {
      error: "already_signed" as const,
      signedAt: existingSignature.signedAt?.toISOString() ?? null,
    };
  }

  return buildAlreadySignedPayload(signedQuote, existingSignature.signedAt);
}

async function buildRejectedPayload(quote: QuoteDocument) {
  const companyProfile = await findQuoteCompanyProfile(quote, { companyName: 1, ownerName: 1, logoUrl: 1, address: 1, phone: 1, businessEmail: 1, vatNumber: 1 });

  const companyName =
    (companyProfile?.companyName as string | undefined) ||
    (companyProfile?.ownerName as string | undefined) ||
    "Our Company";
  const logoUrl = (companyProfile?.logoUrl as string | null | undefined) ?? null;

  const q = quote as unknown as {
    rejectionComment?: string | null;
    adminReplyMessage?: string | null;
    conversationMessages?: Array<{ role: string; text: string; sentAt: Date }>;
  };

  const [fr, en] = await Promise.all([loadClientTerm(quote.companyId, "fr"), loadClientTerm(quote.companyId, "en")]);

  return {
    state: "rejected" as const,
    clientTerm: { fr, en },
    company: {
      companyName,
      logoUrl,
      address: (companyProfile?.address as string | undefined) || null,
      phone: (companyProfile?.phone as string | undefined) || null,
      email: (companyProfile?.businessEmail as string | undefined) || null,
      vatNumber: (companyProfile?.vatNumber as string | undefined) || null,
    },
    quoteNumber: quote.quoteNumber,
    date: quote.date,
    clientSnapshot: quote.clientSnapshot,
    lineItems: quote.lineItems,
    totalExcludingTax: quote.totalExcludingTax,
    totalVat: quote.totalVat,
    totalIncludingTax: quote.totalIncludingTax,
    notes: quote.notes,
    rejectionComment: q.rejectionComment ?? null,
    adminReplyMessage: q.adminReplyMessage ?? null,
    conversationMessages: buildQuoteConversation(q),
  };
}

export async function GET(_request: NextRequest, { params }: RouteParams) {
  await ConnectDb();

  const { token } = await params;
  const quote = await findQuoteByToken(token);

  if (!quote) {
    const alreadySignedPayload = await buildAlreadySignedPayloadByToken(token);
    if (alreadySignedPayload) {
      return NextResponse.json(alreadySignedPayload);
    }

    // Check if the token belongs to a rejected quote (rejectedSignToken was preserved)
    const rejectedQuote = await findRejectedQuoteByToken(token);
    if (rejectedQuote) {
      // Quote was resent (or otherwise moved out of rejected state) — old link is stale
      if (rejectedQuote.status !== "rejected") {
        const cpDoc = await findQuoteCompanyProfile(rejectedQuote, { companyName: 1, ownerName: 1 });
        const companyName =
          (cpDoc?.companyName as string | undefined) ||
          (cpDoc?.ownerName as string | undefined) ||
          "Our Company";
        return NextResponse.json({ error: "link_no_longer_valid", companyName }, { status: 410 });
      }
      return NextResponse.json(await buildRejectedPayload(rejectedQuote));
    }

    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }

  const payload = await buildQuotePayload(quote);
  const companyName = payload.company.companyName;

  if (quote.status === "draft") {
    return NextResponse.json({ error: "link_no_longer_valid", companyName }, { status: 410 });
  }

  if (isTokenExpired(quote.signatureTokenExpiry ?? null)) {
    return NextResponse.json({ error: "expired", companyName }, { status: 410 });
  }

  if (quote.signedStatus === "signed") {
    return NextResponse.json(await buildAlreadySignedPayload(quote));
  }

  // Client spec 21 Dec 2026 §1.3 (G3): the main recipient opened the signing link (send history: "opened").
  const companyId = (quote as { companyId?: unknown }).companyId;
  if (companyId) await recordMainRecipientOpen(String(companyId), "quote", String(quote._id)).catch(() => undefined);

  return NextResponse.json(payload);
}

export async function POST(request: NextRequest, { params }: RouteParams) {
  await ConnectDb();

  const { token } = await params;
  const body = (await request.json().catch(() => ({}))) as { signatureDataUrl?: string; signerName?: string; signerRole?: string; approved?: boolean; approvalText?: string; locale?: string };
  const signatureDataUrl = body.signatureDataUrl;

  if (!signatureDataUrl || !signatureDataUrl.startsWith("data:image/png;base64,")) {
    return NextResponse.json({ error: "invalid_signature" }, { status: 400 });
  }
  // v3 I4/I26: the signer types their name and ticks "Lu et approuvé, bon pour accord"; the role is optional.
  const signerName = typeof body.signerName === "string" ? body.signerName.replace(/\s+/g, " ").trim().slice(0, 120) : "";
  const signerRole = typeof body.signerRole === "string" ? body.signerRole.replace(/\s+/g, " ").trim().slice(0, 120) || null : null;
  if (signerName.length < 2) {
    return NextResponse.json({ error: "signer_name_required" }, { status: 400 });
  }
  if (body.approved !== true) {
    return NextResponse.json({ error: "approval_required" }, { status: 400 });
  }
  const signLocale: "en" | "fr" = body.locale === "en" ? "en" : "fr";
  const approvalText = (typeof body.approvalText === "string" && body.approvalText.trim()
    ? body.approvalText.trim()
    : signLocale === "fr" ? "Lu et approuvé, bon pour accord" : "Read and approved, good for agreement"
  ).slice(0, 200);

  const quote = await findQuoteByToken(token);
  if (!quote) {
    const alreadySignedPayload = await buildAlreadySignedPayloadByToken(token);
    if (alreadySignedPayload) {
      return NextResponse.json(alreadySignedPayload, { status: 409 });
    }

    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }

  if (quote.status === "draft") {
    return NextResponse.json({ error: "link_no_longer_valid" }, { status: 410 });
  }

  if (isTokenExpired(quote.signatureTokenExpiry ?? null)) {
    return NextResponse.json({ error: "expired" }, { status: 410 });
  }

  if (!quote.signatureTokenExpiry) {
    return NextResponse.json({ error: "expired" }, { status: 410 });
  }

  if (quote.signedStatus === "signed") {
    return NextResponse.json(await buildAlreadySignedPayload(quote), { status: 409 });
  }

  if (quote.status === "rejected") {
    return NextResponse.json({ error: "already_rejected" }, { status: 409 });
  }

  if (quoteNotReady(quote)) {
    return NextResponse.json({ error: "not_ready" }, { status: 409 });
  }

  const signedAt = new Date();
  const clientIp = getClientIp(request);
  const clientUserAgent = request.headers.get("user-agent")?.trim() || "unknown";

  try {
    await QuoteSignature.create({
      quoteId: quote._id,
      userId: quote.user,
      // M01: public flow: the company comes from the signed quote, never from the request.
      companyId: quote.companyId ?? null,
      token,
      tokenExpiry: quote.signatureTokenExpiry,
      signatureDataUrl,
      signerName,
      signerRole,
      approvalText,
      signedAt,
      clientIp,
      clientUserAgent,
      isUsed: true,
    });
  } catch (error) {
    const isDuplicate =
      Boolean(error) &&
      typeof error === "object" &&
      (error as { code?: number }).code === 11000;

    if (!isDuplicate) {
      throw error;
    }

    const alreadySignedPayload = await buildAlreadySignedPayloadByToken(token);
    if (alreadySignedPayload) {
      return NextResponse.json(alreadySignedPayload, { status: 409 });
    }

    return NextResponse.json({ error: "already_signed" }, { status: 409 });
  }

  quote.signedStatus = "signed";
  const previousStatus = quote.status;
  quote.status = "accepted";
  quote.signedAt = signedAt;
  quote.signatureToken = null;
  quote.signatureTokenExpiry = null;
  quote.statusHistory.push({
    from: previousStatus,
    to: "accepted",
    changedAt: signedAt,
  });
  await quote.save();

  try {
    await createActivityLog(String(quote.user), {
      action: 'quote_status_changed',
      entityType: 'quote',
      entityName: quote.quoteNumber,
      entityId: String(quote._id),
      metadata: {
        from: previousStatus,
        to: 'accepted',
        source: 'client_signature',
      },
    });
  } catch {
    // Notification failure must not block the signature confirmation flow.
  }

  // v3 C3: a chantier the quote is filed in moves from « Prospect » to « Signé ».
  if (quote.companyId) await advanceLinkedProjectOnAcceptance({ companyId: String(quote.companyId), quoteId: String(quote._id) });
  // « Contacts & Entreprises »: a prospect that signs is a client.
  if (quote.companyId) await promoteProspectOnAcceptance({ companyId: String(quote.companyId), quoteId: String(quote._id) });

  // v3 I26: the signed PDF goes to the client and to the company (never blocks the confirmation).
  void sendSignedCopies(quote, { signedAt, signerName, locale: signLocale });

  return NextResponse.json({ message: createI18nKey("serverMessages.quoteSignedSuccessfully"), signedAt: signedAt.toISOString(), signerName });
}

async function sendSignedCopies(quote: QuoteDocument, params: { signedAt: Date; signerName: string; locale: "en" | "fr" }) {
  try {
    const scope = await resolveQuoteTenantScope(quote as Parameters<typeof resolveQuoteTenantScope>[0]);
    if (!scope) return;
    const rendered = await renderQuotePdf({ tenant: scope, companyId: String(scope.companyId), userId: String(quote.user), quoteId: String(quote._id), locale: params.locale });
    if (!rendered) return;
    const profile = await findQuoteCompanyProfile(quote, { companyName: 1, ownerName: 1, businessEmail: 1, logoUrl: 1 });
    const companyName = (profile?.companyName as string | undefined) || (profile?.ownerName as string | undefined) || "CRM";
    const companyEmail = (profile?.businessEmail as string | undefined)?.trim() || null;
    const owner = companyEmail ? null : await User.findOne({ _id: quote.user, companyId: quote.companyId }).select("email").lean<{ email?: string } | null>();
    const companyRecipient = companyEmail || owner?.email || null;
    const clientEmail = quote.clientSnapshot?.email?.trim() || null;
    const recipients = [...new Set([clientEmail, companyRecipient].filter((value): value is string => Boolean(value)))];
    await withCompanyTerms(quote.companyId, async () => {
      for (const to of recipients) {
        await sendSignedQuoteCopy({
          logoUrl: (profile?.logoUrl as string | undefined) ?? null,
          to,
          clientName: quote.clientSnapshot?.fullName ?? "",
          companyName,
          quoteNumber: quote.quoteNumber,
          signedAt: params.signedAt,
          signerName: params.signerName,
          locale: params.locale,
          pdfBuffer: rendered.buffer,
          replyTo: to === clientEmail ? companyRecipient : null,
        });
      }
    });
  } catch (error) {
    console.error("[sign] signed copy e-mail failed", error);
  }
}

export async function PATCH(request: NextRequest, { params }: RouteParams) {
  await ConnectDb();

  const { token } = await params;
  const body = (await request.json().catch(() => ({}))) as { comment?: string };
  const comment = typeof body.comment === "string" ? body.comment.trim().slice(0, 1000) : null;
  // Client report 16 Dec 2026: the reason is required, as on the signing page (3 characters at least), so the CRM
  // never receives a refusal without one.
  if (!comment || comment.length < 3) {
    return NextResponse.json({ error: "reason_required" }, { status: 400 });
  }

  const quote = await findQuoteByToken(token);
  if (!quote) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }

  if (quote.status === "draft") {
    return NextResponse.json({ error: "link_no_longer_valid" }, { status: 410 });
  }

  if (isTokenExpired(quote.signatureTokenExpiry ?? null)) {
    return NextResponse.json({ error: "expired" }, { status: 410 });
  }

  if (quote.signedStatus === "signed") {
    return NextResponse.json({ error: "already_signed" }, { status: 409 });
  }

  if (quote.status === "rejected") {
    return NextResponse.json({ error: "already_rejected" }, { status: 409 });
  }

  const previousStatus = quote.status;
  const rejectedAt = new Date();
  quote.status = "rejected";
  quote.rejectionComment = comment ?? null;
  (
    quote as unknown as {
      conversationMessages?: Array<{ role: 'admin' | 'client'; text: string; sentAt: Date }>;
    }
  ).conversationMessages = comment
    ? [{ role: 'client', text: comment, sentAt: rejectedAt }]
    : [];
  (quote as unknown as { rejectedSignToken: string | null }).rejectedSignToken = token;
  quote.signatureToken = null;
  quote.signatureTokenExpiry = null;
  quote.statusHistory.push({
    from: previousStatus,
    to: "rejected",
    changedAt: rejectedAt,
  });
  await quote.save();

  try {
    await createActivityLog(String(quote.user), {
      action: 'quote_status_changed',
      entityType: 'quote',
      entityName: quote.quoteNumber,
      entityId: String(quote._id),
      metadata: {
        from: previousStatus,
        to: 'rejected',
        source: 'client_rejection',
        reason: comment,
      },
    });
  } catch {
  }

  (async () => {
    try {
      // M10/B1: the quote owner is looked up inside the quote's company (no findById on a record-derived id).
      const adminUser = await User.findOne({ _id: quote.user, companyId: quote.companyId }).select("email name").lean();
      const adminEmail = (adminUser as { email?: string } | null)?.email;
      const adminName = (adminUser as { name?: string } | null)?.name ?? "Admin";
      if (!adminEmail) return;

      const companyProfile = await findQuoteCompanyProfile(quote, { companyName: 1, ownerName: 1 });
      const companyName =
        (companyProfile?.companyName as string | undefined) ||
        (companyProfile?.ownerName as string | undefined) ||
        "Your Company";

      const appUrl = process.env.NEXT_PUBLIC_APP_URL || process.env.NEXTAUTH_URL || "";
      const quoteDetailUrl = appUrl ? `${appUrl}/quotes/${String(quote._id)}` : "";

      await withCompanyTerms(quote.companyId, () => sendQuoteRejectionNotification({
        to: adminEmail,
        adminName,
        companyName,
        companyId: quote.companyId,
        quoteNumber: quote.quoteNumber,
        clientName: quote.clientSnapshot?.fullName ?? "Client",
        rejectionComment: comment,
        quoteDetailUrl,
      }));
    } catch {
      // email failure must not affect the client response
    }
  })();

  return NextResponse.json({ message: createI18nKey("serverMessages.quoteRejected") });
}
