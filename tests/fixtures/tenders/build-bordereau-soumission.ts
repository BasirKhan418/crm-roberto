/**
 * Client spec 21 Dec 2026 §2.3: a generated « Bordereau de soumission » (waterproofing lot) in the layout of the
 * Luxembourg public tenders the client receives. Run: npx tsx tests/fixtures/tenders/build-bordereau-soumission.ts
 *
 * GENERATED test copy (decision of 21 Dec 2026): the client's real file replaces or joins it when Roberto sends it.
 * Four pages numbered 29 to 32 like an extract of a longer document, with what the spec lists:
 *  - positions « 8.1 » … with unit and quantity, and dotted fill-in fields « ........ » in Prix unitaire / Montant;
 *  - long « Le prix comprend : … » texts in several paragraphs under a position (never lines of their own);
 *  - « Marque et produit proposé : ……… (fiche technique à joindre) » and « P.u.e.t.l. : ……… » (unit price in words);
 *  - « À REPORTER : …… » at the bottom of each page and « REPORT : …… » at the top of the next one; « TOTAL HT : …… ».
 * The .expected.json is written from the SAME data, never from the extraction under test.
 */
import { promises as fs } from "fs";
import path from "path";

import { Document, Page, renderToBuffer, StyleSheet, Text, View, type DocumentProps } from "@react-pdf/renderer";
import React from "react";

const DIR = path.join(process.cwd(), "tests", "fixtures", "tenders");
export const BORDEREAU_FILE = "bordereau-soumission-etancheite.pdf";
export const BORDEREAU_TITLE = "BORDEREAU DE SOUMISSION – LOT 08 ÉTANCHÉITÉ – Résidence Op der Heed, Mersch";
export const FIRST_PAGE_NUMBER = 29;

type Position = {
  number: string;
  description: string;
  unit: string;
  quantity: string;
  /** « Le prix comprend : … » paragraphs (each wrapped over several physical lines). */
  clause: string[];
  proposedProduct: boolean;
};

const DOTS = "................";
const WORDS_DOTS = "...............................................................";
const PRODUCT_DOTS = "........................................";

export const BORDEREAU_SECTION = { number: "8", description: "ÉTANCHÉITÉ TOITURE-TERRASSE" };

/** Pages of positions (each page ends with « À REPORTER », each next page starts with « REPORT »). */
export const BORDEREAU_PAGES: Position[][] = [
  [
    {
      number: "8.1",
      description: "Pare-vapeur en bitume élastomère soudé en plein sur dalle béton, y compris primaire d’accrochage.",
      unit: "m²",
      quantity: "865,40",
      clause: [
        "Le prix comprend : la fourniture et la mise en œuvre du primaire, du pare-vapeur et des renforts d’angle, les recouvrements de 10 cm minimum.",
        "Ainsi que toutes les sujétions de mise en œuvre au droit des émergences, des acrotères et des joints de dilatation.",
      ],
      proposedProduct: true,
    },
    {
      number: "8.2",
      description: "Isolation thermique en panneaux PIR épaisseur 140 mm, posés à joints décalés.",
      unit: "m²",
      quantity: "865,40",
      clause: ["Le prix comprend : la fixation mécanique des panneaux, les découpes et les chutes."],
      proposedProduct: true,
    },
  ],
  [
    {
      number: "8.3",
      description: "Étanchéité bicouche bitume élastomère SBS, première couche soudée, seconde couche autoprotégée ardoisée.",
      unit: "m²",
      quantity: "865,40",
      clause: [
        "Le prix comprend : les deux couches d’étanchéité, les recouvrements soudés, l’équerre de renfort en pied de relevé.",
        "Le prix comprend également le contrôle des soudures et la remise du rapport d’autocontrôle.",
      ],
      proposedProduct: true,
    },
    {
      number: "8.4",
      description: "Relevés d’étanchéité sur acrotère hauteur 30 cm avec protection aluminium.",
      unit: "ml",
      quantity: "142,50",
      clause: ["Le prix comprend : les bandes de renfort, la protection en tête et les fixations."],
      proposedProduct: false,
    },
  ],
  [
    {
      number: "8.5",
      description: "Naissance d’eaux pluviales en EPDM diamètre 100 mm avec crapaudine.",
      unit: "pce",
      quantity: "6",
      clause: ["Le prix comprend : le raccordement à la descente existante et l’essai d’étanchéité."],
      proposedProduct: true,
    },
  ],
  [
    {
      number: "8.6",
      description: "Trop-plein en EPDM diamètre 63 mm.",
      unit: "pce",
      quantity: "4",
      clause: [],
      proposedProduct: false,
    },
  ],
];

