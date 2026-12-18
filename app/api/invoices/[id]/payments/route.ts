import mongoose from 'mongoose';
import { NextRequest, NextResponse } from 'next/server';

import ConnectDb from '@/db/connectDb';
import Invoice from '@/db/models/Invoice';
import Payment from '@/db/models/Payment';
import { createActivityLog } from '@/db/repository/activity';
import { syncClaimOfInvoice } from '@/db/repository/claim-billing';
import { authorizeCompanyRoute } from '@/lib/company-route-access';
import { invalidateConstructionDashboard } from '@/lib/construction/dashboard-cache';
import { payableTotalOf, type InvoiceRetention } from '@/lib/construction/retention';
import { isInvoicePastDue } from '@/lib/invoices/overdue';
import { sendPaymentReceiptForSucceededPayment } from '@/lib/payments/sendPaymentReceiptForSucceededPayment';
import { resolveStoredPaymentMethod } from '@/lib/payments';
import { type TenantScope, scopedFilter } from '@/lib/tenant';
import { createI18nKey } from "@/lib/i18n/messages";
import { resolveLocaleFromRequest } from "@/lib/i18n/locale";
import { unexpectedErrorMessage } from "@/lib/i18n/server-messages";

interface RouteParams {
  params: Promise<{ id: string }>;
}

function parseAmountToCents(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return null;
  }

  const cents = Math.round(value);
  if (cents <= 0) {
    return null;
  }

  return cents;
}

function parsePaidAtDate(value: unknown): Date | null {
  if (typeof value !== 'string' || value.trim().length === 0) {
    return null;
  }

  const parsed = new Date(value);
  if (!Number.isFinite(parsed.getTime())) {
    return null;
  }

  return parsed;
}

function isManualPayment(source: unknown, stripePaymentId: unknown): boolean {
  if (typeof source === 'string' && source.toLowerCase() === 'manual') {
    return true;
  }

  return typeof stripePaymentId === 'string' && stripePaymentId.startsWith('manual_');
}

function computeInvoiceStatus(invoiceTotal: number, totalPaid: number, dueDate?: Date | null): 'paid' | 'partial_paid' | 'unpaid' | 'overdue' {
  if (totalPaid >= invoiceTotal) {
    return 'paid';
  }

  if (isInvoicePastDue(dueDate)) {
    return 'overdue';
  }

  if (totalPaid > 0) {
    return 'partial_paid';
  }

  return 'unpaid';
}

function serializePayment(payment: Record<string, unknown>) {
  return {
    ...payment,
    _id: String(payment._id),
    invoiceId: String(payment.invoiceId),
    userId: String(payment.userId),
    source: isManualPayment(payment.source, payment.stripePaymentId) ? 'manual' : 'stripe',
  };
}

async function recomputeInvoiceState(tenant: TenantScope, userId: string, invoice: {
  invoiceNumber?: string | null;
  _id: mongoose.Types.ObjectId;
  totalIncludingTax?: number;
  retention?: InvoiceRetention | null;
  dueDate?: Date | null;
  status: 'draft' | 'paid' | 'partial_paid' | 'unpaid' | 'overdue';
  paymentToken?: string | null;
  paymentTokenExpiry?: Date | null;
}, paymentEvent?: { action: 'recorded' | 'updated' | 'deleted'; amount: number; previousAmount?: number | null }) {
  // M08/B3: every payment write of this route (POST / PATCH / DELETE) recomputes here → dashboard version bump.
  await invalidateConstructionDashboard(tenant.companyId);
  const totals = await Payment.aggregate<{ _id: null; paidTotal: number }>([
    {
      $match: scopedFilter(tenant, 'userId', {
        invoiceId: invoice._id,
        status: 'succeeded',
      }),
    },
    { $group: { _id: null, paidTotal: { $sum: '$amount' } } },
  ]);

  const totalPaid = Math.max(0, Math.round(totals[0]?.paidTotal ?? 0));
  const invoiceTotal = Math.max(0, Math.round(invoice.totalIncludingTax ?? 0));
  // Test report C6: a retenue de garantie still withheld is not due yet (paid = the net is paid).
  const payableTotal = payableTotalOf(invoice);
  invoice.status = computeInvoiceStatus(payableTotal, totalPaid, invoice.dueDate ?? null);
  const changes: Record<string, unknown> = { status: invoice.status };
  if (invoice.status === 'paid') {
    invoice.paymentToken = null;
    invoice.paymentTokenExpiry = null;
    changes.paymentToken = null;
    changes.paymentTokenExpiry = null;
  }
  // Only the payment fields change. The invoice is loaded with a few fields, so a full save() would re-run the
  // number and deposit checks without the fields they need (a TEST- or custom-pattern number failed them).
  await Invoice.updateOne(scopedFilter(tenant, 'userId', { _id: invoice._id }), { $set: changes });
  // Garage sector (§15): an insurance claim whose invoices are all paid is settled. Garage report 18 Dec 2026 (RG9):
  // each payment write is also written in the claim's history, with its amount.
  await syncClaimOfInvoice(tenant.companyId, invoice._id, userId, paymentEvent ?? null);

  return {
    totalPaid,
    invoiceTotal,
    remainingAmount: Math.max(0, payableTotal - totalPaid),
    invoiceStatus: invoice.status,
  };
}

