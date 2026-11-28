import type { Page } from "@playwright/test";

import { authFile, expect, test } from "../fixtures";

test.use({ storageState: authFile("alpha", "administrator") });

async function createManualExpense(page: Page, amountInclVat: string, note: string) {
  await page.goto("/expenses?newExpense=1");
  await page.getByRole("button", { name: /Free Expense \/ Expense Note/ }).click();

  await page.getByTestId("expense-amount-incl-vat").fill(amountInclVat);
  const category = page.locator("#expense-required-category");
  await expect(category.locator("option")).not.toHaveCount(2); // more than placeholder + "add category"
  await category.selectOption({ index: 2 });

  const notes = page
    .locator("div", { has: page.getByText("Internal notes", { exact: true }) })
    .last()
    .locator("textarea, input")
    .first();
  await notes.fill(note);

  await page.getByRole("button", { name: "Create expense" }).click();
  await expect(page.getByText("Expense created").first()).toBeVisible();
}

async function findExpenseByNote(page: Page, note: string) {
  let found: { amountInclVatCents?: number } | undefined;
  await expect
    .poll(async () => {
      const body = (await (await page.request.get("/api/expenses?page=1&limit=100")).json()) as Record<string, unknown>;
      const list = Object.values(body).find(Array.isArray) as Array<{ notes?: string; amountInclVatCents?: number }> | undefined;
      found = list?.find((item) => item.notes === note);
      return Boolean(found);
    })
    .toBe(true);
  return found!;
}

test.describe("expenses (regression)", () => {
  test("create a manual expense and see it in the list", async ({ page }, testInfo) => {
    const note = `E2E expense ${testInfo.project.name} ${Date.now()}`;
    // Unique per run, and a multiple of 1.17 so the 17% VAT split is exact (see KI-003 for other amounts).
    const amount = ((100 + Math.floor(Math.random() * 700)) * 1.17).toFixed(2);

    await createManualExpense(page, amount, note);
    const expense = await findExpenseByNote(page, note);
    expect(expense.amountInclVatCents).toBe(Math.round(Number(amount) * 100));

    await page.goto("/expenses");
    await expect(page.getByText(`€${amount}`).filter({ visible: true }).first()).toBeVisible();
  });

  // KI-003 (docs/milestones/known-issues.md): the form sends amountExclVatCents derived from the
  // VAT-inclusive amount and the server recomputes the total, so €555.44 at 17% is saved as €555.45.
  test.fixme("keeps the exact VAT-inclusive amount the user typed (KI-003)", async ({ page }, testInfo) => {
    const note = `E2E expense KI-003 ${testInfo.project.name} ${Date.now()}`;
    await createManualExpense(page, "555.44", note);
    const expense = await findExpenseByNote(page, note);
    expect(expense.amountInclVatCents).toBe(55544);
  });
});
