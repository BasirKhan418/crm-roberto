/**
 * Client report 17 Dec 2026 (R17): the supplier name read on a receipt came out in capitals and without accents
 * (« MATERIAUX DU NORD SA »). The OCR now reads French + English and the AI is asked for the name as normally written;
 * a name still in capitals is put in normal case here, and a supplier already in the CRM always keeps its stored name.
 */

/** Legal forms and acronyms kept in capitals. */
const KEEP_UPPER = new Set([
  "sa", "sarl", "sàrl", "sas", "sasu", "eurl", "snc", "scs", "sca", "scop", "sprl", "srl", "bv", "nv", "gmbh", "ag",
  "kg", "ltd", "llc", "plc", "inc", "asbl", "sci", "tva", "btp", "ht", "ttc", "cfl", "hvac", "led",
]);

/** Small French / English words written in lower case inside a name. */
const KEEP_LOWER = new Set(["de", "du", "des", "la", "le", "les", "et", "en", "au", "aux", "sur", "of", "and", "the", "à"]);

function capitalize(word: string): string {
  return word.charAt(0).toLocaleUpperCase("fr") + word.slice(1);
}

function tidyWord(word: string, index: number): string {
  const lower = word.toLocaleLowerCase("fr");
  const bare = lower.replace(/\./g, "");
  if (KEEP_UPPER.has(bare)) return word.toLocaleUpperCase("fr");
  if (index > 0 && KEEP_LOWER.has(lower)) return lower;
  // « D'ARLON » → « d'Arlon », « L'ATELIER » → « L'Atelier », « SAINT-PAUL » → « Saint-Paul ».
  const elided = /^([dl])['’](.+)$/u.exec(lower);
  if (elided) return `${index > 0 ? elided[1] : elided[1].toLocaleUpperCase("fr")}'${capitalize(elided[2])}`;
  return lower.split("-").map(capitalize).join("-");
}

/** True when the name has letters and none of them is lower case (« MATERIAUX DU NORD »). */
function isAllCaps(value: string): boolean {
  const letters = value.replace(/[^\p{L}]/gu, "");
  return letters.length >= 3 && letters === letters.toLocaleUpperCase("fr") && letters !== letters.toLocaleLowerCase("fr");
}

/** The supplier name as read, cleaned: spaces collapsed, and normal case when it was all in capitals. */
export function tidyOcrSupplierName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const cleaned = value.replace(/\s+/g, " ").trim();
  if (!cleaned) return null;
  if (!isAllCaps(cleaned)) return cleaned;
  return cleaned
    .split(" ")
    .map((word, index) => tidyWord(word, index))
    .join(" ");
}

/** The name to show for the supplier: the stored supplier's name when one is linked, else the tidied OCR name. */
export function preferredSupplierName(ocrName: unknown, storedName?: string | null): string | null {
  const stored = typeof storedName === "string" ? storedName.replace(/\s+/g, " ").trim() : "";
  return stored || tidyOcrSupplierName(ocrName);
}
