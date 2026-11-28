import Stripe from "stripe";
import { describe, expect, it } from "vitest";

import { callOpenAIJson } from "@/lib/ai/openai";
import { signWebhookPayload } from "@/lib/testing/stripe-fixtures";

describe("callOpenAIJson with AI_MOCK=1", () => {
  it("returns the fixture for the schema name without calling the network", async () => {
    const result = await callOpenAIJson<{ supplierName: string; vatRate: number }>({
      system: "s",
      user: "u",
      schemaName: "expense_document_extraction",
      jsonSchema: { type: "object" },
    });
    expect(result.supplierName).toBe("Fournitures Test SARL");
    expect(result.vatRate).toBe(17);
  });

  it("rejects schema names that could escape the fixtures folder", async () => {
    await expect(
      callOpenAIJson({ system: "s", user: "u", schemaName: "../secrets", jsonSchema: {} })
    ).rejects.toThrow("Invalid AI schema name");
  });
});

describe("signWebhookPayload", () => {
  it("produces a signature Stripe accepts", () => {
    const secret = "whsec_test_secret";
    const { body, signature } = signWebhookPayload({ id: "evt_test", object: "event", type: "checkout.session.completed" }, secret);
    const event = Stripe.webhooks.constructEvent(body, signature, secret);
    expect(event.id).toBe("evt_test");
  });

  it("is rejected with a different secret", () => {
    const { body, signature } = signWebhookPayload({ id: "evt_test" }, "whsec_a");
    expect(() => Stripe.webhooks.constructEvent(body, signature, "whsec_b")).toThrow();
  });
});
