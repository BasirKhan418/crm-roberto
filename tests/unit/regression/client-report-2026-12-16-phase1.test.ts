/**
 * Client functional test report of 16 Dec 2026 (Construction SA), phase 1: money correctness.
 * I2 « Reste à encaisser » excludes the retention still withheld; I5 French CSV; B6/I8 one overdue rule.
 */
import { describe, expect, it } from "vitest";

import { computeProjectFinancials, type FinanceWorkItem } from "@/lib/construction/project-finance";
import { buildTableCsvBuffer, FRENCH_CSV_OPTIONS } from "@/lib/exports/table-export";
import { overdueInvoiceMongoFilter } from "@/lib/invoices/overdue";
import { normalizeReminderTemplates } from "@/lib/reminders/templates";

const item = (id: string, price: number, qty: number): FinanceWorkItem =>
  ({ id, kind: "item", status: "active", unitPriceExclTax: price, contractQuantity: qty, vatRate: 17, completedQuantity: qty });

describe("I2: outstanding excludes the retention still withheld", () => {
  const base = {
    workItems: [item("w1", 100_000, 1)],
    amendments: [],
    creditNotes: [],
  };

  it("withheld retention is not counted as owed", () => {
    const result = computeProjectFinancials({
      ...base,
      invoices: [{ id: "i1", invoiceKind: "final", totalExcludingTax: 100_000, totalIncludingTax: 117_000, retention: { amount: 5_850, releasedAt: null } }],
      payments: [{ invoiceId: "i1", amount: 30_000, status: "succeeded" }],
    } as unknown as Parameters<typeof computeProjectFinancials>[0]);
    expect(result.OUT).toBe(117_000 - 5_850 - 30_000);
  });

  it("released retention is owed again", () => {
    const result = computeProjectFinancials({
      ...base,
      invoices: [{ id: "i1", invoiceKind: "final", totalExcludingTax: 100_000, totalIncludingTax: 117_000, retention: { amount: 5_850, releasedAt: new Date("2027-01-01") } }],
      payments: [],
    } as unknown as Parameters<typeof computeProjectFinancials>[0]);
    expect(result.OUT).toBe(117_000);
  });
});

describe("I5: French CSV opens in columns in Excel", () => {
  it("uses ';' and a decimal comma, keeps the BOM, quotes text with ';'", () => {
    const csv = buildTableCsvBuffer(["Numéro", "Objet", "Total TTC (EUR)"], [{ Numéro: "FAC-1", Objet: "Lot 1; façades", "Total TTC (EUR)": 1177.31 }], FRENCH_CSV_OPTIONS).toString("utf8");
    expect(csv.startsWith("﻿")).toBe(true);
    const [header, row] = csv.replace(/^﻿/, "").split("\n");
    expect(header).toBe("Numéro;Objet;Total TTC (EUR)");
    expect(row).toBe('FAC-1;"Lot 1; façades";1177,31');
  });

  it("default (English) output is unchanged", () => {
    const csv = buildTableCsvBuffer(["a", "b"], [{ a: "x", b: 1.5 }]).toString("utf8");
    expect(csv.replace(/^﻿/, "")).toBe("a,b\nx,1.5");
  });
});

describe("B6 / I8: one overdue rule", () => {
  it("is not paid and due before today (an invoice due today is not late)", () => {
    const filter = overdueInvoiceMongoFilter(new Date(2026, 11, 16, 15, 0, 0)) as { status: { $in: string[] }; dueDate: { $lt: Date } };
    expect(filter.status.$in).toEqual(["unpaid", "partial_paid", "overdue"]);
    expect(filter.dueDate.$lt.getTime()).toBe(new Date(2026, 11, 16, 0, 0, 0, 0).getTime());
  });
});

describe("I10: friendly reminder wording", () => {
  it("the old default « est arrivée à échéance » is replaced by a wording true before the due date", () => {
    const { templates } = normalizeReminderTemplates({
      fr: { soft: { subject: "Rappel", body: "Bonjour,\nla facture {{invoiceNumber}} du {{invoiceDate}} est arrivée à échéance le {{dueDate}}." } },
    } as Parameters<typeof normalizeReminderTemplates>[0]);
    expect(templates.fr.soft.body).toContain("a pour date d'échéance le {{dueDate}}");
    expect(templates.fr.soft.body).not.toContain("arrivée à échéance");
  });
});
