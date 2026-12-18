import mongoose from 'mongoose';
import { NextRequest, NextResponse } from 'next/server';

import ConnectDb from '@/db/connectDb';
import Invoice from '@/db/models/Invoice';
import Payment from '@/db/models/Payment';
import Company from '@/db/models/Company';
import CompanyProfile from '@/db/models/CompanyProfile';
import StripeConnect from '@/db/models/StripeConnect';
import { resolveCompanyOwnerUserId } from '@/db/repository/company-owner';
import { resolveInvoiceTenantScope } from '@/lib/payments/invoice-tenant';
import { scopedFilter, type TenantScope } from '@/lib/tenant';
import { resolveLocaleFromRequest } from '@/lib/i18n/locale';
import { getCheckoutLineItemLabel } from '@/lib/payments';
import { stripe } from '@/lib/stripe';
import { isTokenExpired } from '@/lib/tokens';
import { createI18nKey } from "@/lib/i18n/messages";
import { isTrialFeatureBlocked } from '@/db/repository/trial';
import { isTestInvoiceNumber } from '@/lib/trial/config';
import { payableTotalOf, type InvoiceRetention } from '@/lib/construction/retention';

export const runtime = 'nodejs';

type CheckoutType = 'full' | 'partial' | 'deposit';

interface RouteParams {
  params: Promise<{ token: string }>;
}

interface TokenCheckoutBody {
  type?: CheckoutType;
  amount?: number;
  idempotencyKey?: string;
  locale?: string;
}

async function findInvoiceByPaymentToken(token: string) {
  return Invoice.findOne({ paymentToken: token })
    .select('_id userId companyId invoiceNumber totalIncludingTax retention invoiceKind creditedAmountExclTax creditedAmountInclTax totalExcludingTax depositAmount status dueDate paymentTokenExpiry')
    .lean<{
      _id: mongoose.Types.ObjectId;
      userId: mongoose.Types.ObjectId;
      companyId?: mongoose.Types.ObjectId | null;
      invoiceNumber: string;
      totalIncludingTax: number;
      retention?: InvoiceRetention | null;
      depositAmount?: number;
      status?: string;
      dueDate?: Date | null;
      paymentTokenExpiry?: Date | null;
    } | null>();
}

// Test report C6: `payableTotal` is the total minus a retenue de garantie still withheld (what is due now).
async function computePaidAndRemaining(tenant: TenantScope, invoiceId: mongoose.Types.ObjectId, totalIncludingTax: number, payableTotal: number = totalIncludingTax) {
  const totals = await Payment.aggregate<{ _id: null; paidTotal: number }>([
    {
      $match: scopedFilter(tenant, 'userId', {
        invoiceId,
        status: 'succeeded',
      }),
    },
    { $group: { _id: null, paidTotal: { $sum: '$amount' } } },
  ]);

  const totalPaid = Math.max(0, Math.round(totals[0]?.paidTotal ?? 0));
  const totalAmount = Math.max(0, Math.round(totalIncludingTax));
  const remainingAmount = Math.max(0, Math.min(totalAmount, Math.round(payableTotal)) - totalPaid);

  return { totalPaid, totalAmount, remainingAmount };
}

