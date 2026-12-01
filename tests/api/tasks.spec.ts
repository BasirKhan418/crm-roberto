/**
 * M03/B2: API contract of /api/tasks (01-TESTING-STRATEGY §4.3). Alpha only; tasks created here are soft-deleted
 * at the end, seeded tasks are only read. Seeded: overdue + dueToday (technician, in-progress project),
 * done (standard user), upcoming (manager, no project). Feature-off checks live in m02-feature-flags.spec.ts.
 */
import { expect, test, type APIRequestContext } from "@playwright/test";
import { z } from "zod";

import { alpha, as, beta, expectStatus, expectValidationError, send, UNKNOWN_ID, type Role } from "./helpers";

const person = z.object({ _id: z.string(), name: z.string() }).strict();
const taskSchema = z
  .object({
    _id: z.string(),
    companyId: z.string(),
    title: z.string(),
    status: z.enum(["todo", "in_progress", "blocked", "done", "cancelled"]),
    priority: z.enum(["low", "normal", "high", "urgent"]),
    assigneeId: z.string().nullable(),
    projectId: z.string().nullable(),
    dueDate: z.string().nullable(),
    createdBy: z.string(),
    assignee: person.nullable(),
    creator: person.nullable(),
    project: z.object({ _id: z.string(), number: z.string(), name: z.string() }).strict().nullable(),
    overdue: z.boolean(),
  })
  .passthrough();
const detailSchema = taskSchema.extend({
  comments: z.array(z.object({ _id: z.string(), authorId: z.string(), body: z.string(), createdAt: z.string() }).passthrough()),
  delegation: z.array(z.object({ toUserId: z.string(), at: z.string() }).passthrough()),
  related: z.object({ type: z.string(), _id: z.string(), label: z.string() }).strict().nullable(),
  users: z.record(z.string(), z.string()),
});
const listSchema = z
  .object({
    success: z.literal(true),
    items: z.array(taskSchema),
    pagination: z.object({ page: z.number(), limit: z.number(), total: z.number(), totalPages: z.number() }).strict(),
  })
  .strict();
const itemSchema = z.object({ success: z.literal(true), item: detailSchema }).strict();

async function newTask(request: APIRequestContext, body: Record<string, unknown> = {}, role: Role = "administrator") {
  const response = await send(request, "POST", "/api/tasks", as(alpha, role), { title: "API contract task", ...body });
  expect(response.status(), await response.text()).toBe(201);
  return itemSchema.parse(await response.json()).item;
}

async function removeTask(request: APIRequestContext, id: string) {
  await send(request, "DELETE", `/api/tasks/${id}`, as(alpha));
}

