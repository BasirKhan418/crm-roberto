/**
 * Client report 24 Dec 2026 P2-10 / P2-12: the figures of a situation a zone of the general contractor's statement can
 * be linked to, in the order they are offered. Client-safe.
 */
export const STATEMENT_VALUE_KEYS = [
  "number",
  "invoice",
  "date",
  "dueDate",
  "project",
  "workThisPeriod",
  "previousWork",
  "excl",
  "vat",
  "incl",
  "retention",
  "netToPay",
  "netToPayWords",
  "retentionCumulative",
  "contractOriginal",
  "amendments",
  "contractTotal",
  "invoicedToDate",
  "overallPercent",
  "iban",
] as const;
export type StatementValueKey = (typeof STATEMENT_VALUE_KEYS)[number];

/** Written at the left of their zone; every other figure is right-aligned (client report 24 Dec 2026 P3-12). */
const TEXT_KEYS: ReadonlySet<string> = new Set(["number", "invoice", "date", "dueDate", "project", "netToPayWords", "iban"]);
export const isNumericStatementValue = (key: string | null | undefined): boolean => Boolean(key) && !TEXT_KEYS.has(key as string);
