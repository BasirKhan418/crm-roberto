/**
 * Garage sector, phase 5 slice 5 (automotive requirements §19): an assisted draft of the customer-facing summary and
 * recommendations of the quality-control & restitution report. Built ONLY from facts recorded on the repair order:
 * reception (reported issues, requested services), diagnosis, accepted additional work, parts consumed, test-drive
 * notes. The AI writes plain sentences from these facts and may not add any; the user edits before saving.
 */
export type AssistFacts = {
  vehicle: string | null;
  mileageKm: number | null;
  reportedIssues: string | null;
  requestedServices: string | null;
  diagnosis: string | null;
  additionalWork: string[];
  parts: string[];
  testDriveNotes: string | null;
};

export const ASSIST_TEXT_MAX = 2000;
export const ASSIST_AI_SCHEMA_NAME = "garage_assisted_report";
export const ASSIST_AI_JSON_SCHEMA: Record<string, unknown> = {
  type: "object",
  additionalProperties: false,
  properties: { summary: { type: "string" }, recommendations: { type: "string" } },
  required: ["summary", "recommendations"],
};

export function assistSystemPrompt(locale: "en" | "fr"): string {
  return [
    `You write, in ${locale === "fr" ? "French" : "English"}, the customer-facing end of a car repair report for a Luxembourg garage.`,
    "Use ONLY the facts given. Never add a fault, a part, a measurement, a price or a recommendation that is not supported by the facts.",
    "summary: 2 to 4 short sentences on what was found and done. recommendations: short follow-up advice that follows directly from the facts (e.g. a defect seen but not repaired), or an empty string when there is none.",
    "No greetings, no signature, no markdown.",
  ].join(" ");
}

export function assistUserPrompt(facts: AssistFacts): string {
  const lines = [
    facts.vehicle ? `Vehicle: ${facts.vehicle}` : null,
    facts.mileageKm != null ? `Mileage at reception: ${facts.mileageKm} km` : null,
    facts.reportedIssues ? `Issues reported by the customer: ${facts.reportedIssues}` : null,
    facts.requestedServices ? `Services requested: ${facts.requestedServices}` : null,
    facts.diagnosis ? `Diagnosis: ${facts.diagnosis}` : null,
    facts.additionalWork.length ? `Additional work accepted by the customer: ${facts.additionalWork.join("; ")}` : null,
    facts.parts.length ? `Parts used: ${facts.parts.join("; ")}` : null,
    facts.testDriveNotes ? `Test drive: ${facts.testDriveNotes}` : null,
  ].filter(Boolean);
  return lines.join("\n");
}

/** Facts worth a draft: at least a diagnosis, an accepted extra or parts used. */
export function hasAssistFacts(facts: AssistFacts): boolean {
  return Boolean(facts.diagnosis || facts.additionalWork.length || facts.parts.length || facts.reportedIssues || facts.requestedServices);
}

export function cleanAssistText(value: unknown): string {
  return typeof value === "string" ? value.replace(/[*#`]/g, "").replace(/\s+\n/g, "\n").trim().slice(0, ASSIST_TEXT_MAX) : "";
}
