# Handoff: M10 Release hardening, demo & handover

Branch `milestone/m10-release` → PR #13 → `main`. Tags `m10-done` and `v1.0.0` (release candidate for the runbook).
Client demo: Mon 7 Dec 2026.

## 1. Status

Every M10 feature item is built, tested and merged (coverage table §4, all ✅). Verification followed the user's M10
rule (M10-D1):
- **Run:** tsc, lint, unit, integration, the full API suite and the full security suite. The test server ran with
  `LEGACY_SCOPE_FALLBACK=false`.
- **Not run:** E2E, a11y, perf, visual baselines and GitHub CI (§6).

The production migrations are prepared, not run:
- the M09 `featureFlags → licences` migration;
- the M10 `finalize-company-scope` migration.

**Never run either on production without the owner's written go-ahead** (runbook §c).

## 2. Steps and how the parallel agents were used

At most 3 agents ran at the same time, each in its own worktree under `.claude/worktrees/`. All shared one rules file,
`handoffs/M10-AGENT-RULES.md` (§20–§22 are the M10 additions). The lead merged each branch with `--no-ff`, ran
`npx tsc --noEmit` after every merge, and re-ran every suite after each wave. An agent's report was never taken as
proof.

| Wave | Agent | Steps | Merge |
|---|---|---|---|
| A (lead) | lead | branch, draft PR #13, baseline, rules file, `lib/i18n/m10-messages.ts` + parity test | 3b450dd |
| lead | lead | security review + fixes F-1…F-5 (`docs/milestones/security-review-m10.md`) | 4473437, 4ab741d, c69c8c8, c3fbe36 |
| 1 | A | B2 finalize-company-scope migration + `companyId` required; B3 restore script, export checksums, drill, `docs/backup-and-restore.md` | 3a2b4ad (+ lead 72f6de1 after user approval) |
| 1 | B | B4 per-company export (model, registry, ZIP, queue + worker + in-process fallback, admin API, audit) + F1 export panel | 6f3800e |
| 1 | C | B5 demo seed (+ follow-up: live completion project, live-import XLSX); B6 pilot setup | 92d09be, 6ba3580 |
| 2 | D | F2 UI polish | d56007e |
| 2 | E | B1 pre-release audit (pages/proxy, env, indexes + 3 index fixes, findById allow-list) | af98206 |
| 2 | F | B7 runbook, DEPLOYMENT §8, api-reference, database-schema, technical handover, demo script EN/FR, training guides EN/FR, known issues | merge after 8ec07ae |

Lead fixes found while integrating:
- index builds under load slowed the M10 integration tests, so they now build model indexes in `beforeAll`;
- the cron routes read `process.env.CRON_SECRET` literally again, as the static security checks expect;
- `ensureInvoiceIndexes` now uses `createIndexes()` and never drops an index;
- PM2 has a `roby-worker-company-export` entry.

## 3. What now exists (exact paths)

- **B1:**
  - `lib/proxy-routes.ts` holds the proxy categories; `/construction` and `/exports` are now protected.
  - `scripts/audit-indexes.ts` (`npm run audit:indexes`, read only).
  - `.env.example` is complete (`AWS_REGION=eu-west-3`, `LEGACY_SCOPE_FALLBACK="false"`).
  - Index fixes in `ExpenseCategory`, `QuoteSignature` and `StripeConnect`.
  - The findById allow-list now holds only non-tenant models.
- **B2:**
  - `scripts/migrations/20261206-finalize-company-scope.ts` (`npm run migrate:finalize-company-scope`; dry run / `--apply --backup-path` / `--rollback <report>`).
  - `companyId` is required on the 17 legacy models.
  - Invoice and Quote declare the non-partial `unique_company_{invoice,quote}_number_v2`; the per-user uniques are dropped.
- **B3:**
  - `scripts/export-mongodb-json.ts --checksums` (`npm run backup:json`).
  - `scripts/restore-mongodb-json.ts` (`npm run restore:json`).
  - `lib/backup/{checksum,mongo-host}.ts`.
  - `docs/backup-and-restore.md`, with the drill table on test data.
