/** Client spec 21 Dec 2026 §3.6 — assign a vehicle / machine to an employee or a site ("none" ends it). */
import { z } from "zod";

import { createI18nKey as i18nKey } from "@/lib/i18n/messages";

const objectId = z.string().trim().regex(/^[0-9a-fA-F]{24}$/);
export const assignFleetSchema = z
  .discriminatedUnion("target", [
    z.object({ target: z.literal("user"), userId: objectId.or(z.literal("")).refine((value) => value !== "", i18nKey("fleetAssignment.validation.userRequired")), note: z.string().trim().max(300).nullable().optional() }),
    z.object({ target: z.literal("project"), projectId: objectId.or(z.literal("")).refine((value) => value !== "", i18nKey("fleetAssignment.validation.projectRequired")), note: z.string().trim().max(300).nullable().optional() }),
    z.object({ target: z.literal("none") }),
  ]);
export type AssignFleetInput = z.infer<typeof assignFleetSchema>;
