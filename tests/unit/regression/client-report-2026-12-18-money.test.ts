/**
 * Client report 18 Dec 2026 — money, pure rules (no database).
 *  - I14 / R30: the reminder renderer (one for the preview and the e-mail): amounts, late wording, payment link.
 *  - I15: the bucket filters shared by the cards, the tabs, the list and the export.
 *  - B5: the schedule ↔ invoices reconciliation and the wizard's step list.
 */
import { describe, expect, it } from "vitest";

import { alreadyInvoicedScheduleStep, preselectedScheduleStep, scheduleStepChoices, type ScheduleStepChoice } from "@/lib/construction/billing-ui";
import { planScheduleReconciliation, type ReconcileEntry, type ReconcileInvoice } from "@/lib/construction/schedule-reconcile";
import { invoiceBucketFilter } from "@/lib/invoices/list-stats";
import { getStartOfToday, isInvoicePastDue } from "@/lib/invoices/overdue";
import { renderReminder } from "@/lib/reminders/render";
import { applyOverdueWording } from "@/lib/reminders/substitute-variables";
import { DEFAULT_REMINDER_TEMPLATES, normalizeReminderTemplates } from "@/lib/reminders/templates";

const NOW = new Date("2026-12-18T10:00:00Z");
const flat = (value: string) => value.replace(/[\u00a0\u202f]/g, " ");

describe("I14: one reminder renderer", () => {
  const invoice = {
    invoiceNumber: "FAC-2026-004",
    date: new Date("2026-11-06T09:00:00Z"),
    dueDate: new Date("2026-12-06T00:00:00Z"),
    totalIncludingTax: 49_491,
    totalExcludingTax: 42_300,
    clientSnapshot: { fullName: "Résidence Test SA" },
  };
  const render = (overrides: Partial<Parameters<typeof renderReminder>[0]> = {}) =>
    renderReminder({
      invoice: invoice as never,
      level: 1,
      locale: "fr",
      templates: DEFAULT_REMINDER_TEMPLATES,
      companyName: "APPLUX Toitures",
      paidCents: 20_000,
      paymentLink: "https://app.test/pay/tok_123",
      now: NOW,
      ...overrides,
    });

  it("asks for the amount still due, shows the original amount apart, keeps the link and the company name", () => {
    for (const level of [1, 2, 3, 4] as const) {
      const rendered = render({ level });
      expect(rendered.remainingAmountCents).toBe(29_491);
      expect(rendered.totalIncludingTaxCents).toBe(49_491);
      expect(flat(rendered.body)).toContain("294,91");
      expect(rendered.body).toContain("https://app.test/pay/tok_123");
      expect(rendered.body).toContain("APPLUX Toitures");
      expect(rendered.body).not.toMatch(/\{\{|\}\}|\bCRM\b|jour\(s\)/);
      expect(rendered.subject).toContain("FAC-2026-004");
      expect(rendered.body).toContain("FAC-2026-004");
      expect(rendered.daysOverdue).toBe(12);
    }
    expect(render().subject).toBe("Rappel – Facture FAC-2026-004");
    // English documents show the number with the English prefix.
    expect(render({ locale: "en" }).subject).toBe("Reminder – Invoice INV-2026-004");
  });

  it("a late fee is a line of its own: the amount due stays the amount left on the invoice", () => {
    const rendered = render({
      level: 2,
      lateFee: { enabled: true, stages: { medium: { enabled: true, type: "fixed", value: 4000 } } } as never,
    });
    expect(rendered.remainingAmountCents).toBe(29_491);
    expect(flat(rendered.vars.amountDue)).toContain("294,91");
    if (rendered.lateFeeAmountCents > 0) {
      expect(rendered.totalWithLateFeeCents).toBe(29_491 + rendered.lateFeeAmountCents);
      expect(flat(rendered.body)).toContain("294,91");
    }
  });

  it("R30: not late → no « en retard de 0 jour(s) », the due date instead; late → « 1 jour » / « 12 jours »", () => {
    const dueToday = render({ invoice: { ...invoice, dueDate: new Date("2026-12-18T00:00:00Z") } as never, level: 2 });
    expect(dueToday.overdue).toBe(false);
    expect(dueToday.body).not.toMatch(/en retard|0 jour/);
    expect(dueToday.body).toMatch(/échéance/);

    const vars = { daysOverdue: 1, dueDate: "17/12/2026" } as never;
    expect(applyOverdueWording("en retard de {{daysOverdue}} jour(s)", vars)).toContain("1 jour");
    expect(applyOverdueWording("en retard de {{daysOverdue}} jour(s)", vars)).not.toContain("jour(s)");
    expect(applyOverdueWording("which is now {{daysOverdue}} day(s) overdue", { daysOverdue: 12, dueDate: "06/12/2026" } as never)).toContain("days");
    expect(render({ locale: "en", level: 2 }).body).toMatch(/12 days/);
  });

  it("a template without a payment-link variable still ends with the link; without a link nothing dangling is printed", () => {
    const withLink = render({ bodyOverride: "Bonjour {{clientName}},\nMerci de régler {{amountDue}}." });
    expect(withLink.body).toContain("https://app.test/pay/tok_123");
    const noLink = render({ paymentLink: "" });
    expect(noLink.body).not.toMatch(/\{\{paymentLink\}\}/);
  });

  it("settings that still hold an older default are refreshed; a text the company wrote is kept", () => {
    const stored = JSON.parse(JSON.stringify(DEFAULT_REMINDER_TEMPLATES));
    stored.fr.soft.subject = "Rappel amical - facture {{invoiceNumber}}";
    stored.fr.medium.subject = "Notre relance maison {{invoiceNumber}}";
    const { templates, changed } = normalizeReminderTemplates(stored);
    expect(changed).toBe(true);
    expect(templates.fr.soft.subject).toBe(DEFAULT_REMINDER_TEMPLATES.fr.soft.subject);
    expect(templates.fr.medium.subject).toBe("Notre relance maison {{invoiceNumber}}");
  });
});

