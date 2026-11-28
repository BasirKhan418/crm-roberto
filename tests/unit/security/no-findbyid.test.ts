import { readFileSync } from "fs";
import path from "path";

import { describe, expect, it } from "vitest";

import { scanFindById, type FindByIdCounts } from "@/tests/security/findbyid-scan";

const ALLOWLIST_PATH = path.join(process.cwd(), "tests", "security", "findbyid-allowlist.json");
const allowlist = JSON.parse(readFileSync(ALLOWLIST_PATH, "utf8")) as FindByIdCounts;

describe("no new findById on tenant data (00-GROUND-RULES §3.3)", () => {
  const actual = scanFindById();

  it("introduces no findById / findByIdAndUpdate / findByIdAndDelete beyond the allow-list", () => {
    const added: string[] = [];
    for (const [file, methods] of Object.entries(actual)) {
      for (const [method, count] of Object.entries(methods)) {
        const allowed = allowlist[file]?.[method] ?? 0;
        if (count > allowed) added.push(`${file}: ${method} ×${count} (allowed ${allowed})`);
      }
    }
    expect(
      added,
      `New findById-family calls. Use findOne({ _id, companyId }) instead:\n${added.join("\n")}`
    ).toEqual([]);
  });

  it("keeps the allow-list tight (shrink it when calls are removed)", () => {
    const stale: string[] = [];
    for (const [file, methods] of Object.entries(allowlist)) {
      for (const [method, allowed] of Object.entries(methods)) {
        const count = actual[file]?.[method] ?? 0;
        if (count < allowed) stale.push(`${file}: ${method} allowed ${allowed}, found ${count}`);
      }
    }
    expect(stale, `Shrink tests/security/findbyid-allowlist.json:\n${stale.join("\n")}`).toEqual([]);
  });
});
