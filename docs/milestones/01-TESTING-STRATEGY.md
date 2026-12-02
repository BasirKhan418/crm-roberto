# 01: Testing Strategy & Quality Gates

The repo has **no automated tests today**. M00 installs the harness described here. From then on, every milestone adds tests in **every layer below** for what it builds. A milestone with missing layers is not done.

---

## 1. Tooling (installed in M00, exact packages)

| Purpose | Package(s) |
|---|---|
| Unit + integration runner | `vitest`, `@vitest/coverage-v8`, `vite-tsconfig-paths` |
| In-memory MongoDB (replica set, for transactions) | `mongodb-memory-server` |
| API, E2E, mobile, visual | `@playwright/test` |
| Accessibility | `@axe-core/playwright` |
| Load / latency | `autocannon` |
| Test data | `@faker-js/faker` |
| Stripe webhook signing in tests (M11) | `stripe` (already installed): `stripe.webhooks.generateTestHeaderString` |

## 2. Folder layout

```
tests/
  setup/
    vitest.setup.ts          # env vars for tests, fake timers helpers
    mongo.ts                 # start/stop MongoMemoryReplSet, connect mongoose, clear DB between tests
    factories.ts             # makeCompany(), makeUser(role), makeClient(), makeQuote()… (faker based)
    auth.ts                  # signTestToken(user) → cookie string (uses lib/auth-session.ts signAuthToken)
  unit/<area>/*.test.ts      # pure functions (no DB)
  integration/<area>/*.test.ts  # repositories, services, migrations (real Mongo in memory)
  api/<area>/*.spec.ts       # Playwright request tests against a running app
  security/
    route-manifest.ts        # auto-discovers every app/api/**/route.ts and its exported methods
    tenant-isolation.spec.ts # generic cross-company attack matrix
    authz-matrix.spec.ts     # role × module × action expectations
    files.spec.ts            # file/S3 access checks
  e2e/<area>/*.spec.ts       # browser flows (desktop + mobile projects)
  a11y/*.spec.ts             # axe scans of key pages
  perf/
    seed-perf.ts             # large dataset (10k clients, 5k quotes, 2k invoices, 300 projects, 20k work items)
    budgets.json             # route → p95 budget ms
    run-latency.ts           # autocannon per route, compares against budgets.json, exits 1 on breach
  fixtures/
    tenders/                 # public BOQ samples (PDF, XLSX, DOCX, scans, photos) + expected JSON
    images/                  # test photos (jpg, heic)
playwright.config.ts
vitest.config.ts
scripts/seed-test.ts         # deterministic seed for E2E/API (2 companies × all roles)
```

## 3. npm scripts (added in M00)

```json
"test": "npm run test:unit && npm run test:int",
"test:unit": "vitest run tests/unit",
"test:int": "vitest run tests/integration",
"test:api": "playwright test --project=api",
"test:security": "playwright test --project=security",
"test:e2e": "playwright test --project=desktop-chrome --project=mobile-chrome --project=mobile-safari",
"test:a11y": "playwright test --project=a11y",
"test:perf": "tsx tests/perf/run-latency.ts",
"test:all": "npm run lint && tsc --noEmit && npm run test && npm run test:api && npm run test:security && npm run test:e2e && npm run test:a11y",
"seed:test": "tsx scripts/seed-test.ts"
```

Playwright `webServer` (port `TEST_PORT`, default 3100, so parallel git worktrees can each run one; M05-D36): starts a dedicated in-memory Mongo (global setup writes `MONGO_URI` to `.env.test.local`), runs `npm run seed:test`, then `next build && next start -p 3100` (CI) or `next dev -p 3100` (local, `PW_DEV=1`).

> **As built in M00:** Playwright starts `webServer` *before* `globalSetup`, so the web server command is `npx tsx tests/setup/test-server.ts`, which starts the in-memory MongoDB, writes `.env.test.local`, runs the seed in-process (plus `tests/perf/seed-perf.ts` when `PERF_SEED=1`) and then starts Next with the full test env from `tests/setup/test-env.ts` (every variable explicitly overridden so nothing from `.env.local` leaks in). `globalSetup` only verifies the server is the test server and logs each role in. Vitest is pinned to v4 (v5 requires `@types/node` ≥ 22; the project uses 20). Tests **never** touch a real database. External services are mocked: SMTP → capture to an in-memory/outbox collection (`EMAIL_TRANSPORT=memory`); S3 → local filesystem adapter when `STORAGE_DRIVER=local`; OpenAI → fixture responder when `AI_MOCK=1`; Stripe → `stripe-mock`-style fixtures + signed webhooks. M00 adds these switches behind env vars **without changing production behaviour**.

