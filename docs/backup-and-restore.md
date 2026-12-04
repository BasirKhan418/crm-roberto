# Backup and restore (M10/B3)

ROBY HUB keeps its data in two places: **MongoDB** (every record) and **S3** (files under `companies/<companyId>/…`).
This page explains how both are backed up, how to restore them, and how the restore was tested.

## 1. What protects the data

| Layer | Mechanism | Role |
|---|---|---|
| MongoDB Atlas | Continuous cloud backups + point-in-time restore (PITR) | **Primary** mechanism. Use it first for any production incident (restore to a new cluster at a given minute). |
| MongoDB JSON export | `npm run backup:json` (this page) | Portable, provider-independent copy: readable EJSON files + a manifest with SHA-256 checksums. Usable to move providers, to keep an offline copy, or for customer-owned NAS copies (addendum §15). |
| S3 bucket | Versioning ON + lifecycle on noncurrent versions | Protects files against overwrite and deletion (§4). |
| Per-company export | Super Admin → company → Export (M10/B4) | GDPR-style ZIP of ONE company (data + optional files). |

## 2. JSON backup

```bash
# MONGO_URI from .env.local / the environment; output folder optional (default exports/mongodb)
npm run backup:json -- exports/mongodb-2026-12-06
```

`backup:json` is `scripts/export-mongodb-json.ts --checksums`. It writes one `<collection>.json` per collection and a
`manifest.json`:

- documents in ascending `_id` order, **canonical EJSON** (BSON types kept: Int32 / Double / Int64 / Date / ObjectId),
  one document per line;
- per collection: `documents`, `checksumSha256` and `indexes` (the collection's `listIndexes()` output);
- `exportedAt`, `mongoHost` (host only, never credentials), `durationMs`, `checksumAlgorithm`
  (`canonical-ejson-sha256-v1`).

Checksum = SHA-256 over every document's canonical EJSON line followed by `\n`, in `_id` order
(`lib/backup/checksum.ts`, shared with the restore and the per-company export).

`npm run export:mongodb-json` (without `--checksums`) is unchanged: relaxed EJSON, plain manifest
(`generatedAt, database, totalCollections, totalDocuments, collections[{ name, documents, file }]`).

Backups hold personal data: `exports/mongodb/` is git-ignored; store copies encrypted, never in email.

## 3. Restore

```bash
npm run restore:json -- --from exports/mongodb-2026-12-06 --to-uri "mongodb://127.0.0.1:27017/roby_restore"
#   [--collections users,companies]   only these collections
#   [--drop-target]                   DROPS the target database first (otherwise a non-empty target is refused)
#   [--i-know-this-is-production]     required for a production host (see below)
```

`scripts/restore-mongodb-json.ts`:

1. **Refuses** a production host (hosts in `PRODUCTION_DB_HOSTS`; when unset, every non-local host) unless
   `--i-know-this-is-production`. **Never restore over production**: restore into a new, empty database and switch
   `MONGO_URI` only after the verification is green.
2. **Refuses** a target database that holds any document unless `--drop-target`.
3. Streams each file and inserts in batches of 1,000 (`ordered: false`).
4. Recreates indexes: with a `--checksums` manifest, **exactly** the source's indexes (names, keys, options; a database
   migrated by `migrate:finalize-company-scope` keeps its `_v2` indexes). With an older manifest (no index list), every
   model of `db/models` is imported and `syncIndexes()` builds the schema's indexes.
5. Verifies every collection: document count = manifest and checksum recomputed on the target = manifest. Prints
   `collection | expected | restored | checksum OK | ms`; **exit code 1** on any mismatch or index error.
6. Writes `exports/restore-reports/restore-<timestamp>.json` (rows, totals, `durationMs`; git-ignored).

After a restore: point a staging app at the restored database, log in with a known user, open a few invoices/quotes,
then decide.

## 4. S3 (files)

1. **Versioning ON** on the production bucket (S3 → bucket → Properties → Bucket Versioning → Enable). An overwritten
   or deleted object keeps its previous version.
