import { downloaded, example, expect, field, run, tab, test, upload, view } from './support.ts';

const ID = 'illustrative-continuous-v1';

test('every new scenario starts with the illustrative profile, clearly labeled', async ({ app: page }) => {
  await example(page, 'Three replicas');
  await tab(page, 'Model');
  await expect(page.getByLabel('Model profile')).toHaveValue(ID);
  await expect(page.getByTestId('provenance')).toContainText('Illustrative and uncalibrated');
});

test('an edited profile becomes a custom one, and can be restored', async ({ app: page }) => {
  await tab(page, 'Model');
  await field(page, 'Between services').fill('150');
  await expect(page.getByLabel('Model profile')).toHaveValue('');
  await expect(page.getByTestId('provenance')).toHaveText('Custom, illustrative and uncalibrated');
  await run(page);
  await page.getByRole('button', { name: 'Restore supplied profile' }).click();
  await expect(page.getByLabel('Model profile')).toHaveValue(ID);
  await expect(page.getByTestId('summary-stale')).toBeVisible();
});

test('an imported profile never passes for a supplied or checked one', async ({ app: page }) => {
  const file = await downloaded(page, () => page.getByRole('button', { name: 'Export workspace' }).click());
  await upload(page, 'Open file', file.text.replaceAll('"host_one_way_us":300', '"host_one_way_us":301'), 'changed.json');
  await tab(page, 'Model');
  await expect(page.getByLabel('Model profile')).toHaveValue('');
  await expect(page.getByTestId('provenance')).toContainText('different contents');
  const claimed = file.text.replaceAll(ID, 'someone-elses').replaceAll('"kind":"illustrative"', '"kind":"calibrated"').replaceAll('"calibration_refs":[]', '"calibration_refs":["their run"]');
  await upload(page, 'Open file', claimed, 'claimed.json');
  await expect(page.getByTestId('provenance')).toContainText('claims calibration, which ArchLab has not checked');
  await run(page);
  await view(page, 'Results');
  await expect(page.getByTestId('calibration')).toContainText('has not checked');
});
