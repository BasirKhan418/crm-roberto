/**
 * M03/B7: GET /api/sidebar contract (Alpha). Feature-off (no entries) is checked in m02-feature-flags.spec.ts;
 * a module without view permission is covered by tests/integration/business-center/sidebar-dashboard.test.ts
 * (role-matrix overrides would race with parallel specs here).
 */
import { expect, test } from "@playwright/test";
import { z } from "zod";

import { alpha, as, expectStatus, send } from "./helpers";

const sidebarSchema = z
  .object({
    success: z.literal(true),
    items: z.array(
      z.object({ key: z.enum(["projects", "tasks", "calendar", "documents"]), url: z.string(), badge: z.object({ open: z.number(), overdue: z.number() }).strict().optional() }).strict()
    ),
  })
  .strict();

async function myOpenTasks(request: Parameters<typeof send>[0], role: "technician" | "manager") {
  const open = await (await send(request, "GET", "/api/tasks?assigneeId=me&status=todo,in_progress,blocked&limit=1", as(alpha, role))).json();
  const overdue = await (await send(request, "GET", "/api/tasks?assigneeId=me&overdue=true&limit=1", as(alpha, role))).json();
  return { open: open.pagination.total as number, overdue: overdue.pagination.total as number };
}

test.describe("/api/sidebar", () => {
  test("401 without a session; the external accountant has no CRM session", async ({ request }) => {
    await expectStatus(await send(request, "GET", "/api/sidebar", {}), 401);
    expect([401, 403]).toContain((await send(request, "GET", "/api/sidebar", as(alpha, "external_accountant"))).status());
  });

  test("every CRM role with view sees the four entries in order", async ({ request }) => {
    for (const role of ["administrator", "manager", "standard_user", "secretary", "technician", "read_only"] as const) {
      const body = sidebarSchema.parse(await (await send(request, "GET", "/api/sidebar", as(alpha, role))).json());
      expect(body.items.map((item) => [item.key, item.url])).toEqual([
        ["projects", "/projects"],
        ["tasks", "/tasks"],
        ["calendar", "/calendar"],
        ["documents", "/documents"],
      ]);
      expect(body.items.filter((item) => item.badge).map((item) => item.key)).toEqual(["tasks"]);
    }
  });

  test("the tasks badge counts my open and overdue tasks (seed: technician overdue + due today)", async ({ request }) => {
    for (const role of ["technician", "manager"] as const) {
      await expect
        .poll(async () => {
          const expected = await myOpenTasks(request, role);
          const body = sidebarSchema.parse(await (await send(request, "GET", "/api/sidebar", as(alpha, role))).json());
          return JSON.stringify(body.items.find((item) => item.key === "tasks")!.badge) === JSON.stringify(expected);
        })
        .toBe(true);
    }
    const technician = sidebarSchema.parse(await (await send(request, "GET", "/api/sidebar", as(alpha, "technician"))).json());
    const badge = technician.items.find((item) => item.key === "tasks")!.badge!;
    expect(badge.open).toBeGreaterThanOrEqual(2);
    expect(badge.overdue).toBeGreaterThanOrEqual(1);
  });
});