## 4. Test layers & what each milestone must add

### 4.1 Unit (Vitest, no DB) – target ≥ 90% line coverage on new `lib/**` code, **100% branch coverage on money/quantity/progress/numbering logic**
Pure functions: calculations, rounding, number formatting, state-machine transition guards, permission defaults, entitlement resolution, template merging, BOQ parsers (row classification, numbering hierarchy), date/planning maths.
Pattern: table-driven tests (`it.each`) with edge cases: 0, negative, decimals (0.005 rounding), very large, empty, unicode/French accents, null.

### 4.2 Integration (Vitest + MongoMemoryReplSet)
Repositories and services against a real Mongo: CRUD, filters, pagination, indexes used, **companyId always applied**, soft delete, audit entries written, migrations (dry run → apply → verify → rollback), concurrency (e.g. 50 parallel invoice number allocations produce 50 unique continuous numbers).
Index assertion helper: `expectIndexUsed(model, filter, sort)` runs `.explain("executionStats")` and fails on `COLLSCAN` for hot queries.

### 4.3 API contract (Playwright `request`)
For **every new route and method**:
- 401 without cookie.
- 403 with a role lacking permission (use the role matrix defaults table in 00-GROUND-RULES §4.1).
- 403 when the company feature is disabled.
- 400 on invalid body (assert `buildValidationError` shape and the offending field path).
- 404 for a non-existent id and for **another company's id**.
- 200/201 happy path: assert full response shape (use a Zod schema of the response in the test).
- Money fields absent when `projectFinancials` is not granted (where relevant).
- Pagination: `limit` cap 100, `page` beyond end returns empty `items`.

### 4.4 Security suite (runs on every milestone, grows automatically)
1. **Route auto-discovery:** `route-manifest.ts` globs `app/api/**/route.ts`, imports the exported HTTP methods and builds the list. A test **fails if a route is not classified** in `tests/security/route-classification.ts` as one of: `company` (must use `authorizeCompanyRoute`), `company-self` (must use `authorizeSelfRoute`), `admin`, `accountant`, `public-token`, `public`, `cron`, `webhook`, `test-only`. This forces every new route to be consciously classified.
2. **Tenant isolation matrix:** seed Company A and Company B with one record of every resource. As each B role, call every `company` route with A's ids (path params, query params and body references like `clientId`, `projectId`). Expect **404/403 and no A data in the body** (search the response JSON for A's ids and names).
3. **Mass assignment:** POST/PATCH with `companyId`, `createdBy`, `_id`, `deletedAt`, `status` (where transitions are guarded) and totals in the body → server ignores or rejects them.
4. **Static check:** a unit test greps `db/repository/**` and `app/api/**` for `findById(` / `findByIdAndUpdate(` / `findByIdAndDelete(` on tenant models and fails if found (allow-list for non-tenant models such as `Admin`).
5. **Files:** cannot fetch another company's file id; presigned URL expiry ≤ 300s; S3 key prefix matches company; share links expire, can be revoked, and are rate limited.
6. **Public tokens:** tokens are ≥ 32 bytes random and stored hashed (SHA-256); wrong or expired → 404; a used one-time token can't be reused.
7. **Auth:** suspended company → 403 on every company route; revoked user → 401; accountant cookie rejected on CRM routes; CRM cookie rejected on `/api/admin/*`.
8. **Injection:** search params with Mongo operators (`{"$gt":""}`, `$where`) are rejected by Zod; regex search inputs are escaped.

### 4.5 UI / E2E (Playwright, browser)
Projects: `desktop-chrome` (1440×900), `mobile-chrome` (Pixel 7), `mobile-safari` (iPhone 14, WebKit).
Per milestone: the **critical user journeys** listed in the milestone's T-steps, end to end through the UI, logged in via `storageState` per role (generated in global setup from the seed).
Each journey asserts: visible result, persisted result (reload), toast, no console errors (`page.on("console")` fails test on `error`), no failed network requests (≥ 500), and no horizontal scroll on mobile (`document.documentElement.scrollWidth <= window.innerWidth`).
Visual: `expect(page).toHaveScreenshot()` for key pages at desktop and mobile, with `maxDiffPixelRatio: 0.01` and masks for dates/random data.

### 4.6 Accessibility
`@axe-core/playwright` on every new page (desktop + mobile). **0 `serious` or `critical` violations.** Keyboard test for main forms: tab order reaches submit, Enter submits, Escape closes dialogs.

