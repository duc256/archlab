import { readFileSync } from 'node:fs';
import type { SharedResult } from '../../src/domain/types.ts';
import { validateResult } from '../../src/domain/validate.ts';
import { predict } from '../../src/engine/report.ts';
import { illustrative, loadExperiment, read } from '../unit/helpers.ts';
import { downloaded, example, expect, node, run, runButton, status, sustained, tab, test, upload, view, field } from './support.ts';

test('exports a result identical to the engine in Node', async ({ app: page }) => {
  await example(page, 'First look');
  await view(page, 'Results');
  await expect(page.getByText('No results yet')).toBeVisible();
  await run(page);
  await expect(page.getByTestId('metrics')).toContainText('39.2 requests/s');
  await expect(page.getByTestId('calibration')).toContainText('uncalibrated');
  await expect(page.getByTestId('limitations')).toContainText('no CFS throttling');
  const { text } = await downloaded(page, () => page.getByRole('button', { name: 'Export result' }).click());
  const exported = JSON.parse(text) as SharedResult;
  expect(validateResult(exported).ok).toBe(true);
  expect(exported).toEqual(predict(exported.result_id, loadExperiment('examples/smoke.json'), illustrative()).result);
});

test('every example loads with its exact inputs', async ({ app: page }) => {
  // The edition decides which report the sample example matches.
  const sampleInputs = /examples\/(.+)\.json\?raw/.exec(readFileSync('src/edition/sample.ts', 'utf8'))?.[1] ?? '';
  const examples = {
    'Overloaded API': 'overloaded-api',
    'First look': 'smoke', 'Three replicas': 'three-replicas', 'Flash crowd: 10,000 users': '10k-modeled-users',
    'Sustained load: 10,000 users': '10k-sustained-load', 'Inputs of the sample measurement': sampleInputs,
  };
  for (const [title, file] of Object.entries(examples)) {
    await example(page, title);
    const { text } = await downloaded(page, () => page.getByRole('button', { name: 'Export experiment' }).click());
    expect(text).toBe(read(`examples/${file}.json`));
  }
  await expect(page.getByTestId('scenarios').getByRole('listitem')).toHaveCount(7);
});

test('separates a completed simulation from unmet requirements', async ({ app: page }) => {
  await example(page, 'Flash crowd');
  await expect(page.getByTestId('host-policy')).toContainText('500 real users');
  await run(page);
  await view(page, 'Results');
  await expect(page.getByTestId('verdict')).toHaveText('Requirements not met');
  await expect(page.getByTestId('results')).toContainText('The simulation itself completed');
  await expect(page.getByTestId('metrics').locator('.metric', { hasText: 'p95' })).toContainText('Unavailable');
  await expect(page.getByTestId('counts')).toContainText('10,000');
  await expect(page.getByTestId('bottleneck')).toContainText('Queues formed at balancer');
});

test('stays usable while busy, keeps its snapshot, cancels and runs again', async ({ app: page }) => {
  // The real worker, slowed down whenever it reports progress: on a slow computer the run could otherwise end before the steps below do.
  // This comes first because the page keeps a worker for the next run.
  await page.context().route(/simulation\.worker.*\.js/, async (route) => {
    const response = await route.fetch();
    const slow = `const send = self.postMessage.bind(self);
      self.postMessage = (message) => { send(message); if (message.type === 'progress') for (const from = performance.now(); performance.now() - from < 1000;); };\n`;
    await route.fulfill({ response, body: slow + await response.text() });
  });
  await example(page, 'First look');
  await run(page);
  await upload(page, 'Open file', JSON.stringify(sustained()));
  await runButton(page).click();
  await expect(page.getByText(/[1-9][\d,]* events/)).toBeVisible();
  await tab(page, 'Workload');
  await field(page, 'Virtual users').fill('7');
  await expect(node(page, 'traffic')).toContainText('7 users');
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(status(page)).toHaveText(/^Cancelled/, { timeout: 500 });
  await page.context().unrouteAll();
  await page.getByRole('button', { name: 'Run again' }).click();
  await expect(status(page)).toHaveText(/^Completed/, { timeout: 30_000 });
  await view(page, 'Results');
  await expect(page.getByTestId('results').getByRole('combobox').first().getByRole('option')).toHaveCount(2);
});

test('editing during a run does not change the run', async ({ app: page }) => {
  await upload(page, 'Open file', JSON.stringify(sustained()));
  await runButton(page).click();
  await tab(page, 'Workload');
  await field(page, 'Virtual users').fill('7');
  await expect(status(page)).toHaveText(/^Completed/, { timeout: 30_000 });
  await expect(page.getByTestId('summary-stale')).toBeVisible();
  await view(page, 'Results');
  await expect(page.getByTestId('stale')).toContainText('inputs have changed');
  const { text } = await downloaded(page, () => page.getByRole('button', { name: 'Export result' }).click());
  expect((JSON.parse(text) as SharedResult).experiment).toEqual(sustained());
});

test('a run that finishes after switching scenarios does not take over the screen', async ({ app: page }) => {
  await run(page);
  await upload(page, 'Open file', JSON.stringify(sustained()));
  await runButton(page).click();
  await page.getByTestId('scenarios').getByRole('button', { name: /catalog-baseline/ }).click();
  await expect(status(page)).toHaveText(/^Completed 10k-sustained-load/, { timeout: 30_000 });
  await expect(page.getByTestId('summary')).toContainText('Run 1:');
  await expect(page.getByTestId('summary-stale')).toHaveCount(0);
  await page.getByTestId('scenarios').getByRole('button', { name: /10k-sustained-load/ }).click();
  await expect(page.getByTestId('summary')).toContainText('Run 2:');
  await expect(page.getByTestId('playback')).toBeVisible();
});

test('explains a safety limit and recovers', async ({ app: page }) => {
  const heavy = sustained();
  const workload = { ...heavy.workload, think_time_ms: 0, request_timeout_ms: 100, warmup_seconds: 60 };
  await upload(page, 'Open file', JSON.stringify({ ...heavy, workload }));
  await runButton(page).click();
  await expect(status(page)).toHaveText(/^Failed.*safety limit.*Reduce virtual_users/, { timeout: 30_000 });
  await expect(page.getByTestId('summary')).toHaveCount(0);
  await example(page, 'First look');
  await run(page);
});

/**
 * The real client, page, Worker and unmodified 30-second production deadline. Only the worker's
 * script is replaced, by one that never answers, because the engine's own limits end every real
 * simulation long before 30 seconds.
 */
test('the production watchdog stops a hung worker after 30 seconds, then recovers', async ({ app: page }) => {
  test.setTimeout(60_000);
  await page.context().route(/simulation\.worker.*\.js/, (route) =>
    route.fulfill({ contentType: 'text/javascript', body: 'self.onmessage = () => { for (;;); };' }));
  await example(page, 'First look');
  const started = Date.now();
  await runButton(page).click();
  await expect(status(page)).toHaveText(/^Running/);
  await page.waitForTimeout(28_500);
  await expect(status(page)).toHaveText(/^Running/);
  await expect(status(page)).toHaveText(/^Failed.*30s watchdog/, { timeout: 5000 });
  const seconds = (Date.now() - started) / 1000;
  console.log(`watchdog fired after ${seconds.toFixed(2)} s`);
  expect(seconds).toBeGreaterThanOrEqual(30);
  expect(seconds).toBeLessThan(32);
  await page.context().unrouteAll();
  await page.getByRole('button', { name: 'Run again' }).click();
  await expect(status(page)).toHaveText(/^Completed/);
});
