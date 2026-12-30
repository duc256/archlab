import type { Page } from '@playwright/test';
import { edges, example, expect, node, run, status, test, view } from './support.ts';

test('works from the keyboard alone', async ({ app: page }) => {
  await node(page, 'api-1').focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'API replica 1' })).toBeVisible();
  await page.getByRole('button', { name: 'Disconnect PostgreSQL' }).focus();
  await page.keyboard.press('Enter');
  await expect(edges(page)).toHaveCount(2);
  await page.getByRole('complementary').getByRole('button', { name: 'Connect', exact: true }).focus();
  await page.keyboard.press('Enter');
  await expect(edges(page)).toHaveCount(3);

  await page.getByRole('tab', { name: 'Component' }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('tab', { name: 'Workload' })).toBeFocused();
  await expect(page.getByRole('tabpanel')).toContainText('Think time');

  await page.getByRole('button', { name: 'New from example' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'New from example' })).toBeFocused();

  await page.getByRole('button', { name: 'Run simulation' }).focus();
  await page.keyboard.press('Enter');
  await expect(status(page)).toHaveText(/^Completed/);
  await page.getByLabel('Virtual time').focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByLabel('Virtual time')).not.toHaveValue('0');
});

async function layoutProblems(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const problems: string[] = [];
    for (const root of [document.documentElement, ...document.querySelectorAll('main, .sidebar, .inspector')]) {
      if (root.scrollWidth > root.clientWidth) problems.push(`${root.tagName} overflows by ${root.scrollWidth - root.clientWidth}px`);
    }
    const canvas = document.querySelector('[data-testid=canvas]')?.getBoundingClientRect();
    for (const e of document.querySelectorAll('.react-flow__node')) {
      const box = e.getBoundingClientRect();
      if (canvas !== undefined && (box.left < canvas.left + 5 || box.right > canvas.right - 5)) problems.push('component touches the canvas edge');
    }
    const result = document.querySelector('[data-testid=metrics]')?.getBoundingClientRect();
    if (result !== undefined && result.right > innerWidth) problems.push('metrics table is cut off');
    for (const e of document.querySelectorAll<HTMLElement>('button, .button, h1, h2, h3, label')) {
      if (e.offsetParent !== null && !e.classList.contains('visually-hidden') && e.scrollWidth > e.clientWidth + 2 && getComputedStyle(e).display !== 'inline') {
        problems.push(`clipped: ${e.textContent}`);
      }
    }
    for (const e of document.querySelectorAll('input, select, textarea, button')) {
      const labels = (e as HTMLInputElement).labels?.length ?? 0;
      if (labels === 0 && !e.getAttribute('aria-label') && !e.textContent.trim()) problems.push(`unlabeled ${e.outerHTML.slice(0, 80)}`);
    }
    return problems;
  });
}

for (const [name, width, height] of [['desktop', 1440, 900], ['laptop', 1100, 700], ['phone', 360, 740]] as const) {
  test(`fits a ${name} viewport in every view`, async ({ app: page }) => {
    await page.setViewportSize({ width, height });
    await run(page);
    await example(page, 'Three replicas');
    await run(page);
    await node(page, 'api-2').click();
    for (const v of ['Design', 'Results', 'Compare'] as const) {
      await view(page, v);
      expect(await layoutProblems(page), v).toEqual([]);
    }
    if (width > 1000) {
      await view(page, 'Design');
      const box = await page.getByTestId('playback').boundingBox();
      expect((box?.y ?? 0) + (box?.height ?? 0)).toBeLessThanOrEqual(height);
    }
  });
}

test('fits a phone viewport with a wider system font', async ({ app: page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  // Fonts differ between computers. Wider letters stand in for a wide font on all of them, from the first drawing on.
  await page.addInitScript(() => {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync('body, button { letter-spacing: 0.12em; }');
    document.adoptedStyleSheets = [sheet];
  });
  await page.reload();
  await run(page);
  for (const v of ['Design', 'Results', 'Compare'] as const) {
    await view(page, v);
    expect(await layoutProblems(page), v).toEqual([]);
  }
});
