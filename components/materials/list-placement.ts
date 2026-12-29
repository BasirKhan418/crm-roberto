/**
 * Client report 28 Dec 2026 UX-24: where the list of a searchable selector goes (pure). Under the field, or above it
 * when the phone's keyboard or the bottom of the screen leaves too little room; never wider than the visible screen.
 */
export type ListPlacement = { left: number; width: number; maxHeight: number } & ({ top: number } | { bottom: number });

const GAP = 4;
const EDGE = 8;
const TALLEST = 288;
const ENOUGH = 180;

export function listPlacement(
  field: { top: number; bottom: number; left: number; width: number },
  /** The part of the page that can be seen (the keyboard of a phone covers the rest). */
  visible: { top: number; left: number; width: number; height: number },
  /** Height of the page's viewport, from which a `bottom` is measured. */
  pageHeight: number
): ListPlacement {
  const below = visible.top + visible.height - field.bottom - GAP - EDGE;
  const above = field.top - visible.top - GAP - EDGE;
  const width = Math.min(Math.max(field.width, 220), visible.width - 2 * EDGE);
  const left = Math.max(visible.left + EDGE, Math.min(field.left, visible.left + visible.width - EDGE - width));
  const up = below < ENOUGH && above > below;
  const maxHeight = Math.max(96, Math.min(TALLEST, up ? above : below));
  return up ? { left, width, maxHeight, bottom: pageHeight - field.top + GAP } : { left, width, maxHeight, top: field.bottom + GAP };
}
