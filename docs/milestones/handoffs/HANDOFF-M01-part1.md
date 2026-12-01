# Handoff: M01 Secure Multi-Company Foundation (part 1)

- Date: 2026-11-29   Branch: milestone/m01-tenant-foundation (created from tag m00-done)   Tag: none (mid-milestone)
- Last step commit: 93096dc M01/B4: shared authorizer with company context, feature gate, single company load; authorizeSelfRoute

## 1. Status
Partial (part 1). B1–B4 are done, committed and green. B5, B6, B7, F1 and T1–T5, then the gate and the handoff, remain.
The handoff happened at a clean step boundary before B5. B5 touches about 60 files, so it gets a fresh context.

## 2. Steps
| Step | Status | Commit | Notes |
|---|---|---|---|
| B1 | ✅ | a4054a2 | lib/money.ts, Counter model + repository |
| B2 | ✅ | 1ab46b2 | companyId on 17 legacy models + indexes; write path; KI-001 fixed |
| B3 | ✅ | cefb6f2 | backfill migration + rollback |
| B4 | ✅ | 93096dc | authorizeCompanyRoute extended; authorizeSelfRoute added |
| B5 | ⬜ | | **next** |
| B6, B7, F1, T1–T5 | ⬜ | | |

## 3. What now exists (exact paths)
- **Models**
  - `db/models/Counter.ts`: `{companyId (required, index), key, seq}`, unique `unique_company_counter_key {companyId, key}`.
  - `companyId: {ObjectId, ref Company, default null, index}` was added to Client, Supplier, Catelogue (model "Catalogue"), Note, Quote, QuoteSequence, QuoteSignature, Invoice, Payment, ReminderLog, ReminderSettings, CompanyProfile, StripeConnect, Interaction, ClientAttachment, Activity (model "ActivityLog") and Notification.
  - New indexes:
    - Invoice: `unique_company_invoice_number` (partial on `companyId` being an ObjectId), `{companyId, status, createdAt}`, `{companyId, createdAt}`.
    - Quote: `unique_company_quote_number` (partial), `{companyId, status, createdAt}`, `{companyId, createdAt}`.
    - Client, Supplier, Catalogue, Note, Payment, Interaction, ClientAttachment, ActivityLog: `{companyId: 1, createdAt: -1}`.
  - Old per-user indexes are kept; M10 drops them.
  - Model versions bumped: Payment 4, Invoice 5, Quote 5, ReminderSettings 3.
  - `db/models/plugins/company-id-from-owner.ts`, `companyIdFromOwnerPlugin(schema, { ownerField })`, is applied to all 17 legacy schemas. On pre-validate of NEW docs only, it sets `companyId` from the owner user's `companyId` when the field is empty. It never overwrites an existing value and does not run for upserts.
- **Repositories / lib**
  - `lib/money.ts`: `roundMoney`, `roundQty`, `sumMoney`, `percentOf` (half away from zero, EPSILON, no -0).
  - `db/repository/counter.ts`: `nextSequence({companyId, key})`, `peekSequence`, `ensureSequenceAtLeast` (`$max`).
  - `lib/tenant.ts`: `TenantContextError`, `toObjectId`, `requireCompanyObjectId`, `isTenantContextError`. **`companyScopeFilter` is NOT added yet (B5.1).**
  - `db/repository/company-owner.ts`: `resolveRecordCompanyId({companyId?, userId?})` uses `User.findOne`, not `findById`.
  - Repository create functions gained an optional trailing `companyId` param: `createClient`, `createSupplier`, `createCatalogueItem`, `createNote` (4th), `createInteraction` (5th), `createAttachment` (5th), `createActivityLog` (3rd, otherwise resolved from the user), `createQuote` (4th), `duplicateQuoteById` (4th).
  - `lib/role-matrix.ts`: `getEffectiveModulePermissions` and `requireModulePermission` accept an optional `featureFlags`, which skips the second company load.
  - `lib/company-route-access.ts`:
    - `authorizeCompanyRoute({moduleKey, action, feature?})` runs 401 → 400 "Company context missing" → 404 "Company not found" → 403 "Company suspended" → 403 "Feature disabled" → 403 "Forbidden".
    - It returns `{success, user, companyId, companyObjectId, company: {id, name, status, featureFlags}, permissions, companyUserIds (deprecated), scope (deprecated)}`.
    - The company is loaded through React `cache()`.
    - `authorizeSelfRoute()` does the same company checks without a module permission and returns `{success, user, companyId, companyObjectId, company}`.
- **API routes:** none added yet.
- **Scripts / migrations:** `scripts/migrations/20261130-backfill-company-id.ts`, exporting `runBackfillCompanyId`, `isProductionUri`, `LEGACY_COLLECTIONS` and `dbHostOf`.
  - `npm run migrate:company-id` does a dry run.
  - `-- --apply --backup-path <existing path>` applies.
  - `-- --rollback <report.json>` undoes an apply.
  - Exit codes: 0 ok, 1 refused/error, 2 number conflicts.
  - Reports go to `exports/migrations/backfill-company-id-<ts>[-dry-run|-rollback].json` (git-ignored).
  - The rollback unsets exactly the reported ids and restores the counters' previous values.
