# M10: Release Hardening, Full Regression, Demo & Handover

| | |
|---|---|
| Client day | Day 7 (Sun 6 Dec 2026), then the **full demo on Mon 7 Dec 2026** |
| Addendum | §15 (backups, export, complete data recovery, tenant isolation); "Delivery confirmation": demonstrate the complete workflow and verify stability, permissions and absence of regressions before production |
| Depends on | M00–M09 all tagged `mXX-done` |
| Effort | ~6–8 h (+ the demo itself) |
| Branch | `milestone/m10-release` |

## 1. Goal (what the client gets)

- A **verified, production-ready release**: full security suite, full regression on 3 browsers, accessibility and latency budgets all green.
- A **tested backup and restore** with measured timings and verified counts/checksums.
- A **per-company data export** (GDPR-style JSON + files ZIP) that Super Admin can trigger for one company.
- The transition safety nets from M01 are closed: `LEGACY_SCOPE_FALLBACK=false`, `companyId` **required** on legacy models, old per-user unique indexes dropped (with migration and rollback).
- A **production deploy runbook** for Khaled, a **demo company** with real French BOQ data, a **minute-by-minute demo script**, the **4 pilot companies** set up, updated docs, an EN/FR training guide and a known-issues list.

## 2. Current reality (verified in code)

- Backups: `scripts/export-mongodb-json.ts` exports every collection to EJSON files plus a manifest (`ManifestEntry { name, documents, file }`). There is **no restore script** and no documented restore test.
- Deploy: `docs/deployment-guide.md` §4 (Vercel), §11 (checklist), §14 (post-deploy validation). Cron in `vercel.json` hits `/api/cron/reminders` at 07:00 and 19:00 only; M05 added more cron/worker needs (scheduled reminders, push fan-out), M04/M06 added BullMQ workers (tender extraction, media thumbnails).
- `proxy.ts` gates pages with `protectedRoutePrefixes` (currently `/dashboard, /clients, /suppliers, /notes, /follow-up-tracking, /profile, /products, /quotes, /invoices, /expenses, /tickets, /catalogue, /settings`) and `publicRoutes`. Every page added in M02–M09 must be in the right list. M10 verifies this.
- Super Admin: `app/admin/companies/[id]/page.tsx`, `app/api/admin/companies/[id]/route.ts`, `db/repository/super-admin.ts` (`getCompanyDetail`, `updateCompanyStatus`, `updateCompanyFeatureFlags`, audit and connection logs).
- `.env.example` lacks the env vars added in M00–M09 (check: `EMAIL_TRANSPORT`, `STORAGE_DRIVER`, `AI_MOCK`, `ENABLE_TEST_ROUTES`, `LEGACY_SCOPE_FALLBACK`, `OPENAI_API_KEY`, tender model env, `VAPID_PUBLIC_KEY`/`VAPID_PRIVATE_KEY`/`VAPID_SUBJECT`, SMS provider keys if any). `AWS_REGION` example still says `ap-south-1`; production must be `eu-west-3`.
- M01 left: `companyId` `required: false` on legacy models, `LEGACY_SCOPE_FALLBACK` defaulting to `"true"`, and the old indexes `unique_user_invoice_number` / `unique_user_quote_number` still present. M01/B6 also requires the production S3 bucket policy to allow public read on `companies/*/logos/*` and `companies/*/catalogue/*` only (everything else under `companies/` private): verify it in pre-flight.

### 2.1 Built in M03 that this milestone uses (verified at tag `m03-done`; see `handoffs/HANDOFF-M03.md`)

- **Perf:**
  - The perf seed holds the M03 volume, and `tests/perf/budgets.json` has the 7 M03 budgets plus a task-status `cycle` (M03-D54/D69). The M03 gate run is in `tests/perf/baseline-m03.json`.
  - KI-002 (`/api/dashboard/financial`) was closed after the M03 gate (M03-D72): p95 126–215 ms. Re-measure it on the demo data anyway.
  - The ICS feed is cached for 60 s per user after all checks (M03-D71, `lib/calendar/ics-cache.ts`). An uncached build costs ~16 ms (p95 512–576 ms at 20 connections when every request rebuilds).
- **Hardening:**
  - Per-user SSE `activity_changed` bursts make the bell and the sidebar badges refetch on every event: add a coalescing debounce (M03 part 4 §7).
  - `useClients` pickers load at most 100 clients: a server-side search is the follow-up.
- **CI:** visual baselines exist only for macOS (`tests/e2e/m03/journeys.spec.ts-snapshots/*-darwin.png`). A Linux CI needs its own (`--update-snapshots` once on the CI image).

### 2.2 Built in M07 that this milestone uses (verified at tag `m07-done`; see `handoffs/HANDOFF-M07.md` + part 1)

