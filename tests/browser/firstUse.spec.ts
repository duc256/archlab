import type { Page } from '@playwright/test';
import { downloaded, edges, example, expect, node, run, runButton, status, sustained, test, upload, view } from './support.ts';

const guide = (page: Page) => page.getByTestId('guide');

test('the guide leads a new visitor from an example to an exported comparison', async ({ app: page }) => {
  await expect(guide(page)).toContainText('Step 1 of 8');
  await guide(page).getByRole('button', { name: 'Open the example' }).click();
  await expect(guide(page)).toContainText('Step 2 of 8');
  await expect(guide(page)).toBeFocused();
  await node(page, 'api-1').click();
  await expect(guide(page)).toContainText('230 modeled users');
  await run(page);
  await expect(guide(page)).toContainText('Step 4 of 8');
  // The name comes from the run, and the canvas and the summary agree with it.
  await expect(guide(page)).toContainText('API replica 1 CPU');
  await expect(node(page, 'api-1')).toContainText('Likely bottleneck');
  await expect(node(page, 'balancer')).not.toContainText('Likely bottleneck');
  await expect(page.getByTestId('summary')).toContainText('Requirements not met');
  await guide(page).getByRole('button', { name: 'Next' }).click();
  await page.getByRole('button', { name: 'Add a replica' }).click();
  await expect(guide(page)).toContainText('Step 6 of 8');
  await run(page);
  await expect(page.getByTestId('summary')).toContainText('Requirements met');
  await guide(page).getByRole('button', { name: 'Open the comparison' }).click();
  await expect(page.getByTestId('ab-summary')).toContainText('Only the architecture differs');
  await expect(guide(page)).toContainText('Step 8 of 8');
  await view(page, 'Design');
  const file = await downloaded(page, () => page.getByRole('button', { name: 'Export workspace' }).click());
  expect(file.text).toContain('catalog-overloaded-api');
  await guide(page).getByRole('button', { name: 'Finish' }).click();
  await expect(guide(page)).toHaveCount(0);
  await expect(runButton(page)).toBeFocused();
});

test('the guide stays closed once closed, and can be opened again', async ({ app: page }) => {
  await page.getByRole('button', { name: 'Close the guide' }).click();
  await expect(guide(page)).toHaveCount(0);
  await page.reload();
  await expect(runButton(page)).toBeVisible();
  await expect(guide(page)).toHaveCount(0);
  await page.getByRole('button', { name: 'Guide' }).click();
  await expect(guide(page)).toContainText('Step 1 of 8');
});

test('someone with saved work is not shown the guide', async ({ app: page }) => {
  await page.getByLabel('Scenario name').fill('Mine');
  await expect(page.getByTestId('save-status')).toHaveText('Saved in this browser');
  await page.reload();
  await expect(page.getByLabel('Scenario name')).toHaveValue('Mine');
  await expect(guide(page)).toHaveCount(0);
});

test('double-clicking Run runs once and does not cancel', async ({ app: page }) => {
  // A run long enough to be cancelled by the second click, and one that ends before it.
  await upload(page, 'Open file', JSON.stringify(sustained()));
  await runButton(page).dblclick({ delay: 20 });
  await expect(status(page)).toHaveText(/^Running/);
  await expect(status(page)).toHaveText(/^Completed/, { timeout: 30_000 });
  await expect(page.getByTestId('summary')).toContainText('Run 1:');
  await example(page, 'First look');
  const box = await runButton(page).boundingBox();
  if (box === null) throw new Error('no button');
  const at = [box.x + box.width / 2, box.y + box.height / 2] as const;
  await page.mouse.click(...at);
  await page.waitForTimeout(150);
  await page.mouse.down({ clickCount: 2 });
  await page.mouse.up({ clickCount: 2 });
  await page.waitForTimeout(500);
  await expect(page.getByTestId('summary')).toContainText('Run 2:');
});

test('undo and redo cover architecture edits, by button and by key', async ({ app: page }) => {
  const undo = page.getByRole('button', { name: 'Undo' });
  await expect(undo).toBeDisabled();
  await node(page, 'db').click();
  await page.keyboard.press('Delete');
  await expect(node(page, 'db')).toHaveCount(0);
  await undo.click();
  await expect(node(page, 'db')).toBeVisible();
  await expect(edges(page)).toHaveCount(3);
  await expect(runButton(page)).toBeEnabled();
  await page.keyboard.press('Control+Shift+z');
  await expect(node(page, 'db')).toHaveCount(0);
  await page.keyboard.press('Control+z');
  await expect(edges(page)).toHaveCount(3);

  // One drag is one step.
  const before = await node(page, 'db').boundingBox();
  if (before === null) throw new Error('not visible');
  await page.mouse.move(before.x + 60, before.y + 20);
  await page.mouse.down();
  await page.mouse.move(before.x + 40, before.y + 120, { steps: 8 });
  await page.mouse.up();
  await expect.poll(async () => (await node(page, 'db').boundingBox())?.y ?? 0).toBeGreaterThan(before.y + 50);
  await page.keyboard.press('Control+z');
  await expect.poll(async () => Math.abs(((await node(page, 'db').boundingBox())?.y ?? 0) - before.y)).toBeLessThan(1);
});

for (const width of [390, 1440]) {
  test(`Tab follows the order on screen at ${width} px`, async ({ app: page, browserName }) => {
    test.skip(browserName === 'webkit', 'WebKit, like Safari, does not move to buttons with Tab by default.');
    await page.setViewportSize({ width, height: 900 });
    await run(page);
    await page.getByRole('heading', { name: 'ArchLab' }).click();
    const visited: string[] = [];
    for (let i = 0; i < 80; i += 1) {
      await page.keyboard.press('Tab');
      const area = await page.evaluate(() => {
        const e = document.activeElement;
        const found = e?.closest('.topbar, .guide, .stage, .sidebar, .inspector');
        return found == null ? (e === document.body ? 'end' : '') : (found.classList[0] ?? '');
      });
      if (area === 'end') break;
      if (area !== '' && visited.at(-1) !== area) visited.push(area);
    }
    const onScreen = width < 1100 ? ['stage', 'sidebar', 'inspector'] : ['sidebar', 'stage', 'inspector'];
    expect(visited.slice(0, 5)).toEqual(['topbar', 'guide', ...onScreen]);
    // The order in the page also matches where the areas are drawn.
    const places = await page.evaluate((names) => names.map((n) => {
      const box = document.querySelector(`.${n}`)?.getBoundingClientRect();
      return box === undefined ? 0 : box.top * 10_000 + box.left;
    }), onScreen);
    expect(places).toEqual(places.toSorted((a, b) => a - b));
  });
}
