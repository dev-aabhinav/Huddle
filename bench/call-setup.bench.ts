/**
 * WebRTC call setup time, measured in two real Chromium browsers (Playwright, fake camera).
 *
 * One friend pair makes CALLS video calls in a row. Bob accepts as soon as the call rings, so
 * no human ring time is included. Timestamps are taken INSIDE the pages (event listeners and a
 * MutationObserver, Date.now() on the same machine clock), not by polling from outside:
 *
 *   click   Alice clicks "Video call"
 *   ring    Bob's incoming-call card appears
 *   accept  Bob clicks Accept
 *   conn    both sides show "Connected" (RTCPeerConnection.connectionState === 'connected')
 *   video   both remote <video> elements have played their first frame
 *
 * Run (repo root, MongoDB running):
 *   npx playwright test -c bench/playwright.call-setup.config.ts
 * Relay-only through the local coturn (docker compose --profile turn up -d turn):
 *   E2E_TURN_URLS='turn:127.0.0.1:3478?transport=udp' \
 *   E2E_TURN_SECRET=dev-only-turn-secret-change-me-0123456789 \
 *   E2E_ICE_TRANSPORT_POLICY=relay npx playwright test -c bench/playwright.call-setup.config.ts
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { createFriends, loggedInPage, openChatWith } from '../e2e/users';

const CALLS = Number(process.env.CALLS ?? 50);

/** Installs listeners that record when things happen in this page. Survives re-renders. */
async function installProbe(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as { probe: Record<string, number> };
    w.probe = {};
    const mark = (name: string) => {
      w.probe[name] ??= Date.now();
    };
    document.addEventListener(
      'click',
      (e) => {
        const button = (e.target as Element).closest('button');
        if (button?.getAttribute('aria-label')?.startsWith('Video call')) mark('click');
        if (button?.textContent === 'Accept') mark('accept');
      },
      true,
    );
    // Media events don't bubble, but a capture listener on document still sees them.
    document.addEventListener(
      'playing',
      (e) => {
        const label = (e.target as HTMLElement).getAttribute('aria-label') ?? '';
        if (label.endsWith("'s video")) mark('video');
      },
      true,
    );
    new MutationObserver(() => {
      if (document.querySelector('[role="alertdialog"]')) mark('ring');
      const status = document.querySelector('[role="status"]')?.textContent ?? '';
      if (status.startsWith('Connected')) mark('conn');
    }).observe(document.body, { childList: true, subtree: true, characterData: true });
  });
}

const readProbe = (page: Page) =>
  page.evaluate(() => (window as unknown as { probe: Record<string, number> }).probe);

function stats(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  // Nearest-rank percentile: the smallest value with at least p% of the samples at or below it.
  const pct = (p: number) => sorted[Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)]!;
  return { n: sorted.length, min: sorted[0]!, p50: pct(50), p95: pct(95), max: sorted.at(-1)! };
}

test('call setup time', async ({ browser }) => {
  test.setTimeout(CALLS * 20_000);
  const [alice, bob] = await createFriends();
  const alicePage = await loggedInPage(browser, alice);
  const bobPage = await loggedInPage(browser, bob);
  await openChatWith(alicePage, bob);
  await bobPage.goto('/');

  const rows: Record<string, number>[] = [];
  for (let i = 1; i <= CALLS; i++) {
    await installProbe(alicePage);
    await installProbe(bobPage);

    await alicePage.getByRole('button', { name: `Video call ${bob.name}` }).click();
    await bobPage
      .getByRole('alertdialog', { name: `Incoming call from ${alice.name}` })
      .getByRole('button', { name: 'Accept' })
      .click();
    for (const page of [alicePage, bobPage]) {
      await expect(page.getByRole('status')).toHaveText(/^Connected/);
      await expect
        .poll(() => page.evaluate(() => 'video' in (window as unknown as { probe: object }).probe))
        .toBe(true);
    }

    const a = await readProbe(alicePage);
    const b = await readProbe(bobPage);
    const row = {
      call: i,
      ring: b.ring! - a.click!,
      acceptToConnected: Math.max(a.conn!, b.conn!) - b.accept!,
      acceptToVideo: Math.max(a.video!, b.video!) - b.accept!,
      clickToVideo: Math.max(a.video!, b.video!) - a.click!,
    };
    rows.push(row);
    console.log(JSON.stringify(row));

    // Hang up and wait until both "Call ended" screens have gone (2.5 s) before the next call.
    await alicePage.getByRole('button', { name: 'Hang up' }).click();
    for (const page of [alicePage, bobPage]) await expect(page.getByRole('dialog')).toBeHidden();
  }

  const summary = Object.fromEntries(
    (['ring', 'acceptToConnected', 'acceptToVideo', 'clickToVideo'] as const).map((key) => [
      key,
      stats(rows.map((r) => r[key]!)),
    ]),
  );
  console.log('summary (ms):', JSON.stringify(summary, null, 2));
  mkdirSync('bench/tmp', { recursive: true });
  const mode = process.env.E2E_ICE_TRANSPORT_POLICY === 'relay' ? 'relay' : 'direct';
  writeFileSync(`bench/tmp/call-setup-${mode}.json`, JSON.stringify({ rows, summary }, null, 2));
});
