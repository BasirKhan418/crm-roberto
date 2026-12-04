# Handoff: M08 Global construction dashboard

- Date: 2026-12-04   Branch: `milestone/m08-global-construction-dashboard` (from `main` at `ec6077f`)   Tag: `m08-done`
- Last commit: see `git log -1` (the handoff commit). Draft PR #10 (base `main`).
- One session, one file: Phase A, B1 + the golden seed (lead), Wave 1 (B2–B4, F1–F6), Wave 2 (T2–T6), T7 (helper),
  the lead's D18 / D20, the gate and the docs.

## 1. Status
**Done.** Manual QA pending (`handoffs/TESTING-GUIDE-M08.md`, local test server with the golden company; M00–M07 QA
also still pending). Every step B1–B4, F1–F6 and T1–T7 is committed and merged with `--no-ff` after the lead's
review; the 01-TESTING-STRATEGY §8 gate result is in §4.
**What M08 delivers:** one page `/construction` (sidebar "Construction" / "Chantiers", right after Dashboard) where a
manager sees at once, on desktop and phone:
- active / upcoming / delayed projects;
- the team assigned, absent today and available;
- a value-weighted progress bar per project with the planned position;
- delay and material alerts (shortage, delivery risk) that deep-link to the project tab;
- contract, completed work, invoiced, payments received, outstanding and **completed not yet invoiced** (the
  emphasised tile), plus a margin indicator;
- monthly / status / progress charts.

Every money figure comes from the M07 engine (`computeProjectFinancials`) fed with inputs filtered by date, so the
dashboard always agrees with the project Billing tab. Users without `projectFinancials` (technicians, standard users)
get the operational half: the money keys are **absent from the API response**, not hidden. Field staff see only
their own projects. Filters live in the URL (shareable, survive a reload); phones get a chip row and a bottom sheet.
Answers are cached 60 s per company version, and every write path bumps the version.

## 2. Steps
| Step | Status | Commit(s) | By / notes |
|---|---|---|---|
| Phase A | ✅ | – | branch from main `ec6077f`; draft PR #10; baseline tsc 0, unit 3849, int 1777; D1–D11 |
| B1 | ✅ | a0609dd, e8f666a | lead: contract `dashboard-types.ts`, pure `dashboard-calc.ts` on the M07 engine (100 % branches), module key, i18n namespace, widget placeholders; e8f666a = the `monthlySeries` perf rewrite (per-item memoisation, proven equal to the engine snapshots) |
| Golden seed | ✅ | 2089e97 | lead: company "Delta Chantiers" (D11), `scripts/seed-m08-golden.ts` |
| B2, B3 | ✅ | 9984dc7, fd09d0b, 6d0f79a, e417eea → merge 46e7afe | agent A, Wave 1 |
| B4, F1, F2, F5 | ✅ | 647d2b8, fb28b09, a4d338a, 499b1d7, f802bf7, e4646b1, 9f918b4 → merge 7db608f | agent B, Wave 1 |
| F1 follow-up | ✅ | 4510777 → merge 785d136 | agent B: Delayed = `schedule=delayed` (D13), filter changes via `history.replaceState` |
| F3, F4, F6 | ✅ | 397148e, c6fa3e2, 8af2f1d, 15db152 → merge f0f450b | agent C, Wave 1 |
| Wave 1 integration | ✅ | 03dca25, 38dccd0, b78b2b6, 4a498e9 | lead: chart sr-only wrapper, strict spec schema `filters.schedule` (D17), PROGRESS |
| T2, T3, T4 | ✅ | 55aa879, b011723, 67fa9f0, 2865529, 122c7da → merge 8ba106b | agent A, Wave 2 |
| D18 | ✅ | ba6b78c (code, lead), a50ee2d → merge bda3704 (test, agent A) | cost write paths bump the dashboard version |
| D20 | ✅ | d53bcaf | lead: read_only money check moved into the security spec |
| T5 | ✅ | 886c75f, 7150bc9, a7dafb0, 832b6f5, ba24ece → merge 7e64f6b | agent B, Wave 2 (darwin baselines D14, singular counts D21) |
| T6 | ✅ | 7e90b5a, 2676483, ca6d715 → merge 7d22680 | agent C, Wave 2 (language toggle dark contrast) |
| T7 | ✅ | bbec817, af14d3a → merge 9410ddd | perf helper agent; the official perf run + `tests/perf/baseline-m08.json` by the lead (`1d16737`) |
| T1 | ✅ | in B1 / F1 / F3 / B4 commits | unit tests shipped with each step (calc, widgets, query, schema, route access, i18n parity) |
| Gate | `✅` | see §4 | lead, alone |
| TESTING-GUIDE-M08, HANDOFF-M08, plan files | ✅ | the docs commits | docs helper agent, reviewed by the lead |

