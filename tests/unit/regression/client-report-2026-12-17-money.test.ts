/**
 * Client report 17 Dec 2026 — money correctness (pure parts).
 *  - I14: the reminder e-mail shows the invoice's "reste à payer" (TTC − credit notes − payments), never the TTC; an
 *    empty "Pénalités de retard" line disappears; the e-mail is titled "Rappel – Facture" (formal notice: "Mise en
 *    demeure – Facture"); every default reminder subject starts with "Rappel" / "Reminder" (levels 1–3).
 *  - I15: list totals subtract credit notes; a credit note has nothing to pay; an invoice's remaining is TTC − credited
 *    − paid.
 *  - I8: a client without a street / postcode / town has no address (a country alone is not one).
 */
import { describe, expect, it } from "vitest";

import { remainingDueOf, payableTotalOf, creditedInclTaxOf } from "@/lib/construction/retention";
import { buildReminderEmailHtml } from "@/lib/email";
import { invoiceListTotals } from "@/lib/invoices/list-totals";
import { clientAddressMissing } from "@/lib/invoices/mandatory";
import { buildReminderVars, substituteVariables } from "@/lib/reminders/substitute-variables";
import { DEFAULT_REMINDER_TEMPLATES } from "@/lib/reminders/templates";

const nbsp = (text: string) => text.replace(/[\u00a0\u202f]/g, " ");

// The client's scenario: invoice 2 340,00 € TTC (2 000,00 HT, VAT 17 %), 1 000,00 € received.
const invoice = {
  invoiceNumber: "FAC-2026-007",
  date: new Date("2026-11-01T00:00:00Z"),
  dueDate: new Date("2026-12-01T00:00:00Z"),
  totalExcludingTax: 200_000,
  totalIncludingTax: 234_000,
  clientSnapshot: { fullName: "Copropriété Les Tilleuls" },
};

describe("I14 reminder e-mail", () => {
  it("{{amountDue}} is the remaining amount after payments (1 340,00 €), not the TTC", () => {
    const vars = buildReminderVars(invoice, null, { companyName: "APPLUX" }, "fr", { paidCents: 100_000 });
    expect(nbsp(vars.amountDue)).toBe("1 340,00 €");
    expect(nbsp(vars.amountOriginal)).toBe("2 340,00 €");
  });

  it("a credit note is deducted too (TTC − credited − paid)", () => {
    const credited = { ...invoice, creditedAmountExclTax: 50_000, creditedAmountInclTax: 58_500 };
    const vars = buildReminderVars(credited, null, null, "fr", { paidCents: 100_000 });
    expect(nbsp(vars.amountDue)).toBe("755,00 €");
  });

  it("drops the empty late-fees line in every default template, keeps the others", () => {
    for (const locale of ["fr", "en"] as const) {
      for (const level of ["soft", "firm", "final"] as const) {
        const template = DEFAULT_REMINDER_TEMPLATES[locale][level as keyof (typeof DEFAULT_REMINDER_TEMPLATES)["fr"]];
        if (!template) continue;
        const vars = buildReminderVars(invoice, null, { companyName: "APPLUX" }, locale, { paidCents: 100_000 });
        const body = substituteVariables(template.body, vars);
        expect(body).not.toMatch(/P[ée]nalit[ée]s de retard\s*:\s*$/im);
        expect(body).not.toMatch(/Late fees:\s*$/im);
        expect(body).not.toContain("{{");
      }
    }
    const kept = substituteVariables("Montant : {{amountDue}}\nPénalités de retard : {{lateFees}}\nMerci", {
      ...buildReminderVars(invoice, null, null, "fr", { paidCents: 0 }),
      lateFees: "40,00 €",
    });
    expect(kept).toContain("Pénalités de retard : 40,00 €");
  });

  it("is titled « Rappel – Facture » (EN « Reminder – Invoice »); a formal notice « Mise en demeure – Facture »", () => {
    const params = { to: "c@test.lu", clientName: "Client", companyName: "APPLUX", invoiceNumber: "FAC-2026-007", subject: "Rappel – facture FAC-2026-007", htmlBody: "<p>Bonjour</p>" };
    expect(buildReminderEmailHtml({ params, locale: "fr" })).toContain("Rappel – Facture");
    expect(buildReminderEmailHtml({ params, locale: "en" })).toContain("Reminder – Invoice");
    const notice = buildReminderEmailHtml({ params, locale: "fr", formalNotice: true });
    expect(notice).toContain("Mise en demeure – Facture");
    expect(notice).not.toContain("Rappel – Facture");
  });

  it("every default reminder subject before the formal notice starts with « Rappel » / « Reminder »", () => {
    for (const [locale, word] of [["fr", "Rappel"], ["en", "Reminder"]] as const) {
      const levels = Object.entries(DEFAULT_REMINDER_TEMPLATES[locale]);
      expect(levels.length).toBeGreaterThanOrEqual(4);
      for (const [level, template] of levels) {
        if (/formal|demeure/i.test(template.subject)) continue;
        expect(template.subject, `${locale}.${level}`).toMatch(new RegExp(`^${word}`));
      }
    }
  });
});

