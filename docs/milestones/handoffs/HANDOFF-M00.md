# Handoff: M00 Test Harness & Regression Baseline

- Date: 2026-11-29   Branch: milestone/m00-test-harness   Tag: m00-done
- Last commit before handoff: b2202a0 M00: gate green, progress updated

## 1. Status
Done with accepted exceptions. All steps B1–B7 implemented and committed; the M00 gate (`lint && tsc && build && test:unit && test:int && test:security && test:e2e`) exits 0. Three pre-existing app issues were found and logged (KI-001..003), not fixed, per the M00 rules. The human has not yet reported the manual QA checklist (§8). No product behaviour was changed; the only app-code edits are `data-testid` attributes and an env-gated memory email transport.

## 2. Steps
| Step | Status | Commit | Notes |
|---|---|---|---|
| B1 | ✅ | 447397b | vitest 4 (not 5: needs @types/node ≥ 22) |
| B2 | ✅ | b2b15b5 | test routes live in `app/api/%5F%5Ftest__/` (Next treats `_` folders as private) |
| B3 | ✅ | fb4f972 | seed is idempotent by deterministic `_id` upserts, never deletes |
| B4 | ✅ | ac7e3ea | 155 routes classified; 10 reasoned auth-baseline exceptions |
| B5 | ✅ | 6461be8 | 9 specs × 3 browsers; 1 `test.fixme` (KI-003) |
| B6 | ✅ | b3cc9ce | baseline 6/7 within budget (KI-002) |
| B7 | ✅ | 52e808c | CI file validated (parses); never executed on GitHub |
| Gate | ✅ | b2202a0 | see §4 |

## 3. What now exists (exact paths)
- Models: none added.
- Repositories / lib:
  - `lib/testing/outbox.ts` – `pushOutboxMessage`, `getOutbox`, `clearOutbox` (globalThis store, max 500).
  - `lib/testing/test-routes.ts` – `areTestRoutesEnabled(env)`, `testRouteNotFound()`.
  - `lib/testing/stripe-fixtures.ts` – `signWebhookPayload(payload, secret, timestamp?)`.
  - `lib/storage/driver.ts` – `StorageDriver` {putObject, getObjectStream, deleteObject, presignPut, presignGet}; `createS3StorageDriver`, `createLocalStorageDriver`, `getStorageDriver`, `signLocalStorageUrl`, `verifyLocalStorageSignature`, `DEFAULT_PRESIGN_EXPIRES_SECONDS` (300). Existing upload routes NOT migrated (M01 does that).
  - `lib/ai/openai.ts` – `callOpenAIJson({ system, user, schemaName, jsonSchema, model? })`; `AI_MOCK=1` → `tests/fixtures/ai/<schemaName>.json`. Existing OCR worker untouched.
  - `emails/connectEmailClient.ts` – `EMAIL_TRANSPORT=memory` returns a jsonTransport that records into the outbox; production path unchanged.
- API routes (class `test-only`, 404 unless `NODE_ENV=test` or `ENABLE_TEST_ROUTES=1`):
  - `GET|DELETE /api/__test__/outbox`
  - `GET|PUT /api/__test__/storage/[...key]` (also requires `STORAGE_DRIVER=local`; HMAC-signed, expiring URLs)