### How the parallel agents were used
- Same set-up as M07: background agents in their own git worktrees under `.claude/worktrees/`,
  `git merge --ff-only milestone/m08-global-construction-dashboard` first, one shared rules file
  (`M08-AGENT-RULES.md` in the scratchpad, M07 rules + §7–§12 for M08, extended per wave with the lead's decisions),
  ports 3101 / 3102 / 3103 with at most 2 Playwright servers at once, an owned-file list per agent, append-only blocks
  in shared files (`lib/i18n/m08-messages.ts` one const per agent, the security / feature-flag registration rows).
- **The lead** built B1 (the contract and the pure calculator) and the golden seed before any agent started, so the
  three Wave 1 agents worked against a fixed contract and real golden numbers. The lead also rewrote `monthlySeries`
  for perf (e8f666a), and took D18 and D20.
- **Wave 1 (build):**
  - A = B2 + B3 backend (repository, route, cache, listener, invalidation lines in every write path, API spec);
  - B = B4 + F1 + F2 + F5 page shell (route access, sidebar, hook, page, filters, projects table / cards,
    `dashboard-query.ts`);
  - C = F3 + F4 + F6 widgets (KPI tiles, alerts, charts, `dashboard-widgets.ts`); no test server in Wave 1.
  - The widget components were pre-registered as placeholders with their props in B1, so B's page and C's widgets
    never edited the same file.
- **Wave 2 (tests, new files only):** A = T2 / T3 completeness + T4 security (and the D18 cost-invalidation test);
  B = T5 E2E journeys + darwin visual baselines (light / dark, 3 browser projects); C = T6 a11y (+ the
  language-toggle dark contrast fix).
- **Helpers:** one perf helper agent (T7: `seedPerfM08`, budgets, route JS check), one docs agent (this file, the
  testing guide, README / ground rules / M09 / M10 sections).
- **Lead review** of every diff before merging (`--no-ff`): authorizer + feature on the route, companyId only from
  auth, field staff scope, money stripped server-side and never a second money formula outside `dashboard-calc.ts`,
  strict filters, EN + FR, no skipped or weakened tests, shared files only gained rows inside the agent's block.
  After every wave the lead re-ran every suite on fresh servers (CI waits skipped by the user's decision until M09);
  agent reports were never used as proof.
- **Incidents:**
  - Wave 1 lead run: 8 api failures = the strict spec response schema lacked `filters.schedule` (D13 added it to
    the response) → b78b2b6 (D17);
  - one e2e failure under load 21 = KI-004 (m04/import-xlsx quote send toast > 10 s), passed alone with
    `--workers=1`;
  - a click on "Delayed" right after the page settled left the URL unchanged (a pending link prefetch swallowed
    `router.replace`) → filter changes use `window.history.replaceState`;
  - the chart fallback `<table>`s ignored `sr-only`'s 1 px width and widened the 360 px layout to 609 px → wrapped in
    a `<div className="sr-only">`;
  - the api read_only money check and the security spec's read_only role-matrix override raced in the
    single-invocation CI run → D20.

## 3. What now exists (exact paths)
- **API:** `app/api/construction/dashboard/route.ts` — `GET` only, class `company`, no id params.
- **Validation:** `validators/construction-dashboard.schema.ts` (`parseConstructionDashboardQuery(searchParams,
  { allowAsOf })`, strict: unknown keys / prototype keys / repeated keys → 400 `construction.errors.*`).
- **Repository:** `db/repository/construction-dashboard.ts` (`getConstructionDashboard`, `resolveDashboardClock`,
  `stripDashboardMoney`, `dashboardProjectMatch`, `progressMatch`, `DashboardError`); 12 constant queries with
  money, 8 without; > 2,000 filtered projects → 400 `construction.errors.tooManyProjects`.
- **Lib (`lib/construction/`):**
  - `dashboard-types.ts`: response contract `ConstructionDashboardResponse`, `DASHBOARD_MONEY_KEYS`,
    `DEFAULT_DASHBOARD_STATUSES`, `ALL_DASHBOARD_STATUSES`, `DASHBOARD_SORTS`, `DASHBOARD_MONEY_SORTS`,
    `DASHBOARD_DEFAULTS`, `PROGRESS_BUCKETS`, `projectHref()`.
  - `dashboard-calc.ts`: pure, cents, 100 % branches (`computeProjectDashboardFinancials`, `projectSnapshotAt`,
    `projectFlowsBetween`, `computeScheduleStatus`, `materialAlerts`, `delayAlertOf`, `aggregateDashboard`,
    `monthlySeries`, team helpers).
  - `dashboard-cache.ts`: 60 s cache, per-company version `cd:ver:<companyId>`, Redis optional with an in-process
    fallback; `invalidateConstructionDashboard(companyId)` (never throws), `invalidateConstructionDashboardSoon`.
  - `dashboard-listener.ts`: `registerConstructionDashboardListener()` (activity events → version bump; registered
    once by the route).
  - `dashboard-query.ts`: pure page URL ↔ filters ↔ API query helpers (quick toggles, sort, `asOf` pass-through).
  - `dashboard-widgets.ts`: pure tile / alert / chart presentation helpers (100 % branches; never computes money).
- **Invalidation lines** (one `invalidateConstructionDashboard` call after each successful write):
  `db/repository/{project,work-item,progress,amendment,project-billing,material-requirement,purchase-order,assignment,absence,time-entry,expense}.ts`,
  `app/api/invoices/[id]/route.ts`, `app/api/invoices/[id]/payments/route.ts`,
  `lib/payments/finalizeStripeInvoiceCheckoutSession.ts`.
- **Permissions / access:** module key `constructionDashboard` in `lib/permissions.ts` (`PermissionModuleKey`,
  defaults D1), `db/repository/role-matrix.ts` (`ROLE_MATRIX_MODULES`), `app/settings/roles/page.tsx` label;
  `lib/route-access.ts` `/construction` block (construction feature ON AND constructionDashboard:view).
- **Page and components:** `app/construction/page.tsx`; `hooks/useConstructionDashboard.ts` (SWR, refresh 60 s,
  keep previous data); `components/construction/{DashboardFilters,DashboardKpis,KpiTile,DashboardAlerts,DashboardProjects,DashboardCharts}.tsx`
  (charts via `next/dynamic` ssr false); `components/app-sidebar.tsx` (entry after Dashboard, HardHat icon, testid
  `nav-construction`; the Business Center entries now follow it); `components/language-theme-toggle.tsx` (dark-mode
  contrast).
- **i18n:** `lib/i18n/m08-messages.ts`, one new namespace `construction` (nav / title / errors / page / filters /
  table / empty / access / kpi / alerts / charts), EN + FR, parity test; merged in `lib/i18n/messages.ts`.
- **Seed:** `scripts/seed-m08-golden.ts` (`seedM08Golden`, `runM08GoldenSeed`, type `M08GoldenIds`), called by
  `tests/setup/test-server.ts` after `runSeed()`; ids under `m08` in `tests/.seed-ids.json`. `scripts/seed-test.ts`
  exports `SEED_IDS_PATH`.
- **Perf:** `tests/perf/seed-perf.ts` `seedPerfM08` (append only), `tests/perf/perf-ids.ts` (`PERF_M08` + id
  helpers), 2 API budgets + 1 page budget in `tests/perf/budgets.json`, `tests/perf/route-js.ts` (route JS beyond the
  CRM shell, from `.next/diagnostics/route-bundle-stats.json`).
- **No model change and no new index**: every hot query is served by an existing index (`expectIndexUsed` in
  `tests/integration/construction/m08-dashboard-repo.test.ts`).
- **Docs:** `handoffs/TESTING-GUIDE-M08.md`, this file.

### API contract summary (`GET /api/construction/dashboard`)
- **Auth:** `authorizeCompanyRoute({ moduleKey: "constructionDashboard", action: "view", feature: "construction" })`;
  401 without a session, 403 feature off / no view / suspended company. Money: `canViewProjectFinancials(auth)`.
- **Query (all optional, strict):**
  - `period` (`month|quarter|year|custom`) + `year` / `month` / `quarter` / `startDate` / `endDate` (aliases
    `from` / `to`); default = the month of `asOf`;
  - `status` = comma list of `draft|planned|in_progress|on_hold|completed|cancelled` or `all` (every status except
    cancelled; default `planned,in_progress,on_hold`, D3);
  - `supervisorId`, `clientId` (ObjectId); `search` (≤ 100 chars, regex-escaped);
  - `upcomingDays` 1–90 (30); `behindThresholdPts` 1–50 (10); `page` ≥ 1; `limit` 1–100 (20);
  - `sort` `endDate|progressPct|contractualHT|completedNotInvoicedHT|name`, `order` `asc|desc`; a money sort without
    financials → 403 `construction.errors.moneySortForbidden`;
  - `schedule=delayed` (D13: table rows behind / overdue only; KPIs, alerts, charts unchanged);
  - test servers only (`testOverrideEnv() === "test"`): `asOf` (ISO instant) and header `x-no-cache: 1`; elsewhere
    `asOf` is an unknown key → 400.
- **Response:** `{ success, asOf, filters (echo incl. schedule), kpis { projects { activeCount, upcomingCount,
  delayedCount }, team { assignedEmployees, absentToday, available }, money? { contractualHT, completedHT,
  invoicedHT, invoicedInPeriodHT, paymentsReceivedTTC, paymentsReceivedToDateTTC, outstandingTTC,
  completedNotInvoicedHT, remainingToInvoiceOnContractHT, marginIndicator? } }, projects { items[], pagination },
  alerts { delays[], materials[] }, charts { monthly?, statusBreakdown, progressDistribution }, generatedAt, cached }`.
  Money in integer cents, percentages raw with 4 decimals, days `YYYY-MM-DD`. Rows: `projectId, number, name,
  clientName, supervisor {id,name}, status, startDate, endDate, progressPct, expectedPct, scheduleStatus
  (on_track|behind|overdue), teamCount, absentCount, alertsCount, href` + money keys when allowed. Alerts carry
  `projectId` and `href` (`?tab=progress` for delays, `?tab=materials` for materials); ids `delay:<projectId>`,
  `shortage:<requirementId>`, `risk:<poId>:<lineId>`.
- **Without projectFinancials:** `kpis.money`, `charts.monthly` and every row money key are ABSENT (recursive strip as
  the last step); material alerts carry no cost.
- **Field staff** (`technician`, `standard_user`): only their own projects (`accessibleProjectIds`, D9).
- **Cache:** key = company version + filters + money flag + restricted user + `asOf` minute; `cached: true` on a
  hit; TTL 60 s.

## 4. Tests
**Added in M08:**
- Unit: `tests/unit/construction/{dashboard-calc,m08-dashboard-schema,m08-dashboard-query,m08-dashboard-widgets,m08-dashboard-overrides}.test.ts`,
  `tests/unit/i18n/m08-messages-parity.test.ts`, `tests/unit/permissions/m08-defaults.test.ts`,
  `tests/unit/security/m08-route-access.test.ts`, `tests/unit/testing/m08-t7-perf.test.ts`.
- Integration: `tests/integration/construction/{m08-dashboard-repo,m08-dashboard-cache,m08-dashboard-invalidation-paths,m08-dashboard-cost-invalidation,m08-golden-seed}.test.ts`.
- API: `tests/api/m08/dashboard.spec.ts`.
- Security: `tests/security/m08-dashboard-security.spec.ts`; registration rows in
  `tests/security/route-classification.ts` and `tests/api/m02-feature-flags.spec.ts`.
- E2E: `tests/e2e/m08/{dashboard,visual}.spec.ts` (+ `helpers.ts`), 6 darwin baselines
  (`visual.spec.ts-snapshots/construction-dashboard-{light,dark}-{desktop-chrome,mobile-chrome,mobile-safari}-darwin.png`).
- A11y: `tests/a11y/m08-construction-dashboard.a11y.spec.ts`.
- Perf: the M08 rows of `tests/perf/budgets.json`.
- Coverage (vitest thresholds 100 %): `lib/construction/dashboard-calc.ts`, `lib/construction/dashboard-widgets.ts`.

**Gate results (01-TESTING-STRATEGY §8):**
```
Final gate on 1d16737 (app code; unit + int re-run on 3a2f786 after D23, test setup only) (lead, fresh servers per suite, load 1.4–6.7 (uptime per suite in the gate log)):
npm run lint            → exit 0
npx tsc --noEmit        → exit 0
npm run build           → exit 0
npm run test:unit       → 4106 passed (142 files)
npm run test:int        → 1825 passed (114 files) (first gate run: 18 failed in 5 M07 files → root-caused as M08-D23, fixed; then green)
npm run test:api        → 757 passed
npm run test:security   → 1320 passed
npm run test:e2e        → 321 passed / 33 skipped
npm run test:a11y       → 287 passed
CI-identical single server (CI=true npx playwright test --project=api --project=security --project=desktop-chrome
  --project=mobile-chrome --project=mobile-safari --project=a11y) → 2685 passed / 33 skipped (9.3 min)
npm run test:perf       → 47/47 PASS, exit 0 (PERF_SEED=1 server alone; tests/perf/baseline-m08.json)
  M08: dashboard cold (x-no-cache, 2 conn) p95 682 ms (p50 611) · cached p95 33 ms ·
  /construction LCP (Pixel 7, 4x CPU) 682 ms
Route JS (npx tsx tests/perf/route-js.ts) → /construction 192.2 kB gz own (shell 305.4 kB, first load 497.6 kB) beyond the CRM shell (budget 250 kB gz)
Coverage (vitest): dashboard-calc.ts 171/171, dashboard-widgets.ts 94/94 (dashboard-query.ts 171/171)
GitHub CI: not waited on (user decision until M09).
```

## 5. Deviations / decisions (M08-D1…D23)
- **D1, constructionDashboard defaults.** Decision: view for administrator, manager, standard_user, technician,
  read_only (super_admin = administrator); none for secretary and external_accountant; no other action exists. Why:
  M08 §1 gives technicians and other users without projectFinancials the operational half; the money is stripped
  server-side, so view is safe for them (00-GROUND-RULES §4.1 said "–" for standard / technician).
- **D2, units.** Decision: dashboard money is integer cents (like M07), percentages raw with 4 decimals, days
  `YYYY-MM-DD`. Why: the numbers come from the M07 engine in cents; one unit everywhere, no float drift.
- **D3, status filter values.** Decision: the real project statuses `draft|planned|in_progress|on_hold|completed|cancelled`
  ("active" in the spec = `in_progress`); default `planned,in_progress,on_hold`; `status=all` = every status except
  cancelled; cancelled only when listed explicitly. Why: the spec's "active" is not a stored status; filters must
  match the Project enum.
- **D4, K15 and K16 definitions.** Decision: `completedNotInvoicedHT = max(0, W − max(0, I))` per project (advances
  count as invoiced, M08 §10), NOT M07's WNI; `remainingToInvoiceOnContractHT = max(0, CT − invoicedHT)`; the spec's
  `computeProjectFinancials` is named `computeProjectDashboardFinancials` (the name is taken by M07). Why: the client
  wants "completed work not yet invoiced" against everything invoiced; per project then summed so one project's
  over-invoicing never hides another's under-invoicing.
- **D5, asOf and periods.** Decision: `asOf = min(now, end of the selected period)` unless the test-only `asOf` param
  is given (only when `testOverrideEnv() === "test"`, otherwise 400 unknown key); flows (K11, K12) cover
  `[periodStart, min(periodEnd, asOf + 1 ms))`; default period = the current month. Why: a past period shows its
  closing snapshot, a current one shows now; the override is the only way to freeze the golden numbers and must not
  allow time travel in production.
- **D6, completed quantity as of asOf.** Decision: the latest `ProgressEntry.cumulativeQuantity` with
  `recordedAt ≤ asOf`; a work item without any ProgressEntry keeps `WorkItem.completedQuantity` (pre-M07 data); capped
  at the contract (M07-D8). Amendments count from their acceptance (`signing.signedAt`, else `appliedAt`, else always),
  invoices by `date`, payments by `paidAt` (fallback createdAt) with status succeeded. Why: history makes past
  snapshots exact; the fallback keeps pre-M07 projects meaningful.
- **D7, absent today.** Decision: assigned users with an APPROVED absence covering asOf's Luxembourg day (half days
  count). Why: pending requests are not absences; the company works in Luxembourg time.
- **D8, material alerts.** Decision: shortage = required − reserved − consumed (> 0) on requirements not consumed /
  cancelled, for projects active at asOf or starting ≤ 14 days after it (horizon max(14, upcomingDays), Wave 1);
  an open order does NOT cancel the shortage; delivery risk = lines of POs `approved|sent|partially_received` with
  `receivedQty < quantity` and `expectedDeliveryDate > neededBy` ("late") or `< asOf` ("overdue"). Ids
  `shortage:<reqId>` / `risk:<poId>:<lineId>` → testid `cd-alert-material-<id>`. Why: the golden P2 expects both the
  shortage of 30 and the delivery risk.
- **D9, field staff scope.** Decision: technicians and standard users see only their own projects
  (`accessibleProjectIds`, M06-D6); managers, admins and read_only see all. Why: same rule as every other project
  screen.
- **D10, deep links.** Decision: alerts link to the real tab keys `?tab=progress`, `?tab=materials`, `?tab=billing`
  (not "invoicing"). Why: the project page only knows those keys.
- **D11, golden company.** Decision: the M08 §5 dataset lives in a dedicated seeded company "Delta Chantiers"
  (construction on), seeded after the main seed by `scripts/seed-m08-golden.ts`, ids under `m08`, logins
  `<key>@delta.test` / Test1234!. Why: on a single shared server other specs create Alpha projects, which would move
  Alpha's totals; a separate company keeps the golden numbers exact and leaves `seed.test.ts` counts untouched.
- **D12, asOf pass-through on the page.** Decision: `/construction` forwards an `asOf` URL param to the API unchanged
  (only test servers honour it). Why: E2E, a11y, visual and manual QA need the frozen golden view in the browser.
- **D13, schedule=delayed.** Decision: an additive API param filters the project TABLE server-side to behind / overdue
  rows; KPIs, alerts and charts are unchanged; echoed as `filters.schedule`; the Delayed quick filter sends it. Why:
  a client-side filter would only see the current page of 20 rows.
- **D14, visual baselines.** Decision: darwin baselines only for M08 T5 (light + dark, 3 browser projects). Why: same
  as M03 / M04; Linux baselines are generated on the CI image in M09 when CI returns.
- **D15, dark mode in tests.** Decision: dark mode is tested by putting the `dark` class on `<html>`. Why: the
  ThemeProvider forces the light theme and no toggle exists.
- **D16, E2E folder.** Decision: E2E lives in `tests/e2e/m08/` (and API specs in `tests/api/m08/`), not
  `tests/e2e/construction/`. Why: session rule, one folder per milestone like M07.
- **D17, schedule echo in the strict schema.** Decision: `filters.schedule` is part of the response and of the strict
  API spec schema (b011723 / b78b2b6). Why: additive echo of an opt-in parameter.
- **D18, cost write paths bump the version.** Decision: time entry create / update / delete and expense create /
  update / deleteDraft / softDelete / duplicate call `invalidateConstructionDashboard` directly (ba6b78c, test
  a50ee2d). Why: `marginIndicator` (K17) reads those costs; one line each; the stock ledger stays on the TTL (its
  writes run inside a transaction; the requirement and PO paths already bump).
- **D19, bare `__proto__`.** Decision: `?__proto__=1` answered 200 with the default filters is accepted. Why: Next
  drops the key before the handler; the parser (Map + `fromEntries`) would reject it anyway; nothing is exposed.
- **D20, one owner of Delta's read_only row.** Decision: only `tests/security/m08-dashboard-security.spec.ts` reads
  or overrides Delta's read_only role-matrix row (the api read_only money check moved there; a11y audits the no-money
  view as technician e1). Why: api + security + a11y share one invocation in the CI-identical run; a shared mutable
  row would race.
