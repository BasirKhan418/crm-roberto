# Handoff: M03 Business Center — part 4 (B6, B7, F1 done)

- Date: 2026-12-01   Branch: milestone/m03-business-center   Tag: none (mid-milestone)
- Last step commits: 76b72af M03/B6, d4435ba M03/B7, 24d1340 M03/F1 (+ progress commits 022cf90, a349234, b2c1bdc; this handoff commit follows)
- Earlier parts:
  - part 1 (`HANDOFF-M03-part1.md`): B1, decisions M03-D1…D11;
  - part 2 (`HANDOFF-M03-part2.md`): B2–B3, D12…D27;
  - part 3 (`HANDOFF-M03-part3.md`): B4–B5, D28…D39.
  - Read all three.

## 1. Status
Partial (part 4).
- **Phase A baseline (this session) was green:** unit 898, int 410, and api + security + 3 browsers 1044 passed / 12 skipped.
- **The backend of M03 is complete (B1–B7). F1 is done.**
- After F1:
  - unit **948** (32 files); int **439** (33 files);
  - api + security + desktop-chrome + mobile-chrome + mobile-safari **1101 passed / 12 skipped / 0 failed**;
  - tsc ok, lint ok.
- **Next step: F2** (`/projects` list + `/projects/[id]` detail), then F3…F6, T1…T7, gate, final handoff.
- This session stopped after F1 to protect context: F2–F6 are the large UI steps.

## 2. Steps
| Step | Status | Commit | Notes |
|---|---|---|---|
| B1 | ✅ | 1068505 | part 1 |
| B2 | ✅ | 63dcd9b | part 2 |
| B3 | ✅ | 916e75c | part 2 |
| B4 | ✅ | c945772 | part 3 |
| B5 | ✅ | 3705cf1 | part 3 |
| B6 | ✅ | 76b72af | time entries, cost rates, profitability |
| B7 | ✅ | d4435ba | sidebar entries, dashboard widgets, client projects |
| F1 | ✅ | 24d1340 | nav, shared components, hooks; 2 root-cause fixes |
| F2 … T7 | ⬜ | | |

## 3. What now exists (exact paths)

### B6 Time entries, cost rates, profitability
- **Models:**
  - `db/models/TimeEntry.ts`: M03 §4.5 plus additive `updatedBy`. Indexes `{companyId, projectId, date:-1}` and `{companyId, userId, date:-1}`.
    - `date` = the calendar day at 00:00 UTC (like all-day items, D21).
  - `User.hourlyCostRate {Number, default null, min 0}`: EUR/h.
  - `Catalogue.costPriceExcludingTax {Number, default null, min 0}`: **cents**, like `priceExcludingTax` (D42).
- **Lib:**
  - `lib/time-entries/rules.ts`: `MIN_ENTRY_HOURS`, `MAX_DAY_HOURS`, `TIME_ENTRY_EDIT_WINDOW_MS` (7 d), `isValidDayString`, `isQuarterHours`, `dayToDate`, `dateToDay`, `businessDay(now, offset)` (Luxembourg), `isTooFarInFuture` (> today+1), `withinEditWindow`, `exceedsDayLimit`.
  - `lib/time-entries/http.ts`: `timeEntryAccessOf(auth)` (canManage = projects:manage).
  - `lib/profitability/compute.ts` (pure, **100 % branches**):
    - `computeProjectProfitability({revenueExclTax, revenueEstimated?, labour: LabourLine[], expensesExclTax, materialsExclTax?, purchasesExclTax?, budgetExclTax?})` → `{revenue, revenueEstimated, labourHours, hoursWithoutRate, labourCost, expenses, materials, purchases, totalCost, margin, marginPct|null, budgetUsedPct|null, missingRates}`;
    - `labourLineCost`. `LabourLine = {hours (per entry), rate|null, count?}`; each entry is rounded once.
  - `lib/profitability/http.ts`: `profitabilityProjectAccess(auth)` (looks up projects:manage, because the route authorizes projectFinancials).
  - `lib/financials/catalogue.ts`: `canViewCatalogueCost(auth)` (catalogue:manage OR projectFinancials:view), `catalogueMarginPct`, `presentCatalogueItem(item, canView)` (adds `marginPct`, strips the cost).
