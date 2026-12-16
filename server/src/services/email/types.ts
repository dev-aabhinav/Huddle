export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
}

/**
 * Anything that can send an email. Code that sends email depends only on this interface,
 * so the console sender (dev/tests) and the Brevo sender (production) are interchangeable
 * (ADR 0014). Adding another provider means one new class, nothing else changes.
 */
export interface EmailSender {
  send(message: EmailMessage): Promise<void>;
}
