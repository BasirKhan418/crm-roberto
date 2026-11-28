# M00: Test Harness & Regression Baseline

| | |
|---|---|
| Client day | Day 1 (first hours, before any feature work) |
| Addendum | Quality commitments: "automatic security tests run before every update", "no regressions" |
| Depends on | nothing |
| Effort | ~3–4 h |
| Branch | `milestone/m00-test-harness` |

## 1. Goal

Build the safety net **before** touching anything: a test stack that can prove existing features still work (regression baseline), that every API route is classified and tenant-isolated (security suite skeleton), and that can measure latency. No product behaviour changes in this milestone.

## 2. Read before coding

- `docs/milestones/00-GROUND-RULES.md`, `docs/milestones/01-TESTING-STRATEGY.md` (whole file)
- `package.json`, `tsconfig.json`, `next.config.ts`, `proxy.ts`, `.env.example`
- `db/connectDb.ts`, `lib/auth-session.ts`, `utils/middlewares/checkMe.ts`, `utils/middlewares/useMe.ts`
- `emails/connectEmailClient.ts` (single place the SMTP transport is created)
- `utils/s3/s3Client.ts`, `app/api/upload/route.ts`, `app/api/expenses/upload-presign/route.ts`, `app/api/tickets/upload-presign/route.ts`
- `workers/expense-draft-ocr-worker.ts` (the OpenAI call)
- `lib/stripe.ts`, `app/api/stripe/webhook/route.ts`
- `scripts/seed-admin.ts`, `db/repository/auth.ts`, `db/models/User.ts`, `db/models/Company.ts`, `db/models/Admin.ts`
- `docs/technical-handover.md`, `docs/api-reference.md` (to know the existing flows)

## 3. Backend / infrastructure steps

### B1: Install and configure the test runners

```
Implement M00/B1.
1. Install dev dependencies exactly: vitest @vitest/coverage-v8 vite-tsconfig-paths mongodb-memory-server @playwright/test @axe-core/playwright autocannon @faker-js/faker. Then run `npx playwright install --with-deps chromium webkit`.
2. Create vitest.config.ts: environment "node", plugins [tsconfigPaths()], setupFiles ["tests/setup/vitest.setup.ts"], include tests/unit/**/*.test.ts and tests/integration/**/*.test.ts, testTimeout 30000, coverage provider v8 with include ["lib/**","db/**","utils/**","validators/**"].
3. Create tests/setup/mongo.ts exporting startMongo(), stopMongo(), clearDb() using MongoMemoryReplSet (1 member, storageEngine wiredTiger). startMongo sets process.env.MONGO_URI and calls the existing ConnectDb() so app code uses the same connection. Integration test files call these in beforeAll/afterAll/beforeEach.
4. Create tests/setup/vitest.setup.ts setting: JWT_SECRET="test-secret", EMAIL_TRANSPORT="memory", STORAGE_DRIVER="local", AI_MOCK="1", NODE_ENV="test".
5. Create playwright.config.ts with projects: "api" (testDir tests/api, no browser), "security" (tests/security), "desktop-chrome" (tests/e2e, Desktop Chrome 1440x900), "mobile-chrome" (tests/e2e, devices["Pixel 7"]), "mobile-safari" (tests/e2e, devices["iPhone 14"]), "a11y" (tests/a11y, Desktop Chrome). baseURL http://localhost:3100. globalSetup tests/setup/playwright-global-setup.ts (B4). webServer: command = process.env.PW_DEV ? "next dev -p 3100" : "next build && next start -p 3100", reuseExistingServer locally, timeout 240000, env from .env.test.local.
6. Add the npm scripts listed in 01-TESTING-STRATEGY.md §3 exactly.
7. Add to .gitignore: .env.test.local, test-results/, playwright-report/, tests/.seed-ids.json, tests/.auth/, .local-storage/, coverage/.
8. Add one trivial unit test tests/unit/sanity.test.ts (lib/quote-calculations computeQuoteLine on a known example) to prove the runner works.
Run: npm run test:unit. Paste the summary.
```

**Acceptance:** `npm run test:unit` passes; `npx playwright --version` works; `tsc --noEmit` passes.

### B2: Test-only service switches (no production behaviour change)

