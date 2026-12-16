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

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    // Environment variables are always strings; z.coerce turns "4000" into the number 4000.
    PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    MONGO_URL: z
      .string()
      .startsWith('mongodb', 'MONGO_URL must be a mongodb:// or mongodb+srv:// URI'),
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
