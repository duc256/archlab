import type { Page } from '@playwright/test';
import { edges, expect, field, node, run, runButton, tab, test } from './support.ts';

async function drag(page: Page, from: string, to: string): Promise<void> {
  const a = await node(page, from).locator('.react-flow__handle.source').boundingBox();
  const b = await node(page, to).locator('.react-flow__handle.target').boundingBox();
  if (a === null || b === null) throw new Error('handle not visible');
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 5 });
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 5 });
  await page.mouse.up();
}

test('adds, connects and removes replicas on the canvas', async ({ app: page }) => {
  await expect(edges(page)).toHaveCount(3);
  await page.getByTestId('palette').getByRole('button', { name: 'API replica' }).click();
  await expect(node(page, 'api-2')).toBeVisible();
  await expect(page.getByTestId('problems')).toContainText('Load balancer is not connected to API replica 2');
  await expect(runButton(page)).toBeDisabled();

  await page.getByRole('button', { name: 'Fit view' }).click();
  await page.waitForTimeout(300);
  await drag(page, 'balancer', 'api-2');
  await expect(edges(page)).toHaveCount(4);
  await page.getByTestId('problems').getByRole('button', { name: 'Connect' }).click();
  await expect(edges(page)).toHaveCount(5);
  await expect(page.getByTestId('problems')).toHaveCount(0);
  await expect(page.getByTestId('scenarios')).toContainText('2 replicas');
  await run(page);

  await node(page, 'api-1').click();
  await expect(page.getByRole('complementary').getByRole('heading', { name: 'API replica 1' })).toBeVisible();
  await page.keyboard.press('Delete');
  await expect(node(page, 'api-2')).toHaveCount(0);
  await expect(edges(page)).toHaveCount(3);
  await expect(page.getByTestId('problems')).toHaveCount(0);
});

test('rejects unsupported connections and incomplete architectures with a way to fix them', async ({ app: page }) => {
  await run(page);
  await expect(page.getByTestId('playback')).toBeVisible();
  await drag(page, 'traffic', 'db');
  await expect(page.getByTestId('notice')).toContainText('Traffic source cannot send requests to PostgreSQL');
  await expect(edges(page)).toHaveCount(3);

  await node(page, 'db').click();
  await page.getByRole('button', { name: 'Remove from canvas' }).click();
  await expect(page.getByTestId('problems')).toContainText('PostgreSQL is required');
  await expect(page.getByTestId('playback')).toHaveCount(0);
  await expect(runButton(page)).toBeDisabled();
  await page.getByRole('button', { name: 'Add PostgreSQL' }).click();
  await page.getByTestId('problems').getByRole('button', { name: 'Connect' }).click();
  await expect(runButton(page)).toBeEnabled();
  await expect(page.getByTestId('palette').getByRole('button', { name: 'PostgreSQL' })).toBeDisabled();
});

test('places a component by dragging it from the palette', async ({ app: page }) => {
  await page.getByTestId('palette').getByRole('button', { name: 'API replica' })
    .dragTo(page.getByTestId('canvas'), { targetPosition: { x: 330, y: 90 } });
  await expect(node(page, 'api-2')).toBeVisible();
  const canvas = await page.getByTestId('canvas').boundingBox();
  const box = await node(page, 'api-2').boundingBox();
  if (canvas === null || box === null) throw new Error('not visible');
  expect(Math.abs(box.x + box.width / 2 - canvas.x - 330)).toBeLessThan(8);
  expect(Math.abs(box.y + box.height / 2 - canvas.y - 90)).toBeLessThan(8);
});

test('configures components and blocks invalid settings', async ({ app: page }) => {
  await node(page, 'api-1').click();
  const add = page.getByRole('button', { name: 'Add a replica' });
  for (let i = 0; i < 5; i += 1) await add.click();
  await expect(add).toBeDisabled();
  await expect(node(page, 'api-6')).toBeVisible();
  await field(page, 'Database connections per replica').fill('50');
  await expect(page.getByTestId('problems')).toContainText('replicas * db_pool_size = 300 exceeds');
  await expect(page.getByTestId('save-status')).toContainText('Not saved');
  await field(page, 'Database connections per replica').fill('5');
  await expect(page.getByTestId('problems')).toHaveCount(0);

  await node(page, 'balancer').click();
  await expect(page.getByText('CPU limit (fixed)')).toBeVisible();
  await expect(page.getByRole('complementary').getByRole('textbox')).toHaveCount(0);

  await tab(page, 'Workload');
  await field(page, 'Virtual users').fill('10001');
  await expect(page.getByText('Must be 1 to 10,000.')).toBeVisible();
  await expect(runButton(page)).toBeDisabled();
  await field(page, 'Virtual users').fill('abc');
  await expect(page.getByText('Enter a number.')).toBeVisible();
  await field(page, 'Virtual users').fill('20');
  await expect(node(page, 'traffic')).toContainText('20 users');

  await tab(page, 'Model');
  await page.getByRole('group', { name: 'PostgreSQL query' }).getByLabel('Distribution').selectOption('exponential');
  await expect(page.getByText('illustrative-continuous-v1-edited')).toBeVisible();
  await run(page);
  await page.getByRole('button', { name: 'Restore supplied profile' }).click();
  await expect(page.getByTestId('summary-stale')).toBeVisible();
});

test('edits JSON with strict validation', async ({ app: page }) => {
  await page.getByRole('button', { name: 'Edit as JSON' }).click();
  const dialog = page.getByRole('dialog');
  const editor = dialog.getByLabel('Experiment');
  const text = await editor.inputValue();
  await editor.fill(text.replace('"replicas": 1', '"replicas": 1, "replicas": 3'));
  await expect(dialog.getByTestId('json-errors').first()).toContainText('Duplicate object key');
  await expect(dialog.getByRole('button', { name: 'Apply' })).toBeDisabled();
  await editor.fill(text.replace('"replicas": 1', '"replicas": 3'));
  await dialog.getByRole('button', { name: 'Apply' }).click();
  await expect(node(page, 'api-3')).toBeVisible();
  await expect(edges(page)).toHaveCount(7);
});