- **Pages audit (B1):** `/amendment/[token]` and `/completion/[token]` are public token pages, listed with `/sign` in
  `lib/route-access.ts` `PUBLIC_TOKEN_PAGE_PREFIXES` (used by `proxy.ts`; not in `protectedRoutePrefixes`). New
  project pages: `/projects/[id]/amendments/[amendmentId]` and the Progress / Amendments / Billing / Completion tabs.
- **Deploy (B7):**
  - `npm run worker:document-delivery` must run in production with `PDF_RENDER_MODE=queue` (default), otherwise
    quote / invoice emails are never delivered; a host without it sets `PDF_RENDER_MODE=inline`
    (`docs/deployment/DEPLOYMENT.md` §4–§5, PM2 `roby-worker-document-delivery`).
  - Scheduler job `invoice-schedule` (`CRON_SCHEDULER_JOBS`); the passes also run inside `/api/cron/reminders`.
  - Migration `npm run migrate:invoice-kind` (`scripts/migrations/20261205-invoice-kind-standard.ts`, dry run /
    apply / rollback) runs on production under the §9 protocol before the M07 code serves traffic.
  - The public completion per-IP limit trusts the first `x-forwarded-for` value: Vercel sets it; nginx needs
    `proxy_set_header X-Forwarded-For $remote_addr`. Pen-test it.