- **Validators:**
  - `validators/time-entry.schema.ts`: `dayString`, create / update / list query (`userId=me|id`, from/to, limit clamped to 100).
  - `validators/profitability.schema.ts`: `projectProfitabilityQuerySchema`, `profitabilityQuerySchema` (groupBy project|client|month, default project), `costRateSchema` (0–10 000, 2 decimals, null clears).
  - `validators/catalogue.schema.ts`: `costPriceExcludingTax` (nullable, ≥ 0) on create and update.
- **Repositories:**
  - `db/repository/time-entry.ts`: `listTimeEntries`, `createTimeEntry`, `updateTimeEntry`, `softDeleteTimeEntry`; type `TimeEntryAccess`.
    - Views carry `date` "YYYY-MM-DD", `cost`, `userName`, `project{_id,number,name}`, `task{_id,title}`, `editable`.
  - `db/repository/profitability.ts`: `getProjectProfitability` (+ `byUser`), `getProfitabilityReport`, `setUserHourlyCostRate`, `NON_REVENUE_INVOICE_STATUSES`, `PROFITABILITY_GROUPS`.
  - `db/repository/company.ts` `listCompanyUsers` also selects `hourlyCostRate`.
- **Routes** (all `company`, classified, id-params, ID_BODIES, feature-off):

| Route | Auth |
|---|---|
| GET /api/time-entries?projectId&userId&from&to&page&limit → `{success, items, pagination, totals{hours, byUser[]}}` | projects:view (own; projects:manage for everyone) |
| POST /api/time-entries `{projectId, taskId?, userId?, date, hours, note?, billable?}` → 201 | projects:edit (other user → projects:manage) |
| PATCH · DELETE /api/time-entries/[id] | projects:edit (own within 7 days, or projects:manage) |
| PATCH /api/settings/users/[id]/cost-rate `{hourlyCostRate}` → `{item:{_id,name,hourlyCostRate}}`, audited | settings:manage + businessCenter |
| GET /api/projects/[id]/profitability?from&to → `{item}` | projectFinancials:view |
| GET /api/profitability?groupBy&from&to → `{success, groupBy, range, items, totals}` | projectFinancials:view |

- **Existing routes changed (additive):**
  - `GET /api/settings/users` returns `hourlyCostRate` only with projectFinancials:view.
  - Catalogue GET / POST / PATCH (`app/api/catalogue/route.ts`, `[id]/route.ts`) add `costPriceExcludingTax` + `marginPct`, stripped without the rights above.
  - Catalogue export is unchanged (no cost).

### B7 Sidebar, dashboard widgets, client projects
- **Page access:** `lib/route-access.ts` `businessCenterModuleForPath()`.
  - `canAccessCrmPath` now covers `/projects`, `/tasks`, `/calendar`, `/documents` (businessCenter + module view) and `/profitability` (projectFinancials:view).
- **Nav items:** `lib/business-center/nav.ts` `BUSINESS_CENTER_NAV`, types `BusinessCenterNavKey`, `BusinessCenterNavItem`.
- **Task repository:** `db/repository/task.ts` gains `listMyDueTasks` and `countMyOpenTasks`.
- **Routes:**

| Route | Class / auth |
|---|---|
| GET /api/sidebar → `{success, items:[{key,url,badge?}]}` (Tasks badge `{open, overdue}` = my tasks; `[]` when the feature is off) | company-self |
| GET /api/dashboard/today-tasks → `{success, items (≤10), total}` | company, tasks:view |
| GET /api/dashboard/upcoming → `{success, items (≤15), total, range}` | company, calendar:view |
| GET /api/clients/[id]/projects (same params as /api/projects) → `{success, items, pagination}` | company, projects:view |

### F1 Navigation and shared building blocks
- **Sidebar** (`components/app-sidebar.tsx`):
  - Renders the Business Center entries from `/api/sidebar` (`hooks/useBusinessCenterNav.ts`, refreshed every minute), after Dashboard.
  - testids `nav-projects|tasks|calendar|documents`.
  - Labels: `projects.entityNamePlural`, `tasks.entityNamePlural`, `calendar.title`, `documents.entityNamePlural`.
  - **`prefetch={false}` on these 4 links until their pages exist** (D48).
