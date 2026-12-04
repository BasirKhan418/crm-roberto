# M10 — shared rules for every agent (lead: the main session)

> M10 copy of the M09 rules file. Read §20–§23 (M10, at the END of this file) FIRST: they WIN over §0–§19 on any
> conflict (branch, folders, owners, decisions, test scope). §0–§19 below are the M07–M09 rules and stay binding
> where M10 does not override them (replace every `milestone/m09-…` with `milestone/m10-release`, every `M09/` commit
> prefix with `M10/`, and every i18n file reference with lib/i18n/m10-messages.ts).

# M09 — shared rules for every agent (lead: the main session)

> M09 copy of the M08 rules file. §0–§12 are the M08 rules (still binding); §13–§16 are the M09 additions and WIN on
> conflict (branch name, folders, owners, decisions). Read §13–§16 first, then §1–§6.

Repository: /Users/basirkhan/Documents/crm-roberto (ROBY HUB, Next 16 / React 19 / Mongoose 9 / Zod 4 / Vitest 4 / Playwright).
Milestone spec: docs/milestones/M08-global-construction-dashboard.md (READ §2, §4, §5, §10 and YOUR step blocks in §6–§8
completely). M07 rules below still apply; §7–§9 at the end are the M08 additions and WIN on conflict. Ground rules: docs/milestones/00-GROUND-RULES.md (§2 route template, §3 tenant isolation, §4, §5
"Built in M03…M06" + traps, §6 money, §7 frontend, §8 i18n, §10 audit). Testing: docs/milestones/01-TESTING-STRATEGY.md
(§4.3 API, §4.4 security, §4.5 E2E, §4.6 a11y). Handoffs: docs/milestones/handoffs/HANDOFF-M07.md + HANDOFF-M07-part1.md
(the most recent patterns: routes, repositories, tests, the M07 money engine).

