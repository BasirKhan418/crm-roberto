# Handoff: M06 Materials & supplier orders, photos, project communication: part 1 (mid-milestone)

- Date: 2026-12-02   Branch: `milestone/m06-materials-photos-comms` (from `main` at `c811523`)   Tag: none (mid-milestone)
- Last commit: see `git log -1`; the step commits are listed in §2. Draft PR #8 (base `main`) runs CI on the branch.
- Why a part 1: the session ran Phase A, B1, the quota core, Wave 1 (three agents: B2–B6), B7 routes and F5, and
  integrated Wave 1. Stopping here protects context before Wave 2 (02-SESSION-PROMPTS §3.2).

## 1. Status
**Partial (part 1).** The backend of M06 (B1–B7) and F5 are built, merged into the branch and integrated. Every agent
branch has been reviewed by the lead and merged with `--no-ff`. **Next step: Wave 2 (F1 + F2 agent A, F3 agent B,
F4 agent C), then Wave 3 (T1–T6), Wave 4 (T7, T8, gate), handoff, merge.**
- Main: PR #7 (deploy fix + the approved deterministic race test) is merged (`c811523`); main CI 46923780574 green.

## 2. Steps
| Step | Status | Commit(s) | Notes |
|---|---|---|---|
| Phase A | ✅ | – | main was red (timing race in the M03 document-version test); PR #7 held the approved barrier fix; merged |
| B1 | ✅ | 06093ee | lead; models, keys, access, mask, storage, i18n, seed |
| pre (quota core) | ✅ | 46a03d1 | lead; D9 |
| B2 | ✅ | eae8b03 | agent A; stock ledger |
| B3 | ✅ | 783cdeb | agent A; materials & requirements API |
| B4 | ✅ | 100abfa | agent A; purchase orders, delivery-risk cron, profitability feed |
| B5 | ✅ | f1081bc, ba1e4b2, b1eaacd | agent B; media, HEIC, worker, timeline |
| B6 | ✅ | 30b5de0, ddb2ac1, 373ba14 | agent C; threads, external portal, transcription, digest |
| B7 | ✅ (routes + UI) | 468b64f (+ F5 7bb902a) | lead; admin quotas route, settings usage route |
| Wave 1 integration | ✅ | 9f8915a, c66ae02, 011b48b, 3dd8b29, 70a90ba | lead; merges, transcription worker, timeline index hint |
| F5 | ✅ | 7bb902a | lead; admin "Options & quotas" card, /settings usage card |
| F1–F4 | ⏳ | – | Wave 2 |
| T1–T8, gate | ⏳ | – | Waves 3–4 |

### How the parallel agents were used (Wave 1)
- One shared rules file (it lived in the session scratchpad; its content is summarised in §9 so the next lead can
  rewrite it): hard rules, project rules, worktree setup, test-server ports (3101 / 3102 / 3103, at most 2 servers at
  once), the report format, and the lead decisions D2, D5, D8, D10, D11.
- **Agent A:** B2 → B3 → B4 (3101). **Agent B:** B5 (3102). **Agent C:** B6 (3103, only when < 2 servers ran).
- Each agent owned an explicit file list, appended registration rows in `// M06/B<n> (agent X)` blocks and never
  edited an existing test. Every agent reported RAW final runs (production build): A unit 2640 / int 863 / api 566 /
  security 1022; B unit 2575 / int 844 / api 514 / security 959; C unit 2535 / int 879 / api 533 / security 990.
- **Trap found:** the Agent tool created the worktrees from `main`, not from the branch tip. All three agents noticed and
  fast-forwarded to `46a03d1` before working. Next waves: tell agents to run `git merge --ff-only <branch tip>` first.
- **Lead review** of each diff: authorizer on every route (agent C's routes go through `lib/chat/http.ts` gates;
  public routes through `externalGuard`), every query company-scoped (checked line by line), no findById, no
  `String(error)`, no skips, no top-level `sharp` import, existing shared files only received additions (registration
  rows, the AuditLog enum, indexes), vercel.json untouched.
