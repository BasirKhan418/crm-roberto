# Handoff: M02 Custom Fields, Numbering, Workflows & Company Defaults (part 5)

- Date: 2026-12-01   Branch: milestone/m02-fields-numbering-workflows   Tag: none (mid-milestone)
- Last step commit: 6d90122 M02/T5 (the part-5 handoff commit follows it)
- Read part 4, part 3, part 2 and part 1 first (`handoffs/HANDOFF-M02-part4.md`, `-part3.md`, `-part2.md`, `-part1.md`). This file only adds F6 and T1–T5.

## 1. Status
Partial (part 5). B1–B8, F1–F6 and T1–T5 are done and committed, with every suite green. **T6 is next**, then T7, the gate, the testing guide and the final handoff.
The session stopped on purpose after T5 (context rule): it did F6 plus five test steps, and the final handoff needs a fresh context to cover parts 1–5 accurately.

## 2. Steps
| Step | Status | Commit | Notes |
|---|---|---|---|
| B1–B8, F1–F5 | ✅ | see parts 1–4 | |
| F6 | ✅ | da8353a | workflow builder, step control, Step column + filter, history route |
| T1 | ✅ | 0901c60 | unit; 100 % branch on lib/numbering/** and values.ts |
| T2 | ✅ | 4e0619f | integration: step filter, history, index usage |
| T3 | ✅ | cea0e62 | API contracts: send preview GETs, nextSequence, history, step filter |
| T4 | ✅ | 9238aa7 | security: query/body refs, mass assignment, filter injection |
| T5 | ✅ | 6d90122 | E2E (b) PDF field, (d) approval journey; (a)(c)(e) from F3–F5 |
| T6, T7, Gate, Handoff | ⬜ | – | start at **T6** |

## 3. What now exists (F6–T5, exact paths)

### API (class `company`, already in `tests/security/route-classification.ts`)
| Method + path | Auth | Response |
|---|---|---|
| GET /api/workflows/history?entity=&recordId= | entity module **view**, feature workflows (unknown entity → workflows:view then 400) | `{ success, workflowStep, items: [{ from, to, at, comment, by: { _id, name } \| null }] }`; 404 unknown / other company / project / task; names only of same-company users |
| Existing list routes GET /api/{clients,suppliers,quotes,invoices} and their `/export` | unchanged | **additive** query param `workflowStep=<key>` (D46); 400 `workflow.invalidStepFilter` (field `workflowStep`, full buildValidationError shape) when the key is not a step of the ACTIVE workflow, when there is no active workflow, or when it is repeated. Catalogue ignores it. |

### Server lib
- `lib/workflows/list-filter.ts` (pure): `WORKFLOW_STEP_FILTER_PARAM`, `isWorkflowEntity(entity)`, `workflowStepCondition(def, key)` → `{ workflowStep: key }` or, for the initial step, `{ workflowStep: { $nin: otherKeys } }` (no step / unknown step count as initial, D24); null for an unknown key.
- `lib/custom-fields/route-helpers.ts` `customFieldListConditions` now also appends the step condition (so all 4 lists and all exports get it with no route change).
- `db/repository/workflow.ts` `getRecordWorkflowHistory({ companyId, scope?, entity, recordId })`.
- `validators/workflow.schema.ts` `workflowHistoryQuerySchema`.
- `lib/workflows/builder-draft.ts` (pure): the builder's draft model. Exports `slugifyStepKey`, `uniqueStepKey`, `newDraftStep`, `emptyDraft`, `draftFromWorkflow`, `renameStep`, `setStepKey`, `setInitialStep`, `removeStep`, `hasTransition`, `toggleTransition`, `orderedTransitions`, `draftToPayload`, and the types `WorkflowDraft`, `DraftStep`, `DraftTransition`, `DraftAutomation`. Transitions and automations point to steps by a local uid, so a new step's key can change while typing.

### Pages / components / hooks
- `app/settings/workflows/page.tsx`:
  - tabs `wf-tab-<entity>` (default quote);
  - active card `wf-active-card`, empty state `wf-empty`, inactive rows `wf-row-<id>`;
  - buttons `wf-edit`, `wf-activate`, `wf-deactivate`, confirm `wf-confirm`, create `wf-create`, read-only notice `wf-read-only`;
  - Project/Task note `wf-business-center-note`.
  - The builder opens in a Sheet on desktop and a full-height Drawer on mobile.
  - The users list for "notify users" comes from `/api/settings/users`, only with users:view.
- `components/workflows/WorkflowBuilder.tsx`: form `wf-builder`, names `wf-name-en|fr`.
  - Steps (dnd-kit Pointer/Touch/Keyboard, plus sr-only move up/down): `wf-step-<key>`, `wf-step-label-en|fr-<i>`, `wf-step-key-<i>` (read-only for saved steps), `wf-step-color-<i>`, `wf-step-initial|final-<i>`, `wf-step-remove-<i>`, `wf-add-step`.
  - Matrix cells `wf-transition-<from>-<to>`. Rules `wf-rule-<from>-<to>` with `-role-<role>` and `-comment`.
  - Automations `wf-automation-<i>` (`-step`, `-type`, `-user-<id>`, `-role-<role>`, `-remove`), add button `wf-add-automation`.
  - Preview `wf-stepper`; error summary `wf-errors`; save `wf-save`.
  - It validates with `createWorkflowSchema` before POST/PATCH and maps Zod and server paths to rows.
- `components/workflows/WorkflowStepControl.tsx`: `WorkflowStepControl({ entity, recordId, workflowStep, locale, onChanged?, className? })`.
  - Testids: `wf-control`, `wf-current`, `wf-move`, `wf-next-<key>`, `wf-no-next`, comment dialog `wf-comment` / `wf-comment-error` / `wf-comment-submit`, history `wf-history` / `wf-history-list` / `wf-history-item`.
  - Placed on `app/quotes/[id]/page.tsx` (after StatusChanger), `app/invoices/[id]/page.tsx` (above the printable article, print:hidden), `app/clients/[id]/page.tsx` (under identity) and `app/suppliers/[id]/page.tsx` (under the title).
- `components/workflows/WorkflowStepColumn.tsx`: `useWorkflowStepColumn(entity)`, `WorkflowStepHead` (`wf-col-step`), `WorkflowStepCell` (`wf-cell-step`), `WorkflowStepCardBadge` (`wf-card-step`), `WorkflowStepFilterChip` (`wf-filter`, `wf-filter-all`, `wf-filter-step-<key>`). Lists: `app/clients/page.tsx`, `app/suppliers/page.tsx`, `components/quotes/QuoteTable.tsx`, `components/invoices/InvoiceTable.tsx`.
- `components/workflows/workflow-ui.tsx`: `workflowText`, `resolveWorkflowMessage`, `localizedName`, `STEP_COLOR_CLASSES`, `WorkflowStepBadge`, `WorkflowStepper`.
- `components/custom-fields/CustomFieldsFilterBar.tsx` now also renders the Step chip when the entity has an active workflow.
- `hooks/useCustomFieldFilters.ts` also handles the `workflowStep` param (state name `workflowStep`). Every list already forwarded `appliedKey` / `appendTo`, so lists and exports send it.
- `hooks/useWorkflows.ts`: `useWorkflows(entity)`, `useActiveWorkflow(entity, enabled?)`, `useWorkflowHistory(entity, recordId, enabled?)`, `workflowsKey`, `workflowHistoryKey`, `sendWorkflowRequest`, and the types `WorkflowItem`, `WorkflowHistoryItem`.
- `hooks/useBusinessCenterAvailable.ts`: extracted unchanged from the custom-fields page, which now imports it.
- i18n `lib/i18n/m02-messages.ts`: `workflow.invalidStepFilter` and `workflow.ui.*` (builder, control, column, filter, role names, colours), EN + FR.

### Env vars / npm packages
None.

## 4. Tests
**Added**
- Unit:
  - `tests/unit/custom-fields/values-branches.test.ts`;
  - `tests/unit/numbering/http.test.ts`;
  - `tests/unit/workflows/{list-filter,builder-draft,engine-fallbacks}.test.ts`.
  - Branch coverage is now 100 % on `lib/numbering/pattern.ts`, `lib/numbering/http.ts`, `lib/custom-fields/values.ts`, `lib/workflows/engine.ts` and `lib/workflows/list-filter.ts`.
- Integration:
  - `tests/integration/workflows/step-filter-history.test.ts` (16, through the route handlers, incl. `expectIndexUsed` on step filters);
  - `tests/integration/custom-fields/filtering.test.ts` +1 (`expectIndexUsed` on a cf-filtered client list).
- API:
  - `tests/api/send-preview.spec.ts`;
  - `tests/api/workflow-history.spec.ts`;
  - `tests/api/numbering-next-sequence.spec.ts`;
  - `tests/api/m02-feature-flags.spec.ts` +1 (history).
- Security: `tests/security/m02-security.spec.ts` (46).
- E2E:
  - `tests/e2e/m02/workflows-settings.spec.ts` (F6);
  - `tests/e2e/m02/quote-pdf-custom-field.spec.ts` (T5b);
  - `tests/e2e/m02/workflow-journey.spec.ts` (T5d).

**Last results (2026-12-01, after T5)**
- unit **516 passed** (23 files) · int **325 passed** (22 files)
- api + security + e2e on 3 browsers in one run: **828 passed, 12 skipped**. The skips are 3× KI-003, 1 mobile-only check, 4 desktop-only settings saves (F4/F5), 2 desktop-only builder saves (F6) and 2 desktop-only bell checks (T5d). Security alone: 605 passed.
- tsc ok · lint ok

## 5. Deviations from the plan (Decision / Why). Parts 1–4 have D1–D45.
- **D46, Step filter.**
  - Decision: an additive `workflowStep=<key>` query param on the client, supplier, quote and invoice list routes and their exports, carried by `customFieldListConditions`.
  - The key must be a step of the active workflow; otherwise the route answers 400 `workflow.invalidStepFilter`.
  - The initial step matches records with no step or an unknown step (D24).
  - In the UI, the chip lives in `CustomFieldsFilterBar` and its state in `useCustomFieldFilters`.
  - Why: server-side filtering keeps pagination and totals right, and exports apply exactly the list's filters.
- **D47, history route.** Decision: new `GET /api/workflows/history` (entity view) returns the history with user names. Why: history entries store only user ids, non-admins cannot read `/api/settings/users`, and the popover must show who moved the record.
- **D48, builder form.** Decision: the builder edits a controlled draft (`lib/workflows/builder-draft.ts`) validated with the API's `createWorkflowSchema` (which runs `validateDefinition`) instead of react-hook-form. Why: it is a nested matrix with uid references. The "same Zod schema as the API" rule is kept.
- **D49, step keys.** Decision: saved step keys are read-only in the builder; a new step's key follows its English label until the user types one. Why: records store the key, so renaming a key means removing the step (409 `stepInUse`).
- **D50, Project/Task workflows.** Decision: Project and Task workflows can be edited, with an info note. The `create_task` action is disabled with a note until `/api/projects` exists (`hooks/useBusinessCenterAvailable.ts`). Why: D28, and the plan's "disabled with tooltip until Business Center exists".
- **D51, step control.**
  - Placement: next to the quote StatusChanger; above the invoice's printable document (print:hidden); under the client identity; under the supplier title.
  - Anyone who can view the record sees the control; "Move to" lists only `allowedNextSteps`, otherwise the control shows "No next step for your role".
  - No optimistic update: it shows the server's answer, then refreshes the record and the history.
  - Why: StatusChanger stays untouched, and the invoice PDF/print view stays clean.
- **D52, notify-users picker.** Decision: the picker reads `/api/settings/users` only with users:view; revoked users and external accountants are hidden, and role pickers hide `external_accountant`. Why: external accountants never use CRM screens, and the users route needs users:view.
- **D53, shared test data.**
  - Decision: T5(d) edits the automations of Alpha's seeded quote workflow on desktop-chrome only and restores them in afterAll.
  - The builder's save + activate flow uses a "task" workflow on desktop-chrome only and deactivates it afterwards.
  - Every new spec deletes the quotes and suppliers it creates.
  - Why: the 3 browser projects run in parallel against one seed. The regression specs (`regression/quotes.spec.ts`, `m01-screens.spec.ts`) expect Alpha's seeded quotes `DEV-2026-001…004` on the first page of `/quotes`. Leftover quotes pushed them off page 1 on mobile (seen once in this session, then fixed).

## 6. Plan files updated
None yet (end of milestone). Still pending: M03 must call `registerWorkflowTaskCreator` (D30) and must add Project/Task to `recordModelFor` (`lib/custom-fields/entity-models.ts`). That also enables their transitions and their history route. Write this into `docs/milestones/M03-business-center.md` at the end of M02.

## 7. Known issues & tech debt
- KI-002 and KI-003 are unchanged. No new known issue.
- Tech debt (test data): the regression specs assume seeded records are on the first list page. New specs that create Alpha quotes, suppliers or clients must delete them (D53).

## 8. Manual QA result
Not run (milestone in progress).

## 9. What the next session must know
- **T6 (perf):**
  - Add these 4 budgets to `tests/perf/budgets.json` (`connections` 20, `durationSeconds` 15, `routes[] { name, method, path, class, p95, p99 }`):
    - `GET /api/custom-fields?entity=client` (simple, p95 150 / p99 300);
    - `GET /api/clients?cf.segment=pro&page=1&limit=20` (list, 300 / 600);
    - `POST /api/workflows/transition` (create/update, 300 / 600);
    - `GET /api/settings/numbering` (simple, 150 / 300).
  - Check how `tests/perf/run-latency.ts` handles POST bodies and auth before adding the POST; it may only support GET. If so, add body support minimally or measure the transition with a dedicated loop, and record the decision as D54.
  - A transition can only happen once per record (to_approve → approved). Either prepare many quotes or measure a valid alternation; also a decision.
  - Extend `tests/perf/seed-perf.ts` (company "Perf", 10k clients): add client definitions (`segment` list filterable plus 4 others = 5 custom fields), custom values on the clients, and a quote workflow if the transition is measured.
  - `expectIndexUsed` on the cf-filtered client list is already done (integration, T2).
  - Run: `PERF_SEED=1 npx tsx tests/setup/test-server.ts` in one terminal, then `npm run test:perf`.
- **T7 (a11y):**
  - The `a11y` project exists in `playwright.config.ts` (`testDir: "tests/a11y"`, Desktop Chrome), but the folder does not exist yet. `@axe-core/playwright` is installed.
  - Scan `/settings/custom-fields`, `/settings/numbering`, `/settings/workflows` (also with the builder open), `/settings/company-defaults` and the client form with custom fields (Clients → Add Client). The rule is 0 serious/critical.
  - Keyboard checks:
    - the add-field drawer is fully operable (Tab to `cf-form-submit`, Escape closes);
    - dnd-kit KeyboardSensor reorders (focus `cf-drag-<key>`, Space, ArrowDown, Space; then PUT /api/custom-fields/reorder 200). Restore the order afterwards (Alpha's seeded client field order is relied on by exports).
  - Fix code, not tests, for any violation (e.g. colour contrast in `workflow-ui.tsx`).
  - Use `tests/e2e/fixtures.ts`-style storageState (`authFile("alpha","administrator")`).
- **Gate:** `01-TESTING-STRATEGY.md` §8, the full command (lint, tsc, build, unit, int, api, security, e2e, a11y, perf). Perf needs the perf server running in another terminal.
- **End of milestone:**
  - `docs/milestones/handoffs/TESTING-GUIDE-M02.md`: how to start the app, every login (seed: `<role>@alpha.test` / `<role>@beta.test`, password `Test1234!`; super admin `admin@roby.test` / `Admin1234!`), and click-by-click steps with expected results for every line of M02 §8 manual QA.
  - The final `HANDOFF-M02.md` covering parts 1–5 (D1–D53+).
  - README §5 + PROGRESS.md; the M03 plan update (§6); tag `m02-done`; print the M03 prompt.
- **Running Playwright:** run `npx tsc --noEmit` first; don't edit sources during `next build`. Full run (api + security + 3 browsers) ≈ 2 min.

## 10. Next
Continue M02 from **T6** (`docs/milestones/M02-custom-fields-numbering-workflows.md` §7 T6), then T7, Gate, testing guide, final handoff.
