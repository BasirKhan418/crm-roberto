# ANCORA / MEDIVOICE: adapter assessment (M06 §4.4)

Neither codebase was available while M06 was built. ROBY therefore talks to two seams, each with one native
implementation, chosen by env at call time (never at import): `INVENTORY_PROVIDER=roby` and `VOICE_PROVIDER=openai`.
Any other value fails loudly with a clear message instead of silently falling back.

## InventoryProvider (`lib/materials/inventory-provider.ts`)

| Method | Native "roby" behaviour | What an ANCORA adapter must guarantee |
|---|---|---|
| `getAvailability(companyId, materialIds)` | `{onHand, reserved, available}` from the Material caches | Same numbers per ROBY material id (map via `Material.externalRef {provider:"ancora", id}`); unknown ids absent |
| `reserve({companyId, requirementId, materialId, quantity, userId, idempotencyKey?})` | ledger "reservation" (refused when available < q) | Atomic reservation, refusal when not enough stock, idempotent on the key |
| `release(...)` | ledger "release" | Exact inverse of `reserve` |
| `recordReceipt({…, unitCostExclTax?, purchaseOrderId?, purchaseOrderLineId?})` | ledger "receipt" (idempotency key `<receiptId>:<lineId>`) | Idempotent receipt per PO line; returns the stock after it |
| `recordConsumption({…, projectId?, requirementId?})` | ledger "consumption" (cost = material purchase price, M06-D11) | Consumption from the project's reservation first; cost per unit available for profitability |

Requirements, purchase orders, approvals, PDFs, notifications and profitability stay in ROBY; only stock quantities
move to the provider. Until an adapter exists, the ROBY ledger stays the source of truth.

**Check in the ANCORA codebase:** (1) is there a stable material/article id and a SKU we can map to `externalRef`?
(2) does it support reservations per project/job, or only on-hand stock? (3) transactional guarantees: can a
reservation fail atomically when stock is short, and is there an idempotency key or a client reference on receipts?
(4) multi-company: one ANCORA tenant per ROBY company, and how it authenticates (API keys per company)? (5) units and
decimals (ROBY: 3 decimals, `m²`, `kg`, `rouleau`…); (6) push (webhooks) or pull for stock changes made inside ANCORA,
so ROBY's caches can be refreshed; (7) rate limits and latency (the materials overview reads availability for every
requirement of a project).

## VoiceProvider (`lib/media/voice-provider.ts`, built in M06/B6)

| Method | Native "openai" behaviour | What a MEDIVOICE adapter must guarantee |
|---|---|---|
| `transcribe({storageKey, mimeType, languageHint?: "fr"\|"en"\|"de"\|"lb"})` → `{text, language, durationSec}` | `/v1/audio/transcriptions` (`TRANSCRIPTION_MODEL`), `AI_MOCK` in tests | Accepts `audio/webm` (Chrome) and `audio/mp4` (iOS Safari), returns the detected language and the billed duration in seconds (usage quota `transcriptionSeconds`) |

**Check in the MEDIVOICE codebase:** (1) supported input formats and maximum length/size; (2) Luxembourgish (`lb`)
and German support, and how a language hint is passed; (3) synchronous answer or job + callback (the ROBY worker can
poll, but a callback needs a public route classified `webhook`); (4) data residency and retention of the audio
(GDPR: ROBY keeps the original in its own storage, the provider must not keep it); (5) pricing unit (seconds,
minutes, characters) to map onto the per-company quota; (6) authentication (per company or one platform key).
