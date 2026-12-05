import mongoose from 'mongoose';
import { NextRequest, NextResponse } from 'next/server';

import ConnectDb from '@/db/connectDb';
import Invoice from '@/db/models/Invoice';
import Payment from '@/db/models/Payment';
import ReminderSettings from '@/db/models/ReminderSettings';
import {
  evaluateLegalRecoveryEligibility,
  isLegalRecoveryCourtConfigured,
  LEGAL_RECOVERY_COURT_LOCATIONS,
  resolveClaimThresholdCents,
  resolveLegalRecoveryCourtConfig,
  type LegalRecoveryCourtLocation,
  type LegalRecoverySettings,
} from '@/lib/reminders/legal-recovery';
import { resolveCompanyOwnerUserId } from '@/db/repository/company-owner';
import { authorizeCompanyRoute } from '@/lib/company-route-access';
import { scopedFilter } from '@/lib/tenant';
import { createI18nKey } from "@/lib/i18n/messages";
import { unexpectedErrorMessage } from "@/lib/i18n/server-messages";

interface RouteParams {
  params: Promise<{ id: string }>;
}

type InvoiceDoc = {
  _id: mongoose.Types.ObjectId;
  userId: mongoose.Types.ObjectId;
  status?: 'unpaid' | 'partial_paid' | 'paid' | 'overdue';
  totalIncludingTax?: number | null;
  legalRecoveryCourtLocation?: LegalRecoveryCourtLocation | null;
  reminderState?: {
    level?: number | null;
    lateFeeAmount?: number | null;
    formalNoticeSentAt?: Date | null;
    formalNoticeDeadline?: Date | null;
    legalRecoveryInitiatedAt?: Date | null;
    legalRecoverySentToCourtAt?: Date | null;
    legalRecoveryRegisteredMailNumber?: string | null;
    legalRecoveryRegisteredMailDate?: Date | null;
  } | null;
};

export async function GET(_request: NextRequest, { params }: RouteParams) {
  try {
    const access = await authorizeCompanyRoute({ moduleKey: 'invoices', action: 'view' });
    if (!access.success) {
      return access.response;
    }
    const { user } = access;

    const { id } = await params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return NextResponse.json({ success: false, message: createI18nKey("serverMessages.invoiceNotFound") }, { status: 404 });
    }

    await ConnectDb();

    const invoice = await Invoice.findOne(scopedFilter(access.tenant, 'userId', { _id: id }))
      .select('_id userId status totalIncludingTax legalRecoveryCourtLocation reminderState')
      .lean<InvoiceDoc | null>();

    if (!invoice) {
      return NextResponse.json({ success: false, message: createI18nKey("serverMessages.invoiceNotFound") }, { status: 404 });
    }

    const [settingsDoc, totals] = await Promise.all([
      ReminderSettings.findOne(scopedFilter(access.tenant, 'userId', { userId: await resolveCompanyOwnerUserId({ userId: user.id, companyId: user.companyId }) })).lean<{
        legalRecovery?: LegalRecoverySettings | null;
      } | null>(),
      Payment.aggregate<{ _id: null; totalPaid: number }>([
        { $match: scopedFilter(access.tenant, 'userId', { invoiceId: invoice._id, status: 'succeeded' }) },
        { $group: { _id: null, totalPaid: { $sum: '$amount' } } },
      ]),
    ]);

    const totalPaid = Math.max(0, Math.round(totals[0]?.totalPaid ?? 0));
    const totalIncludingTax = Math.max(0, Math.round(invoice.totalIncludingTax ?? 0));
    const remainingAmount = Math.max(0, totalIncludingTax - totalPaid);
    const lateFeeAmount = Math.max(0, Math.round(invoice.reminderState?.lateFeeAmount ?? 0));
    const claimThresholdCents = resolveClaimThresholdCents(settingsDoc?.legalRecovery);

    const eligibility = evaluateLegalRecoveryEligibility({
      invoiceStatus: invoice.status ?? null,
      reminderLevel: invoice.reminderState?.level ?? 0,
      formalNoticeSentAt: invoice.reminderState?.formalNoticeSentAt ?? null,
      formalNoticeDeadline: invoice.reminderState?.formalNoticeDeadline ?? null,
      remainingAmountCents: remainingAmount + lateFeeAmount,
      claimThresholdCents,
    });

    const selectedCourtLocation = invoice.legalRecoveryCourtLocation ?? null;
    const selectedCourt = resolveLegalRecoveryCourtConfig(settingsDoc?.legalRecovery, selectedCourtLocation);
    const selectedCourtConfigured = selectedCourtLocation
      ? isLegalRecoveryCourtConfigured(selectedCourt)
      : false;

    const courts = LEGAL_RECOVERY_COURT_LOCATIONS.reduce<
      Record<LegalRecoveryCourtLocation, ReturnType<typeof resolveLegalRecoveryCourtConfig> & { configured: boolean }>
    >((accumulator, location) => {
      const court = resolveLegalRecoveryCourtConfig(settingsDoc?.legalRecovery, location);
      accumulator[location] = {
        ...court,
        configured: isLegalRecoveryCourtConfigured(court),
      };
      return accumulator;
    }, {
      luxembourg: { configured: false },
      esch_sur_alzette: { configured: false },
      diekirch: { configured: false },
    });

    return NextResponse.json({
      success: true,
      data: {
        eligible: eligibility.eligible,
        reason: eligibility.reason ?? null,
        warningReason: eligibility.warningReason ?? null,
        claimAmountCents: eligibility.claimAmountCents,
        claimThresholdCents: eligibility.claimThresholdCents,
        formalNoticeSentAt: invoice.reminderState?.formalNoticeSentAt ?? null,
        formalNoticeDeadline: invoice.reminderState?.formalNoticeDeadline ?? null,
        legalRecoveryInitiatedAt: invoice.reminderState?.legalRecoveryInitiatedAt ?? null,
        legalRecoverySentToCourtAt: invoice.reminderState?.legalRecoverySentToCourtAt ?? null,
        legalRecoveryRegisteredMailNumber: invoice.reminderState?.legalRecoveryRegisteredMailNumber ?? null,
        legalRecoveryRegisteredMailDate: invoice.reminderState?.legalRecoveryRegisteredMailDate ?? null,
        jurisdiction: settingsDoc?.legalRecovery?.jurisdiction ?? 'justice_of_peace',
        courtLocation: selectedCourtLocation,
        courtSelectionRequired: true,
        courtSelected: Boolean(selectedCourtLocation),
        courtConfigured: selectedCourtConfigured,
        selectedCourt,
        courts,
      },
    });
  } catch (error) {
    return NextResponse.json(
      { success: false, message: unexpectedErrorMessage(error, "Error evaluating legal recovery eligibility") },
      { status: 500 }
    );
  }
}