- **Components** (`components/business/`):
  - `PriorityBadge`.
  - `DueDateBadge` (+ `dueState()`, Luxembourg days; red overdue, amber ≤ 2 days; always a text label).
  - `MoneyOrHidden` (takes **euros**; `undefined` → nothing, `null` → fallback).
  - `UserAvatarStack` (+ `initials()`).
- **Hooks:**
  - `hooks/business-query.ts`: `buildKey(path, params)` (sorted, empty values dropped, arrays → csv) and `sendBusinessRequest(url, method, body)` (never throws; `{ok, status, data|message, errors}`).
  - `hooks/useProjects.ts` (`projectsKey`, `ProjectListItem`), `useProject.ts` (detail + summary), `useTasks.ts` (`useTasks`, `useTask`, `useTaskSupervision`), `useCalendar.ts` (`useCalendar`, `prefetchCalendar`), `useDocuments.ts` (`useDocuments`, `useShareLinks`), `useTimeEntries.ts`, `useProfitability.ts` (`useProjectProfitability`, `useProfitability`), `useBusinessCenterNav.ts`.

### Root-cause fixes outside M03 code (F1)
- `app/settings/numbering/page.tsx`: the token-insert caret is now restored in a layout effect, and only if the value is unchanged.
  - Before, a late `requestAnimationFrame` collapsed the selection made by the next `fill()`, so the new pattern was **appended** (trace screenshot: `F{YY}/{SEQ:3}F{YY}/{SEQ:5}`).
  - This was the M02 numbering E2E flake watched since B2: **closed**.

### i18n (`lib/i18n/m03-messages.ts`, EN + FR)
- Added `time.*` (errors, validation), `profitability.*` (labels, groupBy, validation), `projects.clientNotFound`, `tasks.due.*`, `tasks.badge.*`, `calendar.title`.
- `validation.costPriceNonNegative` is in `lib/i18n/messages.ts`.
- **Still to add:** the F2–F6 page strings.

### Seed (`scripts/seed-test.ts`; Alpha and Beta, empty for Gamma)
- **Hourly cost rates:** technician 45, manager 60, standard user none.
- **Catalogue:** item 1 has `costPriceExcludingTax` 600 (sale price 1000 → margin 40 %).
- **`timeEntries` `{technician, manager, noRate}`** on the in-progress project:
  - technician 8 h yesterday at 45 (created by the manager);
  - manager 4 h two days ago at 60;
  - standard user 3 h yesterday without a rate.
- **Factories:** `makeTimeEntry` (date "YYYY-MM-DD", `createdAt` override); `makeUser({hourlyCostRate})`; `makeCatalogueItem({costPriceExcludingTax})`.

## 4. Tests
- **Added:**
  - Unit:
    - `tests/unit/profitability/compute.test.ts` (13);
    - `tests/unit/time-entries/rules.test.ts` (25);
    - `tests/unit/business/f1-helpers.test.ts` (12).
  - Integration:
    - `tests/integration/time-entries.test.ts` (11);
    - `tests/integration/profitability/aggregation.test.ts` (10);
    - `tests/integration/business-center/sidebar-dashboard.test.ts` (7);
    - `seed.test.ts` +1.
  - API: `tests/api/profitability.spec.ts`, `tests/api/sidebar-business-center.spec.ts`, `tests/api/dashboard-today.spec.ts`.
  - Feature-off block: +10 calls and "sidebar lists no entry".
- **Security:** 7 new company routes plus 1 company-self route are classified; 4 `[id]` routes are in id-params, and 2 PATCH bodies are in ID_BODIES.
- **Last runs (F1):** unit **948 passed** (32 files); int **439 passed** (33 files); api + security + 3 browsers **1101 passed / 12 skipped / 0 failed**; tsc ok; lint ok.

## 5. Decisions (M03-D40…D49; D1…D39 in parts 1–3)
- **M03-D40, revenue.**
  - Decision: revenue = invoices linked to the project, except status cancelled/credit (neither exists in INVOICE_STATUS yet) and `invoiceKind: "credit_note"` (the M07 field). A project with no linked invoice uses its accepted quotes (`revenueEstimated`).
  - Why: this is the spec's rule, written so that M07's credit notes are excluded from day one.
  - **M07 must change "exclude" into "subtract"** (`REVENUE_INVOICE_FILTER` in `db/repository/profitability.ts`).
