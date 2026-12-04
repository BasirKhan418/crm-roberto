# M10 security review (light OWASP checklist, by reading the code)

Release: `milestone/m10-release` (ROBY HUB v1.0.0 candidate). Reviewer: lead developer. Date: 5–6 Dec 2026.

**Method.** This review is done by reading the code and its automated guards. It is not a live pen test. Per the
M10 user decision (M10-D1), no E2E / a11y / perf / CI runs were done in M10. The manual pen-test checklist in M10 §7
still has to be run on staging/production by a person (see "Still to do on staging" at the end).

**Result.** 0 open high-severity items. 5 issues were found and fixed in M10 (F-1 to F-5). 2 low-severity items are
accepted and listed in `known-issues.md` (L-1, L-2).

## 1. Checklist

| # | Check | How it was verified | Result |
|---|---|---|---|
| 1 | **Auth on every API route** | `tests/unit/security/route-classification.test.ts` finds every `app/api/**/route.ts` and fails if one has no class. At M10 the classes are company 251, company-self 11, admin 24 (+ M10 exports), accountant 21, public-token 21, public 16, cron 6, webhook 2, test-only 3. `tests/security/tenant-isolation.spec.ts` + `auth-baseline.spec.ts` call every company route without a cookie (401) and with another company's ids (404). | ✅ |
| 2 | **No `companyId` from request input** | grep of `body/query/params.companyId` in `app/api` (except `/api/admin/*`, where crossing companies is allowed for the admin session): one hit, `app/api/expenses/email-ingest/route.ts`. That is a **webhook** protected by `EXPENSE_EMAIL_INGEST_SECRET`. The mail gateway names the company, and the route checks that the sender belongs to that company (`User.findOne({ _id, companyId })`). Company routes use `auth.companyId` (authorizeCompanyRoute / authorizeSelfRoute). | ✅ |
| 3 | **No `findById` on tenant data** | `tests/unit/security/no-findbyid.test.ts` + `tests/security/findbyid-allowlist.json` (only shrinks). Reduced in M10/B1 to non-tenant models only (see B1 report in HANDOFF-M10). | ✅ |
| 4 | **Public / public-token routes are rate limited** | Sign-in: CRM and accountant logins lock the account after 5 failures (`db/repository/auth.ts`); OTP verification allows at most 5 attempts (`utils/otp/verifyotp.ts`); forgot-password routes are rate limited. Public token routes (share, external chat, completion, amendment, ICS) use `lib/rate-limit.ts`. `/api/public/templates` is limited per IP. **Super Admin login had no protection → F-2.** | ✅ after F-2 |
| 5 | **Cron secret** | All 6 cron routes refuse a missing or wrong `CRON_SECRET` (401). The comparison was a plain `!==` → F-3 (constant-time). | ✅ after F-3 |
| 6 | **No secrets committed** | `git ls-files` → only `.env.example` (placeholders). `git grep` for `sk_live_`, `sk_test_`, `AKIA…`, private keys, `mongodb+srv://user:pass@` → none. `.env*`, `scripts/pilots/pilots.local.json` and exports are git-ignored. | ✅ |
| 7 | **Cookies** | `token`, `admin-token`, `accountant-token`: `httpOnly`, `sameSite: "strict"`, `secure` in production (`shouldUseSecureCookies`). Separate cookies per portal: CRM cookies are refused on `/api/admin/*` and `/api/accountant/*` (security specs). | ✅ |
| 8 | **Security headers (A05)** | `next.config.ts` only set headers for `/sw.js` → F-1. | ✅ after F-1 |
| 9 | **Test-only routes (A05)** | `/api/__test__/*` answer 404 unless `areTestRoutesEnabled()` (`NODE_ENV=test` or `ENABLE_TEST_ROUTES=1`). The runbook says `ENABLE_TEST_ROUTES` must never be set in production. The test-only `asOf` / `x-no-cache` overrides follow the same switch (M08-D5). | ✅ |
| 10 | **Error responses (A05)** | New routes log errors on the server and return `{ success: false, message }` with an i18n key. grep for `message: String(error)` / `error.message` in `app/api` → only typed domain errors (e.g. `DashboardError.messageKey`). | ✅ |
| 11 | **Injection (A03)** | Every route validates with Zod (`.strict()` where it writes). Mongo filters are built on the server (no `$`-operators from input). **Several list searches passed the user's text to `$regex` without escaping it → F-5.** Tender DOCX preview HTML is cleaned by `sanitizeOriginalHtml` (allow-list of tags) before `dangerouslySetInnerHTML`; `components/ui/chart.tsx` injects only CSS built from config. **CSV exports did not neutralise formula cells → F-4.** XLSX cells are written as text, so formulas are not run. | ✅ after F-4, F-5 |
| 12 | **Insecure design (A04)** | Issued invoices, signed quotes, signed amendments and signed completion reports are immutable in their repositories (M07 specs: `m07-t4-tokens-mass.spec.ts`, `m07-b4/b5/b6-security.spec.ts`). Amendments cannot change already-invoiced quantities (project-finance guard). | ✅ |
| 13 | **SSRF (A10)** | The only server-side `fetch` of a configured URL is the SMS HTTP provider (`lib/sms/provider.ts`, URL from env, never from input). Tender import is upload-only. | ✅ |
| 14 | **Integrity (A08)** | The Stripe webhook verifies the signature (`/api/stripe/webhook`, class webhook). Crons need `CRON_SECRET` (constant-time after F-3). | ✅ |
| 15 | **Logging (A09)** | AuditLog rows exist for invoice issue, amendment accept, completion sign, feature-flag / licence changes (M09), module requests, and the M10 company export (requested / downloaded). | ✅ |
| 16 | **File uploads** | Every upload area has an allow-list of MIME types and a size limit (`lib/storage/limits.ts`). Downloads go through an authorised route → a 302 to a presigned URL valid ≤ 300 s, sent as an attachment where it matters. Logos may be SVG and are public-read on S3 → L-1. | ✅ (L-1 accepted) |
| 17 | **Company export (M10/B4)** | Super Admin only (admin cookie; CRM cookie refused). The ZIP holds no password hashes / OTP / tokens / push keys (integration test scans every key). It expires after 7 days, is audited, and is never emailed. Download = 302 to a presigned URL (300 s), 404 when not ready, expired or from another company. | ✅ (see `tests/api/m10/company-exports.spec.ts`, `tests/integration/company-export.test.ts`) |
| 18 | **Tenant scope fallback** | `LEGACY_SCOPE_FALLBACK` is now `false` in `.env.example`. It stays only as a rollback lever (runbook §f). `companyId` is required on the legacy models after M10/B2 (see HANDOFF-M10 for the exact status). | ✅ |

