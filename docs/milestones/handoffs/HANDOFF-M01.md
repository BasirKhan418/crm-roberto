# Handoff: M01 Secure Multi-Company Foundation

- Date: 2026-12-01   Branch: milestone/m01-tenant-foundation (from tag m00-done)   Tag: m01-done
- Last step commit: 70f05ca M01/T5: progress (the handoff commit follows it)
- Part 1 (B1–B4, 2026-11-29): handoffs/HANDOFF-M01-part1.md. This file covers the whole milestone.

## 1. Status
Done, with one accepted exception that no longer reproduces (KI-002) and manual QA pending.
- All steps B1–B7, F1 and T1–T5 are committed.
- The §8 gate is green: lint, tsc, build, unit, int, security, e2e on 3 browsers, perf in strict mode.
- `test:api` and `test:a11y` have no specs; M01 adds no API-contract routes or pages that need them.
- Every legacy record carries `companyId` and every legacy query is company-scoped.
- Quote and invoice numbers come from an atomic per-company counter.
- Private files use per-company keys and authorized 300 s presigned downloads.
- A 283-test cross-company attack matrix runs in the security suite. It found 3 leaks, now fixed.

## 2. Steps
| Step | Status | Commit | Notes |
|---|---|---|---|
| B1 | ✅ | b97e541 | money helpers, Counter |
| B2 | ✅ | 8aebbaf | companyId on 17 legacy models + write path; KI-001 fixed |
| B3 | ✅ | 0f9cc55 | backfill migration + rollback |
| B4 | ✅ | caeaf0b | authorizeCompanyRoute extended; authorizeSelfRoute |
| B5 | ✅ | 1ec2444 | read path by company, Counter numbering, findById 33→23 |
| B6 | ✅ | 2ec73cb | storage keys, presigned-redirect downloads, upload limits, logo-key leak fixed |
| B7 | ✅ | 724b200 | tenant-isolation matrix; suspended → 403 everywhere; 3 leaks fixed |
| F1 | ✅ | f99c06c | key-screen spec with screenshots; no screen broke |
| T1 | ✅ | b3af3e7 | unit tests for storage keys and limits |
| T2 | ✅ | 75d0e11 | verified, no gaps |
| T3 | ✅ | 5a1b215 | verified |
| T4 | ✅ | 286a634 | e2e green twice on 3 browsers |
| T5 | ✅ | 31ad59c | expectIndexUsed + index-usage tests; perf baseline M01 |
| Gate | ✅ | – | see §4 |

## 3. What now exists (exact paths)

### Models
- `db/models/Counter.ts`: `{ companyId, key, seq }`, unique `{ companyId, key }`. Keys in use: `invoice:<year>` and `quote:<year>`.
- `companyId` (default null, indexed) on 17 legacy models, plus company indexes. Details are in part 1 §3.
- `ClientAttachment` gained a storage-key field (add-only) for new private uploads.
- Model plugin: `db/models/plugins/company-id-from-owner.ts`.

### Repositories / lib
**`lib/tenant.ts`**
- `TenantScope` `{ companyId, companyUserIds }`
- `companyScopeFilter({ companyId, companyUserIds, ownerField })`
- `scopedFilter(scope, ownerField, extra)`: wraps everything in `$and` when keys collide, so a search `$or` can never replace the scope.
- `isLegacyScopeFallbackEnabled()`
- `toObjectId`, `requireCompanyObjectId`, `TenantContextError`

**`lib/company-scope.ts`**
- `loadTenantScope(companyId)`, for public-token, cron and webhook flows.

**`lib/company-route-access.ts`**
- `authorizeCompanyRoute` and `authorizeSelfRoute` now also return `tenant: TenantScope`. It holds the company members for the company authorizer and only the caller for the self authorizer.
- `denyIfCompanyInactive` (B7), used by routes that may run before a company exists: `me` PATCH, `me/events`, `change-password`, `onboarding/guide`.

**Legacy repositories**
- Every read/update/delete takes `scope: TenantScope` as its first parameter. This covers:
  - `client`, `supplier`, `catalogue`, `note`, `interaction`, `attachment`;
  - `activity` (feed functions take `(scope, userId, …)`);
  - `quote`, `dashboard` (`getDashboardStats/Activity/FollowUps(scope)`);
  - `cprofile` (`getCompanyProfileByUserId(scope, ownerUserId)`, `updateCompanyProfileByUserId(scope, …)`, `updateCompanyLogoByUserId(scope, …)`);
  - `financial-dashboard`, `accountant-portal`, `accountant-exports`, `expense-ocr`.
