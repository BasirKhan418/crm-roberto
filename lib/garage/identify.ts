/**
 * Garage sector, phase 5 slice 1 (automotive requirements §4, §19): reading a registration certificate or a plate
 * photo. Pure helpers (no I/O), shared by the route and the tests.
 * - The EU harmonised certificate (Directive 1999/37/EC, used in Luxembourg) labels its fields with codes:
 *   A plate, B first registration, D.1 make, D.2 type / variant / version, D.3 commercial name, E VIN,
 *   P.1 capacity (cm³), P.2 power (kW), P.3 fuel, R colour. Each code found on an OCR line gives a field.
 * - Outside codes, a VIN (17 characters, no I / O / Q) and plate patterns are searched in the text.
 * - An AI answer is only kept when its value is found in the OCR text (never invented); deterministic values win.
 * Every field is a suggestion: the user reviews and edits it before anything is saved.
 */
import { VEHICLE_FUELS } from "@/lib/vehicles/format";

export const IDENTIFY_FIELDS = ["plate", "vin", "make", "model", "version", "firstRegistration", "manufactureYear", "engineCc", "powerKw", "fuel", "colour"] as const;
export type IdentifyField = (typeof IDENTIFY_FIELDS)[number];
export type IdentifySource = "certificate" | "pattern" | "ai";
export type IdentifyConfidence = "high" | "medium" | "low";
export type IdentifiedValue = { value: string; source: IdentifySource; confidence: IdentifyConfidence };
export type IdentifyResult = Partial<Record<IdentifyField, IdentifiedValue>>;

export const IDENTIFY_MAX_BYTES = 10 * 1024 * 1024;
export const IDENTIFY_MIME_TYPES = ["image/jpeg", "image/png", "image/webp", "image/heic", "application/pdf"] as const;
/** Scans per user per 10 minutes (OCR is heavy; the AI step costs per call). */
export const IDENTIFY_RATE_LIMIT = { limit: 20, windowSeconds: 600 } as const;

const VIN_RE = /\b[A-HJ-NPR-Z0-9]{17}\b/;
const VIN_CHARS = /^[A-HJ-NPR-Z0-9]{17}$/;

export function isVin(value: string): boolean {
  return VIN_CHARS.test(value) && /\d/.test(value) && /[A-Z]/.test(value);
}

/** Alphanumeric upper-case form used to check that a value is really in the text. */
export const alnumKey = (value: string) =>
  value
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");

/** A value counts as read when its alphanumeric form appears in the OCR text's alphanumeric form. */
export function foundInText(value: string, text: string): boolean {
  const key = alnumKey(value);
  return key.length >= 1 && alnumKey(text).includes(key);
}

/**
 * Plates: Luxembourg (AB 1234, AB1234, 1234 / 12345 with letters prefix optional), France (AB-123-CD),
 * Belgium (1-ABC-123), Germany (B-AB 1234), Netherlands (AB-123-C / 12-ABC-3) and generic 2–10 characters with a digit.
 */
const PLATE_PATTERNS = [/\b[A-Z]{2}-\d{3}-[A-Z]{2}\b/, /\b\d-[A-Z]{3}-\d{3}\b/, /\b[A-Z]{1,3}-[A-Z]{1,2} ?\d{1,4}[EH]?\b/, /\b[A-Z]{2} ?\d{4}\b/, /\b[A-Z0-9]{1,3}-[A-Z0-9]{2,3}-[A-Z0-9]{1,2}\b/];

export function looksLikePlate(value: string): boolean {
  const compact = value.trim().toUpperCase();
  const key = alnumKey(compact);
  return key.length >= 2 && key.length <= 10 && /\d/.test(key) && /^[A-Z0-9 -]+$/.test(compact);
}