- **M03-D41, time-entry rights.**
  - Decision:
    - The worker edits/deletes their own entry within 7 days of creating it; projects:manage can do so at any time.
    - PATCH/DELETE need projects:edit (not delete). Others' entries answer 404 without projects:manage.
    - The project must be visible (D7). A task must belong to the same project.
    - "Future" = after tomorrow, Europe/Luxembourg.
    - The 24 h/day limit is re-checked after the write (our insert is undone, or the update reverted).
  - Why: standard users must fix their own typos, and two concurrent saves must not exceed 24 h.
  - Note: technicians have projects:view only, so they **cannot log time** (the spec's defaults). The F6 UI must hide the inputs for them.
- **M03-D42, units and cost-rate rights.**
  - Decision:
    - `User.hourlyCostRate` is in EUR/h (0–10 000, 2 decimals). `Catalogue.costPriceExcludingTax` is in cents, like `priceExcludingTax`. Catalogue responses add `marginPct`.
    - The cost-rate route needs settings:manage + businessCenter.
    - GET /api/settings/users exposes the rate with projectFinancials:view only.
  - Why: each value uses the units of the record it sits on (catalogue prices are cents; quotes/invoices and budgets are euros).
- **M03-D43, profitability report.**
  - Decision:
    - The report counts only project-linked records of the caller's visible projects.
    - Groups: project, the project's client, or month (Europe/Luxembourg; time entries by calendar day). Groups without activity are omitted.
    - Not paginated: `{success, groupBy, range, items, totals}`.
    - Expenses count every non-deleted linked expense, like the project summary.
  - Why: profitability is project-based, and there are at most a few hundred rows.
- **M03-D44, time-entry list and worker.**
  - Decision: additive `totals {hours, byUser}` on GET /api/time-entries. The worker must be an active, non-revoked user of the company.
  - Why: the F6 weekly totals need the full sum, not one page.
- **M03-D45, sidebar.**
  - Decision:
    - There was no `/api/sidebar` route. Page/nav access stays in `canAccessCrmPath`, extended with the Business Center pages.
    - A new GET `/api/sidebar` (company-self) returns the visible entries plus the Tasks badge. `/api/sidebar/badges` is unchanged.
  - Why: one access rule for the proxy, layouts and sidebar, and the API gives F1 its items and the badge.
- **M03-D46, dashboard widgets.**
  - Decision: `upcoming` = today (Luxembourg) + 7 days, mine (`userFilter`), today's finished appointments dropped, top 15. `today-tasks` = top 10, oldest due first.
  - Why: a "Today" widget must show today's deadlines but not meetings that are already over.
- **M03-D47, client projects.**
  - Decision: `/api/clients/[id]/projects` needs projects:view (not clients:view). The client is checked with scopedFilter (404).
  - Why: the list is project data, and team visibility already applies.
- **M03-D48, sidebar links.**
  - Decision: Business Center entries come after Dashboard, with the Tasks badge blue (open, not overdue) + red (overdue). **No prefetch until the pages exist.**
  - Why: a 404 RSC prefetch kept the network busy, and the M01 dashboard `networkidle` check timed out 3/3. **F5 (last page) should remove `prefetch={false}` and re-run `tests/e2e/regression/m01-screens.spec.ts` on desktop.**
- **M03-D49, numbering caret.**
  - Decision: restore the caret in a layout effect only (see §3).
  - Why: this is the root cause of the watched numbering flake.

## 6. Plan files updated
None yet (done in the final handoff). The final handoff must add the following to 00-GROUND-RULES §5 and the future milestone files (on top of part 2 §6 and part 3 §6):
- **Routes:**
  - `/api/sidebar` (GET, company-self) and `/api/clients/[id]/projects`.
  - `/api/projects/[id]/profitability`.
  - `/api/time-entries/[id]`.
  - Already listed in §5.2: `/api/time-entries`, `/api/profitability`, `/api/settings/users/[id]/cost-rate`, `/api/dashboard/{today-tasks,upcoming}`.
- **Additive fields:** `Catalogue.costPriceExcludingTax` (cents), `TimeEntry.updatedBy`, the time-entry list `totals`, catalogue `marginPct`.
- **M06:** feed `materialsExclTax` / `purchasesExclTax` into `computeProjectProfitability` (`db/repository/profitability.ts` `combine`).
- **M07:** credit notes must be **subtracted** from revenue (D40).
- **M09:** the sidebar Projects label uses `projects.entityNamePlural` (the terminology hook wraps it).

## 7. Known issues & tech debt
- KI-002 and KI-003 are unchanged.
- The numbering E2E flake is **fixed** (D49).
- **Proxy (F2 must do this):** `proxy.ts` `protectedRoutePrefixes` does **not** contain `/projects`, `/tasks`, `/calendar`, `/documents`, `/profitability` yet.
  - The proxy only redirects to login, and only checks `canAccessCrmPath`, for listed prefixes. Add them when the pages are created.
  - `/share/[token]` must stay out of the list (public page). The matcher already skips `/api`.
- Under parallel load, per-user SSE `activity_changed` bursts make the bell and the sidebar badges refetch on every event (seen in traces). Not a failure today; a coalescing debounce would be a cheap M10 hardening.

## 8. Manual QA result
Not run (M00–M02 QA also still pending).

## 9. What the next session must know (F2 design notes, verified in code)
- **Page shell:** pages use `CrmShell` (`components/crm-shell.tsx`, prop `title`), `EmptyState`, `ErrorMessage` (no retry button: add one), `Skeleton`, `useIsMobile` (768 px), and Sheet (desktop) / Drawer (mobile) as in `app/settings/workflows/page.tsx`.
- **i18n pattern:** `const { locale } = useLocale()` + `translate(locale, key, vars)`. Server messages are `__i18n__:`-prefixed; render them with `resolveTranslatedText` / `resolveWorkflowMessage`.
- **Project data:**
  - `ProjectView` = row + `client{_id,name}`, `supervisor`, `team[]`; money is in **euros** (`MoneyOrHidden`).
  - `GET /api/projects` supports `status` (repeated or csv), `clientId`, `supervisorId`, `memberId`, `search`, `dateFrom`/`dateTo`, `sortBy`, `sortOrder`, `page`, `limit` ≤ 100, `cf.*`, `workflowStep`.
  - Status moves: `POST /api/projects/[id]/status {to}` (`lib/projects/status.ts` `allowedProjectStatuses`).
  - Links: `POST|DELETE /api/projects/[id]/links {type: quote|invoice|expense|client_attachment, id}`.
  - Summary: `GET /api/projects/[id]/summary`.
- **Reuse:** `ClientPicker` (`components/quotes/ClientPicker.tsx`: `value`, `onChange`, `onClientSelected`), `CustomFieldsSection entity="project"`, `CustomFieldsFilterBar` + `useCustomFieldFilters`, `WorkflowStepControl`, `useWorkflowStepColumn`. Any dnd-kit board must use `sortableAccessibility` (`components/dnd/sortable-accessibility.ts`, D56).
- **Users for the team picker:** `GET /api/settings/users` needs users:view (managers have it, technicians do not). The Tasks API validates assignees server-side.
- **Money:** catalogue is in cents (`PriceDisplay cents`); projects, profitability, time costs, quotes and invoices are in euros.
- **Tests:**
  - E2E specs go in `tests/e2e/m03/` and use `tests/e2e/fixtures.ts` (`authFile`, `expectNoHorizontalScroll`, `expectToast`, `isMobileProject`, `seedIds`).
  - The a11y pattern is `tests/a11y/m02-settings.a11y.spec.ts`.
  - Run `npx tsc --noEmit` before Playwright. A full api + security + 3-browser run takes about 2–3.5 min. `playwright-report/` appears after failures and breaks `npm run lint`: delete it (gitignored).
- **Still open from M02:** D54 cycle perf budgets, D56 sortableAccessibility, D57 a11y specs. T7 must raise `ICS_RATE_LIMIT_PER_HOUR` in `tests/setup/test-server.ts` when `PERF_SEED=1`.

## 10. Next
Continue M03 from **F2** (`docs/milestones/M03-business-center.md` §6 F2), then F3, F4, F5, F6, T1–T7, gate, final handoff.
