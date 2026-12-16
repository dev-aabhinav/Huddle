import { z } from 'zod';

/**
 * Configuration is read ONCE, at startup, from environment variables and checked against
 * this schema. If anything is missing or malformed the process stops immediately with a
 * clear message ("fail fast"), instead of crashing later in the middle of a request.
 */
const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  // Environment variables are always strings; z.coerce turns "4000" into the number 4000.
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  MONGO_URL: z
    .string()
    .startsWith('mongodb', 'MONGO_URL must be a mongodb:// or mongodb+srv:// URI'),
  CLIENT_ORIGIN: z.url(),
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
