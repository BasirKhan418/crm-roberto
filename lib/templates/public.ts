/** M09/B6: GET /api/public/templates rate limit (per client IP, fixed window; lib/rate-limit.ts). */
export const PUBLIC_TEMPLATES_RATE_LIMIT = { limit: 60, windowSeconds: 60 } as const;