- **B4:**
  - Model: `db/models/CompanyExport.ts`.
  - Code: `lib/exports/{tenant-collections,export-format,company-export,company-export-queue,http,export-ui}.ts`, `db/repository/company-exports.ts`, `validators/company-export.schema.ts`.
  - Worker: `workers/company-export-worker.ts` (`npm run worker:company-export`).
  - Routes: `app/api/admin/companies/[id]/exports/route.ts` (POST 202, GET list) and `…/[exportId]/download/route.ts` (302 to a 300 s presigned URL).
  - Audit: AuditLog actions `company_export.requested` / `company_export.downloaded`.
- **F1:** `components/admin/company-export/*` and `hooks/useAdminCompanyExports.ts`, in `app/admin/companies/[id]/page.tsx`. i18n namespace `adminCompanyExport`.
- **B5:**
  - `scripts/seed-demo.ts` (`npm run seed:demo`, staging only, `DEMO_SEED_PASSWORD`).
  - Fixtures: `tests/fixtures/tenders/demo-dpgf-etancheite.pdf` (public Ardèche DPGF, Etalab 2.0) and `demo-live-import.xlsx` (Metzeral DPGF lot 06 transcription), with `SOURCES.md`.
- **B6:** `scripts/setup-pilot-companies.ts` (`npm run setup:pilots`) and `scripts/pilots/pilots.json`. Owners go in the git-ignored `pilots.local.json`.
- **B7:**
  - `docs/runbook-production-release.md`, `docs/deployment/DEPLOYMENT.md` §8.
  - `docs/api-reference.md` §15 and `docs/database-schema.md` §13–§16, generated by `scripts/docs/*`.
  - `docs/technical-handover.md`.
- **Demo, training, known issues, security:**
  - `docs/demo/demo-script{,-fr}.md`, `docs/training/guide-{en,fr}.md`.
  - `docs/milestones/known-issues.md` (v1.0.0 section).
  - `docs/milestones/security-review-m10.md`.
- **Security fixes:**
  - `next.config.ts` headers;
  - `lib/security/{secret-compare,login-throttle}.ts` and `peekRateLimit` in `lib/rate-limit.ts`;
  - `neutralizeFormulaCell` in `lib/exports/table-export.ts`;
  - `escapeRegex` on every list search.
- **F2:** i18n fixes (workspace setup, suspension toast), the M07-D23 over-invoiced hint, testids, admin labels, licence badge colours.

## 4. Feature coverage checklist

