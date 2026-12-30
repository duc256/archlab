import { example, expect, run, runButton, status, sustained, test, upload, view } from './support.ts';

test('there is a visible gap between a number and its unit', async ({ app: page }) => {
  await example(page, 'Overloaded API');
  await run(page);
  await view(page, 'Results');
  const gaps = await page.getByTestId('metrics').locator('.metric-value').evaluateAll((values) => values.flatMap((value) => {
    const unit = value.querySelector('.metric-unit');
    if (unit === null) return [];
    const number = document.createRange();
    number.setStart(value, 0);
    number.setEndBefore(unit);
    return [unit.getBoundingClientRect().left - number.getBoundingClientRect().right];
  }));
  expect(gaps.length).toBeGreaterThan(3);
  expect(Math.min(...gaps)).toBeGreaterThan(2);
});

for (const width of [390, 1440]) {
  test(`Cancel stays in one place during a run at ${width} px`, async ({ app: page }) => {
    await page.setViewportSize({ width, height: 900 });
    await upload(page, 'Open file', JSON.stringify(sustained()));
    const places = page.evaluate(() => new Promise<string[]>((resolve) => {
      const seen = new Set<string>();
      let counted = false;
      requestAnimationFrame(function look() {
        const cancel = document.querySelector('.run-status .stop');
        if (cancel !== null) {
          const { x, y } = cancel.getBoundingClientRect();
          seen.add(`${x.toFixed()},${y.toFixed()}`);
          counted ||= document.querySelector('.run-counts') !== null;
        } else if (counted) {
          resolve([...seen]);
          return;
        }
        requestAnimationFrame(look);
      });
    }));
    await runButton(page).click();
    await expect(status(page)).toHaveText(/^Completed/, { timeout: 30_000 });
    expect(await places).toHaveLength(1);
  });
}
