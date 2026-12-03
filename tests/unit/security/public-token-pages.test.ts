/**
 * M07/F2 (agent A): the public token pages the proxy never redirects (lib/route-access.ts isPublicTokenPagePath):
 * /sign (quotes), /amendment (amendment acceptance) and /completion (remote completion signature) — and nothing that
 * merely starts with the same letters (/signup, /amendments-report, /completions) or a CRM page.
 */
import { describe, expect, it } from "vitest";

import { PUBLIC_TOKEN_PAGE_PREFIXES, isPublicTokenPagePath } from "@/lib/route-access";

describe("isPublicTokenPagePath", () => {
  it("lists exactly the three public token page prefixes", () => {
    expect([...PUBLIC_TOKEN_PAGE_PREFIXES]).toEqual(["/sign", "/amendment", "/completion"]);
  });

  it.each(["/sign/abc", "/amendment/AbCdEf_123-xyz", "/completion/token", "/amendment"])("%s is public", (path) => {
    expect(isPublicTokenPagePath(path)).toBe(true);
  });

  it.each(["/signup", "/amendments", "/amendments/abc", "/completions/x", "/projects/1/amendments/2", "/field", "/", "/login"])("%s is not a public token page", (path) => {
    expect(isPublicTokenPagePath(path)).toBe(false);
  });
});
