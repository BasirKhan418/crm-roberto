/**
 * M10 §9 (min 3–9, live tender import): tests/fixtures/tenders/demo-live-import.xlsx + its .expected.json.
 * Run: npx tsx tests/fixtures/tenders/build-demo-live-import.ts
 *
 * A SHORT real public DPGF transcribed to XLSX (M10-D7 rule; source, buyer, date and reuse note in SOURCES.md):
 * "D.P.G.F. Lot n° 06 Travaux d'isolation et d'étanchéité de la toiture", Réhabilitation du grand bâtiment
 * « Bel'Air », Commune de Metzeral (68), published on metzeral.fr (March 2017). Numbers, designations, units and
 * quantities are the original ones (wrapped designations joined on one line); the contact block of the cover page
 * (names, phones, emails) and the empty totals block are not transcribed. NOT imported by the demo seed: it is
 * the file the presenter imports live; the deterministic M04 XLSX engine reads it without the AI step.
 * The .expected.json is generated from the SAME data, never from the extraction under test.
 */
import { promises as fs } from "fs";
import path from "path";

import * as XLSX from "xlsx";

import type { ExpectedRow } from "@/tests/fixtures/tenders/build-fixtures";

const DIR = path.join(process.cwd(), "tests", "fixtures", "tenders");
export const DEMO_LIVE_IMPORT_FILE = "demo-live-import.xlsx";

export const DEMO_LIVE_TITLE = "Commune de Metzeral - Réhabilitation du grand bâtiment « Bel’Air » - D.P.G.F. Lot n° 06 Travaux d’isolation et d’étanchéité de la toiture";
export const DEMO_LIVE_NOTE = "Les quantités ci-dessous sont des estimations. Les surfaces définitives seront à calculer par l’entreprise lors d’une visite avant dépôt des dossiers de candidature.";

export const DEMO_LIVE_ROWS: Array<[string, string, string, number | null]> = [
  ["6", "D.P.G.F. Travaux d’isolation et d’étanchéité", "", null],
  ["6.1", "Découpe avec soins de l’étanchéité et remise en place après pose du chéneau (coté nouveau bâtiment)", "ml", 57.5],
  ["6.2", "Nettoyage du support béton, fourniture et pose d’un pare-vapeur autocollant, y compris couche de primaire d’accrochage", "m²", 733.13],
  ["6.3", "Fond de chéneau en panneaux CBTH épaisseur 22 mm, réglage de pente compris", "ml", 57.5],
  ["6.4", "Cornière en tôle galvanisée épaisseur 1,2 mm pour raccord étanchéité – bâtiment principal.", "ml", 57.5],
  ["6.5", "Isolant en mousse de polyuréthane collé sur le pare-vapeur. Epaisseur isolant : 100 mm.", "m²", 733.13],
  ["6.6", "Bande périmétrique y compris fixation", "ml", 83.5],
  ["6.7", "Chéneau en membrane EPDM Dév. 1.3 mètre épaisseur 1.52 mm.", "ml", 57.5],
  ["6.8", "Bande périmétrique y compris fixation", "ml", 115],
  ["6.9", "Platine d’évacuation EP, D. 200 mm", "u", 3],
  ["6.10", "Fourniture et pose d’une étanchéité en membrane EPDM épaisseur 1.2 mm, collée sur isolant", "m²", 733.13],
  ["6.11", "Traitement des rives", "ml", 26],
];

export function demoLiveExpected(): ExpectedRow[] {
  return [
    { kind: "note", number: null, description: DEMO_LIVE_TITLE, unit: null, quantity: null },
    { kind: "note", number: null, description: DEMO_LIVE_NOTE, unit: null, quantity: null },
    ...DEMO_LIVE_ROWS.map(([number, description, unit, quantity]): ExpectedRow => ({
      kind: quantity === null ? "section" : "item",
      number,
      description,
      unit: unit || null,
      quantity,
    })),
  ];
}

export function buildDemoLiveImportXlsx(): Buffer {
  const aoa: unknown[][] = [
    [DEMO_LIVE_TITLE],
    [DEMO_LIVE_NOTE],
    [],
    ["N°", "Désignation", "Unité", "Qté", "P.U", "Montant H.T"],
    ...DEMO_LIVE_ROWS.map(([number, description, unit, quantity]) => [number, description, unit, quantity ?? "", "", ""]),
  ];
  const sheet = XLSX.utils.aoa_to_sheet(aoa);
  sheet["!merges"] = [
    { s: { r: 0, c: 0 }, e: { r: 0, c: 5 } },
    { s: { r: 1, c: 0 }, e: { r: 1, c: 5 } },
  ];
  sheet["!cols"] = [{ wch: 6 }, { wch: 90 }, { wch: 6 }, { wch: 10 }, { wch: 10 }, { wch: 14 }];
  const workbook = XLSX.utils.book_new();
  workbook.Props = { Title: DEMO_LIVE_TITLE, CreatedDate: new Date("2026-12-05T00:00:00Z") };
  XLSX.utils.book_append_sheet(workbook, sheet, "DPGF Lot 06");
  return XLSX.write(workbook, { type: "buffer", bookType: "xlsx", compression: true }) as Buffer;
}

export async function buildDemoLiveImport() {
  await fs.writeFile(path.join(DIR, DEMO_LIVE_IMPORT_FILE), buildDemoLiveImportXlsx());
  const expected = demoLiveExpected();
  await fs.writeFile(path.join(DIR, `${DEMO_LIVE_IMPORT_FILE}.expected.json`), `${JSON.stringify({ rows: expected }, null, 2)}\n`);
  console.log(`[fixtures] ${DEMO_LIVE_IMPORT_FILE} (${expected.length} rows)`);
}

if (process.argv[1] && /build-demo-live-import\.ts$/.test(process.argv[1])) {
  buildDemoLiveImport().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