## 0. Worktree setup (FIRST commands, in this order)
1. `git merge --ff-only milestone/m09-modules-plans-industry-templates` (the Agent tool creates your worktree from main;
   this brings you to the lead's tip). If it is not a fast-forward, STOP and report.
2. `cp -cR /Users/basirkhan/Documents/crm-roberto/node_modules .` (APFS clone; never symlink, never `npm install`).
3. `cp /Users/basirkhan/Documents/crm-roberto/.env.test.local .` and `cp /Users/basirkhan/Documents/crm-roberto/.env.local .`
   (needed by the test server; NEVER commit them, they are git-ignored).
4. Commit on your own branch (the worktree's branch). Small commits per step: `M09/B2: …`. NO Co-Authored-By, NO
   "Claude", NO "Generated with" lines in commit messages. Author is the repo's configured user.

## 1. Hard rules (no exceptions)
- Never read companyId from request input; never findById / findByIdAndUpdate / findByIdAndDelete on tenant data;
  every company route starts with authorizeCompanyRoute({ moduleKey, action, feature: "construction" })
  (lib/company-route-access.ts); project routes ALSO call assertProjectAccess (lib/projects/access.ts, M06-D6).
- Never change existing API response shapes, model field names or enum values (add only).
- Never modify issued invoices, signed quotes or signed completion reports / amendments.
- NEVER edit, delete, skip, weaken or `.fixme` an EXISTING test (any file that exists on the lead's branch tip), except
  APPENDING registration rows inside your own commented block in the shared registration files listed in §4. If an
  existing test fails because of your change, fix YOUR code. If you believe an existing test is wrong, STOP and report.
- Never touch production data, never deploy, never run a migration or seed against a non-local DB.
- Never commit secrets or .env files.
- Every user-facing string EN + FR (lib/i18n/m08-messages.ts, inside YOUR block only); server messages are
  `createI18nKey("<ns>.<key>")`.
- Money is hidden server-side without projectFinancials:view (stripFinancials / canViewProjectFinancials /
  lib/projects/financial-mask.ts stripMoney). Hidden fields are not writable (dropped silently, M03-D66).
- Never claim a test passed without running it; paste the RAW summary lines in your report.
- If you are about to guess a file, function, field, env var or route: search the code first.

## 2. Project rules
- Queries: legacy models (Invoice, Quote, Payment, Client, …) use scopedFilter(auth.tenant, ownerField, extra) (build
  `extra` first). M03+ models (Project, WorkItem, Document, every M05/M06 model, every M07 model) filter `{ companyId }`
  directly, inside the repository. Public-token/cron flows use loadTenantScope(companyId) with the company resolved ONLY
  from the token / record.
- Public-token flows: reuse lib/chat/token.ts (generateExternalToken 32 bytes base64url, hashExternalToken SHA-256 hex,
  isExternalTokenShape); store only the hash (unique partial index already on the models); expiring; invalidated on
  cancel; one-time where the decision is final; rate limited (lib/rate-limit.ts; pattern lib/share/public.ts and
  lib/chat/http.ts externalGuard); 404 when unknown, when the company is suspended or the construction feature is off
  (M03-D37/D38); response codes mirror app/api/sign/[token] (404 unknown, 410 expired/cancelled, 409 already decided,
  400 invalid signature). Signature images: validate with lib/signing/signature-image.ts (lead, see §6).
- Route files export ONLY HTTP handlers (+ maxDuration / dynamic / runtime); page files only the page. Helpers go in
  lib/, hooks/ or components/ — otherwise `next build` fails.
- Nothing may read a secret at import time (next build imports every route). Use `||` (not `??`) for env fallbacks.
- Notifications: lib/notifications/notify.ts notifyUsers({…, push: true}); the M07 types and entity types
  ("progress" | "amendment" | "invoiceSchedule" | "completionReport", metadata.projectId REQUIRED) are already
  registered by the lead (B1), and the bell paths too.
- Crons: route class `cron`, CRON_SECRET, add to cron/reminders-scheduler.js with a CRON_SCHEDULER_JOBS name; never a
  sub-daily cron in vercel.json (a unit test guards it); document in docs/deployment/DEPLOYMENT.md §3.
- Files: keys from lib/construction/keys.ts (amendments / completion areas) or the existing helpers; downloads via 302
  to a presigned URL ≤ 300 s; responses never contain storage keys.
- Days "YYYY-MM-DD" at 00:00 UTC of the Luxembourg date (lib/calendar/view.ts businessToday/addDays).
- MONEY (most important):
  - All M07 money is INTEGER CENTS (M07-D1), like quotes, invoices, payments and work items.
  - EVERY billing / progress / amendment amount comes from lib/construction/project-finance.ts (the single source of
    truth, 100 % branch coverage). Never re-implement rounding or the §5 maths; never trust client numbers; `issue`
    recomputes everything. Map FinanceError with lib/construction/finance-http.ts (status + i18n key).
  - Invoice numbers: the existing per-company Counter (lib/invoice-number.ts createInvoiceWithUniqueNumber); credit
    notes and amendments: lib/construction/numbering.ts allocateConstructionNumber (pass `session` inside a
    transaction). Never max+1.
  - Credit notes: invoiceKind "credit_note", POSITIVE amounts, status "paid", no paymentToken, no
    invoiceNumberYear/Sequence (M07-D6, enforced by the Invoice validate hook).
- Aggregations: first $match has companyId; money summed in Mongo uses roundedCentsExpression() (lib/money.ts).
- Seed: OWNED BY THE LEAD. Read SeedCompany.m07 in scripts/seed-test.ts and tests/.seed-ids.json. NEVER issue invoices
  or sign anything on the seeded projects (projects.inProgress / projects.completed): create your own records (create
  projects as draft so they can be deleted; integration tests use tests/setup/factories.ts makeWorkItem,
  makeProjectInvoice, makeAmendment, makeInvoiceSchedule, makeProgressEntry, makeCompletionReport). Never break
  M03–M06 seeded records (DEV-2026-005: never create-project on it; planning.technicianToday; checklists.today;
  absences.pending; the technician's cost rate 45; the ACTIVE external participant; the seeded POs; Alpha's quotas).
  Beta's m07.sentAmendmentToken is shared: never accept/refuse it (Beta has construction OFF → expect 404).
- API specs: tests/api/helpers.ts; expectStatus(response, status, message?) where message is the EXPECTED i18n message
  (createI18nKey). Restore anything you change. Integration tests call real route handlers via
  vi.mock("@/utils/middlewares/useMe") (see tests/integration/**/t2-*.test.ts and HANDOFF-M06-part1).
- expectIndexUsed on every hot query (no SORT/COLLSCAN; list indexes end with _id: -1; pin with hint() when two
  indexes can serve it). Fake timers: vi.useFakeTimers({ toFake: ["Date"] }). Mongoose 9 pipeline updates need
  { updatePipeline: true }. Never $set "a.b" into a field whose default is null. Concurrency tests use barriers, not
  timing. Tests touching process.env restore only their own keys.
- Lint rules that bite: react-hooks/set-state-in-effect, react-hooks/refs, react-hooks/preserve-manual-memoization,
  react-hooks/static-components.

## 3. Test servers and runs
- Your port: given in your brief (TEST_PORT=3101 / 3102 / 3103). At most 2 Playwright test servers on this machine at
  once: before starting one, `lsof -iTCP -sTCP:LISTEN -P | grep -E ':31(01|02|03)'`; if two are listening, wait.
- `uptime` before heavy runs. The machine is shared (load 15–50 happens). A failure under load: re-run that spec alone
  with `--workers=1` before concluding anything; report it as a flake candidate, never "fix" it by weakening a test.
- Order: `npx tsc --noEmit` → `npx vitest run <your files>` → `npm run test:unit` → `npm run test:int` →
  Playwright (`TEST_PORT=<p> npm run test:api -- <your specs>`, then full `TEST_PORT=<p> npm run test:api` and
  `TEST_PORT=<p> npm run test:security`). Playwright builds and seeds its own server (in-memory Mongo, own
  tests/.seed-ids.json and tests/.auth/* in YOUR worktree). Restart the server after seed/env changes (the security
  suite's "invoice from Alpha's quote" control is one-shot per seed).
- Never edit sources while `next build` runs. Delete playwright-report/, test-results/, coverage/ after a failed or
  coverage run before `npm run lint`. Never run a worker without `VALKEY_URL=` (empty).
- STOP every server you started before reporting (`lsof -iTCP -sTCP:LISTEN -P | grep 31`).

## 4. Shared files (append-only, inside YOUR block)
Each agent appends rows ONLY inside a block delimited by `// M08/<step> (agent X)` … `// end M08/<step>` in:
tests/security/route-classification.ts (every new route), tests/security/id-params.ts (every new [param]),
tests/security/tenant-isolation.spec.ts ID_BODIES (body-validated mutating id routes), tests/api/m02-feature-flags.spec.ts
CONSTRUCTION_CALLS (every new construction route, Beta ids), lib/i18n/m08-messages.ts (your own const block, EN + FR),
lib/email.ts (append your new function(s) at the END of the file inside your block; do not edit other functions unless
your step says so — B5 extends sendInvoice), app/api/cron/reminders/route.ts / lib/cron/* (only where your step says).
findbyid-allowlist.json only shrinks. The lead resolves merge conflicts.
Do NOT edit: scripts/seed-test.ts, tests/integration/seed.test.ts, tests/setup/factories.ts (ask the lead for a new
factory in your report), docs/milestones/PROGRESS.md, handoff files, lib/construction/project-finance.ts (report a
needed change instead; the lead owns it), db/models/* (B1 models are done; if you need an additive field, add it
in your own commit with a comment `// M07/B<n>` and list it in your report).

## 5. Report format (your final message; it is NOT proof — the lead re-runs everything)
1. Branch name + commit list (hash + subject).
2. Files grouped: tests / app code (file:line + why) / other. App-code fixes for bugs your tests exposed: list each.
3. Coverage per M07 §8 row you touched (T1…T4): which test file covers which requirement.
4. RAW summary lines of every FINAL run (tsc, lint, unit, int, api, security; counts passed/failed/skipped).
5. Flakes seen (spec, symptom, re-run result).
6. Decisions taken (as "Decision: … Why: …") + open questions for the lead.
7. Servers stopped (paste the empty lsof check).

## 6. Lead decisions so far (bind every agent)
- M07-D1: money integer cents; lineValue = round(qty × unit price cents) once per line.
- M07-D2: WorkItem.status keeps the M04 enum not_started|in_progress|done|removed; "active" = status ≠ "removed".
- M07-D3: amendment-born work items use the existing WorkItem.sourceAmendmentId (no new amendmentId field).
- M07-D4: WorkItem.originalContractQuantity is null on pre-M07 items until the migration fills it; readers use
  originalQuantityOf() from project-finance.ts. New items: set originalContractQuantity (quote: = contract; amendment: 0)
  and source ("quote" | "amendment").
- M07-D5: amendment / credit-note numbering: CompanySettings.numbering.{amendment,creditNote} (defaults AVN-{YYYY}-{SEQ:3},
  AV-{YYYY}-{SEQ:3}), Counter "amendment:<Luxembourg year>" / "creditNote:<year>" via allocateConstructionNumber.
- M07-D6: credit notes carry no invoiceNumberYear/Sequence (own series).
- M07-D7: storage keys companies/<cid>/{amendments|completion}/<projectId>/<recordId>/<file> (lib/construction/keys.ts).
- M07-D8: billable quantity = min(completed, contract); overrun needs an amendment before it is billed.
- M07-D9: amendment remove/modify lines use the work item's own price + VAT; total = lineValue(new) − lineValue(old)
  (applyAmendment does it; the route never trusts a client price for those lines).
- M07-D10: a credit note by quantities (progress/final invoices) reduces WorkItem.invoicedQuantity; by amount it does not.
- M07-D11: advance recovery floor — an invoice recovers at least what the remaining work could not absorb; the advance
  guard is (ADV − REC) + new ≤ CT − WB.
- M07-D12: the M07 seed lives on existing projects (SeedCompany.m07); create your own projects/records in tests.
- Signature images: lib/signing/signature-image.ts `parseSignatureDataUrl(dataUrl)` → { ok: true, png: Buffer } |
  { ok: false, error: "invalid_signature" } (PNG data URL, ≤ 300 KB decoded, real PNG, not blank).
- FinanceError → HTTP: lib/construction/finance-http.ts financeErrorHttp(code, context).
- Billing settings: lib/construction/settings.ts getBillingSettings(companyId).
- M07-D13: tests/setup/factories.ts makeUser default email is unique per process (fixes an intermittent E11000).
- M07-D14: no new vercel.json cron. The daily passes (amendment expiry — agent A; invoice-schedule proposals — agent B)
  are CALLED from app/api/cron/reminders/route.ts (daily on Vercel) AND have their own cron-class route
  (/api/cron/invoice-schedule for B; A may reuse /api/cron/reminders only) + a CRON_SCHEDULER_JOBS job in
  cron/reminders-scheduler.js (B: job name "invoice-schedule"). Each pass is idempotent (Redis optional lock +
  atomic conditional updates). Document in DEPLOYMENT.md §3 (B writes the table rows for both passes).
- Branch tip for `git merge --ff-only`: milestone/m07-progress-billing-completion (commit c4f7dd1 or later).
- PDFs of amendments (A) and completion reports (C) render in their request (maxDuration 60) in Wave 1; B owns the
  KI-004 mechanism for quote/invoice PDFs; the lead decides in B7 whether the others move to it.
- Signed / archived PDFs are written once, sha256 stored, never regenerated; archived Documents get immutable: true.
- USER DECISION (2026-12-05): no waiting on GitHub CI in M07. Local runs are the proof; be thorough.


## 7. M08 specifics (bind every agent; win over §1–§6 on conflict)
- Branch tip for `git merge --ff-only`: milestone/m08-global-construction-dashboard (commit after 'M08/B1' or later).
- The lead built B1: `lib/construction/dashboard-calc.ts` (pure, 100 % branches, LEAD-OWNED: report a needed change)
  and the contract `lib/construction/dashboard-types.ts` (LEAD-OWNED: additive changes only, and only after asking the
  lead in your report; never rename a key). Every money number of the dashboard comes from dashboard-calc.ts, which
  feeds the M07 engine (`computeProjectFinancials`) with inputs filtered by date. NEVER re-implement contract /
  completed / invoiced / paid / outstanding formulas anywhere else (repository, route, UI).
- E2E specs go in tests/e2e/m08/, a11y specs in tests/a11y/m08-*.a11y.spec.ts, API specs in tests/api/m08/ (the
  milestone file says tests/api/construction/ and tests/e2e/construction/: the user's session prompt overrides it).
- CI runs api + security + e2e + a11y against ONE server: your specs never mutate the golden company's seeded records;
  a spec that needs a mutation creates its own records (own quote deleted after create-project, own project deleted
  at the end, own invoices dated last year: see tests/e2e/m07/helpers.ts PAST_INVOICE_DAY and tests/api/m07/m07-cleanup.ts),
  and restores any shared setting it changes.
- Report format §5 + add: "Lead decisions you need" (questions) — the lead answers by SendMessage.

## 8. Lead decisions so far (M08-D…)
- M08-D1 constructionDashboard defaults: view for administrator, manager, standard_user, technician, read_only
  (super_admin = administrator); none for secretary / external_accountant; no other action. (lib/permissions.ts)
- M08-D2 dashboard money = INTEGER CENTS (like M07); percentages raw 4 decimals; days "YYYY-MM-DD".
- M08-D3 status filter values are the REAL project statuses draft|planned|in_progress|on_hold|completed|cancelled
  ("active" in the spec = in_progress). Default planned,in_progress,on_hold; `status=all` = every status except
  cancelled; cancelled only when listed explicitly. (DEFAULT_DASHBOARD_STATUSES / ALL_DASHBOARD_STATUSES)
- M08-D4 K15 completedNotInvoicedHT = max(0, W − max(0, I)) per project (advances count as invoiced, §10 pitfall),
  NOT M07's WNI; remainingToInvoiceOnContractHT = max(0, CT − invoicedHT). `computeProjectFinancials` of the spec is
  named `computeProjectDashboardFinancials` (name taken by M07).
- M08-D5 asOf = min(now, end of the selected period) unless the test-only `asOf` query param is given (accepted ONLY
  when testOverrideEnv() === "test", lib/testing/test-routes.ts; anywhere else `asOf` is an unknown key → 400).
  Flows (K11, K12) cover [periodStart, min(periodEnd, asOf + 1 ms)). Default period = the current month
  (getDefaultFinancialPeriodSelection(asOf)).
- M08-D6 K8 completed quantity as of asOf = the latest ProgressEntry.cumulativeQuantity with recordedAt ≤ asOf; a
  work item WITHOUT any ProgressEntry keeps WorkItem.completedQuantity (pre-M07 data). Capped at the contract (M07-D8).
  Amendments count from their acceptance date (signing.signedAt, else appliedAt, else always); invoices by `date`;
  payments by `paidAt` (fallback createdAt), status "succeeded".
- M08-D7 K5 absentToday = assigned users with an APPROVED absence covering asOf's Luxembourg day (half days count).
- M08-D8 K18 shortage = required − reserved − consumed (> 0) as in M08 §4 (an open order does not cancel it; the
  golden P2 expects shortage 30 AND a delivery risk), requirements not consumed / cancelled, on projects active at
  asOf or starting ≤ 14 days after asOf. Delivery risk = lines of POs in status approved | sent | partially_received
  with receivedQty < quantity and PurchaseOrder.expectedDeliveryDate > requirement.neededBy ("late") or < asOf
  ("overdue"). Alert ids "shortage:<reqId>" / "risk:<poId>:<lineId>" → testid cd-alert-material-<id>.
- M08-D9 field staff (FIELD_STAFF_ROLES: technician, standard_user) see only their own projects on the dashboard
  (accessibleProjectIds, M06-D6), like every other project screen. Managers / admins / read_only see all.
- M08-D10 alerts deep-link to the real tab keys: ?tab=progress, ?tab=materials, ?tab=billing (not "invoicing").
- M08-D11 the golden dataset of §5 lives in a DEDICATED seeded company "Delta Chantiers" (construction on), seeded by
  the lead after the main seed (scripts/seed-m08-golden.ts, ids under `m08` in tests/.seed-ids.json), so the exact
  golden numbers hold on a shared single server where other specs create Alpha projects (and seed.test.ts counts stay
  untouched). Logins `<role>@delta.test` / Test1234!.

## 9. Wave 1 (backend + frontend build) — owners and owned files
Shared-file blocks: `// M08/<step> (agent X)` … `// end M08/<step>`. Anything not listed: ask the lead first.
- **Agent A — B2 + B3 (backend), TEST_PORT 3101.** Owns: `db/repository/construction-dashboard.ts`,
  `validators/construction-dashboard.schema.ts`, `lib/construction/dashboard-cache.ts` (+ a server-only listener module
  of your choice under lib/construction/), `app/api/construction/dashboard/route.ts`, the additive indexes of M08 §B2 in
  db/models/* (comment `// M08/B2`, add only if no equivalent prefix index exists; never drop one), the
  `invalidateConstructionDashboard(companyId)` calls in the write paths of the M03–M07 repositories / routes (projects,
  work items, progress, amendments, invoices, payments, material requirements, purchase orders, assignments, absences:
  one line each, after the write succeeded, never throwing), the `errors` block of lib/i18n/m08-messages.ts, the
  registration rows (tests/security/route-classification.ts "company", tests/api/m02-feature-flags.spec.ts
  CONSTRUCTION_CALLS), and NEW tests: tests/unit/construction/m08-dashboard-schema.test.ts,
  tests/integration/construction/m08-dashboard-repo.test.ts (golden of §5 seeded in-DB via tests/setup/factories.ts,
  Alpha + a Beta copy with different numbers, query count, expectIndexUsed), tests/integration/construction/
  m08-dashboard-cache.test.ts (version bump on every mutation path, Redis down → computed, never fails),
  tests/api/m08/dashboard.spec.ts (B3 list; golden numbers against the seeded Delta company once the lead's seed lands
  — the lead will SendMessage you; until then write the non-golden cases).
  Repository rules: first stage `$match {companyId, deletedAt: null, ...}`; a CONSTANT number of queries regardless of
  project count (target ≤ 12; if K17 margin needs more, keep it constant and report the count); batch with `$in`; no
  per-project query; the latest ProgressEntry per work item ≤ asOf by aggregation (and, for the K20 chart when money is
  allowed, the per-month last cumulative per work item — design it so the perf budget holds: 300 projects × 60 items,
  360k entries, cold p95 ≤ 800 ms; measure early with the perf seed if you can, report numbers);
  includeFinancials=false → do not load prices where avoidable AND strip DASHBOARD_MONEY_KEYS recursively as the last
  step; > 2,000 filtered projects → 400 construction.errors.tooManyProjects. Response shape = ConstructionDashboardResponse.
  Route: authorizeCompanyRoute({ moduleKey: "constructionDashboard", action: "view", feature: "construction" });
  includeFinancials via requireModulePermission projectFinancials view; money sort without it → 403;
  `x-no-cache: 1` honoured only when testOverrideEnv() === "test". Cache per B3 §3 (INCR version, TTL 60 s, Redis
  optional: utils/otp/connectRedis.ts; log a warning at most once a minute; tests run without Redis → must still work).
- **Agent B — B4 + F1 + F2 + F5 (page shell), TEST_PORT 3102.** Owns: lib/route-access.ts (`/construction` block),
  components/app-sidebar.tsx (entry after Dashboard, HardHat icon, i18n construction.nav), hooks/useConstructionDashboard.ts,
  app/construction/page.tsx, components/construction/{DashboardFilters,DashboardProjects}.tsx, any new
  lib/construction/dashboard-query.ts (pure filters ↔ URL helpers, unit-tested), the `page/filters/table/empty/access`
  block of lib/i18n/m08-messages.ts, NEW tests tests/unit/security/m08-route-access.test.ts (+ unit tests of your pure
  helpers). The page imports agent C's components by their placeholder contracts (props in the placeholder files;
  never edit those files); DashboardCharts via next/dynamic ssr:false. Reuse: components/dashboard/financial-period-selector.tsx,
  components/ui/* (skeleton, table, drawer (vaul), tabs, badge), EmptyState, ErrorMessage, StatusBadge,
  lib/construction/billing-ui.ts formatCents / formatPercent, components/business/MoneyOrHidden. Money columns render
  only when the row carries the key. data-testids exactly as M08 F1 (cd-page, cd-refresh, cd-filter-*, cd-project-row-<id>).
- **Agent C — F3 + F4 + F6 (widgets), no test server in Wave 1 unless the lead says so.** Owns:
  components/construction/{DashboardKpis,DashboardAlerts,DashboardCharts}.tsx (replace the placeholders, keep the props
  contract; you may ADD optional props), any new components/construction/* file prefixed `Kpi`, `Alert`, `Chart`, a new
  lib/construction/dashboard-widgets.ts (pure helpers: tile values, compact money "€ 1 200" with 0 decimals,
  alert reason text inputs, chart rows; unit-tested 100 % branches), the `kpi/alerts/charts` block of
  lib/i18n/m08-messages.ts (EN + FR, money labels with "(excl. VAT)" / "(incl. VAT)" in EN and HT / TTC in FR — the
  parity test enforces it), NEW tests tests/unit/construction/m08-dashboard-widgets.test.ts. data-testids exactly as
  M08 F1 (cd-kpi-<apiKey>, cd-alert-delay-<projectId>, cd-alert-material-<alertId>, cd-chart-monthly, cd-chart-status).
  KpiCards from components/ui/KpiCards.tsx, charts from components/ui/chart.tsx (Recharts) with chart CSS variables.
- While the lead runs a verification on port 3100, agents write code/tests but start no Playwright server and no full
  test:int (the lead tells you by SendMessage).

## 10. Lead decisions added during Wave 1
- M08-D12 the /construction page forwards an `asOf` URL param to the API unchanged (test servers only honour it).
- M08-D13 `schedule=delayed` (additive API param) filters the project TABLE server-side to behind / overdue rows;
  KPIs, alerts, charts unchanged; echoed as `filters.schedule`. The page's Delayed quick filter sends it.
- Accepted agent decisions: own KpiTile (KpiCards has opacity on text); team = 3 tiles; footnote testids
  cd-kpi-remainingToInvoiceOnContractHT / invoicedInPeriodHT / paymentsReceivedToDateTTC / marginIndicator; alerts tab
  opens on Delays; compact table columns; Business Center sidebar entries follow Construction; filter changes use
  window.history.replaceState (a pending prefetch swallowed router.replace); cache falls back to an in-process map
  without Redis; shortage horizon = max(14, upcomingDays); from/to aliases; 12 queries with money, 8 without.
- Fixed by the lead: chart sr-only fallback tables are wrapped in a `<div className="sr-only">` (a <table> ignored
  the 1 px width and widened the 360 px layout to 609 px).

## 11. Wave 2 (tests) — owners (NEW files only, except where listed)
Golden UI URL: `/construction?asOf=2026-12-15T12:00:00.000Z`, logins administrator@delta.test, s1@delta.test,
s2@delta.test, e1@delta.test (technician), read-only@delta.test, secretary@delta.test, standard-user@delta.test /
Test1234! (Delta is not in seed.companies: log in through the API in a spec-local helper; never edit
tests/setup/playwright-global-setup.ts). Expected numbers: M08 §5 in cents (tile text formatted per locale).
Phone checks must ALSO assert `window.innerWidth` equals the device width (360/393/390): `expectNoHorizontalScroll`
alone misses a layout that zooms out (agent B finding).
- **A — T4 security + T2/T3 completeness, port 3101.** NEW tests/security/m08-*.spec.ts (tenant matrix: Beta admin
  with Delta's / Alpha's supervisorId and clientId → 200 with zeros and no foreign names / ids anywhere in the JSON;
  recursive money-key scan for technician, standard_user, read_only with projectFinancials removed by a role-matrix
  override that the spec restores; Gamma suspended → 403; mass params / injection (`search={"$gt":""}`, `$where`,
  regex specials) → 400 or escaped; x-no-cache / asOf ignored-or-rejected rules); any missing T2/T3 case of M08 §8 in
  NEW files. Registration rows only inside your M08 blocks.
- **B — T5 E2E, port 3102.** NEW tests/e2e/m08/*.spec.ts (+ helpers) on desktop-chrome, mobile-chrome, mobile-safari:
  the six journeys of M08 §8 T5 (golden tiles in EN and FR, Delayed → P1 only → row → /projects/P1; Materials tab →
  P2 shortage + delivery risk → link ?tab=materials; supervisor=S2 persists after reload; technician: row 1 only, no
  money columns, no monthly chart, no "€"; mobile chips scroll, sheet opens/applies, cards, no horizontal scroll +
  innerWidth check; dark mode screenshots — visual baselines: desktop + mobile of /construction light and dark,
  masks for the "as of / updated" timestamps). fixtures + watchPageErrors, `main main` heading scope, WebKit /api/me
  abort rule, Radix menu close. Read-only on Delta; nothing to clean unless you create records.
- **C — T6 a11y, port 3103.** NEW tests/a11y/m08-*.a11y.spec.ts: axe on /construction (admin + technician, desktop +
  phone, light + dark, filter sheet open, each alerts tab) 0 serious/critical; progressbars expose aria-valuenow; Tab
  order filters → KPI tiles → alerts → rows; Enter on a row navigates; Escape closes the sheet and focus returns.
  You also own the dark-mode contrast fix of `components/language-theme-toggle.tsx` (`text-zinc-600` fails AA in
  dark; minimal class change, both themes AA) and any a11y fix in components/construction/* your specs expose.

## §12 Wave 2 decisions (lead)
- M08-D14 Decision: darwin visual baselines only for M08 T5 (light + dark, 3 projects). Why: same as M03/M04; Linux baselines are generated on the CI image in M09 when CI returns.
- M08-D15 Decision: dark mode tested via html.dark class. Why: ThemeProvider forcedTheme="light", no toggle exists.
- M08-D16 Decision: E2E lives in tests/e2e/m08/ (not tests/e2e/construction/ as the M08 file says). Why: session rule; one folder per milestone like M07.
- M08-D17 Decision: filters.schedule echoed in the response (D13) → strict API schema includes it (b011723). Why: additive echo of an opt-in parameter.
- M08-D18 Decision: time entry create/update/delete and expense create/update/deleteDraft/softDelete/duplicate call invalidateConstructionDashboard directly (ba6b78c). Why: marginIndicator (K17) reads those costs; one line each; the stock ledger stays on TTL (writes inside a transaction; requirement/PO paths already bump).
- M08-D19 Decision: a bare `?__proto__=1` answered 200 with defaults is accepted. Why: Next drops the key before the handler; the parser (Map + fromEntries) rejects it anyway; nothing is exposed.
- M08-D20 Decision: only tests/security/m08-dashboard-security.spec.ts reads or overrides Delta's read_only role-matrix row (api read_only money check moved there, a11y audits no-money as e1). Why: api + security + a11y share one invocation in the CI-identical run; a shared mutable row would race.
- M08-D21 Decision: singular forms "1 project/person/alert" and FR "1 chantier/personne/alerte", plural FR "alertes" (not "alerte(s)"). Why: correct grammar; no existing test asserts these strings.
- M08-D22 Decision: dashboard progress aggregate in PROGRESS_CHUNKS (4) parallel parts from 20 projects + snapshot memo per project and instant; query bound ≤ 15 with money from 20 projects (constant). Why: cold budget p95 1081 → 682 ms; rows proven identical.
- M08-D23 Decision: tests/setup/mongoose-fake-clock.setup.ts (Vitest setupFiles) keeps Mongoose's stale-heartbeat heuristic off in tests. Why: Date frozen at 10:00 UTC in M07 files made transactions buffer and time out after 10:00 UTC with several workers.
- M08-D24 Decision: this rules file is kept in docs/milestones/handoffs/ (as M07's). Why: the next milestone copies and extends it.


## 13. M09 specifics (bind every agent; WIN over §1–§12 on conflict)
- Milestone spec: docs/milestones/M09-modules-plans-industry-templates.md — read §1, §2 (incl. 2.1–2.4), §4 (all), §9
  and YOUR step blocks in §5/§6 completely. Handoffs: HANDOFF-M08.md §3/§9, 00-GROUND-RULES §4, §5 (Built in M08 +
  traps), §9 (migrations).
- Branch tip for `git merge --ff-only`: milestone/m09-modules-plans-industry-templates (commit 126b31e or later).
- Folders (session rule, like M07/M08): API specs tests/api/m09/, E2E tests/e2e/m09/, a11y tests/a11y/m09-*.a11y.spec.ts,
  security tests/security/m09-*.spec.ts, unit tests/unit/{modules,templates,…}/, integration tests/integration/{modules,
  migrations,templates}/ (the milestone file's tests/api/admin/… paths are overridden).
- LEAD-OWNED contract (report a needed change, never edit): lib/modules/catalogue.ts, lib/modules/resolve-entitlements.ts
  (pure, 100 % branches), lib/company-feature-keys.ts, scripts/seed-m09.ts, scripts/seed-modules-and-plans.ts,
  tests/setup/test-server.ts, scripts/seed-test.ts. The M09 models (db/models/{ModuleDefinition,Plan,CompanySubscription,
  IndustryTemplate}.ts + Company.industryKey/appliedTemplates + CompanySettings.terminology/productUnits/dashboardWidgets)
  exist: an additive field you need goes in your own commit with `// M09/B<n>` and is listed in your report.
- lib/modules/entitlements.ts: contract by the lead (loadEntitlementInputs, getCompanyEntitlements,
  invalidateEntitlements); OWNED by agent A from Wave 1 on (cache, batch loader). Others import, never edit.
- i18n: lib/i18n/m09-messages.ts, ONLY inside your block (`agentA` / `agentB` / `agentC` consts). New top-level
  namespaces only (list in the file header); server messages = createI18nKey("<ns>.errors.<key>"), EN + FR. The spec's
  `settings.modules.*` keys are `settingsModules.*` (M09-D8). Parity test: tests/unit/i18n/m09-messages-parity.test.ts.
- Admin routes: every handler starts with `getAdminSession()` (app/api/admin/_shared.ts); CRM `token` cookies are never
  accepted (403/401 by the guard); route class `admin`. Every mutation: recordAuditLog (old → new, actor = the admin
  id, IP via getClientIp), CompanySubscription.history append where relevant, invalidateEntitlements(...).
- `featureFlags` stays a backward-compatible OUTPUT everywhere (checkMe user.featureFlags, authorizer
  company.featureFlags, sidebar, route-access, every repository). Hidden never changes it. Company.featureFlags is never
  deleted (rollback path).
- Prices are INTEGER CENTS (0 … 10_000_000) everywhere; the UI never sends floats. Price changes push priceHistory.
- No Stripe, checkout, coupons or referral logic (placeholders only). Public sign-up stays closed (/api/signup 403,
  workspace setup needs the bootstrap code).

## 14. M09 lead decisions so far (bind every agent)
- M09-D1 legacy admin flag writes keep working: PATCH /api/admin/companies/[id] {featureFlags} and PATCH
  /api/admin/companies/[id]/quotas {featureFlags} still write Company.featureFlags exactly as today AND, when the company
  has a CompanySubscription, translate every submitted key into the subscription: the override is SET (reason "legacy
  featureFlags toggle") when the requested value differs from what the subscription resolves to WITHOUT that key's
  override, and REMOVED when equal; then invalidateEntitlements(companyId). GET /api/admin/companies/[id] (and the
  quotas GET / list) return the RESOLVED (effective) flags under the same keys (shape unchanged). Existing specs toggle
  features through these endpoints and must keep passing unchanged.
- M09-D2 seed: Alpha = plan business; Beta = plan starter + overrides ON for financialDashboard, accountantPortal,
  customFields, workflows, businessCenter; Gamma = suspended subscription; Delta (M08 golden) has NO subscription (legacy
  fallback). Every seeded company resolves to its pre-M09 flags (tests/integration/modules/m09-seed.test.ts). Ids under
  `m09` in tests/.seed-ids.json (plans, subscription ids). Alpha.industryKey = "construction" (template NOT applied).
- M09-D3 Linux visual baselines are generated on the CI image (.github/workflows/visual-baselines.yml) by the lead.
  Agents add NO visual baselines unless the lead asks.
- M09-D4 a company WITHOUT a CompanySubscription resolves to its legacy Company.featureFlags exactly (reason "legacy",
  no limits) — the code works before and after the migration.
- M09-D5 reasons are core | plan | addon | override | legacy | not_included | dependency | not_visible | retired |
  expired (`legacy`, `not_included` added to the spec list). Order: override → addon → plan → retired → not_visible
  (unless forced by override) → dependency (fixpoint) → expired. Core always on.
- M09-D6 status: trialing = active until trialEndsAt, then lapsed with period end = trialEndsAt; past_due / grace = on
  with readOnlyWarning until (currentPeriodEnd ?? trialEndsAt) + graceDays (no date = on with warning); cancelled = on
  until (cancelAt ?? currentPeriodEnd), no date = ended; expired = core only. module.readOnly = !entitled.
  `licenceSummary(entitlements)` = { status, planKey, trialEndsAt, renewalDate, accessEndsAt, readOnlyWarning,
  cancelledInGrace } (ISO strings) is what checkMe exposes as user.licence.
- M09-D7 CompanySettings.productUnits [{code,label{en,fr}}] and CompanySettings.dashboardWidgets [{key,order}] store what
  a template adds (no other model has them).
- M09-D8 i18n namespace `settingsModules` instead of `settings.modules`.
- M09-D9 seeded Alpha / Beta limits = 1,000 users / 1,000 GB (extraUsers / extraStorageGb): the plan limits never block
  the shared suites; the 409 limits are proven on companies a spec/test creates itself.
- M09-D10 NO new vercel.json cron (M07-D14 pattern; Hobby): the licence pass runs inside /api/cron/reminders (daily) AND
  has its own cron-class route /api/cron/licences + a CRON_SCHEDULER_JOBS job "licences" in cron/reminders-scheduler.js;
  Redis-locked (lib/cron/redis-lock.ts or the optional-lock helper the other passes use), idempotent, history entries.
- M09-D11 storage limit = min(Company.quotas.storageGb (M06 Super Admin quota), entitlements.limits.storageGb (null =
  unlimited)) inside lib/usage/quotas.ts getCompanyQuotas(); over the limit keeps the EXISTING M06 402
  `usage.quotaExceeded` contract (the spec's 409 would change an existing response; M06 tests assert 402). When a Super
  Admin changes plan / extraStorageGb through the new subscriptions API and the new storage limit is not null, the same
  repository call raises Company.quotas.storageGb to that limit (audited) so the plan's storage is really usable.
- M09-D12 every DIRECT reader of Company.featureFlags (public-token flows, crons, ICS feed, tenders process,
  transcription job, usage admin, /api/me/events advancedRoles, sidebar/badges, accountant portal) resolves through the
  entitlements (single: getCompanyEntitlements; many: the batch loader) so a subscription override really switches a
  module everywhere; companies without a subscription behave exactly as before (legacy).
- M09-D13 module requests (B5): no Notification exists for Super Admins (Notification is per CRM user) → a request
  writes an AuditLog entry (action "module_requested", entityType "module", companyId, actor, metadata {moduleKey,
  message}) and Super Admins read them through GET /api/admin/module-requests (admin) + a count in
  /api/admin/sidebar/badges. M11 turns the request into the Stripe add-on checkout (comment in the route).

## 15. Wave 1 (backend) — owners and owned files
Shared-file blocks: `// M09/<step> (agent X)` … `// end M09/<step>` in tests/security/route-classification.ts,
tests/security/id-params.ts, tests/security/tenant-isolation.spec.ts ID_BODIES (only if needed),
tests/api/m02-feature-flags.spec.ts (only if needed), db/models/Notification.ts NOTIFICATION_TYPES, lib/email.ts (append
at the END), lib/i18n/m09-messages.ts (your const), app/api/cron/reminders/route.ts (B only, one call),
cron/reminders-scheduler.js (B only, one job), docs/deployment/DEPLOYMENT.md §3 (B only, one row). Anything not
listed: ask the lead first (report "Lead decisions you need").
- **Agent A — B2 + B3 + B5 + M09-D1/D11/D12, TEST_PORT 3101.** Owns: lib/modules/entitlements.ts (cache per M09 §4.5 +
  B2: Redis via utils/otp/connectRedis.ts with versions ent:ver:<companyId> + ent:ver:catalogue, TTL 300 s, in-process
  memo per request (React cache() like loadCompanyForRequest), in-process fallback without Redis (like the M08 dashboard
  cache), never throws; batch loader for many companies), lib/company-features.ts (getCompanyFeatureFlags /
  requireCompanyFeature delegate, same return shapes), lib/company-route-access.ts (feature check from entitlements,
  403 "Feature disabled" / "Company suspended" unchanged strings; add `entitlements` {modules, limits, hiddenModuleKeys,
  licence} to the returned auth object — additive), utils/middlewares/checkMe.ts (user.featureFlags from entitlements +
  user.hiddenModules + user.licence), app/api/me/route.ts ONLY if needed to pass the new user keys (if any strict API
  schema covers /api/me, the new keys go behind an opt-in `?include=` — check tests/api first), every DIRECT
  featureFlags reader of M09-D12 (list them in your report), the user-limit 409 (createI18nKey
  "entitlements.errors.userLimitReached", EN "User limit reached for your plan") in the invitation create + accept routes
  and any admin user-activation route (count = active, non-revoked users of the company + pending unexpired invitations;
  verify how invitations are stored first), lib/usage/quotas.ts getCompanyQuotas (M09-D11), db/repository/super-admin.ts
  + lib/usage/admin.ts ONLY for M09-D1 (legacy flag writes → overrides; detail returns resolved flags),
  scripts/migrations/20261205-feature-flags-to-subscriptions.ts + npm script "migrate:subscriptions" (B3 exactly as the
  spec, safety protocol of 00-GROUND-RULES §9 and the M07 invoice-kind migration pattern: production-host refusal,
  dry-run default, --apply requires --backup-path, report in exports/migrations/, --rollback <report>, verification
  phase compares ALL 14 COMPANY_FEATURE_KEYS (stricter than the spec's six) and exits 2 on any mismatch without writing,
  --pilot-slugs a,b,c,d adds the construction override), B5 routes app/api/settings/modules/{route.ts,catalogue/route.ts,
  request/route.ts} (company class, moduleKey "settings", view / manage; PATCH administrator-only per spec) +
  GET /api/admin/module-requests (M09-D13) + the badge count, a repository db/repository/company-modules.ts (or similar)
  and validators/company-modules.schema.ts. Tests (NEW files): tests/integration/modules/entitlements-cache.test.ts,
  tests/integration/modules/entitlements-compat.test.ts (authorizer / requireCompanyFeature / checkMe / each D12 reader
  with a subscription override vs legacy), tests/integration/migrations/feature-flags-to-subscriptions.test.ts (spec B3
  list), tests/integration/modules/user-limit.test.ts, tests/api/m09/company-modules.spec.ts (B5 list; the hide/unhide
  test restores in finally and must not touch rows another spec reads: hide on Alpha only a module no other spec hides,
  e.g. tickets, and restore), registration rows. The B2 regression: `TEST_PORT=3101 npx playwright test tests/e2e/regression
  --project=desktop-chrome` + full test:api + test:security at the end.
- **Agent B — B4 (Super Admin commercial APIs + licence cron), TEST_PORT 3102.** Owns: validators/admin-commercial.schema.ts
  (spec limits exactly), db/repository/{admin-modules,admin-plans,subscriptions}.ts (names your choice, one per area),
  app/api/admin/{modules,modules/[key],plans,plans/[key],subscriptions,subscriptions/[companyId],
  subscriptions/[companyId]/preview}/route.ts, the status state machine as a PURE module lib/modules/subscription-state.ts
  (100 % branches, unit-tested; transitions exactly as spec B4), the preview via loadEntitlementInputs + resolveEntitlements
  on a modified copy (never saves), status "suspended"/"active" synced to Company.status through the existing
  updateCompanyStatus (one repository function keeps both in sync), M09-D11's quota raise, lib/cron/licence-pass.ts +
  app/api/cron/licences/route.ts (cron class, CRON_SECRET like app/api/cron/reminders; a test-server-only `asOf` query
  param via testOverrideEnv() so E2E can run "tomorrow"), the call inside /api/cron/reminders, the scheduler job, the
  DEPLOYMENT.md row, licence emails (append to lib/email.ts) + in-app Notification to company administrators (new
  NOTIFICATION_TYPES in your block, bell paths if the bell maps types to paths), CSV export of the overview (reuse the
  existing export pattern, e.g. app/api/admin/companies export or lib CSV helper — search first). Tests (NEW):
  tests/unit/modules/subscription-state.test.ts, tests/unit/modules/m09-admin-commercial-schema.test.ts,
  tests/integration/modules/licence-cron.test.ts (fake timers on Date only: trial end → past_due → grace → suspended;
  emails in the outbox; running twice the same day changes nothing; renewal reminder once), tests/integration/modules/
  admin-commercial-repo.test.ts (priceHistory, core cannot be deactivated, dependsOn cycle refused, plan delete in use
  409 with count, preview does not save, audit + history + invalidate on every mutation), tests/api/m09/admin-commercial.spec.ts
  (spec B4 list; EVERY subscription mutation runs on a company the spec CREATES itself through the Super Admin API
  (POST /api/admin/companies or the existing creation path — search) and the "suspend → /api/clients 403" / "override
  construction off → /api/projects 403" checks log in as that company's owner; never mutate Alpha/Beta/Gamma/Delta
  subscriptions; module/plan edits only on modules/plans the spec creates (keys with a random suffix), restoring any
  seeded catalogue row it touches in finally), registration rows (admin + cron classes, [key] / [companyId] params).
- **Agent C — B6 + B7 (industry templates + terminology), TEST_PORT 3103 (start a server only when fewer than 2 are
  listening).** Owns: lib/templates/{apply-template,validate-template}.ts (plan = pure function over loaded company
  state; 100 % branches on the plan/merge + planHash: stable SHA-256 over a canonical JSON of the plan), a repository
  db/repository/industry-templates.ts (+ company application in a transaction via the M02 repositories / models
  CustomFieldDefinition + WorkflowDefinition; search db/repository for the M02 create functions and reuse their
  validation), app/api/admin/templates/{route.ts,[key]/route.ts,[key]/duplicate/route.ts,[key]/export/route.ts,
  import/route.ts}, app/api/admin/companies/[id]/apply-template/route.ts, app/api/settings/templates/{route.ts,
  preview/route.ts,apply/route.ts} (company; administrator only for apply; moduleKey "settings"),
  app/api/public/templates/route.ts (public class, rate limited with lib/rate-limit.ts, published templates: key, name,
  description, icon ONLY), the workspace-setup extension (validators/auth.schema.ts createWorkspaceSchema optional
  industryKey; app/api/(auth)/workspace-setup/route.ts stores industryKey and applies after createCompanyOwnerAccount;
  failure never fails the account; AuditLog "template apply failed"), scripts/seed-industry-templates.ts (export
  `seedIndustryTemplates()`, idempotent $setOnInsert; the 6 templates of spec B6 EN/FR; header note on duplicating),
  lib/terminology.ts (B7 resolveTerm precedence CompanySettings.terminology → applied template terminology → default
  `terms.<key>.{one,other}` of lib/i18n/m09-messages.ts) and its use in the server PDFs / emails that print project /
  task / work item names (M07 amendment / completion / project-invoice PDFs and emails: wire the label lookups only,
  never touch money or signed-document bytes; signed PDFs already archived are never regenerated). Tests (NEW):
  tests/unit/templates/apply-template.test.ts (spec list, 100 % branches → the lead adds the vitest threshold),
  tests/unit/templates/validate-template.test.ts, tests/unit/terminology/terminology.test.ts,
  tests/integration/templates/{apply,seed-templates,workspace-setup-industry}.test.ts (transaction rollback on a forced
  error mid-way leaves nothing), tests/api/m09/templates.spec.ts (admin + company + public routes; apply ONLY to a company
  the spec creates itself (workspace setup with the bootstrap code from the test env, or the Super Admin creation path);
  never apply a template to Alpha/Beta/Gamma/Delta; templates the spec creates/duplicates use a random-suffixed key),
  registration rows (admin / company / public; [key] / [id] params).
- While the lead runs a verification on port 3100, agents write code/tests but start no Playwright server and no full
  test:int (the lead tells you by SendMessage).

## 16. Report format additions (M09)
§5 plus: "Lead decisions you need", the list of DIRECT featureFlags readers changed (agent A), the exact new routes with
their class, and the commit list. RAW summary lines of tsc, lint, unit, int, your api/security specs and the FULL
test:api + test:security on your port (agents A and B; C runs them only after its own spec passes).

## 17. Lead decisions added at the Wave 1 merge (bind every agent)
- Wave 1 merged (A → B → C) on milestone/m09-modules-plans-industry-templates; Wave 2 agents start from that tip.
- M09-D14 CI tsc step runs with a 4 GB heap (OOM on the runner).
- Accepted agent decisions (now binding): M09-D15 = agent A's (entitlement cache / configured flags / seats / materialise on hide / module requests), M09-D16 = agent B's (suspension 401 + suspendedUserIds, priceHistory, zero-companyId audit rows), M09-D17 = agent C's (template field mapping, version bumps, reserved `import`, audits, B7 replacement rule):
  - Entitlements cache keeps only the M09 inputs; the Company row is always read fresh. Admin GETs (company list /
    detail, usage paid options, platform stats) return "configured" flags (resolved with status forced active, a
    dependency-blocked module still shows its configured value) — D1 refined. checkMe/getCompanyFeatureFlags report
    featureFlags ignoring suspension (as before M09); suspension is reported separately.
  - Seats = active non-revoked users + pending unexpired invitations; legacy companies have no limit; 409
    `entitlements.errors.userLimitReached` {limit, used}.
  - Hiding a module on a legacy company materialises its subscription (planKey null + overrides from its flags).
  - Module requests: AuditLog (entityType "module", action "module_requested"); GET /api/admin/module-requests;
    badge `data.modules.requestCount` (last 30 days).
  - Suspended company users get the existing 401 `auth.accountSuspended` (updateCompanyStatus suspends the users);
    reactivation restores exactly the users suspended by the licence (CompanySubscription.suspendedUserIds).
  - priceHistory rows store the NEW prices with the change date; platform-level audit rows use the zero companyId.
  - Template custom fields map onto the real M02 entities (workItem.lotCode → task.lot_code, product.* →
    catalogue.*, ticket.severity → task.severity), keys snake_case; template version bumps only on a real content
    change or a publish while companies use the current version; Super Admin may apply unpublished templates; key
    `import` reserved; template CRUD keeps createdBy / updatedBy (no AuditLog: platform-level); company applies and
    failures are audited. B7 replaces a label only when the company / an applied template defines the term.
- M09-D18 KI-004 closed: every server PDF renders through lib/pdf/pdfkit-sync-deflate.ts renderPdfToBuffer (one
  deflateSync per PDF stream). New server PDF code MUST use renderPdfToBuffer, never renderToBuffer directly.
- APIs available to the UI (read their route files + validators before using them):
  company: GET/PATCH /api/settings/modules, GET /api/settings/modules/catalogue, POST /api/settings/modules/request,
  GET /api/settings/templates, POST /api/settings/templates/preview {key}, POST /api/settings/templates/apply
  {key, planHash}; public: GET /api/public/templates; /api/me user.{featureFlags, hiddenModules, licence};
  admin: /api/admin/{modules,modules/[key],plans,plans/[key],subscriptions(+?format=csv),subscriptions/[companyId],
  subscriptions/[companyId]/preview,templates,templates/[key],templates/[key]/duplicate,templates/[key]/export,
  templates/import,companies/[id]/apply-template,module-requests}.

## 18. Wave 2 (frontend) — owners and owned files
General UI rules: 00-GROUND-RULES §7 (loading skeleton, empty state, error + retry, 360 px without horizontal scroll,
tables → cards on phones), components/ui/*, sonner toasts, react-hook-form + the SAME Zod schemas as the API where a
form posts, prices as euro inputs converted to integer cents (lib/tenders/review-editor.ts parseEuroInputToCents /
formatCentsInput; never floats in payloads), every string EN + FR, a11y traps of 00-GROUND-RULES §5 (Label htmlFor +
id, role=status placeholders, no opacity on text, focus return to the opener, ≥ 44 px touch targets on phones,
scrollable regions tabIndex/role/aria-label, label-content-name-mismatch), lint rules react-hooks/*. data-testids
EXACTLY as M09 §6. Unit-test every pure helper you add (tests/unit/<area>/m09-*.test.ts). NO E2E / a11y specs and no
visual baselines in Wave 2 (Wave 3 writes them); you may run a Playwright server to look at your pages (port rule §3).
Company-side strings: lib/i18n/m09-messages.ts in a NEW const block named for your step (append below the
"Wave 2 UI blocks" line and add it to BLOCKS); admin pages use the local `t` translation object pattern of
app/admin/companies/[id]/page.tsx (M09 §6 F3).
- **Agent A — F1 + F6 (workspace setup step), TEST_PORT 3101.** Owns: hooks/useTerm.ts (term(key, {plural,
  capitalize}) from the /api/me terminology map, fallback `terms.*` of m09-messages; precedence identical to
  lib/terminology.ts — reuse it, do not re-implement); /api/me gains `user.terminology` (company terminology merged
  with applied templates via db/repository/industry-templates.ts loadTerminologySources; additive key; never throws);
  hooks/useAuthMe.ts type additions; replacing the entity-name labels introduced by M03–M08 with term() in the
  sidebar, page titles, breadcrumbs, empty states and create buttons (projects, tasks, clients, work items; list the
  files you touch; never change an i18n key or existing testid; existing E2E assert English/French default words —
  defaults must render EXACTLY the same text as today when no terminology is set); components/app-sidebar.tsx +
  lib/route-access.ts hiddenModules (menus only: a pure helper mapping nav paths → catalogue module key, unit
  tested; pages and APIs stay reachable); components/licence-banner.tsx in components/crm-shell.tsx (F1 spec;
  testid licence-banner; dismiss per day in localStorage with try/catch; admins see "Contact us"); the workspace
  setup "Your business" step in app/(auth)/workspace-setup/page.tsx (radiogroup of GET /api/public/templates +
  "Other / skip", testids industry-option-<key>, industry-skip; keyboard: arrows move, Space/Enter selects; 2
  columns at 360 px; sends industryKey).
- **Agent B — F3 + F4, TEST_PORT 3102.** Owns: components/admin-sidebar.tsx (entries Modules, Plans, Subscriptions,
  Templates — Templates links to agent C's page), app/admin/modules/page.tsx, app/admin/plans/page.tsx,
  app/admin/subscriptions/page.tsx, the Licence card + Effective modules list + collapsed "Legacy flags (read only)" +
  "Apply industry template" action on app/admin/companies/[id]/page.tsx (keep every existing element/testid of that
  page; the old toggle card moves into the collapsed read-only section), components/admin/commercial/* (new),
  hooks/useAdmin*.ts (new). Save flow: preview → confirm dialog (gained / lost modules, limit changes) → PATCH.
  testids per M09 §6 F3/F4.
- **Agent C — F2 (+ the F6 "Industry template" section) + F5, TEST_PORT 3103.** Owns: app/settings/modules/page.tsx +
  its entry in app/settings/layout.tsx (administrator), components/settings/modules/* (new), hooks/useCompanyModules.ts
  + hooks/useCompanyTemplates.ts (new), the industry-template section (current industry, preview dialog
  create / skip / conflict lists, apply with planHash; testids template-preview, template-apply), app/admin/templates/
  page.tsx + app/admin/templates/[key]/page.tsx (tabs General / Terminology / Custom fields / Workflows / Units /
  Dashboard widgets / Modules; reuse the M02 custom-field and workflow editor components in a "template mode" — if
  they cannot be reused without changing their behaviour for companies, add an optional prop with the existing
  default and say so; dnd-kit sortable widgets), components/admin/templates/* (new). testids per M09 §6 F2/F5.

## 19. Wave 3 (tests) — owners (Wave 2 merged; tip includes F1–F6 + lead module-requests card)
New Wave 2 facts: testids per the Wave 2 reports are in the code (grep `data-testid` in app/admin/{modules,plans,
subscriptions,templates}, components/admin/commercial, components/admin/templates, components/settings/modules,
components/licence-banner.tsx, components/workspace-setup/industry-step.tsx). Admin module requests:
`admin-module-requests`, `admin-module-request-<id>` on /admin/modules. Hidden modules also leave the settings sub-menu.
User-approved edit: tests/e2e/regression/admin.spec.ts uses the search box (do not touch it again).
ISOLATION (binding): tests create and mutate ONLY their own companies / plans / templates / users (unique tag per
run, e.g. `M09 T5 <browser> <Date.now()>`); never change Alpha / Beta / Gamma / Delta subscriptions, overrides,
hidden modules or terminology, never apply a template to a seeded company, never publish/unpublish a seeded template.
Where a scenario names Beta or Alpha (T5 1, 2, 4, 5, 7), run it on an OWN company created for the test (workspace
setup with the test bootstrap code, or the admin APIs) — say so in a comment. Toasts: wait for them to disappear
before axe (agent C finding: sonner success toast contrast after hide/unhide). New test files only.
- **Agent A — T3 + T4 completeness + m06/project-chat flake root cause, TEST_PORT 3101.** Audit tests/api/m09 and
  tests/security against M09 §7 T3/T4 line by line; add NEW spec files only for the gaps (tests/api/m09/t3-*.spec.ts,
  tests/security/m09-t4-*.spec.ts): disabled module → 403 on its APIs while /api/exports still returns historical
  data; user + storage limit 409s; CRM cookie rejected on every /api/admin/* M09 route; company admin cannot reach
  another company's subscription / apply a template to another company; /api/settings/modules never leaks
  private / company_specific modules of other companies; /api/public/templates published fields only + 429 rate
  limit; suspended company blocked everywhere; /api/cron/licences without CRON_SECRET → 401; every new route
  classified + params registered. Then root-cause the intermittent tests/e2e/m06/project-chat.spec.ts:89
  mobile-safari failure (after creating an external thread, "chat-back" left `chat-mobile-conversation` open for
  10 s; passes alone; components/projects/chat/ProjectMessagesWorkspace.tsx + hooks/business-query.ts
  replaceQueryParam with history.replaceState). Fix the APP if it is an app race; do NOT edit the spec (if only a
  spec edit fixes it, stop and report). Reproduce with --repeat-each and parallel load.
- **Agent B — T5 E2E + T6 a11y, TEST_PORT 3102.** tests/e2e/m09/*.spec.ts covering T5 scenarios 1–8 on
  desktop-chrome, mobile-chrome (Pixel 7) and mobile-safari (iPhone 14), EN + at least one FR assertion per page;
  tests/a11y/m09-*.a11y.spec.ts: axe 0 serious/critical on /settings/modules, /admin/modules, /admin/plans,
  /admin/subscriptions, /admin/templates, /admin/templates/[key] (every tab), /admin/companies/[id] licence card +
  confirm dialog, the workspace industry step, the licence banner; radio-card keyboard (arrows, Home/End,
  Space/Enter) and focus return after dialogs; phone 360 px no horizontal scroll. No visual baselines.
- **Agent C — T7 perf prep + T1/T2 gap audit, NO test server (do not start one).** Extend tests/perf/seed-perf.ts
  APPEND-ONLY: 1,000 companies with CompanySubscriptions (mixed plans/statuses) for GET /api/admin/subscriptions;
  add M09 budgets to tests/perf/budgets.json (admin subscriptions p95 ≤ 400 ms; /api/clients p95 ≤ baseline-m08
  p95 × 1.10 — read baseline-m08.json for the number) and the routes to the runner the same way M08 did; an
  integration micro-benchmark tests/integration/modules/m09-t7-entitlements-bench.test.ts (cached in-process ≤ 5 ms,
  uncached ≤ 50 ms; Redis ≤ 20 ms only if a Redis is configured, otherwise skipped with a reason); index tests for
  the queries behind /api/admin/subscriptions (tests/setup/index-usage.ts pattern). The LEAD runs the official perf
  run. Then audit T1/T2 (unit/int) against M09 §7 and add NEW tests for gaps; confirm 100 % branches for
  lib/modules/resolve-entitlements.ts and lib/templates/apply-template.ts (paste the coverage lines). Run
  npm run test:unit and VALKEY_URL= npm run test:int (no server needed) and paste results.


## 20. M10 specifics (bind every agent; WIN over §0–§19)
- Milestone spec: docs/milestones/M10-release-hardening-and-demo.md (read §1, §2–§2.4, §4, YOUR step blocks in §5/§6,
  §10 pitfalls). Ground rules: 00-GROUND-RULES.md §2, §3, §5 traps, §9 (migrations), §12. Handoff: HANDOFF-M09.md §7, §9.
- Branch tip: `git merge --ff-only milestone/m10-release` is your FIRST command (then node_modules via
  `cp -cR /Users/basirkhan/Documents/crm-roberto/node_modules .`, then copy .env.test.local / .env.local; never commit them).
- Commits: small, prefix `M10/<step>: …`. NO Co-Authored-By / Claude / "Generated with" lines. Author = repo user.
- **TEST SCOPE (user decision, M10-D1): NO E2E, NO a11y, NO perf, NO visual baselines, NO GitHub CI waits.** Never run
  `npm run test:e2e`, `test:a11y`, `test:perf`, never wait for CI. Verification = `npx tsc --noEmit`, `npm run lint`,
  `npm run test:unit`, `VALKEY_URL= npm run test:int`, and API/security specs for YOUR new routes only
  (`TEST_PORT=<port> npx playwright test --project=api tests/api/m10/<your spec>` / `--project=security <your spec>`).
  The lead runs the full test:api + test:security once at the end.
- Test folders: unit tests/unit/m10/ (or the exact paths the spec names under tests/unit/…), integration paths exactly as
  the spec names them (tests/integration/migrations/finalize-company-scope.test.ts, tests/integration/backup-restore.test.ts,
  tests/integration/company-export.test.ts, tests/integration/seed-demo.test.ts, tests/integration/m10/pilot-setup.test.ts),
  API specs tests/api/m10/*.spec.ts (overrides the spec's tests/api/admin/…), security specs tests/security/m10-*.spec.ts.
- i18n: lib/i18n/m10-messages.ts (lead creates it; append ONLY inside your own const block, EN + FR, NEW top-level
  namespaces only because the merge is shallow). The spec's `admin.companyExport.*` keys are `adminCompanyExport.*` (M10-D3).
- Scripts that touch a DB: in-memory test DB ONLY (MongoMemoryReplSet in integration tests). Never run any script
  against .env.local's MONGO_URI or any remote host. Production guard on every script: refuse when the host is not
  localhost/127.0.0.1 unless `--i-know-this-is-production` (reuse the guard of scripts/migrations/20261205-*.ts).
- NEVER edit/delete/skip an existing test (incl. tests/setup/factories.ts and tests/setup/*). If an existing test fails
  because of a required change, STOP that sub-step, keep going with the rest, and report: test file:line, why it fails,
  the minimal edit you would propose. The lead asks the user.
- Shared registration files: append rows only inside `// M10/<step> (agent X)` … `// end M10/<step>` blocks:
  tests/security/route-classification.ts, tests/security/id-params.ts, tests/security/route-manifest.ts (if routes are
  listed there), lib/i18n/m10-messages.ts (your const), package.json "scripts" (add your npm scripts only), .env.example
  (append your vars at the end in a commented block), db/models/Notification.ts only if needed.
- Ports: agent A none (no server), agent B 3102, agent C none. Lead 3100. Stop servers by PID only.

## 21. M10 lead decisions (bind every agent)
- M10-D1: Decision: no E2E / a11y / perf / visual / CI waits in M10; verification is tsc + lint + unit + int + API/security
  specs of new code, then one full test:api + test:security by the lead, plus a feature-coverage checklist in HANDOFF-M10.
  Why: user decision for speed before the Mon 7 Dec 2026 demo; M09 open E2E/perf items stay listed as open.
- M10-D2: Decision: B2 index plan = the migration drops `unique_user_invoice_number`, `unique_user_quote_number` AND the
  per-user sequence uniques `unique_user_invoice_number_sequence`, `unique_user_quote_number_sequence` (the "other per-user
  unique indexes" of §4; record full key/options for rollback), creates non-partial `unique_company_invoice_number_v2` /
  `unique_company_quote_number_v2`, then drops the partial `unique_company_*`. MongoDB 8.2 allows the partial and the
  non-partial unique on the same key to coexist (checked), so the order is safe. Model schemas follow (declare _v2, stop
  declaring the dropped ones) ONLY if every existing test still passes; otherwise see §20 STOP rule.
  Why: spec §4/§5-B2; existing tests are frozen.
- M10-D3: Decision: i18n namespace `adminCompanyExport` (not `admin.companyExport`). Why: shallow merge (M04-D2, M09-D8).
- M10-D4: Decision: company export download = GET …/download answers 302 to a presigned URL (300 s), 404 when not ready
  or expired; responses never contain storage keys. Why: M07 rules (downloads via 302), spec B4 "presigned URL 300 s".
- M10-D5: Decision: company export job = BullMQ queue "company-export" like lib/expenses/ocr-queue.ts; when the queue is
  unavailable (no VALKEY_URL / REDIS configured, as on the Playwright test server and in integration tests) the export
  runs in-process after the 202 is computed (same service function), so it still reaches "ready". Why: spec B4 + the
  test server has no Redis; mirrors how other features degrade without Redis.
- M10-D6: Decision: pilot templates (to be confirmed by the client before --apply, recorded in HANDOFF-M10):
  APPLUX → construction / plan business; ZENITH → retail / pro; Faya Meubles Marques → retail / pro;
  AC Création → graphic_design / starter. Owner emails only in git-ignored scripts/pilots/pilots.local.json; pilots.json
  carries "TODO" for ownerEmail and the script refuses --apply while any TODO remains. Why: AGREED-SCOPE + M09 §B6 notes
  (APPLUX is the construction pilot; ZENITH/Faya retail; AC Création graphic design).
- M10-D7: Decision: the demo seed tender must come from a REAL public French procurement document (DCE DPGF/DQE for
  roof waterproofing / étanchéité). If a public PDF can be downloaded and its reuse is allowed (public procurement
  documents published on a buyer profile), store it as tests/fixtures/tenders/demo-dpgf-etancheite.pdf; if no PDF can be
  fetched, transcribe the line structure of a real public DPGF (cite URL, buyer, date) into a generated PDF and say so
  in SOURCES.md. Never use a prospect's private tender. Why: spec B5 + §10 pitfall.

## 22. Lead decisions added at the Wave 1 merge
- M10-D8: Decision: AC Création = starter + businessCenter override (needed by the graphic_design template); flagged for client confirmation with M10-D6. Why: keeps the plan the client sketched; override is the M09 mechanism.
- M10-D9: Decision (USER-APPROVED 2026-12-05): three existing test edits — backfill-company-id.test.ts fixture gives the no-company client a company (stripped afterwards), drops the _v2 indexes before stripping and expects the _v2 names; tests/setup/test-env.ts LEGACY_SCOPE_FALLBACK="false". Client.companyId required; Invoice/Quote schemas declare unique_company_*_v2 only. Why: spec B2 + gate "all green with LEGACY_SCOPE_FALLBACK=false".
- M10-D10: Decision: security-review fixes by the lead: security headers (next.config.ts), Super Admin failed-login throttle (10 / 15 min per IP+email → 429), constant-time cron/ingest secrets, CSV formula neutralisation, escapeRegex on all list searches. Why: docs/milestones/security-review-m10.md F-1..F-5.
- M10-D11: Decision: company export restore = exact index specs from the manifest (syncIndexes only for manifests without specs). Why: syncIndexes would drop/recreate indexes when schema and DB differ.
- M10-D12: Decision: company export: one queued/running export per company (409), stale > 2 h → failed; queue only when VALKEY_URL answers PING; x-test-now honoured only in test env. Why: agent B report.
