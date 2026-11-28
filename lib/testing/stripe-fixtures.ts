import Stripe from "stripe";

type TestHeaderOptions = Parameters<typeof Stripe.webhooks.generateTestHeaderString>[0];

/**
 * Test helper: serialises a webhook payload and builds a valid `stripe-signature` header
 * for it, so webhook routes can be exercised without calling Stripe.
 */
export function signWebhookPayload(
  payload: unknown,
  secret: string,
  timestamp: number = Math.floor(Date.now() / 1000)
): { body: string; signature: string } {
  const body = typeof payload === "string" ? payload : JSON.stringify(payload);
  // Stripe fills scheme/signature/cryptoProvider defaults at runtime; the typings mark them required.
  const signature = Stripe.webhooks.generateTestHeaderString({
    payload: body,
    secret,
    timestamp,
  } as TestHeaderOptions);
  return { body, signature };
}
