/**
 * M05/deploy: guards for the deployment root causes (docs/deployment/DEPLOYMENT.md §1):
 *  - vercel.json crons run at most once a day (Vercel Hobby refuses the whole deployment otherwise; every deployment
 *    from 2026-12-01 failed with "Hobby accounts are limited to daily cron jobs");
 *  - every cron route of vercel.json and of the PM2 scheduler exists;
 *  - pushes to main never deploy production automatically (git.deploymentEnabled.main = false);
 *  - lib/stripe.ts can be imported without STRIPE_SECRET_KEY (next build imports every route; the 2026-11 builds
 *    failed with "Missing STRIPE_SECRET_KEY"), and still refuses to work without it.
 */
import { existsSync, readFileSync } from "fs";
import path from "path";

import { afterEach, describe, expect, it, vi } from "vitest";

const ROOT = process.cwd();
const vercel = JSON.parse(readFileSync(path.join(ROOT, "vercel.json"), "utf8")) as {
  crons?: Array<{ path: string; schedule: string }>;
  git?: { deploymentEnabled?: Record<string, boolean> };
};

function routeFileFor(apiPath: string): string {
  return path.join(ROOT, "app", ...apiPath.split("/").filter(Boolean), "route.ts");
}

describe("vercel.json production deployments", () => {
  it("a push to main never deploys production automatically (production is promoted by hand, DEPLOYMENT.md §5.1)", () => {
    expect(vercel.git?.deploymentEnabled?.main).toBe(false);
  });
});

describe("vercel.json crons (Hobby-compatible)", () => {
  it.each((vercel.crons ?? []).map((cron) => [cron.path, cron.schedule]))("%s at %s runs at most once a day", (_path, schedule) => {
    const [minute, hour] = schedule.trim().split(/\s+/);
    expect(minute, "minute must be a single number").toMatch(/^\d{1,2}$/);
    expect(hour, "hour must be a single number").toMatch(/^\d{1,2}$/);
  });

  it.each((vercel.crons ?? []).map((cron) => [cron.path]))("%s exists", (apiPath) => {
    expect(existsSync(routeFileFor(apiPath))).toBe(true);
  });
});

describe("PM2 / external scheduler", () => {
  const scheduler = readFileSync(path.join(ROOT, "cron", "reminders-scheduler.js"), "utf8");

  it.each([["/api/cron/reminders"], ["/api/cron/calendar-reminders"], ["/api/cron/construction-reminders"]])("calls %s, which exists", (apiPath) => {
    expect(scheduler).toContain(apiPath);
    expect(existsSync(routeFileFor(apiPath))).toBe(true);
  });

  it("runs the calendar reminder pass every minute (QA A-01: a 5-minute reminder must not wait for a 15-minute tick)", () => {
    expect(scheduler).toMatch(/const CALENDAR_SCHEDULE = '\* \* \* \* \*';/);
    expect(scheduler).toMatch(/cron\.schedule\(\s*CALENDAR_SCHEDULE,\s*\(\) => \{\s*void triggerCalendarCron\(\);/);
  });

  it("can run a subset of jobs (CRON_SCHEDULER_JOBS)", () => {
    expect(scheduler).toContain("CRON_SCHEDULER_JOBS");
  });
});

describe("lib/stripe.ts", () => {
  const saved = process.env.STRIPE_SECRET_KEY;
  afterEach(() => {
    if (saved === undefined) delete process.env.STRIPE_SECRET_KEY;
    else process.env.STRIPE_SECRET_KEY = saved;
    vi.resetModules();
  });

  it("imports without STRIPE_SECRET_KEY; using it without the key throws the same message", async () => {
    delete process.env.STRIPE_SECRET_KEY;
    vi.resetModules();
    const stripeModule = await import("@/lib/stripe");
    expect(() => stripeModule.getStripe()).toThrow("Missing STRIPE_SECRET_KEY environment variable");
    expect(() => stripeModule.stripe.paymentIntents).toThrow("Missing STRIPE_SECRET_KEY environment variable");
  });

  it("with the key, the exported client resolves to one Stripe instance (resources and bound methods)", async () => {
    process.env.STRIPE_SECRET_KEY = "sk_test_dummy_key_for_tests";
    vi.resetModules();
    const stripeModule = await import("@/lib/stripe");
    expect(stripeModule.getStripe()).toBe(stripeModule.getStripe());
    expect(typeof stripeModule.stripe.paymentIntents.create).toBe("function");
    expect(typeof stripeModule.stripe.webhooks.constructEvent).toBe("function");
  });
});
