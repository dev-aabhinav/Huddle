import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { expect } from 'vitest';
import type { TestApp } from './app.js';
import { auth, type Session } from './social.js';

/** Open (or get) the direct chat between two friends; returns its id. */
export async function openDirect(t: TestApp, a: Session, b: Session): Promise<string> {
  const res = await request(t.app)
    .post('/api/chats/direct')
    .set(auth(a))
    .send({ username: b.user.username });
  expect([200, 201]).toContain(res.status);
  return res.body.chat.id as string;
}

/** Send a text message over REST; returns the stored message. */
export async function sendText(
  t: TestApp,
  s: Session,
  chatId: string,
  text: string,
  clientMessageId = randomUUID(),
) {
  const res = await request(t.app)
    .post(`/api/chats/${chatId}/messages`)
    .set(auth(s))
    .send({ clientMessageId, text });
  expect([200, 201]).toContain(res.status);
  return res.body.message as { id: string; seq: number; clientMessageId: string };
}