- **D21, singular forms.** Decision: "1 project / person / alert" and FR "1 chantier / personne / alerte", plural FR
  "alertes" (not "alerte(s)"). Why: correct grammar; no existing test asserted these strings.

**Agent decisions accepted:**
- **Wave 1 A (B2 + B3):** cache falls back to an in-process bounded map with in-process versions when Redis is absent
  or fails (warning at most once a minute; same as the M05 planning cache); `from` / `to` accepted as aliases of
  `startDate` / `endDate`; shortage horizon = max(14, upcomingDays); 12 queries with money, 8 without; progress
  history bucketed per month boundary with a binary `$cond` tree, one document per work item (perf).
- **Wave 1 B (B4, F1, F2, F5):** filter changes use `window.history.replaceState` (a pending prefetch swallowed
  `router.replace`); compact table (status under the project, team under the supervisor, dates on two lines, wrapping
  money headers) so the four money columns fit at 1440 px; the Business Center sidebar entries follow Construction.
- **Wave 1 C (F3, F4, F6):** own `KpiTile` (KpiCards puts opacity on text, an axe contrast failure); the team is 3
  tiles (assigned / absent today / available); footnote testids `cd-kpi-remainingToInvoiceOnContractHT`,
  `cd-kpi-invoicedInPeriodHT`, `cd-kpi-paymentsReceivedToDateTTC`, `cd-kpi-marginIndicator`; the alerts panel opens
  on Delays.
