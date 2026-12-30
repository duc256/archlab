import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { example, expect, field, lastProfile, MEASURED, node, openTables, run, runButton, status, sustained, tab, test, upload, view } from './support.ts';

/** Automated rules find only some problems. They do not show that the app is accessible. */
async function violations(page: Page): Promise<string[]> {
  const { violations: found } = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice']).analyze();
  return found.flatMap((v) => v.nodes.map((n) => `${v.id}: ${n.target.join(' ')}`));
}

const VIEWS: Readonly<Record<string, (page: Page) => Promise<void>>> = {
  'the first visit': async (page) => {
    await expect(page.getByTestId('guide')).toBeVisible();
  },
  'a likely bottleneck': async (page) => {
    await example(page, 'Overloaded API');
    await run(page);
    await node(page, 'api-1').click();
    await expect(page.getByTestId('node-load')).toContainText('Likely bottleneck');
  },
  'the examples dialog': async (page) => {
    await page.getByRole('button', { name: 'New from example' }).click();
  },
  'the design view with a component selected': async (page) => {
    await run(page);
    await node(page, 'api-1').click();
  },
  'an invalid value and an outdated result': async (page) => {
    await run(page);
    await tab(page, 'Workload');
    await field(page, 'Virtual users').fill('0');
    await expect(page.getByTestId('summary-stale')).toBeVisible();
  },
  'the model tab': async (page) => {
    await tab(page, 'Model');
    await lastProfile(page);
  },
  'the JSON editor': async (page) => {
    await page.getByRole('button', { name: 'Edit as JSON' }).click();
  },
  'the results': async (page) => {
    await run(page);
    await view(page, 'Results');
  },
  'the comparisons': async (page) => {
    await run(page);
    await example(page, 'Three replicas');
    await run(page);
    await view(page, 'Compare');
    await upload(page, 'Import report', MEASURED);
    await openTables(page);
    await expect(page.getByTestId('imported')).toBeVisible();
  },
};
for (const [width, height] of [[1440, 900], [390, 844]] as const) {
  test.describe(`at ${width} px, automated accessibility rules pass in`, () => {
    test.use({ viewport: { width, height } });
    for (const [name, open] of Object.entries(VIEWS)) {
      test(name, async ({ app: page }) => {
        await open(page);
        // A button scrolled halfway under the fixed header would count as too small.
        await page.evaluate(() => { scrollTo(0, 0); });
        expect(await violations(page)).toEqual([]);
      });
    }
  });
}

test('the header never hides the focused control on a narrow page', async ({ app: page, browserName }) => {
  test.skip(browserName === 'webkit', 'WebKit, like Safari, does not move to buttons with Tab by default.');
  await page.setViewportSize({ width: 390, height: 844 });
  await run(page);
  await page.evaluate(() => { scrollTo(0, document.documentElement.scrollHeight); });
  await page.getByRole('button', { name: 'Edit as JSON' }).focus();
  let checked = 0;
  for (let i = 0; i < 40; i += 1) {
    await page.keyboard.press('Shift+Tab');
    const hidden = await page.evaluate(() => {
      const e = document.activeElement;
      const header = document.querySelector('.app-head');
      if (e === null || header === null || e === document.body || header.contains(e) || e.closest('.canvas') !== null) return null;
      return e.getBoundingClientRect().bottom <= header.getBoundingClientRect().bottom ? e.outerHTML.slice(0, 80) : '';
    });
    if (hidden === null) continue;
    expect(hidden).toBe('');
    checked += 1;
  }
  expect(checked).toBeGreaterThan(15);
});

test('tables that scroll can be reached with the keyboard', async ({ app: page }) => {
  await run(page);
  await view(page, 'Results');
  await page.getByText('Show as table').first().click();
  await expect(page.locator('.table-view')).toHaveAttribute('tabindex', '0');
  await expect(page.getByRole('region', { name: 'Requests finishing, values' })).toBeVisible();
});

test('the keyboard keeps its place when the button it used disappears', async ({ app: page, browserName }) => {
  const press = async (name: string): Promise<void> => {
    await page.getByRole('button', { name, exact: true }).first().focus();
    await page.keyboard.press('Enter');
  };
  await upload(page, 'Open file', JSON.stringify(sustained()));
  await press('Run simulation');
  // Run keeps the focus, and a held Enter key neither cancels nor starts again. Cancel is the next stop.
  await expect(page.getByRole('banner').getByRole('button', { name: 'Running…' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(status(page)).toHaveText(/^Running/);
  if (browserName === 'webkit') await page.getByRole('button', { name: 'Cancel' }).focus();
  else await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(status(page)).toHaveText(/^Cancelled/);
  await expect(runButton(page)).toBeFocused();
  await press('Run again');
  await press('Cancel');
  await press('Dismiss status');
  await expect(runButton(page)).toBeFocused();

  await upload(page, 'Open file', '{');
  await press('Dismiss');
  await expect(runButton(page)).toBeFocused();

  await page.getByRole('complementary').getByRole('button', { name: 'PostgreSQL' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'PostgreSQL' })).toBeVisible();
  await expect(page.getByRole('tabpanel')).toBeFocused();
  await press('Remove from canvas');
  await expect(page.getByRole('tabpanel')).toBeFocused();
});

test('every focusable control shows its focus', async ({ app: page, browserName }) => {
  test.skip(browserName === 'webkit', 'WebKit, like Safari, does not move to buttons with Tab by default.');
  await run(page);
  await page.getByRole('heading', { name: 'ArchLab' }).click();
  const seen = new Set<string>();
  for (let i = 0; i < 60; i += 1) {
    await page.keyboard.press('Tab');
    const found = await page.evaluate(() => {
      const e = document.activeElement;
      if (e === null || e === document.body) return null;
      const shown = e.closest('.file-button') ?? e;
      const style = getComputedStyle(shown);
      const edge = e.classList.contains('react-flow__edge') ? e.querySelector('.react-flow__edge-path') : null;
      const visible = edge === null ? style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) >= 1 : getComputedStyle(edge).strokeWidth === '2.5px';
      return { name: `${e.tagName} ${e.getAttribute('aria-label') ?? e.textContent.slice(0, 30)}`, visible };
    });
    if (found === null) break;
    seen.add(found.name);
    expect(found.visible, found.name).toBe(true);
  }
  expect(seen.size).toBeGreaterThan(25);
});

test('announces run states, errors and selections', async ({ app: page }) => {
  await expect(status(page)).toHaveRole('status');
  await upload(page, 'Open file', '{');
  await expect(page.getByTestId('notice')).toHaveRole('alert');
  await example(page, 'First look');
  await run(page);
  await node(page, 'api-1').focus();
  await expect(node(page, 'api-1')).toHaveAttribute('aria-label', /API replica 1, .*CPU/);
  await tab(page, 'Workload');
  const users = page.getByRole('textbox', { name: 'Virtual users' });
  await users.fill('0');
  await expect(users).toHaveAttribute('aria-invalid', 'true');
  await expect(users).toHaveAccessibleDescription(/Must be 1 to 10,000/);
});