export async function GET(_request: NextRequest, { params }: RouteParams) {
  await ConnectDb();

  const { token } = await params;
  const invoice = await findInvoiceByPaymentToken(token);
  // M01: the company comes from the token's invoice, never from the request.
  const tenant = invoice ? await resolveInvoiceTenantScope(invoice) : null;
  if (!invoice || !tenant || isTokenExpired(invoice.paymentTokenExpiry ?? null)) {
    return NextResponse.json({ message: createI18nKey("serverMessages.invalidOrExpiredPaymentLink") }, { status: 404 });
  }
  // Client report 18 Dec 2026 (I14): every reminder carries this link, so the page answers for every issued invoice.
  // Online card payment needs Stripe (and is never offered for a draft, a test invoice or a trial company);
  // otherwise the page shows how to pay by bank transfer (company bank details, reference = invoice number).
  if (invoice.status === 'draft') {
    return NextResponse.json({ message: createI18nKey("serverMessages.invalidOrExpiredPaymentLink") }, { status: 404 });
  }
  const ownerUserId = await resolveCompanyOwnerUserId({ userId: invoice.userId, companyId: tenant.companyId });
  const onlineBlocked = isTestInvoiceNumber(invoice.invoiceNumber) || (await isTrialFeatureBlocked(invoice.companyId, 'onlinePayments'));
  const connect = onlineBlocked
    ? null
    : await StripeConnect.findOne(scopedFilter(tenant, 'userId', { userId: ownerUserId }))
        .select('stripeAccountId chargesEnabled')
        .lean<{ stripeAccountId?: string; chargesEnabled?: boolean } | null>();
  const onlinePayment = Boolean(connect?.chargesEnabled && connect?.stripeAccountId);

  const profile = await CompanyProfile.findOne(scopedFilter(tenant, 'user', { user: ownerUserId }))
    .select('companyName ownerName iban bankName businessEmail phone')
    .lean<{ companyName?: string | null; ownerName?: string | null; iban?: string | null; bankName?: string | null; businessEmail?: string | null; phone?: string | null } | null>();
  let companyName = profile?.companyName?.trim() || '';
  if (!companyName && tenant.companyId) {
    const company = await Company.findOne({ _id: tenant.companyId }).select('name').lean<{ name?: string | null } | null>();
    companyName = company?.name?.trim() || '';
  }
  if (!companyName) companyName = profile?.ownerName?.trim() || '';

  const { totalPaid, totalAmount, remainingAmount } = await computePaidAndRemaining(
    tenant,
    invoice._id,
    invoice.totalIncludingTax,
    payableTotalOf(invoice)
  );

  return NextResponse.json({
    success: true,
    data: {
      invoiceId: String(invoice._id),
      invoiceNumber: invoice.invoiceNumber,
      status: invoice.status,
      totalAmount,
      depositAmount: Math.max(0, Math.round(invoice.depositAmount ?? 0)),
      totalPaid,
      remainingAmount,
      canPay: remainingAmount > 0 && invoice.status !== 'paid',
      onlinePayment,
      dueDate: invoice.dueDate ? new Date(invoice.dueDate).toISOString() : null,
      companyName,
      bank: {
        holder: companyName,
        iban: profile?.iban?.trim() || null,
        bankName: profile?.bankName?.trim() || null,
      },
      contact: { email: profile?.businessEmail?.trim() || null, phone: profile?.phone?.trim() || null },
    },
  });
}