- **Env vars added:** `PRODUCTION_DB_HOSTS` (comma list; when unset, every non-local host counts as production), documented in `.env.example`. `LEGACY_SCOPE_FALLBACK` is not added yet (B5).
- **npm packages added:** none. **i18n:** none so far.

## 4. Tests
- **Added:**
  - `tests/unit/money.test.ts` (36);
  - `tests/integration/counter.test.ts` (6), `tenant-write-path.test.ts` (12), `migrations/backfill-company-id.test.ts` (11), `company-route-access.test.ts` (11).
- **Changed infra:**
  - `tests/setup/mongo.ts`: replica-set `launchTimeout` raised to 60 s, because parallel integration files timed out at the 10 s default.
  - `tests/setup/factories.ts`: the KI-001 tolerance is removed. `companyId?` was added to `makeClient`, `makeSupplier`, `makeCatalogueItem`, `makeQuote`, `makeInvoice` (and its Payment) and `makeCompanyProfile`.
  - `scripts/seed-test.ts` passes `companyId` to all legacy records. Counts are unchanged.
- **Last results:**
  - unit **77 passed (8 files)**;
  - int **46 passed (5 files)**;
  - security **188 passed**;
  - e2e (after B2) **50 passed / 4 skipped**, the same as M00;
  - tsc ok, lint ok.

## 5. Deviations / decisions (the user said: decide, don't ask; no live users yet)
- **D1 (B6), downloads:** the `…/file` routes will answer with a **redirect to a 300-second presigned URL**, keeping the same URLs. Today they stream the bytes. A new route, `GET /api/clients/[id]/attachments/[attachmentId]/file` (class `company`), will be added because client attachments currently store a direct S3 URL. Logos stay public because PDFs and emails embed them.
- **D2:** `authorizeSelfRoute` was added now instead of in M05, with the contract from 00-GROUND-RULES §2. It will be used by activity, notifications and sidebar (still classified `company`), so a suspended company gets 403.
- **D3:** KI-002 (`dashboard/financial` latency) is accepted as a carried-over gate exception. M01 must not make it worse.
- **D4:** an owner-plugin safety net stamps `companyId` on any new legacy doc. Explicit stamping remains on the main paths.
- **D5:** money rounding is symmetric (half away from zero) for negatives.
- **D6:** migration production guard: `PRODUCTION_DB_HOSTS`, safe by default.

## 6. Plan files updated
- `docs/milestones/known-issues.md`: KI-001 marked fixed in M01/B2.

## 7. Known issues & tech debt
- **KI-002:** open (accepted for the gate).
- **KI-003:** open, waiting for a client decision.
- **New observation:** `exports/crm/*.json`, a database export, is **tracked in git** and predates M01. Decide whether to remove it from git history (it may contain real data).
- **Carry into B5:**
  - The seed must call `ensureSequenceAtLeast` for each company once numbering moves to `Counter`: invoice:2026 → 3, quote:2026 → 4. Otherwise the first new invoice collides with FAC-2026-001.
  - The old numbering code (`getNextInvoiceNumberForYear`, QuoteSequence) is still in use.

## 8. Manual QA result
Not run yet (end of milestone).

## 9. What the next session must know
- **Read `docs/milestones/handoffs/M01-legacy-access-inventory.md` first.** It is the complete list of B5 read paths, `findById` calls and numbering code.
- Every route that B5 touches should move to `authorizeCompanyRoute`; per-user feeds move to `authorizeSelfRoute`. B7 requires suspended Gamma → 403 on **every** company route, and `checkMe` does not check company status.
- `findbyid-allowlist.json` must shrink exactly as calls are removed. `tests/unit/security/no-findbyid.test.ts` fails both ways.
- Quotes are numbered DEV-YYYY-NNN and invoices FAC-YYYY-NNN (the UI shows `INV-`). Keep `/api/invoices/next-number` and `/api/quotes/next-number` as previews (`peekSequence + 1`).
- Legacy owner-keyed company records (CompanyProfile, StripeConnect, ReminderSettings) stay keyed by the company owner's user id (unique per user). Add `companyId` to their filters; don't re-key them.
- Integration tests mock `@/utils/middlewares/useMe` with `vi.mock` to call real route handlers (see `tests/integration/tenant-write-path.test.ts`).
- `next build` type-checks `tests/**` and `scripts/**`. Run `npx tsc --noEmit` before E2E or security runs.
- A manual testing guide must be produced at the end of the milestone, per the user's request: `docs/milestones/handoffs/TESTING-GUIDE-M01.md` with click-by-click steps and every login (`<role>@alpha.test` / `<role>@beta.test`, password `Test1234!`; super admin `admin@roby.test` / `Admin1234!`; accountant portal `external_accountant@alpha.test`).

## 10. Next
Continue M01 from **B5** (`docs/milestones/M01-secure-multi-company-foundation.md` §5 B5), then B6, B7, F1, T1–T5, gate, final handoff and tag `m01-done`.
