// Test environment for Vitest. Never load .env.local here: tests use the in-memory MongoDB only.
const env = process.env as Record<string, string | undefined>;

env.NODE_ENV = "test";
env.JWT_SECRET = "test-secret";
env.PASSWORD_PEPPER = "test-pepper";
env.EMAIL_TRANSPORT = "memory";
// M05-D17: pushes are captured in lib/testing/push-outbox.ts; tests of the web-push transport override it.
env.PUSH_TRANSPORT = "memory";
env.STORAGE_DRIVER = "local";
env.AI_MOCK = "1";
// M06: media processing + transcription jobs run inline in tests (no Valkey worker).
env.MEDIA_PROCESSING_MODE = "inline";
// KI-004 / M07-D15: quote / invoice PDFs are rendered and emailed in the request in tests (no document-delivery worker).
env.PDF_RENDER_MODE = "inline";
// lib/stripe.ts throws without a key; this dummy key never reaches Stripe in tests.
env.STRIPE_SECRET_KEY = env.STRIPE_SECRET_KEY?.startsWith("sk_test_") ? env.STRIPE_SECRET_KEY : "sk_test_dummy_key_for_tests";
env.STRIPE_WEBHOOK_SECRET = "whsec_test_secret";
