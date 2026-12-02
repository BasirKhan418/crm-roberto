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

if (!CRON_SECRET) {
  console.error('[cron-reminders] Missing CRON_SECRET. Aborting scheduler startup.');
  process.exit(1);
}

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

// Match Vercel schedule: 07:00 UTC and 19:00 UTC.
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

// M03/B3: calendar appointment reminders + task due soon / overdue, every 15 minutes (same as vercel.json).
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

cron.schedule(
  '*/15 * * * *',
  () => {
    void triggerCalendarCron();
  },
  { timezone: 'UTC' }
);

// M05/B5: site reminders (push, email, optional SMS) every 5 minutes (same as vercel.json, which needs a Vercel plan
// that allows 5-minute crons; this EC2/PM2 scheduler is the fallback).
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

cron.schedule(
  '*/5 * * * *',
  () => {
    void triggerConstructionCron();
  },
  { timezone: 'UTC' }
);

console.info('[cron-reminders] Scheduler started', {
  endpoint: ENDPOINT,
  schedule: ['0 7 * * *', '0 19 * * *'],
  calendarEndpoint: CALENDAR_ENDPOINT,
  calendarSchedule: '*/15 * * * *',
  constructionEndpoint: CONSTRUCTION_ENDPOINT,
  constructionSchedule: '*/5 * * * *',
  timezone: 'UTC',
});
