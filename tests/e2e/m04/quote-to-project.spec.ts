/**
 * M04/F4: accepted quote → project, work items tab, documents badges.
 *  - administrator: a quote validated from a tender is accepted → "Create project" (prefilled panel) → project page →
 *    Work items tab in the quote order with money → instructions edited → Documents tab shows the original tender
 *    badge and the submitted quote entry → the quote's button now reads "Open project" and the API is idempotent;
 *  - technician (team of the seeded PRJ-2026-004, no projectFinancials): work items without any money, read-only.
 * Records are created by the test itself (the seeded accepted quote is never converted, M04-D28).
 */
import { randomUUID } from "crypto";

import type { APIRequestContext } from "@playwright/test";

import {
  authFile,
  expect,
  expectNoHorizontalScroll,
  seedIds,
  test,
} from "../fixtures";
import { createTender, csvFile } from "./helpers";

const alpha = seedIds().companies.alpha;

/** Fills the unit prices (cents) of the quote's items by number, as the editor would, keeping every other field. */
async function priceQuote(
  request: APIRequestContext,
  quoteId: string,
  prices: Record<string, number>,
) {
  const current = (await (
    await request.get(`/api/quotes/${quoteId}`)
  ).json()) as {
    data: {
      lineItems: Array<Record<string, unknown> & { number: string | null }>;
    };
  };
  const lineItems = current.data.lineItems.map((line) =>
    line.number && prices[line.number] !== undefined
      ? {
          ...line,
          unitPriceExcludingTax: prices[line.number],
          baseUnitPriceExcludingTax: prices[line.number],
        }
      : line,
  );
  const response = await request.patch(`/api/quotes/${quoteId}`, {
    data: { lineItems },
  });
  expect(response.status(), await response.text()).toBe(200);
}

async function acceptQuote(request: APIRequestContext, quoteId: string) {
  for (const status of ["sent", "accepted"]) {
    const response = await request.patch(`/api/quotes/${quoteId}/status`, {
      data: { status },
    });
    expect(response.status(), await response.text()).toBe(200);
  }
}

