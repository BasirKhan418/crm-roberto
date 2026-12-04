# M08 — shared rules for every agent (lead: the main session)

Repository: /Users/basirkhan/Documents/crm-roberto (ROBY HUB, Next 16 / React 19 / Mongoose 9 / Zod 4 / Vitest 4 / Playwright).
Milestone spec: docs/milestones/M08-global-construction-dashboard.md (READ §2, §4, §5, §10 and YOUR step blocks in §6–§8
completely). M07 rules below still apply; §7–§9 at the end are the M08 additions and WIN on conflict. Ground rules: docs/milestones/00-GROUND-RULES.md (§2 route template, §3 tenant isolation, §4, §5
"Built in M03…M06" + traps, §6 money, §7 frontend, §8 i18n, §10 audit). Testing: docs/milestones/01-TESTING-STRATEGY.md
(§4.3 API, §4.4 security, §4.5 E2E, §4.6 a11y). Handoffs: docs/milestones/handoffs/HANDOFF-M07.md + HANDOFF-M07-part1.md
(the most recent patterns: routes, repositories, tests, the M07 money engine).

## 0. Worktree setup (FIRST commands, in this order)
1. `git merge --ff-only milestone/m08-global-construction-dashboard` (the Agent tool creates your worktree from main;
   this brings you to the lead's tip). If it is not a fast-forward, STOP and report.
2. `cp -cR /Users/basirkhan/Documents/crm-roberto/node_modules .` (APFS clone; never symlink, never `npm install`).
3. `cp /Users/basirkhan/Documents/crm-roberto/.env.test.local .` and `cp /Users/basirkhan/Documents/crm-roberto/.env.local .`
   (needed by the test server; NEVER commit them, they are git-ignored).
4. Commit on your own branch (the worktree's branch). Small commits per step: `M08/B2: …`. NO Co-Authored-By, NO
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
