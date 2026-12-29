/**
 * M03/F3: /tasks (My tasks, All, Supervision), quick add + quick complete, the detail panel (?task=<id>) with
 * comments and delegation, and the project Tasks tab.
 *  - technician: the seeded overdue task is in the "Overdue" group; quick add (with its project) → quick complete,
 *    which keeps the task in sight with an Undo (test report C9);
 *  - technician: a task the manager assigned (due yesterday) is opened from ?task=, commented and delegated;
 *  - manager: supervision lists the technician with overdue tasks; clicking the row filters the All list.
 * Each browser project creates its own tasks and deletes them at the end (seeded tasks are only read; no task is
 * added to the seeded in-progress project, whose task list tests/api/tasks.spec.ts asserts).
 */
import type { APIRequestContext } from "@playwright/test";

import { pickRecord } from "../../setup/pick-record";
import { TEST_BASE_URL } from "../../setup/test-env";
import { authFile, expect, expectNoHorizontalScroll, expectToast, isMobileProject, seedIds, test } from "../fixtures";

const alpha = seedIds().companies.alpha;
const technician = alpha.users.technician!;
const standardUser = alpha.users.standard_user!;

function yesterday(): string {
  return new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

test.describe.configure({ mode: "serial" });

test.describe("tasks", () => {
  let admin: APIRequestContext;
  const created: string[] = [];
  let assigned: { _id: string; title: string };

  test.beforeAll(async ({ playwright }, testInfo) => {
    admin = await playwright.request.newContext({ baseURL: TEST_BASE_URL, storageState: authFile("alpha", "manager") });
    const response = await admin.post("/api/tasks", {
      data: { title: `Check scaffolding ${testInfo.project.name}`, assigneeId: technician.id, dueDate: yesterday(), priority: "high" },
    });
    expect(response.status(), await response.text()).toBe(201);
    assigned = ((await response.json()) as { item: typeof assigned }).item;
    created.push(assigned._id);
  });

  test.afterAll(async ({ playwright }) => {
    const owner = await playwright.request.newContext({ baseURL: TEST_BASE_URL, storageState: authFile("alpha", "administrator") });
    for (const id of created) await owner.delete(`/api/tasks/${id}`);
    await owner.dispose();
    await admin.dispose();
  });

  test.describe("technician", () => {
    test.use({ storageState: authFile("alpha", "technician") });

    test("sees the seeded overdue task under Overdue; quick add then quick complete", async ({ page }, testInfo) => {
      await page.goto("/tasks");
      await expect(page.getByText("Assign, delegate and follow up the work of the team.")).toBeVisible();
      await expect(page.getByTestId("task-group-overdue").getByTestId(`task-row-${alpha.tasks.overdue}`)).toBeVisible();
      await expect(page.getByTestId("task-group-overdue")).toContainText("Overdue");
      await expect(page.getByTestId("task-tab-supervision")).toHaveCount(0);

      const title = `Buy screws ${testInfo.project.name}`;
      const createdResponse = page.waitForResponse((response) => response.url().endsWith("/api/tasks") && response.request().method() === "POST");
      await page.getByTestId("task-new").click();
      await page.getByTestId("task-quick-add").fill(title);
      // Test report C9: quick add asks for the project (submit stays disabled until one is chosen). The technician
      // is on the team of the seeded "from quote" project, which no API test counts tasks on.
      await expect(page.getByTestId("task-quick-add-submit")).toBeDisabled();
      await expect(page.getByTestId("task-quick-add-hint")).toBeVisible();
      await pickRecord(page, "task-quick-add-project", alpha.quoteProject.project);
      await page.getByTestId("task-quick-add").press("Enter");
      const body = (await (await createdResponse).json()) as { item: { _id: string; assigneeId: string; projectId: string } };
      created.push(body.item._id);
      expect(body.item.assigneeId).toBe(technician.id);
      expect(body.item.projectId).toBe(alpha.quoteProject.project);
      await expectToast(page, "Task created.");
      await expect(page.getByTestId("task-group-noDate").getByTestId(`task-row-${body.item._id}`)).toBeVisible();
      // The active filters are listed above the tasks.
      await expect(page.getByTestId("tasks-active-filters")).toContainText("To do");
      await expect(page.getByTestId("tasks-done-hidden")).toBeVisible();

      await page.getByTestId(`task-complete-${body.item._id}`).click();
      await expectToast(page, "Task completed.");
      // Test report C9: the default filter shows open tasks, yet the task just ticked stays, struck through, under
      // "Done or cancelled", and the message offers to undo it.
      await expect(page.getByTestId("task-group-closed").getByTestId(`task-row-${body.item._id}`)).toBeVisible();
      await expect(page.getByTestId(`task-open-${body.item._id}`)).toHaveClass(/line-through/);
      await page.getByRole("button", { name: "Undo" }).click();
      await expectToast(page, "Task reopened.");
      await expect(page.getByTestId("task-group-noDate").getByTestId(`task-row-${body.item._id}`)).toBeVisible();
      if (isMobileProject(testInfo.project.name)) await expectNoHorizontalScroll(page);
    });

    test("opens a task from ?task=, comments and delegates it to a colleague", async ({ page }, testInfo) => {
      await page.goto(`/tasks?task=${assigned._id}`);
      const panel = page.getByTestId("task-detail");
      await expect(panel.getByRole("heading", { name: assigned.title })).toBeVisible();
      await expect(page.getByTestId("task-group-overdue").getByTestId(`task-row-${assigned._id}`)).toBeAttached();

      await panel.getByTestId("task-comment-input").fill("Scaffolding checked on the east side.");
      await panel.getByTestId("task-comment-submit").click();
      await expect(panel.getByTestId("task-comments")).toContainText("Scaffolding checked on the east side.");
      await expect(panel.getByTestId("task-comments")).toContainText(technician.name);

      await panel.getByTestId("task-delegate").click();
      await page.getByTestId("task-delegate-user").selectOption(standardUser.id);
      await page.getByTestId("task-delegate-submit").click();
      await expectToast(page, `Task delegated to ${standardUser.name}.`);
      // The task has no project: once delegated, the technician no longer sees it (D16), so the panel closes.
      await expect(panel).toBeHidden();
      await expect(page.getByTestId(`task-row-${assigned._id}`)).toHaveCount(0);
      const detail = (await (await admin.get(`/api/tasks/${assigned._id}`)).json()) as { item: { assigneeId: string; delegation: Array<{ fromUserId: string; toUserId: string }> } };
      expect(detail.item.assigneeId).toBe(standardUser.id);
      expect(detail.item.delegation.at(-1)).toMatchObject({ fromUserId: technician.id, toUserId: standardUser.id });
      if (isMobileProject(testInfo.project.name)) await expectNoHorizontalScroll(page);
    });
  });

  // M03/T5 (c): the new assignee gets a bell notification for the delegation above (serial file: runs after it).
  test.describe("delegated user", () => {
    test.use({ storageState: authFile("alpha", "standard_user") });

    test("sees the delegation in the bell and the task under My tasks", async ({ page }, testInfo) => {
      await page.goto("/tasks");
      await expect(page.getByTestId(`task-row-${assigned._id}`).first()).toBeVisible();
      await page.getByRole("button", { name: "Notifications", exact: true }).click();
      const menu = page.getByRole("menu");
      const entry = menu.getByRole("button").filter({ hasText: assigned.title }).first();
      await expect(entry).toBeVisible();
      await expect(entry).toContainText("Task delegated to you");
      if (isMobileProject(testInfo.project.name)) await expectNoHorizontalScroll(page);
    });
  });

  test.describe("manager", () => {
    test.use({ storageState: authFile("alpha", "manager") });

    test("supervision shows overdue work per person; a click filters the All list", async ({ page }, testInfo) => {
      await page.goto("/tasks");
      await page.getByTestId("task-tab-supervision").click();
      const row = page.getByTestId(`supervision-user-${technician.id}`);
      await expect(row).toBeVisible();
      await expect.poll(async () => Number(await page.getByTestId(`supervision-overdue-${technician.id}`).textContent())).toBeGreaterThanOrEqual(1);
      await expect(page.getByTestId("supervision-overdue-list")).toBeVisible();

      await row.getByRole("button", { name: `Show the tasks of ${technician.name}` }).click();
      await expect(page.getByTestId("task-person-filter")).toContainText(`Assigned to ${technician.name}`);
      await expect(page.getByTestId(`task-row-${alpha.tasks.overdue}`)).toBeVisible();
      if (isMobileProject(testInfo.project.name)) await expectNoHorizontalScroll(page);
    });

    test("the project Tasks tab lists the project's tasks and adds one to the project", async ({ page }) => {
      await page.goto(`/projects/${alpha.projects.inProgress}?tab=tasks`);
      await expect(page.getByTestId(`task-row-${alpha.tasks.overdue}`)).toBeVisible();
      // tests/api/tasks.spec.ts asserts the in-progress project's seeded tasks: add to the draft project instead.
      await page.goto(`/projects/${alpha.projects.draft}?tab=tasks`);
      const createdResponse = page.waitForResponse((response) => response.url().endsWith("/api/tasks") && response.request().method() === "POST");
      await page.getByTestId("task-new").click();
      await page.getByTestId("task-quick-add").fill("Order the windows");
      await page.getByTestId("task-quick-add").press("Enter");
      const body = (await (await createdResponse).json()) as { item: { _id: string; projectId: string } };
      created.push(body.item._id);
      expect(body.item.projectId).toBe(alpha.projects.draft);
      await expect(page.getByTestId(`task-row-${body.item._id}`)).toBeVisible();
      await page.getByTestId(`task-open-${body.item._id}`).click();
      await expect(page).toHaveURL(new RegExp(`task=${body.item._id}`));
      await expect(page.getByTestId("task-detail").getByRole("heading", { name: "Order the windows" })).toBeVisible();
    });
  });
});
