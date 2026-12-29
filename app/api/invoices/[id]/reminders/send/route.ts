import mongoose from 'mongoose';
import { NextRequest, NextResponse } from 'next/server';

import ConnectDb from '@/db/connectDb';
import { resolveCompanyOwnerUserId } from '@/db/repository/company-owner';
import { withSendLock } from '@/db/repository/send-lock';
import { recordTrialEmails, trialEmailPrecheck } from '@/db/repository/trial';
import { appBaseUrl } from '@/lib/app-url';
import { authorizeCompanyRoute } from '@/lib/company-route-access';
import { createI18nKey } from "@/lib/i18n/messages";
import { unexpectedErrorMessage } from "@/lib/i18n/server-messages";
import type { ReminderLevel } from '@/lib/reminders/core';
import { sendManualReminder } from '@/lib/reminders/send-manual';
import { buildValidationError } from '@/utils/api/validation';
import { sendReminderBodySchema } from '@/validators/reminder-actions.schema';

interface RouteParams {
  params: Promise<{ id: string }>;
}

/**
 * POST /api/invoices/[id]/reminders/send: sends the reminder of the chosen level now.
 * Client report 18 Dec 2026 (I14): the work is in lib/reminders/send-manual.ts (shared with the dashboard quick
 * action); the text is rendered by the function the preview route uses, so preview = e-mail.
 */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const access = await authorizeCompanyRoute({ moduleKey: 'invoices', action: 'manage' });
    if (!access.success) {
      return access.response;
    }
    const { user } = access;
    const trialLimited = await trialEmailPrecheck(access.companyId);
    if (trialLimited) return trialLimited;
    const ownerUserId = await resolveCompanyOwnerUserId({ userId: user.id, companyId: user.companyId });

    const { id } = await params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return NextResponse.json({ success: false, message: createI18nKey("serverMessages.invoiceNotFound") }, { status: 404 });
    }

    const payload = await request.json();
    const parsed = sendReminderBodySchema.safeParse(payload);
    if (!parsed.success) {
      return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    }

    await ConnectDb();

    // Client report 27 Dec 2026: a second request while the reminder is being sent is refused, not sent twice.
    const send = await withSendLock('reminder', id, () =>
      sendManualReminder({
        tenant: access.tenant,
        companyId: access.companyId,
        actorUserId: user.id,
        ownerUserId: String(ownerUserId),
        userLocale: user.locale,
        invoiceId: id,
        input: { ...parsed.data, level: parsed.data.level as ReminderLevel },
        appUrl: appBaseUrl(request.nextUrl.origin),
      })
    );
    if (!send.ran) {
      return NextResponse.json({ success: false, code: 'already_sending', message: createI18nKey('sendDialog.errors.alreadySending') }, { status: 409 });
    }
    const { result } = send;
    if (result.status === 200) await recordTrialEmails(access.companyId);
    return NextResponse.json(result.body, { status: result.status });
  } catch (error) {
    return NextResponse.json({ success: false, message: unexpectedErrorMessage(error, "Error sending reminder") }, { status: 500 });
  }
}