2. **Lifecycle rule** for noncurrent versions: S3 → Management → Create lifecycle rule → "Permanently delete
   noncurrent versions of objects" after **90 days** (keep at least 1 newer noncurrent version), plus "Delete expired
   object delete markers". Optionally transition noncurrent versions to Glacier Instant Retrieval after 30 days.
3. **Copy one company's files** (e.g. before deleting a company or to hand them to the customer):

   ```bash
   aws s3 sync "s3://$AWS_S3_BUCKET/companies/<companyId>/" "./company-<companyId>-files/" --region eu-west-3
   # or copy to another bucket / a customer NAS mount:
   aws s3 sync "s3://$AWS_S3_BUCKET/companies/<companyId>/" "s3://<backup-bucket>/companies/<companyId>/"
   ```

4. **Restore a deleted file**: list its versions (`aws s3api list-object-versions --prefix companies/<companyId>/…`)
   and copy the wanted `VersionId` back over the key (`aws s3api copy-object --copy-source
   "<bucket>/<key>?versionId=<id>" --bucket <bucket> --key <key>`), or delete the delete marker.
5. Bucket policy (M01/B6): public read only on `companies/*/logos/*` and `companies/*/catalogue/*`; everything else
   under `companies/` is private (presigned URLs ≤ 300 s).

## 5. Importing one company from a company export ZIP (§15 "data import")

A self-service importer is out of scope. A Super Admin company export (M10/B4) can be loaded into a **fresh** platform
database (or a fresh staging database) with the same restore script, because its `data/<collection>.json` files hold
only that company's documents (every tenant collection filtered by `companyId`, users without secrets, the Company
document itself):

1. Unzip the export: `unzip company-export-<id>.zip -d company-<id>`.
2. Check the ZIP's own `manifest.json` (counts and checksums written by the export).
3. Restore the data folder into an EMPTY database:
   `npm run restore:json -- --from company-<id>/data --to-uri "mongodb://127.0.0.1:27017/roby_company_<id>"`.
   A folder without the backup's `manifest.json` is accepted: every `*.json` file is a collection, the expected count
   is the number of documents in the file and the checksum column shows `n/a` (compare with the ZIP manifest).
   Restrict with `--collections` if only part of the data is wanted. Indexes come from the models (`syncIndexes()`).
4. Copy the files: `files/<storage key>` from the ZIP go back to the same keys in the bucket
   (`aws s3 cp --recursive company-<id>/files/ s3://<bucket>/`).
5. Users have no password hashes in the export: they use "forgot password" on first login.

Never import into a database that already holds other companies (the restore refuses a non-empty target; merging
into a live database is not supported).

## 6. Drill results

**Test data (in-memory), staging drill pending.** Measured by `tests/integration/backup-restore.test.ts` on
2026-12-06: the test seed (`scripts/seed-test.ts`) in DB1 of a 1-member `MongoMemoryReplSet` → `backup:json` logic
(in-process) → restore into an empty second database on the same replica set → verification → `loginUser` against
the restored database.

| Step | Result |
|---|---|
| Collections / documents exported | 55 / 274 |
| Export with checksums | 402–408 ms |
| Restore (insert + 309 indexes + verification) | 12,455 ms |
| Counts equal | 55 / 55 collections |
| Checksums OK | 55 / 55 (also recomputed independently on DB1 and DB2) |
| Indexes | identical `listIndexes()` per collection (incl. every unique index; duplicate insert rejected) |
| Login with a seeded user against the restored DB | OK (`administrator@alpha.test`) |
| Refusals | non-empty target refused; production host refused; tampered checksum → exit 1 |

Largest collections in the drill: expensecategories 26, workitems 24, catalogues 20, users 15, clients 10, quotes 10,
counters 9, projects 8 (each restored and verified in 32–74 ms; most of the restore time is index creation).

**Staging drill (to do before go-live, record here):** run `npm run backup:json` against the staging database, restore
into a new empty database on the same cluster, paste the restore table and `durationMs`, log in on a staging app
pointed at the restored database.

| Date | Source | Collections / documents | Export ms | Restore ms | Checksums OK | Login OK | By |
|---|---|---|---|---|---|---|---|
| _pending_ | staging | | | | | | |