```
Implement M00/B2. Add env-driven switches that are OFF by default, so production behaviour is byte-for-byte unchanged.
1. Email: in emails/connectEmailClient.ts, when process.env.EMAIL_TRANSPORT === "memory", return a Nodemailer jsonTransport and push every sent message into an in-process outbox (lib/testing/outbox.ts exporting getOutbox(), clearOutbox()). Also expose GET /api/__test__/outbox and DELETE /api/__test__/outbox, which return 404 unless NODE_ENV==="test" or process.env.ENABLE_TEST_ROUTES==="1". Classify them as "public" test routes and make them hard-fail (404) in production builds.
2. Storage: create lib/storage/driver.ts with a StorageDriver interface { putObject, getObjectStream, deleteObject, presignPut, presignGet }. S3 implementation wraps the existing s3 client code. Local implementation (STORAGE_DRIVER="local") writes under .local-storage/<key> and serves presigned URLs via GET/PUT /api/__test__/storage/[...key] (same test-only guard). Do NOT refactor existing upload routes yet. Only add the driver; M01 migrates file routes to it.
3. AI: create lib/ai/openai.ts with one function callOpenAIJson({ system, user, schemaName, jsonSchema, model }) that uses the same fetch + response_format pattern as workers/expense-draft-ocr-worker.ts. When AI_MOCK==="1", it returns a fixture from tests/fixtures/ai/<schemaName>.json. Leave the existing worker untouched.
4. Stripe: create lib/testing/stripe-fixtures.ts with a helper signWebhookPayload(payload, secret) using stripe.webhooks.generateTestHeaderString.
5. Document the new env vars in .env.example with comments (EMAIL_TRANSPORT, STORAGE_DRIVER, AI_MOCK, ENABLE_TEST_ROUTES), all defaulting to production behaviour.
Unit tests: outbox captures a sent email when memory transport is on; test routes return 404 when NODE_ENV=production; local storage driver put/get/delete roundtrip.
Run: npm run test:unit && npx tsc --noEmit.
```

**Acceptance:** with no env vars set, the app behaves exactly as before; the `__test__` routes return 404 in production mode.

### B3: Factories, auth helper, deterministic seed

```
Implement M00/B3.
1. tests/setup/factories.ts: makeCompany(overrides), makeUser({ companyId, role, email? }), makeClient, makeSupplier, makeCatalogueItem, makeQuote(status), makeInvoice(status), makeExpense, makeTicket. They insert through Mongoose models with valid required fields (read each model). Passwords are hashed with argon2 exactly like db/repository/auth.ts.
2. tests/setup/auth.ts: cookieFor(user) → "token=<jwt>" using signAuthToken from lib/auth-session.ts; adminCookieFor(admin) using the admin login's real token mechanism (read app/api/admin/login/route.ts); accountantCookieFor(user) (read utils/middlewares/accountantSession.ts).
3. scripts/seed-test.ts implementing the seed contract in 01-TESTING-STRATEGY.md §5 exactly (companies Alpha/Beta/Gamma, one user per role, super admin, records per company). It refuses to run unless MONGO_URI points to localhost/127.0.0.1 or contains "memory". Writes tests/.seed-ids.json.
4. tests/setup/playwright-global-setup.ts: starts MongoMemoryReplSet (kept alive for the run), writes MONGO_URI + test env to .env.test.local, runs the seed, logs in each role through the real POST /api/login and saves storageState to tests/.auth/<company>-<role>.json (plus admin.json and accountant-<company>.json). Global teardown stops Mongo.
Integration test: tests/integration/seed.test.ts runs the seed twice and asserts counts are stable (idempotent) and every user can be found by email.
Run: npm run test:int.
```

### B4: Route manifest & classification (security suite skeleton)

```
Implement M00/B4.
1. tests/security/route-manifest.ts: glob app/api/**/route.ts, derive the URL pattern (strip route groups like (auth), keep [param] segments), read exported HTTP method names by importing the module or by regex on "export async function (GET|POST|PUT|PATCH|DELETE)". Export ROUTES: { file, url, methods }[].
2. tests/security/route-classification.ts: export a map url → "company" | "admin" | "accountant" | "public-token" | "public" | "cron" | "webhook" | "test-only". Classify EVERY existing route by reading it (sign/pay/share routes are public-token, stripe/webhook is webhook, cron is cron, accountant/* is accountant, admin/* is admin, auth routes are public).
3. tests/unit/security/route-classification.test.ts: fails if any route in ROUTES is missing from the classification, or if a classified url no longer exists. The failure message lists the unclassified routes.
4. tests/unit/security/no-findbyid.test.ts: scans app/api/** and db/repository/** for findById(, findByIdAndUpdate(, findByIdAndDelete( and compares against tests/security/findbyid-allowlist.json, which you generate NOW with the current occurrences (file + count). The test fails if a NEW occurrence appears. M01 shrinks this allow-list for tenant models.
5. tests/security/auth-baseline.spec.ts (Playwright "security" project): for every "company" route + method, a request without cookie returns 401 (or 400 for routes that validate first. Record such exceptions explicitly in the classification file with a reason). For every "admin" route, a normal CRM user cookie gets 401/403. For every "accountant" route, a CRM cookie gets 401/403.
Run: npm run test:unit && npm run test:security.
```

### B5: Regression baseline E2E (existing features)

