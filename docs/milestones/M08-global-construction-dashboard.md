# M08: Global Construction Dashboard

| | |
|---|---|
| Client day | Days 5–6 |
| Addendum | §03 planning and management dashboard + client clarification 3 ("extremely important") |
| Depends on | M07 (progress, amendments, flexible invoicing), M06 (materials), M05 (planning, assignments, absences) |
| Effort | ~5–6 h |
| Branch | `milestone/m08-construction-dashboard` |

## 1. Goal (what the client gets)

A single page `/construction` where a manager **immediately** sees, on desktop and phone:

- active and upcoming projects
- assigned teams and employees (and who is absent)
- a progress bar for each project
- delays and material-availability alerts
- contractual amounts
- completed work value
- invoiced amounts and payments received
- completed work remaining to be invoiced
- global statistics and financial indicators

Every number is clickable and drills down to the project. Technicians and other users without `projectFinancials` see the **operational** half only (projects, teams, progress, delays, material alerts). The money is **removed server-side**, not hidden.

Client wording: *"modern, visual, intuitive and mobile-friendly."*

## 2. Current reality (verified in code)

- The existing financial dashboard is at `app/dashboard/page.tsx` (client component, `DashboardPage`). It uses `hooks/useFinancialDashboard.ts` → `/api/dashboard/financial` → `db/repository/financial-dashboard.ts` (`getFinancialDashboardData`, `getFinancialSmartAlertsData`), with period handling in `lib/financial-periods.ts` (`parseFinancialPeriodSearchParams`, `resolveFinancialPeriod`, `buildFinancialPeriodSearchParams`, `FinancialPeriodKind = month|quarter|year|custom`). **Reuse the period helpers. Do not touch this dashboard.**
- KPI tiles: `components/ui/KpiCards.tsx` (`KpiCard { variant, icon, … }`, default export `KpiCards`). Charts: `components/ui/chart.tsx` (shadcn chart wrapper over Recharts). Existing widgets live in `components/dashboard/*` (`StatCards.tsx`, `financial-overview.tsx`, `financial-period-selector.tsx`). Reuse `financial-period-selector.tsx` for the period control.
- Sidebar gating: `components/app-sidebar.tsx` calls `canAccessCrmPath(url, role, modulePermissions, featureFlags)` from `lib/route-access.ts`, which has one `matchesRoutePrefix` block per area. A `/construction` block must be added there.
- Theme: `next-themes` via `components/providers/theme-provider.tsx`. Use Tailwind tokens (`bg-card`, `text-muted-foreground`, …) and chart CSS variables so dark mode works for free.
- Redis client: `utils/otp/connectRedis.ts` (`setConnectionRedis()`), used by `lib/cron/redis-lock.ts`. Activity bus: `lib/activity-events.ts` (`emitActivityChanged`, `onActivityChanged`).
- Payment model (`db/models/Payment.ts`): `invoiceId`, `amount`, `status`, index `payment_invoice_lookup`. Amounts are **incl. VAT** (what the customer paid).
- Data from previous milestones (canonical names, 00-GROUND-RULES §5): `Project`, `WorkItem`, `ProgressEntry`, `Amendment`, `Invoice` (+ `invoiceKind`, `projectId` from M07), `Payment`, `MaterialRequirement`, `PurchaseOrder`, `ProjectAssignment`, `AbsenceRequest`. **Before coding, open these model files and use the field names that were really implemented.** If a field below differs in name, map it and note it in the PR. Don't rename models.

### 2.1 Built in M03 that this milestone uses (verified at tag `m03-done`; see `handoffs/HANDOFF-M03.md`)

- Project data, statuses (`lib/projects/status.ts`), visibility (`projectVisibilityFilter`, M03-D7) and money stripping (`stripFinancials` + `canViewProjectFinancials`) exist.
- Per-project margins come from `lib/profitability/compute.ts` (`computeProjectProfitability`) fed by `db/repository/profitability.ts`. Labour is rounded per entry in the query (M03-D70); reuse it rather than recomputing.
- Perf: `tests/perf/seed-perf.ts` already holds 300 projects, 20k tasks and 30k time entries for the Perf company. Budget paths accept placeholders (`{{id:<label>}}`, `{{monthFrom}}`, `{{monthTo}}`, M03-D69).

### 2.2 Built in M04 that this milestone uses (verified at tag `m04-done`; see `handoffs/HANDOFF-M04.md`)

- **Work items:** contractual amounts per project = Σ `contractAmountExcludingTax` (integer **cents**, M04-D27) of the project's work items (`deletedAt: null`); serialize them only through `serializeWorkItem(s)` (`lib/projects/serialize-work-item.ts`) so money keys stay absent without projectFinancials. Aggregate in MongoDB on the index `{companyId, projectId, order}`.
- **Sorted list index pattern (D37):** a list sorted by `{createdAt: -1, _id: -1}` needs indexes that END with `_id: -1` (`{companyId, createdAt:-1, _id:-1}`, `{companyId, status, createdAt:-1, _id:-1}`…); otherwise the planner picks `companyId_1` + a blocking in-memory SORT. Assert it with `expectIndexUsed` and "no SORT stage" (see `tests/integration/tenders/indexes.test.ts`).
- **Perf data:** the Perf company has `featureFlags.construction` on, a 2,000-row tender (`{{id:tender:perf:big}}`) and a project with 500 work items (`{{id:project:perf:workitems}}`). M08 must add its 20k work items over the 300 perf projects (append to `seed-perf.ts`). `run-latency.ts` also checks page budgets (`pages` in `budgets.json`, `tests/perf/web-vitals.ts`: LCP, rows-visible time, CLS, long tasks) for the dashboard's mobile LCP.