- Create functions keep their signatures.
- `createNote`, `createInteraction`, `createAttachment`, `createQuote` (3rd parameter) and `duplicateQuoteById` also accept the older user-id shapes. Reason: `tests/integration/tenant-write-path.test.ts`, which cannot be edited, passes those shapes.

**Numbering**
- `lib/invoice-number.ts`:
  - `invoiceCounterKey(year)`, `previewNextInvoiceNumber(companyId, year)`;
  - `createInvoiceWithUniqueNumber({ companyId?, userId?, year, payloadFactory })` uses `nextSequence`. A companyId sent in the payload is ignored.
  - Self-heal: on a duplicate number (E11000), the counter is raised once to the company's highest existing number and the insert is retried.
  - `getNextInvoiceNumberForYear` is removed.
- `db/repository/quote.ts`:
  - `previewNextQuoteNumber(companyId)` and `resolveQuoteTenantScope(quote)`.
  - Numbers come from `quote:<year>`, with the same self-heal. The owner's `QuoteSequence` row is raised to the same value after each create, so a rollback to the old allocator can't reuse a number.
  - `getLastQuoteNumber` is removed.
  - `ensureTenantScopedQuoteNumberIndex` no longer scans or renumbers. It runs once per process and only drops the old global `quoteNumber_1` index.

**Payments**
- `lib/payments/invoice-tenant.ts`: `resolveInvoiceTenantScope`, `checkoutSessionInvoiceFilter`, `findInvoiceForCheckoutSession`.
- Stripe checkout sessions now carry `metadata.companyId`.
- `sendPaymentReceiptForSucceededPayment` requires `companyId`.

**Storage**
- `lib/storage/keys.ts`: `buildCompanyStorageKey({ companyId, area, fileName, now? })` → `companies/<companyId>/<area>/<yyyy>/<mm>/<uuid>-<name>`, plus a sanitizer and a belongs-to-company check.
- `lib/storage/limits.ts`: per-area content types and maximum size. The default is 25 MB and logos are 5 MB. Areas: `expenses`, `tickets`, `client-attachments`, `logos`, `catalogue`, `uploads`.
- `lib/storage/authorize-file.ts`: `authorizeFileDownload` → 404 for another company's file, otherwise a 302 to a presigned GET URL valid at most 300 s.
- `lib/storage/driver.ts` gained disposition and content-type options, `buildContentDisposition` and `buildPublicObjectUrl`.

### API routes
- **New:** `GET /api/clients/[id]/attachments/[attachmentId]/file` (clients/view, class `company`) → 302 to a presigned URL.
- **Changed, same URLs and response shapes:**
  - Download routes for expenses, tickets, accountant tickets and accountant purchase-invoice attachments now answer with a 302 to a presigned URL instead of streaming bytes.
  - Every legacy company route is on `authorizeCompanyRoute`, with the same module and action as before.
  - These routes use `authorizeSelfRoute`: activity, notifications, sidebar, cprofile, `reminders/settings`, `stripe/connect*` (a logged-out user is still redirected to /login), `settings/users`, `settings/role-matrix`, `upload`, `dashboard/tickets/summary`.
  - The expense and ticket authorizers go through `authorizeCompanyRoute`; the export authorizer does too.
- **Error changes:**
  - `quotes/next-number` errors also carry `success: false`.
  - Ticket messages and status for another company's ticket → 404 (was 400).
  - `quotes/[id]/acknowledge` for another company's quote → 404 (was a no-op success).
  - Expense create/update with a foreign `supplierId`, `clientId`, `invoiceId` or `categoryId` → 400 on create, 404 on update.
- **Upload:** `/api/upload` now requires `fileSize`. Its 4 UI callers send it.

### Pages / components
No visual changes. The 4 `/api/upload` callers now send `fileSize`.

### Scripts / migrations
- `npm run migrate:company-id` (see part 1, and TESTING-GUIDE-M01 Part B).
- `scripts/seed-test.ts` (extended, nothing rewritten) now:
  - raises the counters `quote:2026` to 4 and `invoice:2026` to 3 per company;
  - adds one expense, ticket and client attachment record per company (DB records only);
  - adds one note, interaction, activity and notification per company.
