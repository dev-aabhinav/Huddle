import request from 'supertest';
import type { TestApp } from './app.js';
import { signupAndVerify } from './app.js';

export type Session = Awaited<ReturnType<typeof signupAndVerify>>;

export const auth = (s: Session) => ({ Authorization: `Bearer ${s.accessToken}` });

/** Make two users friends through the real endpoints. */
export async function befriend(t: TestApp, a: Session, b: Session): Promise<void> {
  const sent = await request(t.app)
    .post('/api/friends/requests')
    .set(auth(a))
    .send({ username: b.user.username });
  await request(t.app).post(`/api/friends/requests/${sent.body.request.id}/accept`).set(auth(b));
}

/** Create a text post and return its id. */
export async function postText(t: TestApp, s: Session, text: string): Promise<string> {
  const res = await request(t.app).post('/api/posts').set(auth(s)).send({ text });
  return res.body.post.id as string;
}