- **Wave 2 A (T2–T4):** query keys are collected as own properties (`__proto__` / `constructor` / `toString` → 400
  `unknownParam`); the T2 invalidation-path test runs with the activity listener off so every path proves its direct
  bump.
- **Wave 2 B (T5):** Delta users log in through the real `/api/login` in a spec-local helper (Delta is not in
  `seed.companies`); French is shown by rewriting only the exact `/api/me` answer (never the seeded user's stored
  locale; `/api/me/events` is an SSE stream); phone checks also assert `window.innerWidth` = the device width; the
  "as of / updated at" line is masked in the visual baselines.
- **Wave 2 C (T6):** the language toggle uses `zinc-300` text / `zinc-800` hover in dark mode (`zinc-600` failed AA;
  light unchanged).
- **T7 helper:** `seedPerfM08` is append-only (only the gap to M08 §8 T7 is added: 20,100 work items on the 300 perf
  projects, 2,350 payments, 600 requirements with K18 shortages, 200 open POs with some late / overdue); the cold
  budget runs on 2 connections; route JS is measured beyond the shared CRM shell (M06-D14).

- **M08-D22 — dashboard cold path: progress aggregate in parallel parts + snapshot memo.** Decision: from 20 projects
  on, the ProgressEntry aggregate runs as 4 parallel parts over disjoint project sets (`progressChunks`,
  `PROGRESS_CHUNKS` in `db/repository/construction-dashboard.ts`), and `projectSnapshotAt` is memoised per project
  inputs object and instant (the as-of snapshot is also the period-end snapshot of the flows). The query bound becomes
  ≤ 15 with money from 20 projects on (still constant: the repo test checks 27 and 52 projects give the same count).
  Why: the first official perf run failed the cold budget (p95 1081 ms > 800); a CPU profile showed ~310 ms of Mongo
  wait (one $group over ~240k entries) plus engine rounding; with the parts and the memo a single cold request went
  540 → 310 ms and the official run passed (p95 682 ms). A work item belongs to exactly one project, so the parts give
  exactly the single aggregate's rows (tests/integration/construction/m08-d22-progress-chunks.test.ts); a covering index
  was measured and did not help. The spec's "≤ 12 queries" protects against N+1, which stays true.
