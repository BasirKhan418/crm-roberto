/**
 * Client report 24 Dec 2026 P2-24: an order far above what the site needs is said before it leaves (200 m² ordered for
 * 1 m² planned), never blocked. Half more than planned is normal (losses, full packs); beyond it, and beyond the need
 * rounded up to one more full pack, the user is told. Nothing is said when the site has no planned quantity. Pure.
 */
const TOLERANCE = 1.5;

export type OverOrder = { name: string; unit: string; ordered: number; planned: number };

export function isFarAboveNeed(ordered: number, planned: number, packQty?: number | null): boolean {
  if (planned <= 0) return false;
  return ordered > Math.max(planned * TOLERANCE, planned + (packQty && packQty > 0 ? packQty : 0));
}
