/**
 * Client report 18 Dec 2026 (B5): the invoicing schedule and the invoices of a project always tell the same story.
 * Pure planner (no database): from the schedule steps and the project's issued invoices it returns the steps whose
 * state must change. The repository applies them (db/repository/project-billing.ts → reconcileProjectSchedule) every
 * time the schedule is read, before the nightly pass proposes a step, and after an invoice is issued or credited.
 *
 * Rules (running them twice changes nothing):
 *  1. A step « Facturée » whose invoice no longer counts (cancelled by a credit note for its full amount, or gone) is
 *     « Planifiée » again.
 *  2. An issued invoice that settles no step yet takes the open step it stands for: the step it was issued for, else
 *     a step of its kind (deposit: same percentage / amount, to the cent; progress, final: the earliest open one;
 *     an invoice of the Factures module: the deposit step of exactly its amount excl. VAT). Only a step that already
 *     existed when the invoice was issued: a step added later is new work to invoice.
 *  3. Once the final invoice (the balance) is issued, the steps still open are « Clôturée (solde émis) »: nothing is
 *     left to invoice, so nothing is proposed any more. The final invoice cancelled by a credit note reopens them.
 */
export type ReconcileEntryStatus = "planned" | "proposed" | "issued" | "skipped" | "closed";

export type ReconcileEntry = {
  id: string;
  type: "advance" | "progress" | "final" | "fixed";
  mode: "percent" | "fixed" | "from_progress";
  value: number | null;
  plannedDate: Date;
  /** When the step was added to the schedule. */
  createdAt: Date;
  status: ReconcileEntryStatus;
  invoiceId: string | null;
  closedByInvoiceId: string | null;
};

export type ReconcileInvoice = {
  id: string;
  /** standard | advance | progress | final (credit notes are not passed). */
  kind: string;
  date: Date;
  /** When the invoice was issued (its number allocated). */
  issuedAt: Date;
  totalExcludingTax: number;
  totalIncludingTax: number;
  creditedInclTax: number;
  scheduleEntryId: string | null;
  advance: { mode: "percent" | "fixed" | null; value: number | null; baseContractTotal: number | null } | null;
};

export type ReconcileChange = {
  entryId: string;
  from: ReconcileEntryStatus;
  status: ReconcileEntryStatus;
  invoiceId: string | null;
  closedByInvoiceId: string | null;
};

export type ReconcilePlan = {
  changes: ReconcileChange[];
  /** An invoice could only be matched by amount against a percentage step: call again with the contract total. */
  needsContractTotal: boolean;
};

/** A step added up to a minute after the invoice still belongs to the same action. */
const SAME_ACTION_MS = 60_000;

const isOpen = (entry: { status: ReconcileEntryStatus }) => entry.status === "planned" || entry.status === "proposed";
const isDepositStep = (entry: { type: string }) => entry.type === "advance" || entry.type === "fixed";

/** Still counts: not cancelled by credit notes for its whole amount. */
export function isLiveInvoice(invoice: Pick<ReconcileInvoice, "totalIncludingTax" | "creditedInclTax">): boolean {
  return !(invoice.totalIncludingTax > 0 && invoice.creditedInclTax >= invoice.totalIncludingTax);
}

/** Amount excl. VAT (cents) a deposit step stands for; null when it cannot be known (no contract total). */
export function expectedStepAmount(entry: Pick<ReconcileEntry, "mode" | "value">, contractTotal: number | null): number | null {
  if (typeof entry.value !== "number" || !Number.isFinite(entry.value)) return null;
  if (entry.mode === "fixed") return Math.round(entry.value);
  if (entry.mode !== "percent" || contractTotal === null || !(contractTotal > 0)) return null;
  return Math.round((contractTotal * entry.value) / 100);
}

