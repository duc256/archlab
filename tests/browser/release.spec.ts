import { readFileSync } from 'node:fs';
import { standInMeasurement } from '../unit/helpers.ts';
import { example, expect, run, test, upload, view } from './support.ts';

const { version, license } = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string; license: string };
const lock = JSON.parse(readFileSync('package-lock.json', 'utf8')) as { version: string; packages: Record<string, { version: string }> };

test('the version is the same everywhere, and the site carries its licenses', async ({ app: page, request }) => {
  expect([lock.version, lock.packages['']?.version]).toEqual([version, version]);
  // By keyboard: WebKit does not focus a button that is clicked, so there would be no focus to return to.
  await page.getByRole('button', { name: `About ArchLab ${version}` }).press('Enter');
  const about = page.getByRole('dialog', { name: 'About ArchLab' });
  await expect(about.getByTestId('about')).toContainText(version);
  await expect(about.getByTestId('about')).toContainText(license);
  const info = (await (await request.get('build-info.json')).json()) as Record<string, unknown>;
  expect(info).toMatchObject({ name: 'archlab', version });
  expect(info['source_fingerprint']).toMatch(/^sha256:[0-9a-f]{64}$/);
  for (const [name, file] of [['Read the license', 'LICENSE'], ['notices of the libraries used', 'THIRD-PARTY-NOTICES.txt']] as const) {
    const href = await about.getByRole('link', { name }).getAttribute('href');
    const response = await request.get(href ?? '');
    expect(response.headers()['content-type']).toMatch(/^text\/plain/);
    expect(await response.text()).toBe(readFileSync(file, 'utf8'));
  }
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: /^About ArchLab/ })).toBeFocused();
});

test('a report without a commit shows its source fingerprint', async ({ app: page }) => {
  await example(page, 'Inputs of the sample measurement');
  await run(page);
  await view(page, 'Compare');
  const digest = `sha256:${'0123456789abcdef'.repeat(4)}`;
  const report = standInMeasurement();
  const environment = { ...report.provenance.environment, engine_commit: 'unavailable', engine_source: digest };
  await upload(page, 'Import report', JSON.stringify({ ...report, experiment: { ...report.experiment }, provenance: { ...report.provenance, environment } }));
  await expect(page.getByTestId('build-identity')).toContainText(digest);
  await expect(page.getByTestId('build-identity')).not.toContainText('unavailable');
  await expect(page.getByTestId('provenance-warnings')).toHaveCount(0);
});