- Pages / components: `data-testid` added (no behaviour change): `quote-line-name|qty|unit-price|discount-pct|vat` (`components/quotes/LineItemRow.tsx`), `expense-amount-incl-vat` (`components/expenses/expense-form-dialog.tsx`), `ticket-create-title` (`components/tickets/create-ticket-dialog.tsx`).
- Test infrastructure:
  - `vitest.config.ts`, `playwright.config.ts` (projects api, security, desktop-chrome, mobile-chrome, mobile-safari, a11y).
  - `tests/setup/vitest.setup.ts`, `mongo.ts` (`startMongo/stopMongo/clearDb`), `factories.ts` (`makeCompany, setCompanyOwner, makeUser, makeAdmin, makeCompanyProfile, makeClient, makeSupplier, makeCatalogueItem, makeQuote, makeInvoice, makeExpense, makeTicket, seedObjectId, hashPassword, SEED_ROLES, ONBOARDING_GUIDE_PAGE_KEYS`), `auth.ts` (`tokenFor, cookieFor, accountantCookieFor, adminCookieFor`), `test-env.ts` (`buildTestServerEnv`), `test-server.ts` (Playwright webServer), `playwright-global-setup.ts`.
  - `tests/security/route-manifest.ts` (`ROUTES`, `fileToUrl`, `readExportedMethods`), `route-classification.ts` (`ROUTE_CLASSIFICATION`, `AUTH_BASELINE_EXCEPTIONS`, `exceptionFor`), `findbyid-scan.ts`, `findbyid-allowlist.json` (20 files / 33 calls), `auth-baseline.spec.ts`.
  - `tests/e2e/fixtures.ts` (auto fixture failing on console errors and ≥500 responses; `expectToast`, `expectNoHorizontalScroll`, `readOutbox`, `seedIds`, `authFile`, `isBrowserNoise`), `tests/e2e/regression/{login,clients,quotes,invoices,expenses,tickets,settings,admin,i18n}.spec.ts`.
  - `tests/perf/{seed-perf.ts, budgets.json, run-latency.ts, autocannon.d.ts, baseline-m00.json}`.
- Scripts: `scripts/seed-test.ts` (`runSeed`, `assertSafeSeedUri`, `ALPHA_PAY_TOKEN`); `npm run seed:test` with a local `MONGO_URI`. Writes `tests/.seed-ids.json`.
- How to run perf: terminal 1 `PERF_SEED=1 npx tsx tests/setup/test-server.ts`; terminal 2 `npm run test:perf` (`-- --report-only` never fails).
- CI: `.github/workflows/ci.yml` (3 jobs, Node 20, no secrets).
- Env vars added (in `.env.example`, all unset by default): `EMAIL_TRANSPORT`, `STORAGE_DRIVER`, `AI_MOCK`, `ENABLE_TEST_ROUTES`. Also read (test only): `LOCAL_STORAGE_DIR`, `LOCAL_STORAGE_BASE_URL`, `LOCAL_STORAGE_SECRET`, `PERF_SEED`, `PW_DEV`, `PERF_BASE_URL`.
- npm packages added (dev): vitest@^4.1.12, @vitest/coverage-v8@^4.1.12, vite-tsconfig-paths@^6.1.1, mongodb-memory-server@^11.4.0, @playwright/test@^1.65.1, @axe-core/playwright@^4.14.1, autocannon@^9.0.0, @faker-js/faker@^10.6.0.
- i18n namespaces added: none (no user-facing strings added).

## 4. Tests
- Added: `tests/unit/sanity.test.ts`, `tests/unit/testing/{outbox,test-routes,ai-and-stripe}.test.ts`, `tests/unit/storage/local-driver.test.ts`, `tests/unit/security/{route-classification,no-findbyid}.test.ts`, `tests/integration/seed.test.ts`, `tests/security/auth-baseline.spec.ts`, `tests/e2e/regression/*.spec.ts` (9).
- Gate output (2026-11-29): lint ok · tsc ok · build ok (130 static pages) · unit **41 passed** (7 files) · int **6 passed** · security **188 passed** · e2e **50 passed, 4 skipped** (3× `fixme` KI-003, 1 mobile-only check skipped on desktop), green on two consecutive runs before the gate · `/api/__test__/outbox` and `/storage` → 404 on `next start` without `ENABLE_TEST_ROUTES`.
- Perf baseline (`tests/perf/baseline-m00.json`, report-only): clients p95 140 ms, quotes 108, invoices 144, expenses 99, tickets 125, dashboard/stats 241 (all PASS); dashboard/financial p95 **761 / p99 1011** (FAIL, KI-002).
- api / a11y projects: no tests yet (M00 adds none; CI uses `--pass-with-no-tests`).

