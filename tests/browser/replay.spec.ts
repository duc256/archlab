import type { Diagnostics } from '../../src/engine/report.ts';
import { downloaded, example, expect, node, run, test, view } from './support.ts';

const slider = 'Virtual time';

test('replays recorded events with working controls', async ({ app: page }) => {
  await example(page, 'First look');
  await expect(page.getByTestId('playback')).toHaveCount(0);
  await run(page);
  await expect(page.getByTestId('sampling')).toContainText('All 236 requests were recorded');
  const time = page.getByTestId('playback-time');
  const position = () => page.getByLabel(slider).inputValue().then(Number);
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await expect(page.locator('.token').first()).toBeVisible();
  await expect.poll(position).toBeGreaterThan(0);
  await page.getByRole('button', { name: 'Pause' }).click();
  const paused = await time.textContent();
  await page.waitForTimeout(250);
  expect(await time.textContent()).toBe(paused);

  await page.getByLabel(slider).fill(await page.getByLabel(slider).getAttribute('max') ?? '');
  await expect(page.getByTestId('playback-counts')).toContainText('236 succeeded');
  await page.getByRole('button', { name: 'Restart replay' }).click();
  expect(await position()).toBe(0);
  await expect(page.getByTestId('playback-counts')).toContainText('4 in flight');
  await page.getByLabel('Speed').selectOption('5000000');
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await expect(page.getByTestId('playback-counts')).toContainText('236 succeeded', { timeout: 10_000 });
});

test('draws exactly the requests the exported trace has in flight', async ({ app: page }) => {
  await example(page, 'Flash crowd');
  await run(page);
  await expect(page.getByTestId('sampling')).toContainText('Only sampled requests are shown');
  await page.getByLabel(slider).fill('1000000');
  const at = Number(await page.getByLabel(slider).inputValue());
  const counts = await page.getByTestId('playback-counts').textContent();
  const waiting = await page.locator('.tokens text').textContent();
  expect(await page.locator('.token').count()).toBeLessThanOrEqual(160);
  await page.getByLabel(slider).fill('2000000');
  await expect(page.locator('.token-timeout').first()).toBeVisible();

  await view(page, 'Results');
  const { text } = await downloaded(page, () => page.getByRole('button', { name: 'Export trace' }).click());
  const { trace } = JSON.parse(text) as Diagnostics;
  const live = new Set<number>();
  const queued = new Set<number>();
  for (const e of trace.filter((x) => x.time_us <= at)) {
    if (e.type === 'start') live.add(e.request_id);
    if (e.type === 'queued' && e.resource === 'balancer') queued.add(e.request_id);
    if (e.type === 'granted') queued.delete(e.request_id);
    if (e.type === 'success' || e.type === 'timeout') { live.delete(e.request_id); queued.delete(e.request_id); }
  }
  expect(counts).toContain(`${live.size} in flight`);
  expect(waiting).toBe(`${queued.size} waiting`);
});

test('replay hides when the architecture no longer matches the run', async ({ app: page }) => {
  await example(page, 'First look');
  await run(page);
  await node(page, 'api-1').click();
  await page.getByRole('button', { name: 'Add a replica' }).click();
  await expect(page.getByTestId('playback')).toHaveCount(0);
  await expect(page.getByTestId('summary-stale')).toBeVisible();
  await page.getByRole('button', { name: 'Remove a replica' }).click();
  await expect(page.getByTestId('playback')).toBeVisible();
});

test('respects reduced motion', async ({ app: page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await example(page, 'First look');
  await run(page);
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeVisible();
  // Count DOM changes: about two updates a second instead of one per frame.
  const updates = page.evaluate(() => new Promise<number>((resolve) => {
    const time = document.querySelector('[data-testid=playback-time]');
    if (time === null) throw new Error('no replay');
    let count = 0;
    new MutationObserver(() => { count += 1; }).observe(time, { characterData: true, subtree: true, childList: true });
    setTimeout(() => { resolve(count); }, 2300);
  }));
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  expect(await updates).toBeLessThanOrEqual(5);
  expect(await page.getByLabel(slider).inputValue()).not.toBe('0');
});

test('charts expose exact recorded values', async ({ app: page }) => {
  await example(page, 'Flash crowd');
  await run(page);
  await view(page, 'Results');
  const chart = page.getByRole('slider', { name: /Requests finishing/ });
  await chart.focus();
  await page.keyboard.press('Home');
  await expect(chart).toHaveAttribute('aria-valuetext', /Succeeded 0, Timed out 0/);
  // All 10,000 requests of the first wave time out in the bin that starts at 2 s.
  for (let i = 0; i < 20; i += 1) await page.keyboard.press('ArrowRight');
  await expect(chart).toHaveAttribute('aria-valuetext', /^2 s to 2\.1 s: Succeeded 0, Timed out 100,000$/);
  await page.getByText('Show as table').first().click();
  await expect(page.getByRole('row', { name: '2 s to 2.1 s 0 100,000' })).toBeVisible();
});
