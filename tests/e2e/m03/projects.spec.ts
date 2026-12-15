/**
 * M03/F2: /projects list (filters, table/cards, board) and /projects/[id] (overview, status, links).
 *  - manager: seeded projects are listed and filtered by status; a new project is created for a client with the
 *    technician in the team, an existing quote of that client is linked (Links tab), the project moves on the
 *    board through the "Move to" menu, and an invalid move is refused;
 *  - technician: sees only the in-progress project (team member), no budget column and no "€" on the detail.
 * Each browser project creates (and deletes) its own project and quote.
 */
import type { APIRequestContext } from "@playwright/test";

import { TEST_BASE_URL } from "../../setup/test-env";
import { authFile, expect, expectNoHorizontalScroll, expectToast, isMobileProject, seedIds, test } from "../fixtures";

const alpha = seedIds().companies.alpha;
const CLIENT_ID = alpha.clients[1];

test.describe.configure({ mode: "serial" });

test.describe("projects (manager)", () => {
  test.use({ storageState: authFile("alpha", "manager") });

  let api: APIRequestContext;
  let clientName = "";
  let quote: { _id: string; quoteNumber: string };
  let created: { id: string; number: string } | null = null;

  test.beforeAll(async ({ playwright }, testInfo) => {
    api = await playwright.request.newContext({ baseURL: TEST_BASE_URL, storageState: authFile("alpha", "administrator") });
    const client = await api.get(`/api/clients/${CLIENT_ID}`);
    expect(client.status()).toBe(200);
    clientName = ((await client.json()) as { data: { client: { fullName: string } } }).data.client.fullName;
    const response = await api.post("/api/quotes", {
      data: { clientId: CLIENT_ID, lineItems: [{ name: `Project link ${testInfo.project.name}`, quantity: 1, unitPriceExcludingTax: 10000, vatRate: 17 }] },
    });
    expect(response.status(), await response.text()).toBe(201);
    quote = ((await response.json()) as { data: typeof quote }).data;
  });

  test.afterAll(async () => {
    if (created) {
      await api.delete(`/api/projects/${created.id}/links`, { data: { type: "quote", id: quote._id } });
      const status = await api.get(`/api/projects/${created.id}`);
      const current = ((await status.json()) as { item?: { status: string } }).item?.status;
      if (current && current !== "draft" && current !== "cancelled") await api.post(`/api/projects/${created.id}/status`, { data: { to: "cancelled" } });
      await api.delete(`/api/projects/${created.id}`);
    }
    if (quote?._id) await api.delete(`/api/quotes/${quote._id}`);
    await api.dispose();
  });

  test("lists the seeded projects and filters them by status", async ({ page }, testInfo) => {
    await page.goto("/projects");
    // The shell header repeats the page title as an <h1>: scope to the page content (the inner <main>), else the
    // locator matches 2 headings and only passes when it resolves before the header title renders (M03-D68).
    await expect(page.locator("main main").getByRole("heading", { level: 1, name: "Projects" })).toBeVisible();
    await expect(page.getByTestId("project-row-PRJ-2026-001")).toBeVisible();
    await expect(page.getByTestId("project-row-PRJ-2026-001")).toContainText(`${"Alpha"}`);

    if (isMobileProject(testInfo.project.name)) {
      await page.getByTestId("project-filters-open").click();
      await page.getByTestId("project-filters-panel").getByTestId("project-filter-status-completed").click();
      await page.getByRole("button", { name: "Show projects" }).click();
    } else {
      await page.getByTestId("project-filter-status-completed").click();
    }
    await expect(page.getByTestId("project-row-PRJ-2026-003")).toBeVisible();
    await expect(page.getByTestId("project-row-PRJ-2026-001")).toHaveCount(0);
    if (isMobileProject(testInfo.project.name)) await expectNoHorizontalScroll(page);
  });

  test("creates a project with the technician in the team and links an existing quote", async ({ page }, testInfo) => {
    const name = `E2E site ${testInfo.project.name}`;
    await page.goto("/projects");
    await page.getByTestId("project-create").click();
    await page.getByTestId("project-form-name").fill(name);
    await page.locator("#project-form-client-input").fill(clientName.slice(0, 6));
    await page.getByTestId("project-form-client").getByRole("button", { name: new RegExp(clientName) }).first().click();
    await page.getByTestId(`project-form-team-${alpha.users.technician!.id}`).click();
    await page.getByTestId("project-form-submit").click();

    await expect(page).toHaveURL(/\/projects\/[a-f0-9]{24}$/);
    const id = page.url().split("/").pop()!;
    const detail = await page.request.get(`/api/projects/${id}`);
    const item = ((await detail.json()) as { item: { number: string; teamUserIds: string[]; clientId: string } }).item;
    created = { id, number: item.number };
    expect(item.teamUserIds).toContain(alpha.users.technician!.id);
    expect(String(item.clientId)).toBe(CLIENT_ID);
    await expect(page.getByTestId("project-title")).toHaveText(name);
    await expect(page.getByTestId("project-team-list")).toContainText(alpha.users.technician!.name);

    // The tabs are grouped (report I2): the group first, then its tab.
    await page.getByTestId("project-group-documents").click();
    await page.getByTestId("project-tab-links").click();
    await page.getByTestId("project-link-existing").click();
    await page.getByTestId(`project-link-candidate-${quote._id}`).click();
    await expectToast(page, `${quote.quoteNumber} linked to the project.`);
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("project-links-quote")).toContainText(quote.quoteNumber);
    if (isMobileProject(testInfo.project.name)) await expectNoHorizontalScroll(page);
  });

  test("changes the status on the board and refuses an invalid move", async ({ page }, testInfo) => {
    test.skip(!created, "needs the project created above");
    await page.goto("/projects");
    await page.getByTestId("project-view-board").click();
    await expect(page.getByTestId("project-board-col-draft")).toBeVisible();
    const card = page.getByTestId(`project-card-${created!.number}`);
    await expect(page.getByTestId("project-board-col-draft").getByTestId(`project-card-${created!.number}`)).toBeVisible();
    await card.getByTestId(`project-move-${created!.number}`).click();
    await page.getByTestId(`project-move-${created!.number}-planned`).click();
    await expectToast(page, `${created!.number} moved to Planned.`);
    await expect(page.getByTestId("project-board-col-planned").getByTestId(`project-card-${created!.number}`)).toBeVisible();

    // Planned → Completed is not a valid transition: the menu does not offer it.
    await card.getByTestId(`project-move-${created!.number}`).click();
    await expect(page.getByTestId(`project-move-${created!.number}-completed`)).toHaveCount(0);
    await page.keyboard.press("Escape");
    if (isMobileProject(testInfo.project.name)) await expectNoHorizontalScroll(page);
  });

  test("changes the status from the overview select", async ({ page }) => {
    test.skip(!created, "needs the project created above");
    await page.goto(`/projects/${created!.id}`);
    await page.getByTestId("project-status-select").selectOption("in_progress");
    await expectToast(page, "Status changed to In progress.");
    await expect(page.getByTestId("project-status-select").locator("option")).toHaveText(["Change status…", "On hold", "Completed", "Cancelled"]);
  });
});

