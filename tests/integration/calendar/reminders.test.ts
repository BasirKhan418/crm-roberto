/**
 * M03/B3: calendar reminder pass: due reminders only, in-app (Notification + bell) and email (FR for a FR user),
 * idempotent on repeated AND concurrent runs, inactive companies skipped, task due soon once, task overdue once per
 * Europe/Luxembourg day; the cron route needs CRON_SECRET.
 */
import mongoose from "mongoose";
import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import ActivityLog from "@/db/models/Activity";
import CalendarEvent from "@/db/models/CalendarEvent";
import Company from "@/db/models/Company";
import Notification from "@/db/models/Notification";
import Task from "@/db/models/Task";
import { GET as cronRoute } from "@/app/api/cron/calendar-reminders/route";
import { runCalendarReminderPass } from "@/lib/calendar/reminder-pass";
import { clearOutbox, getOutbox } from "@/lib/testing/outbox";
import { makeCalendarEvent, makeTask, makeUser } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { request, seedTenant, type Tenant } from "../custom-fields/helpers";

let A: Tenant;
let B: Tenant;
let frUser: mongoose.Types.ObjectId;

const NOW = new Date("2026-12-01T08:50:00.000Z"); // 09:50 in Luxembourg
const minutes = (n: number) => n * 60 * 1000;

beforeAll(async () => {
  await startMongo();
});
afterAll(async () => {
  await stopMongo();
});
beforeEach(async () => {
  await clearDb();
  clearOutbox();
  A = await seedTenant("Alpha");
  B = await seedTenant("Beta");
  frUser = (await makeUser({ companyId: A.companyId, role: "technician", locale: "fr", email: "fr.tech@alpha.test" }))._id as mongoose.Types.ObjectId;
});
afterEach(() => {
  vi.useRealTimers();
});