| M10 item | Implemented in | Covered by | Status |
|---|---|---|---|
| §1 Verified, production-ready release (full security suite, regression) | all of the below; fallback off in `tests/setup/test-env.ts` | full `test:api` + `test:security` on the final head (§5). E2E / a11y / perf **not run**, user decision M10-D1 | ✅ (within M10-D1) |
| §1 / B3 Tested backup and restore with timings, counts, checksums | `scripts/export-mongodb-json.ts`, `scripts/restore-mongodb-json.ts`, `lib/backup/*`, `docs/backup-and-restore.md` | `tests/integration/backup-restore.test.ts`, `tests/unit/m10/backup-checksum.test.ts` | ✅ (staging drill = manual QA) |
| §1 / B4 Per-company export (JSON + files ZIP, Super Admin) | B4 files §3 | `tests/unit/exports/{tenant-collections,export-format}.test.ts`, `tests/integration/company-export.test.ts`, `tests/api/m10/company-exports.spec.ts`, security suites (route registration) | ✅ |
| §1 / B2 Transition closed: fallback false, companyId required, per-user indexes dropped (migration + rollback) | `scripts/migrations/20261206-finalize-company-scope.ts`, legacy models, Invoice/Quote, `db/repository/ensureInvoiceIndexes.ts`, `.env.example` | `tests/integration/migrations/finalize-company-scope.test.ts`, `tests/integration/migrations/backfill-company-id.test.ts` (user-approved edit), `tests/integration/m10/ensure-invoice-indexes.test.ts`, tenant-read-path tests, api + security with fallback off | ✅ |
| B1 Route audit | `tests/security/route-classification.ts`, `id-params.ts` | `tests/unit/security/route-classification.test.ts`, tenant-isolation spec | ✅ |
| B1 Page audit | `lib/proxy-routes.ts`, `proxy.ts` | `tests/unit/security/proxy-routes.test.ts` | ✅ |
| B1 Env audit | `.env.example` | `tests/unit/env-example.test.ts` | ✅ |
| B1 Index audit | `scripts/audit-indexes.ts`, 3 model fixes | `tests/integration/m10/audit-indexes.test.ts` | ✅ |
| B1 Static audit (findById) | sign routes, `db/repository/cprofile.ts`, `findbyid-allowlist.json` | `tests/unit/security/no-findbyid.test.ts` | ✅ |
| B5 Demo seed (waterproofing company, real public French BOQ) | `scripts/seed-demo.ts`, fixtures + `SOURCES.md` | `tests/integration/seed-demo.test.ts`, `tests/integration/m10/demo-live-import.test.ts` | ✅ |
| B6 Pilot companies setup (4 pilots) | `scripts/setup-pilot-companies.ts`, `scripts/pilots/pilots.json` | `tests/integration/m10/pilot-setup.test.ts` | ✅ (`--apply` after client approval) |
| B7 Production deploy runbook (incl. M09 migration "ask the owner first") | `docs/runbook-production-release.md`, `docs/deployment/DEPLOYMENT.md` §8, `ecosystem.config.cjs` | doc review; every script and env name checked against the code | ✅ (literal staging run = manual QA) |
| B7 Docs update (technical handover, API reference, DB schema) | `docs/technical-handover.md`, `docs/api-reference.md`, `docs/database-schema.md`, `scripts/docs/*` | generated from `route-classification.ts` / the models (regenerate commands in the docs) | ✅ |
| F1 Super Admin export panel (EN + FR, 360 px cards, polling) | `components/admin/company-export/*`, `hooks/useAdminCompanyExports.ts`, admin company page | `tests/unit/exports/export-ui.test.ts`, `tests/unit/i18n/m10-messages-parity.test.ts`, API spec | ✅ |
| F2 Final UI polish, EN + FR for every string | see §3 F2 | `tests/unit/m10/f2-polish.test.ts`, parity test | ✅ |
| §9 Demo script (minute by minute) | `docs/demo/demo-script.md`, `docs/demo/demo-script-fr.md` | doc review against the seed (`seed-demo.test.ts` asserts every prerequisite) | ✅ |
| Training guide EN/FR | `docs/training/guide-en.md`, `guide-fr.md` | doc review (real menu labels from `lib/i18n`) | ✅ |
| Known-issues list | `docs/milestones/known-issues.md` | doc review | ✅ |
| Security review (auth on every route, no companyId from input, no secrets, rate limits, cron secret) | `docs/milestones/security-review-m10.md` + fixes F-1…F-5 | `tests/unit/m10/security-review-fixes.test.ts`, `csv-formula-injection.test.ts`, `tests/integration/m10/{admin-login-throttle,search-regex-escape}.test.ts`, full security suite | ✅ |
| Testing guide, handoff, README §5, PROGRESS, 00-GROUND-RULES §5 | this file, `TESTING-GUIDE-M10.md`, `README.md`, `PROGRESS.md`, `00-GROUND-RULES.md` | n/a | ✅ |

## 5. Tests (final head, lead machine, fresh test server on port 3100, fallback off)

**Final head `8ec07ae` (only docs after it):** tsc exit 0; lint exit 0; unit `Test Files 170 passed (170)`,
`Tests 4630 passed (4630)`; int `Test Files 142 passed (142)`, `Tests 2002 passed | 1 skipped (2003)`; api `793 passed`;
security `1372 passed`.

- Baseline at the start: tsc ok; unit 4403 passed (160 files).
- After Wave 1, the full integration run hit 2 × 30 s timeouts at load ~25:
  - one in an M10 test (fixed: indexes are now built in `beforeAll`);
  - `financial-dashboard-totals` (passes alone).
- Wave 2 head `c3fbe36`: tsc ok; lint ok; unit 4630 passed (170 files); int 2001 passed / 1 skipped (141 files);
  api 793 passed; security 1372 passed.

**Existing tests edited (user-approved 2026-12-05, M10-D9):**
- `tests/integration/migrations/backfill-company-id.test.ts`: fixture company, drop the `_v2` indexes before the
  pre-M01 simulation, `_v2` names;
- `tests/setup/test-env.ts`: `LEGACY_SCOPE_FALLBACK=false`.

