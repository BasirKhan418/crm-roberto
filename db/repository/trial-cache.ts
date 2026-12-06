/** Per-process cache of Company.trial (5 s), shared by trial.ts and the licence-change hook (no import cycle). */
import type mongoose from "mongoose";

export const TRIAL_CACHE_MS = 5_000;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const trialCache = new Map<string, { at: number; trial: any }>();

export function clearTrialCache(companyId?: string | mongoose.Types.ObjectId): void {
  if (companyId) trialCache.delete(String(companyId));
  else trialCache.clear();
}
