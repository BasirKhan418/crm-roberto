/**
 * M07/B1 (M07-D5, M07-D6): numbering of amendments (AVN-YYYY-NNN, Counter "amendment:<YYYY>") and credit notes
 * (AV-YYYY-NNN, Counter "creditNote:<YYYY>"), through the M02 numbering engine (pattern + reset policy stored in
 * CompanySettings.numbering.{amendment,creditNote}). The year is the Luxembourg calendar year of the date (like
 * purchase orders, M06-D7). Progress / advance / final invoices use the normal invoice series (lib/invoice-number.ts):
 * one continuous invoice series, as the law requires. Server-only.
 */
import type mongoose from "mongoose";

import { getCompanySettings } from "@/db/repository/company-settings";
import { nextSequence } from "@/db/repository/counter";
import { companyTrialPhase, isUnderTrialRules } from "@/db/repository/trial";
import { businessToday } from "@/lib/calendar/view";
import { DEFAULT_AMENDMENT_NUMBERING_PATTERN, DEFAULT_CREDIT_NOTE_NUMBERING_PATTERN } from "@/lib/construction/constants";
import { renderNumber, validatePattern, type ResetPolicy } from "@/lib/numbering/pattern";

export type ConstructionNumberingDocType = "amendment" | "creditNote";

export const TEST_CREDIT_NOTE_NUMBERING_PATTERN = "TEST-AV-{YYYY}-{SEQ:3}";

const DEFAULTS: Record<ConstructionNumberingDocType, string> = {
  amendment: DEFAULT_AMENDMENT_NUMBERING_PATTERN,
  creditNote: DEFAULT_CREDIT_NOTE_NUMBERING_PATTERN,
};

/** Luxembourg calendar year of an instant. */
export function luxembourgYear(date: Date): number {
  return Number(businessToday(date).slice(0, 4));
}

/** Counter key: "<docType>:<year>" (yearly) or "<docType>:all" (never). The pattern text is never part of it. */
export function constructionCounterKey(docType: ConstructionNumberingDocType, resetPolicy: ResetPolicy, date: Date): string {
  return resetPolicy === "never" ? `${docType}:all` : `${docType}:${luxembourgYear(date)}`;
}

/** Pure: the configured pattern when valid, else the default (a stored pattern is always validated on write). */
export function resolveConstructionNumbering(
  docType: ConstructionNumberingDocType,
  config: { pattern?: string | null; resetPolicy?: string | null } | null | undefined
): { pattern: string; resetPolicy: ResetPolicy } {
  const pattern = config?.pattern || DEFAULTS[docType];
  const resetPolicy: ResetPolicy = config?.resetPolicy === "never" ? "never" : "yearly";
  if (!validatePattern(pattern, resetPolicy).ok) return { pattern: DEFAULTS[docType], resetPolicy: "yearly" };
  return { pattern, resetPolicy };
}

export function formatConstructionNumber(pattern: string, date: Date, seq: number): string {
  return renderNumber(pattern, { date, seq, year: luxembourgYear(date) });
}

/**
 * Allocates the next number. Pass `session` when the number is part of a transaction (an aborted transaction then
 * gives the number back, so the series has no gap).
 */
export async function allocateConstructionNumber(params: {
  companyId: string | mongoose.Types.ObjectId;
  docType: ConstructionNumberingDocType;
  date?: Date;
  session?: mongoose.ClientSession | null;
}): Promise<{ number: string; pattern: string; sequence: number; isTestDocument: boolean }> {
  const date = params.date ?? new Date();
  // Free trial: credit notes get their own TEST series, like the invoices (lib/invoice-number.ts).
  if (params.docType === "creditNote" && isUnderTrialRules(await companyTrialPhase(params.companyId))) {
    const sequence = await nextSequence({ companyId: params.companyId, key: `test:creditNote:${luxembourgYear(date)}`, session: params.session ?? null });
    return { number: formatConstructionNumber(TEST_CREDIT_NOTE_NUMBERING_PATTERN, date, sequence), pattern: TEST_CREDIT_NOTE_NUMBERING_PATTERN, sequence, isTestDocument: true };
  }
  const settings = await getCompanySettings(params.companyId);
  const { pattern, resetPolicy } = resolveConstructionNumbering(params.docType, settings.numbering?.[params.docType]);
  const sequence = await nextSequence({
    companyId: params.companyId,
    key: constructionCounterKey(params.docType, resetPolicy, date),
    session: params.session ?? null,
  });
  return { number: formatConstructionNumber(pattern, date, sequence), pattern, sequence, isTestDocument: false };
}
