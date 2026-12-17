import { z } from 'zod';

import { CLIENT_IMPORT_MAX_ROWS } from '@/lib/clients/import';

/**
 * Client report 17 Dec 2026 (F1): POST /api/catalogue/import. Each row's `data` is a manual-create body (checked by
 * createCatalogueItemSchema in the repository, row by row, so one bad row never rejects the others).
 */
export const catalogueImportRequestSchema = z.object({
  /** true: only check (preview); false: create. */
  dryRun: z.boolean(),
  fileName: z.string().trim().max(255).optional(),
  rows: z
    .array(
      z.object({
        row: z.number().int().min(1).max(1_000_000),
        /** The user chose to import this row although it matches another item. */
        allowDuplicate: z.boolean().optional(),
        /** What the browser could not read in the row (an amount, a type): the row is reported as an error. */
        issues: z.array(z.object({ field: z.string().max(60), code: z.string().max(60) })).max(20).optional(),
        data: z.record(z.string(), z.unknown()),
      })
    )
    .min(1)
    .max(CLIENT_IMPORT_MAX_ROWS),
});

export type CatalogueImportRequest = z.infer<typeof catalogueImportRequestSchema>;