### 2.3 Built in M05 that this milestone uses (verified at tag `m05-done`; see `handoffs/HANDOFF-M05.md` + parts 1–3)

- **Planning aggregation:** `GET /api/planning` / `db/repository/planning.ts` `loadPlanning` (30 s cache, Redis or in-process, invalidated by assignment, absence, project and work-item writes; `x-planning-cache` header).
  - Reuse `projectProgress`, `isProjectActive/Upcoming/Late` and `availabilityOn` from `lib/planning/build-planning.ts` for the dashboard. Do not re-implement them.
  - The "absent today" rule = an approved absence covering the day (half days = partial).
- **Perf data:** the Perf company has 60 people, 3,000 assignments `assignment:perf:<k>` and 400 absences (`seedPerfPlanning`). The runner supports per-route `headers` (cold reads with `x-no-cache: 1`) and `oneShot` budgets.
- **Money:** planning carries no money without projectFinancials (stripFinancials). Keep the dashboard on the same rule.

### 2.4 Built in M06 that this milestone uses (verified at tag `m06-done`; see `handoffs/HANDOFF-M06.md` + part 1)

- **Material alerts:** `PurchaseOrder.riskFlags` (`overdue`, `short_delivery`, `needed_before_expected`, set by `lib/cron/delivery-risk-pass.ts` every 2 h, scheduler job `delivery-risks`), requirement statuses (M06-D8) and shortages (`lib/materials/overview.ts`: shortage = max(0, required − reserved − consumed − max(0, ordered − received))). `GET /api/projects/[id]/materials/overview` gives per-project totals (money only with `canViewMaterialCost`, M06-D5). Indexes: `PurchaseOrder {companyId, status, expectedDeliveryDate}`, `MaterialRequirement {companyId, projectId, status}` and `{companyId, neededBy, status}`.
- **Costs:** consumed materials feed `computeProjectProfitability` `materialsExclTax` (M06-D11), aggregated in the query with `roundedCentsExpression` (M06-D15).
- **Money rounding (M06-D15):** `lib/money.ts` `roundTo`/`roundMoney` now snap the scaled value to 15 significant digits before rounding, so half-cent ties of products (2.5 × 19.99 = 49.974999… in IEEE doubles) round UP like a person expects; the Mongo expression `roundedCentsExpression()` mirrors it (labour M03-D70, materials M06-D11). Every new money computation uses it; stored (issued) amounts never change.
- **Money visibility:** M06 money (material prices, PO totals) follows `canViewMaterialCost = catalogue:manage OR projectFinancials:view`; the dashboard must strip it with `stripMoney()` (`lib/projects/financial-mask.ts`) the same way.

### 2.5 Built in M07 that this milestone uses (verified at tag `m07-done`; see `handoffs/HANDOFF-M07.md` + part 1)

- **The M07 money helper (reuse it, §3):** `computeProjectFinancials()` in `lib/construction/project-finance.ts`
  (pure, **integer cents**, 100 % branches) gives per project CT (contractual), A (accepted amendments), W
  (completed), ADV / WB / REC, I (invoiced net of credit notes), PAID, INV_TTC, OUT, R (remaining to invoice, can be
  negative: M07-D23) and WNI, plus `perWorkItem`. Its inputs come from `loadProjectFinanceInputs()` →
  `getProjectFinancials()` (`db/repository/project-billing.ts`); `getBillingSummary()` is the Billing tab's view. K7,
  K10, K13–K16 must agree with it for an `asOf` of now; for an earlier `asOf` filter the same inputs by date. Note
  the units: M07 is in cents, the project budget stays in euros (M04).
- **Real field names (map §4 to them):** WorkItem `unitPriceExcludingTax`, `contractQuantity`,
  `originalContractQuantity` (read through `originalQuantityOf()`), `source` (quote | amendment), `completedQuantity`,
  `invoicedQuantity`, `status` (`removed` = inactive). ProgressEntry `cumulativeQuantity`, `cumulativePercent`,
  `recordedAt` (indexes `{companyId, workItemId, recordedAt:-1, _id:-1}` and `{companyId, projectId, recordedAt:-1,
  _id:-1}`). Amendment `status: "accepted"`, `totals.netExclTax` (signed), `signedAt`. Invoice `invoiceKind`, `date`
  (there is no `issueDate`), `totalExcludingTax`, `totalIncludingTax`; indexes `{companyId, projectId, invoiceKind,
  date}` and `invoice_project_timeline`.
