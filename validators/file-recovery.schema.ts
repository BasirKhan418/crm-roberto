/** Settings → Files (client report 29 Dec 2026): validators of the recovery routes. */
import { z } from "zod";

const text = (max: number) => z.string().trim().min(1).max(max);
export const restoreUploadSchema = z.object({ fileName: text(255), mimeType: text(255), size: z.number().int().positive() }).strip();
export const restoreFileSchema = z.object({ storageKey: text(500), fileName: text(255), confirmIds: z.array(z.string().regex(/^[a-f0-9]{24}$/)).max(200).optional() }).strip();
