import type { Env } from '../../config/env.js';
import type { Logger } from '../../lib/logger.js';
import { BrevoEmailSender } from './brevo.js';
import { ConsoleEmailSender } from './console.js';
import type { EmailSender } from './types.js';

export type { EmailMessage, EmailSender } from './types.js';
export { ConsoleEmailSender } from './console.js';

/** Pick the email implementation from configuration (EMAIL_PROVIDER). */
export function createEmailSender(env: Env, logger: Logger): EmailSender {
  if (env.EMAIL_PROVIDER === 'brevo') {
    // env.ts already guarantees BREVO_API_KEY is set when the provider is brevo.
    return new BrevoEmailSender({ apiKey: env.BREVO_API_KEY!, from: env.EMAIL_FROM });
  }
  return new ConsoleEmailSender(logger);
}
