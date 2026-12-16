# ROBY HUB Garages: paid external services (decision needed)

*16 December 2026. The prices below come from public sources found on that date. They are indicative only and must be confirmed by a quote from each provider.*

The garage module works without any of these services. Everything below is optional. We have connected none of them, and we will not connect any until you agree to the cost.

## What already works at no extra cost

- **Reading the registration certificate:** OCR runs on our own servers, with no per-scan fee. It reads the plate, VIN, make, model, version, first registration date, engine size, power, fuel and colour from the certificate codes. The user checks every field before saving.
- **Duplicate check:** done by VIN and plate against the garage's own vehicles.
- **Insurance document types:** suggested from the file name and the first page.
- **Supplier invoices:** read by the existing expense OCR.

## Optional AI services (OpenAI, already used elsewhere in ROBY HUB)

These are switched on per garage with two options: "Garage AI assistant" (new) and "AI transcription" (already exists). Both are off by default.

| Use | What it adds | Indicative cost |
|---|---|---|
| AI step when reading certificates and claim documents | Better reading of unusual layouts. A value is kept only if it is printed on the document. | gpt-4.1-mini: about $0.40 per million input tokens and $1.60 per million output tokens. That is well under €0.01 per scan. |
| Assisted repair report | Drafts the customer summary and recommendations from the repair order's own facts. | Same model. Under €0.01 per draft. |
| Diagnosis dictation | Turns speech into text, counted against the garage's monthly transcription minutes. | About $0.003 to $0.006 per minute, depending on the model. whisper-1 is being retired by OpenAI in February 2027, so we will need to move to a newer transcription model. |

**Suggestion:** sell these as paid options, or include them with a monthly cap. The usage counters and quotas already exist.

## External data services (not integrated)

| Service | What it would add | Pricing found | Our view |
|---|---|---|---|
| **European VIN decoding** (e.g. Vincario / vindecoder.eu) | Full technical data from the VIN alone (equipment, engine code), with no document needed. | Pay per lookup. About €0.49 each for 100 lookups, falling to about €0.22 each for 5,000. 10,000+ on quote. | Useful for vehicles that arrive without papers. Best billed per lookup, or bundled with a cap. |
| **Luxembourg plate → vehicle lookup** | Fill in the vehicle from the plate alone. | We found no public per-plate API from the SNCA. Only a monthly open-data snapshot of all registered vehicles is available. | Not possible today without an agreement with the SNCA. We suggest asking them directly. |
| **Parts catalogue (TecDoc / TecAlliance)** | Parts by vehicle or VIN, OE and aftermarket references, cross-references. | No public price. It is an annual licence negotiated with TecAlliance, often based on revenue with a yearly minimum. Garage-level access exists. | Worth it only if garages order parts in ROBY HUB at volume. Ask TecAlliance for a quote. |

## Questions for you

1. Should the AI options be paid add-ons, or included with a monthly limit?
2. Should we ask Vincario (or another provider) for a VIN-decoding quote?
3. Should we contact the SNCA about plate lookups, and TecAlliance about TecDoc?

Sources: [Vincario – VIN decoder API pricing](https://vincario.com/blog/vin-decoder-api-pricing/), [OpenAI API pricing](https://developers.openai.com/api/docs/pricing), [Whisper API pricing 2026](https://convertaudiototext.com/blog/openai-whisper-api-pricing-2026), [TecDoc licence guide](https://happyweb.ro/en/post/complete-tecdoc-license-guide-for-online-auto-parts-stores), [TecDoc integration cost](https://happyweb.ro/en/post/how-much-does-a-tecdoc-integration-cost-license-development-and-maintenance), [Guichet.lu – registration number](https://guichet.public.lu/en/citoyens/transport/transports-individuels/vehicule-motorise/immatriculer-vehicule/numero-immatriculation.html), [Luxembourg Automotive Park open data](https://api.store/luxembourg-api/le-gouvernement-du-grand-duche-de-luxembourg-api/luxembourg-automotive-park-api).
