/**
 * M05/T3: reminder-rule and cron contract gaps not covered by tests/api/reminders/reminders-api.spec.ts, on Alpha:
 * project overrides (full shape, 400 field paths, the override is scoped to its project) on a draft project of this
 * spec (deleted afterwards; never Alpha's seeded draft used by the reminders spec), and the construction-reminders
 * cron: 401 for GET and POST without a secret, with a wrong one (Bearer / x-cron-secret), with the secret in the query
 * string and with a CRM session instead of the secret; POST with the secret → 200 + totals. Role matrix + 401 of the
 * rule routes: t3-role-matrix.spec.ts.
 */
import { randomUUID } from "crypto";

import { expect, test } from "@playwright/test";
import { z } from "zod";

import { TEST_CRON_SECRET } from "../../setup/test-env";
import { alpha, as, expectStatus, expectValidationError, send } from "../helpers";

const ruleSchema = z
  .object({
    event: z.enum(["assignment_start", "assignment_departure", "checklist_incomplete"]),
    offsetsMinutes: z.array(z.number().int().min(5).max(2880)),
    channels: z.array(z.enum(["push", "email", "sms"])),
    recipients: z.enum(["assignees", "supervisor", "managers"]),
    isActive: z.boolean(),
    projectId: z.string().nullable(),
    inherited: z.boolean(),
  })
  .strict();
const projectRules = z.object({ success: z.literal(true), items: z.array(ruleSchema).length(3), smsEnabled: z.boolean() }).strict();
const RULE = { event: "assignment_departure", offsetsMinutes: [15, 45], channels: ["email", "email"], recipients: "assignees", isActive: false };

test.describe("project reminder rules", () => {
  test("override shape, scoped to its project, inherit restores; 400 field paths", async ({ request }) => {
    const created = await send(request, "POST", "/api/projects", as(alpha), { name: `T3 rules ${randomUUID()}`, clientId: alpha.clients[0] });
    expect(created.status()).toBe(201);
    const projectId = (await created.json()).item._id as string;
    const url = `/api/projects/${projectId}/reminder-rules`;
    const headers = as(alpha, "manager");
    try {
      const before = projectRules.parse(await (await send(request, "GET", url, headers)).json());
      expect(before.items.every((rule) => rule.inherited && rule.projectId === null)).toBe(true);

      const put = await send(request, "PUT", url, headers, { rules: [RULE] });
      await expectStatus(put, 200);
      const items = projectRules.parse(await put.json()).items;
      expect(items.find((rule) => rule.event === "assignment_departure")).toEqual({ ...RULE, offsetsMinutes: [45, 15], channels: ["email"], projectId, inherited: false });
      expect(items.filter((rule) => rule.inherited)).toHaveLength(2);
      // The company defaults and another project are untouched.
      const defaults = (await (await send(request, "GET", "/api/reminder-rules", headers)).json()).items as Array<{ event: string; projectId: string | null }>;
      expect(defaults.every((rule) => rule.projectId === null)).toBe(true);
      const other = projectRules.parse(await (await send(request, "GET", `/api/projects/${alpha.projects.inProgress}/reminder-rules`, headers)).json());
      expect(other.items.find((rule) => rule.event === "assignment_departure")?.projectId).not.toBe(projectId);

      const invalid: Array<[unknown, string]> = [
        [{}, "rules"],
        [{ rules: [] }, "rules"],
        [{ rules: [RULE, RULE] }, "rules"],
        [{ rules: [{ ...RULE, offsetsMinutes: [2881] }] }, "rules.0.offsetsMinutes.0"],
        [{ rules: [{ ...RULE, offsetsMinutes: [] }] }, "rules.0.offsetsMinutes"],
        [{ rules: [{ ...RULE, offsetsMinutes: [10, 20, 30, 40, 50, 60, 70] }] }, "rules.0.offsetsMinutes"],
        [{ rules: [{ ...RULE, channels: ["fax"] }] }, "rules.0.channels.0"],
        [{ rules: [{ ...RULE, recipients: "everyone" }] }, "rules.0.recipients"],
        [{ rules: [{ ...RULE, isActive: "yes" }] }, "rules.0.isActive"],
        [{ rules: [{ ...RULE, event: "task_due" }] }, "rules.0.event"],
      ];
      for (const [body, field] of invalid) await expectValidationError(await send(request, "PUT", url, headers, body), field);
      await expectValidationError(await send(request, "PUT", url, headers, { rules: [{ event: "task_due", inherit: true }] }), "rules.0.event");
      // The i18n message of the offending field, not a generic union error.
      const channel = await expectValidationError(await send(request, "PUT", url, headers, { rules: [{ ...RULE, channels: ["fax"] }] }), "rules.0.channels.0");
      expect(channel.errors[0].message).toBe("__i18n__:siteReminders.validation.invalidChannel");
      for (const [body, field] of invalid.slice(0, 3)) await expectValidationError(await send(request, "PUT", "/api/reminder-rules", headers, body), field);

      const reset = await send(request, "PUT", url, headers, { rules: [{ event: "assignment_departure", inherit: true }] });
      expect(projectRules.parse(await reset.json()).items.every((rule) => rule.inherited)).toBe(true);
    } finally {
      await send(request, "PUT", url, headers, { rules: [{ event: "assignment_departure", inherit: true }] });
      expect((await send(request, "DELETE", `/api/projects/${projectId}`, as(alpha))).status()).toBe(200);
    }
  });
});

test.describe("construction reminders cron", () => {
  const url = "/api/cron/construction-reminders";

  test("GET and POST → 401 without a secret, with a wrong one, with the secret in the query string or a CRM session", async ({ request }) => {
    const attempts: Array<[string, Record<string, string>]> = [
      [url, {}],
      [url, { authorization: "Bearer wrong" }],
      [url, { authorization: "Bearer " }],
      [url, { authorization: TEST_CRON_SECRET }],
      [url, { "x-cron-secret": "wrong" }],
      [url, { "x-cron-secret": `${TEST_CRON_SECRET}x` }],
      [`${url}?secret=${TEST_CRON_SECRET}`, {}],
      [`${url}?CRON_SECRET=${TEST_CRON_SECRET}`, {}],
      [url, as(alpha, "administrator")],
    ];
    for (const method of ["GET", "POST"] as const) {
      for (const [target, headers] of attempts) {
        const response = await request.fetch(target, { method, headers, maxRedirects: 0, failOnStatusCode: false });
        expect(response.status(), `${method} ${target} ${JSON.stringify(Object.keys(headers))}`).toBe(401);
        expect(await response.json()).toEqual({ success: false, message: "Unauthorized" });
      }
    }
  });

  test("POST with the secret (x-cron-secret) → 200 and the run's totals", async ({ request }) => {
    const response = await request.post(url, { headers: { "x-cron-secret": TEST_CRON_SECRET } });
    expect(response.status()).toBe(200);
    const totals = z
      .object({
        ran: z.boolean(),
        locked: z.boolean(),
        skippedLocked: z.boolean(),
        recovered: z.number().int().min(0),
        checklistQueued: z.number().int().min(0),
        claimed: z.number().int().min(0),
        sent: z.number().int().min(0),
        cancelled: z.number().int().min(0),
        retried: z.number().int().min(0),
        failed: z.number().int().min(0),
        stoppedEarly: z.boolean(),
        durationMs: z.number().min(0),
      })
      .strict();
    const body = z.object({ success: z.literal(true), totals }).strict().parse(await response.json());
    expect(body.totals.ran).toBe(true);
  });
});
