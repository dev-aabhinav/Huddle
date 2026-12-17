import { expect, test, type Page } from '@playwright/test';
import { createFriends, loggedInPage, openChatWith, type TestUser } from './users';

/**
 * Two real Chromium browsers (separate contexts = two people) call each other through the real
 * API and Socket.IO signaling. Chromium's fake camera supplies the video, so these tests prove
 * that media really flows peer to peer, which the unit tests (fake RTCPeerConnection) cannot.
 */

/** Waits until the <video> named `label` is playing real frames (size known, time moving). */
async function expectPlaying(page: Page, label: string): Promise<void> {
  const video = page.getByLabel(label);
  await expect(video).toBeVisible();
  await expect
    .poll(() => video.evaluate((el: HTMLVideoElement) => el.videoWidth > 0 && el.currentTime > 0))
    .toBe(true);
}

// One pair of friends, logged in once, shared by every test in this file: the API's per-IP
// limits (5 signups and 10 logins per 15 minutes) apply to tests too, which is the point of them.
// serial: the tests share the two pages, so they run in order, and a failure skips the rest.
test.describe.configure({ mode: 'serial' });

let alice: TestUser;
let bob: TestUser;
let alicePage: Page;
let bobPage: Page;

test.beforeAll(async ({ browser }) => {
  [alice, bob] = await createFriends();
  alicePage = await loggedInPage(browser, alice);
  bobPage = await loggedInPage(browser, bob);
});

test.afterAll(async () => {
  await alicePage.context().close();
  await bobPage.context().close();
});

// Each test starts with Alice in the chat with Bob and Bob on the feed page.
test.beforeEach(async () => {
  await openChatWith(alicePage, bob);
  await bobPage.goto('/');
});

test('a video call connects both ways, shows both videos and ends for both sides', async () => {
  await alicePage.getByRole('button', { name: `Video call ${bob.name}` }).click();
  await expect(alicePage.getByRole('status')).toHaveText('Calling…');

  // Bob is on the feed page: the incoming card shows on any page.
  const ring = bobPage.getByRole('alertdialog', { name: `Incoming call from ${alice.name}` });
  await expect(ring).toBeVisible();
  await ring.getByRole('button', { name: 'Accept' }).click();

  // "Connected" appears only when the RTCPeerConnection itself reports "connected".
  await expect(alicePage.getByRole('status')).toHaveText(/^Connected/);
  await expect(bobPage.getByRole('status')).toHaveText(/^Connected/);
  await expectPlaying(alicePage, `${bob.name}'s video`);
  await expectPlaying(bobPage, `${alice.name}'s video`);

  await bobPage.getByRole('button', { name: 'Hang up' }).click();
  await expect(alicePage.getByRole('status')).toHaveText('Call ended');
  await expect(bobPage.getByRole('status')).toHaveText('Call ended');

  // Both histories have the answered call.
  await alicePage.goto('/calls');
  await expect(alicePage.getByText(/↗ Video call · \d+:\d\d/)).toBeVisible();
  await bobPage.goto('/calls');
  await expect(bobPage.getByText(/↙ Video call · \d+:\d\d/)).toBeVisible();
});

test('a declined voice call ends for the caller', async () => {
  await alicePage.getByRole('button', { name: `Voice call ${bob.name}` }).click();
  const ring = bobPage.getByRole('alertdialog', { name: `Incoming call from ${alice.name}` });
  await ring.getByRole('button', { name: 'Decline' }).click();

  await expect(alicePage.getByRole('status')).toHaveText('Call declined');
  await expect(ring).toBeHidden();
});

test('a cancelled call reaches the callee as a missed call notification', async () => {
  await alicePage.getByRole('button', { name: `Video call ${bob.name}` }).click();
  const ring = bobPage.getByRole('alertdialog', { name: `Incoming call from ${alice.name}` });
  await expect(ring).toBeVisible();
  await alicePage.getByRole('button', { name: 'Cancel' }).click();

  await expect(ring).toBeHidden();
  await bobPage.goto('/notifications');
  await expect(bobPage.getByText(`You missed a call from ${alice.name}`)).toBeVisible();
});
