/** Client spec 21 Dec 2026 §3.5 — « bon de chargement » (depot → project, or return to the depot). */
import { z } from "zod";

import { LOADING_SLIP_DIRECTIONS, LOADING_SLIP_LINES_MAX, LOADING_SLIP_NOTE_MAX } from "@/db/models/LoadingSlip";
import { createI18nKey as i18nKey } from "@/lib/i18n/messages";
import { quantitySchema } from "@/validators/material.schema";

const objectId = z.string().regex(/^[a-f0-9]{24}$/i, i18nKey("materials.notFound"));

export const createLoadingSlipSchema = z
  .object({
    direction: z.enum(LOADING_SLIP_DIRECTIONS),
    lines: z
      .array(
        z
          .object({
            materialId: objectId,
            quantity: quantitySchema,
            unitInput: z.enum(["base", "pack"]).default("base"),
          })
          .strip()
      )
      .min(1, i18nKey("loadingSlips.validation.noLines"))
      .max(LOADING_SLIP_LINES_MAX, i18nKey("loadingSlips.validation.tooManyLines")),
    note: z.string().trim().max(LOADING_SLIP_NOTE_MAX, i18nKey("loadingSlips.validation.noteTooLong")).nullable().optional(),
  })
  .strip();
export type CreateLoadingSlipInput = z.infer<typeof createLoadingSlipSchema>;
