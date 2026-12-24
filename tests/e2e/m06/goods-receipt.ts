/**
 * Client report 24 Dec 2026 P1-08 / P3-25: one window records a delivery (photo of the delivery note, condition,
 * quantities, signature). Shared by the screen and accessibility specs.
 */
import { expect, type Locator, type Page } from "@playwright/test";

/** 1 × 1 px PNG. */
const PHOTO = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");

export async function openGoodsReceipt(page: Page): Promise<Locator> {
  await page.getByTestId("po-goods-receipt-open").click();
  const dialog = page.getByTestId("goods-receipt-dialog");
  await expect(dialog.getByTestId("goods-receipt-submit")).toBeVisible();
  return dialog;
}

/** Photo, « complete », quantities per line id (the others: what remains) and the signature made of the name. */
export async function fillGoodsReceipt(dialog: Locator, quantities: Record<string, string> = {}): Promise<void> {
  await dialog.locator('input[type="file"]').first().setInputFiles({ name: "delivery-note.png", mimeType: "image/png", buffer: PHOTO });
  await dialog.getByTestId("goods-receipt-condition-complete").click();
  for (const [lineId, quantity] of Object.entries(quantities)) await dialog.getByTestId(`goods-receipt-qty-${lineId}`).fill(quantity);
  await dialog.getByRole("button", { name: /sign with my name/i }).click();
}
