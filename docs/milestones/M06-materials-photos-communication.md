# M06: Materials & Supplier Orders, Photos & Project History, Project Communication

| | |
|---|---|
| Client day | Days 5–6 (part 1 of 3; M07 and M08 follow) |
| Addendum | §04 Materials, inventory and supplier orders · §06 Photographs and project history · §09 Project communication and collaboration |
| Depends on | M05 (ProjectAssignment, PushSubscription, ScheduledNotification), M04 (WorkItem), M03 (Project, Document) |
| Effort | ~8–10 h |
| Branch | `milestone/m06-materials-media-chat` |
| Feature gate | every route: `authorizeCompanyRoute({ moduleKey, action, feature: "construction" })`; voice/video/transcription additionally check `voiceMessages` / `videoMessages` / `aiTranscription` |

## 1. Goal (what the client gets)

1. **Materials.** For each project, managers define the **material requirements** (what is physically needed). These are kept separate from the **quoted work items** (what is sold). ROBY checks stock, **reserves** available quantities, highlights **shortages**, prepares **purchase orders** for them, sends the PO to the supplier (PDF + email) **only after approval**, tracks **partial and full deliveries** and records **consumption** on site. Supervisors get a push/email notification when their materials are available. Managers are alerted to **delivery risks** (expected date passed, short delivery, reservation not covered before the project start).
2. **Photos & history.** Field staff capture **before / during / after** photos, plus defects, incidents, unexpected situations, documents and comments, from their phone. Each item is linked to the **project, work item (optional), user, date and time**. Originals are kept untouched; thumbnails are generated in the background; HEIC (iPhone) is accepted. Managers follow progress on a **timeline** on their smartphone.
3. **Communication.** Every project has **internal** threads (team only) and **external** threads (customer, supplier, architect, subcontractor). External people get a **magic link** and only see the threads and messages explicitly shared with them. Text is standard. **Voice messages, video, extra storage and AI voice-to-text** are paid options: Super Admin switches them on per company, and usage is tracked against quotas.

## 2. Current reality (verified in code)