const styles = StyleSheet.create({
  page: { paddingTop: 30, paddingHorizontal: 36, paddingBottom: 30, fontSize: 7.5, fontFamily: "Helvetica" },
  title: { fontSize: 8, marginBottom: 8, textAlign: "center", fontFamily: "Helvetica-Bold" },
  row: { flexDirection: "row", minHeight: 11, alignItems: "center" },
  gap: { height: 7 },
  number: { width: 40 },
  description: { width: 250 },
  unit: { width: 35 },
  quantity: { width: 55, textAlign: "right", paddingRight: 6 },
  price: { width: 70, textAlign: "right" },
  total: { width: 70, textAlign: "right" },
  carry: { width: 380, textAlign: "right", fontFamily: "Helvetica-Bold", paddingRight: 10 },
  footer: { position: "absolute", bottom: 14, left: 0, right: 0, textAlign: "center", fontSize: 7 },
});

/** Greedy word wrap at `width` characters (one physical PDF line per chunk). */
function wrap(text: string, width = 62): string[] {
  const lines: string[] = [];
  let current = "";
  for (const word of text.split(/\s+/)) {
    if (current && `${current} ${word}`.length > width) {
      lines.push(current);
      current = word;
    } else {
      current = current ? `${current} ${word}` : word;
    }
  }
  if (current) lines.push(current);
  return lines;
}

function cells(values: [string, string, string, string, string, string], key: string, bold = false) {
  const font = bold ? { fontFamily: "Helvetica-Bold" } : {};
  return React.createElement(
    View,
    { key, style: styles.row },
    React.createElement(Text, { style: [styles.number, font] }, values[0]),
    React.createElement(Text, { style: [styles.description, font] }, values[1]),
    React.createElement(Text, { style: styles.unit }, values[2]),
    React.createElement(Text, { style: styles.quantity }, values[3]),
    React.createElement(Text, { style: styles.price }, values[4]),
    React.createElement(Text, { style: styles.total }, values[5])
  );
}

function carry(label: string, key: string) {
  return React.createElement(
    View,
    { key, style: styles.row },
    React.createElement(Text, { style: styles.carry }, label),
    React.createElement(Text, { style: styles.price }, ""),
    React.createElement(Text, { style: styles.total }, DOTS)
  );
}

const gap = (key: string) => React.createElement(View, { key, style: styles.gap });

/** Physical lines of one position: the first line carries unit, quantity and the dotted price fields. */
function position(item: Position, key: string) {
  const lines = wrap(item.description);
  const out = lines.map((line, index) => cells([index === 0 ? item.number : "", line, index === 0 ? item.unit : "", index === 0 ? item.quantity : "", index === 0 ? DOTS : "", index === 0 ? DOTS : ""], `${key}-d${index}`));
  item.clause.forEach((paragraph, paragraphIndex) => {
    // A blank space before each paragraph (two paragraphs of text, not one wrapped line).
    out.push(gap(`${key}-g${paragraphIndex}`));
    wrap(paragraph).forEach((line, index) => out.push(cells(["", line, "", "", "", ""], `${key}-c${paragraphIndex}-${index}`)));
  });
  if (item.proposedProduct) out.push(cells(["", `Marque et produit proposé : ${PRODUCT_DOTS} (fiche technique à joindre)`, "", "", "", ""], `${key}-m`));
  out.push(cells(["", `P.u.e.t.l. : ${WORDS_DOTS}`, "", "", "", ""], `${key}-w`));
  out.push(gap(`${key}-end`));
  return out;
}

