/**
 * M03/B3: the public ICS feed (/api/calendar/ics/[token], route class public-token): unknown, malformed and revoked
 * tokens → 404; a suspended company's token → 404; a user's feed never shows events they cannot see nor another
 * company's data; 60 requests/hour per token → 429. Tokens for these checks are created for dedicated Alpha users.
 */
import { expect, test, type APIRequestContext } from "@playwright/test";

import { alpha, as, beta, gamma, send, type Role } from "../api/helpers";

async function newFeedPath(request: APIRequestContext, role: Role): Promise<string> {
  const response = await send(request, "POST", "/api/calendar/feed-token", as(alpha, role));
  expect(response.status()).toBe(201);
  return new URL((await response.json()).item.url).pathname;
}

test.describe("ICS feed (public token)", () => {
  test("unknown, malformed and revoked tokens → 404 without data", async ({ request }) => {
    for (const token of ["A".repeat(43), "short", "x".repeat(250), `${alpha.calendar.feedToken.slice(0, -1)}1`, "%24where"]) {
      const response = await send(request, "GET", `/api/calendar/ics/${token}`);
      expect(response.status(), token).toBe(404);
      expect(await response.text()).not.toContain("VCALENDAR");
    }
    const path = await newFeedPath(request, "secretary");
    expect((await send(request, "GET", path)).status()).toBe(200);
    await send(request, "DELETE", "/api/calendar/feed-token", as(alpha, "secretary"));
    expect((await send(request, "GET", path)).status()).toBe(404);
  });

  test("a suspended company's token → 404; the .ics suffix is accepted", async ({ request }) => {
    expect((await send(request, "GET", `/api/calendar/ics/${gamma.calendar.feedToken}`)).status()).toBe(404);
    expect((await send(request, "GET", `/api/calendar/ics/${alpha.calendar.feedToken}.ics`)).status()).toBe(200);
  });

  test("the technician's feed shows their appointments only and never another company's data", async ({ request }) => {
    const path = await newFeedPath(request, "technician");
    try {
      const body = await (await send(request, "GET", path)).text();
      expect(body).toContain(`UID:event-${alpha.calendar.appointment}@roby.lu`);
      expect(body).not.toContain(`event-${alpha.calendar.meeting}`);
      expect(body).not.toContain(`task_due-${alpha.tasks.upcoming}`);
      expect(body).not.toContain("invoice_due-");
      for (const marker of [beta.name, beta.calendar.appointment, beta.tasks.overdue]) expect(body).not.toContain(marker);
    } finally {
      await send(request, "DELETE", "/api/calendar/feed-token", as(alpha, "technician"));
    }
  });

  test("rate limit: 60 requests per hour per token, then 429 with Retry-After", async ({ request }) => {
    const path = await newFeedPath(request, "standard_user");
    try {
      for (let index = 0; index < 60; index += 1) {
        expect((await send(request, "GET", path)).status(), `request ${index + 1}`).toBe(200);
      }
      const limited = await send(request, "GET", path);
      expect(limited.status()).toBe(429);
      expect(Number(limited.headers()["retry-after"])).toBeGreaterThan(0);
    } finally {
      await send(request, "DELETE", "/api/calendar/feed-token", as(alpha, "standard_user"));
    }
  });
});