test.describe("projects (technician)", () => {
  test.use({ storageState: authFile("alpha", "technician") });

  test("sees only team projects, without amounts", async ({ page }, testInfo) => {
    await page.goto("/projects");
    await expect(page.getByTestId("project-row-PRJ-2026-001")).toBeVisible();
    await expect(page.getByTestId("project-row-PRJ-2026-002")).toHaveCount(0);
    await expect(page.getByTestId("project-row-PRJ-2026-003")).toHaveCount(0);
    await expect(page.getByTestId("project-create")).toHaveCount(0);
    await expect(page.getByRole("columnheader", { name: "Budget" })).toHaveCount(0);

    await page.goto(`/projects/${alpha.projects.inProgress}`);
    await expect(page.getByTestId("project-title")).toBeVisible();
    await expect(page.getByTestId("project-count-quotes")).toBeVisible();
    await expect(page.locator("main").first()).not.toContainText("€");
    // The tabs are grouped (report I2): the group first, then its tab.
    await page.getByTestId("project-group-documents").click();
    await page.getByTestId("project-tab-links").click();
    await expect(page.getByTestId("project-links-quote")).toBeVisible();
    await expect(page.locator("main").first()).not.toContainText("€");
    await expect(page.getByTestId("project-status-select")).toHaveCount(0);
    if (isMobileProject(testInfo.project.name)) await expectNoHorizontalScroll(page);
  });
});
