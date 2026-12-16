import type { Logger } from '../../lib/logger.js';
import type { EmailMessage, EmailSender } from './types.js';

/**
 * Development/test sender: nothing leaves the machine. Each email is logged and kept in
 * `outbox`, which tests read to get the code a real user would find in their inbox.
 */
export class ConsoleEmailSender implements EmailSender {
  readonly outbox: EmailMessage[] = [];
  private readonly logger: Logger;

  constructor(logger: Logger) {
    this.logger = logger;
  }

  async send(message: EmailMessage): Promise<void> {
    this.outbox.push(message);
    this.logger.info({ email: message }, 'email (console provider, not really sent)');
  }

  /** Test helper: the most recent email sent to `to`, if any. */
  lastTo(to: string): EmailMessage | undefined {
    return this.outbox.findLast((m) => m.to === to);
  }
}
