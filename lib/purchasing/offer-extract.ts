/**
 * Client spec 21 Dec 2026 §5.3: reads a supplier's offer (the PDF they e-mailed from their own software, or a scan /
 * photo) and PROPOSES unit prices, total, delivery date / lead time and validity for the requested lines. The user
 * always checks and corrects before validating (nothing is saved from here). Same engines as the tenders: pdfjs text,
 * tesseract OCR for scans, then the shared AI call (callOpenAIJson: trial quota + consumption metering) only when the
 * plain reading did not find everything. Server-only.
 */
import { callOpenAIJson } from "@/lib/ai/openai";
import { businessToday } from "@/lib/calendar/view";
import { parseMoney } from "@/lib/tenders/parse-number";

export type OfferRequestLine = { description: string; quantity: number; unit: string };

export type OfferProposal = {
  unitPrices: Array<number | null>;
  totalExclTax: number | null;
  deliveryDate: string | null;
  leadDays: number | null;
  validUntil: string | null;
  method: Array<"text" | "ocr" | "ai">;
  /** The plain text read (first 4 000 characters), shown under the form to help the check. */
  excerpt: string;
};

const TEXT_MIN_CHARS = 40;
const AI_TEXT_MAX = 12_000;

/** Text of the offer: the PDF text layer, else OCR (scans, photos). */
export async function readOfferText(bytes: Uint8Array, mimeType: string): Promise<{ text: string; method: "text" | "ocr" }> {
  if (mimeType === "application/pdf") {
    const { readPdfTextItems } = await import("@/lib/tenders/extract/pdf-text");
    const pages = await readPdfTextItems(bytes.slice());
    const text = pages
      .map((page) => {
        // Group the positioned items into lines by their y (pdfjs gives words / runs).
        const rows = new Map<number, Array<{ x: number; text: string }>>();
        for (const item of page.items) {
          const key = Math.round(item.y / 3);
          rows.set(key, [...(rows.get(key) ?? []), { x: item.x, text: item.text }]);
        }
        return [...rows.entries()]
          .sort((a, b) => a[0] - b[0])
          .map(([, items]) => items.sort((a, b) => a.x - b.x).map((entry) => entry.text).join(" ").replace(/\s+/g, " ").trim())
          .filter(Boolean)
          .join("\n");
      })
      .join("\n");
    if (text.replace(/\s/g, "").length >= TEXT_MIN_CHARS) return { text, method: "text" };
  }
  const { extractOcr } = await import("@/lib/tenders/extract/ocr");
  const result = await extractOcr(bytes, mimeType);
  return { text: result.lines.map((line) => line.text).join("\n"), method: "ocr" };
}

const DATE = /(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})/;
const MONEY = /\d{1,3}(?:[ .\u00a0\u202f]\d{3})*(?:,\d{1,4})|\d+(?:[.,]\d{1,4})?/g;

function toDay(match: RegExpMatchArray | null): string | null {
  if (!match) return null;
  const day = Number(match[1]);
  const month = Number(match[2]);
  let year = Number(match[3]);
  if (year < 100) year += 2000;
  if (!(day >= 1 && day <= 31 && month >= 1 && month <= 12 && year >= 2000 && year <= 2100)) return null;
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function addDays(day: string, days: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function amounts(line: string): number[] {
  // Dates are not amounts.
  const cleaned = line.replace(new RegExp(DATE.source, "g"), " ").replace(/\b\d+\s?%/g, " ");
  return (cleaned.match(MONEY) ?? []).map((raw) => parseMoney(raw)).filter((value): value is number => typeof value === "number");
}

function words(text: string): string[] {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .split(/[^a-z0-9]+/)
    .filter((word) => word.length >= 3 && !/^\d+$/.test(word));
}

/** Plain reading: total HT, delivery / lead time, validity, and each requested line's unit price. */
export function parseOfferText(text: string, lines: readonly OfferRequestLine[], today: string): Omit<OfferProposal, "method" | "excerpt"> {
  const rows = text.split("\n").map((row) => row.trim()).filter(Boolean);
  const normalized = rows.map((row) => row.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, ""));
  let totalExclTax: number | null = null;
  let deliveryDate: string | null = null;
  let leadDays: number | null = null;
  let validUntil: string | null = null;
  rows.forEach((row, index) => {
    const lower = normalized[index];
    if (/\btotal\b/.test(lower) && /\b(ht|hors taxes?|h\.t\.|net|excl)/.test(lower) && !/\bttc\b/.test(lower)) {
      const values = amounts(row);
      if (values.length) totalExclTax = values[values.length - 1];
    }
    if (/livraison|livrable|delivery|livre le|disponib/.test(lower)) {
      const day = toDay(row.match(DATE));
      if (day && !deliveryDate) deliveryDate = day;
    }
    if (/delai|lead time|sous\s+\d+/.test(lower) && leadDays === null) {
      const match = lower.match(/(\d{1,3})\s*(jours?|j\b|days?|semaines?|weeks?)/);
      if (match) leadDays = Number(match[1]) * (/sem|week/.test(match[2]) ? 7 : 1);
    }
    if (/valid|validite|valable|expire/.test(lower) && !validUntil) {
      const day = toDay(row.match(DATE));
      if (day) validUntil = day;
    }
  });
  if (!deliveryDate && leadDays !== null) deliveryDate = addDays(today, leadDays);

  const unitPrices = lines.map((line) => {
    const wanted = new Set(words(line.description));
    let best: { score: number; row: string } | null = null;
    for (const row of rows) {
      const overlap = words(row).filter((word) => wanted.has(word)).length;
      if (overlap > 0 && amounts(row).length > 0 && (!best || overlap > best.score)) best = { score: overlap, row };
    }
    if (!best) return null;
    const values = amounts(best.row);
    // unit price × requested quantity = a line total on the same row → that is the unit price.
    for (const value of values) {
      if (values.some((other) => other !== value && Math.abs(Math.round(value * line.quantity * 100) / 100 - other) <= 0.05)) return value;
    }
    // Else the smallest amount that is not the quantity itself.
    const candidates = values.filter((value) => value !== line.quantity && value > 0);
    return candidates.length ? Math.min(...candidates) : null;
  });
  if (totalExclTax === null && unitPrices.every((price) => typeof price === "number")) {
    totalExclTax = Math.round(lines.reduce((sum, line, index) => sum + (unitPrices[index] as number) * line.quantity, 0) * 100) / 100;
  }
  return { unitPrices, totalExclTax, deliveryDate, leadDays, validUntil };
}

const OFFER_SCHEMA_NAME = "supplier_offer_extraction";
const OFFER_JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["lines", "totalExclTax", "deliveryDate", "leadTimeDays", "validUntil"],
  properties: {
    lines: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["requestIndex", "unitPrice"],
        properties: { requestIndex: { type: "integer" }, unitPrice: { type: ["number", "null"] } },
      },
    },
    totalExclTax: { type: ["number", "null"] },
    deliveryDate: { type: ["string", "null"], description: "YYYY-MM-DD" },
    leadTimeDays: { type: ["integer", "null"] },
    validUntil: { type: ["string", "null"], description: "YYYY-MM-DD" },
  },
} as const;