The registration files and the findById allow-list were only appended to or shrunk.

## 6. What was NOT run (user decision M10-D1)

- **E2E** (3 browsers): this includes the spec's new `tests/e2e/release/end-to-end-workflow.spec.ts` (T5), which was
  not written.
- **a11y** (T6), **perf** (T7), Linux visual baselines and **GitHub CI**.
- The M09 open items in HANDOFF-M09 §7 stay open:
  - iPhone Safari E2E timing;
  - perf budgets (clients on a subscribed company, financial dashboard, construction dashboard cold/cached).
- Manual: the staging runbook run, the staging backup/restore drill, the demo rehearsals and the staging pen test
  (TESTING-GUIDE-M10 part B).

## 7. Decisions (M10-D1…D12; full text in `M10-AGENT-RULES.md` §21–§22)

- **M10-D1.** Decision: no E2E / a11y / perf / visual / CI waits. Why: user decision for the 7 Dec demo.
- **M10-D2.** Decision: the migration drops the 4 per-user uniques (invoice/quote number + sequence) and the partial
  `unique_company_*`, then creates the non-partial `_v2` indexes. Why: spec §4; MongoDB 8.2 lets partial and
  non-partial coexist, so the order is safe.
- **M10-D3.** Decision: i18n namespace `adminCompanyExport`. Why: the messages merge is shallow.
- **M10-D4.** Decision: export download is a 302 to a 300 s presigned URL; 404 when not ready, expired or from another
  company. Why: the existing download convention.
- **M10-D5.** Decision: BullMQ queue `company-export`, with an in-process fallback when the queue is unreachable or
  `COMPANY_EXPORT_MODE=inline`. Why: spec B4, and the test server has no Redis.
- **M10-D6.** Decision: pilots:
  - APPLUX: construction / Business;
  - ZENITH: retail / Pro;
  - Faya Meubles Marques: retail / Pro;
  - AC Création: graphic design / Starter;
  - owner details only in `pilots.local.json`.
  Why: agreed scope + M09 notes. **To confirm with the client** (with M10-D8).
- **M10-D7.** Decision: real public tenders only, cited in `SOURCES.md`. Why: spec pitfall.
- **M10-D8.** Decision: AC Création gets the businessCenter override on Starter. Why: the `graphic_design` template
  needs it. **To confirm with the client.**
- **M10-D9.** Decision (user-approved): the 3 test edits of §5. Why: spec B2 and the "fallback off" gate.
- **M10-D10.** Decision: security-review fixes F-1…F-5. Why: `security-review-m10.md`.
- **M10-D11.** Decision: restore rebuilds the exact index specs from the manifest. Why: `syncIndexes()` could undo the
  migration.
- **M10-D12.** Decision: one queued/running export per company; stale exports fail after 2 h; the test-only
  `x-test-now` header is honoured only in the test env. Why: crashed workers must not block a company, and expiry has to
  be testable.
- **Lead, after B7.** Decision: `ensureInvoiceIndexes` uses `createIndexes()`. Why: a runtime path must never drop
  indexes without a rollback report (KI-020).

## 8. Known issues

See `docs/milestones/known-issues.md`, section "v1.0.0 (M10) open items". The main ones:
- **KI-013:** the company export on Vercel needs the worker and a reachable `VALKEY_URL`.
- **KI-020:** keep the migration / deploy order of runbook §c.4.
- **KI-021:** quote send has one recipient; the demo uses "Copy link".
- Plan prices are unset: set them in `/admin/plans` before the demo.
- Old demo S3 files are not deleted on re-seed.
- Pre-M01 legacy file keys are not in company export ZIPs.
- Security review: L-1 (SVG logos on S3), L-2 (`/api/hello`).

## 9. What the next session must know

- Production is untouched. Follow `docs/runbook-production-release.md` on staging first. The M09 and M10
  migrations need the owner's written go-ahead.
- Demo prep on staging only:
  1. `seed:demo` the evening before;
  2. set the plan prices;
  3. install the PWA on the phone;
  4. follow `docs/demo/demo-script.md`.
- `setup:pilots --apply` only after the client approves the demo and confirms M10-D6 / D8.
- M11 (Stripe subscriptions): the module request flow (M09-D13) and the manual licences are its starting point.