- **M08-D23 — frozen test clocks vs Mongoose's stale-heartbeat heuristic.** Decision: a new Vitest setup file
  (`tests/setup/mongoose-fake-clock.setup.ts`, registered in `vitest.config.ts`) keeps `_lastHeartbeatAt` null on the
  default connection in tests. Why: Mongoose reports DISCONNECTED when `Date.now() − _lastHeartbeatAt ≥ 2 × heartbeat`;
  the M07 b5-* / m07-t2-* files freeze Date at 2026-12-04T10:00Z, so once the real clock passed 10:00 UTC any non-frozen
  Date reading made the connection look stale and transactions hit the 10 s buffering timeout with several workers
  (18 failures in 5 files in the first gate run, deterministic, passing with 1 worker). Proof test
  `tests/integration/m08-d23-mongoose-fake-clock.test.ts` fails without the setup file and passes with it. No existing
  test was edited; production code unchanged. This would also have failed CI every day after 10:00 UTC.

## 6. Plan files updated
- `docs/milestones/README.md` §5: M08 ✅ `m08-done`.
- `docs/milestones/00-GROUND-RULES.md` §5: "Built in M08", reusable M08 building blocks, traps learned in M08; §4.1
  `constructionDashboard` defaults row corrected to D1 (standard_user and technician view).