## 2. Issues found and fixed in M10

| Id | Severity | Issue | Fix | Test |
|---|---|---|---|---|
| F-1 | Medium | No baseline security headers (clickjacking, MIME sniffing, referrer leaks) | `next.config.ts` adds `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `X-Frame-Options: SAMEORIGIN` and `Content-Security-Policy: frame-ancestors 'self'` on every path. HSTS is left to the edge (Vercel/nginx). | `tests/unit/m10/security-review-fixes.test.ts` |
| F-2 | Medium | Super Admin login (`/api/admin/login`) had no lockout or rate limit, so passwords could be brute-forced | Failed attempts are throttled per IP + email: after 10 failures in 15 min → 429 + `Retry-After` (`lib/security/login-throttle.ts`, `peekRateLimit` in `lib/rate-limit.ts`, Redis-backed when configured). Successful logins never count. | `tests/integration/m10/admin-login-throttle.test.ts`, unit test above |
| F-3 | Low | Cron and ingest secrets were compared with `!==` (timing side channel) | `safeEqualSecret()` (SHA-256 + `timingSafeEqual`) in all 6 cron routes (`isCronSecretValid`) and the expense email-ingest webhook | unit test above + existing cron specs |
| F-4 | Medium | CSV exports wrote cells starting with `= + - @` as-is (formula injection when opened in Excel) | `neutralizeFormulaCell()` in `lib/exports/table-export.ts`: text cells that look like a formula get a `'` prefix. Numbers and numeric strings (`-12.50`) are untouched, so amounts stay exact. | `tests/unit/m10/csv-formula-injection.test.ts` |
| F-5 | Medium | Invoice, expense-lookup, client, supplier, catalogue, note, quote, activity and Super Admin company/connection searches put the raw search text into `$regex`. Patterns such as `(a+)+$` could make the database work very hard (ReDoS), `.*` listed everything, and `(` gave a 500. This stayed inside the user's own company. | `escapeRegex()` (`lib/custom-fields/values.ts`) on every one of these searches, so the text is matched literally (the other modules already did this) | `tests/integration/m10/search-regex-escape.test.ts` |

## 3. Accepted low-severity items (in `known-issues.md`)

- **L-1** Company logos accept `image/svg+xml` and are public-read on S3 (`companies/*/logos/*`). An SVG with a
  script runs only on the S3 origin, never on the app origin, so it cannot read app cookies. Workaround: none needed.
  Planned: rasterise or refuse SVG logos (M11+).
- **L-2** `/api/hello` is a public "Hello, World!" route left over from the starter. Harmless; remove it in a later
  clean-up (removing a route changes the classified route list).

## 4. Still to do on staging (by a person, before production)

The M10 §7 manual pen-test checklist (two browsers, swapping ids, public tokens with one character changed,
`.next/static` grep for secrets, upload of `.html` / `.svg` / renamed `.exe`, cookie flags in DevTools, Stripe
webhook without a signature). Record the results in this file under a new section "Staging pen test".
