/**
 * M05/B5 (T3): reminder rules + dispatcher cron contract on Alpha (construction ON). Rules: 401, role matrix
 * (planning:manage = administrator / manager), response shape, PUT normalises + restores, 400 field paths, project
 * override + inherit, 404 unknown / Beta project. Cron: 401 without or with a wrong secret, 200 + totals shape.
 */
import { expect, test } from "@playwright/test";
import { z } from "zod";

import { TEST_CRON_SECRET } from "../../setup/test-env";
import { alpha, as, beta, expectStatus, expectValidationError, send, UNKNOWN_ID } from "../helpers";

const ruleSchema = z
  .object({
    event: z.enum(["assignment_start", "assignment_departure", "checklist_incomplete"]),
    offsetsMinutes: z.array(z.number().int().min(5).max(2880)),
    channels: z.array(z.enum(["push", "email", "sms"])),
    recipients: z.enum(["assignees", "supervisor", "managers"]),
    isActive: z.boolean(),
    projectId: z.string().nullable(),
    inherited: z.boolean().optional(),
  })
  .strict();
const rulesResponse = z.object({ success: z.literal(true), items: z.array(ruleSchema).length(3), smsEnabled: z.boolean() }).strict();
type Rule = z.infer<typeof ruleSchema>;
const bodyOf = (rules: Rule[]) => ({ rules: rules.map(({ event, offsetsMinutes, channels, recipients, isActive }) => ({ event, offsetsMinutes, channels, recipients, isActive })) });

test.describe("reminder rules", () => {
  test("401 without a session", async ({ request }) => {
    expect((await send(request, "GET", "/api/reminder-rules")).status()).toBe(401);
    expect((await send(request, "PUT", "/api/reminder-rules", {}, { rules: [] })).status()).toBe(401);
    expect((await send(request, "GET", `/api/projects/${alpha.projects.inProgress}/reminder-rules`)).status()).toBe(401);
  });

  test("only planning managers read and write the rules", async ({ request }) => {
    for (const role of ["administrator", "manager"] as const) {
      rulesResponse.parse(await (await send(request, "GET", "/api/reminder-rules", as(alpha, role))).json());
    }
    for (const role of ["standard_user", "secretary", "technician", "read_only"] as const) {
      expect((await send(request, "GET", "/api/reminder-rules", as(alpha, role))).status(), role).toBe(403);
      expect((await send(request, "PUT", "/api/reminder-rules", as(alpha, role), { rules: [] })).status(), role).toBe(403);
      expect((await send(request, "GET", `/api/projects/${alpha.projects.inProgress}/reminder-rules`, as(alpha, role))).status(), role).toBe(403);
    }
  });

  test("PUT saves normalised company defaults (restored afterwards); 400 with field paths", async ({ request }) => {
    const headers = as(alpha, "manager");
    const before = rulesResponse.parse(await (await send(request, "GET", "/api/reminder-rules", headers)).json()).items;
    try {
      const changed = before.map((rule) => (rule.event === "assignment_departure" ? { ...rule, offsetsMinutes: [30, 90, 30], isActive: true } : rule));
      const response = await send(request, "PUT", "/api/reminder-rules", headers, bodyOf(changed));
      await expectStatus(response, 200);
      const saved = rulesResponse.parse(await response.json()).items.find((rule) => rule.event === "assignment_departure");
      expect(saved).toMatchObject({ offsetsMinutes: [90, 30], isActive: true, projectId: null });

      await expectValidationError(await send(request, "PUT", "/api/reminder-rules", headers, { rules: [{ ...bodyOf(before).rules[0], offsetsMinutes: [3] }] }), "rules.0.offsetsMinutes.0");
      await expectValidationError(await send(request, "PUT", "/api/reminder-rules", headers, { rules: [{ ...bodyOf(before).rules[0], channels: [] }] }), "rules.0.channels");
      await expectValidationError(await send(request, "PUT", "/api/reminder-rules", headers, { rules: [{ ...bodyOf(before).rules[0], event: "task_due" }] }), "rules.0.event");
    } finally {
      await expectStatus(await send(request, "PUT", "/api/reminder-rules", headers, bodyOf(before)), 200);
    }
  });

  test("project override and inherit; unknown and Beta projects → 404", async ({ request }) => {
    const headers = as(alpha, "administrator");
    const url = `/api/projects/${alpha.projects.draft}/reminder-rules`;
    try {
      const put = await send(request, "PUT", url, headers, { rules: [{ event: "checklist_incomplete", offsetsMinutes: [45], channels: ["push", "email"], recipients: "managers", isActive: true }] });
      await expectStatus(put, 200);
      const items = rulesResponse.parse(await put.json()).items;
      expect(items.find((rule) => rule.event === "checklist_incomplete")).toMatchObject({ offsetsMinutes: [45], recipients: "managers", inherited: false, projectId: alpha.projects.draft });
      expect(items.find((rule) => rule.event === "assignment_start")).toMatchObject({ inherited: true, projectId: null });
    } finally {
      const reset = await send(request, "PUT", url, headers, { rules: [{ event: "checklist_incomplete", inherit: true }] });
      await expectStatus(reset, 200);
      expect(rulesResponse.parse(await reset.json()).items.every((rule) => rule.inherited === true)).toBe(true);
    }
    for (const id of [UNKNOWN_ID, beta.projects.inProgress, "not-an-id"]) {
      expect((await send(request, "GET", `/api/projects/${id}/reminder-rules`, headers)).status(), id).toBe(404);
      expect((await send(request, "PUT", `/api/projects/${id}/reminder-rules`, headers, { rules: [{ event: "assignment_start", inherit: true }] })).status(), id).toBe(404);
    }
  });
});

test.describe("construction reminders cron", () => {
  test("401 without or with a wrong secret", async ({ request }) => {
    expect((await request.get("/api/cron/construction-reminders")).status()).toBe(401);
    expect((await request.get("/api/cron/construction-reminders", { headers: { "x-cron-secret": "wrong" } })).status()).toBe(401);
    expect((await request.post("/api/cron/construction-reminders", { headers: { authorization: "Bearer wrong" } })).status()).toBe(401);
  });

  test("200 with the secret and the run's totals", async ({ request }) => {
    // A far-past clock (test-only asOf): nothing is due, so this run delivers nothing to the shared seed.
    const response = await request.get("/api/cron/construction-reminders?asOf=2020-01-01T00:00:00.000Z", { headers: { authorization: `Bearer ${TEST_CRON_SECRET}` } });
    expect(response.status()).toBe(200);
    const json = await response.json();
    expect(json.success).toBe(true);
    expect(Object.keys(json.totals).sort()).toEqual(["checklistQueued", "claimed", "cancelled", "durationMs", "failed", "locked", "ran", "recovered", "retried", "sent", "skippedLocked", "stoppedEarly"].sort());
    expect(json.totals).toMatchObject({ ran: true, claimed: 0 });
  });
});
