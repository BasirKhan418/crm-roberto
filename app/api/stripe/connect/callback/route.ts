import { NextRequest, NextResponse } from 'next/server';

import ConnectDb from '@/db/connectDb';
import StripeConnect from '@/db/models/StripeConnect';
import { resolveCompanyOwnerUserId } from '@/db/repository/company-owner';
import { stripe } from '@/lib/stripe';
import { authorizeSelfRoute } from '@/lib/company-route-access';
import { scopedFilter } from '@/lib/tenant';

export const runtime = 'nodejs';

export async function GET(request: NextRequest) {
  try {
    const auth = await authorizeSelfRoute();
    if (!auth.success) {
      // Unauthenticated keeps the historical redirect to login; suspended/missing company → JSON 4xx.
      return auth.response.status === 401 ? NextResponse.redirect(new URL('/login', request.url)) : auth.response;
    }

    await ConnectDb();

    const connect = await StripeConnect.findOne(
      scopedFilter(auth.tenant, 'userId', { userId: await resolveCompanyOwnerUserId({ userId: auth.user.id, companyId: auth.companyId }) })
    );
    if (!connect) {
      return NextResponse.redirect(new URL('/settings/stripe?status=missing', request.url));
    }

    const account = await stripe.accounts.retrieve(connect.stripeAccountId);

    connect.chargesEnabled = account.charges_enabled;
    connect.payoutsEnabled = account.payouts_enabled;
    connect.onboardingComplete = account.charges_enabled && account.payouts_enabled;
    await connect.save();

    const appUrl = process.env.NEXT_PUBLIC_APP_URL || request.nextUrl.origin;

    if (connect.onboardingComplete) {
      return NextResponse.redirect(new URL('/dashboard?stripe=complete', appUrl));
    }

    return NextResponse.redirect(new URL('/settings/stripe?status=pending', appUrl));
  } catch {
    return NextResponse.redirect(new URL('/settings/stripe?status=error', request.url));
  }
}
