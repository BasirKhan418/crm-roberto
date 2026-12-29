/**
 * Client report 28 Dec 2026: the introductory paragraphs of a bordereau are shown together, not one line per sentence.
 * Display only (the rows, the quote and the original keep every paragraph). Pure and client-safe.
 */
import { USER_DELETED } from "@/lib/tenders/zones";

type GroupableRow = { rowId: string; kind: string; hidden?: boolean | null; hiddenReason?: string | null; issues?: readonly string[] | null; verified?: boolean | null };

export type NoteGroup<T extends GroupableRow = GroupableRow> = {
  /** The first paragraph's row id. */
  id: string;
  rows: T[];
  /** Before the first title and the first article of the document. */
  introductory: boolean;
};

export type NoteEntry<T extends GroupableRow> = { type: "row"; row: T } | { type: "group"; group: NoteGroup<T> };

/** A paragraph that can be folded: no alert left to look at, and not taken out by the user. */
function foldable(row: GroupableRow): boolean {
  if (row.kind !== "note") return false;
  if (row.hidden) return row.hiddenReason !== USER_DELETED;
  return !((row.issues?.length ?? 0) > 0 && !row.verified);
}

/** The rows in order, with every run of two paragraphs or more as one entry. */
export function groupNotes<T extends GroupableRow>(rows: readonly T[]): Array<NoteEntry<T>> {
  const entries: Array<NoteEntry<T>> = [];
  let run: T[] = [];
  let started = false;
  const flush = () => {
    if (run.filter((row) => !row.hidden).length >= 2) entries.push({ type: "group", group: { id: run[0].rowId, rows: run, introductory: !started } });
    else entries.push(...run.map((row) => ({ type: "row" as const, row })));
    run = [];
  };
  for (const row of rows) {
    if (foldable(row)) {
      run.push(row);
      continue;
    }
    flush();
    if (!row.hidden && (row.kind === "item" || row.kind === "section")) started = true;
    entries.push({ type: "row", row });
  }
  flush();
  return entries;
}

/** Paragraphs a person reads in the group (the lines hidden by the extraction are not counted). */
export const paragraphCount = (group: NoteGroup): number => group.rows.filter((row) => !row.hidden).length;