describe("I15: late from the day after the due date; shared buckets", () => {
  it("an invoice due today is not late, due yesterday is", () => {
    expect(isInvoicePastDue(new Date("2026-12-18T00:00:00Z"), NOW)).toBe(false);
    expect(isInvoicePastDue(new Date("2026-12-17T00:00:00Z"), NOW)).toBe(true);
    expect(isInvoicePastDue(null, NOW)).toBe(false);
    expect(getStartOfToday(NOW).getTime()).toBeLessThanOrEqual(NOW.getTime());
  });

  it("no payment bucket holds a credit note; the paid bucket leaves out an invoice cancelled by credit notes", () => {
    for (const bucket of ["unpaid", "partial_paid", "paid", "overdue"] as const) {
      const text = JSON.stringify(invoiceBucketFilter(bucket, { includePartial: true, excludeOverdue: true, now: NOW }));
      expect(text).toContain('"invoiceKind":{"$ne":"credit_note"}');
      expect(text).toContain("creditedAmountInclTax");
    }
    expect(invoiceBucketFilter("draft")).toEqual({ status: "draft" });
    expect(JSON.stringify(invoiceBucketFilter("all"))).toContain("draft");
    const overdue = JSON.stringify(invoiceBucketFilter("overdue", { now: NOW }));
    // Strictly before the start of today: an invoice due today is not late.
    expect(overdue).toContain(`"dueDate":{"$ne":null,"$lt":"${getStartOfToday(NOW).toISOString()}"}`);
  });
});