type AiOffer = { lines?: Array<{ requestIndex?: number; unitPrice?: number | null }>; totalExclTax?: number | null; deliveryDate?: string | null; leadTimeDays?: number | null; validUntil?: string | null };
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const price = (value: unknown) => (typeof value === "number" && Number.isFinite(value) && value >= 0 && value < 1_000_000_000 ? Math.round(value * 10000) / 10000 : null);

export async function proposeOffer(params: { bytes: Uint8Array; mimeType: string; lines: readonly OfferRequestLine[]; companyId: string; today?: string }): Promise<OfferProposal> {
  const today = params.today ?? businessToday(new Date());
  const read = await readOfferText(params.bytes, params.mimeType);
  const plain = parseOfferText(read.text, params.lines, today);
  const method: OfferProposal["method"] = [read.method];
  const missing = plain.totalExclTax === null || plain.deliveryDate === null || plain.unitPrices.some((value) => value === null);
  let proposal = plain;
  if (missing && read.text.trim()) {
    try {
      const answer = await callOpenAIJson<AiOffer>({
        system:
          "You read a supplier's price offer (French or English, building materials). Return the unit price excl. VAT of each requested line (by requestIndex), the total excl. VAT, the delivery date or lead time in days, and the validity date. Never invent a value: null when the document does not say it. Dates as YYYY-MM-DD.",
        user: JSON.stringify({ today, requested: params.lines.map((line, index) => ({ requestIndex: index, description: line.description, quantity: line.quantity, unit: line.unit })), offerText: read.text.slice(0, AI_TEXT_MAX) }),
        schemaName: OFFER_SCHEMA_NAME,
        jsonSchema: OFFER_JSON_SCHEMA as unknown as Record<string, unknown>,
        companyId: params.companyId,
      });
      const aiPrices = params.lines.map((_, index) => price(answer.lines?.find((line) => line.requestIndex === index)?.unitPrice));
      const aiDelivery = typeof answer.deliveryDate === "string" && DAY.test(answer.deliveryDate) ? answer.deliveryDate : null;
      const aiLead = typeof answer.leadTimeDays === "number" && answer.leadTimeDays >= 0 && answer.leadTimeDays < 1000 ? Math.round(answer.leadTimeDays) : null;
      // The plain reading wins where it found something; the AI fills the gaps.
      proposal = {
        unitPrices: plain.unitPrices.map((value, index) => value ?? aiPrices[index]),
        totalExclTax: plain.totalExclTax ?? price(answer.totalExclTax),
        deliveryDate: plain.deliveryDate ?? aiDelivery ?? (aiLead !== null ? addDays(today, aiLead) : null),
        leadDays: plain.leadDays ?? aiLead,
        validUntil: plain.validUntil ?? (typeof answer.validUntil === "string" && DAY.test(answer.validUntil) ? answer.validUntil : null),
      };
      method.push("ai");
    } catch (error) {
      console.error("[price-request] AI reading skipped", error instanceof Error ? error.message : error);
    }
  }
  return { ...proposal, method, excerpt: read.text.slice(0, 4000) };
}
