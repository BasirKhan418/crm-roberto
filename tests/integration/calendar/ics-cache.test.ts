/**
 * M03-D71: GET /api/calendar/ics/[token] reuses a built feed for at most 60 s, but every request still checks the
 * token, the company and the feature first: a revoked token or a suspended company answers 404 at once, even with
 * a cached body.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { GET as icsRoute } from "@/app/api/calendar/ics/[token]/route";
import Company from "@/db/models/Company";
import { issueCalendarFeedToken, revokeCalendarFeedToken } from "@/db/repository/calendar";
import { ICS_CACHE_TTL_MS, resetIcsCache } from "@/lib/calendar/ics-cache";
import { resetMemoryRateLimits } from "@/lib/rate-limit";
import { makeCalendarEvent } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { request, seedTenant, type Tenant } from "../custom-fields/helpers";

let A: Tenant;
let token: string;
const NOW = new Date("2026-12-02T10:00:00.000Z");

async function fetchFeed(): Promise<{ status: number; body: string }> {
  const response = await icsRoute(request(`http://localhost/api/calendar/ics/${token}`), { params: Promise.resolve({ token }) });
  return { status: response.status, body: await response.text() };
}

async function addAppointment(title: string) {
  const event = await makeCalendarEvent({
    companyId: A.companyId,
    createdBy: A.admin.id,
    title,
    start: new Date(NOW.getTime() + 24 * 60 * 60 * 1000),
    attendeeUserIds: [A.admin.id],
  });
  return String(event._id);
}

beforeAll(startMongo);
afterAll(stopMongo);

beforeEach(async () => {
  await clearDb();
  resetIcsCache();
  resetMemoryRateLimits();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  A = await seedTenant("Alpha ICS cache");
  token = (await issueCalendarFeedToken({ companyId: A.companyId, userId: A.admin.id })).token;
});

afterEach(() => {
  vi.useRealTimers();
});

describe("ICS feed cache (M03-D71)", () => {
  it("serves the same body for 60 s, then rebuilds it with the new appointment", async () => {
    const first = await addAppointment("First visit");
    const initial = await fetchFeed();
    expect(initial.status).toBe(200);
    expect(initial.body).toContain(`UID:event-${first}@roby.lu`);

    const second = await addAppointment("Second visit");
    vi.setSystemTime(new Date(NOW.getTime() + ICS_CACHE_TTL_MS - 1_000));
    const cached = await fetchFeed();
    expect(cached.body).toBe(initial.body);
    expect(cached.body).not.toContain(`event-${second}`);

    vi.setSystemTime(new Date(NOW.getTime() + ICS_CACHE_TTL_MS + 1_000));
    const rebuilt = await fetchFeed();
    expect(rebuilt.body).toContain(`UID:event-${second}@roby.lu`);
  });

  it("a revoked token answers 404 immediately, even with a cached body", async () => {
    await addAppointment("Visit");
    expect((await fetchFeed()).status).toBe(200);
    await revokeCalendarFeedToken({ companyId: A.companyId, userId: A.admin.id });
    const response = await fetchFeed();
    expect(response.status).toBe(404);
    expect(response.body).not.toContain("VCALENDAR");
  });

  it("a suspended company or a Business Center switched off answers 404 immediately", async () => {
    expect((await fetchFeed()).status).toBe(200);
    await Company.updateOne({ _id: A.companyId }, { $set: { status: "suspended" } });
    expect((await fetchFeed()).status).toBe(404);
    await Company.updateOne({ _id: A.companyId }, { $set: { status: "active", "featureFlags.businessCenter": false } });
    expect((await fetchFeed()).status).toBe(404);
    await Company.updateOne({ _id: A.companyId }, { $set: { "featureFlags.businessCenter": true } });
    expect((await fetchFeed()).status).toBe(200);
  });

  it("another user's token gets their own feed, not the cached one", async () => {
    const adminOnly = await addAppointment("Admin only");
    expect((await fetchFeed()).body).toContain(`event-${adminOnly}`);
    token = (await issueCalendarFeedToken({ companyId: A.companyId, userId: A.technician.id })).token;
    const technicianFeed = await fetchFeed();
    expect(technicianFeed.status).toBe(200);
    expect(technicianFeed.body).not.toContain(`event-${adminOnly}`);
  });
});

