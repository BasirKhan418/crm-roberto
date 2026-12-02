/**
 * M04/T7 (D40): browser budgets of 01-TESTING-STRATEGY §7, run by tests/perf/run-latency.ts against the perf server.
 * For each `pages` entry of budgets.json, in Chromium with the device's emulation and the CDP CPU throttling:
 *  1. a warm-up visit in its own context (server caches), then a measured visit in a FRESH context (cold browser
 *     cache), logged in as the perf admin through POST /api/login;
 *  2. LCP and CLS from the browser's PerformanceObserver entries (buffered), the same entries the web-vitals
 *     library reads (it is not a dependency); LCP is read once `readySelector` is visible and the page is idle.
 *     LCP may be an early paint (the shell title) that the data rows never outgrow, so `readyMs` (the first time
 *     `readySelector` matched, from a MutationObserver) must also stay under the LCP budget;
 *  3. long tasks while `scrollSelector` is scrolled to the end in `scrollSteps` steps (one step per frame pair):
 *     the longest one must stay ≤ maxLongTaskMs.
 */
import { chromium, devices, type BrowserContext, type Page } from "@playwright/test";

import { cumulativeLayoutShift } from "./perf-ids";

export type PageBudget = {
  name: string;
  path: string;
  device: string;
  cpuThrottlingRate: number;
  readySelector: string;
  scrollSelector?: string;
  scrollSteps?: number;
  lcpMs: number;
  cls: number;
  maxLongTaskMs: number;
};

export type PageResult = PageBudget & {
  /** First time `readySelector` matched (ms since navigation start): the content the page exists for is drawn. */
  readyMs: number;
  lcp: number;
  lcpElement: string | null;
  clsValue: number;
  longTasksWhileScrolling: number;
  longestTaskMs: number;
  scrolledPx: number;
  pass: boolean;
};

type VitalsWindow = Window & {
  __perfVitals: {
    lcp: Array<{ startTime: number; element: string | null }>;
    shifts: Array<{ startTime: number; value: number; hadRecentInput: boolean }>;
    longTasks: Array<{ startTime: number; duration: number }>;
    readyAt: number | null;
  };
};

/**
 * Registered before any page script runs (addInitScript), so every entry since navigation start is kept. Browser
 * code is passed as source text: tsx compiles named functions with an `__name` helper that does not exist in the
 * page, so a serialized TypeScript function would throw there.
 */
function installObservers(readySelector: string): string {
  return `(() => {
  const vitals = { lcp: [], shifts: [], longTasks: [], readyAt: null };
  window.__perfVitals = vitals;
  const ready = () => {
    if (vitals.readyAt === null && document.querySelector(${JSON.stringify(readySelector)})) {
      vitals.readyAt = performance.now();
      return true;
    }
    return vitals.readyAt !== null;
  };
  const watcher = new MutationObserver(() => { if (ready()) watcher.disconnect(); });
  watcher.observe(document, { childList: true, subtree: true });
  const describe = (node) => node ? node.tagName.toLowerCase() + (node.getAttribute("data-testid") ? "[data-testid=" + node.getAttribute("data-testid") + "]" : "") : null;
  new PerformanceObserver((list) => { for (const entry of list.getEntries()) vitals.lcp.push({ startTime: entry.startTime, element: describe(entry.element) }); })
    .observe({ type: "largest-contentful-paint", buffered: true });
  new PerformanceObserver((list) => { for (const entry of list.getEntries()) vitals.shifts.push({ startTime: entry.startTime, value: entry.value, hadRecentInput: entry.hadRecentInput }); })
    .observe({ type: "layout-shift", buffered: true });
  new PerformanceObserver((list) => { for (const entry of list.getEntries()) vitals.longTasks.push({ startTime: entry.startTime, duration: entry.duration }); })
    .observe({ type: "longtask", buffered: true });
})();`;
}

/** Scrolls the element to its end in `steps` steps (two frames each), then returns the long tasks of that span. */
function scrollScript(selector: string, steps: number): string {
  return `(async () => {
    const element = document.querySelector(${JSON.stringify(selector)});
    const vitals = window.__perfVitals;
    const startedAt = performance.now();
    const target = element.scrollHeight - element.clientHeight;
    for (let step = 1; step <= ${steps}; step += 1) {
      element.scrollTop = Math.round((target * step) / ${steps});
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
    const tasks = vitals.longTasks.filter((task) => task.startTime >= startedAt);
    return { scrolledPx: element.scrollTop, count: tasks.length, longest: tasks.reduce((max, task) => Math.max(max, task.duration), 0) };
  })()`;
}

