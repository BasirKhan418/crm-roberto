/**
 * Browser re-test of the waterproofing spec (21 Dec 2026), phases 2-3, run on 22 Dec 2026. Each case pins a bug found
 * in the browser so it cannot come back:
 *  - AO4: a special line added between 8.5 and 8.6 was numbered « 8.6 » too;
 *  - AO4: a Word bordereau without price columns got its descriptions overwritten (the columns are added instead);
 *  - CH2: the journal showed « 1.2 Relevés d'étanchéité » without the quantity of the day;
 *  - CH3: a project without a start date never got its first « compte rendu » reminder;
 *  - CH4: a reported extra work showed 0,00 € in the list instead of the site estimate.
 */
import { describe, expect, it } from "vitest";

import { nextReportDue } from "@/lib/client-reports/helpers";
import { suggestedReportTotal } from "@/lib/construction/ui-amendments";
import { reportWorkItemLabel } from "@/lib/daily-reports/helpers";
import { fillDocumentXml } from "@/lib/tenders/priced-file";
import type { PricingRow } from "@/lib/tenders/pricing";
import { autoNumbers } from "@/lib/tenders/review-editor";

describe("AO4 — numbering of a special line", () => {
  it("never repeats a number the document already gives", () => {
    const rows = [
      { rowId: "s", kind: "section" as const, number: "8", hidden: false },
      { rowId: "a", kind: "item" as const, number: "8.5", hidden: false },
      { rowId: "special", kind: "item" as const, number: null, hidden: false },
      { rowId: "b", kind: "item" as const, number: "8.6", hidden: false },
    ];
    const numbers = autoNumbers(rows);
    // Second item of section 8 → « 8.2 »: free, so it is used.
    expect(numbers.get("special")).toBe("8.2");
    const clash = autoNumbers([
      { rowId: "s", kind: "section" as const, number: "8", hidden: false },
      { rowId: "x", kind: "item" as const, number: "8.2", hidden: false },
      { rowId: "special", kind: "item" as const, number: null, hidden: false },
    ]);
    expect(clash.has("special")).toBe(false);
  });
});

describe("AO4 — Word bordereau without price columns", () => {
  it("adds the price columns and keeps every description", () => {
    const cell = (text: string) => `<w:tc><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:tc>`;
    const row = (...cells: string[]) => `<w:tr>${cells.map(cell).join("")}</w:tr>`;
    const xml = `<w:body><w:tbl>${row("N°", "Désignation", "Unité", "Qté")}${row("8.1", "Membrane bitumineuse", "m²", "120")}</w:tbl></w:body>`;
    const rows: PricingRow[] = [{ rowId: "a", kind: "item", number: "8.1", quantity: 120, unitPriceExcludingTax: 2450 }];
    const { xml: filled, written } = fillDocumentXml(xml, { bytes: new Uint8Array(), mimeType: "", fileName: "b.docx", rows, zones: [] });
    expect(written).toBeGreaterThan(0);
    expect(filled).toContain("Membrane bitumineuse");
    expect(filled).toContain("24,50 €");
    expect(filled).toContain("2 940,00 €");
  });
});

describe("CH2 — journal line of a work item", () => {
  const item = { _id: "w1", number: "1.2", description: "Relevés d'étanchéité", unit: "ml" };
  it("shows the quantity of the day with its unit, or « Terminé »", () => {
    expect(reportWorkItemLabel(item, [{ workItemId: "w1", quantity: 5, completed: false }], { locale: "fr", doneLabel: "Terminé" })).toBe("1.2 Relevés d'étanchéité · +5 ml");
    expect(reportWorkItemLabel(item, [{ workItemId: "w1", quantity: 2.5, completed: false }], { locale: "fr", doneLabel: "Terminé" })).toBe("1.2 Relevés d'étanchéité · +2,5 ml");
    expect(reportWorkItemLabel(item, [{ workItemId: "w1", quantity: null, completed: true }], { locale: "fr", doneLabel: "Terminé" })).toBe("1.2 Relevés d'étanchéité · Terminé");
    expect(reportWorkItemLabel(item, [], { locale: "fr", doneLabel: "Terminé" })).toBe("1.2 Relevés d'étanchéité");
  });
});

describe("CH3 — first reminder without a start date", () => {
  it("counts from the project's creation when there is neither a report sent nor a start date", () => {
    expect(nextReportDue({ frequency: "weekly", lastSentDay: null, startDay: null, createdDay: "2026-12-10" })).toBe("2026-12-17");
    expect(nextReportDue({ frequency: "weekly", lastSentDay: null, startDay: "2026-12-01", createdDay: "2026-12-10" })).toBe("2026-12-08");
    expect(nextReportDue({ frequency: "weekly", lastSentDay: "2026-12-21", startDay: "2026-12-01", createdDay: "2026-12-10" })).toBe("2026-12-28");
    expect(nextReportDue({ frequency: "never", lastSentDay: null, startDay: null, createdDay: "2026-12-10" })).toBeNull();
  });
});

describe("CH4 — site estimate of a reported extra work", () => {
  it("sums quantity × price of the priced lines (cents), null when nothing is priced", () => {
    expect(suggestedReportTotal([{ quantity: 10, unitPriceExclTax: 10_000 }, { quantity: 2, unitPriceExclTax: 1_000 }])).toBe(102_000);
    expect(suggestedReportTotal([{ quantity: 10, unitPriceExclTax: null }, { quantity: 3, unitPriceExclTax: 7_000 }])).toBe(21_000);
    expect(suggestedReportTotal([{ quantity: 10, unitPriceExclTax: null }])).toBeNull();
    expect(suggestedReportTotal([])).toBeNull();
  });
});
