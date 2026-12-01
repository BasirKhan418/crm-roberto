# Handoff: M03 Business Center — part 3 (B4–B5 done)

- Date: 2026-12-01   Branch: milestone/m03-business-center   Tag: none (mid-milestone)
- Last step commits: 5f91542 M03/B4, abecd82 M03/B5 (+ progress commits 7c1e250, 7d91c8e; this handoff commit follows)
- Part 1 (`HANDOFF-M03-part1.md`) covers B1 and decisions M03-D1…D11. Part 2 (`HANDOFF-M03-part2.md`) covers B2–B3 and D12…D27. Read both.

## 1. Status
Partial (part 3).
- **Phase A baseline (this session) was green:** unit 876, int 379, and api + security + 3 browsers 967 passed / 12 skipped.
- **B4 (documents + decision log) and B5 (secure sharing) are done and green.**
  - After B4: unit 879, int 399, api + security + e2e 3 browsers 1021 passed / 12 skipped / 0 failed.
  - After B5: unit 898, int 410, api + security + e2e 3 browsers 1043 passed / 12 skipped. The one failure was a wrong expectation in the new share-links.spec (an external accountant gets 401, not 403). It was aligned with calendar.spec, and share-links.spec then passed 3/3.
- **Next step: B6** (time entries, cost rates, profitability), then B7, F1…F6, T1…T7, gate, final handoff.
- This session stopped after B5 to protect context (B6 touches many existing user/catalogue routes).

## 2. Steps
| Step | Status | Commit | Notes |
|---|---|---|---|
| B1 | ✅ | d94badf | part 1 |
| B2 | ✅ | a529bd6 | part 2 |
| B3 | ✅ | ba13c72 | part 2 |
| B4 | ✅ | 5f91542 | documents + decisions |
| B5 | ✅ | abecd82 | share links |
| B6 … T7 | ⬜ | | |

## 3. What now exists (exact paths)

### B4 Documents and decision log
- **Storage:** area `"documents"` added to `STORAGE_AREAS` (`lib/storage/keys.ts`) and `UPLOAD_LIMITS` (`lib/storage/limits.ts`): images, PDF, office files, plus zip/dwg/dxf, ≤ 25 MB.
- **Models:**
  - `db/models/Document.ts`: bind it as **`DocumentModel`** (model name "Document"). M03 §4.4 fields; each version has `{_id, version, storageKey, fileName, mimeType, size, sha256, uploadedBy, uploadedAt, note}`.
    - Indexes: the 3 from §4.4, plus additive `{companyId, updatedAt}` and `{companyId, "versions.storageKey"}` (D29).
  - `db/models/DecisionLog.ts`: §4.4 plus `updatedBy`, index `{companyId, projectId, decidedAt}`.
- **Lib:**
  - `lib/documents/constants.ts`: `DOCUMENT_CATEGORIES`, `MAX_DOCUMENT_VERSIONS` (100), `DOCUMENT_HASH_MAX_BYTES`, `DECISION_EDIT_WINDOW_MS` (24 h), `DECISION_ADMIN_ROLES`, `decisionEditable`, `fileNameFromStorageKey`.
  - `lib/documents/http.ts`: `documentAccessOf(auth)` → `{userId, role, project: ProjectAccess, canViewClients}`.
- **Validators:** `validators/document.schema.ts`: upload-url, create, add version, update, list query; decision create / update / list query.
- **Repositories:**
  - `db/repository/document.ts`:
    - `findVisibleDocument`, `prepareDocumentUpload`, `createDocument`, `addDocumentVersion`, `getDocument`, `findDocumentVersion`, `recordDocumentDownload`, `listDocuments`, `updateDocument`, `softDeleteDocument`, `countProjectDocuments`, `guessMimeType`.
    - `listDocuments` is one aggregation: `$match {companyId…}` → `$unionWith` ClientAttachment → `$sort` → `$facet`.
    - Storage keys are never returned. Every version carries `downloadUrl`.
  - `db/repository/decision.ts`: `listDecisions`, `createDecision`, `updateDecision`, `deleteDecision`. Views carry `decidedByName`, `createdByName`, `relatedDocuments`, `editable`, `deletable`.
- **Routes** (all `company`, feature businessCenter, classified, id-params, ID_BODIES, feature-off):