describe("appointment reminders", () => {
  it("sends due reminders once: in-app + bell + email in the recipient's language; later reminders wait", async () => {
    const event = await makeCalendarEvent({
      companyId: A.companyId,
      createdBy: A.admin.id,
      title: "Réunion chantier",
      start: new Date(NOW.getTime() + minutes(10)),
      attendeeUserIds: [frUser],
      location: "Kirchberg",
      reminders: [
        { minutesBefore: 15, channels: ["in_app", "email"] },
        { minutesBefore: 5, channels: ["in_app"] },
      ],
    });

    const first = await runCalendarReminderPass(NOW);
    expect(first).toMatchObject({ eventReminders: 1, inApp: 2, emails: 2, failed: 0, skippedLocked: false });
    const row = await CalendarEvent.findOne({ _id: event._id }).lean();
    expect(row?.reminders[0].sentAt).toEqual(NOW);
    expect(row?.reminders[1].sentAt).toBeNull();

    const notifications = await Notification.find({ type: "calendar_reminder" }).lean();
    expect(notifications.map((item) => String(item.userId)).sort()).toEqual([A.admin.id, String(frUser)].sort());
    expect(notifications.find((item) => String(item.userId) === String(frUser))?.title).toBe("Rappel : Réunion chantier");
    expect(await ActivityLog.countDocuments({ action: "calendar_reminder", entityType: "calendar" })).toBe(2);

    const frMail = getOutbox().find((message) => message.to.includes("fr.tech@alpha.test"));
    // QA A-11: time left at the send time, plus the date and time.
    const plain = (value: string | null | undefined) => (value ?? "").replace(/[\u00a0\u202f]/g, " ");
    expect(plain(frMail?.subject)).toBe("Rappel : Réunion chantier · dans 10 minutes");
    expect(plain(frMail?.html)).toContain("Dans 10 minutes");
    expect(plain(frMail?.html)).toContain("« Réunion chantier » commence dans 10 minutes, le mardi 1 décembre 2026 à 10:00.");
    expect(frMail?.html).toContain("Quand\u202f:");
    expect(plain(frMail?.text)).toContain("commence dans 10 minutes");
    expect(plain(notifications.find((item) => String(item.userId) === String(frUser))?.message)).toBe("dans 10 minutes · mardi 1 décembre 2026 à 10:00");
    expect(frMail?.html).toContain("Kirchberg");
    expect(frMail?.html).toContain(`/calendar?event=${String(event._id)}`);
    const enMail = getOutbox().find((message) => message.to.includes(A.admin.email));
    expect(plain(enMail?.subject)).toBe("Reminder: Réunion chantier · in 10 minutes");
    expect(enMail?.html).toContain("“Réunion chantier” starts in 10 minutes, on Tuesday, 1 December 2026 at 10:00.");

    // Second run at the same time: nothing new. Five minutes before the start: the second reminder.
    expect(await runCalendarReminderPass(NOW)).toMatchObject({ eventReminders: 0, inApp: 0, emails: 0 });
    expect(await runCalendarReminderPass(new Date(NOW.getTime() + minutes(5)))).toMatchObject({ eventReminders: 1, inApp: 2, emails: 0 });
    expect(getOutbox()).toHaveLength(2);
  });

  it.each([
    ["reminder", 5],
    ["reminder", 15],
    ["appointment", 5],
    ["appointment", 15],
  ] as const)("QA A-01: a %s with a %i-minute reminder is sent at its due minute, not at the start", async (type, offset) => {
    // 10:00 Luxembourg start; with the one-minute cron the pass runs at every minute up to the start.
    const start = new Date("2026-12-01T09:00:00.000Z");
    await makeCalendarEvent({ companyId: A.companyId, createdBy: A.admin.id, type, title: `A-01 ${type}`, start, attendeeUserIds: [frUser], reminders: [{ minutesBefore: offset, channels: ["in_app", "email"] }] });
    const sentAtMinute: number[] = [];
    for (let minute = 20; minute >= 0; minute--) {
      const totals = await runCalendarReminderPass(new Date(start.getTime() - minutes(minute)));
      if (totals.eventReminders > 0) sentAtMinute.push(minute);
    }
    expect(sentAtMinute).toEqual([offset]);
    expect(await Notification.countDocuments({ type: "calendar_reminder" })).toBe(2);
    expect(getOutbox()).toHaveLength(2);
  });

  it("is idempotent when two runs race (fake timers: the pass reads the frozen clock)", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    await makeCalendarEvent({ companyId: A.companyId, createdBy: A.admin.id, start: new Date(NOW.getTime() + minutes(10)), reminders: [{ minutesBefore: 30, channels: ["in_app", "email"] }] });
    const runs = await Promise.all([runCalendarReminderPass(), runCalendarReminderPass(), runCalendarReminderPass()]);
    expect(runs.reduce((sum, run) => sum + run.eventReminders, 0)).toBe(1);
    expect(await Notification.countDocuments({ type: "calendar_reminder" })).toBe(1);
    expect(getOutbox()).toHaveLength(1);
  });

  it("is idempotent when concurrent runs each read their own clock (T5 root cause: `null` matched a missing array path)", async () => {
    // Real cron runs each pass a different `now`: with the old `reminders.<i>.sentAt: null` claim, every run won
    // (MongoDB also reads "<i>" as a field of each element, missing, and null matches missing). Found by E2E (e).
    for (let round = 0; round < 5; round++) {
      await CalendarEvent.deleteMany({});
      clearOutbox();
      const base = NOW.getTime() + round * minutes(60);
      await makeCalendarEvent({
        companyId: A.companyId,
        createdBy: A.admin.id,
        start: new Date(base + minutes(10)),
        reminders: [
          { minutesBefore: 15, channels: ["email"] },
          { minutesBefore: 12, channels: ["email"] },
        ],
      });
      const runs = await Promise.all([0, 3, 7, 11].map((ms) => runCalendarReminderPass(new Date(base + ms))));
      expect(runs.reduce((sum, run) => sum + run.eventReminders, 0)).toBe(2);
      expect(getOutbox()).toHaveLength(2);
    }
  });

  it("skips suspended companies, Business Center off, deleted events and events that started over 24 h ago", async () => {
    await makeCalendarEvent({ companyId: B.companyId, createdBy: B.admin.id, start: new Date(NOW.getTime() + minutes(5)), reminders: [{ minutesBefore: 15, channels: ["in_app"] }] });
    await Company.updateOne({ _id: B.companyId }, { $set: { "featureFlags.businessCenter": false } });
    const deleted = await makeCalendarEvent({ companyId: A.companyId, createdBy: A.admin.id, start: new Date(NOW.getTime() + minutes(5)), reminders: [{ minutesBefore: 15, channels: ["in_app"] }] });
    await CalendarEvent.updateOne({ _id: deleted._id }, { $set: { deletedAt: NOW } });
    await makeCalendarEvent({ companyId: A.companyId, createdBy: A.admin.id, start: new Date(NOW.getTime() - minutes(60 * 25)), reminders: [{ minutesBefore: 15, channels: ["in_app"] }] });
    expect(await runCalendarReminderPass(NOW)).toMatchObject({ eventReminders: 0 });

    await Company.updateOne({ _id: B.companyId }, { $set: { "featureFlags.businessCenter": true, status: "suspended" } });
    expect(await runCalendarReminderPass(NOW)).toMatchObject({ eventReminders: 0 });
    expect(await Notification.countDocuments({})).toBe(0);
  });
});

