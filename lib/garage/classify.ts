/**
 * Garage sector, phase 5 slice 2 (automotive requirements §19): suggested kind of an insurance-claim document.
 * Deterministic first: keywords (FR / EN / DE) in the file name, then in the OCR text of the first page (a PDF, or an
 * image: an accident report or a letter is often a phone photo); an image without any document keyword is a photo. The optional AI step (Garage AI assistant) only chooses among the claim document kinds. The kind is always a
 * suggestion, marked as such until a user confirms or changes it.
 */
import { CLAIM_DOCUMENT_KINDS, type ClaimDocumentKind } from "@/lib/garage/claims";

export type ClassifyConfidence = "high" | "medium" | "low";
export type Classification = { kind: ClaimDocumentKind; confidence: ClassifyConfidence; rule: string | null };

const RULES: Array<{ kind: ClaimDocumentKind; rule: string; pattern: RegExp }> = [
  { kind: "accident_report", rule: "accident_report", pattern: /constat\s+(amiable|europ[ée]en)|accident\s+report|unfallbericht|european\s+accident\s+statement/i },
  { kind: "expert_report", rule: "expert_report", pattern: /rapport\s+d['’ ]?expertise|expertise\s+(automobile|contradictoire)|expert\s+report|gutachten|cabinet\s+d['’ ]?expertise|r[ée]f[ée]rence\s+expert/i },
  { kind: "invoice", rule: "invoice", pattern: /\bfacture\b|\binvoice\b|\brechnung\b|n[°o]\s*de\s*facture/i },
  { kind: "quotation", rule: "quotation", pattern: /\bdevis\b|\bquotation\b|\bestimate\b|kostenvoranschlag|\bquote\b/i },
  { kind: "correspondence", rule: "correspondence", pattern: /accord\s+de\s+prise\s+en\s+charge|refus\s+de\s+prise\s+en\s+charge|madame,?\s+monsieur|dear\s+(sir|madam)|sehr\s+geehrte|\bobjet\s*:|\bsubject\s*:|\bcourrier\b|\blettre\b/i },
];

export function classifyClaimDocument(input: { fileName?: string | null; mimeType?: string | null; text?: string | null }): Classification {
  const mime = (input.mimeType ?? "").toLowerCase();
  if (mime === "message/rfc822" || mime === "application/vnd.ms-outlook") return { kind: "correspondence", confidence: "high", rule: "email" };
  const name = (input.fileName ?? "").replace(/[_\-.]+/g, " ");
  for (const rule of RULES) if (rule.pattern.test(name)) return { kind: rule.kind, confidence: "high", rule: `${rule.rule}:name` };
  const text = (input.text ?? "").slice(0, 6000);
  for (const rule of RULES) if (rule.pattern.test(text)) return { kind: rule.kind, confidence: "medium", rule: `${rule.rule}:text` };
  // An image is a photo unless its text says otherwise ("medium" while the text was not read yet).
  if (mime.startsWith("image/")) return { kind: "photo", confidence: input.text == null ? "medium" : "high", rule: "image" };
  return { kind: "other", confidence: "low", rule: null };
}

export const CLASSIFY_AI_SCHEMA_NAME = "claim_document_classification";
export const CLASSIFY_AI_JSON_SCHEMA: Record<string, unknown> = {
  type: "object",
  additionalProperties: false,
  properties: { kind: { type: "string", enum: [...CLAIM_DOCUMENT_KINDS] } },
  required: ["kind"],
};
export const CLASSIFY_AI_SYSTEM_PROMPT =
  "You classify a document of a car insurance claim from its file name and the OCR text of its first page. Answer one kind: photo, accident_report (accident statement), expert_report (expert's assessment), quotation (repair estimate), correspondence (letters, insurer approval or refusal, e-mails), invoice, or other when unsure.";

export function aiKindOf(answer: unknown): ClaimDocumentKind | null {
  const kind = (answer as { kind?: unknown } | null)?.kind;
  return typeof kind === "string" && (CLAIM_DOCUMENT_KINDS as readonly string[]).includes(kind) ? (kind as ClaimDocumentKind) : null;
}
