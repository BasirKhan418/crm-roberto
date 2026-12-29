import type { Locator, Page } from "@playwright/test";

/** Client report 28 Dec 2026 UX-24: chooses a record in a searchable selector (it replaced `selectOption`). */
export async function pickRecord(scope: Page | Locator, testId: string, id: string): Promise<void> {
  await scope.getByTestId(testId).click();
  await scope.getByTestId(`${testId}-option-${id}`).click();
}