describe("task reminders", () => {
  it("task_due_soon once for tasks due within 24 h; a new due date re-arms it", async () => {
    const soon = await makeTask({ companyId: A.companyId, createdBy: A.admin.id, assigneeId: frUser, title: "Commander", dueDate: new Date(NOW.getTime() + minutes(60 * 5)) });
    await makeTask({ companyId: A.companyId, createdBy: A.admin.id, assigneeId: frUser, dueDate: new Date(NOW.getTime() + minutes(60 * 30)) });
    await makeTask({ companyId: A.companyId, createdBy: A.admin.id, assigneeId: frUser, status: "done", dueDate: new Date(NOW.getTime() + minutes(60)) });
    expect(await runCalendarReminderPass(NOW)).toMatchObject({ dueSoon: 1 });
    expect(await runCalendarReminderPass(NOW)).toMatchObject({ dueSoon: 0 });
    const notification = await Notification.findOne({ type: "task_due_soon" }).lean();
    expect(notification?.title).toBe("Tâche bientôt à échéance : Commander");
    expect(String(notification?.userId)).toBe(String(frUser));
    await Task.updateOne({ _id: soon._id }, { $set: { dueSoonNotifiedAt: null } });
    expect(await runCalendarReminderPass(NOW)).toMatchObject({ dueSoon: 1 });
  });

  it("task_overdue once per Luxembourg day (23:30 UTC is already the next day in Luxembourg)", async () => {
    await makeTask({ companyId: A.companyId, createdBy: A.admin.id, assigneeId: frUser, dueDate: new Date("2026-11-30T12:00:00.000Z") });
    expect(await runCalendarReminderPass(NOW)).toMatchObject({ overdue: 1 });
    expect(await runCalendarReminderPass(new Date("2026-12-01T22:30:00.000Z"))).toMatchObject({ overdue: 0 }); // 23:30 Lux, same day
    expect(await runCalendarReminderPass(new Date("2026-12-01T23:30:00.000Z"))).toMatchObject({ overdue: 1 }); // 00:30 Lux, next day
    expect(await Notification.countDocuments({ type: "task_overdue" })).toBe(2);
  });
});

describe("cron route", () => {
  it("401 without the secret; 200 with it (Bearer or x-cron-secret)", async () => {
    expect((await cronRoute(request("/api/cron/calendar-reminders"))).status).toBe(401);
    const previous = process.env.CRON_SECRET;
    process.env.CRON_SECRET = "unit-secret";
    try {
      const wrong = new NextRequest("http://localhost/api/cron/calendar-reminders", { headers: { authorization: "Bearer nope" } });
      expect((await cronRoute(wrong)).status).toBe(401);
      const ok = await cronRoute(new NextRequest("http://localhost/api/cron/calendar-reminders", { headers: { "x-cron-secret": "unit-secret" } }));
      expect(ok.status).toBe(200);
      expect((await ok.json()).totals).toMatchObject({ eventReminders: 0, failed: 0 });
    } finally {
      process.env.CRON_SECRET = previous;
    }
  });
});
