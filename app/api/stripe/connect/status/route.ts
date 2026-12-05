import { NextResponse } from 'next/server';

import ConnectDb from '@/db/connectDb';
import StripeConnect from '@/db/models/StripeConnect';
import { resolveCompanyOwnerUserId } from '@/db/repository/company-owner';
import { stripe } from '@/lib/stripe';
import { authorizeSelfRoute } from '@/lib/company-route-access';
import { scopedFilter } from '@/lib/tenant';
import { createI18nKey } from "@/lib/i18n/messages";

export const runtime = 'nodejs';

async function getStatus() {
  const auth = await authorizeSelfRoute();
  if (!auth.success) {
    return auth.response.status === 401 ? NextResponse.json({ message: 'Unauthorized' }, { status: 401 }) : auth.response;
  }

  await ConnectDb();

  const connect = await StripeConnect.findOne(
    scopedFilter(auth.tenant, 'userId', { userId: await resolveCompanyOwnerUserId({ userId: auth.user.id, companyId: auth.companyId }) })
  );
  if (!connect) {
    return NextResponse.json({ connected: false, chargesEnabled: false, payoutsEnabled: false, onboardingComplete: false });
  }

  const account = await stripe.accounts.retrieve(connect.stripeAccountId);
  const chargesEnabled = account.charges_enabled;
  const payoutsEnabled = account.payouts_enabled;
  const onboardingComplete = chargesEnabled && payoutsEnabled;

  connect.chargesEnabled = chargesEnabled;
  connect.payoutsEnabled = payoutsEnabled;
  connect.onboardingComplete = onboardingComplete;
  await connect.save();

  return NextResponse.json({
    connected: true,
    chargesEnabled,
    payoutsEnabled,
    onboardingComplete,
  });
}

export async function GET() {
  try {
    return await getStatus();
  } catch {
    return NextResponse.json({ connected: false, message: createI18nKey("serverMessages.failedToRetrieveStripeConnectStatus") }, { status: 500 });
  }
}

export async function POST() {
  return GET();
}