describe("B5: schedule ↔ invoices", () => {
  const T0 = new Date("2026-12-01T08:00:00Z");
  const entry = (id: string, overrides: Partial<ReconcileEntry> = {}): ReconcileEntry => ({
    id,
    type: "advance",
    mode: "percent",
    value: 30,
    plannedDate: new Date("2026-12-20T00:00:00Z"),
    createdAt: T0,
    status: "planned",
    invoiceId: null,
    closedByInvoiceId: null,
    ...overrides,
  });
  const invoice = (id: string, overrides: Partial<ReconcileInvoice> = {}): ReconcileInvoice => ({
    id,
    kind: "advance",
    date: new Date("2026-12-10T00:00:00Z"),
    issuedAt: new Date("2026-12-10T09:00:00Z"),
    totalExcludingTax: 300_000,
    totalIncludingTax: 351_000,
    creditedInclTax: 0,
    scheduleEntryId: null,
    advance: { mode: "percent", value: 30, baseContractTotal: 1_000_000 },
    ...overrides,
  });
  const steps = () => [
    entry("a"),
    entry("b", { value: 40, plannedDate: new Date("2027-01-20T00:00:00Z") }),
    entry("c", { type: "final", mode: "from_progress", value: null, plannedDate: new Date("2027-02-20T00:00:00Z") }),
  ];

  it("links an unlinked deposit invoice to the step of its percentage, then of its amount; running again changes nothing", () => {
    const first = planScheduleReconciliation(steps(), [invoice("i1")]);
    expect(first.changes).toEqual([{ entryId: "a", from: "planned", status: "issued", invoiceId: "i1", closedByInvoiceId: null }]);

    const byAmount = planScheduleReconciliation(steps(), [invoice("i2", { advance: { mode: "fixed", value: 400_000, baseContractTotal: 1_000_000 }, totalExcludingTax: 400_000 })]);
    expect(byAmount.changes).toEqual([{ entryId: "b", from: "planned", status: "issued", invoiceId: "i2", closedByInvoiceId: null }]);

    const done = steps();
    done[0] = { ...done[0], status: "issued", invoiceId: "i1" };
    expect(planScheduleReconciliation(done, [invoice("i1", { scheduleEntryId: "a" })]).changes).toEqual([]);
  });

  it("an invoice of the Factures module needs the contract total to match a percentage step", () => {
    const standard = invoice("s1", { kind: "standard", advance: null, totalExcludingTax: 400_000 });
    const blind = planScheduleReconciliation(steps(), [standard]);
    expect(blind.changes).toEqual([]);
    expect(blind.needsContractTotal).toBe(true);
    const seen = planScheduleReconciliation(steps(), [standard], 1_000_000);
    expect(seen.changes).toEqual([{ entryId: "b", from: "planned", status: "issued", invoiceId: "s1", closedByInvoiceId: null }]);
    // Another amount settles nothing.
    expect(planScheduleReconciliation(steps(), [{ ...standard, totalExcludingTax: 123_456 }], 1_000_000).changes).toEqual([]);
  });

  it("a step added after the invoice was issued is not settled by it", () => {
    const later = [entry("late", { createdAt: new Date("2026-12-12T00:00:00Z") })];
    expect(planScheduleReconciliation(later, [invoice("i1")]).changes).toEqual([]);
  });

  it("an invoice cancelled in full gives its step back and settles no other", () => {
    const stored = steps();
    stored[0] = { ...stored[0], status: "issued", invoiceId: "i1" };
    const plan = planScheduleReconciliation(stored, [invoice("i1", { scheduleEntryId: "a", creditedInclTax: 351_000 })]);
    expect(plan.changes).toEqual([{ entryId: "a", from: "issued", status: "planned", invoiceId: null, closedByInvoiceId: null }]);
  });

  it("the final invoice takes the final step and closes the steps still open; cancelled, it reopens them", () => {
    const stored = steps();
    stored[0] = { ...stored[0], status: "issued", invoiceId: "i1" };
    const final = invoice("f1", { kind: "final", advance: null, date: new Date("2026-12-15T00:00:00Z"), issuedAt: new Date("2026-12-15T09:00:00Z"), totalExcludingTax: 700_000, totalIncludingTax: 819_000 });
    const plan = planScheduleReconciliation(stored, [invoice("i1", { scheduleEntryId: "a" }), final]);
    expect(plan.changes).toEqual([
      { entryId: "b", from: "planned", status: "closed", invoiceId: null, closedByInvoiceId: "f1" },
      { entryId: "c", from: "planned", status: "issued", invoiceId: "f1", closedByInvoiceId: null },
    ]);

    const after: ReconcileEntry[] = [stored[0], { ...stored[1], status: "closed", closedByInvoiceId: "f1" }, { ...stored[2], status: "issued", invoiceId: "f1" }];
    expect(planScheduleReconciliation(after, [invoice("i1", { scheduleEntryId: "a" }), { ...final, scheduleEntryId: "c" }]).changes).toEqual([]);
    const reopened = planScheduleReconciliation(after, [invoice("i1", { scheduleEntryId: "a" }), { ...final, scheduleEntryId: "c", creditedInclTax: 819_000 }]);
    expect(reopened.changes.map((change) => [change.entryId, change.status])).toEqual([["b", "planned"], ["c", "planned"]]);
  });

  it("the wizard lists every step for every kind of invoice and preselects only a sure match", () => {
    const entries: ScheduleStepChoice[] = [
      { _id: "a", type: "advance", mode: "percent", value: 30, label: null, plannedDate: "2026-12-20", status: "issued" },
      { _id: "b", type: "advance", mode: "percent", value: 40, label: null, plannedDate: "2027-01-20", status: "planned" },
      { _id: "c", type: "final", mode: "from_progress", value: null, label: null, plannedDate: "2027-02-20", status: "planned" },
    ];
    expect(scheduleStepChoices(entries, "final").map((step) => step._id)).toEqual(["c", "a", "b"]);
    expect(scheduleStepChoices(entries, "progress").map((step) => step._id)).toEqual(["a", "b", "c"]);
    expect(scheduleStepChoices(entries, "full")).toHaveLength(3);
    expect(preselectedScheduleStep(entries, "final", { kind: "final" })).toBe("c");
    expect(preselectedScheduleStep(entries, "progress", { kind: "progress" })).toBe("");
    expect(preselectedScheduleStep(entries, "advance_percent", { kind: "advance", mode: "percent", value: 40 })).toBe("b");
    expect(preselectedScheduleStep(entries, "advance_percent", { kind: "advance", mode: "percent", value: 15 })).toBe("");
    // 30 % again: that step is already invoiced → the wizard refuses (and so does the server).
    expect(alreadyInvoicedScheduleStep(entries, "advance_percent", { amountExclTax: 300_000, contractTotal: 1_000_000 })?._id).toBe("a");
    expect(alreadyInvoicedScheduleStep(entries, "advance_percent", { amountExclTax: 400_000, contractTotal: 1_000_000 })).toBeNull();
  });
});