test.describe("GET /api/tasks", () => {
  test("401 without a session; 403 for the external accountant", async ({ request }) => {
    await expectStatus(await send(request, "GET", "/api/tasks"), 401);
    expect([401, 403]).toContain((await send(request, "GET", "/api/tasks", as(alpha, "external_accountant"))).status());
  });

  test("technician: assigneeId=me lists their tasks (overdue flagged), never the manager's unrelated task", async ({ request }) => {
    const mine = listSchema.parse(await (await send(request, "GET", "/api/tasks?assigneeId=me&limit=100", as(alpha, "technician"))).json());
    const byId = new Map(mine.items.map((item) => [item._id, item]));
    expect(byId.get(alpha.tasks.overdue)?.overdue).toBe(true);
    expect(byId.get(alpha.tasks.dueToday)?.overdue).toBe(false);
    expect(byId.get(alpha.tasks.overdue)?.project?._id).toBe(alpha.projects.inProgress);

    const all = listSchema.parse(await (await send(request, "GET", "/api/tasks?limit=100", as(alpha, "technician"))).json());
    const ids = all.items.map((item) => item._id);
    expect(ids).toContain(alpha.tasks.done); // same project team
    expect(ids).not.toContain(alpha.tasks.upcoming);

    const overdue = listSchema.parse(await (await send(request, "GET", "/api/tasks?overdue=true&limit=100", as(alpha))).json());
    expect(overdue.items.map((item) => item._id)).toContain(alpha.tasks.overdue);
    expect(overdue.items.every((item) => item.overdue)).toBe(true);
  });

  test("filters, limit cap 100, page beyond the end → empty items, bad query → 400", async ({ request }) => {
    const capped = listSchema.parse(await (await send(request, "GET", "/api/tasks?limit=500", as(alpha))).json());
    expect(capped.pagination.limit).toBe(100);
    const beyond = listSchema.parse(await (await send(request, "GET", "/api/tasks?page=999", as(alpha))).json());
    expect(beyond.items).toEqual([]);
    const done = listSchema.parse(await (await send(request, "GET", "/api/tasks?status=done,cancelled", as(alpha))).json());
    expect(done.items.every((item) => ["done", "cancelled"].includes(item.status))).toBe(true);
    const project = listSchema.parse(await (await send(request, "GET", `/api/tasks?projectId=${alpha.projects.inProgress}&limit=100`, as(alpha))).json());
    expect(project.items.map((item) => item._id).sort()).toEqual([alpha.tasks.overdue, alpha.tasks.dueToday, alpha.tasks.done].sort());
    await expectValidationError(await send(request, "GET", "/api/tasks?status=finished", as(alpha)), "status.0");
    await expectValidationError(await send(request, "GET", "/api/tasks?assigneeId=%7B%22%24gt%22%3A%22%22%7D", as(alpha)), "assigneeId");
  });
});

test.describe("POST /api/tasks", () => {
  test("401 / 403 read only / 400 invalid body / 403 technician assigning someone else / 400 foreign assignee", async ({ request }) => {
    await expectStatus(await send(request, "POST", "/api/tasks", {}, { title: "x" }), 401);
    await expectStatus(await send(request, "POST", "/api/tasks", as(alpha, "read_only"), { title: "x" }), 403);
    await expectValidationError(await send(request, "POST", "/api/tasks", as(alpha), { title: "" }), "title");
    await expectValidationError(await send(request, "POST", "/api/tasks", as(alpha), { title: "x", dueDate: "2026-12-01", startDate: "2026-12-05" }), "dueDate");
    await expectStatus(
      await send(request, "POST", "/api/tasks", as(alpha, "technician"), { title: "x", assigneeId: alpha.users.standard_user!.id }),
      403,
      "__i18n__:tasks.assignNotAllowed"
    );
    await expectValidationError(await send(request, "POST", "/api/tasks", as(alpha), { title: "x", assigneeId: beta.users.technician!.id }), "assigneeId");
    await expectValidationError(await send(request, "POST", "/api/tasks", as(alpha), { title: "x", projectId: beta.projects.inProgress }), "projectId");
  });

  test("201: todo, server-owned fields ignored, related record label", async ({ request }) => {
    const created = await newTask(request, {
      status: "done",
      companyId: beta.id,
      createdBy: beta.ownerUserId,
      assigneeId: alpha.users.technician!.id,
      projectId: alpha.projects.inProgress,
      relatedType: "client",
      relatedId: alpha.clients[0],
      priority: "urgent",
    });
    try {
      expect(created).toMatchObject({ status: "todo", companyId: alpha.id, createdBy: alpha.users.administrator!.id, priority: "urgent" });
      expect(created.assignee?._id).toBe(alpha.users.technician!.id);
      expect(created.related).toMatchObject({ type: "client", _id: alpha.clients[0] });
      expect(created.related?.label.length).toBeGreaterThan(0);
    } finally {
      await removeTask(request, created._id);
    }
  });
});

