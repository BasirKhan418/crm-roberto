/**
 * Client spec 21 Dec 2026 §2.3 / §7 (AO3): the real « Bordereau de soumission » layout (generated copy in
 * tests/fixtures/tenders/bordereau-soumission-etancheite.pdf until the client's file arrives):
 *  - dotted fields become price zones on the original pages, not empty cells;
 *  - « P.u.e.t.l. » (unit price in words) and « Marque et produit proposé » are zones of their position, never lines;
 *  - « Le prix comprend : … » paragraphs stay in their position (no stray lines);
 *  - « À REPORTER » / « REPORT » are carry-overs (zones), never quote lines.
 */
import { readFileSync } from "fs";
import path from "path";

import { describe, expect, it } from "vitest";

import { tenderRowsToQuoteLines } from "@/db/repository/tender";
import { classifyLines } from "@/lib/tenders/classify";
import { runTenderPipeline } from "@/lib/tenders/pipeline";
import { mergeAiRows, type AiRow } from "@/lib/tenders/validate";
import { clampZoneBox, isDottedField, subtotalKindOf } from "@/lib/tenders/zones";
import type { BordereauExpected } from "@/tests/fixtures/tenders/build-bordereau-soumission";

const DIR = path.join(process.cwd(), "tests", "fixtures", "tenders");
const FILE = "bordereau-soumission-etancheite.pdf";
const expected = JSON.parse(readFileSync(path.join(DIR, `${FILE}.expected.json`), "utf8")) as BordereauExpected;

async function extract() {
  return runTenderPipeline({ sourceType: "pdf_text", mimeType: "application/pdf", fileName: FILE, bytes: readFileSync(path.join(DIR, FILE)), aiEnabled: false });
}

describe("AO3 bordereau de soumission", () => {
  it("reads the positions with their whole « Le prix comprend » text, and no stray line", async () => {
    const result = await extract();
    expect(result.rows.map((row) => ({ kind: row.kind, number: row.number, description: row.description, unit: row.unit, quantity: row.quantity }))).toEqual(
      expected.rows.map(({ kind, number, description, unit, quantity }) => ({ kind, number, description, unit, quantity }))
    );
    // No text line made of the fill-in lines.
    expect(result.rows.some((row) => /p\.u\.e\.t\.l|marque et produit|fiche technique/i.test(row.description))).toBe(false);
    for (const row of expected.rows.filter((entry) => entry.kind === "item")) {
      const found = result.rows.find((entry) => entry.number === row.number)!;
      expect(Boolean(found.requiresDatasheet), row.number ?? "").toBe(Boolean(row.proposedProduct));
    }
    const carries = result.rows.filter((row) => row.subtotalKind).map((row) => row.subtotalKind);
    expect(carries).toEqual(expected.rows.filter((row) => row.carry).map((row) => row.carry));
  });

  it("places the price zones on the dotted fields of each position", async () => {
    const result = await extract();
    const numberOf = new Map(result.rows.map((row) => [row.rowId, row.number]));
    for (const [number, kinds] of Object.entries(expected.zonesByPosition)) {
      const zones = result.zones.filter((zone) => zone.rowId && numberOf.get(zone.rowId) === number);
      expect(zones.map((zone) => zone.kind).sort(), number).toEqual([...kinds].sort());
    }
    expect(result.zones.filter((zone) => !zone.rowId).map((zone) => ({ page: zone.page, kind: zone.kind }))).toEqual(expected.carryZones);
    // Unit price left of the line total, on the same line; all zones inside an A4 page.
    for (const number of Object.keys(expected.zonesByPosition)) {
      const zones = result.zones.filter((zone) => zone.rowId && numberOf.get(zone.rowId) === number);
      const unit = zones.find((zone) => zone.kind === "unit_price")!;
      const total = zones.find((zone) => zone.kind === "line_total")!;
      expect(unit.page).toBe(total.page);
      expect(unit.bbox[1]).toBeCloseTo(total.bbox[1], 0);
      expect(unit.bbox[0] + unit.bbox[2]).toBeLessThanOrEqual(total.bbox[0]);
    }
    for (const zone of result.zones) {
      expect(zone.bbox[0] + zone.bbox[2]).toBeLessThanOrEqual(595.3);
      expect(zone.bbox[1] + zone.bbox[3]).toBeLessThanOrEqual(841.9);
      expect(zone.userPlaced).toBe(false);
    }
  });

  it("never turns a carry-over into a quote line", async () => {
    const result = await extract();
    const lines = tenderRowsToQuoteLines(result.rows, 17);
    expect(lines.some((line) => /reporter|report\s*:/i.test(line.name))).toBe(false);
    expect(lines.filter((line) => line.kind === "item").map((line) => line.number)).toEqual(["8.1", "8.2", "8.3", "8.4", "8.5", "8.6"]);
  });
});

