import { z } from 'zod';

/**
 * Configuration is read ONCE, at startup, from environment variables and checked against
 * this schema. If anything is missing or malformed the process stops immediately with a
 * clear message ("fail fast"), instead of crashing later in the middle of a request.
 */
/**
 * An optional value where an empty string counts as "not set". A copied .env.example contains
 * lines like `BREVO_API_KEY=` which arrive as "" rather than undefined.
 */
const optionalValue = z.preprocess((v) => (v === '' ? undefined : v), z.string().min(1).optional());

/** "a, b,,c " → ["a", "b", "c"]. Each entry must look like a STUN/TURN URL. */
function splitUrls(value: string): string[] {
  return value
    .split(',')
    .map((u) => u.trim())
    .filter(Boolean);
}

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    // Environment variables are always strings; z.coerce turns "4000" into the number 4000.
    PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    MONGO_URL: z
      .string()
      .startsWith('mongodb', 'MONGO_URL must be a mongodb:// or mongodb+srv:// URI'),
    // Redis (ADR 0007, ADR 0031). Optional: without it the API runs as ONE instance with
    // in-memory presence and rate limits. With it, several instances share Socket.IO rooms,
    // presence and rate-limit counters. rediss:// is Redis over TLS (hosted Redis).
    REDIS_URL: optionalValue.refine((v) => v === undefined || /^rediss?:\/\//.test(v), {
      message: 'REDIS_URL must be a redis:// or rediss:// URL',
    }),
    CLIENT_ORIGIN: z.url(),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),

    // Signs access-token JWTs. Anyone who knows it can forge a login, so it must be long and
    // random (generate one with: node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))").
    JWT_ACCESS_SECRET: z.string().min(32, 'JWT_ACCESS_SECRET must be at least 32 characters'),
    // Key for HMAC-hashing one-time email codes before they are stored (see services/codes.ts).
    CODE_HASH_SECRET: z.string().min(32, 'CODE_HASH_SECRET must be at least 32 characters'),

    // "console" prints emails to the log (development and tests); "brevo" really sends them.
    EMAIL_PROVIDER: z.enum(['console', 'brevo']).default('console'),
    EMAIL_FROM: z.email().default('no-reply@huddle.local'),
    BREVO_API_KEY: optionalValue,

    // Cloudinary (ADR 0013). Optional in development: without them, image uploads answer
    // 503 MEDIA_NOT_CONFIGURED and everything else works. Required in production.
    CLOUDINARY_CLOUD_NAME: optionalValue,
    CLOUDINARY_API_KEY: optionalValue,
    CLOUDINARY_API_SECRET: optionalValue,

    // --- Calls (M6, ADR 0009) ---
    // STUN servers handed to browsers: free public ones, they only tell a browser its public address.
    STUN_URLS: z
      .string()
      .default('stun:stun.cloudflare.com:3478,stun:stun.l.google.com:19302')
      .transform(splitUrls),
    // TURN relay (coturn's "REST API" shared-secret mode). Unset = STUN only: calls between
    // strict networks may fail, everything else works. Locally: `docker compose --profile turn up`.
    TURN_URLS: optionalValue.transform((v) => (v ? splitUrls(v) : [])),
    TURN_SECRET: optionalValue.refine((v) => v === undefined || v.length >= 32, {
      message: 'TURN_SECRET must be at least 32 characters',
    }),
    // How long the TURN username/password handed to a browser stays valid.
    TURN_TTL_SECONDS: z.coerce.number().int().min(60).max(86_400).default(3600),
    // TURN through Cloudflare (production, ADR 0009): the API asks Cloudflare for short-lived
    // credentials with this key's API token, so the token never reaches a browser. Use this OR
    // the coturn pair above, not both.
    CLOUDFLARE_TURN_KEY_ID: optionalValue,
    CLOUDFLARE_TURN_API_TOKEN: optionalValue,

    // --- Hosting (M8) ---
    // How many proxies sit in front of the API and add to X-Forwarded-For. Express uses it to
    // find the real client IP for rate limits. Too low: every user shares the proxy's IP (one
    // budget for everyone). Too high: a client can fake its IP by sending the header itself.
    TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(1),
  })
  // superRefine adds checks that involve more than one variable.
  .superRefine((env, ctx) => {
    if (env.EMAIL_PROVIDER === 'brevo' && !env.BREVO_API_KEY) {
      ctx.addIssue({
        code: 'custom',
        path: ['BREVO_API_KEY'],
        message: 'BREVO_API_KEY is required when EMAIL_PROVIDER=brevo',
      });
    }
    if (env.NODE_ENV === 'production' && env.EMAIL_PROVIDER === 'console') {
      ctx.addIssue({
        code: 'custom',
        path: ['EMAIL_PROVIDER'],
        message: 'EMAIL_PROVIDER=console would print login codes to the production log',
      });
    }
    const cloudinaryVars = [
      env.CLOUDINARY_CLOUD_NAME,
      env.CLOUDINARY_API_KEY,
      env.CLOUDINARY_API_SECRET,
    ];
    const cloudinarySet = cloudinaryVars.filter(Boolean).length;
    // All three or none: two out of three is always a typo, better caught at startup.
    if (cloudinarySet !== 0 && cloudinarySet !== 3) {
      ctx.addIssue({
        code: 'custom',
        path: ['CLOUDINARY_CLOUD_NAME'],
        message: 'Set all three CLOUDINARY_* variables, or none of them',
      });
    }
    if (env.NODE_ENV === 'production' && cloudinarySet !== 3) {
      ctx.addIssue({
        code: 'custom',
        path: ['CLOUDINARY_CLOUD_NAME'],
        message: 'Cloudinary must be configured in production',
      });
    }
    const badUrl = [...env.STUN_URLS, ...env.TURN_URLS].find(
      (u) => !/^(stun|turns?):[^\s]+$/.test(u),
    );
    if (badUrl) {
      ctx.addIssue({
        code: 'custom',
        path: ['TURN_URLS'],
        message: `Not a stun:, turn: or turns: URL: ${badUrl}`,
      });
    }
    if (env.TURN_URLS.length > 0 !== Boolean(env.TURN_SECRET)) {
      ctx.addIssue({
        code: 'custom',
        path: ['TURN_SECRET'],
        message: 'Set both TURN_URLS and TURN_SECRET, or neither',
      });
    }
    if (Boolean(env.CLOUDFLARE_TURN_KEY_ID) !== Boolean(env.CLOUDFLARE_TURN_API_TOKEN)) {
      ctx.addIssue({
        code: 'custom',
        path: ['CLOUDFLARE_TURN_API_TOKEN'],
        message: 'Set both CLOUDFLARE_TURN_KEY_ID and CLOUDFLARE_TURN_API_TOKEN, or neither',
      });
    }
    if (env.CLOUDFLARE_TURN_KEY_ID && env.TURN_URLS.length > 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['TURN_URLS'],
        message: 'Choose one TURN setup: coturn (TURN_URLS + TURN_SECRET) or Cloudflare',
      });
    }
    // One secret per purpose: a leak of one must not compromise the other.
    if (env.JWT_ACCESS_SECRET === env.CODE_HASH_SECRET) {
      ctx.addIssue({
        code: 'custom',
        path: ['CODE_HASH_SECRET'],
        message: 'CODE_HASH_SECRET must differ from JWT_ACCESS_SECRET',
      });
    }
  });

/** The validated, typed config object the rest of the server uses. */
export type Env = z.infer<typeof envSchema>;

/**
 * Parse and validate a set of environment variables.
 * `source` defaults to the real process.env, but tests pass in a plain object,
 * which lets us test bad configs without touching the real environment.
 */
export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const result = envSchema.safeParse(source);
  if (!result.success) {
    // z.prettifyError turns Zod's issue list into readable lines like
    // "✖ Invalid input: expected string → at MONGO_URL".
    throw new Error(`Invalid environment configuration:\n${z.prettifyError(result.error)}`);
  }
  return result.data;
}
