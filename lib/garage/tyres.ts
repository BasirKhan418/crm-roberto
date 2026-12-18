/**
 * Garage sector, phase 4 slice 1 (automotive requirements §12): tyre sets, client-safe constants and pure helpers.
 * A set belongs to a customer (and usually a vehicle); it is mounted on the vehicle, stored at the garage (a storage
 * location such as "A-03-2"), returned to the customer or disposed of. Nothing here decides a legal tread limit for
 * the garage: the minimum below is only the indicator shown next to the measured depths.
 */
export const TYRE_SEASONS = ["summer", "winter", "all_season"] as const;
export type TyreSeason = (typeof TYRE_SEASONS)[number];

export const TYRE_CONDITIONS = ["new", "good", "worn", "to_replace"] as const;
export type TyreCondition = (typeof TYRE_CONDITIONS)[number];

export const TYRE_SET_STATUSES = ["stored", "mounted", "returned", "disposed"] as const;
export type TyreSetStatus = (typeof TYRE_SET_STATUSES)[number];

/** Actions on a set (each one is a history entry). */
export const TYRE_ACTIONS = ["store", "mount", "return", "dispose", "inspect"] as const;
export type TyreAction = (typeof TYRE_ACTIONS)[number];

export const TYRE_HISTORY_KINDS = ["created", "updated", "stored", "mounted", "returned", "disposed", "inspected", "moved", "storage_invoiced"] as const;
export type TyreHistoryKind = (typeof TYRE_HISTORY_KINDS)[number];

/** Allowed moves: action → statuses it can start from, and the status it leads to. */
export const TYRE_TRANSITIONS: Record<TyreAction, { from: readonly TyreSetStatus[]; to: TyreSetStatus | null }> = {
  store: { from: ["mounted", "returned", "stored"], to: "stored" },
  mount: { from: ["stored", "returned"], to: "mounted" },
  return: { from: ["stored", "mounted"], to: "returned" },
  dispose: { from: ["stored", "mounted", "returned"], to: "disposed" },
  inspect: { from: ["stored", "mounted", "returned"], to: null },
};

export const TYRE_QUANTITY_MAX = 8;
export const TYRE_HISTORY_MAX = 200;
/** Indicator only (EU minimum for passenger car tyres): depths under it are highlighted. */
export const TYRE_TREAD_LEGAL_MIN_MM = 1.6;

/** "205/55 R16" from loose input ("205 55 16", "205/55r16", "205/55 ZR17"). Null when it does not read as a size. */
export function normalizeTyreSize(input: string | null | undefined): string | null {
  if (!input) return null;
  const match = input
    .toUpperCase()
    .replace(/\s+/g, " ")
    .trim()
    .match(/^(\d{3})\s*[/ ]\s*(\d{2})\s*(Z?R|-)?\s*(\d{2}(?:[.,]5)?)$/);
  if (!match) return null;
  const construction = match[3] && match[3] !== "-" ? match[3] : "R";
  return `${match[1]}/${match[2]} ${construction}${match[4].replace(",", ".")}`;
}

/** Search key of a size or location: upper case letters and digits only ("205/55 R16" → "20555R16"). */
export const searchKey = (value: string | null | undefined) => (value ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");

/** Lowest measured depth, or null when none was measured. */
export function minTread(depths: readonly number[] | null | undefined): number | null {
  const values = (depths ?? []).filter((value) => Number.isFinite(value));
  return values.length ? Math.min(...values) : null;
}
