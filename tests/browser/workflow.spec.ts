import type { Locator } from '@playwright/test';
import type { SharedResult } from '../../src/domain/types.ts';
import { predict } from '../../src/engine/report.ts';
import { illustrative, loadExperiment } from '../unit/helpers.ts';
import { downloaded, edges, example, expect, field, lastProfile, MEASURED, node, run, runButton, status, sustained, tab, test, upload, view } from './support.ts';

/** Real key presses. Playwright's fill() sends an event that React ignores in the installed Firefox. */
async function type(input: Locator, text: string): Promise<void> {
  await input.press('Control+a');
  await input.pressSequentially(text);
}

test('the whole workflow works with real key presses', async ({ app: page }) => {
  // Edit the architecture: add, connect, configure, block and fix a mistake.
  await page.getByTestId('palette').getByRole('button', { name: 'API replica' }).click();
  await page.getByTestId('problems').getByRole('button', { name: 'Connect' }).first().click();
  await page.getByTestId('problems').getByRole('button', { name: 'Connect' }).first().click();
  await expect(edges(page)).toHaveCount(5);
  await node(page, 'api-1').click();
  await type(field(page, 'Database connections per replica'), '50');
  await expect(page.getByTestId('problems')).toContainText('exceeds');
  await expect(runButton(page)).toBeDisabled();
  await type(field(page, 'Database connections per replica'), '10');
  await type(page.getByLabel('Scenario name'), 'Two replicas');

  // Simulate, replay, compare two architectures.
  await run(page);
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await expect.poll(() => page.getByLabel('Virtual time').inputValue().then(Number)).toBeGreaterThan(0);
  await page.getByRole('button', { name: 'Pause' }).click();
  await view(page, 'Results');
  await page.getByRole('button', { name: 'Save as baseline' }).click();
  await view(page, 'Design');
  await page.getByRole('button', { name: 'Duplicate' }).click();
  await node(page, 'api-1').click();
  await page.getByRole('button', { name: 'Add a replica' }).click();
  await run(page);
  await view(page, 'Compare');
  await expect(page.getByTestId('ab-summary')).toContainText('Only the architecture differs');

  // Profile selection changes the prediction and its label.
  await view(page, 'Design');
  await tab(page, 'Model');
  await lastProfile(page);
  await run(page);
  await view(page, 'Results');
  await expect(page.getByTestId('calibration')).toContainText(/Predicted with an? (illustrative|partially calibrated)/);

  // Reload, export and import.
  await view(page, 'Design');
  await expect(page.getByTestId('save-status')).toHaveText('Saved in this browser');
  await page.reload();
  await expect(page.getByLabel('Scenario name')).toHaveValue('Two replicas copy');
  const file = await downloaded(page, () => page.getByRole('button', { name: 'Export workspace' }).click());
  await page.getByLabel('Open file').setInputFiles(file.path);
  await expect(page.getByTestId('notice')).toContainText('Added 2 scenarios and 3 runs');

  // Compare with a measurement.
  await example(page, 'Inputs of the sample measurement');
  await run(page);
  await view(page, 'Compare');
  await upload(page, 'Import report', MEASURED);
  await expect(page.getByTestId('comparison')).toContainText('Uncalibrated comparison');
  await expect(page.getByTestId('deltas')).toContainText('949');
});

test('cancels, runs again and gives the same numbers as Node', async ({ app: page }) => {
  await upload(page, 'Open file', JSON.stringify(sustained()));
  await runButton(page).click();
  await expect(page.getByText(/[1-9][\d,]* events/)).toBeVisible();
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(status(page)).toHaveText(/^Cancelled/, { timeout: 500 });
  await page.getByRole('button', { name: 'Run again' }).click();
  await expect(status(page)).toHaveText(/^Completed/, { timeout: 30_000 });
  await view(page, 'Results');
  const { text } = await downloaded(page, () => page.getByRole('button', { name: 'Export result' }).click());
  const exported = JSON.parse(text) as SharedResult;
  expect(exported).toEqual(predict(exported.result_id, loadExperiment('examples/10k-sustained-load.json'), illustrative()).result);
});
