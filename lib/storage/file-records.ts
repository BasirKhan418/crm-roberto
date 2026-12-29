/**
 * Client report 29 Dec 2026: every stored file the data points to, read from the records themselves (pure). Works on any
 * module: a file is a text value that is a storage key of the company, or the public address of one of its images.
 */
import { publicAssetKeyOfUrl } from "@/lib/storage/public-asset";

export type FileRecord = { key: string; module: FileModule; record: string | null; fileName: string | null; size: number | null; sha256: string | null; /** Made by the application (PDF of an order, thumbnail…), not uploaded by a person. */ generated: boolean };

export const FILE_MODULES = ["tenders", "documents", "photos", "expenses", "purchaseOrders", "amendments", "completion", "logos", "catalogue", "contacts", "tickets", "hr", "garage", "chat", "sent", "other"] as const;
export type FileModule = (typeof FILE_MODULES)[number];

/** By storage area (companies/<id>/<area>/…): one rule for every collection. */
const AREA_MODULE: Record<string, FileModule> = { tenders: "tenders", documents: "documents", media: "photos", checklists: "photos", expenses: "expenses", "purchase-orders": "purchaseOrders", "price-requests": "purchaseOrders", amendments: "amendments", completion: "completion", logos: "logos", catalogue: "catalogue", "client-attachments": "contacts", tickets: "tickets", hr: "hr", garage: "garage", chat: "chat", clients: "contacts" };
/** Working copies, not files of a record. */
const IGNORED_AREAS = new Set(["exports", "restore"]);

const isPlainObject = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object" && !Array.isArray(value) && !(value instanceof Date) && !Buffer.isBuffer(value) && (value as { _bsontype?: string })._bsontype === undefined;
const text = (value: unknown): string | null => (typeof value === "string" && value.trim() ? value.trim() : null);

function keyOf(value: string, field: string, companyId: string): string | null {
  const prefix = `companies/${companyId}/`;
  if (value.startsWith(prefix)) return IGNORED_AREAS.has(value.slice(prefix.length).split("/")[0]) ? null : value;
  // Keys from before the per-company folders.
  if (value.startsWith(`expenses/${companyId}/`) || value.startsWith(`tickets/${companyId}/`)) return value;
  // …and before the company was part of the key: only in a field that holds a storage key.
  if (/Key$/.test(field) && /^(clients|logos)\/[a-f0-9]{24}\/[^\s]+$/i.test(value)) return value;
  if (!value.startsWith("http")) return null;
  const key = publicAssetKeyOfUrl(value);
  return key?.startsWith(prefix) ? key : null;
}

/** « signedPdfStorageKey » → « signedPdfSha256 »; « storageKey » → « sha256 » (older attachments: « checksum »). */
function fingerprintOf(parent: Record<string, unknown>, field: string): string | null {
  const stem = field.replace(/storageKey$/i, "");
  const value = stem === field ? null : stem ? parent[`${stem}Sha256`] : (parent.sha256 ?? parent.checksum);
  return typeof value === "string" && /^[a-f0-9]{64}$/i.test(value) ? value.toLowerCase() : null;
}

export function fileRecordsOf(document: Record<string, unknown>, companyId: string): FileRecord[] {
  const record = text(document.number) ?? text(document.invoiceNumber) ?? text(document.name) ?? text(document.title) ?? text(document.fullName) ?? text(document.companyName);
  const out = new Map<string, FileRecord>();
  const walk = (value: unknown, field: string, parent: Record<string, unknown>) => {
    if (typeof value === "string") {
      if (value.length > 1024) return;
      const key = keyOf(value, field, companyId);
      if (!key) return;
      const direct = /^(storageKey|s3Key|url)$/i.test(field);
      const size = direct ? (parent.size ?? parent.sizeBytes ?? parent.bytes) : null;
      const found: FileRecord = {
        key,
        module: AREA_MODULE[key.startsWith("companies/") ? key.split("/")[2] : key.split("/")[0]] ?? "other",
        record,
        fileName: (direct ? (text(parent.fileName) ?? text(parent.originalName) ?? text(parent.name)) : null) ?? null,
        size: typeof size === "number" && size > 0 ? size : null,
        sha256: fingerprintOf(parent, field),
        generated: /pdfStorageKey$|signature|thumbnail|display/i.test(field) || field === "offerLetter" || field === "pricedFile",
      };
      const known = out.get(key);
      out.set(key, known ? { ...known, fileName: known.fileName ?? found.fileName, size: known.size ?? found.size, sha256: known.sha256 ?? found.sha256 } : found);
      return;
    }
    if (Array.isArray(value)) for (const item of value) walk(item, field, parent);
    else if (isPlainObject(value)) {
      for (const [name, child] of Object.entries(value)) {
        walk(child, name, value);
        // « thumbnail: { storageKey } », « pricedFile: { storageKey } »: made by the application as a whole.
        if (/^(thumbnail|display|poster|pricedFile|offerLetter)$/.test(name) && isPlainObject(child)) {
          const key = typeof child.storageKey === "string" ? out.get(child.storageKey) : undefined;
          if (key) key.generated = true;
        }
      }
    }
  };
  walk(document, "", document);
  return [...out.values()];
}

/** File names compared without accents, case and spacing (« Etanchéité .PDF » = « etancheite.pdf »). */
export const plainFileName = (name: string | null | undefined) => (name ?? "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9.]+/g, "");

export type Match = { exact: FileRecord[]; likely: FileRecord[] };
/**
 * Which missing files an uploaded one is. Exact: the same content (fingerprint). Likely, to be confirmed by a person:
 * no fingerprint was stored, but the size and the name are the same. A different fingerprint is never proposed.
 */
export function matchFile(file: { sha256: string; size: number; fileName: string }, missing: readonly FileRecord[]): Match {
  const exact = missing.filter((row) => row.sha256 === file.sha256);
  const name = plainFileName(file.fileName);
  const likely = missing.filter((row) => !row.sha256 && !row.generated && (row.size === null || row.size === file.size) && name !== "" && (plainFileName(row.fileName) === name || plainFileName(row.key.split("/").pop()?.replace(/^[0-9a-f-]{36}-/, "")) === name));
  return { exact, likely };
}