- **Merge conflicts resolved by the lead:** AuditLog entity enum + `db/repository/audit.ts` type (union of
  `material`, `materialRequirement`, `purchaseOrder`, `projectMedia`), index additions in StockMovement / ProjectMessage
  (kept all), the four registration lists (kept every block; no duplicate keys: 300 classified routes, 133 id params).

## 3. What now exists (exact paths)
### Models (B1 + agents' additive changes)
- `db/models/{Material,StockMovement,MaterialRequirement,PurchaseOrder,ProjectMedia,ProjectThread,ProjectMessage,ExternalParticipant,CompanyUsage}.ts` (M06 §4).
  - PurchaseOrder extras: `submittedBy/submittedAt/rejectedReason/notifiedRiskFlags/createdBy/updatedBy`; index `{companyId, createdAt:-1, _id:-1}`.
  - ProjectMedia extras: `processingError`; unique partial `project_media_original_key` + agent B's list index (`project_media_captured`).
  - StockMovement (agent A): fields `fromReservedQty`, `mediaId`; indexes `stock_movement_material_history`, `stock_movement_project_timeline` (B).
  - ProjectMessage: `{companyId, threadId, createdAt:-1, _id:-1}` + unique partial `project_message_attachment_key` (C), `project_message_timeline` (B).
  - ProjectThread: `{companyId, projectId, lastMessageAt:-1, _id:-1}` (C). ExternalParticipant extra `lastEmailedAt`.
  - AuditLog: entity types + index `audit_entity_timeline` (B). Material: index `material_list` (A).
- Additive: `Company.quotas`, `Company.featureFlags.{voiceMessages,videoMessages,aiTranscription}` (keys in
  `lib/company-features.ts`, admin validator, presenter labels, super-admin normaliser), `CompanySettings.media`,
  `CompanySettings.materials.autoReserveOnReceipt`, NOTIFICATION_TYPES / Activity actions + entity types + bell labels.
