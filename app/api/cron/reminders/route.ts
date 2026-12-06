import { NextRequest, NextResponse } from 'next/server';

import { runAmendmentExpiryPass } from '@/lib/cron/amendment-expiry-pass';
import { runInvoiceSchedulePass } from '@/lib/cron/invoice-schedule-pass';
import { runLicencePass } from '@/lib/cron/licence-pass';
import { runRecurrencePass } from '@/lib/cron/recurrence-pass';
import { runReminderPass } from '@/lib/cron/reminder-pass';
import { safeEqualSecret } from "@/lib/security/secret-compare";
import { runTrialPass } from '@/lib/cron/trial-pass';

function readCronSecret(request: NextRequest): string {
  const explicitSecret = request.headers.get('x-cron-secret')?.trim();
  if (explicitSecret) {
    return explicitSecret;
  }

  const authHeader = request.headers.get('authorization')?.trim();
  if (authHeader?.toLowerCase().startsWith('bearer ')) {
    return authHeader.slice(7).trim();
  }

  return '';
}

async function runCron(request: NextRequest) {
  const cronSecret = readCronSecret(request);

  if (!safeEqualSecret(cronSecret, process.env.CRON_SECRET || "")) {
    return NextResponse.json({ success: false, message: 'Unauthorized' }, { status: 401 });
  }

  try {
    console.info({ event: 'cron-run-start', timestamp: new Date().toISOString() });

    const reminder = await runReminderPass();
    const recurrence = await runRecurrencePass();
    // M07/B4 (M07-D14): sent amendments past their validity → expired (idempotent).
    const amendmentExpiry = await runAmendmentExpiryPass();
    // M07/B5 (M07-D14): daily invoice-schedule proposals (never issues an invoice; idempotent).
    const invoiceSchedule = (await runInvoiceSchedulePass()).totals;
    // M09/B4 (M09-D10): daily licence pass (trial end, grace, suspension, renewal reminders; idempotent).
    const licences = (await runLicencePass()).totals;
    // Universal free trial: reminders, expiry, retention, daily commercial snapshot (idempotent).
    const trials = (await runTrialPass()).totals;

    const totals = {
      reminder,
      recurrence,
      amendmentExpiry,
      invoiceSchedule,
      licences,
      trials,
    };

    console.info({ event: 'cron-run-end', timestamp: new Date().toISOString(), ...totals });

    return NextResponse.json({ success: true, totals }, { status: 200 });
  } catch (error) {
    return NextResponse.json({ success: false, message: `Error running cron reminders: ${String(error)}` }, { status: 500 });
  }
}

export const POST = runCron;
export const GET = runCron;
