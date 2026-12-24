import { NextRequest, NextResponse } from 'next/server';

import { resolveInvoiceRecipients } from '@/lib/invoices/recipient';
import { resolveCompanyOwnerUserId } from '@/db/repository/company-owner';
import { appBaseUrl } from '@/lib/app-url';
import { authorizeCompanyRoute } from '@/lib/company-route-access';
import { unexpectedErrorMessage } from '@/lib/i18n/server-messages';
import { normalizeLateFeeStages, type ReminderLevel } from '@/lib/reminders/core';
import { prepareManualReminder } from '@/lib/reminders/prepare';
import { buildValidationError } from '@/utils/api/validation';
import { sendReminderBodySchema } from '@/validators/reminder-actions.schema';

interface RouteParams {
  params: Promise<{ id: string }>;
}

/**
 * POST /api/invoices/[id]/reminders/preview (client report 18 Dec 2026, I14).
 * Returns the reminder exactly as POST …/reminders/send would send it now: same loader, same renderer
 * (lib/reminders/prepare.ts → lib/reminders/render.ts). The dialog shows this answer instead of computing its own.
 * Body: { level, locale?, subject?, body? } — subject/body are the templates being edited in the dialog.
 */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const access = await authorizeCompanyRoute({ moduleKey: 'invoices', action: 'manage' });
    if (!access.success) {
      return access.response;
    }
    const { user } = access;
    const ownerUserId = await resolveCompanyOwnerUserId({ userId: user.id, companyId: user.companyId });

    const { id } = await params;
    const parsed = sendReminderBodySchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    }

    const prepared = await prepareManualReminder({
      tenant: access.tenant,
      companyId: access.companyId,
      ownerUserId: String(ownerUserId),
      userLocale: user.locale,
      invoiceId: id,
      level: parsed.data.level as ReminderLevel,
      locale: parsed.data.locale,
      subject: parsed.data.subject,
      body: parsed.data.body,
      appUrl: appBaseUrl(request.nextUrl.origin),
    });
    if (!prepared.ok) {
      return NextResponse.json(prepared.body, { status: prepared.status });
    }

    const { rendered, settings, locale, companyName } = prepared;
    // Client report 24 Dec 2026 P2-09: to whom it goes, shown before the send.
    const recipients = await resolveInvoiceRecipients(prepared.invoice);
    const stage = normalizeLateFeeStages(settings.lateFee)[rendered.levelKey];
    const { __amountDueCents: _cents, ...variables } = rendered.vars;
    void _cents;

    return NextResponse.json(
      {
        success: true,
        data: {
          level: rendered.level,
          locale,
          heading: rendered.heading,
          subject: rendered.subject,
          body: rendered.body,
          variables: { ...variables, daysOverdue: String(variables.daysOverdue) },
          companyName,
          recipients,
          remainingAmountCents: rendered.remainingAmountCents,
          totalIncludingTaxCents: rendered.totalIncludingTaxCents,
          lateFeeAmountCents: rendered.lateFeeAmountCents,
          totalWithLateFeeCents: rendered.totalWithLateFeeCents,
          lateFeeConfigured: Boolean(stage?.enabled && stage.value > 0),
          daysOverdue: rendered.daysOverdue,
          overdue: rendered.overdue,
          daysUntilDue: rendered.daysUntilDue,
          legalDeadline: rendered.legalDeadline ? rendered.legalDeadline.toISOString() : null,
          paymentLink: rendered.paymentLink,
        },
      },
      { headers: { 'cache-control': 'no-store' } }
    );
  } catch (error) {
    return NextResponse.json({ success: false, message: unexpectedErrorMessage(error, 'Error building the reminder preview') }, { status: 500 });
  }
}
