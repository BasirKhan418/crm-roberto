/** Commercial dashboard maths (lib/trial/commercial.ts): monthly revenue of a licence from the catalogue prices. */
import { describe, expect, it } from "vitest";

import { monthlyCentsOf, percent, subscriptionRevenue } from "@/lib/trial/commercial";

describe("monthlyCentsOf", () => {
  it("uses the price of the billing cycle, yearly / 12, and falls back to the other price", () => {
    expect(monthlyCentsOf({ monthlyCents: 4900, yearlyCents: 49_000 }, "monthly")).toBe(4900);
    expect(monthlyCentsOf({ monthlyCents: 4900, yearlyCents: 49_000 }, "yearly")).toBe(4083);
    expect(monthlyCentsOf({ monthlyCents: null, yearlyCents: 12_000 }, "monthly")).toBe(1000);
    expect(monthlyCentsOf({ monthlyCents: 2500, yearlyCents: null }, "yearly")).toBe(2500);
    expect(monthlyCentsOf({ monthlyCents: 0, yearlyCents: 0 }, "monthly")).toBe(0);
    expect(monthlyCentsOf(null, "monthly")).toBe(0);
  });
});

describe("subscriptionRevenue", () => {
  it("adds the plan and the paid add-ons times their quantity", () => {
    const plans = new Map([["pro", { monthlyCents: 4900, yearlyCents: 49_000 }]]);
    const modules = new Map([
      ["expenses", { monthlyCents: 900, yearlyCents: null }],
      ["tickets", { monthlyCents: null, yearlyCents: null }],
    ]);
    const revenue = subscriptionRevenue(
      { planKey: "pro", billingCycle: "monthly", addons: [{ moduleKey: "expenses", quantity: 2 }, { moduleKey: "tickets" }, { moduleKey: "unknown" }] },
      plans,
      modules
    );
    expect(revenue.planCents).toBe(4900);
    expect(revenue.addons).toEqual([
      { moduleKey: "expenses", cents: 1800 },
      { moduleKey: "tickets", cents: 0 },
      { moduleKey: "unknown", cents: 0 },
    ]);
    expect(revenue.totalCents).toBe(6700);
    expect(subscriptionRevenue({ planKey: null }, plans, modules).totalCents).toBe(0);
  });
});

describe("percent", () => {
  it("one decimal, 0 on an empty base", () => {
    expect(percent(1, 3)).toBe(33.3);
    expect(percent(2, 0)).toBe(0);
    expect(percent(5, 5)).toBe(100);
  });
});