test.describe("/api/tasks/[id]", () => {
  test("404 for an unknown id, Beta's id, or a task the technician cannot see", async ({ request }) => {
    await expectStatus(await send(request, "GET", `/api/tasks/${UNKNOWN_ID}`, as(alpha)), 404);
    await expectStatus(await send(request, "GET", `/api/tasks/${beta.tasks.overdue}`, as(alpha)), 404);
    await expectStatus(await send(request, "GET", `/api/tasks/${alpha.tasks.upcoming}`, as(alpha, "technician")), 404);
    const seeded = itemSchema.parse(await (await send(request, "GET", `/api/tasks/${alpha.tasks.overdue}`, as(alpha, "technician"))).json()).item;
    expect(seeded.comments.map((comment) => comment._id)).toContain(alpha.tasks.comment);
    expect(seeded.users[alpha.users.manager!.id]).toBeTruthy();
  });

  test("PATCH updates and validates; DELETE needs tasks:delete (technician 403)", async ({ request }) => {
    const created = await newTask(request, {}, "technician");
    try {
      const patched = await send(request, "PATCH", `/api/tasks/${created._id}`, as(alpha, "technician"), { title: "Renamed", checklist: [{ label: "Step 1" }] });
      expect(patched.status()).toBe(200);
      expect(itemSchema.parse(await patched.json()).item).toMatchObject({ title: "Renamed", checklist: [{ label: "Step 1", done: false }] });
      await expectValidationError(await send(request, "PATCH", `/api/tasks/${created._id}`, as(alpha), { priority: "asap" }), "priority");
      await expectStatus(await send(request, "PATCH", `/api/tasks/${created._id}`, as(alpha, "technician"), { assigneeId: alpha.users.manager!.id }), 403);
      await expectStatus(await send(request, "DELETE", `/api/tasks/${created._id}`, as(alpha, "technician")), 403);
    } finally {
      await removeTask(request, created._id);
    }
    await expectStatus(await send(request, "GET", `/api/tasks/${created._id}`, as(alpha)), 404);
  });
});

test.describe("status, delegation, comments", () => {
  test("status: done sets completedAt, reopen clears it, invalid body 400", async ({ request }) => {
    const created = await newTask(request);
    try {
      await expectValidationError(await send(request, "POST", `/api/tasks/${created._id}/status`, as(alpha), { to: "finished" }), "to");
      const done = itemSchema.parse(await (await send(request, "POST", `/api/tasks/${created._id}/status`, as(alpha), { to: "done" })).json()).item;
      expect(done.completedAt).toBeTruthy();
      const reopened = itemSchema.parse(await (await send(request, "POST", `/api/tasks/${created._id}/status`, as(alpha), { to: "todo" })).json()).item;
      expect(reopened.completedAt).toBeNull();
    } finally {
      await removeTask(request, created._id);
    }
  });

  test("delegation: assignee may delegate, others 403, foreign user 400", async ({ request }) => {
    const created = await newTask(request, { assigneeId: alpha.users.technician!.id }, "technician");
    try {
      await expectStatus(await send(request, "POST", `/api/tasks/${created._id}/delegate`, as(alpha, "secretary"), { toUserId: alpha.users.secretary!.id }), 404);
      await expectValidationError(
        await send(request, "POST", `/api/tasks/${created._id}/delegate`, as(alpha, "technician"), { toUserId: beta.users.technician!.id }),
        "toUserId"
      );
      const response = await send(request, "POST", `/api/tasks/${created._id}/delegate`, as(alpha, "technician"), {
        toUserId: alpha.users.standard_user!.id,
        note: "Please take over",
      });
      expect(response.status()).toBe(200);
      const item = itemSchema.parse(await response.json()).item;
      expect(item.assigneeId).toBe(alpha.users.standard_user!.id);
      expect(item.delegation).toHaveLength(1);
      // The technician is no longer the assignee: only the creator rule keeps it visible, delegating again → 403.
      await expectStatus(await send(request, "POST", `/api/tasks/${created._id}/delegate`, as(alpha, "technician"), { toUserId: alpha.users.manager!.id }), 403);
    } finally {
      await removeTask(request, created._id);
    }
  });

  test("comments: 201 add, 403 edit by someone else, author edits and deletes", async ({ request }) => {
    const created = await newTask(request, { assigneeId: alpha.users.technician!.id });
    try {
      await expectValidationError(await send(request, "POST", `/api/tasks/${created._id}/comments`, as(alpha, "technician"), { body: "" }), "body");
      await expectStatus(await send(request, "POST", `/api/tasks/${created._id}/comments`, as(alpha, "read_only"), { body: "x" }), 403);
      const added = await send(request, "POST", `/api/tasks/${created._id}/comments`, as(alpha, "technician"), { body: "On my way" });
      expect(added.status()).toBe(201);
      const commentId = itemSchema.parse(await added.json()).item.comments[0]._id;
      const url = `/api/tasks/${created._id}/comments/${commentId}`;
      await expectStatus(await send(request, "PATCH", url, as(alpha), { body: "Hijack" }), 403);
      await expectStatus(await send(request, "PATCH", `/api/tasks/${created._id}/comments/${UNKNOWN_ID}`, as(alpha, "technician"), { body: "x" }), 404);
      const edited = itemSchema.parse(await (await send(request, "PATCH", url, as(alpha, "technician"), { body: "Arrived" })).json()).item;
      expect(edited.comments[0]).toMatchObject({ body: "Arrived" });
      const deleted = itemSchema.parse(await (await send(request, "DELETE", url, as(alpha, "technician"))).json()).item;
      expect(deleted.comments[0]).toMatchObject({ body: "[deleted]" });
    } finally {
      await removeTask(request, created._id);
    }
  });
});

