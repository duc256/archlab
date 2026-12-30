import { read } from '../unit/helpers.ts';
import { downloaded, example, expect, field, MEASURED, run, runButton, status, sustained, tab, test, upload, view } from './support.ts';

const KEY = 'archlab.workspace';

test('says what to do when the worker cannot be loaded, then recovers', async ({ app: page, problems }) => {
  await page.context().route(/simulation\.worker.*\.js/, (route) => route.fulfill({ status: 404, body: '' }));
  await runButton(page).click();
  await expect(status(page)).toHaveText(/^Failed.*(did not load. Check the connection|crashed)/);
  await page.context().unrouteAll();
  await page.getByRole('button', { name: 'Run again' }).click();
  await expect(status(page)).toHaveText(/^Completed/);
  problems.length = 0; // The browser itself reports the missing file.
});

test('says so when workers are not available at all, and keeps everything else working', async ({ app: page }) => {
  await page.addInitScript(() => { window.Worker = function blocked() { throw new Error('blocked by policy'); } as unknown as typeof Worker; });
  await page.reload();
  await runButton(page).click();
  await expect(status(page)).toHaveText(/^Failed.*could not start: Error: blocked by policy/);
  await page.getByLabel('Scenario name').fill('Still editable');
  await expect(page.getByTestId('save-status')).toHaveText('Saved in this browser');
});

test('repeated run and cancel, and rapid switching, never mix up scenarios', async ({ app: page }) => {
  await upload(page, 'Open file', JSON.stringify(sustained()));
  for (let i = 0; i < 12; i += 1) {
    await runButton(page).click();
    await page.getByRole('button', { name: 'Cancel' }).click();
    await expect(status(page)).toHaveText(/^Cancelled/, { timeout: 500 });
  }
  await expect(page.getByTestId('summary')).toHaveCount(0);

  const scenarios = page.getByTestId('scenarios').getByRole('button');
  await runButton(page).click();
  // Real clicks on alternating scenarios, as fast as the page accepts them, while the simulation runs.
  for (let i = 0; i < 20; i += 1) await scenarios.nth(i % 2).click();
  await expect(page.getByLabel('Scenario name')).toHaveValue('10k-sustained-load');
  await expect(status(page)).toHaveText(/^Completed 10k-sustained-load/, { timeout: 30_000 });
  await expect(page.getByTestId('summary')).toContainText('Run 1:');
  await scenarios.first().click();
  await run(page);
  await expect(page.getByTestId('summary')).toContainText('Run 2:');
});

test('keeps working when the browser refuses to save, and recovers by itself', async ({ app: page }) => {
  await page.evaluate(() => {
    const { setItem: real } = Storage.prototype as { setItem: (this: Storage, key: string, value: string) => void };
    Storage.prototype.setItem = () => { throw new DOMException('full', 'QuotaExceededError'); };
    (window as unknown as { restore: () => void }).restore = () => { Storage.prototype.setItem = real; };
  });
  await page.getByLabel('Scenario name').fill('Not lost');
  await expect(page.getByTestId('save-status')).toContainText('Could not save. Export the workspace');
  await run(page);
  const file = await downloaded(page, () => page.getByRole('button', { name: 'Export workspace' }).click());
  expect(file.text).toContain('Not lost');
  await page.evaluate(() => { (window as unknown as { restore: () => void }).restore(); });
  await page.getByLabel('Scenario name').fill('Saved again');
  await expect(page.getByTestId('save-status')).toHaveText('Saved in this browser');
});

test('starts without storage', async ({ app: page }) => {
  await page.addInitScript(() => { Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('denied', 'SecurityError'); } }); });
  await page.reload();
  await expect(page.getByTestId('notice')).toContainText('storage is not available');
  await run(page);
});

test('warns before unreadable data is replaced if there is no room for a copy', async ({ app: page }) => {
  await page.evaluate((key) => { localStorage.setItem(key, '{"broken'); }, KEY);
  await page.addInitScript(() => {
    const { setItem: real } = Storage.prototype as { setItem: (this: Storage, key: string, value: string) => void };
    Storage.prototype.setItem = function set(this: Storage, key: string, value: string) {
      if (key.endsWith('.unreadable')) throw new DOMException('full', 'QuotaExceededError');
      real.call(this, key, value);
    };
  });
  await page.reload();
  await expect(page.getByTestId('notice')).toContainText('Download the old data before you change anything');
  expect(await page.evaluate((key) => localStorage.getItem(key), KEY)).toBe('{"broken');
  const old = await downloaded(page, () => page.getByRole('button', { name: 'Download the old data' }).click());
  expect(old.text).toBe('{"broken');
});

test('refuses a damaged profile inside a workspace and in the JSON editor', async ({ app: page }) => {
  const file = await downloaded(page, () => page.getByRole('button', { name: 'Export workspace' }).click());
  await upload(page, 'Open file', file.text.replaceAll('"mean_cpu_us":60', '"mean_cpu_us":-60'), 'bad-profile.json');
  await expect(page.getByTestId('notice')).toContainText(/bad-profile\.json was not opened.*mean_cpu_us/);
  await page.getByRole('button', { name: 'Edit as JSON' }).click();
  const editor = page.getByRole('dialog').getByLabel('Model profile');
  await editor.fill((await editor.inputValue()).replace('"kind": "illustrative"', '"kind": "perfect"'));
  await expect(page.getByTestId('json-errors').last()).toContainText('kind');
  await expect(page.getByRole('button', { name: 'Apply' })).toBeDisabled();
  await page.keyboard.press('Escape');
  await run(page);
});

test('a refused report or file leaves runs and scenarios alone', async ({ app: page }) => {
  await run(page);
  await view(page, 'Compare');
  await upload(page, 'Import report', MEASURED);
  await expect(page.getByTestId('blocked')).toBeVisible();
  await upload(page, 'Import report', read('examples/baseline.json'));
  await expect(page.getByTestId('import-errors')).toBeVisible();
  await upload(page, 'Import report', ' '.repeat(2 * 1024 * 1024 + 1));
  await expect(page.getByTestId('import-errors')).toContainText('larger than the 2 MiB limit');
  await view(page, 'Design');
  await expect(page.getByTestId('summary')).toContainText('Run 1:');
  await example(page, 'First look');
  await tab(page, 'Workload');
  await field(page, 'Virtual users').fill('4');
  await run(page);
});

test('shows a way out instead of an empty page if drawing fails', async ({ app: page, problems }) => {
  await expect(page.getByTestId('save-status')).toHaveText('Saved in this browser');
  await page.getByLabel('Scenario name').fill('Kept');
  await expect(page.getByTestId('save-status')).toHaveText('Saved in this browser');
  await page.evaluate(() => { Array.prototype.toSorted = () => { throw new Error('simulated drawing failure'); }; });
  await page.getByLabel('Scenario name').fill('Kept 2');
  await expect(page.getByRole('heading', { name: 'ArchLab stopped working' })).toBeVisible();
  const saved = await downloaded(page, () => page.getByRole('button', { name: 'Download saved workspace' }).click());
  expect(saved.text).toContain('Kept');
  await page.getByRole('button', { name: 'Reload' }).click();
  await expect(page.getByLabel('Scenario name')).toHaveValue(/^Kept/);
  problems.length = 0; // The simulated failure is reported on the console.
});
