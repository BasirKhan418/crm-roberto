/**
 * Client report 28 Dec 2026 BUG-12: the « Modifications non enregistrées » window once closed by itself. It answered to
 * the tail of the gesture that had opened it: a key held down (Escape closed it, Enter pressed « Rester », which has the
 * focus) or the second click of a double click. Only a new, deliberate press on one of its buttons may answer. Pure.
 */
export type PressLike = { type: string; repeat?: boolean; detail?: number };

/** True for a press that belongs to the gesture that opened the window: a key still held down, the second click of a double click. */
export function isLeftoverPress(event: PressLike): boolean {
  if (event.type.startsWith("key")) return Boolean(event.repeat);
  return event.type === "click" && (event.detail ?? 0) > 1;
}
