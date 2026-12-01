/**
 * M02/F6: workflow builder (/settings/workflows), record step control and list Step column/filter.
 * Alpha's seeded quote and supplier workflows stay active and unchanged. The save + activate flow builds a
 * "task" workflow (no task records before M03) on desktop-chrome only, because activating deactivates the
 * entity's other workflow and the 3 browser projects run in parallel (D41); it deactivates it afterwards.
 */
import type { APIRequestContext } from "@playwright/test";

import {
  authFile,
  expect,
  expectNoHorizontalScroll,
  expectToast,
  isMobileProject,
  seedIds,
  test,
} from "../fixtures";

const alpha = seedIds().companies.alpha;

async function deactivateTaskWorkflows(request: APIRequestContext) {
  const response = await request.get(
    "/api/workflows?entity=task&activeOnly=true",
  );
  if (!response.ok()) return;
  const items = ((await response.json()) as { items: Array<{ _id: string }> })
    .items;
  for (const item of items)
    await request.post(`/api/workflows/${item._id}/deactivate`);
}

test.describe("workflow builder", () => {
  test.use({ storageState: authFile("alpha", "administrator") });

  test("shows the seeded active quote workflow with its steps", async ({
    page,
  }, testInfo) => {
    await page.goto("/settings/workflows");
    await expect(page.getByTestId("wf-tab-quote")).toHaveAttribute(
      "aria-selected",
      "true",
    );
    const card = page.getByTestId("wf-active-card");
    await expect(card).toBeVisible();
    await expect(card.getByTestId("wf-stepper")).toContainText("To approve");
    await expect(card.getByTestId("wf-stepper")).toContainText("Approved");
    await expect(card.getByTestId("wf-stepper")).toContainText("Sent");
    await page.getByTestId("wf-tab-client").click();
    await expect(page.getByTestId("wf-empty")).toBeVisible();
    if (isMobileProject(testInfo.project.name))
      await expectNoHorizontalScroll(page);
  });

  test("validates the draft in the browser before saving", async ({
    page,
  }, testInfo) => {
    await page.goto("/settings/workflows");
    await page.getByTestId("wf-tab-client").click();
    await page.getByTestId("wf-create").click();
    const builder = page.getByTestId("wf-builder");
    await expect(builder).toBeVisible();
    // Default draft: 2 steps, one move. Leave the names empty and make step 2 non-final.
    await expect(
      builder.getByTestId("wf-transition-to_check-validated"),
    ).toBeChecked();
    await builder.getByTestId("wf-step-final-1").click();
    let posted = false;
    page.on("request", (request) => {
      if (
        request.method() === "POST" &&
        new URL(request.url()).pathname === "/api/workflows"
      )
        posted = true;
    });
    await builder.getByTestId("wf-save").click();
    const errors = page.getByTestId("wf-errors");
    await expect(errors).toBeVisible();
    await expect(errors).toContainText("Enter the name in English and French.");
    await expect(errors).toContainText(
      "Mark at least one step as a final step.",
    );
    expect(posted).toBe(false);
    if (isMobileProject(testInfo.project.name))
      await expectNoHorizontalScroll(page);
  });

  test("builds, saves and activates a workflow", async ({ page }, testInfo) => {
    test.skip(
      testInfo.project.name !== "desktop-chrome",
      "activation is global per entity: desktop-chrome only (D41)",
    );
    const name = `Task flow ${Date.now()}`;
    try {
      await page.goto("/settings/workflows");
      await page.getByTestId("wf-tab-task").click();
      await page.getByTestId("wf-create").click();
      const builder = page.getByTestId("wf-builder");
      await builder.getByTestId("wf-name-en").fill(name);
      await builder.getByTestId("wf-name-fr").fill(`${name} FR`);

      // Third step "Done" between the defaults: To check → Done (manager, comment) and Done → Validated.
      await builder.getByTestId("wf-add-step").click();
      await builder.getByTestId("wf-step-label-en-2").fill("Done");
      await builder.getByTestId("wf-step-label-fr-2").fill("Fait");
      await expect(builder.getByTestId("wf-step-key-2")).toHaveValue("done");
      await builder.getByTestId("wf-transition-to_check-done").click();
      await builder.getByTestId("wf-transition-done-validated").click();
      await builder.getByTestId("wf-rule-to_check-done-role-manager").click();
      await builder.getByTestId("wf-rule-to_check-done-comment").click();

      // Automation: notify the managers when a record is validated.
      await builder.getByTestId("wf-add-automation").click();
      await builder.getByTestId("wf-automation-0-role-manager").click();

      await builder.getByTestId("wf-save").click();
      await expectToast(page, "Workflow created. Activate it when ready.");

      const row = page.locator('li[data-testid^="wf-row-"]', { hasText: name });
      await expect(row).toBeVisible();
      await row.getByTestId("wf-activate").click();
      await page.getByTestId("wf-confirm").click();
      await expectToast(page, "Workflow activated.");
      const active = page.getByTestId("wf-active-card");
      await expect(active).toContainText(name);
      await expect(active.getByTestId("wf-stepper")).toContainText("Done");

      // Persisted: the API returns the saved rules.
      const saved = await page.request.get(
        "/api/workflows?entity=task&activeOnly=true",
      );
      const item = (
        (await saved.json()) as {
          items: Array<{
            name: { en: string };
            transitions: Array<{
              from: string;
              to: string;
              allowedRoles: string[];
              requireComment: boolean;
            }>;
            automations: Array<{ action: { roles: string[] } }>;
          }>;
        }
      ).items[0];
      expect(item.name.en).toBe(name);
      expect(item.transitions).toEqual(
        expect.arrayContaining([
          {
            from: "to_check",
            to: "done",
            allowedRoles: ["manager"],
            requireComment: true,
          },
        ]),
      );
      expect(item.automations[0].action.roles).toEqual(["manager"]);

      // Deactivate through the UI.
      await active.getByTestId("wf-deactivate").click();
      await page.getByTestId("wf-confirm").click();
      await expectToast(page, "Workflow deactivated.");
      await expect(page.getByTestId("wf-empty")).toBeVisible();
    } finally {
      await deactivateTaskWorkflows(page.request);
    }
  });
});