/** "351,00 €" / "€351.00" for the messages of G7. */
function formatEurCents(cents: number, request: NextRequest): string {
  const locale = resolveLocaleFromRequest(request);
  return new Intl.NumberFormat(locale === 'en' ? 'en-GB' : 'fr-FR', { style: 'currency', currency: 'EUR' }).format(cents / 100);
}

export async function GET(_request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: 'invoices', action: 'view' });
    if (!auth.success) return auth.response;

    const { id } = await params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return NextResponse.json({ success: false, message: createI18nKey("serverMessages.invoiceNotFound") }, { status: 404 });
    }

    await ConnectDb();

    const invoice = await Invoice.findOne(scopedFilter(auth.tenant, 'userId', { _id: id })).select('_id userId').lean<{
      _id: mongoose.Types.ObjectId;
      userId: mongoose.Types.ObjectId;
    }>();
    if (!invoice) {
      return NextResponse.json({ success: false, message: createI18nKey("serverMessages.invoiceNotFound") }, { status: 404 });
    }

    const payments = await Payment.find(
      scopedFilter(auth.tenant, 'userId', {
        invoiceId: invoice._id,
        status: 'succeeded',
      })
    )
      .sort({ paidAt: -1, createdAt: -1 })
      .lean();

    return NextResponse.json({
      success: true,
      data: payments.map((payment) => serializePayment(payment as unknown as Record<string, unknown>)),
    });
  } catch (error) {
    return NextResponse.json({ success: false, message: unexpectedErrorMessage(error, "Error loading payments") }, { status: 500 });
  }
}

