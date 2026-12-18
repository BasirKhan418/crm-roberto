import { execSync } from 'node:child_process';

import cron from 'node-cron';
import dotenv from 'dotenv';

// Load env for local/PM2 execution on EC2.
dotenv.config({ path: '.env.local' });

dotenv.config();

const CRON_SECRET = process.env.CRON_SECRET;
const BASE_URL =
  process.env.CRON_TARGET_URL ||
  process.env.NEXT_PUBLIC_APP_URL ||
  'http://127.0.0.1:3000';

const ENDPOINT = `${BASE_URL.replace(/\/$/, '')}/api/cron/reminders`;

// Jobs this scheduler runs (comma list): reminders (daily invoice reminders 07:00 + 19:00 UTC), calendar (every
// minute), construction (every 5 min), delivery-risks (every 2 hours, M06), invoice-schedule (daily 06:00 Luxembourg, M07),
// licences (daily 06:15 Luxembourg, M09).
// Default: all. On Vercel Hobby, vercel.json only runs the daily invoice reminders (which also run the M07 daily passes),
// so an external scheduler sets CRON_SCHEDULER_JOBS=calendar,construction,delivery-risks,invoice-schedule,licences
// (docs/deployment/DEPLOYMENT.md §3).
const JOBS = new Set(
  (process.env.CRON_SCHEDULER_JOBS || 'reminders,calendar,construction,delivery-risks,invoice-schedule,licences')
    .split(',')
    .map((job) => job.trim())
    .filter(Boolean)
);

if (!CRON_SECRET) {
  console.error('[cron-reminders] Missing CRON_SECRET. Aborting scheduler startup.');
  process.exit(1);
}

// Client report 18 Dec 2026 (deployment): which commit this scheduler runs (same id as lib/build-stamp.ts).
function buildId() {
  const fromEnv = (process.env.BUILD_ID || '').trim();
  if (fromEnv) return fromEnv.slice(0, 8);
  try {
    return execSync('git rev-parse --short=8 HEAD', { stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000 }).toString().trim() || 'dev';
  } catch {
    return 'dev';
  }
}
console.info(`[cron-reminders] build ${buildId()}`);

async function triggerReminderCron(sourceLabel) {
  const startedAt = new Date().toISOString();

  try {
    const response = await fetch(ENDPOINT, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${CRON_SECRET}`,
        'x-cron-secret': CRON_SECRET,
        'user-agent': 'ec2-cron-reminders/1.0',
      },
    });

    const text = await response.text();
    let payload;

    try {
      payload = JSON.parse(text);
    } catch {
      payload = text;
    }

    if (!response.ok) {
      console.error('[cron-reminders] Request failed', {
        source: sourceLabel,
        startedAt,
        status: response.status,
        payload,
      });
      return;
    }

    console.info('[cron-reminders] Request succeeded', {
      source: sourceLabel,
      startedAt,
      status: response.status,
      payload,
    });
  } catch (error) {
    console.error('[cron-reminders] Network/Runtime failure', {
      source: sourceLabel,
      startedAt,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

// Same schedule as vercel.json: 07:00 UTC and 19:00 UTC.
if (JOBS.has('reminders')) {
  cron.schedule(
    '0 7 * * *',
    () => {
      void triggerReminderCron('daily-07-utc');
    },
    { timezone: 'UTC' }
  );

  cron.schedule(
    '0 19 * * *',
    () => {
      void triggerReminderCron('daily-19-utc');
    },
    { timezone: 'UTC' }
  );
}

// M03/B3: calendar appointment reminders + task due soon / overdue, every minute (not in vercel.json: Vercel Hobby
// only allows daily crons; on Vercel Pro it can be added there instead, see DEPLOYMENT.md).
const CALENDAR_ENDPOINT = `${BASE_URL.replace(/\/$/, '')}/api/cron/calendar-reminders`;

async function triggerCalendarCron() {
  const startedAt = new Date().toISOString();
  try {
    const response = await fetch(CALENDAR_ENDPOINT, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${CRON_SECRET}`,
        'x-cron-secret': CRON_SECRET,
        'user-agent': 'ec2-cron-calendar/1.0',
      },
    });
    const text = await response.text();
    if (!response.ok) {
      console.error('[cron-calendar] Request failed', { startedAt, status: response.status, payload: text.slice(0, 500) });
      return;
    }
    console.info('[cron-calendar] Request succeeded', { startedAt, status: response.status });
  } catch (error) {
    console.error('[cron-calendar] Network/Runtime failure', { startedAt, error: error instanceof Error ? error.message : String(error) });
  }
}

// QA A-01: every MINUTE, not every 15. A reminder is sent by the first run after (start − minutesBefore); with a
// 15-minute cadence a "5 minutes before" reminder for a 10:00 appointment (due 09:55) only left at 10:00. The pass is
// idempotent (conditional sentAt claim) and Redis-locked, so a one-minute cadence never double-sends.
const CALENDAR_SCHEDULE = '* * * * *';

if (JOBS.has('calendar')) {
  cron.schedule(
    CALENDAR_SCHEDULE,
    () => {
      void triggerCalendarCron();
    },
    { timezone: 'UTC' }
  );
}

// M05/B5: site reminders (push, email, optional SMS) every 5 minutes (not in vercel.json: Vercel Hobby only allows daily
// crons; on Vercel Pro it can be added there instead, see DEPLOYMENT.md).
const CONSTRUCTION_ENDPOINT = `${BASE_URL.replace(/\/$/, '')}/api/cron/construction-reminders`;