async function newContext(browser: Awaited<ReturnType<typeof chromium.launch>>, budget: PageBudget, baseUrl: string, email: string, password: string) {
  const device = devices[budget.device];
  if (!device) throw new Error(`[perf] unknown Playwright device "${budget.device}"`);
  const context = await browser.newContext({ ...device, baseURL: baseUrl });
  const login = await context.request.post("/api/login", { data: { email, password } });
  if (!login.ok()) throw new Error(`[perf] browser login failed (${login.status()})`);
  return context;
}

async function openThrottled(context: BrowserContext, budget: PageBudget): Promise<Page> {
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: budget.cpuThrottlingRate });
  await page.addInitScript({ content: installObservers(budget.readySelector) });
  return page;
}

async function visit(page: Page, budget: PageBudget) {
  await page.goto(budget.path, { waitUntil: "load" });
  await page.locator(budget.readySelector).first().waitFor({ state: "visible", timeout: 60_000 });
  await page.waitForLoadState("networkidle");
  // LCP candidates stop at the first scroll or input; leave two frames for the last paint to be reported.
  await page.evaluate("new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))");
}

export async function measurePageVitals(params: { baseUrl: string; email: string; password: string; page: PageBudget }): Promise<PageResult> {
  const budget = params.page;
  const browser = await chromium.launch();
  try {
    const warm = await newContext(browser, budget, params.baseUrl, params.email, params.password);
    await visit(await openThrottled(warm, budget), budget);
    await warm.close();

    const context = await newContext(browser, budget, params.baseUrl, params.email, params.password);
    const page = await openThrottled(context, budget);
    await visit(page, budget);
    const loaded = (await page.evaluate("window.__perfVitals")) as VitalsWindow["__perfVitals"];
    const lastLcp = loaded.lcp.at(-1) ?? null;

    let longTasksWhileScrolling = 0;
    let longestTaskMs = 0;
    let scrolledPx = 0;
    if (budget.scrollSelector) {
      const steps = budget.scrollSteps ?? 40;
      await page.locator(budget.scrollSelector).first().waitFor({ state: "visible" });
      const scroll = (await page.evaluate(scrollScript(budget.scrollSelector, steps))) as { scrolledPx: number; count: number; longest: number };
      longTasksWhileScrolling = scroll.count;
      longestTaskMs = Math.round(scroll.longest);
      scrolledPx = scroll.scrolledPx;
    }
    await context.close();

    const lcp = lastLcp ? Math.round(lastLcp.startTime) : Number.NaN;
    const readyMs = loaded.readyAt === null ? Number.NaN : Math.round(loaded.readyAt);
    const clsValue = Math.round(cumulativeLayoutShift(loaded.shifts) * 1000) / 1000;
    return {
      ...budget,
      readyMs,
      lcp,
      lcpElement: lastLcp?.element ?? null,
      clsValue,
      longTasksWhileScrolling,
      longestTaskMs,
      scrolledPx,
      pass:
        Number.isFinite(lcp) &&
        lcp < budget.lcpMs &&
        Number.isFinite(readyMs) &&
        readyMs < budget.lcpMs &&
        clsValue < budget.cls &&
        longestTaskMs <= budget.maxLongTaskMs &&
        (!budget.scrollSelector || scrolledPx > 0),
    };
  } finally {
    await browser.close();
  }
}

export function printPageTable(results: PageResult[]) {
  const rows = [
    ["page", "device", "CPU", "rows ms", "LCP ms", "CLS", "long tasks (scroll)", "longest ms", "budget LCP/CLS/task", "result"],
    ...results.map((r) => [
      `${r.name} (${r.path})`,
      r.device,
      `${r.cpuThrottlingRate}×`,
      String(r.readyMs),
      `${r.lcp} (${r.lcpElement ?? "?"})`,
      String(r.clsValue),
      String(r.longTasksWhileScrolling),
      String(r.longestTaskMs),
      `rows+LCP <${r.lcpMs}/<${r.cls}/≤${r.maxLongTaskMs}`,
      r.pass ? "PASS" : "FAIL",
    ]),
  ];
  const widths = rows[0].map((_, column) => Math.max(...rows.map((row) => row[column].length)));
  for (const row of rows) console.log(row.map((cell, column) => cell.padEnd(widths[column])).join(" | "));
}
