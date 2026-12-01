# Handoff: M03 Business Center — part 1 (B1 done)

- Date: 2026-12-01   Branch: milestone/m03-business-center (from tag m02-done)   Tag: none (mid-milestone)
- Last step commit: d94badf M03/B1 (+ 2 progress commits)

## 1. Status
Partial (part 1). Phase A baseline was green: unit 516, int 325, api+security+e2e 3 browsers 828 passed / 12 skipped, a11y 20. B1 is done and green. **Next step: B2** (tasks), then B3…B7, F1…F6, T1…T7, gate, handoff.

## 2. Steps
| Step | Status | Commit | Notes |
|---|---|---|---|
| B1 | ✅ | d94badf | unit 841, int 340, api+security 746 |
| B2 … T7 | ⬜ | | |

## 3. What now exists (exact paths)

### Registration (B1.1)
- `lib/permissions.ts`:
  - `PermissionModuleKey` += `projects, tasks, calendar, documents, projectFinancials`;
  - defaults table `BUSINESS_CENTER_LEVELS` + `businessCenterDefaults()`, exactly as 00-GROUND-RULES §4.1 (super_admin = administrator).
- `db/repository/role-matrix.ts` `ROLE_MATRIX_MODULES`, `app/api/me/route.ts` moduleKeys and `app/settings/roles/page.tsx` labels (EN/FR) all gain the 5 modules.
- Feature `businessCenter` (default true) is in:
  - `lib/company-features.ts`, `db/models/Company.ts`;
  - `db/repository/super-admin.ts` normalizer, `validators/super-admin.schema.ts` (optional);
  - `lib/admin-presenters.ts` labels.
- Enums (append-only):
  - `Notification` types: `task_assigned, task_delegated, task_comment, task_due_soon, task_overdue, calendar_reminder, project_assigned`.
  - `Activity`:
    - actions: the same 7;
    - entityType: `project, task, calendar`;
    - `validators/activity.schema.ts` and `ActivityRecord` type updated.
  - `AuditLog`:
    - entityType: `project, task, calendarEvent, document, decision, shareLink, timeEntry`;
    - actions: `linked, unlinked, delegated, commented, version_added, shared, revoked, accessed, emailed`;
    - `db/repository/audit.ts` types updated.

### Models
- `db/models/Project.ts`: exactly M03 §4.1, plus index `{companyId, workflowStep, updatedAt}`.
  - Status enum from `lib/projects/status.ts`.
  - Indexes `project_company_number` (unique) and `project_company_source_quote` (partial unique).
- `projectId` (ObjectId ref Project, default null) and index `{companyId:1, projectId:1}` on `Quote`, `Invoice`, `ClientAttachment`.
- `Expense.projectId` is unchanged (String).
- `CompanySettings.numbering.project` `{pattern default "PRJ-{YYYY}-{SEQ:3}", resetPolicy yearly}`; `DEFAULT_PROJECT_NUMBERING_PATTERN` is in `lib/numbering/pattern.ts`.

### Lib
- `lib/projects/status.ts`: `PROJECT_STATUSES`, `canTransitionProjectStatus(from,to,role)` (codes `project.invalidTransition` / `project.reopenAdminOnly`), `allowedProjectStatuses`, `canDeleteProject`.
- `lib/projects/http.ts`: `projectAccessOf(auth)`, `failureResponse()`, `internalError()`, `readJson()`.
- Financials:
  - `lib/financials/strip.ts`: `stripFinancials(entityType, doc, canView)`. Entity types: `project, projectSummary, task, timeEntry, document, catalogue, user, calendarItem`.
    - Business Center entities: explicit paths plus generic money keys (`isMoneyKey`) at any depth; `customFields` and `workflowHistory` are skipped.
    - catalogue and user: explicit paths only (`costPriceExcludingTax, marginPct` / `hourlyCostRate`).
  - `lib/financials/access.ts`: `canViewProjectFinancials(auth)`.
- `lib/business-center/record-guard.ts`:
  - `businessCenterFeatureDenied(auth, entity)` (403 before body validation);
  - `businessCenterRecordGuard(auth, entity, recordId)` (feature + visibility → 404);
  - `registerBusinessCenterVisibility(entity, check)`: **B2 must register `task`**.
  - Used by `app/api/workflows/{transition,history}/route.ts`.
- `lib/custom-fields/entity-models.ts`: `recordModelFor("project")` → Project. **B2: add `task` → Task.**
- `db/repository/workflow.ts`: the record display name now also falls back to `number` (project) / `title` (task); the select gains `number title`.
- `lib/i18n/m03-messages.ts` (merged in `lib/i18n/messages.ts` after m02). Namespace `projects.*` so far. **Add `tasks.*`, `calendar.*`, `documents.*`, `share.*`, `profitability.*` here.**

