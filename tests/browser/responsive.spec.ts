import { example, expect, MEASURED, node, openTables, run, runButton, status, sustained, test, upload, view } from './support.ts';

/** Emulated touch and screen sizes in a desktop browser. No physical phone or tablet is involved. */
test.use({ hasTouch: true });

for (const [width, height] of [[390, 844], [768, 1024], [1024, 768], [1440, 900]] as const) {
  test(`works by touch at ${width} px`, async ({ app: page }) => {
    await page.setViewportSize({ width, height });
    const noOverflow = async (where: string): Promise<void> => {
      const by = await page.evaluate(() => Math.max(...[document.documentElement, document.querySelector('main')].map((e) => e === null ? 0 : e.scrollWidth - e.clientWidth)));
      expect(by, `${where} overflows`).toBeLessThanOrEqual(0);
    };
    await runButton(page).tap();
    await expect(status(page)).toHaveText(/^Completed/);
    await page.getByRole('button', { name: 'New from example' }).tap();
    const dialog = await page.getByRole('dialog').boundingBox();
    expect(dialog?.x ?? -1).toBeGreaterThanOrEqual(0);
    expect((dialog?.x ?? 0) + (dialog?.width ?? 0)).toBeLessThanOrEqual(width);
    expect(dialog?.height ?? Infinity).toBeLessThanOrEqual(height);
    await page.getByRole('dialog').getByRole('button', { name: 'Three replicas' }).tap();
    await runButton(page).tap();
    await expect(status(page)).toHaveText(/^Completed/);
    await noOverflow('design');

    const list = page.getByTestId('architecture-list');
    if (width < 1100) {
      await expect(list.getByRole('listitem')).toHaveCount(6);
      await expect(list).toContainText('Sends requests to API replica 1, API replica 2, API replica 3');
      const sizes = await list.locator('button span').evaluateAll((e) => e.map((x) => parseFloat(getComputedStyle(x).fontSize)));
      expect(Math.min(...sizes)).toBeGreaterThanOrEqual(12);
      await list.getByRole('button', { name: /PostgreSQL 2000m/ }).tap();
      await expect(page.getByRole('heading', { name: 'PostgreSQL', exact: true })).toBeInViewport();
      // Run stays reachable from the bottom of the page.
      await page.evaluate(() => { scrollTo(0, document.documentElement.scrollHeight); });
      await expect(runButton(page)).toBeInViewport({ ratio: 1 });
    } else {
      await expect(list).toBeHidden();
    }

    await node(page, 'balancer').scrollIntoViewIfNeeded();
    const before = await node(page, 'balancer').boundingBox();
    await page.getByRole('button', { name: 'Zoom In' }).tap();
    await expect.poll(async () => (await node(page, 'balancer').boundingBox())?.width ?? 0).toBeGreaterThan((before?.width ?? Infinity) * 1.1);

    await view(page, 'Results');
    await noOverflow('results');
    await view(page, 'Compare');
    await upload(page, 'Import report', MEASURED);
    await openTables(page);
    await expect(page.getByTestId('ab-deltas')).toBeVisible();
    await expect(page.getByTestId('imported')).toBeVisible();
    await noOverflow('compare');
  });
}

test.describe('on a phone-sized screen from the start', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('one finger pans the canvas and two fingers zoom it', async ({ app: page, browserName }) => {
    test.skip(browserName !== 'chromium', 'Playwright can only send touch movements to Chrome and Edge.');
    const cdp = await page.context().newCDPSession(page);
    const box = await page.getByTestId('canvas').boundingBox();
    if (box === null) throw new Error('no canvas');
    const x = box.x + 150;
    const y = box.y + box.height - 60;
    const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', ...points: [number, number][]) =>
      cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([px, py], id) => ({ x: px, y: py, id })) });
    const place = async () => {
      const at = await node(page, 'balancer').boundingBox();
      if (at === null) throw new Error('no component');
      return at;
    };
    // Wait until the canvas has fitted the components into view.
    await expect.poll(async () => { const at = await place(); return at.x > box.x && at.x + at.width < box.x + box.width; }).toBe(true);
    const first = await place();
    await touch('touchStart', [x, y]);
    for (let i = 1; i <= 6; i += 1) await touch('touchMove', [x + i * 8, y - i * 5]);
    await touch('touchEnd');
    await expect.poll(async () => (await place()).x - first.x).toBeGreaterThan(20);

    const panned = await place();
    await touch('touchStart', [x - 20, y], [x + 20, y]);
    for (let i = 1; i <= 8; i += 1) await touch('touchMove', [x - 20 - i * 8, y], [x + 20 + i * 8, y]);
    await touch('touchEnd');
    await expect.poll(async () => (await place()).width / panned.width).toBeGreaterThan(1.5);
  });

  test('cancels a running simulation by touch from anywhere on a phone', async ({ app: page }) => {
    await upload(page, 'Open file', JSON.stringify(sustained()));
    await page.evaluate(() => { scrollTo(0, document.documentElement.scrollHeight); });
    await runButton(page).tap();
    await page.getByRole('button', { name: 'Cancel' }).tap();
    await expect(status(page)).toHaveText(/^Cancelled/);
    await example(page, 'First look');
    await run(page);
  });
});