test.describe("workflow builder (read only)", () => {
  test.use({ storageState: authFile("alpha", "manager") });

  test("a manager sees the workflows without editing them", async ({
    page,
  }) => {
    await page.goto("/settings/workflows");
    await expect(page.getByTestId("wf-read-only")).toBeVisible();
    await expect(page.getByTestId("wf-active-card")).toBeVisible();
    await expect(page.getByTestId("wf-create")).toHaveCount(0);
    await expect(page.getByTestId("wf-activate")).toHaveCount(0);
    await expect(page.getByTestId("wf-deactivate")).toHaveCount(0);
  });
});

test.describe("record step control and Step column", () => {
  test.use({ storageState: authFile("alpha", "administrator") });

  test("moves a supplier to the next step and shows it in the history", async ({
    page,
  }, testInfo) => {
    const created = await page.request.post("/api/suppliers", {
      data: { fullName: `WF Supplier ${testInfo.project.name} ${Date.now()}` },
    });
    expect(created.status(), await created.text()).toBe(201);
    const supplierId = ((await created.json()) as { data: { _id: string } })
      .data._id;
    try {
      await page.goto(`/suppliers/${supplierId}`);
      const control = page.getByTestId("wf-control");
      await expect(control).toContainText("Internal step");
      await expect(control.getByTestId("wf-current")).toHaveText("To check");
      await control.getByTestId("wf-move").click();
      await page.getByTestId("wf-next-validated").click();
      await expectToast(page, "Moved to “Validated”.");
      await expect(control.getByTestId("wf-current")).toHaveText("Validated");
      // Final step: nothing more to offer.
      await expect(control.getByTestId("wf-move")).toHaveCount(0);

      await control.getByTestId("wf-history").click();
      const history = page.getByTestId("wf-history-list");
      await expect(history.getByTestId("wf-history-item")).toHaveCount(2);
      await expect(
        history.getByTestId("wf-history-item").first(),
      ).toContainText("To check → Validated");
      await expect(
        history.getByTestId("wf-history-item").first(),
      ).toContainText(`by ${alpha.users.administrator?.name}`);
      if (isMobileProject(testInfo.project.name))
        await expectNoHorizontalScroll(page);

      // Reload: persisted.
      await page.reload();
      await expect(page.getByTestId("wf-current")).toHaveText("Validated");
    } finally {
      await page.request.delete(`/api/suppliers/${supplierId}`);
    }
  });

  test("lists show a Step column and filter by step", async ({
    page,
  }, testInfo) => {
    const created = await page.request.post("/api/suppliers", {
      data: { fullName: `WF Filter ${testInfo.project.name} ${Date.now()}` },
    });
    expect(created.status()).toBe(201);
    const supplier = (
      (await created.json()) as { data: { _id: string; fullName: string } }
    ).data;
    try {
      await page.goto("/suppliers");
      await page.getByTestId("wf-filter").click();
      await page.getByTestId("wf-filter-step-to_check").click();
      await page.keyboard.press("Escape");
      await expect(page).toHaveURL(/workflowStep=to_check/);
      const search = page.getByPlaceholder(/Search/).first();
      await search.fill(supplier.fullName);
      await search.press("Enter");
      // Card view (default): the step badge under the title.
      await expect(page.getByText(supplier.fullName).first()).toBeVisible();
      await expect(page.getByTestId("wf-card-step").first()).toHaveText(
        "To check",
      );
      if (isMobileProject(testInfo.project.name)) {
        await expectNoHorizontalScroll(page);
      } else {
        // List view: a Step column.
        await page.getByRole("button", { name: "List view" }).click();
        await expect(page.getByTestId("wf-col-step")).toBeVisible();
        await expect(
          page
            .getByRole("row", { name: new RegExp(supplier.fullName) })
            .getByTestId("wf-cell-step"),
        ).toHaveText("To check");
        await page.getByRole("button", { name: "Card view" }).click();
      }

      // The Validated filter hides it.
      await page.getByTestId("wf-filter").click();
      await page.getByTestId("wf-filter-step-validated").click();
      await page.keyboard.press("Escape");
      await expect(page).toHaveURL(/workflowStep=validated/);
      await expect(page.getByText(supplier.fullName)).toHaveCount(0);
    } finally {
      await page.request.delete(`/api/suppliers/${supplier._id}`);
    }
  });
});
