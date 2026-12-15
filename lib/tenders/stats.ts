/**
 * M04: counters of a tender's rows (visible rows only; hidden source rows are kept for "restore" but not counted).
 * Pure and client-safe: the review screen shows the same counters as the list.
 */
export type TenderRowLike = {
  kind: string;
  hidden?: boolean | null;
  issues?: readonly string[] | null;
  /** v3 I24: alerts checked by a person: not counted as "to check". */
  verified?: boolean | null;
};

export type TenderStats = { rowCount: number; itemCount: number; sectionCount: number; issueCount: number };

export function computeTenderStats(rows: readonly TenderRowLike[]): TenderStats {
  const stats: TenderStats = { rowCount: 0, itemCount: 0, sectionCount: 0, issueCount: 0 };
  for (const row of rows) {
    if (row.hidden) continue;
    stats.rowCount += 1;
    if (row.kind === "item") stats.itemCount += 1;
    if (row.kind === "section") stats.sectionCount += 1;
    if ((row.issues?.length ?? 0) > 0 && !row.verified) stats.issueCount += 1;
  }
  return stats;
}