- **Credit notes:** `invoiceKind: "credit_note"`, positive amounts with a negative meaning, dated the day they are
  issued (M07-D26). Sum invoices with `lib/invoices/kind.ts` (`signedByInvoiceKind`, `invoiceSign`) — the M03
  financial dashboard, KPIs, profitability and the accountant exports already do (M07/B7).
- **Drill-down tabs:** the project tab keys are `progress`, `amendments`, `billing` (not `invoicing`) and
  `completion`; `billing` is shown only with projectFinancials:view.
- **Perf data:** `seedPerfM07` gives the Perf company's 300 projects 60 work items each, 360k progress entries
  (items of started projects, M07-D28) and 1,500 project invoices; `tests/perf/baseline-m07.json`.

## 3. Read before coding

`00-GROUND-RULES.md` §3, §4.1 (`projectFinancials`, `constructionDashboard`), §6, §7, §11; `01-TESTING-STRATEGY.md` §4, §7; `app/dashboard/page.tsx`; `components/dashboard/financial-period-selector.tsx`, `components/dashboard/StatCards.tsx`; `components/ui/KpiCards.tsx`; `components/ui/chart.tsx`; `hooks/useFinancialDashboard.ts`; `lib/financial-periods.ts`; `db/repository/financial-dashboard.ts` (aggregation style); `lib/route-access.ts`; `components/app-sidebar.tsx`; `lib/activity-events.ts`; `utils/otp/connectRedis.ts`; `lib/cron/redis-lock.ts`; `db/models/{Project,WorkItem,ProgressEntry,Amendment,Invoice,Payment,MaterialRequirement,PurchaseOrder,ProjectAssignment,AbsenceRequest}.ts`; the M05 planning repository (`db/repository/planning.ts` or its real name) and the M07 invoicing summary helper (the function that computes contract / invoiced / remaining per project). **Reuse that helper, don't duplicate formulas.**

## 4. KPI definitions (the contract; tests assert these exactly)

Conventions:
- **HT** = excl. VAT, **TTC** = incl. VAT. Contract, completed, invoiced and remaining-to-invoice are **HT** (construction convention). Payments received and outstanding are **TTC** (cash). The UI labels every money tile "HT" or "TTC".
- `asOf` = end of the selected period (default: now). **Snapshot** KPIs are computed as of `asOf`; **flow** KPIs over `[periodStart, periodEnd)`.
- Rounding: `roundMoney` per project, then sum (`lib/money.ts`). Percentages are rounded to 1 decimal for display; raw values are kept in the API with 4 decimals.
- Excluded everywhere: `deletedAt != null` documents, cancelled invoices, draft invoices, refused/cancelled/draft amendments, projects in status `cancelled` (unless the status filter explicitly asks for them).

| # | KPI (API key) | Kind | Formula | Source |
|---|---|---|---|---|
| K1 | `projects.activeCount` | snapshot | projects with status `active` (or the workflow step mapped to "in progress") and `startDate <= asOf` | Project |
| K2 | `projects.upcomingCount` | snapshot | status in (`planned`, `active`) and `startDate > asOf` and `startDate <= asOf + 30d` (horizon param `upcomingDays`, default 30) | Project |
| K3 | `projects.delayedCount` | snapshot | projects where D1 or D2 below is true | Project, WorkItem |
| K4 | `team.assignedEmployees` | snapshot | distinct `userId` in ProjectAssignment active at `asOf` (`from <= asOf < to or to null`) over filtered projects | ProjectAssignment |
| K5 | `team.absentToday` | snapshot | of K4, users with an **approved** AbsenceRequest covering `asOf`'s date | AbsenceRequest |
| K6 | `team.available` | snapshot | K4 − K5 | – |
| K7 | `money.contractualHT` 💶 | snapshot | Σ projects ( Σ WorkItem `contractQuantity × unitPriceExclTax` where source = quote ) + Σ **accepted** Amendment net HT (additions − removals) accepted at or before `asOf` | WorkItem, Amendment |
| K8 | `money.completedHT` 💶 | snapshot | Σ WorkItems ( `unitPriceExclTax × completedQuantityAsOf` ), where `completedQuantityAsOf` = the cumulative value of the latest ProgressEntry ≤ `asOf` (percent mode → `contractQuantity × pct/100`) | WorkItem, ProgressEntry |
| K9 | `projects[].progressPct` | snapshot | value-weighted: `completedHT / contractualHT × 100` (0 when contract is 0). **Not** the average of item percentages. | derived |
| K10 | `money.invoicedHT` 💶 | snapshot (cumulative ≤ asOf) | Σ issued invoices linked to the project (`invoiceKind` in advance, progress, final, standard) HT − Σ credit notes HT | Invoice |
| K11 | `money.invoicedInPeriodHT` 💶 | flow | same as K10 but `issueDate` in period | Invoice |
| K12 | `money.paymentsReceivedTTC` 💶 | flow | Σ Payment `amount` with status succeeded/paid, `paidAt` in period, for invoices of filtered projects | Payment |
| K13 | `money.paymentsReceivedToDateTTC` 💶 | snapshot | same as K12 but `paidAt <= asOf` | Payment |
| K14 | `money.outstandingTTC` 💶 | snapshot | Σ invoiced TTC (cumulative) − K13 (≥ 0) | Invoice, Payment |
| K15 | `money.completedNotInvoicedHT` 💶 | snapshot | Σ per project `max(0, completedHT − invoicedHT)` (**computed per project, then summed**, so one project's over-invoicing never hides another's under-invoicing) | derived |
| K16 | `money.remainingToInvoiceOnContractHT` 💶 | snapshot | Σ per project `max(0, contractualHT − invoicedHT)` | derived |
| K17 | `money.marginIndicator` 💶 | snapshot | only if M03 basic profitability exists: Σ completedHT − Σ project costs (expenses + received PO cost + time entries × cost rate) ≤ asOf; otherwise omitted | Project costs |
| K18 | `alerts.materials[]` | snapshot | MaterialRequirement with `requiredQty − reservedQty − consumedQty > 0` for projects starting ≤ 14 days after asOf or active ("shortage"); **plus** PurchaseOrder lines not fully received whose `expectedDate > requirement.neededBy` or `expectedDate < asOf` ("delivery risk") | MaterialRequirement, PurchaseOrder |
| K19 | `alerts.delays[]` | snapshot | D1 **overdue**: `endDate < asOf` and progressPct < 100. D2 **behind schedule**: active, and `expectedPct − progressPct > behindThresholdPts` (default 10), where `expectedPct = clamp((asOf − startDate) / (endDate − startDate), 0, 1) × 100` | Project, derived |
| K20 | `charts.monthly[]` 💶 | flow | last 12 months (`buildRollingMonthRanges`): completedHT delta (from ProgressEntry), invoicedHT, paymentsTTC per month | ProgressEntry, Invoice, Payment |
| K21 | `charts.statusBreakdown[]` | snapshot | count of filtered projects per status | Project |

