/**
 * M07/B5: the project-billing part of an invoice PDF (advance / progress / final / credit note), built from the stored
 * invoice (progressLines, advanceRecovery and billingSnapshot are frozen at issue: the PDF never changes later).
 * Standard invoices get `undefined`, so their template props — and their PDF — stay exactly as before M07.
 */
import { unitText } from "@/lib/units/display";

export type ProjectBillingPdfKind = "advance" | "progress" | "final" | "credit_note";

export type ProjectBillingPdfData = {
  kind: ProjectBillingPdfKind;
  sequence: number | null;
  projectNumber: string | null;
  projectName: string | null;
  progressLines: Array<{
    number: string | null;
    description: string;
    unit: string | null;
    contractQuantity: number;
    previousQuantity: number;
    cumulativeQuantity: number;
    thisQuantity: number;
    cumulativePercent: number;
    thisAmountExclTax: number;
    vatRate: number;
  }>;
  workBilled: number | null;
  advanceRecovery: { amountExclTax: number; vatByRate: Array<{ vatRate: number; amountExclTax: number; vatAmount: number }> } | null;
  contract: { original: number; amendments: number; total: number; invoicedToDate: number; remaining: number } | null;
  originalInvoiceNumber: string | null;
  creditNoteReason: string | null;
  /** M09/B7: company / template term for "project" (lib/pdf/project-billing-terms.ts); unset = built-in label. */
  projectLabel?: string | null;
  /** Test report C6: retenue de garantie withheld on a progress / final invoice (null when none). */
  retention?: { percent: number; amount: number; released: boolean } | null;
  /**
   * Client spec 21 Dec 2026 §4.2: overall progress of the works at this situation (value done to date / contract
   * value of its lines, %), and the retentions withheld on the project's situations up to this one (this one included).
   */
  overallPercent?: number | null;
  retentionCumulative?: number | null;
  /** §4.2 « Envoyer comme décompte »: the same document titled « Décompte n° X ». */
  asStatement?: boolean;
};

type StoredInvoice = {
  invoiceKind?: string | null;
  progressLines?: Array<Record<string, unknown>> | null;
  advanceRecovery?: { amountExclTax?: number | null; vatByRate?: Array<{ vatRate?: number | null; amountExclTax?: number | null; vatAmount?: number | null }> | null } | null;
  creditNoteReason?: string | null;
  retention?: { percent?: number | null; amount?: number | null; releasedAt?: Date | string | null } | null;
  billingSnapshot?: {
    projectNumber?: string | null;
    projectName?: string | null;
    sequence?: number | null;
    contractOriginal?: number | null;
    amendmentsTotal?: number | null;
    contractTotal?: number | null;
    invoicedToDate?: number | null;
    remainingToInvoice?: number | null;
    workBilled?: number | null;
    overallPercent?: number | null;
    originalInvoiceNumber?: string | null;
  } | null;
};

const num = (value: unknown): number => (typeof value === "number" && Number.isFinite(value) ? value : 0);
const text = (value: unknown): string | null => (typeof value === "string" && value ? value : null);

/** Fields to add to the Invoice `.select()` of a PDF render. */
export const PROJECT_BILLING_PDF_FIELDS = "invoiceKind progressLines advanceRecovery creditNoteReason billingSnapshot retention projectId";

/**
 * Client report 24 Dec 2026 P1-07: overall progress = work billed to date ÷ contract with its accepted amendments
 * (30,66 € on 56,16 € = 54,59 %), like « Suivi › Avancement ». Advances are not work done, so they are left out.
 */
export function billedProgressPercent(workBilledToDate: number, contractTotal: number): number | null {
  if (!(contractTotal > 0)) return null;
  return Math.round((Math.max(0, workBilledToDate) / contractTotal) * 10000) / 100;
}

/**
 * Situations issued before 24 Dec 2026 only: the figure their PDF was issued with (an issued invoice never changes).
 * §4.2: Σ(cumulative % × contract value) / Σ contract value of the situation's lines; null when no value. */
export function overallProgressPercent(lines: ReadonlyArray<Record<string, unknown>>): number | null {
  let contract = 0;
  let done = 0;
  for (const line of lines) {
    const value = num(line.contractQuantity) * num(line.unitPriceExclTax);
    if (value <= 0) continue;
    contract += value;
    done += (value * Math.max(0, num(line.cumulativePercent))) / 100;
  }
  if (contract <= 0) return null;
  return Math.round((done / contract) * 10000) / 100;
}

export function projectBillingPdfDataOf(invoice: StoredInvoice): ProjectBillingPdfData | undefined {
  const kind = invoice.invoiceKind;
  if (kind !== "advance" && kind !== "progress" && kind !== "final" && kind !== "credit_note") return undefined;
  const snapshot = invoice.billingSnapshot ?? null;
  const hasContract = kind !== "credit_note" && snapshot && typeof snapshot.contractTotal === "number";
  const recovery = invoice.advanceRecovery;
  return {
    kind,
    sequence: typeof snapshot?.sequence === "number" ? snapshot.sequence : null,
    projectNumber: text(snapshot?.projectNumber),
    projectName: text(snapshot?.projectName),
    progressLines: (invoice.progressLines ?? []).map((line) => ({
      number: text(line.number),
      description: typeof line.description === "string" ? line.description : "",
      unit: unitText(text(line.unit)) || null,
      contractQuantity: num(line.contractQuantity),
      previousQuantity: num(line.previousQuantity),
      cumulativeQuantity: num(line.cumulativeQuantity),
      thisQuantity: num(line.thisQuantity),
      cumulativePercent: num(line.cumulativePercent),
      thisAmountExclTax: num(line.thisAmountExclTax),
      vatRate: num(line.vatRate),
    })),
    workBilled: typeof snapshot?.workBilled === "number" ? snapshot.workBilled : null,
    advanceRecovery:
      recovery && num(recovery.amountExclTax) > 0
        ? {
            amountExclTax: num(recovery.amountExclTax),
            vatByRate: (recovery.vatByRate ?? []).map((part) => ({ vatRate: num(part.vatRate), amountExclTax: num(part.amountExclTax), vatAmount: num(part.vatAmount) })),
          }
        : null,
    contract: hasContract
      ? {
          original: num(snapshot?.contractOriginal),
          amendments: num(snapshot?.amendmentsTotal),
          total: num(snapshot?.contractTotal),
          invoicedToDate: num(snapshot?.invoicedToDate),
          remaining: num(snapshot?.remainingToInvoice),
        }
      : null,
    originalInvoiceNumber: text(snapshot?.originalInvoiceNumber),
    creditNoteReason: text(invoice.creditNoteReason),
    overallPercent: kind === "progress" || kind === "final" ? (typeof snapshot?.overallPercent === "number" ? snapshot.overallPercent : overallProgressPercent(invoice.progressLines ?? [])) : null,
    retention:
      (kind === "progress" || kind === "final") && invoice.retention && num(invoice.retention.amount) > 0
        ? { percent: num(invoice.retention.percent), amount: num(invoice.retention.amount), released: Boolean(invoice.retention.releasedAt) }
        : null,
  };
}