```
Implement M00/B5. Create tests/e2e/regression/*.spec.ts covering 01-TESTING-STRATEGY.md §4.7. Use storageState from tests/.auth. Add data-testid attributes to existing components ONLY where no stable selector exists (prefer getByRole/getByLabel; adding data-testid must not change behaviour or styling).
Flows:
- login.spec.ts: CRM login (administrator@alpha.test), wrong password error, logout; accountant portal login; admin login.
- clients.spec.ts: create client, appears in list, edit, search.
- quotes.spec.ts: create quote with 2 lines (one with discount), totals shown match computeQuoteTotals, send (email lands in outbox), open public sign link from outbox, sign, quote status becomes signed/accepted, convert to invoice.
- invoices.spec.ts: invoice list loads, open invoice, download PDF (response 200, content-type application/pdf, > 1 KB), public pay page renders (Stripe call mocked/not executed).
- expenses.spec.ts: create expense, appears in list.
- tickets.spec.ts: create ticket, post a message, unread badge updates for assignee.
- settings.spec.ts: role matrix page loads for admin; standard_user cannot open it (redirect or 403 page).
- admin.spec.ts: companies list shows Alpha, Beta, Gamma; Gamma shows suspended.
- i18n.spec.ts: switch to FR, dashboard heading changes, switch back.
Every test: fail on console errors and on network responses >= 500. Mobile projects: also assert no horizontal scroll on dashboard, clients, quotes, invoices.
Run: npm run test:e2e. All three browser projects must pass. If an existing bug makes a flow fail, DO NOT change the assertion: write it in docs/milestones/known-issues.md with steps, mark that single test test.fixme with a link to the entry, and tell me.
```

### B6: Latency harness + baseline numbers

```
Implement M00/B6.
1. tests/perf/seed-perf.ts: seeds Company "Perf" with 10k clients, 5k quotes (20 lines each), 2k invoices, 1k expenses, 500 tickets, using insertMany in batches of 1000. Refuses non-local MONGO_URI.
2. tests/perf/budgets.json: initial entries for existing hot routes: GET /api/clients?page=1&limit=20, GET /api/quotes?page=1&limit=20, GET /api/invoices?page=1&limit=20, GET /api/expenses?page=1&limit=20, GET /api/tickets?page=1&limit=20, GET /api/dashboard/stats, GET /api/dashboard/financial. Use the budgets from 01-TESTING-STRATEGY.md §7.
3. tests/perf/run-latency.ts: boots nothing itself (expects app on :3100 with perf DB), logs in as perf admin, runs autocannon (20 connections, 15 s) per budget entry with the auth cookie, prints a table route | p50 | p95 | p99 | budget | PASS/FAIL, writes tests/perf/results-<date>.json, and exits 1 on any FAIL. Flag --report-only to never exit 1 (used for the M00 baseline).
4. Run it once with --report-only and save the results as tests/perf/baseline-m00.json. Existing routes that exceed budgets are recorded in docs/milestones/known-issues.md (not fixed in M00).
```

### B7: CI workflow (optional but recommended)

```
Implement M00/B7. Create .github/workflows/ci.yml: on pull_request and push to main. Jobs: lint+typecheck+build; unit+integration (coverage artifact); playwright api+security+e2e+a11y (upload playwright-report on failure). Use Node 20, cache npm and Playwright browsers. No secrets required (all external services mocked). Perf is NOT run in CI (too noisy); it is run locally at each milestone gate.
```

## 4. Frontend steps

None, apart from adding `data-testid` attributes where needed (B5).

## 5. Tests summary (what must exist at the end of M00)

- `tests/unit/sanity.test.ts`, `tests/unit/security/route-classification.test.ts`, `tests/unit/security/no-findbyid.test.ts`, outbox/storage unit tests.
- `tests/integration/seed.test.ts`.
- `tests/security/auth-baseline.spec.ts`.
- `tests/e2e/regression/*.spec.ts` (9 files) green on 3 browser projects.
- `tests/perf/baseline-m00.json` recorded.

## 6. Manual QA checklist

- [ ] `npm run dev` still works with your normal `.env.local` (no test env vars set): log in, open quotes, send a quote email to yourself (real SMTP), and it arrives.
- [ ] Upload an expense attachment in dev → still goes to S3 (check bucket).
- [ ] `/api/__test__/outbox` returns 404 in `npm run build && npm run start` without `ENABLE_TEST_ROUTES`.
- [ ] Playwright HTML report opens (`npx playwright show-report`) and shows the 3 browser projects.

## 7. Pitfalls

- Don't point Playwright or Vitest at `.env.local`. Tests must use the in-memory DB only.
- `next dev` compiles routes lazily; first-hit latency is not representative. Perf runs use `next start`.
- WebKit on Linux CI needs `--with-deps`.
- Argon2 is a native module: make sure Vitest runs in the `node` environment (not jsdom).
- Don't "fix" existing app bugs here. Record them in `known-issues.md`.

## 8. Gate

```bash
npm run lint && npx tsc --noEmit && npm run build && npm run test:unit && npm run test:int && npm run test:security && npm run test:e2e
```
Tag `m00-done`.
