/**
 * Garage sector, phase 5 slice 2 (§19): the server-side classifier of claim documents used by the documents route.
 * Rules on the file name and the OCR text of the first page (lib/garage/classify.ts); when the rules are unsure and
 * the company has the "Garage AI assistant" option, the AI chooses among the claim document kinds. Server only.
 */
import type { ClaimDocumentClassifier } from "@/db/repository/insurance-claim-documents";
import { callOpenAIJson } from "@/lib/ai/openai";
import { aiKindOf, CLASSIFY_AI_JSON_SCHEMA, CLASSIFY_AI_SCHEMA_NAME, CLASSIFY_AI_SYSTEM_PROMPT, classifyClaimDocument } from "@/lib/garage/classify";
import { recognizeScanText } from "@/lib/garage/ocr";
import { isHeicMimeType } from "@/lib/media/heic";

export function garageAiAvailable(flags: { aiGarageAssist?: boolean }): boolean {
  return Boolean(flags.aiGarageAssist) && (process.env.AI_MOCK === "1" || Boolean(process.env.OPENAI_API_KEY?.trim()));
}

export function claimDocumentClassifier(options: { companyId: string; aiEnabled: boolean }): ClaimDocumentClassifier {
  return async ({ bytes, fileName, mimeType }) => {
    const mime = isHeicMimeType(mimeType) ? "image/heic" : mimeType.toLowerCase();
    const byName = classifyClaimDocument({ fileName, mimeType: mime });
    if (byName.confidence === "high") return byName.kind;
    let text = "";
    // The first page of a PDF is read, and images too (a photographed accident report or letter).
    if (bytes && (mime === "application/pdf" || mime.startsWith("image/"))) {
      try {
        text = await recognizeScanText(new Uint8Array(bytes), mime, 1);
      } catch (error) {
        console.error("[claim classifier] OCR failed", error instanceof Error ? error.message : error);
      }
    }
    const byText = classifyClaimDocument({ fileName, mimeType: mime, text });
    if (byText.kind !== "other" || !options.aiEnabled) return byText.kind;
    try {
      const answer = await callOpenAIJson({ system: CLASSIFY_AI_SYSTEM_PROMPT, user: `File name: ${fileName}\nOCR text:\n${text.slice(0, 4000)}`, schemaName: CLASSIFY_AI_SCHEMA_NAME, jsonSchema: CLASSIFY_AI_JSON_SCHEMA, companyId: options.companyId });
      return aiKindOf(answer) ?? "other";
    } catch (error) {
      console.error("[claim classifier] AI step skipped", error instanceof Error ? error.message : error);
      return "other";
    }
  };
}
