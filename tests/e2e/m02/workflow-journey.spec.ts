/**
 * M02/T5(d): quote approval journey on Alpha's seeded workflow (To approve → Approved → Sent; approval by
 * administrator/manager with a required comment):
 *  - the secretary sees the internal step but no "Approved" option;
 *  - the manager approves with a comment; the history shows who, when and the comment;
 *  - an automation (added for the test, then removed) notifies the standard user, who sees it in the bell.
 * Each browser project uses its own quote. The automation part runs on desktop-chrome only: it edits the
 * shared seeded workflow and the 3 projects run in parallel (D41).
 */
import type { APIRequestContext } from "@playwright/test";

import { TEST_BASE_URL } from "../../setup/test-env";
import { authFile, expect, expectNoHorizontalScroll, expectToast, isMobileProject, seedIds, test } from "../fixtures";

const alpha = seedIds().companies.alpha;
const WORKFLOW_URL = `/api/workflows/${alpha.workflows.quote}`;

type Automation = Record<string, unknown>;

test.describe.configure({ mode: "serial" });

test.describe("quote approval journey", () => {
  let quote: { _id: string; quoteNumber: string };
  let admin: APIRequestContext;
  let originalAutomations: Automation[] | null = null;

  test.beforeAll(async ({ playwright }, testInfo) => {
    admin = await playwright.request.newContext({ baseURL: TEST_BASE_URL, storageState: authFile("alpha", "administrator") });
    if (testInfo.project.name === "desktop-chrome") {
      const current = await admin.get(WORKFLOW_URL);
      expect(current.status()).toBe(200);
      originalAutomations = ((await current.json()) as { item: { automations: Automation[] } }).item.automations;
      const patched = await admin.patch(WORKFLOW_URL, {
        data: {
          automations: [
            ...originalAutomations,
            { trigger: { onEnterStep: "approved" }, action: { type: "notify_users", userIds: [alpha.users.standard_user!.id] } },
          ],
        },
      });
      expect(patched.status(), await patched.text()).toBe(200);
    }
    const created = await admin.post("/api/quotes", {
      data: { clientId: alpha.clients[1], lineItems: [{ name: `Approval ${testInfo.project.name}`, quantity: 2, unitPriceExcludingTax: 15000, vatRate: 17 }] },
    });
    expect(created.status(), await created.text()).toBe(201);
    quote = ((await created.json()) as { data: typeof quote }).data;
  });

  test.afterAll(async () => {
    // Regression specs expect Alpha's seeded quotes on the first list page: remove the test quote.
    if (quote?._id) await admin.delete(`/api/quotes/${quote._id}`);
    if (originalAutomations) {
      const restored = await admin.patch(WORKFLOW_URL, { data: { automations: originalAutomations } });
      expect(restored.status(), await restored.text()).toBe(200);
    }
    await admin.dispose();
  });

  test.describe("secretary", () => {
    test.use({ storageState: authFile("alpha", "secretary") });

    test("sees the internal step but cannot approve", async ({ page }, testInfo) => {
      await page.goto(`/quotes/${quote._id}`);
      const control = page.getByTestId("wf-control");
      await expect(control).toContainText("Internal step");
      await expect(control.getByTestId("wf-current")).toHaveText("To approve");
      await expect(control.getByTestId("wf-no-next")).toBeVisible();
      await expect(control.getByTestId("wf-move")).toHaveCount(0);
      await expect(page.getByTestId("wf-next-approved")).toHaveCount(0);
      if (isMobileProject(testInfo.project.name)) await expectNoHorizontalScroll(page);
    });
  });

  test.describe("manager", () => {
    test.use({ storageState: authFile("alpha", "manager") });

    test("approves with a required comment; the history shows it", async ({ page }, testInfo) => {
      await page.goto(`/quotes/${quote._id}`);
      const control = page.getByTestId("wf-control");
      await expect(control.getByTestId("wf-current")).toHaveText("To approve");
      await control.getByTestId("wf-move").click();
      await page.getByTestId("wf-next-approved").click();

      // The comment is required.
      await page.getByTestId("wf-comment-submit").click();
      await expect(page.getByTestId("wf-comment-error")).toHaveText("A comment is required for this step.");
      await page.getByTestId("wf-comment").fill("Prices checked with the site manager");
      await page.getByTestId("wf-comment-submit").click();
      await expectToast(page, "Moved to “Approved”.");
      await expect(control.getByTestId("wf-current")).toHaveText("Approved");
      // The standard status is untouched (workflow steps never replace it).
      const detail = await page.request.get(`/api/quotes/${quote._id}`);
      expect(((await detail.json()) as { data: { status: string } }).data.status).toBe("draft");

      await control.getByTestId("wf-history").click();
      const latest = page.getByTestId("wf-history-list").getByTestId("wf-history-item").first();
      await expect(latest).toContainText("To approve → Approved");
      await expect(latest).toContainText(`by ${alpha.users.manager!.name}`);
      await expect(latest).toContainText("Prices checked with the site manager");
      if (isMobileProject(testInfo.project.name)) await expectNoHorizontalScroll(page);

      const status = await page.request.get(`/api/workflows/history?entity=quote&recordId=${quote._id}`);
      expect(((await status.json()) as { workflowStep: string }).workflowStep).toBe("approved");
    });
  });

  test.describe("notified user", () => {
    test.use({ storageState: authFile("alpha", "standard_user") });

    test("sees the automation notification in the bell", async ({ page }, testInfo) => {
      test.skip(testInfo.project.name !== "desktop-chrome", "the automation is added on desktop-chrome only (shared seeded workflow)");
      await page.goto("/quotes");
      await page.getByRole("button", { name: "Notifications", exact: true }).click();
      const item = page.getByRole("menu").getByText(quote.quoteNumber).first();
      await expect(item).toBeVisible();
      await expect(page.getByRole("menu")).toContainText("Quote moved to step “Approved”");
    });
  });
});
