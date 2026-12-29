/**
 * Client report 29 Dec 2026 (« complete technical audit »): every GET route of the application, called by the
 * administrator of a company with REAL ids of that company, in each seeded company. None may answer a server error, and
 * a link to a stored file must lead to the file or say clearly that it is missing — never to a storage error page.
 */
import { readFileSync } from "fs";
import path from "path";

import { expect, test } from "@playwright/test";

import type { SeedCompany, SeedIds } from "../../../scripts/seed-test";
import { cookieFor } from "../../setup/auth";
import { ID_PARAMS, paramNames } from "../../security/id-params";
import { ROUTE_CLASSIFICATION } from "../../security/route-classification";
import { ROUTES } from "../../security/route-manifest";

const seed = JSON.parse(readFileSync(path.join(process.cwd(), "tests", ".seed-ids.json"), "utf8")) as SeedIds;
/** Open streams answer 200 and stay open: never awaited. */
const isStream = (file: string) => readFileSync(path.join(process.cwd(), file), "utf8").includes("text/event-stream");
const QUERY = "from=2026-12-01&to=2026-12-31&year=2026&month=2026-12&format=csv&locale=fr";

const routes = ROUTES.filter((route) => route.methods.includes("GET") && ["company", "company-self"].includes(ROUTE_CLASSIFICATION[route.url]) && !isStream(route.file));

function fill(url: string, company: SeedCompany): string | null {
  let complete = true;
  const filled = url.replace(/\[(?:\.\.\.)?([^\]]+)\]/g, (_whole, name: string) => {
    const value = ID_PARAMS[url]?.[name]?.(company) ?? "";
    if (!value) complete = false;
    return encodeURIComponent(value);
  });
  return complete ? filled : null;
}

test("covers every GET route", () => {
  expect(routes.length).toBeGreaterThan(200);
  expect(routes.filter((route) => paramNames(route.url).some((name) => !ID_PARAMS[route.url]?.[name])).map((route) => route.url)).toEqual([]);
});

for (const key of ["alpha", "beta"] as const) {
  test(`no GET route of ${key} answers a server error or a broken file link`, async ({ request }) => {
    test.setTimeout(600_000);
    const company = seed.companies[key];
    const cookie = cookieFor(company.users.administrator as never);
    const problems: string[] = [];
    let called = 0;
    const check = async (url: string) => {
      const target = fill(url, company);
      if (!target) return;
      const response = await request.get(`${target}${target.includes("?") ? "&" : "?"}${QUERY}`, { headers: { cookie }, maxRedirects: 0, timeout: 30_000 }).catch((error: Error) => error);
      if (response instanceof Error) {
        problems.push(`${url} → no answer: ${response.message.split("\n")[0]}`);
        return;
      }
      called += 1;
      if (response.status() >= 500) problems.push(`${url} → ${response.status()} ${(await response.text()).slice(0, 200)}`);
      const location = response.headers()["location"];
      if (response.status() === 302 && location?.includes("/storage/")) {
        const file = await request.get(location);
        if (file.status() !== 200) problems.push(`${url} → its file answers ${file.status()}`);
      }
    };
    // A few at a time: the whole application in about a minute.
    const queue = routes.map((route) => route.url);
    await Promise.all(Array.from({ length: 6 }, async () => { for (let url = queue.shift(); url; url = queue.shift()) await check(url); }));
    expect(called).toBeGreaterThan(key === "alpha" ? 200 : 100);
    expect(problems).toEqual([]);
  });
}