## 5. Deviations from the plan
- vitest v4 instead of latest (v5 peer-requires @types/node ≥ 22).
- Playwright webServer → `tests/setup/test-server.ts` wrapper (Playwright runs webServer before globalSetup). Global teardown is the wrapper stopping Mongo when Playwright kills it.
- Test route folder is `app/api/%5F%5Ftest__` (URL stays `/api/__test__/…`).
- Seed: Alpha does not have `construction` (key does not exist yet). Additions not in the contract: Alpha `advancedRoles: true` (role-matrix page needs it), all users have the onboarding tour marked seen, Alpha's issued invoice has `paymentToken = ALPHA_PAY_TOKEN`, default expense categories created via `ensureDefaultExpenseCategories`, a `CompanyProfile` per company, Gamma has only an administrator.
- Route classes: `company-self` used now for `/api/me`, `/api/me/events`, `/api/change-password`, `/api/logout`, `/api/onboarding/guide`. Auth-baseline exceptions (with reasons) for 4 file-download routes and 3 Stripe Connect routes (307 to login) and 3 logout routes (200).
- `/api/stripe/deposit` classified `public` (unauthenticated 501 stub).
- E2E ignores WebKit's messages for fetches cancelled by navigation ("… due to access control checks", "TypeError: Load failed") and browser logs for expected 4xx; 5xx responses are always failures.

## 6. Plan files updated
- `docs/milestones/01-TESTING-STRATEGY.md` §3: "As built in M00" note (test-server wrapper, vitest v4).
- `docs/milestones/M01-secure-multi-company-foundation.md` §2: KI-001 note (fix the Payment index in M01, then remove the tolerance in `factories.ts`).

## 7. Known issues & tech debt
- KI-001 – Payment `invoiceId` index declared twice → later Payment indexes may be missing on fresh DBs – known-issues.md (fix in M01).
- KI-002 – `GET /api/dashboard/financial` over latency budget (p95 761 ms) – known-issues.md.
- KI-003 – Expense VAT-inclusive amount drifts by 1 cent for some values (555.44 → 555.45) – known-issues.md; E2E `test.fixme`. Needs a client decision.
- Tech debt: CI workflow not yet run on GitHub; `findbyid-allowlist.json` has 33 calls to shrink in M01.

## 8. Manual QA result
Not yet reported by the human (asked on 2026-11-29). Items: (1) `npm run dev` + real quote email arrives; (2) expense attachment upload goes to S3; (3) `/api/__test__/outbox` 404 on `build && start` (agent-verified on port 3200: 404 for outbox and storage); (4) `npx playwright show-report` shows the 3 browser projects.

## 9. What the next session must know
- `lib/company-route-access.ts` `authorizeCompanyRoute({ moduleKey, action })` ALREADY exists and is used by 21 routes (returns `companyUserIds`, `scope(field)`); M01/B4 extends it without breaking callers.
- Every new route must be added to `tests/security/route-classification.ts` or `npm run test:unit` fails. Removing findById calls requires shrinking `tests/security/findbyid-allowlist.json` (the test also fails when the list is larger than reality).
- Seed changes go in `scripts/seed-test.ts` via `tests/setup/factories.ts` (deterministic ids from `seedObjectId(label)`); keep `tests/integration/seed.test.ts` counts in sync (extend, never rewrite).
- `next build` type-checks `tests/**` too: a type error in any test file breaks the Playwright web server.
- Legacy records (clients, quotes, invoices…) are seeded under the company OWNER (`user`/`userId` = administrator); after M01 adds `companyId`, update the factories to set it.
- Seeded users: `<role>@alpha.test` / `<role>@beta.test`, password `Test1234!`; super admin `admin@roby.test` / `Admin1234!`. Beta's administrator/manager/read_only are reserved for the i18n spec (it changes their saved locale).
- The UI shows invoice numbers as `INV-…` while they are stored as `FAC-…`; header + page both render an `<h1>` (scope heading selectors to `main` or use `exact`).
- npm 11 blocks install scripts by default (sharp/tesseract/unrs-resolver check scripts were skipped; argon2 works).

## 10. Next
M01 – `docs/milestones/M01-secure-multi-company-foundation.md` (branch `milestone/m01-tenant-foundation`).