export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    await ConnectDb();

    const { token } = await params;
    const invoice = await findInvoiceByPaymentToken(token);
    const tenant = invoice ? await resolveInvoiceTenantScope(invoice) : null;
    if (!invoice || !tenant || isTokenExpired(invoice.paymentTokenExpiry ?? null)) {
      return NextResponse.json({ message: createI18nKey("serverMessages.invalidOrExpiredPaymentLink") }, { status: 404 });
    }

    // Free trial: test invoices are never paid online.
    if (isTestInvoiceNumber(invoice.invoiceNumber) || (await isTrialFeatureBlocked(invoice.companyId, 'onlinePayments'))) {
      return NextResponse.json({ message: createI18nKey("serverMessages.paymentsAreNotAvailableForThisInvoice") }, { status: 422 });
    }

    const body = (await request.json().catch(() => ({}))) as TokenCheckoutBody;
    const paymentType = body.type;
    const requestedAmount =
      typeof body.amount === 'number' && Number.isFinite(body.amount)
        ? Math.max(0, Math.round(body.amount))
        : null;
    const requestedIdempotencyKey =
      typeof body.idempotencyKey === 'string' && body.idempotencyKey.trim()
        ? body.idempotencyKey.trim().slice(0, 120)
        : null;
    const locale = resolveLocaleFromRequest(request, { rawLocale: body.locale, fallback: 'fr' });

    if (paymentType !== 'full' && paymentType !== 'partial' && paymentType !== 'deposit') {
      return NextResponse.json({ message: createI18nKey("serverMessages.invalidPaymentType") }, { status: 400 });
    }

    const connect = await StripeConnect.findOne(
      scopedFilter(tenant, 'userId', { userId: await resolveCompanyOwnerUserId({ userId: invoice.userId, companyId: tenant.companyId }) })
    )
      .select('stripeAccountId chargesEnabled')
      .lean<{ stripeAccountId?: string; chargesEnabled?: boolean } | null>();

    if (!connect?.chargesEnabled || !connect?.stripeAccountId) {
      return NextResponse.json({ message: createI18nKey("serverMessages.paymentsAreNotAvailableForThisInvoice") }, { status: 422 });
    }

    const { totalPaid, remainingAmount } = await computePaidAndRemaining(tenant, invoice._id, invoice.totalIncludingTax, payableTotalOf(invoice));

    if (remainingAmount <= 0 || invoice.status === 'paid') {
      return NextResponse.json({ message: createI18nKey("serverMessages.invoiceIsAlreadyFullyPaid") }, { status: 422 });
    }

    const configuredDeposit = Math.max(0, Math.round(invoice.depositAmount ?? 0));
    const defaultAmount =
      paymentType === 'deposit'
        ? Math.min(configuredDeposit, remainingAmount)
        : paymentType === 'full'
          ? remainingAmount
          : 0;

    if (paymentType === 'partial' && requestedAmount === null) {
      return NextResponse.json({ message: createI18nKey("serverMessages.partialPaymentAmountIsRequired") }, { status: 400 });
    }

    if (paymentType === 'full' && requestedAmount !== null && requestedAmount !== remainingAmount) {
      return NextResponse.json({ message: createI18nKey("serverMessages.fullPaymentMustMatchRemainingBalance") }, { status: 422 });
    }

    const amount = requestedAmount ?? defaultAmount;

    if (requestedAmount !== null && requestedAmount > remainingAmount) {
      return NextResponse.json({ message: createI18nKey("serverMessages.requestedAmountExceedsRemainingBalance") }, { status: 422 });
    }

    if (amount <= 0) {
      return NextResponse.json({ message: createI18nKey("serverMessages.invoiceAmountMustBeGreaterThanZero") }, { status: 422 });
    }

    if (paymentType === 'partial' && amount >= remainingAmount) {
      return NextResponse.json({ message: createI18nKey("serverMessages.partialPaymentMustBeLessThanRemaining") }, { status: 422 });
    }

    const isSettlingAll = amount >= remainingAmount;
    const isConfiguredDeposit = totalPaid === 0 && amount === Math.min(configuredDeposit, remainingAmount) && configuredDeposit > 0;
    const recordedPaymentType: 'deposit' | 'full' | 'remaining_balance' = isSettlingAll
      ? 'full'
      : isConfiguredDeposit
        ? 'deposit'
        : 'remaining_balance';

    const label = getCheckoutLineItemLabel(locale, recordedPaymentType, invoice.invoiceNumber);

    const appUrl = process.env.NEXT_PUBLIC_APP_URL || request.nextUrl.origin;

    const checkoutSession = await stripe.checkout.sessions.create(
      {
        mode: 'payment',
        line_items: [
          {
            price_data: {
              currency: 'eur',
              unit_amount: amount,
              product_data: { name: label },
            },
            quantity: 1,
          },
        ],
        metadata: {
          invoiceId: String(invoice._id),
          paymentType: recordedPaymentType,
          paymentSource: 'invoice_token',
          paymentToken: token,
          companyId: String(tenant.companyId),
        },
        success_url: `${appUrl}/pay/${token}?status=success&session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${appUrl}/pay/${token}?status=cancelled`,
        payment_intent_data: {
          application_fee_amount: 0,
          transfer_data: { destination: connect.stripeAccountId },
        },
      },
      {
        idempotencyKey:
          requestedIdempotencyKey ??
          `invoice:${String(invoice._id)}:token:${recordedPaymentType}:${amount}:${remainingAmount}`,
      }
    );

    return NextResponse.json({ checkoutUrl: checkoutSession.url });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to create checkout session';
    return NextResponse.json({ message }, { status: 500 });
  }
}
