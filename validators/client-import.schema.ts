import { z } from 'zod';

import { CLIENT_IMPORT_MAX_ROWS } from '@/lib/clients/import';

/**
 * POST /api/clients/import. Each row's `data` is a manual-create body (checked by createClientSchema in the
 * repository, row by row, so one bad row never rejects the others).
 */
export const clientImportRequestSchema = z.object({
  /** true: only check (preview); false: create. */
  dryRun: z.boolean(),
  fileName: z.string().trim().max(255).optional(),
  rows: z
    .array(
      z.object({
        row: z.number().int().min(1).max(1_000_000),
        /** The user chose to import this row although it matches another contact. */
        allowDuplicate: z.boolean().optional(),
        data: z.record(z.string(), z.unknown()),
      })
    )
    .min(1)
    .max(CLIENT_IMPORT_MAX_ROWS),
});

export type ClientImportRequest = z.infer<typeof clientImportRequestSchema>;