- `M09-modules-plans-industry-templates.md` §2.4, `M10-release-hardening-and-demo.md` §2.3: "Built in M08".
- PROGRESS.md rows: the lead.

## 7. Known issues & tech debt
- **KI-004** (quote send occasionally > 10 s on a loaded runner): unchanged; seen once in the Wave 1 lead run
  (m04/import-xlsx desktop toast at load 21, passed alone `--workers=1`).
- **Linux visual baselines** for `tests/e2e/m08/visual.spec.ts` do not exist yet (darwin only, D14): generate them on
  the CI image in M09 (`--update-snapshots` once).
- **Stock ledger relies on the 60 s TTL:** stock movements (`lib/materials/stock-ledger.ts`, inside a transaction) do
  not bump the dashboard version; reserved / consumed quantities on the material alerts can lag up to 60 s (the
  requirement and PO write paths do bump, D18).
- **New standard invoices linked to a project** refresh the cache only through the activity listener (in-process):
  on several server instances another instance can serve the old answer for up to 60 s. Project invoices (advance /
  progress / final / credit notes), invoice edits and payments bump directly.
- **Query bound (D22):** the dashboard makes up to 15 queries with money from 20 projects on (12 below); M09 / M10
  code that counts queries must use `PROGRESS_CHUNKS`.
