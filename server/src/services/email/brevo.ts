import type { EmailMessage, EmailSender } from './types.js';

const BREVO_URL = 'https://api.brevo.com/v3/smtp/email';

/**
 * Production sender using Brevo's transactional email HTTP API (ADR 0014).
 * `fetchImpl` defaults to the global fetch; tests pass a fake, so no real email is ever sent in CI.
 */
export class BrevoEmailSender implements EmailSender {
  private readonly apiKey: string;
  private readonly from: string;
  private readonly fetchImpl: typeof fetch;

  constructor(options: { apiKey: string; from: string; fetchImpl?: typeof fetch }) {
    this.apiKey = options.apiKey;
    this.from = options.from;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  async send(message: EmailMessage): Promise<void> {
    const res = await this.fetchImpl(BREVO_URL, {
      method: 'POST',
      headers: {
        'api-key': this.apiKey,
        'content-type': 'application/json',
        accept: 'application/json',
      },
      body: JSON.stringify({
        sender: { email: this.from, name: 'Huddle' },
        to: [{ email: message.to }],
        subject: message.subject,
        textContent: message.text,
      }),
      // Never let a slow email provider hold a request open forever.
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      // Include the status, not the response body: it could echo our API key or the recipient.
      throw new Error(`Brevo rejected the email with HTTP ${res.status}`);
    }
  }
}
