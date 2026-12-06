/**
 * HTTP 402 answers of the universal trial. The body carries a stable `code` so the CRM can open the "Subscribe"
 * dialog wherever the refusal comes from (components/trial/TrialUpsellListener.tsx), plus the translated message.
 */
import { NextResponse } from "next/server";

import { createI18nKey } from "@/lib/i18n/messages";
import type { TrialQuotaMetric } from "@/lib/trial/config";

export const TRIAL_LIMIT_CODE = "TRIAL_LIMIT_REACHED";
export const TRIAL_EXPIRED_CODE = "TRIAL_EXPIRED";
export const TRIAL_RESTRICTED_CODE = "TRIAL_FEATURE_RESTRICTED";
export const TRIAL_CODES = [TRIAL_LIMIT_CODE, TRIAL_EXPIRED_CODE, TRIAL_RESTRICTED_CODE] as const;
export type TrialCode = (typeof TRIAL_CODES)[number];
export const SUBSCRIBE_PATH = "/settings/subscription";

export type TrialFeature = "onlinePayments" | "sms";

export function trialLimitResponse(params: { metric: TrialQuotaMetric; limit: number; used: number }): NextResponse {
  return NextResponse.json(
    {
      success: false,
      code: TRIAL_LIMIT_CODE,
      message: createI18nKey(`trial.errors.limit.${params.metric}`, { limit: params.limit }),
      metric: params.metric,
      limit: params.limit,
      used: params.used,
      subscribeUrl: SUBSCRIBE_PATH,
    },
    { status: 402 }
  );
}

export function trialExpiredResponse(): NextResponse {
  return NextResponse.json(
    { success: false, code: TRIAL_EXPIRED_CODE, message: createI18nKey("trial.errors.expired"), subscribeUrl: SUBSCRIBE_PATH },
    { status: 402 }
  );
}

export function trialRestrictedResponse(feature: TrialFeature): NextResponse {
  return NextResponse.json(
    { success: false, code: TRIAL_RESTRICTED_CODE, message: createI18nKey(`trial.errors.restricted.${feature}`), feature, subscribeUrl: SUBSCRIBE_PATH },
    { status: 402 }
  );
}

/** Thrown deep in a service (PDF rendering, numbering…) and turned into the 402 by the route (trialErrorResponse). */
export class TrialLimitError extends Error {
  readonly metric: TrialQuotaMetric;
  readonly limit: number;
  readonly used: number;
  constructor(params: { metric: TrialQuotaMetric; limit: number; used: number }) {
    super(`Trial limit reached: ${params.metric}`);
    this.name = "TrialLimitError";
    this.metric = params.metric;
    this.limit = params.limit;
    this.used = params.used;
  }
}

export function isTrialLimitError(error: unknown): error is TrialLimitError {
  return error instanceof TrialLimitError || (error as { name?: string } | null)?.name === "TrialLimitError";
}

/** The 402 for a TrialLimitError, null for any other error (the route keeps its own handling). */
export function trialErrorResponse(error: unknown): NextResponse | null {
  if (isTrialLimitError(error)) return trialLimitResponse({ metric: error.metric, limit: error.limit, used: error.used });
  return null;
}
