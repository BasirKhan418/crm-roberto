# Handoff: M02 Custom Fields, Numbering, Workflows & Company Defaults (part 3)

- Date: 2026-12-01   Branch: milestone/m02-fields-numbering-workflows   Tag: none (mid-milestone)
- Last step commit: 06f7bf6 M02/F2: progress (the part-3 handoff commit follows it)
- Read part 2 (`handoffs/HANDOFF-M02-part2.md`) and part 1 (`handoffs/HANDOFF-M02-part1.md`) first. This file only adds B7, B8, F1 and F2.

## 1. Status
Partial (part 3). B1–B8, F1 and F2 are done and committed, with their tests green. **F3 is next.**
The session stopped on purpose after F2 (context rule). F3 touches 5 forms and 5 lists, so it should start in a fresh context.

## 2. Steps
| Step | Status | Commit | Notes |
|---|---|---|---|
| B1–B6 | ✅ | 8e331db … 21f795a | see parts 1–2 |
| B7 | ✅ | d9d3023 | workflow engine, repository, 5 routes, initial step on create |
| B8 | ✅ | dcc221e | automations (notify users/roles, create_task hook) |
| F1 | ✅ | 682dba8 | settings navigation + overview cards |
| F2 | ✅ | cfae922 | /settings/custom-fields manager |
| F3–F6, T1–T7, Gate, Handoff | ⬜ | – | start at **F3** |

## 3. What now exists (B7–F2, exact paths)

### Models
- `db/models/WorkflowDefinition.ts`: exactly M02 §4.4 (steps, transitions, automations, `createdBy`, `updatedBy`).
  - Indexes: `workflow_company_entity_active` `{companyId, entity, isActive}`, plus the partial unique `workflow_one_active_per_entity` `{companyId, entity}` where `isActive: true` (D25).
- `db/models/Activity.ts`: action enum + `workflow_automation` (add only). `validators/activity.schema.ts` too.

### Lib (pure, client-safe)
- `lib/workflows/constants.ts`:
  - `WORKFLOW_ENTITIES`, `WORKFLOW_STEP_COLORS`, `WORKFLOW_ACTION_TYPES`, `WORKFLOW_STEP_KEY_PATTERN`;
  - `MAX_WORKFLOW_STEPS = 30`, `MIN_WORKFLOW_STEPS = 2`, `MAX_AUTOMATIONS_PER_STEP = 10`, `MAX_WORKFLOW_COMMENT_LENGTH = 1000`;
  - `WORKFLOW_ENTITY_MODULE` (entity → role-matrix module);
  - types `WorkflowDefinitionLike`, `WorkflowStepLike`, `WorkflowTransitionLike`, `WorkflowAutomationLike`, `WorkflowHistoryEntry`.
