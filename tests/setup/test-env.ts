/**
 * Environment for the Next.js server under test (Playwright). Every variable the app reads is
 * set explicitly — including to empty/dummy values — because Next.js also loads .env.local and
 * only fills variables that are still undefined. This guarantees no real database, SMTP, S3,
 * Stripe, Redis or OpenAI credentials from a developer's .env.local reach the test server.
 */
/**
 * Port of the test server. TEST_PORT lets several worktrees run their own test server at the same time
 * (each worktree has its own in-memory MongoDB, tests/.seed-ids.json, tests/.auth/* and .env.test.local).
 */
export const TEST_PORT = parseTestPort(process.env.TEST_PORT);

export const TEST_BASE_URL = `http://localhost:${TEST_PORT}`;
export const TEST_JWT_SECRET = "test-secret";
export const TEST_PASSWORD_PEPPER = "test-pepper";
export const TEST_CRON_SECRET = "test-cron-secret";

export function buildTestServerEnv(mongoUri: string): Record<string, string> {
  return {
    MONGO_URI: mongoUri,
    JWT_SECRET: TEST_JWT_SECRET,
    PASSWORD_PEPPER: TEST_PASSWORD_PEPPER,
    COMPANY_BOOTSTRAP_CODE: "test-bootstrap-code",
    INVITATION_TOKEN_SECRET: "test-invitation-secret",

    EMAIL_TRANSPORT: "memory",
    EMAIL_HOST: "smtp.invalid",
    EMAIL_PORT: "587",
    EMAIL_USER: "noreply@roby.test",
    EMAIL_PASSWORD: "test-email-password",
    EMAIL_USER_V2: "noreply@roby.test",

    // M10/B2 (user-approved edit): the M01 transition is closed; the suites prove the strict filter (fallback off).
    LEGACY_SCOPE_FALLBACK: "false",

    STORAGE_DRIVER: "local",
    LOCAL_STORAGE_BASE_URL: TEST_BASE_URL,
    AWS_REGION: "eu-west-3",
    AWS_ACCESS_KEY_ID: "test-access-key",
    AWS_SECRET_ACCESS_KEY: "test-secret-key",
    AWS_S3_BUCKET: "roby-test-bucket",

    AI_MOCK: "1",
    // M04-D7: tender extractions run in the server process after the 202 (no Valkey in tests).
    TENDER_EXTRACTION_MODE: "inline",
    // M06: media processing + transcription run in the API process (no worker on the test server).
    MEDIA_PROCESSING_MODE: "inline",
    // KI-004 / M07-D15: quote / invoice PDFs are rendered and emailed in the send request (no document-delivery worker).
    PDF_RENDER_MODE: "inline",
    INVENTORY_PROVIDER: "roby",
    VOICE_PROVIDER: "openai",
    TRANSCRIPTION_MODEL: "whisper-1",
    OPENAI_API_KEY: "",
    EXPENSE_OCR_MODEL: "gpt-4.1-mini",

    STRIPE_SECRET_KEY: "sk_test_dummy_key_for_tests",
    STRIPE_WEBHOOK_SECRET: "whsec_test_secret",

    // Nothing listens on these ports: Redis/Valkey features fail fast instead of touching real data.
    REDIS_HOST: "127.0.0.1",
    REDIS_PORT: "6399",
    REDIS_USER: "",
    REDIS_PASSWORD: "",
    VALKEY_URL: "redis://127.0.0.1:6399",

    CRON_SECRET: TEST_CRON_SECRET,
    CRON_TARGET_URL: TEST_BASE_URL,
    EXPENSE_EMAIL_INGEST_SECRET: "test-ingest-secret",
    EXPENSE_INGEST_SECRET: "test-ingest-secret",

    NEXT_PUBLIC_APP_URL: TEST_BASE_URL,
    NEXT_PUBLIC_SITE_URL: TEST_BASE_URL,
    NEXTAUTH_URL: TEST_BASE_URL,

    // M03/B3: ICS feed rate limit per token (production default). The perf server raises it (M03-D1).
    ICS_RATE_LIMIT_PER_HOUR: "60",

    // M05/B4 (M05-D17): pushes go to the in-process push outbox; the public key is a test-only pair's public half
    // (browsers need one to subscribe), the private key is never used by the memory transport.
    PUSH_TRANSPORT: "memory",
    NEXT_PUBLIC_VAPID_PUBLIC_KEY: "BKeSgAEipcfu4BR6O1kDGuCQS0VFBHG35Ai07U-LoPRxHVPyubNdEJOXX5TSKUlGHKIbpv1XVA504kelXZwewjM",
    VAPID_PRIVATE_KEY: "",
    VAPID_SUBJECT: "mailto:push@roby.test",
    // M05/F3 (M05-D35): no automatic service worker in the test server; the PWA E2E spec registers /sw.js itself.
    NEXT_PUBLIC_ENABLE_SW: "0",
    // M05/B5: no SMS gateway in tests.
    SMS_PROVIDER: "disabled",
    SMS_HTTP_URL: "",
    SMS_HTTP_TOKEN: "",
    SMS_HTTP_FROM: "",

    ENABLE_TEST_ROUTES: "1",
    NEXT_TELEMETRY_DISABLED: "1",
  };
}

export function serializeEnvFile(env: Record<string, string>): string {
  return `${Object.entries(env)
    .map(([key, value]) => `${key}=${JSON.stringify(value)}`)
    .join("\n")}\n`;
}

/** TEST_PORT (default 3100) must be a plain TCP port number; anything else is a configuration error. */
export function parseTestPort(value: string | undefined): number {
  if (value === undefined || value.trim() === "") return 3100;
  const port = Number(value);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    throw new Error(`TEST_PORT must be an integer between 1024 and 65535 (got "${value}")`);
  }
  return port;
}
