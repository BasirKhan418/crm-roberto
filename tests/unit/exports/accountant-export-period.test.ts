/** Audit of 29 Dec 2026: an impossible period asked for in the address is a wrong request (400), not a server error. */
import { NextRequest } from "next/server";
import { expect, it } from "vitest";

import { parseAccountantExportRequest } from "@/app/api/accountant/exports/_shared";

const ask = (query: string) => parseAccountantExportRequest(new NextRequest(`http://localhost/x?${query}`));

it("refuses month 13 with 400 and accepts December", () => {
  const refused = ask("period=month&year=2026&month=13");
  expect(refused.success ? null : refused.response.status).toBe(400);
  expect(ask("year=2026&month=2026-12").success).toBe(false);
  expect(ask("period=month&year=2026&month=12").success).toBe(true);
  expect(ask("format=csv").success).toBe(true);
});