test.describe("accepted quote → project (administrator)", () => {
  test.use({ storageState: authFile("alpha", "administrator") });

  test("create the project from the quote, work items in order, documents badges, Open project afterwards", async ({
    page,
  }) => {
    const csv = csvFile(`f4-${randomUUID()}.csv`, [
      "N°;Désignation;Unité;Quantité",
      "1;Terrassement;;",
      "1.1;Fouilles en pleine masse;m3;12,5",
      "1.2;Évacuation des terres;m3;3",
      "2;Maçonnerie;;",
      "2.1;Mur en blocs béton;m2;40",
    ]);
    const title = `F4 ${randomUUID()}`;
    const tenderId = await createTender(page.request, csv, {
      title,
      clientId: alpha.clients[0],
    });
    const validated = await page.request.post(
      `/api/tenders/${tenderId}/validate`,
      { data: { clientId: alpha.clients[0], defaultVatRate: 17 } },
    );
    expect(validated.status(), await validated.text()).toBe(201);
    const quote = (
      (await validated.json()) as {
        quote: { _id: string; quoteNumber: string };
      }
    ).quote;
    let projectId: string | null = null;
    try {
      await priceQuote(page.request, quote._id, {
        "1.1": 1840,
        "1.2": 2500,
        "2.1": 5500,
      });
      await acceptQuote(page.request, quote._id);

      await page.goto(`/quotes/${quote._id}`);
      const button = page.getByTestId("quote-create-project");
      await expect(button).toHaveAttribute("data-state", "create");
      await button.click();
      const panel = page.getByTestId("quote-project-panel");
      // Test report v3 I13: the chantier is named after the quote's subject (here the tender's title).
      await expect(panel.getByTestId("quote-project-name")).toHaveValue(title);
      await expect(panel.getByTestId("quote-project-status")).toHaveValue(
        "planned",
      );
      // Draft, so the test can delete the project afterwards (canDeleteProject: draft | cancelled).
      await panel.getByTestId("quote-project-status").selectOption("draft");
      const name = `F4 project ${randomUUID().slice(0, 8)}`;
      await panel.getByTestId("quote-project-name").fill(name);
      await panel
        .getByTestId("quote-project-supervisor")
        .selectOption(alpha.users.manager!.id);
      await panel
        .getByTestId(`quote-project-team-${alpha.users.technician!.id}`)
        .click();
      const created = page.waitForResponse((response) =>
        response.url().endsWith(`/api/quotes/${quote._id}/create-project`),
      );
      await panel.getByTestId("quote-project-submit").click();
      const response = await created;
      expect(response.status(), await response.text()).toBe(201);
      const project = (
        (await response.json()) as {
          project: { _id: string };
          workItemCount: number;
        }
      ).project;
      projectId = project._id;
      await expect(page).toHaveURL(new RegExp(`/projects/${project._id}`));
      await expect(
        page.locator("main main").getByTestId("project-title"),
      ).toHaveText(name);

      // Work items in the quote order, sections included, money shown to the administrator.
      await page.getByTestId("project-group-followUp").click();
      await page.getByTestId("project-tab-workItems").click();
      const tab = page.getByTestId("work-items-tab");
      const rows = tab.locator('[data-testid^="work-item-"][data-kind]');
      await expect(rows).toHaveCount(5);
      await expect(rows.nth(0)).toHaveAttribute("data-kind", "section");
      await expect(rows.nth(0)).toContainText("Terrassement");
      await expect(rows.nth(1)).toContainText("Fouilles en pleine masse");
      await expect(rows.nth(3)).toContainText("Maçonnerie");
      await expect(rows.nth(4)).toContainText("2.1");
      // 12.5 × 18.40 + 3 × 25 + 40 × 55 = 230 + 75 + 2200 = 2 505.00
      await expect(tab.getByTestId("work-items-total")).toContainText(
        "2,505.00",
      );

      const items = (await (
        await page.request.get(`/api/projects/${project._id}/work-items`)
      ).json()) as { items: Array<{ _id: string; kind: string }> };
      const firstItem = items.items.find((item) => item.kind === "item")!;
      await tab.getByTestId(`work-item-edit-${firstItem._id}`).click();
      const instructions = "Fouilles à 1,20 m. Prévoir blindage.";
      await page.getByTestId("work-item-instructions-input").fill(instructions);
      await page.getByTestId("work-item-save").click();
      await expect(
        tab.getByTestId(`work-item-instructions-${firstItem._id}`),
      ).toHaveText(instructions);
      await expectNoHorizontalScroll(page);

      // Documents tab: the original tender (badge) and the submitted quote (link entry, D23).
      await page.getByTestId("project-group-documents").click();
      await page.getByTestId("project-tab-documents").click();
      await expect(page.getByTestId("project-submitted-quote-link")).toHaveText(
        `Quote ${quote.quoteNumber}`,
      );
      await expect(
        page.locator('[data-testid^="doc-tender-original-"]').first(),
      ).toHaveText("Original tender");

      // The quote now opens its project; a second create call returns the same project.
      await page.goto(`/quotes/${quote._id}`);
      await expect(page.getByTestId("quote-create-project")).toHaveAttribute(
        "data-state",
        "open",
      );
      const again = await page.request.post(
        `/api/quotes/${quote._id}/create-project`,
        { data: {} },
      );
      expect(again.status()).toBe(200);
      expect(
        (await again.json()) as {
          project: { _id: string };
          alreadyExisted: boolean;
        },
      ).toMatchObject({ alreadyExisted: true, project: { _id: project._id } });
      await page.getByTestId("quote-create-project").click();
      await expect(page).toHaveURL(new RegExp(`/projects/${project._id}`));
      await expect(
        page.locator("main main").getByTestId("project-title"),
      ).toHaveText(name);
    } finally {
      // Alpha's quote list is shared (the M00 mobile list expects the seeded quotes on page 1): remove what we made.
      expect(
        (await page.request.delete(`/api/quotes/${quote._id}`)).status(),
      ).toBe(200);
      if (projectId)
        expect(
          (await page.request.delete(`/api/projects/${projectId}`)).status(),
        ).toBe(200);
    }
  });

  test("a draft quote offers no Create project button", async ({ page }) => {
    await page.goto(`/quotes/${alpha.quotes.draft}`);
    await expect(
      page
        .getByTestId("quote-structured-lines")
        .or(page.getByRole("table"))
        .first(),
    ).toBeVisible();
    await expect(page.getByTestId("quote-create-project")).toHaveCount(0);
  });
});

test.describe("work items for field staff (technician)", () => {
  test.use({ storageState: authFile("alpha", "technician") });

  test("work items without any price, read-only", async ({ page }) => {
    const projectId = alpha.quoteProject.project;
    const api = (await (
      await page.request.get(`/api/projects/${projectId}/work-items`)
    ).json()) as { items: Array<Record<string, unknown>> };
    expect(api.items.length).toBeGreaterThan(0);
    for (const item of api.items) {
      for (const key of [
        "unitPriceExcludingTax",
        "vatRate",
        "contractAmountExcludingTax",
      ])
        expect(item).not.toHaveProperty(key);
    }

    await page.goto(`/projects/${projectId}?tab=workItems`);
    const tab = page.getByTestId("work-items-tab");
    await expect(
      tab.locator('[data-testid^="work-item-"][data-kind]'),
    ).toHaveCount(api.items.length);
    await expect(tab.getByTestId("work-items-total")).toHaveCount(0);
    await expect(tab.locator('[data-testid^="work-item-edit-"]')).toHaveCount(
      0,
    );
    await expect(tab.locator('[data-testid^="work-item-status-"]')).toHaveCount(
      0,
    );
    await expect(page.locator("main").first()).not.toContainText("€");
    await expectNoHorizontalScroll(page);
  });
});
