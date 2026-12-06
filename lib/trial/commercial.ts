/**
 * Commercial dashboard maths (pure): monthly recurring revenue of a licence from the catalogue prices (plan + paid
 * add-on modules), until M11 brings the amounts Stripe really charges. Integer cents, EUR.
 */
export type PriceRow = { monthlyCents?: number | null; yearlyCents?: number | null };
export type RevenueSubscription = {
  planKey?: string | null;
  billingCycle?: string | null;
  status?: string | null;
  addons?: Array<{ moduleKey: string; quantity?: number | null }> | null;
};

/** Statuses that still bring revenue (a past-due licence is still a customer until it is cancelled / suspended). */
export const REVENUE_STATUSES = ["active", "past_due", "grace"] as const;

/** Monthly amount of a price for a billing cycle: yearly licences count yearly / 12. */
export function monthlyCentsOf(prices: PriceRow | null | undefined, billingCycle: string | null | undefined): number {
  if (!prices) return 0;
  const monthly = typeof prices.monthlyCents === "number" && prices.monthlyCents > 0 ? prices.monthlyCents : null;
  const yearly = typeof prices.yearlyCents === "number" && prices.yearlyCents > 0 ? Math.round(prices.yearlyCents / 12) : null;
  if (billingCycle === "yearly") return yearly ?? monthly ?? 0;
  return monthly ?? yearly ?? 0;
}

export type SubscriptionRevenue = { planCents: number; addons: Array<{ moduleKey: string; cents: number }>; totalCents: number };

export function subscriptionRevenue(
  subscription: RevenueSubscription,
  planPrices: ReadonlyMap<string, PriceRow>,
  modulePrices: ReadonlyMap<string, PriceRow>
): SubscriptionRevenue {
  const planCents = subscription.planKey ? monthlyCentsOf(planPrices.get(subscription.planKey), subscription.billingCycle) : 0;
  const addons = (subscription.addons ?? []).map((addon) => ({
    moduleKey: addon.moduleKey,
    cents: monthlyCentsOf(modulePrices.get(addon.moduleKey), subscription.billingCycle) * Math.max(1, Math.floor(addon.quantity ?? 1)),
  }));
  return { planCents, addons, totalCents: planCents + addons.reduce((sum, addon) => sum + addon.cents, 0) };
}

/** Share in percent with one decimal (0 when the base is 0). */
export function percent(part: number, whole: number): number {
  if (!whole) return 0;
  return Math.round((part / whole) * 1000) / 10;
}