- `tests/.seed-ids.json` now also has `attachments` and `records`.

### Env vars and packages
- **Env vars added:** `LEGACY_SCOPE_FALLBACK`.
  - `true` lets records that still have no `companyId` remain visible to their owner's company.
  - `.env.example` has `true`, and the test server also uses `true`. Unset means strict.
  - M10 sets it to `false`.
  - `PRODUCTION_DB_HOSTS` (part 1).
- **npm packages added:** none.
- **i18n:** upload-limit error keys in EN and FR in `lib/i18n/messages.ts`.

## 4. Tests
**Added**
- Unit: `tests/unit/tenant/company-scope-filter.test.ts`, `tests/unit/storage/keys.test.ts`.
- Integration:
  - `tests/integration/tenant-read-path-{crm,quotes,invoices,reporting}.test.ts` (fallback on and off);
  - `invoice-numbering.test.ts`, `quote-numbering.test.ts` (50 concurrent creations → 001..050);
  - `storage-keys.test.ts`, `index-usage.test.ts`;
  - plus the part 1 files.
- Security: `tests/security/tenant-isolation.spec.ts` (283 tests), `tests/security/id-params.ts`, `tests/security/files.spec.ts` (18 tests).
- E2E: `tests/e2e/regression/m01-screens.spec.ts`.
- Helpers: `tests/setup/index-usage.ts` (`expectIndexUsed`); factories `makeNote`, `makeInteraction`, `makeActivity`, `makeNotification`.
- Other: `tests/perf/baseline-m01.json`; `tests/security/findbyid-allowlist.json` shrank from 20 files / 33 calls to 16 / 23.

**Gate output (2026-12-01)**
- lint ok · tsc ok · build ok (130 pages)
- unit **147 passed** (10 files) · int **201 passed** (13 files)
- api: no specs · a11y: no specs
- security **490 passed** · e2e **65 passed, 4 skipped** (desktop, Pixel 7, iPhone 14; the 4 skipped are 3× KI-003 fixme and 1 mobile-only check)

**Perf (`npm run test:perf`, strict), p95 in ms, budget 300 for every route**

| Route | M00 | M01 | Verdict |
|---|---|---|---|
| clients list | 140 | 31.7 | PASS |
| quotes list | 108 | 33.7 | PASS |
| invoices list | 144 | 25.3 | PASS |
| expenses list | 99 | 18.4 | PASS |
| tickets list | 125 | 17.5 | PASS |
| dashboard stats | 241 | 52.9 | PASS |
| dashboard financial | 761 | 124.9 | PASS |

## 5. Deviations from the plan
Decision is the choice made; Why is the reason.

- **D1, downloads.** Decision: downloads redirect (302) to a presigned URL valid at most 300 s, served inline, at the same route URLs. Logos and catalogue images stay public. Why: PDFs, emails and `<img>` tags embed them.
- **D2, authorizeSelfRoute.** Decision: built in M01 instead of M05. Why: the self routes must return 403 for a suspended company now.
- **D3, KI-002.** Decision: kept open but noted as within budget (see §7).
- **D4, owner plugin.** Decision: the owner plugin is kept as the safety net that stamps companyId.
- **D5, rounding.** Decision: money rounding is symmetric. Why: unchanged from part 1.
- **D6, production guard.** Decision: the migration's production guard uses `PRODUCTION_DB_HOSTS`. Why: unchanged from part 1.
- **D7, read-path test files.** Decision: the read-path tests are split into 4 files, `tenant-read-path-{crm,quotes,invoices,reporting}.test.ts`, instead of one. Why: B5 was built by 4 parallel workers with separate file ownership, and coverage is the same.
- **D8, quote numbering.** Decision: quote numbers come from `quote:<year>`, and `QuoteSequence` is mirrored rather than deleted. Why: the rollback safety described in §3.
- **D9, Stripe sessions without metadata.** Decision: a Stripe session created before M01 has no `companyId` in its metadata. Its invoice is found by `_id` from the Stripe-verified metadata, and the company comes from that invoice. Why: the metadata is written by our own server and arrives verified, so it counts as the token record (ground rules §3.9).
- **D10, accountant role.** Decision: the security matrix accepts 401 (or a 307 to /login) for `external_accountant`. Why: it is a portal-only role and never uses the CRM.
- **D11, `GET /api/me` and `POST /api/logout`.** Decision: both still answer 200 for a suspended company. Why: the app shell needs the profile, and the user must be able to log out.

