/**
 * M02/F6 + T3: API contract of GET /api/workflows/history (D47) and of the `workflowStep` list filter (D46).
 * Alpha only; transitions use a quote created by the spec (the seeded workflows stay unchanged).
 */
import { expect, test } from "@playwright/test";
import { z } from "zod";

import {
  alpha,
  as,
  beta,
  expectStatus,
  expectValidationError,
  send,
  UNKNOWN_ID,
} from "./helpers";

const historySchema = z
  .object({
    success: z.literal(true),
    workflowStep: z.string().nullable(),
    items: z.array(
      z
        .object({
          from: z.string().nullable(),
          to: z.string(),
          at: z.string().nullable(),
          comment: z.string().nullable(),
          by: z
            .object({ _id: z.string(), name: z.string() })
            .strict()
            .nullable(),
        })
        .strict(),
    ),
  })
  .strict();

async function newQuote(request: Parameters<typeof send>[0]) {
  const response = await send(request, "POST", "/api/quotes", as(alpha), {
    clientId: alpha.clients[0],
    lineItems: [
      {
        name: "History contract",
        quantity: 1,
        unitPriceExcludingTax: 1000,
        vatRate: 17,
      },
    ],
  });
  expect(response.status(), await response.text()).toBe(201);
  return (await response.json()).data as { _id: string; quoteNumber: string };
}

/** Specs delete the quotes they create: regression specs expect Alpha's seeded quotes on the first list page. */
async function deleteQuote(request: Parameters<typeof send>[0], id: string) {
  await send(request, "DELETE", `/api/quotes/${id}`, as(alpha));
}

const historyUrl = (recordId: string, entity = "quote") =>
  `/api/workflows/history?entity=${entity}&recordId=${recordId}`;

test.describe("GET /api/workflows/history", () => {
  test("401 without a session", async ({ request }) => {
    await expectStatus(
      await send(request, "GET", historyUrl(alpha.quotes.draft)),
      401,
    );
  });

  test("403 without view on the record's module (technician on quotes)", async ({
    request,
  }) => {
    await expectStatus(
      await send(
        request,
        "GET",
        historyUrl(alpha.quotes.draft),
        as(alpha, "technician"),
      ),
      403,
    );
  });

  test("400 on an invalid record id or entity", async ({ request }) => {
    await expectValidationError(
      await send(request, "GET", historyUrl("nope"), as(alpha)),
      "recordId",
    );
    await expectValidationError(
      await send(
        request,
        "GET",
        "/api/workflows/history?entity=catalogue&recordId=" +
          alpha.quotes.draft,
        as(alpha),
      ),
      "entity",
    );
  });

  test("404 for an unknown record and for another company's record (nothing leaked)", async ({
    request,
  }) => {
    await expectStatus(
      await send(request, "GET", historyUrl(UNKNOWN_ID), as(alpha)),
      404,
    );
    const foreign = await send(
      request,
      "GET",
      historyUrl(beta.quotes.draft),
      as(alpha),
    );
    expect(foreign.status()).toBe(404);
    expect(await foreign.text()).not.toContain(beta.quotes.draft);
  });

  test("200: creation entry, then the approval with the approver's name and comment; a secretary may read it", async ({
    request,
  }) => {
    const quote = await newQuote(request);
    try {
      const moved = await send(
        request,
        "POST",
        "/api/workflows/transition",
        as(alpha, "manager"),
        {
          entity: "quote",
          recordId: quote._id,
          to: "approved",
          comment: "Margins checked",
        },
      );
      expect(moved.status(), await moved.text()).toBe(200);

      const response = await send(
        request,
        "GET",
        historyUrl(quote._id),
        as(alpha, "secretary"),
      );
      expect(response.status()).toBe(200);
      const body = historySchema.parse(await response.json());
      expect(body.workflowStep).toBe("approved");
      expect(
        body.items.map((item) => [item.from, item.to, item.comment]),
      ).toEqual([
        [null, "to_approve", null],
        ["to_approve", "approved", "Margins checked"],
      ]);
      expect(body.items[1].by).toEqual({
        _id: alpha.users.manager!.id,
        name: alpha.users.manager!.name,
      });
      expect(body.items[0].by?._id).toBe(alpha.users.administrator!.id);
    } finally {
      await deleteQuote(request, quote._id);
    }
  });
});

test.describe("workflowStep list filter", () => {
  test("200 lists only the records in the step", async ({ request }) => {
    const quote = await newQuote(request);
    try {
      const response = await send(
        request,
        "GET",
        "/api/quotes?limit=100&workflowStep=to_approve&search=" +
          encodeURIComponent(quote.quoteNumber),
        as(alpha),
      );
      expect(response.status()).toBe(200);
      const items = (await response.json()).data as Array<{
        _id: string;
        workflowStep: string | null;
      }>;
      expect(items.map((item) => item._id)).toContain(quote._id);
      expect(
        items.every(
          (item) =>
            item.workflowStep === "to_approve" || item.workflowStep === null,
        ),
      ).toBe(true);
      const approved = await send(
        request,
        "GET",
        "/api/quotes?limit=100&workflowStep=approved&search=" +
          encodeURIComponent(quote.quoteNumber),
        as(alpha),
      );
      expect(
        ((await approved.json()).data as Array<{ _id: string }>).map(
          (item) => item._id,
        ),
      ).not.toContain(quote._id);
    } finally {
      await deleteQuote(request, quote._id);
    }
  });

  test("400 for a step the active workflow does not have, on lists and exports", async ({
    request,
  }) => {
    const body = await expectValidationError(
      await send(request, "GET", "/api/quotes?workflowStep=nope", as(alpha)),
      "workflowStep",
    );
    expect(body.message).toBe("__i18n__:workflow.invalidStepFilter");
    await expectValidationError(
      await send(
        request,
        "GET",
        `/api/suppliers?workflowStep=${encodeURIComponent("$ne")}`,
        as(alpha),
      ),
      "workflowStep",
    );
    await expectValidationError(
      await send(
        request,
        "GET",
        "/api/quotes/export?format=csv&workflowStep=nope",
        as(alpha),
      ),
      "workflowStep",
    );
  });
});
