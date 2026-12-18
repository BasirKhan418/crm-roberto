import { NextRequest, NextResponse } from 'next/server';

import ConnectDb from '@/db/connectDb';
import Quote from '@/db/models/Quote';
import { resolveCompanyOwnerUserId } from '@/db/repository/company-owner';
import { getCompanyProfileByUserId } from '@/db/repository/cprofile';
import { getQuoteById } from '@/db/repository/quote';
import { sendRejectionReplyToClient } from '@/lib/email';
import { buildQuoteConversation } from '@/lib/quote-conversation';
import { authorizeCompanyRoute } from '@/lib/company-route-access';
import { scopedFilter } from '@/lib/tenant';
import { createI18nKey } from "@/lib/i18n/messages";

export const runtime = 'nodejs';

interface RouteParams {
  params: Promise<{ id: string }>;
}

export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    await ConnectDb();

    const access = await authorizeCompanyRoute({ moduleKey: 'quotes', action: 'manage' });
    if (!access.success) {
      return access.response;
    }
    const { user } = access;

    const body = await request.json() as { message?: string; locale?: string };
    const message = typeof body.message === 'string' ? body.message.trim() : '';
    const locale: 'en' | 'fr' = body.locale === 'fr' ? 'fr' : 'en';

    if (!message) {
      return NextResponse.json({ success: false, message: createI18nKey("serverMessages.messageIsRequired") }, { status: 400 });
    }

    if (message.length > 2000) {
      return NextResponse.json({ success: false, message: createI18nKey("serverMessages.messageCannotExceed2000Characters") }, { status: 400 });
    }

    const { id } = await params;

    const quote = await getQuoteById(access.tenant, id);
    if (!quote) {
      return NextResponse.json({ success: false, message: createI18nKey("serverMessages.quoteNotFound") }, { status: 404 });
    }

    if (quote.status !== 'rejected') {
      return NextResponse.json(
        { success: false, message: createI18nKey("serverMessages.canOnlyReplyToRejectedQuotes") },
        { status: 403 }
      );
    }

    const clientEmail = quote.clientSnapshot?.email?.trim();
    if (!clientEmail) {
      return NextResponse.json({ success: false, message: createI18nKey("serverMessages.clientEmailIsNotAvailableForThis") }, { status: 400 });
    }

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(clientEmail)) {
      return NextResponse.json({ success: false, message: createI18nKey("serverMessages.invalidClientEmailAddress") }, { status: 400 });
    }

    const companyResult = await getCompanyProfileByUserId(access.tenant, await resolveCompanyOwnerUserId({ userId: user.id, companyId: access.companyId }));
    const company = companyResult.success ? (companyResult.profile as Record<string, unknown>) : null;
    const companyName =
      (company?.companyName as string | undefined) ||
      (company?.ownerName as string | undefined) ||
      'CRM';

    const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? '';
    const rejectedSignToken = quote.rejectedSignToken;
    const signPageUrl =
      appUrl && rejectedSignToken ? `${appUrl}/sign/${rejectedSignToken}` : undefined;

    const now = new Date();

    const updated = await Quote.findOneAndUpdate(
      scopedFilter(access.tenant, 'user', { _id: id }),
      {
        $set: { adminReplyMessage: message },
        $push: { conversationMessages: { role: 'admin', text: message, sentAt: now } },
      },
      { returnDocument: 'after', strict: false }
    );

    if (!updated) {
      return NextResponse.json({ success: false, message: createI18nKey("serverMessages.quoteNotFoundOrCouldNotBe") }, { status: 404 });
    }

    await Quote.updateOne(
      scopedFilter(access.tenant, 'user', { _id: id, rejectionAcknowledgedAt: null }),
      { $set: { rejectionAcknowledgedAt: now } }
    );

    await sendRejectionReplyToClient({
      to: clientEmail,
      clientName: quote.clientSnapshot.fullName,
      companyName,
      // Client report 18 Dec 2026 (I16): the company logo, inline.
      logoUrl: (company?.logoUrl as string | null | undefined) ?? null,
      companyId: access.companyId,
      quoteNumber: quote.quoteNumber,
      messageBody: message,
      quoteAdminUrl: signPageUrl,
      locale,
    });

    return NextResponse.json({
      success: true,
      message: createI18nKey("serverMessages.replySentSuccessfully"),
      conversationMessages: buildQuoteConversation(
        updated as unknown as {
          rejectionComment?: string | null;
          adminReplyMessage?: string | null;
          conversationMessages?: Array<{ role?: string | null; text?: string | null; sentAt?: Date | string | null }>;
        }
      ),
    });
  } catch (error) {
    console.error('Error sending rejection reply:', error);
    return NextResponse.json(
      { success: false, message: createI18nKey("serverMessages.failedToSendReply") },
      { status: 500 }
    );
  }
}
