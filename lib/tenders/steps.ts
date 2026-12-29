/**
 * Client report 28 Dec 2026: where a tender stands on its way to the general contractor. Pure and client-safe.
 * « Prévisualiser » is done once the priced file or the letter was made from the values on screen.
 */
import type { TenderResponseStatus } from "@/lib/tenders/response";

export const TENDER_STEP_KEYS = ["import", "check", "price", "preview", "send"] as const;
export type TenderStepKey = (typeof TENDER_STEP_KEYS)[number];
export type TenderStepState = "done" | "current" | "todo";

export type TenderStepInput = {
  /** The screen the user is on. */
  screen: "check" | "price";
  /** Lines nobody checked yet. */
  unchecked: number;
  /** Positions without a price. */
  missingPrices: number;
  /** A file was made from the present values. */
  previewed: boolean;
  responseStatus: TenderResponseStatus;
};

const SENT: readonly TenderResponseStatus[] = ["answered", "accepted", "refused"];

export function tenderSteps(input: TenderStepInput): Array<{ key: TenderStepKey; state: TenderStepState }> {
  const sent = SENT.includes(input.responseStatus);
  const done: Record<TenderStepKey, boolean> = {
    import: true,
    check: input.unchecked === 0,
    price: input.missingPrices === 0,
    preview: input.previewed || sent,
    send: sent,
  };
  // The pricing screen is current until every position has its price, then the next thing to do.
  const current: TenderStepKey | null = input.screen === "check" ? "check" : !done.price && !sent ? "price" : !done.preview ? "preview" : !done.send ? "send" : null;
  return TENDER_STEP_KEYS.map((key) => ({ key, state: key === current ? "current" : done[key] ? "done" : "todo" }));
}
