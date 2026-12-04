# M09 migration dry-run report (test data)

Generated 2026-12-04 by `tests/integration/migrations/m09-verify-feature-flags.test.ts` with
`M09_MIGRATION_REPORT_DIR` pointing here. The database is the in-memory MongoDB holding the full deterministic test
seed in its **pre-M09 state** (`runSeed` + the M08 golden seed: Alpha, Beta, Gamma (suspended), Delta Chantiers, each
with only `Company.featureFlags`, like production today) plus `seed:catalogue`. No production data was read or written.

The files are listed in the order they ran:

| Step | File | Result |
|---|---|---|
| 1. Dry run | `feature-flags-to-subscriptions-…-dry-run.json` | 4 companies, would create 4, **0 mismatches**, nothing written |
| 2. Verify before apply | the first `verify-…json` | 4 legacy companies compared, **0 mismatches** |
| 3. Apply | the first `feature-flags-to-subscriptions-…Z.json` | created 4; every company's resolved flags identical to before (test asserts) |
| 4. Verify after apply | the second `verify-…json` | 4 migrated companies compared, **0 mismatches** |
| 5. Rollback | `…-rollback.json` | the 4 subscriptions deleted; company views identical to before |
| 6. Negative check | the last apply + the third `verify-…json` | test-only tampering: 1 company moved to a plan → "managed" (not compared), 1 override flipped → exactly 1 mismatch, exit 2 |

## Production procedure (ASK THE PROJECT OWNER FIRST; never run without explicit authorisation)
1. Backup: `npm run export:mongodb-json` (or `mongodump`) → keep the path.
2. `npm run seed:catalogue` (idempotent: creates the module catalogue and plans; admin edits survive).
3. Dry run: `npm run migrate:subscriptions -- --i-know-this-is-production --pilot-slugs <4 pilot slugs>` → must print
   `mismatches 0`.
4. Apply: `npm run migrate:subscriptions -- --apply --backup-path <dir> --i-know-this-is-production --pilot-slugs …`.
5. Verify (read only): `npm run verify:subscriptions -- --i-know-this-is-production --pilot-slugs …` → `0 mismatches`,
   exit 0.
6. Rollback if anything is wrong: `npm run migrate:subscriptions -- --rollback exports/migrations/<apply report>.json
   --i-know-this-is-production`.