💶 = money field: **omitted entirely** from the response when the caller lacks `projectFinancials.canView` (the key is absent, not `null` and not `0`).

**Filters** (query params, Zod-validated): `period` + `from`/`to` (same as `parseFinancialPeriodSearchParams`), `status` (multi: planned, active, on_hold, completed, cancelled; default `planned,active,on_hold`), `supervisorId`, `clientId`, `search` (project name/number, regex escaped), `upcomingDays` (1–90), `behindThresholdPts` (1–50), `page`/`limit` for the project table (default 20, max 100), `sort` (`endDate|progressPct|contractualHT|completedNotInvoicedHT|name`; money sorts → 403 without financials).
**Drill-down:** every project row and alert carries `projectId` and `href: "/projects/<id>"` (alerts deep-link to the tab: `?tab=materials`, `?tab=progress`, `?tab=invoicing`).

## 5. Golden dataset (hand-computed, used by tests T2/T3/T4)

Fixed clock: **`asOf` = 2026-12-15T12:00:00Z**, company **Alpha**, VAT 17%, period = year 2026.

**P1 "Résidence Les Tilleuls"**: status `active`, start 2026-11-01, end 2026-12-31, client C1, supervisor S1, assignments: S1, E1, E2 (all active).
| WorkItem | contract qty | unit price HT | contract HT | progress ≤ asOf | completed HT |
|---|---|---|---|---|---|
| W1 Étanchéité toiture | 100 m² | 40 | 4,000 | quantity 50 | 2,000 |
| W2 Relevés | 10 u | 300 | 3,000 | percent 100 | 3,000 |
| W3 Installation chantier | 1 forfait | 1,000 | 1,000 | 0 | 0 |
| W4 (amendment A1, accepted 2026-12-01) | 1 | 1,000 | 1,000 | percent 50 | 500 |

Amendment A2 (refused, 700 HT) → ignored.
→ contractualHT **9,000**; completedHT **5,500**; progressPct **61.1** (61.1111).
Invoices: advance 2026-11-05 **2,000 HT**; progress 2026-12-05 **2,500 HT**; credit note 2026-12-10 **200 HT** → invoicedHT **4,300**; invoiced TTC 5,031.
Payments: 2026-11-20 **2,340 TTC**; 2026-12-12 **660 TTC** → received **3,000 TTC**; outstanding **2,031 TTC**.
completedNotInvoicedHT = max(0, 5,500 − 4,300) = **1,200**; remainingToInvoiceOnContractHT = **4,700**.
Schedule: elapsed 44 days of 60 → expectedPct 73.3 → gap 12.2 > 10 → **behind schedule** (D2). Not overdue.
Absence: E2 approved holiday 2026-12-14 → 2026-12-16 → absent today.

**P2 "Bureau Kirchberg"**: status `planned`, start 2027-01-10 (26 days after asOf, inside the 30-day horizon), end 2027-02-28, client C2, supervisor S2, assignment: S2.
WorkItem W5: 1 × 12,000 → contractualHT **12,000**, completedHT 0, invoiced 0.
MaterialRequirement M1 (membrane): required 40, reserved 10, consumed 0, neededBy 2027-01-08 → **shortage 30**. PO-1 line for M1, qty 30, received 0, expectedDate 2027-01-12 > neededBy → **delivery risk**.