test.describe("GET /api/tasks/supervision", () => {
  test("403 for standard user and technician; manager gets per-user counts and the overdue list", async ({ request }) => {
    await expectStatus(await send(request, "GET", "/api/tasks/supervision", as(alpha, "standard_user")), 403);
    await expectStatus(await send(request, "GET", "/api/tasks/supervision", as(alpha, "technician")), 403);
    await expectValidationError(await send(request, "GET", "/api/tasks/supervision?from=2026-12-02&to=2026-12-01", as(alpha, "manager")), "to");
    const response = await send(request, "GET", "/api/tasks/supervision", as(alpha, "manager"));
    expect(response.status()).toBe(200);
    const body = z
      .object({
        success: z.literal(true),
        item: z
          .object({
            period: z.object({ from: z.string(), to: z.string() }).strict(),
            today: z.object({ start: z.string(), end: z.string() }).strict(),
            users: z.array(
              z
                .object({
                  userId: z.string(),
                  name: z.string(),
                  open: z.number(),
                  inProgress: z.number(),
                  blocked: z.number(),
                  overdue: z.number(),
                  dueToday: z.number(),
                  doneInPeriod: z.number(),
                })
                .strict()
            ),
            unassignedOpen: z.number(),
            overdue: z.array(taskSchema),
          })
          .strict(),
      })
      .strict()
      .parse(await response.json());
    const technician = body.item.users.find((row) => row.userId === alpha.users.technician!.id);
    expect(technician?.overdue).toBeGreaterThanOrEqual(1);
    expect(technician?.dueToday).toBeGreaterThanOrEqual(1);
    expect(body.item.overdue.map((task) => task._id)).toContain(alpha.tasks.overdue);
  });
});

test.describe("GET /api/tasks/assignees (M03-D55)", () => {
  const assigneesSchema = z.object({ success: z.literal(true), items: z.array(person) }).strict();

  test("401 without a session; refused for the external accountant", async ({ request }) => {
    await expectStatus(await send(request, "GET", "/api/tasks/assignees"), 401);
    expect([401, 403]).toContain((await send(request, "GET", "/api/tasks/assignees", as(alpha, "external_accountant"))).status());
  });

  test("technician (no users:view) gets Alpha's active members, names only, never Beta's or the accountant", async ({ request }) => {
    const response = await send(request, "GET", "/api/tasks/assignees", as(alpha, "technician"));
    await expectStatus(response, 200);
    const body = assigneesSchema.parse(await response.json());
    const ids = body.items.map((item) => item._id);
    expect(ids).toEqual(expect.arrayContaining([alpha.users.manager!.id, alpha.users.standard_user!.id, alpha.users.technician!.id]));
    expect(ids).not.toContain(alpha.users.external_accountant!.id);
    expect(ids).not.toContain(beta.users.manager!.id);
  });
});