describe("I15 credit notes are subtracted", () => {
  // Invoice 1 000,00 HT / 1 170,00 TTC; credit note 200,00 HT / 234,00 TTC on it; a second invoice 500 / 585.
  const rows = [
    { invoiceKind: "standard", totalExcludingTax: 100_000, totalVat: 17_000, totalIncludingTax: 117_000, amountPaid: 0, remainingAmount: 93_600, status: "unpaid" },
    { invoiceKind: "credit_note", totalExcludingTax: 20_000, totalVat: 3_400, totalIncludingTax: 23_400, amountPaid: 0, remainingAmount: 0, status: "paid" },
    { invoiceKind: "standard", totalExcludingTax: 50_000, totalVat: 8_500, totalIncludingTax: 58_500, amountPaid: 58_500, remainingAmount: 0, status: "paid" },
  ];

  it("list totals: HT / TVA / TTC are invoices − credit note", () => {
    const totals = invoiceListTotals(rows as never);
    expect(totals).toEqual({ totalHT: 130_000, totalTVA: 22_100, totalTTC: 152_100, totalPaid: 58_500, totalDue: 93_600 });
  });

  it("a credit note has nothing to pay; the credited invoice's remaining is TTC − credited − paid", () => {
    expect(payableTotalOf({ invoiceKind: "credit_note", totalIncludingTax: 23_400 })).toBe(0);
    const credited = { totalExcludingTax: 100_000, totalIncludingTax: 117_000, creditedAmountExclTax: 20_000, creditedAmountInclTax: 23_400 };
    expect(creditedInclTaxOf(credited)).toBe(23_400);
    expect(remainingDueOf(credited, 0)).toBe(93_600);
    expect(remainingDueOf(credited, 50_000)).toBe(43_600);
    // Older credited invoices (no stored TTC): prorated from the HT credited.
    expect(creditedInclTaxOf({ totalExcludingTax: 100_000, totalIncludingTax: 117_000, creditedAmountExclTax: 20_000 })).toBe(23_400);
    // Never below zero.
    expect(remainingDueOf(credited, 999_999)).toBe(0);
  });
});

describe("I8 mandatory client address", () => {
  it("a street, a postcode or a town is an address; a country alone is not", () => {
    expect(clientAddressMissing(null)).toBe(true);
    expect(clientAddressMissing({ address: "", addressDetails: { country: "LU" } })).toBe(true);
    expect(clientAddressMissing({ address: "   ", addressDetails: null })).toBe(true);
    expect(clientAddressMissing({ address: "12 rue de la Gare, L-1611 Luxembourg" })).toBe(false);
    expect(clientAddressMissing({ addressDetails: { streetName: "rue de la Gare" } })).toBe(false);
    expect(clientAddressMissing({ addressDetails: { street: "rue de la Gare" } })).toBe(false);
    expect(clientAddressMissing({ addressDetails: { postalCode: "1611", city: "Luxembourg" } })).toBe(false);
  });
});