- `lib/workflows/engine.ts`:
  - `validateDefinition(def)` returns `{ ok }` or `{ ok:false, issues:[{ path, code }] }`. Codes: `workflow.minSteps|maxSteps|invalidStepKey|duplicateStepKey|initialStepCount|finalStepRequired|unknownStep|selfTransition|transitionFromFinal|duplicateTransition|tooManyAutomations`.
  - `canTransition({ def, from, to, role, hasEditPermission, comment })` returns `{ ok, transition }` or `{ ok:false, code: invalidTransition|roleNotAllowed|commentRequired }`.
  - `initialStep`, `findStep`, `effectiveStep(def, stored)` (no step or unknown step → the initial step), `roleMayUse`, and `allowedNextSteps({ def, from, role, hasEditPermission })` (**use this for F6's step control**).
- `lib/i18n/messages.ts`: `getWorkflowStepHeadline(locale, metadata)` plus a `workflow_automation` branch in `getActivityHeadline`.

### Server lib / repositories
- `db/repository/workflow.ts`:
  - `listWorkflows({ companyId, entity?, activeOnly? })`, `getWorkflow`, `getActiveWorkflow(companyId, entity)`;
  - `createWorkflow` (created **inactive** unless `isActive: true`; activation happens in a transaction), `updateWorkflow` (merged definition re-validated; 409 `workflow.stepInUse` when removing a step that records of an ACTIVE workflow are in), `activateWorkflow` (transaction: deactivates the previous one), `deactivateWorkflow`;
  - `transitionRecord({ companyId, scope?, entity, recordId, to, userId, role, hasEditPermission, comment? })`: atomic `$set` + `$push` conditioned on the stored step, AuditLog `workflow.transition`, `emitActivityChanged`, then `runAutomations`;
  - `initialWorkflowFields` / `applyInitialWorkflowStep`. Hooked into `createClient` (`db/repository/client.ts`), `createSupplier` (`db/repository/supplier.ts`), `createQuoteWithNextNumber` (`db/repository/quote.ts`) and `createInvoiceWithUniqueNumber` (`lib/invoice-number.ts`). This covers create, duplicate, quote → invoice conversion and recurrence.
- `lib/workflows/automations.ts`:
  - `runAutomations({ companyId, entity, record:{_id,name}, def, toStep, actorId })` returns `AutomationRun[]`;
  - `registerWorkflowTaskCreator(fn)`: **M03 must register its Task creator here** (it receives `WorkflowTaskRequest`). Until then `create_task` is skipped with reason `task_module_unavailable`.

### Validators
- `validators/workflow.schema.ts`: `createWorkflowSchema` (runs `validateDefinition`; issue paths like `transitions.0`), `updateWorkflowSchema` (strips `entity`), `listWorkflowsQuerySchema`, `workflowIdParamsSchema`, `transitionRecordSchema`, `workflowAutomationSchema`, `addWorkflowIssues`.

### API routes (class `company`, feature `workflows`)
| Method + path | Auth | Response |
|---|---|---|
| GET /api/workflows?entity=&activeOnly= | workflows:view, or entity-module view when `entity` is given | `{ success, items }` |
| POST /api/workflows | workflows:manage | 201 `{ item }` |
| GET /api/workflows/[id] | workflows:view | `{ item }` |
| PATCH /api/workflows/[id] | workflows:manage | `{ item }` |
| POST /api/workflows/[id]/activate, /deactivate | workflows:manage | `{ item }` |
| POST /api/workflows/transition `{entity, recordId, to, comment?}` | entity module **edit** | `{ item: { _id, entity, workflowStep, workflowHistory } }` |

Transition errors (message `__i18n__:workflow.<code>`):
- 400 `commentRequired` (with `errors[0].field = "comment"`);
- 403 `roleNotAllowed`;
- 409 `invalidTransition`, `noActiveWorkflow` or `concurrentChange`;
- 404 `recordNotFound` (also for project/task until M03).

### Pages / components / hooks
- `app/settings/layout.tsx`: nav entries `settings-nav-custom-fields|numbering|workflows|company-defaults`. The nav bar now scrolls horizontally *inside itself* on narrow screens.
- `app/settings/page.tsx`: "Company configuration" link cards `settings-card-*`.
- `lib/route-access.ts` `canAccessCrmPath`: rules for `/settings/custom-fields` (customFields:view + feature), `/settings/workflows` (workflows:view + feature), `/settings/numbering` (settings:manage) and `/settings/company-defaults` (settings:view). It is used by `proxy.ts`, the settings layout and the sidebar. `getSettingsLandingPath` also tries custom-fields and workflows.
- `app/settings/custom-fields/page.tsx`: the F2 manager. It has:
  - tabs `cf-tab-<entity>`;
  - sortable rows with Pointer, Touch and Keyboard sensors (`cf-row-<key>`, `cf-drag-<key>`, `cf-edit-<key>`, `cf-archive-<key>`, `cf-archive-confirm`, `cf-restore-<key>`, `cf-add`, `cf-read-only`);
  - a Sheet on desktop and a Drawer on mobile;
  - Projects/Tasks tabs that show "Available once the Business Center is enabled" while `GET /api/projects` answers 404.
- `components/custom-fields/CustomFieldInput.tsx`: **the F3 component already exists.** It is controlled (`definition, value, onChange, locale, error?, disabled?, idPrefix?`), has `data-testid="cf-input-<key>"`, and translates `customFields.*` error keys.
- `components/custom-fields/CustomFieldDefinitionForm.tsx`: react-hook-form with `createCustomFieldSchema`. It has the options editor (add, move, archive original options, remove new ones), the unit and allowed units, decimals, flags, help texts and a live preview. It also exports `slugifyKey`.
- `hooks/useCustomFields.ts`: SWR `useCustomFields(entity, { includeArchived })`, plus `fetchJson`, `ApiError` and `customFieldsKey`.
- i18n `lib/i18n/m02-messages.ts`:
  - `customFields.ui.*` (all F2 strings);
  - `workflow.*` (error codes), `workflow.entityNames.*` and `workflow.notification.*`.
  - All in EN and FR.

### Seed / tests infrastructure
- `scripts/seed-test.ts`:
  - `SeedCompany.workflows = { quote, supplier }` (empty for Gamma).
  - Alpha and Beta each get an active quote workflow: to_approve (initial) → approved → sent (final). to_approve→approved is allowed for administrator and manager and requires a comment.
  - They also get an active supplier workflow: to_check → validated (administrator and manager).
- `tests/setup/factories.ts`: `makeWorkflowDefinition`, `QUOTE_APPROVAL_STEPS`, `QUOTE_APPROVAL_TRANSITIONS`.
- `tests/security/route-classification.ts`: 5 workflow routes. `tests/security/id-params.ts`: 3 `[id]` routes. `tenant-isolation.spec.ts` `ID_BODIES`: `PATCH /api/workflows/[id]`.

## 4. Tests
**Added**
- Unit: `tests/unit/workflows/engine.test.ts` (47).
- Integration:
  - `tests/integration/workflows/repository.test.ts` (22);
  - `tests/integration/workflows/automations.test.ts` (14);
  - `tests/integration/seed.test.ts` (+1).
- API: `tests/api/workflows.spec.ts` (16). It is Alpha only, and activation is exercised on "project" workflows so the seeded ones stay untouched. `tests/api/m02-feature-flags.spec.ts` gained 7 workflow feature-off checks (Beta).
- E2E: `tests/e2e/m02/custom-fields-settings.spec.ts` (5 tests × 3 browsers).

**Last results (2026-12-01)**
- unit **458 passed** (18 files) · int **308 passed** (21 files)
- api + security **622 passed**
- e2e on 3 browsers **80 passed, 4 skipped** (3× KI-003 + 1 mobile-only)
- tsc ok · lint ok

## 5. Deviations from the plan (Decision / Why). Parts 1–2 have D1–D20.
- **D21, transition authorization.** Decision: `POST /api/workflows/transition` first requires the entity module's **edit** permission (as the plan says), then the workflow role rule. By default a secretary has only `quotes:view`, so a secretary trying to approve a quote gets 403 "Forbidden". The `roleNotAllowed` shape is shown with the seeded supplier workflow, because secretaries have `suppliers:edit`. Why: this follows the plan literally, and the role matrix defaults are fixed.
- **D22, workflows are created inactive.** Decision: `POST /api/workflows` creates the workflow **inactive** unless the body says `isActive: true`. The model default stays true. Why: activating one workflow deactivates the entity's current workflow, so it must be an explicit choice (the F6 Activate button).
- **D23, status codes.**
  - Decision:
    - 403 `roleNotAllowed`;
    - 400 `commentRequired` (field `comment`);
    - 409 for `invalidTransition`, `noActiveWorkflow`, `concurrentChange` and `stepInUse` (field `steps`).
  - Why: an invalid transition depends on the record's current state, so it is a conflict, not a malformed request.
- **D24, records without a step.** Decision: a record with no step, or with a step the active workflow doesn't know, counts as being in the initial step. The history records that initial step as `from`. Why: it covers records created before activation, or carried over from a previous workflow.
- **D25, partial unique index.** Decision: on top of the transaction, a partial unique index `{companyId, entity}` where `isActive: true` guards the "one active workflow" rule. Why: concurrent activations can't leave two active rows. A duplicate answers 409 `workflow.concurrentChange`.
- **D26, initial step on create.** Decision: the create hook writes `workflowStep` and a first history entry `{from:null, to:initial}`. A `workflowStep` or `workflowHistory` sent by the client is always replaced. Why: history starts at creation, and it prevents mass assignment.
- **D27, seed workflows.** Decision: the seeded to_approve→approved transition requires a comment, and the seed also adds an active supplier workflow. Why: the manual QA says the comment is required, and the API spec needs a role that has edit permission but is not listed (D21).
- **D28, project and task workflows.** Decision: project and task workflows can be defined now, but transitions answer 404 until M03. The validator also rejects self-transitions and more than 30 steps. Why: those records don't exist yet, and both checks are basic sanity rules.
- **D29, the bell reads ActivityLog.** Decision: `components/notifications-bell.tsx` reads **ActivityLog** (`/api/activity`), not `Notification`, so every automation notification writes both an ActivityLog entry (`workflow_automation`) and a `Notification` (type `workflow_automation`). This is exactly what the reminder pass does. Why: the bell must show it, and ground rules §10 require the `Notification` model.
- **D30, create_task hook.** Decision: `create_task` goes through `registerWorkflowTaskCreator`; until M03 registers it, the automation is skipped with reason `task_module_unavailable`. An assignee from another company is skipped with reason `assignee_not_in_company`. Why: guessing the Task fields before M03 defines them would be wrong.
- **D31, when automations run.**
  - Decision: automations run on transitions only, not when a record enters its initial step at creation.
  - Recipients are active members: not suspended, not revoked, invitation not revoked.
  - The actor is notified too when they are listed.
  - The `workflow_step_changed` type stays registered but unused.
  - Why: this is the plan's trigger ("enter step" through a transition), with no surprise notifications on every create.
- **D32, F2 uses F3's input.** Decision: F2 builds `CustomFieldInput` (F3 step 1) early, because its live preview needs it. Why: the plan's own F2 says "uses F3's <CustomFieldInput/>".
- **D33, settings navigation.** Decision: the settings nav bar scrolls inside itself on mobile, `getSettingsLandingPath` also tries `/settings/custom-fields` and `/settings/workflows`, and the overview cards use `settings-card-*` testids. Why: 10 tabs don't fit at 360 px, and `settings-nav-*` testids must stay unique.

## 6. Plan files updated
None yet (end of milestone). M03 must know about D30 (`registerWorkflowTaskCreator`) and must add Project and Task to `recordModelFor` (`lib/custom-fields/entity-models.ts`) so that their transitions work. Write this into M03 at the end of M02.

## 7. Known issues & tech debt
KI-002 and KI-003 are unchanged. No new known issue.

## 8. Manual QA result
Not run (milestone in progress).

## 9. What the next session must know
- **F3:**
  - `CustomFieldInput` already exists; build `CustomFieldsSection`, `CustomFieldsFilterBar` and `customFieldColumns`.
  - Lists use the `cf.<key>`, `cf.<key>.min` and `cf.<key>.max` params, filterable definitions only (B3).
  - Exports go to `GET /api/{clients,suppliers,catalogue,quotes,invoices}/export?format=csv|xlsx&locale=&…` (entity module `export`).
  - `useCustomFields(entity)` works for anyone with view on the entity (secretary included).
  - Run the full E2E regression after integrating (currently 80 passed / 4 skipped).
- **F4:** `GET`/`PUT /api/settings/numbering` (part 2). Reuse `lib/numbering/pattern.ts` for the live preview and map error codes to `numbering.<code>`. Seeded Alpha must keep its default formats; run T5(c) on Beta or restore the format (part 2 §9).
- **F5:** see part 2 §9:
  - non-admins get 403 on company-defaults and fall back silently;
  - add `GET /api/quotes/[id]/send` and `GET /api/invoices/[id]/send` returning `previewSendEmailTemplate` for the modal prefill.
- **F6:**
  - The step control reads `GET /api/workflows?entity=<e>&activeOnly=true` (readable with entity view) and offers `allowedNextSteps(...)` for the user's role, with `hasEditPermission` coming from `modulePermissions[<module>].canEdit`.
  - It posts to `/api/workflows/transition`.
  - Records carry `workflowStep` and `workflowHistory` (the detail GETs return lean docs). The users list for "notify users" is `/api/settings/users`.
  - The builder validates client-side with `validateDefinition` and shows server errors with their `path`.
  - Create, then explicitly activate (D22).
- **E2E:** new specs go in `tests/e2e/m02/` and use `tests/e2e/fixtures.ts` (console errors and ≥ 500 fail; 4xx console noise is ignored).
  - Creating records in Alpha is fine.
  - Do not deactivate Alpha's seeded quote or supplier workflows; API specs rely on them.
- **Running Playwright:** run `npx tsc --noEmit` first; don't edit sources during `next build`.
  - Run api + security: `npx playwright test --project=api --project=security`.
  - Run e2e: `npx playwright test --project=desktop-chrome --project=mobile-chrome --project=mobile-safari`.
- **End of milestone:** write `TESTING-GUIDE-M02.md` and the final `HANDOFF-M02.md` (covering parts 1–4), and update the M03 plan file (§6 above).

## 10. Next
Continue M02 from **F3** (`docs/milestones/M02-custom-fields-numbering-workflows.md` §6 F3), then F4, F5, F6, T1–T7, Gate, Handoff.