| Route | Auth |
|---|---|
| POST /api/documents/upload-url `{fileName, mimeType, size, projectId?, clientId?, supplierId?}` → `{item:{uploadUrl, storageKey, expiresIn}}` | documents:create |
| GET /api/documents?projectId&clientId&supplierId&category&search&page&limit → `{success, items, pagination}` (items: `source` document\|client_attachment, `readOnly`, `downloadUrl`, labels) | documents:view |
| POST /api/documents `{storageKey, name, category?, projectId?, clientId?, supplierId?, note?, fileName?, mimeType?, tags?}` → 201 | documents:create |
| GET · PATCH · DELETE /api/documents/[id] | view · edit · delete |
| POST /api/documents/[id]/versions `{storageKey, note?, fileName?, mimeType?}` → 201 | documents:edit |
| GET /api/documents/[id]/versions/[versionId]/download → 302 presigned (≤ 300 s, attachment), audited | documents:view |
| GET · POST /api/projects/[id]/decisions | projects:view · projects:edit |
| PATCH · DELETE /api/projects/[id]/decisions/[decisionId] | projects:edit (author within 24 h; DELETE also administrator/super_admin at any time) |

- **Summary counter:** `documents` is registered in `lib/business-center/summary-counts.ts`. The summary adds the linked ClientAttachments to it.
- **Audit (entityType document/decision):** created, version_added, downloaded, updated (field diff), deleted.

### B5 Secure sharing
- **Model `db/models/ShareLink.ts`:** M03 §4.4 plus additive `revokedBy`. `tokenHash` is unique. Index `{companyId, resourceType, resourceId}`.
- **Lib:**
  - `lib/share/token.ts`: `SHARE_RESOURCE_TYPES`, `generateShareToken` (32 bytes base64url = 43 chars), `hashShareToken` (SHA-256 hex), `isShareTokenShape`, `buildShareUrl`, `shareLinkStatus` (revoked > expired > exhausted > active), `SHARE_RESOURCE_PERMISSION`, `SHARE_RATE_LIMIT` (30 / 600 s), limits.
  - `lib/share/http.ts`: `SHARE_ROUTE_AUTH` (documents:view + businessCenter) and `shareResourceDenied(auth, resourceType)`.
  - `lib/share/public.ts`: `shareNotFound`, `shareRateLimited` (key `share:<ip>:<tokenHash>`), `SHARE_NO_STORE_HEADERS`.
  - `lib/pdf/render-quote.ts` `renderQuotePdf({tenant, companyId, userId, quoteId, locale})` and `lib/pdf/render-invoice.ts` `renderInvoicePdf({tenant, companyId, invoiceId, locale, appUrl})` → `{buffer, fileName} | null`. This code was moved verbatim from `app/api/{quotes,invoices}/[id]/pdf/route.ts`; the routes now call them and keep the same responses.
  - `lib/email.ts` `sendShareLink({to, senderName, companyName, fileName, expiresAt, message, url, locale})`: `buildDocumentEmailTemplate`, `showPdfAttached: false`.
- **Validators:** `validators/share.schema.ts`: create (`expiresInHours` 1–720, default 168; `maxDownloads` 1–100; `documentVersionId` required for document_version), list query, email (`to` 1–10, `message` ≤ 2000, `token`, `locale`).
- **Repository `db/repository/share-link.ts`:** `createShareLink`, `findCompanyShareLink`, `listShareLinks`, `revokeShareLink`, `prepareShareEmail`, `recordShareEmailed`, `resolvePublicShare`, `consumeShareDownload` (atomic `$inc` with `$expr downloadCount < maxDownloads`), `recordShareAccess`.
- **Routes:**

| Route | Class / auth |
|---|---|
| GET /api/share-links?resourceType&resourceId → `{success, items, pagination}` (no tokens, `status`, `createdByName`) | company, documents:view + resource module |
| POST /api/share-links → 201 `{item: {...link, url}}` (URL with the raw token, once) | company, documents:view + resource module |
| DELETE /api/share-links/[id] (revoke, idempotent) | company |
| POST /api/share-links/[id]/email `{to[], message?, token, locale?}` → `{item:{sent}}` | company |
| GET /api/share/[token] → `{item:{fileName, size, mimeType, companyName, expiresAt, downloadsRemaining}}` | public-token |
| GET /api/share/[token]/download → 302 (document version) or a PDF stream (quote/invoice) | public-token |

### i18n (`lib/i18n/m03-messages.ts`, EN + FR)
- `documents.*` (errors, categories, validation).
- `projects.decisions.*`.
- `share.*` (errors, statuses, email, validation).
- **Still to add:** `profitability.*` (B6), plus the F-step UI strings.