describe("AO3 helpers", () => {
  it("dotted fields", () => {
    expect(isDottedField("................")).toBe(true);
    expect(isDottedField("……")).toBe(true);
    expect(isDottedField("_____")).toBe(true);
    expect(isDottedField("..")).toBe(false);
    expect(isDottedField("12,50")).toBe(false);
  });

  it("carry-over labels", () => {
    expect(subtotalKindOf("À REPORTER :")).toBe("carry_forward");
    expect(subtotalKindOf("a reporter")).toBe("carry_forward");
    expect(subtotalKindOf("REPORT :")).toBe("carried");
    expect(subtotalKindOf("Reporter la cote")).toBe(null);
    expect(subtotalKindOf("TOTAL HT :")).toBe("total");
  });

  it("keeps a zone inside its page", () => {
    expect(clampZoneBox([590, 830, 40, 20], { width: 595, height: 842 })).toEqual([555, 822, 40, 20]);
    expect(clampZoneBox([-5, 10, 2, 1], { width: 595, height: 842 })).toEqual([0, 10, 12, 6]);
  });
});

describe("AO3 with AI import on (production path)", () => {
  // The AI reads the fill-in lines as notes; the merge must keep them out of the text and keep the position's fields.
  const texts = [
    "8.1 Membrane bitumineuse SBS bicouche m² 120",
    "Le prix comprend : la fourniture, la pose et toutes sujétions.",
    "Marque et produit proposé : ............ (fiche technique à",
    "joindre)",
    "P.u.e.t.l. : ..........................",
    "8.2 Relevés d'étanchéité ml 45",
  ];
  const lines = texts.map((text, index) => ({ text, cells: [text], sourceRef: { line: index + 1 }, physical: false }));
  const deterministic = classifyLines(lines, { hasNumberColumn: false });
  const ai: AiRow[] = [
    { sourceLineIndexes: [0, 1], kind: "item", number: "8.1", description: "Membrane bitumineuse SBS bicouche Le prix comprend : la fourniture, la pose et toutes sujétions.", unit: "m²", quantity: 120 },
    { sourceLineIndexes: [2, 3], kind: "note", number: null, description: "Marque et produit proposé : ............ (fiche technique à joindre)", unit: null, quantity: null },
    { sourceLineIndexes: [4], kind: "note", number: null, description: "P.u.e.t.l. : ..........................", unit: null, quantity: null },
    { sourceLineIndexes: [5], kind: "item", number: "8.2", description: "Relevés d'étanchéité", unit: "ml", quantity: 45 },
  ];

  it("never turns « Marque et produit » / « joindre) » / « P.u.e.t.l. » into lines, and keeps the datasheet flag", () => {
    const { rows } = mergeAiRows({ lines, deterministic, chunks: [{ start: 0, end: lines.length, rows: ai }] });
    expect(rows.some((row) => /p\.u\.e\.t\.l|marque et produit|joindre\)/i.test(row.description))).toBe(false);
    expect(rows.filter((row) => row.issues?.includes("unassigned"))).toEqual([]);
    const first = rows.find((row) => row.number === "8.1")!;
    expect(first.requiresDatasheet).toBe(true);
    expect(first.zoneLines?.map((zone) => zone.kind).sort()).toEqual(["price_in_words", "proposed_product"]);
    expect(rows.filter((row) => row.kind === "item").map((row) => row.number)).toEqual(["8.1", "8.2"]);
  });
});
