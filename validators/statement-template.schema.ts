/** Client spec 21 Dec 2026 §4.2: the general contractor's statement template of a situation (source + zones). */
import { z } from "zod";

import { createI18nKey } from "@/lib/i18n/messages";
import { STATEMENT_VALUE_KEYS } from "@/lib/construction/statement-values";
import { TENDER_ZONES_MAX } from "@/lib/tenders/zones";

const i18nKey = (key: string) => createI18nKey(key);
const objectId = z.string().trim().regex(/^[a-f0-9]{24}$/i, i18nKey("billing.validation.invalidId"));
const zoneBox = z.tuple([z.number().finite(), z.number().finite(), z.number().finite(), z.number().finite()]);

/** PUT /api/invoices/[id]/statement-template: the template document and / or the whole zone list (free text only). */
export const statementTemplateSchema = z
  .object({
    sourceDocumentId: objectId.optional(),
    zones: z
      .array(
        z
          .object({
            zoneId: z.string().trim().min(1).max(64),
            kind: z.literal("free_text", { message: i18nKey("tenderResponse.validation.zoneKind") }),
            page: z.number().int().min(1).max(5000),
            bbox: zoneBox.refine(([, , width, height]) => width > 0 && height > 0, { message: i18nKey("tenderResponse.validation.zoneBox") }),
            fontSize: z.number().min(4).max(24).nullable().default(null),
            text: z.preprocess((value) => (typeof value === "string" && value.trim() === "" ? null : value), z.string().trim().max(300).nullable().default(null)),
            valueKey: z.enum(STATEMENT_VALUE_KEYS).nullable().default(null),
          })
          .strip()
      )
      .max(TENDER_ZONES_MAX, i18nKey("tenderResponse.validation.tooManyZones"))
      .optional(),
  })
  .strip()
  .refine((input) => input.sourceDocumentId !== undefined || input.zones !== undefined, { message: i18nKey("billing.validation.invalidId") });

export type StatementTemplateInput = z.infer<typeof statementTemplateSchema>;