export async function buildBordereauPdf(): Promise<Buffer> {
  const last = BORDEREAU_PAGES.length - 1;
  const document = React.createElement(
    Document,
    { title: BORDEREAU_TITLE, creationDate: new Date("2026-12-21T00:00:00Z") },
    ...BORDEREAU_PAGES.map((items, pageIndex) =>
      React.createElement(
        Page,
        { key: `page${pageIndex}`, size: "A4", style: styles.page },
        React.createElement(Text, { style: styles.title }, BORDEREAU_TITLE),
        cells(["Pos.", "Désignation", "Unité", "Quantité", "Prix unitaire", "Montant"], "header", true),
        ...(pageIndex > 0 ? [carry("REPORT :", "report")] : [cells([BORDEREAU_SECTION.number, BORDEREAU_SECTION.description, "", "", "", ""], "section", true)]),
        ...items.flatMap((item, index) => position(item, `p${pageIndex}-${index}`)),
        pageIndex < last ? carry("À REPORTER :", "carry") : carry("TOTAL HT :", "total"),
        React.createElement(Text, { style: styles.footer, fixed: true }, `Page ${FIRST_PAGE_NUMBER + pageIndex}`)
      )
    )
  );
  return renderToBuffer(document as unknown as React.ReactElement<DocumentProps>);
}

export type BordereauExpected = {
  rows: Array<{ kind: string; number: string | null; description: string; unit: string | null; quantity: number | null; proposedProduct?: boolean; carry?: string }>;
  /** Zones per PDF page (1-based), by kind; per position: its zone kinds. */
  zonesByPosition: Record<string, string[]>;
  carryZones: Array<{ page: number; kind: string }>;
};

export function bordereauExpected(): BordereauExpected {
  const rows: BordereauExpected["rows"] = [
    { kind: "section", number: BORDEREAU_SECTION.number, description: BORDEREAU_SECTION.description, unit: null, quantity: null },
  ];
  const zonesByPosition: Record<string, string[]> = {};
  const carryZones: BordereauExpected["carryZones"] = [];
  BORDEREAU_PAGES.forEach((items, pageIndex) => {
    if (pageIndex > 0) {
      rows.push({ kind: "subtotal", number: null, description: "REPORT :", unit: null, quantity: null, carry: "carried" });
      carryZones.push({ page: pageIndex + 1, kind: "carried" });
    }
    for (const item of items) {
      rows.push({
        kind: "item",
        number: item.number,
        description: [item.description, ...item.clause].join(" "),
        unit: item.unit,
        quantity: Number(item.quantity.replace(",", ".")),
        ...(item.proposedProduct ? { proposedProduct: true } : {}),
      });
      zonesByPosition[item.number] = ["unit_price", "line_total", ...(item.proposedProduct ? ["proposed_product"] : []), "price_in_words"];
    }
    if (pageIndex < BORDEREAU_PAGES.length - 1) {
      rows.push({ kind: "subtotal", number: null, description: "À REPORTER :", unit: null, quantity: null, carry: "carry_forward" });
      carryZones.push({ page: pageIndex + 1, kind: "carry_forward" });
    } else {
      rows.push({ kind: "subtotal", number: null, description: "TOTAL HT :", unit: null, quantity: null });
      carryZones.push({ page: pageIndex + 1, kind: "total" });
    }
  });
  return { rows, zonesByPosition, carryZones };
}

export async function buildBordereau() {
  await fs.writeFile(path.join(DIR, BORDEREAU_FILE), await buildBordereauPdf());
  await fs.writeFile(path.join(DIR, `${BORDEREAU_FILE}.expected.json`), `${JSON.stringify(bordereauExpected(), null, 2)}\n`);
  console.log(`[fixtures] ${BORDEREAU_FILE}`);
}

if (process.argv[1] && /build-bordereau-soumission\.ts$/.test(process.argv[1])) {
  buildBordereau().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