- **Perf budget name:** the M07 progress budget is named "M07 progress summary (60 work items, 2,400 entries)", but
  since `seedPerfM08` the perf project `project:perf:0` has 67 work items; the budget still passes, the name is stale.
- `asOf` and `x-no-cache` are test-only: there is no historical "as of" view for users in production (by design, D5).
- No dark-mode switch in the app (D15).
- Inherited from M07 (unchanged): D23 hint, D24 ±1 cent, D26 credit notes dated today, amendment / completion PDFs in
  the request, `/projects/[id]` first-load JS.

## 8. Manual QA result
Not run: `handoffs/TESTING-GUIDE-M08.md` (local test server with Delta Chantiers + optional staging checks of M08 §9;
M00–M07 QA also pending).

## 9. What the next session must know
- **Dashboard money only through `dashboard-calc.ts`**, which feeds the M07 engine (`computeProjectFinancials`) with
  inputs filtered by date. Never write a second contract / completed / invoiced / paid / outstanding formula in a
  repository, route or component; `dashboard-widgets.ts` only formats what the API sent.
- **Every new write path that changes project, work item, progress, amendment, invoice, payment, requirement, PO,
  assignment, absence, time entry or expense data must call `invalidateConstructionDashboard(companyId)`** after the
  write succeeded (never throwing). The activity listener is a second, in-process safety net only.