### Repository `db/repository/project.ts`
- **Visibility** (`ProjectAccess {userId, role, canManage}`, `projectVisibilityFilter`): see M03-D7 in §5.
- **Records:** `createProject`, `listProjects`, `findVisibleProject`, `getProject`, `updateProject`, `setProjectStatus`, `softDeleteProject`.
  - Numbering uses `nextSequence` with key `project:<YYYY>`, plus `renderNumber`, and retries on duplicate keys.
  - Updates are audited with `recordEntityFieldDiff`.
  - Status moves are optimistic and audited `status_changed`.
- **Summary:** `getProjectSummary` returns `{project, counts{quotes,invoices,expenses,documents,openTasks,upcomingEvents}, links{quotes,invoices,expenses,attachments}, totals{quotesExclTax,invoicesExclTax,expensesExclTax}}`.
  - **`registerProjectSummaryCount("documents"|"openTasks"|"upcomingEvents", fn)`**: B2/B3/B4 register their counters (counts are 0 until then).
- **Links:** `setProjectLink`, `isCompanyProjectId`.
- **Notifications:** `notifyAssigned` sends `project_assigned` (ActivityLog + Notification) to members newly added as supervisor or team, never to the actor.

### Routes (all `company`, feature `businessCenter`, classified + id-params + ID_BODIES)
| Route | Auth |
|---|---|
| GET /api/projects (`status` repeated or comma list, clientId, supervisorId, memberId, search ≤100, dateFrom/dateTo, sortBy, sortOrder, page, limit capped 100, `cf.*`, `workflowStep`) → `{success, items, pagination}` | projects:view |
| POST /api/projects → 201 `{success, item}` | projects:create |
| GET · PATCH · DELETE /api/projects/[id] → `{success, item}` | view · edit · delete |
| POST /api/projects/[id]/status `{to}` | edit |
| GET /api/projects/[id]/summary | view |
| POST · DELETE /api/projects/[id]/links `{type: quote\|invoice\|expense\|client_attachment, id}` | edit |
- Money in every response goes through `stripFinancials`.
- Without projectFinancials, `budget.amountExclTax` cannot be written either.

### Expense
`db/repository/expense.ts` `validateExpenseReferences` now also checks `projectId`, on create and update (M03-D3).

### Seed (`scripts/seed-test.ts`, Alpha and Beta)
- `SeedCompany.projects = {draft, inProgress, completed}`, numbers PRJ-2026-001 (in_progress), 002 (draft), 003 (completed); counter `project:2026` = 3. Gamma gets empty strings.
- **inProgress:**
  - client 3 (`clients[2]`), supervisor = manager, team = technician + standard_user;
  - budget 25 000 / 300 h;
  - linked `quotes.accepted`, `invoices.paid`, `expenses[0]` (string projectId).
- **draft:** client 4.
- **completed:** client 2, supervisor = manager.
- Factory `makeProject` is in `tests/setup/factories.ts`. Assertions are in `tests/integration/seed.test.ts`.

### Tests added
- Unit:
  - `tests/unit/projects/status-transitions.test.ts` (46);
  - `tests/unit/financials/strip.test.ts` (37);
  - `tests/unit/permissions/m03-defaults.test.ts` (242).
- Integration: `tests/integration/projects/repository.test.ts` (14).
- API:
  - `tests/api/projects.spec.ts`;
  - `businessCenter feature off` block appended to `tests/api/m02-feature-flags.spec.ts` (the serial Beta-flag file; keep adding M03 routes to `BUSINESS_CENTER_CALLS` there, never in a parallel file).
- M02 E2E `tests/e2e/m02/custom-fields-settings.spec.ts`: "projects tab manages project fields now that the Business Center exists" (D50 flip).

## 4. Tests (last runs)
- unit 841 passed (26 files) · int 340 passed (23 files) · tsc ok · lint ok
- api + security 746 passed. The first full run failed one new test (feature-off order); after the fix the affected API specs passed 61/61 and security 631/631.
- E2E: not re-run fully since Phase A. Only the changed custom-fields-settings spec ran, on desktop-chrome: 5 passed. Run the full 3-browser E2E at the next step.

## 5. Deviations / decisions (M03-D…)
- **M03-D1, no Redis in tests.**
  - Decision: the test env has no Redis (`REDIS_PASSWORD=""` makes `utils/otp/connectRedis.ts` throw).
    - The cron lock (B3) and the rate limits (B3 ICS, B5 share) use Redis when available.
    - Otherwise the rate limits fall back to an in-process fixed window, and the cron runs unlocked; the conditional `sentAt` update keeps sending idempotent. Wrap Redis calls with a short timeout.
  - Why: E2E (e) and the 429 security tests must run in the test env; production keeps Redis.
  - Perf note for T7: the ICS route's 60 req/h limit would turn a perf run into 429s. Plan: make the limit configurable by env (`ICS_RATE_LIMIT_PER_HOUR`, default 60, in `.env.example`) and raise it only in `tests/setup/test-server.ts` when `PERF_SEED=1`.