**P3 "Maison Weber"**: status `completed`, contract 5,000, completed 5,000, invoiced 5,000 HT, paid 5,850 TTC. **Excluded by the default status filter.**

**Expected default response (status = planned, active, on_hold):**
| KPI | value |
|---|---|
| activeCount | 1 |
| upcomingCount | 1 |
| delayedCount | 1 (P1) |
| assignedEmployees | 4 (S1, E1, E2, S2) |
| absentToday | 1 (E2) |
| available | 3 |
| contractualHT | 21,000 |
| completedHT | 5,500 |
| invoicedHT | 4,300 |
| paymentsReceivedTTC (period 2026) | 3,000 |
| outstandingTTC | 2,031 |
| completedNotInvoicedHT | 1,200 |
| remainingToInvoiceOnContractHT | 16,700 (4,700 + 12,000) |
| alerts.materials | 2 entries (P2 shortage, P2 delivery risk) |
| alerts.delays | 1 entry (P1 behind schedule) |

**With `status=all` (incl. completed):** contractualHT 26,000; completedHT 10,500; invoicedHT 9,300; paymentsReceivedTTC 8,850; completedNotInvoicedHT 1,200 (P3 contributes 0).
**With `supervisorId=S2`:** only P2 → contractualHT 12,000, assignedEmployees 1, delays 0, material alerts 2.
**With period = December 2026:** invoicedInPeriodHT = 2,500 − 200 = **2,300**; paymentsReceivedTTC = **660**; snapshot KPIs unchanged.
**As technician (no `projectFinancials`):** counts, team, progressPct, alerts identical; **no key** from the 💶 list exists anywhere in the JSON (recursive key scan), and `alerts.materials[]` entries have no cost fields.

## 6. Backend steps

### B1: KPI calculator (pure functions)

```
Implement M08/B1. Create lib/construction/dashboard-calc.ts with PURE functions (no DB), using roundMoney/roundQty from lib/money.ts:
- computeWorkItemCompleted({ contractQuantity, unitPriceExclTax, progress: { mode: "quantity"|"percent", value } | null }) → { completedQty, completedHT }
- computeProjectFinancials({ workItems, acceptedAmendments, invoices, creditNotes, payments, asOf }) → { contractualHT, completedHT, progressPct, invoicedHT, invoicedTTC, paymentsToDateTTC, outstandingTTC, completedNotInvoicedHT, remainingToInvoiceOnContractHT }
- computeScheduleStatus({ startDate, endDate, progressPct, asOf, behindThresholdPts }) → { expectedPct, gapPts, overdue, behind }
- aggregateDashboard(projectsComputed[], filters) → totals per section 4 (per-project max(0, …) THEN sum).
Implement EXACTLY the formulas in M08 §4. If the M07 module already exports a per-project invoicing summary (contract/invoiced/remaining), call it from computeProjectFinancials instead of re-implementing, and add a unit test proving both give identical results on the golden dataset.
Tests tests/unit/construction/dashboard-calc.test.ts: every formula with table-driven cases + the full golden dataset of M08 §5 (P1, P2, P3, default and status=all expectations), zero-contract project (progress 0, no division by zero), over-invoiced project (completedNotInvoiced 0 and not negative), credit note larger than invoices (invoiced floor 0), startDate==endDate, asOf before start (expectedPct 0), percent progress > 100 clamped to 100. 100% branch coverage on this file.
Run: npm run test:unit -- tests/unit/construction.
```

### B2: Aggregation repository

```
Implement M08/B2. Create db/repository/construction-dashboard.ts exporting getConstructionDashboard({ companyId, filters, includeFinancials, asOf }).
Rules:
- First pipeline stage is ALWAYS { $match: { companyId: <ObjectId>, deletedAt: null, ...projectFilters } } on Project.
- Load the filtered project ids (projection only) → batch-load WorkItems, latest ProgressEntry per work item ≤ asOf (aggregation: $match {companyId, workItemId $in, recordedAt <= asOf}, $sort, $group $first), accepted Amendments, Invoices (issued, projectId $in), Payments (invoiceId $in), MaterialRequirements, open PurchaseOrders, ProjectAssignments, approved AbsenceRequests covering asOf. Every query has companyId. No per-project queries (no N+1): a constant number of queries regardless of project count (≤ 12).
- Feed the raw data to the B1 pure functions.
- includeFinancials=false: never QUERY prices you don't need where avoidable, and strip all 💶 keys (implement stripFinancialKeys(obj, FINANCIAL_KEYS) recursively and apply it as the last step anyway, belt and braces).
- Project table: paginated after computing (sort in memory is fine up to 2,000 projects; above that, return 400 "Too many projects, narrow the filters"). Each row: { projectId, number, name, clientName, supervisor { id, name }, status, startDate, endDate, progressPct, expectedPct, scheduleStatus, teamCount, absentCount, alertsCount, href, ...money (if allowed) }.
- Add indexes (declared in the schemas): Project { companyId:1, status:1, startDate:1 }, { companyId:1, supervisorId:1 }; WorkItem { companyId:1, projectId:1 }; ProgressEntry { companyId:1, workItemId:1, recordedAt:-1 }; Invoice { companyId:1, projectId:1, status:1 }; Payment { companyId:1, invoiceId:1 }; MaterialRequirement { companyId:1, projectId:1 }; PurchaseOrder { companyId:1, status:1, expectedDate:1 }; ProjectAssignment { companyId:1, projectId:1, from:1 }; AbsenceRequest { companyId:1, status:1, start:1, end:1 }. Add them only if missing; don't drop anything.
Integration test tests/integration/construction/dashboard-repo.test.ts: seed the golden dataset for Alpha AND a copy of it for Beta with different numbers → Alpha results equal M08 §5 exactly for default, status=all, supervisorId=S2, December period, technician (no money keys); Beta data never affects Alpha; query count ≤ 12 (wrap mongoose debug or count via a mongoose plugin in the test); expectIndexUsed on the Project, WorkItem and ProgressEntry queries.
Run: npm run test:int -- tests/integration/construction.
```

