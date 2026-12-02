import Stripe from 'stripe';

/**
 * The Stripe client is created on first use, not when the module is imported: `next build` imports every route to
 * collect page data, so an import-time throw made the build fail on any host without STRIPE_SECRET_KEY (Vercel
 * deployments of 2026-11-11 and 2026-11-28, Docker builds). A request that needs Stripe without the key still fails
 * with the same message.
 */
let client: Stripe | null = null;

export function getStripe(): Stripe {
  if (client) return client;
  const stripeSecretKey = process.env.STRIPE_SECRET_KEY;
  if (!stripeSecretKey) {
    throw new Error('Missing STRIPE_SECRET_KEY environment variable');
  }
  client = new Stripe(stripeSecretKey, {
    apiVersion: '2026-03-25.dahlia',
    typescript: true,
  });
  return client;
}

/** Same `stripe` export as before (every importer unchanged); each property access resolves the lazy client. */
export const stripe: Stripe = new Proxy({} as Stripe, {
  get(_target, property) {
    const instance = getStripe();
    const value = Reflect.get(instance, property, instance);
    return typeof value === 'function' ? value.bind(instance) : value;
  },
});