- **Money keys** are listed in `DASHBOARD_MONEY_KEYS`; a new money field must be added there so the recursive strip
  removes it for callers without projectFinancials.
- **Golden company:** Delta Chantiers (`scripts/seed-m08-golden.ts`, `tests/.seed-ids.json` → `m08`), frozen
  `asOf = 2026-12-15T12:00:00.000Z` via `/construction?asOf=…` or the API param (test servers only). Never mutate its
  records in a spec; only the security spec touches its read_only role-matrix row (D20).
- **Testids:** `cd-page`, `cd-refresh`, `cd-as-of`, `cd-filters`, `cd-filter-{period,status,status-<status>,supervisor,client,search,reset,quick-<active|upcoming|delayed>,open,sheet,apply,chips,chip-<key>}`,
  `cd-kpis`, `cd-kpis-operational`, `cd-kpis-money`, `cd-kpi-<apiKey>` (with `data-value` in raw units),
  `cd-alerts`, `cd-alerts-tab-{delays,materials}`, `cd-alert-delay-<projectId>`, `cd-alert-material-<alertId>`
  (`data-kind`), `cd-alerts-show-all-<tab>`, `cd-projects-table`, `cd-project-cards`, `cd-project-row-<projectId>`,
  `cd-progress-<projectId>` (`aria-valuenow`), `cd-sort-<sort>`, `cd-projects-total`, `cd-page-{prev,next}`,
  `cd-chart-{monthly,status,progress}`, `cd-empty`, `cd-error`, `cd-access-denied`, `nav-construction`.
- **Filters in the URL** are written with `window.history.replaceState` (not `router.replace`), `asOf` is kept.
- **Chart table fallbacks** sit inside a `<div className="sr-only">`; a `<table>` with `sr-only` alone widens a phone
  layout.
- **CI:** waits skipped in M07 / M08 by the user's decision; CI checks return in M09 together with the Linux visual
  baselines.

## 10. Next
M09 (modules, plans, industry templates, `M09-modules-plans-industry-templates.md`), branched from `main` after the
Phase E merge of PR #10. For M09:
- add `constructionDashboard` to the construction module's `moduleKeys` in the module catalogue (it is gated by the
  `construction` feature like the other construction pages) and keep the key string;
- terminology: the dashboard words come from the `construction` namespace of `lib/i18n/m08-messages.ts`;
- generate the Linux visual baselines (M03 / M04 / M08) when CI returns, and wait for CI again.