### B3: API route + caching + invalidation

```
Implement M08/B3.
1. validators/construction-dashboard.schema.ts: Zod schema for the filters in M08 §4 (period/from/to via the same rules as lib/financial-periods.ts, status as comma list enum, ObjectId regex for supervisorId/clientId, ints with bounds, sort enum). Reject unknown keys (.strict()).
2. app/api/construction/dashboard/route.ts GET: authorizeCompanyRoute({ moduleKey: "constructionDashboard", action: "view", feature: "construction" }); includeFinancials = (await requireModulePermission({ companyId, role, moduleKey: "projectFinancials", action: "view" })).success; money sort without financials → 403. Response: { success: true, asOf, filters, kpis, projects: { items, pagination }, alerts: { delays, materials }, charts: { monthly, statusBreakdown }, generatedAt, cached: boolean }.
3. Cache: lib/construction/dashboard-cache.ts using setConnectionRedis() from utils/otp/connectRedis.ts. Key = cd:<companyId>:<v>:<sha1(filters + includeFinancials + asOf rounded to the minute)> where <v> is a per-company version number stored at cd:ver:<companyId>. TTL 60 s. Invalidation = INCR cd:ver:<companyId> (O(1), no key scans). Call invalidateConstructionDashboard(companyId) from: the onActivityChanged listener for entity types project, workItem, progress, amendment, invoice, payment, materialRequirement, purchaseOrder, projectAssignment, absence (register the listener once in a server-only module imported by the route), AND directly in the M05–M07 repositories' create/update/delete functions (activity events are in-process only and must not be the only mechanism). If Redis is unavailable, compute without the cache (log a warning once per minute) and never fail the request.
4. Register the route in tests/security/route-classification.ts as "company"; it has no id params.
5. Add "constructionDashboard" (and "projectFinancials" if M03 didn't already) to ROLE_MATRIX_MODULES / PermissionModuleKey / getDefaultModulePermissions with the defaults in 00-GROUND-RULES §4.1.
API tests tests/api/construction/dashboard.spec.ts: 401 no cookie; 403 when feature construction is off (Beta); 403 for secretary (no constructionDashboard view); 400 for each invalid filter (bad period, unknown status, bad ObjectId, limit 101, unknown key); 200 admin returns the golden default numbers; technician 200 with no money keys (recursive scan for every key marked 💶); technician sort=contractualHT → 403; cached=true on the second identical call; after posting a ProgressEntry via the M07 API, the next call reflects the change (cached=false, new completedHT).
Run: npm run test:api -- tests/api/construction && npm run test:security.
```

### B4: Sidebar, route access, i18n

```
Implement M08/B4.
1. lib/route-access.ts: add a matchesRoutePrefix(pathname, "/construction") block → isFeatureEnabled(featureFlags, "construction") && hasModuleActionAccess({ role, modulePermissions, moduleKey: "constructionDashboard", action: "view" }). Unit test it with each role default.
2. components/app-sidebar.tsx: add the "Construction" entry (lucide HardHat icon) right after "Dashboard", visible via canAccessCrmPath. Label from i18n key construction.nav.
3. lib/i18n: add namespace "construction" (EN + FR) with every key used by F1–F4: nav, title, subtitle, filters.*, kpi.* (one per K1–K21, with HT/TTC suffixes: "Contractual amount (excl. VAT)" / "Montant contractuel HT", "Payments received (incl. VAT)" / "Encaissements TTC", "Completed work not yet invoiced" / "Travaux réalisés non facturés", "Remaining to invoice" / "Reste à facturer", "Behind schedule" / "En retard sur le planning", "Overdue" / "Délai dépassé", "Material shortage" / "Manque de matériel", "Delivery risk" / "Risque de livraison", "Absent today" / "Absent aujourd'hui"), table.*, alerts.*, empty.*, error.*.
Run: npm run test:unit && npx tsc --noEmit.
```

## 7. Frontend steps

### F1: Data hook and page shell

