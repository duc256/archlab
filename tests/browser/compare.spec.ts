import { read } from '../unit/helpers.ts';
import { field, example, expect, MEASURED, node, openTables, run, tab, test, upload, view } from './support.ts';

test('compares a baseline with a changed copy', async ({ app: page }) => {
  await run(page);
  await view(page, 'Results');
  await page.getByRole('button', { name: 'Save as baseline' }).click();
  await view(page, 'Compare');
  await expect(page.getByTestId('compare')).toContainText('One more run is needed');
  await view(page, 'Design');
  await page.getByRole('button', { name: 'Duplicate' }).click();
  await expect(page.getByLabel('Scenario name')).toHaveValue('catalog-baseline copy');
  await node(page, 'api-1').click();
  await page.getByRole('button', { name: 'Add a replica' }).click();
  await run(page);
  await view(page, 'Compare');
  await expect(page.getByTestId('ab-summary')).toContainText('Only the architecture differs');
  await expect(page.getByTestId('ab-summary')).toContainText('nothing about how accurate');
  await expect(page.getByTestId('ab-differences')).toContainText('API replicas');
  await openTables(page);
  await expect(page.getByTestId('ab-deltas').getByRole('row')).toHaveCount(6);
  await expect(page.getByTestId('ab-resources').getByRole('row')).toHaveCount(5);
  await expect(page.getByTestId('ab-bottleneck')).toContainText('none found');
  await expect(page.getByLabel('Run A')).toContainText('(baseline)');
  await page.getByRole('button', { name: 'Swap A and B' }).click();
  await expect(page.getByTestId('ab-differences').getByRole('row').nth(1)).toHaveText(/2\s*1$/);

  await view(page, 'Design');
  await tab(page, 'Workload');
  await field(page, 'Virtual users').fill('50');
  await run(page);
  await view(page, 'Compare');
  await expect(page.getByTestId('ab-limits')).toContainText('workloads differ');
  await expect(page.getByTestId('ab-summary')).toContainText('cannot be put down to the architecture alone');
});

test('imports measurements: invalid, matching, mismatched and synthetic', async ({ app: page }) => {
  await example(page, 'Inputs of the sample measurement');
  await run(page);
  await view(page, 'Compare');
  await upload(page, 'Import report', '{"a":1} trailing');
  await expect(page.getByTestId('import-errors')).toContainText('after the JSON document');
  await upload(page, 'Import report', MEASURED.replace('"attempted":19000', '"attempted":19001'));
  await expect(page.getByTestId('import-errors')).toContainText('attempted must equal');
  await upload(page, 'Import report', Buffer.from([0x7b, 0xff, 0x7d]));
  await expect(page.getByTestId('import-errors')).toContainText('could not be read as UTF-8');

  await upload(page, 'Import report', MEASURED);
  await expect(page.getByTestId('import-errors')).toHaveCount(0);
  await expect(page.getByTestId('imported')).toContainText('Measured report');
  await expect(page.getByTestId('provenance-warnings')).toContainText('dirty');
  await expect(page.getByTestId('comparison')).toContainText('Uncalibrated comparison');
  await expect(page.getByTestId('comparison-warnings')).toContainText('not an accuracy evaluation');
  await expect(page.getByTestId('deltas')).toContainText('949');

  await view(page, 'Design');
  await example(page, 'First look');
  await run(page);
  await view(page, 'Compare');
  await expect(page.getByTestId('blocked')).toContainText('workload.virtual_users');
  await expect(page.getByTestId('deltas')).toHaveCount(0);
  await upload(page, 'Import report', read('contracts/fixtures/synthetic-result.json'));
  await expect(page.getByTestId('imported')).toContainText('synthetic fixture, not evidence');
  await expect(page.getByTestId('imported')).toContainText('Synthetic, not evidence');
  await expect(page.getByTestId('blocked')).toContainText('never evidence');
});

test('shows both sides, the signed change and its size, and marks where each number comes from', async ({ app: page }) => {
  await example(page, 'Overloaded API');
  await run(page);
  await node(page, 'api-1').click();
  await page.getByRole('button', { name: 'Add a replica' }).click();
  await run(page);
  await view(page, 'Compare');
  const ab = page.getByTestId('ab');
  await expect(page.getByTestId('ab-bottleneck')).toHaveText('Likely bottleneck in A: API replica 1 CPU. In B: none found.');
  await expect(ab.locator('.card-a')).toContainText('Requirements not met');
  await expect(ab.locator('.card-b')).toContainText('Requirements met');
  await openTables(page);
  // -8.24 ms from A to B, a change of 8.24 ms.
  await expect(page.getByTestId('ab-deltas').getByRole('row', { name: /^p95/ })).toHaveText(/10\.68 ms2\.44 ms-8\.24 ms8\.24 ms-77\.2%$/);
  // Bars are drawn to scale: B's p95 bar is 2.44 / 10.8 of the largest latency bar.
  const width = await ab.locator('.pair', { hasText: 'p95' }).locator('rect.fill-b').getAttribute('width');
  expect(Number(width)).toBeCloseTo((100 * 2.44) / 10.8, 6);

  await upload(page, 'Import report', MEASURED);
  await expect(page.getByTestId('imported').locator('.tag')).toHaveText('Measured');
  await expect(page.getByTestId('imported')).toContainText('One run');
  await expect(page.locator('.card-predicted .tag')).toHaveText('Predicted');
});

test('compares with a labeled synthetic report only to refuse it', async ({ app: page }) => {
  await example(page, 'Inputs of the sample measurement');
  await run(page);
  await view(page, 'Compare');
  await upload(page, 'Import report', read('examples/import/synthetic-measured.json'));
  await expect(page.getByTestId('blocked')).toHaveText(/Comparison withheld\.Reference report is a synthetic fixture and is never evidence$/);
  await expect(page.getByTestId('deltas')).toHaveCount(0);
});
