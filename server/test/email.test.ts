import { describe, expect, it, vi } from 'vitest';
import { BrevoEmailSender } from '../src/services/email/brevo.js';

const message = { to: 'someone@example.test', subject: 'Hi', text: 'Hello' };

describe('BrevoEmailSender', () => {
  it('POSTs the message to Brevo with the API key header', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(new Response('{}', { status: 201 }));
    const sender = new BrevoEmailSender({
      apiKey: 'key-123',
      from: 'no-reply@huddle.test',
      fetchImpl,
    });
    await sender.send(message);

    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe('https://api.brevo.com/v3/smtp/email');
    expect(init.method).toBe('POST');
    expect(init.headers['api-key']).toBe('key-123');
    expect(JSON.parse(init.body)).toMatchObject({
      sender: { email: 'no-reply@huddle.test' },
      to: [{ email: 'someone@example.test' }],
      subject: 'Hi',
      textContent: 'Hello',
    });
  });

  it('throws when Brevo rejects the request, without including the response body', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(new Response('secret details', { status: 401 }));
    const sender = new BrevoEmailSender({ apiKey: 'k', from: 'a@b.test', fetchImpl });
    await expect(sender.send(message)).rejects.toThrow(/HTTP 401$/);
  });
});