### Lib
- `lib/materials/*` (constants, keys, cost-access, ledger-rules, stock-ledger, inventory-provider, overview, po-state,
  po-totals, po-routes, api, http), `lib/numbering/purchase-order.ts`, `lib/cron/delivery-risk-pass.ts`,
  `lib/pdf/{PurchaseOrderPdfTemplate.tsx,render-purchase-order.ts}`, `lib/email.ts` `sendPurchaseOrder` (+ C's invite/digest at the end).
- `lib/media/*` (constants, keys, heic (shared HEIC decoder, used by the expense OCR worker and tender OCR), upload-rules,
  draft-token (HMAC with JWT_SECRET, 300 s), exif, process, queue, schedule, http, voice-provider (C)).
- `lib/chat/*` (constants, token, visibility, message-rules, storage, presign, recipients, notifications, digest,
  transcription-job, invite, http). `lib/projects/{access,financial-mask,timeline}.ts`. `lib/usage/{quotas,admin,format}.ts`.
- `workers/project-media-worker.ts`: queues `project-media` (job `media-process`) AND `project-transcription` (lead).
### API routes (all `company` + feature construction unless noted)
- `/api/materials`, `/api/materials/[id]`, `/[id]/movements`, `/[id]/adjust`, `/[id]/receive`;
  `/api/projects/[id]/material-requirements[/[reqId]][/reserve|release|consume]`, `/material-requirements/from-work-items`,
  `/api/projects/[id]/materials/overview`.
- `/api/purchase-orders`, `/[id]`, `/from-shortages`, `/[id]/{submit,approve,reject,cancel,send,pdf,receipts,close-short}`.
- `/api/cron/delivery-risks` (cron).
- `/api/projects/[id]/media`, `/media/presign`, `/media/[mediaId]`, `/[mediaId]/file`, `/[mediaId]/reprocess`, `/api/projects/[id]/timeline`.
- `/api/projects/[id]/threads[/[threadId]]`, `/threads/[threadId]/{messages[/[messageId][/attachments/[index]]],read,upload-presign}`,
  `/api/projects/[id]/external-participants[/[participantId][/revoke|renew]]`.
- Public-token: `/api/external/[token]`, `/threads/[threadId]/messages`, `/threads/[threadId]/upload-presign`, `/files/[messageId]/[index]`, `/media/[mediaId]`.
- Admin: `/api/admin/companies/[id]/quotas`. Company (no feature): `/api/settings/usage`.
### UI (F5 only so far)
- `components/usage/{usage-meters,company-usage-card,company-quotas-card}.tsx`, `hooks/useCompanyUsage.ts`;
  mounted on `app/admin/companies/[id]/page.tsx` and `app/settings/page.tsx`.
### Packages, env, scripts
- `sharp@0.35.6`, `exifr@7.1.3`. Env (also in `.env.example` + DEPLOYMENT.md §4): `MEDIA_PROCESSING_MODE` (queue|inline;
  inline on the test server and in vitest), `INVENTORY_PROVIDER`, `VOICE_PROVIDER`, `TRANSCRIPTION_MODEL`.
- npm script `worker:project-media` (+ PM2 `roby-worker-project-media`, docker-compose `worker-project-media`);
  scheduler job `delivery-risks` every 2 h (default list; DEPLOYMENT.md §3).
- `docs/milestones/notes/ancora-medivoice-assessment.md` (agent A).
### Seed (`scripts/seed-test.ts`, documented field by field in the `SeedCompany` type)
- `materials`, `requirements`, `purchaseOrders`, `media`, `chat` (raw participant tokens for tests: active, revoked,
  expired), `usage`. Beta has one record of each type for the Alpha → Beta tests.

## 4. Tests
- Added by the lead: unit `permissions/m06-defaults`, `projects/financial-mask`, `materials/po-number`,
  `storage/m06-keys`, `i18n/m06-messages-parity`, `usage/{quotas,format}`; int `projects/access`, `usage/{quotas,b7-routes}`,
  seed M06 block; api `tests/api/m06/b7-usage.spec.ts`.
- Added by the agents: see their files under `tests/{unit,integration}/{materials,purchase-orders,media,timeline,chat}`,
  `tests/api/m06/*`, `tests/security/m06-chat-security.spec.ts`, fixtures `tests/fixtures/images/*` (+ `make-fixtures.mjs`),
  `tests/fixtures/ai/voice_transcription.json`.
- **Lead re-run on the integrated branch (3dd8b29, fresh servers):**
  ```
  npx tsc --noEmit      → exit 0
  npm run lint          → exit 0
  npm run test:unit     → Test Files  94 passed (94)   Tests  2905 passed (2905)
  npm run test:int      → Test Files  1 failed | 76 passed (77)   Tests  1 failed | 991 passed (992)
                          (timeline index: planner chose B6's index → fixed in 70a90ba; timeline + chat 80/80 after the fix)
  npm run test:api      → 655 passed (1.3m)
  npm run test:security → 1112 passed (1.0m)
  npm run test:e2e      → 4 failed, 26 skipped, 276 passed (6.8m)
  npm run test:a11y     → 130 passed (4.9m)
  ```
- **The 4 e2e failures** (m02/custom-fields-records, m04/import-xlsx ×2, regression/quotes) and a second int re-run
  failure (M03 `financial-dashboard-totals` random-data test, passes alone 2/2) happened while ANOTHER project's agents
  (`~/Documents/quicktest`: tsc, vitest, Chrome) loaded this machine to load average 24–37 on 10 cores. The quote
  screenshot shows the send dialog still "Sending…" after 10 s (PDF rendering starved). Wave 1 touched no quote path
  (no new import in lib/email.ts, no quote route/PDF change). **Not yet proven green**: the CI run on 70a90ba is the
  clean-runner proof (its result is recorded in PROGRESS.md); the next lead must re-run e2e locally with `uptime`
  load < 10 before Wave 2 merges and treat any reproduction as a real failure.

## 5. Decisions (M06-D1…D12)
- **D1** branch `milestone/m06-materials-photos-comms` (the brief wins over the milestone file's name).
- **D2** delivery-risks cron only in `cron/reminders-scheduler.js` (every 2 h) + DEPLOYMENT.md §3, never vercel.json
  (Vercel Hobby refuses sub-daily crons; the unit test guards it). M06 §5 B4's "vercel.json every 2 hours" is overruled.
- **D3** i18n namespaces `materials, purchaseOrders, projectMedia, projectChat, external, usage` (milestone names,
  match the module keys; no collision with M02–M05; a parity test pins it).
- **D4** storage areas `media`, `chat`, `purchase-orders`; media folder `companies/<cid>/media/<projectId>/<uuid>/
  {original.<ext>,display.jpg,thumb.jpg}`; chat keys bound to the thread `companies/<cid>/chat/<threadId>/…` (C);
  PO PDF `companies/<cid>/purchase-orders/<poId>/<number>.pdf`.
- **D5** one M06 money rule `canViewMaterialCost = catalogue:manage OR projectFinancials:view` for material prices,
  movement unit costs, PO money and overview totals; hidden fields are not writable (M03-D66).
- **D6** field staff (technician, standard_user) reach a project as supervisor, team member or with an assignment ending
  at most 7 days ago (`assertProjectAccess`, `accessibleProjectIds`).
- **D7** PO numbers `BC-{YYYY}-{SEQ:3}`, Counter `po:<Luxembourg year>`, allocated at creation, never reused.
- **D8** requirement status order: cancelled; consumed; available (covered AND received > 0); reserved (covered);
  partially_received; ordered; partially_reserved; open.
- **D9** the usage quota core (`lib/usage/quotas.ts`, atomic `consumeQuota`, carry-forward, 402) was built before
  Wave 1 because B5 and B6 both need it; B7 added the admin/settings routes on top.
- **D10** thread visibility: projectChat:view + project access + (members empty OR member OR projectChat:manage);
  externals see only external, non-archived member threads; internal threads refuse external participants.
- **D11** profitability: `materialsExclTax` = Σ roundMoney(consumption × unit cost snapshot) per movement;
  `purchasesExclTax` stays 0 (PO receipts feed stock; counting both would double count).
- **D12** (for Wave 2/3) API/E2E specs that CONSUME stock on Alpha must use a material they create with purchase price
  0 (the existing `tests/api/profitability.spec.ts` asserts Alpha's materials total is exactly 0; real costing is proven
  in `tests/integration/materials/profitability.test.ts`).
- **Agent decisions accepted by the lead** (details in the agents' commit bodies):
  - A: technicians/standard users may consume on their own projects even with materials:view only (T5 needs it);
    shortage = max(0, required − reserved − consumed − max(0, ordered − received)); caches written with guarded `$set`
    of the rounded next value (no float drift); ordered qty counts from draft and is released on cancel/delete/close-short;
    PO rights submit/cancel/send/receipts = edit, approve/reject/close-short = manage, delete = delete; send claims
    the PO first so two sends never both email; PDF + email are synchronous in the send route (maxDuration 60), not a job.
  - B: draft token = stateless HMAC (JWT_SECRET read at call time); a video above maxUploadMb is the paid option
    (videoMessages + videoBytes quota); key reuse → 409; inline mode uses setImmediate; stored extension from the MIME
    type; EXIF dates without offset read as Luxembourg wall time; media_added to supervisor + projectMedia:manage.
  - C: chat audits under entityType project (fieldName thread:/message:/externalParticipant:); invite link returned
    once on POST/renew; renew re-enables a revoked participant; messages use cursor paging `{items, pagination:{limit,
    hasMore, nextBefore}}`; voice > 300 s → 400; digest emails carry no link (only the hash is stored); externals have
    their own presign route; the external media route serves the processed copy, never the original; transcription is
    not retried.

## 6. Plan files updated
None yet (end of M06: README §5, 00-GROUND-RULES §5 "Built in M06", M07/M08/M09 "Built in M06").

## 7. Known issues & tech debt
- KI-003 unchanged.
- The 4 local e2e failures + 1 int timeout under external machine load (§4): to confirm green on a quiet machine / CI.
- PO PDF rendering + email run in the request (maxDuration 60), not a BullMQ job (M06 §2 suggested a job).
- Material checklist items (addMaterialItems) are `required`: a NEW checklist on a project with open requirements needs
  them confirmed before completion (by design; seeded `checklists.today` was created without them).
- Agent B and C worktrees under `.claude/worktrees/` are still locked by the previous session's harness (branches
  merged); remove them with `git worktree remove -f -f` if they remain.
- **Incident (no data touched):** the lead ran `npm run worker:project-media` with `env -u VALKEY_URL`; dotenv still
  loaded `.env.local`, whose VALKEY_URL is a real Aiven Valkey, and the worker listened for ~2 minutes on the two new
  M06 queues (no job was received or processed; it was stopped). Always run the boot check as
  `VALKEY_URL= npm run worker:project-media` (dotenv never overrides a set variable) → exit 1 "VALKEY_URL is not configured".

## 8. Manual QA result
Not run (pending: TESTING-GUIDE-M01…M05; M06 guide at the end of the milestone).

## 9. What the next session must know
- **Wave 2 briefs** (shared rules file to rewrite in the new session's scratchpad, from §2 + the M06 file §6 + this list):
  - F1 + F2 (agent A, port 3101), F3 (agent B, 3102), F4 (agent C, 3103 only when < 2 servers run). Each agent first
    runs `git merge --ff-only <branch tip>` in its worktree (the Agent tool starts worktrees at `main`).
  - Project tabs Materials / Photos / History / Messages go into the M03 tab registry of `app/projects/[id]`; the
    **visual baseline `tests/e2e/m03/journeys.spec.ts` "project-detail-overview" must not change** (keep the overview panel
    identical; new tabs only). No new visual baselines.
  - Sidebar entries (Materials, Purchase orders) need `components/app-sidebar.tsx` + `/api/sidebar` + `lib/route-access.ts`
    (+ proxy) and the construction feature; the PO approval badge goes through `/api/sidebar/badges`. These are shared
    files: assign them to ONE agent (A) and let B/C request entries.
  - `/field` buttons "Take photo" / "Report a problem" (F3) edit `components/field/field-workspace.tsx` (agent B only).
  - Chat UI must respect cursor paging (`nextBefore`) and the 402 body `{metric, quota, used}`; voice button only when
    `paidOptions.voiceMessages` (from `/api/me`'s featureFlags) and MediaRecorder exists.
  - Money in UI only through `MoneyOrHidden` / `PriceDisplay`-style rendering; PO and material money are EUROS.
  - D12 for any spec that consumes stock.
- **Wave 3:** A: T1 + T2, B: T3 + T4 (owns tests/security/*), C: T5 + T6; B7's API 402 checks for media/chat can now use
  `/api/admin/companies/[id]/quotas` on Beta (restore afterwards) or a company created by the spec.
- **Wave 4 (lead alone):** T7 perf (seed-perf append-only: 500 materials, 50k movements, 2,000 media, 5,000 messages;
  budgets per M06 §7), T8 regression, gate, TESTING-GUIDE-M06, HANDOFF-M06, tag, merge (Phase E).
- **Before any heavy local run**, check `uptime`; another project (`~/Documents/quicktest`) runs its own agents on this
  machine. Do not trust local Playwright results above load ~10.
- Never push while the branch's CI run is in progress: GitHub can take minutes to register a run after a push, so wait
  until the run is visible (`gh run list`) before treating the branch as idle (the 06093ee run was cancelled that way).

## 10. Next
Continue M06 from **Wave 2: F1–F4** (then F5 is already done), per this file §9 and the M06 file §6.