```
Implement M08/F1.
1. hooks/useConstructionDashboard.ts: SWR keyed by "/api/construction/dashboard?" + URLSearchParams(filters); refreshInterval 60000; revalidateOnFocus true; keepPreviousData true (filters change without flashing). Exports typed response (no "any"); the money fields are optional types.
2. app/construction/page.tsx (client component, same shell pattern as app/dashboard/page.tsx): header (title, subtitle, "as of" timestamp, refresh button data-testid="cd-refresh"), filter bar (F2), KPI section (F3), alerts (F4), projects table/cards (F5), charts (F6). Filters live in the URL (useSearchParams + router.replace) so a filtered view can be shared and survives a reload.
3. States: skeleton (components/ui/skeleton) matching the final layout (no layout shift, CLS < 0.1); empty state (EmptyState) "No active or upcoming projects" with a CTA to /projects (only if the user can create projects); error state (ErrorMessage) with retry; 403 → a friendly "You don't have access" card.
data-testids: cd-page, cd-filter-*, cd-kpi-<apiKey> (e.g. cd-kpi-contractualHT), cd-alert-delay-<projectId>, cd-alert-material-<requirementId>, cd-project-row-<projectId>, cd-chart-monthly, cd-chart-status.
```

### F2: Filters (desktop bar, mobile chips + sheet)

```
Implement M08/F2. components/construction/DashboardFilters.tsx.
- Desktop (≥ md): one row: period selector (reuse components/dashboard/financial-period-selector.tsx), status multi-select (checkbox dropdown), supervisor select (from /api/users or the existing users lookup, company scoped), client select (existing clients lookup with search), search input (debounced 300 ms), "Reset" button.
- Mobile (< md): a horizontally scrollable chip row (overflow-x-auto, snap-x, no page scroll; each chip ≥ 44 px tall touch target) showing active filters + a "Filters" chip that opens a bottom sheet (vaul drawer) with the same controls and an "Apply" button.
- Status chips quick-toggle: Active · Upcoming · Delayed (Delayed = client-side filter on scheduleStatus).
All labels are i18n keys. Keyboard accessible (Radix).
```

### F3: KPI tiles

```
Implement M08/F3. components/construction/DashboardKpis.tsx using components/ui/KpiCards.tsx.
Order (operational first, so technicians see a complete screen):
Row 1 (always): Active projects · Upcoming (≤30 d) · Delayed (red variant when > 0) · Team: assigned / absent today / available.
Row 2 (only if money keys present): Contractual HT · Completed work HT (with a progress ring of completed/contract) · Invoiced HT · Payments received TTC (period) · Outstanding TTC · Completed not yet invoiced HT (amber variant when > 0, the most important money tile; give it the visual emphasis).
- Format money with Intl.NumberFormat(locale, { style: "currency", currency: "EUR", maximumFractionDigits: 0 }) on tiles and 2 decimals in tooltips/table.
- Each tile is a button: clicking applies a filter or scrolls to the relevant section (Delayed → filters table to delayed; Completed not invoiced → sorts table by completedNotInvoicedHT desc).
- Layout: grid-cols-2 at 360 px, grid-cols-3 md, grid-cols-4/6 xl. Numbers never overflow (use tabular-nums, truncate with title attribute).
- If money keys are absent, do NOT render row 2 at all (no "€0", no locks).
```

### F4: Alerts panel

```
Implement M08/F4. components/construction/DashboardAlerts.tsx.
Two tabs (Radix tabs): "Delays" (overdue first, then behind schedule sorted by gap) and "Materials" (shortage and delivery risk, sorted by neededBy). Each alert row: severity icon + text label (never colour only), project name, short reason ("Expected 73%, actual 61%", "30 m² membrane missing, needed 08/01, delivery 12/01"), relative date, and a link to /projects/<id>?tab=… (data-testid as F1). Count badges on tabs. Empty state per tab ("No delays 🎉" without emoji in FR/EN keys; keep it textual). On mobile the panel sits directly under the KPIs, collapsed to the first 3 alerts with "Show all".
```

### F5: Projects table / cards with progress bars

```
Implement M08/F5. components/construction/DashboardProjects.tsx using @tanstack/react-table on desktop (reuse components/data-table.tsx patterns) and a card list on mobile (< md).
Columns: Project (number + name + client), Supervisor (avatar + name), Dates (start → end), Team (n, with "1 absent" badge), Progress (bar: filled = progressPct, thin marker = expectedPct; colour by scheduleStatus: on track/behind/overdue; text "61% / plan 73%" for screen readers via aria-valuenow and aria-label), Status badge (StatusBadge), and, if money is allowed: Contract HT, Completed HT, Invoiced HT, Not invoiced HT.
Row click → router.push(href). Sorting via API sort param (money sorts hidden without financials). Pagination (20 per page). Mobile card: name, client, progress bar, dates, team chip, alerts chip, and if allowed one line "Not invoiced: €1,200". Must not create horizontal page scroll at 360 px.
```

### F6: Charts