### Seed (`scripts/seed-test.ts`; Alpha and Beta, empty for Gamma)
- **`documents`** `{sitePlan, sitePlanV1, sitePlanV2}`: "Site plan" (plan) on the in-progress project, client 3.
  - v1 by the administrator; v2 by the manager, note "Updated dimensions".
  - Keys `companies/<id>/documents/2026/11/seed-site-plan-v{1,2}-site-plan.pdf`. The bytes are written when `STORAGE_DRIVER=local`.
- **`decisions`** `{recent, old}`:
  - recent: by the manager, created at seed time (editable), related to the site plan;
  - old: by the administrator, 3 days old (read-only).
- **`share`** `{active, activeToken, expired, expiredToken}`:
  - active: site plan v2, expires seed + 30 days, no limit. **Never revoke it in specs.**
  - expired: PDF of the sent quote, expired one day before the seed.
  - Tokens: `` `${key}ShareActive` `` / `` `${key}ShareExpired` ``, padded with "0" to 43 characters.
- **Factories** (`tests/setup/factories.ts`): `makeDocument`, `makeDecision` (`createdAt` override), `makeShareLink` (hashes `token`).

## 4. Tests
- **Added:**
  - Unit: `tests/unit/share/token.test.ts` (19).
  - Integration: `tests/integration/documents/versions.test.ts` (13), `tests/integration/projects/decisions.test.ts` (6), `tests/integration/share/links.test.ts` (10), `seed.test.ts` +2.
  - API: `tests/api/documents.spec.ts`, `tests/api/share-links.spec.ts`; feature-off block +16 calls, plus a public share 404 test.
  - Security: `tests/security/documents-files.spec.ts`, `tests/security/share.spec.ts`.
- **Last runs (B5):** unit **898 passed** (29 files); int **410 passed** (30 files); api + security + 3 browsers **1043 passed / 12 skipped**, 1 failed (fixed, see §1); tsc ok; lint ok.
- **Watch:** the numbering E2E flake (part 2 §4) did not recur in this session's 3 full runs.

## 5. Decisions (M03-D28…D39; D1…D27 in parts 1–2)
- **M03-D28, document visibility.**
  - Decision: a document linked to a project follows the project visibility (D7); documents without a project are visible with documents:view.
  - Why: technicians and standard users must not reach files of projects they cannot open.
- **M03-D29, document indexes and storage keys.**
  - Decision: additive indexes `{companyId, updatedAt}` and `{companyId, "versions.storageKey"}`. A storage key can be used by one version only (409 `documents.storageKeyInUse`).
  - Why: the global list sorts by updatedAt, and two records pointing at one object would break audit and sharing.
- **M03-D30, document client.**
  - Decision: with a project and no client, the document takes the project's client. Another client → 400 `documents.clientMismatch`.
  - Why: the client filter must find project documents, and links must stay "same client" like the project links.
- **M03-D31, legacy attachments in the list.**
  - Decision: `GET /api/documents` merges ClientAttachments (`$unionWith`, source `client_attachment`, `readOnly`, `downloadUrl` = the existing `/api/clients/[id]/attachments/[attachmentId]/file`) only with clients:view and without a category/supplier filter.
  - Why: attachments have no category or supplier; clients:view is what protects them today.
- **M03-D32, server-side file facts.**
  - Decision: size and sha256 come from streaming the stored object (> 25 MB → 400). mimeType falls back to the file extension. The documents area also allows zip/dwg/dxf.
  - Why: never trust client-declared sizes; construction plans are often DWG/DXF.
- **M03-D33, decision rights.**
  - Decision: decision writes need projects:edit (delete too). The author edits/deletes for 24 h (re-checked inside the update filter). administrator/super_admin delete at any time (audited). decidedBy defaults to the author. Related documents must belong to the same project.
  - Why: this is the spec's 24 h rule, and there is no separate "manage decisions" permission.
- **M03-D34, version append.**
  - Decision: versions are appended optimistically (`versions: {$size: n}` in the filter); a concurrent append gets 409 `documents.versionConflict`. upload-url needs documents:create; new versions need documents:edit.
  - Why: append-only without a transaction, and no silent overwrite.
- **M03-D35, share-link rights.**
  - Decision: every share-link route authorizes documents:view (feature businessCenter), then the resource's module: documents:create for a document version, quotes:view or invoices:view (else 403).
  - Why: `authorizeCompanyRoute` needs one module up front, and sharing is part of the Documents module.
