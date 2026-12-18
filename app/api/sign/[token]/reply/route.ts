import { NextRequest, NextResponse } from 'next/server';

import ConnectDb from '@/db/connectDb';
import CompanyProfile from '@/db/models/CompanyProfile';
import { resolveCompanyOwnerUserId } from '@/db/repository/company-owner';
import Quote from '@/db/models/Quote';
import { resolveQuoteTenantScope } from '@/db/repository/quote';
import { scopedFilter } from '@/lib/tenant';
import User from '@/db/models/User';
import { createActivityLog } from '@/db/repository/activity';
import { sendClientReplyNotificationToAdmin } from '@/lib/email';
import type { TranslationLocale } from '@/lib/i18n/messages';
import { buildQuoteConversation } from '@/lib/quote-conversation';
import { createI18nKey } from "@/lib/i18n/messages";
import { withCompanyTerms } from '@/lib/terminology-server';

export const runtime = 'nodejs';

interface RouteParams {
  params: Promise<{ token: string }>;
}

export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    await ConnectDb();

    const { token } = await params;
    const body = (await request.json()) as { message?: string; locale?: string };
    const message = typeof body.message === 'string' ? body.message.trim() : '';
    const locale: TranslationLocale = body.locale === 'fr' ? 'fr' : 'en';

    if (!message) {
      return NextResponse.json({ success: false, error: createI18nKey("serverMessages.messageIsRequired") }, { status: 400 });
    }

    if (message.length > 2000) {
      return NextResponse.json({ success: false, error: createI18nKey("serverMessages.messageCannotExceed2000Characters") }, { status: 400 });
    }

    const quote = await Quote.findOne({ rejectedSignToken: token });
    if (!quote) {
      return NextResponse.json({ success: false, error: 'not_found' }, { status: 404 });
    }

    if (quote.status !== 'rejected') {
      // Quote was resent or otherwise moved — this link is no longer for replies
      return NextResponse.json({ success: false, error: 'link_no_longer_valid' }, { status: 410 });
    }

    // M01: the company comes from the quote found by its token (public link, no session).
    const tenant = await resolveQuoteTenantScope(quote);
    if (!tenant) {
      return NextResponse.json({ success: false, error: 'not_found' }, { status: 404 });
    }

    const sentAt = new Date();

    // Append client message to the conversation thread
    const updatedQuote = await Quote.findOneAndUpdate(
      scopedFilter(tenant, 'user', { _id: quote._id }),
      {
        $push: {
          conversationMessages: { role: 'client', text: message, sentAt },
        },
      },
      { returnDocument: 'after', strict: false }
    );

    if (!updatedQuote) {
      return NextResponse.json({ success: false, error: createI18nKey("serverMessages.quoteCouldNotBeUpdated") }, { status: 404 });
    }

    await createActivityLog(String(quote.user), {
      action: 'quote_client_replied',
      entityType: 'quote',
      entityName: quote.quoteNumber,
      entityId: String(quote._id),
      metadata: {
        clientName: quote.clientSnapshot?.fullName ?? 'Client',
        messagePreview: message.slice(0, 120),
        source: 'client_reply',
      },
    });

    // Notify the admin — awaited so serverless doesn't cut it off before the email sends
    try {
      // M10/B1: the quote owner is looked up inside the quote's company (no findById on a record-derived id).
      const adminUser = await User.findOne({ _id: quote.user, companyId: tenant.companyId }).select('email name').lean();
      const adminEmail = (adminUser as { email?: string } | null)?.email;

      if (adminEmail) {
        const adminName = (adminUser as { name?: string } | null)?.name ?? 'Admin';

        const ownerUserId = await resolveCompanyOwnerUserId({ userId: quote.user, companyId: tenant.companyId });
        const companyProfile = await CompanyProfile.findOne(scopedFilter(tenant, 'user', { user: ownerUserId }))
          .select('companyName ownerName')
          .lean();
        const companyName =
          (companyProfile?.companyName as string | undefined) ||
          (companyProfile?.ownerName as string | undefined) ||
          'Your Company';

        const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? '';
        const quoteDetailUrl = appUrl ? `${appUrl}/quotes/${String(quote._id)}` : '';

        await withCompanyTerms(tenant.companyId, () => sendClientReplyNotificationToAdmin({
          to: adminEmail,
          adminName,
          companyName,
          companyId: tenant.companyId,
          clientName: quote.clientSnapshot?.fullName ?? 'Client',
          quoteNumber: quote.quoteNumber,
          messageBody: message,
          quoteDetailUrl,
          locale,
        }));
      }
    } catch {
      // email failure must not prevent the client from seeing their reply was saved
      console.error('Failed to notify admin of client reply');
    }

    return NextResponse.json({
      success: true,
      message: { role: 'client', text: message, sentAt: sentAt.toISOString() },
      conversationMessages: buildQuoteConversation(
        updatedQuote as unknown as {
          rejectionComment?: string | null;
          adminReplyMessage?: string | null;
          conversationMessages?: Array<{ role?: string | null; text?: string | null; sentAt?: Date | string | null }>;
        }
      ),
    });
  } catch (error) {
    console.error('Error sending client reply:', error);
    return NextResponse.json({ success: false, error: createI18nKey("serverMessages.failedToSendReply") }, { status: 500 });
  }
}
