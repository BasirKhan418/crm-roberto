/**
 * Garage sector, phase 4 slice 2 (automotive requirements §16): fleet maintenance agreement of a company customer.
 */
import { z } from "zod";

const emptyToNull = (value: unknown) => (typeof value === "string" && value.trim() === "" ? null : value);
const text = (max: number) => z.preprocess(emptyToNull, z.string().trim().max(max, "garage.validation.textTooLong").nullable().optional());
const date = z.preprocess(emptyToNull, z.coerce.date({ message: "garage.validation.invalidDate" }).nullable().optional());
const percent = z.preprocess(emptyToNull, z.coerce.number({ message: "garage.validation.invalidNumber" }).min(0, "garage.fleet.validation.percentInvalid").max(100, "garage.fleet.validation.percentInvalid").nullable().optional());

/** PUT /api/clients/[id]/fleet: the agreement (null clears it). */
export const fleetAgreementSchema = z
  .object({
    agreement: z
      .object({ reference: text(80), startsAt: date, endsAt: date, labourDiscountPercent: percent, partsDiscountPercent: percent, includedServices: text(2000), notes: text(2000) })
      .strip()
      .refine((value) => !value.startsAt || !value.endsAt || value.endsAt.getTime() >= value.startsAt.getTime(), { path: ["endsAt"], message: "garage.validation.endBeforeStart" })
      .nullable(),
  })
  .strip();
export type FleetAgreementInput = z.infer<typeof fleetAgreementSchema>;
