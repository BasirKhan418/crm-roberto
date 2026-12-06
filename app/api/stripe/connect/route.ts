import { NextRequest, NextResponse } from 'next/server';
import type Stripe from 'stripe';

import ConnectDb from '@/db/connectDb';
import StripeConnect from '@/db/models/StripeConnect';
import { getCompanyOwnerAccess } from '@/lib/company-owner-access';
import { stripe } from '@/lib/stripe';
import { authorizeSelfRoute } from '@/lib/company-route-access';
import { scopedFilter } from '@/lib/tenant';
import { createI18nKey } from "@/lib/i18n/messages";
import { isTrialFeatureBlocked } from '@/db/repository/trial';

export const runtime = 'nodejs';

async function createConnectedAccountWithFallback() {
  try {
    return await stripe.accounts.create({ type: 'express' });
  } catch (error) {
    const message = error instanceof Error ? error.message.toLowerCase() : '';
    const isIndiaLossLiabilityRestriction =
      message.includes('platforms in in') && message.includes('loss-liable');

    if (!isIndiaLossLiabilityRestriction) {
      throw error;
    }

    // India platforms can be restricted from loss-liable Connect setups.
    // Fallback to Standard connected accounts where Stripe handles liability.
    return stripe.accounts.create({ type: 'standard' } as Stripe.AccountCreateParams);
  }
}

async function startConnectOnboarding(request: NextRequest) {
  const auth = await authorizeSelfRoute();
  if (!auth.success) {
    // Unauthenticated keeps the historical redirect to login; suspended/missing company → JSON 4xx.
    return auth.response.status === 401 ? NextResponse.redirect(new URL('/login', request.url)) : auth.response;
  }
  // Free trial: online payments are not available (Super Admin setting).
  if (await isTrialFeatureBlocked(auth.companyId, 'onlinePayments')) {
    return NextResponse.redirect(new URL('/settings/subscription?restricted=onlinePayments', process.env.NEXT_PUBLIC_APP_URL || request.nextUrl.origin));
  }

  const { ownerUserId, canManageCompany } = await getCompanyOwnerAccess(auth.user);
  if (!canManageCompany) {
    const appUrl = process.env.NEXT_PUBLIC_APP_URL || request.nextUrl.origin;
    return NextResponse.redirect(new URL('/settings/stripe?status=forbidden', appUrl));
  }

  await ConnectDb();

  // One Stripe account per company, held against the company owner.
  let connect = await StripeConnect.findOne(scopedFilter(auth.tenant, 'userId', { userId: ownerUserId }));

  if (!connect) {
    const account = await createConnectedAccountWithFallback();
    connect = await StripeConnect.create({
      userId: ownerUserId,
      companyId: auth.companyObjectId,
      stripeAccountId: account.id,
    });
  }

  const appUrl = process.env.NEXT_PUBLIC_APP_URL || request.nextUrl.origin;
  const accountLink = await stripe.accountLinks.create({
    account: connect.stripeAccountId,
    refresh_url: `${appUrl}/settings/stripe?status=refresh`,
    return_url: `${appUrl}/api/stripe/connect/callback`,
    type: 'account_onboarding',
  });

  return NextResponse.redirect(accountLink.url);
}

export async function GET(request: NextRequest) {
  try {
    return await startConnectOnboarding(request);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to start Stripe onboarding';
    const isConnectNotEnabled = message.toLowerCase().includes('signed up for connect');
    const isIndiaLossLiabilityRestriction =
      message.toLowerCase().includes('platforms in in') && message.toLowerCase().includes('loss-liable');
    const appUrl = process.env.NEXT_PUBLIC_APP_URL || request.nextUrl.origin;

    if (isConnectNotEnabled) {
      return NextResponse.redirect(new URL('/settings/stripe?status=connect_not_enabled', appUrl));
    }

    if (isIndiaLossLiabilityRestriction) {
      return NextResponse.redirect(new URL('/settings/stripe?status=india_restricted', appUrl));
    }

    return NextResponse.redirect(new URL('/settings/stripe?status=connect_error', appUrl));
  }
}

export async function POST(request: NextRequest) {
  return GET(request);
}

export async function DELETE() {
  try {
    const auth = await authorizeSelfRoute();
    if (!auth.success) return auth.response;

    const { ownerUserId, canManageCompany } = await getCompanyOwnerAccess(auth.user);
    if (!canManageCompany) {
      return NextResponse.json({ success: false, message: createI18nKey("serverMessages.onlyCompanyAdministratorsCanChangeCompanySettings") }, { status: 403 });
    }

    await ConnectDb();
    await StripeConnect.deleteOne(scopedFilter(auth.tenant, 'userId', { userId: ownerUserId }));

    return NextResponse.json({ success: true, message: createI18nKey("serverMessages.stripeDisconnected") });
  } catch {
    return NextResponse.json({ success: false, message: createI18nKey("serverMessages.failedToDisconnectStripe") }, { status: 500 });
  }
}