- **M03-D2, registering `create_task`.**
  - Decision: register it from a server-only file, `lib/tasks/register-workflow-task-creator.ts`, imported by `app/api/workflows/transition/route.ts` AND by the task routes. Do not import it from `lib/workflows/automations.ts` or `db/repository/workflow.ts`.
  - Why: the automation runs in the transition route's module graph. The M02 integration test "skipped before M03 (task_module_unavailable)" calls `transitionRecord` directly and must stay green.
- **M03-D3, `Expense.projectId` stays a String.**
  - Decision: a 24-hex value must be a non-deleted project of the same company (else the existing 400 "Referenced record not found"). Non-id free text is still accepted (legacy, shown as "unlinked").
  - Why: the existing expense form has a free-text project input and re-sends the stored value on every edit.
- **M03-D4, project numbering storage.**
  - Decision: `numbering.project` is stored in CompanySettings, but it is not exposed in the M02 numbering API/UI.
  - Why: extending `NUMBERING_DOC_TYPES` would change the M02 settings contracts and history enum.
- **M03-D5, seed in both companies.** Decision: the seed adds the Business Center records to Alpha AND Beta (like M02). Why: symmetric isolation and feature-off targets.
- **M03-D6, changing a project's client.** Decision: PATCH `clientId` is allowed only while no quote, invoice, expense or client attachment is linked (409 `projects.clientLocked`). Why: links must stay "same client".
- **M03-D7, project visibility.**
  - Decision: administrator, super_admin, manager, read_only and secretary (and anyone with projects:manage) see every project. Other roles see projects they supervise, are on the team of, **or created**.
  - Why: a standard user who creates a project must not lose it right away (404).
- **M03-D8, expense links.**
  - Decision: linking an expense needs the same company. The same client is required only when the expense has a clientId (supplier costs often have none). A record already linked to another project answers 409 `projects.alreadyLinked`.
  - Why: expenses are supplier-side records.
- **M03-D9, workflow guard on projects/tasks.**
  - Decision: workflow transition and history on project/task records check the businessCenter feature first (403 before body validation), then team visibility (404).
  - Why: workflows must not bypass project visibility or the feature switch.
  - Effect: an unknown project id still answers 404 (the M02 integration assertion stays unchanged).
- **M03-D10, Business Center detection.**
  - Decision: `hooks/useBusinessCenterAvailable.ts` treats any non-OK answer as unavailable (it used to check `status !== 404`).
  - Why: a company with businessCenter off answers 403, and must not see project/task settings as available.
- **M03-D11, `limit` capping.** Decision: `limit` above 100 is clamped to 100 (not 400), like `parseListQuery`. Why: the 01-TESTING §4.3 "limit cap 100" contract.

## 6. Plan files updated
None yet (done in the final handoff).

## 7. Known issues & tech debt
- KI-002 and KI-003 are unchanged.
- The create_task automation option in the workflow builder is enabled now (projects exist), but the creator is only registered in B2. Until then such an automation is skipped with `task_module_unavailable`.

## 8. Manual QA result
Not run (M00–M02 QA also still pending).

## 9. What the next session must know
- **Start B2.**
  - Task model per §4.2. `recordModelFor("task")`.
  - Register the creator (M03-D2), the task visibility (`registerBusinessCenterVisibility("task", …)`) and the summary counter (`registerProjectSummaryCount("openTasks", …)`).
  - Add `project`/`task` to `ACTIVITY_ENTITY_TYPES` in `lib/workflows/automations.ts`, and extend the bell path map `basePathByEntity` in `components/notifications-bell.tsx` (project → `projects`; task → `/tasks`).
  - Task notifications: ActivityLog (entityType `task`) + Notification, like `notifyAssigned` in `db/repository/project.ts`.
- **Response shapes for new routes:** `{success, items, pagination}` / `{success, item}`. Errors use `createI18nKey("<ns>.<key>")`. With a `field`, `failureResponse` returns the `buildValidationError` shape.
- **Integration tests:** use `seedTenant` / `request` / `params` from `tests/integration/custom-fields/helpers.ts` and the `vi.mock("@/utils/middlewares/useMe")` session pattern (see `tests/integration/projects/repository.test.ts`). Factories need real client docs for quotes/invoices.
- **API specs:** contract on Alpha, delete what you create; Beta feature-off goes in the serial `m02-feature-flags.spec.ts` block.
- **Parallel runs:** `tests/api/workflows.spec.ts` activates/deactivates Alpha *project* workflows. Specs creating Alpha projects must not assert `workflowStep === null`.
- **Playwright:** a file filter applies to every project listed, so run `--project=api --project=security` without a file filter for the full suites.

## 10. Next
Continue M03 from **B2** (`docs/milestones/M03-business-center.md` §5 B2).