## 6. Plan files updated
- `00-GROUND-RULES.md` §2: `authorizeSelfRoute` is added in M01 and returns `tenant`.
- `00-GROUND-RULES.md` §3: new note on `scopedFilter`, `loadTenantScope`, the storage helpers and the `id-params.ts` rule.
- `M10-release-hardening-and-demo.md`: the fallback is already opt-in (verify only); the S3 bucket-policy pre-flight check is added.
- `known-issues.md`: KI-002 re-measure note.

## 7. Known issues & tech debt
- **KI-002:** still open, but within budget on two M01 runs (p95 108 and 125 ms). Close it after one more check on a quiet machine in M10.
- **KI-003:** open, waiting for a client decision.
- **Tech debt and open items:**
  - **Upload size is checked as declared.** The check runs at presign time and the size is not signed into the S3 URL.
  - **Two server-side S3 reads bypass the storage driver.** The attachments zip download and the ticket email attachments read S3 directly, so the local storage driver can't test them.
  - **Old logo keys.** Pre-M01 logo keys are deletable under any `logos/` prefix.
  - **Query-param references** (for example `?clientId=` filters) are covered only by the list scan, not by a dedicated test.
  - **Two calls have no positive control:** the smart-action reminder and Stripe checkout. Success would send email or call Stripe.
  - **Database export in git:** `exports/crm/*.json` is still tracked. It predates M01 and may contain real data, so the human must decide whether to purge it from history.
- **Deploy prerequisite:**
  - The S3 bucket policy must allow public read on `companies/*/logos/*` and `companies/*/catalogue/*` only.
  - Staging and production keep `LEGACY_SCOPE_FALLBACK=true` until the migration report is verified.

## 8. Manual QA result
Not run yet. The click-by-click guide with every login is `handoffs/TESTING-GUIDE-M01.md`: Part A is local, Part B is the migration on the staging copy for Khaled. M00 manual QA is also still unreported.

## 9. What the next session must know
- **Legacy-model queries** always go through `scopedFilter(auth.tenant, ownerField, extra)`.
  - Build `extra` completely before the call; never assign `query.$or` afterwards.
  - Owner fields: `user` for Client, Supplier, Catalogue, Note, Quote, QuoteSequence, CompanyProfile, Interaction, ClientAttachment and ActivityLog; `userId` for the others.
- **New models** have `companyId` required, and plain `{ companyId: auth.companyObjectId }` filters are fine.
- **Every new company route** must be classified in `tests/security/route-classification.ts`, and every new `[param]` added to `tests/security/id-params.ts`. Otherwise the isolation suite fails.
  - The suspended-company check covers every `company` and `company-self` route automatically.
- **New numbered documents** (M02 numbering settings, projects and so on) use `nextSequence({ companyId, key: "<kind>:<year>" })` and `peekSequence` for previews, the same way as `lib/invoice-number.ts`.
  - The seed must call `ensureSequenceAtLeast` for any seeded numbers.
- **New private files:**
  - Keys from `buildCompanyStorageKey` with an area in `lib/storage/limits.ts`. Add a new area there.
  - Downloads through `authorizeFileDownload`.
  - Any key sent by the browser must be checked with the belongs-to-company helper.
- **Seed extensions:** extend `scripts/seed-test.ts` (never rewrite), add assertions to `tests/integration/seed.test.ts`, and update `tests/.seed-ids.json` consumers.
- **Test infrastructure notes:**
  - Integration tests call real handlers through `vi.mock("@/utils/middlewares/useMe")`.
  - Vitest v4.
  - `next build` type-checks `tests/**` and `scripts/**`, so run `npx tsc --noEmit` before Playwright.
- **Branching:** M02 branches from `milestone/m01-tenant-foundation` (tag m01-done), because M00 and M01 are not merged into `main` yet.

## 10. Next
M02: `docs/milestones/M02-custom-fields-numbering-workflows.md` (branch `milestone/m02-fields-numbering-workflows`).