export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: 'invoices', action: 'manage' });
    if (!auth.success) return auth.response;

    const { id } = await params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return NextResponse.json({ success: false, message: createI18nKey("serverMessages.invoiceNotFound") }, { status: 404 });
    }

    const body = (await request.json().catch(() => ({}))) as {
      amount?: number;
      method?: string;
      customMethod?: string;
      paymentType?: 'full' | 'partial';
    };

    await ConnectDb();

    const invoice = await Invoice.findOne(scopedFilter(auth.tenant, 'userId', { _id: id })).select('_id userId companyId invoiceNumber totalIncludingTax retention invoiceKind creditedAmountExclTax creditedAmountInclTax totalExcludingTax depositAmount dueDate status paymentToken paymentTokenExpiry');
    if (!invoice) {
      return NextResponse.json({ success: false, message: createI18nKey("serverMessages.invoiceNotFound") }, { status: 404 });
    }

    if (invoice.status === 'paid') {
      return NextResponse.json({ success: false, message: createI18nKey("serverMessages.invoiceIsAlreadyMarkedAsPaid") }, { status: 409 });
    }

    // Client report 17 Dec 2026 (I8): a draft is not issued yet; nothing can be paid on it.
    if (invoice.status === 'draft') {
      return NextResponse.json({ success: false, code: 'invoice_draft', message: createI18nKey("invoices.draft.notIssued") }, { status: 409 });
    }

    const amount = typeof body.amount === 'number' && Number.isFinite(body.amount)
      ? Math.max(0, Math.round(body.amount))
      : payableTotalOf(invoice);

    const resolvedMethod = resolveStoredPaymentMethod(body.method, body.customMethod);
    if (!resolvedMethod.ok) {
      return NextResponse.json({ success: false, message: resolvedMethod.message }, { status: 400 });
    }

    const method = resolvedMethod.value;
    const invoiceOwnerId = String(invoice.userId);

    const existingTotals = await Payment.aggregate<{ _id: null; paidTotal: number }>([
      {
        $match: scopedFilter(auth.tenant, 'userId', {
          invoiceId: invoice._id,
          status: 'succeeded',
        }),
      },
      { $group: { _id: null, paidTotal: { $sum: '$amount' } } },
    ]);
    const alreadyPaid = Math.max(0, Math.round(existingTotals[0]?.paidTotal ?? 0));
    const finalInvoiceTotal = payableTotalOf(invoice);
    const configuredDeposit = Math.max(0, Math.round(invoice.depositAmount ?? 0));
    const remainingBeforePayment = Math.max(0, finalInvoiceTotal - alreadyPaid);
    // Garage QA report 18 Dec 2026 (G7): an amount above what remains is refused (it used to be cut to the remaining
    // amount and saved as a full payment without a word); the amount and type are recorded as entered.
    if (amount > remainingBeforePayment) {
      return NextResponse.json(
        {
          success: false,
          code: 'payment_above_remaining',
          message: createI18nKey("serverMessages.paymentAboveRemaining", { amount: formatEurCents(amount, request), remaining: formatEurCents(remainingBeforePayment, request) }),
          field: 'amount',
          details: { amount, remaining: remainingBeforePayment },
        },
        { status: 400 }
      );
    }
    const normalizedAmount = amount;
    const isSettlingAll = normalizedAmount >= remainingBeforePayment;
    const isExactConfiguredDeposit =
      alreadyPaid === 0 &&
      configuredDeposit > 0 &&
      normalizedAmount === Math.min(configuredDeposit, remainingBeforePayment);
    const recordedPaymentType: 'deposit' | 'full' | 'remaining_balance' =
      body.paymentType === 'partial'
        ? isExactConfiguredDeposit
          ? 'deposit'
          : 'remaining_balance'
        : isSettlingAll
          ? 'full'
          : isExactConfiguredDeposit
            ? 'deposit'
            : 'remaining_balance';

    const payment = await Payment.create({
      userId: invoiceOwnerId,
      // M01: a payment belongs to its invoice's company.
      companyId: invoice.companyId ?? auth.companyObjectId,
      invoiceId: invoice._id,
      stripePaymentId: `manual_${invoice._id}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      amount: normalizedAmount,
      currency: 'eur',
      type: recordedPaymentType,
      status: 'succeeded',
      method,
      source: 'manual',
      paidAt: new Date(),
    });

    const invoiceSnapshot = await recomputeInvoiceState(auth.tenant, auth.user.id, invoice, { action: 'recorded', amount: normalizedAmount });

    await createActivityLog(auth.user.id, {
      action: 'invoice_payment_received',
      entityType: 'invoice',
      entityName: invoice.invoiceNumber,
      entityId: String(invoice._id),
      metadata: {
        source: 'manual',
        amount: payment.amount,
        paymentType: payment.type,
        method: payment.method,
        invoiceStatus: invoiceSnapshot.invoiceStatus,
        totalPaid: invoiceSnapshot.totalPaid,
        invoiceTotal: finalInvoiceTotal,
        remainingAmount: invoiceSnapshot.remainingAmount,
      },
    });

    let receiptEmailResult: { sent: boolean; reason?: string } = { sent: false };
    try {
      receiptEmailResult = await sendPaymentReceiptForSucceededPayment({ paymentId: String(payment._id), companyId: auth.companyObjectId });
    } catch (receiptError) {
      console.error('Failed to send payment receipt:', receiptError);
    }

    return NextResponse.json({
      success: true,
      message: createI18nKey("serverMessages.paymentAddedSuccessfully"),
      data: {
        payment: serializePayment(payment.toObject() as unknown as Record<string, unknown>),
        receiptEmailSent: receiptEmailResult.sent,
        receiptEmailStatus: receiptEmailResult.reason ?? (receiptEmailResult.sent ? 'sent' : 'error'),
      },
    });
  } catch (error) {
    return NextResponse.json({ success: false, message: unexpectedErrorMessage(error, "Error creating payment") }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: 'invoices', action: 'manage' });
    if (!auth.success) return auth.response;

    const { id } = await params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return NextResponse.json({ success: false, message: createI18nKey("serverMessages.invoiceNotFound") }, { status: 404 });
    }

    const body = (await request.json().catch(() => ({}))) as {
      paymentId?: string;
      amount?: number;
      method?: string;
      customMethod?: string;
      paidAt?: string;
    };

    if (!body.paymentId || !mongoose.Types.ObjectId.isValid(body.paymentId)) {
      return NextResponse.json({ success: false, message: createI18nKey("serverMessages.paymentNotFound") }, { status: 404 });
    }

    const nextAmount = parseAmountToCents(body.amount);
    if (nextAmount === null) {
      return NextResponse.json({ success: false, message: createI18nKey("serverMessages.amountMustBeGreaterThanZero") }, { status: 400 });
    }

    const nextPaidAt = parsePaidAtDate(body.paidAt);
    if (!nextPaidAt) {
      return NextResponse.json({ success: false, message: createI18nKey("serverMessages.paymentDateIsInvalid") }, { status: 400 });
    }

    const resolvedMethod = resolveStoredPaymentMethod(body.method, body.customMethod);
    if (!resolvedMethod.ok) {
      return NextResponse.json({ success: false, message: resolvedMethod.message }, { status: 400 });
    }

    await ConnectDb();

    const invoice = await Invoice.findOne(scopedFilter(auth.tenant, 'userId', { _id: id })).select('_id userId invoiceNumber totalIncludingTax retention invoiceKind creditedAmountExclTax creditedAmountInclTax totalExcludingTax dueDate status paymentToken paymentTokenExpiry');
    if (!invoice) {
      return NextResponse.json({ success: false, message: createI18nKey("serverMessages.invoiceNotFound") }, { status: 404 });
    }

    const payment = await Payment.findOne(
      scopedFilter(auth.tenant, 'userId', {
        _id: body.paymentId,
        invoiceId: invoice._id,
        status: 'succeeded',
      })
    );

    if (!payment) {
      return NextResponse.json({ success: false, message: createI18nKey("serverMessages.paymentNotFound") }, { status: 404 });
    }

    if (!isManualPayment(payment.source, payment.stripePaymentId)) {
      return NextResponse.json({ success: false, message: createI18nKey("serverMessages.stripePaymentsCannotBeEditedManually") }, { status: 403 });
    }

    const previous = {
      amount: Math.max(0, Math.round(payment.amount ?? 0)),
      method: payment.method,
      paidAt: payment.paidAt,
    };

    // Garage QA report 18 Dec 2026 (G7): an edited payment cannot bring the payments above what the invoice asks.
    const others = await Payment.aggregate<{ _id: null; paidTotal: number }>([
      { $match: scopedFilter(auth.tenant, 'userId', { invoiceId: invoice._id, status: 'succeeded', _id: { $ne: payment._id } }) },
      { $group: { _id: null, paidTotal: { $sum: '$amount' } } },
    ]);
    const remainingForThisPayment = Math.max(0, payableTotalOf(invoice) - Math.max(0, Math.round(others[0]?.paidTotal ?? 0)));
    if (nextAmount > remainingForThisPayment) {
      return NextResponse.json(
        {
          success: false,
          code: 'payment_above_remaining',
          message: createI18nKey("serverMessages.paymentAboveRemaining", { amount: formatEurCents(nextAmount, request), remaining: formatEurCents(remainingForThisPayment, request) }),
          field: 'amount',
          details: { amount: nextAmount, remaining: remainingForThisPayment },
        },
        { status: 400 }
      );
    }

    const previousAmount = Math.max(0, Math.round(payment.amount ?? 0));
    payment.amount = nextAmount;
    payment.method = resolvedMethod.value;
    payment.paidAt = nextPaidAt;
    payment.source = 'manual';
    await payment.save();

    const invoiceSnapshot = await recomputeInvoiceState(auth.tenant, auth.user.id, invoice, { action: 'updated', amount: nextAmount, previousAmount });

    await createActivityLog(auth.user.id, {
      action: 'invoice_payment_updated',
      entityType: 'invoice',
      entityName: invoice.invoiceNumber,
      entityId: String(invoice._id),
      metadata: {
        source: 'manual',
        paymentId: String(payment._id),
        previousAmount: previous.amount,
        previousMethod: previous.method,
        previousPaidAt: previous.paidAt,
        amount: payment.amount,
        method: payment.method,
        paidAt: payment.paidAt,
        invoiceStatus: invoiceSnapshot.invoiceStatus,
        totalPaid: invoiceSnapshot.totalPaid,
        invoiceTotal: invoiceSnapshot.invoiceTotal,
        remainingAmount: invoiceSnapshot.remainingAmount,
      },
    });

    return NextResponse.json({
      success: true,
      message: createI18nKey("serverMessages.paymentUpdatedSuccessfully"),
      data: {
        payment: serializePayment(payment.toObject() as unknown as Record<string, unknown>),
        invoice: invoiceSnapshot,
      },
    });
  } catch (error) {
    return NextResponse.json({ success: false, message: unexpectedErrorMessage(error, "Error updating payment") }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: 'invoices', action: 'manage' });
    if (!auth.success) return auth.response;

    const { id } = await params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return NextResponse.json({ success: false, message: createI18nKey("serverMessages.invoiceNotFound") }, { status: 404 });
    }

    const body = (await request.json().catch(() => ({}))) as { paymentId?: string };
    if (!body.paymentId || !mongoose.Types.ObjectId.isValid(body.paymentId)) {
      return NextResponse.json({ success: false, message: createI18nKey("serverMessages.paymentNotFound") }, { status: 404 });
    }

    await ConnectDb();

    const invoice = await Invoice.findOne(scopedFilter(auth.tenant, 'userId', { _id: id })).select('_id userId invoiceNumber totalIncludingTax retention invoiceKind creditedAmountExclTax creditedAmountInclTax totalExcludingTax dueDate status paymentToken paymentTokenExpiry');
    if (!invoice) {
      return NextResponse.json({ success: false, message: createI18nKey("serverMessages.invoiceNotFound") }, { status: 404 });
    }

    const payment = await Payment.findOne(
      scopedFilter(auth.tenant, 'userId', {
        _id: body.paymentId,
        invoiceId: invoice._id,
        status: 'succeeded',
      })
    );

    if (!payment) {
      return NextResponse.json({ success: false, message: createI18nKey("serverMessages.paymentNotFound") }, { status: 404 });
    }

    if (!isManualPayment(payment.source, payment.stripePaymentId)) {
      return NextResponse.json({ success: false, message: createI18nKey("serverMessages.stripePaymentsCannotBeDeletedManually") }, { status: 403 });
    }

    const removedPayment = {
      paymentId: String(payment._id),
      amount: Math.max(0, Math.round(payment.amount ?? 0)),
      method: payment.method,
      paidAt: payment.paidAt,
      type: payment.type,
    };

    await payment.deleteOne();
    const invoiceSnapshot = await recomputeInvoiceState(auth.tenant, auth.user.id, invoice, { action: 'deleted', amount: removedPayment.amount });

    await createActivityLog(auth.user.id, {
      action: 'invoice_payment_deleted',
      entityType: 'invoice',
      entityName: invoice.invoiceNumber,
      entityId: String(invoice._id),
      metadata: {
        source: 'manual',
        ...removedPayment,
        invoiceStatus: invoiceSnapshot.invoiceStatus,
        totalPaid: invoiceSnapshot.totalPaid,
        invoiceTotal: invoiceSnapshot.invoiceTotal,
        remainingAmount: invoiceSnapshot.remainingAmount,
      },
    });

    return NextResponse.json({
      success: true,
      message: createI18nKey("serverMessages.paymentDeletedSuccessfully"),
      data: {
        invoice: invoiceSnapshot,
      },
    });
  } catch (error) {
    return NextResponse.json({ success: false, message: unexpectedErrorMessage(error, "Error deleting payment") }, { status: 500 });
  }
}
