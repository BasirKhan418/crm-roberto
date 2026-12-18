/**
 * Garage sector, phase 3 (automotive requirements §9, §15): insurance claims, client-safe constants and pure helpers.
 * Money is integer cents EXCLUDING VAT. VAT treatment is a per-claim choice (company default), to be validated with
 * the company's Luxembourg accountant: nothing here decides a tax rule.
 */
export const CLAIM_TYPES = ["accident", "bodywork", "glass", "vandalism", "hail", "theft", "fire", "natural_event", "other"] as const;
export type ClaimType = (typeof CLAIM_TYPES)[number];

/** The 14 statuses of §9, in workflow order. */
export const CLAIM_STATUSES = [
  "new",
  "documents_pending",
  "expert_appointed",
  "expertise_scheduled",
  "quotation_submitted",
  "waiting_approval",
  "partially_approved",
  "approved",
  "refused",
  "repair_in_progress",
  "completed",
  "invoiced",
  "settled",
  "closed",
] as const;
export type ClaimStatus = (typeof CLAIM_STATUSES)[number];

/** Statuses set only by recording the insurer's decision (with its amounts), never by a plain status move. */
export const CLAIM_DECISION_STATUSES = ["partially_approved", "approved", "refused"] as const satisfies ReadonlyArray<ClaimStatus>;
export type ClaimDecision = (typeof CLAIM_DECISION_STATUSES)[number];

/**
 * Groups of statuses behind the « Sinistres & Assurances » menu entries (§1): « Expertises », « Demandes de prise en
 * charge » and « Suivi des accords et refus ». Used as the list's `status` filter, like "pending".
 */
export const CLAIM_STAGES = {
  expertise: ["expert_appointed", "expertise_scheduled"],
  coverage: ["documents_pending", "quotation_submitted", "waiting_approval"],
  decisions: ["partially_approved", "approved", "refused"],
} as const satisfies Record<string, ReadonlyArray<ClaimStatus>>;
export type ClaimStage = keyof typeof CLAIM_STAGES;
export const CLAIM_STAGE_KEYS = Object.keys(CLAIM_STAGES) as ClaimStage[];
export function isClaimStage(value: string | null | undefined): value is ClaimStage {
  return Boolean(value) && Object.prototype.hasOwnProperty.call(CLAIM_STAGES, value as string);
}

/** Statuses after which the claim no longer counts as pending on the dashboard. */
export const CLAIM_DONE_STATUSES = ["refused", "settled", "closed"] as const satisfies ReadonlyArray<ClaimStatus>;

export const CLAIM_DOCUMENT_KINDS = ["photo", "accident_report", "expert_report", "quotation", "correspondence", "invoice", "other"] as const;
export type ClaimDocumentKind = (typeof CLAIM_DOCUMENT_KINDS)[number];

export const CLAIM_HISTORY_KINDS = ["created", "updated", "status", "decision", "document", "email_import", "sent", "note", "invoice", "payment", "link_revoked"] as const;
export type ClaimHistoryKind = (typeof CLAIM_HISTORY_KINDS)[number];

/** Who pays the VAT of the insurer's share (company default, per-claim override). */
export const CLAIM_VAT_TREATMENTS = ["insurer_pays_vat", "customer_pays_vat"] as const;
export type ClaimVatTreatment = (typeof CLAIM_VAT_TREATMENTS)[number];

export const CLAIM_PAYERS = ["insurer", "customer"] as const;
export type ClaimPayer = (typeof CLAIM_PAYERS)[number];

export const CLAIM_TEXT_MAX = 4000;
export const CLAIM_HISTORY_MAX = 500;
export const CLAIM_DOCUMENTS_MAX = 200;

/**
 * Allocation of a decision (§9, §15), cents excl. VAT: the insurer pays the approved amount minus the deductible; the
 * customer pays the rest of the repair (deductible + anything not covered). A refusal leaves everything to the customer.
 */
export function claimAllocation(input: { decision: ClaimDecision | null; repairAmount: number | null; approvedAmount: number | null; deductibleAmount: number | null }): {
  insurerAmount: number;
  customerAmount: number;
} {
  const repair = Math.max(0, Math.round(input.repairAmount ?? 0));
  if (!input.decision || input.decision === "refused") return { insurerAmount: 0, customerAmount: repair };
  const approved = Math.max(0, Math.round(input.approvedAmount ?? 0));
  const deductible = Math.max(0, Math.round(input.deductibleAmount ?? 0));
  const insurerAmount = Math.min(Math.max(0, approved - deductible), repair || Number.MAX_SAFE_INTEGER);
  return { insurerAmount, customerAmount: Math.max(0, repair - insurerAmount) };
}

export const isDecisionStatus = (status: string): status is ClaimDecision => (CLAIM_DECISION_STATUSES as readonly string[]).includes(status);

/** One line of a payer's invoice: amount in cents excl. VAT, VAT rate in %. `kind` names the line text. */
export type ClaimPayerLine = { kind: "insurer_share" | "customer_share" | "vat_on_insurer_share"; amountExclVat: number; vatRate: number };

/**
 * Invoice lines per payer from the decision's shares and the claim's VAT treatment (to be validated with the
 * company's accountant):
 * - insurer_pays_vat: each payer pays its share plus VAT;
 * - customer_pays_vat (VAT-registered customer): the insurer pays its share without VAT, the customer pays its share
 *   plus VAT and the VAT on the insurer share.
 */
export function claimPayerLines(input: { insurerAmount: number; customerAmount: number; vatTreatment: ClaimVatTreatment; vatRate: number }): Record<ClaimPayer, ClaimPayerLine[]> {
  const rate = Math.max(0, input.vatRate);
  const insurer: ClaimPayerLine[] = input.insurerAmount > 0 ? [{ kind: "insurer_share", amountExclVat: input.insurerAmount, vatRate: input.vatTreatment === "insurer_pays_vat" ? rate : 0 }] : [];
  const customer: ClaimPayerLine[] = input.customerAmount > 0 ? [{ kind: "customer_share", amountExclVat: input.customerAmount, vatRate: rate }] : [];
  if (input.vatTreatment === "customer_pays_vat" && input.insurerAmount > 0 && rate > 0) {
    customer.push({ kind: "vat_on_insurer_share", amountExclVat: Math.round((input.insurerAmount * rate) / 100), vatRate: 0 });
  }
  return { insurer, customer };
}

/** Total incl. VAT of payer lines (same rounding as invoice lines: per line, half up). */
export const payerLinesTotal = (lines: ClaimPayerLine[]) => lines.reduce((sum, line) => sum + line.amountExclVat + Math.round((line.amountExclVat * line.vatRate) / 100), 0);