export function planScheduleReconciliation(
  entries: readonly ReconcileEntry[],
  invoices: readonly ReconcileInvoice[],
  contractTotal: number | null = null
): ReconcilePlan {
  const state = entries.map((entry) => ({ ...entry }));
  const live = invoices
    .filter(isLiveInvoice)
    .sort((a, b) => a.date.getTime() - b.date.getTime() || a.issuedAt.getTime() - b.issuedAt.getTime() || a.id.localeCompare(b.id));
  const liveById = new Map(live.map((invoice) => [invoice.id, invoice]));
  const finalInvoices = live.filter((invoice) => invoice.kind === "final");
  let needsContractTotal = false;

  // 1. A step invoiced by an invoice that no longer counts is open again.
  for (const entry of state) {
    if (entry.status === "issued" && entry.invoiceId && !liveById.has(entry.invoiceId)) {
      entry.status = "planned";
      entry.invoiceId = null;
    }
    if (entry.status === "closed" && !(entry.closedByInvoiceId && liveById.has(entry.closedByInvoiceId))) {
      // The final invoice that closed it was cancelled (step 3 closes it again when another one stands).
      entry.status = "planned";
      entry.closedByInvoiceId = null;
    }
  }

  // 2. Invoices that settle no step yet.
  const settled = new Set(state.filter((entry) => entry.status === "issued" && entry.invoiceId).map((entry) => entry.invoiceId as string));
  for (const invoice of live) {
    if (settled.has(invoice.id)) continue;
    const open = state
      .filter((entry) => isOpen(entry) && entry.createdAt.getTime() <= invoice.issuedAt.getTime() + SAME_ACTION_MS)
      .sort((a, b) => a.plannedDate.getTime() - b.plannedDate.getTime() || a.id.localeCompare(b.id));
    if (open.length === 0) continue;

    const byAmount = (base: number | null) =>
      open.find((entry) => {
        if (!isDepositStep(entry)) return false;
        const expected = expectedStepAmount(entry, base);
        if (expected === null) {
          if (entry.mode === "percent") needsContractTotal = true;
          return false;
        }
        return Math.abs(expected - invoice.totalExcludingTax) <= 1;
      });

    let target = invoice.scheduleEntryId ? open.find((entry) => entry.id === invoice.scheduleEntryId) : undefined;
    if (!target && invoice.kind === "progress") target = open.find((entry) => entry.type === "progress");
    if (!target && invoice.kind === "final") target = open.find((entry) => entry.type === "final");
    if (!target && invoice.kind === "advance") {
      const settings = invoice.advance;
      if (settings?.mode && typeof settings.value === "number") {
        target = open.find(
          (entry) =>
            isDepositStep(entry) &&
            entry.mode === settings.mode &&
            typeof entry.value === "number" &&
            Math.abs(entry.value - (settings.value as number)) < (settings.mode === "percent" ? 0.001 : 1)
        );
      }
      target ??= byAmount(settings?.baseContractTotal && settings.baseContractTotal > 0 ? settings.baseContractTotal : contractTotal);
    }
    if (!target && (invoice.kind === "standard" || !invoice.kind)) target = byAmount(contractTotal);
    if (!target) continue;
    target.status = "issued";
    target.invoiceId = invoice.id;
    target.closedByInvoiceId = null;
    settled.add(invoice.id);
  }

  // 3. The balance is invoiced: the steps that were still open at that moment are closed.
  for (const finalInvoice of finalInvoices) {
    for (const entry of state) {
      if (!isOpen(entry) || entry.createdAt.getTime() > finalInvoice.issuedAt.getTime() + SAME_ACTION_MS) continue;
      entry.status = "closed";
      entry.closedByInvoiceId = finalInvoice.id;
      entry.invoiceId = null;
    }
  }

  const changes: ReconcileChange[] = [];
  for (const [index, entry] of state.entries()) {
    const before = entries[index];
    // A step reopened and closed / linked again in the same run is compared with what is stored.
    if (before.status === entry.status && (before.invoiceId ?? null) === (entry.invoiceId ?? null) && (before.closedByInvoiceId ?? null) === (entry.closedByInvoiceId ?? null)) continue;
    changes.push({ entryId: entry.id, from: before.status, status: entry.status, invoiceId: entry.invoiceId, closedByInvoiceId: entry.closedByInvoiceId });
  }
  return { changes, needsContractTotal };
}