```
Implement M08/F6. components/construction/DashboardCharts.tsx with components/ui/chart.tsx (Recharts).
1. Monthly chart (only with money): composed chart over 12 months, bars = completed work HT and invoiced HT, line = payments TTC; legend; tooltip with formatted currency; responsive container height 260 (220 on mobile). data-testid cd-chart-monthly.
2. Status breakdown (always): donut or horizontal bar of project count per status with text labels. data-testid cd-chart-status.
3. Progress distribution (always): projects bucketed 0–25/25–50/50–75/75–100/100%.
Use chart CSS variables so light and dark themes both have ≥ 3:1 contrast for marks. Charts are lazy-loaded (next/dynamic, ssr false) below the fold to keep LCP fast. Provide an accessible table fallback (visually hidden) for each chart.
```

## 8. Test steps

| ID | Layer | What |
|---|---|---|
| T1 | Unit | `dashboard-calc.test.ts` golden + edge cases (100% branches); `route-access` `/construction` per role; filter schema |
| T2 | Integration | repo golden dataset (default, status=all, supervisor, December, technician), cross-company isolation, ≤ 12 queries, indexes used, cache version bump on each mutation path |
| T3 | API | `tests/api/construction/dashboard.spec.ts` as in B3 (401/403/400/200, money stripping, cache, freshness after a progress post) |
| T4 | Security | route classified `company`; tenant matrix: Beta admin with Alpha's `supervisorId`/`clientId` filters returns zeros and no Alpha names; recursive scan: technician, standard_user and read_only-without-financials responses contain no 💶 keys; Gamma (suspended) → 403 |
| T5 | E2E | `tests/e2e/construction/dashboard.spec.ts` on desktop-chrome, mobile-chrome, mobile-safari: (1) admin opens /construction, sees golden tile values (formatted FR + EN), clicks "Delayed", table shows P1 only, clicks the row → lands on /projects/P1; (2) alerts tab Materials shows P2 shortage + delivery risk, link opens ?tab=materials; (3) the filter supervisor=S2 persists in the URL after reload; (4) technician sees row 1 tiles and the table with no money columns and no monthly chart; (5) mobile: chips scroll horizontally, the filter sheet opens/applies, no page horizontal scroll, cards render; (6) dark mode toggle: screenshot both themes. Visual snapshots desktop + mobile. |
| T6 | A11y | axe on /construction (admin, technician, desktop + mobile, light + dark): 0 serious/critical; progress bars expose aria-valuenow; keyboard: Tab reaches filters → KPI tiles → alerts → rows; Enter on a row navigates |
| T7 | Perf | extend `tests/perf/seed-perf.ts` with 300 projects × ~67 work items (20k), 60k progress entries, 1,500 invoices, 2,000 payments, 600 material requirements, 200 POs, 900 assignments, 150 absences; add budgets for `GET /api/construction/dashboard` (cold: cache disabled with header `x-no-cache: 1` honoured only when NODE_ENV=test) **p95 ≤ 800 ms**, and cached p95 ≤ 150 ms; LCP < 2.5 s on Pixel 7 emulation with 4× CPU; route JS < 250 kB gz |

Seed extension: add the golden dataset of M08 §5 to `scripts/seed-test.ts` (Alpha, with the fixed asOf passed to the API via an `asOf` query param that is accepted **only** when `NODE_ENV=test`), and record P1/P2/P3/S1/S2/E1/E2 ids in `SEED_IDS`.

## 9. Manual QA checklist

- [ ] As admin on desktop: every tile matches the numbers of 2 real staging projects, checked by hand against their quotes, progress entries and invoices.
- [ ] Record a progress entry on a project → within a minute (or on refresh) completed work and "not yet invoiced" change.
- [ ] Issue a progress invoice → "not yet invoiced" drops by the invoiced HT amount.
- [ ] Record a payment → payments received and outstanding change.
- [ ] Log in as technician → no euro amount anywhere on the page, and none in the network tab response.
- [ ] Phone (real device): open /construction, scroll the chips, open filters, open a project from a card.
- [ ] Switch FR/EN and light/dark: labels say HT/TTC correctly, charts are readable.
- [ ] Turn the construction module off for the company (Super Admin) → the menu entry disappears and the API returns 403.

## 10. Pitfalls

- **Progress % is value-weighted** (completed HT / contract HT), not the average of item percentages.
- Compute `completedNotInvoiced` **per project then sum**. Summing totals first hides under-invoicing.
- Credit notes reduce invoiced amounts; advance invoices **count** as invoiced (they are deducted inside later progress invoices by M07, not here).
- Payments are TTC, contract is HT. Never subtract one from the other without converting (outstanding uses invoiced **TTC**).
- Don't use `Invoice.userId`-based scoping. After M01 everything is `companyId`.
- Activity events are in-process only (multiple server instances don't share them). Always bump the cache version directly in repositories too.
- Hidden money in the UI alone is a **failure**: the API must not send it.
- Don't modify `app/dashboard/*`. The financial dashboard stays as is.
- The `asOf` override is test-only. Never accept it in production (it would allow time-travel views of permissions-sensitive data).

## 11. Gate

01-TESTING-STRATEGY.md §8, all green, plus the golden-number tests (T1–T3) and the perf budget in T7. Tag `m08-done`.
