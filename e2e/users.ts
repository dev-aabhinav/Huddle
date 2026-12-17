import { MongoClient } from 'mongodb';
import type { Browser, Page } from '@playwright/test';
import { API_URL, E2E_MONGO_URL } from './env';

/**
 * Test setup through the API, not the UI: signup, login and friend requests already have their
 * own tests. Only the part under test (the call) goes through the browser.
 */

export interface TestUser {
  name: string;
  username: string;
  email: string;
  password: string;
}

async function api(path: string, body: unknown, token?: string): Promise<Response> {
  const res = await fetch(`${API_URL}${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`${path} answered ${res.status}: ${await res.text()}`);
  return res;
}

/** A verified user. The OTP email only goes to the server log here, so the test marks the
 * email as verified directly in the e2e database (the OTP flow has its own API tests). */
async function createUser(label: string, suffix: string, db: MongoClient): Promise<TestUser> {
  const user = {
    name: `${label} Tester`,
    username: `e2e_${label.toLowerCase()}_${suffix}`,
    email: `e2e_${label.toLowerCase()}_${suffix}@example.test`,
    password: 'e2e-password-123',
  };
  await api('/api/auth/signup', user);
  await db
    .db()
    .collection('users')
    .updateOne(
      { email: user.email },
      { $set: { emailVerified: true }, $unset: { unverifiedExpiresAt: '' } },
    );
  return user;
}

async function accessToken(user: TestUser): Promise<string> {
  const res = await api('/api/auth/login', { email: user.email, password: user.password });
  return ((await res.json()) as { accessToken: string }).accessToken;
}

/** Two users who are friends (only friends can call each other). */
export async function createFriends(): Promise<[TestUser, TestUser]> {
  const suffix = Date.now().toString(36).slice(-7);
  const db = await MongoClient.connect(E2E_MONGO_URL);
  try {
    const a = await createUser('Alice', suffix, db);
    const b = await createUser('Bob', suffix, db);
    // A asks B, B asks A: the second request turns into a friendship straight away.
    await api('/api/friends/requests', { username: b.username }, await accessToken(a));
    await api('/api/friends/requests', { username: a.username }, await accessToken(b));
    return [a, b];
  } finally {
    await db.close();
  }
}

/** A separate browser context per user: own cookies and storage, like two different people. */
export async function loggedInPage(browser: Browser, user: TestUser): Promise<Page> {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto('/login');
  await page.getByLabel('Email').fill(user.email);
  await page.getByLabel('Password').fill(user.password);
  await page.getByRole('button', { name: 'Log in' }).click();
  await page.waitForURL((url) => url.pathname === '/');
  return page;
}

/** Opens the 1:1 chat with `peer` (get-or-create via the profile's Message button). */
export async function openChatWith(page: Page, peer: TestUser): Promise<void> {
  await page.goto(`/u/${peer.username}`);
  await page.getByRole('button', { name: /Message/ }).click();
  await page.waitForURL(/\/chats\/[a-f0-9]{24}$/);
}