async function triggerConstructionCron() {
  const startedAt = new Date().toISOString();
  try {
    const response = await fetch(CONSTRUCTION_ENDPOINT, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${CRON_SECRET}`,
        'x-cron-secret': CRON_SECRET,
        'user-agent': 'ec2-cron-construction/1.0',
      },
    });
    const text = await response.text();
    if (!response.ok) {
      console.error('[cron-construction] Request failed', { startedAt, status: response.status, payload: text.slice(0, 500) });
      return;
    }
    console.info('[cron-construction] Request succeeded', { startedAt, status: response.status });
  } catch (error) {
    console.error('[cron-construction] Network/Runtime failure', { startedAt, error: error instanceof Error ? error.message : String(error) });
  }
}

if (JOBS.has('construction')) {
  cron.schedule(
    '*/5 * * * *',
    () => {
      void triggerConstructionCron();
    },
    { timezone: 'UTC' }
  );
}

// M06/B4: purchase-order delivery risks (overdue, needed before the expected date, short delivery), every 2 hours at
// minute 10 (M06-D2: never in vercel.json, Vercel Hobby refuses sub-daily crons; see DEPLOYMENT.md §3).
const DELIVERY_RISKS_ENDPOINT = `${BASE_URL.replace(/\/$/, '')}/api/cron/delivery-risks`;

async function triggerDeliveryRisksCron() {
  const startedAt = new Date().toISOString();
  try {
    const response = await fetch(DELIVERY_RISKS_ENDPOINT, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${CRON_SECRET}`,
        'x-cron-secret': CRON_SECRET,
        'user-agent': 'ec2-cron-delivery-risks/1.0',
      },
    });
    const text = await response.text();
    if (!response.ok) {
      console.error('[cron-delivery-risks] Request failed', { startedAt, status: response.status, payload: text.slice(0, 500) });
      return;
    }
    console.info('[cron-delivery-risks] Request succeeded', { startedAt, status: response.status });
  } catch (error) {
    console.error('[cron-delivery-risks] Network/Runtime failure', { startedAt, error: error instanceof Error ? error.message : String(error) });
  }
}

if (JOBS.has('delivery-risks')) {
  cron.schedule(
    '10 */2 * * *',
    () => {
      void triggerDeliveryRisksCron();
    },
    { timezone: 'UTC' }
  );
}

// M07/B5 (M07-D14): invoice-schedule proposals, daily at 06:00 Luxembourg time (planned invoicing steps due today become
// "proposed" + a notification to the managers; never an invoice). Idempotent: /api/cron/reminders runs the same pass.
const INVOICE_SCHEDULE_ENDPOINT = `${BASE_URL.replace(/\/$/, '')}/api/cron/invoice-schedule`;

async function triggerInvoiceScheduleCron() {
  const startedAt = new Date().toISOString();
  try {
    const response = await fetch(INVOICE_SCHEDULE_ENDPOINT, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${CRON_SECRET}`,
        'x-cron-secret': CRON_SECRET,
        'user-agent': 'ec2-cron-invoice-schedule/1.0',
      },
    });
    const text = await response.text();
    if (!response.ok) {
      console.error('[cron-invoice-schedule] Request failed', { startedAt, status: response.status, payload: text.slice(0, 500) });
      return;
    }
    console.info('[cron-invoice-schedule] Request succeeded', { startedAt, status: response.status });
  } catch (error) {
    console.error('[cron-invoice-schedule] Network/Runtime failure', { startedAt, error: error instanceof Error ? error.message : String(error) });
  }
}

if (JOBS.has('invoice-schedule')) {
  cron.schedule(
    '0 6 * * *',
    () => {
      void triggerInvoiceScheduleCron();
    },
    { timezone: 'Europe/Luxembourg' }
  );
}

// M09/B4 (M09-D10): licence pass (trial ended → past_due, grace, suspension, cancelled licences ending, renewal
// reminders), daily at 06:15 Luxembourg time. Idempotent: /api/cron/reminders runs the same pass (no vercel.json entry).
const LICENCES_ENDPOINT = `${BASE_URL.replace(/\/$/, '')}/api/cron/licences`;

async function triggerLicencesCron() {
  const startedAt = new Date().toISOString();
  try {
    const response = await fetch(LICENCES_ENDPOINT, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${CRON_SECRET}`,
        'x-cron-secret': CRON_SECRET,
        'user-agent': 'ec2-cron-licences/1.0',
      },
    });
    const text = await response.text();
    if (!response.ok) {
      console.error('[cron-licences] Request failed', { startedAt, status: response.status, payload: text.slice(0, 500) });
      return;
    }
    console.info('[cron-licences] Request succeeded', { startedAt, status: response.status });
  } catch (error) {
    console.error('[cron-licences] Network/Runtime failure', { startedAt, error: error instanceof Error ? error.message : String(error) });
  }
}

if (JOBS.has('licences')) {
  cron.schedule(
    '15 6 * * *',
    () => {
      void triggerLicencesCron();
    },
    { timezone: 'Europe/Luxembourg' }
  );
}

console.info('[cron-reminders] Scheduler started', {
  jobs: [...JOBS],
  endpoint: ENDPOINT,
  schedule: ['0 7 * * *', '0 19 * * *'],
  calendarEndpoint: CALENDAR_ENDPOINT,
  calendarSchedule: CALENDAR_SCHEDULE,
  constructionEndpoint: CONSTRUCTION_ENDPOINT,
  constructionSchedule: '*/5 * * * *',
  deliveryRisksEndpoint: DELIVERY_RISKS_ENDPOINT,
  deliveryRisksSchedule: '10 */2 * * *',
  invoiceScheduleEndpoint: INVOICE_SCHEDULE_ENDPOINT,
  invoiceScheduleSchedule: '0 6 * * * (Europe/Luxembourg)',
  licencesEndpoint: LICENCES_ENDPOINT,
  licencesSchedule: '15 6 * * * (Europe/Luxembourg)',
  timezone: 'UTC',
});
