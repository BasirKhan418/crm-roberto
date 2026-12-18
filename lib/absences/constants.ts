/**
 * M05 §4.2: absence request constants (pure, client-safe).
 */
/** Append-only. "recovery" (récupération) and "personal" (personal leave) come from the Universal Planning spec §3.2. */
export const ABSENCE_TYPES = ["holiday", "sickness", "training", "unpaid", "other", "recovery", "personal"] as const;
export type AbsenceType = (typeof ABSENCE_TYPES)[number];

export const ABSENCE_STATUSES = ["pending", "approved", "rejected", "cancelled"] as const;
export type AbsenceStatus = (typeof ABSENCE_STATUSES)[number];

/** Statuses that block another request of the same person on overlapping days (409 absence_overlap). */
export const BLOCKING_ABSENCE_STATUSES = ["pending", "approved"] as const satisfies readonly AbsenceStatus[];

export const ABSENCE_REASON_MAX = 1000;
export const ABSENCE_NOTE_MAX = 1000;
/** Longest single request (days, inclusive). */
export const ABSENCE_MAX_DAYS = 366;