/** "12.03.2019", "12/03/2019", "2019-03-12" → "2019-03-12"; null when not a real date. */
export function parseCertificateDate(value: string): string | null {
  const text = value.trim();
  let year: number, month: number, day: number;
  const dmy = text.match(/\b(\d{1,2})[./-](\d{1,2})[./-](\d{4})\b/);
  const ymd = text.match(/\b(\d{4})-(\d{2})-(\d{2})\b/);
  if (dmy) [day, month, year] = [Number(dmy[1]), Number(dmy[2]), Number(dmy[3])];
  else if (ymd) [year, month, day] = [Number(ymd[1]), Number(ymd[2]), Number(ymd[3])];
  else return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day || year < 1900 || year > 2100) return null;
  return `${String(year)}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

const FUEL_WORDS: Array<[RegExp, (typeof VEHICLE_FUELS)[number]]> = [
  [/HYBRID|HYBRIDE|ELEC\s*\/\s*(ESS|PETROL|DIESEL|GAZOLE)|(ESS|PETROL|DIESEL|GAZOLE)\s*\/\s*ELEC/i, "hybrid"],
  [/DIESEL|GAZOLE|GASOIL|\bGO\b/i, "diesel"],
  [/ESSENCE|PETROL|BENZIN|GASOLINE|\bES\b/i, "petrol"],
  [/ELECTRI|ELEKTRO|\bEL\b|\bEE\b/i, "electric"],
  [/LPG|GPL|AUTOGAS|\bGP\b/i, "lpg"],
];

export function mapFuel(value: string): (typeof VEHICLE_FUELS)[number] | null {
  for (const [pattern, fuel] of FUEL_WORDS) if (pattern.test(value)) return fuel;
  return null;
}

const CODE_RE = /^\s*\(?(A|B|D\.?1|D\.?2|D\.?3|E|P\.?1|P\.?2|P\.?3|R)\)?(?:[\s.:)\-]+)(.+)$/i;

/** Code A glued to a plate of letters and digits ("ARB 4821", "AAB1234"): the plate is the rest of the line. */
const GLUED_PLATE_RE = /^A([A-Z]{1,3}[ -]?\d{1,5}|\d{1,6}|[A-Z]{1,3}[ -]?\d{1,4}[ -]?[A-Z]{1,3})$/;

const clean = (value: string) => value.replace(/\s+/g, " ").replace(/^[\s:.\-]+|[\s:.\-]+$/g, "").trim();

/** Deterministic reading of the OCR text: certificate codes first, then VIN / plate patterns. */
export function parseRegistrationText(text: string): IdentifyResult {
  const result: IdentifyResult = {};
  const put = (field: IdentifyField, value: string | null, source: IdentifySource, confidence: IdentifyConfidence) => {
    if (value && !result[field]) result[field] = { value, source, confidence };
  };

  // OCR often glues the code A to the plate ("ARB 4821" for "A  RB 4821"). Only trusted on a certificate (two other
  // codes read with a valid value), never on a photo of a plate where "AB-123-CD" is the plate itself. Medium confidence: the user checks it.
  let gluedPlate: string | null = null;
  for (const rawLine of text.split(/\r?\n/)) {
    const match = rawLine.match(CODE_RE);
    if (!match) {
      const glued = rawLine.trim().match(GLUED_PLATE_RE);
      if (glued && !gluedPlate && looksLikePlate(glued[1])) gluedPlate = clean(glued[1]).toUpperCase();
      continue;
    }
    const code = match[1].toUpperCase().replace(".", "");
    const value = clean(match[2]);
    if (!value) continue;
    switch (code) {
      case "A":
        if (looksLikePlate(value)) put("plate", value.toUpperCase(), "certificate", "high");
        break;
      case "B": {
        const date = parseCertificateDate(value);
        if (date) put("firstRegistration", date, "certificate", "high");
        break;
      }
      case "D1":
        if (/[A-Z]{2,}/i.test(value)) put("make", value.toUpperCase().slice(0, 60), "certificate", "high");
        break;
      case "D2":
        put("version", value.slice(0, 80), "certificate", "medium");
        break;
      case "D3":
        put("model", value.slice(0, 60), "certificate", "high");
        break;
      case "E": {
        const vin = alnumKey(value).slice(0, 17);
        if (isVin(vin)) put("vin", vin, "certificate", "high");
        break;
      }
      case "P1": {
        const cc = Number(value.match(/\d{2,5}/)?.[0]);
        if (cc >= 50 && cc <= 10000) put("engineCc", String(cc), "certificate", "high");
        break;
      }
      case "P2": {
        const kw = Number(value.replace(",", ".").match(/\d{1,4}(?:\.\d+)?/)?.[0]);
        if (kw >= 1 && kw <= 1500) put("powerKw", String(Math.round(kw)), "certificate", "high");
        break;
      }
      case "P3": {
        const fuel = mapFuel(value);
        if (fuel) put("fuel", fuel, "certificate", "high");
        break;
      }
      case "R":
        if (/^[A-Za-zÀ-ÿ /-]{3,30}$/.test(value)) put("colour", value.toLowerCase(), "certificate", "medium");
        break;
    }
  }
  const codesRead = Object.values(result).filter((field) => field?.source === "certificate").length;
  if (gluedPlate && codesRead >= 2) put("plate", gluedPlate, "certificate", "medium");

  // Outside the codes: a VIN anywhere, then a plate.
  if (!result.vin) {
    const upper = text.toUpperCase();
    const candidates = upper.match(new RegExp(VIN_RE.source, "g")) ?? [];
    const vin = candidates.find(isVin);
    if (vin) put("vin", vin, "pattern", "medium");
  }
  if (!result.plate) {
    const upper = text.toUpperCase();
    for (const pattern of PLATE_PATTERNS) {
      const found = upper.match(pattern)?.[0];
      if (found && looksLikePlate(found) && found.replace(/[^A-Z0-9]/g, "") !== result.vin?.value) {
        put("plate", found, "pattern", "low");
        break;
      }
    }
  }
  if (result.firstRegistration && !result.manufactureYear) {
    // The first registration year is a hint, not the manufacturing year: low confidence.
    put("manufactureYear", result.firstRegistration.value.slice(0, 4), result.firstRegistration.source, "low");
  }
  return result;
}

export type AiRegistrationAnswer = Partial<Record<IdentifyField, string | null>>;

/**
 * Merges the AI answer: a field is added only when the deterministic reading has none, the value is valid for the
 * field and its characters are found in the OCR text (dates: their digits).
 */
export function mergeAiAnswer(result: IdentifyResult, answer: AiRegistrationAnswer | null | undefined, text: string): IdentifyResult {
  if (!answer) return result;
  const merged: IdentifyResult = { ...result };
  for (const field of IDENTIFY_FIELDS) {
    const raw = answer[field];
    if (merged[field] || typeof raw !== "string" || !raw.trim()) continue;
    const value = raw.trim();
    let normalized: string | null = value;
    let evidence = value;
    if (field === "vin") normalized = isVin(alnumKey(value)) ? alnumKey(value) : null;
    else if (field === "plate") normalized = looksLikePlate(value) ? value.toUpperCase() : null;
    else if (field === "firstRegistration") {
      normalized = parseCertificateDate(value);
      evidence = normalized ? [normalized.slice(8, 10), normalized.slice(5, 7), normalized.slice(0, 4)].join("") : value;
    } else if (field === "fuel") {
      normalized = (VEHICLE_FUELS as readonly string[]).includes(value) ? value : mapFuel(value);
      evidence = "";
    } else if (field === "manufactureYear") normalized = /^(19|20)\d{2}$/.test(value) ? value : null;
    else if (field === "engineCc" || field === "powerKw") normalized = /^\d{1,5}$/.test(value) ? value : null;
    if (!normalized) continue;
    // Fuel words vary (Diesel / Gazole): accept when the text names a fuel the mapping recognises.
    const read = field === "fuel" ? mapFuel(text) === normalized : field === "firstRegistration" ? alnumKey(text).includes(evidence) || foundInText(value, text) : foundInText(evidence, text);
    if (read) merged[field] = { value: normalized, source: "ai", confidence: "medium" };
  }
  return merged;
}

export const REGISTRATION_AI_SCHEMA_NAME = "vehicle_registration_extraction";

export const REGISTRATION_AI_JSON_SCHEMA: Record<string, unknown> = {
  type: "object",
  additionalProperties: false,
  properties: Object.fromEntries(IDENTIFY_FIELDS.map((field) => [field, { type: ["string", "null"] }])),
  required: [...IDENTIFY_FIELDS],
};

export const REGISTRATION_AI_SYSTEM_PROMPT = [
  "You read OCR text of a European vehicle registration certificate (or a photo of a number plate).",
  "Return only values printed in the text. If a value is not clearly present, return null. Never guess or complete a value.",
  "Fields: plate (code A), vin (code E, 17 characters), make (D.1), version (D.2), model (D.3), firstRegistration (code B, as YYYY-MM-DD),",
  "manufactureYear (only if printed as such), engineCc (P.1, digits), powerKw (P.2, digits), fuel (P.3: petrol, diesel, hybrid, electric, lpg or other), colour (R).",
  "Ignore the holder's name and address.",
].join(" ");
