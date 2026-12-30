import { parseWorkspace } from '../../src/workspace/file.ts';
import { read } from '../unit/helpers.ts';
import { downloaded, edges, example, expect, field, node, run, runButton, tab, test, upload, view } from './support.ts';

const saved = 'Saved in this browser';

test('reopens scenarios, layout, model and results after a reload', async ({ app: page }) => {
  await example(page, 'First look');
  await page.getByLabel('Scenario name').fill('My design');
  await tab(page, 'Model');
  await field(page, 'Between services').fill('150');
  const before = await node(page, 'db').boundingBox();
  if (before === null) throw new Error('not visible');
  await page.mouse.move(before.x + 60, before.y + 10);
  await page.mouse.down();
  await page.mouse.move(before.x + 40, before.y + 90, { steps: 6 });
  await page.mouse.up();
  const transform = await node(page, 'db').evaluate((e) => getComputedStyle(e).transform);
  await run(page);
  await view(page, 'Results');
  await page.getByRole('button', { name: 'Save as baseline' }).click();
  const metrics = await page.getByTestId('metrics').textContent();
  await expect(page.getByTestId('save-status')).toHaveText(saved);

  await page.reload();
  await expect(page.getByLabel('Scenario name')).toHaveValue('My design');
  expect(await node(page, 'db').evaluate((e) => getComputedStyle(e).transform)).toBe(transform);
  await tab(page, 'Model');
  await expect(field(page, 'Between services')).toHaveValue('150');
  await view(page, 'Results');
  expect(await page.getByTestId('metrics').textContent()).toBe(metrics);
  await expect(page.getByRole('button', { name: 'Saved as baseline' })).toBeVisible();
  // Traces are not stored; the page says so instead of drawing anything.
  await expect(page.getByTestId('results')).toContainText('are not kept after the page closes');
  await expect(page.locator('.chart')).toHaveCount(0);
});

test('exports a workspace and adds it back without replacing anything', async ({ app: page }) => {
  await run(page);
  await example(page, 'Three replicas');
  const file = await downloaded(page, () => page.getByRole('button', { name: 'Export workspace' }).click());
  expect(parseWorkspace(file.text)).toMatchObject({ ok: true, value: { runs: [{ number: 1 }] } });
  await page.getByLabel('Open file').setInputFiles(file.path);
  await expect(page.getByTestId('notice')).toContainText('Added 2 scenarios and 1 runs');
  await expect(page.getByTestId('scenarios').getByRole('listitem')).toHaveCount(4);
  await expect(page.getByLabel('Scenario name')).toHaveValue('catalog-three-replicas (2)');
  await expect(edges(page)).toHaveCount(7);
});

test('refuses bad files and explains why', async ({ app: page }) => {
  const notice = page.getByTestId('notice');
  const file = await downloaded(page, () => page.getByRole('button', { name: 'Export workspace' }).click());
  const cases: [string | Buffer, RegExp][] = [
    ['{"format":"archlab-workspace"', /not opened/],
    [file.text.replace('"version":1', '"version":99'), /version 99 is not supported/],
    [file.text.replace('"virtual_users":100', '"virtual_users":0'), /virtual_users/],
    [read('contracts/fixtures/invalid-cache.json'), /not opened/],
    [read('contracts/fixtures/invalid-pool-budget.json'), /exceeds max_connections/],
    [' '.repeat(2 * 1024 * 1024 + 1), /larger than the 2 MiB limit/],
    [Buffer.from([0xff, 0xfe]), /could not be read as UTF-8/],
  ];
  for (const [content, message] of cases) {
    await upload(page, 'Open file', content);
    await expect(notice).toContainText(message);
  }
  await expect(page.getByTestId('scenarios').getByRole('listitem')).toHaveCount(1);
  await run(page);
});

test('keeps unreadable saved data instead of overwriting it', async ({ app: page }) => {
  await page.evaluate(() => { localStorage.setItem('archlab.workspace', '{"broken'); });
  await page.reload();
  await expect(page.getByTestId('notice')).toContainText('could not be read');
  const old = await downloaded(page, () => page.getByRole('button', { name: 'Download the old data' }).click());
  expect(old.text).toBe('{"broken');
  await expect(runButton(page)).toBeEnabled();
});

test('pauses saving when another tab changes the workspace', async ({ app: page, context }) => {
  const other = await context.newPage();
  await other.goto('/');
  await other.getByLabel('Scenario name').fill('From the other tab');
  await expect(other.getByTestId('save-status')).toHaveText(saved);
  await expect(page.getByTestId('save-status')).toContainText('changed in another tab');
  await page.getByLabel('Scenario name').fill('From this tab');
  await page.getByRole('button', { name: 'Load the other version' }).click();
  await expect(page.getByLabel('Scenario name')).toHaveValue('From the other tab');
});

test('needs a second click to delete a scenario', async ({ app: page }) => {
  await expect(page.getByRole('button', { name: 'Delete scenario' })).toHaveCount(0);
  await example(page, 'First look');
  await page.getByRole('button', { name: 'Delete scenario' }).click();
  await expect(page.getByTestId('scenarios').getByRole('listitem')).toHaveCount(2);
  await page.getByRole('button', { name: 'Click again to delete' }).click();
  await expect(page.getByTestId('scenarios').getByRole('listitem')).toHaveCount(1);
});