### 4.7 Regression baseline (from M00, never removed)
Smoke flows of existing features that must keep working after every milestone: login (CRM, accountant portal, admin), create client, create quote, send & sign quote by token, convert quote to invoice, invoice PDF download, public payment page loads (Stripe mocked), expense create, ticket create + message, role matrix page, admin companies list, language switch EN/FR.

### 4.8 Manual QA
Each milestone ends with a human checklist (in the milestone file). The person running it ticks every line and pastes the result into the milestone status row.

## 5. Seed data contract (`scripts/seed-test.ts`)

Deterministic (fixed faker seed `20261130`). Creates:
- **Company A "Alpha Bâtiment"** (feature `construction` on) and **Company B "Beta Services"** (construction off), both `active`; plus **Company C "Gamma"** `suspended`.
- In A and B: one user per role `administrator, manager, standard_user, secretary, technician, read_only, external_accountant`, emails `<role>@alpha.test` / `<role>@beta.test`, password `Test1234!` (argon2 hashed like real users).
- A super admin `admin@roby.test` / `Admin1234!`.
- Per company: 5 clients, 3 suppliers, 10 catalogue items, 4 quotes (draft, sent, accepted, refused), 3 invoices (issued, partially paid, paid), 2 expenses, 2 tickets.
- From later milestones the seed is **extended** (never rewritten): projects, work items, tender docs, materials, etc. Each milestone's T-steps say what to add.
- Exports `SEED_IDS` (JSON written to `tests/.seed-ids.json`) so tests reference ids without querying.

### Test-only overrides
Some routes accept deterministic overrides **only on test servers: `NODE_ENV=test` or `ENABLE_TEST_ROUTES=1`** (the Playwright server is a production build with `ENABLE_TEST_ROUTES=1`; M05-D39, `lib/testing/test-routes.ts` `testOverrideEnv`), ignored otherwise, with a unit test proving that: `asOf=<ISO date>` query param (freeze "today" for dashboards/planning) and `x-no-cache: 1` header (bypass Redis caches). Never add other back doors.

## 6. Test-writing rules for agents

- Tests are written **in the same step** as the code, not "later".
- One behaviour per `it`. Names read as specs: `it("returns 404 when the project belongs to another company")`.
- No sleeps: use Playwright auto-waiting and `expect.poll`. Vitest fake timers for time logic.
- No shared mutable state between tests: integration tests reset collections in `beforeEach`; E2E tests create their own records or use dedicated seed records.
- Never weaken an assertion to make a test pass. If behaviour is intentionally changed, the step must say so.
- Flaky = failing. Fix root cause; `test.retry` is allowed only in CI with max 1 retry and the flake must be reported.

## 7. Latency & performance budgets

Measured with `tests/perf/run-latency.ts` on the perf seed (`seed-perf.ts`) against `next start` locally, 20 connections, 15 s per route, warm cache.

| Route class | p95 budget | p99 budget |
|---|---|---|
| Simple GET by id | 150 ms | 300 ms |
| List with filters + pagination (limit 20) | 300 ms | 600 ms |
| Create/update | 300 ms | 600 ms |
| Planning view (month, 300 projects) | 600 ms | 1000 ms |
| Construction dashboard (300 projects, 20k work items) | 800 ms | 1500 ms |
| Tender extraction **job enqueue** (API) | 300 ms | 600 ms |
| Tender extraction **processing** (worker, 300-line native PDF/XLSX) | 20 s | 40 s |
| Tender extraction **processing** (scanned 10-page PDF, OCR) | 120 s | 180 s |
| PDF generation (quote/invoice/completion ≤ 200 lines) | 2 s | 4 s |
| Push/email reminder fan-out (500 recipients) | 30 s total | – |

Frontend: on mobile emulation (Pixel 7, "Fast 3G" throttling disabled, 4× CPU slowdown) key pages must reach **LCP < 2.5 s** and **CLS < 0.1**, measured in Playwright with the `web-vitals` attribution snippet. JS for a new page route should stay **< 250 kB gzipped** (check `next build` output).

Every new hot query must pass `expectIndexUsed` (no COLLSCAN).

## 8. Milestone gate (copy into the terminal)

```bash
npm run lint && npx tsc --noEmit && npm run build \
 && npm run test:unit && npm run test:int \
 && npm run test:api && npm run test:security \
 && npm run test:e2e && npm run test:a11y \
 && npm run test:perf
```

All green → tag the milestone. Paste the final summary lines into README §5.