- **Suppliers:** `db/models/Supplier.ts` (owner field `user`, plus `companyId` after M01). Fields: `fullName, contactName, category (enum), email, phone, address parts, companyName, vatNumber, iban, notes, tags`. CRUD at `app/api/suppliers/**`. **There is no purchase order, stock or material model.**
- **Catalogue:** `db/models/Catelogue.ts` (sellable products/services). It's the **sales** catalogue. Materials are a **separate purchasing/stock** concept, optionally linked to a catalogue item (`catalogueItemId`).
- **Chat and attachment pattern to reuse:** `db/models/TicketMessage.ts` (`companyId, ticketId, authorId, body, attachmentIds[]`), `db/models/TicketAttachment.ts` (`companyId, ticketId, messageId, uploadedBy, originalName, displayName, mimeType, extension, sizeBytes, storageKey, url, checksum`), presign flow in `app/api/tickets/upload-presign/route.ts`, private URL builder `buildTicketAttachmentFileUrl` in `lib/storage/private-file-urls.ts`, unread tracking in `lib/tickets/*`. **Copy these patterns; don't import ticket models into projects.**
- **HEIC:** `heic-convert` is already used in `lib/expenses/upload.ts` and `app/api/expenses/[id]/attachments/route.ts`. Reuse that conversion code (extract it to `lib/media/heic.ts` if it isn't already shared).
- **Queues:** BullMQ pattern in `lib/expenses/ocr-queue.ts` + `workers/expense-draft-ocr-worker.ts`. Thumbnails, PO PDF rendering, transcription and push fan-out are jobs.
- **AI:** OpenAI over `fetch` (`lib/ai/openai.ts` from M00/B2). Transcription uses the same provider (`/v1/audio/transcriptions`) behind `AI_MOCK`.
- **PDF:** `@react-pdf/renderer` templates in `lib/pdf/*` (`QuotePdfTemplate.tsx`, `InvoicePdfTemplate.tsx`): reuse the header/company-profile block for the PO PDF.
- **Email:** `lib/email.ts` + `emails/template.ts`. Add `sendPurchaseOrder()` there, following `sendQuoteEmail()`.
- **Notifications:** `db/models/Notification.ts` (`NOTIFICATION_TYPES`), push via M05 `PushSubscription` + `ScheduledNotification` + `lib/push/*`.
- **Image processing:** there is **no `sharp`** in `package.json`. This milestone adds `sharp` (named here, so it's allowed) for thumbnails and EXIF stripping. `exifr` is added to read the capture date/GPS before stripping.
- **ANCORA / MEDIVOICE:** their code isn't available. Build `InventoryProvider` and `VoiceProvider` interfaces with a native ROBY implementation, so an adapter can be plugged in later without touching the business logic.

### 2.1 Built in M03 that this milestone uses (verified at tag `m03-done`; see `handoffs/HANDOFF-M03.md`)

- **Profitability inputs:**
  - `computeProjectProfitability` (`lib/profitability/compute.ts`) already takes `materialsExclTax` / `purchasesExclTax` (0 today).
  - Feed them in `db/repository/profitability.ts` `collectBuckets` (per project, plus month only when `byMonth`) and `combine()`.
  - Labour is pre-summed in the query with `labourCostCentsExpression` (each entry rounded once, M03-D70); keep that shape, and aggregate the material/purchase costs in the query too.
- **Cost visibility:**
  - Material cost prices follow the catalogue rule: visible with `catalogue:manage` OR `projectFinancials:view` (`canViewCatalogueCost`).
  - **Writes of a hidden cost are dropped** with the `withoutHiddenCatalogueCost` pattern (M03-D66).
  - In the UI, a `canViewCost` prop like `components/catalogue/CatalogueItemModal.tsx`.
- **Uploads (photos):**
  - Reuse `components/documents/DocumentUploadPanel.tsx` (presigned PUT with progress, then create) and `lib/documents/constants.ts` `guessDocumentMimeType`.
  - Add a storage area to `STORAGE_AREAS` / `UPLOAD_LIMITS` like M03's `documents`.
- **Reminders:** purchase-order reminders reuse the cron + conditional-claim pattern (`lib/calendar/reminder-pass.ts`). Claims on array elements use `{ $type: "null" }` (M03-D67).
- **Sharing:** `components/share/ShareDialog.tsx` + `SHARE_RESOURCE_TYPES` (`lib/share/token.ts`, append-only) for any new shareable file.

### 2.2 Built in M05 that this milestone uses (verified at tag `m05-done`; see `handoffs/HANDOFF-M05.md` + parts 1–3)

- **Checklists → materials:** `db/repository/checklist.ts` `addMaterialItems()` is the hook (returns `[]` today). M06 fills it from material requirements with item `source: "material_requirement"`, `sourceRefId` = the requirement.
  - Checklist photos live in the item field `photo` (area `checklists`); `photoMediaId` stays null until M06 links them to `ProjectMedia`.
  - A photo storage key is attached once (M05-D40).
- **Notifications:** always go through `lib/notifications/notify.ts` `notifyUsers({…, push: true})` (bell ActivityLog + Notification + Web Push). New Notification types and ActivityLog actions are additive enum values.
  - Push respects `User.notificationPrefs.push`. Tests read `GET /api/__test__/push-outbox` and never clear it.
- **Scheduled sends:** `ScheduledNotification` + the dispatcher `lib/reminders/dispatcher.ts` (atomic claim, dedupeKey unique per company, retries +5 min ×3, re-validation at dispatch).
  - New reminder kinds (e.g. delivery risks) either get their own cron (pattern `app/api/cron/construction-reminders`) or new `sourceType` rows; keep the claim sort on `{sendAt: 1}` only (index-served).
- **Planning data for media/chat:** "who is on this site today" = `ProjectAssignment` (`{companyId, projectId, startDate}` index; days are "YYYY-MM-DD" at 00:00 UTC of the Luxembourg date, M05-D3).
  - `/field` (`components/field/field-workspace.tsx`) is the technician's home: site photos / chat entry points go on its today cards.
- **Uploads:** `hooks/private-upload.ts` `uploadPrivateFile(presignPath, file)`. The camera pattern is a second button with `capture="environment"`; the plain picker keeps PDFs (M05-D34).
- **PWA:** the service worker `public/sw.js` has no fetch handler (no offline mode). Do not add API caching.
- **Self routes:** `authorizeSelfRoute()` (class `company-self`) for "my own" data; `/api/me/work*` must never carry money keys.
- **Tests:** `TEST_PORT` lets parallel worktrees run their own test server. `asOf` / `x-no-cache` work on the Playwright test server (M05-D39). Absence years 2031–2059 are used by specs: use 2060+.

## 3. Read before coding

`00-GROUND-RULES.md` (all), `01-TESTING-STRATEGY.md` §4–§7; `db/models/{Supplier,Catelogue,TicketMessage,TicketAttachment,Notification,Project,WorkItem,ProjectAssignment,PushSubscription,ScheduledNotification,Document}.ts`; `db/repository/{supplier,ticket,attachment}.ts`; `app/api/suppliers/**`; `app/api/tickets/**` (messages, attachments, upload-presign, unread); `lib/tickets/*`; `lib/expenses/{upload,ocr-queue}.ts`; `workers/expense-draft-ocr-worker.ts`; `lib/storage/{driver,authorize-file,limits}.ts` (M00/M01); `lib/push/*` (M05); `lib/pdf/QuotePdfTemplate.tsx`; `lib/email.ts`; `lib/audit.ts`; `components/tickets/*` (chat UI to mimic); `components/ui/*`; `app/projects/[id]/**` (tabs from M03).

## 4. Data model

All models: `companyId: { type: ObjectId, ref: "Company", required: true, index: true }`, `timestamps: true`, soft delete `deletedAt: { type: Date, default: null }` where noted. Quantities use `roundQty` (3 decimals); money uses `roundMoney`.

### 4.1 Materials & stock

```ts
// db/models/Material.ts
{
  companyId, sku: { type: String, trim: true, maxlength: 60, default: null },
  name: { type: String, required: true, trim: true, maxlength: 200 },
  description: { type: String, default: null, maxlength: 2000 },
  unit: { type: String, required: true, trim: true, maxlength: 20 },          // "m²", "kg", "L", "pcs", "rouleau"
  category: { type: String, default: null, maxlength: 80 },
  catalogueItemId: { type: ObjectId, ref: "CatalogueItem", default: null },   // optional link to sales catalogue
  defaultSupplierId: { type: ObjectId, ref: "Supplier", default: null },
  purchasePriceExclTax: { type: Number, default: 0, min: 0 },                 // money → hidden without projectFinancials
  vatRate: { type: Number, default: 17, min: 0, max: 100 },                   // LU standard default; overridable
  reorderLevel: { type: Number, default: 0, min: 0 },
  // DERIVED caches, maintained ONLY by lib/materials/stock-ledger.ts inside a transaction:
  stockOnHand: { type: Number, default: 0 },
  stockReserved: { type: Number, default: 0 },
  externalRef: { provider: { type: String, default: null }, id: { type: String, default: null } }, // ANCORA adapter later
  isActive: { type: Boolean, default: true }, deletedAt
}
indexes: { companyId:1, name:1 }, { companyId:1, sku:1 } unique partial (sku: { $type: "string" }), { companyId:1, isActive:1, updatedAt:-1 }

// db/models/StockMovement.ts  (append-only ledger, never updated or deleted)
{
  companyId, materialId: { type: ObjectId, ref: "Material", required: true },
  type: { type: String, enum: ["receipt","reservation","release","consumption","adjustment","return"], required: true },
  quantity: { type: Number, required: true },   // always positive; sign derived from type (adjustment may be ±, see ledger rules)
  projectId: { type: ObjectId, ref: "Project", default: null },
  requirementId: { type: ObjectId, ref: "MaterialRequirement", default: null },
  purchaseOrderId: { type: ObjectId, ref: "PurchaseOrder", default: null },
  purchaseOrderLineId: { type: ObjectId, default: null },
  unitCostExclTax: { type: Number, default: null },
  note: { type: String, default: null, maxlength: 500 },
  performedBy: { type: ObjectId, ref: "User", required: true },
  occurredAt: { type: Date, default: () => new Date() },
  idempotencyKey: { type: String, default: null }
}
indexes: { companyId:1, materialId:1, occurredAt:-1 }, { companyId:1, projectId:1, type:1 }, { companyId:1, idempotencyKey:1 } unique partial

// db/models/MaterialRequirement.ts
{
  companyId, projectId: { type: ObjectId, ref: "Project", required: true },
  workItemId: { type: ObjectId, ref: "WorkItem", default: null },  // optional: which quoted work item it serves
  materialId: { type: ObjectId, ref: "Material", required: true },
  requiredQty: { type: Number, required: true, min: 0.001 },
  reservedQty: { type: Number, default: 0, min: 0 },
  orderedQty: { type: Number, default: 0, min: 0 },     // on open POs
  receivedQty: { type: Number, default: 0, min: 0 },    // received against this requirement's PO lines
  consumedQty: { type: Number, default: 0, min: 0 },
  neededBy: { type: Date, default: null },
  status: { type: String, enum: ["open","partially_reserved","reserved","ordered","partially_received","available","consumed","cancelled"], default: "open" },
  notes: { type: String, default: null, maxlength: 1000 },
  createdBy, deletedAt
}
indexes: { companyId:1, projectId:1, status:1 }, { companyId:1, materialId:1, status:1 }, { companyId:1, neededBy:1, status:1 }

// db/models/PurchaseOrder.ts
{
  companyId, number: { type: String, required: true },        // "BC-2026-001" via Counter key "po:<year>"
  supplierId: { type: ObjectId, ref: "Supplier", required: true },
  projectId: { type: ObjectId, ref: "Project", default: null },
  status: { type: String, enum: ["draft","pending_approval","approved","sent","partially_received","received","cancelled"], default: "draft" },
  lines: [{
    _id: ObjectId, materialId: { type: ObjectId, ref: "Material", required: true },
    requirementId: { type: ObjectId, ref: "MaterialRequirement", default: null },
    description: String, unit: String,
    quantity: { type: Number, required: true, min: 0.001 },
    receivedQty: { type: Number, default: 0, min: 0 },
    unitPriceExclTax: { type: Number, default: 0, min: 0 }, vatRate: { type: Number, default: 17 },
    totalExclTax: Number, vatAmount: Number, totalInclTax: Number
  }],
  totalExclTax: Number, totalVat: Number, totalInclTax: Number,
  expectedDeliveryDate: { type: Date, default: null },
  deliveryAddress: { type: String, default: null },        // default: project site address
  notes: { type: String, default: null, maxlength: 2000 },
  requestedBy: ObjectId, approvedBy: { type: ObjectId, default: null }, approvedAt: Date,
  sentAt: Date, sentTo: [String], pdfStorageKey: { type: String, default: null },
  receipts: [{ _id: ObjectId, receivedAt: Date, receivedBy: ObjectId, note: String, deliveryNoteMediaId: ObjectId,
               lines: [{ lineId: ObjectId, quantity: Number }] }],
  riskFlags: [{ type: String, enum: ["overdue","short_delivery","needed_before_expected"] }],
  cancelledAt: Date, cancelReason: String, deletedAt
}
indexes: { companyId:1, number:1 } unique, { companyId:1, status:1, expectedDeliveryDate:1 }, { companyId:1, supplierId:1, createdAt:-1 }, { companyId:1, projectId:1 }
```

**Ledger rules** (`lib/materials/stock-ledger.ts`, pure function + transactional service):
- `available = stockOnHand − stockReserved` (never negative in a valid state).
- `receipt +q` → onHand += q. `reservation +q` → reserved += q (requires available ≥ q). `release +q` → reserved −= q. `consumption +q` → onHand −= q and, if it comes from a reservation, reserved −= min(q, reservedForRequirement). `return +q` → onHand += q. `adjustment ±q` (manager only, reason required) → onHand += q.
- Every write = insert StockMovement + `$inc` Material caches + update requirement quantities in **one MongoDB transaction** (`session.withTransaction`). The cached values must always equal the ledger replay (`recomputeStock(materialId)`), which an integration test asserts.

### 4.2 Photos & project history

```ts
// db/models/ProjectMedia.ts
{
  companyId, projectId: { type: ObjectId, ref: "Project", required: true },
  workItemId: { type: ObjectId, ref: "WorkItem", default: null },
  kind: { type: String, enum: ["photo","video","document","comment"], required: true },
  phase: { type: String, enum: ["before","during","after"], default: "during" },
  category: { type: String, enum: ["progress","defect","incident","unexpected","delivery","document","other"], default: "progress" },
  title: { type: String, default: null, maxlength: 200 },
  comment: { type: String, default: null, maxlength: 4000 },
  original: { storageKey: String, originalName: String, mimeType: String, sizeBytes: Number, checksum: String, width: Number, height: Number },
  thumbnail: { storageKey: { type: String, default: null }, width: Number, height: Number },
  display: { storageKey: { type: String, default: null } },     // web-optimised JPEG (max 2048px, EXIF stripped)
  processingStatus: { type: String, enum: ["pending","ready","failed"], default: "pending" },
  capturedAt: { type: Date, default: null },                    // from EXIF/device; fallback createdAt
  location: { lat: Number, lng: Number, accuracyM: Number },    // kept ONLY if CompanySettings.media.keepGps === true
  uploadedBy: { type: ObjectId, ref: "User", required: true },
  sharedExternally: { type: Boolean, default: false },          // visible to external participants of shared threads
  linkedAmendmentId: { type: ObjectId, default: null },         // filled by M07
  deletedAt, deletedBy
}
indexes: { companyId:1, projectId:1, capturedAt:-1 }, { companyId:1, projectId:1, phase:1, category:1 }, { companyId:1, workItemId:1 }
```

The **original object is never modified or overwritten.** Derivatives (display, thumbnail) are separate keys: `companies/<cid>/projects/<pid>/media/<uuid>/{original.<ext>,display.jpg,thumb.jpg}`.
Project history timeline = union of ProjectMedia + ProjectMessage (non-internal-only for external views) + StockMovement (deliveries/consumption) + AuditLog entries for the project, sorted by time (`lib/projects/timeline.ts`).

Add `media: { keepGps: Boolean (default false), maxUploadMb: Number (default 25) }` to `CompanySettings` (M02 model, additive).

### 4.3 Communication

```ts
// db/models/ProjectThread.ts
{
  companyId, projectId: { type: ObjectId, ref: "Project", required: true },
  title: { type: String, required: true, maxlength: 160 },
  visibility: { type: String, enum: ["internal","external"], required: true },
  memberUserIds: [{ type: ObjectId, ref: "User" }],     // empty = all users with projectChat.view on this project
  externalParticipantIds: [{ type: ObjectId, ref: "ExternalParticipant" }], // only for visibility=external
  lastMessageAt: Date, archivedAt: { type: Date, default: null }, createdBy
}
indexes: { companyId:1, projectId:1, lastMessageAt:-1 }

// db/models/ProjectMessage.ts
{
  companyId, projectId, threadId: { type: ObjectId, ref: "ProjectThread", required: true },
  author: { type: { type: String, enum: ["user","external","system"], required: true }, userId: ObjectId, externalParticipantId: ObjectId, displayName: String },
  kind: { type: String, enum: ["text","file","voice","video","system"], default: "text" },
  body: { type: String, default: "", maxlength: 8000 },
  attachments: [{ storageKey: String, originalName: String, mimeType: String, sizeBytes: Number, durationSec: Number, thumbnailKey: String }],
  mediaIds: [{ type: ObjectId, ref: "ProjectMedia" }],   // share existing project photos into a thread
  transcript: { text: String, status: { type: String, enum: ["none","pending","ready","failed"], default: "none" }, language: String },
  readBy: [{ userId: ObjectId, externalParticipantId: ObjectId, at: Date }],
  editedAt: Date, deletedAt
}
indexes: { companyId:1, threadId:1, createdAt:1 }, { companyId:1, projectId:1, createdAt:-1 }

// db/models/ExternalParticipant.ts
{
  companyId, projectId: { type: ObjectId, ref: "Project", required: true },
  role: { type: String, enum: ["customer","supplier","architect","subcontractor","other"], required: true },
  name: { type: String, required: true, maxlength: 140 }, email: { type: String, required: true, lowercase: true },
  phone: String, clientId: ObjectId, supplierId: ObjectId,
  tokenHash: { type: String, required: true },          // sha256 of 32-byte random token; raw token only in the email/link
  tokenExpiresAt: { type: Date, required: true },       // default now + 90 days, renewable
  revokedAt: { type: Date, default: null }, lastSeenAt: Date,
  permissions: { canPost: { type: Boolean, default: true }, canUpload: { type: Boolean, default: true }, canSeeSharedMedia: { type: Boolean, default: true } },
  invitedBy
}
indexes: { companyId:1, projectId:1 }, { tokenHash:1 } unique

// db/models/CompanyUsage.ts  (one doc per company per month)
{
  companyId, period: { type: String, required: true },  // "2026-12"
  storageBytes: { type: Number, default: 0 },           // running total for the company (copied forward monthly)
  voiceSeconds: { type: Number, default: 0 }, videoBytes: { type: Number, default: 0 },
  transcriptionSeconds: { type: Number, default: 0 }
}
unique index { companyId:1, period:1 }
```

Quotas (`lib/usage/quotas.ts`): the limits come from the company's entitlements (M09 Plan + overrides). Until M09, read `Company.quotas` with defaults `{ storageGb: 10, voiceMinutesPerMonth: 0, videoGbPerMonth: 0, transcriptionMinutesPerMonth: 0 }`. A value of 0 means the option is off even if the flag is on. Exceeding a quota → **402** `{ success:false, message: createI18nKey("usage.quotaExceeded"), quota, used }`. Super Admin edits these quotas in M09; in M06, add the fields to `Company` (additive) and a minimal admin form on `/admin/companies/[id]`.

### 4.4 Provider interfaces (ANCORA / MEDIVOICE readiness)

```ts
// lib/materials/inventory-provider.ts
export interface InventoryProvider {
  name: "roby" | "ancora";
  getAvailability(companyId: string, materialIds: string[]): Promise<Record<string, { onHand: number; reserved: number; available: number }>>;
  reserve(input: { companyId: string; requirementId: string; quantity: number; userId: string }): Promise<void>;
  release(...): Promise<void>; recordReceipt(...): Promise<void>; recordConsumption(...): Promise<void>;
}
// lib/media/voice-provider.ts
export interface VoiceProvider { name: "openai" | "medivoice"; transcribe(input: { storageKey: string; mimeType: string; languageHint?: "fr"|"en"|"de"|"lb" }): Promise<{ text: string; language: string; durationSec: number }>; }
```

Only the `roby` / `openai` implementations are built. The choice comes from env (`INVENTORY_PROVIDER=roby`, `VOICE_PROVIDER=openai`). Write a short `docs/milestones/notes/ancora-medivoice-assessment.md` describing which methods an adapter would need and what to check in those codebases.

## 5. Backend steps

### B1: Models, permissions, feature wiring

```
Implement M06/B1.
1. Create the models in M06 §4 exactly: Material, StockMovement, MaterialRequirement, PurchaseOrder, ProjectMedia, ProjectThread, ProjectMessage, ExternalParticipant, CompanyUsage. Declare all indexes. Add additively: CompanySettings.media {keepGps,maxUploadMb}; Company.quotas {storageGb, voiceMinutesPerMonth, videoGbPerMonth, transcriptionMinutesPerMonth}; Company.featureFlags voiceMessages/videoMessages/aiTranscription (default false) if not already added; NOTIFICATION_TYPES += "materials_available","delivery_risk","po_pending_approval","po_received","project_message","media_added".
2. Add moduleKeys materials, purchaseOrders, projectMedia, projectChat to ROLE_MATRIX_MODULES, PermissionModuleKey and getDefaultModulePermissions using the defaults table in 00-GROUND-RULES §4.1.
3. Add Counter key "po:<year>" formatting "BC-YYYY-NNN" in lib/numbering (reuse the M02 numbering-format engine if present: entity "purchaseOrder").
4. Create lib/projects/access.ts helper assertProjectAccess({ companyId, projectId, userId, permissions }) → loads the project with { _id, companyId, deletedAt:null }, 404 otherwise. For roles technician/standard_user it also requires an active ProjectAssignment for the user (field staff only see their projects; managers/admins see all). Reuse it in every M06 route.
5. Create lib/projects/financial-mask.ts: stripMoney(obj, paths[]) removing purchasePriceExclTax, unitPriceExclTax, totals, unitCostExclTax when the caller lacks projectFinancials.view.
Tests: tests/unit/permissions/m06-defaults.test.ts (each role × new module equals the table); tests/unit/projects/financial-mask.test.ts; tests/integration/projects/access.test.ts (technician assigned vs not assigned; other company → 404).
Run: npm run test:unit && npm run test:int.
```

### B2: Stock ledger service (transactional, derived stock)

```
Implement M06/B2.
1. lib/materials/stock-ledger.ts:
   - pure applyMovement(state:{onHand,reserved}, movement) → new state or throws LedgerError("INSUFFICIENT_AVAILABLE"|"INSUFFICIENT_RESERVED"|"NEGATIVE_ON_HAND"|"INVALID_QUANTITY"). Rules from M06 §4.1.
   - recordMovement({ companyId, materialId, type, quantity, projectId?, requirementId?, purchaseOrderId?, purchaseOrderLineId?, unitCostExclTax?, note?, userId, idempotencyKey? }) inside mongoose session.withTransaction: load material (companyId-scoped), applyMovement, insert StockMovement, $inc caches, update requirement quantities and recompute requirement.status via deriveRequirementStatus(req) (pure).
   - recomputeStock(companyId, materialId) replays the ledger and returns {onHand,reserved}; repairStockCache() admin-only fixer.
   - Idempotency: same idempotencyKey twice → second call returns the first movement, no double count.
2. lib/materials/inventory-provider.ts with RobyInventoryProvider using the ledger; getInventoryProvider() reads INVENTORY_PROVIDER (only "roby" implemented; "ancora" throws NotImplemented with a clear message). Add env to .env.example.
3. Write docs/milestones/notes/ancora-medivoice-assessment.md (max 1 page).
Tests:
- tests/unit/materials/stock-ledger.test.ts: it.each over every movement type with valid/invalid states; decimals (0.001); reservation exactly equal to available; consumption larger than reserved draws from free stock only if available; adjustment negative below zero → error. 100% branch coverage on applyMovement and deriveRequirementStatus.
- tests/integration/materials/ledger.test.ts: 30 concurrent reservations competing for 10 units of 1 unit each → exactly 10 succeed, caches == recomputeStock; idempotency; cross-company materialId → not found.
Run: npm run test:unit && npm run test:int.
```

### B3: Materials & requirements API

```
Implement M06/B3. Routes (all authorizeCompanyRoute({ moduleKey:"materials", action, feature:"construction" }), Zod schemas in validators/material.schema.ts, repository db/repository/material.ts):
- GET/POST /api/materials ; GET/PATCH/DELETE(soft) /api/materials/[id] ; GET /api/materials/[id]/movements (paginated ledger)
- POST /api/materials/[id]/adjust {quantity (±), reason} → action "manage"
- POST /api/materials/[id]/receive {quantity, unitCostExclTax?, note} (receipt without PO, e.g. counter purchase) → "edit"
- GET/POST /api/projects/[id]/material-requirements ; PATCH/DELETE /api/projects/[id]/material-requirements/[reqId]
- POST /api/projects/[id]/material-requirements/[reqId]/reserve {quantity?} (default = min(available, required-reserved)) 
- POST /api/projects/[id]/material-requirements/[reqId]/release {quantity}
- POST /api/projects/[id]/material-requirements/[reqId]/consume {quantity, note?, mediaId?} → moduleKey "materials" action "edit"; technicians allowed only on assigned projects (assertProjectAccess).
- GET /api/projects/[id]/materials/overview → per requirement: required, reserved, ordered, received, consumed, shortage = max(0, required - reserved - (ordered - received)), status, neededBy, risk flags. Totals with money only if projectFinancials.view.
- POST /api/projects/[id]/material-requirements/from-work-items {workItemIds[], ratios[{materialId, qtyPerUnit}]} optional helper: creates requirements = workItem.contractQuantity × qtyPerUnit (rounded roundQty). Quoted work items are NEVER changed.
Rules: materialId/workItemId must belong to the same company AND project (400 otherwise); quantities > 0 with max 3 decimals; every mutation writes AuditLog (buildFieldDiff) and emitActivityChanged.
Tests: tests/api/materials/*.spec.ts per 01-TESTING-STRATEGY §4.3 for every route (401/403 role/403 feature off on Beta/400/404 other company/happy path response schema/money stripped for technician). tests/integration/materials/overview.test.ts shortage maths with partial orders.
Register params materialId/reqId in tests/security/id-params.ts and classify routes as "company".
Run: npm run test:int && npm run test:api && npm run test:security.
```

### B4: Purchase orders: create from shortages, approve, send, receive

```
Implement M06/B4. Repository db/repository/purchase-order.ts, validators/purchase-order.schema.ts, moduleKey "purchaseOrders".
State machine lib/materials/po-state.ts (pure): draft→pending_approval (create/edit right) ; pending_approval→approved (manage right; approver ≠ requester unless role administrator) ; pending_approval→draft (reject with reason) ; approved→sent (send) ; sent→partially_received|received (receipt) ; partially_received→received ; draft|pending_approval|approved→cancelled ; sent→cancelled only if no receipt. Any other transition → 409.
Routes:
- GET/POST /api/purchase-orders ; GET/PATCH/DELETE /api/purchase-orders/[id] (PATCH only in draft; lines recomputed server-side with roundMoney per line)
- POST /api/purchase-orders/from-shortages {projectId, requirementIds?} → groups shortages by material.defaultSupplierId (materials without supplier returned in "unassigned" list), one draft PO per supplier, number allocated only at creation via Counter "po:<year>".
- POST /api/purchase-orders/[id]/submit | /approve | /reject {reason} | /cancel {reason}
- POST /api/purchase-orders/[id]/send {recipients: string[] (default supplier.email), message?} → requires status approved; renders lib/pdf/PurchaseOrderPdfTemplate.tsx (reuse company header block of QuotePdfTemplate), stores PDF under companies/<cid>/purchase-orders/<id>/<number>.pdf, emails via new sendPurchaseOrder() in lib/email.ts (EN/FR by company locale), sets sentAt/sentTo, status sent. Idempotent: second call while sent → 409 unless {resend:true}.
- GET /api/purchase-orders/[id]/pdf → authorized download (lib/storage/authorize-file.ts).
- POST /api/purchase-orders/[id]/receipts {lines:[{lineId, quantity}], note?, deliveryNoteMediaId?} → validates quantity ≤ quantity - receivedQty (over-delivery rejected 400 unless {allowOverDelivery:true} by manage right), records ledger "receipt" movements (idempotencyKey = receiptId+lineId), and if the line has requirementId AND company setting autoReserveOnReceipt (default true) also "reservation" up to the remaining requirement need. Updates status partially_received/received.
- After a receipt makes a requirement "available" (reserved ≥ required), enqueue notification "materials_available" to the project supervisor(s) (ProjectAssignment role supervisor) via M05 push + email + in-app Notification.
Delivery risk job: add lib/cron/delivery-risk-pass.ts called from the existing /api/cron route family (new route /api/cron/delivery-risks protected by CRON_SECRET, classified "cron"; add to vercel.json every 2 hours, plus local scheduler entry). Flags POs: overdue (expectedDeliveryDate < now and not received), short_delivery (PO closed via POST /api/purchase-orders/[id]/close-short {reason} while any line has receivedQty < quantity; that endpoint sets status received and keeps the missing quantities as a new shortage on the linked requirement), needed_before_expected (linked requirement.neededBy < expectedDeliveryDate). New flags → "delivery_risk" notification to managers (role administrator/manager with purchaseOrders.view), deduplicated per PO+flag (use Redis lock lib/cron/redis-lock.ts and store notified flags on the PO).
Tests: unit po-state (every allowed + forbidden transition, 100% branch), PO totals; integration from-shortages grouping, receipt partial→full, over-delivery rejection, ledger consistent, risk pass idempotent (run twice → one notification); api specs for every route incl. approver==requester rule; email lands in outbox with PDF attachment (application/pdf, >1KB).
Run: npm run test:unit && npm run test:int && npm run test:api && npm run test:security.
```

### B5: Project media: upload, process, timeline

```
Implement M06/B5. moduleKey "projectMedia". Install sharp and exifr (only new deps allowed here).
1. POST /api/projects/[id]/media/presign {fileName, mimeType, sizeBytes, kind} → validates allow-list (image/jpeg, image/png, image/webp, image/heic, image/heif, video/mp4, video/quicktime, application/pdf, office docs) and size ≤ CompanySettings.media.maxUploadMb (video ≤ 200 MB only if videoMessages on, else 400), checks storage quota (402), returns { uploadUrl, storageKey, mediaDraftToken } with key companies/<cid>/projects/<pid>/media/<uuid>/original.<ext>.
2. POST /api/projects/[id]/media {storageKey, mediaDraftToken, kind, phase, category, workItemId?, title?, comment?, capturedAt?, location?} → verifies the key prefix belongs to this company+project, object exists (HEAD via storage driver), computes checksum, creates ProjectMedia (processingStatus pending), increments CompanyUsage.storageBytes, enqueues "media-process" job. Comment-only entries (kind comment) need no file.
3. Worker workers/project-media-worker.ts (BullMQ queue "project-media", pattern of workers/expense-draft-ocr-worker.ts; npm script "worker:project-media"): download original; HEIC → JPEG via lib/media/heic.ts (extracted from lib/expenses/upload.ts, keep expenses using it); read EXIF with exifr (capturedAt, GPS); create display.jpg (max 2048px, quality 82, EXIF stripped by sharp default) and thumb.jpg (400px); store location only if CompanySettings.media.keepGps; set ready. On error: failed + error message, retries 3 with backoff. Videos: no transcoding; thumbnail = none (UI shows a video icon). The ORIGINAL object is never rewritten.
4. GET /api/projects/[id]/media?phase&category&workItemId&kind&from&to&page&limit ; GET/PATCH(comment,title,phase,category,workItemId,sharedExternally)/DELETE(soft, manage or uploader within 24h) /api/projects/[id]/media/[mediaId] ; GET /api/projects/[id]/media/[mediaId]/file?variant=original|display|thumb → authorized presigned URL (300 s).
5. GET /api/projects/[id]/timeline?cursor&limit → lib/projects/timeline.ts merges ProjectMedia, ProjectMessage (thread visibility respected for the caller), StockMovement (receipt/consumption for this project), project AuditLog entries; cursor pagination by (occurredAt,_id) desc; each item {type, at, actor, summary, refs}. Money-bearing items stripped without projectFinancials.
6. On media created with category defect/incident/unexpected → in-app + push notification "media_added" to project managers.
Tests: unit storage key builder & allow-list; integration worker with fixtures tests/fixtures/images/{sample.jpg, sample-gps.jpg, sample.heic} (GPS removed when keepGps=false and kept when true; original checksum unchanged after processing; thumbnail ≤ 400px); timeline ordering & cursor stability; api specs incl. technician unassigned → 404, other company storageKey reuse → 400, quota exceeded → 402.
Perf budget: GET media list and timeline (limit 30, project with 2,000 media) p95 ≤ 300 ms; add to tests/perf/budgets.json and seed-perf.
Run: npm run test:unit && npm run test:int && npm run test:api && npm run test:security.
```

### B6: Threads, messages, external participants

```
Implement M06/B6. moduleKey "projectChat".
Internal API:
- GET/POST /api/projects/[id]/threads ; PATCH /api/projects/[id]/threads/[threadId] (title, memberUserIds, archive) 
- GET /api/projects/[id]/threads/[threadId]/messages?before&limit (default 30) ; POST (text body ≤ 8000; attachments via the same presign flow as media with area "chat"; mediaIds must belong to the project) ; PATCH own message within 15 min (editedAt) ; DELETE own (soft) or manage
- POST /api/projects/[id]/threads/[threadId]/read → readBy upsert ; unread counts in GET threads (per caller)
- POST /api/projects/[id]/external-participants {role,name,email,clientId?,supplierId?,permissions} → creates participant, raw token = crypto.randomBytes(32).toString("base64url"), stores sha256 hash, emails link `${APP_URL}/external/<token>` (EN/FR) ; GET list ; PATCH permissions ; POST /[pid]/revoke ; POST /[pid]/renew (new token, old invalid)
- Thread visibility rules: internal threads never accept externalParticipantIds (400). External thread membership is explicit.
Voice/video:
- kind "voice" requires feature voiceMessages (403 otherwise) and quota voiceMinutesPerMonth>used (402); duration from client metadata verified server-side by the worker (ffprobe NOT available → use the duration sent by the client capped at 300 s and verify on transcription response); kind "video" requires videoMessages + quota.
- Transcription: if aiTranscription on, enqueue "transcribe" job → lib/media/voice-provider.ts OpenAIVoiceProvider (POST https://api.openai.com/v1/audio/transcriptions with model from env TRANSCRIPTION_MODEL, default "whisper-1"; AI_MOCK returns fixture) → updates message.transcript, increments CompanyUsage.transcriptionSeconds. getVoiceProvider() reads VOICE_PROVIDER ("openai" only; "medivoice" throws NotImplemented).
Public external API (classified "public-token", resolves company ONLY from the participant record):
- GET /api/external/[token] → { project: {name, siteAddress city only}, participant: {name, role}, threads: only external threads where participant is a member, not archived }
- GET /api/external/[token]/threads/[threadId]/messages ; POST message (if canPost; attachments if canUpload; text only — voice/video never for externals) ; GET /api/external/[token]/files/[messageId]/[index] and /media/[mediaId] (only if media.sharedExternally and canSeeSharedMedia and the media is referenced in a thread they belong to)
- Invalid/expired/revoked token → 404 (constant-time compare via hash lookup). Rate limit 60 req/min per token and 20 req/min per IP for message POST (Redis, reuse ioredis connection pattern), 429 otherwise. lastSeenAt updated at most once per 5 min.
Notifications: new message → in-app "project_message" + push to internal members except author (batched job); new message from internal in external thread → email to external participants (max 1 email per participant per 15 min, digest).
Tests: unit token hashing/compare, visibility rules, quota checks (100% branch); integration unread counts, transcription job with AI_MOCK, digest throttling; api specs for every internal route; security: external token of project A cannot read project B threads, internal thread never visible externally, revoked/expired token → 404, rate limit 429, voice upload rejected when feature off (403) and quota 0 (402), external cannot fetch non-shared media.
Run: npm run test:unit && npm run test:int && npm run test:api && npm run test:security.
```

### B7: Usage tracking & Super Admin quota controls (minimal, extended in M09)

```
Implement M06/B7.
1. lib/usage/quotas.ts: getCompanyQuotas(companyId) (Company.quotas with defaults, overridden later by M09 entitlements), getUsage(companyId, period), assertQuota({companyId, metric, increment}) → throws QuotaExceededError → routes map to 402. recordUsage() uses $inc with upsert on CompanyUsage {companyId, period}.
2. Storage bytes: increment on media/chat upload finalisation, decrement on hard purge only (soft delete does not free quota). Monthly roll-over carries storageBytes forward (computed lazily on first write of a new period).
3. Admin: GET/PATCH /api/admin/companies/[id]/quotas (admin session) and show/edit the 4 quotas + 3 feature flags (voiceMessages, videoMessages, aiTranscription) on app/admin/companies/[id]/page.tsx, with current-month usage. Changes written to AuditLog.
4. GET /api/settings/usage (company admin, settings.view) → quotas + usage for the current period.
Tests: unit assertQuota edge cases (exactly at limit allowed? → allowed when used+increment ≤ limit; 0 = off); integration concurrent increments; api admin routes (CRM cookie → 401/403).
Run: npm run test:unit && npm run test:int && npm run test:api && npm run test:security.
```

## 6. Frontend steps

All pages: loading skeleton, empty state (`components/ui/EmptyState.tsx`), error with retry (`ErrorMessage.tsx`), 360px without horizontal scroll, labels in EN+FR under namespaces `materials.*`, `purchaseOrders.*`, `projectMedia.*`, `projectChat.*`, `external.*`, `usage.*`. Money columns hidden (not "€0") when the API omits them. Each key control gets a `data-testid`.

### F1: Materials catalogue & project materials tab

```
Implement M06/F1.
- hooks/useMaterials.ts, hooks/useMaterialRequirements.ts (SWR, keyed by URL).
- app/materials/page.tsx: data table (components/data-table.tsx) with name, SKU, unit, on hand, reserved, available (badge red if < reorderLevel), default supplier, purchase price (only if returned). Mobile: cards. Create/edit in a Sheet (components/ui/sheet.tsx) with react-hook-form + validators/material.schema.ts. Row action "Adjust stock" (dialog, reason required) and "Movements" (drawer with ledger list). testids: materials-create, materials-row-<id>, materials-adjust-submit.
- Project tab "Materials" in app/projects/[id] (tab registry from M03): table of requirements with progress chips required/reserved/ordered/received/consumed, shortage highlighted, neededBy date, status badge (components/ui/StatusBadge.tsx). Actions: add requirement (material combobox with search + inline create), Reserve, Release, Consume (numeric keypad-friendly input: inputMode="decimal", accepts "12,5" and "12.5"), "Create purchase orders for shortages" (calls from-shortages, then routes to the created drafts; shows "unassigned materials need a supplier" warning list). testids: req-add, req-reserve-<id>, req-consume-<id>, req-create-pos.
- Sidebar entry "Materials" under a "Construction" group, only when feature construction on and materials.view (follow components/app-sidebar.tsx + /api/sidebar pattern).
```

### F2: Purchase orders

```
Implement M06/F2.
- hooks/usePurchaseOrders.ts.
- app/purchase-orders/page.tsx: list with status filter chips (draft, pending approval, approved, sent, partially received, received, cancelled), supplier filter, risk badges (overdue / short delivery / needed before expected) with text labels, sortable by expected date.
- app/purchase-orders/[id]/page.tsx: header (number, supplier, project link, status, expected date), editable lines in draft (material, qty decimal, unit price, VAT, computed totals shown read-only from server response after save), action bar driven by allowed transitions returned by the API (submit/approve/reject/send/cancel; hide unavailable ones). Send dialog: recipients multi-input (default supplier email, add more, validates emails), optional message, preview PDF link. Receive dialog: per line remaining qty, input received qty, optional delivery note photo (reuses media upload component from F3), confirmation summary. Timeline of receipts.
- Approval inbox badge in sidebar for users with purchaseOrders.manage (count of pending_approval) via existing badge mechanism (/api/sidebar/badges).
testids: po-submit, po-approve, po-send-open, po-send-confirm, po-receive-open, po-receive-confirm, po-line-qty-<n>.
```

### F3: Photos capture & project timeline (mobile first)

```
Implement M06/F3.
- components/projects/media/MediaUploader.tsx: <input type="file" accept="image/*,video/*,application/pdf" capture="environment" multiple> + drag&drop on desktop; per-file chips with progress (XHR upload to presigned URL with progress events), retry on failure, phase segmented control (Before/During/After), category select, optional work item select (searchable), comment textarea. Queue uploads sequentially on mobile (max 2 parallel) to avoid memory issues. Large images are uploaded as-is (no client resize) to preserve originals.
- Project tab "Photos": masonry/grid of thumbnails (lazy loading, width/height set to avoid CLS) grouped by date, filters (phase, category, work item), lightbox (Dialog) with display variant, "Download original" button, comment, uploader, capturedAt, before/after compare toggle when a work item has both. Processing state placeholder; failed state with "retry processing" for managers.
- Project tab "History": vertical timeline (lib output of /timeline) with icons per type, infinite scroll (cursor), sticky date headers; tapping an item deep-links to media/message/PO.
- /field page (from M05) gets two big buttons for assigned projects: "Take photo" and "Report a problem" (category defect/incident/unexpected, comment required).
testids: media-upload-input, media-upload-submit, media-filter-phase, media-item-<id>, timeline-item-<id>, field-take-photo.
Perf: thumbnails via <img loading="lazy" decoding="async"> with explicit sizes; page JS < 250 kB gz.
```

### F4: Project communication UI + external portal

```
Implement M06/F4.
- Project tab "Messages": left list of threads (internal lock icon / external globe icon + participant avatars, unread count), right pane conversation (mobile: list → full-screen conversation with back button). Composer: textarea (Enter to send on desktop, button on mobile), attach files (reuse presign), "Share project photos" picker (from ProjectMedia), voice record button ONLY if feature voiceMessages (MediaRecorder API, audio/webm or audio/mp4 on Safari, max 5 min, visible timer, cancel) , video attach ONLY if videoMessages. Messages show transcript (collapsible) when ready, "transcribing…" when pending. Quota exceeded (402) shows a clear toast with the usage numbers and "Contact your administrator".
- Thread settings dialog: title, internal members, external participants (only for external threads).
- External participants management (project Settings sub-tab): invite (role, name, email), list with last seen, revoke, renew link, copy link (navigator.clipboard + navigator.share on mobile).
- Public page app/external/[token]/page.tsx (no CRM shell, company logo + project name, language switch EN/FR, works without login): thread list and conversation, composer (text + file if allowed), shared photos gallery. 404 page for invalid/expired links with a neutral message.
- Polling: SWR refreshInterval 10 s on the open conversation, 30 s on thread list (no websockets in this milestone).
testids: chat-thread-<id>, chat-composer-input, chat-send, chat-voice-record, ext-invite-submit, ext-revoke-<id>, external-composer-input, external-send.
A11y: messages list has role="log" aria-live="polite"; record button has aria-pressed.
```

### F5: Admin quotas and company usage

```
Implement M06/F5. On app/admin/companies/[id]/page.tsx add a "Options & quotas" card: switches voiceMessages/videoMessages/aiTranscription, numeric inputs for the 4 quotas, current month usage bars. In app/settings (company admin) add a read-only "Usage" section (storage used / limit, voice minutes, video, transcription). testids: admin-quota-save, settings-usage-card.
```

## 7. Test steps

| ID | Layer | What |
|---|---|---|
| T1 | Unit | stock ledger applyMovement + deriveRequirementStatus (100% branch), PO state machine (100% branch), PO totals rounding, storage key/allow-list, token hashing, quota checks, financial mask, timeline merge ordering |
| T2 | Integration | ledger transactions + concurrency (30 reservations / 10 units), cache == replay, PO receipt partial/full & over-delivery, from-shortages grouping, delivery-risk pass idempotency, media worker (HEIC, GPS strip/keep, original untouched, thumb size), transcription with AI_MOCK, unread counts, usage concurrency |
| T3 | API | every route in B3–B7: 401, 403 (role per §4.1 table), 403 feature off (Beta), 400 validation, 404 other company, happy path response Zod schema, money stripped for technician/standard_user, 402 quota, 409 invalid transition |
| T4 | Security | classify every new route (`company`, `public-token` for `/api/external/*`, `cron` for delivery risks, `admin` for quotas); add params `materialId, reqId, purchaseOrderId (id), mediaId, threadId, participantId (pid), messageId, token` to `tests/security/id-params.ts` with Alpha seed ids; tenant matrix passes; external token isolation, revoke/expiry, rate limits, presigned URL ≤ 300 s, storageKey of another company rejected; static findById test still green |
| T5 | E2E (desktop-chrome, mobile-chrome Pixel 7, mobile-safari iPhone 14) | (a) manager defines 2 requirements → reserves → shortage → creates PO from shortages → submit → second manager approves → send (email in outbox with PDF) → receive partial → receive rest → supervisor gets in-app notification "materials available" → technician consumes 2.5 units on mobile; (b) technician on mobile uploads a "before" photo + "defect" photo with comment on an assigned project, manager sees them in Photos and History; GPS not exposed; (c) internal thread message + external participant invited → open magic link in a new context (no cookies) → sees only external thread → replies → internal user sees reply; revoke → link shows 404 page; (d) voice button hidden when feature off |
| T6 | A11y | axe on /materials, /purchase-orders, /purchase-orders/[id], project tabs Materials/Photos/History/Messages, /external/[token]: 0 serious/critical; keyboard: send message with Enter, close lightbox with Escape |
| T7 | Perf | extend `seed-perf.ts`: 500 materials, 50k stock movements, 2,000 media and 5,000 messages on one project; budgets: materials list ≤ 300 ms p95, project materials overview ≤ 400 ms, PO list ≤ 300 ms, media list/timeline ≤ 300 ms, thread messages page ≤ 200 ms; `expectIndexUsed` on each hot query; mobile LCP < 2.5 s on Photos tab with 60 thumbnails |
| T8 | Regression | M00 baseline E2E green; supplier CRUD unchanged; expenses HEIC upload still works after extracting lib/media/heic.ts |

Seed additions (`scripts/seed-test.ts`, append only): Alpha: 6 materials (2 with default supplier, 1 without), project P1 requirements (one fully stocked, one partial, one zero stock), 1 PO in each status draft/pending_approval/sent, 6 media (3 phases), 1 internal + 1 external thread with 1 external participant (token printed into `.seed-ids.json` as raw token **for tests only**), CompanyUsage for current month. Beta: 1 material, 1 media (for cross-tenant tests).

## 8. Manual QA checklist

- [ ] On a real iPhone: take a photo from the project Photos tab (HEIC) → thumbnail appears within ~10 s, "Download original" returns the original HEIC with the same size.
- [ ] Photo with location, company setting keepGps OFF → location not shown and not in the display JPEG (check with an EXIF viewer); switch ON → location stored.
- [ ] Create requirements, reserve, create POs from shortages: one draft per supplier; material without supplier is listed as a warning.
- [ ] The person who submitted a PO (manager) cannot approve it; a different manager or an admin can.
- [ ] Send PO → supplier email (use your own address) contains a correct PDF (number BC-YYYY-NNN, lines, totals, delivery address).
- [ ] Receive part, then the rest → stock on hand increases; requirement becomes "available"; the supervisor gets a push notification on phone.
- [ ] Set an expected date in the past → after the cron (or calling `/api/cron/delivery-risks` with the secret) a "delivery risk" alert appears once (not twice).
- [ ] Log in as a technician: no prices anywhere (materials, POs hidden if no right, project materials tab without money).
- [ ] External link opened in a private window: only the external thread is visible; posting works; after revoke → neutral "link not valid" page.
- [ ] Voice button invisible until Super Admin enables voice + sets a quota; then record a 10 s message on mobile; transcript appears (staging with real OpenAI key) and usage increases.

## 9. Pitfalls

- **Quoted work items ≠ material requirements.** Never write into `WorkItem` from materials code; link by `workItemId` only.
- Stock caches must change **only** through `recordMovement` inside a transaction. A direct `$set stockOnHand` anywhere is a bug.
- Don't reuse ticket models for project chat; copy the pattern. Ticket unread logic is per ticket and per user.
- External routes have **no session**: never call `getMe` there; the company comes from the participant record. Never return internal user emails or phone numbers to externals.
- iOS Safari `MediaRecorder` produces `audio/mp4`; Chrome produces `audio/webm`. Accept both and send the right mimeType to the transcription API.
- `sharp` is a native module. Run the worker in Node (not edge), and make sure the deployment builds it (`npm rebuild sharp` if needed). It is **not** imported in route handlers.
- PO numbers are allocated once at creation (Counter). A cancelled PO keeps its number, and numbers are never reused.
- Rate limiting and digest throttling use Redis. In tests, use the in-memory fallback already used by the OTP flows, or a test Redis double.

## 10. Gate

01-TESTING-STRATEGY.md §8, all green, plus `npm run worker:project-media` starts cleanly. Tag `m06-done`.