- **Demo seed (B5):** the M07 §5.1 worked example (10,000 € waterproofing → advance 30 % → progress → amendment →
  progress #2 → final → credit note) is the reference money story; `tests/e2e/m07/money-journey.spec.ts` drives it.
- **Perf:** `tests/perf/baseline-m07.json` and the 6 M07 budgets (progress summary / history / batch, billing
  summary / preview, 200-line invoice PDF).
- **Open items to consider for polish (F2):** M07-D23 hint (credit note on the advance when R < 0), document-delivery
  final failures in the bell, amendment / completion PDFs still rendered in the request, `/projects/[id]` first-load
  JS (M03–M05 tabs not lazy), the client page has no Documents section (M07-D25).

### 2.3 Built in M08 that this milestone uses (verified at tag `m08-done`; see `handoffs/HANDOFF-M08.md`)

- **Pages audit (B1):** `/construction` is a protected CRM page (construction feature AND constructionDashboard:view
  in `lib/route-access.ts`); `GET /api/construction/dashboard` is class `company`.
- **Test-only overrides:** the `asOf` query param and the `x-no-cache` header are honoured only when
  `testOverrideEnv() === "test"` (`lib/testing/test-routes.ts`: NODE_ENV=test or `ENABLE_TEST_ROUTES=1`); in
  production `asOf` is an unknown key → 400. Pen-test both on production (no time-travel view of
  permission-sensitive data) and make sure `ENABLE_TEST_ROUTES` is never set there.
- **Cache (B7 deploy):** answers are cached 60 s per company version; with several instances the cache is shared
  only when Redis (`REDIS_HOST` / `REDIS_PASSWORD`) is configured, otherwise each instance keeps an in-process cache.
  Every repository write path bumps the version directly; new standard invoices linked to a project and stock
  movements rely on the in-process listener / the 60 s TTL (HANDOFF-M08 §7).
- **Demo seed (B5):** the golden story of M08 §5 (P1 behind schedule with an absent technician, P2 with a material
  shortage + delivery risk, P3 completed) is a ready-made dashboard demo; `scripts/seed-m08-golden.ts` shows the
  records it needs (it uses test factories: write the demo seed from it, do not run it on production).
- **Perf:** the M08 budgets in `tests/perf/budgets.json` (dashboard cold p95 ≤ 800 ms with `x-no-cache` on 2
  connections, cached p95 ≤ 150 ms, `/construction` LCP < 2.5 s on Pixel 7 4× CPU) and `tests/perf/route-js.ts`
  (route JS < 250 kB gz beyond the CRM shell); baseline `tests/perf/baseline-m08.json`.
- **CI:** visual baselines of `tests/e2e/m08/visual.spec.ts` exist for macOS only (M08-D14): generate the Linux ones
  on the CI image.
- **Open items to consider for polish (F2):** no dark-mode switch (M08-D15); stock movements do not bump the
  dashboard version; the stale M07 perf budget name ("60 work items" while `project:perf:0` has 67 since M08).

### 2.4 Built in M09 that this milestone uses (verified at tag `m09-done`; see `handoffs/HANDOFF-M09.md`)

- **Production migration (B7 deploy, ask the project owner first):** backup → `npm run seed:catalogue` →
  `npm run migrate:subscriptions` (dry run, must print `mismatches 0`) → `--apply --backup-path <dir> --pilot-slugs
  <APPLUX, ZENITH, Faya Meubles Marques, AC Création slugs>` → `npm run verify:subscriptions` (read only, 0 mismatches)
  → rollback with `--rollback <apply report>` if needed. Procedure and the test-data dry run:
  `handoffs/M09-migration-dry-run/README.md`. Until it runs, every company resolves to its legacy flags (no change).
- **Prices:** the seeded plans have no real prices; set Starter / Pro / Business monthly + yearly prices and the
  14-day trial in `/admin/plans` before the demo (M09 §8). Payments stay manual until M11.
- **Templates:** six seeded industry templates (`npm run seed:templates`, idempotent); the demo can show workspace
  setup with "Construction" (sidebar "Chantiers" in FR) and the template builder (duplicate → edit → publish → apply).
- **Licence cron:** runs inside the daily `/api/cron/reminders` and on `/api/cron/licences` (scheduler job
  `licences` 15 6 * * * Europe/Luxembourg on EC2); emails + notifications for trial ending / overdue / ended.
- **Security to re-test on production:** CRM cookies refused on every `/api/admin/*` route; `/api/public/templates`
  rate limited; `/api/cron/licences` needs `CRON_SECRET`; suspended licence → 401 `auth.accountSuspended`.
- **Perf:** M09 budgets in `tests/perf/budgets.json` (admin subscriptions p95 ≤ 400 ms on 1,000 subscribed companies,
  `/api/clients` on a subscribed company ≤ baseline-m08 p95 × 1.10); baseline `tests/perf/baseline-m09.json`.
- **KI-004 closed** (every server PDF through `renderPdfToBuffer`); the m06 chat toast race fixed (phones).

## 3. Read before coding

`README.md` §4–§6; `00-GROUND-RULES.md` (all, especially §3, §9, §12); `01-TESTING-STRATEGY.md` §4, §7, §8; every `MXX` file's "Manual QA" and "Pitfalls"; `docs/milestones/known-issues.md`; `scripts/export-mongodb-json.ts`; `scripts/migrations/20261130-backfill-company-id.ts` and its latest staging report in `exports/migrations/`; `lib/tenant.ts`; `lib/company-route-access.ts`; `proxy.ts`; `lib/route-access.ts`; `vercel.json`; `.env.example`; `docs/deployment-guide.md`; `docs/technical-handover.md`; `docs/api-reference.md`; `docs/database-schema.md`; `db/repository/super-admin.ts`; `app/admin/companies/[id]/page.tsx`; `scripts/seed-test.ts`; `lib/storage/driver.ts`; `db/models/IndustryTemplate.ts`, `db/models/Plan.ts`, `db/models/CompanySubscription.ts` (M09).

## 4. Data model changes

- Legacy models from M01 §2 (Client, Supplier, CatalogueItem, Note, Quote, QuoteSequence, QuoteSignature, Invoice, Payment, ReminderLog, ReminderSettings, CompanyProfile, StripeConnect, Interaction, ClientAttachment, Activity, Notification): `companyId` becomes `required: true` (keep `index: true`).
- Drop indexes `unique_user_invoice_number` and `unique_user_quote_number` (and any other per-user unique index found by B3's scan). The partial `unique_company_*` indexes become **non-partial** unique `{ companyId, invoiceNumber }` / `{ companyId, quoteNumber }`.
- New model `db/models/CompanyExport.ts` (B4): `{ companyId (required, index), requestedByAdminId, status: "queued"|"running"|"ready"|"failed"|"expired", includeFiles: Boolean, storageKey: String|null, sizeBytes: Number, counts: Map<String, Number>, checksumSha256: String|null, error: String|null, expiresAt: Date, createdAt, updatedAt }`, index `{ companyId: 1, createdAt: -1 }`.

## 5. Backend steps

### B1: Pre-release audit: routes, pages, env, indexes

```
Implement M10/B1. This is an audit + fix step. Do not add features.
1. Route audit: run the route-classification unit test and the tenant-isolation spec. Every route from M02–M09 must be classified and every [param] registered in tests/security/id-params.ts. Fix gaps in code (not in tests).
2. Page audit: list every app/**/page.tsx. For each, verify proxy.ts places it correctly: CRM pages are in protectedRoutePrefixes (add /projects, /tasks, /calendar, /documents, /tenders, /planning, /team, /field, /materials, /purchase-orders, /construction if missing); public token pages (/share, /external, /completion) are bypassed like /sign; admin pages are under /admin. Write tests/unit/security/proxy-routes.test.ts that imports the prefix arrays (export them from proxy.ts if needed, without behaviour change) and asserts every page directory is covered by exactly one category.
3. Env audit: grep process.env.* across app/ lib/ db/ utils/ workers/ cron/ scripts/ and compare with .env.example. Add every missing variable with a placeholder and a one-line comment. Set AWS_REGION example to eu-west-3. Write tests/unit/env-example.test.ts that fails if code references an env var not present in .env.example (allow-list NODE_ENV, VERCEL*, CI, PW_DEV).
4. Index audit: write scripts/audit-indexes.ts that connects to MONGO_URI, runs model.syncIndexes({ dryRun-style: use Model.diffIndexes() }) for every model and prints toCreate/toDrop without applying. Run it against the test DB and fix any schema/index drift.
5. Static audit: the no-findbyid test's allow-list must contain ONLY non-tenant models (Admin, Company (admin routes only), User where queried by session id). Remove remaining tenant entries by fixing code.
Run: npm run test:unit && npm run test:security.
```

**Acceptance:** all audits green; `.env.example` complete; no unclassified route or page.

### B2: Close the transition: disable fallback, require `companyId`, drop per-user indexes

```
Implement M10/B2 following 00-GROUND-RULES.md §9.
1. Create scripts/migrations/20261206-finalize-company-scope.ts (dry run default, --apply, --rollback <report>, production guard, --backup-path required on --apply, JSON report in exports/migrations/):
   a. Verify: count docs with companyId null/missing in every legacy collection. If > 0, print them grouped by collection and EXIT 2 without changes ("run backfill first or resolve orphans").
   b. Verify: no duplicate (companyId, invoiceNumber) / (companyId, quoteNumber). If any, EXIT 2.
   c. Apply: drop indexes unique_user_invoice_number and unique_user_quote_number (record their full key/options in the report for rollback); create non-partial unique { companyId:1, invoiceNumber:1 } and { companyId:1, quoteNumber:1 } (name them unique_company_invoice_number_v2 / unique_company_quote_number_v2), then drop the partial ones.
   d. Rollback: recreate exactly the dropped indexes from the report and drop the _v2 ones.
2. In all legacy models set companyId required: true.
3. companyScopeFilter (lib/tenant.ts) already activates the fallback branch only when LEGACY_SCOPE_FALLBACK === "true" (as built in M01; verify, no change needed). Update .env.example to LEGACY_SCOPE_FALLBACK="false" with a comment explaining it is a rollback lever only.
4. Add npm script "migrate:finalize-company-scope".
Integration test tests/integration/migrations/finalize-company-scope.test.ts: (a) refuses when a null companyId exists, (b) refuses on duplicate numbers, (c) applies: old indexes gone, new unique indexes reject a duplicate insert, (d) idempotent second run, (e) rollback restores the original index set exactly (compare listIndexes output).
Also re-run tests/integration/tenant-read-path.test.ts with fallback off. It must pass.
Run: npm run test:int && npm run test:security && npm run test:e2e.
```

### B3: Restore script + backup/restore drill with timings and checksums

```
Implement M10/B3.
1. Extend scripts/export-mongodb-json.ts (no behaviour change by default) with --checksums: for each collection, compute a SHA-256 over the canonical EJSON of documents sorted by _id, and write it into the manifest as checksumSha256 next to documents. Also record exportedAt, mongoHost (without credentials), durationMs.
2. Create scripts/restore-mongodb-json.ts:
   - args: --from <exportDir> --to-uri <MONGO_URI of an EMPTY target DB> [--collections a,b] [--drop-target]
   - refuses if the target DB is not empty unless --drop-target; refuses a production host unless --i-know-this-is-production.
   - streams each EJSON file, insertMany in batches of 1000 (ordered:false), then recreates indexes by importing every model and calling syncIndexes().
   - verifies: per-collection document counts equal the manifest, and recomputes checksums (same algorithm) to compare. Prints a table: collection | expected | restored | checksum OK | ms. Exit 1 on any mismatch.
   - writes exports/restore-reports/restore-<timestamp>.json with totals and durationMs.
3. npm scripts: "backup:json": "tsx scripts/export-mongodb-json.ts --checksums", "restore:json": "tsx scripts/restore-mongodb-json.ts".
4. Document the S3 side in docs/backup-and-restore.md: S3 bucket versioning ON, lifecycle rule for noncurrent versions (e.g. 90 days), and a procedure to copy companies/<companyId>/ prefixes. Explain that MongoDB Atlas continuous backups/PITR remain the primary mechanism, and that this JSON export is the portable, provider-independent copy (also usable for customer-owned NAS copies, §15).
Integration test tests/integration/backup-restore.test.ts: seed test data (scripts/seed-test.ts) in DB1 → export with checksums to a tmp dir → restore into an empty DB2 (second MongoMemoryReplSet database) → counts and checksums equal → unique indexes exist in DB2 → a login with a seeded user works against DB2 (call loginUser from db/repository/auth.ts).
Run: npm run test:int.
```

### B4: Per-company export (Super Admin, GDPR-style)

```
Implement M10/B4.
1. Model db/models/CompanyExport.ts as in M10 §4.
2. Service lib/exports/company-export.ts: buildCompanyExport({ companyId, includeFiles }):
   - collects every document with companyId = X from every tenant collection (legacy + new, use a central registry lib/exports/tenant-collections.ts listing model name + collection; the registry has a unit test that fails if a model with a companyId path is missing from it). Include users of the company (WITHOUT password hashes, OTP secrets, tokens, sessions, push subscription keys) and the Company document itself.
   - writes a ZIP (jszip, already installed): data/<collection>.json (EJSON, sorted by _id), manifest.json (counts, checksums, exportedAt, schemaVersion "roby-export-v1", app version from package.json), README.txt (EN + FR, explains the files) and, when includeFiles, files/<original storage key> streamed from the storage driver (lib/storage/driver.ts).
   - uploads the ZIP to companies/<companyId>/exports/<uuid>.zip via the storage driver; status ready; expiresAt now+7 days.
   - runs as a BullMQ job (queue "company-export", follow lib/expenses/ocr-queue.ts); worker workers/company-export-worker.ts; npm script "worker:company-export".
3. Admin API (admin session only, classified "admin"):
   - POST /api/admin/companies/[id]/exports { includeFiles: boolean } → 202 { exportId }
   - GET /api/admin/companies/[id]/exports → list (latest 20)
   - GET /api/admin/companies/[id]/exports/[exportId]/download → presigned URL valid 300 s (404 if expired or not ready)
   - every action writes an AuditLog entry (actor admin, companyId, action "company_export.requested|downloaded").
4. Import side (§15 "data import"): document only, in docs/backup-and-restore.md, how a company export ZIP can be restored into a fresh platform via restore-mongodb-json for a single company (collections filtered by companyId). Building a self-service importer is OUT OF SCOPE.
Tests:
- tests/unit/exports/tenant-collections.test.ts (registry completeness, scanning mongoose.modelNames() for a companyId path).
- tests/integration/company-export.test.ts: Alpha export contains only Alpha docs (no Beta id anywhere in the ZIP), no passwordHash/otp/token fields anywhere, counts match the DB, checksums match, includeFiles adds local-storage files.
- tests/api/admin/company-exports.spec.ts: CRM cookie → 401/403; admin → 202, list, download URL; expired → 404.
Run: npm run test:unit && npm run test:int && npm run test:api && npm run test:security.
```

### B5: Demo seed: waterproofing & renovation company with real public BOQ

```
Implement M10/B5. Create scripts/seed-demo.ts (refuses production; idempotent: deletes and recreates ONLY the demo company identified by slug "etancheite-demo").
Company "Étanchéité & Rénovation Démo" (industry template "construction" from M09, features construction + businessCenter on, locale fr), users: administrator (demo.admin@roby.lu), manager, 2 supervisors (technician role with planning), 3 workers (technician), secretary, read_only. Password from env DEMO_SEED_PASSWORD (required).
Data, all created THROUGH the real repositories/services from M02–M09 (not raw inserts) so totals and audit logs are real:
1. Tender: import tests/fixtures/tenders/demo-dpgf-etancheite.pdf (a real public French DPGF/DQE for roof waterproofing, ~40–80 lines, sections + numbered items + units m², ml, u, ens, forfait). Put the source URL and licence note in tests/fixtures/tenders/SOURCES.md. Run the extraction pipeline with AI_MOCK off if OPENAI_API_KEY is set, otherwise with the stored fixture JSON. Validate the review and fill unit prices from a price table in the script.
2. Quote generated from the tender with exact structure/order preserved, sent, and signed via the public sign flow service.
3. Project created from the accepted quote: site address in Luxembourg, supervisor, team, start 2 weeks ago, end in 4 weeks; work items from the quote.
4. Planning: assignments for 3 projects (one in progress, one upcoming, one finished); one approved holiday and one pending sick-leave request.
5. Materials: 8 materials with stock; one shortage → purchase order approved and sent, partially received.
6. Execution: checklists confirmed for today; 12 project media (before/during/after) using tests/fixtures/images; one incident; a project thread with internal and external (architect) messages.
7. Progress: entries on 60% of work items (mix of % and quantity).
8. Amendment: supervisor-reported extra work (with photo), priced by manager, accepted.
9. Invoicing: 30% advance invoice (paid), first progress invoice (issued, partially paid), schedule for the next progress + final.
10. A second, finished project with a signed completion report (PDF archived in project and customer records).
Print a summary with login URLs and credentials source. npm script "seed:demo".
Integration test tests/integration/seed-demo.test.ts (AI_MOCK=1): seed runs twice idempotently; quote line order equals tender row order; project financial totals = signed quote + accepted amendment; remaining-to-invoice = contract total − invoiced; completion report has a pdf storage key.
Run: npm run test:int.
```

### B6: Pilot companies setup script

```
Implement M10/B6. Create scripts/setup-pilot-companies.ts (dry run by default, --apply, production guard flag --i-know-this-is-production because Khaled WILL run this on production after the demo).
Input file: scripts/pilots/pilots.json (committed WITHOUT personal data; real owner emails are passed via a local, git-ignored scripts/pilots/pilots.local.json):
[
 { "slug": "applux", "name": "APPLUX", "industryTemplate": "<key from M09 templates>", "plan": "<plan key>", "features": {...}, "locale": "fr" },
 { "slug": "zenith", "name": "ZENITH", ... },
 { "slug": "faya-meubles-marques", "name": "Faya Meubles Marques", "industryTemplate": "retail", ... },
 { "slug": "ac-creation", "name": "AC Création", "industryTemplate": "graphic_design", ... }
]
For each: create (or update if slug exists) the company via the same service the Super Admin uses (db/repository/super-admin.ts createCompany + M09 template application + CompanySubscription with source "manual", status "active", planKey), create the owner user via the invitation flow (send invitation email; never set a password in the script), apply the industry template, enable the listed features. Report what changed. Idempotent.
Industry templates chosen per pilot must exist (M09 six templates). Ask the human to confirm the template per pilot before --apply; put TODO markers in pilots.json ONLY for values the human must supply (owner email), and make the script refuse to --apply while any TODO remains.
Integration test: dry run changes nothing; apply creates 4 companies with templates and subscriptions; second apply changes 0; invitation emails in outbox.
Run: npm run test:int.
```

### B7: Production deploy runbook + docs update

```
Implement M10/B7. Documentation only, but it must be exact and executable.
1. Create docs/runbook-production-release.md for Khaled, with sections:
   a. Pre-flight (T-24h): staging is a fresh copy of production; all gates green on the release commit (paste commit SHA); env var diff table (name | staging | production | new in this release? | who sets it). Must include LEGACY_SCOPE_FALLBACK, OPENAI_API_KEY, tender model var, VAPID_PUBLIC_KEY/VAPID_PRIVATE_KEY/VAPID_SUBJECT, REDIS_*, AWS_REGION=eu-west-3, AWS_S3_BUCKET, STORAGE_DRIVER unset (=s3), EMAIL_TRANSPORT unset, AI_MOCK unset, ENABLE_TEST_ROUTES unset, CRON_SECRET, DEMO_SEED_PASSWORD (staging only).
   b. Backups (T-0): Atlas on-demand snapshot + npm run backup:json, recorded paths, S3 versioning verified.
   c. Migration order on STAGING first, then PRODUCTION, each with dry run → read report → apply → verify:
      1) migrate:company-id (M01) 2) any M02–M09 migrations in date order (list them by reading scripts/migrations/) 3) migrate:finalize-company-scope (M10) — only after step 1 shows 0 orphans/conflicts.
   d. Deploy: Vercel production deploy of the tagged commit; workers (OCR, tender extraction, media, company export, reminders/push) started on the worker host with the exact npm scripts; vercel.json cron entries listed with schedules (reminders 07:00/19:00 + every new cron added in M05) and verified in the Vercel dashboard.
   e. Smoke test (15 min, checklist): login CRM/admin/accountant; create client; quote → sign → invoice; tender upload small XLSX; project page; planning page on a phone; push test notification; file upload/download; FR switch; Super Admin company list; a cross-company check with two test accounts.
   f. Rollback plan with decision criteria (error rate, broken critical flow): redeploy previous Vercel deployment; LEGACY_SCOPE_FALLBACK=true as first lever; migrate:finalize-company-scope --rollback <report>; restore from backup ONLY as last resort, with the restore command.
   g. Sign-off table (who, when).
2. Update docs/technical-handover.md (architecture diagram + module ownership map with new modules), docs/api-reference.md (every new route grouped by module with method, auth class, permission/moduleKey, feature key), docs/database-schema.md (every new model, fields, indexes, state machines: Project, Task, TenderDocument, WorkItem, PurchaseOrder, Amendment, Invoice kinds, CompletionReport, CompanySubscription). Generate the route list from tests/security/route-manifest.ts to avoid omissions.
3. Create docs/training/guide-en.md and docs/training/guide-fr.md (same content): 1-page per role (manager, supervisor, worker, secretary, admin), with the end-to-end workflow steps and where to click. Plain language, no jargon.
4. Finalize docs/milestones/known-issues.md: every open item with severity, workaround, planned fix.
No tests besides the existing gates. Have a second agent pass (or yourself in a fresh session) execute the runbook against staging literally and correct every step that doesn't work.
```

## 6. Frontend steps

### F1: Super Admin: company export panel

```
Implement M10/F1 in app/admin/companies/[id]/page.tsx (keep the existing layout and components/admin-sidebar.tsx).
Add a card "Data export" (admin.companyExport.*):
- Button "Export company data" (data-testid="admin-company-export-request") opening a dialog (components/ui/dialog) with a switch "Include files" (data-testid="admin-company-export-include-files") and a warning that the file contains personal data.
- Table of the latest exports: date, requested by, status badge (StatusBadge), size, counts summary, "Download" button (data-testid="admin-company-export-download") enabled only when ready and not expired; polls every 5 s while any export is queued/running (SWR refreshInterval).
- Mobile (360px): the table becomes a card list; no horizontal scroll.
i18n keys (EN + FR) under admin.companyExport: title, description, request, includeFiles, personalDataWarning, status.queued|running|ready|failed|expired, download, empty, requestedBy, size.
```

### F2: Final UI polish pass (no new features)

```
Implement M10/F2. Walk every page added in M02–M09 at 360px, 768px and 1440px in both EN and FR (French strings are longer). Fix ONLY: overflowing text, truncated buttons, missing empty/loading/error states, missing labels, inconsistent status colours, missing data-testid on primary actions, untranslated strings (grep for hard-coded English in new components). Record each fix in the commit message. Do not change layouts beyond what's needed.
```

## 7. Test steps

| ID | Layer | What |
|---|---|---|
| T1 | Unit | proxy route coverage, env-example completeness, tenant-collections registry, route classification complete |
| T2 | Integration | finalize-company-scope migration (refuse/apply/idempotent/rollback), backup→restore drill with checksums, company export isolation + no secrets, demo seed, pilot setup |
| T3 | API | admin company exports (401/403/202/list/download/expired), full API suite of all milestones re-run |
| T4 | Security | full suite with fallback **off**: tenant isolation matrix over **all** routes (legacy + M02–M09), mass assignment, files, public tokens (share, external chat, completion, sign, pay), suspended company, accountant/admin cookie separation; plus the manual pen-test checklist below |
| T5 | E2E | full regression baseline (M00) + every milestone's journeys on **desktop-chrome, mobile-chrome (Pixel 7), mobile-safari (iPhone 14)**. Add `tests/e2e/release/end-to-end-workflow.spec.ts`: one long journey on desktop through tender → quote → sign → project → planning → material PO → progress + photo → amendment accepted → progress invoice → completion signed → archived PDF visible on customer record |
| T6 | A11y | axe on every page (desktop + mobile): 0 serious/critical |
| T7 | Perf | `npm run seed:perf` + `npm run test:perf` with **all** budgets from 01-TESTING-STRATEGY §7 (no `--report-only`); compare with `baseline-m00.json`; LCP/CLS check on `/construction`, `/planning`, `/projects/[id]`, `/field` on Pixel 7 emulation |

### Manual pen-test checklist (OWASP-oriented, 45 min, record results in `docs/milestones/security-review-m10.md`)

- [ ] **A01 Broken access control:** with two browsers (Alpha admin, Beta technician), swap ids in URLs and API calls for projects, work items, tenders, POs, media, threads, amendments, invoices, completion reports, exports → always 404/403. Technician never receives money fields (inspect JSON in DevTools) when `projectFinancials` is off.
- [ ] **A01:** public tokens (share, external chat, completion, sign, pay): modify one character → 404; expired/revoked → 404; token for company A cannot reach company B data by changing ids in follow-up calls.
- [ ] **A02 Cryptographic failures:** cookies `HttpOnly`, `Secure`, `SameSite=Lax` (or stricter) in production; tokens stored hashed in DB (check one ShareLink/ExternalParticipant doc); no secrets in client bundles (`grep -r "sk_live\|sk_test\|OPENAI" .next/static` → nothing).
- [ ] **A03 Injection:** search fields with `{"$gt":""}`, `.*`, `'"><script>alert(1)</script>` → rejected or rendered as text; tender import with a malicious XLSX formula `=HYPERLINK(...)` and a DOCX with macros → treated as text, nothing executed; CSV/XLSX exports prefix cells starting with `= + - @` (formula injection).
- [ ] **A04 Insecure design:** issued invoices cannot be edited through any route; signed quotes/completion reports immutable; amendments cannot change already invoiced quantities.
- [ ] **A05 Misconfiguration:** `/api/__test__/*` → 404 in production build; security headers present (check `next.config.ts` headers: `X-Content-Type-Options`, `Referrer-Policy`, `X-Frame-Options`/CSP frame-ancestors); error responses contain no stack traces.
- [ ] **A07 Auth failures:** login rate limit / lockout still works; suspended company users blocked; revoked user's existing session rejected.
- [ ] **A08 Integrity:** Stripe webhook rejects unsigned payloads; cron routes reject missing/wrong `CRON_SECRET`.
- [ ] **A09 Logging:** audit log entries exist for: invoice issued, amendment accepted, completion signed, company export requested/downloaded, feature flag changed.
- [ ] **A10 SSRF:** no endpoint fetches a user-supplied URL (tender import is upload-only); if any does, it must use an allow-list.
- [ ] File uploads: `.html`, `.svg` with script, `.exe` renamed `.pdf` → rejected or served with `Content-Disposition: attachment` and correct type.

## 8. Manual QA checklist

- [ ] Gate green on the release commit; paste summary lines into README §5.
- [ ] Staging: full runbook executed literally by Khaled (or the developer, observed); all migration reports archived in `exports/migrations/`.
- [ ] Backup/restore drill on staging: export time ___ min, restore time ___ min, all counts and checksums OK (paste table into `docs/backup-and-restore.md`).
- [ ] Company export of the demo company downloaded; ZIP opens; no other company's data; no password hashes.
- [ ] `LEGACY_SCOPE_FALLBACK=false` on staging; regression suite still green; two companies cross-checked manually.
- [ ] Demo seed on staging; run the demo script below **twice** end to end on a real phone (iOS Safari or Android Chrome) + laptop; timing within 45 min.
- [ ] Pilot setup dry run reviewed with the client's template choices; `--apply` only after the client approves the demo.
- [ ] Training guides read by a non-developer; unclear steps fixed.

## 9. Demo script (Mon 7 Dec 2026, ~40 min + questions)

Setup: laptop (manager view, `/construction`) + phone with the PWA installed (supervisor). Demo company from B5, logged in on both. Have a second short public tender XLSX ready to import live.

| Min | Step (workflow) | Who / where | Show |
|---|---|---|---|
| 0–3 | Context | Laptop, `/construction` | Global dashboard: active/upcoming projects, progress bars, alerts, contract vs completed vs invoiced vs remaining to invoice |
| 3–9 | **Tender → quotation** | Laptop, `/tenders` | Upload the live XLSX/PDF; extraction job; review screen with original preserved side by side; categories, numbering, units, quantities and order identical; fill prices; totals and VAT |
| 9–12 | **Signature** | Laptop + phone (customer email) | Send to 2 recipients; open the email; sign online; quote becomes accepted |
| 12–15 | **Project** | Laptop | "Create project from quote": customer, site, work items, no re-typing; field-staff view without prices (switch to technician account) |
| 15–18 | **Planning** | Laptop + phone | Day/week/month views; supervisors, team counts, absences (approve a holiday request live); open project from the plan |
| 18–22 | **Materials & supplier orders** | Laptop | Requirements vs stock, shortage, PO approval & send, partial delivery received; supervisor notified on phone (push) |
| 22–26 | **Execution** | Phone | Preparation checklist confirmed item by item; reminder notification; progress entry by % and by quantity |
| 26–29 | **Photos & communication** | Phone → laptop | Take a before/during photo with the camera; it appears in the project history with work item, user and time; project chat with an external architect who sees only shared items |
| 29–32 | **Amendments** | Phone → laptop | Supervisor reports unexpected work with a photo; manager prices it; sends for e-acceptance; contract total updates; original quote preserved |
| 32–36 | **Invoicing** | Laptop | Advance invoice already paid; generate a progress invoice from recorded progress; previously invoiced and remaining amounts; send/print/download |
| 36–39 | **Customer acceptance & archiving** | Phone | Completion report on the finished project; customer signs on the supervisor's phone; signed PDF archived in project and customer records |
| 39–40 | Platform | Laptop, `/admin` | Modules/plans per company, industry templates, the 4 pilot companies ready; company data export |
| 40+ | Q&A, next steps | | Pilot onboarding dates; Stripe subscriptions (M11) start date |

Fallbacks: if live extraction is slow, open the pre-imported demo tender; if push fails, show the in-app notification; keep a screen recording of the full flow from the staging rehearsal.

## 10. Pitfalls

- Don't run `migrate:finalize-company-scope --apply` anywhere before `migrate:company-id` reports 0 orphans and 0 number conflicts **on that same database**.
- `companyId: required` breaks any create path that still forgets it. The full API + E2E suite must run **after** B2, not before.
- Restore must go into an **empty** DB. Never restore over production.
- Company export ZIPs contain personal data: short expiry, admin-only, audit logged, never emailed as an attachment.
- The demo tender must be a genuinely **public** document; keep its source URL in `SOURCES.md`. Don't use the prospect's private tenders without permission.
- Pilot owner emails are personal data: keep them in the git-ignored `pilots.local.json` only.
- Don't add features in M10. Anything new goes to known-issues or a later milestone.

## 11. Gate

01-TESTING-STRATEGY.md §8, all green **with `LEGACY_SCOPE_FALLBACK=false`**, plus: T5 release journey green on 3 browsers, perf with no `--report-only`, backup/restore drill table filled, pen-test checklist completed with 0 open high-severity items. Tag `m10-done` and `v1.0.0`.
