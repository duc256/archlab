import { readFileSync } from 'node:fs';
import { expect, test as base, type Download, type Page } from '@playwright/test';
import { loadExperiment, standInMeasurement } from '../unit/helpers.ts';

/**
 * Messages that do not come from ArchLab's behavior:
 * - Firefox warns about a script that Playwright itself injects ("debugger eval code").
 * - Firefox may announce that it will clear the data of a site nobody has clicked in yet ("bounce tracker").
 * - WebKit reports when a ResizeObserver callback is put off to the next frame, which the specification allows.
 */
const HARMLESS: Readonly<Record<string, RegExp>> = {
  firefox: /Layout was forced before the page was fully loaded.*debugger eval code|has been classified as a bounce tracker/s,
  webkit: /^ResizeObserver loop completed with undelivered notifications\.$/,
};

/** Every test fails on page errors, console errors, CSP violations or requests to other hosts. */
export const test = base.extend<{ app: Page; problems: string[] }>({
  // eslint-disable-next-line no-empty-pattern -- Playwright requires a destructured first argument.
  problems: async ({}, use) => { await use([]); },
  app: async ({ page, problems, browserName }, use) => {
    page.on('pageerror', (e) => problems.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') problems.push(m.text()); });
    page.on('request', (r) => {
      if (!/^(http:\/\/127\.0\.0\.1:\d+\/|blob:|data:)/.test(r.url())) problems.push(`external request ${r.url()}`);
    });
    await page.goto('/');
    await use(page);
    expect(problems.filter((p) => HARMLESS[browserName]?.test(p) !== true)).toEqual([]);
  },
});
export { expect };

/** A stand-in for a real measurement. Its numbers are invented; see standInMeasurement. */
export const MEASURED = JSON.stringify(standInMeasurement());
/** The calibrated profile if this edition has one, otherwise the illustrative one. */
export const lastProfile = async (page: Page): Promise<void> => {
  const picker = page.getByLabel('Model profile');
  await picker.selectOption({ index: (await picker.getByRole('option').count()) - 1 });
};
export const openTables = async (page: Page): Promise<void> => {
  for (const summary of await page.locator('.pairs details:not([open]) > summary').all()) await summary.click();
};
export const status = (page: Page) => page.getByTestId('status');
export const runButton = (page: Page) => page.getByRole('banner').getByRole('button', { name: 'Run simulation' });
export const node = (page: Page, id: string) => page.locator(`.react-flow__node[data-id="${id}"]`);
export const edges = (page: Page) => page.locator('.react-flow__edge');
export const field = (page: Page, name: string) => page.getByRole('textbox', { name, exact: true });

export async function view(page: Page, name: 'Design' | 'Results' | 'Compare'): Promise<void> {
  await page.getByRole('navigation', { name: 'Views' }).getByRole('button', { name }).click();
}
export async function example(page: Page, title: string): Promise<void> {
  await page.getByRole('button', { name: 'New from example' }).click();
  await page.getByRole('dialog').getByRole('button', { name: title }).click();
}
export async function run(page: Page): Promise<void> {
  await runButton(page).click();
  await expect(status(page)).toHaveText(/^Completed/, { timeout: 30_000 });
}
export async function tab(page: Page, name: 'Component' | 'Workload' | 'Model'): Promise<void> {
  await page.getByRole('tab', { name }).click();
}
export async function downloaded(page: Page, action: () => Promise<void>): Promise<{ name: string; text: string; path: string }> {
  const waiting = page.waitForEvent('download');
  await action();
  const file: Download = await waiting;
  const path = await file.path();
  return { name: file.suggestedFilename(), text: readFileSync(path, 'utf8'), path };
}
/** Chooses a file. An opened experiment is read in the background, so this waits until it is the current scenario. */
export async function upload(page: Page, label: string, text: string | Buffer, name = 'file.json'): Promise<void> {
  await page.getByLabel(label).setInputFiles({ name, mimeType: 'application/json', buffer: Buffer.from(text) });
  const scenario = /^\{"schema_version":"[^"]*","name":"([^"]+)"/.exec(text.toString())?.[1];
  if (label === 'Open file' && scenario !== undefined) await expect(page.getByLabel('Scenario name')).toHaveValue(scenario);
}

/** About 3.9 million events: long enough to observe and interrupt. */
export const sustained = () => loadExperiment('examples/10k-sustained-load.json');