- **M03-D36, emailing a link.**
  - Decision: the email endpoint takes the raw token (returned once at creation) and checks it against the stored hash. One email per recipient. Language = body `locale`, else the sender's.
  - Why: the server never keeps raw tokens, and recipients must not see each other.
- **M03-D37, public access audit.**
  - Decision: public access is audited with performedBy = the link's creator, source "system", plus the visitor's IP and user agent. Metadata and download share one 30 req / 10 min window per IP + token.
  - Why: `AuditLog.performedBy` is required, and the creator is the account responsible for the share.
- **M03-D38, public 404 rules.**
  - Decision: Business Center off, suspended company, a deleted document/version or quote/invoice → 404 on the public endpoints. Quote/invoice PDFs are generated on download by the shared renderers.
  - Why: same rule as the ICS feed, and no stale PDF copies.
- **M03-D39, revoking.** Decision: additive `ShareLink.revokedBy`; revoking is idempotent (200, audited once). Why: the UI can retry safely.

## 6. Plan files updated
None yet (done in the final handoff). The final handoff must add to 00-GROUND-RULES §5 (on top of part 2 §6):
- routes `/api/documents/upload-url`, `/api/documents/[id]/versions[/versionId/download]`, `/api/projects/[id]/decisions[/decisionId]`, `/api/share-links/[id]/email`;
- the storage area `documents`;
- the additive fields/indexes of D29/D39;
- the shared PDF renderers `lib/pdf/render-{quote,invoice}.ts` (M07 completion PDFs and M04 can reuse the pattern).

## 7. Known issues & tech debt
- KI-002 and KI-003 are unchanged.
- The numbering E2E flake to watch (part 2).
- `lib/pdf/render-{quote,invoice}.ts` keep the routes' original 4-space body indentation (moved verbatim). Cosmetic only.

## 8. Manual QA result
Not run (M00–M02 QA also still pending).

## 9. What the next session must know (B6 design notes, verified in code)
- **`stripFinancials` is already prepared** (`lib/financials/strip.ts` `FINANCIAL_PATHS`):
  - `timeEntry: ["costRateSnapshot", "cost"]`;
  - `catalogue: ["costPriceExcludingTax", "marginPct"]`;
  - `user: ["hourlyCostRate"]` (catalogue and user are explicit-only).
  - `canViewProjectFinancials(auth)` is in `lib/financials/access.ts`.
- **No code references `hourlyCostRate` / `costPriceExcludingTax` yet.**
  - Add `User.hourlyCostRate {Number, default null, min 0}` after the calendar-feed fields in `db/models/User.ts`.
  - Add `costPriceExcludingTax` next to `priceExcludingTax` in `db/models/Catelogue.ts`.
  - Catalogue routes: `app/api/catalogue/route.ts` (GET/POST), `app/api/catalogue/[id]/route.ts` (GET/PATCH/DELETE), `app/api/catalogue/export`; validators `validators/catalogue.schema.ts`.
  - Strip the cost unless projectFinancials:view OR catalogue:manage (spec B6.4).
- **Users:** `app/api/settings/users/route.ts` uses `authorizeSelfRoute` (GET returns `{success, users}`). The new `PATCH /api/settings/users/[id]/cost-rate` is a `company` route (settings:manage) → register it in classification, id-params and ID_BODIES. Expose `hourlyCostRate` in user lists only with projectFinancials:view.
- **Money:** `roundMoney` in `lib/money.ts`.
  - Revenue = invoices linked by `Invoice.projectId` with status ≠ cancelled/credit. Check the real Invoice status enum and credit-note field before coding.
  - Expenses use the string `Expense.projectId` and `amountExclVatCents / 100`.
- **Pattern to copy:** routes like `app/api/projects/[id]/decisions/route.ts`; integration tests like `tests/integration/projects/decisions.test.ts` (session mock, `seedTenant`, fake Date).
- **Feature-off:** add the B6 routes to `BUSINESS_CENTER_CALLS` in `tests/api/m02-feature-flags.spec.ts` (serial Beta file).
- **Seed time entries in Alpha and Beta** so T7 / E2E (g) have data. Never change Alpha's seeded client field order or deactivate the seeded workflows.
- **Playwright:** `npx tsc --noEmit` first; a full api + security + 3-browser run takes about 1.6 min. Route files may only export HTTP handlers (helpers go to `lib/`), or `next build` fails.

## 10. Next
Continue M03 from **B6** (`docs/milestones/M03-business-center.md` §5 B6), then B7, F1–F6, T1–T7, gate, final handoff.
